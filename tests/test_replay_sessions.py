from copy import deepcopy
from uuid import uuid4
import pytest
from tests.test_webapp import local
from webapp import replay_sessions

@pytest.fixture
def candles(monkeypatch,tmp_path):
    monkeypatch.setattr(replay_sessions,'ROOT',tmp_path)
    base=1275917220000 # 2010-06-07 13:27 UTC
    bars=[{'time':base+i*60000,'open':100+i,'high':102+i,'low':99+i,'close':101+i,'volume':10} for i in range(6)]
    data={'day':'2010-06-07','markets':{key:{'contract':key+'M0','bars':bars} for key in ('NQ','ES')}}
    monkeypatch.setattr(replay_sessions,'load_sample',lambda day:(deepcopy(data),'fixed-data-signature'))
    return data

def create(client):
    result=client.post('/api/backtesting/sessions',json={'name':'Test practice','day':'2010-06-07','start_time':'13:30','instrument':'MNQ','capital':50000,'commission':0.5,'slippage':0})
    assert result.status_code==200,result.text
    return result.json()

def test_sessions_create_resume_progress_and_orders_do_not_change_journal(local,candles):
    client,app=local
    before=client.get('/api/trades').json()
    markets=client.get('/api/backtesting/sessions').json()['history']['instruments']
    micro=next(item for item in markets if item['symbol']=='MNQ')
    assert micro['multiplier']==2 and micro['tick_size']==0.25 and micro['commission']==0.5
    created=create(client);s=created['session'];sid=s['id']
    assert s['cursor']==2 and s['spec']['start_cursor']==2
    response=client.post(f'/api/backtesting/sessions/{sid}/action',json={'version':0,'cursor':2,'kind':'order','event_id':str(uuid4()),'order':{'side':'buy','type':'market','qty':2}})
    assert response.status_code==200,response.text
    values=response.json();assert values['projection']['frames'][0]['position'] is None
    assert values['projection']['frames'][1]['position']['entry']==103
    assert client.put(f'/api/backtesting/sessions/{sid}/progress',json={'version':1,'cursor':3}).status_code==200
    reopened=client.get(f'/api/backtesting/sessions/{sid}').json()
    assert reopened['session']['cursor']==3 and reopened['session']['version']==2
    assert reopened['projection']['frames'][1]['position']['qty']==2
    assert client.get('/api/backtesting/sessions').json()['sessions'][0]['id']==sid
    assert client.get('/api/trades').json()==before
    assert client.put(f'/api/backtesting/sessions/{sid}/progress',json={'version':2,'cursor':2}).status_code==409

def test_conflicts_idempotency_missing_sessions_and_csrf(local,candles):
    client,app=local
    sid=create(client)['session']['id']
    command={'version':0,'cursor':2,'kind':'order','event_id':str(uuid4()),'order':{'side':'sell','type':'limit','price':105,'qty':1}}
    first=client.post(f'/api/backtesting/sessions/{sid}/action',json=command)
    assert first.status_code==200
    assert client.post(f'/api/backtesting/sessions/{sid}/action',json=command).json()['session']['version']==1
    assert client.put(f'/api/backtesting/sessions/{sid}/progress',json={'version':0,'cursor':3}).status_code==409
    assert client.get(f'/api/backtesting/sessions/{uuid4()}').status_code==404
    assert client.get('/api/backtesting/sessions/not-a-session').status_code==404
    client.headers.pop('X-Primus-CSRF')
    assert client.post(f'/api/backtesting/sessions/{sid}/action',json=command).status_code==403

def test_validation_does_not_save_invalid_order_and_data_changes_are_detected(local,candles,monkeypatch):
    client,app=local
    sid=create(client)['session']['id']
    invalid={'version':0,'cursor':2,'kind':'order','event_id':str(uuid4()),'order':{'side':'buy','type':'limit','price':90.1,'qty':1}}
    assert client.post(f'/api/backtesting/sessions/{sid}/action',json=invalid).status_code==422
    assert client.get(f'/api/backtesting/sessions/{sid}').json()['session']['version']==0
    monkeypatch.setattr(replay_sessions,'load_sample',lambda day:(candles,'changed-data'))
    assert client.get(f'/api/backtesting/sessions/{sid}').status_code==409

def test_missing_candles_cannot_overwrite_saved_progress(local,candles,monkeypatch):
    client,app=local
    sid=create(client)['session']['id']
    def missing(day):raise ValueError('Unavailable data')
    monkeypatch.setattr(replay_sessions,'load_sample',missing)
    response=client.put(f'/api/backtesting/sessions/{sid}/progress',json={'version':0,'cursor':3})
    assert response.status_code==422
    stored=app.state.workspaces.database('owner').get_setting(replay_sessions.PREFIX+sid)
    assert stored['cursor']==2 and stored['version']==0

