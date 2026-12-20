import React, { useState, useEffect } from "react";
import { Check, Link2 } from "lucide-react";
import { api } from "./api";
import { getCached, setCached } from "./routeCache";

export const questions = {
  waited_confirmation: "Waited for confirmation",
  stop_placed: "Protective stop in place",
  risk_respected: "Stayed within risk limits",
  exit_followed: "Followed the exit plan",
};

const META_KEY = "/personal-playbook/journal-meta";
let inflightMeta = null;

export function loadPlaybookJournalMeta() {
  const cached = getCached(META_KEY, 60_000);
  if (cached) return Promise.resolve(cached);
  if (!inflightMeta) {
    inflightMeta = api(META_KEY)
      .then((value) => {
        setCached(META_KEY, value);
        return value;
      })
      .finally(() => {
        inflightMeta = null;
      });
  }
  return inflightMeta;
}

function YesNoPills({ label, value, disabled, onSelect }) {
  return (
    <div className="pj-pb-check-row">
      <span className="pj-pb-check-label">{label}</span>
      <div className="pj-pb-pills" role="group" aria-label={label}>
        {["Yes", "No"].map((opt) => {
          const active = value === opt;
          return (
            <button
              key={opt}
              type="button"
              disabled={disabled}
              aria-pressed={active}
              className={`pj-pb-pill${active ? (opt === "Yes" ? " is-yes" : " is-no") : ""}`}
              onClick={() => onSelect(active ? null : opt)}
            >
              {opt}
            </button>
          );
        })}
      </div>
    </div>
  );
}

export function PlaybookChecks({ trade, busy, onChange, autoOpen = false }) {
  const [open, setOpen] = useState(Boolean(autoOpen));
  const [meta, setMeta] = useState(() => getCached(META_KEY, 60_000));
  const [error, setError] = useState("");

  useEffect(() => {
    if (autoOpen) setOpen(true);
  }, [autoOpen]);

  useEffect(() => {
    if (!open && !trade.playbook_setup) return;
    let alive = true;
    setError("");
    loadPlaybookJournalMeta()
      .then((data) => {
        if (alive) setMeta(data);
      })
      .catch((e) => {
        if (alive) setError(e.message);
      });
    return () => {
      alive = false;
    };
  }, [open, trade.playbook_setup]);

  // Live broker execution replays (`replay_id`) stay eligible; only backtests are excluded.
  if (trade.source === "backtest") return null;

  const list = meta?.setups || null;
  const customChecks = meta?.checks || [];
  const customValues = trade.playbook_checks || {};
  const totalChecks = 4 + customChecks.length;
  const answered =
    Object.keys(questions).filter((key) => trade[key]).length +
    customChecks.filter((c) => customValues[c.id]).length;
  const missed =
    Object.keys(questions).filter((key) => trade[key] === "No").length +
    customChecks.filter((c) => customValues[c.id] === "No").length;

  const selectedSetup = list?.find((item) => item.id === trade.playbook_setup) || null;
  const confluence = Array.isArray(trade.playbook_confluence) ? trade.playbook_confluence : [];

  function handleSetupChange(nextId) {
    const value = nextId || null;
    onChange(trade.id, "playbook_setup", value);
    if (!value) return;
    const match = list?.find((item) => item.id === value);
    if (match?.lab_strategy && !trade.lab_trade_id && !(trade.strategy || "").trim()) {
      onChange(trade.id, "strategy", match.lab_strategy);
    }
  }

  function handleCustomCheck(checkId, nextVal) {
    const next = { ...customValues };
    if (nextVal) next[checkId] = nextVal;
    else delete next[checkId];
    onChange(trade.id, "playbook_checks", Object.keys(next).length ? next : null);
  }

  function toggleConfluence(item) {
    const next = confluence.includes(item)
      ? confluence.filter((x) => x !== item)
      : [...confluence, item];
    onChange(trade.id, "playbook_confluence", next.length ? next : null);
  }

  const badgeTone =
    missed > 0 ? " is-miss" : answered === totalChecks && totalChecks > 0 ? " is-met" : "";

  return (
    <details
      className="pj-playbook-details"
      open={open}
      onToggle={(e) => setOpen(e.currentTarget.open)}
    >
      <summary>
        Playbook review
        <span className={`pj-pb-summary-pill${badgeTone}`}>
          {answered} / {totalChecks}
          {missed > 0 ? ` · ${missed} missed` : answered === totalChecks ? " · Met" : ""}
        </span>
        {selectedSetup && <span className="pj-pb-summary-setup">{selectedSetup.title}</span>}
      </summary>
      <div className="pj-playbook-body">
        <div className="pj-pb-setup-bar">
          <label className="pj-field">
            Playbook setup
            <select
              disabled={busy || !list}
              value={trade.playbook_setup || ""}
              onChange={(e) => handleSetupChange(e.target.value)}
            >
              <option value="">{list ? "Unassigned" : "Loading…"}</option>
              {trade.playbook_setup &&
                !list?.some((item) => item.id === trade.playbook_setup) && (
                  <option value={trade.playbook_setup}>Saved setup unavailable</option>
                )}
              {list?.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.title}
                </option>
              ))}
            </select>
          </label>
          {selectedSetup?.lab_strategy &&
            !trade.lab_trade_id &&
            trade.strategy !== selectedSetup.lab_strategy && (
              <button
                type="button"
                className="pj-pb-sync"
                disabled={busy}
                onClick={() => onChange(trade.id, "strategy", selectedSetup.lab_strategy)}
              >
                <Link2 size={13} aria-hidden="true" /> Sync Lab strategy: {selectedSetup.lab_strategy}
              </button>
            )}
        </div>

        {error && <span role="alert">{error}</span>}

        <div className="pj-pb-checks-grid">
          {Object.entries(questions).map(([key, title]) => (
            <YesNoPills
              key={key}
              label={title}
              value={trade[key] || null}
              disabled={busy}
              onSelect={(val) => onChange(trade.id, key, val)}
            />
          ))}
          {customChecks.map((check) => (
            <YesNoPills
              key={check.id}
              label={check.label}
              value={customValues[check.id] || null}
              disabled={busy}
              onSelect={(val) => handleCustomCheck(check.id, val)}
            />
          ))}
        </div>

        {Boolean(selectedSetup?.checklist?.length) && (
          <div className="pj-pb-confluence">
            <span className="pj-pb-confluence-title">Setup confluence checklist</span>
            <div className="pj-pb-confluence-list">
              {selectedSetup.checklist.map((item) => {
                const checked = confluence.includes(item);
                return (
                  <button
                    key={item}
                    type="button"
                    disabled={busy}
                    aria-pressed={checked}
                    className={`pj-pb-conf-chip${checked ? " is-checked" : ""}`}
                    onClick={() => toggleConfluence(item)}
                  >
                    {checked && <Check size={12} aria-hidden="true" />}
                    <span>{item}</span>
                  </button>
                );
              })}
            </div>
          </div>
        )}

        <a className="pj-playbook-link" href="/playbook?tab=setups">
          Manage setups &amp; checks ↗
        </a>
      </div>
    </details>
  );
}
