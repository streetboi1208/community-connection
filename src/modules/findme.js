'use strict';
// Find Me: "Photos of You" in the gallery by face matching (proof of concept, Eddie, Dec 14 2026).
//
// Ships switched ON at Eddie's request (see DEFAULTS), with an admin off switch. Selfie matching is opt-in, because a face template is a biometric identifier under the Texas
// Capture or Use of Biometric Identifier Act (Bus. & Com. Code §503.001): informed consent before capture, no sale or
// disclosure, reasonable care, and destruction within a reasonable time (no later than a year after the purpose ends).
//
// How it works (everything face-related runs in the employee's own browser; no outside vendor sees anything):
//  1. Consent. Employees already signed a paper form (Eddie, Dec 14 2026), named on the admin page: they see a one-line
//     notice and go straight to the selfie, and the selfie records their per-person consent (basis 'paper'). Without a
//     form on file, they read plain-language terms and check "I agree" first. Either way a consent record (dates and
//     basis, no face data) is kept.
//  2. They take a selfie. The browser finds the face and turns it into 128 numbers (a "face template"). The selfie itself
//     never leaves the phone. Only the 128 numbers are sent here, and they are stored encrypted with PII_KEY.
//  3. Their browser checks approved gallery photos one by one, compares every face it sees to their template, and tells
//     the server only which photos matched. Faces of other people are compared in the phone's memory and thrown away:
//     nothing about them is ever sent or stored.
//  4. "Photos of You" lists the matches for the employee. Templates are never shown to anyone. Photo Search (Dec 15 2026,
//     below) lets Administrators and anyone they allow see which gallery photos a person is in, with a logged reason.
//
// Who can use it:
//  - Master switch (settings 'findme'.enabled) off: nobody sees anything.
//  - Testing mode (enabled, not live): only Administrators and Marketing (photos.manage).
//  - Live: any employee, still only after their own consent. Saying no changes nothing else in the app.
//
// Deleting (retention):
//  - No self-delete for employees (personnel policy, Eddie Dec 14 2026). An Administrator can delete one person's data.
//  - 12 months without using Find Me: everything for that person is deleted (each use pushes the date out).
//  - People who leave (deactivated) or who aren't allowed to use it any more: deleted by the 5-minute worker.
//  - Master switch off: face data kept 30 days (so a testing pause doesn't wipe it), then deleted. Admins can delete
//    everyone's face data at once.
//  - No templates for guests or anyone without an account: there is no way to enroll anyone but yourself.
const express = require('express');
const { q, one, many, tx, audit, setting } = require('../db');
const A = require('../auth');
const pii = require('../pii');
const { Bad } = require('../util');

const name = 'findme';
const TERMS_VERSION = 1;
const DIMS = 128;                 // face-api.js FaceRecognitionNet descriptor length
const MODEL = 'face-api-1.7.15/frnet128';
const MAX_SAMPLES = 5;            // the selfie plus up to 4 "Yes, that's me" photos
const LIMITS = { expireDays: 365, offKeepDays: 30, batch: 40 };
const OFF = { enabled: false, live: false, threshold: 0.5, grouping: false, consent_basis: null, off_since: null, updated_at: null, updated_by: null };
// Eddie, Dec 14 2026: "switch everything to on" for face recognition, because CNB already has employee consent. So a new
// install starts ON (Find Me for everyone who opts in, plus face grouping), with the consent basis pre-filled from Eddie's
// confirmation. An Administrator can still turn any of it off in Admin Desk > Find Me (face recognition).
const DEFAULTS = { ...OFF, enabled: true, live: true, grouping: true,
  consent_basis: { document: 'CNB Employee Personnel Policy: consent to photography and biometric collection', dated: '2026-12-13',
    note: 'Eddie confirmed on 12/13/2026 that the personnel policy requires employees to consent to CNB taking and keeping their photos and collecting biometrics (used for system sign-in). Replace the date with the policy version or effective date, and name the section.',
    recorded_by: 'Eddie Montoya (confirmed 12/13; pre-filled at install)', recorded_at: '2026-12-14T00:00:00.000Z' } };
const GROUP_KEEP_DAYS = 30;
const GROUP_LOCK = 760301;        // advisory lock shared by face batches and the retention worker       // faces nobody has named yet are deleted after this

async function migrate(pool) {
  await pool.query(`CREATE TABLE IF NOT EXISTS findme_consents (
    id serial PRIMARY KEY,
    employee_id int NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
    terms_version int NOT NULL,
    consented_at timestamptz NOT NULL DEFAULT now(),
    expires_at timestamptz NOT NULL,
    withdrawn_at timestamptz,
    ended_reason text)`);
  // basis: 'in_app' = the employee agreed on the Find Me page; 'paper' = they took their own selfie, relying on the paper
  // form on file; 'profile' = their headshot was loaded as their starting face; 'company' = an admin named them in a face group,
  // relying on the consent CNB has on file (settings 'findme'.consent_basis).
  await pool.query(`ALTER TABLE findme_consents ADD COLUMN IF NOT EXISTS basis text NOT NULL DEFAULT 'in_app'`);
  await pool.query(`CREATE INDEX IF NOT EXISTS findme_consents_e ON findme_consents(employee_id, id DESC)`);
  // One row per stored face sample. descriptor = 128 numbers, encrypted with PII_KEY (src/pii.js).
  await pool.query(`CREATE TABLE IF NOT EXISTS findme_samples (
    id serial PRIMARY KEY,
    employee_id int NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
    source text NOT NULL CHECK (source IN ('selfie','confirmed')),
    descriptor_enc text NOT NULL,
    model text NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now())`);
  await pool.query(`CREATE INDEX IF NOT EXISTS findme_samples_e ON findme_samples(employee_id)`);
  // 'profile' = read from the person's headshot (Admin Desk > Data imports > Profile photos), Eddie Dec 15 2026.
  await pool.query(`ALTER TABLE findme_samples DROP CONSTRAINT IF EXISTS findme_samples_source_check`);
  await pool.query(`ALTER TABLE findme_samples ADD CONSTRAINT findme_samples_source_check CHECK (source IN ('selfie','confirmed','profile'))`);
  await pool.query(`CREATE TABLE IF NOT EXISTS findme_matches (
    employee_id int NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
    photo text NOT NULL,
    distance real NOT NULL,
    not_me boolean NOT NULL DEFAULT false,
    confirmed boolean NOT NULL DEFAULT false,
    created_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (employee_id, photo))`);
  // "That's not me" reports (Eddie, Dec 16 2026): matches count as the person by default. "That's not me" doesn't untag;
  // it sends the photo to an administrator, who decides (review: pending -> removed or kept). So nobody can quietly
  // untag themselves from appreciation videos or recaps.
  await pool.query(`ALTER TABLE findme_matches ADD COLUMN IF NOT EXISTS review text`);
  await pool.query(`ALTER TABLE findme_matches ADD COLUMN IF NOT EXISTS reported_at timestamptz`);
  await pool.query(`ALTER TABLE findme_matches ADD COLUMN IF NOT EXISTS reviewed_by int REFERENCES employees(id) ON DELETE SET NULL`);
  await pool.query(`ALTER TABLE findme_matches ADD COLUMN IF NOT EXISTS reviewed_at timestamptz`);
  await pool.query(`CREATE TABLE IF NOT EXISTS findme_checked (
    employee_id int NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
    photo text NOT NULL,
    PRIMARY KEY (employee_id, photo))`);
  // Face grouping (Eddie, Dec 14 2026): admins pick albums, the browser finds every face, the server groups look-alike
  // faces, and an admin names each group. Unnamed faces are deleted after GROUP_KEEP_DAYS.
  await pool.query(`CREATE TABLE IF NOT EXISTS findme_runs (
    id serial PRIMARY KEY,
    run_by int REFERENCES employees(id) ON DELETE SET NULL,
    albums jsonb NOT NULL DEFAULT '[]',
    photos int NOT NULL DEFAULT 0,
    faces int NOT NULL DEFAULT 0,
    created_at timestamptz NOT NULL DEFAULT now())`);
  await pool.query(`CREATE TABLE IF NOT EXISTS findme_groups (
    id serial PRIMARY KEY,
    employee_id int REFERENCES employees(id) ON DELETE CASCADE,
    centroid_enc text NOT NULL,
    faces int NOT NULL DEFAULT 0,
    named_by int REFERENCES employees(id) ON DELETE SET NULL,
    named_at timestamptz,
    created_at timestamptz NOT NULL DEFAULT now())`);
  await pool.query(`CREATE TABLE IF NOT EXISTS findme_faces (
    id serial PRIMARY KEY,
    run_id int REFERENCES findme_runs(id) ON DELETE SET NULL,
    group_id int NOT NULL REFERENCES findme_groups(id) ON DELETE CASCADE,
    photo text NOT NULL,
    box jsonb NOT NULL,
    descriptor_enc text NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now())`);
  await pool.query(`CREATE INDEX IF NOT EXISTS findme_faces_g ON findme_faces(group_id)`);
  await pool.query(`CREATE INDEX IF NOT EXISTS findme_faces_p ON findme_faces(photo)`);
  // People who said "don't recognize me": an admin can't name a face group as them.
  await pool.query(`CREATE TABLE IF NOT EXISTS findme_optouts (
    employee_id int PRIMARY KEY REFERENCES employees(id) ON DELETE CASCADE,
    at timestamptz NOT NULL DEFAULT now())`);
  await pool.query(`INSERT INTO settings (key, value) VALUES ('findme', $1) ON CONFLICT DO NOTHING`, [JSON.stringify(DEFAULTS)]);
  // The first release pre-filled a placeholder ("form or policy name to be filled in"); Eddie then named the Employee
  // Personnel Policy (Dec 14 2026). Replace the placeholder only if nobody has edited it.
  await pool.query(`UPDATE settings SET value = jsonb_set(value::jsonb, '{consent_basis}', $1::jsonb) WHERE key='findme'
    AND value::jsonb->'consent_basis'->>'document' LIKE 'Existing CNB employee consent confirmed by Eddie Montoya%'`, [JSON.stringify(DEFAULTS.consent_basis)]);
}

