'use strict';
// Bank-network lock: chosen sections of the app answer only from the bank's own internet addresses, while
// signing in and the rest of the app keep working anywhere.
//
// Built switched OFF (Eddie, Dec 14 2026: "build it, but not activate it"). Three ways to try it safely:
//   - Test as if off-network: only the Administrator who turns it on sees the "bank network only" screen,
//     for an hour, on their own session. Works while the master switch is off.
//   - Dry run: with the master switch on, nobody is blocked; every request that WOULD be blocked is logged.
//   - "Check an address": type any address to see if the list covers it.
//
// Where the address comes from: Render's proxy adds the visitor's address as the LAST entry of X-Forwarded-For,
// and the app trusts exactly one proxy hop (TRUST_PROXY=1 in render.yaml), so req.ip is that entry. Anything a
// visitor puts in the header themselves sits to the left of it and is ignored. The Security page shows the full
// chain so IT can confirm from the bank network that the address the app sees is the bank's public address.
//
// Lock-out guards:
//   - It can't be switched on (blocking) unless the Administrator's current address is on the list.
//   - This settings page is never blocked, but from outside the bank it can only turn the lock off or back to
//     dry run, and doing that raises a security alert.
//   - Break glass: NETLOCK_FORCE_OFF=true in the hosting dashboard turns all blocking off after a restart.
const net = require('net');
const express = require('express');
const { q, one, many, audit, setting } = require('./db');

// ---- sections that can be protected ----
// Add a line here (or export netSections from a feature module in src/modules) to make a new area protectable.
// api / pages: server paths (regular expressions). except: paths inside them that stay open.
// hash: app screens (start of the #/ address) that show the "bank network only" screen without loading.
const BUILT_IN = [
  { key: 'hub', label: 'Team Hub', desc: 'The Product and Marketing workspace at /hub (plans, surveys builder, brainstorms). Employee survey links stay open.',
    api: [/^\/api\/hub(\/|$)/], hash: [], pages: [/^\/hub(\/|$)/], except: [/^\/hub\/s\/\d+$/] },
  { key: 'admin', label: 'Admin Desk tools', desc: 'Everything under Admin Desk: people, approvals, reports and exports, imports, texting, email, settings.',
    api: [/^\/api\/admin(\/|$)/], hash: ['#/admin'] },
  { key: 'training', label: 'Training', desc: 'Lessons and quizzes for employees, and the lesson builder.',
    api: [/^\/api\/training(\/|$)/, /^\/api\/admin\/training(\/|$)/], hash: ['#/training', '#/admin/training'] },
  { key: 'committee', label: 'Culture Committee hub', desc: 'Committee meetings, budgets, roster, subcommittees, prizes and report cards.',
    api: [/^\/api\/committee(\/|$)/, /^\/api\/cc(\/|$)/], hash: ['#/committee', '#/cc'] },
  { key: 'dashboard', label: 'Dashboard', desc: 'The volunteer dashboard. Office TVs paired with a code are not affected.',
    api: [/^\/api\/dashboard(\/|$)/], hash: ['#/dashboard'] },
  { key: 'ledger', label: 'Ledger chat helper', desc: 'The AI chat helper for employees.',
    api: [/^\/api\/assistant(\/|$)/], hash: ['#/ask'] }
];
function sections() {
  let extra = [];
  try { extra = require('./modules').mods.flatMap(m => m.netSections || []); } catch (e) { /* modules not loaded */ }
  return BUILT_IN.concat(extra);
}
// The settings page itself is never blocked, so nobody can lock the page that unlocks it.
const ALWAYS_OPEN = /^\/api\/admin\/netlock(\/|$)/;

const DEFAULTS = { enabled: false, dry_run: true, ranges: [], sections: ['hub', 'admin'] };
const forceOff = () => String(process.env.NETLOCK_FORCE_OFF || '').toLowerCase() === 'true';
const TEST_MINUTES = 60;

