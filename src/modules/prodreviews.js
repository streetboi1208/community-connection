'use strict';
// Product Reviews (Eddie, Dec 17 2026): the product questionnaires that keep the Product Book current, on a schedule.
//   - The questions are the CNB Product Questions library (data/product-questions.json): 7 clusters (Online banking,
//     Cards, Wires and ACH, Accounts, Loans, Business tools, Branch and FAQ), 21 areas, about 650 questions written the way
//     a customer or a new employee would ask them. Hints and sources in the file are drafts to confirm, not answers.
//   - A review is one area for one owner (usually the department supervisor) with a due date. Each cluster has an approver
//     who signs off. The owner can't approve their own review.
//   - Status bands by due date: Upcoming, 30 days out, 15 days out, 5 days out, Off track (15 days or less and under half
//     answered), Late (past due and not approved), Done.
//   - Automatic notices: when a review opens, then 30, 15 and 5 days out, then weekly while late. The owner gets them
//     (the approver once it's sent for sign-off); the approver is copied from 15 days out; everyone on the copy list
//     (Eddie, as product development officer) is copied on every one. Bell inbox right away; email through the bank's
//     email setup (src/mail.js): work email only, nothing leaves until MAIL_LIVE is on, 8 AM to 5 PM business days.
//     One notice per review, step and due date, so moving the due date starts the steps fresh, and a review created
//     late gets only its most urgent notice (no pile of catch-up emails).
//   - Who manages (calendar, schedule, owners, copy list): Administrators and people they add. Owners and approvers see
//     their own reviews. Every change is in the audit log (prodreview.*).
const fs = require('fs');
const path = require('path');
const express = require('express');
const { q, one, many, tx, audit, setting } = require('../db');
const { Bad, int, str, isoDate, today } = require('../util');

