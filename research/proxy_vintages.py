"""Issue-dated unemployment and corporate-spread substitutes for missing native health ranks."""

from concurrent.futures import ThreadPoolExecutor
import hashlib
from io import StringIO
import json
import logging
import os
from pathlib import Path
from urllib.parse import urlencode
import tempfile
import time

import numpy as np
import pandas as pd
import requests

from health_vintages import API, GRAPH

CACHE = Path(__file__).parent / 'provider-cache' / 'proxy-vintages'
CREDIT_START = '1980-01-01'
MINIMUM_HISTORY = 60
PROXY_SOURCES = {
    'employment': {
        'label': 'Unemployment rate', 'units': 'percent, seasonally adjusted', 'series': ['UNRATE'],
        'urls': ['https://alfred.stlouisfed.org/series?seid=UNRATE'], 'firstVintage': '1960-03-15',
        'method': 'BLS civilian unemployment rate level in the day-before-issue ALFRED vintage. Lower is healthier.',
    },
    'credit': {
        'label': 'Baa minus Aaa corporate yield spread', 'units': 'percentage points', 'series': ['BAA', 'AAA'],
        'urls': ['https://alfred.stlouisfed.org/series?seid=BAA', 'https://alfred.stlouisfed.org/series?seid=AAA'],
        'archiveLinks': ['https://fraser.stlouisfed.org/title/h15-selected-interest-rates-86'],
        'firstVintage': '1996-12-03', 'referenceStart': CREDIT_START,
        'method': 'Subtract monthly Aaa from Baa yields in the same ALFRED vintage. Before the electronic archive, use dated Federal Reserve H.15 issues on FRASER. The reference history starts in January 1980. Lower is healthier.',
    },
}


def _monthly_frame(frame, vintage, ids):
    """Every series in a combined graph response must have the requested vintage."""
    if list(frame.columns) != ids or frame.empty:
        raise ValueError('Wrong proxy series or empty vintage')
    frame.index = pd.to_datetime(frame.index, errors='raise')
    if (frame.index.has_duplicates or not frame.index.is_monotonic_increasing or not frame.index.is_month_start.all()
            or frame.index.max() > vintage):
        raise ValueError('Invalid monthly dates in archived proxy')
    values = frame.replace('.', np.nan).astype(float)
    if np.isinf(values.to_numpy()).any() or values.count().min() == 0:
        raise ValueError('Invalid observations in archived proxy')
    return values


def _graph(ids, vintage):
    vint = vintage.date().isoformat()
    response = requests.get(GRAPH, params={'id': ','.join(ids), 'vintage_date': ','.join([vint]*len(ids))}, timeout=18)
    response.raise_for_status()
    frame = pd.read_csv(StringIO(response.text), index_col=0, dtype=str)
    expected = [series + '_' + vintage.strftime('%Y%m%d') for series in ids]
    if list(frame.columns) != expected:
        raise ValueError('Graph response did not certify every requested vintage')
    frame.columns = ids
    return _monthly_frame(frame, vintage, ids)


def _api(ids, vintage, key):
    vint = vintage.date().isoformat()
    series_data = {}
    for series in ids:
        response = requests.get(API, params={'api_key': key, 'series_id': series, 'realtime_start': vint,
            'realtime_end': vint, 'observation_end': vint, 'file_type': 'json'}, timeout=18)
        if not response.ok:
            raise ValueError('API could not certify the requested vintage')
        payload = response.json()
        if payload.get('realtime_start') != vint or payload.get('realtime_end') != vint:
            raise ValueError('API response did not certify the requested date')
        obs = pd.DataFrame(payload['observations']).set_index('date')
        series_data[series] = obs.value
    return _monthly_frame(pd.DataFrame(series_data), vintage, ids)


def _alfred(side, issue):
    vintage = issue-pd.Timedelta(days=1)
    ids = PROXY_SOURCES[side]['series']
    key = os.environ.get('FRED_API_KEY')
    for attempt in range(3):
        try:
            frame = _api(ids, vintage, key) if key and attempt != 1 else _graph(ids, vintage)
            if side == 'credit':
                return (frame.BAA-frame.AAA).loc[CREDIT_START:]
            return frame.UNRATE
        except (requests.RequestException, ValueError, KeyError, pd.errors.ParserError):
            if attempt == 2:
                # Never include provider requests, URLs or credentials in the log.
                raise RuntimeError(f'Could not verify {side} proxy vintage for {vintage.date()}') from None
            time.sleep(1+attempt)


def _record(values, issue, vintage, source):
    """Cache only the derived current indicator and comparison codes, without underlying proprietary yields."""
    feature = issue-pd.DateOffset(months=2)
    if values.index.has_duplicates or not values.index.is_monotonic_increasing or not values.index.is_month_start.all():
        raise ValueError('Proxy observations must be unique calendar months')
    values = values.loc[:feature].dropna().astype(float).round(12)
    if np.isinf(values.to_numpy()).any():
        raise ValueError('Nonfinite proxy value')
    if values.empty:
        return None
    level = float(values.at[feature]) if feature in values.index else None
    start = values.index.min()
    earlier = pd.date_range(start,feature-pd.DateOffset(months=1),freq='MS')
    history = values.reindex(earlier)
    if level is None:
        signs = np.where(history.isna(),'.','?')
    else:
        signs = np.select([history.isna(),history < level,history > level],['.','<','>'],default='=')
    # Hash the derived monthly indicator, not the access URL or authentication.
    canonical = values.to_csv(header=False, float_format='%.12f', lineterminator='\n')
    return dict(issue=issue.date().isoformat(), feature=feature.date().isoformat(), vintage=vintage,
        source=source, start=start.date().isoformat(), level=level, comparisons=''.join(signs),
        indicatorSha256=hashlib.sha256(canonical.encode()).hexdigest())


