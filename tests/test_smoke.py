"""Playwright smoke test: load dist/index.html, check the map renders, run one county query.

Needs network access to maps.wake.gov. Skipped if Playwright is not installed.
Run with: pytest tests/test_smoke.py
"""
import json

import pytest

playwright = pytest.importorskip("playwright.sync_api")


@pytest.fixture(scope="module")
def page_url(tmp_path_factory):
    import build
    out = tmp_path_factory.mktemp("smoke") / "index.html"
    build.build(out)
    return out.as_uri()


@pytest.fixture()
def page(page_url):
    with playwright.sync_playwright() as p:
        browser = p.chromium.launch()
        pg = browser.new_page(viewport={"width": 1400, "height": 900})
        errors = []
        pg.on("pageerror", lambda e: errors.append(str(e)))
        pg.goto(page_url)
        pg.errors = errors
        yield pg
        browser.close()


def test_page_loads_without_script_errors(page):
    page.wait_for_selector(".leaflet-container")
    page.wait_for_timeout(500)
    assert page.errors == []


def test_map_renders(page):
    page.wait_for_selector(".leaflet-tile-loaded", timeout=20000)
    assert page.locator(".leaflet-control-zoom").count() == 1
    assert page.locator("#aboutBody li").count() >= 8   # per-dataset source/date rows


@pytest.mark.network
def test_county_foreclosure_query(page):
    page.check("#f_fc")
    page.wait_for_function(
        "() => /parcels? shown/.test(document.getElementById('status').textContent)", timeout=45000)
    text = page.locator("#status").text_content()
    assert "⚠️" not in text, text
    assert page.locator("#navBar").is_visible()
    assert page.errors == []


# ---------------------------------------------------------------- Acquisition Score (no network)
SCORE_CASES = """() => {
  localStorage.removeItem('wcpm_score_v1');
  scoreCfg = loadScoreSettings(); activePreset = null;
  const yrs = n => new Date(Date.now() - n * 31557600000 - 86400000).toISOString();
  // a REID that is in SIGNALS with a precomputed plan designation, to exercise the upside lookup
  const pick = cls => Object.entries(SIGNALS).find(([r, s]) => s.u && fluClass(s.p, s.u) === cls)[0];
  const base = {OWNER:"SMITH JOHN", SITE_ADDRESS:"1 MAIN ST", ADDR1:"1 MAIN ST", ADDR3:"RALEIGH NC 27601",
                DEED_ACRES:10, BLDG_VAL:0, TOTAL_VALUE_ASSD:100000, LAND_CLASS_DECODE:"Vacant", DEED_DATE:yrs(30)};
  const S = a => { const sc = scoreFor(a, null); return [sc.total, ...sc.parts.map(p => p.pts), sc.constrained, sc.fluPending]; };
  const out = {};
  out.upside_full = S({...base, REID: pick("upside")});
  out.upside_built = S({...base, REID: pick("upside"), BLDG_VAL: 90000, LAND_CLASS_DECODE: "Residential"});
  out.constrained = S({...base, REID: pick("constrained")});
  out.unknown = S({...base, REID: "9999999"});
  out.size_small = S({...base, REID: "9999999", DEED_ACRES: 2.5});
  out.size_big = S({...base, REID: "9999999", DEED_ACRES: 80});
  out.held_16 = S({...base, REID: "9999999", DEED_DATE: yrs(17)});
  out.held_10 = S({...base, REID: "9999999", DEED_DATE: yrs(11)});
  out.held_5 = S({...base, REID: "9999999", DEED_DATE: yrs(5)});
  activePreset = "vacant";
  out.vacant_preset = S({...base, REID: "9999999", DEED_ACRES: 1});
  activePreset = null;
  // distress: the strongest signal + bonuses, capped at 40
  const fc = Object.keys(SIGNALS).find(r => SIGNALS[r].f);
  const d2 = Object.keys(SIGNALS).find(r => !SIGNALS[r].f && (SIGNALS[r].y || []).length >= 2);
  const d1 = Object.keys(SIGNALS).find(r => !SIGNALS[r].f && (SIGNALS[r].y || []).length === 1);
  const away = {ADDR1: "9 ELM AVE", ADDR3: "AUSTIN TX 78701"};
  out.fc_absentee_oos = scoreFor({...base, REID: fc, ...away}, null).parts[0].pts;
  out.delq2_absentee_oos = scoreFor({...base, REID: d2, ...away}, null).parts[0].pts;
  out.delq1 = scoreFor({...base, REID: d1}, null).parts[0].pts;
  out.inherited = scoreFor({...base, REID: "9999999", OWNER: "SMITH JOHN HEIRS"}, null).parts[0].pts;
  out.none = scoreFor({...base, REID: "9999999"}, null).parts[0].pts;
  // edited weights are used and saved
  scoreCfg.w.distress = 20; saveScoreSettings();
  out.capped = scoreFor({...base, REID: fc, ...away}, null).parts[0].pts;
  out.max = scoreMax();
  out.saved = JSON.parse(localStorage.getItem('wcpm_score_v1')).w.distress;
  return out;
}"""


