'use strict';
// Teams and tournament brackets on an opportunity (Eddie, Dec 13 2026): kickball night, pickleball, and the like.
// Optional and off by default. Turned on in the opportunity form ("Teams and brackets").
//   - Employees sign up with a skill level (e.g. pickleball's Social / Competitive divisions; set per event) and either start a team,
//     join a team someone started, or ask to be placed.
//   - Each employee's party (the employee plus the family and friends they named) always stays on one team.
//   - "Build teams" places everyone who asked to be placed: fills teams evenly, keeps people from the same branch and
//     department together where it can, and spreads kids (guest age groups under 18) across teams.
//   - Organizers drag a party to another team (that pins it so a rebuild won't move it), rename or add teams.
//   - "Make bracket" builds a single-elimination bracket per level (byes for the top seeds); tap the winner to advance.
//   - Employees see their team and the bracket once an organizer shares them.
// Who manages: whoever can create opportunities or view rosters (Marketing, Market admins, Culture Committee, Admins).
const express = require('express');
const A = require('../auth');
const { one, many, tx, audit } = require('../db');
const { Bad, str, int } = require('../util');

const name = 'teams';
const GROUP_BY = ['both', 'branch', 'department', 'none'];

async function migrate(pool) {
  await pool.query(`CREATE TABLE IF NOT EXISTS opp_team_cfg (
    opp_id int PRIMARY KEY REFERENCES opportunities(id) ON DELETE CASCADE,
    team_size int NOT NULL DEFAULT 10 CHECK (team_size BETWEEN 1 AND 50),
    levels text[] NOT NULL DEFAULT '{}',
    own_teams boolean NOT NULL DEFAULT true,
    group_by text NOT NULL DEFAULT 'both',
    guests_play boolean NOT NULL DEFAULT true,
    published boolean NOT NULL DEFAULT false,
    updated_by int REFERENCES employees(id),
    updated_at timestamptz NOT NULL DEFAULT now())`);
  await pool.query(`CREATE TABLE IF NOT EXISTS opp_teams (
    id serial PRIMARY KEY,
    opp_id int NOT NULL REFERENCES opportunities(id) ON DELETE CASCADE,
    level text NOT NULL DEFAULT '',
    name text NOT NULL,
    own boolean NOT NULL DEFAULT false,
    created_by int REFERENCES employees(id),
    created_at timestamptz NOT NULL DEFAULT now())`);
  await pool.query('CREATE UNIQUE INDEX IF NOT EXISTS opp_teams_name_idx ON opp_teams (opp_id, lower(name))');
  await pool.query(`CREATE TABLE IF NOT EXISTS opp_team_entries (
    opp_id int NOT NULL REFERENCES opportunities(id) ON DELETE CASCADE,
    employee_id int NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
    level text NOT NULL DEFAULT '',
    team_id int REFERENCES opp_teams(id) ON DELETE SET NULL,
    pinned boolean NOT NULL DEFAULT false,
    created_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (opp_id, employee_id))`);
  await pool.query(`CREATE TABLE IF NOT EXISTS opp_brackets (
    opp_id int NOT NULL REFERENCES opportunities(id) ON DELETE CASCADE,
    level text NOT NULL DEFAULT '',
    rounds jsonb NOT NULL,
    updated_by int REFERENCES employees(id),
    updated_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (opp_id, level))`);
}

const canManage = user => A.can(user, 'opps.create') || A.can(user, 'rosters.view') || A.can(user, 'kiosk.run');
async function perms(user) { return canManage(user) ? ['teams.manage'] : []; }
const cfgOf = (oppId, c) => (c ? c.query('SELECT * FROM opp_team_cfg WHERE opp_id=$1', [oppId]).then(r => r.rows[0]) : one('SELECT * FROM opp_team_cfg WHERE opp_id=$1', [oppId]));
const isKid = g => g && g.age_to != null && Number(g.age_to) < 18;

