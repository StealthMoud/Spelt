import { chromium } from 'playwright';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm, writeFile, readFile } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const output = path.join(root, 'artifacts/ielts-qa');
const profile = await mkdtemp(path.join(os.tmpdir(), 'spelt-ielts-qa-'));
const results = [], errors = [];
let context;
await mkdir(output, { recursive: true });
const check = (name, condition) => { assert.ok(condition, name); results.push(name); console.log(`PASS ${name}`); };

try {
  context = await chromium.launchPersistentContext(profile, {
    channel: 'chromium', headless: true, viewport: { width: 420, height: 600 }, acceptDownloads: true,
    ...(process.env.SPELT_CHROMIUM_PATH ? { executablePath: process.env.SPELT_CHROMIUM_PATH } : {}),
    args: [`--disable-extensions-except=${root}`, `--load-extension=${root}`]
  });
  const worker = context.serviceWorkers()[0] || await context.waitForEvent('serviceworker');
  const origin = worker.url().replace(/\/background\.js$/, '');
  const page = await context.newPage();
  page.setDefaultTimeout(15000);
  page.on('pageerror', error => errors.push(error.message));
  await page.addInitScript(() => {
    const originalFetch = window.fetch.bind(window);
    window.fetch = (input, init) => String(typeof input === 'string' ? input : input.url).startsWith('https://')
      ? Promise.resolve(new Response('{}', { status: 404 })) : originalFetch(input, init);
  });
  const $ = id => page.locator(`#ielts-${id}`);
  const saved = () => page.evaluate(async () => (await chrome.storage.local.get('spelt_ielts_mistakes')).spelt_ielts_mistakes || []);
  const go = async tab => { await page.locator(`#${tab}-tab-button`).click(); await page.locator(`#${tab}-tab.active`).waitFor(); };
  const add = async (written, answer, note = '') => {
    if (!await $('editor').evaluate(element => element.open)) await $('editor-title').click();
    await $('written').fill(written);
    await $('correct').fill(answer);
    if (note) {
      if (!await $('extra-fields').evaluate(element => element.open)) await $('extra-fields').locator('summary').click();
      await $('context').fill('Cambridge practice · question 4');
      await $('note').fill(note);
    }
    await $('save').click();
    await $('status').filter({ hasText: 'Mistake saved' }).waitFor();
  };
  const answer = async value => {
    await $('answer').fill(value);
    await $('answer').press('Enter');
    await $('feedback').waitFor();
    await page.waitForFunction(() => !document.getElementById('ielts-end-review').disabled);
  };
  const confirm = async () => { await page.locator('#popup-confirm-modal[open]').waitFor(); await page.locator('#popup-confirm-ok-btn').click(); };

  await page.goto(`${origin}/dist/popup.html?standalone=1#ielts`);
  await $('category').locator('option[value="plural"]').waitFor({ state: 'attached' });
  check('IELTS can be opened directly and starts without sample data', await page.locator('#ielts-tab').isVisible() && (await saved()).length === 0);
  check('an empty notebook has disabled review actions', await $('review-due').isDisabled() && await $('review-all').isDisabled());
  await page.locator('#practice-tab-button').focus();
  await page.keyboard.press('ArrowRight');
  check('keyboard navigation reaches the IELTS tab', await page.locator('#ielts-tab-button').evaluate(element => element === document.activeElement && element.getAttribute('aria-selected') === 'true'));
  await page.screenshot({ path: path.join(output, 'empty-420.png') });

  await add('student', 'students', 'Listen for the final /s/.');
  await add('part time', 'part-time');
  await add('check-in', 'checkin');
  await add('note book', 'notebook');
  check('word mistakes save without lookup or multiple-choice fields', (await saved()).length === 4 && await page.locator('#ielts-tab input[type="radio"]').count() === 0);
  check('plural, hyphen addition/removal, and spacing are detected', (await saved()).map(item => item.category).join(',') === 'plural,hyphen,hyphen,spacing');
  check('saved corrections highlight the exact changed character', await $('list').locator('ins').filter({ hasText: 's' }).count() > 0);
  const independent = await page.evaluate(async () => chrome.storage.local.get(['spelt_words', 'spelt_activity']));
  check('IELTS entries do not become vocabulary cards or daily reviews', !independent.spelt_words?.length && !Object.values(independent.spelt_activity || {}).some(Boolean));

  await $('filter').selectOption('plural');
  check('mistake type filters the list and review count', await $('list').locator('li').count() === 1 && (await $('review-due').innerText()).includes('(1)'));
  await $('review-due').click();
  check('review hides the saved correction and reminder until checking', !await $('notebook').isVisible() && !await $('feedback').isVisible() && !await page.getByText('Listen for the final /s/.', { exact: true }).isVisible());
  await answer('student');
  check('a missing plural s is rejected and its correction shown', await $('feedback').getAttribute('data-correct') === 'false' && (await saved()).find(item => item.answer === 'students').lapses === 1);
  await page.screenshot({ path: path.join(output, 'plural-feedback-420.png') });
  await $('next').click();
  check('an incorrect word comes back for a retry', await $('review-written').innerText() === 'student');
  await answer('STUDENTS');
  check('correct spelling is accepted regardless of letter case', await $('feedback').getAttribute('data-correct') === 'true');
  await $('next').click();
  await $('status').filter({ hasText: 'Review complete' }).waitFor();
  const plural = (await saved()).find(item => item.answer === 'students');
  check('review progress persists and a correct answer is scheduled later', plural.reviewCount === 2 && plural.correctStreak === 1 && plural.nextReview > Date.now() && await $('review-due').isDisabled());
  await $('review-all').click();
  await $('reveal').click();
  await $('feedback').waitFor();
  await page.waitForFunction(() => !document.getElementById('ielts-end-review').disabled);
  check('revealing the answer counts as a miss instead of a correct recall', (await saved()).find(item => item.id === plural.id).lapses === 2);
  await $('next').click();
  await answer('students');
  await $('next').click();

  await $('filter').selectOption('hyphen');
  await $('search').fill('part time');
  check('search and category combine for a focused review', await $('list').locator('li').count() === 1);
  await $('review-due').click();
  await answer('part time');
  check('a missing hyphen is not silently accepted', await $('feedback').getAttribute('data-correct') === 'false');
  await $('next').click();
  await answer('part-time');
  await $('next').click();
  await $('search').fill('check-in');
  await $('review-all').click();
  await answer('check-in');
  check('an extra hyphen is not silently accepted', await $('feedback').getAttribute('data-correct') === 'false');
  await $('end-review').click();

  await $('filter').selectOption('plural');
  await $('search').fill('');
  await $('list').locator('[data-action="edit"]').click();
  await $('note').fill('<img src=x onerror=alert(1)> Keep the final s.');
  await $('save').click();
  await $('status').filter({ hasText: 'updated' }).waitFor();
  check('editing preserves review progress and safely renders notes', (await saved()).find(item => item.id === plural.id).reviewCount === 4 && await $('list').locator('img').count() === 0 && (await $('list').innerText()).includes('<img src=x'));
  await $('editor-title').click();
  await $('written').fill('student');
  await $('correct').fill('students');
  await $('save').click();
  await $('error').filter({ hasText: 'already saved' }).waitFor();
  check('duplicate mistakes are rejected without losing existing data', (await saved()).length === 4);
  await $('editor-title').click();
  await page.reload();
  await $('list').locator('li').nth(3).waitFor();
  check('mistakes and reviews survive reloading', (await saved()).length === 4 && (await saved()).find(item => item.id === plural.id).reviewCount === 4);

  // All changes below are in a disposable extension profile.
  await go('settings');
  await page.locator('#export-db-btn').click();
  const downloadPromise = page.waitForEvent('download');
  await confirm();
  const download = await downloadPromise;
  const backup = JSON.parse(await readFile(await download.path(), 'utf8'));
  check('normal JSON export includes the complete IELTS notebook', backup.ielts_mistakes.length === 4 && backup.ielts_mistakes.find(item => item.id === plural.id).reviewCount === 4);
  await page.locator('#wipe-db-btn').click();
  await page.locator('#popup-confirm-input').fill('DELETE');
  await confirm();
  await page.locator('#popup-confirm-title').filter({ hasText: 'Data erased' }).waitFor();
  check('database reset also removes IELTS data', (await saved()).length === 0);
  await confirm();
  const importBackup = async data => {
    await page.locator('#import-db-file').setInputFiles({ name: 'spelt-backup.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(data)) });
    await page.locator('#popup-confirm-title').filter({ hasText: 'Import & Merge' }).waitFor();
    await confirm();
    await page.locator('#popup-confirm-title').filter({ hasText: 'Import complete' }).waitFor();
    await confirm();
  };
  await importBackup(backup);
  await importBackup(backup);
  check('backup import restores progress and repeated imports do not duplicate', (await saved()).length === 4 && (await saved()).find(item => item.id === plural.id).reviewCount === 4);
  await page.locator('#import-db-file').setInputFiles({ name: 'bad.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify({ words: [], ielts_mistakes: [{}] })) });
  await page.locator('#popup-confirm-title').filter({ hasText: 'Import Error' }).waitFor();
  check('malformed IELTS backups are rejected before changing data', (await saved()).length === 4);
  await confirm();

  await go('ielts');
  await $('filter').selectOption('spacing');
  await $('list').locator('[data-action="delete"]').click();
  await page.locator('#popup-confirm-cancel-btn').click();
  check('canceling deletion keeps a mistake', (await saved()).length === 4);
  await $('list').locator('[data-action="delete"]').click();
  await confirm();
  await $('status').filter({ hasText: 'deleted' }).waitFor();
  check('confirmed deletion removes only the chosen mistake', (await saved()).length === 3);
  await $('filter').selectOption('all');

  if (!await $('editor').evaluate(element => element.open)) await $('editor-title').click();
  await $('written').fill('week-end');
  await $('correct').fill('weekend');
  await $('add-row').click();
  await page.locator('#ielts-written-2').fill('discard this');
  await page.locator('#ielts-correct-2').fill('discarded');
  await $('add-row').click();
  await page.locator('#ielts-written-3').fill('book shop');
  await page.locator('#ielts-correct-3').fill('bookshop');
  await page.locator('#ielts-extra-fields-3 summary').click();
  await page.locator('#ielts-note-3').fill('One word in this answer key.');
  check('several rows can be prepared without writing to storage', (await saved()).length === 3 && await $('save').innerText() === 'Save 3 mistakes');
  for (const width of [320, 420]) {
    await page.setViewportSize({ width, height: 600 });
    check(`multiple draft rows fit at ${width}px`, await page.evaluate(() => document.querySelector('.popup-main').scrollWidth <= document.querySelector('.popup-main').clientWidth + 1));
  }
  await page.setViewportSize({ width: 1200, height: 1400 });
  await page.evaluate(() => { document.querySelector('.popup-main').scrollTop = 0; });
  await page.screenshot({ path: path.join(output, 'batch-entry-1200.png'), animations: 'disabled' });
  await page.setViewportSize({ width: 420, height: 600 });
  await page.locator('[aria-label="Remove mistake 2"]').click();
  check('removing a draft preserves and renumbers the other rows', await page.locator('#ielts-written-2').inputValue() === 'book shop' && await $('save').innerText() === 'Save 2 mistakes');
  await go('today');
  await go('ielts');
  check('unsaved rows survive switching sections', await $('written').inputValue() === 'week-end' && await page.locator('#ielts-written-2').inputValue() === 'book shop');
  await $('add-row').click();
  await page.locator('#ielts-written-3').fill('student');
  await page.locator('#ielts-correct-3').fill('students');
  await $('save').click();
  await $('error').filter({ hasText: 'Mistake 3' }).waitFor();
  check('a bad row prevents the whole batch from being saved and preserves every draft', (await saved()).length === 3 && await $('drafts').locator('fieldset').count() === 3 && await $('written').inputValue() === 'week-end');
  await page.locator('#ielts-written-3').fill('bus');
  await page.locator('#ielts-correct-3').fill('buses');
  await $('save').click();
  await $('status').filter({ hasText: '3 mistakes saved' }).waitFor();
  const batch = await saved();
  check('one save adds all rows with their own category and notes', batch.length === 6 && batch.find(item => item.answer === 'weekend').category === 'hyphen' && batch.find(item => item.answer === 'buses').category === 'plural' && batch.find(item => item.answer === 'bookshop').note.includes('One word'));
  await $('editor-title').click();
  await $('written').fill('bridge');
  await $('correct').fill('bridges');
  await $('add-row').click();
  await page.locator('#ielts-written-2').fill('road');
  await page.locator('#ielts-correct-2').fill('roads');
  await $('search').fill('students');
  await $('list').locator('[data-action="edit"]').click();
  check('editing a saved mistake uses one row', await $('drafts').locator('fieldset').count() === 1 && !await $('add-row').isVisible());
  await $('cancel-edit').click();
  check('canceling an edit restores all unsaved rows', await $('written').inputValue() === 'bridge' && await page.locator('#ielts-written-2').inputValue() === 'road');
  await page.locator('[aria-label="Remove mistake 1"]').click();
  check('removing the first row keeps the remaining form usable', await $('written').inputValue() === 'road' && await $('correct').inputValue() === 'roads');
  await $('editor-title').click();
  await $('search').fill('');

  for (const theme of ['light', 'dark']) {
    await go('settings');
    await page.locator('#setting-theme').selectOption(theme);
    await go('ielts');
    for (const width of [320, 420, 580, 700, 1200]) {
      await page.setViewportSize({ width, height: width === 420 ? 600 : 850 });
      const fits = await page.evaluate(() => {
        const main = document.querySelector('.popup-main');
        const nav = document.querySelector('.popup-tabs');
        return document.documentElement.scrollWidth <= innerWidth && main.scrollWidth <= main.clientWidth + 1 && nav.getBoundingClientRect().right <= innerWidth;
      });
      check(`${theme} ${width}px: notebook and navigation fit`, fits);
      if ([420, 1200].includes(width)) await page.screenshot({ path: path.join(output, `${theme}-${width}.png`), animations: 'disabled' });
    }
  }
  await go('settings');
  for (let i = 0; i < 5; i++) await page.locator('#font-increase-btn').click();
  await page.locator('#font-scale-display').filter({ hasText: '150%' }).waitFor();
  await go('ielts');
  for (const width of [320, 420]) {
    await page.setViewportSize({ width, height: 850 });
    check(`150% text at ${width}px: notebook fits`, await page.evaluate(() => document.querySelector('.popup-main').scrollWidth <= document.querySelector('.popup-main').clientWidth + 1));
  }
  check('no uncaught browser errors', errors.length === 0);
  await writeFile(path.join(output, 'report.json'), JSON.stringify({ results, errors }, null, 2));
  console.log(`${results.length} checks passed. Screenshots and report: ${output}`);
} catch (error) {
  const page = context?.pages().at(-1);
  await page?.screenshot({ path: path.join(output, 'failure.png') });
  await writeFile(path.join(output, 'failure.json'), JSON.stringify({ error: error.message, results, errors }, null, 2));
  throw error;
} finally {
  await context?.close();
  await rm(profile, { recursive: true, force: true });
}
