import { peekCard, advanceDeck, requeueCard, getResponseTime, getOnDeckUpdated, getIsSubmitting, setIsSubmitting, getPracticeMode, trackReview, getLastSpellingResult } from './state.js';
import { showPracticeCard, syncPracticeDeck, focusPracticeCard } from './deck.js';
import { trackSession } from './session.js';
import { isSpellingRescuePending, focusSpellingRescue } from './spelling_rescue.js';

function reviewWordInBackground(card, q, typedWrongWord, responseTimeMs, mode, mastered) {
  return new Promise((resolve, reject) => {
    chrome.runtime.sendMessage({
      action: 'reviewWord',
      wordId: card.id,
      expectedWord: card.word,
      mastered,
      q,
      typedWrongWord,
      responseTimeMs,
      mode
    }, (response) => {
      if (chrome.runtime.lastError) {
        reject(new Error(chrome.runtime.lastError.message));
      } else if (response && response.success) {
        resolve(response.card);
      } else {
        reject(Object.assign(new Error(response?.error || 'Failed to review word'), { code: response?.code }));
      }
    });
  });
}

export async function submitMasteredRating(card) {
  // The confirmation may have been open while another window changed the deck.
  if (peekCard()?.id !== card.id || peekCard()?.word !== card.word) return;
  await submitRating(5, true);
}

export async function submitRating(score, mastered = false) {
  if (isSpellingRescuePending()) { focusSpellingRescue(); return; }
  const card = peekCard();
  const deck = document.getElementById('popup-deck-card');
  if (getIsSubmitting() || !card || !deck.classList.contains('flipped')) return;

  const mode = getPracticeMode();
  if (deck.dataset.mode !== mode) return;
  const correct = mode === 'recall' ? score >= 3 : getLastSpellingResult();
  const wrongAnswer = mode === 'spelling' && !correct ? document.getElementById('spelling-input').value.trim() : null;
  const responseTime = getResponseTime();
  const error = document.getElementById('practice-save-error');
  error.classList.add('hidden');
  setIsSubmitting(true);
  deck.setAttribute('aria-busy', 'true');
  let updated;
  try {
    updated = await reviewWordInBackground(card, score, wrongAnswer, responseTime, mode, mastered);
  } catch (err) {
    setIsSubmitting(false);
    deck.removeAttribute('aria-busy');
    if (err.code === 'STALE_REVIEW') await syncPracticeDeck();
    error.textContent = err.code === 'STALE_REVIEW'
      ? 'This word changed in another window. Practice has been refreshed.'
      : `Could not save your review. ${err.message}`;
    error.classList.remove('hidden');
    error.scrollIntoView({ block: 'nearest' });
    return;
  }

  trackReview(card.word, correct, responseTime);
  await trackSession(correct, responseTime);
  advanceDeck();
  if (score < 3) requeueCard(updated);
  setIsSubmitting(false);
  deck.removeAttribute('aria-busy');
  showPracticeCard();
  getOnDeckUpdated()?.();

  focusPracticeCard();
}
