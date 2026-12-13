'use strict';
// No-shows and cancellations (Galaxy replacement; Eddie, Nov 14 2026; mockup v89 roster + Rosters > "Attendance and cancellations").
//   - Every cancellation is recorded (a database trigger on sign-ups, so no path is missed). "Late" = within 24 hours
//     of the shift's start (sample rule from the mockup; Eddie hasn't confirmed it).
//   - Employees cancelling are asked for an optional reason and warned when it's late.
//   - On the roster, coordinators mark each past sign-up Attended / No-show / Excused. Anyone who checked in at the
//     kiosk counts as attended without marking.
//   - Report: show rate, no-shows, cancellations, late cancellations, by employee, with CSV.
//   - Consequences (points, priority) are NOT decided, so nothing here changes points or sign-up order.
const express = require('express');
const { q, one, many, tx, audit } = require('../db');
const A = require('../auth');
const { Bad, str, int, isoDate, oneOf, today, toCsv } = require('../util');
const { promoteWaitlist } = require('../waitlist');

const name = 'attendance';
const LATE_HOURS = 24;

async function migrate(pool) {
  await pool.query(`CREATE TABLE IF NOT EXISTS signup_cancels (
    id serial PRIMARY KEY,
    shift_id int REFERENCES shifts(id) ON DELETE SET NULL,
    opp_id int REFERENCES opportunities(id) ON DELETE CASCADE,
    employee_id int NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
    shift_date date NOT NULL,
    shift_start time NOT NULL,
    guests int NOT NULL DEFAULT 0,
    signed_up_at timestamptz,
    cancelled_at timestamptz NOT NULL DEFAULT now(),
    hours_before numeric(8,1) NOT NULL,
    late boolean NOT NULL,
    reason text)`);
  await pool.query(`CREATE INDEX IF NOT EXISTS signup_cancels_emp ON signup_cancels(employee_id)`);
  await pool.query(`CREATE INDEX IF NOT EXISTS signup_cancels_date ON signup_cancels(shift_date)`);
  await pool.query(`CREATE TABLE IF NOT EXISTS shift_attendance (
    shift_id int NOT NULL REFERENCES shifts(id) ON DELETE CASCADE,
    employee_id int NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
    status text NOT NULL CHECK (status IN ('attended','no_show','excused')),
    note text,
    marked_by int REFERENCES employees(id),
    marked_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (shift_id, employee_id))`);
  // Records a cancellation whenever a sign-up for a shift that hasn't started is removed (by the employee or an admin).
  // Sign-ups removed with their whole shift or opportunity, sample data, and past shifts are not cancellations.
  await pool.query(`CREATE OR REPLACE FUNCTION cc_record_cancel() RETURNS trigger LANGUAGE plpgsql AS $f$
    DECLARE s record; starts timestamptz;
    BEGIN
      SELECT sh.id, sh.date, sh.start_time, sh.opp_id INTO s FROM shifts sh JOIN opportunities o ON o.id=sh.opp_id
       WHERE sh.id=OLD.shift_id AND NOT COALESCE(o.sample,false) AND o.status <> 'cancelled';
      IF NOT FOUND THEN RETURN OLD; END IF;
      starts := (s.date + s.start_time) AT TIME ZONE 'America/Chicago';
      IF starts <= now() THEN RETURN OLD; END IF;
      INSERT INTO signup_cancels (shift_id, opp_id, employee_id, shift_date, shift_start, guests, signed_up_at, hours_before, late)
      VALUES (s.id, s.opp_id, OLD.employee_id, s.date, s.start_time, COALESCE(jsonb_array_length(OLD.guests),0), OLD.created_at,
              round(extract(epoch from starts - now())/3600.0, 1), starts - now() < interval '${LATE_HOURS} hours');
      RETURN OLD;
    END $f$`);
  await pool.query(`DROP TRIGGER IF EXISTS signups_cancel_log ON signups`);
  await pool.query(`CREATE TRIGGER signups_cancel_log AFTER DELETE ON signups FOR EACH ROW EXECUTE FUNCTION cc_record_cancel()`);
}

