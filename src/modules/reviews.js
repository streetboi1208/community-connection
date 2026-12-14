'use strict';
// My Reviews: sign-offs assigned to a real person (Eddie, Dec 14 2026).
//   - An admin picks the reviewer from a list of employees (no typed names), the person gets a notification,
//     and they approve or send back "Needs changes" from their own account, so the record shows who really signed off.
//   - Everyone sees their own list at #/reviews: what's waiting on them and what they've already reviewed.
//   - Features plug in with register(kind, { label, item(id), view(id), onDecide({ id, decision, reviewer, note }) }).
//     Practice Conversations uses it for the department and Compliance sign-offs; other features (The 601 interview
//     drafts, the content library) can register their own kinds later.
const express = require('express');
const { q, one, many, tx, audit } = require('../db');
const { Bad, int, str } = require('../util');

const name = 'reviews';
const KINDS = new Map();
function register(kind, spec) { KINDS.set(kind, spec); }

async function migrate(pool) {
  await pool.query(`CREATE TABLE IF NOT EXISTS review_requests (
    id serial PRIMARY KEY,
    kind text NOT NULL,
    item_id int NOT NULL,
    reviewer_id int NOT NULL REFERENCES employees(id),
    status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','changes','outdated','cancelled')),
    note text NOT NULL DEFAULT '',
    assigned_by int REFERENCES employees(id),
    assigned_at timestamptz NOT NULL DEFAULT now(),
    decided_at timestamptz)`);
  await pool.query(`CREATE INDEX IF NOT EXISTS review_requests_who ON review_requests(reviewer_id, status)`);
  await pool.query(`CREATE INDEX IF NOT EXISTS review_requests_item ON review_requests(kind, item_id)`);
}

const fullName = r => `${r.first_name} ${r.last_name}`;
async function notify(ids, n) {
  try { await require('../push').sendTo(ids, n); } catch (e) { console.error('reviews notify:', e.message); }
}

// Assign a review. Any earlier open request for the same kind and item is cancelled (one reviewer at a time).
async function assign({ kind, itemId, reviewerId, assignedBy }) {
  const spec = KINDS.get(kind);
  if (!spec) throw new Error('Unknown review kind ' + kind);
  const who = await one('SELECT id, first_name, last_name, active FROM employees WHERE id=$1', [reviewerId]);
  if (!who || !who.active) throw new Bad('Pick a current employee to review it.');
  if (spec.canReview && !(await spec.canReview(who))) throw new Bad(spec.whoMsg || "That person can't review this.");
  const row = await tx(async c => {
    await c.query(`UPDATE review_requests SET status='cancelled', decided_at=now() WHERE kind=$1 AND item_id=$2 AND status='pending'`, [kind, itemId]);
    return (await c.query(`INSERT INTO review_requests (kind, item_id, reviewer_id, assigned_by) VALUES ($1,$2,$3,$4) RETURNING id`, [kind, itemId, reviewerId, assignedBy])).rows[0];
  });
  const it = await spec.item(itemId);
  await notify([reviewerId], { title: 'Review requested: ' + (it ? it.title : spec.label), body: `${spec.label}. Open My Reviews to look it over and sign off.`, url: '/#/reviews', tag: `review:${kind}:${itemId}` });
  return row.id;
}
// The item changed: earlier sign-offs no longer apply. Re-ask the same people (pending again), with a notification.
async function outdate(kind, itemId, byId) {
  const prev = await many(`SELECT DISTINCT ON (reviewer_id) reviewer_id FROM review_requests WHERE kind=$1 AND item_id=$2 AND status IN ('approved','pending','changes') ORDER BY reviewer_id, id DESC`, [kind, itemId]);
  await q(`UPDATE review_requests SET status='outdated', decided_at=COALESCE(decided_at, now()) WHERE kind=$1 AND item_id=$2 AND status IN ('approved','pending','changes')`, [kind, itemId]);
  const last = prev.slice(-1)[0];
  if (last) await assign({ kind, itemId, reviewerId: last.reviewer_id, assignedBy: byId });
}
async function history(kind, itemId) {
  return many(`SELECT r.id, r.status, r.note, r.assigned_at, r.decided_at, r.reviewer_id, e.first_name || ' ' || e.last_name AS reviewer, e.title AS reviewer_title,
      (SELECT first_name || ' ' || last_name FROM employees WHERE id=r.assigned_by) AS assigned_by
    FROM review_requests r JOIN employees e ON e.id=r.reviewer_id WHERE r.kind=$1 AND r.item_id=$2 ORDER BY r.id DESC LIMIT 20`, [kind, itemId]);
}
async function isReviewer(kind, itemId, employeeId) {
  return !!(await one(`SELECT 1 FROM review_requests WHERE kind=$1 AND item_id=$2 AND reviewer_id=$3 AND status <> 'cancelled' LIMIT 1`, [kind, itemId, employeeId]));
}

