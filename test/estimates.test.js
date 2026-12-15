'use strict';
// Estimated hours (Dec 15 2026): an admin adjustment shown in the person's My Activity year view and the import
// tie-out only. It must never reach points, résumés, reports or the hours table.
const test = require('node:test');
const assert = require('node:assert/strict');

if (!process.env.TEST_DATABASE_URL) {
  test('estimate tests', { skip: 'TEST_DATABASE_URL not set' }, () => {});
  return;
}
process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;

const { pool, one, q } = require('../src/db');
const { migrate } = require('../db/migrate');
const { hashPassword } = require('../src/auth');
const { createApp } = require('../src/server');
const { passTwoStep } = require('./_two-step');
const Est = require('../src/estimates');
const Pts = require('../src/points');

const PW = 'Test-Password-123';
let base, server, adminId, empId;

class Client {
  constructor() { this.cookie = ''; }
  async req(method, path, body) {
    const r = await fetch(base + path, { method, headers: { ...(this.cookie ? { cookie: this.cookie } : {}), 'x-requested-with': 'cc', ...(body ? { 'content-type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });
    const sc = r.headers.get('set-cookie'); if (sc) this.cookie = sc.split(';')[0];
    let data; const t = await r.text(); try { data = JSON.parse(t); } catch { data = t; }
    return { status: r.status, data };
  }
  get(p) { return this.req('GET', p); }
  post(p, b) { return this.req('POST', p, b || {}); }
  async login(u) { const r = await this.post('/api/login', { username: u, password: PW }); assert.equal(r.status, 200, JSON.stringify(r.data)); await passTwoStep(this, u, r.data, { one, q }); return this; }
}

test.before(async () => {
  await migrate();
  await q('TRUNCATE hour_estimates, hours, board_hours, event_hours, sessions, audit_log, employees RESTART IDENTITY CASCADE');
  const pb = (await one(`SELECT id FROM markets WHERE name='Permian Basin'`)).id;
  adminId = (await one(`INSERT INTO employees (emp_no, first_name, last_name, market_id, username, pass_hash, must_change, roles) VALUES ('T-1','Ana','Admin',$1,'ana.admin',$2,false,'{admin}') RETURNING id`, [pb, hashPassword(PW)])).id;
  empId = (await one(`INSERT INTO employees (emp_no, first_name, last_name, market_id, username, pass_hash, must_change, roles) VALUES ('T-2','Eli','Emp',$1,'eli.emp',$2,false,'{}') RETURNING id`, [pb, hashPassword(PW)])).id;
  await q(`INSERT INTO hours (employee_id, source, date, minutes, otype, org_name, status) VALUES ($1,'admin','2024-08-24',960,'community','Midland County Fair','approved')`, [empId]);
  server = createApp().listen(0); await new Promise(r => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
});
test.after(async () => { server.close(); await pool.end(); });

test('spread splits an estimate evenly over its months and keeps the exact total', () => {
  assert.deepEqual(Est.monthsOf('2024-01-01', '2024-05-31'), ['2024-01', '2024-02', '2024-03', '2024-04', '2024-05']);
  assert.deepEqual(Est.monthsOf('2024-11-01', '2025-02-28'), ['2024-11', '2024-12', '2025-01', '2025-02']);
  const d = Est.spread([{ period_from: '2024-01-01', period_to: '2024-05-31', minutes: 4790 }]);
  assert.deepEqual(Object.keys(d), ['2024-01-15', '2024-02-15', '2024-03-15', '2024-04-15', '2024-05-15']);
  assert.equal(Object.values(d).reduce((a, b) => a + b, 0), 4790);
});

test('admin adds an estimate: audited, shown in My Activity, never in hours or points', async () => {
  const admin = await new Client().login('ana.admin');
  const bad = await admin.post('/api/admin/import/estimates', { emp_no: 'T-2', period_from: '2024-05-31', period_to: '2024-01-01', hours: 5, label: 'x', approved_by: 'Eddie', approved_on: '2026-12-15' });
  assert.equal(bad.status, 400);
  const r = await admin.post('/api/admin/import/estimates', { emp_no: 'T-2', period_from: '2024-01-01', period_to: '2024-05-31', hours: 79.83,
    label: '2024 estimate - CommunitySpark Jan-May records missing', approved_by: 'Eddie Montoya', approved_on: '2026-12-15', note: 'Estimate, not actual service.' });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  const a = await one(`SELECT actor_id, detail FROM audit_log WHERE action='hours.estimate_added'`);
  assert.equal(a.actor_id, adminId);
  assert.equal(a.detail.approved_by, 'Eddie Montoya');
  assert.match(a.detail.kind, /not actual service/);

  // Not a row in hours, so nothing that reads hours (points, résumé, reports, leaderboard, club) sees it.
  assert.equal((await one(`SELECT count(*)::int n FROM hours WHERE employee_id=$1`, [empId])).n, 1);
  const pts = Pts.totals(await Pts.ledger({ employeeIds: [empId] }))[empId];
  assert.equal(pts.volunteerHours, 16);

  // My Activity: recorded hours stay in byDay; the estimate comes separately, spread over Jan-May, with its label.
  const emp = await new Client().login('eli.emp');
  const act = (await emp.get('/api/activity')).data;
  assert.deepEqual(act.byDay, { '2024-08-24': 960 });
  assert.equal(Object.values(act.estDay).reduce((x, y) => x + y, 0), Math.round(79.83 * 60));
  assert.equal(act.estimates[0].label, '2024 estimate - CommunitySpark Jan-May records missing');
  assert.equal(act.hours.length, 1); // the hours list is recorded hours only

  // Admin list and the history tie-out show it on its own line.
  assert.equal((await admin.get('/api/admin/import/estimates')).data.estimates[0].hours, 79.83);
  const prev = await admin.post('/api/admin/import/history', { csv: 'date,event,hours,emp_no\n2024-09-01,Senior Life Midland | Meals on Wheels,2,T-2\n' });
  assert.equal(prev.status, 200, JSON.stringify(prev.data));
  assert.equal(prev.data.summary.inApp['2024'], 16);
  assert.equal(prev.data.summary.estimates['2024'], 79.83);

  // Remove: audited too.
  const id = r.data.id;
  assert.equal((await admin.req('DELETE', `/api/admin/import/estimates/${id}`)).status, 200);
  assert.equal((await one(`SELECT count(*)::int n FROM hour_estimates`)).n, 0);
  assert.ok(await one(`SELECT 1 FROM audit_log WHERE action='hours.estimate_removed'`));
  // Employees can't reach the admin endpoint.
  assert.equal((await emp.post('/api/admin/import/estimates', { emp_no: 'T-2' })).status, 403);
});
