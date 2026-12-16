'use strict';
const crypto = require('crypto');
const { one, q, audit } = require('./db');

const SESSION_HOURS = Number(process.env.SESSION_HOURS || 12);
const MAX_FAILS = 5;
const LOCK_MINUTES = 15;
const COOKIE = 'cc_session';

// ---- passwords (scrypt, built into Node) ----
// Cost settings follow the OWASP Password Storage Cheat Sheet's scrypt options (N=2^14, r=8, p=5 is listed as
// equivalent to N=2^17, r=8, p=1 and keeps memory at 16 MB per sign-in on a small server).
// Format: scrypt2$N$r$p$salt$key. Older "scrypt$salt$key" hashes (N=2^14, r=8, p=1) still verify and are
// upgraded the next time that person signs in.
const COST = { N: 16384, r: 8, p: 5 };
function hashPassword(pw) {
  const salt = crypto.randomBytes(16);
  const key = crypto.scryptSync(pw, salt, 64, COST);
  return `scrypt2$${COST.N}$${COST.r}$${COST.p}$${salt.toString('base64')}$${key.toString('base64')}`;
}
function checkPassword(pw, stored) {
  if (!stored) return false;
  let opts, s, k;
  if (stored.startsWith('scrypt2$')) {
    const [, N, r, p, s2, k2] = stored.split('$');
    opts = { N: Number(N), r: Number(r), p: Number(p) }; s = s2; k = k2;
    if (!(opts.N <= 1048576 && opts.r <= 32 && opts.p <= 16)) return false;
    opts.maxmem = 256 * opts.N * opts.r;
  } else if (stored.startsWith('scrypt$')) {
    [, s, k] = stored.split('$'); opts = { N: 16384, r: 8, p: 1 };
  } else return false;
  const want = Buffer.from(k, 'base64');
  const got = crypto.scryptSync(String(pw), Buffer.from(s, 'base64'), want.length, opts);
  return want.length === got.length && crypto.timingSafeEqual(want, got);
}
const needsRehash = stored => !String(stored || '').startsWith(`scrypt2$${COST.N}$${COST.r}$${COST.p}$`);
// Rules: 10+ characters, not all one type, not the username.
function passwordProblem(pw, username) {
  if (typeof pw !== 'string' || pw.length < 10) return 'Use at least 10 characters.';
  if (pw.length > 200) return 'That password is too long.';
  if (username && pw.toLowerCase().includes(String(username).toLowerCase())) return "Don't include your username.";
  const kinds = [/[a-z]/, /[A-Z]/, /[0-9]/, /[^A-Za-z0-9]/].filter(r => r.test(pw)).length;
  if (kinds < 2) return 'Mix at least two of: lowercase, uppercase, numbers, symbols.';
  return null;
}
// Readable temporary password an admin reads to an employee, e.g. "Maple-Rocket-4821".
const WORDS = 'Amber Anchor Aspen Beacon Bison Canyon Cedar Comet Coral Cotton Falcon Harbor Juniper Lantern Maple Mesa Meteor Orchard Pecan Prairie Quartz Ranger Rocket Saddle Sierra Spruce Summit Thunder Willow Yucca'.split(' ');
function tempPassword() {
  const w = () => WORDS[crypto.randomInt(WORDS.length)];
  return `${w()}-${w()}-${crypto.randomInt(1000, 10000)}`;
}

// ---- sessions ----
const sha = t => crypto.createHash('sha256').update(t).digest('hex');
function newToken() { return crypto.randomBytes(32).toString('base64url'); }

async function createSession(res, req, employeeId, { mfaOk = false } = {}) {
  const token = newToken();
  await q(
    `INSERT INTO sessions (token_hash, employee_id, expires_at, ip, user_agent, mfa_ok)
     VALUES ($1,$2, now() + ($3 || ' hours')::interval, $4, $5, $6)`,
    [sha(token), employeeId, String(SESSION_HOURS), req.ip, String(req.get('user-agent') || '').slice(0, 300), mfaOk]
  );
  res.cookie(COOKIE, token, {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    maxAge: SESSION_HOURS * 3600 * 1000,
    path: '/'
  });
}

function readCookie(req, name) {
  const raw = req.headers.cookie || '';
  for (const part of raw.split(';')) {
    const i = part.indexOf('=');
    if (i > 0 && part.slice(0, i).trim() === name) return decodeURIComponent(part.slice(i + 1).trim());
  }
  return null;
}

