'use strict';
// Chat helper: guardrails (unit) and the API with a fake model client (integration).
const test = require('node:test');
const assert = require('node:assert/strict');
// src/db reads DATABASE_URL when first loaded, so point it at the test database first.
if (process.env.TEST_DATABASE_URL) process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
const H = require('../src/assistant');

test('personal and customer details are caught; dates, years and small numbers pass', () => {
  for (const t of ['call 432-555-1212', '(432) 555 1212', 'bob@example.com', 'SSN 123-45-6789', 'acct 1234 5678 9012', 'card 4111111111111111'])
    assert.ok(H.scrub(t).found.length, t);
  for (const t of ['What is on 2026-12-12?', 'hours for 2025-2026', 'we have 13 branches', 'Is the 5K on Saturday?'])
    assert.deepEqual(H.scrub(t).found, [], t);
  assert.equal(H.scrub('Call (432) 262-1601', 'Customer service: (432) 262-1601.').text, 'Call (432) 262-1601', 'approved bank numbers can stay in answers');
});

test('conversation history is trimmed, starts with the employee and alternates', () => {
  const h = H.cleanHistory([{ role: 'assistant', content: 'hi' }, { role: 'user', content: 'a' }, { role: 'assistant', content: 'b' }, { role: 'assistant', content: 'c' }, { role: 'system', content: 'x' }, { role: 'user', content: 'call 432-555-1212' }]);
  assert.deepEqual(h, [{ role: 'user', content: 'a' }, { role: 'assistant', content: 'b' }]);
  assert.deepEqual(H.cleanHistory('nope'), []);
});

test('cost math and the app guide', () => {
  assert.equal(H.cost('claude-haiku-5-5', { input_tokens: 1e6, output_tokens: 1e6 }), 0.6);
  assert.equal(H.cost('claude-haiku-5-5', { cache_read_input_tokens: 1e6 }), 0.01);
  const g = H.guideItems();
  assert.ok(g.length > 20);
  assert.ok(g.some(x => /Culture Committee/.test(x.body)));
});

if (!process.env.TEST_DATABASE_URL) {
  test('assistant integration tests', { skip: 'TEST_DATABASE_URL not set' }, () => {});
  return;
}
process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
const { pool, one, q } = require('../src/db');
const { migrate } = require('../db/migrate');
const { hashPassword } = require('../src/auth');
const { createApp } = require('../src/server');
const { passTwoStep } = require('./_two-step');

const PW = 'Test-Password-123';
let base, server, M;
const calls = [];
let reply = () => ({ answer: 'ok', outcome: 'answered', sources: [] });
H._setClient(() => ({ messages: { create: async req => {
  calls.push(req);
  const r = reply(req);
  if (r instanceof Error) throw r;
  return { stop_reason: r.stop || 'end_turn', content: [{ type: 'text', text: JSON.stringify(r) }], usage: { input_tokens: 1000, output_tokens: 100, cache_read_input_tokens: 9000 } };
} } }));

