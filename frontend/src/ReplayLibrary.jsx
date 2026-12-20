import React, { useState } from "react";
import { ArrowUpRight, CalendarDays, FlaskConical, Play, Search, Trash2, X } from "lucide-react";
import { Button } from "./components";
import { navigateTo } from "./paths";
import SlidingSelection from "./SlidingSelection";

const cash = (value) =>
  new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(value);
const clock = (value) =>
  new Date(value).toLocaleTimeString("en-GB", { timeZone: "UTC", hour: "2-digit", minute: "2-digit" });

function ReplayIllustration() {
  const closes = [
    133, 115, 124, 87, 100, 108, 96, 62, 87, 69, 68, 40, 55, 82, 79, 104, 95, 63, 67, 43, 51, 22, 38,
  ];
  return (
    <svg className="lab-replay-illustration" aria-hidden="true" viewBox="0 0 460 164" fill="none">
      <defs>
        <pattern id="lab-replay-grid" width="40" height="32" patternUnits="userSpaceOnUse">
          <path d="M0 32V0H40" stroke="#d6f3ce" strokeOpacity=".22" />
        </pattern>
      </defs>
      <rect width="460" height="164" fill="url(#lab-replay-grid)" />
      <path d="M0 63H460M0 104H460" stroke="#c3e4af" strokeOpacity=".48" strokeDasharray="3 5" />
      {closes.map((y, i) => {
        const start = closes[i - 1] ?? 141;
        const color = y < start ? "#d1f68b" : "#75a391";
        const x = i * 20 + 10;
        return (
          <g key={i} stroke={color}>
            <path d={"M" + x + " " + (Math.min(start, y) - 9) + "V" + (Math.max(start, y) + 8)} />
            <rect
              x={x - 5}
              y={Math.min(y, start)}
              width="10"
              height={Math.max(Math.abs(start - y), 2)}
              rx="1.5"
              fill={y < start ? color : "#183a2e"}
            />
          </g>
        );
      })}
    </svg>
  );
}

export default function ReplayLibrary({
  sessions,
  setup,
  review,
  busy,
  resume,
  confirmDelete,
  selectedSessions,
  setSelectedSessions,
}) {
  const [filter, setFilter] = useState("all");
  const [query, setQuery] = useState("");
  const completed = sessions.filter((item) => item.finished).length;
  const needle = query.trim().toLowerCase();
  const visible = sessions.filter(
    (item) =>
      (filter === "all" || Boolean(item.finished) === (filter === "completed")) &&
      [item.instrument, item.name, item.day].join(" ").toLowerCase().includes(needle),
  );
  function show(status, search) {
    setFilter(status);
    setQuery(search);
    setSelectedSessions([]);
  }
  return (
    <>
      <section className="lab-replay-intro">
        <ReplayIllustration />
        <div>
          <h2>Your practice desk.</h2>
          <p>
            {setup ? (
              <>
                Testing <strong>{setup}</strong>? New sessions start with this name.
              </>
            ) : (
              "Replay a trading day, test a setup and review each decision."
            )}{" "}
            Send closed trades to the Lab from the replay chart.
          </p>
          <button
            type="button"
            onClick={() => {
              review();
              navigateTo("/lab");
            }}
          >
            View backtest results <ArrowUpRight size={16} />
          </button>
        </div>
      </section>
      {!sessions.length ? (
        <div className="bt-session-empty">
          <FlaskConical size={32} />
          <h2>Your first session starts here.</h2>
          <p>Choose New session to pick a market and a date.</p>
        </div>
      ) : (
        <section
          className="bt-saved-sessions lab-session-library"
          aria-label="Saved backtesting sessions"
        >
          <header>
            <h2>
              Sessions <span>{sessions.length}</span>
            </h2>
            <SlidingSelection
              className="lab-session-status"
              role="group"
              aria-label="Session status"
              value={filter}
            >
              {[
                ["all", "All"],
                ["open", "In progress"],
                ["completed", "Completed"],
              ].map(([value, label]) => (
                <button
                  type="button"
                  key={value}
                  aria-pressed={filter === value}
                  data-slide-value={value}
                  onClick={() => show(value, query)}
                >
                  {label}
                  {value !== "all" && (
                    <span>{value === "completed" ? completed : sessions.length - completed}</span>
                  )}
                </button>
              ))}
            </SlidingSelection>
            <div className="lab-session-search">
              <Search size={16} aria-hidden="true" />
              <input
                aria-label="Search sessions"
                placeholder="Name, market or date"
                value={query}
                onChange={(e) => show(filter, e.target.value)}
              />
              {query && (
                <button type="button" aria-label="Clear search" onClick={() => show(filter, "")}>
                  <X size={15} />
                </button>
              )}
            </div>
          </header>
          {!visible.length && (
            <div className="lab-no-sessions">
              <p role="status">No sessions match this view.</p>
              <Button onClick={() => show("all", "")}>Show all sessions</Button>
            </div>
          )}
          {visible.map((item) => {
            const delta = (item.equity ?? item.capital) - item.capital;
            const pct = item.capital > 0 ? (delta / item.capital) * 100 : 0;
            const dir = delta > 0.01 ? "is-up" : delta < -0.01 ? "is-down" : "is-flat";
            return (
              <article className="bt-session-card" key={item.id}>
                <input
                  type="checkbox"
                  aria-label={`Select ${item.name}`}
                  checked={selectedSessions.includes(item.id)}
                  onChange={(e) =>
                    setSelectedSessions((ids) =>
                      e.target.checked ? [...ids, item.id] : ids.filter((id) => id !== item.id),
                    )
                  }
                />
                <div className="bt-session-symbol">{item.instrument}</div>
                <div className="bt-session-info">
                  <h3>{item.name}</h3>
                  <p>
                    <CalendarDays size={13} />
                    {item.day} · {clock(item.clock)} UTC · {item.finished ? "Completed" : "In progress"}
                  </p>
                  <small>
                    {item.closed} closed trades · Start {cash(item.capital)}
                  </small>
                </div>
                <div className="bt-session-perf">
                  <strong>{cash(item.equity)}</strong>
                  <span className={`bt-session-pnl ${dir}`}>
                    {delta > 0 ? "+" : ""}
                    {cash(delta)} ({pct >= 0 ? "+" : ""}
                    {pct.toFixed(1)}%)
                  </span>
                </div>
                <Button className="lab-replay-resume" disabled={busy} onClick={() => resume(item.id)}>
                  <Play size={15} />
                  {item.finished ? "View" : "Resume"}
                </Button>
                <Button
                  className="lab-replay-delete"
                  disabled={busy}
                  aria-label={`Delete ${item.name}`}
                  onClick={() => confirmDelete([item])}
                >
                  <Trash2 size={16} />
                </Button>
              </article>
            );
          })}
        </section>
      )}
    </>
  );
}
