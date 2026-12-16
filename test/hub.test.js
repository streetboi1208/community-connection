'use strict';
// Team Hub permission tests against a real PostgreSQL database (TEST_DATABASE_URL; every table is wiped first).
// Covers the role checks Eddie listed: Contributor only captures and comments, Compliance approves but can't edit,
// a Branch manager sees only their own branch, and nobody can approve an item they created.
const test = require('node:test');
const assert = require('node:assert/strict');

if (!process.env.TEST_DATABASE_URL) {
  test('team hub tests', { skip: 'TEST_DATABASE_URL not set' }, () => {});
  return;
}
process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
process.env.LOGIN_RATE_LIMIT = process.env.LOGIN_RATE_LIMIT || '5000';
const PW = 'Hub-Test-Password-1';
process.env.DEMO_PASSWORD = PW;

const { pool, one, q } = require('../src/db');
const { migrate } = require('../db/migrate');
const { seedHub } = require('../db/hub-seed');
const { hashPassword } = require('../src/auth');
const { createApp } = require('../src/server');
const { passTwoStep } = require('./_two-step');

let base, server;
class Client {
  constructor() { this.cookie = ''; this.headers = {}; }
  async req(method, path, body, { raw, type } = {}) {
    const r = await fetch(base + path, {
      method, redirect: 'manual',
      headers: { ...(this.cookie ? { cookie: this.cookie } : {}), 'x-requested-with': 'cc', ...this.headers, ...(body !== undefined ? { 'content-type': type || 'application/json' } : {}) },
      body: body === undefined ? undefined : (raw ? body : JSON.stringify(body))
    });
    const sc = r.headers.get('set-cookie'); if (sc) this.cookie = sc.split(';')[0];
    const text = await r.text(); let data; try { data = JSON.parse(text); } catch { data = text; }
    return { status: r.status, data, headers: r.headers };
  }
  get(p) { return this.req('GET', p); }
  post(p, b) { return this.req('POST', p, b || {}); }
  put(p, b) { return this.req('PUT', p, b || {}); }
  patch(p, b) { return this.req('PATCH', p, b || {}); }
  del(p) { return this.req('DELETE', p); }
  async login(u) { const r = await this.post('/api/login', { username: u, password: PW }); assert.equal(r.status, 200, `${u}: ${JSON.stringify(r.data)}`); await passTwoStep(this, u, r.data, { one, q }); return this; }
}
const as = u => new Client().login(u);
const id = async u => (await one('SELECT id FROM employees WHERE username=$1', [u])).id;
let admin, mkt, comp, prod, bm, lbk, contrib, viewer;

