import {describe, expect, test} from 'vitest';
import {replayStart, secondChartWindow} from './nqSecondReplayData';

const day = '2025-01-06';
const start = Date.parse(`${day}T13:30:00Z`);
const candle = seconds => [start + seconds * 1000, 21000, 21001, 20999, 21000.25, 3];
const data = {day, contract: 'NQH5', bars: [0, 1, 4, 104].map(candle)};

describe('one-second NQ replay', () => {
  test('honors UTC seconds and starts at the next recorded candle', () => {
    expect(replayStart(data, day, '13:30')).toEqual({cursor: 0, requestedTime: start});
    expect(replayStart(data, day, '13:30:02')).toEqual({cursor: 2, requestedTime: start + 2000});
    expect(() => replayStart(data, day, '13:32:00')).toThrow('no recorded candles');
  });

  test('uses elapsed seconds for the chart window and omits future bars', () => {
    expect(secondChartWindow(data.bars, 2)).toEqual({
      start: start - 95_000, end: start + 4000, rows: data.bars.slice(0, 3),
    });
    expect(secondChartWindow(data.bars, 3)).toEqual({
      start: start + 5000, end: start + 104_000, rows: [data.bars[3]],
    });
  });

  test('rejects empty, malformed, and unordered replay data', () => {
    expect(() => replayStart({...data, bars: []}, day, '13:30')).toThrow('no usable candle data');
    expect(() => replayStart({...data, bars: [candle(2), candle(1)]}, day, '13:30')).toThrow('invalid candle');
    expect(() => replayStart({...data, bars: [[...candle(1).slice(0, 5), null]]}, day, '13:30')).toThrow('invalid candle');
  });
});
