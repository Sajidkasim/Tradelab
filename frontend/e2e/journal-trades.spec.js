import {test,expect} from '@playwright/test';
const origin='http://127.0.0.1:8119';
const day='2026-08-12';
async function choose(card,label,value){await card.getByRole('combobox',{name:label,exact:true}).click();await card.getByRole('option',{name:value,exact:true}).click()}

test('keeps a draft when autosave fails and loads only the open day and month', async ({page}) => {
  const day = '2030-08-09';
  const reads = [];
  page.on('request', request => {
    if (request.method() === 'GET' && request.url().includes('/api/journal')) reads.push(new URL(request.url()));
  });
  let failNextSave = true;
  await page.route(`**/api/journal/${day}`, route => {
    if (route.request().method() === 'PUT' && failNextSave) {
      failNextSave = false;
      return route.fulfill({status: 503, json: {detail: 'Temporary save failure.'}});
    }
    return route.continue();
  });
  await page.setViewportSize({width:390, height:760});
  await page.goto(`${origin}/journal?day=${day}`);
  const add = page.getByRole('button', {name: 'Add trade', exact: true});
  await expect(add).toBeInViewport({ratio:1});
  const tab = page.getByRole('tab', {name: /Before the session/});
  await tab.focus();
  await page.keyboard.press('ArrowRight');
  await expect(page.getByRole('tab', {name: /During the session/})).toBeFocused();
  await page.getByRole('button', {name: 'Expand', exact: true}).click();
  const editor = page.getByRole('dialog', {name: /Journal focus view/});
  const notes = editor.getByRole('textbox', {name: 'During the session (expanded)', exact: true});
  await notes.fill('Retain my draft.');
  const retry = editor.getByRole('button', {name: 'Retry save', exact: true});
  await expect(retry).toBeVisible({timeout: 8000});
  await expect(notes).toHaveValue('Retain my draft.');
  await retry.click();
  await expect(editor.getByRole('status')).toHaveText('Saved');
  await editor.getByRole('button', {name: 'Close expanded journal'}).click();
  await expect(page.getByText('Entry saved for this local preview.', {exact: true})).toBeVisible();
  await page.reload();
  await page.getByRole('tab', {name: /During the session/}).click();
  await expect(page.getByRole('textbox', {name: 'During the session', exact: true})).toHaveValue('Retain my draft.');
  expect(reads.some(url => url.pathname === '/api/journal')).toBe(false);
  expect(reads.some(url => url.pathname === '/api/journal/summary' && url.searchParams.get('month') === '2030-08')).toBe(true);
  expect(reads.some(url => url.pathname === `/api/journal/${day}`)).toBe(true);
});

test('offers a Journal backup and confirms the master reset with an email code', async ({page}) => {
  const scope = {entries: 2, trash: 1, accounts: 2, imports: 3, presets: 0, shared_accounts: 1};
  await page.route('**/api/journal/reset/preview', route => route.fulfill({json: {
    ...scope, available: true, email_hint: 'o…@example.com',
  }}));
  await page.route('**/api/journal/reset/send-code', route => route.fulfill({json: scope}));
  await page.route('**/api/journal/reset/confirm', route => {
    expect(route.request().postDataJSON()).toEqual({code: '012345', confirmation: 'DELETE JOURNAL'});
    return route.fulfill({json: {reset: true}});
  });
  await page.setViewportSize({width: 390, height: 760});
  await page.goto(`${origin}/journal`);
  await page.getByRole('button', {name: 'Master Journal reset', exact: true}).click();
  const dialog = page.getByRole('dialog', {name: 'Master Journal reset'});
  await expect(dialog.getByText(/2 active, 1 in trash/)).toBeVisible();
  await expect(dialog.getByRole('link', {name: 'Download full Journal backup'})).toHaveAttribute('href', '/api/journal/reset/backup');
  const confirm = dialog.getByRole('button', {name: 'Permanently reset Journal'});
  await expect(confirm).toHaveCount(0);
  await dialog.getByRole('button', {name: 'Email me a code'}).click();
  await expect(dialog.getByRole('status')).toContainText('o…@example.com');
  await expect(confirm).toBeDisabled();
  await dialog.getByLabel('Verification code').fill('012345');
  await expect(confirm).toBeDisabled();
  await dialog.getByLabel('Type DELETE JOURNAL').fill('DELETE JOURNAL');
  await confirm.click();
  await expect(dialog).toHaveCount(0);
  await expect(page.getByText('Journal reset complete.')).toBeVisible();
});

