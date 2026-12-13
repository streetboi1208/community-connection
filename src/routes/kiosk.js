'use strict';
const crypto = require('crypto');
// Kiosk check-in on a shared iPad. No employee signs in: the device holds a kiosk token
// that only allows check-in/out for one opportunity, and expires after 18 hours.
const express = require('express');
const { q, one, many, tx, audit } = require('../db');
const A = require('../auth');
const { Bad, int, today } = require('../util');

const r = express.Router();
const UNDO_MINUTES = 5;
// Credit actual clocked time, rounded to the nearest 15 minutes (Eddie, Nov 14 2026). Never less than 15.
const ROUND = 15;
const roundMinutes = ms => Math.min(24 * 60, Math.max(ROUND, Math.round(ms / 60000 / ROUND) * ROUND));

r.use(async (req, res, next) => {
  const t = String(req.get('x-kiosk') || '');
  if (!t) return res.status(401).json({ error: 'Kiosk not open.' });
  const k = await one(
    `SELECT k.token_hash, k.opp_id, k.opened_by, k.pin_hash IS NOT NULL AS has_pin, k.pin_hash, k.pin_fails, k.pin_locked_until, o.title, o.otype, o.location, n.name AS nonprofit
       FROM kiosks k JOIN opportunities o ON o.id=k.opp_id LEFT JOIN nonprofits n ON n.id=o.nonprofit_id
      WHERE k.token_hash=$1 AND k.expires_at > now() AND k.closed_at IS NULL`, [A.sha(t)]);
  if (!k) return res.status(401).json({ error: 'This kiosk is closed or expired. Ask a committee member to open it again.' });
  req.kiosk = k;
  next();
});

const nameOf = e => `${e.first_name} ${e.last_name.slice(0, 1)}.`;

r.get('/state', async (req, res) => {
  const k = req.kiosk;
  const ins = await many(
    `SELECT c.employee_id, c.guests, c.check_in, e.first_name, e.last_name FROM checkins c JOIN employees e ON e.id=c.employee_id
      WHERE c.opp_id=$1 ORDER BY c.check_in DESC`, [k.opp_id]);
  const done = await one(`SELECT count(*)::int AS n FROM hours WHERE opp_id=$1 AND source='kiosk' AND date=$2`, [k.opp_id, today()]);
  res.json({ title: k.title, nonprofit: k.nonprofit, location: k.location, otype: k.otype, hasPin: k.has_pin, roundTo: ROUND,
    checkedIn: ins.map(x => ({ id: x.employee_id, name: nameOf(x), guests: x.guests, since: x.check_in })), checkedOutToday: done.n });
});

// Search active employees by name; people signed up for this event come first.
r.get('/search', async (req, res) => {
  const s = String(req.query.q || '').trim().toLowerCase();
  if (s.length < 2) return res.json({ rows: [] });
  const rows = await many(
    `SELECT e.id, e.first_name, e.last_name, b.name AS branch,
            EXISTS (SELECT 1 FROM signups su JOIN shifts sh ON sh.id=su.shift_id WHERE sh.opp_id=$2 AND su.employee_id=e.id) AS signed_up,
            (SELECT max(jsonb_array_length(su.guests)) FROM signups su JOIN shifts sh ON sh.id=su.shift_id WHERE sh.opp_id=$2 AND su.employee_id=e.id AND sh.date=$3::date) AS guests,
            EXISTS (SELECT 1 FROM checkins c WHERE c.opp_id=$2 AND c.employee_id=e.id) AS checked_in
       FROM employees e LEFT JOIN branches b ON b.id=e.branch_id
      WHERE e.active AND (lower(e.first_name||' '||e.last_name) LIKE $1 OR lower(e.last_name) LIKE $1)
      ORDER BY signed_up DESC, e.first_name LIMIT 8`, [`%${s.replace(/[%_]/g, '')}%`, req.kiosk.opp_id, today()]);
  res.json({ rows: rows.map(x => ({ id: x.id, name: nameOf(x), branch: x.branch, signedUp: x.signed_up, guests: x.guests || 0, checkedIn: x.checked_in })) });
});

r.post('/checkin', async (req, res) => {
  const id = int(req.body?.employee_id, 'Employee', { min: 1 });
  const guests = int(req.body?.guests ?? 0, 'Guests', { min: 0, max: 10 });
  const e = await one('SELECT id, active FROM employees WHERE id=$1', [id]);
  if (!e || !e.active) throw new Bad('Employee not found.', 404);
  const ins = await q('INSERT INTO checkins (opp_id, employee_id, guests) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING', [req.kiosk.opp_id, id, guests]);
  if (!ins.rowCount) throw new Bad('Already checked in.', 409);
  await audit(null, 'kiosk.checkin', `opp:${req.kiosk.opp_id}`, { employee: id, guests });
  res.json({ ok: true });
});

