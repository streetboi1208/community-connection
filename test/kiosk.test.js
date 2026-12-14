'use strict';
// Kiosk details: nearest-15-minute rounding, coordinator PIN, undo a check-out, edit times, check everyone out.
const test = require('node:test');
const assert = require('node:assert/strict');
if (!process.env.TEST_DATABASE_URL) { test('kiosk tests', { skip: 'TEST_DATABASE_URL not set' }, () => {}); return; }
process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
const { pool, one, many, q } = require('../src/db');
const { migrate } = require('../db/migrate');
const { createApp } = require('../src/server');
const { makeClient, addPerson } = require('./_client');

let base, server, opp, token, ids = {};
const Client = makeClient(() => base, { one, q });
const K = async (method, path, body, pin) => {
  const r = await fetch(base + '/api/kiosk' + path, { method, headers: { 'x-kiosk': token, 'x-requested-with': 'cc', ...(pin ? { 'x-kiosk-pin': pin } : {}), ...(body ? { 'content-type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, data: await r.json().catch(() => ({})) };
};
const ago = (id, mins) => q(`UPDATE checkins SET check_in = now() - ($2 || ' minutes')::interval WHERE employee_id=$1`, [id, String(mins)]);

test.before(async () => {
  await migrate();
  await q('TRUNCATE guest_hours, checkins, kiosks, hours, sessions, audit_log, employees, opportunities RESTART IDENTITY CASCADE');
  const pb = (await one(`SELECT id FROM markets WHERE name='Permian Basin'`)).id;
  ids.cal = await addPerson({ one }, 'K-1', 'cal.ccm', { roles: ['ccm'] });
  for (const [n, u] of [['a', 'ann.emp'], ['b', 'bo.emp'], ['c', 'cy.emp']]) ids[n] = await addPerson({ one }, 'K-' + u, u, {});
  opp = (await one(`INSERT INTO opportunities (title, market_id, location) VALUES ('Build day', $1, 'Habitat site') RETURNING id`, [pb])).id;
  server = createApp().listen(0); await new Promise(r => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
  const cal = await new Client().login('cal.ccm');
  token = (await cal.post('/api/admin/kiosk', { opp_id: opp })).data.token;
});
test.after(async () => { server.close(); await pool.end(); });

test('time is rounded to the nearest 15 minutes, never less than 15', async () => {
  await K('POST', '/checkin', { employee_id: ids.a, guests: 1 });
  await ago(ids.a, 97);
  assert.equal((await K('POST', '/checkout', { employee_id: ids.a })).data.minutes, 90);
  await K('POST', '/checkin', { employee_id: ids.b });
  await ago(ids.b, 113);
  assert.equal((await K('POST', '/checkout', { employee_id: ids.b })).data.minutes, 120);
  await K('POST', '/checkin', { employee_id: ids.c });
  assert.equal((await K('POST', '/checkout', { employee_id: ids.c })).data.minutes, 15);
  assert.equal((await one(`SELECT minutes FROM guest_hours WHERE hours_id IS NOT NULL`)).minutes, 90, 'guest time matches the host');
});

test('the coordinator PIN is set once and guards fixes', async () => {
  assert.equal((await K('GET', '/state')).data.hasPin, false);
  assert.equal((await K('GET', '/done', null, '1234')).data.needPin, true);
  assert.equal((await K('POST', '/pin', { pin: '12' })).status, 400);
  assert.equal((await K('POST', '/pin', { pin: '4321' })).status, 200);
  assert.equal((await K('POST', '/pin', { pin: '9999' })).status, 409, "can't be replaced from the iPad");
  assert.equal((await K('GET', '/done', null, '0000')).status, 403);
  assert.equal((await K('GET', '/done', null, '4321')).data.rows.length, 3);
});

test('undo a check-out puts them back on Here now and takes the hours off', async () => {
  const row = (await K('GET', '/done', null, '4321')).data.rows.find(r => r.employeeId === ids.c);
  assert.equal((await K('POST', `/done/${row.id}/undo`, {}, '4321')).status, 200);
  assert.equal((await one('SELECT count(*)::int AS n FROM hours WHERE employee_id=$1', [ids.c])).n, 0);
  assert.ok((await K('GET', '/state')).data.checkedIn.some(x => x.id === ids.c));
  const a = (await K('GET', '/done', null, '4321')).data.rows.find(r => r.employeeId === ids.a);
  assert.equal((await K('POST', `/done/${a.id}/undo`, {}, '4321')).status, 200);
  assert.equal((await one('SELECT count(*)::int AS n FROM guest_hours WHERE hours_id IS NOT NULL')).n, 0, 'guest time comes off too');
});

test('edit times re-rounds and is logged', async () => {
  const b = (await K('GET', '/done', null, '4321')).data.rows.find(r => r.employeeId === ids.b);
  assert.equal((await K('PUT', `/done/${b.id}`, { in: '09:00', out: '08:00' }, '4321')).status, 400);
  const r = await K('PUT', `/done/${b.id}`, { in: '09:05', out: '11:52' }, '4321');
  assert.equal(r.data.minutes, 165);
  assert.ok(await one(`SELECT 1 FROM audit_log WHERE action='kiosk.times.edit'`));
});

test('check everyone out at once', async () => {
  await ago(ids.a, 60); await ago(ids.c, 30);
  const r = await K('POST', '/checkout-all', {}, '4321');
  assert.equal(r.data.people, 2);
  assert.equal((await K('GET', '/state')).data.checkedIn.length, 0);
  assert.deepEqual((await many(`SELECT minutes FROM hours WHERE employee_id = ANY($1::int[]) ORDER BY employee_id`, [[ids.a, ids.c]])).map(x => x.minutes), [60, 30]);
});

test('five wrong PINs lock it for a while', async () => {
  for (let i = 0; i < 5; i++) await K('POST', '/pin/check', {}, '0000');
  assert.equal((await K('POST', '/pin/check', {}, '4321')).status, 429);
});
