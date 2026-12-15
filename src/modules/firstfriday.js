'use strict';
// First Friday (Eddie, Dec 15 2026): the monthly game CNB plays on the first Friday of each month, moved into the app
// from an outside game site. One "room" per month: about 10 rounds on the last 30 days at CNB, mixed with seasonal,
// holiday, sports and random trivia. Everyone plays on their own time while the room is open, once each.
//   - Every round is scored on accuracy AND speed: a right answer is worth 100, plus up to 50 for answering fast.
//     Closest-number rounds score by how close you got. The server keeps the clock (when the round was shown to you),
//     so refreshing the page doesn't buy extra time.
//   - Shuffled per person (Eddie: "so they don't get the same questions in a row"): each player gets the rounds in
//     their own order with the answers in their own order. A room can also add random trivia rounds per person from
//     the approved Content library, picking ones that person hasn't seen in First Friday yet.
//   - Round types: multiple choice, true/false (or fact/fiction), picture (comes in blurry or zoomed in and sharpens),
//     typed answer, emoji puzzle, finish the phrase, closest number, picture or emoji match (memory), safe tiles,
//     two truths and a lie, read their mind, and a discreet poll (no points; totals only, never who picked what).
//   - Same rules as the rest of the games: product, rate and fee wording waits for Compliance; rounds about a coworker
//     (two truths, read their mind, birthdays) need that person's OK; nothing goes live until an admin publishes it.
//   - The question bank (src/ff-bank.js) holds CNB's past First Friday rounds and suggested trivia by month. They're
//     suggestions to copy into a room, never played directly.
//   - Finishing earns 1 Game Day Drawing entry (set per room) and counts as a game played.
//   - Game clock (Eddie, Dec 15 2026): every room has a start and end date AND time. Before it starts players see a
//     countdown; at the end it closes for everyone and the winners are announced. Monthly rooms default to the First
//     Friday, 8:00 AM to 5:00 PM Central.
//   - Winners: draw N at random (default 3, like CNB does today) from everyone who finished and got at least the
//     minimum % right, or take the top N scores. Fastest finisher and most accurate player are always shown too.
//   - Anti-cheat (one person played first and shared the answers with their team): answers and scores stay hidden until
//     the game ends, each person can get a different set of questions (a bigger pool, N per person, plus random library
//     trivia), and the results flag likely sharing (identical wrong answers to a teammate who finished first, very fast
//     right answers, a perfect score right after a teammate finished). Flagged players are left out of the drawing until
//     someone who runs it reviews them; they can also be disqualified. Flags are signals, not proof.
//   - On-demand team games: a quick version anyone who hosts (admins, Culture Committee, Marketing, officers, committee
//     members) can launch for team building: pick approved rounds or random library trivia, share a join code or QR,
//     press Start, a countdown runs, and the top 3 are announced when time is up.
// Runs it: Administrators, the Culture Committee role and Marketing. Compliance reviews flagged rounds.
const express = require('express');
const crypto = require('crypto');
const QR = require('qrcode');
const { q, one, many, tx, audit } = require('../db');
const C = require('../content');
const G = require('../games');
const BANK = require('../ff-bank');
const { Bad, str, int, isoDate, today } = require('../util');

const name = 'firstfriday';
const RUNS = ['admin', 'ccm', 'mkt'];
const canRun = u => (u.roles || []).some(x => RUNS.includes(x));
const canReview = u => (u.roles || []).some(x => x === 'admin' || x === 'comp');
// Hosting an on-demand team game: whoever runs First Friday, plus officers and Culture Committee members.
async function canHost(u) {
  if (canRun(u)) return true;
  const e = await one('SELECT officer, culture_committee FROM employees WHERE id=$1', [u.id]);
  return !!(e && (e.officer || e.culture_committee));
}
async function perms(user) {
  return [...(canRun(user) ? ['ff.run'] : []), ...(canReview(user) ? ['ff.review'] : []), ...((await canHost(user)) ? ['ff.host'] : [])];
}
// Run a room: monthly rooms by runners; an on-demand game by its host or a runner.
const canManage = (u, rm) => canRun(u) || (rm.kind === 'ondemand' && rm.host_id === u.id);

// Round types. secs = default time limit. scored: false = no points (poll).
const TYPES = {
  choice: { label: 'Multiple choice', secs: 20 },
  tf: { label: 'True or false', secs: 15 },
  picture: { label: 'Picture trivia', secs: 20 },
  typed: { label: 'Type the answer', secs: 30 },
  emoji: { label: 'Emoji puzzle', secs: 30 },
  finish: { label: 'Finish the phrase', secs: 25 },
  closest: { label: 'Closest number', secs: 25 },
  match: { label: 'Match the pairs', secs: 60 },
  tiles: { label: 'Safe tiles', secs: 45 },
  lie: { label: 'Two truths and a lie', secs: 25 },
  mind: { label: 'Read their mind', secs: 20 },
  poll: { label: 'Quick poll (no points)', secs: 30, scored: false }
};
const TYPED = ['typed', 'emoji', 'finish'];
const PICKS = ['choice', 'tf', 'picture', 'lie', 'mind'];
const GRACE = 5;          // extra seconds for slow phones before a round counts as timed out
const TILE_N = 16, TILE_BAD = 4;
const RANDOM_TOPICS = ['fun', 'local', 'volunteering', 'nonprofit', 'cnb', 'history', 'market', 'product', 'money'];

async function migrate(pool) {
  await pool.query(`CREATE TABLE IF NOT EXISTS ff_rooms (
    id serial PRIMARY KEY,
    title text NOT NULL,
    opens_on date NOT NULL,
    closes_on date NOT NULL,
    status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','published')),
    shuffle boolean NOT NULL DEFAULT true,
    random_count int NOT NULL DEFAULT 0 CHECK (random_count BETWEEN 0 AND 10),
    random_topics text[] NOT NULL DEFAULT '{}',
    entries int NOT NULL DEFAULT 1 CHECK (entries BETWEEN 0 AND 5),
    created_by int REFERENCES employees(id) ON DELETE SET NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    published_at timestamptz,
    published_by int REFERENCES employees(id) ON DELETE SET NULL)`);
  await pool.query(`CREATE TABLE IF NOT EXISTS ff_images (
    id serial PRIMARY KEY,
    room_id int REFERENCES ff_rooms(id) ON DELETE CASCADE,
    jpg bytea NOT NULL,
    added_by int REFERENCES employees(id) ON DELETE SET NULL,
    added_at timestamptz NOT NULL DEFAULT now())`);
  await pool.query(`CREATE TABLE IF NOT EXISTS ff_rounds (
    id serial PRIMARY KEY,
    room_id int NOT NULL REFERENCES ff_rooms(id) ON DELETE CASCADE,
    pos int NOT NULL DEFAULT 0,
    type text NOT NULL,
    secs int NOT NULL,
    data jsonb NOT NULL,
    needs_compliance boolean NOT NULL DEFAULT false,
    reviewed_by int REFERENCES employees(id) ON DELETE SET NULL,
    reviewed_at timestamptz,
    updated_at timestamptz NOT NULL DEFAULT now())`);
  await pool.query(`CREATE INDEX IF NOT EXISTS ff_rounds_room ON ff_rounds(room_id, pos)`);
  await pool.query(`CREATE TABLE IF NOT EXISTS ff_plays (
    id serial PRIMARY KEY,
    room_id int NOT NULL REFERENCES ff_rooms(id) ON DELETE CASCADE,
    employee_id int NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
    items jsonb NOT NULL,
    idx int NOT NULL DEFAULT 0,
    served_at timestamptz,
    state jsonb NOT NULL DEFAULT '{}',
    score int NOT NULL DEFAULT 0,
    started_at timestamptz NOT NULL DEFAULT now(),
    finished_at timestamptz,
    UNIQUE (room_id, employee_id))`);
  // Game clock, winners and anti-cheat (Dec 15 2026, round 2).
  await pool.query(`ALTER TABLE ff_rooms
    ADD COLUMN IF NOT EXISTS kind text NOT NULL DEFAULT 'monthly',
    ADD COLUMN IF NOT EXISTS starts_at timestamptz,
    ADD COLUMN IF NOT EXISTS ends_at timestamptz,
    ADD COLUMN IF NOT EXISTS reveal text NOT NULL DEFAULT 'end',
    ADD COLUMN IF NOT EXISTS per_person int NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS winner_mode text NOT NULL DEFAULT 'draw',
    ADD COLUMN IF NOT EXISTS winner_count int NOT NULL DEFAULT 3,
    ADD COLUMN IF NOT EXISTS min_pct int NOT NULL DEFAULT 70,
    ADD COLUMN IF NOT EXISTS auto_announce boolean NOT NULL DEFAULT false,
    ADD COLUMN IF NOT EXISTS minutes int,
    ADD COLUMN IF NOT EXISTS code text,
    ADD COLUMN IF NOT EXISTS host_id int REFERENCES employees(id) ON DELETE SET NULL,
    ADD COLUMN IF NOT EXISTS winners jsonb,
    ADD COLUMN IF NOT EXISTS announced_at timestamptz,
    ADD COLUMN IF NOT EXISTS announced_by int REFERENCES employees(id) ON DELETE SET NULL`);
  await pool.query(`UPDATE ff_rooms SET starts_at = (opens_on + time '08:00') AT TIME ZONE 'America/Chicago' WHERE starts_at IS NULL AND kind='monthly'`);
  await pool.query(`UPDATE ff_rooms SET ends_at = (closes_on + time '17:00') AT TIME ZONE 'America/Chicago' WHERE ends_at IS NULL AND kind='monthly'`);
  await pool.query(`ALTER TABLE ff_rooms DROP CONSTRAINT IF EXISTS ff_rooms_random_count_check`);
  await pool.query(`ALTER TABLE ff_rooms ADD CONSTRAINT ff_rooms_random_count_check CHECK (random_count BETWEEN 0 AND 20)`);
  await pool.query(`CREATE UNIQUE INDEX IF NOT EXISTS ff_rooms_code ON ff_rooms(code) WHERE code IS NOT NULL`);
  // Review of a flagged player by whoever runs the game: null (not reviewed), 'ok' (cleared), 'dq' (disqualified).
  await pool.query(`ALTER TABLE ff_plays
    ADD COLUMN IF NOT EXISTS review text,
    ADD COLUMN IF NOT EXISTS review_note text,
    ADD COLUMN IF NOT EXISTS review_by int REFERENCES employees(id) ON DELETE SET NULL`);
  // Who joined an on-demand game with its code.
  await pool.query(`CREATE TABLE IF NOT EXISTS ff_members (
    room_id int NOT NULL REFERENCES ff_rooms(id) ON DELETE CASCADE,
    employee_id int NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
    joined_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (room_id, employee_id))`);
  await pool.query(`CREATE TABLE IF NOT EXISTS ff_answers (
    play_id int NOT NULL REFERENCES ff_plays(id) ON DELETE CASCADE,
    idx int NOT NULL,
    ref text NOT NULL,
    type text NOT NULL,
    answer text,
    ok boolean,
    points int NOT NULL DEFAULT 0,
    secs numeric,
    at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (play_id, idx))`);
  // Poll votes are kept apart from people on purpose: totals only, never who picked what.
  await pool.query(`CREATE TABLE IF NOT EXISTS ff_poll_votes (
    id serial PRIMARY KEY,
    round_id int NOT NULL REFERENCES ff_rounds(id) ON DELETE CASCADE,
    pick text NOT NULL)`);
}

