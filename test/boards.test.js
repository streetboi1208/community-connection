'use strict';
// Board Service in one place (Dec 15 2026): the employee page's data, the coordinator page's data and who can see it,
// plus the App Usage report being Administrators only.
const test = require('node:test');
const assert = require('node:assert/strict');
if (!process.env.TEST_DATABASE_URL) { test('board service tests', { skip: 'TEST_DATABASE_URL not set' }, () => {}); return; }
process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
const { pool, one, q } = require('../src/db');
const { migrate } = require('../db/migrate');
const { createApp } = require('../src/server');
const { today } = require('../src/util');
const { makeClient, addPerson } = require('./_client');

let base, server;
const Client = makeClient(() => base, { one, q });
const C = {}; const ids = {};

test.before(async () => {
  await migrate();
  await q('TRUNCATE board_hours, board_seats, page_views, hours, sessions, audit_log, employees RESTART IDENTITY CASCADE');
  const db = { one };
  ids.ada = await addPerson(db, 'B-1', 'ada.admin', { roles: ['admin'] });
  ids.cal = await addPerson(db, 'B-2', 'cal.comp', { roles: ['comp'] });
  ids.eve = await addPerson(db, 'B-3', 'eve.emp', {});
  ids.lou = await addPerson(db, 'B-4', 'lou.mkta', { roles: ['mkta'], market: 'Lubbock' });
  server = createApp().listen(0); await new Promise(r => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
  for (const u of ['ada.admin', 'cal.comp', 'eve.emp', 'lou.mkta']) C[u.split('.')[0]] = await new Client().login(u);
});
test.after(async () => { server.close(); await pool.end(); });

test('employee adds a seat, a coordinator reviews it on Board Service, then board hours show up on both pages', async () => {
  assert.equal((await C.eve.get('/api/admin/boards')).status, 403);
  const s = await C.eve.post('/api/board-seats', { org_name: 'Habitat for Humanity', title: 'Treasurer', start_date: '2025-01-15', is_current: true, description: 'Board finance', cra_lmi: true, cra_finance: true });
  assert.equal(s.status, 200);
  let d = (await C.ada.get('/api/admin/boards')).data;
  assert.deepEqual(d.waiting, { seats: 1, hours: 0 }); assert.equal(d.members.length, 0); assert.equal(d.canApprove, true);
  assert.equal((await C.ada.get('/api/admin/summary')).data.board, 1, 'Home "waiting" tile counts board items together');
  assert.equal((await C.ada.post(`/api/admin/board-seats/${s.data.id}/decide`, { decision: 'approved' })).status, 200);
  assert.equal((await C.eve.post('/api/board-hours', { board_seat_id: s.data.id, date: today(), hours: 2, details: 'Board meeting' })).status, 200);
  let mine = (await C.eve.get('/api/my-board-hours')).data;
  assert.equal(mine.rows.length, 1); assert.equal(mine.rows[0].status, 'pending'); assert.equal(mine.ytdMinutes, 0, 'counts once approved');
  d = (await C.ada.get('/api/admin/boards')).data;
  assert.deepEqual(d.waiting, { seats: 0, hours: 1 });
  assert.equal(d.members.length, 1); assert.equal(d.members[0].org_name, 'Habitat for Humanity');
  const bh = (await one('SELECT id FROM board_hours')).id;
  assert.equal((await C.ada.post(`/api/admin/board-hours/${bh}/decide`, { decision: 'approved' })).status, 200);
  mine = (await C.eve.get('/api/my-board-hours')).data;
  assert.equal(mine.ytdMinutes, 120); assert.equal(mine.ytdPoints, 1, '0.5 point an hour');
  assert.equal((await C.ada.get('/api/admin/boards')).data.members[0].ytd_min, 120);
  assert.equal((await C.ada.get('/api/admin/summary')).data.board, 0);
});

test('Compliance sees board members (read only); a Market admin sees only their market', async () => {
  const c = (await C.cal.get('/api/admin/boards')).data;
  assert.equal(c.members.length, 1); assert.equal(c.canApprove, false); assert.equal(c.canExport, true);
  const l = (await C.lou.get('/api/admin/boards')).data;
  assert.equal(l.members.length, 0, 'Permian Basin seat is outside Lubbock'); assert.equal(l.scope, 'market');
  assert.ok((await C.cal.get('/api/mods')).data.perms.includes('boards.admin'));
  assert.ok(!(await C.eve.get('/api/mods')).data.perms.includes('boards.admin'));
});

test('App Usage report: Administrators only, not Compliance or Market admins', async () => {
  assert.equal((await C.ada.get('/api/admin/reports/usage')).status, 200);
  assert.equal((await C.cal.get('/api/admin/reports/usage')).status, 403);
  assert.equal((await C.lou.get('/api/admin/reports/usage')).status, 403);
  assert.ok(!(await C.cal.get('/api/mods')).data.perms.includes('usage.view'));
  assert.ok((await C.ada.get('/api/mods')).data.perms.includes('usage.view'));
});
