'use strict';
// Phone self check-in, sign-up confirmations with "Add to calendar", and missed check-in time (Eddie, Dec 15 2026).
//
// Self check-in: when no Culture Committee member is there to open the iPad kiosk, employees check themselves in and
// out on their own phone. Check-in only works on event day, around the shift times, and within 0.25 miles of the
// spot pinned on the opportunity (geofence). The phone shares its location once, when the button is tapped; we keep
// only how far away they were and how precise the reading was, never the coordinates themselves.
// Phone check-ins use the same "Here now" list as the kiosk (checkins table, via='phone'), so if a kiosk opens later
// the coordinator sees them and can check them out there.
//
// Forgot to check out: from 15 minutes after their shift ends, the app asks "Are you still at ...?" (push + bell),
// then once an hour, up to 3 times. Four hours after the shift ends it checks them out at the scheduled end time
// and sends that time to Approvals, since nobody confirmed when they left.
//
// Approvals (Eddie): time from a kiosk or a geofenced phone check-in is approved right away. Time an employee types
// in for an event they signed up for but never checked into ("Add my time") needs an admin's approval.
//
// Calendar: after signing up (or claiming a ticket) the app shows a confirmation with "Add to calendar". The .ics
// link is signed, so it opens on a phone or computer without signing in; it holds only the event's name, time and place.
const crypto = require('crypto');
const express = require('express');
const { q, one, many, tx, audit, setting } = require('../db');
const A = require('../auth');
const { Bad, str, int, today, TZ } = require('../util');

const name = 'selfcheck';
const FENCE_MILES = 0.25;
const FENCE_M = FENCE_MILES * 1609.344; // 402 m
const MAX_ACCURACY_M = 400;             // a fuzzier reading than this can't tell whether they're inside the fence
const EARLY_MIN = 60;                   // check-in opens an hour before the first shift starts
const PROMPT_AFTER_MIN = 15, PROMPT_EVERY_MIN = 60, PROMPTS = 3, AUTO_CLOSE_MIN = 240;
const ROUND = 15;
const roundMinutes = ms => Math.min(24 * 60, Math.max(ROUND, Math.round(ms / 60000 / ROUND) * ROUND));

async function migrate(pool) {
  // The pin for the geofence. Filled from the address when an admin saves (best effort), or set by hand / "use my location".
  await pool.query(`ALTER TABLE opportunities ADD COLUMN IF NOT EXISTS geo_lat double precision`);
  await pool.query(`ALTER TABLE opportunities ADD COLUMN IF NOT EXISTS geo_lng double precision`);
  await pool.query(`ALTER TABLE opportunities ADD COLUMN IF NOT EXISTS geo_source text`);
  await pool.query(`ALTER TABLE opportunities ADD COLUMN IF NOT EXISTS geo_addr text`); // the address the automatic pin came from
  await pool.query(`ALTER TABLE opportunities ADD COLUMN IF NOT EXISTS self_checkin boolean NOT NULL DEFAULT true`);
  await pool.query(`ALTER TABLE checkins ADD COLUMN IF NOT EXISTS via text NOT NULL DEFAULT 'kiosk'`);
  await pool.query(`ALTER TABLE checkins ADD COLUMN IF NOT EXISTS shift_id int REFERENCES shifts(id) ON DELETE SET NULL`);
  await pool.query(`ALTER TABLE checkins ADD COLUMN IF NOT EXISTS distance_m int`);
  await pool.query(`ALTER TABLE checkins ADD COLUMN IF NOT EXISTS accuracy_m int`);
  await pool.query(`ALTER TABLE checkins ADD COLUMN IF NOT EXISTS prompts int NOT NULL DEFAULT 0`);
  await pool.query(`ALTER TABLE checkins ADD COLUMN IF NOT EXISTS prompted_at timestamptz`);
  await pool.query(`ALTER TABLE hours ADD COLUMN IF NOT EXISTS checkin_via text`);
  await pool.query(`ALTER TABLE hours ADD COLUMN IF NOT EXISTS start_time time`);
  await pool.query(`ALTER TABLE hours ADD COLUMN IF NOT EXISTS end_time time`);
}

// ---------- geofence ----------
function meters(a, b) {
  const R = 6371008.8, rad = x => x * Math.PI / 180;
  const dLat = rad(b.lat - a.lat), dLng = rad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}
