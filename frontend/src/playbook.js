export const sequence = (item) =>
  [item.level, item.structure, item.reaction].join(" → ");

export const dayInZone = (timeZone = "America/New_York", now = new Date()) =>
  new Intl.DateTimeFormat("sv-SE", { timeZone }).format(now);

export const nyDay = (now = new Date()) => dayInZone("America/New_York", now);

export function validDay(input) {
  return (
    /^\d{4}-\d{2}-\d{2}$/.test(input) &&
    Number.isFinite(Date.parse(input)) &&
    new Date(input).toISOString().slice(0, 10) === input
  );
}

export function periodDates(day, period) {
  const d = new Date(day),
    y = d.getUTCFullYear(),
    m = d.getUTCMonth();
  let start = d,
    end = d;
  if (period === "Week") {
    start = new Date(d);
    start.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7));
    end = new Date(start);
    end.setUTCDate(start.getUTCDate() + 6);
  } else if (period === "3 months") {
    const last = new Date(Date.UTC(y, m - 2, 0)).getUTCDate();
    start = new Date(Date.UTC(y, m - 3, Math.min(d.getUTCDate(), last) + 1));
  } else if (period !== "Day") {
    const months = period === "Year" ? 12 : period === "Quarter" ? 3 : 1,
      first = Math.floor(m / months) * months;
    start = new Date(Date.UTC(y, first, 1));
    end = new Date(Date.UTC(y, first + months, 0));
  }
  return [start, end].map((value) => value.toISOString().slice(0, 10));
}

export function replaceCard(book, group, item, position) {
  if (group === "goals") return { ...book, goals: item };
  if (group === "hero") return { ...book, hero: item };
  const list = (book[group] || []).filter((row) => row.id !== item.id);
  list.splice(position, 0, item);
  return { ...book, [group]: list };
}

export function moveCard(book, group, id, delta) {
  const list = [...(book[group] || [])];
  const index = list.findIndex((row) => row.id === id);
  const nextIndex = index + delta;
  if (index < 0 || nextIndex < 0 || nextIndex >= list.length) return book;
  const [moved] = list.splice(index, 1);
  list.splice(nextIndex, 0, moved);
  return { ...book, [group]: list };
}

export function planUpdate(row, plan) {
  return {
    plan,
    previously_saved: Boolean(row.updated_at),
    expected_versions: { plan: row.field_versions.plan },
  };
}

function parseScaledDecimal(raw) {
  const text = String(raw ?? "").trim();
  if (!/^\d+(?:\.\d{1,8})?$/.test(text)) return null;
  const [whole, frac = ""] = text.split(".");
  const digits = whole + frac;
  if (/^0+$/.test(digits)) return null;
  return { digits: BigInt(digits), scale: frac.length };
}

function formatScaled(value, scale) {
  const negative = value < 0n;
  const abs = negative ? -value : value;
  const raw = abs.toString().padStart(scale + 1, "0");
  if (scale === 0) return (negative ? "-" : "") + raw;
  const head = raw.slice(0, raw.length - scale);
  const tail = raw.slice(raw.length - scale).replace(/0+$/, "");
  return (negative ? "-" : "") + (tail ? `${head}.${tail}` : head);
}

/** Exact integer-scaled client-side opening gap quarter calculation. */
export function computeGapLevels(closeInput, openInput) {
  const a = parseScaledDecimal(closeInput);
  const b = parseScaledDecimal(openInput);
  if (!a || !b) return null;
  const baseScale = Math.max(a.scale, b.scale);
  const closeScaled = a.digits * 10n ** BigInt(baseScale - a.scale);
  const openScaled = b.digits * 10n ** BigInt(baseScale - b.scale);
  const diffScaled = openScaled - closeScaled;
  const absDiff = diffScaled < 0n ? -diffScaled : diffScaled;
  const direction = diffScaled > 0n ? "up" : diffScaled < 0n ? "down" : "flat";
  const closeNum = Number(String(closeInput).trim());
  const openNum = Number(String(openInput).trim());
  const pct = closeNum > 0 ? Number((((openNum - closeNum) / closeNum) * 100).toFixed(2)) : 0;

  if (direction === "flat") {
    return {
      direction,
      diff: "0",
      pct: 0,
      close: formatScaled(closeScaled, baseScale),
      opening: formatScaled(openScaled, baseScale),
      levels: [],
    };
  }

  // Multiply by 100 so quarter divisions (/ 4) stay exact integers with +2 decimal places.
  const outScale = baseScale + 2;
  const lowScaled = (closeScaled < openScaled ? closeScaled : openScaled) * 100n;
  const span = absDiff * 100n;
  const lowLabel = direction === "up" ? "Prev close" : "Today open";
  const highLabel = direction === "up" ? "Today open" : "Prev close";
  const labels = [lowLabel, "25%", "50%", "75%", highLabel];
  const levels = labels.map((label, i) => ({
    label,
    price: formatScaled(lowScaled + (span * BigInt(i)) / 4n, outScale),
  }));

  return {
    direction,
    diff: (diffScaled > 0n ? "+" : "-") + formatScaled(absDiff, baseScale),
    pct,
    close: formatScaled(closeScaled, baseScale),
    opening: formatScaled(openScaled, baseScale),
    levels,
  };
}

