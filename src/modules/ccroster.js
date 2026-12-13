'use strict';
// Culture Committee roster (Eddie, Dec 13 2026): "I always have to go in there and see, okay, who is a culture
// committee member?" One page that shows who is on the committee, their officer role, their department and market,
// and (for Administrators) meeting attendance for the year at a glance plus this month's report card status.
//   - Members and officers see the roster: names, roles, department, market. Never anyone's hours or attendance.
//   - Administrators (Eddie is the liaison) also see the attendance grid, can tap a past meeting to mark it, set the
//     President / Secretary / Treasurer, and add or remove members (the Culture Committee flag on the profile).
//   - Officer roles: setting cc_officers { president, secretary }; the Treasurer stays in cc_treasurer, which the
//     budget, prizes and payouts screens already read.
//   - Quorum is 8 voting members (Culture Committee Guide). Administrators on the committee are the non-voting liaison.
const express = require('express');
const { q, one, many, audit, setting } = require('../db');
const { Bad, int, today } = require('../util');

const name = 'ccroster';
const QUORUM = 8;
const ROLES = [['president', 'President'], ['secretary', 'Secretary'], ['treasurer', 'Treasurer']];

const isAdmin = u => (u?.roles || []).includes('admin');
async function isMember(user) {
  if (isAdmin(user) || (user.roles || []).includes('ccm')) return true;
  const e = await one('SELECT culture_committee, active FROM employees WHERE id=$1', [user.id]);
  return !!(e && e.active && e.culture_committee);
}
async function perms(user) {
  return [...((await isMember(user)) ? ['ccroster.view'] : []), ...(isAdmin(user) ? ['ccroster.manage'] : [])];
}
async function officers() {
  const o = (await setting('cc_officers', {})) || {};
  const t = await setting('cc_treasurer', null);
  return { president: o.president ? Number(o.president) : null, secretary: o.secretary ? Number(o.secretary) : null, treasurer: t ? Number(t) : null };
}
async function saveSetting(key, value) {
  await q(`INSERT INTO settings (key, value) VALUES ($1, $2::jsonb) ON CONFLICT (key) DO UPDATE SET value=EXCLUDED.value`, [key, JSON.stringify(value)]);
}

const r = express.Router();
const gate = admin => async (req, res, next) => {
  if (!req.user) return res.status(401).json({ error: 'Please sign in.' });
  if (req.user.must_change) return res.status(403).json({ error: 'Please set a new password first.', mustChange: true });
  if (admin ? !isAdmin(req.user) : !(await isMember(req.user))) return res.status(403).json({ error: admin ? 'Only an Administrator can change the committee roster.' : 'The roster is for Culture Committee members.' });
  next();
};

r.get('/cc/roster', gate(false), async (req, res) => {
  const admin = isAdmin(req.user);
  const year = int(req.query.year || today().slice(0, 4), 'Year', { min: 2025, max: 2100 });
  const off = await officers();
  const rows = await many(`SELECT e.id, e.first_name || ' ' || e.last_name AS name, e.title, COALESCE(d.name,'') AS dept, COALESCE(m.name,'') AS market,
      COALESCE(b.name,'') AS branch, 'admin' = ANY(e.roles) AS liaison, 'ccm' = ANY(e.roles) AS ccm
    FROM employees e LEFT JOIN departments d ON d.id=e.department_id LEFT JOIN markets m ON m.id=e.market_id LEFT JOIN branches b ON b.id=e.branch_id
    WHERE e.active AND e.culture_committee AND e.emp_no NOT LIKE 'D-%' ORDER BY e.first_name, e.last_name`);
  const roleOf = id => (ROLES.find(([k]) => off[k] === id) || [])[1] || null;
  const order = p => (p.liaison ? 9 : ['President', 'Secretary', 'Treasurer'].indexOf(p.role) + 1 || 5);
  const members = rows.map(p => ({ id: p.id, name: p.name, title: p.title, dept: p.dept, market: p.market, branch: p.branch, liaison: p.liaison, role: p.liaison ? 'Liaison' : roleOf(p.id), ccm: p.ccm }))
    .sort((a, b) => order(a) - order(b) || a.name.localeCompare(b.name));
  const voting = members.filter(m => !m.liaison);
  const byDept = {}; for (const m of voting) byDept[m.dept || 'No department'] = (byDept[m.dept || 'No department'] || 0) + 1;
  const out = { year, members, voting: voting.length, quorum: QUORUM, byDept, officers: off, manage: admin };
  if (admin) {
    // Attendance and this month's status come from the report card, so both pages always agree.
    const rc = await require('./ccreport').cards(year, null);
    const meetings = rc.months.map((mo, i) => ({ month: mo, date: (rc.cards.find(c => c.months[i].meeting_date) || { months: [] }).months[i]?.meeting_date || null })).filter(x => x.date);
    out.meetings = meetings;
    out.attendance = {};
    for (const c of rc.cards) {
      const cells = meetings.map(m => (c.months.find(x => x.month === m.month) || {}).meeting || 'none');
      const held = cells.filter(x => ['present', 'absent', 'excused'].includes(x));
      const last = c.months[c.months.length - 1];
      out.attendance[c.id] = { cells, attended: held.filter(x => x !== 'absent').length, marked: held.length, status: last ? { label: last.status, tone: last.tone, month: last.month } : null };
    }
  }
  res.json(out);
});

r.put('/cc/roster/officers', gate(true), async (req, res) => {
  const b = req.body || {};
  const cur = await officers();
  const next = { ...cur };
  for (const [k, label] of ROLES) {
    if (b[k] === undefined) continue;
    const id = b[k] ? int(b[k], label, { min: 1 }) : null;
    if (id && !(await one('SELECT 1 FROM employees WHERE id=$1 AND active AND culture_committee', [id]))) throw new Bad(`The ${label} has to be on the Culture Committee.`);
    next[k] = id;
  }
  const ids = Object.values(next).filter(Boolean);
  if (new Set(ids).size !== ids.length) throw new Bad('One person can hold only one officer role.');
  await saveSetting('cc_officers', { president: next.president, secretary: next.secretary });
  await saveSetting('cc_treasurer', next.treasurer);
  await audit(req.user.id, 'cc.officers', 'settings:cc_officers', next);
  res.json({ ok: true, officers: next });
});

r.post('/cc/roster/members', gate(true), async (req, res) => {
  const id = int((req.body || {}).employee_id, 'Employee', { min: 1 });
  const row = await one(`UPDATE employees SET culture_committee=true, updated_at=now() WHERE id=$1 AND active RETURNING first_name || ' ' || last_name AS name`, [id]);
  if (!row) throw new Bad('That employee was not found.');
  await audit(req.user.id, 'cc.member.add', 'employees:' + id);
  res.json({ ok: true, name: row.name });
});
r.delete('/cc/roster/members/:id', gate(true), async (req, res) => {
  const id = int(req.params.id, 'Employee', { min: 1 });
  const row = await one(`UPDATE employees SET culture_committee=false, updated_at=now() WHERE id=$1 AND culture_committee RETURNING id`, [id]);
  if (!row) throw new Bad('That person is not on the committee.');
  // Someone leaving the committee gives up any officer role.
  const off = await officers();
  if (Object.values(off).includes(id)) {
    if (off.treasurer === id) await saveSetting('cc_treasurer', null);
    await saveSetting('cc_officers', { president: off.president === id ? null : off.president, secretary: off.secretary === id ? null : off.secretary });
  }
  await audit(req.user.id, 'cc.member.remove', 'employees:' + id);
  res.json({ ok: true });
});

module.exports = { name, router: r, perms, QUORUM };
