"""Wake County delinquent real estate file (Real_Estate_Delq853_MMDDYYYY.xlsx).

One row per account per tax year. Mapping (validated against the seed signals.json):
  REID        -> parcel key, zero-padded to 7 digits
  TOTAL_DUE   -> summed per REID into `d` (principal + interest + costs)
  TAX_YEAR    -> distinct values, sorted, into `y`
YEAR_FOR is not used: it differs from TAX_YEAR only on back-billed (discovery / late-list) bills, where one
bill issued in TAX_YEAR covers earlier years. Counting billing years keeps such a bill from looking like
several years of delinquency (12/17/2026 file: 25 of 10,578 rows differ; 1 parcel's 2+ year status).
Field definitions: county "Real Estate Tax Bill File Layout" (fields 3 and 4).
All account types (REI, REB, REE, REL) are kept, as the original did.
"""
from __future__ import annotations

import datetime as dt
import io
import logging
from collections import defaultdict

from . import net

log = logging.getLogger("refresh")

URL = "https://services.wake.gov/collection_extracts/Real_Estate_Delq853_{date}.xlsx"
REQUIRED = ("REID", "TAX_YEAR", "TOTAL_DUE")
LOOKBACK_DAYS = 14


class ParseError(Exception):
    pass


def parse_rows(rows) -> dict[str, dict]:
    """rows: iterable of tuples, the first being the header. Returns {reid: {"d": float, "y": [..]}}."""
    it = iter(rows)
    try:
        header = [str(h).strip() if h is not None else "" for h in next(it)]
    except StopIteration:
        raise ParseError("file is empty")
    idx = {h.upper(): i for i, h in enumerate(header)}
    missing = [c for c in REQUIRED if c not in idx]
    if missing:
        raise ParseError(f"missing columns {missing}; header was {header[:20]}...")
    i_reid, i_year, i_due = (idx[c] for c in REQUIRED)
    due: dict[str, float] = defaultdict(float)
    years: dict[str, set] = defaultdict(set)
    for r in it:
        if r is None or len(r) <= max(i_reid, i_year, i_due):
            continue
        reid_raw = r[i_reid]
        if reid_raw in (None, ""):
            continue
        reid = str(reid_raw).strip()
        if reid.endswith(".0"):          # a REID read as a number
            reid = reid[:-2]
        if not reid.isdigit():
            continue
        reid = reid.zfill(7)
        try:
            due[reid] += float(r[i_due] or 0)
        except (TypeError, ValueError):
            raise ParseError(f"TOTAL_DUE is not a number for REID {reid}: {r[i_due]!r}")
        y = r[i_year]
        if y not in (None, ""):
            y = str(y).strip()
            if y.endswith(".0"):
                y = y[:-2]
            years[reid].add(y)
    out = {}
    for reid, amount in due.items():
        amount = round(amount, 2)
        if amount <= 0:
            continue                      # paid down to zero: no longer delinquent
        out[reid] = {"d": amount, "y": sorted(years[reid])}
    return out


def parse_xlsx(data: bytes) -> dict[str, dict]:
    import openpyxl
    wb = openpyxl.load_workbook(io.BytesIO(data), read_only=True, data_only=True)
    try:
        return parse_rows(wb.worksheets[0].iter_rows(values_only=True))
    finally:
        wb.close()


def validate(new: dict, previous: dict) -> list[str]:
    """Problems that make the new data untrustworthy. Empty list = OK."""
    problems = []
    if len(new) < 500:
        problems.append(f"only {len(new)} delinquent parcels (expected thousands)")
    prev = {k for k, v in previous.items() if v.get("d", 0) > 0}
    if prev:
        overlap = len(prev & set(new)) / len(prev)
        if overlap < 0.5:
            problems.append(f"only {overlap:.0%} of previously delinquent parcels are in the new file")
        # amounts for parcels owing the same years should barely move (interest only)
        same = [k for k in prev & set(new) if previous[k].get("y") == new[k]["y"]]
        if len(same) >= 50:
            close = sum(1 for k in same if 0.8 <= new[k]["d"] / previous[k]["d"] <= 1.25)
            if close / len(same) < 0.7:
                problems.append(f"only {close}/{len(same)} same-year amounts within -20%/+25% of before")
    return problems


def fetch(today: dt.date | None = None) -> tuple[dict, str]:
    """Download the newest file, stepping back a day at a time. Returns (signals, as_of ISO date)."""
    today = today or dt.date.today()
    for back in range(LOOKBACK_DAYS + 1):
        day = today - dt.timedelta(days=back)
        url = URL.format(date=day.strftime("%m%d%Y"))
        data = net.fetch(url, ok_404=True, timeout=180)
        if data is None or not data.startswith(b"PK"):   # 404, or an HTML error page
            continue
        log.info("delinquency: using %s", url)
        return parse_xlsx(data), day.isoformat()
    raise net.FetchError(f"no delinquent file found in the last {LOOKBACK_DAYS} days")