function parseClockMinutes(value) {
  const m = /^([01]\d|2[0-3]):([0-5]\d)$/.exec((value || "").trim());
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
}

function fallbackRangeFromText(text) {
  const m = /(\d{1,2}):(\d{2})\s*[–—-]\s*(\d{1,2}):(\d{2})/.exec(text || "");
  if (!m) return null;
  const start = Number(m[1]) * 60 + Number(m[2]);
  const end = Number(m[3]) * 60 + Number(m[4]);
  if (start >= 1440 || end >= 1440) return null;
  return { start, end };
}

function minutesInTimeZone(timeZone, now) {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone,
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).formatToParts(now);
  const hour = Number(parts.find((p) => p.type === "hour")?.value || 0) % 24;
  const minute = Number(parts.find((p) => p.type === "minute")?.value || 0);
  return hour * 60 + minute;
}

export function activeSessionWindow(windows, now = new Date()) {
  let activeId = null;
  let minutesLeft = null;
  let nextId = null;
  let minutesToNext = Infinity;

  for (const w of windows || []) {
    const tz = w.timezone || (/london|uk|gmt|bst/i.test(w.time || "") ? "Europe/London" : "America/New_York");
    let start = parseClockMinutes(w.start);
    let end = parseClockMinutes(w.end);
    if (start === null || end === null) {
      const parsed = fallbackRangeFromText(w.time);
      if (!parsed) continue;
      start = parsed.start;
      end = parsed.end;
    }
    const current = minutesInTimeZone(tz, now);
    const wraps = end <= start;
    const isActive = wraps ? current >= start || current < end : current >= start && current < end;
    if (isActive) {
      activeId = w.id;
      minutesLeft = wraps
        ? current >= start
          ? 1440 - current + end
          : end - current
        : end - current;
    } else {
      const delta = start > current ? start - current : 1440 - current + start;
      if (delta < minutesToNext) {
        minutesToNext = delta;
        nextId = w.id;
      }
    }
  }
  return {
    activeId,
    minutesLeft,
    nextId,
    minutesToNext: Number.isFinite(minutesToNext) ? minutesToNext : null,
  };
}

export function promptPresent(text, title) {
  const needle = (title || "").trim().toLowerCase();
  if (!needle) return true;
  return (text || "")
    .split("\n")
    .some((line) => {
      const clean = line.trim().toLowerCase();
      return (
        clean === needle ||
        clean.startsWith(needle + " —") ||
        clean.startsWith(needle + " -") ||
        clean.startsWith(needle + ":")
      );
    });
}

export function kpiPct(stat) {
  if (!stat || !stat.answered) return null;
  return Number(((100 * stat.yes) / stat.answered).toFixed(1));
}

export function kpiDelta(currentStat, previousStat) {
  const curr = kpiPct(currentStat);
  const prev = kpiPct(previousStat);
  if (curr === null || prev === null) return null;
  return Number((curr - prev).toFixed(1));
}