def test_replay_endpoints_remain_disabled_on_hosted_configuration():
    from types import SimpleNamespace
    from fastapi import FastAPI
    from fastapi.testclient import TestClient
    app=FastAPI()
    replay_sessions.mount(app,SimpleNamespace(local=False),lambda:{'key':'owner'})
    with TestClient(app) as client:
        sid=str(uuid4())
        assert client.get('/api/backtesting/sessions').status_code==404
        assert client.post('/api/backtesting/sessions',json={'day':'2010-06-07'}).status_code==404
        assert client.get(f'/api/backtesting/sessions/{sid}').status_code==404
        assert client.put(f'/api/backtesting/sessions/{sid}/progress',json={'version':0,'cursor':0}).status_code==404
        assert client.post(f'/api/backtesting/sessions/{sid}/action',json={'version':0,'cursor':0,'kind':'cancel','event_id':str(uuid4())}).status_code==404

def test_delete_restore_and_saved_bracket_edits(local,candles):
    client,app=local
    sid=create(client)['session']['id']
    def send(version,cursor,kind,order=None):
        return client.post(f'/api/backtesting/sessions/{sid}/action',json={'version':version,'cursor':cursor,'kind':kind,'event_id':str(uuid4()),**({'order':order} if order else {})})
    assert send(0,2,'order',{'side':'buy','qty':1}).status_code==200
    edited=send(1,3,'amend',{'side':'buy','qty':1,'stop':102.5,'target':110})
    assert edited.status_code==200,edited.text
    reopened=client.get(f'/api/backtesting/sessions/{sid}').json()
    assert reopened['projection']['frames'][1]['position']['stop']==102.5
    assert client.request('DELETE',f'/api/backtesting/sessions/{sid}',json={'confirmation':'Test practice'}).status_code==200
    assert client.get(f'/api/backtesting/sessions/{sid}').status_code==404
    listing=client.get('/api/backtesting/sessions').json()
    assert listing['sessions']==[] and listing['deleted']==[]

def test_permanent_session_deletion_requires_trash_confirmation_and_preserves_other_data(local,candles):
    client,app=local
    sid=create(client)['session']['id'];other=create(client)['session']['id'];root=f'/api/backtesting/sessions/{sid}'
    db=app.state.workspaces.database('owner');key=replay_sessions._key(sid)
    for suffix in (':layout',':layout:secondary',':journal'):db.set_setting(key+suffix,{'keep':'until confirmed'})
    before=client.get('/api/trades').json()
    db.set_setting('daily_journal:test-preserved',{'source_session':sid})
    assert client.request('DELETE',root+'/permanent',json={'confirmation':'wrong'}).status_code==422
    assert db.get_setting(key)
    assert client.request('DELETE',root+'/permanent',json={'confirmation':'Test practice'}).status_code==200
    assert all(db.get_setting(key+suffix) is None for suffix in ('',':layout',':layout:secondary',':journal'))
    listing=client.get('/api/backtesting/sessions').json()
    assert [s['id'] for s in listing['sessions']]==[other] and listing['deleted']==[]
    assert db.get_setting('daily_journal:test-preserved')=={'source_session':sid}
    assert client.get('/api/trades').json()==before
    assert client.request('DELETE',root+'/permanent',json={'confirmation':'Test practice'}).status_code==404

def test_permanent_session_deletion_is_workspace_scoped(google,candles):
    client,app,state=google
    login(client,state);sid=create(client)['session']['id'];root=f'/api/backtesting/sessions/{sid}'
    login(client,state,'friend@example.com','different-friend-sub')
    assert client.request('DELETE',root+'/permanent',json={'confirmation':'Test practice'}).status_code==404
    login(client,state)
    assert any(s['id']==sid for s in client.get('/api/backtesting/sessions').json()['sessions'])

def test_bulk_deletion_is_atomic_confirmed_and_includes_old_trash(local,candles):
    client,app=local
    ids=[create(client)['session']['id'] for _ in range(3)]
    db=app.state.workspaces.database('owner');record=db.get_setting(replay_sessions._key(ids[2]));record['deleted']=True;db.set_setting(replay_sessions._key(ids[2]),record)
    endpoint='/api/backtesting/sessions/delete'
    assert client.post(endpoint,json={'ids':ids,'confirmation':'DELETE 2'}).status_code==422
    assert client.post(endpoint,json={'ids':[ids[0],str(uuid4())],'confirmation':'DELETE 2'}).status_code==404
    assert db.get_setting(replay_sessions._key(ids[0]))
    assert client.post(endpoint,json={'ids':ids,'confirmation':'DELETE 3'}).status_code==200
    assert db.get_setting(replay_sessions.INDEX)==[]

