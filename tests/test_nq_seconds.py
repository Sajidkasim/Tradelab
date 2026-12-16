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


def test_supplemental_daily_candle_is_not_truncated_when_before_is_pre_midnight():
    # NY 1D session opens at 22:00 UTC in November (EST). Paging with before=23:00 UTC
    # on Nov 5 must still include Nov 6's post-midnight bars for the Nov 5 22:00 daily candle.
    nov5 = nq_seconds.utc_midnight('2026-11-05')
    nov6 = nq_seconds.utc_midnight('2026-11-06')
    nov7 = nq_seconds.utc_midnight('2026-11-07')
    def bar(t, price):
        return dict(time=t, open=price, high=price, low=price, close=price, volume=2)
    by_day = {
        '2026-11-05': [bar(nov5 + 22 * 3600_000, 100)],
        '2026-11-06': [bar(nov6 + 3600_000, 105), bar(nov6 + 22 * 3600_000, 999)],
    }
    result = nq_seconds.chart_window(
        [bar(nov7, 110)], '1D', nov5 + 23 * 3600_000, nov7, 10, None,
        minute_history=lambda before, cutoff, limit, after: {'bars': [], 'exhausted': True},
        supplemental_days=['2026-11-05', '2026-11-06'],
        read_minutes=lambda day: by_day[day],
    )
    assert len(result['bars']) == 1
    assert result['bars'][0] == {'time': nov5 + 22 * 3600_000, 'open': 100, 'high': 105, 'low': 100, 'close': 105, 'volume': 4}


def test_supplemental_after_reads_forward_without_scanning_later_days():
    days = ['2026-11-02', '2026-11-03', '2026-11-04', '2026-11-05']
    current = nq_seconds.utc_midnight('2026-11-06')
    reads = []
    def read_minutes(day):
        reads.append(day)
        start = nq_seconds.utc_midnight(day)
        return [dict(time=start + i * 60_000, open=100, high=101, low=99, close=100, volume=1) for i in range(10)]
    after = nq_seconds.utc_midnight('2026-11-02') + 2 * 60_000
    result = nq_seconds.chart_window(
        [dict(time=current, open=100, high=101, low=99, close=100, volume=1)], '1',
        current + 1, current, 5, after,
        minute_history=lambda *_: {'bars': [], 'exhausted': True},
        supplemental_days=days, read_minutes=read_minutes,
    )
    assert reads == ['2026-11-02']
    assert len(result['bars']) == 5
    assert result['exhausted'] is False


def test_second_history_does_not_bridge_multi_week_missing_seconds_gap():
    aug1 = nq_seconds.utc_midnight('2025-08-01')
    june30 = nq_seconds.utc_midnight('2025-06-30')
    called = []
    def read_day(day):
        called.append(day)
        return [dict(time=june30, open=100, high=101, low=99, close=100, volume=1)]
    current = dict(time=aug1, open=200, high=201, low=199, close=200, volume=1)
    result = nq_seconds.chart_window(
        [current], '1S', aug1 + 1, aug1, 10, None,
        archive_days=['2025-06-30', '2025-08-01'], read_day=read_day,
    )
    assert called == []
    assert result['bars'] == [current]


def test_read_minute_bars_aggregates_raw_seconds_without_intermediate_dicts(tmp_path, monkeypatch):
    monkeypatch.setattr(nq_seconds, 'ARCHIVE', tmp_path)
    day = '2025-01-06'
    (tmp_path / 'manifest.json').write_text('{"version":1,"dates":["2025-01-06"]}')
    t0 = nq_seconds.utc_midnight(day)
    raw = (f'{{"day":"{day}","contract":"NQH5","bars":'
           f'[[{t0},100,103,99,102,4],[{t0+1000},102,105,101,104,6],[{t0+60000},104,106,103,105,3]]}}').encode()
    (tmp_path / f'{day}.json.gz').write_bytes(gzip.compress(raw))
    bars, digest = nq_seconds.read_minute_bars(day, SimpleNamespace(local=True), None)
    assert len(digest) == 64
    assert bars == [
        {'time': t0, 'open': 100, 'high': 105, 'low': 99, 'close': 104, 'volume': 10},
        {'time': t0 + 60000, 'open': 104, 'high': 106, 'low': 103, 'close': 105, 'volume': 3},
    ]
