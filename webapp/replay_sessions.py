"""Private replay sessions. Hosted history is explicitly enabled and read from R2."""
from copy import deepcopy
from contextvars import ContextVar
from .byte_cache import ByteCache,byte_cache
COMPACT_WIRE=ContextVar("compact_replay_wire",default=False)
from .replay_timing import timed
from datetime import date, datetime, timezone
from functools import lru_cache
from hashlib import sha256
import json
import re
from pathlib import Path
import threading
import asyncio
from fastapi.responses import JSONResponse
from typing import Literal
from uuid import UUID, uuid4
from fastapi import Depends, HTTPException
from pydantic import BaseModel, Field, ConfigDict
from services.replay_engine import project, INSTRUMENTS
from .schemas import CustomSelections
from . import custom_trade_fields, spot_replay

ROOT=Path(__file__).resolve().parents[1]/'data/private'
INDEX='primus_replay_sessions'
PREFIX='primus_replay:'
DATA_LOCK=threading.RLock()

# A continuous spot pair has no expiry to roll. Keep unknown instruments and all
# explicitly dated futures conservative; this does not enable new trading assets.
_SPOT_CURRENCIES=frozenset(('USD','EUR','GBP','JPY','CHF','CAD','AUD','NZD','CNH','CNY','HKD','SGD','NOK','SEK','DKK','ZAR','MXN','TRY','PLN'))
_SPOT_BASES=_SPOT_CURRENCIES|{'XAU','XAG','XPT','XPD','BTC','ETH'}
def contract_roll_required(symbol,previous,following):
    if previous==following:return False
    if any(re.fullmatch(r'[A-Z0-9]+[FGHJKMNQUVXZ][0-9]{1,4}',str(contract).upper()) for contract in (previous,following)):
        return True
    pair=re.sub(r'[/_-]','',str(symbol).upper())
    continuous=len(pair)==6 and pair[:3] in _SPOT_BASES and pair[3:] in _SPOT_CURRENCIES and pair[:3]!=pair[3:]
    return not continuous

class SessionInput(BaseModel):
    model_config=ConfigDict(extra='forbid',allow_inf_nan=False)
    name:str=Field(default='',max_length=80)
    day:date
    start_time:str=Field(default='13:30',pattern=r'^(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d)?$')
    one_second:bool=False
    auto_resolution:bool=False
    instrument:Literal['MNQ','NQ','MES','ES','EURUSD','GBPUSD','XAUUSD']='MNQ'
    pane_count:int|None=Field(default=None,ge=1,le=3,strict=True)
    comparison_charts:list[Literal['NQ','ES','QQQ','EURUSD','GBPUSD','XAUUSD']]=Field(default_factory=list,max_length=2)
    capital:float=Field(default=50000,gt=0,le=1000000000)
    commission:float=Field(default=0.5,ge=0,le=100)
    slippage:int=Field(default=0,ge=0,le=20,strict=True)

class BulkDeleteInput(BaseModel):
    model_config=ConfigDict(extra='forbid')
    ids:list[UUID]=Field(min_length=1,max_length=100)
    confirmation:str=Field(max_length=80)

DEFAULTS='primus_replay_chart_defaults'
DEFAULT_FIELDS={'config','studies','timeframe','clockZone','clockDisplayVersion','watermark','watermarkColor','minuteWatermarks','rollMarkers','shortcuts','secondShortcuts','sessionRanges','drawingTemplates','drawingDefaults','drawingFavorites','drawingToolFavorites','favoriteBarPosition'}
def chart_defaults(db):return db.get_setting(DEFAULTS,{})

class OrderInput(BaseModel):
    model_config=ConfigDict(extra='forbid',allow_inf_nan=False)
    side:Literal['buy','sell']
    type:Literal['market','limit','stop']='market'
    qty:int=Field(default=1,ge=1,le=50,strict=True)
    price:float|None=None
    stop:float|None=None
    target:float|None=None

from . import compound_edge

class ProgressInput(BaseModel):
    manual_interaction: bool = False
    model_config=ConfigDict(extra='forbid')
    version:int=Field(ge=0)
    cursor:int=Field(ge=0)

class ContinueInput(ProgressInput):
    days:int=Field(default=1,ge=1,le=10,strict=True)
    prefetch: bool = False

class PurgeInput(BaseModel):
    model_config=ConfigDict(extra='forbid')
    confirmation:str=Field(max_length=80)

class ActionInput(ProgressInput):
    kind:Literal['order','cancel','close','amend','cancel_partial','close_at_roll','close_at_data_end']
    event_id:UUID
    close_qty:int|None=Field(default=None,ge=1,le=50,strict=True)
    close_price:float|None=Field(default=None,gt=0,allow_inf_nan=False,strict=True)
    order:OrderInput|None=None

def _root(instrument):return 'NQ' if instrument in ('MNQ','NQ') else 'ES' if instrument in ('MES','ES') else instrument
def _key(sid):
    try:return PREFIX+str(UUID(sid))
    except (ValueError,TypeError):raise HTTPException(404,'Session not found.') from None

@byte_cache(32*1024*1024,entries=8)
def _read(path,stamp):
    content=Path(path).read_bytes()
    return json.loads(content),sha256(content).hexdigest()

def catalog():
    sample=ROOT/'backtesting-preview.json'
    config=ROOT/'replay-source.json'
    current=json.loads(sample.read_text()) if sample.is_file() else {}
    source=json.loads(config.read_text()) if config.is_file() else {}
    day=source.get('preview_day',current.get('day','2010-06-07'))
    indexed={}
    if (ROOT/'replay-index.db').is_file():
        from .replay_index import days
        available=days(ROOT/'replay-index.db')
        if available:indexed={'indexed_days':len(available),'first_day':available[0],'last_day':available[-1],'available_days':available}
    return {**{'first_day':source.get('first_day',day),'last_day':source.get('last_day',day),'sample_day':day,
            'instruments':[{'symbol':k,'name':v.name,'multiplier':v.multiplier,'tick_size':v.tick_size,'commission':v.commission_per_contract/2} for k,v in INSTRUMENTS.items() if k in ('NQ','MNQ','ES')]},**indexed}

def load_sample(day):
    # Only a validated ISO date can become a filename; never accept a path from the browser.
    day=date.fromisoformat(day).isoformat()
    with DATA_LOCK:
        sample=ROOT/'backtesting-preview.json'
        if sample.is_file() and _read(str(sample),sample.stat().st_mtime_ns)[0].get('day')==day:
            return _read(str(sample),sample.stat().st_mtime_ns)
        target=ROOT/'replay-days'/f'{day}.json'
        if not target.is_file():
            config=ROOT/'replay-source.json'
            if not config.is_file():raise ValueError('This date is not prepared locally yet. Choose the loaded sample day.')
            source=json.loads(config.read_text())
            if not source['first_day']<=day<=source['last_day']:raise ValueError('Choose a date inside the available history.')
            try:
                from tools.prepare_replay_sample import prepare
                prepare(Path(source['source']),day,target)
            except ImportError:raise ValueError('Install requirements-replay.txt on this Mac to prepare another date.') from None
            except ValueError as e:raise ValueError('No usable candles for this date. Try a trading weekday.') from e
        return _read(str(target),target.stat().st_mtime_ns)

