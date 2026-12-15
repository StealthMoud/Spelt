import test from 'node:test';
import assert from 'node:assert/strict';

let stored = {}, writes = 0, failWrite = false;
globalThis.chrome = {
  runtime: {},
  storage: { local: {
    get(key, callback) { callback(structuredClone({ [key]: stored[key] })); },
    set(update, callback) {
      writes++;
      if (failWrite) chrome.runtime.lastError = { message: 'Storage is full' };
      else stored = { ...stored, ...structuredClone(update) };
      callback();
      delete chrome.runtime.lastError;
    }
  } }
};
const { saveIeltsMistakes, getIeltsMistakes } = await import('../src/data/ielts.js');
const inputs = [{ written: 'car', answer: 'cars' }, { written: 'part time', answer: 'part-time' }];

test('a batch uses one write and invalid or duplicate rows save nothing', async () => {
  await assert.rejects(saveIeltsMistakes([inputs[0], { written: 'empty', answer: '' }]), /Mistake 2/);
  assert.equal(writes, 0);
  assert.deepEqual(await getIeltsMistakes(), []);
  await saveIeltsMistakes(inputs);
  assert.equal(writes, 1);
  assert.equal((await getIeltsMistakes()).length, 2);
  await assert.rejects(saveIeltsMistakes([{ written: 'bus', answer: 'buses' }, inputs[0]]), /already saved/);
  assert.equal(writes, 1, 'an earlier valid row is not saved before a later duplicate fails');
  assert.equal((await getIeltsMistakes()).length, 2);
});

test('failed batch writes reject and can be retried without phantom or duplicate entries', async () => {
  stored = {};
  writes = 0;
  failWrite = true;
  await assert.rejects(saveIeltsMistakes(inputs), /Storage is full/);
  assert.deepEqual(await getIeltsMistakes(), []);
  failWrite = false;
  await saveIeltsMistakes(inputs);
  assert.equal((await getIeltsMistakes()).length, 2);
  assert.equal(writes, 2);
});

test('concurrent batches preserve both sets of rows and recheck duplicates under the lock', async () => {
  stored = {};
  writes = 0;
  const outcomes = await Promise.allSettled([
    saveIeltsMistakes(inputs),
    saveIeltsMistakes([{ written: 'bus', answer: 'buses' }]),
    saveIeltsMistakes(inputs)
  ]);
  assert.deepEqual(outcomes.map(result => result.status), ['fulfilled', 'fulfilled', 'rejected']);
  assert.equal((await getIeltsMistakes()).length, 3);
  assert.equal(writes, 2);
});
