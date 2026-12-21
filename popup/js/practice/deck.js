import { getWords } from '../../../shared/storage.js';
import { selectDueCards, reviewDateFor } from '../../../src/core/selectors.js';
import { getDueCards, setDueCards, getOnDeckUpdated, resetReviewTimer, getPracticeMode, getIsSubmitting } from './state.js';
import { prioritizeDueCards } from '../../../src/core/learning.js';
import { populateBackFace } from './actions.js';
import { populateFrontFace } from './front_face.js';
import { setupAIHintButton, setupBackAIHintButton, setupAIWritingPractice, setupAISpellingFeedback, triggerSessionSummary, resetCardScope } from './ai_panels.js';
import { resetSpellingRescue, isSpellingRescuePending, focusSpellingRescue } from './spelling_rescue.js';

let initialTotalDue = 0;

let deckVersion = 0;
let deckMode;

export async function loadPracticeDeck() {
  return syncPracticeDeck({ reset: true });
}

export async function removePracticeCard(wordId) {
  deckVersion++;
  const cards = getDueCards();
  const remaining = cards.filter(card => card.id !== wordId);
  // A deletion shrinks the session; it must not earn review credit.
  initialTotalDue = Math.max(0, initialTotalDue - (cards.length - remaining.length));
  setDueCards(remaining);
  showPracticeCard();
  await getOnDeckUpdated()?.();
}

function renderProgress(remaining) {
  const reviewed = Math.max(0, initialTotalDue - remaining);
  const pct = initialTotalDue ? Math.round(reviewed / initialTotalDue * 100) : 0;
  const fill = document.getElementById('practice-progress-fill');
  fill.style.width = `${pct}%`;
  fill.parentElement.setAttribute('aria-valuenow', String(pct));
  document.getElementById('practice-progress-text').textContent = initialTotalDue
    ? `${reviewed} of ${initialTotalDue} words reviewed` : 'No reviews due';
  document.getElementById('practice-remaining').textContent = remaining ? `${remaining} left` : '';
}

function renderEmptyState(words, mode) {
  const title = document.getElementById('empty-state-title');
  const message = document.getElementById('empty-state-message');
  const switchButton = document.getElementById('practice-switch-mode');
  const otherMode = mode === 'recall' ? 'spelling' : 'recall';
  const otherCount = selectDueCards(words, otherMode).length;
  switchButton.hidden = !otherCount;
  switchButton.dataset.mode = otherMode;
  switchButton.textContent = `Practice ${otherMode} (${otherCount}) →`;
  if (!words.length) {
    title.textContent = 'Add your first word';
    message.textContent = 'Choose a collection on Today or save a word in Discover.';
  } else if (otherCount) {
    title.textContent = `${mode === 'recall' ? 'Recall' : 'Spelling'} is up to date`;
    message.textContent = `${otherCount} ${otherCount === 1 ? 'word is' : 'words are'} ready for ${otherMode} practice.`;
  } else {
    title.textContent = 'All caught up';
    const next = words.reduce((date, word) => Math.min(date, reviewDateFor(word)), Infinity);
    message.textContent = Number.isFinite(next)
      ? `Your next review is ${new Date(next).toLocaleString('en', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}.`
      : 'You can add a new word or choose Re-study in the Vault.';
  }
}

export function focusPracticeCard() {
  if (!document.getElementById('practice-tab').classList.contains('active') || document.querySelector('dialog[open]')) return;
  const deck = document.getElementById('popup-deck-card');
  if (deck.dataset.mode !== getPracticeMode() || getIsSubmitting()) return;
  if (isSpellingRescuePending()) return focusSpellingRescue();
  let target = getPracticeMode() === 'recall' ? 'reveal-recall-btn' : 'practice-definition';
  if (!getDueCards().length) target = 'empty-state-title';
  else if (deck.classList.contains('flipped')) target = 'back-word-display';
  document.querySelector('.popup-main').scrollTop = 0;
  document.getElementById(target).focus({ preventScroll: target === 'practice-definition' });
}

