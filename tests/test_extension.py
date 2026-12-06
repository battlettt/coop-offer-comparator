"""Tests for the WaterlooWorks Chrome Manifest V3 extension (extension/).
Covers MV3 manifest & CSP validation, JS syntax, zero-network guarantee,
bit-identical Python <-> extension/engine.js parity on SYNTHETIC EXAMPLES,
WaterlooWorks compensation/location/term extractors, and posting/ranking DOM parsing."""

import glob
import json
import os
import shutil
import subprocess
import unittest

from coop_compare.calc import compare
from coop_compare.model import has_errors, validate
from coop_compare.presets import presets_snapshot
from coop_compare.tax_tables import tables_snapshot

from .helpers import APP_JS, FIXTURES, ROOT, SAMPLES

NODE = shutil.which("node")
EXT_DIR = os.path.join(ROOT, "extension")
EXT_ENGINE = os.path.join(EXT_DIR, "engine.js")
EXT_EXTRACTORS = os.path.join(EXT_DIR, "extractors.js")
FILES = [SAMPLES] + sorted(glob.glob(os.path.join(FIXTURES, "*.json")))


def read_ext(name):
    with open(os.path.join(EXT_DIR, name), encoding="utf-8") as fh:
        return fh.read()


def run_node(script, *args):
    p = subprocess.run([NODE, "-e", script, *args], capture_output=True, text=True, check=True)
    return json.loads(p.stdout)


def python_run(path):
    with open(path, encoding="utf-8") as fh:
        data = json.load(fh)
    offers, issues = validate(data)
    result = {
        "issues": issues,
        "offers": offers,
        "compare": compare(offers) if offers and not has_errors(issues) else None,
    }
    return json.loads(json.dumps(result))


class ManifestAndSecurity(unittest.TestCase):
    def test_manifest_v3_structure_and_strict_csp(self):
        manifest = json.loads(read_ext("manifest.json"))
        self.assertEqual(manifest["manifest_version"], 3)
        self.assertEqual(manifest["permissions"], ["storage"])
        self.assertEqual(manifest["host_permissions"], ["https://waterlooworks.uwaterloo.ca/*"])
        csp = manifest["content_security_policy"]["extension_pages"]
        self.assertIn("connect-src 'none'", csp)
        self.assertIn("script-src 'self'", csp)

        cs = manifest["content_scripts"][0]
        self.assertEqual(cs["matches"], ["https://waterlooworks.uwaterloo.ca/*"])
        self.assertEqual(cs["js"], ["engine.js", "extractors.js", "content.js"])
        self.assertEqual(cs["css"], ["overlay.css"])
        self.assertEqual(manifest["action"]["default_popup"], "popup.html")

        # Verify every referenced file and PNG icon exists
        for rel in cs["js"] + cs["css"] + [manifest["action"]["default_popup"]]:
            self.assertTrue(os.path.isfile(os.path.join(EXT_DIR, rel)), rel)
        for icon_rel in manifest["icons"].values():
            icon_path = os.path.join(EXT_DIR, icon_rel)
            self.assertTrue(os.path.isfile(icon_path), icon_rel)
            with open(icon_path, "rb") as fh:
                self.assertEqual(fh.read(8), b"\x89PNG\r\n\x1a\n", icon_rel)

    def test_zero_network_calls_and_no_inline_scripts(self):
        for fname in ("engine.js", "extractors.js", "content.js", "popup.js", "popup.html"):
            text = read_ext(fname)
            for bad in ("fetch(", "XMLHttpRequest", "WebSocket", "import(", "<script src=\"http", "eval("):
                self.assertNotIn(bad, text, (fname, bad))
        popup_html = read_ext("popup.html")
        # Ensure scripts are strictly external self-hosted files (MV3 CSP compliant)
        self.assertIn('<script src="engine.js"></script>', popup_html)
        self.assertIn('<script src="popup.js"></script>', popup_html)
        self.assertNotIn("onclick=", popup_html)

    def test_disclaimers_present_in_extension(self):
        self.assertIn("Estimates only", read_ext("manifest.json"))
        self.assertIn("Estimates only", read_ext("content.js"))
        self.assertIn("Estimates only", read_ext("popup.html"))

    @unittest.skipIf(NODE is None, "node is not installed")
    def test_all_extension_js_files_parse(self):
        for fname in ("engine.js", "extractors.js", "content.js", "popup.js"):
            p = subprocess.run([NODE, "--check", os.path.join(EXT_DIR, fname)], capture_output=True, text=True)
            self.assertEqual(p.returncode, 0, (fname, p.stderr))

    def test_engine_core_matches_docs_app_js_verbatim(self):
        with open(APP_JS, encoding="utf-8") as fh:
            app_lines = fh.readlines()
        with open(EXT_ENGINE, encoding="utf-8") as fh:
            ext_lines = fh.readlines()
        app_start = next(i for i, l in enumerate(app_lines) if "/* ===================== CORE: tables" in l)
        app_end = next(i for i, l in enumerate(app_lines) if "root.CoopCore = CORE;" in l)
        ext_start = next(i for i, l in enumerate(ext_lines) if "/* ===================== CORE: tables" in l)
        ext_end = next(i for i, l in enumerate(ext_lines) if "root.CoopCore = CORE;" in l)
        self.assertEqual(app_lines[app_start:app_end + 1], ext_lines[ext_start:ext_end + 1])