def test_bulk_deletion_and_chart_defaults_are_private(google,candles):
    client,app,state=google;login(client,state)
    sid=create(client)['session']['id']
    defaults={'config':{'grid':{'visible':False}},'timeframe':'5','watermark':True,'minuteWatermarks':{'1':False,'5':True},'studies':[{'type':'ema','inputs':{},'visible':True,'maximum':'15'}], 'drawingToolFavorites':['hray','box'], 'drawingFavorites':[{'id':'level','name':'My level','type':'hray','settings':{'style':{'color':'#abc'},'text':{'value':'Support'}}}], 'sessionRanges':{'enabled':True,'days':5,'zone':'America/New_York','maximum':'60'}}
    assert client.put(f'/api/backtesting/sessions/{sid}/layout',json={'layout':{**defaults,'drawings':{'secret':'owner drawing'},'viewport':{'rightOffset':8}}}).status_code==200
    assert client.get('/api/backtesting/chart-defaults').json()==defaults
    assert client.put(f'/api/backtesting/sessions/{sid}/layout?pane=secondary&defaults=false',json={'layout':{'timeframe':'240'}}).status_code==200
    assert client.get('/api/backtesting/chart-defaults').json()==defaults
    fresh=create(client)
    assert fresh['layout']==defaults and fresh['layout_secondary']==defaults
    assert client.get(f"/api/backtesting/sessions/{fresh['session']['id']}").json()['layout']==defaults
    login(client,state,'friend@example.com','different-friend-sub')
    assert client.get('/api/backtesting/chart-defaults').json()=={}
    assert create(client)['layout']=={}
    assert client.post('/api/backtesting/sessions/delete',json={'ids':[sid],'confirmation':'DELETE 1'}).status_code==404
    login(client,state)
    assert client.get(f'/api/backtesting/sessions/{sid}').status_code==200


def test_layout_and_explicit_transfer_are_private_repeat_safe_and_preserve_results(local,candles):
    client,app=local;created=create(client);sid=created['session']['id']
    layout={'timeframe':'5','symbol':'NQ','drawings':{}}
    assert client.put(f'/api/backtesting/sessions/{sid}/layout',json={'layout':layout}).status_code==200
    assert client.get(f'/api/backtesting/sessions/{sid}').json()['layout']==layout
    assert client.post(f'/api/backtesting/sessions/{sid}/action',json={'version':0,'cursor':2,'kind':'order','event_id':str(uuid4()),'order':{'side':'buy','qty':2}}).status_code==200
    assert client.post(f'/api/backtesting/sessions/{sid}/action',json={'version':1,'cursor':4,'kind':'close','event_id':str(uuid4())}).status_code==200
    assert client.put(f'/api/backtesting/sessions/{sid}/progress',json={'version':2,'cursor':5}).status_code==200
    body={'destination':'both','strategy':'Replay model','entry_cursor':3}
    result=client.post(f'/api/backtesting/sessions/{sid}/export',json=body)
    assert result.status_code==200,result.text
    assert client.post(f'/api/backtesting/sessions/{sid}/export',json=body).json()==result.json()
    trades=client.get('/api/trades').json();assert len(trades)==1
    assert trades[0]['net_pnl']==6 and trades[0]['r_multiple'] is None
    from webapp.daily_journal import entry, equity_and_insights
    database = app.state.workspaces.database('owner')
    assert len(entry(database, result.json()['journal_day'])['trades']) == 1
    assert equity_and_insights(database)['net_pnl'] == 0
    assert client.post(f'/api/backtesting/sessions/{sid}/export', json={**body, 'risk_amount': 12}).json() == result.json()
    recorded = client.get('/api/trades').json()
    assert len(recorded) == 1 and recorded[0]['r_multiple'] == .5


def test_replay_layout_settings_cannot_replace_newer_drawings(local, candles):
    client, _ = local
    initial = create(client)
    path = f"/api/backtesting/sessions/{initial['session']['id']}"
    version = initial['drawing_revisions']['primary']
    drawings = {'practice:NQ': {'version': 1, 'drawings': [{'id': 'line-one'}]}}
    assert client.put(path + '/layout', json={'layout': {'drawings': drawings}, 'drawing_revision': version}).status_code == 200
    settings = client.put(path + '/layout', json={'layout': {'timeframe': '5'}, 'keep_drawings': True})
    assert settings.status_code == 200
    assert client.get(path + '/layouts').json()['layout'] == {'timeframe': '5', 'drawings': drawings}
    stale = client.put(path + '/layout', json={'layout': {'drawings': {}}, 'drawing_revision': version})
    assert stale.status_code == 409
    assert client.get(path + '/layouts').json()['layout']['drawings'] == drawings

