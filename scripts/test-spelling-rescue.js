import { chromium } from 'playwright';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { CURRENT_SCHEMA_VERSION } from '../src/data/migrations.js';

const root = fileURLToPath(new URL('../', import.meta.url));
const output = path.join(root, 'artifacts/spelling-rescue-qa');
const profile = await mkdtemp(path.join(os.tmpdir(), 'spelt-rescue-qa-'));
let context;
let passed = 0;
const check = (name, value) => { assert.ok(value, name); passed += 1; console.log(`PASS ${name}`); };

try {
  await mkdir(output, { recursive: true });
  context = await chromium.launchPersistentContext(profile, {
    channel: 'chromium', headless: true, viewport: { width: 580, height: 1000 },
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
    const original = window.fetch.bind(window);
    window.fetch = (input, init) => {
      const url = typeof input === 'string' ? input : input.url;
      return url.startsWith('https://') ? Promise.resolve(new Response('{}', { status: 404 })) : original(input, init);
    };
  });
  const words = () => page.evaluate(async () => (await chrome.storage.local.get('spelt_words')).spelt_words);
  const card = () => page.evaluate(async () => (await import('../popup/js/practice/state.js')).peekCard());
  const setup = async ({ mistakes = 2, mode = 'spelling', theme = 'dark' } = {}) => {
    await page.goto('about:blank');
    await worker.evaluate(async ({ mistakes, mode, theme, schemaVersion }) => {
      await chrome.storage.local.clear();
      const yesterday = Date.now() - 24 * 60 * 60 * 1000;
      const makeWord = (id, word, totalErrors, nextDate) => ({
        id, word, definition: word === 'necessary' ? 'needed for a purpose' : 'the first letter of the Greek alphabet',
        example: word === 'necessary' ? 'A ticket is necessary for the journey.' : 'The first letter is alpha.',
        notes: word === 'necessary' ? 'One c, two s letters.' : '',
        practiceType: 'both', partOfSpeech: 'adjective', totalErrors, correctStreak: 0,
        nextDate, meaningNextDate: nextDate, createdAt: yesterday,
        interval: 1, meaningInterval: 1, rep: 0, meaningRep: 0, ef: 2.5, meaningEf: 2.5,
        misspellings: Array(totalErrors).fill('neccessary'),
        history: Array.from({ length: totalErrors }, () => ({ date: yesterday, q: 1, correct: false, mode: 'spelling', interval: 1 }))
      });
      await chrome.storage.local.set({
        spelt_schema_version: schemaVersion, spelt_practice_mode: mode, spelt_theme: theme,
        spelt_words: [makeWord('hard-word', 'necessary', mistakes, 1), makeWord('next-word', 'alpha', 0, 2)]
      });
    }, { mistakes, mode, theme, schemaVersion: CURRENT_SCHEMA_VERSION });
    await page.goto(`${origin}/dist/popup.html?standalone=1#practice`);
    await page.waitForFunction(async () => (await import('../popup/js/practice/state.js')).peekCard()?.id === 'hard-word');
  };
  const missWord = async () => {
    await page.locator('#spelling-input').fill('neccessary');
    await page.locator('#check-spelling-btn').click();
    await page.locator('#popup-deck-card.flipped').waitFor();
  };
  const write = async spelling => {
    await page.locator('#spelling-rescue-input').fill(spelling);
    await page.locator('#spelling-rescue-input').press('Enter');
  };
  const count = () => page.locator('#spelling-rescue-progress').getAttribute('value');

  await setup({ mistakes: 1 });
  await missWord();
  check('a first or second spelling mistake keeps the regular review flow', await page.locator('#spelling-rescue').isHidden() && await page.locator('.srs-good').isEnabled());
  await setup();
  await page.locator('#spelling-input').fill('necessary');
  await page.locator('#check-spelling-btn').click();
  check('a correct answer does not trigger rescue for a historically difficult word', await page.locator('#spelling-rescue').isHidden());
  await setup({ mode: 'recall' });
  await page.locator('#reveal-recall-btn').click();
  check('meaning recall does not trigger a spelling exercise', await page.locator('#spelling-rescue').isHidden());

  await setup();
  await missWord();
  await page.locator('#spelling-rescue').waitFor();
  await page.waitForFunction(() => document.activeElement?.id === 'spelling-rescue-input');
  check('third spelling miss opens and focuses the rescue', await page.locator('#spelling-rescue-label').innerText() === 'Copy the spelling');
  check('the extra c mistake highlights the correct single c', await page.locator('#spelling-rescue-word mark').innerText() === 'c');
  check('all review ratings are blocked until the exercise is finished', await page.locator('.srs-good').isDisabled() && await page.locator('.srs-mastered').isDisabled());
  await page.evaluate(async () => {
    const rating = await import('../popup/js/practice/rate.js');
    const state = await import('../popup/js/practice/state.js');
    await rating.submitRating(4);
    await rating.submitMasteredRating(state.peekCard());
  });
  await page.locator('.card-back .practice-delete-btn').focus();
  await page.keyboard.press('3');
  check('direct calls and keyboard shortcuts cannot bypass the exercise', (await card()).id === 'hard-word' && (await words())[0].history.length === 2 && !(await words())[0].mastered);
  const pasteBlocked = await page.locator('#spelling-rescue-input').evaluate(input => !input.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true })));
  check('pasting does not substitute for writing the spelling', pasteBlocked && (await count()) === '0');

  for (const theme of ['dark', 'light']) {
    await page.locator('#settings-tab-button').click();
    await page.locator('#setting-theme').selectOption(theme);
    await page.waitForFunction(theme => document.documentElement.dataset.theme === theme, theme);
    await page.locator('#practice-tab-button').click();
    await page.locator('#spelling-rescue').waitFor();
    check(`${theme}: switching tabs preserves the active rescue`, await page.locator('.srs-good').isDisabled() && (await count()) === '0');
    for (const width of [320, 420, 580, 1200]) {
      await page.setViewportSize({ width, height: 1000 });
      check(`${theme} ${width}px: exercise fits without horizontal overflow`, await page.evaluate(() => {
        const main = document.querySelector('.popup-main');
        return main.scrollWidth <= main.clientWidth + 1;
      }));
      if (width === 420 || width === 1200) await page.screenshot({ animations: 'disabled', path: path.join(output, `${theme}-${width}-copy.png`) });
    }
  }
  await page.setViewportSize({ width: 580, height: 1000 });
  await write('necessary');
  check('copying advances to memory round and clears the typed text', (await count()) === '1' && await page.locator('#spelling-rescue-input').inputValue() === '');
  check('spelling, notes, examples, and word heading are covered during recall', await page.locator('#spelling-rescue-word').isHidden() && await page.locator('.back-header-row').isHidden() && await page.locator('.back-details-list').isHidden() && !(await page.locator('.card-back').innerText()).includes('necessary'));
  await page.locator('#practice-bottom-sheet').evaluate(sheet => sheet.classList.remove('hidden'));
  check('late assistance cannot uncover the spelling during a memory round', await page.locator('#practice-bottom-sheet').isHidden());
  await page.locator('#practice-bottom-sheet').evaluate(sheet => sheet.classList.add('hidden'));
  await page.screenshot({ animations: 'disabled', path: path.join(output, 'memory-round.png') });
  await page.locator('#spelling-rescue-peek').click();
  await write('necessary');
  check('a peeked copy earns no memory round', (await count()) === '1' && await page.locator('#spelling-rescue-word').isHidden());
  await write('necessary');
  check('a correct hidden answer earns a memory round', (await count()) === '2');
  await write('necesary');
  check('a new miss shows a corrective copy while keeping earned rounds', (await count()) === '2' && await page.locator('#spelling-rescue-word').isVisible() && await page.locator('#spelling-rescue-input').getAttribute('aria-invalid') === 'true');
  check('corrective spotlight follows the latest missed letters', await page.locator('#spelling-rescue-word mark').innerText() === 'ss');
  await write('necessary');
  check('corrective copy cannot finish a pending memory round', (await count()) === '2' && await page.locator('.srs-good').isDisabled());
  await write('necessary');
  check('final recall restores ratings and the regular answer card', (await count()) === '3' && await page.locator('.srs-good').isEnabled() && await page.locator('#spelling-rescue-form').isHidden() && await page.locator('.back-header-row').isVisible());
  check('extra attempts add no history, errors, or daily review credit', (await words())[0].history.length === 2 && (await words())[0].totalErrors === 2 && await page.locator('#today-reviewed').innerText() === '0');
  await page.screenshot({ animations: 'disabled', path: path.join(output, 'complete.png') });
  await page.locator('.srs-again').click();
  await page.locator('#practice-definition').filter({ hasText: 'Greek alphabet' }).waitFor();
  const saved = (await words()).find(word => word.id === 'hard-word');
  check('rating saves the original wrong answer exactly once', saved.history.length === 3 && saved.history.at(-1).correct === false && saved.totalErrors === 3 && saved.misspellings.at(-1) === 'neccessary');
  await page.evaluate(async () => (await import('../popup/js/practice/deck.js')).syncPracticeDeck());
  check('Again returns the difficult word later in the session', await page.evaluate(async () => (await import('../popup/js/practice/state.js')).getDueCards().at(-1).id === 'hard-word'));
  check('next card starts clean with no lingering rescue or disabled ratings', await page.locator('#spelling-rescue').isHidden() && await page.locator('.srs-good').isEnabled());

  await setup({ mistakes: 4 });
  await missWord();
  check('very difficult words get one extra memory round', await page.locator('#spelling-rescue-progress').getAttribute('max') === '4');
  await page.locator('.card-back .practice-delete-btn').click();
  await page.locator('#popup-confirm-ok-btn').click();
  await page.locator('#practice-definition').filter({ hasText: 'Greek alphabet' }).waitFor();
  check('a word can still be deleted mid-rescue and the next card resets normally', (await words()).length === 1 && await page.locator('#spelling-rescue').isHidden());
  check('no uncaught errors', errors.length === 0);
  console.log(`${passed} checks passed. Screenshots: ${output}`);
} finally {
  await context?.close();
  await rm(profile, { recursive: true, force: true });
}
