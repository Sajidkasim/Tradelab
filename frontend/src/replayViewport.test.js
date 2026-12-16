import {test,expect,vi} from 'vitest';
import {installFreeReplayNavigation,holdReplayViewport,replayProjector,captureReplayView,restoreReplayView,resetReplayView,scrollReplayToLatest} from './replayViewport';
function setup({width=1200,scale=1,min=2,max=40}={}){
 const listeners=new Map(),host={addEventListener:vi.fn((name,cb)=>listeners.set(name,cb)),removeEventListener:vi.fn(),getBoundingClientRect:()=>({left:0}),clientHeight:600};
 const price={manualScale:{min:100,max:120}},viewport={barSpacing:8,rightOffset:-200};
 const projector={xOf:vi.fn(),yOf:vi.fn()};
 const native={coords:{width,spacingScale:scale,getViewport:()=>({...viewport}),pxPerBar:()=>viewport.barSpacing*scale,xToLogical:x=>x/(viewport.barSpacing*scale)},
  clampViewport:vi.fn((spacing,offset)=>({barSpacing:Math.max(min,Math.min(max,spacing)),rightOffset:Math.max(-10,Math.min(10,offset))})),
  beginPricePan:vi.fn(),paneNodeAtY:()=>price,drawingProjector:()=>projector,
  applyViewport:vi.fn(value=>Object.assign(viewport,native.clampViewport(value.barSpacing,value.rightOffset))),
  zoomTo:vi.fn(spacing=>native.applyViewport({...viewport,barSpacing:spacing})),
 };
 const chart={renderer:{renderer:native}},original=native.clampViewport,release=installFreeReplayNavigation(chart,host);
 return {native,chart,viewport,price,projector,original,release,host,listeners};
}
test('retains native zoom clamps while horizontal pan offsets remain free',()=>{
 const h=setup();
 expect(h.native.clampViewport(.00001,-100000)).toEqual({barSpacing:2.5,rightOffset:-100000});
 expect(h.native.clampViewport(100000,100000)).toEqual({barSpacing:40,rightOffset:100000});
 expect(h.native.clampViewport(NaN,NaN)).toEqual({barSpacing:8,rightOffset:0});
 expect(h.original).toHaveBeenCalledWith(Number.MAX_VALUE,0);
 h.release();expect(h.native.clampViewport).toBe(h.original);
 expect(h.host.removeEventListener).toHaveBeenCalledTimes(5);
});
test('the projector never spans more than 3000 candle slots, including spacing multipliers',()=>{
 const h=setup({width:3000,scale:.5,min:.5});
 const spacing=h.native.clampViewport(.00001,-100000).barSpacing;
 expect(h.native.coords.width/(spacing*h.native.coords.spacingScale)).toBeLessThanOrEqual(3000);
 expect(replayProjector(h.chart)).toBe(h.projector); // Keep native candle geometry.
 h.release();
});
test('locked streaming retains exact spacing, pan and vertical scale as bars append',()=>{
 const h=setup(),before={...h.price.manualScale};
 const restore=holdReplayViewport(h.chart,3);
 h.viewport.rightOffset=6;h.viewport.barSpacing=20;restore();
 expect(h.viewport).toEqual({barSpacing:8,rightOffset:-203});
 expect(h.price.manualScale).toEqual(before);
 h.release();
});
test('wheel zoom and touch pinch obey the same limits; horizontal wheel only pans',()=>{
 const h=setup(),event={target:{tagName:'CANVAS'},clientX:600,deltaMode:0,preventDefault:vi.fn(),stopImmediatePropagation:vi.fn()};
 for(let i=0;i<20;i++)h.listeners.get('wheel')({...event,deltaY:10000,deltaX:0});
 expect(h.viewport.barSpacing).toBe(2.5);
 for(let i=0;i<20;i++)h.listeners.get('wheel')({...event,deltaY:-10000,deltaX:0});
 expect(h.viewport.barSpacing).toBe(40);
 const price={...h.price.manualScale},spacing=h.viewport.barSpacing;
 h.listeners.get('wheel')({...event,deltaX:100000,deltaY:0});
 expect(h.viewport.barSpacing).toBe(spacing);expect(h.price.manualScale).toEqual(price);
 h.listeners.get('pointerdown')({pointerType:'touch',pointerId:1,clientX:0,clientY:0});
 h.listeners.get('pointerdown')({pointerType:'touch',pointerId:2,clientX:100,clientY:0});
 h.listeners.get('pointermove')({...event,pointerId:2,clientX:.001,clientY:0});
 expect(h.viewport.barSpacing).toBe(2.5);
 h.listeners.get('pointermove')({...event,pointerId:2,clientX:100000,clientY:0});
 expect(h.viewport.barSpacing).toBe(40);expect(h.price.manualScale).toEqual(price);
 h.release();
});

