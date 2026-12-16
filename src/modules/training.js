'use strict';
// Training (Product of the Month and other short lessons), live from the preview's Training and Training admin
// screens (mockup v89). Rules (Eddie, Nov 15 2026):
//   - A lesson is a few short cards (each can have a screenshot), a Quick facts card for product lessons, then a quiz.
//   - Quiz: one question at a time with instant feedback. A wrong answer shows the right answer and why.
//     Question kinds: multiple choice, "What would you do?" (coaching note per answer), "Tap where it is"
//     (screenshot + target box), "Match it up". Order is shuffled on every attempt. Pass at 70% (set per lesson).
//     Unlimited retries. Answers stay on the server until a question is answered.
//   - Passing while the lesson is open (live, on or before its due date) adds the lesson's points to the points ledger
//     (src/points.js) and, if the lesson uses the raffle, 1 entry; a perfect 100 on the first try earns 2.
//     Late completions are recorded but earn nothing. Lessons can be reviewed anytime.
//   - Quick facts (who it's for, where to find it, who customers call, who employees call, login / password reset)
//     and "Compliance has reviewed this lesson" are required before Publish. Employees see "Ask your manager" for blanks.
//   - Each lesson has a due date and its own automatic reminder schedule (push + text, only to people not done).
//     Supervisor emails need supervisor work emails from HR, so they aren't sent yet.
//   - Administrators build lessons; Compliance can open any lesson and mark it reviewed.
const express = require('express');
const { q, one, many, tx, audit } = require('../db');
const A = require('../auth');
const { Bad, str, int, isoDate, oneOf, today, toCsv } = require('../util');
const SW = require('../sendwindow');
const P = require('../points');

const name = 'training';
const TYPES = ['Product of the Month', 'Product', 'Policy & process', 'App & systems', 'Culture & service', 'Financial wellness'];
const KINDS = ['mc', 'scen', 'tap', 'match'];
const isProd = t => /Product/.test(t.type || '');
const REMDEF = () => [{ w: 'publish', n: 0 }, { w: 'before', n: 7 }, { w: 'before', n: 2 }, { w: 'after', n: 1 }];

async function migrate(pool) {
  await pool.query(`CREATE TABLE IF NOT EXISTS training_lessons (
    id serial PRIMARY KEY,
    title text NOT NULL,
    product text NOT NULL DEFAULT '',
    type text NOT NULL DEFAULT 'Product of the Month',
    month text NOT NULL,
    due date NOT NULL,
    aud text NOT NULL DEFAULT 'All',
    pts numeric(6,2) NOT NULL DEFAULT 1 CHECK (pts >= 0),
    pass int NOT NULL DEFAULT 70 CHECK (pass BETWEEN 1 AND 100),
    raffle boolean NOT NULL DEFAULT true,
    bonus boolean NOT NULL DEFAULT true,
    ask boolean NOT NULL DEFAULT true,
    mins int NOT NULL DEFAULT 5,
    cards jsonb NOT NULL DEFAULT '[]',
    quiz jsonb NOT NULL DEFAULT '[]',
    facts jsonb NOT NULL DEFAULT '{}',
    rem jsonb NOT NULL DEFAULT '[]',
    cr boolean NOT NULL DEFAULT false,
    cr_by int REFERENCES employees(id),
    cr_at timestamptz,
    status text NOT NULL DEFAULT 'Draft' CHECK (status IN ('Draft','Published')),
    published_at timestamptz,
    created_by int REFERENCES employees(id),
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now())`);
  await pool.query(`CREATE TABLE IF NOT EXISTS training_images (
    id serial PRIMARY KEY,
    data bytea NOT NULL,
    created_by int REFERENCES employees(id),
    created_at timestamptz NOT NULL DEFAULT now())`);
  await pool.query(`CREATE TABLE IF NOT EXISTS training_attempts (
    id serial PRIMARY KEY,
    lesson_id int NOT NULL REFERENCES training_lessons(id) ON DELETE CASCADE,
    employee_id int NOT NULL REFERENCES employees(id),
    score int NOT NULL,
    passed boolean NOT NULL,
    at timestamptz NOT NULL DEFAULT now())`);
  await pool.query(`CREATE INDEX IF NOT EXISTS training_attempts_idx ON training_attempts(lesson_id, employee_id)`);
  await pool.query(`CREATE TABLE IF NOT EXISTS training_completions (
    lesson_id int NOT NULL REFERENCES training_lessons(id) ON DELETE CASCADE,
    employee_id int NOT NULL REFERENCES employees(id),
    date date NOT NULL,
    score int NOT NULL,
    tries int NOT NULL DEFAULT 1,
    points numeric(6,2) NOT NULL DEFAULT 0,
    entries int NOT NULL DEFAULT 0,
    at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (lesson_id, employee_id))`);
  await pool.query(`CREATE TABLE IF NOT EXISTS training_faq (
    id serial PRIMARY KEY,
    lesson_id int NOT NULL REFERENCES training_lessons(id) ON DELETE CASCADE,
    employee_id int REFERENCES employees(id),
    q text NOT NULL,
    a text NOT NULL DEFAULT '',
    answered_by int REFERENCES employees(id),
    answered_at timestamptz,
    at timestamptz NOT NULL DEFAULT now())`);
  await pool.query(`CREATE TABLE IF NOT EXISTS training_remind_log (
    id serial PRIMARY KEY,
    lesson_id int REFERENCES training_lessons(id) ON DELETE SET NULL,
    what text NOT NULL,
    employee_ids int[] NOT NULL DEFAULT '{}',
    by_id int REFERENCES employees(id),
    at timestamptz NOT NULL DEFAULT now())`);
  // Raffles with the "1 entry per training completed" rule read this (src/modules/raffles.js).
  await pool.query(`CREATE OR REPLACE VIEW training_raffle_entries AS
    SELECT employee_id, at, entries FROM training_completions WHERE entries > 0
    UNION ALL SELECT employee_id, at, entries FROM roleplay_completions WHERE entries > 0`);
}

