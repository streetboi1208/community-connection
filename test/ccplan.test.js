'use strict';
// Committee Year planner: shared board, starter list, permissions, send to the employee calendar.
const test = require('node:test');
const assert = require('node:assert/strict');
if (!process.env.TEST_DATABASE_URL) { test('year planner tests', { skip: 'TEST_DATABASE_URL not set' }, () => {}); return; }
process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
const { pool, one, q } = require('../src/db');
const { migrate } = require('../db/migrate');
const { createApp } = require('../src/server');
const { makeClient, addPerson } = require('./_client');

let base, server;
const Client = makeClient(() => base, { one, q });
const C = {}; const ids = {};

test.before(async () => {
  await migrate();
  await q('TRUNCATE cc_plan_items, cc_events, sessions, audit_log, employees RESTART IDENTITY CASCADE');
  await q(`DELETE FROM settings WHERE key='cc_treasurer'`);
  const db = { one };
  ids.pat = await addPerson(db, 'P-1', 'pat.pres', { roles: ['ccm'], culture_committee: true });
  ids.mo = await addPerson(db, 'P-2', 'mo.cc', { culture_committee: true });
  ids.jo = await addPerson(db, 'P-3', 'jo.cc', { culture_committee: true });
  ids.eve = await addPerson(db, 'P-9', 'eve.emp', {});
  server = createApp().listen(0); await new Promise(r => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
  for (const u of ['pat.pres', 'mo.cc', 'jo.cc', 'eve.emp']) C[u.split('.')[0]] = await new Client().login(u);
});
test.after(async () => { server.close(); await pool.end(); });

test('employees cannot see the board; members can; only officers load the starter list', async () => {
  assert.equal((await C.eve.get('/api/cc/plan/2027')).status, 403);
  const b = await C.mo.get('/api/cc/plan/2027');
  assert.equal(b.status, 200); assert.equal(b.data.items.length, 0); assert.equal(b.data.starter, false);
  assert.ok(b.data.holidays.some(h => h.date === '2027-07-05'), 'bank holidays come with the board');
  assert.equal((await C.pat.get('/api/cc/plan/2027')).data.starter, true);
  assert.equal((await C.mo.post('/api/cc/plan/2027/starter')).status, 403);
  const r = await C.pat.post('/api/cc/plan/2027/starter');
  assert.equal(r.status, 200); assert.ok(r.data.added > 40);
  assert.equal((await C.pat.post('/api/cc/plan/2027/starter')).status, 400, 'only into an empty year');
  const items = (await C.mo.get('/api/cc/plan/2027')).data.items;
  const jersey = items.find(i => i.name === 'Jersey Day');
  assert.equal(jersey.date, '2027-02-12'); assert.equal(jersey.month, 2); assert.equal(jersey.idea, false);
  assert.ok(items.filter(i => i.idea).every(i => i.month === 0), 'new ideas wait in the list');
  ids.jersey = jersey.id; ids.night = items.find(i => i.kind === 'night').id;
});

test('members add, move and edit; delete only their own unless an officer', async () => {
  const a = await C.mo.post('/api/cc/plan/2027/items', { name: 'Twin Day', kind: 'culture' });
  assert.equal(a.status, 200);
  assert.equal((await C.mo.post('/api/cc/plan/2027/items', { name: 'X', kind: 'nope' })).status, 400);
  assert.equal((await C.mo.post('/api/cc/plan/2027/items', { name: 'X', date: '2028-01-01' })).status, 400);
  assert.equal((await C.jo.put('/api/cc/plan/items/' + a.data.id, { month: 7, date: '2027-07-16' })).status, 200);
  const it = (await C.mo.get('/api/cc/plan/2027')).data.items.find(i => i.id === a.data.id);
  assert.equal(it.month, 7); assert.equal(it.updated_by_name, 'jo Tester');
  assert.equal((await C.jo.del('/api/cc/plan/items/' + a.data.id)).status, 403);
  assert.equal((await C.mo.del('/api/cc/plan/items/' + a.data.id)).status, 200);
  assert.equal((await C.eve.put('/api/cc/plan/items/' + ids.jersey, { month: 3 })).status, 403);
});

test('officers send placed, dated employee days to the calendar; committee-only kinds stay off', async () => {
  await C.pat.put('/api/cc/plan/items/' + ids.night, { month: 2, date: '2027-02-20' });
  assert.equal((await C.mo.post('/api/cc/plan/2027/publish', {})).status, 403);
  const pv = await C.pat.post('/api/cc/plan/2027/publish', { preview: true });
  assert.ok(pv.data.preview.some(x => x.name === 'Jersey Day'));
  assert.ok(!pv.data.preview.some(x => x.name.startsWith('Culture Night') || x.name.startsWith('Beyond the Bank')));
  assert.equal((await one('SELECT count(*)::int AS n FROM cc_events')).n, 0, 'preview sends nothing');
  const r = await C.pat.post('/api/cc/plan/2027/publish', {});
  assert.equal(r.status, 200); assert.ok(r.data.added > 15); assert.equal(r.data.updated, 0);
  const ev = await one(`SELECT kind, on_calendar, to_char(date,'YYYY-MM-DD') AS date FROM cc_events WHERE name='Jersey Day'`);
  assert.deepEqual(ev, { kind: 'Culture day', on_calendar: true, date: '2027-02-12' });
  // Moving it on the board and sending again updates the same calendar day.
  await C.mo.put('/api/cc/plan/items/' + ids.jersey, { date: '2027-02-11' });
  const r2 = await C.pat.post('/api/cc/plan/2027/publish', {});
  assert.equal(r2.data.added, 0); assert.equal(r2.data.updated, r.data.added);
  assert.equal((await one(`SELECT to_char(date,'YYYY-MM-DD') AS d FROM cc_events WHERE name='Jersey Day'`)).d, '2027-02-11');
  // Employees see it on the culture days calendar.
  const cal = await C.eve.get('/api/culture-days?year=2027');
  assert.ok(cal.data.days.some(d => d.name === 'Jersey Day'));
});
