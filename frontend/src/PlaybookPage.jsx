import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  ArrowRight,
  BookOpen,
  Check,
  Target,
  Clock3,
  ChevronLeft,
  ChevronRight,
  Download,
  FileText,
  Flag,
  ImagePlus,
  Link2,
  PenLine,
  Save,
  ScanLine,
  Search,
  ShieldX,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import { api } from "./api";
import { getCached, setCached } from "./routeCache";
import { money } from "./format";
import SlidingSelection from "./SlidingSelection";
import { PlanCover, PlaybookHeader, jumpTo, tabs } from "./PlaybookNavigation";
import { WorkspacePage, SignInPanel, useIdentity } from "./WorkspacePages";
import {
  PlaybookContext,
  useBook,
  Edit,
  Add,
  Editor,
  Heading,
  MoveButtons,
  ConfirmModal,
  setupFields,
} from "./PlaybookEditor";
import { Session, Review } from "./PlaybookJournal";
import {
  validDay,
  dayInZone,
  nyDay,
  moveCard,
  sequence,
  activeSessionWindow,
  playbookToMarkdown,
} from "./playbook";

const shapes = {
  "wide-trend": "1,59 17,43 31,54 55,32 69,42 86,23 103,36 124,17 146,25 173,4",
  "wide-chop":
    "1,48 16,10 31,24 43,6 66,58 80,36 94,54 110,10 126,33 139,17 156,57 173,27",
  "tight-trend":
    "1,48 13,43 27,46 42,39 56,42 75,33 90,36 109,26 124,30 139,21 152,24 173,14",
  "tight-chop":
    "1,32 17,23 32,38 45,25 61,39 79,28 91,34 110,24 126,40 137,31 150,37 173,26",
};

function formatCountdown(minutes) {
  if (minutes == null) return "";
  if (minutes < 60) return `${minutes}m`;
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return m ? `${h}h ${m}m` : `${h}h`;
}

function SessionMap() {
  const { book } = useBook();
  const [now, setNow] = useState(() => new Date());

  useEffect(() => {
    const id = setInterval(() => setNow(new Date()), 30_000);
    return () => clearInterval(id);
  }, []);

  const nyClock = now.toLocaleTimeString("en-GB", {
    timeZone: "America/New_York",
    hour: "2-digit",
    minute: "2-digit",
  });
  const ukClock = now.toLocaleTimeString("en-GB", {
    timeZone: "Europe/London",
    hour: "2-digit",
    minute: "2-digit",
  });
  const status = activeSessionWindow(book.windows, now);

  return (
    <aside className="pb-card pb-map" id="pb-map" tabIndex={-1}>
      <div className="pb-row">
        <h2>Session map</h2>
        <Add group="windows" label="Window" />
      </div>
      <div className="pb-clock-bar" aria-label="Session clocks">
        <span>
          <Clock3 size={14} aria-hidden="true" /> New York <b>{nyClock}</b>
        </span>
        <span>
          London <b>{ukClock}</b>
        </span>
      </div>
      {!book.windows.length && (
        <p>Add the trading windows that matter to you, with optional start/end clocks for live highlighting.</p>
      )}
      {book.windows.map((w, i) => {
        const isLive = status.activeId === w.id;
        const isNext = !status.activeId && status.nextId === w.id && status.minutesToNext != null;
        return (
          <div className={`pb-stop${isLive ? " is-live" : ""}`} key={w.id}>
            <div className="pb-row">
              <div className="pb-stop-head">
                <strong>{w.time}</strong>
                {isLive && (
                  <span className="pb-live-pill">
                    <i aria-hidden="true" /> Now · {formatCountdown(status.minutesLeft)} left
                  </span>
                )}
                {isNext && (
                  <span className="pb-next-pill">
                    Next in {formatCountdown(status.minutesToNext)}
                  </span>
                )}
              </div>
              <span className="pb-card-actions">
                <MoveButtons group="windows" id={w.id} index={i} total={book.windows.length} />
                <Edit group="windows" item={w} />
              </span>
            </div>
            <b>{w.title}</b>
            <p>{w.body}</p>
          </div>
        );
      })}
    </aside>
  );
}

