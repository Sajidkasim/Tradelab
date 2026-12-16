import {it,expect} from 'vitest';
import {replayCalendar,replayInterval,switchSessionLayout,switchSessionMarket} from './replayResolution';

const history={
  instruments:[
    {symbol:'NQ',commission:0.5,default_start:'13:30'},
    {symbol:'MNQ',commission:0.5,default_start:'13:30'},
    {symbol:'ES',commission:0.5,default_start:'13:30'},
    {symbol:'EURUSD',commission:0,default_start:'07:00',available_days:['2025-02-02']},
  ],
  available_days:['2025-01-31','2025-02-02'],
  nq_one_second_days:['2025-01-31','2025-12-21'],
};
it('unifies NQ and MNQ dates with seconds precedence and no fabricated dates',()=>{
  for(const symbol of ['NQ','MNQ']){
    const {dates,seconds}=replayCalendar(history,symbol);
    expect(dates).toEqual(['2025-01-31','2025-02-02','2025-12-21']);
    expect(seconds.has('2025-02-02')).toBe(false);
    expect(seconds.has('2025-01-31')).toBe(true);
    expect(replayCalendar(history,symbol,true)).toEqual({dates:history.available_days,seconds:null});
  }
  expect(replayCalendar(history,'ES').seconds).toBeNull();
  expect(replayCalendar({...history,nq_one_second_days:[]},'MNQ').seconds).toBeNull();
});
it('only falls back for second intervals',()=>{
  for(const preferred of ['15S','7S','1','15','240','1D','1W','1M']){
    expect(replayInterval(preferred,false)).toBe(preferred.endsWith('S')?'1':preferred);
    expect(replayInterval(preferred,true)).toBe(preferred);
  }
});
it('clears hidden minuteOnly when switching to multi-pane layouts and compareMarkets on single pane',()=>{
  const single={instrument:'MNQ',day:'2025-01-31',paneCount:1,minuteOnly:true,compareMarkets:false,comparison_charts:['ES','NQ']};
  const dual=switchSessionLayout(single,2);
  expect(dual.paneCount).toBe(2);
  expect(dual.minuteOnly).toBe(false);
  expect(replayCalendar(history,dual.instrument,dual.minuteOnly||dual.compareMarkets).seconds.has('2025-01-31')).toBe(true);
  const backToSingle=switchSessionLayout({...dual,compareMarkets:true},1);
  expect(backToSingle.paneCount).toBe(1);
  expect(backToSingle.compareMarkets).toBe(false);
});
it('updates comparison charts cleanly when switching primary market without duplicating symbols',()=>{
  const base={instrument:'NQ',day:'2025-01-31',start_time:'13:30',commission:0.5,paneCount:2,minuteOnly:false,compareMarkets:true,comparison_charts:['ES','NQ']};
  const toEs=switchSessionMarket(base,history,'ES');
  expect(toEs.instrument).toBe('ES');
  expect(toEs.compareMarkets).toBe(true);
  expect(toEs.comparison_charts).toEqual(['NQ','ES']);
  const backToMnq=switchSessionMarket(toEs,history,'MNQ');
  expect(backToMnq.instrument).toBe('MNQ');
  expect(backToMnq.compareMarkets).toBe(true);
  expect(backToMnq.comparison_charts).toEqual(['ES','NQ']);
  const customQqq=switchSessionMarket({...base,comparison_charts:['QQQ','ES']},history,'MNQ');
  expect(customQqq.comparison_charts).toEqual(['QQQ','ES']);
  const toFx=switchSessionMarket(base,history,'EURUSD');
  expect(toFx.compareMarkets).toBe(false);
  expect(toFx.day).toBe('2025-02-02');
});
