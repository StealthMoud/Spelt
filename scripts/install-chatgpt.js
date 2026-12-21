import { createHash } from 'node:crypto';
import { cp, mkdir, readFile, realpath, rename, rm, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

const { values, positionals } = parseArgs({
  allowPositionals: true, options: { browser: { type: 'string', default: 'chrome' }, remove: { type: 'boolean' } }
});
const root = await realpath(fileURLToPath(new URL('../', import.meta.url)));
const unpacked = createHash('sha256').update(root).digest('hex').slice(0, 32)
  .replace(/./g, c => String.fromCharCode(97 + parseInt(c, 16)));
const id = positionals[0] || unpacked;
if (positionals.length > 1 || !/^[a-p]{32}$/.test(id)) throw new Error('Expected the Chrome extension ID.');
const [major, minor] = process.versions.node.split('.').map(Number);
if (major < 20 || (major === 20 && minor < 19)) throw new Error('Install Node.js 20.19 or newer.');
const browsers = {
  darwin: { chrome: 'Library/Application Support/Google/Chrome', chromium: 'Library/Application Support/Chromium' },
  linux: { chrome: '.config/google-chrome', chromium: '.config/chromium' }
};
const browser = browsers[process.platform]?.[values.browser];
if (typeof browser !== 'string') throw new Error('Use Chrome or Chromium on macOS or Linux.');
const name = 'org.spelt.chatgpt';
const file = join(homedir(), browser, 'NativeMessagingHosts', name + '.json');
const dir = join(homedir(), '.local', 'share', 'spelt', 'chatgpt', values.browser);
const path = join(dir, 'launch');
const existing = await readFile(file, 'utf8').catch(error => {
  if (error.code !== 'ENOENT') throw error;
});
if (existing && JSON.parse(existing).path !== path) throw new Error('A different Spelt helper is registered. Check ' + file);
if (values.remove) {
  if (existing) await rm(file);
  await rm(dir, { recursive: true, force: true });
  console.log('Removed the helper. Saved accounts remain in ~/.config/spelt. Disconnect Spelt in ChatGPT settings to revoke access.');
} else {
  process.umask(0o077);
  await mkdir(dir, { recursive: true });
  await mkdir(dirname(file), { recursive: true });
  // Install a private snapshot. Chrome never runs scripts from a changing checkout.
  await cp(join(root, 'native/chatgpt'), dir, { recursive: true });
  await cp(join(root, 'node_modules/jose'), join(dir, 'node_modules/jose'), { recursive: true });
  await writeFile(join(dir, 'package.json'), '{"type":"module"}\n');
  const quote = value => "'" + value.replaceAll("'", "'\\''") + "'";
  const launcher = `#!/bin/sh\nexec ${quote(process.execPath)} ${quote(join(dir, 'main.js'))} ${id} "$@"\n`;
  await writeFile(path + '.tmp', launcher, { mode: 0o700 });
  await rename(path + '.tmp', path);
  await writeFile(file + '.tmp', JSON.stringify({
    name, path, type: 'stdio', description: 'Spelt ChatGPT sign-in and vocabulary assistant',
    allowed_origins: [`chrome-extension://${id}/`]
  }, null, 2));
  await rename(file + '.tmp', file);
  console.log(`Registered Spelt's ChatGPT helper for ${id} in ${values.browser}.`);
}
