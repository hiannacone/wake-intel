"""Refresh parsers against small fixtures cut from real responses (owner names redacted)."""
import csv
import datetime as dt
import json
import re
import shutil

import pytest

from conftest import ROOT
from refresh import amenities, delinquency, flu, foreclosure, net, zoning_check

FIX = ROOT / "tests" / "fixtures"


def fixture_json(name):
    return json.loads((FIX / name).read_text(encoding="utf-8"))


# ---------------------------------------------------------------- delinquency
def delq_rows():
    return list(csv.reader((FIX / "delq_sample.csv").open(encoding="utf-8")))


def test_delinquency_aggregates_by_reid():
    out = delinquency.parse_rows(delq_rows())
    # REID 0000116 owes 2024 ($831.66) and 2025 ($772.79) in the fixture
    assert out["0000116"] == {"d": 1604.45, "y": ["2024", "2025"]}
    assert out["0000236"]["y"] == ["2023", "2024", "2025"]
    assert all(len(k) == 7 and k.isdigit() for k in out)


def test_delinquency_finds_columns_by_name_not_position():
    rows = delq_rows()
    order = list(reversed(range(len(rows[0]))))
    shuffled = [[r[i] for i in order] for r in rows]
    assert delinquency.parse_rows(shuffled) == delinquency.parse_rows(rows)


def test_delinquency_missing_column_is_an_error():
    rows = delq_rows()
    rows[0] = [c if c != "TOTAL_DUE" else "AMOUNT" for c in rows[0]]
    with pytest.raises(delinquency.ParseError):
        delinquency.parse_rows(rows)


def test_delinquency_numeric_reid_and_paid_parcels():
    rows = [("REID", "TAX_YEAR", "TOTAL_DUE"), (116.0, 2025.0, 10), (999, "2025", 0), (None, "2025", 5)]
    assert delinquency.parse_rows(rows) == {"0000116": {"d": 10.0, "y": ["2025"]}}


def test_delinquency_xlsx_roundtrip(tmp_path):
    import openpyxl
    wb = openpyxl.Workbook()
    for r in delq_rows():
        wb.active.append(r)
    path = tmp_path / "d.xlsx"
    wb.save(path)
    assert delinquency.parse_xlsx(path.read_bytes()) == delinquency.parse_rows(delq_rows())


def test_delinquency_validation():
    prev = {f"{i:07d}": {"d": 100.0, "y": ["2025"]} for i in range(1000)}
    good = {k: {"d": 102.0, "y": ["2025"]} for k in list(prev)[:900]}
    assert delinquency.validate(good, prev) == []
    assert delinquency.validate(dict(list(good.items())[:300]), prev)          # too few, too little overlap
    wild = {k: {"d": 900.0, "y": ["2025"]} for k in prev}
    assert any("amounts" in p for p in delinquency.validate(wild, prev))


def test_delinquency_steps_back_to_newest_file(monkeypatch):
    tried = []
    data = (FIX / "delq_sample.csv").read_bytes()

    def fake_fetch(url, **kw):
        tried.append(url)
        return b"PK fake" if url.endswith("12152026.xlsx") else None
    monkeypatch.setattr(net, "fetch", fake_fetch)
    monkeypatch.setattr(delinquency, "parse_xlsx", lambda b: {"0000001": {"d": 1.0, "y": ["2025"]}})
    out, as_of = delinquency.fetch(dt.date(2026, 12, 18))
    assert as_of == "2026-12-15" and len(tried) == 4 and data


# ---------------------------------------------------------------- foreclosure
def test_foreclosure_page_parses():
    listings, updated, sections = foreclosure.parse_page((FIX / "foreclosure_page.html").read_text(encoding="utf-8"))
    assert updated == "2026-11-18"
    assert sections >= 15
    assert [l["reid"] for l in listings] == ["0047895", "0100951", "0338065", "0120092"]
    assert listings[0]["f"] == {"addr": "610 Cumberland St.", "city": "Raleigh", "due": 17538.84,
                                "firstAction": "Aug 26, 2024", "judgment": "Mar 24, 2025",
                                "saleStatus": "To Be Announced", "type": "Tax foreclosure (pre-sale)"}
    assert foreclosure.validate(listings, updated, sections) == []


