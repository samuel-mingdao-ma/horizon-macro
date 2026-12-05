"""Three-month changes and volatility of employment, credit and permits as known at issue."""

from concurrent.futures import ThreadPoolExecutor
import gzip
import json
import logging
import os
from pathlib import Path
import tempfile
import time

import numpy as np
import pandas as pd
import requests

from h15_credit_archive import paper_credit_history
from health_vintages import CACHE as NATIVE_CACHE, load_health_vintages
from leading_trial import trailing_mean_growth
from mild_volatility import CACHE as CHANGE_CACHE, _changes, _decode_deltas, _measure
from proxy_vintages import CACHE as PROXY_CACHE, PROXY_SOURCES, _alfred, _api, _cached, _graph, _record


CACHE = Path(__file__).parent / "provider-cache" / "breadth-vintages"
# ALFRED's first U.S. PERMIT vintage. Observation history before this date does
# not establish what a forecaster knew at an earlier issue.
PERMIT_FIRST = pd.Timestamp("1999-08-17")
FEATURE_LAG = pd.DateOffset(months=2)
EMPTY = pd.Series(dtype=float, index=pd.DatetimeIndex([]))
PREFIX = {"employment":"breadthJobs", "credit":"breadthCredit", "permits":"breadthPermits"}


def _fetch_permits(vintage):
    key = os.environ.get("FRED_API_KEY")
    for attempt in range(3):
        try:
            frame = _api(["PERMIT"], vintage, key) if key and attempt != 1 else _graph(["PERMIT"], vintage)
            return frame.PERMIT
        except (ValueError, KeyError, requests.RequestException):
            if attempt == 2:
                raise RuntimeError(f"Could not verify PERMIT vintage for {vintage.date()}") from None
            time.sleep(attempt+1)


def _history_file(path, issue, series, fetch, *, refresh):
    """Keep the requested as-of date in the header; persist only the derived indicator for spreads."""
    vintage = issue-pd.Timedelta(days=1)
    feature = issue-FEATURE_LAG
    label = series+"_"+vintage.strftime("%Y%m%d")
    if not path.exists():
        if not refresh:
            return None
        try:
            levels = fetch().loc[:feature].dropna()
        except RuntimeError as exc:
            logging.warning("%s; retry on next research refresh", exc)
            return None
        if levels.empty:
            return None
        path.parent.mkdir(parents=True, exist_ok=True)
        with tempfile.NamedTemporaryFile(dir=path.parent, delete=False) as tmp:
            part = Path(tmp.name)
        try:
            # Gzip's filename and timestamp headers are kept deterministic.
            data = levels.rename(label).rename_axis("observation_date").to_csv(float_format="%.12g",lineterminator="\n")
            part.write_bytes(gzip.compress(data.encode(),mtime=0))
            part.replace(path)
        finally:
            part.unlink(missing_ok=True)
    hist = pd.read_csv(path,index_col="observation_date",parse_dates=True,float_precision="round_trip")
    if (hist.empty or list(hist.columns)!=[label] or not hist.index.is_unique or
            not hist.index.is_monotonic_increasing or not hist.index.is_month_start.all() or
            hist.index.max()>feature or not np.isfinite(hist[label]).all() or
            (series=="PERMIT" and (hist[label]<=0).any())):
        raise ValueError(f"Invalid {series} issue-vintage history for {issue.date()}")
    return hist[label]


def _permits(issue, refresh, cache):
    vintage = issue-pd.Timedelta(days=1)
    if vintage < PERMIT_FIRST:
        return EMPTY,None,None
    path = cache / "PERMIT" / (issue.date().isoformat()+".csv.gz")
    levels = _history_file(path,issue,"PERMIT",lambda:_fetch_permits(vintage),refresh=refresh)
    if levels is None:
        return EMPTY,None,None
    growth = trailing_mean_growth(levels.asfreq("MS"),6)
    # Declining permit growth deteriorates. Store the signed change in risk direction.
    return -_changes(growth,issue-FEATURE_LAG),"PERMIT",vintage.date().isoformat()