// Loads req.user when a valid session cookie is present.
// Calls a photo upload key may make (paths are relative to /api). Never publishing, never anything else.
const UPLOAD_KEY_ROUTES = [
  ['GET', /^\/admin\/import\/albums(\/\d+)?$/],
  ['POST', /^\/admin\/import\/albums(\/\d+\/photos)?$/],
  ['PATCH', /^\/admin\/import\/albums\/\d+$/],
  ['POST', /^\/admin\/import\/photo-batch(\/\d+\/done)?$/],
  ['DELETE', /^\/admin\/import\/photos\/\d+$/]
];
async function userFromUploadKey(req) {
  const key = String(req.get('x-photo-upload-key') || '');
  if (!/^[A-Za-z0-9_-]{30,100}$/.test(key)) return null;
  if (!UPLOAD_KEY_ROUTES.some(([m, rx]) => m === req.method && rx.test(req.path))) return null;
  // A key can fix an album's date but never publish it or confirm photo releases.
  if (req.method === 'PATCH' && req.body && ('status' in req.body || 'releasesConfirmed' in req.body)) return null;
  const u = await one(
    `SELECT e.id, e.first_name, e.last_name, e.username, e.roles, e.market_id, m.name AS market, e.active, e.emp_no
       FROM photo_upload_keys k JOIN employees e ON e.id = k.employee_id JOIN markets m ON m.id = e.market_id
      WHERE k.key_hash = $1 AND k.expires_at > now() AND k.revoked_at IS NULL`, [sha(key)]);
  if (!u || !u.active) return null;
  return Object.assign(u, { token_hash: null, mfa_ok: true, heldRoles: u.roles, mfaPending: null, must_change: false, uploadKey: true });
}

async function loadUser(req, res, next) {
  try {
    const token = readCookie(req, COOKIE);
    if (!token && req.get('x-photo-upload-key')) {
      const ku = await userFromUploadKey(req);
      if (ku) req.user = ku;
      return next();
    }
    if (token) {
      const u = await one(
        `SELECT e.id, e.first_name, e.last_name, e.username, e.roles, e.market_id, m.name AS market,
                e.must_change, e.active, e.emp_no, s.token_hash, s.mfa_ok, (e.totp_enabled_at IS NOT NULL) AS mfa_enrolled,
                s.view_as, (s.view_as_at > now() - interval '60 minutes') AS view_as_live,
                COALESCE(s.netlock_test_at > now() - interval '60 minutes', false) AS netlock_test
           FROM sessions s JOIN employees e ON e.id = s.employee_id JOIN markets m ON m.id = e.market_id
          WHERE s.token_hash = $1 AND s.expires_at > now()`,
        [sha(token)]
      );
      if (u && u.active) {
        // Two-step sign-in for admin roles: until this session has passed the code step, the person is
        // treated as a regular employee. Every permission check then fails closed.
        u.heldRoles = u.roles;
        u.mfaPending = null;
        if (u.roles.length && !u.mfa_ok) { u.mfaPending = u.mfa_enrolled ? 'verify' : 'setup'; u.roles = []; }
        req.user = u;
        q('UPDATE sessions SET last_seen = now() WHERE token_hash=$1', [u.token_hash]).catch(() => {});
        // "View as" (src/viewas.js): only a signed-in Administrator who passed two-step, within the hour.
        if (u.view_as && u.view_as_live && u.roles.includes('admin')) {
          const t = await one(
            `SELECT e.id, e.first_name, e.last_name, e.username, e.roles, e.market_id, m.name AS market,
                    e.must_change, e.active, e.emp_no FROM employees e JOIN markets m ON m.id = e.market_id WHERE e.id=$1`, [u.view_as]);
          if (t && t.active && t.id !== u.id) {
            req.viewAs = { adminId: u.id, adminName: `${u.first_name} ${u.last_name}`, targetId: t.id, targetName: `${t.first_name} ${t.last_name}` };
            Object.assign(t, { token_hash: u.token_hash, mfa_ok: true, heldRoles: t.roles, mfaPending: null, must_change: false, viewAs: req.viewAs });
            req.realUser = u;
            req.user = t;
            return require('./viewas').store.run(req.viewAs, next);
          }
        }
      }
    }
    next();
  } catch (e) { next(e); }
}

