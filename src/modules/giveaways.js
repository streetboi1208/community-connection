'use strict';
// Giveaway boards (Eddie, Dec 13 2026): e.g. the 50-hour club shirt giveaway. Employees with 50+ approved volunteer
// hours in the year qualify automatically. Admins set shirt stock by size, drop each person into a size bucket, and
// mark shirts handed out. The board keeps a live count of what's left per size and refuses to over-assign a size.
// Who: Administrators and the Culture Committee, who hand out the shirts (Eddie, Dec 15 2026: not Marketing).
// Employees only see the names at #/club (no sizes).
const express = require('express');
const { q, one, many, tx, audit } = require('../db');
const { Bad, str, int, today, toCsv } = require('../util');

const name = 'giveaways';
// Shirts come in women's and men's cuts (Eddie, Dec 13 2026).
const BASE = ['XS', 'S', 'M', 'L', 'XL', '2XL', '3XL'];  // sizes that existed before 4XL
const CUT = require('../sizes').ADULT;               // XS to 4XL (4XL added Dec 15 2026)
const SIZES = [...CUT.map(z => "Women's " + z), ...CUT.map(z => "Men's " + z)];
// Eddie's shirt count on hand, Dec 13 2026. New boards start with it; edit under "Set stock".
const START_STOCK = { "Women's XS": 5, "Women's S": 2, "Women's M": 2, "Women's L": 3, "Women's XL": 3, "Women's 2XL": 1,
  "Men's S": 3, "Men's M": 2, "Men's L": 7, "Men's XL": 3, "Men's 2XL": 2 };
const HAS = '__has'; // the "Already has a shirt" column

async function migrate(pool) {
  await pool.query(`CREATE TABLE IF NOT EXISTS giveaways (
    id serial PRIMARY KEY,
    title text NOT NULL,
    year int NOT NULL,
    min_hours numeric(6,2) NOT NULL DEFAULT 50,
    item text NOT NULL DEFAULT 'Shirt',
    closed_at timestamptz,
    created_by int REFERENCES employees(id),
    created_at timestamptz NOT NULL DEFAULT now())`);
  await pool.query(`CREATE TABLE IF NOT EXISTS giveaway_stock (
    giveaway_id int NOT NULL REFERENCES giveaways(id) ON DELETE CASCADE,
    size text NOT NULL,
    qty int NOT NULL DEFAULT 0 CHECK (qty >= 0),
    sort int NOT NULL DEFAULT 0,
    PRIMARY KEY (giveaway_id, size))`);
  await pool.query(`CREATE TABLE IF NOT EXISTS giveaway_people (
    giveaway_id int NOT NULL REFERENCES giveaways(id) ON DELETE CASCADE,
    employee_id int NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
    size text,
    given_at timestamptz,
    given_by int REFERENCES employees(id),
    updated_by int REFERENCES employees(id),
    updated_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (giveaway_id, employee_id))`);
  // Already has a shirt: null = default (Culture Committee members already have one), true/false = set by an admin.
  await pool.query('ALTER TABLE giveaway_people ADD COLUMN IF NOT EXISTS has_shirt boolean');
  // Boards made before cuts existed: add the women's/men's sizes once (with the starting count) and drop
  // old plain sizes that are empty.
  for (const g of (await pool.query(`SELECT id FROM giveaways g WHERE NOT EXISTS (SELECT 1 FROM giveaway_stock s WHERE s.giveaway_id=g.id AND s.size LIKE 'Men''s %')`)).rows) {
    for (const [i, z] of SIZES.entries()) await pool.query('INSERT INTO giveaway_stock (giveaway_id, size, qty, sort) VALUES ($1,$2,$3,$4) ON CONFLICT DO NOTHING', [g.id, z, START_STOCK[z] || 0, 100 + i]);
    await pool.query(`DELETE FROM giveaway_stock s WHERE s.giveaway_id=$1 AND s.size = ANY($2::text[])
      AND NOT EXISTS (SELECT 1 FROM giveaway_people p WHERE p.giveaway_id=s.giveaway_id AND p.size=s.size)`, [g.id, BASE]);
  }
  // 4XL (Dec 15 2026): add the new sizes to boards that don't have them (0 on hand) and keep sizes in order.
  for (const [i, z] of SIZES.entries()) {
    await pool.query(`INSERT INTO giveaway_stock (giveaway_id, size, qty, sort) SELECT g.id, $1, 0, $2 FROM giveaways g
      WHERE EXISTS (SELECT 1 FROM giveaway_stock s WHERE s.giveaway_id=g.id AND s.size LIKE 'Men''s %') ON CONFLICT DO NOTHING`, [z, 100 + i]);
    await pool.query(`UPDATE giveaway_stock SET sort=$2 WHERE size=$1 AND sort <> $2`, [z, 100 + i]);
  }
  // 50-Hour Club wall of fame: one row per person per year they made it. Never deleted.
  await pool.query(`CREATE TABLE IF NOT EXISTS club_members (
    employee_id int NOT NULL REFERENCES employees(id),
    year int NOT NULL,
    joined_on date NOT NULL,
    name text NOT NULL,
    market text,
    department text,
    created_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (employee_id, year))`);
}