def test_foreclosure_empty_list_is_valid():
    page = "".join(f'<div class="accordion-item"><h3>Town {i}</h3><p>None at this time</p></div>' for i in range(20))
    page += "<p>Property list last updated on January 5, 2027</p>"
    listings, updated, sections = foreclosure.parse_page(page)
    assert listings == [] and updated == "2027-01-05"
    assert foreclosure.validate(listings, updated, sections) == []


def test_foreclosure_layout_change_is_caught():
    assert foreclosure.validate(*foreclosure.parse_page("<html>redesigned</html>"))


@pytest.mark.parametrize("status,kind", [("To Be Announced", "pre-sale"), ("Redeemed", "redeemed"),
                                         ("Sold 12/3/2026", "sold"), ("January 14, 2027", "sale scheduled")])
def test_foreclosure_sale_type(status, kind):
    assert foreclosure.sale_type(status) == f"Tax foreclosure ({kind})"


def test_foreclosure_reid_resolution():
    listings = [{"reid": "0000001", "town": "Raleigh", "f": {"addr": "610 Cumberland St."}},
                {"reid": "0000002", "town": "Raleigh", "f": {"addr": "5 Oak Ave."}},
                {"reid": None, "town": "Cary", "f": {"addr": "9 Elm St."}}]

    def query(url, where, **kw):
        if where.startswith("REID IN"):
            return [{"attributes": {"REID": "0000001", "SITE_ADDRESS": "610 CUMBERLAND ST"}},
                    {"attributes": {"REID": "0000002", "SITE_ADDRESS": "77 PINE RD"}}]
        if "5 OAK" in where:
            return [{"attributes": {"REID": "0000555", "SITE_ADDRESS": "5 OAK AVE"}}]
        if "9 ELM" in where:
            return [{"attributes": {"REID": "0000999", "SITE_ADDRESS": "9 ELM ST"}}]
        return []
    warnings = foreclosure.resolve_reids(listings, query=query)
    assert [l["reid"] for l in listings] == ["0000001", "0000555", "0000999"]
    assert len(warnings) == 1 and "0000002" in warnings[0]


def test_foreclosure_history_keeps_only_redeemed_and_sold():
    prev = {"1": {"saleStatus": "Redeemed"}, "2": {"saleStatus": "To Be Announced"}, "3": {"saleStatus": "Sold"}}
    now = [{"reid": "4", "f": {"saleStatus": "To Be Announced"}}]
    assert sorted(foreclosure.merge_history(now, prev)) == ["1", "3", "4"]


# ---------------------------------------------------------------- amenities
def test_schools_keep_curated_types_and_skip_future_sites():
    seed = [{"n": "WCPSS at Crossroads I", "g": "Administrative", "t": "Curated type", "a": "", "x": 0, "y": 0}]
    out = amenities.parse_schools(fixture_json("wcpss_features.json"), seed)
    names = [s["n"] for s in out]
    assert "WCPSS at Crossroads I" in names and out[names.index("WCPSS at Crossroads I")]["t"] == "Curated type"
    assert not any("Site" in n for n in names)            # the FUTURE record is a planned site
    assert all(set(s) == {"n", "g", "t", "a", "x", "y"} for s in out)


@pytest.mark.parametrize("attrs,want", [
    ({"GRADELEVEL": "Elementary", "CALENDAR": "Year Round", "MAGNET": " "}, "Elementary - Year-Round"),
    ({"GRADELEVEL": "Middle", "CALENDAR": "Traditional", "MAGNET": "Magnet"}, "Middle - Magnet"),
    ({"GRADELEVEL": "Elementary", "CALENDAR": "Year Round, Track 4 Only", "MAGNET": "Magnet"}, "Elementary - Year-Round Magnet"),
    ({"GRADELEVEL": "High", "CALENDAR": "Early College", "MAGNET": "Application"}, "Early College"),
    ({"GRADELEVEL": "High", "CALENDAR": "Traditional", "MAGNET": " "}, "High"),
])
def test_school_type(attrs, want):
    assert amenities.school_type(attrs) == want


@pytest.mark.parametrize("levels,want", [("KG:01:02:03:04:05:06:07:08", "K-8"), ("PK:KG:01:02", "PreK-2"),
                                         ("03:04:05:06:07:08", "3-8"), ("09", "9"), ("", "")])
def test_grade_range(levels, want):
    assert amenities.grade_range(levels) == want


def test_charters_skip_virtual_schools():
    feats = fixture_json("charter_features.json")
    out = amenities.parse_charters(feats)
    physical = [f for f in feats if f["attributes"]["VIRTUAL_STATUS"] != "FULLVIRTUAL"]
    assert len(physical) < len(feats) and len(out) == len(physical)
    assert all(re.match(r"^(PreK|K|\d+)(-\d+)?$", c["g"]) for c in out)


