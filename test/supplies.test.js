'use strict';
// Supplies: order for a branch, manager approves (never your own), courier email held until email is on, Friday delivery,
// stock held then issued, lead-time reorder alerts, officers-only Marketing Swag, CSV import, Clover read + print (mocked).
const test = require('node:test');
const assert = require('node:assert/strict');
if (process.env.TEST_DATABASE_URL) process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
const S = require('../src/modules/supplies');

test('delivery Friday: Mon-Thu -> that Friday; Fri/Sat/Sun -> next Friday', () => {
  assert.equal(S.deliveryFriday('2026-12-14'), '2026-12-18'); // Monday
  assert.equal(S.deliveryFriday('2026-12-17'), '2026-12-18'); // Thursday
  assert.equal(S.deliveryFriday('2026-12-18'), '2026-12-25'); // Friday -> following Friday
  assert.equal(S.deliveryFriday('2026-12-19'), '2026-12-25'); // Saturday
  assert.equal(S.deliveryFriday('2026-12-20'), '2026-12-25'); // Sunday
});
test('vendor lead time words', () => {
  assert.equal(S.leadDays('2 weeks'), 14); assert.equal(S.leadDays('6 weeks'), 42); assert.equal(S.leadDays('6 months'), 182);
  assert.equal(S.leadDays('10'), 10); assert.ok(Number.isNaN(S.leadDays('soon')));
});
test('forecast: lead time drives the reorder alert', () => {
  const f = { held: new Map(), used: new Map([[1, 90]]), onOrder: new Map(), last: new Map() }; // 1 a day
  const it = { id: 1, stock: 30, reorder_point: 5, lead_days: 42 };
  const fc = S.forecast(it, f, '2026-12-16');
  assert.equal(fc.status, 'reorder'); assert.equal(fc.daysLeft, 30); assert.equal(fc.runsOut, '2027-01-15');
  assert.equal(S.forecast({ ...it, lead_days: 14 }, f, '2026-12-16').status, 'ok');
  f.onOrder.set(1, { n: 50, next: '2027-01-20' });
  assert.equal(S.forecast(it, f, '2026-12-16').status, 'on_order');
});

if (!process.env.TEST_DATABASE_URL) { test('supplies API tests', { skip: 'TEST_DATABASE_URL not set' }, () => {}); return; }
process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
const { pool, one, q } = require('../src/db');
const { migrate } = require('../db/migrate');
const { createApp } = require('../src/server');
const { makeClient, addPerson } = require('./_client');
const clover = require('../src/clover');

