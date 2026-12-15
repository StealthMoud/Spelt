import { isFallbackExample, computeErrorWeight, calcSM2, getSpellingVariant, areSpellingVariants, getStored } from '../../../shared/storage.js';
import { spellingFocus } from '../../../src/core/spelling_rescue.js';
import { getDueCards, getOnDeckUpdated, setLastSpellingResult, getLastSpellingResult, getPracticeMode } from './state.js';
import { spellingTip } from '../../../src/core/collections.js';
import { isAnswerCorrect } from './answer.js';
import { renderAudioButtons } from './helpers.js';
import { isGeminiConfigured, generateMisspellingFeedbackStream } from './ai_helpers.js';
import { escapeHtml } from '../../../shared/dom.js';
import { startSpellingRescue, isSpellingRescuePending, focusSpellingRescue, syncSpellingRescue } from './spelling_rescue.js';

// ── Shared helpers ──────────────────────────────────────────────────

/**
 * Show the "AI Coach" button for a misspelling and wire it to stream feedback.
 *
 * When background AI is allowed, the request is prefired so the text is ready
 * before the click. Otherwise it starts on click. Either way the button binds
 * to the same streaming call, so the two paths differ only in start time.
 */
async function mountCoachButton(fbRow, fbText, card, typed) {
  if (!(await isGeminiConfigured())) {
    fbRow.classList.add('hidden');
    return;
  }

  let text = '';
  let failure = null;
  let settled = false;
  let onUpdate = null;
  let request = null;

  const start = () => generateMisspellingFeedbackStream(card, typed, (chunk) => {
    text = chunk;
    onUpdate?.(chunk);
  }).then((final) => {
    text = final;
    settled = true;
    return final;
  }).catch((err) => {
    failure = err;
    settled = true;
  });

  const prefireAllowed = await getStored('spelt_allow_background_ai');
  if (prefireAllowed) request = start();

  fbRow.classList.remove('hidden');
  fbText.textContent = '';

  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'ai-coach-trigger-btn';
  const label = document.createElement('span');
  label.textContent = 'AI Coach';
  btn.appendChild(label);
  fbText.appendChild(btn);

  btn.addEventListener('click', () => {
    btn.disabled = true;

    if (failure) {
      fbText.textContent = `Could not load feedback: ${failure.message}`;
      return;
    }
    if (text) {
      fbText.textContent = text;
      if (!settled) onUpdate = (chunk) => { fbText.textContent = chunk; };
      return;
    }

    label.textContent = 'Analysing...';
    onUpdate = (chunk) => { fbText.textContent = chunk; };
    (request || (request = start())).then(() => {
      if (failure) fbText.textContent = `Could not load feedback: ${failure.message}`;
      else if (text) fbText.textContent = text;
    });
  });
}

