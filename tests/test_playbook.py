from core.registry import COACH_PROVIDERS
from extensions import ai_coach
from webapp import journal_replay, playbook
from tests.test_daily_journal import draft, login, picture  # noqa: F401

URL = '/api/personal-playbook'


def test_playbook_private_default_and_saved_empty_override(draft, tmp_path, monkeypatch):
    client, _, state = draft
    path = tmp_path / 'test.json'
    path.write_text('{"setups":[{"id":"alpha","title":"Test model"}]}')
    monkeypatch.setattr(playbook, 'OWNER_FILE', path)
    assert client.get(URL).status_code == 401
    login(client, state)
    first = client.get(URL).json()
    assert first['book']['setups'][0]['title'] == 'Test model'
    assert client.get(URL+'/setups').json() == [{'id': 'alpha', 'title': 'Test model'}]
    assert client.put(URL, json={'book': {}, 'revision': 0}).status_code == 200
    assert client.put(URL, json={'book': {}, 'revision': 0}).status_code == 409
    assert client.get(URL).json()['book']['setups'] == []
    assert client.put(URL, json={'book': first['book'], 'revision': 1}).status_code == 200
    client.put('/api/journal/2026-05-04', json={'lesson': 'Private owner lesson'})
    client.post('/api/logout')
    login(client, state, 'other@example.com', 'other-user')
    assert client.get(URL).json()['book'] == playbook.Book().model_dump()
    assert client.get(URL+'/setups').json() == []
    assert client.get(URL+'/review?start=2026-01-01&end=2026-12-31').json()['lessons'] == []
    assert client.put(URL, json={'book': {}, 'revision': 0, 'key': 'owner'}).status_code == 422
    assert client.put(URL, json={'revision': 0, 'book': {'plan': [{'id': 'a', 'title': 'Other'}]}}).is_success
    client.post('/api/logout')
    login(client, state)
    assert client.get(URL).json()['book'] == first['book']


def test_playbook_validation_and_review(draft, monkeypatch, tmp_path):
    client, _, state = draft
    monkeypatch.setattr(playbook, 'OWNER_FILE', tmp_path/'absent.json')
    login(client, state)
    invalid = [{'goals': {'exit_followed': 101}}, {'setups': [{'id': 'a', 'title': 'A'}]*2},
               {'frames': [{'id': 'a'}]}, {'plan': [{'id': 'x', 'title': '  '}]}]
    for book in invalid:
        assert client.put(URL, json={'book': book, 'revision': 0}).status_code == 422
    path = '/api/journal/2026-05-05'
    t = {'id': 'a'*32, 'playbook_setup': 'test', 'waited_confirmation': 'No', 'stop_placed': 'Yes'}
    assert client.put(path, json={'trades': [{**t, 'exit_followed': 'Maybe'}]}).status_code == 422
    row = client.put(path, json={'plan': 'Original', 'lesson': 'Review this', 'plan_followed': 'Partly',
        'trades': [t, {'id':'b'*32}, {**t, 'id':'c'*32, 'source':'backtest'}]}).json()
    assert row['trades'][0]['playbook_setup'] == 'test'
    client.put(path, json={'lesson': 'Current lesson'})
    assert client.put(path, json={'plan': 'New plan', 'previously_saved': True,
        'expected_versions': {'plan': row['field_versions']['plan']}}).json()['lesson'] == 'Current lesson'
    assert client.put(path, json={'plan': 'Old edit', 'previously_saved': True,
        'expected_versions': {'plan': row['field_versions']['plan']}}).status_code == 409
    review = URL + '/review?start=2026-01-01&end=2026-12-31'
    data = client.get(review).json()
    assert [t['id'] for t in data['trades']] == ['a'*32, 'b'*32]
    assert data['metrics']['stop_placed'] == {'eligible': 2, 'answered': 1, 'yes': 1}
    assert data['metrics']['waited_confirmation']['yes'] == 0
    assert data['metrics']['exit_followed']['answered'] == 0
    assert data['metrics']['plan_followed'] == {'eligible': 1, 'answered': 1, 'yes': 0}
    assert data['lessons'] == [{'day': '2026-05-05', 'text': 'Current lesson'}]
    assert len(client.get(review + '&setup=test').json()['trades']) == 1
    assert not client.get(review + '&setup=none').json()['lessons']
    assert client.get(URL + '/review?start=2026-01-01&end=2028-01-01').status_code == 422
    other = '/api/journal/2026-05-06'
    client.put(other, json={'trades': [dict(t, source='backtest')], 'lesson':'Replay note', 'plan_followed':'Yes'})
    data = client.get(review).json()
    assert data['metrics']['plan_followed']['eligible'] == 1
    assert data['lessons'][0]['text'] == 'Replay note'
    assert len(client.get(review + '&setup=test').json()['lessons']) == 1
    client.delete(other)
    client.delete(path)
    assert not client.get(review).json()['lessons']


