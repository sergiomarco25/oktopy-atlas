"""Tests of the public page: no network, the designed page in page/index.html."""
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import build  # noqa: E402

ROOT = Path(__file__).resolve().parents[1]
URLS = {"pd": "https://sergiomarco25.github.io/pd-sc-claims/",
        "ad": "https://sergiomarco25.github.io/ad-sc-claims/",
        "lu": "https://sergiomarco25.github.io/lung-fibrosis-sc-claims/",
        "dm": "https://sergiomarco25.github.io/diabetes-sc-claims/"}
NOT_LIVE = set()  # fields.toml live = false: a field announced before its atlas is public; none at present


def public_page():
    atl = {k: (u, None if k in NOT_LIVE else {"claims": 11, "papers": 2, "ds": 3}) for k, u in URLS.items()}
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
    assert "private to you" not in p and "newest build" not in p.lower()
    assert p.count("claims:11,papers:2,ds:3") == len(URLS) - len(NOT_LIVE)  # every live card takes its atlas's counts
    # the small link under each card, when kept, opens the field's code repository and nothing else
    import re
    pubs = re.findall(r'pub:"([^"]*)"', p)
    assert all(u.startswith(build.REPO + "sergiomarco25/") or u in URLS.values() for u in pubs)


def test_older_design_drops_the_release_link():
    page = ('<p class="note">Builds are private to you for now.</p><script>const fields=[\n {id:"pd",claims:1,papers:1,ds:1,'
            'url:"",when:"Newest build",pub:"https://x.github.io/a/",publbl:"Public release 1.0",\n art:`<svg/>`}];'
            'const c=`<a class="pub" href="${f.pub}">${f.publbl}</a>`;</script></head>')
    p = build.make_public(page, {"pd": ("https://x.github.io/a/", {"claims": 2, "papers": 2, "ds": 2})})
    assert 'when:"Public release 1.0"' in p and 'class="pub"' not in p and "private to you" not in p


def test_page_and_fields_agree():
    import tomllib
    ids = {f["id"] for f in tomllib.loads((ROOT / "fields.toml").read_text())["field"]}
    assert ids == set(URLS)


def test_audit_finds_private_terms(tmp_path):
    (tmp_path / "x.html").write_text("from the SecretStudy2030 cohort")
    (tmp_path / "font.woff2").write_bytes(b"secretstudy2030")
    assert build.audit(tmp_path, ["secretstudy2030"]) == ["x.html: secretstudy2030"]
    assert build.audit(tmp_path, []) == []


def test_card_not_live_keeps_its_numbers():
    """An announced field keeps the numbers written into the card; a live one takes them from its atlas. No field is
    announced at present, so the mechanism is exercised here on a card whose counts are passed as None."""
    import tomllib
    live = {f["id"]: f.get("live", True) for f in tomllib.loads((ROOT / "fields.toml").read_text())["field"]}
    assert {k for k, v in live.items() if v is False} == NOT_LIVE
    atl = {k: (u, None if k == "dm" else {"claims": 11, "papers": 2, "ds": 3}) for k, u in URLS.items()}
    p = build.make_public((ROOT / "page" / "index.html").read_text(), atl)
    i = p.index('{id:"dm"')
    entry = p[i:p.index("art:", i)]
    assert f'url:"{URLS["dm"]}"' in entry and "claims:11" not in entry
    j = p.index('{id:"pd"')
    assert "claims:11" in p[j:p.index("art:", j)]
