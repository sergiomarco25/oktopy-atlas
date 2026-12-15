"""Unit tests of build.py: no network."""
import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import build  # noqa: E402


def test_atlas_data():
    html = '<script>const D = {"claims": [{"id": "x"}], "public": true};\nconst E = 1;</script>'
    assert build.atlas_data(html) == {"claims": [{"id": "x"}], "public": True}


def test_year_from_int64_bytes():
    assert build.year("b'\\xe4\\x07\\x00\\x00\\x00\\x00\\x00\\x00'") == 2020
    assert build.year(2024) == 2024 and build.year("2019") == 2019 and build.year(None) is None


def test_engine_pin():
    assert build.engine_pin("# x\noktopy @ git+https://github.com/sergiomarco25/oktopy@v0.6.0\n") == "0.6.0"
    assert build.engine_pin("pandas\n") == ""


def test_changes_between_snapshots():
    a = {"date": "2026-01-01", "pins": {"pd": "a"}, "verdicts": {"pd": {"c1": ["Supported", "Low"], "c2": ["Untested", ""]}}}
    b = {"date": "2026-02-01", "pins": {"pd": "b"}, "verdicts": {"pd": {"c1": ["Supported", "High"], "c3": ["Inconclusive", "Low"]}}}
    (e,) = build.changes([a, b])
    x = e["fields"]["pd"]
    assert x["added"] == ["c3"] and x["removed"] == ["c2"] and x["changed"] == [["c1", ["Supported", "Low"], ["Supported", "High"]]]
    assert x["pin_from"] == "a" and x["pin_to"] == "b"


def test_audit_finds_private_terms(tmp_path):
    (tmp_path / "data").mkdir()
    (tmp_path / "data" / "x.json").write_text(json.dumps({"s": "from the SecretStudy2030 cohort"}))
    (tmp_path / "font.woff2").write_bytes(b"secretstudy2030")
    assert build.audit(tmp_path, ["secretstudy2030"]) == ["data/x.json: secretstudy2030"]
    assert build.audit(tmp_path, []) == []


def test_species_never_pooled():
    f = {"id": "lung", "claims": [{"cell_types": "Macrophages", "species": "human", "verdict": "Supported"},
                                  {"cell_types": "Macrophages", "species": "mouse", "verdict": "Contradicted"}]}
    rows = build.cell_summary([f])
    assert [(r["species"], r["v"]) for r in rows] == [("human", {"supported": 1}), ("mouse", {"against": 1})]
