import { askGemini, askGeminiText, askGeminiTextStream, isGeminiConfigured } from '../storage/gemini.js';
import { chatGPT } from './chatgpt.js';

export function activeAccount(status) {
  return status?.accounts?.find(account => account.id === status.active);
}

export async function aiSettings() {
  const keys = ['spelt_ai_provider', 'spelt_chatgpt', 'spelt_allow_background_ai', 'spelt_chatgpt_background_ai'];
  const settings = globalThis.chrome?.storage?.local
    ? await new Promise(resolve => chrome.storage.local.get(keys, resolve)) : {};
  const provider = settings.spelt_ai_provider || (await isGeminiConfigured() ? 'gemini' : 'off');
  const account = activeAccount(settings.spelt_chatgpt);
  const configured = provider === 'chatgpt' ? !!account?.allowed && !account.paused
    : provider === 'gemini' && await isGeminiConfigured();
  const background = provider === 'chatgpt' ? settings.spelt_chatgpt_background_ai === account?.id && !!account
    : provider === 'gemini' && !!settings.spelt_allow_background_ai;
  return { provider, configured, background, account, status: settings.spelt_chatgpt,
    identity: provider === 'chatgpt' ? 'chatgpt/' + account?.id : provider };
}

export async function isAiConfigured() {
  return (await aiSettings()).configured;
}

// Bind a request to one provider. A failed or interrupted ChatGPT request must
// never be sent again automatically or silently handed to a different provider.
async function generate(prompt, options, json, onChunk) {
  const ai = await aiSettings();
  const { backgroundFor, ...generation } = options;
  if (backgroundFor !== undefined && (!ai.background || backgroundFor !== ai.identity)) {
    throw new Error('Background AI settings changed. Restart the task in Settings.');
  }
  if (ai.provider === 'chatgpt' && ai.account?.paused) throw new Error('Manage ChatGPT usage in Settings before resuming.');
  if (!ai.configured) throw new Error('Connect ChatGPT or Gemini in Settings to use AI.');
  if (ai.provider === 'chatgpt') {
    const answer = await chatGPT({ action: 'answer', account: ai.account.id, prompt, json, backgroundFor }, onChunk);
    if (!json) return answer;
    try {
      const result = JSON.parse(answer.replace(/^```(?:json)?\s*|\s*```$/gi, ''));
      if (result && typeof result === 'object' && !Array.isArray(result)) return result;
    } catch { /* Leave existing words untouched if the reply is malformed. */ }
    throw new Error('ChatGPT returned an incomplete entry. Try again.');
  }

  if (json) return askGemini(prompt, generation);
  if (!onChunk) return askGeminiText(prompt, generation);
  try {
    return await askGeminiTextStream(prompt, generation, onChunk);
  } catch (error) {
    const latest = await aiSettings();
    if (latest.provider !== 'gemini' || (backgroundFor && !latest.background)) throw error;
    const text = await askGeminiText(prompt, generation);
    onChunk(text);
    return text;
  }
}

export const askAI = (prompt, options = {}) => generate(prompt, options, true);
export const askAIText = (prompt, options = {}) => generate(prompt, options, false);
export const askAITextStream = (prompt, options = {}, onChunk) => generate(prompt, options, false, onChunk);
