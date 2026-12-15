import { getLocalDateString } from '../../../shared/storage.js';
import { findBucketForDate } from './date_buckets.js';

export function calculateSummary(words, sandboxActivity, chartBuckets, sessions) {
  chartBuckets.forEach(b => {
    b.created = 0; b.rtSum = 0; b.rtCount = 0; b.sandboxChecks = 0; b.sandboxCorrect = 0;
    b.studyTimeMs = 0;
  });

  let totalReviews = 0, correctReviews = 0;
  const buttonCounts = { again: 0, hard: 0, good: 0, easy: 0 };
  const reviewActivity = {};
  const studyTimeActivity = {};
  
  let globalRtSum = 0, globalRtCount = 0, globalRtMax = 0, globalRtMin = Infinity;
  const todayDateStr = getLocalDateString();
  const sessionTimeByDay = {};
  let sessionTime = 0, timedSessions = 0;
  for (const session of sessions || []) {
    const duration = session.activeMs ?? (session.endTime - session.startTime);
    if (!session.startTime || !Number.isFinite(duration) || duration <= 0) continue;
    const day = getLocalDateString(session.startTime);
    sessionTimeByDay[day] = (sessionTimeByDay[day] || 0) + duration;
    sessionTime += duration;
    timedSessions++;
  }

  words.forEach(w => {
    if (w.createdAt) { const b = findBucketForDate(w.createdAt, chartBuckets); if (b) b.created++; }

    if (Array.isArray(w.history)) {
      w.history.forEach(h => {
        totalReviews++;
        const isCorrect = typeof h.correct === 'boolean' ? h.correct : h.q >= 3;
        if (isCorrect) correctReviews++;

        if (h.q < 3) buttonCounts.again++; else if (h.q === 3) buttonCounts.hard++; else if (h.q === 4) buttonCounts.good++; else if (h.q === 5) buttonCounts.easy++;

        if (!h.date) return;
        const date = typeof h.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(h.date)
          ? new Date(h.date + 'T00:00:00') : new Date(Number(h.date) || h.date);
        if (!Number.isFinite(date.getTime())) return;
        const day = getLocalDateString(date);
        reviewActivity[day] = (reviewActivity[day] || 0) + 1;
        const bucket = findBucketForDate(date, chartBuckets);
        if (bucket) {
          bucket.total++;
          if (isCorrect) bucket.correct++; else bucket.incorrect++;
        }
        if (Number.isFinite(h.rt) && h.rt > 0) {
          studyTimeActivity[day] = (studyTimeActivity[day] || 0) + h.rt;
          globalRtSum += h.rt; globalRtCount++;
          globalRtMax = Math.max(globalRtMax, h.rt); globalRtMin = Math.min(globalRtMin, h.rt);
          if (bucket) { bucket.rtSum += h.rt; bucket.rtCount++; }
        }
      });
    }
  });

  // Use one source per day. Legacy sessions can fill gaps in untimed history.
  for (const [day, duration] of Object.entries(sessionTimeByDay)) {
    studyTimeActivity[day] ??= duration;
  }
  let totalStudyTimeMs = 0;
  for (const [day, duration] of Object.entries(studyTimeActivity)) {
    totalStudyTimeMs += duration;
    const bucket = findBucketForDate(new Date(day + 'T00:00:00'), chartBuckets);
    if (bucket) bucket.studyTimeMs += duration;
  }

  let globalSandboxChecks = 0, globalSandboxCorrect = 0, globalSandboxToday = 0;
  Object.entries(sandboxActivity).forEach(([dk, s]) => {
    globalSandboxChecks += s.checks || 0; globalSandboxCorrect += s.correct || 0;
    if (dk === todayDateStr) globalSandboxToday = s.checks || 0;
    const b = findBucketForDate(new Date(dk + 'T00:00:00'), chartBuckets); if (b) { b.sandboxChecks += s.checks || 0; b.sandboxCorrect += s.correct || 0; }
  });

  return {
    totalReviews, correctReviews, buttonCounts, reviewActivity, studyTimeActivity,
    globalRtSum, globalRtCount, globalRtMax, globalRtMin,
    totalStudyTimeMs, todayStudyTimeMs: studyTimeActivity[todayDateStr] || 0,
    averageSessionMs: timedSessions ? sessionTime / timedSessions : 0,
    globalSandboxChecks, globalSandboxCorrect, globalSandboxToday
  };
}
