"""Recover printed monthly Baa–Aaa spreads from contemporaneous Federal Reserve H.15 issues.

Rebuild from original FRASER files named YYYYMMDD.pdf with adjoining .url files.
To independently reproduce the committed ledger on macOS (Poppler and Swift required):

    swiftc -O research/h15_ocr.swift -o /tmp/h15-ocr
    python research/h15_credit_archive.py /tmp/h15-originals --download --verify --vision /tmp/h15-ocr

The digital archive and recession outcomes play no role in parsing or selecting a pair.
The ledger stores the spread, the two dated source URLs, and the original PDF digests.
"""

import argparse
import calendar
from concurrent.futures import ThreadPoolExecutor
import csv
from datetime import date
from functools import lru_cache
import hashlib
from pathlib import Path
import re
import subprocess
from tempfile import TemporaryDirectory
from urllib.request import urlopen

import pandas as pd


ARCHIVE = Path(__file__).parent / "provider-cache" / "h15-credit-archive.csv"
ROOT_URL = "https://fraser.stlouisfed.org/files/docs/releases/h15/"
FIELDS = ["featureDate", "spreadBp", "published1", "url1", "sha256_1",
          "published2", "url2", "sha256_2"]
START = pd.Timestamp("1980-01-01")
END = pd.Timestamp("1996-10-01")


def _spaced(word):
    return r"\s*".join(str(word))


def _has_release_date(text, day):
    header = "\n".join(text.splitlines()[:24])
    pattern = (rf"\b{_spaced(day.strftime('%B'))}\.?\s+0?{_spaced(day.day)}"
               rf"(?:\s*[,.;]\s*|\s+){_spaced(day.year)}\b")
    return bool(re.search(pattern, header, re.IGNORECASE))


def _monthly_rates(text, day):
    """Require an explicitly named prior-month column and two readable, aligned rows."""
    lines = text.upper().splitlines()
    month = (pd.Timestamp(day) - pd.DateOffset(months=1)).month
    names = {calendar.month_name[month], calendar.month_abbr[month]}
    if month == 9:
        names.add("SEPT")
    month_pattern = rf"\b(?:{'|'.join(_spaced(name) for name in sorted(names))})\.?$"
    centers = []
    for line in lines[:24]:
        heading = re.search(month_pattern, line.rstrip(), re.IGNORECASE)
        if heading:
            centers.append((heading.start() + heading.end()) / 2)

    rates = {}
    for line in lines:
        row = re.match(r"^\s*(A\s?A\s?A|B\s?A\s?A)\b", line)
        if not row:
            continue
        value = re.search(r"(?<![\d.])(\d{1,2}\s?[.,]\s?\d\s?\d)(?:\s*R)?\s*\|?\s*$", line)
        if not value:
            continue
        position = (value.start(1) + value.end(1)) / 2
        if not any(abs(position - center) <= 4 for center in centers):
            continue
        key = "".join(row[1].split())
        if key in rates:
            return None
        rates[key] = (int(re.sub(r"\D", "", value[1])), position)
    if set(rates) != {"AAA", "BAA"}:
        return None
    aaa, baa = rates["AAA"], rates["BAA"]
    if abs(aaa[1] - baa[1]) > 4 or not 0 < aaa[0] <= baa[0]:
        return None
    return aaa[0], baa[0]


def _document_rates(texts, day):
    if not any(_has_release_date(text, day) for text in texts):
        return None
    pairs = {rates for text in texts if (rates := _monthly_rates(text, day))}
    return pairs.pop() if len(pairs) == 1 else None


def printed_rates(text, publication):
    return _document_rates([text], publication)


def source_url_ok(url, publication):
    code = publication.strftime("%Y%m%d")
    decade = publication.year // 10 * 10
    return bool(re.fullmatch(re.escape(ROOT_URL) + rf"(?:{decade}s/)?(?:H15|h15)_{code}\.pdf", url))


def _source(pdf, vision):
    """First read the embedded text. OCR the first page only if the text is insufficient."""
    day = date.fromisoformat(f"{pdf.stem[:4]}-{pdf.stem[4:6]}-{pdf.stem[6:]}")
    url = pdf.with_suffix(".url").read_text().strip()
    if not source_url_ok(url, day):
        raise ValueError(f"Unrecognized FRASER source for {day}")
    texts = [subprocess.check_output(["pdftotext", *mode, "-f", "1", "-l", "1", str(pdf), "-"],
                                     stderr=subprocess.DEVNULL).decode()
             for mode in (["-layout"], ["-fixed", "2.5"])]
    rates = _document_rates(texts, day)
    if rates is None and vision is not None:
        # Regenerate from this exact PDF. Plain-text sidecars from other runs cannot enter.
        with TemporaryDirectory() as work:
            scan = Path(work) / pdf.name
            scan.symlink_to(pdf.resolve())
            subprocess.run([str(vision), str(scan)], check=True, stderr=subprocess.DEVNULL)
            texts.append(Path(str(scan) + ".vision.txt").read_text())
        rates = _document_rates(texts, day)
    if rates is None:
        return None
    return day, rates, url, hashlib.sha256(pdf.read_bytes()).hexdigest()


