'use strict';
// Survey results. Anonymous surveys follow three rules, enforced here on the server:
//  1. Nothing is shown for a group smaller than the survey's minimum (5 by default).
//  2. Results are grouped by ONE grouping question at a time, never two together.
//  3. If only one group is hidden, the next-smallest group is hidden too, so the hidden one
//     can't be worked out by subtracting the others from the total.
// Open comments are only shown for the whole survey (never by group) and only at the minimum size.
const C = require('../../public/survey-core');

const pct = (a, b) => (b ? a / b : null);
const round1 = v => (v == null ? null : Math.round(v * 1000) / 10);

function npsOf(values) {
  const v = values.filter(x => Number.isInteger(x));
  if (!v.length) return { n: 0, score: null };
  const pro = v.filter(x => x >= 9).length; const det = v.filter(x => x <= 6).length;
  return { n: v.length, score: Math.round((pro - det) / v.length * 100), promoters: round1(pro / v.length), passives: round1((v.length - pro - det) / v.length), detractors: round1(det / v.length) };
}
function agreeOf(values) {
  const scored = values.filter(x => Number.isInteger(x)); const extra = values.filter(x => x === 'x').length;
  const dist = [1, 2, 3, 4, 5].map(k => scored.filter(x => x === k).length);
  return { n: scored.length, extra, rate: round1(pct(dist[3] + dist[4], scored.length)), dist };
}
function countOf(q, values) {
  const counts = Object.fromEntries(q.options.map(o => [o, 0]));
  let n = 0;
  for (const v of values) { if (v == null) continue; n++; for (const x of (Array.isArray(v) ? v : [v])) if (x in counts) counts[x]++; }
  return { n, counts: q.options.map(o => ({ label: o, count: counts[o], pct: round1(pct(counts[o], n)) })) };
}

function summarize(q, rows, { openAllowed = true } = {}) {
  const vals = rows.map(r => r.answers[q.id]).filter(v => v !== undefined);
  const base = { id: q.id, type: q.type, text: q.text };
  switch (q.type) {
    case 'nps': return { ...base, ...npsOf(vals) };
    case 'agree': return { ...base, ...agreeOf(vals), extraLabel: q.extra || null };
    case 'scale': {
      const d = (q.labels || []).map((l, i) => vals.filter(x => x === i + 1).length);
      return { ...base, n: vals.length, labels: q.labels, low: q.low, high: q.high, dist: d, avg: vals.length ? Math.round(vals.reduce((s, x) => s + x, 0) / vals.length * 100) / 100 : null };
    }
    case 'single': case 'multi': case 'yesno': return { ...base, ...countOf(q, vals) };
    case 'open': return { ...base, n: vals.length, comments: openAllowed ? vals.map(C.maskDigits) : null };
    case 'grid': {
      if (q.scale) {
        return { ...base, n: vals.length, rows: q.rows.map((label, i) => { const xs = vals.map(v => v[i]).filter(Number.isInteger); return { label, n: xs.length, avg: xs.length ? Math.round(xs.reduce((s, x) => s + x, 0) / xs.length * 100) / 100 : null }; }) };
      }
      return { ...base, n: vals.length, cols: q.cols, rows: q.rows.map((label, i) => { const xs = vals.map(v => v[i]).filter(Number.isInteger); return { label, n: xs.length, counts: q.cols.map((c, k) => xs.filter(x => x === k).length), pcts: q.cols.map((c, k) => round1(pct(xs.filter(x => x === k).length, xs.length))) }; }) };
    }
    case 'selects': return { ...base, n: vals.length, fields: q.fields.map(f => ({ label: f.label, ...countOf(f, vals.map(v => v[f.key])) })) };
    case 'contact': return { ...base, n: vals.filter(v => v && v.consent).length, declined: vals.filter(v => v && v.declined).length };
    default: return base;
  }
}

// Grouping questions: { key: {label, get(answers) -> group label} }
function groupers(def) {
  const out = {};
  for (const q of C.allQuestions(def)) {
    if (q.group) out[q.group] = { label: q.text, options: q.options, get: a => a[q.id] };
    for (const f of q.fields || []) if (f.group) out[f.group] = { label: f.label, options: f.options, get: a => (a[q.id] || {})[f.key] };
  }
  return out;
}

// Split rows into groups for ONE grouping, hiding small groups (with secondary suppression).
function groupRows(def, rows, by, min) {
  const g = groupers(def)[by]; if (!g) return null;
  const labels = [...g.options, 'Not answered'];
  const groups = labels.map(label => ({ label, rows: rows.filter(r => (g.get(r.answers) || 'Not answered') === label) })).filter(x => x.rows.length || g.options.includes(x.label));
  for (const x of groups) x.hidden = x.rows.length < min;
  const hidden = groups.filter(x => x.hidden && x.rows.length > 0);
  const shown = groups.filter(x => !x.hidden);
  if (min > 1 && hidden.length === 1 && shown.length) shown.sort((a, b) => a.rows.length - b.rows.length)[0].hidden = true;
  return { by, label: g.label, groups };
}

function questionMap(def) { return Object.fromEntries(C.allQuestions(def).map(q => [q.id, q])); }

