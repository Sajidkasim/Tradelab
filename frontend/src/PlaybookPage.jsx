import React, { useEffect, useRef, useState } from "react";
import {
  ArrowRight,
  ArrowUpRight,
  BookOpen,
  CalendarDays,
  Check,
  Download,
  Files,
  Lightbulb,
  LockKeyhole,
  Upload,
  ChartNoAxesCombined,
} from "lucide-react";
import { api } from "./api";
import { WorkspacePage, SignInPanel, useIdentity } from "./WorkspacePages";
import {
  PlaybookContext,
  useBook,
  Edit,
  Add,
  Editor,
  Heading,
  setupFields,
} from "./PlaybookEditor";
import { Session, Review } from "./PlaybookJournal";
import { validDay, nyDay } from "./playbook";

const tabs = {
  plan: ["Trading plan", BookOpen],
  setups: ["Setups", Files],
  session: ["Plan a session", CalendarDays],
  review: ["KPIs & lessons", ChartNoAxesCombined],
  research: ["Research notes", Lightbulb],
};
const shapes = {
  "wide-trend": "1,59 17,43 31,54 55,32 69,42 86,23 103,36 124,17 146,25 173,4",
  "wide-chop":
    "1,48 16,10 31,24 43,6 66,58 80,36 94,54 110,10 126,33 139,17 156,57 173,27",
  "tight-trend":
    "1,48 13,43 27,46 42,39 56,42 75,33 90,36 109,26 124,30 139,21 152,24 173,14",
  "tight-chop":
    "1,32 17,23 32,38 45,25 61,39 79,28 91,34 110,24 126,40 137,31 150,37 173,26",
};
function SessionMap() {
  const { book } = useBook();
  return (
    <aside className="pb-card pb-map">
      <div className="pb-row">
        <h2>Session map</h2>
        <Add group="windows" label="Window" />
      </div>
      {!book.windows.length && (
        <p>Add the times that matter to you, including your time zone.</p>
      )}
      {book.windows.map((w) => (
        <div className="pb-stop" key={w.id}>
          <div className="pb-row">
            <strong>{w.time}</strong>
            <Edit group="windows" item={w} />
          </div>
          <b>{w.title}</b>
          <p>{w.body}</p>
        </div>
      ))}
    </aside>
  );
}
function Plan() {
  const { book, rules, go } = useBook();
  const [first, ...rest] = book.plan;
  return (
    <>
      <div className="pb-split">
        <div className="pb-stack">
          <article className="pb-cover">
            <div className="pb-row">
              <span className="pb-eyebrow">Trading plan</span>
              {first && <Edit group="plan" item={first} />}
            </div>
            <h2>{first?.title || "Build your trading plan"}</h2>
            <p>
              {first?.body ||
                "Start with the question you ask before taking a trade. Add your markets, decision process and risk rules."}
            </p>
            {first ? (
              <button className="pb-btn pb-lime" onClick={() => go("setups")}>
                View setups <ArrowRight size={15} />
              </button>
            ) : (
              <Add group="plan" label="Create first card" />
            )}
          </article>
          <div className="pb-card pb-index">
            <div className="pb-row">
              <h2>My process</h2>
              <Add group="plan" label="Card" />
            </div>
            {!rest.length && (
              <p>Add a card for each part of your decision process.</p>
            )}
            {rest.map((item, i) => (
              <div className="pb-line" key={item.id}>
                <details>
                  <summary>
                    <span>{String(i + 1).padStart(2, "0")}</span>
                    {item.title}
                  </summary>
                  <p>{item.body}</p>
                </details>
                <Edit group="plan" item={item} />
              </div>
            ))}
          </div>
        </div>
        <div className="pb-stack">
          <SessionMap />
          <article className="pb-card">
            <div className="pb-row">
              <h3>Journal rules</h3>
              <a href="/journal">Open Journal ↗</a>
            </div>
            <p>{rules || "Rules saved in your Journal appear here."}</p>
          </article>
        </div>
      </div>
      <section>
        <Heading title="Market conditions" group="regimes" />
        <div className="pb-grid">
          {book.regimes.map((r) => (
            <article className="pb-card pb-condition" key={r.id}>
              <div className="pb-row">
                <h3>{r.title}</h3>
                <Edit group="regimes" item={r} />
              </div>
              {shapes[r.shape] && (
                <svg
                  viewBox="0 0 176 64"
                  aria-label={r.title + " illustration"}
                  role="img"
                >
                  <path
                    d="M0 16H176M0 32H176M0 48H176"
                    stroke="currentColor"
                    strokeDasharray="2 4"
                    opacity=".23"
                  />
                  <polyline
                    points={shapes[r.shape]}
                    stroke={r.shape.includes("chop") ? "#c68140" : "#399874"}
                    strokeWidth="2.8"
                    strokeLinejoin="round"
                    fill="none"
                  />
                </svg>
              )}
              <p>{r.body}</p>
            </article>
          ))}
        </div>
        {!book.regimes.length && (
          <p className="pb-card">
            Add a market condition and choose an illustration to match it.
          </p>
        )}
      </section>
      <section>
        <Heading title="Choosing the timeframe" group="frames" />
        <div className="pb-card pb-frames">
          {!book.frames.length && (
            <p>
              Choose the chart for your key level, the structure and the
              reaction. Add separate execution and management charts if useful.
            </p>
          )}
          {book.frames.length > 0 && (
            <>
              <div className="pb-frame pb-labels">
                {[
                  "Key level",
                  "Structure",
                  "Reaction",
                  "Execution",
                  "Management",
                ].map((x) => (
                  <span key={x}>{x}</span>
                ))}
              </div>
              {book.frames.map((f) => (
                <div key={f.id} className="pb-frame">
                  {[
                    "level",
                    "structure",
                    "reaction",
                    "execution",
                    "management",
                  ].map((key) => (
                    <span
                      key={key}
                      data-label={key === "level" ? "Key level" : key}
                    >
                      {f[key] || "—"}
                    </span>
                  ))}
                  <Edit group="frames" item={f} />
                  {f.body && <p>{f.body}</p>}
                </div>
              ))}
            </>
          )}
        </div>
      </section>
    </>
  );
}

