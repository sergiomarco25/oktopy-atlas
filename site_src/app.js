"use strict";
// Single-cell claims atlas. Every page is a pure function render(S, hash) -> {html} or {need: [...]} so that the
// tests (tests/test_app.py) can render every route without a browser; the DOM code at the end only loads data.

const VG = {"Supported": "supported", "Supported (no effect)": "supported", "Likely supported": "supported",
  "Partly supported": "partly", "Inconclusive": "inconclusive", "No effect": "inconclusive",
  "Likely not": "against", "Contradicted": "against", "Untested": "untested"};
const VGROUPS = [["supported", "Supported", "var(--good)"], ["partly", "Partly supported", "var(--warn)"],
  ["inconclusive", "Inconclusive or no effect", "var(--none)"], ["against", "Contradicted or likely not", "var(--crit)"],
  ["untested", "Untested", "var(--untested)"]];
const VCOL = Object.fromEntries(VGROUPS.map(g => [g[0], g[2]]));
const OUTCOME = {reproduced: ["Reproduced", "var(--good)"], direction_only: ["Same direction, not significant", "var(--likely)"],
  not_reproduced: ["Not reproduced", "var(--none)"], contradicted: ["Opposite direction, significant", "var(--crit)"],
  not_testable: ["Not testable in this dataset", "var(--untested)"]};
const CERT = ["High", "Moderate", "Low", "Very low"];
const FIELD_IDS = ["pd", "ad", "lung"];

