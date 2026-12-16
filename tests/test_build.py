"""Tests of the public page: no network, the designed page in page/index.html."""
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import build  # noqa: E402

ROOT = Path(__file__).resolve().parents[1]
URLS = {"pd": "https://sergiomarco25.github.io/pd-sc-claims/",
        "ad": "https://sergiomarco25.github.io/ad-sc-claims/",
        "lu": "https://sergiomarco25.github.io/lung-fibrosis-sc-claims/"}


def public_page():
    atl = {k: (u, {"claims": 11, "papers": 2, "ds": 3}) for k, u in URLS.items()}
    return build.make_public((ROOT / "page" / "index.html").read_text(), atl)


def test_atlas_data():
    html = '<script>const D = {"claims": [{"id": "x"}], "public": true};\nconst E = 1;</script>'
    assert build.atlas_data(html) == {"claims": [{"id": "x"}], "public": True}
    assert build.counts({"claims": [1, 2], "papers": [1], "datasets": []}) == {"claims": 2, "papers": 1, "ds": 0}


def test_cards_open_public_atlases_only():
    p = public_page()
    for u in URLS.values():
        assert f'url:"{u}"' in p
    for bad in build.FORBIDDEN:
        assert bad not in p.lower()
    assert 'class="pub"' not in p and "private to you" not in p
    assert p.count("claims:11,papers:2,ds:3") == 3


def test_page_and_fields_agree():
    import tomllib
    ids = {f["id"] for f in tomllib.loads((ROOT / "fields.toml").read_text())["field"]}
    assert ids == set(URLS)


def test_audit_finds_private_terms(tmp_path):
    (tmp_path / "x.html").write_text("from the SecretStudy2030 cohort")
    (tmp_path / "font.woff2").write_bytes(b"secretstudy2030")
    assert build.audit(tmp_path, ["secretstudy2030"]) == ["x.html: secretstudy2030"]
    assert build.audit(tmp_path, []) == []