const r = express.Router();
const signedIn = (req, res, next) => {
  if (!req.user) return res.status(401).json({ error: 'Please sign in.' });
  if (req.user.must_change) return res.status(403).json({ error: 'Please set a new password first.', mustChange: true });
  next();
};
const canMark = u => A.can(u, 'rosters.view') || A.can(u, 'kiosk.run');
const canReport = u => canMark(u) || A.can(u, 'reports.hours') || A.can(u, 'hours.approve');
const marker = (req, res, next) => signedIn(req, res, () => (canMark(req.user) ? next() : res.status(403).json({ error: "You don't have access to that." })));
const reporter = (req, res, next) => signedIn(req, res, () => (canReport(req.user) ? next() : res.status(403).json({ error: "You don't have access to that." })));
async function perms(user) { return canReport(user) ? ['attendance.report'] : []; }

// ---------- employees: cancel with an optional reason ----------
// What the cancel box needs: when the shift starts, and whether cancelling now counts as late.
r.get('/signups/:id/cancel-check', signedIn, async (req, res) => {
  const id = int(req.params.id, 'id', { min: 1 });
  const s = await one(`SELECT o.title, to_char(s.date,'YYYY-MM-DD') AS date, to_char(s.start_time,'HH24:MI') AS start,
      round(extract(epoch from ((s.date + s.start_time) AT TIME ZONE 'America/Chicago') - now())/3600.0, 1)::float AS hours_before
      FROM signups su JOIN shifts s ON s.id=su.shift_id JOIN opportunities o ON o.id=s.opp_id WHERE su.id=$1 AND su.employee_id=$2`, [id, req.user.id]);
  if (!s) throw new Bad('Sign-up not found.', 404);
  res.json({ ...s, late: s.hours_before < LATE_HOURS, lateHours: LATE_HOURS });
});
r.post('/signups/:id/cancel', signedIn, async (req, res) => {
  const id = int(req.params.id, 'id', { min: 1 });
  const reason = str(req.body?.reason, 'Reason', { max: 300, required: false });
  const s = await one(`SELECT su.id, s.date, s.opp_id FROM signups su JOIN shifts s ON s.id=su.shift_id WHERE su.id=$1 AND su.employee_id=$2`, [id, req.user.id]);
  if (!s) throw new Bad('Sign-up not found.', 404);
  if (s.date < today()) throw new Bad('That shift already happened.');
  const late = await tx(async c => {
    const shift = (await c.query('DELETE FROM signups WHERE id=$1 RETURNING shift_id, employee_id', [id])).rows[0];
    const rec = (await c.query(`UPDATE signup_cancels SET reason=$3 WHERE id=(SELECT max(id) FROM signup_cancels WHERE shift_id=$1 AND employee_id=$2) RETURNING late`,
      [shift.shift_id, shift.employee_id, reason])).rows[0];
    await audit(req.user.id, 'signup.cancel', `opp:${s.opp_id}`, { signup: id, late: !!(rec && rec.late), reason: !!reason }, c);
    await promoteWaitlist(c, shift.shift_id);
    return !!(rec && rec.late);
  });
  // A late cancellation tells the person who posted the event right away (app notification).
  if (late) {
    const o = await one(`SELECT o.created_by, o.title, e.first_name, e.last_name FROM opportunities o, employees e WHERE o.id=$1 AND e.id=$2`, [s.opp_id, req.user.id]);
    if (o && o.created_by && o.created_by !== req.user.id) {
      try { await require('../push').sendTo([o.created_by], { title: 'Late cancellation', body: `${o.first_name} ${o.last_name} cancelled ${o.title} (less than ${LATE_HOURS} hours before the shift).`, url: `/#/admin/roster/${s.opp_id}`, tag: 'cancel-' + id }); } catch (e) { console.error('attendance push:', e.message); }
    }
  }
  res.json({ ok: true, late });
});

