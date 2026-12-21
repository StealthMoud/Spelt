import { aiSettings } from '../../../shared/ai/provider.js';
import { chatGPT } from '../../../shared/ai/chatgpt.js';

export function initProviderSettings() {
  const byId = id => document.getElementById(id);
  const picker = document.querySelector('.provider-picker');
  const account = byId('chatgpt-account');
  const connect = byId('chatgpt-connect');
  const disconnect = byId('chatgpt-disconnect');
  const resume = byId('chatgpt-resume');
  const cancel = byId('chatgpt-cancel');
  const status = byId('chatgpt-status');
  const help = byId('chatgpt-help');
  const allow = byId('setting-allow-background-ai');
  const welcome = byId('chatgpt-welcome');
  byId('chatgpt-install').textContent = 'npm run chatgpt:install -- ' + (chrome.runtime.id || '');
  let previous, selected, version = 0, busy = false, message = '';

  function renderChatGPT(ai, login) {
    const accounts = ai.status?.accounts || [];
    if (!accounts.some(a => a.id === selected) && selected !== '') selected = ai.account?.id || '';
    const choice = accounts.find(a => a.id === selected);
    const active = !!choice && choice.id === ai.account?.id;
    const pending = login?.pending;
    const connected = active && choice.allowed;

    account.replaceChildren(...accounts.map(a => new Option(a.label + (a.id === ai.account?.id && a.signedIn ? ' (active)' : ''), a.id)),
      new Option('Add another account', ''));
    account.value = selected;
    account.disabled = busy || !!pending;
    byId('chatgpt-accounts').hidden = !accounts.length;
    byId('chatgpt-title').textContent = ai.account?.paused ? 'ChatGPT usage paused'
      : ai.configured ? 'Using ChatGPT plan' : 'Use your ChatGPT plan';
    byId('chatgpt-description').hidden = ai.configured;
    connect.hidden = connected || !!pending;
    connect.disabled = busy;
    cancel.hidden = !pending;
    resume.hidden = !connected || !choice.paused;
    disconnect.hidden = !choice?.signedIn || !!pending;
    disconnect.disabled = resume.disabled = busy;
    const error = message || login?.error;
    status.classList.toggle('error', !!error);
    status.textContent = pending ? 'Finish signing in in the browser tab. You can close this popup.'
      : error || (choice?.paused ? 'Check your limits under Manage usage, then resume when ready.'
        : choice?.signedIn && !choice.allowed ? 'Sign in again to authorize plan usage, or choose Gemini.'
          : !active && ai.configured ? 'Using ' + ai.account.label + ' until you finish switching accounts.' : '');
    if (error?.includes('helper')) help.open = true;
    else if (connected) help.open = false;
  }

  async function render() {
    const current = ++version;
    const ai = await aiSettings();
    const login = (await chrome.storage.session?.get('spelt_login'))?.spelt_login;
    if (current !== version) return;
    if (previous?.status?.active !== ai.status?.active || previous?.provider !== ai.provider) selected = undefined;
    previous = ai;
    for (const input of picker.querySelectorAll('input')) input.checked = input.value === ai.provider;
    byId('ai-off-info').hidden = ai.provider !== 'off';
    byId('gemini-options').hidden = ai.provider !== 'gemini';
    byId('chatgpt-options').hidden = ai.provider !== 'chatgpt';
    byId('ai-background-settings').hidden = !ai.configured;
    allow.checked = ai.background;
    byId('ai-background-description').textContent = ai.provider === 'chatgpt'
      ? 'Use your ChatGPT plan to prepare coaching after a miss and finish vault updates even after you close Spelt.'
      : 'Use Gemini to prepare coaching after a miss and finish vault updates even after you close Spelt.';
    if (ai.provider === 'chatgpt') {
      renderChatGPT(ai, login);
      if (ai.configured && login?.welcome && !welcome.open && !document.querySelector('dialog[open]')) {
        await navigator.locks.request('spelt-welcome', async () => {
          if ((await chrome.storage.local.get('spelt_chatgpt_welcomed')).spelt_chatgpt_welcomed) return;
          if (!document.hidden && !welcome.open) {
            welcome.showModal();
            await chrome.storage.local.set({ spelt_chatgpt_welcomed: true });
            await chrome.storage.session.remove('spelt_login');
          }
        });
      }
    }
  }

  async function run(action) {
    if (busy && action !== 'cancel') return;
    busy = true;
    message = '';
    connect.disabled = true;
    try {
      const result = await chatGPT({ action, account: selected || undefined });
      if (action === 'signOut' && !result) message = 'Signed out locally. Revoke Spelt in ChatGPT settings to finish disconnecting.';
      if (action === 'signOut' || action === 'cancel') await chrome.storage.session.remove('spelt_login');
      if (action === 'signIn') selected = undefined;
    } catch (error) {
      message = error.message;
    } finally {
      busy = false;
      await render();
    }
  }

  picker.addEventListener('change', async event => {
    const provider = event.target.value;
    message = '';
    await chrome.storage.local.set({ spelt_ai_provider: provider });
    if (provider === 'chatgpt' && previous?.account) run('status');
  });
  allow.addEventListener('change', () => {
    if (!previous?.configured) return;
    const values = previous.provider === 'chatgpt'
      ? { spelt_chatgpt_background_ai: allow.checked ? previous.account.id : null }
      : { spelt_allow_background_ai: allow.checked };
    chrome.storage.local.set(values);
  });
  account.addEventListener('change', () => {
    selected = account.value;
    message = '';
    render();
  });
  connect.addEventListener('click', () => run('signIn'));
  disconnect.addEventListener('click', () => run('signOut'));
  cancel.addEventListener('click', () => run('cancel'));
  resume.addEventListener('click', () => run('resume'));
  chrome.storage.onChanged.addListener(changes => {
    if (['spelt_ai_provider', 'spelt_chatgpt', 'spelt_login', 'spelt_gemini_keys', 'spelt_gemini_key',
      'spelt_allow_background_ai', 'spelt_chatgpt_background_ai'].some(key => key in changes)) render();
  });
  document.addEventListener('visibilitychange', () => { if (!document.hidden) render(); });
  render();
}