function InlineRulesCard() {
  const { rules, timezone, updateRules } = useBook();
  const [editingRules, setEditingRules] = useState(false);
  const [draft, setDraft] = useState(rules || "");
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState("");

  useEffect(() => {
    setDraft(rules || "");
  }, [rules]);

  const lines = (rules || "")
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  async function saveInlineRules() {
    if (saving) return;
    setSaving(true);
    setErr("");
    try {
      const res = await api("/journal-preferences", {
        method: "PUT",
        body: {
          timezone: timezone || "America/New_York",
          trading_rules: draft,
        },
      });
      updateRules(res?.trading_rules ?? draft);
      setEditingRules(false);
    } catch (e) {
      setErr(e.message);
    } finally {
      setSaving(false);
    }
  }

  return (
    <article className="pb-card pb-rules-card" id="pb-rules" tabIndex={-1}>
      <div className="pb-row">
        <h3>Trading rules</h3>
        <div className="pb-row">
          {!editingRules && (
            <button
              type="button"
              className="pb-btn pb-btn-sm"
              onClick={() => {
                setErr("");
                setDraft(rules || "");
                setEditingRules(true);
              }}
            >
              <PenLine size={13} /> Edit
            </button>
          )}
          <a href="/journal">Journal ↗</a>
        </div>
      </div>
      {editingRules ? (
        <div className="pb-stack pb-rules-editor">
          <textarea
            aria-label="Personal trading rules"
            rows={6}
            maxLength={12000}
            value={draft}
            disabled={saving}
            placeholder="Write one non-negotiable rule per line…"
            onChange={(e) => setDraft(e.target.value)}
          />
          {err && <p role="alert">{err}</p>}
          <div className="pb-row">
            <button
              type="button"
              className="pb-btn pb-btn-sm"
              disabled={saving}
              onClick={() => setEditingRules(false)}
            >
              Cancel
            </button>
            <button
              type="button"
              className="pb-btn pb-btn-sm pb-primary"
              disabled={saving || draft === (rules || "")}
              onClick={saveInlineRules}
            >
              <Save size={13} /> {saving ? "Saving…" : "Save rules"}
            </button>
          </div>
        </div>
      ) : lines.length ? (
        <ol className="pb-rules-list">
          {lines.map((line, i) => (
            <li key={`${i}-${line.slice(0, 20)}`}>
              <span>{String(i + 1).padStart(2, "0")}</span>
              <p>{line}</p>
            </li>
          ))}
        </ol>
      ) : (
        <p>Synced with Journal rules. Click Edit to write your non-negotiables here.</p>
      )}
    </article>
  );
}