// Undo a check-in made by mistake (within a few minutes).
r.post('/undo', async (req, res) => {
  const id = int(req.body?.employee_id, 'Employee', { min: 1 });
  const d = await q(`DELETE FROM checkins WHERE opp_id=$1 AND employee_id=$2 AND check_in > now() - ($3 || ' minutes')::interval`, [req.kiosk.opp_id, id, String(UNDO_MINUTES)]);
  if (!d.rowCount) throw new Bad(`Undo only works within ${UNDO_MINUTES} minutes of checking in.`);
  await audit(null, 'kiosk.undo', `opp:${req.kiosk.opp_id}`, { employee: id });
  res.json({ ok: true });
});

// Check out: logs actual time (rounded to the nearest 15 minutes) as approved volunteer hours.
// Off-the-clock (social) events record attendance only, no hours.
async function checkOut(c, k, id, at = null) {
  const ci = (await c.query('DELETE FROM checkins WHERE opp_id=$1 AND employee_id=$2 RETURNING check_in, guests', [k.opp_id, id])).rows[0];
  if (!ci) throw new Bad('Not checked in.', 409);
  const outAt = at || new Date();
  const minutes = roundMinutes(outAt.getTime() - new Date(ci.check_in).getTime());
  if (k.otype === 'social') return { minutes: 0 };
  const h = (await c.query(
    `INSERT INTO hours (employee_id, opp_id, source, date, minutes, otype, guests, check_in, check_out, status, decided_by, decided_at, created_by)
     VALUES ($1,$2,'kiosk',$3,$4,$5,$6,$7,$9,'approved',$8,now(),$8) RETURNING id`,
    [id, k.opp_id, today(), minutes, k.otype, ci.guests, ci.check_in, k.opened_by, outAt])).rows[0];
  // Friends and family: each guest is credited to this employee. Names stay on the sign-up, not here.
  if (ci.guests) {
    const names = ((await c.query(`SELECT su.guests FROM signups su JOIN shifts sh ON sh.id=su.shift_id
                                    WHERE sh.opp_id=$1 AND su.employee_id=$2 AND sh.date=$3::date LIMIT 1`, [k.opp_id, id, today()])).rows[0] || { guests: [] }).guests;
    for (let i = 0; i < ci.guests; i++) {
      // Saved guests (src/modules/guests.js) are counted by id, so one person never counts twice.
      const code = require('../modules/guests').guestCode(id, names[i], `walk-in ${new Date(ci.check_in).getTime()}-${i}`);
      await c.query(`INSERT INTO guest_hours (host_ids, guest_code, date, minutes, otype, org_name, details, hours_id)
                     VALUES ($1,$2,$3,$4,$5,$6,'Kiosk check-in',$7)`, [[id], code, today(), minutes, k.otype, k.nonprofit || k.title, h.id]);
    }
  }
  return { minutes };
}
r.post('/checkout', async (req, res) => {
  const id = int(req.body?.employee_id, 'Employee', { min: 1 });
  const k = req.kiosk;
  const out = await tx(c => checkOut(c, k, id));
  await audit(null, 'kiosk.checkout', `opp:${k.opp_id}`, { employee: id, minutes: out.minutes });
  res.json({ ok: true, minutes: out.minutes });
});

// ---------- coordinator PIN ----------
// The coordinator sets a 4-6 digit PIN on the iPad right after opening the kiosk. It unlocks undoing check-outs,
// editing times, checking everyone out and closing. Five wrong tries lock the PIN for 10 minutes.
r.post('/pin', async (req, res) => {
  const k = req.kiosk;
  if (k.has_pin) throw new Bad('This kiosk already has a coordinator PIN.', 409);
  const pin = String(req.body?.pin || '');
  if (!/^\d{4,6}$/.test(pin)) throw new Bad('Use 4 to 6 digits.');
  const u = await q('UPDATE kiosks SET pin_hash=$2 WHERE token_hash=$1 AND pin_hash IS NULL', [k.token_hash, A.hashPassword(pin)]);
  if (!u.rowCount) throw new Bad('This kiosk already has a coordinator PIN.', 409);
  await audit(null, 'kiosk.pin.set', `opp:${k.opp_id}`);
  res.json({ ok: true });
});
async function needPin(req, res, next) {
  const k = req.kiosk;
  if (!k.has_pin) return res.status(403).json({ error: 'Set a coordinator PIN first.', needPin: true });
  if (k.pin_locked_until && new Date(k.pin_locked_until) > new Date()) return res.status(429).json({ error: 'Too many wrong PINs. Try again in a few minutes.' });
  const pin = String(req.get('x-kiosk-pin') || '');
  if (!/^\d{4,6}$/.test(pin) || !A.checkPassword(pin, k.pin_hash)) {
    await q(`UPDATE kiosks SET pin_locked_until=CASE WHEN pin_fails+1 >= 5 THEN now() + interval '10 minutes' END,
             pin_fails=CASE WHEN pin_fails+1 >= 5 THEN 0 ELSE pin_fails+1 END WHERE token_hash=$1`, [k.token_hash]);
    await audit(null, 'kiosk.pin.wrong', `opp:${k.opp_id}`);
    return res.status(403).json({ error: 'That PIN is not right.', badPin: true });
  }
  if (k.pin_fails) await q('UPDATE kiosks SET pin_fails=0 WHERE token_hash=$1', [k.token_hash]);
  next();
}
r.post('/pin/check', needPin, (req, res) => res.json({ ok: true }));

