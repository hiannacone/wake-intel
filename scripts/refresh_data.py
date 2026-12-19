#!/usr/bin/env python3
"""Refresh data/*.json from public sources.

Each dataset is fetched, parsed and validated against the previous data. A dataset whose source
fails, or whose new data does not pass validation, keeps its previous data, gets a warning in
data/meta.json (shown in the page's Data Sources panel), and the run carries on. The script exits
0 unless it is misused, so the monthly deploy always happens.

Usage:
  python scripts/refresh_data.py                 # refresh everything
  python scripts/refresh_data.py --only delinquency foreclosure
  python scripts/refresh_data.py --delq-file path/to/Real_Estate_Delq853_12172026.xlsx
  python scripts/refresh_data.py --dry-run       # fetch and validate, write nothing
"""
from __future__ import annotations

import argparse
import datetime as dt
import json
import logging
import os
import re
import sys
from pathlib import Path

from refresh import amenities, delinquency, flu, foreclosure, net, zoning_check

ROOT = Path(__file__).resolve().parent.parent
log = logging.getLogger("refresh")

DATASETS = ["delinquency", "foreclosure", "flu", "schools", "restaurants", "grocery", "hospitals", "zoning_key"]


class Refresh:
    def __init__(self, data_dir: Path, today: dt.date):
        self.dir = data_dir
        self.today = today
        self.signals = self._load("signals")
        self.amen = self._load("amen")
        self.grocery = self._load("grocery")
        self.hospitals = self._load("hospitals")
        self.zoning_key = self._load("zoning_key")
        self.flu_services = self._load("flu_services")["services"]
        self.meta = self._load("meta")
        self.changed: set[str] = set()       # files to write
        self.warnings: list[str] = []
        self.status: dict[str, str] = {}
        self._restaurant_features = None

    def _load(self, stem):
        return json.loads((self.dir / f"{stem}.json").read_text(encoding="utf-8"))

    # ---------------------------------------------------------------- bookkeeping
    def ok(self, key: str, as_of: str | None, note: str = ""):
        m = self.meta["datasets"].setdefault(key, {"label": key, "source": ""})
        m["refreshed"] = self.today.isoformat()
        if as_of:
            m["as_of"] = as_of
        m.pop("warning", None)
        self.status[key] = "updated" + (f" ({note})" if note else "")
        self.changed.add("meta")

    def keep(self, key: str, why: str):
        """Source failed or did not validate: previous data stays, the page shows a warning."""
        m = self.meta["datasets"].setdefault(key, {"label": key, "source": ""})
        m["warning"] = f"{self.today.isoformat()}: {why}"[:400]
        self.status[key] = "kept previous data"
        self.warn(f"{key}: kept previous data: {why}")
        self.changed.add("meta")

    def warn(self, msg: str):
        self.warnings.append(msg)
        log.warning(msg)

    def run(self, key: str, fn):
        try:
            fn()
        except Exception as e:  # any failure in one source must not stop the others
            log.debug("traceback", exc_info=True)
            self.keep(key, f"{type(e).__name__}: {e}")

    def restaurant_features(self):
        if self._restaurant_features is None:
            self._restaurant_features = amenities.fetch_restaurant_features()
        return self._restaurant_features

    # ---------------------------------------------------------------- signals
    def _split_signals(self):
        delq = {k: {"d": v["d"], "y": v.get("y", [])} for k, v in self.signals.items() if v.get("d", 0) > 0}
        fc = {k: v["f"] for k, v in self.signals.items() if v.get("f")}
        return delq, fc

    def _join_signals(self, delq, fc):
        out = {}
        for reid in sorted(set(delq) | set(fc)):
            e = {}
            if reid in fc:
                e["f"] = fc[reid]
            if reid in delq:
                e.update(delq[reid])
            old = self.signals.get(reid) or {}
            if "u" in old:                      # keep the precomputed plan designation
                e["u"], e["p"] = old["u"], old["p"]
            out[reid] = e
        if out != self.signals:
            self.signals = out
            self.changed.add("signals")

    def do_delinquency(self, local_file: Path | None = None):
        prev, fc = self._split_signals()
        if local_file:
            new = delinquency.parse_xlsx(local_file.read_bytes())
            m = re.search(r"(\d{2})(\d{2})(\d{4})", local_file.name)
            as_of = f"{m.group(3)}-{m.group(1)}-{m.group(2)}" if m else None
        else:
            new, as_of = delinquency.fetch(self.today)
        problems = delinquency.validate(new, prev)
        if problems:
            return self.keep("delinquency", "; ".join(problems))
        self._join_signals(new, fc)
        self.ok("delinquency", as_of, f"{len(new):,} parcels")

    def do_foreclosure(self):
        delq, prev_fc = self._split_signals()
        listings, updated, sections = foreclosure.fetch()
        problems = foreclosure.validate(listings, updated, sections)
        if problems:
            return self.keep("foreclosure", "; ".join(problems))
        for w in foreclosure.resolve_reids(listings):
            self.warn(w)
        fc = foreclosure.merge_history(listings, prev_fc)
        self._join_signals(delq, fc)
        self.ok("foreclosure", updated, f"{len(listings)} listed, {len(fc) - len([l for l in listings if l['reid']])} kept as history")

    # ---------------------------------------------------------------- future land use per signal parcel
    def do_flu(self):
        problems = flu.check_fields(self.flu_services)
        if problems:
            return self.keep("flu", "; ".join(problems))
        reids = sorted(self.signals)
        points = flu.fetch_centroids(reids)
        # ~12% of delinquent REIDs (condo units, retired parcels) have no polygon in the parcel layer;
        # the map cannot draw those either. Far fewer matches than that means the parcel service failed.
        if len(points) < 0.75 * len(reids):
            return self.keep("flu", f"parcel geometry found for only {len(points)} of {len(reids)} signal parcels")
        plans = [flu.fetch_plan_polygons(svc, points) for svc in self.flu_services]
        new = flu.assign(points, plans, self.flu_services)
        prev = {r: (v["u"], v["p"]) for r, v in self.signals.items() if v.get("u")}
        problems = flu.validate(new, prev, len(reids))
        if problems:
            return self.keep("flu", "; ".join(problems))
        out = {}
        for reid, e in self.signals.items():
            e = {k: v for k, v in e.items() if k not in ("u", "p")}
            if reid in points:              # parcels with no geometry stay unscored: the page looks them up
                cat, idx = new.get(reid, ("", -1))
                e["u"], e["p"] = cat, idx
            out[reid] = e
        if out != self.signals:
            self.signals = out
            self.changed.add("signals")
        self.ok("flu", self.today.isoformat(), f"{len(new):,} of {len(points):,} mapped signal parcels in an adopted plan; "
                f"{len(reids) - len(points):,} REIDs have no parcel polygon")

    # ---------------------------------------------------------------- amenities
    def do_schools(self):
        schools = amenities.parse_schools(amenities.fetch_schools(), self.amen["schools"])
        charters = amenities.parse_charters(amenities.fetch_charters())
        colleges = amenities.parse_colleges(amenities.fetch_colleges(), self.amen["colleges"])
        problems = (amenities.overlap_problems("schools", schools, self.amen["schools"], 150, 0.8) +
                    amenities.overlap_problems("charters", charters, self.amen["charters"], 10, 0.6) +
                    amenities.overlap_problems("colleges", colleges, self.amen["colleges"], 10, 0.5))
        if problems:
            return self.keep("schools", "; ".join(problems))
        new = {**self.amen, "schools": schools, "charters": charters, "colleges": colleges}
        if new != self.amen:
            self.amen = new
            self.changed.add("amen")
        self.ok("schools", self.today.isoformat(), f"{len(schools)} schools, {len(charters)} charters, {len(colleges)} colleges")

    def do_restaurants(self):
        rest = amenities.parse_restaurants(self.restaurant_features())
        key = lambda r: (r["n"].upper(), r["a"].upper())
        problems = amenities.overlap_problems("restaurants", rest, self.amen["restaurants"], 2500, 0.6, key=key)
        if problems:
            return self.keep("restaurants", "; ".join(problems))
        if rest != self.amen["restaurants"]:
            self.amen = {**self.amen, "restaurants": rest}
            self.changed.add("amen")
        self.ok("restaurants", self.today.isoformat(), f"{len(rest):,} permits")

    def do_grocery(self):
        try:
            osm = amenities.fetch_osm_grocery()
        except net.FetchError as e:
            # county permits still refresh; OpenStreetMap stores from last time are kept
            self.warn(f"grocery: OpenStreetMap unavailable, kept its previous stores ({e})")
            osm = None
        new = amenities.parse_grocery(self.restaurant_features(), osm, self.grocery)
        prev_county = [g for g in self.grocery if g.get("s") != "OpenStreetMap"]
        new_county = [g for g in new if g.get("s") != "OpenStreetMap"]
        key = lambda r: (round(r["x"], 4), round(r["y"], 4))
        problems = amenities.overlap_problems("grocery (county permits)", new_county, prev_county, 50, 0.6, key=key)
        if osm is not None and sum(1 for g in new if g.get("s") == "OpenStreetMap") < 30:
            problems.append("fewer than 30 OpenStreetMap stores")
        if problems:
            return self.keep("grocery", "; ".join(problems))
        if new != self.grocery:
            self.grocery = new
            self.changed.add("grocery")
        self.ok("grocery", self.today.isoformat(), f"{len(new_county)} county permits + {len(new) - len(new_county)} OpenStreetMap")

    def do_hospitals(self):
        rows = amenities.fetch_cms_rows()
        new, warnings = amenities.parse_hospitals(rows, self.hospitals, geocode=amenities.census_geocode)
        for w in warnings:
            self.warn(w)
        problems = amenities.overlap_problems("hospitals", new, self.hospitals, 3, 0.5)
        if problems:
            return self.keep("hospitals", "; ".join(problems))
        if new != self.hospitals:
            self.hospitals = new
            self.changed.add("hospitals")
        self.ok("hospitals", self.today.isoformat(), f"{len(new)} hospitals")

    # ---------------------------------------------------------------- zoning key check
    def do_zoning_key(self, report_dir: Path):
        codes, skipped = zoning_check.fetch_codes()
        missing = zoning_check.unmapped(self.zoning_key, codes)
        n = sum(len(v) for v in missing.values())
        report_dir.mkdir(parents=True, exist_ok=True)
        (report_dir / "zoning_unmapped.json").write_text(json.dumps(
            {"checked": self.today.isoformat(), "self_describing_layers": skipped, "unmapped": missing},
            indent=1, ensure_ascii=False) + "\n", encoding="utf-8")
        m = self.meta["datasets"]["zoning_key"]
        m["checked"] = self.today.isoformat()
        m["unmapped"] = n
        self.changed.add("meta")
        if n:
            self.warn(f"zoning_key: {n} district codes on the live zoning service have no meaning yet "
                      f"(see reports/zoning_unmapped.json): " +
                      "; ".join(f"{j}: {', '.join(c[:8])}{'…' if len(c) > 8 else ''}" for j, c in missing.items()))
        self.status["zoning_key"] = f"checked, {n} unmapped codes"

    # ---------------------------------------------------------------- output
    def write(self):
        files = {"signals": self.signals, "amen": self.amen, "grocery": self.grocery,
                 "hospitals": self.hospitals, "meta": self.meta}
        for stem in sorted(self.changed):
            path = self.dir / f"{stem}.json"
            path.write_text(json.dumps(files[stem], indent=1, ensure_ascii=False) + "\n", encoding="utf-8")
            log.info("wrote %s", path.relative_to(ROOT) if path.is_relative_to(ROOT) else path)

    def summary(self) -> str:
        lines = ["| Dataset | Result |", "|---|---|"]
        lines += [f"| {k} | {v} |" for k, v in self.status.items()]
        if self.warnings:
            lines += ["", "**Warnings**", ""] + [f"- {w}" for w in self.warnings]
        return "\n".join(lines)


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--only", nargs="+", choices=DATASETS, help="refresh only these datasets")
    ap.add_argument("--delq-file", type=Path, help="parse this delinquent .xlsx instead of downloading")
    ap.add_argument("--data-dir", type=Path, default=ROOT / "data")
    ap.add_argument("--report-dir", type=Path, default=ROOT / "reports")
    ap.add_argument("--dry-run", action="store_true", help="fetch and validate, but write nothing")
    ap.add_argument("-v", "--verbose", action="store_true")
    args = ap.parse_args(argv)
    logging.basicConfig(level=logging.DEBUG if args.verbose else logging.INFO, format="%(levelname)s %(message)s")

    r = Refresh(args.data_dir, dt.date.today())
    todo = args.only or DATASETS
    steps = {
        "delinquency": lambda: r.do_delinquency(args.delq_file),
        "foreclosure": r.do_foreclosure,
        "flu": r.do_flu,
        "schools": r.do_schools,
        "restaurants": r.do_restaurants,
        "grocery": r.do_grocery,
        "hospitals": r.do_hospitals,
        "zoning_key": lambda: r.do_zoning_key(args.report_dir),
    }
    for key in DATASETS:
        if key in todo:
            log.info("== %s", key)
            r.run(key, steps[key])

    if not args.dry_run:
        r.write()
    text = r.summary()
    print("\n" + text)
    if os.environ.get("GITHUB_ACTIONS"):
        for w in r.warnings:
            print(f"::warning title=Data refresh::{w}")
        if os.environ.get("GITHUB_STEP_SUMMARY"):
            with open(os.environ["GITHUB_STEP_SUMMARY"], "a", encoding="utf-8") as fh:
                fh.write("## Data refresh\n\n" + text + "\n")
    return 0


if __name__ == "__main__":
    sys.exit(main())
