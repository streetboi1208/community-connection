'use strict';
// Ticketed events (tables and tickets the bank buys), live from the preview's Events and Tickets screens (mockup v89).
// Rules (Eddie, Nov 15 2026):
//   - Seats open in tiers: Executive officers > SVPs > Banking officers > Culture Committee > All employees.
//     Each event builds its own release schedule: the offer start date plus N days per group (default 3), and an
//     optional "open to everyone by" deadline (default 7 days before the event). Admins can release early anytime.
//   - Employees never see tiers. An event stays hidden until it opens to their group, then stays visible.
//     Past events are hidden from employees.
//   - Admin sets max guests per employee; every guest is named and takes a seat. Seats can be given back one at a time.
//   - Event-day check-in: a 4-digit code posted at the CNB table, typed in the app; the employee confirms which guests came.
//     Reminder before the event, "Did you make it?" the morning after; admins mark attended / no-show / excused.
//   - Points: checking in (or being marked attended) records event attendance, which earns the event rate
//     (dinner or evening 0.5/hr, luncheon 0.25/hr, up to 2 hours; src/points.js). Guests earn nothing.
const express = require('express');
const crypto = require('crypto');
const { q, one, many, tx, audit } = require('../db');
const A = require('../auth');
const { Bad, str, int, isoDate, hhmm, oneOf, today } = require('../util');
const SW = require('../sendwindow');

const name = 'tickets';
const TIERS = ['Executive officers', 'SVPs', 'Banking officers', 'Culture Committee', 'All employees'];
const KINDS = { evening: 'Evening event · 0.5 pt/hr, max 2 hrs', luncheon: 'Luncheon · 0.25 pt/hr, max 2 hrs', none: 'No points' };
const DRESS = ['Casual', 'Business casual', 'Business professional', 'Cocktail attire', 'Black tie', 'Western or ranch wear', 'Bank shirt or CNB gear', 'See notes'];

async function migrate(pool) {
  await pool.query(`CREATE TABLE IF NOT EXISTS ticket_events (
    id serial PRIMARY KEY,
    title text NOT NULL,
    host text,
    market_id int NOT NULL REFERENCES markets(id),
    venue text NOT NULL,
    address text NOT NULL,
    date date NOT NULL,
    start_time time NOT NULL,
    end_time time,
    kind text NOT NULL DEFAULT 'evening' CHECK (kind IN ('evening','luncheon','none')),
    dress text NOT NULL DEFAULT 'Business casual',
    dress_note text NOT NULL DEFAULT '',
    details text NOT NULL DEFAULT '',
    seats int NOT NULL CHECK (seats > 0 AND seats <= 500),
    max_guests int NOT NULL DEFAULT 1 CHECK (max_guests BETWEEN 0 AND 6),
    poc_id int REFERENCES employees(id) ON DELETE SET NULL,
    poc_mode text NOT NULL DEFAULT 'each' CHECK (poc_mode IN ('each','daily','off')),
    offer_start date NOT NULL,
    days_per_tier int NOT NULL DEFAULT 3 CHECK (days_per_tier BETWEEN 1 AND 14),
    all_by int NOT NULL DEFAULT 7 CHECK (all_by BETWEEN 0 AND 60),
    manual_stage int NOT NULL DEFAULT -1 CHECK (manual_stage BETWEEN -1 AND 4),
    reached_stage int NOT NULL DEFAULT -1,
    notified_stage int NOT NULL DEFAULT -1,
    code text NOT NULL,
    status text NOT NULL DEFAULT 'open' CHECK (status IN ('open','cancelled')),
    cancel_note text,
    created_by int REFERENCES employees(id),
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_by int REFERENCES employees(id),
    updated_at timestamptz NOT NULL DEFAULT now())`);
  await pool.query(`CREATE INDEX IF NOT EXISTS ticket_events_date_idx ON ticket_events(date)`);
  await pool.query(`CREATE TABLE IF NOT EXISTS ticket_claims (
    id serial PRIMARY KEY,
    event_id int NOT NULL REFERENCES ticket_events(id) ON DELETE CASCADE,
    employee_id int NOT NULL REFERENCES employees(id),
    guests jsonb NOT NULL DEFAULT '[]',
    checked_in_at timestamptz,
    checked_guests jsonb NOT NULL DEFAULT '[]',
    attendance text CHECK (attendance IN ('attended','noshow','excused')),
    marked_by int REFERENCES employees(id),
    created_at timestamptz NOT NULL DEFAULT now(),
    UNIQUE (event_id, employee_id))`);
  // Claims and give-backs, for the contact's daily summary and the audit trail.
  await pool.query(`CREATE TABLE IF NOT EXISTS ticket_log (
    id serial PRIMARY KEY,
    event_id int NOT NULL REFERENCES ticket_events(id) ON DELETE CASCADE,
    employee_id int REFERENCES employees(id),
    action text NOT NULL,
    seats int NOT NULL DEFAULT 0,
    at timestamptz NOT NULL DEFAULT now())`);
}