function readPoint(b, { required = true } = {}) {
  const lat = Number(b?.lat), lng = Number(b?.lng);
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) {
    if (!required) return null;
    throw new Bad("We couldn't read your location. Turn on Location for this app and try again.");
  }
  const acc = Number(b?.accuracy);
  return { lat, lng, accuracy: Number.isFinite(acc) && acc >= 0 ? acc : null };
}
// Accepts "31.99, -102.07" or a Google/Apple Maps link that carries the coordinates.
function parseCoords(s) {
  const t = String(s || '');
  const m = t.match(/@(-?\d{1,2}\.\d+),\s*(-?\d{1,3}\.\d+)/) || t.match(/[?&](?:q|ll|query|daddr|destination)=(-?\d{1,2}\.\d+)(?:,|%2C)\s*(-?\d{1,3}\.\d+)/i)
    || t.match(/^\s*(-?\d{1,2}\.\d+)\s*,\s*(-?\d{1,3}\.\d+)\s*$/);
  if (!m) return null;
  const lat = Number(m[1]), lng = Number(m[2]);
  return Math.abs(lat) <= 90 && Math.abs(lng) <= 180 ? { lat, lng } : null;
}
// Address -> pin with the free U.S. Census Bureau geocoder (no key, U.S. street addresses only). Only the event's
// street address is sent, never anything about a person. Returns null when it can't find the address.
let geocoder = async address => {
  if (process.env.GEOCODER === 'off') return null;
  const u = 'https://geocoding.geo.census.gov/geocoder/locations/onelineaddress?benchmark=Public_AR_Current&format=json&address=' + encodeURIComponent(address);
  const r = await fetch(u, { signal: AbortSignal.timeout(6000) });
  if (!r.ok) return null;
  const m = (await r.json())?.result?.addressMatches?.[0]?.coordinates;
  return m && Number.isFinite(m.y) && Number.isFinite(m.x) ? { lat: m.y, lng: m.x } : null;
};

// ---------- times (Central) ----------
const atCentral = (c, date, hm) => c.query(`SELECT (($1::date + $2::time) AT TIME ZONE '${TZ}') AS t`, [date, hm]).then(r => r.rows[0].t);
const fmtTime = d => new Date(d).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZone: TZ });

// Today's shifts for an opportunity, with Central start/end as timestamps.
async function todaysShifts(oppId) {
  return many(`SELECT s.id, s.label, to_char(s.start_time,'HH24:MI') AS start, to_char(s.end_time,'HH24:MI') AS "end",
      (s.date + s.start_time) AT TIME ZONE '${TZ}' AS starts_at, (s.date + s.end_time) AT TIME ZONE '${TZ}' AS ends_at
    FROM shifts s WHERE s.opp_id=$1 AND s.date=$2::date ORDER BY s.start_time`, [oppId, today()]);
}

// What this person can do at this opportunity right now.
async function stateFor(oppId, user) {
  const o = await one(`SELECT o.id, o.title, o.location, o.address, o.otype, o.status, o.geo_lat, o.geo_lng, o.self_checkin, n.name AS nonprofit
    FROM opportunities o LEFT JOIN nonprofits n ON n.id=o.nonprofit_id WHERE o.id=$1`, [oppId]);
  if (!o || o.status !== 'published') return { available: false };
  const shifts = await todaysShifts(oppId);
  const mine = await one(`SELECT c.check_in, c.guests, c.via, c.shift_id FROM checkins c WHERE c.opp_id=$1 AND c.employee_id=$2`, [oppId, user.id]);
  const done = await one(`SELECT minutes, check_out FROM hours WHERE opp_id=$1 AND employee_id=$2 AND date=$3 AND source='kiosk' ORDER BY id DESC LIMIT 1`, [oppId, user.id, today()]);
  const signup = await one(`SELECT su.shift_id, jsonb_array_length(su.guests) AS guests FROM signups su JOIN shifts s ON s.id=su.shift_id
    WHERE s.opp_id=$1 AND s.date=$2::date AND su.employee_id=$3 ORDER BY s.start_time LIMIT 1`, [oppId, today(), user.id]);
  const kiosk = await one(`SELECT 1 FROM kiosks WHERE opp_id=$1 AND closed_at IS NULL AND expires_at > now()`, [oppId]);
  const now = Date.now();
  const opensAt = shifts.length ? new Date(shifts[0].starts_at).getTime() - EARLY_MIN * 60000 : null;
  const closesAt = shifts.length ? Math.max(...shifts.map(s => new Date(s.ends_at).getTime())) : null;
  let why = null;
  if (!shifts.length) why = 'not_today';
  else if (!o.self_checkin) why = 'off';
  else if (o.geo_lat == null) why = 'no_pin';
  else if (now < opensAt) why = 'early';
  else if (now > closesAt) why = 'over';
  return {
    available: shifts.length > 0, oppId: o.id, title: o.title, location: o.location, address: o.address, social: o.otype === 'social',
    canCheckIn: !mine && !why, why, opensAt: opensAt && new Date(opensAt), closesAt: closesAt && new Date(closesAt), kioskOpen: !!kiosk,
    fenceMiles: FENCE_MILES, signedUp: !!signup, maxGuests: signup ? signup.guests || 0 : 0,
    checkedIn: mine ? { since: mine.check_in, guests: mine.guests, via: mine.via } : null,
    checkedOut: !mine && done ? { minutes: done.minutes, at: done.check_out } : null,
    shifts: shifts.map(s => ({ id: s.id, label: s.label, start: s.start, end: s.end }))
  };
}