// ---- addresses and ranges ----
function normIp(ip) {
  let s = String(ip || '').trim();
  if (s.startsWith('::ffff:') && net.isIPv4(s.slice(7))) s = s.slice(7);
  return net.isIP(s) ? s : null;
}
const PRIVATE4 = [['10.0.0.0', 8], ['172.16.0.0', 12], ['192.168.0.0', 16], ['127.0.0.0', 8], ['169.254.0.0', 16], ['100.64.0.0', 10]];
// Returns { cidr, family, base, prefix, private } or throws a message a person can act on.
function parseRange(input) {
  const raw = String(input || '').trim();
  if (!raw) throw new Error('Enter an address or range.');
  const [addr, pre, more] = raw.split('/');
  if (more !== undefined) throw new Error(`"${raw}" isn't a valid address or range.`);
  const ip = normIp(addr);
  if (!ip) throw new Error(`"${raw}" isn't a valid address. Use a form like 203.0.113.10 or 203.0.113.0/28.`);
  const family = net.isIPv4(ip) ? 4 : 6;
  const max = family === 4 ? 32 : 128;
  const prefix = pre === undefined ? max : Number(pre);
  if (!/^\d+$/.test(String(pre === undefined ? max : pre)) || prefix < 0 || prefix > max) throw new Error(`"${raw}" has a range size that isn't valid (use /0 to /${max}).`);
  // A very wide range would let in much of the internet; IT should send the bank's specific public addresses.
  const minPrefix = family === 4 ? 16 : 32;
  if (prefix < minPrefix) throw new Error(`"${raw}" covers too many addresses. Ranges must be /${minPrefix} or smaller.`);
  const bl = new net.BlockList();
  for (const [b, p] of PRIVATE4) bl.addSubnet(b, p, 'ipv4');
  bl.addSubnet('fc00::', 7, 'ipv6'); bl.addSubnet('fe80::', 10, 'ipv6'); bl.addAddress('::1', 'ipv6');
  const priv = bl.check(ip, family === 4 ? 'ipv4' : 'ipv6');
  return { cidr: prefix === max ? ip : `${ip}/${prefix}`, family, base: ip, prefix, private: priv };
}
function listOf(ranges) {
  const bl = new net.BlockList();
  for (const r of ranges || []) {
    try { const p = parseRange(r.cidr); bl.addSubnet(p.base, p.prefix, p.family === 4 ? 'ipv4' : 'ipv6'); } catch (e) { /* skipped; saved ranges are validated */ }
  }
  return bl;
}
function inRanges(ip, ranges) {
  const a = normIp(ip);
  if (!a || !(ranges || []).length) return false;
  return listOf(ranges).check(a, net.isIPv4(a) ? 'ipv4' : 'ipv6');
}
function matchedRange(ip, ranges) {
  const a = normIp(ip);
  if (!a) return null;
  return (ranges || []).find(r => inRanges(a, [r])) || null;
}

// ---- settings (cached briefly so every request doesn't read the database) ----
let cache = null;
async function settings() {
  if (cache && cache.until > Date.now()) return cache.v;
  const v = { ...DEFAULTS, ...(await setting('netlock', {})) };
  cache = { v, until: Date.now() + 10000 };
  return v;
}
const clearCache = () => { cache = null; };

// Which protected section (if any) a request path belongs to, among the chosen ones.
function sectionFor(pathname, chosen, kind = 'api') {
  for (const s of sections()) {
    if (!chosen.includes(s.key)) continue;
    const pats = kind === 'api' ? s.api || [] : s.pages || [];
    if (pats.some(re => re.test(pathname)) && !(s.except || []).some(re => re.test(pathname))) return s;
  }
  return null;
}

// One log line per person (or address), section and kind every 10 minutes: enough to see who is affected
// without filling the audit log when a screen makes many calls.
const lastLogged = new Map();
async function logOnce(action, req, sec, ip, test) {
  const who = req.realUser?.id || req.user?.id || null;
  const key = `${action}|${who || ip}|${sec.key}`;
  const now = Date.now();
  if ((lastLogged.get(key) || 0) > now - 10 * 60 * 1000) return;
  lastLogged.set(key, now);
  if (lastLogged.size > 5000) for (const [k, t] of lastLogged) if (t < now - 10 * 60 * 1000) lastLogged.delete(k);
  await audit(who, action, `section:${sec.key}`, { ip, path: req.originalUrl.split('?')[0].slice(0, 200), method: req.method, ...(test ? { test: true } : {}) });
}

// Would this request be blocked from a section? Same rules as decide(), without logging. For the app's screens.
async function blockedFor(req) {
  if (forceOff()) return { test: false, sections: [] };
  const s = await settings();
  const tester = req.realUser || req.user;
  const test = !!(tester && tester.netlock_test);
  const off = test || (s.enabled && !s.dry_run && !inRanges(normIp(req.ip), s.ranges));
  return { test, sections: off ? sections().filter(x => (s.sections || []).includes(x.key)).map(x => ({ key: x.key, label: x.label, hash: x.hash || [] })) : [] };
}