const allowed = user => !!user && ((user.roles || []).includes('admin') || (user.roles || []).includes('ccm'));
async function perms(user) { return allowed(user) ? ['giveaways.manage'] : []; }
const r = express.Router();

// Employee view (Eddie, Dec 13 2026): everyone sees WHO made the club, names and market only.
// No shirt sizes, hours or stock here; those stay on the admin board.
r.get('/club', async (req, res) => {
  if (!req.user) return res.status(401).json({ error: 'Please sign in.' });
  const year = Number(today().slice(0, 4));
  const g = await one(`SELECT id, title, year, min_hours FROM giveaways WHERE year=$1 ORDER BY closed_at IS NOT NULL, id DESC LIMIT 1`, [year]);
  const min = g ? Number(g.min_hours) : 50;
  const people = await many(`WITH h AS (SELECT employee_id, sum(minutes)::numeric / 60 AS hrs FROM hours WHERE status='approved' AND date BETWEEN $1 AND $2 GROUP BY employee_id)
    SELECT e.id, e.first_name || ' ' || e.last_name AS name, m.name AS market
    FROM employees e JOIN markets m ON m.id=e.market_id LEFT JOIN h ON h.employee_id=e.id
    WHERE e.emp_no NOT LIKE 'D-%' AND ((e.active AND COALESCE(h.hrs, 0) >= $3)
      OR ($4::int IS NOT NULL AND EXISTS (SELECT 1 FROM giveaway_people p WHERE p.giveaway_id=$4 AND p.employee_id=e.id)))
    ORDER BY e.first_name, e.last_name`, [`${year}-01-01`, `${year}-12-31`, min, g ? g.id : null]);
  res.json({ year, min_hours: min, title: `${year} 50-Hour Club`, meIn: people.some(p => p.id === req.user.id),
    people: people.map(p => ({ name: p.name, market: p.market, me: p.id === req.user.id })) });
});

// ---------- 50-Hour Club wall of fame (Eddie, Dec 15 2026) ----------
// People can make the club every year, but each person is recognized once per year: the day their approved volunteer
// hours for that year reach 50. Each induction is saved for good (name, market and department as they were), so the
// wall only ever grows, even if hours are edited later or the person leaves CNB.
const CLUB_HOURS = 50;
let lastSync = 0;
async function syncClub(force) {
  if (!force && Date.now() - lastSync < 30000) return 0;
  lastSync = Date.now();
  const r = await q(`WITH d AS (SELECT employee_id, date_part('year', date)::int AS y, date, sum(minutes) AS m FROM hours WHERE status='approved' GROUP BY 1, 2, 3),
      c AS (SELECT employee_id, y, date, sum(m) OVER (PARTITION BY employee_id, y ORDER BY date) AS cum FROM d),
      j AS (SELECT employee_id, y, min(date) AS joined FROM c WHERE cum >= $1 * 60 GROUP BY 1, 2)
    INSERT INTO club_members (employee_id, year, joined_on, name, market, department)
    SELECT j.employee_id, j.y, j.joined, e.first_name || ' ' || e.last_name, m.name, dp.name
    FROM j JOIN employees e ON e.id=j.employee_id LEFT JOIN markets m ON m.id=e.market_id LEFT JOIN departments dp ON dp.id=e.department_id
    WHERE e.emp_no NOT LIKE 'D-%' AND j.y <= $2
    ON CONFLICT (employee_id, year) DO NOTHING`, [CLUB_HOURS, Number(today().slice(0, 4))]);
  return r.rowCount;
}
// The wall (Eddie, Dec 15 2026): each person is listed once, under the first year they made the club, with a badge
// beside their name for every later year they made it again. Years are newest first, people in the order they joined.
async function wall({ market } = {}) {
  await syncClub();
  const rows = await many(`SELECT c.employee_id AS id, c.year, to_char(c.joined_on, 'YYYY-MM-DD') AS joined_on, c.market, c.department,
      COALESCE(NULLIF(trim(e.first_name || ' ' || e.last_name), ''), c.name) AS name
    FROM club_members c LEFT JOIN employees e ON e.id=c.employee_id
    WHERE ($1::text IS NULL OR c.market=$1) ORDER BY c.year DESC, c.joined_on, name`, [market || null]);
  const byPerson = new Map();
  for (const x of rows) {
    const p = byPerson.get(x.id) || { id: x.id, name: x.name, market: x.market, years: [] };
    p.years.push(x.year); byPerson.set(x.id, p);
  }
  for (const p of byPerson.values()) p.years.sort((a, b) => a - b);
  const allTime = [...byPerson.values()].map(p => ({ ...p, since: p.years[0] }))
    .sort((a, b) => b.years.length - a.years.length || a.since - b.since || a.name.localeCompare(b.name));
  const yearsList = [...new Set(rows.map(x => x.year))];
  const years = yearsList.map(y => {
    const inYear = rows.filter(x => x.year === y);
    const first = inYear.filter(x => byPerson.get(x.id).years[0] === y);
    return { year: y, returning: inYear.length - first.length,
      members: first.map(x => ({ id: x.id, name: x.name, market: x.market, department: x.department, joined_on: x.joined_on,
        badges: byPerson.get(x.id).years.filter(v => v > y) })) };
  }).filter(y => y.members.length);
  return { min_hours: CLUB_HOURS, year: Number(today().slice(0, 4)), years, allTime, total: allTime.length };
}
const strip = w => ({ ...w, years: w.years.map(y => ({ ...y, members: y.members.map(({ id, ...m }) => m) })), allTime: w.allTime.map(({ id, ...p }) => p) });
r.get('/club/wall', async (req, res) => {
  if (!req.user) return res.status(401).json({ error: 'Please sign in.' });
  const w = await wall();
  res.json({ ...strip(w), me: w.allTime.find(p => p.id === req.user.id) ? w.allTime.find(p => p.id === req.user.id).years : [] });
});

