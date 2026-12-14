'use strict';
// Live games at events (Eddie, Dec 14 2026: live, not preview). A host puts the game on a TV, everyone joins on their
// phone with a 4-digit code, and the host moves round by round.
//   - Trivia rounds come only from the approved Content library (same rule as every other game: active, sourced,
//     not expired, and Compliance-reviewed when it's about products or money). Nothing is made up.
//   - Closest guess rounds are typed by the host at setup ("How many volunteer hours did we log in November?").
//     Closest answer gets 100, second 60, third 30.
//   - Trivia: 100 for a right answer plus up to 50 for answering fast.
//   - Playing counts for the monthly bingo square and earns 1 Game Day Drawing entry per game.
// Hosts: Administrators, the Culture Committee role and Marketing.
const express = require('express');
const crypto = require('crypto');
const { q, one, many, tx } = require('../db');
const C = require('../content');
const G = require('../games');
const { Bad, str, int } = require('../util');

const name = 'live';
const HOSTS = ['admin', 'ccm', 'mkt'];
const canHost = user => (user.roles || []).some(x => HOSTS.includes(x));
async function perms(user) { return canHost(user) ? ['live.host'] : []; }
const OPEN = ['lobby', 'question', 'reveal'];
const FAST = 20; // seconds for the speed bonus

async function migrate(pool) {
  await pool.query(`CREATE TABLE IF NOT EXISTS live_games (
    id serial PRIMARY KEY,
    code text NOT NULL,
    title text NOT NULL,
    host_id int REFERENCES employees(id) ON DELETE SET NULL,
    status text NOT NULL DEFAULT 'lobby' CHECK (status IN ('lobby','question','reveal','done')),
    round int NOT NULL DEFAULT -1,
    rounds jsonb NOT NULL,
    round_started_at timestamptz,
    created_at timestamptz NOT NULL DEFAULT now(),
    ended_at timestamptz)`);
  await pool.query(`CREATE UNIQUE INDEX IF NOT EXISTS live_games_open_code ON live_games(code) WHERE status <> 'done'`);
  await pool.query(`CREATE TABLE IF NOT EXISTS live_players (
    game_id int NOT NULL REFERENCES live_games(id) ON DELETE CASCADE,
    employee_id int NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
    score int NOT NULL DEFAULT 0,
    play_id int,
    joined_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (game_id, employee_id))`);
  await pool.query(`CREATE TABLE IF NOT EXISTS live_answers (
    game_id int NOT NULL REFERENCES live_games(id) ON DELETE CASCADE,
    round int NOT NULL,
    employee_id int NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
    pick text,
    num numeric,
    ok boolean,
    points int NOT NULL DEFAULT 0,
    at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (game_id, round, employee_id))`);
}

const r = express.Router();
const signedIn = (req, res, next) => {
  if (!req.user) return res.status(401).json({ error: 'Please sign in.' });
  if (req.user.must_change) return res.status(403).json({ error: 'Please set a new password first.', mustChange: true });
  next();
};
const host = (req, res, next) => signedIn(req, res, () => (canHost(req.user) ? next() : res.status(403).json({ error: "You don't have access to that." })));
const shuffle = a => { const x = a.slice(); for (let i = x.length - 1; i > 0; i--) { const j = crypto.randomInt(i + 1); [x[i], x[j]] = [x[j], x[i]]; } return x; };
const nameOf = 'e.first_name || \' \' || left(e.last_name, 1) || \'.\'';

async function game(id) { const g = await one('SELECT * FROM live_games WHERE id=$1', [id]); if (!g) throw new Bad('That game is not running.', 404); return g; }
async function hostGame(req) {
  const g = await game(int(req.params.id, 'Game'));
  if (g.host_id !== req.user.id && !(req.user.roles || []).includes('admin')) throw new Bad('Only the host can run this game.', 403);
  return g;
}
const board = (id, n = 10) => many(`SELECT p.employee_id AS id, ${nameOf} AS name, p.score FROM live_players p JOIN employees e ON e.id=p.employee_id
  WHERE p.game_id=$1 ORDER BY p.score DESC, p.joined_at LIMIT $2`, [id, n]);