def test_playbook_gap_and_site_routing(draft):
    client, _, state = draft
    login(client, state)
    response = client.get('/playbook')
    assert response.status_code == 200
    assert 'primus-site-preview' in response.text
    path = URL+'/gap'
    expected = ['100', '100.0025', '100.005', '100.0075', '100.01']
    for a, b in [(100, 100.01), (100.01, 100)]:
        assert client.post(path, json={'close': a, 'opening': b}).json() == expected
    assert client.post(path, json={'close': 10, 'opening': 10}).json() == []
    assert client.post(path, json={'close': 0, 'opening': 10}).status_code == 422


def test_playbook_live_broker_replay_and_mixed_no_trade_day(draft, monkeypatch, tmp_path):
    client, app, state = draft
    monkeypatch.setattr(playbook, 'OWNER_FILE', tmp_path / 'absent.json')
    login(client, state)
    # Seed a live broker execution replay record so replay_id is valid on a live card.
    replay_id = 'f' * 32
    db = app.state.workspaces.database('owner')
    db.set_setting(journal_replay.KEY, {
        replay_id: {'id': replay_id, 'symbol': 'NQ', 'provider': 'projectx', 'executions': []},
    })
    assert client.put('/api/journal/2026-06-10', json={
        'plan_followed': 'Yes',
        'trades': [{
            'id': '1' * 32, 'symbol': 'NQ', 'source': 'manual', 'replay_id': replay_id,
            'playbook_setup': 'ny-sweep', 'net_pnl': 400, 'risk_amount': 200,
            'waited_confirmation': 'Yes', 'stop_placed': 'Yes',
            'risk_respected': 'Yes', 'exit_followed': 'Yes',
        }],
    }).status_code == 200
    # Mixed day: explicit no-trade live session alongside a backtest card still counts plan_followed.
    assert client.put('/api/journal/2026-06-11', json={
        'traded_today': 'No', 'no_trade_plan': True, 'plan_followed': 'Yes',
        'trades': [{'id': '2' * 32, 'symbol': 'NQ', 'source': 'backtest'}],
    }).status_code == 200

    data = client.get(URL + '/review?start=2026-06-01&end=2026-06-30').json()
    assert [t['id'] for t in data['trades']] == ['1' * 32]
    assert data['trades'][0]['realised_r'] == 2.0
    assert data['trades'][0]['disciplined'] is True
    assert data['metrics']['plan_followed'] == {'eligible': 2, 'answered': 2, 'yes': 2}


