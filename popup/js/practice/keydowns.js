import { getFallbackExample, playTextAudio, playWordAudio } from '../../../shared/storage.js';
import { getDueCards, getPracticeMode } from './state.js';
import { submitRating } from './rate.js';
import { revealRecall } from './actions.js';

export function registerKeydowns() {
  document.getElementById('practice-play-example-btn')?.addEventListener('click', () => {
    const card = getDueCards()[0];
    const rawExample = card?.example || getFallbackExample(card?.word || '', card?.partOfSpeech || '');
    if (rawExample) playTextAudio(rawExample, 'us');
  });

  document.getElementById('back-play-example-btn')?.addEventListener('click', () => {
    const card = getDueCards()[0];
    const rawExample = card?.example || getFallbackExample(card?.word || '', card?.partOfSpeech || '');
    if (rawExample) playTextAudio(rawExample, 'us');
  });

  document.getElementById('practice-play-definition-btn')?.addEventListener('click', () => {
    const card = getDueCards()[0];
    if (card?.definition) playTextAudio(card.definition, 'us');
  });

  document.getElementById('back-play-definition-btn')?.addEventListener('click', () => {
    const card = getDueCards()[0];
    if (card?.definition) playTextAudio(card.definition, 'us');
  });

  window.addEventListener('keydown', async (e) => {
    if (e.defaultPrevented || e.isComposing || e.ctrlKey || e.metaKey || e.altKey) return;
    const practiceTab = document.getElementById('practice-tab');
    if (!practiceTab || !practiceTab.classList.contains('active')) return;
    if (document.querySelector('dialog[open]')) return;

    const cardEl = document.getElementById('popup-deck-card');
    if (!cardEl || getDueCards().length === 0) return;

    const active = document.activeElement;
    if ((e.key === ' ' || e.key === 'Enter') && active?.closest('button, a, summary, select')) return;
    const isTyping = active && (active.tagName === 'TEXTAREA' || (active.tagName === 'INPUT' && ['text', 'search'].includes(active.type)));
    if (isTyping && active.id !== 'spelling-input') return;
    if (e.repeat && (e.key === 'Enter' || (!isTyping && [' ', '1', '2', '3', '4', '5'].includes(e.key)))) {
      e.preventDefault();
      return;
    }

    if ((e.key === 't' || e.key === 'T') && !isTyping) {
      e.preventDefault(); e.stopPropagation();
      const flipped = cardEl.classList.contains('flipped');
      if (!flipped && getPracticeMode() === 'recall') return;
      const translate = document.getElementById(flipped ? 'back-translate-btn' : 'practice-translate-btn');
      if (!translate || translate.closest('.hidden')) return;
      if (flipped) document.getElementById('practice-more-details').open = true;
      translate.click();
      return;
    }

    const mode = getPracticeMode();

    if (!cardEl.classList.contains('flipped')) {
      if (e.key === ' ' || e.key === 'Enter') {
        if (mode === 'recall') {
          e.preventDefault(); e.stopPropagation();
          revealRecall();

        } else {
          const spellInput = document.getElementById('spelling-input');
          if (e.key === ' ') {
            if (document.activeElement === spellInput) return; // Allow space in text box
            e.preventDefault(); e.stopPropagation();
            document.querySelector('#practice-audio-container .audio-play-btn')?.click();
          } else if (e.key === 'Enter' && document.activeElement !== spellInput) {
            e.preventDefault(); e.stopPropagation(); spellInput?.focus();
          }
        }
      } else if ((e.key === 'r' || e.key === 'R' || e.key === 'p' || e.key === 'P') && !isTyping) {

        e.preventDefault(); e.stopPropagation();
        const query = mode === 'recall' ? '#recall-front-audio-container .audio-play-btn' : '#practice-audio-container .audio-play-btn';
        document.querySelector(query)?.click();
      }
      return;
    }

    if (e.key === '1') { e.preventDefault(); e.stopPropagation(); await submitRating(1); }
    else if (e.key === '2') { e.preventDefault(); e.stopPropagation(); await submitRating(3); }
    else if (e.key === '3') { e.preventDefault(); e.stopPropagation(); await submitRating(4); }
    else if (e.key === '4') { e.preventDefault(); e.stopPropagation(); await submitRating(5); }
    else if (e.key === '5') { e.preventDefault(); e.stopPropagation(); document.querySelector('#practice-tab .srs-mastered')?.click(); }
    else if ((e.key === ' ' || e.key === 'r' || e.key === 'R' || e.key === 'p' || e.key === 'P') && !isTyping) {

      e.preventDefault(); e.stopPropagation();
      (document.querySelector('#back-audio-container .audio-play-btn') || document.querySelector('#popup-deck-card .audio-play-btn'))?.click();
    }
  }, true);

  document.getElementById('popup-deck-card')?.addEventListener('click', (e) => {
    const playBtn = e.target.closest('.audio-play-btn');
    if (playBtn) {
      const word = playBtn.getAttribute('data-word');
      const accent = playBtn.getAttribute('data-accent');
      if (word && accent) playWordAudio(word, accent).catch(err => console.error(err));
    }
  });
}
