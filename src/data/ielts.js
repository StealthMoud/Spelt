import { getStored, setStored } from './storage.js';
import { normalizeIeltsMistake, validateIeltsMistake, normalizeIeltsAnswer, sameIeltsMistake, applyIeltsReview, mergeIeltsMistakes, createIeltsMistakesBatch } from '../core/ielts.js';

export const IELTS_STORAGE_KEY = 'spelt_ielts_mistakes';
let writeQueue = Promise.resolve();

export async function getIeltsMistakes() {
  const stored = await getStored(IELTS_STORAGE_KEY);
  return Array.isArray(stored) ? stored.map(item => normalizeIeltsMistake(item)).filter(Boolean) : [];
}

function updateMistakes(update) {
  const task = async () => {
    const mistakes = await getIeltsMistakes();
    const result = update(mistakes);
    await setStored(IELTS_STORAGE_KEY, mistakes);
    return result;
  };
  const run = () => typeof navigator !== 'undefined' && navigator.locks?.request
    ? navigator.locks.request('spelt_ielts_write', task) : task();
  const result = writeQueue.then(run, run);
  writeQueue = result.catch(() => {});
  return result;
}

export function saveIeltsMistake(input, id = null) {
  const fields = validateIeltsMistake(input);
  return updateMistakes(mistakes => {
    const index = id ? mistakes.findIndex(item => item.id === id) : -1;
    if (id && index === -1) throw new Error('This mistake was removed. Add it again to save it.');
    if (mistakes.some(item => item.id !== id && sameIeltsMistake(item, fields))) throw new Error('This mistake is already saved. You can edit it in your list.');
    if (!id && mistakes.length >= 10000) throw new Error('Your notebook is full. Remove a mistake before adding another.');
    const previous = index >= 0 ? mistakes[index] : null;
    const answerChanged = previous && normalizeIeltsAnswer(previous.answer) !== normalizeIeltsAnswer(fields.answer);
    const item = normalizeIeltsMistake({ ...previous, ...fields, updatedAt: Date.now(),
      ...(answerChanged ? { reviewCount: 0, lapses: 0, correctStreak: 0, lastReviewed: 0, nextReview: 0 } : {}) });
    if (index >= 0) mistakes[index] = item;
    else mistakes.push(item);
    return item;
  });
}

export function saveIeltsMistakes(inputs) {
  return updateMistakes(mistakes => {
    // Validate the entire batch against fresh storage while holding the write
    // lock. A bad row or a failed write must not leave a partially saved batch.
    const added = createIeltsMistakesBatch(inputs, mistakes);
    mistakes.push(...added);
    return added;
  });
}

export function deleteIeltsMistake(id) {
  return updateMistakes(mistakes => {
    const index = mistakes.findIndex(item => item.id === id);
    if (index >= 0) mistakes.splice(index, 1);
  });
}

export function reviewIeltsMistake(id, answer, expectedAnswer) {
  return updateMistakes(mistakes => {
    const index = mistakes.findIndex(item => item.id === id);
    if (index < 0) throw new Error('This mistake was removed. End this review and start again.');
    if (normalizeIeltsAnswer(mistakes[index].answer) !== normalizeIeltsAnswer(expectedAnswer)) {
      throw new Error('The saved correction changed. End this review and start again.');
    }
    const result = applyIeltsReview(mistakes[index], answer);
    mistakes[index] = result.mistake;
    return result;
  });
}

export function importIeltsMistakes(incoming) {
  return updateMistakes(mistakes => {
    const result = mergeIeltsMistakes(mistakes, incoming);
    if (result.mistakes.length > 10000) throw new Error('The merged IELTS notebook would exceed 10,000 mistakes.');
    mistakes.splice(0, mistakes.length, ...result.mistakes);
    return result.added;
  });
}