test('zoom floor is independent of loaded count and protects body width at tight spacing multipliers',()=>{
 const h=setup({scale:.25,min:.5});
 expect(h.native.clampViewport(.01,0).barSpacing*.25).toBeGreaterThanOrEqual(2.5);
 h.native.coords.barCount=750;const before=h.native.clampViewport(.01,0).barSpacing;
 h.native.coords.barCount=3000;expect(h.native.clampViewport(.01,0).barSpacing).toBe(before);
 h.release();
});
test('fractional anchors survive cadence changes and repeated restores do not emit static viewport updates',()=>{
 let times=[100000,160000,400000],interval=60000;
 const viewport={barSpacing:2.5,rightOffset:6.375};
 const c={width:100,get barCount(){return times.length},spacingScale:1,getViewport:()=>({...viewport}),
  xToLogical:x=>times.length-1+viewport.rightOffset-(100-x)/viewport.barSpacing,
  logicalToTime:i=>i<0?times[0]+i*interval:i>=times.length-1?times.at(-1)+(i-times.length+1)*interval:Math.round(times[Math.floor(i)]+(times[Math.ceil(i)]-times[Math.floor(i)])*(i%1)),
  timeToLogical:t=>{const exact=times.indexOf(t);return exact>=0?exact:times.length-1+(t-times.at(-1))/interval},
 };
 const native={coords:c,scene:{panes:new Map([['price',{manualScale:null}]])},applyViewport:vi.fn(v=>Object.assign(viewport,v))};
 const chart={renderer:{renderer:native}};
 const saved=captureReplayView(chart);saved.tail=false;
 for(let i=0;i<30;i++){
  times=[-500000,-400000,...times.slice(-3)];interval=i%2?60000:240000;
  viewport.rightOffset=0;restoreReplayView(chart,saved);
  expect(viewport).toEqual({barSpacing:2.5,rightOffset:6.375});
 }
 native.applyViewport.mockClear();
 for(let i=0;i<30;i++)restoreReplayView(chart,captureReplayView(chart));
 expect(native.applyViewport).not.toHaveBeenCalled();
});
test('repeated wheel input at the zoom floor does not re-anchor or emit more zoom updates',()=>{
 const h=setup();h.viewport.barSpacing=2.5;
 const event={target:{tagName:'CANVAS'},clientX:600,deltaY:1000,deltaX:0,deltaMode:0,preventDefault:vi.fn(),stopImmediatePropagation:vi.fn()};
 for(let i=0;i<50;i++)h.listeners.get('wheel')(event);
 expect(h.native.zoomTo).not.toHaveBeenCalled();h.release();
});
test('scrollReplayToLatest lands at default rightOffset and clears manual vertical scale on session jump',()=>{
 const h=setup();
 h.native.scene={panes:new Map([['price',h.price]])};
 scrollReplayToLatest(h.chart,{resetPriceScale:false});
 expect(h.viewport).toEqual({barSpacing:8,rightOffset:6});
 expect(h.price.manualScale).toEqual({min:100,max:120});
 h.viewport.rightOffset=-500;
 scrollReplayToLatest(h.chart,{resetPriceScale:true});
 expect(h.viewport).toEqual({barSpacing:8,rightOffset:6});
 expect(h.price.manualScale).toBeNull();
 h.release();
});
test('resetReplayView clears manual vertical scales and frames the latest candle near the center at crisp spacing',()=>{
 const h=setup({width:1200,scale:1});
 const indicatorScale={manualScale:{min:0,max:100}};
 const animator={stop:vi.fn()};
 h.native.animator=animator;
 h.native.panVelocity=5;
 h.native.scene={panes:new Map([['price',h.price]]),indicatorScales:new Map([['rsi',indicatorScale]])};
 h.viewport.barSpacing=2.5;
 h.viewport.rightOffset=-400;

 resetReplayView(h.chart);

 expect(animator.stop).toHaveBeenCalledTimes(1);
 expect(h.native.panVelocity).toBe(0);
 expect(h.price.manualScale).toBeNull();
 expect(indicatorScale.manualScale).toBeNull();
 // width=1200 -> targetPxPerBar=12 -> 100 visible slots -> rightOffset=45 (latest candle at ~55% across chart)
 expect(h.viewport.barSpacing).toBe(12);
 expect(h.viewport.rightOffset).toBe(45);
 h.release();
});
test('installFreeReplayNavigation routes native resetView through custom callback and restores original on release',()=>{
 const listeners=new Map(),host={addEventListener:vi.fn((name,cb)=>listeners.set(name,cb)),removeEventListener:vi.fn(),getBoundingClientRect:()=>({left:0}),clientHeight:600};
 const origReset=vi.fn();
 const native={coords:{width:1000,spacingScale:1,getViewport:()=>({barSpacing:8,rightOffset:0}),pxPerBar:()=>8,xToLogical:x=>x/8},
  clampViewport:(s,o)=>({barSpacing:s,rightOffset:o}),beginPricePan:vi.fn(),resetView:origReset,applyViewport:vi.fn()};
 const customReset=vi.fn();
 const release=installFreeReplayNavigation({renderer:{renderer:native}},host,()=>{},customReset);
 native.resetView();
 expect(customReset).toHaveBeenCalledTimes(1);
 expect(origReset).not.toHaveBeenCalled();
 release();
 expect(native.resetView).toBe(origReset);
});
