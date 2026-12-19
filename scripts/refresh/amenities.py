"""Point datasets for the radius scan: schools, charters, colleges, restaurants, grocery, hospitals.

Where the seed data carries hand-curated values (school types, hospital display names, cleaned
grocery names), records matched to the seed by a stable key keep those values; only new records
get derived ones. Every record is {n, a, x, y, ...} as the page expects.
"""
from __future__ import annotations

import logging
import math
import re

from . import net

log = logging.getLogger("refresh")

WCPSS = ("https://services2.arcgis.com/oqISN6Dt6ax5xklN/arcgis/rest/services/"
         "wcpss_location_details_opendata_public/FeatureServer/0")
CHARTERS = "https://services1.arcgis.com/a7CWfuGP5ZnLYE7I/arcgis/rest/services/WakeCountyCharterSchools/FeatureServer/0"
COLLEGES = "https://services1.arcgis.com/a7CWfuGP5ZnLYE7I/arcgis/rest/services/WakeCountyColleges/FeatureServer/0"
RESTAURANTS = "https://maps.wake.gov/arcgis/rest/services/Inspections/RestaurantInspectionsOpenData/MapServer/0"
CMS = "https://data.cms.gov/provider-data/api/1/datastore/query/xubh-q36u/0"
CENSUS_GEOCODER = "https://geocoding.geo.census.gov/geocoder/locations/onelineaddress"
GROCERY_OSM_QUERY = ('[out:json][timeout:120];area["name"="Wake County"]["admin_level"="6"]->.a;'
                     'nwr["shop"~"^(supermarket|grocery)$"](area.a);out center tags;')
MEAT_MARKET = "30 - "      # food-service permit type the original used as its grocery list


def r6(v) -> float:
    return round(float(v), 6)


def haversine_mi(lat1, lon1, lat2, lon2) -> float:
    d = math.pi / 180
    a = (math.sin((lat2 - lat1) * d / 2) ** 2 +
         math.cos(lat1 * d) * math.cos(lat2 * d) * math.sin((lon2 - lon1) * d / 2) ** 2)
    return 2 * 3958.761 * math.asin(math.sqrt(a))


def nice_case(s: str) -> str:
    """'BJ'S MEAT MKT' -> "Bj's Meat Mkt" (str.title would give "Bj'S")."""
    return re.sub(r"[A-Za-z]+('[A-Za-z]+)?", lambda m: m.group(0).capitalize(), str(s).lower())


def _xy(ft) -> tuple[float, float] | None:
    g = ft.get("geometry") or {}
    a = ft.get("attributes") or {}
    x, y = g.get("x", a.get("X")), g.get("y", a.get("Y"))
    if x in (None, "") or y in (None, "") or not (-80 < float(x) < -77 and 35 < float(y) < 37):
        return None
    return r6(x), r6(y)


# ---------------------------------------------------------------- schools (WCPSS)
def school_type(a: dict) -> str:
    grade = (a.get("GRADELEVEL") or "").strip()
    cal = (a.get("CALENDAR") or "").strip()
    if "Early College" in cal:
        return "Early College"
    if grade == "Administrative":
        return "Central Support Services"
    if grade == "PreK":
        return "Early Childhood"
    if grade == "Resource Education Center":
        return grade
    extra = " ".join(w for w in ["Year-Round" if "Year Round" in cal else "",
                                 "Magnet" if (a.get("MAGNET") or "").strip() == "Magnet" else ""] if w)
    return grade + (f" - {extra}" if extra else "")


def parse_schools(features: list[dict], seed: list[dict]) -> list[dict]:
    known = {s["n"]: s for s in seed}
    out = []
    for ft in features:
        a = ft["attributes"]
        if (a.get("DESC_") or "").strip().upper() != "CURRENT":
            continue                                   # future sites have no school yet
        xy = (r6(a["X"]), r6(a["Y"])) if a.get("X") else _xy(ft)
        if not xy or not a.get("NAME"):
            continue
        prev = known.get(a["NAME"].strip())
        out.append({"n": a["NAME"].strip(),
                    "g": prev["g"] if prev else (a.get("GRADELEVEL") or "").strip(),
                    "t": prev["t"] if prev else school_type(a),
                    "a": (a.get("ADDR_FULL") or "").strip(), "x": xy[0], "y": xy[1]})
    return out


# ---------------------------------------------------------------- charters
def grade_range(levels: str) -> str:
    """'KG:01:...:08' -> 'K-8'; 'PK:KG:...:08' -> 'PreK-8'."""
    def label(t):
        t = t.strip().upper()
        if t in ("PK", "P3", "P4"):
            return "PreK"
        if t == "KG":
            return "K"
        return str(int(t)) if t.isdigit() else t
    toks = [label(t) for t in str(levels or "").split(":") if t.strip()]
    if not toks:
        return ""
    return toks[0] if len(toks) == 1 or toks[0] == toks[-1] else f"{toks[0]}-{toks[-1]}"


