'use strict';
// Rewards store: spend points on gift cards and employee-only CNB gear. Live from the preview's Rewards page
// (employees) and Rewards store back office (admin), mockup v89.
// Rules (Eddie, Nov 15 2026):
//   - Each item has a real photo (admins upload it), a points price and a shelf count. "On shelf" drops the moment
//     someone redeems, so employees never order something that isn't there.
//   - The Culture Committee (Eddie Montoya or Mia Rivera), not HR, hands out rewards; new requests notify the people
//     who fulfill them. Requested > Sent (branch courier, interoffice, mail, in person; date; tracking or note) > Delivered.
//     Cancel and refund puts the item back on the shelf and returns the points.
//   - Redemptions are NOT reported through payroll: no payroll wording anywhere.
//   - Points balance = points earned (src/points.js, from the "points count from" date) minus points spent on requests
//     that weren't cancelled.
const express = require('express');
const { q, one, many, tx, audit, setting } = require('../db');
const { Bad, str, int, oneOf, isoDate, today, toCsv } = require('../util');
const P = require('../points');

const name = 'store';
const METHODS = ['Branch courier', 'Interoffice', 'Mail', 'In person'];

async function migrate(pool) {
  await pool.query(`CREATE TABLE IF NOT EXISTS store_items (
    id serial PRIMARY KEY,
    name text NOT NULL,
    sub text NOT NULL DEFAULT '',
    sku text,
    points numeric(10,2) NOT NULL CHECK (points > 0),
    unit_cost numeric(10,2) NOT NULL DEFAULT 0 CHECK (unit_cost >= 0),
    stock int NOT NULL DEFAULT 0 CHECK (stock >= 0),
    low_alert int NOT NULL DEFAULT 5 CHECK (low_alert >= 0),
    sizes text[] NOT NULL DEFAULT '{}',
    photo bytea,
    active boolean NOT NULL DEFAULT true,
    sort int NOT NULL DEFAULT 0,
    created_by int REFERENCES employees(id),
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now())`);
  await pool.query(`CREATE TABLE IF NOT EXISTS store_orders (
    id serial PRIMARY KEY,
    employee_id int NOT NULL REFERENCES employees(id),
    item_id int NOT NULL REFERENCES store_items(id),
    item_name text NOT NULL,
    size text,
    points numeric(10,2) NOT NULL,
    unit_cost numeric(10,2) NOT NULL DEFAULT 0,
    status text NOT NULL DEFAULT 'Requested' CHECK (status IN ('Requested','Sent','Delivered','Cancelled')),
    sent_method text,
    sent_date date,
    sent_ref text,
    sent_by int REFERENCES employees(id),
    delivered_date date,
    cancelled_by int REFERENCES employees(id),
    cancel_note text,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now())`);
  await pool.query(`CREATE INDEX IF NOT EXISTS store_orders_emp_idx ON store_orders(employee_id)`);
  await pool.query(`CREATE TABLE IF NOT EXISTS store_stock_log (
    id serial PRIMARY KEY,
    item_id int NOT NULL REFERENCES store_items(id) ON DELETE CASCADE,
    qty int NOT NULL,
    unit_cost numeric(10,2),
    note text NOT NULL DEFAULT '',
    order_id int REFERENCES store_orders(id) ON DELETE SET NULL,
    by_id int REFERENCES employees(id),
    at timestamptz NOT NULL DEFAULT now())`);
  // Points earned before this date don't count toward the store balance (admin setting).
  await pool.query(`INSERT INTO settings (key, value) VALUES ('store_points_from', '"2026-01-01"') ON CONFLICT DO NOTHING`);
}

const num = v => Number(v);
const ymd = d => (d ? (typeof d === 'string' ? d.slice(0, 10) : new Date(d).toISOString().slice(0, 10)) : null);
async function pointsFrom() { return String(await setting('store_points_from', '2026-01-01')).slice(0, 10); }
async function balanceOf(employeeId, client) {
  const from = await pointsFrom();
  const lines = await P.ledger({ employeeIds: [employeeId], from, to: today() });
  const earned = P.round2(lines.reduce((a, l) => a + l.points, 0));
  const spent = num((await (client || { query: q }).query(`SELECT COALESCE(sum(points),0) AS s FROM store_orders WHERE employee_id=$1 AND status <> 'Cancelled' AND created_at >= $2::date`, [employeeId, from])).rows[0].s);
  return { earned, spent: P.round2(spent), balance: P.round2(earned - spent), from };
}
const shapeItem = (it, admin) => ({ id: it.id, name: it.name, sub: it.sub, points: num(it.points), stock: it.stock, sizes: it.sizes || [], hasPhoto: !!it.has_photo,
  ...(admin ? { sku: it.sku, unit_cost: num(it.unit_cost), low_alert: it.low_alert, active: it.active, sort: it.sort } : {}) });
