import React,{useState,useEffect,useRef} from 'react';
import {CheckCircle2,Play,Pause,SkipForward,Save,Settings2,ListOrdered,CornerUpRight} from 'lucide-react';
import {REPLAY_SPEEDS,nextSessionCursor,savedJumpSettings,validClockTime} from './replayClock';
import {api} from './api';
import ReplaySetupFields,{emptyReplaySetup} from './ReplaySetupFields';
import {Modal,Button,Select,Field} from './components';
const cash=v=>new Intl.NumberFormat('en-US',{style:'currency',currency:'USD'}).format(v);
const minuteSteps=['1','5','15','60'].map(value=>({value,label:value==='60'?'1h step':`${value}m step`}));
const secondSteps=[
  ...['1','5','15','30'].map(value=>({value,label:`${value}s step`})),
  ...minuteSteps.map(({value,label})=>({value:String(Number(value)*60),label})),
];

export default function ReplayTrading({onOpenClose,qty,setQty,session,frame,projection,cursor,price,playing,setPlaying,speed,setSpeed,step,setStep,next,onContinue,onAction,onSave,onError,disabled,finished,canAdvance,rollover,contractEnd,saving,saveError,comparison,bars,onCursor,journal={}}){
 const replaySteps=session.one_second?secondSteps:minuteSteps;
 const tick = session.tick_size || 0.25;
 const decimals = String(tick).split('.')[1]?.length || 0;
 const [jumpSettings,setJumpSettings]=useState(()=>savedJumpSettings(localStorage.getItem('primus-replay-jumps'))),[jumpMenu,setJumpMenu]=useState(false),[jumpEditor,setJumpEditor]=useState(null);
 const jumpRef=useRef(null);
 useEffect(()=>{if(!jumpMenu)return;const close=e=>{if(e.type==='keydown'?e.key==='Escape':!jumpRef.current?.contains(e.target))setJumpMenu(false)};document.addEventListener('pointerdown',close);document.addEventListener('keydown',close);return()=>{document.removeEventListener('pointerdown',close);document.removeEventListener('keydown',close)}},[jumpMenu]);
 const names={asia:'Asia session',london:'London session',newyork:'New York session',dayopen:'Next day open'};
 async function jump(){
  setPlaying(false);setJumpMenu(false);setPending(true);
  try{
   const target=jumpSettings[jumpSettings.favorite];
   const originTime=bars[cursor].time+(session.one_second?1000:60000);
   let at=nextSessionCursor(bars,cursor,target,session.one_second?1000:60000);
   let currentSession=session;
   const maxHops=session.auto_resolution?4:1;
   for(let hop=0;hop<maxHops&&at==null&&currentSession.next_day;hop++){
    const reply=await onContinue(false,true);
    currentSession=reply.session;
    const next=reply.sample.markets[session.root].bars;
    at=nextSessionCursor(next,currentSession.auto_resolution?-1:cursor,target,currentSession.one_second?1000:60000,originTime);
   }
   if(at==null){onError('No later matching session time is available.');return}
   onCursor(at);
  }catch(error){if(error.detail?.code!=='contract_roll')onError(error.message)}finally{setPending(false)}
 }
 const [transferSuccess,setTransferSuccess]=useState(false);
 const [transfer,setTransfer]=useState(null),[transferSetup,setTransferSetup]=useState(emptyReplaySetup),[destination,setDestination]=useState('both'),[transferMessage,setTransferMessage]=useState('');
 const [transferRisk, setTransferRisk] = useState('');
 const hasEntryRisk = transfer?.original_stop != null &&
   (transfer.entry - transfer.original_stop) * (transfer.side === 'buy' ? 1 : -1) > 0;
 const [type,setType]=useState('market'),[ticket,setTicket]=useState(null),[orders,setOrders]=useState(false),[stop,setStop]=useState(''),[target,setTarget]=useState(''),[pending,setPending]=useState(false);
 const [journalOpen,setJournalOpen]=useState(false),[research,setResearch]=useState(()=>({...emptyReplaySetup,...journal})),[journalMessage,setJournalMessage]=useState('');
 function currentSetup(setup) {
   const definitions = catalog?.custom_trade_fields || [];
   return { ...setup, custom_fields: Object.fromEntries(definitions.map(({ id }) => [id, setup.custom_fields?.[id] || []])) };
 }
 async function saveJournal(){try{await api(`/backtesting/sessions/${session.id}/journal`,{method:'PUT',body:currentSetup(research)});setJournalMessage('Saved to this session. These details follow trades you send to Strategy Lab.')}catch(e){setJournalMessage(e.message)}}
 const [catalog,setCatalog]=useState(null),[catalogLoading,setCatalogLoading]=useState(false),[catalogError,setCatalogError]=useState('');
 useEffect(()=>{if(!journalOpen&&!transfer)return;let alive=true;setCatalogLoading(true);setCatalogError('');api('/metadata').then(v=>{if(alive)setCatalog(v)}).catch(e=>{if(alive)setCatalogError(e.message)}).finally(()=>{if(alive)setCatalogLoading(false)});return()=>{alive=false}},[journalOpen,transfer?.entry_cursor]);
 const tradeBusy=disabled||comparison||finished||Boolean(frame.position)||Boolean(frame.order);
 async function run(kind,order){setPlaying(false);setPending(true);try{await onAction(kind,order);setTicket(null)}catch(e){onError(e.message)}finally{setPending(false)}}
 function place(side){setPlaying(false);if(type!=='market'){setTicket({side,price:String(price)});return}run('order',{side,type,qty:Number(qty),stop:stop===''?null:Number(stop),target:target===''?null:Number(target)})}
 const closed=projection.trades.filter(item=>item.exit_cursor<=cursor+(session.bar_offset||0));
 const netPnl=(frame.equity??session.capital)-session.capital;
 const netPct=session.capital>0?(netPnl/session.capital)*100:0;
 const wins=closed.filter(t=>t.net>0).length;
 const losses=closed.filter(t=>t.net<0).length;
 const winRate=wins+losses>0?Math.round((wins/(wins+losses))*100):null;
 const showStrip=Boolean(frame.position||frame.order||(finished&&!session.next_day));
 const showRollover=rollover && (frame.position || frame.order || contractEnd);
 const closeDisabled=disabled||pending||Boolean(frame.position?.closing&&!contractEnd);
 const atBreakeven=Boolean(frame.position&&frame.position.stop!=null&&Math.abs(frame.position.stop-frame.position.entry)<1e-6);
 async function moveToBreakeven(){
  if(!frame.position||disabled||pending||frame.position.closing)return;
  await run('amend',{side:frame.position.side,type:'market',qty:frame.position.qty,stop:frame.position.entry});
 }
 async function takeHalfPartial(){
  if(!frame.position||frame.position.qty<2||disabled||pending||frame.position.closing||frame.position.partial_target)return;
  const half=Math.floor(frame.position.qty/2);
  if(half<1)return;
  await run('close',{close_qty:half,close_price:null});
 }
 async function sendTrade(event) {
  event.preventDefault();
  setPending(true);
  try {
   if (!transferSetup.strategy.trim()) throw Error('Choose a strategy before sending this trade.');
   await onSave();
   await api(`/backtesting/sessions/${session.id}/export`, {method: 'POST', body: {
    entry_cursor: transfer.entry_cursor, destination, strategy: transferSetup.strategy,
    setup: currentSetup(transferSetup), risk_amount: !hasEntryRisk && transferRisk ? Number(transferRisk) : null,
   }});
   setTransferSuccess(true);
   setTransferMessage(`Trade sent to ${destination === 'both' ? 'Strategy Lab and Journal' : destination === 'lab' ? 'Strategy Lab' : 'Journal'}. Sending it again won’t create a duplicate.`);
  } catch (e) {
   setTransferSuccess(false);
   setTransferMessage(e.message);
  } finally {setPending(false);}
 }
 return <>
 {journalOpen&&<Modal title="Backtesting journal" onClose={()=>setJournalOpen(false)}><div className="stack"><p>Record this session’s setup. Completed trades can be sent to your Strategy Lab from Trades.</p><ReplaySetupFields value={research} onChange={setResearch} catalog={catalog} loading={catalogLoading}/>{catalogError&&<p role="alert">{catalogError}</p>}{journalMessage&&<p role="status">{journalMessage}</p>}<Button variant="primary" disabled={catalogLoading||Boolean(catalogError)||!catalog} onClick={saveJournal}>Save journal</Button></div></Modal>}

 {showRollover&&<p className="bt-rollover-notice" role="status">
  The next trading day switches from {rollover.current_contract} to {rollover.next_contract}.{' '}
  {frame.position ? (contractEnd ? 'Choose Close to exit at the last price.' : 'Close your position before switching contracts.')
   : frame.order ? 'Cancel the pending order before continuing.' : 'Use Next candle to continue.'}
 </p>}
 {showStrip&&<div className="bt-position-strip" aria-live="polite"><div>{frame.position?<>
  <strong className={frame.position.side==='buy'?'bt-pos-long':'bt-pos-short'}>{frame.position.side==='buy'?'LONG':'SHORT'} {frame.position.qty} {session.instrument}</strong>
  <span>Entry <b>{frame.position.entry.toFixed(decimals)}</b></span>
  <span>Open P&amp;L <b className={frame.unrealized>=0?'bt-profit':'bt-loss'}>{frame.unrealized>=0?'+':''}{cash(frame.unrealized)}</b></span>
  {frame.position.partial_exits?.length>0&&<span>Partials <b>{cash(frame.position.partial_exits.reduce((sum,fill)=>sum+fill.net,0))}</b></span>}
  <button type="button" className="bt-pos-be" title="Move stop loss to breakeven" disabled={disabled||pending||frame.position.closing||atBreakeven||contractEnd} onClick={moveToBreakeven}>{atBreakeven?'At BE':'BE'}</button>
  {frame.position.qty>=2&&!frame.position.partial_target&&!contractEnd&&<button type="button" className="bt-pos-half" title={`Take 50% partial (${Math.floor(frame.position.qty/2)} ${session.instrument})`} disabled={closeDisabled} onClick={takeHalfPartial}>50%</button>}
  <button type="button" disabled={closeDisabled} onClick={()=>{setPlaying(false);onOpenClose()}}>{frame.position.closing&&!contractEnd?'Closing…':'Close'}</button>
 </>:frame.order?<>
  <strong>{frame.order.side.toUpperCase()} {frame.order.qty} {session.instrument} · {frame.order.type}</strong>
  <span>{frame.order.price??'Next open'}</span>
  <button type="button" disabled={disabled||pending} onClick={()=>run('cancel')}>Cancel order</button>
 </>:<span>End of dataset — open positions stay saved</span>}</div><div><span>Balance <b>{cash(frame.balance)}</b></span><span>Equity <b>{cash(frame.equity)}</b></span></div></div>}

 <div className="bt-replaybar">
  <div className="bt-order-controls"><button className="bt-buy" disabled={tradeBusy||pending} onClick={()=>place('buy')}>Buy</button><button className="bt-sell" disabled={tradeBusy||pending} onClick={()=>place('sell')}>Sell</button><div className="bt-qty"><button aria-label="Reduce contracts" disabled={qty<=1||disabled||pending} onClick={()=>setQty(q=>Math.max(1,Number(q)-1))}>−</button><input aria-label="Contracts" type="number" min="1" max="50" step="1" value={qty} onChange={e=>setQty(e.target.value)} disabled={disabled||pending}/><button aria-label="Increase contracts" disabled={qty>=50||disabled||pending} onClick={()=>setQty(q=>Math.min(50,Number(q)+1))}>+</button></div><span className="bt-contract-size">{session.instrument}</span><Select label="Order type" values={[{value:'market',label:'Market'},{value:'limit',label:'Limit'},{value:'stop',label:'Stop entry'}]} value={type} disabled={disabled||pending} onChange={e=>setType(e.target.value)}/><button className="bt-icon" aria-label="Stop loss and target" title="Default Stop Loss & Take Profit" onClick={()=>{setPlaying(false);setTicket({settings:true})}}><Settings2 size={15}/></button></div>
  <div className="bt-play-controls"><button aria-label={playing?'Pause replay':'Play replay'} title="Play / Pause (Space)" disabled={disabled||pending||!canAdvance} onClick={()=>setPlaying(!playing)}>{playing?<Pause size={16}/>:<Play size={16}/>}</button><button aria-label="Next candle" title="Advance by the selected replay step (→)" disabled={disabled||pending||playing||!canAdvance} onClick={next}><SkipForward size={16}/></button><Select label="Replay step" values={replaySteps} value={step} onChange={e=>setStep(e.target.value)}/><label className="bt-speed-slider" title="Playback steps per second"><input aria-label="Replay speed" type="range" min="0" max={REPLAY_SPEEDS.length-1} step="1" value={Math.max(0,REPLAY_SPEEDS.indexOf(Number(speed)))} onChange={e=>setSpeed(String(REPLAY_SPEEDS[Number(e.target.value)]))}/><output>{speed}×</output></label><div className="bt-jump" ref={jumpRef}><button aria-label="Jump to session" title="Jump to NY / London / Asia session" aria-expanded={jumpMenu} disabled={disabled||pending||!canAdvance} onClick={()=>{setPlaying(false);setJumpMenu(v=>!v)}}><CornerUpRight size={16}/></button>{jumpMenu&&<div className="bt-jump-menu"><button onClick={jump}>Next {names[jumpSettings.favorite]} · {jumpSettings[jumpSettings.favorite]}</button><button onClick={()=>{setJumpMenu(false);setJumpEditor({...jumpSettings})}}>Custom settings</button></div>}</div></div>
  <div className="bt-session-actions">
   <div className="bt-mini-stats" title={`Balance ${cash(frame.balance)} · Equity ${cash(frame.equity)}`}>
    <strong className={netPnl>0.01?'bt-profit':netPnl<-0.01?'bt-loss':''}>{netPnl>0?'+':''}{cash(netPnl)} <small>({netPct>=0?'+':''}{netPct.toFixed(1)}%)</small></strong>
    {closed.length>0&&<span className="bt-mini-wl">{wins}W {losses}L{winRate!=null?` · ${winRate}%`:''}</span>}
   </div>
   <button aria-label="Orders and trade history" onClick={()=>{setPlaying(false);setOrders(true)}}><ListOrdered size={15}/><span>Trades {closed.length}</span></button>
   <button aria-label="Save session" disabled={saving||pending||disabled} onClick={()=>{setPlaying(false);onSave().catch(e=>onError(e.message))}}><Save size={15}/><span>{saving?'Saving…':'Save'}</span></button>
  </div>
 </div>
 {jumpEditor&&<Modal title="Session jump settings" onClose={()=>setJumpEditor(null)}><p>Session times use New York time, including daylight saving. Choose the shortcut shown under the arrow.</p><div className="stack">{Object.entries(names).map(([key,name])=><div className="bt-jump-row" key={key}><label><input type="radio" name="jump-favorite" checked={jumpEditor.favorite===key} onChange={()=>setJumpEditor(v=>({...v,favorite:key}))}/>{name}</label><input aria-label={`${name} start`} type="time" value={jumpEditor[key]} onChange={e=>setJumpEditor(v=>({...v,[key]:e.target.value}))}/></div>)}</div><div className="settings-actions"><Button variant="primary" onClick={()=>{if(Object.keys(names).some(k=>!validClockTime(jumpEditor[k]))){onError('Choose a valid start time.');return}setJumpSettings(jumpEditor);localStorage.setItem('primus-replay-jumps',JSON.stringify(jumpEditor));setJumpEditor(null)}}>Save jump settings</Button><Button onClick={()=>setJumpEditor(null)}>Cancel</Button></div></Modal>}
 {transfer&&<Modal title="Send practice trade" onClose={()=>{setTransfer(null);setTransferRisk('')}}>
  <form className="stack" onSubmit={sendTrade}>
   <p>The Journal keeps a practice record. Practice P&amp;L is separate from account performance.</p>
   <ReplaySetupFields value={transferSetup} onChange={setTransferSetup} catalog={catalog} loading={catalogLoading}/>
   {catalogError&&<p role="alert">{catalogError}</p>}
   {!hasEntryRisk && <Field label="Original risk ($)" hint="Optional. Enter the amount planned for the trade. Leave it blank to keep this result out of R statistics.">
    <input type="number" min="0.01" max="1000000000" step="0.01" value={transferRisk} onChange={e=>setTransferRisk(e.target.value)}/>
   </Field>}
   <Select label="Send to" values={[{value:'both',label:'Strategy Lab and Journal'},{value:'lab',label:'Strategy Lab'},{value:'journal',label:'Journal'}]} value={destination} onChange={e=>setDestination(e.target.value)}/>
   {transferMessage&&<div className={transferSuccess?'bt-transfer-success':'notice error'} role={transferSuccess?'status':'alert'}>{transferSuccess&&<CheckCircle2 size={22}/>}<strong>{transferMessage}</strong></div>}
   <Button type="submit" disabled={catalogLoading||Boolean(catalogError)||!catalog||!transferSetup.strategy.trim()} busy={pending}>Send trade</Button>
  </form>
 </Modal>}
 {ticket&&<Modal title={ticket.settings?'Stops & target':`${ticket.side==='buy'?'Buy':'Sell'} ${type} · ${session.instrument}`} className="bt-order-modal" onClose={()=>!pending&&setTicket(null)}>
  <form className="stack" onSubmit={e=>{e.preventDefault();ticket.settings?setTicket(null):run('order',{side:ticket.side,type,qty:Number(qty),price:Number(ticket.price),stop:stop===''?null:Number(stop),target:target===''?null:Number(target)})}}>
   {!ticket.settings && <Field label="Order price"><input required autoFocus type="number" step={tick} min={tick} value={ticket.price} onChange={e=>setTicket(t=>({...t,price:e.target.value}))}/></Field>}
   <div className="form-grid two">
    <Field label="Stop loss price (optional)"><input type="number" min={tick} step={tick} value={stop} onChange={e=>setStop(e.target.value)} placeholder="No stop"/></Field>
    <Field label="Take profit price (optional)"><input type="number" min={tick} step={tick} value={target} onChange={e=>setTarget(e.target.value)} placeholder="No target"/></Field>
   </div>
   <small>Applies to your next entry. Market orders wait for the next {session.one_second?'one-second':'one-minute'} candle. Price increment {tick}.</small>
   {saveError&&<p role="alert">{saveError}</p>}
   <div className="settings-actions"><Button type="submit" variant="primary" busy={pending}>{ticket.settings?'Use these levels':`Place ${ticket.side} ${type}`}</Button><Button type="button" disabled={pending} onClick={()=>setTicket(null)}>Cancel</Button></div>
  </form>
 </Modal>}
 {orders&&<Modal title="Session trades" className="bt-trades-modal" onClose={()=>setOrders(false)}><p>{session.name} · {session.instrument} · {session.day}</p><div className="bt-trade-totals"><span>Balance <strong>{cash(frame.balance)}</strong></span><span>Equity <strong>{cash(frame.equity)}</strong></span><span>Closed trades <strong>{closed.length}</strong></span></div>{frame.position&&<div className="bt-trade-position"><strong>{frame.position.side==='buy'?'Long':'Short'} {frame.position.qty} {session.instrument}</strong><p>Entry {frame.position.entry} · Stop {frame.position.stop??'—'} · Target {frame.position.target??'—'}</p><Button disabled={closeDisabled} onClick={()=>{setOrders(false);setPlaying(false);onOpenClose()}}>{frame.position.closing&&!contractEnd?'Closing next candle…':'Close position'}</Button></div>}{frame.order&&<div className="bt-trade-position"><strong>Pending {frame.order.side} {frame.order.type}</strong><p>{frame.order.qty} {session.instrument} · {frame.order.price??'Next open'}</p><Button disabled={pending||disabled} onClick={()=>run('cancel')}>Cancel order</Button></div>}<div className="bt-trade-ledger">{closed.length===0?<p>No closed trades yet. Your results appear as replay reaches each exit.</p>:closed.slice().reverse().map((item,i)=><article key={`${item.entry_cursor}-${i}`}><div><strong>{item.side==='buy'?'Buy':'Sell'} {item.qty} {item.instrument}</strong><small>{new Date(item.entry_time).toISOString().slice(11,16)} → {new Date(item.exit_time).toISOString().slice(11,16)} UTC · {item.reason}{item.partial_exits?.length>0&&` · ${item.partial_exits.length} partial exits`}</small></div><div><span>{item.entry.toFixed(decimals)} → {item.exit.toFixed(decimals)}</span><small>{item.partial_exits?.length>0&&'Average exit · '}Fees {cash(item.fees)}</small></div><strong className={item.net>=0?'bt-profit':'bt-loss'}>{cash(item.net)}</strong><Button onClick={()=>{setTransfer(item);setTransferSetup({...research,checklist:[...(research.checklist||[])]});setTransferMessage('');setTransferSuccess(false)}}>Send to Lab / Journal</Button></article>)}</div><small>Simulation only · Stops win ambiguous candles · No real orders are sent.</small></Modal>}
 </>;
}
