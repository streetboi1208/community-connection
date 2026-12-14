'use strict';
// Recurring opportunities: patterns, posting the next N dates, skipping, rolling in, ending the series.
const test = require('node:test');
const assert = require('node:assert/strict');
if (process.env.TEST_DATABASE_URL) process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
const R = require('../src/modules/repeats');

test('patterns match the preview options', () => {
  assert.deepEqual(R.upcoming({ rule: 'weekly', first_date: '2026-12-17', show_count: 3 }, '2026-12-01'), ['2026-12-17', '2026-12-24', '2026-12-31']);
  assert.deepEqual(R.upcoming({ rule: 'biweekly', first_date: '2026-12-17', show_count: 2 }, '2026-12-01'), ['2026-12-17', '2026-12-31']);
  // Every 3rd Tuesday (West Texas Food Bank mobile pantry)
  assert.deepEqual(R.upcoming({ rule: 'monthly', first_date: '2026-12-15', show_count: 3 }, '2026-12-01'), ['2026-12-15', '2027-01-19', '2027-02-16']);
  assert.deepEqual(R.upcoming({ rule: 'monthlast', first_date: '2026-12-29', show_count: 2 }, '2026-12-01'), ['2026-12-29', '2027-01-26']);
  assert.deepEqual(R.upcoming({ rule: 'monthday', first_date: '2027-01-31', show_count: 3 }, '2027-01-01'), ['2027-01-31', '2027-03-31', '2027-05-31']);
  assert.deepEqual(R.upcoming({ rule: 'weekdays', first_date: '2026-12-18', show_count: 3 }, '2026-12-01'), ['2026-12-18', '2026-12-21', '2026-12-22']);
  assert.deepEqual(R.upcoming({ rule: 'custom', first_date: '2026-12-14', days: [1, 3], every: 2, show_count: 4 }, '2026-12-01'), ['2026-12-14', '2026-12-16', '2026-12-28', '2026-12-30']);
  assert.deepEqual(R.upcoming({ rule: 'quarterly', first_date: '2026-12-15', show_count: 2 }, '2026-12-01'), ['2026-12-15', '2027-03-16']);
  assert.deepEqual(R.upcoming({ rule: 'weekly', first_date: '2026-01-01', show_count: 2 }, '2026-12-18'), ['2026-12-24', '2026-12-31'], 'only dates still ahead');
});

if (!process.env.TEST_DATABASE_URL) { test('repeat API tests', { skip: 'TEST_DATABASE_URL not set' }, () => {}); return; }
process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
const { pool, one, many, q, tx } = require('../src/db');
const { migrate } = require('../db/migrate');
const { createApp } = require('../src/server');
const { today } = require('../src/util');
const { makeClient, addPerson } = require('./_client');

