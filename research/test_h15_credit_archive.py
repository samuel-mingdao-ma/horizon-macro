"""Tests for issue-date identification, month-column geometry and two independent releases."""

import csv
from datetime import date
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest

import pandas as pd

import h15_credit_archive as paper


def bulletin(day, month_label="FEB", aaa="8.00", baa="9.25"):
    def columns(label, weekly, monthly):
        return f"{label:<22}{weekly:>8}{monthly:>15}"
    return "\n".join([day.strftime("%B %d, %Y"),
                      columns("Instruments", "MAR", month_label),
                      columns("Aaa", "11.00", aaa), columns("Baa", "15.00", baa)])


def source_url(day):
    return paper.ROOT_URL + f"1990s/H15_{day:%Y%m%d}.pdf"


class PaperArchiveTests(unittest.TestCase):
    def test_release_name_date_and_previous_month_are_required(self):
        day = date(1990, 3, 12)
        text = bulletin(day)
        self.assertEqual(paper.printed_rates(text, day), (800, 925))
        self.assertIsNone(paper.printed_rates(text, date(1990, 3, 19)))
        self.assertIsNone(paper.printed_rates(bulletin(day, month_label="Last week"), day))
        self.assertIsNone(paper.printed_rates(bulletin(day, month_label="JAN"), day))
        self.assertIsNone(paper.printed_rates(bulletin(day, aaa=""), day))
        self.assertIsNone(paper.printed_rates(bulletin(day, baa="8.7?"), day))

    def test_distinct_text_decodings_can_confirm_identity_but_cannot_disagree(self):
        day = date(1990, 3, 12)
        text = bulletin(day)
        without_date = text.replace("March 12, 1990", "unreadable")
        self.assertEqual(paper._document_rates([without_date, "March 12, 1990"], day), (800, 925))
        self.assertIsNone(paper._document_rates([text, bulletin(day, baa="9.26")], day))

    def test_matching_spread_alone_cannot_confirm_the_yield_components(self):
        def doc(d, rates, digest):
            day = date(1990, 3, d)
            return day, rates, source_url(day), digest
        first = doc(5, (800, 925), "a")
        revised = doc(12, (802, 927), "b")
        corrupt = doc(19, (800, 925), "a")
        second = doc(26, (802, 927), "d")
        self.assertIsNone(paper._confirmed_pair([first, revised, corrupt]))
        self.assertEqual(paper._confirmed_pair([second, first, corrupt, revised]), (revised, second))

    def test_rejects_lookalike_source_and_does_not_use_a_second_future_release(self):
        day = date(1990, 3, 12)
        self.assertTrue(paper.source_url_ok(source_url(day), day))
        self.assertFalse(paper.source_url_ok(source_url(day).replace(".org", ".org.example"), day))
        self.assertFalse(paper.source_url_ok(source_url(day), date(1990, 3, 5)))
        with TemporaryDirectory() as directory:
            ledger = Path(directory) / "ledger.csv"
            later = date(1990, 3, 26)
            with ledger.open("w", newline="") as out:
                writer = csv.writer(out)
                writer.writerow(paper.FIELDS)
                writer.writerow(["1990-02-01", 125, day, source_url(day), "a" * 64,
                                 later, source_url(later), "b" * 64])
            series, stamp = paper.paper_credit_history("1990-03-26", ledger)
            self.assertTrue(series.empty)
            self.assertIsNone(stamp)
            self.assertEqual(paper.paper_credit_sources("1990-03-26", ledger), [])
            series, stamp = paper.paper_credit_history("1990-04-01", ledger)
            self.assertEqual(series.at[pd.Timestamp("1990-02-01")], 1.25)
            self.assertEqual(stamp, "1990-03-26")
            self.assertEqual(paper.paper_credit_sources("1990-04-01", ledger), [source_url(day), source_url(later)])

    def test_production_ledger_has_independent_sources_and_long_reference_history(self):
        series, stamp = paper.paper_credit_history("1990-01-01")
        self.assertGreaterEqual(len(series), 60)
        self.assertLess(stamp, "1990-01-01")
        self.assertTrue(series.index.is_unique)
        self.assertTrue((series >= 0).all())


if __name__ == "__main__":
    unittest.main()