// ---------- points ----------
// Passed lessons show up in everyone's points history (My points, Rewards balance, admin Points).
P.addSource && P.addSource(async ({ ids, from, to }) => {
  const rows = await many(`SELECT c.lesson_id, c.employee_id, to_char(c.date,'YYYY-MM-DD') AS date, c.points, c.score, l.title
      FROM training_completions c JOIN training_lessons l ON l.id=c.lesson_id
     WHERE c.points > 0 AND c.date BETWEEN $1 AND $2 AND ($3::int[] IS NULL OR c.employee_id = ANY($3::int[]))`, [from, to, ids]);
  return rows.map(x => ({ key: `t${x.lesson_id}-${x.employee_id}`, employee_id: x.employee_id, date: x.date, what: 'Training: ' + x.title, org: null,
    kind: 'training', hours: 0, counted: 0, when: 'Training', points: Number(x.points), src: `Quiz passed (${x.score}%)` }));
}, ['Training lesson passed on time', 'Points set per lesson']);

// ---------- helpers ----------
const ymd = d => (d ? (typeof d === 'string' ? d.slice(0, 10) : new Date(d).toISOString().slice(0, 10)) : null);
const monthEnd = m => { const [y, mo] = m.split('-').map(Number); return new Date(Date.UTC(y, mo, 0)).toISOString().slice(0, 10); };
// Draft, Scheduled (published, goes live on the 1st of a later month), Live (open through the due date), Closed.
function stateOf(t, on = today()) {
  if (t.status !== 'Published') return 'Draft';
  if (t.month > on.slice(0, 7)) return 'Scheduled';
  return ymd(t.due) < on ? 'Closed' : 'Live';
}
const isOpen = (t, on = today()) => stateOf(t, on) === 'Live';
const LESSON_COLS = `id, title, product, type, month, to_char(due,'YYYY-MM-DD') AS due, aud, pts, pass, raffle, bonus, ask, mins, cards, quiz, facts, rem, cr, cr_at, status, published_at`;

// Audience: 'All', 'm:<market id>' or 'd:<department id>'.
const inAud = (t, p) => t.aud === 'All' || t.aud === `m:${p.market_id}` || t.aud === `d:${p.department_id}`;
const audSql = alias => `(l.aud='All' OR l.aud='m:'||${alias}.market_id OR l.aud='d:'||${alias}.department_id)`;
// People counted in completion numbers: active, not the demo sign-ins.
const ROSTER = `SELECT e.id, e.first_name, e.last_name, e.emp_no, e.market_id, e.department_id, e.manager_name, m.name AS market, b.name AS branch, d.name AS department
  FROM employees e JOIN markets m ON m.id=e.market_id LEFT JOIN branches b ON b.id=e.branch_id LEFT JOIN departments d ON d.id=e.department_id
  WHERE e.active AND e.emp_no NOT LIKE 'D-%'`;

const blankFacts = () => ({ who: '', whoNote: '', where: [], cust: { d: '', ph: '' }, emp: { d: '', ph: '' }, login: null, reset: { d: '', ph: '' }, code: '' });
function factsMissing(f) {
  f = { ...blankFacts(), ...(f || {}) };
  const m = [];
  if (!f.who) m.push("Who it's for");
  if (!(f.where || []).length) m.push('Where to find it');
  if (!(f.cust || {}).d) m.push('Customer help');
  if (!(f.emp || {}).d) m.push('Employee help');
  if (f.login === null || f.login === undefined) m.push('Needs a login?');
  if (f.login && !(f.reset || {}).d) m.push('Password reset');
  return m;
}

// Right-hand column of a "Match it up" question, in a fixed order (alphabetical) that doesn't give the answer away.
const matchRight = qq => qq.pairs.map(p => p[1]).map((t, i) => [t, i]).sort((a, b) => a[0].localeCompare(b[0]) || a[1] - b[1]);
const matchKey = qq => { const r = matchRight(qq); return qq.pairs.map((p, i) => r.findIndex(x => x[1] === i)); };
function isRight(qq, v) {
  const k = qq.kind || 'mc';
  if (v === undefined || v === null) return false;
  if (k === 'tap') { const b = qq.box; return typeof v === 'object' && v.x >= b.x - 3 && v.x <= b.x + b.w + 3 && v.y >= b.y - 3 && v.y <= b.y + b.h + 3; }
  if (k === 'match') { const key = matchKey(qq); return Array.isArray(v) && key.every((ri, i) => Number(v[i]) === ri); }
  return Number(v) === qq.a;
}
function rightText(qq) {
  const k = qq.kind || 'mc';
  if (k === 'tap') return 'The spot outlined in green';
  if (k === 'match') return qq.pairs.map(p => p[0] + ' → ' + p[1]).join('; ');
  return qq.c[qq.a];
}
function pickedText(qq, v) {
  const k = qq.kind || 'mc';
  if (v === undefined || v === null) return 'No answer';
  if (k === 'tap') return 'A different spot on the screen';
  if (k === 'match') { const r = matchRight(qq); const key = matchKey(qq); return qq.pairs.map((p, i) => (Array.isArray(v) && Number(v[i]) !== key[i] ? p[0] + ' → ' + (r[v[i]] ? r[v[i]][0] : '?') : null)).filter(Boolean).join('; '); }
  return qq.c[Number(v)] || 'No answer';
}
// What employees get before answering: no answer key.
function publicQuestion(qq) {
  const k = qq.kind || 'mc';
  if (k === 'tap') return { kind: k, q: qq.q, img: qq.img || null, alt: qq.alt || '' };
  if (k === 'match') return { kind: k, q: qq.q, left: qq.pairs.map(p => p[0]), right: matchRight(qq).map(x => x[0]) };
  return { kind: k, q: qq.q, c: qq.c };
}
// What employees get after answering one question.
function reveal(qq) {
  const k = qq.kind || 'mc';
  const out = { why: qq.why || '' };
  if (k === 'tap') out.box = qq.box;
  else if (k === 'match') out.key = matchKey(qq);
  else { out.a = qq.a; if (k === 'scen') out.notes = qq.notes || []; }
  return out;
}

