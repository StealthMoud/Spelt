import { IELTS_CATEGORIES, IELTS_BATCH_LIMIT, selectIeltsMistakes, ieltsDifference } from '../../src/core/ielts.js';
import { IELTS_STORAGE_KEY, getIeltsMistakes, saveIeltsMistake, saveIeltsMistakes, deleteIeltsMistake, reviewIeltsMistake } from '../../src/data/ielts.js';
import { escapeHtml } from '../../shared/dom.js';
import { showConfirm } from './vault/confirm.js';

const $ = id => document.getElementById(`ielts-${id}`);
let mistakes = [], editId = null, session = null, busy = false, initialized = false;
let notebookPage = 0, notebookMarkup = null, refreshPromise = null, refreshQueued = false;
let pendingAddDrafts = null;
const NOTEBOOK_PAGE_SIZE = 50;
const reviewDateFormat = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric' });

function message(text, error = false) {
  $('status').hidden = true;
  $('error').hidden = true;
  const target = $(error ? 'error' : 'status');
  target.textContent = text;
  target.hidden = !text;
}

function differenceMarkup(written, answer) {
  const diff = ieltsDifference(written, answer);
  const word = (part, tag) => `${escapeHtml(part.before)}${part.change ? `<${tag}>${escapeHtml(part.change)}</${tag}>` : ''}${escapeHtml(part.after)}`;
  return `<div class="ielts-difference"><div><small>What you wrote</small><div class="ielts-word">${word(diff.written, 'del')}</div></div><span class="ielts-difference-arrow" aria-hidden="true">→</span><div><small>Correct answer</small><div class="ielts-word">${word(diff.answer, 'ins')}</div></div></div>`;
}

function filtered(dueOnly = false) {
  return selectIeltsMistakes(mistakes, { category: $('filter').value, query: $('search').value, dueOnly });
}

function renderNotebook() {
  if (session || !$('tab').classList.contains('active')) return;
  const items = filtered(), now = Date.now();
  const due = items.filter(item => item.nextReview <= now).length;
  notebookPage = Math.min(notebookPage, Math.max(0, Math.ceil(items.length / NOTEBOOK_PAGE_SIZE) - 1));
  const start = notebookPage * NOTEBOOK_PAGE_SIZE;
  const visible = items.slice(start, start + NOTEBOOK_PAGE_SIZE);
  $('count').textContent = items.length === mistakes.length
    ? `${items.length} saved · ${due} due`
    : `${items.length} matching · ${due} due`;
  $('review-due').textContent = `Review due (${due})`;
  $('review-due').disabled = !due || busy;
  $('review-all').disabled = !items.length || busy;
  $('empty').hidden = items.length > 0;
  $('empty').textContent = mistakes.length
    ? 'No mistakes match this search. Try another word or choose All word mistakes.'
    : 'Start with one correction above: student → students, part time → part-time, or any word you want to get right next time.';
  $('pagination').hidden = items.length <= NOTEBOOK_PAGE_SIZE;
  $('page-label').textContent = `${start + 1}–${start + visible.length} of ${items.length}`;
  $('previous-page').disabled = notebookPage === 0;
  $('next-page').disabled = start + visible.length >= items.length;
  const markup = visible.map(item => {
    const dueText = item.nextReview <= now ? (item.reviewCount ? 'Ready to revisit' : 'New · ready to review') : `Next: ${reviewDateFormat.format(item.nextReview)}`;
    return `<li class="ielts-item"><div class="ielts-item-heading"><span class="ielts-category">${IELTS_CATEGORIES[item.category]}</span><span class="small-note" title="${item.reviewCount} checks · ${item.lapses} missed or revealed">${dueText}</span></div>
      ${differenceMarkup(item.written, item.answer)}
      ${item.context ? `<p class="ielts-context">${escapeHtml(item.context)}</p>` : ''}
      ${item.note ? `<p class="ielts-reminder">${escapeHtml(item.note)}</p>` : ''}
      <div class="ielts-item-footer">
        <span class="sr-label">${item.reviewCount} checks · ${item.lapses} missed or revealed</span>
        <button type="button" class="quiet-link" data-action="edit" data-id="${escapeHtml(item.id)}" aria-label="Edit ${escapeHtml(item.answer)}" title="Edit mistake">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" aria-hidden="true"><path d="M4 16 17 3l4 4L8 20l-5 1zM14 6l4 4"/></svg>
        </button>
        <button type="button" class="quiet-link" data-action="delete" data-id="${escapeHtml(item.id)}" aria-label="Delete ${escapeHtml(item.answer)}" title="Delete mistake">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 6h16M9 6V3h6v3m3 0-1 15H7L6 6m4 4v7m4-7v7"/></svg>
        </button>
      </div></li>`;
  }).join('');
  if (markup !== notebookMarkup) {
    $('list').innerHTML = markup;
    notebookMarkup = markup;
  }
}

