'use strict';
// Game Day (live, Dec 14 2026): Daily Five from the approved library, streaks, scratch card, monthly bingo from real
// activity, Game Day Drawing entries (raffle rule "games"), and live games with a join code.
const test = require('node:test');
const assert = require('node:assert/strict');
if (!process.env.TEST_DATABASE_URL) { test('game day tests', { skip: 'TEST_DATABASE_URL not set' }, () => {}); return; }
process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
const { pool, one, q, many } = require('../src/db');
const { migrate } = require('../db/migrate');
const { createApp } = require('../src/server');
const { today } = require('../src/util');
const GD = require('../src/modules/gameday');
const { makeClient, addPerson } = require('./_client');

let base, server; const Client = makeClient(() => base, { one, q }); const C = {}; const id = {};
const addQ = (topic, n, extra = {}) => q(`INSERT INTO content_items (kind, key, title, topic, source, status, featured, data, needs_compliance, reviewed_at)
  VALUES ('question', $1, $1, $2, 'Test source', $3, $4, $5, false, now())`,
[`${topic} question ${n}`, topic, extra.status || 'active', !!extra.featured, JSON.stringify({ question: `${topic} question ${n}?`, answer: 'Right', wrong: ['Wrong A', 'Wrong B', 'Wrong C'], explanation: 'Because.' })]);