// Writes the hours for a phone check-out (same rules as the kiosk: actual time, nearest 15 minutes, approved).
async function phoneCheckOut(c, oppId, employeeId, outAt, { status = 'approved', note = null } = {}) {
  const o = (await c.query(`SELECT o.id, o.title, o.otype, n.name AS nonprofit FROM opportunities o LEFT JOIN nonprofits n ON n.id=o.nonprofit_id WHERE o.id=$1`, [oppId])).rows[0];
  const ci = (await c.query(`DELETE FROM checkins WHERE opp_id=$1 AND employee_id=$2 RETURNING check_in, guests, shift_id, via`, [oppId, employeeId])).rows[0];
  if (!ci) throw new Bad("You're not checked in here.", 409);
  if (outAt <= new Date(ci.check_in)) outAt = new Date(new Date(ci.check_in).getTime() + ROUND * 60000);
  const minutes = roundMinutes(outAt - new Date(ci.check_in));
  if (o.otype === 'social') return { minutes: 0, social: true }; // off the clock: attendance only, no hours (same as the kiosk)
  const date = (await c.query(`SELECT ($1::timestamptz AT TIME ZONE '${TZ}')::date::text AS d`, [ci.check_in])).rows[0].d;
  const h = (await c.query(
    `INSERT INTO hours (employee_id, opp_id, shift_id, source, date, minutes, otype, guests, check_in, check_out, status, decided_at, created_by, checkin_via, details)
     VALUES ($1,$2,$3,'kiosk',$4,$5,$6,$7,$8,$9,$10,CASE WHEN $10='approved' THEN now() END,$1,'phone',$11) RETURNING id`,
    [employeeId, oppId, ci.shift_id, date, minutes, o.otype, ci.guests, ci.check_in, outAt, status, note])).rows[0];
  if (ci.guests) {
    const names = ((await c.query(`SELECT su.guests FROM signups su JOIN shifts sh ON sh.id=su.shift_id
       WHERE sh.opp_id=$1 AND su.employee_id=$2 AND sh.date=$3::date LIMIT 1`, [oppId, employeeId, date])).rows[0] || { guests: [] }).guests;
    for (let i = 0; i < ci.guests; i++) {
      const code = require('./guests').guestCode(employeeId, names[i], `phone ${new Date(ci.check_in).getTime()}-${i}`);
      await c.query(`INSERT INTO guest_hours (host_ids, guest_code, date, minutes, otype, org_name, details, hours_id)
        VALUES ($1,$2,$3,$4,$5,$6,'Phone check-in',$7)`, [[employeeId], code, date, minutes, o.otype, o.nonprofit || o.title, h.id]);
    }
  }
  return { minutes, hoursId: h.id };
}

const r = express.Router();
const need = (req) => { if (!req.user) throw new Bad('Please sign in.', 401); };

r.get('/selfcheck/opp/:id', async (req, res) => {
  need(req);
  res.json(await stateFor(int(req.params.id, 'id', { min: 1 }), req.user));
});

