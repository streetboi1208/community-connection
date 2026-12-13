'use strict';
// The 601 (CNB information library) and the games written from it.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const T = require('../src/the601');
const G = require('../src/the601-games');

const items = T.parse(fs.readFileSync(path.join(__dirname, '..', 'data', 'the601.md'), 'utf8'));
const key = x => x.section + '|' + x.title;

test('the seed file loads every section, keeps "Not settled yet" out of use, and keeps the product library together', () => {
  assert.ok(items.length > 300);
  const unsettled = items.filter(x => x.status === 'unsettled');
  assert.equal(unsettled.length, 5);
  assert.ok(unsettled.every(x => x.section === 'Not settled yet'));
  const secs = [...new Set(items.map(x => x.section))];
  const prod = secs.map((s, i) => [s, i]).filter(([s]) => T.isProducts(s)).map(([, i]) => i);
  assert.equal(prod.length, 7);
  assert.equal(prod[prod.length - 1] - prod[0], prod.length - 1, 'Products sections are next to each other');
  assert.ok(items.filter(x => x.kind === 'branch').length === 13);
  assert.ok(items.find(x => x.title === 'Branch count').changes_often);
  assert.equal(items.find(x => x.title === 'Routing number').changes_often, false);
  assert.ok(items.filter(x => T.isProducts(x.section)).every(x => x.internal));
  assert.equal(new Set(items.map(key)).size, items.length, 'no duplicate titles in a section');
});

test('every game item points at a real 601 item, never a "Not settled" one, and passes the content rules', () => {
  const byKey = new Map(items.map(x => [key(x), x]));
  const built = G.build();
  assert.ok(built.length >= 150);
  for (const e of built) {
    const t = byKey.get(key(e));
    assert.ok(t, 'missing 601 item: ' + key(e));
    assert.equal(t.status, 'active', key(e));
    assert.ok(!/\bAPY\b|\bAPR\b|interest rate|net interest margin/i.test(e.d.text), 'no rates: ' + e.d.title);
    if (T.isProducts(e.section)) assert.ok(e.needs_compliance, 'product items go to Compliance: ' + e.d.title);
  }
  assert.equal(new Set(built.map(e => e.kind + '|' + e.d.key)).size, built.length, 'no duplicates');
  // Crosstown needs at least 8 words with clues; Sunword needs five-letter words.
  assert.ok(built.filter(e => e.kind === 'word' && e.d.data.clue).length >= 8);
  assert.ok(built.filter(e => e.kind === 'word' && e.d.data.word.length === 5).length >= 10);
});

// ---------- API (needs a database) ----------
if (!process.env.TEST_DATABASE_URL) {
  test('601 API tests', { skip: 'TEST_DATABASE_URL not set' }, () => {});
  return;
}
process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
const { pool, one, q } = require('../src/db');
const { migrate } = require('../db/migrate');
const { hashPassword } = require('../src/auth');
const { createApp } = require('../src/server');
const { passTwoStep } = require('./_two-step');