async function meRow(id) { return one('SELECT id, first_name, last_name, market_id, department_id FROM employees WHERE id=$1', [id]); }
async function liveRaffle() {
  if (!(await one(`SELECT to_regclass('raffles') AS t`)).t) return null;
  return one(`SELECT id, title, prize, to_char(start_date,'YYYY-MM-DD') AS start_date, to_char(end_date,'YYYY-MM-DD') AS end_date, to_char(draw_date,'YYYY-MM-DD') AS draw_date
    FROM raffles WHERE status='live' AND rule='training' LIMIT 1`);
}

async function notify(ids, { title, body, url = '/#/training', key = null, text = true }) {
  if (!ids.length) return;
  try { await require('../push').sendTo(ids, { title, body, url, tag: key }); } catch (e) { console.error('training push:', e.message); }
  if (!text) return;
  const sms = require('../sms');
  for (const id of ids) {
    try { await sms.sendToEmployee(id, `${title}: ${body}`, { kind: 'training', dedupeKey: key ? `${key}:${id}` : null }); } catch (e) { console.error('training sms:', e.message); }
  }
}

const r = express.Router();
const signedIn = (req, res, next) => {
  if (!req.user) return res.status(401).json({ error: 'Please sign in.' });
  if (req.user.must_change) return res.status(403).json({ error: 'Please set a new password first.', mustChange: true });
  next();
};
const roles = u => u.roles || [];
const canManage = u => roles(u).includes('admin');
const canReview = u => canManage(u) || roles(u).includes('comp');
const manage = (req, res, next) => signedIn(req, res, () => (canManage(req.user) ? next() : res.status(403).json({ error: "You don't have access to that." })));
const review = (req, res, next) => signedIn(req, res, () => (canReview(req.user) ? next() : res.status(403).json({ error: "You don't have access to that." })));
async function perms(user) { return canManage(user) ? ['training.manage', 'training.review'] : canReview(user) ? ['training.review'] : []; }

// ================= employees =================
function shapeCard(t, mine, on) {
  return { id: t.id, title: t.title, product: t.product, type: t.type, month: t.month, due: t.due, mins: t.mins, pts: Number(t.pts), pass: t.pass,
    raffle: t.raffle, bonus: t.bonus, cards: t.cards.length, questions: t.quiz.length, facts: isProd(t), state: stateOf(t, on),
    done: mine ? { date: ymd(mine.date), score: mine.score, tries: mine.tries, points: Number(mine.points), entries: mine.entries } : null };
}
r.get('/training', signedIn, async (req, res) => {
  const me = await meRow(req.user.id);
  const on = today();
  const all = await many(`SELECT ${LESSON_COLS} FROM training_lessons WHERE status='Published' AND month <= $1 ORDER BY month DESC, id DESC`, [on.slice(0, 7)]);
  const done = await many(`SELECT * FROM training_completions WHERE employee_id=$1`, [me.id]);
  const byId = new Map(done.map(d => [d.lesson_id, d]));
  const mine = all.filter(t => inAud(t, me) || byId.has(t.id)).map(t => shapeCard(t, byId.get(t.id), on));
  const rf = await liveRaffle();
  let raffle = null;
  if (rf) {
    const n = (await one(`SELECT COALESCE(sum(entries),0)::int AS n FROM training_completions WHERE employee_id=$1 AND (at AT TIME ZONE 'America/Chicago')::date BETWEEN $2 AND $3`, [me.id, rf.start_date, rf.end_date])).n;
    raffle = { ...rf, mine: n };
  }
  res.json({ lessons: mine, points: done.reduce((a, d) => a + Number(d.points), 0), raffle, today: on });
});

