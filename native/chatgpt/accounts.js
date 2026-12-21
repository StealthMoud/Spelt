import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { authorize } from './login.js';
import { PLAN, RESOURCE, SpeltError, chooseModel, discovery, postForm, respond, verifyIdentity } from './openai.js';

function session(tokens, previous) {
  const scopes = tokens.scope?.split(/\s+/) || previous?.scopes || [];
  const allowed = scopes.includes(PLAN) && scopes.includes('resource.invoke');
  if (allowed && (!tokens.access_token || !tokens.refresh_token || !(tokens.expires_in > 0))) {
    throw new SpeltError('Incomplete ChatGPT session. Please sign in again.');
  }
  return {
    accessToken: tokens.access_token, refreshToken: tokens.refresh_token, idToken: tokens.id_token || previous?.idToken,
    expiresAt: Date.now() + Number(tokens.expires_in || 0) * 1000, scopes, allowed
  };
}

// A single Chrome service worker multiplexes all its views over one native
// port. Serialize credential changes here, outside of the long-running streams.
export class Accounts {
  constructor(directory, fetcher = fetch) {
    this.directory = directory;
    this.file = join(directory, 'accounts.json');
    this.fetcher = fetcher;
    this.running = new Set();
    this.queue = Promise.resolve();
  }

  update(operation) {
    const work = this.queue.then(async () => {
      if (!this.data) {
        await mkdir(this.directory, { recursive: true, mode: 0o700 });
        try {
          this.data = JSON.parse(await readFile(this.file, 'utf8'));
        } catch (error) {
          if (error.code !== 'ENOENT') throw error;
          this.data = { host: 'urn:uuid:' + randomUUID(), active: null, accounts: [] };
          await this.persist();
        }
      }
      return operation(this.data);
    });
    this.queue = work.catch(() => { this.data = null; });
    return work;
  }

  async persist() {
    const tmp = this.file + '.' + randomUUID();
    try {
      await writeFile(tmp, JSON.stringify(this.data), { mode: 0o600, flag: 'wx' });
      await rename(tmp, this.file);
    } finally {
      await rm(tmp, { force: true });
    }
  }

  status() {
    return this.update(({ active, accounts }) => ({
      active,
      accounts: accounts.map(({ id, label, session }) => ({
        id, label, signedIn: !!session, allowed: !!session?.allowed, paused: !!session?.paused
      }))
    }));
  }

  async signIn(id, open, signal) {
    const { host, account } = await this.update(data => {
      const account = data.accounts.find(a => a.id === id);
      if (id && !account) throw new SpeltError('The selected ChatGPT account is unavailable.');
      return { host: data.host, account };
    });
    await authorize({
      fetcher: this.fetcher, hostId: host, account, open, signal,
      save: ({ client, identity, tokens }) => this.update(async data => {
        let saved = data.accounts.find(a => a.client === client);
        if (saved && identity.sub !== saved.subject) throw new SpeltError('The ChatGPT account changed. Please try again.');
        const next = session(tokens);
        if (!saved) {
          saved = { id: randomUUID(), client, subject: identity.sub };
          data.accounts.push(saved);
        }
        this.stop();
        saved.label = (identity.email || identity.name || 'ChatGPT') + ' · ' + (data.accounts.indexOf(saved) + 1);
        saved.session = next;
        data.active = saved.id;
        await this.persist();
        return next.allowed;
      })
    });
  }

  stop() {
    for (const controller of this.running) controller.abort();
  }

  async signOut(id) {
    return this.update(async data => {
      const account = data.accounts.find(a => a.id === id);
      if (!account?.session) return true;
      if (data.active === id) this.stop();
      const token = account.session.refreshToken;
      let revoked = !token;
      for (let attempt = 0; token && attempt < 2; attempt++) {
        try {
          const config = await discovery(this.fetcher);
          const response = await postForm(this.fetcher, config.revocation_endpoint, {
            token, token_type_hint: 'refresh_token', client_id: account.client
          });
          revoked = response.status === 200;
          break;
        } catch (error) {
          if (error.code !== 'temporary' || attempt) break;
          await delay(500);
        }
      }
      delete account.session;
      await this.persist();
      return revoked;
    });
  }

  resume(id) {
    return this.update(async data => {
      const account = data.accounts.find(a => a.id === id);
      if (!account?.session || data.active !== id) throw new SpeltError('Sign in before resuming ChatGPT.');
      delete account.session.paused;
      await this.persist();
    });
  }

  async refresh(account) {
    const config = await discovery(this.fetcher);
    const response = await postForm(this.fetcher, config.token_endpoint, {
      grant_type: 'refresh_token', client_id: account.client,
      refresh_token: account.session.refreshToken, resource: RESOURCE
    });
    const tokens = await response.json();
    if (tokens.id_token) {
      const identity = await verifyIdentity(this.fetcher, config.jwks_uri, tokens.id_token, account.client);
      if (identity.sub !== account.subject) throw new SpeltError('The refreshed ChatGPT account did not match.');
    }
    account.session = session(tokens, account.session);
    await this.persist();
  }

  async answer(request, onDelta) {
    const controller = new AbortController();
    this.running.add(controller);
    let current;
    try {
      const credentials = await this.update(async data => {
        const account = data.accounts.find(a => a.id === request.account);
        if (!account?.session?.allowed || data.active !== account.id) {
          throw new SpeltError('Enable ChatGPT plan access in Settings first.');
        }
        current = account.session;
        if (current.paused) throw new SpeltError('Manage your ChatGPT usage in Settings before resuming.');
        if (current.expiresAt <= Date.now() + 60000) {
          await this.refresh(account);
          current = account.session;
          if (!current.allowed) throw new SpeltError('Enable ChatGPT plan access in Settings first.');
        }
        if (!current.model) current.model = await chooseModel(this.fetcher, current.accessToken);
        return current;
      });
      return await respond(this.fetcher, credentials, request, onDelta, controller.signal);
    } catch (error) {
      if (current && ['expired', 'unauthorized', 'limit'].includes(error.code)) {
        await this.update(async data => {
          const account = data.accounts.find(a => a.id === request.account);
          if (account?.session?.accessToken !== current.accessToken) return;
          if (error.code === 'expired') delete account.session;
          else if (error.code === 'limit') account.session.paused = true;
          else account.session.allowed = false;
          await this.persist();
        });
      }
      throw error;
    } finally {
      this.running.delete(controller);
    }
  }
}
