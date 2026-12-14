'use strict';
// Volunteer résumé PDF: one to two pages on CNB letterhead, only approved hours, only your own.
const test = require('node:test');
const assert = require('node:assert/strict');
if (!process.env.TEST_DATABASE_URL) { test('résumé PDF tests', { skip: 'TEST_DATABASE_URL not set' }, () => {}); return; }
process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
const { pool, one, q } = require('../src/db');
const { migrate } = require('../db/migrate');
const { createApp } = require('../src/server');
const { makeClient, addPerson } = require('./_client');
const R = require('../src/resume');

let base, server, me;
const Client = makeClient(() => base, { one, q });
test.before(async () => {
  await migrate();
  await q('TRUNCATE sessions, audit_log, employees RESTART IDENTITY CASCADE');
  me = await addPerson({ one }, 'V-1', 'val.vol', {});
  const other = await addPerson({ one }, 'V-2', 'oz.other', {});
  for (let i = 0; i < 70; i++) await q(`INSERT INTO hours (employee_id, source, date, minutes, status, org_name) VALUES ($1,'admin',$2::date - $3::int,120,'approved',$4)`, [me, '2026-12-01', i * 5, 'Food Bank ' + (i % 9)]);
  await q(`INSERT INTO hours (employee_id, source, date, minutes, status, org_name) VALUES ($1,'self','2026-11-01',600,'pending','Not yet')`, [me]);
  await q(`INSERT INTO hours (employee_id, source, date, minutes, status, org_name) VALUES ($1,'admin','2026-11-01',300,'approved','Someone else')`, [other]);
  server = createApp().listen(0); await new Promise(r => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
});
test.after(async () => { server.close(); await pool.end(); });

test('data: approved hours only, milestones, top organizations', async () => {
  const d = await R.resumeData(me);
  assert.equal(d.totals.hours, 140);
  assert.equal(d.totals.orgs, 9);
  assert.deepEqual(d.milestones, [10, 25, 50, 100]);
  assert.equal(d.next, 250);
  assert.ok(d.orgs.length <= 8);
});

test('PDF: signed-in person gets their own résumé, at most two pages', async () => {
  const c = await new Client().login('val.vol');
  const res = await fetch(base + '/api/resume.pdf', { headers: { cookie: c.cookie } });
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('content-type'), 'application/pdf');
  const buf = Buffer.from(await res.arrayBuffer());
  assert.equal(buf.slice(0, 4).toString(), '%PDF');
  const pages = (buf.toString('latin1').match(/\/Type \/Page\b/g) || []).length;
  assert.ok(pages >= 1 && pages <= 2, `pages: ${pages}`);
  assert.equal((await fetch(base + '/api/resume.pdf')).status, 401);
});