def test_restaurants_format_matches_seed():
    out = amenities.parse_restaurants(fixture_json("restaurant_features.json"))
    seed = {(r["n"], r["a"]) for r in json.loads((ROOT / "data" / "amen.json").read_text())["restaurants"]}
    assert all(set(r) == {"n", "t", "a", "x", "y"} for r in out)
    assert sum((r["n"], r["a"]) in seed for r in out) >= len(out) // 2   # same casing and address style


def test_grocery_combines_county_permits_and_osm():
    feats = fixture_json("restaurant_features.json")
    county = [f for f in feats if f["attributes"]["FACILITYTYPE"].startswith("30 -")]
    first = county[0]["attributes"]
    seed = [{"n": "Curated Name", "a": "", "x": round(first["X"], 6), "y": round(first["Y"], 6)}]
    out = amenities.parse_grocery(feats, fixture_json("overpass_grocery.json"), seed)
    permits = [g for g in out if not g.get("s")]
    osm = [g for g in out if g.get("s") == "OpenStreetMap"]
    assert len(permits) == len(county) and "Curated Name" in [g["n"] for g in permits]
    assert osm and all(g["n"] for g in osm)
    # Overpass down: county permits still refresh, last time's OSM stores are kept
    prev_osm = {"n": "Kept Store", "a": "", "x": -78.0001, "y": 35.5001, "s": "OpenStreetMap"}
    out2 = amenities.parse_grocery(feats, None, seed + [prev_osm])
    assert prev_osm in out2 and len(out2) == len(county) + 1


def test_grocery_dedupes_same_store():
    a = {"n": "Food Lion #1079", "x": -78.6, "y": 35.8}
    assert amenities.same_place(a, {"n": "Food Lion", "x": -78.6005, "y": 35.8003})
    assert not amenities.same_place(a, {"n": "Harris Teeter", "x": -78.6005, "y": 35.8003})
    assert not amenities.same_place(a, {"n": "Food Lion", "x": -78.7, "y": 35.8})


def test_grocery_name_cleanup():
    assert amenities.grocery_name("BJ'S MEMBERSHIP CLUB MEAT MKT") == "Bj's Membership Club"
    assert amenities.grocery_name("A   C SUPERMARKET MEAT MARKET") == "A C Supermarket"


def test_hospitals_keep_curated_records_and_geocode_new_ones():
    rows = fixture_json("cms_rows.json")
    seed = json.loads((ROOT / "data" / "hospitals.json").read_text())
    out, warnings = amenities.parse_hospitals(rows, seed, geocode=lambda a: None)
    assert out == seed and warnings == []
    new_row = dict(rows[0], telephone_number="(919) 000-0000", facility_name="NEW HOSPITAL")
    out, warnings = amenities.parse_hospitals([new_row], seed, geocode=lambda a: (-78.6, 35.8))
    assert out[0]["n"] == "New Hospital" and out[0]["g"] == "census"
    out, warnings = amenities.parse_hospitals([new_row], seed, geocode=lambda a: None)
    assert out == [] and "could not geocode" in warnings[0]


def test_overlap_problems():
    prev = [{"n": str(i)} for i in range(10)]
    assert amenities.overlap_problems("x", prev, prev, 5, 0.8) == []
    assert len(amenities.overlap_problems("x", prev[:3], prev, 5, 0.8)) == 2


