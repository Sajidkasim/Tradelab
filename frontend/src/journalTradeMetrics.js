export function realisedR(netPnl, originalRisk) {
  return Number.isFinite(netPnl) && Number.isFinite(originalRisk) && originalRisk > 0
    ? netPnl / originalRisk : null;
}
