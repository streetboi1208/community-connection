'use strict';
// Shirt order boards: who can use them, sign-ups and guests join with their sizes, added names, youth sizes for
// guests only, cuts, order list, CSV, printable sheet, design picture, removed people stay removed.
const test = require('node:test');
const assert = require('node:assert/strict');
if (!process.env.TEST_DATABASE_URL) { test('shirt order tests', { skip: 'TEST_DATABASE_URL not set' }, () => {}); return; }
process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
const { pool, one, q } = require('../src/db');
const { migrate } = require('../db/migrate');
const { createApp } = require('../src/server');
const { makeClient, addPerson } = require('./_client');
const { cleanName } = require('../src/modules/shirtorders');

let base, server;
const Client = makeClient(() => base, { one, q });
const C = {}; const ids = {};

test.before(async () => {
  await migrate();
  await q('TRUNCATE shirt_orders, shirt_order_people, signups, shifts, opportunities, sessions, audit_log, employees RESTART IDENTITY CASCADE');
  const db = { one };
  ids.ada = await addPerson(db, 'S-0', 'ada.admin', { roles: ['admin'] });
  ids.mia = await addPerson(db, 'S-1', 'mia.mkt', { roles: ['mkt'] });
  ids.cal = await addPerson(db, 'S-2', 'cal.ccm', { roles: ['ccm'] });
  ids.eve = await addPerson(db, 'S-3', 'eve.emp', {});
  const mk = await one(`SELECT id FROM markets WHERE name='Permian Basin'`);
  ids.opp = (await one(`INSERT INTO opportunities (title, market_id, location, collect_shirts) VALUES ('Wrapping Party', $1, 'HQ', true) RETURNING id`, [mk.id])).id;
  const sh = (await one(`INSERT INTO shifts (opp_id, date, start_time, end_time, capacity) VALUES ($1, current_date + 5, '09:00', '12:00', 30) RETURNING id`, [ids.opp])).id;
  await q(`INSERT INTO signups (shift_id, employee_id, shirt_size, guests) VALUES ($1,$2,'L',$3)`, [sh, ids.eve, JSON.stringify([{ name: 'Kid Tester', size: 'Youth M' }])]);
  server = createApp().listen(0); await new Promise(r => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
  for (const u of ['ada.admin', 'mia.mkt', 'eve.emp', 'cal.ccm']) C[u.split('.')[0]] = await new Client().login(u);
});
test.after(async () => { server.close(); await pool.end(); });

test('names: numbers and tabs at the start are ignored', () => {
  assert.equal(cleanName('2\tMartha Manriquez\t\t\t'), 'Martha Manriquez');
  assert.equal(cleanName('10.  Amanda  Diaz'), 'Amanda Diaz');
});

test('admins and the Culture Committee only (not Marketing or employees)', async () => {
  assert.equal((await C.eve.get('/api/shirt-orders')).status, 403);
  assert.equal((await C.mia.get('/api/shirt-orders')).status, 403);
  assert.equal((await C.cal.get('/api/shirt-orders')).status, 200);
});

test('sign-ups and guests join with their sizes; added names; youth for guests only', async () => {
  const r = await C.cal.post('/api/shirt-orders', { opp_id: ids.opp, names: '1\tAna Rodriguez\n2\tEddie Montoya\nada Tester\n' });
  assert.equal(r.status, 200); ids.o = r.data.id;
  assert.equal((await C.cal.post('/api/shirt-orders', { opp_id: ids.opp })).data.id, ids.o, 'one open board per opportunity');
  let d = (await C.cal.get('/api/shirt-orders/' + ids.o)).data;
  assert.equal(d.order.title, 'Wrapping Party');
  const by = n => d.people.find(p => p.name === n);
  assert.equal(by('eve Tester').size, 'L'); assert.equal(by('eve Tester').kind, 'employee');
  assert.equal(by('Kid Tester').size, 'Youth M'); assert.equal(by('Kid Tester').guest_of, 'eve Tester');
  assert.equal(by('Ana Rodriguez').kind, 'added');
  assert.equal(by('ada Tester').kind, 'employee', 'a name that matches one employee links to them');
  assert.equal(d.people.length, 5);
  const base = '/api/shirt-orders/' + ids.o;
  const yy = await C.cal.put(`${base}/people/${by('eve Tester').id}`, { size: 'Youth L' });
  assert.equal(yy.status, 400); assert.match(yy.data.error, /guests only/);
  assert.equal((await C.cal.put(`${base}/people/${by('Ana Rodriguez').id}`, { size: '4XL' })).status, 200);
  assert.equal((await C.cal.put(`${base}/people/${by('Eddie Montoya').id}`, { size: 'L' })).status, 200);
  assert.equal((await C.cal.put(`${base}/people/${by('Eddie Montoya').id}`, { size: 'XXL' })).status, 400);
  const again = await C.cal.post(`${base}/people`, { names: 'Ana Rodriguez\nDebra Ortega' });
  assert.deepEqual([again.data.added, again.data.skipped], [1, 1]);
  d = (await C.cal.get(base)).data;
  const L = d.order_list.find(g => g.size === 'L');
  assert.equal(L.qty, 2); assert.deepEqual(L.names, ['Eddie Montoya', 'eve Tester']);
  assert.equal(d.order_list[0].size, 'Youth M', 'youth sizes first, then XS to 4XL');
  assert.equal(d.order_list.at(-1).size, '4XL');
});

test('cuts, remove stays removed, cancelled sign-up left off the order', async () => {
  const base = '/api/shirt-orders/' + ids.o;
  assert.equal((await C.ada.put(base, { cuts: true })).status, 200);
  let d = (await C.ada.get(base)).data;
  const eddie = d.people.find(p => p.name === 'Eddie Montoya');
  assert.equal((await C.ada.put(`${base}/people/${eddie.id}`, { cut: 'M' })).status, 200);
  d = (await C.ada.get(base)).data;
  assert.ok(d.order_list.some(g => g.size === 'L' && g.cut === "Men's" && g.qty === 1));
  const kid = d.people.find(p => p.name === 'Kid Tester');
  assert.equal((await C.ada.del(`${base}/people/${kid.id}`)).status, 200);
  d = (await C.ada.get(base)).data;
  assert.ok(!d.people.some(p => p.name === 'Kid Tester'), 'a removed sign-up guest does not come back');
  await q('DELETE FROM signups WHERE employee_id=$1', [ids.eve]);
  d = (await C.ada.get(base)).data;
  assert.equal(d.people.find(p => p.name === 'eve Tester').cancelled, true);
  assert.ok(!d.order_list.some(g => g.names.includes('eve Tester')));
});

test('CSV, printable sheet, design picture, close', async () => {
  const base = '/api/shirt-orders/' + ids.o;
  const csv = await C.ada.get(base + '/export.csv');
  assert.equal(csv.status, 200); assert.match(csv.data, /Name,Size,Cut,Type,Guest of/); assert.match(csv.data, /Debra Ortega,NEEDS SIZE/); assert.match(csv.data, /Total/);
  const png = 'data:image/png;base64,' + Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0]).toString('base64');
  assert.equal((await C.ada.put(base + '/design', { design: png })).status, 200);
  assert.equal((await C.ada.put(base + '/design', { design: 'data:image/png;base64,AAAA' })).status, 400);
  assert.ok((await C.ada.get(base)).data.order.design);
  const sh = await C.ada.get(base + '/sheet');
  assert.equal(sh.status, 200); assert.match(sh.data, /Wrapping Party shirt order/); assert.match(sh.data, /Still need a size/);
  assert.equal((await C.ada.put(base, { closed: true })).status, 200);
  assert.equal((await C.ada.post(base + '/people', { names: 'Late Person' })).status, 400);
  assert.equal((await C.eve.get(base + '/sheet')).status, 403);
});
