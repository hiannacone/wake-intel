import json
import re

import pytest

import build
from conftest import ROOT


def embedded_consts(html: str) -> dict:
    block = re.search(r'<script id="wake-data">(.*?)</script>', html, re.S).group(1)
    out = {}
    for line in block.splitlines():
        m = re.match(r"const (\w+) = (.*);$", line)
        assert m, f"unexpected line in data block: {line[:80]}"
        out[m.group(1)] = json.loads(m.group(2).replace("<\\/", "</"))
    return out


def test_every_dataset_is_embedded_unchanged(built_html):
    consts = embedded_consts(built_html)
    for stem, const in build.DATASETS.items():
        expected = json.loads((ROOT / "data" / f"{stem}.json").read_text(encoding="utf-8"))
        assert consts[const] == expected, f"{const} differs from data/{stem}.json"


def test_dataset_sizes_match_the_original(built_html):
    c = embedded_consts(built_html)
    assert len(c["SIGNALS"]) >= 1000
    assert {"schools", "charters", "colleges", "restaurants"} <= set(c["AMEN"])
    # 15 jurisdictions, plus the RDU airport districts and county overlays
    assert len(c["ZONING_KEY"]["exact"]) >= 15


def test_single_self_contained_file(built_html):
    assert "@INLINE" not in built_html
    assert "Leaflet 1.9.4" in built_html
    # no external scripts or stylesheets: the page works from disk
    assert not re.search(r'<script[^>]+src=', built_html)
    assert not re.search(r'<link[^>]+stylesheet', built_html)


def test_every_module_is_inlined(built_html):
    for mod in sorted((ROOT / "src" / "js").glob("*.js")):
        assert f"/* ---- {mod.name} ---- */" in built_html


def test_title_and_header(built_html):
    want = "Wake County Property Intelligence: Acquisition Screening Tool"
    assert f"<title>{want}</title>" in built_html
    h1 = re.search(r"<h1>(.*?)</h1>", built_html, re.S).group(1)
    assert re.sub(r"<[^>]+>", "", h1).strip() == want


def test_json_cannot_close_the_script_tag(tmp_path):
    for p in (ROOT / "data").glob("*.json"):
        (tmp_path / p.name).write_text(p.read_text(encoding="utf-8"), encoding="utf-8")
    (tmp_path / "grocery.json").write_text(json.dumps([{"n": "</script><b>x", "a": "", "x": 0, "y": 0}]))
    block = build.data_block(tmp_path)
    assert "</script" not in block


def test_missing_dataset_fails(tmp_path):
    with pytest.raises(build.BuildError):
        build.data_block(tmp_path)


def test_every_data_file_is_registered():
    """A new data/*.json that build.DATASETS does not list would silently never reach the page."""
    assert {p.stem for p in (ROOT / "data").glob("*.json")} == set(build.DATASETS)
