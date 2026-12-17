'use strict';
// Project Boards: who can start a board, per-board roles, nobody sees a board they weren't added to, tasks, comments
// with @mentions into the bell inbox, files, the customer-information guard, the activity log and the Administrator page.
const test = require('node:test');
const assert = require('node:assert/strict');
if (!process.env.TEST_DATABASE_URL) { test('project boards tests', { skip: 'TEST_DATABASE_URL not set' }, () => {}); return; }
process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
const { pool, one, many, q } = require('../src/db');
const { migrate } = require('../db/migrate');
const { createApp } = require('../src/server');
const { makeClient, addPerson } = require('./_client');
const P = require('../src/modules/projects');

let base, server;
const Client = makeClient(() => base, { one, q });
const C = {}; const ids = {};

test.before(async () => {
  await migrate();
  await q('TRUNCATE pb_boards, pb_creators, inbox, sessions, audit_log, employees RESTART IDENTITY CASCADE');
  const db = { one };
  ids.ada = await addPerson(db, 'P-0', 'ada.admin', { roles: ['admin'] });
  ids.pam = await addPerson(db, 'P-1', 'pam.pm', {});
  ids.ed = await addPerson(db, 'P-2', 'ed.editor', {});
  ids.cy = await addPerson(db, 'P-3', 'cy.commenter', {});
  ids.vi = await addPerson(db, 'P-4', 'vi.viewer', {});
  ids.out = await addPerson(db, 'P-5', 'out.sider', {});
  server = createApp().listen(0); await new Promise(r => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
  for (const u of ['ada.admin', 'pam.pm', 'ed.editor', 'cy.commenter', 'vi.viewer', 'out.sider']) C[u.split('.')[0]] = await new Client().login(u);
});
test.after(async () => { server.close(); await pool.end(); });

let board;
test('only Administrators and people they allow can start a board', async () => {
  assert.equal((await C.pam.post('/api/projects', { name: 'Holiday Party' })).status, 403);
  assert.ok(!(await C.pam.get('/api/mods')).data.perms.includes('projects.use'), 'no boards, no link');
  assert.equal((await C.pam.post('/api/projects/admin/creators', { employee_id: ids.pam })).status, 403);
  assert.equal((await C.ada.post('/api/projects/admin/creators', { employee_id: ids.pam })).status, 200);
  const perms = (await C.pam.get('/api/mods')).data.perms;
  assert.ok(perms.includes('projects.create') && perms.includes('projects.use') && !perms.includes('projects.admin'));
  const inbox = await one(`SELECT title FROM inbox WHERE employee_id=$1`, [ids.pam]);
  assert.equal(inbox.title, 'You can start project boards');
  // Event template: tasks get dates counted back from the event date.
  assert.equal((await C.pam.post('/api/projects', { name: 'Holiday Party', template: 'event' })).status, 400, 'event date required');
  const r = await C.pam.post('/api/projects', { name: 'Holiday Party', template: 'event', anchor_date: '2027-03-01' });
  assert.equal(r.status, 200); board = r.data.id;
  const b = (await C.pam.get(`/api/projects/${board}`)).data;
  assert.equal(b.role, 'owner');
  assert.deepEqual(b.groups.map(g => g.name), ['Plan', 'Promote', 'Day of', 'Wrap up']);
  const day = b.items.find(i => i.title === 'Take photos');
  assert.equal(day.due_date, '2027-03-01');
  assert.equal(b.items.find(i => i.title === 'Pick the date and place').due_date, '2027-01-18');
  // An ended grant stops working.
  await q(`UPDATE pb_creators SET ends_on = current_date - 3 WHERE employee_id=$1`, [ids.pam]);
  assert.equal((await C.pam.post('/api/projects', { name: 'Another' })).status, 403);
  await q(`UPDATE pb_creators SET ends_on = NULL WHERE employee_id=$1`, [ids.pam]);
});

test('nobody sees a board they were not added to; roles decide what they can do', async () => {
  assert.equal((await C.out.get(`/api/projects/${board}`)).status, 404);
  assert.equal((await C.ada.get(`/api/projects/${board}`)).status, 200, 'Administrators see every board (Eddie, Dec 17 2026)');
  assert.ok(await one(`SELECT 1 FROM pb_activity WHERE board_id=$1 AND action='board.admin_view'`, [board]), 'and that is logged');
  assert.equal((await C.out.get('/api/projects')).data.boards.length, 0);
  // Owner adds people with roles.
  for (const [who, role] of [['ed', 'editor'], ['cy', 'commenter'], ['vi', 'viewer']]) {
    assert.equal((await C.pam.post(`/api/projects/${board}/members`, { employee_id: ids[who], role })).status, 200);
  }
  assert.equal((await C.ed.post(`/api/projects/${board}/members`, { employee_id: ids.out, role: 'viewer' })).status, 403, 'editors cannot add people');
  assert.equal((await C.vi.get(`/api/projects/${board}`)).data.role, 'viewer');
  assert.ok((await C.vi.get('/api/mods')).data.perms.includes('projects.use'));
  const b = (await C.ed.get(`/api/projects/${board}`)).data;
  const g = b.groups[0].id;
  // Viewer and commenter can't change tasks; editor can.
  assert.equal((await C.vi.post(`/api/projects/${board}/items`, { title: 'x', group_id: g })).status, 403);
  assert.equal((await C.cy.post(`/api/projects/${board}/items`, { title: 'x', group_id: g })).status, 403);
  const add = await C.ed.post(`/api/projects/${board}/items`, { title: 'Book the DJ', group_id: g, owner_id: ids.cy, due_date: '2027-02-01' });
  assert.equal(add.status, 200);
  ids.item = add.data.item.id;
  assert.equal((await one(`SELECT count(*)::int AS n FROM inbox WHERE employee_id=$1 AND title LIKE 'New task for you%'`, [ids.cy])).n, 1, 'assignee is told in the bell inbox');
  assert.equal((await C.ed.post(`/api/projects/${board}/items`, { title: 'y', owner_id: ids.out })).status, 400, 'owner must be on the board');
  assert.equal((await C.ed.put(`/api/projects/items/${ids.item}`, { start_date: '2027-03-01' })).status, 400, 'start after due');
  const up = await C.ed.put(`/api/projects/items/${ids.item}`, { status: 'working', priority: 'high' });
  assert.equal(up.data.item.status, 'working'); assert.equal(up.data.item.priority, 'high');
  // Move to another group, on top.
  const g2 = b.groups[1].id; const first = b.items.find(i => i.group_id === g2).id;
  await C.ed.put(`/api/projects/items/${ids.item}`, { group_id: g2, before: first });
  const after = (await C.ed.get(`/api/projects/${board}`)).data.items.filter(i => i.group_id === g2).sort((a, z) => a.pos - z.pos);
  assert.equal(after[0].id, ids.item);
  assert.equal((await C.vi.put(`/api/projects/items/${ids.item}`, { status: 'done' })).status, 403);
  assert.equal((await C.out.get(`/api/projects/items/${ids.item}`)).status, 404);
});

test('comments, @mentions to the bell inbox, and the customer-information guard', async () => {
  assert.equal((await C.vi.post(`/api/projects/items/${ids.item}/comments`, { body: 'hi' })).status, 403, 'viewers cannot comment');
  const c = await C.cy.post(`/api/projects/items/${ids.item}/comments`, { body: '@ed editor can you confirm?', mentions: [ids.ed, ids.out] });
  assert.equal(c.status, 200);
  assert.deepEqual(c.data.mentioned, [ids.ed], 'only people on the board can be mentioned');
  const m = await one(`SELECT title, url FROM inbox WHERE employee_id=$1 AND title LIKE '%mentioned you'`, [ids.ed]);
  assert.ok(m); assert.equal(m.url, `/#/projects/${board}?task=${ids.item}`);
  assert.equal((await one(`SELECT count(*)::int AS n FROM inbox WHERE employee_id=$1`, [ids.out])).n, 0);
  // Customer numbers are refused everywhere text goes in.
  assert.equal((await C.cy.post(`/api/projects/items/${ids.item}/comments`, { body: 'Customer SSN 123-45-6789' })).status, 400);
  assert.equal((await C.ed.put(`/api/projects/items/${ids.item}`, { notes: 'acct 4111 1111 1111 1111' })).status, 400);
  assert.equal((await C.ed.put(`/api/projects/items/${ids.item}`, { notes: 'Call vendor at 432-555-1234' })).status, 200, 'phone numbers are fine');
  // Delete: author yes, someone else no, owner yes.
  assert.equal((await C.ed.del(`/api/projects/items/${ids.item}/comments/${c.data.id}`)).status, 403);
  assert.equal((await C.pam.del(`/api/projects/items/${ids.item}/comments/${c.data.id}`)).status, 200);
  const d = (await C.vi.get(`/api/projects/items/${ids.item}`)).data;
  assert.equal(d.comments.length, 0);
  assert.ok(d.activity.some(a => a.action === 'comment.delete'));
});

test('files: editors attach small files; only board members download', async () => {
  const up = (cl, type, body, name = 'plan.pdf') => fetch(`${base}/api/projects/items/${ids.item}/files?name=${encodeURIComponent(name)}`, { method: 'POST', headers: { cookie: cl.cookie, 'x-requested-with': 'cc', 'content-type': type }, body });
  assert.equal((await up(C.cy, 'application/pdf', Buffer.from('%PDF-1.4 x'))).status, 403);
  assert.equal((await up(C.ed, 'application/x-msdownload', Buffer.from('MZ'), 'run.exe')).status, 400);
  const r = await up(C.ed, 'application/pdf', Buffer.from('%PDF-1.4 hello'));
  assert.equal(r.status, 200);
  const fid = (await r.json()).id;
  assert.equal((await C.vi.get(`/api/projects/files/${fid}`)).status, 200);
  assert.equal((await C.out.get(`/api/projects/files/${fid}`)).status, 404);
  assert.equal((await C.ed.del(`/api/projects/items/${ids.item}/files/${fid}`)).status, 200);
});

test('board needs an owner; end dates; archive before delete; activity is logged', async () => {
  assert.equal((await C.pam.put(`/api/projects/${board}/members/${ids.pam}`, { role: 'editor' })).status, 409, 'last owner cannot step down');
  // Access that ended stops working.
  await C.pam.put(`/api/projects/${board}/members/${ids.vi}`, { ends_on: '2020-01-01' });
  assert.equal((await C.vi.get(`/api/projects/${board}`)).status, 404);
  // Administrators manage people on any board without seeing tasks.
  const adm = (await C.ada.get('/api/projects/admin')).data;
  assert.equal(adm.boards[0].name, 'Holiday Party'); assert.equal(adm.boards[0].owners, 'pam Tester');
  assert.ok(!('items' in adm.boards[0]));
  assert.equal((await C.ada.get(`/api/projects/${board}/members`)).status, 200);
  assert.equal((await C.ada.post(`/api/projects/${board}/members`, { employee_id: ids.out, role: 'viewer' })).status, 200);
  const act = await one(`SELECT detail FROM pb_activity WHERE board_id=$1 AND action='member.add' AND (detail->>'person')::int=$2`, [board, ids.out]);
  assert.equal(act.detail.as_admin, true);
  assert.equal((await C.out.get(`/api/projects/${board}`)).data.role, 'viewer');
  // Rename, CSV export, archive, delete.
  assert.equal((await C.ed.put(`/api/projects/${board}`, { name: 'Nope' })).status, 403);
  assert.equal((await C.pam.put(`/api/projects/${board}`, { name: 'Holiday Party 2027' })).status, 200);
  const csv = await fetch(`${base}/api/projects/${board}/export.csv`, { headers: { cookie: C.ed.cookie } });
  assert.equal(csv.status, 200); assert.match(await csv.text(), /Book the DJ,Working on it,cy Tester,high/);
  assert.equal((await C.pam.del(`/api/projects/${board}`)).status, 409, 'archive first');
  assert.equal((await C.pam.post(`/api/projects/${board}/archive`, {})).status, 200);
  assert.equal((await C.ed.post(`/api/projects/${board}/items`, { title: 'late' })).status, 409, 'archived boards are read-only');
  const actions = (await C.ed.get(`/api/projects/${board}/activity`)).data.items.map(a => a.action);
  for (const a of ['board.create', 'member.add', 'item.add', 'item.edit', 'comment.add', 'file.add', 'file.delete', 'board.edit', 'board.archive']) assert.ok(actions.includes(a), a);
  assert.ok((await many(`SELECT 1 FROM audit_log WHERE action LIKE 'project.%'`)).length > 10, 'also in the app audit log');
});

test('access review sources list and remove grants', async () => {
  const src = Object.fromEntries(P.accessSources.map(s => [s.key, s]));
  const rows = await src.projects.list();
  assert.ok(rows.some(r => r.employee_id === ids.ed && r.access === 'Editor: Holiday Party 2027 board'));
  assert.ok(!rows.some(r => r.employee_id === ids.vi), 'ended access is not listed');
  assert.match(await src.projects.revoke(ids.ed, `board:${board}`, ids.ada), /Removed from the Holiday Party 2027 board/);
  await assert.rejects(src.projects.revoke(ids.pam, `board:${board}`, ids.ada), /no owner left/);
  assert.equal((await src['projects-create'].list()).length, 1);
  assert.equal(await src['projects-create'].revoke(ids.pam, 'create', ids.ada), 'Can no longer start project boards');
  // Delete works once archived; the audit log keeps the record.
  assert.equal((await C.pam.del(`/api/projects/${board}`)).status, 200);
  assert.ok(await one(`SELECT 1 FROM audit_log WHERE action='project.board.delete'`));
});
