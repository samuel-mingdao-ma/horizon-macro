"""Enumerate observed Brier outcomes for monotone gates on three neutral thresholds."""

from itertools import product

SIGNALS = ("claimsHealthy", "creditHealthy", "permitsHealthy")
WINDOWS = ("all", "earlier", "rolling120")


def _gates():
    """A truth table is indexed by the bit mask of healthy employment, credit and permits."""
    for decisions in product((False, True), repeat=6):
        table = (False, *decisions, True)
        if all(not table[m] or table[m | (1 << i)] for m in range(8) for i in range(3)):
            yield table


def summarize_level_frontier(months):
    earlier = [r for r in months if not r["recent"]]
    recent = [r for r in months if r["recent"]]
    sizes = {"all": len(months), "earlier": len(earlier), "rolling120": len(recent)}
    by_pattern = [dict(mask=m, earlierN=0, earlierOnset=0,
                       losses=dict.fromkeys(WINDOWS, 0.0)) for m in range(8)]
    recent_empty = []
    recent_onsets = 0
    for row in months:
        if not row["eligible"]:
            continue
        mask = sum((1 << i) for i, key in enumerate(SIGNALS) if row[key])
        cell = by_pattern[mask]
        p, q, y = row["probability"], row["discountProbability"], row["target"]
        delta = (q-p)*(q+p-2*y)
        cell["losses"]["all"] += delta
        cell["losses"]["rolling120" if row["recent"] else "earlier"] += delta
        if row["recent"]:
            recent_onsets += y
            if mask == 0:
                recent_empty.append(dict(date=row["date"], target=y, probability=p))
        else:
            cell["earlierN"] += 1
            cell["earlierOnset"] += y

    rules = []
    for table in _gates():
        selected = [c for c in by_pattern if table[c["mask"]]]
        changes = {w: sum(c["losses"][w] for c in selected)/sizes[w] if sizes[w] else None for w in WINDOWS}
        rules.append(dict(mask=sum(1 << m for m in range(8) if table[m]), changes=changes))
    feasible = [r for r in rules if r["changes"]["earlier"] is not None and r["changes"]["earlier"] <= 0]
    def best(window):
        candidates = [r for r in feasible if r["changes"][window] is not None]
        if not candidates:
            return []
        minimum = min(r["changes"][window] for r in candidates)
        return [r["mask"] for r in candidates if r["changes"][window] == minimum]

    return dict(
        ruleCount=len(rules), earlierSafe=len(feasible),
        earlierBetter=sum(r["changes"]["earlier"] < 0 for r in feasible),
        bestFull=best("all"), bestRecent=best("rolling120"), rules=rules,
        earlierPatterns=[dict(mask=c["mask"], n=c["earlierN"], onset=c["earlierOnset"],
                              contribution=c["losses"]["earlier"]/len(earlier))
                         for c in by_pattern if c["earlierN"]],
        recentEligibleOnsets=recent_onsets, recentNoHealthy=recent_empty,
        recentForegoneGain=-by_pattern[0]["losses"]["rolling120"]/len(recent) if recent else None)
