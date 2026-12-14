'use strict';
// Sign-ins at launch (Eddie, Dec 13 2026):
//  - Usernames for everyone from their CNB work email (emontoya@cnbtx.com -> emontoya); admins can change one.
//  - A starter password an Administrator types once. It is stored only as a hash and never shown again.
//    Because everyone gets the same one, it is fenced in (see src/auth.js login):
//      * only for accounts never used before; first sign-in forces a new password and nothing else works until then
//      * stops working after an admin-set number of days (default 14)
//      * never given to, or accepted for, anyone with an admin role (they get their own temp password + two-step)
//      * the usual lockout (5 wrong tries = 15 minutes) and per-address sign-in rate limit still apply
//      * people can't pick it as their own password later
//    Admins see who hasn't activated yet and who activated with it (with the network address), and can turn it off.
const express = require('express');
const { q, one, many, audit, setting } = require('../db');
const A = require('../auth');
const U = require('../usernames');
const { Bad, int } = require('../util');

const name = 'signins';
const KEY = 'starter_password';
const DEFAULT_DAYS = 14;

async function migrate(pool) {
  // When set, this account's password is the shared starter password, good until this time.
  await pool.query('ALTER TABLE employees ADD COLUMN IF NOT EXISTS starter_until timestamptz');
  // The username someone had before it was switched to their email name. It still signs them in, so nobody is
  // locked out by the switch (src/auth.js login).
  await pool.query('ALTER TABLE employees ADD COLUMN IF NOT EXISTS old_username text');
  await pool.query('CREATE INDEX IF NOT EXISTS employees_old_username ON employees(lower(old_username)) WHERE old_username IS NOT NULL');
  await switchAllOnce(pool);
}

// One time (Eddie, Dec 13 2026): every existing username becomes the work email name (eddie.montoya -> emontoya).
// Demo sign-ins and people without a CNB work email are left alone. If the email name is already someone else's,
// a number is added. Runs once per database; later renames go through the Sign-ins page or the person page.
const ONCE_KEY = 'usernames_from_email_v1';
async function switchAllOnce(pool) {
  const done = await pool.query('SELECT 1 FROM settings WHERE key=$1', [ONCE_KEY]);
  if (done.rowCount) return;
  const rows = (await pool.query(`SELECT id, username, work_email FROM employees WHERE emp_no NOT LIKE 'D-%' AND username IS NOT NULL ORDER BY id`)).rows;
  const taken = async (name, id) => (await pool.query('SELECT 1 FROM employees WHERE (lower(username)=$1 OR lower(old_username)=$1) AND id<>$2', [name, id])).rowCount > 0;
  const changed = [];
  for (const e of rows) {
    const want = U.fromWorkEmail(e.work_email);
    if (!want || e.username === want) continue;
    let to = want;
    for (let i = 2; await taken(to, e.id); i++) to = `${want.slice(0, 37)}${i}`;
    await pool.query('UPDATE employees SET old_username=$2, username=$3, updated_at=now() WHERE id=$1', [e.id, e.username, to]);
    changed.push({ id: e.id, from: e.username, to });
  }
  await pool.query('INSERT INTO settings (key, value) VALUES ($1,$2) ON CONFLICT (key) DO NOTHING',
    [ONCE_KEY, JSON.stringify({ at: new Date().toISOString(), changed: changed.length })]);
  if (changed.length) {
    await pool.query("INSERT INTO audit_log (actor_id, action, target, detail) VALUES (NULL, 'usernames.from_email', 'employees', $1)",
      [JSON.stringify({ changed: changed.length, automatic: true })]);
    console.log(`Usernames: switched ${changed.length} to the work email name (old usernames still sign in).`);
  }
}
const isAdmin = u => (u?.roles || []).includes('admin') && !u.viewAs;
async function perms(user) {
  const out = [];
  if (A.can(user, 'people.view') || A.can(user, 'accounts.reset')) out.push('signins.view');
  if (isAdmin(user)) out.push('signins.manage');
  return out;
}
const fresh = req => !!req.user && !req.user.must_change;
const needView = (req, res, next) => (fresh(req) && (A.can(req.user, 'people.view') || A.can(req.user, 'accounts.reset')) ? next() : res.status(403).json({ error: "You don't have access to that." }));
const needAdmin = (req, res, next) => (fresh(req) && isAdmin(req.user) ? next() : res.status(403).json({ error: 'Only Administrators can do that.' }));

async function starter() { const s = await setting(KEY, null); return s && s.hash ? s : null; }
async function isStarter(pw) { const s = await starter(); return !!(s && A.checkPassword(pw, s.hash)); }

// Market admins only see their own market (same rule as the People page).
const scope = user => A.marketScope(user);

const r = express.Router();

