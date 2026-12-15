import { playWordAudio } from '../../../shared/storage.js';

export function registerAudioListeners() {
  const playUK = (e) => {
    e.preventDefault(); e.stopPropagation();
    const word = document.getElementById('form-word')?.value.trim();
    if (word) playWordAudio(word, 'uk').catch(err => console.error(err));
  };
  const playUS = (e) => {
    e.preventDefault(); e.stopPropagation();
    const word = document.getElementById('form-word')?.value.trim();
    if (word) playWordAudio(word, 'us').catch(err => console.error(err));
  };

  document.getElementById('form-play-uk')?.addEventListener('click', playUK);
  document.getElementById('form-play-us')?.addEventListener('click', playUS);

  const modal = document.getElementById('word-form-modal');
  // Escape can close a native dialog directly, including while typing.
  modal.addEventListener('close', () => {
    if (!modal.open) modal.classList.add('hidden');
  });
  modal.addEventListener('keydown', event => {
    if (event.key !== ' ' || event.defaultPrevented || event.isComposing || event.repeat) return;
    if (event.target.closest('button, a, input, textarea, select, summary, [contenteditable]')) return;
    playUS(event);
  });
}
