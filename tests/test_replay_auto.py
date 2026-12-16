import gzip
import json
from uuid import uuid4

import pytest

from tests.test_webapp import local
from webapp import nq_seconds, replay_sessions


@pytest.fixture
def mixed(tmp_path,monkeypatch):
    monkeypatch.setattr(replay_sessions,'ROOT',tmp_path)
    monkeypatch.setattr(nq_seconds,'ARCHIVE',tmp_path)
    days=['2024-09-17','2024-09-18','2024-09-19']
    (tmp_path/'manifest.json').write_text(json.dumps({'version':1,'dates':days[::2]}))
    (tmp_path/'replay-days').mkdir()
    (tmp_path/'replay-days'/f'{days[1]}.json').write_text('{}')
    for index,day in enumerate(days):
        step=60000 if index==1 else 1000
        rows=[[nq_seconds.utc_midnight(day)+step*i,100+i,102+i,99+i,101+i,5] for i in range(4)]
        if index==1:
            data={'markets':{'NQ':{'contract':'NQZ4','bars':[dict(zip(nq_seconds.FIELDS,row)) for row in rows]}}}
            monkeypatch.setattr(replay_sessions,'load_sample',lambda d:(data,'minute-digest'))
        else:
            payload={'day':day,'contract':'NQZ4','bars':rows}
            (tmp_path/f'{day}.json.gz').write_bytes(gzip.compress(json.dumps(payload).encode()))
    return days


@pytest.mark.parametrize('symbol,multiplier',[('NQ',20),('MNQ',2)])
def test_auto_continuation(local,mixed,symbol,multiplier,tmp_path):
    client,_=local
    base='/api/backtesting/sessions'
    payload=dict(instrument=symbol,day=mixed[0],start_time='00:00:01',auto_resolution=True,commission=0.5)
    created=client.post(base,json=payload).json()
    session=created['session']
    assert session['one_second'] and session['multiplier']==multiplier
    url=base+'/'+session['id']
    assert client.post(url+'/continue',json=dict(cursor=0,version=0,prefetch=True)).status_code==422
    order=dict(kind='order',cursor=3,version=0,event_id=str(uuid4()),order=dict(type='market',side='buy',qty=2))
    assert client.post(url+'/action',json=order).status_code==200
    first=client.post(url+'/continue',json=dict(cursor=3,version=1)).json()
    s=first['session']
    assert not s['one_second'] and s['day']==mixed[1] and s['cursor']==0
    assert s['clock']==nq_seconds.utc_midnight(mixed[1])+60000
    assert first['projection']['frames'][0]['position']['entry']==100
    assert len(first['sample']['markets']['NQ']['bars'])==4
    assert client.get(url+'/chart-history?cursor=0&root=NQ&timeframe=15S').status_code==422
    assert client.post(url+'/action',json=dict(kind='close',cursor=1,version=2,close_qty=1,event_id=str(uuid4()))).is_success
    assert client.post(url+'/action',json=dict(kind='close',cursor=3,version=3,event_id=str(uuid4()))).is_success
    second=client.post(url+'/continue',json=dict(cursor=3,version=4)).json()
    assert second['session']['one_second'] and second['session']['day']==mixed[2]
    assert second['session']['clock']==nq_seconds.utc_midnight(mixed[2])+1000
    trade,=second['projection']['trades']
    assert trade['entry_cursor']==4 and trade['exit_cursor']==8
    assert trade['net']==2*multiplier-2
    assert client.get(url).json()['projection']==second['projection']
    assert client.get(base).json()['sessions'][0]['closed']==1
    assert client.post(url+'/continue',json=dict(cursor=3,version=4)).status_code==409
    (tmp_path/f'{mixed[0]}.json.gz').write_bytes(b'changed')
    assert client.get(url).status_code==409


def test_auto_roll_and_unavailable_dates(local,mixed,tmp_path):
    client,_=local
    base='/api/backtesting/sessions'
    payload=dict(instrument='MNQ',auto_resolution=True,start_time='00:01')
    for extra in [dict(day='2024-09-20'),dict(day=mixed[1],comparison_charts=['ES']),dict(day=mixed[1],instrument='ES')]:
        assert client.post(base,json=payload|extra).status_code==422
    path=tmp_path/f'{mixed[2]}.json.gz'
    path.write_bytes(gzip.compress(gzip.decompress(path.read_bytes()).replace(b'NQZ4',b'NQH5')))
    s=client.post(base,json=payload|dict(day=mixed[1])).json()['session']
    assert not s['one_second']
    url=base+'/'+s['id']
    order=dict(kind='order',cursor=0,version=0,event_id=str(uuid4()),order=dict(type='market',side='buy',qty=1))
    assert client.post(url+'/action',json=order).is_success
    roll=client.post(url+'/continue',json=dict(cursor=3,version=1))
    assert roll.json()['detail']['code']=='contract_roll'
    assert client.get(url).json()['session']['day']==mixed[1]
    assert client.post(url+'/action',json=dict(kind='close_at_roll',cursor=3,version=1,event_id=str(uuid4()))).is_success
    assert client.post(url+'/continue',json=dict(cursor=3,version=2)).json()['session']['day']==mixed[2]