const config = async () => ({ ...OFF, ...((await setting('findme', null)) || DEFAULTS) });
const tester = u => A.can(u, 'photos.manage');      // Marketing + Administrators
const isAdmin = u => A.can(u, 'settings.edit');     // Administrators only
async function allowed(u, cfg) {
  const c = cfg || await config();
  if (!u || !c.enabled) return false;
  return c.live ? true : tester(u);
}
// Face grouping: Marketing and Administrators, only with the feature on, grouping on, and the consent basis recorded.
const groupingOn = c => !!(c.enabled && c.grouping && c.consent_basis && c.consent_basis.document);
async function canGroup(u, cfg) { const c = cfg || await config(); return !!u && groupingOn(c) && tester(u); }
async function perms(user) {
  const p = [];
  if (await allowed(user)) p.push('findme.use');
  if (await canGroup(user)) p.push('findme.group');
  if (isAdmin(user)) p.push('findme.admin');
  if (await canSearch(user)) p.push('findme.search');
  return p;
}

// ---------- photo search: every photo a person is in (Eddie, Dec 15 2026) ----------
// For retirements, recognition and recaps. Eddie chose to turn it on now and decide who can use it: Administrators always
// (while it's on), plus any groups he ticks (everyone, supervisors, Compliance, Marketing, HR, Culture Committee) and
// people he adds by name; anyone he removes by name loses it even if a group includes them (not Administrators).
// Dec 16 2026: no reason asked any more; every search is still logged. People who said "don't recognize me" can't be searched.
const SEARCH_KEY = 'findme_search';
const SEARCH_GROUPS = { all: 'Every employee', supervisors: 'Supervisors (managers)', compliance: 'Compliance', marketing: 'Marketing', hr: 'HR', committee: 'Culture Committee' };
const SEARCH_DEFAULT = { enabled: true, groups: [], allow: [], deny: [] };
const REASONS = { retirement: 'Retirement', recognition: 'Recognition or anniversary', recap: 'Event recap or story', request: 'The employee asked', other: 'Other' };
const searchCfg = async () => ({ ...SEARCH_DEFAULT, ...((await setting(SEARCH_KEY, null)) || {}) });
async function searchGroupsOf(u) {
  const g = new Set(['all']);
  const r = u.roles || [];
  const row = await one(`SELECT e.culture_committee, lower(COALESCE(d.name,'')) AS dept,
      (e.active AND (e.is_manager OR EXISTS (SELECT 1 FROM employees x WHERE x.manager_id=e.id AND x.active AND x.id<>e.id))) AS mgr
    FROM employees e LEFT JOIN departments d ON d.id=e.department_id WHERE e.id=$1`, [u.id]);
  if (row && row.mgr) g.add('supervisors');
  if (r.includes('comp') || (row && row.dept === 'compliance')) g.add('compliance');
  if (r.includes('mkt') || (row && row.dept === 'marketing')) g.add('marketing');
  if (row && ['hr', 'human resources'].includes(row.dept)) g.add('hr');
  if (r.includes('ccm') || (row && row.culture_committee)) g.add('committee');
  return g;
}
async function canSearch(u, cfg0, scfg0) {
  if (!u || u.must_change) return false;
  const cfg = cfg0 || await config();
  if (!cfg.enabled) return false;
  const sc = scfg0 || await searchCfg();
  if (!sc.enabled) return false;
  if (isAdmin(u)) return true;
  if ((sc.deny || []).includes(u.id)) return false;
  if ((sc.allow || []).includes(u.id)) return true;
  if (!(sc.groups || []).length) return false;
  const mine = await searchGroupsOf(u);
  return sc.groups.some(x => mine.has(x));
}
// Photos of one person: their matches (minus "not me") plus every face found by Face Groups that is within the
// strictness of any of their face samples (headshot, selfie, "that's me"). Only published gallery photos.
async function photosOf(empId) {
  const cfg = await config();
  const all = new Map((await galleryPhotos()).map(p => [p.key, p]));
  const out = new Map();
  for (const m of await many('SELECT photo, distance, confirmed FROM findme_matches WHERE employee_id=$1 AND NOT not_me', [empId])) if (all.has(m.photo)) out.set(m.photo, { d: Number(m.distance), confirmed: m.confirmed });
  const notMe = new Set((await many('SELECT photo FROM findme_matches WHERE employee_id=$1 AND not_me', [empId])).map(x => x.photo));
  const samples = (await many('SELECT descriptor_enc FROM findme_samples WHERE employee_id=$1', [empId])).map(x => dec(x.descriptor_enc)).filter(Boolean);
  if (samples.length) {
    for (const f of await many('SELECT photo, descriptor_enc FROM findme_faces')) {
      if (!all.has(f.photo) || notMe.has(f.photo)) continue;
      const d = dec(f.descriptor_enc); if (!d) continue;
      const x = Math.min(...samples.map(s2 => dist(d, s2)));
      if (x <= cfg.threshold && (!out.has(f.photo) || x < out.get(f.photo).d)) out.set(f.photo, { d: x, confirmed: (out.get(f.photo) || {}).confirmed || false });
    }
  }
  const albums = {}; try { for (const a of await require('../gallery').albums()) albums[a.id] = a.title; } catch (e) { /* titles are optional */ }
  return [...out].map(([k, m]) => { const p = all.get(k); return { key: k, th: p.th, album: p.album, title: albums[p.album] || '', date: p.date, confirmed: m.confirmed, sure: m.d <= 0.42 }; })
    .sort((a, b) => String(b.date).localeCompare(String(a.date)));
}
async function photoBytes(key) {
  let m = /^\/api\/photos\/(\d+)$/.exec(key);
  if (m) { const r = await one('SELECT full_jpg AS img FROM photos WHERE id=$1', [Number(m[1])]); return r && r.img; }
  m = /^\/api\/gallery-share\/photo\/(\d+)$/.exec(key);
  if (m) { const r = await one('SELECT full_jpg AS img FROM gallery_uploads WHERE id=$1 AND NOT removed', [Number(m[1])]); return r && r.img; }
  return null;
}

// ---------- the gallery's approved photos, by their address (the address is the key) ----------
async function galleryPhotos() {
  const G = require('../gallery');
  const out = [];
  for (const a of await G.albums()) {
    const full = await G.albumBase(a.id);
    if (!full) continue;
    full.photos.forEach((p, i) => out.push({ key: p.src, th: p.th, album: a.id, n: i, date: a.date || '' }));
  }
  return out;
}

// ---------- consent and deleting ----------
async function activeConsent(id) {
  return one(`SELECT * FROM findme_consents WHERE employee_id=$1 AND withdrawn_at IS NULL AND expires_at > now() ORDER BY id DESC LIMIT 1`, [id]);
}
// Deletes everything face-related for one person. The consent record keeps only dates and why it ended.
async function wipe(employeeId, reason, actorId) {
  const n = await tx(async c => {
    const s = await c.query('DELETE FROM findme_samples WHERE employee_id=$1', [employeeId]);
    const m = await c.query('DELETE FROM findme_matches WHERE employee_id=$1', [employeeId]);
    await c.query('DELETE FROM findme_checked WHERE employee_id=$1', [employeeId]);
    const g = await c.query('DELETE FROM findme_groups WHERE employee_id=$1', [employeeId]);   // their named groups and every face in them
    if (reason === 'withdrawn') await c.query('INSERT INTO findme_optouts (employee_id) VALUES ($1) ON CONFLICT DO NOTHING', [employeeId]);
    await c.query(`UPDATE findme_consents SET withdrawn_at=now(), ended_reason=$2 WHERE employee_id=$1 AND withdrawn_at IS NULL`, [employeeId, reason]);
    return { samples: s.rowCount, matches: m.rowCount, groups: g.rowCount };
  });
  await audit(actorId || null, 'findme.deleted', `employee:${employeeId}`, { reason, ...n });
  return n;
}

function readDescriptor(v) {
  if (!Array.isArray(v) || v.length !== DIMS) throw new Bad('That face reading is not in the expected format.');
  const out = v.map(Number);
  if (!out.every(x => Number.isFinite(x) && Math.abs(x) < 2)) throw new Bad('That face reading is not in the expected format.');
  return out;
}
const enc = d => pii.encrypt(JSON.stringify(d.map(x => Math.round(x * 1e6) / 1e6)));
const dec = s => { try { return JSON.parse(pii.decrypt(s)); } catch (e) { return null; } };