const name = 'prodreviews';
const LIB_FILE = path.join(__dirname, '..', '..', 'data', 'product-questions.json');
let LIB = null;
function lib() {
  if (LIB) return LIB;
  const d = JSON.parse(fs.readFileSync(LIB_FILE, 'utf8'));
  const areaName = Object.fromEntries(d.areas);
  const clusterOf = {};
  d.groups.forEach(([g, keys]) => keys.forEach(k => { clusterOf[k] = g; }));
  const byArea = {};
  for (const x of d.questions) (byArea[x.a] = byArea[x.a] || []).push(x);
  LIB = { ...d, areaName, clusterOf, byArea, clusterKey: g => g.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') };
  return LIB;
}
const LIMITS = { text: 4000, note: 1000, fu: 1000 };
const BANDS = {
  upcoming: 'Upcoming', d30: '30 days out', d15: '15 days out', d5: '5 days out', off_track: 'Off track', late: 'Late', done: 'Done', cancelled: 'Cancelled'
};
// Notice steps, least to most urgent.
const STEPS = ['open', 'd30', 'd15', 'd5', 'late'];

async function migrate(pool) {
  await pool.query(`CREATE TABLE IF NOT EXISTS prv_managers (
    employee_id int PRIMARY KEY REFERENCES employees(id) ON DELETE CASCADE,
    added_by int REFERENCES employees(id) ON DELETE SET NULL,
    added_at timestamptz NOT NULL DEFAULT now())`);
  await pool.query(`CREATE TABLE IF NOT EXISTS prv_clusters (
    key text PRIMARY KEY,
    name text NOT NULL,
    sort int NOT NULL DEFAULT 0,
    approver_id int REFERENCES employees(id) ON DELETE SET NULL)`);
  await pool.query(`CREATE TABLE IF NOT EXISTS prv_areas (
    key text PRIMARY KEY,
    cluster_key text NOT NULL REFERENCES prv_clusters(key),
    name text NOT NULL,
    sort int NOT NULL DEFAULT 0,
    owner_id int REFERENCES employees(id) ON DELETE SET NULL,
    cadence_months int NOT NULL DEFAULT 12 CHECK (cadence_months IN (0,3,6,12)))`);
  await pool.query(`CREATE TABLE IF NOT EXISTS prv_reviews (
    id serial PRIMARY KEY,
    area_key text NOT NULL REFERENCES prv_areas(key),
    owner_id int REFERENCES employees(id) ON DELETE SET NULL,
    approver_id int REFERENCES employees(id) ON DELETE SET NULL,
    opens_on date NOT NULL,
    due_on date NOT NULL,
    status text NOT NULL DEFAULT 'open' CHECK (status IN ('open','submitted','approved','changes','cancelled')),
    submitted_at timestamptz,
    decided_at timestamptz,
    decided_by int REFERENCES employees(id) ON DELETE SET NULL,
    decision_note text NOT NULL DEFAULT '',
    created_by int REFERENCES employees(id) ON DELETE SET NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    CHECK (opens_on <= due_on))`);
  await pool.query(`CREATE INDEX IF NOT EXISTS prv_reviews_due ON prv_reviews(due_on) WHERE status <> 'cancelled'`);
  await pool.query(`CREATE TABLE IF NOT EXISTS prv_answers (
    review_id int NOT NULL REFERENCES prv_reviews(id) ON DELETE CASCADE,
    qid text NOT NULL,
    choices jsonb NOT NULL DEFAULT '[]',
    text text NOT NULL DEFAULT '',
    to_dept text NOT NULL DEFAULT '',
    follow_up boolean NOT NULL DEFAULT false,
    fu_note text NOT NULL DEFAULT '',
    updated_by int REFERENCES employees(id) ON DELETE SET NULL,
    updated_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (review_id, qid))`);
  await pool.query(`CREATE TABLE IF NOT EXISTS prv_notices (
    review_id int NOT NULL REFERENCES prv_reviews(id) ON DELETE CASCADE,
    kind text NOT NULL,
    due_on date NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    sent boolean NOT NULL DEFAULT true,
    PRIMARY KEY (review_id, kind, due_on))`);
  await pool.query(`CREATE TABLE IF NOT EXISTS prv_mail (
    id bigserial PRIMARY KEY,
    employee_id int NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
    review_id int REFERENCES prv_reviews(id) ON DELETE CASCADE,
    kind text NOT NULL,
    role text NOT NULL,
    subject text NOT NULL,
    body text NOT NULL,
    url text NOT NULL DEFAULT '/#/product-reviews',
    status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','sent','skipped','failed','expired')),
    error text,
    created_at timestamptz NOT NULL DEFAULT now(),
    sent_at timestamptz)`);
  await pool.query(`CREATE INDEX IF NOT EXISTS prv_mail_pending ON prv_mail(id) WHERE status='pending'`);
  await seed(pool);
}

// Clusters and areas come from the question library. New ones are added; names and order follow the file; the people
// picked in the app are never overwritten.
async function seed(pool) {
  const L = lib();
  for (const [i, [g, keys]] of L.groups.entries()) {
    const ck = L.clusterKey(g);
    await pool.query(`INSERT INTO prv_clusters (key, name, sort) VALUES ($1,$2,$3) ON CONFLICT (key) DO UPDATE SET name=EXCLUDED.name, sort=EXCLUDED.sort`, [ck, g, i]);
    for (const k of keys) {
      const sort = L.areas.findIndex(a => a[0] === k);
      await pool.query(`INSERT INTO prv_areas (key, cluster_key, name, sort) VALUES ($1,$2,$3,$4)
        ON CONFLICT (key) DO UPDATE SET cluster_key=EXCLUDED.cluster_key, name=EXCLUDED.name, sort=EXCLUDED.sort`, [k, ck, L.areaName[k], sort]);
    }
  }
  // The product development officer is copied on every notice (Eddie asked). Seeded once with Eddie's account if it exists.
  const done = await pool.query(`SELECT 1 FROM settings WHERE key='prv_copy_ids'`);
  if (!done.rows.length) {
    const e = await pool.query(`SELECT id FROM employees WHERE lower(username) IN ('emontoya','eddie.montoya') AND active ORDER BY id LIMIT 1`);
    await pool.query(`INSERT INTO settings (key, value) VALUES ('prv_copy_ids', $1) ON CONFLICT (key) DO NOTHING`, [JSON.stringify(e.rows.map(x => x.id))]);
  }
}

// ---------- who can do what ----------
const isAdmin = u => (u?.roles || []).includes('admin');
async function canManage(u) {
  if (!u) return false;
  if (isAdmin(u)) return true;
  return !!(await one('SELECT 1 FROM prv_managers WHERE employee_id=$1', [u.id]));
}
async function perms(user) {
  const out = [];
  const mgr = await canManage(user);
  if (mgr) out.push('prv.manage');
  if (mgr || await one(`SELECT 1 FROM prv_reviews WHERE status<>'cancelled' AND (owner_id=$1 OR approver_id=$1) LIMIT 1`, [user.id])) out.push('prv.use');
  return out;
}
async function copyIds() {
  const v = await setting('prv_copy_ids', '[]');
  try { return (Array.isArray(v) ? v : JSON.parse(v)).map(Number).filter(Number.isInteger); } catch { return []; }
}

// ---------- dates and bands ----------
const dayNum = d => Math.round(Date.parse(String(d).slice(0, 10) + 'T00:00:00Z') / 86400000);
const iso = d => (d instanceof Date ? d.toISOString().slice(0, 10) : String(d).slice(0, 10));
const daysLeft = (due, now = today()) => dayNum(due) - dayNum(now);
const addDays = (d, n) => new Date((dayNum(d) + n) * 86400000).toISOString().slice(0, 10);
function addMonths(d, n) {
  const [y, m, dd] = iso(d).split('-').map(Number);
  const t = new Date(Date.UTC(y, m - 1 + n, 1));
  const last = new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth() + 1, 0)).getUTCDate();
  t.setUTCDate(Math.min(dd, last));
  return t.toISOString().slice(0, 10);
}
// Last business day (Mon-Fri, not a bank holiday) of a month.
function lastBusinessDay(y, m) {
  const SW = require('../sendwindow');
  let d = new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
  while (!SW.isBusinessDay(d, [])) d = addDays(d, -1);
  return d;
}
function progress(areaKey, answers) {
  const qs = lib().byArea[areaKey] || [];
  const ids = new Set(qs.map(x => x.id));
  let answered = 0, follow = 0, passed = 0;
  for (const a of answers) {
    if (!ids.has(a.qid)) continue;
    const has = (a.choices && a.choices.length) || (a.text || '').trim() || a.to_dept;
    if (has) answered++;
    if (a.follow_up) follow++;
    if (a.to_dept) passed++;
  }
  return { total: qs.length, answered, follow, passed, pct: qs.length ? answered / qs.length : 0 };
}
function band(r, p, now = today()) {
  if (r.status === 'cancelled') return 'cancelled';
  if (r.status === 'approved') return 'done';
  const d = daysLeft(r.due_on, now);
  if (d < 0) return 'late';
  if (d <= 15 && r.status !== 'submitted' && p && p.pct < 0.5) return 'off_track';
  if (d <= 5) return 'd5';
  if (d <= 15) return 'd15';
  if (d <= 30) return 'd30';
  return 'upcoming';
}
// The checklist shown on every review.
function checklist(r, p, now = today()) {
  const opened = dayNum(r.opens_on) <= dayNum(now);
  return [
    { key: 'open', label: 'Review opened and owner notified', done: opened && !!r.owner_id, note: !r.owner_id ? 'No owner picked yet' : opened ? null : `Opens ${iso(r.opens_on)}` },
    { key: 'answer', label: `Questions answered (${p.answered} of ${p.total})`, done: p.total > 0 && p.answered >= p.total },
    { key: 'follow', label: p.follow ? `Follow-ups cleared (${p.follow} still open)` : 'Follow-ups cleared', done: p.follow === 0 && p.answered > 0 },
    { key: 'submit', label: 'Sent to the approver for sign-off', done: ['submitted', 'approved'].includes(r.status) },
    { key: 'approve', label: 'Approved by the cluster approver', done: r.status === 'approved', note: r.status === 'changes' ? 'Sent back for changes' : null }
  ];
}

