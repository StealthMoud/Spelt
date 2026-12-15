import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeIeltsAnswer, suggestIeltsCategory, validateIeltsMistake, normalizeIeltsMistake, applyIeltsReview, selectIeltsMistakes, normalizeIeltsBackup, mergeIeltsMistakes, ieltsDifference, createIeltsMistakesBatch } from '../src/core/ielts.js';
import { getIeltsMistakes, saveIeltsMistake, deleteIeltsMistake, reviewIeltsMistake, importIeltsMistakes } from '../src/data/ielts.js';
import { resetDb, getStored, setStored } from '../src/data/storage.js';

const make = (overrides = {}) => normalizeIeltsMistake({ id: 'plural', written: 'student', answer: 'students', ...overrides }, 1000);

test('IELTS checks preserve plural endings, hyphens, and word boundaries', () => {
  assert.equal(normalizeIeltsAnswer('  STUDENTS  '), 'students');
  assert.equal(normalizeIeltsAnswer('part\u2011time'), 'part-time');
  assert.equal(normalizeIeltsAnswer('student’s'), "student's");
  for (const [written, answer] of [['student', 'students'], ['part time', 'part-time'], ['note book', 'notebook'], ['check-in', 'checkin'], ['students', "student's"]]) {
    assert.equal(applyIeltsReview(make({ answer }), written, 2000).correct, false, `${written} is distinct from ${answer}`);
  }
  assert.equal(applyIeltsReview(make(), ' STUDENTS ', 2000).correct, true);
});

test('IELTS suggests common mistake types without requiring dictionary words', () => {
  for (const [a, b] of [['student', 'students'], ['buses', 'bus'], ['city', 'cities']]) assert.equal(suggestIeltsCategory(a, b), 'plural');
  assert.equal(suggestIeltsCategory('part time', 'part-time'), 'hyphen');
  assert.equal(suggestIeltsCategory('check-in', 'checkin'), 'hyphen');
  assert.equal(suggestIeltsCategory('note book', 'notebook'), 'spacing');
  assert.equal(suggestIeltsCategory('accomodation', 'accommodation'), 'spelling');
  assert.equal(validateIeltsMistake({ written: 'child', answer: 'children', category: 'plural' }).category, 'plural');
  assert.equal(validateIeltsMistake({ written: 'high school', answer: 'high-school' }).answer, 'high-school');
});

test('IELTS validation rejects blank, unchanged, oversized, and malformed entries', () => {
  for (const input of [null, [], {}, { written: 'word', answer: ' ' }, { written: 'Student', answer: ' student ' }, { written: 'x'.repeat(161), answer: 'xx' }]) assert.throws(() => validateIeltsMistake(input));
  assert.equal(normalizeIeltsMistake({ written: 123, answer: 'words' }), null);
  const item = make({ category: '__proto__', reviewCount: -5, lapses: 500, correctStreak: 20, nextReview: Infinity, note: 'a'.repeat(2000) });
  assert.equal(item.category, 'plural');
  assert.equal(item.reviewCount, 0);
  assert.equal(item.lapses, 0);
  assert.equal(item.correctStreak, 0);
  assert.equal(item.nextReview, 0);
  assert.equal(item.note.length, 1000);
});

test('correct reviews advance intervals and misses or reveals reset them', () => {
  let item = make();
  for (const days of [1, 3, 7, 14, 30, 30]) {
    const result = applyIeltsReview(item, 'students', 2000);
    assert.equal(result.correct, true);
    assert.equal(result.mistake.nextReview, 2000 + days * 86400000);
    item = result.mistake;
  }
  assert.equal(item.reviewCount, 6);
  for (const answer of ['student', null]) {
    const result = applyIeltsReview(item, answer, 3000);
    assert.equal(result.correct, false);
    assert.equal(result.mistake.correctStreak, 0);
    assert.equal(result.mistake.nextReview, 3000);
    assert.equal(result.mistake.lapses, 1);
    assert.equal(result.mistake.reviewCount, 7);
  }
});

test('review queues respect due dates, category, and context search', () => {
  const items = [make(), make({ id: 'hyphen', written: 'part time', answer: 'part-time', context: 'Cambridge test 2', nextReview: 3000 })];
  assert.equal(selectIeltsMistakes(items, { now: 2000, dueOnly: true }).length, 1);
  assert.equal(selectIeltsMistakes(items, { category: 'hyphen' })[0].id, 'hyphen');
  assert.equal(selectIeltsMistakes(items, { query: 'CAMBRIDGE' }).length, 1);
  assert.equal(selectIeltsMistakes(items, { category: 'plural', query: 'part' }).length, 0);
});

