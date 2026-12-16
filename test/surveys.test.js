'use strict';
// Survey tests against a real PostgreSQL database (TEST_DATABASE_URL; tables are wiped first).
// Covers what "done" means: three templates in Test mode with Spanish versions, employee-only anonymous surveys,
// the customer survey's branching, follow-ups only with consent, and confidential results.
const test = require('node:test');
const assert = require('node:assert/strict');

if (!process.env.TEST_DATABASE_URL) {
  test('survey tests', { skip: 'TEST_DATABASE_URL not set' }, () => {});
  return;
}
process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
process.env.LOGIN_RATE_LIMIT = process.env.LOGIN_RATE_LIMIT || '5000';
process.env.SURVEY_RATE_LIMIT = '1000';
process.env.SURVEY_SAMPLE_DATA = '1';
const PW = 'Survey-Test-Password-1';
process.env.DEMO_PASSWORD = PW;

const { pool, one, many, q } = require('../src/db');
const { migrate } = require('../db/migrate');
const { seedHub } = require('../db/hub-seed');
const { hashPassword } = require('../src/auth');
const { createApp } = require('../src/server');

let base, server;
class Client {
  constructor() { this.cookie = ''; }
  async req(method, path, body) {
    const r = await fetch(base + path, { method, redirect: 'manual', headers: { ...(this.cookie ? { cookie: this.cookie } : {}), 'x-requested-with': 'cc', ...(body !== undefined ? { 'content-type': 'application/json' } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
    const sc = r.headers.get('set-cookie'); if (sc) this.cookie = sc.split(';')[0];
    const text = await r.text(); let data; try { data = JSON.parse(text); } catch { data = text; }
    return { status: r.status, data, headers: r.headers };
  }
  get(p) { return this.req('GET', p); }
  post(p, b) { return this.req('POST', p, b || {}); }
  patch(p, b) { return this.req('PATCH', p, b || {}); }
  async login(u) { const r = await this.post('/api/login', { username: u, password: PW }); assert.equal(r.status, 200, `${u}: ${JSON.stringify(r.data)}`); return this; }
}
const as = u => new Client().login(u);
let admin, mkt, comp, branch, outsider, anon, ids;
const S = {};

test.before(async () => {
  await migrate();
  await q(`TRUNCATE sv_followups, sv_links, sv_responses, sv_shoutouts, sv_pulse, sv_surveys, hub_metrics, hub_imports, hub_goals, hub_reviews, hub_snapshots, hub_docs, hub_month_assets, hub_assets, hub_channels, hub_months, hub_comments, hub_votes,
           hub_ideas, hub_products, hub_files, hub_overrides, hub_members, hub_templates, sessions, audit_log RESTART IDENTITY CASCADE`);
  await q(`DELETE FROM settings WHERE key='survey_templates_loaded'`);
  await q(`DELETE FROM employees WHERE username LIKE 'demo.%' OR username IN ('outsider','teller')`);
  await seedHub();
  const mk = await one(`SELECT id FROM markets WHERE name='Permian Basin'`);
  await q(`INSERT INTO employees (emp_no, first_name, last_name, market_id, username, pass_hash, must_change, role_group) VALUES ('T-outsider','Out','Sider',$1,'outsider',$2,false,'Operations'),('T-teller','Tess','Teller',$1,'teller',$2,false,'Branch')`, [mk.id, hashPassword(PW)]);
  server = createApp().listen(0); await new Promise(r => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
  [admin, mkt, comp, branch, outsider] = await Promise.all(['demo.admin', 'demo.marketing', 'demo.compliance', 'demo.branchmgr', 'outsider'].map(as));
  anon = new Client();
  for (const s of await many('SELECT id, template_key, public_code FROM sv_surveys WHERE parent_id IS NULL')) S[s.template_key] = s;
  ids = Object.fromEntries((await many(`SELECT username, id FROM employees WHERE username IN ('demo.admin','demo.marketing','outsider','teller')`)).map(r => [r.username, r.id]));
});
test.after(async () => { server.close(); await pool.end(); });

test('all three templates load in Test mode, in English, each with a Spanish version marked translation needed', async () => {
  const rows = await many('SELECT template_key, lang, status, translation_status, parent_id FROM sv_surveys ORDER BY id');
  for (const key of ['year_end', 'customer_product', 'frontline']) {
    const en = rows.find(r => r.template_key === key && r.lang === 'en'); const es = rows.find(r => r.template_key === key && r.lang === 'es');
    assert.equal(en.status, 'test'); assert.equal(es.status, 'test'); assert.equal(es.translation_status, 'needed'); assert.ok(es.parent_id);
  }
  const list = await mkt.get('/api/hub/surveys');
  assert.equal(list.status, 200); assert.equal(list.data.surveys.length, 3); assert.equal(list.data.templates.length, 3);
  const ye = await mkt.get('/api/hub/surveys/' + S.year_end.id);
  const texts = ye.data.definition.sections.flatMap(s => s.questions.map(x => x.text));
  assert.equal(texts.length, 30); assert.ok(texts.every(t => !/^\s*\d+[.)]/.test(t)), 'no typed numbering in question text');
  assert.equal(ye.data.numbers.q30, 30);
  // Re-running the seed doesn't load them twice.
  await seedHub(); assert.equal((await one('SELECT count(*)::int n FROM sv_surveys')).n, 6);
});

test('survey results are their own permission: off for every role, Admin included, until someone turns it on', async () => {
  const tmpl = await many('SELECT key, grants FROM hub_templates');
  for (const t of tmpl) assert.ok(!t.grants.some(p => p.startsWith('results.')), `${t.key} has no results permission`);
  assert.equal((await mkt.get(`/api/hub/surveys/${S.year_end.id}/results`)).status, 403);
  assert.equal((await comp.get(`/api/hub/surveys/${S.year_end.id}/results`)).status, 403);
  assert.equal((await mkt.get('/api/hub/surveys/scorecard')).status, 403);
  assert.equal((await admin.get(`/api/hub/surveys/${S.year_end.id}/results`)).status, 200, 'demo.admin was given it one-off for the demo');
  // A custom role template can't carry it either.
  const copy = await admin.post('/api/hub/admin/templates', { from: 'admin', name: 'Results role' });
  await admin.patch('/api/hub/admin/templates/' + copy.data.key, { grants: ['surveys.view', 'results.view'] });
  assert.deepEqual((await one('SELECT grants FROM hub_templates WHERE key=$1', [copy.data.key])).grants, ['surveys.view']);
  // Turning it on for one person works, and is audited.
  await admin.req('PUT', `/api/hub/admin/members/${ids['demo.marketing']}/perm`, { perm: 'results.view', state: 'grant' });
  assert.equal((await mkt.get(`/api/hub/surveys/${S.year_end.id}/results`)).status, 200);
  await admin.req('PUT', `/api/hub/admin/members/${ids['demo.marketing']}/perm`, { perm: 'results.view', state: 'role' });
  assert.equal((await mkt.get(`/api/hub/surveys/${S.year_end.id}/results`)).status, 403);
  assert.ok(await one(`SELECT 1 FROM audit_log WHERE action='hub.access.perm' AND detail->>'perm'='results.view'`));
});

test('employee surveys open only to signed-in employees; no public page', async () => {
  assert.equal((await anon.get(`/api/surveys/${S.year_end.id}`)).status, 401);
  assert.equal((await anon.post(`/api/surveys/${S.year_end.id}/responses`, { answers: { q1: 9 } })).status, 401);
  const page = await anon.get(`/hub/s/${S.year_end.id}`); assert.match(page.data, /Sign in/);
  assert.equal((await anon.get(`/api/public/surveys/${S.year_end.id}`)).status, 404);
  // In Test mode only survey builders can open it.
  assert.equal((await outsider.get(`/api/surveys/${S.year_end.id}`)).status, 404);
  assert.equal((await mkt.get(`/api/surveys/${S.year_end.id}`)).status, 200);
  // Live: every signed-in employee, including people without Team Hub access.
  await q(`UPDATE sv_surveys SET status='live', opens_on=CURRENT_DATE - 1, closes_on=CURRENT_DATE + 13 WHERE id=$1`, [S.year_end.id]);
  const o = await outsider.get(`/api/surveys/${S.year_end.id}`); assert.equal(o.status, 200);
  const pageIn = await outsider.get(`/hub/s/${S.year_end.id}`); assert.equal(pageIn.status, 200); assert.match(pageIn.data, /survey\.js/);
  assert.equal((await outsider.get('/hub/')).status, 404, 'the rest of the hub stays closed');
  assert.deepEqual((await outsider.get('/api/surveys/open')).data.map(x => x.id), [S.year_end.id]);
});

test('anonymous surveys never record who answered', async () => {
  const before = (await one('SELECT count(*)::int n FROM audit_log')).n;
  const r = await outsider.post(`/api/surveys/${S.year_end.id}/responses`, { answers: { q1: 10, q2: 'My account 1234567890 is fine', q13: 4, q28: 'Permian Basin', q21: ['None of these'], q22: 'x' } });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.ok(r.data.shoutout, 'thank-you screen offers the separate shout-out form');
  const cols = (await many(`SELECT column_name FROM information_schema.columns WHERE table_name='sv_responses'`)).map(c => c.column_name);
  assert.ok(!cols.some(c => /employee|user|ip|created_at|submitted_at/.test(c)), 'no person, IP or time-of-day column: ' + cols.join(','));
  const row = await one(`SELECT * FROM sv_responses WHERE survey_id=$1 AND kind='live'`, [S.year_end.id]);
  assert.equal(row.answers.q2, 'My account [number removed] is fine', 'account-number-like strings are removed');
  assert.equal((await one('SELECT count(*)::int n FROM audit_log')).n, before, 'the submit is not written to the audit log');
  // The shout-out is separate and does record names.
  await outsider.post('/api/surveys/shoutouts', { to_name: 'Tess Teller', message: 'Thanks for the help!' });
  const so = await one('SELECT * FROM sv_shoutouts WHERE kind=$1', ['live']);
  assert.equal(so.from_id, ids.outsider); assert.equal(so.to_id, ids.teller);
  assert.ok(!('response_id' in so), 'not linked to the survey response');
});

test('results hide groups under 5, group by one question at a time, and back-fill suppression', async () => {
  const r = await admin.get(`/api/hub/surveys/${S.year_end.id}/results`);
  assert.equal(r.data.locked, true, 'one live response: nothing shown'); assert.ok(r.data.participation, 'participation by market still shows');
  // 1 earlier + 13 now: Lubbock 3, DFW 5, Permian Basin 6.
  for (let i = 0; i < 13; i++) await outsider.post(`/api/surveys/${S.year_end.id}/responses`, { answers: { q1: 8, q13: 5, q17: 4, q28: i < 3 ? 'Lubbock' : i < 8 ? 'DFW' : 'Permian Basin', q30: i < 4 ? 'Under 1' : '1–3' } });
  const ok = await admin.get(`/api/hub/surveys/${S.year_end.id}/results?by=market`);
  assert.equal(ok.status, 200); assert.equal(ok.data.n, 14);
  const g = Object.fromEntries(ok.data.grouped.groups.map(x => [x.label, x]));
  assert.equal(g.Lubbock.hidden, true); assert.ok(!('n' in g.Lubbock) && !('enps' in g.Lubbock));
  assert.equal(g.DFW.hidden, true, 'next-smallest group hidden too, so Lubbock cannot be worked out by subtraction');
  assert.ok(!g['Permian Basin'].hidden); assert.equal(g['Permian Basin'].n, 6);
  assert.ok(ok.data.participation.some(p => p.market === 'Permian Basin' && p.responses === 6));
  assert.equal((await admin.get(`/api/hub/surveys/${S.year_end.id}/results?by=market&by=role`)).status, 400, 'never two groupings together');
  assert.equal((await admin.get(`/api/hub/surveys/${S.year_end.id}/results?by=branch`)).status, 400);
  // Years: Under 1 = 4 (hidden). Only one hidden group, so the next smallest is hidden too.
  const yrs = await admin.get(`/api/hub/surveys/${S.year_end.id}/results?by=years`);
  const shown = yrs.data.grouped.groups.filter(x => !x.hidden);
  assert.ok(yrs.data.grouped.groups.filter(x => x.hidden).length >= 2);
  assert.ok(shown.every(x => x.n >= 5));
  await q(`UPDATE sv_surveys SET status='test' WHERE id=$1`, [S.year_end.id]);
});

test('frontline survey is limited to Branch, Lending and Branch management', async () => {
  await q(`UPDATE sv_surveys SET status='live', opens_on=CURRENT_DATE - 1, closes_on=CURRENT_DATE + 20 WHERE id=$1`, [S.frontline.id]);
  assert.equal((await outsider.get(`/api/surveys/${S.frontline.id}`)).status, 404, 'Operations role group is not eligible');
  assert.equal((await outsider.post(`/api/surveys/${S.frontline.id}/responses`, { answers: { f2: 'Other' } })).status, 404);
  const t = await as('teller');
  assert.equal((await t.get(`/api/surveys/${S.frontline.id}`)).status, 200);
  assert.equal((await t.post(`/api/surveys/${S.frontline.id}/responses`, { answers: { f1: { 0: 4, 1: 2 }, f8: ['Short product cards', 'Practice scenarios', 'Simpler forms'] } })).status, 400, 'choose up to 2');
  assert.equal((await t.post(`/api/surveys/${S.frontline.id}/responses`, { answers: { f1: { 0: 4, 1: 2 }, f4: 'Early direct deposit', f10: { role: 'Branch', market: 'DFW' } } })).status, 200);
  await q(`UPDATE sv_surveys SET status='test' WHERE id=$1`, [S.frontline.id]);
  const res = await admin.get(`/api/hub/surveys/${S.frontline.id}/results`);
  assert.equal(res.data.heat.length, 8); assert.ok(res.data.ideas.length > 0);
  const send = await admin.post(`/api/hub/surveys/${S.frontline.id}/ideas/${res.data.ideas[0].rid}/brainstorm`);
  assert.equal(send.status, 200);
  assert.match((await one('SELECT body FROM hub_ideas WHERE id=$1', [send.data.id])).body, /^From the Frontline Product Survey/);
  assert.equal((await admin.post(`/api/hub/surveys/${S.frontline.id}/ideas/${res.data.ideas[0].rid}/brainstorm`)).status, 400, 'only once');
});

test('customer survey: personal and business paths branch correctly', async () => {
  const code = S.customer_product.public_code;
  assert.equal((await anon.get(`/api/public/surveys/${code}`)).status, 404, 'Test mode: not public yet');
  const pre = await mkt.get(`/api/public/surveys/${code}`); assert.equal(pre.status, 200); assert.equal(pre.data.test, true);
  await q(`UPDATE sv_surveys SET status='live' WHERE id=$1`, [S.customer_product.id]);
  const d = (await anon.get(`/api/public/surveys/${code}`)).data;
  const Core = require('../public/survey-core');
  const ids2 = a => Core.visible(d.definition, a).map(x => x.id);
  assert.deepEqual(ids2({ path: 'Personal' }), ['path', 'p1', 'p2', 'p3', 'p5', 'p6', 'p7', 'p8', 'p9']);
  assert.ok(ids2({ path: 'Personal', p3: ['Mortgage'] }).includes('p4'), 'Q4 shows when Q3 is not "none"');
  assert.ok(!ids2({ path: 'Personal', p3: ['None'] }).includes('p4'));
  assert.deepEqual(ids2({ path: 'Business' }), ['path', 'b1', 'b2', 'b3', 'b4', 'b5', 'b6', 'b7', 'b8', 'b9', 'also_personal']);
  assert.deepEqual(ids2({ path: 'Business', also_personal: 'Yes' }).slice(-8), ['also_personal', 'p1', 'p2', 'p3', 'p5', 'p6', 'p7', 'p8'], 'personal questions come after the business path, without a second contact question');
  // Server drops answers from the other path.
  const r = await anon.post(`/api/public/surveys/${code}/responses`, { answers: { path: 'Personal', p8: 9, b7: 3, b1: 'Energy' } });
  assert.equal(r.status, 200);
  const row = await one(`SELECT * FROM sv_responses WHERE survey_id=$1 AND kind='live' ORDER BY id DESC LIMIT 1`, [S.customer_product.id]);
  assert.equal(row.path, 'personal'); assert.ok(!('b7' in row.answers) && !('b1' in row.answers));
  const both = await anon.post(`/api/public/surveys/${code}/responses`, { answers: { path: 'Business', b7: 8, also_personal: 'Yes', p8: 10 } });
  assert.equal(both.status, 200);
  assert.equal((await one(`SELECT path FROM sv_responses WHERE survey_id=$1 ORDER BY id DESC LIMIT 1`, [S.customer_product.id])).path, 'both');
  assert.equal((await anon.post(`/api/public/surveys/${code}/responses`, { answers: { p8: 9 } })).status, 400, 'path question is required');
});

test('customer follow-up card is created only when the consent box is checked', async () => {
  const code = S.customer_product.public_code;
  const n0 = (await one(`SELECT count(*)::int n FROM sv_followups WHERE kind='live'`)).n;
  await anon.post(`/api/public/surveys/${code}/responses`, { answers: { path: 'Personal', p6: ['Buy or refinance a home'], p9: { name: 'No Consent', phone: '432-555-0199', consent: false } } });
  assert.equal((await one(`SELECT count(*)::int n FROM sv_followups WHERE kind='live'`)).n, n0, 'no card without consent');
  const raw = JSON.stringify((await one(`SELECT answers FROM sv_responses ORDER BY id DESC LIMIT 1`)).answers);
  assert.ok(!raw.includes('No Consent') && !raw.includes('555-0199'), 'details typed without consent are not kept');
  const ok = await anon.post(`/api/public/surveys/${code}/responses`, { answers: { path: 'Personal', p3: ['Auto loan'], p6: ['Buy or refinance a home'], p9: { name: 'Yes Consent', phone: '432-555-0100', consent: true } } });
  assert.equal(ok.data.followup, true);
  const f = await one(`SELECT * FROM sv_followups WHERE kind='live' ORDER BY id DESC LIMIT 1`);
  assert.equal(f.name, 'Yes Consent'); assert.deepEqual(f.tags.sort(), ['Auto loan', 'Buy or refinance a home']);
  assert.deepEqual(f.products.sort(), ['mortgage', 'personalloans']);
  assert.equal(f.consent_text, 'Yes, CNB may contact me about this request.');
  assert.ok(f.owner_id, 'routed to the product owner');
  const raw2 = JSON.stringify((await one(`SELECT answers FROM sv_responses ORDER BY id DESC LIMIT 1`)).answers);
  assert.ok(!raw2.includes('Yes Consent'), 'contact details live only on the follow-up card');
  // Business path: tags from business Q6 and Q5.
  await anon.post(`/api/public/surveys/${code}/responses`, { answers: { path: 'Business', b5: ['Payroll'], b6: 'Check or payment fraud', b9: { email: 'owner@example.com', consent: true } } });
  const fb = await one(`SELECT * FROM sv_followups WHERE kind='live' ORDER BY id DESC LIMIT 1`);
  assert.deepEqual(fb.products.sort(), ['ach', 'positivepay']);
  // Bot trap and source tags.
  const link = await mkt.post(`/api/hub/surveys/${S.customer_product.id}/links`, { source: 'Teller line', branch: 'Tremont' });
  await anon.post(`/api/public/surveys/${link.data.code}/responses`, { answers: { path: 'Personal', p8: 7 } });
  const tagged = await one(`SELECT source, branch FROM sv_responses ORDER BY id DESC LIMIT 1`);
  assert.deepEqual(tagged, { source: 'Teller line', branch: 'Tremont' });
  const qr = await mkt.get(`/api/hub/surveys/${S.customer_product.id}/links/${link.data.code}/qr.svg`);
  assert.match(qr.data, /^<svg/);
  // Follow-up cards: an owner sees their own; without Survey results nobody sees others'.
  const mine = await mkt.get('/api/hub/surveys/followups');
  assert.ok(mine.data.followups.every(x => x.owner_id === ids['demo.marketing']));
  await q(`UPDATE sv_surveys SET status='test' WHERE id=$1`, [S.customer_product.id]);
});

test('customer results: awareness gap, business at other banks, NPS by path, filters and export', async () => {
  const r = await admin.get(`/api/hub/surveys/${S.customer_product.id}/results`);
  assert.equal(r.data.sample, true);
  assert.ok(r.data.aware.length >= 13); for (let i = 1; i < r.data.aware.length; i++) assert.ok(r.data.aware[i - 1].pct >= r.data.aware[i].pct, 'sorted largest first');
  assert.ok(r.data.otherBanks.items.length); assert.ok(r.data.nps.personal.n && r.data.nps.business.n);
  const biz = await admin.get(`/api/hub/surveys/${S.customer_product.id}/results?path=business`);
  assert.equal(biz.data.nps.personal.n, biz.data.paths.both, 'business filter keeps only business and both');
  const csv = await admin.get(`/api/hub/surveys/${S.customer_product.id}/results/didnt-know.csv`);
  assert.match(csv.data, /^Product,Path,Answered/);
  assert.equal((await mkt.get(`/api/hub/surveys/${S.customer_product.id}/results/didnt-know.csv`)).status, 403);
});

test('going Live clears test and sample answers; customer surveys need Compliance approval first; Spanish needs an approved translation', async () => {
  const c = await mkt.post(`/api/hub/surveys/${S.customer_product.id}/status`, { status: 'live' });
  assert.equal(c.status, 400); assert.match(c.data.error, /Compliance/);
  const es = await one('SELECT id FROM sv_surveys WHERE parent_id=$1', [S.year_end.id]);
  const e = await admin.post(`/api/hub/surveys/${es.id}/status`, { status: 'live' }); assert.equal(e.status, 400);
  assert.equal((await mkt.post(`/api/hub/surveys/${es.id}/translation`, { status: 'approved' })).status, 400, 'only Compliance approves a translation');
  const ye = await admin.post(`/api/hub/surveys/${S.year_end.id}/status`, { status: 'live' }); assert.equal(ye.status, 200);
  assert.equal((await one(`SELECT count(*)::int n FROM sv_responses WHERE survey_id=$1 AND kind <> 'live'`, [S.year_end.id])).n, 0);
  assert.equal((await admin.patch(`/api/hub/surveys/${S.year_end.id}`, { definition: { sections: [] } })).status, 400, 'questions lock once Live');
  assert.equal((await admin.patch(`/api/hub/surveys/${S.year_end.id}`, { min_group: 3 })).status, 400, 'anonymous minimum stays at 5 or more');
});

test('scorecard puts the year-end questions on the pulse trend line', async () => {
  await q(`UPDATE sv_surveys SET status='test' WHERE id=$1`, [S.year_end.id]);
  await admin.post(`/api/hub/surveys/${S.year_end.id}/sample`);
  const r = await admin.get('/api/hub/surveys/scorecard');
  assert.equal(r.status, 200);
  const ye = r.data.series.find(x => x.kind === 'Year-End Survey');
  assert.ok(ye && Number.isFinite(ye.enps) && Number.isFinite(ye.recognized) && Number.isFinite(ye.product_confidence));
  assert.ok(r.data.series.filter(x => x.kind === 'Quarterly pulse').length >= 3);
});

test("Eddie's own account (emontoya) gets Team Hub Admin + Survey results once, and a later removal sticks", async () => {
  const mk = await one(`SELECT id FROM markets WHERE name='Permian Basin'`);
  await q(`DELETE FROM employees WHERE username='emontoya'`);
  await q(`DELETE FROM settings WHERE key='hub_owner_access_v1'`);
  const e = await one(`INSERT INTO employees (emp_no, first_name, last_name, market_id, username, pass_hash, must_change) VALUES ('T-emontoya','Eddie','Montoya',$1,'emontoya',$2,false) RETURNING id`, [mk.id, hashPassword(PW)]);
  const { seedSurveys } = require('../db/survey-seed');
  await seedSurveys();
  const m = await one('SELECT roles, scope FROM hub_members WHERE employee_id=$1', [e.id]);
  assert.deepEqual(m.roles, ['admin']); assert.equal(m.scope, 'all');
  const eddie = await as('emontoya');
  assert.equal((await eddie.get('/api/hub/surveys')).status, 200);
  assert.equal((await eddie.get(`/api/hub/surveys/${S.year_end.id}/results`)).status, 200);
  // Someone takes results away on purpose: a restart does not put it back.
  await q(`UPDATE hub_overrides SET effect='deny' WHERE employee_id=$1 AND perm='results.view'`, [e.id]);
  await seedSurveys();
  assert.equal((await one(`SELECT effect FROM hub_overrides WHERE employee_id=$1 AND perm='results.view'`, [e.id])).effect, 'deny');
});

test('after sample data is cleared (the live site), a restart still loads the 3 surveys and Eddie\'s access', async () => {
  await q(`INSERT INTO settings (key, value) VALUES ('sample_data_cleared', '{}') ON CONFLICT (key) DO NOTHING`);
  await q(`TRUNCATE sv_followups, sv_links, sv_responses, sv_shoutouts, sv_surveys RESTART IDENTITY CASCADE`);
  await q(`DELETE FROM settings WHERE key IN ('survey_templates_loaded','hub_owner_access_v1')`);
  const e = await one(`SELECT id FROM employees WHERE username='emontoya'`);
  await q('DELETE FROM hub_members WHERE employee_id=$1', [e.id]);
  try {
    await seedHub();
    const rows = await many(`SELECT template_key, status, anonymous FROM sv_surveys WHERE parent_id IS NULL ORDER BY template_key`);
    assert.deepEqual(rows.map(r => [r.template_key, r.status, r.anonymous]), [['customer_product', 'test', false], ['frontline', 'test', true], ['year_end', 'test', true]]);
    assert.ok(await one(`SELECT 1 FROM hub_members WHERE employee_id=$1 AND 'admin' = ANY(roles)`, [e.id]));
    assert.equal((await one(`SELECT effect FROM hub_overrides WHERE employee_id=$1 AND perm='results.view'`, [e.id])).effect, 'grant');
  } finally {
    await q(`DELETE FROM settings WHERE key='sample_data_cleared'`);
  }
});
