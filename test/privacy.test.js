'use strict';
// Who can ask Ledger about whom (Eddie, Dec 13 2026). The rule is enforced by what is sent to the model:
// everyone gets only themselves and their own rank; managers their reports; officers their department tree;
// Culture Committee their department minus other committee members; administrators and executives the whole bank.
const test = require('node:test');
const assert = require('node:assert/strict');
if (!process.env.TEST_DATABASE_URL) { test('privacy scope tests', { skip: 'TEST_DATABASE_URL not set' }, () => {}); return; }
process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
const H = require('../src/assistant');
const { pool, one, q } = require('../src/db');
const { migrate } = require('../db/migrate');
const { createApp } = require('../src/server');
const { makeClient, addPerson } = require('./_client');
const Scope = require('../src/scope');

let base, server; const Client = makeClient(() => base, { one, q }); const id = {}; const D = {};
const calls = [];
let reply = () => ({ answer: 'ok', outcome: 'answered', sources: [] });
H._setClient(() => ({ messages: { create: async req => {
  calls.push(req);
  return { stop_reason: 'end_turn', content: [{ type: 'text', text: JSON.stringify(reply(req)) }], usage: { input_tokens: 100, output_tokens: 10 } };
} } }));
const csvFile = (name, text) => ({ name, data: Buffer.from(text).toString('base64') });
const year = new Date().getFullYear();