const r = express.Router();
const signedIn = (req, res, next) => {
  if (!req.user) return res.status(401).json({ error: 'Please sign in.' });
  if (req.user.must_change) return res.status(403).json({ error: 'Please set a new password first.', mustChange: true });
  next();
};
const isAdmin = u => (u.roles || []).includes('admin');

// Your reviews: waiting on you, and what you've done.
r.get('/reviews', signedIn, async (req, res) => {
  const rows = await many(`SELECT r.id, r.kind, r.item_id, r.status, r.note, r.assigned_at, r.decided_at,
      (SELECT first_name || ' ' || last_name FROM employees WHERE id=r.assigned_by) AS assigned_by
    FROM review_requests r WHERE r.reviewer_id=$1 AND r.status <> 'cancelled' ORDER BY (r.status='pending') DESC, r.id DESC LIMIT 200`, [req.user.id]);
  const out = [];
  for (const x of rows) {
    const spec = KINDS.get(x.kind); if (!spec) continue;
    const it = await spec.item(x.item_id); if (!it) continue;
    out.push({ ...x, label: spec.label, title: it.title, sub: it.sub || '', url: it.url || '' });
  }
  res.json({ todo: out.filter(x => x.status === 'pending'), done: out.filter(x => x.status !== 'pending') });
});
// What the reviewer needs to see to decide (read-only).
r.get('/reviews/:id', signedIn, async (req, res) => {
  const x = await one('SELECT * FROM review_requests WHERE id=$1', [int(req.params.id, 'id', { min: 1 })]);
  if (!x || (x.reviewer_id !== req.user.id && !isAdmin(req.user))) throw new Bad('Not found.', 404);
  const spec = KINDS.get(x.kind);
  res.json({ request: { id: x.id, kind: x.kind, status: x.status, note: x.note, label: spec.label, help: spec.help || '' }, view: await spec.view(x.item_id, req.user) });
});
r.post('/reviews/:id/decide', signedIn, async (req, res) => {
  const id = int(req.params.id, 'id', { min: 1 });
  const decision = req.body && req.body.decision;
  if (!['approved', 'changes'].includes(decision)) throw new Bad('Choose Approve or Needs changes.');
  const note = str(req.body && req.body.note, 'Note', { max: 1000, required: decision === 'changes' });
  const x = await one('SELECT * FROM review_requests WHERE id=$1', [id]);
  if (!x || x.reviewer_id !== req.user.id) throw new Bad('Not found.', 404);
  if (x.status !== 'pending') throw new Bad('This review is already closed.');
  const spec = KINDS.get(x.kind);
  const me = await one('SELECT id, first_name, last_name, title, roles FROM employees WHERE id=$1', [req.user.id]);
  if (spec.onDecide) await spec.onDecide({ id: x.item_id, decision, note, reviewer: { ...me, name: fullName(me) } });
  await q(`UPDATE review_requests SET status=$2, note=$3, decided_at=now() WHERE id=$1`, [id, decision, note || '']);
  await audit(req.user.id, 'review.' + decision, x.kind, { request: id, item: x.item_id });
  if (x.assigned_by) {
    const it = await spec.item(x.item_id);
    await notify([x.assigned_by], { title: `${decision === 'approved' ? 'Approved' : 'Needs changes'}: ${it ? it.title : spec.label}`, body: `${fullName(me)}${note ? ': ' + note.slice(0, 120) : ''}`, url: it && it.adminUrl ? it.adminUrl : '/#/', tag: `review-done:${id}` });
  }
  res.json({ ok: true });
});

// The employee list for reviewer pickers (admins only): active people, with department and title.
r.get('/admin/reviews/people', signedIn, async (req, res) => {
  if (!isAdmin(req.user)) throw new Bad("You don't have access to that.", 403);
  const rows = await many(`SELECT e.id, e.first_name || ' ' || e.last_name AS name, e.title, e.department_id, d.name AS department, e.roles
    FROM employees e LEFT JOIN departments d ON d.id=e.department_id WHERE e.active AND e.emp_no NOT LIKE 'D-%' ORDER BY e.last_name, e.first_name`);
  res.json({ people: rows.map(p => ({ id: p.id, name: p.name, title: p.title || '', department_id: p.department_id, department: p.department || '', comp: (p.roles || []).includes('comp') })) });
});

async function perms(user) {
  const n = (await one(`SELECT count(*)::int AS n FROM review_requests WHERE reviewer_id=$1 AND status <> 'cancelled'`, [user.id])).n;
  return n ? ['reviews.mine'] : [];
}

module.exports = { name, migrate, router: r, perms, register, assign, outdate, history, isReviewer, KINDS };