# ---------------------------------------------------------------- zoning key check
def test_zoning_meaning_lookup():
    key = json.loads((ROOT / "data" / "zoning_key.json").read_text())
    m = lambda j, c: zoning_check.meaning(key, j, c)
    assert m("Apex", "HD MF").startswith("High Density Multi-Family")
    assert "conditional" in m("Apex", "HD MF-CZ") and m("Apex", "HD MF-CZ").startswith("High Density Multi-Family")
    assert m("Cary", "R12CU").startswith("Residential R-12") and m("Cary", "ICU").startswith("Industrial")
    assert m("Cary", "R/R").startswith("Resource/Recreation")          # was wrongly "residential / rural"
    assert m("Morrisville", "CC").startswith("Corridor Commercial")     # must not be read as conditional "C"
    assert m("Morrisville", "C-RT").startswith("Residential Transition")
    assert "Gateway Overlay" in m("Morrisville", "BAC-GO")
    assert m("Knightdale", "GR8 PUD").startswith("General Residential Medium Density")
    assert m("Holly Springs", "IVMX-CD").startswith("Innovation Village") and m("Holly Springs", "SR CD")
    assert m("Wake County", "CU-R-30").startswith("Residential-30")
    assert m("Wake County", "RA").startswith("Research Applications")   # not residential agricultural
    assert m("Airport zoning", "HD").startswith("Highway District")
    assert m("Garner", "TBD").startswith("Traditional Business District")
    assert "PUD-22-01" in m("Wendell", "PUD-22-01")
    assert m("Zebulon", "R2-MHO").startswith("Residential Suburban")
    assert m("Apex", "ZZ-CZ") is None                                   # conditional of an unknown base
    assert zoning_check.unmapped(key, {"Apex": ["LD", "ZZ-NEW-99", "0", ""]}) == {"Apex": ["ZZ-NEW-99"]}


def test_zoning_key_has_source_per_jurisdiction():
    key = json.loads((ROOT / "data" / "zoning_key.json").read_text())
    for juris in key["exact"]:
        src = key["sources"][juris]
        assert src["url"].startswith("https://") and src["title"] and src["as_of"]
    for juris, pats in key["patterns"].items():
        for rx, tpl, label in pats:
            re.compile(rx)
            assert label and ("{base}" in tpl or "{code}" in tpl or tpl)


# ---------------------------------------------------------------- future land use precompute
SQ = [[0, 0], [10, 0], [10, 10], [0, 10]]
HOLE = [[4, 4], [6, 4], [6, 6], [4, 6]]


def test_flu_centroid_uses_largest_ring():
    assert flu.centroid([SQ]) == pytest.approx((5, 5))
    small = [[20, 20], [21, 20], [21, 21], [20, 21]]
    assert flu.centroid([small, SQ]) == pytest.approx((5, 5))     # multi-part parcel: main part
    assert flu.centroid([]) is None


def test_flu_point_in_rings_excludes_holes():
    assert flu.point_in_rings(2, 2, [SQ, HOLE])
    assert not flu.point_in_rings(5, 5, [SQ, HOLE])
    assert not flu.point_in_rings(11, 5, [SQ])


def test_flu_assign_precedence_and_constrained_overlap():
    svc = [{"constrained": []}, {"constrained": ["Floodplain"]}]
    bbox = (0, 0, 10, 10)
    plans = [[("CMU", [[[0, 0], [5, 0], [5, 10], [0, 10]]], (0, 0, 5, 10))],        # higher plan, west half
             [("Residential", [SQ], bbox), ("Floodplain", [SQ], bbox)]]          # lower plan, overlapping areas
    out = flu.assign({"A": (2, 2), "B": (8, 8), "C": (50, 50)}, plans, svc)
    assert out["A"] == ("CMU", 0)                    # first plan wins where plans overlap
    assert out["B"] == ("Floodplain", 1)             # within a plan, the constrained designation wins
    assert "C" not in out                            # no plan covers it


def test_flu_pick_cat_and_validate():
    assert flu.pick_cat({"land_use": " CMU "}, "LAND_USE") == "CMU"
    assert flu.pick_cat({"LAND_USE": "Null"}, "LAND_USE") is None
    assert flu.validate({str(i): ("x", 0) for i in range(500)}, {}, 1000) == []
    assert flu.validate({str(i): ("x", 0) for i in range(100)}, {}, 1000)        # coverage collapsed
    prev = {str(i): ("x", 0) for i in range(600)}
    assert flu.validate({str(i): ("x", 0) for i in range(300)}, prev, 1000)       # fell by half


def test_flu_services_lists_match_live_designations():
    """Every upside / constrained / decode entry must be a value the plan service actually uses."""
    live = fixture_json("flu_designations.json")["values"]
    cfg = json.loads((ROOT / "data" / "flu_services.json").read_text())["services"]
    assert [s["name"] for s in cfg] == list(live)
    for s in cfg:
        vals = set(live[s["name"]])
        for key in ("upside", "constrained"):
            assert set(s[key]) <= vals, (s["name"], key, set(s[key]) - vals)
        assert not set(s["upside"]) & set(s["constrained"]), s["name"]
        assert set(s.get("decode", {})) <= vals, (s["name"], set(s.get("decode", {})) - vals)