def load_history(day):
    if (ROOT/'replay-index.db').is_file():
        from .replay_index import load
        target=ROOT/'replay-index-days'/f'{date.fromisoformat(day).isoformat()}.json'
        with DATA_LOCK:
            if not target.is_file():
                data=load(ROOT/'replay-index.db',day);target.parent.mkdir(parents=True,exist_ok=True);target.write_text(json.dumps(data,separators=(',',':')))
            return _read(str(target),target.stat().st_mtime_ns)
    base,digest=load_sample(day)
    config=ROOT/'replay-source.json'
    if base.get('source')!='Databento GLBX.MDP3' or not config.is_file():return base,digest
    target=ROOT/'replay-history'/f'{day}.json'
    with DATA_LOCK:
        if not target.is_file():
            from tools.prepare_replay_history import prepare
            prepare(Path(json.loads(config.read_text())['source']),day,target)
        return _read(str(target),target.stat().st_mtime_ns)

class LayoutInput(BaseModel):
    model_config=ConfigDict(extra='forbid')
    layout:dict
    keep_drawings: bool = False
    drawing_revision: str | None = Field(default=None, pattern=r'^[a-f0-9]{64}$')


def _drawing_revision(layout):
    return sha256(json.dumps(layout.get('drawings') or {}, sort_keys=True).encode()).hexdigest()

class DrawingTemplateName(BaseModel):
    model_config = ConfigDict(extra='forbid', str_strip_whitespace=True)
    name: str = Field(min_length=1, max_length=80)


class DrawingTemplateInput(DrawingTemplateName):
    type: Literal['trendline', 'hline', 'hray', 'box', 'fibretracement', 'text', 'position']
    style: dict[str, str | float | bool] = Field(default_factory=dict)
    text: dict[str, str | bool] = Field(default_factory=dict)


class TicketPreviewInput(ProgressInput):
    price:float=Field(gt=0,allow_inf_nan=False)

from .schemas import CustomSelections
from . import custom_trade_fields


class JournalInput(BaseModel):
    custom_fields: CustomSelections | None = None
    strategy:str=Field(default='',max_length=120)
    level:str=Field(default='',max_length=120)
    timeframe:str=Field(default='',max_length=120)
    entry_timeframe:str=Field(default='',max_length=120)
    condition:str=Field(default='',max_length=120)
    news:str=Field(default='',max_length=120)
    checklist:list[str]=Field(default_factory=list,max_length=30)
    notes:str=Field(default='',max_length=10000)

class ExportInput(BaseModel):
    destination:Literal['lab','journal','both']='both'
    strategy:str=Field(min_length=1,max_length=120)
    entry_cursor:int=Field(ge=0)
    setup:JournalInput|None=None
    risk_amount: float | None = Field(default=None, gt=0, le=1_000_000_000, allow_inf_nan=False)

@timed("projection + SL/TP hit checks")
def projection(record,data,*,capture=False,through=None):
    bars=data['markets'][record['root']]['bars']
    if through is not None:
        bars=bars[:through+1]
    return project(bars,record['spec'],record['commands'],compact=True,
                   checkpoint=record.get('checkpoint'),offset=record.get('bar_offset',0),capture=capture)
def snapshot(record,plan):return plan['frames'][record['cursor']-record['spec']['start_cursor']]
def summary(record,plan):
    return {k:record[k] for k in ('id','name','day','instrument','root','capital','cursor','version','created','updated')} | {
        'equity':snapshot(record,plan)['equity'],'closed':sum(t['exit_cursor']<=record.get('bar_offset',0)+record['cursor'] for t in plan['trades']),
        'clock':record['clock'],'finished':record['cursor']==record['last_cursor']}

