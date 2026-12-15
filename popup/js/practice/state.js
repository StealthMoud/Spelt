const dueCards = [];
let reviewStartedAt = null;
let elapsedReviewMs = 0;
let onDeckUpdatedCallback = null;
let isSubmitting = false;
let practiceMode = 'spelling'; // 'spelling' or 'recall'
let lastSpellingResult = false;

export function getLastSpellingResult() { return lastSpellingResult; }
export function setLastSpellingResult(val) { lastSpellingResult = val; }

// AI session summary tracking
let sessionStats = { totalReviewed: 0, correctCount: 0, incorrectCount: 0, hardestWords: [], totalTimeMs: 0 };

export function getPracticeMode() { return practiceMode; }
export function setPracticeMode(val) { practiceMode = val; }

export function peekCard() {
  return dueCards[0] || null;
}
export function advanceDeck() {
  return dueCards.shift();
}
export function requeueCard(card) {
  if (card) dueCards.push(card);
}
export function replaceDeck(cards) {
  dueCards.length = 0;
  if (Array.isArray(cards)) dueCards.push(...cards);
}
export function getDueCards() {
  return Object.freeze([...dueCards]);
}
export function setDueCards(val) {
  replaceDeck(val);
}
// The deck is also prepared while the learner is on other tabs.
export function setPracticeVisible(visible, now = Date.now()) {
  if (visible) reviewStartedAt ??= now;
  else if (reviewStartedAt !== null) {
    elapsedReviewMs += Math.max(0, now - reviewStartedAt);
    reviewStartedAt = null;
  }
}
export function resetReviewTimer(now = Date.now()) {
  elapsedReviewMs = 0;
  if (reviewStartedAt !== null) reviewStartedAt = now;
}
export function getResponseTime(now = Date.now()) {
  const runningMs = reviewStartedAt === null ? 0 : Math.max(0, now - reviewStartedAt);
  return Math.min(60 * 60 * 1000, elapsedReviewMs + runningMs);
}
export function getOnDeckUpdated() { return onDeckUpdatedCallback; }
export function setOnDeckUpdated(val) { onDeckUpdatedCallback = val; }
export function getIsSubmitting() { return isSubmitting; }
export function setIsSubmitting(val) { isSubmitting = val; }
export function getSessionStats() { return sessionStats; }
export function resetSessionStats() {
  sessionStats = { totalReviewed: 0, correctCount: 0, incorrectCount: 0, hardestWords: [], totalTimeMs: 0 };
}
export function trackReview(word, isCorrect, timeMs) {
  sessionStats.totalReviewed++;
  if (isCorrect) sessionStats.correctCount++;
  else {
    sessionStats.incorrectCount++;
    if (word && !sessionStats.hardestWords.includes(word)) sessionStats.hardestWords.push(word);
  }
  if (timeMs > 0) sessionStats.totalTimeMs += timeMs;
}