const gate = (req, res, next) => {
  if (!req.user) return res.status(401).json({ error: 'Please sign in.' });
  if (!allowed(req.user)) return res.status(403).json({ error: 'Administrators and the Culture Committee run giveaways.' });
  next();
};
r.use('/giveaways', gate);

async function getG(id) {
  const g = await one('SELECT * FROM giveaways WHERE id=$1', [id]);
  if (!g) throw new Bad('That giveaway was not found.', 404);
  return g;
}
// Everyone who qualifies (approved volunteer hours in the year at or above the bar), plus anyone already sorted.
async function board(g) {
  const from = `${g.year}-01-01`, to = `${g.year}-12-31`;
  const people = await many(`WITH h AS (SELECT employee_id, sum(minutes)::numeric / 60 AS hrs FROM hours WHERE status='approved' AND date BETWEEN $1 AND $2 GROUP BY employee_id)
    SELECT e.id, e.first_name || ' ' || e.last_name AS name, e.shirt_size AS profile_size, m.name AS market, d.name AS department, e.active,
      e.culture_committee AS cc, COALESCE(p.has_shirt, e.culture_committee AND p.size IS NULL) AS has_shirt,
      round(COALESCE(h.hrs, 0), 2)::float AS hours, p.size, p.given_at IS NOT NULL AS given, to_char(p.given_at AT TIME ZONE 'America/Chicago','YYYY-MM-DD') AS given_on
    FROM employees e JOIN markets m ON m.id=e.market_id LEFT JOIN departments d ON d.id=e.department_id
    LEFT JOIN h ON h.employee_id=e.id LEFT JOIN giveaway_people p ON p.giveaway_id=$3 AND p.employee_id=e.id
    WHERE e.emp_no NOT LIKE 'D-%' AND ((e.active AND COALESCE(h.hrs, 0) >= $4) OR p.employee_id IS NOT NULL)
    ORDER BY e.first_name, e.last_name`, [from, to, g.id, Number(g.min_hours)]);
  const stock = await many('SELECT size, qty FROM giveaway_stock WHERE giveaway_id=$1 ORDER BY sort, size', [g.id]);
  const sizes = stock.map(s => {
    const inIt = people.filter(p => p.size === s.size);
    const given = inIt.filter(p => p.given).length;
    return { size: s.size, qty: s.qty, assigned: inIt.length, given, onHand: s.qty - given, left: s.qty - inIt.length };
  });
  const has = people.filter(p => p.has_shirt).length;
  const need = people.length - has;
  const sorted = people.filter(p => p.size).length;
  const left = sizes.reduce((a, s) => a + s.left, 0);
  const totals = { qualified: people.length, hasShirt: has, need, sorted, given: people.filter(p => p.given).length,
    stock: stock.reduce((a, s) => a + s.qty, 0), onHand: sizes.reduce((a, s) => a + s.onHand, 0), left,
    short: Math.max(0, need - sorted - left) };
  return { giveaway: { id: g.id, title: g.title, year: g.year, min_hours: Number(g.min_hours), item: g.item, closed: !!g.closed_at }, sizes, people, totals };
}