const ITEM_COLS = `id, name, sub, sku, points, unit_cost, stock, low_alert, sizes, active, sort, photo IS NOT NULL AS has_photo`;

const r = express.Router();
const signedIn = (req, res, next) => {
  if (!req.user) return res.status(401).json({ error: 'Please sign in.' });
  if (req.user.must_change) return res.status(403).json({ error: 'Please set a new password first.', mustChange: true });
  next();
};
// The Culture Committee hands out rewards; Administrators and the Culture Committee role run the store.
const canManage = user => (user.roles || []).some(x => x === 'admin' || x === 'ccm');
const manage = (req, res, next) => signedIn(req, res, () => (canManage(req.user) ? next() : res.status(403).json({ error: "You don't have access to that." })));
async function perms(user) { return canManage(user) ? ['store.manage'] : []; }

async function tellManagers(title, body) {
  try {
    const ids = (await many(`SELECT id FROM employees WHERE active AND roles && ARRAY['admin','ccm']::text[]`)).map(x => x.id);
    await require('../push').sendTo(ids, { title, body, url: '/#/admin/store', tag: 'store' });
  } catch (e) { console.error('store notice:', e.message); }
}

// ================= employees =================
r.get('/store', signedIn, async (req, res) => {
  const items = await many(`SELECT ${ITEM_COLS} FROM store_items WHERE active ORDER BY sort, id`);
  const orders = await many(`SELECT id, item_name, size, points, status, sent_method, sent_date, delivered_date, created_at FROM store_orders WHERE employee_id=$1 ORDER BY id DESC LIMIT 50`, [req.user.id]);
  res.json({ items: items.map(it => shapeItem(it)), points: await balanceOf(req.user.id), rules: await P.rules(),
    orders: orders.map(o => ({ ...o, points: num(o.points), sent_date: ymd(o.sent_date), delivered_date: ymd(o.delivered_date) })) });
});
r.get('/store/items/:id/photo', signedIn, async (req, res) => {
  const it = await one('SELECT photo FROM store_items WHERE id=$1', [int(req.params.id, 'id', { min: 1 })]);
  if (!it || !it.photo) return res.status(404).end();
  res.set('Cache-Control', 'private, max-age=300').type('image/jpeg').send(it.photo);
});

r.post('/store/redeem', signedIn, async (req, res) => {
  const b = req.body || {};
  const itemId = int(b.item_id, 'Item', { min: 1 });
  const out = await tx(async c => {
    // One redemption at a time per person, so two quick taps can't spend the same points twice.
    await c.query('SELECT pg_advisory_xact_lock(424242, $1)', [req.user.id]);
    const it = (await c.query('SELECT * FROM store_items WHERE id=$1 FOR UPDATE', [itemId])).rows[0];
    if (!it || !it.active) throw new Bad('That item is no longer in the store.', 404);
    if (it.stock <= 0) throw new Bad('That item is out of stock.', 409);
    let size = null;
    if (it.sizes.length) { size = oneOf(String(b.size || ''), 'Size', it.sizes); }
    const bal = await balanceOf(req.user.id, c);
    if (bal.balance < num(it.points)) throw new Bad(`You need ${P.round2(num(it.points) - bal.balance)} more points.`);
    const o = (await c.query(`INSERT INTO store_orders (employee_id, item_id, item_name, size, points, unit_cost) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id`,
      [req.user.id, it.id, it.name, size, it.points, it.unit_cost])).rows[0];
    await c.query('UPDATE store_items SET stock=stock-1, updated_at=now() WHERE id=$1', [it.id]);
    await c.query(`INSERT INTO store_stock_log (item_id, qty, note, order_id, by_id) VALUES ($1,-1,$2,$3,$4)`, [it.id, `Request #${o.id}`, o.id, req.user.id]);
    return { order: o.id, it, left: it.stock - 1, balance: P.round2(bal.balance - num(it.points)) };
  });
  await audit(req.user.id, 'store.redeem', `store_order:${out.order}`, { item: out.it.name, points: num(out.it.points) });
  const who = await one('SELECT first_name, last_name FROM employees WHERE id=$1', [req.user.id]);
  await tellManagers('New reward request', `${who.first_name} ${who.last_name}: ${out.it.name} (#${out.order}).`);
  if (out.left <= out.it.low_alert) await tellManagers(out.left ? 'Running low' : 'Out of stock', `${out.it.name}: ${out.left} left on the shelf.`);
  res.json({ ok: true, order: out.order, balance: out.balance });
});

