import { setOnDeckUpdated, getDueCards, getPracticeMode, setPracticeVisible } from './practice/state.js';
import { loadPracticeDeck, syncPracticeDeck } from './practice/card.js';
import { registerPracticeListeners } from './practice/listeners.js';
import { registerKeydowns } from './practice/keydowns.js';
import { initSpellingRescue } from './practice/spelling_rescue.js';

export { syncPracticeDeck, loadPracticeDeck, getDueCards, getPracticeMode, setPracticeVisible };

export async function initPractice(onDeckUpdated) {
  setOnDeckUpdated(onDeckUpdated);
  initSpellingRescue();
  await registerPracticeListeners();
  registerKeydowns();
  await loadPracticeDeck();
}
