export const blankEntry = day => ({
  day, plan: '', notes: '', lesson: '', mindset: 'Not set', plan_followed: null,
  traded_today: null, no_trade_plan: false, images: [], trades: [],
});

export const normalizeEntry = row => ({...blankEntry(row.day), ...row, trades: row.trades || []});

export const tradeNarrative = trade => Object.fromEntries([
  'id', 'symbol', 'direction', 'strategy', 'time', 'source', 'notes', 'outcome', 'confirmations',
  'level', 'timeframe', 'entry_timeframe', 'planned_rr', 'risk_amount', 'net_pnl', 'setup_grade',
  'playbook_setup', 'waited_confirmation', 'stop_placed', 'risk_respected', 'exit_followed',
  'playbook_checks', 'playbook_confluence',
  'account_id', 'account_ids', 'replay_id',
].map(key => [key, trade[key]]));

function entryBody(entry, fields) {
  return {
    plan: entry.plan,
    notes: entry.notes,
    lesson: entry.lesson,
    mindset: entry.mindset,
    plan_followed: entry.plan_followed,
    traded_today: entry.traded_today,
    no_trade_plan: entry.traded_today === 'No' && Boolean(entry.no_trade_plan),
    trades: entry.trades.map(trade => ({
      ...tradeNarrative(trade),
      custom_fields: Object.fromEntries(fields.filter(({id}) => Object.hasOwn(trade.custom_fields || {}, id))
        .map(({id}) => [id, trade.custom_fields[id]])),
    })),
  };
}

export function journalChanges(base, draft, fields = []) {
  const before = entryBody(base, fields);
  return Object.fromEntries(Object.entries(entryBody(draft, fields)).filter(([key, value]) =>
    JSON.stringify(value) !== JSON.stringify(before[key])));
}

export function rebaseJournalDraft(saved, before, current, fields, useSaved = []) {
  const changes = journalChanges(before, current, fields);
  return {...saved, ...Object.fromEntries(Object.keys(changes)
    .filter(key => !useSaved.includes(key)).map(key => [key, current[key]]))};
}
