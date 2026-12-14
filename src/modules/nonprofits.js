'use strict';
// Nonprofit directory (Galaxy replacement; Eddie, Nov 15 2026; mockup v89 "Nonprofits").
//   - Admin Opportunities page has an Opportunities | Nonprofits toggle.
//   - Each record: legal name, tax ID (EIN), mailing address, market, cause, website, main contact / phone / email, notes,
//     logo, and "usually CRA eligible" (new opportunities with them start with both CRA questions answered yes).
//   - Impact totals (events, employee volunteer hours, shifts, guests, CRA hours, value of volunteer time) and history.
//   - The new-opportunity form picks the nonprofit and pre-fills the venue and address.
// Ships empty: Eddie enters the details himself (Dec 13 2026). Names already used on opportunities show up as
// records with nothing else on file yet.
const express = require('express');
const { q, one, many, tx, audit, setting } = require('../db');
const Names = require('../nonprofit-names');
const A = require('../auth');
const { Bad, str, int, bool, oneOf, today, toCsv } = require('../util');

const name = 'nonprofits';
const CAUSES = ['Hunger relief', 'Housing', 'Youth and education', 'Seniors', 'Community and civic', 'Health', 'Animals', 'Other'];
const LOGO_TYPES = { 'image/png': 1, 'image/jpeg': 1, 'image/webp': 1 };
const LOGO_MAX = 1024 * 1024;

async function migrate(pool) {
  const cols = [
    ['ein', 'text'], ['address', 'text'], ['cause', 'text'], ['website', 'text'], ['contact_name', 'text'],
    ['contact_phone', 'text'], ['contact_email', 'text'], ['notes', 'text'], ['cra_default', 'boolean NOT NULL DEFAULT false'],
    ['logo', 'bytea'], ['logo_type', 'text'], ['logo_at', 'timestamptz'], ['updated_at', 'timestamptz'], ['updated_by', 'int REFERENCES employees(id)']
  ];
  for (const [c, t] of cols) await pool.query(`ALTER TABLE nonprofits ADD COLUMN IF NOT EXISTS ${c} ${t}`);
}

// Who can see and edit the directory: whoever creates volunteer opportunities (Market admins, Administrators).
const canManage = user => A.can(user, 'opps.createVolunteer');
async function perms(user) { return canManage(user) ? ['nonprofits.manage'] : []; }

const r = express.Router();
const signedIn = (req, res, next) => {
  if (!req.user) return res.status(401).json({ error: 'Please sign in.' });
  if (req.user.must_change) return res.status(403).json({ error: 'Please set a new password first.', mustChange: true });
  next();
};
const manage = (req, res, next) => signedIn(req, res, () => (canManage(req.user) ? next() : res.status(403).json({ error: "You don't have access to that." })));
const pickers = (req, res, next) => signedIn(req, res, () => (A.can(req.user, 'opps.create') ? next() : res.status(403).json({ error: "You don't have access to that." })));

const FIELDS = 'n.id, n.name, n.market_id, m.name AS market, n.ein, n.address, n.cause, n.website, n.contact_name, n.contact_phone, n.contact_email, n.notes, n.cra_default, (n.logo IS NOT NULL) AS has_logo, extract(epoch from n.logo_at)::bigint AS logo_v';

// Year window: a year like 2026, or 'all'.
function window_(y) {
  if (y === 'all') return ['1900-01-01', '2999-12-31', 'all'];
  const yr = /^\d{4}$/.test(String(y || '')) ? String(y) : today().slice(0, 4);
  return [`${yr}-01-01`, `${yr}-12-31`, yr];
}

