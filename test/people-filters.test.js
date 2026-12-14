'use strict';
// People list: filters (market, branch, role, status, sign-in) and 50-a-page paging.
const test = require('node:test');
const assert = require('node:assert/strict');
if (!process.env.TEST_DATABASE_URL) { test('people filter tests', { skip: 'TEST_DATABASE_URL not set' }, () => {}); return; }
process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
const { pool, one, q } = require('../src/db');
const { migrate } = require('../db/migrate');
const { createApp } = require('../src/server');
const { makeClient, addPerson } = require('./_client');

let base, server;
const Client = makeClient(() => base, { one, q });
const ids = {};

test.before(async () => {
  await migrate();
  await q('TRUNCATE sessions, audit_log, employees RESTART IDENTITY CASCADE');
  const db = { one };
  ids.ada = await addPerson(db, 'P-0', 'ada.admin', { roles: ['admin'] });
  ids.mia = await addPerson(db, 'P-1', 'mia.mkta', { roles: ['mkta'], market: 'Lubbock' });
  ids.ivy = await addPerson(db, 'P-2', 'ivy.it', { roles: ['it'] });
  const pb = await one(`SELECT id FROM markets WHERE name='Permian Basin'`);
  const lbk = await one(`SELECT id FROM markets WHERE name='Lubbock'`);
  // 60 Permian Basin people without a sign-in, 5 Lubbock, 2 inactive.
  for (let i = 0; i < 60; i++) await q(`INSERT INTO employees (emp_no, first_name, last_name, market_id) VALUES ($1,'Pat',$2,$3)`, [`PB-${i}`, `Row${String(i).padStart(2, '0')}`, pb.id]);
  for (let i = 0; i < 5; i++) await q(`INSERT INTO employees (emp_no, first_name, last_name, market_id) VALUES ($1,'Lee',$2,$3)`, [`LB-${i}`, `Lub${i}`, lbk.id]);
  for (let i = 0; i < 2; i++) await q(`INSERT INTO employees (emp_no, first_name, last_name, market_id, active) VALUES ($1,'Gone',$2,$3,false)`, [`IN-${i}`, `Old${i}`, pb.id]);
  ids.pb = pb.id; ids.lbk = lbk.id;
  server = createApp().listen(0); await new Promise(r => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
});
test.after(async () => { server.close(); await pool.end(); });

test('pages 50 at a time and counts everyone who matches', async () => {
  const a = await new Client().login('ada.admin');
  const p1 = await a.get('/api/admin/people');
  assert.equal(p1.status, 200);
  assert.equal(p1.data.total, 68, '3 role holders + 65 active people; inactive hidden by default');
  assert.equal(p1.data.rows.length, 50);
  const p2 = await a.get('/api/admin/people?page=2');
  assert.equal(p2.data.rows.length, 18);
  assert.equal(new Set([...p1.data.rows, ...p2.data.rows].map(r => r.id)).size, 68, 'no repeats across pages');
});

test('filters by market, role, status and sign-in', async () => {
  const a = await new Client().login('ada.admin');
  assert.equal((await a.get(`/api/admin/people?market=${ids.lbk}`)).data.total, 6, '5 Lubbock + the market admin');
  assert.equal((await a.get('/api/admin/people?role=admin')).data.total, 1);
  assert.equal((await a.get('/api/admin/people?role=none')).data.total, 65);
  assert.equal((await a.get('/api/admin/people?status=inactive')).data.total, 2);
  assert.equal((await a.get('/api/admin/people?status=all')).data.total, 70);
  assert.equal((await a.get('/api/admin/people?signin=yes')).data.total, 3);
  assert.equal((await a.get('/api/admin/people?signin=no&q=lub')).data.total, 5);
  assert.equal((await a.get("/api/admin/people?role=x'; drop")).data.total, 68, 'a bad role value is ignored');
});

test('a market admin stays in their market whatever filter is sent', async () => {
  const m = await new Client().login('mia.mkta');
  const r = await m.get(`/api/admin/people?market=${ids.pb}`);
  assert.equal(r.status, 200);
  assert.equal(r.data.marketLocked, true);
  assert.ok(r.data.rows.every(x => x.market === 'Lubbock'));
});

test('help desk still gets the list, without hours', async () => {
  const it = await new Client().login('ivy.it');
  const r = await it.get('/api/admin/people?q=row0');
  assert.equal(r.status, 200);
  assert.ok(r.data.rows.length > 0);
  assert.ok(r.data.rows.every(x => x.ytd_min === null));
});

test('sorts by name, market and hours on the server (across pages), and ignores unknown sorts', async () => {
  const a = await new Client().login('ada.admin');
  const pat = await one(`SELECT id FROM employees WHERE emp_no='PB-7'`);
  await q(`INSERT INTO hours (employee_id, date, minutes, status, source) VALUES ($1, CURRENT_DATE, 600, 'approved', 'self')`, [pat.id]);
  const byHours = await a.get('/api/admin/people?sort=hours&dir=desc');
  assert.equal(byHours.data.sort, 'hours');
  assert.equal(byHours.data.rows[0].emp_no, 'PB-7', 'most hours first');
  const za = await a.get('/api/admin/people?sort=name&dir=desc&q=row');
  assert.equal(za.data.rows[0].last_name, 'Row59');
  const az = await a.get('/api/admin/people?sort=name&q=row');
  assert.equal(az.data.rows[0].last_name, 'Row00');
  const mk = await a.get('/api/admin/people?sort=market&dir=asc&status=active');
  assert.equal(mk.data.rows[0].market, 'Lubbock');
  const bad = await a.get("/api/admin/people?sort=e.id;drop&dir=sideways");
  assert.equal(bad.status, 200);
  assert.equal(bad.data.sort, 'name');
  assert.equal(bad.data.dir, 'asc');
  // New filters: hours this year and department.
  assert.equal((await a.get('/api/admin/people?hrs=yes')).data.total, 1);
  assert.equal((await a.get('/api/admin/people?hrs=no')).data.total, 67);
  const dep = await one(`SELECT id FROM departments ORDER BY id LIMIT 1`);
  if (dep) {
    await q(`UPDATE employees SET department_id=$1 WHERE emp_no IN ('LB-0','LB-1')`, [dep.id]);
    assert.equal((await a.get(`/api/admin/people?dept=${dep.id}`)).data.total, 2);
  }
});
