"""Read-only futures contract rollover metadata for chart annotations.

Roll metadata is purely informational for the chart UI and never alters
execution candles, replay digests, or simulated fill prices.
"""
from functools import lru_cache
import json
from pathlib import Path
import sqlite3

from .replay_index import index_connection

ROLLS_PATH = Path(__file__).with_name('replay_contract_rolls.json')
FUTURES_ROOTS = ('NQ', 'ES')
MAX_CLEAN_SPREAD_GAP_MS = 120_000


def extract_index_rolls(index_path):
    """Return sorted rollover boundaries for each futures root in replay-index.db."""
    result = {}
    try:
        with index_connection(Path(index_path)) as con:
            for root in FUTURES_ROOTS:
                rows = con.execute(
                    'SELECT day, symbol FROM active_contracts WHERE root=? ORDER BY day',
                    (root,),
                ).fetchall()
                rolls = []
                previous = None
                for day, symbol in rows:
                    if previous and previous[1] != symbol:
                        prev_bar = con.execute(
                            'SELECT time, close FROM bars WHERE day=? AND symbol=? ORDER BY time DESC LIMIT 1',
                            previous,
                        ).fetchone()
                        next_bar = con.execute(
                            'SELECT time, open FROM bars WHERE day=? AND symbol=? ORDER BY time ASC LIMIT 1',
                            (day, symbol),
                        ).fetchone()
                        if next_bar:
                            gap = None
                            if prev_bar and 0 < (next_bar[0] - prev_bar[0]) <= MAX_CLEAN_SPREAD_GAP_MS:
                                gap = round(float(next_bar[1]) - float(prev_bar[1]), 2)
                            rolls.append({
                                'day': day,
                                'time': int(next_bar[0]),
                                'from': previous[1],
                                'to': symbol,
                                'gap': gap,
                            })
                    previous = (day, symbol)
                if rolls:
                    result[root] = rolls
    except (sqlite3.Error, OSError):
        return {}
    return result


@lru_cache(maxsize=2)
def _indexed_rolls(path, stamp):
    return extract_index_rolls(path)


@lru_cache(maxsize=1)
def hosted_rolls():
    try:
        raw = json.loads(ROLLS_PATH.read_text())
    except (OSError, ValueError):
        return {}
    if not isinstance(raw, dict):
        return {}
    return {
        root: tuple(items)
        for root, items in raw.items()
        if root in FUTURES_ROOTS and isinstance(items, list)
    }


def session_rolls(data, index_path, local):
    """Filter rollover metadata to loaded markets and never past the loaded bar window."""
    markets = (data or {}).get('markets') or {}
    if not markets:
        return {}
    if local:
        path = Path(index_path)
        if not path.is_file():
            return {}
        source = _indexed_rolls(str(path), path.stat().st_mtime_ns)
    else:
        source = hosted_rolls()
    if not source:
        return {}
    filtered = {}
    for root, market in markets.items():
        rolls = source.get(root)
        bars = (market or {}).get('bars') or ()
        if not rolls or not bars:
            continue
        last_time = bars[-1]['time']
        visible = [roll for roll in rolls if roll['time'] <= last_time]
        if visible:
            filtered[root] = visible
    return filtered