test('keeps trade actions in reach and saves changes to an existing trade',async({page})=>{
  await page.addInitScript(() => localStorage.setItem('primus_journal_autosave', 'false'));
  await page.goto(`${origin}/journal?day=2026-08-17`);
  await page.getByRole('button',{name:'Add trade',exact:true}).click();
  const card=page.getByRole('article',{name:'Journal trade 1',exact:true});
  const notes=card.getByRole('textbox',{name:'Trade notes',exact:true});
  const setup=card.getByRole('region',{name:'Setup and result'});
  await expect(setup.getByRole('combobox',{name:'Key level / PDA',exact:true})).toBeVisible();
  await expect(setup.getByRole('spinbutton',{name:'Profit / loss ($)',exact:true})).toBeVisible();
  await expect(card.locator('.pj-confirmation-details')).not.toHaveAttribute('open');
  await expect(card.getByRole('button',{name:'Scan chart',exact:true})).toHaveCount(0);
  await expect(page.getByRole('region',{name:'Session risk guard',exact:true})).toHaveCount(0);
  const actions=page.getByRole('group',{name:'Journal trade actions',exact:true});
  await notes.fill('Original notes');
  await actions.getByRole('button',{name:'Save trade',exact:true}).click();
  await expect(page.getByText('Entry saved for this local preview.',{exact:true})).toBeVisible();
  await expect(actions.getByRole('button',{name:'Save changes',exact:true})).toBeVisible();
  await page.reload();

  await card.getByRole('button',{name:/Edit trade/}).click();
  await expect(notes).toHaveValue('Original notes');
  await expect(setup.getByRole('spinbutton',{name:'Profit / loss ($)',exact:true})).toBeVisible();
  await expect(card.locator('.pj-confirmation-details')).not.toHaveAttribute('open');
  await notes.fill('Amended notes');
  await card.getByRole('button',{name:'Loss',exact:true}).click();
  const saveChanges=actions.getByRole('button',{name:'Save changes',exact:true});
  for(const width of [1440,390,320]){
    await page.setViewportSize({width,height:760});
    await card.getByRole('combobox',{name:'Market',exact:true}).evaluate(field => field.scrollIntoView({block:'center'}));
    await expect(saveChanges).toBeInViewport({ratio:1});
    await expect(actions.getByRole('button',{name:'Add trade',exact:true})).toBeInViewport({ratio:1});
    expect(await saveChanges.evaluate(button => {
      const {x,y,width,height}=button.getBoundingClientRect();
      return button.contains(document.elementFromPoint(x+width/2,y+height/2));
    })).toBe(true);
  }
  await saveChanges.click();
  await expect(page.getByText('Entry saved for this local preview.',{exact:true})).toBeVisible();
  await page.reload();

  await card.getByRole('button',{name:/Edit trade/}).click();
  await expect(notes).toHaveValue('Amended notes');
  await expect(card.getByRole('button',{name:'Loss',exact:true})).toHaveAttribute('aria-pressed','true');
  await expect(page.getByRole('article',{name:/Journal trade/})).toHaveCount(1);
});