// ---------- Year-End Employee Survey ----------
function yearEnd(def, rows, ctx) {
  const Q = questionMap(def); const min = ctx.min;
  const n = rows.length; const locked = ctx.anonymous && n < min;
  const participation = ctx.participation;
  if (locked) return { locked: true, n, min, participation };
  const enps = npsOf(rows.map(r => r.answers.q1));
  const agrees = C.allQuestions(def).filter(q => q.type === 'agree').map(q => ({ id: q.id, text: q.text, num: ctx.nums[q.id], ...agreeOf(rows.map(r => r.answers[q.id]).filter(v => v !== undefined)) })).filter(a => a.n);
  const sorted = agrees.slice().sort((a, b) => b.rate - a.rate);
  const top = sorted.slice(0, 3).map(a => a.id); const bottom = sorted.slice(-3).map(a => a.id);
  const comments = ['q2', 'q25', 'q26', 'q27'].map(id => ({ id, num: ctx.nums[id], text: Q[id].text, comments: rows.map(r => r.answers[id]).filter(Boolean).map(C.maskDigits) }));
  const out = { n, min, enps, agrees: agrees.map(a => ({ ...a, top: top.includes(a.id), bottom: bottom.includes(a.id) })), participation, comments,
    others: ['q3', 'q16', 'q21', 'q24'].map(id => ({ num: ctx.nums[id], ...summarize(Q[id], rows) })) };
  if (ctx.by) {
    const g = groupRows(def, rows, ctx.by, min);
    if (g) out.grouped = { by: g.by, label: g.label, groups: g.groups.map(x => x.hidden ? { label: x.label, hidden: true } : { label: x.label, n: x.rows.length, enps: npsOf(x.rows.map(r => r.answers.q1)).score,
      agrees: agrees.map(a => ({ id: a.id, rate: agreeOf(x.rows.map(r => r.answers[a.id]).filter(v => v !== undefined)).rate })) }) };
  }
  return out;
}

// ---------- Customer Product Survey ----------
function customer(def, rows, ctx) {
  const Q = questionMap(def);
  const f = ctx.filters || {};
  const r2 = rows.filter(r => (!f.path || (f.path === 'personal' ? ['personal', 'both'].includes(r.path) : ['business', 'both'].includes(r.path)))
    && (!f.branch || r.branch === f.branch) && (!f.source || r.source === f.source) && (!f.month || String(r.submitted_on).slice(0, 7) === f.month));
  const aware = [];
  for (const [id, path] of [['p2', 'Personal'], ['b4', 'Business']]) {
    const s = summarize(Q[id], r2);
    for (const row of s.rows) if (row.n) aware.push({ product: row.label.split(',')[0], full: row.label, path, n: row.n, didnt: row.counts[2], pct: row.pcts[2], use: row.pcts[0] });
  }
  aware.sort((a, b) => b.pct - a.pct);
  const b5 = summarize(Q.b5, r2);
  return {
    n: r2.length, total: rows.length,
    paths: { personal: r2.filter(r => r.path === 'personal').length, business: r2.filter(r => r.path === 'business').length, both: r2.filter(r => r.path === 'both').length },
    aware,
    otherBanks: { n: b5.n, items: b5.counts.filter(c => c.label !== 'None').sort((a, b) => b.pct - a.pct) },
    nps: { personal: npsOf(r2.map(r => r.answers.p8)), business: npsOf(r2.map(r => r.answers.b7)) },
    usage: { personal: summarize(Q.p1, r2).counts.sort((a, b) => b.count - a.count), business: summarize(Q.b3, r2).counts.sort((a, b) => b.count - a.count) },
    reasons: summarize(Q.p4, r2), plans: summarize(Q.p6, r2), challenge: summarize(Q.b6, r2), howBank: summarize(Q.p5, r2),
    open: [summarize(Q.p7, r2), summarize(Q.b8, r2)],
    filterOptions: {
      branches: [...new Set(rows.map(r => r.branch).filter(Boolean))].sort(),
      sources: [...new Set(rows.map(r => r.source).filter(Boolean))].sort(),
      months: [...new Set(rows.map(r => String(r.submitted_on).slice(0, 7)))].sort()
    }
  };
}

// ---------- Frontline Product Survey ----------
function frontline(def, rows, ctx) {
  const Q = questionMap(def); const min = ctx.min; const n = rows.length;
  if (ctx.anonymous && n < min) return { locked: true, n, min };
  const markets = ['Permian Basin', 'Lubbock', 'DFW'];
  const byMarket = groupRows(def, rows, 'market', min);
  const cols = byMarket.groups.filter(g => markets.includes(g.label));
  const heat = Q.f1.rows.map((label, i) => {
    const avg = rs => { const xs = rs.map(r => (r.answers.f1 || {})[i]).filter(Number.isInteger); return xs.length ? Math.round(xs.reduce((s, x) => s + x, 0) / xs.length * 10) / 10 : null; };
    return { label, all: avg(rows), cells: cols.map(g => (g.hidden ? { hidden: true } : { avg: avg(g.rows) })) };
  });
  const asked = summarize(Q.f2, rows);
  const ideas = rows.filter(r => r.answers.f4).map(r => ({ rid: r.id, text: C.maskDigits(r.answers.f4), sent: (ctx.sentIdeas || []).includes(r.id) }));
  return { n, min, markets: cols.map(g => ({ label: g.label, hidden: g.hidden, n: g.hidden ? null : g.rows.length })), heat, low: 3, asked: { ...asked, top: asked.counts.slice().sort((a, b) => b.count - a.count)[0] },
    ideas, others: ['f3', 'f5', 'f6', 'f7', 'f8', 'f9'].map(id => ({ num: ctx.nums[id], ...summarize(Q[id], rows) })) };
}

module.exports = { npsOf, agreeOf, summarize, groupRows, groupers, yearEnd, customer, frontline };
