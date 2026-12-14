'use strict';
// Who may see whose volunteer details (Eddie, Dec 13 2026). Used by Ledger; the data sent to the model is built
// from this list, so a person can never be told about someone outside it, whatever they ask.
//
//   Everyone ............ themselves only, plus their own rank (never who is above or below them)
//   Managers ............ the people who report to them (directly or further down), via employees.manager_id
//   Bank officers ....... everyone in their own department and the departments under it (departments.parent_id)
//   Culture Committee ... everyone in their own department and the departments under it, except other
//                         Culture Committee members
//   Administrators and executives (A.isExecutive) ... the whole bank
const { one, many } = require('./db');
const A = require('./auth');

const isCommittee = e => !!(e && (e.culture_committee || (e.roles || []).includes('ccm')));

// Department ids at and under one department.
async function deptTree(rootId) {
  if (!rootId) return [];
  return (await many(`WITH RECURSIVE t(id) AS (SELECT $1::int UNION SELECT d.id FROM departments d JOIN t ON d.parent_id = t.id)
    SELECT id FROM t`, [rootId])).map(r => r.id);
}

async function reportsOf(managerId) {
  return (await many(`WITH RECURSIVE t(id, depth) AS (
      SELECT id, 1 FROM employees WHERE manager_id = $1 AND id <> $1
      UNION SELECT e.id, t.depth + 1 FROM employees e JOIN t ON e.manager_id = t.id WHERE t.depth < 12)
    SELECT DISTINCT id FROM t`, [managerId])).map(r => r.id);
}

// { kind: 'bank' | 'team' | 'self', ids: [employee ids other than the user], why: [...] }
async function ledgerScope(user) {
  if (await A.isExecutive(user)) return { kind: 'bank', ids: null, why: ['Administrator or executive'] };
  const me = await one('SELECT id, department_id, officer, culture_committee, roles FROM employees WHERE id=$1', [user.id]);
  const ids = new Set(); const why = [];
  const reports = await reportsOf(user.id);
  if (reports.length) { reports.forEach(x => ids.add(x)); why.push('Manager'); }
  if (me.department_id && (me.officer || isCommittee(me))) {
    const depts = await deptTree(me.department_id);
    const people = await many(`SELECT id, culture_committee, roles FROM employees WHERE active AND department_id = ANY($1::int[])`, [depts]);
    // Officers see their whole department. Committee members (who aren't officers) don't see other members.
    for (const p of people) if (me.officer || !isCommittee(p)) ids.add(p.id);
    why.push(me.officer ? 'Bank officer' : 'Culture Committee');
  }
  ids.delete(user.id);
  return ids.size ? { kind: 'team', ids: [...ids], why } : { kind: 'self', ids: [], why: [] };
}

module.exports = { ledgerScope, deptTree, reportsOf, isCommittee };