// ---------- host ----------
// What the setup screen needs: how many approved questions there are, by topic.
r.get('/live/setup', host, async (req, res) => {
  const rows = await many(`SELECT c.topic, count(*)::int AS n FROM content_items c WHERE c.kind='question' AND ${C.USABLE} GROUP BY c.topic`);
  const topics = rows.map(x => ({ key: x.topic, label: (C.TOPICS[x.topic] || { label: x.topic }).label, n: x.n }));
  const mine = await many(`SELECT id, code, title, status, created_at FROM live_games WHERE host_id=$1 AND (status <> 'done' OR created_at > now() - interval '7 days') ORDER BY id DESC LIMIT 10`, [req.user.id]);
  res.json({ topics, total: rows.reduce((s, x) => s + x.n, 0), mine });
});

r.post('/live', host, async (req, res) => {
  const b = req.body || {};
  const title = str(b.title, 'Name', { max: 80 });
  const n = int(b.questions ?? 0, 'Number of trivia questions', { min: 0, max: 30 });
  const topics = Array.isArray(b.topics) ? b.topics.filter(t => C.TOPICS[t]) : [];
  const guesses = (Array.isArray(b.guesses) ? b.guesses : []).slice(0, 10).map((x, i) => {
    const qt = str(x && x.q, `Closest guess ${i + 1}`, { max: 200 });
    const answer = Number(x && x.answer);
    if (!Number.isFinite(answer)) throw new Bad(`Closest guess ${i + 1} needs a number for the answer.`);
    return { type: 'guess', q: qt, answer, unit: str(x && x.unit, 'Unit', { max: 30, required: false }) || '' };
  });
  let trivia = [];
  if (n) {
    const pool = await many(`SELECT c.id, c.data FROM content_items c WHERE c.kind='question' AND ${C.USABLE} ${topics.length ? 'AND c.topic = ANY($1)' : ''}`, topics.length ? [topics] : []);
    if (pool.length < n) throw new Bad(pool.length ? `Only ${pool.length} approved question${pool.length === 1 ? '' : 's'} ${topics.length ? 'in those topics' : 'in the Content library'}. Pick ${pool.length} or fewer.` : 'There are no approved trivia questions in the Content library yet. Add closest guess rounds, or approve questions first.');
    trivia = shuffle(pool).slice(0, n).map(c => ({ type: 'choice', id: c.id, q: c.data.question, right: c.data.answer, opts: shuffle([c.data.answer, ...c.data.wrong]), why: c.data.explanation || '' }));
  }
  // Closest guess rounds are spread through the trivia.
  const rounds = trivia.slice();
  guesses.forEach((gq, i) => rounds.splice(Math.min(rounds.length, Math.round((i + 1) * (trivia.length / (guesses.length + 1)) + i)), 0, gq));
  if (!rounds.length) throw new Bad('Add at least one round: trivia questions or a closest guess.');
  const out = await tx(async c => {
    for (let k = 0; k < 20; k++) {
      const code = String(1000 + crypto.randomInt(9000));
      const ins = await c.query(`INSERT INTO live_games (code, title, host_id, rounds) VALUES ($1,$2,$3,$4) ON CONFLICT DO NOTHING RETURNING id, code`, [code, title, req.user.id, JSON.stringify(rounds)]);
      if (ins.rowCount) return ins.rows[0];
    }
    throw new Bad('Could not make a join code. Try again.');
  });
  res.json(out);
});