// The decision for one request: null = let it through, otherwise { section, test }.
async function decide(req, kind) {
  if (forceOff()) return null;
  const pathname = req.originalUrl.split('?')[0];
  if (ALWAYS_OPEN.test(pathname)) return null;
  const s = await settings();
  const sec = sectionFor(pathname, s.sections || [], kind);
  if (!sec) return null;
  const ip = normIp(req.ip);
  // Test as if off-network: this Administrator's own session only, master switch on or off.
  const tester = req.realUser || req.user;
  if (tester && tester.netlock_test) {
    await logOnce('netlock.test_block', req, sec, ip, true);
    return { section: sec, test: true };
  }
  if (!s.enabled) return null;
  if (inRanges(ip, s.ranges)) return null;
  if (s.dry_run) { await logOnce('netlock.would_block', req, sec, ip); return null; }
  await logOnce('netlock.blocked', req, sec, ip);
  return { section: sec, test: false };
}

const MESSAGE = 'This part of Community Connection is available on the bank network only. Connect to CNB Wi-Fi or a bank computer and try again.';
async function apiGuard(req, res, next) {
  try {
    const d = await decide(req, 'api');
    if (!d) return next();
    res.status(403).json({ error: MESSAGE, networkOnly: true, section: d.section.label, test: d.test });
  } catch (e) { next(e); }
}
const PAGE = require('path').join(__dirname, '..', 'public', 'network-only.html');
async function pageGuard(req, res, next) {
  try {
    if (req.method !== 'GET' && req.method !== 'HEAD') return next();
    const d = await decide(req, 'pages');
    if (!d) return next();
    res.status(403).set('Cache-Control', 'no-store').sendFile(PAGE);
  } catch (e) { next(e); }
}

// ---- Administrator settings (Admin Desk > Bank Network Lock) ----
const A = require('./auth');
const security = require('./security');
const r = express.Router();
const adminOnly = A.requirePerm('security.view');
const wrap = fn => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
class Bad extends Error { constructor(m, status = 400) { super(m); this.status = status; } }

function you(req, s) {
  const ip = normIp(req.ip);
  const m = matchedRange(ip, s.ranges);
  return { ip, onNetwork: !!m, matched: m ? m.cidr : null,
    // For IT: what the hosting proxy sent, so they can confirm the address above is the bank's public one.
    forwardedFor: String(req.get('x-forwarded-for') || ''), socket: normIp(req.socket.remoteAddress), trustProxy: req.app.get('trust proxy') || false };
}

r.get('/', adminOnly, wrap(async (req, res) => {
  const s = await settings();
  const events = await many(`SELECT a.at, a.action, a.target, a.detail, e.first_name||' '||e.last_name AS who
    FROM audit_log a LEFT JOIN employees e ON e.id=a.actor_id WHERE a.action LIKE 'netlock.%' ORDER BY a.at DESC LIMIT 60`);
  const week = await one(`SELECT count(*) FILTER (WHERE action='netlock.blocked')::int AS blocked, count(*) FILTER (WHERE action='netlock.would_block')::int AS would_block
    FROM audit_log WHERE action IN ('netlock.blocked','netlock.would_block') AND at > now() - interval '7 days'`);
  const sess = await one(`SELECT netlock_test_at FROM sessions WHERE token_hash=$1`, [(req.realUser || req.user).token_hash]);
  const testUntil = sess && sess.netlock_test_at ? new Date(new Date(sess.netlock_test_at).getTime() + TEST_MINUTES * 60000) : null;
  res.json({
    settings: { enabled: !!s.enabled, dry_run: s.dry_run !== false, ranges: s.ranges || [], sections: s.sections || [], updated_at: s.updated_at || null, updated_by: s.updated_by || null },
    status: forceOff() ? 'force_off' : !s.enabled ? 'off' : s.dry_run !== false ? 'dry_run' : 'on',
    sections: sections().map(x => ({ key: x.key, label: x.label, desc: x.desc })),
    you: you(req, s), test: { on: !!(testUntil && testUntil > new Date()), until: testUntil && testUntil > new Date() ? testUntil : null },
    week, events
  });
}));

