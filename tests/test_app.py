"""Render every route of the page in a JavaScript engine (QuickJS, `pip install quickjs`) from a built site/.

There is no browser in CI's test step, so the page's render functions are pure (render(S, hash) -> html) and run
here; this catches syntax errors (a repeated top-level name stops the whole page), exceptions on real data,
and unbalanced markup. Run after `python3 -I build.py`.
"""
import json
import sys
from html.parser import HTMLParser
from pathlib import Path

import pytest

quickjs = pytest.importorskip("quickjs")
ROOT = Path(__file__).resolve().parents[1]
SITE = ROOT / "site"
VOID = {"br", "img", "input", "meta", "link", "hr", "circle", "line", "rect", "polygon", "path", "wbr"}
CHECK = {"div", "table", "tr", "td", "th", "tbody", "thead", "dl", "details", "svg", "section", "a", "p", "select", "h1", "h2", "h3", "blockquote"}


class Balance(HTMLParser):
    def __init__(self):
        super().__init__()
        self.stack, self.errors = [], []

    def handle_starttag(self, tag, attrs):
        if tag in CHECK:
            self.stack.append(tag)

    def handle_startendtag(self, tag, attrs):
        pass

    def handle_endtag(self, tag):
        if tag not in CHECK:
            return
        if not self.stack or self.stack[-1] != tag:
            self.errors.append(f"</{tag}> closes {self.stack[-1] if self.stack else 'nothing'}")
            if tag in self.stack:
                while self.stack and self.stack.pop() != tag:
                    pass
        else:
            self.stack.pop()


def balanced(html):
    b = Balance()
    b.feed(html)
    b.close()
    return b.errors + ([f"unclosed {b.stack}"] if b.stack else [])


@pytest.fixture(scope="module")
def ctx():
    if not (SITE / "data" / "portal.json").exists():
        pytest.skip("build the site first: python3 -I build.py")
    c = quickjs.Context()
    c.set_memory_limit(2 ** 31)
    c.set_time_limit(600)
    c.eval((SITE / "app.js").read_text())
    portal = json.loads((SITE / "data" / "portal.json").read_text())
    c.eval("var S = {fields: {}};")
    c.eval("S.portal = " + json.dumps(portal) + ";")
    c.eval("S.changes = " + (SITE / "data" / "changes.json").read_text() + ";")
    c.eval("S.questions = " + (SITE / "data" / "questions.json").read_text() + ";")
    for f in portal["fields"]:
        c.eval(f"S.fields[{json.dumps(f['id'])}] = " + (SITE / "data" / f"{f['id']}.json").read_text() + ";")
    return type("Ctx", (), {"eval": staticmethod(c.eval), "portal": portal})


def page(ctx, h):
    out = json.loads(ctx.eval(f"JSON.stringify(render(S, {json.dumps(h)}))"))
    assert "need" not in out, (h, out)
    assert out["html"], h
    return out["html"]


def test_static_routes(ctx):
    for h in ["#/", "", "#/cells", "#/changes", "#/questions", "#/data", "#/about", "#/search?q=microglia",
              "#/search?q=SPP1", "#/search?q=", "#/g/SPP1", "#/g/Trem2", "#/g/NOTAGENE", "#/cell/Microglia",
              "#/cell/Nothing", "#/f/nope", "#/c/pd/nope", "#/whatever", "#/f/pd?v=supported&cert=High",
              "#/f/lung?sp=mouse&cell=Macrophages", "#/f/ad?q=microglia"]:
        html = page(ctx, h)
        assert not balanced(html), (h, balanced(html)[:5])


def test_every_field_claim_and_statement(ctx):
    for f in ctx.portal["fields"]:
        fid = f["id"]
        html = page(ctx, f"#/f/{fid}")
        assert not balanced(html), (fid, balanced(html)[:5])
        ids = json.loads(ctx.eval(f"JSON.stringify(S.fields[{json.dumps(fid)}].claims.map(c => c.id))"))
        assert len(ids) == f["n_claims"]
        for cid in ids:
            html = page(ctx, f"#/c/{fid}/{cid}")
            assert "Claim not found" not in html, cid
            errs = balanced(html)
            assert not errs, (cid, errs[:5])
        sids = json.loads(ctx.eval(f"JSON.stringify(Object.keys(idx(S.fields[{json.dumps(fid)}]).stm))"))
        for sid in sids:
            html = page(ctx, f"#/s/{fid}/{sid}")
            assert "Statement not found" not in html and not balanced(html), sid


def test_no_mouse_pooling_in_cell_table(ctx):
    cols = json.loads(ctx.eval("JSON.stringify(cellCols(S).map(x => x.f.id + '/' + x.sp))"))
    assert "lung/human" in cols and "lung/mouse" in cols


def test_parse_and_escape(ctx):
    assert json.loads(ctx.eval("JSON.stringify(parse('#/f/pd?v=supported&q=a%20b'))")) == \
        {"path": ["f", "pd"], "q": {"v": "supported", "q": "a b"}}
    assert ctx.eval("esc('<a \"x\">&')") == "&lt;a &quot;x&quot;&gt;&amp;"


if __name__ == "__main__":
    sys.exit(pytest.main([__file__, "-q"]))
