const utcDate = new Intl.DateTimeFormat('en-GB', {dateStyle: 'long', timeZone: 'UTC'});

export async function selectTradingDate(scope, day) {
  const calendar = scope.getByRole('group', {name: 'Trading date', exact: true});
  const month = calendar.getByLabel('UTC date or month');
  if (!(await month.inputValue()).startsWith(day.slice(0, 7))) await month.fill(day.slice(0, 7));
  await calendar.getByRole('button', {
    name: utcDate.format(new Date(`${day}T00:00:00Z`)), exact: true,
  }).click();
}