def test_acquisition_score_rules(page):
    page.wait_for_selector(".leaflet-container")
    o = page.evaluate(SCORE_CASES)
    # [total, distress, upside, size, motivation, constrained, upside pending]
    # (signal parcels carry their own distress points, so compare upside / size / motivation / flags)
    assert o["upside_full"][2:] == [30, 15, 15, False, False]
    assert o["upside_built"][2:] == [15, 15, 15, False, False]         # plan fits, already built: half
    assert o["constrained"][2:] == [0, 15, 15, True, False]
    assert o["upside_full"][0] == sum(o["upside_full"][1:5])
    assert o["unknown"] == [30, 0, 0, 15, 15, False, True]             # no designation known yet
    assert o["size_small"][3] == 8 and o["size_big"][3] == 8           # 2.5 ac and 80 ac taper to half
    assert [o["held_16"][4], o["held_10"][4], o["held_5"][4]] == [10, 5, 0]
    assert o["vacant_preset"][3] == 8                                  # vacant target: 1 ac of 2 ac
    assert o["fc_absentee_oos"] == 40                                  # 40 + 5 + 5 capped at 40
    assert o["delq2_absentee_oos"] == 40                               # 30 + vacancy 5 + out-of-state 5
    assert o["delq1"] == 20 and o["inherited"] == 15 and o["none"] == 0
    assert o["capped"] == 20 and o["max"] == 80 and o["saved"] == 20
    assert page.errors == []


def test_score_ui_present(page):
    page.wait_for_selector(".leaflet-container")
    page.click("#scoreCfgBtn")
    page.wait_for_selector("#scoreDrawer.open")
    assert page.locator('#sdBody input[type="range"]').count() == 10
    assert "in this browser only" in page.locator("#sdBody").inner_text()
    page.check("#cbScore")
    assert "Constrained" in page.locator("#legend").inner_text()
    assert page.errors == []


# ---------------------------------------------------------------- resilience (county service intercepted, no network)
PARCELS = "**/Property/Parcels/MapServer/0/query"


def _fast_net(page):
    page.wait_for_selector(".leaflet-container")
    page.evaluate("NET.timeout = 1500; NET.backoff = 50")


def test_parcel_service_down_shows_message_and_retry_recovers(page):
    calls = {"n": 0}

    def refuse(route):
        calls["n"] += 1
        route.abort("connectionrefused")
    page.route(PARCELS, refuse)
    _fast_net(page)
    calls["n"] = 0
    page.check("#f_fc")
    page.wait_for_selector("#svcBanner .svcLine", timeout=15000)
    banner = page.locator("#svcBanner").inner_text()
    assert "Wake County parcel service" in banner and "tried 3 times" in banner
    assert "⚠️" in page.locator("#status").inner_text()
    assert calls["n"] == 3                                     # first try + 2 retries
    # service comes back: Retry reloads and clears the banner
    page.unroute(PARCELS)
    page.route(PARCELS, lambda route: route.fulfill(status=200, content_type="application/json",
                                                     body='{"features": []}'))
    page.click("#svcBanner .svcRetry")
    page.wait_for_function("() => /parcels? shown/.test(document.getElementById('status').textContent)", timeout=15000)
    assert not page.locator("#svcBanner").is_visible()
    assert page.errors == []


