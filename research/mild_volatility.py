"""Issue-vintage three-month changes and strictly historical volatility of the same indicator."""

from concurrent.futures import ThreadPoolExecutor
import hashlib
import json
import logging
import math
from pathlib import Path
from statistics import stdev
import tempfile

import pandas as pd

from h15_credit_archive import paper_credit_history
from health_vintages import CACHE as NATIVE_CACHE, load_health_vintages
from proxy_vintages import CACHE as PROXY_CACHE, PROXY_SOURCES, _alfred, _cached, _record


CACHE = Path(__file__).parent / 'provider-cache' / 'mild-volatility'
REFERENCE_N = 60
MILD_LIMIT = .5
QUARTER = pd.DateOffset(months=3)


def _changes(levels, feature, *, rounded_levels=False):
    """Pair exact calendar months. A missing endpoint withholds that change."""
    if levels.index.has_duplicates or not levels.index.is_month_start.all():
        raise ValueError("Three-month changes require unique monthly levels")
    levels = levels.sort_index().loc[:feature].asfreq('MS')
    if rounded_levels:
        levels = levels.round(12)
    return levels.diff(3).round(12).dropna()


def _payload_digest(payload):
    data = json.dumps(payload, separators=(',', ':'), allow_nan=False).encode()
    return hashlib.sha256(data).hexdigest()


def _encode_deltas(side, issue, fingerprint, changes):
    """Persist derived differences, never either underlying bond-yield series."""
    feature = issue-pd.DateOffset(months=2)
    start = changes.index.min() if not changes.empty else feature
    grid = changes.reindex(pd.date_range(start, feature, freq='MS'))
    deltas = [None if pd.isna(x) else float(x) for x in grid]
    payload = dict(issue=issue.date().isoformat(), vintage=(issue-pd.Timedelta(days=1)).date().isoformat(),
                   series=PROXY_SOURCES[side]['series'], indicatorSha256=fingerprint,
                   start=start.date().isoformat(), deltas=deltas)
    return dict(payload, digest=_payload_digest(payload))


def _decode_deltas(side, issue, record, fingerprint):
    vintage = (issue-pd.Timedelta(days=1)).date().isoformat()
    feature = issue-pd.DateOffset(months=2)
    start = pd.Timestamp(record['start'])
    if (record['issue'] != issue.date().isoformat() or record['vintage'] != vintage
            or record['series'] != PROXY_SOURCES[side]['series'] or record['indicatorSha256'] != fingerprint
            or not start.is_month_start or start > feature
            or _payload_digest({k:v for k,v in record.items() if k!='digest'}) != record['digest']):
        raise ValueError('Unverified proxy-change record')
    grid = pd.date_range(start, feature, freq='MS')
    deltas = record['deltas']
    if len(deltas) != len(grid) or any(v is not None and not math.isfinite(v) for v in deltas):
        raise ValueError('Invalid proxy change calendar')
    return pd.Series(deltas,index=grid,dtype=float).dropna()


def _electronic(side, issue, refresh, cache, proxy_cache):
    parent = _cached(side, issue, False, proxy_cache)
    if parent is None or parent['source'] != 'ALFRED':
        return None
    file = cache/side/(issue.date().isoformat()+'.json')
    if file.exists():
        return _decode_deltas(side, issue, json.loads(file.read_bytes()), parent['indicatorSha256'])
    if not refresh:
        return None
    try:
        levels = _alfred(side, issue)
    except RuntimeError as exc:
        logging.warning('%s; volatility comparison unavailable until a later refresh', exc)
        return None
    vintage = (issue - pd.Timedelta(days=1)).date().isoformat()
    record = _record(levels, issue, vintage, 'ALFRED')
    if record is None or record['indicatorSha256'] != parent['indicatorSha256']:
        raise ValueError('Reconstructed indicator differs from the existing issue-vintage health input')
    changes = _changes(levels, issue-pd.DateOffset(months=2), rounded_levels=True)
    payload = _encode_deltas(side, issue, parent['indicatorSha256'], changes)
    file.parent.mkdir(parents=True,exist_ok=True)
    with tempfile.NamedTemporaryFile(dir=file.parent,delete=False) as tmp:
        partial = Path(tmp.name)
    try:
        partial.write_text(json.dumps(payload,separators=(',',':'),allow_nan=False)+'\n')
        partial.replace(file)
    finally:
        partial.unlink(missing_ok=True)
    return changes


