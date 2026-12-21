import { Drawdown } from './AccountDrawdown';
import React, { useState } from "react";
import FloatingAura from "./FloatingAura";
import { useBook } from "./PlaybookEditor";
import { nyDay } from "./playbook";
import { money } from "./format";

const usd = new Intl.NumberFormat("en-US", {style:"currency", currency:"USD"});
const rate = (n, total) => total ? Math.round(100 * n / total) + "%" : "—";

function Metric({ label, value, note, children }) {
  return <article className="pb-card pr-stat">
    <small>{label}</small><strong>{value}</strong><small>{note}</small>{children}
  </article>;
}

function Curve({ points }) {
  if (points.length < 2) return null;
  const values = [0, ...points.map(p => p.net)];
  const lo = Math.min(...values), hi = Math.max(...values);
  const y = v => hi === lo ? 26 : 48 - 44 * (v - lo) / (hi - lo);
  return <svg className="pr-curve" viewBox="0 0 240 52" preserveAspectRatio="none" role="img"
    aria-label={"Cumulative recorded P&L by trading day, ending at " + money(values.at(-1))}>
    <path d={"M0 " + y(0) + "h240"} stroke="currentColor" opacity=".35" strokeDasharray="3 4"/>
    <polyline fill="none" stroke="currentColor" strokeWidth="2" strokeLinejoin="round"
      points={values.map((v,i) => (i * 240 / points.length) + "," + y(v)).join(" ")}/>
  </svg>;
}

function Limits({ id }) {
  const { book, save, busy } = useBook();
  const [day, setDay] = useState(nyDay);
  const history = book.risk_limits || [];
  const rows = history.filter(r => r.account_id === id).sort((a,b) => b.day.localeCompare(a.day));
  const effective = rows.find(r => r.day <= day);
  async function submit(e) {
    e.preventDefault();
    const value = e.currentTarget.elements.cap.value;
    const next = history.filter(r => r.account_id !== id || r.day !== day);
    await save({...book, risk_limits: [...next, {account_id:id, day, amount:value ? Number(value) : null}]});
  }
  return <details className="pb-card pr-more">
    <summary>Risk per trade · {effective?.amount ? usd.format(effective.amount) : "Set limit"} as of {day}</summary>
    <form className="pb-filters" onSubmit={submit}>
      <label>Effective from<input type="date" required value={day} onChange={e => setDay(e.target.value)}/></label>
      <label>Maximum risk (USD)<input key={day} name="cap" type="number" min="0.01" step="0.01"
        defaultValue={effective?.amount ?? ""} placeholder="No limit set"/></label>
      <button className="pb-btn pb-primary" disabled={busy}>Save limit</button>
    </form>
    <small>Applies from this date until the next change. Save an empty amount to stop checking. Historical edits recalculate results.</small>
    {rows.map(r => <div key={r.day} className="pb-row"><span>{r.day}</span>
      <b>{r.amount ? usd.format(r.amount) : "No limit"}</b></div>)}
  </details>;
}

export function Performance({ data, account, setView, day }) {
  const p = data.performance, n = data.trades.length;
  return <>
    {n || p.answered ? <>
      <div className="pr-grid">
        <Metric label="Net trading P&L" value={money(p.net)}
          note={p.recorded + " of " + n + " results recorded"}>
          <Curve points={p.curve}/>
        </Metric>
        <Metric label="Within risk limit" value={rate(p.within,p.checked)}
          note={p.checked ? p.within + " within limit out of " + p.checked + " checked · " + (n-p.checked) + " unverified" : "Needs initial risk and a dated limit"}/>
        <Metric label="Rules followed" value={rate(p.yes,p.answered)}
          note={p.answered ? p.yes + " yes out of " + p.answered + " answered checks, including session plans" : "Complete the Journal checks"}/>
      </div>
      <div className="pb-row"><small>Peak-to-trough drawdown at daily closes · {p.drawdown == null ? "—" : usd.format(p.drawdown)}{n !== p.recorded && " · Recorded results only"}</small>
        <button className="pb-btn" onClick={() => setView("Lessons")}>{data.insights[0]?.title || "View lessons"} →</button>
      </div>
    </> : <div className="pb-card pb-row"><div><h2>No trades in this selection</h2>
      <p>Link a Journal trade to its account and record the initial risk and result.</p></div>
      <a className="pb-btn" href={"/journal?day=" + day}>Open Journal</a></div>}
    {account && data.drawdowns?.[account.id] && <section className="pb-card">
      <div className="pb-row"><b>Account drawdown · Full history</b><a href="/journal?view=accounts">Journal accounts ↗</a></div>
      <Drawdown value={data.drawdowns[account.id]}/>
    </section>}
    {account ? <Limits key={account.id} id={account.id}/> :
      <small>Choose a Journal account to set a limit. Shared trades count once against the lowest limit when every linked account has one.</small>}
  </>;
}

