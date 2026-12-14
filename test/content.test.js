'use strict';
// Content library and daily puzzles: rules, Compliance gate, photo consent, CSV import, one counted play per day.
const test = require('node:test');
const assert = require('node:assert/strict');
const P = require('../src/puzzles');
const C = require('../src/content');

// ---------- pure puzzle checks (no database needed) ----------
const days = [...Array(60)].map((_, i) => `7-${i + 1}`); // seeds, like employee 7's puzzles 1..60

test('a puzzle is the same every time it is built from the same ref, and differs between refs', () => {
  for (const k of ['spokes', 'crosstown', 'sixsquare', 'trail']) {
    assert.deepEqual(P.build(k, '7-1:b'), P.build(k, '7-1:b'), k);
    assert.notDeepEqual(P.build(k, '7-1:b'), P.build(k, '7-2:b'), k);
  }
  assert.equal(P.build('sunword', 'w:CRANE').answer, 'CRANE');
  assert.equal(P.build('huddle', 'b:0').groups.length, 4);
  assert.equal(P.build('huddle', 'lib:99', {}), null, 'retired library item');
});

test('Six Square always has exactly one solution and matches its answer', () => {
  for (const d of days.slice(0, 15)) {
    const { puzzle, solution } = P.build('sixsquare', d);
    assert.equal(P.solveCount(puzzle.slice()), 1, d);
    puzzle.forEach((v, i) => { if (v) assert.equal(v, solution[i]); });
  }
});

test('Crosstown grids have no stray words and every entry crosses another', () => {
  for (const d of days) {
    const c = P.build('crosstown', d + ':b');
    assert.ok(c.entries.length >= 6, `${d}: ${c.entries.length} words`);
    const g = new Map();
    for (const e of c.entries) for (let i = 0; i < e.answer.length; i++) {
      const k = (e.x + (e.dir === 'across' ? i : 0)) + ',' + (e.y + (e.dir === 'down' ? i : 0));
      if (g.has(k)) assert.equal(g.get(k), e.answer[i], d); g.set(k, e.answer[i]);
    }
    for (const [dx, dy, dir] of [[1, 0, 'across'], [0, 1, 'down']]) {
      for (let a = 0; a < (dx ? c.h : c.w); a++) {
        let run = '', start = 0;
        for (let b = 0; b <= (dx ? c.w : c.h); b++) {
          const x = dx ? b : a, y = dx ? a : b, ch = g.get(x + ',' + y);
          if (ch) { if (!run) start = b; run += ch; continue; }
          if (run.length > 1) assert.ok(c.entries.some(e => e.dir === dir && e.answer === run && (dx ? e.y === a && e.x === start : e.x === a && e.y === start)), `${d}: stray ${run}`);
          run = '';
        }
      }
    }
  }
});

test('Sun Spokes answers use only its letters and always the center', () => {
  for (const d of days.slice(0, 10)) {
    const s = P.build('spokes', d), set = new Set([s.center, ...s.outer]);
    assert.equal(set.size, 7);
    assert.ok(s.answers.length >= 15);
    for (const w of s.answers) { assert.ok(w.includes(s.center)); assert.ok([...w].every(ch => set.has(ch)), w); assert.ok(w.length >= 4); }
    assert.ok(s.answers.some(w => new Set(w).size === 7), 'has a Sunburst word');
  }
});

test('Trailblazer is solvable: every tile can be turned to connect with no loose ends', () => {
  const rot = v => ((v << 1) | (v >> 3)) & 15;
  for (const d of days.slice(0, 15)) {
    const t = P.build('trail', d), n = t.n, cur = t.start.slice();
    const ok = i => { const x = i % n, y = Math.floor(i / n), v = cur[i];
      if ((y === 0 && v & 1) || (x === n - 1 && v & 2) || (y === n - 1 && v & 4) || (x === 0 && v & 8)) return false;
      if (y > 0 && !!(v & 1) !== !!(cur[i - n] & 4)) return false; if (x > 0 && !!(v & 8) !== !!(cur[i - 1] & 2)) return false; return true; };
    const solve = i => { if (i === n * n) return true; const b = cur[i]; for (let k = 0; k < (i === t.sun ? 1 : 4); k++) { let v = b; for (let j = 0; j < k; j++) v = rot(v); cur[i] = v; if (ok(i) && solve(i + 1)) return true; } cur[i] = b; return false; };
    assert.ok(solve(0), d);
  }
});

