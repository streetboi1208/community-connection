'use strict';
// Email from culture@cnbtx.com: rendering (unit) and the API with a fake sending service (integration).
const test = require('node:test');
const assert = require('node:assert/strict');
if (process.env.TEST_DATABASE_URL) process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
const M = require('../src/mail');

const MAIL_KEYS = ['MAIL_PROVIDER', 'MAIL_LIVE', 'MAIL_FROM', 'MAIL_ALLOWED_DOMAINS', 'GRAPH_TENANT_ID', 'GRAPH_CLIENT_ID', 'GRAPH_CLIENT_SECRET', 'POSTMARK_SERVER_TOKEN', 'PUBLIC_BASE_URL'];
const clearEnv = () => MAIL_KEYS.forEach(k => delete process.env[k]);

test('the author writes plain text; HTML in it is shown as text, links must be https', () => {
  const h = M.bodyHtml('Hi <b>team</b>\n\n**Bold** and https://wearecnb.com/x. Also http://bad.example and javascript:alert(1)');
  assert.ok(h.includes('&lt;b&gt;team&lt;/b&gt;'));
  assert.ok(h.includes('<strong>Bold</strong>'));
  assert.ok(h.includes('<a href="https://wearecnb.com/x"'), 'trailing period stays outside the link');
  assert.ok(!h.includes('href="http://bad') && !h.includes('href="javascript'));
  const r = M.render({ subject: 'Hello {first_name}', body: 'Hi {first_name}' }, { firstName: 'Ana' });
  assert.equal(r.subject, 'Hello Ana');
  assert.ok(r.html.includes('Hi Ana'));
  assert.ok(!/stop these emails|unsubscribe|email\/stop/i.test(r.html + r.text), 'work emails have no opt-out link');
});

test('service status: drafts only until the keys are set, live only with MAIL_LIVE=true; work email domains only', () => {
  clearEnv();
  assert.deepEqual([M.config().configured, M.config().live, M.config().from], [false, false, 'culture@cnbtx.com']);
  process.env.MAIL_PROVIDER = 'graph'; process.env.GRAPH_TENANT_ID = 't';
  assert.deepEqual(M.config().missing, ['GRAPH_CLIENT_ID', 'GRAPH_CLIENT_SECRET', 'PUBLIC_BASE_URL']);
  process.env.GRAPH_CLIENT_ID = 'c'; process.env.GRAPH_CLIENT_SECRET = 'secret-value';
  assert.equal(M.config().configured, false, 'no app button without the site address');
  process.env.PUBLIC_BASE_URL = 'https://wearecnb.test';
  assert.equal(M.config().configured, true); assert.equal(M.config().live, false);
  process.env.MAIL_LIVE = 'true'; assert.equal(M.config().live, true);
  assert.ok(!JSON.stringify(M.publicConfig()).includes('secret-value'));
  assert.equal(M.allowed('Ana.Admin@CNBTX.com'), true);
  assert.equal(M.allowed('ana@gmail.com'), false);
  assert.equal(M.allowed('ana@cnbtx.com.evil.test'), false);
  clearEnv();
});

if (!process.env.TEST_DATABASE_URL) {
  test('email integration tests', { skip: 'TEST_DATABASE_URL not set' }, () => {});
  return;
}
const { pool, one, many, q } = require('../src/db');
const { migrate } = require('../db/migrate');
const { hashPassword } = require('../src/auth');
const { createApp } = require('../src/server');
const { passTwoStep } = require('./_two-step');

const PW = 'Test-Password-123';
let base, server, MK, admin, ccm, worker;
const sent = [];
let fail = null;
// Fake Microsoft 365: token endpoint + sendMail.
M._setFetch(async (url, opt) => {
  if (url.includes('login.microsoftonline.com')) return { ok: true, status: 200, json: async () => ({ access_token: 'tok', expires_in: 3600 }) };
  const b = JSON.parse(opt.body);
  const to = b.message.toRecipients[0].emailAddress.address;
  if (fail && fail(to)) return { ok: false, status: 403, json: async () => ({ error: { code: 'ErrorAccessDenied' } }) };
  sent.push({ url, to, subject: b.message.subject, html: b.message.body.content, auth: opt.headers.authorization });
  return { ok: true, status: 202, json: async () => ({}) };
});

