import test from 'node:test';
import assert from 'node:assert/strict';
import { getWordsRaw, saveWords, setStored } from '../src/data/storage.js';
import { getNextReviewDate, setWordMastery } from '../src/core/srs.js';
import { isDueInMode, reviewDateFor } from '../src/core/selectors.js';
import { learningSummary, localDay, previousDay } from '../src/core/learning.js';
import { normalizeBackupMetadata } from '../src/data/backup.js';
import { getResponseTime, resetReviewTimer, setPracticeVisible } from '../popup/js/practice/state.js';
import { calculateSummary } from '../popup/js/stats/summary_calc.js';
import { calculateCardStates, calculateForecast } from '../popup/js/stats/states_calc.js';
import { formatTimeUntil } from '../popup/js/vault/filter.js';
import { reviewWord } from '../shared/storage/reviews.js';
import { getStreak } from '../shared/storage/sessions.js';

const card = { id: 'a', word: 'alpha', practiceType: 'both', rep: 0, interval: 1, ef: 2.5 };

test('review timing excludes other panels and survives pausing and resuming', () => {
  resetReviewTimer(100);
  assert.equal(getResponseTime(5000), 0);
  setPracticeVisible(true, 5000);
  setPracticeVisible(true, 6500);
  setPracticeVisible(false, 7000);
  assert.equal(getResponseTime(30000), 2000);
  setPracticeVisible(true, 40000);
  assert.equal(getResponseTime(40500), 2500);
  resetReviewTimer(41000);
  assert.equal(getResponseTime(42000), 1000);
  setPracticeVisible(false, 42000);
  resetReviewTimer();
});

test('study time adds every review and falls back to sessions only on untimed days', () => {
  const now = Date.now();
  const yesterday = previousDay(now);
  const today = localDay(now);
  const previous = new Date(yesterday + 'T12:00:00').getTime();
  const buckets = [yesterday, today].map(dateStr => ({ type: 'day', dateStr, total: 0, correct: 0, incorrect: 0 }));
  const sessions = [
    { startTime: previous, endTime: previous + 7000 },
    { startTime: now, endTime: now + 50000, activeMs: 3000 }
  ];
  const words = [{ history: [{ date: now, rt: 1000, q: 4 }, { date: now, rt: 2000, q: 1 }] }];
  const summary = calculateSummary(words, {}, buckets, sessions);
  assert.equal(summary.totalStudyTimeMs, 10000);
  assert.equal(summary.todayStudyTimeMs, 3000);
  assert.equal(summary.averageSessionMs, 5000);
  assert.equal(summary.studyTimeActivity[today], 3000);
  assert.deepEqual(buckets.map(bucket => bucket.studyTimeMs), [7000, 3000]);
  assert.equal(calculateSummary(words, {}, [], []).totalStudyTimeMs, 3000);
});

test('a single review retains active time when its session is restored from backup', () => {
  const now = Date.now();
  const { sessions } = normalizeBackupMetadata({ sessions: [
    { startTime: now, endTime: now, activeMs: 4500, reviewCount: 1, correctCount: 1 }
  ] });
  const result = calculateSummary([], {}, [], sessions);
  assert.equal(result.totalStudyTimeMs, 4500);
  assert.equal(result.averageSessionMs, 4500);
});

test('Vault and Today use only enabled schedules, including legacy cards', () => {
  const later = getNextReviewDate(4);
  const recall = { practiceType: 'recall', nextDate: 0, meaningNextDate: later };
  const spelling = { practiceType: 'spelling', nextDate: later, meaningNextDate: 0 };
  const legacy = { nextDate: later };
  for (const word of [recall, spelling]) {
    assert.equal(reviewDateFor(word), later);
    assert.equal(isDueInMode(word), false);
    assert.notEqual(formatTimeUntil(word).text, 'Due now');
  }
  assert.equal(formatTimeUntil(legacy).text, 'Due now');
  assert.equal(reviewDateFor({ ...legacy, mastered: true }), Infinity);
  assert.equal(learningSummary([recall, spelling, legacy]).due, 1);
});

