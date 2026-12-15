'use strict';
// Game Day (Eddie, Dec 14 2026): the three games that used to sit in the Preview drawer, now live with real data.
//   - Daily Five: five questions a day from the approved Content library: 1 volunteering, 2 Product of the Month
//     (this month's priority first, then product and money questions), 1 Know CNB, 1 just for fun. Each person gets
//     their own rotation (no repeats until they've seen everything). One counted play a day.
//   - Streaks: days in a row with at least one game played.
//   - Scratch card: unlocks once today's Daily Five and one other bank game are done (Eddie, Dec 14: bank games are
//     the ones we push). Reveals 1 to 3 bonus entries.
//   - Monthly bingo: a 5x5 card per person per month. Squares fill in by themselves from real activity in the app
//     (volunteer hours, events, training, games). A line earns bonus entries once a month.
//   - Game Day Drawing entries: 1 for each day's Daily Five, scratch card bonuses, 2 for every 7-day streak, 3 for a
//     bingo. Stored in game_entries, which a raffle with the "Game Day entries" rule draws from.
//   - Live games at events: see live.js in this folder.
// No sample data: if the library has no approved questions yet, Daily Five says so instead of making some up.
const express = require('express');
const crypto = require('crypto');
const { q, one, many, tx } = require('../db');
const C = require('../content');
const G = require('../games');
const { Bad, int, today } = require('../util');

const name = 'gameday';
const TZ_DAY = col => `(${col} AT TIME ZONE 'America/Chicago')::date`;

async function migrate(pool) {
  await pool.query(`CREATE TABLE IF NOT EXISTS game_entries (
    id serial PRIMARY KEY,
    employee_id int NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
    source text NOT NULL CHECK (source IN ('daily5','scratch','streak','bingo','live','firstfriday')),
    ref text NOT NULL,
    entries int NOT NULL CHECK (entries BETWEEN 0 AND 20),
    at timestamptz NOT NULL DEFAULT now(),
    UNIQUE (employee_id, source, ref))`);
  // First Friday (Dec 15 2026) also earns entries.
  await pool.query(`ALTER TABLE game_entries DROP CONSTRAINT IF EXISTS game_entries_source_check`);
  await pool.query(`ALTER TABLE game_entries ADD CONSTRAINT game_entries_source_check CHECK (source IN ('daily5','scratch','streak','bingo','live','firstfriday'))`);
  await pool.query(`CREATE TABLE IF NOT EXISTS daily5_days (
    employee_id int NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
    day date NOT NULL,
    items jsonb NOT NULL,
    answers jsonb NOT NULL DEFAULT '[]',
    score int,
    finished_at timestamptz,
    PRIMARY KEY (employee_id, day))`);
  await pool.query(`CREATE TABLE IF NOT EXISTS scratch_cards (
    employee_id int NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
    day date NOT NULL,
    prize int NOT NULL,
    scratched_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (employee_id, day))`);
  await pool.query(`CREATE TABLE IF NOT EXISTS bingo_wins (
    employee_id int NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
    month text NOT NULL,
    line text NOT NULL,
    won_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (employee_id, month))`);
}

// ---------- Daily Five ----------
const SLOTS = [
  { label: 'Volunteering', topics: ['volunteering', 'nonprofit'] },
  { label: 'Product of the Month', topics: ['product', 'money'], featured: true },
  { label: 'Product of the Month', topics: ['product', 'money'], featured: true },
  { label: 'Know CNB', topics: ['cnb', 'history', 'market'] },
  { label: 'Just for fun', topics: ['fun', 'local'] }
];
const hash = s => crypto.createHash('sha1').update(s).digest().readUInt32BE(0);

