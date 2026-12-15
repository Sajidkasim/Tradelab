import {expect, test} from '@playwright/test';

test('NQ second replay handles archive errors, unavailable dates, and candle gaps', async ({page}) => {
  const day = '2025-01-06';
  const start = Date.parse(`${day}T13:30:00Z`);
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.setViewportSize({width: 390, height: 844});
  await page.route('**/api/backtesting/sessions', async route => {
    const response = await route.fetch();
    const listing = await response.json();
    listing.history.nq_one_second = true;
    await route.fulfill({response, json: listing});
  });
  let datesAttempt = 0;
  await page.route('**/api/backtesting/nq-1s/dates', route => ++datesAttempt === 1
    ? route.fulfill({status: 503, json: {detail: 'Calendar temporarily unavailable.'}})
    : route.fulfill({json: {dates: [day, '2025-12-22']}}));
  await page.route(`**/api/backtesting/nq-1s/day/${day}`, route => route.fulfill({json: {
    day, contract: 'NQH5', source: 'native',
    bars: [0, 1, 5, 6].map(seconds => [start + seconds * 1000, 21000, 21001, 20999, 21000.25, 3]),
  }}));

  await page.goto('http://127.0.0.1:8119/backtesting');
  await page.getByRole('button', {name: 'NQ · 1 sec'}).click();
  const replay = page.getByRole('dialog', {name: 'NQ · 1 sec'});
  await expect(replay.getByRole('alert')).toHaveText('Calendar temporarily unavailable.');
  await replay.getByRole('button', {name: 'Retry dates'}).click();
  await replay.getByLabel('UTC month').fill('2025-07');
  await expect(replay.getByRole('button', {name: '1 July 2025, no data', exact: true})).toBeDisabled();
  await expect(replay.getByRole('button', {name: 'Open replay'})).toBeDisabled();

  await replay.getByLabel('UTC month').fill('2025-01');
  await replay.getByRole('button', {name: '6 January 2025', exact: true}).click();
  await replay.getByLabel('Start time (UTC)').fill('13:30:01');
  await replay.getByRole('button', {name: 'Open replay'}).click();
  await expect(replay.getByText('NQH5 · 6 January 2025', {exact: true})).toBeVisible();
  const quote = replay.locator('time');
  await expect(quote).toHaveText('13:30:01 UTC');
  const chart = replay.getByRole('img', {name: 'Revealed one-second NQ candles'});
  await expect(chart.locator('rect')).toHaveCount(2);
  await replay.getByRole('button', {name: 'Next candle'}).click();
  await expect(quote).toHaveText('13:30:05 UTC');
  await expect(replay.getByText(/previous 3s had no recorded candles/)).toBeVisible();
  const positions = await chart.locator('rect').evaluateAll(rects => rects.map(rect => Number(rect.getAttribute('x'))));
  expect(positions[2] - positions[1]).toBeCloseTo(4 * (positions[1] - positions[0]));
  expect(await replay.evaluate(element => element.scrollWidth <= element.clientWidth)).toBe(true);
  await replay.getByRole('button', {name: 'Play', exact: true}).click();
  await expect(quote).toHaveText('13:30:06 UTC');
  await expect(replay.getByRole('button', {name: 'Next candle'})).toBeDisabled();

  await replay.getByRole('button', {name: 'Change date'}).click();
  await replay.getByLabel('Start time (UTC)').fill('13:30:02');
  await replay.getByRole('button', {name: 'Open replay'}).click();
  await expect(replay.getByText('First recorded candle at or after your start time is 13:30:05 UTC.')).toBeVisible();
  await replay.getByRole('button', {name: 'Close', exact: true}).click();
  await page.getByRole('button', {name: 'New session', exact: true}).click();
  await expect(page.getByRole('dialog', {name: 'New backtesting session'})).toBeVisible();
  expect(errors).toEqual([]);
});