export const STARTER_BOOK = {
  hero: {
    title: "Wait for the key level. Trade the reaction, never the anticipation.",
    body: "My only job is to execute defined A+ setups inside my session windows with pre-defined invalidation and zero emotional chasing. Passing on low-quality chop protects both capital and mental clarity.",
  },
  plan: [
    {
      id: "starter-plan-1",
      title: "Pre-market macro & levels (before 09:15 NY)",
      body: "Check The Matrix sizing gate, VIX regime, and red-folder US catalysts. Mark overnight high/low, London high/low, previous day high/low, and the opening gap.",
    },
    {
      id: "starter-plan-2",
      title: "Confirm the regime before sizing",
      body: "Identify whether price is expanding cleanly or rotating inside yesterday’s range. Cut size in half on wide chop or FOMC/CPI mornings.",
    },
    {
      id: "starter-plan-3",
      title: "Hard risk & stop-trading guardrails",
      body: "Max 2 losses per session or daily loss limit — whichever hits first. Protective stop goes in immediately on entry; never widen a stop once filled.",
    },
    {
      id: "starter-plan-4",
      title: "Post-session debrief & Playbook checks",
      body: "Tag every live trade in Journal with its Playbook setup and complete all execution checks before closing the desk.",
    },
  ],
  windows: [
    {
      id: "starter-win-1",
      time: "03:00–05:00 NY",
      start: "03:00",
      end: "05:00",
      timezone: "America/New_York",
      title: "London Killzone",
      body: "Mark Asian range sweeps and London session high/low for NY liquidity reference.",
    },
    {
      id: "starter-win-2",
      time: "08:30–09:15 NY",
      start: "08:30",
      end: "09:15",
      timezone: "America/New_York",
      title: "US Macro Catalysts & Pre-Market",
      body: "Absorb 08:30 news volatility (CPI, NFP, PPI, Claims). No blind entries into spikes.",
    },
    {
      id: "starter-win-3",
      time: "09:30–11:00 NY",
      start: "09:30",
      end: "11:00",
      timezone: "America/New_York",
      title: "NY Cash Open (Primary Window)",
      body: "Highest volume and cleanest sweeps of overnight / London extremes. Wait for initial opening whip to settle.",
    },
    {
      id: "starter-win-4",
      time: "13:30–15:00 NY",
      start: "13:30",
      end: "15:00",
      timezone: "America/New_York",
      title: "NY PM Continuation",
      body: "Only participate if AM trend held structure or swept lunch liquidity cleanly.",
    },
  ],
  regimes: [
    {
      id: "starter-reg-1",
      title: "Clean Expansion Trend",
      shape: "wide-trend",
      body: "Directional alignment across Mag 7 / indices. Hold runners toward opposing HTF liquidity; avoid fading first pullback.",
    },
    {
      id: "starter-reg-2",
      title: "Wide Rotational Chop",
      shape: "wide-chop",
      body: "Sharp sweeps on both sides of VWAP / opening range. Trade extremes back to midpoint only, take partials quickly.",
    },
    {
      id: "starter-reg-3",
      title: "Tight Grind Trend",
      shape: "tight-trend",
      body: "Low-VIX steady drift. Don’t expect deep retracements; use tighter structure breaks or stand aside.",
    },
    {
      id: "starter-reg-4",
      title: "Tight Dead Range",
      shape: "tight-chop",
      body: "Pre-FOMC / holiday compression. Best trade is no trade — preserve mental capital.",
    },
  ],
  frames: [
    {
      id: "starter-tf-1",
      level: "1H / 15m",
      structure: "5m",
      reaction: "1m",
      execution: "1m close",
      management: "5m swing",
      body: "Core NY Open intraday sequence for NQ / ES / Gold.",
    },
    {
      id: "starter-tf-2",
      level: "Daily / 4H",
      structure: "15m",
      reaction: "5m",
      execution: "5m retest",
      management: "15m structure",
      body: "Higher-timeframe continuation on high-volatility news days.",
    },
  ],
  setups: [
    {
      id: "starter-setup-1",
      title: "NY Open Liquidity Sweep + MSS",
      context: "Price trades into overnight/London high or low during 09:30–10:30 NY with clear opposing draw on liquidity.",
      trigger: "Decisive sweep of the external extreme followed by a 1m displacement candle closing through prior structure (MSS) leaving an imbalance.",
      invalidation: "Close back beyond the sweep wick extreme — exit immediately, no second chances.",
      target: "Opposite session extreme or 2R–3R fixed structural draw; trim 50% at first opposing internal high/low.",
      management: "Move stop to breakeven only after a clear 5m structural shift in favour, never prematurely on 1m noise.",
      example: "Log your cleanest textbook screenshots here directly from Journal trade cards.",
      lab_strategy: "",
      frame_id: "starter-tf-1",
      checklist: [
        "HTF key level or session extreme swept",
        "Clean displacement & 1m market structure shift",
        "No red-folder news in next 10 minutes",
        "Minimum 1:2 R:R to first major obstacle",
      ],
      images: [],
    },
    {
      id: "starter-setup-2",
      title: "Opening Gap Reclaim / Continuation",
      context: "RTH opens with a clean gap away from prior close; price tests the 50% midpoint or gap boundary and holds.",
      trigger: "Rejection wick + shift in delivery off the gap level aligned with Matrix intraday bias.",
      invalidation: "Full 5m candle close back through the gap midpoint against the trade.",
      target: "Full gap fill (fade) or expansion past overnight high/low (continuation).",
      management: "Scale half at 1.5R–2R and trail behind 5m swing pivots.",
      example: "Use the Opening Gap calculator in the Journal planning tools to log exact 25/50/75% levels.",
      lab_strategy: "",
      frame_id: "starter-tf-1",
      checklist: [
        "Gap quarters marked before 09:30 NY",
        "Matrix bias aligns with direction",
        "Defined stop beyond gap pivot",
      ],
      images: [],
    },
  ],
  prompts: [
    {
      id: "starter-prompt-1",
      title: "Higher-timeframe narrative & draw",
      body: "Where is price coming from and where is the clearest opposing liquidity?",
    },
    {
      id: "starter-prompt-2",
      title: "Key levels & invalidation",
      body: "List the exact 2–3 levels that matter today and what proves your bias wrong.",
    },
    {
      id: "starter-prompt-3",
      title: "Catalysts & sizing gate",
      body: "Note US news release times and whether Matrix calls for Standard, Half, or Defensive sizing.",
    },
    {
      id: "starter-prompt-4",
      title: "One discipline focus today",
      body: "Pick one single behavioural standard to protect all session (e.g. wait for 1m close).",
    },
  ],
  studies: [
    {
      id: "starter-study-1",
      title: "Does waiting for 09:45 NY improve NY Open Sweep win rate?",
      method: "Tag 30 consecutive NQ open sweeps in Strategy Lab comparing 09:30–09:44 entries vs 09:45–10:30 entries.",
      result: "",
      status: "Question",
    },
  ],
  checks: [],
  goals: {
    waited_confirmation: 90,
    stop_placed: 100,
    risk_respected: 100,
    exit_followed: 85,
    plan_followed: 85,
  },
};

