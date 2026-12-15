'use strict';
// Interactive Boards: hub status line access, and the Idea Board (who can see it, add, move, edit, delete, anonymous).
const test = require('node:test');
const assert = require('node:assert/strict');
if (!process.env.TEST_DATABASE_URL) { test('interactive boards tests', { skip: 'TEST_DATABASE_URL not set' }, () => {}); return; }
process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
const { pool, one, q } = require('../src/db');
const { migrate } = require('../db/migrate');
const { createApp } = require('../src/server');
const { makeClient, addPerson } = require('./_client');

let base, server;
const Client = makeClient(() => base, { one, q });
const C = {}; const ids = {};

test.before(async () => {
  await migrate();
  await q('TRUNCATE idea_notes, shirt_orders, opp_team_cfg, signups, shifts, opportunities, sessions, audit_log, employees RESTART IDENTITY CASCADE');
  const db = { one };
  ids.ada = await addPerson(db, 'I-0', 'ada.admin', { roles: ['admin'] });
  ids.cal = await addPerson(db, 'I-1', 'cal.ccm', { roles: ['ccm'] });
  ids.mem = await addPerson(db, 'I-2', 'mem.member', { culture_committee: true });
  ids.mem2 = await addPerson(db, 'I-3', 'max.member', { culture_committee: true });
  ids.eve = await addPerson(db, 'I-4', 'eve.emp', {});
  ids.mia = await addPerson(db, 'I-5', 'mia.mkt', { roles: ['mkt'] });
  const mk = await one(`SELECT id FROM markets WHERE name='Permian Basin'`);
  ids.opp = (await one(`INSERT INTO opportunities (title, market_id, location) VALUES ('Kickball Palooza', $1, 'Park') RETURNING id`, [mk.id])).id;
  await q(`INSERT INTO shifts (opp_id, date, start_time, end_time, capacity) VALUES ($1, current_date + 9, '09:00', '12:00', 30)`, [ids.opp]);
  await q('INSERT INTO opp_team_cfg (opp_id) VALUES ($1)', [ids.opp]);
  server = createApp().listen(0); await new Promise(r => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
  for (const u of ['ada.admin', 'cal.ccm', 'mem.member', 'max.member', 'eve.emp', 'mia.mkt']) C[u.split('.')[0]] = await new Client().login(u);
});
test.after(async () => { server.close(); await pool.end(); });

test('Idea Board: admins and the Culture Committee only', async () => {
  assert.equal((await C.eve.get('/api/ideas')).status, 403);
  assert.equal((await C.mia.get('/api/ideas')).status, 403);
  for (const u of ['ada', 'cal', 'mem']) assert.equal((await C[u].get('/api/ideas')).status, 200, u);
  const p = (await C.mem.get('/api/mods')).data.perms;
  assert.ok(p.includes('ideas.board') && !p.includes('ideas.run'));
  assert.ok((await C.cal.get('/api/mods')).data.perms.includes('ideas.run'));
  assert.ok(!(await C.eve.get('/api/mods')).data.perms.includes('ideas.board'));
});

test('Idea Board: add, move, order, edit and delete rules', async () => {
  const a = await C.mem.post('/api/ideas', { text: 'Ugly sweater day', detail: 'Prize for the worst', color: 'pink' });
  assert.equal(a.status, 200); assert.equal(a.data.note.col, 'new'); assert.equal(a.data.note.by, 'mem Tester'); assert.ok(a.data.note.can_edit);
  const b = await C.mem.post('/api/ideas', { text: 'Secret idea', anonymous: true });
  assert.equal(b.data.note.by, null); assert.equal(b.data.note.anonymous, true);
  const row = await one('SELECT author_id FROM idea_notes WHERE id=$1', [b.data.note.id]);
  assert.equal(row.author_id, null, 'anonymous ideas store no author');
  assert.equal((await C.mem.post('/api/ideas', { text: '' })).status, 400);
  // Newest first in New.
  let d = (await C.max.get('/api/ideas')).data;
  assert.deepEqual(d.notes.filter(n => n.col === 'new').map(n => n.text), ['Secret idea', 'Ugly sweater day']);
  // Another member can move any note, but not change its words.
  assert.equal((await C.max.put(`/api/ideas/${a.data.note.id}`, { col: 'doing' })).data.note.col, 'doing');
  assert.equal((await C.max.put(`/api/ideas/${a.data.note.id}`, { text: 'Changed' })).status, 403);
  assert.equal((await C.max.del(`/api/ideas/${a.data.note.id}`)).status, 403);
  assert.equal((await C.max.put(`/api/ideas/${a.data.note.id}`, { col: 'nowhere' })).status, 400);
  // Drop above another note.
  await C.max.put(`/api/ideas/${b.data.note.id}`, { col: 'doing', before: a.data.note.id });
  d = (await C.max.get('/api/ideas')).data;
  assert.deepEqual(d.notes.filter(n => n.col === 'doing').map(n => n.text), ['Secret idea', 'Ugly sweater day']);
  // Author edits; an officer (ccm) can edit or delete anyone's, including anonymous.
  assert.equal((await C.mem.put(`/api/ideas/${a.data.note.id}`, { text: 'Ugly sweater Friday' })).data.note.text, 'Ugly sweater Friday');
  assert.equal((await C.mem.del(`/api/ideas/${b.data.note.id}`)).status, 403, 'anonymous notes cannot be claimed by anyone');
  assert.equal((await C.cal.del(`/api/ideas/${b.data.note.id}`)).status, 200);
  assert.equal((await C.mem.del(`/api/ideas/${a.data.note.id}`)).status, 200);
  assert.equal((await C.ada.get('/api/ideas')).data.notes.length, 0);
});

test('hub summary: only what this person can open', async () => {
  await C.mem.post('/api/ideas', { text: 'Bowling night' });
  const s = (await C.ada.get('/api/iboards/summary')).data;
  assert.equal(s.shirtOrders, 0); assert.deepEqual(s.ideas, { new: 1 });
  assert.equal(s.teams.length, 1); assert.equal(s.teams[0].title, 'Kickball Palooza');
  const e = (await C.eve.get('/api/iboards/summary')).data;
  assert.equal(e.shirtOrders, null); assert.equal(e.ideas, null); assert.equal(e.teams, null); assert.equal(e.raffle, null);
  const m = (await C.mem.get('/api/iboards/summary')).data;
  assert.equal(m.shirtOrders, null, 'committee members without the ccm role do not see shirt orders'); assert.deepEqual(m.ideas, { new: 1 });
});
