'use strict';
const { normFloor, floorLabel } = require('../floors');
// Shirt order boards (Eddie, Dec 15 2026): one board per event or opportunity that gives out shirts, e.g. the CNB
// Wrapping Party. Names wait on the side until someone drags (or taps) them onto a size, XS to 4XL. The board
// builds the order list with a count per size and the names in it, as a CSV or a printable sheet.
//   - Linked to an opportunity: everyone signed up (and their guests) shows up on its own, with the size they
//     picked at sign-up already placed. New sign-ups keep arriving until the board is closed.
//   - Anyone can be added by name (paste a list; numbers at the start of a line are ignored).
//   - Youth sizes are for guests and added names only; employees always get an adult size.
//   - Optional women's / men's cut per person, and an optional shirt design picture + shirt color for the mockup.
// Who: Administrators and the Culture Committee (they hand out shirts; Marketing does not, Eddie Dec 15 2026).
const express = require('express');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { q, one, many, tx, audit } = require('../db');
const { Bad, str, int, today, toCsv } = require('../util');
const { ADULT, YOUTH, GUEST } = require('../sizes');

const name = 'shirtorders';
const CUTS = { U: 'Unisex', W: "Women's", M: "Men's" };
const DEFAULT_COLOR = '#e46b6f'; // lighter red (the Wrapping Party shirt)
const MAX_DESIGN = 2 * 1024 * 1024; // the app shrinks pictures before upload; requests are capped at 3 MB

// The CNB Wrapping Party list Eddie sent on Dec 15 2026, loaded once so the board is ready on deploy.
const WRAP_NAMES = ['Ana Rodriguez', 'Martha Manriquez', 'Eddie Montoya', 'Christian Olivas', 'Brandi Ramirez', 'Jesus Barron',
  'Stephanie Forest', 'Delilah Rodriguez', 'Cindy Villa', 'Amanda Diaz', 'Jami Hastings', 'Debra Ortega', 'Alesha Echols', 'Amanda Tremble'];

const keyOf = s => String(s).toLowerCase().replace(/[^a-z0-9 ]/g, '').replace(/\s+/g, ' ').trim();
const cleanName = s => String(s ?? '').replace(/\t+/g, ' ').replace(/^\s*\d+[.)]?\s+/, '').replace(/\s+/g, ' ').trim().slice(0, 80);

async function migrate(pool) {
  await pool.query(`CREATE TABLE IF NOT EXISTS shirt_orders (
    id serial PRIMARY KEY,
    title text NOT NULL,
    opp_id int REFERENCES opportunities(id) ON DELETE SET NULL,
    shirt_color text NOT NULL DEFAULT '${DEFAULT_COLOR}',
    shirt_note text NOT NULL DEFAULT '',
    cuts boolean NOT NULL DEFAULT false,
    design bytea,
    design_type text,
    closed_at timestamptz,
    created_by int REFERENCES employees(id),
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now())`);
  await pool.query(`CREATE TABLE IF NOT EXISTS shirt_order_people (
    id serial PRIMARY KEY,
    order_id int NOT NULL REFERENCES shirt_orders(id) ON DELETE CASCADE,
    src text NOT NULL,
    name text NOT NULL,
    kind text NOT NULL CHECK (kind IN ('employee','guest','added')),
    employee_id int REFERENCES employees(id) ON DELETE SET NULL,
    guest_of int REFERENCES employees(id) ON DELETE SET NULL,
    from_signup boolean NOT NULL DEFAULT false,
    size text,
    cut text NOT NULL DEFAULT 'U' CHECK (cut IN ('U','W','M')),
    removed_at timestamptz,
    updated_by int REFERENCES employees(id),
    updated_at timestamptz NOT NULL DEFAULT now(),
    UNIQUE (order_id, src))`);
  await pool.query('CREATE INDEX IF NOT EXISTS shirt_orders_opp_idx ON shirt_orders(opp_id)');
  // Labels (Dec 15 2026): an added name can ride on someone's label ("with"), and Midland HQ people have a floor.
  await pool.query('ALTER TABLE shirt_order_people ADD COLUMN IF NOT EXISTS with_id int REFERENCES shirt_order_people(id) ON DELETE SET NULL');
  await pool.query('ALTER TABLE employees ADD COLUMN IF NOT EXISTS floor text');
  await pool.query('CREATE TABLE IF NOT EXISTS shirt_order_seeds (key text PRIMARY KEY, at timestamptz NOT NULL DEFAULT now())');
  if (!process.env.TEST_DATABASE_URL) await seedWrappingParty(pool);
}

