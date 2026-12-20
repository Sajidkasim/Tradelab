export const sequence = (item) =>
  [item.level, item.structure, item.reaction].join(" → ");
export const nyDay = () =>
  new Intl.DateTimeFormat("sv-SE", { timeZone: "America/New_York" }).format(
    new Date(),
  );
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
  const list = book[group].filter((row) => row.id !== item.id);
  list.splice(position, 0, item);
  return { ...book, [group]: list };
}
export function planUpdate(row, plan) {
  return {
    plan,
    previously_saved: Boolean(row.updated_at),
    expected_versions: { plan: row.field_versions.plan },
  };
}