const REVIEW_SQL = `SELECT r.*, to_char(r.opens_on,'YYYY-MM-DD') AS opens_on, to_char(r.due_on,'YYYY-MM-DD') AS due_on,
    a.name AS area, a.cluster_key, c.name AS cluster, c.sort AS cluster_sort, a.cadence_months,
    o.first_name || ' ' || o.last_name AS owner, o.title AS owner_title,
    p.first_name || ' ' || p.last_name AS approver, p.title AS approver_title
  FROM prv_reviews r JOIN prv_areas a ON a.key=r.area_key JOIN prv_clusters c ON c.key=a.cluster_key
  LEFT JOIN employees o ON o.id=r.owner_id LEFT JOIN employees p ON p.id=r.approver_id`;
async function shaped(rows, now = today()) {
  if (!rows.length) return [];
  const ans = await many(`SELECT review_id, qid, choices, text, to_dept, follow_up FROM prv_answers WHERE review_id = ANY($1::int[])`, [rows.map(x => x.id)]);
  const by = {};
  for (const a of ans) (by[a.review_id] = by[a.review_id] || []).push(a);
  return rows.map(r => {
    const p = progress(r.area_key, by[r.id] || []);
    return {
      id: r.id, area_key: r.area_key, area: r.area, cluster_key: r.cluster_key, cluster: r.cluster, cluster_sort: r.cluster_sort, owner_id: r.owner_id, owner: r.owner, owner_title: r.owner_title,
      approver_id: r.approver_id, approver: r.approver, approver_title: r.approver_title, opens_on: r.opens_on, due_on: r.due_on, status: r.status,
      submitted_at: r.submitted_at, decided_at: r.decided_at, decision_note: r.decision_note, cadence_months: r.cadence_months,
      days_left: daysLeft(r.due_on, now), band: band(r, p, now), progress: p, checklist: checklist(r, p, now)
    };
  });
}
async function getReview(id) {
  return one(REVIEW_SQL + ' WHERE r.id=$1', [id]);
}

