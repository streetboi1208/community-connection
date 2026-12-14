'use strict';
// Committee meetings: agenda builder, ideas box (anonymous), attendance, quorum 8, votes, minutes, action items.
const test = require('node:test');
const assert = require('node:assert/strict');
if (!process.env.TEST_DATABASE_URL) { test('committee meetings tests', { skip: 'TEST_DATABASE_URL not set' }, () => {}); return; }
process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
const { pool, one, q } = require('../src/db');
const { migrate } = require('../db/migrate');
const { createApp } = require('../src/server');
const { today } = require('../src/util');
const { makeClient, addPerson } = require('./_client');

let base, server;
const Client = makeClient(() => base, { one, q });
const C = {}; const ids = {};
const addD = (iso, n) => { const d = new Date(iso + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
let pastDate, nextDate;

test.before(async () => {
  await migrate();
  await q('TRUNCATE cc_ideas, cc_meetings, cc_agenda_items, cc_votes, cc_actions, cc_meeting_attendance, sessions, audit_log, employees RESTART IDENTITY CASCADE');
  // A series that meets every week day-of-week of today... simplest: first Wednesday, starting a year ago.
  await q('DELETE FROM committee_meeting_changes');
  await q('DELETE FROM committee_meeting_series');
  await q(`INSERT INTO committee_meeting_series (title, nth, weekday, start_time, end_time, time_confirmed, location, starts_on)
    VALUES ('Culture Committee meeting', 1, 3, '11:00', '12:00', true, '10th floor conference room', $1)`, [addD(today(), -400)]);
  const db = { one };
  ids.ada = await addPerson(db, 'M-0', 'ada.admin', { roles: ['admin'], culture_committee: true });
  ids.pres = await addPerson(db, 'M-1', 'pat.pres', { roles: ['ccm'], culture_committee: true });
  for (let i = 2; i <= 9; i++) ids['m' + i] = await addPerson(db, 'M-' + i, `m${i}.cc`, { culture_committee: true });
  ids.eve = await addPerson(db, 'M-99', 'eve.emp', {});
  server = createApp().listen(0); await new Promise(r => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
  for (const u of ['ada.admin', 'pat.pres', 'm2.cc', 'eve.emp']) C[u.split('.')[0]] = await new Client().login(u);
});
test.after(async () => { server.close(); await pool.end(); });

test('members see meetings; employees do not; only officers and the liaison run them', async () => {
  assert.equal((await C.eve.get('/api/cc/meetings')).status, 403);
  const m = await C.m2.get('/api/cc/meetings');
  assert.equal(m.status, 200); assert.equal(m.data.role.run, false); assert.equal(m.data.members, undefined);
  const p = await C.pat.get('/api/cc/meetings');
  assert.equal(p.data.role.run, true);
  assert.equal(p.data.members.length, 9, 'voting members: everyone on the committee except the liaison');
  nextDate = p.data.next.date; pastDate = p.data.past[0].date;
  assert.ok(nextDate >= today() && pastDate < today());
  assert.equal((await C.m2.post(`/api/cc/meetings/${nextDate}/agenda`, { title: 'X' })).status, 403);
});

test('ideas box: anonymous ideas keep no author; agenda from ideas; publish shows it to members', async () => {
  assert.equal((await C.m2.post('/api/cc/ideas', { text: 'Ugly sweater contest', anonymous: false })).status, 200);
  const anon = await C.m2.post('/api/cc/ideas', { text: 'More Saturday options', anonymous: true });
  assert.equal((await one('SELECT author_id FROM cc_ideas WHERE id=$1', [anon.data.id])).author_id, null, 'no author stored');
  const ideas = (await C.pat.get('/api/cc/meetings')).data.ideas;
  assert.equal(ideas.find(i => i.id === anon.data.id).by, null);
  assert.match(ideas[0].at, /^\d{4}-\d{2}-\d{2}$/, 'date the browser can show');
  assert.equal((await C.pat.post(`/api/cc/meetings/${nextDate}/publish`)).status, 400, 'empty agenda');
  assert.equal((await C.pat.post(`/api/cc/meetings/${nextDate}/agenda`, { title: 'Welcome and quorum check', who: 'Pat', minutes: 5 })).status, 200);
  assert.equal((await C.pat.post(`/api/cc/meetings/${nextDate}/agenda`, { idea_id: ideas.find(i => i.text.startsWith('Ugly')).id })).status, 200);
  assert.equal((await C.pat.post(`/api/cc/meetings/${addD(nextDate, 1)}/agenda`, { title: 'x' })).status, 400, 'not a meeting date');
  assert.deepEqual((await C.m2.get('/api/cc/meetings')).data.next.agenda, [], 'members wait for publish');
  const ag = (await C.pat.get('/api/cc/meetings')).data.next.agenda;
  assert.equal(ag[1].who, 'm2 Tester', 'named idea credits its author');
  assert.equal((await C.pat.put(`/api/cc/meetings/${nextDate}/agenda`, { order: [ag[1].id, ag[0].id] })).status, 200);
  assert.equal((await C.pat.post(`/api/cc/meetings/${nextDate}/publish`)).status, 200);
  const seen = (await C.m2.get('/api/cc/meetings')).data.next;
  assert.equal(seen.published, true); assert.equal(seen.agenda[0].title, 'Ugly sweater contest');
});

test('quorum of 8 voting members (liaison does not count) before any vote; majority of votes cast; tie fails', async () => {
  const seven = ['pres', 'm2', 'm3', 'm4', 'm5', 'm6', 'm7'].map(k => ({ employee_id: ids[k], status: 'present' }));
  assert.equal((await C.pat.put(`/api/cc/meetings/${pastDate}/attendance`, { people: [{ employee_id: ids.ada, status: 'present' }] })).status, 400, 'liaison is not a voting member');
  assert.equal((await C.pat.put(`/api/cc/meetings/${pastDate}/attendance`, { people: seven })).status, 200);
  const v0 = await C.pat.post(`/api/cc/meetings/${pastDate}/votes`, { motion: 'Approve potluck', yes: 5, no: 1 });
  assert.equal(v0.status, 400); assert.match(v0.data.error, /quorum/i);
  await C.pat.put(`/api/cc/meetings/${pastDate}/attendance`, { people: [{ employee_id: ids.m8, status: 'present' }, { employee_id: ids.m9, status: 'excused' }] });
  assert.equal((await C.pat.post(`/api/cc/meetings/${pastDate}/votes`, { motion: 'Too many', yes: 9, no: 0 })).status, 400, 'more votes than people present');
  assert.equal((await C.pat.post(`/api/cc/meetings/${pastDate}/votes`, { motion: 'Approve potluck', yes: 6, no: 1, abstain: 1 })).data.passed, true);
  assert.equal((await C.pat.post(`/api/cc/meetings/${pastDate}/votes`, { motion: 'Tie motion', yes: 4, no: 4 })).data.passed, false, 'a tie fails');
  assert.equal((await C.pat.put(`/api/cc/meetings/${pastDate}/minutes`, { minutes: 'Called to order at 11:02.' })).status, 200);
  const a = await C.pat.post(`/api/cc/meetings/${pastDate}/actions`, { text: 'Book the room', who: 'm3' });
  assert.equal((await C.pat.put(`/api/cc/actions/${a.data.id}`, { done: true })).status, 200);
  const past = (await C.m2.get('/api/cc/meetings')).data.past.find(x => x.date === pastDate);
  assert.equal(past.presentCount, 8); assert.equal(past.quorum, true);
  assert.equal(past.votes.length, 2); assert.equal(past.minutes, 'Called to order at 11:02.');
  assert.equal(past.attendance, undefined, 'members see who was present, not the marking detail');
  assert.equal(past.actions[0].done, true);
  assert.equal((await C.pat.put(`/api/cc/meetings/${nextDate}/minutes`, { minutes: 'x' })).status, 400, 'minutes only after the meeting');
});