def test_replay_concurrent_reads_at_5_10_25_users(local,candles):
    from concurrent.futures import ThreadPoolExecutor
    from time import perf_counter
    client,app=local;sid=create(client)['session']['id']
    for users in (5,10,25):
        start=perf_counter()
        with ThreadPoolExecutor(max_workers=users) as executor:
            statuses=list(executor.map(lambda _:client.get(f'/api/backtesting/sessions/{sid}').status_code,range(users)))
        assert statuses==[200]*users
        print(f'Local replay readers={users}, batch={perf_counter()-start:.3f}s')

from tests.test_google_access import google,login

def test_replay_layouts_and_transfers_cannot_cross_google_workspaces(google,candles):
    client,app,state=google
    login(client,state)
    sid=create(client)['session']['id']
    assert client.put(f'/api/backtesting/sessions/{sid}/layout',json={'layout':{'symbol':'NQ'}}).status_code==200
    login(client,state,'friend@example.com','different-friend-sub')
    assert client.get('/api/backtesting/sessions').json()['sessions']==[]
    assert client.get(f'/api/backtesting/sessions/{sid}').status_code==404
    assert client.put(f'/api/backtesting/sessions/{sid}/layout',json={'layout':{}}).status_code==404
    assert client.post(f'/api/backtesting/sessions/{sid}/export',json={'destination':'both','strategy':'Private','entry_cursor':3}).status_code==404

def test_hosted_replay_uses_private_bundles_without_local_files_and_caches_only_prices(tmp_path,candles,monkeypatch):
    import json,hashlib,threading
    from io import BytesIO
    from types import SimpleNamespace
    from fastapi import FastAPI
    from fastapi.testclient import TestClient
    from core.db import Database
    candles['history_version']=1
    content=json.dumps(candles).encode();digest=hashlib.sha256(content).hexdigest()
    manifest=tmp_path/'manifest.json';manifest.write_text(json.dumps({'days':{'2010-06-07':digest}}))
    db=Database(str(tmp_path/'host-test.db'));db.init();reads=[]
    class Storage:
        def get_object(self,**kw):
            assert kw['Bucket']=='private-test'
            assert kw['Key']==f'primus-replay/v1/{digest}.json'
            reads.append(kw['Key']);return {'Body':BytesIO(content)}
    app=FastAPI();app.state.workspaces=SimpleNamespace(workspace_lock=lambda key:threading.RLock(),database=lambda key:db,bump=lambda key:None)
    app.state.image_storage=SimpleNamespace(client=Storage())
    replay_sessions.mount(app,SimpleNamespace(local=False,replay_enabled=True,replay_manifest=str(manifest),r2_bucket='private-test'),lambda:{'key':'owner'})
    def no_local(day):raise AssertionError('Hosted replay must not use Mac candle files')
    monkeypatch.setattr(replay_sessions,'load_sample',no_local)
    with TestClient(app) as client:
        listing=client.get('/api/backtesting/sessions').json()
        assert listing['history']['available_days']==['2010-06-07']
        sid=create(client)['session']['id']
        assert client.get(f'/api/backtesting/sessions/{sid}').status_code==200
        assert client.put(f'/api/backtesting/sessions/{sid}/progress',json={'version':0,'cursor':3}).status_code==200
        assert len(reads)==1
        assert client.post('/api/backtesting/sessions',json={'day':'2013-01-25'}).status_code==422
    db.engine.dispose()

def test_replay_research_and_two_layouts_save_separately(local,candles):
    client,app=local;sid=create(client)['session']['id']
    root=f'/api/backtesting/sessions/{sid}'
    assert client.put(root+'/layout',json={'layout':{'split':True,'timeframe':'240'}}).status_code==200
    assert client.put(root+'/layout?pane=secondary',json={'layout':{'symbol':'ES','timeframe':'15'}}).status_code==200
    assert client.put(root+'/journal',json={'strategy':'Reversal','entry_timeframe':'5m','checklist':['SMT'],'notes':'Patient entry'}).status_code==200
    data=client.get(root).json()
    assert data['layout']['timeframe']=='240'
    assert data['layout_secondary']['symbol']=='ES'
    assert data['journal']['notes']=='Patient entry'
    assert client.post(root+'/action',json={'version':0,'cursor':2,'kind':'order','event_id':str(uuid4()),'order':{'side':'buy','qty':2}}).status_code==200
    assert client.post(root+'/ticket-preview',json={'version':1,'cursor':2,'price':100}).json()['amount']==-12