// ---------- notices ----------
const label = r => `${r.area} (${r.cluster})`;
const fmt = d => new Date(iso(d) + 'T12:00:00Z').toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
function noticeText(kind, r, p) {
  const d = daysLeft(r.due_on);
  const when = d < 0 ? `was due ${fmt(r.due_on)} (${-d} day${d === -1 ? '' : 's'} ago)` : `is due ${fmt(r.due_on)}${d === 0 ? ' (today)' : ` (${d} day${d === 1 ? '' : 's'} from now)`}`;
  const prog = `${p.answered} of ${p.total} questions answered${p.follow ? `, ${p.follow} marked for follow-up` : ''}.`;
  if (kind === 'submitted') return { title: `Ready for your sign-off: ${r.area}`, body: `${r.owner || 'The owner'} finished the ${label(r)} product review and sent it to you to approve. It ${when}.` };
  if (kind === 'approved') return { title: `Approved: ${r.area} product review`, body: `${r.approver || 'The approver'} approved the ${label(r)} product review.${r.decision_note ? ` Note: ${r.decision_note}` : ''}` };
  if (kind === 'changes') return { title: `Changes asked: ${r.area} product review`, body: `${r.approver || 'The approver'} sent the ${label(r)} product review back for changes.${r.decision_note ? ` Note: ${r.decision_note}` : ''} It ${when}.` };
  const head = { open: `Time to review: ${r.area}`, d30: `Product review due in ${d} days: ${r.area}`, d15: `Product review due in ${d} days: ${r.area}`, d5: `Product review due in ${d} day${d === 1 ? '' : 's'}: ${r.area}`, late: `Late: ${r.area} product review` }[kind.split('-')[0]];
  const ask = r.status === 'submitted' ? `It is waiting for ${r.approver || 'the approver'} to sign off.` : `Please open it, answer what you can, pass questions to another department where needed, and send it for sign-off.`;
  return { title: head, body: `It's time to review ${label(r)} for the CNB Product Book. The review ${when}. ${prog} ${ask}` };
}
// Who gets a notice: [employee_id, role]. role: owner | approver | copy
function recipients(kind, r, copies) {
  const out = [];
  const add = (id, role) => { if (id && !out.some(x => x[0] === id)) out.push([id, role]); };
  const step = kind.split('-')[0];
  if (kind === 'submitted') add(r.approver_id, 'approver');
  else if (kind === 'approved' || kind === 'changes') add(r.owner_id, 'owner');
  else if (r.status === 'submitted') add(r.approver_id, 'approver');
  else {
    add(r.owner_id, 'owner');
    if (['d15', 'd5', 'late'].includes(step)) add(r.approver_id, 'approver');
  }
  for (const c of copies) add(c, 'copy');
  return out;
}
async function notify(kind, r, p) {
  const copies = await copyIds();
  const who = recipients(kind, r, copies);
  if (!who.length) return 0;
  const t = noticeText(kind, r, p);
  const url = `/#/product-reviews/r/${r.id}`;
  const main = who.filter(x => x[1] !== 'copy').map(x => x[0]);
  // Bell inbox for the people who have to act; the copy list sees it in email and on the tracker.
  if (main.length) { try { await require('./inbox').record(main, { title: t.title, body: t.body, url, tag: `prv:${r.id}:${kind}` }); } catch (e) { console.error('prodreviews inbox:', e.message); } }
  const named = main.length ? (await many(`SELECT first_name || ' ' || last_name AS n FROM employees WHERE id = ANY($1::int[]) ORDER BY id`, [main])).map(x => x.n) : [];
  for (const [id, role] of who) {
    const body = role === 'copy'
      ? `Hi {first_name},\n\nA copy for you as product development officer. ${named.length ? `This went to ${named.join(' and ')}.` : `No owner or approver is picked for this review yet, so it went to no one else.`}\n\n**${t.title}**\n\n${t.body}`
      : `Hi {first_name},\n\n${t.body}\n\nPlease keep customer names, account numbers and the steps we use to check who someone is out of your answers.`;
    await q(`INSERT INTO prv_mail (employee_id, review_id, kind, role, subject, body, url) VALUES ($1,$2,$3,$4,$5,$6,$7)`,
      [id, r.id, kind, role, (role === 'copy' ? 'Copy: ' : '') + t.title.slice(0, 140), body, url]);
  }
  return who.length;
}
// Runs every 5 minutes: the most urgent step each open review has reached, once per review, step and due date.
async function notices(now = today()) {
  const rows = await many(REVIEW_SQL + ` WHERE r.status IN ('open','changes','submitted') AND r.opens_on <= $1::date`, [now]);
  let made = 0;
  for (const r of rows) {
    const ans = await many('SELECT qid, choices, text, to_dept, follow_up FROM prv_answers WHERE review_id=$1', [r.id]);
    const p = progress(r.area_key, ans);
    const d = daysLeft(r.due_on, now);
    let step = d < 0 ? 'late' : d <= 5 ? 'd5' : d <= 15 ? 'd15' : d <= 30 ? 'd30' : 'open';
    // While late, a reminder each week: late-0, late-1, ...
    const kind = step === 'late' ? `late-${Math.floor((-d - 1) / 7)}` : step;
    const ins = await one(`INSERT INTO prv_notices (review_id, kind, due_on) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING RETURNING kind`, [r.id, kind, r.due_on]);
    if (!ins) continue;
    // Earlier steps this review skipped (made late, or due date moved in) are marked as passed, not sent.
    for (const s of STEPS.slice(0, STEPS.indexOf(step))) {
      await q(`INSERT INTO prv_notices (review_id, kind, due_on, sent) VALUES ($1,$2,$3,false) ON CONFLICT DO NOTHING`, [r.id, s === 'late' ? 'late-0' : s, r.due_on]);
    }
    await notify(kind, r, p);
    made++;
  }
  return made;
}

let mailing = false;
async function sendMail(now = new Date()) {
  const M = require('../mail'); const SW = require('../sendwindow');
  const c = M.config();
  // Waiting more than 14 days (email not live yet): dropped rather than sent stale. The bell and the tracker still have it.
  await q(`UPDATE prv_mail SET status='expired' WHERE status='pending' AND created_at < now() - interval '14 days'`);
  if (!c.live || mailing) return 0;
  await SW.loadExtra();
  if (!SW.isOpen(now)) return 0;
  mailing = true; let sent = 0;
  try {
    const rows = await many(`SELECT m.*, e.first_name, e.work_email FROM prv_mail m JOIN employees e ON e.id=m.employee_id AND e.active WHERE m.status='pending' ORDER BY m.id LIMIT 100`);
    for (const m of rows) {
      let addr = null; try { addr = m.work_email ? require('../pii').decrypt(m.work_email) : null; } catch { addr = null; }
      if (!addr || !M.allowed(addr, c.domains)) { await q(`UPDATE prv_mail SET status='skipped', error='No CNB work email' WHERE id=$1`, [m.id]); continue; }
      const base = (process.env.PUBLIC_BASE_URL || '').replace(/\/+$/, '');
      try {
        const msg = M.render({ subject: m.subject, body: m.body, button: { label: 'Open the review', url: base ? base + m.url : null } }, { firstName: m.first_name });
        await M.deliver(addr, msg);
        await q(`UPDATE prv_mail SET status='sent', sent_at=now() WHERE id=$1`, [m.id]); sent++;
      } catch (err) {
        await q(`UPDATE prv_mail SET status='failed', error=$2 WHERE id=$1`, [m.id, String(err.message || err).slice(0, 300)]);
      }
      addr = null;
      await new Promise(r => setTimeout(r, Math.ceil(60000 / c.perMin)));
    }
  } finally { mailing = false; }
  return sent;
}
async function tick() { await notices(); await sendMail(); }

