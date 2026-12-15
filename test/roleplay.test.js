'use strict';
// Practice Conversations: role-based paths, sign-offs before publish, approved-steps-only scoring, points once, shared AI cap.
const test = require('node:test');
const assert = require('node:assert/strict');
if (process.env.TEST_DATABASE_URL) process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
const RP = require('../src/modules/roleplay');

const STEPS = [{ t: 'Greet', coach: 'be kind', crit: false }, { t: 'Route to Card Services', coach: 'main goal', crit: true }];
const NEVER = [{ t: 'Ask for the PIN', coach: 'never' }];
const EMP = "Hi John, I'm sorry that happened. Let me connect you with Card Services.";

test('scoring uses only approved steps, needs real quotes, and blocks on must-do or never-do', () => {
  let g = RP.score(STEPS, NEVER, { steps: [{ id: 'S1', result: 'met', quote: "I'm sorry that happened" }, { id: 'S2', result: 'met', quote: 'connect you with Card Services' }], never: [{ id: 'N1', violated: false, quote: '' }] }, EMP, 80);
  assert.equal(g.score, 100); assert.equal(g.passed, true);
  // A "met" with a quote the employee never said counts as partly.
  g = RP.score(STEPS, NEVER, { steps: [{ id: 'S1', result: 'met', quote: 'Welcome to CNB, valued customer' }, { id: 'S2', result: 'met', quote: 'Card Services' }], never: [] }, EMP, 80);
  assert.equal(g.steps[0].result, 'partly'); assert.equal(g.score, 75); assert.equal(g.passed, false);
  // Missing a must-do step fails even with a high score elsewhere; unknown ids from the model are ignored.
  g = RP.score(STEPS, NEVER, { steps: [{ id: 'S1', result: 'met', quote: 'sorry that happened' }, { id: 'S9', result: 'met', quote: 'x' }], never: [] }, EMP, 40);
  assert.equal(g.steps[1].result, 'missed'); assert.deepEqual(g.critMissed, ['Route to Card Services']); assert.equal(g.passed, false);
  // A never-do item only counts with a real quote.
  g = RP.score(STEPS, NEVER, { steps: [{ id: 'S1', result: 'met', quote: 'sorry that happened' }, { id: 'S2', result: 'met', quote: 'Card Services' }], never: [{ id: 'N1', violated: true, quote: 'what is your PIN' }] }, EMP, 80);
  assert.equal(g.never[0].violated, false);
  g = RP.score(STEPS, NEVER, { steps: [{ id: 'S1', result: 'met', quote: 'sorry that happened' }, { id: 'S2', result: 'met', quote: 'Card Services' }], never: [{ id: 'N1', violated: true, quote: 'what is your PIN' }] }, EMP + ' What is your PIN?', 80);
  assert.equal(g.never[0].violated, true); assert.equal(g.passed, false);
  // Model gave nothing usable: everything missed.
  assert.equal(RP.score(STEPS, NEVER, null, EMP, 80).score, 0);
});

test('sample scenario is clearly marked and the persona rules forbid coaching and numbers', () => {
  const s = RP.sampleScenario();
  assert.ok([...s.general, ...s.dept].every(x => /needs Card Services validation/.test(x.note)));
  assert.ok(s.dept.some(x => /write the exact step here/.test(x.t)), 'has a placeholder Card Services must fill in');
  const rules = RP.personaRules({ persona: s.persona }, 'general');
  assert.match(rules, /never coach/i); assert.match(rules, /Never give digits/);
  assert.doesNotMatch(rules, /Temporarily blocked/, 'the screen is only for the department path');
  assert.match(RP.personaRules({ persona: s.persona }, 'dept'), /Temporarily blocked/);
  assert.equal(RP.contentKey({ title: 'a', persona: { b: 1, a: 2 }, general: [], dept: [], never: [] }), RP.contentKey({ title: 'a', persona: { a: 2, b: 1 }, general: [], dept: [], never: [] }));
});

if (!process.env.TEST_DATABASE_URL) {
  test('practice conversation API tests', { skip: 'TEST_DATABASE_URL not set' }, () => {});
  return;
}
const { pool, one, q } = require('../src/db');
const { migrate } = require('../db/migrate');
const { createApp } = require('../src/server');
const H = require('../src/assistant');
const { makeClient, addPerson } = require('./_client');

