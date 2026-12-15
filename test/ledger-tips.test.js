'use strict';
// Ledger tips on 601 items (Eddie, Dec 13 2026): extra detail and the right thanks, used only after Compliance approves.
const test = require('node:test');
const assert = require('node:assert/strict');
if (!process.env.TEST_DATABASE_URL) { test('ledger tip tests', { skip: 'TEST_DATABASE_URL not set' }, () => {}); return; }
process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
const H = require('../src/assistant');
const { pool, one, q } = require('../src/db');
const { migrate } = require('../db/migrate');
const { createApp } = require('../src/server');
const { makeClient, addPerson } = require('./_client');

let base, server; const Client = makeClient(() => base, { one, q }); const C = {}; let cs;
const calls = []; let reply = null;
H._setClient(() => ({ messages: { create: async req => {
  calls.push(req);
  return { stop_reason: 'end_turn', content: [{ type: 'text', text: JSON.stringify(reply ? reply() : { answer: 'ok', outcome: 'answered', sources: [] }) }], usage: { input_tokens: 10, output_tokens: 5 } };
} } }));

test.before(async () => {
  await migrate();
  // (employees CASCADE also empties The 601, which then reseeds with Eddie's draft tip)
  await q('TRUNCATE assistant_log, sessions, audit_log, employees RESTART IDENTITY CASCADE');
  await q(`DELETE FROM settings WHERE key='seed_tip_customer_service'`);
  await migrate();
  await q(`UPDATE the601_items SET ledger_tip=NULL, ledger_tip_status=NULL WHERE NOT (section='Contact' AND title='Customer service')`);
  process.env.ANTHROPIC_API_KEY = 'sk-test-not-real';
  await addPerson({ one }, 'L-1', 'mo.mkt', { roles: ['mkt'] });
  await addPerson({ one }, 'L-2', 'cy.comp', { roles: ['comp'] });
  await addPerson({ one }, 'L-3', 'eli.emp');
  await addPerson({ one }, 'L-4', 'ana.admin', { roles: ['admin'] });
  server = createApp().listen(0); await new Promise(r => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
  for (const u of ['mo.mkt', 'cy.comp', 'eli.emp', 'ana.admin']) C[u.split('.')[0]] = await new Client().login(u);
  cs = await one(`SELECT id, ledger_tip, ledger_tip_status FROM the601_items WHERE section='Contact' AND title='Customer service'`);
});
test.after(async () => { server.close(); await pool.end(); });

const system = async () => { calls.length = 0; await C.eli.post('/api/assistant/ask', { question: 'What is the customer service number?' }); return calls[0].system[0].text; };

test('Eddie\'s customer service draft is waiting for review and not used yet', async () => {
  assert.equal(cs.ledger_tip_status, 'pending');
  assert.match(cs.ledger_tip, /24\/7, except Thanksgiving Day and Christmas Day/);
  const t = await system();
  assert.ok(!t.includes('LEDGER TIP (approved'), 'pending tips never reach Ledger');
  assert.match(t, /Thank someone for their volunteering ONLY when the question is about volunteering/);
  assert.match(t, /thanks for taking care of our customers/);
});

test('Compliance approves; then Ledger gets the tip with the item', async () => {
  assert.equal((await C.eli.post(`/api/admin/601/${cs.id}/ledger-tip/approve`)).status, 403);
  assert.equal((await C.mo.post(`/api/admin/601/${cs.id}/ledger-tip/approve`)).status, 403, 'Marketing writes, Compliance approves');
  const list = (await C.cy.get('/api/admin/601?tips=1')).data;
  assert.ok(list.rows.some(r => r.id === cs.id)); assert.ok(list.counts.tips_pending >= 1); assert.equal(list.canApprove, true);
  assert.equal((await C.cy.post(`/api/admin/601/${cs.id}/ledger-tip/approve`)).status, 200);
  const t = await system();
  assert.match(t, new RegExp(`\\[601-${cs.id}\\] Customer service: \\(432\\) 262-1601\\.; LEDGER TIP \\(approved; include this when you use this item\\): Thank them for taking care of our customers`));
  assert.ok(await one(`SELECT 1 FROM audit_log WHERE action='the601.tip_approved'`));
});

test('each source carries when it was last updated and who last reviewed it (for the Source link)', async () => {
  await q(`UPDATE the601_items SET checked_by=(SELECT id FROM employees WHERE username='cy.comp'), last_checked=CURRENT_DATE WHERE id=$1`, [cs.id]);
  reply = () => ({ answer: '(432) 262-1601', outcome: 'answered', sources: [`601-${cs.id}`, 'G1'] });
  const r = (await C.eli.post('/api/assistant/ask', { question: 'customer service number?' })).data;
  reply = null;
  const s601 = r.sources.find(x => x.id === `601-${cs.id}`);
  assert.match(s601.updated, /^\d{4}-\d{2}-\d{2}$/);
  assert.match(s601.reviewed, /^\d{4}-\d{2}-\d{2}$/);
  assert.equal(s601.reviewedBy, 'cy Tester');
  assert.equal(r.sources.find(x => x.id === 'G1').updated, '2026-12-15', 'app guide date from its "Last updated" line');
});

test('editing a tip sends it back for review; writers can\'t approve their own; no rates', async () => {
  assert.equal((await C.eli.put(`/api/admin/601/${cs.id}/ledger-tip`, { tip: 'x' })).status, 403);
  assert.equal((await C.mo.put(`/api/admin/601/${cs.id}/ledger-tip`, { tip: 'Our savings pays 4% APY.' })).status, 400);
  assert.equal((await C.ana.put(`/api/admin/601/${cs.id}/ledger-tip`, { tip: 'Thank them for taking care of our customers.' })).data.status, 'pending');
  assert.ok(!(await system()).includes('LEDGER TIP (approved'));
  assert.equal((await C.ana.post(`/api/admin/601/${cs.id}/ledger-tip/approve`)).status, 403, 'not your own');
  assert.equal((await C.cy.post(`/api/admin/601/${cs.id}/ledger-tip/approve`)).status, 200);
  assert.match(await system(), /LEDGER TIP[^\n]*Thank them for taking care of our customers\./);
  assert.equal((await C.mo.put(`/api/admin/601/${cs.id}/ledger-tip`, { tip: '' })).data.status, null, 'cleared');
  assert.ok(!(await system()).includes('LEDGER TIP (approved'));
});
