import React, {useId, useMemo, useState} from 'react';
import {Button} from './components';

const utcDay = new Intl.DateTimeFormat('en-GB', {dateStyle: 'long', timeZone: 'UTC'});
const utcMonth = new Intl.DateTimeFormat('en-GB', {month: 'long', year: 'numeric', timeZone: 'UTC'});

function moveMonth(month, offset) {
  const date = new Date(`${month}-01T00:00:00Z`);
  date.setUTCMonth(date.getUTCMonth() + offset);
  return date.toISOString().slice(0, 7);
}

export default function BacktestingDatePicker({dates, secondDates, month, setMonth, day, selectDate}) {
  const inputId = useId();
  const available = useMemo(() => new Set(dates), [dates]);
  const [draft, setDraft] = useState(null);
  const [dateError, setDateError] = useState('');
  if (!dates.length) return <p className="bt-session-note">No replay dates are available for this market.</p>;
  const firstMonth = dates[0].slice(0, 7);
  const lastMonth = dates.at(-1).slice(0, 7);
  month = month && month >= firstMonth && month <= lastMonth ? month : lastMonth;
  const first = new Date(`${month}-01T00:00:00Z`);
  const leading = first.getUTCDay();
  const count = new Date(`${moveMonth(month, 1)}-01T00:00:00Z`).getTime() - first.getTime();
  const days = count / 86400000;
  function browseMonth(nextMonth) {
    setDraft(null);
    setDateError('');
    setMonth(nextMonth);
  }
  function chooseDate(value) {
    setDraft(null);
    setDateError('');
    selectDate(value);
  }
  function editDate(value) {
    setDraft(value);
    setDateError('');
    const entry = value.trim();
    const match = /^(\d{4}-(?:0[1-9]|1[0-2]))(?:-\d{2})?$/.exec(entry);
    if (!match) {
      selectDate('');
      return;
    }
    const targetMonth = match[1];
    if (targetMonth < firstMonth || targetMonth > lastMonth) {
      selectDate('');
      setDateError('Choose a month within this market’s archive.');
      return;
    }
    setMonth(targetMonth);
    if (entry.length === 7) {
      selectDate('');
    } else if (available.has(entry)) {
      chooseDate(entry);
    } else {
      selectDate('');
      setDateError('This date has no replay data for this market.');
    }
  }
  return <div className="bt-date-picker" role="group" aria-label="Trading date">
    <div className="field bt-date-field">
      <label htmlFor={inputId}>UTC date or month</label>
      <div className="bt-date-toolbar">
        <Button type="button" aria-label="Previous month" disabled={month <= firstMonth}
          onClick={() => browseMonth(moveMonth(month, -1))}>←</Button>
        <input id={inputId} type="text" placeholder="YYYY-MM-DD or YYYY-MM" autoComplete="off" spellCheck={false} maxLength={10}
          value={draft ?? (day || month)} aria-invalid={Boolean(dateError)}
          onChange={event => editDate(event.target.value)}
          onKeyDown={event => {
            if (event.key !== 'Enter') return;
            event.preventDefault();
            if (!day && draft && !dateError && draft !== month) setDateError('Enter YYYY-MM-DD or YYYY-MM.');
          }}/>
        <Button type="button" aria-label="Next month" disabled={month >= lastMonth}
          onClick={() => browseMonth(moveMonth(month, 1))}>→</Button>
      </div>
    </div>
    <div className="bt-date-calendar" role="group" aria-label={utcMonth.format(first)}>
      {['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].map(label => <small key={label}>{label}</small>)}
      {Array.from({length: leading}, (_, index) => <span key={`blank-${index}`}/>)}
      {Array.from({length: 42 - leading}, (_, index) => {
        if (index >= days) return <span key={`trailing-${index}`} aria-hidden="true"/>;
        const key = `${month}-${String(index + 1).padStart(2, '0')}`;
        const exists = available.has(key);
        const label = utcDay.format(new Date(`${key}T00:00:00Z`));
        const minuteOnly = exists && secondDates && !secondDates.has(key);
        return <button type="button" key={key} className={minuteOnly?'bt-minute-date':undefined}
          title={exists && secondDates ? (minuteOnly?'1 minute and higher':'1 second and higher') : undefined} disabled={!exists} aria-pressed={day === key}
          aria-label={exists ? label : `${label}, no data`} onClick={() => chooseDate(key)}>{index + 1}</button>;
      })}
    </div>
    {secondDates&&<small>• Minute only · Other available dates include seconds.</small>}
    <small className="bt-date-message" role={dateError?'status':undefined}>
      {dateError || 'Greyed-out dates have no replay data for this market.'}
    </small>
  </div>;
}
