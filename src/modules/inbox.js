'use strict';
// Notification inbox (Galaxy replacement; Eddie picked the Notifications center Nov 16 2026; mockup v89 "inbox").
//   - Bell in the header with an unread count; the inbox keeps 60 days.
//   - Every app notification the app sends a person (src/push.js sendTo: shift reminders, day-of updates, tickets,
//     training, store, budgets, scheduled messages...) also lands here, whether or not their phone has notifications on.
const express = require('express');
const { q, one, many } = require('../db');
const { int } = require('../util');

const name = 'inbox';
const KEEP_DAYS = 60;

async function migrate(pool) {
  await pool.query(`CREATE TABLE IF NOT EXISTS inbox (
    id bigserial PRIMARY KEY,
    employee_id int NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
    title text NOT NULL,
    body text NOT NULL DEFAULT '',
    url text NOT NULL DEFAULT '/#/',
    tag text,
    created_at timestamptz NOT NULL DEFAULT now(),
    read_at timestamptz)`);
  await pool.query(`CREATE INDEX IF NOT EXISTS inbox_emp_idx ON inbox(employee_id, created_at DESC)`);
}

const cleanUrl = u => { const s = String(u || '/#/'); return /^\/(?!\/)/.test(s) ? s.slice(0, 300) : '/#/'; };
// Called by push.sendTo for everyone a notification is meant for. A repeat with the same tag replaces the unread one.
async function record(ids, { title, body = '', url = '/#/', tag = null }) {
  const list = [...new Set((ids || []).map(Number).filter(Boolean))];
  if (!list.length) return 0;
  if (tag) await q(`DELETE FROM inbox WHERE tag=$1 AND read_at IS NULL AND employee_id = ANY($2::int[])`, [tag, list]);
  await q(`INSERT INTO inbox (employee_id, title, body, url, tag)
      SELECT e.id, $2, $3, $4, $5 FROM employees e WHERE e.id = ANY($1::int[]) AND e.active`,
  [list, String(title).slice(0, 120), String(body || '').slice(0, 500), cleanUrl(url), tag]);
  return list.length;
}

const r = express.Router();
const signedIn = (req, res, next) => {
  if (!req.user) return res.status(401).json({ error: 'Please sign in.' });
  if (req.user.must_change) return res.status(403).json({ error: 'Please set a new password first.', mustChange: true });
  next();
};
r.get('/inbox/count', signedIn, async (req, res) => {
  res.json({ unread: (await one(`SELECT count(*)::int AS n FROM inbox WHERE employee_id=$1 AND read_at IS NULL AND created_at > now() - interval '${KEEP_DAYS} days'`, [req.user.id])).n });
});
r.get('/inbox', signedIn, async (req, res) => {
  const rows = await many(`SELECT id, title, body, url, created_at, read_at IS NOT NULL AS read FROM inbox
      WHERE employee_id=$1 AND created_at > now() - interval '${KEEP_DAYS} days' ORDER BY created_at DESC, id DESC LIMIT 200`, [req.user.id]);
  res.json({ items: rows, unread: rows.filter(x => !x.read).length, keepDays: KEEP_DAYS });
});
r.post('/inbox/read', signedIn, async (req, res) => {
  if (req.body?.all) await q('UPDATE inbox SET read_at=now() WHERE employee_id=$1 AND read_at IS NULL', [req.user.id]);
  else await q('UPDATE inbox SET read_at=now() WHERE employee_id=$1 AND id=$2 AND read_at IS NULL', [req.user.id, int(req.body?.id, 'id', { min: 1 })]);
  res.json({ ok: true });
});

async function tick() { await q(`DELETE FROM inbox WHERE created_at < now() - interval '${KEEP_DAYS} days'`); }

module.exports = { name, migrate, router: r, record, tick, KEEP_DAYS };