function Setups() {
  const { book, go } = useBook();
  const [selected, select] = useState("");
  const current = book.setups.find((s) => s.id === selected) || book.setups[0];
  return (
    <section>
      <Heading title="Setups" group="setups" />
      {!current ? (
        <article className="pb-card">
          <h3>Define your first setup</h3>
          <p>
            Describe its location, trigger, invalidation, objective and
            management. You can then select it on a Journal trade.
          </p>
        </article>
      ) : (
        <div className="pb-catalog">
          <div className="pb-stack">
            <div className="pb-card pb-list">
              {book.setups.map((s, i) => (
                <button
                  key={s.id}
                  aria-pressed={s.id === current.id}
                  onClick={() => select(s.id)}
                >
                  <span>{String(i + 1).padStart(2, "0")}</span>
                  {s.title}
                </button>
              ))}
            </div>
            <p>
              Link a trade in Journal under Playbook review. Its setup stays
              linked if you rename it.
            </p>
          </div>
          <article className="pb-card pb-detail">
            <div className="pb-row">
              <h2>{current.title}</h2>
              <Edit group="setups" item={current} />
            </div>
            {Object.entries(setupFields).map(([key, label]) => (
              <div key={key} className={"pb-fact pb-" + key}>
                <b>{label}</b>
                <p>{current[key] || "—"}</p>
              </div>
            ))}
            <div className="pb-row">
              <button
                className="pb-btn pb-primary"
                onClick={() => go("session", current.id)}
              >
                Plan this setup <ArrowRight size={15} />
              </button>
              <button
                className="pb-btn"
                onClick={() => go("review", current.id)}
              >
                View linked trades
              </button>
            </div>
          </article>
        </div>
      )}
    </section>
  );
}
function Studies() {
  const { book } = useBook();
  const [filter, set] = useState("");
  const shown = book.studies.filter((q) => !filter || q.status === filter);
  return (
    <section className="pb-stack">
      <Heading title="Research notes" group="studies" />
      <div className="pb-row">
        <p>
          Write the question and test design here. Run trade analysis in{" "}
          <a href="/lab">Strategy Lab ↗</a>.
        </p>
        <select
          aria-label="Study status"
          value={filter}
          onChange={(e) => set(e.target.value)}
        >
          <option value="">All questions</option>
          {["Question", "In review", "Reviewed", "Parked"].map((x) => (
            <option key={x}>{x}</option>
          ))}
        </select>
      </div>
      <div className="pb-card pb-index">
        {!shown.length && <p>No questions in this view.</p>}
        {shown.map((s) => (
          <div className="pb-line" key={s.id}>
            <details>
              <summary>
                <span>{s.status}</span>
                {s.title}
              </summary>
              <h3>Method</h3>
              <p>{s.method || "Add a test design."}</p>
              {s.result && (
                <>
                  <h3>Findings</h3>
                  <p>{s.result}</p>
                </>
              )}
            </details>
            <Edit group="studies" item={s} />
          </div>
        ))}
      </div>
    </section>
  );
}
function Transfer() {
  const input = useRef(null);
  const { book, save, busy } = useBook();
  const [error, setError] = useState("");
  function download() {
    const url = URL.createObjectURL(
      new Blob([JSON.stringify(book, null, 2)], { type: "application/json" }),
    );
    const a = document.createElement("a");
    a.href = url;
    a.download = "playbook.json";
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  async function upload(e) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    setError("");
    try {
      if (file.size > 1024 * 1024) throw new Error();
      const parsed = JSON.parse(await file.text());
      if (
        ![
          "plan",
          "windows",
          "setups",
          "frames",
          "prompts",
          "regimes",
          "studies",
        ].every((k) => Array.isArray(parsed?.[k]))
      )
        throw new Error();
      if (
        confirm(
          "Replace your Playbook with " +
            parsed.plan.length +
            " plan cards and " +
            parsed.setups.length +
            " setups? Download a backup first to keep your previous version. Journal entries will stay unchanged.",
        )
      )
        await save(parsed);
    } catch {
      setError("Choose a valid Playbook JSON export under 1 MB.");
    }
  }
  return (
    <footer className="pb-row pb-transfer">
      <small>
        Personal workspace · Export includes your Playbook and targets. Journal
        entries stay in Journal.
      </small>
      <div className="pb-row">
        <button className="pb-btn" disabled={busy} onClick={download}>
          <Download size={15} />
          Export
        </button>
        <input
          ref={input}
          type="file"
          accept=".json"
          hidden
          onChange={upload}
        />
        <button
          className="pb-btn"
          disabled={busy}
          onClick={() => input.current.click()}
        >
          <Upload size={15} />
          Import
        </button>
      </div>
      {error && <p role="alert">{error}</p>}
    </footer>
  );
}

