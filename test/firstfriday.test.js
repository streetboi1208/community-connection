'use strict';
// First Friday (Dec 15 2026): monthly rooms, every round scored on accuracy and speed with the server keeping the
// clock, per-person shuffle and random library trivia, Compliance and coworker-consent gates, discreet polls,
// safe tiles, match, leaderboard, results by market, and the question bank.
const test = require('node:test');
const assert = require('node:assert/strict');
if (process.env.TEST_DATABASE_URL) process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
const FF = require('../src/modules/firstfriday');

test('typed answers forgive case, punctuation, "the" and a small typo', () => {
  assert.ok(FF.typedOk('augustus ceasar', ['Augustus Caesar']));
  assert.ok(FF.typedOk('The Polar Express!', ['Polar Express']));
  assert.ok(FF.typedOk('blackfriday', ['Black Friday']));
  assert.ok(FF.typedOk('Zelle', ['Zelle']));
  assert.ok(!FF.typedOk('Ace', ['Act']), 'short answers need to be exact');
  assert.ok(!FF.typedOk('Christmas', ['Thanksgiving']));
  assert.ok(!FF.typedOk('', ['Anything']));
});

test('the next First Friday is a Friday in the first week', () => {
  assert.equal(FF.nextFirstFriday('2026-12-15'), '2027-01-01');
  assert.equal(FF.nextFirstFriday('2027-01-01'), '2027-01-01');
  assert.equal(FF.nextFirstFriday('2027-01-02'), '2027-02-05');
});

test('game times are typed in Central time', () => {
  assert.equal(FF.fromCT('2027-01-01T08:00', 'x').toISOString(), '2027-01-01T14:00:00.000Z');
  assert.equal(FF.fromCT('2027-07-02T08:00', 'x').toISOString(), '2027-07-02T13:00:00.000Z');
  assert.equal(FF.toCT('2027-01-01T23:00:00Z'), '2027-01-01T17:00');
  assert.throws(() => FF.fromCT('tomorrow', 'Starts'), /Starts/);
});

test('rounds about a coworker or a birthday need consent; product wording needs Compliance', () => {
  const b = FF.readRound({ type: 'typed', q: 'Whose birthday is on Halloween?', answers: 'Jo' });
  assert.equal(b.data.person, true); assert.equal(b.data.consent, false);
  const p = FF.readRound({ type: 'choice', q: 'Our savings rate is?', right: '4%', wrong: '3%\n2%' });
  assert.equal(p.needs, true);
  const f = FF.readRound({ type: 'choice', q: 'Top of a Christmas tree?', right: 'Star', wrong: 'Bow\nBell\nWreath' });
  assert.equal(f.needs, false); assert.equal(f.data.person, false);
  assert.throws(() => FF.readRound({ type: 'choice', q: 'X?', right: 'A', wrong: 'A' }), /different/);
  assert.throws(() => FF.readRound({ type: 'match', mode: 'emoji', pairs: '🎄 🎁' }), /4 to 8/);
});

if (!process.env.TEST_DATABASE_URL) { test('first friday api tests', { skip: 'TEST_DATABASE_URL not set' }, () => {}); return; }
process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
const { pool, one, q, many } = require('../src/db');
const { migrate } = require('../db/migrate');
const { createApp } = require('../src/server');
const { makeClient, addPerson } = require('./_client');

let base, server; const Client = makeClient(() => base, { one, q }); const C = {}; const id = {};
const addQ = (topic, n) => q(`INSERT INTO content_items (kind, key, title, topic, source, status, data, needs_compliance, reviewed_at)
  VALUES ('question', $1, $1, $2, 'Test source', 'active', $3, false, now())`,
[`${topic} lib ${n}`, topic, JSON.stringify({ question: `${topic} lib ${n}?`, answer: 'Right', wrong: ['Wrong A', 'Wrong B', 'Wrong C'] })]);
const back = (playId, secs) => q(`UPDATE ff_plays SET served_at = now() - ($2 || ' seconds')::interval WHERE id=$1`, [playId, String(secs)]);
const live = (from = -3600, to = 3600) => ({ starts_at: FF.toCT(Date.now() + from * 1000), ends_at: FF.toCT(Date.now() + to * 1000) });
const JPG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(200, 1)]).toString('base64');

