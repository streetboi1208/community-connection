'use strict';
// Training: lessons, server-side answer checks, scoring, points + raffle entries while open, Compliance gate, reports.
const test = require('node:test');
const assert = require('node:assert/strict');
if (process.env.TEST_DATABASE_URL) process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
const TR = require('../src/modules/training');

test('answer checks: multiple choice, tap box with a little slack, match it up', () => {
  assert.equal(TR.isRight({ kind: 'mc', c: ['a', 'b'], a: 1 }, 1), true);
  assert.equal(TR.isRight({ kind: 'mc', c: ['a', 'b'], a: 1 }, 0), false);
  const tap = { kind: 'tap', box: { x: 10, y: 10, w: 20, h: 10 } };
  assert.equal(TR.isRight(tap, { x: 12, y: 15 }), true);
  assert.equal(TR.isRight(tap, { x: 32, y: 21 }), true, 'within 3 points of the box');
  assert.equal(TR.isRight(tap, { x: 60, y: 60 }), false);
  const m = { kind: 'match', pairs: [['Sign up', 'Volunteer'], ['Spend points', 'Rewards'], ['Check in', 'Kiosk']] };
  // Right column is shown alphabetically: Kiosk(0) Rewards(1) Volunteer(2).
  assert.deepEqual(TR.matchKey(m), [2, 1, 0]);
  assert.equal(TR.isRight(m, [2, 1, 0]), true);
  assert.equal(TR.isRight(m, [0, 1, 2]), false);
  assert.deepEqual(TR.factsMissing({ who: 'Both', where: ['App'], cust: { d: 'Solutions' }, emp: { d: 'IT' }, login: false }), []);
  assert.ok(TR.factsMissing({ who: 'Both', where: ['App'], cust: { d: 'x' }, emp: { d: 'y' }, login: true }).includes('Password reset'));
});

if (!process.env.TEST_DATABASE_URL) {
  test('training API tests', { skip: 'TEST_DATABASE_URL not set' }, () => {});
  return;
}
const { pool, one, q } = require('../src/db');
const { migrate } = require('../db/migrate');
const { createApp } = require('../src/server');
const { today } = require('../src/util');
const { makeClient, addPerson } = require('./_client');

