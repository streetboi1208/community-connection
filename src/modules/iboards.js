'use strict';
// Interactive Boards (Eddie, Dec 15 2026): one place for every drag-and-drop and TV board in the app.
// The hub page itself is in public/mods/iboards.js and is built from a list of cards, grouped into sections:
//   Orders          shirt order boards, 50-Hour Club shirt giveaway boards
//   Ideas           the shared Idea Board (below), the committee Year Planner, the committee Ideas Box
//   Teams and Games team and bracket boards per opportunity, host a live game
//   On the TV       raffle drawing screen, 50-Hour Club wall of fame, Dashboard TV mode
// Each card keeps its own permission; the hub only gathers links and a one-line status, so old links keep working.
//
// The Idea Board: sticky notes that anyone on it can drag across four columns (New, Talking About It, Doing It,
// Parked). Who: Administrators and the Culture Committee (members, officers, the liaison, the Treasurer).
// Notes can be anonymous (no author stored at all, same rule as the committee Ideas Box). The author, Administrators
// and committee officers can edit the words or delete a note; anyone on the board can move any note.
const express = require('express');
const { one, many, tx, audit } = require('../db');
const { Bad, str, int, today } = require('../util');
const A = require('../auth');
const D = require('./ccdays');

const name = 'iboards';
const COLS = ['new', 'talk', 'doing', 'parked'];
const COLORS = ['yellow', 'pink', 'blue', 'green'];

async function migrate(pool) {
  await pool.query(`CREATE TABLE IF NOT EXISTS idea_notes (
    id serial PRIMARY KEY,
    text text NOT NULL,
    detail text,
    col text NOT NULL DEFAULT 'new' CHECK (col IN ('new','talk','doing','parked')),
    color text NOT NULL DEFAULT 'yellow',
    pos double precision NOT NULL DEFAULT 0,
    author_id int REFERENCES employees(id) ON DELETE SET NULL,
    anonymous boolean NOT NULL DEFAULT false,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_by int REFERENCES employees(id) ON DELETE SET NULL,
    updated_at timestamptz NOT NULL DEFAULT now())`);
}

const admin = user => (user.roles || []).includes('admin');
async function access(user) {
  const w = await D.who(user);
  return { board: !!(w.member || admin(user)), run: !!(w.run || admin(user)), id: user.id };
}
async function perms(user) {
  const a = await access(user);
  return [...(a.board ? ['ideas.board'] : []), ...(a.run ? ['ideas.run'] : [])];
}

const r = express.Router();
const gate = async (req, res, next) => {
  if (!req.user) return res.status(401).json({ error: 'Please sign in.' });
  if (req.user.must_change) return res.status(403).json({ error: 'Please set a new password first.', mustChange: true });
  req.ib = await access(req.user);
  if (!req.ib.board) return res.status(403).json({ error: 'The Idea Board is for Administrators and the Culture Committee.' });
  next();
};

// ---------- hub status lines ----------
// One small call so each card can say what is going on ("2 open orders", "Kickball Palooza, Jan 9"). Only the
// parts this person can open are filled in; the browser hides the cards they can't.
const safe = p => p.catch(() => null);
r.get('/iboards/summary', async (req, res) => {
  if (!req.user) return res.status(401).json({ error: 'Please sign in.' });
  const u = req.user;
  const a = await access(u);
  const shirts = (admin(u) || (u.roles || []).includes('ccm'));
  const teams = A.can(u, 'opps.create') || A.can(u, 'rosters.view') || A.can(u, 'kiosk.run');
  const raffle = admin(u) || (u.roles || []).includes('ccm');
  const m = A.marketScope(u);
  const year = Number(today().slice(0, 4));
  const [so, gv, tm, rf, ideas, plan, club] = await Promise.all([
    shirts ? safe(one(`SELECT count(*)::int AS open FROM shirt_orders WHERE closed_at IS NULL`)) : null,
    shirts ? safe(one(`SELECT count(*)::int AS open FROM giveaways WHERE closed_at IS NULL`)) : null,
    teams ? safe(many(`SELECT o.id, o.title, to_char(min(s.date),'YYYY-MM-DD') AS date, c.published
        FROM opp_team_cfg c JOIN opportunities o ON o.id=c.opp_id LEFT JOIN shifts s ON s.opp_id=o.id
        WHERE o.status <> 'cancelled' ${m ? 'AND o.market_id=$1' : ''}
        GROUP BY o.id, o.title, c.published
        HAVING max(s.date) IS NULL OR max(s.date) >= current_date - 14
        ORDER BY min(s.date) NULLS LAST, o.id LIMIT 12`, m ? [m] : [])) : null,
    raffle ? safe(one(`SELECT title, prize FROM raffles WHERE status='live' LIMIT 1`)) : null,
    a.board ? safe(many(`SELECT col, count(*)::int AS n FROM idea_notes GROUP BY col`)) : null,
    a.board ? safe(one(`SELECT count(*)::int AS n, max(year) AS year FROM cc_plan_items WHERE year >= $1`, [year])) : null,
    safe(one(`SELECT count(*)::int AS n FROM club_members WHERE year=$1`, [year]))
  ]);
  res.json({
    shirtOrders: so ? so.open : null,
    giveaways: gv ? gv.open : null,
    teams: tm,
    raffle: rf || null,
    ideas: ideas ? Object.fromEntries(ideas.map(x => [x.col, x.n])) : null,
    plan: plan || null,
    club: club ? club.n : null,
    year
  });
});

