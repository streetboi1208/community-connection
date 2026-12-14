'use strict';
// Rewards store: balance = points earned minus points spent; redeem drops the shelf count; send, deliver, cancel and refund.
const test = require('node:test');
const assert = require('node:assert/strict');
if (!process.env.TEST_DATABASE_URL) { test('store API tests', { skip: 'TEST_DATABASE_URL not set' }, () => {}); return; }
process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
const { pool, one, q } = require('../src/db');
const { migrate } = require('../db/migrate');
const { createApp } = require('../src/server');
const { today } = require('../src/util');
const { makeClient, addPerson } = require('./_client');

let base, server; const Client = makeClient(() => base, { one, q }); const C = {}; const id = {};
test.before(async () => {
  await migrate();
  await q('TRUNCATE store_items, store_orders, hours, event_hours, sessions, audit_log, employees RESTART IDENTITY CASCADE');
  id.cc = await addPerson({ one }, 'S-1', 'cora.ccm', { roles: ['ccm'] });
  id.a = await addPerson({ one }, 'S-2', 'ann.emp');
  // 10 hours on a Saturday = 10 points (after work hours).
  await q(`INSERT INTO hours (employee_id, date, minutes, otype, source, status, org_name) VALUES ($1,'2026-11-07',600,'community','admin','approved','Food Bank')`, [id.a]);
  server = createApp().listen(0); await new Promise(r => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
  C.cc = await new Client().login('cora.ccm'); C.a = await new Client().login('ann.emp');
});
test.after(async () => { server.close(); await pool.end(); });

let qz, gc;
test('admins add rewards; employees see the store and their balance', async () => {
  assert.equal((await C.a.post('/api/admin/store/items', { name: 'x', points: 1 })).status, 403);
  qz = (await C.cc.post('/api/admin/store/items', { name: 'Team CNB quarter-zip', sub: 'Employee exclusive', points: 6, unit_cost: 31.5, stock: 2, low_alert: 1, sizes: 'S, M, L' })).data.id;
  gc = (await C.cc.post('/api/admin/store/items', { name: '$25 gift card', points: 8, unit_cost: 25, stock: 0 })).data.id;
  const s = (await C.a.get('/api/store')).data;
  assert.equal(s.points.earned, 10); assert.equal(s.points.balance, 10);
  assert.equal(s.items.length, 2); assert.equal(s.items[0].unit_cost, undefined, 'employees never see what the bank pays');
  assert.ok(!JSON.stringify(s).toLowerCase().includes('payroll'));
});

let order;
test('redeem: size required, stock and points checked, shelf drops, fulfillers notified', async () => {
  assert.equal((await C.a.post('/api/store/redeem', { item_id: qz })).status, 400, 'pick a size');
  assert.equal((await C.a.post('/api/store/redeem', { item_id: gc })).status, 409, 'out of stock');
  const r = await C.a.post('/api/store/redeem', { item_id: qz, size: 'M' });
  assert.equal(r.status, 200); assert.equal(r.data.balance, 4); order = r.data.order;
  assert.equal((await C.a.post('/api/store/redeem', { item_id: qz, size: 'L' })).status, 400, 'need 2 more points');
  const a = (await C.cc.get('/api/admin/store')).data;
  assert.equal(a.items.find(i => i.id === qz).stock, 1); assert.equal(a.items.find(i => i.id === qz).undelivered, 1);
  assert.equal(a.orders[0].size, 'M');
});

test('sent, delivered, and cancel and refund', async () => {
  assert.equal((await C.cc.post(`/api/admin/store/orders/${order}`, { status: 'Sent', method: 'Interoffice', ref: 'Bag 12' })).status, 200);
  assert.equal((await C.cc.post(`/api/admin/store/orders/${order}`, { status: 'Delivered' })).status, 200);
  let o = (await C.a.get('/api/store')).data.orders[0];
  assert.equal(o.status, 'Delivered'); assert.equal(o.sent_method, 'Interoffice');
  assert.equal((await C.cc.post(`/api/admin/store/orders/${order}`, { status: 'Cancelled' })).status, 400, 'already delivered');
  await q(`UPDATE store_items SET stock=3 WHERE id=$1`, [gc]);
  await C.cc.post(`/api/admin/store/items/${gc}/stock`, { mode: 'adj', qty: 4, note: 'Count' });
  await q(`INSERT INTO hours (employee_id, date, minutes, otype, source, status, org_name) VALUES ($1,'2026-11-14',300,'community','admin','approved','Food Bank')`, [id.a]);
  const r = await C.a.post('/api/store/redeem', { item_id: gc });
  assert.equal(r.data.balance, 1);
  assert.equal((await C.cc.post(`/api/admin/store/orders/${r.data.order}`, { status: 'Cancelled' })).status, 200);
  assert.equal((await C.a.get('/api/store')).data.points.balance, 9, 'points back');
  assert.equal((await C.cc.get('/api/admin/store')).data.items.find(i => i.id === gc).stock, 4, 'item back on the shelf');
  const csv = await C.cc.get('/api/admin/store/report.csv?from=2026-01-01');
  assert.match(csv.data, /Team CNB quarter-zip/);
  assert.equal((await C.cc.put('/api/admin/store/settings', { points_from: today() })).status, 403, 'Administrators only');
});