export function showPracticeCard(words) {
  const version = ++deckVersion;
  resetSpellingRescue();
  const cardEl = document.getElementById('popup-deck-card');
  const emptyEl = document.getElementById('popup-deck-empty-state');
  const spellInput = document.getElementById('spelling-input');
  const dueCards = getDueCards();
  const mode = getPracticeMode();

  cardEl.dataset.mode = mode;
  document.getElementById('recall-front-example-container').open = false;
  document.getElementById('first-letter-hint').textContent = 'First letter';
  for (const id of ['practice-translate-btn', 'back-translate-btn']) {
    document.getElementById(id).classList.remove('active');
  }

  // Update mode description
  const descEl = document.getElementById('practice-mode-description');
  if (descEl) {
    descEl.textContent = mode === 'recall'
      ? 'Read the word. Remember its meaning before you reveal.'
      : 'Read the clues, listen if you like, then try the spelling.';
  }

  renderProgress(dueCards.length);
  document.getElementById('practice-save-error').classList.add('hidden');
  document.getElementById('practice-bottom-sheet').classList.add('hidden');
  const signal = resetCardScope();
  if (!dueCards.length) {
    cardEl.classList.add('hidden');
    emptyEl.classList.remove('hidden');
    if (words) renderEmptyState(words, mode);
    else getWords().then(fresh => {
      if (version === deckVersion) renderEmptyState(fresh, mode);
    }).catch(console.error);
    triggerSessionSummary();
    return;
  }

  cardEl.classList.remove('hidden'); emptyEl.classList.add('hidden');
  cardEl.classList.remove('flipped'); spellInput.value = '';
  cardEl.querySelector('.card-front').inert = false;
  cardEl.querySelector('.card-back').inert = true;
  resetReviewTimer();
  const card = dueCards[0];

  // Show AI components if configured
  setupAIHintButton(card, signal);
  setupBackAIHintButton(card, signal);
  setupAIWritingPractice(card, signal);
  setupAISpellingFeedback(signal);

  populateFrontFace(card, signal);
  // A review in another window can replace the card while the old answer has focus.
  if (document.activeElement === spellInput) focusPracticeCard();
}

export async function syncPracticeDeck({ reset = false } = {}) {
  if (getIsSubmitting()) return;
  const version = ++deckVersion;
  const mode = getPracticeMode();
  const words = await getWords();
  if (version !== deckVersion || mode !== getPracticeMode() || getIsSubmitting()) return;

  // Persisted dates determine eligibility, including same-day re-study and Again.
  // Keep the order of surviving cards so a retry stays at the back of the queue.
  const restart = reset || mode !== deckMode;
  const previous = restart ? [] : getDueCards();
  const pending = new Map(selectDueCards(words, mode).map(card => [card.id, card]));
  const due = [];
  for (const card of previous) {
    if (pending.has(card.id)) {
      due.push(pending.get(card.id));
      pending.delete(card.id);
    }
  }
  due.push(...prioritizeDueCards([...pending.values()], mode));
  const completed = restart ? 0 : Math.max(0, initialTotalDue - previous.length);
  initialTotalDue = completed + due.length;
  deckMode = mode;
  setDueCards(due);
  getOnDeckUpdated()?.();

  const active = due[0];
  if (restart || previous[0]?.id !== active?.id || previous[0]?.word !== active?.word) {
    showPracticeCard(words);
    return;
  }
  renderProgress(due.length);
  if (!active) {
    renderEmptyState(words, mode);
    return;
  }

  // Refresh edited clues without discarding a draft or an in-progress rescue.
  const signal = resetCardScope();
  setupAIHintButton(active, signal);
  setupBackAIHintButton(active, signal);
  setupAIWritingPractice(active, signal);
  setupAISpellingFeedback(signal);
  populateFrontFace(active, signal);
  if (document.getElementById('popup-deck-card').classList.contains('flipped')) populateBackFace(active);
}