// ---------- API ----------
const r = express.Router();
r.use('/prv', (req, res, next) => {
  if (!req.user) return res.status(401).json({ error: 'Please sign in.' });
  if (req.user.must_change) return res.status(403).json({ error: 'Please set a new password first.', mustChange: true });
  next();
});
const mgrOnly = async (req, res, next) => ((await canManage(req.user)) ? next() : res.status(403).json({ error: 'Only the product review managers can do that.' }));
const person = async (id, what) => {
  if (id == null || id === '') return null;
  const e = await one('SELECT id FROM employees WHERE id=$1 AND active', [int(id, what, { min: 1 })]);
  if (!e) throw new Bad(`Pick a current employee as the ${what}.`);
  return e.id;
};

r.get('/prv/home', async (req, res) => {
  const u = req.user;
  const mgr = await canManage(u);
  const rows = await many(REVIEW_SQL + ` WHERE r.status <> 'cancelled' ${mgr ? '' : 'AND (r.owner_id=$1 OR r.approver_id=$1)'} ORDER BY r.due_on, a.sort`, mgr ? [] : [u.id]);
  if (!mgr && !rows.length) return res.status(403).json({ error: 'You have no product reviews.' });
  const out = { canManage: mgr, isAdmin: isAdmin(u), today: today(), me: u.id, bands: BANDS, reviews: await shaped(rows) };
  if (mgr) {
    out.clusters = await many(`SELECT c.key, c.name, c.sort, c.approver_id, e.first_name || ' ' || e.last_name AS approver FROM prv_clusters c LEFT JOIN employees e ON e.id=c.approver_id ORDER BY c.sort`);
    out.areas = await many(`SELECT a.key, a.name, a.cluster_key, a.sort, a.owner_id, a.cadence_months, e.first_name || ' ' || e.last_name AS owner FROM prv_areas a LEFT JOIN employees e ON e.id=a.owner_id ORDER BY a.sort`);
    for (const a of out.areas) a.questions = (lib().byArea[a.key] || []).length;
    const ids = await copyIds();
    out.copy = ids.length ? await many(`SELECT id, first_name || ' ' || last_name AS name FROM employees WHERE id = ANY($1::int[]) ORDER BY last_name`, [ids]) : [];
    out.managers = await many(`SELECT m.employee_id AS id, e.first_name || ' ' || e.last_name AS name FROM prv_managers m JOIN employees e ON e.id=m.employee_id ORDER BY e.last_name`);
    const M = require('../mail').config();
    out.mail = { live: M.live, configured: M.configured };
  }
  res.json(out);
});

r.get('/prv/people', mgrOnly, async (req, res) => {
  const s = String(req.query.q || '').trim().slice(0, 60);
  if (s.length < 2) return res.json({ people: [] });
  res.json({ people: await many(`SELECT id, first_name || ' ' || last_name AS name, title FROM employees
    WHERE active AND (first_name || ' ' || last_name) ILIKE '%' || $1 || '%' ORDER BY last_name, first_name LIMIT 12`, [s]) });
});

r.put('/prv/clusters/:key', mgrOnly, async (req, res) => {
  const c = await one('SELECT key, name FROM prv_clusters WHERE key=$1', [String(req.params.key)]);
  if (!c) throw new Bad("That cluster wasn't found.", 404);
  const approver = await person(req.body.approver_id, 'approver');
  await q('UPDATE prv_clusters SET approver_id=$2 WHERE key=$1', [c.key, approver]);
  // Open reviews in the cluster that had no approver pick this one up.
  if (approver) await q(`UPDATE prv_reviews r SET approver_id=$2 FROM prv_areas a WHERE a.key=r.area_key AND a.cluster_key=$1 AND r.approver_id IS NULL AND r.status IN ('open','changes') AND r.owner_id IS DISTINCT FROM $2`, [c.key, approver]);
  await audit(req.user.id, 'prodreview.cluster.approver', `prv_cluster:${c.key}`, { approver });
  res.json({ ok: true });
});