test('daily Journal saves trade cards and charts, marks the calendar, browses history and adds one linked Lab trade',async({page},info)=>{
  await page.goto(`${origin}/journal?day=${day}`);
  await expect(page.getByRole('heading',{name:'12 August 2026',exact:true})).toBeVisible();
  const before=await (await page.request.get(`${origin}/api/trades`)).json();
  await page.getByRole('textbox',{name:'Before the session',exact:true}).fill('Wait for a reaction at the level.');
  await page.getByRole('button',{name:'Add trade',exact:true}).click();
  const card=page.getByRole('article',{name:'Journal trade 1',exact:true});
  await expect(card.getByRole('button',{name:'Not recorded',exact:true})).toHaveCount(0);
  await expect(card.locator('.pj-outcome button[aria-pressed=true]')).toHaveCount(0);
  await card.getByRole('button',{name:'Win',exact:true}).click();
  await card.locator('summary').getByText('Entry confirmations',{exact:true}).click();
  await card.getByRole('checkbox',{name:'SMT',exact:true}).check();
  await expect(card.locator('summary').getByText('1 selected',{exact:true})).toBeVisible();
  await choose(card,'Market','NQ');await choose(card,'Buy or sell','Buy');
  await choose(card,'Strategy','Displacement continuation');
  await card.getByRole('textbox',{name:'Trade notes',exact:true}).fill('Took the long after confirmation.');
  await card.getByLabel('Entry time',{exact:true}).fill('09:45');
  await choose(card,'Key level / PDA','FVG');
  await choose(card,'Key level timeframe','4H');
  await choose(card,'Entry timeframe','1m');
  await card.getByRole('spinbutton',{name:'Amount risked ($)',exact:true}).fill('50');
  await card.getByRole('spinbutton',{name:'Profit / loss ($)',exact:true}).fill('150');
  await card.getByLabel('Upload screenshot for trade 1',{exact:true}).setInputFiles('../assets/primus-compass.png');
  await expect(card.getByRole('button',{name:'Open screenshot 1',exact:true})).toBeVisible();
  await page.getByRole('button',{name:'Add trade',exact:true}).click();
  const second=page.getByRole('article',{name:'Journal trade 2',exact:true});
  await choose(second,'Market','NQ');await choose(second,'Buy or sell','Sell');await choose(second,'Strategy','Range reversal');
  await page.getByRole('tab',{name:/After the session/}).click();
  await page.getByRole('textbox',{name:'After the session',exact:true}).fill('My entries were patient. Keep the same process.');
  await page.getByRole('button',{name:'Save entry',exact:true}).first().click();
  await expect(page.getByRole('button',{name:'12 August 2026',exact:true})).toHaveClass(/has-entry/);
  expect(await (await page.request.get(`${origin}/api/trades`)).json()).toEqual(before);
  await page.reload();
  await expect(page.getByRole('article',{name:'Journal trade 2',exact:true})).toBeVisible();
  await card.locator('.pj-trade-summary').click();
  await expect(card.getByRole('button',{name:'Win',exact:true})).toHaveAttribute('aria-pressed','true');
  const confirmations = card.locator('.pj-confirmation-details > summary');
  await expect(confirmations).toContainText('1 selected');
  await confirmations.click();
  await expect(card.getByRole('checkbox',{name:'SMT',exact:true})).toBeChecked();
  await confirmations.click();
  await expect(card.getByRole('textbox',{name:'Trade notes',exact:true})).toHaveValue('Took the long after confirmation.');
  await expect(card.getByRole('spinbutton',{name:'Amount risked ($)',exact:true})).toHaveValue('50');
  await expect(card.getByRole('spinbutton',{name:'Profit / loss ($)',exact:true})).toHaveValue('150');
  await expect(card.getByRole('button',{name:'Open screenshot 1',exact:true})).toBeVisible();
  for(const width of [1440,768,390,320]){
    await page.setViewportSize({width,height:1000});
    expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
    await expect(page.getByRole('button',{name:'12 August 2026',exact:true})).toBeVisible();
    await page.screenshot({path:info.outputPath(`journal-trades-${width}.png`),fullPage:true});
  }
  await page.setViewportSize({width:1440,height:1000});
  await card.getByRole('button',{name:'Add to Strategy Lab',exact:true}).click();
  const dialog=page.getByRole('dialog',{name:'Add Journal trade to Strategy Lab',exact:true});
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole('checkbox',{name:'SMT',exact:true})).toBeChecked();
  await expect(dialog.getByRole('spinbutton',{name:'Net result ($)',exact:true})).toHaveValue('150');
  await expect(dialog.getByRole('spinbutton',{name:'Original risk ($)',exact:true})).toHaveValue('50');
  await dialog.getByRole('button',{name:'Save to Strategy Lab',exact:true}).click();
  await expect(dialog).toHaveCount(0);
  await expect(card.getByRole('link',{name:'Open in Lab',exact:true})).toBeVisible();
  const after=await (await page.request.get(`${origin}/api/trades`)).json();
  expect(after.length).toBe(before.length+1);
  await card.getByRole('link',{name:'Open in Lab',exact:true}).click();
  await expect(page.getByRole('link',{name:'Open this trade’s Journal entry',exact:true})).toBeVisible();
  await page.getByRole('link',{name:'Open this trade’s Journal entry',exact:true}).click();
  await expect(card.getByRole('textbox',{name:'Trade notes',exact:true})).toHaveValue('Took the long after confirmation.');
  await page.getByRole('button',{name:'13 August 2026',exact:true}).click();
  await expect(page.getByRole('article',{name:'Journal trade 1',exact:true})).toHaveCount(0);
  await page.getByRole('button',{name:'Edit entry 12 August 2026',exact:true}).click();
  await expect(page.getByRole('article',{name:'Journal trade 2',exact:true})).toBeVisible();
  await expect(page.getByRole('heading',{name:'12 August 2026',exact:true})).toBeFocused();
  await expect(page).toHaveURL(/day=2026-08-12/);
  await page.getByRole('tab',{name:/Before the session/}).click();
  const plan = page.getByRole('textbox',{name:'Before the session',exact:true});
  await plan.fill('Updated the plan after reviewing this past session.');
  await page.locator('#journal-entry').getByRole('button',{name:'Save entry',exact:true}).click();
  await expect(page.getByText(/Entry saved/)).toBeVisible();
  await page.reload();
  await expect(plan).toHaveValue('Updated the plan after reviewing this past session.');
  await expect(page.getByRole('article',{name:'Journal trade 2',exact:true})).toBeVisible();
});

