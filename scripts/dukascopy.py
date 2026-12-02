import json
import lzma
import struct
import sys
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone
from urllib.error import HTTPError, URLError
from urllib.request import urlopen

BASE = 'https://datafeed.dukascopy.com/datafeed/XAGUSD'
RECORD = struct.Struct('>iiiiif')


def request_file(path):
    for attempt in range(3):
        try:
            with urlopen(f'{BASE}/{path}', timeout=12) as response:
                return response.read()
        except HTTPError as error:
            if error.code == 404:
                return b''
            if error.code < 500 or attempt == 2:
                raise
        except (URLError, TimeoutError):
            if attempt == 2:
                raise
    return b''


def load_file(job):
    start, path = job
    packed = request_file(path)
    if not packed:
        return []

    base = int(start.timestamp())
    candles = []
    for offset, opening, close, low, high, volume in RECORD.iter_unpack(lzma.decompress(packed)):
        if not (opening > 0 and low <= min(opening, close) <= max(opening, close) <= high):
            raise ValueError(f'Некорректная свеча Dukascopy в {path}')
        candles.append(dict(time=base + offset, open=opening / 1000, high=high / 1000,
                            low=low / 1000, close=close / 1000, volume=volume))
    return candles


def files(period, first, now):
    if period == 'min':
        while first <= now:
            yield first, f'{first.year}/{first.month - 1:02}/{first.day:02}/BID_candles_min_1.bi5'
            first += timedelta(days=1)
    elif period == 'hour':
        first = first.replace(day=1)
        while first <= now:
            yield first, f'{first.year}/{first.month - 1:02}/BID_candles_hour_1.bi5'
            first = (first.replace(day=28) + timedelta(days=4)).replace(day=1)
    else:
        for year in range(first.year, now.year + 1):
            yield first.replace(year=year, month=1, day=1), f'{year}/BID_candles_day_1.bi5'


period, first = sys.argv[1:]
first = datetime.fromisoformat(first).replace(tzinfo=timezone.utc)
now = datetime.now(timezone.utc)
with ThreadPoolExecutor(max_workers=4) as workers:
    batches = workers.map(load_file, files(period, first, now))
    candles = [candle for batch in batches for candle in batch
               if first.timestamp() <= candle['time'] <= now.timestamp()]
print(json.dumps(candles, allow_nan=False))