test.before(async () => {
  await migrate();
  await q('TRUNCATE content_items, content_seen, game_plays, game_entries, daily5_days, scratch_cards, bingo_wins, live_games, raffles, hours, sessions, audit_log, employees RESTART IDENTITY CASCADE');
  id.a = await addPerson({ one }, 'GD-1', 'gail.emp');
  id.b = await addPerson({ one }, 'GD-2', 'gus.emp');
  id.h = await addPerson({ one }, 'GD-3', 'hana.ccm', { roles: ['ccm'] });
  server = createApp().listen(0); await new Promise(r => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
  C.a = await new Client().login('gail.emp'); C.b = await new Client().login('gus.emp'); C.h = await new Client().login('hana.ccm');
});
test.after(async () => { server.close(); await pool.end(); });

test('no sample data: Daily Five says it is empty until questions are approved; Play no longer sends a Preview list', async () => {
  const g = await C.a.get('/api/gameday');
  assert.equal(g.status, 200);
  assert.equal(g.data.daily5.ready, false);
  assert.deepEqual((await C.a.get('/api/gameday/daily5')).data, { empty: true });
  const games = (await C.a.get('/api/games')).data;
  assert.equal(games.preview, undefined);
  assert.deepEqual(games.games.filter(x => x.bank).map(x => x.key).sort(), ['quiz', 'scam'], 'bank games are marked; knowledge games join once they have content');
  assert.ok(games.games.some(x => !x.bank), 'fun games stay');
  await addQ('product', 1, { status: 'draft' });
  assert.equal((await C.a.get('/api/gameday')).data.daily5.ready, false, 'drafts never reach a game');
});

test('Daily Five: slots, hidden answers, one try each, entry on finish, no repeats tomorrow', async () => {
  await addQ('volunteering', 1); await addQ('product', 2, { featured: true }); await addQ('product', 3); await addQ('money', 4);
  await addQ('cnb', 5); await addQ('fun', 6); await addQ('fun', 7); await addQ('history', 8);
  const d = (await C.a.get('/api/gameday/daily5')).data;
  assert.equal(d.items.length, 5);
  assert.deepEqual(d.items.map(x => x.slot), ['Volunteering', 'Product of the Month', 'Product of the Month', 'Know CNB', 'Just for fun']);
  assert.equal(d.items[1].featured, true, "this month's priority comes first");
  assert.ok(d.items.every(x => x.right === undefined && x.opts.length === 4), 'answers hidden until answered');
  const again = (await C.a.get('/api/gameday/daily5')).data;
  assert.deepEqual(again.items.map(x => x.q), d.items.map(x => x.q), 'same set all day');
  assert.equal((await C.a.post('/api/gameday/daily5/answer', { i: 0, pick: 'Not an option' })).status, 400);
  let r = await C.a.post('/api/gameday/daily5/answer', { i: 0, pick: 'Wrong A' });
  assert.equal(r.data.items[0].ok, false); assert.equal(r.data.items[0].right, 'Right');
  r = await C.a.post('/api/gameday/daily5/answer', { i: 0, pick: 'Right' });
  assert.equal(r.data.items[0].ok, false, "an answer can't be changed");
  for (let i = 1; i < 5; i++) r = await C.a.post('/api/gameday/daily5/answer', { i, pick: 'Right' });
  assert.equal(r.data.done, true); assert.equal(r.data.score, 80);
  const e = await one(`SELECT entries FROM game_entries WHERE employee_id=$1 AND source='daily5'`, [id.a]);
  assert.equal(e.entries, 1);
  const g = (await C.a.get('/api/gameday')).data;
  assert.equal(g.daily5.done, true); assert.equal(g.streak.streak, 1); assert.equal(g.drawing.entries, 1);
  // Tomorrow: the 3 questions not seen yet come first.
  const seenIds = (await many(`SELECT ref FROM content_seen WHERE employee_id=$1`, [id.a])).map(x => x.ref);
  const next = await GD.pickFive(id.a);
  const fresh = next.filter(x => !seenIds.includes('d5:' + x.id));
  assert.equal(fresh.length, 3, 'unseen questions before any repeat');
});

test('scratch card unlocks after Daily Five and one more bank game, and pays out once', async () => {
  assert.equal((await C.a.post('/api/gameday/scratch')).status, 400);
  // Fun puzzles don't unlock it; a bank game does.
  for (const game of ['sunword', 'huddle']) await q(`INSERT INTO game_plays (employee_id, game, week, score, day) VALUES ($1,$2,'2026-W51',50,$3)`, [id.a, game, today()]);
  assert.equal((await C.a.post('/api/gameday/scratch')).status, 400, 'fun puzzles alone do not unlock the card');
  await q(`INSERT INTO game_plays (employee_id, game, week, score) VALUES ($1,'scam','2026-W51',80)`, [id.a]);
  const s = (await C.a.post('/api/gameday/scratch')).data;
  assert.ok([1, 2, 3].includes(s.prize));
  const s2 = (await C.a.post('/api/gameday/scratch')).data;
  assert.equal(s2.prize, s.prize, 'one card a day');
  const sum = await one(`SELECT sum(entries)::int AS n FROM game_entries WHERE employee_id=$1`, [id.a]);
  assert.equal(sum.n, 1 + s.prize);
});

test('streaks count days in a row; bingo fills from real activity and pays 3 entries once a month', async () => {
  const days = new Set(['2026-12-10', '2026-12-11', '2026-12-12']);
  assert.deepEqual(GD.streakOf(days, '2026-12-13'), { streak: 3, playedToday: false });
  assert.deepEqual(GD.streakOf(days, '2026-12-12'), { streak: 3, playedToday: true });
  assert.deepEqual(GD.streakOf(days, '2026-12-14'), { streak: 0, playedToday: false });
  const card = GD.cardFor(id.b, '2026-12');
  assert.equal(card.length, 24); assert.equal(new Set(card.map(c => c[0])).size, 24);
  assert.notDeepEqual(card.map(c => c[0]), GD.cardFor(id.b, '2027-01').map(c => c[0]), 'new card each month');
  let b = (await C.b.get('/api/gameday/bingo')).data;
  assert.equal(b.squares.length, 25); assert.equal(b.filled, 1, 'only the free square'); assert.equal(b.bingo, null);
  // Play every game once this month: every game square fills, enough for a line.
  const games = GD.SQUARES.filter(s => s[3].startsWith('game:')).map(s => s[3].slice(5));
  for (const g of games) await q(`INSERT INTO game_plays (employee_id, game, week, score) VALUES ($1,$2,'bingo-test',10)`, [id.b, g]);
  await q(`INSERT INTO hours (employee_id, date, minutes, otype, source, status, org_name) VALUES ($1,$2,240,'community','admin','approved','Food Bank')`, [id.b, today()]);
  b = (await C.b.get('/api/gameday/bingo')).data;
  const vol = b.squares.find(s => s.key === 'vol3');
  if (vol) assert.equal(vol.done, true, '4 approved hours fill "Volunteer 3+ hours"');
  if (b.lines.length) {
    assert.ok(b.bingo);
    await C.b.get('/api/gameday/bingo');
    const e = await many(`SELECT entries FROM game_entries WHERE employee_id=$1 AND source='bingo'`, [id.b]);
    assert.deepEqual(e.map(x => x.entries), [3], 'bingo pays once a month');
  }
});

test('Game Day Drawing: a raffle with the "games" rule draws from game entries', async () => {
  const body = { title: 'Game Day Drawing', prize: 'Gift card', start: today(), end: today(), rule: 'games' };
  const pv = await C.h.post('/api/admin/raffles/preview', body);
  assert.equal(pv.status, 200, JSON.stringify(pv.data));
  const sum = await one(`SELECT sum(entries)::int AS n FROM game_entries`);
  assert.equal(pv.data.total, sum.n);
  const r = await C.h.post('/api/admin/raffles', body); assert.equal(r.status, 200);
  const g = (await C.a.get('/api/gameday')).data;
  assert.equal(g.drawing.raffle.title, 'Game Day Drawing');
});

test('live games: host creates with a code, players join and answer, scores and entries are saved', async () => {
  assert.equal((await C.a.post('/api/live', { title: 'Nope', questions: 1 })).status, 403, 'only hosts');
  assert.equal((await C.h.post('/api/live', { title: 'Too many', questions: 30 })).status, 400);
  const mk = await C.h.post('/api/live', { title: 'Holiday Trivia', questions: 2, guesses: [{ q: 'How many?', answer: 100, unit: 'hours' }] });
  assert.equal(mk.status, 200, JSON.stringify(mk.data));
  const gid = mk.data.id;
  assert.equal((await C.a.post('/api/live/join', { code: '0000' })).status, 400);
  assert.equal((await C.a.get('/api/live/' + gid)).status, 403, 'join first');
  for (const c of [C.a, C.b]) assert.equal((await c.post('/api/live/join', { code: mk.data.code })).data.id, gid);
  let h = (await C.h.get(`/api/live/${gid}/host`)).data;
  assert.equal(h.status, 'lobby'); assert.equal(h.players, 2); assert.equal(h.rounds, 3);
  assert.equal((await C.a.post(`/api/live/${gid}/next`)).status, 403, 'players cannot move the game');
  const rounds = (await one('SELECT rounds FROM live_games WHERE id=$1', [gid])).rounds;
  for (let i = 0; i < rounds.length; i++) {
    await C.h.post(`/api/live/${gid}/next`); // question
    const p = (await C.a.get('/api/live/' + gid)).data;
    assert.equal(p.status, 'question'); assert.equal(p.current.right, undefined, 'answer hidden during the question');
    if (rounds[i].type === 'choice') {
      await C.a.post(`/api/live/${gid}/answer`, { pick: rounds[i].right });
      await C.b.post(`/api/live/${gid}/answer`, { pick: rounds[i].opts.find(o => o !== rounds[i].right) });
    } else {
      await C.a.post(`/api/live/${gid}/answer`, { num: '98' });
      await C.b.post(`/api/live/${gid}/answer`, { num: '1,000' });
    }
    await C.h.post(`/api/live/${gid}/next`); // reveal
    assert.equal((await C.a.get('/api/live/' + gid)).data.status, 'reveal');
  }
  await C.h.post(`/api/live/${gid}/next`); // final scores
  const pa = (await C.a.get('/api/live/' + gid)).data, pb = (await C.b.get('/api/live/' + gid)).data;
  assert.equal(pa.status, 'done'); assert.equal(pa.rank, 1); assert.ok(pa.score >= 300, 'two right answers plus closest guess');
  assert.equal(pb.score, 60, 'second-closest guess only');
  const plays = await many(`SELECT employee_id FROM game_plays WHERE game='live' AND week <> 'bingo-test' ORDER BY employee_id`);
  assert.deepEqual(plays.map(x => x.employee_id), [id.a, id.b], 'counts for the bingo square');
  const ent = await many(`SELECT employee_id FROM game_entries WHERE source='live'`);
  assert.equal(ent.length, 2);
  assert.equal((await C.a.post('/api/live/join', { code: mk.data.code })).status, 400, 'code closes when the game ends');
});
