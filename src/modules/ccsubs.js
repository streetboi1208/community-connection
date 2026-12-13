'use strict';
// Culture Committee hub: Subcommittees, live from the preview's Committee hub "Subcommittees" tab (mockup v89).
// Rules (Eddie, Nov 15 2026):
//   - The liaison (Administrators) and committee officers (Culture Committee role) create subcommittees,
//     name a lead and assign members from the committee roster.
//   - Each subcommittee has its own discussion board: topics with replies. Everyone on the committee can read
//     every board; members of that subcommittee (plus officers and the liaison) post. Subcommittee members get an
//     app notification when someone replies.
//   - Committee data stays inside the committee: employees who aren't on it can't see any of this.
const express = require('express');
const { q, one, many, tx, audit } = require('../db');
const A = require('../auth');
const { Bad, str, int } = require('../util');

const name = 'ccsubs';

async function migrate(pool) {
  await pool.query(`CREATE TABLE IF NOT EXISTS cc_subs (
    id serial PRIMARY KEY,
    name text NOT NULL,
    lead_id int REFERENCES employees(id) ON DELETE SET NULL,
    retired_at timestamptz,
    created_by int REFERENCES employees(id),
    created_at timestamptz NOT NULL DEFAULT now())`);
  await pool.query(`CREATE TABLE IF NOT EXISTS cc_sub_members (
    sub_id int NOT NULL REFERENCES cc_subs(id) ON DELETE CASCADE,
    employee_id int NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
    PRIMARY KEY (sub_id, employee_id))`);
  await pool.query(`CREATE TABLE IF NOT EXISTS cc_threads (
    id serial PRIMARY KEY,
    sub_id int NOT NULL REFERENCES cc_subs(id) ON DELETE CASCADE,
    title text NOT NULL,
    created_by int REFERENCES employees(id) ON DELETE SET NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    last_at timestamptz NOT NULL DEFAULT now())`);
  await pool.query(`CREATE TABLE IF NOT EXISTS cc_posts (
    id serial PRIMARY KEY,
    thread_id int NOT NULL REFERENCES cc_threads(id) ON DELETE CASCADE,
    author_id int REFERENCES employees(id) ON DELETE SET NULL,
    body text NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    removed_by int REFERENCES employees(id))`);
  await pool.query(`CREATE INDEX IF NOT EXISTS cc_posts_thread ON cc_posts(thread_id, id)`);
}

async function who(user) {
  const e = await one('SELECT culture_committee FROM employees WHERE id=$1', [user.id]);
  const admin = (user.roles || []).includes('admin');
  const run = admin || A.can(user, 'meetings.manage');
  return { id: user.id, admin, run, member: run || !!(e && e.culture_committee) };
}
async function perms(user) { const w = await who(user); return [...(w.member ? ['ccsubs.view'] : []), ...(w.run ? ['ccsubs.run'] : [])]; }
const r = express.Router();
const gate = need => async (req, res, next) => {
  if (!req.user) return res.status(401).json({ error: 'Please sign in.' });
  if (req.user.must_change) return res.status(403).json({ error: 'Please set a new password first.', mustChange: true });
  req.cc = await who(req.user);
  if (!req.cc[need]) return res.status(403).json({ error: need === 'run' ? 'Committee officers and the liaison manage subcommittees.' : 'This is for Culture Committee members.' });
  next();
};
const member = gate('member');
const run = gate('run');
const roster = () => many(`SELECT id, first_name || ' ' || last_name AS name FROM employees WHERE active AND culture_committee ORDER BY first_name, last_name`);
async function canPost(cc, subId) {
  if (cc.run) return true;
  return !!(await one('SELECT 1 FROM cc_sub_members WHERE sub_id=$1 AND employee_id=$2', [subId, cc.id]));
}