// One time: the CNB Wrapping Party board with Eddie's 14 names and the Professional Wrapper design.
async function seedWrappingParty(pool) {
  const done = await pool.query(`INSERT INTO shirt_order_seeds (key) VALUES ('wrapping-party-2026') ON CONFLICT DO NOTHING RETURNING key`);
  if (!done.rows.length) return;
  const opp = (await pool.query(`SELECT id FROM opportunities WHERE title ILIKE '%wrapping%' ORDER BY id DESC`)).rows;
  let design = null;
  try { design = fs.readFileSync(path.join(__dirname, '..', 'assets', 'wrapping-party-design.png')); } catch { /* picture is optional */ }
  const o = (await pool.query(`INSERT INTO shirt_orders (title, opp_id, shirt_color, shirt_note, design, design_type)
    VALUES ('CNB Wrapping Party', $1, $2, 'Lighter red shirt, official Professional Wrapper logo', $3, $4) RETURNING id`,
  [opp.length === 1 ? opp[0].id : null, DEFAULT_COLOR, design, design ? 'image/png' : null])).rows[0].id;
  for (const n of WRAP_NAMES) await addName(pool, o, n, null);
}

const allowed = user => !!user && ((user.roles || []).includes('admin') || (user.roles || []).includes('ccm'));
async function perms(user) { return allowed(user) ? ['shirtorders.manage'] : []; }

// Adds one name. A name that matches exactly one active employee is linked to them (so their sign-up won't add them twice).
async function addName(c, orderId, raw, by) {
  const nm = cleanName(raw);
  if (!nm) return null;
  const emps = (await c.query(`SELECT id, first_name || ' ' || last_name AS name FROM employees
    WHERE active AND emp_no NOT LIKE 'D-%' AND lower(first_name || ' ' || last_name) = lower($1) LIMIT 2`, [nm])).rows;
  const emp = emps.length === 1 ? emps[0] : null;
  const src = emp ? 'e:' + emp.id : 'n:' + keyOf(nm);
  const r = (await c.query(`INSERT INTO shirt_order_people (order_id, src, name, kind, employee_id, updated_by) VALUES ($1,$2,$3,$4,$5,$6)
    ON CONFLICT (order_id, src) DO UPDATE SET removed_at=NULL, updated_by=EXCLUDED.updated_by, updated_at=now()
    WHERE shirt_order_people.removed_at IS NOT NULL RETURNING id`, [orderId, src, emp ? emp.name : nm, emp ? 'employee' : 'added', emp ? emp.id : null, by])).rows[0];
  return r ? r.id : null;
}

// Everyone signed up for the linked opportunity (any shift), with their guests and the sizes picked at sign-up.
async function signupPeople(oppId) {
  const rows = await many(`SELECT DISTINCT ON (su.employee_id) su.employee_id, e.first_name || ' ' || e.last_name AS name, su.shirt_size, COALESCE(su.guests, '[]') AS guests
    FROM signups su JOIN shifts s ON s.id=su.shift_id JOIN employees e ON e.id=su.employee_id
    WHERE s.opp_id=$1 ORDER BY su.employee_id, su.created_at DESC`, [oppId]);
  const out = [];
  for (const r of rows) {
    out.push({ src: 'e:' + r.employee_id, name: r.name, kind: 'employee', employee_id: r.employee_id, size: ADULT.includes(r.shirt_size) ? r.shirt_size : null });
    for (const g of (Array.isArray(r.guests) ? r.guests : [])) {
      const gn = cleanName(g && g.name); if (!gn) continue;
      out.push({ src: `g:${r.employee_id}:${keyOf(gn)}`, name: gn, kind: 'guest', guest_of: r.employee_id, size: GUEST.includes(g.size) ? g.size : null });
    }
  }
  return out;
}
async function sync(o) {
  if (!o.opp_id || o.closed_at) return;
  for (const p of await signupPeople(o.opp_id)) {
    await q(`INSERT INTO shirt_order_people (order_id, src, name, kind, employee_id, guest_of, from_signup, size) VALUES ($1,$2,$3,$4,$5,$6,true,$7)
      ON CONFLICT (order_id, src) DO UPDATE SET from_signup=true, size=COALESCE(shirt_order_people.size, EXCLUDED.size)
      WHERE NOT shirt_order_people.from_signup AND shirt_order_people.removed_at IS NULL`,
    [o.id, p.src, p.name, p.kind, p.employee_id || null, p.guest_of || null, p.size]);
  }
}