def test_lab_setup_overrides_follow_export_without_changing_session_defaults(local,candles):
    from core import edge
    from webapp import daily_journal
    client,app=local;sid=create(client)['session']['id'];root=f'/api/backtesting/sessions/{sid}'
    response = client.post('/api/lab-settings/custom-fields', json={
        'name': 'Entry trigger', 'type': 'checkbox', 'options': ['Sweep', 'Reclaim'],
    })
    assert response.status_code == 201
    field_id = response.json()['id']
    default_choices = {field_id: ['Sweep']}
    override = {field_id: ['Sweep', 'Reclaim']}
    defaults={'custom_fields':default_choices,'strategy':'Default','level':'Order block','timeframe':'4H','entry_timeframe':'1m','checklist':[],'notes':'Session defaults'}
    assert client.put(root+'/journal',json=defaults).status_code==200
    assert client.post(root+'/action',json={'version':0,'cursor':2,'kind':'order','event_id':str(uuid4()),'order':{'side':'buy','qty':2}}).status_code==200
    assert client.post(root+'/action',json={'version':1,'cursor':4,'kind':'close','event_id':str(uuid4())}).status_code==200
    assert client.put(root+'/progress',json={'version':2,'cursor':5}).status_code==200
    setup={'custom_fields':override,'strategy':'Reversal','level':'FVG','timeframe':'1H','entry_timeframe':'5m','checklist':['SMT','CISD'],'notes':'This trade only','news':'CPI','condition':'Trending'}
    payload={'destination':'both','strategy':'Reversal','entry_cursor':3,'setup':setup}
    reply=client.post(root+'/export',json=payload);assert reply.status_code==200,reply.text
    frame=app.state.workspaces.database('owner').trades_df();trade=frame.iloc[0]
    labels=edge.read_labels(trade.tags)
    assert labels['level']=='FVG' and labels['timeframe']=='1H' and labels['entry_timeframe']=='5m'
    assert set(labels['confirmations'])=={'SMT','CISD'}
    assert trade.net_pnl==6 and 'This trade only' in trade.notes
    card=daily_journal.entry(app.state.workspaces.database('owner'),reply.json()['journal_day'])['trades'][0]
    assert trade.custom_metadata == card['custom_fields'] == override
    assert client.get(root).json()['journal']['custom_fields'] == default_choices
    assert card['level']=='FVG' and card['entry_timeframe']=='5m' and card['strategy']=='Reversal'
    assert client.get(root).json()['journal']['level']=='Order block'
    assert client.post(root+'/export',json=payload).json()==reply.json()
    assert len(client.get('/api/trades').json())==1


@pytest.fixture
def overnight(candles,monkeypatch,tmp_path):
    from webapp import replay_index
    data=deepcopy(candles);data['history_version']=2
    data['markets']={root:deepcopy(market) for root,market in data['markets'].items()}
    later=deepcopy(data);later['day']='2010-06-08'
    for market in later['markets'].values():
        for bar in market['bars']:bar['time']+=86400000
    bundles={'2010-06-07':data,'2010-06-08':later}
    (tmp_path/'replay-index.db').touch()
    monkeypatch.setattr(replay_index,'days',lambda path:list(bundles))
    monkeypatch.setattr(replay_index,'four_hour_history',lambda *args:{})
    monkeypatch.setattr(replay_sessions,'load_history',lambda day:(deepcopy(bundles[day]),day+'-digest'))
    return bundles


def test_position_survives_midnight_continuation_reopen_and_explicit_close(local,overnight):
    client,app=local;state=create(client);root='/api/backtesting/sessions/'+state['session']['id']
    assert state['session']['next_day']=='2010-06-08'
    assert client.post(root+'/action',json={'version':0,'cursor':2,'kind':'order','event_id':str(uuid4()),'order':{'side':'buy','qty':2,'stop':90,'target':120}}).status_code==200
    assert client.put(root+'/progress',json={'version':1,'cursor':5}).status_code==200
    boundary=client.get(root).json()
    assert boundary['projection']['trades']==[]
    assert boundary['projection']['frames'][-1]['position']['stop']==90
    response=client.post(root+'/continue',json={'version':2,'cursor':5})
    assert response.status_code==200,response.text
    state=response.json()
    assert len(state['sample']['markets']['NQ']['bars'])==12
    assert state['session']['last_cursor']==11
    assert state['session']['cursor']==5 and state['session']['next_day'] is None
    assert state['projection']['frames'][4]['position']['target']==120
    assert state['projection']['trades']==[]
    assert client.post(root+'/continue',json={'version':2,'cursor':5}).status_code==409
    reopened=client.get(root).json()
    assert len(reopened['sample']['markets']['NQ']['bars'])==12
    assert reopened['projection']==state['projection']
    assert client.post(root+'/action',json={'version':3,'cursor':6,'kind':'close','event_id':str(uuid4())}).status_code==200
    assert client.put(root+'/progress',json={'version':4,'cursor':7}).status_code==200
    trade=client.get(root).json()['projection']['trades'][0]
    assert trade['reason']=='close' and trade['exit_cursor']==7
    assert trade['entry_time']<overnight['2010-06-08']['markets']['NQ']['bars'][0]['time']<=trade['exit_time']


