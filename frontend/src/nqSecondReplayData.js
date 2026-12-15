const second = 1000;
const chartWindow = 100 * second;

export function replayStart(data, day, start) {
  const requestedTime = Date.parse(`${day}T${start.length === 5 ? start + ':00' : start}Z`);
  const midnight = Date.parse(`${day}T00:00:00Z`);
  if (!Number.isFinite(requestedTime)) throw new Error('Choose a valid UTC start time.');
  if (data?.day !== day || typeof data.contract !== 'string' || !data.contract ||
      !Array.isArray(data.bars) || !data.bars.length || data.bars.length > 86400) {
    throw new Error('This replay day has no usable candle data. Choose another date.');
  }
  let previous = midnight - second;
  let cursor = -1;
  for (const [index, row] of data.bars.entries()) {
    if (!Array.isArray(row) || row.length !== 6 || !row.every(Number.isFinite)) {
      throw new Error('This replay day contains an invalid candle.');
    }
    const [time, open, high, low, close, volume] = row;
    if (time <= previous || time >= midnight + 86400 * second || time % second ||
        low <= 0 || low > Math.min(open, close) || high < Math.max(open, close) ||
        !Number.isInteger(volume) || volume < 0) {
      throw new Error('This replay day contains an invalid candle.');
    }
    if (cursor === -1 && time >= requestedTime) cursor = index;
    previous = time;
  }
  if (cursor === -1) throw new Error('There are no recorded candles at or after this UTC start time.');
  return {cursor, requestedTime};
}

export function secondChartWindow(rows, cursor) {
  const end = rows[cursor][0];
  const start = end - chartWindow + second;
  let first = cursor;
  while (first > 0 && rows[first - 1][0] >= start) first--;
  return {start, end, rows: rows.slice(first, cursor + 1)};
}
