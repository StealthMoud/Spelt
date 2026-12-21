import { chromium } from 'playwright';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm, writeFile, readFile } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const output = path.join(root, 'artifacts/learning-qa');
const profile = await mkdtemp(path.join(os.tmpdir(), 'spelt-learning-qa-'));
const results = [];
const axeResults = [];
const layoutFailures = [];
let context;
await mkdir(output, { recursive: true });
try {
  context = await chromium.launchPersistentContext(profile, {
    channel: 'chromium', headless: true, viewport: { width: 420, height: 600 },
    ...(process.env.SPELT_CHROMIUM_PATH ? { executablePath: process.env.SPELT_CHROMIUM_PATH } : {}),
    args: [`--disable-extensions-except=${root}`, `--load-extension=${root}`]
  });
  const worker = context.serviceWorkers()[0] || await context.waitForEvent('serviceworker');
  const origin = worker.url().replace(/\/background\.js$/, '');
  const base = `${origin}/dist/popup.html`;
  const page = await context.newPage();
  // Chromium extension host-permission fetches bypass Playwright routing.
  // Control only external providers at the page boundary; reviews still run in the real worker.
  await page.addInitScript(() => {
    const originalFetch = window.fetch.bind(window);
    window.fetch = async (input, init) => {
      const url = typeof input === 'string' ? input : input.url;
      if (!url.startsWith('https://')) return originalFetch(input, init);
      if (!navigator.onLine) throw new TypeError('Network unavailable');
      if (url.startsWith('https://translate.googleapis.com/') && url.includes('necessary')) {
        await new Promise(resolve => { window.finishTranslation = resolve; });
        return Response.json([[['Per entrare nel museo serve un biglietto.']]]);
      }
      if (url.includes('dictionaryapi.dev/api/v2/entries/en/necessary')) {
        return new Response(JSON.stringify([{ word: 'necessary', phonetics: [], meanings: [{ partOfSpeech: 'adjective', definitions: [{ definition: 'needed for a purpose', example: 'A ticket is necessary for the journey.' }] }] }]), { status: 200, headers: { 'content-type': 'application/json' } });
      }
      return new Response('{}', { status: 404 });
    };
  });
  page.setDefaultTimeout(15000);
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  const words = () => page.evaluate(async () => (await chrome.storage.local.get('spelt_words')).spelt_words || []);
  const activeWord = () => page.evaluate(async () => (await import('../popup/js/practice/state.js')).peekCard().word);
  const waitForCount = (selector, count) => page.waitForFunction(([selector, count]) => document.querySelector(selector).textContent === String(count), [selector, count]);
  const go = async tab => { await page.locator(`#${tab}-tab-button`).click(); await page.locator(`#${tab}-tab.active`).waitFor(); };
  const fitsPopup = selector => page.locator(selector).evaluate(node => {
    const rect = node.getBoundingClientRect();
    const main = document.querySelector('.popup-main');
    return rect.height > 0 && rect.top >= main.getBoundingClientRect().top &&
      rect.bottom <= main.getBoundingClientRect().bottom + 1 && main.scrollTop === 0;
  });
  const check = (name, value) => { assert.ok(value, name); results.push(name); console.log(`PASS ${name}`); };

  await page.goto(base);
  await page.locator('.collection-add').first().waitFor();
  check('fresh install opens Today without adding sample data', (await words()).length === 0);
  check('a full tab stays responsive at popup size', await page.evaluate(() =>
    !document.documentElement.classList.contains('extension-popup') && document.body.clientWidth === 420 && document.body.clientHeight === 600));
  await worker.evaluate(() => chrome.action.openPopup());
  await page.waitForFunction(() => {
    const popup = chrome.extension.getViews({ type: 'popup' })[0];
    return popup?.document.documentElement.classList.contains('extension-popup') &&
      popup.document.querySelector('.collection-add') && popup.innerHeight > 0;
  });
  check('the actual toolbar popup keeps navigation visible at the height Chrome allows', await page.evaluate(() => {
    const popup = chrome.extension.getViews({ type: 'popup' })[0];
    const nav = popup.document.querySelector('.popup-tabs').getBoundingClientRect();
    const fits = popup.document.body.clientWidth === 420 && nav.height > 0 && nav.bottom <= popup.innerHeight;
    popup.close();
    return fits;
  }));
  await page.screenshot({ animations: 'disabled', path: path.join(output, 'popup-fresh.png') });
  check('fresh popup shows daily progress without scrolling', await fitsPopup('#today-progress'));
  check('Lamplight is the initial appearance', await page.locator('html').getAttribute('data-theme') === 'dark');
  check('five primary tabs sit below the popup content', await page.locator('.popup-tabs .tab-btn').count() === 5 &&
    await page.evaluate(() => document.querySelector('.popup-tabs').getBoundingClientRect().top >= document.querySelector('.popup-main').getBoundingClientRect().bottom));
  await page.locator('#today-start').click();
  check('Browse collections focuses the first available collection', await page.locator('.collection-add').first().evaluate(button => document.activeElement === button));
  await page.locator('[data-collection="double-letters"]').click();
  await page.locator('#collection-status').filter({ hasText: '5 words added' }).waitFor();
  check('collection adds five complete words without daily review credit', (await words()).length === 5 && await page.locator('#today-reviewed').innerText() === '0');
  check('an added collection cannot be added twice', await page.locator('[data-collection="double-letters"]').isDisabled());
  await page.locator('#today-start').click();
  await page.locator('#practice-definition').filter({ hasText: 'room' }).waitFor();
  check('hidden answer controls cannot receive keyboard focus', await page.locator('.card-back').evaluate(element => element.inert));
  const readingClues = () => page.evaluate(() => document.activeElement.id === 'practice-definition');
  check('starting spelling from Today leaves the answer unfocused', await readingClues());
  check('spelling controls fit the popup', await fitsPopup('#check-spelling-btn'));
  await page.setViewportSize({ width: 420, height: 498 });
  check('short popup fits the spelling clues and input together', await fitsPopup('#practice-definition') && await fitsPopup('#spelling-input'));
  await page.setViewportSize({ width: 420, height: 600 });
  await page.screenshot({ animations: 'disabled', path: path.join(output, 'spelling-front-420.png') });
  await page.locator('#first-letter-hint').click();
  check('showing the first letter leaves focus on the hint',
    await page.locator('#first-letter-hint:focus').innerText() === 'Starts with “a”' &&
    await page.locator('#spelling-input').inputValue() === '');
  await page.keyboard.press('Tab');
  check('Tab from the hint reaches the answer', await page.locator('#spelling-input:focus').isVisible());
  await page.locator('.card-front .practice-edit-btn').press('Enter');
  await page.locator('#word-form-modal[open]').waitFor();
  await page.locator('#form-word').press('Alt+ArrowLeft');
  check('editing shortcuts stay inside the word dialog', await page.locator('#practice-tab').isVisible());
  await page.keyboard.press('Escape');
  await page.locator('#spelling-input').fill('accommodate');
  await page.locator('#practice-mode-spelling').click();
  check('selecting the current mode keeps the draft without focusing it',
    await readingClues() && await page.locator('#spelling-input').inputValue() === 'accommodate');
  await page.locator('#check-spelling-btn').click();
  await page.locator('#spelling-memory-note').waitFor();
  check('bundled memory cues appear after the answer is revealed', (await page.locator('#spelling-memory-text').innerText()).includes('Two c'));
  await page.screenshot({ animations: 'disabled', path: path.join(output, 'spelling-answer-420.png') });
  check('the rating row and answer fit together in the popup', await fitsPopup('.srs-good') && await fitsPopup('#back-word-display'));
  await page.locator('.srs-good').press('Space');
  await page.waitForFunction(() => document.getElementById('practice-definition').textContent.includes('purpose'));
  check('keyboard rating moves to the next clue without starting an answer', await readingClues());
  await page.keyboard.press('Enter');
  check('Enter from a clue explicitly starts typing', await page.locator('#spelling-input:focus').isVisible());
  check('a new spelling starts without the previous hint', await page.locator('#first-letter-hint').innerText() === 'First letter');
  const correct = (await words()).find(word => word.word === 'accommodate');
  check('real service worker preserves a correct answer and its streak', correct.history.length === 1 && correct.history[0].correct === true && correct.totalErrors === 0 && correct.correctStreak === 1);
  const firstSession = await page.evaluate(async () => (await chrome.storage.local.get('spelt_sessions')).spelt_sessions[0]);
  check('the first review contributes its elapsed time to the session', correct.history[0].rt > 0 && firstSession.activeMs === correct.history[0].rt);
  await page.evaluate(() => chrome.storage.local.set({ spelt_target_lang: 'it' }));
  await page.locator('#practice-translate-btn').click();
  await page.waitForFunction(() => typeof window.finishTranslation === 'function');
  await page.locator('#spelling-input').fill('neccessary');
  await page.locator('#check-spelling-btn').click();
  check('the first miss marks just the tricky letter', await page.locator('#back-word-display mark').innerText() === 'c');
  check('the correction and rating stay above navigation', await fitsPopup('#spelling-retry') && await fitsPopup('.srs-again'));
  await page.mouse.move(0, 0);
  await page.screenshot({ animations: 'disabled', path: path.join(output, 'first-miss-420.png') });
  await page.setViewportSize({ width: 420, height: 498 });
  check('the rating row leaves the memory cue visible in a short popup', await fitsPopup('.srs-good') &&
    await page.evaluate(() => document.getElementById('spelling-memory-note').getBoundingClientRect().bottom <=
      document.querySelector('.srs-rating-wrapper').getBoundingClientRect().top));
  await page.setViewportSize({ width: 420, height: 600 });
  await page.locator('#spelling-retry').click();
  check('retry covers the spelling, clues and ratings', await page.locator('#spelling-rescue-input:focus').isVisible() &&
    await page.locator('.srs-good').isDisabled() && !(await page.locator('.card-back').innerText()).includes('necessary'));
  await page.locator('#spelling-rescue-back').click();
  check('a retry can be left without losing the first response', await page.locator('#user-typed-display').innerText() === 'neccessary');
  await page.locator('#spelling-retry').click();
  await page.screenshot({ animations: 'disabled', path: path.join(output, 'retry-420.png') });
  await page.locator('#spelling-rescue-input').fill('necessary');
  await page.locator('#spelling-rescue-input').press('Enter');
  check('an optional retry restores the rating without recording an extra review',
    await page.locator('#spelling-result-badge').innerText().then(text => /recalled on retry/i.test(text)) &&
    await page.locator('.srs-again').isEnabled() && !(await words()).find(word => word.word === 'necessary').history.length);
  await page.locator('.srs-again').click();
  await page.waitForFunction(() => document.getElementById('practice-definition').textContent.includes('choice'));
  await page.evaluate(() => window.finishTranslation());
  await page.waitForFunction(async () => (await chrome.storage.local.get('spelt_words')).spelt_words
    .some(word => word.word === 'necessary' && word.exampleTranslation?.includes('museo')));
  check('a delayed translation stays with the original example', await page.locator('#practice-example-translation').isHidden() &&
    !(await words()).find(word => word.word === 'recommend').exampleTranslation);
  await page.evaluate(() => chrome.storage.local.remove('spelt_target_lang'));
  const wrong = (await words()).find(word => word.word === 'necessary');
  check('a misspelling is recorded and Again requeues the word', wrong.history[0].correct === false && wrong.totalErrors === 1 && wrong.misspellings.includes('neccessary'));
  check('review save does not advance the deck twice during storage events', await activeWord() === 'recommend');
  await go('today');
  await waitForCount('#today-reviewed', 2);
  check('Today reflects real completed reviews', await page.locator('#today-reviewed').innerText() === '2');
  check('only the two saved ratings light up books', await page.locator('#today-progress .read').count() === 2);
  await go('settings');
  await page.locator('#setting-daily-goal').selectOption('5');
  await page.locator('#setting-theme').selectOption('dark');
  await page.waitForFunction(async () => (await chrome.storage.local.get('spelt_theme')).spelt_theme === 'dark');
  await page.reload();
  await page.locator('.collection-add').first().waitFor();
  await go('settings');
  check('daily target and theme survive reopening the extension', await page.locator('#setting-daily-goal').inputValue() === '5' && await page.locator('html').getAttribute('data-theme') === 'dark');
  await go('practice');
  check('opening Practice directly leaves the answer unfocused', await readingClues());
  await page.locator('#spelling-input').click();
  check('clicking the answer focuses it', await page.locator('#spelling-input:focus').isVisible());
  await page.locator('#practice-mode-recall').click();
  await page.locator('#front-recall-content:not(.hidden)').waitFor();
  await page.waitForFunction(async () => (await chrome.storage.local.get('spelt_practice_mode')).spelt_practice_mode === 'recall');
  await page.goto(`${base}?standalone=1#practice`);
  await page.locator('#front-recall-content:not(.hidden)').waitFor();
  check('saved recall mode is restored before the deck loads', await page.locator('#practice-mode-recall').getAttribute('aria-pressed') === 'true');
  const recalled = await activeWord();
  check('recall controls fit the popup', await fitsPopup('#reveal-recall-btn'));
  check('recall starts before showing any sentence or meaning', await page.locator('#recall-front-example').isHidden() && await page.locator('#back-definition-display').isHidden());
  await page.locator('#recall-front-example-container summary').press('Enter');
  check('opening the sentence clue leaves the definition covered', await page.locator('#recall-front-example').isVisible() && await page.locator('#back-definition-display').isHidden());
  await page.screenshot({ animations: 'disabled', path: path.join(output, 'sentence-hint-420.png') });
  await page.locator('#reveal-recall-btn').click();
  check('the revealed meaning is visible before rating', await fitsPopup('#back-definition-display') && await fitsPopup('.srs-good'));
  await page.screenshot({ animations: 'disabled', path: path.join(output, 'meaning-420.png') });
  await page.locator('.srs-good').click();
  await page.waitForFunction(async name => (await chrome.storage.local.get('spelt_words')).spelt_words.find(word => word.word === name).history.some(review => review.mode === 'meaning'), recalled);
  check('recall schedules independently from spelling', (await words()).find(word => word.word === recalled).history.some(review => review.mode === 'meaning' && review.correct));

  await go('sandbox');
  await page.locator('#word-input').fill('necessary');
  await page.locator('#verify-word-btn').click();
  await page.waitForFunction(() => !document.getElementById('verify-word-btn').disabled);
  check('Discover displays a dictionary lookup result', (await page.locator('#feedback-msg').innerText()).toLowerCase().includes('necessary'));
  await context.setOffline(true);
  await page.locator('#word-input').fill('offline');
  await page.locator('#verify-word-btn').click();
  await page.locator('#feedback-msg').filter({ hasText: /couldn’t look up|dictionaries aren’t responding/ }).waitFor();
  check('failed lookup provides a retry and preserves the saved vault', !(await page.locator('#verify-word-btn').isDisabled()) && (await words()).length === 5);
  await context.setOffline(false);
  await go('vault');
  await page.locator('#vault-search').fill('necessary');
  await page.waitForFunction(() => document.querySelectorAll('#popup-vault-list>li').length === 1);
  check('Vault search finds the collected word', (await page.locator('#popup-vault-list').innerText()).includes('necessary'));
  const wordBeforeEdit = (await words()).find(word => word.word === 'necessary');
  await page.locator('#popup-vault-list .edit-btn').click();
  await page.locator('#word-form-modal[open]').waitFor();
  check('word editor restores the memory cue', (await page.locator('#form-notes').inputValue()).includes('One c'));
  await page.locator('#form-notes').fill('One collar, two sleeves. My own memory cue.');
  await page.locator('#form-practice-type').selectOption('spelling');
  await page.screenshot({ animations: 'disabled', path: path.join(output, 'word-editor.png') });
  if (process.env.SPELT_AXE_PATH) {
    await page.evaluate(await readFile(process.env.SPELT_AXE_PATH, 'utf8'));
    const audit = await page.evaluate(async () => (await window.axe.run(document, { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21aa'] } })).violations.map(item => ({ id: item.id, impact: item.impact, nodes: item.nodes.map(node => ({ target: node.target, summary: node.failureSummary })) })));
    axeResults.push({ theme: 'dark', width: 420, tab: 'word-editor', violations: audit });
  }
  await page.locator('#word-entry-form [type="submit"]').click();
  await page.waitForFunction(() => !document.getElementById('word-form-modal').open);
  const edited = (await words()).find(word => word.word === 'necessary');
  check('memory cue and native practice selector save without losing review history', edited.notes.includes('My own memory cue') && edited.practiceType === 'spelling' && JSON.stringify(edited.history) === JSON.stringify(wordBeforeEdit.history));
  await page.locator('#vault-search').fill('');
  await page.locator('#vault-tab-button').focus();
  await page.keyboard.press('ArrowRight');
  check('arrow-key navigation keeps focus on the active tab', await page.locator('#stats-tab-button').evaluate(element => document.activeElement === element && element.getAttribute('aria-selected') === 'true'));

  for (const theme of ['light', 'dark']) {
    await go('settings');
    await page.locator('#setting-theme').selectOption(theme);
    for (const [width, height] of [[320, 700], [420, 600], [580, 850], [1200, 1000]]) {
      await page.setViewportSize({ width, height });
      for (const tab of ['today', 'sandbox', 'practice', 'ielts', 'vault', 'stats', 'settings']) {
        await go(tab);
        if (tab === 'today') await page.locator('.collection-add').first().waitFor();
        const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth || document.querySelector('.popup-main').scrollWidth > document.querySelector('.popup-main').clientWidth + 1);
        if (overflow) {
          const elements = await page.evaluate(() => [...document.querySelectorAll('.popup-main *')].filter(element => element.getBoundingClientRect().right > innerWidth + 1).map(element => ({ tag: element.tagName, id: element.id, className: String(element.className), right: element.getBoundingClientRect().right })).slice(0, 15));
          layoutFailures.push({ theme, width, tab, elements });
          console.log('OVERFLOW', theme, width, tab, JSON.stringify(elements));
        } else check(`${theme} ${width}px ${tab}: no horizontal overflow`, true);
        if (width === 1200 || width === 420) {
          await page.mouse.move(0, 0);
          await page.screenshot({ animations: 'disabled', path: path.join(output, `${theme}-${width}-${tab}.png`) });
        }
        if (process.env.SPELT_AXE_PATH && (width === 420 || width === 1200)) {
          await page.evaluate(await readFile(process.env.SPELT_AXE_PATH, 'utf8'));
          const audit = await page.evaluate(async () => (await window.axe.run(document, { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21aa'] } })).violations.map(item => ({ id: item.id, impact: item.impact, nodes: item.nodes.map(node => ({ target: node.target, summary: node.failureSummary })) })));
          axeResults.push({ theme, width, tab, violations: audit });
        }
      }
    }
  }
  await go('stats');
  for (const view of ['vocabulary', 'activity', 'performance', 'overview']) {
    await page.locator(`#stats-${view}-button`).click();
    await page.locator(`#stats-subtab-${view}.active`).waitFor();
  }
  check('all progress views render', true);
  await go('settings');
  for (let index = 0; index < 5; index++) await page.locator('#font-increase-btn').click();
  await page.waitForFunction(() => document.getElementById('font-scale-display').textContent === '150%');
  for (const width of [320, 420]) {
    await page.setViewportSize({ width, height: 700 });
    for (const tab of ['today', 'sandbox', 'practice', 'ielts', 'vault', 'stats', 'settings']) {
      await go(tab);
      const fits = await page.evaluate(() => ['.popup-main', '.popup-tabs'].every(selector => {
        const element = document.querySelector(selector);
        return element.scrollWidth <= element.clientWidth + 1;
      }));
      check(`150% text at ${width}px: ${tab} fits`, fits);
    }
  }
  // Exercise edited schedules and cross-window changes in the disposable profile.
  await go('settings');
  for (let index = 0; index < 5; index++) await page.locator('#font-decrease-btn').click();
  await page.setViewportSize({ width: 420, height: 600 });
  const [first, second] = await words();
  const later = Date.now() + 10 * 86400000;
  await page.evaluate(async rows => chrome.storage.local.set({ spelt_words: rows }), [
    { ...first, practiceType: 'recall', nextDate: 0, meaningNextDate: later, mastered: false },
    { ...second, practiceType: 'both', nextDate: later, meaningNextDate: 0, mastered: false }
  ]);
  await go('today');
  await waitForCount('#today-due-count', 1);
  check('Today and the badge count distinct due words', await page.locator('#popup-due-badge').innerText() === '1');
  check('Today starts the available recall track', await page.locator('#today-start').getAttribute('data-action') === 'recall');
  await page.locator('#today-start').click();
  await page.locator('#recall-front-word').filter({ hasText: second.word }).waitFor();
  await page.locator('#practice-mode-spelling').click();
  await page.locator('#practice-switch-mode').waitFor();
  check('an empty mode offers the other due track', await page.locator('#practice-switch-mode').getAttribute('data-mode') === 'recall');
  await page.locator('#practice-switch-mode').click();
  await page.locator('#reveal-recall-btn:focus').waitFor();
  await page.keyboard.press('Space');
  check('switching to recall puts the reveal action on Space', await page.locator('.srs-mastered').isVisible());
  await page.locator('.srs-mastered').click();
  await page.locator('#popup-confirm-ok-btn').click();
  await page.locator('#popup-deck-empty-state').waitFor();
  const mastered = (await words()).find(word => word.id === second.id);
  check('mastery archives both tracks with exactly one new history entry', mastered.mastered && mastered.history.length === second.history.length + 1);
  await go('vault');
  await page.locator('#vault-search').fill('no-such-word');
  await page.locator('#vault-clear-filters').click();
  check('no-match recovery restores the saved words', await page.locator('.vault-list-item').count() === 2);
  await page.locator('#vault-search').fill('double-letters');
  await page.locator('#vault-sort-field').selectOption('review');
  await page.locator('.vault-list-item').filter({ hasText: second.word }).locator('.word-select-checkbox').check();
  await page.locator('#vault-demaster-selected').click();
  await page.locator('#popup-confirm-ok-btn').click();
  await page.locator('.vault-list-item').first().filter({ hasText: second.word }).locator('.chip-due').waitFor();
  check('Next Review sorts by the earliest enabled date', await page.locator('.vault-list-item').last().locator('.chip-active').isVisible());
  await go('practice');
  await page.locator('#recall-front-word').filter({ hasText: second.word }).waitFor();
  check('same-day Re-study immediately restores recall', await activeWord() === second.word && !(await words())[1].mastered);
  await page.locator('#practice-mode-spelling').click();
  await page.locator('#spelling-input').waitFor();
  check('same-day Re-study also restores spelling', await activeWord() === second.word);
  check('switching from recall to spelling leaves the answer unfocused', await readingClues());

  const other = await context.newPage();
  await other.goto(`${base}?standalone=1#practice`);
  await other.locator('#practice-mode-spelling').click();
  await other.locator('#spelling-input').fill(second.word);
  await other.locator('#check-spelling-btn').click();
  await other.locator('.srs-good').click();
  await page.locator('#practice-switch-mode').waitFor();
  check('a rating in a second window removes the stale active card without local credit',
    await page.locator('#popup-deck-card').isHidden() && await page.locator('#practice-progress-text').innerText() === 'No reviews due');
  await other.close();
  await page.setViewportSize({ width: 420, height: 498 });
  await page.evaluate(word => chrome.storage.local.set({ spelt_words: [word] }), {
    ...first, practiceType: 'spelling', nextDate: 0, mastered: false, example: '', exampleTranslation: ''
  });
  await page.locator('#spelling-input').waitFor();
  await page.locator('#spelling-input').fill(first.word);
  await page.keyboard.press('Enter');
  await page.locator('#back-word-display').waitFor();
  await page.keyboard.press('t');
  check('translation shortcut ignores cards without an example', await page.locator('#back-example-container').isHidden() &&
    await page.locator('#practice-more-details').evaluate(details => !details.open));
  await go('today');
  await waitForCount('#today-due-count', 1);
  check('practice and progress remain visible in a short toolbar popup', await fitsPopup('#today-start') && await fitsPopup('#today-progress'));
  check('no uncaught page errors', errors.length === 0);
  check('all layouts fit their viewport', layoutFailures.length === 0);
  try {
    if (axeResults.length) check('all automated accessibility audits passed', axeResults.every(result => !result.violations.length));
  } finally {
    await writeFile(path.join(output, 'report.json'), JSON.stringify({ results, errors, layoutFailures, accessibility: axeResults }, null, 2));
  }
  console.log(`${results.length} checks passed. Screenshots and report: ${output}`);
} finally {
  await context?.close();
  await rm(profile, { recursive: true, force: true });
}