def test_continuation_rejects_contract_roll_and_changed_saved_candles(local,overnight,monkeypatch):
    client,app=local;state=create(client);root='/api/backtesting/sessions/'+state['session']['id']
    assert client.post(root+'/action',json={'version':0,'cursor':2,'kind':'order','event_id':str(uuid4()),'order':{'side':'buy','qty':1}}).status_code==200
    overnight['2010-06-08']['markets']['NQ']['contract']='NQU0'
    blocked = client.post(root+'/continue', json={'version':1,'cursor':5})
    assert blocked.status_code == 422
    assert blocked.json()['detail']['code'] == 'contract_roll'
    reopened = client.get(root).json()
    assert reopened['session']['version'] == 1
    assert reopened['projection']['frames'][-1]['position']['qty'] == 1
    overnight['2010-06-08']['markets']['NQ']['contract']='NQM0'
    assert client.post(root+'/continue',json={'version':1,'cursor':5}).status_code==200
    monkeypatch.setattr(replay_sessions,'load_history',lambda day:(deepcopy(overnight[day]),'changed'))
    assert client.get(root).status_code==409


def test_contract_roll_prefetch_and_explicit_last_price_close(local, overnight):
    client, _ = local
    overnight['2010-06-08']['markets']['NQ']['contract'] = 'NQU0'
    response = client.post('/api/backtesting/sessions', json={
        'day': '2010-06-07', 'start_time': '13:30', 'instrument': 'MNQ', 'commission': 0.5, 'slippage': 1,
    })
    assert response.status_code == 200
    root = '/api/backtesting/sessions/' + response.json()['session']['id']

    prefetched = client.post(root + '/continue', json={'version': 0, 'cursor': 2, 'prefetch': True})
    assert prefetched.status_code == 422
    assert prefetched.json()['detail']['prefetch_only'] is True
    assert client.get(root).json()['session']['last_cursor'] == 5

    def send(version, cursor, kind, **extras):
        return client.post(root + '/action', json={
            'version': version, 'cursor': cursor, 'kind': kind, 'event_id': str(uuid4()), **extras,
        })

    assert send(0, 2, 'order', order={'side': 'buy', 'qty': 2}).status_code == 200
    assert send(1, 4, 'close_at_roll').status_code == 422
    queued = send(1, 5, 'close')
    assert queued.json()['projection']['frames'][-1]['position']['closing'] is True
    settled = send(2, 5, 'close_at_roll')
    assert settled.status_code == 200, settled.text
    projection = settled.json()['projection']
    assert projection['frames'][-1]['position'] is None
    assert len(projection['trades']) == 1
    trade = projection['trades'][0]
    assert (trade['reason'], trade['exit_cursor'], trade['exit'], trade['net']) == ('contract roll', 5, 105.75, 8.0)

    continued = client.post(root + '/continue', json={'version': 3, 'cursor': 5})
    assert continued.status_code == 200, continued.text
    assert continued.json()['projection']['trades'] == [trade]
    assert client.get(root).json()['projection']['trades'] == [trade]


def test_pending_order_can_be_cancelled_at_contract_roll(local, overnight):
    client, _ = local
    overnight['2010-06-08']['markets']['NQ']['contract'] = 'NQU0'
    response = create(client)
    root = '/api/backtesting/sessions/' + response['session']['id']
    order = {'side': 'buy', 'type': 'limit', 'price': 90, 'qty': 1}
    placed = client.post(root + '/action', json={
        'version': 0, 'cursor': 2, 'kind': 'order', 'order': order, 'event_id': str(uuid4()),
    })
    assert placed.status_code == 200
    assert client.post(root + '/continue', json={'version': 1, 'cursor': 5}).status_code == 422
    cancelled = client.post(root + '/action', json={
        'version': 1, 'cursor': 5, 'kind': 'cancel', 'event_id': str(uuid4()),
    })
    assert cancelled.status_code == 200
    continued = client.post(root + '/continue', json={'version': 2, 'cursor': 5})
    assert continued.status_code == 200
    assert continued.json()['projection']['trades'] == []
    assert continued.json()['projection']['fills'][-1]['kind'] == 'cancel'


def test_unfinished_legacy_sessions_upgrade_but_completed_exits_stay_unchanged(local,candles):
    client,app=local;state=create(client);sid=state['session']['id'];db=app.state.workspaces.database('owner')
    record=db.get_setting(replay_sessions.PREFIX+sid);record['spec'].pop('close_at_end');db.set_setting(replay_sessions.PREFIX+sid,record)
    assert client.get('/api/backtesting/sessions/'+sid).json()['session']['spec']['close_at_end'] is False
    record['cursor']=record['last_cursor'];db.set_setting(replay_sessions.PREFIX+sid,record)
    saved=client.get('/api/backtesting/sessions/'+sid).json()['session']['spec']
    assert saved['close_at_end'] is False and saved['legacy_end_cursors']==[record['last_cursor']]