def _confirmed_pair(documents):
    """First conclusive evidence in publication order. A later third print cannot backdate it."""
    seen = {}
    for doc in sorted(documents, key=lambda item: item[0]):
        day, rates, _, digest = doc
        if rates not in seen:
            seen[rates] = doc
            continue
        first = seen[rates]
        if first[0] < day and first[3] != digest:
            return first, doc
    return None


def rebuild(pdf_directory, output=ARCHIVE, vision=None):
    sources = {}
    files = sorted(Path(pdf_directory).glob("????????.pdf"))
    if not files:
        raise ValueError("No YYYYMMDD.pdf sources found")
    with ThreadPoolExecutor(max_workers=4) as pool:
        for item in pool.map(lambda pdf: _source(pdf, vision), files):
            if item:
                month = (pd.Timestamp(item[0]).to_period("M") - 1).start_time
                if START <= month <= END:
                    sources.setdefault(month, []).append(item)
    rows = []
    for month, docs in sorted(sources.items()):
        pair = _confirmed_pair(docs)
        if pair:
            first, second = pair
            aaa, baa = first[1]
            rows.append([month.date(), baa - aaa, first[0], first[2], first[3],
                         second[0], second[2], second[3]])
    if not rows:
        raise ValueError("No corroborated monthly values found")
    with Path(output).open("w", newline="") as stream:
        writer = csv.writer(stream, lineterminator="\n")
        writer.writerow(FIELDS)
        writer.writerows(rows)


@lru_cache(maxsize=2)
def _ledger(path):
    with Path(path).open() as stream:
        reader = csv.DictReader(stream)
        if reader.fieldnames != FIELDS:
            raise ValueError("Invalid historical H.15 ledger schema")
        rows = {}
        for record in reader:
            feature = pd.Timestamp(record["featureDate"])
            dates = [date.fromisoformat(record[f"published{i}"]) for i in (1, 2)]
            for i, day in enumerate(dates, 1):
                if (not source_url_ok(record[f"url{i}"], day)
                        or not re.fullmatch(r"[0-9a-f]{64}", record[f"sha256_{i}"])):
                    raise ValueError("Invalid H.15 document identity")
                if (pd.Timestamp(day).to_period("M") - 1).start_time != feature:
                    raise ValueError("The H.15 monthly column must precede publication by one month")
            spread = int(record["spreadBp"])
            if (not START <= feature <= END or feature in rows or dates[0] >= dates[1]
                    or record["sha256_1"] == record["sha256_2"] or spread < 0):
                raise ValueError("Uncorroborated or repeated H.15 release")
            rows[feature] = (spread / 100, record["published2"], (record["url1"], record["url2"]))
    return rows


def paper_credit_history(issue, path=ARCHIVE):
    issue = pd.Timestamp(issue)
    feature = issue - pd.DateOffset(months=2)
    available = {month: row for month, row in _ledger(path).items()
                 if month <= feature and pd.Timestamp(row[1]) < issue}
    return (pd.Series({m: r[0] for m, r in available.items()}, dtype=float).sort_index(),
            max((r[1] for r in available.values()), default=None))


def paper_credit_sources(issue, path=ARCHIVE):
    issue = pd.Timestamp(issue)
    entry = _ledger(path).get(issue - pd.DateOffset(months=2))
    return list(entry[2]) if entry and pd.Timestamp(entry[1]) < issue else []


def _download_sources(directory, ledger):
    _ledger(ledger)
    directory.mkdir(parents=True, exist_ok=True)
    with ledger.open() as stream:
        for row in csv.DictReader(stream):
            for i in (1, 2):
                dest = directory / (row[f"published{i}"].replace("-", "") + ".pdf")
                url = row[f"url{i}"]
                if dest.exists():
                    data = dest.read_bytes()
                else:
                    with urlopen(url, timeout=45) as response:
                        data = response.read()
                if hashlib.sha256(data).hexdigest() != row[f"sha256_{i}"]:
                    raise ValueError(f"Digest mismatch for {url}")
                if not dest.exists():
                    dest.write_bytes(data)
                dest.with_suffix(".url").write_text(url)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="Recheck corroborated paper H.15 releases.")
    parser.add_argument("pdf_directory", type=Path)
    parser.add_argument("--output", type=Path, default=ARCHIVE)
    parser.add_argument("--vision", type=Path, help="optional compiled h15_ocr.swift executable")
    parser.add_argument("--download", action="store_true", help="fetch and check the existing ledger's PDFs")
    parser.add_argument("--verify", action="store_true", help="compare a fresh rebuild to the existing ledger")
    args = parser.parse_args()
    if args.download:
        _download_sources(args.pdf_directory, args.output)
    if args.verify:
        with TemporaryDirectory() as work:
            candidate = Path(work) / "ledger.csv"
            rebuild(args.pdf_directory, candidate, args.vision)
            if candidate.read_bytes() != args.output.read_bytes():
                raise SystemExit("Reconstruction differs from the reference ledger.")
            print(f"Verified {len(_ledger(args.output))} paper H.15 months.")
    else:
        rebuild(args.pdf_directory, args.output, args.vision)
