#!/usr/bin/env python3
"""Build the claims portal from the public releases of each field (fields.toml) into site/.

Standard-library Python only. Reads each field's public atlas page, claim store and release manifest at the pinned
commit from raw.githubusercontent.com (cached in .cache/), and writes:

  site/                      the static page (copied from site_src/) and
  site/data/portal.json      fields, pins, downloads, cross-field cell-type summary
  site/data/<field>.json     claims, per-dataset tests, datasets, papers, statements, genes of one field
  site/data/changes.json     verdict changes between portal builds (from history/)
  site/data/questions.json   questions asked in each field's repository (label atlas-question)
  history/<date>-<hash>.json one snapshot of every claim's verdict and certainty, when it changed

Usage:  python3 -I build.py [--out site] [--offline] [--no-questions] [--private-terms FILE]

Audit: a field whose page is not marked public stops the build. Names that must never appear (private datasets,
unpublished studies) are read from --private-terms or the PORTAL_PRIVATE_TERMS variable (comma separated), never
from this repository, and any match in the built site stops the build.
"""
import argparse
import ast
import hashlib
import json
import os
import re
import shutil
import sys
import tomllib
import urllib.request
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parent
RAW = "https://raw.githubusercontent.com/{repo}/{commit}/{path}"
API = "https://api.github.com/repos/{repo}/issues?labels=atlas-question&state=all&per_page=100"

CLAIM_KEYS = ("id", "paper", "ds", "statement", "quote", "location", "organisms", "regions", "region_asserted",
              "cell_types", "cell_state", "assay", "subject", "subject_kind", "predicate", "direction", "contrast",
              "case_group", "reference_group", "comparison_raw", "claim_type", "verdict", "certainty", "rating",
              "reasons", "est", "lo", "hi", "k_cohorts", "donors", "scope_held", "scope_tested", "genes", "origin",
              "caveats", "method", "unit_of_analysis", "family", "reported_stat", "evidence_text", "context_text")
DATASET_KEYS = ("dataset", "paper", "title", "year", "doi", "accession", "access", "modality", "organism", "regions",
                "n_donors", "donors_by_disease", "sample_type", "label")
EVIDENCE_KEYS = ("c", "d", "role", "v", "rm", "o", "effect", "z", "p", "nc", "nr", "reg", "cls", "note")
VERDICT_GROUP = {"Supported": "supported", "Supported (no effect)": "supported", "Likely supported": "supported",
                 "Partly supported": "partly", "Inconclusive": "inconclusive", "No effect": "inconclusive",
                 "Likely not": "against", "Contradicted": "against", "Untested": "untested", "": "untested"}


def fetch(repo, commit, path, offline=False):
    """Bytes of one file of a public repository at a pinned commit (cached by commit, so a pin never changes)."""
    cache = ROOT / ".cache" / repo.replace("/", "__") / commit / path
    if cache.exists():
        return cache.read_bytes()
    if offline:
        raise FileNotFoundError(f"{repo}@{commit[:7]}:{path} not in .cache (run once without --offline)")
    url = RAW.format(repo=repo, commit=commit, path=path)
    with urllib.request.urlopen(urllib.request.Request(url, headers={"User-Agent": "claims-portal-build"}),
                                timeout=120) as r:
        body = r.read()
    cache.parent.mkdir(parents=True, exist_ok=True)
    cache.write_bytes(body)
    return body


def atlas_data(html):
    """The data object an oktopy atlas page carries (`const D = {...};`)."""
    i = html.index("const D = ") + len("const D = ")
    d, _ = json.JSONDecoder().raw_decode(html, i)
    if not isinstance(d, dict) or "claims" not in d:
        raise ValueError("atlas page without claims")
    return d


def year(v):
    """Publication year; some stores hold it as the bytes of an int64 (written as "b'\\xe4\\x07...'")."""
    if isinstance(v, int):
        return v
    if isinstance(v, str) and v.startswith(("b'", 'b"')):
        try:
            return int.from_bytes(ast.literal_eval(v), "little", signed=True)
        except (ValueError, SyntaxError):
            return None
    try:
        return int(float(v))
    except (TypeError, ValueError):
        return None


def engine_pin(requirements):
    m = re.search(r"oktopy\s*@\s*git\+\S+@v?([0-9][\w.\-]*)", requirements or "")
    return m.group(1) if m else ""


def cell_types(c):
    return [t.strip() for t in re.split(r"[;,]", c.get("cell_types") or "") if t.strip()]


def species(c):
    o = (c.get("organisms") or "").lower()
    return "mouse" if "mouse" in o or "mus musculus" in o else "human"


