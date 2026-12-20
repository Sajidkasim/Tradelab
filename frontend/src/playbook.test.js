import { describe, it, expect } from "vitest";
import {
  periodDates,
  validDay,
  planUpdate,
  replaceCard,
  sequence,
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
  it("keeps stable setup references through edits and Journal saves", () => {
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
    const fields = {
      playbook_setup: "a",
      waited_confirmation: "No",
      exit_followed: "Yes",
      stop_placed: null,
      risk_respected: "Yes",
    };
    expect(tradeNarrative(fields)).toMatchObject(fields);
    expect(sequence({ level: "15m", structure: "1m", reaction: "5s" })).toBe(
      "15m → 1m → 5s",
    );
  });
});
