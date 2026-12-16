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
