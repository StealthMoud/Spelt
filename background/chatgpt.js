import { PORT, setWorkerRequest } from '../shared/ai/chatgpt.js';
import { activeAccount, aiSettings } from '../shared/ai/provider.js';

const HOST = 'org.spelt.chatgpt';
const MISSING = 'Spelt could not reach its ChatGPT helper. Check the installation instructions in Settings.';
const pending = new Map();
let native, idle, installation, signingIn = false;

function release() {
  clearTimeout(idle);
  if (!pending.size && native) {
    idle = setTimeout(() => {
      native?.disconnect();
      native = null;
    }, 10000);
  }
}

function connect() {
  if (typeof chrome.runtime.connectNative !== 'function') {
    throw new Error('Chrome needs to reload Spelt. Open chrome://extensions, reload Spelt and try again.');
  }
  const port = chrome.runtime.connectNative(HOST);
  port.onDisconnect.addListener(() => {
    void chrome.runtime.lastError;
    if (native !== port) return;
    native = null;
    for (const job of pending.values()) job.reject(new Error(MISSING));
  });
  port.onMessage.addListener(message => {
    const job = pending.get(message.id);
    if (!job) return;
    if (message.url && job.action === 'signIn') {
      const url = new URL(message.url);
      if (url.origin !== 'https://auth.openai.com' || url.pathname !== '/api/accounts/authorize') {
        job.reject(new Error('Invalid sign-in destination.'));
        return;
      }
      chrome.tabs.create({ url: url.href }).catch(() => job.reject(new Error('Could not open the sign-in tab.')));
    } else if (typeof message.delta === 'string') {
      job.partial += message.delta;
      job.onChunk?.(job.partial);
    } else job.resolve(message);
  });
  return port;
}

async function installationId() {
  const stored = await chrome.storage.local.get('spelt_chatgpt_installation');
  if (stored.spelt_chatgpt_installation) return stored.spelt_chatgpt_installation;
  const id = crypto.randomUUID();
  await chrome.storage.local.set({ spelt_chatgpt_installation: id });
  return id;
}

async function exchange(request, onChunk) {
  const profile = await (installation ||= installationId());
  clearTimeout(idle);
  native ||= connect();
  const id = crypto.randomUUID();
  const timeout = request.action === 'signIn' ? 220000 : 110000;
  let timer;
  try {
    return await new Promise((resolve, reject) => {
      timer = setTimeout(() => reject(new Error('The ChatGPT helper timed out. Check Settings.')), timeout);
      pending.set(id, { action: request.action, onChunk, partial: '', resolve, reject });
      native.postMessage({ ...request, id, installation: profile });
    });
  } finally {
    pending.delete(id);
    clearTimeout(timer);
    release();
  }
}

async function updateStatus(status) {
  // Save only display metadata. No authorization data belongs in Chrome storage.
  const accounts = status.accounts.map(({ id, label, signedIn, allowed, paused }) =>
    ({ id, label, signedIn, allowed, paused }));
  const next = { active: status.active, accounts };
  const previous = (await chrome.storage.local.get('spelt_chatgpt')).spelt_chatgpt;
  const changes = { spelt_chatgpt: next };
  if (previous?.active !== next.active || !activeAccount(next)?.allowed) changes.spelt_chatgpt_background_ai = null;
  await chrome.storage.local.set(changes);
}

async function handle(request, onChunk) {
  const { action, account } = request;
  if (!['signIn', 'signOut', 'answer', 'status', 'cancel', 'resume'].includes(action)) throw new Error('Unsupported request.');
  if (action === 'answer') {
    const ai = await aiSettings();
    if (ai.provider !== 'chatgpt' || !ai.configured || account !== ai.account.id ||
        (request.backgroundFor && (!ai.background || request.backgroundFor !== ai.identity))) {
      throw new Error('Your AI settings changed. Please try again.');
    }
  }
  if (action === 'signIn' && signingIn) throw new Error('Finish signing in in the browser tab.');
  if (action === 'signIn') signingIn = true;
  try {
    if (action === 'signIn') await chrome.storage.session.set({ spelt_login: { pending: true } });
    const result = await exchange(request, onChunk);
    if (result.status) await updateStatus(result.status);
    if (result.error) throw new Error(result.error);
    if (action === 'signIn') {
      const allowed = activeAccount(result.status)?.allowed;
      const { spelt_chatgpt_welcomed } = await chrome.storage.local.get('spelt_chatgpt_welcomed');
      await chrome.storage.session.set({ spelt_login: { welcome: !!allowed && !spelt_chatgpt_welcomed } });
    }
    return result.value;
  } catch (error) {
    if (action === 'signIn') await chrome.storage.session.set({ spelt_login: { error: error.message } });
    throw error;
  } finally {
    if (action === 'signIn') signingIn = false;
  }
}

export function registerChatGPT() {
  setWorkerRequest(handle);
  chrome.runtime.onConnect.addListener(port => {
    if (port.name !== PORT || port.sender?.id !== chrome.runtime.id ||
        port.sender.url?.split(/[?#]/)[0] !== chrome.runtime.getURL('dist/popup.html')) return;
    let open = true;
    const send = message => { if (open) port.postMessage(message); };
    port.onDisconnect.addListener(() => { open = false; });
    port.onMessage.addListener(request => {
      handle(request, partial => send({ partial }))
        .then(value => send({ value: value ?? null }), error => send({ error: error.message }));
    });
  });
}