// ---------- routes ----------
const r = express.Router();
const signedIn = (req, res, next) => {
  if (!req.user) return res.status(401).json({ error: 'Please sign in.' });
  if (req.user.must_change) return res.status(403).json({ error: 'Please set a new password first.', mustChange: true });
  next();
};
const canUse = [signedIn, async (req, res, next) => { if (await allowed(req.user)) return next(); res.status(403).json({ error: 'Find Me isn\'t available to you right now.' }); }];
const consented = [...canUse, async (req, res, next) => { const c = await activeConsent(req.user.id); if (!c) return res.status(403).json({ error: 'Please read and agree to the Find Me terms first.' }); req.consent = c; next(); }];
const admin = [signedIn, (req, res, next) => (isAdmin(req.user) ? next() : res.status(403).json({ error: "You don't have access to that." }))];

// Faces already read by a Face Groups scan (Dec 16 2026): an employee's phone shouldn't have to download and read all
// 1,700+ gallery photos itself. The admin scan stored every face once, so the app compares this person's own face
// (headshot, selfie, confirmed photos) against those stored faces here and records the matches. Photos covered by a scan
// count as checked, so the browser only reads photos nobody has scanned yet.
async function scannedKeys() {
  const ids = (await many('SELECT DISTINCT jsonb_array_elements_text(albums) AS a FROM findme_runs')).map(x => x.a);
  const out = new Set();
  for (const id of ids) for (const k of (await scanPhotos(id).catch(() => null)) || []) out.add(k);
  return out;
}
async function matchStoredFaces(empId, faceRows) {
  const samples = (await many('SELECT descriptor_enc FROM findme_samples WHERE employee_id=$1', [empId])).map(x => dec(x.descriptor_enc)).filter(Boolean);
  if (!samples.length) return 0;
  if (!await activeConsent(empId)) return 0;
  if (await one('SELECT 1 FROM findme_optouts WHERE employee_id=$1', [empId])) return 0;
  const cfg = await config();
  const rows = faceRows || await many('SELECT photo, descriptor_enc FROM findme_faces');
  const best = new Map();
  for (const f of rows) {
    const d = f.d || dec(f.descriptor_enc); if (!d) continue;
    const x = Math.min(...samples.map(s2 => dist(d, s2)));
    if (x <= cfg.threshold && (!best.has(f.photo) || x < best.get(f.photo))) best.set(f.photo, x);
  }
  for (const [photo, x] of best) await q(`INSERT INTO findme_matches (employee_id, photo, distance) VALUES ($1,$2,$3)
    ON CONFLICT (employee_id, photo) DO UPDATE SET distance=LEAST(findme_matches.distance, EXCLUDED.distance)`, [empId, photo, x]);
  return best.size;
}

r.get('/findme', signedIn, async (req, res) => {
  const cfg = await config();
  const ok = await allowed(req.user, cfg);
  if (!ok) return res.json({ available: false });
  const c = await activeConsent(req.user.id);
  const samples = c ? (await one('SELECT count(*)::int AS n FROM findme_samples WHERE employee_id=$1', [req.user.id])).n : 0;
  const gallery = await galleryPhotos();
  const total = gallery.length;
  let checked = 0;
  if (c) {
    await matchStoredFaces(req.user.id);
    const scanned = await scannedKeys();
    const done = new Set((await many('SELECT photo FROM findme_checked WHERE employee_id=$1', [req.user.id])).map(x => x.photo));
    checked = gallery.filter(p => scanned.has(p.key) || done.has(p.key)).length;
  }
  const found = c ? (await one('SELECT count(*)::int AS n FROM findme_matches WHERE employee_id=$1 AND NOT not_me', [req.user.id])).n : 0;
  const paper = cfg.consent_basis && cfg.consent_basis.document ? { document: cfg.consent_basis.document, dated: cfg.consent_basis.dated || null } : null;
  res.json({ available: true, live: !!cfg.live, threshold: cfg.threshold, termsVersion: TERMS_VERSION, model: MODEL, paper,
    consent: c ? { at: c.consented_at, expires: c.expires_at, basis: c.basis, basisDoc: c.basis !== 'in_app' && cfg.consent_basis ? cfg.consent_basis.document : null } : null,
    named: c ? !!(await one('SELECT 1 FROM findme_groups WHERE employee_id=$1 LIMIT 1', [req.user.id])) : false, samples, maxSamples: MAX_SAMPLES, total, checked: Math.min(checked, total), found });
});

r.post('/findme/consent', canUse, async (req, res) => {
  const b = req.body || {};
  if (b.agree !== true || Number(b.termsVersion) !== TERMS_VERSION) throw new Bad('Please read the terms and check the box to agree.');
  let c = await activeConsent(req.user.id);
  if (!c) {
    c = await one(`INSERT INTO findme_consents (employee_id, terms_version, expires_at) VALUES ($1,$2, now() + make_interval(days => $3)) RETURNING *`,
      [req.user.id, TERMS_VERSION, LIMITS.expireDays]);
    await q('DELETE FROM findme_optouts WHERE employee_id=$1', [req.user.id]);
    await audit(req.user.id, 'findme.consented', `employee:${req.user.id}`, { terms: TERMS_VERSION, expires: c.expires_at });
  }
  res.json({ ok: true, consent: { at: c.consented_at, expires: c.expires_at } });
});
// Renew for another 12 months (only while the current consent is still active).
r.post('/findme/renew', consented, async (req, res) => {
  const c = await one(`UPDATE findme_consents SET expires_at=now() + make_interval(days => $2) WHERE id=$1 RETURNING *`, [req.consent.id, LIMITS.expireDays]);
  await audit(req.user.id, 'findme.renewed', `employee:${req.user.id}`, { expires: c.expires_at });
  res.json({ ok: true, consent: { at: c.consented_at, expires: c.expires_at } });
});

// The selfie's face template. A new selfie replaces everything (old samples, matches and checked list).
// Employees already agreed on paper (Eddie, Dec 14 2026): when the admin page names the paper form, taking a selfie is the
// employee's own step to start, so it records a per-person consent with basis 'paper' (no in-app checkbox). Without a form
// on file, the in-app terms come first.
r.post('/findme/selfie', canUse, async (req, res) => {
  const d = readDescriptor((req.body || {}).descriptor);
  if (!await activeConsent(req.user.id)) {
    const cfg = await config();
    const doc = cfg.consent_basis && cfg.consent_basis.document;
    if (!doc) return res.status(403).json({ error: 'Please read and agree to the Find Me terms first.' });
    const c = await one(`INSERT INTO findme_consents (employee_id, terms_version, expires_at, basis) VALUES ($1,$2, now() + make_interval(days => $3), 'paper') RETURNING *`,
      [req.user.id, TERMS_VERSION, LIMITS.expireDays]);
    await q('DELETE FROM findme_optouts WHERE employee_id=$1', [req.user.id]);
    await audit(req.user.id, 'findme.consented', `employee:${req.user.id}`, { basis: 'paper', document: doc, dated: cfg.consent_basis.dated || null, expires: c.expires_at });
  }
  await tx(async c => {
    await c.query(`DELETE FROM findme_samples WHERE employee_id=$1 AND source<>'profile'`, [req.user.id]);   // the headshot face stays
    await c.query('DELETE FROM findme_matches WHERE employee_id=$1 AND NOT confirmed', [req.user.id]);
    await c.query('DELETE FROM findme_checked WHERE employee_id=$1', [req.user.id]);
    await c.query(`INSERT INTO findme_samples (employee_id, source, descriptor_enc, model) VALUES ($1,'selfie',$2,$3)`, [req.user.id, enc(d), MODEL]);
  });
  await audit(req.user.id, 'findme.enrolled', `employee:${req.user.id}`, { model: MODEL });
  res.json({ ok: true });
});

// The owner's own templates, so their browser can compare. Never anyone else's. Using Find Me keeps the face data for
// another 12 months; 12 months without use deletes it (the purpose has ended).
r.get('/findme/me', consented, async (req, res) => {
  await q(`UPDATE findme_consents SET expires_at=now() + make_interval(days => $2) WHERE id=$1`, [req.consent.id, LIMITS.expireDays]);
  const rows = await many('SELECT id, source, descriptor_enc FROM findme_samples WHERE employee_id=$1 ORDER BY id', [req.user.id]);
  const cfg = await config();
  res.set('Cache-Control', 'no-store');
  res.json({ threshold: cfg.threshold, samples: rows.map(x => ({ id: x.id, source: x.source, d: dec(x.descriptor_enc) })).filter(x => x.d) });
});

// Approved gallery photos this person's browser hasn't checked yet.
r.get('/findme/todo', consented, async (req, res) => {
  const done = new Set((await many('SELECT photo FROM findme_checked WHERE employee_id=$1', [req.user.id])).map(x => x.photo));
  const scanned = await scannedKeys();
  const all = (await galleryPhotos()).filter(p => !done.has(p.key) && !scanned.has(p.key));
  res.json({ left: all.length, photos: all.slice(0, LIMITS.batch).map(p => ({ key: p.key })) });
});

// Results for a batch: which photos were checked, and which matched. Only gallery photos are accepted.
r.post('/findme/results', consented, async (req, res) => {
  const b = req.body || {};
  const known = new Map((await galleryPhotos()).map(p => [p.key, p]));
  const checked = [...new Set((Array.isArray(b.checked) ? b.checked : []).map(String))].filter(k => known.has(k)).slice(0, LIMITS.batch * 2);
  const matches = (Array.isArray(b.matches) ? b.matches : []).map(m => ({ key: String(m && m.key), d: Number(m && m.distance) }))
    .filter(m => known.has(m.key) && checked.includes(m.key) && Number.isFinite(m.d) && m.d >= 0 && m.d < 1.5);
  const cfg = await config();
  const keep = matches.filter(m => m.d <= cfg.threshold);
  await tx(async c => {
    for (const k of checked) await c.query('INSERT INTO findme_checked (employee_id, photo) VALUES ($1,$2) ON CONFLICT DO NOTHING', [req.user.id, k]);
    for (const m of keep) {
      await c.query(`INSERT INTO findme_matches (employee_id, photo, distance) VALUES ($1,$2,$3)
        ON CONFLICT (employee_id, photo) DO UPDATE SET distance=LEAST(findme_matches.distance, EXCLUDED.distance)`, [req.user.id, m.key, m.d]);
    }
  });
  if (checked.length) await audit(req.user.id, 'findme.checked', `employee:${req.user.id}`, { photos: checked.length, matched: keep.length });
  res.json({ ok: true, checked: checked.length, matched: keep.length });
});

