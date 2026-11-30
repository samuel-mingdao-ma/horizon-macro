"""Published NBER turning-point dates used to certify completed expansions."""

import json
import logging
import re
from datetime import date, datetime
from html.parser import HTMLParser
from pathlib import Path
from tempfile import NamedTemporaryFile

import requests


SOURCE_URL = 'https://www.nber.org/research/business-cycle-dating/business-cycle-dating-procedure-frequently-asked-questions'
CACHE = Path(__file__).parent / 'provider-cache' / 'nber-expansion-releases.json'


class ReleaseTable(HTMLParser):
    def __init__(self):
        super().__init__()
        self.rows = []
        self.row = None
        self.cell = None

    def handle_starttag(self, tag, attrs):
        if tag == 'tr':
            self.row = []
        elif self.row is not None and tag in ('th', 'td'):
            self.cell = []

    def handle_data(self, data):
        if self.cell is not None:
            self.cell.append(data)

    def handle_endtag(self, tag):
        if tag in ('th', 'td') and self.cell is not None:
            self.row.append(' '.join(''.join(self.cell).split()))
            self.cell = None
        elif tag == 'tr' and self.row is not None:
            self.rows.append(self.row)
            self.row = None


def parse_releases(html):
    table = ReleaseTable()
    table.feed(html)
    phase = None
    points = []
    for cells in table.rows:
        if not cells:
            continue
        if cells[0].lower() in ('peaks of economic activity', 'troughs of economic activity'):
            phase = cells[0].split()[0].lower()
        elif phase and len(cells) >= 2 and re.fullmatch(r'[A-Za-z]+ \d{4}', cells[0]):
            month = datetime.strptime(cells[0], '%B %Y').date()
            published = datetime.strptime(re.sub(r',\s*', ', ', cells[1]), '%B %d, %Y').date()
            if published <= month:
                raise ValueError('NBER announcement predates its turning point')
            points.append((month, phase, published))
    points.sort()
    releases = []
    for (start, kind, start_release), (end, next_kind, end_release) in zip(points,points[1:]):
        if kind == next_kind or start == end or start_release >= end_release:
            raise ValueError('Incomplete NBER turning-point chronology')
        if kind == 'troughs':
            releases.append(dict(previousTrough=start.isoformat(),peak=end.isoformat(),announced=end_release.isoformat()))
    if not releases:
        raise ValueError('Cannot locate the NBER announcement table')
    return releases


def load_releases(refresh=False, *, cache=CACHE, as_of=None, get=requests.get):
    releases = json.loads(cache.read_text())
    if refresh:
        try:
            response = get(SOURCE_URL, timeout=10, headers={'User-Agent':'HORIZON macro research'})
            response.raise_for_status()
            candidate = parse_releases(response.text)
            if candidate[:len(releases)] != releases:
                raise ValueError('Published history differs from the previously verified certificates')
            if candidate != releases:
                with NamedTemporaryFile('w',dir=cache.parent,delete=False) as f:
                    json.dump(candidate,f,indent=2)
                    f.write('\n')
                Path(f.name).replace(cache)
                releases = candidate
        except (requests.RequestException, ValueError) as exc:
            logging.warning('Using cached NBER peak announcements after refresh failed: %s',exc)
    through = str(as_of)[:10] if as_of is not None else date.max.isoformat()
    return [r for r in releases if r['announced']<=through]


BUNDLED_RELEASES = json.loads(CACHE.read_text())
