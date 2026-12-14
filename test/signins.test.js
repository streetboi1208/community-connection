'use strict';
// Sign-ins at launch: usernames from work email, admin-typed usernames and temporary passwords, and the
// shared starter password (hash only, one-time, expires, never for admin roles, can't be reused).
const test = require('node:test');
const assert = require('node:assert/strict');
if (!process.env.TEST_DATABASE_URL) { test('sign-in tests', { skip: 'TEST_DATABASE_URL not set' }, () => {}); return; }
process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
const { pool, one, q } = require('../src/db');
const { migrate } = require('../db/migrate');
const { createApp } = require('../src/server');
const { makeClient, addPerson } = require('./_client');

let base, server;
const Client = makeClient(() => base, { one, q });
const C = {}; const ids = {};
const STARTER = 'Launch-Test-Pass-1';
const raw = async (username, password) => {
  const r = await fetch(base + '/api/login', { method: 'POST', headers: { 'content-type': 'application/json', 'x-requested-with': 'cc' }, body: JSON.stringify({ username, password }) });
  return { status: r.status, data: await r.json(), cookie: (r.headers.get('set-cookie') || '').split(';')[0] };
};
async function blank(no, first, last, email, extra = {}) {
  const m = await one("SELECT id FROM markets WHERE name='Permian Basin'");
  return (await one(`INSERT INTO employees (emp_no, first_name, last_name, market_id, work_email, roles, terms_version, terms_accepted_at)
    VALUES ($1,$2,$3,$4,$5,$6,0,now()) RETURNING id`, [no, first, last, m.id, email, extra.roles || []])).id;
}