let base, server, pb, oppId;
const Client = makeClient(() => base, { one, q });
const C = {};
const addD = (iso, n) => { const d = new Date(iso + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const dates = async id => (await many(`SELECT to_char(date,'YYYY-MM-DD') AS d FROM shifts WHERE opp_id=$1 ORDER BY date, start_time`, [id])).map(x => x.d);

test.before(async () => {
  await migrate();
  await q('TRUNCATE sessions, audit_log, employees, opportunities, nonprofits RESTART IDENTITY CASCADE');
  pb = (await one(`SELECT id FROM markets WHERE name='Permian Basin'`)).id;
  await addPerson({ one }, 'R-1', 'ada.admin', { roles: ['admin'] });
  await addPerson({ one }, 'R-2', 'eve.emp', {});
  server = createApp().listen(0); await new Promise(r => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
  for (const u of ['ada.admin', 'eve.emp']) C[u.split('.')[0]] = await new Client().login(u);
});
test.after(async () => { server.close(); await pool.end(); });

const first = addD(today(), 1);
const body = (extra = {}) => ({ otype: 'community', market_id: pb, title: 'Meal delivery', nonprofit: 'Meals on Wheels', location: 'Kitchen', address: '1 Main, Midland',
  shifts: [{ date: first, start: '10:30', end: '12:00', capacity: 6 }], ...extra });

test('a weekly series posts the next dates as shifts', async () => {
  const r = await C.ada.post('/api/admin/opps', body({ repeat: { rule: 'weekly', first, count: 4, skips: [] } }));
  assert.equal(r.status, 200, JSON.stringify(r.data));
  oppId = r.data.id;
  assert.deepEqual(await dates(oppId), [first, addD(first, 7), addD(first, 14), addD(first, 21)]);
  const g = (await C.ada.get(`/api/admin/opps/${oppId}/repeat`)).data.repeat;
  assert.equal(g.rule, 'weekly'); assert.equal(g.count, 4); assert.equal(g.templates[0].start, '10:30');
  assert.equal((await C.eve.get(`/api/admin/opps/${oppId}/repeat`)).status, 403);
  const o = (await C.eve.get(`/api/opps/${oppId}`)).data;
  assert.equal(o.shifts.length, 4, 'employees pick any date');
});

test('skipping a date removes it; it is blocked when people signed up', async () => {
  const shifts = (await C.ada.get(`/api/admin/opps/${oppId}`)).data.shifts;
  const r = await C.ada.put(`/api/admin/opps/${oppId}`, body({ shifts, repeat: { rule: 'weekly', first, count: 4, skips: [addD(first, 14)] } }));
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.deepEqual(await dates(oppId), [first, addD(first, 7), addD(first, 21)]);
  const sid = (await one(`SELECT id FROM shifts WHERE opp_id=$1 AND date=$2`, [oppId, addD(first, 7)])).id;
  assert.equal((await C.eve.post(`/api/opps/${oppId}/signup`, { shiftIds: [sid] })).status, 200);
  const cur = (await C.ada.get(`/api/admin/opps/${oppId}`)).data.shifts;
  const blocked = await C.ada.put(`/api/admin/opps/${oppId}`, body({ shifts: cur, repeat: { rule: 'weekly', first, count: 4, skips: [addD(first, 7), addD(first, 14)] } }));
  assert.equal(blocked.status, 409);
});

test('new dates roll in as old ones pass, and ending the series keeps posted dates', async () => {
  // Pretend the first date passed: the series started a week earlier, and that date's shift is in the past.
  await q(`UPDATE opp_repeats SET first_date=first_date - 7 WHERE opp_id=$1`, [oppId]);
  await q(`UPDATE shifts SET date=date - 7 WHERE opp_id=$1 AND date=$2`, [oppId, first]);
  await q(`DELETE FROM shifts WHERE opp_id=$1 AND date=$2 AND NOT EXISTS (SELECT 1 FROM signups WHERE shift_id=shifts.id)`, [oppId, addD(first, 21)]);
  await R.tick();
  const d = await dates(oppId);
  assert.ok(d.includes(addD(first, 21)) && d.includes(first), 'the next dates roll in');
  assert.ok(!d.includes(addD(first, 14)), 'skipped date stays skipped');
  const shifts = (await C.ada.get(`/api/admin/opps/${oppId}`)).data.shifts;
  const n = shifts.length;
  assert.equal((await C.ada.put(`/api/admin/opps/${oppId}`, body({ shifts, repeat: { rule: 'none' } }))).status, 200);
  assert.equal((await C.ada.get(`/api/admin/opps/${oppId}/repeat`)).data.repeat, null);
  assert.equal((await dates(oppId)).length, n);
});

test('custom repeats need at least one day', async () => {
  const r = await C.ada.post('/api/admin/opps', body({ repeat: { rule: 'custom', first, count: 4, days: [] } }));
  assert.equal(r.status, 400);
  assert.equal((await one(`SELECT count(*)::int AS n FROM opportunities WHERE title='Meal delivery'`)).n, 1, 'nothing saved');
});