// The TV screen: the current round with the answer (shown at reveal), who's in, and the leaderboard.
r.get('/live/:id/host', host, async (req, res) => {
  const g = await hostGame(req);
  const cur = g.rounds[g.round] || null;
  const [players, answered, top, dist] = await Promise.all([
    one('SELECT count(*)::int AS n FROM live_players WHERE game_id=$1', [g.id]),
    one('SELECT count(*)::int AS n FROM live_answers WHERE game_id=$1 AND round=$2', [g.id, g.round]),
    board(g.id, g.status === 'done' ? 10 : 5),
    cur && cur.type === 'choice' ? many('SELECT pick, count(*)::int AS n FROM live_answers WHERE game_id=$1 AND round=$2 GROUP BY pick', [g.id, g.round]) : []
  ]);
  const names = g.status === 'lobby' ? (await many(`SELECT ${nameOf} AS name FROM live_players p JOIN employees e ON e.id=p.employee_id WHERE p.game_id=$1 ORDER BY p.joined_at`, [g.id])).map(x => x.name) : [];
  const closest = cur && cur.type === 'guess' && g.status !== 'question'
    ? await many(`SELECT ${nameOf} AS name, a.num, a.points FROM live_answers a JOIN employees e ON e.id=a.employee_id WHERE a.game_id=$1 AND a.round=$2 ORDER BY abs(a.num - $3), a.at LIMIT 3`, [g.id, g.round, cur.answer]) : [];
  res.json({ id: g.id, code: g.code, title: g.title, status: g.status, round: g.round, rounds: g.rounds.length, players: players.n, names, answered: answered.n,
    current: cur ? { type: cur.type, q: cur.q, opts: cur.opts, unit: cur.unit, ...(g.status !== 'question' ? { right: cur.right, answer: cur.answer, why: cur.why } : {}),
      counts: Object.fromEntries(dist.map(x => [x.pick, x.n])), closest: closest.map(x => ({ name: x.name, num: Number(x.num), points: x.points })) } : null,
    started: g.round_started_at, top });
});

// Lobby -> question 1 -> reveal -> question 2 ... -> done.
r.post('/live/:id/next', host, async (req, res) => {
  const g = await hostGame(req);
  if (g.status === 'done') throw new Bad('This game is over.');
  if (g.status === 'question') { await reveal(g); return res.json({ status: 'reveal' }); }
  if (g.round + 1 >= g.rounds.length) { await finish(g); return res.json({ status: 'done' }); }
  await q(`UPDATE live_games SET status='question', round=round+1, round_started_at=now() WHERE id=$1`, [g.id]);
  res.json({ status: 'question' });
});
r.post('/live/:id/end', host, async (req, res) => { const g = await hostGame(req); if (g.status !== 'done') await finish(g); res.json({ status: 'done' }); });

async function reveal(g) {
  const cur = g.rounds[g.round];
  await tx(async c => {
    if (cur.type === 'guess') {
      // Closest three score 100 / 60 / 30 (ties by who answered first).
      const rows = (await c.query(`SELECT employee_id FROM live_answers WHERE game_id=$1 AND round=$2 ORDER BY abs(num - $3), at`, [g.id, g.round, cur.answer])).rows;
      const pts = [100, 60, 30];
      for (let i = 0; i < Math.min(3, rows.length); i++) {
        await c.query('UPDATE live_answers SET points=$4, ok=$5 WHERE game_id=$1 AND round=$2 AND employee_id=$3', [g.id, g.round, rows[i].employee_id, pts[i], i === 0]);
      }
    }
    await c.query(`UPDATE live_players p SET score = COALESCE((SELECT sum(points) FROM live_answers a WHERE a.game_id=p.game_id AND a.employee_id=p.employee_id), 0) WHERE p.game_id=$1`, [g.id]);
    await c.query(`UPDATE live_games SET status='reveal' WHERE id=$1 AND status='question'`, [g.id]);
  });
}
async function finish(g) {
  if (g.status === 'question') await reveal(g);
  const week = G.isoWeek();
  await tx(async c => {
    const done = await c.query(`UPDATE live_games SET status='done', ended_at=now() WHERE id=$1 AND status <> 'done' RETURNING id`, [g.id]);
    if (!done.rowCount) return;
    const players = (await c.query('SELECT employee_id, score FROM live_players WHERE game_id=$1', [g.id])).rows;
    for (const p of players) {
      // One play on the record (counts for the bingo square) and 1 Game Day Drawing entry for taking part.
      await c.query(`INSERT INTO game_plays (employee_id, game, week, score) VALUES ($1,'live',$2,$3)`, [p.employee_id, week, p.score]);
      await c.query(`INSERT INTO game_entries (employee_id, source, ref, entries) VALUES ($1,'live',$2,1) ON CONFLICT DO NOTHING`, [p.employee_id, String(g.id)]);
    }
  });
}

