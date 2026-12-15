import { drawSparkline } from './sparkline.js';

export function renderResponseTime(globalRtSum, globalRtCount, globalRtMin, globalRtMax, chartBuckets) {
  const avgEl = document.getElementById('rt-avg');
  const fastestEl = document.getElementById('rt-fastest');
  const slowestEl = document.getElementById('rt-slowest');
  const emptyMsg = document.getElementById('rt-empty-msg');
  const trendContainer = document.getElementById('rt-trend-container');

  const formatRt = (ms) => {
    if (ms === Infinity || ms === 0 || isNaN(ms)) return '--';
    return ms < 1000 ? `${Math.round(ms)}ms` : `${(ms / 1000).toFixed(1)}s`;
  };

  if (globalRtCount > 0) {
    if (avgEl) avgEl.textContent = formatRt(globalRtSum / globalRtCount);
    if (fastestEl) fastestEl.textContent = formatRt(globalRtMin);
    if (slowestEl) slowestEl.textContent = formatRt(globalRtMax);
    if (emptyMsg) emptyMsg.classList.add('hidden');
    if (trendContainer) trendContainer.classList.remove('hidden');

    const rtPoints = chartBuckets.map(b => b.rtCount > 0 ? Math.round(b.rtSum / b.rtCount) : 0);
    const rtLabels = chartBuckets.map(b => b.fullDateLabel);
    drawSparkline('rt-trend-container', rtPoints, 320, 75, {
      strokeColor: 'hsl(155, 58%, 53%)', dotColor: 'hsl(154, 60%, 72%)',
      labels: rtLabels, unit: 'ms avg response'
    });
  } else {
    if (avgEl) avgEl.textContent = '--';
    if (fastestEl) fastestEl.textContent = '--';
    if (slowestEl) slowestEl.textContent = '--';
    if (emptyMsg) emptyMsg.classList.remove('hidden');
    if (trendContainer) trendContainer.classList.add('hidden');
  }
}

export function renderStudyTime(summary, chartBuckets) {
  const { totalStudyTimeMs, todayStudyTimeMs, averageSessionMs, globalRtCount, globalRtSum } = summary;
  const elTotal = document.getElementById('study-total-time');
  const elAvg = document.getElementById('study-avg-session');
  const elToday = document.getElementById('study-today-time');
  const trendContainer = document.getElementById('study-trend-container');
  const emptyMsg = document.getElementById('study-empty-msg');

  const formatStudyTime = (ms) => {
    if (!ms || isNaN(ms)) return '0s';
    if (ms < 1000) return `${Math.round(ms)}ms`;
    const sec = Math.floor(ms / 1000);
    if (sec < 60) return `${sec}s`;
    const min = Math.floor(sec / 60);
    if (min < 60) return `${min}m ${sec % 60}s`;
    return `${Math.floor(min / 60)}h ${min % 60}m`;
  };

  if (elTotal) elTotal.textContent = formatStudyTime(totalStudyTimeMs);
  if (elToday) elToday.textContent = formatStudyTime(todayStudyTimeMs);
  if (elAvg) {
    const average = averageSessionMs || (globalRtCount ? globalRtSum / globalRtCount : 0);
    elAvg.textContent = average ? formatStudyTime(average) : '--';
    if (elAvg.nextElementSibling) elAvg.nextElementSibling.textContent = averageSessionMs ? 'Avg Session' : 'Avg per Review';
  }

  if (totalStudyTimeMs > 0) {
    if (emptyMsg) emptyMsg.classList.add('hidden');
    if (trendContainer) {
      trendContainer.classList.remove('hidden');
      const points = chartBuckets.map(b => Number((b.studyTimeMs / 1000 / 60).toFixed(1)));
      const labels = chartBuckets.map(b => b.fullDateLabel);
      drawSparkline('study-trend-container', points, 320, 75, {
        strokeColor: 'hsl(175, 75%, 45%)', dotColor: 'hsl(175, 75%, 72%)',
        labels, unit: 'm study time'
      });
    }
  } else {
    if (emptyMsg) emptyMsg.classList.remove('hidden');
    if (trendContainer) trendContainer.classList.add('hidden');
  }
}
