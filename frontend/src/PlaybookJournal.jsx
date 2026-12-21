import React, { useEffect, useState, useRef, useCallback } from "react";
import {
  AlertTriangle,
  ArrowUpRight,
  BookOpen,
  Calculator,
  Timer,
  Check,
  Compass,
  Gauge,
  ListChecks,
  Pencil,
  Plus,
  Save,
  ShieldAlert,
  ShieldCheck,
} from "lucide-react";
import { Performance, Accounts, Lessons } from "./PlaybookPerformance";
import { api } from "./api";
import { getCached, setCached } from "./routeCache";
import { money } from "./format";
import { jumpTo } from "./PlaybookNavigation";
import SlidingSelection from "./SlidingSelection";
import { useBook, Edit, Heading, metrics } from "./PlaybookEditor";
import {
  sequence,
  periodDates,
  validDay,
  planUpdate,
  computeGapLevels,
  promptPresent,
  kpiPct,
  kpiDelta,
} from "./playbook";

const DEFAULT_GAP_SYMBOLS = ["NQ", "ES", "XAUUSD", "QQQ", "EURUSD"];

function formatR(value) {
  if (value == null || !Number.isFinite(Number(value))) return "—";
  const n = Number(value);
  return `${n > 0 ? "+" : ""}${n.toFixed(2)}R`;
}

function formatPnl(value) {
  if (value == null || !Number.isFinite(Number(value))) return "—";
  return money(Number(value));
}

