'use strict';
// Org chart for "who can see whose details" (Eddie, Dec 13 2026): departments under departments, and who reports to whom.
// Mounted at /api/admin/org. Administrators (settings.edit) manage it; People editors can read it for the manager picker.
const express = require('express');
const { q, one, many, tx, audit } = require('../db');
const A = require('../auth');
const { Bad, int } = require('../util');
const Scope = require('../scope');
const Managers = require('../managers');

const r = express.Router();
const read = A.requirePerm('settings.edit', 'people.edit');
const manage = A.requirePerm('settings.edit');

const nameKey = s => String(s || '').toLowerCase().replace(/[^a-z ]/g, '').replace(/\s+/g, ' ').trim();

r.get('/', read, async (req, res) => {
  const depts = await many(`SELECT d.id, d.name, d.parent_id,
      (SELECT count(*)::int FROM employees e WHERE e.department_id=d.id AND e.active) AS people,
      (SELECT count(*)::int FROM employees e WHERE e.department_id=d.id AND e.active AND e.officer) AS officers
    FROM departments d ORDER BY d.name`);
  const people = await many(`SELECT e.id, e.first_name || ' ' || e.last_name AS name, d.name AS dept, e.title, b.name AS branch, m.name AS market FROM employees e
    JOIN markets m ON m.id=e.market_id LEFT JOIN branches b ON b.id=e.branch_id LEFT JOIN departments d ON d.id=e.department_id WHERE e.active ORDER BY e.last_name, e.first_name`);
  // The list employees pick their manager from (src/managers.js).
  const managers = await Managers.list();
  const stats = await one(`SELECT count(*) FILTER (WHERE active)::int AS active,
      count(*) FILTER (WHERE active AND manager_id IS NOT NULL)::int AS linked,
      count(*) FILTER (WHERE active AND department_id IS NULL)::int AS no_dept,
      count(*) FILTER (WHERE active AND manager_id IS NULL AND manager_name IS NOT NULL AND manager_name <> '')::int AS unlinked
    FROM employees`);
  const unlinked = await many(`SELECT manager_name AS name, count(*)::int AS n FROM employees
    WHERE active AND manager_id IS NULL AND manager_name IS NOT NULL AND manager_name <> '' GROUP BY manager_name ORDER BY n DESC, manager_name LIMIT 50`);
  res.json({ depts, people, managers, stats, unlinked, canManage: A.can(req.user, 'settings.edit') });
});

// Put a department under another one (or at the top). No loops.
r.put('/departments/:id', manage, async (req, res) => {
  const id = int(req.params.id, 'id', { min: 1 });
  const parent = req.body && req.body.parent_id ? int(req.body.parent_id, 'Parent department', { min: 1 }) : null;
  if (!(await one('SELECT 1 FROM departments WHERE id=$1', [id]))) throw new Bad('Department not found.', 404);
  if (parent) {
    if (parent === id) throw new Bad('A department can\'t sit under itself.');
    if ((await Scope.deptTree(id)).includes(parent)) throw new Bad('That would put the department under one of its own sub-departments.');
    if (!(await one('SELECT 1 FROM departments WHERE id=$1', [parent]))) throw new Bad('Parent department not found.');
  }
  await q('UPDATE departments SET parent_id=$2 WHERE id=$1', [id, parent]);
  await audit(req.user.id, 'org.department_parent', `department:${id}`, { parent_id: parent });
  res.json({ ok: true });
});

// Match the "Manager" names from the HR roster to people in the app. Only exact, one-person matches are linked.
async function linkManagersByName(c) {
  const emps = (await c.query(`SELECT id, first_name, last_name FROM employees WHERE active`)).rows;
  const byName = new Map();
  for (const e of emps) { const k = nameKey(e.first_name + ' ' + e.last_name); byName.set(k, byName.has(k) ? null : e.id); }
  const todo = (await c.query(`SELECT id, manager_name FROM employees WHERE active AND manager_id IS NULL AND manager_name IS NOT NULL AND manager_name <> ''`)).rows;
  let linked = 0; const missed = new Set();
  for (const t of todo) {
    // "Last, First" works too.
    const raw = /,/.test(t.manager_name) ? t.manager_name.split(',').reverse().join(' ') : t.manager_name;
    const m = byName.get(nameKey(raw));
    if (m && m !== t.id) { await c.query('UPDATE employees SET manager_id=$2 WHERE id=$1', [t.id, m]); linked++; } else missed.add(t.manager_name);
  }
  return { linked, missed: [...missed].slice(0, 50) };
}
r.post('/link-managers', manage, async (req, res) => {
  const out = await tx(c => linkManagersByName(c));
  await audit(req.user.id, 'org.link_managers', 'org', { linked: out.linked });
  res.json(out);
});

// Who this person could ask Ledger about, for checking the setup.
r.get('/scope/:id', manage, async (req, res) => {
  const id = int(req.params.id, 'id', { min: 1 });
  const e = await one('SELECT id, roles, market_id FROM employees WHERE id=$1', [id]);
  if (!e) throw new Bad('Not found.', 404);
  const sc = await Scope.ledgerScope(e);
  const names = sc.ids ? await many(`SELECT first_name || ' ' || last_name AS name FROM employees WHERE id = ANY($1::int[]) ORDER BY last_name LIMIT 40`, [sc.ids]) : [];
  res.json({ kind: sc.kind, why: sc.why, count: sc.ids ? sc.ids.length : null, sample: names.map(x => x.name) });
});

module.exports = r;
module.exports.linkManagersByName = linkManagersByName;