let base, server;
const Client = makeClient(() => base, { one, q });
const C = {};
const addD = (iso, n) => { const d = new Date(iso + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const ON = today();
const lesson = extra => ({
  title: 'Card Hub', product: 'Debit card', type: 'Product of the Month', month: ON.slice(0, 7), due: addD(ON, 10), aud: 'All', pts: 1, pass: 70, raffle: true, bonus: true, ask: true,
  cards: [{ h: 'What it is', t: 'Card Hub lets customers control their cards.' }],
  quiz: [{ kind: 'mc', q: 'Fastest thing to do with a lost card?', c: ['Wait', 'Turn it off in Card Hub', 'Close the account'], a: 1, why: 'Card Hub turns it off right away.' },
    { kind: 'scen', q: 'Declined on a road trip. What would you do?', c: ['Check controls and add a travel plan', 'Order a new card'], a: 0, notes: ['Great call.', 'Not yet.'], why: '' },
    { kind: 'match', q: 'Match it', pairs: [['Sign up', 'Volunteer'], ['Spend points', 'Rewards']], why: '' }],
  facts: { who: 'Both', where: ['Mobile app', 'Cards'], cust: { d: 'Solutions', ph: '' }, emp: { d: 'Card Services', ph: '' }, login: true, reset: { d: 'Solutions', ph: '' }, code: '66368' },
  cr: true, status: 'Published', ...extra });

test.before(async () => {
  await migrate();
  await q('TRUNCATE training_lessons, sessions, audit_log, employees RESTART IDENTITY CASCADE');
  const db = { one };
  await addPerson(db, 'N-1', 'ada.admin', { roles: ['admin'] });
  await addPerson(db, 'N-2', 'cora.comp', { roles: ['comp'] });
  await addPerson(db, 'N-3', 'eve.emp', {});
  await addPerson(db, 'N-4', 'lou.lub', { market: 'Lubbock' });
  server = createApp().listen(0); await new Promise(r => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
  for (const u of ['ada.admin', 'cora.comp', 'eve.emp', 'lou.lub']) C[u.split('.')[0]] = await new Client().login(u);
});
test.after(async () => { server.close(); await pool.end(); });

test('publishing needs Compliance review and quick facts; only admins build, Compliance reviews', async () => {
  let r = await C.eve.post('/api/admin/training', lesson());
  assert.equal(r.status, 403);
  r = await C.ada.post('/api/admin/training', lesson({ cr: false }));
  assert.equal(r.status, 400); assert.match(r.data.error, /Compliance review/);
  r = await C.ada.post('/api/admin/training', lesson({ facts: { who: 'Both' } }));
  assert.equal(r.status, 400); assert.match(r.data.error, /Where to find it/);
  r = await C.ada.post('/api/admin/training', lesson({ cr: false, status: 'Draft', title: 'Zelle' }));
  assert.equal(r.status, 200); assert.equal(r.data.state, 'Draft');
  const draftId = r.data.id;
  // Compliance can open it and mark it reviewed, but can't edit it.
  assert.equal((await C.cora.put('/api/admin/training/' + draftId, lesson())).status, 403);
  assert.equal((await C.cora.get('/api/admin/training/' + draftId)).status, 200);
  assert.equal((await C.cora.post(`/api/admin/training/${draftId}/review`, { cr: true })).status, 200);
  assert.equal((await one('SELECT cr FROM training_lessons WHERE id=$1', [draftId])).cr, true);
  const mods = await C.cora.get('/api/mods');
  assert.ok(mods.data.perms.includes('training.review')); assert.ok(!mods.data.perms.includes('training.manage'));
  // Employees never see drafts.
  assert.equal((await C.eve.get('/api/training/' + draftId)).status, 404);
});

test('taking a lesson: no answer key up front, instant check, score, points and raffle entries once', async () => {
  const id = (await C.ada.post('/api/admin/training', lesson())).data.id;
  let r = await C.eve.get('/api/training');
  const card = r.data.lessons.find(x => x.id === id);
  assert.equal(card.state, 'Live'); assert.equal(card.done, null);
  r = await C.eve.get('/api/training/' + id);
  const qz = r.data.lesson.quiz;
  assert.equal(qz[0].a, undefined, 'answer key stays on the server');
  assert.equal(qz[1].notes, undefined);
  assert.equal(qz[2].pairs, undefined);
  assert.deepEqual(qz[2].right, ['Rewards', 'Volunteer']);
  assert.equal(r.data.lesson.facts.code, '66368');
  r = await C.eve.post(`/api/training/${id}/check`, { qi: 0, v: 0 });
  assert.equal(r.data.right, false); assert.equal(r.data.a, 1); assert.match(r.data.why, /right away/);
  r = await C.eve.post(`/api/training/${id}/check`, { qi: 1, v: 0 });
  assert.equal(r.data.right, true); assert.deepEqual(r.data.notes, ['Great call.', 'Not yet.']);
  // First try: 1 of 3 right = 33%, fail.
  r = await C.eve.post(`/api/training/${id}/submit`, { answers: { 0: 0, 1: 0, 2: [0, 1] } });
  assert.equal(r.data.score, 33); assert.equal(r.data.pass, false); assert.equal(r.data.missed.length, 2);
  assert.equal(r.data.missed[0].right, 'Turn it off in Card Hub');
  // Second try passes with 100, but it's not the first try: 1 entry, 1 point.
  r = await C.eve.post(`/api/training/${id}/submit`, { answers: { 0: 1, 1: 0, 2: [1, 0] } });
  assert.equal(r.data.score, 100); assert.equal(r.data.pass, true); assert.equal(r.data.award, true);
  assert.equal(r.data.points, 1); assert.equal(r.data.entries, 1); assert.equal(r.data.tries, 2);
  // Retaking after passing earns nothing more.
  r = await C.eve.post(`/api/training/${id}/submit`, { answers: { 0: 1, 1: 0, 2: [1, 0] } });
  assert.equal(r.data.award, false); assert.equal(r.data.already, true);
  // Perfect 100 on the first try earns 2 entries.
  r = await C.lou.post(`/api/training/${id}/submit`, { answers: { 0: 1, 1: 0, 2: [1, 0] } });
  assert.equal(r.data.entries, 2); assert.equal(r.data.perfect, true);
  // Points show in My points, and raffles can read the entries.
  r = await C.eve.get('/api/points');
  const line = r.data.lines.find(l => l.kind === 'training');
  assert.ok(line); assert.equal(line.points, 1); assert.equal(r.data.trainingPoints, 1);
  assert.equal(r.data.points, 1);
  const ent = await one(`SELECT sum(entries)::int AS n FROM training_raffle_entries`);
  assert.equal(ent.n, 3);
  r = await C.eve.get('/api/training');
  assert.equal(r.data.lessons.find(x => x.id === id).done.score, 100);
});

test('audience, closed lessons, questions, reports, reminders', async () => {
  const lub = (await one(`SELECT id FROM markets WHERE name='Lubbock'`)).id;
  const id = (await C.ada.post('/api/admin/training', lesson({ title: 'Lubbock only', aud: 'm:' + lub }))).data.id;
  assert.equal((await C.eve.get('/api/training/' + id)).status, 404, 'Permian Basin employee is not in the audience');
  assert.equal((await C.lou.get('/api/training/' + id)).status, 200);
  // A closed lesson (past its due date) can be taken, but earns nothing.
  const prev = addD(ON.slice(0, 7) + '-01', -1);
  const closed = (await C.ada.post('/api/admin/training', lesson({ title: 'Old one', month: prev.slice(0, 7), due: prev }))).data.id;
  let r = await C.eve.post(`/api/training/${closed}/submit`, { answers: { 0: 1, 1: 0, 2: [1, 0] } });
  assert.equal(r.data.pass, true); assert.equal(r.data.award, false); assert.equal(r.data.late, true); assert.equal(r.data.points, 0);
  // Ask a question; an admin answers it; it shows on the lesson.
  const card = (await C.eve.get('/api/training')).data.lessons.find(x => x.title === 'Card Hub').id;
  assert.equal((await C.eve.post(`/api/training/${card}/ask`, { q: 'Do travel plans work for business cards?' })).status, 200);
  const faq = (await C.ada.get('/api/admin/training/' + card)).data.faq;
  assert.equal(faq.length, 1);
  assert.equal((await C.ada.post(`/api/admin/training/${card}/faq/${faq[0].id}`, { a: 'Yes.' })).status, 200);
  r = await C.lou.get('/api/training/' + card);
  assert.equal(r.data.lesson.faq[0].a, 'Yes.');
  // Reports and the People grid.
  r = await C.ada.get('/api/admin/training/report/' + card);
  assert.equal(r.status, 200); assert.equal(r.data.done, 2); assert.equal(r.data.firstTry, 1);
  r = await C.ada.get('/api/admin/training/people?market=' + lub);
  assert.equal(r.status, 200); assert.ok(r.data.rows.every(p => p.market === 'Lubbock'));
  assert.equal((await C.cora.get('/api/admin/training/people')).status, 403);
  r = await C.ada.get('/api/admin/training/export.csv');
  assert.equal(r.status, 200); assert.match(r.data, /Card Hub status/);
  // Manual reminder only goes to people with something open.
  const ids = (await C.ada.get('/api/admin/training/people?market=' + lub)).data.rows.map(p => p.id);
  r = await C.ada.post('/api/admin/training/remind', { ids, msg: 'Hi {name}, finish {lessons} by {due}.' });
  assert.equal(r.status, 200); assert.equal(r.data.sent, 1, 'Lou still has the Lubbock lesson open');
  r = await C.ada.get('/api/admin/training/reminders');
  assert.equal(r.status, 200); assert.equal(r.data.log[0].what, 'Manual reminder');
  // Automatic reminders: the "goes live" notice goes out once per lesson.
  process.env.SEND_WINDOW = 'off';
  const n1 = await TR.sendScheduled(new Date(ON + 'T20:00:00Z'));
  const n2 = await TR.sendScheduled(new Date(ON + 'T20:00:00Z'));
  assert.ok(n1 >= 1); assert.equal(n2, 0);
  // Lessons someone finished can't be deleted.
  assert.equal((await C.ada.del('/api/admin/training/' + card)).status, 400);
});