// Check in from my phone. Body: { lat, lng, accuracy, guests }
r.post('/selfcheck/opp/:id/checkin', async (req, res) => {
  need(req);
  const oppId = int(req.params.id, 'id', { min: 1 });
  const st = await stateFor(oppId, req.user);
  if (!st.available) throw new Bad("This event isn't happening today, so check-in isn't open.", 409);
  if (st.checkedIn) throw new Bad("You're already checked in.", 409);
  const msg = {
    off: "Phone check-in is turned off for this event. Find the check-in table, or ask the organizer.",
    no_pin: "Phone check-in isn't set up for this event yet (it has no map pin). Ask the organizer to add your time.",
    early: `Check-in opens at ${st.opensAt ? fmtTime(st.opensAt) : 'an hour before it starts'}.`,
    over: "This event's shifts are over, so check-in is closed. If you were there, use \"Add my time\" and an admin will approve it."
  };
  if (st.why) throw new Bad(msg[st.why] || "Check-in isn't open.", 409);
  const p = readPoint(req.body);
  if (p.accuracy != null && p.accuracy > MAX_ACCURACY_M) throw new Bad("Your phone's location is too rough right now. Turn on Precise Location, step outside or away from tall buildings, and try again.", 422);
  const o = await one('SELECT geo_lat, geo_lng FROM opportunities WHERE id=$1', [oppId]);
  const dist = meters(p, { lat: o.geo_lat, lng: o.geo_lng });
  if (dist > FENCE_M) {
    await audit(req.user.id, 'selfcheck.too_far', `opp:${oppId}`, { miles: Math.round(dist / 160.9344) / 10 });
    const e = new Bad(`You need to be at the event to check in. You look to be about ${dist < 16093 ? (Math.round(dist / 160.9344) / 10).toFixed(1) : Math.round(dist / 1609.344)} miles away; check-in works within ${FENCE_MILES} miles of ${st.location}.`, 403);
    e.extra = { tooFar: true };
    throw e;
  }
  const guests = int(req.body?.guests ?? 0, 'Guests', { min: 0, max: Math.max(0, st.maxGuests) });
  // Their own shift today if they signed up; otherwise the shift happening now (a walk-in).
  const shift = await one(`SELECT s.id FROM shifts s LEFT JOIN signups su ON su.shift_id=s.id AND su.employee_id=$3
     WHERE s.opp_id=$1 AND s.date=$2::date ORDER BY (su.id IS NULL), abs(extract(epoch from (s.date + s.start_time) AT TIME ZONE '${TZ}' - now())) LIMIT 1`, [oppId, today(), req.user.id]);
  const ins = await q(`INSERT INTO checkins (opp_id, employee_id, guests, via, shift_id, distance_m, accuracy_m) VALUES ($1,$2,$3,'phone',$4,$5,$6) ON CONFLICT DO NOTHING`,
    [oppId, req.user.id, guests, shift && shift.id, Math.round(dist), p.accuracy == null ? null : Math.round(p.accuracy)]);
  if (!ins.rowCount) throw new Bad("You're already checked in.", 409);
  await audit(req.user.id, 'selfcheck.checkin', `opp:${oppId}`, { meters: Math.round(dist), accuracy: p.accuracy == null ? null : Math.round(p.accuracy), guests });
  res.json({ ok: true, ...(await stateFor(oppId, req.user)) });
});

// Check out from my phone. Body: { left_at: 'HH:MM' } (optional; defaults to now). They can say they left earlier,
// never later than now and never before they checked in.
r.post('/selfcheck/opp/:id/checkout', async (req, res) => {
  need(req);
  const oppId = int(req.params.id, 'id', { min: 1 });
  const out = await tx(async c => {
    const ci = (await c.query('SELECT check_in FROM checkins WHERE opp_id=$1 AND employee_id=$2 FOR UPDATE', [oppId, req.user.id])).rows[0];
    if (!ci) throw new Bad("You're not checked in here.", 409);
    let at = new Date();
    if (req.body?.left_at) {
      if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(String(req.body.left_at))) throw new Bad('Times look like 14:30.');
      const date = (await c.query(`SELECT ($1::timestamptz AT TIME ZONE '${TZ}')::date::text AS d`, [ci.check_in])).rows[0].d;
      const left = await atCentral(c, date, req.body.left_at);
      if (left > at) throw new Bad("That time hasn't happened yet.");
      if (left <= new Date(ci.check_in)) throw new Bad(`You checked in at ${fmtTime(ci.check_in)}. Pick a time after that.`);
      at = left;
    }
    return phoneCheckOut(c, oppId, req.user.id, at);
  });
  await audit(req.user.id, 'selfcheck.checkout', `opp:${oppId}`, { minutes: out.minutes });
  res.json({ ok: true, minutes: out.minutes, social: !!out.social });
});

// Undo a phone check-in within 5 minutes (tapped the wrong event).
r.post('/selfcheck/opp/:id/undo', async (req, res) => {
  need(req);
  const oppId = int(req.params.id, 'id', { min: 1 });
  const d = await q(`DELETE FROM checkins WHERE opp_id=$1 AND employee_id=$2 AND via='phone' AND check_in > now() - interval '5 minutes'`, [oppId, req.user.id]);
  if (!d.rowCount) throw new Bad('Undo only works within 5 minutes of checking in.');
  await audit(req.user.id, 'selfcheck.undo', `opp:${oppId}`);
  res.json({ ok: true });
});