def test_playbook_discipline_impact_scorecard_custom_checks_and_deltas(draft, monkeypatch, tmp_path):
    client, _, state = draft
    monkeypatch.setattr(playbook, 'OWNER_FILE', tmp_path / 'absent.json')
    login(client, state)
    book_payload = {
        'hero': {'title': 'Trade the reaction', 'body': 'Patience first.'},
        'setups': [{
            'id': 'ny-open', 'title': 'NY Open Sweep', 'lab_strategy': 'Sweep MSS',
            'checklist': ['HTF level swept', '1m MSS'],
        }],
        'checks': [{'id': 'no-chase', 'label': 'Did not chase candle', 'goal': 90}],
    }
    assert client.put(URL, json={'revision': 0, 'book': book_payload}).status_code == 200

    meta = client.get(URL + '/journal-meta').json()
    assert meta['setups'][0]['lab_strategy'] == 'Sweep MSS'
    assert meta['setups'][0]['checklist'] == ['HTF level swept', '1m MSS']
    assert meta['checks'][0]['id'] == 'no-chase'

    # Prior period trade (April) for period-over-period delta check.
    assert client.put('/api/journal/2026-04-15', json={
        'plan_followed': 'No',
        'trades': [{
            'id': 'a' * 32, 'symbol': 'NQ', 'playbook_setup': 'ny-open',
            'net_pnl': -100, 'risk_amount': 100,
            'waited_confirmation': 'No', 'stop_placed': 'Yes',
            'risk_respected': 'Yes', 'exit_followed': 'Yes',
            'playbook_checks': {'no-chase': 'No'},
        }],
    }).status_code == 200

    # Current period trades (May): one disciplined winner (+3R), one rule-break loser (-1R).
    assert client.put('/api/journal/2026-05-10', json={
        'plan_followed': 'Yes',
        'trades': [
            {
                'id': 'b' * 32, 'symbol': 'NQ', 'playbook_setup': 'ny-open',
                'net_pnl': 600, 'risk_amount': 200,
                'waited_confirmation': 'Yes', 'stop_placed': 'Yes',
                'risk_respected': 'Yes', 'exit_followed': 'Yes',
                'playbook_checks': {'no-chase': 'Yes'},
                'playbook_confluence': ['HTF level swept', '1m MSS'],
            },
            {
                'id': 'c' * 32, 'symbol': 'NQ', 'playbook_setup': 'ny-open',
                'net_pnl': -200, 'risk_amount': 200,
                'waited_confirmation': 'No', 'stop_placed': 'Yes',
                'risk_respected': 'Yes', 'exit_followed': 'No',
                'playbook_checks': {'no-chase': 'No'},
            },
        ],
    }).status_code == 200

    rev = client.get(URL + '/review?start=2026-05-01&end=2026-05-31').json()
    assert rev['discipline_impact']['disciplined']['trades'] == 1
    assert rev['discipline_impact']['disciplined']['net_pnl'] == 600.0
    assert rev['discipline_impact']['disciplined']['avg_r'] == 3.0
    assert rev['discipline_impact']['disciplined']['win_rate'] == 100.0
    assert rev['discipline_impact']['broken']['trades'] == 1
    assert rev['discipline_impact']['broken']['net_pnl'] == -200.0
    assert rev['discipline_impact']['broken']['avg_r'] == -1.0
    assert rev['discipline_impact']['broken']['win_rate'] == 0.0
    assert rev['rule_cost']['waited_confirmation']['yes_avg_r'] == 3.0
    assert rev['rule_cost']['waited_confirmation']['no_avg_r'] == -1.0
    assert rev['custom_metrics']['no-chase'] == {'eligible': 2, 'answered': 2, 'yes': 1}
    assert rev['previous_metrics']['waited_confirmation'] == {'eligible': 1, 'answered': 1, 'yes': 0}
    assert len(rev['setup_scorecard']) == 1
    assert rev['setup_scorecard'][0]['id'] == 'ny-open'
    assert rev['setup_scorecard'][0]['net_pnl'] == 400.0
    assert rev['setup_scorecard'][0]['win_rate'] == 50.0
    assert rev['setup_scorecard'][0]['top_leak'] in ('waited_confirmation', 'exit_followed', 'no-chase')