// Impact per nonprofit: hours on its opportunities (employees only; guests counted separately), plus approved
// self-logged hours where the employee typed the nonprofit's name.
const IMPACT_SQL = `
  WITH h AS (
    SELECT o.nonprofit_id AS np, h.opp_id, h.minutes, h.guests, o.cra
      FROM hours h JOIN opportunities o ON o.id=h.opp_id
     WHERE h.status='approved' AND h.date BETWEEN $1 AND $2 AND o.nonprofit_id IS NOT NULL
    UNION ALL
    SELECT n.id, NULL, h.minutes, h.guests, false
      FROM hours h JOIN nonprofits n ON lower(trim(h.org_name)) = lower(n.name)
     WHERE h.status='approved' AND h.opp_id IS NULL AND h.date BETWEEN $1 AND $2),
  up AS (
    SELECT o.nonprofit_id AS np, sum(1 + jsonb_array_length(su.guests))::int AS n
      FROM signups su JOIN shifts s ON s.id=su.shift_id JOIN opportunities o ON o.id=s.opp_id
     WHERE s.date >= $3::date AND o.status='published' AND o.nonprofit_id IS NOT NULL GROUP BY 1)
  SELECT n.id,
         COALESCE((SELECT count(DISTINCT opp_id) FROM h WHERE h.np=n.id), 0)::int AS events,
         COALESCE((SELECT sum(minutes) FROM h WHERE h.np=n.id), 0)::int AS minutes,
         COALESCE((SELECT count(*) FROM h WHERE h.np=n.id), 0)::int AS shifts,
         COALESCE((SELECT sum(guests) FROM h WHERE h.np=n.id), 0)::int AS guests,
         COALESCE((SELECT sum(minutes) FROM h WHERE h.np=n.id AND h.cra), 0)::int AS cra_minutes,
         COALESCE((SELECT n FROM up WHERE up.np=n.id), 0)::int AS upcoming
    FROM nonprofits n`;
const hrs = m => Math.round((m / 60) * 100) / 100;

r.get('/admin/nonprofits', manage, async (req, res) => {
  const [from, to, label] = window_(req.query.year);
  const scope = A.marketScope(req.user);
  const [rows, imp] = await Promise.all([
    many(`SELECT ${FIELDS} FROM nonprofits n LEFT JOIN markets m ON m.id=n.market_id
           WHERE ($1::int IS NULL OR n.market_id=$1 OR n.market_id IS NULL) ORDER BY lower(n.name)`, [scope]),
    many(IMPACT_SQL, [from, to, today()])
  ]);
  const by = Object.fromEntries(imp.map(x => [x.id, x]));
  res.json({
    year: label, causes: CAUSES,
    nonprofits: rows.map(n => { const x = by[n.id] || {}; return { ...n, events: x.events || 0, hours: hrs(x.minutes || 0), upcoming: x.upcoming || 0 }; })
  });
});

async function loadOne(user, id) {
  const n = await one(`SELECT ${FIELDS} FROM nonprofits n LEFT JOIN markets m ON m.id=n.market_id WHERE n.id=$1`, [id]);
  if (!n) throw new Bad('Nonprofit not found.', 404);
  const scope = A.marketScope(user);
  if (scope && n.market_id && Number(n.market_id) !== Number(scope)) throw new Bad('That nonprofit belongs to another market.', 403);
  return n;
}

async function history(id, from, to) {
  const npName = (await one('SELECT name FROM nonprofits WHERE id=$1', [id])).name;
  const [opps, self] = await Promise.all([
    many(`SELECT o.id, o.title, o.cra, o.status, to_char(min(s.date),'YYYY-MM-DD') AS date, min(s.date) >= $4::date AS upcoming,
                 (SELECT count(*)::int FROM hours h WHERE h.opp_id=o.id AND h.status='approved') AS vols,
                 (SELECT COALESCE(sum(minutes),0)::int FROM hours h WHERE h.opp_id=o.id AND h.status='approved') AS minutes,
                 (SELECT COALESCE(sum(1 + jsonb_array_length(su.guests)),0)::int FROM signups su JOIN shifts s2 ON s2.id=su.shift_id WHERE s2.opp_id=o.id AND s2.date >= $4::date) AS signed_up
            FROM opportunities o JOIN shifts s ON s.opp_id=o.id
           WHERE o.nonprofit_id=$1 AND o.status <> 'draft'
           GROUP BY o.id HAVING max(s.date) BETWEEN $2::date AND $3::date OR max(s.date) >= $4::date
           ORDER BY min(s.date) DESC`, [id, from, to, today()]),
    many(`SELECT to_char(date,'YYYY-MM-DD') AS date, count(*)::int AS vols, sum(minutes)::int AS minutes
            FROM hours WHERE status='approved' AND opp_id IS NULL AND lower(trim(org_name))=lower($1) AND date BETWEEN $2 AND $3
           GROUP BY date ORDER BY date DESC`, [npName, from, to])
  ]);
  const rows = opps.map(o => o.upcoming
    ? { date: o.date, title: o.title, cra: o.cra, src: o.status === 'cancelled' ? 'Cancelled' : 'Upcoming', vols: o.signed_up, hours: null, opp_id: o.id }
    : { date: o.date, title: o.title, cra: o.cra, src: o.status === 'cancelled' ? 'Cancelled' : 'Tracked in app', vols: o.vols, hours: hrs(o.minutes), opp_id: o.id });
  self.forEach(s => rows.push({ date: s.date, title: 'Logged by employees on their own', cra: false, src: 'Self-logged, approved', vols: s.vols, hours: hrs(s.minutes) }));
  return rows.sort((a, b) => b.date.localeCompare(a.date));
}

