import React, {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {ArrowLeft, Compass, Sun, Moon, ChartNoAxesCombined, Search, Plus, X, Settings2, Scan, Trash2, Newspaper, Camera, Tv2, MousePointer2, Star, Link2, Crosshair} from 'lucide-react';
import {api} from './api';
import {createPortal} from 'react-dom';
import ReplayTrading from './ReplayTrading';
import ReplayCanvasTools from './ReplayCanvasTools';
import {captureReplayView,restoreReplayView,installFreeReplayNavigation,replaceReplayHistory,resetReplayView,scrollReplayToLatest} from './replayViewport';
import DrawingFavoritesBar,{toolNames} from './DrawingFavoritesBar';
import Feedback from './Feedback';
import {indicatorVisible,intervalChoices,intervalOrder,visibilityController} from './replayPreferences';
import SessionRanges,{SessionRangeSettings} from './SessionRanges';
import ContractRollMarkers from './ContractRollMarkers';
import {activeContractAt} from './replayContractRolls';
import {sessionOptions} from './replaySessionRanges';
import {recordTiming} from './replayTiming';
import {drawingSignature,installDrawingPerformance,latestLayoutWriter} from './replayDrawingPerformance';
import {drawingsEqual} from './replayDrawingSync';
import {installCrispCandleRendering} from './replayCandleRendering';
import {ReplayHistoryFeed} from './ReplayHistoryFeed';
import {streamReplayBars} from './replayChartStream';
import {startReplayClock,nextReplayCursor, REPLAY_ZONES, clockParts, replayZone, replayClockLabel} from './replayClock';
import {Modal, Button, Select, Field} from './components';
import SlidingSelection from './SlidingSelection';
import {replayInterval} from './replayResolution';
import {SECOND_TIMEFRAMES, isSecondTimeframe, timeframeLabel, savedTimeframes, validTimeframe} from './backtestingBars';
import './backtesting.css';
import {installDrawingGeometry} from './replayDrawingGeometry';
import {installCrispDrawingVisuals} from './replayDrawingVisuals';
import DrawingActions from './DrawingActions';
import DrawingContextMenu from './DrawingContextMenu';
import {installReplayDrawingInteractions} from './replayDrawingInteractions';

const CHART_FONT = '-apple-system, BlinkMacSystemFont, "SF Pro Text", "Trebuchet MS", Roboto, Inter, sans-serif';
const LEGACY_CHART_FONT = 'Inter, system-ui, sans-serif';
const chartTheme = mode => ({
  background: mode === 'dark' ? '#0f131a' : '#ffffff',
  textColor: mode === 'dark' ? '#c8d1dc' : '#131722',
  gridColor: mode === 'dark' ? 'rgba(255,255,255,0.04)' : '#f0f3fa',
  borderColor: mode === 'dark' ? '#252a36' : '#e0e3eb',
  upColor: '#26a69a', downColor: '#ef5350',
  fontFamily: CHART_FONT,
});
const drawingTools = ['trendline', 'hline', 'hray', 'box', 'fibretracement', 'text', 'position'];
const popular = ['sma', 'ema', 'vwap', 'rsi', 'macd', 'bb', 'atr'];
const validWatermarkColor = value => typeof value === 'string' && /^#(?:[\da-f]{6}|[\da-f]{8})$/i.test(value);
const priceDecimalsFor = sym => sym === 'XAUUSD' ? 3 : ['EURUSD','GBPUSD'].includes(sym) ? 5 : 2;
const pad2 = n => String(n).padStart(2, '0');

export default function BacktestingChart({tradingPane,comparisonMarket,closeTicket,rollover,contractEnd,dataEnd,onOpenClose,newsOpen,newsToggle,onToggleNews,zenMode=false,onToggleZen,reportReady,drawingTool,selectDrawingTool,magnetMode,selectMagnetMode,theme, onThemeToggle, sample, contractRolls={}, session, projection, cursor, jumpVersion=0, onCursor, shortcutOverride=null, onShortcutsChange, onContinue, onAction, onSessionBack, onSave, saving, saveError, sessionBusy,layout={},secondary=false,twoCharts=false,paneCount=1,onLayoutCount,journal={},registerLayoutSave,paneId,paneState,onPaneChange,selected,onSelect,toolbarHost,controlsHost,chartGroup,onToggleCrosshair,onToggleIntervals,owner=false,registerChart,registerDrawingSync,getSharedDrawings,onDrawingsSync,onCrosshair,saveOtherLayout=()=>Promise.resolve()}) {
  const drawingGeometry=useRef(null);
  const [drawingEditor,setDrawingEditor]=useState(null);
  const [drawingMenu,setDrawingMenu]=useState(null);
  const [priceScale,setPriceScale]=useState({mode:'price',log:false});
  const closeDrawingMenu=useCallback(()=>setDrawingMenu(null),[]);
  const openDrawingEditor=useCallback((id,tab,template)=>setDrawingEditor({id,tab,template}),[]);
  const symbol=paneState.symbol,timeframe=replayInterval(paneState.timeframe,session.one_second);
  const qqqHours=paneState.qqqHours==='extended'?'extended':'rth';
  const renderedHours=useRef(qqqHours);
  const setSymbol=value=>{failedMarket.current=null;historyFeed.current?.cancel();onPaneChange(paneId,{symbol:value})};
  const setTimeframe=value=>{failedMarket.current=null;historyFeed.current?.cancel();onPaneChange(paneId,{timeframe:value})};
  const groupRef=useRef(chartGroup);groupRef.current=chartGroup;
  const [clockZone,setClockZone]=useState(()=>replayZone(layout.clockDisplayVersion===2?layout.clockZone:undefined));
  const [sessionRangeOptions,setSessionRangeOptions]=useState(()=>sessionOptions(layout.sessionRanges)),[sessionRangeEditor,setSessionRangeEditor]=useState(false);
  const [toolsEditor,setToolsEditor]=useState(false);
  const favoriteBarPosition=useRef(layout.favoriteBarPosition||{x:70,y:70});
  const visibility=useRef(null);if(!visibility.current)visibility.current=visibilityController();
  const [follow,setFollow]=useState(false),[clearDrawings,setClearDrawings]=useState(false);
  const [playing,setPlaying]=useState(false),[speed,setSpeed]=useState('1'),[stepSeconds,setStepSeconds]=useState(1);
  const step=String(session.one_second?stepSeconds:Math.max(1,stepSeconds/60));
  const setStep=value=>setStepSeconds(Number(value)*(session.one_second?1:60));
  useEffect(()=>{if(closeTicket)setPlaying(false)},[closeTicket]);
  const timeline=sample.markets[session.root].bars;
  const replayTime=timeline[cursor].time;
  const barMs=session.one_second?1000:60000;
  const confirmedFrame=projection.frames[cursor-session.spec.start_cursor];
  const [submittingOrder,setSubmittingOrder]=useState(null);
  const frame=submittingOrder?{...confirmedFrame,order:submittingOrder,ticket:{pending:true,reference:submittingOrder.price??timeline[cursor].close,side:submittingOrder.side,qty:submittingOrder.qty,stop_price:submittingOrder.stop??timeline[cursor].close,target_price:submittingOrder.target??timeline[cursor].close,stop_result:null,target_result:null}}:confirmedFrame;
  async function submitAction(kind,order){
    if(kind==='order')setSubmittingOrder({...order,submitting:true});
    try{return await onAction(kind,order)}finally{if(kind==='order')setSubmittingOrder(null)}
  }
  const finished=cursor===session.last_cursor;
  const canAdvance=!finished || Boolean(session.next_day && !(contractEnd && (frame.position || frame.order)));
  const lastRendered=useRef(null),marketRequest=useRef(null),marketSettled=useRef(Promise.resolve()),symbolViews=useRef(new Map());
  const [marketVersion,setMarketVersion]=useState(0);
  const failedMarket=useRef(null);
  const jumpToLatest=useRef(false);
  const resetViewPending=useRef(false);
  const resetChartViewRef=useRef(()=>{});
  const lastJumpVersion=useRef(jumpVersion);
  if(jumpVersion!==lastJumpVersion.current){lastJumpVersion.current=jumpVersion;jumpToLatest.current=true}
  const shortcutKey=session.one_second?'secondShortcuts':'shortcuts';
  const [preferences,setPreferences]=useState(()=>({
    shortcuts:savedTimeframes(JSON.stringify(layout.shortcuts)),
    secondShortcuts:layout.secondShortcuts?savedTimeframes(JSON.stringify(layout.secondShortcuts),true)
      :[...SECOND_TIMEFRAMES,...savedTimeframes(JSON.stringify(layout.shortcuts))],
  }));
  useEffect(()=>{
    if(!shortcutOverride)return;
    setPreferences(old=>{
      const next={...old,...shortcutOverride};
      return JSON.stringify(next)===JSON.stringify(old)?old:next;
    });
  },[shortcutOverride]);
  const preferredShortcuts=preferences[shortcutKey];
  const shortcuts=session.auto_resolution&&!preferredShortcuts.includes(timeframe)
    ?[timeframe,...preferredShortcuts]:preferredShortcuts;
  const setShortcuts=values=>setPreferences(old=>({...old,[shortcutKey]:values}));
  useEffect(()=>{setCustomUnit(session.one_second?'seconds':'minutes');setTimeframeEditor(null)},[session.one_second]);
  const shortcutLimit=session.one_second?16:10;
  const [timeframeEditor,setTimeframeEditor]=useState(null),[customInterval,setCustomInterval]=useState('3'),[customUnit,setCustomUnit]=useState(session.one_second?'seconds':'minutes'),[timeframeError,setTimeframeError]=useState('');
  const editableIntervals=timeframeEditor?intervalChoices([...(session.one_second?SECOND_TIMEFRAMES:[]),...timeframeEditor]):[];
  const [ready, setReady] = useState(false);
  const [busy, setBusy] = useState(true), [error, setError] = useState('');
  const [picker, setPicker] = useState(false), [search, setSearch] = useState('');
  const [catalog, setCatalog] = useState([]), [studies, setStudies] = useState([]);
  const host = useRef(null), chartRef = useRef(null), drawings = useRef({...layout.drawings}), applyingDrawingSync = useRef(false);
  const savedDrawings = useRef(null);
  if (!savedDrawings.current) savedDrawings.current = {signature: drawingSignature(layout.drawings), revision: layout.drawingRevision};
  const feed=useRef(null),lastLayout=useRef(''),layoutQueue=useRef(Promise.resolve());
  const selectedRef=useRef(selected);selectedRef.current=selected;
  const layoutDirty=useRef(false),gesture=useRef(false),layoutTimer=useRef(null),saveCurrent=useRef(null),layoutWriter=useRef(null);
  if (!layoutWriter.current) layoutWriter.current = latestLayoutWriter(async value => {
    const {drawings, ...settings} = value;
    const signature = drawingSignature(drawings);
    const keepDrawings = signature === savedDrawings.current.signature;
    const result = await api(`/backtesting/sessions/${session.id}/layout?pane=${paneId}&defaults=${selectedRef.current}`, {method: 'PUT', body: {
      layout: keepDrawings ? settings : value, keep_drawings: keepDrawings,
      drawing_revision: savedDrawings.current.revision,
    }});
    if (!keepDrawings) savedDrawings.current = {signature, revision: result.drawing_revision};
  });
  function dirtyLayout(){layoutDirty.current=true;clearTimeout(layoutTimer.current);layoutTimer.current=setTimeout(()=>{if(!gesture.current)saveCurrent.current?.(false).catch(()=>{})},1000)}
  const [watermark,setWatermark]=useState(()=>layout.watermark!==false);
  const watermarkValue=useRef(watermark);watermarkValue.current=watermark;
  const [watermarkColor,setWatermarkColor]=useState(()=>validWatermarkColor(layout.watermarkColor)?layout.watermarkColor:null);
  const watermarkColorRef=useRef(watermarkColor);
  const [minuteWatermarks,setMinuteWatermarks]=useState(()=>layout.minuteWatermarks||{'1':true,'5':true});
  const minuteWatermarkRef=useRef(minuteWatermarks);minuteWatermarkRef.current=minuteWatermarks;
  const [rollMarkers,setRollMarkers]=useState(()=>layout.rollMarkers!==false);
  const rollMarkersRef=useRef(rollMarkers);rollMarkersRef.current=rollMarkers;
  const [orderQty,setOrderQty]=useState(1);
  const selection = useRef({symbol, timeframe, theme, replayTime});
  selection.current = {symbol, timeframe, theme, replayTime};
  const [historyStatus,setHistoryStatus]=useState(null);
  const replayRead=useRef(null);
  const historyFeed=useRef(null);
  if(session.auto_resolution&&replayRead.current&&replayRead.current.markets!==sample.markets){
    historyFeed.current.finishDay(symbol,session.one_second);
  }
  replayRead.current={cursor,time:replayTime,markets:sample.markets,qqqHours};
  if(!historyFeed.current)historyFeed.current=new ReplayHistoryFeed(session.id,()=>replayRead.current,value=>setHistoryStatus({...value}));
  const bars = useMemo(() => historyFeed.current.view(symbol,timeframe)||[], [sample,symbol,timeframe,qqqHours,replayTime,ready,marketVersion,historyStatus]);
  const edgeTimer=useRef(null),edgeBusy=useRef(false),edgeNavigation=useRef(0);
  const market = sample?.markets[symbol];
  const timeframeName = timeframeLabel(timeframe);
  const syncStudies = useCallback(() => {
    const chart = chartRef.current;
    if (chart) setStudies(chart.indicators().map(handle => ({id: handle.id, title: handle.title, type: handle.nativeType})));
  }, []);

  // Keep one chart alive: market/timeframe switches retain indicators and settings.
  useEffect(() => {
    if (!sample) return;
    let alive = true, chart;
    const unsubscribers = [];
    setError(''); setReady(false); setBusy(true);setFollow(false);
    import('@luxalgo/vela').then(async vela => {
      const {Vela}=vela;
      if (!alive) return;
      const current = selection.current;
      const subscribers=new Set();
      const source={getBars:async(ticker,tf)=>{try{return await historyFeed.current.initial(Object.keys(replayRead.current.markets).find(root=>replayRead.current.markets[root].contract===ticker.replace(/^practice:/,''))||selection.current.symbol,String(tf))}catch(error){if(alive&&error.name!=='AbortError')setError(error.message);throw error}},subscribe:(_ticker,_tf,cb)=>{subscribers.add(cb);return()=>subscribers.delete(cb)}};
      feed.current=subscribers;
      chart = new Vela(host.current, {
        symbol: `practice:${sample.markets[current.symbol].contract}`, timeframe: current.timeframe,
        nativeBackend:'canvas2d', live: true, bars:750, theme: chartTheme(current.theme), height: '100%',
        drawings: {tools: drawingTools, toolbar: !secondary}, volume: false, animations: false,
      });
      chartRef.current = chart;
      registerChart(paneId,chart);
      unsubscribers.push(chart.renderer.onCrosshairMove(event=>onCrosshair(paneId,event)));
      chart.data.registerProvider('practice',source);
      const sync = () => {if (alive) syncStudies()};
      unsubscribers.push(chart.on('indicator:added', sync), chart.on('indicator:removed', sync));
      unsubscribers.push(chart.on('indicator:visibility',({id,visible})=>{visibility.current.remember(id,visible);visibility.current.apply(chart,selection.current.timeframe)}));
      unsubscribers.push(chart.on('indicator:error', ({error}) => {if (alive) setError(error.message)}));
      await chart.ready();
      chart.setLocale({
        locale:'en-GB',
        hourCycle:'h23',
        formatters:{
          timeTick(ms,ctx){
            if(ctx.unit!=='second')return ctx.fallback();
            const wall=new Date(ms+(ctx.offsetMs??0));
            return `${pad2(wall.getUTCHours())}:${pad2(wall.getUTCMinutes())}:${pad2(wall.getUTCSeconds())}`;
          },
          timeStamp(ms,ctx){
            if(!ctx.withTime||!isSecondTimeframe(selection.current.timeframe))return ctx.fallback();
            const fallback=ctx.fallback();
            try{return fallback.replace(/\b\d{2}:\d{2}\b/,clockParts(ms,ctx.timeZone||'UTC').time)}
            catch{return fallback}
          },
          price(value,ctx){
            if(ctx.mode!=='price'||ctx.surface==='drawing'||!Number.isFinite(value))return ctx.fallback();
            return value.toFixed(Math.max(ctx.decimals??0,priceDecimalsFor(selection.current.symbol)));
          },
        },
      });
      if (!alive) return;
      const config = chart.renderer.getConfig();
      if (config) chart.renderer.applyConfig({...config, layout: {...config.layout, fontFamily: CHART_FONT, fontSize: 12}, timeScale: {...config.timeScale, timezone: clockZone}});
      chart.renderer.setSettingsSections([{title:'Replay',placement:'symbol',rows:[
        {kind:'toggle',label:'Timeframe watermark',get:()=>watermarkValue.current,set:value=>{watermarkValue.current=value;setWatermark(value);dirtyLayout()}},
        {kind:'color',label:'Watermark colour & opacity',
          get:()=>{
            if (watermarkColorRef.current) return watermarkColorRef.current;
            const rgb=getComputedStyle(host.current).color.match(/^rgba?\((\d+,\s*\d+,\s*\d+)/);
            return `rgba(${rgb?.[1] ?? '82, 89, 83'}, 0.075)`;
          },
          set:value=>{
            if (!validWatermarkColor(value)) return;
            watermarkColorRef.current=value;
            setWatermarkColor(value);
            dirtyLayout();
          },
        },
        {kind:'toggle',label:'1-minute watermark',get:()=>minuteWatermarkRef.current['1']!==false,set:value=>{minuteWatermarkRef.current={...minuteWatermarkRef.current,'1':value};setMinuteWatermarks(minuteWatermarkRef.current);dirtyLayout()}},
        {kind:'toggle',label:'5-minute watermark',get:()=>minuteWatermarkRef.current['5']!==false,set:value=>{minuteWatermarkRef.current={...minuteWatermarkRef.current,'5':value};setMinuteWatermarks(minuteWatermarkRef.current);dirtyLayout()}},
        {kind:'toggle',label:'Contract roll markers',get:()=>rollMarkersRef.current,set:value=>{rollMarkersRef.current=value;setRollMarkers(value);dirtyLayout()}},
      ]}]);
      if(layout.config){
        const savedLayout=layout.config.layout||{};
        chart.renderer.applyConfig({
          ...layout.config,
          layout:{
            ...savedLayout,
            fontFamily:savedLayout.fontFamily&&savedLayout.fontFamily!==LEGACY_CHART_FONT?savedLayout.fontFamily:CHART_FONT,
            fontSize:!savedLayout.fontSize||savedLayout.fontSize===11?12:savedLayout.fontSize,
          },
          timeScale:{...layout.config.timeScale,timezone:clockZone},
        });
      }
      const native=chart.renderer.renderer;
      if(typeof native?.factoryResetDocument==='function'){
        const baseReset=native.factoryResetDocument.bind(native);
        native.factoryResetDocument=factory=>{
          const doc=baseReset(factory);
          watermarkValue.current=true;setWatermark(true);
          watermarkColorRef.current=null;setWatermarkColor(null);
          minuteWatermarkRef.current={'1':true,'5':true};setMinuteWatermarks(minuteWatermarkRef.current);
          rollMarkersRef.current=true;setRollMarkers(true);
          setClockZone('America/New_York');
          dirtyLayout();
          return {...doc,timeScale:{...doc.timeScale,timezone:'America/New_York'}};
        };
      }
      if(typeof chart.renderer.onConfigChanged==='function'){
        unsubscribers.push(chart.renderer.onConfigChanged(()=>{
          const nextZone=chart.renderer.getConfig()?.timeScale?.timezone;
          if(REPLAY_ZONES.some(zone=>zone.value===nextZone))setClockZone(currentZone=>currentZone===nextZone?currentZone:nextZone);
          dirtyLayout();
        }));
      }
      chart.drawings.setToolTemplates(layout.drawingTemplates||{});chart.drawings.setToolDefaults(layout.drawingDefaults||{});chart.drawings.setFavorites(layout.drawingToolFavorites||[]);
      chart.drawings.setStayMode(false);
      chart.drawings.setTool(drawingTool.current);
      chart.drawings.setSnapMode(magnetMode.current);
      unsubscribers.push(chart.on('drawing:snap', ({mode})=>selectMagnetMode(mode)));
      const removeDrawingInteractions=installReplayDrawingInteractions(chart,openDrawingEditor,host.current,setDrawingMenu);
      unsubscribers.push(chart.on('drawing:tool', ({type})=>selectDrawingTool(type)));
      const initialDoc = getSharedDrawings?.(chart.market.symbol) || layout.drawings?.[chart.market.symbol];
      if (initialDoc) {
        drawings.current[chart.market.symbol] = initialDoc;
        chart.drawings.fromJSON(initialDoc);
      }
      registerDrawingSync?.(paneId, (marketSymbol, doc) => {
        if (!chartRef.current || chartRef.current.market.symbol !== marketSymbol) return false;
        drawings.current[marketSymbol] = doc;
        if (drawingsEqual(chartRef.current.drawings.toJSON(), doc)) return false;
        applyingDrawingSync.current = true;
        try {
          chartRef.current.drawings.fromJSON(doc);
        } finally {
          applyingDrawingSync.current = false;
        }
        dirtyLayout();
        return true;
      });
      unsubscribers.push(() => registerDrawingSync?.(paneId, null));
      const pushDrawingsSync = () => {
        if (applyingDrawingSync.current || !chartRef.current) return;
        const marketSymbol = chartRef.current.market.symbol;
        const doc = chartRef.current.drawings.toJSON();
        drawings.current[marketSymbol] = doc;
        onDrawingsSync?.(paneId, marketSymbol, doc);
      };
      for (const event of ['drawing:created', 'drawing:edited', 'drawing:removed']) {
        unsubscribers.push(chart.on(event, pushDrawingsSync));
      }
      const drawingCtrl = chart.drawings?.ctrl;
      if (drawingCtrl && typeof drawingCtrl.undo === 'function' && typeof drawingCtrl.redo === 'function') {
        const origUndo = drawingCtrl.undo;
        const origRedo = drawingCtrl.redo;
        drawingCtrl.undo = function () { const r = origUndo.apply(this, arguments); pushDrawingsSync(); dirtyLayout(); return r; };
        drawingCtrl.redo = function () { const r = origRedo.apply(this, arguments); pushDrawingsSync(); dirtyLayout(); return r; };
        unsubscribers.push(() => { drawingCtrl.undo = origUndo; drawingCtrl.redo = origRedo; });
      }
      for(const item of layout.studies||[])if(item.type&&item.type!=='volume'){const h=chart.addNativeIndicator(item.type,{inputs:item.inputs||{}});visibility.current.rules.set(h.id,{maximum:item.maximum||'',visible:item.visible!==false})}
      visibility.current.apply(chart,current.timeframe);
      setPriceScale(chart.renderer.getConfig().priceScale);
      // Clamp saved zoom before the first projection, while retaining horizontal pan.
      unsubscribers.push(installFreeReplayNavigation(chart,host.current,()=>{edgeNavigation.current++;clearTimeout(edgeTimer.current);edgeTimer.current=setTimeout(()=>loadEdge(chart),150)},()=>resetChartViewRef.current()));
      if(layout.viewport&&native?.applyViewport)native.applyViewport(layout.viewport);
      if(layout.priceScale&&native?.scene?.panes?.get('price'))native.scene.panes.get('price').manualScale=layout.priceScale;
      drawingGeometry.current=installDrawingGeometry(chart);
      const removeDrawingPerformance=installDrawingPerformance(chart);
      const removeCrispCandles=installCrispCandleRendering(chart);
      const removeCrispDrawings=installCrispDrawingVisuals(chart);
      unsubscribers.push(drawingGeometry.current,()=>{removeCrispDrawings();removeCrispCandles();removeDrawingPerformance();removeDrawingInteractions()});
      for(const event of ['drawing:favorites','drawing:templates','drawing:defaults','drawing:created','drawing:edited','drawing:removed','drawing:selected','indicator:added','indicator:removed','indicator:inputs','indicator:visibility','indicator:moved','pane:changed','priceStyle:change','viewport:changed'])unsubscribers.push(chart.on(event,dirtyLayout));
      // Includes settings edits, undo/redo and wheel/price-scale gestures. A layout
      // snapshot is never constructed while a pointer is held down.
      const start=()=>{gesture.current=true;edgeNavigation.current++},end=()=>{if(gesture.current){gesture.current=false;dirtyLayout()}},wheel=()=>{edgeNavigation.current++;dirtyLayout()};
      const navigate=e=>{if(e.type==='keydown'||e.buttons||e.pointerType==='touch')edgeNavigation.current++};
      host.current.addEventListener('pointermove',navigate,true);host.current.addEventListener('keydown',navigate,true);
      unsubscribers.push(()=>{element.removeEventListener('pointermove',navigate,true);element.removeEventListener('keydown',navigate,true)});
      const element=host.current;element.addEventListener('pointerdown',start,true);element.addEventListener('wheel',wheel,{passive:true});
      window.addEventListener('pointerup',end);window.addEventListener('pointercancel',end);window.addEventListener('blur',end);
      unsubscribers.push(()=>{element.removeEventListener('pointerdown',start,true);element.removeEventListener('wheel',wheel);window.removeEventListener('pointerup',end);window.removeEventListener('pointercancel',end);window.removeEventListener('blur',end);clearTimeout(layoutTimer.current)});
      unsubscribers.push(chart.on('viewport:changed',()=>{clearTimeout(edgeTimer.current);edgeTimer.current=setTimeout(()=>loadEdge(chart),150)}));
      const available = await chart.availableNativeIndicators();
      if (!alive) return;
      lastRendered.current=historyFeed.current.view(current.symbol,current.timeframe)||[];setCatalog(available); syncStudies(); setReady(true); setBusy(false);
    }).catch(e => {if (alive) {setError(e.message); setBusy(false)}});
    return () => {
      alive = false; unsubscribers.forEach(unsubscribe => unsubscribe());
      if (chartRef.current === chart) chartRef.current = null;
      registerChart(paneId,null);
      clearTimeout(edgeTimer.current);historyFeed.current.cancel();chart?.destroy();
    };
  }, [session.id, syncStudies]);

  useEffect(() => {
    const chart = chartRef.current;
    if (!ready || !chart || !market) return;
    if(marketRequest.current)return;
    if(symbol==='QQQ'&&chart.market.symbol==='practice:QQQ'&&renderedHours.current!==qqqHours){
      const key='QQQ|'+qqqHours;
      if(failedMarket.current===key)return;
      marketRequest.current={symbol,timeframe};
      historyFeed.current.anchor=null;
      setBusy(true);setError('');
      marketSettled.current=historyFeed.current.initial(symbol,timeframe).then(series=>{
        if(chartRef.current!==chart||replayRead.current.qqqHours!==qqqHours)return;
        replaceReplayHistory(chart,series);
        lastRendered.current=series;
        renderedHours.current=qqqHours;
      }).catch(error=>{
        if(error.name!=='AbortError'&&chartRef.current===chart){failedMarket.current=key;setError(error.message)}
      }).finally(()=>{
        marketRequest.current=null;
        if(chartRef.current===chart){setBusy(false);setMarketVersion(value=>value+1)}
      });
      return;
    }
    const activeSlot=historyFeed.current.slot(symbol,timeframe);
    if(chart.market.symbol===`practice:${market.contract}`&&chart.market.timeframe===timeframe&&(!activeSlot||((jumpToLatest.current||resetViewPending.current)&&!activeSlot.atTail))){
      const wantJump=jumpToLatest.current;
      const wantReset=resetViewPending.current;
      const key=`practice:${market.contract}|${timeframe}`;
      if(failedMarket.current===key)return;
      if(activeSlot&&!activeSlot.atTail)historyFeed.current.resetSlot(symbol,timeframe);
      historyFeed.current.anchor=null;
      marketRequest.current={symbol,timeframe};
      setBusy(true);setError('');
      marketSettled.current=historyFeed.current.initial(symbol,timeframe).then(series=>{
        if(chartRef.current!==chart||selection.current.symbol!==symbol||selection.current.timeframe!==timeframe)return;
        replaceReplayHistory(chart,series);
        if(wantReset)resetReplayView(chart);
        else if(follow||wantJump||!activeSlot)scrollReplayToLatest(chart,{resetPriceScale:wantJump});
        jumpToLatest.current=false;
        resetViewPending.current=false;
        lastRendered.current=series;
      }).catch(error=>{
        if(error.name!=='AbortError'&&chartRef.current===chart){failedMarket.current=key;setError(error.message)}
      }).finally(()=>{
        marketRequest.current=null;
        if(chartRef.current===chart){setBusy(false);setMarketVersion(value=>value+1)}
      });
      return;
    }
    if (chart.market.symbol === `practice:${market.contract}` && chart.market.timeframe === timeframe && lastRendered.current===bars) {
      if (resetViewPending.current) {
        resetReplayView(chart);
        resetViewPending.current = false;
        jumpToLatest.current = false;
      } else if (jumpToLatest.current) {
        scrollReplayToLatest(chart, {resetPriceScale: true});
        jumpToLatest.current = false;
      }
      return;
    }
    const previousSymbol = chart.market.symbol;
    const wanted=`practice:${market.contract}`;
    if(failedMarket.current===wanted+'|'+timeframe)return;
    const same=previousSymbol===wanted&&chart.market.timeframe===timeframe;
    const previousBars=lastRendered.current;
    if(same&&previousBars){
      const historyMoved=previousBars.length!==bars.length||previousBars[0]?.time!==bars[0]?.time;
      streamReplayBars(chart,feed.current,previousBars,bars,{follow,jump:jumpToLatest.current});
      jumpToLatest.current=false;
      lastRendered.current=bars;
      // A stable restore may emit no viewport event. Continue filling an
      // overshot pan explicitly; feed hysteresis prevents reciprocal fetches.
      if(historyMoved){clearTimeout(edgeTimer.current);edgeTimer.current=setTimeout(()=>loadEdge(chart),150)}
      return;
    }
    setBusy(true);setError('');
    if(previousSymbol!==wanted){
      const prevDoc=chart.drawings.toJSON();
      drawings.current[previousSymbol]=prevDoc;
      onDrawingsSync?.(paneId,previousSymbol,prevDoc);
      const nextDoc=getSharedDrawings?.(wanted)||drawings.current[wanted]||{version:1,drawings:[]};
      drawings.current[wanted]=nextDoc;
      chart.drawings.fromJSON(nextDoc);
    }
    if(same){setBusy(false);return}
    const currentView=captureReplayView(chart);symbolViews.current.set(previousSymbol,currentView);
    const snapshot=previousSymbol===wanted?currentView:symbolViews.current.get(wanted)||({...currentView,price:null});
    const wantJump=jumpToLatest.current;
    historyFeed.current.anchor=(wantJump||snapshot?.tail)?null:(snapshot?.to??null);
    marketRequest.current={symbol:wanted,timeframe};
    const switchStarted=performance.now();
    marketSettled.current=historyFeed.current.initial(symbol,timeframe).then(()=>{if(selection.current.symbol!==symbol||selection.current.timeframe!==timeframe)return;drawingGeometry.current?.trace?.('before');return chart.setMarket({symbol:wanted,timeframe})}).then(()=>{
      if(chartRef.current===chart&&selection.current.symbol===symbol&&selection.current.timeframe===timeframe){
        if(wantJump||jumpToLatest.current){scrollReplayToLatest(chart,{resetPriceScale:true});jumpToLatest.current=false}
        else restoreReplayView(chart,snapshot);
        drawingGeometry.current?.trace?.('after');lastRendered.current=historyFeed.current.view(symbol,timeframe)||[];renderedHours.current=qqqHours;setBusy(false);syncStudies();
      }
    }).catch(e=>{if(chartRef.current===chart&&e.name!=='AbortError'){failedMarket.current=wanted+'|'+timeframe;setError(e.message);setBusy(false)}}).finally(()=>{recordTiming('switch:'+timeframe,switchStarted);marketRequest.current=null;if(chartRef.current===chart)setMarketVersion(value=>value+1)});
  }, [ready, market, symbol, timeframe, qqqHours, bars, replayTime, syncStudies, follow, marketVersion, jumpVersion]);

  useEffect(()=>{
    if(!selected||!toolbarHost)return;
    const activeButton=toolbarHost.querySelector('.bt-timeframes button[aria-pressed="true"]');
    if(typeof activeButton?.scrollIntoView==='function')activeButton.scrollIntoView({block:'nearest',inline:'nearest'});
  },[selected,toolbarHost,timeframe,shortcuts]);

  useEffect(()=>{if(!busy&&(ready||error))reportReady(paneId)},[ready,busy,error,paneId,reportReady]);

  const switchingDay=useRef(false);
  switchingDay.current=session.auto_resolution&&sessionBusy;
  useEffect(()=>{if(switchingDay.current)historyFeed.current.cancel()},[sessionBusy]);
  useEffect(()=>{if(!ready||busy||secondary||paneCount>2||switchingDay.current)return;const timer=setTimeout(()=>historyFeed.current.prefetch(symbol),250);return()=>clearTimeout(timer)},[ready,busy,symbol,secondary,paneCount,sessionBusy]);

  async function loadEdge(chart){
    if(switchingDay.current||edgeBusy.current||marketRequest.current||chartRef.current!==chart)return;
    const selected=selection.current,slot=historyFeed.current.slot(selected.symbol,selected.timeframe);
    if(!slot?.bars.length)return;
    const range=captureReplayView(chart);if(!range)return;
    const navigation=edgeNavigation.current;
    const direction=historyFeed.current.pagingDirection(selected.symbol,selected.timeframe,range,navigation);
    if(!direction)return;edgeBusy.current=true;
    try{
      // onStatus renders the bounded series once through the existing stream effect.
      await historyFeed.current.page(selected.symbol,selected.timeframe,direction,navigation);
      if(chartRef.current===chart&&selection.current.symbol===selected.symbol&&selection.current.timeframe===selected.timeframe)setError('');
    }catch(error){if(error.name!=='AbortError'&&chartRef.current===chart&&selection.current.symbol===selected.symbol&&selection.current.timeframe===selected.timeframe)setError(error.message)}finally{edgeBusy.current=false}
  }

  useEffect(()=>{if(ready)chartRef.current?.renderer.applyConfig({timeScale:{timezone:clockZone}});localStorage.setItem('primus-replay-clock-v2',clockZone)},[clockZone,ready]);
  useEffect(() => {if (ready) chartRef.current?.setTheme(chartTheme(theme))}, [theme, ready]);
  useEffect(() => {document.title = `${session.name} — Primus Backtesting`}, [session.name]);
  async function next(){
    if(!canAdvance)return;
    if(finished){
      try{const reply=await onContinue();if(!reply.session.auto_resolution)onCursor(cursor+1,true)}
      catch(error){if(error.detail?.code!=='contract_roll')setError(error.message)}
      return;
    }
    onCursor(nextReplayCursor(timeline,cursor,Number(step),barMs),true);
  }
  const playback=useRef(null),continuing=useRef(null);
  playback.current={enabled:playing&&canAdvance&&!closeTicket&&!secondary&&ready&&!busy&&!sessionBusy&&!saveError,speed,step,barMs,timeline,cursor,finished,nextDay:session.next_day,lastCursor:session.last_cursor,onCursor,onContinue};
  useEffect(()=>{
    if(saveError||!canAdvance)setPlaying(false);
  },[saveError,canAdvance]);
  useEffect(()=>{
    if(secondary||!playing)return;
    continuing.current=null;
    return startReplayClock({read:()=>({...playback.current,enabled:playback.current.enabled&&!document.hidden}),advance:steps=>{
      const state=playback.current;
      if(state.finished){
        if(!state.nextDay||continuing.current)return;
        continuing.current=state.timeline.at(-1).time;
        return Promise.resolve().then(()=>state.onContinue()).then(reply=>{
          if(!reply.session.auto_resolution)state.onCursor(state.cursor+1);
        }).catch(error=>{if(error.detail?.code!=='contract_roll')setError(error.message);setPlaying(false)});
      }
      // Multiple due ticks become a single React/chart update for this frame.
      let at=state.cursor;
      for(let i=0;i<steps&&at<state.lastCursor;i++)at=nextReplayCursor(state.timeline,at,Number(state.step),state.barMs);
      state.cursor=at;state.finished=at===state.lastCursor;
      state.onCursor(at);
    }});
  },[playing,secondary,session.id]);
  useEffect(()=>{continuing.current=null},[timeline]);

  function saveLayout(force=true,patch={}){
    const chart=chartRef.current;if(!ready||!chart)return Promise.resolve();
    if(busy){if(!force)return Promise.resolve();return marketSettled.current.then(()=>new Promise(resolve=>requestAnimationFrame(resolve))).then(()=>chartRef.current===chart?saveCurrent.current(force,patch):undefined)}
    if(!force&&(!layoutDirty.current||gesture.current))return layoutQueue.current;
    layoutDirty.current=false;const started=performance.now();
    drawings.current[chart.market.symbol]=chart.drawings.toJSON();
    const native=chart.renderer.renderer;
    const value={chartGroup:groupRef.current,chartContextVersion:sample.chart_context_version||0,split:twoCharts,symbol,timeframe,...(session.auto_resolution?{timeframePreference:patch.timeframe??paneState.timeframe}:{}),qqqHours,clockZone,watermark,watermarkColor:watermarkColorRef.current,minuteWatermarks,rollMarkers,...(session.auto_resolution?preferences:{[shortcutKey]:shortcuts}),sessionRanges:sessionRangeOptions,clockDisplayVersion:2,drawings:drawings.current,favoriteBarPosition:favoriteBarPosition.current,drawingFavorites:layout.drawingFavorites||[],drawingToolFavorites:chart.drawings.favorites(),drawingTemplates:chart.drawings.toolTemplates(),drawingDefaults:chart.drawings.toolDefaults(),config:chart.renderer.getConfig(),viewport:native?.coords?.getViewport?.(),priceScale:native?.scene?.panes?.get('price')?.manualScale,studies:chart.indicators().filter(h=>h.nativeType&&h.nativeType!=='volume').map(h=>({type:h.nativeType,inputs:h.inputValues(),visible:visibility.current.rules.get(h.id)?.visible??h.visible,maximum:visibility.current.rules.get(h.id)?.maximum||''})),...patch};
    const encoded=JSON.stringify(value);recordTiming('drawings:layout-snapshot',started);if(encoded===lastLayout.current)return layoutQueue.current;
    lastLayout.current=encoded;
    onPaneChange(paneId,{visibleRange:chart.getVisibleRange?.(),drawings:value.drawings,priceScale:value.priceScale,viewport:value.viewport});
    const task=layoutWriter.current({...value, drawings: {...value.drawings}}).catch(e=>{layoutDirty.current=e.status!==409;lastLayout.current='';setError(e.message);throw e});layoutQueue.current=task;return task;
  }
  saveCurrent.current=saveLayout;
  useEffect(()=>{registerLayoutSave?.((...args)=>saveCurrent.current(...args));return()=>registerLayoutSave?.(null)},[ready,busy,symbol,timeframe,clockZone,twoCharts]);
  useEffect(()=>{dirtyLayout()},[symbol,timeframe,qqqHours,clockZone,twoCharts,paneCount,chartGroup?.splitPercent,chartGroup?.threeWidth,chartGroup?.threeHeight,chartGroup?.activeChartId,chartGroup?.syncCrosshair,chartGroup?.syncIntervals]);
  useEffect(()=>{if(ready&&chartRef.current)visibility.current.apply(chartRef.current,timeframe)},[timeframe,ready]);
  useEffect(()=>{const timer=setInterval(()=>saveCurrent.current?.(false).catch(()=>{}),10000);return()=>clearInterval(timer)},[]);

  const wasPlaying=useRef(false);
  useEffect(()=>{if(wasPlaying.current&&!playing&&!secondary)saveLayout().then(saveOtherLayout).then(onSave).catch(()=>{});wasPlaying.current=playing},[playing]);
  function deleteAllDrawings(){
    const chart=chartRef.current;if(!chart)return;
    chart.drawings.removeMany(chart.drawings.all().map(d=>d.id));
    const cleared=chart.drawings.toJSON();
    drawings.current[chart.market.symbol]=cleared;
    onDrawingsSync?.(paneId,chart.market.symbol,cleared);
    setClearDrawings(false);
    saveLayout().catch(e=>setError(e.message));
  }
  function openIndicators() {
    setPlaying(false);chartRef.current?.renderer.closeDialogs(); syncStudies(); setSearch(''); setPicker(true);
  }
  function addStudy(item) {
    try {chartRef.current.addNativeIndicator(item.type); syncStudies()} catch(e) {setError(e.message)}
  }
  function removeStudy(id) {
    chartRef.current?.indicators().find(item => item.id === id)?.remove(); syncStudies();
  }
  function editStudy(id) {
    setPicker(false);
    requestAnimationFrame(() => chartRef.current?.renderer.openIndicatorSettings(id));
  }
  const [snapState,setSnapState]=useState('');
  const snapTimerRef=useRef(null);
  useEffect(()=>()=>clearTimeout(snapTimerRef.current),[]);

  const nextRef=useRef(null);
  nextRef.current=next;
  // Replay keyboard hotkeys on primary pane: Space Play/Pause, ArrowRight Step 1 candle, F Zen Mode
  useEffect(()=>{
    if(secondary)return;
    const onKeyDown=event=>{
      if(event.metaKey||event.ctrlKey||event.altKey)return;
      const el=event.target;
      if(el&&(el.tagName==='INPUT'||el.tagName==='TEXTAREA'||el.tagName==='SELECT'||el.isContentEditable))return;
      if(closeTicket||picker||timeframeEditor||toolsEditor||sessionRangeEditor||clearDrawings||drawingEditor)return;
      if(document.querySelector('.modal-backdrop,.modal'))return;
      const key=event.key.toLowerCase();
      if(event.code==='Space'&&!event.repeat&&ready&&!busy&&!sessionBusy&&canAdvance){
        event.preventDefault();
        setPlaying(p=>!p);
      }else if(event.key==='ArrowRight'&&!playing&&ready&&!busy&&!sessionBusy&&canAdvance){
        event.preventDefault();
        void nextRef.current?.();
      }else if(key==='f'&&!event.repeat&&onToggleZen){
        event.preventDefault();
        onToggleZen();
      }
    };
    window.addEventListener('keydown',onKeyDown);
    return()=>window.removeEventListener('keydown',onKeyDown);
  },[secondary,ready,busy,sessionBusy,canAdvance,playing,closeTicket,picker,timeframeEditor,toolsEditor,sessionRangeEditor,clearDrawings,drawingEditor,onToggleZen]);

  async function snapChartToJournal(){
    const rootEl=host.current;
    if(!rootEl||snapState==='saving')return;
    const canvases=[...rootEl.querySelectorAll('canvas')].filter(c=>c.width>0&&c.height>0);
    if(!canvases.length)return;
    setSnapState('saving');
    try{
      const baseRect=rootEl.getBoundingClientRect();
      const dpr=Math.min(window.devicePixelRatio||1,2);
      const out=document.createElement('canvas');
      out.width=Math.max(1,Math.round(baseRect.width*dpr));
      out.height=Math.max(1,Math.round(baseRect.height*dpr));
      const ctx=out.getContext('2d');
      ctx.fillStyle=chartTheme(theme).background;
      ctx.fillRect(0,0,out.width,out.height);
      for(const c of canvases){
        const r=c.getBoundingClientRect();
        ctx.drawImage(c,(r.left-baseRect.left)*dpr,(r.top-baseRect.top)*dpr,r.width*dpr,r.height*dpr);
      }
      const blob=await new Promise(resolve=>out.toBlob(resolve,'image/webp',0.92));
      if(!blob)throw new Error('Could not capture chart.');
      const nyDay=new Date().toLocaleDateString('en-CA',{timeZone:'America/New_York'});
      const form=new FormData();
      form.append('file',blob,`backtest-${symbol}-${timeframeName}-${Date.now()}.webp`);
      try{
        await api(`/journal/${nyDay}/images`,{method:'POST',body:form});
        setSnapState('saved');
      }catch{
        const url=URL.createObjectURL(blob);
        const a=document.createElement('a');
        a.href=url;a.download=`backtest-${symbol}-${timeframeName}.webp`;a.click();
        setTimeout(()=>URL.revokeObjectURL(url),1000);
        setSnapState('downloaded');
      }
      clearTimeout(snapTimerRef.current);
      snapTimerRef.current=setTimeout(()=>setSnapState(''),3000);
    }catch{
      setSnapState('');
    }
  }

  const matches = catalog.filter(item => (item.type !== "volume" || search.trim()) && `${item.title} ${item.type}`.toLowerCase().includes(search.trim().toLowerCase()))
    .sort((a,b) => (popular.includes(a.type) ? 0 : 1) - (popular.includes(b.type) ? 0 : 1) || a.title.localeCompare(b.title));

  function resetChartView(){
    const chart=chartRef.current;if(!chart)return;
    const selectedPane=selection.current;
    const activeSlot=historyFeed.current.slot(selectedPane.symbol,selectedPane.timeframe);
    if(activeSlot&&!activeSlot.atTail){
      resetViewPending.current=true;
      setMarketVersion(value=>value+1);
      return;
    }
    resetReplayView(chart);
  }
  resetChartViewRef.current=resetChartView;

  const latestBar = bars.length ? bars[bars.length - 1] : null;
  const priceDecimals = priceDecimalsFor(symbol);
  const barUp = latestBar ? latestBar.close >= latestBar.open : true;
  const barDelta = latestBar ? latestBar.close - latestBar.open : 0;
  const symbolRolls = contractRolls[symbol] || [];
  const activeContract = activeContractAt(market?.contract, symbolRolls, market?.bars, replayTime);

  return <div className={`backtesting-workspace bt-chart-pane ${selected?'is-selected':''}`} data-pane-id={paneId} onPointerDownCapture={e=>{if(e.currentTarget.contains(e.target))onSelect()}}>
    {selected&&toolbarHost&&createPortal(<header className="bt-toolbar" aria-label="Chart controls">
      <div className="bt-tb-group">
        <a href="/backtesting" className="bt-back" aria-label="Back to sessions" title="Save & back to sessions" onClick={e=>{e.preventDefault();setPlaying(false);saveLayout().then(saveOtherLayout).then(onSessionBack).catch(()=>{})}}><ArrowLeft size={16}/><span>Back</span></a>
        <a className="bt-brand" href="/" aria-label="PrimusTrader home"><Compass size={17}/><span>PRIMUS</span></a>
      </div>

      <div className="bt-tb-group bt-tb-timeframes">
        {session.auto_resolution&&<small className="bt-data-badge" role="status" title="Execution data for this UTC date">{session.instrument==='MNQ'?'MNQ · NQ prices':'NQ'} · {session.one_second?'1s':'1m'} data</small>}
        {Object.keys(sample.markets).length>1 && <div className="bt-market"><Select label="Market" values={Object.keys(sample.markets)} value={symbol} disabled={!ready || busy} onChange={e => setSymbol(e.target.value)}/></div>}
        <SlidingSelection className="bt-timeframes" value={timeframe} role="group" aria-label="Chart timeframe">
          {shortcuts.map(value => <button type="button" key={value} data-slide-value={value} disabled={!ready}
            aria-pressed={timeframe === value} onClick={() => setTimeframe(value)}>{timeframeLabel(value)}</button>)}
        </SlidingSelection>
        <button type="button" className="bt-tf-add" aria-label="Manage timeframes" title="Save your timeframe shortcuts" onClick={()=>{setPlaying(false);setTimeframeEditor([...preferredShortcuts]);setTimeframeError('')}}><Plus size={14}/></button>
      </div>

      <div className="bt-tb-group">
        <button aria-label="Indicators" title="Indicators" className="bt-indicators-button" disabled={!ready || busy} onClick={openIndicators}><ChartNoAxesCombined size={15}/><span>Indicators</span></button>
        {!secondary&&<button className="bt-icon" aria-label="Drawing favorites" title="Favorite drawing tools" disabled={!ready||busy} onClick={()=>setToolsEditor(true)}><Star size={15}/></button>}
        <button className="bt-icon" aria-label="Select drawings" onClick={()=>selectDrawingTool(null)} title="Cursor / Select drawings (Esc)"><MousePointer2 size={15}/></button>
      </div>

      <div className="bt-tools">
        <SlidingSelection className="bt-seg bt-chart-layout" value={paneCount} role="group" aria-label="Chart layout">
          {[1,2,3].map(count=>{
            const label=['Single chart','Two charts','Three charts'][count-1];
            return <button key={count} type="button" data-slide-value={count}
              aria-label={count===1?label:`Toggle ${label.toLowerCase()}`} title={label}
              aria-pressed={paneCount===count} disabled={!ready||busy||sessionBusy}
              onClick={()=>onLayoutCount(paneCount===count?1:count)}>
              <span className={`bt-layout-preview bt-layout-preview-${count}`} aria-hidden="true">
                {Array.from({length:count},(_,index)=><span key={index}/>)}
              </span>
            </button>;
          })}
        </SlidingSelection>
        {twoCharts&&<button className="bt-icon" aria-label="Sync intervals" title={`Sync intervals (${chartGroup.syncIntervals?'On':'Off'})`} aria-pressed={chartGroup.syncIntervals} onClick={onToggleIntervals}><Link2 size={15}/></button>}
        {twoCharts&&<button className="bt-icon" aria-label="Sync crosshair" title={`Sync crosshair (${chartGroup.syncCrosshair?'On':'Off'})`} aria-pressed={chartGroup.syncCrosshair} onClick={onToggleCrosshair}><Crosshair size={15}/></button>}
        <span className="bt-toolbar-sep" aria-hidden="true"/>
        <button aria-pressed={follow} aria-label="Follow price" title="Follow new candles while keeping your zoom" onClick={()=>setFollow(v=>!v)}><Scan size={14}/><span className="bt-follow-label">{follow?'Follow':'Locked'}</span></button>
        <button type="button" ref={newsToggle} aria-label="Economic news" title="Economic news" aria-expanded={newsOpen} aria-controls={newsOpen?'bt-replay-news':undefined} onClick={onToggleNews}><Newspaper size={14}/><span>News</span></button>
        <button type="button" className={`bt-snap-btn${snapState==='saved'||snapState==='downloaded'?' is-done':''}`} aria-label="Snap chart to journal" title="Snap chart to today’s Daily Journal" disabled={!ready||busy||snapState==='saving'} onClick={snapChartToJournal}><Camera size={14}/><span>{snapState==='saving'?'…':snapState==='saved'?'Saved':snapState==='downloaded'?'Saved':'Snap'}</span></button>
        {onToggleZen&&<button type="button" className="bt-icon" aria-label="Zen focus mode" aria-pressed={zenMode} title="Zen Focus Mode (F)" onClick={onToggleZen}><Tv2 size={15}/></button>}
        <button disabled={!ready || busy} className="bt-icon" aria-label="Fit chart to session" title="Reset chart view" onClick={resetChartView}><Scan size={15}/></button>
        <button disabled={!ready || busy} className="bt-icon" aria-label="Chart settings" title="Chart settings" onClick={() => chartRef.current?.renderer.openSettings()}><Settings2 size={15}/></button>
        <button className="bt-icon" aria-label={`Switch to ${theme === 'dark' ? 'light' : 'dark'} mode`} title="Change theme" onClick={onThemeToggle}>{theme === 'dark' ? <Sun size={15}/> : <Moon size={15}/>}</button>
        <Feedback owner={owner}/>
      </div>
    </header>,toolbarHost)}
    <main className="bt-canvas-area" aria-label="Backtesting chart workspace">
      {/* TradingView-style compact top-left OHLC legend & pane pill */}
      <div className="bt-ohlc-bar">
        {twoCharts ? (
          <button type="button" className={`bt-pane-tag${selected?' is-active':''}`} aria-pressed={selected} onClick={onSelect}>
            {symbol} · {timeframeName}
            <small title={paneId===tradingPane?'Trading chart':symbol===session.root?'Same-market chart':'Comparison chart'}>
              {paneId===tradingPane?'Trade':symbol===session.root?'View':'Comp'}</small>
          </button>
        ) : (
          <span className="bt-ohlc-sym">{symbol} · {timeframeName}</span>
        )}
        {activeContract && activeContract !== symbol && (
          <span className="bt-contract-tag" title={`Active futures contract ${activeContract} (unadjusted historical prices)`}>
            {activeContract}
          </span>
        )}
        {latestBar && (
          <div className={`bt-ohlc-vals ${barUp?'is-up':'is-down'}`} aria-hidden="true">
            <span><i>O</i>{latestBar.open.toFixed(priceDecimals)}</span>
            <span><i>H</i>{latestBar.high.toFixed(priceDecimals)}</span>
            <span><i>L</i>{latestBar.low.toFixed(priceDecimals)}</span>
            <span><i>C</i>{latestBar.close.toFixed(priceDecimals)}</span>
            <span className="bt-ohlc-chg">{barDelta>=0?'+':''}{barDelta.toFixed(priceDecimals)}</span>
          </div>
        )}
      </div>
      <button className="bt-clear-drawings" aria-label="Delete all drawings" title="Delete all drawings" disabled={!ready||busy} onClick={()=>{setPlaying(false);setClearDrawings(true)}}><Trash2 size={15}/></button>
      {busy&&ready&&<div className="bt-loading-note" role="status">Loading {timeframeName}…</div>}
      <div className="replay-chart" ref={host} aria-label={`${symbol} historical candle chart`}/>
      {!sample.history_version&&!market.four_hour_history&&['1D','1W','1M'].includes(timeframe)&&<div className="bt-history-note">This older session has one-day history. Start a new session for earlier daily, weekly and monthly candles.</div>}
      {ready&&drawingMenu&&<DrawingContextMenu chart={chartRef.current} point={drawingMenu} onClose={closeDrawingMenu} openSettings={openDrawingEditor}/>}
      {ready&&drawingEditor&&<DrawingActions key={drawingEditor.id} chart={chartRef.current} id={drawingEditor.id}
        initialTab={drawingEditor.tab} initialTemplate={drawingEditor.template} onClose={()=>setDrawingEditor(null)}/>}
      {ready&&!secondary&&<DrawingFavoritesBar chart={chartRef.current} position={favoriteBarPosition.current} onPosition={value=>{favoriteBarPosition.current=value;dirtyLayout()}}/>}
      {ready&&symbol!=='QQQ'&&<SessionRanges timeframe={timeframe} id={paneId} chart={chartRef.current} sample={sample} symbol={symbol} session={session} cursor={cursor} clock={replayTime} options={sessionRangeOptions}/>}
      {ready&&symbolRolls.length>0&&<ContractRollMarkers chart={chartRef.current} id={paneId} sessionId={session.id} bars={bars} rolls={symbolRolls} replayTime={replayTime} timeframe={timeframe} revision={marketVersion} busy={busy} enabled={rollMarkers}/>}
      {watermark&&minuteWatermarks[timeframe]!==false&&<div className="bt-timeframe-watermark" aria-label="Timeframe watermark"
        style={watermarkColor?{color:watermarkColor,opacity:1}:undefined}>{timeframeName}</div>}
      {ready&&!busy&&<ReplayCanvasTools chart={chartRef.current} cursor={cursor} version={session.version} host={host} frame={frame} session={session} price={timeline[cursor].close} qty={orderQty} trading={paneId===tradingPane} disabled={sessionBusy||finished} manageAtRoll={(contractEnd||dataEnd)&&!sessionBusy} onAction={submitAction} onOpenClose={onOpenClose} onResetView={resetChartView} pause={()=>setPlaying(false)} onError={setError}/>}
      {error && <div className="bt-error" role="alert"><span>{error}</span>{failedMarket.current&&<button onClick={()=>{failedMarket.current=null;setError('');setMarketVersion(n=>n+1)}}>Retry chart history</button>}<button aria-label="Dismiss chart message" onClick={() => setError('')}><X size={16}/></button></div>}
    </main>
    {!secondary&&controlsHost&&createPortal(<ReplayTrading onOpenClose={onOpenClose} journal={journal} qty={orderQty} setQty={setOrderQty} session={session} frame={frame} projection={projection} cursor={cursor} price={timeline[cursor].close} playing={playing} setPlaying={setPlaying} speed={speed} setSpeed={setSpeed} step={step} setStep={setStep} next={next} onContinue={onContinue} bars={timeline} onCursor={at=>onCursor(at,true,true)} onAction={submitAction} onSave={()=>saveLayout().then(saveOtherLayout).then(onSave)} onError={setError} disabled={!ready||busy||sessionBusy} finished={finished} canAdvance={canAdvance} rollover={rollover} contractEnd={contractEnd||dataEnd} saving={saving} saveError={saveError} comparison={comparisonMarket}/>,controlsHost)}
    <footer className="bt-clock-footer">
      <time dateTime={new Date(replayTime+barMs).toISOString()} aria-label="Replay time">{clockParts(replayTime+barMs,clockZone).day} · {replayClockLabel(replayTime+barMs,clockZone)}</time>
      {symbol==='QQQ'&&<Select label="QQQ trading session" value={qqqHours} disabled={!ready||busy}
        values={[{value:'rth',label:'Regular trading hours (RTH)'},{value:'extended',label:'Extended trading hours'}]}
        onChange={event=>{failedMarket.current=null;historyFeed.current.cancel();onPaneChange(paneId,{qqqHours:event.target.value})}}/>}
      <Select label="Chart timezone" values={REPLAY_ZONES} value={clockZone} onChange={e=>setClockZone(e.target.value)}/>
      {['percent','log'].map(mode=><button key={mode} type="button" disabled={!ready}
        aria-label={mode==='percent'?'Percentage scale':'Logarithmic scale'}
        aria-pressed={mode==='percent'?priceScale.mode==='percent':Boolean(priceScale.log)}
        onClick={()=>{
          const renderer=chartRef.current.renderer;
          const current=renderer.getConfig().priceScale;
          const patch=mode==='percent'?{mode:current.mode==='percent'?'price':'percent',log:false}:
            {mode:'price',log:!current.log};
          renderer.applyConfig({priceScale:{...current,...patch}});
          setPriceScale(renderer.getConfig().priceScale);
          dirtyLayout();
        }}>{mode==='percent'?'%':'log'}</button>)}
    </footer>
    <div className="bt-chart-announcements">
      <span className="bt-save-status">{saveError?'Not saved · retry Save':saving?'Saving…':session.cursor===cursor?'Saved':'Unsaved progress'}</span>
      <span role="status" aria-label="Chart status">{error?'Check chart message':busy?'Loading chart…':'Chart ready'}</span>
    </div>
    {clearDrawings&&<Modal title="Delete all drawings?" onClose={()=>setClearDrawings(false)}><p>Remove all drawings from this chart? Trades, positions and trade markers stay unchanged.</p><div className="settings-actions"><Button variant="primary" onClick={deleteAllDrawings}>Delete drawings</Button><Button onClick={()=>setClearDrawings(false)}>Cancel</Button></div></Modal>}
    {timeframeEditor&&<Modal title="Your timeframes" onClose={()=>setTimeframeEditor(null)}>
      <p>Choose the shortcuts shown above the chart.</p>
      <div className="bt-timeframe-options">{editableIntervals.map(value=><label key={value}><input type="checkbox" checked={timeframeEditor.includes(value)} onChange={e=>setTimeframeEditor(list=>e.target.checked?[...list,value]:list.filter(v=>v!==value))}/>{timeframeLabel(value)}</label>)}</div>
      <form className="bt-custom-timeframe-form" onSubmit={event=>{
        event.preventDefault();
        const count=Number(customInterval);
        const value=customUnit==='seconds'?`${count}S`:String(count*(customUnit==='hours'?60:1));
        if(customUnit==='seconds'?!session.one_second||!isSecondTimeframe(value):!validTimeframe(value)){
          setTimeframeError(customUnit==='seconds'?'Use a whole number from 1 to 59 seconds.':'Use whole minutes, from 1 minute to 12 hours.');
          return;
        }
        setTimeframeEditor(list=>[...new Set([...list,value])]);
        setTimeframeError('');
      }}>
        <Field label="Custom interval"><input aria-label="Custom interval" type="number" min="1" step="1" value={customInterval} onChange={e=>setCustomInterval(e.target.value)}/></Field>
        <Select label="Interval unit" values={session.one_second?['seconds','minutes','hours']:['minutes','hours']}
          value={customUnit} onChange={e=>setCustomUnit(e.target.value)}/><Button type="submit">Add timeframe</Button>
      </form>
      <div className="notice"><strong>New York 4H candles</strong><p>4H opens at 18:00, 22:00, 02:00, 06:00, 10:00 and 14:00 New York time, including daylight saving. Daily, weekly and monthly candles retain their existing calendar boundaries. Contract changes are unadjusted. The first available period can be incomplete.</p></div>
      {timeframeError&&<p role="alert">{timeframeError}</p>}
      <div className="settings-actions"><Button variant="primary" onClick={async()=>{if(!timeframeEditor.length||timeframeEditor.length>shortcutLimit){setTimeframeError(`Choose between 1 and ${shortcutLimit} shortcuts.`);return}const next=[...timeframeEditor].sort((a,b)=>intervalOrder(a)-intervalOrder(b));try{await saveLayout(true,{[shortcutKey]:next,...(!next.includes(timeframe)?{timeframe:next[0]}:{})})}catch(e){setTimeframeError(e.message);return}setShortcuts(next);onShortcutsChange?.(shortcutKey,next);if(!next.includes(timeframe))setTimeframe(next[0]);setTimeframeEditor(null)}}>Save timeframes</Button><Button onClick={()=>setTimeframeEditor(null)}>Cancel</Button></div>
    </Modal>}
    {toolsEditor&&<Modal title="Favorite tools" onClose={()=>setToolsEditor(false)}><p>Star tools for quick access on the movable chart bar.</p>{drawingTools.map(type=><label className="bt-favorite-tool" key={type}><input type="checkbox" defaultChecked={chartRef.current.drawings.isFavorite(type)} onChange={e=>chartRef.current.drawings.setFavorite(type,e.target.checked)}/>{toolNames[type]}</label>)}</Modal>}
    {sessionRangeEditor&&<SessionRangeSettings value={sessionRangeOptions} onClose={()=>setSessionRangeEditor(false)} onSave={async value=>{await saveLayout(true,{sessionRanges:value});setSessionRangeOptions(value)}}/>}
    {picker && <Modal title="Indicators" className="bt-indicator-modal" onClose={() => setPicker(false)}>
      <label className="bt-indicator-search"><Search size={18}/><input autoFocus type="search" aria-label="Find an indicator" placeholder="Search EMA, RSI, VWAP…" value={search} onChange={e => setSearch(e.target.value)}/></label>
      {(!search||'sessions'.includes(search.toLowerCase()))&&<div className="bt-study-row"><div><strong>Sessions</strong><small>Asia · London · NY AM · New York time</small></div><Button disabled={sessionRangeOptions.enabled} onClick={async()=>{const value={...sessionRangeOptions,enabled:true};await saveLayout(true,{sessionRanges:value});setSessionRangeOptions(value)}}>{sessionRangeOptions.enabled?'Added':'Add'}</Button></div>}
      {sessionRangeOptions.enabled&&<section className="bt-active-studies"><h3>On your chart</h3><div className="bt-study-row"><span>Sessions</span><button aria-label="Settings for Sessions" onClick={()=>{setPicker(false);setSessionRangeEditor(true)}}><Settings2 size={16}/></button><button aria-label="Remove Sessions" onClick={async()=>{const value={...sessionRangeOptions,enabled:false};await saveLayout(true,{sessionRanges:value});setSessionRangeOptions(value)}}><X size={16}/></button></div></section>}
      {!search && studies.length > 0 && <section className="bt-active-studies" aria-label="Indicators on chart"><h3>On your chart</h3>{studies.map(item => <div className="bt-study-row" key={item.id}><span>{item.title}</span><Select label={`Maximum timeframe for ${item.title}`} values={[{value:'',label:'All intervals'},...intervalChoices([...shortcuts,visibility.current.rules.get(item.id)?.maximum].filter(Boolean)).map(value=>({value,label:timeframeLabel(value)}))]} value={visibility.current.rules.get(item.id)?.maximum||''} onChange={e=>{const rule=visibility.current.rules.get(item.id)||{visible:chartRef.current.indicators().find(h=>h.id===item.id)?.visible!==false};visibility.current.rules.set(item.id,{...rule,maximum:e.target.value});visibility.current.apply(chartRef.current,timeframe);syncStudies();dirtyLayout()}}/><button aria-label={`Settings for ${item.title}`} onClick={() => editStudy(item.id)}><Settings2 size={16}/></button><button aria-label={`Remove ${item.title}`} onClick={() => removeStudy(item.id)}><X size={16}/></button></div>)}</section>}
      <div className="bt-indicator-list" aria-label="Available indicators">{matches.map(item => {
        const present = studies.some(study => study.type === item.type);
        return <div className="bt-study-row" key={item.type}><div><strong>{item.title}</strong>{!item.supported && <small>Not available for this sample</small>}</div><button aria-label={`Add ${item.title}`} disabled={!item.supported || (present && !item.multiInstance)} onClick={() => addStudy(item)}>{present && !item.multiInstance ? 'Added' : <><Plus size={15}/> Add</>}</button></div>;
      })}{matches.length === 0 && !'sessions'.includes(search.toLowerCase()) && <p>No indicators match “{search}”.</p>}</div>
      <div className="bt-indicator-footer"><small>Indicators only use candles revealed so far. Daily pivots may need earlier sessions.</small><Button onClick={() => setPicker(false)}>Done</Button></div>
    </Modal>}
  </div>;
}
