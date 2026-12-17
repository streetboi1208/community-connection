'use strict';
// Product Reviews: managers schedule reviews by cluster, owners answer the product questionnaire, approvers sign off,
// status bands (30/15/5 days, off track, late), automatic notices with the product development officer copied, and
// the next review scheduled on approval.
const test = require('node:test');
const assert = require('node:assert/strict');
if (!process.env.TEST_DATABASE_URL) { test('product reviews tests', { skip: 'TEST_DATABASE_URL not set' }, () => {}); return; }
process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
const { pool, one, many, q } = require('../src/db');
const { migrate } = require('../db/migrate');
const { createApp } = require('../src/server');
const { makeClient, addPerson } = require('./_client');
const PR = require('../src/modules/prodreviews');
const { today } = require('../src/util');

let base, server;
const Client = makeClient(() => base, { one, q });
const C = {}; const ids = {};
const plus = n => new Date(Date.parse(today() + 'T00:00:00Z') + n * 86400000).toISOString().slice(0, 10);

test.before(async () => {
  await migrate();
  await q('TRUNCATE prv_reviews, prv_managers, prv_mail, inbox, sessions, audit_log, employees RESTART IDENTITY CASCADE');
  await PR.seed(pool); // employees CASCADE empties the cluster and area tables too
  const db = { one };
  ids.ada = await addPerson(db, 'P-0', 'ada.admin', { roles: ['admin'] });
  ids.eddie = await addPerson(db, 'P-1', 'eddie.product', {});
  ids.own = await addPerson(db, 'P-2', 'own.er', {});
  ids.app = await addPerson(db, 'P-3', 'app.rover', {});
  ids.emp = await addPerson(db, 'P-4', 'emp.loyee', {});
  await q(`INSERT INTO settings (key, value) VALUES ('prv_copy_ids', $1) ON CONFLICT (key) DO UPDATE SET value=EXCLUDED.value`, [JSON.stringify([ids.eddie])]);
  server = createApp().listen(0); await new Promise(r => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
  for (const u of ['ada.admin', 'eddie.product', 'own.er', 'app.rover', 'emp.loyee']) C[u.split('.')[0]] = await new Client().login(u);
});
test.after(async () => { server.close(); await pool.end(); });

test('library seeds 7 clusters and 21 areas with questions', async () => {
  const cl = await many('SELECT key FROM prv_clusters ORDER BY sort');
  assert.equal(cl.length, 7);
  const ar = await many('SELECT key FROM prv_areas');
  assert.equal(ar.length, 21);
  assert.ok(PR.lib().byArea.d.length > 50);
});

test('bands by due date, off track and late', () => {
  const p = (pct) => ({ pct });
  const r = due => ({ status: 'open', due_on: plus(due) });
  assert.equal(PR.band(r(40), p(0)), 'upcoming');
  assert.equal(PR.band(r(30), p(0)), 'd30');
  assert.equal(PR.band(r(15), p(0.6)), 'd15');
  assert.equal(PR.band(r(15), p(0.2)), 'off_track');
  assert.equal(PR.band(r(5), p(0.9)), 'd5');
  assert.equal(PR.band(r(-1), p(1)), 'late');
  assert.equal(PR.band({ status: 'submitted', due_on: plus(10) }, p(0.2)), 'd15');
  assert.equal(PR.band({ status: 'approved', due_on: plus(-9) }, p(1)), 'done');
});

test('only managers schedule; Administrators add managers', async () => {
  assert.equal((await C.eddie.get('/api/prv/home')).status, 403);
  assert.equal((await C.eddie.post('/api/prv/reviews', { area_key: 'd', due_on: plus(20) })).status, 403);
  assert.equal((await C.emp.post('/api/prv/managers', { employee_id: ids.eddie })).status, 403);
  assert.equal((await C.ada.post('/api/prv/managers', { employee_id: ids.eddie })).status, 200);
  const h = await C.eddie.get('/api/prv/home');
  assert.equal(h.status, 200); assert.equal(h.data.canManage, true);
  assert.equal(h.data.clusters.length, 7);
  assert.deepEqual(h.data.copy.map(x => x.id), [ids.eddie]);
});

let rid;
test('owner and approver come from the area and cluster; owner cannot approve their own', async () => {
  assert.equal((await C.eddie.put('/api/prv/clusters/online-banking', { approver_id: ids.app })).status, 200);
  assert.equal((await C.eddie.put('/api/prv/areas/d', { owner_id: ids.own, cadence_months: 12 })).status, 200);
  const r = await C.eddie.post('/api/prv/reviews', { area_key: 'd', due_on: plus(12) });
  assert.equal(r.status, 200, JSON.stringify(r.data)); rid = r.data.id;
  const rv = await one('SELECT owner_id, approver_id, to_char(opens_on,\'YYYY-MM-DD\') AS o FROM prv_reviews WHERE id=$1', [rid]);
  assert.equal(rv.owner_id, ids.own); assert.equal(rv.approver_id, ids.app); assert.equal(rv.o, plus(-18));
  assert.equal((await C.eddie.post('/api/prv/reviews', { area_key: 'b', due_on: plus(60), owner_id: ids.app })).status, 400);
  // Everyone else can't see it.
  assert.equal((await C.emp.get('/api/prv/reviews/' + rid)).status, 404);
  assert.equal((await C.own.get('/api/prv/reviews/' + rid)).status, 200);
});

test('a late-made review gets only its most urgent notice; Eddie is copied; email waits', async () => {
  const n = await PR.notices();
  assert.ok(n >= 1);
  const mail = await many('SELECT employee_id, role, kind, subject, status FROM prv_mail WHERE review_id=$1 ORDER BY id', [rid]);
  assert.deepEqual(mail.map(m => m.kind), ['d15', 'd15', 'd15']);
  assert.deepEqual(mail.map(m => m.role).sort(), ['approver', 'copy', 'owner']);
  assert.ok(mail.every(m => m.status === 'pending'));
  assert.match(mail.find(m => m.role === 'copy').subject, /^Copy: Product review due in 12 days/);
  const notes = await many('SELECT kind, sent FROM prv_notices WHERE review_id=$1 ORDER BY kind', [rid]);
  assert.deepEqual(notes.filter(x => x.sent).map(x => x.kind), ['d15']);
  assert.deepEqual(notes.filter(x => !x.sent).map(x => x.kind).sort(), ['d30', 'open']);
  assert.equal(await PR.notices(), 0, 'not sent twice');
  const bell = await many('SELECT employee_id FROM inbox WHERE tag LIKE $1', [`prv:${rid}:%`]);
  assert.deepEqual(bell.map(b => b.employee_id).sort(), [ids.own, ids.app].sort());
  // Moving the due date starts the steps fresh.
  assert.equal((await C.eddie.put('/api/prv/reviews/' + rid, { due_on: plus(3) })).status, 200);
  await PR.notices();
  assert.ok(await one(`SELECT 1 FROM prv_mail WHERE review_id=$1 AND kind='d5'`, [rid]));
});

test('owner answers; choices checked; customer numbers refused; submit needs every answer', async () => {
  const d = (await C.own.get('/api/prv/reviews/' + rid)).data;
  assert.equal(d.can.edit, true); assert.equal(d.can.decide, false);
  const qs = d.questions;
  const single = qs.find(x => !x.n);
  assert.equal((await C.own.put(`/api/prv/reviews/${rid}/answers/${single.id}`, { c: single.c.slice(0, 2) })).status, 400);
  assert.equal((await C.own.put(`/api/prv/reviews/${rid}/answers/${single.id}`, { c: [single.c[0]], v: 'acct 123456789012' })).status, 400);
  assert.equal((await C.app.put(`/api/prv/reviews/${rid}/answers/${single.id}`, { c: [single.c[0]] })).status, 403);
  assert.equal((await C.own.put(`/api/prv/reviews/${rid}/answers/${single.id}`, { c: [single.c[0], 'Not a choice'] })).status, 200);
  assert.deepEqual((await one('SELECT choices FROM prv_answers WHERE review_id=$1 AND qid=$2', [rid, single.id])).choices, [single.c[0]]);
  let s = await C.own.post(`/api/prv/reviews/${rid}/submit`);
  assert.equal(s.status, 400); assert.match(s.data.error, /still need/);
  for (const [i, x] of qs.entries()) {
    const body = i % 3 === 0 ? { to: 'Digital Solutions' } : { c: [x.c[0]], fu: i === 1, fn: i === 1 ? 'Check with IT' : '' };
    const r = await C.own.put(`/api/prv/reviews/${rid}/answers/${x.id}`, body);
    assert.equal(r.status, 200, JSON.stringify(r.data));
  }
  s = await C.own.post(`/api/prv/reviews/${rid}/submit`);
  assert.equal(s.status, 200, JSON.stringify(s.data));
  assert.equal((await C.own.put(`/api/prv/reviews/${rid}/answers/${single.id}`, { c: [single.c[0]] })).status, 403);
  const m = await many(`SELECT employee_id, role FROM prv_mail WHERE review_id=$1 AND kind='submitted'`, [rid]);
  assert.deepEqual(m.map(x => x.role).sort(), ['approver', 'copy']);
});

test('approver signs off (not the owner); approval schedules next year', async () => {
  assert.equal((await C.own.post(`/api/prv/reviews/${rid}/decide`, { decision: 'approved' })).status, 403);
  assert.equal((await C.app.post(`/api/prv/reviews/${rid}/decide`, { decision: 'changes' })).status, 400, 'changes needs a note');
  const r = await C.app.post(`/api/prv/reviews/${rid}/decide`, { decision: 'approved', note: 'Looks right' });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.ok(r.data.next);
  const nx = await one(`SELECT to_char(due_on,'YYYY-MM-DD') AS due, owner_id, approver_id FROM prv_reviews WHERE id=$1`, [r.data.next]);
  assert.equal(nx.due, PR.addMonths(plus(3), 12)); assert.equal(nx.owner_id, ids.own);
  const h = (await C.eddie.get('/api/prv/home')).data;
  assert.equal(h.reviews.find(x => x.id === rid).band, 'done');
  assert.ok(h.reviews.find(x => x.id === rid).checklist.every(c => c.key === 'follow' || c.done));
  assert.ok(await one(`SELECT 1 FROM audit_log WHERE action='prodreview.approved'`));
});

test('plan a year by cluster month: last business day, skips areas already planned', async () => {
  const y = Number(today().slice(0, 4)) + 1;
  const r = await C.eddie.post('/api/prv/plan', { year: y, months: { 'online-banking': 3, cards: 4 } });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.made + r.data.skipped, 5);
  const again = await C.eddie.post('/api/prv/plan', { year: y, months: { 'online-banking': 3 } });
  assert.equal(again.data.made, 0);
  const due = await one(`SELECT to_char(due_on,'YYYY-MM-DD') AS d, extract(dow FROM due_on)::int AS w FROM prv_reviews WHERE area_key='c' AND extract(year FROM due_on)=$1`, [y]);
  assert.ok(due.d.startsWith(`${y}-04-`)); assert.ok(due.w >= 1 && due.w <= 5);
});

test('owners see only their own reviews on home; cancel stops waiting email', async () => {
  const h = await C.own.get('/api/prv/home');
  assert.equal(h.status, 200); assert.equal(h.data.canManage, false);
  assert.ok(h.data.reviews.every(x => x.owner_id === ids.own || x.approver_id === ids.own));
  const mods = (await C.own.get('/api/mods')).data.perms;
  assert.ok(mods.includes('prv.use')); assert.ok(!mods.includes('prv.manage'));
  const x = (await C.eddie.post('/api/prv/reviews', { area_key: 'w', due_on: plus(4) })).data.id;
  await PR.notices();
  assert.equal((await C.eddie.del('/api/prv/reviews/' + x)).status, 200);
  assert.equal((await one(`SELECT count(*)::int AS n FROM prv_mail WHERE review_id=$1 AND status='pending'`, [x])).n, 0);
});