export function refreshIelts({ invalidate = false } = {}) {
  if (!initialized) return Promise.resolve(false);
  if (refreshPromise) {
    if (invalidate) refreshQueued = true;
    return refreshPromise;
  }
  refreshPromise = (async () => {
    try {
      do {
        refreshQueued = false;
        mistakes = await getIeltsMistakes();
      } while (refreshQueued);
      renderNotebook();
      return true;
    } catch {
      message('Your mistake notebook could not be loaded. Try Refresh.', true);
      return false;
    } finally {
      refreshPromise = null;
    }
  })();
  return refreshPromise;
}

function createDraft(item = null) {
  const row = $('draft-template').content.firstElementChild.cloneNode(true);
  const category = row.querySelector('[name="category"]');
  for (const [value, label] of Object.entries(IELTS_CATEGORIES)) category.add(new Option(label, value));
  if (item) {
    for (const field of ['written', 'answer', 'category', 'context', 'note']) row.querySelector(`[name="${field}"]`).value = item[field] || '';
    row.querySelector('details').open = Boolean(item.context || item.note);
  }
  return row;
}

function updateDraftControls() {
  const rows = [...$('drafts').children];
  rows.forEach((row, index) => {
    row.querySelector('legend').textContent = editId ? 'Edit mistake' : `Mistake ${index + 1}`;
    row.querySelectorAll('[data-field]').forEach(field => {
      field.id = `ielts-${field.dataset.field}${index ? `-${index + 1}` : ''}`;
    });
    const remove = row.querySelector('[data-action="remove-row"]');
    remove.hidden = Boolean(editId) || rows.length === 1;
    remove.setAttribute('aria-label', `Remove mistake ${index + 1}`);
    row.disabled = busy;
  });
  $('add-row').hidden = Boolean(editId);
  $('add-row').disabled = busy || rows.length >= IELTS_BATCH_LIMIT;
  $('save').disabled = busy;
  $('cancel-edit').disabled = busy;
  $('save').textContent = busy ? 'Saving…' : editId ? 'Save changes' : rows.length === 1 ? 'Save mistake' : `Save ${rows.length} mistakes`;
}

function addDraft() {
  if (busy || editId || $('drafts').children.length >= IELTS_BATCH_LIMIT) return;
  const row = createDraft();
  $('drafts').append(row);
  updateDraftControls();
  row.querySelector('input').focus();
}

function readDrafts() {
  return [...$('drafts').children].map(row => Object.fromEntries(
    ['written', 'answer', 'category', 'context', 'note'].map(field => [field, row.querySelector(`[name="${field}"]`).value])
  ));
}

function resetEditor() {
  editId = null;
  $('drafts').replaceChildren(...(pendingAddDrafts || [createDraft()]));
  pendingAddDrafts = null;
  $('editor-title').textContent = 'Add a mistake';
  $('cancel-edit').hidden = true;
  updateDraftControls();
}

