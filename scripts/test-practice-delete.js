import { chromium } from 'playwright';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { CURRENT_SCHEMA_VERSION } from '../src/data/migrations.js';

const root = fileURLToPath(new URL('../', import.meta.url));
const profile = await mkdtemp(path.join(os.tmpdir(), 'spelt-delete-qa-'));
const output = path.join(root, 'artifacts/practice-delete-qa');
let context;
let passed = 0;
const check = (message, condition) => {
  assert.ok(condition, message);
  passed += 1;
  console.log(`PASS ${message}`);
};

try {
  await mkdir(output, { recursive: true });
  context = await chromium.launchPersistentContext(profile, {
    channel: 'chromium', headless: true,
    viewport: { width: 580, height: 1000 },
    ...(process.env.SPELT_CHROMIUM_PATH ? { executablePath: process.env.SPELT_CHROMIUM_PATH } : {}),
    args: [`--disable-extensions-except=${root}`, `--load-extension=${root}`]
  });
  const worker = context.serviceWorkers()[0] || await context.waitForEvent('serviceworker');
  const origin = worker.url().replace(/\/background\.js$/, '');
  const page = await context.newPage();
  page.setDefaultTimeout(15000);
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.addInitScript(() => {
    const originalFetch = window.fetch.bind(window);
    window.fetch = (input, init) => {
      const url = typeof input === 'string' ? input : input.url;
      return url.startsWith('https://')
        ? Promise.resolve(new Response('{}', { status: 404 }))
        : originalFetch(input, init);
    };
  });
  const storedWords = () => page.evaluate(async () => (await chrome.storage.local.get('spelt_words')).spelt_words);
  const activeId = () => page.evaluate(async () => (await import('../popup/js/practice/state.js')).peekCard()?.id);
  const deleteButton = face => page.locator(`.card-${face} .practice-delete-btn`);
  const confirmDelete = async () => {
    await page.locator('#popup-confirm-ok-btn').click();
    await page.waitForFunction(async () => !(await import('../popup/js/practice/state.js')).getIsSubmitting());
  };
  const checkLayouts = async (mode, face) => {
    for (const width of [320, 420, 580]) {
      await page.setViewportSize({ width, height: 1000 });
      const fits = await page.locator(`.card-${face}`).evaluate(element => {
        const edit = element.querySelector('.practice-edit-btn').getBoundingClientRect();
        const remove = element.querySelector('.practice-delete-btn').getBoundingClientRect();
        const main = document.querySelector('.popup-main');
        return edit.right <= remove.left && remove.right <= innerWidth
          && main.scrollWidth <= main.clientWidth + 1;
      });
      check(`${mode}: ${face} actions fit at ${width}px without overlap`, fits);
      if (width === 420) await page.screenshot({ animations: 'disabled', path: path.join(output, `${mode}-${face}-420.png`) });
    }
  };

  for (const mode of ['spelling', 'recall']) {
    const fixture = ['alpha', 'beta', 'gamma'].map((word, index) => ({
      id: `delete-${mode}-${index}`, word, definition: `Definition of ${word}`,
      example: `This is an example of ${word}.`, partOfSpeech: 'noun', practiceType: 'both',
      createdAt: Date.now() - 1000, nextDate: 1, meaningNextDate: 1,
      rep: 0, meaningRep: 0, interval: 0, meaningInterval: 0, ef: 2.5, meaningEf: 2.5,
      history: [], misspellings: [], totalErrors: 0, correctStreak: 0
    }));
    await page.goto('about:blank');
    await worker.evaluate(async ({ fixture, mode, schemaVersion }) => {
      await chrome.storage.local.clear();
      await chrome.storage.local.set({
        spelt_words: fixture, spelt_practice_mode: mode, spelt_schema_version: schemaVersion,
        spelt_theme: mode === 'spelling' ? 'dark' : 'light'
      });
    }, { fixture, mode, schemaVersion: CURRENT_SCHEMA_VERSION });
    await page.goto(`${origin}/dist/popup.html?standalone=1#practice`);
    await deleteButton('front').waitFor();
    await page.waitForFunction(async () => {
      const state = await import('../popup/js/practice/state.js');
      const saved = await chrome.storage.local.get('spelt_practice_mode');
      return state.getPracticeMode() === saved.spelt_practice_mode && state.getDueCards().length === 3;
    });
    const firstId = await activeId();
    const firstName = (await storedWords()).find(word => word.id === firstId).word;

    await deleteButton('front').click();
    check(`${mode}: confirmation names the current word`, (await page.locator('#popup-confirm-msg').innerText()).includes(`"${firstName}"`));
    await page.locator('#popup-confirm-cancel-btn').click();
    check(`${mode}: Cancel preserves the library and current card`, (await storedWords()).length === 3 && await activeId() === firstId);
    await deleteButton('front').click();
    await page.keyboard.press('Escape');
    check(`${mode}: Escape cancels removal`, !(await page.locator('#popup-confirm-modal').evaluate(modal => modal.open)) && (await storedWords()).length === 3);

    await page.evaluate(async () => (await import('../popup/js/practice/state.js')).setIsSubmitting(true));
    await deleteButton('front').click();
    check(`${mode}: deletion is blocked during review submission`, !(await page.locator('#popup-confirm-modal').evaluate(modal => modal.open)));
    await page.evaluate(async () => (await import('../popup/js/practice/state.js')).setIsSubmitting(false));

    await checkLayouts(mode, 'front');
    await page.screenshot({ animations: 'disabled', path: path.join(output, `${mode}-front.png`) });
    await deleteButton('front').click();
    await confirmDelete();
    await page.waitForFunction(async id => (await chrome.storage.local.get('spelt_words')).spelt_words.every(word => word.id !== id), firstId);
    check(`${mode}: front deletion removes only the current word`, (await storedWords()).length === 2 && (await storedWords()).every(word => word.id !== firstId));
    const secondId = await activeId();
    check(`${mode}: next card is shown without review credit`, secondId !== firstId && await page.locator('#practice-progress-text').innerText() === '0 of 2 words reviewed' && await page.locator('#today-reviewed').innerText() === '0');
    check(`${mode}: counts and Vault immediately refresh`, await page.locator('#total-count').innerText() === '2' && await page.locator('#popup-vault-list .vault-list-item').count() === 2);
    check(`${mode}: remaining histories are unchanged`, (await storedWords()).every(word => word.history.length === 0));

    if (mode === 'spelling') {
      check('deleting a spelling card leaves the next answer unfocused', !await page.locator('#spelling-input:focus').isVisible());
      await page.locator('#spelling-input').fill((await storedWords()).find(word => word.id === secondId).word);
      await page.locator('#check-spelling-btn').click();
    } else {
      await page.locator('#reveal-recall-btn').click();
    }
    await page.locator('#popup-deck-card.flipped').waitFor();
    await deleteButton('back').waitFor();
    await checkLayouts(mode, 'back');
    await page.screenshot({ animations: 'disabled', path: path.join(output, `${mode}-back.png`) });
    await deleteButton('back').click();
    await confirmDelete();
    check(`${mode}: answer-side deletion advances to the front of the next card`, (await storedWords()).length === 1 && await activeId() !== secondId && !(await page.locator('#popup-deck-card').evaluate(card => card.classList.contains('flipped'))));
    check(`${mode}: deleting a revealed answer earns no review credit`, await page.locator('#practice-progress-text').innerText() === '0 of 1 words reviewed' && await page.locator('#today-reviewed').innerText() === '0');

    await deleteButton('front').click();
    await confirmDelete();
    await page.locator('#popup-deck-empty-state').waitFor();
    check(`${mode}: deleting the last card shows the empty state`, (await storedWords()).length === 0 && await page.locator('#total-count').innerText() === '0' && await activeId() === undefined);
  }
  check('no uncaught errors', errors.length === 0);
  console.log(`${passed} checks passed. Screenshots: ${output}`);
} finally {
  await context?.close();
  await rm(profile, { recursive: true, force: true });
}
