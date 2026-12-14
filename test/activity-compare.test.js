'use strict';
// My Activity year toggle and comparisons (Eddie, Dec 13 2026): fair same-date comparisons, positive phrasing.
const test = require('node:test');
const assert = require('node:assert/strict');
const C = require('../public/activity-compare');

const byDay = { '2025-03-10': 120, '2025-05-02': 600, '2025-12-20': 240, '2026-02-01': 60, '2026-05-15': 300, '2026-11-20': 180, '2026-12-05': 90 };
const card = (s, k) => s.cards.find(c => c.key === k);

test('years with hours plus the current year, newest first', () => {
  assert.deepEqual(C.years(byDay, '2026-12-13'), [2026, 2025]);
  assert.deepEqual(C.years({}, '2026-12-13'), [2026]);
});

test('a year totals its months; the year before rides along for the ghost bars', () => {
  const s = C.summary(byDay, '2026-12-13', 2026);
  assert.equal(s.total, 630);
  assert.equal(s.months[4], 300);
  assert.equal(s.prevMonths[4], 600);
  assert.equal(C.summary(byDay, '2026-12-13', 2025).prevMonths, null, 'no 2024 hours, no ghost bars');
});

test('this year is compared to the same date last year, not all of last year', () => {
  // By Dec 13, 2025: 120 + 600 = 720 min (the Dec 20 entry is later). 2026 so far: 630 min. 1.5 hours to go.
  const y = card(C.summary(byDay, '2026-12-13', 2026), 'year');
  assert.equal(y.tone, 'chase');
  assert.equal(y.big, '1.5 to go');
  assert.match(y.sub, /to match last year's pace \(12 by Dec 13, 2025\)/);
  const ahead = card(C.summary({ ...byDay, '2026-12-10': 300 }, '2026-12-13', 2026), 'year');
  assert.equal(ahead.big, '+3.5');
  assert.equal(ahead.tone, 'up');
});

test('this month so far against all of last month, never shaming', () => {
  const m = card(C.summary(byDay, '2026-12-13', 2026), 'month');
  assert.equal(m.big, '1.5 so far');
  assert.match(m.sub, /1.5 more to match November \(3 hours\)/);
  const up = card(C.summary({ ...byDay, '2026-12-12': 120 }, '2026-12-13', 2026), 'month');
  assert.equal(up.big, '+0.5');
  assert.match(up.sub, /more than all of November already/);
  const jan = card(C.summary({ '2025-12-20': 60, '2026-01-03': 60 }, '2026-01-05', 2026), 'month');
  assert.equal(jan.big, 'Even with December', 'January compares with December of the year before');
  for (const s of [C.summary(byDay, '2026-12-13', 2026), C.summary({}, '2026-12-13', 2026)]) {
    for (const c of s.cards) assert.doesNotMatch(c.big + ' ' + c.sub, /down|behind|less|-\d|%/i);
  }
});

test('a past year: full year vs the year before, and how now compares by the same date', () => {
  const s = C.summary(byDay, '2026-12-13', 2025);
  assert.equal(s.current, false);
  assert.equal(card(s, 'year'), undefined, 'no 2024 hours: nothing to compare, the hero shows the total');
  const s27 = C.summary({ ...byDay, '2026-12-20': 600 }, '2027-02-01', 2026);
  assert.equal(card(s27, 'year').big, '+4.5', '2026 (26.5) vs all of 2025 (22)');
  assert.equal(card(s, 'now').tone, 'chase');
  assert.equal(card(s, 'best').big, 'May');
  assert.match(card(s, 'best').sub, /3 of 12 months/);
});

test('no hours at all: friendly starts, no best month', () => {
  const s = C.summary({}, '2026-12-13', 2026);
  assert.equal(card(s, 'year').big, 'Fresh start');
  assert.equal(card(s, 'month').big, 'Ready when you are');
  assert.equal(card(s, 'best'), undefined);
});

// ---------- API: /api/activity sends every approved day (not just the last 200 rows) and points per year ----------
if (!process.env.TEST_DATABASE_URL) { test('activity API tests', { skip: 'TEST_DATABASE_URL not set' }, () => {}); return; }
process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
const { pool, one, q } = require('../src/db');
const { migrate } = require('../db/migrate');
const { createApp } = require('../src/server');
const { makeClient, addPerson } = require('./_client');
let base, server, me, eve;
const Client = makeClient(() => base, { one, q });

test.before(async () => {
  await migrate();
  await q('TRUNCATE sessions, audit_log, employees, opportunities, nonprofits RESTART IDENTITY CASCADE');
  me = await addPerson({ one }, 'AC-1', 'eve.emp', {});
  const other = await addPerson({ one }, 'AC-2', 'otto.emp', {});
  const add = (emp, date, minutes, status = 'approved') => q(`INSERT INTO hours (employee_id, source, date, minutes, otype, org_name, status, created_by)
      VALUES ($1,'self',$2,$3,'community','Food Bank',$4,$1)`, [emp, date, minutes, status]);
  await add(me, '2025-05-02', 120); await add(me, '2025-05-02', 60); await add(me, '2026-03-01', 90);
  await add(me, '2026-04-01', 600, 'pending'); await add(me, '2026-04-02', 600, 'rejected'); await add(other, '2026-03-01', 999);
  await q(`INSERT INTO board_hours (employee_id, source, date, minutes, org_name, status, created_by) VALUES ($1,'self','2026-03-02',120,'YMCA board','approved',$1)`, [me]);
  server = createApp().listen(0); await new Promise(r => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
  eve = await new Client().login('eve.emp');
});
test.after(async () => { server.close(); await pool.end(); });

test('activity sends approved volunteer hours by day, only mine, board service kept out', async () => {
  const r = await eve.get('/api/activity');
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.deepEqual(r.data.byDay, { '2025-05-02': 180, '2026-03-01': 90 });
  assert.equal(r.data.pointsByYear['2025'], 1.5, 'self-logged earns 0.5 an hour');
  assert.equal(r.data.pointsByYear['2026'], 1.75, 'includes board points, like My Points');
  assert.match(r.data.today, /^\d{4}-\d{2}-\d{2}$/);
});
