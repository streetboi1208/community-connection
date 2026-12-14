'use strict';
// Who counts as a manager (Eddie, Dec 13 2026): the list employees pick their manager from.
// A person is a manager when they are active AND either
//   - someone active reports to them in the HR reporting lines (employees.manager_id), or
//   - an admin turned on "Manager" on their People page (employees.is_manager), or the HR roster marked them (is_manager column).
// The flag covers new managers whose team isn't linked yet. Officer title alone never makes someone a manager.
const { one, many } = require('./db');

const HAS_REPORTS = 'EXISTS (SELECT 1 FROM employees x WHERE x.manager_id=e.id AND x.active AND x.id<>e.id)';
const IS_MANAGER = `(e.active AND (e.is_manager OR ${HAS_REPORTS}))`;

// Name, title, branch, department and market only: enough to pick the right person, nothing private.
async function list({ exclude = null } = {}) {
  return many(`SELECT e.id, e.first_name || ' ' || e.last_name AS name, e.title, b.name AS branch, d.name AS department, m.name AS market
      FROM employees e JOIN markets m ON m.id=e.market_id LEFT JOIN branches b ON b.id=e.branch_id LEFT JOIN departments d ON d.id=e.department_id
     WHERE ${IS_MANAGER} AND ($1::int IS NULL OR e.id<>$1)
     ORDER BY e.last_name, e.first_name`, [exclude]);
}

async function isManager(id, c) {
  const sql = `SELECT e.first_name || ' ' || e.last_name AS name FROM employees e WHERE e.id=$1 AND ${IS_MANAGER}`;
  return c ? (await c.query(sql, [id])).rows[0] || null : one(sql, [id]);
}

module.exports = { list, isManager, IS_MANAGER, HAS_REPORTS };