def slim_field(f, d):
    """What the portal shows of one field: everything a claim page needs, nothing it does not."""
    claims = [{k: c.get(k) for k in CLAIM_KEYS} for c in d["claims"]]
    for c in claims:
        c["species"] = species(c)
    datasets = [{k: x.get(k) for k in DATASET_KEYS} for x in d.get("datasets", [])]
    for x in datasets:
        x["year"] = year(x.get("year"))
    papers = d.get("papers", [])
    for p in papers:
        p["year"] = year(p.get("year"))
    evidence = [[e.get(k) for k in EVIDENCE_KEYS] for e in d.get("evidence", [])]
    syn = d.get("synthesis") or {}
    out = {
        "id": f["id"], "name": f["name"], "short": f["short"], "tissue": f["tissue"], "scope": f["scope"],
        "repo": f["repo"], "commit": f["commit"], "atlas_url": f["atlas_url"],
        "field": d.get("field") or {}, "stats": d.get("stats", {}), "info": d.get("info", {}),
        "links": d.get("links", {}), "claims": claims, "evidence_keys": list(EVIDENCE_KEYS), "evidence": evidence,
        "datasets": datasets, "papers": papers, "statements": d.get("statements", []),
        "relations": d.get("relations", []),
        "synthesis": {k: syn[k] for k in ("statements", "members", "sections", "strata") if k in syn},
        "gene_claims": d.get("gene_claims", {}), "species_split": bool(d.get("species_split")),
    }
    return out


def verdict_counts(claims):
    out = {}
    for c in claims:
        g = VERDICT_GROUP.get(c.get("verdict") or "", "untested")
        out[g] = out.get(g, 0) + 1
    return out


def cell_summary(fields):
    """Claims per cell type, field and species, by verdict group: the cross-field view (species never pooled)."""
    rows = {}
    for f in fields:
        for c in f["claims"]:
            for t in cell_types(c):
                if t.lower() == "all":
                    continue
                key = (t, f["id"], c["species"])
                r = rows.setdefault(key, {"cell": t, "field": f["id"], "species": c["species"], "n": 0, "v": {}})
                r["n"] += 1
                g = VERDICT_GROUP.get(c.get("verdict") or "", "untested")
                r["v"][g] = r["v"].get(g, 0) + 1
    return sorted(rows.values(), key=lambda r: (r["cell"], r["field"], r["species"]))


def snapshot(fields):
    return {f["id"]: {c["id"]: [c.get("verdict") or "Untested", c.get("certainty") or ""] for c in f["claims"]}
            for f in fields}


def record_history(fields, pins, now):
    """Keep one snapshot per distinct state of the verdicts; return all snapshots, oldest first."""
    hist = ROOT / "history"
    hist.mkdir(exist_ok=True)
    snap = snapshot(fields)
    digest = hashlib.sha256(json.dumps(snap, sort_keys=True).encode()).hexdigest()[:12]
    files = sorted(hist.glob("*.json"))
    last = json.loads(files[-1].read_text()) if files else None
    if not last or last.get("digest") != digest:
        p = hist / f"{now[:10]}-{digest}.json"
        p.write_text(json.dumps({"date": now, "digest": digest, "pins": pins, "verdicts": snap},
                                sort_keys=True, separators=(",", ":")) + "\n")
        files = sorted(hist.glob("*.json"))
    return [json.loads(p.read_text()) for p in files]


def changes(snaps):
    """Per pair of consecutive snapshots: claims added, removed, re-rated (verdict or certainty changed)."""
    out = []
    for a, b in zip(snaps, snaps[1:]):
        entry = {"from": a["date"], "to": b["date"], "pins": b["pins"], "fields": {}}
        for fid in sorted(set(a["verdicts"]) | set(b["verdicts"])):
            va, vb = a["verdicts"].get(fid, {}), b["verdicts"].get(fid, {})
            added = sorted(set(vb) - set(va))
            removed = sorted(set(va) - set(vb))
            changed = [[k, va[k], vb[k]] for k in sorted(set(va) & set(vb)) if va[k] != vb[k]]
            if added or removed or changed or a["pins"].get(fid) != b["pins"].get(fid):
                entry["fields"][fid] = {"added": added, "removed": removed, "changed": changed,
                                        "pin_from": a["pins"].get(fid), "pin_to": b["pins"].get(fid)}
        out.append(entry)
    return out[::-1]


def questions(fields, offline=False):
    out, errors = [], []
    if offline:
        return {"items": out, "errors": ["offline build: questions not fetched"]}
    headers = {"User-Agent": "claims-portal-build", "Accept": "application/vnd.github+json"}
    if os.environ.get("GITHUB_TOKEN"):
        headers["Authorization"] = f"Bearer {os.environ['GITHUB_TOKEN']}"
    for f in fields:
        try:
            with urllib.request.urlopen(urllib.request.Request(API.format(repo=f["repo"]), headers=headers),
                                        timeout=60) as r:
                items = json.loads(r.read())
        except Exception as e:  # noqa: BLE001  (questions are optional; the rest of the site still builds)
            errors.append(f"{f['repo']}: {e}")
            continue
        for i in items:
            if "pull_request" in i:
                continue
            out.append({"field": f["id"], "number": i["number"], "title": i["title"], "url": i["html_url"],
                        "state": i["state"], "created": i["created_at"][:10], "closed": (i.get("closed_at") or "")[:10],
                        "labels": [x["name"] for x in i.get("labels", [])], "comments": i.get("comments", 0)})
    return {"items": sorted(out, key=lambda q: q["created"], reverse=True), "errors": errors}


