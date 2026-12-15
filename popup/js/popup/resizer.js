export function initResizer() {
  const handles = document.querySelectorAll('.resizer');

  // Retire dimensions saved by the old in-page resize handles.
  chrome.storage?.local.remove(['spelt_popup_width', 'spelt_popup_height']);

  const route = window.location.hash.slice(1).split('/')[0];
  const isStatsPage = route === 'stats';
  const isStandalone = route === 'popout' || new URLSearchParams(window.location.search).has('standalone');
  // The same URL can also be opened in a full tab. Only the toolbar popup
  // needs an explicit size, otherwise the navigation can overlap the header.
  if (!isStandalone && !isStatsPage && chrome.extension?.getViews?.({ type: 'popup' }).includes(window)) {
    document.documentElement.classList.add('extension-popup');
  }

  if (isStatsPage) {
    document.documentElement.classList.add('stats-page');
    document.body.classList.add('stats-page');
  }

  if (isStandalone) {
    document.documentElement.classList.add('standalone');
    document.body.classList.add('standalone');
  }
  // Initial bounds are supplied once when opening the window. Native resizing,
  // activation, and fullscreen are owned by Chrome, without corrective updates.
  handles.forEach(h => h.classList.add('hidden'));
}