test('Journal entry deletion is confirmed, reversible and leaves Lab trades alone',async({page})=>{
  await page.goto(`${origin}/journal?day=2026-09-15`);
  await page.getByRole('textbox',{name:'Before the session',exact:true}).fill('An entry to restore.');
  await page.getByRole('button',{name:'Save entry',exact:true}).first().click();
  await expect(page.getByText('Entry saved for this local preview.',{exact:true})).toBeVisible();
  const before=await (await page.request.get(`${origin}/api/trades`)).json();
  await page.getByRole('button',{name:'Delete journal entry',exact:true}).click();
  await page.getByRole('button',{name:'Keep entry',exact:true}).click();
  await expect(page.getByRole('textbox',{name:'Before the session',exact:true})).toHaveValue('An entry to restore.');
  await page.getByRole('button',{name:'Delete journal entry',exact:true}).click();
  await page.getByRole('dialog',{name:'Delete journal entry?',exact:true}).getByRole('button',{name:'Delete entry',exact:true}).click();
  await expect(page.getByRole('button',{name:'15 September 2026',exact:true})).not.toHaveClass(/has-entry/);
  await page.getByRole('button',{name:'Undo',exact:true}).click();
  await expect(page.getByRole('textbox',{name:'Before the session',exact:true})).toHaveValue('An entry to restore.');
  await page.getByRole('button',{name:'Delete journal entry',exact:true}).click();
  await page.getByRole('dialog',{name:'Delete journal entry?',exact:true}).getByRole('button',{name:'Delete entry',exact:true}).click();
  await page.reload();
  await page.getByRole('button',{name:'Deleted entries',exact:true}).click();
  await page.getByRole('dialog',{name:'Deleted entries',exact:true}).getByRole('button',{name:'Restore',exact:true}).click();
  await expect(page.getByRole('textbox',{name:'Before the session',exact:true})).toHaveValue('An entry to restore.');
  expect(await (await page.request.get(`${origin}/api/trades`)).json()).toEqual(before);
});

