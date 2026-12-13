'use strict';
// Culture Committee report card: 6 hours, 4 outside banking hours, monthly meeting; admins see all, members only themselves.
const test = require('node:test');
const assert = require('node:assert/strict');
if (process.env.TEST_DATABASE_URL) process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
const R = require('../src/modules/ccreport');

test('monthly status: on track, limited month, on pace, missed; excused counts as attended', () => {
  assert.deepEqual(R.status({ h: 6, o: 4, meeting: 'present' }, '2026-11', '2026-12-13', false), ['On track', 'ok']);
  assert.deepEqual(R.status({ h: 6, o: 4, meeting: 'excused' }, '2026-11', '2026-12-13', false), ['On track', 'ok']);
  assert.deepEqual(R.status({ h: 6, o: 4, meeting: 'unmarked' }, '2026-11', '2026-12-13', false), ['On track', 'ok'], 'not marked never counts against');
  assert.deepEqual(R.status({ h: 6, o: 3, meeting: 'present' }, '2026-11', '2026-12-13', false), ['Missed', 'bad']);
  assert.deepEqual(R.status({ h: 7, o: 4, meeting: 'absent' }, '2026-11', '2026-12-13', false), ['Missed', 'bad']);
  assert.deepEqual(R.status({ h: 4, o: 1, meeting: 'present' }, '2026-11', '2026-12-13', true), ['Meets (limited month)', 'ok']);
  assert.deepEqual(R.status({ h: 3, o: 0, meeting: 'none' }, '2026-12', '2026-12-13', false), ['On pace', 'ok'], '13 of 31 days: 2.5 h is the pace');
  assert.deepEqual(R.status({ h: 1.5, o: 0, meeting: 'none' }, '2026-12', '2026-12-13', false), ['Getting there', 'warn']);
  assert.deepEqual(R.status({ h: 0, o: 0, meeting: 'none' }, '2026-12', '2026-12-13', false), ['Behind', 'bad']);
});

if (!process.env.TEST_DATABASE_URL) {
  test('report card API tests', { skip: 'TEST_DATABASE_URL not set' }, () => {});
  return;
}
const { pool, one, q } = require('../src/db');
const { migrate } = require('../db/migrate');
const { createApp } = require('../src/server');
const { today } = require('../src/util');
const { makeClient, addPerson } = require('./_client');

let base, server;
const Client = makeClient(() => base, { one, q });
const C = {};
const ids = {};
test.before(async () => {
  await migrate();
  await q('TRUNCATE cc_meeting_attendance, sessions, audit_log, employees RESTART IDENTITY CASCADE');
  await q(`DELETE FROM settings WHERE key='cc_limited_months'`);
  const db = { one };
  ids.ada = await addPerson(db, 'R-1', 'ada.admin', { roles: ['admin'] });
  ids.cal = await addPerson(db, 'R-2', 'cal.cc', { culture_committee: true });
  ids.cat = await addPerson(db, 'R-3', 'cat.cc', { culture_committee: true, roles: ['ccm'] });
  ids.eve = await addPerson(db, 'R-4', 'eve.emp', {});
  server = createApp().listen(0); await new Promise(r => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
  for (const u of ['ada.admin', 'cal.cc', 'cat.cc', 'eve.emp']) C[u.split('.')[0]] = await new Client().login(u);
});
test.after(async () => { server.close(); await pool.end(); });

test('admins see every member; members see only themselves; others get nothing', async () => {
  const mo = today().slice(0, 7);
  // Cal: 2 hours on a Saturday (outside) and 2 on a weekday morning (work hours) this month.
  const sat = (() => { const d = new Date(mo + '-01T12:00:00Z'); while (d.getUTCDay() !== 6) d.setUTCDate(d.getUTCDate() + 1); return d.toISOString().slice(0, 10); })();
  const mon = (() => { const d = new Date(mo + '-01T12:00:00Z'); while (d.getUTCDay() !== 1) d.setUTCDate(d.getUTCDate() + 1); return d.toISOString().slice(0, 10); })();
  await q(`INSERT INTO hours (employee_id, source, date, minutes, status, start_time, end_time) VALUES ($1,'admin',$2,120,'approved','09:00','11:00'), ($1,'admin',$3,120,'approved','09:00','11:00')`, [ids.cal, sat, mon]);
  const a = await C.ada.get('/api/cc/report');
  assert.equal(a.status, 200); assert.equal(a.data.all, true);
  assert.deepEqual(a.data.cards.map(c => c.id).sort(), [ids.cal, ids.cat].sort(), 'every committee member, nobody else');
  const cal = a.data.cards.find(c => c.id === ids.cal).months.find(m => m.month === mo);
  assert.equal(cal.h, 4); assert.equal(cal.o, 2);
  const me = await C.cal.get('/api/cc/report');
  assert.equal(me.data.all, false);
  assert.deepEqual(me.data.cards.map(c => c.id), [ids.cal], 'only my own card');
  const cat = await C.cat.get('/api/cc/report');
  assert.deepEqual(cat.data.cards.map(c => c.id), [ids.cat], 'committee role still sees only their own');
  assert.equal((await C.eve.get('/api/cc/report')).status, 403);
  assert.equal((await C.cal.get('/api/cc/report/attendance?date=' + today())).status, 403);
  assert.equal((await C.cat.put('/api/cc/report/limited', { month: mo, on: true })).status, 403);
  assert.deepEqual((await C.cal.get('/api/mods')).data.perms.filter(p => p.startsWith('ccreport')), ['ccreport.self']);
});

test('limited month and meeting attendance (admin only, real meeting dates only)', async () => {
  const mo = today().slice(0, 7);
  assert.equal((await C.ada.put('/api/cc/report/limited', { month: mo, on: true })).status, 200);
  assert.ok((await C.ada.get('/api/cc/report')).data.limited.includes(mo));
  assert.equal((await C.ada.put('/api/cc/report/attendance', { date: '2026-12-02', employee_id: ids.eve, status: 'present' })).status, 400, 'not a member');
  const s = await one('SELECT * FROM committee_meeting_series ORDER BY id LIMIT 1');
  if (!s) return;
  const meets = (await C.ada.get('/api/cc/report')).data.meetings.filter(m => m.date <= today());
  if (!meets.length) return;
  const d = meets[meets.length - 1].date;
  assert.equal((await C.ada.put('/api/cc/report/attendance', { date: d, people: [{ employee_id: ids.cal, status: 'absent' }, { employee_id: ids.cat, status: 'excused' }] })).status, 200);
  const r = (await C.ada.get('/api/cc/report')).data.cards;
  const m = r.find(c => c.id === ids.cal).months.find(x => x.meeting_date === d);
  assert.equal(m.meeting, 'absent');
  assert.equal((await C.ada.put('/api/cc/report/attendance', { date: '2026-12-03', employee_id: ids.cal, status: 'present' })).status, 400, 'no meeting that day');
});