// ---------- "I was there but didn't check in": goes to Approvals ----------
// Sign-ups from the last 30 days, shift over, no time recorded, not marked no-show/excused, not already asked.
async function missedFor(userId) {
  return many(`SELECT s.id AS shift_id, o.id AS opp_id, o.title, o.location, to_char(s.date,'YYYY-MM-DD') AS date,
        to_char(s.start_time,'HH24:MI') AS start, to_char(s.end_time,'HH24:MI') AS "end"
      FROM signups su JOIN shifts s ON s.id=su.shift_id JOIN opportunities o ON o.id=s.opp_id
     WHERE su.employee_id=$1 AND o.otype <> 'social' AND o.status='published'
       AND s.date >= $2::date - 30 AND (s.date + s.end_time) AT TIME ZONE '${TZ}' < now()
       AND NOT EXISTS (SELECT 1 FROM hours h WHERE h.employee_id=$1 AND h.opp_id=o.id AND h.date=s.date)
       AND NOT EXISTS (SELECT 1 FROM checkins c WHERE c.employee_id=$1 AND c.opp_id=o.id AND (c.check_in AT TIME ZONE '${TZ}')::date = s.date)
       AND NOT EXISTS (SELECT 1 FROM shift_attendance a WHERE a.shift_id=s.id AND a.employee_id=$1 AND a.status IN ('no_show','excused'))
     ORDER BY s.date DESC, s.start_time DESC LIMIT 10`, [userId, today()]).catch(() => []);
}
r.get('/selfcheck/missed', async (req, res) => { need(req); res.json({ rows: await missedFor(req.user.id) }); });

// Body: { start: 'HH:MM', end: 'HH:MM', why }
r.post('/selfcheck/missed/:shiftId', async (req, res) => {
  need(req);
  const shiftId = int(req.params.shiftId, 'Shift', { min: 1 });
  const m = (await missedFor(req.user.id)).find(x => x.shift_id === shiftId);
  if (!m) throw new Bad("We couldn't find that sign-up, or your time is already recorded.", 404);
  const t = v => { const s = String(v || ''); if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(s)) throw new Bad('Times look like 09:30.'); return s; };
  const start = t(req.body?.start), end = t(req.body?.end);
  if (end <= start) throw new Bad('The end time must be after the start time.');
  const [sh, sm] = start.split(':').map(Number), [eh, em] = end.split(':').map(Number);
  const minutes = Math.round(((eh * 60 + em) - (sh * 60 + sm)) / ROUND) * ROUND;
  if (minutes < 15 || minutes > 12 * 60) throw new Bad('Time must be between 15 minutes and 12 hours.');
  const why = str(req.body?.why, "Why you didn't check in", { max: 300 });
  if (why.length < 5) throw new Bad("Tell us a little about why you didn't check in.");
  const o = await one(`SELECT o.otype, o.title, n.name AS nonprofit FROM opportunities o LEFT JOIN nonprofits n ON n.id=o.nonprofit_id WHERE o.id=$1`, [m.opp_id]);
  const h = await one(`INSERT INTO hours (employee_id, opp_id, shift_id, source, date, minutes, otype, org_name, details, no_photo_reason, status, created_by, start_time, end_time, checkin_via)
     VALUES ($1,$2,$3,'self',$4,$5,$6,$7,$8,$9,'pending',$1,$10,$11,'missed') RETURNING id`,
    [req.user.id, m.opp_id, shiftId, m.date, minutes, o.otype, o.nonprofit || o.title,
      `Signed up for ${o.title} but didn't check in. Says they were there ${start}–${end}.`, `Didn't check in: ${why}`, start, end]);
  await audit(req.user.id, 'selfcheck.missed_time', `hours:${h.id}`, { opp: m.opp_id, shift: shiftId, minutes });
  res.json({ ok: true, id: h.id, minutes });
});

// What's happening for me today (Home card): checked in somewhere, or an event of mine is open for check-in now.
r.get('/selfcheck/now', async (req, res) => {
  need(req);
  const here = await many(`SELECT c.opp_id, c.check_in, c.via, o.title, o.location FROM checkins c JOIN opportunities o ON o.id=c.opp_id
     WHERE c.employee_id=$1 AND c.check_in > now() - interval '24 hours' ORDER BY c.check_in DESC`, [req.user.id]);
  const open = await many(`SELECT DISTINCT ON (o.id) o.id AS opp_id, o.title, o.location, to_char(s.start_time,'HH24:MI') AS start, to_char(s.end_time,'HH24:MI') AS "end"
       FROM signups su JOIN shifts s ON s.id=su.shift_id JOIN opportunities o ON o.id=s.opp_id
      WHERE su.employee_id=$1 AND s.date=$2::date AND o.status='published' AND o.self_checkin AND o.geo_lat IS NOT NULL
        AND now() >= ((s.date + s.start_time) AT TIME ZONE '${TZ}') - interval '${EARLY_MIN} minutes' AND now() <= ((s.date + s.end_time) AT TIME ZONE '${TZ}')
        AND NOT EXISTS (SELECT 1 FROM checkins c WHERE c.opp_id=o.id AND c.employee_id=$1)
        AND NOT EXISTS (SELECT 1 FROM hours h WHERE h.opp_id=o.id AND h.employee_id=$1 AND h.date=s.date)
      ORDER BY o.id, s.start_time`, [req.user.id, today()]);
  res.json({ here, open, missed: await missedFor(req.user.id) });
});

