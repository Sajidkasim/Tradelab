import { createElement } from "react";
import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { PlaybookContext, MoveButtons } from "./PlaybookEditor";
import { PlanCover, PlaybookHeader } from "./PlaybookNavigation";

function render(child, book, organising = false) {
  return renderToStaticMarkup(
    createElement(
      PlaybookContext.Provider,
      { value: { book, organising, day: "2026-01-01" } },
      child,
    ),
  );
}

describe("Playbook navigation", () => {
  const first = { id: "a", title: "First process card", body: "First card notes" };
  const book = { hero: { title: "", body: "" }, plan: [first], setups: [], studies: [] };

  it("uses the first process card until the trader writes a separate cover", () => {
    const html = render(createElement(PlanCover), book);
    expect(html).toContain(first.title);
    expect(html).toContain(first.body);
    expect(html).toContain("Edit playbook cover");
    expect(book.hero.title).toBe("");
    const custom = render(createElement(PlanCover), {
      ...book,
      hero: { title: "Custom cover", body: "" },
    });
    expect(custom).toContain("Custom cover");
    expect(custom).not.toContain(first.body);
    expect(custom).not.toContain(first.title);
    const notesOnly = render(createElement(PlanCover), {
      ...book,
      hero: { body: "Personal headline notes" },
    });
    expect(notesOnly).toContain("Personal headline notes");
    expect(notesOnly).not.toContain(first.title);
  });

  it("leaves a new workspace blank and protects partial plans from template replacement", () => {
    const empty = { ...book, plan: [], goals: { risk_respected: null } };
    const html = render(createElement(PlanCover), empty);
    expect(html).toContain("Write my plan");
    expect(html).toContain("Load NQ template");
    expect(html).not.toContain(first.body);
    for (const saved of [
      { studies: [first] },
      { frames: [first] },
      { checks: [first] },
      { prompts: [first] },
      { goals: { risk_respected: 0 } },
      { plan: [first] },
    ]) {
      expect(render(createElement(PlanCover), { ...empty, ...saved })).not.toContain(
        "Load NQ template",
      );
    }
  });

  it("retains full accessible names when compact labels are shown", () => {
    const html = render(createElement(PlaybookHeader, { tab: "review" }), book);
    for (const name of [
      "Trading plan",
      "Setups",
      "KPIs & lessons",
      "Research notes",
    ]) {
      expect(html).toContain('aria-label="' + name.replace("&", "&amp;") + '"');
    }
    expect(html).not.toContain("Plan a session");
    expect(html).toContain('aria-label="Open Journal"');
    expect(html.match(/aria-current="page"/g)).toHaveLength(1);
  });

  it("keeps move controls in Organise mode and respects the ends of the list", () => {
    const moves = createElement(MoveButtons, { group: "plan", id: "a", index: 0, total: 2 });
    expect(render(moves, book)).toBe("");
    const enabled = render(moves, book, true);
    expect(enabled).toContain("Move up");
    expect(enabled).toContain("Move down");
    expect(enabled.match(/disabled=""/g)).toHaveLength(1);
  });
});
