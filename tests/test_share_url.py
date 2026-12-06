"""Shareable URL state round-trip and rent-swing tests for docs/app.js and extension/engine.js.
All fixture offers referenced here are SYNTHETIC EXAMPLES; all figures are estimates."""

import json
import os
import shutil
import subprocess
import unittest

from coop_compare.calc import compare
from coop_compare.model import load_offers

from .helpers import APP_JS, FIXTURES, ROOT, SAMPLES

NODE = shutil.which("node")
EXT_ENGINE = os.path.join(ROOT, "extension", "engine.js")


def run_node(script, *args):
    p = subprocess.run([NODE, "-e", script, *args], capture_output=True, text=True, check=True)
    return json.loads(p.stdout)


@unittest.skipIf(NODE is None, "node is not installed")
class ShareUrlCodec(unittest.TestCase):
    def test_roundtrip_samples_preserves_bit_identical_results(self):
        script = r"""
        const fs = require('fs');
        const core = require(process.argv[1]);
        const data = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'));
        const url = core.buildShareUrl('https://battlettt.github.io/coop-offer-comparator/?offers=stale#state=old', data.offers);
        const parsed = core.parseShareUrl(url);
        const v = core.validate(parsed.offers);
        const cmp = core.compare(v.offers);
        process.stdout.write(JSON.stringify({ url, parsed, issues: v.issues, cmp }));
        """
        out = run_node(script, APP_JS, SAMPLES)
        self.assertIn("#state=", out["url"])
        self.assertNotIn("offers=stale", out["url"])
        self.assertNotIn("state=old", out["url"])
        self.assertEqual(len(out["parsed"]["offers"]), 2)

        with open(SAMPLES, encoding="utf-8") as fh:
            py_offers, _ = load_offers(json.load(fh))
        py_cmp = compare(py_offers)
        for js_r, py_r in zip(out["cmp"]["results"], py_cmp["results"]):
            for key in ("gross_term", "deductions_total", "net_term", "takehome_term", "takehome_month"):
                self.assertEqual(float(js_r[key]).hex(), float(py_r[key]).hex(), key)

    def test_roundtrip_mixed_provinces_with_unicode_and_commute_modes(self):
        mixed = os.path.join(FIXTURES, "mixed_provinces.json")
        script = r"""
        const fs = require('fs');
        const core = require(process.argv[1]);
        const data = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'));
        // Add an accented city label to verify UTF-8 base64url round-trip
        const offers = data.offers.map((o, i) => i === 0 ? Object.assign({}, o, { label: 'Montréal Québec dev (synthetic)' }) : o);
        const enc = core.encodeShareState(offers);
        const fromHash = core.parseShareUrl('https://example.com/app/#state=' + enc);
        const fromQuery = core.parseShareUrl('https://example.com/app/?offers=' + enc);
        const fromRawJson = core.parseShareUrl('https://example.com/app/?offers=' + encodeURIComponent(JSON.stringify(offers)));
        process.stdout.write(JSON.stringify({ enc, fromHash, fromQuery, fromRawJson }));
        """
        out = run_node(script, APP_JS, mixed)
        self.assertRegex(out["enc"], r"^[A-Za-z0-9_-]+$")
        for variant in ("fromHash", "fromQuery", "fromRawJson"):
            self.assertIsNotNone(out[variant], variant)
            self.assertEqual(out[variant]["offers"][0]["label"], "Montréal Québec dev (synthetic)")
            self.assertEqual(len(out[variant]["offers"]), 4)

    def test_offer_to_card_state_preserves_presets_and_item_lines(self):
        script = r"""
        const core = require(process.argv[1]);
        const c1 = core.offerToCardState({
          label: 'Toronto role', city: 'Toronto', hourly_rate: 28, hours_per_week: 37.5,
          term_weeks: 16, arrangement: 'hybrid', commute: { mode: 'transit' },
          other_monthly: [{ name: 'phone', amount: 45 }],
          moving_costs: [{ name: 'van', amount: 350 }],
          lump_sums: [{ name: 'bonus', amount: 1000, taxable: true }, { name: 'grant', amount: 500, taxable: false }]
        });
        const c2 = core.offerToCardState({
          label: 'Calgary role', city: 'Calgary', province: 'Alberta', annual_salary: 65000,
          term_weeks: 24, arrangement: 'onsite', rent_per_month: 1400,
          commute: { mode: 'driving', km_per_day: 25, cost_per_km: 0.35, parking_per_month: 90, days_per_week: 5 }
        });
        process.stdout.write(JSON.stringify({ c1, c2 }));
        """
        out = run_node(script, APP_JS)
        c1, c2 = out["c1"], out["c2"]
        self.assertTrue(c1["rent_preset"])
        self.assertTrue(c1["transit_preset"])
        self.assertEqual(c1["province"], "Ontario")
        self.assertEqual(c1["pay_style"], "hourly")
        self.assertEqual(c1["other"], "phone, 45")
        self.assertEqual(c1["moving"], "van, 350")
        self.assertEqual(c1["lumps"], "bonus, 1000\ngrant, 500, untaxed")

        self.assertFalse(c2["rent_preset"])
        self.assertEqual(c2["rent"], "1400")
        self.assertEqual(c2["pay_style"], "salary")
        self.assertEqual(c2["annual_salary"], "65000")
        self.assertEqual(c2["mode"], "driving")
        self.assertEqual(c2["km"], "25")
        self.assertEqual(c2["parking"], "90")

    def test_malformed_share_urls_return_null_safely(self):
        script = r"""
        const core = require(process.argv[1]);
        const bad = [
          '', '#', '?offers=', '#state=!!!invalid!!!', '#state=e30',
          '#state=' + Buffer.from('{"v":1,"offers":[]}').toString('base64url'),
          '#state=' + Buffer.from('not json at all').toString('base64url'),
          'https://example.com/?foo=bar'
        ];
        process.stdout.write(JSON.stringify(bad.map(x => core.parseShareUrl(x))));
        """
        out = run_node(script, APP_JS)
        for item in out:
            self.assertIsNone(item)

    def test_build_share_url_preserves_unrelated_query_params(self):
        script = r"""
        const core = require(process.argv[1]);
        const url = core.buildShareUrl('https://example.com/app/?utm=test&offers=old#oldhash', [{ label: 'A', city: 'Waterloo' }]);
        process.stdout.write(JSON.stringify({ url }));
        """
        out = run_node(script, APP_JS)
        self.assertTrue(out["url"].startswith("https://example.com/app/?utm=test#state="))

    def test_winner_flip_rent_swing_actually_flips_winner(self):
        script = r"""
        const fs = require('fs');
        const core = require(process.argv[1]);
        const data = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'));
        const v = core.validate(data);
        const cmp = core.compare(v.offers);
        const flip = core.winnerFlipRentSwing(v.offers, cmp);
        // Raise winner's rent by flip.rent_swing_month + 0.01 and verify winner changes
        const winnerIdx = cmp.ranking[0].index;
        const bumped = v.offers.map((o, i) => i === winnerIdx
          ? Object.assign({}, o, { rent_per_month: o.rent_per_month + flip.rent_swing_month + 0.01 })
          : o);
        const cmpAfter = core.compare(bumped);
        process.stdout.write(JSON.stringify({
          beforeWinner: cmp.ranking[0].label,
          afterWinner: cmpAfter.ranking[0].label,
          flip
        }));
        """
        out = run_node(script, EXT_ENGINE, SAMPLES)
        self.assertNotEqual(out["beforeWinner"], out["afterWinner"])
        self.assertAlmostEqual(out["flip"]["rent_swing_month"], 962.97, places=2)
        self.assertTrue(out["flip"]["runner_up_drop_sufficient"])
        self.assertIn("$962.97", out["flip"]["summary"])

    def test_winner_flip_handles_runner_up_with_low_rent(self):
        script = r"""
        const core = require(process.argv[1]);
        const v = core.validate([
          { label: 'High pay', city: 'Waterloo', hourly_rate: 45, hours_per_week: 40, term_weeks: 16, arrangement: 'remote', rent_per_month: 800, commute: { mode: 'none' } },
          { label: 'Low pay', city: 'Waterloo', hourly_rate: 18, hours_per_week: 40, term_weeks: 16, arrangement: 'remote', rent_per_month: 500, commute: { mode: 'none' } }
        ]);
        const flip = core.winnerFlipRentSwing(v.offers);
        process.stdout.write(JSON.stringify(flip));
        """
        out = run_node(script, EXT_ENGINE)
        self.assertFalse(out["runner_up_drop_sufficient"])
        self.assertIn("even $0 rent", out["summary"])


class ShareUiMarkup(unittest.TestCase):
    def test_index_html_has_copy_link_button_and_status(self):
        with open(os.path.join(ROOT, "docs", "index.html"), encoding="utf-8") as fh:
            html = fh.read()
        self.assertIn('id="copy-link"', html)
        self.assertIn('id="share-status"', html)
        self.assertIn("Copy shareable link", html)


if __name__ == "__main__":
    unittest.main()