def test_flu_services_match_page_precedence():
    """The page reads the same file, so the precompute and the page can never disagree on plans."""
    js = (ROOT / "src" / "js" / "05_flu.js").read_text()
    assert "FLU_CONFIG.services" in js
    import build
    assert build.DATASETS["flu_services"] == "FLU_CONFIG"


def test_flu_refresh_stores_designation_and_keeps_it_on_join(data_copy, monkeypatch):
    import refresh_data
    r = refresh_data.Refresh(data_copy, dt.date(2027, 1, 3))
    reids = sorted(r.signals)
    pts = {reid: (i, 0.0) for i, reid in enumerate(reids[:-5])}       # 5 REIDs without a parcel polygon
    monkeypatch.setattr(flu, "check_fields", lambda services: [])
    monkeypatch.setattr(flu, "fetch_centroids", lambda rs: pts)
    half = len(pts) // 2

    def polys(svc, points):
        if svc["name"].startswith("Raleigh"):
            return [("CMU", [[[-1, -1], [half, -1], [half, 1], [-1, 1]]], (-1, -1, half, 1))]
        return []
    monkeypatch.setattr(flu, "fetch_plan_polygons", polys)
    r.run("flu", r.do_flu)
    assert r.status["flu"].startswith("updated"), r.status
    first, last = reids[0], reids[-1]
    assert r.signals[first]["u"] == "CMU" and r.signals[first]["p"] == 0
    assert r.signals[reids[half + 3]]["u"] == "" and r.signals[reids[half + 3]]["p"] == -1
    assert "u" not in r.signals[last]                                  # no polygon: left for the page
    # a later delinquency/foreclosure join keeps the designation
    delq, fc = r._split_signals()
    r._join_signals(delq, fc)
    assert r.signals[first]["u"] == "CMU"


def test_flu_refresh_keeps_previous_when_parcels_missing(data_copy, monkeypatch):
    import refresh_data
    r = refresh_data.Refresh(data_copy, dt.date(2027, 1, 3))
    before = json.dumps(r.signals, sort_keys=True)
    monkeypatch.setattr(flu, "check_fields", lambda services: [])
    monkeypatch.setattr(flu, "fetch_centroids", lambda rs: {})
    r.run("flu", r.do_flu)
    assert r.status["flu"] == "kept previous data"
    assert json.dumps(r.signals, sort_keys=True) == before


# ---------------------------------------------------------------- orchestration
@pytest.fixture()
def data_copy(tmp_path):
    for p in (ROOT / "data").glob("*.json"):
        shutil.copy(p, tmp_path / p.name)
    return tmp_path


def test_failed_source_keeps_previous_data(data_copy, monkeypatch):
    import refresh_data

    def boom(*a, **k):
        raise net.FetchError("county server down")
    monkeypatch.setattr(delinquency, "fetch", boom)
    before = (data_copy / "signals.json").read_text()
    refreshed_before = json.loads((data_copy / "meta.json").read_text())["datasets"]["delinquency"]["refreshed"]
    r = refresh_data.Refresh(data_copy, dt.date(2027, 1, 3))
    r.run("delinquency", lambda: r.do_delinquency())
    r.write()
    meta = json.loads((data_copy / "meta.json").read_text())["datasets"]["delinquency"]
    assert (data_copy / "signals.json").read_text() == before
    assert "county server down" in meta["warning"] and meta["refreshed"] == refreshed_before
    assert r.status["delinquency"] == "kept previous data"


def test_successful_foreclosure_refresh_updates_signals(data_copy, monkeypatch):
    import refresh_data
    page = (FIX / "foreclosure_page.html").read_text(encoding="utf-8")
    monkeypatch.setattr(foreclosure, "fetch", lambda: foreclosure.parse_page(page))
    monkeypatch.setattr(foreclosure, "resolve_reids", lambda listings: [])
    r = refresh_data.Refresh(data_copy, dt.date(2027, 1, 3))
    r.run("foreclosure", r.do_foreclosure)
    r.write()
    sig = json.loads((data_copy / "signals.json").read_text())
    meta = json.loads((data_copy / "meta.json").read_text())["datasets"]["foreclosure"]
    assert sig["0100951"]["f"]["addr"] == "612 Cumberland St."
    assert sig["0049102"]["f"]["saleStatus"] == "Redeemed"           # history kept
    assert "f" not in sig.get("0047741", {})                          # no longer listed, not redeemed/sold
    assert meta["as_of"] == "2026-11-18" and meta["refreshed"] == "2027-01-03" and "warning" not in meta