def mount(app,config,workspace):
    @app.get('/api/backtesting/economic-calendar')
    def economic_calendar(day:date, scope:Literal['day','month']='month', member=Depends(workspace)):
        from .economic_calendar import monthly_schedule
        result = monthly_schedule(day)
        if scope == 'day':
            return {**result, 'events': [event for event in result['events']
                                         if event['scheduled_at'][:10] == day.isoformat()]}
        return result

    replay_gate=asyncio.Semaphore(4)

    async def replay_slot(member=Depends(workspace)):
        try:
            await asyncio.wait_for(replay_gate.acquire(), timeout=15)
        except asyncio.TimeoutError:
            raise HTTPException(503, 'Replay is busy. Please retry shortly.', headers={'Retry-After': '1'}) from None
        try:
            yield member
        finally:
            replay_gate.release()

    @app.middleware('http')
    async def replay_wire(request,call_next):
        token=COMPACT_WIRE.set(request.headers.get('X-Primus-Replay-Wire')=='columns-v1')
        try:return await call_next(request)
        finally:COMPACT_WIRE.reset(token)
    def database(member): return app.state.workspaces.database(member["key"])
    def local_only():
        if not config.local and not getattr(config,'replay_enabled',False):raise HTTPException(404)
    @byte_cache(64*1024*1024,entries=8)
    def hosted_bundle(digest):
        # Immutable prices can be shared; private session/position data is never cached here.
        from .replay_history_storage import HistoryStorage
        connection=app.state.image_storage
        return HistoryStorage(ROOT,connection.client,config.r2_bucket).read(digest)
    @lru_cache(maxsize=1)
    def archive():
        path=Path(getattr(config,'replay_archive_manifest',''))
        if config.local or not path.is_file():return None
        from .replay_archive import Archive
        return Archive(json.loads(path.read_text()),app.state.image_storage.client,config.r2_bucket)
    def available_manifest():
        return archive().manifest if archive() else json.loads(Path(config.replay_manifest).read_text())
    def spot_path():
        return ROOT / spot_replay.FILENAME if config.local else getattr(app.state, 'spot_archive', None)

    def qqq_path():
        path = ROOT / 'qqq-replay.db' if config.local else getattr(app.state, 'qqq_archive', None)
        return path if path and path.is_file() else None

    def pane_layouts(db, record):
        key = _key(record['id'])
        defaults = chart_defaults(db)
        comparisons = record.get('comparison_charts', [])
        initial_count = record.get('initial_pane_count')
        primary = defaults
        secondary_defaults = defaults
        if initial_count is not None:
            # Chart count and starting interval belong to this session.
            # Stored pane layouts take precedence when resuming.
            primary = {**defaults, 'symbol':record['root'], 'timeframe':'1', 'timeframePreference':'1',
                       'chartGroup':{'paneCount':initial_count}}
            secondary_defaults = {**defaults, 'timeframe':'1', 'timeframePreference':'1'}
        elif record.get('one_second') or record.get('auto_resolution'):
            primary = {**defaults, 'timeframe':'1', 'timeframePreference':'1'}
        layouts = {
            'layout': db.get_setting(key + ':layout', primary),
            'layout_secondary': db.get_setting(key + ':layout:secondary', {
                **secondary_defaults, **({'symbol': comparisons[0]} if comparisons else {}),
            }),
            'layout_tertiary': db.get_setting(key + ':layout:tertiary', {
                **secondary_defaults, **({'symbol': comparisons[1]} if len(comparisons) == 2 else {}),
            }),
        }
        layouts['drawing_revisions'] = {pane: _drawing_revision(layouts[field]) for pane, field in (
            ('primary', 'layout'), ('secondary', 'layout_secondary'), ('tertiary', 'layout_tertiary'),
        )}
        return layouts

    def history(day, root=None, one_second=False):
        if one_second:
            from .nq_seconds import read_history
            return read_history(day, config, app.state.image_storage)
        if root in spot_replay.SYMBOLS:
            if spot_path() is None:
                raise ValueError('Dukascopy history has not been published on this server.')
            return spot_replay.history(spot_path(), root, day)
        if config.local:return load_history(day)
        if archive():return archive().execution_history(day) if COMPACT_WIRE.get() else archive().history(day)
        manifest=json.loads(Path(config.replay_manifest).read_text())
        digest=manifest['days'].get(day)
        if not digest:raise HTTPException(422,'This date is not available on the server.')
        return hosted_bundle(digest),digest
    def drill_days():
        if not config.local:return sorted(available_manifest()['days'])
        index=ROOT/'replay-index.db'
        if index.is_file():
            from .replay_index import days
            return days(index)
        available=[]
        sample=ROOT/'backtesting-preview.json'
        if sample.is_file():available.append(json.loads(sample.read_text())['day'])
        available.extend(p.stem for p in (ROOT/'replay-days').glob('*.json'))
        return sorted(set(available))
    def drill_day(day,root):
        index=ROOT/'replay-index.db'
        if config.local and index.is_file():
            from .replay_index import index_connection
            with index_connection(index) as con:
                contract=con.execute('SELECT symbol FROM active_contracts WHERE day=? AND root=?',(day,root)).fetchone()
                if not contract:return None
                rows=con.execute('SELECT time,open,high,low,close,volume FROM bars WHERE day=? AND symbol=? ORDER BY time LIMIT 2001',(day,contract[0])).fetchall()
                if len(rows)>2000:raise ValueError('Daily history exceeds the drill limit.')
                return {'contract':contract[0],'bars':[dict(zip(('time','open','high','low','close','volume'),r)) for r in rows]}
        data=(archive().execution_history(day)[0] if archive() else history(day)[0])
        return data['markets'].get(root)
    @app.get("/api/learn/replay-drill")
    def replay_drill(member=Depends(workspace)):
        local_only()
        days = drill_days()
        if not days:
            raise HTTPException(404, "No replay data is available.")
        # Choose a completed date so the drill has candles to step through.
        day = days[-2] if len(days) > 1 else days[-1]
        market = drill_day(day, "NQ")
        if not market or len(market["bars"]) < 24:
            raise HTTPException(404, "No NQ drill is available for this date.")
        return {"day": day, "contract": market["contract"], "bars": market["bars"][:120]}

    @byte_cache(8*1024*1024,entries=32)
    def indexed_auto_day(day,stamp):
        # Only execution candles are needed here. Historical chart context
        # is paged separately, without a year-long index scan per gap date.
        market=drill_day(day,'NQ')
        if not market or not market['bars']:
            raise ValueError('No NQ minute candles on this date.')
        data={'history_version':2,'markets':{'NQ':market}}
        return data,sha256(json.dumps(data,separators=(',',':')).encode()).hexdigest()

    second_price_locks={}
    second_price_guard=threading.Lock()

    def auto_day(day,seconds):
        index=ROOT/'replay-index.db'
        if not seconds and config.local and index.is_file():
            return indexed_auto_day(day,index.stat().st_mtime_ns)
        if not seconds and not config.local and archive():
            return archive().execution_history(day)
        if seconds:
            from .nq_seconds import ARCHIVE, hosted_index
            path=ARCHIVE/f'{day}.json.gz'
            if config.local and not path.is_file():
                raise ValueError('No NQ one-second data is available on this date.')
            identity=('auto',day,path.stat().st_mtime_ns if config.local else hosted_index().get(day))
            cached=second_price_cache.get(identity)
            if cached is not None:return cached
            with second_price_guard:
                entry=second_price_locks.get(identity)
                if entry is None:
                    entry=[threading.Lock(),0]
                    second_price_locks[identity]=entry
                entry[1]+=1
                lock=entry[0]
            try:
                with lock:
                    cached=second_price_cache.get(identity)
                    if cached is not None:return cached
                    source=history(day,'NQ',True)
                    second_price_cache.put(identity,source)
                    return source
            finally:
                with second_price_guard:
                    entry[1]-=1
                    if entry[1]==0 and second_price_locks.get(identity) is entry:
                        del second_price_locks[identity]
        return history(day,'NQ')

    @byte_cache(12*1024*1024,entries=128)
    def supplemental_minutes(day,signature):
        from .nq_seconds import read_minute_bars
        bars,digest=read_minute_bars(day,config,app.state.image_storage)
        if not config.local and digest!=signature:
            raise ValueError('One-second chart history changed.')
        return bars

    def get_record(db,sid):
        value=db.get_setting(_key(sid))
        if not value or value.get('deleted'):raise HTTPException(404,'Session not found.')
        # Keep old finalised exits at their original cursor when extending history.
        if 'close_at_end' not in value['spec']:
            if value['cursor']==value['last_cursor']:
                value['spec']['legacy_end_cursors']=[value['last_cursor']]
            value['spec']['close_at_end']=False
        return value
    price_cache=ByteCache(12*1024*1024,entries=2)
    second_price_cache=ByteCache(40*1024*1024,entries=1)
    @lru_cache(maxsize=8192)
    def file_signature(path,stamp):
        return sha256(path.read_bytes()).hexdigest()

    @lru_cache(maxsize=8192)
    def indexed_auto_digest(day,stamp):
        return indexed_auto_day(day,stamp)[1]

    @lru_cache(maxsize=8192)
    def hosted_minute_digest(day):
        return archive().execution_digest(day) if day in available_manifest()['days'] else None

    def verify_completed(record):
        # Verify the immutable sources behind a checkpoint without loading a
        # growing sequence of past execution windows into memory.
        from . import nq_seconds
        for segment in record.get('completed_days',()):
            day=segment['day']
            if config.local and not segment['one_second']:
                index=ROOT/'replay-index.db'
                signature=indexed_auto_digest(day,index.stat().st_mtime_ns) if index.is_file() else auto_day(day,False)[1]
            elif config.local:
                path=nq_seconds.ARCHIVE/f'{day}.json.gz'
                signature=file_signature(path,path.stat().st_mtime_ns) if path.is_file() else None
            elif segment['one_second']:
                signature=nq_seconds.hosted_index().get(day)
            elif archive():
                signature=hosted_minute_digest(day)
            else:
                signature=available_manifest()['days'].get(day)
            if signature!=segment['digest']:
                raise HTTPException(409,'A completed replay date changed. Restore the original archive.')

    @timed("read + parse history")
    def checked_data(record):
        verify_completed(record)
        index=ROOT/'replay-index.db'
        cacheable=not config.local or (index.is_file() and index.stat().st_size>1024)
        stamp=index.stat().st_mtime_ns if index.is_file() else 0
        identity=(record.get('auto_resolution',False),record['day'],record['data_digest'],record.get('extended'),tuple((p['day'],p['digest']) for p in record.get('continuation_days',[])),stamp,COMPACT_WIRE.get())
        if record['root'] in spot_replay.SYMBOLS:
            index=spot_path()
            identity=(*identity,record['root'],index.stat().st_mtime_ns if index and index.is_file() else 0)
        if record.get('one_second'):
            identity=(*identity,True)
            cache=second_price_cache
            cacheable=not config.local
            if record.get('auto_resolution'):
                # auto_day shares the same immutable window with creation and
                # continuation. Avoid a second copy and a second storage read.
                cacheable=False
        else:
            cache=price_cache
        cached=cache.get(identity) if cacheable else None
        if cached is not None:return cached
        try:
            old=ROOT/'replay-history'/f"{record['day']}.json"
            if record.get('auto_resolution'):
                data,digest=auto_day(record['day'],record['one_second'])
            elif record.get('one_second'):
                data,digest=history(record['day'],'NQ',True)
            elif record['root'] in spot_replay.SYMBOLS:
                data,digest=history(record['day'],record['root'])
            elif config.local and record.get('extended') and old.is_file() and sha256(old.read_bytes()).hexdigest()==record['data_digest']:
                data,digest=_read(str(old),old.stat().st_mtime_ns)
            else:
                data,digest=(history if record.get('extended') else load_sample)(record['day'])
        except (ValueError,OSError):raise HTTPException(422,'The saved candle file is unavailable. Restore the local data before reopening this session.') from None
        if digest!=record['data_digest'] and not config.local and not record.get('one_second'):
            legacy=json.loads(Path(config.replay_manifest).read_text())['days'].get(record['day'])
            if legacy==record['data_digest']:data,digest=hosted_bundle(legacy),legacy
        if digest!=record['data_digest']:raise HTTPException(409,'The candle file changed. Start a new session to use the new data.')
        if COMPACT_WIRE.get():data={**data,'markets':{root:{'contract':market['contract'],'bars':market['bars']} for root,market in data['markets'].items()}}
        if record.get('continuation_days'):
            data={**data,'markets':{root:{**market,'bars':list(market['bars'])} for root,market in data['markets'].items()}}
            for segment in record['continuation_days']:
                extra,signature=history(segment['day'], record['root'])
                if signature!=segment['digest']:raise HTTPException(409,'Saved continuation candles changed. Restore the original data.')
                for root,market in data['markets'].items():
                    market['bars'].extend(extra['markets'][root]['bars'])
        if cacheable:cache.put(identity,data)
        return data

    @lru_cache(maxsize=2)
    def indexed_dates(path,stamp):
        from .replay_index import days
        return days(Path(path))

    @lru_cache(maxsize=2)
    def indexed_date_set(path,stamp):
        return frozenset(indexed_dates(path,stamp))

    def second_dates():
        from .nq_seconds import available_dates, hosted_index
        return frozenset(available_dates()) if config.local else hosted_index()

    def minute_dates():
        if not config.local:return available_manifest()['days']
        index=ROOT/'replay-index.db'
        return indexed_date_set(str(index),index.stat().st_mtime_ns) if index.is_file() else frozenset(drill_days())

    def next_day(record):
        if record.get('auto_resolution'):
            last=date.fromisoformat(record['day'])
            seconds=second_dates()
            minutes=minute_dates()
            for distance in range(1,8):
                day=date.fromordinal(last.toordinal()+distance).isoformat()
                if day in seconds or day in minutes:return day
            return None
        if record.get('one_second'):return None
        if record['spec'].get('close_at_end',True):return None
        last=record.get('continuation_days',[{'day':record['day']}])[-1]['day']
        index=ROOT/'replay-index.db'
        if record['root'] in spot_replay.SYMBOLS:
            available=spot_replay.coverage(spot_path(), record['root'])
        elif config.local:
            available=indexed_dates(str(index),index.stat().st_mtime_ns) if index.is_file() else []
        else:available=sorted(available_manifest()['days'])
        following=next((day for day in available if day>last),None)
        # Never bridge years between isolated hosted samples as an overnight gap.
        return following if following and (date.fromisoformat(following)-date.fromisoformat(last)).days<=7 else None

    def last_contract(record, data):
        root = record['root']
        segments = record.get('continuation_days')
        last_data = history(segments[-1]['day'], root)[0] if segments else data
        return last_data['markets'][root]['contract']
    def validate_response_size(plan):
        if not COMPACT_WIRE.get() and len(plan['frames'])>20000:
            raise HTTPException(409,'Refresh this page to load the memory-efficient replay version. Your saved session is unchanged.')

    @timed("save session including history read")
    def save(db,record,plan,data=None):
        if data is None:data=checked_data(record)
        record['clock']=data['markets'][record['root']]['bars'][record['cursor']]['time']+(1000 if record.get('one_second') else 60000)
        record['updated']=datetime.now(timezone.utc).isoformat()
        record['summary']=summary(record,plan)
        if record.get('auto_resolution') and record['summary']['finished'] and next_day(record):
            record['summary']['finished']=False
        db.set_setting(PREFIX+record['id'],record)
    @byte_cache(16*1024*1024,entries=4)
    def chart_context(day,stamp):
        from .replay_index import four_hour_history
        return four_hour_history(ROOT/'replay-index.db',day)
    def result(record,plan,data=None,include_projection=True):
        if include_projection:validate_response_size(plan)
        index=ROOT/'replay-index.db'
        if data and not record.get('auto_resolution') and not record.get('one_second') and not COMPACT_WIRE.get() and config.local and index.is_file():
            context=chart_context(record['day'],index.stat().st_mtime_ns)
            data={**data,'chart_context_version':2,'markets':{root:{**market,**({'four_hour_history_ny':context[root]} if root in context else {})} for root,market in data['markets'].items()}}
        if data and not record.get('auto_resolution') and not record.get('one_second') and not COMPACT_WIRE.get() and not config.local and archive():
            context=archive().history(record['day'])[0]
            data={**data,'chart_context_version':2 if context.get('ny_four_hour') else 1,'markets':{root:{**market,**({'four_hour_history_ny':context['markets'][root]['four_hour_history_ny']} if context.get('ny_four_hour') else {'four_hour_history':context['markets'][root]['four_hour_history']})} for root,market in data['markets'].items()}}
        if data and not record.get('auto_resolution') and not record.get('one_second') and qqq_path() and record['root'] in ('NQ', 'ES'):
            with spot_replay.connect(qqq_path()) as connection:
                timeline = data['markets'][record['root']]['bars']
                rows = connection.execute(
                    'SELECT time,open,high,low,close,volume FROM spot_bars '
                    'WHERE symbol=? AND time BETWEEN ? AND ? ORDER BY time',
                    ('QQQ', timeline[0]['time'], timeline[-1]['time']),
                )
                bars = [dict(zip(spot_replay.FIELDS, row)) for row in rows]
            data = {**data, 'markets': {**data['markets'], 'QQQ': {'contract': 'QQQ', 'bars': bars}}}
        if data and record.get('auto_resolution'):
            market=data['markets']['NQ']
            data={'markets':{'NQ':{'contract':market['contract'],'bars':market['bars']}}}
        safe={k:v for k,v in record.items() if k not in ('data_digest','commands','summary','checkpoint','completed_days')}
        safe['next_day']=next_day(record)
        if record['root'] in spot_replay.SYMBOLS:safe['price_source']='Dukascopy bid'
        safe['tick_size']=INSTRUMENTS[record['instrument']].tick_size
        safe['multiplier']=INSTRUMENTS[record['instrument']].multiplier
        wire_plan={**plan,'frames':plan['frames'].wire() if COMPACT_WIRE.get() else list(plan['frames'])} if include_projection else None
        rolls={}
        if data:
            from .replay_rolls import session_rolls
            rolls=session_rolls(data,index,config.local)
        return {'session':safe,'projection':wire_plan,**({'sample':data,'contract_rolls':rolls} if data else {})}
    def valid_cursor(record,cursor):
        if cursor<record['cursor'] or cursor>record['last_cursor']:raise HTTPException(409,'Replay only moves forward. Create a new session to restart a date.')
    @app.get('/api/backtesting/sessions')
    def sessions(member=Depends(replay_slot)):
        local_only()
        with app.state.workspaces.workspace_lock(member['key']):
            db=database(member)
            # Extract only the compact summary from each row in a single query so we avoid
            # both N+1 DB round-trips and holding all full command logs in RAM at once.
            ordered_ids = list(reversed(db.get_setting(INDEX, [])))
            summaries = {}
            for key, row in db.iter_settings_for_keys(_key(sid) for sid in ordered_ids):
                if isinstance(row, dict) and 'summary' in row:
                    summaries[key] = (bool(row.get('deleted')), row['summary'])
            active=[];deleted=[]
            for sid in ordered_ids:
                item = summaries.get(_key(sid))
                if item is not None:
                    is_deleted, summary = item
                    (deleted if is_deleted else active).append(summary)
            available=catalog()
            from .nq_seconds import available_dates, hosted_index, replay_available
            available['nq_one_second_days'] = (
                available_dates() if config.local else tuple(hosted_index())
            ) if replay_available(config, member) else ()
            if spot_path() is not None:
                for symbol in spot_replay.SYMBOLS:
                    imported=spot_replay.coverage(spot_path(),symbol)
                    if imported:
                        available['instruments'].append({
                            'symbol':symbol, 'name':INSTRUMENTS[symbol].name, 'commission':0,
                            'first_day':imported[0], 'last_day':imported[-1], 'provider':'Dukascopy bid',
                            'available_days':imported,
                            'default_start':spot_replay.start_time(spot_path(),symbol,imported[-1]),
                        })
            if config.local:
                if 'available_days' not in available:
                    available['available_days'] = drill_days()
            else:
                days=sorted(available_manifest()['days'])
                available['available_days'] = days
                if days:available.update(first_day=days[0],last_day=days[-1],sample_day=next((d for d in reversed(days) if date.fromisoformat(d).weekday()<5),days[-1]),**({'indexed_days':len(days)} if archive() else {}))
            qqq_days = spot_replay.coverage(qqq_path(), 'QQQ') if qqq_path() else []
            if qqq_days:
                available['qqq_days'] = qqq_days
            return {'sessions':active, 'deleted':deleted, 'history':available}
    @app.post('/api/backtesting/sessions')
    def create(payload:SessionInput,member=Depends(replay_slot)):
        local_only()
        try:
            root=_root(payload.instrument)
            if payload.pane_count is not None and len(payload.comparison_charts)>=payload.pane_count:
                raise ValueError('Choose a chart layout with enough panes for the comparison markets.')
            if payload.auto_resolution:
                from .nq_seconds import replay_available
                if root!='NQ' or payload.comparison_charts or not replay_available(config,member):
                    raise ValueError('Automatic resolution requires NQ or MNQ with seconds access. Use the same market in each pane.')
                day=payload.day.isoformat()
                payload.one_second=day in second_dates()
                if not payload.one_second and day not in minute_dates():
                    raise ValueError('No replay data for this date.')
            if payload.one_second:
                from .nq_seconds import replay_available
                if root != 'NQ' or payload.comparison_charts:
                    raise ValueError('Use the same NQ or MNQ market in every pane for one-second replay.')
                if not replay_available(config, member):
                    raise HTTPException(404, 'NQ one-second replay is unavailable.')
            elif len(payload.start_time) != 5:
                raise ValueError('Use hours and minutes for one-minute replay.')
            if payload.auto_resolution:
                data,digest=auto_day(day,payload.one_second)
            else:
                data,digest=history(payload.day.isoformat(),root,payload.one_second)
            bars=data['markets'][root]['bars']
            if any(symbol not in data['markets'] and not (
                symbol == 'QQQ' and root in ('NQ', 'ES') and qqq_path()
                and payload.day.isoformat() in spot_replay.coverage(qqq_path(), 'QQQ')
            ) for symbol in payload.comparison_charts):
                raise ValueError('A comparison market has no data on this session date.')
            stamp=int(datetime.fromisoformat(f'{payload.day}T{payload.start_time}+00:00').timestamp()*1000)
            bar_ms=1000 if payload.one_second else 60000
            eligible=[i for i,b in enumerate(bars) if b['time']+bar_ms<=stamp]
            if not eligible and payload.auto_resolution and bars:eligible=[0]
            if not eligible:raise ValueError('Choose a start time after the first available candle closes, or another date.')
            cursor=eligible[-1]
            if cursor>=len(bars)-1:raise ValueError('Choose an earlier start time; no candles remain to replay.')
            with app.state.workspaces.workspace_lock(member['key']):
                db=database(member);ids=db.get_setting(INDEX,[])
                if len(ids)>=100:raise ValueError('This Beta supports up to 100 saved sessions.')
                now=datetime.now(timezone.utc).isoformat()
                label = payload.instrument if payload.auto_resolution else (f'{payload.instrument} · 1 sec' if payload.one_second else root)
                record={'id':str(uuid4()),'name':payload.name.strip() or f'{label} · {payload.day}', 'day':payload.day.isoformat(),
                        'comparison_charts':payload.comparison_charts,'extended':bool(data.get('history_version')),'instrument':payload.instrument,'root':root,'capital':round(payload.capital,2),'spec':{'capital':round(payload.capital,2),
                        'instrument':payload.instrument,'commission':payload.commission,'slippage':payload.slippage,'start_cursor':cursor,'close_at_end':False},
                        'one_second':payload.one_second,'cursor':cursor,'last_cursor':len(bars)-1,'version':0,'commands':[],'data_digest':digest,'clock':stamp,'created':now,'updated':now}
                if payload.pane_count is not None:
                    record['initial_pane_count']=payload.pane_count
                if payload.auto_resolution:
                    record.update(auto_resolution=True,bar_offset=0,completed_days=[])
                plan=projection(record,data);validate_response_size(plan);save(db,record,plan,data)
                db.set_setting(INDEX,ids+[record['id']]);app.state.workspaces.bump(member['key'])
                layouts=pane_layouts(db,record)
                return {**result(record,plan,data),**layouts}
        except ValueError as e:raise HTTPException(422,str(e)) from None
    def remove_records(db,ids):
        from sqlalchemy import select
        from core.db import settings_t
        keys=[_key(sid) for sid in ids]
        with db.engine.begin() as connection:
            records={key:json.loads(value) for key,value in connection.execute(select(settings_t.c.key,settings_t.c.value).where(settings_t.c.key.in_(keys)).with_for_update())}
            if len(records)!=len(keys):raise HTTPException(404,'Session not found. Refresh your sessions before deleting.')
            raw=connection.execute(select(settings_t.c.value).where(settings_t.c.key==INDEX).with_for_update()).scalar()
            saved_ids=json.loads(raw) if raw else []
            names=[key+suffix for key in keys for suffix in ('',':layout',':layout:secondary',':layout:tertiary',':journal')]
            connection.execute(settings_t.delete().where(settings_t.c.key.in_(names)))
            connection.execute(settings_t.update().where(settings_t.c.key==INDEX).values(value=json.dumps([sid for sid in saved_ids if sid not in ids])))
    @app.post('/api/backtesting/sessions/delete')
    def bulk_delete(payload:BulkDeleteInput,member=Depends(replay_slot)):
        local_only();ids=[str(sid) for sid in payload.ids]
        if len(set(ids))!=len(ids) or payload.confirmation!=f'DELETE {len(ids)}':raise HTTPException(422,'Type DELETE followed by the exact number of sessions.')
        with app.state.workspaces.workspace_lock(member['key']):
            remove_records(database(member),ids);app.state.workspaces.bump(member['key'])
        return {'permanently_deleted':len(ids)}
    @app.delete('/api/backtesting/sessions/{sid}')
    def delete_session(sid:str,payload:PurgeInput,member=Depends(replay_slot)):
        return purge_session(sid,payload,member)
    @app.delete('/api/backtesting/sessions/{sid}/permanent')
    def purge_session(sid:str,payload:PurgeInput,member=Depends(replay_slot)):
        local_only()
        with app.state.workspaces.workspace_lock(member['key']):
            db=database(member);record=db.get_setting(_key(sid))
            if not record:raise HTTPException(404,'Session not found.')
            if payload.confirmation!=record['name']:raise HTTPException(422,'Type the session name exactly to confirm permanent deletion.')
            remove_records(db,[record['id']]);app.state.workspaces.bump(member['key'])
        return {'permanently_deleted':True}
    @app.get('/api/backtesting/chart-defaults')
    def get_chart_defaults(member=Depends(workspace)):
        local_only();return chart_defaults(database(member))
    @app.put('/api/backtesting/chart-defaults')
    def set_chart_defaults(payload:LayoutInput,member=Depends(workspace)):
        local_only()
        if len(json.dumps(payload.layout))>250000 or set(payload.layout)-DEFAULT_FIELDS:raise HTTPException(422,'Choose chart preferences only, within the layout size limit.')
        with app.state.workspaces.workspace_lock(member['key']):
            database(member).set_setting(DEFAULTS,payload.layout);app.state.workspaces.bump(member['key'])
        return {'saved':True}
    template_key = 'primus_replay_drawing_templates'

    @app.get('/api/backtesting/drawing-templates')
    def drawing_templates(member=Depends(workspace)):
        local_only()
        return database(member).get_setting(template_key, [])

    def write_template(member, template_id=None, name=None, appearance=None):
        local_only()
        with app.state.workspaces.workspace_lock(member['key']):
            db = database(member)
            templates = db.get_setting(template_key, [])
            current = next((item for item in templates if item['id'] == template_id), None)
            if template_id and current is None:
                raise HTTPException(404, 'Drawing template not found.')
            if name and any(item['name'].casefold() == name.casefold() and item is not current for item in templates):
                raise HTTPException(409, 'That template name is already in use.')
            if appearance is not None:
                if len(templates) >= 100:
                    raise HTTPException(422, 'Remove a template before adding another.')
                templates.append({'id': str(uuid4()), 'name': name, **appearance})
            elif name is not None:
                current['name'] = name
            else:
                templates.remove(current)
            db.set_setting(template_key, templates)
        return templates

    @app.post('/api/backtesting/drawing-templates')
    def create_drawing_template(payload: DrawingTemplateInput, member=Depends(workspace)):
        appearance = payload.model_dump(exclude={'name'})
        if len(json.dumps(appearance)) > 5000:
            raise HTTPException(422, 'This template exceeds the size limit.')
        return write_template(member, name=payload.name, appearance=appearance)

    @app.patch('/api/backtesting/drawing-templates/{template_id}')
    def rename_drawing_template(template_id: UUID, payload: DrawingTemplateName, member=Depends(workspace)):
        return write_template(member, template_id=str(template_id), name=payload.name)

    @app.delete('/api/backtesting/drawing-templates/{template_id}')
    def delete_drawing_template(template_id: UUID, member=Depends(workspace)):
        return write_template(member, template_id=str(template_id))

    @app.get('/api/backtesting/sessions/{sid}/layouts')
    def session_layouts(sid:str,member=Depends(replay_slot)):
        local_only();db=database(member);record=get_record(db,sid)
        return pane_layouts(db, record)
    @app.get('/api/backtesting/sessions/{sid}')
    def open_session(sid:str,member=Depends(replay_slot)):
        local_only()
        try:
            with app.state.workspaces.workspace_lock(member['key']):
                record=get_record(database(member),sid);data=checked_data(record)
                return {**result(record,projection(record,data),data),**pane_layouts(database(member), record),'journal':database(member).get_setting(_key(sid)+':journal',{})}
        except ValueError as e:raise HTTPException(422,str(e)) from None
    @app.put('/api/backtesting/sessions/{sid}/progress')
    def progress(sid:str,payload:ProgressInput,member=Depends(replay_slot)):
        local_only()
        with app.state.workspaces.workspace_lock(member['key']):
            db=database(member);record=get_record(db,sid)
            if payload.version!=record['version']:raise HTTPException(409,'This session changed in another tab. Reopen it before continuing.')
            valid_cursor(record,payload.cursor);advanced=payload.cursor>record['cursor'];record['cursor']=payload.cursor;record['version']+=1
            data=checked_data(record);plan=projection(record,data,through=payload.cursor if record.get('auto_resolution') else None);save(db,record,plan,data);app.state.workspaces.bump(member['key'])
            if advanced and payload.manual_interaction:
                compound_edge.replay_interaction(db, sid)
            return {'session':result(record,plan,include_projection=False)['session']}
    def advance_auto(db,record,data,payload,member):
        # A committed transition replaces the execution window. Never perform
        # it during speculative prefetch, or silently skip unplayed bars.
        if payload.prefetch or payload.cursor!=record['last_cursor']:
            raise ValueError('Reach the last candle before advancing the replay date.')
        following=next_day(record)
        if not following:raise ValueError('No following replay date is available.')
        seconds=following in second_dates()
        extra,digest=auto_day(following,seconds)
        current=data['markets']['NQ']
        market=extra['markets']['NQ']
        if not market['bars'] or market['bars'][0]['time']<current['bars'][-1]['time']+(1000 if record['one_second'] else 60000):
            raise ValueError('The next replay date is empty or overlaps the current date.')
        checkpoint=projection(record,data,capture=True)['checkpoint']
        if (checkpoint['position'] or checkpoint['order']) and contract_roll_required('NQ',current['contract'],market['contract']):
            raise HTTPException(422,detail={
                'code':'contract_roll','next_day':following,'current_contract':current['contract'],
                'next_contract':market['contract'],'prefetch_only':False,
                'message':'Close the position or cancel the pending order before switching contracts.'})
        record['completed_days'].append({
            'day':record['day'],'digest':record['data_digest'],'one_second':record['one_second'],
            'start_cursor':record['spec']['start_cursor'],'commands':record['commands'],
            'length':len(current['bars']),'contract':current['contract']})
        record.update(day=following,one_second=seconds,checkpoint=checkpoint,commands=[],
                      bar_offset=record['bar_offset']+len(current['bars']),cursor=0,
                      last_cursor=len(market['bars'])-1,data_digest=digest,extended=bool(extra.get('history_version')),
                      version=record['version']+1)
        record['spec']['start_cursor']=0
        plan=projection(record,extra)
        validate_response_size(plan)
        save(db,record,plan,extra)
        app.state.workspaces.bump(member['key'])
        return result(record,plan,extra)

    @app.post('/api/backtesting/sessions/{sid}/continue')
    def continue_session(sid:str,payload:ContinueInput,member=Depends(replay_slot)):
        local_only()
        try:
            with app.state.workspaces.workspace_lock(member['key']):
                db=database(member);record=get_record(db,sid)
                if payload.version!=record['version']:raise HTTPException(409,'This session changed in another tab. Reopen it before continuing.')
                valid_cursor(record,payload.cursor)
                record=deepcopy(record);combined=checked_data(record)
                if record.get('auto_resolution'):
                    return advance_auto(db,record,combined,payload,member)
                state=projection(record,combined)['frames'][payload.cursor-record['spec']['start_cursor']]
                root = record['root']
                current_contract = last_contract(record, combined)
                has_exposure = bool(state['position'] or state['order'])
                added=0
                for _ in range(payload.days):
                    day=next_day(record)
                    if not day:break
                    extra,digest=history(day,root)
                    following_contract = extra['markets'][root]['contract']
                    if (has_exposure or payload.prefetch) and contract_roll_required(root, current_contract, following_contract):
                        if added:
                            break
                        raise HTTPException(422, detail={
                            'code': 'contract_roll', 'next_day': day,
                            'current_contract': current_contract, 'next_contract': following_contract,
                            'prefetch_only': not has_exposure,
                            'message': 'The next trading day uses a different futures contract. '
                                       + ('Close the open position or cancel the pending order before continuing.'
                                          if has_exposure else 'Use Next candle to continue into the new contract.'),
                        })
                    if any(extra['markets'][root]['bars'][0]['time']<=market['bars'][-1]['time'] for root,market in combined['markets'].items()):
                        raise ValueError('The next candle file overlaps this session.')
                    combined={**combined,'markets':{root:{**market,'bars':[*market['bars'],*extra['markets'][root]['bars']]} for root,market in combined['markets'].items()}}
                    record.setdefault('continuation_days',[]).append({'day':day,'digest':digest})
                    current_contract = following_contract
                    added += 1
                if not added:raise ValueError('No following trading day is loaded. Your position remains saved; it has not been closed.')
                record['cursor']=payload.cursor
                record['last_cursor']=len(combined['markets'][record['root']]['bars'])-1
                record['version']+=1
                plan=projection(record,combined);save(db,record,plan,combined);app.state.workspaces.bump(member['key'])
                return result(record,plan,combined)
        except ValueError as e:raise HTTPException(422,str(e)) from None
    @app.post('/api/backtesting/sessions/{sid}/action')
    def action(sid:str,payload:ActionInput,member=Depends(replay_slot)):
        local_only()
        try:
            with app.state.workspaces.workspace_lock(member['key']):
                db=database(member);record=get_record(db,sid);data=checked_data(record)
                past=record.get('completed_days',[])
                if any(c.get('event_id')==str(payload.event_id) for segment in [*past,record] for c in segment['commands']):return result(record,projection(record,data))
                if payload.version!=record['version']:raise HTTPException(409,'This session changed in another tab. Reopen it before continuing.')
                valid_cursor(record,payload.cursor)
                if len(record['commands'])+sum(len(d['commands']) for d in past)>=2000:raise ValueError('This session has reached its practice-action limit.')
                command={'at':payload.cursor,'kind':payload.kind,'event_id':str(payload.event_id)}
                if payload.kind in ('order','amend'):
                    if not payload.order:raise ValueError('Choose an order.')
                    command['order']=payload.order.model_dump(exclude_unset=payload.kind=='amend')
                if payload.kind=='close':
                    if payload.close_qty is not None:command['qty']=payload.close_qty
                    if payload.close_price is not None:command['price']=payload.close_price
                if payload.kind == 'close_at_roll':
                    following = next_day(record) if payload.cursor == record['last_cursor'] else None
                    root = record['root']
                    if not following or not contract_roll_required(root, last_contract(record, data),
                                                                  (auto_day(following,following in second_dates()) if record.get('auto_resolution') else history(following,root))[0]['markets'][root]['contract']):
                        raise ValueError('Closing at the last price is only available on the final candle before a contract change.')
                if payload.kind == 'close_at_data_end' and (
                    not (record.get('one_second') or record.get('auto_resolution')) or payload.cursor != record['last_cursor'] or next_day(record)
                ):
                    raise ValueError('Closing at the last price is only available at the end of replay data.')
                record=deepcopy(record);record['commands'].append(command);record['cursor']=payload.cursor
                plan=projection(record,data);validate_response_size(plan);record['version']+=1;save(db,record,plan,data);app.state.workspaces.bump(member['key'])
                compound_edge.replay_interaction(db, sid)
                return result(record,plan)
        except ValueError as e:raise HTTPException(422,str(e)) from None

    @app.put('/api/backtesting/sessions/{sid}/layout')
    def layout(sid:str,payload:LayoutInput,pane:Literal['primary','secondary','tertiary']='primary',defaults:bool=True,member=Depends(workspace)):
        local_only()
        with app.state.workspaces.workspace_lock(member['key']):
            db=database(member);record=get_record(db,sid)
            key = _key(sid) + (':layout' if pane == 'primary' else f':layout:{pane}')
            saved = db.get_setting(key, {})
            revised = dict(payload.layout)
            if payload.keep_drawings:
                revised.pop('drawings', None)
                if 'drawings' in saved:
                    revised['drawings'] = saved['drawings']
            elif (payload.drawing_revision and payload.drawing_revision != _drawing_revision(saved)
                  and _drawing_revision(revised) != _drawing_revision(saved)):
                raise HTTPException(409, 'Drawings were saved in another tab. Reopen the latest session before editing them.')
            if len(json.dumps(revised)) > 250000:
                raise HTTPException(422, 'Chart layout is too large.')
            db.set_setting(key, revised)
            if defaults:
                shared = {key: value for key, value in revised.items() if key in DEFAULT_FIELDS}
                existing = chart_defaults(db)
                other_fields = ('timeframe', 'shortcuts') if record.get('one_second') else ('secondShortcuts',)
                for field in other_fields:
                    shared.pop(field, None)
                    if field in existing:
                        shared[field] = existing[field]
                db.set_setting(DEFAULTS, shared)
            app.state.workspaces.bump(member['key'])
        return {'saved': True, 'drawing_revision': _drawing_revision(revised)}
    @app.post('/api/backtesting/sessions/{sid}/export')
    def export(sid:str,payload:ExportInput,member=Depends(replay_slot)):
        local_only()
        from .replay_transfer import transfer
        with app.state.workspaces.workspace_lock(member['key']):
            db=database(member);record=get_record(db,sid)
            plan=projection(record,checked_data(record))
            trade=next((t for t in plan['trades'] if t['entry_cursor']==payload.entry_cursor and t['exit_cursor']<=record.get('bar_offset',0)+record['cursor']),None)
            if not trade:raise HTTPException(422,'Save progress after this trade closes before sending it.')
            result=transfer(db,record,trade,payload.destination,payload.strategy,
                            payload.setup.model_dump() if payload.setup else None, payload.risk_amount)
            app.state.workspaces.bump(member['key']);return result

    @app.get('/api/backtesting/sessions/{sid}/chart-history')
    def chart_history(sid:str,root:Literal['NQ','ES','EURUSD','GBPUSD','XAUUSD','QQQ'],timeframe:str,cursor:int,before:int|None=None,after:int|None=None,limit:int=750,hours:Literal['rth','extended']='extended',member=Depends(replay_slot)):
        local_only()
        if timeframe not in ('1D','1W','1M') and not re.fullmatch(r'(?:[1-9]|[1-5]\d)S', timeframe) and (not timeframe.isdigit() or not 1<=int(timeframe)<=720):raise HTTPException(422,'Unsupported timeframe.')
        if not 1<=limit<=1000:raise HTTPException(422,'Choose a page size between 1 and 1000.')
        # Authorise the session under the workspace lock; read public price files outside it.
        with app.state.workspaces.workspace_lock(member['key']):
            record=get_record(database(member),sid)
            if not record['spec']['start_cursor']<=cursor<=record['last_cursor']:raise HTTPException(422,'Invalid replay cursor.')
        data=checked_data(record)
        if (record.get('auto_resolution') and root!='NQ') or root not in data['markets'] and not (root == 'QQQ' and record['root'] in ('NQ', 'ES') and qqq_path()):
            raise HTTPException(422,'This market is not available in the session.')
        cutoff=data['markets'][record['root']]['bars'][cursor]['time']
        edge=min(before if before is not None else cutoff+1,cutoff+1)
        index=ROOT/'replay-index.db'
        try:
            if record.get('one_second') or record.get('auto_resolution'):
                if timeframe.endswith('S') and not record.get('one_second'):
                    raise ValueError('This date has one-minute data only.')
                from .nq_seconds import available_dates, chart_window, hosted_index

                def minute_history(before_edge, minute_cutoff, length, after_edge):
                    if config.local and index.is_file():
                        from .replay_chart_windows import window
                        return window(str(index),index.stat().st_mtime_ns,root,timeframe,
                                      before_edge,minute_cutoff,length,after_edge)
                    if archive():
                        return archive().chart_window(root,timeframe,before_edge,minute_cutoff,length,after_edge)
                    return {'bars': []}

                def prior_seconds(day):
                    return history(day,root,True)[0]['markets'][root]['bars']

                def prior_minutes(day):
                    from .nq_seconds import ARCHIVE
                    signature=(ARCHIVE/f'{day}.json.gz').stat().st_mtime_ns if config.local else hosted_index()[day]
                    return supplemental_minutes(day,signature)

                seconds=available_dates() if config.local else tuple(hosted_index())
                supplemental=()
                if not timeframe.endswith('S'):
                    last_minute=max(minute_dates(),default='')
                    supplemental=[day for day in seconds if last_minute<day<record['day']]
                return chart_window(data['markets'][root]['bars'], timeframe, edge, cutoff, limit, after,
                                    minute_history=minute_history, read_day=prior_seconds,archive_days=seconds,
                                    supplemental_days=supplemental,read_minutes=prior_minutes)
            if timeframe.endswith('S'):
                raise ValueError('Choose an NQ one-second replay session for this timeframe.')
            if root == 'QQQ':
                if hours == 'rth':
                    from .qqq_sessions import regular_window
                    return regular_window(qqq_path(),timeframe,edge,cutoff,limit,after)
                return spot_replay.window(qqq_path(),root,timeframe,edge,cutoff,limit,after)
            if root in spot_replay.SYMBOLS:
                return spot_replay.window(spot_path(),root,timeframe,edge,cutoff,limit,after)
            if config.local and index.is_file():
                from .replay_chart_windows import window
                return window(str(index),index.stat().st_mtime_ns,root,timeframe,edge,cutoff,limit,after)
            if archive():return archive().chart_window(root,timeframe,edge,cutoff,limit,after)
            raise ValueError('Full chart history has not been configured on this server.')
        except (ValueError,OSError) as exc:raise HTTPException(422,str(exc)) from None

    @app.post('/api/backtesting/sessions/{sid}/ticket-preview')
    def ticket_preview(sid:str,payload:TicketPreviewInput,member=Depends(replay_slot)):
        local_only()
        from services.replay_engine import ticket_result
        with app.state.workspaces.workspace_lock(member['key']):
            record=get_record(database(member),sid);valid_cursor(record,payload.cursor)
            plan=projection(record,checked_data(record));ticket=plan['frames'][payload.cursor-record['spec']['start_cursor']]['ticket']
            if not ticket:raise HTTPException(422,'No active ticket.')
            return {'amount':ticket_result(ticket['reference'],payload.price,ticket['side'],ticket['qty'],record['instrument'])}
    @app.put('/api/backtesting/sessions/{sid}/journal')
    def journal(sid:str,payload:JournalInput,member=Depends(workspace)):
        local_only()
        with app.state.workspaces.workspace_lock(member['key']):
            db=database(member)
            get_record(db,sid)
            key = _key(sid)+':journal'
            values = payload.model_dump()
            previous = db.get_setting(key, {}).get('custom_fields') or {}
            values['custom_fields'] = custom_trade_fields.merge(previous, db, payload.custom_fields)
            db.set_setting(key, values)
            app.state.workspaces.bump(member['key'])
        return {'saved':True}