r.get('/cc/subs', member, async (req, res) => {
  const subs = await many(`SELECT s.id, s.name, s.lead_id, e.first_name || ' ' || e.last_name AS lead FROM cc_subs s LEFT JOIN employees e ON e.id=s.lead_id
    WHERE s.retired_at IS NULL ORDER BY s.name`);
  const mem = await many(`SELECT m.sub_id, e.id, e.first_name || ' ' || e.last_name AS name FROM cc_sub_members m JOIN employees e ON e.id=m.employee_id
    WHERE e.active ORDER BY e.first_name, e.last_name`);
  const th = await many(`SELECT t.id, t.sub_id, t.title, t.last_at, (SELECT count(*)::int FROM cc_posts p WHERE p.thread_id=t.id AND p.removed_by IS NULL) AS posts
    FROM cc_threads t ORDER BY t.last_at DESC`);
  res.json({
    role: { run: req.cc.run },
    subs: subs.map(s => {
      const members = mem.filter(m => m.sub_id === s.id).map(m => ({ id: m.id, name: m.name }));
      return { ...s, members, mine: members.some(m => m.id === req.user.id) || s.lead_id === req.user.id, threads: th.filter(t => t.sub_id === s.id) };
    }),
    roster: req.cc.run ? await roster() : undefined
  });
});

r.post('/cc/subs', run, async (req, res) => {
  const b = req.body || {};
  const nm = str(b.name, 'Subcommittee name', { max: 80 });
  if (await one('SELECT 1 FROM cc_subs WHERE lower(name)=lower($1) AND retired_at IS NULL', [nm])) throw new Bad('There is already a subcommittee with that name.');
  const row = await one('INSERT INTO cc_subs (name, created_by) VALUES ($1,$2) RETURNING id', [nm, req.user.id]);
  await audit(req.user.id, 'cc.sub_create', `cc_sub:${row.id}`, { name: nm });
  res.json({ ok: true, id: row.id });
});
// Rename, lead, members (full list), or retire.
r.put('/cc/subs/:id', run, async (req, res) => {
  const id = int(req.params.id, 'id', { min: 1 });
  const s = await one('SELECT * FROM cc_subs WHERE id=$1 AND retired_at IS NULL', [id]);
  if (!s) throw new Bad('Not found.', 404);
  const b = req.body || {};
  const ids = new Set((await roster()).map(x => x.id));
  await tx(async c => {
    if (b.name !== undefined) await c.query('UPDATE cc_subs SET name=$2 WHERE id=$1', [id, str(b.name, 'Subcommittee name', { max: 80 })]);
    if (b.lead_id !== undefined) {
      const lead = b.lead_id ? int(b.lead_id, 'Lead', { min: 1 }) : null;
      if (lead && !ids.has(lead)) throw new Bad('The lead has to be on the Culture Committee.');
      await c.query('UPDATE cc_subs SET lead_id=$2 WHERE id=$1', [id, lead]);
      if (lead) await c.query('INSERT INTO cc_sub_members (sub_id, employee_id) VALUES ($1,$2) ON CONFLICT DO NOTHING', [id, lead]);
    }
    if (Array.isArray(b.members)) {
      const list = [...new Set(b.members.map(Number))];
      if (list.some(x => !ids.has(x))) throw new Bad('Members have to be on the Culture Committee.');
      await c.query('DELETE FROM cc_sub_members WHERE sub_id=$1 AND NOT (employee_id = ANY($2::int[]))', [id, list]);
      for (const m of list) await c.query('INSERT INTO cc_sub_members (sub_id, employee_id) VALUES ($1,$2) ON CONFLICT DO NOTHING', [id, m]);
    }
    if (b.retire) await c.query('UPDATE cc_subs SET retired_at=now() WHERE id=$1', [id]);
  });
  await audit(req.user.id, b.retire ? 'cc.sub_retire' : 'cc.sub_edit', `cc_sub:${id}`, { name: b.name, lead: b.lead_id, members: Array.isArray(b.members) ? b.members.length : undefined });
  res.json({ ok: true });
});

