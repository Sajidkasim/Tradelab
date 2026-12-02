import {expect, test} from 'vitest';
import {realisedR} from './journalTradeMetrics';

test('realised R uses net P&L and original risk, including flat and loss results', () => {
  expect(realisedR(140,100)).toBe(1.4);
  expect(realisedR(-40,100)).toBe(-.4);
  expect(realisedR(0,100)).toBe(0);
  expect(realisedR(null,100)).toBeNull();
  expect(realisedR(140,0)).toBeNull();
});
