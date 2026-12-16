import {it,expect} from 'vitest';
import {replayCalendar,replayInterval} from './replayResolution';

const history={instruments:[],available_days:['2025-01-31','2025-02-02'],nq_one_second_days:['2025-01-31','2025-12-21']};
it('unifies NQ and MNQ dates with seconds precedence and no fabricated dates',()=>{
  for(const symbol of ['NQ','MNQ']){
    const {dates,seconds}=replayCalendar(history,symbol,1);
    expect(dates).toEqual(['2025-01-31','2025-02-02','2025-12-21']);
    expect(seconds.has('2025-02-02')).toBe(false);
    expect(seconds.has('2025-01-31')).toBe(true);
    expect(replayCalendar(history,symbol,2)).toEqual({dates:history.available_days,seconds:null});
  }
  expect(replayCalendar(history,'ES',1).seconds).toBeNull();
  expect(replayCalendar({...history,nq_one_second_days:[]},'MNQ',1).seconds).toBeNull();
});
it('only falls back for second intervals',()=>{
  for(const preferred of ['15S','7S','1','15','240','1D','1W','1M']){
    expect(replayInterval(preferred,false)).toBe(preferred.endsWith('S')?'1':preferred);
    expect(replayInterval(preferred,true)).toBe(preferred);
  }
});