// Pick five new questions for this person: each slot from its topics, then anything left, never twice in one day.
async function pickFive(me) {
  const pool = await many(`SELECT c.id, c.topic, c.featured, c.data FROM content_items c WHERE c.kind='question' AND ${C.USABLE}`);
  if (!pool.length) return [];
  const seen = new Map((await many(`SELECT ref, seen_at FROM content_seen WHERE employee_id=$1 AND ref LIKE 'd5:%'`, [me])).map(x => [Number(x.ref.slice(3)), new Date(x.seen_at).getTime()]));
  const order = pool.slice().sort((a, b) => {
    const sa = seen.get(a.id) || 0, sb = seen.get(b.id) || 0;
    if (!!sa !== !!sb) return sa ? 1 : -1;            // unseen first
    if (sa !== sb) return sa - sb;                      // then the longest ago
    return hash(`${me}:${a.id}`) - hash(`${me}:${b.id}`); // each person's own order
  });
  const used = new Set(); const out = [];
  const take = (fn, label) => { const x = order.find(c => !used.has(c.id) && fn(c)); if (x) { used.add(x.id); out.push({ ...x, slot: label }); return true; } return false; };
  for (const s of SLOTS) {
    if (s.featured && take(c => c.featured && !seen.has(c.id), s.label)) continue; // this month's priority, once each
    take(c => s.topics.includes(c.topic), s.label);
  }
  while (out.length < 5 && take(() => true, 'Bonus'));
  if (out.length) await q(`INSERT INTO content_seen (employee_id, ref) SELECT $1, unnest($2::text[]) ON CONFLICT (employee_id, ref) DO UPDATE SET seen_at=now()`, [me, out.map(x => 'd5:' + x.id)]);
  return out;
}
const shuffled = (arr, seed) => arr.map((v, i) => [v, hash(seed + ':' + i)]).sort((a, b) => a[1] - b[1]).map(x => x[0]);

async function daily5Day(me, day, { create = true } = {}) {
  let d = await one('SELECT * FROM daily5_days WHERE employee_id=$1 AND day=$2', [me, day]);
  if (!d && create) {
    const picks = await pickFive(me);
    if (!picks.length) return null;
    const items = picks.map(p => ({ id: p.id, slot: p.slot, featured: p.featured, q: p.data.question, right: p.data.answer,
      opts: shuffled([p.data.answer, ...p.data.wrong], `${me}:${day}:${p.id}`), why: p.data.explanation || '' }));
    d = await one(`INSERT INTO daily5_days (employee_id, day, items) VALUES ($1,$2,$3) ON CONFLICT (employee_id, day) DO UPDATE SET day=EXCLUDED.day RETURNING *`, [me, day, JSON.stringify(items)]);
  }
  return d;
}
// What the player sees: no right answers until they've answered that question.
const publicDay = d => ({ day: String(d.day).slice(0, 10), done: !!d.finished_at, score: d.score,
  items: d.items.map((x, i) => { const a = d.answers[i]; return { slot: x.slot, featured: x.featured, q: x.q, opts: x.opts, ...(a ? { picked: a.pick, right: x.right, ok: a.ok, why: x.why } : {}) }; }) });

