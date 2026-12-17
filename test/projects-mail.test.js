'use strict';
// Project Boards: email updates (one email per person, work email only, only when sending is live), due-date
// reminders (business day before, once late), and the logged print view.
const test = require('node:test');
const assert = require('node:assert/strict');
if (!process.env.TEST_DATABASE_URL) { test('project board email tests', { skip: 'TEST_DATABASE_URL not set' }, () => {}); return; }
process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
const MAIL_KEYS = ['MAIL_PROVIDER', 'POSTMARK_SERVER_TOKEN', 'PUBLIC_BASE_URL', 'MAIL_LIVE', 'MAIL_RATE_PER_MIN'];
const { pool, one, many, q } = require('../src/db');
const { migrate } = require('../db/migrate');
const { createApp } = require('../src/server');
const { makeClient, addPerson } = require('./_client');
const M = require('../src/mail');
const P = require('../src/modules/projects');
const pii = require('../src/pii');

let base, server;
const Client = makeClient(() => base, { one, q });
const C = {}; const ids = {};
const sent = [];

test.before(async () => {
  await migrate();
  await q('TRUNCATE pb_boards, pb_creators, pb_mail, inbox, sessions, audit_log, employees RESTART IDENTITY CASCADE');
  const db = { one };
  ids.ada = await addPerson(db, 'Q-0', 'ada.admin', { roles: ['admin'] });
  ids.bo = await addPerson(db, 'Q-1', 'bo.member', {});
  ids.cy = await addPerson(db, 'Q-2', 'cy.noemail', {});
  await q('UPDATE employees SET work_email=$2 WHERE id=$1', [ids.bo, pii.encrypt ? pii.encrypt('bo@cnbtx.com') : 'bo@cnbtx.com']);
  await q('UPDATE employees SET work_email=$2 WHERE id=$1', [ids.ada, pii.encrypt ? pii.encrypt('ada@cnbtx.com') : 'ada@cnbtx.com']);
  server = createApp().listen(0); await new Promise(r => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
  for (const u of ['ada.admin', 'bo.member', 'cy.noemail']) C[u.split('.')[0]] = await new Client().login(u);
  M._setFetch(async (url, opts) => { sent.push({ url, body: JSON.parse(opts.body) }); return { ok: true, status: 200, json: async () => ({ ErrorCode: 0, MessageID: 'm' + sent.length }) }; });
});
test.after(async () => { MAIL_KEYS.forEach(k => delete process.env[k]); server.close(); await pool.end(); });

let board, g;
test('no sending service: bell inbox only, nothing queued', async () => {
  MAIL_KEYS.forEach(k => delete process.env[k]);
  board = (await C.ada.post('/api/projects', { name: 'Launch' })).data.id;
  await C.ada.post(`/api/projects/${board}/members`, { employee_id: ids.bo, role: 'editor' });
  assert.equal((await one('SELECT count(*)::int AS n FROM pb_mail')).n, 0);
  assert.ok(await one(`SELECT 1 FROM inbox WHERE employee_id=$1 AND title LIKE 'You were added%'`, [ids.bo]));
  g = (await C.ada.get(`/api/projects/${board}`)).data.groups[0].id;
});

test('updates are gathered into one email per person, only once sending is live', async () => {
  Object.assign(process.env, { MAIL_PROVIDER: 'postmark', POSTMARK_SERVER_TOKEN: 'x', PUBLIC_BASE_URL: 'https://wearecnb.test', MAIL_RATE_PER_MIN: '600' });
  const a = await C.ada.post(`/api/projects/${board}/items`, { title: 'Write disclosures', group_id: g, owner_id: ids.bo, due_date: '2027-03-10' });
  ids.item = a.data.item.id;
  await C.ada.post(`/api/projects/items/${ids.item}/comments`, { body: '@bo Tester please start', mentions: [ids.bo] });
  await C.ada.put(`/api/projects/items/${ids.item}`, { due_date: '2027-03-12' });
  await C.bo.put(`/api/projects/items/${ids.item}`, { due_date: '2027-03-11' }); // their own change: no notice
  const q1 = await many(`SELECT line FROM pb_mail WHERE employee_id=$1 AND status='pending' ORDER BY id`, [ids.bo]);
  assert.deepEqual(q1.map(x => x.line.split(':')[0]), ['New task for you', 'ada Tester mentioned you', 'Due date changed']);
  // Configured but not live: nothing goes out.
  assert.equal(await P.sendMail(), 0); assert.equal(sent.length, 0);
  process.env.MAIL_LIVE = 'true';
  assert.equal(await P.sendMail(), 1);
  assert.equal(sent.length, 1);
  const m = sent[0].body;
  assert.equal(m.To, 'bo@cnbtx.com'); assert.equal(m.Subject, '3 updates on your project boards');
  assert.match(m.HtmlBody, /Write disclosures/); assert.match(m.HtmlBody, /customer information/);
  assert.equal((await one(`SELECT count(*)::int AS n FROM pb_mail WHERE status='pending'`)).n, 0);
});

test('no work email: skipped; removed from the board: dropped', async () => {
  await C.ada.post(`/api/projects/${board}/members`, { employee_id: ids.cy, role: 'viewer' });
  await C.ada.post(`/api/projects/${board}/items`, { title: 'Tell bo', group_id: g, owner_id: ids.bo });
  await C.ada.del(`/api/projects/${board}/members/${ids.bo}`);
  sent.length = 0;
  await P.sendMail();
  assert.equal(sent.length, 0);
  assert.equal((await one(`SELECT status FROM pb_mail WHERE employee_id=$1 ORDER BY id DESC LIMIT 1`, [ids.cy])).status, 'skipped');
  assert.equal((await one(`SELECT status FROM pb_mail WHERE employee_id=$1 ORDER BY id DESC LIMIT 1`, [ids.bo])).status, 'dropped');
  await C.ada.post(`/api/projects/${board}/members`, { employee_id: ids.bo, role: 'editor' });
  await q(`UPDATE pb_mail SET status='sent' WHERE status='pending'`);
});

test('due-date reminders: the business day before, then once when late', async () => {
  // Wednesday Mar 10 2027, 10 AM Central. Due Thursday: reminded today. Due Monday: not yet.
  const wed = new Date('2027-03-10T16:00:00Z');
  await q('UPDATE pb_items SET due_date=$2, status=$3 WHERE id=$1', [ids.item, '2027-03-11', 'working']);
  const later = (await C.ada.post(`/api/projects/${board}/items`, { title: 'Monday task', group_id: g, owner_id: ids.bo, due_date: '2027-03-15' })).data.item.id;
  const done = (await C.ada.post(`/api/projects/${board}/items`, { title: 'Done task', group_id: g, owner_id: ids.bo, due_date: '2027-03-11', status: 'done' })).data.item.id;
  await q(`UPDATE pb_mail SET status='sent' WHERE status='pending'`);
  assert.equal(await P.reminders(wed), 1);
  assert.equal(await P.reminders(wed), 0, 'only once');
  const r = await one(`SELECT title, body FROM inbox WHERE employee_id=$1 AND title LIKE 'Reminder:%'`, [ids.bo]);
  assert.equal(r.title, 'Reminder: Write disclosures'); assert.match(r.body, /is due Thu, Mar 11/);
  // Friday: Monday's task is due the next business day.
  assert.equal(await P.reminders(new Date('2027-03-12T16:00:00Z')), 2, 'Monday task due + Thursday task late');
  assert.ok(await one(`SELECT 1 FROM inbox WHERE employee_id=$1 AND title='Overdue: Write disclosures'`, [ids.bo]));
  assert.ok(await one(`SELECT 1 FROM pb_reminders WHERE item_id=$1 AND kind='due'`, [later]));
  assert.ok(!(await one(`SELECT 1 FROM pb_reminders WHERE item_id=$1`, [done])), 'done tasks are not reminded');
  // Weekends make nothing.
  assert.equal(await P.reminders(new Date('2027-03-13T16:00:00Z')), 0);
  // Archived boards are quiet.
  await q('DELETE FROM pb_reminders'); await C.ada.post(`/api/projects/${board}/archive`, {});
  assert.equal(await P.reminders(new Date('2027-03-12T16:00:00Z')), 0);
  await C.ada.post(`/api/projects/${board}/archive`, { archived: false });
  // Sending gathers the reminders into one email.
  sent.length = 0; await P.sendMail();
  assert.equal(sent.length, 1); assert.match(sent[0].body.HtmlBody, /Monday task/);
});

test('printing is for people on the board, and it is logged', async () => {
  assert.equal((await C.cy.post(`/api/projects/${board}/printed`, { parts: ['tasks', 'timeline'] })).status, 200);
  const a = await one(`SELECT actor_id, detail FROM pb_activity WHERE board_id=$1 AND action='board.print'`, [board]);
  assert.equal(a.actor_id, ids.cy); assert.deepEqual(a.detail.parts, ['tasks', 'timeline']);
  const outsider = await new Client().login('ada.admin');
  await C.ada.del(`/api/projects/${board}/members/${ids.cy}`);
  assert.equal((await C.cy.post(`/api/projects/${board}/printed`, {})).status, 404);
  assert.ok(outsider);
});
