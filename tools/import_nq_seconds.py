"""Index a local Databento NQ outright OHLCV-1s archive into compressed UTC day files."""
import argparse
import csv
import gzip
import json
import re
from datetime import date, timedelta
from pathlib import Path
from tempfile import TemporaryDirectory

import pandas as pd

PRICES = ['open', 'high', 'low', 'close']
DAY_NS = 86_400_000_000_000
EPOCH = date(1970, 1, 1)
QUARTERS = ((3, 'H'), (6, 'M'), (9, 'U'), (12, 'Z'))


def active_contract(day):
    """Match Primus Bot Desk: roll on Monday before the third Friday."""
    for year in (day.year, day.year + 1):
        for month, code in QUARTERS:
            first = date(year, month, 1)
            roll = first + timedelta(days=(4 - first.weekday()) % 7 + 10)
            if day < roll:
                return f'NQ{code}{year % 10}'


def dated_instrument(mappings, day, contract):
    matches = {int(row['symbol']) for row in mappings.get(contract, [])
               if row['start_date'] <= day < row['end_date']}
    if len(matches) > 1:
        raise ValueError(f'Conflicting instrument mappings for {contract} on {day}')
    return next(iter(matches), None)


def allowed_days(report):
    with report.open(newline='') as handle:
        return {date.fromisoformat(row['date_utc']): row['source'] for row in csv.DictReader(handle)
                if int(row['nq_outright_bars']) > 0 and row['vendor_condition'] == 'available'
                and not row['local_quality_flag']}


def days(store, approved):
    day = instrument = contract = None
    pieces = []
    last_timestamp = -1
    mappings = store.metadata.mappings
    for chunk in store.to_df(count=500_000, map_symbols=False, price_type='fixed', tz='UTC'):
        timestamps = chunk.index.as_unit('ns').asi8
        if not len(timestamps):
            continue
        if timestamps[0] < last_timestamp or not chunk.index.is_monotonic_increasing:
            raise ValueError('The source archive is out of timestamp order.')
        last_timestamp = timestamps[-1]
        for ordinal, frame in chunk.groupby(timestamps // DAY_NS, sort=False):
            next_day = EPOCH + timedelta(days=int(ordinal))
            if next_day != day:
                if pieces:
                    yield day, contract, pd.concat(pieces)
                day = next_day
                pieces = []
                contract = active_contract(day)
                instrument = dated_instrument(mappings, day, contract) if day in approved else None
            if instrument is not None:
                bars = frame.loc[frame.instrument_id == instrument, [*PRICES, 'volume']]
                if not bars.empty:
                    pieces.append(bars)
    if pieces:
        yield day, contract, pd.concat(pieces)


def build(source, target):
    import databento

    approved = allowed_days(source.with_name('coverage-by-day.csv'))
    store = databento.DBNStore.from_file(source)
    metadata = store.metadata
    if (str(metadata.dataset) != 'GLBX.MDP3' or str(metadata.schema) != 'ohlcv-1s'
            or str(metadata.stype_in) != 'parent' or 'NQ.FUT' not in metadata.symbols
            or not any(re.fullmatch(r'NQ[HMUZ]\d', name) for name in metadata.mappings)):
        raise ValueError('Expected mapped GLBX.MDP3 NQ outright one-second OHLCV.')
    target.parent.mkdir(parents=True, exist_ok=True)
    if target.exists():
        raise FileExistsError(target)
    coverage = {}
    with TemporaryDirectory(dir=target.parent) as folder:
        staged = Path(folder) / 'archive'
        staged.mkdir()
        for day, contract, frame in days(store, approved):
            if frame.index.has_duplicates or not frame.index.is_monotonic_increasing:
                raise ValueError(f'Duplicate or unordered second for {contract} on {day}.')
            if (frame[PRICES].abs() >= 2 ** 62).any().any():
                raise ValueError(f'Undefined OHLC for {contract} on {day}.')
            frame[PRICES] = frame[PRICES] / 1_000_000_000
            frame.insert(0, 'time', frame.index.as_unit('ms').asi8)
            key = day.isoformat()
            rows = frame.to_json(orient='values')
            prefix = json.dumps({'day': key, 'contract': contract, 'source': approved[day]}, separators=(',', ':'))
            payload = f'{prefix[:-1]},"bars":{rows}}}'.encode()
            with gzip.open(staged / f'{key}.json.gz', 'wb', compresslevel=2) as handle:
                handle.write(payload)
            coverage[key] = len(frame)
            if len(coverage) % 500 == 0:
                print(f'Indexed {len(coverage):,} dates through {key}', flush=True)
        if not coverage:
            raise ValueError('No usable NQ bars found.')
        (staged / 'manifest.json').write_text(json.dumps({'version': 1, 'dates': sorted(coverage)}))
        staged.rename(target)
    print(f'Indexed {sum(coverage.values()):,} one-second NQ bars across {len(coverage):,} UTC dates.', flush=True)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('source', type=Path)
    parser.add_argument('--target', type=Path, default=Path('data/private/nq-1s'))
    args = parser.parse_args()
    build(args.source, args.target)