// ---------- Idea Board ----------
const shape = (n, me) => ({
  id: n.id, text: n.text, detail: n.detail || '', col: n.col, color: n.color, pos: Number(n.pos),
  by: n.anonymous ? null : n.by, anonymous: n.anonymous, mine: !n.anonymous && n.author_id === me.id,
  can_edit: me.run || (!n.anonymous && n.author_id === me.id), d: n.d
});
const NOTE_SQL = `SELECT n.*, to_char(n.created_at AT TIME ZONE 'America/Chicago','YYYY-MM-DD') AS d,
  CASE WHEN n.anonymous THEN NULL ELSE e.first_name || ' ' || e.last_name END AS by
  FROM idea_notes n LEFT JOIN employees e ON e.id=n.author_id`;

r.get('/ideas', gate, async (req, res) => {
  const notes = await many(NOTE_SQL + ' ORDER BY n.col, n.pos, n.id');
  res.json({ notes: notes.map(n => shape(n, req.ib)), run: req.ib.run, cols: COLS, colors: COLORS });
});

r.post('/ideas', gate, async (req, res) => {
  const b = req.body || {};
  const text = str(b.text, 'Idea', { max: 200 });
  const detail = b.detail ? str(b.detail, 'More about it', { max: 1000, required: false }) : null;
  const color = COLORS.includes(b.color) ? b.color : 'yellow';
  const anon = b.anonymous === true;
  const row = await tx(async c => {
    const top = (await c.query(`SELECT coalesce(min(pos), 1) - 1 AS p FROM idea_notes WHERE col='new'`)).rows[0].p;
    return (await c.query(`INSERT INTO idea_notes (text, detail, color, pos, author_id, anonymous, updated_by)
      VALUES ($1,$2,$3,$4,$5,$6,$5) RETURNING id`, [text, detail, color, top, anon ? null : req.user.id, anon])).rows[0];
  });
  await audit(anon ? null : req.user.id, 'idea.add', `idea_note:${row.id}`, { anonymous: anon });
  const n = await one(NOTE_SQL + ' WHERE n.id=$1', [row.id]);
  res.json({ note: shape(n, req.ib) });
});

// Move (anyone on the board) and/or edit the words (author, Administrators, committee officers).
r.put('/ideas/:id', gate, async (req, res) => {
  const id = int(req.params.id, 'Idea', { min: 1 });
  const cur = await one('SELECT * FROM idea_notes WHERE id=$1', [id]);
  if (!cur) throw new Bad('That idea was not found. Someone may have deleted it.', 404);
  const b = req.body || {};
  const editing = b.text !== undefined || b.detail !== undefined || b.color !== undefined;
  const mayEdit = req.ib.run || (!cur.anonymous && cur.author_id === req.user.id);
  if (editing && !mayEdit) throw new Bad('Only the person who added this idea, or a committee officer, can change its words.', 403);
  const col = b.col !== undefined ? (COLS.includes(b.col) ? b.col : (() => { throw new Bad('That column is not on the board.'); })()) : cur.col;
  let pos = cur.pos;
  if (b.col !== undefined || b.before !== undefined) {
    // Drop above the note `before` (an id in the same column), or at the bottom when before is empty.
    const before = b.before ? int(b.before, 'Spot', { min: 1 }) : null;
    const list = (await many('SELECT id, pos FROM idea_notes WHERE col=$1 AND id<>$2 ORDER BY pos, id', [col, id]));
    const k = before ? list.findIndex(x => x.id === before) : -1;
    if (k < 0) pos = list.length ? Number(list[list.length - 1].pos) + 1 : 0;
    else pos = k === 0 ? Number(list[0].pos) - 1 : (Number(list[k - 1].pos) + Number(list[k].pos)) / 2;
  }
  const text = b.text !== undefined ? str(b.text, 'Idea', { max: 200 }) : cur.text;
  const detail = b.detail !== undefined ? (b.detail ? str(b.detail, 'More about it', { max: 1000, required: false }) : null) : cur.detail;
  const color = b.color !== undefined && COLORS.includes(b.color) ? b.color : cur.color;
  await one(`UPDATE idea_notes SET col=$2, pos=$3, text=$4, detail=$5, color=$6, updated_by=$7, updated_at=now() WHERE id=$1 RETURNING id`,
    [id, col, pos, text, detail, color, req.user.id]);
  if (col !== cur.col) await audit(req.user.id, 'idea.move', `idea_note:${id}`, { from: cur.col, to: col });
  else if (editing) await audit(req.user.id, 'idea.edit', `idea_note:${id}`, {});
  const n = await one(NOTE_SQL + ' WHERE n.id=$1', [id]);
  res.json({ note: shape(n, req.ib) });
});

r.delete('/ideas/:id', gate, async (req, res) => {
  const id = int(req.params.id, 'Idea', { min: 1 });
  const cur = await one('SELECT * FROM idea_notes WHERE id=$1', [id]);
  if (!cur) return res.json({ ok: true });
  if (!(req.ib.run || (!cur.anonymous && cur.author_id === req.user.id))) throw new Bad('Only the person who added this idea, or a committee officer, can delete it.', 403);
  await one('DELETE FROM idea_notes WHERE id=$1 RETURNING id', [id]);
  await audit(req.user.id, 'idea.delete', `idea_note:${id}`, { text: cur.text.slice(0, 80) });
  res.json({ ok: true });
});

module.exports = { name, migrate, perms, router: r, COLS };
