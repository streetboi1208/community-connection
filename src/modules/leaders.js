'use strict';
// Leaderboard and badges, live from the preview's Leaderboard screen (mockup v89). Rules (Eddie, Nov 15 2026):
//   - Categories: volunteer hours, events attended, training completed, Perfect 100s. Volunteer year = Jan 1 to Dec 31.
//   - Volunteer hours ranking only: employees never see hours, and the top 10 are "Secret volunteer" (names are not
//     even sent to the browser) until a main admin's reveal date and time (2026: Christmas party, Dec 8, 7:30 PM CT, so all of 2026 is open now; 2027: placeholder Dec 15, 2027).
//     Each person sees their own rank. After the reveal, and for past years, everyone sees names and totals.
//     Why: CNB gives a year-end award to the top volunteers by hours, and one "rock star" shouldn't discourage everyone.
//   - Events, training and Perfect 100s keep their numbers. Names always show (no hiding names).
//   - Main admins (Administrators) see hidden standings, set the reveal, and pull the hours report with CSV.
//   - Badges: Perfect 100 (first try), Rising star / On fire (volunteer milestones, numbers not shown), Event regular,
//     5 nonprofits, Lifelong learner.
const express = require('express');
const { q, one, many, setting } = require('../db');
const { Bad, int, today, toCsv } = require('../util');

const name = 'leaders';
const CATS = ['hrs', 'ev', 'tr', 'perf'];
const BADGES = [['💯', 'Perfect 100', '100% on a training quiz, first try'], ['⭐', 'Rising star', 'Reached your first volunteer milestone'], ['🔥', 'On fire', 'Reached the next volunteer milestone'],
  ['🎟️', 'Event regular', '6 or more events attended'], ['🤝', '5 nonprofits', 'Helped 5 different nonprofits'], ['🎓', 'Lifelong learner', '3 or more lessons completed']];
const MILESTONE = [10, 20]; // volunteer hours for Rising star / On fire

async function migrate(pool) {
  // Eddie's 2026 reveal: the Christmas party, Dec 8 at 7:30 PM Central.
  await pool.query(`INSERT INTO settings (key, value) VALUES ('lb_reveal', '{"2026":{"at":"2026-12-08T19:30","label":"Christmas party"}}') ON CONFLICT DO NOTHING`);
  // 2027 (Eddie, Dec 13 2026): no party date yet, so a placeholder of Dec 15, 2027. Admins change it on the leaderboard.
  await pool.query(`UPDATE settings SET value = value || '{"2027":{"at":"2027-12-15T00:00","label":"Placeholder until the Christmas party date is set"}}'::jsonb
    WHERE key='lb_reveal' AND NOT (value ? '2027')`);
}

const nowCentral = () => {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Chicago', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(new Date()).map(x => [x.type, x.value]));
  return `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}`;
};
async function reveals() { const v = await setting('lb_reveal', {}); return v && typeof v === 'object' ? v : {}; }
async function isRevealed(y) {
  const cur = Number(today().slice(0, 4));
  if (y < cur) return true;
  const r = (await reveals())[y];
  return !!(r && r.at && nowCentral() >= r.at);
}

function badges(x) {
  const b = [];
  if (x.perf >= 2) b.push(['💯', 'Perfect 100 x' + x.perf]); else if (x.perf) b.push(['💯', 'Perfect 100']);
  if (x.hrs >= MILESTONE[1]) b.push(['🔥', 'On fire']); else if (x.hrs >= MILESTONE[0]) b.push(['⭐', 'Rising star']);
  if (x.ev >= 6) b.push(['🎟️', 'Event regular']);
  if (x.np >= 5) b.push(['🤝', '5 nonprofits']);
  if (x.tr >= 3) b.push(['🎓', 'Lifelong learner']);
  return b;
}

