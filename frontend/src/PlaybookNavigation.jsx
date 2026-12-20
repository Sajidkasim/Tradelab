import React, { useState } from "react";
import {
  ArrowRight,
  BookOpen,
  Check,
  Clock3,
  ArrowDownUp,
  ArrowUp,
  ArrowUpRight,
  CalendarDays,
  ChartNoAxesCombined,
  Files,
  Lightbulb,
  LockKeyhole,
  Layers3,
  ShieldCheck,
  Activity,
  Crosshair,
  Sparkles,
} from "lucide-react";
import SlidingSelection from "./SlidingSelection";
import { useBook, Edit } from "./PlaybookEditor";
import { STARTER_BOOK } from "./playbook";

export const tabs = {
  plan: ["Trading plan", BookOpen, "Plan"],
  setups: ["Setups", Files, "Setups"],
  session: ["Plan a session", CalendarDays, "Session"],
  review: ["KPIs & lessons", ChartNoAxesCombined, "KPIs"],
  research: ["Research notes", Lightbulb, "Research"],
};

export function jumpTo(id) {
  const section = document.getElementById(id);
  if (!section) return;
  if (section.tagName === "DETAILS") section.open = true;
  section.focus({ preventScroll: true });
  section.scrollIntoView({
    block: "start",
    behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth",
  });
}

export function PlaybookHeader({ tab, setOrganising }) {
  const { book, day, go, organising } = useBook();
  return (
    <>
      <header className="pb-row pb-head" id="pb-title" tabIndex={-1}>
        <div className="pb-title">
          <h1>Playbook</h1>
          <span>
            <LockKeyhole size={12} aria-hidden="true" /> Private
          </span>
        </div>
        <div className="pb-row pb-tools">
          {tab !== "review" && (
            <button
              type="button"
              className="pb-btn pb-arrange"
              title={organising ? "Finish organising" : "Organise cards"}
              aria-label={organising ? "Finish organising" : "Organise cards"}
              aria-pressed={organising}
              onClick={() => setOrganising((current) => !current)}
            >
              {organising ? <Check size={16} /> : <ArrowDownUp size={15} />}
              <span>{organising ? "Done" : "Organise"}</span>
            </button>
          )}
          <a
            className="pb-btn pb-journal"
            href={"/journal?day=" + day}
            title="Open Journal"
            aria-label="Open Journal"
          >
            <BookOpen size={16} />
            <span>Journal</span> <ArrowUpRight size={14} />
          </a>
          {tab !== "session" && (
            <button
              type="button"
              className="pb-btn pb-primary"
              onClick={() => go("session")}
            >
              <span>Plan a session</span>
              <span className="pb-compact">Prepare</span>
              <ArrowRight size={15} />
            </button>
          )}
        </div>
      </header>
      <div className="pb-dock">
        <SlidingSelection as="nav" aria-label="Playbook sections" className="pb-nav" value={tab}>
          {Object.entries(tabs).map(([key, [label, Icon, short]]) => (
            <button
              key={key}
              type="button"
              aria-label={label}
              data-slide-value={key}
              aria-current={tab === key ? "page" : undefined}
              onClick={() => (tab === key ? jumpTo("pb-title") : go(key))}
            >
              <Icon size={17} aria-hidden="true" />
              <span className="pb-long">{label}</span>
              <span className="pb-compact">{short}</span>
              {key === "setups" && book.setups.length > 0 && (
                <span className="pb-count">{book.setups.length}</span>
              )}
              {key === "research" && book.studies.length > 0 && (
                <span className="pb-count">{book.studies.length}</span>
              )}
            </button>
          ))}
        </SlidingSelection>
        <button
          type="button"
          className="pb-icon pb-back-top"
          title="Back to top"
          aria-label="Back to top"
          onClick={() => jumpTo("pb-title")}
        >
          <ArrowUp size={16} />
        </button>
      </div>
      {organising && (
        <div className="pb-row pb-order-hint">
          <span>Use the arrows to reorder cards. Changes save as you go.</span>
          <button type="button" className="pb-btn pb-btn-sm" onClick={() => setOrganising(false)}>
            <Check size={15} /> Done
          </button>
        </div>
      )}
    </>
  );
}

