'use strict';
// Culture & impact days: planners, standard timeline, task owners, spots, posting to the Volunteer page, due-soon push.
const test = require('node:test');
const assert = require('node:assert/strict');
if (!process.env.TEST_DATABASE_URL) { test('impact days tests', { skip: 'TEST_DATABASE_URL not set' }, () => {}); return; }
process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
const { pool, one, q, many } = require('../src/db');
const { migrate } = require('../db/migrate');
const { createApp } = require('../src/server');
const { today } = require('../src/util');
const { makeClient, addPerson } = require('./_client');

let base, server;
const Client = makeClient(() => base, { one, q });
const C = {}; const ids = {};
const addD = (iso, n) => { const d = new Date(iso + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };

test.before(async () => {
  await migrate();
  await q('TRUNCATE cc_events, cc_tasks, cc_slots, cc_slot_signups, push_log, sessions, audit_log, employees RESTART IDENTITY CASCADE');
  const db = { one };
  ids.ada = await addPerson(db, 'D-0', 'ada.admin', { roles: ['admin'], culture_committee: true });
  ids.pat = await addPerson(db, 'D-1', 'pat.pres', { roles: ['ccm'], culture_committee: true });
  ids.mo = await addPerson(db, 'D-2', 'mo.cc', { culture_committee: true });
  ids.jo = await addPerson(db, 'D-3', 'jo.cc', { culture_committee: true });
  ids.eve = await addPerson(db, 'D-9', 'eve.emp', {});
  server = createApp().listen(0); await new Promise(r => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
  for (const u of ['ada.admin', 'pat.pres', 'mo.cc', 'jo.cc', 'eve.emp']) C[u.split('.')[0]] = await new Client().login(u);
});
test.after(async () => { server.close(); await pool.end(); });

test('officers plan a day with the standard timeline; members see it; employees do not', async () => {
  assert.equal((await C.eve.get('/api/cc/days')).status, 403);
  const date = addD(today(), 70);
  assert.equal((await C.mo.post('/api/cc/days', { name: 'Nurses Week', date })).status, 403);
  const r = await C.pat.post('/api/cc/days', { name: 'Nurses Week', kind: 'Culture day', date, lead_id: ids.mo });
  assert.equal(r.status, 200); ids.day = r.data.id;
  const d = await C.mo.get('/api/cc/days/' + ids.day);
  assert.equal(d.data.canPlan, true, 'the lead plans their own day');
  assert.equal(d.data.tasks.length, 6);
  assert.equal(d.data.tasks[0].title, 'Pick date and lead'); assert.equal(d.data.tasks[0].due, addD(date, -56));
  assert.equal(d.data.tasks[0].who, 'mo Tester');
  const j = await C.jo.get('/api/cc/days/' + ids.day);
  assert.equal(j.data.canPlan, false); assert.equal(j.data.roster, undefined);
  assert.equal((await C.jo.post(`/api/cc/days/${ids.day}/tasks`, { title: 'x', due: date })).status, 403);
  const list = await C.jo.get('/api/cc/days');
  assert.equal(list.data.days[0].tasks, 6); assert.ok(list.data.next.length > 0);
  // It is also a committee event in Budgets & spending.
  assert.ok(await one('SELECT 1 FROM cc_events WHERE id=$1 AND kind=$2', [ids.day, 'Culture day']));
});

test('task owners check off their own tasks; others cannot', async () => {
  const t = await C.mo.post(`/api/cc/days/${ids.day}/tasks`, { title: 'Order cookies', owner: `e:${ids.jo}`, due: addD(today(), 2) });
  assert.equal(t.status, 200); ids.task = t.data.id;
  assert.equal((await C.mo.post(`/api/cc/days/${ids.day}/tasks`, { title: 'x', owner: `e:${ids.eve}`, due: today() })).status, 400, 'owner must be on committee');
  assert.equal((await C.jo.put('/api/cc/tasks/' + ids.task, { done: true })).status, 200);
  const other = (await C.jo.get('/api/cc/days/' + ids.day)).data.tasks.find(x => x.title === 'Announce');
  assert.equal((await C.jo.put('/api/cc/tasks/' + other.id, { done: true })).status, 403);
});

test('due-soon push goes once to the owner', async () => {
  await q('UPDATE cc_tasks SET done_at=NULL WHERE id=$1', [ids.task]);
  const { tick } = require('../src/modules/ccdays');
  const n1 = await tick(); const n2 = await tick();
  assert.equal(n1, 1); assert.equal(n2, 0);
  assert.ok(await one(`SELECT 1 FROM push_log WHERE dedupe_key LIKE 'cctask:${ids.task}:%'`));
});

test('spots: sign up, full, then post to the Volunteer page keeps sign-ups', async () => {
  const date = addD(today(), 70);
  const s = await C.mo.post(`/api/cc/days/${ids.day}/slots`, { label: 'Deliver to stations', date, start: '09:00', end: '11:00', cap: 1 });
  assert.equal(s.status, 200);
  assert.equal((await C.jo.post(`/api/cc/slots/${s.data.id}/toggle`)).data.result, 'signed');
  assert.equal((await C.pat.post(`/api/cc/slots/${s.data.id}/toggle`)).status, 400, 'full');
  assert.equal((await C.mo.post(`/api/cc/days/${ids.day}/post`, { location: 'HQ' })).status, 403, 'lead who is not an officer cannot post');
  assert.equal((await C.pat.post(`/api/cc/days/${ids.day}/post`, {})).status, 400, 'location required');
  const p = await C.pat.post(`/api/cc/days/${ids.day}/post`, { location: 'Midland HQ' });
  assert.equal(p.status, 200);
  const o = await one('SELECT otype, status, title FROM opportunities WHERE id=$1', [p.data.opp_id]);
  assert.deepEqual(o, { otype: 'bank', status: 'published', title: 'Nurses Week' });
  const su = await many('SELECT g.employee_id FROM signups g JOIN shifts h ON h.id=g.shift_id WHERE h.opp_id=$1', [p.data.opp_id]);
  assert.deepEqual(su.map(x => x.employee_id), [ids.jo]);
  const d = (await C.jo.get('/api/cc/days/' + ids.day)).data;
  assert.equal(d.day.posted, true); assert.equal(d.slots[0].who[0].id, ids.jo);
  assert.equal((await C.jo.post(`/api/cc/slots/${s.data.id}/toggle`)).data.result, 'cancelled');
  assert.equal((await many('SELECT 1 FROM signups g JOIN shifts h ON h.id=g.shift_id WHERE h.opp_id=$1', [p.data.opp_id])).length, 0);
  assert.equal((await C.pat.post(`/api/cc/days/${ids.day}/post`, { location: 'x' })).status, 400, 'already posted');
});
