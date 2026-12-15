export const IELTS_CATEGORIES = {
  plural: 'Singular / plural',
  hyphen: 'Hyphens',
  spacing: 'Word spacing',
  spelling: 'Spelling',
  word_form: 'Word endings',
  other: 'Other word mistake'
};

export const IELTS_INTERVALS = [1, 3, 7, 14, 30];
const DAY = 86400000;

// Case and typographic equivalents do not obscure the detail being practised.
// Spaces, endings, and the presence of a hyphen remain significant.
export function normalizeIeltsAnswer(value) {
  return String(value ?? '').normalize('NFC').trim().toLowerCase()
    .replace(/[\u2010\u2011]/g, '-').replace(/[\u2018\u2019]/g, "'")
    .replace(/\s+/g, ' ');
}

export function suggestIeltsCategory(written, answer) {
  const a = normalizeIeltsAnswer(written), b = normalizeIeltsAnswer(answer);
  if (!a || !b || a === b) return 'spelling';
  if (a.replace(/[-\s]/g, '') === b.replace(/[-\s]/g, '')) {
    return a.includes('-') || b.includes('-') ? 'hyphen' : 'spacing';
  }
  if (a + 's' === b || b + 's' === a || a + 'es' === b || b + 'es' === a ||
      a.replace(/y$/, 'ies') === b || b.replace(/y$/, 'ies') === a) return 'plural';
  return 'spelling';
}

export function validateIeltsMistake(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('Enter a word mistake.');
  const written = typeof input.written === 'string' ? input.written.trim() : '';
  const answer = typeof input.answer === 'string' ? input.answer.trim() : '';
  if (!written || !answer) throw new Error('Add both what you wrote and the correct answer.');
  if (written.length > 160 || answer.length > 160) throw new Error('Keep each answer to 160 characters or fewer.');
  if (normalizeIeltsAnswer(written) === normalizeIeltsAnswer(answer)) throw new Error('The correction must differ from what you wrote.');
  const category = Object.hasOwn(IELTS_CATEGORIES, input.category) ? input.category : suggestIeltsCategory(written, answer);
  const context = typeof input.context === 'string' ? input.context.trim().slice(0, 1000) : '';
  const note = typeof input.note === 'string' ? input.note.trim().slice(0, 1000) : '';
  return { written, answer, category, context, note };
}

export function normalizeIeltsMistake(input, now = Date.now()) {
  let fields;
  try { fields = validateIeltsMistake(input); } catch { return null; }
  const count = value => Number.isFinite(value) ? Math.min(1000000, Math.max(0, Math.floor(value))) : 0;
  const date = (value, fallback) => Number.isFinite(value) && value >= 0 && value <= 8640000000000000 ? value : fallback;
  const reviewCount = count(input.reviewCount);
  return {
    ...fields,
    id: typeof input.id === 'string' && input.id.length > 0 && input.id.length <= 100 ? input.id : crypto.randomUUID(),
    createdAt: date(input.createdAt, now), updatedAt: date(input.updatedAt, now),
    reviewCount, lapses: Math.min(reviewCount, count(input.lapses)),
    correctStreak: Math.min(reviewCount, count(input.correctStreak)),
    lastReviewed: date(input.lastReviewed, 0), nextReview: date(input.nextReview, 0)
  };
}

export function sameIeltsMistake(a, b) {
  return normalizeIeltsAnswer(a.written) === normalizeIeltsAnswer(b.written) &&
    normalizeIeltsAnswer(a.answer) === normalizeIeltsAnswer(b.answer);
}

export const IELTS_BATCH_LIMIT = 100;

export function createIeltsMistakesBatch(inputs, existing = [], now = Date.now()) {
  if (!Array.isArray(inputs) || inputs.length === 0) throw new Error('Add at least one mistake.');
  if (inputs.length > IELTS_BATCH_LIMIT) throw new Error(`Save up to ${IELTS_BATCH_LIMIT} mistakes at a time.`);
  if (existing.length + inputs.length > 10000) throw new Error('Your notebook is full. Remove some mistakes before saving this batch.');
  const key = item => JSON.stringify([normalizeIeltsAnswer(item.written), normalizeIeltsAnswer(item.answer)]);
  const savedKeys = new Set(existing.map(key));
  const draftKeys = new Set();
  return inputs.map((input, index) => {
    try {
      const fields = validateIeltsMistake(input);
      const pair = key(fields);
      if (savedKeys.has(pair)) throw new Error('This mistake is already saved. You can edit it in your list.');
      if (draftKeys.has(pair)) throw new Error('This mistake appears twice in your unsaved rows.');
      draftKeys.add(pair);
      return normalizeIeltsMistake({ ...fields, createdAt: now, updatedAt: now }, now);
    } catch (cause) {
      const error = new Error(`Mistake ${index + 1}: ${cause.message}`);
      error.rowIndex = index;
      throw error;
    }
  });
}

export function applyIeltsReview(mistake, answer, now = Date.now()) {
  const correct = answer !== null && normalizeIeltsAnswer(answer) === normalizeIeltsAnswer(mistake.answer);
  const correctStreak = correct ? mistake.correctStreak + 1 : 0;
  const days = correct ? IELTS_INTERVALS[Math.min(correctStreak - 1, IELTS_INTERVALS.length - 1)] : 0;
  return {
    correct,
    mistake: { ...mistake, reviewCount: mistake.reviewCount + 1, correctStreak,
      lapses: mistake.lapses + (correct ? 0 : 1), lastReviewed: now, nextReview: now + days * DAY }
  };
}

export function selectIeltsMistakes(mistakes, { category = 'all', query = '', dueOnly = false, now = Date.now() } = {}) {
  const search = normalizeIeltsAnswer(query);
  return mistakes.filter(item => (category === 'all' || item.category === category) &&
    (!dueOnly || item.nextReview <= now) &&
    normalizeIeltsAnswer(`${item.written} ${item.answer} ${item.context} ${item.note}`).includes(search))
    .sort((a, b) => a.nextReview - b.nextReview || b.createdAt - a.createdAt);
}

export function normalizeIeltsBackup(value) {
  if (value === undefined) return [];
  if (!Array.isArray(value)) throw new Error('The IELTS mistakes in this backup must be a list.');
  if (value.length > 10000) throw new Error('This backup contains more than 10,000 IELTS mistakes.');
  return value.map(item => {
    const normalized = normalizeIeltsMistake(item);
    if (!normalized) throw new Error('An IELTS mistake is missing a valid written answer or correction.');
    return normalized;
  });
}

export function mergeIeltsMistakes(existing, incoming) {
  const merged = [...existing];
  let added = 0;
  for (const item of incoming) {
    // A merge preserves the current correction and review progress.
    if (merged.some(saved => saved.id === item.id || sameIeltsMistake(saved, item))) continue;
    merged.push(item);
    added++;
  }
  return { mistakes: merged, added };
}

export function ieltsDifference(written, answer) {
  const a = Array.from(written), b = Array.from(answer);
  let start = 0, end = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start++;
  while (end < a.length - start && end < b.length - start && a[a.length - 1 - end] === b[b.length - 1 - end]) end++;
  const split = chars => ({ before: chars.slice(0, start).join(''), change: chars.slice(start, chars.length - end).join(''), after: end ? chars.slice(-end).join('') : '' });
  return { written: split(a), answer: split(b) };
}
