'use strict';
// Raffles with a live drawing, live from the preview's Raffle page (mockup v89).
// Rules (Eddie, Nov 15 2026):
//   - One live raffle at a time; new ones wait in "Up next" until the live one is closed and saved.
//   - Entries add up automatically from the app (no one enters by hand): 1 per volunteer hour, 1 per event attended,
//     1 per training completed, or 1 per person. Optional market limit; optional "leave Culture Committee members out".
//     Former (deactivated) employees are left out of the drum.
//   - The drawing is weighted by entries. A winner's other entries leave the drum, so no one wins twice.
//   - Each winner is saved the moment they're drawn (drawn at, by whom, their entries out of the drum). Closing the raffle
//     locks the record into Raffle history permanently; the winners record exports as a CSV.
const express = require('express');
const crypto = require('crypto');
const { q, one, many, tx, audit } = require('../db');
const A = require('../auth');
const { Bad, str, int, isoDate, oneOf, bool, today, toCsv } = require('../util');

const name = 'raffles';
const RULES = {
  hour: ['1 entry per volunteer hour', 'Logged hours in the entry period, including approved self-logged time'],
  event: ['1 entry per event attended', 'Each opportunity or CNB event they check in to'],
  training: ['1 entry per training completed', 'Product of the Month lessons and quizzes'],
  flat: ['1 entry per person', 'Everyone eligible gets one entry, no matter how much they did'],
  games: ['Game Day entries', 'Daily Five, scratch cards, 7-day streaks and monthly bingo on the Play page']
};

async function migrate(pool) {
  await pool.query(`CREATE TABLE IF NOT EXISTS raffles (
    id serial PRIMARY KEY,
    title text NOT NULL,
    prize text NOT NULL,
    prizes int NOT NULL DEFAULT 1 CHECK (prizes BETWEEN 1 AND 50),
    market_id int REFERENCES markets(id),
    start_date date NOT NULL,
    end_date date NOT NULL,
    draw_date date,
    rule text NOT NULL DEFAULT 'hour' CHECK (rule IN ('hour','event','training','flat')),
    no_committee boolean NOT NULL DEFAULT false,
    note text NOT NULL DEFAULT '',
    status text NOT NULL DEFAULT 'upcoming' CHECK (status IN ('upcoming','live','closed')),
    total_entries int,
    total_people int,
    created_by int REFERENCES employees(id),
    created_at timestamptz NOT NULL DEFAULT now(),
    closed_by int REFERENCES employees(id),
    closed_at timestamptz)`);
  // Game Day Drawing (Dec 14 2026): a raffle can draw from the Play page's Game Day entries.
  await pool.query(`ALTER TABLE raffles DROP CONSTRAINT IF EXISTS raffles_rule_check`);
  await pool.query(`ALTER TABLE raffles ADD CONSTRAINT raffles_rule_check CHECK (rule IN ('hour','event','training','flat','games'))`);
  await pool.query(`CREATE UNIQUE INDEX IF NOT EXISTS raffles_one_live ON raffles((true)) WHERE status='live'`);
  // Winners are copied as they were at the drawing (name, department, market), so the record never changes later.
  await pool.query(`CREATE TABLE IF NOT EXISTS raffle_winners (
    id serial PRIMARY KEY,
    raffle_id int NOT NULL REFERENCES raffles(id) ON DELETE CASCADE,
    place int NOT NULL,
    employee_id int REFERENCES employees(id),
    name text NOT NULL,
    department text,
    market text,
    entries int NOT NULL,
    pool int NOT NULL,
    people int NOT NULL,
    drawn_by int REFERENCES employees(id),
    drawn_by_name text,
    drawn_at timestamptz NOT NULL DEFAULT now(),
    UNIQUE (raffle_id, place),
    UNIQUE (raffle_id, employee_id))`);
}

