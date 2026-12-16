// Pure helpers for synchronizing drawings across multi-pane charts showing the same symbol.

function cloneDoc(doc) {
  if (!doc || !Array.isArray(doc.drawings)) return {version: 1, drawings: []};
  return {
    version: doc.version || 1,
    drawings: doc.drawings.map(item => JSON.parse(JSON.stringify(item))),
  };
}

export function drawingsEqual(a, b) {
  const listA = Array.isArray(a?.drawings) ? a.drawings : [];
  const listB = Array.isArray(b?.drawings) ? b.drawings : [];
  if (listA.length !== listB.length) return false;
  return JSON.stringify(listA) === JSON.stringify(listB);
}

/**
 * Merge per-symbol drawing documents across pane layouts, preserving every
 * unique drawing id (earliest pane wins on duplicate id).
 */
export function mergeSharedDrawings(layouts = []) {
  const merged = {};
  for (const layout of layouts) {
    const bySymbol = layout?.drawings;
    if (!bySymbol || typeof bySymbol !== 'object') continue;
    for (const [marketSymbol, doc] of Object.entries(bySymbol)) {
      if (!doc || !Array.isArray(doc.drawings)) continue;
      if (!merged[marketSymbol]) {
        merged[marketSymbol] = cloneDoc(doc);
        continue;
      }
      const existing = merged[marketSymbol].drawings;
      const seen = new Set(existing.map(item => item?.id).filter(Boolean));
      for (const item of doc.drawings) {
        if (!item?.id || seen.has(item.id)) continue;
        seen.add(item.id);
        existing.push(JSON.parse(JSON.stringify(item)));
      }
    }
  }
  return merged;
}

/**
 * Store the latest drawing document for `marketSymbol` and push a cloned copy
 * to every other registered pane currently displaying that same symbol.
 */
export function broadcastSharedDrawings(sharedBySymbol, receivers, sourcePaneId, marketSymbol, doc) {
  if (!marketSymbol || !doc || !Array.isArray(doc.drawings)) return 0;
  const snapshot = cloneDoc(doc);
  sharedBySymbol[marketSymbol] = snapshot;
  let notified = 0;
  for (const [paneId, apply] of Object.entries(receivers)) {
    if (paneId === sourcePaneId || typeof apply !== 'function') continue;
    if (apply(marketSymbol, cloneDoc(snapshot))) notified++;
  }
  return notified;
}