def private_terms(path):
    terms = os.environ.get("PORTAL_PRIVATE_TERMS", "")
    if path:
        terms += "," + Path(path).read_text()
    return sorted({t.strip().lower() for t in re.split(r"[,\n]", terms) if t.strip()})


def audit(out, terms):
    """Paths of built text files that mention a private term (case-insensitive)."""
    hits = []
    for p in sorted(out.rglob("*")):
        if p.suffix not in (".html", ".js", ".css", ".json", ".txt", ".md") or not p.is_file():
            continue
        low = p.read_text(errors="replace").lower()
        hits += [f"{p.relative_to(out)}: {t}" for t in terms if t in low]
    return hits


def sha256(b):
    return hashlib.sha256(b).hexdigest()


def main():
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("--out", default=str(ROOT / "site"))
    ap.add_argument("--config", default=str(ROOT / "fields.toml"))
    ap.add_argument("--offline", action="store_true", help="use .cache only")
    ap.add_argument("--no-questions", action="store_true")
    ap.add_argument("--no-history", action="store_true", help="do not write history/ (test builds)")
    ap.add_argument("--private-terms", help="file of names that must not appear in the site (one per line)")
    a = ap.parse_args()

    cfg = tomllib.loads(Path(a.config).read_text())
    now = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    out = Path(a.out)
    if out.exists():
        shutil.rmtree(out)
    shutil.copytree(ROOT / "site_src", out)
    (out / "data").mkdir()

    fields, summary, pins = [], [], {}
    for f in cfg["field"]:
        d = atlas_data(fetch(f["repo"], f["commit"], f["atlas"], a.offline).decode())
        if d.get("public") is not True:
            sys.exit(f"{f['id']}: the atlas page at {f['commit'][:7]} is not marked public; stopping")
        slim = slim_field(f, d)
        downloads = []
        for kind in ("store", "manifest", "changes", "rating"):
            if not f.get(kind):
                continue
            body = fetch(f["repo"], f["commit"], f[kind], a.offline)
            downloads.append({"kind": kind, "path": f[kind], "bytes": len(body), "sha256": sha256(body),
                              "url": RAW.format(repo=f["repo"], commit=f["commit"], path=f[kind])})
        manifest = json.loads(fetch(f["repo"], f["commit"], f["manifest"], a.offline)) if f.get("manifest") else {}
        if manifest and manifest.get("public") is not True:
            sys.exit(f"{f['id']}: release.json says public = false; stopping")
        try:
            req = fetch(f["repo"], f["commit"], "requirements.txt", a.offline).decode()
        except Exception:  # noqa: BLE001  (older public repos have no requirements.txt)
            req = ""
        slim["engine"] = engine_pin(req) or manifest.get("code_commit", "")
        slim["release"] = {k: manifest.get(k) for k in ("version", "date", "rating_version", "claim_schema_version")
                           if manifest.get(k)}
        slim["downloads"] = downloads
        slim["verdicts"] = verdict_counts(slim["claims"])
        (out / "data" / f"{f['id']}.json").write_text(json.dumps(slim, separators=(",", ":"), default=str))
        fields.append(slim)
        pins[f["id"]] = f["commit"]
        summary.append({k: slim[k] for k in ("id", "name", "short", "tissue", "scope", "repo", "commit", "atlas_url",
                                             "stats", "info", "links", "engine", "release", "downloads", "verdicts")}
                       | {"n_claims": len(slim["claims"]), "n_mouse": sum(c["species"] == "mouse" for c in slim["claims"]),
                          "headline": slim["field"].get("headline", "")})

    portal = {"portal": cfg["portal"], "built": now, "fields": summary, "cells": cell_summary(fields),
              "portal_commit": os.environ.get("GITHUB_SHA", "")}
    (out / "data" / "portal.json").write_text(json.dumps(portal, separators=(",", ":")))
    snaps = [{"date": now, "digest": "", "pins": pins, "verdicts": snapshot(fields)}] if a.no_history \
        else record_history(fields, pins, now)
    (out / "data" / "changes.json").write_text(json.dumps({"snapshots": len(snaps), "changes": changes(snaps)},
                                                          separators=(",", ":")))
    q = {"items": [], "errors": ["not fetched"]} if a.no_questions else questions(fields, a.offline)
    (out / "data" / "questions.json").write_text(json.dumps(q, separators=(",", ":")))
    (out / ".nojekyll").write_text("")

    terms = private_terms(a.private_terms)
    hits = audit(out, terms)
    if hits:
        sys.exit("private names in the built site:\n  " + "\n  ".join(hits))
    size = sum(p.stat().st_size for p in out.rglob("*") if p.is_file())
    print(f"{out}: {len(fields)} fields, {sum(len(f['claims']) for f in fields)} claims, {size / 1e6:.1f} MB; "
          f"audit: {len(terms)} private terms checked, none found; questions: {len(q['items'])}"
          + (f" (errors: {q['errors']})" if q["errors"] else ""))


if __name__ == "__main__":
    main()