// ---------- calendar ----------
async function secret() {
  if (process.env.CAL_SECRET) return process.env.CAL_SECRET;
  let s = await setting('cal_secret', null);
  if (!s) {
    s = crypto.randomBytes(32).toString('hex');
    await q(`INSERT INTO settings (key, value) VALUES ('cal_secret', $1) ON CONFLICT (key) DO NOTHING`, [JSON.stringify(s)]);
    s = await setting('cal_secret', s);
  }
  return s;
}
async function mac(body) { return crypto.createHmac('sha256', await secret()).update(body).digest('base64url').slice(0, 22); }
async function sign(kind, id) { const body = `${kind}${id}`; return `${body}-${await mac(body)}`; }
async function verify(token) {
  const m = String(token || '').match(/^([st])(\d{1,9})-([A-Za-z0-9_-]{22})$/);
  if (!m) return null;
  // The signature is base64url, so it can itself contain "-": compare it whole, never split the token on "-".
  const want = await mac(m[1] + m[2]);
  const ok = crypto.timingSafeEqual(Buffer.from(want), Buffer.from(m[3]));
  return ok ? { kind: m[1], id: Number(m[2]) } : null;
}
const icsEsc = s => String(s || '').replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');
const fold = line => { const out = []; let s = line; while (s.length > 74) { out.push(s.slice(0, 74)); s = ' ' + s.slice(74); } out.push(s); return out.join('\r\n'); };
const icsTime = d => new Date(d).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
async function eventFor(t) {
  const base = process.env.PUBLIC_BASE_URL || 'https://community-connection-pilot.onrender.com';
  if (t.kind === 's') {
    const e = await one(`SELECT s.id, o.id AS opp_id, o.title, o.location, o.address, o.status, s.label, n.name AS nonprofit,
        (s.date + s.start_time) AT TIME ZONE '${TZ}' AS starts, (s.date + s.end_time) AT TIME ZONE '${TZ}' AS ends
      FROM shifts s JOIN opportunities o ON o.id=s.opp_id LEFT JOIN nonprofits n ON n.id=o.nonprofit_id WHERE s.id=$1`, [t.id]);
    if (!e || e.status !== 'published') return null;
    return { uid: `shift-${e.id}@community-connection`, title: e.title + (e.label ? ` (${e.label})` : ''), starts: e.starts, ends: e.ends,
      where: [e.location, e.address].filter(Boolean).join(', '), url: `${base}/#/opp/${e.opp_id}`,
      note: `${e.nonprofit ? e.nonprofit + '. ' : ''}CNB Community Connection volunteer shift. Check in when you get there.` };
  }
  const e = await one(`SELECT id, title, venue, address, status, (date + start_time) AT TIME ZONE '${TZ}' AS starts,
      (date + COALESCE(end_time, start_time + interval '2 hours')) AT TIME ZONE '${TZ}' AS ends, dress FROM ticket_events WHERE id=$1`, [t.id]).catch(() => null);
  if (!e || e.status === 'cancelled') return null;
  return { uid: `ticket-${e.id}@community-connection`, title: e.title, starts: e.starts, ends: e.ends, where: [e.venue, e.address].filter(Boolean).join(', '),
    url: `${base}/#/events`, note: `CNB Community Connection event.${e.dress ? ' Dress: ' + e.dress + '.' : ''} Check in with the event code when you arrive.` };
}
function ics(e) {
  return ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//CNB//Community Connection//EN', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH',
    'BEGIN:VEVENT', `UID:${e.uid}`, `DTSTAMP:${icsTime(new Date())}`, `DTSTART:${icsTime(e.starts)}`, `DTEND:${icsTime(e.ends)}`,
    `SUMMARY:${icsEsc(e.title)}`, `LOCATION:${icsEsc(e.where)}`, `DESCRIPTION:${icsEsc(e.note + '\n' + e.url)}`, `URL:${e.url}`,
    'BEGIN:VALARM', 'ACTION:DISPLAY', 'DESCRIPTION:Reminder', 'TRIGGER:-PT1H', 'END:VALARM', 'END:VEVENT', 'END:VCALENDAR'].map(fold).join('\r\n') + '\r\n';
}
const gcalTime = d => icsTime(d);
async function links(kind, id) {
  const e = await eventFor({ kind, id });
  if (!e) return null;
  const token = await sign(kind, id);
  const g = new URLSearchParams({ action: 'TEMPLATE', text: e.title, dates: `${gcalTime(e.starts)}/${gcalTime(e.ends)}`, location: e.where, details: e.note + '\n' + e.url });
  return { title: e.title, starts: e.starts, ends: e.ends, where: e.where, ics: `/cal/${token}.ics`, google: `https://calendar.google.com/calendar/render?${g}` };
}
// Calendar links for my sign-ups (?shifts=1,2) or a ticket I claimed (?ticket=3).
r.get('/selfcheck/calendar', async (req, res) => {
  need(req);
  const ids = String(req.query.shifts || '').split(',').map(Number).filter(n => Number.isInteger(n) && n > 0).slice(0, 20);
  const out = [];
  if (ids.length) {
    const mine = await many('SELECT shift_id FROM signups WHERE employee_id=$1 AND shift_id = ANY($2::int[])', [req.user.id, ids]);
    for (const x of mine) { const l = await links('s', x.shift_id); if (l) out.push(l); }
  }
  const tk = Number(req.query.ticket);
  if (Number.isInteger(tk) && tk > 0) {
    const c = await one('SELECT 1 FROM ticket_claims WHERE event_id=$1 AND employee_id=$2', [tk, req.user.id]).catch(() => null);
    if (c) { const l = await links('t', tk); if (l) out.push(l); }
  }
  out.sort((a, b) => new Date(a.starts) - new Date(b.starts));
  res.json({ items: out });
});