async function getO(id) {
  const o = await one('SELECT * FROM shirt_orders WHERE id=$1', [id]);
  if (!o) throw new Bad('That shirt order was not found.', 404);
  return o;
}
const sizeRank = s => { const i = [...YOUTH, ...ADULT].indexOf(s); return i < 0 ? 99 : i; };
async function board(o) {
  await sync(o);
  const current = o.opp_id ? new Set((await signupPeople(o.opp_id)).map(p => p.src)) : new Set();
  const people = (await many(`SELECT p.id, p.name, p.kind, p.size, p.cut, p.from_signup, p.src, p.employee_id, p.guest_of, p.with_id,
      g.first_name || ' ' || g.last_name AS guest_of_name, b.name AS branch, e.floor
    FROM shirt_order_people p LEFT JOIN employees g ON g.id=p.guest_of
      LEFT JOIN employees e ON e.id=p.employee_id LEFT JOIN branches b ON b.id=e.branch_id
    WHERE p.order_id=$1 AND p.removed_at IS NULL ORDER BY lower(p.name)`, [o.id]))
    .map(p => ({ id: p.id, name: p.name, kind: p.kind, size: p.size, cut: p.cut, guest_of: p.guest_of_name || null,
      from_signup: p.from_signup, cancelled: p.from_signup && !current.has(p.src), sizes: p.kind === 'employee' ? 'adult' : 'any',
      branch: p.branch || null, floor: p.floor || null, hq: isHq(p.branch), with_id: p.with_id || null,
      _emp: p.employee_id, _guestOf: p.guest_of }));
  // Who each shirt's label belongs to: guests ride on the employee who brought them; added names on whoever they were put "with".
  const byEmp = new Map(people.filter(p => p._emp).map(p => [p._emp, p]));
  for (const p of people) {
    const owner = (p._guestOf && byEmp.get(p._guestOf)) || (p.with_id && people.find(x => x.id === p.with_id && x.id !== p.id)) || null;
    p.label_owner = owner && !owner.cancelled ? owner.id : p.id;
    delete p._emp; delete p._guestOf;
  }
  const opp = o.opp_id ? await one('SELECT id, title FROM opportunities WHERE id=$1', [o.opp_id]) : null;
  return { order: { id: o.id, title: o.title, opp, shirt_color: o.shirt_color, shirt_note: o.shirt_note, cuts: o.cuts, closed: !!o.closed_at,
    design: o.design ? `/api/shirt-orders/${o.id}/design?v=${new Date(o.updated_at).getTime()}` : null },
  adult: ADULT, youth: YOUTH, people, order_list: groups(o, people), labels: labelGroups(people) };
}
// Floors only matter at Midland headquarters (Eddie, Dec 15 2026).
function isHq(branch) { return /midland\s*(hq|head\s*quarters|headquarters)/i.test(branch || ''); }
// One label per person who gets shirts: their own shirt first, then the family/guest shirts that go with them.
// Sorted by branch, then floor, then name, so labels come out in the order they'll be handed out.
function labelGroups(people) {
  const live = people.filter(p => !p.cancelled);
  const out = [];
  for (const owner of live.filter(p => p.label_owner === p.id)) {
    const shirts = [owner, ...live.filter(p => p.label_owner === owner.id && p.id !== owner.id)];
    out.push({ id: owner.id, name: owner.name, branch: owner.branch, floor: owner.floor, hq: owner.hq, kind: owner.kind,
      shirts: shirts.map(p => ({ id: p.id, name: p.name, size: p.size, cut: p.cut, self: p.id === owner.id, kind: p.kind })) });
  }
  const fl = f => { const n = parseInt(f, 10); return Number.isFinite(n) ? n : 999; };
  return out.sort((a, b) => (!a.branch - !b.branch) || (a.branch || '').localeCompare(b.branch || '') || fl(a.floor) - fl(b.floor) || a.name.localeCompare(b.name));
}
// Order list: one line per size (and cut, when cuts are on) with the count and names. Cancelled sign-ups are left out.
function groups(o, people) {
  const out = [];
  const sized = people.filter(p => p.size && !p.cancelled);
  for (const s of [...new Set(sized.map(p => p.size))].sort((a, b) => sizeRank(a) - sizeRank(b))) {
    const inIt = sized.filter(p => p.size === s);
    if (o.cuts) for (const c of ['W', 'M', 'U']) { const g = inIt.filter(p => p.cut === c); if (g.length) out.push({ size: s, cut: CUTS[c], qty: g.length, names: g.map(p => p.name) }); }
    else out.push({ size: s, cut: '', qty: inIt.length, names: inIt.map(p => p.name) });
  }
  return out;
}