class Client {
  constructor() { this.cookie = ''; }
  async req(method, path, body, form) {
    const r = await fetch(base + path, { method, redirect: 'manual', headers: { ...(this.cookie ? { cookie: this.cookie } : {}), 'x-requested-with': 'cc', ...(body ? { 'content-type': form ? 'application/x-www-form-urlencoded' : 'application/json' } : {}) }, body: body ? (form ? body : JSON.stringify(body)) : undefined });
    const sc = r.headers.get('set-cookie'); if (sc) this.cookie = sc.split(';')[0];
    const t = await r.text(); let data; try { data = JSON.parse(t); } catch { data = t; }
    return { status: r.status, data };
  }
  get(p) { return this.req('GET', p); }
  post(p, b) { return this.req('POST', p, b || {}); }
  put(p, b) { return this.req('PUT', p, b || {}); }
  del(p) { return this.req('DELETE', p); }
  async login(u) { const r = await this.post('/api/login', { username: u, password: PW }); assert.equal(r.status, 200); await passTwoStep(this, u, r.data, { one, q }); return this; }
}
async function emp(username, roles, workEmail, extra = {}) {
  return (await one(`INSERT INTO employees (emp_no, first_name, last_name, market_id, username, pass_hash, roles, work_email, personal_email, culture_committee, must_change)
    VALUES ($1,$2,'Tester',$3,$4,$5,$6,$7,'private.person@example.com',$8,false) RETURNING id`,
  ['E-' + username, username.split('.')[0], extra.market || MK, username, hashPassword(PW), roles, workEmail, !!extra.ccm])).id;
}
const draft = { subject: 'Food drive this Saturday', body: 'Hi {first_name},\n\nWe need **six** more people. https://wearecnb.com/x', button_label: 'Sign up', button_url: 'https://wearecnb.com/opp/1' };

