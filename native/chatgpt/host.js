import { homedir, endianness } from 'node:os';
import { join } from 'node:path';
import { Accounts } from './accounts.js';
import { SpeltError } from './openai.js';

const little = endianness() === 'LE';
export function encode(message) {
  const data = Buffer.from(JSON.stringify(message));
  const size = Buffer.alloc(4);
  if (little) size.writeUInt32LE(data.length);
  else size.writeUInt32BE(data.length);
  return Buffer.concat([size, data]);
}

export async function* readMessages(input) {
  let buffer = Buffer.alloc(0);
  for await (const chunk of input) {
    buffer = Buffer.concat([buffer, chunk]);
    while (buffer.length >= 4) {
      const length = little ? buffer.readUInt32LE() : buffer.readUInt32BE();
      if (!length || length > 1024 * 1024) throw new Error('Invalid message size');
      if (buffer.length < length + 4) break;
      yield JSON.parse(buffer.toString('utf8', 4, length + 4));
      buffer = buffer.subarray(4 + length);
    }
  }
}

export async function runHost(extensionId, origin, fetcher = fetch) {
  if (!/^[a-p]{32}$/.test(extensionId) || origin !== `chrome-extension://${extensionId}/`) throw new Error('Invalid caller');
  const output = message => process.stdout.write(encode(message));
  let accounts, installation, login;
  const handle = async request => {
    const { id, action, account } = request;
    if (!/^[0-9a-f-]{36}$/.test(request.installation) || (installation && request.installation !== installation)) {
      throw new SpeltError('Reopen Spelt and try again.');
    }
    installation = request.installation;
    accounts ||= new Accounts(join(homedir(), '.config', 'spelt', extensionId, installation), fetcher);
    let value;
    if (action === 'signIn') {
      if (login) throw new SpeltError('Sign-in is already in progress.');
      login = new AbortController();
      try {
        await accounts.signIn(account, url => output({ id, url }), login.signal);
      } finally {
        login = null;
      }
    } else if (action === 'cancel') {
      login?.abort();
    } else if (action === 'signOut') {
      login?.abort();
      value = await accounts.signOut(account);
    } else if (action === 'resume') {
      await accounts.resume(account);
    } else if (action === 'answer') {
      value = await accounts.answer(request, delta => output({ id, delta }));
    } else if (action !== 'status') throw new SpeltError('Unsupported request.');
    output({ id, value, status: await accounts.status() });
  };
  try {
    for await (const request of readMessages(process.stdin)) {
      handle(request).catch(async error => {
        output({
          id: request.id, status: await accounts?.status().catch(() => undefined),
          error: error instanceof SpeltError ? error.message : 'The ChatGPT helper could not complete this request. Try again.'
        });
      });
    }
  } finally {
    login?.abort();
    accounts?.stop();
  }
}
