import { chromium } from 'playwright';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const output = path.join(root, 'artifacts/popout-focus-qa');
const profile = await mkdtemp(path.join(os.tmpdir(), 'spelt-popout-focus-'));
const results = [], errors = [];
// Use visible windows to exercise Chrome's window API. Playwright still injects
// content clicks through DevTools, so this does not verify OS mouse hit testing.
const server = createServer((_request, response) => {
  response.writeHead(200, { 'content-type': 'text/html' });
  response.end('<!doctype html><html lang="en"><title>Spelt focus test — browser page</title><label>Browser notes <input id="browser-notes"></label></html>');
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
let context;
const check = (name, condition) => { assert.ok(condition, name); results.push(name); console.log(`PASS ${name}`); };
try {
  context = await chromium.launchPersistentContext(profile, {
    channel: 'chromium', headless: false, viewport: null,
    ...(process.env.SPELT_CHROMIUM_PATH ? { executablePath: process.env.SPELT_CHROMIUM_PATH } : {}),
    args: [`--disable-extensions-except=${root}`, `--load-extension=${root}`]
  });
  await context.addInitScript(() => {
    if (!globalThis.chrome?.windows) return;
    window.focusTrace = [];
    const focus = window.focus.bind(window);
    window.focus = () => { window.focusTrace.push({ action: 'window.focus', at: performance.now() }); focus(); };
    const update = chrome.windows.update.bind(chrome.windows);
    chrome.windows.update = (...args) => { window.focusTrace.push({ action: 'windows.update', args: args.slice(0, 2), at: performance.now() }); return update(...args); };
    chrome.windows.onFocusChanged.addListener(id => window.focusTrace.push({ action: 'focusChanged', id, at: performance.now() }));
    document.addEventListener('pointerdown', () => window.focusTrace.push({ action: 'pointerdown', at: performance.now() }), true);
    if (new URLSearchParams(location.search).has('qaMigration')) {
      const create = chrome.windows.create.bind(chrome.windows);
      const ready = new Promise(resolve => { window.releaseMigration = resolve; });
      chrome.windows.create = async options => {
        if (options.tabId !== undefined) await ready;
        return create(options);
      };
    }
  });
  const worker = context.serviceWorkers()[0] || await context.waitForEvent('serviceworker');
  const origin = worker.url().replace(/\/background\.js$/, '');
  const browser = context.pages()[0] || await context.newPage();
  await browser.goto(`http://127.0.0.1:${server.address().port}`);
  const browserWindow = await worker.evaluate(async () => (await chrome.windows.getAll({ windowTypes: ['normal'] }))[0]);
  const launcher = await context.newPage();
  await launcher.goto(`${origin}/dist/popup.html`);
  const [popup] = await Promise.all([
    context.waitForEvent('page'),
    launcher.locator('#popup-popout-btn').click({ timeout: 15000 })
  ]);
  popup.setDefaultTimeout(15000);
  popup.on('pageerror', error => errors.push(error.message));
  await popup.waitForURL(`${origin}/dist/popup.html#popout`);
  await popup.waitForFunction(() => document.getElementById('popup-popout-btn').classList.contains('hidden') && document.documentElement.classList.contains('standalone'));
  check('Pop out opens Spelt in its own normal Chrome window', await popup.evaluate(async () => (await chrome.windows.getCurrent()).type === 'normal'));
  await popup.locator('#ielts-tab-button').click();
  await popup.locator('#ielts-written').fill('student');
  await popup.locator('#ielts-add-row').click();
  await popup.locator('#ielts-written-2').fill('part time');

  const activateBrowser = async () => {
    await worker.evaluate(id => chrome.windows.update(id, { focused: true }), browserWindow.id);
    await popup.waitForFunction(async () => !(await chrome.windows.getCurrent()).focused);
  };
  const geometry = () => popup.evaluate(async () => {
    const { left, top, width, height } = await chrome.windows.getCurrent();
    return { left, top, width, height };
  });

  for (let index = 0; index < 6; index++) {
    await activateBrowser();
    await browser.locator('#browser-notes').click();
    await browser.keyboard.type(`browser ${index} `);
    const before = await geometry();
    // A DevTools content click checks controls and drafts after switching.
    // It cannot reproduce failures in OS-level delivery of that click.
    const field = index % 2 ? '#ielts-correct-2' : '#ielts-correct';
    await popup.locator(field).click();
    await popup.waitForFunction(async () => (await chrome.windows.getCurrent()).focused);
    await popup.keyboard.press(process.platform === 'darwin' ? 'Meta+A' : 'Control+A');
    await popup.keyboard.type(index % 2 ? 'part-time' : 'students');
    check(`return ${index + 1}: a single field click accepts typing`, await popup.locator(field).inputValue() === (index % 2 ? 'part-time' : 'students'));
    check(`return ${index + 1}: activation does not move or resize the popout`, JSON.stringify(await geometry()) === JSON.stringify(before));
  }
  check('switching windows preserves both unsaved mistake rows', await popup.locator('#ielts-written').inputValue() === 'student' && await popup.locator('#ielts-written-2').inputValue() === 'part time');

  await popup.locator('#ielts-extra-fields summary').click();
  await activateBrowser();
  await popup.locator('#ielts-note').click();
  await popup.keyboard.type('Remember the final s.');
  check('returning to a text area accepts typing on the first click', await popup.locator('#ielts-note').inputValue() === 'Remember the final s.');
  await activateBrowser();
  await popup.locator('#ielts-category').click();
  check('returning to a dropdown focuses the clicked control', await popup.locator('#ielts-category').evaluate(element => document.activeElement === element));
  await popup.keyboard.press('Escape');

  await activateBrowser();
  await popup.mouse.move(250, 300);
  check('moving over an unfocused popout does not activate it', await popup.evaluate(async () => !(await chrome.windows.getCurrent()).focused));
  await popup.locator('#ielts-tab-button').click();
  await popup.waitForFunction(async () => (await chrome.windows.getCurrent()).focused);
  check('tab buttons also recover native activation', await popup.locator('#ielts-tab-button').getAttribute('aria-selected') === 'true');

  // The in-page header must no longer capture pointers or move native windows.
  const header = await popup.locator('.popup-header').boundingBox();
  await popup.mouse.move(header.x + 270, header.y + 14);
  await popup.mouse.down();
  await activateBrowser();
  const beforeLostRelease = await geometry();
  await popup.mouse.move(header.x + 310, header.y + 35);
  await popup.mouse.up();
  check('pressing the page header and switching windows does not move the window', JSON.stringify(await geometry()) === JSON.stringify(beforeLostRelease));
  await popup.locator('#ielts-written').click();
  await popup.keyboard.press('End');
  await popup.keyboard.type('s');
  check('fields work after an interrupted drag without moving the window', await popup.locator('#ielts-written').inputValue() === 'students');

  await popup.locator('#sandbox-tab-button').click();
  await activateBrowser();
  await popup.locator('#word-input').click();
  await popup.keyboard.type('focus');
  check('focus recovery also works outside the IELTS section', await popup.locator('#word-input').inputValue() === 'focus');
  const focusTrace = await popup.evaluate(() => window.focusTrace);
  check('the test exercised native window focus notifications', focusTrace.some(event => event.action === 'focusChanged'));
  check('the app never forces focus or writes window bounds during interaction', !focusTrace.some(event => event.action === 'window.focus' || event.action === 'windows.update'));

  const windowId = await popup.evaluate(async () => (await chrome.windows.getCurrent()).id);
  await worker.evaluate(id => chrome.windows.update(id, { width: 900, height: 700 }), windowId);
  await popup.waitForFunction(() => innerWidth > 850);
  await popup.waitForTimeout(250);
  check('native resizing is preserved instead of snapping back', (await geometry()).width === 900);

  const legacyPromise = context.waitForEvent('page');
  const legacyWindow = await worker.evaluate(async url => chrome.windows.create({ url, type: 'popup', focused: true, width: 580, height: 800 }), `${origin}/dist/popup.html?qaMigration=1#popout`);
  const legacy = await legacyPromise;
  legacy.on('pageerror', error => errors.push(error.message));
  await legacy.locator('#ielts-tab-button').click();
  await legacy.locator('#ielts-written').fill('library');
  await legacy.locator('#ielts-correct').fill('libraries');
  await legacy.locator('#ielts-add-row').click();
  await legacy.locator('#ielts-written-2').fill('part time');
  const previousTab = await legacy.evaluate(async () => (await chrome.tabs.getCurrent()).id);
  await legacy.evaluate(() => { window.migrationMarker = 'same page'; window.releaseMigration(); });
  await legacy.waitForFunction(async () => (await chrome.windows.getCurrent()).type === 'normal');
  check('older popup migrates the same tab and live page', await legacy.evaluate(async id => (await chrome.tabs.getCurrent()).id === id && window.migrationMarker === 'same page', previousTab));
  check('migration preserves both unsaved mistake rows', await legacy.locator('#ielts-written').inputValue() === 'library' && await legacy.locator('#ielts-written-2').inputValue() === 'part time');
  check('migration removes the empty legacy popup', await worker.evaluate(async id => !(await chrome.windows.getAll()).some(win => win.id === id), legacyWindow.id));
  check('no uncaught page errors', errors.length === 0);
  await mkdir(output, { recursive: true });
  await writeFile(path.join(output, 'report.json'), JSON.stringify({ nativeWindows: true, inputMethod: 'DevTools (does not verify OS hit testing)', browserVersion: context.browser().version(), results, errors, focusTrace }, null, 2));
  console.log(`${results.length} checks passed with visible Chrome windows and DevTools input.`);
} finally {
  await context?.close();
  await new Promise(resolve => server.close(resolve));
  await rm(profile, { recursive: true, force: true });
}
