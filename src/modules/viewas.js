'use strict';
// "View as" routes and the session columns behind it. The swap itself happens in src/auth.js (loadUser);
// the rules are in src/viewas.js.
const express = require('express');
const { q, one, many, audit } = require('../db');
const { Bad, int } = require('../util');

const name = 'viewas';
async function migrate(pool) {
  await pool.query(`ALTER TABLE sessions ADD COLUMN IF NOT EXISTS view_as int REFERENCES employees(id) ON DELETE SET NULL`);
  await pool.query(`ALTER TABLE sessions ADD COLUMN IF NOT EXISTS view_as_at timestamptz`);
}
const isAdmin = req => !!req.user && !req.viewAs && (req.user.roles || []).includes('admin');
async function perms(user) { return (user.roles || []).includes('admin') && !user.viewAs ? ['viewas.use'] : []; }

const r = express.Router();
// Find someone to view as (Administrators only).
r.get('/admin/view-as/people', async (req, res) => {
  if (!isAdmin(req)) return res.status(403).json({ error: 'Only Administrators can use View as.' });
  const s = String(req.query.q || '').trim().toLowerCase().slice(0, 60);
  const rows = await many(`SELECT e.id, e.first_name || ' ' || e.last_name AS name, e.title, m.name AS market, d.name AS department, e.roles,
      e.username IS NOT NULL AS has_account
    FROM employees e JOIN markets m ON m.id=e.market_id LEFT JOIN departments d ON d.id=e.department_id
    WHERE e.active AND e.id <> $1 AND ($2 = '' OR lower(e.first_name || ' ' || e.last_name) LIKE '%' || $2 || '%' OR lower(coalesce(e.username,'')) LIKE '%' || $2 || '%')
    ORDER BY e.first_name, e.last_name LIMIT 25`, [req.user.id, s]);
  res.json({ people: rows });
});
r.post('/admin/view-as', async (req, res) => {
  if (!isAdmin(req)) return res.status(403).json({ error: 'Only Administrators can use View as.' });
  const id = int((req.body || {}).employee_id, 'Employee', { min: 1 });
  if (id === req.user.id) throw new Bad("That's you.");
  const t = await one('SELECT id, first_name, last_name, active FROM employees WHERE id=$1', [id]);
  if (!t || !t.active) throw new Bad('That employee was not found or is inactive.');
  await q('UPDATE sessions SET view_as=$2, view_as_at=now() WHERE token_hash=$1', [req.user.token_hash, id]);
  await audit(req.user.id, 'viewas.start', `employee:${id}`, { name: `${t.first_name} ${t.last_name}` });
  res.json({ ok: true, name: `${t.first_name} ${t.last_name}` });
});
r.post('/view-as/stop', async (req, res) => {
  if (!req.user) return res.status(401).json({ error: 'Please sign in.' });
  const va = req.viewAs;
  await q('UPDATE sessions SET view_as=NULL, view_as_at=NULL WHERE token_hash=$1', [req.user.token_hash]);
  if (va) await audit(va.adminId, 'viewas.stop', `employee:${va.targetId}`, { name: va.targetName });
  res.json({ ok: true });
});

module.exports = { name, migrate, router: r, perms };