r.get('/admin/nonprofits/:id', manage, async (req, res) => {
  const id = int(req.params.id, 'id', { min: 1 });
  const n = await loadOne(req.user, id);
  const [from, to, label] = window_(req.query.year);
  const imp = await one(IMPACT_SQL + ' WHERE n.id=$4', [from, to, today(), id]);
  const rate = Number(await setting('impact_rate', 34.99)) || 34.99;
  const h = hrs(imp.minutes);
  const years = (await many(`SELECT DISTINCT extract(year from s.date)::int AS y FROM shifts s JOIN opportunities o ON o.id=s.opp_id WHERE o.nonprofit_id=$1 ORDER BY 1 DESC`, [id])).map(x => x.y);
  res.json({
    nonprofit: n, causes: CAUSES, year: label, years,
    impact: { events: imp.events, hours: h, shifts: imp.shifts, guests: imp.guests, craHours: hrs(imp.cra_minutes), upcoming: imp.upcoming, value: Math.round(h * rate), rate },
    history: await history(id, from, to)
  });
});

r.get('/admin/nonprofits/:id/impact.csv', manage, async (req, res) => {
  const id = int(req.params.id, 'id', { min: 1 });
  const n = await loadOne(req.user, id);
  const [from, to, label] = window_(req.query.year);
  const rows = await history(id, from, to);
  res.type('text/csv').attachment(`${n.name.replace(/[^\w]+/g, '-').toLowerCase()}-impact-${label}.csv`);
  res.send(toCsv(['Date', 'Event', 'Source', 'CRA eligible', 'Volunteers', 'Hours'],
    rows.map(x => [x.date, x.title, x.src, x.cra ? 'Yes' : 'No', x.vols, x.hours == null ? '' : x.hours])));
});