// ---------- opportunity form ----------
function readCfg(t) {
  const levels = (Array.isArray(t.levels) ? t.levels : String(t.levels || '').split(','))
    .map(x => String(x).trim().replace(/\s+/g, ' ')).filter(Boolean);
  if (levels.length > 6 || levels.some(x => x.length > 30)) throw new Bad('Skill levels: up to 6, each a short name.');
  if (new Set(levels.map(x => x.toLowerCase())).size !== levels.length) throw new Bad('Each skill level needs a different name.');
  return { team_size: int(t.team_size ?? 10, 'Players per team', { min: 1, max: 50 }), levels, own_teams: t.own_teams !== false,
    group_by: GROUP_BY.includes(t.group_by) ? t.group_by : 'both', guests_play: t.guests_play !== false };
}
async function afterOppSave(c, oppId, b, user) {
  const t = b.teams;
  if (t === undefined) return;
  if (!t || !t.enabled) {
    const had = await c.query('DELETE FROM opp_team_cfg WHERE opp_id=$1', [oppId]);
    if (had.rowCount) await audit(user.id, 'opp.teams.off', `opp:${oppId}`, null, c);
    return;
  }
  const v = readCfg(t);
  await c.query(`INSERT INTO opp_team_cfg (opp_id, team_size, levels, own_teams, group_by, guests_play, updated_by, updated_at) VALUES ($1,$2,$3,$4,$5,$6,$7,now())
      ON CONFLICT (opp_id) DO UPDATE SET team_size=EXCLUDED.team_size, levels=EXCLUDED.levels, own_teams=EXCLUDED.own_teams, group_by=EXCLUDED.group_by,
        guests_play=EXCLUDED.guests_play, updated_by=EXCLUDED.updated_by, updated_at=now()`,
  [oppId, v.team_size, v.levels, v.own_teams, v.group_by, v.guests_play, user.id]);
  await audit(user.id, 'opp.teams', `opp:${oppId}`, v, c);
}

// ---------- shared reads ----------
// Everyone signed up (any shift of this opportunity), with their party, branch, department and team pick.
async function units(oppId, c) {
  const run = (s, p) => (c ? c.query(s, p).then(r => r.rows) : many(s, p));
  return run(`WITH su AS (SELECT DISTINCT ON (su.employee_id) su.employee_id, su.guests FROM signups su JOIN shifts s ON s.id=su.shift_id
        WHERE s.opp_id=$1 ORDER BY su.employee_id, jsonb_array_length(COALESCE(su.guests,'[]')) DESC, su.id DESC)
    SELECT e.id AS employee_id, e.first_name, e.last_name, e.branch_id, e.department_id, b.name AS branch, d.name AS department,
      COALESCE(su.guests,'[]') AS guests, COALESCE(te.level,'') AS level, te.team_id, COALESCE(te.pinned,false) AS pinned, te.employee_id IS NOT NULL AS picked
    FROM su JOIN employees e ON e.id=su.employee_id LEFT JOIN branches b ON b.id=e.branch_id LEFT JOIN departments d ON d.id=e.department_id
    LEFT JOIN opp_team_entries te ON te.opp_id=$1 AND te.employee_id=e.id
    ORDER BY e.first_name, e.last_name`, [oppId]);
}
const partySize = (u, cfg) => 1 + (cfg.guests_play ? (u.guests || []).length : 0);

// ---------- employee side ----------
async function oppExtras(oppId, user) {
  const cfg = await cfgOf(oppId);
  if (!cfg) return { teams: null };
  const teams = await many(`SELECT t.id, t.name, t.level, t.own FROM opp_teams t WHERE t.opp_id=$1 ORDER BY t.level, t.id`, [oppId]);
  const all = await units(oppId);
  const size = id => all.filter(u => u.team_id === id).reduce((a, u) => a + partySize(u, cfg), 0);
  const me = all.find(u => u.employee_id === user.id);
  const out = {
    levels: cfg.levels, team_size: cfg.team_size, own_teams: cfg.own_teams, guests_play: cfg.guests_play, published: cfg.published,
    // Teams people started that you can join (before teams are shared).
    open: cfg.published ? [] : teams.filter(t => t.own).map(t => ({ id: t.id, name: t.name, level: t.level, players: size(t.id), full: size(t.id) >= cfg.team_size })),
    mine: me ? { level: me.level, team_id: me.team_id, picked: me.picked, team: (teams.find(t => t.id === me.team_id) || {}).name || null } : null
  };
  if (cfg.published) {
    // Your teammates: employees by first name and last initial; other families' guests only as a count.
    const label = u => `${u.first_name} ${(u.last_name || '').slice(0, 1)}.` + (u.employee_id === user.id ? '' : (cfg.guests_play && u.guests.length ? ` +${u.guests.length}` : ''));
    out.teams = teams.map(t => ({ id: t.id, name: t.name, level: t.level, players: size(t.id) }));
    if (me && me.team_id) out.mine.mates = all.filter(u => u.team_id === me.team_id).map(label).concat(cfg.guests_play ? me.guests.map(g => g.name) : []);
    out.brackets = await many('SELECT level, rounds FROM opp_brackets WHERE opp_id=$1 ORDER BY level', [oppId]);
  }
  return { teams: out };
}

