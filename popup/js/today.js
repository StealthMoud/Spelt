import { getWords, getStored, setStored } from '../../src/data/storage.js';
import { learningSummary, normalizeGoal } from '../../src/core/learning.js';
import { COLLECTIONS } from '../../src/core/collections.js';
import { addCollection } from '../../src/data/collections.js';
import { getPracticeMode } from './practice/state.js';
import { escapeHtml } from '../../shared/dom.js';

let renderVersion = 0;
let adding = false;
const setText = (id, text) => { const element = document.getElementById(id); if (element) element.textContent = text; };

export async function renderToday(currentWords) {
  const tab = document.getElementById('today-tab');
  if (!tab?.classList.contains('active')) return;
  const version = ++renderVersion;
  const [words, goal, streak] = await Promise.all([currentWords ?? getWords(), getStored('spelt_daily_goal'), getStored('spelt_streak')]);
  if (version !== renderVersion || !tab.classList.contains('active')) return;
  const summary = learningSummary(words, { goal, streak: streak || {} });
  setText('today-correct', summary.correctToday);
  setText('today-reviewed', summary.reviewed);
  setText('today-goal', summary.goal);
  setText('today-word-count', summary.total);
  setText('today-due-count', summary.due);
  setText('today-mastered-count', summary.mastered);
  setText('today-streak', summary.streak ? `${summary.streak} day streak` : 'Start a streak');
  const left = summary.goal - summary.reviewed;
  setText('today-encouragement', left <= 0 ? 'Daily goal reached' : `${left} more ${left === 1 ? 'review' : 'reviews'} to go`);
  const progress = document.getElementById('today-progress');
  progress.setAttribute('aria-valuemax', summary.goal);
  progress.setAttribute('aria-valuenow', Math.min(summary.reviewed, summary.goal));
  progress.classList.toggle('goal-complete', left <= 0);
  // One book per saved attempt, in two rows for the 20-review goal.
  progress.style.setProperty('--books', Math.min(10, summary.goal));
  if (progress.childElementCount !== summary.goal) {
    progress.innerHTML = '<svg aria-hidden="true" viewBox="0 0 24 22"><path d="M12 5Q8 2 1 3v15q7-1 11 2 4-3 11-2V3q-7-1-11 2Zm0 0v15"/></svg>'.repeat(summary.goal);
  }
  Array.from(progress.children).forEach((book, index) => book.classList.toggle('read', index < summary.reviewed));
  progress.setAttribute('aria-valuetext', `${summary.reviewed} of ${summary.goal} reviews`);
  document.getElementById('today-week').innerHTML = summary.week.map((day, index) => {
    const label = `${day.date} · ${day.count} ${day.count === 1 ? 'review' : 'reviews'}`;
    return `<div role="listitem" aria-label="${label}" class="rhythm-day${day.count ? ' completed' : ''}${index === 6 ? ' current' : ''}" title="${label}"><span>${day.label[0]}</span><i aria-hidden="true">${day.count ? '✓' : '·'}</i></div>`;
  }).join('');

  const start = document.getElementById('today-start');
  const secondary = document.getElementById('today-secondary');
  const setAction = (button, action, label) => {
    button.dataset.action = action;
    button.disabled = false;
    button.hidden = !action;
    const arrow = document.createElement('span');
    arrow.setAttribute('aria-hidden', 'true');
    arrow.textContent = action === 'collections' ? '↓' : '→';
    button.replaceChildren(label, arrow);
  };
  if (summary.due) {
    const preferred = getPracticeMode();
    const mode = summary[preferred] ? preferred : summary.spelling ? 'spelling' : 'recall';
    const other = mode === 'spelling' ? 'recall' : 'spelling';
    setText('today-greeting', `${summary.due} ${summary.due === 1 ? 'word' : 'words'}`);
    setText('today-plan', 'ready to review');
    setText('today-plan-detail', '');
    const label = track => `${track === 'recall' ? 'Recall' : 'Spelling'} (${summary[track]})`;
    setAction(start, mode, label(mode));
    setAction(secondary, summary[other] ? other : '', label(other));
  } else if (words.length) {
    setText('today-greeting', 'All done');
    setText('today-plan', 'for now');
    setText('today-plan-detail', summary.nextReview ? `Next review on ${new Date(summary.nextReview).toLocaleString('en', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}.` : 'All your words are mastered.');
    setAction(start, 'discover', 'Find a new word');
    setAction(secondary, 'vault', 'Open vault');
  } else {
    setText('today-greeting', 'Your first');
    setText('today-plan', 'five words');
    setText('today-plan-detail', '');
    setAction(start, 'collections', 'Choose words');
    setAction(secondary, 'discover', 'Look up a word');
  }
  const existing = new Set(words.map(word => word.word.trim().toLowerCase()));
  document.getElementById('starter-collections').innerHTML = COLLECTIONS.map((collection, index) => {
    const remaining = collection.words.filter(entry => !existing.has(entry[0])).length;
    return `<article class="collection-card"><div class="collection-art art-${index}"><span class="collection-number">0${index + 1}</span><span class="collection-symbol" aria-hidden="true">${escapeHtml(collection.symbol)}</span><span class="collection-art-label">${index === 0 ? 'BETTER TOGETHER' : index === 1 ? 'SEEN, NOT HEARD' : 'FAMILIAR, AT LAST'}</span></div><div class="collection-copy"><h3>${escapeHtml(collection.title)}</h3><p>${escapeHtml(collection.description)}</p><div class="collection-words">${collection.words.map(entry => `<span>${escapeHtml(entry[0])}</span>`).join('')}</div><button type="button" class="quiet-link collection-add" data-collection="${collection.id}" ${!remaining || adding ? 'disabled' : ''}>${remaining ? `Add ${remaining} ${remaining === 1 ? 'word' : 'words'}` : 'All words in your vault'}<span aria-hidden="true">${remaining ? '+' : '✓'}</span></button></div></article>`;
  }).join('');
}

