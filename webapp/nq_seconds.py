"""Read-only local NQ one-second replay index."""
import json
import os
from datetime import date
from functools import lru_cache
from pathlib import Path
from stat import S_ISREG

from fastapi import Depends, HTTPException
from fastapi.responses import FileResponse

ARCHIVE = Path(__file__).resolve().parents[1] / 'data/private/nq-1s'


def _has_data(entry):
    try:
        info = entry.stat()
        return S_ISREG(info.st_mode) and info.st_size > 0
    except OSError:
        return False


@lru_cache(maxsize=4)
def _dates(path, modified_ns, directory_modified_ns):
    index = json.loads(path.read_text())
    if not isinstance(index, dict) or index.get('version') != 1 or not isinstance(index.get('dates'), list):
        return ()
    with os.scandir(path.parent) as entries:
        files = {entry.name.removesuffix('.json.gz') for entry in entries
                 if entry.name.endswith('.json.gz') and _has_data(entry)}
    dates = set()
    for day in index['dates']:
        if not isinstance(day, str) or day not in files:
            continue
        try:
            if date.fromisoformat(day).isoformat() == day:
                dates.add(day)
        except ValueError:
            continue
    return tuple(sorted(dates))


def available_dates():
    path = ARCHIVE / 'manifest.json'
    try:
        return _dates(path, path.stat().st_mtime_ns, path.parent.stat().st_mtime_ns)
    except (OSError, ValueError):
        return ()


def mount(app, config, workspace):
    if not config.local:
        return

    @app.get('/api/backtesting/nq-1s/dates')
    def dates(member=Depends(workspace)):
        return {'dates': available_dates()}

    @app.get('/api/backtesting/nq-1s/day/{day}')
    def candles(day: date, member=Depends(workspace)):
        key = day.isoformat()
        path = ARCHIVE / f'{key}.json.gz'
        if key not in available_dates() or not _has_data(path):
            raise HTTPException(404, 'No NQ one-second data is available on this date.')
        return FileResponse(path, media_type='application/json',
                            headers={'Content-Encoding': 'gzip', 'Cache-Control': 'private, no-store'})
