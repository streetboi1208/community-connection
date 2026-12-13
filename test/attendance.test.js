'use strict';
// No-shows and cancellations: every cancellation recorded (late = within 24 hours), reasons, roster marks, report.
const test = require('node:test');
const assert = require('node:assert/strict');
if (!process.env.TEST_DATABASE_URL) { test('attendance tests', { skip: 'TEST_DATABASE_URL not set' }, () => {}); return; }
process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
const { pool, one, many, q } = require('../src/db');
const { migrate } = require('../db/migrate');
const { createApp } = require('../src/server');
const { makeClient, addPerson } = require('./_client');

let base, server, pb, opp, ids = {};
const Client = makeClient(() => base, { one, q });
const C = {};

test.before(async () => {
  await migrate();
  await q('TRUNCATE sessions, audit_log, employees, opportunities RESTART IDENTITY CASCADE');
  pb = (await one(`SELECT id FROM markets WHERE name='Permian Basin'`)).id;
  ids.ada = await addPerson({ one }, 'A-1', 'ada.admin', { roles: ['admin'] });
  ids.cal = await addPerson({ one }, 'A-2', 'cal.ccm', { roles: ['ccm'] });
  ids.eve = await addPerson({ one }, 'A-3', 'eve.emp', {});
  ids.bo = await addPerson({ one }, 'A-4', 'bo.emp', {});
  server = createApp().listen(0); await new Promise(r => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
  for (const u of ['ada.admin', 'cal.ccm', 'eve.emp', 'bo.emp']) C[u.split('.')[0]] = await new Client().login(u);
  opp = (await one(`INSERT INTO opportunities (title, market_id, location, created_by) VALUES ('Pantry', $1, 'Food bank', $2) RETURNING id`, [pb, ids.ada])).id;
});
test.after(async () => { server.close(); await pool.end(); });

// A shift starting `h` hours from now (Central time).
async function shiftIn(h) {
  return (await one(`INSERT INTO shifts (opp_id, date, start_time, end_time, capacity)
    SELECT $1, (t AT TIME ZONE 'America/Chicago')::date, LEAST(date_trunc('minute', (t AT TIME ZONE 'America/Chicago'))::time, '23:58'::time), '23:59'::time, 10
      FROM (SELECT now() + ($2 || ' hours')::interval AS t) x RETURNING id`, [opp, String(h)])).id;
}

test('cancelling more than 24 hours ahead is on time; inside 24 hours is late, with a reason', async () => {
  const far = await shiftIn(72);
  const near = await shiftIn(3);
  await C.eve.post(`/api/opps/${opp}/signup`, { shiftIds: [far] });
  await C.bo.post(`/api/opps/${opp}/signup`, { shiftIds: [near] });
  const s1 = (await one('SELECT id FROM signups WHERE shift_id=$1', [far])).id;
  const s2 = (await one('SELECT id FROM signups WHERE shift_id=$1', [near])).id;
  assert.equal((await C.bo.get(`/api/signups/${s1}/cancel-check`)).status, 404, "can't see someone else's sign-up");
  const chk = (await C.bo.get(`/api/signups/${s2}/cancel-check`)).data;
  assert.equal(chk.late, true);
  // The plain cancel still gets recorded (trigger), on time.
  assert.equal((await C.eve.del(`/api/signups/${s1}`)).status, 200);
  const r = await C.bo.post(`/api/signups/${s2}/cancel`, { reason: 'Work conflict' });
  assert.equal(r.status, 200); assert.equal(r.data.late, true);
  const rows = await many('SELECT employee_id, late, reason FROM signup_cancels ORDER BY id');
  assert.deepEqual(rows.map(x => [x.employee_id, x.late, x.reason]), [[ids.eve, false, null], [ids.bo, true, 'Work conflict']]);
});

test('coordinators mark past sign-ups; kiosk check-ins count as attended', async () => {
  const past = (await one(`INSERT INTO shifts (opp_id, date, start_time, end_time, capacity) VALUES ($1, current_date - 3, '09:00', '11:00', 10) RETURNING id`, [opp])).id;
  for (const e of [ids.eve, ids.bo, ids.ada]) await q('INSERT INTO signups (shift_id, employee_id) VALUES ($1,$2)', [past, e]);
  await q(`INSERT INTO hours (employee_id, opp_id, shift_id, source, date, minutes, status) VALUES ($1,$2,$3,'kiosk', current_date - 3, 120, 'approved')`, [ids.ada, opp, past]);
  assert.equal((await C.eve.get(`/api/admin/opps/${opp}/attendance`)).status, 403);
  const d = (await C.cal.get(`/api/admin/opps/${opp}/attendance`)).data;
  assert.equal(d.people.length, 3);
  assert.equal(d.people.find(p => p.employee_id === ids.ada).status, 'attended');
  assert.equal(d.cancels.length, 2);
  assert.equal((await C.cal.put(`/api/admin/opps/${opp}/attendance`, { shift_id: past, employee_id: ids.eve, status: 'no_show' })).status, 200);
  assert.equal((await C.cal.put(`/api/admin/opps/${opp}/attendance`, { shift_id: past, employee_id: ids.bo, status: 'excused' })).status, 200);
  const future = await shiftIn(80);
  await q('INSERT INTO signups (shift_id, employee_id) VALUES ($1,$2)', [future, ids.eve]);
  assert.equal((await C.cal.put(`/api/admin/opps/${opp}/attendance`, { shift_id: future, employee_id: ids.eve, status: 'no_show' })).status, 404, "can't mark a shift that hasn't happened");
});

test('the report adds up show rate, no-shows and late cancellations by employee', async () => {
  const r = (await C.ada.get('/api/admin/attendance?from=2000-01-01&to=2999-12-31')).data;
  assert.equal(r.totals.attended, 1); assert.equal(r.totals.no_show, 1); assert.equal(r.totals.excused, 1);
  assert.equal(r.totals.cancels, 2); assert.equal(r.totals.late, 1);
  assert.equal(r.totals.showRate, 50);
  assert.equal(r.people[0].name, 'eve Tester', 'most no-shows first');
  const csv = await fetch(`${base}/api/admin/attendance?format=csv&from=2000-01-01&to=2999-12-31`, { headers: { cookie: C.ada.cookie } });
  assert.match(await csv.text(), /Show rate/);
  assert.equal((await C.eve.get('/api/admin/attendance')).status, 403);
});
