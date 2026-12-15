# Single-cell claims atlas

**Do the published single-cell findings hold up?** One public page for every claim-replication field built with
[oktopy](https://github.com/sergiomarco25/oktopy): Parkinson's disease, Alzheimer's disease and lung fibrosis.
Each published conclusion is a structured claim, re-tested at donor level in its own data and in every other public
dataset of its field, and rated with a verdict and a certainty.

The site lets anyone:

- see each field's conclusions, and every claim with its quote, the test in each dataset (forest plot), the
  pooled effect, the verdict and the reasons for its certainty;
- compare fields by cell type and by gene (human tissue and mouse models kept apart, never pooled);
- check a claim against the exact code, engine version, rating rules and data accessions it came from;
- challenge a verdict or ask a question in public (an issue in the field's repository);
- follow how verdicts change between updates;
- download each field's claim store (with checksums) or query it with SQL in the browser.

It shows derived data only: statements and short quotes, ratings, per-dataset effect sizes, z and p values and
donor counts. No cells, expression matrices, donor records or paper full texts.

## How it works

`fields.toml` pins each field to one commit of its **public** repository. `build.py` (standard-library Python)
reads only those public files, at those commits:

| from the field's public commit | used for |
|---|---|
| `docs/index.html` (oktopy atlas page, marked public) | claims, tests, datasets, papers, statements, genes |
| `release/claim_store.sqlite`, `release/release.json`, `release/CHANGES.md` (optional) | downloads, checksums, release and rating-rules version |
| `requirements.txt` | the pinned oktopy version |
| `claims/RATING.md`, `LICENSE-DATA.md`, `CITATION.cff`, `.github/ISSUE_TEMPLATE/question.yml` | links |

and writes `site/` (the page and its data). A GitHub Action builds, audits, tests and deploys it to GitHub Pages.

**Audit.** The build stops if a field's page or release is not marked public, or if any name listed in the
`PORTAL_PRIVATE_TERMS` repository secret (comma separated) appears anywhere in the built site. The list itself
is never in this repository.

**History.** Each build that changes any claim's verdict or certainty writes a snapshot to `history/`; the
Changes page compares consecutive snapshots.

## Updating

1. Make the field's public release in its own repository (its usual process: `oktopy release`, public export).
2. Change that field's `commit` in `fields.toml` (and the file paths if they moved), open a pull request, merge.
3. The Action rebuilds, audits, records the new verdicts and deploys. The Changes page lists every re-rated claim.

New questions are read weekly from each field's issues labelled `atlas-question`.

**A new field:** add a `[[field]]` block. Its public commit needs an oktopy atlas page with `public: true`, the
files above, and the question issue form.

## Build locally

```bash
python3 -I build.py --private-terms ~/private_terms.txt   # one name per line; or set PORTAL_PRIVATE_TERMS
pip install pytest quickjs && python3 -m pytest tests -q   # renders every page and claim in a JS engine
python3 -m http.server -d site 8000                        # then open http://localhost:8000
```

Add `--offline` to rebuild from `.cache/` only, `--no-history` for a test build that leaves `history/` alone.

## Not here (yet)

- A hosted MCP / REST server: not for now (decision of 2026-12-15).
- Annotated full texts of papers.
- Fields whose repositories are not public.

## Licence

Code: Apache-2.0 (`LICENSE`). Fonts: SIL Open Font License (`site_src/fonts/`). The claims, ratings and other
data shown belong to each field's repository, under CC BY 4.0 (see its `LICENSE-DATA.md` and `CITATION.cff`).
