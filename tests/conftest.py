import sys
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "scripts"))


@pytest.fixture(scope="session")
def built_html(tmp_path_factory) -> str:
    """Build into a temp file so tests never depend on a stale dist/."""
    import build
    out = tmp_path_factory.mktemp("dist") / "index.html"
    build.build(out)
    return out.read_text(encoding="utf-8")
