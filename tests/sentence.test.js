import test from 'node:test';
import assert from 'node:assert/strict';
import { isFallbackExample, getFallbackExample, censorWordInExample } from '../shared/storage/sentence.js';

test('getFallbackExample and isFallbackExample are in sync', () => {
  const exNoun = getFallbackExample('apple', 'noun');
  const exVerb = getFallbackExample('run', 'verb');
  assert.equal(isFallbackExample('apple', exNoun), true);
  assert.equal(isFallbackExample('run', exVerb), true);
  assert.equal(isFallbackExample('apple', 'I ate a sweet red apple in the garden.'), false);
});

test('spelling clues preserve unrelated words that begin with the answer', () => {
  assert.equal(censorWordInExample('alpha', 'Alpha starts the Greek alphabet.'), '__________ starts the Greek alphabet.');
  assert.equal(censorWordInExample('care', 'The carpenter took care.'), 'The carpenter took __________.');
  assert.equal(censorWordInExample('an', 'An apple and a pear.'), '__________ apple and a pear.');
});

test('spelling clues mask full phrases, punctuation and ordinary inflections', () => {
  assert.equal(censorWordInExample('look up', 'LOOK  UP the word.'), '__________ the word.');
  assert.equal(censorWordInExample('C++', 'They write C++.'), 'They write __________.');
  assert.equal(censorWordInExample('study', 'She studies and studied.'), 'She __________ and __________.');
  assert.equal(censorWordInExample('accommodate', 'Accommodating guests.'), '__________ guests.');
  assert.equal(censorWordInExample('run', 'He is running.'), 'He is __________.');
  assert.equal(censorWordInExample('café', 'Café or cafeteria?'), '__________ or cafeteria?');
});

test('censorWordInExample censors word and inflections', () => {
  assert.equal(censorWordInExample('accommodate', 'The room can accommodate ten people.'), 'The room can __________ ten people.');
});
