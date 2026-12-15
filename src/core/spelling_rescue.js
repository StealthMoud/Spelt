import { areSpellingVariants } from '../../shared/storage/spelling-variants.js';

export function spellingMistakeCount(card) {
  // Three successful reviews already cleared this word's old error streak.
  if ((Number(card.correctStreak) || 0) >= 3) return 0;
  const historyErrors = (Array.isArray(card.history) ? card.history : []).filter(review =>
    (review.mode === 'spelling' || review.mode === 'syntax') && review.correct === false
  ).length;
  return Math.max(0, Number(card.totalErrors) || 0, historyErrors,
    Array.isArray(card.misspellings) ? card.misspellings.length : 0);
}

export function createSpellingRescue(card, typed, isCorrect, { quick = false } = {}) {
  if (!card?.word || isCorrect) return null;
  const priorMistakes = spellingMistakeCount(card);
  if (!quick && priorMistakes < 2) return null;
  return {
    wordId: card.id,
    word: card.word.trim(),
    originalTyped: String(typed || '').trim(),
    quick,
    required: quick ? 1 : priorMistakes >= 4 ? 4 : 3,
    completed: 0,
    attempts: 0,
    assisted: false,
    finished: false
  };
}

export function rescueNeedsCopy(rescue) {
  return !rescue.finished && (rescue.assisted || (!rescue.quick && rescue.completed === 0));
}

export function revealRescueSpelling(rescue) {
  return rescue.finished ? rescue : { ...rescue, assisted: true };
}

export function attemptSpellingRescue(rescue, input) {
  if (rescue.finished) return { rescue, correct: true };
  const typed = String(input || '').trim();
  if (!typed) return { rescue, correct: false, empty: true };
  const correct = typed.toLowerCase() === rescue.word.toLowerCase()
    || areSpellingVariants(typed, rescue.word);
  const next = { ...rescue, attempts: rescue.attempts + 1 };
  if (!correct) {
    // Keep earned rounds. Correct a miss with one copy, then retry from memory.
    next.assisted = true;
    next.originalTyped = typed;
  } else {
    // A voluntary retry needs one unassisted answer, even after a corrective copy.
    if (!rescue.assisted || (!rescue.quick && rescue.completed === 0)) next.completed += 1;
    next.assisted = false;
    next.finished = next.completed >= next.required;
  }
  return { rescue: next, correct };
}

export function spellingFocus(word, mistake) {
  const target = String(word || '');
  const typed = String(mistake || '').trim().toLowerCase();
  const lower = target.toLowerCase();
  let start = 0;
  while (start < lower.length && start < typed.length && lower[start] === typed[start]) start += 1;
  let end = lower.length;
  let typedEnd = typed.length;
  while (end > start && typedEnd > start && lower[end - 1] === typed[typedEnd - 1]) {
    end -= 1;
    typedEnd -= 1;
  }
  // For an extra typed letter, highlight the correct neighboring letter.
  if (start === end) {
    start = Math.max(0, start - 1);
    end = Math.min(lower.length, Math.max(start + 1, end));
  }
  // Keep repeated letters together so a missed double letter is easy to notice.
  while (start > 0 && lower[start - 1] === lower[start]) start -= 1;
  while (end < lower.length && lower[end] === lower[end - 1]) end += 1;
  return { before: target.slice(0, start), focus: target.slice(start, end), after: target.slice(end) };
}