// Validates the level and team pick that come with a sign-up (or a change), and returns what to save.
async function readPick(oppId, cfg, b, userId, guestsCount, c) {
  const level = cfg.levels.length ? String(b.team_level || '') : '';
  if (cfg.levels.length && !cfg.levels.includes(level)) throw new Bad('Pick your skill level.');
  const mode = ['place', 'join', 'start'].includes(b.team_mode) ? b.team_mode : 'place';
  if (mode === 'place') return { level, mode };
  if (!cfg.own_teams) throw new Bad('Teams are made by the organizers for this one.');
  if (cfg.published) throw new Bad('Teams are already set. Ask an organizer to move you.');
  const party = 1 + (cfg.guests_play ? guestsCount : 0);
  if (mode === 'start') {
    const nm = str(b.team_name, 'Team name', { max: 40 });
    const dup = await (c ? c.query('SELECT 1 FROM opp_teams WHERE opp_id=$1 AND lower(name)=lower($2)', [oppId, nm]).then(r => r.rows[0]) : one('SELECT 1 FROM opp_teams WHERE opp_id=$1 AND lower(name)=lower($2)', [oppId, nm]));
    if (dup) throw new Bad(`There's already a team called ${nm}. Join it or pick another name.`);
    if (party > cfg.team_size) throw new Bad(`Teams have up to ${cfg.team_size} players, and your group has ${party}.`);
    return { level, mode, name: nm };
  }
  const teamId = int(b.team_id, 'Team', { min: 1 });
  const t = await (c ? c.query('SELECT id, level, own FROM opp_teams WHERE id=$1 AND opp_id=$2', [teamId, oppId]).then(r => r.rows[0]) : one('SELECT id, level, own FROM opp_teams WHERE id=$1 AND opp_id=$2', [teamId, oppId]));
  if (!t || !t.own) throw new Bad('That team was not found.');
  if (t.level !== level) throw new Bad(`That team plays in ${t.level || 'another level'}.`);
  const others = (await units(oppId, c)).filter(u => u.team_id === teamId && u.employee_id !== userId).reduce((a, u) => a + partySize(u, cfg), 0);
  if (others + party > cfg.team_size) throw new Bad('That team is full.');
  return { level, mode, team_id: teamId };
}
async function savePick(c, oppId, userId, p) {
  let teamId = null;
  if (p.mode === 'start') teamId = (await c.query('INSERT INTO opp_teams (opp_id, level, name, own, created_by) VALUES ($1,$2,$3,true,$4) RETURNING id', [oppId, p.level, p.name, userId])).rows[0].id;
  if (p.mode === 'join') teamId = p.team_id;
  await c.query(`INSERT INTO opp_team_entries (opp_id, employee_id, level, team_id, pinned) VALUES ($1,$2,$3,$4,$5)
      ON CONFLICT (opp_id, employee_id) DO UPDATE SET level=EXCLUDED.level, team_id=EXCLUDED.team_id, pinned=EXCLUDED.pinned`, [oppId, userId, p.level, teamId, !!teamId]);
  // A team someone started and everyone left goes away.
  await c.query(`DELETE FROM opp_teams t WHERE t.opp_id=$1 AND t.own AND NOT EXISTS (SELECT 1 FROM opp_team_entries e WHERE e.team_id=t.id)`, [oppId]);
  return teamId;
}

const pending = new WeakMap();
async function checkSignup({ oppId, body, guests, user }) {
  const cfg = await cfgOf(oppId);
  if (!cfg) return;
  const already = await one('SELECT 1 FROM opp_team_entries WHERE opp_id=$1 AND employee_id=$2', [oppId, user.id]);
  if (already && body.team_level === undefined) return; // adding another shift: keep the pick
  pending.set(body, await readPick(oppId, cfg, body, user.id, guests.length));
}
async function afterSignup({ oppId, body, user, added, waited }) {
  const p = pending.get(body);
  if (!p || (!added.length && !waited.length)) return;
  await tx(c => savePick(c, oppId, user.id, p));
}

