// An inactive track has no scheduled review. Missing dates on active tracks
// are immediately due, including legacy cards without a practice type.
export function reviewDateFor(word, mode = 'both') {
  if (!word || word.mastered) return Infinity;
  const type = word.practiceType || 'both';
  const spelling = type === 'recall' ? Infinity : Number(word.nextDate) || 0;
  const recall = type === 'spelling' ? Infinity : Number(word.meaningNextDate) || 0;
  if (mode === 'spelling') return spelling;
  if (mode === 'recall') return recall;
  return Math.min(spelling, recall);
}

export function isDueInMode(word, mode, now = Date.now()) {
  return reviewDateFor(word, mode) <= now;
}

export function selectDueCards(words, mode, { excludeIds = new Set() } = {}) {
  const now = Date.now();
  const excludeSet = excludeIds instanceof Set ? excludeIds : new Set(Array.isArray(excludeIds) ? excludeIds : []);
  return (words || []).filter(w => {
    if (excludeSet.has(w.id)) return false;
    return isDueInMode(w, mode, now);
  });
}