async function lessonFor(req, { admin = false } = {}) {
  const id = int(req.params.id, 'id', { min: 1 });
  const t = await one(`SELECT ${LESSON_COLS} FROM training_lessons WHERE id=$1`, [id]);
  if (!t) throw new Bad('That lesson was not found.', 404);
  if (admin) return t;
  if (canReview(req.user)) return t; // admins and Compliance can preview any lesson
  const me = await meRow(req.user.id);
  const mine = await one('SELECT 1 FROM training_completions WHERE lesson_id=$1 AND employee_id=$2', [id, me.id]);
  if (t.status !== 'Published' || t.month > today().slice(0, 7) || (!inAud(t, me) && !mine)) throw new Bad('That lesson was not found.', 404);
  return t;
}
r.get('/training/:id', signedIn, async (req, res) => {
  const t = await lessonFor(req);
  const faq = await many(`SELECT f.q, f.a, e.first_name || ' ' || left(e.last_name,1) || '.' AS by FROM training_faq f LEFT JOIN employees e ON e.id=f.employee_id WHERE f.lesson_id=$1 ORDER BY f.at`, [t.id]);
  const mine = await one('SELECT to_char(date,\'YYYY-MM-DD\') AS date, score, tries, points, entries FROM training_completions WHERE lesson_id=$1 AND employee_id=$2', [t.id, req.user.id]);
  const tries = (await one('SELECT count(*)::int AS n FROM training_attempts WHERE lesson_id=$1 AND employee_id=$2', [t.id, req.user.id])).n;
  res.json({ lesson: { id: t.id, title: t.title, product: t.product, type: t.type, month: t.month, due: t.due, pts: Number(t.pts), pass: t.pass, raffle: t.raffle, bonus: t.bonus,
    ask: t.ask, mins: t.mins, state: stateOf(t), cards: t.cards, facts: isProd(t) ? { ...blankFacts(), ...t.facts } : null, quiz: t.quiz.map(publicQuestion),
    faq: faq.filter(f => f.a).map(f => ({ q: f.q, a: f.a, by: f.by })), waiting: faq.filter(f => !f.a).length },
  done: mine ? { ...mine, points: Number(mine.points) } : null, tries, preview: canReview(req.user) });
});
r.post('/training/:id/check', signedIn, async (req, res) => {
  const t = await lessonFor(req);
  const qi = int(req.body.qi, 'Question', { min: 0, max: t.quiz.length - 1 });
  const qq = t.quiz[qi];
  res.json({ right: isRight(qq, req.body.v), ...reveal(qq) });
});
r.post('/training/:id/submit', signedIn, async (req, res) => {
  const t = await lessonFor(req);
  const ans = req.body.answers && typeof req.body.answers === 'object' ? req.body.answers : {};
  const right = t.quiz.filter((qq, i) => isRight(qq, ans[i])).length;
  const score = t.quiz.length ? Math.round(right / t.quiz.length * 100) : 0;
  const pass = score >= t.pass;
  const on = today();
  const out = await tx(async c => {
    await c.query('SELECT pg_advisory_xact_lock(91, $1)', [req.user.id]);
    await c.query('INSERT INTO training_attempts (lesson_id, employee_id, score, passed) VALUES ($1,$2,$3,$4)', [t.id, req.user.id, score, pass]);
    const tries = (await c.query('SELECT count(*)::int AS n FROM training_attempts WHERE lesson_id=$1 AND employee_id=$2', [t.id, req.user.id])).rows[0].n;
    const had = (await c.query('SELECT 1 FROM training_completions WHERE lesson_id=$1 AND employee_id=$2', [t.id, req.user.id])).rows[0];
    let award = false; let points = 0; let entries = 0;
    const perfect = score === 100 && tries === 1;
    if (pass && !had) {
      if (isOpen(t, on)) { award = true; points = Number(t.pts); entries = t.raffle ? (perfect && t.bonus ? 2 : 1) : 0; }
      await c.query(`INSERT INTO training_completions (lesson_id, employee_id, date, score, tries, points, entries) VALUES ($1,$2,$3,$4,$5,$6,$7)`, [t.id, req.user.id, on, score, tries, points, entries]);
    }
    return { tries, award, points, entries, perfect, already: !!had };
  });
  const missed = t.quiz.map((qq, i) => [qq, i]).filter(([qq, i]) => !isRight(qq, ans[i]))
    .map(([qq, i]) => ({ qi: i, q: qq.q, kind: qq.kind || 'mc', picked: pickedText(qq, ans[i]), right: rightText(qq), why: qq.why || '' }));
  res.json({ score, pass, right, total: t.quiz.length, missed, late: pass && !out.already && !out.award, ...out });
});
r.post('/training/:id/ask', signedIn, async (req, res) => {
  const t = await lessonFor(req);
  if (!t.ask) throw new Bad('Questions are turned off for this lesson.');
  const text = str(req.body.q, 'Question', { max: 600 });
  await q('INSERT INTO training_faq (lesson_id, employee_id, q) VALUES ($1,$2,$3)', [t.id, req.user.id, text]);
  const admins = (await many(`SELECT id FROM employees WHERE active AND 'admin' = ANY(roles)`)).map(x => x.id);
  await notify(admins, { title: 'Training question: ' + t.title, body: text.slice(0, 120), url: `/#/admin/training/${t.id}`, text: false });
  res.json({ ok: true });
});
r.get('/training/images/:id', signedIn, async (req, res) => {
  const im = await one('SELECT data FROM training_images WHERE id=$1', [int(req.params.id, 'id', { min: 1 })]);
  if (!im) return res.status(404).end();
  res.set('Cache-Control', 'private, max-age=86400').type('image/jpeg').send(im.data);
});