let base, server; const Client = makeClient(() => base, { one, q }); const C = {}; const id = {}; let ops, mkt, br;
test.before(async () => {
  await migrate();
  await q('TRUNCATE supply_emails, supply_stock_log, supply_restocks, supply_order_lines, supply_orders, supply_items, supply_division_staff, sessions, audit_log, employees RESTART IDENTITY CASCADE');
  id.admin = await addPerson({ one }, 'P-1', 'ada.admin', { roles: ['admin'] });
  id.mgr = await addPerson({ one }, 'P-2', 'max.mgr');
  id.emp = await addPerson({ one }, 'P-3', 'emma.emp');
  id.mkt = await addPerson({ one }, 'P-4', 'mia.mkt', { roles: ['mkt'] });
  id.off = await addPerson({ one }, 'P-5', 'otto.off', { officer: true });
  br = (await one(`INSERT INTO branches (name, market_id) VALUES ('Supply Test Branch', (SELECT id FROM markets LIMIT 1)) ON CONFLICT (name) DO UPDATE SET name=EXCLUDED.name RETURNING id`)).id;
  await q('UPDATE employees SET branch_id=$1 WHERE id = ANY($2::int[])', [br, [id.emp, id.off, id.mgr]]);
  await q('UPDATE employees SET manager_id=$1 WHERE id=$2', [id.mgr, id.emp]);
  ops = (await one(`SELECT id FROM supply_divisions WHERE name='Branch and Operations Supplies'`)).id;
  mkt = (await one(`SELECT id FROM supply_divisions WHERE name='Marketing Swag'`)).id;
  await S.addPlaceholders(pool, { ops, mkt });
  await q(`UPDATE supply_divisions SET notify_emails='{}', auto_under=0`);
  await q(`UPDATE settings SET value='"off"' WHERE key='supplies_clover_mode'`);
  server = createApp().listen(0); await new Promise(r => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
  for (const k of ['admin', 'mgr', 'emp', 'mkt', 'off']) C[k] = await new Client().login({ admin: 'ada.admin', mgr: 'max.mgr', emp: 'emma.emp', mkt: 'mia.mkt', off: 'otto.off' }[k]);
});
test.after(async () => { server.close(); await pool.end(); });

let slips, pens;
test('admin adds items; placeholders are hidden from employees and cannot be ordered', async () => {
  assert.equal((await C.emp.post('/api/admin/supplies/items', { division_id: ops, name: 'x' })).status, 403);
  slips = (await C.admin.post('/api/admin/supplies/items', { division_id: ops, name: 'Deposit slips', category: 'Teller', unit: 'box', vendor: 'Acme Forms', unit_cost: 18.5, stock: 10, reorder_point: 3, lead_days: '2 weeks', max: 5 })).data.id;
  pens = (await C.mkt.post('/api/admin/supplies/items', { division_id: mkt, name: 'CNB pens', unit: 'box of 50', vendor: 'Promo Co', unit_cost: 35, stock: 4, lead_days: '6 months' })).data.id;
  assert.equal((await C.mkt.post('/api/admin/supplies/items', { division_id: ops, name: 'nope' })).status, 403, 'Marketing manages only Marketing Swag');
  const s = (await C.emp.get('/api/supplies')).data;
  assert.ok(s.items.some(i => i.id === slips)); assert.ok(!s.items.some(i => i.placeholder));
  assert.ok(!s.items.some(i => i.id === pens), 'Marketing Swag is officers only');
  assert.equal(s.items[0].unit_cost, undefined, 'employees never see cost');
  const a = (await C.admin.get('/api/admin/supplies')).data;
  const ph = a.items.find(i => i.placeholder);
  assert.ok(ph);
  assert.equal((await C.admin.post('/api/supplies/orders', { division_id: ph.division_id, for_kind: 'branch', branch_id: br, lines: [{ item_id: ph.id, qty: 1 }] })).status, 409);
});

let o1;
test('order: held stock, Friday delivery, manager approves, never your own', async () => {
  assert.equal((await C.emp.post('/api/supplies/orders', { division_id: ops, for_kind: 'branch', lines: [{ item_id: slips, qty: 6 }] })).status, 400, 'max 5 per order');
  const r = await C.emp.post('/api/supplies/orders', { division_id: ops, for_kind: 'branch', lines: [{ item_id: slips, qty: 4 }], note: 'Drive-thru is out' });
  assert.equal(r.status, 200, JSON.stringify(r.data)); assert.equal(r.data.status, 'Pending'); o1 = r.data.id;
  assert.equal(r.data.expected, S.deliveryFriday(require('../src/util').today()));
  assert.equal((await C.off.post('/api/supplies/orders', { division_id: ops, for_kind: 'branch', lines: [{ item_id: slips, qty: 5 }] })).data.status, 'Pending');
  assert.equal((await C.emp.post('/api/supplies/orders', { division_id: ops, for_kind: 'branch', lines: [{ item_id: slips, qty: 2 }] })).status, 409, 'only 1 left after holds');
  assert.equal((await C.mkt.post(`/api/supplies/orders/${o1}/decide`, { decision: 'approve' })).status, 403, 'not their division or report');
  assert.equal((await C.emp.post(`/api/supplies/orders/${o1}/decide`, { decision: 'approve' })).status, 403, 'not your own');
  const ap = (await C.mgr.get('/api/supplies/approvals')).data;
  assert.equal(ap.waiting.length, 1); assert.equal(ap.waiting[0].id, o1);
  assert.equal((await C.mgr.post(`/api/supplies/orders/${o1}/decide`, { decision: 'approve' })).status, 200);
  const m = await one('SELECT * FROM supply_emails WHERE order_id=$1', [o1]);
  assert.equal(m.status, 'held'); assert.equal(m.to_addr, null, 'no courier address yet');
  assert.match(m.body, /left after this order: 1/); assert.match(m.body, /Drive-thru is out/);
});

test('courier email: held while email is off, sent once it is on', async () => {
  const d = (await C.admin.get('/api/admin/supplies')).data.divisions.find(x => x.id === ops);
  assert.equal((await C.admin.put(`/api/admin/supplies/divisions/${ops}`, { ...d, notify_emails: 'courier@cnbtx.com' })).status, 200);
  assert.equal((await C.mgr.put(`/api/admin/supplies/divisions/${ops}`, { ...d })).status, 403);
  const p = (await C.admin.get('/api/supplies/approvals')).data.waiting.find(x => x.who.startsWith('otto'));
  await C.admin.post(`/api/supplies/orders/${p.id}/decide`, { decision: 'deny', note: 'Already sent last week' });
  // second order, approved by division staff (admin) since Otto has no manager -> would be; use emp again
  const r = await C.emp.post('/api/supplies/orders', { division_id: ops, for_kind: 'branch', lines: [{ item_id: slips, qty: 1 }] });
  await C.mgr.post(`/api/supplies/orders/${r.data.id}/decide`, { decision: 'approve' });
  assert.equal((await one('SELECT status FROM supply_emails WHERE order_id=$1', [r.data.id])).status, 'held');
  const mail = require('../src/mail'); const sent = [];
  Object.assign(process.env, { MAIL_PROVIDER: 'postmark', POSTMARK_SERVER_TOKEN: 't', PUBLIC_BASE_URL: 'https://x.test', MAIL_LIVE: 'true' });
  mail._setFetch(async (u, o) => { sent.push(JSON.parse(o.body)); return { ok: true, status: 200, json: async () => ({ ErrorCode: 0, MessageID: 'm1' }) }; });
  await S.sendHeld();
  for (const k of ['MAIL_PROVIDER', 'POSTMARK_SERVER_TOKEN', 'MAIL_LIVE']) delete process.env[k];
  assert.equal(sent.length, 1); assert.equal(sent[0].To, 'courier@cnbtx.com'); assert.match(sent[0].Subject, /Supply Test Branch/);
  assert.equal((await one('SELECT status FROM supply_emails WHERE order_id=$1', [r.data.id])).status, 'sent');
});

test('sent takes it off the shelf; orderer marks it received; reorder alert with lead time', async () => {
  assert.equal((await C.admin.post(`/api/admin/supplies/orders/${o1}`, { status: 'Sent' })).status, 200);
  assert.equal((await C.emp.post(`/api/supplies/orders/${o1}/received`)).status, 200);
  const a = (await C.admin.get('/api/admin/supplies')).data;
  const it = a.items.find(i => i.id === slips);
  assert.equal(it.stock, 6); assert.equal(it.usedRecent, 4);
  assert.equal(it.status, 'ok');
  await q(`UPDATE supply_items SET reorder_point=6 WHERE id=$1`, [slips]);
  assert.ok((await S.lowStockAlerts()) >= 1);
  assert.equal(await S.lowStockAlerts(), 0, 'alerts once');
  const rs = await C.admin.post('/api/admin/supplies/restocks', { item_id: slips, qty: 50, unit_cost: 19, ref: 'PO 1' });
  assert.equal(rs.status, 200);
  let x = (await C.admin.get('/api/admin/supplies')).data.items.find(i => i.id === slips);
  assert.equal(x.status, 'on_order'); assert.equal(x.lastRestock.qty, 50);
  await C.admin.post(`/api/admin/supplies/restocks/${rs.data.id}/receive`, {});
  x = (await C.admin.get('/api/admin/supplies')).data.items.find(i => i.id === slips);
  assert.equal(x.stock, 56); assert.equal(x.unit_cost, 19); assert.equal(x.status, 'ok');
});

test('Marketing Swag: officers order, Marketing approves; report CSV by branch', async () => {
  assert.equal((await C.emp.post('/api/supplies/orders', { division_id: mkt, for_kind: 'branch', lines: [{ item_id: pens, qty: 1 }] })).status, 403);
  const r = await C.off.post('/api/supplies/orders', { division_id: mkt, for_kind: 'branch', lines: [{ item_id: pens, qty: 2 }] });
  assert.equal(r.data.status, 'Pending');
  assert.equal((await C.mgr.post(`/api/supplies/orders/${r.data.id}/decide`, { decision: 'approve' })).status, 403);
  assert.equal((await C.mkt.post(`/api/supplies/orders/${r.data.id}/decide`, { decision: 'approve' })).status, 200);
  const csv = (await C.admin.get('/api/admin/supplies/report.csv')).data;
  assert.match(csv, /Deposit slips/); assert.match(csv, /Supply Test Branch/); assert.match(csv, /Acme Forms/);
  const mcsv = (await C.mkt.get('/api/admin/supplies/report.csv')).data;
  assert.ok(!/Deposit slips/.test(mcsv), 'Marketing sees only its own division');
});

test('CSV import: dry run, then add', async () => {
  const csv = 'Division,Item,Category,Unit,Vendor,Vendor item number,Cost each,On hand,Reorder point,Reorder quantity,Vendor lead time,Most per order\n'
    + 'Branch and Operations Supplies,Coin wrappers,Teller,box,Acme,CW1,$9.00,20,5,20,6 weeks,\nNope,Bad,,,,,,,,,,\n';
  const d = (await C.admin.post('/api/admin/supplies/import', { csv })).data;
  assert.equal(d.add, 1); assert.equal(d.errors.length, 1); assert.equal(d.dry, true);
  assert.equal((await C.admin.post('/api/admin/supplies/import', { csv, dry: false })).data.add, 1);
  const it = await one(`SELECT * FROM supply_items WHERE name='Coin wrappers'`);
  assert.equal(it.lead_days, 42); assert.equal(Number(it.stock), 20);
});

test('Clover: off by default; read pulls counts; print is double-locked', async () => {
  assert.equal((await C.admin.put('/api/admin/supplies/clover', { mode: 'read' })).status, 400, 'needs keys in Render');
  Object.assign(process.env, { CLOVER_MERCHANT_ID: 'M1', CLOVER_API_TOKEN: 'tok' });
  const calls = [];
  clover._setFetch(async (u, o) => {
    calls.push([o.method, u]);
    if (/\/items\?/.test(u)) return { ok: true, status: 200, json: async () => ({ elements: [{ id: 'CLV1', name: 'Receipt paper', cost: 1250, itemStock: { quantity: 33 } }] }) };
    if (/\/orders$/.test(u)) return { ok: true, status: 200, json: async () => ({ id: 'ORD1' }) };
    if (/line_items/.test(u)) return { ok: true, status: 200, json: async () => ({ id: 'L1' }) };
    if (/print_event/.test(u)) return { ok: true, status: 200, json: async () => ({ id: 'P1', state: 'CREATED' }) };
    return { ok: false, status: 404, json: async () => ({}) };
  });
  assert.equal((await C.admin.put('/api/admin/supplies/clover', { mode: 'print' })).status, 400, 'print needs CLOVER_ALLOW_WRITE');
  assert.equal((await C.admin.put('/api/admin/supplies/clover', { mode: 'read' })).status, 200);
  const list = (await C.admin.get('/api/admin/supplies/clover/items')).data.items;
  assert.equal(list[0].quantity, 33); assert.equal(list[0].cost, 12.5);
  const l = await C.admin.post('/api/admin/supplies/clover/link', { clover_id: 'CLV1', division_id: ops });
  assert.equal(l.status, 200);
  const it = await one('SELECT * FROM supply_items WHERE id=$1', [l.data.id]);
  assert.equal(Number(it.stock), 33); assert.equal(Number(it.unit_cost), 12.5);
  assert.ok(calls.every(c => c[0] === 'GET'), 'read mode only reads');
  process.env.CLOVER_ALLOW_WRITE = 'true';
  assert.equal((await C.admin.put('/api/admin/supplies/clover', { mode: 'print' })).status, 200);
  const r = await C.emp.post('/api/supplies/orders', { division_id: ops, for_kind: 'branch', lines: [{ item_id: l.data.id, qty: 2 }] });
  await C.mgr.post(`/api/supplies/orders/${r.data.id}/decide`, { decision: 'approve' });
  const o = await one('SELECT clover_order_id, clover_note FROM supply_orders WHERE id=$1', [r.data.id]);
  assert.equal(o.clover_order_id, 'ORD1'); assert.match(o.clover_note, /printer/);
  assert.ok(calls.some(c => c[0] === 'POST' && /print_event/.test(c[1])));
  await C.admin.put('/api/admin/supplies/clover', { mode: 'off' });
  for (const k of ['CLOVER_MERCHANT_ID', 'CLOVER_API_TOKEN', 'CLOVER_ALLOW_WRITE']) delete process.env[k];
});

test("CNB's real list: 34 items, orderable before anyone counts, counting turns tracking on", async () => {
  await q(`DELETE FROM settings WHERE key='supplies_cnb_list_loaded'`);
  assert.equal(await S.loadCnbList(pool), 34);
  assert.equal(await S.loadCnbList(pool), 0, 'loads once');
  assert.equal((await one(`SELECT count(*)::int AS n FROM supply_items WHERE placeholder AND active`)).n, 0, 'placeholders go');
  const s = (await C.emp.get('/api/supplies')).data;
  const mints = s.items.find(i => i.name === 'CNB Mints');
  const folders = s.items.find(i => i.name === 'New Account Folders');
  assert.equal(mints.available, null); assert.equal(mints.category, 'Edible Consumables');
  assert.equal(folders.unit, 'pack of 100'); assert.equal(folders.max, 4);
  assert.ok(s.items.some(i => i.name === 'US Flag' && i.category === 'Flags'));
  const r = await C.emp.post('/api/supplies/orders', { division_id: ops, for_kind: 'branch', lines: [{ item_id: mints.id, qty: 25 }] });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  await C.mgr.post(`/api/supplies/orders/${r.data.id}/decide`, { decision: 'approve' });
  assert.match((await one('SELECT body FROM supply_emails WHERE order_id=$1', [r.data.id])).body, /left after this order: not counted yet/);
  assert.equal((await C.admin.post(`/api/admin/supplies/orders/${r.data.id}`, { status: 'Sent' })).status, 200);
  let it = (await C.admin.get('/api/admin/supplies')).data.items.find(i => i.id === mints.id);
  assert.equal(it.status, 'untracked'); assert.equal(it.usedRecent, 25);
  assert.equal((await C.admin.post(`/api/admin/supplies/items/${mints.id}/count`, { qty: 40 })).status, 200);
  it = (await C.admin.get('/api/admin/supplies')).data.items.find(i => i.id === mints.id);
  assert.equal(it.stock, 40); assert.equal(it.track_stock, true); assert.notEqual(it.status, 'untracked');
  assert.equal((await C.emp.post('/api/supplies/orders', { division_id: ops, for_kind: 'branch', lines: [{ item_id: mints.id, qty: 41 }] })).status, 409);
});
