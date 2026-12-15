import React, {useMemo} from 'react';
import {Button, Field} from './components';

const utcDay = new Intl.DateTimeFormat('en-GB', {dateStyle: 'long', timeZone: 'UTC'});
const utcMonth = new Intl.DateTimeFormat('en-GB', {month: 'long', year: 'numeric', timeZone: 'UTC'});

function moveMonth(month, offset) {
  const date = new Date(`${month}-01T00:00:00Z`);
  date.setUTCMonth(date.getUTCMonth() + offset);
  return date.toISOString().slice(0, 7);
}

export default function NqSecondDatePicker({dates, month, setMonth, day, selectDate}) {
  const available = useMemo(() => new Set(dates), [dates]);
  const first = new Date(`${month}-01T00:00:00Z`);
  const leading = first.getUTCDay();
  const count = new Date(`${moveMonth(month, 1)}-01T00:00:00Z`).getTime() - first.getTime();
  const days = count / 86400000;
  return <div className="bt-second-date-picker">
    <div className="bt-second-toolbar">
      <Button type="button" aria-label="Previous month" disabled={month <= dates[0].slice(0, 7)}
        onClick={() => setMonth(moveMonth(month, -1))}>←</Button>
      <Field label="UTC month"><input type="month" value={month} min={dates[0].slice(0, 7)}
        max={dates.at(-1).slice(0, 7)} onChange={event => {
          const value = event.target.value;
          if (/^\d{4}-\d{2}$/.test(value) && value >= dates[0].slice(0, 7) && value <= dates.at(-1).slice(0, 7)) setMonth(value);
        }}/></Field>
      <Button type="button" aria-label="Next month" disabled={month >= dates.at(-1).slice(0, 7)}
        onClick={() => setMonth(moveMonth(month, 1))}>→</Button>
    </div>
    <div className="bt-second-calendar" role="group" aria-label={utcMonth.format(first)}>
      {['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].map(label => <small key={label}>{label}</small>)}
      {Array.from({length: leading}, (_, index) => <span key={`blank-${index}`}/>)}
      {Array.from({length: days}, (_, index) => {
        const key = `${month}-${String(index + 1).padStart(2, '0')}`;
        const exists = available.has(key);
        const label = utcDay.format(new Date(`${key}T00:00:00Z`));
        return <button type="button" key={key} disabled={!exists} aria-pressed={day === key}
          aria-label={exists ? label : `${label}, no data`} onClick={() => selectDate(key)}>{index + 1}</button>;
      })}
    </div>
    <small>Greyed-out dates have no usable one-second replay data.</small>
  </div>;
}
