import {existsSync} from 'node:fs';
import {expect, test} from '@playwright/test';

test('one-second NQ opens a trading session from the market dropdown', async ({page}) => {
  test.skip(!existsSync(new URL('../../data/private/nq-1s/2025-01-06.json.gz', import.meta.url)),
    'Requires the private NQ second archive.');
  await page.goto('http://127.0.0.1:8119/backtesting');
  await page.getByRole('button', {name: 'New session', exact: true}).click();
  const setup = page.getByRole('dialog', {name: 'New backtesting session'});
  await setup.getByRole('combobox', {name: 'Trading market'}).click();
  await setup.getByRole('option', {name: 'NQ · 1 sec'}).click();
  await setup.getByLabel('UTC date or month').fill('2025-07');
  await expect(setup.getByRole('button', {name: '1 July 2025, no data', exact: true})).toBeDisabled();
  await setup.getByLabel('UTC date or month').fill('2025-01');
  await setup.getByRole('button', {name: '6 January 2025', exact: true}).click();
  await setup.getByLabel('Start time (UTC)').fill('13:30:01');
  await setup.getByRole('button', {name: 'Open session', exact: true}).click();

  await expect(page.getByRole('status', {name: 'Chart status'})).toHaveText('Chart ready', {timeout: 15000});
  await expect(page.getByRole('group', {name: 'Chart timeframe'}).getByRole('button', {name: '1s', exact: true}))
    .toHaveAttribute('aria-pressed', 'true');
  const clock = page.getByLabel('Replay time', {exact: true});
  await expect(clock).toContainText('08:30:01');
  await page.getByRole('button', {name: 'Buy', exact: true}).click();
  await page.getByRole('button', {name: 'Next candle', exact: true}).click();
  await expect(clock).toContainText('08:30:02');
  await expect(page.locator('.bt-position-strip')).toContainText('LONG 1 NQ');
  await page.getByRole('link', {name: 'Back to sessions'}).click();
  await page.getByRole('article').filter({hasText: 'NQ · 1 sec · 2025-01-06'}).getByRole('button', {name: 'Resume'}).click();
  await expect(page.locator('.bt-position-strip')).toContainText('LONG 1 NQ', {timeout: 15000});
  await page.getByRole('group', {name: 'Chart timeframe'}).getByRole('button', {name: '5s', exact: true}).click();
  await expect(page.getByRole('status', {name: 'Chart status'})).toHaveText('Chart ready');
  await expect(page.locator('.bt-ohlc-sym')).toHaveText('NQ · 5s');
  await page.locator('.bt-position-strip').getByRole('button', {name: 'Close', exact: true}).click();
  await page.getByRole('button', {name: 'Close full position', exact: true}).click();
  await page.getByRole('button', {name: 'Next candle', exact: true}).click();
  await expect(page.locator('.bt-position-strip')).toHaveCount(0);

  const beforeJump = Date.parse(await clock.getAttribute('datetime'));
  await page.getByRole('combobox', {name: 'Replay step'}).click();
  await page.getByRole('option', {name: '15m step', exact: true}).click();
  await page.getByRole('button', {name: 'Next candle', exact: true}).click();
  const jump = Date.parse(await clock.getAttribute('datetime')) - beforeJump;
  expect(jump).toBeGreaterThan(895_000);
  expect(jump).toBeLessThanOrEqual(900_000);

  await page.getByRole('button', {name: 'Manage timeframes'}).click();
  const shortcuts = page.getByRole('dialog', {name: 'Your timeframes'});
  await expect(shortcuts.getByRole('checkbox', {name: '1s', exact: true})).toBeChecked();
  await shortcuts.getByLabel('Custom interval').fill('10');
  await shortcuts.getByRole('button', {name: 'Add timeframe'}).click();
  await shortcuts.getByRole('button', {name: 'Save timeframes'}).click();
  const timeframe = page.getByRole('group', {name: 'Chart timeframe'});
  await timeframe.getByRole('button', {name: '10s', exact: true}).click();
  await expect(page.locator('.bt-ohlc-sym')).toHaveText('NQ · 10s');
  await expect(page.getByRole('status', {name: 'Chart status'})).toHaveText('Chart ready');

  const id = new URL(page.url()).searchParams.get('session');
  const base = `http://127.0.0.1:8119/api/backtesting/sessions/${id}`;
  const saved = await (await page.request.get(base, {headers: {'X-Primus-Replay-Wire': 'columns-v1'}})).json();
  const midnight = Date.parse('2025-01-06T00:00:00Z');
  for (const interval of ['240', '1D', '1W', '1M', '10S']) {
    const history = await page.request.get(base + '/chart-history', {
      params: {root: 'NQ', timeframe: interval, cursor: saved.session.cursor, before: midnight, limit: 5},
    });
    expect(history.ok()).toBe(true);
    const result = await history.json();
    expect(result.bars).toHaveLength(5);
    expect(result.bars.at(-1).time).toBeLessThan(midnight);
  }
});