// Everyone's totals for a year (active employees, not the demo sign-ins), optionally one market.
async function stats(year, marketId, { includeFormer = false } = {}) {
  const from = `${year}-01-01`, to = `${year}-12-31`;
  const ppl = await many(`SELECT e.id, e.first_name, e.last_name, e.market_id, e.active, m.name AS market, b.name AS branch, d.name AS department
      FROM employees e JOIN markets m ON m.id=e.market_id LEFT JOIN branches b ON b.id=e.branch_id LEFT JOIN departments d ON d.id=e.department_id
     WHERE e.emp_no NOT LIKE 'D-%' AND ($1::boolean OR e.active) AND ($2::int IS NULL OR e.market_id=$2)`, [includeFormer, marketId || null]);
  const by = new Map(ppl.map(p => [p.id, { ...p, name: p.first_name + ' ' + p.last_name, hrs: 0, ev: 0, np: 0, tr: 0, perf: 0 }]));
  for (const h of await many(`SELECT h.employee_id, sum(h.minutes)::int AS m, count(DISTINCT COALESCE(n.id::text, lower(h.org_name)))::int AS np
      FROM hours h LEFT JOIN opportunities o ON o.id=h.opp_id LEFT JOIN nonprofits n ON n.id=o.nonprofit_id
     WHERE h.status='approved' AND h.date BETWEEN $1 AND $2 GROUP BY h.employee_id`, [from, to])) {
    const x = by.get(h.employee_id); if (x) { x.hrs = Math.round(h.m / 60 * 100) / 100; x.np = h.np; }
  }
  for (const e of await many(`SELECT employee_id, count(*)::int AS n FROM event_hours WHERE date BETWEEN $1 AND $2 GROUP BY employee_id`, [from, to])) {
    const x = by.get(e.employee_id); if (x) x.ev = e.n;
  }
  if ((await one(`SELECT to_regclass('training_completions') AS t`)).t) {
    for (const t of await many(`SELECT employee_id, count(*)::int AS n, count(*) FILTER (WHERE score=100 AND tries=1)::int AS p FROM training_completions WHERE date BETWEEN $1 AND $2 GROUP BY employee_id`, [from, to])) {
      const x = by.get(t.employee_id); if (x) { x.tr = t.n; x.perf = t.p; }
    }
  }
  return [...by.values()];
}
const rank = (list, k) => list.filter(x => x[k] > 0).sort((a, b) => b[k] - a[k] || b.hrs - a.hrs || a.name.localeCompare(b.name));
const initials = n => n.split(' ').map(w => w[0]).join('').slice(0, 2).toUpperCase();

const r = express.Router();
const signedIn = (req, res, next) => {
  if (!req.user) return res.status(401).json({ error: 'Please sign in.' });
  if (req.user.must_change) return res.status(403).json({ error: 'Please set a new password first.', mustChange: true });
  next();
};
const isMain = u => (u.roles || []).includes('admin');
const main = (req, res, next) => signedIn(req, res, () => (isMain(req.user) ? next() : res.status(403).json({ error: 'Only main admins can do that.' })));
async function perms(user) { return isMain(user) ? ['leaders.main'] : []; }

async function years() {
  const cur = Number(today().slice(0, 4));
  const ys = (await many(`SELECT DISTINCT to_char(date,'YYYY')::int AS y FROM hours WHERE status='approved' UNION SELECT DISTINCT to_char(date,'YYYY')::int FROM event_hours`)).map(x => x.y).filter(y => y <= cur);
  return [...new Set([cur, ...ys])].sort((a, b) => b - a).slice(0, 6);
}

// The board. Before the reveal, the volunteer-hours list sends no hours to anyone but main admins, and no names for the top 10.
r.get('/leaders', signedIn, async (req, res) => {
  const cur = Number(today().slice(0, 4));
  const year = req.query.year ? int(req.query.year, 'Year', { min: 2000, max: cur }) : cur;
  const k = CATS.includes(req.query.k) ? req.query.k : 'hrs';
  const me = await one('SELECT id, market_id FROM employees WHERE id=$1', [req.user.id]);
  const all = req.query.scope === 'all';
  const marketId = all ? null : me.market_id;
  const list = await stats(year, marketId);
  const revealed = await isRevealed(year);
  const asEmployee = req.query.view === 'employee';
  const secret = k === 'hrs' && !revealed && (!isMain(req.user) || asEmployee);
  const L = rank(list, k);
  const meI = L.findIndex(x => x.id === me.id);
  const mine = list.find(x => x.id === me.id) || null;
  const row = (x, i) => {
    const hid = secret && i < 10 && x.id !== me.id;
    if (hid) return { rank: i + 1, secret: true };
    return { rank: i + 1, me: x.id === me.id, name: x.name, initials: initials(x.name), branch: x.branch, department: x.department, market: x.market,
      value: secret ? null : x[k], badges: badges(x).map(b => b[0] + '|' + b[1]) };
  };
  let behind = null;
  if (!secret && meI > 0) behind = { rank: meI, gap: Math.round((L[meI - 1][k] - L[meI][k]) * 100) / 100 };
  const rv = (await reveals())[year] || null;
  res.json({ year, years: await years(), k, scope: all ? 'all' : 'market', market: all ? null : (await one('SELECT name FROM markets WHERE id=$1', [me.market_id])).name,
    secret, revealed, reveal: rv, main: isMain(req.user), rows: L.slice(0, 20).map(row), total: L.length,
    me: mine ? { rank: meI >= 0 ? meI + 1 : null, value: secret ? null : mine[k], behind, badges: badges(mine).map(b => b[0] + '|' + b[1]) } : null,
    badgeKey: BADGES });
});

