"""Read-only NQ one-second replay from local files or the private hosted archive."""
import gzip
import hashlib
import json
import os
import re
from datetime import date, datetime, timezone
from functools import lru_cache
from pathlib import Path
from stat import S_ISREG

from fastapi import HTTPException
from services.replay_chart_history import FIELDS, aggregate, bucket
from botocore.exceptions import BotoCoreError, ClientError

ARCHIVE = Path(__file__).resolve().parents[1] / 'data/private/nq-1s'
HOSTED_INDEX = Path(__file__).with_name('nq_seconds_manifest.json')
MAX_COMPRESSED_BYTES = 2 * 1024 * 1024


def object_key(day, digest):
    return f'primus-replay/nq-1s/v1/{day}/{digest}.json.gz'


@lru_cache(maxsize=1)
def hosted_index():
    try:
        index = json.loads(HOSTED_INDEX.read_text())
    except (OSError, ValueError):
        return {}
    if not isinstance(index, dict) or index.get('version') != 1 or not isinstance(index.get('days'), dict):
        return {}
    return {day: digest for day, digest in sorted(index['days'].items())
            if re.fullmatch(r'\d{4}-\d{2}-\d{2}', day)
            and isinstance(digest, str) and re.fullmatch(r'[0-9a-f]{64}', digest)}


def replay_available(config, member):
    if config.local:
        return bool(available_dates())
    return (member['key'] == 'owner' and getattr(config, 'replay_enabled', False)
            and getattr(config, 'r2_ready', False) and bool(hosted_index()))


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


def _read_payload(day, config, storage):
    if config.local:
        if day not in available_dates():
            raise ValueError('No NQ one-second data is available on this date.')
        with (ARCHIVE / f'{day}.json.gz').open('rb') as stream:
            body = stream.read(MAX_COMPRESSED_BYTES + 1)
        digest = hashlib.sha256(body).hexdigest()
    else:
        digest = hosted_index().get(day)
        if not digest:
            raise ValueError('No NQ one-second data is available on this date.')
        try:
            stream = storage.client.get_object(
                Bucket=config.r2_bucket, Key=object_key(day, digest))['Body']
            try:
                body = stream.read(MAX_COMPRESSED_BYTES + 1)
            finally:
                stream.close()
        except (BotoCoreError, ClientError) as error:
            raise HTTPException(503, 'The one-second archive is temporarily unavailable.') from error
    if len(body) > MAX_COMPRESSED_BYTES or hashlib.sha256(body).hexdigest() != digest:
        raise ValueError('The one-second candle file failed its integrity check.')
    return json.loads(gzip.decompress(body)), digest


def read_history(day, config, storage):
    payload, digest = _read_payload(day, config, storage)
    market = {'contract': payload['contract'], 'bars': [dict(zip(FIELDS, row)) for row in payload['bars']]}
    return {'history_version': 2, 'markets': {'NQ': market}}, digest


def read_minute_bars(day, config, storage):
    payload, digest = _read_payload(day, config, storage)
    return [dict(zip(FIELDS, row)) for row in aggregate(payload['bars'], '1')], digest


def utc_midnight(day):
    return int(datetime.fromisoformat(day).replace(tzinfo=timezone.utc).timestamp() * 1000)


def merge_candles(earlier, later):
    if earlier and later and earlier[-1]['time'] == later[0]['time']:
        left, right = earlier[-1], later[0]
        joined = {**right, 'open': left['open'], 'high': max(left['high'], right['high']),
                  'low': min(left['low'], right['low']), 'volume': left['volume'] + right['volume']}
        return [*earlier[:-1], joined, *later[1:]]
    return [*earlier, *later]


def chart_window(bars, timeframe, before, cutoff, limit, after, *, archive_days=(), read_day=None, minute_history=None, supplemental_days=(), read_minutes=None):
    def candles_for(source):
        rows = [tuple(bar[field] for field in FIELDS) for bar in source if bar['time'] <= cutoff]
        candles = rows if timeframe == '1S' else aggregate(rows, timeframe)
        return [dict(zip(FIELDS, row)) for row in candles
                if row[0] < before and (after is None or row[0] > after)]

    current_day = datetime.fromtimestamp(bars[0]['time'] / 1000, timezone.utc).date().isoformat()
    current = candles_for(bars)
    previous_exhausted = True
    if timeframe.endswith('S') and read_day:
        # Stop paging across multi-week missing-seconds gaps so unrelated months
        # are not stitched directly onto bar 0 when returning to seconds.
        contiguous_earlier = []
        anchor_day = current_day
        for day in reversed(archive_days):
            if day >= current_day:
                continue
            if (date.fromisoformat(anchor_day) - date.fromisoformat(day)).days > 7:
                break
            anchor_day = day
            if utc_midnight(day) < before and (after is None or utc_midnight(day) + 86_400_000 > after):
                contiguous_earlier.append(day)
        if after is None:
            for day in contiguous_earlier:
                if len(current) > limit:
                    break
                current = merge_candles(candles_for(read_day(day)), current)
        else:
            earlier = []
            for day in reversed(contiguous_earlier):
                earlier = merge_candles(earlier, candles_for(read_day(day)))
                if len(earlier) > limit:
                    break
            current = merge_candles(earlier, current)
    elif minute_history:
        def earliest_open(day):
            day_start = utc_midnight(day)
            opened = bucket(day_start, timeframe)
            return day_start if opened is None else min(day_start, opened)

        supp = [day for day in supplemental_days if day < current_day]
        if after is None:
            boundary = utc_midnight(current_day)
            # The seconds archive can extend beyond the end of the minute
            # archive. Supply the missing tail before merging NY session buckets.
            for day in reversed(supp):
                if len(current) > limit:
                    break
                day_start = utc_midnight(day)
                if earliest_open(day) < before:
                    current = merge_candles(candles_for(read_minutes(day)), current)
                boundary = day_start
            if len(current) <= limit:
                previous = minute_history(before, boundary - 60_000, limit + 2, None)
                previous_exhausted = previous.get('exhausted', True)
                current = merge_candles(previous['bars'], current)
        else:
            first_boundary = utc_midnight(supp[0]) if supp else utc_midnight(current_day)
            combined = []
            if after < first_boundary:
                previous = minute_history(before, first_boundary - 60_000, limit + 2, after)
                previous_exhausted = previous.get('exhausted', True)
                combined = list(previous['bars'])
            for day in supp:
                day_start = utc_midnight(day)
                if day_start + 86_400_000 <= after:
                    continue
                if earliest_open(day) >= before:
                    break
                if len(combined) > limit:
                    last_returned = combined[limit - 1]['time']
                    if bucket(day_start, timeframe) != last_returned:
                        break
                combined = merge_candles(combined, candles_for(read_minutes(day)))
            if len(combined) <= limit or (current and combined and combined[-1]['time'] == current[0]['time']):
                combined = merge_candles(combined, current)
            current = combined
    selected = current[-limit:] if after is None else current[:limit]
    return {'bars': selected,
            'earliest': bars[0]['time'], 'latest': bars[-1]['time'], 'replay_time': cutoff,
            'exhausted': len(current) <= limit and previous_exhausted is not False, 'timezone': 'America/New_York'}
