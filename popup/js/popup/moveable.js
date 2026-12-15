import { getLaunchBounds, savePosition } from './popout_bounds.js';

export async function initMoveable() {
  const popoutBtn = document.getElementById('popup-popout-btn');
  if (!popoutBtn || !chrome.windows?.getCurrent) return;

  let current;
  try { current = await chrome.windows.getCurrent(); } catch { return; }
  if (!Number.isInteger(current?.id)) return;

  const route = window.location.hash.slice(1).split('/')[0];
  const standalone = route === 'popout' || new URLSearchParams(window.location.search).has('standalone');
  const errorMessage = document.getElementById('popup-window-error');
  let opening = false;

  const openWindow = async () => {
    if (opening) return;
    opening = true;
    popoutBtn.disabled = true;
    if (errorMessage) errorMessage.hidden = true;
    try {
      const bounds = await getLaunchBounds();
      let source = { url: chrome.runtime.getURL('dist/popup.html#popout') };
      let focused = true;
      if (standalone) {
        // Move the existing tab out of an older popup window. Do not reload or
        // clone the page: unsaved mistake rows and the active review stay intact.
        const tab = await chrome.tabs.getCurrent();
        if (!Number.isInteger(tab?.id)) throw new Error('Spelt tab is unavailable');
        source = { tabId: tab.id };
        focused = (await chrome.windows.getCurrent()).focused;
      }
      const created = await chrome.windows.create({
        ...source, type: 'normal', focused, ...bounds
      });
      if (!Number.isInteger(created?.id)) throw new Error('Window was not created');
      if (standalone) {
        rememberWindowPosition(created.id);
        popoutBtn.classList.add('hidden');
      } else {
        window.close();
      }
    } catch {
      popoutBtn.classList.remove('hidden');
      if (errorMessage) {
        errorMessage.textContent = 'Could not open the separate window. Your work is still here. Try Pop out again.';
        errorMessage.hidden = false;
      }
    } finally {
      opening = false;
      popoutBtn.disabled = false;
    }
  };

  if (standalone && current.type === 'normal') {
    popoutBtn.classList.add('hidden');
    rememberWindowPosition(current.id);
    return;
  }
  popoutBtn.classList.remove('hidden');
  popoutBtn.addEventListener('click', openWindow);
  if (standalone && current.type === 'popup') await openWindow();
}

function rememberWindowPosition(windowId) {
  // Observe the native title bar; never resize, reposition, or refocus a window
  // in response to focus, pointer, resize, or bounds events.
  const remember = win => {
    if (win.id === windowId && win.state === 'normal') savePosition(win.left, win.top);
  };
  chrome.windows.onBoundsChanged?.addListener(remember);
  window.addEventListener('pagehide', () => {
    chrome.windows.onBoundsChanged?.removeListener(remember);
  }, { once: true });
}
