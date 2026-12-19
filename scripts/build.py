#!/usr/bin/env python3
"""Build dist/index.html: one self-contained page.

Inlines Leaflet (src/vendor), src/styles.css, every module in src/js (in filename order)
and every dataset in data/*.json into src/index.html.

Usage: python scripts/build.py [--out PATH]
"""
from __future__ import annotations

import argparse
import json
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SRC = ROOT / "src"
DATA = ROOT / "data"
DIST = ROOT / "dist"

# data/<file>.json -> JS constant name the app reads
DATASETS = {
    "signals": "SIGNALS",
    "amen": "AMEN",
    "zoning_key": "ZONING_KEY",
    "flu_key": "FLU_KEY",
    "flu_services": "FLU_CONFIG",
    "grocery": "GROCERY",
    "hospitals": "HOSPITALS",
    "meta": "DATA_META",
}

MARKER = re.compile(r"/\*@INLINE (\w+)\*/")


class BuildError(Exception):
    pass


def _check_no_script_close(name: str, text: str) -> None:
    if re.search(r"</script", text, re.IGNORECASE):
        raise BuildError(f"{name} contains '</script', which would end the inline <script> block early")


def data_block(data_dir: Path = DATA) -> str:
    """One `const NAME = <json>;` line per dataset. `</` is escaped so JSON can never close the tag."""
    lines = []
    for stem, const in DATASETS.items():
        path = data_dir / f"{stem}.json"
        if not path.exists():
            raise BuildError(f"missing dataset {path}")
        obj = json.loads(path.read_text(encoding="utf-8"))
        js = json.dumps(obj, ensure_ascii=False, separators=(",", ":")).replace("</", "<\\/")
        lines.append(f"const {const} = {js};")
    return "\n".join(lines)


def app_js(js_dir: Path = SRC / "js") -> str:
    mods = sorted(js_dir.glob("*.js"))
    if not mods:
        raise BuildError(f"no modules in {js_dir}")
    out = []
    for m in mods:
        text = m.read_text(encoding="utf-8")
        _check_no_script_close(m.name, text)
        out.append(f"/* ---- {m.name} ---- */\n{text.rstrip()}\n")
    return "\n".join(out)


def build(out_path: Path = DIST / "index.html", data_dir: Path = DATA) -> Path:
    template = (SRC / "index.html").read_text(encoding="utf-8")
    leaflet_js = (SRC / "vendor" / "leaflet.js").read_text(encoding="utf-8")
    _check_no_script_close("leaflet.js", leaflet_js)
    parts = {
        "leaflet_css": (SRC / "vendor" / "leaflet.css").read_text(encoding="utf-8"),
        "app_css": (SRC / "styles.css").read_text(encoding="utf-8"),
        "leaflet_js": leaflet_js,
        "data": data_block(data_dir),
        "app_js": app_js(),
    }
    found = MARKER.findall(template)
    if sorted(found) != sorted(parts):
        raise BuildError(f"template markers {found} do not match {sorted(parts)}")
    # a function replacement, so backslashes in the inlined code are never treated as regex escapes
    html = MARKER.sub(lambda m: parts[m.group(1)], template)
    out_path.parent.mkdir(parents=True, exist_ok=True)
    out_path.write_text(html, encoding="utf-8")
    return out_path


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--out", type=Path, default=DIST / "index.html")
    args = ap.parse_args(argv)
    try:
        path = build(args.out)
    except BuildError as e:
        print(f"build failed: {e}", file=sys.stderr)
        return 1
    print(f"wrote {path} ({path.stat().st_size / 1024:.0f} KB)")
    return 0


if __name__ == "__main__":
    sys.exit(main())