// Public, signed .ics file (no sign-in, so it opens in the phone's or computer's calendar app).
function pub(app) {
  app.get(/^\/cal\/([st]\d{1,9}-[A-Za-z0-9_-]{22})\.ics$/, async (req, res, next) => {
    try {
      const t = await verify(req.params[0]);
      const e = t && await eventFor(t);
      if (!e) return res.status(404).type('text/plain').send('This calendar link has expired or the event was cancelled.');
      res.set('Cache-Control', 'private, no-store');
      res.set('X-Robots-Tag', 'noindex, nofollow');
      res.type('text/calendar; charset=utf-8').set('Content-Disposition', `inline; filename="cnb-event.ics"`).send(ics(e));
    } catch (err) { next(err); }
  });
}

// ---------- admin: the map pin ----------
async function oppExtras(id) {
  const o = await one('SELECT self_checkin, geo_lat IS NOT NULL AS pinned FROM opportunities WHERE id=$1', [id]);
  return { selfcheck: o ? { on: o.self_checkin, pinned: o.pinned, miles: FENCE_MILES } : null };
}
r.get('/admin/selfcheck/opp/:id', A.requirePerm('opps.create'), async (req, res) => {
  const o = await one('SELECT self_checkin, geo_lat, geo_lng, geo_source, address FROM opportunities WHERE id=$1', [int(req.params.id, 'id', { min: 1 })]);
  if (!o) throw new Bad('Not found.', 404);
  res.json({ on: o.self_checkin, lat: o.geo_lat, lng: o.geo_lng, source: o.geo_source, miles: FENCE_MILES });
});
// Look up an address (the admin form's "Find on map" button).
r.post('/admin/selfcheck/geocode', A.requirePerm('opps.create'), async (req, res) => {
  const addr = str(req.body?.address, 'Address', { max: 200 });
  const direct = parseCoords(addr);
  if (direct) return res.json({ ...direct, source: 'typed' });
  let p = null;
  try { p = await geocoder(addr); } catch (e) { console.error('geocode:', e.message); }
  if (!p) throw new Bad("We couldn't find that address on the map. Use \"Use my location\" while you're at the spot, or paste a Google Maps link.", 404);
  res.json({ ...p, source: 'address' });
});
// Saved with the opportunity (same transaction). Body: selfcheck: { on, lat, lng, source } or { on, pin: 'lat,lng or maps link' }.
async function afterOppSave(c, oppId, b) {
  const s = b.selfcheck;
  if (s === undefined) {
    // Older form: still try to pin a new or changed address so phone check-in works.
    return autoPin(c, oppId);
  }
  let pt = null, source = s.source || 'typed';
  if (s.pin) { pt = parseCoords(s.pin); if (!pt) throw new Bad('Map pin: paste numbers like 31.9973, -102.0779 or a Google Maps link.'); }
  else if (s.lat !== '' && s.lat != null) pt = readPoint(s, { required: false });
  if (pt) await c.query('UPDATE opportunities SET geo_lat=$2, geo_lng=$3, geo_source=$4 WHERE id=$1', [oppId, pt.lat, pt.lng, String(source).slice(0, 20)]);
  else if (s.clear) await c.query('UPDATE opportunities SET geo_lat=NULL, geo_lng=NULL, geo_source=NULL WHERE id=$1', [oppId]);
  await c.query('UPDATE opportunities SET self_checkin=$2 WHERE id=$1', [oppId, s.on !== false]);
  if (!pt && !s.clear) await autoPin(c, oppId);
}
async function autoPin(c, oppId) {
  // Only when there's no hand-set pin, and only when the address is new or changed since the last lookup.
  const o = (await c.query('SELECT address, geo_lat, geo_source, geo_addr FROM opportunities WHERE id=$1', [oppId])).rows[0];
  if (!o || !o.address || (o.geo_lat != null && o.geo_source !== 'address') || o.geo_addr === o.address) return;
  let p = null;
  try { p = await geocoder(o.address); } catch (e) { console.error('geocode:', e.message); }
  if (p) await c.query(`UPDATE opportunities SET geo_lat=$2, geo_lng=$3, geo_source='address', geo_addr=address WHERE id=$1`, [oppId, p.lat, p.lng]);
  else await c.query(`UPDATE opportunities SET geo_addr=address WHERE id=$1`, [oppId]);
}

