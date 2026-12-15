'use strict';
// Dashboard (signed-in) and TV mode (office monitor, no employee sign-in).
//   /api/dashboard      dashboard data + TV settings for Administrators. Needs reports.hours or the executive flag.
//   /api/tv             the TV slideshow. A TV pairs once with the admin's 6-digit code and then keeps a device
//                       cookie (httpOnly). Signed-in dashboard users can open TV mode without a code.
const crypto = require('crypto');
const express = require('express');
const rateLimit = require('express-rate-limit');
const path = require('path');
const { q, one, many, audit, setting } = require('../db');
const A = require('../auth');
const D = require('../dashboard');
const { Bad, int, bool } = require('../util');

const COOKIE = 'cc_tv';
const CODE_DAYS = 7;          // a pairing code works for a week, then the admin makes a new one
const MAX_FAILS = 100;        // after this many wrong codes (any device), the code stops working
const DEVICE_DAYS = 400;
let fails = 0;

const setSetting = (k, v) => q(`INSERT INTO settings (key, value) VALUES ($1, $2) ON CONFLICT (key) DO UPDATE SET value=EXCLUDED.value`, [k, JSON.stringify(v)]);
const codeHash = c => A.sha('tv-code:' + c);

async function canDash(user) {
  if (!user || user.must_change) return false;
  return A.can(user, 'reports.hours') || await A.isExecutive(user);
}
// Market admins stay in their market. Everyone else may pick one market or all of CNB.
function marketFor(user, raw) {
  const scope = user ? A.marketScope(user) : null;
  if (scope) return scope;
  if (raw === 'all' || raw === '' || raw == null) return null;
  return int(raw, 'Market', { min: 1 });
}

// ================= dashboard (signed in) =================
const dash = express.Router();
dash.use(async (req, res, next) => {
  if (!(await canDash(req.user))) return res.status(403).json({ error: "You don't have access to the dashboard." });
  next();
});
dash.get('/', async (req, res) => {
  const rv = await D.reveal();
  const isAdmin = req.user.roles.includes('admin');
  const m = req.query.market === undefined ? (A.marketScope(req.user) || req.user.market_id) : marketFor(req.user, req.query.market);
  // Culture Committee hours and attendance: Administrators only (Eddie, Dec 13 2026). Members never see each other's.
  const data = await D.build({ marketId: m, hoursTop: isAdmin || rv.open, names: true, committee: isAdmin });
  res.json({ ...data, reveal: rv, isAdmin, locked: !!A.marketScope(req.user), markets: await D.markets(),
    tvCommittee: false, canTexts: A.can(req.user, 'texts.send') });
});

const adminOnly = (req, res, next) => (req.user.roles.includes('admin') ? next() : res.status(403).json({ error: 'Only Administrators manage TV mode.' }));
dash.get('/tv', adminOnly, async (req, res) => {
  const c = await setting('tv_code', null);
  const devices = await many(`SELECT label, paired_at, last_seen FROM tv_devices WHERE revoked_at IS NULL ORDER BY paired_at DESC LIMIT 50`);
  res.json({ code: c ? { setAt: c.set_at, expires: c.expires, by: c.by, active: new Date(c.expires) > new Date() && !c.locked, locked: !!c.locked } : null,
    devices, committee: false, reveal: await D.reveal() });
});
dash.post('/tv/code', adminOnly, async (req, res) => {
  const code = String(crypto.randomInt(0, 1000000)).padStart(6, '0');
  const expires = new Date(Date.now() + CODE_DAYS * 864e5).toISOString();
  await setSetting('tv_code', { hash: codeHash(code), set_at: new Date().toISOString(), expires, by: `${req.user.first_name} ${req.user.last_name}` });
  fails = 0;
  await audit(req.user.id, 'tv.code_created', 'tv', { expires });
  res.json({ code, expires }); // shown once; only the hash is kept
});
dash.post('/tv/disconnect', adminOnly, async (req, res) => {
  const r = await q('UPDATE tv_devices SET revoked_at=now() WHERE revoked_at IS NULL');
  await audit(req.user.id, 'tv.disconnect_all', 'tv', { devices: r.rowCount });
  res.json({ ok: true, devices: r.rowCount });
});
dash.put('/tv/settings', adminOnly, async (req, res) => {
  const b = req.body || {};
  const out = {};
  if (b.committee !== undefined) { out.committee = false; await setSetting('tv_committee', false); }
  if (b.reveal_at !== undefined) {
    const d = new Date(String(b.reveal_at));
    if (isNaN(d)) throw new Bad('Reveal date and time is not valid.');
    out.reveal_at = d.toISOString(); await setSetting('hours_reveal_at', out.reveal_at);
  }
  await audit(req.user.id, 'tv.settings', 'tv', out);
  res.json({ ok: true, ...out, reveal: await D.reveal() });
});

// ================= TV (device cookie or signed-in dashboard user) =================
const tv = express.Router();
const pairLimiter = rateLimit({ windowMs: 15 * 60 * 1000, limit: Number(process.env.TV_PAIR_LIMIT || 10), standardHeaders: 'draft-7', legacyHeaders: false,
  message: { error: 'Too many tries from this screen. Wait 15 minutes and try again.' } });