// ---------- auto-build ----------
// Places every party that isn't on a team someone started and wasn't pinned by an organizer.
// Teams: enough to hold everyone at the chosen size. Each party goes to the team where it fits best:
// room first, then branch/department neighbors, then an even spread of kids.
function plan(cfg, list, teams) {
  const T = teams.map(t => ({ ...t, members: [] }));
  const fixed = [], free = [];
  for (const u of list) (u.team_id && T.some(t => t.id === u.team_id) ? fixed : free).push(u);
  fixed.forEach(u => T.find(t => t.id === u.team_id).members.push(u));
  const total = list.reduce((a, u) => a + partySize(u, cfg), 0);
  const kids = list.reduce((a, u) => a + (cfg.guests_play ? u.guests.filter(isKid).length : 0), 0);
  const need = Math.max(Math.ceil(total / cfg.team_size), T.length, list.length ? 1 : 0);
  const fresh = need - T.length;
  for (let i = 0; i < fresh; i++) T.push({ id: null, name: null, members: [] });
  // Even sizes: no team goes past its share (e.g. 12 players in teams of 5 = 3 teams of 4) unless a family won't fit otherwise.
  const target = Math.min(cfg.team_size, Math.ceil(total / Math.max(T.length, 1)));
  const size = t => t.members.reduce((a, u) => a + partySize(u, cfg), 0);
  const kidsIn = t => t.members.reduce((a, u) => a + (cfg.guests_play ? u.guests.filter(isKid).length : 0), 0);
  // Biggest parties first, so families land before single players fill the gaps.
  free.sort((a, b) => partySize(b, cfg) - partySize(a, cfg) || a.employee_id - b.employee_id);
  for (const u of free) {
    const ps = partySize(u, cfg), uk = cfg.guests_play ? u.guests.filter(isKid).length : 0;
    let best = null, bestScore = Infinity;
    for (const t of T) {
      const s = size(t) + ps;
      let score = (s > cfg.team_size ? 1000 * (s - cfg.team_size) : 0) + (s > target ? 100 * (s - target) : 0) + (s / target) * 2;
      const near = t.members.filter(m => (['both', 'branch'].includes(cfg.group_by) && m.branch_id && m.branch_id === u.branch_id)
        || (['both', 'department'].includes(cfg.group_by) && m.department_id && m.department_id === u.department_id)).length;
      score -= Math.min(near, 3) * 3;
      // Kids: no team gets more than its even share (e.g. 8 kids over 3 teams = at most 3 each) unless a family brings more.
      if (kids) { const ka = kidsIn(t) + uk, share = kids / T.length; score += Math.max(0, ka - Math.ceil(share)) * 5 + (ka / Math.max(share, 1)); }
      if (score < bestScore) { bestScore = score; best = t; }
    }
    best.members.push(u);
  }
  return T;
}

async function build(c, oppId, cfg, level, userId) {
  // Organizer-made teams with nobody pinned on them are rebuilt from scratch.
  await c.query(`UPDATE opp_team_entries e SET team_id=NULL FROM opp_teams t
      WHERE e.team_id=t.id AND e.opp_id=$1 AND e.level=$2 AND NOT t.own AND NOT e.pinned`, [oppId, level]);
  await c.query(`DELETE FROM opp_teams t WHERE t.opp_id=$1 AND t.level=$2 AND NOT t.own AND NOT EXISTS (SELECT 1 FROM opp_team_entries e WHERE e.team_id=t.id)`, [oppId, level]);
  const list = (await units(oppId, c)).filter(u => u.level === level);
  const teams = (await c.query('SELECT id, name, own FROM opp_teams WHERE opp_id=$1 AND level=$2 ORDER BY id', [oppId, level])).rows;
  const T = plan(cfg, list, teams);
  const names = new Set((await c.query('SELECT lower(name) AS n FROM opp_teams WHERE opp_id=$1', [oppId])).rows.map(r => r.n));
  let k = 1;
  for (const t of T) {
    if (!t.id) {
      while (names.has(`team ${k}`.toLowerCase()) || names.has(`${level} team ${k}`.toLowerCase())) k++;
      const nm = level && cfg.levels.length > 1 ? `${level} Team ${k}` : `Team ${k}`;
      names.add(nm.toLowerCase());
      t.id = (await c.query('INSERT INTO opp_teams (opp_id, level, name, own, created_by) VALUES ($1,$2,$3,false,$4) RETURNING id', [oppId, level, nm, userId])).rows[0].id;
    }
    for (const u of t.members) {
      await c.query(`INSERT INTO opp_team_entries (opp_id, employee_id, level, team_id) VALUES ($1,$2,$3,$4)
          ON CONFLICT (opp_id, employee_id) DO UPDATE SET team_id=EXCLUDED.team_id`, [oppId, u.employee_id, level, t.id]);
    }
  }
  return T.length;
}

