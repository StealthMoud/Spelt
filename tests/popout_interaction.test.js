import test from 'node:test';
import assert from 'node:assert/strict';
import { initMoveable } from '../popup/js/popup/moveable.js';
import { initResizer } from '../popup/js/popup/resizer.js';

function target(extra = {}) {
  const listeners = new Map(), classes = new Set();
  return {
    classList: { add: name => classes.add(name), remove: name => classes.delete(name), contains: name => classes.has(name) },
    ...extra,
    addEventListener(name, handler) {
      if (!listeners.has(name)) listeners.set(name, new Set());
      listeners.get(name).add(handler);
    },
    async emit(name, event = {}) {
      await Promise.all([...(listeners.get(name) || [])].map(handler => handler(event)));
    }
  };
}

function fixture({ hash = '#popout', type = 'normal', focused = true } = {}) {
  const creates = [], updates = [], saved = [], boundsListeners = new Set();
  const button = target(), error = target({ hidden: true }), header = target({ style: {} });
  const handles = [target()];
  const current = { id: 7, type, state: 'normal', focused, left: 100, top: 100, width: 580, height: 800 };
  let closed = 0;
  globalThis.screen = { availWidth: 1440, availHeight: 900 };
  globalThis.window = target({
    location: { hash, search: '', protocol: 'chrome-extension:' },
    close() { closed++; },
    focus() { throw new Error('The app must not force native activation'); }
  });
  globalThis.document = target({
    documentElement: target(), body: target(),
    getElementById: id => id === 'popup-popout-btn' ? button : id === 'popup-window-error' ? error : null,
    querySelector: () => header, querySelectorAll: () => handles
  });
  globalThis.chrome = {
    runtime: { getURL: path => 'chrome-extension://spelt/' + path },
    tabs: { getCurrent: async () => ({ id: 42, windowId: current.id }) },
    windows: {
      getCurrent: async () => current,
      create: async options => { creates.push(options); return { id: 8, type: 'normal' }; },
      update: (id, options) => updates.push({ id, ...options }),
      onBoundsChanged: {
        addListener: fn => boundsListeners.add(fn),
        removeListener: fn => boundsListeners.delete(fn)
      }
    },
    storage: { local: { get: (_key, callback) => callback({}), set: data => saved.push(data), remove() {} } }
  };
  return { button, error, header, handles, creates, updates, saved, current,
    get closed() { return closed; },
    bounds(win) { for (const fn of boundsListeners) fn(win); }
  };
}

test('Pop out opens a separate normal Chrome window and closes its source only after success', async () => {
  const app = fixture({ hash: '' });
  await initMoveable();
  assert.equal(app.button.classList.contains('hidden'), false);
  await app.button.emit('click');
  assert.equal(app.creates.length, 1);
  assert.equal(app.creates[0].type, 'normal');
  assert.equal(app.creates[0].url, 'chrome-extension://spelt/dist/popup.html#popout');
  assert.equal(app.creates[0].focused, true);
  assert.equal(app.creates[0].width, 580);
  assert.equal(app.closed, 1);
});

test('repeated clicks cannot open duplicate windows while creation is pending', async () => {
  const app = fixture({ hash: '' });
  let complete, calls = 0;
  chrome.windows.create = () => { calls++; return new Promise(resolve => { complete = resolve; }); };
  await initMoveable();
  const opening = app.button.emit('click');
  await new Promise(resolve => setImmediate(resolve));
  await app.button.emit('click');
  assert.equal(calls, 1);
  assert.equal(app.closed, 0);
  complete({ id: 8 });
  await opening;
  assert.equal(app.closed, 1);
});

test('a failed launch keeps the original page open and allows a retry', async () => {
  const app = fixture({ hash: '' });
  const create = chrome.windows.create;
  chrome.windows.create = async () => { throw new Error('Cannot create'); };
  await initMoveable();
  await app.button.emit('click');
  assert.equal(app.closed, 0);
  assert.equal(app.button.disabled, false);
  assert.equal(app.error.hidden, false);
  chrome.windows.create = create;
  await app.button.emit('click');
  assert.equal(app.closed, 1);
  assert.equal(app.error.hidden, true);
});

test('an older popup moves the same tab without reloading it or opening a blank copy', async () => {
  const app = fixture({ type: 'popup' });
  await initMoveable();
  assert.equal(app.creates.length, 1);
  assert.equal(app.creates[0].type, 'normal');
  assert.equal(app.creates[0].tabId, 42);
  assert.equal('url' in app.creates[0], false);
  assert.equal(app.closed, 0);
  assert.equal(app.button.classList.contains('hidden'), true);
});

test('migration respects switching away while its window lookup is pending', async () => {
  const app = fixture({ type: 'popup' });
  chrome.tabs.getCurrent = async () => { app.current.focused = false; return { id: 42 }; };
  await initMoveable();
  assert.equal(app.creates[0].focused, false);
});

test('failed migration leaves the original tab available and retries without duplicating it', async () => {
  const app = fixture({ type: 'popup' });
  const create = chrome.windows.create;
  chrome.windows.create = async () => { throw new Error('Tab is being dragged'); };
  await initMoveable();
  assert.equal(app.closed, 0);
  assert.equal(app.error.hidden, false);
  assert.equal(app.button.classList.contains('hidden'), false);
  chrome.windows.create = create;
  await app.button.emit('click');
  assert.equal(app.creates[0].tabId, 42);
  assert.equal(app.closed, 0);
});

test('normal standalone windows leave native activation and resizing untouched', async () => {
  const app = fixture();
  initResizer();
  await initMoveable();
  await window.emit('resize');
  await window.emit('blur');
  await window.emit('focus');
  await app.header.emit('pointerdown');
  await document.emit('pointermove');
  await document.emit('pointerdown');
  app.bounds({ ...app.current, width: 1000, state: 'maximized' });
  app.bounds({ ...app.current, width: 1400, state: 'fullscreen' });
  assert.equal(app.creates.length, 0);
  assert.equal(app.updates.length, 0);
  assert.equal(app.saved.length, 0);
  assert.equal(document.documentElement.classList.contains('standalone'), true);
  assert.equal(app.handles[0].classList.contains('hidden'), true);
  assert.equal(app.button.classList.contains('hidden'), true);
});

test('only the own native window position is remembered and page exit removes the observer', async () => {
  const app = fixture();
  await initMoveable();
  app.bounds({ ...app.current, id: 9, left: 400 });
  assert.equal(app.saved.length, 0);
  app.bounds({ ...app.current, left: 250, top: 150 });
  assert.deepEqual(app.saved, [{ spelt_popout_position: { left: 250, top: 150 } }]);
  assert.equal(app.updates.length, 0);
  await window.emit('pagehide');
  app.bounds({ ...app.current, left: 300 });
  assert.equal(app.saved.length, 1);
});