// ---------- entries ----------
// Everyone eligible with their entry count for a raffle (0-entry people are left out of the drum).
// Demo sign-ins (employee numbers starting D-) never go in a real drum.
async function entries(r, { includeZero = false } = {}) {
  const from = String(r.start_date).slice(0, 10), to = String(r.end_date).slice(0, 10);
  const people = await many(`SELECT e.id, e.first_name, e.last_name, d.name AS department, m.name AS market, e.culture_committee
    FROM employees e JOIN markets m ON m.id=e.market_id LEFT JOIN departments d ON d.id=e.department_id
    WHERE e.active AND e.emp_no NOT LIKE 'D-%' AND ($1::int IS NULL OR e.market_id=$1) AND NOT ($2 AND e.culture_committee)`,
  [r.market_id || null, !!r.no_committee]);
  const count = {};
  if (r.rule === 'hour') {
    (await many(`SELECT employee_id, floor(sum(minutes)/60.0)::int AS n FROM hours WHERE status='approved' AND date BETWEEN $1 AND $2 GROUP BY employee_id`, [from, to]))
      .forEach(x => { count[x.employee_id] = x.n; });
  } else if (r.rule === 'event') {
    (await many(`SELECT employee_id, count(*)::int AS n FROM (
        SELECT employee_id FROM hours WHERE status='approved' AND date BETWEEN $1 AND $2
        UNION ALL SELECT employee_id FROM event_hours WHERE date BETWEEN $1 AND $2) x GROUP BY employee_id`, [from, to]))
      .forEach(x => { count[x.employee_id] = x.n; });
  } else if (r.rule === 'training') {
    // The training module provides training_raffle_entries (employee_id, at, entries) once it's live.
    if ((await one(`SELECT to_regclass('training_raffle_entries') AS t`)).t) {
      (await many(`SELECT employee_id, sum(entries)::int AS n FROM training_raffle_entries WHERE (at AT TIME ZONE 'America/Chicago')::date BETWEEN $1 AND $2 GROUP BY employee_id`, [from, to]))
        .forEach(x => { count[x.employee_id] = x.n; });
    }
  } else if (r.rule === 'games') {
    // The gameday module keeps game_entries (Daily Five, scratch cards, streaks, bingo).
    if ((await one(`SELECT to_regclass('game_entries') AS t`)).t) {
      (await many(`SELECT employee_id, sum(entries)::int AS n FROM game_entries WHERE (at AT TIME ZONE 'America/Chicago')::date BETWEEN $1 AND $2 GROUP BY employee_id`, [from, to]))
        .forEach(x => { count[x.employee_id] = x.n; });
    }
  } else {
    people.forEach(p => { count[p.id] = 1; });
  }
  return people.map(p => ({ id: p.id, name: `${p.first_name} ${p.last_name}`, department: p.department, market: p.market, n: count[p.id] || 0 }))
    .filter(p => includeZero || p.n > 0);
}
const range = r => {
  const f = (iso, y) => new Date(String(iso).slice(0, 10) + 'T12:00:00Z').toLocaleDateString('en-US', { month: 'short', day: 'numeric', ...(y ? { year: 'numeric' } : {}), timeZone: 'UTC' });
  return `${f(r.start_date)} – ${f(r.end_date, true)}`;
};
const ymd = d => (d ? String(d).slice(0, 10) : null);
const RAFFLE_SQL = `SELECT r.*, m.name AS market, c.first_name || ' ' || c.last_name AS closed_by_name FROM raffles r
  LEFT JOIN markets m ON m.id=r.market_id LEFT JOIN employees c ON c.id=r.closed_by`;
const winnersOf = id => many('SELECT * FROM raffle_winners WHERE raffle_id=$1 ORDER BY place', [id]);
const shape = (r, winners) => ({ id: r.id, title: r.title, prize: r.prize, prizes: r.prizes, market_id: r.market_id, market: r.market || 'All markets',
  start: ymd(r.start_date), end: ymd(r.end_date), draw: ymd(r.draw_date), range: range(r), rule: r.rule, ruleLabel: RULES[r.rule][0], ruleHint: RULES[r.rule][1],
  no_committee: r.no_committee, note: r.note, status: r.status, total_entries: r.total_entries, total_people: r.total_people,
  closed_at: r.closed_at, closed_by: r.closed_by_name || null,
  winners: (winners || []).map(w => ({ place: w.place, employee_id: w.employee_id, name: w.name, department: w.department, market: w.market, entries: w.entries, pool: w.pool, people: w.people, drawn_at: w.drawn_at, drawn_by: w.drawn_by_name })) });

