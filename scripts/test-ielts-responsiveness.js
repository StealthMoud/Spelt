import { chromium } from 'playwright';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const output = path.join(root, 'artifacts/ielts-qa');
const profile = await mkdtemp(path.join(os.tmpdir(), 'spelt-ielts-performance-'));
let context;
try {
  context = await chromium.launchPersistentContext(profile, {
    channel: 'chromium', headless: true, viewport: { width: 580, height: 850 },
    ...(process.env.SPELT_CHROMIUM_PATH ? { executablePath: process.env.SPELT_CHROMIUM_PATH } : {}),
    args: [`--disable-extensions-except=${root}`, `--load-extension=${root}`]
  });
  const worker = context.serviceWorkers()[0] || await context.waitForEvent('serviceworker');
  const origin = worker.url().replace(/\/background\.js$/, '');
  await worker.evaluate(async () => {
    const now = Date.now();
    await chrome.storage.local.set({
      spelt_schema_version: 5,
      spelt_words: Array.from({ length: 800 }, (_, i) => ({
        id: `vocab-${i}`, word: `word${i}`, practiceType: 'spelling', definition: 'A test word.',
        nextDate: now + 86400000, meaningNextDate: now + 86400000, rep: 1, interval: 1, ef: 2.5,
        history: Array.from({ length: 40 }, (_, j) => ({ date: now - j * 86400000, mode: 'spelling', correct: true, q: 4, rt: 1500 }))
      })),
      spelt_ielts_mistakes: Array.from({ length: 10000 }, (_, i) => ({
        id: `mistake-${i}`, written: `student ${i}`, answer: `students ${i}`, category: 'plural',
        context: 'The course is open to all _____.', note: 'Remember the plural ending.',
        createdAt: now - i, updatedAt: now, reviewCount: 1, lapses: 0, correctStreak: 1,
        lastReviewed: now, nextReview: now + 86400000
      }))
    });
  });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.addInitScript(() => {
    const originalGet = chrome.storage.local.get.bind(chrome.storage.local);
    window.ieltsPerf = { reads: [], longTasks: [] };
    chrome.storage.local.get = (keys, ...rest) => {
      window.ieltsPerf.reads.push(keys);
      return originalGet(keys, ...rest);
    };
    new PerformanceObserver(list => {
      window.ieltsPerf.longTasks.push(...list.getEntries().map(entry => entry.duration));
    }).observe({ type: 'longtask', buffered: true });
  });
  await page.goto(`${origin}/dist/popup.html?standalone=1#settings`);
  await page.locator('#font-increase-btn').waitFor();
  await page.waitForFunction(() => document.documentElement.classList.contains('standalone'));
  // Let startup callbacks finish before measuring a user-initiated tab switch.
  await page.evaluate(() => new Promise(resolve => setTimeout(resolve, 500)));
  await page.evaluate(() => { window.ieltsPerf.reads = []; window.ieltsPerf.longTasks = []; });
  const before = Date.now();
  await page.locator('#ielts-tab-button').click();
  await page.locator('#ielts-count').filter({ hasText: '10000 saved' }).waitFor();
  assert.equal(await page.locator('#ielts-list>li').count(), 50, 'the notebook renders only one page at a time');
  await page.locator('#ielts-next-page').click();
  await page.locator('#ielts-page-label').filter({ hasText: '51–100' }).waitFor();
  assert.equal(await page.locator('#ielts-list>li').count(), 50);
  await page.locator('#ielts-search').fill('student 9999');
  await page.waitForFunction(() => document.querySelectorAll('#ielts-list>li').length === 1);
  const metrics = await page.evaluate(() => ({ ...window.ieltsPerf, nodes: document.querySelectorAll('#ielts-list *').length }));
  metrics.elapsedMs = Date.now() - before;
  metrics.coalescedReads = await page.evaluate(async () => {
    const { refreshIelts } = await import('../popup/js/ielts.js');
    window.ieltsPerf.reads = [];
    await Promise.all(Array.from({ length: 20 }, () => refreshIelts()));
    return window.ieltsPerf.reads.filter(key => key === 'spelt_ielts_mistakes').length;
  });
  metrics.errors = errors;
  await mkdir(output, { recursive: true });
  await writeFile(path.join(output, 'responsiveness.json'), JSON.stringify(metrics, null, 2));
  console.log(JSON.stringify(metrics, null, 2));
  assert.equal(metrics.reads.flat().includes('spelt_words'), false, 'opening IELTS must not load unrelated vocabulary/history');
  assert.ok(Math.max(0, ...metrics.longTasks) < 250, 'opening and searching a large notebook must not block the window');
  assert.equal(metrics.coalescedReads, 1, 'overlapping refreshes share one storage read');
  assert.equal(errors.length, 0);
  console.log('PASS IELTS opens and searches without unrelated work or long freezes');
} finally {
  await context?.close();
  await rm(profile, { recursive: true, force: true });
}