export function populateBackFace(card) {
  const note = card.notes || spellingTip(card.word);
  document.getElementById('spelling-memory-note').classList.toggle('hidden', !note);
  document.getElementById('spelling-memory-text').textContent = note;
  const word = document.getElementById('back-word-display');
  const typed = document.getElementById('spelling-input').value.trim();
  if (getPracticeMode() === 'spelling' && !getLastSpellingResult() && typed) {
    const { before, focus, after } = spellingFocus(card.word, typed);
    const letters = document.createElement('mark');
    letters.textContent = focus;
    word.replaceChildren(before, letters, after);
  } else {
    word.textContent = card.word;
  }
  document.getElementById('back-transcription-display').textContent = card.transcription || '';
  const definition = document.getElementById('back-definition-display');
  definition.textContent = card.definition || '';
  definition.closest('.clue-header-flex').hidden = !card.definition;
  
  const efEl = document.getElementById('back-card-ef');
  if (efEl) efEl.textContent = Number((getPracticeMode() === 'recall' ? card.meaningEf : card.ef) || 2.5).toFixed(2);
  const lapsesEl = document.getElementById('back-card-lapses');
  if (lapsesEl) lapsesEl.textContent = card.totalErrors || 0;
  
  const posDisplay = document.getElementById('back-part-of-speech-display');
  if (posDisplay) {
    posDisplay.textContent = card.partOfSpeech || 'unknown';
  }

  const backTranslationRow = document.getElementById('back-translation-row');
  const backTranslationDisplay = document.getElementById('back-translation-display');
  if (backTranslationRow && backTranslationDisplay) {
    if (card.translation) {
      backTranslationDisplay.textContent = card.translation;
      backTranslationRow.classList.remove('hidden');
    } else {
      backTranslationRow.classList.add('hidden');
    }
  }

  const backLevelRow = document.getElementById('back-level-row');
  const backLevelDisplay = document.getElementById('back-level-display');
  if (backLevelRow && backLevelDisplay) {
    const activeLevel = card.level;
    if (activeLevel) {
      backLevelDisplay.textContent = activeLevel;
      backLevelRow.classList.remove('hidden');
    } else {
      backLevelRow.classList.add('hidden');
    }
  }

  // Populate US/UK spelling variant row
  const variantRow = document.getElementById('back-spelling-variants-row');
  if (variantRow) {
    const variant = card.usSpelling && card.ukSpelling
      ? { us: card.usSpelling, uk: card.ukSpelling }
      : getSpellingVariant(card.word);
    if (variant && variant.us !== variant.uk) {
      variantRow.innerHTML = `<span class="variant-tag">US:</span> <span class="variant-word">${escapeHtml(variant.us)}</span> <span class="variant-sep">·</span> <span class="variant-tag">UK:</span> <span class="variant-word">${escapeHtml(variant.uk)}</span>`;
      variantRow.classList.remove('hidden');
    } else {
      variantRow.classList.add('hidden');
    }
  }

  const backExampleContainer = document.getElementById('back-example-container');
  const backTransContainer = document.getElementById('back-example-translation-container');
  const backTransDisplay = document.getElementById('back-example-translation-display');
  const backTranslateBtn = document.getElementById('back-translate-btn');
  const rawExample = isFallbackExample(card.word, card.example) ? '' : card.example;
  if (rawExample) {
    document.getElementById('back-example-display').textContent = rawExample;
    backExampleContainer.classList.remove('hidden');
  } else {
    backExampleContainer.classList.add('hidden');
  }
  const isTranslationActive = backTranslateBtn && backTranslateBtn.classList.contains('active');
  if (isTranslationActive && card.exampleTranslation) {
    if (backTransDisplay) backTransDisplay.textContent = `"${card.exampleTranslation}"`;
    if (backTransContainer) backTransContainer.classList.remove('hidden');
  } else {
    if (backTransContainer) backTransContainer.classList.add('hidden');
    if (backTransDisplay) backTransDisplay.textContent = '';
    if (backTranslateBtn) backTranslateBtn.classList.remove('active');
  }

  const audioContainer = document.getElementById('back-audio-container');
  if (audioContainer) {
    audioContainer.innerHTML = renderAudioButtons(card.word);
  }
  syncSpellingRescue(card);
}

function updateSrsHints(hardInt, goodInt, easyInt, recommendSelector) {
  const hardHint = document.querySelector('#practice-tab .srs-hard .srs-hint');
  const goodHint = document.querySelector('#practice-tab .srs-good .srs-hint');
  const easyHint = document.querySelector('#practice-tab .srs-easy .srs-hint');

  if (hardHint) hardHint.textContent = `${hardInt}d`;
  if (goodHint) goodHint.textContent = `${goodInt}d`;
  if (easyHint) easyHint.textContent = `${easyInt}d`;

  document.querySelectorAll('#practice-tab .srs-btn').forEach(btn => btn.classList.remove('srs-recommend'));
  document.querySelector(recommendSelector)?.classList.add('srs-recommend');
}

function flipCard() {
  const card = document.getElementById('popup-deck-card');
  card.classList.add('flipped');
  card.querySelector('.card-front').inert = true;
  card.querySelector('.card-back').inert = false;
  document.getElementById('practice-more-details').open = window.matchMedia('(min-height: 850px)').matches;
  if (isSpellingRescuePending()) focusSpellingRescue();
  else {
    document.querySelector('.popup-main').scrollTop = 0;
    document.getElementById('back-word-display').focus({ preventScroll: true });
  }
}

// ── Spelling Mode: check typed answer, populate back, flip ──────────