function Plan() {
  const { book } = useBook();
  return (
    <>
      <div className="pb-split pb-overview">
        <div className="pb-stack">
          <PlanCover />
          <div className="pb-card pb-index pb-process" id="pb-process" tabIndex={-1}>
            <div className="pb-row">
              <h2>My process</h2>
              <Add group="plan" label="Card" />
            </div>
            {!book.plan.length && <p>Add a card for each part of your decision process.</p>}
            {book.plan.map((item, i) => (
              <div className="pb-line" key={item.id}>
                <details>
                  <summary>
                    <span>{String(i + 1).padStart(2, "0")}</span>
                    {item.title}
                  </summary>
                  <p>{item.body}</p>
                </details>
                <span className="pb-card-actions">
                  <MoveButtons group="plan" id={item.id} index={i} total={book.plan.length} />
                  <Edit group="plan" item={item} />
                </span>
              </div>
            ))}
          </div>
        </div>
        <div className="pb-stack">
          <SessionMap />
          <InlineRulesCard />
        </div>
      </div>
      <section className="pb-regimes" id="pb-regimes" tabIndex={-1}>
        <Heading title="Market conditions" group="regimes" />
        <div className="pb-grid">
          {book.regimes.map((r, i) => (
            <article className="pb-card pb-condition" key={r.id}>
              <div className="pb-row">
                <h3>{r.title}</h3>
                <span className="pb-card-actions">
                  <MoveButtons group="regimes" id={r.id} index={i} total={book.regimes.length} />
                  <Edit group="regimes" item={r} />
                </span>
              </div>
              {shapes[r.shape] && (
                <svg
                  className="pb-curve"
                  viewBox="-3 -2 182 70"
                  aria-label={r.title + " illustration"}
                  role="img"
                >
                  <path
                    d="M0 16H176M0 32H176M0 48H176"
                    stroke="currentColor"
                    strokeDasharray="2 4"
                    opacity=".23"
                  />
                  <g color={r.shape.includes("chop") ? "var(--primus-warn)" : "var(--primus-pos)"}>
                    <defs>
                      <linearGradient id={"pb-fill-" + r.id} x2="0" y2="1">
                        <stop stopColor="currentColor" stopOpacity=".22" />
                        <stop offset="1" stopColor="currentColor" stopOpacity="0" />
                      </linearGradient>
                    </defs>
                    <polygon
                      points={"1,66 " + shapes[r.shape] + " 173,66"}
                      fill={"url(#pb-fill-" + r.id + ")"}
                    />
                    <polyline
                      pathLength="1"
                      points={shapes[r.shape]}
                      stroke="currentColor"
                      strokeWidth="2.1"
                      strokeLinejoin="round"
                      fill="none"
                    />
                    <circle
                      cx="173"
                      cy={shapes[r.shape].split(",").at(-1)}
                      r="3.5"
                      fill="currentColor"
                    />
                  </g>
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
      <section id="pb-frames" tabIndex={-1}>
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
                {["Key level", "Structure", "Reaction", "Execution", "Management"].map(
                  (x) => (
                    <span key={x}>{x}</span>
                  ),
                )}
              </div>
              {book.frames.map((f, i) => (
                <div key={f.id} className="pb-frame">
                  {["level", "structure", "reaction", "execution", "management"].map(
                    (key) => (
                      <span
                        key={key}
                        data-label={key === "level" ? "Key level" : key}
                      >
                        {f[key] || "—"}
                      </span>
                    ),
                  )}
                  <span className="pb-card-actions">
                    <MoveButtons group="frames" id={f.id} index={i} total={book.frames.length} />
                    <Edit group="frames" item={f} />
                  </span>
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

function SetupImageGallery({ setupItem }) {
  const { images_enabled, applyServerBook, askConfirm } = useBook();
  const [kind, setKind] = useState("example");
  const [caption, setCaption] = useState("");
  const [uploading, setUploading] = useState(false);
  const [err, setErr] = useState("");
  const [viewing, setViewing] = useState(null);
  const fileRef = useRef(null);
  const lightRef = useRef(null);

  useEffect(() => {
    const dialog = lightRef.current;
    if (!dialog) return;
    if (viewing && !dialog.open) dialog.showModal();
    else if (!viewing && dialog.open) dialog.close();
  }, [viewing]);

  const images = setupItem.images || [];
  const full = images.length >= 4;

  async function uploadFile(file) {
    if (!file || uploading || full) return;
    setUploading(true);
    setErr("");
    try {
      const form = new FormData();
      form.append("file", file);
      form.append("kind", kind);
      form.append("caption", caption.trim());
      const res = await api(
        `/personal-playbook/setups/${encodeURIComponent(setupItem.id)}/images`,
        { method: "POST", body: form },
      );
      applyServerBook(res, "Chart example added");
      setCaption("");
    } catch (e) {
      setErr(e.message);
    } finally {
      setUploading(false);
    }
  }

  async function removeImage(imageId) {
    const ok = await askConfirm({
      title: "Remove chart example?",
      message: "Permanently remove this screenshot from this setup?",
      confirmLabel: "Remove",
      danger: true,
    });
    if (!ok) return;
    setUploading(true);
    setErr("");
    try {
      const res = await api(
        `/personal-playbook/setups/${encodeURIComponent(setupItem.id)}/images/${imageId}`,
        { method: "DELETE" },
      );
      applyServerBook(res, "Chart example removed");
    } catch (e) {
      setErr(e.message);
    } finally {
      setUploading(false);
    }
  }

  return (
    <div className="pb-setup-gallery">
      <div className="pb-row">
        <b>Chart examples ({images.length} / 4)</b>
        {!images_enabled && (
          <small>Private chart uploads activate once cloud storage is connected.</small>
        )}
      </div>

      {images.length > 0 && (
        <div className="pb-gallery-grid">
          {images.map((img) => {
            const url = `/api/personal-playbook/images/${img.id}`;
            return (
              <figure key={img.id} className="pb-gallery-card">
                <button
                  type="button"
                  className="pb-gallery-thumb"
                  aria-label={img.caption ? `Open ${img.caption}` : "Open setup chart"}
                  onClick={() => setViewing({ url, caption: img.caption, kind: img.kind })}
                >
                  <img src={url} alt={img.caption || `${setupItem.title} chart`} loading="lazy" />
                  <span className={`pb-img-kind is-${img.kind}`}>
                    {img.kind === "invalidation" ? "Trap / Invalidation" : "A+ Example"}
                  </span>
                </button>
                <figcaption className="pb-row">
                  <span>{img.caption || (img.kind === "invalidation" ? "Invalidation" : "Textbook example")}</span>
                  <button
                    type="button"
                    className="pb-icon"
                    disabled={uploading}
                    aria-label="Remove chart example"
                    onClick={() => removeImage(img.id)}
                  >
                    <Trash2 size={14} />
                  </button>
                </figcaption>
              </figure>
            );
          })}
        </div>
      )}

      {images_enabled && !full && (
        <div
          className="pb-dropzone"
          onDragOver={(e) => e.preventDefault()}
          onDrop={(e) => {
            e.preventDefault();
            const f = e.dataTransfer.files?.[0];
            if (f) uploadFile(f);
          }}
          onPaste={(e) => {
            const f = Array.from(e.clipboardData?.files || []).find((item) =>
              ["image/png", "image/jpeg", "image/webp"].includes(item.type),
            );
            if (f) {
              e.preventDefault();
              uploadFile(f);
            }
          }}
        >
          <div className="pb-dropzone-controls">
            <select
              aria-label="Chart example type"
              value={kind}
              disabled={uploading}
              onChange={(e) => setKind(e.target.value)}
            >
              <option value="example">A+ Example</option>
              <option value="invalidation">Trap / Invalidation</option>
            </select>
            <input
              type="text"
              maxLength={200}
              placeholder="Optional caption (e.g. NQ 09:45 sweep + 1m MSS)"
              value={caption}
              disabled={uploading}
              onChange={(e) => setCaption(e.target.value)}
            />
            <input
              ref={fileRef}
              type="file"
              accept="image/png,image/jpeg,image/webp"
              hidden
              onChange={(e) => {
                const f = e.target.files?.[0];
                e.target.value = "";
                if (f) uploadFile(f);
              }}
            />
            <button
              type="button"
              className="pb-btn pb-btn-sm"
              disabled={uploading}
              onClick={() => fileRef.current?.click()}
            >
              <ImagePlus size={14} /> {uploading ? "Uploading…" : "Add chart"}
            </button>
          </div>
          <small>Drop, paste, or upload PNG/JPEG/WebP · or promote screenshots straight from Journal trade cards.</small>
        </div>
      )}

      {err && <p role="alert">{err}</p>}

      <dialog
        ref={lightRef}
        className="pb-modal pb-lightbox"
        onCancel={() => setViewing(null)}
        onClick={(e) => {
          if (e.target === lightRef.current) setViewing(null);
        }}
      >
        {viewing && (
          <div className="pb-lightbox-body">
            <header className="pb-row">
              <strong>
                {viewing.kind === "invalidation" ? "Trap / Invalidation" : "A+ Example"}
                {viewing.caption ? ` · ${viewing.caption}` : ""}
              </strong>
              <button
                type="button"
                className="pb-icon"
                aria-label="Close chart preview"
                onClick={() => setViewing(null)}
              >
                <X size={18} />
              </button>
            </header>
            <img src={viewing.url} alt={viewing.caption || "Setup chart"} />
          </div>
        )}
      </dialog>
    </div>
  );
}

const factIcons = {
  context: ScanLine,
  trigger: Target,
  invalidation: ShieldX,
  target: Flag,
  management: PenLine,
  example: BookOpen,
};

function SetupSwitcher({ current, setups, onSelect }) {
  const index = setups.indexOf(current);
  return (
    <div className="pb-switch" role="group" aria-label="Choose a setup">
      <button
        className="pb-btn"
        aria-label="Previous setup"
        type="button"
        disabled={!index}
        onClick={() => onSelect(setups[index - 1].id)}
      >
        <ChevronLeft size={18} />
      </button>
      <select
        aria-label="Selected setup"
        value={current.id}
        onChange={(event) => onSelect(event.target.value)}
      >
        {setups.map((s, i) => (
          <option key={s.id} value={s.id}>
            {i + 1}. {s.title}
          </option>
        ))}
      </select>
      <button
        className="pb-btn"
        aria-label="Next setup"
        type="button"
        disabled={index === setups.length - 1}
        onClick={() => onSelect(setups[index + 1].id)}
      >
        <ChevronRight size={18} />
      </button>
    </div>
  );
}

function Setups() {
  const { book, go, setup, setSetup, day, organising } = useBook();
  const [scorecard, setScorecard] = useState([]);
  const catalog = useRef(null);

  function selectSetup(id) {
    const list = catalog.current;
    if (
      list &&
      list.getBoundingClientRect().top < parseFloat(getComputedStyle(list).scrollMarginTop)
    ) {
      jumpTo("pb-catalog");
    }
    setSetup(id);
  }
  const year = (day || nyDay()).slice(0, 4);

  useEffect(() => {
    const key = `/personal-playbook/review?start=${year}-01-01&end=${year}-12-31`;
    const cached = getCached(key, 60_000);
    if (cached?.setup_scorecard) {
      setScorecard(cached.setup_scorecard);
      return;
    }
    const c = new AbortController();
    api(key, { signal: c.signal })
      .then((res) => {
        setCached(key, res);
        if (!c.signal.aborted) setScorecard(res?.setup_scorecard || []);
      })
      .catch(() => {});
    return () => c.abort();
  }, [year]);

  const current = book.setups.find((s) => s.id === setup) || book.setups[0];
  const currentStats = current ? scorecard.find((row) => row.id === current.id) : null;
  const linkedFrame = current?.frame_id
    ? book.frames.find((f) => f.id === current.frame_id)
    : null;

  return (
    <section>
      <Heading title="Setups" group="setups" />
      {!current ? (
        <article className="pb-card">
          <h3>Define your first setup</h3>
          <p>
            Describe its location, trigger, invalidation, objective, confluence checklist,
            and ideal chart screenshots. You can then select it on any Journal trade.
          </p>
        </article>
      ) : (
        <div className="pb-catalog" id="pb-catalog" ref={catalog} tabIndex={-1}>
          {!organising && book.setups.length > 1 && (
            <SetupSwitcher current={current} setups={book.setups} onSelect={selectSetup} />
          )}
          <div className={"pb-stack pb-library" + (organising ? " is-organising" : "")}>
            <SlidingSelection
              className="pb-card pb-list"
              axis="vertical"
              value={current.id}
              role="group"
              aria-label="Setup library"
            >
              {book.setups.map((s, i) => {
                const st = scorecard.find((row) => row.id === s.id);
                return (
                  <div key={s.id} className="pb-list-item" data-slide-value={s.id}>
                    <button
                      type="button"
                      aria-pressed={s.id === current.id}
                      onClick={() => selectSetup(s.id)}
                    >
                      <span>{String(i + 1).padStart(2, "0")}</span>
                      <span className="pb-list-title">
                        {s.title}
                        {st && (
                          <small>
                            {st.trades} {st.trades === 1 ? "trade" : "trades"}
                            {st.win_rate != null ? ` · ${st.win_rate}% WR` : ""}
                            {st.avg_r != null ? ` · ${st.avg_r > 0 ? "+" : ""}${st.avg_r}R` : ""}
                          </small>
                        )}
                      </span>
                    </button>
                    <MoveButtons group="setups" id={s.id} index={i} total={book.setups.length} />
                  </div>
                );
              })}
            </SlidingSelection>
            <p className="pb-help">
              Link trades in Journal under Playbook review. Renaming a setup keeps its trades
              linked. Linked Strategy Lab names fill in automatically.
            </p>
          </div>
          <article className="pb-card pb-detail" key={current.id}>
            <div className="pb-row pb-detail-head">
              <div>
                <span className="pb-eyebrow">
                  Setup {String(book.setups.indexOf(current) + 1).padStart(2, "0")} /{" "}
                  {String(book.setups.length).padStart(2, "0")}
                </span>
                <h2 aria-live="polite">{current.title}</h2>
                {(current.lab_strategy || linkedFrame) && (
                  <div className="pb-setup-badges">
                    {current.lab_strategy && (
                      <span className="pb-setup-badge">
                        <Link2 size={12} /> Lab: {current.lab_strategy}
                      </span>
                    )}
                    {linkedFrame && (
                      <span className="pb-setup-badge">
                        TF: {sequence(linkedFrame)}
                      </span>
                    )}
                  </div>
                )}
              </div>
              <span className="pb-card-actions">
                <Edit group="setups" item={current} />
                <button
                  type="button"
                  className="pb-btn pb-primary"
                  onClick={() => go("session", current.id)}
                >
                  Plan this setup <ArrowRight size={15} />
                </button>
              </span>
            </div>

            {currentStats && (
              <div className="pb-setup-stats" aria-label={`${year} live setup performance`}>
                <div>
                  <small>{year} Live trades</small>
                  <b>{currentStats.trades}</b>
                </div>
                <div>
                  <small>Win rate</small>
                  <b>{currentStats.win_rate == null ? "—" : `${currentStats.win_rate}%`}</b>
                </div>
                <div>
                  <small>Avg R</small>
                  <b className={currentStats.avg_r > 0 ? "is-pos" : currentStats.avg_r < 0 ? "is-neg" : ""}>
                    {currentStats.avg_r == null
                      ? "—"
                      : `${currentStats.avg_r > 0 ? "+" : ""}${currentStats.avg_r.toFixed(2)}R`}
                  </b>
                </div>
                <div>
                  <small>Net P&amp;L</small>
                  <b className={currentStats.net_pnl > 0 ? "is-pos" : currentStats.net_pnl < 0 ? "is-neg" : ""}>
                    {currentStats.net_pnl == null ? "—" : money(currentStats.net_pnl)}
                  </b>
                </div>
                <div>
                  <small>Adherence</small>
                  <b>{currentStats.adherence_pct == null ? "—" : `${currentStats.adherence_pct}%`}</b>
                </div>
              </div>
            )}

            <div className="pb-facts">
              {Object.entries(setupFields).map(([key, label]) => {
                const Icon = factIcons[key];
                if (!current[key] && ["example", "management"].includes(key)) return null;
                return (
                  <div key={key} className={"pb-fact pb-" + key}>
                    <b>
                      <Icon size={16} aria-hidden="true" />
                      {label}
                    </b>
                    <p>{current[key] || "Not specified"}</p>
                  </div>
                );
              })}
            </div>

            {Boolean(current.checklist?.length) && (
              <div className="pb-fact pb-checklist-fact">
                <b>Confluence checklist</b>
                <ul className="pb-setup-checklist">
                  {current.checklist.map((item) => (
                    <li key={item}>
                      <Check size={13} aria-hidden="true" />
                      <span>{item}</span>
                    </li>
                  ))}
                </ul>
              </div>
            )}

            <SetupImageGallery setupItem={current} />

            <div className="pb-row">
              <button type="button" className="pb-btn" onClick={() => go("review", current.id)}>
                View linked trades <ArrowRight size={15} />
              </button>
            </div>
          </article>
        </div>
      )}
    </section>
  );
}

const studyStatuses = ["Question", "In review", "Reviewed", "Parked"];

function Studies() {
  const { book, save, busy, organising } = useBook();
  const [filter, set] = useState("");
  const [query, setQuery] = useState("");
  const term = organising ? "" : query.trim().toLowerCase();
  const status = organising ? "" : filter;
  const matches = book.studies.filter(
    (q) =>
      !term || [q.title, q.method, q.result].some((text) => text?.toLowerCase().includes(term)),
  );
  const shown = matches.filter((q) => !status || q.status === status);

  async function quickStatus(study, nextStatus) {
    if (busy || study.status === nextStatus) return;
    await save({
      ...book,
      studies: book.studies.map((item) =>
        item.id === study.id ? { ...item, status: nextStatus } : item,
      ),
    });
  }

  return (
    <section className="pb-studies">
      <Heading title="Research notes" group="studies" />
      <div className="pb-card pb-index">
        {!organising && (
          <div className="pb-study-tools">
            <div className="pb-search">
              <Search size={16} aria-hidden="true" />
              <input
                type="search"
                aria-label="Search research notes"
                placeholder="Search research notes"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
              />
            </div>
            <select aria-label="Study status" value={filter} onChange={(e) => set(e.target.value)}>
              <option value="">All questions ({matches.length})</option>
              {studyStatuses.map((x) => (
                <option key={x} value={x}>
                  {x} ({matches.filter((q) => q.status === x).length})
                </option>
              ))}
            </select>
            <a href="/lab">Strategy Lab ↗</a>
          </div>
        )}
        {!shown.length && (
          <p role="status">
            {book.studies.length
              ? "No matching questions. Try another search or status."
              : "Add a research question and how you plan to test it. Run the analysis in Strategy Lab."}
          </p>
        )}
        {shown.map((s) => {
          const fullIndex = book.studies.findIndex((item) => item.id === s.id);
          return (
            <div className="pb-line" key={s.id}>
              <details>
                <summary>{s.title}</summary>
                <h3>Method</h3>
                <p>{s.method || "Add a test design."}</p>
                {s.result && (
                  <>
                    <h3>Findings</h3>
                    <p>{s.result}</p>
                  </>
                )}
              </details>
              <span className="pb-card-actions">
                <select
                  aria-label={`Change status for ${s.title}`}
                  className={
                    "pb-inline-status-select pb-status-pill is-" +
                    s.status.toLowerCase().replace(/\s+/g, "-")
                  }
                  disabled={busy}
                  value={s.status}
                  onChange={(e) => quickStatus(s, e.target.value)}
                >
                  {studyStatuses.map((x) => (
                    <option key={x} value={x}>
                      {x}
                    </option>
                  ))}
                </select>
                {organising && (
                  <MoveButtons
                    group="studies"
                    id={s.id}
                    index={fullIndex}
                    total={book.studies.length}
                  />
                )}
                <Edit group="studies" item={s} />
              </span>
            </div>
          );
        })}
      </div>
    </section>
  );
}

function Transfer() {
  const input = useRef(null);
  const { book, rules, save, busy, askConfirm } = useBook();
  const [error, setError] = useState("");

  function downloadBlob(content, type, filename) {
    const url = URL.createObjectURL(new Blob([content], { type }));
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  function downloadJson() {
    downloadBlob(JSON.stringify(book, null, 2), "application/json", "playbook.json");
  }

  function downloadMarkdown() {
    downloadBlob(playbookToMarkdown(book, rules), "text/markdown", "playbook.md");
  }

  async function upload(e) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    setError("");
    try {
      if (file.size > 256 * 1024) {
        setError("Keep imported Playbook JSON files under 256 KB.");
        return;
      }
      const parsed = JSON.parse(await file.text());
      if (
        !["plan", "windows", "setups", "frames", "prompts", "regimes", "studies"].every(
          (k) => Array.isArray(parsed?.[k]),
        )
      ) {
        setError("Choose a valid Playbook JSON export.");
        return;
      }
      const ok = await askConfirm({
        title: "Replace your Playbook?",
        message: `Replace your Playbook with ${parsed.plan.length} plan cards and ${parsed.setups.length} setups? Export a backup first if you want to keep your current version. Journal entries stay unchanged.`,
        confirmLabel: "Import Playbook",
        danger: true,
      });
      if (!ok) return;
      // Preserve only existing workspace-owned image references when importing JSON backups.
      const existingImages = new Set(
        (book.setups || []).flatMap((s) => (s.images || []).map((img) => img.id)),
      );
      const sanitized = {
        ...parsed,
        setups: parsed.setups.map((s) => ({
          ...s,
          images: Array.isArray(s.images)
            ? s.images.filter((img) => existingImages.has(img?.id))
            : [],
        })),
      };
      const savedOk = await save(sanitized);
      if (!savedOk) {
        setError("The imported file failed Playbook validation. Check field lengths and IDs.");
      }
    } catch {
      setError("Choose a readable Playbook JSON export under 256 KB.");
    }
  }

  return (
    <footer className="pb-row pb-transfer">
      <small>
        Personal workspace · Included in daily encrypted backups. Journal entries stay in Journal.
      </small>
      <div className="pb-row">
        <button type="button" className="pb-btn pb-btn-sm" disabled={busy} onClick={() => window.print()}>
          <FileText size={14} /> Print 1-pager
        </button>
        <button type="button" className="pb-btn pb-btn-sm" disabled={busy} onClick={downloadMarkdown}>
          <Download size={14} /> Markdown
        </button>
        <button type="button" className="pb-btn pb-btn-sm" disabled={busy} onClick={downloadJson}>
          <Download size={14} /> Export JSON
        </button>
        <input
          ref={input}
          type="file"
          accept=".json"
          hidden
          onChange={upload}
        />
        <button
          type="button"
          className="pb-btn pb-btn-sm"
          disabled={busy}
          onClick={() => input.current.click()}
        >
          <Upload size={14} /> Import
        </button>
      </div>
      {error && (
        <p className="pb-transfer-error" role="alert">
          {error}
        </p>
      )}
    </footer>
  );
}

function Desk() {
  const [initialQuery] = useState(() => new URLSearchParams(location.search));
  const [hasExplicitDay] = useState(() => validDay(initialQuery.get("day")));
  const [tab, setTab] = useState(() =>
    Object.hasOwn(tabs, initialQuery.get("tab")) ? initialQuery.get("tab") : "plan",
  );
  const [day, setDay] = useState(() =>
    validDay(initialQuery.get("day")) ? initialQuery.get("day") : nyDay(),
  );
  const [setup, setSetup] = useState(() =>
    /^[a-zA-Z0-9_-]{1,64}$/.test(initialQuery.get("setup") || "")
      ? initialQuery.get("setup")
      : "",
  );
  const [data, setData] = useState(() => getCached("/personal-playbook", 60_000));
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [editing, setEditing] = useState(null);
  const [organising, setOrganising] = useState(false);
  const [notice, setNotice] = useState("");
  const [confirmState, setConfirmState] = useState(null);
  const dirty = useRef(false);
  const lastSetup = useRef("");
  const syncedZone = useRef(false);

  const askConfirm = useCallback(
    (config) =>
      new Promise((resolve) => {
        setConfirmState({ config, resolve });
      }),
    [],
  );

  const resolveConfirm = useCallback((answer) => {
    setConfirmState((current) => {
      if (current) current.resolve(answer);
      return null;
    });
  }, []);

  const loadBook = useCallback(
    async (signal) => {
      try {
        const result = await api("/personal-playbook", { signal });
        if (signal?.aborted) return;
        setCached("/personal-playbook", result);
        setData(result);
        if (!hasExplicitDay && !syncedZone.current && result.timezone) {
          syncedZone.current = true;
          setDay(dayInZone(result.timezone));
        }
      } catch (e) {
        if (!signal?.aborted) setError(e.message);
      }
    },
    [hasExplicitDay],
  );

  useEffect(() => {
    const c = new AbortController();
    loadBook(c.signal);
    return () => c.abort();
  }, [loadBook]);

  useEffect(() => {
    const warn = (e) => {
      if (dirty.current) {
        e.preventDefault();
        e.returnValue = "";
      }
    };
    const preventLoss = (e) => {
      if (dirty.current && !confirm("Discard unsaved session notes?")) e.preventDefault();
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

  async function go(next, id = "") {
    if (next === tab) {
      if (id) setSetup(id);
      return;
    }
    if (dirty.current) {
      const ok = await askConfirm({
        title: "Discard unsaved session notes?",
        message: "You have unsaved changes in your session plan. Switch tabs and discard them?",
        confirmLabel: "Discard",
        danger: true,
      });
      if (!ok) return;
    }
    dirty.current = false;
    setOrganising(false);
    setTab(next);
    // The setup library displays the first setup when there is no explicit selection.
    // Only carry that context into planning. KPI reviews still default to all setups.
    const setups = data.book.setups;
    if (tab === "setups") {
      lastSetup.current = setups.find((s) => s.id === setup)?.id || setups[0]?.id || "";
    }
    if (next === "setups") {
      const requested = id || setup || lastSetup.current;
      setSetup(setups.some((s) => s.id === requested) ? requested : "");
    } else if (next === "session" && tab === "setups") {
      setSetup(id || lastSetup.current);
    } else {
      setSetup(id);
    }
    setError("");
    window.scrollTo({ top: 0, behavior: "instant" });
  }

  function edit(group, item, initial) {
    setError("");
    setEditing({ group, item, initial });
  }

  function applyServerBook(result, toastText = "Playbook saved") {
    setData((prev) => {
      const merged = prev ? { ...prev, ...result } : result;
      setCached("/personal-playbook", merged);
      return merged;
    });
    if (toastText) setNotice(toastText);
  }

  function updateRules(nextRules) {
    setData((prev) => {
      if (!prev) return prev;
      const merged = { ...prev, rules: nextRules };
      setCached("/personal-playbook", merged);
      return merged;
    });
    setNotice("Trading rules saved");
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
      applyServerBook(result, "Playbook saved");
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

  async function reorder(group, id, delta) {
    if (busy || !data?.book) return;
    if (group === "setups" && !setup) setSetup(data.book.setups[0]?.id || "");
    const nextBook = moveCard(data.book, group, id, delta);
    if (nextBook !== data.book) await save(nextBook);
  }

  if (!data) {
    return error ? (
      <p role="alert">
        {error} <a href="/playbook">Retry</a>
      </p>
    ) : (
      <p>Opening Playbook…</p>
    );
  }

  return (
    <PlaybookContext.Provider
      value={{
        ...data,
        go,
        edit,
        save,
        reorder,
        organising,
        reloadBook: () => loadBook(),
        applyServerBook,
        updateRules,
        askConfirm,
        busy,
        error,
        day,
        setDay,
        setup,
        setSetup,
        dirty,
      }}
    >
      <PlaybookHeader tab={tab} setOrganising={setOrganising} />
      {notice && (
        <div className="pb-toast" role="status">
          <Check size={16} />
          {notice}
        </div>
      )}
      {!editing && error && <p role="alert">{error}</p>}
      <div className="pb-view" key={tab}>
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
      </div>
      {editing && (
        <Editor
          {...editing}
          close={() => {
            setEditing(null);
            setError("");
          }}
        />
      )}
      <ConfirmModal config={confirmState?.config || null} onResolve={resolveConfirm} />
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
          {error}{" "}
          <button type="button" onClick={reload}>
            Retry
          </button>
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