test.before(async () => {
  clearEnv();
  process.env.MAIL_RATE_PER_MIN = '600';
  process.env.PUBLIC_BASE_URL = 'https://wearecnb.test';
  await migrate();
  await q('TRUNCATE email_recipients, email_messages, sessions, audit_log, employees RESTART IDENTITY CASCADE');
  MK = (await one(`SELECT id FROM markets WHERE name='Permian Basin'`)).id;
  const lbk = (await one(`SELECT id FROM markets WHERE name='Lubbock'`)).id;
  await emp('ana.admin', ['admin'], 'ana.admin@cnbtx.com');
  await emp('cal.ccm', ['ccm'], 'cal@cnbtx.com', { ccm: true });
  await emp('eli.emp', [], 'eli@cnbtx.com');
  await emp('lou.lbk', [], 'lou@cnbtx.com', { market: lbk });
  await emp('gus.gmail', [], 'gus@gmail.com');
  await emp('nia.none', [], null);
  server = createApp().listen(0); await new Promise(r => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
  admin = await new Client().login('ana.admin'); ccm = await new Client().login('cal.ccm'); worker = await new Client().login('eli.emp');
});
test.after(async () => { server.close(); await pool.end(); clearEnv(); });

let id;
test('permissions: employees can\'t see it; the Culture Committee writes drafts; only Administrators send', async () => {
  assert.equal((await worker.get('/api/admin/email')).status, 403);
  const me = (await ccm.get('/api/me')).data.perms;
  assert.ok(me.includes('email.draft') && !me.includes('email.send'));
  const r = await ccm.post('/api/admin/email', { ...draft, audience: {} });
  assert.equal(r.status, 200); id = r.data.id;
  assert.equal((await ccm.post(`/api/admin/email/${id}/send`, { expected: 1 })).status, 403);
  assert.equal((await ccm.post(`/api/admin/email/${id}/test`)).status, 403);
  assert.equal((await ccm.post('/api/admin/email', { ...draft, button_url: 'http://not-https.example' })).status, 400);
});

test('reach counts: CNB work email only; personal and missing emails are counted, never used', async () => {
  const r = (await admin.get('/api/admin/email')).data;
  assert.deepEqual(r.everyone, { total: 6, reach: 4, noEmail: 1, otherDomain: 1 });
  assert.equal(r.service.configured, false);
  const lub = await admin.post('/api/admin/email/reach', { audience: { markets: [(await one(`SELECT id FROM markets WHERE name='Lubbock'`)).id] } });
  assert.equal(lub.data.reach, 1);
  assert.equal((await admin.post('/api/admin/email/reach', { audience: { groups: ['committee'] } })).data.reach, 1);
  assert.ok(!JSON.stringify(r).includes('eli@cnbtx.com'), 'no employee addresses go to the browser');
});

test('drafts are held until the service is set up and turned on', async () => {
  assert.equal((await admin.post(`/api/admin/email/${id}/test`)).status, 409);
  assert.equal((await admin.post(`/api/admin/email/${id}/send`, { expected: 4 })).status, 409);
  Object.assign(process.env, { MAIL_PROVIDER: 'graph', GRAPH_TENANT_ID: 't', GRAPH_CLIENT_ID: 'c', GRAPH_CLIENT_SECRET: 's', PUBLIC_BASE_URL: 'https://wearecnb.test', MAIL_RATE_PER_MIN: '600' });
  assert.equal((await admin.post(`/api/admin/email/${id}/send`, { expected: 4 })).status, 409, 'set up but MAIL_LIVE is off');
  const t = await admin.post(`/api/admin/email/${id}/test`);
  assert.equal(t.status, 200);
  assert.equal(sent.length, 1); assert.equal(sent[0].to, 'ana.admin@cnbtx.com');
  assert.ok(sent[0].url.endsWith('/users/culture%40cnbtx.com/sendMail'));
  assert.ok(sent[0].subject.startsWith('[Test] ')); assert.ok(sent[0].html.includes('Hi ana'));
  assert.equal((await one(`SELECT status FROM email_messages WHERE id=$1`, [id])).status, 'draft');
});

test('sending: one email per person, everyone with a CNB work email gets it (no opt-out), log keeps ids not addresses, sent drafts are locked', async () => {
  sent.length = 0;
  process.env.MAIL_LIVE = 'true';
  const lou = await one(`SELECT id FROM employees WHERE username='lou.lbk'`);
  // Employees can't turn work emails off: the old Profile switch is gone, and a leftover opt-out flag is ignored.
  const louC = await new Client().login('lou.lbk');
  assert.equal((await louC.put('/api/email-prefs', { on: false })).status, 404);
  await q(`UPDATE employees SET email_optout_at=now() WHERE id=$1`, [lou.id]);
  fail = to => to === 'cal@cnbtx.com';
  const r = await admin.post(`/api/admin/email/${id}/send`, { expected: 4 });
  assert.equal(r.status, 200); assert.equal(r.data.people, 4);
  for (let i = 0; i < 50 && (await one(`SELECT status FROM email_messages WHERE id=$1`, [id])).status !== 'sent'; i++) await new Promise(res => setTimeout(res, 100));
  fail = null;
  assert.deepEqual(sent.map(s => s.to).sort(), ['ana.admin@cnbtx.com', 'eli@cnbtx.com', 'lou@cnbtx.com']);
  assert.ok(sent.every(s => !/email\/stop|Stop these emails/.test(s.html)), 'no opt-out link in work emails');
  const rows = await many(`SELECT employee_id, status, error FROM email_recipients WHERE message_id=$1 ORDER BY employee_id`, [id]);
  assert.equal(rows.length, 4);
  assert.equal(rows.find(x => x.status === 'failed').error.includes('ErrorAccessDenied'), true);
  assert.equal(rows.find(x => x.employee_id === lou.id).status, 'sent');
  const cols = (await many(`SELECT column_name FROM information_schema.columns WHERE table_name='email_recipients'`)).map(x => x.column_name);
  assert.ok(!cols.some(c => /mail|address/.test(c)), 'no address column in the send log');
  const a = await one(`SELECT detail FROM audit_log WHERE action='email.sent'`);
  assert.equal(a.detail.people, 4); assert.ok(!JSON.stringify(a.detail).includes('@'));
  const d = (await admin.get(`/api/admin/email/${id}`)).data.message;
  assert.deepEqual([d.status, d.n_sent, d.n_failed], ['sent', 3, 1]);
  assert.equal((await admin.put(`/api/admin/email/${id}`, draft)).status, 409);
  assert.equal((await admin.del(`/api/admin/email/${id}`)).status, 409);
  assert.equal((await admin.post(`/api/admin/email/${id}/send`, { expected: 4 })).status, 409);
});

test('old stop links from earlier emails explain work emails stay on and change nothing; migration clears old opt-outs with an audit row', async () => {
  const eli = await one(`SELECT id FROM employees WHERE username='eli.emp'`);
  await q(`UPDATE employees SET email_token='old-token-from-an-earlier-email-1234' WHERE id=$1`, [eli.id]);
  const anon = new Client();
  const g = await anon.get('/email/stop?t=old-token-from-an-earlier-email-1234');
  assert.equal(g.status, 200); assert.ok(g.data.includes("can't be turned off"));
  const p = await anon.req('POST', '/email/stop', 't=old-token-from-an-earlier-email-1234', true);
  assert.equal(p.status, 200);
  assert.equal((await one(`SELECT email_optout_at FROM employees WHERE id=$1`, [eli.id])).email_optout_at, null);
  assert.equal((await worker.get('/api/email-prefs')).status, 404);
  // Deploy migration: anyone who had opted out is opted back in, with the old date kept in the audit log.
  await q(`UPDATE employees SET email_optout_at='2026-12-12T15:00:00Z' WHERE id=$1`, [eli.id]);
  await migrate();
  assert.equal((await one(`SELECT email_optout_at FROM employees WHERE id=$1`, [eli.id])).email_optout_at, null);
  const a = await one(`SELECT actor_id, detail FROM audit_log WHERE action='email.optout.cleared' AND target=$1`, ['employee:' + eli.id]);
  assert.ok(a && a.actor_id === null && a.detail.opted_out_at.startsWith('2026-12-12'));
});

test('Postmark: same rules, sends with the server token on the transactional stream, no unsubscribe header', async () => {
  clearEnv();
  Object.assign(process.env, { MAIL_PROVIDER: 'postmark', POSTMARK_SERVER_TOKEN: 'pm-token', MAIL_LIVE: 'true', PUBLIC_BASE_URL: 'https://wearecnb.test' });
  const calls = [];
  M._setFetch(async (url, opt) => { calls.push({ url, opt }); return { ok: true, status: 200, json: async () => ({ ErrorCode: 0, MessageID: 'pm-1' }) }; });
  const r = await M.deliver('eli@cnbtx.com', { subject: 's', html: '<p>h</p>', text: 't' });
  assert.equal(r.id, 'pm-1');
  const b = JSON.parse(calls[0].opt.body);
  assert.equal(calls[0].opt.headers['X-Postmark-Server-Token'], 'pm-token');
  assert.equal(b.From, 'CNB Culture Committee <culture@cnbtx.com>'); assert.equal(b.MessageStream, 'outbound');
  assert.equal(b.Headers, undefined);
  await assert.rejects(M.deliver('someone@gmail.com', { subject: 's', html: 'h', text: 't' }), /not a CNB work email/);
});