r.put('/', adminOnly, wrap(async (req, res) => {
  const cur = await settings();
  const b = req.body || {};
  const known = new Set(sections().map(x => x.key));
  const next = {
    enabled: b.enabled === undefined ? !!cur.enabled : b.enabled === true,
    dry_run: b.dry_run === undefined ? cur.dry_run !== false : b.dry_run === true,
    sections: b.sections === undefined ? cur.sections : [...new Set((Array.isArray(b.sections) ? b.sections : []).map(String))].filter(k => known.has(k)),
    ranges: cur.ranges || []
  };
  if (b.ranges !== undefined) {
    if (!Array.isArray(b.ranges) || b.ranges.length > 100) throw new Bad('Up to 100 addresses or ranges.');
    const seen = new Set();
    next.ranges = [];
    for (const x of b.ranges) {
      let p;
      try { p = parseRange(typeof x === 'string' ? x : x?.cidr); } catch (e) { throw new Bad(e.message); }
      if (seen.has(p.cidr)) continue;
      seen.add(p.cidr);
      next.ranges.push({ cidr: p.cidr, label: String((x && x.label) || '').trim().slice(0, 80) });
    }
  }
  const ip = normIp(req.ip);
  const blocking = s => !!s.enabled && s.dry_run === false;
  const curOn = blocking(cur) && !forceOff();
  // From outside the bank while the lock is blocking: only turning it off or back to dry run.
  if (curOn && !inRanges(ip, cur.ranges)) {
    const loosenOnly = (!next.enabled || next.dry_run) && JSON.stringify(next.ranges) === JSON.stringify(cur.ranges || []) && JSON.stringify(next.sections) === JSON.stringify(cur.sections || []);
    if (!loosenOnly) throw new Bad('You\'re outside the bank network. From here you can only switch the lock off or back to dry run. Make other changes from the bank network.', 403);
  }
  if (blocking(next)) {
    if (!next.ranges.length) throw new Bad('Add the bank\'s addresses before switching the lock on.');
    if (!next.sections.length) throw new Bad('Choose at least one section to protect before switching the lock on.');
    if (!inRanges(ip, next.ranges)) {
      throw new Bad(`Your current address (${ip || 'unknown'}) isn't on the list, so switching the lock on would lock you out too. Switch it on from the bank network, or use dry run first.`, 409);
    }
  }
  const saved = { ...next, updated_at: new Date().toISOString(), updated_by: `${req.user.first_name} ${req.user.last_name}` };
  await q(`INSERT INTO settings (key, value) VALUES ('netlock', $1) ON CONFLICT (key) DO UPDATE SET value=EXCLUDED.value`, [JSON.stringify(saved)]);
  clearCache();
  const mode = s => (!s.enabled ? 'off' : s.dry_run === false ? 'on' : 'dry_run');
  const change = { from: mode(cur), to: mode(next), ranges: next.ranges.map(x => x.cidr), sections: next.sections, ip };
  await audit(req.user.id, 'netlock.settings', 'netlock', change);
  if (change.from !== change.to) {
    const who = `${req.user.first_name} ${req.user.last_name}`;
    const names = { off: 'off', dry_run: 'dry run (log only)', on: 'ON (blocking)' };
    const outside = !inRanges(ip, cur.ranges) && (cur.ranges || []).length ? ' from outside the bank network' : '';
    await security.raise('netlock_changed', `${who} switched the bank-network lock from ${names[change.from]} to ${names[change.to]}${outside}.`, { key: `n${Date.now()}`, ...change }, { dedupeMinutes: 0 });
  }
  res.json({ ok: true });
}));

// Test as if off-network, for this session only, for an hour.
r.post('/test', adminOnly, wrap(async (req, res) => {
  const on = req.body?.on === true;
  await q('UPDATE sessions SET netlock_test_at=$2 WHERE token_hash=$1', [(req.realUser || req.user).token_hash, on ? new Date() : null]);
  await audit(req.user.id, on ? 'netlock.test_on' : 'netlock.test_off', 'netlock', { ip: normIp(req.ip) });
  res.json({ ok: true, on });
}));

// Check an address against a list (the saved one, or the one being edited) without saving anything.
r.post('/check', adminOnly, wrap(async (req, res) => {
  const ip = normIp(req.body?.ip);
  if (!ip) throw new Bad('Enter a valid address, like 203.0.113.10.');
  const ranges = Array.isArray(req.body?.ranges) ? req.body.ranges.map(x => ({ cidr: typeof x === 'string' ? x : x?.cidr })) : (await settings()).ranges;
  const m = matchedRange(ip, ranges);
  res.json({ ip, inside: !!m, matched: m ? m.cidr : null });
}));

// For every signed-in person: which sections are closed to them right now (the server still checks every request).
const status = express.Router();
status.get('/', wrap(async (req, res) => {
  if (!req.user) return res.status(401).json({ error: 'Please sign in.' });
  res.json(await blockedFor(req));
}));

module.exports = { status, blockedFor, apiGuard, pageGuard, router: r, parseRange, inRanges, normIp, sections, sectionFor, decide, clearCache, DEFAULTS, MESSAGE };