r.get('/admin/signins', needView, async (req, res) => {
  const s = await starter();
  const m = scope(req.user);
  const people = await many(`SELECT e.id, e.first_name, e.last_name, e.username, e.roles, e.work_email, e.pass_hash IS NOT NULL AS has_account,
      e.must_change, e.starter_until, mk.name AS market
    FROM employees e JOIN markets mk ON mk.id=e.market_id
    WHERE e.active AND e.emp_no NOT LIKE 'D-%' AND ($1::int IS NULL OR e.market_id=$1) ORDER BY e.last_name, e.first_name`, [m]);
  const now = new Date();
  const c = { active: people.length, activated: 0, waiting: 0, starterWaiting: 0, starterExpired: 0, noSignin: 0, readyForStarter: 0, noWorkEmail: 0, adminNoSignin: 0, usernameDiffers: 0 };
  const waiting = [];
  const noEmail = [];
  for (const p of people) {
    const emailName = U.fromWorkEmail(p.work_email);
    if (!emailName) c.noWorkEmail++;
    if (emailName && p.username !== emailName) c.usernameDiffers++;
    if (!p.has_account) {
      c.noSignin++;
      if (p.roles.length) c.adminNoSignin++;
      else if (emailName) c.readyForStarter++;
      if (!emailName) noEmail.push({ id: p.id, name: `${p.first_name} ${p.last_name}`, market: p.market });
    } else if (p.must_change) {
      c.waiting++;
      const expired = !!(p.starter_until && new Date(p.starter_until) < now);
      if (p.starter_until) { if (expired) c.starterExpired++; else c.starterWaiting++; }
      waiting.push({ id: p.id, name: `${p.first_name} ${p.last_name}`, username: p.username, market: p.market,
        kind: p.starter_until ? 'starter' : 'temp', until: p.starter_until, expired });
    } else c.activated++;
  }
  // Who signed in with the starter password (last 60 days), so anyone who says "that wasn't me" can be checked.
  const used = await many(`SELECT DISTINCT ON (a.actor_id) a.actor_id AS id, e.first_name || ' ' || e.last_name AS name, e.username, a.at, a.detail->>'ip' AS ip
    FROM audit_log a JOIN employees e ON e.id=a.actor_id
    WHERE a.action='login.starter' AND a.at > now() - interval '60 days' AND ($1::int IS NULL OR e.market_id=$1)
    ORDER BY a.actor_id, a.at`, [m]);
  used.sort((x, y) => new Date(y.at) - new Date(x.at));
  // Switched usernames: the old one still works, but people who already use the app should hear the new one.
  const renamed = await many(`SELECT e.id, e.first_name || ' ' || e.last_name AS name, e.old_username AS "from", e.username AS "to",
      (e.pass_hash IS NOT NULL AND NOT e.must_change) AS in_use
    FROM employees e WHERE e.active AND e.old_username IS NOT NULL AND e.emp_no NOT LIKE 'D-%' AND ($1::int IS NULL OR e.market_id=$1)
    ORDER BY in_use DESC, e.last_name, e.first_name`, [m]);
  res.json({
    starter: s ? { set: true, days: s.days, setAt: s.set_at, setBy: s.set_by } : { set: false, days: DEFAULT_DAYS },
    counts: c, waiting, noEmail, renamed, used: used.slice(0, 200), canManage: isAdmin(req.user)
  });
});

// Set or change the starter password and how many days it lasts. Blank password = keep the current one, change days only.
r.put('/admin/signins/starter', needAdmin, async (req, res) => {
  const b = req.body || {};
  const days = int(b.days, 'Days', { min: 1, max: 60 });
  const cur = await starter();
  const pw = String(b.password || '');
  if (!pw && !cur) throw new Bad('Type the starter password.');
  if (pw) {
    const prob = A.passwordProblem(pw);
    if (prob) throw new Bad(prob);
    if (pw !== String(b.confirm || '')) throw new Bad("The two passwords don't match.");
  }
  const val = { hash: pw ? A.hashPassword(pw) : cur.hash, days, set_at: pw ? new Date().toISOString() : cur.set_at,
    set_by: pw ? `${req.user.first_name} ${req.user.last_name}` : cur.set_by };
  await q(`INSERT INTO settings (key, value) VALUES ($1,$2) ON CONFLICT (key) DO UPDATE SET value=EXCLUDED.value`, [KEY, JSON.stringify(val)]);
  await audit(req.user.id, pw ? 'starter.set' : 'starter.days', 'settings:starter_password', { days });
  res.json({ ok: true });
});

// Turn it off: forget it, and every account still waiting on it stops opening right away.
r.delete('/admin/signins/starter', needAdmin, async (req, res) => {
  await q('DELETE FROM settings WHERE key=$1', [KEY]);
  const n = await q('UPDATE employees SET starter_until=now() WHERE starter_until > now()');
  await audit(req.user.id, 'starter.off', 'settings:starter_password', { stopped: n.rowCount });
  res.json({ ok: true, stopped: n.rowCount });
});

