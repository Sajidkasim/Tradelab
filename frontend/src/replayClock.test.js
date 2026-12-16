import {it,expect} from 'vitest';
import {nextReplayCursor,revealedBars,clockParts,nextSessionCursor,replayZone,savedJumpSettings} from './replayClock';
import {aggregateMinuteBars} from './backtestingBars';
const t=Date.UTC(2026,10,2,13,0);
const bars=[0,1,2,8,9].map((m,i)=>({time:t+m*60000,open:100+i,high:101+i,low:99+i,close:100+i,volume:1}));
it('steps to the next available candle through gaps and stops at the end',()=>{
 expect(nextReplayCursor(bars,2,1)).toBe(3);
 expect(nextReplayCursor(bars,1,5)).toBe(2);
 expect(nextReplayCursor(bars,4,60)).toBe(4);
});
it('an unfinished higher-timeframe candle never includes future highs, closes or volume',()=>{
 const shown=aggregateMinuteBars(revealedBars(bars,t+60000),'5');
 expect(shown).toEqual([{time:t,open:100,high:102,low:99,close:101,volume:2}]);
 expect(revealedBars(bars,t-1)).toEqual([]);
});
it('shows the same instant in New York and London across their different DST dates',()=>{
 expect(clockParts(Date.parse('2026-01-25T14:30:00Z'),'America/New_York').time).toBe('09:30:00');
 expect(clockParts(Date.parse('2026-07-25T13:30:00Z'),'America/New_York').time).toBe('09:30:00');
 expect(clockParts(Date.parse('2026-03-15T13:30:00Z'),'Europe/London').time).toBe('13:30:00');
 expect(clockParts(Date.parse('2026-07-25T13:30:00Z'),'Europe/London').time).toBe('14:30:00');
});
it('jumps only forward to the first available session candle, including gaps',()=>{
 const session=['13:00','13:28','13:30','13:31'].map(time=>({time:Date.parse(`2026-07-25T${time}:00Z`)}));
 expect(nextSessionCursor(session,0,'09:30')).toBe(2);
 expect(nextSessionCursor(session,2,'09:30')).toBeNull();
 expect(nextSessionCursor(session,0,'25:00')).toBeNull();
 expect(nextSessionCursor([],0,'09:30')).toBeNull();
 const winter=['14:00','14:29','14:30'].map(time=>({time:Date.parse(`2026-01-25T${time}:00Z`)}));
 expect(nextSessionCursor(winter,0,'09:30')).toBe(1);
});
it('recovers safe clock and jump preferences from malformed browser settings',()=>{
 expect(replayZone('Europe/London')).toBe('Europe/London');
 expect(replayZone('bad/zone')).toBe('America/New_York');
 expect(savedJumpSettings('null').favorite).toBe('newyork');
 expect(savedJumpSettings('{"favorite":"bad","london":"99:99"}').london).toBe('02:00');
 expect(savedJumpSettings('{"favorite":"london","london":"03:00"}').favorite).toBe('london');
});
it('labels the replay clock with a DST-aware UTC offset in 24h format',async()=>{
 const {replayClockLabel}=await import('./replayClock');
 expect(replayClockLabel(Date.parse('2026-07-06T18:32:05Z'),'America/New_York')).toBe('14:32:05 (UTC-4)');
 expect(replayClockLabel(Date.parse('2026-01-05T19:32:05Z'),'America/New_York')).toBe('14:32:05 (UTC-5)');
 expect(replayClockLabel(Date.parse('2026-07-06T18:32:05Z'),'UTC')).toBe('18:32:05 (UTC)');
});
it('skips Sunday 18:00 open when jumping from Friday to NY 09:30 or London 02:00 and lands on Monday',()=>{
 const friday10am=Date.parse('2025-01-10T15:00:00Z'); // Fri 10:00 EST
 const sundayBars=['23:00','23:30','23:59'].map(t=>({time:Date.parse(`2025-01-12T${t}:00Z`)-60000}));
 const mondayBars=['00:00','01:00','06:59','07:00','14:29','14:30'].map(t=>({time:Date.parse(`2025-01-13T${t}:00Z`)-60000}));
 expect(nextSessionCursor(sundayBars,-1,'09:30',60000,friday10am)).toBeNull();
 expect(nextSessionCursor(sundayBars,-1,'02:00',60000,friday10am)).toBeNull();
 expect(nextSessionCursor(sundayBars,-1,'20:00',60000,friday10am)).toBeNull();
 expect(nextSessionCursor(sundayBars,-1,'18:00',60000,friday10am)).toBe(0);
 expect(nextSessionCursor(mondayBars,-1,'20:00',60000,friday10am)).toBe(1); // Sun 20:00 EST = Mon 01:00 UTC
 expect(nextSessionCursor(mondayBars,-1,'02:00',60000,friday10am)).toBe(3); // Mon 02:00 EST = Mon 07:00 UTC
 expect(nextSessionCursor(mondayBars,-1,'09:30',60000,friday10am)).toBe(5); // Mon 09:30 EST = Mon 14:30 UTC
});