function Desk() {
  const query = new URLSearchParams(location.search);
  const [tab, setTab] = useState(() =>
    Object.hasOwn(tabs, query.get("tab")) ? query.get("tab") : "plan",
  );
  const [day, setDay] = useState(() =>
    validDay(query.get("day")) ? query.get("day") : nyDay(),
  );
  const [setup, setSetup] = useState(() =>
    /^[a-zA-Z0-9_-]{1,64}$/.test(query.get("setup") || "")
      ? query.get("setup")
      : "",
  );
  const [data, setData] = useState(null),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false),
    [editing, setEditing] = useState(null),
    [notice, setNotice] = useState("");
  const dirty = useRef(false);
  useEffect(() => {
    const c = new AbortController();
    api("/personal-playbook", { signal: c.signal })
      .then(setData)
      .catch((e) => {
        if (!c.signal.aborted) setError(e.message);
      });
    return () => c.abort();
  }, []);
  useEffect(() => {
    const warn = (e) => {
      if (dirty.current) {
        e.preventDefault();
        e.returnValue = "";
      }
    };
    const preventLoss = (e) => {
      if (dirty.current && !confirm("Discard unsaved session notes?"))
        e.preventDefault();
    };
    window.addEventListener("primus:before-navigate", preventLoss);
    window.addEventListener("beforeunload", warn);
    return () => {
      window.removeEventListener("primus:before-navigate", preventLoss);
      window.removeEventListener("beforeunload", warn);
    };
  }, []);
  useEffect(() => {
    if (!notice) return;
    const t = setTimeout(() => setNotice(""), 3000);
    return () => clearTimeout(t);
  }, [notice]);
  useEffect(() => {
    const params = new URLSearchParams({ tab, day });
    if (setup) params.set("setup", setup);
    history.replaceState(history.state, "", "/playbook?" + params);
  }, [tab, day, setup]);
  function go(next, id = "") {
    if (next === tab) return;
    if (dirty.current && !confirm("Discard unsaved session notes?")) return;
    dirty.current = false;
    setTab(next);
    setSetup(id);
    setError("");
    window.scrollTo({ top: 0, behavior: "instant" });
  }
  function edit(group, item, initial) {
    setError("");
    setEditing({ group, item, initial });
  }
  async function save(book) {
    if (busy) return false;
    setBusy(true);
    setError("");
    try {
      const result = await api("/personal-playbook", {
        method: "PUT",
        body: { book, revision: data.revision },
      });
      setData({ ...data, ...result });
      setNotice("Playbook saved");
      return true;
    } catch (e) {
      setError(
        e.status === 422
          ? "Check card titles, field lengths and the 256 KB Playbook limit."
          : e.message,
      );
      return false;
    } finally {
      setBusy(false);
    }
  }
  if (!data)
    return error ? (
      <p role="alert">
        {error} <a href="/playbook">Retry</a>
      </p>
    ) : (
      <p>Opening Playbook…</p>
    );
  return (
    <PlaybookContext.Provider
      value={{
        ...data,
        go,
        edit,
        save,
        busy,
        error,
        day,
        setDay,
        setup,
        setSetup,
        dirty,
      }}
    >
      <header className="pb-row pb-head">
        <div>
          <span className="pb-eyebrow">
            <LockKeyhole size={13} /> Private workspace
          </span>
          <h1>Playbook</h1>
        </div>
        <div className="pb-row">
          <a className="pb-btn" href={"/journal?day=" + day}>
            Journal <ArrowUpRight size={15} />
          </a>
          {tab !== "session" && (
            <button className="pb-btn pb-primary" onClick={() => go("session")}>
              Plan a session <ArrowRight size={15} />
            </button>
          )}
        </div>
      </header>
      <nav aria-label="Playbook sections" className="pb-nav">
        {Object.entries(tabs).map(([key, [label, Icon]]) => (
          <button
            key={key}
            aria-current={tab === key ? "page" : undefined}
            onClick={() => go(key)}
          >
            <Icon size={17} />
            {label}
          </button>
        ))}
      </nav>
      {notice && (
        <div className="pb-toast" role="status">
          <Check size={16} />
          {notice}
        </div>
      )}
      {!editing && error && <p role="alert">{error}</p>}
      {tab === "plan" ? (
        <Plan />
      ) : tab === "setups" ? (
        <Setups />
      ) : tab === "session" ? (
        <Session map={<SessionMap />} />
      ) : tab === "review" ? (
        <Review />
      ) : (
        <Studies />
      )}
      {editing && (
        <Editor
          {...editing}
          close={() => {
            setEditing(null);
            setError("");
          }}
        />
      )}
      <Transfer />
    </PlaybookContext.Provider>
  );
}
export default function PlaybookPage() {
  const { identity, error, reload } = useIdentity();
  return (
    <WorkspacePage
      title="Playbook"
      active="playbook"
      className="pb-page"
      hideHeading
    >
      {error ? (
        <p role="alert">
          {error} <button onClick={reload}>Retry</button>
        </p>
      ) : !identity ? (
        <p>Opening your workspace…</p>
      ) : identity.authenticated ? (
        <Desk />
      ) : (
        <SignInPanel identity={identity} path="/playbook" reload={reload} />
      )}
    </WorkspacePage>
  );
}