def test_playbook_setup_images_upload_promote_delete_and_isolation(draft, monkeypatch, tmp_path):
    client, app, state = draft
    monkeypatch.setattr(playbook, 'OWNER_FILE', tmp_path / 'absent.json')
    login(client, state)
    assert client.put(URL, json={
        'revision': 0,
        'book': {'setups': [{'id': 'sweep', 'title': 'NY Sweep'}]},
    }).status_code == 200

    # Reject injecting unowned image IDs via PUT.
    assert client.put(URL, json={
        'revision': 1,
        'book': {'setups': [{'id': 'sweep', 'title': 'NY Sweep', 'images': [{'id': 'e' * 32}]}]},
    }).status_code == 422

    # Direct upload compresses to WebP and proxies back securely.
    up = client.post(
        URL + '/setups/sweep/images',
        files={'file': ('chart.png', picture(), 'image/png')},
        data={'caption': 'Textbook sweep', 'kind': 'example'},
    )
    assert up.status_code == 200
    img_id = up.json()['image']['id']
    assert up.json()['revision'] == 2
    img_resp = client.get(URL + f'/images/{img_id}')
    assert img_resp.status_code == 200
    assert img_resp.headers['content-type'] == 'image/webp'
    assert img_resp.content.startswith(b'RIFF')

    # Promote a Journal screenshot into the Playbook setup as an independent copy.
    assert client.put('/api/journal/2026-07-01', json={'notes': 'Chart day'}).status_code == 200
    j_up = client.post('/api/journal/2026-07-01/images', files={'file': ('j.png', picture(), 'image/png')})
    assert j_up.status_code == 200
    j_img_id = j_up.json()['images'][0]['id']
    promoted = client.post(
        URL + '/setups/sweep/images/from-journal',
        json={'day': '2026-07-01', 'image_id': j_img_id, 'caption': 'Real fill', 'kind': 'invalidation'},
    )
    assert promoted.status_code == 200
    p_id = promoted.json()['image']['id']
    assert p_id != j_img_id
    assert client.get(URL + f'/images/{p_id}').status_code == 200

    # Another member cannot read owner's setup screenshots.
    client.post('/api/logout')
    login(client, state, 'other@example.com', 'other-sub')
    assert client.get(URL + f'/images/{img_id}').status_code == 404

    # Owner deletes one image and verifies file cleanup.
    client.post('/api/logout')
    login(client, state)
    local_file = app.state.image_storage.playbook_local_path('owner', img_id)
    assert local_file.is_file()
    deleted = client.delete(URL + f'/setups/sweep/images/{img_id}')
    assert deleted.status_code == 200
    assert not local_file.is_file()
    assert client.get(URL + f'/images/{img_id}').status_code == 404


def test_playbook_coach_context_fed_to_primax(draft, monkeypatch, tmp_path):
    client, _, state = draft
    monkeypatch.setattr(playbook, 'OWNER_FILE', tmp_path / 'absent.json')
    captured = []
    monkeypatch.setitem(COACH_PROVIDERS, ai_coach.NAME, lambda brief: (captured.append(brief), '### Audit')[1])
    monkeypatch.setattr('webapp.app.load_extensions', lambda folder: {})

    login(client, state)
    assert client.put(URL, json={
        'revision': 0,
        'book': {
            'hero': {'title': 'Patience pays'},
            'setups': [{
                'id': 'sweep', 'title': 'NY Open Sweep',
                'trigger': 'Wait for 1m displacement close',
                'invalidation': 'Close beyond sweep wick',
            }],
        },
    }).status_code == 200
    assert client.put('/api/journal/2026-08-03', json={
        'plan_followed': 'No',
        'trades': [{
            'id': '9' * 32, 'symbol': 'NQ', 'playbook_setup': 'sweep',
            'waited_confirmation': 'No', 'stop_placed': 'Yes',
        }],
    }).status_code == 200

    res = client.post('/api/journal/coach?day=2026-08-03', json={'question': 'Audit my execution'})
    assert res.status_code == 200
    ctx = captured[0]['playbook_context']
    assert ctx['day_plan_followed'] == 'No'
    assert ctx['matched_setups'][0]['title'] == 'NY Open Sweep'
    assert ctx['matched_setups'][0]['trigger'] == 'Wait for 1m displacement close'
    assert ctx['trade_playbook_audits'][0]['checks']['Waited for confirmation'] == 'No'