// ================= admin =================
r.get('/admin/store', manage, async (req, res) => {
  const items = await many(`SELECT ${ITEM_COLS} FROM store_items ORDER BY active DESC, sort, id`);
  const orders = await many(`SELECT o.*, e.first_name, e.last_name, m.name AS market, s.first_name || ' ' || s.last_name AS sent_by_name
    FROM store_orders o JOIN employees e ON e.id=o.employee_id JOIN markets m ON m.id=e.market_id LEFT JOIN employees s ON s.id=o.sent_by
    ORDER BY o.id DESC LIMIT 2000`);
  const log = await many(`SELECT l.*, i.name AS item, b.first_name || ' ' || b.last_name AS by_name FROM store_stock_log l JOIN store_items i ON i.id=l.item_id
    LEFT JOIN employees b ON b.id=l.by_id WHERE l.order_id IS NULL ORDER BY l.at DESC LIMIT 100`);
  const open = new Map();
  orders.filter(o => o.status === 'Requested' || o.status === 'Sent').forEach(o => open.set(o.item_id, (open.get(o.item_id) || 0) + 1));
  res.json({
    items: items.map(it => ({ ...shapeItem(it, true), undelivered: open.get(it.id) || 0 })),
    orders: orders.map(o => ({ id: o.id, date: ymd(o.created_at), name: `${o.first_name} ${o.last_name}`, market: o.market, item_id: o.item_id, item: o.item_name, size: o.size,
      points: num(o.points), unit_cost: num(o.unit_cost), status: o.status, sent: o.sent_date ? { date: ymd(o.sent_date), method: o.sent_method, ref: o.sent_ref, by: o.sent_by_name } : null,
      done: ymd(o.delivered_date), cancel_note: o.cancel_note })),
    log: log.map(l => ({ date: ymd(l.at), item: l.item, qty: l.qty, unit: l.unit_cost == null ? null : num(l.unit_cost), note: l.note, by: l.by_name })),
    methods: METHODS, pointsFrom: await pointsFrom(), today: today()
  });
});