// Decorative contour lines keep the cover independent of quotes and trade data.
function Contours() {
  return (
    <svg className="pb-contours" viewBox="0 0 340 320" fill="none" aria-hidden="true">
      {Array.from({ length: 24 }, (_, i) => (
        <path
          key={i}
          stroke="currentColor"
          strokeWidth=".9"
          d={[
            "M",
            -18,
            265 + i * 6,
            "C",
            96,
            210 + i * 8,
            92 + i * 5,
            322,
            151 + i * 5,
            164 + i * 5,
            "S",
            275 + i * 3,
            143 - i * 3,
            352,
            -35 + i * 7,
          ].join(" ")}
        />
      ))}
    </svg>
  );
}

const shortcuts = [
  ["map", Clock3, "Session map"],
  ["rules", ShieldCheck, "Rules"],
  ["regimes", Activity, "Conditions"],
  ["frames", Layers3, "Timeframes"],
];

export function PlanCover() {
  const { book, go, edit, save, busy } = useBook();
  const [expanded, setExpanded] = useState(false);
  const hasCover = book.hero?.title?.trim() || book.hero?.body?.trim();
  const cover = hasCover ? book.hero : book.plan[0];
  const empty =
    !hasCover &&
    !["plan", "windows", "setups", "frames", "regimes", "prompts", "studies", "checks"].some(
      (key) => book[key]?.length,
    ) &&
    !Object.values(book.goals || {}).some((v) => v != null);
  const longNote = cover?.body?.length > 300 || cover?.body?.split("\n").length > 5;

  return (
    <article className="pb-cover">
      <Contours />
      <div className="pb-cover-content">
        <div className="pb-row">
          <span className="pb-eyebrow">
            <Crosshair size={16} />
            Trading plan
          </span>
          <Edit group="hero" item={book.hero} />
        </div>
        <h2>{cover?.title || (cover ? "My trading plan" : "Build your trading plan")}</h2>
        {cover?.body && (
          <p id="pb-cover-copy" className={longNote && !expanded ? "pb-excerpt" : ""}>
            {cover.body}
          </p>
        )}
        {longNote && (
          <button
            type="button"
            className="pb-read-more"
            aria-expanded={expanded}
            aria-controls="pb-cover-copy"
            onClick={() => setExpanded(!expanded)}
          >
            {expanded ? "Show less" : "Read more"}
          </button>
        )}
        {!cover && (
          <p>
            Start with the conditions you wait for, what confirms an entry and when you step away.
          </p>
        )}
        {empty ? (
          <div className="pb-cover-actions">
            <button type="button" className="pb-btn" onClick={() => edit("hero", book.hero)}>
              Write my plan <ArrowRight size={15} />
            </button>
            <button
              type="button"
              className="pb-btn pb-cover-ghost"
              disabled={busy}
              onClick={() => save(STARTER_BOOK)}
            >
              <Sparkles size={15} /> Load NQ template
            </button>
          </div>
        ) : (
          <div className="pb-cover-actions">
            <button type="button" className="pb-btn" onClick={() => go("setups")}>
              {book.setups.length ? "View setups" : "Build a setup"} <ArrowRight size={15} />
            </button>
            {!cover && (
              <button
                type="button"
                className="pb-btn pb-cover-ghost"
                onClick={() => edit("hero", book.hero)}
              >
                Write my plan
              </button>
            )}
          </div>
        )}
      </div>
      <div className="pb-shortcuts" role="group" aria-label="Jump to plan section">
        {shortcuts.map(([key, Icon, label]) => (
          <button key={key} type="button" onClick={() => jumpTo("pb-" + key)}>
            <Icon size={16} aria-hidden="true" />
            {label}
          </button>
        ))}
      </div>
    </article>
  );
}
