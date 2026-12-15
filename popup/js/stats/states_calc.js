import { reviewDateFor } from '../../../src/core/selectors.js';
import { getNextReviewDate } from '../../../src/core/srs.js';

export function calculateCardStates(words) {
  let newCount = 0, learningCount = 0, matureCount = 0, masteredCount = 0;
  
  words.forEach(w => {
    if (w.mastered) { masteredCount++; return; }
    const spelling = w.practiceType !== 'recall';
    const recall = w.practiceType !== 'spelling';
    const started = (spelling && w.rep > 0) || (recall && w.meaningRep > 0) || w.history?.length;
    if (!started) newCount++;
    else if ((!spelling || w.interval >= 21) && (!recall || w.meaningInterval >= 21)) matureCount++;
    else learningCount++;
  });

  const totalCards = words.length || 1;
  return {
    newCount, learningCount, matureCount, masteredCount,
    pctNew: (newCount / totalCards) * 100,
    pctLearning: (learningCount / totalCards) * 100,
    pctMature: (matureCount / totalCards) * 100,
    pctMastered: (masteredCount / totalCards) * 100
  };
}

export function calculateForecast(words, now = Date.now()) {
  const forecast = { dueToday: 0, dueTomorrow: 0, dueWeek: 0, dueMonth: 0 };
  // Calendar days, including 23- and 25-hour days at daylight saving changes.
  const [tomorrow, day2, day8, day31] = [1, 2, 8, 31].map(days => getNextReviewDate(days, now));
  for (const word of words) {
    for (const mode of ['spelling', 'recall']) {
      const date = reviewDateFor(word, mode);
      if (date < tomorrow) forecast.dueToday++;
      else if (date < day2) forecast.dueTomorrow++;
      else if (date < day8) forecast.dueWeek++;
      else if (date < day31) forecast.dueMonth++;
    }
  }
  return forecast;
}
