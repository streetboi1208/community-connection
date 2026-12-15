'use strict';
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
  const people = (await many(`SELECT p.id, p.name, p.kind, p.size, p.cut, p.from_signup, p.src, p.employee_id,
      g.first_name || ' ' || g.last_name AS guest_of_name
    FROM shirt_order_people p LEFT JOIN employees g ON g.id=p.guest_of
    WHERE p.order_id=$1 AND p.removed_at IS NULL ORDER BY lower(p.name)`, [o.id]))
    .map(p => ({ id: p.id, name: p.name, kind: p.kind, size: p.size, cut: p.cut, guest_of: p.guest_of_name || null,
      from_signup: p.from_signup, cancelled: p.from_signup && !current.has(p.src), sizes: p.kind === 'employee' ? 'adult' : 'any' }));
  const opp = o.opp_id ? await one('SELECT id, title FROM opportunities WHERE id=$1', [o.opp_id]) : null;
  return { order: { id: o.id, title: o.title, opp, shirt_color: o.shirt_color, shirt_note: o.shirt_note, cuts: o.cuts, closed: !!o.closed_at,
    design: o.design ? `/api/shirt-orders/${o.id}/design?v=${new Date(o.updated_at).getTime()}` : null },
  adult: ADULT, youth: YOUTH, people, order_list: groups(o, people) };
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
r.get('/shirt-orders/:id/export.csv', async (req, res) => {
  const o = await getO(int(req.params.id, 'id', { min: 1 }));
  const d = await board(o);
  const people = d.people.filter(p => !p.cancelled).sort((a, b) => sizeRank(a.size) - sizeRank(b.size) || a.name.localeCompare(b.name));
  const head = ['Name', 'Size', ...(o.cuts ? ['Cut'] : []), 'Type', 'Guest of'];
  const rows = people.map(p => [p.name, p.size || 'NEEDS SIZE', ...(o.cuts ? [CUTS[p.cut]] : []), p.kind === 'employee' ? 'Employee' : p.kind === 'guest' ? 'Guest' : 'Added', p.guest_of || '']);
  const blank = head.map(() => '');
  const summary = [blank, ['Size', ...(o.cuts ? ['Cut'] : []), 'Quantity', ...head.slice(o.cuts ? 3 : 2).map(() => '')]]
    .concat(d.order_list.map(g => [g.size, ...(o.cuts ? [g.cut] : []), g.qty, ...head.slice(o.cuts ? 3 : 2).map(() => '')]))
    .concat([['Total', ...(o.cuts ? [''] : []), d.order_list.reduce((a, g) => a + g.qty, 0), ...head.slice(o.cuts ? 3 : 2).map(() => '')]]);
  res.type('text/csv').attachment(fileName(o, 'csv')).send(toCsv(head, rows.concat(summary)));
});
const PRINT_JS = 'window.onload=function(){window.print()}';
const PRINT_HASH = 'sha256-' + crypto.createHash('sha256').update(PRINT_JS).digest('base64');
// Printable order sheet (opens the print dialog). Save as PDF from there.
const h = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
r.get('/shirt-orders/:id/sheet', async (req, res) => {
  const o = await getO(int(req.params.id, 'id', { min: 1 }));
  const d = await board(o);
  const left = d.people.filter(p => !p.size && !p.cancelled);
  const total = d.order_list.reduce((a, g) => a + g.qty, 0);
  const img = o.design ? `<img src="data:${o.design_type};base64,${o.design.toString('base64')}" alt="">` : '';
  res.type('html').set('Cache-Control', 'no-store')
    .set('Content-Security-Policy', `default-src 'none'; img-src data:; style-src 'unsafe-inline'; script-src '${PRINT_HASH}'; frame-ancestors 'none'`).send(`<!DOCTYPE html><html><head><meta charset="utf-8"><title>${h(o.title)} shirt order</title>
<style>body{font:15px Arial,sans-serif;color:#111;margin:36px}h1{color:#1b2560;margin:0 0 4px}p{margin:0 0 16px;color:#444}table{border-collapse:collapse;width:100%}
th,td{border:1px solid #bbb;padding:8px;text-align:left;vertical-align:top}th{background:#1b2560;color:#fff}td.c{font-weight:bold;font-size:18px;text-align:center}
img{width:200px;float:right;margin:0 0 12px 16px}.sw{display:inline-block;width:14px;height:14px;border-radius:3px;vertical-align:-2px;border:1px solid #999;background:${h(o.shirt_color)}}
@media print{body{margin:18px}}</style></head><body>${img}<h1>${h(o.title)} shirt order</h1>
<p><span class="sw"></span> ${h(o.shirt_note || 'Shirt color shown')}<br>Printed ${h(new Date().toLocaleDateString('en-US', { timeZone: 'America/Chicago', month: 'long', day: 'numeric', year: 'numeric' }))}</p>
<table><tr><th>Size</th><th>Qty</th><th>Names</th></tr>${d.order_list.map(g => `<tr><td><b>${h(g.size)}</b> ${h(g.cut)}</td><td class="c">${g.qty}</td><td>${g.names.map(h).join(', ')}</td></tr>`).join('')}
<tr><td><b>Total</b></td><td class="c">${total}</td><td></td></tr></table>
${left.length ? `<p style="margin-top:16px"><b>Still need a size (${left.length}):</b> ${left.map(p => h(p.name)).join(', ')}</p>` : ''}
<script>${PRINT_JS}</script></body></html>`);
});

module.exports = { name, migrate, router: r, perms, WRAP_NAMES, cleanName };