function readPhoto(v) {
  if (v === undefined) return undefined;
  if (v === null || v === '') return null;
  const buf = Buffer.from(String(v).replace(/^data:image\/jpeg;base64,/, ''), 'base64');
  if (!(buf[0] === 0xff && buf[1] === 0xd8)) throw new Bad('The photo could not be read. Try a different photo.');
  if (buf.length > 1200 * 1024) throw new Bad('The photo is too large.');
  return buf;
}
function readItem(b) {
  const sizes = (Array.isArray(b.sizes) ? b.sizes : String(b.sizes || '').split(',')).map(x => String(x).trim()).filter(Boolean);
  if (sizes.length > 12 || sizes.some(x => x.length > 12)) throw new Bad('Sizes: up to 12, each short (like S, M, L, XL).');
  const pts = Number(b.points);
  if (!Number.isFinite(pts) || pts <= 0 || pts > 100000) throw new Bad('Points price is not valid.');
  const cost = Number(b.unit_cost || 0);
  if (!Number.isFinite(cost) || cost < 0 || cost > 100000) throw new Bad('Cost each is not valid.');
  return { name: str(b.name, 'Reward name', { max: 80 }), sub: str(b.sub, 'Short description', { max: 160, required: false }) || '', sku: str(b.sku, 'SKU', { max: 40, required: false }),
    points: Math.round(pts * 100) / 100, unit_cost: Math.round(cost * 100) / 100, low_alert: int(b.low_alert == null ? 5 : b.low_alert, 'Low alert', { min: 0, max: 100000 }),
    sizes: [...new Set(sizes)], active: b.active === undefined ? true : !!b.active, sort: int(b.sort == null ? 0 : b.sort, 'Order', { min: 0, max: 1000 }) };
}
r.post('/admin/store/items', manage, async (req, res) => {
  const d = readItem(req.body || {});
  const stock = int((req.body || {}).stock == null ? 0 : req.body.stock, 'Starting count', { min: 0, max: 100000 });
  const photo = readPhoto(req.body.photo) || null;
  const row = await one(`INSERT INTO store_items (name, sub, sku, points, unit_cost, low_alert, sizes, active, sort, stock, photo, created_by)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) RETURNING id`, [d.name, d.sub, d.sku, d.points, d.unit_cost, d.low_alert, d.sizes, d.active, d.sort, stock, photo, req.user.id]);
  if (stock) await q(`INSERT INTO store_stock_log (item_id, qty, unit_cost, note, by_id) VALUES ($1,$2,$3,'Starting count',$4)`, [row.id, stock, d.unit_cost, req.user.id]);
  await audit(req.user.id, 'store.item_create', `store_item:${row.id}`, { name: d.name, points: d.points });
  res.json({ id: row.id });
});
r.put('/admin/store/items/:id', manage, async (req, res) => {
  const id = int(req.params.id, 'id', { min: 1 });
  const cur = await one('SELECT id FROM store_items WHERE id=$1', [id]);
  if (!cur) throw new Bad('Not found.', 404);
  const d = readItem(req.body || {});
  const photo = readPhoto(req.body.photo);
  await q(`UPDATE store_items SET name=$2, sub=$3, sku=$4, points=$5, unit_cost=$6, low_alert=$7, sizes=$8, active=$9, sort=$10${photo !== undefined ? ', photo=$11' : ''}, updated_at=now() WHERE id=$1`,
    [id, d.name, d.sub, d.sku, d.points, d.unit_cost, d.low_alert, d.sizes, d.active, d.sort, ...(photo !== undefined ? [photo] : [])]);
  await audit(req.user.id, 'store.item_edit', `store_item:${id}`, { name: d.name, points: d.points, active: d.active });
  res.json({ ok: true });
});
r.patch('/admin/store/items/:id/low', manage, async (req, res) => {
  const id = int(req.params.id, 'id', { min: 1 });
  await q('UPDATE store_items SET low_alert=$2, updated_at=now() WHERE id=$1', [id, int((req.body || {}).low_alert, 'Low alert', { min: 0, max: 100000 })]);
  res.json({ ok: true });
});
// Receive stock (adds to the shelf, with cost) or adjust to the actual count.
r.post('/admin/store/items/:id/stock', manage, async (req, res) => {
  const id = int(req.params.id, 'id', { min: 1 });
  const b = req.body || {};
  const mode = oneOf(b.mode, 'Mode', ['recv', 'adj']);
  const qty = int(b.qty, mode === 'recv' ? 'How many came in' : 'Actual count', { min: mode === 'recv' ? 1 : 0, max: 100000 });
  const note = str(b.note, 'Note', { max: 200, required: false }) || (mode === 'recv' ? 'Received' : 'Count adjusted');
  const out = await tx(async c => {
    const it = (await c.query('SELECT * FROM store_items WHERE id=$1 FOR UPDATE', [id])).rows[0];
    if (!it) throw new Bad('Not found.', 404);
    let delta = qty, cost = null;
    if (mode === 'recv') {
      cost = b.unit_cost == null || b.unit_cost === '' ? num(it.unit_cost) : Number(b.unit_cost);
      if (!Number.isFinite(cost) || cost < 0) throw new Bad('Cost per item is not valid.');
      await c.query('UPDATE store_items SET stock=stock+$2, unit_cost=$3, updated_at=now() WHERE id=$1', [id, qty, cost]);
    } else {
      delta = qty - it.stock;
      if (!delta) throw new Bad('That matches the count already on file.');
      await c.query('UPDATE store_items SET stock=$2, updated_at=now() WHERE id=$1', [id, qty]);
    }
    await c.query('INSERT INTO store_stock_log (item_id, qty, unit_cost, note, by_id) VALUES ($1,$2,$3,$4,$5)', [id, delta, cost, note, req.user.id]);
    return { delta };
  });
  await audit(req.user.id, mode === 'recv' ? 'store.receive' : 'store.adjust', `store_item:${id}`, { qty: out.delta });
  res.json({ ok: true });
});