def test_compact_wire_is_opt_in_and_does_not_leak_to_legacy_requests(local,candles):
    client,app=local;created=create(client);sid=created['session']['id']
    compact=client.get(f'/api/backtesting/sessions/{sid}',headers={'X-Primus-Replay-Wire':'columns-v1'}).json()
    wire=compact['projection']['frames'];assert wire['encoding']=='columns-v1'
    assert wire['length']==len(created['projection']['frames'])
    assert 'context' not in compact['sample']['markets']['NQ']
    legacy=client.get(f'/api/backtesting/sessions/{sid}').json()
    assert isinstance(legacy['projection']['frames'],list)
    assert legacy['projection']['frames']==created['projection']['frames']


def test_drawing_template_lifecycle_and_workspace_isolation(google):
    client, app, state = google
    login(client, state)
    root = '/api/backtesting/drawing-templates'
    template = {'name': 'PDH', 'type': 'hray', 'style': {'lineWidth': 2}, 'text': {'value': 'PDH', 'bold': True}}
    response = client.post(root, json=template)
    assert response.status_code == 200, response.text
    saved, = response.json()
    assert {key: saved[key] for key in template} == template
    assert client.post(root, json={**template, 'anchors': []}).status_code == 422
    assert client.post(root, json={**template, 'name': 'pdh'}).status_code == 409
    path = f"{root}/{saved['id']}"
    assert client.patch(path, json={'name': 'PDL'}).json()[0]['name'] == 'PDL'
    login(client, state, 'friend@example.com', 'different-friend-sub')
    assert client.get(root).json() == []
    assert client.delete(path).status_code == 404
    login(client, state)
    assert client.get(root).json()[0]['name'] == 'PDL'
    assert client.delete(path).json() == []

@pytest.mark.parametrize('symbol',['EURUSD','GBPUSD','XAUUSD','EUR/USD','gbp_usd','AUDJPY','XAGUSD','BTCUSD'])
def test_continuous_spot_symbols_do_not_invent_expiry_rolls(symbol):
    assert not replay_sessions.contract_roll_required(symbol,symbol,symbol+'.spot')

@pytest.mark.parametrize('symbol,previous,following',[
    ('NQ','NQM0','NQU0'),('ES','ESH26','ESM26'),('MNQ','MNQZ6','MNQH7'),
    ('6E','6EH26','6EM26'),('GC','GCJ26','GCM26'),
    ('EURUSD','6EH26','6EM26'),('unknown','old','new'),
])
def test_dated_futures_and_unknown_symbols_keep_contract_roll_protection(symbol,previous,following):
    assert replay_sessions.contract_roll_required(symbol,previous,following)
    assert not replay_sessions.contract_roll_required(symbol,previous,previous)

def test_removed_replay_news_endpoint_returns_not_found(local):
    client,app=local
    assert client.get('/api/replay/news?date=2020-10-21').status_code==404


def test_three_chart_setup_keeps_qqq_on_the_futures_clock(local, candles, tmp_path):
    import sqlite3
    from tools.import_dukascopy_replay import SCHEMA

    client, _ = local
    day = candles['day']
    with sqlite3.connect(tmp_path / 'qqq-replay.db') as db:
        db.executescript(SCHEMA)
        db.execute('INSERT INTO spot_days VALUES (?,?,?)', ('QQQ', day, 6))
        db.executemany('INSERT INTO spot_bars VALUES (?,?,?,?,?,?,?)', (
            ('QQQ', *[bar[key] for key in replay_sessions.spot_replay.FIELDS])
            for bar in candles['markets']['NQ']['bars']
        ))

    reply = client.post('/api/backtesting/sessions', json={
        'day': day, 'instrument': 'NQ', 'comparison_charts': ['ES', 'QQQ'],
    })
    assert reply.status_code == 200, reply.text
    data = reply.json()
    session = data['session']
    assert session['root'] == 'NQ'
    assert data['layout_secondary']['symbol'] == 'ES'
    assert data['layout_tertiary']['symbol'] == 'QQQ'
    url = f"/api/backtesting/sessions/{session['id']}"
    reply = client.get(f'{url}/chart-history', params={
        'root': 'QQQ', 'timeframe': '1', 'cursor': session['cursor'],
    })
    assert reply.status_code == 200, reply.text
    history = reply.json()
    assert history['bars'][-1]['time'] == candles['markets']['NQ']['bars'][session['cursor']]['time']
    assert client.put(f'{url}/layout?pane=tertiary', json={'layout': {
        'symbol': 'QQQ', 'timeframe': '240',
    }}).status_code == 200
    reopened = client.get(url).json()
    assert reopened['layout_secondary']['symbol'] == 'ES'
    assert reopened['layout_tertiary'] == {'symbol': 'QQQ', 'timeframe': '240'}