test.before(async () => {
  await migrate();
  await q('TRUNCATE ff_rooms, ff_images, content_items, content_seen, game_plays, game_entries, sessions, audit_log, employees RESTART IDENTITY CASCADE');
  id.ann = await addPerson({ one }, 'FF-1', 'ann.emp');
  id.bob = await addPerson({ one }, 'FF-2', 'bob.emp', { market: 'Dallas' });
  id.cc = await addPerson({ one }, 'FF-3', 'cora.ccm', { roles: ['ccm'] });
  id.comp = await addPerson({ one }, 'FF-4', 'cam.comp', { roles: ['comp'] });
  for (let i = 0; i < 4; i++) await addQ('fun', i);
  server = createApp().listen(0); await new Promise(r => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
  for (const u of ['ann.emp', 'bob.emp', 'cora.ccm', 'cam.comp']) C[u.split('.')[0]] = await new Client().login(u);
});
test.after(async () => { server.close(); await pool.end(); });

test('who can run it, review it and play it', async () => {
  assert.equal((await C.ann.get('/api/ff/admin/rooms')).status, 403);
  assert.equal((await C.cam.get('/api/ff/admin/rooms')).status, 403);
  assert.equal((await C.cora.get('/api/ff/admin/rooms')).status, 200);
  assert.equal((await C.ann.get('/api/ff/review')).status, 403);
  assert.equal((await C.cam.get('/api/ff/review')).status, 200);
  assert.ok((await C.cora.get('/api/mods')).data.perms.includes('ff.run'));
  assert.ok((await C.cam.get('/api/mods')).data.perms.includes('ff.review'));
  assert.deepEqual((await C.ann.get('/api/ff')).data.rooms, []);
});

test('question bank: suggestions by month and the past First Friday rounds', async () => {
  const s = (await C.cora.get('/api/ff/admin/bank?shelf=suggest&month=12')).data;
  assert.ok(s.items.length > 5);
  assert.ok(s.items.every(x => x.month === 12 || x.month === 0));
  assert.equal(s.items[0].month, 12, 'this month first');
  const p = (await C.cora.get('/api/ff/admin/bank?shelf=past&month=10')).data;
  assert.equal(p.items.length, 10);
  assert.ok(p.items.some(x => x.person), 'birthday question flagged as naming a coworker');
  const sp = (await C.cora.get('/api/ff/admin/bank?shelf=suggest&cat=sports')).data;
  assert.ok(sp.items.length && sp.items.every(x => x.cat === 'sports'));
});

test('build, gates, publish, play, score, leaderboard, results', async () => {
  const mk = await C.cora.post('/api/ff/admin/rooms', { title: 'Test First Friday', ...live(), reveal: 'round', random_count: 1, random_topics: ['fun'] });
  assert.equal(mk.status, 200, JSON.stringify(mk.data)); const rid = mk.data.id;
  const add = b => C.cora.post(`/api/ff/admin/rooms/${rid}/rounds`, b);
  const up = await C.cora.post('/api/ff/admin/images', { data: 'data:image/jpeg;base64,' + JPG });
  assert.equal(up.status, 200);
  const rounds = [
    { type: 'choice', q: 'Top of a Christmas tree?', right: 'Star', wrong: 'Bow\nBell\nWreath', why: 'Tradition.' },
    { type: 'tf', q: 'An octopus has three hearts.', right: 'true', labels: 'ff' },
    { type: 'picture', q: 'How many reindeer?', right: '9', wrong: '8\n10\n11', img: up.data.id, reveal: 'blur' },
    { type: 'typed', q: 'Roman emperor August is named after?', answers: 'Augustus Caesar\nAugustus' },
    { type: 'emoji', emojis: '🚂 ❄️ 🎅 🔔', answers: 'The Polar Express' },
    { type: 'closest', q: 'Volunteer hours in November?', answer: '1,000', unit: 'hours', tolerance: 500 },
    { type: 'poll', q: 'Best holiday treat?', opts: 'Cookies\nPie\nTamales' },
    { type: 'tiles' },
    { type: 'match', mode: 'emoji', pairs: '🎄 🎁 ⛄ 🦌' },
    { type: 'lie', who: 'Cora', truths: 'I have a dog\nI ran a marathon', lie: 'I hate tacos', consent: false },
    { type: 'emoji', emojis: '📱 ⚡ 💸', answers: 'Zelle', about: 'product' }
  ];
  const ids = [];
  for (const b of rounds) { const r = await add(b); assert.equal(r.status, 200, JSON.stringify(r.data)); ids.push(r.data.id); }
  const d = (await C.cora.get(`/api/ff/admin/rooms/${rid}`)).data;
  assert.equal(d.rounds.length, 11);
  assert.ok(d.blockers.some(x => /Compliance/.test(x)), 'product round waits on Compliance');
  assert.ok(d.blockers.some(x => /coworker/.test(x)), 'two truths needs consent');
  assert.equal((await C.cora.post(`/api/ff/admin/rooms/${rid}/publish`)).status, 400);
  // Compliance checks the product round; consent is recorded on the coworker round.
  const rev = (await C.cam.get('/api/ff/review')).data.rounds;
  assert.equal(rev.length, 1);
  assert.equal((await C.cam.post('/api/ff/review/' + rev[0].id)).status, 200);
  assert.equal((await C.cora.put('/api/ff/admin/rounds/' + ids[9], { ...rounds[9], consent: true })).status, 200);
  // Players can't see drafts.
  assert.equal((await C.ann.post(`/api/ff/rooms/${rid}/start`)).status, 400);
  assert.equal((await C.ann.get(`/api/ff/images/${up.data.id}`)).status, 404);
  assert.equal((await C.cora.post(`/api/ff/admin/rooms/${rid}/publish`)).status, 200);
  assert.equal((await C.ann.get(`/api/ff/images/${up.data.id}`)).status, 200);
  const list = (await C.ann.get('/api/ff')).data.rooms;
  assert.equal(list.length, 1); assert.equal(list[0].rounds, 12); assert.equal(list[0].open, true);

  // Ann plays.
  assert.equal((await C.ann.post(`/api/ff/rooms/${rid}/start`)).status, 200);
  const play = await one('SELECT * FROM ff_plays WHERE room_id=$1 AND employee_id=$2', [rid, id.ann]);
  assert.equal(play.items.length, 12);
  assert.equal(play.items.filter(x => x.c).length, 1, 'one random library question per person');
  const seen = []; let poll = 0;
  for (let guard = 0; guard < 20; guard++) {
    const g = (await C.ann.get(`/api/ff/rooms/${rid}/play`)).data;
    if (g.done) { assert.ok(g.score > 0); break; }
    const r = g.round; seen.push(r.type);
    assert.equal(r.right, undefined, 'no answers sent to the phone'); assert.equal(r.answers, undefined);
    const p = await one('SELECT id FROM ff_plays WHERE room_id=$1 AND employee_id=$2', [rid, id.ann]);
    let res;
    if (r.type === 'choice' && r.q === 'Top of a Christmas tree?') {
      res = (await C.ann.post(`/api/ff/rooms/${rid}/answer`, { idx: g.idx, pick: 'Star' })).data;
      assert.equal(res.ok, true); assert.ok(res.points >= 140, 'fast and right is worth up to 150'); assert.equal(res.why, 'Tradition.');
    } else if (r.type === 'choice') {
      await back(p.id, 10); // half the time gone: less speed bonus
      res = (await C.ann.post(`/api/ff/rooms/${rid}/answer`, { idx: g.idx, pick: 'Right' })).data;
      assert.equal(res.ok, true); assert.ok(res.points >= 120 && res.points <= 130, String(res.points));
    } else if (r.type === 'tf') {
      assert.deepEqual(r.opts, ['Fact', 'Fiction']);
      res = (await C.ann.post(`/api/ff/rooms/${rid}/answer`, { idx: g.idx, pick: 'Fiction' })).data;
      assert.equal(res.ok, false); assert.equal(res.points, 0); assert.equal(res.right, 'Fact');
    } else if (r.type === 'picture') {
      assert.ok(r.img.startsWith('/api/ff/images/')); assert.equal(r.reveal, 'blur'); assert.equal(r.opts.length, 4);
      await back(p.id, 60); // walked away: timed out
      const g2 = (await C.ann.get(`/api/ff/rooms/${rid}/play`)).data;
      assert.equal(g2.idx, g.idx + 1, 'a timed-out round is skipped with zero');
      const a = await one('SELECT points, ok FROM ff_answers WHERE play_id=$1 AND idx=$2', [p.id, g.idx]);
      assert.equal(a.points, 0); assert.equal(a.ok, false);
      continue;
    } else if (r.type === 'typed') {
      res = (await C.ann.post(`/api/ff/rooms/${rid}/answer`, { idx: g.idx, text: 'augustus ceesar' })).data;
      assert.equal(res.ok, true);
    } else if (r.type === 'emoji' && r.emojis.includes('🚂')) {
      res = (await C.ann.post(`/api/ff/rooms/${rid}/answer`, { idx: g.idx, text: 'polar express' })).data;
      assert.equal(res.ok, true);
    } else if (r.type === 'emoji') {
      res = (await C.ann.post(`/api/ff/rooms/${rid}/answer`, { idx: g.idx, timeout: true })).data;
      assert.equal(res.points, 0); assert.equal(res.right, 'Zelle');
    } else if (r.type === 'closest') {
      res = (await C.ann.post(`/api/ff/rooms/${rid}/answer`, { idx: g.idx, num: '1,250' })).data;
      assert.ok(res.points >= 50 && res.points < 100, 'half way to zero: about half the points');
    } else if (r.type === 'poll') {
      res = (await C.ann.post(`/api/ff/rooms/${rid}/answer`, { idx: g.idx, pick: 'Tamales' })).data;
      assert.equal(res.points, 0); assert.equal(res.ok, null); poll++;
      const a = await one('SELECT answer FROM ff_answers WHERE play_id=$1 AND idx=$2', [p.id, g.idx]);
      assert.equal(a.answer, null, 'poll picks are never stored with the person');
    } else if (r.type === 'tiles') {
      let found = 0;
      for (let i = 0; i < 16; i++) { const t = (await C.ann.post(`/api/ff/rooms/${rid}/tap`, { idx: g.idx, i })).data; if (t.boom != null) { assert.ok(Array.isArray(t.bad)); break; } found = t.found; }
      res = (await C.ann.post(`/api/ff/rooms/${rid}/answer`, { idx: g.idx })).data;
      assert.equal(res.points, Math.round(100 * found / 12));
    } else if (r.type === 'match') {
      assert.equal(r.cards.length, 8);
      res = (await C.ann.post(`/api/ff/rooms/${rid}/answer`, { idx: g.idx, found: 4, moves: 8 })).data;
      assert.equal(res.ok, true); assert.ok(res.points >= 50 && res.points <= 100);
    } else if (r.type === 'lie') {
      assert.equal(r.who, 'Cora'); assert.equal(r.opts.length, 3);
      res = (await C.ann.post(`/api/ff/rooms/${rid}/answer`, { idx: g.idx, pick: 'I hate tacos' })).data;
      assert.equal(res.ok, true);
    }
    // Answering the same round twice does nothing.
    assert.ok([400, 409].includes((await C.ann.post(`/api/ff/rooms/${rid}/answer`, { idx: g.idx, pick: 'Star' })).status));
  }
  assert.equal(poll, 1);
  assert.equal(new Set(seen).size >= 9, true);
  const fin = await one('SELECT * FROM ff_plays WHERE room_id=$1 AND employee_id=$2', [rid, id.ann]);
  assert.ok(fin.finished_at);
  assert.equal((await one(`SELECT entries FROM game_entries WHERE employee_id=$1 AND source='firstfriday'`, [id.ann])).entries, 1);
  assert.ok(await one(`SELECT 1 FROM game_plays WHERE employee_id=$1 AND game='firstfriday'`, [id.ann]));
  // One try: starting again doesn't reset anything.
  await C.ann.post(`/api/ff/rooms/${rid}/start`);
  assert.equal((await one('SELECT count(*)::int AS n FROM ff_plays WHERE employee_id=$1', [id.ann])).n, 1);
  assert.equal((await C.ann.get(`/api/ff/rooms/${rid}/play`)).data.done, true);

  // Locked once anyone has played.
  assert.equal((await C.cora.post(`/api/ff/admin/rooms/${rid}/rounds`, rounds[0])).status, 400);
  assert.equal((await C.cora.del('/api/ff/admin/rounds/' + ids[0])).status, 400);

  // Bob gets his own order and his own answer order.
  await C.bob.post(`/api/ff/rooms/${rid}/start`);
  const bp = await one('SELECT items FROM ff_plays WHERE room_id=$1 AND employee_id=$2', [rid, id.bob]);
  assert.equal(bp.items.length, 12);
  const b1 = (await C.bob.get(`/api/ff/rooms/${rid}/play`)).data;
  const b1again = (await C.bob.get(`/api/ff/rooms/${rid}/play`)).data;
  assert.deepEqual(b1.round, b1again.round, 'refreshing shows the same round, same answer order');

  const board = (await C.bob.get(`/api/ff/rooms/${rid}/board`)).data;
  assert.equal(board.players, 1); assert.equal(board.top[0].name, 'ann T.'); assert.equal(board.me, null);
  const res = (await C.cora.get(`/api/ff/admin/rooms/${rid}/results`)).data;
  assert.equal(res.players, 1);
  const pb = res.market.find(x => x.name === 'Permian Basin'); assert.equal(pb.played, 1);
  const pr = res.rounds.find(x => x.type === 'poll'); assert.equal(pr.poll, null, 'poll totals hidden under 5 votes'); assert.equal(pr.votes, 1);
  assert.ok(res.random && res.random.answered === 1);
  const svg = await C.ann.get(`/api/ff/rooms/${rid}/qr.svg`);
  assert.equal(svg.status, 200); assert.ok(String(svg.data).includes('<svg'));

  // Copy into a new draft for next month: rounds copied, Compliance looks again.
  const cp = await C.cora.post(`/api/ff/admin/rooms/${rid}/copy`);
  assert.equal(cp.status, 200);
  const cd = (await C.cora.get(`/api/ff/admin/rooms/${cp.data.id}`)).data;
  assert.equal(cd.rounds.length, 11); assert.equal(cd.room.status, 'draft'); assert.equal(cd.locked, false);
  assert.ok(cd.blockers.some(x => /Compliance/.test(x)));
  assert.notEqual(cd.rounds.find(x => x.type === 'picture').data.img, up.data.id, 'pictures copied');
});

test('game clock, hidden answers, per-person questions, cheat flags, drawing 3 winners', async () => {
  // A team in one department: Dee plays first, Eli copies her answers (same wrong one too), Fay plays on her own.
  const dep = (await one(`INSERT INTO departments (name) VALUES ('FF Test Ops') RETURNING id`)).id;
  id.dee = await addPerson({ one }, 'FF-5', 'dee.emp'); id.eli = await addPerson({ one }, 'FF-6', 'eli.emp'); id.fay = await addPerson({ one }, 'FF-7', 'fay.emp');
  await q('UPDATE employees SET department_id=$1 WHERE id = ANY($2)', [dep, [id.dee, id.eli]]);
  for (const u of ['dee.emp', 'eli.emp', 'fay.emp']) C[u.split('.')[0]] = await new Client().login(u);
  const mk = await C.cora.post('/api/ff/admin/rooms', { title: 'Clock test', ...live(3600, 7200), per_person: 5, winner_mode: 'draw', winner_count: 3, min_pct: 50 });
  assert.equal(mk.status, 200, JSON.stringify(mk.data)); const rid = mk.data.id;
  const qs = ['Red', 'Blue', 'Green', 'Gold', 'Pink', 'Gray'];
  for (const [i, c] of qs.entries()) assert.equal((await C.cora.post(`/api/ff/admin/rooms/${rid}/rounds`, { type: 'choice', q: `Color ${i}?`, right: c, wrong: 'Nope\nNah\nNo way' })).status, 200);
  let d = (await C.cora.get(`/api/ff/admin/rooms/${rid}`)).data;
  assert.equal(d.room.reveal, 'end', 'monthly rooms hide answers until the end by default');
  assert.equal(d.room.per_person, 5);
  assert.equal((await C.cora.post(`/api/ff/admin/rooms/${rid}/publish`)).status, 200);
  // Before the start: a countdown, no playing.
  const pre = (await C.dee.get(`/api/ff/rooms/${rid}/play`)).data;
  assert.equal(pre.phase, 'soon'); assert.ok(pre.starts_at && pre.ends_at);
  assert.equal((await C.dee.post(`/api/ff/rooms/${rid}/start`)).status, 400);
  await q(`UPDATE ff_rooms SET starts_at = now() - interval '1 hour', ends_at = now() + interval '1 hour' WHERE id=$1`, [rid]);
  const playAll = async (who, pick, wait) => {
    assert.equal((await C[who].post(`/api/ff/rooms/${rid}/start`)).status, 200);
    for (let k = 0; k < 10; k++) {
      const g = (await C[who].get(`/api/ff/rooms/${rid}/play`)).data;
      if (g.done) return g;
      assert.equal(g.score, null, 'score hidden while the game runs');
      if (wait) await q(`UPDATE ff_plays SET served_at = now() - interval '${wait} seconds' WHERE room_id=$1 AND employee_id=$2`, [rid, id[who]]);
      const a = (await C[who].post(`/api/ff/rooms/${rid}/answer`, { idx: g.idx, pick: pick(g.round) })).data;
      assert.equal(a.hidden, true); assert.equal(a.right, undefined, 'right answer not shown until the end'); assert.equal(a.ok, undefined);
    }
  };
  const right = r => r.opts.find(o => qs.includes(o));
  // Dee: all right except her first round, where she picks "Nope". (Each person gets 5 of the 6 rounds at random,
  // so a fixed question such as "Color 0" is missing from her set 1 time in 6 and the copy check had nothing to find.)
  let wrongQ = null;
  const dg = await playAll('dee', r => { wrongQ = wrongQ || r.q; return r.q === wrongQ ? 'Nope' : right(r); }, 4);
  assert.equal(dg.hidden, true); assert.equal(dg.score, undefined);
  const deeItems = (await one('SELECT items FROM ff_plays WHERE room_id=$1 AND employee_id=$2', [rid, id.dee])).items;
  assert.equal(deeItems.length, 5, '5 of the 6 rounds per person');
  // Eli gets the same set as Dee (so the copy check has something to compare) and copies her answers.
  await C.eli.post(`/api/ff/rooms/${rid}/start`);
  await q('UPDATE ff_plays SET items=$3 WHERE room_id=$1 AND employee_id=$2', [rid, id.eli, JSON.stringify(deeItems)]);
  await playAll('eli', r => (r.q === wrongQ ? 'Nope' : right(r)), 4);
  await playAll('fay', right, 1);   // fast: answers in about a second each
  await playAll('ann', r => 'Nope', 4);  // under the 50% minimum
  // Leaderboard hides scores until the end; winners can't be drawn early.
  const hb = (await C.bob.get(`/api/ff/rooms/${rid}/board`)).data;
  assert.equal(hb.hidden, true); assert.equal(hb.players, 4); assert.deepEqual(hb.top, []);
  assert.equal((await C.cora.post(`/api/ff/rooms/${rid}/announce`)).status, 400);
  assert.equal((await C.ann.post(`/api/ff/rooms/${rid}/end`)).status, 403);
  // Time's up.
  await q(`UPDATE ff_rooms SET ends_at = now() - interval '1 second' WHERE id=$1`, [rid]);
  assert.equal((await C.bob.post(`/api/ff/rooms/${rid}/start`)).status, 400);
  const res = (await C.cora.get(`/api/ff/admin/rooms/${rid}/results`)).data;
  const P = n => res.people.find(x => x.name.startsWith(n));
  assert.ok(P('eli').flags.some(f => /Same answers as dee/.test(f)), JSON.stringify(P('eli').flags));
  assert.equal(P('dee').flags.length, 0);
  assert.ok(P('fay').flags.some(f => /under 2 seconds/.test(f)));
  assert.equal(P('ann').qualifies, false, 'below the minimum % right');
  assert.equal(P('eli').held, true); assert.equal(P('eli').qualifies, false);
  // Fay is cleared after a look; Eli is disqualified.
  assert.equal((await C.cora.post(`/api/ff/rooms/${rid}/plays/${P('fay').play}/review`, { review: 'ok' })).status, 200);
  assert.equal((await C.cora.post(`/api/ff/rooms/${rid}/plays/${P('eli').play}/review`, { review: 'dq', note: 'Shared answers' })).status, 200);
  const an = await C.cora.post(`/api/ff/rooms/${rid}/announce`);
  assert.equal(an.status, 200, JSON.stringify(an.data));
  const w = an.data.winners;
  assert.equal(w.qualified, 2); assert.deepEqual(w.picked.map(x => x.name).sort(), ['dee T.', 'fay T.']);
  assert.equal(w.fastest.name, 'fay T.'); assert.equal(w.accurate.name, 'fay T.');
  assert.equal((await C.cora.post(`/api/ff/rooms/${rid}/announce`)).status, 400, 'no second announce without Draw again');
  assert.equal((await C.cora.post(`/api/ff/rooms/${rid}/announce`, { redraw: true })).status, 200);
  assert.ok(await one(`SELECT 1 FROM audit_log WHERE action='ff.redraw'`));
  assert.ok(await one(`SELECT 1 FROM inbox WHERE employee_id=$1 AND tag=$2`, [id.fay, `ff-win-${rid}`]), 'winners get a notice');
  // After the end: everyone sees the winners and their own answers.
  const dd = (await C.dee.get(`/api/ff/rooms/${rid}/play`)).data;
  assert.equal(dd.phase, 'over'); assert.equal(dd.winners.picked.length, 2); assert.ok(dd.winners.picked.some(x => x.me));
  assert.equal(dd.right, 4); assert.equal(dd.review.length, 5); assert.ok(dd.review.some(x => x.answer === 'Nope' && x.ok === false && x.right === qs[Number(wrongQ.match(/\d+/)[0])]));
  assert.equal((await C.bob.get(`/api/ff/rooms/${rid}/board`)).data.top.length, 4);
});

test('auto-announce when time is up (worker)', async () => {
  const mk = await C.cora.post('/api/ff/admin/rooms', { title: 'Auto', ...live(), winner_mode: 'top', winner_count: 1, min_pct: 0, auto_announce: true });
  const rid = mk.data.id;
  await C.cora.post(`/api/ff/admin/rooms/${rid}/rounds`, { type: 'tf', q: 'Sky is blue.', right: 'true' });
  await C.cora.post(`/api/ff/admin/rooms/${rid}/publish`);
  await C.bob.post(`/api/ff/rooms/${rid}/start`);
  const g = (await C.bob.get(`/api/ff/rooms/${rid}/play`)).data;
  await C.bob.post(`/api/ff/rooms/${rid}/answer`, { idx: g.idx, pick: 'True' });
  await q(`UPDATE ff_rooms SET ends_at = now() - interval '1 minute' WHERE id=$1`, [rid]);
  await FF.tick();
  const rm = await one('SELECT winners, announced_at FROM ff_rooms WHERE id=$1', [rid]);
  assert.ok(rm.announced_at); assert.equal(rm.winners.picked[0].name, 'bob T.');
});

test('on-demand team game: host, join code, start now, timer, top 3', async () => {
  // Ann is a regular employee: can't host. An officer can.
  id.gus = await addPerson({ one }, 'FF-8', 'gus.off', { officer: true });
  C.gus = await new Client().login('gus.off');
  assert.equal((await C.ann.get('/api/ff/host')).status, 403);
  assert.ok((await C.gus.get('/api/mods')).data.perms.includes('ff.host'));
  const h = (await C.gus.get('/api/ff/host')).data;
  const src = h.sources.find(x => x.title === 'Test First Friday');
  assert.ok(src, 'published rooms with every round cleared can be reused');
  assert.ok(!h.sources.some(x => x.title.startsWith('Copy of')), 'drafts are not offered');
  const mk = await C.gus.post('/api/ff/host', { title: 'Branch huddle', from: src.id, minutes: 5, random_count: 2 });
  assert.equal(mk.status, 200, JSON.stringify(mk.data)); const gid = mk.data.id;
  const hg = (await C.gus.get(`/api/ff/host/${gid}`)).data;
  assert.equal(hg.phase, 'lobby'); assert.match(hg.code, /^[A-Z2-9]{5}$/);
  // Not joined yet: can't start; not listed.
  assert.equal((await C.bob.post(`/api/ff/rooms/${gid}/start`)).status, 403);
  assert.ok(!(await C.bob.get('/api/ff')).data.rooms.some(x => x.id === gid));
  assert.equal((await C.bob.post('/api/ff/join', { code: 'ZZZZZ' })).status, 404);
  const j = await C.bob.post('/api/ff/join', { code: hg.code.toLowerCase() });
  assert.equal(j.status, 200); assert.equal(j.data.id, gid);
  await C.fay.post('/api/ff/join', { code: hg.code });
  const lob = (await C.bob.get(`/api/ff/rooms/${gid}/play`)).data;
  assert.equal(lob.phase, 'lobby'); assert.equal(lob.members, 2);
  assert.equal((await C.bob.post(`/api/ff/rooms/${gid}/start`)).status, 400, 'waiting for the host');
  assert.equal((await C.bob.post(`/api/ff/rooms/${gid}/go`)).status, 403, 'only the host starts it');
  const go = await C.gus.post(`/api/ff/rooms/${gid}/go`);
  assert.equal(go.status, 200);
  assert.equal(Math.round((new Date(go.data.ends_at) - new Date(go.data.starts_at)) / 60000), 5);
  assert.equal((await C.bob.get(`/api/ff/rooms/${gid}/play`)).data.phase, 'soon', '10-second countdown');
  await q(`UPDATE ff_rooms SET starts_at = now() - interval '1 second' WHERE id=$1`, [gid]);
  assert.equal((await C.bob.post(`/api/ff/rooms/${gid}/start`)).status, 200);
  const g = (await C.bob.get(`/api/ff/rooms/${gid}/play`)).data;
  assert.equal(g.total, 13, '11 reused rounds + 2 random');
  const a = (await C.bob.post(`/api/ff/rooms/${gid}/answer`, { idx: g.idx, timeout: true })).data;
  assert.equal(a.hidden, undefined, 'team games show answers as you go');
  const hp = (await C.gus.get(`/api/ff/host/${gid}`)).data;
  assert.equal(hp.people.length, 2); assert.equal(hp.people.find(x => x.name === 'bob T.').at, 1);
  // Host ends it early; top 3 announced right away.
  assert.equal((await C.gus.post(`/api/ff/rooms/${gid}/end`)).status, 200);
  const an = await C.gus.post(`/api/ff/rooms/${gid}/announce`);
  assert.equal(an.status, 200, JSON.stringify(an.data));
  assert.equal(an.data.winners.mode, 'top');
  assert.equal((await C.bob.post(`/api/ff/rooms/${gid}/answer`, { idx: 1, pick: 'x' })).status, 400, 'closed');
  // The QR on the host screen opens the join page with the code.
  const svg = await C.gus.get(`/api/ff/rooms/${gid}/qr.svg`);
  assert.equal(svg.status, 200);
  // Monthly admin lists don't fill up with team games.
  assert.ok(!(await C.cora.get('/api/ff/admin/rooms')).data.rooms.some(x => x.id === gid));
});
