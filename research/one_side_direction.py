"""Compare the nonhealthy indicator with itself three months earlier in one issue vintage."""

import math

import pandas as pd

from health_vintages import CACHE as NATIVE_CACHE, load_health_vintages
from proxy_vintages import CACHE as PROXY_CACHE, _cached


def _other_side(row):
    jobs = row.get("effectiveClaimsRank")
    credit = row.get("effectiveCreditRank")
    if jobs is None or credit is None or (jobs <= .25) == (credit <= .25):
        return None
    return "credit" if jobs <= .25 else "employment"


def _proxy_direction(record, feature, earlier):
    # Each code compares that historical level to the CURRENT feature's level.
    # Its position is a calendar month, even when observations are missing.
    offset = earlier.to_period("M").ordinal - pd.Period(record["start"], freq="M").ordinal
    if record["feature"] != feature.date().isoformat():
        raise ValueError("Proxy direction references the wrong feature month")
    codes = record["comparisons"]
    if record["level"] is None or not 0 <= offset < len(codes):
        return None
    return {"<": 1, "=": 0, ">": -1, ".": None}[codes[offset]]


def load_one_side_directions(rows, *, native_cache=NATIVE_CACHE, proxy_cache=PROXY_CACHE):
    """Use only the source that supplied the other rank, at the original issue cutoff."""
    rows = list(rows)
    prepared = []
    for r in rows:
        issue = pd.Timestamp(r.get("date") or r["issueDate"])
        side = _other_side(r)
        prefix = "claims" if side == "employment" else "credit"
        source = r.get(prefix+"RankSource") if side else None
        prepared.append((r, issue, side, source))
    native = load_health_vintages([d for _,d,_,source in prepared if source == "native"], cache=native_cache)
    result = {}
    for r, issue, side, source in prepared:
        date = issue.date().isoformat()
        feature = issue - pd.DateOffset(months=2)
        earlier = feature - pd.DateOffset(months=3)
        if date in result or not issue.is_month_start or feature.date().isoformat() != r["featureDate"]:
            raise ValueError("Expected one correctly lagged forecast per month")
        vintage = (issue - pd.Timedelta(days=1)).date().isoformat()
        stamp = direction = label = None
        if source == "native" and issue in native.index.get_level_values(0):
            history = native.loc[issue]
            column = "credit" if side == "credit" else "claimsGrowth12"
            level, previous = history[column].reindex([feature, earlier])
            recorded = r["rankCreditLevel" if side == "credit" else "rankClaimsLevel"]
            if pd.isna(level) or recorded is None or not math.isclose(level, recorded, abs_tol=1e-9, rel_tol=0):
                raise ValueError("Native direction and health rank use different levels")
            label, stamp = "native", vintage
            if pd.notna(previous):
                change = round(float(level) - float(previous), 12)
                direction = int(change > 0) - int(change < 0)
        elif source == "proxy":
            record = _cached(side, issue, refresh=False, cache=proxy_cache)
            if record is not None:
                label, stamp = record["source"], record["vintage"]
                if (label != r[side+"ProxySource"] or stamp != r[side+"ProxyVintage"] or
                    not math.isclose(record["level"], r[side+"ProxyLevel"], abs_tol=1e-9, rel_tol=0)):
                    raise ValueError("Proxy direction and health rank use different releases")
                direction = _proxy_direction(record, feature, earlier)
        if stamp is not None and stamp >= date:
            raise ValueError("A direction uses a release unavailable at forecast time")
        result[date] = dict(otherSide=side, otherDirection=direction, otherDirectionSource=label,
                            otherDirectionVintage=stamp, otherDirectionFeatureDate=r["featureDate"] if side else None,
                            otherDirectionComparisonDate=earlier.date().isoformat() if side else None,
                            otherNonWorsening=None if direction is None else direction <= 0)
    return result