async function destroySession(req, res) {
  const token = readCookie(req, COOKIE);
  if (token) await q('DELETE FROM sessions WHERE token_hash=$1', [sha(token)]);
  res.clearCookie(COOKIE, { path: '/' });
}

async function login(req, res) {
  const username = String(req.body?.username || '').trim().toLowerCase();
  const password = String(req.body?.password || '');
  const generic = { error: 'That username and password combination is not right.' };
  if (!username || !password) return res.status(400).json(generic);
  const u = await one('SELECT id, pass_hash, failed_logins, locked_until, active, must_change, roles, totp_enabled_at, starter_until FROM employees WHERE lower(username)=$1', [username])
    // A username switched to the email name (eddie.montoya -> emontoya) still works, so nobody is locked out.
    || await one('SELECT id, pass_hash, failed_logins, locked_until, active, must_change, roles, totp_enabled_at, starter_until FROM employees WHERE lower(old_username)=$1 AND NOT EXISTS (SELECT 1 FROM employees x WHERE lower(x.username)=$1) ORDER BY id LIMIT 1', [username]);
  if (!u || !u.active) {
    checkPassword(password, 'scrypt$AAAA$AAAA');
    await audit(null, 'login.failed', `username:${username.slice(0, 60)}`, { ip: req.ip, unknown: true });
    await security().failedSignIn(req.ip);
    return res.status(401).json(generic);
  }
  if (u.locked_until && new Date(u.locked_until) > new Date()) {
    return res.status(423).json({ error: `Too many tries. Try again in ${LOCK_MINUTES} minutes or ask an admin to reset your password.` });
  }
  if (!checkPassword(password, u.pass_hash)) {
    const fails = u.failed_logins + 1;
    if (fails >= MAX_FAILS) {
      await q(`UPDATE employees SET failed_logins=0, locked_until = now() + ($2 || ' minutes')::interval WHERE id=$1`, [u.id, String(LOCK_MINUTES)]);
      await audit(u.id, 'login.locked', `employee:${u.id}`);
    } else {
      await q('UPDATE employees SET failed_logins=$2 WHERE id=$1', [u.id, fails]);
    }
    await audit(u.id, 'login.failed', `employee:${u.id}`, { ip: req.ip });
    await security().failedSignIn(req.ip);
    return res.status(401).json(generic);
  }
  // Launch starter password (src/modules/signins.js): shared, so it only opens accounts that have never been used,
  // never opens an admin-role account, and stops working after the admin-set number of days.
  if (u.starter_until) {
    await q('UPDATE employees SET failed_logins=0 WHERE id=$1', [u.id]);
    if (u.roles.length) {
      await audit(u.id, 'login.starter_refused', `employee:${u.id}`, { ip: req.ip, why: 'admin role' });
      return res.status(403).json({ error: 'The starter password can\'t be used on an account with admin tools. Ask an Administrator for your own temporary password.' });
    }
    if (new Date(u.starter_until) < new Date()) {
      await audit(u.id, 'login.starter_refused', `employee:${u.id}`, { ip: req.ip, why: 'expired' });
      return res.status(401).json({ error: 'Your starter password has expired. Ask an admin or the IT help desk for a new temporary password.' });
    }
  }
  await q('UPDATE employees SET failed_logins=0, locked_until=NULL WHERE id=$1', [u.id]);
  if (u.starter_until) await audit(u.id, 'login.starter', `employee:${u.id}`, { ip: req.ip });
  if (!u.starter_until && needsRehash(u.pass_hash)) await q('UPDATE employees SET pass_hash=$2 WHERE id=$1', [u.id, hashPassword(password)]);
  const needsMfa = u.roles.length > 0;
  await createSession(res, req, u.id, { mfaOk: !needsMfa });
  await audit(u.id, 'login.ok', `employee:${u.id}`, { ip: req.ip, mfa: needsMfa ? 'pending' : 'not required' });
  res.json({ ok: true, mustChange: u.must_change, mfa: needsMfa ? (u.totp_enabled_at ? 'verify' : 'setup') : null });
}
// Loaded lazily: security.js needs db.js, which is already loaded here.
const security = () => require('./security');

