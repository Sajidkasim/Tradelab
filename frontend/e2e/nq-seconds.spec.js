import {existsSync} from 'node:fs';
import {expect, test} from '@playwright/test';

test('one-second NQ opens a trading session from the market dropdown', async ({page}) => {
  test.skip(!existsSync(new URL('../../data/private/nq-1s/2025-01-06.json.gz', import.meta.url)),
    'Requires the private NQ second archive.');
  await page.goto('http://127.0.0.1:8119/backtesting');
  await page.getByRole('button', {name: 'New session', exact: true}).click();
  const setup = page.getByRole('dialog', {name: 'New backtesting session'});
  await setup.getByRole('combobox', {name: 'Trading market'}).click();
  await setup.getByRole('option', {name: 'NQ · Nasdaq E-mini'}).click();
  await setup.getByLabel('UTC date or month').fill('2025-07');
  await expect(setup.getByRole('button', {name: '1 July 2025', exact: true})).toHaveClass(/bt-minute-date/);
  await setup.getByLabel('UTC date or month').fill('2025-01');
  await setup.getByRole('button', {name: '6 January 2025', exact: true}).click();
  await setup.getByLabel('Start time (UTC)').fill('13:30:01');
  await setup.getByRole('button', {name: 'Open session', exact: true}).click();

  await expect(page.getByRole('status', {name: 'Chart status'})).toHaveText('Chart ready', {timeout: 15000});
  await expect(page.getByRole('group', {name: 'Chart timeframe'}).getByRole('button', {name: '1m', exact: true}))
    .toHaveAttribute('aria-pressed', 'true');
  const clock = page.getByLabel('Replay time', {exact: true});
  await expect(clock).toContainText('08:30:01');
  await page.getByRole('button', {name: 'Buy', exact: true}).click();
  await page.getByRole('button', {name: 'Next candle', exact: true}).click();
  await expect(clock).toContainText('08:30:02');
  await expect(page.locator('.bt-position-strip')).toContainText('LONG 1 NQ');
  await page.getByRole('link', {name: 'Back to sessions'}).click();
  await page.getByRole('article').filter({hasText: 'NQ · 2025-01-06'}).getByRole('button', {name: 'Resume'}).click();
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

test('MNQ automatically moves from 15s to 1m and restores 15s after a missing date',async({page})=>{
  test.skip(!existsSync(new URL('../../data/private/nq-1s/2024-09-17.json.gz',import.meta.url)),
    'Requires the private NQ second archive.');
  test.setTimeout(60000);
  const errors=[];
  page.on('pageerror',error=>errors.push(error.message));
  page.on('response',response=>{if(response.url().includes('/api/backtesting/')&&response.status()>=400)errors.push(response.url())});
  await page.goto('http://127.0.0.1:8119/backtesting');
  await page.getByRole('button',{name:'New session',exact:true}).click();
  const setup=page.getByRole('dialog',{name:'New backtesting session'});
  await setup.getByRole('combobox',{name:'Trading market'}).click();
  await setup.getByRole('option',{name:'MNQ · Nasdaq Micro'}).click();
  await setup.getByLabel('UTC date or month').fill('2024-09-17');
  await setup.getByLabel('Start time (UTC)').fill('23:59:00');
  await setup.getByRole('button',{name:'Side by side'}).click();
  await setup.getByRole('button',{name:'Open session'}).click();
  const primary=page.locator('[data-pane-id="primary"]');
  const secondary=page.locator('[data-pane-id="secondary"]');
  const ready=()=>expect(primary.getByRole('status',{name:'Chart status'})).toHaveText('Chart ready',{timeout:15000});
  await ready();
  const tf=page.getByRole('group',{name:'Chart timeframe'});
  await secondary.locator('.bt-pane-tag').click();
  await tf.getByRole('button',{name:'5m',exact:true}).click();
  await expect(secondary.getByRole('status',{name:'Chart status'})).toHaveText('Chart ready');
  await primary.locator('.bt-pane-tag').click();
  await tf.getByRole('button',{name:'15s',exact:true}).click();
  await ready();
  await page.getByRole('combobox',{name:'Replay step'}).click();
  await page.getByRole('option',{name:'1h step',exact:true}).click();
  const next=page.getByRole('button',{name:'Next candle',exact:true});
  await next.click();
  await next.click();
  await expect(tf.getByRole('button',{name:'1m',exact:true})).toHaveAttribute('aria-pressed','true');
  await ready();
  await expect(tf.getByRole('button',{name:'15s',exact:true})).toHaveCount(0);
  await expect(primary.getByLabel('Replay time',{exact:true})).toHaveAttribute('datetime',/^2024-09-18T00:01/);
  await Promise.all([page.waitForResponse(r=>r.url().endsWith("/layout?pane=primary&defaults=true")),page.getByRole("button",{name:"Save session",exact:true}).click()]);
  await page.reload();
  await page.getByRole("combobox",{name:"Replay step"}).click();
  await page.getByRole("option",{name:"1h step",exact:true}).click();
  await ready();
  for(let i=0;i<26 && !await tf.getByRole('button',{name:'15s',exact:true}).count();i++)await next.click();
  await expect(tf.getByRole('button',{name:'15s',exact:true})).toHaveAttribute('aria-pressed','true');
  await ready();
  await expect(primary.getByLabel('Replay time',{exact:true})).toHaveAttribute('datetime',/^2024-09-19/);
  await expect(secondary.locator('.bt-pane-tag')).toContainText('NQ · 5m');
  expect(errors).toEqual([]);
});

test('same-symbol chart layouts keep seconds available, independent intervals and saved panes', async ({page}) => {
  test.skip(!existsSync(new URL('../../data/private/nq-1s/2026-11-02.json.gz', import.meta.url)),
    'Requires a private second-only archive day.');
  await page.goto('http://127.0.0.1:8119/backtesting');
  await page.getByRole('button', {name: 'New session', exact: true}).click();
  const setup = page.getByRole('dialog', {name: 'New backtesting session'});
  await setup.getByLabel('UTC date or month').fill('2026-11-02');
  await setup.getByRole('button', {name: 'Side by side'}).click();
  await expect(setup.getByRole('button', {name: '2 November 2026', exact: true})).toHaveAttribute('aria-pressed', 'true');
  await setup.getByRole('button', {name: 'Open session'}).click();

  const pane = id => page.locator(`[data-pane-id="${id}"]`);
  const interval = page.getByRole('group', {name: 'Chart timeframe'});
  const layout = page.getByRole('group', {name: 'Chart layout'});
  for (const id of ['primary', 'secondary']) {
    await expect(pane(id).getByRole('status', {name: 'Chart status'})).toHaveText('Chart ready');
    await expect(pane(id).locator('.bt-pane-tag')).toContainText('NQ · 1m');
  }
  await layout.getByRole('button', {name: 'Toggle three charts'}).click();
  await expect(pane('tertiary').getByRole('status', {name: 'Chart status'})).toHaveText('Chart ready');
  await pane('secondary').locator('.bt-pane-tag').click();
  await interval.getByRole('button', {name: '15s', exact: true}).click();
  await expect(pane('secondary').getByRole('status', {name: 'Chart status'})).toHaveText('Chart ready');
  await expect(pane('secondary').locator('.bt-pane-tag')).toContainText('NQ · 15s');
  await expect(pane('primary').locator('.bt-pane-tag')).toContainText('NQ · 1m');
  await expect(pane('tertiary').locator('.bt-pane-tag')).toContainText('NQ · 1m');

  await page.getByRole('button', {name: 'Save session', exact: true}).click();
  const path = new URL(page.url());
  const sid = path.searchParams.get('session');
  await expect.poll(async () => {
    const {layout, layout_secondary} = await (await page.request.get(`${path.origin}/api/backtesting/sessions/${sid}/layouts`)).json();
    return [layout.chartGroup?.paneCount, layout_secondary.timeframe];
  }).toEqual([3, '15S']);
  await page.reload();
  await expect(pane('tertiary').getByRole('status', {name: 'Chart status'})).toHaveText('Chart ready');
  await expect(pane('secondary').locator('.bt-pane-tag')).toContainText('NQ · 15s');
});

test('futures sessions show the active contract badge and toggleable rollover marker', async ({page}, testInfo) => {
  test.skip(!existsSync(new URL('../../data/private/replay-index.db', import.meta.url)),
    'Requires the private minute replay index.');
  await page.goto('http://127.0.0.1:8119/backtesting');
  await page.getByRole('button', {name: 'New session', exact: true}).click();
  const setup = page.getByRole('dialog', {name: 'New backtesting session'});
  await setup.getByRole('combobox', {name: 'Trading market'}).click();
  await setup.getByRole('option', {name: 'NQ · Nasdaq E-mini'}).click();
  await setup.getByLabel('UTC date or month').fill('2025-12-16');
  await setup.getByLabel('Start time (UTC)').fill('00:23');
  await setup.getByRole('button', {name: 'Open session', exact: true}).click();

  await expect(page.getByRole('status', {name: 'Chart status'})).toHaveText('Chart ready', {timeout: 15000});
  await expect(page.locator('.bt-contract-tag')).toHaveText('NQH6');
  await page.getByRole('group', {name: 'Chart timeframe'}).getByRole('button', {name: '1h', exact: true}).click();
  await expect(page.locator('.bt-ohlc-sym')).toHaveText('NQ · 1h');
  await expect(page.getByRole('status', {name: 'Chart status'})).toHaveText('Chart ready', {timeout: 15000});

  const markers = page.getByLabel('Contract rollover markers', {exact: true});
  await expect(markers).toBeVisible();
  await expect(markers).toContainText('Roll NQZ5 → NQH6 (+249)');
  await page.waitForTimeout(200);
  await expect(markers).toBeVisible();
  await page.screenshot({path: testInfo.outputPath('dec-2025-rollover-marker.png')});

  await page.getByRole('button', {name: 'Chart settings', exact: true}).click();
  const settings = page.getByRole('dialog', {name: 'Chart settings', exact: true});
  await settings.getByText('Symbol', {exact: true}).click();
  await settings.getByText('Contract roll markers', {exact: true}).locator('..').getByRole('switch').click();
  await expect(markers).toHaveCount(0);
  await page.keyboard.press('Escape');
});
