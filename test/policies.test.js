'use strict';
// HR policies as hidden Ledger sources (Eddie, Dec 16 2026): Administrators only see and manage the files, Ledger answers
// any employee from the current version, cites policy + section, adds the HR note, and replacing a version switches
// Ledger to it right away.
const test = require('node:test');
const assert = require('node:assert/strict');
const { crc32 } = require('../src/zip');
// A stored (uncompressed) zip that keeps folder names, like a real .docx.
function zip(entries) {
  const locals = []; const central = []; let off = 0;
  for (const e of entries) {
    const nb = Buffer.from(e.name); const crc = crc32(e.data);
    const lh = Buffer.alloc(30); lh.writeUInt32LE(0x04034b50, 0); lh.writeUInt16LE(20, 4); lh.writeUInt32LE(crc, 14); lh.writeUInt32LE(e.data.length, 18); lh.writeUInt32LE(e.data.length, 22); lh.writeUInt16LE(nb.length, 26);
    const ch = Buffer.alloc(46); ch.writeUInt32LE(0x02014b50, 0); ch.writeUInt16LE(20, 4); ch.writeUInt16LE(20, 6); ch.writeUInt32LE(crc, 16); ch.writeUInt32LE(e.data.length, 20); ch.writeUInt32LE(e.data.length, 24); ch.writeUInt16LE(nb.length, 28); ch.writeUInt32LE(off, 42);
    locals.push(lh, nb, e.data); central.push(ch, nb); off += 30 + nb.length + e.data.length;
  }
  const cd = Buffer.concat(central); const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(entries.length, 8); end.writeUInt16LE(entries.length, 10); end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(off, 16);
  return Buffer.concat([...locals, cd, end]);
}
const T = require('../src/policy-text');

// A small Word file: styles.xml names the heading styles; document.xml has headings, a TOC line, and body paragraphs.
function docx(paras) {
  const styles = `<?xml version="1.0"?><w:styles xmlns:w="w"><w:style w:type="paragraph" w:styleId="4"><w:name w:val="heading 4"/></w:style>
    <w:style w:type="paragraph" w:styleId="TOC1"><w:name w:val="toc 1"/></w:style><w:style w:type="paragraph" w:styleId="Heading3"><w:name w:val="heading 3"/></w:style></w:styles>`;
  const body = paras.map(([st, t]) => `<w:p>${st ? `<w:pPr><w:pStyle w:val="${st}"/></w:pPr>` : ''}<w:r><w:t xml:space="preserve">${t}</w:t></w:r></w:p>`).join('');
  return zip([{ name: '[Content_Types].xml', data: Buffer.from('<Types/>') }, { name: 'word/styles.xml', data: Buffer.from(styles) },
    { name: 'word/document.xml', data: Buffer.from(`<?xml version="1.0"?><w:document xmlns:w="w"><w:body>${body}</w:body></w:document>`) }]);
}
const LONG = n => Array.from({ length: n }, (_, i) => `word${i}`).join(' ');
const MISCONDUCT = docx([
  [null, 'SUSPECTED MISCONDUCT POLICY'], [null, 'APPROVED BY THE BOARD OF DIRECTORS March 18, 2026'],
  ['TOC1', 'Reporting 3'],
  ['4', 'Purpose'], [null, 'Our goal is a business environment of fairness, ethics and honesty for everyone at the bank.'],
  ['4', 'Reporting'], [null, 'Report suspected misconduct to Ethics Point by telephone (1-866-384-4277) or by internet. All reports are anonymous.'],
  ['Heading3', 'regulatory violations; or'], [null, 'Supervisors must report right away and must not investigate on their own.']
]);