function readCookie(req) {
  for (const part of String(req.headers.cookie || '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0 && part.slice(0, i).trim() === COOKIE) return decodeURIComponent(part.slice(i + 1).trim());
  }
  return null;
}
async function device(req) {
  const t = readCookie(req);
  if (!t) return null;
  const d = await one(`SELECT token_hash FROM tv_devices WHERE token_hash=$1 AND revoked_at IS NULL AND paired_at > now() - ($2 || ' days')::interval`, [A.sha(t), String(DEVICE_DAYS)]);
  if (d) q('UPDATE tv_devices SET last_seen=now() WHERE token_hash=$1', [d.token_hash]).catch(() => {});
  return d;
}

tv.post('/pair', pairLimiter, async (req, res) => {
  const code = String(req.body?.code || '').replace(/\D/g, '');
  const c = await setting('tv_code', null);
  const bad = () => res.status(401).json({ error: "That code didn't work. Ask an Administrator for the current TV code." });
  if (!/^\d{6}$/.test(code) || !c || c.locked || new Date(c.expires) <= new Date()) return bad();
  const ok = crypto.timingSafeEqual(Buffer.from(codeHash(code)), Buffer.from(c.hash));
  if (!ok) {
    if (++fails >= MAX_FAILS) { await setSetting('tv_code', { ...c, locked: true }); await audit(null, 'tv.code_locked', 'tv', { fails }); }
    return bad();
  }
  const token = A.newToken();
  const label = String(req.body?.label || '').trim().slice(0, 60) || null;
  await q('INSERT INTO tv_devices (token_hash, label, ip, user_agent) VALUES ($1,$2,$3,$4)', [A.sha(token), label, req.ip, String(req.get('user-agent') || '').slice(0, 300)]);
  await audit(null, 'tv.paired', 'tv', { label, ip: req.ip });
  res.cookie(COOKIE, token, { httpOnly: true, secure: process.env.NODE_ENV === 'production', sameSite: 'strict', maxAge: DEVICE_DAYS * 864e5, path: '/api/tv' });
  res.json({ ok: true });
});

// Everything below needs a paired TV or a signed-in dashboard user.
tv.use(A.loadUser, async (req, res, next) => {
  if (await device(req)) { req.tvDevice = true; return next(); }
  if (await canDash(req.user)) return next();
  res.status(401).json({ error: 'paired: no' });
});

tv.post('/forget', async (req, res) => {
  const t = readCookie(req);
  if (t) await q('UPDATE tv_devices SET revoked_at=now() WHERE token_hash=$1', [A.sha(t)]);
  res.clearCookie(COOKIE, { path: '/api/tv' });
  res.json({ ok: true });
});

const tvPhoto = p => {
  const b = /^\/preview\/photos\/([0-9]{2}-[a-z0-9-]+)\/([0-9]{3}t?\.jpg)$/.exec(p);
  if (b) return `/api/tv/photo/b/${b[1]}/${b[2]}`;
  const u = /^\/api\/photos\/(\d+)(\?size=t)?$/.exec(p);
  return u ? `/api/tv/photo/u/${u[1]}` : null;
};
tv.get('/data', async (req, res) => {
  const rv = await D.reveal();
  // Never on a shared screen: committee members can't see each other's hours (Eddie, Dec 13 2026).
  const committee = false;
  const m = req.tvDevice ? marketFor(null, req.query.market) : marketFor(req.user, req.query.market);
  const d = await D.build({ marketId: m, hoursTop: rv.open, names: false, committee });
  if (d.photos) d.photos.photos = d.photos.photos.map(p => ({ src: tvPhoto(p.src) })).filter(p => p.src);
  // A shared screen never gets the dashboard-only detail.
  delete d.participation; delete d.missing;
  // 50-Hour Club (this year's members, in this market) and the live raffle, for their slides.
  const G = require('../modules/giveaways');
  const w = await G.wall({ market: m == null ? null : d.market });
  const cy = w.years.find(y => y.year === w.year);
  d.club = { year: w.year, names: cy ? cy.members.map(x => ({ name: x.name })) : [], returning: (w.allTime.filter(p => p.years.includes(w.year) && p.since < w.year)).map(p => ({ name: p.name, since: p.since })) };
  const rs = await require('../modules/raffles').stage();
  d.raffle = rs.raffle ? { title: rs.raffle.title, prize: rs.raffle.prize, range: rs.raffle.range, draw: rs.raffle.draw, rule: rs.raffle.ruleLabel, prizes: rs.raffle.prizes,
    winners: rs.raffle.winners.map(x => x.name), entries: rs.entries, people: rs.people } : null;
  res.json({ ...d, reveal: rv, committeeOn: committee, markets: req.user && A.marketScope(req.user) ? (await D.markets()).filter(x => x.id === A.marketScope(req.user)) : await D.markets(),
    device: !!req.tvDevice, canToggle: !req.tvDevice && !!(req.user && req.user.roles.includes('admin')) });
});

// Presenting screens (/stage): the live raffle drawing and the 50-Hour Club wall of fame, watch-only on a paired TV.
tv.get('/raffle', async (req, res) => res.json({ ...(await require('../modules/raffles').stage()), canDraw: false }));
tv.get('/club', async (req, res) => { const G = require('../modules/giveaways'); res.json(G.strip(await G.wall())); });

const GDIR = path.join(__dirname, '..', '..', 'gallery', '2026');
tv.get('/photo/b/:album/:file', (req, res) => {
  const { album, file } = req.params;
  if (!/^[0-9]{2}-[a-z0-9-]+$/.test(album) || !/^[0-9]{3}t?\.jpg$/.test(file)) return res.status(404).end();
  res.set('Cache-Control', 'private, max-age=604800');
  res.sendFile(path.join(GDIR, album, file), err => { if (err && !res.headersSent) res.status(404).end(); });
});
tv.get('/photo/u/:id', async (req, res) => {
  const id = int(req.params.id, 'id', { min: 1 });
  const p = await one(`SELECT p.full_jpg AS img FROM photos p JOIN photo_albums a ON a.id=p.album_id WHERE p.id=$1 AND a.status='published'`, [id]);
  if (!p) return res.status(404).end();
  res.set('Cache-Control', 'private, max-age=604800').type('image/jpeg').send(p.img);
});

module.exports = { dash, tv, canDash };
