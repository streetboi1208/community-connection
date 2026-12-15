'use strict';
// Giveaway boards: 50+ hours qualify, stock by size, never over-assign, handed out, auto-sort by profile size.
const test = require('node:test');
const assert = require('node:assert/strict');
if (!process.env.TEST_DATABASE_URL) { test('giveaway tests', { skip: 'TEST_DATABASE_URL not set' }, () => {}); return; }
process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
const { pool, one, q } = require('../src/db');
const { migrate } = require('../db/migrate');
const { createApp } = require('../src/server');
const { makeClient, addPerson } = require('./_client');

let base, server;
const Client = makeClient(() => base, { one, q });
const C = {}; const ids = {};
const Y = 2026;

test.before(async () => {
  await migrate();
  await q('TRUNCATE giveaways, giveaway_stock, giveaway_people, hours, sessions, audit_log, employees RESTART IDENTITY CASCADE');
  const db = { one };
  ids.ada = await addPerson(db, 'G-0', 'ada.admin', { roles: ['admin'] });
  ids.mia = await addPerson(db, 'G-1', 'mia.mkt', { roles: ['mkt'] });
  ids.cal = await addPerson(db, 'G-7', 'cal.ccm', { roles: ['ccm'] });
  ids.eve = await addPerson(db, 'G-2', 'eve.emp', {});
  for (const [no, u, hrs, size] of [['G-3', 'al.v', 60, 'M'], ['G-4', 'bo.v', 50, 'M'], ['G-5', 'cy.v', 51, null], ['G-6', 'di.v', 49.75, 'L']]) {
    ids[u] = await addPerson(db, no, u, {});
    await q('UPDATE employees SET shirt_size=$2 WHERE id=$1', [ids[u], size]);
    for (let m = Math.round(hrs * 60), d = 1; m > 0; m -= 600, d++) await q(`INSERT INTO hours (employee_id, source, date, minutes, status) VALUES ($1,'admin',$2,$3,'approved')`, [ids[u], `${Y}-06-${String(d).padStart(2, '0')}`, Math.min(600, m)]);
  }
  await q(`INSERT INTO hours (employee_id, source, date, minutes, status) VALUES ($1,'admin',$2,600,'pending')`, [ids['di.v'], `${Y}-07-01`]);
  server = createApp().listen(0); await new Promise(r => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
  for (const u of ['ada.admin', 'mia.mkt', 'eve.emp', 'cal.ccm']) C[u.split('.')[0]] = await new Client().login(u);
});
test.after(async () => { server.close(); await pool.end(); });

test('admins and the Culture Committee run it (not Marketing); 50+ approved hours qualify', async () => {
  assert.equal((await C.eve.get('/api/giveaways')).status, 403);
  assert.equal((await C.mia.get('/api/giveaways')).status, 403, 'Marketing does not hand out shirts');
  const r = await C.cal.post('/api/giveaways', { title: '2026 50-Hour Club shirts', year: Y, min_hours: 50 });
  assert.equal(r.status, 200); ids.g = r.data.id;
  const d = (await C.ada.get('/api/giveaways/' + ids.g)).data;
  assert.deepEqual(d.people.map(p => p.id).sort(), [ids['al.v'], ids['bo.v'], ids['cy.v']].sort(), '49.75 h and pending hours do not count');
  assert.equal(d.sizes.length, 16, "women's and men's cuts, XS to 4XL"); assert.ok(d.sizes.some(s => s.size === "Men's 4XL")); assert.equal(d.totals.stock, 33, "starts with Eddie's Dec 13 count");
  assert.equal(d.sizes.find(s => s.size === "Women's XS").qty, 5); assert.equal(d.sizes.find(s => s.size === "Men's L").qty, 7);
});

test('never over-assign a size; stock cannot drop below a bucket; handed out', async () => {
  const base = `/api/giveaways/${ids.g}`;
  const MM = "Men's M", ML = "Men's L";
  assert.equal((await C.ada.put(base + '/stock', { stock: { [MM]: 1 } })).status, 200);
  assert.equal((await C.ada.put(`${base}/people/${ids['al.v']}`, { size: MM })).status, 200);
  const out = await C.ada.put(`${base}/people/${ids['bo.v']}`, { size: MM });
  assert.equal(out.status, 400); assert.match(out.data.error, /Men's M is out/);
  assert.equal((await C.ada.put(`${base}/people/${ids['di.v']}`, { size: ML })).status, 400, 'does not qualify');
  assert.equal((await C.ada.put(base + '/stock', { stock: { [MM]: 0 } })).status, 400);
  assert.equal((await C.ada.put(`${base}/people/${ids['cy.v']}`, { given: true })).status, 400, 'size first');
  assert.equal((await C.ada.put(`${base}/people/${ids['al.v']}`, { given: true })).status, 200);
  assert.equal((await C.ada.put(`${base}/people/${ids['al.v']}`, { size: ML })).status, 400, 'handed out stays put');
  const d = (await C.ada.get(base)).data;
  const M = d.sizes.find(s => s.size === MM);
  assert.deepEqual({ assigned: M.assigned, given: M.given, left: M.left, onHand: M.onHand }, { assigned: 1, given: 1, left: 0, onHand: 0 });
  assert.equal(d.totals.stock, 32); assert.equal(d.totals.left, 31); assert.equal(d.totals.onHand, 31); assert.equal(d.totals.given, 1);
});

test('Culture Committee members already have a shirt; admins can mark anyone; shortfall', async () => {
  const base = `/api/giveaways/${ids.g}`;
  await q('UPDATE employees SET culture_committee=true WHERE id=$1', [ids['cy.v']]);
  let d = (await C.ada.get(base)).data;
  const cy = d.people.find(p => p.id === ids['cy.v']);
  assert.equal(cy.cc, true); assert.equal(cy.has_shirt, true); assert.equal(cy.size, null);
  assert.deepEqual({ need: d.totals.need, has: d.totals.hasShirt, short: d.totals.short }, { need: 2, has: 1, short: 0 });
  assert.equal((await C.ada.put(`${base}/people/${ids['bo.v']}`, { has_shirt: true })).status, 200);
  d = (await C.ada.get(base)).data;
  assert.equal(d.people.find(p => p.id === ids['bo.v']).has_shirt, true); assert.equal(d.totals.need, 1);
  assert.equal((await C.ada.put(`${base}/people/${ids['bo.v']}`, { size: '' })).status, 200, 'back to not sorted');
  assert.equal((await C.ada.get(base)).data.people.find(p => p.id === ids['bo.v']).has_shirt, false);
  // A committee member who needs a new one can still get a size.
  assert.equal((await C.ada.put(`${base}/people/${ids['cy.v']}`, { size: "Women's S" })).status, 200);
  assert.equal((await C.ada.get(base)).data.people.find(p => p.id === ids['cy.v']).has_shirt, false);
  assert.equal((await C.ada.put(`${base}/people/${ids['cy.v']}`, { size: '' })).status, 200);
  assert.equal((await C.ada.get(base)).data.people.find(p => p.id === ids['cy.v']).has_shirt, true, 'committee default again');
  await q('UPDATE employees SET culture_committee=false WHERE id=$1', [ids['cy.v']]);
  assert.match(String((await C.ada.get(base + '/export.csv')).data), /Culture Committee/);
});

test('auto-sort uses profile sizes while stock lasts', async () => {
  const base = `/api/giveaways/${ids.g}`;
  const r = await C.ada.post(base + '/auto-sort');
  assert.deepEqual({ placed: r.data.placed, skipped: r.data.skipped, noSize: r.data.noSize }, { placed: 0, skipped: 1, noSize: 1 });
  await C.ada.put(base + '/stock', { stock: { M: 2 } });
  assert.equal((await C.ada.post(base + '/auto-sort')).data.placed, 1);
  assert.equal((await C.ada.get(base + '/export.csv')).status, 200);
  assert.equal((await C.ada.put(base, { closed: true })).status, 200);
  assert.equal((await C.ada.put(`${base}/people/${ids['cy.v']}`, { size: 'L' })).status, 400, 'closed');
});

test('employees see who made the club: names and market only, no sizes or hours', async () => {
  const r = await C.eve.get('/api/club');
  assert.equal(r.status, 200);
  assert.equal((await new Client().get('/api/club')).status, 401);
  if (new Date().getFullYear() !== Y) return; // fixture hours are in 2026
  assert.deepEqual(r.data.people.map(p => p.name).sort(), ['al Tester', 'bo Tester', 'cy Tester']);
  for (const p of r.data.people) assert.deepEqual(Object.keys(p).sort(), ['market', 'me', 'name']);
  assert.equal(r.data.meIn, false);
  assert.doesNotMatch(JSON.stringify(r.data.people), /size|hours/i);
});
