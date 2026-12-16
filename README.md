# oktopy atlases

One public page that introduces [oktopy](https://github.com/sergiomarco25/oktopy) and links to the atlas of each
disease it has been run on. Each atlas lives, is versioned and is released in its own repository:

| Card | Public atlas | Repository |
|---|---|---|
| Parkinson's disease | https://sergiomarco25.github.io/pd-sc-claims/ | [pd-sc-claims](https://github.com/sergiomarco25/pd-sc-claims) |
| Alzheimer's disease | https://sergiomarco25.github.io/ad-sc-claims/ | [ad-sc-claims](https://github.com/sergiomarco25/ad-sc-claims) |
| Pulmonary fibrosis | https://sergiomarco25.github.io/lung-fibrosis-sc-claims/ | [lung-fibrosis-sc-claims](https://github.com/sergiomarco25/lung-fibrosis-sc-claims) |

## How it works

- `page/index.html` is the page as designed (text, drawings, cards).
- `build.py` writes the public copy to `site/`: every card opens the public atlas listed in `fields.toml`, the
  claim, paper and dataset counts are read from that atlas, notes about private builds are replaced, and fonts are
  served from this site (no Google Fonts requests).
- The build stops if an atlas is not marked public, if a private link (claude.ai) or a Google Fonts request is left in the
  page, or if a name from the private list (repository secret `PORTAL_PRIVATE_TERMS`) appears.
- GitHub Actions builds, tests and deploys to Pages on every push to `main` and weekly, so the counts follow each
  atlas's newest public release.

## Updating

- **New version of the page:** `python3 -I build.py --from path/to/landing/index.html`, check `site/index.html`,
  commit `page/index.html` and push.
- **New release of a field:** nothing to do here; publish the field's atlas and the weekly build picks up its counts
  (or run the workflow by hand).
- **New field:** add its card to the page and its public atlas to `fields.toml`.

Local build and tests: `python3 -I build.py` and `python3 -m pytest tests -q`.

## Licences

Code: Apache-2.0 (`LICENSE`). Fonts: IBM Plex Sans and Source Serif 4, SIL Open Font License (`fonts/OFL-*.txt`).
The drawings are traced from public-domain sources: Gray's Anatomy (1918, figs. 718 and 728) and Mariana Ruiz
Villarreal's respiratory system diagram (Wikimedia Commons).