const r = express.Router();
const signedIn = (req, res, next) => {
  if (!req.user) return res.status(401).json({ error: 'Please sign in.' });
  if (req.user.must_change) return res.status(403).json({ error: 'Please set a new password first.', mustChange: true });
  next();
};
// Who runs raffles is still open (Roles page); for now Administrators and the Culture Committee role.
const canManage = user => (user.roles || []).some(x => x === 'admin' || x === 'ccm');
const manage = (req, res, next) => signedIn(req, res, () => (canManage(req.user) ? next() : res.status(403).json({ error: "You don't have access to that." })));
async function perms(user) { return canManage(user) ? ['raffles.manage'] : []; }

// ================= employees =================
// The live raffle and my entries (or null). Shown on Home and the Raffle page.
r.get('/raffle', signedIn, async (req, res) => {
  const live = await one(RAFFLE_SQL + ` WHERE r.status='live'`);
  if (!live) return res.json({ raffle: null });
  const me = await one('SELECT market_id, culture_committee, active FROM employees WHERE id=$1', [req.user.id]);
  const eligible = me.active && (!live.market_id || live.market_id === me.market_id) && !(live.no_committee && me.culture_committee);
  const mine = eligible ? (await entries(live, { includeZero: true })).find(p => p.id === req.user.id) : null;
  const w = await winnersOf(live.id);
  res.json({ raffle: { ...shape(live, w.map(x => ({ ...x, employee_id: null }))), eligible, myEntries: mine ? mine.n : 0, iWon: w.some(x => x.employee_id === req.user.id) } });
});

// ================= presenting (TV, Zoom screen share) =================
// The drawing screen at /stage?show=raffle. The live raffle, its winners so far and a shuffled sample of names for the
// spinning reel. No one's entry count is shown on a shared screen. With no live raffle, it shows the next one up and the
// last finished drawing's winners.
async function stage() {
  const live = await one(RAFFLE_SQL + ` WHERE r.status='live'`);
  const pub = (x, w) => { const s = shape(x, w); s.winners = s.winners.map(({ employee_id, entries, pool, people, drawn_by, ...v }) => v); return s; };
  if (!live) {
    const next = await one(RAFFLE_SQL + ` WHERE r.status='upcoming' ORDER BY r.created_at LIMIT 1`);
    const last = await one(RAFFLE_SQL + ` WHERE r.status='closed' ORDER BY r.closed_at DESC LIMIT 1`);
    return { raffle: null, next: next ? pub(next) : null, last: last ? pub(last, await winnersOf(last.id)) : null };
  }
  const w = await winnersOf(live.id);
  const won = new Set(w.map(x => x.employee_id));
  const drum = (await entries(live)).filter(p => !won.has(p.id));
  const names = drum.map(p => p.name);
  for (let i = names.length - 1; i > 0; i--) { const j = crypto.randomInt(0, i + 1); [names[i], names[j]] = [names[j], names[i]]; }
  return { raffle: pub(live, w), entries: drum.reduce((a, p) => a + p.n, 0), people: drum.length, names: names.slice(0, 80) };
}
r.get('/raffle/stage', manage, async (req, res) => res.json({ ...(await stage()), canDraw: true }));

// ================= admin =================
r.get('/admin/raffles', manage, async (req, res) => {
  const rows = await many(RAFFLE_SQL + ` ORDER BY CASE r.status WHEN 'live' THEN 0 WHEN 'upcoming' THEN 1 ELSE 2 END, COALESCE(r.closed_at, r.created_at) DESC LIMIT 200`);
  const live = rows.find(x => x.status === 'live');
  let drum = null;
  if (live) {
    const w = await winnersOf(live.id);
    const won = new Set(w.map(x => x.employee_id));
    const ent = (await entries(live)).filter(p => !won.has(p.id)).sort((a, b) => b.n - a.n || a.name.localeCompare(b.name));
    drum = { raffle: shape(live, w), entries: ent, total: ent.reduce((a, p) => a + p.n, 0) };
  }
  const history = [];
  for (const x of rows.filter(y => y.status === 'closed')) history.push(shape(x, await winnersOf(x.id)));
  res.json({ live: drum, upcoming: rows.filter(x => x.status === 'upcoming').map(x => shape(x)), history, rules: RULES });
});