r.get('/findme/photos', consented, async (req, res) => {
  await q(`UPDATE findme_consents SET expires_at=now() + make_interval(days => $2) WHERE id=$1`, [req.consent.id, LIMITS.expireDays]);
  await matchStoredFaces(req.user.id);
  const all = new Map((await galleryPhotos()).map(p => [p.key, p]));
  const rows = await many('SELECT photo, distance, confirmed, review FROM findme_matches WHERE employee_id=$1 AND NOT not_me ORDER BY distance', [req.user.id]);
  const photos = rows.filter(m => all.has(m.photo)).map(m => { const p = all.get(m.photo); return { key: p.key, th: p.th, src: p.key, album: p.album, date: p.date, confirmed: m.confirmed, review: m.review || null, sure: m.distance <= 0.42 }; });
  photos.sort((x, y) => String(y.date).localeCompare(String(x.date)));
  res.json({ photos });
});

// "Not me": hides the photo from Photos of You. "Yes, that's me" marks it, and can add the face as another sample
// (the browser sends that face's 128 numbers) so later checks get better. Only this person's own face is ever added.
r.post('/findme/photos/answer', consented, async (req, res) => {
  const b = req.body || {};
  const m = await one('SELECT * FROM findme_matches WHERE employee_id=$1 AND photo=$2', [req.user.id, String(b.key || '')]);
  if (!m) throw new Bad('That photo isn\'t in your list.');
  if (b.answer === 'not_me') {
    if (m.review === 'kept') throw new Bad("An administrator already checked this photo and it's you. Questions? Talk to HR or the Community Connection team.");
    if (m.review !== 'pending') {
      await q(`UPDATE findme_matches SET review='pending', reported_at=now() WHERE employee_id=$1 AND photo=$2`, [req.user.id, m.photo]);
      await audit(req.user.id, 'findme.not_me', `employee:${req.user.id}`, { distance: m.distance, photo: m.photo });
      const admins = (await many(`SELECT id FROM employees WHERE active AND 'admin' = ANY(roles)`)).map(x => x.id);
      if (admins.length) try { await require('../push').sendTo(admins, { title: 'Find Me: "That\'s not me"', body: `${req.user.first_name || 'An employee'} ${req.user.last_name || ''} says a photo isn't them. Please check it.`.replace(/\s+/g, ' '), url: '/#/admin/findme' }); } catch (e) { console.error('findme notify:', e.message); }
    }
    return res.json({ ok: true, review: 'pending' });
  }
  if (b.answer !== 'me') throw new Bad('Answer "me" or "not_me".');
  await q('UPDATE findme_matches SET confirmed=true WHERE employee_id=$1 AND photo=$2', [req.user.id, m.photo]);
  let added = false;
  if (b.descriptor) {
    const d = readDescriptor(b.descriptor);
    const n = (await one('SELECT count(*)::int AS n FROM findme_samples WHERE employee_id=$1', [req.user.id])).n;
    if (n < MAX_SAMPLES) {
      await q(`INSERT INTO findme_samples (employee_id, source, descriptor_enc, model) VALUES ($1,'confirmed',$2,$3)`, [req.user.id, enc(d), MODEL]);
      added = true;
    }
  }
  await audit(req.user.id, 'findme.confirmed', `employee:${req.user.id}`, { distance: m.distance, sample_added: added });
  res.json({ ok: true, added });
});

// Check everything again from the start (after a new selfie or more samples). Keeps confirmed and "not me" answers.
r.post('/findme/recheck', consented, async (req, res) => {
  await q('DELETE FROM findme_checked WHERE employee_id=$1', [req.user.id]);
  res.json({ ok: true });
});

// No employee self-delete (Eddie, Dec 14 2026): CNB's personnel policy requires employees to consent to photos and
// biometric collection. Face data is deleted by an Administrator (Admin Desk > Find Me > Consent records), when the
// employee leaves CNB, after 12 months without use, or when Find Me is switched off for 30 days.

// ---------- face grouping (Marketing and Administrators) ----------
const grouper = [signedIn, async (req, res, next) => { if (await canGroup(req.user)) return next(); res.status(403).json({ error: 'Face grouping is switched off.' }); }];
const dist = (a, b) => { let t = 0; for (let i = 0; i < a.length; i++) { const x = a[i] - b[i]; t += x * x; } return Math.sqrt(t); };
const readBox = b => {
  const o = {}; for (const k of ['x', 'y', 'w', 'h']) { const v = Number(b && b[k]); if (!Number.isFinite(v) || v < -0.05 || v > 1.05) throw new Bad('Bad face box.'); o[k] = Math.round(v * 1e4) / 1e4; }
  return o;
};
// Every group's center, decrypted once per request.
async function centroids(c) {
  return (await c.query('SELECT id, employee_id, centroid_enc, faces FROM findme_groups')).rows.map(g => ({ ...g, c: dec(g.centroid_enc) })).filter(g => g.c);
}
// Adds a face to the nearest group within the threshold (named groups win ties), or starts a new group.
async function place(c, groups, face, threshold, runId) {
  let best = null;
  for (const g of groups) { const d = dist(face.d, g.c); if (d <= threshold && (!best || d < best.d - 0.01 || (Math.abs(d - best.d) <= 0.01 && g.employee_id && !best.g.employee_id))) best = { g, d }; }
  let g = best && best.g;
  if (!g) {
    const row = (await c.query('INSERT INTO findme_groups (centroid_enc, faces) VALUES ($1,0) RETURNING id', [enc(face.d)])).rows[0];
    g = { id: row.id, employee_id: null, c: face.d.slice(), faces: 0 };
    groups.push(g);
  }
  g.c = g.c.map((v, i) => (v * g.faces + face.d[i]) / (g.faces + 1));
  g.faces += 1;
  await c.query('UPDATE findme_groups SET centroid_enc=$2, faces=$3 WHERE id=$1', [g.id, enc(g.c), g.faces]);
  await c.query('INSERT INTO findme_faces (run_id, group_id, photo, box, descriptor_enc) VALUES ($1,$2,$3,$4,$5)', [runId, g.id, face.photo, JSON.stringify(face.box), enc(face.d)]);
  if (g.employee_id) {
    await c.query(`INSERT INTO findme_matches (employee_id, photo, distance) VALUES ($1,$2,$3)
      ON CONFLICT (employee_id, photo) DO UPDATE SET distance=LEAST(findme_matches.distance, EXCLUDED.distance)`, [g.employee_id, face.photo, best ? best.d : 0]);
  }
  return g;
}