// ---------- streaks and entries ----------
async function playDays(me) {
  const rows = await many(`SELECT DISTINCT ${TZ_DAY('played_at')} AS d FROM game_plays WHERE employee_id=$1 AND played_at > now() - interval '400 days'
    UNION SELECT day FROM daily5_days WHERE employee_id=$1 AND finished_at IS NOT NULL`, [me]);
  return new Set(rows.map(r => String(r.d instanceof Date ? r.d.toISOString() : r.d).slice(0, 10)));
}
const addDays = (iso, n) => { const d = new Date(iso + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
function streakOf(days, t = today()) {
  let n = 0, d = days.has(t) ? t : addDays(t, -1);
  while (days.has(d)) { n++; d = addDays(d, -1); }
  return { streak: n, playedToday: days.has(t) };
}
const grant = (me, source, ref, n) => q(`INSERT INTO game_entries (employee_id, source, ref, entries) VALUES ($1,$2,$3,$4) ON CONFLICT DO NOTHING`, [me, source, ref, n]);
// Every 7 days in a row earns 2 bonus entries, once per streak milestone.
async function streakBonus(me) {
  const s = streakOf(await playDays(me));
  if (s.playedToday && s.streak >= 7 && s.streak % 7 === 0) await grant(me, 'streak', `${today()}:${s.streak}`, 2);
  return s;
}

// ---------- scratch card ----------
async function scratchState(me, day) {
  const d5 = await one('SELECT finished_at FROM daily5_days WHERE employee_id=$1 AND day=$2', [me, day]);
  // Bank games played today (any time today, Central), not counting the Daily Five itself.
  const puzzles = (await one(`SELECT count(DISTINCT game)::int AS n FROM game_plays WHERE employee_id=$1 AND game = ANY($3) AND ${TZ_DAY('played_at')} = $2`, [me, day, G.BANK])).n;
  const card = await one('SELECT prize FROM scratch_cards WHERE employee_id=$1 AND day=$2', [me, day]);
  return { daily5: !!(d5 && d5.finished_at), puzzles, need: 1, unlocked: !!(d5 && d5.finished_at) && puzzles >= 1, prize: card ? card.prize : null };
}

// ---------- bingo ----------
// Each square: what to do, where to do it, and how to count it this month. "game:x" squares count a play of game x.
const SQUARES = [
  ['vol', 'Volunteer at any event', '#/volunteer', 'hours'], ['vol3', 'Volunteer 3+ hours', '#/volunteer', 'hours3'],
  ['event', 'Check in at a CNB event', '#/volunteer', 'event'], ['train', 'Finish a training lesson', '#/training', 'training'],
  ['d5', 'Finish a Daily Five', '#/daily5', 'd5'], ['d5x3', 'Daily Five on 3 days', '#/daily5', 'd5x3'],
  ['d5x10', 'Daily Five on 10 days', '#/daily5', 'd5x10'], ['s3', '3-day streak', '#/play', 'streak3'], ['s7', '7-day streak', '#/play', 'streak7'],
  ['scratch', 'Scratch a card', '#/scratch', 'scratch'], ['photo', 'Share event photos', '#/share-photos', 'photo'], ['live', 'Play a live game', '#/live', 'game:live'],
  ['sunword', 'Solve a Sunword', '#/play/sunword', 'game:sunword'], ['huddle', 'Play Huddle', '#/play/huddle', 'game:huddle'], ['spokes', 'Play Sun Spokes', '#/play/spokes', 'game:spokes'],
  ['crosstown', 'Play Crosstown', '#/play/crosstown', 'game:crosstown'], ['sixsquare', 'Play Six Square', '#/play/sixsquare', 'game:sixsquare'], ['trail', 'Play Trailblazer', '#/play/trail', 'game:trail'],
  ['quiz', 'Take the Community Quiz', '#/play/quiz', 'game:quiz'], ['scam', 'Play Scam or Safe?', '#/play/scam', 'game:scam'], ['sunrush', 'Play Sun Rush', '#/play/sunrush', 'game:sunrush'],
  ['stack', 'Play Sky High', '#/play/stack', 'game:stack'], ['wordhunt', 'Play Word Hunt', '#/play/wordhunt', 'game:wordhunt'], ['scramble', 'Play Word Scramble', '#/play/scramble', 'game:scramble'],
  ['whocall', 'Play Who to Call', '#/play/whocall', 'game:whocall'], ['timeline', 'Play Timeline', '#/play/timeline', 'game:timeline'], ['branches', 'Play Name That Branch', '#/play/branches', 'game:branches']
];
const monthOf = (t = today()) => t.slice(0, 7);
const LINES = (() => {
  const L = [];
  for (let i = 0; i < 5; i++) { L.push(['Row ' + (i + 1), [0, 1, 2, 3, 4].map(j => i * 5 + j)]); L.push(['Column ' + (i + 1), [0, 1, 2, 3, 4].map(j => j * 5 + i)]); }
  L.push(['Diagonal', [0, 6, 12, 18, 24]], ['Diagonal', [4, 8, 12, 16, 20]]);
  return L;
})();
// The same 24 squares for a person all month (the middle one is free), in their own order.
const cardFor = (me, month) => SQUARES.slice().sort((a, b) => hash(`${me}:${month}:${a[0]}`) - hash(`${me}:${month}:${b[0]}`)).slice(0, 24);

async function bingo(me, t = today()) {
  const month = monthOf(t), from = month + '-01', to = addDays(addDays(from, 32).slice(0, 7) + '-01', -1);
  const [hrs, ev, tr, d5, sc, ph, games] = await Promise.all([
    one(`SELECT COALESCE(sum(minutes),0)::int AS m FROM hours WHERE employee_id=$1 AND status='approved' AND date BETWEEN $2 AND $3`, [me, from, to]),
    one(`SELECT count(*)::int AS n FROM event_hours WHERE employee_id=$1 AND date BETWEEN $2 AND $3`, [me, from, to]).catch(() => ({ n: 0 })),
    one(`SELECT count(*)::int AS n FROM training_completions WHERE employee_id=$1 AND date BETWEEN $2 AND $3`, [me, from, to]).catch(() => ({ n: 0 })),
    one(`SELECT count(*)::int AS n FROM daily5_days WHERE employee_id=$1 AND finished_at IS NOT NULL AND day BETWEEN $2 AND $3`, [me, from, to]),
    one(`SELECT count(*)::int AS n FROM scratch_cards WHERE employee_id=$1 AND day BETWEEN $2 AND $3`, [me, from, to]),
    one(`SELECT count(*)::int AS n FROM gallery_submissions WHERE employee_id=$1 AND status IN ('pending','approved') AND ${TZ_DAY('submitted_at')} BETWEEN $2 AND $3`, [me, from, to]).catch(() => ({ n: 0 })),
    many(`SELECT DISTINCT game FROM game_plays WHERE employee_id=$1 AND ${TZ_DAY('played_at')} BETWEEN $2 AND $3`, [me, from, to])
  ]);
  const played = new Set(games.map(g => g.game));
  // Best streak reached this month.
  const days = [...(await playDays(me))].filter(d => d >= from && d <= to).sort();
  let best = 0, run = 0, prev = null;
  for (const d of days) { run = prev && addDays(prev, 1) === d ? run + 1 : 1; best = Math.max(best, run); prev = d; }
  const has = rule => {
    if (rule.startsWith('game:')) return played.has(rule.slice(5));
    return ({ hours: hrs.m > 0, hours3: hrs.m >= 180, event: ev.n > 0, training: tr.n > 0, d5: d5.n >= 1, d5x3: d5.n >= 3, d5x10: d5.n >= 10,
      streak3: best >= 3, streak7: best >= 7, scratch: sc.n > 0, photo: ph.n > 0 })[rule] || false;
  };
  const card = cardFor(me, month);
  const squares = [];
  for (let i = 0, k = 0; i < 25; i++) {
    if (i === 12) { squares.push({ key: 'free', label: 'Free', done: true }); continue; }
    const [key, label, href, rule] = card[k++];
    squares.push({ key, label, href, done: has(rule) });
  }
  const line = LINES.find(([, idx]) => idx.every(i => squares[i].done));
  let won = await one('SELECT line, won_at FROM bingo_wins WHERE employee_id=$1 AND month=$2', [me, month]);
  if (line && !won) {
    await tx(async c => {
      const ins = await c.query(`INSERT INTO bingo_wins (employee_id, month, line) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING`, [me, month, line[0]]);
      if (ins.rowCount) await c.query(`INSERT INTO game_entries (employee_id, source, ref, entries) VALUES ($1,'bingo',$2,3) ON CONFLICT DO NOTHING`, [me, month]);
    });
    won = { line: line[0], won_at: new Date() };
  }
  return { month, squares, filled: squares.filter(s => s.done).length, bingo: won ? { line: won.line, at: won.won_at } : null,
    lines: LINES.filter(([, idx]) => idx.every(i => squares[i].done)).map(([n, idx]) => idx) };
}

// ---------- the Game Day Drawing ----------
// The live raffle that draws from Game Day entries (Raffles > "Game Day entries" rule), if there is one.
async function drawing(me) {
  const r = await one(`SELECT id, title, prize, start_date, end_date, draw_date FROM raffles WHERE status='live' AND rule='games' ORDER BY id DESC LIMIT 1`).catch(() => null);
  const mine = r
    ? await one(`SELECT COALESCE(sum(entries),0)::int AS n FROM game_entries WHERE employee_id=$1 AND ${TZ_DAY('at')} BETWEEN $2 AND $3`, [me, r.start_date, r.end_date])
    : await one(`SELECT COALESCE(sum(entries),0)::int AS n FROM game_entries WHERE employee_id=$1 AND to_char(${TZ_DAY('at')}, 'YYYY-MM')=$2`, [me, monthOf()]);
  return { raffle: r ? { id: r.id, title: r.title, prize: r.prize, end: String(r.end_date instanceof Date ? r.end_date.toISOString() : r.end_date).slice(0, 10) } : null, entries: mine.n };
}

// ---------- API ----------
const r = express.Router();
const me = req => {
  if (!req.user) throw new Bad('Please sign in.', 401);
  if (req.user.must_change) throw new Bad('Please set a new password first.', 403);
  return req.user.id;
};

// Everything the Play page's Game Day section needs, in one call.
r.get('/gameday', async (req, res) => {
  const id = me(req), t = today();
  const [d5, s, sc, b, dr] = await Promise.all([
    one('SELECT score, finished_at FROM daily5_days WHERE employee_id=$1 AND day=$2', [id, t]),
    playDays(id).then(streakOf), scratchState(id, t), bingo(id, t), drawing(id)]);
  const ready = (await one(`SELECT count(*)::int AS n FROM content_items c WHERE c.kind='question' AND ${C.USABLE}`)).n;
  const liveOpen = (await one(`SELECT count(*)::int AS n FROM live_games WHERE status IN ('lobby','question','reveal') AND created_at > now() - interval '12 hours'`).catch(() => ({ n: 0 }))).n;
  res.json({ today: t, daily5: { ready: ready > 0, done: !!(d5 && d5.finished_at), score: d5 ? d5.score : null }, streak: s, scratch: sc,
    bingo: { filled: b.filled, bingo: b.bingo, month: b.month }, drawing: dr, live: { open: liveOpen } });
});

r.get('/gameday/daily5', async (req, res) => {
  const id = me(req);
  const d = await daily5Day(id, today());
  if (!d) return res.json({ empty: true });
  res.json(publicDay(d));
});

r.post('/gameday/daily5/answer', async (req, res) => {
  const id = me(req), t = today();
  const i = int(req.body?.i, 'Question', { min: 0, max: 4 });
  const pick = String(req.body?.pick ?? '').slice(0, 200);
  const out = await tx(async c => {
    const d = (await c.query('SELECT * FROM daily5_days WHERE employee_id=$1 AND day=$2 FOR UPDATE', [id, t])).rows[0];
    if (!d) throw new Bad('Open today\'s Daily Five first.');
    const item = d.items[i];
    if (!item) throw new Bad('That question is not in today\'s set.');
    if (d.answers[i]) return d; // already answered: answers can't be changed
    if (!item.opts.includes(pick)) throw new Bad('Pick one of the answers.');
    const answers = d.answers.slice(); answers[i] = { pick, ok: pick === item.right };
    const doneAll = d.items.every((_, k) => answers[k]);
    const score = doneAll ? Math.round(answers.filter(a => a && a.ok).length / d.items.length * 100) : null;
    const row = (await c.query(`UPDATE daily5_days SET answers=$3, score=$4, finished_at=CASE WHEN $5 THEN now() ELSE NULL END WHERE employee_id=$1 AND day=$2 RETURNING *`,
      [id, t, JSON.stringify(answers), score, doneAll])).rows[0];
    if (doneAll) await c.query(`INSERT INTO game_entries (employee_id, source, ref, entries) VALUES ($1,'daily5',$2,1) ON CONFLICT DO NOTHING`, [id, t]);
    return row;
  });
  const s = out.finished_at ? await streakBonus(id) : null;
  res.json({ ...publicDay(out), streak: s });
});

r.get('/gameday/scratch', async (req, res) => res.json(await scratchState(me(req), today())));
r.post('/gameday/scratch', async (req, res) => {
  const id = me(req), t = today();
  const st = await scratchState(id, t);
  if (st.prize != null) return res.json(st);
  if (!st.unlocked) throw new Bad('Finish today\'s Daily Five and one more bank game to unlock your card.');
  // 1 entry most days, sometimes 2, now and then 3. Decided on the server.
  const roll = crypto.randomInt(100), prize = roll < 60 ? 1 : roll < 90 ? 2 : 3;
  await tx(async c => {
    const ins = await c.query(`INSERT INTO scratch_cards (employee_id, day, prize) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING`, [id, t, prize]);
    if (ins.rowCount) await c.query(`INSERT INTO game_entries (employee_id, source, ref, entries) VALUES ($1,'scratch',$2,$3) ON CONFLICT DO NOTHING`, [id, t, prize]);
  });
  res.json(await scratchState(id, t));
});

r.get('/gameday/bingo', async (req, res) => res.json(await bingo(me(req))));

module.exports = { name, migrate, router: r, streakOf, cardFor, SQUARES, LINES, pickFive, grant };
