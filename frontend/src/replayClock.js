// Replay time only; all simulated financial results are computed by Python.
export function nextReplayCursor(bars,cursor,steps=1,barMs=60000) {
 if(cursor>=bars.length-1)return cursor;
 const target=bars[cursor].time+steps*barMs;
 let low=cursor+2,high=bars.length;
 while(low<high){
  const mid=Math.floor((low+high)/2);
  if(bars[mid].time<=target)low=mid+1;
  else high=mid;
 }
 return low-1;
}
export function revealedBars(bars,clock){return bars.filter(bar=>bar.time<=clock)}

export const REPLAY_ZONES=[{value:'America/New_York',label:'New York'},{value:'Europe/London',label:'London'},{value:'UTC',label:'UTC'}];
export const REPLAY_SPEEDS=[0.25,0.5,1,2,4,8,16,32];
export const JUMP_DEFAULTS={favorite:'newyork',asia:'20:00',london:'02:00',newyork:'09:30',dayopen:'17:00'};
export const validClockTime=value=>typeof value==='string'&&/^([01]\d|2[0-3]):[0-5]\d$/.test(value);
export function replayZone(value){return REPLAY_ZONES.some(zone=>zone.value===value)?value:'America/New_York'}
export function savedJumpSettings(raw){
 let value;try{value=JSON.parse(raw||'{}')}catch{value={}}
 if(!value||typeof value!=='object')value={};
 return Object.fromEntries(Object.entries(JUMP_DEFAULTS).map(([key,fallback])=>[key,key==='favorite'?(Object.hasOwn(JUMP_DEFAULTS,value[key])&&value[key]!=='favorite'?value[key]:fallback):(validClockTime(value[key])?value[key]:fallback)]));
}
export function clockParts(time,zone){
 const values=Object.fromEntries(new Intl.DateTimeFormat('en-GB',{timeZone:zone,year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23'}).formatToParts(time).map(x=>[x.type,x.value]));
 return {day:`${values.year}-${values.month}-${values.day}`,time:`${values.hour}:${values.minute}:${values.second}`,minutes:Number(values.hour)*60+Number(values.minute)};
}
export function nextSessionCursor(bars,cursor,time,barMs=60000,fromTime){
 if(!validClockTime(time)||(!bars[cursor]&&fromTime==null))return null;
 const [h,m]=time.split(':').map(Number),target=h*60+m;
 const now=clockParts(fromTime??(bars[cursor].time+barMs),'America/New_York');
 let lastMinute=null,seenDay=now.day,seenBeforeTarget=now.minutes<target;
 for(let i=cursor+1;i<bars.length;i++){
  const minute=Math.floor((bars[i].time+barMs)/60000);
  if(minute===lastMinute)continue;
  lastMinute=minute;
  const next=clockParts(bars[i].time+barMs,'America/New_York');
  if(next.day<now.day)continue;
  if(next.day!==seenDay){seenDay=next.day;seenBeforeTarget=false}
  if(next.minutes<target){seenBeforeTarget=true;continue}
  if(next.day===now.day&&target<=now.minutes)continue;
  if(seenBeforeTarget||next.minutes-target<=15)return i;
 }
 return null;
}

export function replayClockLabel(time,zone){
 const offset=new Intl.DateTimeFormat('en-GB',{timeZone:zone,timeZoneName:'shortOffset'}).formatToParts(time).find(p=>p.type==='timeZoneName').value.replace('GMT','UTC').replace('−','-').replace(/^UTC[+-]0(?::00)?$/,'UTC');
 return `${clockParts(time,zone).time} (${offset})`;
}

// Speeds are replay steps/second, independent of the display refresh rate.
// Keep fractional elapsed time across frames; coalesce due steps into one update.
export function startReplayClock({read,advance,requestFrame=cb=>window.requestAnimationFrame(cb),cancelFrame=id=>window.cancelAnimationFrame(id)}){
 let frame,previous=null,credit=0,stopped=false,pending=false;
 function tick(now){
  if(stopped)return;
  const state=read();
  if(!state.enabled||pending){previous=null;credit=0}
  else{
   if(previous!==null){
    const elapsed=Math.max(now-previous,0);
    if(elapsed>1000)credit=0; // A suspended tab resumes without a replay avalanche.
    else credit+=elapsed*Number(state.speed)/1000;
   }
   previous=now;
   const steps=Math.floor(credit+1e-9);
   if(steps){
    credit=Math.max(0,credit-steps);
    const result=advance(steps);
    if(result?.then){pending=true;previous=null;credit=0;Promise.resolve(result).then(()=>{pending=false},()=>{pending=false})}
   }
  }
  if(!stopped)frame=requestFrame(tick);
 }
 frame=requestFrame(tick);
 return()=>{stopped=true;cancelFrame(frame)};
}
