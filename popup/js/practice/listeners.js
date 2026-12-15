import { getStored, setStored, fetchTranslation, isFallbackExample, atomicUpdate } from '../../../shared/storage.js';
import { openModal, reloadVaultList } from '../vault.js';
import { showConfirm } from '../vault/confirm.js';
import { getDueCards, peekCard, getPracticeMode, setPracticeMode, getIsSubmitting, setIsSubmitting } from './state.js';
import { checkSpelling, revealRecall } from './actions.js';
import { submitRating, submitMasteredRating } from './rate.js';
import { loadPracticeDeck, removePracticeCard, focusPracticeCard } from './deck.js';
import { isSpellingRescuePending, focusSpellingRescue } from './spelling_rescue.js';

export async function registerPracticeListeners() {
  document.getElementById('practice-tab-button').addEventListener('click', event => {
    if (event.currentTarget === document.activeElement) focusPracticeCard();
  });
  document.getElementById('first-letter-hint').addEventListener('click', event => {
    const card = peekCard();
    if (!card || getPracticeMode() !== 'spelling') return;
    const [initial] = Array.from(card.word.trim());
    event.currentTarget.textContent = `Starts with “${initial}”`;
    document.getElementById('spelling-input').focus();
  });
  document.getElementById('check-spelling-btn')?.addEventListener('click', checkSpelling);
  document.getElementById('reveal-recall-btn')?.addEventListener('click', revealRecall);

  document.getElementById('spelling-input')?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.isComposing && !e.repeat) { e.preventDefault(); checkSpelling(); }
  });


  const initModeToggle = async () => {
    const savedMode = await getStored('spelt_practice_mode') === 'recall' ? 'recall' : 'spelling';
    setPracticeMode(savedMode);
    
    const spellingPill = document.getElementById('practice-mode-spelling');
    const recallPill = document.getElementById('practice-mode-recall');
    
    const setPillsActive = (activeMode) => {
      [spellingPill, recallPill].forEach(pill => {
        if (pill) {
          pill.classList.remove('active');
          pill.setAttribute('aria-pressed', 'false');
        }
      });
      const activePill = activeMode === 'recall' ? recallPill : spellingPill;
      activePill?.classList.add('active');
      activePill?.setAttribute('aria-pressed', 'true');
    };
    
    setPillsActive(savedMode);
    
    const switchMode = async (mode) => {
      if (getIsSubmitting()) return;
      const origin = document.activeElement;
      if (mode !== getPracticeMode()) {
        setPracticeMode(mode);
        setPillsActive(mode);
        await Promise.all([loadPracticeDeck(), setStored('spelt_practice_mode', mode)]);
      }
      if (mode === getPracticeMode() && origin === document.activeElement) focusPracticeCard();
    };
    
    document.getElementById('practice-switch-mode').addEventListener('click', event => {
      const mode = event.currentTarget.dataset.mode;
      document.getElementById(`practice-mode-${mode}`).focus();
      switchMode(mode);
    });
    if (spellingPill) spellingPill.addEventListener('click', () => switchMode('spelling'));
    if (recallPill) recallPill.addEventListener('click', () => switchMode('recall'));
  };
  
  await initModeToggle();

  const translateAction = async (btnId, transId, containerId) => {
    const card = peekCard();
    if (!card) return;
    const transEl = document.getElementById(transId);
    const container = containerId ? document.getElementById(containerId) : null;
    const btn = document.getElementById(btnId);
    if (!transEl || !btn) return;
    
    const displayEl = container || transEl;
    if (!displayEl.classList.contains('hidden')) {
      displayEl.classList.add('hidden'); btn.classList.remove('active'); return;
    }
    
    const rawExample = card.example;
    if (isFallbackExample(card.word, rawExample)) return;
    
    if (card.exampleTranslation) {
      transEl.textContent = `"${card.exampleTranslation}"`;
      displayEl.classList.remove('hidden');
      btn.classList.add('active');
      return;
    }
    const targetLang = await getStored('spelt_target_lang');
    if (peekCard() !== card) return;
    if (!targetLang || targetLang === 'none') {
      showConfirm('Preferred Language Required', 'Please configure a preferred language in Settings first.', null, false);
      return;
    }
    btn.classList.add('active');
    transEl.textContent = 'Translating…';
    displayEl.classList.remove('hidden');
    const translation = await fetchTranslation(rawExample, targetLang);
    const sameLanguage = targetLang === await getStored('spelt_target_lang');
    // A response may arrive after the card was rated, edited or closed.
    if (peekCard() === card && btn.classList.contains('active')) {
      if (!sameLanguage) {
        btn.classList.remove('active');
        displayEl.classList.add('hidden');
      } else {
        transEl.textContent = translation ? `"${translation}"` : 'Translation failed';
      }
    }
    if (!translation || !sameLanguage) return;
    await atomicUpdate(words => {
      const saved = words.find(word => word.id === card.id);
      if (!saved || saved.word !== card.word || saved.exampleTranslation) return;
      if (saved.example === rawExample) saved.exampleTranslation = translation;
    }).catch(error => console.warn('Could not cache translation', error));
  };

  document.getElementById('practice-translate-btn')?.addEventListener('click', () => 
    translateAction('practice-translate-btn', 'practice-example-translation')
  );

  document.getElementById('back-translate-btn')?.addEventListener('click', () => 
    translateAction('back-translate-btn', 'back-example-translation-display', 'back-example-translation-container')
  );

  document.querySelectorAll('.practice-edit-btn').forEach(btn => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const card = peekCard();
      if (card) openModal(card);
    });
  });

  document.querySelectorAll('.practice-delete-btn').forEach(btn => {
    btn.addEventListener('click', (event) => {
      event.stopPropagation();
      if (getIsSubmitting()) return;
      const card = peekCard();
      if (!card) return;

      showConfirm('Delete word?', `Delete "${card.word}" and its review history from your library? This cannot be undone.`, async () => {
        if (getIsSubmitting()) return;
        setIsSubmitting(true);
        document.querySelectorAll('.practice-delete-btn').forEach(button => { button.disabled = true; });
        try {
          await atomicUpdate(words => {
            const index = words.findIndex(word => word.id === card.id);
            if (index !== -1) words.splice(index, 1);
          });
          await removePracticeCard(card.id);
          await reloadVaultList();
          const nextControl = document.querySelector('#front-recall-wrapper:not(.hidden) #reveal-recall-btn')
            || document.getElementById('spelling-input');
          if (getDueCards().length) nextControl?.focus();
        } catch (error) {
          showConfirm('Could not delete word', error.message || 'Please try again.', null, false);
        } finally {
          setIsSubmitting(false);
          document.querySelectorAll('.practice-delete-btn').forEach(button => { button.disabled = false; });
        }
      });
    });
  });

  document.querySelectorAll('#practice-tab .srs-btn').forEach(btn => {
    btn.addEventListener('click', async () => {
      if (isSpellingRescuePending()) { focusSpellingRescue(); return; }
      const scoreAttr = btn.getAttribute('data-score');
      const card = peekCard();
      if (!card) return;
      if (scoreAttr === 'mastered') {
        showConfirm('Mark as Mastered?', `Are you sure you want to mark "${card.word}" as Mastered?`, async () => {
          await submitMasteredRating(card);
        });
      } else {
        await submitRating(parseInt(scoreAttr, 10));
      }
    });
  });
}