def _proxy(side, issue, refresh, cache, proxy_cache, change_cache):
    vintage = issue-pd.Timedelta(days=1)
    feature = issue-FEATURE_LAG
    series = "UNRATE" if side=="employment" else "BAA-AAA"
    if vintage<pd.Timestamp(PROXY_SOURCES[side]["firstVintage"]):
        if side=="credit":
            levels,stamp = paper_credit_history(issue)
            if stamp is not None and not levels.empty:
                return _changes(levels,feature,rounded_levels=True),series,stamp
        return EMPTY,None,None
    # Reuse the existing verified derived-change archive where available.
    path = change_cache / side / (issue.date().isoformat()+".json")
    if path.exists():
        record = _cached(side,issue,False,proxy_cache)
        if record is not None:
            history = _decode_deltas(side,issue,json.loads(path.read_bytes()),record["indicatorSha256"])
            return history,series,vintage.date().isoformat()
    # Persist UNRATE levels or the derived Baa minus Aaa spread only.
    path = cache / series / (issue.date().isoformat()+".csv.gz")
    def fetch():
        levels = _alfred(side,issue)
        previous = _cached(side,issue,False,proxy_cache)
        if previous:
            observed = _record(levels,issue,vintage.date().isoformat(),"ALFRED")
            if observed is None or observed["indicatorSha256"]!=previous["indicatorSha256"]:
                raise ValueError("Archived proxy differs from the dated health input")
        return levels
    levels = _history_file(path,issue,series,fetch,refresh=refresh)
    if levels is None:
        return EMPTY,None,None
    return _changes(levels,feature,rounded_levels=True),series,vintage.date().isoformat()


def _summary(side, changes, series, vintage, feature, omitted):
    measured = _measure(changes,feature,omitted)
    prefix = PREFIX[side]
    result = {prefix+field:measured["mild"+field] for field in
              ("Change","Scale","Z","ReferenceN","ReferenceStart","ReferenceEnd")}
    result.update({prefix+"Series":series,prefix+"Vintage":vintage})
    return result


def load_breadth_evidence(rows, omitted, *, refresh=False, cache=CACHE, native_cache=NATIVE_CACHE,
                          proxy_cache=PROXY_CACHE, change_cache=CHANGE_CACHE):
    """Use the same issue vintage for both endpoints and all 60 historical volatility changes."""
    dates = []
    for r in rows:
        issue = pd.Timestamp(r.get("date") or r["issueDate"])
        if not issue.is_month_start or issue-FEATURE_LAG!=pd.Timestamp(r["featureDate"]):
            raise ValueError("Invalid issue date or two-month feature lag")
        dates.append(issue)
    if len(set(dates))!=len(dates):
        raise ValueError("Breadth severity requires unique forecast origins")
    omit_features = {pd.Timestamp(d)-FEATURE_LAG for d in omitted}
    history = load_health_vintages(dates,refresh=refresh,cache=native_cache)
    native = set(history.index.get_level_values(0))

    def read(issue):
        feature = issue-FEATURE_LAG
        vintage = (issue-pd.Timedelta(days=1)).date().isoformat()
        result = {}
        for side,field,series in (("employment","claimsGrowth12","ICSA"),("credit","credit","NFCICREDIT")):
            changes = _changes(history.loc[issue][field],feature) if issue in native else EMPTY
            if feature in changes.index:
                measures = changes,series,vintage
            else:
                measures = _proxy(side,issue,refresh,Path(cache),Path(proxy_cache),Path(change_cache))
            result.update(_summary(side,*measures,feature,omit_features))
        result.update(_summary("permits",*_permits(issue,refresh,Path(cache)),feature,omit_features))
        return issue.date().isoformat(),result

    with ThreadPoolExecutor(max_workers=5) as pool:
        return dict(pool.map(read,dates))
