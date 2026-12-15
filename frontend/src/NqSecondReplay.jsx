import React, {useEffect, useMemo, useRef, useState} from 'react';
import {api} from './api';
import {Button, Field, Modal, Notice} from './components';
import {replayStart, secondChartWindow} from './nqSecondReplayData';

const utcDay = new Intl.DateTimeFormat('en-GB', {dateStyle: 'long', timeZone: 'UTC'});
const utcMonth = new Intl.DateTimeFormat('en-GB', {month: 'long', year: 'numeric', timeZone: 'UTC'});
const utcClock = new Intl.DateTimeFormat('en-GB', {timeStyle: 'medium', timeZone: 'UTC'});
const price = new Intl.NumberFormat('en-US', {minimumFractionDigits: 2, maximumFractionDigits: 2});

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
  const chart = useRef(null);
  const [width, setWidth] = useState(768);
  useEffect(() => {
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(([entry]) => setWidth(Math.max(160, Math.floor(entry.contentRect.width))));
    observer.observe(chart.current);
    return () => observer.disconnect();
  }, []);
  const {rows, start, end} = secondChartWindow(bars, cursor);
  const plotWidth = width - 76;
  const low = Math.min(...rows.map(row => row[3]));
  const high = Math.max(...rows.map(row => row[2]));
  const margin = Math.max((high - low) * 0.05, 0.5);
  const min = low - margin;
  const range = high - low + 2 * margin;
  const project = value => 213 - (value - min) / range * 196;
  const step = plotWidth / ((end - start) / 1000 + 1);
  return <svg ref={chart} className="bt-second-chart" role="img" aria-label="Revealed one-second NQ candles" viewBox={`0 0 ${width} 237`}>
    {[0, 1, 2, 3, 4].map(index => {
      const value = min + range * index / 4;
      const y = project(value);
      return <g key={index}><line x1="0" x2={plotWidth} y1={y} y2={y} className="bt-second-gridline"/>
        <text x={plotWidth + 7} y={y + 4}>{price.format(value)}</text></g>;
    })}
    {rows.map(([time, open, high, low, close]) => {
      const x = step * ((time - start) / 1000 + 0.5);
      const top = Math.min(project(open), project(close));
      return <g key={time} className={close >= open ? 'bt-second-up' : 'bt-second-down'}>
        <line x1={x} x2={x} y1={project(high)} y2={project(low)}/>
        <rect x={x - step * 0.3} width={step * 0.6} y={top} height={Math.max(1, Math.abs(project(open) - project(close)))}/>
        <title>{`${utcClock.format(time)} UTC · O ${open} · H ${high} · L ${low} · C ${close}`}</title>
      </g>;
    })}
    <text x="5" y="231">{utcClock.format(start)} UTC</text>
    <text x={plotWidth - 5} y="231" textAnchor="end">{utcClock.format(end)} UTC</text>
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
  const [datesAttempt, setDatesAttempt] = useState(0);
  const [request, setRequest] = useState(null);
  useEffect(() => {
    const controller = new AbortController();
    api('/backtesting/nq-1s/dates', {signal: controller.signal}).then(result => {
      if (controller.signal.aborted) return;
      const days = result?.dates;
      if (!Array.isArray(days)) throw new Error('The replay calendar could not be loaded.');
      setDates(days);
      setDay(days.at(-1) ?? '');
      setMonth(days.at(-1)?.slice(0, 7) ?? '');
    }).catch(failure => { if (!controller.signal.aborted) setError(failure.message); });
    return () => controller.abort();
  }, [datesAttempt]);
  useEffect(() => {
    if (!request) return;
    const controller = new AbortController();
    api(`/backtesting/nq-1s/day/${request.day}`, {signal: controller.signal}).then(result => {
      if (controller.signal.aborted) return;
      const {cursor: position, requestedTime} = replayStart(result, request.day, request.start);
      setData({...result, requestedTime, firstTime: result.bars[position][0]});
      setCursor(position);
    }).catch(failure => {
      if (!controller.signal.aborted) setError(failure.message);
    }).finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [request]);
  const last = (data?.bars.length ?? 0) - 1;
  useEffect(() => {
    if (!playing) return;
    if (cursor >= last) {
      setPlaying(false);
      return;
    }
    const timer = window.setTimeout(() => setCursor(position => Math.min(position + 1, last)), 250);
    return () => window.clearTimeout(timer);
  }, [playing, cursor, last]);
  const bar = data?.bars[cursor];
  const time = bar?.[0];
  const previousTime = data?.bars[cursor - 1]?.[0];
  const missingSeconds = (time - previousTime) / 1000 - 1;

  return <Modal title="NQ · 1 sec" className="bt-second-modal" onClose={onClose}>
    <div className="stack bt-second-content">
      <p>Databento candle replay · UTC</p>
      <small>Practice orders use the one-minute replay. Contract switches can occur on different dates in each archive.</small>
      {error && <Notice error>{error}</Notice>}
      {!dates && error && <Button onClick={() => { setError(''); setDatesAttempt(value => value + 1); }}>Retry dates</Button>}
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
            <Field label="Start time (UTC)"><input type="time" step="1" value={start} onChange={event => setStart(event.target.value)} required/></Field>
            <Button type="submit" variant="primary" disabled={!day || loading}>{loading ? 'Loading candles…' : 'Open replay'}</Button>
          </div>
        </fieldset>
      </form>}
      {bar && <>
        <div className="bt-second-toolbar">
          <strong>{data.contract} · {utcDay.format(new Date(`${data.day}T00:00:00Z`))}</strong>
          {typeof data.source === 'string' && <small>{data.source.endsWith('_aggregated') ? 'One-second bars reconstructed from trades' : 'Native one-second bars'}</small>}
          <Button onClick={() => { setPlaying(false); setData(null); }}>Change date</Button>
        </div>
        {data.firstTime > data.requestedTime && <small>First recorded candle at or after your start time is {utcClock.format(data.firstTime)} UTC.</small>}
        <Candles bars={data.bars} cursor={cursor}/>
        <p className="bt-second-quote"><time dateTime={new Date(time).toISOString()}>{utcClock.format(time)} UTC</time>
          {['O', 'H', 'L', 'C'].map((label, index) => <span key={label}>{label} {price.format(bar[index + 1])}</span>)}
          <span>Vol {bar[5].toLocaleString('en-GB')}</span>
        </p>
        <div className="bt-second-toolbar">
          <Button disabled={cursor === 0} onClick={() => { setPlaying(false); setCursor(cursor - 1); }}>Previous candle</Button>
          <Button variant="primary" disabled={cursor === last} onClick={() => setPlaying(value => !value)}>{playing ? 'Pause' : 'Play'}</Button>
          <Button disabled={cursor === last} onClick={() => { setPlaying(false); setCursor(cursor + 1); }}>Next candle</Button>
          <small>{(cursor + 1).toLocaleString('en-GB')} / {data.bars.length.toLocaleString('en-GB')} candles</small>
        </div>
        <small>Play advances four recorded candles per second.{missingSeconds > 0 && ` The previous ${missingSeconds.toLocaleString('en-GB')}s had no recorded candles.`}</small>
      </>}
    </div>
  </Modal>;
}