// Albums Face Groups can scan: published gallery albums plus draft albums Marketing hasn't published yet (Eddie, Dec 14
// 2026: new photo sets arrive as drafts). Faces in a draft album can be found and named now; the photos show in Photos of
// You only once the album is published, because Find Me lists published gallery photos only.
async function draftAlbums() {
  return many(`SELECT a.id, a.title, to_char(a.event_date,'YYYY-MM-DD') AS date, COALESCE(m.name,'Permian Basin') AS market,
      (SELECT count(*)::int FROM photos p WHERE p.album_id=a.id) AS count
    FROM photo_albums a LEFT JOIN markets m ON m.id=a.market_id WHERE a.status <> 'published'
      AND EXISTS (SELECT 1 FROM photos p WHERE p.album_id=a.id) ORDER BY a.event_date DESC NULLS LAST, a.id DESC`);
}
async function scanPhotos(id) {
  const pub = await require('../gallery').albumBase(id);
  if (pub) return pub.photos.map(p => p.src);
  const m = /^u-(\d+)$/.exec(String(id || ''));
  if (!m) return null;
  const a = await one(`SELECT id FROM photo_albums WHERE id=$1`, [Number(m[1])]);
  if (!a) return null;
  return (await many('SELECT id FROM photos WHERE album_id=$1 ORDER BY sort, taken_on NULLS LAST, id', [a.id])).map(p => `/api/photos/${p.id}`);
}
r.get('/admin/findme/albums', grouper, async (req, res) => {
  const scanned = new Set((await many(`SELECT DISTINCT jsonb_array_elements_text(albums) AS a FROM findme_runs`)).map(x => x.a));
  const out = [];
  for (const a of await require('../gallery').albums()) out.push({ id: a.id, title: a.title, date: a.date, market: a.market, count: a.count, draft: false, scanned: scanned.has(a.id) });
  for (const a of await draftAlbums()) { const id = 'u-' + a.id; out.push({ id, title: a.title, date: a.date || '', market: a.market, count: a.count, draft: true, scanned: scanned.has(id) }); }
  out.sort((x, y) => String(y.date).localeCompare(String(x.date)));
  res.json({ albums: out });
});
r.get('/admin/findme/albums/:id/photos', grouper, async (req, res) => {
  const ps = await scanPhotos(req.params.id);
  if (!ps) throw new Bad('Album not found.', 404);
  res.json({ photos: ps.map(key => ({ key })) });
});
r.post('/admin/findme/runs', grouper, async (req, res) => {
  const ids = [...new Set((Array.isArray((req.body || {}).albums) ? req.body.albums : []).map(String))].slice(0, 50);
  if (!ids.length) throw new Bad('Pick at least one album.');
  for (const id of ids) if (!await scanPhotos(id)) throw new Bad('Album not found.');
  const run = await one('INSERT INTO findme_runs (run_by, albums) VALUES ($1,$2) RETURNING id', [req.user.id, JSON.stringify(ids)]);
  await audit(req.user.id, 'findme.group_run', `findme_run:${run.id}`, { albums: ids.length });
  res.json({ run: run.id });
});
// A batch of faces the browser found: [{ photo, box: {x,y,w,h} as fractions of the photo, descriptor: [128] }].
r.post('/admin/findme/runs/:id/faces', grouper, async (req, res) => {
  const run = await one('SELECT * FROM findme_runs WHERE id=$1', [Number(req.params.id) || 0]);
  if (!run) throw new Bad('Run not found.', 404);
  const b = req.body || {};
  const allowedPhotos = new Set();
  for (const id of run.albums) (await scanPhotos(id) || []).forEach(k => allowedPhotos.add(k));
  const photos = [...new Set((Array.isArray(b.photos) ? b.photos : []).map(String))].filter(k => allowedPhotos.has(k)).slice(0, 60);
  const faces = (Array.isArray(b.faces) ? b.faces : []).slice(0, 600).map(f => ({ photo: String(f && f.photo), box: readBox(f && f.box), d: readDescriptor(f && f.descriptor) }))
    .filter(f => photos.includes(f.photo));
  const cfg = await config();
  let added = 0;
  await tx(async c => {
    await c.query('SELECT pg_advisory_xact_lock($1)', [GROUP_LOCK]);   // the retention worker can't delete groups mid-batch
    // Photos checked again replace their earlier faces, so running an album twice doesn't double-count.
    if (photos.length) {
      const old = (await c.query('DELETE FROM findme_faces WHERE photo = ANY($1::text[]) AND group_id IN (SELECT id FROM findme_groups WHERE employee_id IS NULL) RETURNING group_id', [photos])).rows;
      for (const gid of new Set(old.map(o => o.group_id))) await c.query('DELETE FROM findme_groups g WHERE id=$1 AND NOT EXISTS (SELECT 1 FROM findme_faces f WHERE f.group_id=g.id)', [gid]);
      const named = new Set((await c.query('SELECT photo FROM findme_faces WHERE photo = ANY($1::text[])', [photos])).rows.map(x => x.photo));
      for (let i = faces.length - 1; i >= 0; i--) if (named.has(faces[i].photo)) faces.splice(i, 1);
    }
    const groups = await centroids(c);   // read inside the transaction, so groups emptied above are gone
    for (const f of faces) { await place(c, groups, f, cfg.threshold, run.id); added++; }
    await c.query('UPDATE findme_runs SET photos=photos+$2, faces=faces+$3 WHERE id=$1', [run.id, photos.length, added]);
  });
  // Match the new faces to everyone who has a face on file, so Photos of You fills in without each phone re-reading photos.
  if (faces.length) {
    const people = await many(`SELECT s.employee_id, s.descriptor_enc FROM findme_samples s
      WHERE EXISTS (SELECT 1 FROM findme_consents c WHERE c.employee_id=s.employee_id AND c.withdrawn_at IS NULL AND c.expires_at > now())
        AND NOT EXISTS (SELECT 1 FROM findme_optouts o WHERE o.employee_id=s.employee_id)`);
    const by = new Map();
    for (const x of people) { const d = dec(x.descriptor_enc); if (d) (by.get(x.employee_id) || by.set(x.employee_id, []).get(x.employee_id)).push(d); }
    for (const [emp, samples] of by) for (const f of faces) {
      const x = Math.min(...samples.map(s2 => dist(f.d, s2)));
      if (x <= cfg.threshold) await q(`INSERT INTO findme_matches (employee_id, photo, distance) VALUES ($1,$2,$3)
        ON CONFLICT (employee_id, photo) DO UPDATE SET distance=LEAST(findme_matches.distance, EXCLUDED.distance)`, [emp, f.photo, x]);
    }
  }
  res.json({ ok: true, photos: photos.length, faces: added });
});
// Groups to name (biggest first) and named groups. Each face comes with its photo and box so the browser can crop it.
r.get('/admin/findme/groups', grouper, async (req, res) => {
  const gs = await many(`SELECT g.id, g.employee_id, g.faces, g.created_at, e.first_name || ' ' || e.last_name AS name
    FROM findme_groups g LEFT JOIN employees e ON e.id=g.employee_id ORDER BY (g.employee_id IS NULL) DESC, g.faces DESC, g.id LIMIT 300`);
  const faces = gs.length ? await many(`SELECT id, group_id, photo, box FROM (SELECT f.*, row_number() OVER (PARTITION BY group_id ORDER BY id) AS rn FROM findme_faces f WHERE group_id = ANY($1::int[])) x WHERE rn <= 6`, [gs.map(g => g.id)]) : [];
  const by = {}; for (const f of faces) (by[f.group_id] = by[f.group_id] || []).push({ id: f.id, photo: f.photo, box: f.box });
  const optouts = (await many('SELECT employee_id FROM findme_optouts')).map(x => x.employee_id);
  // Name suggestions: the closest headshot face to each unnamed group, when it's within the strictness setting.
  const suggest = {};
  const open = gs.filter(g => !g.employee_id).map(g => g.id);
  if (open.length) {
    const cfg = await config();
    const heads = (await many(`SELECT s.employee_id, s.descriptor_enc, e.first_name || ' ' || e.last_name AS name FROM findme_samples s JOIN employees e ON e.id=s.employee_id
      WHERE s.source='profile' AND e.active AND NOT EXISTS (SELECT 1 FROM findme_optouts o WHERE o.employee_id=s.employee_id)`)).map(h => ({ ...h, d: dec(h.descriptor_enc) })).filter(h => h.d);
    if (heads.length) {
      for (const g of await many('SELECT id, centroid_enc FROM findme_groups WHERE id = ANY($1::int[])', [open])) {
        const cd = dec(g.centroid_enc); if (!cd) continue;
        let best = null;
        for (const h of heads) { const x = dist(cd, h.d); if (!best || x < best.distance) best = { employee_id: h.employee_id, name: h.name, distance: Math.round(x * 1000) / 1000 }; }
        if (best && best.distance <= cfg.threshold) suggest[g.id] = best;
      }
    }
  }
  res.json({ keepDays: GROUP_KEEP_DAYS, groups: gs.map(g => ({ ...g, suggest: suggest[g.id] || null, sample: by[g.id] || [], expires: g.employee_id ? null : new Date(Date.parse(g.created_at) + GROUP_KEEP_DAYS * 864e5) })), optouts });
});
r.get('/admin/findme/people', grouper, async (req, res) => {
  const people = await many(`SELECT e.id, e.first_name || ' ' || e.last_name AS name, COALESCE(b.name, d.name, '') AS place,
      EXISTS (SELECT 1 FROM findme_optouts o WHERE o.employee_id=e.id) AS opted_out
    FROM employees e LEFT JOIN branches b ON b.id=e.branch_id LEFT JOIN departments d ON d.id=e.department_id WHERE e.active ORDER BY e.last_name, e.first_name`);
  res.json({ people });
});
// Name a group as an employee. If they already have a group, the two merge. Uses the consent basis on file.
r.put('/admin/findme/groups/:id', grouper, async (req, res) => {
  const gid = Number(req.params.id) || 0;
  const g = await one('SELECT * FROM findme_groups WHERE id=$1', [gid]);
  if (!g) throw new Bad('Group not found.', 404);
  const empId = Number((req.body || {}).employee_id) || 0;
  const e = await one('SELECT id, first_name, last_name FROM employees WHERE id=$1 AND active', [empId]);
  if (!e) throw new Bad('Pick an employee from the list.');
  if (await one('SELECT 1 FROM findme_optouts WHERE employee_id=$1', [empId])) throw new Bad(`${e.first_name} turned off face recognition, so their face can't be named. Choose "Not an employee / don't keep" instead.`);
  const cfg = await config();
  const result = await tx(async c => {
    let target = (await c.query('SELECT * FROM findme_groups WHERE employee_id=$1 AND id<>$2 ORDER BY id LIMIT 1', [empId, gid])).rows[0];
    if (target) {
      // Merge: move faces, recompute the center from every face.
      await c.query('UPDATE findme_faces SET group_id=$1 WHERE group_id=$2', [target.id, gid]);
      await c.query('DELETE FROM findme_groups WHERE id=$1', [gid]);
    } else {
      await c.query('UPDATE findme_groups SET employee_id=$2, named_by=$3, named_at=now() WHERE id=$1', [gid, empId, req.user.id]);
      target = { id: gid };
    }
    const fs = (await c.query('SELECT photo, descriptor_enc FROM findme_faces WHERE group_id=$1', [target.id])).rows.map(f => ({ photo: f.photo, d: dec(f.descriptor_enc) })).filter(f => f.d);
    const center = fs[0].d.map((_, i) => fs.reduce((t, f) => t + f.d[i], 0) / fs.length);
    await c.query('UPDATE findme_groups SET centroid_enc=$2, faces=$3 WHERE id=$1', [target.id, enc(center), fs.length]);
    for (const f of fs) {
      await c.query(`INSERT INTO findme_matches (employee_id, photo, distance) VALUES ($1,$2,$3) ON CONFLICT (employee_id, photo) DO NOTHING`, [empId, f.photo, Math.round(dist(f.d, center) * 1000) / 1000]);
    }
    const has = (await c.query(`SELECT 1 FROM findme_consents WHERE employee_id=$1 AND withdrawn_at IS NULL AND expires_at > now()`, [empId])).rows[0];
    if (!has) await c.query(`INSERT INTO findme_consents (employee_id, terms_version, expires_at, basis) VALUES ($1,$2, now() + make_interval(days => $3), 'company')`, [empId, TERMS_VERSION, LIMITS.expireDays]);
    return { group: target.id, faces: fs.length, merged: target.id !== gid };
  });
  await audit(req.user.id, 'findme.group_named', `employee:${empId}`, { group: result.group, faces: result.faces, merged: result.merged, basis: cfg.consent_basis && cfg.consent_basis.document });
  res.json({ ok: true, ...result, name: `${e.first_name} ${e.last_name}` });
});
// "Not an employee / don't keep" (a guest, a child, a stranger) or "Unname": deletes the group and every face in it,
// or (unname) drops the name so it can be named again.
r.delete('/admin/findme/groups/:id', grouper, async (req, res) => {
  const g = await one('SELECT * FROM findme_groups WHERE id=$1', [Number(req.params.id) || 0]);
  if (!g) throw new Bad('Group not found.', 404);
  if (g.employee_id) {
    const photos = (await many('SELECT photo FROM findme_faces WHERE group_id=$1', [g.id])).map(x => x.photo);
    await q('DELETE FROM findme_matches WHERE employee_id=$1 AND photo = ANY($2::text[]) AND NOT confirmed', [g.employee_id, photos]);
  }
  await q('DELETE FROM findme_groups WHERE id=$1', [g.id]);
  await audit(req.user.id, 'findme.group_deleted', `findme_group:${g.id}`, { faces: g.faces, was_named: !!g.employee_id });
  res.json({ ok: true });
});
// Take one wrong face out of a group (deleted, not moved).
// "Who is this?" on a single face (Eddie, Dec 15 2026): move one face to an employee, out of a group it was wrongly put in.
// It joins that person's named group (one is started if they have none), they get the photo as a match, and their
// consent record uses the basis on file, the same as naming a whole group.
async function recenter(c, gid) {
  const left = (await c.query('SELECT descriptor_enc FROM findme_faces WHERE group_id=$1', [gid])).rows.map(x => dec(x.descriptor_enc)).filter(Boolean);
  if (!left.length) { await c.query('DELETE FROM findme_groups WHERE id=$1', [gid]); return 0; }
  await c.query('UPDATE findme_groups SET centroid_enc=$2, faces=$3 WHERE id=$1', [gid, enc(left[0].map((_, i) => left.reduce((t, d) => t + d[i], 0) / left.length)), left.length]);
  return left.length;
}
r.put('/admin/findme/faces/:id', grouper, async (req, res) => {
  const f = await one('SELECT f.*, g.employee_id FROM findme_faces f JOIN findme_groups g ON g.id=f.group_id WHERE f.id=$1', [Number(req.params.id) || 0]);
  if (!f) throw new Bad('Face not found.', 404);
  const empId = Number((req.body || {}).employee_id) || 0;
  const e = await one('SELECT id, first_name, last_name FROM employees WHERE id=$1 AND active', [empId]);
  if (!e) throw new Bad('Pick an employee from the list.');
  if (f.employee_id === empId) return res.json({ ok: true, name: `${e.first_name} ${e.last_name}`, unchanged: true });
  if (await one('SELECT 1 FROM findme_optouts WHERE employee_id=$1', [empId])) throw new Bad(`${e.first_name} turned off face recognition, so this face can't be named as them.`);
  const cfg = await config();
  const d = dec(f.descriptor_enc);
  if (!d) throw new Bad('That face reading can\'t be read. Remove it instead.');
  const result = await tx(async c => {
    await c.query('SELECT pg_advisory_xact_lock($1)', [GROUP_LOCK]);
    let target = (await c.query('SELECT id FROM findme_groups WHERE employee_id=$1 ORDER BY id LIMIT 1', [empId])).rows[0];
    if (!target) target = (await c.query('INSERT INTO findme_groups (employee_id, centroid_enc, faces, named_by, named_at) VALUES ($1,$2,0,$3,now()) RETURNING id', [empId, enc(d), req.user.id])).rows[0];
    await c.query('UPDATE findme_faces SET group_id=$2 WHERE id=$1', [f.id, target.id]);
    // The old person loses this photo unless another of their faces is in it (or they confirmed it themselves).
    if (f.employee_id) await c.query('DELETE FROM findme_matches WHERE employee_id=$1 AND photo=$2 AND NOT confirmed AND NOT EXISTS (SELECT 1 FROM findme_faces x JOIN findme_groups g ON g.id=x.group_id WHERE x.photo=$2 AND g.employee_id=$1)', [f.employee_id, f.photo]);
    await recenter(c, f.group_id);
    await recenter(c, target.id);
    await c.query(`INSERT INTO findme_matches (employee_id, photo, distance) VALUES ($1,$2,0) ON CONFLICT (employee_id, photo) DO UPDATE SET not_me=false`, [empId, f.photo]);
    const has = (await c.query(`SELECT 1 FROM findme_consents WHERE employee_id=$1 AND withdrawn_at IS NULL AND expires_at > now()`, [empId])).rows[0];
    if (!has) await c.query(`INSERT INTO findme_consents (employee_id, terms_version, expires_at, basis) VALUES ($1,$2, now() + make_interval(days => $3), 'company')`, [empId, TERMS_VERSION, LIMITS.expireDays]);
    return { group: target.id };
  });
  await audit(req.user.id, 'findme.face_assigned', `employee:${empId}`, { from_group: f.group_id, to_group: result.group, basis: cfg.consent_basis && cfg.consent_basis.document });
  res.json({ ok: true, name: `${e.first_name} ${e.last_name}`, group: result.group });
});
r.delete('/admin/findme/faces/:id', grouper, async (req, res) => {
  const f = await one('SELECT f.*, g.employee_id FROM findme_faces f JOIN findme_groups g ON g.id=f.group_id WHERE f.id=$1', [Number(req.params.id) || 0]);
  if (!f) throw new Bad('Face not found.', 404);
  await tx(async c => {
    await c.query('DELETE FROM findme_faces WHERE id=$1', [f.id]);
    if (f.employee_id) await c.query('DELETE FROM findme_matches WHERE employee_id=$1 AND photo=$2 AND NOT confirmed AND NOT EXISTS (SELECT 1 FROM findme_faces x JOIN findme_groups g ON g.id=x.group_id WHERE x.photo=$2 AND g.employee_id=$1)', [f.employee_id, f.photo]);
    const left = (await c.query('SELECT descriptor_enc FROM findme_faces WHERE group_id=$1', [f.group_id])).rows.map(x => dec(x.descriptor_enc)).filter(Boolean);
    if (!left.length) await c.query('DELETE FROM findme_groups WHERE id=$1', [f.group_id]);
    else await c.query('UPDATE findme_groups SET centroid_enc=$2, faces=$3 WHERE id=$1', [f.group_id, enc(left[0].map((_, i) => left.reduce((t, d) => t + d[i], 0) / left.length)), left.length]);
  });
  await audit(req.user.id, 'findme.face_removed', `findme_group:${f.group_id}`, {});
  res.json({ ok: true });
});