test.before(async () => {
  await migrate();
  await q(`TRUNCATE hub_metrics, hub_imports, hub_goals, hub_reviews, hub_snapshots, hub_docs, hub_month_assets, hub_assets, hub_channels, hub_months, hub_comments, hub_votes,
           hub_ideas, hub_products, hub_files, hub_overrides, hub_members, hub_templates, sessions, audit_log RESTART IDENTITY CASCADE`);
  await q(`DELETE FROM employees WHERE username LIKE 'demo.%' OR username='outsider'`);
  await seedHub();
  const mk = await one(`SELECT id FROM markets WHERE name='Permian Basin'`);
  await q(`INSERT INTO employees (emp_no, first_name, last_name, market_id, username, pass_hash, must_change) VALUES ('T-outsider','Out','Sider',$1,'outsider',$2,false)`, [mk.id, hashPassword(PW)]);
  server = createApp().listen(0); await new Promise(r => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
  [admin, mkt, comp, prod, bm, lbk, contrib, viewer] = await Promise.all(['demo.admin', 'demo.marketing', 'demo.compliance', 'demo.product', 'demo.branchmgr', 'demo.lubbock', 'demo.employee', 'demo.viewer'].map(as));
});
test.after(async () => { server.close(); await pool.end(); });

test('signed-out visitors see nothing; search engines are told to stay out', async () => {
  const anon = new Client();
  assert.equal((await anon.get('/api/hub/me')).status, 401);
  assert.equal((await anon.get('/api/hub/ideas')).status, 401);
  assert.equal((await anon.get('/api/hub/dash/branches')).status, 401);
  const page = await anon.get('/hub/');
  assert.equal(page.status, 200);
  assert.match(page.data, /Sign in/);
  assert.doesNotMatch(page.data, /hub\.js|Brainstorm|Calendar/, 'sign-in page holds no hub content');
  assert.equal(page.headers.get('x-robots-tag'), require('../src/robots').TAG);
  assert.equal((await anon.get('/hub/hub.js')).status, 302, 'app code is not served to signed-out visitors');
  const robots = (await anon.get('/robots.txt')).data;
  assert.match(robots, /User-agent: \*\nDisallow: \/\n/);
  assert.doesNotMatch(robots, /hub/, 'robots.txt does not name the hub');
  const sw = await anon.get('/sw.js'); assert.match(sw.data, /api\|preview\|kiosk\|hub/, 'service worker skips /hub');
  const home = await anon.get('/'); assert.doesNotMatch(home.data, /\/hub/, 'not linked from public pages');
});

test('signed-in employees without Team Hub access are refused', async () => {
  const o = await as('outsider');
  assert.equal((await o.get('/api/hub/me')).status, 403);
  assert.equal((await o.get('/hub/')).status, 404);
  assert.equal((await o.post('/api/hub/ideas', { body: 'sneaky' })).status, 403);
});

test('Contributor can only capture, comment and vote (plus view products and the published calendar)', async () => {
  const me = (await contrib.get('/api/hub/me')).data;
  assert.deepEqual(me.perms, ['brainstorm.comment', 'brainstorm.view', 'calendar.view', 'capture.add', 'capture.view', 'products.view']);
  const idea = await contrib.post('/api/hub/ideas', { body: 'Coffee and switch kits at the Odessa lobby' });
  assert.equal(idea.status, 200);
  const row = await one('SELECT col, created_by FROM hub_ideas WHERE id=$1', [idea.data.id]);
  assert.equal(row.col, 'new', 'lands in New ideas');
  assert.equal((await contrib.post(`/api/hub/comments/idea/${idea.data.id}`, { body: 'Great idea' })).status, 200);
  assert.equal((await contrib.post(`/api/hub/ideas/${idea.data.id}/vote`)).status, 200);
  // nothing else
  assert.equal((await contrib.post(`/api/hub/ideas/${idea.data.id}/move`, { col: 'exploring' })).status, 403);
  assert.equal((await contrib.patch(`/api/hub/ideas/${idea.data.id}`, { body: 'x' })).status, 403);
  assert.equal((await contrib.del(`/api/hub/ideas/${idea.data.id}`)).status, 403);
  assert.equal((await contrib.patch('/api/hub/products/checking', { ad_copy: 'x' })).status, 403);
  assert.equal((await contrib.put('/api/hub/calendar/2027-01', { hook: 'x' })).status, 403);
  assert.equal((await contrib.get('/api/hub/assets')).status, 403);
  assert.equal((await contrib.get('/api/hub/docs')).status, 403);
  assert.equal((await contrib.get('/api/hub/dash/meta')).status, 403);
  assert.equal((await contrib.get('/api/hub/dash/branches')).status, 403);
  assert.equal((await contrib.post('/api/hub/snapshots', { source: 'calendar' })).status, 403);
  assert.equal((await contrib.get('/api/hub/admin/people')).status, 403);
  assert.equal((await contrib.get('/api/hub/review/queue')).data.length, 0);
  // published calendar only: months not approved by compliance are hidden
  const cal = (await contrib.get('/api/hub/calendar')).data;
  assert.equal(cal.published, true);
  assert.ok(cal.months.every(m => m.hidden), 'no month is approved yet, so none is shown');
  assert.ok(cal.months.every(m => m.consumer === undefined));
});

test('Compliance can view and approve, but cannot edit or delete, and has no brainstorm board', async () => {
  for (const p of ['/api/hub/calendar', '/api/hub/docs', '/api/hub/assets', '/api/hub/products', '/api/hub/products/checking']) assert.equal((await comp.get(p)).status, 200, p);
  assert.equal((await comp.get('/api/hub/calendar')).data.published, false, 'compliance sees draft months to review them');
  assert.equal((await comp.get('/api/hub/ideas')).status, 403, 'no brainstorm board unless granted');
  assert.equal((await comp.put('/api/hub/calendar/2027-01', { hook: 'Compliance edit' })).status, 403);
  assert.equal((await comp.patch('/api/hub/products/checking', { ad_copy: 'edited' })).status, 403);
  assert.equal((await comp.patch('/api/hub/assets/1', { title: 'edited' })).status, 403);
  assert.equal((await comp.del('/api/hub/assets/1')).status, 403);
  assert.equal((await comp.put('/api/hub/docs/1', { body: '<p>x</p>' })).status, 403);
  assert.equal((await comp.post('/api/hub/review/asset/1/send')).status, 403, 'cannot send (that is editing)');
  // approves the product copy Marketing sent
  assert.equal((await comp.post('/api/hub/comments/product/checking', { body: 'Looks fine' })).status, 200);
  const d = await comp.post('/api/hub/review/product/checking/decide', { decision: 'approved_notes', comment: 'Keep the Member FDIC line.' });
  assert.equal(d.status, 200, JSON.stringify(d.data));
  const h = (await comp.get('/api/hub/review/product/checking/history')).data;
  assert.equal(h[0].action, 'approved_notes'); assert.equal(h[0].actor, 'Demo Compliance'); assert.equal(h[0].comment, 'Keep the Member FDIC line.'); assert.ok(h[0].at);
  // notes/changes need a comment
  await mkt.post('/api/hub/review/asset/3/send');
  assert.equal((await comp.post('/api/hub/review/asset/3/decide', { decision: 'changes' })).status, 400);
  assert.equal((await comp.post('/api/hub/review/asset/3/decide', { decision: 'changes', comment: 'Add disclosure' })).status, 200);
  assert.equal((await one('SELECT review_status FROM hub_assets WHERE id=3')).review_status, 'changes');
});

test('the creator of an item cannot approve it, even with Approve permission', async () => {
  const a = await admin.post('/api/hub/assets', { title: 'Admin-made banner', kind: 'Banner', product: 'zelle', month: '2027-07' });
  assert.equal((await admin.post(`/api/hub/review/asset/${a.data.id}/send`)).status, 200);
  const self = await admin.post(`/api/hub/review/asset/${a.data.id}/decide`, { decision: 'approved' });
  assert.equal(self.status, 403);
  assert.match(self.data.error, /created this item/);
  const q2 = (await admin.get('/api/hub/review/queue')).data.find(x => x.type === 'asset' && x.id === String(a.data.id));
  assert.equal(q2.mine, true);
  assert.equal((await comp.post(`/api/hub/review/asset/${a.data.id}/decide`, { decision: 'approved' })).status, 200, 'someone else can');
});

test('Marketing adds and edits, sends to compliance, exports, but cannot approve or manage access', async () => {
  const doc = await mkt.post('/api/hub/docs', { title: 'Q1 brief', body: '<p>Hi<script>alert(1)</script><img src=x onerror=alert(1)></p>' });
  assert.equal(doc.status, 200);
  const body = (await one('SELECT body FROM hub_docs WHERE id=$1', [doc.data.id])).body;
  assert.doesNotMatch(body, /script|onerror|<img/i, 'rich text is sanitized');
  assert.equal((await mkt.post(`/api/hub/review/doc/${doc.data.id}/send`)).status, 200);
  assert.equal((await mkt.post(`/api/hub/review/doc/1/decide`, { decision: 'approved' })).status, 403);
  assert.equal((await mkt.get('/api/hub/admin/people')).status, 403);
  assert.equal((await mkt.del('/api/hub/assets/1')).status, 403, 'no delete in the Marketing template');
  const s = await mkt.post('/api/hub/snapshots', { source: 'calendar' });
  assert.equal(s.status, 200);
  const pdf = await mkt.get(`/api/hub/snapshots/${s.data.id}/pdf`);
  assert.equal(pdf.status, 200); assert.equal(pdf.headers.get('content-type'), 'application/pdf');
  assert.match(s.data.title, /^Marketing Calendar – [A-Z][a-z]{2} \d{1,2}, \d{4}$/);
});

test('Branch manager sees only their own branch; a market manager only their market', async () => {
  const b = (await bm.get('/api/hub/dash/branches')).data;
  assert.deepEqual(b.markets.map(m => m.market), ['Permian Basin']);
  assert.deepEqual(b.markets[0].branches.map(x => x.branch), ['Tremont']);
  assert.equal(b.scopeLabel, 'Tremont branch');
  assert.equal((await bm.get('/api/hub/dash/branches?branch=Midland%20Headquarters')).status, 403);
  assert.equal((await bm.get('/api/hub/dash/branches?market=Lubbock')).status, 403);
  // product totals are summed over their branch only
  const s = (await bm.get('/api/hub/dash/product/checking')).data;
  const nov = s.points.find(p => p.month === '2026-11');
  const want = Number((await one(`SELECT value FROM hub_metrics WHERE month='2026-11' AND branch='Tremont' AND product='checking' AND metric='new_accounts'`)).value);
  assert.equal(nov.new_accounts, want);
  const allBank = (await admin.get('/api/hub/dash/product/checking')).data.points.find(p => p.month === '2026-11').new_accounts;
  assert.ok(allBank > want);
  const home = (await bm.get('/api/hub/home')).data;
  assert.deepEqual(home.topBranches.map(x => x.name), ['Tremont']);
  const goals = (await bm.get('/api/hub/dash/goals')).data.goals;
  assert.ok(goals.every(g => g.kind === 'branch' && g.key === 'Tremont'));
  // can add ideas, view calendar and products; cannot edit them
  assert.equal((await bm.post('/api/hub/ideas', { body: 'Tremont lobby event' })).status, 200);
  assert.equal((await bm.put('/api/hub/calendar/2027-01', { hook: 'x' })).status, 403);
  assert.equal((await bm.get('/api/hub/assets')).status, 403);
  // Lubbock market scope
  const l = (await lbk.get('/api/hub/dash/branches')).data;
  assert.deepEqual(l.markets.flatMap(m => m.branches.map(x => x.branch)), ['Lubbock Headquarters', 'Lubbock Milwaukee Avenue']);
  assert.equal((await lbk.get('/api/hub/dash/branches?branch=Tremont')).status, 403);
});

test('one-off permissions: "Branch manager, plus Export PDF", removals, and end dates', async () => {
  // demo.branchmgr is seeded with a +dashboards.export override
  assert.equal((await bm.post('/api/hub/snapshots', { source: 'dash-branch' })).status, 200);
  assert.equal((await lbk.post('/api/hub/snapshots', { source: 'dash-branch' })).status, 403, 'same role without the add-on');
  // remove one permission from one person without touching their role
  const lid = await id('demo.lubbock');
  assert.equal((await admin.put(`/api/hub/admin/members/${lid}/perm`, { perm: 'dashboards.view', state: 'deny' })).status, 200);
  assert.equal((await lbk.get('/api/hub/dash/branches')).status, 403);
  assert.equal((await lbk.get('/api/hub/calendar')).status, 200, 'the rest of the role is untouched');
  assert.equal((await admin.put(`/api/hub/admin/members/${lid}/perm`, { perm: 'dashboards.view', state: 'role' })).status, 200);
  assert.equal((await lbk.get('/api/hub/dash/branches')).status, 200);
  // temporary access that ended
  const iid = await id('demo.intern');
  const intern = await as('demo.intern');
  assert.equal((await intern.get('/api/hub/me')).status, 200);
  assert.equal((await admin.patch(`/api/hub/admin/members/${iid}`, { expires_on: '2020-01-01' })).status, 200);
  assert.equal((await intern.get('/api/hub/me')).status, 403);
  // more than one role at once: Product team plus Compliance
  const pid = await id('demo.product');
  await admin.patch(`/api/hub/admin/members/${pid}`, { roles: ['product', 'compliance'] });
  const pm = (await prod.get('/api/hub/me')).data.perms;
  assert.ok(pm.includes('products.edit') && pm.includes('assets.approve'));
  // non-admins cannot change access
  assert.equal((await prod.put(`/api/hub/admin/members/${lid}/perm`, { perm: 'settings.manage', state: 'grant' })).status, 403);
});

test('removing someone takes effect on their very next request', async () => {
  const v = await as('demo.viewer');
  assert.equal((await v.get('/api/hub/products')).status, 200);
  assert.equal((await admin.del(`/api/hub/admin/members/${await id('demo.viewer')}`)).status, 200);
  assert.equal((await v.get('/api/hub/products')).status, 403);
  assert.equal((await viewer.get('/hub/')).status, 404);
});

test('"See the hub as this person" shows their access and is read-only', async () => {
  const a = await as('demo.admin');
  a.headers['x-hub-view-as'] = String(await id('demo.employee'));
  const me = (await a.get('/api/hub/me')).data;
  assert.equal(me.name, 'Demo Employee');
  assert.ok(!me.perms.includes('settings.manage'));
  assert.equal((await a.get('/api/hub/assets')).status, 403, 'sees what the contributor sees');
  assert.equal((await a.post('/api/hub/ideas', { body: 'x' })).status, 403, 'no changes while previewing');
  const m2 = await as('demo.marketing'); m2.headers['x-hub-view-as'] = String(await id('demo.admin'));
  assert.equal((await m2.get('/api/hub/me')).status, 403, 'only access managers can preview');
});

test('editing an approved item resets it to Needs review and keeps the old approval', async () => {
  await mkt.post('/api/hub/review/month/2027-03/send');
  assert.equal((await comp.post('/api/hub/review/month/2027-03/decide', { decision: 'approved' })).status, 200);
  assert.equal((await mkt.post('/api/hub/calendar/2027-03/final', { final: true })).status, 200);
  assert.equal((await mkt.put('/api/hub/calendar/2027-03', { hook: 'Refund season, revised' })).status, 200);
  const m = await one(`SELECT review_status, final FROM hub_months WHERE month='2027-03'`);
  assert.equal(m.review_status, 'needs_review'); assert.equal(m.final, false);
  const h = (await mkt.get('/api/hub/review/month/2027-03/history')).data.map(x => x.action);
  assert.deepEqual(h, ['reset', 'approved', 'sent']);
  assert.equal((await mkt.post('/api/hub/calendar/2027-03/final', { final: true })).status, 400, 'only approved months can be final');
});

test('only approved assets can be attached as final; final PDFs include approved items only', async () => {
  const draft = await one(`SELECT id FROM hub_assets WHERE review_status<>'approved' LIMIT 1`);
  assert.equal((await mkt.post('/api/hub/calendar/2027-04/assets', { asset_id: draft.id, final: true })).status, 400);
  assert.equal((await mkt.post('/api/hub/calendar/2027-04/assets', { asset_id: draft.id, final: false })).status, 200, 'can attach as a working item');
  const ok = await one(`SELECT id FROM hub_assets WHERE review_status='approved' LIMIT 1`);
  assert.equal((await mkt.post('/api/hub/calendar/2027-04/assets', { asset_id: ok.id, final: true })).status, 200);
  const doc = await one(`SELECT id FROM hub_docs WHERE review_status='draft' LIMIT 1`);
  assert.equal((await mkt.post('/api/hub/snapshots', { source: 'doc', source_id: doc.id, final: true })).status, 400);
  assert.equal((await mkt.post('/api/hub/snapshots', { source: 'doc', source_id: doc.id })).status, 200, 'working draft is fine');
});

test('calendar slots enforce Consumer vs Commercial', async () => {
  const r = await mkt.put('/api/hub/calendar/2027-05', { consumer: ['mortgage', 'positivepay'] });
  assert.equal(r.status, 400); assert.match(r.data.error, /Commercial product/);
  assert.equal((await mkt.put('/api/hub/calendar/2027-05', { commercial: ['cre', 'cds'] })).status, 200, 'products that fit both can go either way');
});

test('brainstorm: Sent to compliance via drag; Approved only by compliance', async () => {
  const i = (await mkt.post('/api/hub/ideas', { body: 'Drag me', product: 'zelle' })).data.id;
  assert.equal((await mkt.post(`/api/hub/ideas/${i}/move`, { col: 'approved' })).status, 400);
  assert.equal((await mkt.post(`/api/hub/ideas/${i}/move`, { col: 'sent' })).status, 200);
  assert.equal((await mkt.post(`/api/hub/ideas/${i}/move`, { col: 'parked' })).status, 400, 'waits on compliance');
  assert.equal((await admin.post(`/api/hub/review/idea/${i}/decide`, { decision: 'approved' })).status, 200);
  assert.equal((await one('SELECT col FROM hub_ideas WHERE id=$1', [i])).col, 'approved');
});

test('CSV import accepts only totals and switches charts from sample to imported', async () => {
  const bad = await admin.post('/api/hub/dash/import', { csv: 'month,branch,product,metric,value,customer_name\n2026-11,Tremont,Zelle,new_accounts,5,Jane Doe\n' });
  assert.equal(bad.status, 400); assert.match(bad.data.error, /exactly/);
  const badRows = await admin.post('/api/hub/dash/import', { csv: 'month,branch,product,metric,value\n2026-13,Tremont,Zelle,new_accounts,5\n2026-11,Nowhere,Zelle,new_accounts,5\n' });
  assert.equal(badRows.status, 400); assert.equal(badRows.data.errors.length, 2);
  assert.equal((await mkt.post('/api/hub/dash/import', { csv: 'month,branch,product,metric,value\n2026-11,Tremont,Zelle,new_accounts,5\n' })).status, 403, 'Marketing views dashboards but cannot import');
  assert.equal((await admin.get('/api/hub/dash/product/zelle')).data.source, 'Sample data');
  const rows = ['month,branch,product,metric,value'];
  for (const b of ['Tremont', 'Stanton']) for (const k of ['new_accounts', 'referrals', 'referrals_closed']) rows.push(`2026-11,${b},Zelle,${k},"1,234"`);
  const ok = await admin.post('/api/hub/dash/import', { csv: rows.join('\n'), filename: 'nov.csv', replace_sample: true });
  assert.equal(ok.status, 200, JSON.stringify(ok.data)); assert.equal(ok.data.rows, 6);
  const z = (await admin.get('/api/hub/dash/product/zelle')).data;
  assert.equal(z.source, 'Imported data');
  assert.equal(z.points.find(p => p.month === '2026-11').new_accounts, 2468);
});

test('audit log records views, approvals, exports and permission changes', async () => {
  assert.equal((await mkt.get('/api/hub/admin/audit')).status, 403);
  const log = (await admin.get('/api/hub/admin/audit')).data.map(x => x.action);
  for (const a of ['hub.view', 'hub.review.approved', 'hub.review.changes', 'hub.export.pdf', 'hub.access.perm', 'hub.access.remove', 'hub.dash.import', 'hub.view_as']) assert.ok(log.includes(a), a);
});

test('one account everywhere: the same session opens the app and the hub, and only members see the hub link', async () => {
  const c = await as('demo.marketing');
  const me = (await c.get('/api/me')).data;
  assert.equal(me.user.username, 'demo.marketing'); assert.equal(me.hub, true);
  assert.equal((await c.get('/api/hub/me')).status, 200, 'no second sign-in');
  const o = await as('outsider');
  assert.equal((await o.get('/api/me')).data.hub, false);
  assert.equal((await one(`SELECT count(*)::int n FROM information_schema.tables WHERE table_name LIKE 'hub_%' AND (table_name LIKE '%user%' OR table_name LIKE '%session%' OR table_name LIKE '%password%')`)).n, 0, 'no separate user or session tables');
});