// ---------- discussion ----------
async function notifySub(subId, exceptId, title, body, threadId) {
  try {
    const ids = (await many(`SELECT m.employee_id FROM cc_sub_members m JOIN employees e ON e.id=m.employee_id WHERE m.sub_id=$1 AND e.active AND m.employee_id <> $2`, [subId, exceptId])).map(x => x.employee_id);
    if (ids.length) await require('../push').sendTo(ids, { title, body, url: `/#/cc/subs/t/${threadId}`, tag: `ccthread:${threadId}` });
  } catch (e) { console.error('ccsubs push:', e.message); }
}
r.post('/cc/subs/:id/threads', member, async (req, res) => {
  const id = int(req.params.id, 'id', { min: 1 });
  const s = await one('SELECT id, name FROM cc_subs WHERE id=$1 AND retired_at IS NULL', [id]);
  if (!s) throw new Bad('Not found.', 404);
  if (!(await canPost(req.cc, id))) throw new Bad('Only members of this subcommittee can start a discussion here.', 403);
  const b = req.body || {};
  const title = str(b.title, 'Topic', { max: 140 });
  const body = str(b.body, 'First post', { max: 4000 });
  const t = await tx(async c => {
    const th = (await c.query('INSERT INTO cc_threads (sub_id, title, created_by) VALUES ($1,$2,$3) RETURNING id', [id, title, req.user.id])).rows[0];
    await c.query('INSERT INTO cc_posts (thread_id, author_id, body) VALUES ($1,$2,$3)', [th.id, req.user.id, body]);
    return th;
  });
  await notifySub(id, req.user.id, `${s.name}: ${title}`, 'New discussion in your subcommittee.', t.id);
  res.json({ ok: true, id: t.id });
});
r.get('/cc/threads/:id', member, async (req, res) => {
  const id = int(req.params.id, 'id', { min: 1 });
  const t = await one(`SELECT t.id, t.title, t.sub_id, s.name AS sub FROM cc_threads t JOIN cc_subs s ON s.id=t.sub_id WHERE t.id=$1`, [id]);
  if (!t) throw new Bad('Not found.', 404);
  const posts = await many(`SELECT p.id, p.body, p.created_at AS at, p.removed_by IS NOT NULL AS removed, p.author_id = $2 AS mine,
      COALESCE(e.first_name || ' ' || e.last_name, 'Former member') AS by
    FROM cc_posts p LEFT JOIN employees e ON e.id=p.author_id WHERE p.thread_id=$1 ORDER BY p.id`, [id, req.user.id]);
  res.json({ thread: t, posts: posts.map(p => (p.removed ? { id: p.id, removed: true, by: p.by, at: p.at } : p)), canPost: await canPost(req.cc, t.sub_id), canRemove: req.cc.run });
});
r.post('/cc/threads/:id/posts', member, async (req, res) => {
  const id = int(req.params.id, 'id', { min: 1 });
  const t = await one(`SELECT t.id, t.title, t.sub_id, s.name AS sub FROM cc_threads t JOIN cc_subs s ON s.id=t.sub_id WHERE t.id=$1 AND s.retired_at IS NULL`, [id]);
  if (!t) throw new Bad('Not found.', 404);
  if (!(await canPost(req.cc, t.sub_id))) throw new Bad('Only members of this subcommittee can reply here.', 403);
  const body = str((req.body || {}).body, 'Reply', { max: 4000 });
  await q('INSERT INTO cc_posts (thread_id, author_id, body) VALUES ($1,$2,$3)', [id, req.user.id, body]);
  await q('UPDATE cc_threads SET last_at=now() WHERE id=$1', [id]);
  const me = await one('SELECT first_name FROM employees WHERE id=$1', [req.user.id]);
  await notifySub(t.sub_id, req.user.id, `${t.sub}: ${t.title}`, `${me.first_name} replied.`, id);
  res.json({ ok: true });
});
// Remove a post: its author, or officers and the liaison. The record stays in the audit log.
r.delete('/cc/posts/:id', member, async (req, res) => {
  const id = int(req.params.id, 'id', { min: 1 });
  const p = await one('SELECT id, author_id FROM cc_posts WHERE id=$1', [id]);
  if (!p) throw new Bad('Not found.', 404);
  if (p.author_id !== req.user.id && !req.cc.run) throw new Bad('You can only remove your own posts.', 403);
  await q('UPDATE cc_posts SET removed_by=$2 WHERE id=$1', [id, req.user.id]);
  await audit(req.user.id, 'cc.post_remove', `cc_post:${id}`);
  res.json({ ok: true });
});

module.exports = { name, migrate, router: r, perms };