r.put('/prv/areas/:key', mgrOnly, async (req, res) => {
  const a = await one('SELECT key FROM prv_areas WHERE key=$1', [String(req.params.key)]);
  if (!a) throw new Bad("That area wasn't found.", 404);
  const owner = await person(req.body.owner_id, 'owner');
  const cad = req.body.cadence_months == null ? null : int(req.body.cadence_months, 'How often', { min: 0, max: 12 });
  if (cad != null && ![0, 3, 6, 12].includes(cad)) throw new Bad('How often must be every 3, 6 or 12 months, or not repeating.');
  await q('UPDATE prv_areas SET owner_id=$2, cadence_months=COALESCE($3, cadence_months) WHERE key=$1', [a.key, owner, cad]);
  if (owner) await q(`UPDATE prv_reviews SET owner_id=$2 WHERE area_key=$1 AND owner_id IS NULL AND status IN ('open','changes') AND approver_id IS DISTINCT FROM $2`, [a.key, owner]);
  await audit(req.user.id, 'prodreview.area.owner', `prv_area:${a.key}`, { owner, cadence_months: cad });
  res.json({ ok: true });
});

async function createReview({ area, due, opens, owner, approver, by }, c) {
  const ar = await one(`SELECT a.key, a.owner_id, c.approver_id FROM prv_areas a JOIN prv_clusters c ON c.key=a.cluster_key WHERE a.key=$1`, [area]);
  if (!ar) throw new Bad("That area wasn't found.", 404);
  const o = owner === undefined ? ar.owner_id : owner;
  const p = approver === undefined ? ar.approver_id : approver;
  if (o && p && o === p) throw new Bad("The owner can't approve their own review. Pick a different approver.");
  const op = opens || addDays(due, -30);
  if (dayNum(op) > dayNum(due)) throw new Bad('The review has to open on or before its due date.');
  const row = (await (c || { query: (s, v) => q(s, v) }).query(`INSERT INTO prv_reviews (area_key, owner_id, approver_id, opens_on, due_on, created_by) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id`, [area, o, p, op, due, by])).rows[0];
  return row.id;
}

r.post('/prv/reviews', mgrOnly, async (req, res) => {
  const b = req.body || {};
  const due = isoDate(b.due_on, 'Due date');
  const opens = isoDate(b.opens_on, 'Opens on', { required: false });
  const owner = b.owner_id === undefined ? undefined : await person(b.owner_id, 'owner');
  const approver = b.approver_id === undefined ? undefined : await person(b.approver_id, 'approver');
  const id = await createReview({ area: String(b.area_key || ''), due, opens, owner, approver, by: req.user.id });
  await audit(req.user.id, 'prodreview.create', `prv_review:${id}`, { area: b.area_key, due });
  res.json({ id });
});

// Plan a year: each cluster gets a month; every area in it is due the last business day of that month and opens 30 days
// before. Areas that already have a review due that year are skipped.
r.post('/prv/plan', mgrOnly, async (req, res) => {
  const b = req.body || {};
  const year = int(b.year, 'Year', { min: 2026, max: 2035 });
  const months = b.months || {};
  const clusters = await many('SELECT key FROM prv_clusters ORDER BY sort');
  let made = 0, skipped = 0;
  await tx(async c => {
    for (const cl of clusters) {
      if (months[cl.key] == null || months[cl.key] === '') continue;
      const m = int(months[cl.key], 'Month', { min: 1, max: 12 });
      const due = lastBusinessDay(year, m);
      const areas = (await c.query('SELECT key FROM prv_areas WHERE cluster_key=$1 ORDER BY sort', [cl.key])).rows;
      for (const a of areas) {
        const has = (await c.query(`SELECT 1 FROM prv_reviews WHERE area_key=$1 AND status<>'cancelled' AND extract(year FROM due_on)=$2`, [a.key, year])).rows[0];
        if (has) { skipped++; continue; }
        try { await createReview({ area: a.key, due, by: req.user.id }, c); made++; } catch (e) { if (e instanceof Bad) skipped++; else throw e; }
      }
    }
  });
  await audit(req.user.id, 'prodreview.plan', `prv_year:${year}`, { months, made, skipped });
  res.json({ made, skipped });
});

const loadReview = async (req, res, next) => {
  if (!/^\d+$/.test(req.params.id)) return next('route');
  const rv = await getReview(Number(req.params.id));
  if (!rv || rv.status === 'cancelled') return res.status(404).json({ error: "That review wasn't found." });
  req.mgr = await canManage(req.user);
  req.isOwner = rv.owner_id === req.user.id;
  req.isApprover = rv.approver_id === req.user.id;
  if (!req.mgr && !req.isOwner && !req.isApprover) return res.status(404).json({ error: "That review wasn't found." });
  req.rv = rv; next();
};

r.get('/prv/reviews/:id', loadReview, async (req, res) => {
  const rv = req.rv;
  const [s] = await shaped([rv]);
  const ans = await many(`SELECT a.qid, a.choices, a.text, a.to_dept, a.follow_up, a.fu_note, a.updated_at, e.first_name || ' ' || e.last_name AS by
    FROM prv_answers a LEFT JOIN employees e ON e.id=a.updated_by WHERE a.review_id=$1`, [rv.id]);
  const L = lib();
  const editable = (req.isOwner || req.mgr) && ['open', 'changes'].includes(rv.status);
  const history = await many(`SELECT m.kind, m.role, m.status, m.created_at, m.sent_at, e.first_name || ' ' || e.last_name AS who FROM prv_mail m JOIN employees e ON e.id=m.employee_id WHERE m.review_id=$1 ORDER BY m.id DESC LIMIT 60`, [rv.id]);
  res.json({
    review: s, questions: L.byArea[rv.area_key] || [], depts: L.depts, answers: Object.fromEntries(ans.map(a => [a.qid, a])),
    can: { edit: editable, submit: editable, decide: (req.isApprover || (req.mgr && !req.isOwner)) && rv.status === 'submitted', manage: req.mgr },
    history: req.mgr ? history : []
  });
});

