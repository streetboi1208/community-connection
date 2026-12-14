'use strict';
// Culture Committee standing meeting: first Wednesday of every month, with one-date changes.
const test = require('node:test');
const assert = require('node:assert/strict');
const M = require('../src/meetings');

const S = { nth: 1, weekday: 3, start_time: '12:00:00', end_time: '13:00:00', location: '10th floor conference room', notes: '', starts_on: '2026-12-01' };

test('first Wednesday of each month, plus last and 5th weekday edge cases', () => {
  assert.deepEqual(M.seriesDates(S, '2026-12-01', 6), ['2026-12-02', '2027-01-06', '2027-02-03', '2027-03-03', '2027-04-07', '2027-05-05']);
  assert.equal(M.nthWeekday(2027, 0, -1, 3), '2027-01-27');
  assert.equal(M.nthWeekday(2027, 1, 5, 3), null, 'February 2027 has no 5th Wednesday');
  assert.equal(M.ruleLabel(S), 'First Wednesday of every month');
  assert.deepEqual(M.seriesDates(S, '2026-01-01', 2), ['2026-12-02', '2027-01-06'], 'never before the series starts');
});

test('one-date changes leave the rest of the series alone', () => {
  const changes = [
    { series_date: '2027-01-06', cancelled: true, reason: 'Holiday week' },
    { series_date: '2027-02-03', cancelled: false, new_date: '2027-02-10', start_time: '15:00', end_time: '16:00', location: 'Board room', notes: 'Budget vote' }
  ];
  const up = M.upcoming(S, changes, { from: '2026-12-03', months: 4 });
  assert.deepEqual(up.map(m => [m.date, m.status]), [['2027-01-06', 'cancelled'], ['2027-02-10', 'changed'], ['2027-03-03', 'scheduled'], ['2027-04-07', 'scheduled']]);
  assert.equal(up[0].change_note, 'Holiday week');
  assert.deepEqual([up[1].start, up[1].end, up[1].location, up[1].notes, up[1].series_date], ['15:00', '16:00', 'Board room', 'Budget vote', '2027-02-03']);
  assert.deepEqual([up[2].start, up[2].location], ['12:00', '10th floor conference room']);
  assert.equal(M.nextMeeting(S, changes, '2026-12-03').date, '2027-02-10', 'next meeting skips the cancelled date');
  // A meeting moved later from last month still shows.
  const moved = M.upcoming(S, [{ series_date: '2026-12-02', new_date: '2026-12-09' }], { from: '2026-12-05', months: 2 });
  assert.equal(moved[0].date, '2026-12-09');
});

// ---------- API (needs a database) ----------
if (!process.env.TEST_DATABASE_URL) {
  test('meeting API tests', { skip: 'TEST_DATABASE_URL not set' }, () => {});
  return;
}
process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
const { pool, one, q } = require('../src/db');
const { migrate } = require('../db/migrate');
const { hashPassword } = require('../src/auth');
const { createApp } = require('../src/server');
const { passTwoStep } = require('./_two-step');
const { today } = require('../src/util');

