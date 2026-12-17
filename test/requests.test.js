'use strict';
// Request Forms: who can build forms (people who can start project boards), the ready link, routing to the
// submitter's manager / a person / a role / the form's managers, approvals, conditions, board tasks without board
// access, the customer-information guard, the audit log and the access review source.
const test = require('node:test');
const assert = require('node:assert/strict');
if (!process.env.TEST_DATABASE_URL) { test('request forms tests', { skip: 'TEST_DATABASE_URL not set' }, () => {}); return; }
process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
const { pool, one, many, q } = require('../src/db');
const { migrate } = require('../db/migrate');
const { createApp } = require('../src/server');
const { makeClient, addPerson } = require('./_client');
const RQ = require('../src/modules/requests');

let base, server;
const Client = makeClient(() => base, { one, q });
const C = {}; const ids = {};

test.before(async () => {
  await migrate();
  await q('TRUNCATE rf_forms, pb_boards, pb_creators, inbox, sessions, audit_log, employees RESTART IDENTITY CASCADE');
  const db = { one };
  ids.ada = await addPerson(db, 'R-0', 'ada.admin', { roles: ['admin'] });
  ids.sue = await addPerson(db, 'R-1', 'sue.super', {});
  ids.emp = await addPerson(db, 'R-2', 'emp.loyee', {});
  ids.boss = await addPerson(db, 'R-3', 'boss.manager', {});
  ids.mia = await addPerson(db, 'R-4', 'mia.marketing', { roles: ['mkt'] });
  ids.out = await addPerson(db, 'R-5', 'out.sider', {});
  ids.nomgr = await addPerson(db, 'R-6', 'no.manager', {});
  await q('UPDATE employees SET manager_id=$2 WHERE id=$1', [ids.emp, ids.boss]);
  server = createApp().listen(0); await new Promise(r => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
  for (const u of ['ada.admin', 'sue.super', 'emp.loyee', 'boss.manager', 'mia.marketing', 'out.sider', 'no.manager']) C[u.split('.')[0]] = await new Client().login(u);
  C.no = C.no || await new Client().login('no.manager');
});
test.after(async () => { server.close(); await pool.end(); });

let form, code, board, group;
test('people who can start project boards can build forms; others cannot', async () => {
  assert.equal((await C.sue.post('/api/requests/forms', { title: 'Marketing request' })).status, 403);
  assert.ok(!(await C.sue.get('/api/mods')).data.perms.includes('requests.build'));
  // An Administrator gives Sue the Project Boards role to start boards (supervisor with team access).
  assert.equal((await C.ada.post('/api/projects/admin/creators', { employee_id: ids.sue })).status, 200);
  assert.ok((await C.sue.get('/api/mods')).data.perms.includes('requests.build'));
  assert.ok((await C.emp.get('/api/mods')).data.perms.includes('requests.use'), 'everyone can send requests');
  const r = await C.sue.post('/api/requests/forms', { title: 'Marketing request', template: 'marketing' });
  assert.equal(r.status, 200, JSON.stringify(r.data)); form = r.data.id;
  const f = (await C.sue.get(`/api/requests/forms/${form}`)).data;
  assert.equal(f.manager, true); code = f.form.code;
  assert.match(code, /^[a-z0-9]{8}$/);
  assert.deepEqual(f.form.steps.map(s => s.type), ['approval', 'task']);
  assert.equal(f.form.status, 'draft');
  // Sue's board, for the Marketing task.
  board = (await C.sue.post('/api/projects', { name: 'Marketing work' })).data.id;
  group = (await one('SELECT id FROM pb_groups WHERE board_id=$1', [board])).id;
});

test('the builder refuses identifier questions and boards the builder does not edit', async () => {
  const f = (await C.sue.get(`/api/requests/forms/${form}`)).data.form;
  const bad = await C.sue.put(`/api/requests/forms/${form}`, { fields: [...f.fields, { type: 'short', label: 'Customer account number' }] });
  assert.equal(bad.status, 400); assert.match(bad.data.error, /can't ask for/);
  const other = (await C.ada.post('/api/projects', { name: 'Admin only board' })).data.id;
  const steps = f.steps.map(s => (s.type === 'task' ? { ...s, board_id: other } : s));
  assert.equal((await C.sue.put(`/api/requests/forms/${form}`, { steps })).status, 403);
  const ok = await C.sue.put(`/api/requests/forms/${form}`, { steps: f.steps.map(s => (s.type === 'task' ? { ...s, board_id: board, group_id: group } : s)), description: 'Flyers and more' });
  assert.equal(ok.status, 200, JSON.stringify(ok.data));
});

test('a draft form only opens for its managers; live forms take requests from anyone', async () => {
  assert.equal((await C.emp.get(`/api/requests/f/${code}`)).status, 404);
  assert.equal((await C.sue.get(`/api/requests/f/${code}`)).data.preview, true);
  assert.equal((await C.sue.post(`/api/requests/forms/${form}/status`, { status: 'live' })).status, 200);
  assert.equal((await C.emp.get(`/api/requests/f/${code}`)).status, 200);
  // The short link redirects into the app.
  const r = await fetch(`${base}/r/${code}`, { redirect: 'manual' });
  assert.equal(r.status, 302); assert.equal(r.headers.get('location'), `/#/r/${code}`);
  const home = (await C.emp.get('/api/requests/home')).data;
  assert.ok(home.forms.some(x => x.code === code));
});

let rid;
test('a request goes to the manager, then becomes a board task for Marketing without board access', async () => {
  const f = (await C.emp.get(`/api/requests/f/${code}`)).data.form;
  const [kind, details, needed] = f.fields.map(x => x.key);
  assert.equal((await C.emp.post(`/api/requests/f/${code}`, { answers: { [kind]: 'Flyer or handout' } })).status, 400, 'required answers');
  assert.equal((await C.emp.post(`/api/requests/f/${code}`, { answers: { [kind]: 'Flyer or handout', [details]: 'SSN 123-45-6789', [needed]: '2027-02-01' } })).status, 400, 'PII refused');
  const r = await C.emp.post(`/api/requests/f/${code}`, { answers: { [kind]: 'Flyer or handout', [details]: 'Fun run flyer', [needed]: '2027-02-01' } });
  assert.equal(r.status, 200, JSON.stringify(r.data)); rid = r.data.id;
  // Waiting on the manager.
  const bossHome = (await C.boss.get('/api/requests/home')).data;
  assert.equal(bossHome.todo.length, 1); assert.equal(bossHome.todo[0].type, 'approval');
  assert.ok(await one(`SELECT 1 FROM inbox WHERE employee_id=$1 AND title LIKE 'Approval needed%'`, [ids.boss]));
  assert.equal((await C.out.get(`/api/requests/${rid}`)).status, 404, 'outsiders cannot see it');
  assert.equal((await C.mia.get(`/api/requests/${rid}`)).status, 404, 'not yet routed to Marketing');
  const d = (await C.boss.get(`/api/requests/${rid}`)).data;
  const step = d.steps.find(s => s.mine);
  assert.equal((await C.mia.post(`/api/requests/${rid}/steps/${step.id}/decide`, { decision: 'approve' })).status, 404);
  assert.equal((await C.boss.post(`/api/requests/${rid}/steps/${step.id}/decide`, { decision: 'approve' })).status, 200);
  // Now a task for Marketing, on Sue's board, which Mia is not on.
  const md = (await C.mia.get(`/api/requests/${rid}`)).data;
  const task = md.steps.find(s => s.type === 'task');
  assert.equal(task.status, 'waiting'); assert.equal(task.mine, true);
  assert.equal(task.board.open, false, 'Mia is not on the board');
  const item = await one('SELECT * FROM pb_items WHERE id=$1', [task.board.task]);
  assert.equal(item.board_id, board); assert.equal(item.owner_id, ids.mia);
  assert.match(item.notes, /Fun run flyer/);
  assert.ok(!(await one('SELECT 1 FROM pb_members WHERE board_id=$1 AND employee_id=$2', [board, ids.mia])), 'a request never adds anyone to a board');
  // Mia marks it done from the request; the board task is done too and the request is complete.
  assert.equal((await C.mia.post(`/api/requests/${rid}/steps/${task.id}/done`, { note: 'Printed' })).status, 200);
  assert.equal((await one('SELECT status FROM pb_items WHERE id=$1', [item.id])).status, 'done');
  const fin = (await C.emp.get(`/api/requests/${rid}`)).data;
  assert.equal(fin.request.status, 'done');
  assert.ok(await one(`SELECT 1 FROM inbox WHERE employee_id=$1 AND title LIKE 'Your request is complete%'`, [ids.emp]));
  const acts = (await many(`SELECT action FROM audit_log WHERE target=$1 ORDER BY id`, [`rf_request:${rid}`])).map(a => a.action);
  assert.deepEqual(acts, ['request.submit', 'request.approve', 'request.task.done', 'request.complete']);
});

test('no manager on file goes to the form managers; a turn-down needs a reason and ends it', async () => {
  const f = (await C.no.get(`/api/requests/f/${code}`)).data.form;
  const [kind, details, needed] = f.fields.map(x => x.key);
  const r = await C.no.post(`/api/requests/f/${code}`, { answers: { [kind]: 'Swag', [details]: 'Koozies', [needed]: '2027-03-01' } });
  const d = (await C.sue.get(`/api/requests/${r.data.id}`)).data;
  const step = d.steps[0];
  assert.match(step.routed_note, /No manager on file/);
  assert.equal(step.mine, true);
  assert.equal((await C.sue.post(`/api/requests/${r.data.id}/steps/${step.id}/decide`, { decision: 'reject' })).status, 400, 'reason required');
  assert.equal((await C.sue.post(`/api/requests/${r.data.id}/steps/${step.id}/decide`, { decision: 'reject', note: 'Out of budget' })).status, 200);
  assert.equal((await C.no.get(`/api/requests/${r.data.id}`)).data.request.status, 'rejected');
});

test('board task marked Done on the board finishes the step; conditions skip steps; submitter can cancel', async () => {
  const f = (await C.sue.get(`/api/requests/forms/${form}`)).data.form;
  const kind = f.fields[0].key;
  // Only route to Marketing when the request is Signage; otherwise a heads-up to Sue.
  const steps = [
    { type: 'task', label: 'Marketing makes it', to: { kind: 'role', role: 'mkt' }, board_id: board, group_id: group, due_days: 5, when: { field: kind, op: 'is', value: 'Signage or banner' } },
    { type: 'notify', label: 'Heads-up', to: { kind: 'person', id: ids.sue } }
  ];
  assert.equal((await C.sue.put(`/api/requests/forms/${form}`, { steps })).status, 200);
  const [, details, needed] = f.fields.map(x => x.key);
  const a = await C.emp.post(`/api/requests/f/${code}`, { answers: { [kind]: 'Swag', [details]: 'Pens', [needed]: '2027-03-01' } });
  let d = (await C.emp.get(`/api/requests/${a.data.id}`)).data;
  assert.deepEqual(d.steps.map(s => s.status), ['skipped', 'sent']); assert.equal(d.request.status, 'done');
  const b = await C.emp.post(`/api/requests/f/${code}`, { answers: { [kind]: 'Signage or banner', [details]: 'Lobby sign', [needed]: '2027-03-01' } });
  d = (await C.mia.get(`/api/requests/${b.data.id}`)).data;
  const task = d.steps[0];
  assert.ok(task.due_on);
  await C.sue.put(`/api/projects/items/${task.board.task}`, { status: 'done' });
  await RQ.tick();
  d = (await C.emp.get(`/api/requests/${b.data.id}`)).data;
  assert.equal(d.steps[0].status, 'done'); assert.equal(d.request.status, 'done');
  // Cancel.
  const c = await C.emp.post(`/api/requests/f/${code}`, { answers: { [kind]: 'Signage or banner', [details]: 'Door sign', [needed]: '2027-03-01' } });
  assert.equal((await C.mia.post(`/api/requests/${c.data.id}/cancel`)).status, 403);
  assert.equal((await C.emp.post(`/api/requests/${c.data.id}/cancel`)).status, 200);
  assert.equal((await C.emp.get(`/api/requests/${c.data.id}`)).data.request.status, 'cancelled');
});

test('nobody approves their own request', async () => {
  const r = await C.sue.post('/api/requests/forms', { title: 'Purchase', template: 'purchase' });
  const fid = r.data.id;
  const f = (await C.sue.get(`/api/requests/forms/${fid}`)).data.form;
  await C.sue.post(`/api/requests/forms/${fid}/status`, { status: 'live' });
  // Sue has no manager, and she is the only form manager: the approval goes to the Administrators instead of to her.
  const [item, cost, , why] = f.fields.map(x => x.key);
  const s = await C.sue.post(`/api/requests/f/${f.code}`, { answers: { [item]: 'Tablecloths', [cost]: 900, [why]: 'Events' } });
  assert.equal(s.status, 200, JSON.stringify(s.data));
  const d = (await C.sue.get(`/api/requests/${s.data.id}`)).data;
  assert.equal(d.steps[0].mine, false);
  assert.match(d.steps[0].routed_note, /Administrators/);
  // Matches: over 500 runs the second approval.
  assert.equal(RQ.matches({ field: 'a', op: 'over', value: '500' }, { a: 900 }), true);
  assert.equal(RQ.matches({ field: 'a', op: 'over', value: '500' }, { a: 100 }), false);
  assert.equal(RQ.matches({ field: 'a', op: 'is', value: 'x' }, { a: ['X', 'y'] }), true);
});

test('form managers see every request, export CSV, and show up in the access review', async () => {
  assert.equal((await C.out.get(`/api/requests/forms/${form}`)).status, 404);
  assert.equal((await C.ada.get(`/api/requests/forms/${form}/requests`)).status, 403, 'Administrators add themselves first');
  assert.equal((await C.ada.post(`/api/requests/forms/${form}/managers`, { employee_id: ids.ada })).status, 200);
  const list = (await C.ada.get(`/api/requests/forms/${form}/requests`)).data.requests;
  assert.ok(list.length >= 4);
  assert.ok(await one(`SELECT 1 FROM audit_log WHERE action='request.manager.add' AND detail->>'as_admin'='true'`));
  const csv = await C.sue.get(`/api/requests/forms/${form}/export.csv`);
  assert.match(csv.data, /Fun run flyer/);
  const src = RQ.accessSources[0];
  const grants = await src.list();
  assert.ok(grants.some(g => g.employee_id === ids.ada && g.ref === `form:${form}`));
  assert.match(await src.revoke(ids.ada, `form:${form}`, ids.ada), /No longer manages/);
  await assert.rejects(() => src.revoke(ids.sue, `form:${form}`, ids.ada), /no manager left/);
});
