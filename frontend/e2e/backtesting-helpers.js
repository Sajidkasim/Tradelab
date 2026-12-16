const utcDate = new Intl.DateTimeFormat('en-GB', {dateStyle: 'long', timeZone: 'UTC'});

export async function selectTradingDate(scope, day) {
  const calendar = scope.getByRole('group', {name: 'Trading date', exact: true});
  const month = calendar.getByLabel('UTC date or month');
  if (!(await month.inputValue()).startsWith(day.slice(0, 7))) await month.fill(day.slice(0, 7));
  await calendar.getByRole('button', {
    name: utcDate.format(new Date(`${day}T00:00:00Z`)), exact: true,
  }).click();
}

export async function newMinuteSession(page) {
  await page.getByRole('button',{name:'New session',exact:true}).click();
  await page.getByRole("dialog",{name:"New backtesting session"}).waitFor();
  const minutes=page.getByRole('checkbox',{name:'Use minute data only for market switching'});
  if(await minutes.count())await minutes.check();
}