test('personal rotation: no repeats until the whole pool is seen, own order per person, featured first', () => {
  const lib = { category_set: [1, 2, 3].map(id => ({ id, data: { groups: P.HUDDLE[0].groups } })) };
  const run = (emp, n, l = lib) => { const seen = new Map(), refs = []; for (let seq = 1; seq <= n; seq++) { const r = P.pickRef('huddle', { employeeId: emp, seq, lib: l, seen }); refs.push(r); seen.set(r, seq); } return refs; };
  const total = lib.category_set.length + P.HUDDLE.length;
  const a = run(1, total);
  assert.equal(new Set(a).size, total, 'every Huddle set once before any repeat');
  assert.ok(a.slice(0, 6).filter(r => r.startsWith('lib:')).length >= 3 && a.slice(0, 6).some(r => r.startsWith('b:')), 'library and built-in take turns');
  const again = run(1, total + 2).slice(total);
  assert.ok(again.every(r => a.slice(0, 4).includes(r)), 'after the whole pool, the ones seen longest ago come back');
  assert.notDeepEqual(run(2, 6), run(3, 6), 'each person has their own order');
  const feat = { category_set: [...lib.category_set, { id: 50, featured: true, data: { groups: P.HUDDLE[1].groups } }] };
  assert.equal(run(4, 1, feat)[0], 'lib:50', "this month's priority comes first");
  assert.equal(run(4, 3, feat).filter(r => r === 'lib:50').length, 1, 'and only once');
  // Sunword: hundreds of built-in answers, no repeats over a year of daily play.
  const sw = new Map(), seenW = []; for (let seq = 1; seq <= 365; seq++) { const r = P.pickRef('sunword', { employeeId: 9, seq, lib: {}, seen: sw }); seenW.push(r); sw.set(r, seq); }
  assert.equal(new Set(seenW).size, 365);
  const themed = P.SUNWORD_BUILTIN.length;
  assert.ok(themed >= 150, 'a deep list of themed words');
  assert.ok(seenW.slice(0, themed).every(r => P.SUNWORD_BUILTIN.includes(r.slice(2))), 'themed words come before everyday ones');
  assert.ok(P.build('sunword', seenW[0]).theme, 'themed words show their theme');
  const guesses = new Set(P.sunwordGuesses({}));
  assert.ok(seenW.every(r => guesses.has(r.slice(2).toLowerCase())), 'answers are valid guesses');
});

test('product claims are flagged for Compliance whatever the topic', () => {
  assert.equal(C.needsCompliance('fun', 'Our savings rate is great'), true);
  assert.equal(C.needsCompliance('fun', 'Open with $25'), true);
  assert.equal(C.needsCompliance('cnb', 'Deposits are FDIC insured'), true);
  assert.equal(C.needsCompliance('product', 'Zelle'), true);
  assert.equal(C.needsCompliance('fun', 'Pecan is the Texas state tree'), false);
});

// ---------- API (needs a database) ----------
if (!process.env.TEST_DATABASE_URL) {
  test('content API tests', { skip: 'TEST_DATABASE_URL not set' }, () => {});
  return;
}
process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
const { pool, one, q } = require('../src/db');
const { migrate } = require('../db/migrate');
const { hashPassword } = require('../src/auth');
const { createApp } = require('../src/server');
const { passTwoStep } = require('./_two-step');
const { today } = require('../src/util');

