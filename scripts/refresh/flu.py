"""Future-land-use designation for every parcel in signals.json (used by the Acquisition Score).

The page scores parcels county-wide; looking up each one's plan designation in the browser would mean
thousands of requests. Instead, each signal parcel's centroid is tested here against the adopted plans
listed in data/flu_services.json (the same list, fields and precedence the page uses), and the result is
stored in signals.json as  u = raw designation ("" = no plan covers it)  and  p = plan index.
"""
from __future__ import annotations

import json

from . import net

PARCELS = "https://maps.wake.gov/arcgis/rest/services/Property/Parcels/MapServer/0"
REID_CHUNK = 300
POINT_CHUNK = 400
ID_CHUNK = 100


# ---------------------------------------------------------------- geometry
def ring_area_centroid(ring):
    """Signed area and centroid of one ring of [x, y] points (shoelace)."""
    a = cx = cy = 0.0
    for (x0, y0), (x1, y1) in zip(ring, ring[1:] + ring[:1]):
        cross = x0 * y1 - x1 * y0
        a += cross
        cx += (x0 + x1) * cross
        cy += (y0 + y1) * cross
    a /= 2
    if abs(a) < 1e-14:
        xs, ys = [p[0] for p in ring], [p[1] for p in ring]
        return 0.0, (sum(xs) / len(xs), sum(ys) / len(ys))
    return a, (cx / (6 * a), cy / (6 * a))


def centroid(rings):
    """Centroid of a parcel: the largest ring's area centroid (multi-part parcels use their main part)."""
    rings = [r for r in rings or [] if len(r) >= 3]
    if not rings:
        return None
    best = max((ring_area_centroid(r) for r in rings), key=lambda t: abs(t[0]))
    return best[1]


def point_in_rings(x, y, rings):
    """Even-odd rule over all rings, so holes are excluded (mirrors pointInRings in the page)."""
    inside = False
    for ring in rings:
        j = len(ring) - 1
        for i in range(len(ring)):
            xi, yi = ring[i][0], ring[i][1]
            xj, yj = ring[j][0], ring[j][1]
            if (yi > y) != (yj > y) and x < (xj - xi) * (y - yi) / (yj - yi) + xi:
                inside = not inside
            j = i
    return inside


def pick_cat(attrs: dict, field: str):
    """The plan's designation value, or None (mirrors pickCat in the page for a configured field)."""
    k = next((k for k in attrs if k.upper() == field.upper()), None)
    v = attrs.get(k) if k else None
    if isinstance(v, str) and v.strip() and v.strip().upper() not in ("NULL", "NONE", "N/A", "UNKNOWN", "0"):
        return v.strip()
    return None


def assign(points: dict, plans: list, services: list | None = None):
    """points: {reid: (x, y)}; plans: [[(cat, rings, bbox), ...] per service, in precedence order].
    Returns {reid: (cat, plan_index)} for covered parcels; the first plan containing the point wins.
    Where one plan's own areas overlap (e.g. floodplain drawn over residential), a constrained
    designation wins, so a floodplain is never hidden behind the area beneath it."""
    out = {}
    for reid, (x, y) in points.items():
        for idx, polys in enumerate(plans):
            hits = [cat for cat, rings, (x0, y0, x1, y1) in polys
                    if x0 <= x <= x1 and y0 <= y <= y1 and point_in_rings(x, y, rings)]
            if hits:
                bad = set((services[idx].get("constrained") or []) if services else [])
                out[reid] = (next((c for c in hits if c in bad), hits[0]), idx)
                break
    return out


def _bbox(rings):
    xs = [p[0] for r in rings for p in r]
    ys = [p[1] for r in rings for p in r]
    return min(xs), min(ys), max(xs), max(ys)


# ---------------------------------------------------------------- fetching
def fetch_centroids(reids: list[str]) -> dict:
    out = {}
    for i in range(0, len(reids), REID_CHUNK):
        chunk = ",".join(f"'{r}'" for r in reids[i:i + REID_CHUNK])
        for ft in net.arcgis_query(PARCELS, where=f"REID IN ({chunk})", out_fields="REID",
                                   extra={"maxAllowableOffset": "0.00001"}):
            reid = str(ft["attributes"].get("REID") or "").zfill(7)
            c = centroid((ft.get("geometry") or {}).get("rings"))
            if c and reid not in out:
                out[reid] = c
    return out


def fetch_plan_polygons(svc: dict, points: dict) -> list:
    """Plan areas of one service that contain at least one of the points.
    Object ids first, then features by id: some MapServers (Raleigh's) ignore resultOffset paging."""
    ids, pts = set(), list(points.values())
    for i in range(0, len(pts), POINT_CHUNK):
        geom = {"points": [[round(x, 7), round(y, 7)] for x, y in pts[i:i + POINT_CHUNK]],
                "spatialReference": {"wkid": 4326}}
        j = net.fetch_json(f"{svc['url']}/query", data={
            "f": "json", "where": "1=1", "returnIdsOnly": "true",
            "geometry": json.dumps(geom, separators=(",", ":")), "geometryType": "esriGeometryMultipoint",
            "inSR": "4326", "spatialRel": "esriSpatialRelIntersects"})
        if "error" in j:
            raise net.FetchError(f"{svc['name']}: {j['error'].get('message', j['error'])}")
        ids.update(j.get("objectIds") or [])
    polys, ids = [], sorted(ids)
    for i in range(0, len(ids), ID_CHUNK):
        j = net.fetch_json(f"{svc['url']}/query", data={
            "f": "json", "objectIds": ",".join(map(str, ids[i:i + ID_CHUNK])), "outFields": "*",
            "outSR": "4326", "returnGeometry": "true"})
        if "error" in j:
            raise net.FetchError(f"{svc['name']}: {j['error'].get('message', j['error'])}")
        for ft in j.get("features") or []:
            rings = (ft.get("geometry") or {}).get("rings")
            cat = pick_cat(ft.get("attributes") or {}, svc["field"])
            if rings and cat:
                polys.append((cat, rings, _bbox(rings)))
    return polys


def check_fields(services: list) -> list[str]:
    """Problems where a plan's configured designation field no longer exists."""
    problems = []
    for svc in services:
        info = net.fetch_json(f"{svc['url']}?f=json")
        names = {f["name"].upper() for f in info.get("fields") or []}
        if svc["field"].upper() not in names:
            problems.append(f"{svc['name']}: field {svc['field']} is gone (fields now: {sorted(names)[:12]})")
    return problems


def validate(new: dict, prev: dict, total: int) -> list[str]:
    """new/prev: {reid: (cat, idx)} covered parcels, prev limited to parcels still in signals.
    Guards against a plan service silently returning nothing."""
    problems = []
    if total and len(new) < 0.15 * total:
        problems.append(f"only {len(new)} of {total} parcels fall in an adopted plan (expected at least 15%)")
    if len(prev) >= 100 and len(new) < 0.7 * len(prev):
        problems.append(f"plan coverage fell from {len(prev)} to {len(new)} parcels")
    return problems