def test_hosted_auto_uses_private_sources_and_rejects_changed_days(tmp_path,monkeypatch,mixed):
    import hashlib
    import threading
    from io import BytesIO
    from types import SimpleNamespace
    from fastapi import FastAPI
    from fastapi.testclient import TestClient
    from core.db import Database
    from webapp import replay_archive

    archive={}
    seconds={}
    for day in mixed[::2]:
        content=(tmp_path/f'{day}.json.gz').read_bytes()
        seconds[day]=hashlib.sha256(content).hexdigest()
        archive[nq_seconds.object_key(day,seconds[day])]=content
    monkeypatch.setattr(nq_seconds,'hosted_index',lambda:seconds)
    start=nq_seconds.utc_midnight(mixed[1])
    rows=[[start+i*60000,100,101,99,100,1] for i in range(4)]
    digest,content=replay_archive.pack({'markets':{'NQ':{'contract':'NQZ4','bars':rows}}})
    archive[replay_archive.key(digest)]=content
    path=tmp_path/'minute-manifest.json'
    path.write_text(json.dumps({'days':{mixed[1]:digest},'charts':'test'}))
    reads=[]
    def get_object(*,Bucket,Key):
        assert Bucket=='private'
        reads.append(Key)
        return {'Body':BytesIO(archive[Key])}

    db=Database(str(tmp_path/'hosted.db'))
    db.init()
    app=FastAPI()
    app.state.workspaces=SimpleNamespace(workspace_lock=lambda _:threading.RLock(),database=lambda _:db,bump=lambda _:None)
    app.state.image_storage=SimpleNamespace(client=SimpleNamespace(get_object=get_object))
    member={'key':'other'}
    replay_sessions.mount(app,SimpleNamespace(local=False,replay_enabled=True,r2_ready=True,r2_bucket='private',
                                              replay_archive_manifest=str(path)),lambda:member)
    base='/api/backtesting/sessions'
    payload=dict(day=mixed[0],auto_resolution=True,instrument='MNQ',start_time='00:00:01')
    with TestClient(app,headers={'X-Primus-Replay-Wire':'columns-v1'}) as client:
        assert client.post(base,json=payload).status_code==422
        assert not reads
        member['key']='owner'
        s=client.post(base,json=payload).json()['session']
        url=base+'/'+s['id']
        for i,day in enumerate(mixed[1:]):
            result=client.post(url+'/continue',json={'cursor':3,'version':i}).json()
            assert result['session']['day']==day
            assert result['session']['one_second']==(i==1)
        assert client.get(url).is_success
        assert len(reads)==3
        seconds[mixed[0]]='0'*64
        assert client.get(url).status_code==409


def test_auto_missing_local_second_file_returns_422_not_500(local, mixed, tmp_path):
    client, _ = local
    base = '/api/backtesting/sessions'
    (tmp_path / f'{mixed[2]}.json.gz').unlink()
    s = client.post(base, json=dict(instrument='MNQ', day=mixed[1], start_time='00:01', auto_resolution=True)).json()['session']
    # Force stale manifest visibility by testing missing file directly on create/continue.
    monkey = tmp_path / 'manifest.json'
    monkey.write_text(json.dumps({'version': 1, 'dates': mixed[::2]}))
    # Restore mixed[2] absent: available_dates excludes missing files, so test a file removed after manifest lookup
    # by pointing auto_day at a date whose .json.gz disappears right before read.
    created = client.post(base, json=dict(instrument='MNQ', day=mixed[0], start_time='00:00:01', auto_resolution=True))
    assert created.status_code == 200
    (tmp_path / f'{mixed[0]}.json.gz').unlink()
    res = client.post(base, json=dict(instrument='MNQ', day=mixed[0], start_time='00:00:01', auto_resolution=True))
    assert res.status_code == 422


