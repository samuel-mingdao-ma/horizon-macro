"""Verify the economic transformations and immutable issue dates used for ALFRED ranks."""
import os
from pathlib import Path
import tempfile
import unittest
from unittest.mock import Mock, patch

import pandas as pd

from health_vintages import _issue_history, _weekly, load_health_vintages


class VintageSources(unittest.TestCase):
    def test_weekly_units_complete_claims_and_preissue_dates(self):
        issue = pd.Timestamp("2022-01-01")
        saturdays = pd.date_range("2019-01-01", "2021-12-31", freq="W-SAT")
        fridays = pd.date_range("2019-01-01", "2021-12-31", freq="W-FRI")
        claims = pd.Series(100.0, index=saturdays)
        claims.loc["2021-09-01":] = 120.0
        credit = pd.Series(fridays.day.to_numpy(dtype=float), index=fridays)

        def fetch(name, vintage):
            self.assertEqual(vintage, issue - pd.Timedelta(days=1))
            return claims if name == "ICSA" else credit

        with patch("health_vintages._weekly", side_effect=fetch):
            rows = _issue_history(issue)
            nov = pd.Timestamp("2021-11-01")
            self.assertEqual(rows.index.max(), nov)
            self.assertAlmostEqual(rows.at[nov, "claimsGrowth12"], 20.0)
            self.assertAlmostEqual(rows.at[nov, "credit"], (5 + 12 + 19 + 26) / 4)
            self.assertTrue(rows.vintageDate.eq("2021-12-31").all())
            claims = claims.drop(pd.Timestamp("2021-11-06"))
            self.assertTrue(pd.isna(_issue_history(issue).at[nov, "claimsGrowth12"]))

    def test_vintages_before_provider_coverage_never_borrow_later_history(self):
        with tempfile.TemporaryDirectory() as directory, patch("health_vintages._weekly") as network:
            panel = load_health_vintages(["2006-05-01", "2007-08-01"], refresh=True, cache=directory)
        self.assertTrue(panel.empty)
        network.assert_not_called()


    def test_cache_is_reused_offline_and_rejects_wrong_vintage(self):
        issue = "2019-05-01"
        f = pd.DataFrame({"featureDate": [pd.Timestamp("2019-03-01")], "claimsGrowth12": [0.5],
                          "credit": [-0.2], "vintageDate": ["2019-04-30"]}).set_index("featureDate")
        with tempfile.TemporaryDirectory() as directory, patch("health_vintages._issue_history", return_value=f) as fetch:
            self.assertTrue(load_health_vintages([issue], cache=directory).empty)
            fetch.assert_not_called()
            loaded = load_health_vintages([issue], cache=directory, refresh=True)
            again = load_health_vintages([issue], cache=directory, refresh=True)
            pd.testing.assert_frame_equal(loaded, again)
            fetch.assert_called_once_with(pd.Timestamp(issue))
            path = Path(directory) / (issue + ".csv.gz")
            f.assign(vintageDate="2019-05-02").to_csv(path)
            with self.assertRaisesRegex(ValueError, "cached.*vintage"):
                load_health_vintages([issue], cache=directory)

    def test_official_api_bounds_and_archive_column_date(self):
        vintage = pd.Timestamp("2019-04-30")
        payload = {"realtime_start": "2019-04-30", "realtime_end": "2019-04-30",
                   "observations": [{"date": "2019-04-26", "value": "-0.5"}]}
        response = Mock(ok=True)
        response.json.return_value = payload
        with patch.dict(os.environ, {"FRED_API_KEY": "test-only"}), patch("health_vintages.requests.get", return_value=response) as get:
            series = _weekly("NFCICREDIT", vintage)
            self.assertEqual(series.loc["2019-04-26"], -0.5)
            params = get.call_args.kwargs["params"]
            self.assertEqual((params["realtime_start"], params["realtime_end"], params["observation_end"]),
                             ("2019-04-30",) * 3)
        graph = Mock(ok=True, text="observation_date,NFCICREDIT_20190430\n2019-04-26,-0.5\n")
        with patch.dict(os.environ, {"FRED_API_KEY": ""}), patch("health_vintages.requests.get", return_value=graph) as get:
            self.assertEqual(_weekly("NFCICREDIT", vintage).loc["2019-04-26"], -0.5)
            self.assertEqual(get.call_args.kwargs["params"]["vintage_date"], "2019-04-30")
        # A named vintage mismatch must never become a correctly dated cache entry.
        graph.text = "observation_date,NFCICREDIT_20190531\n2019-04-26,-0.25\n"
        with patch.dict(os.environ, {"FRED_API_KEY": ""}), patch("health_vintages.requests.get", return_value=graph), patch("health_vintages.time.sleep"):
            with self.assertRaisesRegex(RuntimeError, "Could not verify"):
                _weekly("NFCICREDIT", vintage)


if __name__ == "__main__":
    unittest.main()
