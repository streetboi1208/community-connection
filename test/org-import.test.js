'use strict';
// Supervisors and floors from HR (Dec 15 2026): matching by email, supervisors by name, loops, Midland HQ floors, undo.
const test = require('node:test');
const assert = require('node:assert/strict');

const F = require('../src/floors');
test('floors: HR spellings and labels', () => {
  assert.deepEqual(['10th', '2nd', 'Ground', '12', '', '11TH floor', 'Floor 3'].map(F.normFloor), ['10', '2', 'Ground', '12', null, '11', '3']);
  assert.deepEqual(['10', '2', 'Ground', '1', '11', '3'].map(F.floorLabel), ['10th floor', '2nd floor', 'Ground floor', '1st floor', '11th floor', '3rd floor']);
});

if (!process.env.TEST_DATABASE_URL) { test('org import tests', { skip: 'TEST_DATABASE_URL not set' }, () => {}); return; }
process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
const { pool, one, q } = require('../src/db');
const { migrate } = require('../db/migrate');
const { hashPassword } = require('../src/auth');
const { createApp } = require('../src/server');
const { passTwoStep } = require('./_two-step');
const pii = require('../src/pii');

const PW = 'Test-Password-123';
let base, server;
class Client {
  constructor() { this.cookie = ''; }
  async req(method, path, body) {
    const r = await fetch(base + path, { method, headers: { ...(this.cookie ? { cookie: this.cookie } : {}), 'x-requested-with': 'cc', ...(body ? { 'content-type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });
    const sc = r.headers.get('set-cookie'); if (sc) this.cookie = sc.split(';')[0];
    const t = await r.text(); let data; try { data = JSON.parse(t); } catch { data = t; }
    return { status: r.status, data };
  }
  post(p, b) { return this.req('POST', p, b || {}); }
  async login(u) { const r = await this.post('/api/login', { username: u, password: PW }); assert.equal(r.status, 200, JSON.stringify(r.data)); await passTwoStep(this, u, r.data, { one, q }); return this; }
}
const csv = text => ({ name: 'hr.csv', data: Buffer.from(text).toString('base64') });
const id = async last => (await one('SELECT id FROM employees WHERE last_name=$1', [last])).id;

test.before(async () => {
  await migrate();
  await q('TRUNCATE emp_aliases, import_batches, sessions, audit_log, employees, branches RESTART IDENTITY CASCADE');
  const pb = (await one(`SELECT id FROM markets WHERE name='Permian Basin'`)).id;
  const hq = (await one(`INSERT INTO branches (name, market_id) VALUES ('Midland HQ',$1) RETURNING id`, [pb])).id;
  const rem = (await one(`INSERT INTO branches (name, market_id) VALUES ('Remote',$1) RETURNING id`, [pb])).id;
  const add = (no, f, l, email, branch, extra = {}) => q(`INSERT INTO employees (emp_no, first_name, last_name, market_id, branch_id, work_email, work_email_hash, username, pass_hash, must_change, roles, floor)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,false,$10,$11)`, [no, f, l, pb, branch, pii.encrypt(email), pii.emailHash(email), extra.u || null, extra.u ? hashPassword(PW) : null, extra.roles || [], extra.floor || null]);
  await add('W-AADMIN', 'Ana', 'Admin', 'aadmin@cnbtx.com', hq, { u: 'ana.admin', roles: ['admin'] });
  await add('W-CCEOSON', 'Cal', 'Ceoson', 'cceoson@cnbtx.com', hq);
  await add('W-JOCHAIRLY', 'Jo', 'Chairly', 'jchairly@cnbtx.com', hq);
  await add('W-RRETAILER', 'Rae', 'Retailer', 'rretailer@cnbtx.com', hq);
  await add('W-KHOMEWORKER', 'Kit', 'Homeworker', 'khomeworker@cnbtx.com', rem, { floor: '10' });
  await add('W-SDIGITALE', 'Sam', 'Digitale', 'sdigitale@cnbtx.com', hq);
  server = createApp().listen(0); await new Promise(r => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
});
test.after(async () => { server.close(); await pool.end(); });

const FILE = `Employee_Name,Work_Location,HeadquarterFloor#,OfficerTitle,Position,Supervisor_Primary,Work_Email,Primary_Phone
"CEOSON, CAL",Headquarters,12th,CEO,Chief Executive Officer,"CHAIRLY, JO",CCEOSON@CNBTX.COM,14320000000
"CHAIRLY, JO",Headquarters,Ground,Chairman,Chairman,"CEOSON, CAL",JCHAIRLY@CNBTX.COM,14320000001
"RETAILER, RAE",Headquarters,10th,EVP,Retail,"CEOSON, CAL",RRETAILER@CNBTX.COM,14320000002
"HOMEWORKER, KIT",Remote - Work from home,10th,,CITO,"RETAILER, RAE",khomeworker@cnbtx.com,14320000003
"DIGITALE, SAM",Headquarters,2nd,,Digital,"NOBODY, PAT",sdigitale@cnbtx.com,14320000004
"CONTRACTOR, RON",Remote - Work from home,,,Contract,"RETAILER, RAE",,
`;

test('supervisors & floors: preview, loop pick, Midland HQ floors only, commit, undo', async () => {
  const a = await new Client().login('ana.admin');
  const pre = await a.post('/api/admin/import/org', { file: csv(FILE) });
  assert.equal(pre.status, 200, JSON.stringify(pre.data));
  const s = pre.data.summary;
  assert.equal(s.matched, 5); assert.equal(s.unmatched.length, 1); assert.match(s.unmatched[0].name, /CONTRACTOR/);
  assert.deepEqual(s.supervisorProblems.map(x => x.name), ['NOBODY, PAT']);
  assert.equal(s.loops.length, 1); assert.equal(pre.data.ok, false);
  assert.deepEqual(s.outsideHq.map(x => x.name), ['Kit Homeworker']);
  assert.ok(s.ignoredColumns.includes('Primary_Phone'));
  // Can't import until the loop is settled.
  assert.equal((await a.post('/api/admin/import/org', { file: csv(FILE), commit: true })).status, 400);
  const tops = { [s.loops[0].key]: await id('Chairly') };
  const done = await a.post('/api/admin/import/org', { file: csv(FILE), commit: true, tops });
  assert.equal(done.data.committed, true, JSON.stringify(done.data));
  const row = async l => one('SELECT manager_id, manager_name, floor FROM employees WHERE last_name=$1', [l]);
  assert.deepEqual(await row('Ceoson'), { manager_id: await id('Chairly'), manager_name: 'Jo Chairly', floor: '12' });
  assert.deepEqual(await row('Chairly'), { manager_id: null, manager_name: null, floor: 'Ground' });
  assert.deepEqual(await row('Homeworker'), { manager_id: await id('Retailer'), manager_name: 'Rae Retailer', floor: null }, 'remote: no floor');
  assert.equal((await row('Digitale')).manager_id, null, 'unknown supervisor is skipped');
  assert.equal((await row('Digitale')).floor, '2');
  // Re-running changes nothing.
  const again = await a.post('/api/admin/import/org', { file: csv(FILE), tops });
  assert.equal(again.data.summary.changes.filter(x => x.manager || x.floor).length, 0);
  // Profile and People show the floor.
  const p = await a.req('GET', '/api/admin/people/' + await id('Ceoson'));
  assert.equal(p.data.person.floor, '12');
  // Undo puts the old values back.
  const u = await a.post(`/api/admin/import/batches/${done.data.result.batch}/undo`);
  assert.equal(u.status, 200, JSON.stringify(u.data));
  assert.deepEqual(await row('Homeworker'), { manager_id: null, manager_name: null, floor: '10' });
  assert.equal((await row('Ceoson')).manager_id, null);
});

test('roster import reads a floor column; admins can edit a floor', async () => {
  const a = await new Client().login('ana.admin');
  const r = await a.post('/api/admin/import/roster', { file: csv('Employee_Name,Work_Email,Branch,Floor\n"RETAILER, RAE",rretailer@cnbtx.com,Midland HQ,11th\n"HOMEWORKER, KIT",khomeworker@cnbtx.com,Remote,10th\n'), commit: true });
  assert.equal(r.data.committed, true, JSON.stringify(r.data));
  assert.equal((await one(`SELECT floor FROM employees WHERE last_name='Retailer'`)).floor, '11');
  assert.equal((await one(`SELECT floor FROM employees WHERE last_name='Homeworker'`)).floor, null, 'Midland HQ only');
  const pid = await id('Retailer');
  assert.equal((await a.req('PATCH', '/api/admin/people/' + pid, { floor: 'ground' })).status, 200);
  assert.equal((await one('SELECT floor FROM employees WHERE id=$1', [pid])).floor, 'Ground');
});
