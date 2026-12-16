export function activeContractAt(baseContract, rolls, sampleBars, replayTime) {
  let contract = baseContract || '';
  if (!Array.isArray(rolls) || !rolls.length || !Array.isArray(sampleBars) || !sampleBars.length) {
    return contract;
  }
  const start = sampleBars[0].time;
  for (const roll of rolls) {
    if (roll.time > start && roll.time <= replayTime) {
      contract = roll.to;
    }
  }
  return contract;
}

function containingBarTime(bars, time) {
  let lo = 0;
  let hi = bars.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >>> 1;
    if (bars[mid].time <= time) lo = mid;
    else hi = mid - 1;
  }
  return bars[lo].time;
}

export function visibleContractRolls(rolls, bars, replayTime) {
  if (!Array.isArray(rolls) || !rolls.length || !Array.isArray(bars) || !bars.length) {
    return [];
  }
  const first = bars[0].time;
  const visible = [];
  for (const roll of rolls) {
    if (roll.time < first) continue;
    if (roll.time > replayTime) break;
    visible.push({...roll, barTime: containingBarTime(bars, roll.time)});
  }
  return visible;
}

export function rollMarkerLabel(roll) {
  const base = `Roll ${roll.from} → ${roll.to}`;
  if (typeof roll.gap !== 'number' || !Number.isFinite(roll.gap)) {
    return base;
  }
  const sign = roll.gap >= 0 ? '+' : '';
  const value = Number.isInteger(roll.gap) ? String(roll.gap) : roll.gap.toFixed(2).replace(/0$/, '');
  return `${base} (${sign}${value})`;
}

export function layoutRollMarkers(markers, plotWidth) {
  if (!Array.isArray(markers) || !markers.length || !Number.isFinite(plotWidth) || plotWidth <= 0) {
    return [];
  }
  const inView = markers
    .filter(item => Number.isFinite(item.x) && item.x >= 0 && item.x <= plotWidth)
    .sort((a, b) => a.x - b.x)
    .map(item => {
      const label = rollMarkerLabel(item);
      const pillWidth = Math.ceil(label.length * 6.1 + 14);
      const pillX = Math.max(4, Math.min(plotWidth - pillWidth - 4, item.x - pillWidth / 2));
      return {...item, label, pillWidth, pillX, showLabel: false};
    });

  // Prioritize the most recent (rightmost) rollover pills so labels never collide when zoomed out.
  let occupiedLeft = Infinity;
  for (let i = inView.length - 1; i >= 0; i--) {
    const item = inView[i];
    if (item.pillX + item.pillWidth + 8 <= occupiedLeft && item.pillWidth <= plotWidth - 8) {
      item.showLabel = true;
      occupiedLeft = item.pillX;
    }
  }
  return inView;
}
