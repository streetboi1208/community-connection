'use strict';
// Project Boards, more: Administrators reach every board, automations, repeating tasks, waiting-on, subtasks,
// the cross-board dashboard and handing over a departing person's work.
const test = require('node:test');
const assert = require('node:assert/strict');
if (!process.env.TEST_DATABASE_URL) { test('project boards more tests', { skip: 'TEST_DATABASE_URL not set' }, () => {}); return; }
process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
const { pool, one, many, q } = require('../src/db');
const { migrate } = require('../db/migrate');
const { createApp } = require('../src/server');
const { makeClient, addPerson } = require('./_client');
const M = require('../src/modules/projects_more');
const { today } = require('../src/util');

let base, server;
const Client = makeClient(() => base, { one, q });
const C = {}; const ids = {};
const addDays = (d, n) => { const x = new Date(d + 'T12:00:00Z'); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };

test.before(async () => {
  await migrate();
  await q('TRUNCATE pb_boards, pb_creators, inbox, sessions, audit_log, employees RESTART IDENTITY CASCADE');
  const db = { one };
  ids.ada = await addPerson(db, 'Q-0', 'ada.admin', { roles: ['admin'] });
  ids.pam = await addPerson(db, 'Q-1', 'pam.pm', {});
  ids.ed = await addPerson(db, 'Q-2', 'ed.editor', {});
  ids.vi = await addPerson(db, 'Q-3', 'vi.viewer', {});
  ids.lee = await addPerson(db, 'Q-4', 'lee.leaving', {});
  ids.out = await addPerson(db, 'Q-5', 'out.sider', {});
  server = createApp().listen(0); await new Promise(r => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
  for (const u of ['ada.admin', 'pam.pm', 'ed.editor', 'vi.viewer', 'lee.leaving', 'out.sider']) C[u.split('.')[0]] = await new Client().login(u);
  await C.ada.post('/api/projects/admin/creators', { employee_id: ids.pam });
});
test.after(async () => { server.close(); await pool.end(); });

let board, g1, g2;
test('Administrators open any board, tasks and files included; it is logged', async () => {
  board = (await C.pam.post('/api/projects', { name: 'Card launch' })).data.id;
  for (const [who, role] of [['ed', 'editor'], ['vi', 'viewer'], ['lee', 'editor']]) await C.pam.post(`/api/projects/${board}/members`, { employee_id: ids[who], role });
  g1 = (await C.pam.get(`/api/projects/${board}`)).data.groups[0].id;
  g2 = (await C.pam.post(`/api/projects/${board}/groups`, { name: 'Finished' })).data.id;
  const b = await C.ada.get(`/api/projects/${board}`);
  assert.equal(b.status, 200); assert.equal(b.data.adminView, true); assert.equal(b.data.role, 'owner');
  await C.ada.get(`/api/projects/${board}`);
  assert.equal((await many(`SELECT 1 FROM pb_activity WHERE board_id=$1 AND action='board.admin_view'`, [board])).length, 1, 'once an hour, not every refresh');
  const add = await C.ada.post(`/api/projects/${board}/items`, { title: 'Admin added this', group_id: g1 });
  assert.equal(add.status, 200);
  const a = await one(`SELECT detail FROM pb_activity WHERE item_id=$1 AND action='item.add'`, [add.data.item.id]);
  assert.equal(a.detail.as_admin, true, 'changes are marked as an Administrator');
  assert.equal((await C.out.get(`/api/projects/${board}`)).status, 404, 'everyone else still needs to be added');
  assert.equal((await C.ada.get('/api/projects/admin')).data.boards.length, 1);
});

test('automations: rule builder, status and group triggers, no loops, logged', async () => {
  assert.equal((await C.ed.post(`/api/projects/${board}/rules`, { trigger: 'status_to', t_value: 'done', action: 'notify', a_value: 'board_owners' })).status, 403, 'owners only');
  assert.equal((await C.pam.post(`/api/projects/${board}/rules`, { trigger: 'status_to', t_value: 'done', action: 'set_status', a_value: 'stuck' })).status, 400);
  assert.equal((await C.pam.post(`/api/projects/${board}/rules`, { trigger: 'status_to', t_value: 'done', action: 'notify', a_value: `emp:${ids.out}` })).status, 400, 'only people on the board');
  assert.equal((await C.pam.post(`/api/projects/${board}/rules`, { trigger: 'status_to', t_value: 'done', action: 'notify', a_value: 'board_owners' })).status, 200);
  assert.equal((await C.pam.post(`/api/projects/${board}/rules`, { trigger: 'status_to', t_value: 'done', action: 'notify', a_value: 'board_owners' })).status, 409, 'no duplicates');
  assert.equal((await C.pam.post(`/api/projects/${board}/rules`, { trigger: 'status_to', t_value: 'done', action: 'move_group', a_value: g2 })).status, 200);
  // A move by a rule doesn't set off "moved to" rules (no loops).
  assert.equal((await C.pam.post(`/api/projects/${board}/rules`, { trigger: 'moved_to', t_value: g2, action: 'set_priority', a_value: 'high' })).status, 200);
  const rules = (await C.vi.get(`/api/projects/${board}/rules`)).data;
  assert.equal(rules.rules.length, 3); assert.equal(rules.canEdit, false);
  assert.equal(rules.rules[1].sentence, 'When the status changes to Done, move it to Finished');

  const it = (await C.ed.post(`/api/projects/${board}/items`, { title: 'Order cards', group_id: g1 })).data.item;
  const up = await C.ed.put(`/api/projects/items/${it.id}`, { status: 'done' });
  assert.equal(up.data.auto, true);
  const now = await one('SELECT group_id, priority FROM pb_items WHERE id=$1', [it.id]);
  assert.equal(now.group_id, g2, 'moved by the rule'); assert.equal(now.priority, null, 'the rule move did not set off the group rule');
  assert.ok(await one(`SELECT 1 FROM inbox WHERE employee_id=$1 AND title='Order cards is now Done'`, [ids.pam]), 'board owner told');
  const runs = await many(`SELECT detail FROM pb_activity WHERE item_id=$1 AND action='automation.run'`, [it.id]);
  assert.equal(runs.length, 2);
  assert.ok(await one(`SELECT 1 FROM audit_log WHERE action='project.automation.run'`));
  // A person moving it does set off the group rule.
  const it2 = (await C.ed.post(`/api/projects/${board}/items`, { title: 'Print flyers', group_id: g1 })).data.item;
  await C.ed.put(`/api/projects/items/${it2.id}`, { group_id: g2 });
  assert.equal((await one('SELECT priority FROM pb_items WHERE id=$1', [it2.id])).priority, 'high');
  // Turned off, it doesn't run.
  const rid = rules.rules[2].id;
  await C.pam.put(`/api/projects/${board}/rules/${rid}`, { active: false });
  const it3 = (await C.ed.post(`/api/projects/${board}/items`, { title: 'Ads', group_id: g1 })).data.item;
  await C.ed.put(`/api/projects/items/${it3.id}`, { group_id: g2 });
  assert.equal((await one('SELECT priority FROM pb_items WHERE id=$1', [it3.id])).priority, null);
  assert.equal((await C.pam.del(`/api/projects/${board}/rules/${rid}`)).status, 200);
});

test('date automations run from the worker once per due date', async () => {
  const t = today();
  await C.pam.post(`/api/projects/${board}/rules`, { trigger: 'due_in', t_value: '2', action: 'notify', a_value: 'task_owner' });
  await C.pam.post(`/api/projects/${board}/rules`, { trigger: 'overdue', action: 'set_priority', a_value: 'high' });
  const soon = (await C.ed.post(`/api/projects/${board}/items`, { title: 'Train tellers', group_id: g1, owner_id: ids.ed, due_date: addDays(t, 2) })).data.item;
  const late = (await C.ed.post(`/api/projects/${board}/items`, { title: 'Late thing', group_id: g1, due_date: addDays(t, -1) })).data.item;
  await M.tick();
  assert.ok(await one(`SELECT 1 FROM inbox WHERE employee_id=$1 AND title LIKE 'Train tellers is due%'`, [ids.ed]));
  assert.equal((await one('SELECT priority FROM pb_items WHERE id=$1', [late.id])).priority, 'high');
  await q('DELETE FROM inbox');
  await M.tick();
  assert.equal((await one(`SELECT count(*)::int AS n FROM inbox WHERE employee_id=$1`, [ids.ed])).n, 0, 'not again');
  assert.ok(soon.id);
});

test('subtasks: one level, follow their task, count on the parent', async () => {
  const par = (await C.ed.post(`/api/projects/${board}/items`, { title: 'Branch kickoff', group_id: g1 })).data.item;
  assert.equal((await C.vi.post(`/api/projects/items/${par.id}/subtasks`, { title: 'x' })).status, 403);
  const s1 = (await C.ed.post(`/api/projects/items/${par.id}/subtasks`, { title: 'Book room', owner_id: ids.vi })).data.item;
  const s2 = (await C.ed.post(`/api/projects/items/${par.id}/subtasks`, { title: 'Order lunch' })).data.item;
  assert.equal(s1.parent_id, par.id);
  assert.ok(await one(`SELECT 1 FROM inbox WHERE employee_id=$1 AND title='New task for you: Book room'`, [ids.vi]));
  assert.equal((await C.ed.post(`/api/projects/items/${s1.id}/subtasks`, { title: 'deeper' })).status, 400, 'one level only');
  await C.ed.put(`/api/projects/items/${s1.id}`, { status: 'done' });
  const b = (await C.ed.get(`/api/projects/${board}`)).data;
  const p = b.items.find(i => i.id === par.id);
  assert.equal(p.subs, 2); assert.equal(p.subs_done, 1);
  await C.ed.put(`/api/projects/items/${par.id}`, { group_id: g2 });
  assert.equal((await one('SELECT group_id FROM pb_items WHERE id=$1', [s2.id])).group_id, g2, 'subtasks follow');
  assert.equal((await C.vi.get(`/api/projects/items/${par.id}/more`)).data.subtasks.length, 2);
  assert.equal((await C.ed.post(`/api/projects/items/${par.id}/subtasks`, { title: 'SSN 123-45-6789' })).status, 400, 'customer-information guard');
  await C.ed.del(`/api/projects/items/${par.id}`);
  assert.equal(await one('SELECT 1 FROM pb_items WHERE id=$1', [s2.id]), null, 'deleted with the task');
});

test('waiting on: same board, no circles, owner told when ready', async () => {
  const a = (await C.ed.post(`/api/projects/${board}/items`, { title: 'Get approval', group_id: g1 })).data.item;
  const b2 = (await C.ed.post(`/api/projects/${board}/items`, { title: 'Send mailer', group_id: g1, owner_id: ids.vi })).data.item;
  const c = (await C.ed.post(`/api/projects/${board}/items`, { title: 'Proof mailer', group_id: g1 })).data.item;
  assert.equal((await C.ed.post(`/api/projects/items/${b2.id}/deps`, { depends_on: a.id })).status, 200);
  assert.equal((await C.ed.post(`/api/projects/items/${b2.id}/deps`, { depends_on: c.id })).status, 200);
  assert.equal((await C.ed.post(`/api/projects/items/${a.id}/deps`, { depends_on: b2.id })).status, 400, 'circle');
  assert.equal((await C.ed.post(`/api/projects/items/${b2.id}/deps`, { depends_on: b2.id })).status, 400);
  let d = (await C.ed.get(`/api/projects/${board}`)).data.items.find(i => i.id === b2.id);
  assert.equal(d.waiting, 2);
  await q('DELETE FROM inbox');
  await C.ed.put(`/api/projects/items/${a.id}`, { status: 'done' });
  assert.equal((await one(`SELECT count(*)::int AS n FROM inbox WHERE employee_id=$1 AND title LIKE 'Ready to start%'`, [ids.vi])).n, 0, 'still waiting on one');
  await C.ed.put(`/api/projects/items/${c.id}`, { status: 'done' });
  assert.ok(await one(`SELECT 1 FROM inbox WHERE employee_id=$1 AND title='Ready to start: Send mailer'`, [ids.vi]));
  d = (await C.ed.get(`/api/projects/items/${b2.id}/more`)).data;
  assert.equal(d.waiting_on.length, 2);
  assert.equal((await C.ed.del(`/api/projects/items/${b2.id}/deps/${a.id}`)).status, 200);
});

test('repeating tasks: next one made when done, dates moved, subtasks copied, until date', async () => {
  const t = today();
  const it = (await C.ed.post(`/api/projects/${board}/items`, { title: 'Monthly report', group_id: g1, start_date: addDays(t, 1), due_date: addDays(t, 3), owner_id: ids.ed })).data.item;
  await C.ed.post(`/api/projects/items/${it.id}/subtasks`, { title: 'Pull numbers', due_date: addDays(t, 2) });
  assert.equal((await C.vi.put(`/api/projects/items/${it.id}/repeat`, { every: 'month', n: 1 })).status, 403);
  assert.equal((await C.ed.put(`/api/projects/items/${it.id}/repeat`, { every: 'fortnight' })).status, 400);
  assert.equal((await C.ed.put(`/api/projects/items/${it.id}/repeat`, { every: 'week', n: 2 })).status, 200);
  const up = await C.ed.put(`/api/projects/items/${it.id}`, { status: 'done' });
  assert.equal(up.data.auto, true);
  const next = await one(`SELECT * FROM pb_items WHERE title='Monthly report' AND id<>$1`, [it.id]);
  assert.equal(next.due_date, addDays(t, 17)); assert.equal(next.start_date, addDays(t, 15));
  assert.equal(next.status, 'not_started'); assert.equal(next.repeat_every, 'week'); assert.equal(next.repeat_n, 2); assert.equal(next.owner_id, ids.ed);
  assert.equal((await one('SELECT repeat_every FROM pb_items WHERE id=$1', [it.id])).repeat_every, null, 'the repeat moved to the new one');
  const sub = await one('SELECT * FROM pb_items WHERE parent_id=$1', [next.id]);
  assert.equal(sub.title, 'Pull numbers'); assert.equal(sub.due_date, addDays(t, 16));
  // Until: no more after the end date.
  await C.ed.put(`/api/projects/items/${next.id}/repeat`, { every: 'week', n: 2, until: addDays(t, 20) });
  await C.ed.put(`/api/projects/items/${next.id}`, { status: 'done' });
  assert.equal((await one(`SELECT count(*)::int AS n FROM pb_items WHERE title='Monthly report'`)).n, 2);
  assert.equal(M.step('2027-01-31', 'month', 1), '2027-02-28', 'month ends stay sensible');
});

test('dashboard: only boards I can open; Administrators can see every board', async () => {
  const other = (await C.ada.post('/api/projects', { name: 'Secret HR board' })).data.id;
  await C.ada.post(`/api/projects/${other}/items`, { title: 'Hidden task' });
  const d = (await C.ed.get('/api/projects/dashboard')).data;
  assert.deepEqual(d.boards.map(b => b.name), ['Card launch']);
  assert.ok(!d.open.some(i => i.title === 'Hidden task'));
  assert.ok(d.totals.open > 0);
  assert.equal((await C.ed.get('/api/projects/dashboard?all=1')).data.all, false, 'only Administrators get every board');
  const all = (await C.ada.get('/api/projects/dashboard?all=1')).data;
  assert.equal(all.boards.length, 2);
  assert.ok(await one(`SELECT 1 FROM audit_log WHERE action='project.dashboard.all'`));
});

test('hand over a departing person\'s boards, open tasks and automations', async () => {
  const it = (await C.ed.post(`/api/projects/${board}/items`, { title: 'Lee task', group_id: g1, owner_id: ids.lee })).data.item;
  const done = (await C.ed.post(`/api/projects/${board}/items`, { title: 'Lee done task', group_id: g1, owner_id: ids.lee, status: 'done' })).data.item;
  await C.pam.post(`/api/projects/${board}/rules`, { trigger: 'status_to', t_value: 'stuck', action: 'notify', a_value: `emp:${ids.lee}` });
  await q('UPDATE employees SET active=false WHERE id=$1', [ids.lee]);
  assert.equal((await C.pam.get('/api/projects/admin/leavers')).status, 403);
  const lv = (await C.ada.get('/api/projects/admin/leavers')).data.people;
  assert.equal(lv[0].id, ids.lee); assert.equal(lv[0].open_tasks, 1);
  const plan = (await C.ada.get(`/api/projects/admin/handover?from=${ids.lee}`)).data;
  assert.equal(plan.boards[0].role, 'editor'); assert.equal(plan.boards[0].rules, 1);
  assert.equal((await C.ada.post('/api/projects/admin/handover', { from: ids.lee, to: ids.lee })).status, 400);
  const r = await C.ada.post('/api/projects/admin/handover', { from: ids.lee, to: ids.out });
  assert.equal(r.status, 200); assert.deepEqual(r.data, { boards: 1, tasks: 1 });
  assert.equal((await one('SELECT owner_id FROM pb_items WHERE id=$1', [it.id])).owner_id, ids.out);
  assert.equal((await one('SELECT owner_id FROM pb_items WHERE id=$1', [done.id])).owner_id, ids.lee, 'finished work keeps its history');
  assert.equal((await one('SELECT role FROM pb_members WHERE board_id=$1 AND employee_id=$2', [board, ids.out])).role, 'editor');
  assert.equal(await one('SELECT 1 FROM pb_members WHERE board_id=$1 AND employee_id=$2', [board, ids.lee]), null);
  assert.ok(await one(`SELECT 1 FROM pb_rules WHERE board_id=$1 AND a_value=$2`, [board, `emp:${ids.out}`]));
  assert.ok(await one(`SELECT 1 FROM inbox WHERE employee_id=$1 AND title LIKE 'You''re taking over%'`, [ids.out]));
  assert.ok(await one(`SELECT 1 FROM audit_log WHERE action='project.handover'`));
  assert.ok(await one(`SELECT 1 FROM pb_activity WHERE board_id=$1 AND action='member.handover'`, [board]));
});
