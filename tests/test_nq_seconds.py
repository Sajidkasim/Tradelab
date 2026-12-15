import gzip
from datetime import date
from types import SimpleNamespace

from fastapi import FastAPI, HTTPException
from fastapi.testclient import TestClient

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
    app = FastAPI()
    nq_seconds.mount(app, SimpleNamespace(local=True), lambda: {'key': 'owner'})
    with TestClient(app) as client:
        assert client.get('/api/backtesting/nq-1s/dates').json() == {'dates': ['2025-01-06']}
        response = client.get('/api/backtesting/nq-1s/day/2025-01-06')
        assert response.content == raw
        assert response.headers['content-encoding'] == 'gzip'
        assert response.headers['cache-control'] == 'private, no-store'
        assert client.get('/api/backtesting/nq-1s/day/2025-01-07').status_code == 404
        assert client.get('/api/backtesting/nq-1s/day/2025-07-01').status_code == 404
        assert client.get('/api/backtesting/nq-1s/day/2025-12-22').status_code == 404
        replacement = tmp_path / '2025-12-22.json.gz'
        replacement.write_bytes(gzip.compress(raw.replace(b'2025-01-06', b'2025-12-22')))
        assert client.get('/api/backtesting/nq-1s/dates').json() == {'dates': ['2025-01-06', '2025-12-22']}
        indexed.unlink()
        assert client.get('/api/backtesting/nq-1s/dates').json() == {'dates': ['2025-12-22']}


def test_invalid_archive_manifest_leaves_optional_replay_unavailable(tmp_path, monkeypatch):
    monkeypatch.setattr(nq_seconds, 'ARCHIVE', tmp_path)
    (tmp_path / 'manifest.json').write_text('[]')
    assert nq_seconds.available_dates() == ()


def test_nq_seconds_routes_are_private_and_local():
    def locked():
        raise HTTPException(401)

    app = FastAPI()
    nq_seconds.mount(app, SimpleNamespace(local=True), locked)
    assert TestClient(app).get('/api/backtesting/nq-1s/dates').status_code == 401
    assert TestClient(app).get('/api/backtesting/nq-1s/day/2025-01-06').status_code == 401
    app = FastAPI()
    nq_seconds.mount(app, SimpleNamespace(local=False), lambda: {})
    assert TestClient(app).get('/api/backtesting/nq-1s/dates').status_code == 404
    assert TestClient(app).get('/api/backtesting/nq-1s/day/2025-01-06').status_code == 404


def test_archive_coverage_excludes_flagged_and_empty_days(tmp_path):
    report = tmp_path / 'coverage-by-day.csv'
    report.write_text('date_utc,source,nq_outright_bars,vendor_condition,local_quality_flag\n'
                      '2025-01-06,native,42,available,\n'
                      '2025-01-07,native,42,degraded,\n'
                      '2025-01-08,native,42,available,bad timestamp\n'
                      '2025-01-09,native,0,available,\n')
    assert allowed_days(report) == {date(2025, 1, 6): 'native'}


def test_contract_changes_only_at_roll_and_dated_mapping_end_is_exclusive():
    sunday = date(2026, 3, 15)
    monday = date(2026, 3, 16)
    assert active_contract(sunday) == 'NQH6'
    assert active_contract(monday) == 'NQM6'
    mappings = {'NQH6': [{'symbol': '123', 'start_date': sunday, 'end_date': monday}]}
    assert dated_instrument(mappings, sunday, 'NQH6') == 123
    assert dated_instrument(mappings, monday, 'NQH6') is None