// ================= admin =================
async function rosterFor(t) {
  const ppl = await many(ROSTER);
  return ppl.filter(p => inAud(t, p));
}
async function audiences() {
  const [m, d] = await Promise.all([many('SELECT id, name FROM markets ORDER BY id'), many('SELECT id, name FROM departments ORDER BY name')]);
  return [['All', 'Everyone'], ...m.map(x => ['m:' + x.id, x.name]), ...d.map(x => ['d:' + x.id, x.name])];
}
r.get('/admin/training', review, async (req, res) => {
  const on = today();
  const ls = await many(`SELECT ${LESSON_COLS} FROM training_lessons ORDER BY month DESC, id DESC`);
  const ppl = await many(ROSTER);
  const done = await many(`SELECT c.lesson_id, c.employee_id FROM training_completions c`);
  const faq = await many(`SELECT lesson_id, count(*)::int AS n FROM training_faq WHERE a='' GROUP BY lesson_id`);
  const ids = new Set(ppl.map(p => p.id));
  const aud = await audiences();
  res.json({ today: on, audiences: aud, types: TYPES, raffle: await liveRaffle(), lessons: ls.map(t => {
    const ro = t.status === 'Published' ? ppl.filter(p => inAud(t, p)) : [];
    const rs = new Set(ro.map(p => p.id));
    return { id: t.id, title: t.title, product: t.product, type: t.type, month: t.month, due: t.due, aud: t.aud, audName: (aud.find(a => a[0] === t.aud) || [0, t.aud])[1],
      pts: Number(t.pts), raffle: t.raffle, cards: t.cards.length, questions: t.quiz.length, state: stateOf(t, on), cr: t.cr,
      factsMissing: isProd(t) ? factsMissing(t.facts).length : 0, roster: ro.length,
      done: done.filter(d => d.lesson_id === t.id && rs.has(d.employee_id) && ids.has(d.employee_id)).length,
      questionsWaiting: (faq.find(f => f.lesson_id === t.id) || { n: 0 }).n };
  }) });
});
function readImgId(v) { if (v === null || v === undefined || v === '') return null; return int(v, 'Picture', { min: 1 }); }
function readQuestion(x, i) {
  const n = `Question ${i + 1}`;
  const kind = oneOf(x.kind || 'mc', `${n} type`, KINDS);
  const qq = { kind, q: str(x.q, n, { max: 600, required: false }) || '', why: str(x.why, `${n} explanation`, { max: 600, required: false }) || '' };
  if (kind === 'mc' || kind === 'scen') {
    const c = (Array.isArray(x.c) ? x.c : []).map(v => String(v || '').trim().slice(0, 300));
    qq.c = c.length ? c.slice(0, 6) : ['', '', '', ''];
    qq.a = Math.max(0, Math.min(qq.c.length - 1, Number(x.a) || 0));
    if (kind === 'scen') qq.notes = qq.c.map((_, ci) => String((x.notes || [])[ci] || '').slice(0, 600));
  } else if (kind === 'tap') {
    qq.img = readImgId(x.img); qq.alt = String(x.alt || '').slice(0, 200);
    const b = x.box || {}; const cl = (v, d) => Math.max(0, Math.min(100, Number.isFinite(Number(v)) ? Number(v) : d));
    qq.box = { x: cl(b.x, 30), y: cl(b.y, 40), w: cl(b.w, 40), h: cl(b.h, 12) };
  } else {
    qq.pairs = (Array.isArray(x.pairs) ? x.pairs : []).slice(0, 6).map(p => [String((p || [])[0] || '').slice(0, 200), String((p || [])[1] || '').slice(0, 200)]);
    if (qq.pairs.length < 2) qq.pairs = [['', ''], ['', '']];
  }
  return qq;
}
// What still has to be filled in before the lesson can go live.
function publishProblems(d) {
  const p = [];
  if (!d.cards.some(c => c.t)) p.push('at least one lesson card');
  d.cards.forEach((c, i) => { if (!c.h || !c.t) p.push(`card ${i + 1} heading and text`); });
  if (!d.quiz.length) p.push('at least one quiz question');
  d.quiz.forEach((qq, i) => {
    const n = `question ${i + 1}`;
    if (!qq.q) p.push(`${n} text`);
    if ((qq.kind === 'mc' || qq.kind === 'scen') && (qq.c.length < 2 || qq.c.some(c => !c))) p.push(`${n} answers`);
    if (qq.kind === 'tap' && !qq.img) p.push(`${n} screenshot`);
    if (qq.kind === 'match' && qq.pairs.some(x => !x[0] || !x[1])) p.push(`${n} pairs`);
  });
  if (!d.cr) p.push('Compliance review');
  if (isProd(d)) p.push(...factsMissing(d.facts));
  return p;
}
function readLesson(b) {
  const d = {};
  d.title = str(b.title, 'Lesson title', { max: 120 });
  d.product = str(b.product, 'Product', { max: 120, required: false }) || '';
  d.type = oneOf(b.type || TYPES[0], 'Type', TYPES);
  d.month = String(b.month || '');
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(d.month)) throw new Bad('Pick the month it goes live.');
  d.due = b.due ? isoDate(b.due, 'Due date') : monthEnd(d.month);
  if (d.due < d.month + '-01') throw new Bad('The due date has to be on or after the day it goes live.');
  d.aud = String(b.aud || 'All');
  if (!/^(All|[md]:\d+)$/.test(d.aud)) throw new Bad('Pick who takes it.');
  d.pts = Number(b.pts); if (!Number.isFinite(d.pts) || d.pts < 0 || d.pts > 50) throw new Bad('Points for passing must be between 0 and 50.');
  d.pass = int(b.pass, 'Score to pass', { min: 1, max: 100 });
  d.raffle = !!b.raffle; d.bonus = b.bonus !== false; d.ask = b.ask !== false;
  d.cards = (Array.isArray(b.cards) ? b.cards : []).slice(0, 12).map((c, i) => ({ h: str(c.h, `Card ${i + 1} heading`, { max: 120, required: false }) || '',
    t: str(c.t, `Card ${i + 1} text`, { max: 1200, required: false }) || '', img: readImgId(c.img), alt: String(c.alt || '').slice(0, 200) }));
  d.quiz = (Array.isArray(b.quiz) ? b.quiz : []).slice(0, 20).map(readQuestion);
  const f = b.facts || {};
  const s = (v, max = 200) => String(v || '').trim().slice(0, max);
  d.facts = { who: ['', 'Personal', 'Business', 'Both'].includes(f.who) ? f.who : '', whoNote: s(f.whoNote, 300),
    where: (Array.isArray(f.where) ? f.where : []).map(x => s(x, 80)).filter(Boolean).slice(0, 8),
    cust: { d: s((f.cust || {}).d), ph: s((f.cust || {}).ph, 30) }, emp: { d: s((f.emp || {}).d), ph: s((f.emp || {}).ph, 30) },
    login: f.login === true || f.login === false ? f.login : null, reset: { d: s((f.reset || {}).d), ph: s((f.reset || {}).ph, 30) }, code: s(f.code, 12) };
  d.rem = (Array.isArray(b.rem) ? b.rem : REMDEF()).slice(0, 8).map(x => ({ w: oneOf(x.w, 'Reminder', ['publish', 'before', 'due', 'after']), n: x.w === 'before' || x.w === 'after' ? int(x.n, 'Reminder days', { min: 1, max: 30 }) : 0 }));
  d.mins = Math.max(3, Math.min(30, d.cards.length + d.quiz.length));
  return d;
}
async function saveLesson(req, id) {
  const d = readLesson(req.body);
  const want = oneOf(req.body.status || 'Draft', 'Status', ['Draft', 'Published']);
  const cur = id ? await one('SELECT cr, cr_by, cr_at, status, published_at FROM training_lessons WHERE id=$1', [id]) : null;
  if (id && !cur) throw new Bad('That lesson was not found.', 404);
  // The Compliance box: any edit to a reviewed lesson keeps the review only if the box stays checked.
  d.cr = !!req.body.cr;
  const crChanged = !cur || cur.cr !== d.cr;
  if (want === 'Published') { const pr = publishProblems(d); if (pr.length) throw new Bad('Before publishing, add: ' + pr.join(', ') + '.'); }
  const vals = [d.title, d.product, d.type, d.month, d.due, d.aud, d.pts, d.pass, d.raffle, d.bonus, d.ask, d.mins, JSON.stringify(d.cards), JSON.stringify(d.quiz), JSON.stringify(d.facts), JSON.stringify(d.rem), d.cr, want];
  let row;
  if (id) {
    row = await one(`UPDATE training_lessons SET title=$1, product=$2, type=$3, month=$4, due=$5, aud=$6, pts=$7, pass=$8, raffle=$9, bonus=$10, ask=$11, mins=$12, cards=$13, quiz=$14, facts=$15, rem=$16,
      cr=$17, status=$18, cr_by=CASE WHEN $20 THEN (CASE WHEN $17 THEN $19::int ELSE NULL END) ELSE cr_by END, cr_at=CASE WHEN $20 THEN (CASE WHEN $17 THEN now() ELSE NULL END) ELSE cr_at END,
      published_at=CASE WHEN $18='Published' THEN COALESCE(published_at, now()) ELSE published_at END, updated_at=now() WHERE id=$21 RETURNING id`, [...vals, req.user.id, crChanged, id]);
  } else {
    row = await one(`INSERT INTO training_lessons (title, product, type, month, due, aud, pts, pass, raffle, bonus, ask, mins, cards, quiz, facts, rem, cr, status, cr_by, cr_at, published_at, created_by)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18, CASE WHEN $17 THEN $19::int END, CASE WHEN $17 THEN now() END, CASE WHEN $18='Published' THEN now() END, $19) RETURNING id`, [...vals, req.user.id]);
  }
  await audit(req.user.id, id ? 'training.update' : 'training.create', 'training_lessons:' + row.id, { title: d.title, status: want, cr: d.cr });
  return { id: row.id, state: stateOf({ ...d, status: want }) };
}
r.post('/admin/training', manage, async (req, res) => res.json(await saveLesson(req, null)));
r.put('/admin/training/:id', manage, async (req, res) => res.json(await saveLesson(req, int(req.params.id, 'id', { min: 1 }))));
r.delete('/admin/training/:id', manage, async (req, res) => {
  const id = int(req.params.id, 'id', { min: 1 });
  const n = (await one('SELECT count(*)::int AS n FROM training_completions WHERE lesson_id=$1', [id])).n;
  if (n) throw new Bad('People have already finished this lesson, so it can’t be deleted. Leave it closed instead.');
  await q('DELETE FROM training_lessons WHERE id=$1', [id]);
  await audit(req.user.id, 'training.delete', 'training_lessons:' + id, {});
  res.json({ ok: true });
});
// Compliance marks a lesson reviewed (or takes the review back) without editing it.
r.post('/admin/training/:id/review', review, async (req, res) => {
  const id = int(req.params.id, 'id', { min: 1 });
  const ok = !!req.body.cr;
  const t = await one(`SELECT status FROM training_lessons WHERE id=$1`, [id]);
  if (!t) throw new Bad('That lesson was not found.', 404);
  if (!ok && t.status === 'Published') throw new Bad('This lesson is published. Ask an Administrator to move it back to a draft first.');
  await q(`UPDATE training_lessons SET cr=$2, cr_by=CASE WHEN $2 THEN $3::int END, cr_at=CASE WHEN $2 THEN now() END WHERE id=$1`, [id, ok, req.user.id]);
  await audit(req.user.id, ok ? 'training.reviewed' : 'training.unreviewed', 'training_lessons:' + id, {});
  res.json({ ok: true });
});
r.post('/admin/training/:id/faq/:fid', manage, async (req, res) => {
  const id = int(req.params.id, 'id', { min: 1 });
  const a = str(req.body.a, 'Answer', { max: 1200, required: false }) || '';
  const f = await one(`UPDATE training_faq SET a=$3, answered_by=$4, answered_at=now() WHERE id=$2 AND lesson_id=$1 RETURNING employee_id, q`, [id, int(req.params.fid, 'id', { min: 1 }), a, req.user.id]);
  if (!f) throw new Bad('That question was not found.', 404);
  if (a && f.employee_id) await notify([f.employee_id], { title: 'Your training question was answered', body: f.q.slice(0, 100), url: `/#/training/${id}`, text: false });
  res.json({ ok: true });
});
r.post('/admin/training/images', manage, async (req, res) => {
  const m = /^data:image\/jpeg;base64,([A-Za-z0-9+/=]+)$/.exec(String(req.body.data || ''));
  if (!m) throw new Bad('The picture could not be read. Try a different picture.');
  const buf = Buffer.from(m[1], 'base64');
  if (!(buf[0] === 0xff && buf[1] === 0xd8)) throw new Bad('The picture could not be read. Try a different picture.');
  if (buf.length > 1200 * 1024) throw new Bad('The picture is too large.');
  const row = await one('INSERT INTO training_images (data, created_by) VALUES ($1,$2) RETURNING id', [buf, req.user.id]);
  res.json({ id: row.id });
});

