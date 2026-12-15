import {
  attemptSpellingRescue, createSpellingRescue, rescueNeedsCopy,
  revealRescueSpelling, spellingFocus
} from '../../../src/core/spelling_rescue.js';
import { playWordAudio } from '../../../shared/storage/audio.js';
import { getIsSubmitting, getPracticeMode, peekCard } from './state.js';

let rescue = null;
let memoryCue = '';

export function isSpellingRescuePending() {
  return !!rescue && !rescue.finished && rescue.wordId === peekCard()?.id;
}

function feedback(message, isError = false) {
  const status = document.getElementById('spelling-rescue-status');
  status.textContent = message;
  status.classList.toggle('error', isError);
}

function renderRescue() {
  const panel = document.getElementById('spelling-rescue');
  const pending = isSpellingRescuePending();
  panel.classList.toggle('hidden', !rescue || (rescue.quick && rescue.finished));
  panel.classList.toggle('is-complete', !!rescue?.finished);
  document.getElementById('popup-deck-card').classList.toggle('spelling-rescue-active', pending);
  document.querySelectorAll('.card-back .back-header-row, .card-back .back-details-list, .card-back .srs-rating-wrapper, .card-back .keyboard-hint-strip').forEach(element => {
    element.classList.toggle('hidden', pending);
  });
  document.querySelectorAll('#practice-tab .srs-btn').forEach(button => { button.disabled = pending; });
  if (!rescue) return;

  const copy = rescueNeedsCopy(rescue);
  document.getElementById('spelling-rescue-title').textContent = rescue.finished
    ? 'Recalled from memory' : copy ? 'Look at the marked letters' : 'Can you spell it again?';
  document.getElementById('spelling-rescue-progress').hidden = rescue.quick;
  document.getElementById('spelling-rescue-count').hidden = rescue.quick;
  document.getElementById('spelling-rescue-back').hidden = !rescue.quick;
  document.getElementById('spelling-rescue-progress').max = rescue.required;
  document.getElementById('spelling-rescue-progress').value = rescue.completed;
  document.getElementById('spelling-rescue-count').textContent = `${rescue.completed} of ${rescue.required} rounds`;
  document.getElementById('spelling-rescue-form').classList.toggle('hidden', rescue.finished);
  document.getElementById('spelling-rescue-peek').classList.toggle('hidden', copy || rescue.finished || rescue.quick);
  document.getElementById('spelling-rescue-listen').classList.toggle('hidden', rescue.finished);
  document.getElementById('spelling-rescue-instruction').textContent = copy
    ? 'Copy the word once. Then try it with the spelling hidden.'
    : 'Picture the tricky letters. Listen again if you need to.';
  document.getElementById('spelling-rescue-label').textContent = copy ? 'Copy the spelling' : 'Write it from memory';
  document.getElementById('spelling-rescue-submit').textContent = copy ? 'Cover & continue' : 'Check spelling';

  const word = document.getElementById('spelling-rescue-word');
  word.replaceChildren();
  word.classList.toggle('hidden', !copy || rescue.finished);
  if (copy && !rescue.finished) {
    const { before, focus, after } = spellingFocus(rescue.word, rescue.originalTyped);
    const mark = document.createElement('mark');
    mark.textContent = focus;
    word.append(before, mark, after);
  }
  const cue = document.getElementById('spelling-rescue-cue');
  cue.textContent = copy ? memoryCue : '';
  cue.classList.toggle('hidden', !copy || !memoryCue || rescue.finished);
  document.getElementById('spelling-rescue-input').setAttribute('aria-invalid', 'false');
}

export function resetSpellingRescue() {
  document.getElementById('spelling-retry').hidden = true;
  rescue = null;
  memoryCue = '';
  renderRescue();
  feedback('');
}

export function startSpellingRescue(card, typed, isCorrect) {
  rescue = createSpellingRescue(card, typed, isCorrect);
  document.getElementById('spelling-retry').hidden = isCorrect || !!rescue;
  memoryCue = card.notes || '';
  if (rescue) document.getElementById('practice-bottom-sheet')?.classList.add('hidden');
  document.getElementById('spelling-rescue-input').value = '';
  renderRescue();
  feedback('');
  return isSpellingRescuePending();
}

export function syncSpellingRescue(card) {
  if (!rescue) return;
  if (rescue.wordId !== card.id) { resetSpellingRescue(); return; }
  if (rescue.word !== card.word.trim()) {
    rescue = { ...rescue, word: card.word.trim(), completed: 0, assisted: false, finished: false };
    document.getElementById('spelling-rescue-input').value = '';
    memoryCue = card.notes || '';
    feedback('The spelling was edited. Start with the updated word.');
  }
  renderRescue();
}

export function focusSpellingRescue() {
  if (isSpellingRescuePending()) document.getElementById('spelling-rescue-input').focus();
}

export function initSpellingRescue() {
  const input = document.getElementById('spelling-rescue-input');
  const retry = document.getElementById('spelling-retry');
  retry.addEventListener('click', () => {
    const card = peekCard();
    if (!card || retry.hidden || getIsSubmitting() || getPracticeMode() !== 'spelling') return;
    rescue = createSpellingRescue(card, document.getElementById('spelling-input').value, false, { quick: true });
    retry.hidden = true;
    document.getElementById('practice-bottom-sheet').classList.add('hidden');
    input.value = '';
    feedback('');
    renderRescue();
    focusSpellingRescue();
  });
  document.getElementById('spelling-rescue-back').addEventListener('click', () => {
    if (!rescue?.quick) return;
    resetSpellingRescue();
    retry.hidden = false;
    retry.focus();
  });
  document.getElementById('spelling-rescue-form').addEventListener('submit', event => {
    event.preventDefault();
    if (!isSpellingRescuePending()) return;
    const wasCopy = rescueNeedsCopy(rescue);
    const result = attemptSpellingRescue(rescue, input.value);
    rescue = result.rescue;
    renderRescue();
    if (!result.correct) {
      feedback(result.empty ? 'Type the word first.' : 'Check your spelling against the word above.', true);
      input.setAttribute('aria-invalid', 'true');
      input.select();
      return;
    }
    input.value = '';
    feedback(rescue.finished ? 'Choose a rating to save your original attempt.'
      : wasCopy ? '' : 'You remembered it. One step closer.');
    if (rescue.finished && rescue.quick) {
      const badge = document.getElementById('spelling-result-badge');
      badge.textContent = 'Recalled on retry';
      badge.className = 'result-badge success';
    }
    if (rescue.finished) document.querySelector('#practice-tab .srs-recommend')?.focus();
    else focusSpellingRescue();
  });
  document.getElementById('spelling-rescue-peek').addEventListener('click', () => {
    if (!isSpellingRescuePending()) return;
    rescue = revealRescueSpelling(rescue);
    input.value = '';
    renderRescue();
    feedback('Copy once to hide the spelling again.');
    focusSpellingRescue();
  });
  document.getElementById('spelling-rescue-listen').addEventListener('click', () => {
    if (isSpellingRescuePending()) playWordAudio(rescue.word, 'us').catch(console.error);
  });
  const preventPasting = event => {
    event.preventDefault();
    feedback('Type the letters yourself for this exercise.', true);
  };
  input.addEventListener('paste', preventPasting);
  input.addEventListener('drop', preventPasting);
}