function readBody(b, user, cur = {}) {
  const v = {};
  const t = (k, label, max) => { if (b[k] !== undefined) v[k] = str(b[k], label, { max, required: false }); };
  if (b.name !== undefined || !cur.id) v.name = str(b.name, 'Legal name', { max: 120 });
  t('ein', 'Tax ID (EIN)', 20); t('address', 'Mailing address', 200); t('website', 'Website', 200);
  t('contact_name', 'Main contact', 120); t('contact_phone', 'Contact phone', 30); t('contact_email', 'Contact email', 160); t('notes', 'Notes', 4000);
  if (v.ein && !/^\d{2}-?\d{7}$/.test(v.ein)) throw new Bad('Tax ID (EIN) should look like 12-3456789.');
  if (v.ein && !v.ein.includes('-')) v.ein = v.ein.slice(0, 2) + '-' + v.ein.slice(2);
  if (v.contact_email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(v.contact_email)) throw new Bad('Contact email is not valid.');
  if (v.website && !/^https?:\/\//i.test(v.website)) v.website = 'https://' + v.website;
  if (b.cause !== undefined) v.cause = b.cause ? oneOf(b.cause, 'Cause', CAUSES) : null;
  if (b.cra_default !== undefined) v.cra_default = bool(b.cra_default);
  if (b.market_id !== undefined) v.market_id = int(b.market_id, 'Market', { min: 1, required: false });
  const scope = A.marketScope(user);
  if (scope && (!cur.id || v.market_id !== undefined)) v.market_id = scope; // Market admins keep records in their own market
  return v;
}

r.post('/admin/nonprofits', manage, async (req, res) => {
  const v = readBody(req.body || {}, req.user);
  if (await one('SELECT 1 FROM nonprofits WHERE lower(name)=lower($1)', [v.name])) throw new Bad('A nonprofit with that name is already in the directory.', 409);
  const merged = await one('SELECT n.name FROM nonprofit_aliases a JOIN nonprofits n ON n.id=a.nonprofit_id WHERE a.alias_key=$1', [Names.nameKey(v.name)]);
  if (merged) throw new Bad(`That name was merged into "${merged.name}". Use that record, or undo the merge under Merge Duplicates.`, 409);
  const keys = Object.keys(v);
  const row = await one(`INSERT INTO nonprofits (${keys.join(',')}, updated_at, updated_by) VALUES (${keys.map((_, i) => '$' + (i + 1)).join(',')}, now(), $${keys.length + 1}) RETURNING id`,
    [...keys.map(k => v[k]), req.user.id]);
  await audit(req.user.id, 'nonprofit.create', `nonprofit:${row.id}`, { name: v.name });
  res.json({ ok: true, id: row.id });
});

r.put('/admin/nonprofits/:id', manage, async (req, res) => {
  const id = int(req.params.id, 'id', { min: 1 });
  const cur = await loadOne(req.user, id);
  const v = readBody(req.body || {}, req.user, cur);
  if (v.name && await one('SELECT 1 FROM nonprofits WHERE lower(name)=lower($1) AND id<>$2', [v.name, id])) throw new Bad('Another nonprofit already has that name.', 409);
  const merged = v.name && await one('SELECT n.name FROM nonprofit_aliases a JOIN nonprofits n ON n.id=a.nonprofit_id WHERE a.alias_key=$1 AND n.id<>$2', [Names.nameKey(v.name), id]);
  if (merged) throw new Bad(`That name was merged into "${merged.name}". Pick another name, or undo the merge under Merge Duplicates.`, 409);
  const keys = Object.keys(v);
  if (!keys.length) return res.json({ ok: true });
  await tx(async c => {
    await c.query(`UPDATE nonprofits SET ${keys.map((k, i) => `${k}=$${i + 2}`).join(', ')}, updated_at=now(), updated_by=$${keys.length + 2} WHERE id=$1`, [id, ...keys.map(k => v[k]), req.user.id]);
    // Renaming carries hours logged under the old name along, and keeps the old name pointing here.
    if (v.name && v.name !== cur.name) await Names.renameCascade(c, id, cur.name, v.name, req.user.id);
  });
  await audit(req.user.id, 'nonprofit.update', `nonprofit:${id}`, { fields: keys });
  res.json({ ok: true });
});

// Logo: PNG, JPG or WebP up to 1 MB, sent as a data URL.
r.put('/admin/nonprofits/:id/logo', manage, async (req, res) => {
  const id = int(req.params.id, 'id', { min: 1 });
  await loadOne(req.user, id);
  const m = /^data:([a-z/]+);base64,([A-Za-z0-9+/=]+)$/.exec(String(req.body?.image || ''));
  if (!m || !LOGO_TYPES[m[1]]) throw new Bad('Please choose a PNG, JPG or WebP image.');
  const buf = Buffer.from(m[2], 'base64');
  if (buf.length > LOGO_MAX) throw new Bad('That image is over 1 MB. Please use a smaller one.');
  await q('UPDATE nonprofits SET logo=$2, logo_type=$3, logo_at=now(), updated_at=now(), updated_by=$4 WHERE id=$1', [id, buf, m[1], req.user.id]);
  await audit(req.user.id, 'nonprofit.logo', `nonprofit:${id}`);
  res.json({ ok: true });
});
r.delete('/admin/nonprofits/:id/logo', manage, async (req, res) => {
  const id = int(req.params.id, 'id', { min: 1 });
  await loadOne(req.user, id);
  await q('UPDATE nonprofits SET logo=NULL, logo_type=NULL, logo_at=now(), updated_at=now(), updated_by=$2 WHERE id=$1', [id, req.user.id]);
  await audit(req.user.id, 'nonprofit.logo.remove', `nonprofit:${id}`);
  res.json({ ok: true });
});

// Any signed-in employee: logos show on opportunity cards and pages.
r.get('/nonprofits/logos', signedIn, async (req, res) => {
  res.json({ logos: await many(`SELECT id, name, extract(epoch from logo_at)::bigint AS v FROM nonprofits WHERE logo IS NOT NULL`) });
});
r.get('/nonprofits/:id/logo', signedIn, async (req, res) => {
  const id = int(req.params.id, 'id', { min: 1 });
  const n = await one('SELECT logo, logo_type FROM nonprofits WHERE id=$1 AND logo IS NOT NULL', [id]);
  if (!n) return res.status(404).json({ error: 'No logo.' });
  res.set('Cache-Control', 'private, max-age=86400');
  res.set('X-Content-Type-Options', 'nosniff');
  res.type(n.logo_type).send(n.logo);
});

// For the opportunity form: name, venue address and CRA default to pre-fill.
r.get('/nonprofits/pick', pickers, async (req, res) => {
  res.json({ nonprofits: await many(`SELECT id, name, market_id, address, cra_default, (logo IS NOT NULL) AS has_logo FROM nonprofits ORDER BY lower(name)`) });
});

module.exports = { name, migrate, router: r, perms, CAUSES };
