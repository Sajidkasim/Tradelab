import React, {
  createContext,
  useContext,
  useEffect,
  useRef,
  useState,
} from "react";
import { Pencil, Plus, X, Trash2 } from "lucide-react";
import { questions } from "./PlaybookChecks";
import { replaceCard } from "./playbook";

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
  plan: { title: "Title", body: "Notes" },
  prompts: { title: "Prompt", body: "Reminder" },
  windows: { time: "Time and zone", title: "Window", body: "What to watch" },
  regimes: { title: "Condition", shape: "Illustration", body: "What to watch" },
  frames: {
    level: "Key level",
    structure: "Structure",
    reaction: "Reaction",
    execution: "Execution",
    management: "Management chart",
    body: "When to use it",
  },
  setups: { title: "Setup name", ...setupFields },
  studies: {
    title: "Question",
    status: "Status",
    method: "How to test it",
    result: "Findings and next steps",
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
  plan: "plan card",
  prompts: "session prompt",
  windows: "time window",
  regimes: "market condition",
  frames: "timeframe sequence",
  setups: "setup",
  studies: "research question",
  goals: "KPI targets",
};
const short = ["time", "title", "level", "structure", "reaction", "execution"];
export function Edit({ group, item }) {
  const { edit } = useBook();
  const name = item?.title || item?.level || titles[group];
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
      {group && <Add group={group} />} {children}
    </div>
  );
}
export function Editor({ group, item, initial, close }) {
  const { book, save, busy, error } = useBook();
  const modal = useRef(null);
  const goals = group === "goals";
  const [draft, setDraft] = useState(
    () =>
      item || {
        id: crypto.randomUUID(),
        ...(group === "studies"
          ? { status: "Question" }
          : group === "regimes"
            ? { shape: "none" }
            : {}),
        ...initial,
      },
  );
  const [position, setPosition] = useState(() =>
    goals
      ? 0
      : item
        ? book[group].findIndex((x) => x.id === item.id)
        : book[group].length,
  );
  const [dirty, setDirty] = useState(false);
  useEffect(() => {
    const dialog = modal.current;
    dialog.showModal();
    return () => dialog.close();
  }, []);
  useEffect(() => {
    if (!dirty) return;
    const leave = (e) => {
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", leave);
    return () => window.removeEventListener("beforeunload", leave);
  }, [dirty]);
  function cancel() {
    if (!busy && (!dirty || confirm("Discard unsaved edits?"))) close();
  }
  async function remove() {
    if (
      !confirm(
        group === "setups"
          ? "Remove this setup? Existing Journal records keep the reference."
          : "Remove this card from your Playbook?",
      )
    )
      return;
    if (
      await save({
        ...book,
        [group]: book[group].filter((x) => x.id !== item.id),
      })
    )
      close();
  }
  async function submit(e) {
    e.preventDefault();
    if (await save(replaceCard(book, group, draft, position))) close();
  }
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
            {item ? "Edit" : "New"} {titles[group]}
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
          {goals && (
            <p>
              Set a percentage for each goal. Leave a field blank to track it
              without a target.
            </p>
          )}
          {Object.entries(fields[group]).map(([key, label]) => {
            const props = {
              value: draft[key] ?? "",
              onChange: (e) => {
                const v = e.target.value;
                setDraft({
                  ...draft,
                  [key]: goals ? (v === "" ? null : Number(v)) : v,
                });
                setDirty(true);
              },
            };
            return (
              <label key={key}>
                {label}
                {goals ? " (%)" : ""}
                {goals ? (
                  <input type="number" min="0" max="100" {...props} />
                ) : key === "shape" ? (
                  <select {...props}>
                    {Object.entries(shapes).map(([k, v]) => (
                      <option key={k} value={k}>
                        {v}
                      </option>
                    ))}
                  </select>
                ) : key === "status" ? (
                  <select {...props}>
                    {["Question", "In review", "Reviewed", "Parked"].map(
                      (x) => (
                        <option key={x}>{x}</option>
                      ),
                    )}
                  </select>
                ) : short.includes(key) ||
                  (group === "frames" && key === "management") ? (
                  <input
                    required={!["execution", "management"].includes(key)}
                    maxLength={120}
                    {...props}
                  />
                ) : (
                  <textarea
                    rows={key === "body" || key === "method" ? 6 : 3}
                    maxLength={4000}
                    {...props}
                  />
                )}
              </label>
            );
          })}
          {!goals && (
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
                  { length: book[group].length + (item ? 0 : 1) },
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
        {error && <p role="alert">{error}</p>}
        <footer className="pb-row">
          {item && !goals ? (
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
