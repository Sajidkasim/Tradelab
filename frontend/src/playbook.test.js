import { describe, it, expect } from "vitest";
import {
  periodDates,
  validDay,
  planUpdate,
  replaceCard,
  moveCard,
  sequence,
  computeGapLevels,
  activeSessionWindow,
  promptPresent,
  kpiPct,
  kpiDelta,
  playbookToMarkdown,
  STARTER_BOOK,
} from "./playbook";
import { tradeNarrative } from "./journalDraft";
import { isSitePath } from "./paths";

describe("Personal Playbook", () => {
  it("uses calendar boundaries even when a week crosses into another year", () => {
    expect(periodDates("2027-01-01", "Week")).toEqual([
      "2026-12-28",
      "2027-01-03",
    ]);
    expect(periodDates("2028-02-04", "Month")).toEqual([
      "2028-02-01",
      "2028-02-29",
    ]);
    expect(periodDates("2028-05-31", "3 months")).toEqual(["2028-03-01", "2028-05-31"]);
    expect(periodDates("2027-01-12", "3 months")).toEqual(["2026-10-13", "2027-01-12"]);
    expect(periodDates("2027-04-01", "Quarter")).toEqual([
      "2027-04-01",
      "2027-06-30",
    ]);
    expect(periodDates("2027-04-01", "Year")).toEqual([
      "2027-01-01",
      "2027-12-31",
    ]);
    expect(validDay("2027-02-29")).toBe(false);
    expect(isSitePath("/playbook")).toBe(true);
  });

  it("only writes the selected Journal plan with a version check", () => {
    const row = {
      updated_at: "saved",
      field_versions: { plan: "original", notes: "new" },
      lesson: "keep",
    };
    expect(planUpdate(row, "idea")).toEqual({
      expected_versions: { plan: "original" },
      previously_saved: true,
      plan: "idea",
    });
  });

  it("keeps stable setup references through edits, reordering, and Journal saves", () => {
    const setups = [
      { id: "a", title: "Old" },
      { id: "b", title: "Next" },
    ];
    const updated = replaceCard(
      { setups },
      "setups",
      { id: "a", title: "New" },
      1,
    );
    expect(updated.setups.map((s) => s.id)).toEqual(["b", "a"]);
    expect(setups[0].title).toBe("Old");
    const moved = moveCard({ setups }, "setups", "b", -1);
    expect(moved.setups.map((s) => s.id)).toEqual(["b", "a"]);

    const fields = {
      playbook_setup: "a",
      waited_confirmation: "No",
      exit_followed: "Yes",
      stop_placed: null,
      risk_respected: "Yes",
      playbook_checks: { "no-chase": "Yes" },
      playbook_confluence: ["HTF sweep"],
    };
    expect(tradeNarrative(fields)).toMatchObject(fields);
    expect(sequence({ level: "15m", structure: "1m", reaction: "5s" })).toBe(
      "15m → 1m → 5s",
    );
  });

  it("computes exact decimal opening gap quarters with direction and percent", () => {
    const up = computeGapLevels("100", "100.01");
    expect(up.direction).toBe("up");
    expect(up.diff).toBe("+0.01");
    expect(up.levels.map((l) => l.price)).toEqual([
      "100",
      "100.0025",
      "100.005",
      "100.0075",
      "100.01",
    ]);
    expect(up.levels[0].label).toBe("Prev close");
    expect(up.levels[4].label).toBe("Today open");

    const down = computeGapLevels("100.01", "100");
    expect(down.direction).toBe("down");
    expect(down.levels[0].label).toBe("Today open");
    expect(down.levels[4].label).toBe("Prev close");

    expect(computeGapLevels("10", "10").levels).toEqual([]);
    expect(computeGapLevels("0", "10")).toBeNull();
  });

  it("identifies active and upcoming session windows, prompts, KPIs, and Markdown export", () => {
    // 2026-05-05T14:00:00Z is 10:00 America/New_York (EDT, UTC-4).
    const now = new Date("2026-05-05T14:00:00Z");
    const status = activeSessionWindow(STARTER_BOOK.windows, now);
    expect(status.activeId).toBe("starter-win-3");
    expect(status.minutesLeft).toBe(60);

    expect(promptPresent("Key levels: PDH / PDL", "Key levels")).toBe(true);
    expect(promptPresent("Other notes", "Key levels")).toBe(false);

    expect(kpiPct({ yes: 3, answered: 4 })).toBe(75);
    expect(kpiDelta({ yes: 3, answered: 4 }, { yes: 1, answered: 2 })).toBe(25);

    const md = playbookToMarkdown(STARTER_BOOK, "Max 2 losses.");
    expect(md).toContain("# Trading Playbook");
    expect(md).toContain("NY Open Liquidity Sweep + MSS");
    expect(md).toContain("Max 2 losses.");
  });
});