// Give the starter password to everyone eligible: active, no admin role, a CNB work email, and no sign-in yet.
// renew: also restart the clock for people still waiting on the starter password (and give them the current one).
r.post('/admin/signins/launch', needAdmin, async (req, res) => {
  const s = await starter();
  if (!s) throw new Bad('Set the starter password first.');
  const renew = !!(req.body || {}).renew;
  const rows = await many(`SELECT id, first_name, last_name, username, work_email, pass_hash IS NOT NULL AS has_account, starter_until
    FROM employees WHERE active AND cardinality(roles)=0 AND emp_no NOT LIKE 'D-%'
      AND (pass_hash IS NULL OR ($1 AND must_change AND starter_until IS NOT NULL)) ORDER BY id`, [renew]);
  let created = 0, renewed = 0, numbered = [];
  for (const e of rows) {
    const emailName = U.fromWorkEmail(e.work_email);
    if (!emailName) continue; // Friends & family and anyone without a CNB work email: never on the starter password
    let username = e.username;
    if (!username) {
      username = await U.unique(emailName, e.id);
      if (username !== emailName) numbered.push({ name: `${e.first_name} ${e.last_name}`, username });
    }
    await q(`UPDATE employees SET username=$2, pass_hash=$3, must_change=true, starter_until=now() + make_interval(days => $4),
        failed_logins=0, locked_until=NULL, updated_at=now() WHERE id=$1`, [e.id, username, s.hash, s.days]);
    if (e.has_account) renewed++; else created++;
  }
  await audit(req.user.id, 'starter.launch', 'employees', { created, renewed, days: s.days });
  res.json({ ok: true, created, renewed, days: s.days, numbered });
});

// Usernames from work email for everyone. dry: show what would change. include_signed_in: also rename people who
// already use the app (they must be told). Demo sign-ins are never touched.
r.post('/admin/signins/usernames', needAdmin, async (req, res) => {
  const b = req.body || {};
  const dry = !!b.dry, all = !!b.include_signed_in;
  const rows = await many(`SELECT id, first_name, last_name, username, work_email, pass_hash IS NOT NULL AS has_account, must_change
    FROM employees WHERE active AND emp_no NOT LIKE 'D-%' ORDER BY id`);
  const changes = [], skippedInUse = [];
  let noEmail = 0;
  for (const e of rows) {
    const want = U.fromWorkEmail(e.work_email);
    if (!want) { if (!e.username) noEmail++; continue; }
    if (e.username === want) continue;
    const inUse = e.has_account && !e.must_change;
    if (e.username && inUse && !all) { skippedInUse.push({ id: e.id, name: `${e.first_name} ${e.last_name}`, from: e.username, to: want }); continue; }
    const to = dry ? ((await U.taken(want, e.id)) ? `${want}2` : want) : await U.unique(want, e.id);
    changes.push({ id: e.id, name: `${e.first_name} ${e.last_name}`, from: e.username, to, inUse, numbered: to !== want });
    if (!dry) await q('UPDATE employees SET old_username=COALESCE($3, old_username), username=$2, updated_at=now() WHERE id=$1', [e.id, to, e.username]);
  }
  if (!dry && changes.length) await audit(req.user.id, 'usernames.from_email', 'employees', { changed: changes.length, include_signed_in: all });
  res.json({ ok: true, dry, changes, skippedInUse, noEmail });
});

// Change one person's username (People > person).
r.post('/admin/people/:id/username', async (req, res) => {
  if (!fresh(req) || !A.can(req.user, 'people.edit')) return res.status(403).json({ error: "You don't have access to that." });
  const id = int(req.params.id, 'id', { min: 1 });
  const e = await one('SELECT id, username, roles, market_id FROM employees WHERE id=$1', [id]);
  const m = scope(req.user);
  if (!e || (m && e.market_id !== m)) throw new Bad('That person was not found.', 404);
  if (e.roles.length && !req.user.roles.includes('admin')) throw new Bad('Only an Administrator can change the username of someone with an admin role.', 403);
  const name = String((req.body || {}).username || '').trim().toLowerCase();
  if (!U.RULE.test(name)) throw new Bad(U.RULE_TEXT);
  if (name === e.username) return res.json({ ok: true, username: name });
  if (await U.taken(name, id)) throw new Bad(`The username ${name} is already taken.`, 409);
  await q('UPDATE employees SET old_username=COALESCE($3, old_username), username=$2, updated_at=now() WHERE id=$1', [id, name, e.username]);
  await audit(req.user.id, 'username.changed', `employee:${id}`, { from: e.username, to: name });
  res.json({ ok: true, username: name });
});

// What the Create sign-in form pre-fills.
r.get('/admin/people/:id/username-suggestion', async (req, res) => {
  if (!fresh(req) || (!A.can(req.user, 'people.edit') && !A.can(req.user, 'accounts.reset'))) return res.status(403).json({ error: "You don't have access to that." });
  const e = await one('SELECT id, first_name, last_name, username, work_email, market_id FROM employees WHERE id=$1', [int(req.params.id, 'id', { min: 1 })]);
  const m = scope(req.user);
  if (!e || (m && e.market_id !== m)) throw new Bad('That person was not found.', 404);
  const fromEmail = U.fromWorkEmail(e.work_email);
  res.json({ username: e.username || await U.unique(U.suggested(e), e.id), fromEmail: !!fromEmail, current: e.username });
});

module.exports = { name, migrate, router: r, perms, isStarter, DEFAULT_DAYS };
