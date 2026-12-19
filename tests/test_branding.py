"""Fails the build if dist/index.html names a company it was not explicitly given.

Three checks:
1. no "prepared for / prepared by" lines;
2. nothing from tests/brand_denylist.txt, anywhere in the page;
3. outside the embedded datasets (restaurant and hospital names are public-record data),
   any phrase shaped like an organization name ("Acme Holdings", "Foo Capital LLC") must be
   on tests/brand_allowlist.txt.
"""
import re

from conftest import ROOT

ORG_SUFFIX = (r"(?:LLC|L\.L\.C\.|Inc\.?|Incorporated|Corp\.?|Corporation|Company|Co\.|Ltd\.?|LLP|LP|"
              r"Partners|Capital|Group|Holdings|Realty|Ventures|Properties|Investments|Development|"
              r"Advisors|Associates)")
ORG_RE = re.compile(r"\b((?:[A-Z][A-Za-z0-9&'.-]+\s+){1,4})" + ORG_SUFFIX + r"\b")


def _names(fname):
    lines = (ROOT / "tests" / fname).read_text(encoding="utf-8").splitlines()
    return [l.strip() for l in lines if l.strip() and not l.startswith("#")]


def _without_data(html):
    return re.sub(r'(<script id="wake-data">).*?(</script>)', r"\1\2", html, flags=re.S)


def test_no_prepared_for_line(built_html):
    assert not re.search(r"prepared\s+(for|by)", built_html, re.I)


def test_no_denylisted_company(built_html):
    low = built_html.lower()
    hits = [n for n in _names("brand_denylist.txt") if n.lower() in low]
    assert not hits, f"denylisted company names found: {hits}"


def test_no_unlisted_organization_names(built_html):
    allowed = [a.lower() for a in _names("brand_allowlist.txt")]
    found = {m.group(0) for m in ORG_RE.finditer(_without_data(built_html))}
    bad = sorted(f for f in found if not any(a in f.lower() for a in allowed))
    assert not bad, f"organization-like names not on the allowlist: {bad}"


def test_copyright_lines_only_name_allowed_parties(built_html):
    allowed = [a.lower() for a in _names("brand_allowlist.txt")] + ["vladimir agafonkin"]
    for line in re.findall(r"\(c\)\s+\d{4}[^\n*]*", _without_data(built_html)):
        for holder in re.split(r",?\s*\(c\)\s+[\d-]+\s*", line):
            if holder.strip():
                assert any(a in holder.lower() for a in allowed), f"unexpected copyright holder: {holder}"


def test_sender_company_starts_blank(built_html):
    m = re.search(r'<input id="sCompany"[^>]*>', built_html)
    assert m and "value=" not in m.group(0)


def test_repo_text_files_are_unbranded():
    deny = [n.lower() for n in _names("brand_denylist.txt")]
    if not deny:
        return
    for p in ROOT.rglob("*"):
        if p.is_file() and p.suffix in {".md", ".py", ".js", ".css", ".html", ".yml", ".json"} \
                and ".venv" not in p.parts and "node_modules" not in p.parts:
            low = p.read_text(encoding="utf-8", errors="ignore").lower()
            assert not any(d in low for d in deny), f"denylisted name in {p}"