// Today's check-outs at this kiosk, for the coordinator to undo or fix.
r.get('/done', needPin, async (req, res) => {
  const rows = await many(`SELECT h.id, h.employee_id, h.minutes, h.guests, h.check_in, h.check_out, e.first_name, e.last_name
      FROM hours h JOIN employees e ON e.id=h.employee_id WHERE h.opp_id=$1 AND h.source='kiosk' AND h.date=$2 ORDER BY h.check_out DESC NULLS LAST`, [req.kiosk.opp_id, today()]);
  res.json({ rows: rows.map(x => ({ id: x.id, employeeId: x.employee_id, name: nameOf(x), minutes: x.minutes, guests: x.guests, in: x.check_in, out: x.check_out })) });
});

// Undo a check-out: the hours come off and the person is back on "Here now" with their original check-in time.
r.post('/done/:id/undo', needPin, async (req, res) => {
  const id = int(req.params.id, 'id', { min: 1 });
  const k = req.kiosk;
  await tx(async c => {
    const h = (await c.query(`DELETE FROM hours WHERE id=$1 AND opp_id=$2 AND source='kiosk' AND date=$3 RETURNING employee_id, check_in, guests, minutes`, [id, k.opp_id, today()])).rows[0];
    if (!h) throw new Bad('That check-out was not found.', 404);
    const back = await c.query('INSERT INTO checkins (opp_id, employee_id, guests, check_in) VALUES ($1,$2,$3,$4) ON CONFLICT DO NOTHING', [k.opp_id, h.employee_id, h.guests, h.check_in || new Date()]);
    if (!back.rowCount) throw new Bad('That person is already checked in again.', 409);
    await audit(null, 'kiosk.checkout.undo', `opp:${k.opp_id}`, { employee: h.employee_id, minutes: h.minutes }, c);
  });
  res.json({ ok: true });
});

// Edit the times on a check-out (Central time, HH:MM, today). Minutes are re-rounded; guest time follows.
const TZ = 'America/Chicago';
async function atToday(c, hhmm) {
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(String(hhmm || ''))) throw new Bad('Times must look like 09:30.');
  return (await c.query(`SELECT (($1::date + $2::time) AT TIME ZONE '${TZ}') AS t`, [today(), hhmm])).rows[0].t;
}
r.put('/done/:id', needPin, async (req, res) => {
  const id = int(req.params.id, 'id', { min: 1 });
  const k = req.kiosk;
  const out = await tx(async c => {
    const ci = await atToday(c, req.body?.in), co = await atToday(c, req.body?.out);
    if (co <= ci) throw new Bad('Check-out must be after check-in.');
    const minutes = roundMinutes(co - ci);
    const before = (await c.query(`SELECT employee_id, minutes, check_in, check_out FROM hours WHERE id=$1 AND opp_id=$2 AND source='kiosk' AND date=$3`, [id, k.opp_id, today()])).rows[0];
    if (!before) throw new Bad('That check-out was not found.', 404);
    await c.query('UPDATE hours SET check_in=$2, check_out=$3, minutes=$4 WHERE id=$1', [id, ci, co, minutes]);
    await c.query('UPDATE guest_hours SET minutes=$2 WHERE hours_id=$1', [id, minutes]);
    await audit(null, 'kiosk.times.edit', `opp:${k.opp_id}`, { employee: before.employee_id, from: { in: before.check_in, out: before.check_out, minutes: before.minutes }, to: { in: ci, out: co, minutes } }, c);
    return { minutes };
  });
  res.json({ ok: true, minutes: out.minutes });
});

// Remove a check-in made by mistake, any time (the 5-minute self-undo needs no PIN).
r.post('/checkin/:employeeId/remove', needPin, async (req, res) => {
  const id = int(req.params.employeeId, 'Employee', { min: 1 });
  const d = await q('DELETE FROM checkins WHERE opp_id=$1 AND employee_id=$2', [req.kiosk.opp_id, id]);
  if (!d.rowCount) throw new Bad('Not checked in.', 404);
  await audit(null, 'kiosk.checkin.remove', `opp:${req.kiosk.opp_id}`, { employee: id });
  res.json({ ok: true });
});

// End of the event: check everyone out at once, each with their own time.
r.post('/checkout-all', needPin, async (req, res) => {
  const k = req.kiosk;
  const ids = (await many('SELECT employee_id FROM checkins WHERE opp_id=$1', [k.opp_id])).map(x => x.employee_id);
  let minutes = 0;
  await tx(async c => { const at = new Date(); for (const id of ids) minutes += (await checkOut(c, k, id, at)).minutes; });
  await audit(null, 'kiosk.checkout.all', `opp:${k.opp_id}`, { people: ids.length, minutes });
  res.json({ ok: true, people: ids.length, minutes });
});

r.post('/close', needPin, async (req, res) => {
  await q('UPDATE kiosks SET closed_at=now() WHERE token_hash=$1', [req.kiosk.token_hash]);
  await audit(null, 'kiosk.closed', `opp:${req.kiosk.opp_id}`);
  res.json({ ok: true });
});

module.exports = r;
