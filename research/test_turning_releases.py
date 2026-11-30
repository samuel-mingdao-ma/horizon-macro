from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import Mock

from turning_releases import load_releases, parse_releases


def html(peaks, troughs):
    rows=[]
    for kind, series in [('Peaks',peaks),('Troughs',troughs)]:
        rows.append('<tr><td>'+kind+' of Economic Activity</td></tr>')
        rows.extend('<tr><td><span>'+d+'</span></td><td>'+a+'</td></tr>' for d,a in series)
    return '<table>'+''.join(rows)+'</table>'


class ReleaseTests(unittest.TestCase):
    def test_pairs_peaks_with_prior_trough_and_filters_by_publication(self):
        text=html([('March 2001','November 26,2001'),('July 1990','April 25,1991')],
                  [('March 1991','December 22,1992'),('November 1982','July 8,1983')])
        with TemporaryDirectory() as temp:
            cache=Path(temp)/'releases.json'
            cache.write_text('[]')
            rows=load_releases(True,cache=cache,as_of='2001-11-25',get=Mock(return_value=Mock(text=text)))
            self.assertEqual(rows,[dict(previousTrough='1982-11-01',peak='1990-07-01',announced='1991-04-25')])
            self.assertEqual(load_releases(cache=cache,as_of='2001-11-26')[1]['peak'],'2001-03-01')
            original=cache.read_bytes()
            with self.assertLogs(level='WARNING'):
                shorter=load_releases(True,cache=cache,get=Mock(return_value=Mock(text=html([],[]))))
            self.assertEqual(len(shorter),2)
            self.assertEqual(cache.read_bytes(),original)

    def test_rejects_missing_turning_point(self):
        text=html([('March 2001','November 26,2001'),('July 1990','April 25,1991')],
                  [('November 1982','July 8,1983')])
        with self.assertRaisesRegex(ValueError,'Incomplete'):
            parse_releases(text)


if __name__=='__main__':
    unittest.main()