export function initToday(onWordsChanged) {
  document.addEventListener('click', event => {
    const link = event.target.closest('[data-go-tab]');
    if (link) document.querySelector(`[data-tab="${link.dataset.goTab}"]`)?.click();
  });
  document.getElementById('edit-daily-goal').addEventListener('click', () => {
    document.getElementById('settings-tab-button').click();
    document.getElementById('setting-daily-goal').focus();
  });
  document.querySelector('.today-actions').addEventListener('click', event => {
    const action = event.target.closest('button')?.dataset.action;
    if (action === 'spelling' || action === 'recall') {
      document.getElementById('practice-tab-button').click();
      document.getElementById(`practice-mode-${action}`).click();
    } else if (action === 'discover') document.getElementById('sandbox-tab-button').click();
    else if (action === 'vault') document.getElementById('vault-tab-button').click();
    else if (action === 'collections') {
      document.getElementById('collections-heading').scrollIntoView({ block: 'start' });
      document.querySelector('.collection-add:not(:disabled)')?.focus({ preventScroll: true });
    }
  });
  document.getElementById('starter-collections').addEventListener('click', async event => {
    const button = event.target.closest('[data-collection]');
    if (!button || adding) return;
    adding = true;
    button.disabled = true;
    const status = document.getElementById('collection-status');
    status.classList.remove('hidden');
    status.textContent = 'Adding your words…';
    status.classList.remove('error');
    let added = 0;
    try {
      added = await addCollection(button.dataset.collection);
      await onWordsChanged();
      status.textContent = added ? `${added} ${added === 1 ? 'word' : 'words'} added.` : 'These words are already in your vault.';
    } catch (error) {
      status.classList.add('error');
      status.textContent = added ? 'Words added. Refresh to see your reviews.' : `Could not add this collection. ${error.message}`;
    } finally {
      adding = false;
      await renderToday();
      if (document.getElementById('today-tab').classList.contains('active')) {
        if (added) {
          document.querySelector('.popup-main').scrollTop = 0;
          document.getElementById('today-start').focus({ preventScroll: true });
        } else status.scrollIntoView({ block: 'nearest' });
      }
    }
  });
  document.querySelectorAll('[data-try-word]').forEach(button => button.addEventListener('click', () => {
    if (document.getElementById('word-input').readOnly) return;
    document.getElementById('word-input').value = button.dataset.tryWord;
    document.getElementById('quick-add-form').requestSubmit();
  }));
}

export async function initStudyPreferences() {
  const [savedGoal, savedTheme] = await Promise.all([getStored('spelt_daily_goal'), getStored('spelt_theme')]);
  const goal = document.getElementById('setting-daily-goal');
  goal.value = normalizeGoal(savedGoal);
  goal.addEventListener('change', async () => {
    await setStored('spelt_daily_goal', normalizeGoal(goal.value));
    await renderToday();
  });
  const theme = document.getElementById('setting-theme');
  theme.value = ['light', 'dark', 'system'].includes(savedTheme) ? savedTheme : 'dark';
  const system = window.matchMedia('(prefers-color-scheme: dark)');
  const applyTheme = () => {
    document.documentElement.dataset.theme = theme.value === 'system' ? system.matches ? 'dark' : 'light' : theme.value;
    try { localStorage.setItem('spelt_theme_cache', theme.value); } catch { /* Chrome storage remains authoritative. */ }
  };
  applyTheme();
  system.addEventListener('change', applyTheme);
  theme.addEventListener('change', async () => { applyTheme(); await setStored('spelt_theme', theme.value); });
}
