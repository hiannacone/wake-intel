"""HTTP helpers: timeouts, retries with backoff, ArcGIS paging, Overpass with a mirror."""
from __future__ import annotations

import json
import logging
import time
import urllib.error
import urllib.parse
import urllib.request

log = logging.getLogger("refresh")

# Some public servers (Overpass) reject the default Python user agent.
USER_AGENT = "wake-intel-refresh/1.0 (monthly public-records refresh)"
TIMEOUT = 90
RETRIES = 3


class FetchError(Exception):
    pass


def fetch(url: str, *, data: dict | None = None, timeout: int = TIMEOUT, retries: int = RETRIES,
          ok_404: bool = False, user_agent: str | None = USER_AGENT) -> bytes | None:
    """GET (or POST form data) with retries. Returns None on 404 when ok_404 is set.
    user_agent=None sends Python's default user agent (data.cms.gov refuses unknown custom ones)."""
    body = urllib.parse.urlencode(data).encode() if data is not None else None
    last = None
    for attempt in range(retries):
        req = urllib.request.Request(url, data=body, headers={"User-Agent": user_agent} if user_agent else {})
        try:
            with urllib.request.urlopen(req, timeout=timeout) as r:
                return r.read()
        except urllib.error.HTTPError as e:
            if e.code == 404 and ok_404:
                return None
            last = e
            if e.code < 500 and e.code != 429:
                break  # a client error will not fix itself
        except (urllib.error.URLError, TimeoutError, ConnectionError) as e:
            last = e
        if attempt < retries - 1:
            time.sleep(3 * (attempt + 1) ** 2)
    raise FetchError(f"{url}: {last}")


def fetch_json(url: str, **kw):
    raw = fetch(url, **kw)
    try:
        return json.loads(raw)
    except (TypeError, ValueError) as e:
        raise FetchError(f"{url}: response is not JSON ({e})")


def arcgis_query(layer_url: str, *, where: str = "1=1", out_fields: str = "*", geometry: bool = True,
                 extra: dict | None = None, page: int = 1000, max_pages: int = 100) -> list[dict]:
    """All features of an ArcGIS layer query, paging with resultOffset."""
    feats: list[dict] = []
    for p in range(max_pages):
        params = {"f": "json", "where": where, "outFields": out_fields, "outSR": "4326",
                  "returnGeometry": "true" if geometry else "false",
                  "resultOffset": str(len(feats)), "resultRecordCount": str(page)}
        params.update(extra or {})
        j = fetch_json(f"{layer_url}/query", data=params)
        if "error" in j:
            raise FetchError(f"{layer_url}: {j['error'].get('message', j['error'])}")
        batch = j.get("features") or []
        feats.extend(batch)
        if not batch or not j.get("exceededTransferLimit"):
            return feats
    raise FetchError(f"{layer_url}: more than {max_pages} pages")


OVERPASS = ["https://overpass-api.de/api/interpreter",
            "https://overpass.kumi.systems/api/interpreter"]


def overpass(query: str) -> dict:
    errors = []
    for ep in OVERPASS:
        try:
            j = fetch_json(ep, data={"data": query}, timeout=180)
            if "elements" in j:
                return j
            errors.append(f"{ep}: no elements ({j.get('remark', '')})")
        except FetchError as e:
            errors.append(str(e))
    raise FetchError("; ".join(errors))
