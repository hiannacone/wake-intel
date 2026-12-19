"""Wake County tax foreclosure list (HTML page, one accordion section per town).

Each listing is a paragraph:
  Tax ID#: 0047895 Amount due: $17,538.84*
  Property Address: 610 Cumberland St., Raleigh
  Date of First Action: August 26, 2024
  Date Judgment Filed with Courts: March 24, 2025
  Date of Sale: To Be Announced
"Tax ID#" is the parcel REID. It is checked against the parcel service's SITE_ADDRESS, and
when it is missing or does not match, the REID is looked up by address instead.
"""
from __future__ import annotations

import datetime as dt
import html as htmllib
import logging
import re

from . import net

log = logging.getLogger("refresh")

URL = "https://www.wake.gov/departments-government/tax-administration/real-estate/foreclosures"
PARCELS = "https://maps.wake.gov/arcgis/rest/services/Property/Parcels/MapServer/0"
HISTORY_STATUSES = re.compile(r"redeem|sold", re.I)


class ParseError(Exception):
    pass


def _text(fragment: str) -> str:
    t = re.sub(r"<br\s*/?>", "\n", fragment, flags=re.I)
    t = re.sub(r"<[^>]+>", " ", t)
    t = htmllib.unescape(t).replace("\xa0", " ")
    return "\n".join(re.sub(r"[ \t]+", " ", line).strip() for line in t.splitlines())


def short_date(s: str) -> str:
    """'August 26, 2024' -> 'Aug 26, 2024' (the seed's format). Anything else is returned as is."""
    s = s.strip()
    for fmt in ("%B %d, %Y", "%b %d, %Y", "%m/%d/%Y"):
        try:
            d = dt.datetime.strptime(s, fmt)
            return d.strftime("%b ") + str(d.day) + d.strftime(", %Y")
        except ValueError:
            pass
    return s


def sale_type(status: str) -> str:
    s = status.lower()
    if "redeem" in s:
        return "Tax foreclosure (redeemed)"
    if "sold" in s:
        return "Tax foreclosure (sold)"
    if re.search(r"\d{4}", s):
        return "Tax foreclosure (sale scheduled)"
    return "Tax foreclosure (pre-sale)"


def _field(text: str, label: str) -> str:
    m = re.search(label + r"\s*:?\s*(.+)", text, re.I)
    return m.group(1).strip() if m else ""


def parse_page(page: str) -> tuple[list[dict], str | None, int]:
    """Returns (listings, last-updated ISO date or None, number of town sections seen)."""
    m = re.search(r"Property list last updated on\s+([A-Za-z]+\s+\d{1,2},\s+\d{4})", page)
    updated = None
    if m:
        updated = dt.datetime.strptime(m.group(1), "%B %d, %Y").date().isoformat()
    items = re.split(r'<div class="accordion-item', page)[1:]
    listings = []
    for item in items:
        tm = re.search(r"<h3[^>]*>(.*?)</h3>", item, re.S)
        town = _text(tm.group(1)).strip() if tm else ""
        for para in re.findall(r"<p[^>]*>(.*?)</p>", item, re.S):
            if "Tax ID" not in para and "Property Address" not in para:
                continue
            t = _text(para)
            reid = re.search(r"Tax ID#?\s*:?\s*(\d{5,})", t)
            due = re.search(r"Amount due\s*:?\s*\$?\s*([\d,]+(?:\.\d{1,2})?)", t, re.I)
            addr_full = _field(t, r"Property Address")
            addr, _, city = addr_full.rpartition(",")
            if not addr:
                addr, city = addr_full, town
            status = _field(t, r"Date of Sale") or "To Be Announced"
            listings.append({
                "reid": reid.group(1).zfill(7) if reid else None,
                "town": town,
                "f": {
                    "addr": addr.strip(),
                    "city": city.strip() or town,
                    "due": float(due.group(1).replace(",", "")) if due else None,
                    "firstAction": short_date(_field(t, r"Date of First Action")),
                    "judgment": short_date(_field(t, r"Date Judgment Filed with Courts")),
                    "saleStatus": status,
                    "type": sale_type(status),
                },
            })
    return listings, updated, len(items)


def validate(listings, updated, sections) -> list[str]:
    problems = []
    if sections < 10:
        problems.append(f"found {sections} town sections (expected about 20); the page layout may have changed")
    if not updated:
        problems.append("no 'Property list last updated' date on the page")
    for l in listings:
        if not l["reid"] and not l["f"]["addr"]:
            problems.append(f"a listing in {l['town']} has neither a Tax ID nor an address")
    return problems


def _addr_key(addr: str) -> tuple[str, str]:
    """('610', 'CUMBERLAND') from '610 Cumberland St.'"""
    toks = re.sub(r"[^A-Z0-9 ]", " ", addr.upper()).split()
    return (toks[0] if toks else "", toks[1] if len(toks) > 1 else "")


def resolve_reids(listings: list[dict], query=net.arcgis_query) -> list[str]:
    """Confirm each Tax ID against the parcel's SITE_ADDRESS; look up by address otherwise.
    Fills listing["reid"] in place. Returns warnings."""
    warnings = []
    ids = [l["reid"] for l in listings if l["reid"]]
    site = {}
    if ids:
        where = "REID IN (" + ",".join(f"'{r}'" for r in ids) + ")"
        for ft in query(PARCELS, where=where, out_fields="REID,SITE_ADDRESS", geometry=False):
            a = ft["attributes"]
            site[str(a["REID"]).zfill(7)] = a.get("SITE_ADDRESS") or ""
    for l in listings:
        want = _addr_key(l["f"]["addr"])
        if l["reid"] and l["reid"] in site and _addr_key(site[l["reid"]]) == want:
            continue
        if not want[0]:
            if l["reid"] not in site:
                warnings.append(f"foreclosure Tax ID {l['reid']} not found in the parcel layer")
            continue
        num, street = want
        hits = query(PARCELS, where=f"SITE_ADDRESS LIKE '{num} {street}%'",
                     out_fields="REID,SITE_ADDRESS,CITY_DECODE", geometry=False)
        if len(hits) == 1:
            new = str(hits[0]["attributes"]["REID"]).zfill(7)
            if l["reid"] and new != l["reid"]:
                warnings.append(f"foreclosure Tax ID {l['reid']} ({l['f']['addr']}) matched REID {new} by address")
            l["reid"] = new
        elif l["reid"] in site:
            warnings.append(f"foreclosure {l['f']['addr']}: address differs from parcel {l['reid']} "
                            f"({site[l['reid']]}); kept the Tax ID")
        else:
            warnings.append(f"foreclosure {l['f']['addr']}: could not match to a parcel ({len(hits)} candidates)")
            l["reid"] = None
    return warnings


def merge_history(listings: list[dict], previous_fc: dict[str, dict]) -> dict[str, dict]:
    """Current listings, plus earlier entries whose status was Redeemed or Sold (kept for history)."""
    out = {l["reid"]: l["f"] for l in listings if l["reid"]}
    for reid, f in previous_fc.items():
        if reid not in out and HISTORY_STATUSES.search(f.get("saleStatus", "")):
            out[reid] = f
    return out


def fetch() -> tuple[list[dict], str | None, int]:
    return parse_page(net.fetch(URL).decode("utf-8", errors="replace"))
