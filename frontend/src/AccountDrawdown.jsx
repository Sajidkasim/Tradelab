import React from 'react';
import { Field } from './components';

const modes = {static: 'Static', trailing: 'Trailing · each trade', daily: 'Trailing · daily close'};
const usd = new Intl.NumberFormat('en-US', {style: 'currency', currency: 'USD'});

export function drawdownPayload(draft) {
  const rule = draft.drawdown;
  return draft.account_type !== 'Personal' && rule?.mode
    ? {mode: rule.mode, amount: Number(rule.amount)} : null;
}

export function DrawdownFields({draft, update}) {
  if (draft.account_type === 'Personal') return null;
  const rule = draft.drawdown || {};
  const change = patch => update({...draft, drawdown: {...rule, ...patch}});
  return <>
    <Field label="Drawdown">
      <select value={rule.mode || ''} onChange={event => change({mode: event.target.value})}>
        <option value="">Off</option>
        {Object.entries(modes).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
      </select>
    </Field>
    {rule.mode && <>
      <Field label="Max drawdown ($)">
        <input required type="number" inputMode="decimal" min="0.01" max="1000000000" step="0.01"
          placeholder="e.g. 2000" value={rule.amount ?? ''} onChange={event => change({amount: event.target.value})}/>
      </Field>
      <small style={{gridColumn:'1 / -1',lineHeight:1.5}}>
        {draft.starting_balance && Number(rule.amount)>0 && <b>Starting floor {usd.format(draft.starting_balance - rule.amount)}. </b>}
        {rule.mode === 'static' ? 'The floor stays fixed.' : rule.mode === 'daily'
          ? 'The floor follows the highest daily close. Each day uses its latest saved total.'
          : 'The floor rises with each new peak after a logged trade.'}
        {' '}Below the floor, Journal marks this account blown. Uses saved P&L only, excluding withdrawals and open positions.
      </small>
    </>}
  </>;
}

export function Drawdown({value: d}) {
  if (!d) return null;
  if (d.missing) return <small>Drawdown paused · Complete missing trade P&amp;L in Journal.</small>;
  const breached = Boolean(d.breach);
  return <div style={{marginTop:10,display:'grid',gap:4, fontVariantNumeric:'tabular-nums'}}>
    <strong>{breached ? usd.format(-d.remaining) + ' below floor · ' + d.breach : usd.format(d.remaining) + ' remaining'}</strong>
    <progress style={{width:'100%',height:7,accentColor:breached ? '#d45555' : '#42ad8b'}}
      aria-label="Drawdown allowance remaining" max={d.amount} value={Math.max(0, Math.min(d.amount,d.remaining))}/>
    <small>{modes[d.mode]} · {usd.format(d.amount)} limit · Floor {usd.format(d.floor)}
      {' · '}{breached ? 'At breach' : 'Balance'} {usd.format(d.balance)}
      {d.shared && ' · Equal split estimate'}{d.auto && ' · Auto-blown'}</small>
  </div>;
}