export function checkSpelling() {
  const deck = document.getElementById('popup-deck-card');
  if (getPracticeMode() !== 'spelling' || deck.dataset.mode !== 'spelling' || deck.classList.contains('flipped')) return;
  const dueCards = getDueCards();
  const card = dueCards[0];
  if (!card) return;

  const typed = document.getElementById('spelling-input').value.trim();
  const exactMatch = typed.toLowerCase() === card.word.toLowerCase();
  const isVariantMatch = !exactMatch && areSpellingVariants(typed, card.word);
  const isOk = isAnswerCorrect(typed, card.word);
  setLastSpellingResult(isOk);
  const badge = document.getElementById('spelling-result-badge');
  const typedDisplay = document.getElementById('user-typed-display');

  // Show spelling result
  if (badge) {
    badge.classList.remove('hidden');
    if (isOk) {
      if (isVariantMatch) {
        // Determine which variant they typed
        const variant = getSpellingVariant(typed);
        const variantLabel = variant && variant.us === typed.toLowerCase() ? 'US' : 'UK';
        badge.textContent = `Correct (${variantLabel} spelling)`;
      } else {
        badge.textContent = 'Correct';
      }
      badge.className = 'result-badge success';
    } else {
      badge.textContent = typed ? 'Check the letters' : 'Answer'; badge.className = 'result-badge danger';
    }
  }
  if (typedDisplay) {
    typedDisplay.textContent = typed || '(Blank)';
    typedDisplay.style.color = isOk ? 'var(--success)' : 'var(--danger)';
    typedDisplay.parentElement.classList.toggle('hidden', exactMatch);
  }
  getOnDeckUpdated()?.();

  // Populate shared back face
  populateBackFace(card);
  const needsRescue = startSpellingRescue(card, typed, isOk);

  // AI coaching for a wrong answer.
  //
  // Prefiring the request the moment the answer is wrong makes the button feel
  // instant, but spends quota on every miss even when the user never asks for
  // feedback. So it is gated on the same "allow background AI" setting that
  // governs the other non-interactive calls. With prefire off, the request
  // starts on click and streams, so the first words still arrive quickly.
  const fbRow = document.getElementById('ai-feedback-row');
  const fbText = document.getElementById('ai-feedback-text');
  if (fbRow && fbText) {
    if (isOk || needsRescue) {
      fbRow.classList.add('hidden');
    } else {
      mountCoachButton(fbRow, fbText, card, typed);
    }
  }

  // Past misspellings
  const pastContainer = document.getElementById('past-misspellings-container');
  let displayErrors = card.misspellings ? card.misspellings.filter(Boolean) : [];
  if (!isOk && typed && !displayErrors.includes(typed) && typed.toLowerCase() !== card.word.toLowerCase()) {
    displayErrors.push(typed);
  }
  if (displayErrors.length > 0) {
    document.getElementById('back-misspellings-display').textContent = [...new Set(displayErrors)].join(', ');
    pastContainer.classList.remove('hidden');
  } else { pastContainer.classList.add('hidden'); }

  // SRS interval hints (spelling track)
  const totalErrors = card.totalErrors !== undefined ? card.totalErrors : (card.misspellings || []).length;
  const correctStreak = card.correctStreak || 0;
  const errorWeight = computeErrorWeight(totalErrors, correctStreak);
  const hardInt = calcSM2(3, card.rep, card.interval, card.ef, 1.0, isOk, errorWeight).interval;
  const goodInt = calcSM2(4, card.rep, card.interval, card.ef, 1.0, isOk, errorWeight).interval;
  const easyInt = calcSM2(5, card.rep, card.interval, card.ef, 1.0, isOk, errorWeight).interval;
  updateSrsHints(hardInt, goodInt, easyInt, isOk ? '#practice-tab .srs-good' : '#practice-tab .srs-again');

  flipCard();
}

// ── Recall Mode: populate back (no typed answer), flip ─────────────

export function revealRecall() {
  const deck = document.getElementById('popup-deck-card');
  if (getPracticeMode() !== 'recall' || deck.dataset.mode !== 'recall' || deck.classList.contains('flipped')) return;
  const dueCards = getDueCards();
  const card = dueCards[0];
  if (!card) return;

  // Hide spelling-specific UI
  const badge = document.getElementById('spelling-result-badge');
  if (badge) {
    badge.textContent = 'Meaning';
    badge.className = 'result-badge meaning';
  }
  const typedDisplay = document.getElementById('user-typed-display');
  if (typedDisplay && typedDisplay.parentElement) typedDisplay.parentElement.classList.add('hidden');

  // Populate shared back face
  populateBackFace(card);

  // Hide AI Coach panel in recall mode since there are no spelling errors
  const fbRow = document.getElementById('ai-feedback-row');
  if (fbRow) fbRow.classList.add('hidden');

  // Hide past misspellings (not relevant in recall mode)
  const pastContainer = document.getElementById('past-misspellings-container');
  if (pastContainer) pastContainer.classList.add('hidden');

  // SRS interval hints (recall track)
  const hardInt = calcSM2(3, card.meaningRep || 0, card.meaningInterval || 0, card.meaningEf || 2.5, 1.0, true, 1.0).interval;
  const goodInt = calcSM2(4, card.meaningRep || 0, card.meaningInterval || 0, card.meaningEf || 2.5, 1.0, true, 1.0).interval;
  const easyInt = calcSM2(5, card.meaningRep || 0, card.meaningInterval || 0, card.meaningEf || 2.5, 1.0, true, 1.0).interval;
  updateSrsHints(hardInt, goodInt, easyInt, '#practice-tab .srs-good');

  flipCard();
}