// ---------- Administrators ----------
// ---------- photo search routes ----------
const searcher = [signedIn, async (req, res, next) => (await canSearch(req.user) ? next() : res.status(403).json({ error: "Photo search isn't available to you." }))];
// No reason needed (Eddie, Dec 16 2026): anyone allowed can search anyone. Every search and download is still logged
// (who searched for whom, when, how many photos) and Administrators see that log in Find Me > Photo Search.
// An optional note is kept if the client sends one.
function readReason(b) {
  const note = String((b || {}).note || '').trim().slice(0, 200);
  return note ? { note } : {};
}
async function searchTarget(id) {
  const e = await one('SELECT id, first_name, last_name, active FROM employees WHERE id=$1', [Number(id) || 0]);
  if (!e) throw new Bad('Employee not found.', 404);
  if (await one('SELECT 1 FROM findme_optouts WHERE employee_id=$1', [e.id])) throw new Bad(`${e.first_name} asked not to be recognized, so their photos can't be searched.`);
  return e;
}
r.get('/findme/search', searcher, async (req, res) => {
  const people = await many(`SELECT e.id, e.first_name || ' ' || e.last_name AS name, COALESCE(b.name, d.name, '') AS place, e.active
    FROM employees e LEFT JOIN branches b ON b.id=e.branch_id LEFT JOIN departments d ON d.id=e.department_id
    WHERE e.emp_no NOT LIKE 'D-%' AND NOT EXISTS (SELECT 1 FROM findme_optouts o WHERE o.employee_id=e.id)
      AND (e.active OR EXISTS (SELECT 1 FROM findme_samples s WHERE s.employee_id=e.id) OR EXISTS (SELECT 1 FROM findme_groups g WHERE g.employee_id=e.id))
    ORDER BY e.last_name, e.first_name`);
  res.json({ people, reasons: REASONS });
});
r.post('/findme/search/:id', searcher, async (req, res) => {
  const why = readReason(req.body);
  const e = await searchTarget(req.params.id);
  const photos = await photosOf(e.id);
  await audit(req.user.id, 'findme.search', `employee:${e.id}`, { ...why, photos: photos.length });
  res.json({ name: `${e.first_name} ${e.last_name}`, photos });
});
r.post('/findme/search/:id/zip', searcher, async (req, res) => {
  const why = readReason(req.body);
  const e = await searchTarget(req.params.id);
  const photos = (await photosOf(e.id)).slice(0, 400);
  const { zip } = require('../zip');
  const entries = [];
  for (const [i, p] of photos.entries()) {
    const img = await photoBytes(p.key);
    if (img) entries.push({ name: `${String(i + 1).padStart(3, '0')} ${p.date || ''} ${p.title || ''}.jpg`.replace(/\s+/g, ' '), data: img });
  }
  await audit(req.user.id, 'findme.search_download', `employee:${e.id}`, { ...why, photos: entries.length });
  res.type('application/zip').attachment(`${e.first_name} ${e.last_name} photos.zip`.replace(/[^\w .-]/g, '')).send(zip(entries));
});
// Who can search: Administrators only.
r.get('/admin/findme/search', admin, async (req, res) => {
  const sc = await searchCfg();
  const ids = [...new Set([...(sc.allow || []), ...(sc.deny || [])])];
  const names = ids.length ? Object.fromEntries((await many(`SELECT id, first_name || ' ' || last_name AS name FROM employees WHERE id = ANY($1::int[])`, [ids])).map(x => [x.id, x.name])) : {};
  const log = await many(`SELECT a.at AS created_at, a.action, a.target, a.detail, u.first_name || ' ' || u.last_name AS who, t.first_name || ' ' || t.last_name AS whom
    FROM audit_log a LEFT JOIN employees u ON u.id=a.actor_id LEFT JOIN employees t ON 'employee:' || t.id = a.target
    WHERE a.action IN ('findme.search','findme.search_download','findme.search_settings') ORDER BY a.id DESC LIMIT 100`);
  res.json({ settings: sc, groups: SEARCH_GROUPS, reasons: REASONS, allow: (sc.allow || []).map(id => ({ id, name: names[id] || `#${id}` })), deny: (sc.deny || []).map(id => ({ id, name: names[id] || `#${id}` })), log });
});
r.put('/admin/findme/search', admin, async (req, res) => {
  const b = req.body || {};
  const ids = v => [...new Set((Array.isArray(v) ? v : []).map(Number).filter(n => Number.isInteger(n) && n > 0))].slice(0, 2000);
  const next = { enabled: b.enabled === true, groups: (Array.isArray(b.groups) ? b.groups : []).filter(g => SEARCH_GROUPS[g]), allow: ids(b.allow), deny: ids(b.deny) };
  next.allow = next.allow.filter(id => !next.deny.includes(id));
  const known = new Set((await many('SELECT id FROM employees WHERE id = ANY($1::int[])', [[...next.allow, ...next.deny]])).map(x => x.id));
  next.allow = next.allow.filter(id => known.has(id)); next.deny = next.deny.filter(id => known.has(id));
  next.updated_at = new Date().toISOString(); next.updated_by = `${req.user.first_name} ${req.user.last_name}`;
  await q(`INSERT INTO settings (key, value) VALUES ($1,$2) ON CONFLICT (key) DO UPDATE SET value=EXCLUDED.value`, [SEARCH_KEY, JSON.stringify(next)]);
  await audit(req.user.id, 'findme.search_settings', 'findme', { enabled: next.enabled, groups: next.groups, allow: next.allow.length, deny: next.deny.length });
  res.json({ ok: true, settings: next });
});

