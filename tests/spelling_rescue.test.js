import test from 'node:test';
import assert from 'node:assert/strict';
import {
  attemptSpellingRescue, createSpellingRescue, rescueNeedsCopy,
  revealRescueSpelling, spellingFocus, spellingMistakeCount
} from '../src/core/spelling_rescue.js';

const difficultWord = { id: 'necessary', word: 'necessary', totalErrors: 2, correctStreak: 0 };

test('an optional retry starts covered and needs just one recall from memory', () => {
  const rescue = createSpellingRescue({ ...difficultWord, totalErrors: 0 }, 'neccessary', false, { quick: true });
  assert.equal(rescueNeedsCopy(rescue), false);
  assert.equal(attemptSpellingRescue(rescue, 'necessary').rescue.finished, true);
  const retry = attemptSpellingRescue(rescue, 'necesary').rescue;
  assert.equal(rescueNeedsCopy(retry), true);
  const copied = attemptSpellingRescue(retry, 'necessary').rescue;
  assert.equal(copied.completed, 0);
  assert.equal(copied.finished, false);
  assert.equal(attemptSpellingRescue(copied, 'necessary').rescue.finished, true);
});

test('spelling rescue starts on the third missed spelling, not on a correct answer', () => {
  assert.equal(createSpellingRescue({ ...difficultWord, totalErrors: 1 }, 'neccessary', false), null);
  assert.equal(createSpellingRescue(difficultWord, 'necessary', true), null);
  assert.equal(createSpellingRescue(difficultWord, 'neccessary', false).required, 3);
  assert.equal(createSpellingRescue({ ...difficultWord, totalErrors: 4 }, 'neccessary', false).required, 4);
});

test('legacy mistakes are recognized while a recovered spelling gets a fresh start', () => {
  assert.equal(spellingMistakeCount({ misspellings: ['a', 'a'] }), 2);
  assert.equal(spellingMistakeCount({ history: [{ mode: 'spelling', correct: false }, { mode: 'spelling', correct: false }, { mode: 'meaning', correct: false }] }), 2);
  assert.equal(createSpellingRescue({ ...difficultWord, totalErrors: 20, correctStreak: 3 }, 'neccessary', false), null);
});

test('completion requires one copy and two correct memory rounds without mutating the card', () => {
  let rescue = createSpellingRescue(difficultWord, 'neccessary', false);
  assert.equal(rescueNeedsCopy(rescue), true);
  rescue = attemptSpellingRescue(rescue, ' necessary ').rescue;
  assert.equal(rescue.completed, 1);
  assert.equal(rescueNeedsCopy(rescue), false);
  rescue = attemptSpellingRescue(rescue, 'NECESSARY').rescue;
  assert.equal(rescue.finished, false);
  rescue = attemptSpellingRescue(rescue, 'necessary').rescue;
  assert.equal(rescue.finished, true);
  assert.equal(rescue.completed, 3);
  assert.equal(difficultWord.totalErrors, 2);
});

test('an error adds a corrective copy without awarding a hidden-memory round or discarding earned rounds', () => {
  let rescue = attemptSpellingRescue(createSpellingRescue(difficultWord, 'neccessary', false), 'necessary').rescue;
  rescue = attemptSpellingRescue(rescue, 'necessary').rescue;
  const wrong = attemptSpellingRescue(rescue, 'neccesary');
  assert.equal(wrong.correct, false);
  assert.equal(wrong.rescue.completed, 2);
  assert.equal(rescueNeedsCopy(wrong.rescue), true);
  rescue = attemptSpellingRescue(wrong.rescue, 'necessary').rescue;
  assert.equal(rescue.completed, 2);
  assert.equal(rescue.finished, false);
  assert.equal(attemptSpellingRescue(rescue, 'necessary').rescue.finished, true);
});

test('peeking requires a fresh copy and cannot bypass a memory round', () => {
  let rescue = attemptSpellingRescue(createSpellingRescue(difficultWord, 'neccessary', false), 'necessary').rescue;
  rescue = revealRescueSpelling(rescue);
  rescue = attemptSpellingRescue(rescue, 'necessary').rescue;
  assert.equal(rescue.completed, 1);
  assert.equal(rescueNeedsCopy(rescue), false);
});

test('a word with five or more misses needs one copy and three memory rounds', () => {
  let rescue = createSpellingRescue({ ...difficultWord, totalErrors: 4 }, 'neccessary', false);
  for (let index = 0; index < 3; index++) rescue = attemptSpellingRescue(rescue, 'necessary').rescue;
  assert.equal(rescue.finished, false);
  assert.equal(attemptSpellingRescue(rescue, 'necessary').rescue.finished, true);
});

test('blank and repeated wrong inputs cannot finish or award rounds', () => {
  let rescue = createSpellingRescue(difficultWord, '', false);
  assert.equal(attemptSpellingRescue(rescue, '').empty, true);
  for (let index = 0; index < 10; index++) rescue = attemptSpellingRescue(rescue, 'neccessary').rescue;
  assert.equal(rescue.completed, 0);
  assert.equal(rescue.finished, false);
});

test('valid UK and US spelling variants remain accepted in the rescue exercise', () => {
  const rescue = createSpellingRescue({ ...difficultWord, word: 'colour' }, 'colur', false);
  assert.equal(attemptSpellingRescue(rescue, 'color').correct, true);
});

test('letter focus handles omissions, extra double letters, swaps, and a blank answer', () => {
  assert.deepEqual(spellingFocus('accommodate', 'acommodate'), { before: 'a', focus: 'cc', after: 'ommodate' });
  assert.deepEqual(spellingFocus('necessary', 'neccessary'), { before: 'ne', focus: 'c', after: 'essary' });
  assert.deepEqual(spellingFocus('receive', 'recieve'), { before: 'rec', focus: 'ei', after: 've' });
  assert.deepEqual(spellingFocus('necessary', ''), { before: '', focus: 'necessary', after: '' });
});
