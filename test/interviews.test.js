'use strict';
// Voice interviews that fill The 601: question sets, testing mode, consent, follow-ups, drafts with the speaker as
// the source, the admin check, the Compliance step, practice runs, check-ins once live, and transcript deletion.
const test = require('node:test');
const assert = require('node:assert/strict');
if (process.env.TEST_DATABASE_URL) process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
const IV = require('../src/modules/interviews');

const RATE = /\bAPY\b|\bAPR\b|interest rate|\d\s?%/i;

test('question sets load from the file: every set has a key, short questions, nothing about rates or customers', () => {
  const sets = IV.fileSets();
  assert.ok(sets.length >= 19);
  assert.equal(new Set(sets.map(s => s.key)).size, sets.length, 'keys are unique');
  assert.equal(sets.filter(s => s.practice).length, 1);
  assert.ok(sets.filter(s => s.group === 'product').length >= 14, 'Product Book sets');
  for (const s of sets) {
    assert.ok(s.questions.length >= 2 && s.questions.length <= IV.LIMITS.questions, s.title);
    for (const x of s.questions) {
      assert.ok(x.q.length <= 300, x.q);
      assert.ok(!RATE.test(x.q + ' ' + (x.known || '')), 'no rates: ' + x.q);
      assert.ok(!/customer'?s name|account number/i.test(x.q), 'no customer details: ' + x.q);
    }
  }
});

test('account and Social Security numbers are masked; phone numbers and dates stay', () => {
  assert.equal(IV.mask('Account 1234567890 was it'), 'Account [number removed] was it');
  assert.equal(IV.mask('SSN 123-45-6789'), 'SSN [number removed]');
  assert.equal(IV.mask('Call (432) 262-1601 by 2026'), 'Call (432) 262-1601 by 2026');
});

if (!process.env.TEST_DATABASE_URL) { test('interview tests', { skip: 'TEST_DATABASE_URL not set' }, () => {}); return; }
process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
const { pool, one, many, q } = require('../src/db');
const { migrate } = require('../db/migrate');
const { createApp } = require('../src/server');
const H = require('../src/assistant');
const { makeClient, addPerson } = require('./_client');

let base, server, ids = {};
const Client = makeClient(() => base, { one, q });
const C = {};

// Fake AI: short answers are "thin" (one follow-up), drafts come back as one entry per answer.
const calls = [];
H._setClient(() => ({ messages: { create: async req => {
  calls.push(req);
  const text = req.messages[0].content;
  const out = /Main question:/.test(text)
    ? (/\(answer\) \S+( \S+){0,3}$/m.test(text) ? { thin: true, followup: 'Are there holiday exceptions?', ack: 'Got it.' } : { thin: false, followup: '', ack: 'That helps a lot.' })
    : { entries: [
      { section: 'Contact', title: 'Customer service hours', body: 'Customer service answers 8 to 5, Monday to Friday, at (432) 262-1601.', changes_often: true, unsure: false },
      { section: 'Products: Digital banking', title: 'Zelle limits', body: 'Zelle has a daily limit set by the Solutions team, and there is no fee.', changes_often: true, unsure: true },
      { section: 'Made up section', title: 'Holiday hours', body: 'Closed on federal holidays.', changes_often: false, unsure: false }
    ], left_out: ['A story about a specific customer'] };
  return { stop_reason: 'end_turn', content: [{ type: 'text', text: JSON.stringify(out) }], usage: { input_tokens: 1200, output_tokens: 200 } };
} } }));

test.before(async () => {
  await migrate();
  await q(`TRUNCATE sessions, audit_log, employees, interview_sessions, interview_ai_log, assistant_log RESTART IDENTITY CASCADE`);
  await q(`DELETE FROM the601_items WHERE section='Contact' AND title IN ('Customer service hours','Holiday hours')`);
  await require('../src/the601').seed(pool);
  await IV.seedSets(pool); // TRUNCATE employees ... CASCADE empties the sets (created_by)
  await q(`UPDATE settings SET value='false' WHERE key='interviews_live'`);
  ids.admin = await addPerson({ one }, 'I-1', 'ada.admin', { roles: ['admin'] });
  ids.mkt = await addPerson({ one }, 'I-2', 'mia.mkt', { roles: ['mkt'] });
  ids.comp = await addPerson({ one }, 'I-3', 'cy.comp', { roles: ['comp'] });
  ids.mgr = await addPerson({ one }, 'I-4', 'mo.mgr', {});
  ids.emp = await addPerson({ one }, 'I-5', 'eve.emp', {});
  await q('UPDATE employees SET manager_id=$1 WHERE id=$2', [ids.mgr, ids.emp]);
  process.env.ANTHROPIC_API_KEY = 'sk-test-not-real';
  server = createApp().listen(0); await new Promise(r => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
  for (const u of ['ada.admin', 'mia.mkt', 'cy.comp', 'mo.mgr', 'eve.emp']) C[u.split('.')[0]] = await new Client().login(u);
});
test.after(async () => { delete process.env.ANTHROPIC_API_KEY; server.close(); await pool.end(); });

const setId = async key => (await one('SELECT id FROM interview_sets WHERE key=$1', [key])).id;
const answerAll = async (cl, sid, say) => {
  let d = (await cl.get('/api/interviews/session/' + sid)).data;
  let n = 0;
  while (d.current && n++ < 40) { d = (await cl.post(`/api/interviews/session/${sid}/answer`, { turn_id: d.current.id, answer: say(d.current) })).data; }
  return d;
};

test('sets are seeded once by key and admin edits are kept', async () => {
  const n = (await one('SELECT count(*)::int AS n FROM interview_sets')).n;
  assert.equal(n, IV.fileSets().length);
  await q(`UPDATE interview_sets SET title='Edited' WHERE key='mgr-branch'`);
  assert.equal(await IV.seedSets(pool), 0);
  assert.equal((await one(`SELECT title FROM interview_sets WHERE key='mgr-branch'`)).title, 'Edited');
});

test('testing mode: managers see nothing; interviewers pick the manager and must confirm consent', async () => {
  const m = (await C.mo.get('/api/mods')).data.perms;
  assert.ok(!m.includes('interview.take'), 'manager has no access while testing');
  assert.equal((await C.mo.post('/api/interviews/start', { set_id: await setId('mgr-service-hours'), consent: true })).status, 403);
  assert.ok((await C.mia.get('/api/mods')).data.perms.includes('interview.run'));
  const people = (await C.mia.get('/api/admin/interviews/people')).data.people;
  assert.equal(people[0].id, ids.mgr, 'managers are listed first');
  assert.equal((await C.eve.get('/api/admin/interviews/people')).status, 403);
  const noConsent = await C.mia.post('/api/interviews/start', { set_id: await setId('mgr-service-hours'), speaker_id: ids.mgr });
  assert.equal(noConsent.status, 400);
  assert.equal((await C.mia.post('/api/admin/interviews/invite', { set_id: await setId('mgr-service-hours'), employee_id: ids.mgr })).status, 400, 'no check-ins while testing');
});

let sid;
test('an interview: thin answers get a follow-up, finishing writes drafts credited to the speaker', async () => {
  const r = await C.mia.post('/api/interviews/start', { set_id: await setId('mgr-service-hours'), speaker_id: ids.mgr, consent: true });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  sid = r.data.session.id;
  assert.equal(r.data.session.speaker, 'mo Tester');
  assert.equal(r.data.current.qn, 0);
  // Short first answer: one follow-up on the same question.
  let d = (await C.mia.post(`/api/interviews/session/${sid}/answer`, { turn_id: r.data.current.id, answer: '8 to 5' })).data;
  assert.equal(d.current.kind, 'followup');
  assert.equal(d.current.qn, 0);
  assert.equal(d.current.prompt, 'Are there holiday exceptions?');
  // Answering the wrong (old) turn is refused.
  assert.equal((await C.mia.post(`/api/interviews/session/${sid}/answer`, { turn_id: r.data.current.id, answer: 'again' })).status, 409);
  d = await answerAll(C.mia, sid, () => 'We close on federal holidays and at noon on Christmas Eve, and customers can call (432) 262-1601 with account 123456789012 details.');
  assert.equal(d.current, null);
  const turns = await many('SELECT answer FROM interview_turns WHERE session_id=$1 AND answer IS NOT NULL', [sid]);
  assert.ok(turns.every(t => !/123456789012/.test(t.answer)), 'account numbers never saved');
  // Someone else can't answer it; the manager can't either (it's the interviewer's session) - but it's theirs to view? No: 404.
  assert.equal((await C.eve.post(`/api/interviews/session/${sid}/answer`, { answer: 'x' })).status, 404);
  const f = await C.mia.post(`/api/interviews/session/${sid}/finish`);
  assert.equal(f.status, 200, JSON.stringify(f.data));
  assert.equal(f.data.session.status, 'done');
  assert.equal(f.data.drafts.length, 3);
  const drafts = await many('SELECT * FROM interview_drafts WHERE session_id=$1 ORDER BY sort', [sid]);
  assert.equal(drafts[2].section, IV.DRAFT_SECTION, 'unknown sections go to the holding place');
  assert.equal(drafts[0].needs_compliance, false);
  assert.equal(drafts[1].needs_compliance, true, 'products and fee words go to Compliance');
  assert.equal(drafts[1].unsure, true);
  const spend = await one('SELECT count(*)::int AS n, sum(cost_usd)::float AS usd FROM interview_ai_log WHERE session_id=$1', [sid]);
  assert.ok(spend.n >= 3 && spend.usd > 0);
  assert.ok((await H.monthSpend()).usd >= spend.usd - 1e-9, 'shares Ledger\'s monthly cap');
  assert.ok(calls.every(c => c.model === 'claude-haiku-5-5'));
});

test('the admin check: testing mode adds items as "Not settled yet" with the source; Compliance signs off on money items', async () => {
  const drafts = await many('SELECT id FROM interview_drafts WHERE session_id=$1 ORDER BY sort', [sid]);
  // Compliance can't do the admin check; employees can't see the queue.
  assert.equal((await C.cy.post(`/api/admin/interviews/drafts/${drafts[0].id}/approve`)).status, 403);
  assert.equal((await C.eve.get('/api/admin/interviews')).status, 403);
  const a = await C.mia.post(`/api/admin/interviews/drafts/${drafts[0].id}/approve`);
  assert.equal(a.status, 200, JSON.stringify(a.data));
  const item = await one('SELECT * FROM the601_items WHERE id=$1', [a.data.the601_id]);
  assert.equal(item.status, 'unsettled', 'testing mode keeps it out of Ledger and games');
  assert.match(item.note, /^Source: mo Tester, voice interview on .+, interviewed by mia Tester\. Added while interviews were in testing\.$/);
  // Holding-place section must be changed first.
  assert.equal((await C.mia.post(`/api/admin/interviews/drafts/${drafts[2].id}/approve`)).status, 400);
  assert.equal((await C.mia.put(`/api/admin/interviews/drafts/${drafts[2].id}`, { section: 'Contact', title: 'Holiday hours', body: 'Closed on federal holidays.' })).status, 200);
  // Rates are refused even in an edit.
  assert.equal((await C.mia.put(`/api/admin/interviews/drafts/${drafts[2].id}`, { section: 'Contact', title: 'x', body: 'Savings pays 4.1% APY' })).status, 400);
  assert.equal((await C.mia.post(`/api/admin/interviews/drafts/${drafts[2].id}/approve`)).data.status, 'published');
  // Money item: admin check, then Compliance.
  const m = await C.mia.post(`/api/admin/interviews/drafts/${drafts[1].id}/approve`);
  assert.equal(m.data.status, 'compliance');
  assert.equal((await C.mia.post(`/api/admin/interviews/drafts/${drafts[1].id}/compliance`)).status, 403);
  const c = await C.cy.post(`/api/admin/interviews/drafts/${drafts[1].id}/compliance`);
  assert.equal(c.data.status, 'published');
  const p = await one('SELECT internal, section FROM the601_items WHERE id=$1', [c.data.the601_id]);
  assert.equal(p.internal, true, 'product library items stay internal');
  // Done drafts can't be rejected or published again; the interview can't be thrown away now.
  assert.equal((await C.mia.post(`/api/admin/interviews/drafts/${drafts[1].id}/reject`, {})).status, 400);
  assert.equal((await C.mia.post(`/api/interviews/session/${sid}/discard`)).status, 400);
  const tr = await C.cy.get('/api/admin/interviews/session/' + sid);
  assert.equal(tr.status, 200);
  assert.ok(tr.data.turns.length >= 6);
  assert.deepEqual(tr.data.session.leftOut, ['A story about a specific customer']);
});

test('practice runs never reach The 601, and throwing one away deletes the words', async () => {
  const r = await C.ada.post('/api/interviews/start', { set_id: await setId('practice'), consent: true });
  const id = r.data.session.id;
  assert.equal(r.data.session.practice, true);
  await answerAll(C.ada, id, () => 'I lead the whole bank and love the people here, every single day of the week.');
  await C.ada.post(`/api/interviews/session/${id}/finish`);
  const d = await one('SELECT id FROM interview_drafts WHERE session_id=$1 LIMIT 1', [id]);
  assert.equal((await C.ada.put(`/api/admin/interviews/drafts/${d.id}`, { section: 'Contact', title: 'Practice', body: 'Practice.' })).status, 200);
  assert.equal((await C.ada.post(`/api/admin/interviews/drafts/${d.id}/approve`)).status, 400);
  assert.equal((await C.ada.post(`/api/interviews/session/${id}/discard`)).status, 200);
  assert.equal((await one('SELECT count(*)::int AS n FROM interview_turns WHERE session_id=$1', [id])).n, 0);
  assert.equal((await one('SELECT count(*)::int AS n FROM interview_drafts WHERE session_id=$1', [id])).n, 0);
});

test('without the AI: one simple follow-up for a short answer, and one draft per question', async () => {
  delete process.env.ANTHROPIC_API_KEY;
  try {
    const r = await C.mia.post('/api/interviews/start', { set_id: await setId('pb-marketing'), speaker_id: ids.emp, consent: true });
    const id = r.data.session.id;
    let d = (await C.mia.post(`/api/interviews/session/${id}/answer`, { turn_id: r.data.current.id, answer: 'Yes' })).data;
    assert.equal(d.current.kind, 'followup');
    d = (await C.mia.post(`/api/interviews/session/${id}/answer`, { turn_id: d.current.id, answer: 'Short again' })).data;
    assert.equal(d.current.kind, 'question', 'only one simple follow-up');
    d = (await C.mia.post(`/api/interviews/session/${id}/answer`, { turn_id: d.current.id, skip: true })).data;
    const f = await C.mia.post(`/api/interviews/session/${id}/finish`);
    assert.equal(f.data.drafts.length, 1);
    assert.equal(f.data.drafts[0].title, 'Q2 SMART');
    assert.equal(f.data.drafts[0].body, 'Yes Short again');
  } finally { process.env.ANTHROPIC_API_KEY = 'sk-test-not-real'; }
});

test('turning it live: only Administrators switch it; then managers answer check-ins on their own phones', async () => {
  assert.equal((await C.mia.put('/api/admin/interviews/live', { live: true })).status, 403);
  assert.equal((await C.ada.put('/api/admin/interviews/live', { live: true })).status, 200);
  try {
    assert.ok((await C.mo.get('/api/mods')).data.perms.includes('interview.take'), 'managers can answer once live');
    assert.ok(!(await C.eve.get('/api/mods')).data.perms.includes('interview.take'));
    const inv = await C.mia.post('/api/admin/interviews/invite', { set_id: await setId('mgr-department'), employee_id: ids.emp });
    assert.equal(inv.status, 200, JSON.stringify(inv.data));
    assert.ok((await C.eve.get('/api/mods')).data.perms.includes('interview.take'), 'an assigned check-in opens it');
    const mine = (await C.eve.get('/api/interviews')).data;
    assert.equal(mine.invites.length, 1);
    assert.equal((await C.eve.post('/api/interviews/start', { session_id: inv.data.id })).status, 400, 'consent first');
    const s = await C.eve.post('/api/interviews/start', { session_id: inv.data.id, consent: true });
    assert.equal(s.status, 200);
    assert.equal(s.data.session.runBy, null);
  } finally { await C.ada.put('/api/admin/interviews/live', { live: false }); }
});

test('transcripts are deleted 90 days on, once nothing is waiting; the 601 source line stays', async () => {
  await q(`UPDATE interview_sessions SET finished_at=now() - interval '100 days' WHERE id=$1`, [sid]);
  assert.ok(await IV.purge() >= 1);
  assert.equal((await one('SELECT count(*)::int AS n FROM interview_turns WHERE session_id=$1', [sid])).n, 0);
  assert.ok((await one('SELECT transcript_deleted_at FROM interview_sessions WHERE id=$1', [sid])).transcript_deleted_at);
  assert.ok((await one(`SELECT count(*)::int AS n FROM the601_items WHERE note LIKE 'Source: mo Tester%'`)).n >= 3);
});