// ---------- worker: "Are you still here?" and the 4-hour auto check-out ----------
async function tick(now = new Date()) {
  const push = require('../push');
  const rows = await many(`SELECT c.opp_id, c.employee_id, c.check_in, c.prompts, c.prompted_at, o.title, o.location,
      COALESCE((SELECT (s.date + s.end_time) AT TIME ZONE '${TZ}' FROM shifts s WHERE s.id=c.shift_id),
               (SELECT max((s.date + s.end_time) AT TIME ZONE '${TZ}') FROM shifts s WHERE s.opp_id=c.opp_id AND s.date = (c.check_in AT TIME ZONE '${TZ}')::date)) AS ends_at
    FROM checkins c JOIN opportunities o ON o.id=c.opp_id WHERE c.via='phone'`);
  let prompted = 0, closed = 0;
  for (const x of rows) {
    const ends = x.ends_at ? new Date(x.ends_at) : new Date(new Date(x.check_in).getTime() + 4 * 3600000);
    const since = (now - ends) / 60000;
    if (since >= AUTO_CLOSE_MIN) {
      // Nobody confirmed when they left: credit the scheduled end time and let an admin approve it.
      await tx(c => phoneCheckOut(c, x.opp_id, x.employee_id, ends > new Date(x.check_in) ? ends : now,
        { status: 'pending', note: `Checked in by phone but never checked out. The app closed it at the scheduled end time (${fmtTime(ends)}).` }));
      await audit(null, 'selfcheck.auto_checkout', `opp:${x.opp_id}`, { employee: x.employee_id });
      try { await push.sendTo([x.employee_id], { title: 'We checked you out', body: `You didn't check out of ${x.title}, so we used the scheduled end time (${fmtTime(ends)}). An admin will approve it.`, url: '/#/activity', tag: 'here-' + x.opp_id }); } catch (e) { console.error('selfcheck push:', e.message); }
      closed++;
      continue;
    }
    if (since < PROMPT_AFTER_MIN || x.prompts >= PROMPTS) continue;
    if (x.prompted_at && (now - new Date(x.prompted_at)) / 60000 < PROMPT_EVERY_MIN) continue;
    const u = await q(`UPDATE checkins SET prompts=prompts+1, prompted_at=$3 WHERE opp_id=$1 AND employee_id=$2 AND prompts=$4`, [x.opp_id, x.employee_id, now, x.prompts]);
    if (!u.rowCount) continue;
    // Day-of logistics for an event they're at: allowed outside the 8-5 sending window.
    try { await push.sendTo([x.employee_id], { title: `Are you still at ${x.title}?`, body: "If you've left, tap to check out. Still helping? Ignore this and check out when you're done.", url: `/#/here/${x.opp_id}`, tag: 'here-' + x.opp_id }); } catch (e) { console.error('selfcheck push:', e.message); }
    prompted++;
  }
  return { prompted, closed };
}

module.exports = { name, migrate, router: r, pub, oppExtras, afterOppSave, tick, meters, parseCoords, FENCE_M, FENCE_MILES,
  _setGeocoder: f => { geocoder = f; }, _verify: verify, _sign: sign };