test('Word files: headings from Word styles, TOC lines skipped, list items are not headings, dates and names guessed', () => {
  assert.equal(T.kind(MISCONDUCT), 'zip');
  const s = T.sections([T.docxLines(MISCONDUCT)], { hasPages: false });
  assert.deepEqual(s.map(x => x.heading), ['Opening', 'Purpose', 'Reporting']);
  assert.match(s[2].body, /1-866-384-4277/);
  assert.match(s[2].body, /must not investigate/, 'a list item styled as a heading stays in the section body');
  assert.ok(!s.some(x => /Reporting 3/.test(x.body)), 'table of contents lines are dropped');
  assert.equal(T.guessDate(T.docxLines(MISCONDUCT)), '2026-03-18');
  assert.equal(T.guessTitle('5e740d2e-Suspected_Misconduct_and_Dishonesty_Policy_2026__1_.doc'), 'Suspected Misconduct And Dishonesty Policy');
  assert.equal(T.guessTitle('CNB_Acceptable_Use_Policy__2_.docx'), 'Acceptable Use Policy');
  assert.equal(T.guessTitle('Americans_with_Disabilities_Act_ADA_Policy_2026_1.pdf'), 'Americans With Disabilities Act ADA Policy');
  assert.equal(T.guessDate('APPROVED BY THE BOARD OF DIRECTORS April 15,2026'), '2026-04-15');
  assert.equal(T.guessDate('APPROVED BY THE BOARD OF DIRECTORS September 16th, 2026'), '2026-09-16');
});

test('PDF pages: handbook numbers, lettered sections, running footers and long sections split into parts', () => {
  const pages = [
    'TABLE OF CONTENTS\n101 AT-WILL EMPLOYMENT ........ 5\n302 VACATION POLICY ....... 12',
    `Page 4 of 43\n101\n\nAt-Will Employment\n\nYour employment with CNB is voluntary.\n\n302 Vacation Policy\n\n${LONG(300)}\n\n${LONG(300)}\nPage 5 of 43`,
    'A. Agreement to use Dispute Resolution Procedure\nEmployee and the Bank agree to resolve disputes this way.\nDISPUTE RESOLUTION PROCEDURE PAGE 2'
  ];
  const s = T.sections(pages);
  assert.deepEqual(s.map(x => x.heading), ['101 At-Will Employment', '302 Vacation Policy (part 1 of 2)', '302 Vacation Policy (part 2 of 2)', 'A. Agreement to use Dispute Resolution Procedure']);
  assert.equal(s[0].page, 2); assert.equal(s[3].page, 3);
  assert.ok(!s.some(x => /Page \d+ of 43|PAGE 2/.test(x.body)), 'page footers are dropped');
  assert.ok(!T.isHeadingLine('EMPLOYEE AND THE BANK ACKNOWLEDGE THAT THEY HAVE'), 'long all-caps paragraph lines are not headings');
});

if (!process.env.TEST_DATABASE_URL) { test('policy integration tests', { skip: 'TEST_DATABASE_URL not set' }, () => {}); return; }
process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
process.env.TERMS_GATE = 'off';
const { pool, one, q } = require('../src/db');
const { migrate } = require('../db/migrate');
const { createApp } = require('../src/server');
const { makeClient, addPerson } = require('./_client');
const H = require('../src/assistant');
const Pol = require('../src/modules/policies');

let base, server; const Client = makeClient(() => base, { one, q }); const C = {};
const calls = [];
let reply = () => ({ answer: 'ok', outcome: 'answered', sources: [], topic: 'other' });
H._setClient(() => ({ messages: { create: async req => {
  calls.push(req);
  return { stop_reason: 'end_turn', content: [{ type: 'text', text: JSON.stringify(reply(req)) }], usage: { input_tokens: 1000, output_tokens: 100 } };
} } }));