let base, server, sid, cardDept, CARA, CORA;
const Client = makeClient(() => base, { one, q });
const C = {};
const calls = [];
let persona = () => ({ reply: 'Okay, thanks. Who do I talk to?', ended: false });
let grade = () => ({ steps: [{ id: 'S1', result: 'met', quote: "I'm sorry" }, { id: 'S2', result: 'met', quote: 'what happened at the pump' }, { id: 'S3', result: 'met', quote: 'transfer you to Card Services' },
  { id: 'S4', result: 'met', quote: 'verify who you are' }, { id: 'S5', result: 'met', quote: 'Anything else' }], never: [{ id: 'N1', violated: false, quote: '' }, { id: 'N2', violated: false, quote: '' }, { id: 'N3', violated: false, quote: '' }] });
RP._setClient(() => ({ messages: { create: async req => {
  calls.push(req);
  const isGrade = /APPROVED STEPS/.test(JSON.stringify(req.messages));
  const out = isGrade ? grade(req) : persona(req);
  return { stop_reason: 'end_turn', content: [{ type: 'text', text: JSON.stringify(out) }], usage: { input_tokens: 2000, output_tokens: 100 } };
} } }));

test.before(async () => {
  process.env.ANTHROPIC_API_KEY = 'test-key';
  await migrate();
  await q('TRUNCATE roleplay_scenarios, roleplay_sessions, roleplay_completions, assistant_log, sessions, audit_log, employees RESTART IDENTITY CASCADE');
  await q(`DELETE FROM settings WHERE key LIKE 'assistant_%'`);
  cardDept = (await one(`INSERT INTO departments (name) VALUES ('Card Services') ON CONFLICT (name) DO UPDATE SET name=EXCLUDED.name RETURNING id`)).id;
  await migrate(); // seeds the sample again after the truncate
  const db = { one };
  await addPerson(db, 'R-1', 'ada.admin', { roles: ['admin'] });
  await addPerson(db, 'R-2', 'cora.comp', { roles: ['comp'] });
  await addPerson(db, 'R-3', 'eve.emp', {});
  const cara = await addPerson(db, 'R-4', 'cara.card', {}); CARA = cara;
  CORA = (await one(`SELECT id FROM employees WHERE username='cora.comp'`)).id;
  await q('UPDATE employees SET department_id=$1 WHERE id=$2', [cardDept, cara]);
  server = createApp().listen(0); await new Promise(r => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
  for (const u of ['ada.admin', 'cora.comp', 'eve.emp', 'cara.card']) C[u.split('.')[0]] = await new Client().login(u);
  sid = (await one(`SELECT id FROM roleplay_scenarios WHERE skey='sample-debit-declined'`)).id;
});
test.after(async () => { server.close(); await pool.end(); });

test('the sample is a draft that needs department validation; employees cannot see it', async () => {
  const a = (await C.ada.get('/api/admin/roleplay')).data;
  const s = a.scenarios.find(x => x.id === sid);
  assert.equal(s.status, 'Draft'); assert.equal(s.needsDept, true); assert.equal(s.sample, true);
  assert.ok(s.blockers.includes('Department validation') && s.blockers.includes('Compliance review'));
  assert.equal(s.dept_id, cardDept, 'owner picked from a department named like "card"');
  assert.deepEqual((await C.eve.get('/api/roleplay')).data.scenarios, []);
  // Admins and Compliance see the draft on the employee page as a preview; trying it is practice only.
  const pv = (await C.ada.get('/api/roleplay')).data.scenarios;
  assert.equal(pv.length, 1); assert.equal(pv[0].draft, true); assert.equal(pv[0].needsDept, true);
  assert.equal((await C.cora.get('/api/roleplay')).data.scenarios[0].draft, true);
  const tryIt = (await C.ada.post(`/api/roleplay/${sid}/start`, { path: 'dept' })).data;
  assert.equal(tryIt.practice, true); assert.match(tryIt.screen, /Temporarily blocked/);
  assert.equal((await C.eve.post(`/api/roleplay/${sid}/start`)).status, 404);
  assert.equal((await C.eve.get('/api/admin/roleplay')).status, 403);
  // Publish is blocked; the placeholder step has to be replaced before validation; only Compliance can review.
  assert.equal((await C.ada.post(`/api/admin/roleplay/${sid}/publish`)).status, 400);
  // The reviewer is picked from the employee list and signs off in their own account; a placeholder step can't be approved.
  assert.equal((await C.ada.post(`/api/admin/roleplay/${sid}/validate`, { reviewer_id: CARA })).status, 200);
  const mine = (await C.cara.get('/api/reviews')).data;
  assert.equal(mine.todo.length, 1); assert.match(mine.todo[0].title, /Debit Card/);
  const rid = mine.todo[0].id;
  assert.equal((await C.eve.get(`/api/reviews/${rid}`)).status, 404, 'only the assigned reviewer');
  const view = (await C.cara.get(`/api/reviews/${rid}`)).data.view;
  assert.ok(view.dept_steps.length && view.persona.opening);
  assert.match((await C.cara.post(`/api/reviews/${rid}/decide`, { decision: 'approved' })).data.error, /placeholder/);
  assert.equal((await C.cara.post(`/api/reviews/${rid}/decide`, { decision: 'changes' })).status, 400, 'a note is required');
  assert.equal((await C.cara.post(`/api/reviews/${rid}/decide`, { decision: 'changes', note: 'Step 5: keep the card blocked and reissue.' })).status, 200);
  assert.equal((await C.cara.get('/api/reviews')).data.done[0].status, 'changes');
  assert.ok((await one(`SELECT 1 FROM inbox WHERE employee_id=$1 AND title LIKE 'Review requested%'`, [CARA])), 'reviewer got a notification');
  assert.equal((await C.ada.post(`/api/admin/roleplay/${sid}/compliance`, { ok: true })).status, 403);
  assert.equal((await C.ada.post(`/api/admin/roleplay/${sid}/compliance-assign`, { reviewer_id: CARA })).status, 400, 'Compliance reviews need the Compliance role');
  assert.equal((await C.eve.get('/api/admin/reviews/people')).status, 403);
  assert.ok((await C.ada.get('/api/admin/reviews/people')).data.people.some(p => p.id === CARA && p.department === 'Card Services'));
});

test('fictional only: real-looking numbers are refused in a scenario', async () => {
  const s = (await C.ada.get(`/api/admin/roleplay/${sid}`)).data.scenario;
  const r = await C.ada.put(`/api/admin/roleplay/${sid}`, { ...s, persona: { ...s.persona, knows: 'Card 4111 1111 1111 1111' } });
  assert.equal(r.status, 400); assert.match(r.data.error, /fictional/);
});

test('validate, review, publish; department staff get the department path, others the routing path', async () => {
  const s = (await C.ada.get(`/api/admin/roleplay/${sid}`)).data.scenario;
  const dept = s.dept.map(x => (/write the exact step here/.test(x.t) ? { ...x, t: 'Keep the card blocked and order a replacement card (per Card Services).' } : x));
  assert.equal((await C.ada.put(`/api/admin/roleplay/${sid}`, { ...s, dept })).status, 200);
  // Editing re-asks the same reviewer; she approves in her own account. Compliance is asked through My Reviews too.
  const again = (await C.cara.get('/api/reviews')).data.todo;
  assert.equal(again.length, 1);
  assert.equal((await C.cara.post(`/api/reviews/${again[0].id}/decide`, { decision: 'approved' })).status, 200);
  const sc = (await C.ada.get(`/api/admin/roleplay/${sid}`)).data.scenario;
  assert.equal(sc.dv_name, 'cara Tester'); assert.equal(sc.reviews.dept[0].status, 'approved');
  assert.equal((await C.ada.post(`/api/admin/roleplay/${sid}/compliance-assign`, { reviewer_id: CORA })).status, 200);
  const cr = (await C.cora.get('/api/reviews')).data.todo[0];
  assert.equal((await C.cora.post(`/api/reviews/${cr.id}/decide`, { decision: 'approved' })).status, 200);
  assert.equal((await C.ada.post(`/api/admin/roleplay/${sid}/publish`)).status, 200);
  const e = (await C.eve.get('/api/roleplay')).data.scenarios[0];
  assert.equal(e.path, 'general'); assert.match(e.pathLabel, /right team/);
  const c = (await C.cara.get('/api/roleplay')).data.scenarios[0];
  assert.equal(c.path, 'dept');
  const cs = (await C.cara.post(`/api/roleplay/${sid}/start`)).data;
  assert.match(cs.screen, /Temporarily blocked/);
  const es = (await C.eve.post(`/api/roleplay/${sid}/start`)).data;
  assert.equal(es.screen, '', 'routing path does not see the card system');
  assert.equal(es.turns[0].who, 'cust');
});

test('conversation: numbers stopped before the model, customer replies, feedback, points once + raffle entry', async () => {
  const s = (await C.eve.post(`/api/roleplay/${sid}/start`)).data;
  // Ending before saying anything keeps the conversation open (it used to close it).
  assert.equal((await C.eve.post(`/api/roleplay/sessions/${s.id}/finish`)).status, 400);
  assert.equal((await C.eve.get(`/api/roleplay/sessions/${s.id}`)).data.status, 'open');
  const n0 = calls.length;
  const bad = await C.eve.post(`/api/roleplay/sessions/${s.id}/say`, { text: 'Can you read me your card 4111 1111 1111 1111?' });
  assert.equal(bad.status, 400); assert.equal(calls.length, n0, 'nothing sent to the model');
  assert.equal((await C.cara.post(`/api/roleplay/sessions/${s.id}/say`, { text: 'hi' })).status, 404, 'only your own conversation');
  for (const t of ["I'm sorry, that's frustrating. Can you tell me what happened at the pump?", "I'm going to transfer you to Card Services. They'll verify who you are and look at the card. Anything else?"]) {
    const r = await C.eve.post(`/api/roleplay/sessions/${s.id}/say`, { text: t });
    assert.equal(r.status, 200); assert.equal(r.data.reply, 'Okay, thanks. Who do I talk to?');
  }
  const req = calls[calls.length - 1];
  assert.equal(req.messages[0].role, 'user'); assert.equal(req.messages[req.messages.length - 1].role, 'user');
  assert.match(req.system[0].text, /FICTIONAL bank customer/);
  const f = (await C.eve.post(`/api/roleplay/sessions/${s.id}/finish`)).data;
  assert.equal(f.status, 'graded'); assert.equal(f.score, 100); assert.equal(f.passed, true);
  assert.equal(f.points, 1); assert.equal(f.entries, 1);
  assert.ok(f.results.steps.every(x => x.coach !== undefined && x.t), 'feedback is the approved step text');
  const gradeReq = calls[calls.length - 1];
  assert.match(gradeReq.system, /Do not add steps/);
  // Second pass earns nothing more.
  const s2 = (await C.eve.post(`/api/roleplay/${sid}/start`)).data;
  await C.eve.post(`/api/roleplay/sessions/${s2.id}/say`, { text: "I'm sorry. Tell me what happened at the pump. I'll transfer you to Card Services; they will verify who you are. Anything else?" });
  const f2 = (await C.eve.post(`/api/roleplay/sessions/${s2.id}/finish`)).data;
  assert.equal(f2.passed, true); assert.equal(f2.points, 0);
  const ent = (await one(`SELECT COALESCE(sum(entries),0)::int AS n FROM training_raffle_entries WHERE employee_id=(SELECT id FROM employees WHERE username='eve.emp')`)).n;
  assert.equal(ent, 1, 'counts toward the Training raffle');
  const csv = await C.ada.get('/api/admin/roleplay/results?csv=1');
  assert.match(csv.data, /Minutes/); assert.match(csv.data, /eve Tester/);
});

test('editing the steps clears both sign-offs and unpublishes; costs share Ledger\'s cap', async () => {
  const s = (await C.ada.get(`/api/admin/roleplay/${sid}`)).data.scenario;
  const r = await C.ada.put(`/api/admin/roleplay/${sid}`, { ...s, general: [...s.general, { t: 'Thank the customer', coach: '', crit: false }] });
  assert.equal(r.data.reset, true);
  const after = (await C.ada.get(`/api/admin/roleplay/${sid}`)).data.scenario;
  assert.equal(after.status, 'Draft'); assert.equal(after.dv_at, null); assert.equal(after.cr, false);
  // The reviewer is asked again automatically. Changing only points does not reset.
  const re = (await C.cara.get('/api/reviews')).data.todo;
  assert.equal(re.length, 1);
  await C.cara.post(`/api/reviews/${re[0].id}/decide`, { decision: 'approved' });
  assert.equal((await C.ada.put(`/api/admin/roleplay/${sid}`, { ...after, pts: 2 })).data.reset, false);
  assert.ok((await C.ada.get(`/api/admin/roleplay/${sid}`)).data.scenario.dv_at);
  const spend = await H.monthSpend();
  assert.ok(spend.practiceUsd > 0); assert.equal(spend.usd, spend.ledgerUsd + spend.practiceUsd);
  await q(`INSERT INTO settings (key, value) VALUES ('assistant_cap', '0.0001') ON CONFLICT (key) DO UPDATE SET value=EXCLUDED.value`);
  const blocked = await C.ada.post(`/api/roleplay/${sid}/start`);
  assert.equal(blocked.status, 409); assert.match(blocked.data.error, /budget/);
  await q(`DELETE FROM settings WHERE key='assistant_cap'`);
});

test('natural voices: off without a key, only the customer\'s own lines, capped, no employee words sent', async () => {
  const TTS = require('../src/tts');
  const sent = [];
  TTS._setFetch(async (url, opt) => { sent.push({ url, opt, body: JSON.parse(opt.body) }); return { ok: true, json: async () => ({ audioContent: Buffer.from('ID3fake-mp3').toString('base64') }) }; });
  await q(`DELETE FROM settings WHERE key LIKE 'voice_%'`); await q('TRUNCATE tts_log');
  delete process.env.GOOGLE_TTS_KEY;
  assert.equal((await C.eve.get('/api/roleplay/voices')).data.natural, false);
  const x = (await C.ada.post(`/api/roleplay/${sid}/start`, { path: 'general' })).data;
  assert.equal(x.scenario.voice, 'charon', 'default voice');
  assert.equal((await C.ada.get(`/api/roleplay/sessions/${x.id}/speak/0`)).status, 409, 'no key: the device voice is used');
  process.env.GOOGLE_TTS_KEY = 'test-tts-key';
  const v = (await C.eve.get('/api/roleplay/voices')).data;
  assert.equal(v.natural, true); assert.ok(v.voices.length >= 8 && v.voices.every(y => !y.name), 'vendor voice names stay on the server');
  // The opening line, in the voice the employee picked.
  const r = await fetch(base + `/api/roleplay/sessions/${x.id}/speak/0?voice=kore`, { headers: { cookie: C.ada.cookie } });
  assert.equal(r.status, 200); assert.equal(r.headers.get('content-type'), 'audio/mpeg');
  assert.equal(sent.length, 1); assert.equal(sent[0].body.voice.name, 'en-US-Chirp3-HD-Kore');
  assert.equal(sent[0].opt.headers['x-goog-api-key'], 'test-tts-key'); assert.ok(!sent[0].url.includes('test-tts-key'), 'key never in the URL');
  // The employee's own words can't be spoken through this, and nobody else's conversation either.
  await C.ada.post(`/api/roleplay/sessions/${x.id}/say`, { text: 'Hi, I am sorry about that. Let me help.' });
  assert.equal((await C.ada.get(`/api/roleplay/sessions/${x.id}/speak/1`)).status, 404, 'line 1 is the employee');
  assert.equal((await C.ada.get(`/api/roleplay/sessions/${x.id}/speak/2`)).status, 200, 'line 2 is the customer');
  assert.ok(sent.every(y => !/Let me help/.test(y.body.input.text)));
  assert.equal((await C.eve.get(`/api/roleplay/sessions/${x.id}/speak/0`)).status, 404);
  // The same line again comes from the cache (not paid twice); the month's characters are counted.
  await C.ada.get(`/api/roleplay/sessions/${x.id}/speak/2`);
  assert.equal(sent.length, 2);
  const st = (await C.ada.get('/api/admin/roleplay')).data.voice;
  assert.ok(st.used > 50 && st.natural && st.cap === 900000);
  // Scenario voice is saved without clearing sign-offs; admins can preview; the limit pauses natural voices.
  const before = (await C.ada.get(`/api/admin/roleplay/${sid}`)).data.scenario;
  assert.equal((await C.ada.get('/api/admin/roleplay-voice/preview?voice=sulafat')).status, 200);
  assert.equal((await C.eve.get('/api/admin/roleplay-voice/preview?voice=sulafat')).status, 403);
  assert.equal((await C.cora.put('/api/admin/roleplay-voice/settings', { enabled: true, cap: 10 })).status, 403);
  assert.equal((await C.ada.put('/api/admin/roleplay-voice/settings', { enabled: true, cap: 10 })).data.natural, false);
  assert.equal((await C.eve.get('/api/roleplay/voices')).data.natural, false);
  await C.ada.put('/api/admin/roleplay-voice/settings', { enabled: false, cap: 900000 });
  assert.match((await C.ada.get('/api/admin/roleplay')).data.voice.why, /turned off/);
  await C.ada.put('/api/admin/roleplay-voice/settings', { enabled: true, cap: 900000 });
  assert.equal(before.voice, null);
  delete process.env.GOOGLE_TTS_KEY;
});
