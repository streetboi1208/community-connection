'use strict';
// "View as": admins see what an employee sees; every action logged as the admin for them; sign-in changes blocked.
const test = require('node:test');
const assert = require('node:assert/strict');
if (!process.env.TEST_DATABASE_URL) { test('view as tests', { skip: 'TEST_DATABASE_URL not set' }, () => {}); return; }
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
  await q('TRUNCATE sessions, audit_log, employees RESTART IDENTITY CASCADE');
  const db = { one };
  ids.ada = await addPerson(db, 'V-0', 'ada.admin', { roles: ['admin'] });
  ids.mia = await addPerson(db, 'V-1', 'mia.mkt', { roles: ['mkt'] });
  ids.eve = await addPerson(db, 'V-2', 'eve.emp', { market: 'Lubbock' });
  await q(`UPDATE employees SET must_change=true WHERE id=$1`, [ids.eve]);
  server = createApp().listen(0); await new Promise(r => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
  await q(`UPDATE employees SET must_change=false WHERE id=$1`, [ids.eve]);
  for (const u of ['ada.admin', 'mia.mkt', 'eve.emp']) C[u.split('.')[0]] = await new Client().login(u);
  await q(`UPDATE employees SET must_change=true WHERE id=$1`, [ids.eve]);
});
test.after(async () => { server.close(); await pool.end(); });

test('only Administrators can start; not on themselves', async () => {
  assert.equal((await C.mia.post('/api/admin/view-as', { employee_id: ids.eve })).status, 403);
  assert.equal((await C.eve.get('/api/admin/view-as/people')).status, 403);
  assert.equal((await C.ada.post('/api/admin/view-as', { employee_id: ids.ada })).status, 400);
  const p = await C.ada.get('/api/admin/view-as/people?q=eve');
  assert.deepEqual(p.data.people.map(x => x.id), [ids.eve]);
});

test('while viewing: the employee\'s view, banner info, logged as the admin, sign-in changes blocked', async () => {
  assert.equal((await C.ada.post('/api/admin/view-as', { employee_id: ids.eve })).status, 200);
  const me = await C.ada.get('/api/me');
  assert.equal(me.data.user.id, ids.eve);
  assert.equal(me.data.user.market, 'Lubbock');
  assert.deepEqual(me.data.user.roles, []);
  assert.equal(me.data.user.must_change, false, 'no password page in View as');
  assert.equal(me.data.terms, null);
  assert.deepEqual(me.data.viewAs, { id: ids.eve, name: 'eve Tester', by: 'ada Tester' });
  assert.equal((await C.ada.get('/api/admin/people/' + ids.mia)).status, 403, 'admin tools are off');
  assert.equal((await C.ada.get('/api/mods')).data.perms.includes('viewas.use'), false);
  for (const [path, body] of [['/api/me/password', { current: 'x', password: 'Another-Password-1' }], ['/api/terms/accept', {}], ['/api/push/subscribe', {}], ['/api/mfa/setup', {}], ['/api/admin/view-as', { employee_id: ids.mia }]]) {
    const r = await C.ada.post(path, body);
    assert.equal(r.status, 403, path); assert.equal(r.data.viewAs, true, path);
  }
  const ch = await C.ada.req('PATCH', '/api/me', { shirt_size: 'L' });
  assert.equal(ch.status, 200, JSON.stringify(ch.data));
  const row = await one(`SELECT actor_id, detail FROM audit_log WHERE action='viewas.request' ORDER BY id DESC LIMIT 1`);
  assert.equal(row.actor_id, ids.ada); assert.equal(row.detail.viewing_as.id, ids.eve); assert.equal(row.detail.by, 'ada Tester');
  // The employee's own session is untouched.
  assert.equal((await C.eve.get('/api/me')).data.viewAs, null);
});

test('stop returns to the admin; it also lapses after an hour', async () => {
  assert.equal((await C.ada.post('/api/view-as/stop')).status, 200);
  const me = await C.ada.get('/api/me');
  assert.equal(me.data.user.id, ids.ada); assert.equal(me.data.viewAs, null);
  assert.ok(await one(`SELECT 1 FROM audit_log WHERE action='viewas.stop' AND actor_id=$1`, [ids.ada]));
  await C.ada.post('/api/admin/view-as', { employee_id: ids.eve });
  await q(`UPDATE sessions SET view_as_at = now() - interval '61 minutes' WHERE view_as IS NOT NULL`);
  assert.equal((await C.ada.get('/api/me')).data.user.id, ids.ada);
});