test('backup round trips preserve exact corrections and progress; merging is idempotent', () => {
  const saved = applyIeltsReview(make(), 'students', 2000).mistake;
  const restored = normalizeIeltsBackup(JSON.parse(JSON.stringify([saved])));
  assert.deepEqual(restored, [saved]);
  assert.deepEqual(normalizeIeltsBackup(undefined), []);
  assert.throws(() => normalizeIeltsBackup({}));
  assert.throws(() => normalizeIeltsBackup([{ written: 'word' }]));
  assert.throws(() => normalizeIeltsBackup(Array(10001).fill(saved)));
  const duplicate = make({ id: 'another-id', written: 'STUDENT' });
  const result = mergeIeltsMistakes([saved], [duplicate, make({ id: 'hyphen', written: 'part time', answer: 'part-time' })]);
  assert.equal(result.added, 1);
  assert.deepEqual(result.mistakes[0], saved);
  assert.equal(mergeIeltsMistakes(result.mistakes, restored).added, 0);
});

test('correction highlights isolate a missing s and an added or removed hyphen', () => {
  assert.deepEqual(ieltsDifference('student', 'students').answer, { before: 'student', change: 's', after: '' });
  assert.deepEqual(ieltsDifference('checkin', 'check-in').answer, { before: 'check', change: '-', after: 'in' });
  assert.deepEqual(ieltsDifference('check-in', 'checkin').written, { before: 'check', change: '-', after: 'in' });
  assert.equal(ieltsDifference('😀a', '😀b').written.before, '😀');
});



test('batches validate every row, preserve individual notes, and reject duplicates before saving', () => {
  const inputs = [
    { written: 'car', answer: 'cars', note: 'Remember the s.' },
    { written: 'part time', answer: 'part-time', category: 'hyphen', context: 'Question 4' }
  ];
  const created = createIeltsMistakesBatch(inputs, [], 2000);
  assert.equal(created.length, 2);
  assert.notEqual(created[0].id, created[1].id);
  assert.equal(created[0].category, 'plural');
  assert.equal(created[0].note, inputs[0].note);
  assert.equal(created[1].context, inputs[1].context);
  assert.equal(created[1].nextReview, 0);
  assert.throws(() => createIeltsMistakesBatch([inputs[0], { written: 'empty', answer: '' }]), error => error.rowIndex === 1);
  assert.throws(() => createIeltsMistakesBatch([inputs[0], { written: 'CAR', answer: 'CARS' }]), /Mistake 2:.*twice/);
  assert.throws(() => createIeltsMistakesBatch(inputs, created), /already saved/);
  assert.throws(() => createIeltsMistakesBatch([]), /at least one/);
  assert.throws(() => createIeltsMistakesBatch(Array(101).fill(inputs[0])), /100/);
  assert.throws(() => createIeltsMistakesBatch(inputs, Array(9999).fill(make())), /full/);
  assert.equal(inputs[0].id, undefined, 'draft input is not mutated');
});

test('saved mistakes support concurrent writes, edits, reviews, merge, deletion, and database reset', async () => {
  await resetDb();
  await setStored('spelt_words', [{ id: 'existing', word: 'vocabulary' }]);
  const [plural, hyphen] = await Promise.all([
    saveIeltsMistake({ written: 'student', answer: 'students' }),
    saveIeltsMistake({ written: 'part time', answer: 'part-time' })
  ]);
  assert.equal((await getIeltsMistakes()).length, 2);
  assert.equal((await getStored('spelt_words')).length, 1);
  await assert.rejects(saveIeltsMistake({ written: 'Student', answer: 'STUDENTS' }), /already saved/);
  await reviewIeltsMistake(plural.id, 'students', 'students');
  const edited = await saveIeltsMistake({ ...plural, note: 'Listen for s.' }, plural.id);
  assert.equal(edited.reviewCount, 1, 'editing a reminder retains progress');
  const corrected = await saveIeltsMistake({ ...edited, answer: 'student union' }, plural.id);
  assert.equal(corrected.reviewCount, 0, 'changing the saved answer resets its schedule');
  await assert.rejects(reviewIeltsMistake(plural.id, 'students', 'students'), /correction changed/);
  assert.equal(await importIeltsMistakes([hyphen]), 0);
  await deleteIeltsMistake(hyphen.id);
  await assert.rejects(reviewIeltsMistake(hyphen.id, 'part-time', 'part-time'), /removed/);
  await assert.rejects(saveIeltsMistake(hyphen, hyphen.id), /removed/);
  await resetDb();
  assert.deepEqual(await getIeltsMistakes(), []);
  assert.deepEqual(await getStored('spelt_words'), []);
});