// ---------- brackets ----------
function seedOrder(P) { let o = [1]; while (o.length < P) { const n = o.length * 2; o = o.flatMap(s => [s, n + 1 - s]); } return o; }
function newBracket(teamIds) {
  let P = 1; while (P < teamIds.length) P *= 2;
  const order = seedOrder(P).map(s => teamIds[s - 1] ?? null);
  const rounds = [];
  for (let n = P / 2, r = 0; n >= 1; n /= 2, r++) rounds.push(Array.from({ length: n }, (_, i) => (r === 0 ? { a: order[2 * i], b: order[2 * i + 1], w: null } : { a: null, b: null, w: null })));
  rounds[0].forEach((m, i) => { if (m.a == null || m.b == null) pick(rounds, 0, i, m.a ?? m.b, true); });
  return rounds;
}
function setSlot(rounds, r, i, side, team) {
  const m = rounds[r][i];
  if (m[side] === team) return;
  m[side] = team;
  // A team in this game changed, so its result no longer stands.
  if (m.w != null) { m.w = null; if (r + 1 < rounds.length) setSlot(rounds, r + 1, i >> 1, i & 1 ? 'b' : 'a', null); }
}
function pick(rounds, r, i, winner, bye) {
  const m = rounds[r] && rounds[r][i];
  if (!m) throw new Bad('That game was not found.');
  if (winner != null && winner !== m.a && winner !== m.b) throw new Bad('Pick one of the two teams in that game.');
  if (!bye && winner != null && (m.a == null || m.b == null)) throw new Bad('Both teams need to be set first.');
  m.w = winner;
  if (r + 1 < rounds.length) setSlot(rounds, r + 1, i >> 1, i & 1 ? 'b' : 'a', winner);
  return rounds;
}

// ---------- organizer routes ----------
const r = express.Router();
r.put('/opps/:id/team-entry', async (req, res) => {
  const oppId = int(req.params.id, 'id', { min: 1 });
  const cfg = await cfgOf(oppId);
  if (!cfg) throw new Bad('This one has no teams.', 404);
  const u = (await units(oppId)).find(x => x.employee_id === req.user.id);
  if (!u) throw new Bad('Sign up first, then pick your team.');
  if (cfg.published) throw new Bad('Teams are already set. Ask an organizer to move you.');
  const p = await readPick(oppId, cfg, req.body || {}, req.user.id, u.guests.length);
  await tx(c => savePick(c, oppId, req.user.id, p));
  await audit(req.user.id, 'teams.pick', `opp:${oppId}`, { level: p.level, mode: p.mode });
  res.json({ ok: true });
});

const gate = async (req, res, next) => {
  if (!req.user) return res.status(401).json({ error: 'Please sign in.' });
  if (!canManage(req.user)) return res.status(403).json({ error: "You don't have access to that." });
  const oppId = int(req.params.opp, 'id', { min: 1 });
  const o = await one('SELECT id, title, market_id FROM opportunities WHERE id=$1', [oppId]);
  if (!o) return res.status(404).json({ error: 'That opportunity was not found.' });
  const m = A.marketScope(req.user);
  if (m && Number(o.market_id) !== Number(m)) return res.status(403).json({ error: 'That belongs to another market.' });
  const cfg = await cfgOf(oppId);
  if (!cfg) return res.status(404).json({ error: 'Teams are off for this opportunity. Turn on "Teams and brackets" in the opportunity form.' });
  req.opp = o; req.cfg = cfg;
  next();
};
const levelOf = (cfg, v) => { const l = String(v ?? ''); if (cfg.levels.length ? !cfg.levels.includes(l) : l !== '') throw new Bad('That level is not valid.'); return l; };