r.put('/prv/reviews/:id', loadReview, mgrOnly, async (req, res) => {
  const rv = req.rv; const b = req.body || {};
  const due = b.due_on ? isoDate(b.due_on, 'Due date') : rv.due_on;
  const opens = b.opens_on ? isoDate(b.opens_on, 'Opens on') : rv.opens_on;
  const owner = b.owner_id === undefined ? rv.owner_id : await person(b.owner_id, 'owner');
  const approver = b.approver_id === undefined ? rv.approver_id : await person(b.approver_id, 'approver');
  if (owner && approver && owner === approver) throw new Bad("The owner can't approve their own review. Pick a different approver.");
  if (dayNum(opens) > dayNum(due)) throw new Bad('The review has to open on or before its due date.');
  await q('UPDATE prv_reviews SET due_on=$2, opens_on=$3, owner_id=$4, approver_id=$5 WHERE id=$1', [rv.id, due, opens, owner, approver]);
  await audit(req.user.id, 'prodreview.update', `prv_review:${rv.id}`, { due, opens, owner, approver });
  res.json({ ok: true });
});

r.delete('/prv/reviews/:id', loadReview, mgrOnly, async (req, res) => {
  await q(`UPDATE prv_reviews SET status='cancelled' WHERE id=$1`, [req.rv.id]);
  await q(`UPDATE prv_mail SET status='expired', error='Review cancelled' WHERE review_id=$1 AND status='pending'`, [req.rv.id]);
  await audit(req.user.id, 'prodreview.cancel', `prv_review:${req.rv.id}`, { area: req.rv.area_key });
  res.json({ ok: true });
});

// Customer details never belong in an answer.
const SECRET = /\b\d{3}-\d{2}-\d{4}\b|\b\d{9,}\b/;
r.put('/prv/reviews/:id/answers/:qid', loadReview, async (req, res) => {
  const rv = req.rv;
  if (!(req.isOwner || req.mgr) || !['open', 'changes'].includes(rv.status)) throw new Bad(rv.status === 'submitted' ? 'This review was sent for sign-off, so answers are locked.' : rv.status === 'approved' ? 'This review is approved, so answers are locked.' : 'Only the owner can answer.', 403);
  const qx = (lib().byArea[rv.area_key] || []).find(x => x.id === req.params.qid);
  if (!qx) throw new Bad("That question isn't part of this review.", 404);
  const b = req.body || {};
  const choices = Array.isArray(b.c) ? [...new Set(b.c.map(String))].filter(c => qx.c.includes(c)) : [];
  if (!qx.n && choices.length > 1) throw new Bad('Pick one answer for this question.');
  const text = str(b.v, 'Details', { max: LIMITS.text, required: false }) || '';
  const fn = str(b.fn, 'Follow-up note', { max: LIMITS.fu, required: false }) || '';
  const to = b.to ? String(b.to) : '';
  if (to && !lib().depts.includes(to)) throw new Bad('Pick a department from the list.');
  if (SECRET.test(text) || SECRET.test(fn)) throw new Bad('That looks like a Social Security, account or card number. Please leave customer details out.');
  await q(`INSERT INTO prv_answers (review_id, qid, choices, text, to_dept, follow_up, fu_note, updated_by, updated_at) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,now())
    ON CONFLICT (review_id, qid) DO UPDATE SET choices=EXCLUDED.choices, text=EXCLUDED.text, to_dept=EXCLUDED.to_dept, follow_up=EXCLUDED.follow_up, fu_note=EXCLUDED.fu_note, updated_by=EXCLUDED.updated_by, updated_at=now()`,
  [rv.id, qx.id, JSON.stringify(choices), text, to, !!b.fu, fn, req.user.id]);
  const ans = await many('SELECT qid, choices, text, to_dept, follow_up FROM prv_answers WHERE review_id=$1', [rv.id]);
  res.json({ ok: true, progress: progress(rv.area_key, ans) });
});

r.post('/prv/reviews/:id/submit', loadReview, async (req, res) => {
  const rv = req.rv;
  if (!(req.isOwner || req.mgr) || !['open', 'changes'].includes(rv.status)) throw new Bad('This review can\'t be sent for sign-off right now.', 403);
  if (!rv.approver_id) throw new Bad('No approver is picked for this review yet. Ask a product review manager to pick one.');
  const ans = await many('SELECT qid, choices, text, to_dept, follow_up FROM prv_answers WHERE review_id=$1', [rv.id]);
  const p = progress(rv.area_key, ans);
  if (p.answered < p.total) throw new Bad(`${p.total - p.answered} question${p.total - p.answered === 1 ? ' still needs' : 's still need'} an answer, or pass ${p.total - p.answered === 1 ? 'it' : 'them'} to another department.`);
  await q(`UPDATE prv_reviews SET status='submitted', submitted_at=now() WHERE id=$1`, [rv.id]);
  await audit(req.user.id, 'prodreview.submit', `prv_review:${rv.id}`, { follow_ups: p.follow });
  await notify('submitted', { ...rv, status: 'submitted' }, p);
  res.json({ ok: true });
});

