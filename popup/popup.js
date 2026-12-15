import { getWords } from '../shared/storage.js';
import { localDay } from '../src/core/learning.js';
import { selectDueCards } from '../src/core/selectors.js';
import { initNavigation } from './js/navigation.js';
import { initIelts, refreshIelts } from './js/ielts.js';
import { initPractice, loadPracticeDeck, syncPracticeDeck, getPracticeMode, setPracticeVisible } from './js/practice.js';
import { initVault, reloadVaultList } from './js/vault.js';
import { initSettings } from './js/settings.js';
import { initSandbox } from './js/sandbox.js';
import { initStats, renderStats } from './js/stats.js';
import { initFontResizer } from './js/popup/font_resizer.js';
import { initNetworkStatus } from './js/popup/network_status.js';
import { initResizer } from './js/popup/resizer.js';
import { initSelectionLookup } from './js/popup/selection_lookup.js';
import { initMoveable } from './js/popup/moveable.js';
import { initTooltips } from './js/popup/tooltip.js';
import { initToday, renderToday, initStudyPreferences } from './js/today.js';

document.addEventListener('DOMContentLoaded', async () => {
  const dueCountEl = document.getElementById('due-count'), totalCountEl = document.getElementById('total-count');
  let midnightTimerId = null;
  let currentDay = localDay();
  let statsVersion = 0;

  async function refreshStats() {
    // IELTS has its own storage and review progress. Do not deserialize the
    // vocabulary/history or rebuild hidden learning views while it is active.
    if (document.getElementById('ielts-tab')?.classList.contains('active')) return;
    try {
      const version = ++statsVersion;
      const words = await getWords();
      if (version !== statsVersion) return;
      if (document.getElementById('ielts-tab')?.classList.contains('active')) return;
      const mode = getPracticeMode();
      const dueCount = selectDueCards(words, mode).length;
      const dueWords = selectDueCards(words, 'both').length;

      dueCountEl.textContent = dueCount;
      totalCountEl.textContent = words.length;
      
      const badge = document.getElementById('popup-due-badge');
      badge.classList.toggle('hidden', dueWords === 0);
      badge.textContent = dueWords > 99 ? '99+' : String(dueWords);
      badge.setAttribute('aria-label', `${dueWords} ${dueWords === 1 ? 'word' : 'words'} due`);
      await Promise.all([renderStats(), renderToday(words)]);
    } catch (e) { console.error(e); }
  }

  async function refreshAfterDailyRollover() {
    currentDay = localDay();
    await refreshStats();
    const activeTab = document.querySelector('.tab-btn.active')?.getAttribute('data-tab');
    if (activeTab === 'practice-tab') await loadPracticeDeck();
    else if (activeTab === 'vault-tab') await reloadVaultList();
  }

  function msUntilNextLocalMidnight() {
    const now = new Date();
    const nextMidnight = new Date(now);
    nextMidnight.setHours(24, 0, 1, 0);
    return Math.max(1000, nextMidnight.getTime() - now.getTime());
  }

  function scheduleMidnightRollover() {
    if (midnightTimerId) clearTimeout(midnightTimerId);
    midnightTimerId = setTimeout(async () => {
      await refreshAfterDailyRollover();
      scheduleMidnightRollover();
    }, msUntilNextLocalMidnight());
  }

  async function catchMissedDailyRollover() {
    if (currentDay !== localDay()) {
      await refreshAfterDailyRollover();
      scheduleMidnightRollover();
    }
  }

  initNavigation(async (targetTab) => {
    setPracticeVisible(targetTab === 'practice-tab' && !document.hidden);
    if (targetTab === 'ielts-tab') {
      await refreshIelts();
      return;
    }
    await refreshStats();
    if (document.documentElement.dataset.activeTab !== targetTab) return;
    if (targetTab === 'practice-tab') await syncPracticeDeck();
    else if (targetTab === 'vault-tab') await reloadVaultList();
  });
  initToday(syncPracticeDeck);
  await initStudyPreferences();
  await initIelts();
  
  await initPractice(() => refreshStats());
  
  await initVault(async () => {
    await refreshStats();
    await syncPracticeDeck();
  });
  
  initSettings(async () => {
    await refreshStats();
    await loadPracticeDeck();
    await reloadVaultList();
  });

  initSandbox(
    async () => { await reloadVaultList(); await refreshStats(); },
    async () => { await syncPracticeDeck(); await refreshStats(); }
  );

  await initStats();
  scheduleMidnightRollover();
  window.addEventListener('focus', () => { catchMissedDailyRollover().catch(console.error); });
  document.addEventListener('visibilitychange', () => {
    setPracticeVisible(document.documentElement.dataset.activeTab === 'practice-tab' && !document.hidden);
    if (document.visibilityState === 'visible') {
      catchMissedDailyRollover().catch(console.error);
    }
  });

  /** Pull every view back in line with what is actually in storage. */
  async function refreshEverything() {
    if (document.getElementById('ielts-tab')?.classList.contains('active')) {
      await refreshIelts();
      return;
    }
    await Promise.all([refreshStats(), syncPracticeDeck(), reloadVaultList(), refreshIelts()]);
  }

  const refreshBtn = document.getElementById('popup-refresh-btn');
  if (refreshBtn) {
    let refreshing = false;
    refreshBtn.addEventListener('click', async () => {
      // Without this a second click starts a second refresh over the top of the
      // first, and both race to write the same counts and lists.
      if (refreshing) return;
      refreshing = true;
      refreshBtn.disabled = true;
      // Spins for as long as the work actually takes, rather than for a fixed
      // half second that could end well before the data landed.
      refreshBtn.classList.add('is-refreshing');
      try {
        await refreshEverything();
      } catch (err) {
        console.error('Manual refresh failed:', err);
      } finally {
        refreshing = false;
        refreshBtn.disabled = false;
        refreshBtn.classList.remove('is-refreshing');
      }
    });
  }

  initFontResizer();
  initNetworkStatus();
  initResizer();
  initSelectionLookup();
  initMoveable();
  initTooltips();

  // Everything the open views are derived from. Watching only `spelt_words`
  // left the Stats tab stale whenever a sandbox check or a finished session
  // updated the activity, streak or session records without touching the word
  // list — the manual refresh button was the only way back to the truth.
  const WATCHED_KEYS = [
    'spelt_words',
    'spelt_activity',
    'spelt_streak',
    'spelt_sessions',
    'spelt_daily_goal',
    'spelt_sandbox_activity'
  ];

  chrome.storage?.onChanged.addListener(async (changes, areaName) => {
    if (areaName !== 'local') return;
    if (!WATCHED_KEYS.some(key => key in changes)) return;

    const activeTab = document.querySelector('.tab-btn.active')?.getAttribute('data-tab');
    await refreshStats();

    // Only the word list can change what these two show; the activity records
    // cannot, so re-rendering them on a session write would be wasted work.
    if (!changes.spelt_words || document.documentElement.dataset.activeTab !== activeTab) return;
    if (activeTab === 'practice-tab') {
      await syncPracticeDeck();
    } else if (activeTab === 'vault-tab') {
      await reloadVaultList();
    }
  });

  await refreshStats();
});
