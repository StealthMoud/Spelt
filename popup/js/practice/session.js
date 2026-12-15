import { getLocalDateString, logSession } from '../../../shared/storage.js';

let currentSession = null;

export async function trackSession(isCorrect, responseTimeMs) {
  const now = Date.now();
  if (!currentSession || now - currentSession.endTime > 10 * 60 * 1000 ||
      getLocalDateString(now) !== getLocalDateString(currentSession.startTime)) {
    currentSession = { startTime: now, activeMs: 0, reviewCount: 0, correctCount: 0 };
  }
  currentSession.reviewCount++;
  if (isCorrect) currentSession.correctCount++;
  currentSession.activeMs += responseTimeMs;
  currentSession.endTime = now;
  try {
    await logSession(currentSession);
  } catch (err) {
    console.error('Error logging session:', err);
  }
}