// Requested > Sent > Delivered, or cancel and refund.
r.post('/admin/store/orders/:id', manage, async (req, res) => {
  const id = int(req.params.id, 'id', { min: 1 });
  const b = req.body || {};
  const to = oneOf(b.status, 'Status', ['Sent', 'Delivered', 'Cancelled']);
  await tx(async c => {
    const o = (await c.query('SELECT * FROM store_orders WHERE id=$1 FOR UPDATE', [id])).rows[0];
    if (!o) throw new Bad('Not found.', 404);
    if (o.status === 'Delivered' || o.status === 'Cancelled') throw new Bad(`That request is already ${o.status.toLowerCase()}.`);
    if (to === 'Cancelled') {
      await c.query(`UPDATE store_orders SET status='Cancelled', cancelled_by=$2, cancel_note=$3, updated_at=now() WHERE id=$1`, [id, req.user.id, str(b.note, 'Note', { max: 300, required: false })]);
      await c.query('UPDATE store_items SET stock=stock+1, updated_at=now() WHERE id=$1', [o.item_id]);
      await c.query(`INSERT INTO store_stock_log (item_id, qty, note, order_id, by_id) VALUES ($1,1,$2,$3,$4)`, [o.item_id, `Request #${id} cancelled`, id, req.user.id]);
      return;
    }
    const date = isoDate(b.date || today(), 'Date');
    if (to === 'Sent' || !o.sent_date) {
      const method = oneOf(b.method || (to === 'Delivered' ? 'In person' : ''), 'How', METHODS);
      await c.query(`UPDATE store_orders SET status=$2, sent_method=$3, sent_date=$4, sent_ref=$5, sent_by=$6, updated_at=now() WHERE id=$1`,
        [id, to === 'Sent' ? 'Sent' : 'Delivered', method, date, str(b.ref, 'Tracking or note', { max: 200, required: false }), req.user.id]);
    }
    if (to === 'Delivered') await c.query(`UPDATE store_orders SET status='Delivered', delivered_date=$2, updated_at=now() WHERE id=$1`, [id, date]);
  });
  const o = await one('SELECT employee_id, item_name FROM store_orders WHERE id=$1', [id]);
  if (to !== 'Delivered' || b.notify !== false) {
    const msg = { Sent: `Your ${o.item_name} is on the way.`, Delivered: `Your ${o.item_name} was delivered. Enjoy!`, Cancelled: `Your ${o.item_name} request was cancelled and your points are back.` }[to];
    try { await require('../push').sendTo([o.employee_id], { title: 'Rewards store', body: msg, url: '/#/rewards', tag: 'store-' + id }); } catch (e) { /* notices are best effort */ }
  }
  await audit(req.user.id, 'store.order_' + to.toLowerCase(), `store_order:${id}`);
  res.json({ ok: true });
});

// Report CSV for a period: every request with its status, cost and how it was sent.
r.get('/admin/store/report.csv', manage, async (req, res) => {
  const from = isoDate(req.query.from || '2000-01-01', 'From');
  const rows = await many(`SELECT o.*, e.first_name, e.last_name, m.name AS market, s.first_name || ' ' || s.last_name AS sent_by_name FROM store_orders o
    JOIN employees e ON e.id=o.employee_id JOIN markets m ON m.id=e.market_id LEFT JOIN employees s ON s.id=o.sent_by
    WHERE (o.created_at AT TIME ZONE 'America/Chicago')::date >= $1 OR o.sent_date >= $1 ORDER BY o.id`, [from]);
  const csv = toCsv(['Request', 'Requested', 'Employee', 'Market', 'Reward', 'Size', 'Points', 'Cost', 'Status', 'Sent', 'How', 'Tracking or note', 'Logged by', 'Delivered'],
    rows.map(o => [o.id, ymd(o.created_at), `${o.first_name} ${o.last_name}`, o.market, o.item_name, o.size || '', num(o.points), num(o.unit_cost).toFixed(2), o.status,
      ymd(o.sent_date) || '', o.sent_method || '', o.sent_ref || '', o.sent_by_name || '', ymd(o.delivered_date) || '']));
  await audit(req.user.id, 'store.report', 'store', { from });
  res.type('text/csv').set('Content-Disposition', `attachment; filename="rewards-store-${from}.csv"`).send(csv);
});

r.put('/admin/store/settings', manage, async (req, res) => {
  if (!(req.user.roles || []).includes('admin')) throw new Bad('Only Administrators change this.', 403);
  const from = isoDate((req.body || {}).points_from, 'Points count from');
  await q(`INSERT INTO settings (key, value) VALUES ('store_points_from', $1) ON CONFLICT (key) DO UPDATE SET value=EXCLUDED.value`, [JSON.stringify(from)]);
  await audit(req.user.id, 'store.settings', 'store', { points_from: from });
  res.json({ ok: true });
});

module.exports = { name, migrate, router: r, perms, balanceOf };
