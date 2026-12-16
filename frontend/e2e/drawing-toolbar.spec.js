import {test,expect} from '@playwright/test';
test('favorite bar moves and persists while original Vela pivot settings are restored',async({page})=>{
 await page.goto('http://127.0.0.1:8119/backtesting');await page.getByRole('button',{name:'New session',exact:true}).click();await page.getByRole('button',{name:'Open session',exact:true}).click();await expect(page.getByRole('status',{name:'Chart status',exact:true})).toHaveText('Chart ready',{timeout:15000});
 await expect(page.getByRole('button',{name:'Drawing templates',exact:true})).toHaveCount(0);
 await page.getByRole('button',{name:'Drawing favorites',exact:true}).click();const menu=page.getByRole('dialog',{name:'Favorite tools',exact:true});await menu.getByLabel('Text',{exact:true}).check();await menu.getByRole('button',{name:'Close',exact:true}).click();const bar=page.getByRole('toolbar',{name:'Favorite drawing tools'});await expect(bar.getByRole('button',{name:'Text',exact:true})).toBeVisible();const handle=bar.getByRole('button',{name:'Move favorites bar'});await handle.focus();await page.keyboard.press('ArrowRight');await page.keyboard.press('ArrowDown');await page.getByRole('button',{name:'Save session',exact:true}).click();await expect.poll(async()=>{const sid=new URL(page.url()).searchParams.get('session');return (await (await page.request.get(`http://127.0.0.1:8119/api/backtesting/sessions/${sid}/layouts`)).json()).layout.favoriteBarPosition}).toEqual({x:80,y:80});await page.reload();await expect(bar).toHaveCSS('left','80px');
 await page.getByRole('button',{name:'Indicators',exact:true}).click();await page.getByLabel('Find an indicator').fill('Pivot Points Standard');await page.getByRole('button',{name:'Add Pivot Points Standard',exact:true}).click();await page.getByLabel('Find an indicator').fill('');await page.getByRole('button',{name:'Settings for Pivot Points Standard',exact:true}).click();await expect(page.getByText('Number of periods back',{exact:true})).toHaveCount(0);await expect(page.getByText('Pivots Timeframe',{exact:true})).toBeVisible();
});

test('drawing settings auto-save on outside click, stay open when dragging out, and revert on Escape',async({page})=>{
 await page.goto('http://127.0.0.1:8119/backtesting');
 await page.getByRole('button',{name:'New session',exact:true}).click();
 await page.getByRole('button',{name:'Open session',exact:true}).click();
 await expect(page.getByRole('status',{name:'Chart status',exact:true})).toHaveText('Chart ready',{timeout:15000});

 const chart=page.locator('.replay-chart');
 const box=await chart.boundingBox();
 const lineY=Math.round(box.height*0.45);
 await page.getByRole('button',{name:'Lines',exact:true}).click();
 await chart.click({position:{x:240,y:lineY}});
 await chart.click({position:{x:480,y:lineY}});
 await page.getByRole('button',{name:'Select drawings',exact:true}).click();

 // Open settings: defaults straight to the Text tab (auto-focused) and auto-saves on outside click.
 await chart.dblclick({position:{x:360,y:lineY}});
 const dialog=page.getByRole('dialog',{name:'Line',exact:true});
 await expect(dialog).toBeVisible();
 await expect(dialog.getByRole('tab',{name:'Text'})).toHaveAttribute('aria-selected','true');
 await expect(dialog.getByLabel('Drawing text',{exact:true})).toBeFocused();
 await dialog.getByLabel('Drawing text',{exact:true}).fill('PDL Auto');
 await page.mouse.click(20,20);
 await expect(dialog).toBeHidden();

 // Reopen and confirm text persisted, then verify Escape reverts edits.
 await chart.dblclick({position:{x:360,y:lineY}});
 await expect(dialog).toBeVisible();
 await expect(dialog.getByLabel('Drawing text',{exact:true})).toHaveValue('PDL Auto');
 await dialog.getByLabel('Drawing text',{exact:true}).fill('Discard Me');
 await page.keyboard.press('Escape');
 await expect(dialog).toBeHidden();

 // Reopen: still 'PDL Auto'. Dragging out of the textarea onto the backdrop must NOT close it.
 await chart.dblclick({position:{x:360,y:lineY}});
 await expect(dialog).toBeVisible();
 const textarea=dialog.getByLabel('Drawing text',{exact:true});
 await expect(textarea).toHaveValue('PDL Auto');
 await textarea.fill('Drag Safe');
 const areaBox=await textarea.boundingBox();
 await page.mouse.move(areaBox.x+20,areaBox.y+15);
 await page.mouse.down();
 await page.mouse.move(20,20,{steps:4});
 await page.mouse.up();
 await expect(dialog).toBeVisible();

 // Save as a named template, then click outside to save 'Drag Safe'.
 await dialog.getByRole('combobox',{name:'Template'}).click();
 await page.getByRole('option',{name:'Save as…',exact:true}).click();
 await dialog.getByLabel('Template name').fill('PDH Quick');
 await dialog.getByRole('button',{name:'Save template',exact:true}).click();
 await expect(dialog.getByLabel('Template name')).toHaveCount(0);
 await page.mouse.click(20,20);
 await expect(dialog).toBeHidden();

 // Right-click line -> hover Templates opens the side flyout submenu without clicking!
 await chart.click({button:'right',position:{x:360,y:lineY}});
 const menu=page.getByRole('menu',{name:'Drawing actions',exact:true});
 await expect(menu).toBeVisible();
 await menu.getByRole('menuitem',{name:'Templates'}).hover();
 const flyout=page.getByRole('menu',{name:'Templates',exact:true});
 await expect(flyout).toBeVisible();
 await expect(flyout.getByRole('menuitem',{name:'PDH Quick',exact:true})).toBeVisible();
 await flyout.getByRole('menuitem',{name:'PDH Quick',exact:true}).click();
 await expect(menu).toBeHidden();
 await expect(flyout).toBeHidden();
});

