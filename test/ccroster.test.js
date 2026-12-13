'use strict';
// Culture Committee roster: members see names and roles only; Administrators see attendance at a glance,
// set officers, and add or remove members.
const test = require('node:test');
const assert = require('node:assert/strict');
if (!process.env.TEST_DATABASE_URL) { test('roster tests', { skip: 'TEST_DATABASE_URL not set' }, () => {}); return; }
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
  await q('TRUNCATE cc_meeting_attendance, sessions, audit_log, employees RESTART IDENTITY CASCADE');
  await q(`DELETE FROM settings WHERE key IN ('cc_officers','cc_treasurer')`);
  const db = { one };
  ids.ada = await addPerson(db, 'O-1', 'ada.admin', { roles: ['admin'], culture_committee: true });
  ids.mia = await addPerson(db, 'O-2', 'mia.cc', { culture_committee: true });
  ids.tess = await addPerson(db, 'O-3', 'tess.cc', { culture_committee: true });
  ids.eve = await addPerson(db, 'O-4', 'eve.emp', {});
  server = createApp().listen(0); await new Promise(r => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
  for (const u of ['ada.admin', 'mia.cc', 'eve.emp']) C[u.split('.')[0]] = await new Client().login(u);
});
test.after(async () => { server.close(); await pool.end(); });

test('roster: who sees what, officers, add and remove', async () => {
  assert.equal((await C.eve.get('/api/cc/roster')).status, 403);
  const m = await C.mia.get('/api/cc/roster');
  assert.equal(m.status, 200);
  assert.equal(m.data.members.length, 3); assert.equal(m.data.voting, 2, 'liaison does not vote');
  assert.equal(m.data.members.find(x => x.id === ids.ada).role, 'Liaison');
  assert.equal(m.data.attendance, undefined, 'members never see attendance'); assert.equal(m.data.manage, false);
  assert.equal((await C.mia.put('/api/cc/roster/officers', { president: ids.mia })).status, 403);
  // Officers.
  assert.equal((await C.ada.put('/api/cc/roster/officers', { president: ids.eve })).status, 400, 'officers are members');
  assert.equal((await C.ada.put('/api/cc/roster/officers', { president: ids.mia, treasurer: ids.mia })).status, 400, 'one role each');
  assert.equal((await C.ada.put('/api/cc/roster/officers', { president: ids.mia, treasurer: ids.tess })).status, 200);
  assert.equal(Number((await one(`SELECT value FROM settings WHERE key='cc_treasurer'`)).value), ids.tess, 'Treasurer is the one budgets use');
  const a = await C.ada.get('/api/cc/roster');
  assert.equal(a.data.members[0].role, 'President', 'officers first');
  assert.equal(a.data.members.find(x => x.id === ids.tess).role, 'Treasurer');
  assert.ok(a.data.attendance[ids.mia], 'admins see attendance'); assert.equal(a.data.attendance[ids.ada], undefined, 'liaison has no card');
  assert.equal(a.data.meetings.length, a.data.attendance[ids.mia].cells.length);
  // Mark a past meeting and see it in the grid.
  const past = a.data.meetings.filter(x => x.date <= new Date().toISOString().slice(0, 10));
  if (past.length) {
    assert.equal((await C.ada.put('/api/cc/report/attendance', { date: past[0].date, employee_id: ids.mia, status: 'present' })).status, 200);
    const g = (await C.ada.get('/api/cc/roster')).data.attendance[ids.mia];
    assert.equal(g.cells[0], 'present'); assert.equal(g.attended, 1);
  }
  // Add and remove members.
  assert.equal((await C.ada.post('/api/cc/roster/members', { employee_id: ids.eve })).status, 200);
  assert.equal((await C.eve.get('/api/cc/roster')).status, 200, 'now a member');
  assert.equal((await C.ada.del('/api/cc/roster/members/' + ids.tess)).status, 200);
  assert.equal((await one(`SELECT value FROM settings WHERE key='cc_treasurer'`)).value, null, 'leaving gives up the officer role');
  assert.equal((await C.ada.del('/api/cc/roster/members/' + ids.tess)).status, 400);
  const perms = (await C.ada.get('/api/mods')).data.perms;
  assert.ok(perms.includes('ccroster.manage') && perms.includes('ccroster.view'));
});