// ---------- headshots as starting faces (Eddie, Dec 15 2026) ----------
// When an admin loads profile photos, their browser reads the face in each headshot and saves it here as that person's
// 'profile' sample, so Find Me works for them without a selfie and Face Groups can suggest names. Relies on the consent
// basis on file (no basis named = not allowed). People who opted out are skipped. A selfie adds to it; it doesn't replace it.
const loader = [signedIn, (req, res, next) => (A.can(req.user, 'data.import') || isAdmin(req.user) ? next() : res.status(403).json({ error: "You don't have access to that." }))];
const headshotsOn = c => !!(c.enabled && c.consent_basis && c.consent_basis.document);
r.get('/admin/findme/profile-faces', loader, async (req, res) => {
  const cfg = await config();
  const people = await many(`SELECT e.id, e.first_name || ' ' || e.last_name AS name, p.updated_at AS photo_at,
      (SELECT max(s.created_at) FROM findme_samples s WHERE s.employee_id=e.id AND s.source='profile') AS face_at,
      EXISTS (SELECT 1 FROM findme_optouts o WHERE o.employee_id=e.id) AS opted_out
    FROM employees e JOIN profile_photos p ON p.employee_id=e.id WHERE e.active ORDER BY e.last_name, e.first_name`);
  res.json({ on: headshotsOn(cfg), why: !cfg.enabled ? 'Find Me is switched off.' : headshotsOn(cfg) ? null : 'No consent basis is named on the Find Me admin page.',
    people: people.map(p => ({ ...p, todo: !p.opted_out && (!p.face_at || Date.parse(p.face_at) < Date.parse(p.photo_at)) })) });
});
r.put('/admin/findme/profile-faces/:id', loader, async (req, res) => {
  const cfg = await config();
  if (!headshotsOn(cfg)) throw new Bad('Find Me is off or has no consent basis on file, so headshot faces aren\'t saved.', 409);
  const id = Number(req.params.id) || 0;
  const e = await one('SELECT id FROM employees WHERE id=$1 AND active', [id]);
  if (!e) throw new Bad('Employee not found.', 404);
  if (await one('SELECT 1 FROM findme_optouts WHERE employee_id=$1', [id])) return res.json({ ok: true, skipped: 'opted_out' });
  const d = readDescriptor((req.body || {}).descriptor);
  await tx(async c => {
    await c.query(`DELETE FROM findme_samples WHERE employee_id=$1 AND source='profile'`, [id]);
    await c.query(`INSERT INTO findme_samples (employee_id, source, descriptor_enc, model) VALUES ($1,'profile',$2,$3)`, [id, enc(d), MODEL]);
    await c.query('DELETE FROM findme_checked WHERE employee_id=$1', [id]);   // check the gallery again with the new face
    const has = (await c.query(`SELECT id FROM findme_consents WHERE employee_id=$1 AND withdrawn_at IS NULL AND expires_at > now() ORDER BY id DESC LIMIT 1`, [id])).rows[0];
    if (has) await c.query('UPDATE findme_consents SET expires_at=GREATEST(expires_at, now() + make_interval(days => $2)) WHERE id=$1', [has.id, LIMITS.expireDays]);
    else await c.query(`INSERT INTO findme_consents (employee_id, terms_version, expires_at, basis) VALUES ($1,$2, now() + make_interval(days => $3), 'profile')`, [id, TERMS_VERSION, LIMITS.expireDays]);
  });
  await audit(req.user.id, 'findme.profile_face', `employee:${id}`, { model: MODEL, basis: cfg.consent_basis.document });
  res.json({ ok: true });
});