function readRaffle(b) {
  const d = {
    title: str(b.title, 'Raffle name', { max: 120 }),
    prize: str(b.prize, 'Prize', { max: 160 }),
    prizes: int(b.prizes == null ? 1 : b.prizes, 'Number of winners', { min: 1, max: 50 }),
    market_id: int(b.market_id, 'Who can enter', { min: 1, required: false }),
    start_date: isoDate(b.start, 'Entries count from'),
    end_date: isoDate(b.end, 'Through'),
    draw_date: isoDate(b.draw, 'Drawing date', { required: false }),
    rule: oneOf(b.rule || 'hour', 'How people earn entries', Object.keys(RULES)),
    no_committee: bool(b.no_committee),
    note: str(b.note, 'Note for employees', { max: 1000, required: false }) || ''
  };
  if (d.end_date < d.start_date) throw new Bad('The entry period ends before it starts.');
  if (d.draw_date && d.draw_date < d.end_date) throw new Bad('The drawing date is before entries close.');
  return d;
}
const COLS = ['title', 'prize', 'prizes', 'market_id', 'start_date', 'end_date', 'draw_date', 'rule', 'no_committee', 'note'];

// Preview counts for the New raffle form.
r.post('/admin/raffles/preview', manage, async (req, res) => {
  const d = readRaffle(req.body || {});
  const ent = await entries(d, { includeZero: true });
  res.json({ eligible: ent.length, total: ent.reduce((a, p) => a + p.n, 0) });
});

r.post('/admin/raffles', manage, async (req, res) => {
  const d = readRaffle(req.body || {});
  const hasLive = !!(await one(`SELECT 1 FROM raffles WHERE status='live'`));
  const row = await one(`INSERT INTO raffles (${COLS.join(',')}, status, created_by) VALUES (${COLS.map((c, i) => '$' + (i + 1)).join(',')}, $${COLS.length + 1}, $${COLS.length + 2}) RETURNING id, status`,
    [...COLS.map(c => d[c]), hasLive ? 'upcoming' : 'live', req.user.id]);
  await audit(req.user.id, 'raffle.create', `raffle:${row.id}`, { title: d.title, status: row.status });
  res.json(row);
});

async function load(id, status) {
  const x = await one(RAFFLE_SQL + ' WHERE r.id=$1', [int(id, 'id', { min: 1 })]);
  if (!x) throw new Bad('Not found.', 404);
  if (status && x.status !== status) throw new Bad(status === 'live' ? 'That raffle is not the live one.' : 'That raffle is closed.');
  return x;
}

// Upcoming raffles can still be edited or removed.
r.put('/admin/raffles/:id', manage, async (req, res) => {
  const x = await load(req.params.id);
  if (x.status === 'closed') throw new Bad('Records can\'t be edited after the raffle closes.');
  const d = readRaffle(req.body || {});
  if (x.status === 'live' && (await one('SELECT 1 FROM raffle_winners WHERE raffle_id=$1', [x.id]))) {
    // After the first winner, only the wording can change (entry rules and dates are locked).
    for (const c of ['prizes', 'market_id', 'start_date', 'end_date', 'rule', 'no_committee']) if (String(d[c] ?? '') !== String((c.endsWith('_date') ? ymd(x[c]) : x[c]) ?? '') && !(c === 'prizes' && d.prizes > x.prizes)) throw new Bad('Winners have been drawn, so the entry rules are locked.');
  }
  await q(`UPDATE raffles SET ${COLS.map((c, i) => `${c}=$${i + 2}`).join(', ')} WHERE id=$1`, [x.id, ...COLS.map(c => d[c])]);
  await audit(req.user.id, 'raffle.edit', `raffle:${x.id}`);
  res.json({ ok: true });
});
r.delete('/admin/raffles/:id', manage, async (req, res) => {
  const x = await load(req.params.id, 'upcoming');
  await q('DELETE FROM raffles WHERE id=$1', [x.id]);
  await audit(req.user.id, 'raffle.delete', `raffle:${x.id}`, { title: x.title });
  res.json({ ok: true });
});
r.post('/admin/raffles/:id/make-live', manage, async (req, res) => {
  const x = await load(req.params.id, 'upcoming');
  if (await one(`SELECT 1 FROM raffles WHERE status='live'`)) throw new Bad('Close the current raffle and save its record first. Then make the next one live.');
  await q(`UPDATE raffles SET status='live' WHERE id=$1`, [x.id]);
  await audit(req.user.id, 'raffle.live', `raffle:${x.id}`);
  res.json({ ok: true });
});