// ---------- roster: mark past sign-ups ----------
async function oppInScope(user, id) {
  const o = await one('SELECT id, title, market_id FROM opportunities WHERE id=$1', [id]);
  if (!o) throw new Bad('Not found.', 404);
  const m = A.marketScope(user);
  if (m && Number(o.market_id) !== Number(m)) throw new Bad('That opportunity belongs to another market.', 403);
  return o;
}
r.get('/admin/opps/:id/attendance', marker, async (req, res) => {
  const id = int(req.params.id, 'id', { min: 1 });
  await oppInScope(req.user, id);
  const [people, cancels] = await Promise.all([
    many(`SELECT s.id AS shift_id, to_char(s.date,'YYYY-MM-DD') AS date, to_char(s.start_time,'HH24:MI') AS start, s.label,
            e.id AS employee_id, e.first_name, e.last_name, jsonb_array_length(su.guests) AS guests, a.status, a.note,
            EXISTS (SELECT 1 FROM hours h WHERE h.employee_id=e.id AND h.opp_id=s.opp_id AND h.date=s.date AND h.status <> 'rejected') AS checked_in
       FROM signups su JOIN shifts s ON s.id=su.shift_id JOIN employees e ON e.id=su.employee_id
       LEFT JOIN shift_attendance a ON a.shift_id=s.id AND a.employee_id=e.id
      WHERE s.opp_id=$1 AND (s.date + s.start_time) AT TIME ZONE 'America/Chicago' <= now()
      ORDER BY s.date DESC, s.start_time, e.last_name, e.first_name`, [id]),
    many(`SELECT c.id, to_char(c.shift_date,'YYYY-MM-DD') AS date, to_char(c.shift_start,'HH24:MI') AS start, c.cancelled_at, c.hours_before::float, c.late, c.reason, c.guests,
            e.first_name, e.last_name FROM signup_cancels c JOIN employees e ON e.id=c.employee_id WHERE c.opp_id=$1 ORDER BY c.cancelled_at DESC`, [id])
  ]);
  res.json({ people: people.map(p => ({ ...p, status: p.status || (p.checked_in ? 'attended' : null), auto: !p.status && p.checked_in })), cancels, lateHours: LATE_HOURS });
});
r.put('/admin/opps/:id/attendance', marker, async (req, res) => {
  const id = int(req.params.id, 'id', { min: 1 });
  await oppInScope(req.user, id);
  const shiftId = int(req.body?.shift_id, 'Shift', { min: 1 });
  const empId = int(req.body?.employee_id, 'Employee', { min: 1 });
  const status = req.body?.status ? oneOf(req.body.status, 'Status', ['attended', 'no_show', 'excused']) : null;
  const note = str(req.body?.note, 'Note', { max: 300, required: false });
  const su = await one(`SELECT 1 FROM signups su JOIN shifts s ON s.id=su.shift_id WHERE su.shift_id=$1 AND su.employee_id=$2 AND s.opp_id=$3
      AND (s.date + s.start_time) AT TIME ZONE 'America/Chicago' <= now()`, [shiftId, empId, id]);
  if (!su) throw new Bad('That person is not on a past shift of this opportunity.', 404);
  if (status) {
    await q(`INSERT INTO shift_attendance (shift_id, employee_id, status, note, marked_by) VALUES ($1,$2,$3,$4,$5)
      ON CONFLICT (shift_id, employee_id) DO UPDATE SET status=EXCLUDED.status, note=EXCLUDED.note, marked_by=EXCLUDED.marked_by, marked_at=now()`, [shiftId, empId, status, note, req.user.id]);
  } else {
    await q('DELETE FROM shift_attendance WHERE shift_id=$1 AND employee_id=$2', [shiftId, empId]);
  }
  await audit(req.user.id, 'attendance.mark', `opp:${id}`, { shift: shiftId, employee: empId, status });
  res.json({ ok: true });
});

