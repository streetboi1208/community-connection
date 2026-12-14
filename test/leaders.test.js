'use strict';
// Leaderboard: secret top 10 for volunteer hours before the reveal, own rank, other categories with numbers, badges.
const test = require('node:test');
const assert = require('node:assert/strict');
if (process.env.TEST_DATABASE_URL) process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
const LB = require('../src/modules/leaders');

test('badges: milestones without numbers, perfect scores, events, nonprofits, lessons', () => {
  const names = x => LB.badges({ hrs: 0, ev: 0, np: 0, tr: 0, perf: 0, ...x }).map(b => b[1]);
  assert.deepEqual(names({ hrs: 9 }), []);
  assert.deepEqual(names({ hrs: 10 }), ['Rising star']);
  assert.deepEqual(names({ hrs: 25, ev: 6, np: 5, tr: 3, perf: 2 }), ['Perfect 100 x2', 'On fire', 'Event regular', '5 nonprofits', 'Lifelong learner']);
});

if (!process.env.TEST_DATABASE_URL) {
  test('leaderboard API tests', { skip: 'TEST_DATABASE_URL not set' }, () => {});
  return;
}
const { pool, one, q } = require('../src/db');
const { migrate } = require('../db/migrate');
const { createApp } = require('../src/server');
const { today } = require('../src/util');
const { makeClient, addPerson } = require('./_client');

let base, server;
const Client = makeClient(() => base, { one, q });
const C = {};
const Y = Number(today().slice(0, 4));
const ids = {};

test.before(async () => {
  await migrate();
  await q('TRUNCATE sessions, audit_log, employees RESTART IDENTITY CASCADE');
  await q(`DELETE FROM settings WHERE key='lb_reveal'`);
  const db = { one };
  ids.admin = await addPerson(db, 'L-0', 'ada.admin', { roles: ['admin'] });
  // 12 volunteers with 12, 11, ... 1 hours; "eve" is #12 with 1 hour, "top" is #1 with 12 hours.
  for (let i = 1; i <= 12; i++) {
    const u = i === 1 ? 'top.vol' : i === 12 ? 'eve.emp' : `v${i}.vol`;
    ids[u] = await addPerson(db, 'L-' + i, u, {});
    await q(`INSERT INTO hours (employee_id, source, date, minutes, status, org_name) VALUES ($1,'admin',$2,$3,'approved',$4)`, [ids[u], `${Y}-01-15`, (13 - i) * 60, 'Org ' + (i % 6)]);
  }
  await q(`INSERT INTO hours (employee_id, source, date, minutes, status, org_name) VALUES ($1,'admin',$2,600,'approved','Old org')`, [ids['eve.emp'], `${Y - 1}-05-01`]);
  for (let n = 0; n < 6; n++) await q(`INSERT INTO event_hours (employee_id, date, minutes, kind, event_name) VALUES ($1,$2,60,'evening','Gala')`, [ids['eve.emp'], `${Y}-02-0${n + 1}`]);
  server = createApp().listen(0); await new Promise(r => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
  for (const u of ['ada.admin', 'eve.emp', 'top.vol']) C[u.split('.')[0]] = await new Client().login(u);
});
test.after(async () => { server.close(); await pool.end(); });

test('2026 is open (Dec 8 party passed); 2027 has a Dec 15 placeholder', async () => {
  await migrate();
  const v = (await one(`SELECT value FROM settings WHERE key='lb_reveal'`)).value;
  assert.equal(v['2026'].at, '2026-12-08T19:30');
  assert.equal(v['2027'].at, '2027-12-15T00:00');
  await q(`DELETE FROM settings WHERE key='lb_reveal'`);
});

test('before the reveal: employees get no hours and no top-10 names; they see their own rank', async () => {
  const r = await C.eve.get('/api/leaders?k=hrs');
  assert.equal(r.status, 200);
  assert.equal(r.data.secret, true);
  const top10 = r.data.rows.slice(0, 10);
  assert.ok(top10.every(x => x.secret && !x.name && x.value === undefined), 'top 10 are secret');
  assert.equal(r.data.rows[10].name, 'v11 Tester'); assert.equal(r.data.rows[10].value, null);
  assert.equal(r.data.me.rank, 12); assert.equal(r.data.me.value, null);
  assert.ok(!JSON.stringify(r.data).includes('top Tester'), 'no top-10 name anywhere in the response');
  // The #1 volunteer sees themselves, but not the others' names.
  const t = await C.top.get('/api/leaders?k=hrs');
  assert.equal(t.data.rows[0].me, true); assert.equal(t.data.rows[1].secret, true);
  // Main admins see everything, and can look at the employee version.
  const a = await C.ada.get('/api/leaders?k=hrs');
  assert.equal(a.data.secret, false); assert.equal(a.data.rows[0].name, 'top Tester'); assert.equal(a.data.rows[0].value, 12);
  assert.equal((await C.ada.get('/api/leaders?k=hrs&view=employee')).data.secret, true);
});

test('other categories keep their numbers; past years are revealed', async () => {
  let r = await C.eve.get('/api/leaders?k=ev');
  assert.equal(r.data.secret, false); assert.equal(r.data.rows[0].me, true); assert.equal(r.data.me.value, 6); assert.equal(r.data.me.rank, 1);
  assert.ok(r.data.me.badges.some(b => b.includes('Event regular')));
  r = await C.eve.get(`/api/leaders?k=hrs&year=${Y - 1}`);
  assert.equal(r.data.secret, false); assert.equal(r.data.me.value, 10);
});

test('main admins set the reveal; once it passes, everyone sees names and hours', async () => {
  assert.equal((await C.eve.put('/api/admin/leaders/reveal', { at: `${Y}-01-01T00:00` })).status, 403);
  assert.equal((await C.ada.put('/api/admin/leaders/reveal', { year: Y, at: `${Y + 1}-01-01T00:00` })).status, 400);
  assert.equal((await C.ada.put('/api/admin/leaders/reveal', { year: Y, at: `${Y}-01-01T00:00`, label: 'Christmas party' })).status, 200);
  const r = await C.eve.get('/api/leaders?k=hrs');
  assert.equal(r.data.secret, false); assert.equal(r.data.rows[0].name, 'top Tester'); assert.equal(r.data.me.value, 1);
  assert.equal(r.data.reveal.label, 'Christmas party');
  const rep = await C.ada.get('/api/admin/leaders?year=all&sort=hrs');
  assert.equal(rep.status, 200); assert.equal(rep.data.rows[0].name, 'top Tester'); assert.equal(rep.data.rows[1].name, 'eve Tester'); assert.equal(rep.data.rows[1].hrs, 11);
});
