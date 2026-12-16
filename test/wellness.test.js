'use strict';
// Money Power Sessions: five draft sessions in Training (Compliance gate), branded worksheets, "Send to me" to any
// address (encrypted, logged, daily cap, download fallback while email is off), and the Administrator usage report.
const test = require('node:test');
const assert = require('node:assert/strict');
if (process.env.TEST_DATABASE_URL) process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
const WM = require('../src/wellness-materials');
const W = require('../src/modules/wellness');

test('every worksheet builds: fillable PDFs with the disclaimer, and an Excel budget with formulas', async () => {
  for (const k of WM.KEYS) {
    const f = await WM.build(k);
    assert.ok(f.data.length > 2000, k);
    if (WM.MATERIALS[k].type === 'pdf') {
      assert.equal(f.data.subarray(0, 5).toString(), '%PDF-', k);
      assert.match(f.data.toString('latin1'), /\/AcroForm/, `${k} has fillable fields`);
    } else {
      assert.equal(f.data.readUInt32LE(0), 0x04034b50, 'xlsx is a zip');
      const s = f.data.toString('utf8');
      assert.match(s, /xl\/worksheets\/sheet1\.xml/);
      assert.match(s, /<f>SUM\(B\d+:B\d+\)<\/f>/);
    }
  }
  // Every session's materials exist, and every quiz answer is in range.
  for (const s of W.SESSIONS) {
    s.kits.forEach(k => assert.ok(WM.MATERIALS[k], k));
    s.quiz.forEach(qq => { if (qq.c) assert.ok(qq.a >= 0 && qq.a < qq.c.length, s.title); });
  }
  assert.ok(W.EMAIL.test('jane.doe+cnb@gmail.com'));
  assert.ok(!W.EMAIL.test('a@b'));
  assert.ok(!W.EMAIL.test('a@b.com, c@d.com'));
});

if (!process.env.TEST_DATABASE_URL) {
  test('Money Power Sessions API tests', { skip: 'TEST_DATABASE_URL not set' }, () => {});
  return;
}
const { pool, one, q } = require('../src/db');
const { migrate } = require('../db/migrate');
const { createApp } = require('../src/server');
const mail = require('../src/mail');
const pii = require('../src/pii');
const { today } = require('../src/util');
const { makeClient, addPerson } = require('./_client');

let base, server;
const Client = makeClient(() => base, { one, q });
const C = {}; const id = {};
const MAIL_KEYS = ['MAIL_PROVIDER', 'MAIL_LIVE', 'POSTMARK_SERVER_TOKEN', 'PUBLIC_BASE_URL'];
const sent = [];