async function saveMistake(event) {
  event.preventDefault();
  if (busy) return;
  const drafts = readDrafts();
  const editing = Boolean(editId);
  busy = true;
  updateDraftControls();
  message('');
  try {
    if (editing) await saveIeltsMistake(drafts[0], editId);
    else await saveIeltsMistakes(drafts);
    resetEditor();
    $('editor').open = editing && readDrafts().some(row => row.written || row.answer || row.context || row.note);
    await refreshIelts({ invalidate: true });
    message(editing ? 'Mistake updated.' : drafts.length === 1 ? 'Mistake saved. Add another or start a review.' : `${drafts.length} mistakes saved. Ready for a review.`);
    $('editor-title').focus();
  } catch (error) {
    message(error.message || 'The mistakes could not be saved. Your rows are still here; try again.', true);
    $('error').tabIndex = -1;
    $('error').focus();
  } finally {
    busy = false;
    updateDraftControls();
    renderNotebook();
  }
}

function editMistake(item) {
  if (!editId) pendingAddDrafts = [...$('drafts').children];
  editId = item.id;
  $('drafts').replaceChildren(createDraft(item));
  $('editor').open = true;
  $('editor-title').textContent = 'Edit a mistake';
  $('cancel-edit').hidden = false;
  updateDraftControls();
  message('');
  $('written').focus();
}

function showReviewCard() {
  const item = session.queue[0];
  $('notebook').hidden = true;
  $('review').hidden = false;
  $('review-progress').textContent = `${session.queue.length} remaining · ${session.attempts} checked`;
  $('review-category').textContent = IELTS_CATEGORIES[item.category];
  $('review-written').textContent = item.written;
  $('review-context').textContent = item.context;
  $('review-context').hidden = !item.context;
  $('answer-form').reset();
  $('answer').disabled = false;
  $('check-actions').hidden = false;
  $('feedback').hidden = true;
  $('feedback').replaceChildren();
  $('next').hidden = true;
  session.result = null;
  message('');
  $('answer').focus();
}

async function startReview(dueOnly) {
  if (busy) return;
  // Reload first so another open Spelt window cannot leave the due queue stale.
  busy = true;
  const loaded = await refreshIelts();
  busy = false;
  renderNotebook();
  if (!loaded) return;
  const queue = filtered(dueOnly);
  if (!queue.length) { message('No mistakes are ready in this view. You can practise all saved mistakes at any time.'); return; }
  session = { queue, attempts: 0, correct: 0, result: null };
  showReviewCard();
}

function endReview(completed = false) {
  if (busy || !session) return;
  const { attempts, correct } = session;
  session = null;
  window.speechSynthesis?.cancel();
  $('review').hidden = true;
  $('notebook').hidden = false;
  message(attempts ? `${completed ? 'Review complete.' : 'Review ended.'} ${correct} correct in ${attempts} checks. Your progress is saved.` : 'Review ended.');
  refreshIelts();
  $('editor-title').focus();
}

async function checkAnswer(reveal = false) {
  if (busy || !session || session.result) return;
  if (!reveal && !$('answer').value.trim()) { $('answer').focus(); return; }
  busy = true;
  for (const id of ['check', 'reveal', 'end-review']) $(id).disabled = true;
  const item = session.queue[0];
  const answer = reveal ? null : $('answer').value;
  try {
    const result = await reviewIeltsMistake(item.id, answer, item.answer);
    session.result = result;
    session.attempts++;
    if (result.correct) session.correct++;
    $('answer').disabled = true;
    $('check-actions').hidden = true;
    const feedback = $('feedback');
    feedback.dataset.correct = String(result.correct);
    const title = result.correct ? 'Exactly right.' : reveal ? 'Have a look, then try again.' : 'Check the small detail.';
    feedback.innerHTML = `<strong>${title}</strong>${differenceMarkup(answer ?? item.written, item.answer)}${item.note ? `<p class="ielts-reminder">${escapeHtml(item.note)}</p>` : ''}<p class="ielts-help">${result.correct ? `Saved. Next review: ${reviewDateFormat.format(result.mistake.nextReview)}.` : 'This mistake will come back in this review. Try typing it from memory.'}</p>`;
    feedback.hidden = false;
    $('next').hidden = false;
    $('next').textContent = result.correct && session.queue.length === 1 ? 'Finish review' : 'Next mistake →';
    $('next').focus();
    await refreshIelts();
  } catch (error) {
    message(error.message || 'Your review could not be saved. Try again.', true);
  } finally {
    busy = false;
    for (const id of ['check', 'reveal', 'end-review']) $(id).disabled = false;
    renderNotebook();
  }
}