test.before(async () => {
  await migrate();
  await q('TRUNCATE assistant_log, hours, sessions, audit_log, employees, departments RESTART IDENTITY CASCADE');
  process.env.ANTHROPIC_API_KEY = 'sk-test-not-real';
  for (const n of ['Banking Division', 'Lending', 'Commercial Lending', 'Operations']) D[n] = (await one('INSERT INTO departments (name) VALUES ($1) RETURNING id', [n])).id;
  await q('UPDATE departments SET parent_id=$1 WHERE id=$2', [D['Banking Division'], D.Lending]);
  await q('UPDATE departments SET parent_id=$1 WHERE id=$2', [D.Lending, D['Commercial Lending']]);
  const P = async (key, no, user, dept, extra) => { id[key] = await addPerson({ one }, no, user, extra); await q('UPDATE employees SET department_id=$2 WHERE id=$1', [id[key], D[dept]]); };
  await P('ana', 'P-1', 'ana.admin', 'Operations', { roles: ['admin'] });
  await P('mia', 'P-2', 'mia.mgr', 'Operations');
  await P('rex', 'P-3', 'rex.ops', 'Operations');
  await P('tia', 'P-4', 'tia.ops', 'Operations');
  await P('eve', 'P-5', 'eve.ops', 'Operations');
  await P('olga', 'P-6', 'olga.officer', 'Lending', { officer: true });
  await P('lou', 'P-7', 'lou.lend', 'Lending');
  await P('cal', 'P-8', 'cal.commercial', 'Commercial Lending', { culture_committee: true });
  await P('cora', 'P-9', 'cora.committee', 'Lending', { culture_committee: true });
  await P('vic', 'P-10', 'vic.exec', 'Operations', { executive: true });
  await q('UPDATE employees SET manager_id=$1 WHERE id=$2', [id.mia, id.rex]);
  await q('UPDATE employees SET manager_id=$1 WHERE id=$2', [id.rex, id.tia]);
  // Hours this year: eve 5, rex 8, lou 2; last year: tia 30.
  for (const [k, h, d] of [['eve', 5, `${year}-02-01`], ['rex', 8, `${year}-02-02`], ['lou', 2, `${year}-02-03`], ['tia', 10, `${year - 1}-05-01`], ['tia', 10, `${year - 1}-05-02`], ['tia', 10, `${year - 1}-05-03`]])
    await q(`INSERT INTO hours (employee_id, date, minutes, otype, source, status, org_name) VALUES ($1,$2,$3,'community','admin','approved','Food Bank')`, [id[k], d, h * 60]);
  server = createApp().listen(0); await new Promise(r => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
});
test.after(async () => { server.close(); await pool.end(); });

async function sent(user) {
  calls.length = 0;
  const c = await new Client().login(user);
  const r = await c.post('/api/assistant/ask', { question: 'How am I doing?' });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  return calls[0].system[1].text;
}
const names = t => (t.split('\n').filter(l => / \| /.test(l) && !l.startsWith('name |')).map(l => l.split(' | ')[0])).sort();

test('an employee gets only their own details and rank, never anyone else\'s', async () => {
  const t = await sent('eve.ops');
  assert.match(t, /TEAM DATA: none/);
  assert.deepEqual(names(t), []);
  assert.match(t, new RegExp(`THEIR RANK in ${year}: number 2 of 3`), 'own rank, no names around it');
  assert.ok(!/rex|lou/.test(t), 'no other employee this year');
  assert.match(t, new RegExp(`TOP 10 VOLUNTEERS OF ${year - 1}.*tia Tester, 30 hrs`), 'last year\'s top volunteers are fine');
  assert.match(calls[0].system[0].text, /"private"/);
});

test('a manager sees the people who report to them (all the way down), and only them', async () => {
  assert.deepEqual(names(await sent('mia.mgr')), ['rex Tester', 'tia Tester']);
  assert.deepEqual(names(await sent('rex.ops')), ['tia Tester']);
});

test('a bank officer sees their department and the departments under it', async () => {
  assert.deepEqual(names(await sent('olga.officer')), ['cal Tester', 'cora Tester', 'lou Tester']);
});

test('a Culture Committee member sees their department but never other committee members', async () => {
  const t = await sent('cora.committee');
  assert.deepEqual(names(t), ['lou Tester', 'olga Tester']);
  assert.ok(!t.includes('cal Tester'));
});

test('administrators and executives see the whole bank', async () => {
  assert.equal(names(await sent('ana.admin')).length, 9);
  assert.equal(names(await sent('vic.exec')).length, 9);
});

test('a "private" answer is replaced with an approved light line', async () => {
  reply = () => ({ answer: 'Rex has 8 hours.', outcome: 'private', sources: [] });
  const c = await new Client().login('eve.ops');
  const r = (await c.post('/api/assistant/ask', { question: 'How many hours does Rex have?' })).data;
  assert.equal(r.outcome, 'private');
  assert.ok(require('../src/assistant-quips').PRIVATE.includes(r.answer));
  assert.ok(!r.answer.includes('8'));
  reply = () => ({ answer: 'ok', outcome: 'answered', sources: [] });
});

test('admins keep the org chart: no loops, scope preview, People "Reports to"', async () => {
  const a = await new Client().login('ana.admin');
  const e = await new Client().login('eve.ops');
  assert.equal((await e.get('/api/admin/org')).status, 403);
  const o = (await a.get('/api/admin/org')).data;
  assert.equal(o.depts.length, 4); assert.equal(o.canManage, true);
  assert.equal((await a.put('/api/admin/org/departments/' + D['Banking Division'], { parent_id: D['Commercial Lending'] })).status, 400, 'no loops');
  assert.equal((await a.put('/api/admin/org/departments/' + D.Operations, { parent_id: D['Banking Division'] })).status, 200);
  assert.deepEqual((await Scope.deptTree(D['Banking Division'])).sort(), Object.values(D).sort());
  await q('UPDATE departments SET parent_id=NULL WHERE id=$1', [D.Operations]);
  const sc = (await a.get('/api/admin/org/scope/' + id.mia)).data;
  assert.equal(sc.kind, 'team'); assert.equal(sc.count, 2);
  assert.equal((await a.req('PATCH', '/api/admin/people/' + id.mia, { manager_id: id.tia })).status, 400, 'tia already reports to mia');
  assert.equal((await a.req('PATCH', '/api/admin/people/' + id.mia, { manager_id: id.mia })).status, 400);
  assert.equal((await a.req('PATCH', '/api/admin/people/' + id.eve, { manager_id: id.mia })).status, 200);
  assert.equal((await a.get('/api/admin/people/' + id.eve)).data.person.manager_link, 'mia Tester');
  assert.deepEqual(names(await sent('mia.mgr')), ['eve Tester', 'rex Tester', 'tia Tester']);
});

test('roster import links managers by employee number or name, and fills parent departments', async () => {
  const a = await new Client().login('ana.admin');
  const csv = 'emp_no,first_name,last_name,market,department,manager,manager_emp_no,parent_department\n'
    + 'P-7,lou,Tester,Permian Basin,Lending,,P-6,Banking Division\n'
    + 'P-8,cal,Tester,Permian Basin,Commercial Lending,"Tester, lou",,Lending\n'
    + 'P-20,New,Hire,Permian Basin,Treasury,olga Tester,,Banking Division\n';
  const r = await a.post('/api/admin/import/roster', { commit: true, file: csvFile('r.csv', csv) });
  assert.equal(r.data.committed, true, JSON.stringify(r.data));
  const mgr = async no => (await one('SELECT manager_id FROM employees WHERE emp_no=$1', [no])).manager_id;
  assert.equal(await mgr('P-7'), id.olga, 'by employee number');
  assert.equal(await mgr('P-8'), id.lou, 'by "Last, First" name');
  assert.equal(await mgr('P-20'), id.olga, 'by name');
  const tre = await one(`SELECT parent_id FROM departments WHERE name='Treasury'`);
  assert.equal(tre.parent_id, D['Banking Division']);
});
