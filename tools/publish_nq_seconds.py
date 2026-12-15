"""Publish validated NQ second candles to private object storage, then write the release index."""
import hashlib
import json
import sys
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from types import SimpleNamespace

from dotenv import dotenv_values

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

from webapp.image_storage import ImageStorage
from webapp.nq_seconds import ARCHIVE, HOSTED_INDEX, MAX_COMPRESSED_BYTES, available_dates, object_key


def publish():
    settings = dotenv_values(ROOT / 'data/private/r2.env')
    values = {f'r2_{name.lower()}': settings.get(f'PRIMUS_R2_{name}') for name in
              ('ACCOUNT_ID', 'BUCKET', 'ACCESS_KEY_ID', 'SECRET_ACCESS_KEY')}
    if not all(values.values()):
        raise ValueError('Private R2 configuration is missing.')
    dates = available_dates()
    if not dates:
        raise ValueError('The local NQ second archive is empty.')

    storage = ImageStorage(SimpleNamespace(r2_ready=True, **values))
    bucket = values['r2_bucket']
    try:
        def upload(day):
            body = (ARCHIVE / f'{day}.json.gz').read_bytes()
            if len(body) > MAX_COMPRESSED_BYTES:
                raise ValueError(f'The candle file for {day} exceeds the hosted limit.')
            digest = hashlib.sha256(body).hexdigest()
            storage.client.put_object(Bucket=bucket, Key=object_key(day, digest), Body=body,
                                      ContentType='application/gzip')
            return day, digest

        days = {}
        with ThreadPoolExecutor(max_workers=12) as pool:
            for day, digest in pool.map(upload, dates):
                days[day] = digest
                if len(days) % 500 == 0:
                    print(f'Uploaded {len(days):,} of {len(dates):,} private candle files.', flush=True)

        for day in (dates[0], dates[len(dates) // 2], dates[-1]):
            stream = storage.client.get_object(Bucket=bucket, Key=object_key(day, days[day]))['Body']
            try:
                if hashlib.sha256(stream.read(MAX_COMPRESSED_BYTES + 1)).hexdigest() != days[day]:
                    raise ValueError(f'Hosted candle file failed verification for {day}.')
            finally:
                stream.close()
        staged = HOSTED_INDEX.with_suffix('.tmp')
        staged.write_text(json.dumps({'version': 1, 'days': days}, separators=(',', ':')) + '\n')
        staged.replace(HOSTED_INDEX)
        print(f'Published and indexed {len(days):,} archived dates.', flush=True)
    finally:
        storage.close()


if __name__ == '__main__':
    publish()
