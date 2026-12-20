import React, {
  createContext,
  useContext,
  useEffect,
  useRef,
  useState,
} from "react";
import { ArrowDown, ArrowUp, Pencil, Plus, Trash2, X } from "lucide-react";
import { questions } from "./PlaybookChecks";
import { replaceCard, sequence } from "./playbook";

export const PlaybookContext = createContext(null);
export const useBook = () => useContext(PlaybookContext);

export const metrics = {
  ...questions,
  plan_followed: "Followed the session plan",
};

export const setupFields = {
  context: "Where it forms",
  trigger: "Entry confirmation",
  invalidation: "Invalidation",
  target: "Objective",
  management: "Management",
  example: "Example & lessons",
};

const fields = {
  hero: { title: "Headline", body: "What you want to remember before each session" },
  plan: { title: "Title", body: "Notes" },
  prompts: { title: "Prompt", body: "Reminder" },
  windows: {
    time: "Display label (e.g. 09:30–11:00 NY)",
    title: "Window",
    start: "Start clock (optional)",
    end: "End clock (optional)",
    timezone: "Clock time zone",
    body: "What to watch",
  },
  regimes: { title: "Condition", shape: "Illustration", body: "What to watch" },
  frames: {
    level: "Key level",
    structure: "Structure",
    reaction: "Reaction",
    execution: "Execution",
    management: "Management chart",
    body: "When to use it",
  },
  setups: {
    title: "Setup name",
    lab_strategy: "Linked Strategy Lab strategy (optional)",
    frame_id: "Default timeframe sequence (optional)",
    ...setupFields,
    checklist: "Confluence checklist (one item per line)",
  },
  studies: {
    title: "Question",
    status: "Status",
    method: "How to test it",
    result: "Findings and next steps",
  },
  checks: {
    label: "Check question",
    goal: "Target adherence (%) — optional",
  },
  goals: metrics,
};

const shapes = {
  none: "No chart",
  "wide-trend": "Wide trend",
  "wide-chop": "Wide range",
  "tight-trend": "Narrow trend",
  "tight-chop": "Narrow range",
};

const titles = {
  hero: "playbook cover",
  plan: "plan card",
  prompts: "session prompt",
  windows: "time window",
  regimes: "market condition",
  frames: "timeframe sequence",
  setups: "setup",
  studies: "research question",
  checks: "custom execution check",
  goals: "KPI targets",
};

const short = ["time", "title", "label", "level", "structure", "reaction", "execution"];

export function ConfirmModal({ config, onResolve }) {
  const ref = useRef(null);
  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (!dialog.open) dialog.showModal();
    return () => {
      if (dialog.open) dialog.close();
    };
  }, [config]);

  if (!config) return null;
  return (
    <dialog
      ref={ref}
      className="pb-modal pb-confirm-modal"
      aria-labelledby="pb-confirm-title"
      onCancel={(e) => {
        e.preventDefault();
        onResolve(false);
      }}
    >
      <div className="pb-confirm-inner">
        <header className="pb-row">
          <h2 id="pb-confirm-title">{config.title || "Confirm action"}</h2>
          <button
            type="button"
            aria-label="Close confirmation"
            className="pb-icon"
            onClick={() => onResolve(false)}
          >
            <X size={18} />
          </button>
        </header>
        <div className="pb-fields">
          <p>{config.message}</p>
        </div>
        <footer className="pb-row">
          <button type="button" className="pb-btn" onClick={() => onResolve(false)}>
            {config.cancelLabel || "Cancel"}
          </button>
          <button
            type="button"
            className={`pb-btn ${config.danger ? "pb-danger-btn" : "pb-primary"}`}
            onClick={() => onResolve(true)}
          >
            {config.confirmLabel || "Confirm"}
          </button>
        </footer>
      </div>
    </dialog>
  );
}

export function Edit({ group, item }) {
  const { edit } = useBook();
  const name = item?.title || item?.label || item?.level || titles[group];
  return (
    <button
      type="button"
      className="pb-icon"
      aria-label={"Edit " + name}
      title={"Edit " + name}
      onClick={() => edit(group, item)}
    >
      <Pencil size={15} />
    </button>
  );
}

