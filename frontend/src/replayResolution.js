import {isSecondTimeframe} from './backtestingBars';

export function replayCalendar(history, instrument, minuteOnly = false) {
  const market = history?.instruments.find(item => item.symbol === instrument);
  const minutes = market?.available_days ?? history?.available_days ?? [];
  const seconds = history?.nq_one_second_days ?? [];
  const automatic = ['NQ', 'MNQ'].includes(instrument) && !minuteOnly && seconds.length > 0;
  return automatic
    ? {dates: [...new Set([...minutes, ...seconds])].sort(), seconds: new Set(seconds)}
    : {dates: minutes, seconds: null};
}

// Preserve the preferred interval while the current date only supports minutes.
export function replayInterval(preferred, seconds) {
  return !seconds && isSecondTimeframe(preferred) ? '1' : preferred;
}

export function primaryReplayMarket(instrument) {
  return {MNQ: 'NQ', MES: 'ES'}[instrument] || instrument;
}

export function defaultComparisonCharts(instrument) {
  const primary = primaryReplayMarket(instrument);
  return [primary === 'NQ' ? 'ES' : 'NQ', primary];
}

export function switchSessionLayout(form, count) {
  return {
    ...form,
    paneCount: count,
    minuteOnly: count === 1 && Boolean(form.minuteOnly),
    compareMarkets: count > 1 && Boolean(form.compareMarkets),
  };
}

export function switchSessionMarket(form, history, symbol) {
  const market = history.instruments.find(item => item.symbol === symbol);
  const previousPrimary = primaryReplayMarket(form.instrument);
  const nextPrimary = primaryReplayMarket(market.symbol);
  const compareMarkets = Boolean(form.compareMarkets && form.paneCount > 1 && ['NQ', 'ES'].includes(nextPrimary));
  const {dates} = replayCalendar(history, market.symbol, compareMarkets);
  const day = dates.includes(form.day) ? form.day : dates.at(-1) || '';
  const comparison_charts = compareMarkets && nextPrimary !== previousPrimary
    ? defaultComparisonCharts(market.symbol)
    : form.comparison_charts;
  return {
    ...form,
    minuteOnly: false,
    compareMarkets,
    comparison_charts,
    start_time: market.default_start || '13:30',
    instrument: market.symbol,
    commission: market.commission,
    day,
  };
}
