'use strict';
// IT Help Desk (Eddie, Dec 16 2026): one place for sign-in support, kept apart from everything else.
//   Who: the IT help desk role (every market), Market admins (their own market only) and Administrators.
//   What: find a person and see their sign-in status (locked, waiting on a new password, starter password,
//         last active), unlock without changing the password, sign them out of every device, and reset or create
//         a sign-in (POST /api/admin/people/:id/account in src/routes/admin.js).
//   Never: hours, profiles, reports, roles, or contact details. Only Administrators help anyone who holds an
//          admin role, so a help desk account can't be used to take over a more powerful one.
//   Every action records how the person's identity was checked, and shows up in the Help Desk Log.
const express = require('express');
const { q, one, many, audit } = require('../db');
const A = require('../auth');
const security = require('../security');
const { Bad, int } = require('../util');

const name = 'helpdesk';

// How the caller confirmed it's really the person. Stored with every unlock and reset.
const VERIFY = {
  in_person: 'In person, checked their CNB badge or photo ID',
  callback: 'Called them back at the number HR has on file',
  manager: 'Their manager confirmed it is them',
  video: 'Video call with camera on, matched their photo'
};
function verifiedHow(body, { required }) {
  const v = String((body || {}).verified_how || '');
  if (!v) { if (required) throw new Bad('Choose how you confirmed it is really them.'); return null; }
  if (!VERIFY[v]) throw new Bad('Choose how you confirmed it is really them.');
  return v;
}
// Help desk and Market admins must record a check. Administrators are asked too, but may skip it.
const mustVerify = user => !(user.roles || []).includes('admin');

// Several resets by one person in a short time is unusual: tell the Administrators (Security alerts).
const BULK_RESETS = Number(process.env.ALERT_HELPDESK_RESETS || 10);
async function watchVolume(user) {
  const { n } = await one(`SELECT count(*)::int AS n FROM audit_log WHERE actor_id=$1 AND action IN ('account.reset','account.created','helpdesk.unlock')
    AND at > now() - interval '60 minutes'`, [user.id]);
  if (n >= BULK_RESETS) {
    await security.raise('helpdesk_volume', `${user.first_name} ${user.last_name} made ${n} sign-in resets or unlocks in the last hour.`, { key: `hd${user.id}` });
  }
}

async function perms(user) {
  return A.can(user, 'accounts.reset') ? ['helpdesk.use'] : [];
}

const r = express.Router();
const need = (req, res, next) => (req.user && !req.user.must_change && A.can(req.user, 'accounts.reset') ? next() : res.status(403).json({ error: "You don't have access to that." }));

async function target(req) {
  const e = await one('SELECT id, first_name, last_name, market_id, roles, active, username FROM employees WHERE id=$1', [int(req.params.id, 'id', { min: 1 })]);
  const m = A.marketScope(req.user);
  if (!e || (m && e.market_id !== m)) throw new Bad('That person was not found.', 404);
  if (e.id === req.user.id) throw new Bad('Use your own profile for your own sign-in.', 400);
  if (e.roles.length && !req.user.roles.includes('admin')) throw new Bad('This person has an admin role. Only an Administrator can help with their sign-in.', 403);
  return e;
}

const STATUS_COLS = `e.id, e.first_name, e.last_name, e.emp_no, e.username, e.active, e.must_change,
    (e.pass_hash IS NOT NULL) AS has_account, (e.locked_until IS NOT NULL AND e.locked_until > now()) AS locked, e.locked_until,
    (e.starter_until IS NOT NULL) AS on_starter, (e.totp_enabled_at IS NOT NULL) AS two_step, cardinality(e.roles) > 0 AS admin_role,
    mk.name AS market, b.name AS branch,
    (SELECT max(s.last_seen) FROM sessions s WHERE s.employee_id=e.id) AS last_active`;

