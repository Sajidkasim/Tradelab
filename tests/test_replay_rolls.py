import sqlite3
from datetime import datetime, timezone

from webapp import replay_rolls


def _ms(iso):
    return int(datetime.fromisoformat(iso).replace(tzinfo=timezone.utc).timestamp() * 1000)


def test_extract_index_rolls_separates_clean_weekday_spreads_from_weekend_gaps(tmp_path):
    db_path = tmp_path / 'replay-index.db'
    con = sqlite3.connect(str(db_path))
    con.execute('CREATE TABLE active_contracts (day TEXT, root TEXT, symbol TEXT)')
    con.execute('CREATE TABLE bars (day TEXT, symbol TEXT, time INTEGER, open REAL, high REAL, low REAL, close REAL, volume REAL)')
    con.executemany(
        'INSERT INTO active_contracts VALUES (?, ?, ?)',
        [
            ('2025-12-12', 'NQ', 'NQU5'),
            ('2025-12-14', 'NQ', 'NQZ5'),  # weekend roll (~49h gap)
            ('2025-12-15', 'NQ', 'NQZ5'),
            ('2025-12-16', 'NQ', 'NQH6'),  # clean 1-minute roll
        ],
    )
    con.executemany(
        'INSERT INTO bars VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
        [
            ('2025-12-12', 'NQU5', _ms('2025-12-12T21:59:00'), 25000, 25010, 24990, 25000.0, 10),
            ('2025-12-14', 'NQZ5', _ms('2025-12-14T23:00:00'), 25150.0, 25160, 25140, 25155.0, 10),
            ('2025-12-15', 'NQZ5', _ms('2025-12-15T23:59:00'), 25060, 25065, 25050, 25058.25, 10),
            ('2025-12-16', 'NQH6', _ms('2025-12-16T00:00:00'), 25307.25, 25317.5, 25305, 25307.25, 10),
        ],
    )
    con.commit()
    con.close()

    rolls = replay_rolls.extract_index_rolls(db_path)
    assert len(rolls['NQ']) == 2
    assert rolls['NQ'][0] == {
        'day': '2025-12-14',
        'time': _ms('2025-12-14T23:00:00'),
        'from': 'NQU5',
        'to': 'NQZ5',
        'gap': None,
    }
    assert rolls['NQ'][1] == {
        'day': '2025-12-16',
        'time': _ms('2025-12-16T00:00:00'),
        'from': 'NQZ5',
        'to': 'NQH6',
        'gap': 249.0,
    }

    # session_rolls must never reveal rolls after the loaded session bars.
    before_roll = {'markets': {'NQ': {'bars': [{'time': _ms('2025-12-15T23:59:00')}]}}}
    filtered = replay_rolls.session_rolls(before_roll, db_path, local=True)
    assert [r['to'] for r in filtered['NQ']] == ['NQZ5']

    on_roll = {'markets': {'NQ': {'bars': [{'time': _ms('2025-12-16T00:23:00')}]}}}
    filtered_on = replay_rolls.session_rolls(on_roll, db_path, local=True)
    assert [r['to'] for r in filtered_on['NQ']] == ['NQZ5', 'NQH6']


def test_hosted_contract_rolls_json_contains_dec_2025_roll():
    rolls = replay_rolls.hosted_rolls()
    assert 'NQ' in rolls and 'ES' in rolls
    dec = next(item for item in rolls['NQ'] if item['day'] == '2025-12-16')
    assert dec['from'] == 'NQZ5'
    assert dec['to'] == 'NQH6'
    assert dec['gap'] == 249.0


def test_empty_index_file_returns_empty_rolls(tmp_path):
    empty = tmp_path / 'replay-index.db'
    empty.write_bytes(b'')
    data = {'markets': {'NQ': {'bars': [{'time': _ms('2025-12-16T00:23:00')}]}}}
    assert replay_rolls.session_rolls(data, empty, local=True) == {}