r.get('/giveaways', async (req, res) => {
  const list = await many(`SELECT g.id, g.title, g.year, g.min_hours::float, g.item, g.closed_at IS NOT NULL AS closed,
      (SELECT COALESCE(sum(qty),0)::int FROM giveaway_stock s WHERE s.giveaway_id=g.id) AS stock,
      (SELECT count(*)::int FROM giveaway_people p WHERE p.giveaway_id=g.id AND p.given_at IS NOT NULL) AS given
    FROM giveaways g ORDER BY g.closed_at IS NOT NULL, g.year DESC, g.id DESC`);
  res.json({ giveaways: list, sizes: SIZES, year: Number(today().slice(0, 4)) });
});
r.post('/giveaways', async (req, res) => {
  const b = req.body || {};
  const title = str(b.title, 'Name', { max: 120 });
  const year = int(b.year, 'Year', { min: 2020, max: 2100 });
  const min = Number(b.min_hours ?? 50);
  if (!Number.isFinite(min) || min < 0 || min > 2000) throw new Bad('Hours to qualify is not valid.');
  const item = str(b.item || 'Shirt', 'Item', { max: 60 });
  const id = await tx(async c => {
    const g = (await c.query('INSERT INTO giveaways (title, year, min_hours, item, created_by) VALUES ($1,$2,$3,$4,$5) RETURNING id', [title, year, min, item, req.user.id])).rows[0].id;
    for (const [i, s] of SIZES.entries()) await c.query('INSERT INTO giveaway_stock (giveaway_id, size, qty, sort) VALUES ($1,$2,$3,$4)', [g, s, START_STOCK[s] || 0, i]);
    return g;
  });
  await audit(req.user.id, 'giveaway.create', 'giveaways:' + id, { title, year, min });
  res.json({ ok: true, id });
});
r.get('/giveaways/:id', async (req, res) => res.json(await board(await getG(int(req.params.id, 'id', { min: 1 })))));
// Stock: { stock: { "M": 20, "L": 30 } }. Can't go below what's already in a bucket.
r.put('/giveaways/:id/stock', async (req, res) => {
  const g = await getG(int(req.params.id, 'id', { min: 1 }));
  const st = (req.body || {}).stock || {};
  const cur = await board(g);
  await tx(async c => {
    for (const [size, v] of Object.entries(st)) {
      const sz = str(size, 'Size', { max: 16 });
      const n = int(v, `${sz} count`, { min: 0, max: 100000 });
      const have = cur.sizes.find(s => s.size === sz);
      if (have && n < have.assigned) throw new Bad(`${sz} already has ${have.assigned} people in it. Move some out first.`);
      await c.query(`INSERT INTO giveaway_stock (giveaway_id, size, qty, sort) VALUES ($1,$2,$3,(SELECT COALESCE(max(sort),0)+1 FROM giveaway_stock WHERE giveaway_id=$1))
        ON CONFLICT (giveaway_id, size) DO UPDATE SET qty=EXCLUDED.qty`, [g.id, sz, n]);
    }
  });
  await audit(req.user.id, 'giveaway.stock', 'giveaways:' + g.id, st);
  res.json({ ok: true });
});
// Put someone in a size bucket (or back to "Not sorted" with size null). Refuses a size that's out.
// size HAS = "Already has a shirt"; '' / null = back to Not sorted (Culture Committee members go back to "has a shirt").
async function place(c, g, empId, size, by) {
  const hasShirt = size === HAS ? true : size ? false : null;
  if (size === HAS) size = null;
  if (size) {
    const s = (await c.query('SELECT qty FROM giveaway_stock WHERE giveaway_id=$1 AND size=$2 FOR UPDATE', [g.id, size])).rows[0];
    if (!s) throw new Bad(`There is no ${size} stock on this giveaway.`);
    const used = (await c.query('SELECT count(*)::int AS n FROM giveaway_people WHERE giveaway_id=$1 AND size=$2 AND employee_id <> $3', [g.id, size, empId])).rows[0].n;
    if (used >= s.qty) throw new Bad(`${size} is out. ${s.qty} of ${s.qty} are spoken for.`);
  }
  const was = (await c.query('SELECT given_at FROM giveaway_people WHERE giveaway_id=$1 AND employee_id=$2', [g.id, empId])).rows[0];
  if (was && was.given_at) throw new Bad('That shirt was already handed out. Undo "handed out" first.');
  await c.query(`INSERT INTO giveaway_people (giveaway_id, employee_id, size, has_shirt, updated_by, updated_at) VALUES ($1,$2,$3,$4,$5,now())
    ON CONFLICT (giveaway_id, employee_id) DO UPDATE SET size=EXCLUDED.size, has_shirt=EXCLUDED.has_shirt, updated_by=EXCLUDED.updated_by, updated_at=now()`, [g.id, empId, size, hasShirt, by]);
}
r.put('/giveaways/:id/people/:emp', async (req, res) => {
  const g = await getG(int(req.params.id, 'id', { min: 1 }));
  if (g.closed_at) throw new Bad('This giveaway is closed.');
  const emp = int(req.params.emp, 'Employee', { min: 1 });
  const b = req.body || {};
  const cur = await board(g);
  if (!cur.people.some(p => p.id === emp)) throw new Bad("That person doesn't qualify for this giveaway.");
  if (b.has_shirt !== undefined) b.size = b.has_shirt ? HAS : null;
  await tx(async c => {
    if (b.size !== undefined) await place(c, g, emp, b.size ? str(b.size, 'Size', { max: 16 }) : null, req.user.id);
    if (b.given !== undefined) {
      const row = (await c.query('SELECT size FROM giveaway_people WHERE giveaway_id=$1 AND employee_id=$2', [g.id, emp])).rows[0];
      if (b.given && !(row && row.size)) throw new Bad('Put them in a size first.');
      await c.query('UPDATE giveaway_people SET given_at=$3, given_by=$4, updated_at=now() WHERE giveaway_id=$1 AND employee_id=$2', [g.id, emp, b.given ? new Date() : null, b.given ? req.user.id : null]);
    }
  });
  await audit(req.user.id, 'giveaway.person', 'giveaways:' + g.id, { employee: emp, size: b.size, given: b.given });
  res.json({ ok: true });
});
// Sort everyone not sorted yet into the size on their profile, while that size has stock left.
r.post('/giveaways/:id/auto-sort', async (req, res) => {
  const g = await getG(int(req.params.id, 'id', { min: 1 }));
  if (g.closed_at) throw new Bad('This giveaway is closed.');
  const cur = await board(g);
  let placed = 0, skipped = 0;
  await tx(async c => {
    for (const p of cur.people.filter(x => !x.size && !x.has_shirt && x.profile_size)) {
      try { await c.query('SAVEPOINT s'); await place(c, g, p.id, p.profile_size, req.user.id); await c.query('RELEASE SAVEPOINT s'); placed++; }
      catch (e) { if (!(e instanceof Bad)) throw e; await c.query('ROLLBACK TO SAVEPOINT s'); skipped++; }
    }
  });
  await audit(req.user.id, 'giveaway.autosort', 'giveaways:' + g.id, { placed, skipped });
  res.json({ ok: true, placed, skipped, noSize: cur.people.filter(x => !x.size && !x.has_shirt && !x.profile_size).length });
});
r.put('/giveaways/:id', async (req, res) => {
  const g = await getG(int(req.params.id, 'id', { min: 1 }));
  const b = req.body || {};
  if (b.closed !== undefined) await q('UPDATE giveaways SET closed_at=$2 WHERE id=$1', [g.id, b.closed ? new Date() : null]);
  if (b.title !== undefined) await q('UPDATE giveaways SET title=$2 WHERE id=$1', [g.id, str(b.title, 'Name', { max: 120 })]);
  await audit(req.user.id, 'giveaway.edit', 'giveaways:' + g.id, b);
  res.json({ ok: true });
});
r.get('/giveaways/:id/export.csv', async (req, res) => {
  const d = await board(await getG(int(req.params.id, 'id', { min: 1 })));
  res.type('text/csv').attachment(`giveaway-${d.giveaway.id}-${today()}.csv`)
    .send(toCsv(['Name', 'Market', 'Department', 'Hours', 'Culture Committee', 'Shirt', 'Profile size', 'Size', 'Handed out'], d.people.map(p => [p.name, p.market, p.department || '', p.hours, p.cc ? 'Yes' : '', p.has_shirt ? 'Already has one' : p.size ? 'Assigned' : 'Needs one', p.profile_size || '', p.size || '', p.given_on || ''])));
});

async function tick() { await syncClub(true); }

module.exports = { name, migrate, router: r, perms, tick, SIZES, START_STOCK, wall, strip, syncClub, CLUB_HOURS };
