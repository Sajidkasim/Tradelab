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

 // Open settings, edit text, and click outside the dialog -> auto-saves without clicking OK.
 await chart.dblclick({position:{x:360,y:lineY}});
 const dialog=page.getByRole('dialog',{name:'Line',exact:true});
 await expect(dialog).toBeVisible();
 await dialog.getByRole('tab',{name:'Text'}).click();
 await dialog.getByLabel('Drawing text',{exact:true}).fill('PDL Auto');
 await page.mouse.click(20,20);
 await expect(dialog).toBeHidden();

 // Reopen and confirm text persisted, then verify Escape reverts edits.
 await chart.dblclick({position:{x:360,y:lineY}});
 await expect(dialog).toBeVisible();
 await dialog.getByRole('tab',{name:'Text'}).click();
 await expect(dialog.getByLabel('Drawing text',{exact:true})).toHaveValue('PDL Auto');
 await dialog.getByLabel('Drawing text',{exact:true}).fill('Discard Me');
 await page.keyboard.press('Escape');
 await expect(dialog).toBeHidden();

 // Reopen: still 'PDL Auto'. Dragging out of the textarea onto the backdrop must NOT close it.
 await chart.dblclick({position:{x:360,y:lineY}});
 await expect(dialog).toBeVisible();
 await dialog.getByRole('tab',{name:'Text'}).click();
 const textarea=dialog.getByLabel('Drawing text',{exact:true});
 await expect(textarea).toHaveValue('PDL Auto');
 await textarea.fill('Drag Safe');
 const areaBox=await textarea.boundingBox();
 await page.mouse.move(areaBox.x+20,areaBox.y+15);
 await page.mouse.down();
 await page.mouse.move(20,20,{steps:4});
 await page.mouse.up();
 await expect(dialog).toBeVisible();

 // Intentional click outside now saves 'Drag Safe'.
 await page.mouse.click(20,20);
 await expect(dialog).toBeHidden();
 await chart.dblclick({position:{x:360,y:lineY}});
 await dialog.getByRole('tab',{name:'Text'}).click();
 await expect(dialog.getByLabel('Drawing text',{exact:true})).toHaveValue('Drag Safe');
});