const PW = 'Test-Password-123';
let base, server, ccm, member, emp;
class Client {
  constructor() { this.cookie = ''; }
  async req(method, p, body) {
    const r = await fetch(base + p, { method, headers: { ...(this.cookie ? { cookie: this.cookie } : {}), 'x-requested-with': 'cc', ...(body ? { 'content-type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });
    const sc = r.headers.get('set-cookie'); if (sc) this.cookie = sc.split(';')[0];
    const txt = await r.text(); let data; try { data = JSON.parse(txt); } catch { data = txt; }
    return { status: r.status, data };
  }
  get(p) { return this.req('GET', p); }
  post(p, b) { return this.req('POST', p, b || {}); }
  put(p, b) { return this.req('PUT', p, b || {}); }
  del(p) { return this.req('DELETE', p); }
  async login(u) { const r = await this.req('POST', '/api/login', { username: u, password: PW }); assert.equal(r.status, 200); await passTwoStep(this, u, r.data, { one, q }); return this; }
}

test.before(async () => {
  await migrate();
  await q('TRUNCATE committee_meeting_series, sessions, audit_log, employees RESTART IDENTITY CASCADE');
  await migrate();  // seeds the standing meeting again
  const m = await one(`SELECT id FROM markets WHERE name='Permian Basin'`);
  const add = (no, u, roles, cc) => q(`INSERT INTO employees (emp_no, first_name, last_name, market_id, username, pass_hash, must_change, roles, info_confirmed_at, culture_committee) VALUES ($1,$2,'Tester',$3,$4,$5,false,$6,now(),$7)`, [no, u.split('.')[0], m.id, u, hashPassword(PW), roles, cc]);
  await add('M-1', 'cora.ccm', ['ccm'], false); await add('M-2', 'max.member', [], true); await add('M-3', 'eve.emp', [], false);
  server = createApp().listen(0); await new Promise(r => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
  ccm = await new Client().login('cora.ccm'); member = await new Client().login('max.member'); emp = await new Client().login('eve.emp');
});
test.after(async () => { server.close(); await pool.end(); });

test('committee members see the standing meeting; other employees do not', async () => {
  assert.equal((await emp.get('/api/committee/meetings')).status, 403);
  assert.equal((await emp.get('/api/home')).data.committeeMeeting, null);
  const r = (await member.get('/api/committee/meetings')).data;
  assert.equal(r.canManage, false);
  assert.equal(r.series.rule, 'First Wednesday of every month');
  assert.equal(r.series.location, '10th floor conference room');
  assert.equal(r.series.time_confirmed, true);
  assert.deepEqual([r.series.start, r.series.end], ['11:00', '12:00'], 'Eddie: 11 AM to noon');
  assert.equal(r.meetings.length, 6);
  assert.ok(r.meetings.every(m => new Date(m.date + 'T12:00:00Z').getUTCDay() === 3 && Number(m.date.slice(8)) <= 7));
  assert.equal((await member.get('/api/home')).data.committeeMeeting.date, r.meetings[0].date);
  assert.equal((await member.put('/api/committee/meetings/' + r.meetings[0].series_date, { cancelled: true })).status, 403);
});

test('change or cancel one date, then put it back; the rest stay the same', async () => {
  const ms = (await ccm.get('/api/committee/meetings')).data.meetings;
  const [a, b, c] = ms.map(m => m.series_date);
  assert.equal((await ccm.put('/api/committee/meetings/' + a, { cancelled: true, reason: 'Holiday week' })).status, 200);
  assert.equal((await ccm.put('/api/committee/meetings/' + b, { start: '15:30', end: '16:30', location: 'Board room', notes: 'Budget vote' })).status, 200);
  assert.equal((await ccm.put('/api/committee/meetings/2027-01-07', { cancelled: true })).status, 400, 'not a meeting date');
  assert.equal((await ccm.put('/api/committee/meetings/' + c, {})).status, 400, 'nothing changed');
  let up = (await member.get('/api/committee/meetings')).data.meetings;
  assert.deepEqual(up.slice(0, 3).map(m => m.status), ['cancelled', 'changed', 'scheduled']);
  assert.deepEqual([up[1].start, up[1].location, up[1].notes], ['15:30', 'Board room', 'Budget vote']);
  assert.deepEqual([up[2].start, up[2].location], ['11:00', '10th floor conference room']);
  assert.equal((await member.get('/api/home')).data.committeeMeeting.series_date, b, 'Home skips the cancelled date');
  // Editing the usual time doesn't overwrite the changed date.
  assert.equal((await ccm.put('/api/committee/series', { nth: 1, weekday: 3, start: '08:30', end: '09:30', location: '10th floor conference room', notes: '' })).status, 200);
  up = (await member.get('/api/committee/meetings')).data;
  assert.equal(up.series.time_confirmed, true);
  assert.equal(up.meetings[1].start, '15:30'); assert.equal(up.meetings[2].start, '08:30');
  assert.equal((await ccm.del('/api/committee/meetings/' + a)).data.restored, true);
  assert.equal((await member.get('/api/committee/meetings')).data.meetings[0].status, 'scheduled');
  assert.ok((await one(`SELECT count(*)::int n FROM audit_log WHERE action LIKE 'meeting.%'`)).n >= 4);
  assert.ok(ms[0].date >= today());
});