function nextMistake() {
  if (busy || !session?.result) return;
  window.speechSynthesis?.cancel();
  const { result } = session;
  session.queue.shift();
  if (!result.correct) session.queue.push(result.mistake);
  if (!session.queue.length) endReview(true);
  else showReviewCard();
}

export async function initIelts() {
  if (initialized) return;
  initialized = true;
  $('drafts').append(createDraft());
  updateDraftControls();
  for (const [value, label] of Object.entries(IELTS_CATEGORIES)) $('filter').add(new Option(label, value));
  $('mistake-form').addEventListener('submit', saveMistake);
  $('add-row').addEventListener('click', addDraft);
  $('drafts').addEventListener('click', event => {
    const remove = event.target.closest('[data-action="remove-row"]');
    if (!remove || busy || editId || $('drafts').children.length < 2) return;
    remove.closest('.ielts-draft').remove();
    updateDraftControls();
  });
  $('cancel-edit').addEventListener('click', () => { resetEditor(); $('written').focus(); });
  const resetNotebookPage = () => { notebookPage = 0; renderNotebook(); };
  $('search').addEventListener('input', resetNotebookPage);
  $('filter').addEventListener('change', resetNotebookPage);
  for (const [id, step] of [['previous-page', -1], ['next-page', 1]]) {
    $(id).addEventListener('click', () => {
      notebookPage += step;
      renderNotebook();
      $('list').scrollIntoView({ block: 'start' });
    });
  }
  $('review-due').addEventListener('click', () => startReview(true));
  $('review-all').addEventListener('click', () => startReview(false));
  $('answer-form').addEventListener('submit', event => { event.preventDefault(); checkAnswer(); });
  $('reveal').addEventListener('click', () => checkAnswer(true));
  $('next').addEventListener('click', nextMistake);
  $('end-review').addEventListener('click', () => endReview());
  $('listen').hidden = !('speechSynthesis' in window);
  $('listen').addEventListener('click', () => {
    if (!session) return;
    const utterance = new SpeechSynthesisUtterance(session.queue[0].answer);
    utterance.lang = 'en-GB';
    utterance.rate = 0.85;
    utterance.onerror = event => { if (!['canceled', 'interrupted'].includes(event.error)) message('Audio is unavailable. You can still review by correcting what you wrote.', true); };
    window.speechSynthesis.cancel();
    window.speechSynthesis.speak(utterance);
  });
  $('list').addEventListener('click', event => {
    const button = event.target.closest('button[data-action]');
    const item = mistakes.find(item => item.id === button?.dataset.id);
    if (!item || busy) return;
    if (button.dataset.action === 'edit') editMistake(item);
    else showConfirm('Delete word mistake?', `Remove “${item.written} → ${item.answer}” and its review progress?`, async () => {
      try {
        await deleteIeltsMistake(item.id);
        if (editId === item.id) resetEditor();
        await refreshIelts();
        message('Mistake deleted.');
      } catch { message('The mistake could not be deleted. Try again.', true); }
    });
  });
  chrome.storage?.onChanged.addListener((changes, area) => {
    if (area === 'local' && changes[IELTS_STORAGE_KEY] && $('tab').classList.contains('active')) refreshIelts({ invalidate: true });
  });
  await refreshIelts();
  $('editor').open = mistakes.length === 0;
}
