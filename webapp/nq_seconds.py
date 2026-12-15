"""Read-only local NQ one-second replay index."""
import json
from datetime import date
from functools import lru_cache
from pathlib import Path

from fastapi import Depends, HTTPException
from fastapi.responses import FileResponse

ARCHIVE = Path(__file__).resolve().parents[1] / 'data/private/nq-1s'


@lru_cache(maxsize=4)
def _dates(path, modified_ns):
    index = json.loads(path.read_text())
    if index.get('version') != 1:
        return ()
    return tuple(day for day in index['dates'] if date.fromisoformat(day).isoformat() == day)


def available_dates():
    path = ARCHIVE / 'manifest.json'
    try:
        return _dates(path, path.stat().st_mtime_ns)
    except (OSError, ValueError, KeyError, TypeError):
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
        if key not in available_dates() or not path.is_file():
            raise HTTPException(404, 'No NQ one-second data is available on this date.')
        return FileResponse(path, media_type='application/json',
                            headers={'Content-Encoding': 'gzip', 'Cache-Control': 'private, no-store'})