function DeskStrip({ day, append, disabled }) {
  const [matrix, setMatrix] = useState(() => getCached("/matrix/snapshot", 60_000));
  const [prep, setPrep] = useState(null);

  useEffect(() => {
    let alive = true;
    if (!matrix) {
      api("/matrix/snapshot", { silent401: true })
        .then((res) => {
          const snap = res?.snapshot || null;
          setCached("/matrix/snapshot", snap);
          if (alive) setMatrix(snap);
        })
        .catch(() => {});
    }
    api(`/mindset/checklist/${day}`, { silent401: true })
      .then((res) => {
        if (alive) setPrep(res);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [day]);

  const sizing = matrix?.intraday?.sizing;
  const implied = matrix?.intraday?.impliedMove?.label;
  const assets = (matrix?.assets || []).filter((a) => ["nq", "es", "xau"].includes(a.id));
  const prepItems = prep?.items || [];
  const prepDone = prepItems.filter((i) => i.checked).length;

  if (!matrix && !prepItems.length && !prep?.warmup_completed) return null;

  function insertMatrixBrief() {
    const parts = [];
    if (sizing) parts.push(`Matrix sizing gate · ${String(sizing).toUpperCase()}`);
    if (implied) parts.push(`Implied move · ${implied}`);
    if (assets.length) {
      parts.push(
        "Bias · " +
          assets.map((a) => `${a.symbol} ${a.bias} (${a.score}/100)`).join(" | "),
      );
    }
    if (parts.length) append(parts.join("\n"));
  }

  return (
    <section className="pb-card pb-desk-strip" aria-label="Live pre-market desk context">
      <div className="pb-desk-items">
        {sizing && (
          <a href="/matrix" className={`pb-desk-pill pb-gate-${sizing}`}>
            <Gauge size={14} aria-hidden="true" />
            <span>Sizing · {String(sizing).toUpperCase()}</span>
          </a>
        )}
        {assets.map((a) => (
          <a key={a.id} href="/matrix" className="pb-desk-pill">
            <Compass size={13} aria-hidden="true" />
            <span>
              <b>{a.symbol}</b> {a.bias} ({a.score})
            </span>
          </a>
        ))}
        {implied && (
          <span className="pb-desk-pill pb-desk-muted">
            <span>{implied}</span>
          </span>
        )}
        {(prepItems.length > 0 || prep?.warmup_completed) && (
          <a href="/mindset#warm-up-title" className="pb-desk-pill">
            <ListChecks size={14} aria-hidden="true" />
            <span>
              Mindset ·{" "}
              {prep?.warmup_completed
                ? "Warm-up complete"
                : `${prepDone}/${prepItems.length} checked`}
            </span>
          </a>
        )}
      </div>
      {matrix && (
        <button
          type="button"
          className="pb-btn pb-btn-sm"
          disabled={disabled}
          onClick={insertMatrixBrief}
        >
          <Plus size={14} /> Insert Matrix brief
        </button>
      )}
    </section>
  );
}

function Gap({ append }) {
  const { instruments = [] } = useBook();
  const [symbol, setSymbol] = useState("NQ");
  const [close, setClose] = useState("");
  const [opening, setOpening] = useState("");
  const quickSymbols = Array.from(
    new Set([...(instruments.length ? instruments : DEFAULT_GAP_SYMBOLS)].slice(0, 8)),
  );
  const computed = close && opening ? computeGapLevels(close, opening) : null;
  const invalid = Boolean(close && opening && !computed);

  function insert() {
    if (!computed) return;
    const sym = (symbol || "RTH").trim().toUpperCase();
    const text = computed.levels.length
      ? computed.levels.map((l) => `${l.label} ${l.price}`).join(" · ")
      : "Flat open · No gap";
    const dirTag =
      computed.direction === "up"
        ? `Gap Up ${computed.diff} (${computed.pct >= 0 ? "+" : ""}${computed.pct}%)`
        : computed.direction === "down"
          ? `Gap Down ${computed.diff} (${computed.pct}%)`
          : "Flat open";
    append(
      `${sym} RTH · ${dirTag} · ${computed.close} → ${computed.opening}\n${text}`,
    );
    setClose("");
    setOpening("");
  }

  return (
    <details className="pb-card pb-gap" id="pb-gap" tabIndex={-1}>
      <summary>Opening gap calculator</summary>
      <p>Instant quarter levels from regular-session close to today’s open.</p>
      <div className="pb-chip-row" aria-label="Quick instrument choices">
        {quickSymbols.map((sym) => (
          <button
            key={sym}
            type="button"
            className={`pb-chip${symbol.toUpperCase() === sym.toUpperCase() ? " is-active" : ""}`}
            onClick={() => setSymbol(sym)}
          >
            {sym}
          </button>
        ))}
      </div>
      <div className="pb-grid">
        <label>
          Symbol
          <input
            type="text"
            maxLength={30}
            value={symbol}
            onChange={(e) => setSymbol(e.target.value)}
          />
        </label>
        <label>
          Previous close
          <input
            type="number"
            inputMode="decimal"
            step="any"
            placeholder="e.g. 21420.25"
            value={close}
            onChange={(e) => setClose(e.target.value)}
          />
        </label>
        <label>
          Today’s open
          <input
            type="number"
            inputMode="decimal"
            step="any"
            placeholder="e.g. 21465.00"
            value={opening}
            onChange={(e) => setOpening(e.target.value)}
          />
        </label>
      </div>
      {invalid && <p role="alert">Use positive prices with up to eight decimal places.</p>}
      {computed && (
        <div className="pb-gap-result">
          <div className="pb-row">
            <span className={`pb-gap-badge is-${computed.direction}`}>
              {computed.direction === "up"
                ? `Gap Up ${computed.diff} (+${computed.pct}%)`
                : computed.direction === "down"
                  ? `Gap Down ${computed.diff} (${computed.pct}%)`
                  : "Flat open · No gap"}
            </span>
            <button type="button" className="pb-btn pb-btn-sm" onClick={insert}>
              <Plus size={14} /> Add to plan
            </button>
          </div>
          {computed.levels.length > 0 && (
            <div className="pb-prices">
              {computed.levels.map((item, i) => (
                <span key={i}>
                  {item.label}
                  <b>{item.price}</b>
                </span>
              ))}
            </div>
          )}
        </div>
      )}
    </details>
  );
}

function SetupPicker({ planning = false }) {
  const { book, setup, setSetup } = useBook();
  return (
    <label>
      Setup
      <select value={setup} onChange={(e) => setSetup(e.target.value)}>
        <option value="">{planning ? "Choose a setup" : "All setups"}</option>
        {setup && !book.setups.some((s) => s.id === setup) && (
          <option value={setup}>Previous setup</option>
        )}
        {book.setups.map((s) => (
          <option key={s.id} value={s.id}>
            {s.title}
          </option>
        ))}
      </select>
    </label>
  );
}

export function Session({ map }) {
  const { book, day, setDay, dirty, setup, askConfirm } = useBook();
  const [row, setRow] = useState(null);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [autoSaving, setAutoSaving] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [retry, setRetry] = useState(0);
  const [condition, setCondition] = useState("");
  const [frame, setFrame] = useState("");
  const area = useRef(null);
  const conflictBlocked = useRef(false);

  const model = book.setups.find((s) => s.id === setup);
  const tf = book.frames.find((f) => f.id === (frame || model?.frame_id || ""));
  const regime = book.regimes.find((r) => r.id === condition);

  useEffect(() => {
    const c = new AbortController();
    setRow(null);
    setError("");
    setMessage("");
    setText("");
    setCondition("");
    setFrame("");
    conflictBlocked.current = false;
    api("/journal/" + day, { signal: c.signal })
      .then((data) => {
        if (!c.signal.aborted) {
          setRow(data);
          setText(data.plan || "");
          dirty.current = false;
        }
      })
      .catch((e) => {
        if (!c.signal.aborted) setError(e.message);
      });
    return () => c.abort();
  }, [day, retry, dirty]);

  const persistPlan = useCallback(
    async ({ silent = false } = {}) => {
      if (!row || busy || text === row.plan) return;
      if (silent) setAutoSaving(true);
      else setBusy(true);
      setError("");
      try {
        const result = await api("/journal/" + day, {
          method: "PUT",
          body: planUpdate(row, text),
        });
        setRow(result);
        setText(result.plan);
        dirty.current = false;
        conflictBlocked.current = false;
        setMessage(silent ? "Auto-saved to Journal" : "Saved to your Journal");
      } catch (e) {
        if (e.status === 409) {
          conflictBlocked.current = true;
          setError(
            "This plan changed elsewhere. Copy your draft before reloading the saved plan.",
          );
        } else {
          setError(e.message);
        }
      } finally {
        if (silent) setAutoSaving(false);
        else setBusy(false);
      }
    },
    [row, busy, text, day, dirty],
  );

  // Gentle auto-save after 2.5s of inactivity while preserving manual Save button state immediately on edit.
  useEffect(() => {
    if (!row || busy || autoSaving || conflictBlocked.current || text === row.plan) return;
    const timer = setTimeout(() => {
      persistPlan({ silent: true });
    }, 2500);
    return () => clearTimeout(timer);
  }, [row, busy, autoSaving, text, persistPlan]);

  function update(value) {
    setText(value);
    dirty.current = row ? value !== row.plan : false;
    setMessage("");
    setError("");
  }

  function append(value) {
    const next = (text ? text.trimEnd() + "\n\n" : "") + value;
    if (next.length > 12000) {
      setError("This would exceed the Journal limit of 12,000 characters.");
      return;
    }
    update(next);
    area.current?.focus();
  }

  async function handleDateChange(nextDay) {
    if (nextDay === day || !validDay(nextDay)) return;
    if (dirty.current) {
      const ok = await askConfirm({
        title: "Discard unsaved notes?",
        message: "Switch Journal date and discard your unsaved session plan changes?",
        confirmLabel: "Switch date",
        danger: true,
      });
      if (!ok) return;
    }
    dirty.current = false;
    setDay(nextDay);
  }

  const choices = [
    model && "Setup · " + model.title,
    regime && "Condition · " + regime.title,
    tf && "Timeframes · " + sequence(tf),
    tf?.execution && "Execution · " + tf.execution,
    tf?.management && "Management · " + tf.management,
  ].filter(Boolean);

  const missing = book.prompts.filter((p) => !promptPresent(text, p.title));

  return (
    <>
      <div className="pb-row pb-session-head">
        <h2>Journal planning tools</h2>
        <label>
          Journal date
          <input
            type="date"
            value={day}
            disabled={busy}
            onChange={(e) => handleDateChange(e.target.value)}
          />
        </label>
      </div>
      <DeskStrip day={day} append={append} disabled={!row || busy} />
      <div className="pb-split">
        <div className="pb-stack">
          {row ? (
            <>
              <section className="pb-card pb-stack pb-planner">
                <div className="pb-row">
                  <h3>Session plan</h3>
                  <a
                    href={
                      "/journal?day=" +
                      day +
                      (model ? "&setup=" + encodeURIComponent(model.id) : "")
                    }
                  >
                    {model
                      ? "Use setup on next Journal trade ↗"
                      : "Open Journal ↗"}
                  </a>
                </div>
                <div className="pb-links">
                  <button type="button" onClick={() => jumpTo("pb-notes")}>
                    <BookOpen size={14} />
                    Notes
                  </button>
                  <button type="button" onClick={() => jumpTo("pb-prompts")}>
                    <ListChecks size={15} />
                    Prompts
                  </button>
                  <button type="button" onClick={() => jumpTo("pb-gap")}>
                    <Calculator size={14} />
                    Gap calculator
                  </button>
                  <button type="button" onClick={() => jumpTo("pb-map")}>
                    <Timer size={15} />
                    Session map
                  </button>
                </div>
                <fieldset disabled={busy} className="pb-stack">
                  <div className="pb-grid pb-plan-selects">
                    <SetupPicker planning />
                    <label>
                      Market condition
                      <select
                        value={condition}
                        onChange={(e) => setCondition(e.target.value)}
                      >
                        <option value="">Undecided</option>
                        {book.regimes.map((r) => (
                          <option key={r.id} value={r.id}>
                            {r.title}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label>
                      Key level → Structure → Reaction
                      <select
                        value={frame || model?.frame_id || ""}
                        onChange={(e) => setFrame(e.target.value)}
                      >
                        <option value="">Choose a sequence</option>
                        {book.frames.map((f) => (
                          <option key={f.id} value={f.id}>
                            {sequence(f)}
                          </option>
                        ))}
                      </select>
                    </label>
                  </div>
                  {(regime || tf || model) && (
                    <div className="pb-hint">
                      {regime && <p>{regime.body}</p>}
                      {tf && <p>{tf.body}</p>}
                      {model && (
                        <>
                          <b>Trigger</b>
                          <p>{model.trigger || "Define a trigger in Setups."}</p>
                          <b>Invalidation</b>
                          <p>{model.invalidation || "Define invalidation in Setups."}</p>
                          {Boolean(model.checklist?.length) && (
                            <>
                              <b>Confluence</b>
                              <ul className="pb-mini-checklist">
                                {model.checklist.map((item) => (
                                  <li key={item}>{item}</li>
                                ))}
                              </ul>
                            </>
                          )}
                        </>
                      )}
                      <button
                        type="button"
                        className="pb-btn"
                        onClick={() => append(choices.join("\n"))}
                      >
                        <Plus size={15} />
                        Add selection to notes
                      </button>
                    </div>
                  )}
                  {book.prompts.length > 0 && (
                    <div>
                      <button
                        type="button"
                        className="pb-btn"
                        disabled={!missing.length}
                        onClick={() =>
                          append(missing.map((p) => p.title + " — ").join("\n\n"))
                        }
                      >
                        <Plus size={15} />
                        {missing.length
                          ? `Insert ${missing.length} missing prompt${missing.length === 1 ? "" : "s"}`
                          : "All prompts included"}
                      </button>
                    </div>
                  )}
                  <label>
                    <span className="pb-row">
                      Journal plan <small>Auto-saves to Journal after a pause</small>
                    </span>
                    <textarea
                      id="pb-notes"
                      aria-label="Journal plan"
                      ref={area}
                      maxLength={12000}
                      rows={9}
                      value={text}
                      placeholder="What do I need to see today?"
                      onChange={(e) => update(e.target.value)}
                    />
                  </label>
                  <div className="pb-row pb-save-row">
                    <small>
                      {text.length.toLocaleString()} / 12,000
                      {autoSaving
                        ? " · Auto-saving…"
                        : text !== row.plan
                          ? " · Unsaved"
                          : row.updated_at
                            ? " · Synced"
                            : ""}
                    </small>
                    <button
                      type="button"
                      className="pb-btn pb-primary"
                      onClick={() => persistPlan({ silent: false })}
                      disabled={text === row.plan || autoSaving}
                    >
                      <Save size={15} />
                      {busy ? "Saving…" : "Save to Journal"}
                    </button>
                  </div>
                </fieldset>
                {message && (
                  <p role="status" className="pb-inline-status">
                    <Check size={14} /> {message}
                  </p>
                )}
                {error && (
                  <p role="alert">
                    {error}{" "}
                    <button
                      type="button"
                      className="pb-btn"
                      onClick={async () => {
                        const ok = await askConfirm({
                          title: "Reload Journal plan?",
                          message: "Discard your current draft and load the latest saved Journal plan?",
                          confirmLabel: "Reload",
                          danger: true,
                        });
                        if (ok) {
                          dirty.current = false;
                          setRetry((n) => n + 1);
                        }
                      }}
                    >
                      Reload
                    </button>
                  </p>
                )}
              </section>
              <fieldset disabled={busy} className="pb-stack">
                <Gap key={day} append={append} />
              </fieldset>
            </>
          ) : error ? (
            <p role="alert">
              {error}{" "}
              <button
                type="button"
                className="pb-btn"
                onClick={() => setRetry((n) => n + 1)}
              >
                Retry
              </button>
            </p>
          ) : (
            <p>Loading Journal…</p>
          )}
        </div>
        <div className="pb-stack">
          {map}
          <aside className="pb-card pb-index" id="pb-prompts" tabIndex={-1}>
            <Heading title="Prompts" group="prompts" />
            {!book.prompts.length && <p>Build a reusable checklist for your daily plan.</p>}
            {book.prompts.map((p) => {
              const already = promptPresent(text, p.title);
              return (
                <div className="pb-line" key={p.id}>
                  <details>
                    <summary>
                      {p.title}
                      {already && <span className="pb-tag-ok">In plan</span>}
                    </summary>
                    <p>{p.body}</p>
                  </details>
                  <button
                    type="button"
                    className="pb-icon"
                    title={`Insert "${p.title}"`}
                    aria-label={`Insert ${p.title}`}
                    disabled={!row || busy}
                    onClick={() => append(p.title + " — ")}
                  >
                    <Plus size={15} />
                  </button>
                  <Edit group="prompts" item={p} />
                </div>
              );
            })}
          </aside>
        </div>
      </div>
    </>
  );
}

function barTone(pct, target) {
  if (pct === null) return "";
  if (target == null) return "is-unscored";
  if (pct >= target) return "is-met";
  if (pct >= target - 15) return "is-near";
  return "is-below";
}

function DisciplineMoneyPanel({ impact, ruleCost, labelMap }) {
  if (!impact) return null;
  const { disciplined, broken } = impact;
  const hasAny = disciplined.trades > 0 || broken.trades > 0;
  const leaks = Object.entries(ruleCost || {})
    .filter(([, stat]) => stat.no_trades > 0)
    .sort((a, b) => (a[1].no_net_pnl ?? 0) - (b[1].no_net_pnl ?? 0));

  if (!hasAny) return null;

  return (
    <section className="pb-stack pb-discipline" aria-label="Discipline impact on performance">
      <div className="pb-row">
        <h2>Results by rule adherence</h2>
        <small>Journal trades grouped by the checks you recorded</small>
      </div>
      <div className="pb-impact-grid">
        <article className="pb-card pb-impact-card is-disciplined">
          <div className="pb-row">
            <span className="pb-eyebrow">
              <ShieldCheck size={14} /> Disciplined execution
            </span>
            <small>{disciplined.trades} trade{disciplined.trades === 1 ? "" : "s"}</small>
          </div>
          <div className="pb-impact-stats">
            <div>
              <small>Net P&amp;L</small>
              <strong>{formatPnl(disciplined.net_pnl)}</strong>
            </div>
            <div>
              <small>Avg R</small>
              <strong>{formatR(disciplined.avg_r)}</strong>
            </div>
            <div>
              <small>Win rate</small>
              <strong>{disciplined.win_rate == null ? "—" : `${disciplined.win_rate}%`}</strong>
            </div>
          </div>
        </article>

        <article className="pb-card pb-impact-card is-broken">
          <div className="pb-row">
            <span className="pb-eyebrow">
              <ShieldAlert size={14} /> Rule-break trades
            </span>
            <small>{broken.trades} trade{broken.trades === 1 ? "" : "s"}</small>
          </div>
          <div className="pb-impact-stats">
            <div>
              <small>Net P&amp;L</small>
              <strong>{formatPnl(broken.net_pnl)}</strong>
            </div>
            <div>
              <small>Avg R</small>
              <strong>{formatR(broken.avg_r)}</strong>
            </div>
            <div>
              <small>Win rate</small>
              <strong>{broken.win_rate == null ? "—" : `${broken.win_rate}%`}</strong>
            </div>
          </div>
        </article>
      </div>

      {leaks.length > 0 && (
        <div className="pb-card pb-leaks">
          <h3>Rule leak breakdown</h3>
          <div className="pb-leak-rows">
            {leaks.map(([key, stat]) => (
              <div key={key} className="pb-leak-row">
                <div>
                  <b>{labelMap[key] || key}</b>
                  <small>
                    Broken on {stat.no_trades} trade{stat.no_trades === 1 ? "" : "s"}
                  </small>
                </div>
                <div className="pb-leak-nums">
                  <span>
                    When followed: <b>{formatR(stat.yes_avg_r)}</b> ({formatPnl(stat.yes_net_pnl)})
                  </span>
                  <span className="pb-leak-miss">
                    When broken: <b>{formatR(stat.no_avg_r)}</b> ({formatPnl(stat.no_net_pnl)})
                  </span>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </section>
  );
}

function SetupScorecard({ scorecard, setups, activeSetup, onSelect, labelMap }) {
  if (!scorecard?.length) return null;
  const titleOf = (id) => setups.find((s) => s.id === id)?.title || "Previous setup";
  return (
    <section
      id="pb-scorecard"
      tabIndex={-1}
      className="pb-card pb-scorecard"
      aria-label="Performance by Playbook setup"
    >
      <div className="pb-row">
        <h3>Setup scorecard</h3>
        <small>Click a setup to filter KPIs &amp; trades</small>
      </div>
      <div className="pb-table-wrap" tabIndex={0} role="region" aria-label="Setup scorecard table">
        <table className="pb-table">
          <thead>
            <tr>
              <th>Setup</th>
              <th>Trades</th>
              <th>Win rate</th>
              <th>Avg R</th>
              <th>Net P&amp;L</th>
              <th>Adherence</th>
              <th>Top leak</th>
            </tr>
          </thead>
          <tbody>
            {scorecard.map((row) => {
              const selected = activeSetup === row.id;
              return (
                <tr
                  key={row.id}
                  className={selected ? "is-selected" : undefined}
                  onClick={() => onSelect(selected ? "" : row.id)}
                >
                  <td>
                    <button
                      type="button"
                      className="pb-table-link"
                      aria-pressed={selected}
                      onClick={(e) => {
                        e.stopPropagation();
                        onSelect(selected ? "" : row.id);
                      }}
                    >
                      {titleOf(row.id)}
                    </button>
                  </td>
                  <td>{row.trades}</td>
                  <td>{row.win_rate == null ? "—" : `${row.win_rate}%`}</td>
                  <td className={row.avg_r > 0 ? "is-pos" : row.avg_r < 0 ? "is-neg" : ""}>
                    {formatR(row.avg_r)}
                  </td>
                  <td className={row.net_pnl > 0 ? "is-pos" : row.net_pnl < 0 ? "is-neg" : ""}>
                    {formatPnl(row.net_pnl)}
                  </td>
                  <td>{row.adherence_pct == null ? "—" : `${row.adherence_pct}%`}</td>
                  <td>
                    {row.top_leak ? (
                      <span className="pb-leak-tag">
                        <AlertTriangle size={12} /> {labelMap[row.top_leak] || row.top_leak}
                      </span>
                    ) : (
                      "—"
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </section>
  );
}

export function Review({ accountId, setAccountId }) {
  const [view, setView] = useState("Performance");
  const { day, setDay, setup, setSetup, book, edit, save } = useBook();
  const [period, setPeriod] = useState("Year");
  const [data, setData] = useState(null);
  const [error, setError] = useState("");
  const [limit, show] = useState(10);
  const [count, showLessons] = useState(6);
  const [search, searchFor] = useState("");
  const [start, end] = periodDates(day, period);

  useEffect(() => {
    const controller = new AbortController();
    setData(null);
    setError("");
    show(10);
    showLessons(6);
    const qs = new URLSearchParams({ start, end });
    if (accountId) qs.set("account_id", accountId);
    if (setup) qs.set("setup", setup);
    api("/personal-playbook/review?" + qs, { signal: controller.signal })
      .then((result) => {
        if (!controller.signal.aborted) setData(result);
      })
      .catch((e) => {
        if (!controller.signal.aborted) setError(e.message);
      });
    return () => controller.abort();
  }, [start, end, setup, accountId, book]);

  const account = data?.accounts.find(a => String(a.id) === accountId);

  const customChecks = book.checks || [];
  const labelMap = {
    ...metrics,
    ...Object.fromEntries(customChecks.map((c) => [c.id, c.label])),
  };

  const lessons =
    data?.lessons.filter((l) =>
      (l.day + " " + l.text).toLowerCase().includes(search.toLowerCase()),
    ) || [];

  async function appendLessonToSetup(lesson) {
    const target =
      book.setups.find((s) => s.id === setup) || book.setups[0];
    if (!target) return;
    const prefix = target.example ? target.example.trimEnd() + "\n\n" : "";
    const nextExample = (prefix + `[${lesson.day}] ` + lesson.text).slice(0, 4000);
    await save({
      ...book,
      setups: book.setups.map((s) => (s.id === target.id ? { ...s, example: nextExample } : s)),
    });
  }

  return (
    <>
      <section className="pb-stack pb-analysis">
        <SlidingSelection className="pb-period pr-tabs" role="group" aria-label="Review view" value={view}>
          {["Performance", "Accounts", "Lessons"].map(name =>
            <button key={name} type="button" data-slide-value={name} aria-pressed={view === name}
              onClick={() => setView(name)}>{name}</button>)}
        </SlidingSelection>
        <div className="pb-filters">
          <SlidingSelection
            className="pb-period"
            role="group"
            aria-label="Review period"
            value={period}
          >
            {["Day", "Week", "Month", "3 months", "Quarter", "Year"].map((p) => (
              <button
                key={p}
                type="button"
                data-slide-value={p}
                aria-pressed={p === period}
                onClick={() => setPeriod(p)}
              >
                {p}
              </button>
            ))}
          </SlidingSelection>
          <label>
            Date in period
            <input
              type="date"
              value={day}
              onChange={(e) => {
                if (validDay(e.target.value)) setDay(e.target.value);
              }}
            />
          </label>
          <label>Journal account
            <select value={accountId} onChange={e => setAccountId(e.target.value)} disabled={!data}>
              <option value="">All accounts</option>
              {accountId && !account && <option value={accountId}>{data ? "Unavailable account" : "Loading…"}</option>}
              {data?.accounts.map(a => <option value={a.id} key={a.id}>{a.name} · {a.type}</option>)}
            </select>
          </label>
          {view !== "Accounts" && <SetupPicker />}
        </div>
        <small>{start} → {end} · {view === "Accounts" ? "Evaluation outcomes by closing date" :
          (data?.trades.length ?? "…") + " Journal trades · Backtests excluded"}</small>
        {error ? (
          <p role="alert">{error}</p>
        ) : !data ? (
          <p>Reading Journal…</p>
        ) : (
          accountId && !account ? <p>Choose an available Journal account.</p> :
          view === "Accounts" ? <Accounts data={data} account={account} select={id => {
            setAccountId(id); setSetup(""); setView("Performance");
          }}/> : view === "Lessons" ? <>
            <Lessons data={data} account={account}/>
            <details className="pb-card pr-more">
              <summary>Session reflections · {data.lessons.length}</summary>
              <section className="pb-stack" id="pb-lessons" tabIndex={-1}>
                <div className="pb-row">
                  <h2>Journal lessons</h2>
                  <input
                    aria-label="Search lessons"
                    type="search"
                    placeholder="Search lessons"
                    value={search}
                    onChange={(e) => searchFor(e.target.value)}
                  />
                </div>
                {!lessons.length && (
                  <p className="pb-card">
                    No matching lessons. Save a reflection under “After the
                    session” in Journal to see it here.
                  </p>
                )}
                {lessons.slice(0, count).map((l) => (
                  <article key={l.day} className="pb-card pb-lesson-card">
                    <div className="pb-row">
                      <a href={"/journal?day=" + l.day + "&section=lesson"}>
                        {l.day} ↗
                      </a>
                      <div className="pb-row">
                        <button
                          type="button"
                          className="pb-btn pb-btn-sm"
                          onClick={() =>
                            edit("plan", null, {
                              title: "Journal · " + l.day,
                              body: l.text.slice(0, 4000),
                            })
                          }
                        >
                          To plan
                        </button>
                        {book.setups.length > 0 && (
                          <button
                            type="button"
                            className="pb-btn pb-btn-sm"
                            title={`Append lesson to ${(book.setups.find((s) => s.id === setup) || book.setups[0]).title}`}
                            onClick={() => appendLessonToSetup(l)}
                          >
                            To setup
                          </button>
                        )}
                        <button
                          type="button"
                          className="pb-btn pb-btn-sm"
                          onClick={() =>
                            edit("studies", null, {
                              title: `Study · ${l.day}`,
                              method: l.text.slice(0, 4000),
                              status: "Question",
                            })
                          }
                        >
                          To research
                        </button>
                      </div>
                    </div>
                    <p>{l.text}</p>
                    {l.text.length > 4000 && (
                      <small>
                        Plan cards hold the first 4,000 characters. The full lesson stays here.
                      </small>
                    )}
                  </article>
                ))}
                {lessons.length > count && (
                  <button
                    type="button"
                    className="pb-btn"
                    onClick={() => showLessons(count + 6)}
                  >
                    More lessons
                  </button>
                )}
              </section>
            </details>
          </> : <>
            <Performance data={data} account={account} setView={setView} day={day}/>
            <details className="pb-card pr-more">
              <summary>Rules, targets &amp; setup breakdown</summary>
              <div className="pb-stack">
        <div className="pb-row pb-analysis-head">
          <h2>Execution KPIs</h2>
          <div className="pb-row">
            <button
              type="button"
              className="pb-btn"
              onClick={() => edit("checks")}
            >
              <Plus size={15} /> Add custom check
            </button>
            <button
              type="button"
              className="pb-btn"
              onClick={() => edit("goals", book.goals)}
            >
              <Pencil size={15} />
              Edit targets
            </button>
          </div>
        </div>
            <div className="pb-kpis" aria-label="Execution checks">
              {Object.entries(metrics).map(([key, label]) => {
                const stat = data.metrics[key];
                const prev = data.previous_metrics?.[key];
                const pct = kpiPct(stat);
                const delta = kpiDelta(stat, prev);
                const target = book.goals[key];
                const tone = barTone(pct, target);
                return (
                  <article key={key} className={`pb-card pb-kpi-card ${tone}`}>
                    <b>{label}</b>
                    <div className="pb-kpi-value-row">
                      <strong>{pct === null ? "—" : `${pct}%`}</strong>
                      {delta !== null && (
                        <span
                          className={`pb-delta ${delta > 0 ? "is-pos" : delta < 0 ? "is-neg" : ""}`}
                          title={`Compared to ${data.previous_period?.start} → ${data.previous_period?.end}`}
                        >
                          {delta > 0 ? `+${delta}%` : `${delta}%`}
                        </span>
                      )}
                    </div>
                    <div className="pb-track">
                      <i className={tone} style={{ width: `${Math.min(100, pct || 0)}%` }} />
                      {target != null && (
                        <span style={{ left: `min(calc(100% - 2px), ${target}%)` }} />
                      )}
                    </div>
                    <small>
                      {stat.yes} / {stat.answered} {key === "plan_followed" ? "days" : "trades"} ·{" "}
                      {stat.eligible - stat.answered} missing
                    </small>
                    <small>
                      {target == null ? "No target" : "Goal " + target + "%"}
                      {target != null && pct !== null
                        ? pct >= target
                          ? " · Met"
                          : " · Below"
                        : ""}
                    </small>
                  </article>
                );
              })}

              {customChecks.map((check) => {
                const stat = data.custom_metrics?.[check.id] || {
                  yes: 0,
                  answered: 0,
                  eligible: 0,
                };
                const prev = data.previous_custom_metrics?.[check.id];
                const pct = kpiPct(stat);
                const delta = kpiDelta(stat, prev);
                const target = check.goal;
                const tone = barTone(pct, target);
                return (
                  <article key={check.id} className={`pb-card pb-kpi-card ${tone}`}>
                    <div className="pb-row">
                      <b>{check.label}</b>
                      <Edit group="checks" item={check} />
                    </div>
                    <div className="pb-kpi-value-row">
                      <strong>{pct === null ? "—" : `${pct}%`}</strong>
                      {delta !== null && (
                        <span
                          className={`pb-delta ${delta > 0 ? "is-pos" : delta < 0 ? "is-neg" : ""}`}
                        >
                          {delta > 0 ? `+${delta}%` : `${delta}%`}
                        </span>
                      )}
                    </div>
                    <div className="pb-track">
                      <i className={tone} style={{ width: `${Math.min(100, pct || 0)}%` }} />
                      {target != null && (
                        <span style={{ left: `min(calc(100% - 2px), ${target}%)` }} />
                      )}
                    </div>
                    <small>
                      {stat.yes} / {stat.answered} trades · {stat.eligible - stat.answered} missing
                    </small>
                    <small>
                      {target == null ? "Custom check" : "Goal " + target + "%"}
                      {target != null && pct !== null
                        ? pct >= target
                          ? " · Met"
                          : " · Below"
                        : ""}
                    </small>
                  </article>
                );
              })}
            </div>

            <DisciplineMoneyPanel
              impact={data.discipline_impact}
              ruleCost={data.rule_cost}
              labelMap={labelMap}
            />

            <SetupScorecard
              scorecard={data.setup_scorecard}
              setups={book.setups}
              activeSetup={setup}
              onSelect={setSetup}
              labelMap={labelMap}
            />

              </div>
            </details>
            <details className="pb-card pr-more">
              <summary>Trade reviews · {data.trades.length}</summary>
              <section className="pb-card pb-index" id="pb-trades" tabIndex={-1}>
                <h2>Trade reviews</h2>
                {!data.trades.length && <p>No Journal trades for this selection.</p>}
                {data.trades.slice(0, limit).map((t) => {
                  const missedLabels = [
                    ...Object.entries(metrics)
                      .filter(([k]) => k !== "plan_followed" && t[k] === "No")
                      .map(([, label]) => label),
                    ...customChecks
                      .filter((c) => t.playbook_checks?.[c.id] === "No")
                      .map((c) => c.label),
                  ];
                  return (
                    <a
                      className="pb-review"
                      key={t.day + t.id}
                      href={`/journal?day=${t.day}&card=${t.id}&review=1`}
                    >
                      <div className="pb-row">
                        <b>
                          {t.symbol || "Trade"} {t.grade || ""} · {t.day}
                        </b>
                        <span className="pb-review-right">
                          {t.realised_r != null && (
                            <span
                              className={`pb-r-badge ${t.realised_r > 0 ? "is-pos" : t.realised_r < 0 ? "is-neg" : ""}`}
                            >
                              {formatR(t.realised_r)}
                            </span>
                          )}
                          {t.net_pnl != null && (
                            <span
                              className={`pb-pnl-small ${t.net_pnl > 0 ? "is-pos" : t.net_pnl < 0 ? "is-neg" : ""}`}
                            >
                              {formatPnl(t.net_pnl)}
                            </span>
                          )}
                          <ArrowUpRight size={15} />
                        </span>
                      </div>
                      <small>
                        {book.setups.find((s) => s.id === t.setup)?.title ||
                          (t.setup ? "Previous setup" : "Unassigned")}
                        {t.strategy ? ` · ${t.strategy}` : ""}
                      </small>
                      <small>Initial risk {t.risk_amount == null ? "unknown" : "$" + t.risk_amount} · Limit {t.cap == null ? "unset" : "$" + t.cap} · {t.within_limit == null ? "Unverified" : t.within_limit ? "Within limit" : "Over limit"}</small>
                      <p className={missedLabels.length ? "pb-review-miss" : ""}>
                        {missedLabels.length
                          ? missedLabels.map((l) => `${l} · No`).join(" · ")
                          : t.disciplined === true
                            ? "All execution checks met"
                            : "Review incomplete — click to finish"}
                      </p>
                    </a>
                  );
                })}
                {data.trades.length > limit && (
                  <button
                    type="button"
                    className="pb-btn"
                    onClick={() => show(limit + 10)}
                  >
                    More trades
                  </button>
                )}
              </section>
            </details>
          </>
        )}
      </section>
    </>
  );
}