class Client {
  constructor() { this.cookie = ''; }
  async req(method, path, body) {
    const r = await fetch(base + path, { method, headers: { ...(this.cookie ? { cookie: this.cookie } : {}), 'x-requested-with': 'cc', ...(body ? { 'content-type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });
    const sc = r.headers.get('set-cookie'); if (sc) this.cookie = sc.split(';')[0];
    const t = await r.text(); let data; try { data = JSON.parse(t); } catch { data = t; }
    return { status: r.status, data };
  }
  get(p) { return this.req('GET', p); }
  post(p, b) { return this.req('POST', p, b || {}); }
  put(p, b) { return this.req('PUT', p, b || {}); }
  async login(u) { const r = await this.post('/api/login', { username: u, password: PW }); assert.equal(r.status, 200); await passTwoStep(this, u, r.data, { one, q }); return this; }
}
async function emp(username, roles) {
  return (await one(`INSERT INTO employees (emp_no, first_name, last_name, market_id, username, pass_hash, roles, phone, personal_email, must_change)
    VALUES ($1,$2,'Tester',$3,$4,$5,$6,'4325550199','private.person@example.com',false) RETURNING id`, ['A-' + username, username.split('.')[0], M, username, hashPassword(PW), roles])).id;
}
let admin, comp, worker;

test.before(async () => {
  await migrate();
  await q('TRUNCATE assistant_log, sessions, audit_log, employees RESTART IDENTITY CASCADE');
  await q(`DELETE FROM settings WHERE key LIKE 'assistant_%'`);
  await migrate();
  M = (await one(`SELECT id FROM markets WHERE name='Permian Basin'`)).id;
  await emp('ana.admin', ['admin']); await emp('cy.comp', ['comp']); await emp('eli.emp', []); await emp('eva.emp', []);
  server = createApp().listen(0); await new Promise(r => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
  admin = await new Client().login('ana.admin'); comp = await new Client().login('cy.comp'); worker = await new Client().login('eli.emp');
});
test.after(async () => { server.close(); await pool.end(); });

test('hidden until the API key is set', async () => {
  delete process.env.ANTHROPIC_API_KEY;
  assert.equal((await worker.get('/api/me')).data.assistant, null);
  assert.equal((await worker.post('/api/assistant/ask', { question: 'hi' })).status, 404);
  const a = (await admin.get('/api/admin/assistant')).data;
  assert.equal(a.settings.keySet, false);
  assert.ok(!JSON.stringify(a).includes('sk-'), 'the key is never sent to the browser');
  process.env.ANTHROPIC_API_KEY = 'sk-test-not-real';
  assert.deepEqual((await worker.get('/api/me')).data.assistant, { name: 'Ledger', open: true });
  assert.equal((await new Client().post('/api/assistant/ask', { question: 'hi' })).status, 401, 'signed-in only');
});

test('the model sees approved sources and the employee\'s own data, never contact details or unsettled items', async () => {
  const unsettled = await one(`SELECT id, title FROM the601_items WHERE status='unsettled' LIMIT 1`);
  const product = await one(`SELECT id FROM the601_items WHERE section LIKE 'Products%' AND status='active' ORDER BY sort LIMIT 1`);
  const stale = await one(`UPDATE the601_items SET last_checked = CURRENT_DATE - 120 WHERE id = (SELECT id FROM the601_items WHERE changes_often AND status='active' AND kind='fact' ORDER BY sort LIMIT 1) RETURNING id, title`);
  reply = () => ({ answer: 'Personal checking has no monthly fee.', outcome: 'answered', sources: [`601-${product.id}`, '601-999999'] });
  calls.length = 0;
  const r = await worker.post('/api/assistant/ask', { question: 'Tell me about checking', history: [{ role: 'user', content: 'hi' }, { role: 'assistant', content: 'Hello!' }] });
  assert.equal(r.status, 200);
  assert.equal(r.data.outcome, 'answered');
  assert.equal(r.data.note, H.NOT_ADVICE, 'product answers carry the not-financial-advice note');
  assert.deepEqual(r.data.sources.map(x => x.id), [`601-${product.id}`], 'made-up source ids are dropped');
  const req = calls[0];
  const all = JSON.stringify(req);
  assert.equal(req.model, 'claude-haiku-5-5');
  assert.ok(!all.includes('4325550199') && !all.includes('private.person@example.com'), 'no phone or email');
  assert.ok(!all.includes(`[601-${unsettled.id}]`), 'no "Not settled yet" items');
  assert.ok(!all.includes(`[601-${stale.id}]`), 'no items past their recheck date');
  assert.ok(!/\bAPY\b/.test(req.system[0].text), 'no rates');
  assert.ok(req.system[0].text.includes('Culture Committee'));
  assert.ok(req.system[1].text.includes('First name: eli'));
  assert.ok(req.system[1].text.includes('Community volunteering, all time: none recorded yet.'));
  assert.ok(req.system[1].text.includes('Open volunteer opportunities in their market'));
  assert.ok(req.system[0].text.includes('Never compare them with coworkers'));
  assert.equal(req.messages.length, 3);
  const row = await one(`SELECT * FROM assistant_log WHERE id=$1`, [r.data.id]);
  assert.equal(row.question, 'Tell me about checking'); assert.ok(Number(row.cost_usd) > 0);
  await q(`UPDATE the601_items SET last_checked = CURRENT_DATE WHERE id=$1`, [stale.id]);
});

test('questions with personal details are stopped before the model and logged masked', async () => {
  calls.length = 0;
  const r = await worker.post('/api/assistant/ask', { question: 'My customer 432-555-1212 wants help' });
  assert.equal(r.data.outcome, 'blocked');
  assert.equal(calls.length, 0);
  const row = await one(`SELECT question FROM assistant_log WHERE id=$1`, [r.data.id]);
  assert.ok(!row.question.includes('555'));
});

test('"I don\'t know", refusals, rate answers and API errors are handled and logged', async () => {
  reply = () => ({ answer: "I don't know. Please ask the Culture Committee.", outcome: 'not_found', sources: [] });
  const nf = (await worker.post('/api/assistant/ask', { question: 'Who wins the chili cook-off?' })).data;
  assert.equal(nf.outcome, 'not_found');
  assert.ok(require('../src/assistant-quips').NOT_FOUND.includes(nf.answer), 'an approved light line, not the model\'s own words');
  assert.match(nf.answer, /Culture Committee/);
  reply = () => ({ answer: 'x', outcome: 'answered', sources: [], stop: 'refusal' });
  assert.equal((await worker.post('/api/assistant/ask', { question: 'something odd' })).data.outcome, 'declined');
  reply = () => ({ answer: 'Our CD pays 4.1% APY.', outcome: 'answered', sources: [] });
  const rate = (await worker.post('/api/assistant/ask', { question: 'CD rate?' })).data;
  assert.ok(!/APY|4\.1/.test(rate.answer)); assert.equal(rate.outcome, 'declined');
  reply = () => new Error('boom');
  assert.equal((await worker.post('/api/assistant/ask', { question: 'hello?' })).data.outcome, 'error');
  const n = (await one(`SELECT count(*)::int AS n FROM assistant_log`)).n;
  assert.ok(n >= 6);
});

test('feedback only on your own answers', async () => {
  const id = (await one(`SELECT id FROM assistant_log WHERE employee_id=(SELECT id FROM employees WHERE username='eli.emp') ORDER BY id LIMIT 1`)).id;
  assert.equal((await worker.post('/api/assistant/feedback/' + id, { helpful: false })).status, 200);
  const other = await new Client().login('eva.emp');
  assert.equal((await other.post('/api/assistant/feedback/' + id, { helpful: true })).status, 404);
});

test('admins: Compliance reviews the log; only Administrators change settings; switch off and monthly cap', async () => {
  assert.equal((await worker.get('/api/admin/assistant')).status, 403);
  const c = await comp.get('/api/admin/assistant');
  assert.equal(c.status, 200); assert.equal(c.data.canManage, false); assert.ok(c.data.rows.length >= 6);
  assert.ok(c.data.counts.not_found >= 1);
  assert.equal((await comp.put('/api/admin/assistant/settings', { enabled: true, name: 'X', cap: 5 })).status, 403);
  assert.equal((await comp.put('/api/admin/assistant/log/' + c.data.rows[0].id, { flagged: true, review_note: 'Add to The 601' })).status, 200);
  assert.equal((await comp.get('/api/admin/assistant?flagged=1')).data.rows.length, 1);
  assert.equal((await admin.put('/api/admin/assistant/settings', { enabled: true, name: '<b>', cap: 5 })).status, 400);
  assert.equal((await admin.put('/api/admin/assistant/settings', { enabled: false, name: 'Scout', cap: 5, model: 'claude-haiku-5-5' })).status, 200);
  assert.equal((await worker.get('/api/me')).data.assistant, null, 'switched off = hidden');
  assert.equal((await worker.post('/api/assistant/ask', { question: 'hi' })).status, 404);
  await admin.put('/api/admin/assistant/settings', { enabled: true, name: 'Scout', cap: 1, model: 'claude-haiku-5-5' });
  const big = await H.log({ employee_id: (await one(`SELECT id FROM employees WHERE username='ana.admin'`)).id, question: 'q', answer: 'a', outcome: 'answered', cost_usd: 1 });
  assert.deepEqual((await worker.get('/api/me')).data.assistant, { name: 'Scout', open: false }, 'cap reached');
  calls.length = 0;
  const r = await worker.post('/api/assistant/ask', { question: 'hi' });
  assert.equal(r.data.outcome, 'capped'); assert.equal(calls.length, 0);
  await admin.put('/api/admin/assistant/settings', { enabled: true, name: 'Ledger', cap: 20, model: 'claude-haiku-5-5' });
  await q('DELETE FROM assistant_log WHERE id=$1', [big]);
  assert.ok((await one(`SELECT 1 FROM audit_log WHERE action='assistant.settings'`)));
});

test('test connection: Administrators only, plain-words result', async () => {
  reply = () => ({ answer: 'OK', outcome: 'answered', sources: [] });
  assert.equal((await comp.post('/api/admin/assistant/test')).status, 403);
  const r = await admin.post('/api/admin/assistant/test');
  assert.equal(r.data.ok, true);
  reply = () => Object.assign(new Error('auth'), { status: 401 });
  const bad = await admin.post('/api/admin/assistant/test');
  assert.equal(bad.data.ok, false); assert.match(bad.data.message, /rejected the key/);
});

test('per-person limit', async () => {
  reply = () => ({ answer: 'ok', outcome: 'answered', sources: [] });
  const eva = await new Client().login('eva.emp');
  const id = (await one(`SELECT id FROM employees WHERE username='eva.emp'`)).id;
  for (let i = 0; i < H.LIMITS.perHour; i++) await H.log({ employee_id: id, question: 'q', answer: 'a', outcome: 'answered' });
  assert.equal((await eva.post('/api/assistant/ask', { question: 'one more' })).data.outcome, 'busy');
});

test('every light line points somewhere and never names a person or customer', () => {
  const Q = require('../src/assistant-quips');
  for (const l of Q.NOT_FOUND) assert.match(l, /Culture Committee/, l);
  for (const l of Q.DECLINED) assert.ok(!/customer'?s? (are|is)/i.test(l), l);
  assert.match(Q.declined(1), /Culture Committee/);
});