// ---------- People, Reports, Reminders ----------
async function grid(marketId) {
  const on = today();
  const L = (await many(`SELECT ${LESSON_COLS} FROM training_lessons WHERE status='Published' AND month <= $1 ORDER BY month DESC, id DESC`, [on.slice(0, 7)]))
    .sort((a, b) => (isOpen(b, on) - isOpen(a, on)) || b.month.localeCompare(a.month));
  let ppl = await many(ROSTER + ' ORDER BY e.last_name, e.first_name');
  if (marketId) ppl = ppl.filter(p => p.market_id === marketId);
  const done = await many(`SELECT lesson_id, employee_id, to_char(date,'YYYY-MM-DD') AS date, score, tries FROM training_completions`);
  const dm = new Map(done.map(d => [d.lesson_id + ':' + d.employee_id, d]));
  const last = new Map((await many(`SELECT x.id, max(l.at) AS at FROM training_remind_log l, unnest(l.employee_ids) AS x(id) GROUP BY x.id`)).map(x => [x.id, x.at]));
  return { on, L, ppl, cell: (t, p) => (!inAud(t, p) ? null : dm.get(t.id + ':' + p.id) || false), last };
}
const cellState = (t, c, on) => (c === null ? 'na' : c ? 'done' : ymd(t.due) < on ? 'late' : 'open');
r.get('/admin/training/people', manage, async (req, res) => {
  const mk = req.query.market ? int(req.query.market, 'market', { min: 1 }) : null;
  const g = await grid(mk);
  const L = g.L.slice(0, 5);
  const rows = g.ppl.map(p => {
    const cells = L.map(t => { const c = g.cell(t, p); return { s: cellState(t, c, g.on), date: c ? c.date : null, score: c ? c.score : null }; });
    return { id: p.id, name: p.first_name + ' ' + p.last_name, branch: p.branch, department: p.department, manager: p.manager_name, market: p.market, cells,
      open: L.filter((t, i) => cells[i].s === 'open' && isOpen(t, g.on)).length, late: cells.filter(c => c.s === 'late').length, reminded: g.last.get(p.id) || null };
  });
  res.json({ lessons: L.map(t => ({ id: t.id, title: t.title, due: t.due, state: stateOf(t, g.on) })), rows, markets: await many('SELECT id, name FROM markets ORDER BY id') });
});
r.get('/admin/training/report/:id', manage, async (req, res) => {
  const t = await lessonFor(req, { admin: true });
  const ro = await rosterFor(t);
  const done = await many(`SELECT employee_id, score, tries, points, entries FROM training_completions WHERE lesson_id=$1`, [t.id]);
  const dm = new Map(done.map(d => [d.employee_id, d]));
  const dn = ro.filter(p => dm.has(p.id));
  const grp = k => { const g = {}; ro.forEach(p => { const v = p[k] || 'Not set'; g[v] = g[v] || [0, 0]; g[v][1]++; if (dm.has(p.id)) g[v][0]++; }); return Object.entries(g).sort((a, b) => b[1][0] / b[1][1] - a[1][0] / a[1][1]); };
  res.json({ lesson: { id: t.id, title: t.title, month: t.month, due: t.due, state: stateOf(t), pts: Number(t.pts), raffle: t.raffle },
    roster: ro.length, done: dn.length, firstTry: dn.filter(p => dm.get(p.id).tries === 1).length,
    points: done.reduce((a, d) => a + Number(d.points), 0), entries: done.reduce((a, d) => a + d.entries, 0),
    byMarket: grp('market'), byDept: grp('department'),
    left: ro.filter(p => !dm.has(p.id)).map(p => ({ id: p.id, name: p.first_name + ' ' + p.last_name, branch: p.branch })) });
});
r.get('/admin/training/export.csv', manage, async (req, res) => {
  const g = await grid(null);
  const L = g.L;
  const head = ['Employee', 'Employee ID', 'Market', 'Branch', 'Department', 'Manager'].concat(L.flatMap(t => [t.title + ' status', t.title + ' date', t.title + ' score']));
  const lab = { na: 'Not assigned', done: 'Complete', late: 'Overdue', open: 'Not done' };
  const rows = g.ppl.map(p => [p.first_name + ' ' + p.last_name, p.emp_no, p.market, p.branch || '', p.department || '', p.manager_name || '']
    .concat(L.flatMap(t => { const c = g.cell(t, p); return [lab[cellState(t, c, g.on)], c ? c.date : '', c ? c.score + '%' : '']; })));
  res.type('text/csv').set('Content-Disposition', `attachment; filename="training-report-${g.on}.csv"`).send(toCsv(head, rows));
});
// Send a reminder now to the people picked on the People tab (only about lessons they still have open).
r.post('/admin/training/remind', manage, async (req, res) => {
  const ids = [...new Set((Array.isArray(req.body.ids) ? req.body.ids : []).map(Number).filter(n => n > 0))].slice(0, 2000);
  if (!ids.length) throw new Bad('Pick at least one person.');
  const msg = str(req.body.msg, 'Message', { max: 400 });
  const g = await grid(null);
  const open = g.L.filter(t => isOpen(t, g.on));
  let n = 0;
  for (const p of g.ppl.filter(x => ids.includes(x.id))) {
    const mine = open.filter(t => g.cell(t, p) === false);
    if (!mine.length) continue;
    const due = mine.map(t => t.due).sort()[0];
    const body = msg.replace(/\{name\}/g, p.first_name).replace(/\{lessons\}/g, mine.map(t => t.title).join(', '))
      .replace(/\{due\}/g, new Date(due + 'T12:00:00Z').toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' }));
    await notify([p.id], { title: 'Training reminder', body });
    n++;
  }
  if (n) await q('INSERT INTO training_remind_log (what, employee_ids, by_id) VALUES ($1,$2,$3)', ['Manual reminder', ids, req.user.id]);
  res.json({ sent: n });
});
function remDate(t, x) {
  const due = ymd(t.due);
  if (x.w === 'publish') return t.month + '-01';
  if (x.w === 'due') return due;
  return SW.addDays(due, x.w === 'before' ? -x.n : x.n);
}
const remWhat = x => (x.w === 'publish' ? 'Lesson is live' : x.w === 'due' ? 'Due today' : x.w === 'before' ? `Due in ${x.n} day${x.n === 1 ? '' : 's'}` : `${x.n} day${x.n === 1 ? '' : 's'} overdue`);
r.get('/admin/training/reminders', manage, async (req, res) => {
  const on = today();
  const ls = await many(`SELECT ${LESSON_COLS} FROM training_lessons WHERE status='Published' AND due >= $1::date - 31`, [on]);
  const sent = new Set((await many(`SELECT dedupe_key FROM push_log WHERE dedupe_key LIKE 'trrem:%'`)).map(x => x.dedupe_key));
  const up = [];
  for (const t of ls) (t.rem.length ? t.rem : REMDEF()).forEach((x, i) => {
    const d = remDate(t, x);
    if (d >= on && !sent.has(`trrem:${t.id}:${i}:${d}`)) up.push({ lesson: t.title, lessonId: t.id, date: d, what: remWhat(x) });
  });
  up.sort((a, b) => a.date.localeCompare(b.date));
  const log = await many(`SELECT l.at, l.what, cardinality(l.employee_ids) AS n, t.title AS lesson, e.first_name || ' ' || e.last_name AS by
    FROM training_remind_log l LEFT JOIN training_lessons t ON t.id=l.lesson_id LEFT JOIN employees e ON e.id=l.by_id ORDER BY l.at DESC LIMIT 50`);
  res.json({ upcoming: up.slice(0, 40), log });
});

// Keep after the fixed /admin/training/... paths above.
r.get('/admin/training/:id', review, async (req, res) => {
  const t = await lessonFor(req, { admin: true });
  const faq = await many(`SELECT f.id, f.q, f.a, e.first_name || ' ' || e.last_name AS by FROM training_faq f LEFT JOIN employees e ON e.id=f.employee_id WHERE f.lesson_id=$1 ORDER BY f.at`, [t.id]);
  const n = (await one('SELECT count(*)::int AS n FROM training_completions WHERE lesson_id=$1', [t.id])).n;
  res.json({ lesson: { ...t, pts: Number(t.pts), facts: { ...blankFacts(), ...t.facts }, rem: t.rem.length ? t.rem : REMDEF(), state: stateOf(t) }, faq, completions: n,
    audiences: await audiences(), types: TYPES, raffle: await liveRaffle() });
});

// ---------- automatic reminders (worker) ----------
// Each published lesson's schedule, from 9 AM Central on the day, only to people who haven't finished.
async function sendScheduled(now = new Date()) {
  await SW.loadExtra();
  if (!SW.isOpen(now)) return 0;
  const on = today();
  const ls = await many(`SELECT ${LESSON_COLS} FROM training_lessons WHERE status='Published' AND month <= $1 AND due >= $2::date - 31`, [on.slice(0, 7), on]);
  let n = 0;
  for (const t of ls) {
    const rem = t.rem.length ? t.rem : REMDEF();
    for (let i = 0; i < rem.length; i++) {
      const x = rem[i];
      const d = remDate(t, x);
      // Only today's (or, for "goes live", any day while it's still open and nobody was told yet).
      if (!(d === on || (x.w === 'publish' && d < on && ymd(t.due) >= on))) continue;
      if (now < SW.at(on, '09:00')) continue;
      const key = `trrem:${t.id}:${i}:${d}`;
      const ins = await one(`INSERT INTO push_log (dedupe_key, kind, title) VALUES ($1,'training',$2) ON CONFLICT (dedupe_key) DO NOTHING RETURNING id`, [key, t.title]);
      if (!ins) continue;
      const done = new Set((await many('SELECT employee_id FROM training_completions WHERE lesson_id=$1', [t.id])).map(c => c.employee_id));
      const ids = (await many(`SELECT e.id, e.market_id, e.department_id FROM employees e WHERE e.active AND e.username IS NOT NULL`)).filter(p => inAud(t, p) && !done.has(p.id)).map(p => p.id);
      const dueTxt = new Date(ymd(t.due) + 'T12:00:00Z').toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
      const body = x.w === 'publish' ? `New lesson: ${t.title}. About ${t.mins} minutes, due ${dueTxt}.${Number(t.pts) ? ` Pass the quiz for ${Number(t.pts)} point${Number(t.pts) === 1 ? '' : 's'}.` : ''}`
        : x.w === 'after' ? `${t.title} was due ${dueTxt}. You can still finish it in the app.` : `${t.title} is due ${x.w === 'due' ? 'today' : dueTxt}. It takes about ${t.mins} minutes.`;
      await notify(ids, { title: x.w === 'publish' ? 'Training' : 'Training reminder', body, url: `/#/training/${t.id}`, key });
      await q('INSERT INTO training_remind_log (lesson_id, what, employee_ids) VALUES ($1,$2,$3)', [t.id, 'Automatic: ' + remWhat(x), ids]);
      n += ids.length;
    }
  }
  return n;
}
async function tick() { await sendScheduled(); }

module.exports = { name, migrate, router: r, perms, tick, sendScheduled, isRight, matchKey, factsMissing, stateOf };
