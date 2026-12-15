import { setWordMastery } from '../../../src/core/srs.js';
import { addWord, getWords, fetchDynamicDefinition, atomicUpdate } from '../../../shared/storage.js';
import { showConfirm } from './confirm.js';
import { closeModal } from './modal.js';

export async function saveWord(e, currentFormMisspellings, reloadCallback, onVaultUpdatedCallback) {
  e.preventDefault();
  const id = document.getElementById('edit-word-id').value;
  const word = document.getElementById('form-word').value.trim();
  const definition = document.getElementById('form-definition').value.trim();
  const transcription = document.getElementById('form-transcription').value.trim();
  const translation = document.getElementById('form-translation').value.trim();
  const partOfSpeech = document.getElementById('form-part-of-speech').value.trim();
  const example = document.getElementById('form-example').value.trim();
  const notes = document.getElementById('form-notes').value.trim();
  const level = document.getElementById('form-level').value.trim();
  const practiceType = document.getElementById('form-practice-type').value;
  const mastered = document.getElementById('form-mastered').checked;

  const executeSave = async () => {
    try {
      if (id) {
        await atomicUpdate(async (freshList) => {
          const idx = freshList.findIndex(w => w.id === id);
          if (idx === -1) throw new Error('This word is no longer in your vault.');
          if (freshList.some(w => w.id !== id && w.word.toLowerCase() === word.toLowerCase())) throw new Error('That word is already in your vault.');
          if (idx !== -1) {
            const wasMastered = freshList[idx].mastered;
            const oldEx = freshList[idx].example;
            const exampleTranslation = oldEx === example ? (freshList[idx].exampleTranslation || '') : '';
            freshList[idx] = {
              ...freshList[idx],
              word,
              definition,
              transcription,
              translation,
              partOfSpeech,
              example,
              notes,
              exampleTranslation,
              level,
              practiceType,
              mastered,
              misspellings: currentFormMisspellings
            };
            if (mastered !== Boolean(wasMastered)) setWordMastery(freshList[idx], mastered);
          }
        });
      } else {
        await addWord({ word, definition, transcription, translation, partOfSpeech, example, notes, level, practiceType, mastered, misspellings: currentFormMisspellings });
      }
      closeModal();
      await reloadCallback();
      if (onVaultUpdatedCallback) onVaultUpdatedCallback();
    } catch (err) {
      showConfirm('Error', err.message || 'Save failed', null, false);
    }
  };

  try {
    const isOnline = navigator.onLine;
    const original = id ? (await getWords()).find(entry => entry.id === id) : null;
    if (isOnline && (!original || original.word.toLowerCase() !== word.toLowerCase())) {
      // 1. Try our robust definition lookup (queries Cambridge and Oxford, handling multi-word hyphens)
      const res = await fetchDynamicDefinition(word);
      
      // 2. If dynamic definition is empty, fallback to Free Dictionary API validation check
      if (!res || !res.definition) {
        const checkRes = await fetch(`https://api.dictionaryapi.dev/api/v2/entries/en/${encodeURIComponent(word.toLowerCase())}`, { signal: AbortSignal.timeout(12000) });
        if (!checkRes.ok) {
          showConfirm(
            'Unrecognized Word',
            `"${word}" is not recognized in the dictionary. Do you want to save it anyway?`,
            executeSave
          );
          return;
        }
      }
    }
  } catch (err) {
    console.warn('Word validation failed:', err);
  }

  await executeSave();
}