def parse_charters(features: list[dict]) -> list[dict]:
    out = []
    for ft in features:
        a = ft["attributes"]
        if (a.get("VIRTUAL_STATUS") or "").upper() == "FULLVIRTUAL":
            continue                                   # no campus to map
        xy = _xy(ft)
        if not xy:
            continue
        addr = f"{a.get('Address', '').strip()}, {a.get('City', '').strip()}, {a.get('State', 'NC')} {a.get('Zip', '')}".strip()
        out.append({"n": a["School_Name"].strip(), "g": grade_range(a.get("Grade_Level_Current")),
                    "a": addr, "x": xy[0], "y": xy[1]})
    return out


# ---------------------------------------------------------------- colleges
def parse_colleges(features: list[dict], seed: list[dict]) -> list[dict]:
    known = {s["n"]: s for s in seed}
    out = []
    for ft in features:
        a = ft["attributes"]
        name = (a.get("COLLEGENAME") or "").strip()
        if name in known:
            out.append(dict(known[name]))              # seed addresses/points were hand-checked
            continue
        xy = _xy(ft)
        if name and xy:
            out.append({"n": name, "a": f"{a.get('ADDRESS', '').strip()}, {a.get('CITY', '').strip()}, NC",
                        "x": xy[0], "y": xy[1]})
    return out


# ---------------------------------------------------------------- restaurants
def parse_restaurants(features: list[dict]) -> list[dict]:
    out = []
    for ft in features:
        a = ft["attributes"]
        xy = (r6(a["X"]), r6(a["Y"])) if a.get("X") and a.get("Y") else _xy(ft)
        if not xy or not a.get("NAME"):
            continue
        out.append({"n": str(a["NAME"]).strip().title(), "t": (a.get("FACILITYTYPE") or "").strip(),
                    "a": f"{str(a.get('ADDRESS1') or '').strip().title()}, {str(a.get('CITY') or '').strip().title()}",
                    "x": xy[0], "y": xy[1]})
    return out


# ---------------------------------------------------------------- grocery
SUFFIX = re.compile(r"\s+(meat\s+market|meat\s+mkt|meat\s+dept|meat\s+department|meat|market|mkt)$", re.I)


def grocery_name(raw: str) -> str:
    n = re.sub(r"\s+", " ", nice_case(raw)).strip()
    while SUFFIX.search(n) and len(SUFFIX.sub("", n)) >= 3:
        n = SUFFIX.sub("", n)
    return n


GENERIC = {"HOSPITAL", "HOSPITALS", "MEDICAL", "CENTER", "CENTRE", "HEALTH", "HEALTHCARE", "CAMPUS",
           "CLINIC", "THE", "OF", "AND", "AT", "MARKET", "MARKETS", "STORE", "SUPERMARKET", "FOOD",
           "FOODS", "GROCERY", "SHOP", "MALL", "INC", "LLC", "CO", "COMPANY", "SERVICES"}


def _words(n):
    return {w for w in re.split(r"[^A-Z0-9]+", n.upper()) if len(w) >= 3 and w not in GENERIC}


def same_place(a: dict, b: dict) -> bool:
    """Same rule the page uses to avoid listing a store twice: within 0.12 mi and sharing a distinctive word."""
    if haversine_mi(a["y"], a["x"], b["y"], b["x"]) >= 0.12:
        return False
    if _words(a["n"]) & _words(b["n"]):
        return True
    fa, fb = re.sub(r"[^A-Z0-9]", "", a["n"].upper()), re.sub(r"[^A-Z0-9]", "", b["n"].upper())
    return bool(fa and fb and (fa in fb or fb in fa))


def parse_grocery(restaurant_features: list[dict], osm: dict | None, seed: list[dict]) -> list[dict]:
    """County meat-market/grocery permits (as the original), plus OpenStreetMap supermarkets not already listed.
    osm=None (Overpass unavailable) keeps the OpenStreetMap stores from the previous data."""
    seed_at = {(round(s["x"], 5), round(s["y"], 5)): s for s in seed}
    county = []
    for ft in restaurant_features:
        a = ft["attributes"]
        if not str(a.get("FACILITYTYPE") or "").startswith(MEAT_MARKET):
            continue
        xy = (r6(a["X"]), r6(a["Y"])) if a.get("X") and a.get("Y") else _xy(ft)
        if not xy:
            continue
        prev = seed_at.get((round(xy[0], 5), round(xy[1], 5)))
        county.append({"n": prev["n"] if prev else grocery_name(a["NAME"]),
                       "a": f"{str(a.get('ADDRESS1') or '').strip().title()}, {str(a.get('CITY') or '').strip().title()}",
                       "x": xy[0], "y": xy[1]})
    county.sort(key=lambda g: (g["n"].lower(), g["a"]))
    out = list(county)
    if osm is None:
        return out + [dict(g) for g in seed if g.get("s") == "OpenStreetMap"
                      and not any(same_place(g, c) for c in county)]
    for el in osm.get("elements", []):
        t = el.get("tags", {})
        lat, lon = el.get("lat", (el.get("center") or {}).get("lat")), el.get("lon", (el.get("center") or {}).get("lon"))
        if not t.get("name") or lat is None:
            continue
        street = " ".join(x for x in (t.get("addr:housenumber"), t.get("addr:street")) if x)
        addr = ", ".join(x for x in (street, t.get("addr:city")) if x)
        rec = {"n": t["name"], "a": addr, "x": r6(lon), "y": r6(lat), "s": "OpenStreetMap"}
        if not any(same_place(rec, c) for c in out):
            out.append(rec)
    return county + sorted(out[len(county):], key=lambda g: (g["n"].lower(), g["a"]))