// Search, plus everyone in scope who is locked out right now (so IT can see them before the phone rings).
r.get('/helpdesk/people', need, async (req, res) => {
  const m = A.marketScope(req.user);
  const s = String(req.query.q || '').trim().toLowerCase().slice(0, 60);
  const people = s.length < 2 ? [] : await many(
    `SELECT ${STATUS_COLS} FROM employees e JOIN markets mk ON mk.id=e.market_id LEFT JOIN branches b ON b.id=e.branch_id
      WHERE ($1::int IS NULL OR e.market_id=$1) AND e.emp_no NOT LIKE 'D-%'
        AND (lower(e.first_name||' '||e.last_name) LIKE '%'||$2||'%' OR lower(e.last_name||', '||e.first_name) LIKE '%'||$2||'%'
             OR lower(COALESCE(e.username,'')) LIKE '%'||$2||'%' OR lower(COALESCE(e.old_username,'')) LIKE '%'||$2||'%' OR lower(e.emp_no) = $2)
      ORDER BY e.active DESC, e.last_name, e.first_name LIMIT 25`, [m, s]);
  const locked = await many(
    `SELECT ${STATUS_COLS} FROM employees e JOIN markets mk ON mk.id=e.market_id LEFT JOIN branches b ON b.id=e.branch_id
      WHERE ($1::int IS NULL OR e.market_id=$1) AND e.locked_until > now() ORDER BY e.locked_until DESC LIMIT 50`, [m]);
  res.json({ people, locked, verify: VERIFY, mustVerify: mustVerify(req.user), market: m ? req.user.market : null });
});

// Unlock after too many wrong tries, without changing the password.
r.post('/helpdesk/people/:id/unlock', need, async (req, res) => {
  const e = await target(req);
  const how = verifiedHow(req.body, { required: mustVerify(req.user) });
  await q('UPDATE employees SET failed_logins=0, locked_until=NULL, updated_at=now() WHERE id=$1', [e.id]);
  await audit(req.user.id, 'helpdesk.unlock', `employee:${e.id}`, { verified_how: how });
  await watchVolume(req.user);
  res.json({ ok: true });
});

// Sign them out of every phone and computer (lost phone, shared computer). Their password stays the same.
r.post('/helpdesk/people/:id/signout', need, async (req, res) => {
  const e = await target(req);
  const how = verifiedHow(req.body, { required: false });
  const d = await q('DELETE FROM sessions WHERE employee_id=$1', [e.id]);
  await audit(req.user.id, 'helpdesk.signout', `employee:${e.id}`, { verified_how: how, devices: d.rowCount });
  res.json({ ok: true, devices: d.rowCount });
});

// Help Desk Log: every sign-in support action, newest first. Market admins see their own market only.
const LOG_ACTIONS = ['account.reset', 'account.created', 'helpdesk.unlock', 'helpdesk.signout', 'mfa.reset', 'username.changed'];
const LABEL = { 'account.reset': 'Reset password', 'account.created': 'Created sign-in', 'helpdesk.unlock': 'Unlocked', 'helpdesk.signout': 'Signed out everywhere', 'mfa.reset': 'Reset two-step', 'username.changed': 'Changed username' };
r.get('/helpdesk/log', need, async (req, res) => {
  const m = A.marketScope(req.user);
  const days = Math.min(365, Math.max(1, Number(req.query.days) || 90));
  const rows = await many(
    `SELECT a.at, a.action, a.detail, a.actor_id, ac.first_name || ' ' || ac.last_name AS by_name,
            t.id AS person_id, t.first_name || ' ' || t.last_name AS person, mk.name AS market
       FROM audit_log a
       JOIN employees t ON a.target = 'employee:' || t.id
       JOIN markets mk ON mk.id = t.market_id
       LEFT JOIN employees ac ON ac.id = a.actor_id
      WHERE a.action = ANY($1::text[]) AND a.at > now() - ($2 || ' days')::interval AND ($3::int IS NULL OR t.market_id=$3)
      ORDER BY a.at DESC LIMIT 500`, [LOG_ACTIONS, String(days), m]);
  res.json({
    days,
    rows: rows.map(x => ({ at: x.at, what: LABEL[x.action] || x.action, by: x.by_name || 'System', person: x.person, person_id: x.person_id, market: x.market,
      verified: x.detail && x.detail.verified_how ? (VERIFY[x.detail.verified_how] || x.detail.verified_how) : null, viewing_as: !!(x.detail && x.detail.viewing_as) }))
  });
});

module.exports = { name, router: r, perms, VERIFY, verifiedHow, mustVerify, watchVolume };
