"""Monthly health signals from the ALFRED vintage available before each forecast."""

from concurrent.futures import ThreadPoolExecutor
from io import StringIO
import logging
import os
from pathlib import Path
import tempfile
import time

import numpy as np
import pandas as pd
import requests

from leading_trial import complete_monthly_claims, trailing_mean_growth


CACHE = Path(__file__).parent / 'provider-cache' / 'health-vintages'
GRAPH = 'https://alfred.stlouisfed.org/graph/alfredgraph.csv'
API = 'https://api.stlouisfed.org/fred/series/observations'
# First available release dates listed in ALFRED's series metadata.
FIRST = {'ICSA': '2009-05-28', 'NFCICREDIT': '2012-07-05'}
COLUMNS = ['claimsGrowth12', 'credit']


def _weekly(series, vintage):
    date = vintage.date().isoformat()
    key = os.environ.get('FRED_API_KEY')
    for attempt in range(3):
        try:
            if key and attempt != 1:
                response = requests.get(API, params=dict(
                    api_key=key, series_id=series, realtime_start=date, realtime_end=date,
                    observation_end=date, file_type='json'), timeout=18)
                if not response.ok:
                    raise ValueError(f'provider status {response.status_code}')
                payload = response.json()
                if payload.get('realtime_start') != date or payload.get('realtime_end') != date:
                    raise ValueError('provider returned a different vintage')
                frame = pd.DataFrame(payload['observations']).set_index('date')
                values = frame.value
            else:
                response = requests.get(GRAPH, params={'id': series, 'vintage_date': date}, timeout=18)
                response.raise_for_status()
                frame = pd.read_csv(StringIO(response.text), index_col=0)
                if list(frame.columns) != [series + '_' + vintage.strftime('%Y%m%d')]:
                    raise ValueError('unexpected ALFRED vintage column')
                values = frame.iloc[:, 0]
            values = pd.to_numeric(values, errors='coerce').dropna()
            values.index = pd.to_datetime(values.index)
            weekday = 5 if series == 'ICSA' else 4
            if (values.empty or not np.isfinite(values).all() or values.index.has_duplicates or
                    values.index.max() > vintage or not (values.index.dayofweek == weekday).all()):
                raise ValueError('invalid dates or values in vintage')
            return values.sort_index()
        except (requests.RequestException, KeyError, ValueError):
            if attempt == 2:
                # API errors can include request URLs with credentials.
                raise RuntimeError(f'Could not verify {series} for vintage {date}') from None
            time.sleep(attempt+1)


def _issue_history(issue):
    vintage = issue - pd.Timedelta(days=1)
    end = issue - pd.DateOffset(months=2)
    series = {}
    if vintage >= pd.Timestamp(FIRST['ICSA']):
        claims = complete_monthly_claims(_weekly('ICSA', vintage), issue).asfreq('MS')
        series['claimsGrowth12'] = trailing_mean_growth(claims, 12)
    if vintage >= pd.Timestamp(FIRST['NFCICREDIT']):
        series['credit'] = _weekly('NFCICREDIT', vintage).resample('MS').mean()
    history = pd.DataFrame(series).reindex(columns=COLUMNS).loc[:end].dropna(how='all')
    if history.empty:
        raise ValueError(f'Empty vintage for {issue.date()}')
    history.index.name = 'featureDate'
    history['vintageDate'] = vintage.date().isoformat()
    return history


def load_health_vintages(issue_dates, *, refresh=False, cache=CACHE):
    """Read immutable per-issue snapshots. Missing fetches never become a synthetic healthy signal."""
    cache = Path(cache)
    dates = sorted({pd.Timestamp(d) for d in issue_dates})
    if any(not d.is_month_start or d != d.normalize() for d in dates):
        raise ValueError('Forecast dates must be calendar month starts')
    dates = [d for d in dates if d - pd.Timedelta(days=1) >= pd.Timestamp(FIRST['ICSA'])]

    def read(issue):
        path = cache / (issue.date().isoformat()+'.csv.gz')
        if not path.is_file():
            if not refresh:
                return None
            try:
                history = _issue_history(issue)
            except RuntimeError as exc:
                logging.warning('No verified ALFRED ranks for %s; will retry on refresh: %s', issue.date(), exc)
                return None
            cache.mkdir(parents=True, exist_ok=True)
            with tempfile.NamedTemporaryFile(dir=cache, delete=False) as tmp:
                temp = Path(tmp.name)
            try:
                history.to_csv(temp, compression={'method':'gzip','mtime':0}, float_format='%.12f')
                temp.replace(path)
            finally:
                temp.unlink(missing_ok=True)
        history = pd.read_csv(path, index_col='featureDate', parse_dates=['featureDate'], float_precision='round_trip')
        vintage = issue - pd.Timedelta(days=1)
        if (history.empty or list(history.columns) != [*COLUMNS,'vintageDate'] or
                not history.vintageDate.eq(vintage.date().isoformat()).all() or
                history.index.has_duplicates or not history.index.is_monotonic_increasing or
                not history.index.is_month_start.all() or history.index.max() > issue-pd.DateOffset(months=2) or
                np.isinf(history[COLUMNS].to_numpy()).any()):
            raise ValueError(f'Invalid cached health vintage for {issue.date()}')
        return history[COLUMNS]

    with ThreadPoolExecutor(max_workers=4) as pool:
        available = {date: frame for date, frame in zip(dates, pool.map(read, dates), strict=True) if frame is not None}
    if available:
        return pd.concat(available, names=['issueDate','featureDate'])
    empty = pd.MultiIndex.from_arrays([pd.DatetimeIndex([]),pd.DatetimeIndex([])],names=['issueDate','featureDate'])
    return pd.DataFrame(index=empty,columns=COLUMNS,dtype=float)