def _check_record(record, issue):
    feature = issue-pd.DateOffset(months=2)
    start = pd.Timestamp(record['start'])
    months = (feature.year-start.year)*12+feature.month-start.month
    if (record['issue'] != issue.date().isoformat() or record['feature'] != feature.date().isoformat()
            or pd.Timestamp(record['vintage']) >= issue or not start.is_month_start
            or len(record['comparisons']) != months or set(record['comparisons'])-set('.?<>=')
            or not isinstance(record['indicatorSha256'],str) or len(record['indicatorSha256']) != 64
            or (record['level'] is None and set(record['comparisons'])-set('.?'))
            or (record['level'] is not None and (not np.isfinite(record['level']) or '?' in record['comparisons']))):
        raise ValueError('Invalid cached proxy observation or vintage')
    if record['source']=='ALFRED' and pd.Timestamp(record['vintage']) != issue-pd.Timedelta(days=1):
        raise ValueError('Wrong date on an ALFRED proxy record')
    return record


def _rank(record, excluded):
    empty = dict(Rank=None,Level=None,ReferenceN=0,Below=None,Equal=None,Vintage=None,Source=None,SourceUrl=None,ConfirmationUrl=None)
    if record is None:
        return empty
    reference = list(record['comparisons'])
    start = pd.Period(record['start'],freq='M').ordinal
    for month in excluded:
        i = month-start
        if 0 <= i < len(reference):
            reference[i] = '.'
    n = len(reference)-reference.count('.')
    level = record['level']
    below = None if level is None else reference.count('<')
    equal = None if level is None else reference.count('=')
    rank = None if level is None or n < MINIMUM_HISTORY else (below+equal/2)/n
    return dict(Rank=rank,Level=level,ReferenceN=n,Below=below,Equal=equal,Vintage=record['vintage'],Source=record['source'])


def _cached(side, issue, refresh, cache):
    first = pd.Timestamp(PROXY_SOURCES[side]['firstVintage'])
    vintage = issue-pd.Timedelta(days=1)
    if vintage < first:
        if side == 'credit':
            from h15_credit_archive import paper_credit_history, paper_credit_sources
            frame, release = paper_credit_history(issue)
            if release and not frame.empty:
                record = _record(frame.loc[CREDIT_START:], issue, release, 'FRASER H.15')
                if record is not None:
                    record['sourceUrls'] = paper_credit_sources(issue)
                    return _check_record(record, issue)
        return None
    path = cache / side / (issue.date().isoformat()+'.json')
    if path.exists():
        record = json.loads(path.read_bytes())
        if record['source'] != 'ALFRED' or record['series'] != PROXY_SOURCES[side]['series']:
            raise ValueError('Cached proxy series mismatch')
        return _check_record(record, issue)
    if not refresh:
        return None
    try:
        values = _alfred(side, issue)
    except RuntimeError as exc:
        logging.warning('%s; proxy remains unavailable until a later refresh', exc)
        return None
    record = _record(values,issue,vintage.date().isoformat(),'ALFRED')
    if record is None:
        return None
    _check_record(record,issue)
    record['series'] = PROXY_SOURCES[side]['series']
    path.parent.mkdir(parents=True,exist_ok=True)
    with tempfile.NamedTemporaryFile(dir=path.parent, delete=False) as tmp:
        temp = Path(tmp.name)
    try:
        temp.write_text(json.dumps(record, separators=(',',':'), allow_nan=False)+'\n')
        temp.replace(path)
    finally:
        temp.unlink(missing_ok=True)
    return record


def load_proxy_evidence(rows, excluded_issues, *, refresh=False, cache=CACHE):
    """Compute substitutes only for missing original slots, using strictly prior issue-known reference data."""
    # An excluded FORECAST month corresponds to its feature observation two months earlier.
    excluded = {pd.Period(d,freq='M').ordinal-2 for d in excluded_issues}
    cache = Path(cache)
    result = {}
    requests_needed = []
    for row in rows:
        date = row.get('date') or row['issueDate']
        issue = pd.Timestamp(date)
        if not issue.is_month_start or issue-pd.DateOffset(months=2) != pd.Timestamp(row['featureDate']):
            raise ValueError('Proxy feature must be the second calendar month before issue')
        if date in result:
            raise ValueError('Proxy eligibility requires unique issue months')
        result[date] = {}
        for side,native in [('employment','claimsRank'),('credit','creditRank')]:
            result[date].update({side+'Proxy'+k:v for k,v in _rank(None,excluded).items()})
            if row.get(native) is None:
                requests_needed.append((side, date))
    def read(request):
        side, date = request
        record = _cached(side,pd.Timestamp(date),refresh,cache)
        evidence = _rank(record,excluded)
        urls = []
        if record is not None:
            if record['source'] == 'ALFRED':
                ids = PROXY_SOURCES[side]['series']
                urls = [GRAPH+'?'+urlencode({'id':','.join(ids),'vintage_date':','.join([record['vintage']]*len(ids))})]
            else:
                urls = record['sourceUrls']
        evidence['SourceUrl'] = urls[0] if urls else None
        evidence['ConfirmationUrl'] = urls[1] if len(urls)>1 else None
        return date, {side+'Proxy'+k:v for k,v in evidence.items()}
    with ThreadPoolExecutor(max_workers=4) as workers:
        for date, fields in workers.map(read, requests_needed):
            result[date].update(fields)
    return result
