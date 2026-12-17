#!/usr/bin/env python3
"""Build the public oktopy atlases page: one page whose cards link to each field's public atlas.

Standard-library Python only. page/index.html is the page as designed; this script makes the public copy in site/:

  - every card opens the field's public GitHub Pages atlas (fields.toml), never a private build;
  - its claim, paper and dataset counts are read from that public atlas, so they match what the link opens;
  - notes meant for the owner (about private builds) are replaced by the public one;
  - fonts are served from this site instead of Google Fonts (no third-party requests).

Usage:  python3 -I build.py [--from LANDING.html] [--out site] [--private-terms FILE]

  --from  copy a newer version of the designed page into page/index.html first (private build links removed).

A field marked `live = false` in fields.toml has no public atlas yet: its card is published with the numbers written
in the designed page and links to where its atlas will be (a dead link until then).

Audit: a field whose atlas is not marked public stops the build, and so does any private link (claude.ai) left in
the page. Names that must never appear (private datasets, unpublished studies) are read from --private-terms or the
PORTAL_PRIVATE_TERMS variable (comma separated), never from this repository; any match stops the build.
"""
import argparse
import json
import os
import re
import shutil
import sys
import tomllib
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent
PUBLIC_NOTE = ("<p class=\"note\">Each card opens the public atlas of that disease. Every atlas is built and "
               "versioned on its own, so it can be updated without touching the others.</p>")
FONTS = """<style>
@font-face{font-family:"IBM Plex Sans";src:url(fonts/plex-sans.woff2) format("woff2");font-weight:100 700;font-display:swap}
@font-face{font-family:"Source Serif 4";src:url(fonts/serif4.woff2) format("woff2");font-weight:200 900;font-display:swap}
@font-face{font-family:"Source Serif 4";src:url(fonts/serif4-italic.woff2) format("woff2");font-weight:200 900;font-style:italic;font-display:swap}
</style>"""
FORBIDDEN = ("claude.ai", "fonts.googleapis", "fonts.gstatic")
STR = r'"(?:[^"\\]|\\.)*"'
REPO = "https://github.com/"  # a card's small link to its code repository stays as designed


def atlas_data(html):
    """The data object an oktopy atlas page carries (`const D = {...};`)."""
    i = html.index("const D = ") + len("const D = ")
    d, _ = json.JSONDecoder().raw_decode(html, i)
    if not isinstance(d, dict) or "claims" not in d:
        raise ValueError("atlas page without claims")
    return d


def counts(d):
    return {"claims": len(d["claims"]), "papers": len(d.get("papers") or []), "ds": len(d.get("datasets") or [])}


def fetch_atlas(url):
    req = urllib.request.Request(url, headers={"User-Agent": "oktopy-atlas-build"})
    with urllib.request.urlopen(req, timeout=120) as r:
        return r.read().decode()


def set_key(entry, key, value):
    """Replace a `key:value` (string or number) in one JS object literal, or fail."""
    lit = json.dumps(value) if isinstance(value, str) else str(value)
    new, n = re.subn(rf'(?<=[{{,]){key}:(?:{STR}|\d+)', lambda _: f"{key}:{lit}", entry, count=1)
    if n != 1:
        raise ValueError(f"card has no `{key}`: {entry[:60]}")
    return new


def make_public(page, atlases):
    """The public copy of the designed page. atlases: {card id: (url, counts)}; counts None for a field whose atlas
    is not live yet (the card keeps its designed numbers)."""
    i = page.index("const fields=[")
    starts = [(i + m.start(), m.group(1)) for m in re.finditer(r'\{id:"(\w+)"', page[i:])]
    diff = sorted({c for _, c in starts} ^ set(atlases))
    keep_pub = False
    if diff:
        raise ValueError(f"cards and fields.toml differ: {diff}")
    for s, cid in reversed(starts):
        e = re.compile(r",\s*art:").search(page, s).start()  # a card's scalar keys come before its drawing
        url, n = atlases[cid]
        entry = set_key(page[s:e], "url", url)
        for k, v in (n or {}).items():
            entry = set_key(entry, k, v)
        pub = re.search(rf'pub:({STR})', entry)
        if pub and json.loads(pub.group(1)).startswith(REPO):
            keep_pub = True  # the small link opens the field's repository: kept as designed
        else:
            entry = set_key(entry, "pub", url)
            lbl = re.search(rf'publbl:({STR})', entry)  # the public release label becomes the card's date line
            if lbl:
                entry = set_key(entry, "when", json.loads(lbl.group(1)))
        page = page[:s] + entry + page[e:]
    if not keep_pub:  # the small "public release" link under each card would now repeat the card's own link
        page = re.sub(r'<a class="pub"[^`]*?</a>', "", page, count=1)
    # notes for the owner (they speak of private builds) give way to the public note
    page = re.sub(r'<p class="note">[^<]*private[^<]*</p>', PUBLIC_NOTE, page)
    page = re.sub(r'<link[^>]*fonts\.(?:googleapis|gstatic)\.com[^>]*>\s*', "", page)
    return page.replace("</head>", FONTS + "\n</head>", 1)


def private_terms(path):
    terms = os.environ.get("PORTAL_PRIVATE_TERMS", "")
    if path:
        terms += "," + Path(path).read_text()
    return sorted({t.strip().lower() for t in re.split(r"[,\n]", terms) if t.strip()})


def audit(out, terms):
    """Built text files that mention a private term or a forbidden link (case-insensitive)."""
    hits = []
    for p in sorted(out.rglob("*")):
        if p.suffix not in (".html", ".js", ".css", ".json", ".txt", ".md") or not p.is_file():
            continue
        low = p.read_text(errors="replace").lower()
        hits += [f"{p.relative_to(out)}: {t}" for t in (*terms, *FORBIDDEN) if t in low]
    return hits


def main():
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("--from", dest="src", help="copy this designed page into page/index.html first")
    ap.add_argument("--out", default="site")
    ap.add_argument("--private-terms")
    a = ap.parse_args()

    if a.src:  # private build links are dropped on the way in: the published page never uses them
        src = Path(a.src).read_text()
        (ROOT / "page" / "index.html").write_text(re.sub(r'url:"https://claude\.ai/[^"]*"', 'url:""', src))
    page = (ROOT / "page" / "index.html").read_text()
    fields = tomllib.loads((ROOT / "fields.toml").read_text())["field"]

    atlases = {}
    for f in fields:
        if f.get("live", True) is False:  # announced: no atlas to read or audit yet
            atlases[f["id"]] = (f["atlas_url"], None)
            continue
        d = atlas_data(fetch_atlas(f["atlas_url"]))
        if d.get("public") is not True:
            sys.exit(f"{f['id']}: {f['atlas_url']} is not marked public")
        atlases[f["id"]] = (f["atlas_url"], counts(d))

    out = ROOT / a.out
    shutil.rmtree(out, ignore_errors=True)
    shutil.copytree(ROOT / "fonts", out / "fonts")
    (out / "index.html").write_text(make_public(page, atlases))
    (out / ".nojekyll").write_text("")

    terms = private_terms(a.private_terms)
    hits = audit(out, terms)
    if hits:
        sys.exit("audit failed:\n  " + "\n  ".join(hits))
    for cid, (url, n) in atlases.items():
        print(f"{cid}: not live yet, designed numbers kept  {url}" if n is None else
              f"{cid}: {n['claims']} claims, {n['papers']} papers, {n['ds']} datasets  {url}")
    print(f"audit: {len(terms)} private terms and {len(FORBIDDEN)} forbidden links checked, none found")


if __name__ == "__main__":
    main()
