from webapp import playbook
from tests.test_daily_journal import draft, login  # noqa: F401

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