const esc = s => String(s == null ? "" : s).replace(/[&<>"']/g, c => ({"&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"})[c]);
const enc = s => encodeURIComponent(String(s));
const vg = v => VG[v || "Untested"] || "untested";
const num = (x, d) => (x == null || x === "" || isNaN(+x)) ? "" : (+x).toFixed(d == null ? 2 : d);
const int = x => (x == null || x === "" || isNaN(+x)) ? "–" : String(Math.round(+x)).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
const short = c => String(c || "").slice(0, 7);
const cut = (s, n) => { s = String(s || "").split(" · ")[0]; return s.length > n ? s.slice(0, n - 1) + "…" : s; };
const dot = v => `<i class="dot" style="background:${VCOL[vg(v)]}"></i>`;
const cellsOf = c => String(c.cell_types || "").split(/[;,]/).map(s => s.trim()).filter(s => s && s.toLowerCase() !== "all");
const treeUrl = F => `https://github.com/${F.repo}/tree/${F.commit}`;
const fileUrl = (F, p) => `https://github.com/${F.repo}/blob/${F.commit}/${p}`;
const fieldLabel = (F, sp) => F.name + (sp === "mouse" ? " (mouse models)" : "");

function parse(hash) {
  const h = String(hash || "").replace(/^#\/?/, "");
  const qi = h.indexOf("?");
  const path = (qi < 0 ? h : h.slice(0, qi)).split("/").filter(Boolean).map(decodeURIComponent);
  const q = {};
  if (qi >= 0) for (const kv of h.slice(qi + 1).split("&")) {
    if (!kv) continue;
    const i = kv.indexOf("=");
    q[decodeURIComponent(i < 0 ? kv : kv.slice(0, i))] = i < 0 ? "" : decodeURIComponent(kv.slice(i + 1).replace(/\+/g, " "));
  }
  return {path, q};
}
const qs = q => { const s = Object.keys(q).filter(k => q[k]).map(k => `${enc(k)}=${enc(q[k])}`).join("&"); return s ? "?" + s : ""; };

function idx(F) {  // lookups of one field, built once
  if (F._i) return F._i;
  const K = F.evidence_keys, ev = {};
  for (const row of F.evidence) {
    const e = {}; K.forEach((k, j) => { e[k] = row[j]; });
    (ev[e.c] = ev[e.c] || []).push(e);
  }
  const genes = {};
  for (const g of Object.keys(F.gene_claims || {})) genes[g.toLowerCase()] = g;
  const stm = {}, members = {}, ofClaim = {};
  for (const s of F.statements || []) stm[s.statement_id] = s;
  for (const s of (F.synthesis && F.synthesis.statements) || []) stm[s.statement_id] = Object.assign({}, stm[s.statement_id] || {}, s);
  const add = (sid, cid, stance) => {
    (members[sid] = members[sid] || []).some(m => m.c === cid) || members[sid].push({c: cid, stance});
    (ofClaim[cid] = ofClaim[cid] || []).includes(sid) || ofClaim[cid].push(sid);
  };
  for (const m of (F.synthesis && F.synthesis.members) || []) add(m.statement_id, m.claim_id, m.stance);
  for (const r of F.relations || []) if (/statement/.test(r.r || "") && stm[r.b]) add(r.b, r.a, (r.r || "").replace("_statement", ""));
  F._i = {ev, genes, stm, members, ofClaim,
    claim: Object.fromEntries(F.claims.map(c => [c.id, c])),
    paper: Object.fromEntries((F.papers || []).map(p => [p.id, p])),
    ds: Object.fromEntries((F.datasets || []).map(d => [d.dataset, d]))};
  return F._i;
}

function counts(claims) { const o = {}; for (const c of claims) { const g = vg(c.verdict); o[g] = (o[g] || 0) + 1; } return o; }

function vbar(cnt, w, h) {  // stacked bar of verdict groups
  w = w || 320; h = h || 12;
  const tot = VGROUPS.reduce((a, g) => a + (cnt[g[0]] || 0), 0) || 1;
  let x = 0, out = "";
  for (const g of VGROUPS) {
    const n = cnt[g[0]] || 0; if (!n) continue;
    const wd = n / tot * w;
    out += `<rect x="${x.toFixed(1)}" y="0" width="${Math.max(wd - 1, 0.5).toFixed(1)}" height="${h}" fill="${g[2]}"><title>${g[1]}: ${n}</title></rect>`;
    x += wd;
  }
  return `<svg width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" role="img" aria-label="claims by verdict">${out}</svg>`;
}
const legend = () => `<div class="legend">${VGROUPS.map(g => `<span><i style="background:${g[2]}"></i>${g[1]}</span>`).join("")}</div>`;

function paperRef(F, id) {
  const p = idx(F).paper[id];
  if (!p) return esc(id);
  return `${esc(p.first_author || id)}${p.year ? " " + esc(p.year) : ""}${p.journal ? ", <i>" + esc(p.journal) + "</i>" : ""}`;
}
function claimRow(F, c) {
  const n = (idx(F).ev[c.id] || []).filter(e => e.o && e.o !== "not_testable").length;
  return `<tr class="click" data-href="#/c/${F.id}/${enc(c.id)}"><td><a href="#/c/${F.id}/${enc(c.id)}">${esc(c.statement)}</a>
    <div class="small muted">${paperRef(F, c.paper)} · ${esc(c.id)}${c.species === "mouse" ? " · mouse model" : ""}</div></td>
    <td class="small">${esc(cellsOf(c).join(", ") || c.cell_types || "")}</td>
    <td class="small" style="white-space:nowrap">${dot(c.verdict)}${esc(c.verdict || "Untested")}<div class="muted">${esc(c.certainty ? c.certainty + " certainty" : "")}</div></td>
    <td class="n">${n || ""}</td></tr>`;
}
const claimTable = (F, list) => `<table><thead><tr><th>Claim</th><th>Cell types</th><th>Verdict</th><th class="n">Tests</th></tr></thead><tbody>${list.map(c => claimRow(F, c)).join("")}</tbody></table>`;
function sortClaims(list) {
  const o = {supported: 0, partly: 1, against: 2, inconclusive: 3, untested: 4};
  const ci = x => { const i = CERT.indexOf(x); return i < 0 ? 4 : i; };
  return list.slice().sort((a, b) => (o[vg(a.verdict)] - o[vg(b.verdict)]) || ci(a.certainty) - ci(b.certainty) ||
    String(a.id).localeCompare(String(b.id)));
}

// ---------- pages ----------
function home(S) {
  const P = S.portal, p = P.portal;
  let h = `<p class="kicker">${P.fields.length} fields · ${int(P.fields.reduce((a, f) => a + f.n_claims, 0))} published claims re-tested</p>
    <h1>${esc(p.headline)}</h1><p class="lead">${esc(p.lead)}</p>${legend()}`;
  for (const f of P.fields) {
    const s = f.stats || {};
    h += `<section class="field"><div><p class="kicker">${esc(f.tissue)}</p><h3><a href="#/f/${f.id}">${esc(f.name)}</a></h3>
      ${f.headline ? `<p>${esc(f.headline)}</p>` : ""}<p class="small muted">${esc(f.scope)}</p>
      <p class="links"><a href="#/f/${f.id}">Explore the claims</a><a href="${esc(f.atlas_url)}">Full field atlas ↗</a><a href="https://github.com/${esc(f.repo)}">Repository ↗</a></p></div>
      <div><div class="nums"><div><b>${int(s.papers)}</b><span>papers</span></div><div><b>${int(s.datasets)}</b><span>datasets</span></div>
      <div><b>${int(s.donors)}</b><span>donors</span></div><div><b>${int(f.n_claims)}</b><span>claims</span></div><div><b>${int(s.tested)}</b><span>re-tested</span></div></div>
      ${vbar(f.verdicts, 420, 14)}<p class="small muted">${VGROUPS.filter(g => f.verdicts[g[0]]).map(g => `${f.verdicts[g[0]]} ${g[1].toLowerCase()}`).join(" · ")}</p></div></section>`;
  }
  h += `<h2>The same cell types, three diseases</h2><p class="sub">Claims per cell type in each field, coloured by verdict. Mouse models are shown apart from human tissue and never pooled with it.</p>${cellTable(S, true)}
    <p class="small"><a href="#/cells">All cell types</a></p>
    <h2>Check it yourself</h2><p class="sub">Every claim has its own page with the quoted statement, the test in each dataset, the pinned code and data it came from, and a button to challenge the verdict in public. The claim stores can be downloaded or queried with SQL in the browser (<a href="#/data">Data</a>).</p>`;
  return h;
}

function cellCols(S) {
  const cols = [];
  for (const f of S.portal.fields) {
    for (const sp of ["human", "mouse"]) if (S.portal.cells.some(r => r.field === f.id && r.species === sp)) cols.push({f, sp});
  }
  return cols;
}
function cellTable(S, top) {
  const cols = cellCols(S), by = {};
  for (const r of S.portal.cells) (by[r.cell] = by[r.cell] || {})[r.field + "/" + r.species] = r;
  let cells = Object.keys(by).map(c => ({c, n: Object.values(by[c]).reduce((a, r) => a + r.n, 0), k: Object.keys(by[c]).length}));
  cells = cells.filter(x => !top || (x.k >= 2 && x.n >= 8)).sort((a, b) => b.k - a.k || b.n - a.n);
  const mx = Math.max(1, ...S.portal.cells.map(r => r.n));
  return `<table class="cellgrid"><thead><tr><th>Cell type</th>${cols.map(x => `<th>${esc(fieldLabel(x.f, x.sp))}</th>`).join("")}</tr></thead><tbody>${
    cells.map(x => `<tr><td><a href="#/cell/${enc(x.c)}">${esc(x.c)}</a></td>${cols.map(col => {
      const r = by[x.c][col.f.id + "/" + col.sp];
      return `<td>${r ? `<a href="#/cell/${enc(x.c)}">${vbar(r.v, Math.max(6, Math.round(130 * Math.sqrt(r.n / mx))), 9)}</a> <span class="small muted">${r.n}</span>` : ""}</td>`;
    }).join("")}</tr>`).join("")}</tbody></table>`;
}

function fieldPage(S, F, q) {
  const fd = F.field || {}, s = F.stats || {}, I = idx(F);
  let list = F.claims;
  if (q.v) list = list.filter(c => vg(c.verdict) === q.v);
  if (q.cert) list = list.filter(c => c.certainty === q.cert);
  if (q.cell) list = list.filter(c => cellsOf(c).includes(q.cell));
  if (q.sp) list = list.filter(c => c.species === q.sp);
  if (q.paper) list = list.filter(c => c.paper === q.paper);
  if (q.q) { const t = q.q.toLowerCase(); list = list.filter(c => (c.statement + " " + c.id + " " + (c.genes || "")).toLowerCase().includes(t)); }
  const cells = [...new Set(F.claims.flatMap(cellsOf))].sort();
  const sel = (k, opts, lab) => `<select data-filter="${k}" aria-label="${lab}"><option value="">${lab}</option>${opts.map(o => `<option value="${esc(o[0])}"${q[k] === o[0] ? " selected" : ""}>${esc(o[1])}</option>`).join("")}</select>`;
  const hasMouse = F.claims.some(c => c.species === "mouse");
  let h = `<p class="kicker">${esc(F.tissue)}</p><h1>${esc(fd.headline || F.name)}</h1><p class="lead">${esc(fd.lead || F.scope)}</p>
    <div class="nums" style="max-width:720px"><div><b>${int(s.papers)}</b><span>papers</span></div><div><b>${int(s.datasets)}</b><span>datasets</span></div>
    <div><b>${int(s.donors)}</b><span>donors</span></div><div><b>${int(F.claims.length)}</b><span>claims</span></div><div><b>${int(s.tested)}</b><span>re-tested</span></div></div>`;
  if (hasMouse) {
    for (const sp of ["human", "mouse"]) { const cl = F.claims.filter(c => c.species === sp); h += `<p class="small" style="margin:6px 0 2px">${sp === "human" ? "Human tissue" : "Mouse models"} · ${cl.length} claims</p>${vbar(counts(cl), 520, 12)}`; }
  } else h += vbar(counts(F.claims), 520, 14);
  h += legend() + `<p class="links small"><a href="${esc(F.atlas_url)}">Full field atlas ↗</a><a href="${treeUrl(F)}">Repository at ${short(F.commit)} ↗</a><a href="${fileUrl(F, "claims/RATING.md")}">Rating rules ↗</a>${F.engine ? `<a href="https://github.com/sergiomarco25/oktopy/releases/tag/v${esc(F.engine)}">Engine oktopy ${esc(F.engine)} ↗</a>` : ""}</p>`;
  const secs = (F.synthesis && F.synthesis.sections) || [];
  if (secs.length) {
    h += `<h2>What holds up</h2>`;
    for (const sc of secs.slice().sort((a, b) => a.order - b.order))
      h += `<h3>${esc(sc.title)}</h3><div class="prose">${String(sc.html || "").replace(/href="#statement\/([^"]+)"/g, (m, id) => `href="#/s/${F.id}/${id}"`)}</div>`;
  } else if (Object.keys(I.stm).length) {
    h += `<h2>Statements</h2><p class="sub">Conclusions over groups of claims.</p><table><thead><tr><th>Statement</th><th>Verdict</th><th class="n">Claims</th></tr></thead><tbody>${
      Object.values(I.stm).map(st => `<tr class="click" data-href="#/s/${F.id}/${enc(st.statement_id)}"><td><a href="#/s/${F.id}/${enc(st.statement_id)}">${esc(st.statement)}</a><div class="small muted">${esc(st.statement_id)}</div></td><td class="small">${esc(st.verdict || "")}${st.certainty ? `<div class="muted">${esc(st.certainty)} certainty</div>` : ""}</td><td class="n">${(I.members[st.statement_id] || []).length}</td></tr>`).join("")}</tbody></table>`;
  }
  h += `<h2 id="claims">Claims</h2><div class="filters">
    ${sel("v", VGROUPS.map(g => [g[0], g[1]]), "Any verdict")}${sel("cert", CERT.map(c => [c, c + " certainty"]), "Any certainty")}
    ${sel("cell", cells.map(c => [c, c]), "Any cell type")}${hasMouse ? sel("sp", [["human", "Human tissue"], ["mouse", "Mouse models"]], "Human and mouse") : ""}
    ${sel("paper", (F.papers || []).map(p => [p.id, `${p.first_author || p.id} ${p.year || ""}`]), "Any paper")}
    <input class="f" data-filter="q" placeholder="Words in the claim" value="${esc(q.q || "")}">
    <span>${list.length} of ${F.claims.length}</span>${Object.keys(q).some(k => q[k]) ? ` <a href="#/f/${F.id}">clear</a>` : ""}</div>
    ${claimTable(F, sortClaims(list))}`;
  h += `<h2>Datasets</h2><table><thead><tr><th>Dataset</th><th>Organism</th><th>Data</th><th class="n">Donors</th><th>Accession</th></tr></thead><tbody>${
    (F.datasets || []).map(d => `<tr><td>${esc(d.title || d.dataset)}<div class="small muted">${esc(d.dataset)}${d.year ? " · " + esc(d.year) : ""}${d.doi ? ` · <a href="https://doi.org/${esc(d.doi)}">doi ↗</a>` : ""}</div></td><td class="small">${esc(d.organism)}</td><td class="small">${esc(d.modality)}<div class="muted">${esc(d.regions)}</div></td><td class="n">${int(d.n_donors)}<div class="small muted">${esc(d.donors_by_disease)}</div></td><td class="small">${esc(d.accession)}<div class="muted">${esc(d.access)}</div></td></tr>`).join("")}</tbody></table>`;
  return h;
}

function forest(F, c, rows) {
  rows = rows.filter(e => e.effect != null && e.effect !== "" && !isNaN(+e.effect));
  if (!rows.length) return `<p class="small muted">No dataset gave an effect size for this claim.</p>`;
  rows = rows.slice().sort((a, b) => (a.role === "source" ? 0 : 1) - (b.role === "source" ? 0 : 1) || String(a.d).localeCompare(String(b.d)));
  const ci = e => { const z = +e.z, se = (z && isFinite(z)) ? Math.abs(+e.effect / z) : 0; return [+e.effect - 1.96 * se, +e.effect + 1.96 * se]; };
  const pooled = c.est != null && c.lo != null && c.hi != null;
  let m = 0;
  for (const e of rows) { const [lo, hi] = ci(e); m = Math.max(m, Math.abs(+e.effect), Math.min(Math.abs(lo), 4 * Math.abs(+e.effect) + 1), Math.min(Math.abs(hi), 4 * Math.abs(+e.effect) + 1)); }
  if (pooled) m = Math.max(m, Math.abs(c.lo), Math.abs(c.hi));
  m = m || 1;
  const W = 660, L = 230, R = 560, rh = 22, top = 22, n = rows.length + (pooled ? 1 : 0), H = top + n * rh + 26;
  const X = v => L + (Math.max(-m, Math.min(m, v)) + m) / (2 * m) * (R - L);
  const I = idx(F);
  let s = `<line x1="${X(0)}" x2="${X(0)}" y1="${top - 8}" y2="${H - 22}" stroke="var(--ink2)" stroke-dasharray="3 3"/>
    <text x="${L}" y="12">${esc(c.direction === "down" ? "lower in " + (c.case_group || "case") : c.direction === "up" ? "higher in " + (c.case_group || "case") : "effect")} →</text>`;
  rows.forEach((e, i) => {
    const y = top + i * rh + 11, [lo, hi] = ci(e), col = (OUTCOME[e.o] || OUTCOME.not_testable)[1], d = I.ds[e.d];
    s += `<text class="lab" x="0" y="${y + 4}"><title>${esc((d && d.label) || e.d)}</title>${esc(cut((d && d.label) || e.d, e.role === "source" ? 22 : 31))}${e.role === "source" ? " (source)" : ""}</text>
      <line x1="${X(lo)}" x2="${X(hi)}" y1="${y}" y2="${y}" stroke="${col}" stroke-width="2"/>
      <circle cx="${X(+e.effect)}" cy="${y}" r="4.5" fill="${col}"><title>${esc(e.d)}: effect ${num(e.effect)}, z ${num(e.z)}, p ${num(e.p, 3)}; ${esc((OUTCOME[e.o] || [e.o])[0])}</title></circle>
      <text x="${R + 12}" y="${y + 4}">${num(e.effect)}  ·  ${e.nc != null ? int(e.nc) + " vs " + int(e.nr) : ""}</text>`;
  });
  if (pooled) {
    const y = top + rows.length * rh + 11;
    s += `<text class="lab" x="0" y="${y + 4}">Pooled (${int(c.k_cohorts)} cohort${+c.k_cohorts === 1 ? "" : "s"})</text>
      <polygon points="${X(c.lo)},${y} ${X(c.est)},${y - 6} ${X(c.hi)},${y} ${X(c.est)},${y + 6}" fill="var(--ink)"/><text x="${R + 12}" y="${y + 4}">${num(c.est)} [${num(c.lo)}, ${num(c.hi)}]</text>`;
  }
  s += `<text x="${L}" y="${H - 6}">${num(-m, 1)}</text><text x="${X(0) - 3}" y="${H - 6}">0</text><text x="${R - 18}" y="${H - 6}">${num(m, 1)}</text><text x="${R + 12}" y="${top - 6}">effect · donors case vs ref</text>`;
  return `<svg viewBox="0 0 ${W + 120} ${H}" width="100%" style="max-width:${W + 120}px" role="img" aria-label="effect per dataset">${s}</svg>
    <div class="legend">${Object.keys(OUTCOME).filter(k => k !== "not_testable").map(k => `<span><i style="background:${OUTCOME[k][1]}"></i>${OUTCOME[k][0]}</span>`).join("")}<span>Lines: ±1.96·SE from effect and z, clipped to the axis</span></div>`;
}

function issueUrl(F, title, body) {
  return `https://github.com/${F.repo}/issues/new?template=question.yml&title=${enc(title)}&question=${enc(body)}`;
}

function claimPage(S, F, cid) {
  const I = idx(F), c = I.claim[cid];
  if (!c) return `<h1>Claim not found</h1><p>No claim <span class="mono">${esc(cid)}</span> in ${esc(F.name)} at ${short(F.commit)}. <a href="#/f/${F.id}">All claims of this field</a></p>`;
  const ev = I.ev[c.id] || [], tested = ev.filter(e => e.o && e.o !== "not_testable"), untest = ev.filter(e => !e.o || e.o === "not_testable");
  const p = I.paper[c.paper] || {};
  const genes = String(c.genes || "").split(/[;, ]+/).filter(Boolean);
  const stms = I.ofClaim[c.id] || [];
  const dss = [...new Set(tested.map(e => e.d))].map(d => I.ds[d]).filter(Boolean);
  const body = `Claim ${c.id} (${F.name}): ${c.statement}\nVerdict in the portal: ${c.verdict || "Untested"}${c.certainty ? ", " + c.certainty + " certainty" : ""} (repository ${F.repo} at ${short(F.commit)}).\n\nWhy I think the verdict should change, with evidence:\n`;
  let h = `<p class="kicker"><a href="#/f/${F.id}">${esc(F.name)}</a> · ${paperRef(F, c.paper)} · <span class="mono">${esc(c.id)}</span></p>
    <p class="statement">${esc(c.statement)}</p>
    ${c.quote ? `<blockquote>“${esc(c.quote)}”<div class="small muted" style="font-style:normal">${esc(c.location || "")}</div></blockquote>` : ""}
    <div class="verdict"><div><span>Verdict</span><b>${dot(c.verdict)}${esc(c.verdict || "Untested")}</b></div>
    <div><span>Certainty</span><b>${esc(c.certainty || "–")}</b></div><div><span>Datasets tested</span><b>${tested.length ? new Set(tested.map(e => e.d)).size : 0}</b></div>
    <div><span>Donors</span><b>${int(c.donors)}</b></div>${c.est != null ? `<div><span>Pooled effect [95% CI]</span><b>${num(c.est)} <small class="muted">[${num(c.lo)}, ${num(c.hi)}]</small></b></div>` : ""}</div>
    ${c.reasons ? `<p class="small" style="max-width:860px"><b>Why this certainty:</b> ${esc(c.reasons)}</p>` : ""}
    ${c.species === "mouse" ? `<p class="note">A mouse-model claim: tested only in mouse datasets of the same kind of model, never pooled with human tissue.</p>` : ""}
    ${c.caveats ? `<p class="note">${esc(c.caveats)}</p>` : ""}
    <div class="cols"><div><div class="box"><h3>The test in each dataset</h3>${forest(F, c, tested)}
    ${tested.length ? `<details><summary>Table of the ${tested.length} tests</summary><table><thead><tr><th>Dataset</th><th>Role</th><th>Outcome</th><th class="n">Effect</th><th class="n">z</th><th class="n">p</th><th class="n">Donors</th><th>Tested in</th></tr></thead><tbody>${
      tested.map(e => `<tr><td>${esc(e.d)}</td><td class="small">${esc(e.role)}</td><td class="small">${esc((OUTCOME[e.o] || [e.o])[0])}</td><td class="n">${num(e.effect)}</td><td class="n">${num(e.z)}</td><td class="n">${num(e.p, 3)}</td><td class="n">${e.nc != null ? int(e.nc) + " vs " + int(e.nr) : ""}</td><td class="small">${esc([e.reg, e.cls].filter(Boolean).join(" · "))}${e.note ? `<div class="muted">${esc(e.note)}</div>` : ""}</td></tr>`).join("")}</tbody></table></details>` : ""}
    ${untest.length ? `<details><summary>Not testable in ${untest.length} dataset${untest.length === 1 ? "" : "s"}, and why</summary><table><tbody>${untest.map(e => `<tr><td>${esc(e.d)}</td><td class="small">${esc(e.note || "no matching cells, region or comparison")}</td></tr>`).join("")}</tbody></table></details>` : ""}
    </div>${stms.length ? `<div class="box"><h3>Part of</h3>${stms.map(sid => { const st = I.stm[sid] || {}; return `<p><a href="#/s/${F.id}/${enc(sid)}">${esc(st.statement || sid)}</a> <span class="small muted">${esc(sid)}${st.verdict ? " · " + esc(st.verdict) : ""}</span></p>`; }).join("")}</div>` : ""}</div>
    <div><div class="box"><h3>What the paper claims</h3><dl>
      <dt>Cell types</dt><dd>${cellsOf(c).map(t => `<a href="#/cell/${enc(t)}">${esc(t)}</a>`).join(", ") || esc(c.cell_types || "all cells")}${c.cell_state ? ` · ${esc(c.cell_state)}` : ""}</dd>
      <dt>Comparison</dt><dd>${esc(c.case_group || "")}${c.reference_group ? " vs " + esc(c.reference_group) : ""}${c.comparison_raw && !c.case_group ? esc(c.comparison_raw) : ""}</dd>
      <dt>Region</dt><dd>${esc(c.regions || c.region_asserted || "")}</dd><dt>Organism</dt><dd>${esc(c.organisms || "")}</dd>
      <dt>Assay</dt><dd>${esc(c.assay || "")}</dd><dt>Kind</dt><dd>${esc(String(c.claim_type || "").replace(/_/g, " "))}${c.predicate ? " · " + esc(String(c.predicate).replace(/_/g, " ")) : ""}</dd>
      ${genes.length ? `<dt>Genes</dt><dd>${genes.slice(0, 40).map(g => `<a href="#/g/${enc(g)}"><i>${esc(g)}</i></a>`).join(", ")}${genes.length > 40 ? ` and ${genes.length - 40} more` : ""}</dd>` : ""}
      <dt>Paper</dt><dd>${esc(p.title || c.paper)}${p.doi ? ` <a href="https://doi.org/${esc(p.doi)}">doi ↗</a>` : ""}</dd></dl></div>
    <div class="box"><h3>Check it</h3><dl>
      <dt>Code and claims</dt><dd><a href="${treeUrl(F)}">${esc(F.repo)} @ ${short(F.commit)} ↗</a></dd>
      ${F.engine ? `<dt>Engine</dt><dd><a href="https://github.com/sergiomarco25/oktopy/releases/tag/v${esc(F.engine)}">oktopy ${esc(F.engine)} ↗</a></dd>` : ""}
      <dt>Rating rules</dt><dd><a href="${fileUrl(F, "claims/RATING.md")}">RATING.md ↗</a></dd>
      <dt>Data</dt><dd>${dss.length ? dss.map(d => `${esc(d.dataset)}: ${esc(d.accession || "")}`).join("<br>") : "–"}</dd></dl>
      <p class="small muted">To re-run: check out the repository at this commit, install its pinned requirements and follow its README; the inventory lists every download.</p>
      <a class="btn" href="${issueUrl(F, "[Question] Verdict of " + c.id, body)}">Challenge this verdict</a><a class="btn" href="${issueUrl(F, "[Question] " + c.id, `About claim ${c.id}: ${c.statement}\n\n`)}">Ask about this claim</a>
      <p class="small"><a href="${esc(F.atlas_url)}#claim/${enc(c.id)}">Open in the field atlas ↗</a></p></div></div></div>`;
  return h;
}

function statementPage(S, F, sid) {
  const I = idx(F), st = I.stm[sid];
  if (!st) return `<h1>Statement not found</h1><p><a href="#/f/${F.id}">Back to ${esc(F.name)}</a></p>`;
  const mem = (I.members[sid] || []).map(m => Object.assign({stance: m.stance}, I.claim[m.c] || {id: m.c, statement: m.c}));
  return `<p class="kicker"><a href="#/f/${F.id}">${esc(F.name)}</a> · statement <span class="mono">${esc(sid)}</span>${st.stratum_label ? " · " + esc(st.stratum_label) : ""}</p>
    <p class="statement">${esc(st.statement)}</p>
    <div class="verdict"><div><span>Verdict</span><b>${esc(st.verdict || "–")}</b></div>${st.certainty ? `<div><span>Certainty</span><b>${esc(st.certainty)}</b></div>` : ""}
    <div><span>Member claims</span><b>${mem.length}</b></div>${st.datasets != null ? `<div><span>Datasets</span><b>${int(st.datasets)}</b></div>` : ""}${st.tests != null ? `<div><span>Tests</span><b>${int(st.tests)}</b></div>` : ""}</div>
    ${st.note || st.our_evidence ? `<p class="prose">${esc(st.note || st.our_evidence)}</p>` : ""}${st.rule ? `<p class="small muted">${esc(st.rule)}</p>` : ""}
    <h2>Member claims</h2>${claimTable(F, sortClaims(mem.filter(m => m.paper)))}`;
}

function genePage(S, gene) {
  let h = `<p class="kicker">Gene</p><h1><i>${esc(gene)}</i></h1><p class="sub">Claims that name this gene, or use it in a gene set, in each field. Human and mouse symbols are matched without regard to case.</p>`, any = false;
  for (const id of FIELD_IDS) {
    const F = S.fields[id]; if (!F) continue;
    const I = idx(F), key = I.genes[gene.toLowerCase()];
    if (!key) continue;
    any = true;
    const [named, inSet] = F.gene_claims[key];
    h += `<h2>${esc(F.name)}</h2>`;
    if (named.length) h += `<h3>Named in ${named.length} claim${named.length === 1 ? "" : "s"}</h3>${claimTable(F, sortClaims(named.map(x => I.claim[x]).filter(Boolean)))}`;
    if (inSet.length) h += `<details><summary>In the gene set of ${inSet.length} more claim${inSet.length === 1 ? "" : "s"}</summary>${claimTable(F, sortClaims(inSet.map(x => I.claim[x]).filter(Boolean)))}</details>`;
  }
  return any ? h : h + `<p>No claim in any field names <i>${esc(gene)}</i>.</p>`;
}

function cellPage(S, cell) {
  let h = `<p class="kicker">Cell type</p><h1>${esc(cell)}</h1><p class="sub">Claims about this cell type in each field, human tissue and mouse models apart.</p>${legend()}`, any = false;
  for (const id of FIELD_IDS) {
    const F = S.fields[id]; if (!F) continue;
    for (const sp of ["human", "mouse"]) {
      const list = F.claims.filter(c => c.species === sp && cellsOf(c).includes(cell));
      if (!list.length) continue;
      any = true;
      h += `<h2>${esc(fieldLabel(F, sp))}</h2>${vbar(counts(list), 420, 12)}<p class="small muted">${list.length} claims</p>${claimTable(F, sortClaims(list))}`;
    }
  }
  return any ? h : h + `<p>No claims about ${esc(cell)}.</p>`;
}

function searchPage(S, q) {
  const t = String(q || "").trim().toLowerCase();
  if (!t) return `<h1>Search</h1><p>Type a gene, a cell type or words of a claim in the search box.</p>`;
  const toks = t.split(/\s+/);
  let h = `<p class="kicker">Search</p><h1>“${esc(q)}”</h1>`, n = 0;
  const geneHit = FIELD_IDS.some(id => S.fields[id] && idx(S.fields[id]).genes[t]);
  const cellHit = [...new Set(S.portal.cells.map(r => r.cell))].filter(c => c.toLowerCase().includes(t));
  if (geneHit || cellHit.length) h += `<p>${geneHit ? `Gene <a href="#/g/${enc(q.trim())}"><i>${esc(q.trim())}</i></a> across fields. ` : ""}${cellHit.map(c => `Cell type <a href="#/cell/${enc(c)}">${esc(c)}</a>`).join(" · ")}</p>`;
  for (const id of FIELD_IDS) {
    const F = S.fields[id]; if (!F) continue;
    const list = F.claims.filter(c => { const s = [c.statement, c.id, c.paper, c.cell_types, c.genes, c.subject, c.regions].join(" ").toLowerCase(); return toks.every(x => s.includes(x)); });
    if (!list.length) continue;
    n += list.length;
    h += `<h2>${esc(F.name)} <span class="small muted">${list.length}</span></h2>${claimTable(F, sortClaims(list).slice(0, 150))}${list.length > 150 ? `<p class="small muted">First 150 shown. <a href="#/f/${F.id}?q=${enc(q)}">All in the field</a></p>` : ""}`;
  }
  return n || geneHit || cellHit.length ? h : h + `<p>Nothing found.</p>`;
}

function changesPage(S) {
  const C = S.changes.changes || [], F = Object.fromEntries(S.portal.fields.map(f => [f.id, f]));
  let h = `<h1>Changes</h1><p class="sub">Each time a field is updated (its pinned commit moves), the verdict and certainty of every claim are compared with the last build. Claims are re-rated as datasets, tests and rating rules change; earlier verdicts stay readable in each repository's history.</p>`;
  if (!C.length) return h + `<p>No changes yet: this is the first recorded state (${S.changes.snapshots || 1} snapshot${S.changes.snapshots === 1 ? "" : "s"}). Changes appear here after the next field update.</p>`;
  for (const e of C) {
    h += `<h2>${esc(String(e.to).slice(0, 10))}</h2>`;
    for (const id of Object.keys(e.fields)) {
      const x = e.fields[id], f = F[id] || {name: id, repo: ""};
      h += `<h3>${esc(f.name)}</h3><p class="small">${x.pin_from && x.pin_to && x.pin_from !== x.pin_to ? `<a href="https://github.com/${esc(f.repo)}/compare/${esc(x.pin_from)}...${esc(x.pin_to)}">${short(x.pin_from)} → ${short(x.pin_to)} ↗</a> · ` : ""}${x.added.length} added · ${x.removed.length} removed · ${x.changed.length} re-rated</p>`;
      if (x.changed.length) h += `<table><thead><tr><th>Claim</th><th>Before</th><th>Now</th></tr></thead><tbody>${x.changed.map(r => `<tr><td><a href="#/c/${id}/${enc(r[0])}">${esc(r[0])}</a></td><td class="small">${dot(r[1][0])}${esc(r[1][0])}, ${esc(r[1][1] || "–")}</td><td class="small">${dot(r[2][0])}${esc(r[2][0])}, ${esc(r[2][1] || "–")}</td></tr>`).join("")}</tbody></table>`;
      if (x.added.length) h += `<details><summary>${x.added.length} new claims</summary><p class="small">${x.added.map(c => `<a href="#/c/${id}/${enc(c)}">${esc(c)}</a>`).join(" · ")}</p></details>`;
      if (x.removed.length) h += `<details><summary>${x.removed.length} claims removed</summary><p class="small mono">${x.removed.map(esc).join(" · ")}</p></details>`;
    }
  }
  return h;
}

function questionsPage(S) {
  const Q = S.questions || {items: []};
  let h = `<h1>Questions</h1><p class="sub">Anyone can ask the evidence base a question in public. Each is answered from the rated claims, or by a new donor-level analysis across the harmonised datasets that then enters the field as a rated finding.</p>`;
  for (const f of S.portal.fields) {
    const items = Q.items.filter(q => q.field === f.id);
    h += `<h2>${esc(f.name)}</h2><p><a class="btn" href="https://github.com/${esc(f.repo)}/issues/new?template=question.yml">Ask a question</a></p>`;
    h += items.length ? `<table><thead><tr><th>Question</th><th>Asked</th><th>Status</th></tr></thead><tbody>${items.map(q => `<tr><td><a href="${esc(q.url)}">${esc(q.title)}</a></td><td class="small">${esc(q.created)}</td><td class="small">${esc(q.state === "closed" ? "answered " + q.closed : "open")}${q.labels.filter(l => l !== "atlas-question").map(l => ` <span class="chip">${esc(l)}</span>`).join("")}</td></tr>`).join("")}</tbody></table>` : `<p class="small muted">No questions yet.</p>`;
  }
  if (Q.errors && Q.errors.length) h += `<p class="small muted">Not all questions could be read at build time; each repository's issue list has them all.</p>`;
  return h;
}

function dataPage(S) {
  let h = `<h1>Data</h1><p class="sub">Each field is pinned to one commit of its public repository. Files are served from that commit, so a link always gives the same bytes; the SHA-256 lets you check them.</p>`;
  for (const f of S.portal.fields) {
    const store = f.downloads.find(d => d.kind === "store");
    h += `<h2>${esc(f.name)}</h2><dl><dt>Repository</dt><dd><a href="https://github.com/${esc(f.repo)}/tree/${esc(f.commit)}">${esc(f.repo)} @ ${short(f.commit)} ↗</a></dd>
      ${f.engine ? `<dt>Engine</dt><dd><a href="https://github.com/sergiomarco25/oktopy/releases/tag/v${esc(f.engine)}">oktopy ${esc(f.engine)}</a></dd>` : ""}
      ${f.release && f.release.version ? `<dt>Release</dt><dd>${esc(f.release.version)}${f.release.date ? ", " + esc(f.release.date) : ""}${f.release.rating_version ? " · rating rules " + esc(f.release.rating_version) : ""}</dd>` : ""}
      <dt>Atlas built</dt><dd>${esc((f.info && f.info.built) || "")}</dd><dt>Licence</dt><dd><a href="https://github.com/${esc(f.repo)}/blob/${esc(f.commit)}/LICENSE-DATA.md">data CC BY 4.0</a>, <a href="https://github.com/${esc(f.repo)}/blob/${esc(f.commit)}/LICENSE">code Apache-2.0</a> · <a href="https://github.com/${esc(f.repo)}/blob/${esc(f.commit)}/CITATION.cff">how to cite</a></dd></dl>`;
    h += f.downloads.length ? `<table><thead><tr><th>File</th><th class="n">Size</th><th>SHA-256</th></tr></thead><tbody>${f.downloads.map(d => `<tr><td><a href="${esc(d.url)}">${esc(d.path)}</a></td><td class="n">${(d.bytes / 1e6).toFixed(d.bytes > 1e6 ? 1 : 3)} MB</td><td class="mono">${esc(d.sha256.slice(0, 16))}…</td></tr>`).join("")}</tbody></table>` : "";
    h += store ? `<p><a class="btn" href="https://lite.datasette.io/?url=${enc(store.url)}">Query the claim store with SQL ↗</a> <span class="small muted">Datasette Lite runs in your browser and loads its own code from a public CDN when opened.</span></p>`
      : `<p class="small muted">No claim store in this public commit yet; the claims are in the field atlas. The next release of this field adds it.</p>`;
  }
  h += `<h2>This portal</h2><p class="small">Built ${esc(S.portal.built)}${S.portal.portal_commit ? ` from <a href="https://github.com/${esc(S.portal.portal.repository)}/tree/${esc(S.portal.portal_commit)}">${short(S.portal.portal_commit)}</a>` : ""}. Source and the list of pinned fields: <a href="https://github.com/${esc(S.portal.portal.repository)}">${esc(S.portal.portal.repository)} ↗</a>.</p>`;
  return h;
}

function aboutPage(S) {
  return `<h1>About</h1><div class="prose">
  <p>Single-cell studies of disease tissue report many conclusions: a cell type expands, a gene goes up, a state appears. Few are re-tested in other datasets. This portal shows, for three fields, what happens when each published conclusion is written down as a structured claim and re-tested in its own data and in every other public dataset of the field.</p>
  <h3>How a claim is made and tested</h3>
  <p>Each claim is taken from a paper with its quote and location, and given a fixed form: subject, direction, comparison, cell type, region, organism. Every dataset is harmonised to shared cell classes and regions, and the claim is re-tested with donors (or animals) as the unit, not cells, in every dataset where its cells, region and comparison exist. The per-dataset results are combined in a meta-analysis.</p>
  <h3>Verdict and certainty</h3>
  <p>The verdict says whether the claim holds (supported, partly supported, inconclusive, contradicted, or untested where no dataset can test it). The certainty, from high to very low, says how far the verdict can be trusted: it is lowered for few datasets or donors, inconsistency between datasets, evidence from the source cohort only, and results that change with reasonable choices of method. The rules are in each field's RATING.md.</p>
  <h3>Species and models</h3>
  <p>Human tissue and mouse models are kept apart. A mouse claim is tested only in mouse data, and different models are not pooled.</p>
  <h3>What is here, and what is not</h3>
  <p>Here: claim statements and short quotes, ratings, per-dataset effect sizes, z and p values, and donor counts. Not here: cells, expression matrices, donor-level records or the full text of papers. Datasets that are not yet public are not included.</p>
  <h3>Challenge a verdict, ask a question</h3>
  <p>Every claim page has a button that opens a public issue in the field's repository. Questions are answered from the claims or by a new analysis, which then enters the field as a rated finding and shows up under <a href="#/changes">Changes</a>.</p>
  <h3>Updates</h3>
  <p>Fields are updated in releases. The portal pins each field to one commit and rebuilds when a pin moves; it records every claim's verdict at each update, so changes can be followed.</p>
  <h3>Privacy</h3>
  <p>This site sets no cookies, has no analytics and loads nothing from third parties: fonts are served from the site itself. It is hosted on GitHub Pages, which keeps its own server logs. Links to GitHub, DOIs and Datasette Lite leave the site.</p>
  <h3>Code</h3>
  <p>The engine is <a href="${esc(S.portal.portal.engine)}">oktopy</a> (Apache-2.0). Claims, ratings and other derived data are CC BY 4.0; see each field's repository for how to cite it.</p></div>`;
}

// ---------- router ----------
function render(S, hash) {
  if (!S.portal) return {need: ["portal"]};
  const {path, q} = parse(hash), [r, a, b] = path;
  const needF = ids => { const m = ids.filter(id => !S.fields[id]).map(id => "field:" + id); return m.length ? {need: m} : null; };
  const known = id => S.portal.fields.some(f => f.id === id);
  if (!r) return {html: home(S), title: ""};
  if (r === "f" || r === "c" || r === "s") {
    if (!known(a)) return {html: `<h1>Not found</h1><p>No field “${esc(a)}”. <a href="#/">Home</a></p>`, title: "Not found"};
    const n = needF([a]); if (n) return n;
    const F = S.fields[a];
    if (r === "f") return {html: fieldPage(S, F, q), title: F.name};
    if (r === "c") return {html: claimPage(S, F, b), title: b};
    return {html: statementPage(S, F, b), title: b};
  }
  const all = S.portal.fields.map(f => f.id);
  if (r === "g" || r === "cell" || r === "search") {
    const n = needF(all); if (n) return n;
    if (r === "g") return {html: genePage(S, a || ""), title: a};
    if (r === "cell") return {html: cellPage(S, a || ""), title: a};
    return {html: searchPage(S, q.q || ""), title: "Search"};
  }
  if (r === "cells") return {html: `<h1>Cell types</h1><p class="sub">Claims per cell type in each field, coloured by verdict; bar length grows with the number of claims. Mouse models apart from human tissue.</p>${legend()}${cellTable(S, false)}`, title: "Cell types"};
  if (r === "changes") return S.changes ? {html: changesPage(S), title: "Changes"} : {need: ["changes"]};
  if (r === "questions") return S.questions ? {html: questionsPage(S), title: "Questions"} : {need: ["questions"]};
  if (r === "data") return {html: dataPage(S), title: "Data"};
  if (r === "about") return {html: aboutPage(S), title: "About"};
  return {html: `<h1>Not found</h1><p><a href="#/">Home</a></p>`, title: "Not found"};
}

// ---------- browser ----------
if (typeof document !== "undefined") {
  const S = {fields: {}};
  const main = document.getElementById("main");
  const get = u => fetch(u).then(r => { if (!r.ok) throw new Error(u + ": " + r.status); return r.json(); });
  const load = k => k === "portal" ? get("data/portal.json").then(d => { S.portal = d; })
    : k === "changes" ? get("data/changes.json").then(d => { S.changes = d; })
    : k === "questions" ? get("data/questions.json").then(d => { S.questions = d; })
    : get(`data/${k.slice(6)}.json`).then(d => { S.fields[d.id] = d; });
  let lastPath = null;
  async function show() {
    const hash = location.hash || "#/";
    try {
      let out = render(S, hash);
      for (let i = 0; out.need && i < 4; i++) {
        main.innerHTML = `<p class="muted">Loading…</p>`;
        await Promise.all(out.need.map(load));
        out = render(S, hash);
      }
      main.innerHTML = out.html;
      document.title = (out.title ? out.title + " · " : "") + "Single-cell claims atlas";
      const p = parse(hash).path.join("/");
      for (const a of document.querySelectorAll("nav a")) a.classList.toggle("on", p === a.dataset.r || p.startsWith(a.dataset.r + "/") || (p.startsWith("c/") || p.startsWith("s/")) && a.dataset.r === "f/" + p.split("/")[1]);
      if (p !== lastPath) window.scrollTo(0, 0);
      lastPath = p;
      const b = document.getElementById("built");
      if (b && S.portal) b.textContent = "Built " + String(S.portal.built).slice(0, 10);
    } catch (e) {
      main.innerHTML = `<h1>Could not load</h1><p class="mono">${esc(e.message || e)}</p>`;
    }
  }
  window.addEventListener("hashchange", show);
  main.addEventListener("click", e => {
    const tr = e.target.closest("tr[data-href]");
    if (tr && !e.target.closest("a")) location.hash = tr.dataset.href;
  });
  const refilter = () => {
    const {path} = parse(location.hash), q = {};
    for (const el of main.querySelectorAll("[data-filter]")) q[el.dataset.filter] = el.value;
    history.replaceState(null, "", "#/" + path.map(enc).join("/") + qs(q));
    show();
  };
  main.addEventListener("change", e => { if (e.target.dataset && e.target.dataset.filter) refilter(); });
  main.addEventListener("keydown", e => { if (e.key === "Enter" && e.target.dataset && e.target.dataset.filter) refilter(); });
  document.getElementById("search").addEventListener("submit", e => {
    e.preventDefault();
    const v = document.getElementById("q").value.trim();
    if (v) location.hash = "#/search?q=" + enc(v);
  });
  show();
}