export function MoveButtons({ group, id, index, total }) {
  const { reorder, busy, organising } = useBook();
  if (!organising || total <= 1) return null;
  return (
    <span className="pb-move-group">
      <button
        type="button"
        className="pb-icon pb-move-btn"
        disabled={busy || index === 0}
        aria-label="Move up"
        title="Move up"
        onClick={() => reorder(group, id, -1)}
      >
        <ArrowUp size={14} />
      </button>
      <button
        type="button"
        className="pb-icon pb-move-btn"
        disabled={busy || index >= total - 1}
        aria-label="Move down"
        title="Move down"
        onClick={() => reorder(group, id, 1)}
      >
        <ArrowDown size={14} />
      </button>
    </span>
  );
}

export function Add({ group, label }) {
  const { edit } = useBook();
  return (
    <button className="pb-btn" type="button" onClick={() => edit(group)}>
      <Plus size={15} />
      {label || "Add " + titles[group]}
    </button>
  );
}

export function Heading({ title, group, children }) {
  return (
    <div className="pb-row pb-section">
      <h2>{title}</h2>
      <div className="pb-row">
        {group && <Add group={group} />}
        {children}
      </div>
    </div>
  );
}

export function Editor({ group, item, initial, close }) {
  const { book, save, reloadBook, busy, error, lab_strategies = [], askConfirm } = useBook();
  const modal = useRef(null);
  const goals = group === "goals";
  const hero = group === "hero";
  const isCheck = group === "checks";

  const [draft, setDraft] = useState(() => {
    if (hero) return { title: book.hero?.title || "", body: book.hero?.body || "", ...initial };
    if (goals) {
      const customGoals = Object.fromEntries(
        (book.checks || []).map((c) => [`custom:${c.id}`, c.goal ?? null]),
      );
      return { ...(item || book.goals), ...customGoals };
    }
    if (item) {
      return {
        ...item,
        ...(group === "setups"
          ? {
              checklistText: Array.isArray(item.checklist) ? item.checklist.join("\n") : "",
              lab_strategy: item.lab_strategy || "",
              frame_id: item.frame_id || "",
            }
          : {}),
      };
    }
    return {
      id: crypto.randomUUID(),
      ...(group === "studies"
        ? { status: "Question" }
        : group === "regimes"
          ? { shape: "none" }
          : group === "windows"
            ? { start: "", end: "", timezone: "America/New_York" }
            : group === "setups"
              ? { lab_strategy: "", frame_id: "", checklistText: "", images: [] }
              : isCheck
                ? { label: "", goal: null }
                : {}),
      ...initial,
    };
  });

  const [position, setPosition] = useState(() =>
    goals || hero
      ? 0
      : item
        ? (book[group] || []).findIndex((x) => x.id === item.id)
        : (book[group] || []).length,
  );
  const [dirty, setDirty] = useState(false);

  useEffect(() => {
    const dialog = modal.current;
    if (!dialog) return;
    if (!dialog.open) dialog.showModal();
    return () => {
      if (dialog.open) dialog.close();
    };
  }, []);

  useEffect(() => {
    if (!dirty) return;
    const leave = (e) => {
      e.preventDefault();
      e.returnValue = "";
    };
    const preventSpa = (e) => {
      e.preventDefault();
      askConfirm({
        title: "Unsaved changes",
        message: "Discard your unsaved Playbook edits before leaving?",
        confirmLabel: "Discard",
        danger: true,
      }).then((ok) => {
        if (ok) {
          setDirty(false);
          close();
        }
      });
    };
    window.addEventListener("beforeunload", leave);
    window.addEventListener("primus:before-navigate", preventSpa);
    return () => {
      window.removeEventListener("beforeunload", leave);
      window.removeEventListener("primus:before-navigate", preventSpa);
    };
  }, [dirty, askConfirm, close]);

  async function cancel() {
    if (busy) return;
    if (!dirty) {
      close();
      return;
    }
    const ok = await askConfirm({
      title: "Discard edits?",
      message: "You have unsaved changes in this editor. Discard them?",
      confirmLabel: "Discard",
      danger: true,
    });
    if (ok) close();
  }

  async function remove() {
    const ok = await askConfirm({
      title: `Remove ${titles[group]}?`,
      message:
        group === "setups"
          ? "Remove this setup and its attached chart examples? Existing Journal records keep the reference."
          : "Remove this card from your Playbook?",
      confirmLabel: "Remove",
      danger: true,
    });
    if (!ok) return;
    if (
      await save({
        ...book,
        [group]: (book[group] || []).filter((x) => x.id !== item.id),
      })
    ) {
      close();
    }
  }

  async function submit(e) {
    e.preventDefault();
    if (goals) {
      const nextGoals = {};
      for (const k of Object.keys(metrics)) {
        nextGoals[k] = draft[k] === "" || draft[k] == null ? null : Number(draft[k]);
      }
      const nextChecks = (book.checks || []).map((c) => {
        const raw = draft[`custom:${c.id}`];
        return { ...c, goal: raw === "" || raw == null ? null : Number(raw) };
      });
      if (await save({ ...book, goals: nextGoals, checks: nextChecks })) close();
      return;
    }

    let prepared = { ...draft };
    if (group === "setups") {
      const checklist = String(prepared.checklistText || "")
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter(Boolean)
        .slice(0, 12);
      delete prepared.checklistText;
      prepared = {
        ...prepared,
        lab_strategy: (prepared.lab_strategy || "").trim(),
        frame_id: prepared.frame_id || null,
        checklist,
        images: Array.isArray(item?.images) ? item.images : [],
      };
    } else if (isCheck) {
      prepared = {
        id: prepared.id,
        label: (prepared.label || "").trim(),
        goal: prepared.goal === "" || prepared.goal == null ? null : Number(prepared.goal),
      };
    }

    if (await save(replaceCard(book, group, prepared, position))) close();
  }

  const isConflict = Boolean(error && /another tab|changed/i.test(error));

  return (
    <dialog
      ref={modal}
      className="pb-modal"
      aria-labelledby="pb-edit-title"
      onCancel={(e) => {
        e.preventDefault();
        cancel();
      }}
    >
      <form onSubmit={submit}>
        <header className="pb-row">
          <h2 id="pb-edit-title">
            {item || hero ? "Edit" : "New"} {titles[group]}
          </h2>
          <button
            type="button"
            aria-label="Close editor"
            className="pb-icon"
            onClick={cancel}
          >
            <X size={19} />
          </button>
        </header>
        <div className="pb-fields">
          {hero && book.plan.length > 0 && (
            <p>
              Leave both fields empty to show the first card in My process. A custom cover stays
              separate from your cards.
            </p>
          )}
          {goals && (
            <p>
              Set a percentage target for each execution check. Leave a field blank to track it
              without a target.
            </p>
          )}
          {goals ? (
            <>
              {Object.entries(metrics).map(([key, label]) => (
                <label key={key}>
                  {label} (%)
                  <input
                    type="number"
                    min="0"
                    max="100"
                    value={draft[key] ?? ""}
                    onChange={(e) => {
                      const v = e.target.value;
                      setDraft({ ...draft, [key]: v === "" ? null : Number(v) });
                      setDirty(true);
                    }}
                  />
                </label>
              ))}
              {(book.checks || []).map((c) => (
                <label key={c.id}>
                  {c.label} (%)
                  <input
                    type="number"
                    min="0"
                    max="100"
                    value={draft[`custom:${c.id}`] ?? ""}
                    onChange={(e) => {
                      const v = e.target.value;
                      setDraft({ ...draft, [`custom:${c.id}`]: v === "" ? null : Number(v) });
                      setDirty(true);
                    }}
                  />
                </label>
              ))}
            </>
          ) : (
            Object.entries(fields[group]).map(([key, label]) => {
              const value = key === "checklist" ? (draft.checklistText ?? "") : (draft[key] ?? "");
              const updateField = (val) => {
                setDraft({ ...draft, [key === "checklist" ? "checklistText" : key]: val });
                setDirty(true);
              };

              if (key === "goal") {
                return (
                  <label key={key}>
                    {label}
                    <input
                      type="number"
                      min="0"
                      max="100"
                      value={value}
                      onChange={(e) => updateField(e.target.value === "" ? null : Number(e.target.value))}
                    />
                  </label>
                );
              }
              if (key === "shape") {
                return (
                  <label key={key}>
                    {label}
                    <select value={value} onChange={(e) => updateField(e.target.value)}>
                      {Object.entries(shapes).map(([k, v]) => (
                        <option key={k} value={k}>
                          {v}
                        </option>
                      ))}
                    </select>
                  </label>
                );
              }
              if (key === "status") {
                return (
                  <label key={key}>
                    {label}
                    <select value={value} onChange={(e) => updateField(e.target.value)}>
                      {["Question", "In review", "Reviewed", "Parked"].map((x) => (
                        <option key={x}>{x}</option>
                      ))}
                    </select>
                  </label>
                );
              }
              if (key === "timezone") {
                return (
                  <label key={key}>
                    {label}
                    <select value={value || "America/New_York"} onChange={(e) => updateField(e.target.value)}>
                      <option value="America/New_York">New York (ET)</option>
                      <option value="Europe/London">London (UK)</option>
                    </select>
                  </label>
                );
              }
              if (key === "start" || key === "end") {
                return (
                  <label key={key}>
                    {label}
                    <input
                      type="time"
                      value={value}
                      onChange={(e) => updateField(e.target.value)}
                    />
                  </label>
                );
              }
              if (key === "lab_strategy") {
                const choices = Array.from(new Set([...lab_strategies, value].filter(Boolean)));
                return (
                  <label key={key}>
                    {label}
                    <select value={value} onChange={(e) => updateField(e.target.value)}>
                      <option value="">None (keep separate)</option>
                      {choices.map((name) => (
                        <option key={name} value={name}>
                          {name}
                        </option>
                      ))}
                    </select>
                  </label>
                );
              }
              if (key === "frame_id") {
                return (
                  <label key={key}>
                    {label}
                    <select value={value} onChange={(e) => updateField(e.target.value)}>
                      <option value="">None</option>
                      {(book.frames || []).map((f) => (
                        <option key={f.id} value={f.id}>
                          {sequence(f)}
                        </option>
                      ))}
                    </select>
                  </label>
                );
              }
              if (key === "checklist") {
                return (
                  <label key={key}>
                    {label}
                    <textarea
                      rows={4}
                      maxLength={1500}
                      placeholder={"HTF level swept\n1m displacement + MSS\nMin 1:2 R:R to first obstacle"}
                      value={value}
                      onChange={(e) => updateField(e.target.value)}
                    />
                  </label>
                );
              }
              if (short.includes(key) || (group === "frames" && key === "management")) {
                return (
                  <label key={key}>
                    {label}
                    <input
                      required={!hero && !["execution", "management"].includes(key)}
                      maxLength={120}
                      value={value}
                      onChange={(e) => updateField(e.target.value)}
                    />
                  </label>
                );
              }
              return (
                <label key={key}>
                  {label}
                  <textarea
                    rows={key === "body" || key === "method" ? 5 : 3}
                    maxLength={4000}
                    value={value}
                    onChange={(e) => updateField(e.target.value)}
                  />
                </label>
              );
            })
          )}
          {!goals && !hero && (
            <label>
              Position
              <select
                value={position}
                onChange={(e) => {
                  setPosition(+e.target.value);
                  setDirty(true);
                }}
              >
                {Array.from(
                  { length: (book[group] || []).length + (item ? 0 : 1) },
                  (_, i) => (
                    <option key={i} value={i}>
                      {i + 1}
                    </option>
                  ),
                )}
              </select>
            </label>
          )}
        </div>
        {error && (
          <div className="pb-modal-alert" role="alert">
            <span>{error}</span>
            {isConflict && reloadBook && (
              <button
                type="button"
                className="pb-btn"
                onClick={async () => {
                  await reloadBook();
                  close();
                }}
              >
                Reload latest
              </button>
            )}
          </div>
        )}
        <footer className="pb-row">
          {item && !goals && !hero ? (
            <button
              type="button"
              disabled={busy}
              className="pb-btn"
              onClick={remove}
            >
              <Trash2 size={15} />
              Remove
            </button>
          ) : (
            <span />
          )}
          <button disabled={busy} className="pb-btn pb-primary">
            {busy ? "Saving…" : "Save changes"}
          </button>
        </footer>
      </form>
    </dialog>
  );
}
