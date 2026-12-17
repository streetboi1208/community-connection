'use strict';
// IT Help Desk: find people and their sign-in status, unlock, sign out everywhere, reset with an identity check,
// the Help Desk Log, and the market fence for Market admins.
const test = require('node:test');
const assert = require('node:assert/strict');
if (!process.env.TEST_DATABASE_URL) { test('help desk tests', { skip: 'TEST_DATABASE_URL not set' }, () => {}); return; }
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
  await q('TRUNCATE sessions, audit_log, security_alerts, employees RESTART IDENTITY CASCADE');
  const db = { one };
  ids.ada = await addPerson(db, 'H-0', 'ada.admin', { roles: ['admin'] });
  ids.it = await addPerson(db, 'H-1', 'ivy.it', { roles: ['it'] });
  ids.lbk = await addPerson(db, 'H-2', 'lee.lubbock', { roles: ['mkta'], market: 'Lubbock' });
  ids.pat = await addPerson(db, 'H-3', 'pat.permian');
  ids.lou = await addPerson(db, 'H-4', 'lou.lubbock', { market: 'Lubbock' });
  ids.mo = await addPerson(db, 'H-5', 'mo.marketing', { roles: ['mkt'] });
  ids.emp = await addPerson(db, 'H-6', 'eli.emp');
  server = createApp().listen(0); await new Promise(r => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
  C.ada = await new Client().login('ada.admin');
  C.it = await new Client().login('ivy.it');
  C.lbk = await new Client().login('lee.lubbock');
  C.emp = await new Client().login('eli.emp');
  C.mo = await new Client().login('mo.marketing');
});
test.after(async () => { server.close(); await pool.end(); });

test('only the help desk, Market admins and Administrators can use it', async () => {
  assert.equal((await C.emp.get('/api/helpdesk/people?q=pat')).status, 403);
  assert.equal((await C.mo.get('/api/helpdesk/people?q=pat')).status, 403, 'Marketing has no sign-in tools');
  assert.ok((await C.it.get('/api/mods')).data.perms.includes('helpdesk.use'));
  assert.ok(!(await C.mo.get('/api/mods')).data.perms.includes('helpdesk.use'));
});

test('search shows sign-in status, and locked accounts are listed up front', async () => {
  await q("UPDATE employees SET locked_until = now() + interval '10 minutes', failed_logins=5 WHERE id=$1", [ids.pat]);
  const r = await C.it.get('/api/helpdesk/people?q=pat');
  assert.equal(r.status, 200);
  const p = r.data.people.find(x => x.id === ids.pat);
  assert.equal(p.locked, true);
  assert.equal(p.has_account, true);
  assert.ok(r.data.locked.some(x => x.id === ids.pat), 'locked list');
  assert.equal(r.data.mustVerify, true);
  assert.equal(p.phone, undefined, 'no contact details');
});

test('help desk must record an identity check to unlock; Administrators may skip it', async () => {
  assert.equal((await C.it.post(`/api/helpdesk/people/${ids.pat}/unlock`, {})).status, 400);
  assert.equal((await C.it.post(`/api/helpdesk/people/${ids.pat}/unlock`, { verified_how: 'made-up' })).status, 400);
  const r = await C.it.post(`/api/helpdesk/people/${ids.pat}/unlock`, { verified_how: 'in_person' });
  assert.equal(r.status, 200);
  const e = await one('SELECT locked_until, failed_logins FROM employees WHERE id=$1', [ids.pat]);
  assert.equal(e.locked_until, null); assert.equal(e.failed_logins, 0);
  await q("UPDATE employees SET locked_until = now() + interval '10 minutes' WHERE id=$1", [ids.pat]);
  assert.equal((await C.ada.post(`/api/helpdesk/people/${ids.pat}/unlock`, {})).status, 200);
});

test('nobody but an Administrator helps an admin-role holder, and never yourself', async () => {
  assert.equal((await C.it.post(`/api/helpdesk/people/${ids.mo}/unlock`, { verified_how: 'callback' })).status, 403);
  assert.equal((await C.it.post(`/api/helpdesk/people/${ids.ada}/signout`, {})).status, 403);
  assert.equal((await C.it.post(`/api/helpdesk/people/${ids.it}/signout`, {})).status, 400);
  assert.equal((await C.ada.post(`/api/helpdesk/people/${ids.mo}/unlock`, {})).status, 200);
});

test('sign out everywhere ends every session but keeps the password', async () => {
  const before = await one('SELECT pass_hash FROM employees WHERE id=$1', [ids.emp]);
  const r = await C.it.post(`/api/helpdesk/people/${ids.emp}/signout`, {});
  assert.equal(r.status, 200);
  assert.ok(r.data.devices >= 1);
  assert.equal((await C.emp.get('/api/me')).data.user, null, 'their session is gone');
  assert.equal((await one('SELECT pass_hash FROM employees WHERE id=$1', [ids.emp])).pass_hash, before.pass_hash);
});

test('Market admins: same tools, their own market only', async () => {
  const r = await C.lbk.get('/api/helpdesk/people?q=tester');
  assert.equal(r.status, 200);
  assert.ok(r.data.people.length > 0);
  assert.ok(r.data.people.every(x => x.market === 'Lubbock'), 'only Lubbock');
  assert.equal(r.data.market, 'Lubbock');
  assert.equal((await C.lbk.post(`/api/helpdesk/people/${ids.pat}/unlock`, { verified_how: 'manager' })).status, 404, 'Permian is out of reach');
  assert.equal((await C.lbk.post(`/api/admin/people/${ids.pat}/account`, { verified_how: 'manager' })).status, 403);
  assert.equal((await C.lbk.post(`/api/admin/people/${ids.lou}/account`, {})).status, 400, 'identity check required');
  assert.equal((await C.lbk.post(`/api/admin/people/${ids.lou}/account`, { verified_how: 'manager' })).status, 200);
});

test('Help Desk Log shows who helped whom and how they checked; Market admins see their market', async () => {
  await C.it.post(`/api/admin/people/${ids.pat}/account`, { verified_how: 'callback' });
  const all = await C.it.get('/api/helpdesk/log');
  assert.equal(all.status, 200);
  const reset = all.data.rows.find(x => x.person_id === ids.pat && x.what === 'Reset password');
  assert.ok(reset);
  assert.match(reset.verified, /Called them back/);
  assert.ok(all.data.rows.some(x => x.what === 'Unlocked'));
  assert.ok(all.data.rows.some(x => x.what === 'Signed out everywhere'));
  const mine = await C.lbk.get('/api/helpdesk/log');
  assert.ok(mine.data.rows.length > 0);
  assert.ok(mine.data.rows.every(x => x.market === 'Lubbock'));
  assert.equal((await new Client().login('mo.marketing').then(c => c.get('/api/helpdesk/log'))).status, 403);
});

test('many resets in an hour raise a security alert', async () => {
  for (let i = 0; i < 10; i++) await q("INSERT INTO audit_log (actor_id, action, target) VALUES ($1, 'account.reset', $2)", [ids.it, `employee:${ids.emp}`]);
  await C.it.post(`/api/helpdesk/people/${ids.emp}/unlock`, { verified_how: 'video' });
  assert.ok(await one("SELECT 1 FROM security_alerts WHERE kind='helpdesk_volume'"));
});
