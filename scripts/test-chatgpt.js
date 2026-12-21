import { chromium } from 'playwright';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { callback, issuer } from './fixtures/openai.js';

const home = await mkdtemp(join(tmpdir(), 'spelt-chatgpt-'));
const root = join(home, 'extension');
const profile = join(home, 'profile');
const output = 'artifacts/chatgpt-qa';
const env = { ...process.env, HOME: home };
let context;
const check = (name, value) => { assert.ok(value, name); console.log('PASS ' + name); };
try {
  await mkdir(output, { recursive: true });
  await mkdir(root);
  // Use the shipping permissions. A worker started without nativeMessaging can
  // lack connectNative even after an optional permission request succeeds.
  for (const item of ['manifest.json', 'dist', 'popup', 'assets', 'icons', 'shared', 'background', 'background.js', 'src']) {
    await cp(item, join(root, item), { recursive: true });
  }

  context = await chromium.launchPersistentContext(profile, {
    channel: 'chromium', headless: true, env, viewport: { width: 420, height: 600 },
    ...(process.env.SPELT_CHROMIUM_PATH ? { executablePath: process.env.SPELT_CHROMIUM_PATH } : {}),
    args: ['--disable-extensions-except=' + root, '--load-extension=' + root]
  });
  context.setDefaultTimeout(10000);
  const worker = context.serviceWorkers()[0] || await context.waitForEvent('serviceworker');
  check('native messaging is available at worker startup', await worker.evaluate(() => typeof chrome.runtime.connectNative === 'function'));
  const base = new URL('dist/popup.html#settings', worker.url());
  const id = base.host;
  const install = (...args) => execFileSync(process.execPath, ['scripts/install-chatgpt.js', id, ...args], { env });
  install();
  const installed = join(home, process.platform === 'darwin' ? 'Library/Application Support/Google/Chrome' : '.config/google-chrome', 'NativeMessagingHosts');
  const helper = join(home, '.local/share/spelt/chatgpt/chrome');
  const registration = JSON.parse(await readFile(join(installed, 'org.spelt.chatgpt.json'), 'utf8'));
  assert.deepEqual(registration.allowed_origins, ['chrome-extension://' + id + '/']);
  // Only the installed test snapshot gets a synthetic signed identity and responses.
  await cp('scripts/fixtures/openai.js', join(helper, 'fixture.js'));
  await writeFile(join(helper, 'main.js'), `import { runHost } from './host.js';
    import { mockOpenAI } from './fixture.js';
    await runHost(process.argv[2], process.argv[3], mockOpenAI().fetcher);`);
  const errors = [];
  context.on('weberror', err => errors.push([err.page()?.url().split('?')[0], err.error().stack]));
  await context.route(issuer + '/**', route => {
    if (route.request().resourceType() !== 'document') return route.abort();
    return route.fulfill({ contentType: 'text/html', body: '<!DOCTYPE html><title>Test authorization</title>' });
  });
  await context.addInitScript(() => {
    window.externalRequests = [];
    const original = window.fetch;
    window.fetch = async (input, init) => {
      if (!String(input).startsWith('https://')) return original(input, init);
      window.externalRequests.push(String(input));
      if (String(input).includes('generativelanguage.googleapis.com')) {
        return Response.json({ candidates: [{ content: { parts: [{ text: 'Gemini response' }] } }] });
      }
      return new Response('{}', { status: 404 });
    };
  });

  let page = await context.newPage();
  const choose = async provider => {
    await page.locator('input[value="' + provider + '"]').check();
    await page.waitForFunction(async p => (await chrome.storage.local.get('spelt_ai_provider')).spelt_ai_provider === p, provider);
  };
  const capture = async name => {
    await page.evaluate(() => document.getElementById('ai-settings-heading').scrollIntoView());
    await page.mouse.move(0, 0);
    await page.screenshot({ animations: 'disabled', path: join(output, name + '.png') });
    if (process.env.SPELT_AXE_PATH) {
      await page.evaluate(await readFile(process.env.SPELT_AXE_PATH, 'utf8'));
      const violations = await page.evaluate(async () => (await window.axe.run(document, {
        runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21aa'] }
      })).violations.map(item => [item.id, item.nodes.map(node => node.target)]));
      assert.deepEqual(violations, []);
    }
  };
  await worker.evaluate(() => chrome.storage.local.set({
    spelt_gemini_keys: ['AAAAkey-test-1111'], spelt_gemini_models_list: ['models/gemini-2.5-flash'],
    spelt_allow_background_ai: true, spelt_gemini_discovery_epoch: 2
  }));
  await page.goto(base.href);
  await page.locator('#gemini-options').waitFor();
  check('existing Gemini users keep their provider', await page.locator('input[value="gemini"]').isChecked());
  await choose('chatgpt');
  await page.locator('#chatgpt-connect:enabled').waitFor();
  await capture('sign-in');
  await worker.evaluate(() => {
    globalThis.savedNative = chrome.runtime.connectNative;
    chrome.runtime.connectNative = undefined;
  });
  await page.locator('#chatgpt-connect').click();
  await page.locator('#chatgpt-status').filter({ hasText: 'chrome://extensions' }).waitFor();
  check('a stale worker gives recovery instructions', !(await page.locator('#chatgpt-status').innerText()).includes('connectNative'));
  await worker.evaluate(() => {
    chrome.runtime.connectNative = globalThis.savedNative;
    delete globalThis.savedNative;
  });
  await page.locator('#chatgpt-connect').click();
  await page.locator('#chatgpt-status').filter({ hasText: 'could not reach' }).waitFor();
  check('a missing helper shows setup for this extension', await page.locator('#chatgpt-install').isVisible() &&
    (await page.locator('#chatgpt-install').innerText()).includes(id));
  for (const browser of [profile, join(home, 'Library/Application Support/Google/ChromeForTesting'), join(home, '.config/google-chrome-for-testing')]) {
    await cp(installed, join(browser, 'NativeMessagingHosts'), { recursive: true });
  }
  const openLogin = async () => {
    const [tab] = await Promise.all([context.waitForEvent('page'), page.locator('#chatgpt-connect').click()]);
    await tab.waitForURL(issuer + '/api/accounts/authorize**');
    return tab;
  };
  const auth = await openLogin();
  await page.close();
  await auth.goto(callback(auth.url()).href);
  check('sign-in survives closing the original popup', (await auth.locator('h1').innerText()).includes('connected'));
  await auth.close();
  page = await context.newPage();
  await page.goto(base.href);
  await page.locator('#chatgpt-welcome[open]').waitFor();
  await page.locator('#chatgpt-welcome button').click();
  check('background permission is separate from Gemini', !await page.locator('#setting-allow-background-ai').isChecked());
  const stored = await page.evaluate(async () => [await chrome.storage.local.get(), await chrome.storage.session.get()]);
  check('no tokens or verification secrets in extension storage', !/fixture-access|fixture-refresh|id_token|code_verifier|accessToken|refreshToken/.test(JSON.stringify(stored)));
  await capture('connected');
  await page.setViewportSize({ width: 320, height: 600 });
  check('account fits a narrow popup', await page.evaluate(() => document.querySelector('.popup-main').scrollWidth <= innerWidth));
  await page.setViewportSize({ width: 420, height: 600 });

  const text = await page.evaluate(async () => {
    const { askAI, askAITextStream } = await import('../shared/ai/provider.js');
    const chunks = [];
    const entry = await askAI('explain');
    const answer = await askAITextStream('hint', {}, s => chunks.push(s));
    return { entry, chunks, answer };
  });
  check('structured answers return a dictionary entry', text.entry.definition.includes('desire'));
  check('streaming returns accumulated text', text.chunks.length === 2 && text.chunks.at(-1) === text.answer);
  await page.locator('#today-tab-button').click();
  await page.locator('[data-collection="double-letters"]').click();
  await page.locator('#collection-status').filter({ hasText: '5 words added' }).waitFor();
  await page.locator('#today-start').click();
  await page.locator('#ai-hint-btn').click();
  await page.locator('#sheet-content').filter({ hasText: 'Remember two' }).waitFor();
  check('a practice hint comes through the real service worker and native port', true);
  await page.reload();
  await page.locator('#settings-tab-button').click();
  await page.locator('#chatgpt-disconnect').waitFor();
  check('welcome appears only once', !await page.locator('#chatgpt-welcome').isVisible());
  const enrich = () => page.evaluate(async () => {
    const { getWords } = await import('../shared/storage.js');
    const [word] = await getWords();
    return chrome.runtime.sendMessage({ action: 'startAiJob',
      payload: { kind: 'enrich-selected', wordIds: [word.id], targetLang: 'fa' } });
  });
  const denied = await enrich();
  check('Gemini consent cannot start a background ChatGPT job', !denied.success && denied.error.includes('Enable background'));
  await page.locator('#setting-allow-background-ai').check();
  await page.waitForFunction(async () => !!(await chrome.storage.local.get('spelt_chatgpt_background_ai')).spelt_chatgpt_background_ai);
  check('explicit consent enables a background ChatGPT job', (await enrich()).success);
  await page.waitForFunction(async () => {
    const { spelt_ai_job: job } = await chrome.storage.local.get('spelt_ai_job');
    return job?.status === 'completed' && job.succeeded === 1;
  });
  check('the background worker updates one word', true);
  const limited = await page.evaluate(async () => {
    const { askAIText } = await import('../shared/ai/provider.js');
    return askAIText('limit').catch(error => error.message);
  });
  check('plan limits pause AI and never trigger Gemini fallback', limited.includes('paused') &&
    await page.evaluate(() => !window.externalRequests.some(url => url.includes('generativelanguage'))));
  await page.locator('#chatgpt-resume').click();
  await page.locator('#chatgpt-resume').waitFor({ state: 'hidden' });
  await choose('gemini');
  const reply = await page.evaluate(async () => (await import('../shared/ai/provider.js')).askAIText('hint'));
  check('switching back restores the original Gemini key and consent', reply === 'Gemini response' &&
    await page.locator('#setting-allow-background-ai').isChecked());
  await choose('off');
  check('Off blocks AI calls', await page.evaluate(async () => {
    const { askAIText, isAiConfigured } = await import('../shared/ai/provider.js');
    return !await isAiConfigured() && await askAIText('disabled').then(() => false, () => true);
  }));
  await choose('chatgpt');
  await page.locator('#chatgpt-disconnect').click();
  await page.locator('#chatgpt-connect:enabled').waitFor();
  check('sign-out removes plan access', await page.evaluate(async () =>
    !await (await import('../shared/ai/provider.js')).isAiConfigured()));
  check('sign-out clears ChatGPT background consent', await page.evaluate(async () =>
    (await chrome.storage.local.get('spelt_chatgpt_background_ai')).spelt_chatgpt_background_ai === null));
  const again = await openLogin();
  check('reauthorization reuses the saved registration', new URL(again.url()).searchParams.get('client_id') === 'oaiapp_fixture');
  await again.goto(callback(again.url(), { scopes: 'openid email' }).href);
  await page.locator('#chatgpt-status').filter({ hasText: 'authorize plan usage' }).waitFor();
  check('identity-only consent has no AI access', await page.evaluate(async () =>
    !await (await import('../shared/ai/provider.js')).isAiConfigured()));
  assert.deepEqual(errors, []);
  check('no uncaught extension errors', true);
  install('--remove');
} finally {
  await context?.close();
  await rm(home, { recursive: true, force: true });
}