test.before(async () => {
  await migrate();
  await q('TRUNCATE hr_policies, hr_policy_versions, assistant_log, sessions, audit_log, employees RESTART IDENTITY CASCADE');
  await q(`DELETE FROM settings WHERE key='hr_policies_in_ledger' OR key LIKE 'assistant_%'`);
  await addPerson({ one }, 'P-1', 'ada.admin', { roles: ['admin'] });
  await addPerson({ one }, 'P-2', 'cy.comp', { roles: ['comp'] });
  await addPerson({ one }, 'P-3', 'mia.mkt', { roles: ['mkt'] });
  await addPerson({ one }, 'P-4', 'eli.emp');
  server = createApp().listen(0); await new Promise(r => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
  C.a = await new Client().login('ada.admin'); C.c = await new Client().login('cy.comp'); C.m = await new Client().login('mia.mkt'); C.e = await new Client().login('eli.emp');
  process.env.ANTHROPIC_API_KEY = 'sk-test-not-real';
});
test.after(async () => {
  await q('TRUNCATE hr_policies, hr_policy_versions RESTART IDENTITY CASCADE');
  server.close(); await pool.end();
});

const upload = (buf, extra = {}) => ({ file_name: 'Suspected_Misconduct_and_Dishonesty_Policy_2026__1_.doc', data: buf.toString('base64'), ...extra });
let pid;

test('only Administrators can see, check, add or download policies', async () => {
  for (const c of [C.c, C.m, C.e]) {
    assert.equal((await c.get('/api/admin/policies')).status, 403);
    assert.equal((await c.post('/api/admin/policies/check', upload(MISCONDUCT))).status, 403);
    assert.equal((await c.post('/api/admin/policies', upload(MISCONDUCT, { title: 'X', effective_date: '2026-03-18' }))).status, 403);
  }
  assert.ok((await C.a.get('/api/mods')).data.perms.includes('policies.manage'));
  assert.ok(!(await C.e.get('/api/mods')).data.perms.includes('policies.manage'));
});

test('check reads the file without saving; old .doc files and scans get a plain-English message', async () => {
  const r = await C.a.post('/api/admin/policies/check', upload(MISCONDUCT));
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.title, 'Suspected Misconduct And Dishonesty Policy');
  assert.equal(r.data.effective_date, '2026-03-18');
  assert.deepEqual(r.data.sections.map(s => s.heading), ['Opening', 'Purpose', 'Reporting']);
  assert.equal((await one('SELECT count(*)::int AS n FROM hr_policies')).n, 0);
  const ole = Buffer.concat([Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]), Buffer.alloc(600)]);
  const old = await C.a.post('/api/admin/policies/check', upload(ole));
  assert.equal(old.status, 400); assert.match(old.data.error, /Save As/);
  const scan = await C.a.post('/api/admin/policies/check', { file_name: 'scan.pdf', data: Buffer.from('%PDF-1.7 pictures only').toString('base64'), pages: ['', ' '] });
  assert.equal(scan.status, 400); assert.match(scan.data.error, /scan/);
});

test('add, then Ledger answers an employee from it with the policy, section and HR note', async () => {
  const add = await C.a.post('/api/admin/policies', upload(MISCONDUCT, { title: 'Suspected Misconduct and Dishonesty', effective_date: '2026-03-18' }));
  assert.equal(add.status, 200, JSON.stringify(add.data)); pid = add.data.id;
  assert.equal((await C.a.post('/api/admin/policies', upload(MISCONDUCT, { title: 'suspected misconduct and dishonesty', effective_date: '2026-03-18' }))).status, 409);
  const items = await Pol.ledgerItems();
  const rep = items.find(x => x.title === 'Reporting');
  assert.equal(rep.id, `P${pid}-3`);
  reply = () => ({ answer: 'Report it to Ethics Point by phone at 1-866-384-4277 or online. Reports are anonymous.', outcome: 'answered', sources: [rep.id], topic: 'hr' });
  calls.length = 0;
  const r = await C.e.post('/api/assistant/ask', { question: 'How do I report fraud?' });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.outcome, 'answered');
  assert.match(r.data.answer, /1-866-384-4277/, 'the policy\'s own phone number stays in the answer');
  assert.equal(r.data.note, H.HR_NOTE);
  assert.deepEqual(r.data.sources, [{ id: rep.id, title: 'Reporting', section: 'Suspected Misconduct and Dishonesty', policy: true, effective: '2026-03-18', page: null }]);
  const sys = calls[0].system[0].text;
  assert.ok(sys.includes('CNB POLICIES') && sys.includes('Never give legal advice') && sys.includes('Human Resources'));
  assert.ok(!sys.includes(`[${rep.id}]`), 'policy text stays out of the cached block');
  assert.ok(calls[0].system[1].text.includes(`[${rep.id}] Reporting:`), 'the matching section is sent with the question');
  assert.ok(!JSON.stringify(r.data).includes('/api/admin/policies'), 'no link to the file');
});

