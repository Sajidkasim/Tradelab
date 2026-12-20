import React, { useState, useEffect } from "react";
import { api } from "./api";

export const questions = {
  waited_confirmation: "Waited for confirmation",
  stop_placed: "Protective stop in place",
  risk_respected: "Stayed within risk limits",
  exit_followed: "Followed the exit plan",
};

export function PlaybookChecks({ trade, busy, onChange }) {
  const [open, setOpen] = useState(false);
  const [list, setList] = useState(null);
  const [error, setError] = useState("");
  useEffect(() => {
    if (!open) return;
    const controller = new AbortController();
    setError("");
    api("/personal-playbook/setups", { signal: controller.signal })
      .then(setList)
      .catch((e) => {
        if (!controller.signal.aborted) setError(e.message);
      });
    return () => controller.abort();
  }, [open]);
  if (trade.replay_id || trade.source === "backtest") return null;
  const answered = Object.keys(questions).filter((key) => trade[key]).length;
  return (
    <details
      className="pj-confirmation-details"
      onToggle={(e) => setOpen(e.currentTarget.open)}
    >
      <summary>
        Playbook review <span>{answered} / 4</span>
      </summary>
      <div className="pj-playbook-review">
        <label className="pj-field">
          Playbook setup
          <select
            disabled={busy || !list}
            value={trade.playbook_setup || ""}
            onChange={(e) =>
              onChange(trade.id, "playbook_setup", e.target.value || null)
            }
          >
            <option value="">{list ? "Unassigned" : "Loading…"}</option>
            {trade.playbook_setup &&
              !list?.some((item) => item.id === trade.playbook_setup) && (
                <option value={trade.playbook_setup}>
                  Saved setup unavailable
                </option>
              )}
            {list?.map((item) => (
              <option key={item.id} value={item.id}>
                {item.title}
              </option>
            ))}
          </select>
        </label>
        {error && <span role="alert">{error}</span>}
        {Object.entries(questions).map(([key, title]) => (
          <label className="pj-field" key={key}>
            {title}
            <select
              disabled={busy}
              value={trade[key] || ""}
              onChange={(e) => onChange(trade.id, key, e.target.value || null)}
            >
              <option value="">Unanswered</option>
              <option>Yes</option>
              <option>No</option>
            </select>
          </label>
        ))}
        <a className="pj-playbook-link" href="/personal-playbook?tab=setups">
          Manage setups ↗
        </a>
      </div>
    </details>
  );
}
