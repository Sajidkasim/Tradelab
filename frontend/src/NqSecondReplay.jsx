import React, {useEffect, useMemo, useState} from 'react';
import {api} from './api';
import {Button, Field, Modal, Notice} from './components';

const utcDay = new Intl.DateTimeFormat('en-GB', {dateStyle: 'long', timeZone: 'UTC'});
const utcMonth = new Intl.DateTimeFormat('en-GB', {month: 'long', year: 'numeric', timeZone: 'UTC'});
const utcClock = new Intl.DateTimeFormat('en-GB', {timeStyle: 'medium', timeZone: 'UTC'});
const price = new Intl.NumberFormat('en-US', {minimumFractionDigits: 2, maximumFractionDigits: 2});
const columns = ['time', 'open', 'high', 'low', 'close', 'volume'];
const visibleCandles = 100;

function moveMonth(month, offset) {
  const date = new Date(`${month}-01T00:00:00Z`);
  date.setUTCMonth(date.getUTCMonth() + offset);
  return date.toISOString().slice(0, 7);
}

function DatePicker({dates, month, setMonth, day, selectDate}) {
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

function Candles({bars, cursor}) {
  const drawn = bars.slice(Math.max(0, cursor - visibleCandles + 1), cursor + 1);
  const width = 768;
  const plotWidth = 686;
  const low = Math.min(...drawn.map(bar => bar.low));
  const high = Math.max(...drawn.map(bar => bar.high));
  const margin = Math.max((high - low) * 0.05, 0.25);
  const project = value => 213 - (value - low + margin) / (high - low + margin * 2) * 196;
  const step = plotWidth / Math.max(drawn.length, 35);
  return <svg className="bt-second-chart" role="img" aria-label="Revealed one-second NQ candles" viewBox={`0 0 ${width} 237`}>
    {[0, 1, 2, 3, 4].map(index => {
      const value = low + (high - low) * index / 4;
      const y = project(value);
      return <g key={index}><line x1="0" x2={plotWidth} y1={y} y2={y} className="bt-second-gridline"/>
        <text x={plotWidth + 7} y={y + 4}>{price.format(value)}</text></g>;
    })}
    {drawn.map((bar, index) => {
      const x = step * (index + 0.5);
      const open = project(bar.open);
      const close = project(bar.close);
      return <g key={bar.time} className={bar.close >= bar.open ? 'bt-second-up' : 'bt-second-down'}>
        <line x1={x} x2={x} y1={project(bar.high)} y2={project(bar.low)}/>
        <rect x={x - step * 0.3} width={step * 0.6} y={Math.min(open, close)} height={Math.max(1, Math.abs(open - close))}/>
        <title>{`${utcClock.format(bar.time)} UTC · O ${bar.open} · H ${bar.high} · L ${bar.low} · C ${bar.close}`}</title>
      </g>;
    })}
    <text x="5" y="231">{utcClock.format(drawn[0].time)} UTC</text>
    <text x={plotWidth - 5} y="231" textAnchor="end">{utcClock.format(drawn.at(-1).time)} UTC</text>
  </svg>;
}

export default function NqSecondReplay({onClose}) {
  const [dates, setDates] = useState(null);
  const [month, setMonth] = useState('');
  const [day, setDay] = useState('');
  const [start, setStart] = useState('13:30');
  const [data, setData] = useState(null);
  const [cursor, setCursor] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [request, setRequest] = useState(null);
  useEffect(() => {
    const controller = new AbortController();
    api('/backtesting/nq-1s/dates', {signal: controller.signal}).then(({dates: days}) => {
      setDates(days);
      setDay(days.at(-1) ?? '');
      setMonth(days.at(-1)?.slice(0, 7) ?? '');
    }).catch(failure => { if (!controller.signal.aborted) setError(failure.message); });
    return () => controller.abort();
  }, []);
  useEffect(() => {
    if (!request) return;
    const controller = new AbortController();
    api(`/backtesting/nq-1s/day/${request.day}`, {signal: controller.signal}).then(result => {
      const offset = Date.parse(`${request.day}T${request.start}:00Z`);
      const position = result.bars.findIndex(([time]) => time >= offset);
      if (position < 0) throw new Error('Choose a start time before the final candle on this date.');
      setData(result);
      setCursor(position);
    }).catch(failure => {
      if (!controller.signal.aborted) setError(failure.message);
    }).finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [request]);
  const bars = useMemo(() => data?.bars.map(row => Object.fromEntries(columns.map((key, index) => [key, row[index]]))) ?? [], [data]);
  const last = bars.length - 1;
  useEffect(() => {
    if (!playing) return;
    if (cursor >= last) {
      setPlaying(false);
      return;
    }
    const timer = window.setTimeout(() => setCursor(position => Math.min(position + 1, last)), 240);
    return () => window.clearTimeout(timer);
  }, [playing, cursor, last]);
  const bar = bars[cursor];

  return <Modal title="NQ · 1 sec" className="bt-second-modal" onClose={onClose}>
    <div className="stack bt-second-content">
      <p>Databento NQ one-second candle replay · UTC</p>
      {error && <Notice error>{error}</Notice>}
      {!dates && !error && <p role="status">Loading available dates…</p>}
      {dates?.length === 0 && <p>No local NQ one-second archive is available.</p>}
      {!!dates?.length && !data && <form className="stack" onSubmit={event => {
        event.preventDefault();
        setError('');
        setLoading(true);
        setRequest({day, start});
      }}>
        <fieldset disabled={loading} className="bt-session-fields">
          <DatePicker dates={dates} month={month} setMonth={value => {
            setMonth(value);
            if (!day.startsWith(value)) setDay('');
          }} day={day} selectDate={setDay}/>
          <div className="bt-second-toolbar">
            <Field label="Start time (UTC)"><input type="time" value={start} onChange={event => setStart(event.target.value)} required/></Field>
            <Button type="submit" variant="primary" disabled={!day || loading}>{loading ? 'Loading candles…' : 'Open replay'}</Button>
          </div>
        </fieldset>
      </form>}
      {bar && <>
        <div className="bt-second-toolbar">
          <strong>{data.contract} · {utcDay.format(new Date(`${data.day}T00:00:00Z`))}</strong>
          <small>{data.source.endsWith('_aggregated') ? 'One-second bars reconstructed from trades' : 'Native one-second bars'}</small>
          <Button onClick={() => { setPlaying(false); setData(null); }}>Change date</Button>
        </div>
        <Candles bars={bars} cursor={cursor}/>
        <p className="bt-second-quote"><time dateTime={new Date(bar.time).toISOString()}>{utcClock.format(bar.time)} UTC</time>
          {['open', 'high', 'low', 'close'].map(key => <span key={key}>{key[0].toUpperCase()} {price.format(bar[key])}</span>)}
          <span>Vol {bar.volume.toLocaleString('en-GB')}</span>
        </p>
        <div className="bt-second-toolbar">
          <Button disabled={cursor === 0} onClick={() => { setPlaying(false); setCursor(cursor - 1); }}>Previous candle</Button>
          <Button variant="primary" disabled={cursor === last} onClick={() => setPlaying(value => !value)}>{playing ? 'Pause' : 'Play'}</Button>
          <Button disabled={cursor === last} onClick={() => { setPlaying(false); setCursor(cursor + 1); }}>Next candle</Button>
          <small>{(cursor + 1).toLocaleString('en-GB')} / {bars.length.toLocaleString('en-GB')} traded seconds</small>
        </div>
      </>}
    </div>
  </Modal>;
}
