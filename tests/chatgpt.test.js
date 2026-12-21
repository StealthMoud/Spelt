import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, stat, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { Accounts } from '../native/chatgpt/accounts.js';
import { readAnswer } from '../native/chatgpt/openai.js';
import { encode, readMessages, runHost } from '../native/chatgpt/host.js';
import { callback, issuer, mockOpenAI, resource } from '../scripts/fixtures/openai.js';

const mock = mockOpenAI();
async function setup(t, fetcher = mock.fetcher) {
  const directory = await mkdtemp(join(tmpdir(), 'spelt-auth-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  return new Accounts(directory, fetcher);
}
async function signIn(store, options, id) {
  let opened;
  const url = new Promise(resolve => { opened = resolve; });
  const result = store.signIn(id, opened, new AbortController().signal);
  const auth = await url;
  const response = fetch(callback(auth, options));
  await result;
  assert.equal((await response).status, 200);
  return new URL(auth).searchParams;
}
const send = (store, account, prompt = 'hint', delta = () => {}) => store.answer({ account, prompt }, delta);

test('PKCE binds a one-time loopback callback, rejects a bad state, and exposes only account labels', async t => {
  const store = await setup(t);
  let opened;
  const url = new Promise(resolve => { opened = resolve; });
  const result = store.signIn(null, opened, new AbortController().signal);
  const auth = new URL(await url);
  assert.equal(auth.origin, issuer);
  assert.equal(auth.searchParams.get('agent_name_hint'), 'Spelt');
  assert.equal(auth.searchParams.get('client_id'), 'dynamic_agent_client');
  assert.equal(auth.searchParams.get('code_challenge_method'), 'S256');
  const returning = callback(auth);
  assert.equal(returning.hostname, '127.0.0.1');
  const invalid = new URL(returning);
  invalid.searchParams.set('state', 'invalid');
  assert.equal((await fetch(invalid)).status, 400);
  assert.equal((await store.status()).active, null);
  const page = await fetch(returning);
  await result;
  assert.doesNotMatch(await page.text(), /fixture-access|fixture-refresh/);
  const status = await store.status();
  assert.equal(status.accounts[0].allowed, true);
  assert.doesNotMatch(JSON.stringify(status), /fixture|nonce|token|subject/);
  assert.equal((await stat(store.file)).mode & 0o777, 0o600);
  assert.equal((await stat(store.directory)).mode & 0o777, 0o700);
});

test('wrong nonce, audience or identity cannot replace an existing session', async t => {
  const store = await setup(t);
  await signIn(store);
  const initial = await store.status();
  for (const bad of [{ nonce: 'wrong' }, { audience: 'another' }, { subject: 'intruder' }]) {
    await assert.rejects(signIn(store, bad, initial.active), /verify|previously connected/);
    assert.deepEqual(await store.status(), initial);
  }
});

test('refusing consent exchanges no code and cancellation stops the listener', async t => {
  const store = await setup(t);
  const count = mock.calls.filter(call => call.url === issuer + '/token').length;
  const signal = new AbortController();
  const result = store.signIn(null, auth => {
    const url = callback(auth);
    url.searchParams.set('error', 'access_denied');
    fetch(url).catch(() => {});
  }, signal.signal);
  await assert.rejects(result, /declined/);
  assert.equal(mock.calls.filter(call => call.url === issuer + '/token').length, count);
  await assert.rejects(store.signIn(null, () => signal.abort(), signal.signal), /cancelled/);
  assert.equal((await store.status()).accounts.length, 0);
});

test('identity-only consent stops inference, reauthorization reuses the issued ID and host', async t => {
  const store = await setup(t);
  const initial = await signIn(store, { scopes: 'openid email' });
  const { active, accounts } = await store.status();
  assert.equal(accounts[0].allowed, false);
  await assert.rejects(send(store, active), /plan access/);
  const next = await signIn(store, {}, active);
  assert.equal(next.get('prompt'), 'consent');
  assert.equal(next.get('client_id'), 'oaiapp_fixture');
  assert.equal(next.get('ext_agent_host_id'), initial.get('ext_agent_host_id'));
  assert.equal(next.has('agent_name_hint'), false);
  assert.equal((await store.status()).active, active);
});

test('a concurrent token refresh runs only once and signs out with the rotated refresh token', async t => {
  const store = await setup(t);
  await signIn(store, { seconds: 1 });
  const { active } = await store.status();
  const chunks = [];
  const [a, b] = await Promise.all([send(store, active, 'hint', delta => chunks.push(delta)), send(store, active)]);
  assert.equal(chunks.join(''), a);
  assert.equal(b, a);
  assert.equal(mock.calls.filter(call => call.options.body?.get?.('grant_type') === 'refresh_token').length, 1);
  assert.equal(await store.signOut(active), true);
  assert.equal(mock.calls.at(-1).options.body.get('token'), 'fixture-refresh-1');
  assert.doesNotMatch(await readFile(store.file, 'utf8'), /accessToken|idToken|refreshToken/);
  await assert.rejects(send(store, active), /plan access/);
  assert.equal((await signIn(store, {}, active)).get('client_id'), 'oaiapp_fixture');
});

test('quota stops further requests until the user resumes and incomplete output is never accepted', async t => {
  const store = await setup(t);
  await signIn(store);
  const { active } = await store.status();
  await assert.rejects(send(store, active, 'limit'), /paused/);
  const before = mock.calls.length;
  await assert.rejects(send(store, active), /usage/);
  assert.equal(mock.calls.length, before);
  await store.resume(active);
  await assert.rejects(send(store, active, 'truncated'), /finishing/);
  assert.equal(mock.calls.at(-1).url, resource + '/responses');
});

test('invalid refresh clears revoked tokens while a temporary outage preserves them', async t => {
  let status = 503;
  const store = await setup(t, (url, init) => init.body?.get?.('grant_type') === 'refresh_token'
    ? Response.json({ error: status === 503 ? 'outage' : 'invalid_grant' }, { status }) : mock.fetcher(url, init));
  await signIn(store, { seconds: 1 });
  const { active } = await store.status();
  await assert.rejects(send(store, active), /temporarily/);
  assert.equal((await store.status()).accounts[0].signedIn, true);
  status = 400;
  await assert.rejects(send(store, active), /expired/);
  assert.equal((await store.status()).accounts[0].signedIn, false);
});

test('switching accounts preserves both registrations and prevents billing a previous one', async t => {
  const store = await setup(t);
  await signIn(store);
  const old = (await store.status()).active;
  await signIn(store, { client: 'oaiapp_second', subject: 'second' });
  const { accounts, active } = await store.status();
  assert.notEqual(old, active);
  assert.notEqual(accounts[0].label, accounts[1].label);
  await assert.rejects(send(store, old), /plan access/);
  assert.match(await send(store, active), /Remember/);
});

test('native frames and response events support fragmented Unicode and reject unexpected origins', async () => {
  const data = Buffer.from('data: {"type":"response.output_text.delta","delta":"کتاب"}\r\n\r\ndata: {"type":"response.completed"}\n\n');
  assert.equal(await readAnswer(Readable.from([...data].map(x => Buffer.of(x))), () => {}), 'کتاب');
  const input = Buffer.concat([encode({ id: 1 }), encode({ id: 2 })]);
  const frames = [];
  for await (const frame of readMessages(Readable.from([input.subarray(0, 3), input.subarray(3)]))) frames.push(frame.id);
  assert.deepEqual(frames, [1, 2]);
  await assert.rejects(runHost('a'.repeat(32), 'chrome-extension://' + 'b'.repeat(32) + '/'), /Invalid caller/);
});