# ---------------------------------------------------------------- hospitals (CMS)
def _digits(s):
    return re.sub(r"\D", "", s or "")


def hospital_type(t: str) -> str:
    t = (t or "").strip()
    return {"Acute Care Hospitals": "Acute Care Hospital", "Psychiatric": "Psychiatric Hospital",
            "Critical Access Hospitals": "Critical Access Hospital",
            "Childrens": "Children's Hospital"}.get(t, t)


def ownership(o: str) -> str:
    o = (o or "").strip()
    return "Voluntary non-profit" if o.startswith("Voluntary non-profit") else o


def parse_hospitals(rows: list[dict], seed: list[dict], geocode=None) -> tuple[list[dict], list[str]]:
    by_phone = {_digits(h.get("ph")): h for h in seed if _digits(h.get("ph"))}
    out, warnings = [], []
    for r in rows:
        rating = (r.get("hospital_overall_rating") or "").strip()
        rec = {"t": hospital_type(r.get("hospital_type")), "o": ownership(r.get("hospital_ownership")),
               "er": (r.get("emergency_services") or "").strip().lower() == "yes",
               "r": rating if rating.isdigit() else None, "ph": (r.get("telephone_number") or "").strip()}
        prev = by_phone.get(_digits(rec["ph"]))
        if prev:      # curated display name, address and point
            out.append({"n": prev["n"], "a": prev["a"], **rec, "x": prev["x"], "y": prev["y"], "g": prev.get("g")})
            continue
        name = nice_case(r.get("facility_name", "")).strip()
        addr = f"{nice_case(r.get('address', '')).strip()}, {nice_case(r.get('citytown', '')).strip()}"
        pt = geocode(f"{r.get('address')}, {r.get('citytown')}, NC {r.get('zip_code', '')}") if geocode else None
        if not pt:
            warnings.append(f"hospital {name}: could not geocode {addr}; left out")
            continue
        out.append({"n": name, "a": addr, **rec, "x": r6(pt[0]), "y": r6(pt[1]), "g": "census"})
    return out, warnings


def census_geocode(address: str):
    import urllib.parse
    q = urllib.parse.urlencode({"address": address, "benchmark": "Public_AR_Current", "format": "json"})
    j = net.fetch_json(f"{CENSUS_GEOCODER}?{q}", timeout=60)
    m = (j.get("result") or {}).get("addressMatches") or []
    return (m[0]["coordinates"]["x"], m[0]["coordinates"]["y"]) if m else None


# ---------------------------------------------------------------- validation
def overlap_problems(name: str, new: list[dict], prev: list[dict], min_count: int, min_overlap: float,
                     key=lambda r: r["n"].upper()) -> list[str]:
    problems = []
    if len(new) < min_count:
        problems.append(f"{name}: only {len(new)} records (expected at least {min_count})")
    pk = {key(r) for r in prev}
    if pk:
        ov = len(pk & {key(r) for r in new}) / len(pk)
        if ov < min_overlap:
            problems.append(f"{name}: only {ov:.0%} of previous records still present (need {min_overlap:.0%})")
    return problems


# ---------------------------------------------------------------- fetchers
def fetch_restaurant_features():
    return net.arcgis_query(RESTAURANTS, out_fields="NAME,ADDRESS1,CITY,FACILITYTYPE,X,Y", page=2000)


def fetch_schools():
    return net.arcgis_query(WCPSS)


def fetch_charters():
    return net.arcgis_query(CHARTERS)


def fetch_colleges():
    return net.arcgis_query(COLLEGES)


def fetch_cms_rows() -> list[dict]:
    import urllib.parse
    q = urllib.parse.urlencode({
        "conditions[0][property]": "state", "conditions[0][value]": "NC", "conditions[0][operator]": "=",
        "conditions[1][property]": "countyparish", "conditions[1][value]": "WAKE", "conditions[1][operator]": "=",
        "limit": "500"})
    return net.fetch_json(f"{CMS}?{q}", user_agent=None).get("results", [])


def fetch_osm_grocery() -> dict:
    return net.overpass(GROCERY_OSM_QUERY)