test('drawings stay synced across multi-pane charts showing the same market',async({page})=>{
 await page.goto('http://127.0.0.1:8119/backtesting');
 await page.getByRole('button',{name:'New session',exact:true}).click();
 await page.getByRole('button',{name:'Side by side',exact:true}).click();
 await page.getByRole('button',{name:'Open session',exact:true}).click();
 const panes=page.locator('.bt-chart-pane');
 await expect(panes).toHaveCount(2);
 await expect(page.getByRole('status',{name:'Chart status',exact:true})).toHaveText(['Chart ready','Chart ready'],{timeout:15000});

 // Set both panes to the same market (NQ) if the secondary pane defaulted to ES.
 const secondaryPane=panes.nth(1);
 await secondaryPane.click({position:{x:20,y:20}});
 const marketSelect=page.getByRole('combobox',{name:'Market'});
 if(await marketSelect.count()){
  if((await marketSelect.textContent())?.trim()!=='NQ'){
   await marketSelect.click();
   await page.getByRole('option',{name:'NQ',exact:true}).click();
  }
 }

 // Switch primary pane to 5m and draw a horizontal line on primary.
 const primaryPane=panes.nth(0);
 await primaryPane.click({position:{x:20,y:20}});
 const primaryChart=primaryPane.locator('.replay-chart');
 const box=await primaryChart.boundingBox();
 const lineY=Math.round(box.height*0.4);
 await page.getByRole('button',{name:'Lines',exact:true}).click();
 await primaryChart.click({position:{x:140,y:lineY}});
 await primaryChart.click({position:{x:300,y:lineY}});
 await page.getByRole('button',{name:'Select drawings',exact:true}).click();

 // Save and verify both primary and secondary persisted the exact same synced drawing!
 await page.getByRole('button',{name:'Save session',exact:true}).click();
 const sid=new URL(page.url()).searchParams.get('session');
 await expect.poll(async()=>{
  const saved=await (await page.request.get(`http://127.0.0.1:8119/api/backtesting/sessions/${sid}/layouts`)).json();
  const primaryIds=Object.values(saved.layout?.drawings||{}).flatMap(doc=>doc.drawings||[]).map(d=>d.id);
  const secondaryIds=Object.values(saved.layout_secondary?.drawings||{}).flatMap(doc=>doc.drawings||[]).map(d=>d.id);
  return {primaryIds,secondaryIds};
 },{timeout:15000}).toMatchObject({primaryIds:[expect.any(String)],secondaryIds:[expect.any(String)]});
 const saved=await (await page.request.get(`http://127.0.0.1:8119/api/backtesting/sessions/${sid}/layouts`)).json();
 const primaryIds=Object.values(saved.layout.drawings).flatMap(doc=>doc.drawings).map(d=>d.id);
 const secondaryIds=Object.values(saved.layout_secondary.drawings).flatMap(doc=>doc.drawings).map(d=>d.id);
 expect(secondaryIds).toEqual(primaryIds);
});