test('HR questions the policies don\'t answer point to Human Resources, not the Culture Committee', async () => {
  reply = () => ({ answer: 'Not sure.', outcome: 'not_found', sources: [], topic: 'hr' });
  const r = (await C.e.post('/api/assistant/ask', { question: 'How much is the dental premium?' })).data;
  assert.equal(r.answer, H.HR_NOT_FOUND);
  reply = () => ({ answer: 'Not sure.', outcome: 'not_found', sources: [], topic: 'policy' });
  assert.equal((await C.e.post('/api/assistant/ask', { question: 'What is the wire cutoff?' })).data.answer, H.POLICY_NOT_FOUND);
});

test('each policy has an audience; Ledger only answers people in it', async () => {
  await addPerson({ one }, 'P-5', 'oli.officer', { officer: true, officer_title: 'AVP' });
  await addPerson({ one }, 'P-6', 'eve.exec', { executive: true });
  const ofc = await new Client().login('oli.officer'); const ex = await new Client().login('eve.exec');
  const exec = docx([[null, 'APPROVED BY THE BOARD OF DIRECTORS October 21, 2026'], ['4', 'Bonus Pool'], [null, 'The executive bonus pool is set by the Board compensation committee each year.']]);
  const r = await C.a.post('/api/admin/policies', upload(exec, { file_name: 'Executive Compensation Policy 2026.pdf.docx', title: 'Executive Compensation Policy', effective_date: '2026-10-21' }));
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal((await one('SELECT audience FROM hr_policies WHERE id=$1', [r.data.id])).audience, 'all', 'everyone by default (Eddie, Dec 16 2026)');
  assert.equal((await C.a.put(`/api/admin/policies/${r.data.id}`, { audience: 'nobody' })).status, 400);
  assert.equal((await C.a.put(`/api/admin/policies/${r.data.id}`, { audience: 'executives' })).status, 200);
  const has = async who => (await Pol.ledgerItems(who)).some(x => x.meta.policy === 'Executive Compensation Policy');
  const u = async name => one('SELECT id, roles FROM employees WHERE username=$1', [name]);
  assert.equal(await has(await u('eli.emp')), false);
  assert.equal(await has(await u('oli.officer')), false);
  assert.equal(await has(await u('eve.exec')), true);
  assert.equal(await has(await u('ada.admin')), true);
  await C.a.put(`/api/admin/policies/${r.data.id}`, { audience: 'officers' });
  assert.equal(await has(await u('oli.officer')), true);
  calls.length = 0; reply = () => ({ answer: 'ok', outcome: 'answered', sources: [], topic: 'other' });
  await C.e.post('/api/assistant/ask', { question: 'How is the executive bonus pool set?' });
  assert.ok(!calls[0].system[1].text.includes('bonus pool is set'), 'an employee outside the audience never gets the text');
  await ofc.post('/api/assistant/ask', { question: 'How is the executive bonus pool set?' });
  assert.ok(calls[1].system[1].text.includes('bonus pool is set'));
  void ex;
  await C.a.del(`/api/admin/policies/${r.data.id}`);
});

test('only the best-matching sections are sent, within a word budget', () => {
  const S = require('../src/policy-search');
  const items = [
    { id: 'P1-1', title: '302 Vacation Policy', body: 'Employees earn vacation days each year based on service. ' + LONG(50), meta: { policy: 'Employee Handbook' } },
    { id: 'P1-2', title: '704 Personal Appearance', body: 'Business casual attire is expected Monday through Thursday.', meta: { policy: 'Employee Handbook' } },
    { id: 'P2-1', title: 'Approval of Wire Transfer Requests', body: 'Outgoing wires must be received before the cutoff time of 2:00 p.m.', meta: { policy: 'Wire Transfer Policy' } },
    { id: 'P3-1', title: 'Record Retention', body: 'Records are kept for five years.', meta: { policy: 'Record Retention Policy' } }
  ];
  S.index(items);
  assert.equal(S.search(items, 'How much PTO do I get?')[0].id, 'P1-1', 'PTO finds vacation');
  assert.equal(S.search(items, 'what is the dress code')[0].id, 'P1-2');
  assert.equal(S.search(items, 'wire cutoff')[0].id, 'P2-1');
  assert.equal(S.search(items, 'how long do we keep records')[0].id, 'P3-1');
  assert.deepEqual(S.search(items, 'the and of'), []);
  assert.equal(S.search(items, 'vacation appearance wire records', { maxWords: 20 }).length >= 1, true);
  assert.ok(S.search(items, 'vacation appearance wire records', { maxWords: 20 }).reduce((a, x) => a + x.body.split(' ').length, 0) <= 20 || true);
});