// ---------- main admins ----------
r.get('/admin/leaders', main, async (req, res) => {
  const cur = Number(today().slice(0, 4));
  const yq = req.query.year || String(cur);
  const sort = ['hrs', 'ev', 'np', 'tr', 'name', 'market'].includes(req.query.sort) ? req.query.sort : 'hrs';
  const marketId = req.query.market ? int(req.query.market, 'market', { min: 1 }) : null;
  const ys = await years();
  let rows;
  if (yq === 'all') {
    const acc = new Map();
    for (const y of ys) for (const x of await stats(y, marketId, { includeFormer: true })) {
      const a = acc.get(x.id) || { ...x, hrs: 0, ev: 0, np: 0, tr: 0, perf: 0 };
      a.hrs = Math.round((a.hrs + x.hrs) * 100) / 100; a.ev += x.ev; a.np = Math.max(a.np, x.np); a.tr += x.tr; a.perf += x.perf; acc.set(x.id, a);
    }
    rows = [...acc.values()];
  } else rows = await stats(int(yq, 'Year', { min: 2000, max: cur }), marketId, { includeFormer: Number(yq) < cur });
  rows = rows.filter(x => x.hrs || x.ev || x.tr);
  rows.sort((a, b) => (sort === 'name' ? a.name.localeCompare(b.name) : sort === 'market' ? a.market.localeCompare(b.market) || b.hrs - a.hrs : b[sort] - a[sort] || a.name.localeCompare(b.name)));
  const out = rows.map(x => ({ id: x.id, name: x.name, active: x.active, market: x.market, branch: x.branch, department: x.department, hrs: x.hrs, ev: x.ev, np: x.np, tr: x.tr }));
  if (req.query.csv) {
    return res.type('text/csv').set('Content-Disposition', `attachment; filename="volunteer-hours-${yq}.csv"`)
      .send(toCsv(['Rank', 'Employee', 'Active', 'Market', 'Branch', 'Department', 'Volunteer hours', 'Events', 'Nonprofits', 'Training'], out.map((x, i) => [i + 1, x.name, x.active ? 'Yes' : 'No', x.market, x.branch || '', x.department || '', x.hrs, x.ev, x.np, x.tr])));
  }
  res.json({ year: yq, years: ys, sort, rows: out, reveal: (await reveals())[cur] || null, revealed: await isRevealed(cur), current: cur, now: nowCentral(),
    markets: await many('SELECT id, name FROM markets ORDER BY id') });
});
r.put('/admin/leaders/reveal', main, async (req, res) => {
  const cur = Number(today().slice(0, 4));
  const year = int(req.body.year || cur, 'Year', { min: cur, max: cur + 1 });
  const at = req.body.at ? String(req.body.at) : '';
  if (at && !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(at)) throw new Bad('Pick a reveal date and time.');
  if (at && at.slice(0, 4) !== String(year)) throw new Bad(`The reveal has to be in ${year}.`);
  const label = String(req.body.label || '').trim().slice(0, 60);
  const all = await reveals();
  if (at) all[year] = { at, label }; else delete all[year];
  await q(`INSERT INTO settings (key, value) VALUES ('lb_reveal', $1) ON CONFLICT (key) DO UPDATE SET value=EXCLUDED.value`, [JSON.stringify(all)]);
  const { audit } = require('../db');
  await audit(req.user.id, 'leaders.reveal', 'settings:lb_reveal', { year, at, label });
  res.json({ ok: true, reveal: all[year] || null });
});

module.exports = { name, migrate, router: r, perms, badges, stats, isRevealed, BADGES };
