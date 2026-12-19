"""Flag zoning district codes on the live county zoning service that zoning_key.json cannot explain.

zoning_key.json itself is never changed by the refresh: new meanings are added by hand.
The lookup below mirrors zoningMeaning() in src/js/10_planning.js.
"""
from __future__ import annotations

import re

from . import net

ZONING = "https://maps.wake.gov/arcgis/rest/services/Planning/Zoning/MapServer"
LAYERS = {5: "Wake County overlays", 14: "Apex", 15: "Angier", 16: "Cary", 17: "Wake County", 18: "Fuquay-Varina", 19: "Garner",
          20: "Holly Springs", 21: "Knightdale", 22: "Morrisville", 23: "Raleigh", 24: "Rolesville",
          25: "Wake Forest", 26: "Wendell", 27: "Zebulon", 28: "Airport zoning"}
CODE_FIELDS = ["ZONING", "FV_ZONING", "ZONECLASS", "CLASS", "DISTRICT", "OVERLAY", "OLAY_NAME", "NAME"]
# layers whose district code lives in a specific field; the page reads these the same way
CODE_FIELD = {23: "ZONE_TYPE", 25: "ZONECLASS"}   # Raleigh base type (e.g. "CX-"), Wake Forest base class
# layers that publish their own plain-English definition and need no key entry
SELF_DESCRIBING = {"OLAY_DECODE"}


def meaning(key: dict, juris: str, code: str, depth: int = 0) -> str | None:
    """Mirror of zoningLookup() in src/js/10_planning.js."""
    c = re.sub(r"\s+", " ", str(code).upper().strip())
    d = key.get("exact", {}).get(juris, {})
    if c in d:
        return d[c]
    if depth > 1:
        return None
    for rx, tpl, _label in key.get("patterns", {}).get(juris, []):
        m = re.search(rx, c)
        if not m:
            continue
        if "{base}" in tpl:
            base = m.group(1) and meaning(key, juris, m.group(1), depth + 1)
            if not base:
                continue
            return tpl.replace("{base}", base).replace("{code}", c)
        return tpl.replace("{code}", c)
    return None


def unmapped(key: dict, codes_by_juris: dict[str, list[str]]) -> dict[str, list[str]]:
    out = {}
    for juris, codes in codes_by_juris.items():
        miss = sorted({str(c).strip() for c in codes
                       if str(c).strip() not in ("", "0") and meaning(key, juris, c) is None})
        if miss:
            out[juris] = miss
    return out


def fetch_codes() -> tuple[dict[str, list[str]], list[str]]:
    """Distinct district codes per jurisdiction, skipping self-describing layers."""
    codes, skipped = {}, []
    for lid, juris in LAYERS.items():
        info = net.fetch_json(f"{ZONING}/{lid}?f=json")
        fields = {f["name"].upper(): f["name"] for f in info.get("fields") or []
                  if f.get("type") == "esriFieldTypeString"}
        if SELF_DESCRIBING & set(fields):
            skipped.append(juris)
            continue
        field = fields.get(CODE_FIELD.get(lid, "")) or next((fields[f] for f in CODE_FIELDS if f in fields), None)
        if not field:
            continue
        feats = net.arcgis_query(f"{ZONING}/{lid}", out_fields=field, geometry=False,
                                 extra={"returnDistinctValues": "true"})
        vals = [ft["attributes"].get(field) for ft in feats if ft["attributes"].get(field) is not None]
        codes[juris] = [str(v).strip().rstrip("-") for v in vals] if lid == 23 else vals
    return codes, skipped