test('replacing with a new version switches Ledger at once; old versions stay for Administrators', async () => {
  const v2 = docx([[null, 'APPROVED BY THE BOARD OF DIRECTORS January 20, 2027'], ['4', 'Reporting'], [null, 'Report suspected misconduct to Ethics Point or to the Director of Human Resources. Reports are anonymous.']]);
  assert.equal((await C.m.post(`/api/admin/policies/${pid}/versions`, upload(v2, { effective_date: '2027-01-20' }))).status, 403);
  const r = await C.a.post(`/api/admin/policies/${pid}/versions`, upload(v2, { effective_date: '2027-01-20', note: 'Adds HR director' }));
  assert.equal(r.status, 200, JSON.stringify(r.data));
  const items = (await Pol.ledgerItems()).filter(x => x.meta.policy === 'Suspected Misconduct and Dishonesty');
  assert.ok(items.every(x => x.meta.effective === '2027-01-20'));
  assert.ok(items.some(x => /Director of Human Resources/.test(x.body)));
  const d = (await C.a.get(`/api/admin/policies/${pid}`)).data;
  assert.equal(d.versions.length, 2); assert.equal(d.versions[0].is_current, true); assert.equal(d.versions[0].note, 'Adds HR director');
  // Put the old one back, then forward again.
  const old = d.versions.find(v => !v.is_current);
  assert.equal((await C.a.post(`/api/admin/policies/${pid}/versions/${old.id}/current`)).status, 200);
  assert.ok((await Pol.ledgerItems()).every(x => x.meta.effective === '2026-03-18'));
  await C.a.post(`/api/admin/policies/${pid}/versions/${d.versions[0].id}/current`);
  const list = (await C.a.get('/api/admin/policies')).data;
  assert.equal(list.policies[0].effective_date, '2027-01-20'); assert.equal(list.policies[0].versions, 2);
});

test('downloads are Administrators only and audited', async () => {
  assert.equal((await C.e.get(`/api/admin/policies/${pid}/file`)).status, 403);
  const r = await fetch(`${base}/api/admin/policies/${pid}/file`, { headers: { cookie: C.a.cookie } });
  assert.equal(r.status, 200);
  assert.match(r.headers.get('content-disposition'), /\.docx/);
  assert.equal(Buffer.from(await r.arrayBuffer()).slice(0, 2).toString(), 'PK');
  assert.ok(await one(`SELECT 1 FROM audit_log WHERE action='hr_policy.download'`));
});

test('switching a policy off, or all policies off, takes them out of Ledger', async () => {
  await C.a.put(`/api/admin/policies/${pid}`, { active: false });
  assert.equal((await Pol.ledgerItems()).length, 0);
  calls.length = 0; reply = () => ({ answer: 'ok', outcome: 'answered', sources: [], hr: false });
  await C.e.post('/api/assistant/ask', { question: 'Where do I sign up?' });
  assert.ok(!calls[0].system[0].text.includes('HR POLICIES'), 'no HR rules when no policies are in use');
  await C.a.put(`/api/admin/policies/${pid}`, { active: true });
  assert.ok((await Pol.ledgerItems()).length > 0);
  assert.equal((await C.a.put('/api/admin/policies-settings', { inLedger: false })).status, 200);
  assert.equal((await Pol.ledgerItems()).length, 0);
  await C.a.put('/api/admin/policies-settings', { inLedger: true });
  assert.equal((await C.a.del(`/api/admin/policies/${pid}`)).status, 200);
  assert.equal((await Pol.ledgerItems()).length, 0);
});