// ---------- report ----------
async function report(user, { from, to, market }) {
  const scope = A.marketScope(user);
  const m = scope || market || null;
  const att = await many(`
    SELECT e.id, e.first_name, e.last_name, mk.name AS market, d.name AS department,
           COALESCE(a.status, CASE WHEN EXISTS (SELECT 1 FROM hours h WHERE h.employee_id=e.id AND h.opp_id=s.opp_id AND h.date=s.date AND h.status <> 'rejected') THEN 'attended' END, 'unmarked') AS st
      FROM signups su JOIN shifts s ON s.id=su.shift_id JOIN opportunities o ON o.id=s.opp_id JOIN employees e ON e.id=su.employee_id
      JOIN markets mk ON mk.id=e.market_id LEFT JOIN departments d ON d.id=e.department_id
      LEFT JOIN shift_attendance a ON a.shift_id=s.id AND a.employee_id=e.id
     WHERE s.date BETWEEN $1 AND $2 AND (s.date + s.start_time) AT TIME ZONE 'America/Chicago' <= now()
       AND o.otype <> 'social' AND NOT COALESCE(o.sample,false) AND ($3::int IS NULL OR e.market_id=$3)`, [from, to, m]);
  const can = await many(`
    SELECT e.id, e.first_name, e.last_name, mk.name AS market, d.name AS department, c.late
      FROM signup_cancels c JOIN employees e ON e.id=c.employee_id JOIN markets mk ON mk.id=e.market_id LEFT JOIN departments d ON d.id=e.department_id
     WHERE c.shift_date BETWEEN $1 AND $2 AND ($3::int IS NULL OR e.market_id=$3)`, [from, to, m]);
  const by = new Map();
  const row = x => { if (!by.has(x.id)) by.set(x.id, { id: x.id, name: `${x.first_name} ${x.last_name}`, market: x.market, department: x.department || '', signed: 0, attended: 0, no_show: 0, excused: 0, unmarked: 0, cancels: 0, late: 0 }); return by.get(x.id); };
  att.forEach(x => { const r0 = row(x); r0.signed++; r0[x.st]++; });
  can.forEach(x => { const r0 = row(x); r0.cancels++; if (x.late) r0.late++; });
  const people = [...by.values()].map(p => ({ ...p, showRate: p.attended + p.no_show ? Math.round((100 * p.attended) / (p.attended + p.no_show)) : null }))
    .sort((a, b) => (b.no_show - a.no_show) || (b.late - a.late) || (b.cancels - a.cancels) || a.name.localeCompare(b.name));
  const tot = people.reduce((t, p) => { ['signed', 'attended', 'no_show', 'excused', 'unmarked', 'cancels', 'late'].forEach(k => { t[k] += p[k]; }); return t; },
    { signed: 0, attended: 0, no_show: 0, excused: 0, unmarked: 0, cancels: 0, late: 0 });
  tot.showRate = tot.attended + tot.no_show ? Math.round((100 * tot.attended) / (tot.attended + tot.no_show)) : null;
  return { totals: tot, people };
}
r.get('/admin/attendance', reporter, async (req, res) => {
  const y = today().slice(0, 4);
  const from = isoDate(req.query.from || `${y}-01-01`, 'From');
  const to = isoDate(req.query.to || today(), 'To');
  const market = req.query.market ? int(req.query.market, 'Market', { min: 1 }) : null;
  const out = await report(req.user, { from, to, market });
  if (req.query.format === 'csv') {
    res.type('text/csv').attachment(`attendance-${from}-to-${to}.csv`);
    return res.send(toCsv(['Employee', 'Market', 'Department', 'Past sign-ups', 'Attended', 'No-shows', 'Excused', 'Not marked', 'Show rate %', 'Cancellations', `Late (within ${LATE_HOURS} hrs)`],
      out.people.map(p => [p.name, p.market, p.department, p.signed, p.attended, p.no_show, p.excused, p.unmarked, p.showRate == null ? '' : p.showRate, p.cancels, p.late])));
  }
  res.json({ from, to, lateHours: LATE_HOURS, scoped: !!A.marketScope(req.user), ...out });
});

module.exports = { name, migrate, router: r, perms, LATE_HOURS };