const PW = 'Test-Password-123';
let base, server;
class Client {
  constructor() { this.cookie = ''; }
  async req(method, path, body) {
    const r = await fetch(base + path, { method, headers: { ...(this.cookie ? { cookie: this.cookie } : {}), 'x-requested-with': 'cc', ...(body ? { 'content-type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });
    const sc = r.headers.get('set-cookie'); if (sc) this.cookie = sc.split(';')[0];
    const txt = await r.text(); let data; try { data = JSON.parse(txt); } catch { data = txt; }
    return { status: r.status, data };
  }
  get(p) { return this.req('GET', p); }
  post(p, b) { return this.req('POST', p, b || {}); }
  put(p, b) { return this.req('PUT', p, b || {}); }
  async login(u) { const r = await this.post('/api/login', { username: u, password: PW }); assert.equal(r.status, 200); await passTwoStep(this, u, r.data, { one, q }); return this; }
}
const csvFile = text => ({ name: 'c.csv', data: Buffer.from(text).toString('base64') });
let mkt, comp, emp, ccm;

test.before(async () => {
  await migrate();
  await q('TRUNCATE content_items, game_plays, photos, photo_albums, sessions, audit_log, employees RESTART IDENTITY CASCADE');
  const m = await one(`SELECT id FROM markets WHERE name='Permian Basin'`);
  const add = (no, u, roles) => q(`INSERT INTO employees (emp_no, first_name, last_name, market_id, username, pass_hash, must_change, roles, info_confirmed_at) VALUES ($1,$2,'Tester',$3,$4,$5,false,$6,now())`, [no, u.split('.')[0], m.id, u, hashPassword(PW), roles]);
  await add('C-1', 'mia.mkt', ['mkt']); await add('C-2', 'cal.comp', ['comp']); await add('C-3', 'eve.emp', []); await add('C-4', 'cody.ccm', ['ccm']);
  server = createApp().listen(0); await new Promise(r => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
  mkt = await new Client().login('mia.mkt'); comp = await new Client().login('cal.comp'); emp = await new Client().login('eve.emp'); ccm = await new Client().login('cody.ccm');
});
test.after(async () => { server.close(); await pool.end(); });

test('only content roles can see or change the library', async () => {
  assert.equal((await emp.get('/api/admin/content')).status, 403);
  assert.equal((await emp.post('/api/admin/content', { kind: 'fact', fact: 'x', topic: 'fun', source: 's' })).status, 403);
  assert.equal((await comp.get('/api/admin/content')).status, 200);
  assert.equal((await comp.post('/api/admin/content', { kind: 'fact', fact: 'Compliance cannot add', topic: 'fun', source: 's' })).status, 403);
  assert.equal((await ccm.get('/api/admin/content/meta')).data.canManage, true);
});

test('every item needs a source; product items wait for Compliance, and edits send them back', async () => {
  assert.match((await mkt.post('/api/admin/content', { kind: 'word', word: 'PECAN', clue: 'Texas state tree', topic: 'local' })).data.error, /Source/);
  const w = await mkt.post('/api/admin/content', { kind: 'word', word: 'ZELLE', clue: 'Send money to friends', topic: 'product', source: 'Product deck' });
  assert.equal(w.status, 200);
  let it = (await mkt.get('/api/admin/content/' + w.data.id)).data.item;
  assert.equal(it.needs_compliance, true); assert.equal(it.live, false); assert.ok(it.attention.includes('Waiting on Compliance'));
  assert.equal(it.review_date.slice(0, 10) <= new Date(Date.now() + 200 * 864e5).toISOString().slice(0, 10), true, '6-month review default');
  // Marketing cannot approve its own item.
  assert.equal((await mkt.post(`/api/admin/content/${w.data.id}/review`, { decision: 'ok' })).status, 403);
  assert.equal((await comp.post(`/api/admin/content/${w.data.id}/review`, { decision: 'changes' })).status, 400, 'a note is required');
  assert.equal((await comp.post(`/api/admin/content/${w.data.id}/review`, { decision: 'ok' })).status, 200);
  it = (await mkt.get('/api/admin/content/' + w.data.id)).data.item;
  assert.equal(it.live, true);
  // Same words, new owner: review kept. New clue: review cleared.
  let r = await mkt.put('/api/admin/content/' + w.data.id, { word: 'ZELLE', clue: 'Send money to friends', topic: 'product', source: 'Product deck', owner: 'Marketing team' });
  assert.equal(r.data.reviewCleared, false);
  r = await mkt.put('/api/admin/content/' + w.data.id, { word: 'ZELLE', clue: 'Fast way to pay people you know', topic: 'product', source: 'Product deck' });
  assert.equal(r.data.reviewCleared, true);
  assert.equal((await mkt.get('/api/admin/content/' + w.data.id)).data.item.live, false);
  // Duplicate
  assert.match((await mkt.post('/api/admin/content', { kind: 'word', word: 'zelle', topic: 'product', source: 'x' })).data.error, /already/);
});

test('validation: questions, category sets, expired dates', async () => {
  assert.match((await mkt.post('/api/admin/content', { kind: 'question', question: 'Q?', answer: 'A', wrong1: 'A', wrong2: 'B', wrong3: 'C', topic: 'fun', source: 's' })).data.error, /different/);
  assert.match((await mkt.post('/api/admin/content', { kind: 'category_set', g1_name: 'a', g1_words: 'A,B,C', g2_name: 'b', g2_words: 'D,E,F,G', g3_name: 'c', g3_words: 'H,I,J,K', g4_name: 'd', g4_words: 'L,M,N,O', topic: 'fun', source: 's' })).data.error, /exactly 4/);
  assert.match((await mkt.post('/api/admin/content', { kind: 'fact', fact: 'Old news', topic: 'fun', source: 's', expires_on: '2020-01-01' })).data.error, /passed/);
  const set = await ccm.post('/api/admin/content', { kind: 'category_set', title: 'Mix', g1_name: 'Colors', g1_words: 'Red, Blue, Green, Gold', g2_name: 'Pets', g2_words: 'Dog, Cat, Fish, Bird', g3_name: 'Trees', g3_words: 'Oak, Pecan, Elm, Cedar', g4_name: 'Coins', g4_words: 'Penny, Nickel, Dime, Quarter', topic: 'fun', source: 'Committee' });
  assert.equal(set.status, 200);
});

test('CSV import: example rows and missing sources are rejected, duplicates skipped, drafts option', async () => {
  const csv = 'question,correct_answer,wrong_answer_1,wrong_answer_2,wrong_answer_3,explanation,topic,market,source,owner,review_date,expires_on\n'
    + 'Where is CNB headquartered?,Midland,Odessa,Lubbock,Dallas,,cnb,,EXAMPLE: replace me,HR,,\n'
    + 'What is the Texas state tree?,Pecan,Oak,Elm,Cedar,,local,Lubbock,Texas State Library,Culture Committee,,\n'
    + 'What does APY stand for?,Annual percentage yield,Average payment yearly,Account protection year,Annual principal yield,,money,,CFPB glossary,Marketing,,\n'
    + 'No source here?,A,B,C,D,,fun,,,,,\n'
    + 'What is the Texas state tree?,Pecan,Oak,Elm,Cedar,,local,,Again,Culture Committee,,\n';
  const chk = await mkt.post('/api/admin/content/import', { kind: 'question', file: csvFile(csv) });
  assert.equal(chk.status, 200);
  assert.equal(chk.data.committed, false);
  assert.equal(chk.data.summary.valid, 2); assert.equal(chk.data.summary.duplicates, 1); assert.equal(chk.data.summary.errorCount, 2); assert.equal(chk.data.summary.compliance, 1);
  assert.equal((await q(`SELECT count(*)::int n FROM content_items WHERE kind='question'`)).rows[0].n, 0, 'check saves nothing');
  const go = await mkt.post('/api/admin/content/import', { kind: 'question', file: csvFile(csv), commit: true, drafts: true });
  assert.equal(go.data.committed, true);
  const rows = (await q(`SELECT title, status, needs_compliance, market_id FROM content_items WHERE kind='question' ORDER BY id`)).rows;
  assert.equal(rows.length, 2); assert.ok(rows.every(r => r.status === 'draft'));
  assert.equal(rows.find(r => /APY/.test(r.title)).needs_compliance, true);
  assert.ok(rows.find(r => /tree/.test(r.title)).market_id, 'market name matched');
  const tpl = await mkt.get('/api/admin/content/templates/category-set');
  assert.equal(tpl.status, 200); assert.match(tpl.data, /^group_1|title,group_1/m);
});

test('photo sets need a published album and a release before Photo Match uses them', async () => {
  const a = await one(`INSERT INTO photo_albums (title, status) VALUES ('Draft album','draft') RETURNING id`);
  const pub = await one(`INSERT INTO photo_albums (title, status, releases_confirmed_at) VALUES ('Food drive','published',now()) RETURNING id`);
  const ids = [];
  for (let i = 0; i < 9; i++) ids.push((await one(`INSERT INTO photos (album_id, sha, full_jpg, thumb_jpg, bytes) VALUES ($1,$2,'\\xffd8','\\xffd8',4) RETURNING id`, [pub.id, 'sha' + i])).id);
  const draftPhoto = (await one(`INSERT INTO photos (album_id, sha, full_jpg, thumb_jpg, bytes) VALUES ($1,'d1','\\xffd8','\\xffd8',4) RETURNING id`, [a.id])).id;
  const body = { kind: 'photo_set', title: 'Food drive', album_id: pub.id, photo_ids: ids, faces: true, topic: 'volunteering', source: 'Event album' };
  assert.match((await mkt.post('/api/admin/content', { ...body, photo_ids: ids.slice(0, 5) })).data.error, /at least 8/);
  assert.match((await mkt.post('/api/admin/content', { ...body, photo_ids: [...ids.slice(0, 8), draftPhoto] })).data.error, /published/);
  const ps = await mkt.post('/api/admin/content', body);
  assert.equal(ps.status, 200);
  assert.equal((await emp.get('/api/games/match/today')).data.photos, undefined, 'no release yet, so no photos');
  await mkt.put('/api/admin/content/' + ps.data.id, { ...body, consent: true });
  const m = (await emp.get('/api/games/match/today')).data;
  assert.equal(m.photos.title, 'Food drive'); assert.equal(m.photos.ids.length, 9);
});

test('daily puzzles: one counted play a day, library facts after the game, quiz pulls approved questions', async () => {
  await mkt.post('/api/admin/content', { kind: 'fact', fact: 'Pecan is the Texas state tree.', topic: 'local', source: 'Texas State Library' });
  const g = (await emp.get('/api/games')).data;
  assert.equal(g.daily.length, 6); assert.ok(g.daily.every(d => d.today === null));
  const t = (await emp.get('/api/games/sunword/today')).data;
  assert.equal(t.day, today()); assert.equal(t.puzzle.answer.length, 5); assert.ok(t.guesses.length > 3000); assert.equal(t.played, null);
  assert.equal(t.number, 1);
  assert.equal(t.fact.text, 'Pecan is the Texas state tree.');
  assert.deepEqual((await emp.get('/api/games/sunword/today')).data.puzzle, t.puzzle, 'same puzzle on reload');
  assert.equal((await emp.post('/api/games/sunword/play', { score: 70 })).data.best, 70);
  const again = (await emp.post('/api/games/sunword/play', { score: 100 })).data;
  assert.equal(again.already, true); assert.equal(again.best, 70);
  assert.equal((await emp.get('/api/games/sunword/today')).data.played, 70);
  assert.equal((await emp.get('/api/games')).data.daily.find(d => d.key === 'sunword').today, 70);
  // Next time they play (here: pretend today's puzzle was yesterday), they get puzzle #2, a new one.
  await q(`UPDATE puzzle_assign SET day = day - 1 WHERE game='sunword'`); await q(`UPDATE game_plays SET day = day - 1 WHERE game='sunword'`);
  const t2 = (await emp.get('/api/games/sunword/today')).data;
  assert.equal(t2.number, 2); assert.notEqual(t2.puzzle.answer, t.puzzle.answer); assert.equal(t2.played, null);
  // Draft questions (from the import) stay out; an active, approved one shows up.
  assert.equal((await emp.get('/api/games/quiz/today')).data.questions.length, 0);
  const qn = await mkt.post('/api/admin/content', { kind: 'question', question: 'Which city is home to CNB headquarters?', answer: 'Midland', wrong1: 'Odessa', wrong2: 'Lubbock', wrong3: 'Dallas', topic: 'cnb', source: 'CNB website' });
  const qs = (await emp.get('/api/games/quiz/today')).data.questions;
  assert.equal(qs.length, 1); assert.equal(qs[0].a[0], 'Midland');
  // This month's priority: everyone gets it first, even after they've seen the others.
  const pri = await mkt.post('/api/admin/content', { kind: 'question', question: 'What is our Product of the Month?', answer: 'Mobile deposit', wrong1: 'Lockbox', wrong2: 'Wire', wrong3: 'Coin counter', topic: 'cnb', source: 'Training calendar', featured: true });
  const q2 = (await emp.get('/api/games/quiz/today')).data.questions;
  assert.equal(q2[0].q, 'What is our Product of the Month?'); assert.equal(q2[0].featured, true);
  assert.equal((await mkt.get('/api/admin/content?featured=1')).data.rows.length, 1);
  await mkt.post(`/api/admin/content/${pri.data.id}/status`, { status: 'retired' });
  await mkt.post(`/api/admin/content/${qn.data.id}/status`, { status: 'retired' });
  assert.equal((await emp.get('/api/games/quiz/today')).data.questions.length, 0);
  assert.equal((await emp.get('/api/games/nope/today')).status, 404);
});

test('Compliance sees a count of items waiting on them', async () => {
  const s = (await comp.get('/api/admin/summary')).data;
  assert.ok(s.content >= 1);
});
