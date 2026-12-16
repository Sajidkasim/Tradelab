import {describe, expect, it} from 'vitest';
import {
  activeContractAt,
  layoutRollMarkers,
  rollMarkerLabel,
  visibleContractRolls,
} from './replayContractRolls';

const ROLLS = [
  {day: '2025-09-16', time: Date.parse('2025-09-16T00:00:00Z'), from: 'NQU5', to: 'NQZ5', gap: 241.75},
  {day: '2025-12-16', time: Date.parse('2025-12-16T00:00:00Z'), from: 'NQZ5', to: 'NQH6', gap: 249},
  {day: '2026-03-17', time: Date.parse('2026-03-17T00:00:00Z'), from: 'NQH6', to: 'NQM6', gap: 212.25},
];

describe('replay contract roll helpers', () => {
  it('tracks contract changes inside multi-day sessions without overriding single-day contract', () => {
    const dec15Start = Date.parse('2025-12-15T00:00:00Z');
    const dec16Start = Date.parse('2025-12-16T00:00:00Z');
    const multiDayBars = [{time: dec15Start}, {time: dec16Start + 60_000}];

    expect(activeContractAt('NQZ5', ROLLS, multiDayBars, dec15Start + 3600_000)).toBe('NQZ5');
    expect(activeContractAt('NQZ5', ROLLS, multiDayBars, dec16Start)).toBe('NQH6');

    // A single-day 1s file that already rolled early keeps its own contract.
    const singleDayBars = [{time: Date.parse('2025-12-15T00:00:00Z')}];
    expect(activeContractAt('NQH6', ROLLS, singleDayBars, Date.parse('2025-12-15T12:00:00Z'))).toBe('NQH6');
  });

  it('never leaks future rolls and maps rolls onto the containing higher-timeframe bar', () => {
    const dec15Daily = Date.parse('2025-12-15T22:00:00Z'); // 17:00 NY daily open containing 00:00 UTC roll
    const bars = [
      {time: Date.parse('2025-12-14T22:00:00Z')},
      {time: dec15Daily},
    ];
    expect(visibleContractRolls(ROLLS, bars, Date.parse('2025-12-15T23:59:00Z'))).toEqual([]);
    const shown = visibleContractRolls(ROLLS, bars, Date.parse('2025-12-16T00:23:00Z'));
    expect(shown).toHaveLength(1);
    expect(shown[0].to).toBe('NQH6');
    expect(shown[0].barTime).toBe(dec15Daily);
  });

  it('formats roll pill labels cleanly with and without spread gaps', () => {
    expect(rollMarkerLabel(ROLLS[1])).toBe('Roll NQZ5 → NQH6 (+249)');
    expect(rollMarkerLabel(ROLLS[2])).toBe('Roll NQH6 → NQM6 (+212.25)');
    expect(rollMarkerLabel({day: '2010-06-13', time: 1, from: 'NQM0', to: 'NQU0', gap: null})).toBe('Roll NQM0 → NQU0');
    expect(rollMarkerLabel({day: '2020-01-01', time: 1, from: 'A', to: 'B', gap: -3.5})).toBe('Roll A → B (-3.5)');
  });

  it('prioritizes rightmost rollover pills and avoids overlapping labels when zoomed out', () => {
    const laidOut = layoutRollMarkers([
      {...ROLLS[0], x: 100},
      {...ROLLS[1], x: 140},
      {...ROLLS[2], x: 520},
    ], 600);
    expect(laidOut.map(item => item.showLabel)).toEqual([false, true, true]);
    expect(laidOut[2].pillX + laidOut[2].pillWidth).toBeLessThanOrEqual(596);
  });
});