const PW = 'Test-Password-123';
let base, server, mkt, comp, emp;
class Client {
  constructor() { this.cookie = ''; }
  async req(method, p, body) {
    const r = await fetch(base + p, { method, headers: { ...(this.cookie ? { cookie: this.cookie } : {}), 'x-requested-with': 'cc', ...(body ? { 'content-type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });
    const sc = r.headers.get('set-cookie'); if (sc) this.cookie = sc.split(';')[0];
    const txt = await r.text(); let data; try { data = JSON.parse(txt); } catch { data = txt; }
    return { status: r.status, data };
  }
  get(p) { return this.req('GET', p); }
  post(p, b) { return this.req('POST', p, b || {}); }
  put(p, b) { return this.req('PUT', p, b || {}); }
  async login(u) { const r = await this.post('/api/login', { username: u, password: PW }); assert.equal(r.status, 200); await passTwoStep(this, u, r.data, { one, q }); return this; }
}

test.before(async () => {
  await migrate();
  // Start from a fresh 601 and a fresh load of its games, exactly as a new install would.
  await q('TRUNCATE content_items, content_seen, puzzle_assign, game_plays, the601_items, sessions, audit_log, employees RESTART IDENTITY CASCADE');
  await q(`DELETE FROM settings WHERE key = ANY($1)`, [[G.VERSION, G.VERSION2]]);
  await migrate();
  const m = await one(`SELECT id FROM markets WHERE name='Permian Basin'`);
  const add = (no, u, roles) => q(`INSERT INTO employees (emp_no, first_name, last_name, market_id, username, pass_hash, must_change, roles, info_confirmed_at) VALUES ($1,$2,'Tester',$3,$4,$5,false,$6,now())`, [no, u.split('.')[0], m.id, u, hashPassword(PW), roles]);
  await add('S-1', 'mia.mkt', ['mkt']); await add('S-2', 'cal.comp', ['comp']); await add('S-3', 'eve.emp', []);
  server = createApp().listen(0); await new Promise(r => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
  mkt = await new Client().login('mia.mkt'); comp = await new Client().login('cal.comp'); emp = await new Client().login('eve.emp');
});
test.after(async () => { server.close(); await pool.end(); });

test('The 601 is admin only; Compliance can read it but not change it', async () => {
  assert.equal((await emp.get('/api/admin/601')).status, 403);
  const c = await comp.get('/api/admin/601');
  assert.equal(c.status, 200); assert.equal(c.data.canManage, false);
  assert.equal((await comp.post('/api/admin/601', { section: 'About CNB', title: 'x', body: 'y' })).status, 403);
  const r = (await mkt.get('/api/admin/601')).data;
  assert.equal(r.counts.unsettled, 5); assert.equal(r.canManage, true);
  assert.ok(r.rows.every(x => String(x.last_checked).startsWith('2026-12-11')));
});

test('add, edit, retire and mark checked; no interest rates', async () => {
  assert.equal((await mkt.post('/api/admin/601', { section: 'Products: Savings and CDs', title: 'CD special', body: 'Earns 4.25% APY.' })).status, 400);
  const a = await mkt.post('/api/admin/601', { section: 'Events', title: 'Spring kickball', body: 'Kickballpalooza is in April.', changes_often: true });
  assert.equal(a.status, 200);
  const id = a.data.id;
  await q(`UPDATE the601_items SET last_checked = CURRENT_DATE - 100 WHERE id=$1`, [id]);
  assert.equal((await mkt.get('/api/admin/601?due=1')).data.rows.some(x => x.id === id), true, 'overdue shows in Recheck due');
  assert.equal((await mkt.post(`/api/admin/601/${id}/checked`)).status, 200);
  const it = (await mkt.get('/api/admin/601/' + id)).data.item;
  assert.equal(it.usable, true); assert.equal(it.checked_by_name, 'mia Tester');
  assert.equal((await mkt.post(`/api/admin/601/${id}/status`, { status: 'retired' })).status, 200);
  assert.equal((await mkt.get('/api/admin/601/' + id)).data.item.usable, false);
});

test('games from The 601 load as drafts and follow the 601 item: retired, not settled or overdue items drop out', async () => {
  const lib = (await mkt.get('/api/admin/content?from601=1')).data;
  assert.equal(lib.counts.from601, G.build().length);
  assert.equal(lib.counts.from601_drafts, lib.counts.from601, 'all drafts until approved');
  assert.equal((await emp.get('/api/games/quiz/today')).data.questions.length, 0, 'drafts never reach players');
  // Turn on the non-product questions (as an admin would after approving the answer book).
  const qs = (await mkt.get('/api/admin/content?from601=1&kind=question&topic=history')).data.rows;
  const on = await mkt.post('/api/admin/content/bulk', { action: 'activate', ids: qs.map(x => x.id) });
  assert.equal(on.data.changed, qs.length);
  assert.equal((await emp.post('/api/admin/content/bulk', { action: 'activate', ids: [1] })).status, 403);
  assert.ok((await emp.get('/api/games/quiz/today')).data.questions.length > 0);
  // Product items still wait for Compliance after they are turned on.
  const prod = (await mkt.get('/api/admin/content?from601=1&topic=product')).data.rows;
  await mkt.post('/api/admin/content/bulk', { action: 'activate', ids: prod.map(x => x.id) });
  assert.ok((await mkt.get('/api/admin/content?from601=1&topic=product')).data.rows.every(x => !x.live));
  assert.equal((await mkt.post('/api/admin/content/bulk', { action: 'approve', ids: prod.map(x => x.id) })).status, 403);
  const ok = await comp.post('/api/admin/content/bulk', { action: 'approve', ids: prod.map(x => x.id) });
  assert.equal(ok.data.changed, prod.length);
  assert.ok((await mkt.get('/api/admin/content?from601=1&topic=product')).data.rows.every(x => x.live));
  // A "changes often" item past 90 days takes its games out until someone rechecks it.
  const zelleQ = prod.find(x => /Zelle in online banking/.test(x.title));
  const t601 = (await mkt.get('/api/admin/content/' + zelleQ.id)).data.item.the601_id;
  await q(`UPDATE the601_items SET changes_often=true, last_checked = CURRENT_DATE - 91 WHERE id=$1`, [t601]);
  let c = (await mkt.get('/api/admin/content/' + zelleQ.id)).data.item;
  assert.equal(c.live, false); assert.ok(c.attention.some(a => /601/.test(a)));
  await mkt.post(`/api/admin/601/${t601}/checked`);
  assert.equal((await mkt.get('/api/admin/content/' + zelleQ.id)).data.item.live, true);
  // Marking it "not settled" takes it out too; editing the fact flags its games for review.
  await mkt.post(`/api/admin/601/${t601}/status`, { status: 'unsettled' });
  assert.equal((await mkt.get('/api/admin/content/' + zelleQ.id)).data.item.live, false);
  await mkt.post(`/api/admin/601/${t601}/status`, { status: 'active' });
  const item = (await mkt.get('/api/admin/601/' + t601)).data.item;
  const ed = await mkt.put('/api/admin/601/' + t601, { ...item, body: item.body + ' Edited.', last_checked: String(item.last_checked).slice(0, 10) });
  assert.ok(ed.data.flagged >= 1, JSON.stringify(ed.data));
  c = (await mkt.get('/api/admin/content/' + zelleQ.id)).data.item;
  assert.ok(c.attention.includes('Review overdue') || c.attention.includes('Review due soon'));
});

test('the 601 games load only once, so an admin\'s later edits and deletions stick', async () => {
  const before = (await one('SELECT count(*)::int AS n FROM content_items')).n;
  await q(`DELETE FROM content_items WHERE id = (SELECT min(id) FROM content_items)`);
  await migrate();
  assert.equal((await one('SELECT count(*)::int AS n FROM content_items')).n, before - 1);
});

test('the answer book downloads as a PDF for content roles only', async () => {
  const r = await fetch(base + '/api/admin/content/answer-book.pdf', { headers: { cookie: mkt.cookie, 'x-requested-with': 'cc' } });
  assert.equal(r.status, 200); assert.match(r.headers.get('content-type'), /pdf/);
  assert.equal((await r.arrayBuffer()).byteLength > 20000, true);
  assert.equal((await emp.get('/api/admin/content/answer-book.pdf')).status, 403);
});

test('knowledge games: content rules for scenarios, match sets and timelines', async () => {
  const C = require('../src/content');
  assert.throws(() => C.readData('match_set', { game: 'branch', title: 'x', pairs: 'a | b\nc | d\ne | f' }), /4 to 6/);
  assert.throws(() => C.readData('match_set', { game: 'branch', title: 'x', pairs: 'a | b\nc | b\ne | f\ng | h' }), /different/);
  assert.throws(() => C.readData('match_set', { game: 'nope', title: 'x', pairs: 'a|b\nc|d\ne|f\ng|h' }), /branch or product/);
  assert.throws(() => C.readData('timeline', { title: 'x', events: '1|a\n2|b\n3' }), /4 to 6|date/);
  const ok = C.readData('timeline', { title: 'T', events: '1984 | Opens; 1985 | Moves; 1991 | San Miguel; 1995 | Outstanding' });
  assert.equal(ok.data.events[0].when, '1984');
  const lib = (await mkt.get('/api/admin/content?from601=1')).data.counts;
  assert.equal(lib.scenario, G.SCENARIOS.length); assert.equal(lib.match_set, G.MATCHES.length); assert.equal(lib.timeline, G.TIMELINES.length);
});

test('knowledge games show on Play only once they have approved content, and follow each person\'s rotation', async () => {
  const keys = async () => (await emp.get('/api/games')).data.games.map(g => g.key);
  assert.ok(!(await keys()).includes('timeline'), 'hidden while drafts');
  const ids = async kind => (await mkt.get('/api/admin/content?from601=1&kind=' + kind)).data.rows.map(x => x.id);
  for (const k of ['scenario', 'match_set', 'timeline']) await mkt.post('/api/admin/content/bulk', { action: 'activate', ids: await ids(k) });
  await comp.post('/api/admin/content/bulk', { action: 'approve', ids: [...await ids('scenario'), ...await ids('match_set'), ...await ids('timeline')] });
  const k = await keys();
  for (const g of ['branches', 'whocall', 'timeline', 'products']) assert.ok(k.includes(g), g);
  const w = (await emp.get('/api/games/whocall/today')).data;
  assert.equal(w.questions.length, 5); assert.equal(w.questions[0].a.length, 4);
  const b1 = (await emp.get('/api/games/branches/today')).data.set, b2 = (await emp.get('/api/games/branches/today')).data.set;
  assert.ok(b1.pairs.length >= 4); assert.notEqual(b1.title, b2.title, 'next play is a set they have not seen');
  const p1 = (await emp.get('/api/games/products/today')).data.set;
  assert.ok(G.MATCHES.some(m => m[3] === 'product' && m[4] === p1.title));
  const t = (await emp.get('/api/games/timeline/today')).data.timeline;
  assert.ok(t.events.length >= 4);
  assert.equal((await emp.post('/api/games/timeline/play', { score: 80 })).status, 200);
});