export function Accounts({ data, account, select }) {
  const p = data.portfolio;
  const list = account ? [account] : data.accounts;
  return <>
    <div className="pb-row"><h2>Journal accounts</h2><a className="pb-btn" href="/journal?view=accounts">Manage in Journal ↗</a></div>
    {!list.length ? <p>Add an account in Journal to see it here.</p> : <>
      {Boolean(p.prop) && <>
        <div className="pr-grid">
          <Metric label="Evaluations passed" value={p.passed} note={p.failed + " failed in period"}/>
          <Metric label="Pass rate" value={rate(p.passed,p.passed+p.failed)} note={"Closed in period · " + (p.passed+p.failed)}/>
          <Metric label="Active funded now" value={p.funded} note={p.lost_funded + " funded accounts lost in period"}/>
        </div>
        {Boolean(p.undated) && <small>{p.undated} undated evaluations excluded.</small>}
        <div className="pb-card pb-row"><div><small>Lifetime prop cash flow</small><h2>{money(p.net)}</h2></div>
          <span>{usd.format(p.payouts)} payouts − {usd.format(p.fees)} fees</span></div>
      </>}
      <section className="pb-card pb-stack"><h2>{p.active} active now</h2>
        {list.map(a => {
          const related = data.accounts.find(b => b.id === a.from || b.from === a.id);
          return <div key={a.id} className="pb-row pr-account"><div><b>{a.name}</b>
            <small>{a.type} · {a.status}{related && " · Linked to " + related.name}</small><Drawdown value={data.drawdowns?.[a.id]}/></div>
            <button className="pb-btn" onClick={() => select(String(a.id))}>Review trades →</button></div>;
        })}
      </section>
    </>}
  </>;
}

export function Lessons({ data, account }) {
  const first = data.insights[0], day = first?.examples[0].day || data.trades[0]?.day || data.lessons[0]?.day;
  const question = first
    ? "Review this session for the pattern “" + first.title + "”. Cite evidence, flag uncertainty and give one action I can measure next session."
    : "Identify one specific behaviour from this session to repeat or improve. Give one measurable action. Flag missing evidence.";
  return <>
    <div className="pb-row"><h2>Next session</h2>
      {day && data.accounts.length > 0 && <>
        <FloatingAura key={day + account?.id} day={day} account={account?.id ?? null} dirty={false}/>
        <button className="pb-btn" onClick={() => window.dispatchEvent(new CustomEvent("primus:ask-primax", {detail:{question}}))}>
          Ask Primax about {day} ↗</button>
      </>}
    </div>
    {!first && <p className="pb-card">{data.performance.answered
      ? "No missed trade checks or verified limit breaches found. Review incomplete entries before drawing conclusions."
      : "Answer the trade checks in Journal to identify a pattern here."}</p>}
    {data.insights.map((lesson,i) => <details key={lesson.title + i} open={i === 0} className="pb-card pr-more">
      <summary>{lesson.title} · {lesson.examples.length} {lesson.examples.length === 1 ? "trade" : "trades"}</summary>
      <p>{lesson.action}</p>
      <div className="pb-row">{lesson.examples.slice(0,5).map(t =>
        <a className="pb-btn" key={t.day+t.id} href={"/journal?day="+t.day+"&card="+t.id+"&review=1"}>{t.day} · {t.symbol || "Trade"} ↗</a>)}</div>
    </details>)}
    <small>Patterns use trade checks and recorded risk. Reflections cover the whole session. Primax uses the selected day and Journal context when requested.</small>
  </>;
}