r.post('/prv/reviews/:id/decide', loadReview, async (req, res) => {
  const rv = req.rv; const b = req.body || {};
  if (rv.status !== 'submitted') throw new Bad('This review is not waiting for sign-off.');
  if (req.isOwner) throw new Bad("You can't approve your own review.", 403);
  if (!(req.isApprover || req.mgr)) throw new Bad('Only the approver can sign off.', 403);
  const decision = b.decision === 'approved' ? 'approved' : b.decision === 'changes' ? 'changes' : null;
  if (!decision) throw new Bad('Approve it or ask for changes.');
  const note = str(b.note, 'Note', { max: LIMITS.note, required: decision === 'changes' }) || '';
  let next = null;
  await tx(async c => {
    await c.query(`UPDATE prv_reviews SET status=$2, decided_at=now(), decided_by=$3, decision_note=$4 WHERE id=$1`, [rv.id, decision, req.user.id, note]);
    // Approved: the next review for the area is scheduled by how often it repeats.
    if (decision === 'approved' && rv.cadence_months > 0) {
      const due = addMonths(rv.due_on, rv.cadence_months);
      const has = (await c.query(`SELECT 1 FROM prv_reviews WHERE area_key=$1 AND status<>'cancelled' AND due_on > $2`, [rv.area_key, rv.due_on])).rows[0];
      if (!has) next = await createReview({ area: rv.area_key, due, owner: rv.owner_id, approver: rv.approver_id, by: req.user.id }, c);
    }
  });
  await audit(req.user.id, `prodreview.${decision}`, `prv_review:${rv.id}`, { note: note || undefined, next });
  const ans = await many('SELECT qid, choices, text, to_dept, follow_up FROM prv_answers WHERE review_id=$1', [rv.id]);
  await notify(decision, { ...rv, status: decision, decision_note: note, approver: rv.approver || `${req.user.first_name} ${req.user.last_name}` }, progress(rv.area_key, ans));
  res.json({ ok: true, next });
});

r.put('/prv/settings', mgrOnly, async (req, res) => {
  const ids = Array.isArray(req.body.copy_ids) ? req.body.copy_ids : [];
  const clean = [];
  for (const id of ids.slice(0, 10)) { const p = await person(id, 'person to copy'); if (p && !clean.includes(p)) clean.push(p); }
  await q(`INSERT INTO settings (key, value) VALUES ('prv_copy_ids', $1) ON CONFLICT (key) DO UPDATE SET value=EXCLUDED.value`, [JSON.stringify(clean)]);
  await audit(req.user.id, 'prodreview.copy', 'settings:prv_copy_ids', { ids: clean });
  res.json({ ok: true });
});

r.post('/prv/managers', async (req, res) => {
  if (!isAdmin(req.user)) throw new Bad('Only Administrators can add product review managers.', 403);
  const id = await person(req.body.employee_id, 'manager');
  await q('INSERT INTO prv_managers (employee_id, added_by) VALUES ($1,$2) ON CONFLICT DO NOTHING', [id, req.user.id]);
  await audit(req.user.id, 'prodreview.manager.add', `employee:${id}`, {});
  res.json({ ok: true });
});
r.delete('/prv/managers/:eid', async (req, res) => {
  if (!isAdmin(req.user)) throw new Bad('Only Administrators can remove product review managers.', 403);
  const id = int(req.params.eid, 'Person', { min: 1 });
  await q('DELETE FROM prv_managers WHERE employee_id=$1', [id]);
  await audit(req.user.id, 'prodreview.manager.remove', `employee:${id}`, {});
  res.json({ ok: true });
});

// Email and bell log for managers: who was told what, and whether the email has gone out.
r.get('/prv/mail', mgrOnly, async (req, res) => {
  res.json({ rows: await many(`SELECT m.id, m.kind, m.role, m.subject, m.status, m.error, m.created_at, m.sent_at, m.review_id,
      e.first_name || ' ' || e.last_name AS who FROM prv_mail m JOIN employees e ON e.id=m.employee_id ORDER BY m.id DESC LIMIT 200`) });
});

const accessSources = [{
  key: 'product-review-managers', label: 'Product review managers', about: 'People who run the product review calendar: schedule reviews, pick owners and approvers, see every answer.',
  list: async () => (await many('SELECT employee_id FROM prv_managers')).map(x => ({ employee_id: x.employee_id, ref: 'prv-manager', access: 'Product review manager', detail: null, expires_on: null })),
  revoke: async (employeeId, ref, actorId) => {
    const gone = await one('DELETE FROM prv_managers WHERE employee_id=$1 RETURNING employee_id', [employeeId]);
    if (!gone) return 'Already removed';
    await audit(actorId, 'prodreview.manager.remove', `employee:${employeeId}`, { access_review: true });
    return 'No longer a product review manager';
  }
}];

module.exports = { name, migrate, seed, perms, router: r, tick, notices, sendMail, accessSources, band, progress, checklist, lastBusinessDay, addMonths, recipients, lib, BANDS };