// ---------- tiers and the release schedule ----------
const EXEC = /\b(EVP|CEO|COO|CFO|CIO|CCO|CLO|President|Chief|Executive Vice)\b/i;
const SVP = /\b(SVP|Senior Vice)\b/i;
function tierOf(e) {
  const t = e.officer_title || e.title || '';
  if (e.executive || EXEC.test(t)) return 0;
  if (SVP.test(t)) return 1;
  if (e.officer) return 2;
  if (e.culture_committee) return 3;
  return 4;
}
const addDays = (iso, n) => { const d = new Date(String(iso).slice(0, 10) + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const ymd = d => (typeof d === 'string' ? d.slice(0, 10) : d);
// Opening date for each of the five groups, and the "open to everyone by" date.
function schedule(t) {
  const start = ymd(t.offer_start), days = t.days_per_tier;
  const opens = [0, 1, 2, 3, 4].map(i => addDays(start, i * days));
  const cap = t.all_by ? addDays(ymd(t.date), -t.all_by) : null;
  return { opens, cap, late: !!(cap && opens[4] > cap) };
}
// Which group it's open to now: -1 (nobody yet) to 4 (all employees). Never goes back once reached.
function stageOf(t, on = today()) {
  const { opens, cap } = schedule(t);
  let s = -1;
  opens.forEach((d, i) => { if (on >= d) s = i; });
  if (cap && on >= cap && on >= opens[0]) s = 4;
  return Math.max(s, t.manual_stage, t.reached_stage == null ? -1 : t.reached_stage);
}

// ---------- shaping ----------
const hm = t => (t ? String(t).slice(0, 5) : null);
const toMin = t => { const [h, m] = String(t).split(':').map(Number); return h * 60 + m; };
const minutesOf = t => (t.end_time && toMin(t.end_time) > toMin(t.start_time) ? toMin(t.end_time) - toMin(t.start_time) : 120);
const seatsOf = c => 1 + (c.guests || []).length;
const fullName = r => `${r.first_name} ${r.last_name}`;
function shapeEvent(t) {
  return { id: t.id, title: t.title, host: t.host, market_id: t.market_id, market: t.market, venue: t.venue, address: t.address,
    date: ymd(t.date), start: hm(t.start_time), end: hm(t.end_time), kind: t.kind, kindLabel: KINDS[t.kind], dress: t.dress, dress_note: t.dress_note,
    details: t.details, seats: t.seats, max_guests: t.max_guests, status: t.status, cancel_note: t.cancel_note };
}
const EVENT_SQL = `SELECT t.*, m.name AS market, p.first_name AS poc_first, p.last_name AS poc_last
  FROM ticket_events t JOIN markets m ON m.id=t.market_id LEFT JOIN employees p ON p.id=t.poc_id`;
const claimsFor = ids => (ids.length ? many(`SELECT c.*, e.first_name, e.last_name, e.active FROM ticket_claims c JOIN employees e ON e.id=c.employee_id
  WHERE c.event_id = ANY($1::int[]) ORDER BY c.created_at, c.id`, [ids]) : []);
// Keep the "reached" stage current so an event never hides again after someone could see it.
async function syncStage(t, on = today()) {
  const s = stageOf(t, on);
  if (s > (t.reached_stage ?? -1)) { await q('UPDATE ticket_events SET reached_stage=$2 WHERE id=$1 AND reached_stage < $2', [t.id, s]); t.reached_stage = s; }
  return s;
}
const meRow = id => one('SELECT id, market_id, officer, officer_title, title, executive, culture_committee FROM employees WHERE id=$1', [id]);

// ---------- points: event attendance rows ----------
async function recordAttendance(c, t, actor, client) {
  const db = client || { query: q };
  if (t.kind === 'none') return;
  await db.query(`INSERT INTO event_hours (employee_id, date, minutes, kind, event_name, org_name, start_time, end_time, import_key, created_by)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) ON CONFLICT (import_key) DO NOTHING`,
  [c.employee_id, ymd(t.date), minutesOf(t), t.kind, t.title, t.host || null, hm(t.start_time), hm(t.end_time), 'ticket:' + c.id, actor || null]);
}
const clearAttendance = (claimId, client) => (client || { query: q }).query(`DELETE FROM event_hours WHERE import_key=$1`, ['ticket:' + claimId]);

// ---------- notices ----------
// App notification now (it only goes to phones that turned them on) and a text (held for business hours unless urgent).
async function notify(ids, { title, body, url = '/#/events', key, urgent = false, text = true }) {
  if (!ids.length) return;
  try { await require('../push').sendTo(ids, { title, body, url, tag: key }); } catch (e) { console.error('tickets push:', e.message); }
  if (!text) return;
  const sms = require('../sms');
  for (const id of ids) {
    try { await sms.sendToEmployee(id, `${title}: ${body}`, { kind: 'tickets', dedupeKey: key ? `${key}:${id}` : null, urgent }); } catch (e) { console.error('tickets sms:', e.message); }
  }
}
async function logChange(eventId, employeeId, action, seats) {
  await q('INSERT INTO ticket_log (event_id, employee_id, action, seats) VALUES ($1,$2,$3,$4)', [eventId, employeeId, action, seats]);
}
async function tellContact(t, who, what) {
  if (!t.poc_id || t.poc_mode !== 'each' || t.poc_id === who.id) return;
  await notify([t.poc_id], { title: t.title, body: `${who.first_name} ${who.last_name} ${what}.`, url: '/#/admin/tickets', key: null, text: false });
}

const r = express.Router();
const signedIn = (req, res, next) => {
  if (!req.user) return res.status(401).json({ error: 'Please sign in.' });
  if (req.user.must_change) return res.status(403).json({ error: 'Please set a new password first.', mustChange: true });
  next();
};
// Marketing, Market admins (their own market) and Administrators manage ticketed events.
const canManage = user => A.can(user, 'opps.create');
const manage = (req, res, next) => signedIn(req, res, () => (canManage(req.user) ? next() : res.status(403).json({ error: "You don't have access to that." })));
function inScope(user, marketId) {
  const m = A.marketScope(user);
  if (m && Number(marketId) !== Number(m)) throw new Bad('That event belongs to another market.', 403);
}
async function perms(user) { return canManage(user) ? ['tickets.manage'] : []; }

// ================= employees =================
r.get('/tickets', signedIn, async (req, res) => {
  const me = await meRow(req.user.id);
  const myTier = tierOf(me);
  const on = today();
  const rows = await many(EVENT_SQL + ` WHERE t.status='open' AND t.date >= $1 ORDER BY t.date, t.start_time`, [on]);
  const open = [];
  for (const t of rows) if (myTier <= await syncStage(t, on)) open.push(t);
  const claims = await claimsFor(open.map(t => t.id));
  const events = open.map(t => {
    const cs = claims.filter(c => c.event_id === t.id);
    const used = cs.reduce((a, c) => a + seatsOf(c), 0);
    const mine = cs.find(c => c.employee_id === req.user.id);
    return { ...shapeEvent(t), left: Math.max(0, t.seats - used), isToday: ymd(t.date) === on,
      contact: t.poc_id ? `${t.poc_first} ${t.poc_last}` : null,
      going: cs.map(c => ({ name: fullName(c), guests: c.guests.length, me: c.employee_id === req.user.id })),
      mine: mine ? { guests: mine.guests, checked_in_at: mine.checked_in_at, checked_guests: mine.checked_guests } : null };
  });
  res.json({ events, myMarketId: me.market_id });
});

function cleanGuests(list, max) {
  const g = (Array.isArray(list) ? list : []).map(x => String(x || '').trim().replace(/\s+/g, ' '));
  if (g.length > max) throw new Bad(max ? `Up to ${max} guest${max > 1 ? 's' : ''} for this event.` : 'This event is employees only.');
  g.forEach((x, i) => { if (!x) throw new Bad(`Add guest ${i + 1}'s full name.`); if (x.length > 80) throw new Bad('Guest name is too long.'); });
  return g;
}

r.post('/tickets/:id/claim', signedIn, async (req, res) => {
  const id = int(req.params.id, 'id', { min: 1 });
  const me = await meRow(req.user.id);
  const out = await tx(async c => {
    const t = (await c.query(EVENT_SQL + ' WHERE t.id=$1 FOR UPDATE OF t', [id])).rows[0];
    if (!t || t.status !== 'open' || ymd(t.date) < today() || tierOf(me) > stageOf(t)) throw new Bad('That event is not open to you.', 404);
    const guests = cleanGuests(req.body && req.body.guests, t.max_guests);
    const used = (await c.query(`SELECT COALESCE(sum(1 + jsonb_array_length(guests)),0)::int AS n FROM ticket_claims WHERE event_id=$1`, [id])).rows[0].n;
    if (await (await c.query('SELECT 1 FROM ticket_claims WHERE event_id=$1 AND employee_id=$2', [id, req.user.id])).rows[0]) throw new Bad('You already have a seat. Give seats back first to change your guests.');
    const left = t.seats - used;
    if (left < 1 + guests.length) throw new Bad(left > 0 ? `Only ${left} seat${left === 1 ? '' : 's'} left.` : 'All seats are claimed.', 409);
    await c.query('INSERT INTO ticket_claims (event_id, employee_id, guests) VALUES ($1,$2,$3)', [id, req.user.id, JSON.stringify(guests)]);
    return { t, seats: 1 + guests.length };
  });
  await logChange(id, req.user.id, 'claim', out.seats);
  await audit(req.user.id, 'ticket.claim', `ticket_event:${id}`, { seats: out.seats });
  await tellContact(out.t, req.user, `claimed ${out.seats} seat${out.seats > 1 ? 's' : ''}`);
  res.json({ ok: true, seats: out.seats });
});

// Give back my seat (and my guests'), or just some guests' seats.
r.post('/tickets/:id/release', signedIn, async (req, res) => {
  const id = int(req.params.id, 'id', { min: 1 });
  const b = req.body || {};
  const out = await tx(async c => {
    const t = (await c.query(EVENT_SQL + ' WHERE t.id=$1 FOR UPDATE OF t', [id])).rows[0];
    if (!t) throw new Bad('Not found.', 404);
    if (ymd(t.date) < today()) throw new Bad('That event is over.');
    const cl = (await c.query('SELECT * FROM ticket_claims WHERE event_id=$1 AND employee_id=$2', [id, req.user.id])).rows[0];
    if (!cl) throw new Bad("You don't have a seat for this event.");
    if (cl.checked_in_at) throw new Bad("You've already checked in.");
    if (b.me) { await c.query('DELETE FROM ticket_claims WHERE id=$1', [cl.id]); return { t, seats: seatsOf(cl) }; }
    const drop = new Set((Array.isArray(b.guests) ? b.guests : []).map(Number).filter(i => Number.isInteger(i) && i >= 0 && i < cl.guests.length));
    if (!drop.size) throw new Bad('Pick the seats to give back.');
    await c.query('UPDATE ticket_claims SET guests=$2 WHERE id=$1', [cl.id, JSON.stringify(cl.guests.filter((x, i) => !drop.has(i)))]);
    return { t, seats: drop.size };
  });
  await logChange(id, req.user.id, 'release', out.seats);
  await audit(req.user.id, 'ticket.release', `ticket_event:${id}`, { seats: out.seats });
  await tellContact(out.t, req.user, `gave back ${out.seats} seat${out.seats > 1 ? 's' : ''}`);
  res.json({ ok: true, seats: out.seats });
});

// Event-day check-in with the code posted at the CNB table.
r.post('/tickets/:id/checkin', signedIn, async (req, res) => {
  const id = int(req.params.id, 'id', { min: 1 });
  const t = await one(EVENT_SQL + ' WHERE t.id=$1', [id]);
  if (!t || t.status !== 'open') throw new Bad('Not found.', 404);
  if (ymd(t.date) !== today()) throw new Bad('Check-in opens on the day of the event.');
  const cl = await one('SELECT * FROM ticket_claims WHERE event_id=$1 AND employee_id=$2', [id, req.user.id]);
  if (!cl) throw new Bad("You don't have a seat for this event.");
  if (cl.checked_in_at) return res.json({ ok: true, already: true });
  const code = String((req.body && req.body.code) || '').replace(/\D/g, '');
  if (code !== t.code) {
    await audit(req.user.id, 'ticket.checkin_wrong_code', `ticket_event:${id}`);
    throw new Bad("That code doesn't match. Check the sign at the CNB table.");
  }
  const want = new Set((Array.isArray((req.body || {}).guests) ? req.body.guests : []).map(String));
  const came = cl.guests.filter(g => want.has(g));
  await tx(async c => {
    await c.query(`UPDATE ticket_claims SET checked_in_at=now(), checked_guests=$2, attendance='attended', marked_by=NULL WHERE id=$1`, [cl.id, JSON.stringify(came)]);
    await recordAttendance(cl, t, req.user.id, c);
  });
  await audit(req.user.id, 'ticket.checkin', `ticket_event:${id}`, { guests: came.length });
  res.json({ ok: true });
});

// ================= admin =================
r.get('/admin/tickets', manage, async (req, res) => {
  const on = today();
  const past = req.query.past === '1';
  const m = A.marketScope(req.user);
  const rows = await many(EVENT_SQL + ` WHERE ($1::int IS NULL OR t.market_id=$1) AND (CASE WHEN $2 THEN t.date < $3 ELSE t.date >= $3 END)
    ORDER BY t.date ${past ? 'DESC' : 'ASC'}, t.start_time LIMIT 200`, [m, past, on]);
  const claims = await claimsFor(rows.map(t => t.id));
  const events = [];
  for (const t of rows) {
    const stage = await syncStage(t, on);
    const sc = schedule(t);
    const cs = claims.filter(c => c.event_id === t.id);
    events.push({ ...shapeEvent(t), stage, opens: sc.opens, cap: sc.cap, late: sc.late, offer_start: ymd(t.offer_start), days_per_tier: t.days_per_tier, all_by: t.all_by,
      code: t.code, poc_id: t.poc_id, poc_mode: t.poc_mode, contact: t.poc_id ? `${t.poc_first} ${t.poc_last}` : null,
      used: cs.reduce((a, c) => a + seatsOf(c), 0), seatsIn: cs.filter(c => c.checked_in_at || c.attendance === 'attended').reduce((a, c) => a + 1 + (c.checked_in_at ? c.checked_guests.length : c.guests.length), 0),
      claims: cs.map(c => ({ id: c.id, name: fullName(c), active: c.active, guests: c.guests, checked_in_at: c.checked_in_at, checked_guests: c.checked_guests, attendance: c.attendance })) });
  }
  res.json({ events, tiers: TIERS, today: on, dress: DRESS, kinds: KINDS });
});

// People who can be the CNB contact: anyone with an admin role, the Culture Committee and officers.
r.get('/admin/tickets/contacts', manage, async (req, res) => {
  const rows = await many(`SELECT id, first_name, last_name FROM employees WHERE active AND (cardinality(roles) > 0 OR culture_committee OR officer) ORDER BY last_name, first_name LIMIT 1000`);
  res.json({ contacts: rows.map(x => ({ id: x.id, name: fullName(x) })) });
});
// Saved venues: every venue already used on a ticketed event, so the address fills in next time.
r.get('/admin/tickets/venues', manage, async (req, res) => {
  const rows = await many(`SELECT DISTINCT ON (lower(t.venue), lower(t.address)) t.venue, t.address, t.market_id, m.name AS market
    FROM ticket_events t JOIN markets m ON m.id=t.market_id ORDER BY lower(t.venue), lower(t.address), t.id DESC`);
  res.json({ venues: rows });
});

function readEvent(b, { partial = false, cur = {} } = {}) {
  const v = (k, f) => (partial && b[k] === undefined ? cur[k] : f(b[k]));
  const out = {
    title: v('title', x => str(x, 'Event name', { max: 160 })),
    host: v('host', x => str(x, 'Hosted by', { max: 160, required: false })),
    market_id: v('market_id', x => int(x, 'Market', { min: 1 })),
    venue: v('venue', x => str(x, 'Venue name', { max: 160 })),
    address: v('address', x => str(x, 'Street address', { max: 240 })),
    date: v('date', x => isoDate(x, 'Event date')),
    start_time: v('start_time', x => hhmm(x, 'Start time')),
    end_time: v('end_time', x => (x ? hhmm(x, 'End time') : null)),
    kind: v('kind', x => oneOf(x || 'evening', 'Event type', Object.keys(KINDS))),
    dress: v('dress', x => oneOf(x || 'Business casual', 'Dress code', DRESS)),
    dress_note: v('dress_note', x => str(x, 'Dress code notes', { max: 200, required: false }) || ''),
    details: v('details', x => str(x, 'Details', { max: 2000, required: false }) || ''),
    seats: v('seats', x => int(x, 'Seats', { min: 1, max: 500 })),
    max_guests: v('max_guests', x => int(x == null ? 1 : x, 'Guests per employee', { min: 0, max: 6 })),
    poc_id: v('poc_id', x => int(x, 'CNB contact', { min: 1, required: false })),
    poc_mode: v('poc_mode', x => oneOf(x || 'each', 'Notify them', ['each', 'daily', 'off'])),
    offer_start: v('offer_start', x => isoDate(x, 'Offer starts')),
    days_per_tier: v('days_per_tier', x => int(x == null ? 3 : x, 'Days for each group', { min: 1, max: 14 })),
    all_by: v('all_by', x => int(x == null ? 7 : x, 'Open to everyone by', { min: 0, max: 60 }))
  };
  if (out.end_time && toMin(out.end_time) <= toMin(hm(out.start_time))) throw new Bad('End time must be after the start time.');
  if (ymd(out.offer_start) > ymd(out.date)) throw new Bad('The offer has to start before the event.');
  return out;
}
const COLS = ['title', 'host', 'market_id', 'venue', 'address', 'date', 'start_time', 'end_time', 'kind', 'dress', 'dress_note', 'details', 'seats', 'max_guests', 'poc_id', 'poc_mode', 'offer_start', 'days_per_tier', 'all_by'];
const newCode = () => String(crypto.randomInt(0, 10000)).padStart(4, '0');

r.post('/admin/tickets', manage, async (req, res) => {
  const d = readEvent(req.body || {});
  if (d.date < today()) throw new Bad('The event date has passed.');
  inScope(req.user, d.market_id);
  if (!d.poc_id) d.poc_id = req.user.id;
  const row = await one(`INSERT INTO ticket_events (${COLS.join(',')}, code, created_by, updated_by) VALUES (${COLS.map((c, i) => '$' + (i + 1)).join(',')}, $${COLS.length + 1}, $${COLS.length + 2}, $${COLS.length + 2}) RETURNING id`,
    [...COLS.map(c => d[c]), newCode(), req.user.id]);
  await audit(req.user.id, 'ticket.create', `ticket_event:${row.id}`, { title: d.title, seats: d.seats });
  res.json({ id: row.id });
});

async function loadForAdmin(req) {
  const id = int(req.params.id, 'id', { min: 1 });
  const t = await one(EVENT_SQL + ' WHERE t.id=$1', [id]);
  if (!t) throw new Bad('Not found.', 404);
  inScope(req.user, t.market_id);
  return t;
}

r.put('/admin/tickets/:id', manage, async (req, res) => {
  const t = await loadForAdmin(req);
  const cur = { ...t, date: ymd(t.date), offer_start: ymd(t.offer_start), start_time: hm(t.start_time), end_time: hm(t.end_time) };
  const d = readEvent(req.body || {}, { partial: true, cur });
  inScope(req.user, d.market_id);
  const used = (await one(`SELECT COALESCE(sum(1 + jsonb_array_length(guests)),0)::int AS n FROM ticket_claims WHERE event_id=$1`, [t.id])).n;
  if (d.seats < used) throw new Bad(`${used} seats are already claimed. Seats can't go below that.`);
  await q(`UPDATE ticket_events SET ${COLS.map((c, i) => `${c}=$${i + 2}`).join(', ')}, updated_by=$${COLS.length + 2}, updated_at=now() WHERE id=$1`,
    [t.id, ...COLS.map(c => d[c]), req.user.id]);
  await audit(req.user.id, 'ticket.edit', `ticket_event:${t.id}`, Object.fromEntries(COLS.filter(c => String(d[c] ?? '') !== String(cur[c] ?? '')).map(c => [c, d[c]])));
  res.json({ ok: true });
});

// Release to the next group now.
r.post('/admin/tickets/:id/release-next', manage, async (req, res) => {
  const t = await loadForAdmin(req);
  const s = stageOf(t);
  if (s >= 4) throw new Bad('It is already open to all employees.');
  await q('UPDATE ticket_events SET manual_stage=$2, reached_stage=GREATEST(reached_stage,$2), updated_at=now() WHERE id=$1', [t.id, s + 1]);
  await audit(req.user.id, 'ticket.release_tier', `ticket_event:${t.id}`, { to: TIERS[s + 1] });
  await sendReleaseNotices();
  res.json({ ok: true, stage: s + 1 });
});

// Remind people who haven't checked in yet (event day only; goes out right away).
r.post('/admin/tickets/:id/remind', manage, async (req, res) => {
  const t = await loadForAdmin(req);
  if (ymd(t.date) !== today()) throw new Bad('Check-in reminders are for the day of the event.');
  const ids = (await many(`SELECT employee_id FROM ticket_claims WHERE event_id=$1 AND checked_in_at IS NULL AND attendance IS NULL`, [t.id])).map(x => x.employee_id);
  await notify(ids, { title: t.title, body: 'Check in when you get there: type the code posted at the CNB table in the app.', url: '/#/events', key: `tkremind:${t.id}:${Date.now()}`, urgent: true });
  await audit(req.user.id, 'ticket.remind', `ticket_event:${t.id}`, { people: ids.length });
  res.json({ ok: true, people: ids.length });
});

// Attendance: attended, no-show, excused, or undo.
r.post('/admin/tickets/:id/claims/:cid', manage, async (req, res) => {
  const t = await loadForAdmin(req);
  const cid = int(req.params.cid, 'claim', { min: 1 });
  const st = oneOf((req.body || {}).status, 'Status', ['attended', 'noshow', 'excused', 'clear']);
  const cl = await one('SELECT * FROM ticket_claims WHERE id=$1 AND event_id=$2', [cid, t.id]);
  if (!cl) throw new Bad('Not found.', 404);
  if (ymd(t.date) > today()) throw new Bad('Attendance can be marked on or after the event day.');
  if (st !== 'attended' && ymd(t.date) === today() && st !== 'clear') throw new Bad('No-show and excused can be marked after the event.');
  await tx(async c => {
    if (st === 'attended') {
      await c.query(`UPDATE ticket_claims SET attendance='attended', marked_by=$2 WHERE id=$1`, [cid, req.user.id]);
      await recordAttendance(cl, t, req.user.id, c);
    } else {
      await c.query(`UPDATE ticket_claims SET attendance=$2, marked_by=$3, checked_in_at=NULL, checked_guests='[]' WHERE id=$1`, [cid, st === 'clear' ? null : st, req.user.id]);
      await clearAttendance(cid, c);
    }
  });
  await audit(req.user.id, 'ticket.attendance', `ticket_event:${t.id}`, { claim: cid, status: st });
  res.json({ ok: true });
});

// Cancel an event (claimers are told), or delete one nobody has claimed yet.
r.post('/admin/tickets/:id/cancel', manage, async (req, res) => {
  const t = await loadForAdmin(req);
  const note = str((req.body || {}).note, 'Reason', { max: 300, required: false });
  await q(`UPDATE ticket_events SET status='cancelled', cancel_note=$2, updated_by=$3, updated_at=now() WHERE id=$1`, [t.id, note, req.user.id]);
  const ids = (await many('SELECT employee_id FROM ticket_claims WHERE event_id=$1', [t.id])).map(x => x.employee_id);
  if (ymd(t.date) >= today()) await notify(ids, { title: 'Cancelled: ' + t.title, body: note || 'This event was cancelled. Your seats are released.', key: `tkcancel:${t.id}` });
  await audit(req.user.id, 'ticket.cancel', `ticket_event:${t.id}`, { people: ids.length });
  res.json({ ok: true, people: ids.length });
});
r.delete('/admin/tickets/:id', manage, async (req, res) => {
  const t = await loadForAdmin(req);
  if (await one('SELECT 1 FROM ticket_claims WHERE event_id=$1 LIMIT 1', [t.id])) throw new Bad('People have claimed seats. Cancel the event instead, so they get a notice.');
  await q('DELETE FROM ticket_events WHERE id=$1', [t.id]);
  await audit(req.user.id, 'ticket.delete', `ticket_event:${t.id}`, { title: t.title });
  res.json({ ok: true });
});

// ================= background notices =================
// Each group gets a notice when an event opens to them (business hours only; texts wait for the window anyway).
async function sendReleaseNotices(on = today()) {
  await SW.loadExtra();
  if (!SW.isOpen()) return 0;
  const rows = await many(EVENT_SQL + ` WHERE t.status='open' AND t.date >= $1`, [on]);
  let n = 0;
  for (const t of rows) {
    const s = await syncStage(t, on);
    if (s <= t.notified_stage) continue;
    const claimed = await one(`UPDATE ticket_events SET notified_stage=$2 WHERE id=$1 AND notified_stage=$3 RETURNING id`, [t.id, s, t.notified_stage]);
    if (!claimed) continue;
    const people = await many(`SELECT id, officer, officer_title, title, executive, culture_committee FROM employees WHERE active AND username IS NOT NULL`);
    const ids = people.filter(p => { const k = tierOf(p); return k <= s && k > t.notified_stage; }).map(p => p.id);
    const day = new Date(ymd(t.date) + 'T12:00:00Z').toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' });
    await notify(ids, { title: 'Tickets open: ' + t.title, body: `${day} at ${t.venue}. Claim a seat in the app while they last.`, key: `tkopen:${t.id}:${s}` });
    n += ids.length;
  }
  return n;
}
// Before the event: a reminder to check in with the code. Morning after: "Did you make it?" to anyone not checked in.
async function sendEventReminders(now = new Date()) {
  await SW.loadExtra();
  if (!SW.isOpen(now)) return 0;
  const on = today();
  const rows = await many(EVENT_SQL + ` WHERE t.status='open' AND t.date BETWEEN $1::date - 3 AND $1::date + 4`, [on]);
  let n = 0;
  for (const t of rows) {
    const date = ymd(t.date);
    const key = date >= on ? `tkday:${t.id}` : `tkafter:${t.id}`;
    if (date >= on && now < SW.reminderAt(SW.at(date, hm(t.start_time)), 4)) continue;
    const ins = await one(`INSERT INTO push_log (dedupe_key, kind, title) VALUES ($1,'tickets',$2) ON CONFLICT (dedupe_key) DO NOTHING RETURNING id`, [key, t.title]);
    if (!ins) continue;
    if (date >= on) {
      const ids = (await many('SELECT employee_id FROM ticket_claims WHERE event_id=$1', [t.id])).map(x => x.employee_id);
      const when = new Date(`2000-01-01T${hm(t.start_time)}`).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
      await notify(ids, { title: 'Coming up: ' + t.title, body: `${date === on ? 'Today' : new Date(date + 'T12:00:00Z').toLocaleDateString('en-US', { weekday: 'long', timeZone: 'UTC' })} at ${when}, ${t.venue}. When you get there, check in in the app with the code at the CNB table. Can't go? Give your seat back.`, key });
      n += ids.length;
    } else {
      const ids = (await many(`SELECT employee_id FROM ticket_claims WHERE event_id=$1 AND checked_in_at IS NULL AND attendance IS NULL`, [t.id])).map(x => x.employee_id);
      await notify(ids, { title: 'Did you make it to ' + t.title + '?', body: "You didn't check in. If you went, let the CNB contact know so you get your points.", key, text: false });
      n += ids.length;
    }
  }
  return n;
}
// Contacts who asked for a once-a-day summary.
async function sendContactSummaries() {
  await SW.loadExtra();
  if (!SW.isOpen()) return 0;
  const rows = await many(`SELECT t.id, t.title, t.poc_id, count(l.id)::int AS changes, COALESCE(sum(l.seats) FILTER (WHERE l.action='claim'),0)::int AS claimed,
      COALESCE(sum(l.seats) FILTER (WHERE l.action='release'),0)::int AS released
    FROM ticket_events t JOIN ticket_log l ON l.event_id=t.id AND l.at > now() - interval '1 day'
    WHERE t.poc_mode='daily' AND t.poc_id IS NOT NULL AND t.status='open' GROUP BY t.id`);
  for (const t of rows) {
    const ins = await one(`INSERT INTO push_log (dedupe_key, kind, title) VALUES ($1,'tickets',$2) ON CONFLICT (dedupe_key) DO NOTHING RETURNING id`, [`tkpoc:${t.id}:${today()}`, t.title]);
    if (ins) await notify([t.poc_id], { title: t.title, body: `Last 24 hours: ${t.claimed} seat${t.claimed === 1 ? '' : 's'} claimed, ${t.released} given back.`, url: '/#/admin/tickets', text: false });
  }
  return rows.length;
}
async function tick() {
  await sendReleaseNotices();
  await sendEventReminders();
  await sendContactSummaries();
}

module.exports = { name, migrate, router: r, perms, tick, tierOf, schedule, stageOf, TIERS, sendReleaseNotices, sendEventReminders };
