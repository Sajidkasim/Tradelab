import React, { useEffect, useState, useRef } from "react";
import { ArrowUpRight, Pencil, Plus, Save } from "lucide-react";
import { api } from "./api";
import { useBook, Edit, Heading, metrics } from "./PlaybookEditor";
import { sequence, periodDates, validDay, planUpdate } from "./playbook";

function Gap({ append }) {
  const [symbol, setSymbol] = useState(""),
    [close, setClose] = useState(""),
    [opening, setOpening] = useState("");
  const [error, setError] = useState(""),
    [levels, setLevels] = useState(null),
    [busy, setBusy] = useState(false);
  const names = ["Low", "25%", "50%", "75%", "High"];
  async function calculate(e) {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      setLevels(
        await api("/personal-playbook/gap", {
          method: "POST",
          body: { close, opening },
        }),
      );
    } catch (e) {
      setError(
        e.status === 422
          ? "Use positive prices with up to eight decimal places."
          : e.message,
      );
    } finally {
      setBusy(false);
    }
  }
  function insert() {
    const text = levels.length
      ? levels.map((v, i) => names[i] + " " + v).join(" · ")
      : "Flat open";
    append(
      symbol.toUpperCase() + " RTH · " + close + " → " + opening + " · " + text,
    );
    setSymbol("");
    setClose("");
    setOpening("");
    setLevels(null);
  }
  return (
    <details className="pb-card pb-gap">
      <summary>Opening gap calculator</summary>
      <p>Use one instrument at a time. Enter regular-session prices only.</p>
      <form onSubmit={calculate}>
        <div className="pb-grid">
          {[
            ["Symbol", symbol, setSymbol],
            ["Previous close", close, setClose],
            ["Today’s open", opening, setOpening],
          ].map(([label, value, set], i) => (
            <label key={label}>
              {label}
              <input
                type={i ? "number" : "text"}
                step={i ? "any" : undefined}
                maxLength={30}
                disabled={busy}
                required
                value={value}
                onChange={(e) => {
                  set(e.target.value);
                  setLevels(null);
                }}
              />
            </label>
          ))}
        </div>
        <button className="pb-btn" disabled={busy}>
          Calculate quarters
        </button>
      </form>
      {error && <p role="alert">{error}</p>}
      {levels && (
        <>
          <div className="pb-prices">
            {levels.length ? (
              levels.map((v, i) => (
                <span key={i}>
                  {names[i]}
                  <b>{v}</b>
                </span>
              ))
            ) : (
              <p>Flat open · No gap</p>
            )}
          </div>
          <button className="pb-btn" onClick={insert}>
            <Plus size={15} />
            Add to plan
          </button>
        </>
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
  const { book, day, setDay, dirty, setup } = useBook();
  const [row, setRow] = useState(null),
    [text, setText] = useState(""),
    [busy, setBusy] = useState(false);
  const [error, setError] = useState(""),
    [message, setMessage] = useState(""),
    [retry, setRetry] = useState(0);
  const [condition, setCondition] = useState(""),
    [frame, setFrame] = useState("");
  const area = useRef(null);
  const model = book.setups.find((s) => s.id === setup),
    tf = book.frames.find((f) => f.id === frame),
    regime = book.regimes.find((r) => r.id === condition);
  useEffect(() => {
    const c = new AbortController();
    setRow(null);
    setError("");
    setMessage("");
    setText("");
    setCondition("");
    setFrame("");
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
  function update(value) {
    setText(value);
    dirty.current = value !== row.plan;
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
  async function submit() {
    setBusy(true);
    setError("");
    try {
      const result = await api("/journal/" + day, {
        method: "PUT",
        body: planUpdate(row, text),
      });
      setRow(result);
      setText(result.plan);
      dirty.current = false;
      setMessage("Saved to your Journal");
    } catch (e) {
      setError(
        e.status === 409
          ? "This plan changed elsewhere. Copy your draft before reloading the saved plan."
          : e.message,
      );
    } finally {
      setBusy(false);
    }
  }
  const choices = [
    model && "Setup · " + model.title,
    regime && "Condition · " + regime.title,
    tf && "Timeframes · " + sequence(tf),
    tf?.execution && "Execution · " + tf.execution,
    tf?.management && "Management · " + tf.management,
  ].filter(Boolean);
  const missing = book.prompts.filter(
    (p) =>
      !text
        .split("\n")
        .some((l) => l === p.title || l.startsWith(p.title + " — ")),
  );
  return (
    <>
      <div className="pb-row">
        <h2>Plan a session</h2>
        <label>
          Journal date
          <input
            type="date"
            value={day}
            disabled={busy}
            onChange={(e) => {
              const v = e.target.value;
              if (
                v !== day &&
                validDay(v) &&
                (!dirty.current || confirm("Discard unsaved session notes?"))
              ) {
                dirty.current = false;
                setDay(v);
              }
            }}
          />
        </label>
      </div>
      <div className="pb-split">
        <div className="pb-stack">
          {row ? (
            <>
              <section className="pb-card pb-stack">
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
                <p>
                  These notes are shared with the plan for this date in Journal.
                  Use the shortcuts below to add a selection or write freely.
                </p>
                <fieldset disabled={busy} className="pb-stack">
                  <div className="pb-grid">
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
                        value={frame}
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
                          <p>
                            {model.trigger || "Define a trigger in Setups."}
                          </p>
                          <b>Invalidation</b>
                          <p>
                            {model.invalidation ||
                              "Define invalidation in Setups."}
                          </p>
                        </>
                      )}
                      <button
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
                        className="pb-btn"
                        disabled={!missing.length}
                        onClick={() =>
                          append(
                            missing.map((p) => p.title + " — ").join("\n\n"),
                          )
                        }
                      >
                        <Plus size={15} />
                        Insert missing prompts
                      </button>
                    </div>
                  )}
                  <label>
                    Journal plan
                    <textarea
                      aria-label="Journal plan"
                      ref={area}
                      maxLength={12000}
                      rows={14}
                      value={text}
                      placeholder="What do I need to see today?"
                      onChange={(e) => update(e.target.value)}
                    />
                  </label>
                  <div className="pb-row">
                    <small>
                      {text.length.toLocaleString()} / 12,000{" "}
                      {text !== row.plan ? " · Unsaved" : ""}
                    </small>
                    <button
                      className="pb-btn pb-primary"
                      onClick={submit}
                      disabled={text === row.plan}
                    >
                      <Save size={15} />
                      {busy ? "Saving…" : "Save to Journal"}
                    </button>
                  </div>
                </fieldset>
                {message && <p role="status">{message}</p>}
                {error && (
                  <p role="alert">
                    {error}{" "}
                    <button
                      className="pb-btn"
                      onClick={() => {
                        if (confirm("Discard the draft and reload Journal?")) {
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
              <button className="pb-btn" onClick={() => setRetry((n) => n + 1)}>
                Retry
              </button>
            </p>
          ) : (
            <p>Loading Journal…</p>
          )}
        </div>
        <div className="pb-stack">
          {map}
          <aside className="pb-card pb-index">
            <Heading title="Prompts" group="prompts" />
            {!book.prompts.length && (
              <p>Build a reusable checklist for your daily plan.</p>
            )}
            {book.prompts.map((p) => (
              <div className="pb-line" key={p.id}>
                <details>
                  <summary>{p.title}</summary>
                  <p>{p.body}</p>
                  <button
                    className="pb-btn"
                    disabled={!row || busy}
                    onClick={() => append(p.title + " — ")}
                  >
                    Insert
                  </button>
                </details>
                <Edit group="prompts" item={p} />
              </div>
            ))}
          </aside>
        </div>
      </div>
    </>
  );
}

export function Review() {
  const { day, setDay, setup, book, edit } = useBook();
  const [period, setPeriod] = useState("Year"),
    [data, setData] = useState(null),
    [error, setError] = useState("");
  const [limit, show] = useState(10),
    [count, showLessons] = useState(6),
    [search, searchFor] = useState("");
  const [start, end] = periodDates(day, period);
  useEffect(() => {
    const controller = new AbortController();
    setData(null);
    setError("");
    show(10);
    showLessons(6);
    const qs = new URLSearchParams({ start, end });
    if (setup) qs.set("setup", setup);
    api("/personal-playbook/review?" + qs, { signal: controller.signal })
      .then((result) => {
        if (!controller.signal.aborted) setData(result);
      })
      .catch((e) => {
        if (!controller.signal.aborted) setError(e.message);
      });
    return () => controller.abort();
  }, [start, end, setup]);
  const lessons =
    data?.lessons.filter((l) =>
      (l.day + " " + l.text).toLowerCase().includes(search.toLowerCase()),
    ) || [];
  return (
    <>
      <section className="pb-stack">
        <div className="pb-row">
          <h2>Execution KPIs</h2>
          <button className="pb-btn" onClick={() => edit("goals", book.goals)}>
            <Pencil size={15} />
            Edit targets
          </button>
        </div>
        <div className="pb-filters">
          <div className="pb-period">
            {["Day", "Week", "Month", "Quarter", "Year"].map((p) => (
              <button
                key={p}
                aria-pressed={p === period}
                onClick={() => setPeriod(p)}
              >
                {p}
              </button>
            ))}
          </div>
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
          <SetupPicker />
        </div>
        <p>
          {start} → {end} · {data?.trades.length ?? "…"} Journal trades.
          Backtests and replays excluded.
        </p>
        {error ? (
          <p role="alert">{error}</p>
        ) : !data ? (
          <p>Reading Journal…</p>
        ) : (
          <>
            <div className="pb-kpis">
              {Object.entries(metrics).map(([key, label]) => {
                const { yes, answered, eligible } = data.metrics[key],
                  pct = answered ? (100 * yes) / answered : null,
                  target = book.goals[key];
                return (
                  <article key={key} className="pb-card">
                    <b>{label}</b>
                    <strong>
                      {pct === null ? "—" : Number(pct.toFixed(1)) + "%"}
                    </strong>
                    <div className="pb-track">
                      <i style={{ width: (pct || 0) + "%" }} />
                      {target != null && (
                        <span style={{ left: target + "%" }} />
                      )}
                    </div>
                    <small>
                      {yes} / {answered}{" "}
                      {key === "plan_followed" ? "days" : "trades"} ·{" "}
                      {eligible - answered} missing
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
            </div>
            <p>
              Each rate uses answered checks only. “Partly” counts as an
              answered day that fell short of full adherence. Complete the
              checks under Playbook review on each Journal trade. Lessons and
              plan adherence apply to the whole day.
            </p>
            <div className="pb-split">
              <section className="pb-stack">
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
                  <article key={l.day} className="pb-card">
                    <div className="pb-row">
                      <a href={"/journal?day=" + l.day + "&section=lesson"}>
                        {l.day} ↗
                      </a>
                      <button
                        className="pb-btn"
                        onClick={() =>
                          edit("plan", null, {
                            title: "Journal · " + l.day,
                            body: l.text.slice(0, 4000),
                          })
                        }
                      >
                        Copy to plan
                      </button>
                    </div>
                    <p>{l.text}</p>
                    {l.text.length > 4000 && (
                      <small>
                        Plan cards hold the first 4,000 characters. The full
                        lesson stays here.
                      </small>
                    )}
                  </article>
                ))}
                {lessons.length > count && (
                  <button
                    className="pb-btn"
                    onClick={() => showLessons(count + 6)}
                  >
                    More lessons
                  </button>
                )}
              </section>
              <section className="pb-card pb-index">
                <h2>Trade reviews</h2>
                {!data.trades.length && (
                  <p>No Journal trades for this selection.</p>
                )}
                {data.trades.slice(0, limit).map((t) => (
                  <a
                    className="pb-review"
                    key={t.day + t.id}
                    href={"/journal?day=" + t.day + "&card=" + t.id}
                  >
                    <div className="pb-row">
                      <b>
                        {t.symbol || "Trade"} {t.grade || ""} · {t.day}
                      </b>
                      <ArrowUpRight size={16} />
                    </div>
                    <small>
                      {book.setups.find((s) => s.id === t.setup)?.title ||
                        (t.setup ? "Previous setup" : "Unassigned")}
                    </small>
                    <p>
                      {Object.entries(metrics)
                        .filter(([k]) => t[k] === "No")
                        .map(([, label]) => label + " · No")
                        .join("\n") ||
                        (Object.keys(metrics).filter((k) => t[k] === "Yes")
                          .length === 4
                          ? "All four checks met"
                          : "Review incomplete")}
                    </p>
                  </a>
                ))}
                {data.trades.length > limit && (
                  <button className="pb-btn" onClick={() => show(limit + 10)}>
                    More trades
                  </button>
                )}
              </section>
            </div>
          </>
        )}
      </section>
    </>
  );
}