test.before(async () => {
  await migrate();
  await q('TRUNCATE sessions, audit_log, employees RESTART IDENTITY CASCADE');
  await q("DELETE FROM settings WHERE key='starter_password'");
  const db = { one };
  ids.ada = await addPerson(db, 'S-0', 'ada.admin', { roles: ['admin'] });
  ids.it = await addPerson(db, 'S-1', 'ivy.it', { roles: ['it'] });
  ids.emp = await addPerson(db, 'S-2', 'eli.emp');
  ids.eddie = await blank('S-10', 'Eddie', 'Montoya', 'EMontoya@cnbtx.com');
  ids.jm1 = await blank('S-11', 'Jose', 'Martinez', 'jmartinez@cnbtx.com');
  ids.jm2 = await blank('S-12', 'Juan', 'Martinez', null);
  ids.ff = await blank('S-13', 'Fran', 'Friend', 'fran@gmail.com');
  ids.boss = await blank('S-14', 'Bo', 'Boss', 'bboss@cnbtx.com', { roles: ['mkt'] });
  ids.amy = await blank('S-15', 'Amy', 'Adams', 'aadams@cnbtx.com');
  ids.ben = await blank('S-16', 'Ben', 'Bell', 'bbell@cnbtx.com');
  server = createApp().listen(0); await new Promise(r => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
  C.ada = await new Client().login('ada.admin');
  C.it = await new Client().login('ivy.it');
  C.emp = await new Client().login('eli.emp');
});
test.after(async () => { server.close(); await pool.end(); });

test('Create sign-in: username from work email, typed username and password, fallback first.last', async () => {
  let s = await C.ada.get(`/api/admin/people/${ids.eddie}/username-suggestion`);
  assert.equal(s.data.username, 'emontoya'); assert.equal(s.data.fromEmail, true);
  let r = await C.ada.post(`/api/admin/people/${ids.eddie}/account`, {});
  assert.equal(r.status, 200); assert.equal(r.data.username, 'emontoya'); assert.ok(r.data.tempPassword);
  // Typed password: checked against the rules, never echoed back.
  r = await C.ada.post(`/api/admin/people/${ids.amy}/account`, { password: 'short' });
  assert.equal(r.status, 400);
  r = await C.ada.post(`/api/admin/people/${ids.amy}/account`, { username: 'amy.a', password: 'My-Own-Temp-77' });
  assert.equal(r.status, 200); assert.equal(r.data.username, 'amy.a'); assert.equal(r.data.tempPassword, null);
  assert.equal((await raw('amy.a', 'My-Own-Temp-77')).data.mustChange, true);
  // Taken / bad usernames
  assert.equal((await C.ada.post(`/api/admin/people/${ids.ben}/account`, { username: 'emontoya' })).status, 409);
  assert.equal((await C.ada.post(`/api/admin/people/${ids.ben}/account`, { username: 'Bad Name!' })).status, 400);
  // No CNB work email: first.last, numbered on collision
  await q("UPDATE employees SET username='juan.martinez' WHERE id=$1", [ids.emp]);
  s = await C.ada.get(`/api/admin/people/${ids.jm2}/username-suggestion`);
  assert.equal(s.data.username, 'juan.martinez2'); assert.equal(s.data.fromEmail, false);
  await q("UPDATE employees SET username='eli.emp' WHERE id=$1", [ids.emp]);
  // Change a username on its own
  assert.equal((await C.ada.post(`/api/admin/people/${ids.amy}/username`, { username: 'aadams' })).data.username, 'aadams');
  assert.equal((await C.emp.post(`/api/admin/people/${ids.amy}/username`, { username: 'x1' })).status, 403);
});

test('Starter password: admin only, stored as a hash, never returned', async () => {
  assert.equal((await C.it.put('/api/admin/signins/starter', { password: STARTER, confirm: STARTER, days: 14 })).status, 403);
  assert.equal((await C.ada.put('/api/admin/signins/starter', { password: STARTER, confirm: 'nope', days: 14 })).status, 400);
  assert.equal((await C.ada.put('/api/admin/signins/starter', { password: STARTER, confirm: STARTER, days: 14 })).status, 200);
  const st = await one("SELECT value FROM settings WHERE key='starter_password'");
  assert.ok(st.value.hash.startsWith('scrypt2$')); assert.ok(!JSON.stringify(st.value).includes(STARTER));
  const v = await C.it.get('/api/admin/signins');
  assert.equal(v.status, 200); assert.ok(!JSON.stringify(v.data).includes(STARTER)); assert.ok(!JSON.stringify(v.data).includes('scrypt'));
  assert.equal(v.data.canManage, false);
  assert.equal((await C.emp.get('/api/admin/signins')).status, 403);
});

test('Launch: eligible people only; usernames from email; one-time; admin roles and expired refused; not reusable', async () => {
  // jm1 has no sign-in yet; give someone else his email name first to force a collision.
  await q("UPDATE employees SET username='jmartinez' WHERE id=$1", [ids.emp]);
  const r = await C.ada.post('/api/admin/signins/launch', {});
  assert.equal(r.status, 200);
  assert.equal(r.data.created, 2); // Jose Martinez and Ben Bell (Eddie and Amy already had sign-ins; no-email, gmail, admin-role skipped)
  assert.deepEqual(r.data.numbered.map(x => x.username), ['jmartinez2']);
  await q("UPDATE employees SET username='eli.emp' WHERE id=$1", [ids.emp]);
  for (const id of [ids.jm2, ids.ff, ids.boss]) assert.equal((await one('SELECT pass_hash FROM employees WHERE id=$1', [id])).pass_hash, null);

  // Works, forces a change, and nothing else works until then.
  let l = await raw('bbell', STARTER);
  assert.equal(l.status, 200); assert.equal(l.data.mustChange, true);
  const ben = new Client(); ben.cookie = l.cookie;
  assert.equal((await ben.get('/api/opps')).status, 403);
  assert.equal((await ben.post('/api/me/password', { current: STARTER, next: STARTER })).status, 400);
  assert.equal((await ben.post('/api/me/password', { current: STARTER, next: 'Bens-Own-Pass-9' })).status, 200);
  assert.equal((await raw('bbell', STARTER)).status, 401); // only once
  assert.equal((await one('SELECT starter_until FROM employees WHERE id=$1', [ids.ben])).starter_until, null);

  // An admin role added later: the starter password stops opening that account.
  await q("UPDATE employees SET roles='{mkt}' WHERE id=$1", [ids.jm1]);
  l = await raw('jmartinez2', STARTER);
  assert.equal(l.status, 403); assert.match(l.data.error, /admin tools/);
  await q("UPDATE employees SET roles='{}' WHERE id=$1", [ids.jm1]);

  // Expired
  await q("UPDATE employees SET starter_until=now() - interval '1 minute' WHERE id=$1", [ids.jm1]);
  l = await raw('jmartinez2', STARTER);
  assert.equal(l.status, 401); assert.match(l.data.error, /expired/);
  let v = await C.ada.get('/api/admin/signins');
  assert.equal(v.data.counts.starterExpired, 1);
  assert.ok(v.data.used.some(u => u.username === 'bbell' && u.ip));

  // Restart the clock
  const rn = await C.ada.post('/api/admin/signins/launch', { renew: true });
  assert.equal(rn.data.renewed, 1);
  assert.equal((await raw('jmartinez2', STARTER)).status, 200);

  // Wrong passwords still lock the account
  for (let i = 0; i < 5; i++) await raw('jmartinez2', 'Wrong-Pass-000');
  assert.equal((await raw('jmartinez2', STARTER)).status, 423);
  await q('UPDATE employees SET locked_until=NULL WHERE id=$1', [ids.jm1]);

  // Turn off: waiting accounts stop opening right away.
  const off = await C.ada.del('/api/admin/signins/starter');
  assert.equal(off.data.stopped, 1);
  assert.equal((await raw('jmartinez2', STARTER)).status, 401);
  // A personal reset clears the starter flag.
  const rs = await C.ada.post(`/api/admin/people/${ids.jm1}/account`, {});
  assert.equal((await one('SELECT starter_until FROM employees WHERE id=$1', [ids.jm1])).starter_until, null);
  assert.equal((await raw('jmartinez2', rs.data.tempPassword)).status, 200);
  v = await C.ada.get('/api/admin/signins');
  assert.equal(v.data.starter.set, false);
});

test('Usernames from work email for everyone: preview, then apply; people already using the app kept unless asked', async () => {
  await q("UPDATE employees SET username='eddie.montoya', must_change=false WHERE id=$1", [ids.eddie]);
  await q("UPDATE employees SET work_email='bboss@cnbtx.com', username=NULL WHERE id=$1", [ids.boss]);
  let r = await C.ada.post('/api/admin/signins/usernames', { dry: true });
  assert.ok(r.data.changes.some(x => x.to === 'bboss'));
  assert.ok(r.data.skippedInUse.some(x => x.from === 'eddie.montoya' && x.to === 'emontoya'));
  assert.equal((await one('SELECT username FROM employees WHERE id=$1', [ids.boss])).username, null); // dry run changed nothing
  r = await C.ada.post('/api/admin/signins/usernames', { include_signed_in: true });
  assert.equal((await one('SELECT username FROM employees WHERE id=$1', [ids.eddie])).username, 'emontoya');
  assert.equal((await one('SELECT username FROM employees WHERE id=$1', [ids.boss])).username, 'bboss');
  assert.equal((await one('SELECT username FROM employees WHERE id=$1', [ids.ff])).username, null); // gmail: not touched
  assert.equal((await C.it.post('/api/admin/signins/usernames', {})).status, 403);
});

test('One-time switch of existing usernames to the email name; old usernames still sign in', async () => {
  const { hashPassword } = require('../src/auth');
  const m = await one("SELECT id FROM markets WHERE name='Permian Basin'");
  const mk = async (no, u, email) => (await one(`INSERT INTO employees (emp_no, first_name, last_name, market_id, username, work_email, pass_hash, must_change, terms_version, terms_accepted_at)
    VALUES ($1,'Z','Z',$2,$3,$4,$5,false,99,now()) RETURNING id`, [no, m.id, u, email, hashPassword('Zed-Pass-12345')])).id;
  const a = await mk('Z-1', 'zoe.zed', 'zzed@cnbtx.com');
  const b = await mk('Z-2', 'zzed', 'other@cnbtx.com');           // already holds a's email name
  const d = await mk('D-zz', 'demo.zz', 'dzz@cnbtx.com');          // demo: never touched
  const g = await mk('Z-3', 'gus.g', 'gus@gmail.com');             // no CNB email: never touched
  await q("DELETE FROM settings WHERE key='usernames_from_email_v1'");
  await migrate();
  const u = async id => (await one('SELECT username, old_username FROM employees WHERE id=$1', [id]));
  assert.deepEqual(await u(b), { username: 'other', old_username: 'zzed' });
  assert.equal((await u(a)).username, 'zzed2'); // email name was someone's (old) username: numbered, no ambiguity
  assert.equal((await u(a)).old_username, 'zoe.zed');
  assert.equal((await u(d)).username, 'demo.zz');
  assert.equal((await u(g)).username, 'gus.g');
  // Old and new usernames both sign in; runs only once.
  assert.equal((await raw('zoe.zed', 'Zed-Pass-12345')).status, 200);
  assert.equal((await raw('zzed2', 'Zed-Pass-12345')).status, 200);
  assert.equal((await raw('other', 'Zed-Pass-12345')).status, 200);
  await q("UPDATE employees SET username='zoe.zed2' WHERE id=$1", [a]);
  await migrate();
  assert.equal((await u(a)).username, 'zoe.zed2');
  const v = await C.ada.get('/api/admin/signins');
  assert.ok(v.data.renamed.some(x => x.from === 'zzed' && x.to === 'other' && x.in_use));
});