def test_review_uses_journal_accounts_and_dated_risk(draft):
    client, _, state = draft
    login(client, state)
    ids = []
    for name, status in [('one', 'blown'), ('two', 'active')]:
        row = client.post('/api/journal-accounts', json={
            'name': name, 'account_type': 'Eval', 'starting_balance': 50000, 'status': status,
            'fee_paid': 50, 'closed_at': '2026-05-12' if status == 'blown' else None})
        assert row.status_code == 201
        ids.append(row.json()['id'])
    limits = [{'account_id': ids[0], 'day': '2026-05-01', 'amount': 100},
              {'account_id': ids[0], 'day': '2026-05-06', 'amount': 200}]
    assert client.put(URL, json={'revision': 0, 'book': {'risk_limits': limits}}).is_success
    for i, accounts in enumerate([ids, ids[:1], ids[1:]], 5):
        card = {'id': str(i)*32, 'account_ids': accounts, 'risk_amount': 150, 'net_pnl': -10,
                'waited_confirmation': 'No'}
        assert client.put(f'/api/journal/2026-05-0{i}', json={'lesson': str(i), 'trades': [card]}).is_success
    url = URL + '/review?start=2026-05-01&end=2026-05-31'
    all_data = client.get(url).json()
    assert all_data['performance']['net'] == -30
    assert all_data['performance']['checked'] == 1
    first = client.get(url + f'&account_id={ids[0]}').json()
    assert first['portfolio']['failed'] == 1 and first['portfolio']['net'] == -50
    assert first['performance']['checked'] == 2 and first['performance']['within'] == 1
    assert first['performance']['drawdown'] == 15  # half the shared loss plus the individual loss
    assert first['insights'][0]['title'] == 'Early entries'
    assert [l['text'] for l in first['lessons']] == ['6', '5']
    second = client.get(url + f'&account_id={ids[1]}').json()
    assert second['performance']['checked'] == 0
    assert second['portfolio']['failed'] == 0
    assert [l['text'] for l in second['lessons']] == ['7', '5']


def test_prop_drawdown_journal_and_kpis(draft):
    client, _, state = draft
    login(client, state)
    ids = []
    for mode in ('static', 'trailing', 'daily', 'personal'):
        resp = client.post('/api/journal-accounts', json={
            'name': mode, 'starting_balance': 1000, 'account_type': 'Personal' if mode == 'personal' else 'Eval',
            'drawdown': {'mode': 'trailing' if mode == 'personal' else mode, 'amount': 100}})
        assert resp.status_code == 201
        ids.append(resp.json()['id'])

    def status():
        return {a['name']: a for a in client.get('/api/journal-accounts').json()}

    def record(day, amounts):
        cards = [{'id': f'{day*10+i:032x}', 'time': f'10:0{i}', 'account_ids': ids, 'net_pnl': net}
                 for i, net in enumerate(amounts)]
        assert client.put(f'/api/journal/2026-01-0{day}', json={'trades': cards}).is_success

    record(1, [800, -400])
    assert status()['trailing']['status'] == 'active'
    record(2, [-4, 100])
    a = status()
    assert a['trailing']['status'] == 'blown'
    assert a['trailing']['closed_at'] == '2026-01-02'
    assert a['trailing']['drawdown']['floor'] == 1100
    assert a['daily']['drawdown']['floor'] == 1024
    assert a['static']['drawdown']['floor'] == 900
    record(3, [-1000])
    a = status()
    assert a['static']['status'] == a['daily']['status'] == 'blown'
    assert a['personal']['status'] == 'active' and 'drawdown' not in a['personal']
    summary = client.get(URL + '/review?start=2026-01-01&end=2026-01-31').json()
    assert summary['portfolio']['failed'] == 3
    assert summary['drawdowns'][str(ids[1])]['auto']
    assert client.delete('/api/journal/2026-01-03').is_success
    assert status()['static']['status'] == 'active'