export function playbookToMarkdown(book, rules = "") {
  const lines = ["# Trading Playbook", ""];
  if (book.hero?.title || book.hero?.body) {
    lines.push("## North Star", "");
    if (book.hero.title) lines.push(`**${book.hero.title}**`, "");
    if (book.hero.body) lines.push(book.hero.body, "");
  }
  if (book.plan?.length) {
    lines.push("## Decision Process", "");
    book.plan.forEach((p, i) => {
      lines.push(`### ${String(i + 1).padStart(2, "0")}. ${p.title}`);
      if (p.body) lines.push(p.body);
      lines.push("");
    });
  }
  if (rules?.trim()) {
    lines.push("## Trading Rules", "", rules.trim(), "");
  }
  if (book.windows?.length) {
    lines.push("## Session Map", "");
    book.windows.forEach((w) => {
      lines.push(`- **${w.time}** — **${w.title}**: ${w.body || "—"}`);
    });
    lines.push("");
  }
  if (book.regimes?.length) {
    lines.push("## Market Conditions", "");
    book.regimes.forEach((r) => {
      lines.push(`- **${r.title}**: ${r.body || "—"}`);
    });
    lines.push("");
  }
  if (book.frames?.length) {
    lines.push("## Timeframe Sequences", "");
    book.frames.forEach((f) => {
      const extra = [f.execution && `Exec: ${f.execution}`, f.management && `Mgmt: ${f.management}`]
        .filter(Boolean)
        .join(" · ");
      lines.push(`- **${sequence(f)}**${extra ? ` (${extra})` : ""}${f.body ? ` — ${f.body}` : ""}`);
    });
    lines.push("");
  }
  if (book.setups?.length) {
    lines.push("## Setups", "");
    book.setups.forEach((s, i) => {
      lines.push(`### ${String(i + 1).padStart(2, "0")}. ${s.title}`);
      if (s.lab_strategy) lines.push(`- **Lab strategy:** ${s.lab_strategy}`);
      if (s.context) lines.push(`- **Where it forms:** ${s.context}`);
      if (s.trigger) lines.push(`- **Entry confirmation:** ${s.trigger}`);
      if (s.invalidation) lines.push(`- **Invalidation:** ${s.invalidation}`);
      if (s.target) lines.push(`- **Objective:** ${s.target}`);
      if (s.management) lines.push(`- **Management:** ${s.management}`);
      if (s.checklist?.length) {
        lines.push("- **Confluence checklist:**");
        s.checklist.forEach((item) => lines.push(`  - [ ] ${item}`));
      }
      if (s.example) lines.push(`- **Example & lessons:** ${s.example}`);
      lines.push("");
    });
  }
  return lines.join("\n").trim() + "\n";
}