test.before(async () => {
  MAIL_KEYS.forEach(k => delete process.env[k]);
  await migrate();
  // Start from a clean course: remove lessons and the "already added" flag, then add the five sessions again.
  await q('TRUNCATE training_lessons, wellness_events, sessions, audit_log, employees RESTART IDENTITY CASCADE');
  await q(`DELETE FROM settings WHERE key='wellness_seeded'`);
  await W.migrate(pool);
  const db = { one };
  id.ada = await addPerson(db, 'W-1', 'ada.admin', { roles: ['admin'] });
  id.cora = await addPerson(db, 'W-2', 'cora.comp', { roles: ['comp'] });
  id.eve = await addPerson(db, 'W-3', 'eve.emp', {});
  await q('UPDATE employees SET work_email=$2 WHERE id=$1', [id.eve, pii.encrypt('eve.tester@cnbtx.com')]);
  server = createApp().listen(0); await new Promise(r => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
  for (const u of ['ada.admin', 'cora.comp', 'eve.emp']) C[u.split('.')[0]] = await new Client().login(u);
  mail._setFetch(async (url, opt) => { sent.push({ url, body: JSON.parse(opt.body) }); return { ok: true, status: 200, json: async () => ({ ErrorCode: 0, MessageID: 'pm-' + sent.length }) }; });
});
test.after(async () => { MAIL_KEYS.forEach(k => delete process.env[k]); server.close(); await pool.end(); });

test('five sessions are added once as drafts that Training will not publish without Compliance', async () => {
  const ls = (await C.ada.get('/api/admin/training')).data.lessons;
  assert.equal(ls.length, 5);
  assert.ok(ls.every(t => t.state === 'Draft' && !t.cr && t.type === 'Financial wellness'));
  await W.migrate(pool); // runs on every start
  assert.equal((await one(`SELECT count(*)::int AS n FROM training_lessons WHERE course='money'`)).n, 5);
  // Employees see nothing yet; admins and Compliance see the drafts.
  assert.equal((await C.eve.get('/api/wellness')).data.sessions.length, 0);
  assert.equal((await C.eve.get('/api/wellness')).data.materials.length, 0);
  assert.equal((await C.cora.get('/api/wellness')).data.sessions.length, 5);
  // Publishing without the Compliance box is refused by Training.
  const t = (await C.ada.get(`/api/admin/training/${ls[ls.length - 1].id}`)).data.lesson;
  const body = { ...t, month: today().slice(0, 7), due: '2099-12-31', status: 'Published', cr: false };
  const r = await C.ada.put(`/api/admin/training/${t.id}`, body);
  assert.equal(r.status, 400); assert.match(r.data.error, /Compliance review/);
  assert.equal((await C.ada.put(`/api/admin/training/${t.id}`, { ...body, cr: true })).status, 200);
  id.s1 = t.id;
});

test('employees open a live session, download its worksheets, and pass it for points like any lesson', async () => {
  const w = (await C.eve.get('/api/wellness')).data;
  assert.equal(w.sessions.length, 1);
  assert.equal(w.email.on, false);
  assert.match(w.email.work, /^e•••@cnbtx\.com$/);
  assert.deepEqual(w.materials.map(m => m.key).sort(), ['budget-worksheet', 'spending-tracker']);
  const o = await C.eve.post(`/api/wellness/open/${id.s1}`);
  assert.equal(o.data.ok, true); assert.equal(o.data.kits.length, 2);
  await C.eve.post(`/api/wellness/open/${id.s1}`); // same day: counted once
  assert.equal((await one(`SELECT count(*)::int AS n FROM wellness_events WHERE kind='open'`)).n, 1);
  const d = await fetch(`${base}/api/wellness/materials/spending-tracker?lesson=${id.s1}`, { headers: { cookie: C.eve.cookie } });
  assert.equal(d.status, 200); assert.equal(d.headers.get('content-type'), 'application/pdf');
  assert.equal((await C.eve.get('/api/wellness/materials/loan-comparison')).status, 404, 'a worksheet from a session that is not open yet');
  // The quiz is the regular Training quiz.
  const L = (await C.eve.get(`/api/training/${id.s1}`)).data.lesson;
  const key = W.SESSIONS.find(s => s.title === L.title).quiz;
  const answers = {}; key.forEach((qq, i) => { answers[i] = qq.kind === 'match' ? [...Array(qq.pairs.length).keys()].map(j => require('../src/modules/training').matchKey(qq)[j]) : qq.a; });
  const s = (await C.eve.post(`/api/training/${id.s1}/submit`, { answers })).data;
  assert.equal(s.score, 100); assert.equal(s.award, true); assert.equal(s.points, 1);
});

test('Send to me: download fallback while email is off, any address once on, encrypted log, daily cap', async () => {
  let r = await C.eve.post('/api/wellness/send', { materials: ['budget-worksheet'], to: 'eve.home@example.com', lesson: id.s1 });
  assert.equal(r.status, 200); assert.equal(r.data.sent, false); assert.equal(r.data.status, 'not_on');
  assert.equal(sent.length, 0);
  assert.equal((await C.eve.post('/api/wellness/send', { materials: ['budget-worksheet'], to: 'not an email' })).status, 400);
  assert.equal((await C.eve.post('/api/wellness/send', { materials: ['loan-comparison'], to: 'eve.home@example.com' })).status, 400, 'not open to her yet');
  Object.assign(process.env, { MAIL_PROVIDER: 'postmark', POSTMARK_SERVER_TOKEN: 'pm-token', MAIL_LIVE: 'true', PUBLIC_BASE_URL: 'https://wearecnb.test' });
  r = await C.eve.post('/api/wellness/send', { materials: ['budget-worksheet', 'spending-tracker'], to: 'Eve.Home@Example.com', lesson: id.s1 });
  assert.equal(r.status, 200, JSON.stringify(r.data)); assert.equal(r.data.sent, true);
  assert.equal(sent.length, 1);
  assert.equal(sent[0].body.To, 'Eve.Home@Example.com');
  assert.equal(sent[0].body.Attachments.length, 2);
  assert.ok(sent[0].body.Attachments.every(a => a.ContentType === 'application/pdf'));
  assert.match(sent[0].body.TextBody, /not financial, legal or tax advice/);
  r = await C.eve.post('/api/wellness/send', { materials: ['spending-tracker'], to: 'work' });
  assert.equal(r.data.sent, true); assert.equal(sent[1].body.To, 'eve.tester@cnbtx.com');
  const rows = await q(`SELECT to_email, to_kind, status FROM wellness_events WHERE kind='email' ORDER BY id`);
  assert.equal(rows.rows.length, 3);
  assert.deepEqual(rows.rows.map(x => x.to_kind), ['other', 'other', 'work']);
  if (pii.enabled()) assert.ok(rows.rows.every(x => x.to_email.startsWith('enc1:')), 'addresses are encrypted');
  for (let i = 0; i < 3; i++) assert.equal((await C.eve.post('/api/wellness/send', { materials: ['spending-tracker'], to: 'work' })).status, 200);
  r = await C.eve.post('/api/wellness/send', { materials: ['spending-tracker'], to: 'work' });
  assert.equal(r.status, 429, 'five a day');
});

test('usage report: Administrators only, shows addresses, and every view and export is audited', async () => {
  assert.equal((await C.eve.get('/api/admin/wellness')).status, 403);
  assert.equal((await C.cora.get('/api/admin/wellness')).status, 403);
  const r = (await C.ada.get('/api/admin/wellness')).data;
  assert.equal(r.totals.people, 1);
  assert.equal(r.totals.completions, 1);
  assert.equal(r.totals.downloads, 1);
  assert.equal(r.totals.emails, 5);
  assert.equal(r.totals.addresses, 2, 'case-insensitive: one personal + one work address');
  const s1 = r.sessions.find(s => s.id === id.s1);
  assert.deepEqual([s1.opened, s1.completed, s1.downloads], [1, 1, 1]);
  const em = r.rows.filter(x => x.action === 'Emailed');
  assert.ok(em.some(x => x.to === 'Eve.Home@Example.com' && x.toKind === 'Other address' && x.status === 'Sent'));
  assert.ok(em.some(x => /not turned on/.test(x.status)));
  const csv = await fetch(`${base}/api/admin/wellness/export.csv`, { headers: { cookie: C.ada.cookie } });
  assert.match(await csv.text(), /Eve\.Home@Example\.com/);
  const a = await q(`SELECT action FROM audit_log WHERE action LIKE 'wellness.report.%' ORDER BY id`);
  assert.deepEqual(a.rows.map(x => x.action), ['wellness.report.view', 'wellness.report.export']);
  assert.ok((await C.ada.get('/api/mods')).data.perms.includes('wellness.report'));
});