def test_partial_close_persists_and_transfer_uses_weighted_exit(local,candles):
    client,_ = local
    root = f"/api/backtesting/sessions/{create(client)['session']['id']}"
    def post(kind, version, cursor, **fields):
        return client.post(root + '/action', json={
            'version': version, 'cursor': cursor, 'kind': kind, 'event_id': str(uuid4()), **fields,
        })
    assert post('order', 0, 2, order={'side': 'buy', 'qty': 3}).status_code == 200
    assert post('close', 1, 3, close_qty=4).status_code == 422
    assert post('close', 1, 3, close_qty=0).status_code == 422
    assert post('close', 1, 3, close_qty=1, close_price=105.1).status_code == 422
    assert post('close', 1, 3, close_qty=1).status_code == 200
    reopened = client.get(root).json()
    assert reopened['projection']['frames'][2]['position']['qty'] == 2
    result = post('close', 2, 4).json()
    trade, = result['projection']['trades']
    assert trade['qty'] == 3 and trade['exit'] == pytest.approx(104 + 2/3)
    assert trade['net'] == 7
    assert client.put(root + '/progress', json={'version': 3, 'cursor': 5}).status_code == 200
    body = {'entry_cursor': 3, 'destination': 'both', 'strategy': 'Scale out'}
    assert client.post(root + '/export', json=body).status_code == 200
    assert client.get('/api/trades').json()[0]['net_pnl'] == 7


def test_calendar_returns_available_source_when_other_source_fails(local,monkeypatch):
    from io import BytesIO
    from webapp import economic_calendar

    client,_ = local
    monkeypatch.setattr(economic_calendar, '_cache', {})
    def fetch(request, **kwargs):
        if 'bea.gov' not in request.full_url:
            raise OSError('Upstream unavailable')
        return BytesIO(b'BEGIN:VCALENDAR\r\nBEGIN:VEVENT\r\n'
                       b'SUMMARY:Personal Income and Outlays\\, October 2026\r\n'
                       b'DTSTART;VALUE=DATE-TIME:20261125T133000Z\r\n'
                       b'END:VEVENT\r\nEND:VCALENDAR\r\n')
    monkeypatch.setattr(economic_calendar, 'urlopen', fetch)
    response = client.get('/api/backtesting/economic-calendar?day=2026-11-01')
    assert response.status_code == 200
    assert response.json()['events'] == [{
        'name': 'Personal Income and Outlays (PCE)', 'source': 'BEA', 'currency': 'USD',
        'scheduled_at': '2026-11-25T08:30:00-05:00',
    }]
    assert [source['available'] for source in response.json()['sources']] == [False, True, False]


def test_bls_calendar_uses_scheduled_dates_and_eastern_daylight_time():
    from datetime import date
    from webapp.economic_calendar import parse_schedule

    html = '''<table>
      <tr><td>Thursday, October 10, 2024</td><td>08:30 AM</td><td>Consumer Price Index for September 2024</td></tr>
      <tr><td>Monday, October 14, 2024</td><td></td><td>Columbus Day</td></tr>
    </table>'''
    assert parse_schedule(html, date(2024, 10, 1))[0]['scheduled_at'] == '2024-10-10T08:30:00-04:00'


def test_replay_news_returns_only_requested_date_from_bea_archive(local,monkeypatch):
    from io import BytesIO
    from webapp import economic_calendar

    client,_ = local
    monkeypatch.setattr(economic_calendar, '_cache', {})
    def fetch(request, **kwargs):
        url = request.full_url
        if url == economic_calendar.BEA_ARCHIVE:
            return BytesIO(b'<select name="created_1"><option value="12">2013</option></select>')
        if url.startswith(economic_calendar.BEA_ARCHIVE + '?'):
            gdp = 'target_id=451' in url
            day, name = ('30', 'GDP second estimate') if gdp else ('31', 'Personal Income and Outlays')
            return BytesIO(f'<tr class="release-row"><td><a href="/news/2013/test">{name}</a></td>'
                           f'<td><time datetime="2013-05-{day}T08:30:00-04:00"></time></td></tr>'.encode())
        raise OSError('Upstream unavailable')
    monkeypatch.setattr(economic_calendar, 'urlopen', fetch)
    response = client.get('/api/backtesting/economic-calendar?day=2013-05-30&scope=day')
    assert response.status_code == 200
    assert response.json()['events'] == [{
        'name': 'GDP second estimate', 'source': 'BEA', 'currency': 'USD',
        'scheduled_at': '2013-05-30T08:30:00-04:00', 'url': 'https://www.bea.gov/news/2013/test',
    }]
