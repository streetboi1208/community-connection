'use strict';
// Raffles: automatic entries, weighted drawing with winners' entries removed, one live raffle, history and export.
const test = require('node:test');
const assert = require('node:assert/strict');
if (!process.env.TEST_DATABASE_URL) { test('raffle API tests', { skip: 'TEST_DATABASE_URL not set' }, () => {}); return; }
process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
const { pool, one, q } = require('../src/db');
const { migrate } = require('../db/migrate');
const { createApp } = require('../src/server');
const { today } = require('../src/util');
const { makeClient, addPerson } = require('./_client');

let base, server; const Client = makeClient(() => base, { one, q }); const C = {}; const id = {};
test.before(async () => {
  await migrate();
  await q('TRUNCATE raffles, hours, event_hours, sessions, audit_log, employees RESTART IDENTITY CASCADE');
  id.cc = await addPerson({ one }, 'R-1', 'cora.ccm', { roles: ['ccm'] });
  id.a = await addPerson({ one }, 'R-2', 'ann.emp');
  id.b = await addPerson({ one }, 'R-3', 'bob.emp', { culture_committee: true });
  id.l = await addPerson({ one }, 'R-4', 'lia.emp', { market: 'Lubbock' });
  id.x = await addPerson({ one }, 'R-5', 'old.emp');
  await q(`UPDATE employees SET active=false WHERE id=$1`, [id.x]);
  const h = (e, min, otype = 'community', status = 'approved') => q(`INSERT INTO hours (employee_id, date, minutes, otype, source, status, org_name) VALUES ($1,$2,$3,$4,'admin',$5,'Food Bank')`, [e, today(), min, otype, status]);
  await h(id.a, 330); await h(id.b, 120); await h(id.l, 60); await h(id.x, 600); await h(id.a, 600, 'community', 'pending');
  server = createApp().listen(0); await new Promise(r => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
  C.cc = await new Client().login('cora.ccm'); C.a = await new Client().login('ann.emp'); C.l = await new Client().login('lia.emp');
});
test.after(async () => { server.close(); await pool.end(); });

let r1;
test('create a raffle: first is live, next waits in Up next; entries add up automatically', async () => {
  assert.equal((await C.a.get('/api/admin/raffles')).status, 403);
  const body = { title: 'Volunteer Blitz', prize: 'Rangers tickets (pair)', prizes: 2, start: today(), end: today(), rule: 'hour' };
  const pv = await C.cc.post('/api/admin/raffles/preview', body);
  assert.deepEqual(pv.data, { eligible: 4, total: 8 }, 'ann 5 (5.5 hrs, pending ignored), bob 2, lia 1; former employee left out');
  const a = await C.cc.post('/api/admin/raffles', body); assert.equal(a.data.status, 'live'); r1 = a.data.id;
  const b = await C.cc.post('/api/admin/raffles', { ...body, title: 'Spring', rule: 'flat', no_committee: true }); assert.equal(b.data.status, 'upcoming');
  assert.equal((await C.cc.post(`/api/admin/raffles/${b.data.id}/make-live`)).status, 400, 'one live raffle at a time');
  const me = (await C.a.get('/api/raffle')).data.raffle;
  assert.equal(me.myEntries, 5); assert.equal(me.eligible, true);
  const adm = (await C.cc.get('/api/admin/raffles')).data;
  assert.equal(adm.live.total, 8); assert.deepEqual(adm.live.entries.map(e => e.n), [5, 2, 1]);
  assert.equal(adm.upcoming.length, 1);
});

test('drawing: weighted, winner leaves the drum, saved right away; close locks the record', async () => {
  const w1 = (await C.cc.post(`/api/admin/raffles/${r1}/draw`)).data.winner;
  assert.equal(w1.pool, 8); assert.equal(w1.people, 3);
  const w2 = (await C.cc.post(`/api/admin/raffles/${r1}/draw`)).data.winner;
  assert.notEqual(w2.name, w1.name, 'no one wins twice');
  assert.equal(w2.pool, 8 - w1.entries);
  assert.equal((await C.cc.post(`/api/admin/raffles/${r1}/draw`)).status, 400, 'all prizes drawn');
  const csv = await C.cc.get(`/api/admin/raffles/${r1}/export`);
  assert.match(csv.data, /Volunteer Blitz/); assert.match(csv.data, new RegExp(w1.name));
  assert.equal((await C.cc.post(`/api/admin/raffles/${r1}/close`)).status, 200);
  assert.equal((await C.cc.put(`/api/admin/raffles/${r1}`, { title: 'x', prize: 'y', start: today(), end: today() })).status, 400, 'records locked');
  const adm = (await C.cc.get('/api/admin/raffles')).data;
  assert.equal(adm.live, null); assert.equal(adm.history[0].total_entries, 8); assert.equal(adm.history[0].winners.length, 2);
  assert.equal((await C.a.get('/api/raffle')).data.raffle, null);
});

test('market limits and leaving the committee out; 1 per person', async () => {
  const up = (await C.cc.get('/api/admin/raffles')).data.upcoming[0];
  assert.equal((await C.cc.post(`/api/admin/raffles/${up.id}/make-live`)).status, 200);
  const adm = (await C.cc.get('/api/admin/raffles')).data;
  assert.deepEqual(adm.live.entries.map(e => e.name).sort(), ['ann Tester', 'cora Tester', 'lia Tester'], 'committee member bob is left out');
  const lub = await one(`SELECT id FROM markets WHERE name='Lubbock'`);
  await C.cc.put(`/api/admin/raffles/${up.id}`, { title: 'Spring', prize: 'Cap', start: today(), end: today(), rule: 'flat', market_id: lub.id });
  assert.equal((await C.a.get('/api/raffle')).data.raffle.eligible, false);
  assert.equal((await C.l.get('/api/raffle')).data.raffle.myEntries, 1);
  assert.ok((await one(`SELECT count(*)::int n FROM audit_log WHERE action LIKE 'raffle.%'`)).n >= 6);
});
