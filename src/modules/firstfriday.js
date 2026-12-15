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
async function perms(user) { return [...(canRun(user) ? ['ff.run'] : []), ...(canReview(user) ? ['ff.review'] : [])]; }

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
const isOpen = r => r.status === 'published' && today() >= d10(r.opens_on) && today() <= d10(r.closes_on);
function d10(v) { return v instanceof Date ? v.toISOString().slice(0, 10) : String(v).slice(0, 10); }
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
  if (d10(room.closes_on) < d10(room.opens_on)) out.push('The closing date is before the opening date.');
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
// Rooms open now (Home, Play) and the last few closed ones with how you did.
r.get('/ff', signedIn, async (req, res) => {
  const rows = await many(`SELECT rm.id, rm.title, rm.opens_on, rm.closes_on,
      (SELECT count(*)::int FROM ff_rounds x WHERE x.room_id=rm.id) + rm.random_count AS rounds,
      (SELECT COALESCE(sum(x.secs), 0)::int FROM ff_rounds x WHERE x.room_id=rm.id) + rm.random_count * ${TYPES.choice.secs} AS secs,
      p.idx, p.score, p.finished_at, p.started_at,
      (SELECT count(*)::int FROM ff_plays z WHERE z.room_id=rm.id AND z.finished_at IS NOT NULL) AS players
    FROM ff_rooms rm LEFT JOIN ff_plays p ON p.room_id=rm.id AND p.employee_id=$1
    WHERE rm.status='published' AND rm.opens_on <= $2::date AND rm.closes_on >= ($2::date - 45)
    ORDER BY rm.opens_on DESC, rm.id DESC LIMIT 6`, [req.user.id, today()]);
  res.json({ rooms: rows.map(x => ({ id: x.id, title: x.title, opens_on: d10(x.opens_on), closes_on: d10(x.closes_on), open: d10(x.closes_on) >= today(),
    rounds: x.rounds, minutes: Math.max(1, Math.round(x.secs / 60 * 0.8)), players: x.players,
    mine: x.started_at ? { done: !!x.finished_at, score: x.score, at: x.idx } : null })) });
});

async function myPlay(roomId, me) { return one('SELECT * FROM ff_plays WHERE room_id=$1 AND employee_id=$2', [roomId, me]); }

r.post('/ff/rooms/:id/start', signedIn, async (req, res) => {
  const rm = await room(int(req.params.id, 'Room'));
  if (!isOpen(rm)) throw new Bad(rm.status === 'published' && today() < d10(rm.opens_on) ? 'This First Friday opens soon.' : 'This First Friday is closed.');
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
  const rm = await room(int(req.params.id, 'Room'));
  let p = await myPlay(rm.id, req.user.id);
  if (!p) return res.json({ started: false, open: isOpen(rm), title: rm.title });
  if (!p.finished_at) p = await skipTimedOut(p);
  const total = p.items.length;
  const last = p.idx > 0 ? await one('SELECT idx, ok, points, answer FROM ff_answers WHERE play_id=$1 AND idx=$2', [p.id, p.idx - 1]) : null;
  if (p.finished_at || p.idx >= total) {
    const rank = (await one(`SELECT count(*)::int + 1 AS n FROM ff_plays WHERE room_id=$1 AND finished_at IS NOT NULL AND (score > $2 OR (score = $2 AND finished_at - started_at < $3::interval))`,
      [rm.id, p.score, `${(new Date(p.finished_at) - new Date(p.started_at)) / 1000} seconds`])).n;
    const right = (await one('SELECT count(*) FILTER (WHERE ok)::int AS ok, count(*) FILTER (WHERE ok IS NOT NULL)::int AS n FROM ff_answers WHERE play_id=$1', [p.id]));
    return res.json({ started: true, done: true, title: rm.title, score: p.score, rank, right: right.ok, of: right.n, entries: rm.entries, open: isOpen(rm) });
  }
  if (!isOpen(rm)) return res.json({ started: true, done: false, closed: true, title: rm.title, score: p.score });
  const it = await loadItem(p.items[p.idx]);
  if (!p.served_at) p = await one(`UPDATE ff_plays SET served_at=now() WHERE id=$1 RETURNING *`, [p.id]);
  // Players see a round the same way after a refresh (same answer order), so the shuffled view is saved with the play.
  let view = p.state.view;
  if (!view) { view = forPlayer(it, rm); await q(`UPDATE ff_plays SET state = state || $2 WHERE id=$1`, [p.id, JSON.stringify({ view })]); }
  const left = Math.max(0, it.secs - (Date.now() - new Date(p.served_at).getTime()) / 1000);
  res.json({ started: true, done: false, title: rm.title, idx: p.idx, total, score: p.score, left: Math.round(left * 10) / 10, round: view,
    tiles: it.type === 'tiles' ? { found: (p.state.tiles || {}).found || 0, opened: (p.state.tiles || {}).opened || [] } : undefined });
});