def test_hosted_auto_minute_day_uses_single_execution_chunk_without_compact_header(tmp_path, monkeypatch, mixed):
    import threading
    from io import BytesIO
    from types import SimpleNamespace
    from fastapi import FastAPI
    from fastapi.testclient import TestClient
    from core.db import Database
    from webapp import replay_archive

    monkeypatch.setattr(nq_seconds, 'hosted_index', lambda: {mixed[0]: 'a' * 64})
    start = nq_seconds.utc_midnight(mixed[1])
    rows = [[start + i * 60000, 100, 101, 99, 100, 1] for i in range(4)]
    digest, content = replay_archive.pack({'markets': {'NQ': {'contract': 'NQZ4', 'bars': rows}}})
    path = tmp_path / 'minute-manifest.json'
    path.write_text(json.dumps({'days': {mixed[1]: digest}, 'charts': 'missing-bundle'}))
    reads = []
    def get_object(*, Bucket, Key):
        reads.append(Key)
        return {'Body': BytesIO(content)}

    db = Database(str(tmp_path / 'hosted2.db'))
    db.init()
    app = FastAPI()
    app.state.workspaces = SimpleNamespace(workspace_lock=lambda _: threading.RLock(), database=lambda _: db, bump=lambda _: None)
    app.state.image_storage = SimpleNamespace(client=SimpleNamespace(get_object=get_object))
    member = {'key': 'owner'}
    replay_sessions.mount(app, SimpleNamespace(local=False, replay_enabled=True, r2_ready=True, r2_bucket='private',
                                              replay_archive_manifest=str(path)), lambda: member)
    # Without X-Primus-Replay-Wire header, auto_day must still use execution_history (not legacy 15-chunk history()).
    with TestClient(app) as client:
        res = client.post('/api/backtesting/sessions', json=dict(day=mixed[1], auto_resolution=True, instrument='MNQ', start_time='00:01'))
        assert res.status_code == 200
        assert reads == [replay_archive.key(digest)]


def test_auto_layout_defaults_to_one_minute_and_persists_before_chart_load(local,mixed):
    client,_=local
    base='/api/backtesting/sessions'
    response=client.post(base,json=dict(instrument='MNQ',day=mixed[0],start_time='00:00:01',
                                        auto_resolution=True,pane_count=3))
    assert response.is_success,response.text
    data=response.json()
    assert data['session']['one_second']
    assert not data['session']['comparison_charts']
    assert data['layout']['chartGroup']['paneCount']==3
    assert {data[key]['timeframe'] for key in ['layout','layout_secondary','layout_tertiary']}=={'1'}
    reopened=client.get(base+'/'+data['session']['id']).json()
    assert reopened['layout']==data['layout']


def test_hosted_auto_seconds_single_flight_deduplicates_concurrent_reads(tmp_path, monkeypatch, mixed):
    import hashlib
    import threading
    import time
    from concurrent.futures import ThreadPoolExecutor
    from io import BytesIO
    from types import SimpleNamespace
    from fastapi import FastAPI
    from fastapi.testclient import TestClient
    from core.db import Database

    content = (tmp_path / f'{mixed[0]}.json.gz').read_bytes()
    digest = hashlib.sha256(content).hexdigest()
    key = nq_seconds.object_key(mixed[0], digest)
    monkeypatch.setattr(nq_seconds, 'hosted_index', lambda: {mixed[0]: digest})
    manifest_path = tmp_path / 'minute-manifest.json'
    manifest_path.write_text(json.dumps({'days': {}, 'charts': 'test'}))

    db = Database(str(tmp_path / 'concurrent.db'))
    db.init()
    member = {'key': 'owner'}

    def make_app(reads, delay=0.0):
        def get_object(*, Bucket, Key):
            assert Bucket == 'private'
            assert Key == key
            if delay:
                time.sleep(delay)
            reads.append(Key)
            return {'Body': BytesIO(content)}

        app = FastAPI()
        app.state.workspaces = SimpleNamespace(
            workspace_lock=lambda _: threading.RLock(),
            database=lambda _: db,
            bump=lambda _: None,
        )
        app.state.image_storage = SimpleNamespace(client=SimpleNamespace(get_object=get_object))
        replay_sessions.mount(
            app,
            SimpleNamespace(
                local=False,
                replay_enabled=True,
                r2_ready=True,
                r2_bucket='private',
                replay_manifest=str(manifest_path),
                replay_archive_manifest='',
            ),
            lambda: member,
        )
        return app

    setup_reads = []
    with TestClient(make_app(setup_reads), headers={'X-Primus-Replay-Wire': 'columns-v1'}) as client:
        created = client.post(
            '/api/backtesting/sessions',
            json=dict(day=mixed[0], auto_resolution=True, instrument='MNQ', start_time='00:00:01', pane_count=3),
        )
        assert created.status_code == 200, created.text
        sid = created.json()['session']['id']

    # Cold cache on a fresh server instance: 3 concurrent chart-history pane loads must share 1 R2 read.
    cold_reads = []
    cold_app = make_app(cold_reads, delay=0.05)
    with TestClient(cold_app, headers={'X-Primus-Replay-Wire': 'columns-v1'}) as client:
        def fetch_pane(tf):
            res = client.get(f'/api/backtesting/sessions/{sid}/chart-history', params={'root': 'NQ', 'timeframe': tf, 'cursor': 3})
            assert res.status_code == 200, res.text
            return res.json()

        with ThreadPoolExecutor(max_workers=3) as pool:
            results = list(pool.map(fetch_pane, ['1', '5', '15S']))
        assert all(result['bars'] for result in results)
        assert len(cold_reads) == 1