// ---------- helpers ----------
const shuffle = a => { const x = a.slice(); for (let i = x.length - 1; i > 0; i--) { const j = crypto.randomInt(i + 1); [x[i], x[j]] = [x[j], x[i]]; } return x; };
const clean = s => String(s == null ? '' : s).replace(/\s+/g, ' ').trim();
const list = v => (Array.isArray(v) ? v : String(v || '').split(/\r?\n|\|/)).map(clean).filter(Boolean);
const nameOf = "e.first_name || ' ' || left(e.last_name, 1) || '.'";
// Where a room is on its clock: draft, lobby (on-demand, waiting for the host), soon, open, over.
function phase(r, now = Date.now()) {
  if (r.status !== 'published') return 'draft';
  if (!r.starts_at) return 'lobby';
  if (now < new Date(r.starts_at).getTime()) return 'soon';
  if (r.ends_at && now >= new Date(r.ends_at).getTime()) return 'over';
  return 'open';
}
const isOpen = r => phase(r) === 'open';
const TZ = 'America/Chicago';
// "2027-01-01T08:00" Central <-> a real moment in time.
function ctParts(t) {
  const o = {}; for (const x of new Intl.DateTimeFormat('en-US', { timeZone: TZ, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }).formatToParts(new Date(t))) o[x.type] = x.value;
  return o;
}
function toCT(t) { if (!t) return null; const o = ctParts(t); return `${o.year}-${o.month}-${o.day}T${o.hour}:${o.minute}`; }
function fromCT(s, label) {
  const m = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})$/.exec(String(s || '').trim());
  if (!m) throw new Bad(`${label}: choose a date and time.`);
  const want = Date.UTC(+m[1], m[2] - 1, +m[3], +m[4], +m[5]);
  let t = want;
  for (let k = 0; k < 2; k++) { const o = ctParts(t); t += want - Date.UTC(+o.year, o.month - 1, +o.day, +o.hour, +o.minute); }
  return new Date(t);
}
const fmtCT = t => new Date(t).toLocaleString('en-US', { timeZone: TZ, weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
const speed = (secs, limit) => Math.max(0, Math.round(50 * (1 - secs / limit)));

// Typed answers: forgiving about case, punctuation, "the/a/an" and a small typo ("Augustus Ceesar" still counts).
const norm = s => String(s || '').toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/&/g, ' and ')
  .replace(/[^a-z0-9 ]+/g, ' ').replace(/\b(the|a|an)\b/g, ' ').replace(/\s+/g, ' ').trim();
function lev(a, b) {
  if (a === b) return 0;
  const m = a.length, n = b.length; if (!m || !n) return m + n;
  let prev = Array.from({ length: n + 1 }, (_, j) => j);
  for (let i = 1; i <= m; i++) {
    const cur = [i];
    for (let j = 1; j <= n; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    prev = cur;
  }
  return prev[n];
}
function typedOk(guess, answers) {
  const g = norm(guess); if (!g) return false;
  return answers.some(a => {
    const t = norm(a); if (!t) return false;
    if (g === t || g.replace(/ /g, '') === t.replace(/ /g, '')) return true;
    const allow = t.length <= 4 ? 0 : t.length <= 8 ? 1 : 2;
    return lev(g, t) <= allow;
  });
}

// ---------- reading a round from the builder ----------
function picks(b, n = 3, label = 'wrong answers') {
  const wrong = list(b.wrong).slice(0, 5);
  if (wrong.length < 1 || wrong.length > n) throw new Bad(`Add 1 to ${n} ${label}.`);
  return wrong;
}
const imgId = v => { const n = Number(v); return Number.isInteger(n) && n > 0 ? n : null; };

function readRound(b) {
  const type = String(b.type || '');
  const T = TYPES[type]; if (!T) throw new Bad('Choose a round type.');
  const secs = b.secs == null || b.secs === '' ? T.secs : int(b.secs, 'Time limit', { min: 5, max: 120 });
  const about = ['cnb', 'product', 'fun'].includes(b.about) ? b.about : 'fun';
  const why = str(clean(b.why), 'Explanation', { max: 300, required: false }) || '';
  const d = { about, why };
  let text = '';
  if (type === 'choice' || type === 'picture') {
    d.q = str(clean(b.q), 'Question', { max: 300 });
    d.right = str(clean(b.right), 'Correct answer', { max: 120 });
    d.wrong = picks(b);
    if (new Set([d.right, ...d.wrong].map(x => x.toLowerCase())).size !== d.wrong.length + 1) throw new Bad('The answers must all be different.');
    if (type === 'picture') { d.img = imgId(b.img); d.reveal = ['blur', 'zoom', 'none'].includes(b.reveal) ? b.reveal : 'blur'; }
    text = [d.q, d.right, ...d.wrong].join(' ');
  } else if (type === 'tf') {
    d.q = str(clean(b.q), 'Statement', { max: 300 });
    if (!['true', 'false', true, false].includes(b.right)) throw new Bad('Choose whether the statement is true or false.');
    d.right = b.right === true || b.right === 'true';
    d.labels = b.labels === 'ff' ? 'ff' : 'tf';
    text = d.q;
  } else if (TYPED.includes(type)) {
    if (type === 'emoji') {
      d.emojis = str(clean(b.emojis), 'Emojis', { max: 60 });
      d.hint = str(clean(b.hint), 'Hint', { max: 60, required: false }) || '';
    } else d.q = str(clean(b.q), type === 'finish' ? 'Start of the phrase' : 'Question', { max: 300 });
    d.answers = list(b.answers).slice(0, 6);
    if (!d.answers.length) throw new Bad('Add the answer (and any other spellings to accept, one per line).');
    d.answers.forEach(a => { if (a.length > 80) throw new Bad('Keep each answer under 80 characters.'); });
    text = [d.q || '', d.emojis || '', d.hint || '', ...d.answers].join(' ');
  } else if (type === 'closest') {
    d.q = str(clean(b.q), 'Question', { max: 300 });
    const ans = Number(String(b.answer ?? '').replace(/[,$\s]/g, ''));
    if (!Number.isFinite(ans)) throw new Bad('The answer must be a number.');
    d.answer = ans;
    d.unit = str(clean(b.unit), 'Unit', { max: 30, required: false }) || '';
    const tol = b.tolerance == null || b.tolerance === '' ? null : Number(String(b.tolerance).replace(/[,$\s]/g, ''));
    if (tol != null && !(tol > 0)) throw new Bad('"Points down to zero at" must be a number above 0.');
    d.tolerance = tol;
    text = [d.q, String(d.answer), d.unit].join(' ');
  } else if (type === 'match') {
    d.mode = b.mode === 'photo' ? 'photo' : 'emoji';
    d.title = str(clean(b.title), 'Instructions', { max: 120, required: false }) || '';
    if (d.mode === 'emoji') {
      d.pairs = [...new Set(list(b.pairs).flatMap(x => x.split(/\s+/)).filter(Boolean))].slice(0, 8);
      if (d.pairs.length < 4) throw new Bad('Add 4 to 8 different emojis (each one becomes a pair).');
    } else {
      d.imgs = [...new Set((Array.isArray(b.imgs) ? b.imgs : []).map(imgId).filter(Boolean))].slice(0, 8);
    }
    text = d.title;
  } else if (type === 'tiles') {
    d.title = str(clean(b.title), 'Instructions', { max: 120, required: false }) || '';
    text = d.title;
  } else if (type === 'lie' || type === 'mind') {
    d.who = str(clean(b.who), 'Who this round is about', { max: 80 });
    d.consent = b.consent === true || b.consent === 'true';
    if (type === 'lie') {
      d.truths = list(b.truths).slice(0, 2);
      if (d.truths.length !== 2) throw new Bad('Add two true statements.');
      d.lie = str(clean(b.lie), 'The lie', { max: 160 });
      [...d.truths].forEach(x => { if (x.length > 160) throw new Bad('Keep each statement under 160 characters.'); });
      text = [d.who, ...d.truths, d.lie].join(' ');
    } else {
      d.q = str(clean(b.q), 'Question', { max: 300 });
      d.right = str(clean(b.right), `${d.who}'s answer`, { max: 120 });
      d.wrong = picks(b, 3, 'other choices');
      text = [d.who, d.q, d.right, ...d.wrong].join(' ');
    }
  } else if (type === 'poll') {
    d.q = str(clean(b.q), 'Question', { max: 300 });
    d.opts = list(b.opts).slice(0, 6);
    if (d.opts.length < 2) throw new Bad('Add 2 to 6 choices.');
    if (new Set(d.opts.map(x => x.toLowerCase())).size !== d.opts.length) throw new Bad('The choices must all be different.');
    text = [d.q, ...d.opts].join(' ');
  }
  // Birthdays and other personal details about a coworker need that person's OK, like two truths and read their mind.
  d.person = type === 'lie' || type === 'mind' || /\bbirthday|\bbirth date|\bborn on\b|\banniversary\b/i.test(text);
  if (d.person && !['lie', 'mind'].includes(type)) d.consent = b.consent === true || b.consent === 'true';
  return { type, secs, data: d, needs: C.needsCompliance(about === 'product' ? 'product' : 'fun', text) };
}

// What still has to happen before a room can go live. Empty = ready.
function blockers(room, rounds) {
  const out = [];
  if (!rounds.length && !room.random_count) out.push('Add at least one round.');
  if (room.kind !== 'ondemand') {
    if (!room.starts_at || !room.ends_at) out.push('Set when the game starts and ends.');
    else if (new Date(room.ends_at) <= new Date(room.starts_at)) out.push('The game has to end after it starts.');
  }
  if (room.per_person && room.per_person > rounds.length) out.push(`Each person gets ${room.per_person} rounds, but the room only has ${rounds.length}. Add rounds or lower the number.`);
  for (const [i, r] of rounds.entries()) {
    const n = `Round ${i + 1}`;
    if (r.needs_compliance && !r.reviewed_at) out.push(`${n} is waiting on Compliance (it mentions a product, rate or fee).`);
    if (r.data.person && !r.data.consent) out.push(`${n} is about a coworker. Check the box once ${r.data.who ? r.data.who : 'they'} said yes.`);
    if (r.type === 'picture' && !r.data.img) out.push(`${n} needs a picture.`);
    if (r.type === 'match' && r.data.mode === 'photo' && (r.data.imgs || []).length < 4) out.push(`${n} needs 4 to 8 photos.`);
  }
  return out;
}

// The version of a round a player sees: no answers, answers shuffled.
function forPlayer(item, room) {
  const d = item.data;
  const base = { type: item.type, label: TYPES[item.type].label, secs: item.secs };
  if (item.type === 'choice' || item.type === 'picture' || item.type === 'mind') {
    const opts = [d.right, ...d.wrong];
    return { ...base, q: d.q, who: d.who, opts: room.shuffle === false ? opts : shuffle(opts), img: d.img ? `/api/ff/images/${d.img}` : null, reveal: d.reveal };
  }
  if (item.type === 'tf') return { ...base, q: d.q, opts: d.labels === 'ff' ? ['Fact', 'Fiction'] : ['True', 'False'] };
  if (item.type === 'lie') return { ...base, who: d.who, opts: shuffle([...d.truths, d.lie]) };
  if (TYPED.includes(item.type)) return { ...base, q: d.q, emojis: d.emojis, hint: d.hint };
  if (item.type === 'closest') return { ...base, q: d.q, unit: d.unit };
  if (item.type === 'poll') return { ...base, q: d.q, opts: d.opts };
  if (item.type === 'match') {
    const faces = d.mode === 'photo' ? d.imgs.map(i => `/api/ff/images/${i}`) : d.pairs;
    return { ...base, mode: d.mode, title: d.title, cards: shuffle([...faces, ...faces]) };
  }
  if (item.type === 'tiles') return { ...base, title: d.title, n: TILE_N, bad: TILE_BAD };
  return base;
}
const rightText = item => {
  const d = item.data;
  if (item.type === 'tf') return d.labels === 'ff' ? (d.right ? 'Fact' : 'Fiction') : (d.right ? 'True' : 'False');
  if (item.type === 'lie') return d.lie;
  if (TYPED.includes(item.type)) return d.answers[0];
  if (item.type === 'closest') return Number(d.answer).toLocaleString('en-US') + (d.unit ? ' ' + d.unit : '');
  return d.right;
};

// ---------- loading a play ----------
// items: [{ r: roundId } | { c: contentItemId }]. Content library questions become multiple-choice rounds.
async function loadItem(ref) {
  if (ref.r) {
    const r = await one('SELECT id, type, secs, data FROM ff_rounds WHERE id=$1', [ref.r]);
    return r ? { ...r, ref: 'r:' + r.id } : null;
  }
  const c = await one(`SELECT c.id, c.topic, c.data FROM content_items c WHERE c.id=$1`, [ref.c]);
  if (!c) return null;
  return { id: c.id, ref: 'c:' + c.id, type: 'choice', secs: TYPES.choice.secs, data: { q: c.data.question, right: c.data.answer, wrong: c.data.wrong, why: c.data.explanation || '', random: true } };
}

async function room(id) { const r = await one('SELECT * FROM ff_rooms WHERE id=$1', [id]); if (!r) throw new Bad('That First Friday room was not found.', 404); return r; }

// Build this person's run: the room's rounds (shuffled unless the room says not to) plus random library questions
// they haven't seen in First Friday yet, spread through.
async function makeItems(rm, me) {
  const rounds = await many('SELECT id FROM ff_rounds WHERE room_id=$1 ORDER BY pos, id', [rm.id]);
  let items = rounds.map(r => ({ r: r.id }));
  // A different set per person: N rounds drawn from the room's pool, so one player's answers don't fit the next.
  if (rm.per_person && rm.per_person < items.length) {
    const keep = new Set(shuffle(items).slice(0, rm.per_person).map(x => x.r));
    items = items.filter(x => keep.has(x.r));
  }
  if (rm.shuffle) items = shuffle(items);
  if (rm.random_count) {
    const topics = rm.random_topics.length ? rm.random_topics : ['fun', 'local'];
    const pool = await many(`SELECT c.id, EXISTS (SELECT 1 FROM content_seen s WHERE s.employee_id=$1 AND s.ref='ff:' || c.id) AS seen
      FROM content_items c WHERE c.kind='question' AND c.topic = ANY($2) AND ${C.USABLE}`, [me, topics]);
    const pick = [...shuffle(pool.filter(x => !x.seen)), ...shuffle(pool.filter(x => x.seen))].slice(0, rm.random_count);
    for (const p of pick) items.splice(crypto.randomInt(items.length + 1), 0, { c: p.id });
    if (pick.length) await q(`INSERT INTO content_seen (employee_id, ref) SELECT $1, unnest($2::text[]) ON CONFLICT (employee_id, ref) DO UPDATE SET seen_at=now()`, [me, pick.map(p => 'ff:' + p.id)]);
  }
  return items;
}

// Rounds a player let run out (closed the app, walked away) count as zero, so the clock can't be paused.
async function skipTimedOut(p) {
  for (let k = 0; k < 40 && p.idx < p.items.length && p.served_at; k++) {
    const it = await loadItem(p.items[p.idx]);
    if (!it) { p = await advance(p, null, { answer: null, ok: false, points: 0, secs: null }); continue; }
    const secs = (Date.now() - new Date(p.served_at).getTime()) / 1000;
    if (secs <= it.secs + GRACE) break;
    // Safe tiles: keep the tiles already found.
    const kept = it.type === 'tiles' ? tilePoints(p.state.tiles, false, null, it.secs) : 0;
    p = await advance(p, it, { answer: null, ok: false, points: kept, secs: null, timeout: true });
  }
  return p;
}

async function advance(p, it, res) {
  const ref = it ? it.ref : JSON.stringify(p.items[p.idx]);
  return tx(async c => {
    const ins = await c.query(`INSERT INTO ff_answers (play_id, idx, ref, type, answer, ok, points, secs) VALUES ($1,$2,$3,$4,$5,$6,$7,$8) ON CONFLICT DO NOTHING`,
      [p.id, p.idx, ref, it ? it.type : 'gone', res.answer, res.ok, res.points, res.secs]);
    if (!ins.rowCount) return (await c.query('SELECT * FROM ff_plays WHERE id=$1', [p.id])).rows[0];
    const nx = p.idx + 1;
    const done = nx >= p.items.length;
    const row = (await c.query(`UPDATE ff_plays SET idx=$2, served_at=NULL, state='{}', score=score+$3, finished_at=CASE WHEN $4 THEN now() ELSE NULL END WHERE id=$1 RETURNING *`,
      [p.id, nx, res.points, done])).rows[0];
    if (done) await finished(c, row);
    return row;
  });
}
async function finished(c, p) {
  const rm = (await c.query('SELECT entries FROM ff_rooms WHERE id=$1', [p.room_id])).rows[0];
  await c.query(`INSERT INTO game_plays (employee_id, game, week, score) VALUES ($1,'firstfriday',$2,$3)`, [p.employee_id, G.isoWeek(), Math.min(1000, p.score)]);
  if (rm && rm.entries) await c.query(`INSERT INTO game_entries (employee_id, source, ref, entries) VALUES ($1,'firstfriday',$2,$3) ON CONFLICT DO NOTHING`, [p.employee_id, String(p.room_id), rm.entries]);
}

function tilePoints(st, all, _x, limit, secs) {
  const safe = (st && st.found) || 0;
  return Math.round(100 * safe / (TILE_N - TILE_BAD)) + (all && secs != null ? speed(secs, limit) : 0);
}

// Score one answer. Returns { answer, ok, points, reveal }.
async function score(p, it, b) {
  const secs = (Date.now() - new Date(p.served_at).getTime()) / 1000;
  const late = secs > it.secs + GRACE;
  const d = it.data;
  const sp = speed(secs, it.secs);
  let answer = null, ok = false, points = 0;
  // Time ran out on the phone: zero for this round (safe tiles keep the tiles already found, match keeps pairs found).
  if (b.timeout && it.type !== 'match') {
    const pts = it.type === 'tiles' ? tilePoints(p.state.tiles, false, null, it.secs) : 0;
    return { answer: null, ok: TYPES[it.type].scored === false ? null : false, points: pts, secs: Math.round(secs * 10) / 10, late: true };
  }
  if (PICKS.includes(it.type)) {
    answer = String(b.pick ?? '');
    const opts = it.type === 'tf' ? (d.labels === 'ff' ? ['Fact', 'Fiction'] : ['True', 'False']) : it.type === 'lie' ? [...d.truths, d.lie] : [d.right, ...d.wrong];
    if (!opts.includes(answer)) throw new Bad('Pick one of the answers.');
    ok = answer === rightText(it);
    points = ok ? 100 + sp : 0;
  } else if (TYPED.includes(it.type)) {
    answer = clean(b.text).slice(0, 120);
    if (!answer) throw new Bad('Type your answer.');
    ok = typedOk(answer, d.answers);
    points = ok ? 100 + sp : 0;
  } else if (it.type === 'closest') {
    const n = Number(String(b.num ?? '').replace(/[,$\s]/g, ''));
    if (!Number.isFinite(n)) throw new Bad('Type a number.');
    answer = String(n);
    const tol = d.tolerance || Math.max(Math.abs(d.answer) * 0.5, 1);
    const close = Math.max(0, 1 - Math.abs(n - d.answer) / tol);
    ok = n === d.answer || close >= 0.95;
    points = Math.round(100 * close) + Math.round(sp * close);
  } else if (it.type === 'match') {
    const pairs = d.mode === 'photo' ? d.imgs.length : d.pairs.length;
    const found = int(b.found ?? 0, 'Pairs found', { min: 0, max: pairs });
    const moves = int(b.moves ?? 0, 'Moves', { min: found, max: 500 });
    answer = `${found}/${pairs} in ${moves}`;
    ok = found === pairs;
    // Accuracy: a perfect memory finds every pair in exactly one try each.
    points = ok ? Math.round(100 * pairs / Math.max(moves, pairs)) + sp : Math.round(60 * found / pairs);
  } else if (it.type === 'tiles') {
    const st = p.state.tiles || { found: 0 };
    ok = st.found === TILE_N - TILE_BAD;
    answer = `${st.found} safe${st.boom ? ', hit a cloud' : ''}`;
    points = tilePoints(st, ok, null, it.secs, secs);
  } else if (it.type === 'poll') {
    answer = null;
    const pick = String(b.pick ?? '');
    if (!d.opts.includes(pick)) throw new Bad('Pick one of the choices.');
    b._vote = pick;
  }
  if (late && TYPES[it.type].scored !== false && it.type !== 'tiles') { ok = false; points = 0; }
  return { answer, ok: TYPES[it.type].scored === false ? null : ok, points, secs: Math.round(secs * 10) / 10, late };
}

// ---------- routes ----------
const r = express.Router();
const signedIn = (req, res, next) => {
  if (!req.user) return res.status(401).json({ error: 'Please sign in.' });
  if (req.user.must_change) return res.status(403).json({ error: 'Please set a new password first.', mustChange: true });
  next();
};
const runner = (req, res, next) => signedIn(req, res, () => (canRun(req.user) ? next() : res.status(403).json({ error: "You don't have access to that." })));
const reviewer = (req, res, next) => signedIn(req, res, () => (canReview(req.user) ? next() : res.status(403).json({ error: "You don't have access to that." })));

// Pictures for picture rounds and photo match. Players only see pictures from published rooms.
r.get('/ff/images/:id', signedIn, async (req, res) => {
  const im = await one(`SELECT i.jpg, rm.status FROM ff_images i LEFT JOIN ff_rooms rm ON rm.id=i.room_id WHERE i.id=$1`, [int(req.params.id, 'Picture')]);
  if (!im || (im.status !== 'published' && !canRun(req.user) && !canReview(req.user))) return res.status(404).json({ error: 'Not found.' });
  res.set('Cache-Control', 'private, max-age=86400').type('image/jpeg').send(im.jpg);
});

// ----- players -----
// How a room looks to a player: its clock, its rules, and the winners once announced.
const iso = t => (t ? new Date(t).toISOString() : null);
function clock(rm) {
  return { kind: rm.kind, phase: phase(rm), starts_at: iso(rm.starts_at), ends_at: iso(rm.ends_at), now: new Date().toISOString(),
    starts_ct: rm.starts_at ? fmtCT(rm.starts_at) : null, ends_ct: rm.ends_at ? fmtCT(rm.ends_at) : null, minutes: rm.minutes,
    reveal: rm.reveal, rules: { mode: rm.winner_mode, count: rm.winner_count, min_pct: rm.min_pct } };
}
const slim = (x, me) => (x ? { name: x.name, market: x.market, score: x.score, pct: x.pct, secs: x.secs, me: x.id === me } : null);
function winnersOut(rm, me) {
  const w = rm.winners; if (!w || !rm.announced_at) return null;
  return { mode: w.mode, picked: (w.picked || []).map(x => slim(x, me)), fastest: slim(w.fastest, me), accurate: slim(w.accurate, me), top: slim(w.top, me),
    players: w.players, qualified: w.qualified, held: w.held || 0, min_pct: w.min_pct, at: iso(rm.announced_at) };
}
// Rooms whose time is up get their winners announced on their own when the room says so (the worker checks every
// 5 minutes; anyone opening the room after the end also triggers it).
async function settle(rm) {
  if (rm.auto_announce && !rm.announced_at && phase(rm) === 'over') { await announce(rm, null).catch(() => {}); return room(rm.id); }
  return rm;
}
async function member(rm, me) {
  if (rm.kind !== 'ondemand' || rm.host_id === me) return true;
  return !!(await one('SELECT 1 FROM ff_members WHERE room_id=$1 AND employee_id=$2', [rm.id, me]));
}

// Rooms on now or coming up (Home, Play), the last few closed ones, and on-demand games you joined or host.
r.get('/ff', signedIn, async (req, res) => {
  const rows = await many(`SELECT rm.*,
      (SELECT count(*)::int FROM ff_rounds x WHERE x.room_id=rm.id) AS nrounds,
      (SELECT COALESCE(sum(x.secs), 0)::int FROM ff_rounds x WHERE x.room_id=rm.id) AS nsecs,
      p.idx, p.score, p.finished_at AS my_done, p.started_at AS my_start,
      (SELECT count(*)::int FROM ff_plays z WHERE z.room_id=rm.id AND z.finished_at IS NOT NULL) AS players
    FROM ff_rooms rm LEFT JOIN ff_plays p ON p.room_id=rm.id AND p.employee_id=$1
    WHERE rm.status='published' AND (
      (rm.kind='monthly' AND rm.starts_at <= now() + interval '10 days' AND rm.ends_at >= now() - interval '45 days')
      OR (rm.kind='ondemand' AND rm.created_at >= now() - interval '2 days'
          AND (rm.host_id=$1 OR EXISTS (SELECT 1 FROM ff_members m WHERE m.room_id=rm.id AND m.employee_id=$1))))
    ORDER BY rm.starts_at DESC NULLS FIRST, rm.id DESC LIMIT 8`, [req.user.id]);
  res.json({ rooms: rows.map(x => {
    const n = x.per_person && x.per_person < x.nrounds ? x.per_person : x.nrounds;
    const secs = (x.nrounds ? x.nsecs * n / x.nrounds : 0) + x.random_count * TYPES.choice.secs;
    const hide = x.reveal === 'end' && phase(x) !== 'over';
    return { id: x.id, title: x.title, ...clock(x), open: isOpen(x), rounds: n + x.random_count, minutes: Math.max(1, Math.round(secs / 60 * 0.8)),
      players: x.players, announced: !!x.announced_at,
      mine: x.my_start ? { done: !!x.my_done, score: hide ? null : x.score, at: x.idx } : null };
  }) });
});

async function myPlay(roomId, me) { return one('SELECT * FROM ff_plays WHERE room_id=$1 AND employee_id=$2', [roomId, me]); }

// On-demand games: join with the code the host shares (or the QR on the screen).
r.post('/ff/join', signedIn, async (req, res) => {
  const code = String(req.body?.code || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  const rm = code ? await one(`SELECT * FROM ff_rooms WHERE code=$1 AND kind='ondemand' AND status='published'`, [code]) : null;
  if (!rm) throw new Bad("That game code didn't match a game. Check it with your host.", 404);
  if (phase(rm) === 'over') throw new Bad('That game is already over.');
  await q('INSERT INTO ff_members (room_id, employee_id) VALUES ($1,$2) ON CONFLICT DO NOTHING', [rm.id, req.user.id]);
  res.json({ id: rm.id, title: rm.title });
});

r.post('/ff/rooms/:id/start', signedIn, async (req, res) => {
  const rm = await room(int(req.params.id, 'Room'));
  if (!(await member(rm, req.user.id))) throw new Bad('Join this game with the code from your host first.', 403);
  const ph = phase(rm);
  if (ph !== 'open') throw new Bad(ph === 'soon' || ph === 'lobby' ? "The game hasn't started yet. Hang tight." : 'This game is over.');
  let p = await myPlay(rm.id, req.user.id);
  if (!p) {
    const items = await makeItems(rm, req.user.id);
    if (!items.length) throw new Bad('This room has no rounds yet.');
    p = await one(`INSERT INTO ff_plays (room_id, employee_id, items) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING RETURNING *`, [rm.id, req.user.id, JSON.stringify(items)])
      || await myPlay(rm.id, req.user.id);
  }
  res.json({ ok: true });
});

// The round you're on now. The first time it's shown, the clock starts.
r.get('/ff/rooms/:id/play', signedIn, async (req, res) => {
  let rm = await room(int(req.params.id, 'Room'));
  if (rm.status !== 'published' && !canManage(req.user, rm)) throw new Bad('That First Friday room was not found.', 404);
  rm = await settle(rm);
  const head = { title: rm.title, ...clock(rm), open: isOpen(rm), winners: winnersOut(rm, req.user.id), joined: await member(rm, req.user.id) };
  if (rm.kind === 'ondemand') head.members = (await one('SELECT count(*)::int AS n FROM ff_members WHERE room_id=$1', [rm.id])).n;
  let p = await myPlay(rm.id, req.user.id);
  if (!p) return res.json({ ...head, started: false });
  if (!p.finished_at) p = await skipTimedOut(p);
  const total = p.items.length;
  const hide = rm.reveal === 'end' && phase(rm) !== 'over';
  if (p.finished_at || p.idx >= total) {
    const out = { ...head, started: true, done: true, entries: rm.entries, secs: Math.round((new Date(p.finished_at) - new Date(p.started_at)) / 1000) };
    if (hide) return res.json({ ...out, hidden: true });
    const st = await standings(rm);
    const mine = st.find(x => x.id === req.user.id);
    return res.json({ ...out, score: p.score, rank: mine ? mine.rank : null, right: mine ? mine.ok : 0, of: mine ? mine.n : 0, review: await myReview(p) });
  }
  if (!isOpen(rm)) return res.json({ ...head, started: true, done: false, closed: true, score: hide ? null : p.score });
  const it = await loadItem(p.items[p.idx]);
  if (!p.served_at) p = await one(`UPDATE ff_plays SET served_at=now() WHERE id=$1 RETURNING *`, [p.id]);
  // Players see a round the same way after a refresh (same answer order), so the shuffled view is saved with the play.
  let view = p.state.view;
  if (!view) { view = forPlayer(it, rm); await q(`UPDATE ff_plays SET state = state || $2 WHERE id=$1`, [p.id, JSON.stringify({ view })]); }
  const left = Math.max(0, it.secs - (Date.now() - new Date(p.served_at).getTime()) / 1000);
  res.json({ ...head, started: true, done: false, idx: p.idx, total, score: hide ? null : p.score, left: Math.round(left * 10) / 10, round: view,
    tiles: it.type === 'tiles' ? { found: (p.state.tiles || {}).found || 0, opened: (p.state.tiles || {}).opened || [] } : undefined });
});
// After the game ends: each of your rounds with your answer and the right one.
async function myReview(p) {
  const rows = await many('SELECT idx, ref, type, answer, ok, points FROM ff_answers WHERE play_id=$1 ORDER BY idx', [p.id]);
  const out = [];
  for (const a of rows) {
    const it = a.type === 'gone' ? null : await loadItem(p.items[a.idx]);
    if (!it) continue;
    const d = it.data;
    out.push({ n: a.idx + 1, label: TYPES[it.type].label, q: d.q || d.emojis || d.title || (d.who ? `About ${d.who}` : ''), answer: a.answer, ok: a.ok, points: a.points,
      right: ['poll', 'match', 'tiles'].includes(it.type) ? null : rightText(it) });
  }
  return out;
}

r.post('/ff/rooms/:id/answer', signedIn, async (req, res) => {
  const rm = await room(int(req.params.id, 'Room'));
  let p = await myPlay(rm.id, req.user.id);
  if (!p || p.finished_at) throw new Bad('Nothing to answer right now.');
  if (!isOpen(rm)) throw new Bad("Time's up. This game is over.");
  const b = req.body || {};
  if (Number(b.idx) !== p.idx || !p.served_at) throw new Bad('That round already moved on. Here is the next one.', 409);
  const it = await loadItem(p.items[p.idx]);
  const s = await score(p, it, b);
  if (it.type === 'poll' && b._vote && !s.late) await q('INSERT INTO ff_poll_votes (round_id, pick) VALUES ($1,$2)', [it.id, b._vote]);
  const before = p.idx;
  p = await advance(p, it, s);
  if (p.idx === before) throw new Bad('That round already moved on.', 409);
  // Answers stay hidden until the game ends when the room says so, so the first player can't pass them along.
  if (rm.reveal === 'end') return res.json({ saved: true, hidden: true, late: s.late, done: !!p.finished_at });
  res.json({ ok: s.ok, points: s.points, late: s.late, right: it.type === 'poll' || it.type === 'match' || it.type === 'tiles' ? null : rightText(it), why: it.data.why || '', score: p.score, done: !!p.finished_at });
});

// Safe tiles: one tap at a time, so the layout never leaves the server.
r.post('/ff/rooms/:id/tap', signedIn, async (req, res) => {
  const rm = await room(int(req.params.id, 'Room'));
  if (!isOpen(rm)) throw new Bad("Time's up. This game is over.");
  const p = await myPlay(rm.id, req.user.id);
  if (!p || p.finished_at || !p.served_at || Number(req.body?.idx) !== p.idx) throw new Bad('That round already moved on.', 409);
  const it = await loadItem(p.items[p.idx]);
  if (it.type !== 'tiles') throw new Bad('This round has no tiles.');
  const i = int(req.body?.i, 'Tile', { min: 0, max: TILE_N - 1 });
  const st = p.state.tiles || { bad: shuffle([...Array(TILE_N).keys()]).slice(0, TILE_BAD), opened: [], found: 0 };
  if (st.boom || st.opened.includes(i)) return res.json({ found: st.found, opened: st.opened, boom: !!st.boom });
  const late = (Date.now() - new Date(p.served_at).getTime()) / 1000 > it.secs + GRACE;
  if (late) throw new Bad('Time is up for this round.');
  st.opened.push(i);
  if (st.bad.includes(i)) st.boom = i; else st.found++;
  await q(`UPDATE ff_plays SET state = state || $2 WHERE id=$1`, [p.id, JSON.stringify({ tiles: st })]);
  res.json({ found: st.found, opened: st.opened, boom: st.boom != null ? st.boom : null, bad: st.boom != null || st.found === TILE_N - TILE_BAD ? st.bad : undefined,
    all: st.found === TILE_N - TILE_BAD });
});

// ----- standings, cheat flags and winners -----
// Everyone who finished: score, % right, time, ranked by score then speed. Plus flags that suggest answers were shared.
async function standings(rm) {
  const plays = await many(`SELECT p.id AS play_id, p.employee_id AS id, ${nameOf} AS name, m.name AS market, e.branch_id, e.department_id,
      p.score, p.started_at, p.finished_at, extract(epoch FROM p.finished_at - p.started_at)::int AS secs, p.review, p.review_note
    FROM ff_plays p JOIN employees e ON e.id=p.employee_id LEFT JOIN markets m ON m.id=e.market_id
    WHERE p.room_id=$1 AND p.finished_at IS NOT NULL ORDER BY p.score DESC, (p.finished_at - p.started_at), p.id`, [rm.id]);
  const ans = await many(`SELECT a.play_id, a.ref, a.type, a.answer, a.ok, a.secs FROM ff_answers a JOIN ff_plays p ON p.id=a.play_id
    WHERE p.room_id=$1 AND p.finished_at IS NOT NULL AND a.ok IS NOT NULL`, [rm.id]);
  const by = new Map(plays.map(x => [x.play_id, []]));
  for (const a of ans) if (by.has(a.play_id)) by.get(a.play_id).push(a);
  const rows = plays.map((x, i) => {
    const a = by.get(x.play_id);
    const ok = a.filter(y => y.ok).length;
    return { ...x, rank: i + 1, ok, n: a.length, pct: a.length ? Math.round(100 * ok / a.length) : 0, answers: a, flags: [] };
  });
  for (const P of rows) {
    // 1. Right answers faster than a person can read the question.
    const quick = P.answers.filter(y => y.ok && y.secs != null && Number(y.secs) < (TYPED.includes(y.type) ? 3 : 1.5)).length;
    if (quick >= 3 && quick >= P.n / 2) P.flags.push(`${quick} right answers in under 2 seconds each`);
    for (const Q of rows) {
      if (Q === P || new Date(Q.finished_at) >= new Date(P.finished_at)) continue;
      const team = (P.branch_id && P.branch_id === Q.branch_id) || (P.department_id && P.department_id === Q.department_id);
      if (!team) continue;
      // 2. The same answers as a teammate who finished first, including the same WRONG answers.
      const qa = new Map(Q.answers.filter(y => y.answer != null).map(y => [y.ref, y]));
      let both = 0, same = 0, sameWrong = 0;
      for (const y of P.answers) {
        const z = qa.get(y.ref); if (!z || y.answer == null) continue;
        both++;
        if (norm(y.answer) === norm(z.answer)) { same++; if (!y.ok) sameWrong++; }
      }
      if (both >= 4 && same / both >= 0.9 && sameWrong >= 1) P.flags.push(`Same answers as ${Q.name} (finished first), including ${sameWrong} of the same wrong answer${sameWrong > 1 ? 's' : ''}`);
      // 3. A perfect score started soon after a teammate finished.
      const gap = (new Date(P.started_at) - new Date(Q.finished_at)) / 60000;
      if (P.n >= 4 && P.ok === P.n && gap >= 0 && gap <= 30) P.flags.push(`Perfect score, started ${Math.round(gap)} min after teammate ${Q.name} finished`);
    }
    P.flags = [...new Set(P.flags)];
    P.qualifies = P.n > 0 && P.pct >= rm.min_pct && P.review !== 'dq' && (!P.flags.length || P.review === 'ok');
    P.held = P.review !== 'dq' && P.flags.length > 0 && P.review !== 'ok' && P.n > 0 && P.pct >= rm.min_pct;
  }
  return rows;
}
const keep = x => ({ id: x.id, name: x.name, market: x.market, score: x.score, pct: x.pct, secs: x.secs });

// Pick the winners and tell them. Draw = random from everyone who qualifies; top = highest scores (ties: faster).
async function announce(rm, by) {
  if (phase(rm) !== 'over') throw new Bad('The game is still going. Winners are announced once time is up.');
  const st = await standings(rm);
  const ok = st.filter(x => x.qualifies);
  const n = rm.winner_count;
  const picked = rm.winner_mode === 'draw' ? shuffle(ok).slice(0, n) : rm.winner_mode === 'top' ? ok.slice(0, n) : [];
  const fastest = ok.slice().sort((a, b) => a.secs - b.secs || b.pct - a.pct)[0];
  const accurate = ok.slice().sort((a, b) => b.pct - a.pct || a.secs - b.secs)[0];
  const w = { mode: rm.winner_mode, count: n, min_pct: rm.min_pct, players: st.length, qualified: ok.length, held: st.filter(x => x.held).length,
    picked: picked.map(keep), fastest: fastest ? keep(fastest) : null, accurate: accurate ? keep(accurate) : null, top: ok[0] ? keep(ok[0]) : null };
  const was = rm.announced_at;
  const row = await one(`UPDATE ff_rooms SET winners=$2, announced_at=now(), announced_by=$3 WHERE id=$1 AND (announced_at IS NULL OR $4) RETURNING id`, [rm.id, JSON.stringify(w), by, !!was]);
  if (!row) return w;  // someone else announced it at the same moment
  await audit(by, was ? 'ff.redraw' : 'ff.announce', `ff_room:${rm.id}`, { picked: w.picked.map(x => x.id), qualified: w.qualified });
  if (picked.length) {
    await require('./inbox').record(picked.map(x => x.id), { title: `You won ${rm.title}!`, url: `/#/ff/${rm.id}`, tag: `ff-win-${rm.id}`,
      body: rm.winner_mode === 'draw' ? `Your name was drawn as one of the ${rm.title} winners. Watch for details on your prize.` : `You finished in the top ${n} of ${rm.title}. Watch for details on your prize.` }).catch(() => {});
  }
  return w;
}

// Leaderboard: top 10 and where you are. Ties go to whoever finished faster. Scores stay hidden until the end when the
// room hides answers (a score can hint at which answers were right).
async function board(rm, me, n = 10) {
  const st = await standings(rm);
  const top = st.slice(0, n).map(x => ({ rank: x.rank, name: x.name, market: x.market, score: x.score, pct: x.pct, secs: x.secs, me: x.id === me }));
  const at = st.find(x => x.id === me);
  return { players: st.length, top, me: at ? { rank: at.rank, score: at.score } : null };
}
r.get('/ff/rooms/:id/board', signedIn, async (req, res) => {
  let rm = await room(int(req.params.id, 'Room'));
  if (rm.status !== 'published' && !canManage(req.user, rm)) throw new Bad('That First Friday room was not found.', 404);
  rm = await settle(rm);
  const out = { id: rm.id, title: rm.title, ...clock(rm), open: isOpen(rm), code: rm.kind === 'ondemand' ? rm.code : undefined,
    manage: canManage(req.user, rm), announced: !!rm.announced_at, winners: winnersOut(rm, req.user.id) };
  if (rm.kind === 'ondemand') out.members = (await many(`SELECT ${nameOf} AS name FROM ff_members x JOIN employees e ON e.id=x.employee_id WHERE x.room_id=$1 ORDER BY x.joined_at`, [rm.id])).map(x => x.name);
  if (rm.reveal === 'end' && phase(rm) !== 'over') {
    const n = (await one('SELECT count(*) FILTER (WHERE finished_at IS NOT NULL)::int AS done, count(*)::int AS playing FROM ff_plays WHERE room_id=$1', [rm.id]));
    return res.json({ ...out, hidden: true, players: n.done, playing: n.playing, top: [], me: null });
  }
  res.json({ ...out, ...(await board(rm, req.user.id, Math.min(25, Number(req.query.n) || 10))) });
});
// QR code for the TV screen: opens the room in the app (on-demand games open the join page with the code).
r.get('/ff/rooms/:id/qr.svg', signedIn, async (req, res) => {
  const rm = await room(int(req.params.id, 'Room'));
  const url = `${req.protocol}://${req.get('host')}/#/ff/${rm.kind === 'ondemand' ? 'join/' + rm.code : rm.id}`;
  res.type('image/svg+xml').set('Cache-Control', 'private, max-age=3600').send(await QR.toString(url, { type: 'svg', errorCorrectionLevel: 'M', margin: 2 }));
});

// ----- running the clock and the winners (runners for monthly rooms; the host for an on-demand game) -----
const manager = async (req) => {
  const rm = await room(int(req.params.id, 'Room'));
  if (!canManage(req.user, rm)) throw new Bad("You don't have access to that.", 403);
  return rm;
};
// On-demand: Start now. A 10-second countdown, then everyone plays until the timer runs out.
r.post('/ff/rooms/:id/go', signedIn, async (req, res) => {
  const rm = await manager(req);
  if (rm.kind !== 'ondemand') throw new Bad('Monthly rooms start at their set time.');
  if (phase(rm) !== 'lobby') throw new Bad('This game already started.');
  const x = await one(`UPDATE ff_rooms SET starts_at = now() + interval '10 seconds', ends_at = now() + interval '10 seconds' + make_interval(mins => minutes)
    WHERE id=$1 AND starts_at IS NULL RETURNING starts_at, ends_at`, [rm.id]);
  res.json({ ok: true, starts_at: iso(x && x.starts_at), ends_at: iso(x && x.ends_at) });
});
// End early (everyone's done, or the meeting is running long). Winners can be announced right after.
r.post('/ff/rooms/:id/end', signedIn, async (req, res) => {
  const rm = await manager(req);
  if (phase(rm) !== 'open' && phase(rm) !== 'soon') throw new Bad('This game is not running.');
  await q(`UPDATE ff_rooms SET ends_at = now(), starts_at = LEAST(starts_at, now()) WHERE id=$1`, [rm.id]);
  await audit(req.user.id, 'ff.end', `ff_room:${rm.id}`, {});
  res.json({ ok: true });
});
r.post('/ff/rooms/:id/announce', signedIn, async (req, res) => {
  const rm = await manager(req);
  if (rm.announced_at && !req.body?.redraw) throw new Bad('Winners were already announced. Use Draw again to redo it.');
  if (rm.winner_mode === 'none') throw new Bad('This room is set to not pick winners.');
  const w = await announce(rm, req.user.id);
  res.json({ ok: true, winners: winnersOut({ ...rm, winners: w, announced_at: new Date() }, req.user.id) });
});
// Review a flagged player: clear them (they're back in the drawing) or disqualify them.
r.post('/ff/rooms/:id/plays/:pid/review', signedIn, async (req, res) => {
  const rm = await manager(req);
  const v = req.body?.review;
  if (![null, 'ok', 'dq'].includes(v)) throw new Bad('Choose clear or disqualify.');
  const note = str(clean(req.body?.note), 'Note', { max: 200, required: false }) || null;
  const x = await one(`UPDATE ff_plays SET review=$3, review_note=$4, review_by=$5 WHERE id=$2 AND room_id=$1 RETURNING employee_id`, [rm.id, int(req.params.pid, 'Player'), v, note, req.user.id]);
  if (!x) throw new Bad('That player was not found.', 404);
  await audit(req.user.id, 'ff.review_play', `ff_room:${rm.id}`, { employee: x.employee_id, review: v, note });
  res.json({ ok: true });
});

// ----- on-demand team games -----
const host = (req, res, next) => signedIn(req, res, async () => { try { if (await canHost(req.user)) return next(); res.status(403).json({ error: "You don't have access to that." }); } catch (e) { next(e); } });
const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const newCode = () => Array.from({ length: 5 }, () => CODE_CHARS[crypto.randomInt(CODE_CHARS.length)]).join('');
// Rooms whose rounds can be reused right away: published monthly rooms with nothing waiting on Compliance or consent.
async function sources() {
  const rows = await many(`SELECT rm.id, rm.title, rm.starts_at, count(x.id)::int AS n,
      count(x.id) FILTER (WHERE (x.needs_compliance AND x.reviewed_at IS NULL) OR ((x.data->>'person')::boolean AND NOT COALESCE((x.data->>'consent')::boolean, false)))::int AS blocked
    FROM ff_rooms rm JOIN ff_rounds x ON x.room_id=rm.id WHERE rm.kind='monthly' AND rm.status='published' GROUP BY rm.id ORDER BY rm.starts_at DESC LIMIT 24`);
  return rows.filter(x => !x.blocked && x.n).map(x => ({ id: x.id, title: x.title, rounds: x.n, when: x.starts_at ? fmtCT(x.starts_at) : '' }));
}
const libraryPool = async topics => (await one(`SELECT count(*)::int AS n FROM content_items c WHERE c.kind='question' AND c.topic = ANY($1) AND ${C.USABLE}`, [topics])).n;

r.get('/ff/host', host, async (req, res) => {
  const mine = await many(`SELECT rm.*, (SELECT count(*)::int FROM ff_members m WHERE m.room_id=rm.id) AS members,
      (SELECT count(*)::int FROM ff_plays p WHERE p.room_id=rm.id AND p.finished_at IS NOT NULL) AS done
    FROM ff_rooms rm WHERE rm.kind='ondemand' AND (rm.host_id=$1 OR $2) ORDER BY rm.created_at DESC LIMIT 20`, [req.user.id, canRun(req.user)]);
  res.json({ games: mine.map(x => ({ id: x.id, title: x.title, code: x.code, ...clock(x), members: x.members, done: x.done, announced: !!x.announced_at })),
    sources: await sources(), pool: await libraryPool(['fun', 'local']),
    topics: RANDOM_TOPICS.map(k => ({ key: k, label: C.TOPICS[k].label })) });
});
r.post('/ff/host', host, async (req, res) => {
  const b = req.body || {};
  const title = str(clean(b.title), 'Name', { max: 80, required: false }) || 'Team game';
  const minutes = int(b.minutes ?? 10, 'Minutes', { min: 2, max: 60 });
  const random_count = int(b.random_count ?? 0, 'Random trivia rounds', { min: 0, max: 20 });
  const random_topics = (Array.isArray(b.random_topics) ? b.random_topics : []).filter(t => RANDOM_TOPICS.includes(t));
  const per_person = int(b.per_person ?? 0, 'Rounds per person', { min: 0, max: 30 });
  const winner_mode = ['top', 'draw', 'none'].includes(b.winner_mode) ? b.winner_mode : 'top';
  const winner_count = int(b.winner_count ?? 3, 'Winners', { min: 1, max: 10 });
  const min_pct = int(b.min_pct ?? 0, 'Minimum % right', { min: 0, max: 100 });
  const reveal = b.reveal === 'end' ? 'end' : 'round';
  const from = b.from ? int(b.from, 'Game to reuse') : null;
  if (from && !(await sources()).some(x => x.id === from)) throw new Bad('That game cannot be reused (it is not published, or a round is waiting on Compliance or consent).');
  if (!from && !random_count) throw new Bad('Pick a past game to reuse, or add random trivia rounds.');
  if (random_count && !(await libraryPool(random_topics.length ? random_topics : ['fun', 'local']))) throw new Bad('The trivia library has no approved questions on those topics yet. Pick a past game instead.');
  const id = await tx(async c => {
    let code = newCode();
    for (let k = 0; k < 5 && (await c.query('SELECT 1 FROM ff_rooms WHERE code=$1', [code])).rowCount; k++) code = newCode();
    const n = (await c.query(`INSERT INTO ff_rooms (title, opens_on, closes_on, status, kind, code, host_id, minutes, random_count, random_topics, per_person,
        winner_mode, winner_count, min_pct, reveal, auto_announce, entries, shuffle, created_by, published_at, published_by)
      VALUES ($1, $2, $2, 'published', 'ondemand', $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, true, 0, true, $4, now(), $4) RETURNING id`,
      [title, today(), code, req.user.id, minutes, random_count, random_topics, per_person, winner_mode, winner_count, min_pct, reveal])).rows[0].id;
    // Reused rounds were already cleared by Compliance and consent for that room, so they come along as they are.
    if (from) await c.query(`INSERT INTO ff_rounds (room_id, pos, type, secs, data, needs_compliance, reviewed_by, reviewed_at)
      SELECT $1, pos, type, secs, data, needs_compliance, reviewed_by, reviewed_at FROM ff_rounds WHERE room_id=$2`, [n, from]);
    return n;
  });
  await audit(req.user.id, 'ff.host', `ff_room:${id}`, { from, random_count, minutes });
  res.json({ id });
});
// The host's screen: who joined, who's playing, how far along they are.
r.get('/ff/host/:id', signedIn, async (req, res) => {
  let rm = await manager(req);
  rm = await settle(rm);
  const people = await many(`SELECT ${nameOf} AS name, x.joined_at, p.idx, jsonb_array_length(p.items) AS total, p.finished_at IS NOT NULL AS done
    FROM ff_members x JOIN employees e ON e.id=x.employee_id LEFT JOIN ff_plays p ON p.room_id=x.room_id AND p.employee_id=x.employee_id
    WHERE x.room_id=$1 ORDER BY x.joined_at`, [rm.id]);
  res.json({ id: rm.id, title: rm.title, code: rm.code, ...clock(rm), announced: !!rm.announced_at, winners: winnersOut(rm, req.user.id),
    people: people.map(x => ({ name: x.name, at: x.idx, total: x.total, done: x.done, playing: x.total != null })) });
});

// ----- running rooms -----
const roomRow = x => ({ id: x.id, title: x.title, kind: x.kind, starts_at: toCT(x.starts_at), ends_at: toCT(x.ends_at), starts_ct: x.starts_at ? fmtCT(x.starts_at) : null,
  ends_ct: x.ends_at ? fmtCT(x.ends_at) : null, phase: phase(x), status: x.status, shuffle: x.shuffle, random_count: x.random_count, random_topics: x.random_topics,
  entries: x.entries, open: isOpen(x), reveal: x.reveal, per_person: x.per_person, winner_mode: x.winner_mode, winner_count: x.winner_count, min_pct: x.min_pct,
  auto_announce: x.auto_announce, announced: !!x.announced_at });

r.get('/ff/admin/rooms', runner, async (req, res) => {
  const rows = await many(`SELECT rm.*, (SELECT count(*)::int FROM ff_rounds x WHERE x.room_id=rm.id) AS n,
      (SELECT count(*)::int FROM ff_rounds x WHERE x.room_id=rm.id AND x.needs_compliance AND x.reviewed_at IS NULL) AS waiting,
      (SELECT count(*)::int FROM ff_plays p WHERE p.room_id=rm.id AND p.finished_at IS NOT NULL) AS players
    FROM ff_rooms rm WHERE rm.kind='monthly' ORDER BY rm.starts_at DESC NULLS FIRST, rm.id DESC LIMIT 60`);
  const staff = (await one(`SELECT count(*)::int AS n FROM employees WHERE active AND emp_no NOT LIKE 'D-%'`)).n;
  res.json({ rooms: rows.map(x => ({ ...roomRow(x), rounds: x.n, waiting: x.waiting, players: x.players })), staff, types: TYPES });
});

function readRoom(b, cur = {}) {
  const title = str(clean(b.title ?? cur.title), 'Name', { max: 80 });
  const starts_at = fromCT(b.starts_at ?? toCT(cur.starts_at), 'Starts');
  const ends_at = fromCT(b.ends_at ?? toCT(cur.ends_at), 'Ends');
  if (ends_at <= starts_at) throw new Bad('The game has to end after it starts.');
  const random_count = int(b.random_count ?? cur.random_count ?? 0, 'Random trivia rounds', { min: 0, max: 10 });
  const random_topics = (Array.isArray(b.random_topics) ? b.random_topics : cur.random_topics || []).filter(t => RANDOM_TOPICS.includes(t));
  const entries = int(b.entries ?? cur.entries ?? 1, 'Drawing entries', { min: 0, max: 5 });
  const flag = (v, d) => (v === undefined ? d : !(v === false || v === 'false'));
  const shuffleOn = flag(b.shuffle, cur.shuffle ?? true);
  const per_person = int(b.per_person ?? cur.per_person ?? 0, 'Rounds per person', { min: 0, max: 30 });
  const reveal = ['end', 'round'].includes(b.reveal) ? b.reveal : cur.reveal || 'end';
  const winner_mode = ['draw', 'top', 'none'].includes(b.winner_mode) ? b.winner_mode : cur.winner_mode || 'draw';
  const winner_count = int(b.winner_count ?? cur.winner_count ?? 3, 'Winners', { min: 1, max: 10 });
  const min_pct = int(b.min_pct ?? cur.min_pct ?? 70, 'Minimum % right', { min: 0, max: 100 });
  const auto_announce = flag(b.auto_announce, cur.auto_announce ?? false);
  return { title, starts_at, ends_at, opens_on: toCT(starts_at).slice(0, 10), closes_on: toCT(ends_at).slice(0, 10), random_count, random_topics, entries,
    shuffle: shuffleOn, per_person, reveal, winner_mode, winner_count, min_pct, auto_announce };
}
const ROOM_COLS = ['title', 'starts_at', 'ends_at', 'opens_on', 'closes_on', 'random_count', 'random_topics', 'entries', 'shuffle', 'per_person', 'reveal', 'winner_mode', 'winner_count', 'min_pct', 'auto_announce'];
async function insertRoom(c, v, by) {
  const ph = ROOM_COLS.map((_, i) => '$' + (i + 1)).join(', ');
  const sql = 'INSERT INTO ff_rooms (' + ROOM_COLS.join(', ') + ', created_by) VALUES (' + ph + ', $' + (ROOM_COLS.length + 1) + ') RETURNING id';
  return (await c.query(sql, [...ROOM_COLS.map(k => v[k]), by])).rows[0].id;
}
// Monthly default: the First Friday, 8:00 AM to 5:00 PM Central.
function defaultClock(day) { return { starts_at: day + 'T08:00', ends_at: day + 'T17:00' }; }

// The first Friday of next month, and the Thursday before the one after (a room stays open about a month).
function nextFirstFriday(from = today()) {
  const d = new Date(from + 'T12:00:00Z');
  for (let k = 0; k < 2; k++) {
    const f = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + k, 1, 12));
    while (f.getUTCDay() !== 5) f.setUTCDate(f.getUTCDate() + 1);
    if (f.toISOString().slice(0, 10) >= from) return f.toISOString().slice(0, 10);
  }
  return from;
}

r.post('/ff/admin/rooms', runner, async (req, res) => {
  const b = req.body || {};
  const day = nextFirstFriday();
  const v = readRoom({ ...defaultClock(day), ...b, title: b.title || new Date(day + 'T12:00:00Z').toLocaleDateString('en-US', { month: 'long', timeZone: 'UTC' }) + ' First Friday' });
  res.json({ id: await tx(c => insertRoom(c, v, req.user.id)) });
});

async function roundsOf(roomId) {
  return many(`SELECT x.*, e.first_name || ' ' || e.last_name AS reviewer FROM ff_rounds x LEFT JOIN employees e ON e.id=x.reviewed_by WHERE x.room_id=$1 ORDER BY x.pos, x.id`, [roomId]);
}
const roundRow = x => ({ id: x.id, type: x.type, label: TYPES[x.type] ? TYPES[x.type].label : x.type, secs: x.secs, data: x.data,
  needs_compliance: x.needs_compliance, reviewed_at: x.reviewed_at, reviewer: x.reviewer || null });

r.get('/ff/admin/rooms/:id', runner, async (req, res) => {
  const rm = await room(int(req.params.id, 'Room'));
  const rounds = await roundsOf(rm.id);
  const plays = (await one('SELECT count(*)::int AS n FROM ff_plays WHERE room_id=$1', [rm.id])).n;
  const pool = (await one(`SELECT count(*)::int AS n FROM content_items c WHERE c.kind='question' AND c.topic = ANY($1) AND ${C.USABLE}`,
    [rm.random_topics.length ? rm.random_topics : ['fun', 'local']])).n;
  res.json({ room: roomRow(rm), rounds: rounds.map(roundRow), plays, locked: plays > 0, blockers: blockers(rm, rounds), pool,
    types: TYPES, topics: RANDOM_TOPICS.map(k => ({ key: k, label: C.TOPICS[k].label })) });
});

async function editable(roomId) {
  const plays = (await one('SELECT count(*)::int AS n FROM ff_plays WHERE room_id=$1', [roomId])).n;
  if (plays) throw new Bad('People have already played this room, so its rounds are locked to keep scores fair. Make a copy to change it.');
}

r.put('/ff/admin/rooms/:id', runner, async (req, res) => {
  const rm = await room(int(req.params.id, 'Room'));
  if (rm.kind !== 'monthly') throw new Bad('Change on-demand games from the host screen.');
  const v = readRoom(req.body || {}, rm);
  const played = (await one('SELECT count(*)::int AS n FROM ff_plays WHERE room_id=$1', [rm.id])).n;
  if (played && (v.random_count !== rm.random_count || v.shuffle !== rm.shuffle || v.per_person !== rm.per_person || v.reveal !== rm.reveal)) {
    throw new Bad('People have already played this room, so its rounds and rules are locked. You can still change the name, times and winners.');
  }
  const sets = ROOM_COLS.map((k, i) => k + '=$' + (i + 2)).join(', ');
  await q('UPDATE ff_rooms SET ' + sets + ' WHERE id=$1', [rm.id, ...ROOM_COLS.map(k => v[k])]);
  res.json({ ok: true });
});

r.delete('/ff/admin/rooms/:id', runner, async (req, res) => {
  const rm = await room(int(req.params.id, 'Room'));
  await editable(rm.id);
  await q('DELETE FROM ff_rooms WHERE id=$1', [rm.id]);
  res.json({ ok: true });
});

// Copy a room (for example last month's) into a new draft.
r.post('/ff/admin/rooms/:id/copy', runner, async (req, res) => {
  const rm = await room(int(req.params.id, 'Room'));
  const v = readRoom({ ...defaultClock(nextFirstFriday()), title: ('Copy of ' + rm.title).slice(0, 80) }, rm);
  const id = await tx(async c => {
    const n = await insertRoom(c, v, req.user.id);
    // Pictures are copied too, so the new room doesn't depend on the old one.
    const imgs = new Map();
    const copyImg = async id0 => {
      if (!id0) return id0;
      if (!imgs.has(id0)) imgs.set(id0, (await c.query('INSERT INTO ff_images (room_id, jpg, added_by) SELECT $2, jpg, $3 FROM ff_images WHERE id=$1 RETURNING id', [id0, n, req.user.id])).rows[0]?.id || null);
      return imgs.get(id0);
    };
    for (const x of await roundsOf(rm.id)) {
      const d = { ...x.data };
      if (d.img) d.img = await copyImg(d.img);
      if (d.imgs) d.imgs = (await Promise.all(d.imgs.map(copyImg))).filter(Boolean);
      // Compliance looks again: a copy can be months later.
      await c.query(`INSERT INTO ff_rounds (room_id, pos, type, secs, data, needs_compliance) VALUES ($1,$2,$3,$4,$5,$6)`, [n, x.pos, x.type, x.secs, JSON.stringify(d), x.needs_compliance]);
    }
    return n;
  });
  res.json({ id });
});

async function attachImages(c, roomId, d) {
  const ids = [d.img, ...(d.imgs || [])].filter(Boolean);
  if (!ids.length) return;
  const got = (await c.query(`UPDATE ff_images SET room_id=$1 WHERE id = ANY($2) AND (room_id IS NULL OR room_id=$1) RETURNING id`, [roomId, ids])).rows.map(x => x.id);
  if (got.length !== new Set(ids).size) throw new Bad('One of the pictures was not found. Upload it again.');
}

r.post('/ff/admin/rooms/:id/rounds', runner, async (req, res) => {
  const rm = await room(int(req.params.id, 'Room'));
  await editable(rm.id);
  const v = readRound(req.body || {});
  const id = await tx(async c => {
    await attachImages(c, rm.id, v.data);
    const pos = (await c.query('SELECT COALESCE(max(pos), -1) + 1 AS n FROM ff_rounds WHERE room_id=$1', [rm.id])).rows[0].n;
    return (await c.query(`INSERT INTO ff_rounds (room_id, pos, type, secs, data, needs_compliance) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id`,
      [rm.id, pos, v.type, v.secs, JSON.stringify(v.data), v.needs])).rows[0].id;
  });
  res.json({ id, needs_compliance: v.needs });
});

async function roundOf(req) {
  const x = await one('SELECT * FROM ff_rounds WHERE id=$1', [int(req.params.rid, 'Round')]);
  if (!x) throw new Bad('That round was not found.', 404);
  return x;
}
r.put('/ff/admin/rounds/:rid', runner, async (req, res) => {
  const x = await roundOf(req);
  await editable(x.room_id);
  const v = readRound(req.body || {});
  // Any edit means Compliance looks again (if the round needs it at all).
  await tx(async c => {
    await attachImages(c, x.room_id, v.data);
    await c.query(`UPDATE ff_rounds SET type=$2, secs=$3, data=$4, needs_compliance=$5, reviewed_by=NULL, reviewed_at=NULL, updated_at=now() WHERE id=$1`,
      [x.id, v.type, v.secs, JSON.stringify(v.data), v.needs]);
  });
  res.json({ ok: true, needs_compliance: v.needs });
});
r.delete('/ff/admin/rounds/:rid', runner, async (req, res) => {
  const x = await roundOf(req);
  await editable(x.room_id);
  await q('DELETE FROM ff_rounds WHERE id=$1', [x.id]);
  res.json({ ok: true });
});
r.post('/ff/admin/rooms/:id/order', runner, async (req, res) => {
  const rm = await room(int(req.params.id, 'Room'));
  const ids = (Array.isArray(req.body?.ids) ? req.body.ids : []).map(Number);
  await tx(async c => { for (const [i, id] of ids.entries()) await c.query('UPDATE ff_rounds SET pos=$3 WHERE id=$1 AND room_id=$2', [id, rm.id, i]); });
  res.json({ ok: true });
});

// Pictures come in already shrunk by the browser (JPEG, about 1280px).
r.post('/ff/admin/images', runner, async (req, res) => {
  const b64 = String(req.body?.data || '').replace(/^data:image\/jpeg;base64,/, '');
  const buf = Buffer.from(b64, 'base64');
  if (buf.length < 100 || buf[0] !== 0xff || buf[1] !== 0xd8) throw new Bad('That picture could not be read. Try a JPG or PNG.');
  if (buf.length > 2.5 * 1024 * 1024) throw new Bad('That picture is too big. Try a smaller one.');
  const x = await one('INSERT INTO ff_images (jpg, added_by) VALUES ($1,$2) RETURNING id', [buf, req.user.id]);
  res.json({ id: x.id, url: `/api/ff/images/${x.id}` });
});

r.post('/ff/admin/rooms/:id/publish', runner, async (req, res) => {
  const rm = await room(int(req.params.id, 'Room'));
  const b = blockers(rm, await roundsOf(rm.id));
  if (b.length) throw new Bad(b[0]);
  await q(`UPDATE ff_rooms SET status='published', published_at=now(), published_by=$2 WHERE id=$1`, [rm.id, req.user.id]);
  res.json({ ok: true });
});
r.post('/ff/admin/rooms/:id/unpublish', runner, async (req, res) => {
  const rm = await room(int(req.params.id, 'Room'));
  await q(`UPDATE ff_rooms SET status='draft' WHERE id=$1`, [rm.id]);
  res.json({ ok: true });
});

// The question bank: CNB's past First Friday rounds and suggested trivia, filtered by month and kind.
r.get('/ff/admin/bank', runner, async (req, res) => {
  const month = Number(req.query.month) || 0;
  const shelf = req.query.shelf === 'past' ? 'past' : 'suggest';
  const cat = BANK.CATS[req.query.cat] ? req.query.cat : '';
  let items = shelf === 'past' ? BANK.PAST.map((x, i) => ({ ...x, key: 'p' + i })) : BANK.SUGGEST.map((x, i) => ({ ...x, key: 's' + i }));
  if (month) items = items.filter(x => x.month === month || (shelf === 'suggest' && x.month === 0));
  if (cat) items = items.filter(x => x.cat === cat);
  // This month's first, then "any time" ideas.
  items.sort((a, b) => (b.month === month) - (a.month === month));
  res.json({ shelf, month, cats: BANK.CATS, items: items.map(x => ({ ...x, label: TYPES[x.type].label })) });
});

// Results for whoever runs it: scores, how many people played by market, branch and department, how each round went,
// and poll totals (only once at least 5 people answered, so no one can be singled out).
r.get('/ff/admin/rooms/:id/results', signedIn, async (req, res) => {
  let rm = await manager(req);
  rm = await settle(rm);
  const st = await standings(rm);
  const by = col => many(`SELECT ${col} AS name, count(*) FILTER (WHERE p.finished_at IS NOT NULL)::int AS played, count(*)::int AS staff
    FROM employees e LEFT JOIN markets m ON m.id=e.market_id LEFT JOIN branches br ON br.id=e.branch_id LEFT JOIN departments d ON d.id=e.department_id
    LEFT JOIN ff_plays p ON p.employee_id=e.id AND p.room_id=$1
    WHERE e.active AND e.emp_no NOT LIKE 'D-%' GROUP BY 1 ORDER BY 2 DESC, 1`, [rm.id]);
  const [market, branch, department, rounds, polls] = await Promise.all([
    by("COALESCE(m.name, 'No market')"), by("COALESCE(br.name, 'No branch')"), by("COALESCE(d.name, 'No department')"),
    many(`SELECT a.ref, min(a.type) AS type, count(*)::int AS n, count(*) FILTER (WHERE a.ok)::int AS ok, round(avg(a.secs) FILTER (WHERE a.ok), 1)::float AS secs
      FROM ff_answers a JOIN ff_plays p ON p.id=a.play_id WHERE p.room_id=$1 GROUP BY a.ref`, [rm.id]),
    many(`SELECT v.round_id, v.pick, count(*)::int AS n FROM ff_poll_votes v JOIN ff_rounds x ON x.id=v.round_id WHERE x.room_id=$1 GROUP BY 1, 2`, [rm.id])
  ]);
  const list0 = await roundsOf(rm.id);
  const stat = new Map(rounds.map(x => [x.ref, x]));
  const perRound = list0.map((x, i) => {
    const s = stat.get('r:' + x.id) || { n: 0, ok: 0, secs: null };
    const out = { n: i + 1, id: x.id, type: x.type, label: TYPES[x.type].label, text: x.data.q || x.data.emojis || x.data.title || x.data.who || '', answered: s.n, right: s.ok, secs: s.secs };
    if (x.type === 'poll') {
      const votes = polls.filter(v => v.round_id === x.id); const total = votes.reduce((t, v) => t + v.n, 0);
      out.poll = total >= 5 ? x.data.opts.map(o => ({ opt: o, n: (votes.find(v => v.pick === o) || { n: 0 }).n })) : null;
      out.votes = total;
    }
    return out;
  });
  const randoms = rounds.filter(x => x.ref.startsWith('c:'));
  const people = st.map(x => ({ play: x.play_id, rank: x.rank, name: x.name, market: x.market, score: x.score, pct: x.pct, secs: x.secs, ok: x.ok, n: x.n,
    flags: x.flags, review: x.review, note: x.review_note, qualifies: x.qualifies, held: x.held }));
  res.json({ room: roomRow(rm), players: st.length, top: people.slice(0, 10), people, winners: winnersOut(rm, req.user.id), market, branch, department, rounds: perRound,
    random: randoms.length ? { answered: randoms.reduce((t, x) => t + x.n, 0), right: randoms.reduce((t, x) => t + x.ok, 0) } : null });
});

// ----- Compliance -----
r.get('/ff/review', reviewer, async (req, res) => {
  const rows = await many(`SELECT x.*, rm.title AS room, rm.status FROM ff_rounds x JOIN ff_rooms rm ON rm.id=x.room_id
    WHERE x.needs_compliance AND x.reviewed_at IS NULL ORDER BY rm.opens_on, x.pos`);
  res.json({ rounds: rows.map(x => ({ ...roundRow(x), room: x.room, room_id: x.room_id })) });
});
r.post('/ff/review/:rid', reviewer, async (req, res) => {
  const x = await roundOf(req);
  if (!x.needs_compliance) throw new Bad('This round does not need a Compliance review.');
  await q('UPDATE ff_rounds SET reviewed_by=$2, reviewed_at=now() WHERE id=$1', [x.id, req.user.id]);
  await audit(req.user.id, 'ff.review', `ff_round:${x.id}`, {});
  res.json({ ok: true });
});

// Announce winners for rooms set to do it on their own once time is up.
async function tick() {
  const due = await many(`SELECT * FROM ff_rooms WHERE status='published' AND auto_announce AND announced_at IS NULL AND winner_mode <> 'none' AND ends_at <= now() AND ends_at > now() - interval '14 days'`);
  for (const rm of due) await announce(rm, null).catch(e => console.error('first friday announce:', e.message));
}

module.exports = { name, migrate, router: r, perms, tick, typedOk, nextFirstFriday, readRound, TYPES, fromCT, toCT };