r.post('/ff/rooms/:id/answer', signedIn, async (req, res) => {
  const rm = await room(int(req.params.id, 'Room'));
  let p = await myPlay(rm.id, req.user.id);
  if (!p || p.finished_at) throw new Bad('Nothing to answer right now.');
  if (!isOpen(rm)) throw new Bad('This First Friday is closed.');
  const b = req.body || {};
  if (Number(b.idx) !== p.idx || !p.served_at) throw new Bad('That round already moved on. Here is the next one.', 409);
  const it = await loadItem(p.items[p.idx]);
  const s = await score(p, it, b);
  if (it.type === 'poll' && b._vote && !s.late) await q('INSERT INTO ff_poll_votes (round_id, pick) VALUES ($1,$2)', [it.id, b._vote]);
  const before = p.idx;
  p = await advance(p, it, s);
  if (p.idx === before) throw new Bad('That round already moved on.', 409);
  res.json({ ok: s.ok, points: s.points, late: s.late, right: it.type === 'poll' || it.type === 'match' || it.type === 'tiles' ? null : rightText(it), why: it.data.why || '', score: p.score, done: !!p.finished_at });
});

// Safe tiles: one tap at a time, so the layout never leaves the server.
r.post('/ff/rooms/:id/tap', signedIn, async (req, res) => {
  const rm = await room(int(req.params.id, 'Room'));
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

// Leaderboard: top 10 and where you are. Ties go to whoever finished faster.
async function board(roomId, me, n = 10) {
  const rows = await many(`SELECT p.employee_id AS id, ${nameOf} AS name, m.name AS market, p.score, extract(epoch FROM p.finished_at - p.started_at)::int AS secs
    FROM ff_plays p JOIN employees e ON e.id=p.employee_id LEFT JOIN markets m ON m.id=e.market_id
    WHERE p.room_id=$1 AND p.finished_at IS NOT NULL ORDER BY p.score DESC, (p.finished_at - p.started_at), p.id`, [roomId]);
  const top = rows.slice(0, n).map((x, i) => ({ rank: i + 1, name: x.name, market: x.market, score: x.score, me: x.id === me }));
  const at = rows.findIndex(x => x.id === me);
  return { players: rows.length, top, me: at >= 0 ? { rank: at + 1, score: rows[at].score } : null };
}
r.get('/ff/rooms/:id/board', signedIn, async (req, res) => {
  const rm = await room(int(req.params.id, 'Room'));
  if (rm.status !== 'published' && !canRun(req.user)) throw new Bad('That First Friday room was not found.', 404);
  res.json({ id: rm.id, title: rm.title, open: isOpen(rm), closes_on: d10(rm.closes_on), ...(await board(rm.id, req.user.id, Math.min(25, Number(req.query.n) || 10))) });
});
// QR code for the TV screen: opens the room in the app.
r.get('/ff/rooms/:id/qr.svg', signedIn, async (req, res) => {
  const rm = await room(int(req.params.id, 'Room'));
  const url = `${req.protocol}://${req.get('host')}/#/ff/${rm.id}`;
  res.type('image/svg+xml').set('Cache-Control', 'private, max-age=3600').send(await QR.toString(url, { type: 'svg', errorCorrectionLevel: 'M', margin: 2 }));
});

// ----- running rooms -----
const roomRow = x => ({ id: x.id, title: x.title, opens_on: d10(x.opens_on), closes_on: d10(x.closes_on), status: x.status, shuffle: x.shuffle,
  random_count: x.random_count, random_topics: x.random_topics, entries: x.entries, open: isOpen(x) });

r.get('/ff/admin/rooms', runner, async (req, res) => {
  const rows = await many(`SELECT rm.*, (SELECT count(*)::int FROM ff_rounds x WHERE x.room_id=rm.id) AS n,
      (SELECT count(*)::int FROM ff_rounds x WHERE x.room_id=rm.id AND x.needs_compliance AND x.reviewed_at IS NULL) AS waiting,
      (SELECT count(*)::int FROM ff_plays p WHERE p.room_id=rm.id AND p.finished_at IS NOT NULL) AS players
    FROM ff_rooms rm ORDER BY rm.opens_on DESC, rm.id DESC LIMIT 60`);
  const staff = (await one(`SELECT count(*)::int AS n FROM employees WHERE active AND emp_no NOT LIKE 'D-%'`)).n;
  res.json({ rooms: rows.map(x => ({ ...roomRow(x), rounds: x.n, waiting: x.waiting, players: x.players })), staff, types: TYPES });
});

function readRoom(b, cur = {}) {
  const title = str(clean(b.title ?? cur.title), 'Name', { max: 80 });
  const opens_on = isoDate(b.opens_on ?? cur.opens_on, 'Opens');
  const closes_on = isoDate(b.closes_on ?? cur.closes_on, 'Closes');
  if (closes_on < opens_on) throw new Bad('The closing date has to be on or after the opening date.');
  const random_count = int(b.random_count ?? cur.random_count ?? 0, 'Random trivia rounds', { min: 0, max: 10 });
  const random_topics = (Array.isArray(b.random_topics) ? b.random_topics : cur.random_topics || []).filter(t => RANDOM_TOPICS.includes(t));
  const entries = int(b.entries ?? cur.entries ?? 1, 'Drawing entries', { min: 0, max: 5 });
  const shuffleOn = b.shuffle === undefined ? (cur.shuffle ?? true) : !(b.shuffle === false || b.shuffle === 'false');
  return { title, opens_on, closes_on, random_count, random_topics, entries, shuffle: shuffleOn };
}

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
  const opens = b.opens_on || nextFirstFriday();
  const close = new Date(opens + 'T12:00:00Z'); close.setUTCDate(close.getUTCDate() + 6);
  const v = readRoom({ closes_on: close.toISOString().slice(0, 10), ...b, opens_on: opens, title: b.title || `${new Date(opens + 'T12:00:00Z').toLocaleDateString('en-US', { month: 'long', timeZone: 'UTC' })} First Friday` });
  const x = await one(`INSERT INTO ff_rooms (title, opens_on, closes_on, random_count, random_topics, entries, shuffle, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id`,
    [v.title, v.opens_on, v.closes_on, v.random_count, v.random_topics, v.entries, v.shuffle, req.user.id]);
  res.json({ id: x.id });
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
  const v = readRoom(req.body || {}, { ...rm, opens_on: d10(rm.opens_on), closes_on: d10(rm.closes_on) });
  const played = (await one('SELECT count(*)::int AS n FROM ff_plays WHERE room_id=$1', [rm.id])).n;
  if (played && (v.random_count !== rm.random_count || v.shuffle !== rm.shuffle)) throw new Bad('People have already played this room, so its rounds are locked. You can still change the name and dates.');
  await q(`UPDATE ff_rooms SET title=$2, opens_on=$3, closes_on=$4, random_count=$5, random_topics=$6, entries=$7, shuffle=$8 WHERE id=$1`,
    [rm.id, v.title, v.opens_on, v.closes_on, v.random_count, v.random_topics, v.entries, v.shuffle]);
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
  const opens = nextFirstFriday();
  const close = new Date(opens + 'T12:00:00Z'); close.setUTCDate(close.getUTCDate() + 6);
  const id = await tx(async c => {
    const n = (await c.query(`INSERT INTO ff_rooms (title, opens_on, closes_on, random_count, random_topics, entries, shuffle, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id`,
      [`Copy of ${rm.title}`.slice(0, 80), opens, close.toISOString().slice(0, 10), rm.random_count, rm.random_topics, rm.entries, rm.shuffle, req.user.id])).rows[0].id;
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
r.get('/ff/admin/rooms/:id/results', runner, async (req, res) => {
  const rm = await room(int(req.params.id, 'Room'));
  const b = await board(rm.id, req.user.id, 500);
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
  res.json({ room: roomRow(rm), players: b.players, top: b.top, market, branch, department, rounds: perRound,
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

module.exports = { name, migrate, router: r, perms, typedOk, nextFirstFriday, readRound, TYPES };