def _measure(changes, feature, omitted):
    """Date bounds refer to ending months of the three-month differences in the scale."""
    current = changes.get(feature)
    prior = changes[changes.index < feature]
    allowed = ~prior.index.isin(omitted) & ~(prior.index - QUARTER).isin(omitted)
    reference = prior[allowed].tail(REFERENCE_N)
    scale = stdev(reference.tolist()) if len(reference) == REFERENCE_N else None
    change = float(current) if pd.notna(current) else None
    z = change / scale if change is not None and scale is not None and scale > 0 else None
    return dict(mildChange=change, mildScale=scale, mildZ=z, mildReferenceN=len(reference),
                mildReferenceStart=reference.index[0].date().isoformat() if len(reference) else None,
                mildReferenceEnd=reference.index[-1].date().isoformat() if len(reference) else None,
                mildDeterioration=bool(z is not None and 0 < z <= MILD_LIMIT))


def load_mild_evidence(rows, excluded_issues, *, refresh=False, cache=CACHE,
                       native_cache=NATIVE_CACHE, proxy_cache=PROXY_CACHE):
    """Estimate each scale without targets, using only the issuer's archived direction series."""
    omitted = {pd.Timestamp(d)-pd.DateOffset(months=2) for d in excluded_issues}
    dated = [(pd.Timestamp(r.get('date') or r['issueDate']), r) for r in rows]
    if len({issue for issue,_ in dated}) != len(dated):
        raise ValueError('Forecast origins must be unique')
    native = load_health_vintages([d for d,r in dated if r.get('otherDirectionSource')=='native'],cache=native_cache)
    empty_changes = pd.Series(dtype=float,index=pd.DatetimeIndex([]))

    def read(pair):
        issue, row = pair
        date = issue.date().isoformat()
        source, side = row.get('otherDirectionSource'), row.get('otherSide')
        feature = issue-pd.DateOffset(months=2)
        if not issue.is_month_start or pd.Timestamp(row['featureDate']) != feature:
            raise ValueError('Volatility input must lag the issue month by two calendar months')
        changes = stamp = None
        if source is not None:
            if side not in ('employment','credit'):
                raise ValueError('Missing effective indicator for direction')
            if source == 'native' and issue in native.index.get_level_values(0):
                field = 'claimsGrowth12' if side == 'employment' else 'credit'
                changes = _changes(native.loc[issue][field], feature)
            elif source == 'FRASER H.15':
                if side != 'credit':
                    raise ValueError('Paper H.15 evidence applies only to the credit spread')
                levels, stamp = paper_credit_history(issue)
                changes = _changes(levels, feature, rounded_levels=True)
            elif source == 'ALFRED':
                changes = _electronic(side, issue, refresh, Path(cache), Path(proxy_cache))
            elif source != 'native':
                raise ValueError('Unrecognized direction source')
            if changes is not None:
                if source != 'FRASER H.15':
                    stamp = (issue-pd.Timedelta(days=1)).date().isoformat()
                if stamp is None or stamp >= date or stamp != row['otherDirectionVintage']:
                    raise ValueError('Direction and scale use different vintages')
        evidence = _measure(changes if changes is not None else empty_changes, feature, omitted)
        if changes is not None:
            value = evidence['mildChange']
            sign = None if value is None else int(value > 0) - int(value < 0)
            if sign != row.get('otherDirection'):
                raise ValueError('Change magnitude disagrees with the original issue-dated direction')
        return date, dict(evidence, mildSource=source if changes is not None else None, mildVintage=stamp)

    with ThreadPoolExecutor(max_workers=4) as workers:
        return dict(workers.map(read, dated))
