import {expect, test} from '@playwright/test';
import {selectTradingDate} from './backtesting-helpers';

test('the trading calendar follows each market’s available dates', async ({page}) => {
  await page.setViewportSize({width: 390, height: 844});
  await page.route('**/api/backtesting/sessions', async route => {
    if (route.request().method() !== 'GET') return route.continue();
    const response = await route.fetch();
    const listing = await response.json();
    listing.history.nq_one_second_days = [];
    listing.history.sample_day = '2025-01-06';
    listing.history.available_days = ['2025-01-06', '2025-02-03'];
    listing.history.instruments = [
      ...listing.history.instruments.filter(market => ['NQ', 'ES', 'MNQ'].includes(market.symbol)),
      {symbol: 'EURUSD', commission: 0, available_days: ['2025-01-07', '2025-02-04']},
      {symbol: 'GBPUSD', commission: 0, available_days: ['2025-01-06', '2025-02-04']},
      {symbol: 'XAUUSD', commission: 0, available_days: ['2025-02-04']},
    ];
    await route.fulfill({response, json: listing});
  });
  await page.goto('http://127.0.0.1:8119/backtesting');
  await page.getByRole('button', {name: 'New session', exact: true}).click();
  const setup = page.getByRole('dialog', {name: 'New backtesting session'});
  const market = setup.getByRole('combobox', {name: 'Trading market'});
  const open = setup.getByRole('button', {name: 'Open session', exact: true});
  const calendar = setup.getByRole('group', {name: 'Trading date', exact: true});
  await expect(calendar.getByRole('button', {name: '6 January 2025', exact: true})).toHaveAttribute('aria-pressed', 'true');
  await expect(calendar.getByRole('button', {name: '7 January 2025, no data', exact: true})).toBeDisabled();

  for (const name of ['ES · S&P 500 E-mini', 'MNQ · Nasdaq Micro', 'GBPUSD']) {
    await market.click();
    await setup.getByRole('option', {name, exact: true}).click();
    await expect(calendar.getByRole('button', {name: '6 January 2025', exact: true})).toHaveAttribute('aria-pressed', 'true');
  }

  await market.click();
  await setup.getByRole('option', {name: 'EURUSD', exact: true}).click();
  await expect(calendar.getByRole('button', {name: '4 February 2025', exact: true})).toHaveAttribute('aria-pressed', 'true');
  await calendar.getByRole('button', {name: 'Previous month'}).click();
  await expect(open).toBeDisabled();
  await expect(calendar.getByRole('button', {name: '6 January 2025, no data', exact: true})).toBeDisabled();
  await selectTradingDate(setup, '2025-01-07');
  await expect(open).toBeEnabled();
  expect(await calendar.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
  const dateEntry = calendar.getByLabel('UTC date or month');
  await dateEntry.fill('');
  await dateEntry.pressSequentially('2025-02-04');
  await expect(calendar.getByRole('button', {name: '4 February 2025', exact: true})).toHaveAttribute('aria-pressed', 'true');
  await dateEntry.fill('2025-01-06');
  await expect(calendar.getByRole('status')).toHaveText('This date has no replay data for this market.');
  await expect(open).toBeDisabled();

  await market.click();
  await setup.getByRole('option', {name: 'XAUUSD', exact: true}).click();
  await expect(calendar.getByRole('button', {name: 'Previous month'})).toBeDisabled();
  await expect(calendar.getByRole('button', {name: '4 February 2025', exact: true})).toHaveAttribute('aria-pressed', 'true');
});

test('month navigation and date selection keep the calendar in the same position', async ({page}) => {
  await page.setViewportSize({width: 1280, height: 1100});
  await page.route('**/api/backtesting/sessions', async route => {
    if (route.request().method() !== 'GET') return route.continue();
    const response = await route.fetch();
    const listing = await response.json();
    Object.assign(listing.history, {
      sample_day: '2025-01-06',
      available_days: ['2025-01-06', '2025-06-02'],
      nq_one_second_days: ['2025-01-06'],
    });
    await route.fulfill({response, json: listing});
  });
  await page.goto('http://127.0.0.1:8119/backtesting');
  await page.getByRole('button', {name: 'New session', exact: true}).click();
  const setup = page.getByRole('dialog', {name: 'New backtesting session'});
  const date = setup.getByLabel('UTC date or month');
  const next = setup.getByRole('button', {name: 'Next month'});
  await date.fill('2025-01');
  const initial = await next.boundingBox();
  const gridHeight = (await setup.getByRole('group', {name: 'January 2025', exact: true}).boundingBox()).height;
  for (const month of ['February', 'March', 'April', 'May', 'June']) {
    await page.mouse.click(initial.x + initial.width / 2, initial.y + initial.height / 2);
    const grid = setup.getByRole('group', {name: `${month} 2025`, exact: true});
    await expect(grid).toBeVisible();
    expect(Math.abs((await grid.boundingBox()).height - gridHeight)).toBeLessThan(1);
    expect(Math.abs((await next.boundingBox()).y - initial.y)).toBeLessThan(1);
  }
  await setup.getByRole('button', {name: '2 June 2025', exact: true}).click();
  await expect(date).toHaveValue('2025-06-02');
  await expect(setup.getByRole('button', {name: 'Open session'})).toBeEnabled();
  expect(Math.abs((await next.boundingBox()).y - initial.y)).toBeLessThan(1);
});