const r = express.Router();
const gate = (req, res, next) => {
  if (!req.user) return res.status(401).json({ error: 'Please sign in.' });
  if (!allowed(req.user)) return res.status(403).json({ error: 'Administrators and the Culture Committee run shirt orders.' });
  next();
};
r.use('/shirt-orders', gate);

r.get('/shirt-orders', async (req, res) => {
  const orders = await many(`SELECT o.id, o.title, o.closed_at IS NOT NULL AS closed, op.title AS opp_title,
      (SELECT count(*)::int FROM shirt_order_people p WHERE p.order_id=o.id AND p.removed_at IS NULL) AS people,
      (SELECT count(*)::int FROM shirt_order_people p WHERE p.order_id=o.id AND p.removed_at IS NULL AND p.size IS NOT NULL) AS sized
    FROM shirt_orders o LEFT JOIN opportunities op ON op.id=o.opp_id ORDER BY o.closed_at IS NOT NULL, o.id DESC`);
  const opps = await many(`SELECT o.id, o.title, o.collect_shirts, (SELECT min(date) FROM shifts s WHERE s.opp_id=o.id) AS first_date
    FROM opportunities o WHERE o.status <> 'cancelled' ORDER BY o.collect_shirts DESC, first_date DESC NULLS LAST, o.title LIMIT 300`).catch(() => []);
  res.json({ orders, opps });
});
// The board for an opportunity, if there is one (the sign-up roster links to it).
r.get('/shirt-orders/for-opp/:opp', async (req, res) => {
  const opp = int(req.params.opp, 'Opportunity', { min: 1 });
  const o = await one('SELECT id FROM shirt_orders WHERE opp_id=$1 ORDER BY closed_at IS NOT NULL, id DESC LIMIT 1', [opp]);
  const op = await one('SELECT collect_shirts FROM opportunities WHERE id=$1', [opp]);
  res.json({ id: o ? o.id : null, collect_shirts: !!(op && op.collect_shirts) });
});
r.post('/shirt-orders', async (req, res) => {
  const b = req.body || {};
  const oppId = b.opp_id ? int(b.opp_id, 'Opportunity', { min: 1 }) : null;
  let title = b.title ? str(b.title, 'Name', { max: 120 }) : null;
  if (oppId) {
    const op = await one('SELECT title FROM opportunities WHERE id=$1', [oppId]);
    if (!op) throw new Bad('That opportunity was not found.');
    const have = await one('SELECT id FROM shirt_orders WHERE opp_id=$1 AND closed_at IS NULL', [oppId]);
    if (have) return res.json({ ok: true, id: have.id, existing: true });
    title = title || op.title;
  }
  if (!title) throw new Bad('Give the shirt order a name.');
  const id = (await one('INSERT INTO shirt_orders (title, opp_id, created_by) VALUES ($1,$2,$3) RETURNING id', [title, oppId, req.user.id])).id;
  if (Array.isArray(b.names) || typeof b.names === 'string') await addNames(id, b.names, req.user.id);
  await audit(req.user.id, 'shirtorder.create', 'shirt_orders:' + id, { title, opp: oppId });
  res.json({ ok: true, id });
});
r.get('/shirt-orders/:id', async (req, res) => res.json(await board(await getO(int(req.params.id, 'id', { min: 1 })))));
r.put('/shirt-orders/:id', async (req, res) => {
  const o = await getO(int(req.params.id, 'id', { min: 1 }));
  const b = req.body || {};
  const set = {};
  if (b.title !== undefined) set.title = str(b.title, 'Name', { max: 120 });
  if (b.shirt_note !== undefined) set.shirt_note = str(b.shirt_note || '', 'Shirt description', { max: 200, required: false }) || '';
  if (b.shirt_color !== undefined) { if (!/^#[0-9a-f]{6}$/i.test(String(b.shirt_color))) throw new Bad('Shirt color is not valid.'); set.shirt_color = b.shirt_color; }
  if (b.cuts !== undefined) set.cuts = !!b.cuts;
  if (b.closed !== undefined) set.closed_at = b.closed ? new Date() : null;
  if (b.opp_id !== undefined) {
    set.opp_id = b.opp_id ? int(b.opp_id, 'Opportunity', { min: 1 }) : null;
    if (set.opp_id && !(await one('SELECT 1 FROM opportunities WHERE id=$1', [set.opp_id]))) throw new Bad('That opportunity was not found.');
  }
  const keys = Object.keys(set);
  if (keys.length) await q(`UPDATE shirt_orders SET ${keys.map((k, i) => `${k}=$${i + 2}`).join(', ')}, updated_at=now() WHERE id=$1`, [o.id, ...keys.map(k => set[k])]);
  await audit(req.user.id, 'shirtorder.edit', 'shirt_orders:' + o.id, b);
  res.json({ ok: true });
});
r.delete('/shirt-orders/:id', async (req, res) => {
  const o = await getO(int(req.params.id, 'id', { min: 1 }));
  await q('DELETE FROM shirt_orders WHERE id=$1', [o.id]);
  await audit(req.user.id, 'shirtorder.delete', 'shirt_orders:' + o.id, { title: o.title });
  res.json({ ok: true });
});
// Shirt design picture (PNG or JPEG as a data URL; null removes it).
r.put('/shirt-orders/:id/design', async (req, res) => {
  const o = await getO(int(req.params.id, 'id', { min: 1 }));
  const d = (req.body || {}).design;
  if (!d) { await q('UPDATE shirt_orders SET design=NULL, design_type=NULL, updated_at=now() WHERE id=$1', [o.id]); return res.json({ ok: true }); }
  const m = /^data:(image\/(?:png|jpeg));base64,([A-Za-z0-9+/=]+)$/.exec(String(d));
  if (!m) throw new Bad('Use a PNG or JPEG picture.');
  const buf = Buffer.from(m[2], 'base64');
  const png = buf[0] === 0x89 && buf[1] === 0x50, jpg = buf[0] === 0xff && buf[1] === 0xd8;
  if (!(m[1] === 'image/png' ? png : jpg)) throw new Bad('That picture could not be read. Try a different one.');
  if (buf.length > MAX_DESIGN) throw new Bad('That picture is too large (2 MB at most).');
  await q('UPDATE shirt_orders SET design=$2, design_type=$3, updated_at=now() WHERE id=$1', [o.id, buf, m[1]]);
  await audit(req.user.id, 'shirtorder.design', 'shirt_orders:' + o.id, { bytes: buf.length });
  res.json({ ok: true });
});
r.get('/shirt-orders/:id/design', async (req, res) => {
  const row = await one('SELECT design, design_type FROM shirt_orders WHERE id=$1', [int(req.params.id, 'id', { min: 1 })]);
  if (!row || !row.design) return res.status(404).end();
  res.set('Cache-Control', 'private, max-age=86400').type(row.design_type || 'image/png').send(row.design);
});

async function addNames(orderId, names, by) {
  const list = (Array.isArray(names) ? names : String(names || '').split(/\r?\n|;/)).map(cleanName).filter(Boolean);
  if (list.length > 500) throw new Bad('Add up to 500 names at a time.');
  let added = 0;
  await tx(async c => { for (const n of list) if (await addName(c, orderId, n, by)) added++; });
  return { added, skipped: list.length - added };
}
r.post('/shirt-orders/:id/people', async (req, res) => {
  const o = await getO(int(req.params.id, 'id', { min: 1 }));
  if (o.closed_at) throw new Bad('This shirt order is closed. Reopen it to make changes.');
  const out = await addNames(o.id, (req.body || {}).names, req.user.id);
  if (!out.added && !out.skipped) throw new Bad('Type at least one name.');
  await audit(req.user.id, 'shirtorder.add', 'shirt_orders:' + o.id, out);
  res.json({ ok: true, ...out });
});
// Move someone onto a size (or back to "Needs a size" with size null), or change their cut.
r.put('/shirt-orders/:id/people/:pid', async (req, res) => {
  const o = await getO(int(req.params.id, 'id', { min: 1 }));
  if (o.closed_at) throw new Bad('This shirt order is closed. Reopen it to make changes.');
  const p = await one('SELECT * FROM shirt_order_people WHERE id=$1 AND order_id=$2 AND removed_at IS NULL', [int(req.params.pid, 'Person', { min: 1 }), o.id]);
  if (!p) throw new Bad('That person is not on this shirt order.', 404);
  const b = req.body || {};
  const set = {};
  if (b.size !== undefined) {
    const s = b.size ? String(b.size) : null;
    if (s && !(p.kind === 'employee' ? ADULT : GUEST).includes(s)) throw new Bad(p.kind === 'employee' && YOUTH.includes(s) ? 'Youth sizes are for guests only.' : 'That size is not valid.');
    set.size = s;
  }
  if (b.cut !== undefined) { if (!CUTS[b.cut]) throw new Bad('That cut is not valid.'); set.cut = b.cut; }
  if (b.with_id !== undefined) {
    if (p.kind === 'employee') throw new Bad('Employees get their own label.');
    const w = b.with_id ? int(b.with_id, 'Label', { min: 1 }) : null;
    if (w && (w === p.id || !(await one('SELECT 1 FROM shirt_order_people WHERE id=$1 AND order_id=$2 AND removed_at IS NULL', [w, o.id])))) throw new Bad('Pick someone on this order.');
    set.with_id = w;
  }
  // Floor lives on the employee (so the next order has it too). Only for people linked to an employee.
  if (b.floor !== undefined) {
    if (!p.employee_id) throw new Bad('Floors are kept for employees only.');
    const f = normFloor(String(b.floor || '').slice(0, 40));
    await q('UPDATE employees SET floor=$2 WHERE id=$1', [p.employee_id, f]);
    await audit(req.user.id, 'shirtorder.floor', 'employees:' + p.employee_id, { floor: f });
  }
  const keys = Object.keys(set);
  if (keys.length) await q(`UPDATE shirt_order_people SET ${keys.map((k, i) => `${k}=$${i + 2}`).join(', ')}, updated_by=$${keys.length + 2}, updated_at=now() WHERE id=$1`, [p.id, ...keys.map(k => set[k]), req.user.id]);
  res.json({ ok: true });
});
// Take someone off the order. A sign-up removed here won't come back on its own.
r.delete('/shirt-orders/:id/people/:pid', async (req, res) => {
  const o = await getO(int(req.params.id, 'id', { min: 1 }));
  if (o.closed_at) throw new Bad('This shirt order is closed. Reopen it to make changes.');
  const p = await one('UPDATE shirt_order_people SET removed_at=now(), updated_by=$3, updated_at=now() WHERE id=$1 AND order_id=$2 AND removed_at IS NULL RETURNING name', [int(req.params.pid, 'Person', { min: 1 }), o.id, req.user.id]);
  if (!p) throw new Bad('That person is not on this shirt order.', 404);
  await audit(req.user.id, 'shirtorder.remove', 'shirt_orders:' + o.id, { name: p.name });
  res.json({ ok: true });
});
r.post('/shirt-orders/:id/reset', async (req, res) => {
  const o = await getO(int(req.params.id, 'id', { min: 1 }));
  if (o.closed_at) throw new Bad('This shirt order is closed. Reopen it to make changes.');
  await q('UPDATE shirt_order_people SET size=NULL, updated_by=$2, updated_at=now() WHERE order_id=$1 AND removed_at IS NULL', [o.id, req.user.id]);
  await audit(req.user.id, 'shirtorder.reset', 'shirt_orders:' + o.id, {});
  res.json({ ok: true });
});

const fileName = (o, ext) => `${o.title.replace(/[^A-Za-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'shirt-order'}-shirts-${today()}.${ext}`;
const typeOf = p => p.kind === 'employee' ? 'Employee' : p.kind === 'guest' ? 'Guest' : 'Added';
const shirtText = (o, x) => `${x.size || 'Size needed'}${o.cuts && x.size && x.cut !== 'U' ? ' ' + CUTS[x.cut] : ''}`;
// Detailed list in label order: every shirt, with whose label it's on, branch and floor.
r.get('/shirt-orders/:id/export.csv', async (req, res) => {
  const o = await getO(int(req.params.id, 'id', { min: 1 }));
  const d = await board(o);
  const byId = new Map(d.people.map(p => [p.id, p]));
  const head = ['Label for', 'Branch', 'Floor', 'Shirt for', 'Size', ...(o.cuts ? ['Cut'] : []), 'Type'];
  const rows = d.labels.flatMap(l => l.shirts.map(x => [l.name, l.branch || '', l.floor || '', x.name, x.size || 'NEEDS SIZE', ...(o.cuts ? [CUTS[x.cut]] : []), typeOf(byId.get(x.id))]));
  const pad = n => Array(Math.max(0, head.length - n)).fill('');
  const summary = [pad(0), ['Size', ...(o.cuts ? ['Cut'] : []), 'Quantity', ...pad(o.cuts ? 3 : 2)]]
    .concat(d.order_list.map(g => [g.size, ...(o.cuts ? [g.cut] : []), g.qty, ...pad(o.cuts ? 3 : 2)]))
    .concat([['Total', ...(o.cuts ? [''] : []), d.order_list.reduce((n, g) => n + g.qty, 0), ...pad(o.cuts ? 3 : 2)]]);
  res.type('text/csv').attachment(fileName(o, 'csv')).send(toCsv(head, rows.concat(summary)));
});
const PRINT_JS = 'window.onload=function(){window.print()}';
const PRINT_HASH = 'sha256-' + crypto.createHash('sha256').update(PRINT_JS).digest('base64');
const h = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const printPage = (res, title, css, body) => res.type('html').set('Cache-Control', 'no-store')
  .set('Content-Security-Policy', `default-src 'none'; img-src data:; style-src 'unsafe-inline'; script-src '${PRINT_HASH}'; frame-ancestors 'none'`)
  .send(`<!DOCTYPE html><html><head><meta charset="utf-8"><meta name="robots" content="noindex, nofollow, noarchive, nosnippet, noimageindex, notranslate"><title>${h(title)}</title><style>${css}</style></head><body>${body}<script>${PRINT_JS}</script></body></html>`);
const printed = () => new Date().toLocaleDateString('en-US', { timeZone: 'America/Chicago', month: 'long', day: 'numeric', year: 'numeric' });

// Order summary (page 1: how many of each size to order) + detailed list (who gets what, branch, floor).
r.get('/shirt-orders/:id/sheet', async (req, res) => {
  const o = await getO(int(req.params.id, 'id', { min: 1 }));
  const d = await board(o);
  const left = d.people.filter(p => !p.size && !p.cancelled);
  const total = d.order_list.reduce((a, g) => a + g.qty, 0);
  const sub = list => list.reduce((a, g) => a + g.qty, 0);
  const youth = d.order_list.filter(g => YOUTH.includes(g.size)), adult = d.order_list.filter(g => !YOUTH.includes(g.size));
  const img = o.design ? `<img class="art" src="data:${o.design_type};base64,${o.design.toString('base64')}" alt="">` : '';
  const css = `body{font:14px Arial,sans-serif;color:#111;margin:32px;-webkit-print-color-adjust:exact;print-color-adjust:exact}h1{color:#1b2560;margin:0 0 4px;font-size:24px}h2{color:#1b2560;margin:22px 0 8px;font-size:18px}p{margin:0 0 14px;color:#444}
table{border-collapse:collapse;width:100%}th,td{border:1px solid #bbb;padding:7px 8px;text-align:left;vertical-align:top}th{background:#1b2560;color:#fff}td.c{font-weight:bold;font-size:18px;text-align:center;width:70px}
.art{width:170px;float:right;margin:0 0 12px 16px}.sw{display:inline-block;width:14px;height:14px;border-radius:3px;vertical-align:-2px;border:1px solid #999;background:${h(o.shirt_color)}}
.big td{font-size:17px}.tot td{font-weight:bold;background:#f2f2f2}.page{break-before:page}.muted{color:#666}@media print{body{margin:16px}}`;
  const sizeRows = list => list.map(g => `<tr><td><b>${h(g.size)}</b>${g.cut ? ' ' + h(g.cut) : ''}</td><td class="c">${g.qty}</td></tr>`).join('');
  const body = `${img}<h1>${h(o.title)}: Shirt Order Summary</h1>
<p><span class="sw"></span> ${h(o.shirt_note || 'Shirt color shown')}<br>Printed ${h(printed())}</p>
<h2>What to order</h2><table class="big" style="max-width:420px"><tr><th>Size</th><th>Qty</th></tr>
${sizeRows(adult)}${youth.length ? `<tr class="tot"><td>Adult total</td><td class="c">${sub(adult)}</td></tr>${sizeRows(youth)}<tr class="tot"><td>Youth total</td><td class="c">${sub(youth)}</td></tr>` : ''}
<tr class="tot"><td>Total shirts</td><td class="c">${total}</td></tr></table>
${left.length ? `<p style="margin-top:14px"><b>Still need a size (${left.length}):</b> ${left.map(p => h(p.name)).join(', ')}</p>` : ''}
<div class="page"></div><h1>${h(o.title)}: Who Gets What</h1><p>One row per label, in label order (branch, then floor).</p>
<table><tr><th>Name</th><th>Branch</th><th>Floor</th><th>Shirts</th></tr>${d.labels.map(l => `<tr><td><b>${h(l.name)}</b></td><td>${h(l.branch || '')}</td><td>${h(l.floor || (l.hq ? '?' : ''))}</td>
<td>${l.shirts.map(x => `${x.self ? '' : h(x.name) + ': '}<b>${h(shirtText(o, x))}</b>`).join('<br>')}</td></tr>`).join('')}</table>`;
  printPage(res, `${o.title} shirt order`, css, body);
});

// Labels on Avery 8395 (2-1/3" x 3-3/8" name badges, 8 per letter sheet: 2 across, 4 down).
// Sheet layout: 0.5833" top, 0.6875" left, 3.75" across and 2.5" down from one label to the next.
// skip = labels already used on the first sheet (start on label skip+1).
r.get('/shirt-orders/:id/labels', async (req, res) => {
  const o = await getO(int(req.params.id, 'id', { min: 1 }));
  const d = await board(o);
  const skip = Math.min(7, Math.max(0, parseInt(req.query.skip, 10) || 0));
  const cells = [...Array(skip).fill(null), ...d.labels];
  const pages = []; for (let i = 0; i < cells.length; i += 8) pages.push(cells.slice(i, i + 8));
  const css = `@page{size:letter;margin:0}*{box-sizing:border-box}html,body{margin:0;padding:0}body{font-family:Arial,Helvetica,sans-serif;color:#111;-webkit-print-color-adjust:exact;print-color-adjust:exact}
.sheet{width:8.5in;height:11in;padding:0.5833in 0 0 0.6875in;display:grid;grid-template-columns:3.375in 3.375in;grid-template-rows:repeat(4,2.3333in);column-gap:0.375in;row-gap:0.1667in;break-after:page;overflow:hidden}
.sheet:last-child{break-after:auto}.lab{width:3.375in;height:2.3333in;padding:0.14in 0.18in;display:flex;flex-direction:column;overflow:hidden}
.ev{font-size:8pt;font-weight:bold;color:#1b2560;text-transform:uppercase;letter-spacing:.04em;border-bottom:1.5pt solid #cc0000;padding-bottom:2pt;margin-bottom:4pt;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.top{display:flex;gap:8pt;align-items:flex-start;justify-content:space-between}.nm{font-size:17pt;font-weight:bold;line-height:1.1}.wh{font-size:10pt;color:#333;margin:3pt 0 4pt}.wh b{color:#1b2560}
.sz{flex:none;min-width:.62in;height:.62in;padding:0 6pt;border:2.5pt solid #1b2560;border-radius:.12in;display:flex;align-items:center;justify-content:center;font-size:20pt;font-weight:bold;color:#1b2560;white-space:nowrap}.sz.q{border-color:#cc0000;color:#cc0000}
.fh{font-size:8pt;font-weight:bold;color:#555;text-transform:uppercase;letter-spacing:.04em;margin-top:2pt}
ul{list-style:none;margin:0;padding:0;font-size:11pt;line-height:1.3}li{display:flex;gap:6pt;justify-content:space-between;border-bottom:.5pt dotted #bbb}li span{overflow:hidden;white-space:nowrap;text-overflow:ellipsis}li b{white-space:nowrap}
.n5 ul{font-size:9.5pt;line-height:1.2}.n7 ul{font-size:8pt;line-height:1.12}.n7 .nm{font-size:14pt}.n7 .sz{height:.5in;font-size:16pt}.cnt{margin-top:auto;font-size:8pt;color:#555;text-align:right}
@media screen{body{background:#ddd}.sheet{background:#fff;margin:12px auto;box-shadow:0 2px 8px #0003}.lab{outline:1px dashed #ccc;border-radius:.1in}}`;
  const lab = l => {
    if (!l) return '<div class="lab"></div>';
    const me = l.shirts[0], fam = l.shirts.slice(1), n = l.shirts.length;
    return `<div class="lab ${fam.length >= 5 ? 'n7' : fam.length >= 3 ? 'n5' : ''}"><div class="ev">${h(o.title)}</div>
<div class="top"><div><div class="nm">${h(l.name)}</div><div class="wh">${l.branch ? `<b>${h(l.branch)}</b>` : ''}${l.floor ? `${l.branch ? ' · ' : ''}${h(floorLabel(l.floor))}` : ''}</div></div>
<div class="sz${me.size ? '' : ' q'}">${h(me.size ? shirtText(o, me) : '?')}</div></div>
${fam.length ? `<div class="fh">Family shirts</div><ul>${fam.map(x => `<li><span>${h(x.name)}</span><b>${h(shirtText(o, x))}</b></li>`).join('')}</ul>` : ''}
<div class="cnt">${n} shirt${n === 1 ? '' : 's'} in this bag</div></div>`;
  };
  printPage(res, `${o.title} shirt labels (Avery 8395)`, css, pages.map(pg => `<div class="sheet">${pg.map(lab).join('')}</div>`).join('') || '<p style="padding:1in">No one on this order yet.</p>');
});

module.exports = { name, migrate, router: r, perms, WRAP_NAMES, cleanName };