// Draw the next winner: weighted by entries, winners' other entries out of the drum. Saved right away.
r.post('/admin/raffles/:id/draw', manage, async (req, res) => {
  const id = int(req.params.id, 'id', { min: 1 });
  const me = await one('SELECT first_name, last_name FROM employees WHERE id=$1', [req.user.id]);
  const out = await tx(async c => {
    const x = (await c.query('SELECT * FROM raffles WHERE id=$1 FOR UPDATE', [id])).rows[0];
    if (!x) throw new Bad('Not found.', 404);
    if (x.status !== 'live') throw new Bad('That raffle is not the live one.');
    const w = (await c.query('SELECT employee_id FROM raffle_winners WHERE raffle_id=$1', [id])).rows;
    if (w.length >= x.prizes) throw new Bad('All prizes have been drawn.');
    const won = new Set(w.map(y => y.employee_id));
    const drum = (await entries(x)).filter(p => !won.has(p.id));
    const total = drum.reduce((a, p) => a + p.n, 0);
    if (!total) throw new Bad('Nobody has entries in the drum yet.');
    let pick = crypto.randomInt(0, total), win = null;
    for (const p of drum) { if (pick < p.n) { win = p; break; } pick -= p.n; }
    const row = (await c.query(`INSERT INTO raffle_winners (raffle_id, place, employee_id, name, department, market, entries, pool, people, drawn_by, drawn_by_name)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING *`,
    [id, w.length + 1, win.id, win.name, win.department, win.market, win.n, total, drum.length, req.user.id, `${me.first_name} ${me.last_name}`])).rows[0];
    return { winner: row, names: drum.map(p => p.name) };
  });
  await audit(req.user.id, 'raffle.draw', `raffle:${id}`, { place: out.winner.place, winner: out.winner.employee_id, entries: out.winner.entries, pool: out.winner.pool });
  res.json({ winner: { place: out.winner.place, name: out.winner.name, department: out.winner.department, market: out.winner.market, entries: out.winner.entries, pool: out.winner.pool, people: out.winner.people, drawn_at: out.winner.drawn_at, drawn_by: out.winner.drawn_by_name },
    names: out.names.slice(0, 60) });
});

r.post('/admin/raffles/:id/close', manage, async (req, res) => {
  const x = await load(req.params.id, 'live');
  const w = await winnersOf(x.id);
  if (!w.length) throw new Bad('Draw at least one winner before closing the raffle.');
  const ent = await entries(x);
  await q(`UPDATE raffles SET status='closed', closed_by=$2, closed_at=now(), total_entries=$3, total_people=$4 WHERE id=$1`,
    [x.id, req.user.id, ent.reduce((a, p) => a + p.n, 0), ent.length]);
  await audit(req.user.id, 'raffle.close', `raffle:${x.id}`, { winners: w.length });
  res.json({ ok: true });
});

// Winners record (CSV): raffle, period, prize, each winner with department, market, drawn at/by, entries and odds.
r.get('/admin/raffles/:id/export', manage, async (req, res) => {
  const x = await load(req.params.id);
  const w = await winnersOf(x.id);
  const me = await one('SELECT first_name, last_name FROM employees WHERE id=$1', [req.user.id]);
  const at = d => new Date(d).toLocaleString('en-US', { timeZone: 'America/Chicago', year: 'numeric', month: '2-digit', day: '2-digit', hour: 'numeric', minute: '2-digit' });
  const head = [['Raffle', x.title], ['Entry period', range(x)], ['Prize', x.prize], ['Status', x.status === 'closed' ? `Closed ${ymd(x.closed_at)} by ${x.closed_by_name}` : 'Open'],
    ['Exported', `${today()} by ${me.first_name} ${me.last_name}`], []];
  const csv = toCsv(['Place', 'Winner', 'Department', 'Market', 'Drawn at', 'Drawn by', 'Winner entries', 'Entries in drum', 'People in drum', 'Odds'],
    w.map(y => [y.place, y.name, y.department || '', y.market || '', at(y.drawn_at), y.drawn_by_name || '', y.entries, y.pool, y.people, (y.entries / y.pool * 100).toFixed(1) + '%']));
  const pre = head.map(row => row.map(v => /[",\n]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : v).join(',')).join('\r\n') + '\r\n';
  await audit(req.user.id, 'raffle.export', `raffle:${x.id}`);
  res.type('text/csv').set('Content-Disposition', `attachment; filename="${x.title.replace(/\W+/g, '-').toLowerCase()}-winners.csv"`).send(pre + csv);
});

module.exports = { name, migrate, router: r, perms, entries, RULES, stage };