@unittest.skipIf(NODE is None, "node is not installed")
class ExtensionEngineParity(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        p = subprocess.run(
            [NODE, os.path.join(ROOT, "tests", "js_runner.js"), EXT_ENGINE] + FILES,
            capture_output=True, text=True, check=True,
        )
        cls.js = json.loads(p.stdout)

    def test_tax_tables_and_presets_identical(self):
        self.assertEqual(self.js["tables"], json.loads(json.dumps(tables_snapshot())))
        self.assertEqual(self.js["presets"], json.loads(json.dumps(presets_snapshot())))

    def test_every_fixture_bit_identical_to_python(self):
        self.assertEqual(len(self.js["runs"]), len(FILES))
        for path, run in zip(FILES, self.js["runs"]):
            py = python_run(path)
            name = os.path.basename(path)
            with self.subTest(fixture=name, part="issues"):
                self.assertEqual(run["issues"], py["issues"])
            with self.subTest(fixture=name, part="offers"):
                self.assertEqual(run["offers"], py["offers"])
            with self.subTest(fixture=name, part="compare"):
                self.assertEqual(run["compare"], py["compare"])
            if run["compare"] is not None:
                for a, b in zip(run["compare"]["results"], py["compare"]["results"]):
                    for key in ("gross_term", "deductions_total", "net_term", "living_term",
                                "lump_tax", "takehome_term", "takehome_month", "takehome_week"):
                        self.assertEqual(float(a[key]).hex(), float(b[key]).hex(), (name, key))


@unittest.skipIf(NODE is None, "node is not installed")
class WaterlooWorksExtractors(unittest.TestCase):
    def test_hourly_compensation_formats(self):
        script = r"""
        const ext = require(process.argv[1]);
        const cases = [
          '$28.50/hr',
          'CAD $32.00 per hour',
          '26/h',
          '$26 - $30/hr',
          '$24.50 to $27.50 per hour',
          '$31.25/hr + $1,500 relocation bonus'
        ];
        process.stdout.write(JSON.stringify(cases.map(c => ext.parseCompensation(c, 16))));
        """
        out = run_node(script, EXT_EXTRACTORS)
        self.assertEqual(out[0]["hourly_rate"], 28.5)
        self.assertEqual(out[1]["hourly_rate"], 32.0)
        self.assertEqual(out[2]["hourly_rate"], 26.0)
        self.assertEqual(out[3]["hourly_rate"], 28.0)
        self.assertEqual(out[3]["range"], [26, 30])
        self.assertEqual(out[4]["hourly_rate"], 26.0)
        self.assertEqual(out[5]["hourly_rate"], 31.25)

    def test_monthly_weekly_term_and_annual_formats(self):
        script = r"""
        const ext = require(process.argv[1]);
        const core = require(process.argv[2]);
        const monthly = ext.parseCompensation('$5,200/month', 16);
        const monthlyRange = ext.parseCompensation('$4,800 - $5,400/mo', 16);
        const weekly = ext.parseCompensation('$1,100/week', 16);
        const biweekly = ext.parseCompensation('$2,200 bi-weekly', 16);
        const term16 = ext.parseCompensation('$21,000/term', 16);
        const term24 = ext.parseCompensation('$30,000 for 6 months', 16);
        const term32 = ext.parseCompensation('$36,000 for 8 months', 16);
        const annual = ext.parseCompensation('$72,000/year', 16);
        const annualK = ext.parseCompensation('$78k/yr', 16);

        // Verify term pay reproduces exact gross_term inside CoopCore
        const v16 = core.validate([ext.buildOfferFromExtraction({
          label: 'Term16', city: 'Waterloo', province: 'Ontario', preset_city: 'Waterloo',
          compensation: term16, term_weeks: 16, arrangement: 'onsite'
        })]);
        const r16 = core.computeOffer(v16.offers[0]);

        const v24 = core.validate([ext.buildOfferFromExtraction({
          label: 'Term24', city: 'Vancouver', province: 'British Columbia', preset_city: 'Vancouver',
          compensation: term24, term_weeks: 24, arrangement: 'hybrid'
        })]);
        const r24 = core.computeOffer(v24.offers[0]);

        process.stdout.write(JSON.stringify({
          monthly, monthlyRange, weekly, biweekly, term16, term24, term32, annual, annualK,
          gross16: r16.gross_term, gross24: r24.gross_term
        }));
        """
        out = run_node(script, EXT_EXTRACTORS, EXT_ENGINE)
        self.assertEqual(out["monthly"]["annual_salary"], 62400)
        self.assertEqual(out["monthlyRange"]["annual_salary"], 61200)
        self.assertEqual(out["weekly"]["annual_salary"], 57200)
        self.assertEqual(out["biweekly"]["annual_salary"], 57200)
        self.assertAlmostEqual(out["gross16"], 21000.0, places=6)
        self.assertAlmostEqual(out["gross24"], 30000.0, places=6)
        self.assertEqual(out["term24"]["effective_term_weeks"], 24)
        self.assertEqual(out["term32"]["effective_term_weeks"], 32)
        self.assertEqual(out["annual"]["annual_salary"], 72000)
        self.assertEqual(out["annualK"]["annual_salary"], 78000)

    def test_ignores_bonuses_and_funding_as_base_pay_and_detects_lumps(self):
        script = r"""
        const ext = require(process.argv[1]);
        const bonusOnly = ext.parseCompensation('$1,500 relocation stipend; competitive wage based on experience', 16);
        const funding = ext.parseCompensation('Series B ($50M raised) paying $34.50/hr', 16);
        const usd = ext.parseCompensation('USD $42/hr', 16);
        const lumps = ext.parseLumpSums('$28.50/hr plus $1,500 relocation stipend and signing bonus of $1,000');
        process.stdout.write(JSON.stringify({ bonusOnly, funding, usd, lumps }));
        """
        out = run_node(script, EXT_EXTRACTORS)
        self.assertIsNone(out["bonusOnly"])
        self.assertEqual(out["funding"]["hourly_rate"], 34.5)
        self.assertEqual(out["usd"]["currency"], "USD")
        self.assertEqual(len(out["lumps"]), 2)
        self.assertEqual({l["amount"] for l in out["lumps"]}, {1500, 1000})

    def test_location_and_province_mapping(self):
        script = r"""
        const ext = require(process.argv[1]);
        const inputs = [
          ['Toronto, ON', ''],
          ['Vancouver, British Columbia', ''],
          ['Montréal, QC', ''],
          ['Calgary', 'Alberta'],
          ['Kitchener-Waterloo', 'Ontario'],
          ['Mississauga, ON', ''],
          ['Burnaby, BC', ''],
          ['North Vancouver, BC', ''],
          ['Edmonton, AB', ''],
          ['Remote (Canada)', ''],
          ['Remote', 'British Columbia']
        ];
        process.stdout.write(JSON.stringify(inputs.map(([loc, prov]) => ext.parseLocation(loc, prov))));
        """
        out = run_node(script, EXT_EXTRACTORS)
        self.assertEqual((out[0]["city"], out[0]["province"], out[0]["preset_city"]), ("Toronto", "Ontario", "Toronto"))
        self.assertEqual((out[1]["city"], out[1]["province"], out[1]["preset_city"]), ("Vancouver", "British Columbia", "Vancouver"))
        self.assertEqual((out[2]["city"], out[2]["province"], out[2]["preset_city"]), ("Montreal", "Quebec", "Montreal"))
        self.assertEqual((out[3]["city"], out[3]["province"], out[3]["preset_city"]), ("Calgary", "Alberta", "Calgary"))
        self.assertEqual((out[4]["city"], out[4]["province"], out[4]["preset_city"]), ("Waterloo", "Ontario", "Waterloo"))
        self.assertEqual((out[5]["city"], out[5]["province"], out[5]["nearby_preset_city"]), ("Mississauga", "Ontario", "Toronto"))
        self.assertEqual((out[6]["city"], out[6]["province"], out[6]["nearby_preset_city"]), ("Burnaby", "British Columbia", "Vancouver"))
        self.assertEqual((out[7]["city"], out[7]["province"], out[7]["nearby_preset_city"]), ("North Vancouver", "British Columbia", "Vancouver"))
        self.assertEqual((out[8]["city"], out[8]["province"], out[8]["nearby_preset_city"]), ("Edmonton", "Alberta", "Calgary"))
        self.assertTrue(out[9]["is_remote_location"])
        self.assertEqual(out[9]["province"], "Ontario")
        self.assertTrue(out[10]["is_remote_location"])
        self.assertEqual(out[10]["province"], "British Columbia")

    def test_term_weeks_hours_and_arrangement_parsers(self):
        script = r"""
        const ext = require(process.argv[1]);
        process.stdout.write(JSON.stringify({
          w16: ext.parseTermWeeks('4 months'),
          w24: ext.parseTermWeeks('6-month co-op'),
          w32: ext.parseTermWeeks('8 months (2 consecutive work terms)'),
          w12: ext.parseTermWeeks('12 weeks'),
          wDef: ext.parseTermWeeks(''),
          hrs: ext.parseHoursPerWeek('37.5 hours/week'),
          hrsDef: ext.parseHoursPerWeek('competitive'),
          arrH: ext.parseArrangement('Hybrid - 3 days in office'),
          arrR: ext.parseArrangement('Fully remote in Canada'),
          arrO: ext.parseArrangement('In-person at Waterloo HQ')
        }));
        """
        out = run_node(script, EXT_EXTRACTORS)
        self.assertEqual(out["w16"]["term_weeks"], 16)
        self.assertEqual(out["w24"]["term_weeks"], 24)
        self.assertEqual(out["w32"]["term_weeks"], 32)
        self.assertEqual(out["w12"]["term_weeks"], 12)
        self.assertEqual((out["wDef"]["term_weeks"], out["wDef"]["assumed"]), (16, True))
        self.assertEqual((out["hrs"]["hours_per_week"], out["hrs"]["assumed"]), (37.5, False))
        self.assertEqual((out["hrsDef"]["hours_per_week"], out["hrsDef"]["assumed"]), (40, True))
        self.assertEqual(out["arrH"]["arrangement"], "hybrid")
        self.assertEqual(out["arrR"]["arrangement"], "remote")
        self.assertEqual(out["arrO"]["arrangement"], "onsite")

    def test_dom_extraction_for_posting_and_rankings_end_to_end(self):
        script = r"""
        const ext = require(process.argv[1]);
        const core = require(process.argv[2]);

        // Minimal mock DOM matching WaterlooWorks table posting structure
        function makePostingDoc() {
          const rows = [
            ['Job ID', '394812'],
            ['Job Title', 'Backend Software Developer (Co-op)'],
            ['Organization', 'Northstar Labs'],
            ['Work Term Duration', '4 months'],
            ['Job - City', 'Toronto'],
            ['Job - Province / State', 'Ontario'],
            ['Work Arrangement', 'Hybrid (3 days in office)'],
            ['Compensation and Benefits Information', '$32.00/hr, 37.5 hours/week + $1,000 signing bonus']
          ].map(([k, v]) => ({
            querySelectorAll: () => [{ textContent: k }, { textContent: v }]
          }));
          return {
            location: { href: 'https://waterlooworks.uwaterloo.ca/myAccount/co-op/coop-postings.htm?postingId=394812' },
            body: { textContent: 'Compensation and Benefits Information $32.00/hr' },
            querySelector: (sel) => sel.includes('h1') ? { textContent: '394812 - Backend Software Developer (Co-op)' } : null,
            querySelectorAll: (sel) => sel === 'tr' ? rows : []
          };
        }

        // Minimal mock DOM for non-preset city (Mississauga) with monthly pay
        function makeMississaugaDoc() {
          const rows = [
            ['Job ID', '401220'],
            ['Job Title', 'Data Engineering Intern'],
            ['Organization', 'Maple Analytics'],
            ['Work Term Duration', '6 months'],
            ['Job - City', 'Mississauga, ON'],
            ['Compensation and Benefits Information', '$5,200/month']
          ].map(([k, v]) => ({
            querySelectorAll: () => [{ textContent: k }, { textContent: v }]
          }));
          return {
            location: { href: 'https://waterlooworks.uwaterloo.ca/myAccount/co-op/coop-postings.htm?postingId=401220' },
            body: { textContent: 'Work Term Duration 6 months' },
            querySelector: () => null,
            querySelectorAll: (sel) => sel === 'tr' ? rows : []
          };
        }

        // Minimal mock DOM for WaterlooWorks Rankings table
        function makeRankingsDoc() {
          const ths = ['Job ID', 'Job Title', 'Organization', 'Employer Rank', 'City', 'Compensation'].map(t => ({ textContent: t }));
          const trs = [
            ['394812', 'Backend Software Developer (Co-op)', 'Northstar Labs', 'Offer', 'Toronto, ON', '$32.00/hr'],
            ['401220', 'Data Engineering Intern', 'Maple Analytics', 'Ranked', 'Waterloo, ON', '$28.00/hr']
          ].map(cells => ({
            querySelectorAll: (s) => s === 'td' ? cells.map(c => ({ textContent: c })) : []
          }));
          const table = {
            querySelectorAll: (s) => s.includes('th') ? ths : trs
          };
          return {
            location: { href: 'https://waterlooworks.uwaterloo.ca/myAccount/co-op/rankings.htm' },
            body: { textContent: 'Co-op Rankings' },
            querySelector: (s) => s.includes('rankings') ? table : null,
            querySelectorAll: (s) => s === 'table' ? [table] : (s === 'thead th' ? ths : [])
          };
        }

        const pDoc = makePostingDoc();
        const pType = ext.detectPageType(pDoc, pDoc.location.href);
        const pExt = ext.extractPostingFromDocument(pDoc, pDoc.location.href);
        const pOffer = ext.buildOfferFromExtraction(pExt);
        const pVal = core.validate([pOffer]);
        const pRes = core.computeOffer(pVal.offers[0]);

        const mDoc = makeMississaugaDoc();
        const mExt = ext.extractPostingFromDocument(mDoc, mDoc.location.href);
        const mOffer = ext.buildOfferFromExtraction(mExt);
        const mVal = core.validate([mOffer]);
        const mRes = core.computeOffer(mVal.offers[0]);

        const rDoc = makeRankingsDoc();
        const rType = ext.detectPageType(rDoc, rDoc.location.href);
        const rRows = ext.extractRankingRows(rDoc);

        process.stdout.write(JSON.stringify({
          pType, pExt, pErrors: pVal.issues.filter(i => i.level === 'error'), pRes,
          mExt, mErrors: mVal.issues.filter(i => i.level === 'error'), mRes,
          rType, rRowsCount: rRows.length, rFirst: {
            jobId: rRows[0].jobId, title: rRows[0].title, org: rRows[0].organization,
            status: rRows[0].employerStatus, rate: rRows[0].compensation.hourly_rate
          }
        }));
        """
        out = run_node(script, EXT_EXTRACTORS, EXT_ENGINE)
        self.assertEqual(out["pType"], "posting")
        self.assertEqual(out["pExt"]["jobId"], "394812")
        self.assertEqual(out["pExt"]["city"], "Toronto")
        self.assertEqual(out["pExt"]["province"], "Ontario")
        self.assertEqual(out["pExt"]["arrangement"], "hybrid")
        self.assertEqual(out["pExt"]["hours_per_week"], 37.5)
        self.assertEqual(out["pExt"]["compensation"]["hourly_rate"], 32.0)
        self.assertEqual(len(out["pExt"]["lump_sums"]), 1)
        self.assertEqual(out["pErrors"], [])
        self.assertGreater(out["pRes"]["takehome_month"], 0)

        self.assertEqual(out["mExt"]["city"], "Mississauga")
        self.assertEqual(out["mExt"]["term_weeks"], 24)
        self.assertEqual(out["mErrors"], [])
        self.assertGreater(out["mRes"]["gross_month"], 5000)

        self.assertEqual(out["rType"], "rankings")
        self.assertEqual(out["rRowsCount"], 2)
        self.assertEqual(out["rFirst"]["jobId"], "394812")
        self.assertEqual(out["rFirst"]["status"], "Offer")
        self.assertEqual(out["rFirst"]["rate"], 32.0)

    def test_dl_layout_and_four_month_term_slash_format(self):
        script = r"""
        const ext = require(process.argv[1]);
        const core = require(process.argv[2]);
        const pairs = [
          ['Job Title', 'ML Research Intern'],
          ['Organization', 'Pacific AI'],
          ['Location', 'Vancouver, BC'],
          ['Compensation', '$21,000 / 4-month term'],
          ['Work Model', 'Remote']
        ];
        const dts = pairs.map(([k, v]) => ({
          textContent: k,
          nextElementSibling: { tagName: 'DD', textContent: v }
        }));
        const doc = {
          location: { href: 'https://waterlooworks.uwaterloo.ca/myAccount/co-op/coop-postings.htm?jobId=512345' },
          body: { textContent: 'Job Summary ML Research Intern' },
          querySelector: () => null,
          querySelectorAll: (sel) => sel === 'dt' ? dts : []
        };
        const extracted = ext.extractPostingFromDocument(doc, doc.location.href);
        const offer = ext.buildOfferFromExtraction(extracted);
        const v = core.validate([offer]);
        const res = core.computeOffer(v.offers[0]);
        process.stdout.write(JSON.stringify({
          extracted,
          errors: v.issues.filter(i => i.level === 'error'),
          gross_term: res.gross_term,
          province: res.province,
          commute_month: res.commute_month
        }));
        """
        out = run_node(script, EXT_EXTRACTORS, EXT_ENGINE)
        self.assertEqual(out["extracted"]["jobId"], "512345")
        self.assertEqual(out["extracted"]["arrangement"], "remote")
        self.assertEqual(out["errors"], [])
        self.assertAlmostEqual(out["gross_term"], 21000.0, places=6)
        self.assertEqual(out["province"], "British Columbia")
        self.assertEqual(out["commute_month"], 0)


if __name__ == "__main__":
    unittest.main()