test('Lab Add trade protects notes and inputs from backdrop, Escape and Cancel',async({page})=>{
 await page.goto(`${origin}/lab#trades`);await page.getByRole('button',{name:'Add trade',exact:true}).click();
 const form=page.getByRole('dialog',{name:'Add trade',exact:true});
 await form.getByText('Timing & notes',{exact:true}).click();
 await form.getByRole('textbox',{name:'One useful observation',exact:true}).fill('Important notes that must not disappear.');
 let prompts=0;page.on('dialog',async dialog=>{prompts++;expect(dialog.message()).toContain('unsaved trade details and notes');await dialog.dismiss()});
 await page.keyboard.press('Escape');await expect(form).toBeVisible();await expect(form.getByRole('textbox',{name:'One useful observation',exact:true})).toHaveValue('Important notes that must not disappear.');
 await page.mouse.click(2,2);await expect(form).toBeVisible();
 await form.getByRole('button',{name:'Cancel',exact:true}).click();await expect(form).toBeVisible();expect(prompts).toBe(3);
 page.removeAllListeners('dialog');page.once('dialog',d=>d.accept());await form.getByRole('button',{name:'Close',exact:true}).click();await expect(form).toHaveCount(0);
 await page.getByRole('button',{name:'Add trade',exact:true}).click();await form.getByRole('button',{name:'Cancel',exact:true}).click();await expect(form).toHaveCount(0);
});

test('Journal-only grades persist and calendar dots follow whole-day P&L',async({page})=>{
 const resultDay='2026-09-18';await page.goto(`${origin}/journal?day=${resultDay}`);
 await page.getByRole('button',{name:'Add trade',exact:true}).click();const card=page.getByRole('article',{name:'Journal trade 1',exact:true});await choose(card,'Setup grade','A+ setup');
 await card.getByRole('spinbutton',{name:'Profit / loss ($)',exact:true}).fill('100');
 await page.getByRole('button',{name:'Save entry',exact:true}).first().click();const calendar=page.getByRole('button',{name:'18 September 2026',exact:true});await expect(calendar.locator('.pj-day-dot.win')).toBeVisible();await expect(page.getByLabel('Day profit and loss')).toContainText('$100.00');
 await page.reload();await card.locator('.pj-trade-summary').click();await expect(card.getByRole('combobox',{name:'Setup grade',exact:true})).toHaveText('A+ setup');
 await page.getByRole('button',{name:'Add trade',exact:true}).click();const second=page.getByRole('article',{name:'Journal trade 2',exact:true});await choose(second,'Setup grade','B setup');await second.getByRole('spinbutton',{name:'Profit / loss ($)',exact:true}).fill('-150');
 await page.getByRole('button',{name:'Save entry',exact:true}).first().click();await expect(calendar.locator('.pj-day-dot.loss')).toBeVisible();await expect(page.getByLabel('Day profit and loss')).toContainText('-$50.00');
 await second.getByRole('spinbutton',{name:'Profit / loss ($)',exact:true}).fill('-100');await page.getByRole('button',{name:'Save entry',exact:true}).first().click();await expect(calendar.locator('.pj-day-dot.breakeven')).toBeVisible();
 await second.getByRole('spinbutton',{name:'Profit / loss ($)',exact:true}).fill('');await page.getByRole('button',{name:'Save entry',exact:true}).first().click();await expect(calendar.locator('.pj-day-dot')).toHaveCount(0);await expect(page.getByLabel('Day profit and loss')).toContainText('incomplete');
});
