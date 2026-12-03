export function matrixFreshness(snapshot,now=Date.now()){
 const stamp=typeof snapshot?.asOf==='string'?Date.parse(snapshot.asOf):NaN;
 if(!Number.isFinite(stamp)||stamp>now+300000)return {label:'Update time unknown',stale:true,stamp:null};
 const age=Math.max(0,now-stamp);
 return {label:age>48*3600000?'Snapshot older than 48 hours':'Stored snapshot',stale:age>48*3600000,stamp};
}

export function calendarFreshness(snapshot, now = Date.now()) {
  const stamp = Date.parse(snapshot?.calendarAsOf);
  const valid = Number.isFinite(stamp) && stamp <= now + 300000;
  const status = snapshot?.calendarStatus;
  if (status === 'unavailable') return {label: 'Calendar unavailable', stale: true, stamp: valid ? stamp : null};
  if (!valid) return {label: 'Calendar update time unknown', stale: true, stamp: null};
  if (now - stamp > 36 * 3600000) return {label: 'Calendar out of date', stale: true, stamp};
  if (status === 'partial') return {label: 'Partial calendar coverage', stale: true, stamp};
  return {label: 'Calendar up to date', stale: false, stamp};
}

export function parseCalendarTime(raw) {
  if (!raw) return NaN;
  const time = String(raw).replace(' ', 'T');
  return Date.parse(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?$/.test(time) ? time + 'Z' : time);
}

export function calendarCountdown(time, now) {
  if (!Number.isFinite(time)) return '';
  const remaining = time - now;
  if (remaining < -30 * 60000) return 'Released';
  if (remaining <= 0) return 'LIVE';
  const minutes = Math.ceil(remaining / 60000);
  if (minutes < 60) return `in ${minutes}m`;
  if (minutes < 1440) {
    const hours = Math.floor(minutes / 60);
    return minutes % 60 ? `in ${hours}h ${minutes % 60}m` : `in ${hours}h`;
  }
  return `in ${Math.ceil(minutes / 1440)}d`;
}