async function board(o, cfg) {
  const list = await units(o.id);
  const teams = await many('SELECT id, name, level, own FROM opp_teams WHERE opp_id=$1 ORDER BY level, id', [o.id]);
  const brackets = await many('SELECT level, rounds FROM opp_brackets WHERE opp_id=$1', [o.id]);
  const levels = cfg.levels.length ? cfg.levels : [''];
  return {
    opp: { id: o.id, title: o.title },
    cfg: { team_size: cfg.team_size, levels: cfg.levels, own_teams: cfg.own_teams, group_by: cfg.group_by, guests_play: cfg.guests_play, published: cfg.published },
    units: list.map(u => ({ employee_id: u.employee_id, name: `${u.first_name} ${u.last_name}`, branch: u.branch, department: u.department,
      level: levels.includes(u.level) ? u.level : (cfg.levels.length ? null : ''), team_id: u.team_id, pinned: u.pinned, picked: u.picked,
      players: partySize(u, cfg), guests: (u.guests || []).map(g => ({ name: g.name, age: g.age || null, kid: isKid(g) })) })),
    teams, brackets: Object.fromEntries(brackets.map(b => [b.level, b.rounds]))
  };
}
r.get('/admin/teams/:opp', gate, async (req, res) => res.json(await board(req.opp, req.cfg)));
r.post('/admin/teams/:opp/build', gate, async (req, res) => {
  const level = levelOf(req.cfg, req.body?.level);
  const n = await tx(c => build(c, req.opp.id, req.cfg, level, req.user.id));
  await audit(req.user.id, 'teams.build', `opp:${req.opp.id}`, { level, teams: n });
  res.json({ ok: true, teams: n });
});
// Move one party (the employee and their guests) to a team, or back to "Not on a team". Pins it.
r.put('/admin/teams/:opp/entries/:emp', gate, async (req, res) => {
  const emp = int(req.params.emp, 'Employee', { min: 1 });
  const u = (await units(req.opp.id)).find(x => x.employee_id === emp);
  if (!u) throw new Bad('That person is not signed up.', 404);
  let level = u.level, teamId = null;
  if (req.body?.level !== undefined) level = levelOf(req.cfg, req.body.level);
  if (req.body?.team_id) {
    const t = await one('SELECT id, level FROM opp_teams WHERE id=$1 AND opp_id=$2', [int(req.body.team_id, 'Team', { min: 1 }), req.opp.id]);
    if (!t) throw new Bad('That team was not found.');
    teamId = t.id; level = t.level;
  }
  await tx(async c => {
    await c.query(`INSERT INTO opp_team_entries (opp_id, employee_id, level, team_id, pinned) VALUES ($1,$2,$3,$4,$5)
        ON CONFLICT (opp_id, employee_id) DO UPDATE SET level=EXCLUDED.level, team_id=EXCLUDED.team_id, pinned=EXCLUDED.pinned`, [req.opp.id, emp, level, teamId, !!teamId]);
  });
  await audit(req.user.id, 'teams.move', `opp:${req.opp.id}`, { employee: emp, team: teamId, level });
  res.json({ ok: true });
});
r.post('/admin/teams/:opp/teams', gate, async (req, res) => {
  const level = levelOf(req.cfg, req.body?.level);
  const nm = str(req.body?.name, 'Team name', { max: 40 });
  if (await one('SELECT 1 FROM opp_teams WHERE opp_id=$1 AND lower(name)=lower($2)', [req.opp.id, nm])) throw new Bad(`There's already a team called ${nm}.`);
  const row = await one('INSERT INTO opp_teams (opp_id, level, name, own, created_by) VALUES ($1,$2,$3,false,$4) RETURNING id', [req.opp.id, level, nm, req.user.id]);
  res.json({ ok: true, id: row.id });
});
r.put('/admin/teams/:opp/teams/:team', gate, async (req, res) => {
  const id = int(req.params.team, 'Team', { min: 1 });
  const nm = str(req.body?.name, 'Team name', { max: 40 });
  if (await one('SELECT 1 FROM opp_teams WHERE opp_id=$1 AND lower(name)=lower($2) AND id<>$3', [req.opp.id, nm, id])) throw new Bad(`There's already a team called ${nm}.`);
  const row = await one('UPDATE opp_teams SET name=$3 WHERE id=$1 AND opp_id=$2 RETURNING id', [id, req.opp.id, nm]);
  if (!row) throw new Bad('That team was not found.', 404);
  await audit(req.user.id, 'teams.rename', `opp:${req.opp.id}`, { team: id, name: nm });
  res.json({ ok: true });
});
r.delete('/admin/teams/:opp/teams/:team', gate, async (req, res) => {
  const id = int(req.params.team, 'Team', { min: 1 });
  const row = await one('DELETE FROM opp_teams WHERE id=$1 AND opp_id=$2 RETURNING name', [id, req.opp.id]);
  if (!row) throw new Bad('That team was not found.', 404);
  await audit(req.user.id, 'teams.delete', `opp:${req.opp.id}`, { team: id, name: row.name });
  res.json({ ok: true });
});
r.put('/admin/teams/:opp/publish', gate, async (req, res) => {
  const on = !!req.body?.published;
  await one('UPDATE opp_team_cfg SET published=$2 WHERE opp_id=$1 RETURNING opp_id', [req.opp.id, on]);
  await audit(req.user.id, on ? 'teams.publish' : 'teams.unpublish', `opp:${req.opp.id}`);
  res.json({ ok: true });
});
r.post('/admin/teams/:opp/bracket', gate, async (req, res) => {
  const level = levelOf(req.cfg, req.body?.level);
  const ids = (await many(`SELECT t.id FROM opp_teams t WHERE t.opp_id=$1 AND t.level=$2 AND EXISTS (SELECT 1 FROM opp_team_entries e WHERE e.team_id=t.id) ORDER BY t.id`, [req.opp.id, level])).map(x => x.id);
  if (ids.length < 2) throw new Bad('A bracket needs at least 2 teams with players.');
  // Seed order: as listed on the board, or shuffled.
  if (req.body?.shuffle) for (let i = ids.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [ids[i], ids[j]] = [ids[j], ids[i]]; }
  const rounds = newBracket(ids);
  await one(`INSERT INTO opp_brackets (opp_id, level, rounds, updated_by, updated_at) VALUES ($1,$2,$3,$4,now())
      ON CONFLICT (opp_id, level) DO UPDATE SET rounds=EXCLUDED.rounds, updated_by=EXCLUDED.updated_by, updated_at=now() RETURNING opp_id`, [req.opp.id, level, JSON.stringify(rounds), req.user.id]);
  await audit(req.user.id, 'teams.bracket', `opp:${req.opp.id}`, { level, teams: ids.length });
  res.json({ ok: true, rounds });
});
r.put('/admin/teams/:opp/bracket/pick', gate, async (req, res) => {
  const level = levelOf(req.cfg, req.body?.level);
  const rounds = await tx(async c => {
    const b = (await c.query('SELECT rounds FROM opp_brackets WHERE opp_id=$1 AND level=$2 FOR UPDATE', [req.opp.id, level])).rows[0];
    if (!b) throw new Bad('Make the bracket first.', 404);
    const w = req.body?.winner == null ? null : int(req.body.winner, 'Winner', { min: 1 });
    const out = pick(b.rounds, int(req.body?.round, 'Round', { min: 0, max: 10 }), int(req.body?.game, 'Game', { min: 0, max: 512 }), w);
    await c.query('UPDATE opp_brackets SET rounds=$3, updated_by=$4, updated_at=now() WHERE opp_id=$1 AND level=$2', [req.opp.id, level, JSON.stringify(out), req.user.id]);
    return out;
  });
  res.json({ ok: true, rounds });
});
r.delete('/admin/teams/:opp/bracket', gate, async (req, res) => {
  const level = levelOf(req.cfg, req.query.level);
  await one('DELETE FROM opp_brackets WHERE opp_id=$1 AND level=$2 RETURNING opp_id', [req.opp.id, level]);
  res.json({ ok: true });
});
// Admin form: current settings.
r.get('/admin/opps/:id/teams', A.requirePerm('opps.create'), async (req, res) => {
  const c = await cfgOf(int(req.params.id, 'id', { min: 1 }));
  res.json({ teams: c ? { enabled: true, team_size: c.team_size, levels: c.levels, own_teams: c.own_teams, group_by: c.group_by, guests_play: c.guests_play } : null });
});

module.exports = { name, migrate, perms, router: r, afterOppSave, oppExtras, checkSignup, afterSignup, plan, newBracket, pick, seedOrder };