// "That's not me" reports for administrators: the photo, who reported it, and how often that person has reported photos
// (so someone untagging themselves out of shyness stands out). Not them = hidden from that person; It is them = stays.
r.get('/admin/findme/reports', admin, async (req, res) => {
  const all = new Map((await galleryPhotos()).map(p => [p.key, p]));
  const rows = await many(`SELECT m.employee_id, m.photo, m.distance, m.review, m.reported_at, m.reviewed_at,
      e.first_name || ' ' || e.last_name AS name, r.first_name || ' ' || r.last_name AS reviewed_by,
      (SELECT count(*)::int FROM findme_matches x WHERE x.employee_id=m.employee_id AND x.reported_at > now() - interval '90 days') AS reports_90d,
      (SELECT count(*)::int FROM findme_matches x WHERE x.employee_id=m.employee_id AND x.review='kept') AS kept_total
    FROM findme_matches m JOIN employees e ON e.id=m.employee_id LEFT JOIN employees r ON r.id=m.reviewed_by
    WHERE m.review IS NOT NULL ORDER BY (m.review='pending') DESC, m.reported_at DESC LIMIT 300`);
  res.json({ reports: rows.map(x => ({ ...x, th: (all.get(x.photo) || {}).th || x.photo, distance: Number(x.distance) })) });
});
r.put('/admin/findme/reports', admin, async (req, res) => {
  const b = req.body || {};
  const empId = Number(b.employee_id) || 0, photo = String(b.photo || '');
  if (!['not_them', 'them'].includes(b.decision)) throw new Bad('Choose "Not them" or "It is them".');
  const m = await one('SELECT * FROM findme_matches WHERE employee_id=$1 AND photo=$2 AND review IS NOT NULL', [empId, photo]);
  if (!m) throw new Bad('That report is gone.', 404);
  if (b.decision === 'not_them') await q(`UPDATE findme_matches SET not_me=true, confirmed=false, review='removed', reviewed_by=$3, reviewed_at=now() WHERE employee_id=$1 AND photo=$2`, [empId, photo, req.user.id]);
  else await q(`UPDATE findme_matches SET not_me=false, confirmed=true, review='kept', reviewed_by=$3, reviewed_at=now() WHERE employee_id=$1 AND photo=$2`, [empId, photo, req.user.id]);
  await audit(req.user.id, 'findme.report_decided', `employee:${empId}`, { decision: b.decision, photo });
  res.json({ ok: true });
});
r.get('/admin/findme', admin, async (req, res) => {
  const cfg = await config();
  const people = await many(`SELECT c.employee_id, e.first_name || ' ' || e.last_name AS name, c.basis, c.consented_at, c.expires_at, c.withdrawn_at, c.ended_reason,
      (SELECT count(*)::int FROM findme_samples s WHERE s.employee_id=c.employee_id AND c.withdrawn_at IS NULL) AS samples
    FROM findme_consents c JOIN employees e ON e.id=c.employee_id ORDER BY c.id DESC LIMIT 200`);
  const stats = await one(`SELECT
      (SELECT count(DISTINCT employee_id)::int FROM findme_consents WHERE withdrawn_at IS NULL AND expires_at > now()) AS active,
      (SELECT count(DISTINCT employee_id)::int FROM findme_samples) AS enrolled,
      (SELECT count(*)::int FROM findme_consents WHERE ended_reason='withdrawn') AS withdrawn,
      (SELECT count(*)::int FROM findme_matches WHERE NOT not_me) AS matches,
      (SELECT count(*)::int FROM findme_matches WHERE not_me) AS not_me,
      (SELECT count(*)::int FROM findme_matches WHERE review='pending') AS reports_pending,
      (SELECT count(*)::int FROM findme_matches WHERE confirmed) AS confirmed,
      (SELECT count(*)::int FROM findme_groups WHERE employee_id IS NULL) AS open_groups,
      (SELECT count(*)::int FROM findme_groups WHERE employee_id IS NOT NULL) AS named_groups,
      (SELECT count(*)::int FROM findme_faces) AS faces,
      (SELECT count(*)::int FROM findme_optouts) AS optouts`);
  const log = await many(`SELECT a.action, a.target, a.detail, a.at AS created_at, e.first_name || ' ' || e.last_name AS who
    FROM audit_log a LEFT JOIN employees e ON e.id=a.actor_id WHERE a.action LIKE 'findme.%' ORDER BY a.id DESC LIMIT 60`);
  res.json({ settings: cfg, stats, people, log, termsVersion: TERMS_VERSION, model: MODEL, limits: LIMITS });
});
r.put('/admin/findme', admin, async (req, res) => {
  const b = req.body || {};
  const cur = await config();
  const enabled = b.enabled === undefined ? cur.enabled : b.enabled === true;
  const live = enabled && (b.live === undefined ? cur.live : b.live === true);
  let consentBasis = cur.consent_basis;
  if (b.consent_basis !== undefined) {
    const cb = b.consent_basis || {};
    const doc = String(cb.document || '').trim().slice(0, 300), dated = String(cb.dated || '').trim().slice(0, 10);
    if (doc && !/^\d{4}-\d{2}-\d{2}$/.test(dated)) throw new Bad('Give the date of the consent form or policy.');
    consentBasis = doc ? { document: doc, dated, note: String(cb.note || '').trim().slice(0, 500), recorded_by: `${req.user.first_name} ${req.user.last_name}`, recorded_at: new Date().toISOString() } : null;
  }
  const grouping = enabled && (b.grouping === undefined ? cur.grouping : b.grouping === true);
  if (grouping && !(consentBasis && consentBasis.document)) throw new Bad('Record which consent form or policy covers face recognition (and its date) before turning on face grouping.');
  let threshold = b.threshold === undefined ? cur.threshold : Number(b.threshold);
  if (!Number.isFinite(threshold) || threshold < 0.35 || threshold > 0.6) throw new Bad('Match strictness must be between 0.35 and 0.60.');
  threshold = Math.round(threshold * 100) / 100;
  const next = { ...cur, enabled, live, threshold, grouping, consent_basis: consentBasis, off_since: enabled ? null : (cur.enabled ? new Date().toISOString() : cur.off_since),
    updated_at: new Date().toISOString(), updated_by: `${req.user.first_name} ${req.user.last_name}` };
  await q(`INSERT INTO settings (key, value) VALUES ('findme', $1) ON CONFLICT (key) DO UPDATE SET value=EXCLUDED.value`, [JSON.stringify(next)]);
  await audit(req.user.id, 'findme.settings', 'findme', { enabled, live, threshold, grouping, consent_basis: consentBasis && consentBasis.document, was: { enabled: cur.enabled, live: cur.live, threshold: cur.threshold, grouping: cur.grouping } });
  res.json({ ok: true, settings: next });
});
// Delete one person's face data (Administrators): for example, at HR's request.
r.post('/admin/findme/people/:id/delete', admin, async (req, res) => {
  const id = Number(req.params.id) || 0;
  const e = await one('SELECT id, first_name, last_name FROM employees WHERE id=$1', [id]);
  if (!e) throw new Bad('Person not found.', 404);
  const n = await wipe(id, 'admin_removed', req.user.id);
  res.json({ ok: true, name: `${e.first_name} ${e.last_name}`, ...n });
});
// Delete everyone's face data now (for example, when the test ends or Legal asks).
r.post('/admin/findme/delete-all', admin, async (req, res) => {
  if ((req.body || {}).confirm !== 'DELETE') throw new Bad('Type DELETE to confirm.');
  const ids = (await many(`SELECT DISTINCT employee_id FROM findme_consents WHERE withdrawn_at IS NULL
    UNION SELECT DISTINCT employee_id FROM findme_samples UNION SELECT DISTINCT employee_id FROM findme_matches`)).map(x => x.employee_id);
  for (const id of ids) await wipe(id, 'admin_deleted_all', req.user.id);
  await q('DELETE FROM findme_groups');
  await audit(req.user.id, 'findme.deleted_all', 'findme', { people: ids.length });
  res.json({ ok: true, people: ids.length });
});

// ---------- retention worker (every 5 minutes) ----------
async function purge() {
  const cfg = await config();
  const ended = [];
  // Expired consent.
  for (const x of await many(`SELECT DISTINCT employee_id FROM findme_consents WHERE withdrawn_at IS NULL AND expires_at <= now()`)) ended.push([x.employee_id, 'expired']);
  // Left the bank (account deactivated).
  for (const x of await many(`SELECT DISTINCT s.employee_id FROM findme_consents s JOIN employees e ON e.id=s.employee_id WHERE s.withdrawn_at IS NULL AND NOT e.active
      UNION SELECT DISTINCT s.employee_id FROM findme_samples s JOIN employees e ON e.id=s.employee_id WHERE NOT e.active`)) ended.push([x.employee_id, 'left']);
  // Data with no active consent behind it (should never happen; belt and braces).
  for (const x of await many(`SELECT DISTINCT employee_id FROM findme_samples s WHERE NOT EXISTS (SELECT 1 FROM findme_consents c WHERE c.employee_id=s.employee_id AND c.withdrawn_at IS NULL AND c.expires_at > now())`)) ended.push([x.employee_id, 'no_consent']);
  for (const x of await many(`SELECT DISTINCT employee_id FROM findme_groups g WHERE employee_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM findme_consents c WHERE c.employee_id=g.employee_id AND c.withdrawn_at IS NULL AND c.expires_at > now())`)) ended.push([x.employee_id, 'no_consent']);
  if (cfg.enabled && !cfg.live) {
    // Testing mode: people who are no longer testers.
    const rows = await many(`SELECT DISTINCT c.employee_id AS id, e.roles FROM findme_consents c JOIN employees e ON e.id=c.employee_id WHERE c.withdrawn_at IS NULL AND c.basis IN ('in_app','paper')`);
    for (const x of rows) if (!tester({ roles: x.roles })) ended.push([x.id, 'not_a_tester']);
  }
  if (!cfg.enabled && cfg.off_since && Date.now() - Date.parse(cfg.off_since) > LIMITS.offKeepDays * 864e5) {
    for (const x of await many(`SELECT DISTINCT employee_id FROM findme_consents WHERE withdrawn_at IS NULL UNION SELECT DISTINCT employee_id FROM findme_samples`)) ended.push([x.employee_id, 'feature_off']);
  }
  const seen = new Set();
  for (const [id, why] of ended) { if (seen.has(id)) continue; seen.add(id); await wipe(id, why, null); }
  // Faces nobody named within 30 days (other people, guests, children): deleted. With the feature or grouping off past
  // the 30-day pause: all unnamed faces deleted too.
  const off = !groupingOn(cfg) && (!cfg.off_since || Date.now() - Date.parse(cfg.off_since) > LIMITS.offKeepDays * 864e5);
  const g = await tx(async c => {
    await c.query('SELECT pg_advisory_xact_lock($1)', [GROUP_LOCK]);
    return c.query(`DELETE FROM findme_groups WHERE employee_id IS NULL AND ($1 OR created_at < now() - make_interval(days => $2))`, [off, GROUP_KEEP_DAYS]);
  });
  if (g.rowCount) await audit(null, 'findme.unnamed_deleted', 'findme', { groups: g.rowCount, reason: off ? 'grouping_off' : `older_than_${GROUP_KEEP_DAYS}_days` });
  return seen.size + g.rowCount;
}
async function tick() { await purge(); }

module.exports = { OFF, DEFAULTS, name, migrate, router: r, perms, tick, purge, wipe, galleryPhotos, config, groupingOn, TERMS_VERSION, MODEL, MAX_SAMPLES, LIMITS, GROUP_KEEP_DAYS };