// ---- guards ----
function requireUser(req, res, next) {
  if (!req.user) return res.status(401).json({ error: 'Please sign in.' });
  if (req.user.must_change && !req.allowMustChange) return res.status(403).json({ error: 'Please set a new password first.', mustChange: true });
  next();
}
// Roles: admin (everything), mkt (Marketing), comp (Compliance), ccm (Culture Committee), mkta (Market admin), it (IT help desk)
const can = (user, perm) => {
  const r = user?.roles || [];
  if (r.includes('admin')) return true;
  const P = {
    // Marketing creates ticketed events only (Eddie, Dec 15 2026): no volunteer opportunities, no CNB or off-the-clock events.
    'opps.create': ['mkta'],
    'opps.createVolunteer': ['mkta'],
    'tickets.manage': ['mkt', 'mkta'],
    'rosters.view': ['ccm', 'mkta'],
    'kiosk.run': ['ccm'],
    'people.view': ['mkta'],
    'accounts.reset': ['mkta', 'it'],   // IT help desk: find people and reset sign-ins, nothing else
    'people.edit': ['mkta'],
    'hours.approve': ['mkta'],
    'reports.hours': ['comp', 'mkta'],
    'reports.cra': ['comp'],
    'usage.view': [],           // App usage (who opens which pages): Administrators only, not Compliance (Eddie, Dec 15 2026)
    'roster.import': [],
    'data.import': [],          // real-data import tools and clearing sample data: Administrators only
    'photos.manage': ['mkt'],   // event photo albums: Marketing and Administrators
    'content.manage': ['mkt', 'ccm'],  // Content library for games: Marketing and the Culture Committee
    'content.review': ['comp'],        // Compliance marks product and money items reviewed
    'the601.view': ['mkt', 'ccm', 'comp'],  // The 601 info library: admin side only (has internal Products guide wording)
    'the601.manage': ['mkt', 'ccm'],        // add, edit, retire, mark checked
    'the601.approve': ['comp'],             // approve Ledger tips on 601 items (Administrators too, never their own)
    'assistant.review': ['comp'],           // chat helper question log (Administrators can also change its settings)
    'email.draft': ['ccm', 'mkt'],          // email from culture@cnbtx.com: write drafts (Administrators send)
    'email.send': [],
    'meetings.manage': ['ccm'],             // Culture Committee standing meeting: change or cancel a date, edit the series
    'roles.assign': [],
    'texts.send': [],           // mass texts: Administrators only for now
    'settings.edit': [],
    'contacts.export': [],      // decrypted contact list (mail merge): Administrators only, logged and alerted
    'security.view': [],        // security alerts and two-step resets: Administrators only
    'access.view': ['comp'],    // annual user access review: Compliance reads and exports, Administrators run it (Eddie, Dec 16 2026)
    'access.manage': []
  }[perm] || [];
  return r.some(x => P.includes(x));
};
// Market admins (and only they) are limited to the market on their own profile.
const marketScope = user => (user.roles.includes('admin') ? null : (user.roles.includes('mkta') ? user.market_id : null));
const isAdminish = user => (user?.roles || []).length > 0;
// Executives see all of CNB with each market broken out (Eddie, Dec 13 2026): Administrators, anyone an admin
// marks as an executive, and officer titles EVP, SVP, CEO, President or Chief ... from the HR roster.
const EXEC_TITLE = /\b(EVP|SVP|CEO|COO|CFO|CIO|CCO|CLO|President|Chief|Executive Vice)\b/i;
async function isExecutive(user) {
  if (!user) return false;
  if ((user.roles || []).includes('admin')) return true;
  const e = await one('SELECT executive, officer_title FROM employees WHERE id=$1', [user.id]);
  return !!(e && (e.executive || EXEC_TITLE.test(e.officer_title || '')));
}

function requirePerm(...perms) {
  return (req, res, next) => {
    if (!req.user) return res.status(401).json({ error: 'Please sign in.' });
    if (req.user.must_change) return res.status(403).json({ error: 'Please set a new password first.', mustChange: true });
    if (!perms.some(p => can(req.user, p))) return res.status(403).json({ error: "You don't have access to that." });
    next();
  };
}

module.exports = {
  hashPassword, checkPassword, needsRehash, passwordProblem, tempPassword,
  loadUser, login, destroySession, createSession,
  requireUser, requirePerm, can, marketScope, isAdminish, isExecutive, EXEC_TITLE, sha, newToken
};
