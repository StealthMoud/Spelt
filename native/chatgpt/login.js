import { createHash, randomBytes } from 'node:crypto';
import { createServer } from 'node:http';
import { RESOURCE, SCOPES, SpeltError, discovery, postForm, verifyIdentity } from './openai.js';

const random = () => randomBytes(32).toString('base64url');
const REGISTER = 'dynamic_agent_client';
const CALLBACK = '/auth/callback';

function finishPage(response, success, plan) {
  const title = success ? (plan ? 'ChatGPT is connected' : 'Signed in without plan access') : 'Sign-in stopped';
  const detail = success && plan
    ? 'Open Spelt to try a memory hint. You can close this tab.'
    : 'Open Spelt settings to review your connection and try again.';
  response.writeHead(200, {
    'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store',
    'Referrer-Policy': 'no-referrer', 'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'"
  });
  response.end(`<!doctype html><html lang="en"><meta charset="utf-8"><title>Spelt</title>
  <style>body{background:#151e1c;color:#fff4df;font:18px/1.6 system-ui;margin:15vh auto;padding:24px;max-width:480px}
  strong{color:#ffb74b}h1,strong{font: bold 34px/1.2 Georgia,serif}</style>
  <strong>spelt.</strong><h1>${title}</h1><p>${detail}</p></html>`);
}

export async function authorize({ fetcher, hostId, account, open, save, signal }) {
  const config = await discovery(fetcher);
  const state = random(), nonce = random(), verifier = random();
  const challenge = createHash('sha256').update(verifier).digest('base64url');
  let redirect, claimed = false;
  const server = createServer();
  const controller = AbortSignal.any([signal, AbortSignal.timeout(180000)]);
  try {
    await new Promise((resolve, reject) => {
      server.once('error', reject);
      server.listen(0, '127.0.0.1', resolve);
    });
    redirect = `http://127.0.0.1:${server.address().port}${CALLBACK}`;
    const url = new URL(config.authorization_endpoint);
    url.search = new URLSearchParams({
      client_id: account?.client || REGISTER, ext_agent_host_id: hostId,
      response_type: 'code', redirect_uri: redirect, scope: SCOPES, resource: RESOURCE,
      state, nonce, code_challenge_method: 'S256', code_challenge: challenge
    });
    if (!account) url.searchParams.set('agent_name_hint', 'Spelt');
    else if (account.session && !account.session.allowed) url.searchParams.set('prompt', 'consent');

    return await new Promise((resolve, reject) => {
      const cancel = () => reject(new SpeltError('Sign-in was cancelled or timed out. You can try again.'));
      if (controller.aborted) return cancel();
      controller.addEventListener('abort', cancel, { once: true });
      server.on('request', async (req, res) => {
        if (claimed || req.method !== 'GET' || req.headers.host !== new URL(redirect).host ||
            req.url.split('?')[0] !== CALLBACK) {
          res.writeHead(404).end();
          return;
        }
        const params = new URL(req.url, redirect).searchParams;
        if (params.getAll('state').length !== 1 || params.get('state') !== state) {
          res.writeHead(400).end('Invalid sign-in request.');
          return;
        }
        claimed = true;
        try {
          if (params.has('error')) throw new SpeltError('Sign-in was declined. You can choose Gemini or try again.');
          const client = params.get('client_id') || account?.client;
          if (!client || client === REGISTER || (account && client !== account.client) ||
              !params.get('code') || params.getAll('code').length !== 1 || params.getAll('client_id').length > 1) {
            throw new SpeltError('Incomplete ChatGPT registration. Start sign-in again.');
          }
          const response = await postForm(fetcher, config.token_endpoint, {
            grant_type: 'authorization_code', client_id: client, code: params.get('code'),
            redirect_uri: redirect, code_verifier: verifier, resource: RESOURCE
          });
          const tokens = await response.json();
          const identity = await verifyIdentity(fetcher, config.jwks_uri, tokens.id_token, client, nonce);
          if (account && identity.sub !== account.subject) throw new SpeltError('Choose the previously connected account or add another.');
          controller.throwIfAborted();
          const allowed = await save({ client, identity, tokens });
          finishPage(res, true, allowed);
          resolve();
        } catch (error) {
          finishPage(res, false);
          reject(error);
        }
      });
      open(url.href);
    });
  } finally {
    server.close();
    server.closeIdleConnections();
  }
}
