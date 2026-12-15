export const getFallbackTemplates = (cleanWord) => [
  `Their discussion focused on the role of ${cleanWord} in modern society.`,
  `We must find a way to ${cleanWord} under these difficult circumstances.`,
  `We need to take a ${cleanWord} approach to solve this problem.`,
  `The team worked ${cleanWord} to complete the project on time.`,
  `Could you please use the word ${cleanWord} in a proper sentence?`
];

export function isFallbackExample(word, example) {
  if (!example) return true;
  const cleanWord = word.trim().toLowerCase();
  const cleanEx = example.trim().toLowerCase();
  
  const templates = getFallbackTemplates(cleanWord).map(t => t.toLowerCase());
  return templates.some(t => cleanEx === t);
}

export function getFallbackExample(word, partOfSpeech = '') {
  const cleanWord = word.trim();
  const pos = partOfSpeech.trim().toLowerCase();
  const templates = getFallbackTemplates(cleanWord);

  if (pos.includes('noun')) {
    return templates[0];
  } else if (pos.includes('verb')) {
    return templates[1];
  } else if (pos.includes('adjective') || pos.includes('adj')) {
    return templates[2];
  } else if (pos.includes('adverb') || pos.includes('adv')) {
    return templates[3];
  } else {
    return templates[4];
  }
}

export function censorWordInExample(word, example) {
  if (!example) return '';
  const target = word.trim();
  if (!target) return example;

  // Match whole words. A shared prefix alone (alpha / alphabet) is useful context.
  const base = target.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s+');
  const forms = [base + '(?:s|es|ed|ing|er|est|ly)?'];
  if (target.length >= 3 && /e$/i.test(target)) {
    forms.push(base.slice(0, -1) + '(?:ed|ing|er|est)');
  }
  if (/[^aeiou]y$/i.test(target)) forms.push(base.slice(0, -1) + '(?:ies|ied|ier|iest|ily)');
  if (/[bcdfghjklmnpqrstvwxyz][aeiou][bdgklmnprst]$/i.test(target)) {
    forms.push(base + base.at(-1) + '(?:ed|ing|er|est)');
  }
  const boundary = '[\\p{L}\\p{M}\\p{N}]';
  const pattern = new RegExp('(?<!' + boundary + ')(?:' + forms.join('|') + ')(?!' + boundary + ')', 'giu');
  return example.replace(pattern, '__________');
}