// ---------- players ----------
// Games open right now (so Play can say "a live game is on").
r.get('/live/open', signedIn, async (req, res) => {
  const rows = await many(`SELECT g.id, g.title, g.status, EXISTS (SELECT 1 FROM live_players p WHERE p.game_id=g.id AND p.employee_id=$1) AS joined
    FROM live_games g WHERE g.status <> 'done' AND g.created_at > now() - interval '12 hours' ORDER BY g.id DESC`, [req.user.id]);
  res.json({ games: rows });
});

r.post('/live/join', signedIn, async (req, res) => {
  const code = String(req.body?.code || '').replace(/\D/g, '');
  if (code.length !== 4) throw new Bad('Enter the 4-digit code on the screen.');
  const g = await one(`SELECT id FROM live_games WHERE code=$1 AND status <> 'done'`, [code]);
  if (!g) throw new Bad('No game with that code is running. Check the code on the screen.');
  await q(`INSERT INTO live_players (game_id, employee_id) VALUES ($1,$2) ON CONFLICT DO NOTHING`, [g.id, req.user.id]);
  res.json({ id: g.id });
});

r.get('/live/:id', signedIn, async (req, res) => {
  const g = await game(int(req.params.id, 'Game'));
  const p = await one('SELECT score FROM live_players WHERE game_id=$1 AND employee_id=$2', [g.id, req.user.id]);
  if (!p) throw new Bad('Join with the code on the screen first.', 403);
  const cur = g.rounds[g.round] || null;
  const mine = cur ? await one('SELECT pick, num, ok, points FROM live_answers WHERE game_id=$1 AND round=$2 AND employee_id=$3', [g.id, g.round, req.user.id]) : null;
  const top = g.status === 'reveal' || g.status === 'done' ? await board(g.id, 5) : [];
  const rank = g.status === 'done' ? (await one('SELECT count(*)::int + 1 AS n FROM live_players WHERE game_id=$1 AND score > $2', [g.id, p.score])).n : null;
  const players = (await one('SELECT count(*)::int AS n FROM live_players WHERE game_id=$1', [g.id])).n;
  res.json({ id: g.id, title: g.title, status: g.status, round: g.round, rounds: g.rounds.length, score: p.score, rank, players, top,
    current: cur ? { type: cur.type, q: cur.q, opts: cur.opts, unit: cur.unit, ...(g.status !== 'question' ? { right: cur.right, answer: cur.answer, why: cur.why } : {}) } : null,
    mine: mine ? { pick: mine.pick, num: mine.num == null ? null : Number(mine.num), ok: mine.ok, points: mine.points } : null });
});

r.post('/live/:id/answer', signedIn, async (req, res) => {
  const g = await game(int(req.params.id, 'Game'));
  if (g.status !== 'question') throw new Bad('Wait for the next question.');
  if (!(await one('SELECT 1 FROM live_players WHERE game_id=$1 AND employee_id=$2', [g.id, req.user.id]))) throw new Bad('Join with the code on the screen first.', 403);
  const cur = g.rounds[g.round];
  if (cur.type === 'choice') {
    const pick = String(req.body?.pick ?? '');
    if (!cur.opts.includes(pick)) throw new Bad('Pick one of the answers.');
    const ok = pick === cur.right;
    const secs = (Date.now() - new Date(g.round_started_at).getTime()) / 1000;
    const points = ok ? 100 + Math.max(0, Math.round(50 * (1 - secs / FAST))) : 0;
    await q(`INSERT INTO live_answers (game_id, round, employee_id, pick, ok, points) VALUES ($1,$2,$3,$4,$5,$6) ON CONFLICT DO NOTHING`, [g.id, g.round, req.user.id, pick, ok, points]);
  } else {
    const num = Number(String(req.body?.num ?? '').replace(/[,$\s]/g, ''));
    if (!Number.isFinite(num)) throw new Bad('Type a number.');
    await q(`INSERT INTO live_answers (game_id, round, employee_id, num) VALUES ($1,$2,$3,$4) ON CONFLICT DO NOTHING`, [g.id, g.round, req.user.id, num]);
  }
  res.json({ ok: true });
});

module.exports = { name, migrate, router: r, perms, canHost };
