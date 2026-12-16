import gzip
from datetime import date
from hashlib import sha256
from io import BytesIO
from types import SimpleNamespace

from tools.import_nq_seconds import active_contract, allowed_days, dated_instrument
from webapp import nq_seconds


def test_nq_seconds_only_list_indexed_dates_and_serve_compressed_bars(tmp_path, monkeypatch):
    monkeypatch.setattr(nq_seconds, 'ARCHIVE', tmp_path)
    (tmp_path / 'manifest.json').write_text(
        '{"version":1,"dates":["2025-12-22","2025-01-06","2025-01-06","2025-01-07","2025-02-30",null]}'
    )
    raw = b'{"day":"2025-01-06","contract":"NQH5","bars":[[1736170200000,21000,21001,20999,21000.25,3]]}'
    indexed = tmp_path / '2025-01-06.json.gz'
    indexed.write_bytes(gzip.compress(raw))
    (tmp_path / '2025-01-07.json.gz').touch()
    (tmp_path / '2025-02-30.json.gz').write_bytes(gzip.compress(raw))
    # A file on disk cannot be selected unless the published index includes it.
    (tmp_path / '2025-07-01.json.gz').write_bytes(gzip.compress(raw))
    assert nq_seconds.available_dates() == ('2025-01-06',)
    data, digest = nq_seconds.read_history('2025-01-06', SimpleNamespace(local=True), None)
    assert len(digest) == 64
    assert data['markets']['NQ']['bars'][0]['close'] == 21000.25
    replacement = tmp_path / '2025-12-22.json.gz'
    replacement.write_bytes(gzip.compress(raw.replace(b'2025-01-06', b'2025-12-22')))
    assert nq_seconds.available_dates() == ('2025-01-06', '2025-12-22')
    indexed.unlink()
    assert nq_seconds.available_dates() == ('2025-12-22',)


def test_invalid_archive_manifest_leaves_optional_replay_unavailable(tmp_path, monkeypatch):
    monkeypatch.setattr(nq_seconds, 'ARCHIVE', tmp_path)
    (tmp_path / 'manifest.json').write_text('[]')
    assert nq_seconds.available_dates() == ()


def test_hosted_archive_available_only_to_owner(monkeypatch):
    monkeypatch.setattr(nq_seconds, 'hosted_index', lambda: {'2025-01-06': '0' * 64})
    config = SimpleNamespace(local=False, replay_enabled=True, r2_ready=True)
    assert nq_seconds.replay_available(config, {'key': 'owner'})
    assert not nq_seconds.replay_available(config, {'key': 'other'})


def test_hosted_second_candles_use_private_storage_and_hide_future_prices(monkeypatch):
    day = '2025-01-06'
    time = 1736170200000
    body = gzip.compress(
        b'{"day":"2025-01-06","contract":"NQH5","bars":'
        b'[[1736170200000,21000,21001,20999,21000,3],'
        b'[1736170201000,21000,21002,20999,21001,4],'
        b'[1736170204000,21001,21025,21001,21025,5]]}'
    )
    digest = sha256(body).hexdigest()
    monkeypatch.setattr(nq_seconds, 'hosted_index', lambda: {day: digest})

    def get_object(*, Bucket, Key):
        assert Bucket == 'private'
        assert Key == nq_seconds.object_key(day, digest)
        return {'Body': BytesIO(body)}

    config = SimpleNamespace(local=False, r2_bucket='private')
    storage = SimpleNamespace(client=SimpleNamespace(get_object=get_object))
    data, returned_digest = nq_seconds.read_history(day, config, storage)
    assert returned_digest == digest
    bars = data['markets']['NQ']['bars']
    window = nq_seconds.chart_window(bars, '5S', time + 1001, time + 1000, 750, None)
    assert window['bars'] == [{'time': time, 'open': 21000, 'high': 21002,
                               'low': 20999, 'close': 21001, 'volume': 7}]


def test_archive_coverage_excludes_flagged_and_empty_days(tmp_path):
    report = tmp_path / 'coverage-by-day.csv'
    report.write_text('date_utc,source,nq_outright_bars,vendor_condition,local_quality_flag\n'
                      '2025-01-06,native,42,available,\n'
                      '2025-01-07,native,42,degraded,\n'
                      '2025-01-08,native,42,available,bad timestamp\n'
                      '2025-01-09,native,0,available,\n')
    assert allowed_days(report) == {date(2025, 1, 6): 'native'}


def test_daily_history_joins_minute_context_and_only_revealed_seconds():
    midnight = nq_seconds.utc_midnight('2025-01-06')
    earlier_bucket = midnight - 2 * 60 * 60 * 1000
    older = dict(time=earlier_bucket - 86400000, open=95, high=100, low=90, close=99, volume=10)
    overnight = dict(time=earlier_bucket, open=99, high=102, low=98, close=101, volume=20)
    revealed = dict(time=midnight, open=101, high=104, low=100, close=103, volume=3)
    hidden = dict(time=midnight + 1000, open=103, high=900, low=101, close=900, volume=500)

    def previous(before, cutoff, limit, after):
        assert cutoff == midnight - 60_000
        return {'bars': [older, overnight], 'exhausted': False}

    result = nq_seconds.chart_window([revealed, hidden], '1D', midnight + 1, midnight, 100, None,
                                     minute_history=previous)
    assert result['bars'] == [older, dict(time=earlier_bucket, open=99, high=104, low=98, close=103, volume=23)]
    assert result['exhausted'] is False


def test_second_history_pages_into_an_earlier_archive_day():
    midnight = nq_seconds.utc_midnight('2025-01-06')
    old = dict(time=midnight - 60_000, open=95, high=100, low=90, close=99, volume=10)
    current = {**old, 'time': midnight}

    def read_day(day):
        assert day == '2025-01-05'
        return [old]

    result = nq_seconds.chart_window([current], '1S', midnight, midnight, 10, None,
                                     archive_days=['2025-01-05', '2025-01-06', '2025-01-07'], read_day=read_day)
    assert result['bars'] == [old]


def test_contract_changes_only_at_roll_and_dated_mapping_end_is_exclusive():
    sunday = date(2026, 3, 15)
    monday = date(2026, 3, 16)
    assert active_contract(sunday) == 'NQH6'
    assert active_contract(monday) == 'NQM6'
    mappings = {'NQH6': [{'symbol': '123', 'start_date': sunday, 'end_date': monday}]}
    assert dated_instrument(mappings, sunday, 'NQH6') == 123
    assert dated_instrument(mappings, monday, 'NQH6') is None


def test_seconds_only_tail_joins_prior_minutes_without_duplicating_ny_bucket():
    current = nq_seconds.utc_midnight('2026-11-03')
    day = current - 86400000
    def bar(t,price):
        return dict(time=t,open=price,high=price,low=price,close=price,volume=3)
    def prior(before,cutoff,limit,after):
        assert cutoff == day - 60000
        return {'bars':[bar(day-2*3600000,98)]}
    result=nq_seconds.chart_window([bar(current,101),bar(current+1000,999)],'1D',
        current+1,current,20,None,minute_history=prior,supplemental_days=['2026-11-02'],
        read_minutes=lambda _: [bar(day,99),bar(current-3600000,100)])
    assert [(r['open'],r['close'],r['volume']) for r in result['bars']]==[(98,99,6),(100,101,6)]
