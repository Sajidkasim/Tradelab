import React, { createContext, useContext, useEffect, useState } from "react";
import { CandlestickChart, ChartNoAxesCombined, ListFilter, Plus, Settings2 } from "lucide-react";
import { api } from "./api";
import { labBase, replayEnabled } from "./paths";
import { prefetchRoute } from "./routeCache";
import SlidingSelection from "./SlidingSelection";

export const initialLabFilters = {
  scope: "All",
  strategy: "All strategies",
  direction: "Both",
  level: "Any level",
  timeframe: "Any timeframe",
  entry_timeframe: "Any timeframe",
  target_rr: "Any RR",
  weekday: "All days",
  confirmations: [],
  custom_fields: {},
  news: "Any news status",
  condition: "Any condition",
  window: "All sessions",
  symbol: "All markets",
  account_id: null,
  start: null,
  end: null,
};

const LabContext = createContext(null);

// Limit the current research to a single visit in this tab. No account data goes in URLs or storage.
export function LabWorkspaceProvider({ pathname, children }) {
  const inside =
    pathname === "/backtesting" ||
    Boolean(labBase && (pathname === labBase || pathname.startsWith(labBase + "/")));
  const scope = useState("All");
  const filters = useState(initialLabFilters);
  const [, setScope] = scope;
  const [, setFilters] = filters;
  useEffect(() => {
    function clear() {
      setScope("All");
      setFilters(initialLabFilters);
    }
    if (!inside) clear();
    window.addEventListener("primus:logout", clear);
    return () => window.removeEventListener("primus:logout", clear);
  }, [inside, setScope, setFilters]);
  return (
    <LabContext.Provider value={inside ? { scope, filters } : null}>{children}</LabContext.Provider>
  );
}

export function useLabField(key, initial) {
  const context = useContext(LabContext);
  const local = useState(initial);
  return context?.[key] ?? local;
}

export function useReplayContext() {
  const context = useContext(LabContext);
  const strategy = context?.filters[0].strategy;
  return {
    setup: strategy && !["All strategies", "Unclassified"].includes(strategy) ? strategy : "",
    review: () => context?.scope[1]("Backtesting"),
  };
}

const views = [
  ["analytics", "Analytics", ChartNoAxesCombined, "/lab"],
  ["backtesting", "Backtesting", CandlestickChart, "/backtesting"],
  ["trades", "Trades", ListFilter, "/lab#trades"],
];

export function LabWorkspaceBar({ view, onNavigate, onSettings, onNewSession, disabled }) {
  const replay = Boolean(onNewSession) || replayEnabled();
  const warm = (href) => () => prefetchRoute(href.split("#")[0], api);
  const newLabel = (
    <>
      <Plus size={16} aria-hidden="true" />
      New session
    </>
  );
  return (
    <header className="lab-workspace-bar">
      <h1>
        Strategy <em>Lab.</em>
      </h1>
      <SlidingSelection
        as="nav"
        className="lab-workspace-tabs"
        value={view}
        aria-label="Strategy Lab workspace"
        transitionKey="lab-workspace"
      >
        {views.map(([id, label, Icon, href]) => {
          if (id === "backtesting" && !replay) return null;
          return (
            <a
              key={id}
              href={href}
              data-slide-value={id}
              aria-current={view === id ? "page" : undefined}
              onMouseEnter={warm(href)}
              onFocus={warm(href)}
              onClick={(event) => {
                if (event.button || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey)
                  return;
                if (view === id || (onNavigate && id !== "backtesting")) {
                  event.preventDefault();
                  if (view !== id) onNavigate(id);
                }
              }}
            >
              <Icon size={16} aria-hidden="true" />
              {label}
            </a>
          );
        })}
      </SlidingSelection>
      <div className="lab-workspace-actions">
        {onSettings && (
          <button
            type="button"
            className="lab-workspace-settings"
            aria-label="Settings"
            title="Lab settings"
            onClick={onSettings}
          >
            <Settings2 size={16} aria-hidden="true" />
            <span>Settings</span>
          </button>
        )}
        {replay &&
          (onNewSession ? (
            <button
              type="button"
              className="lab-workspace-new"
              disabled={disabled}
              onClick={onNewSession}
            >
              {newLabel}
            </button>
          ) : (
            <a
              className="lab-workspace-new"
              href="/backtesting?new=1"
              onMouseEnter={warm("/backtesting")}
              onFocus={warm("/backtesting")}
            >
              {newLabel}
            </a>
          ))}
      </div>
    </header>
  );
}