test('forecast counts each enabled review once and uses local calendar boundaries', () => {
  const now = new Date(2026, 2, 28, 17).getTime();
  const day = offset => getNextReviewDate(offset, now);
  const words = [
    { nextDate: 0, meaningNextDate: day(1) - 1 },
    { practiceType: 'recall', meaningNextDate: day(1) },
    { nextDate: day(2) - 1, meaningNextDate: day(2) },
    { nextDate: day(7), meaningNextDate: day(8) },
    { nextDate: day(30), meaningNextDate: day(31) },
    { mastered: true }
  ];
  assert.deepEqual(calculateForecast(words, now), {
    dueToday: 2, dueTomorrow: 2, dueWeek: 2, dueMonth: 2
  });
  assert.equal(learningSummary(words, { now }).nextReview, day(1) - 1);
});

test('recall progress and previous misses are not classified as new spelling cards', () => {
  const result = calculateCardStates([
    { practiceType: 'recall', rep: 0, meaningRep: 5, meaningInterval: 30 },
    { practiceType: 'spelling', rep: 0, history: [{ q: 1 }] },
    { practiceType: 'both', rep: 2, interval: 30, meaningInterval: 2 },
    { ...card },
    { mastered: true }
  ]);
  assert.deepEqual([result.newCount, result.learningCount, result.matureCount, result.masteredCount], [1, 2, 1, 1]);
});

test('mastery commits with the rating and re-study makes both tracks due without losing history', async () => {
  await saveWords([{ ...card, notes: 'Keep me' }]);
  await reviewWord(card.id, 5, null, 800, 'recall', { mastered: true });
  const [word] = await getWordsRaw();
  assert.ok(word.mastered && word.masteredAt);
  assert.equal(isDueInMode(word), false);
  assert.equal(word.nextDate, word.meaningNextDate);
  setWordMastery(word, false);
  assert.equal(word.masteredAt, undefined);
  assert.equal(isDueInMode(word, 'spelling'), true);
  assert.equal(isDueInMode(word, 'recall'), true);
  assert.equal(word.notes, 'Keep me');
  assert.equal(word.history.length, 1);
  assert.equal(word.history[0].mode, 'meaning');
});

test('a concurrent rating cannot double-credit a scheduled review or change a renamed word', async () => {
  await saveWords([{ ...card }]);
  const attempts = await Promise.allSettled([reviewWord(card.id, 4), reviewWord(card.id, 4)]);
  assert.equal(attempts[0].status, 'fulfilled');
  assert.equal(attempts[1].reason.code, 'STALE_REVIEW');
  await assert.rejects(reviewWord(card.id, 5, null, 100, 'recall', { expectedWord: 'beta' }), { code: 'STALE_REVIEW' });
  const [saved] = await getWordsRaw();
  assert.equal(saved.history.length, 1);
  assert.equal(isDueInMode(saved, 'recall'), true);
});

test('Again stays due, while a later successful rating schedules only the active track', async () => {
  await saveWords([{ ...card }]);
  const retry = await reviewWord(card.id, 1, 'alfa');
  assert.ok(isDueInMode(retry, 'spelling'));
  const saved = await reviewWord(card.id, 4);
  assert.equal(isDueInMode(saved, 'spelling'), false);
  assert.equal(isDueInMode(saved, 'recall'), true);
  assert.deepEqual(saved.history.map(review => review.correct), [false, true]);
});

test('Progress and Today expire a broken streak without losing the best streak', async () => {
  const streak = { current: 3, max: 11, lastDate: '2000-01-01' };
  await setStored('spelt_streak', streak);
  const result = await getStreak();
  assert.equal(result.current, learningSummary([], { streak }).streak);
  assert.equal(result.max, 11);
});
