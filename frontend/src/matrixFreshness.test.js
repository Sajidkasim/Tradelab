import {expect,it} from 'vitest';
import {matrixFreshness, calendarFreshness, calendarCountdown, parseCalendarTime} from './matrixFreshness';
it('distinguishes fresh cached snapshots from stale and invalid update times',()=>{
 const now=Date.parse('2026-11-09T12:00:00Z');
 expect(matrixFreshness({asOf:'2026-11-09T10:00:00Z'},now).label).toBe('Stored snapshot');
 expect(matrixFreshness({asOf:'2026-11-05T10:00:00Z'},now).stale).toBe(true);
 for(const asOf of [undefined,'bad','2027-01-01'])expect(matrixFreshness({asOf},now).label).toBe('Update time unknown');
});

it('checks the calendar timestamp independently of the latest market snapshot', () => {
  const now = Date.parse('2026-12-03T12:00:00Z');
  const snapshot = {asOf: '2026-12-03T10:00:00Z', calendarAsOf: '2026-11-25T12:00:00Z'};
  expect(matrixFreshness(snapshot, now).stale).toBe(false);
  expect(calendarFreshness(snapshot, now).label).toBe('Calendar out of date');
  expect(calendarFreshness({...snapshot, calendarAsOf: snapshot.asOf, calendarStatus: 'partial'}, now).stale).toBe(true);
});

it('uses UTC for provider times without an offset and advances at the release', () => {
  const stamp = parseCalendarTime('2026-12-04 13:30:00');
  expect(stamp).toBe(parseCalendarTime('2026-12-04T08:30:00-05:00'));
  expect(calendarCountdown(stamp, stamp - 1)).toBe('in 1m');
  expect(calendarCountdown(stamp, stamp)).toBe('LIVE');
  expect(calendarCountdown(stamp, stamp + 31 * 60000)).toBe('Released');
});