def test_hung_service_times_out(page):
    page.route(PARCELS, lambda route: None)                    # never answers
    _fast_net(page)
    page.check("#f_fc")
    page.wait_for_selector("#svcBanner .svcLine", timeout=20000)
    assert "did not respond within 2 s" in page.locator("#svcBanner").inner_text()


def test_disclaimer_and_per_browser_notices(page):
    page.wait_for_selector(".leaflet-container")
    text = page.locator("#sidebar").inner_text()
    assert "The signals are screening aids built from public records; verify them before acting." in text
    assert "saved in this browser only" in text
    assert "in this browser only" in page.locator("#ltSender").inner_text()
    assert page.locator("#sCompany").input_value() == ""       # sender company starts blank


def test_mobile_drawer_and_bottom_sheet(page_url):
    with playwright.sync_playwright() as p:
        browser = p.chromium.launch()
        pg = browser.new_page(viewport={"width": 390, "height": 844}, is_mobile=True, has_touch=True)
        errors = []
        pg.on("pageerror", lambda e: errors.append(str(e)))
        pg.route(PARCELS, lambda route: route.fulfill(status=200, content_type="application/json", body=json.dumps(
            {"features": [{"attributes": {"REID": "0000116", "SITE_ADDRESS": "1 TEST ST", "DEED_ACRES": 6,
                                          "TOTAL_VALUE_ASSD": 1000, "BLDG_VAL": 0, "LAND_CLASS_DECODE": "Vacant"},
                           "geometry": {"rings": [[[-78.64, 35.78], [-78.639, 35.78], [-78.639, 35.781], [-78.64, 35.781], [-78.64, 35.78]]]}}]})))
        pg.goto(page_url)
        pg.wait_for_selector(".leaflet-container")
        left = lambda: pg.evaluate("document.getElementById('sidebar').getBoundingClientRect().right")
        assert left() <= 0                                     # sidebar starts off-screen
        assert pg.locator("#menuBtn").is_visible()
        pg.tap("#menuBtn")
        pg.wait_for_timeout(350)
        assert left() > 300
        pg.tap("#f_delq1")
        pg.wait_for_selector("#resList .resItem", timeout=10000)
        pg.locator("#resList .resItem").first.tap()
        pg.wait_for_timeout(350)
        assert left() <= 0                                     # choosing a result closes the drawer
        r = pg.evaluate("(() => { const b = document.getElementById('detail').getBoundingClientRect(); return [b.left, b.bottom, b.width, b.height]; })()")
        assert r[0] == 0 and r[1] == 844 and r[2] == 390 and r[3] < 844 * 0.6   # bottom sheet
        assert errors == []
        browser.close()


def test_identify_null_strings_are_ignored(page):
    """Wake's identify endpoint sends missing values as the text "Null"; they must not reach the page."""
    page.wait_for_selector(".leaflet-container")
    r10, cx, code = page.evaluate('''[
      zoningMeaning("Raleigh", "R-10", {ZONE_TYPE:"R-10", ZONE_TYPE_DECODE:"Residential-10", HEIGHT:"Null", FRONTAGE_DECODE:"Null", CONDITIONAL:"Null"}),
      zoningMeaning("Raleigh", "CX-5-PL-CU", {ZONE_TYPE:"CX-", ZONE_TYPE_DECODE:"Commercial Mixed Use", HEIGHT:"5", FRONTAGE_DECODE:"Parking Limited", CONDITIONAL:"-CU"}),
      pickZoneCode({ZONING:"Null", CLASS:"R-3"})]''')
    assert "Null" not in r10 and "conditional" not in r10
    assert "max 5 stories" in cx and "Parking Limited frontage" in cx and "conditional use" in cx
    assert code == "R-3"
