'use strict';
// Culture Committee report card, live from the preview's Committee hub "Report card" tab (mockup v89).
// Rules (CNB Culture Committee Guide rev. Jan 2026, Article VI; Eddie Nov 15 and Dec 13 2026):
//   - Each month a member needs 6 volunteer hours, at least 4 of them outside banking hours (Mon-Fri 8 AM-5 PM),
//     and to attend the monthly committee meeting. In a limited-opportunity month, 4 hours meets it.
//   - Hours count once they're approved in Community Connection (the hours table; event attendance and board
//     service are not volunteer hours).
//   - Who sees what (Eddie, Dec 13 2026): Administrators (Eddie is the liaison) see every member's card and mark
//     meeting attendance. Each member sees only their own card. Members never see each other's hours.
//   - Status per month: On track / Meets (limited month) / Missed; the current month shows On pace /
//     Getting there / Behind instead of Missed. The liaison (Administrators) isn't a member and has no card.
//     Excused absences count as attended. A past meeting nobody
//     has marked yet doesn't count against anyone ("Not marked").
const express = require('express');
const { q, one, many, audit, setting } = require('../db');
const { Bad, int, isoDate, oneOf, today } = require('../util');
const P = require('../points');

const name = 'ccreport';
const NEED = { hours: 6, outside: 4, limited: 4 };

async function migrate(pool) {
  await pool.query(`CREATE TABLE IF NOT EXISTS cc_meeting_attendance (
    meeting_date date NOT NULL,
    employee_id int NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
    status text NOT NULL CHECK (status IN ('present','absent','excused')),
    marked_by int REFERENCES employees(id),
    marked_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (meeting_date, employee_id))`);
}

const isAdmin = u => (u?.roles || []).includes('admin');
async function isMember(id) { const e = await one('SELECT culture_committee, active FROM employees WHERE id=$1', [id]); return !!(e && e.active && e.culture_committee); }
async function perms(user) {
  const out = [];
  if (isAdmin(user)) out.push('ccreport.all');
  if (await isMember(user.id)) out.push('ccreport.self');
  return out;
}

const r = express.Router();
const signedIn = (req, res, next) => {
  if (!req.user) return res.status(401).json({ error: 'Please sign in.' });
  if (req.user.must_change) return res.status(403).json({ error: 'Please set a new password first.', mustChange: true });
  next();
};
const adminOnly = (req, res, next) => signedIn(req, res, () => (isAdmin(req.user) ? next() : res.status(403).json({ error: "You don't have access to that." })));

// Committee meetings held (or due) in a year: the standing series with one-date changes; cancelled dates left out.
async function meetingsIn(year) {
  let M; try { M = require('../meetings'); } catch { return []; }
  const s = await one('SELECT * FROM committee_meeting_series ORDER BY id LIMIT 1').catch(() => null);
  if (!s) return [];
  const ch = await many('SELECT * FROM committee_meeting_changes WHERE series_id=$1', [s.id]);
  return M.upcoming(s, ch, { from: `${year}-01-01`, months: 13, includePast: true })
    .filter(m => m.status !== 'cancelled' && m.date.startsWith(String(year)))
    .map(m => ({ date: m.date, series_date: m.series_date, start: m.start, location: m.location }));
}

function status(x, month, cur, limited) {
  const met = x.meeting !== 'absent';
  if (x.h >= NEED.hours && x.o >= NEED.outside && met) return ['On track', 'ok'];
  if (limited && x.h >= NEED.limited && met) return ['Meets (limited month)', 'ok'];
  if (month === cur.slice(0, 7)) {
    const dim = new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0)).getUTCDate();
    const f = Number(cur.slice(8, 10)) / dim;
    const goal = (limited ? NEED.limited : NEED.hours) * f;
    return x.h >= goal ? ['On pace', 'ok'] : x.h >= goal * 0.5 ? ['Getting there', 'warn'] : ['Behind', 'bad'];
  }
  return ['Missed', 'bad'];
}

// Report cards for `ids` (null = every active committee member) for one year.
async function cards(year, ids) {
  const cur = today();
  const lastMonth = String(year) === cur.slice(0, 4) ? Number(cur.slice(5, 7)) : String(year) < cur.slice(0, 4) ? 12 : 0;
  const months = Array.from({ length: lastMonth }, (_, i) => `${year}-${String(i + 1).padStart(2, '0')}`);
  const people = await many(`SELECT e.id, e.first_name, e.last_name, COALESCE(d.name,'') AS dept, COALESCE(m.name,'') AS market
      FROM employees e LEFT JOIN departments d ON d.id=e.department_id LEFT JOIN markets m ON m.id=e.market_id
     WHERE e.active AND e.culture_committee AND NOT ('admin' = ANY(e.roles)) AND ($1::int[] IS NULL OR e.id = ANY($1::int[])) ORDER BY e.first_name, e.last_name`, [ids]);
  const pids = people.map(p => p.id);
  const hrs = pids.length ? await many(
    `SELECT h.employee_id, to_char(h.date,'YYYY-MM-DD') AS date, h.minutes,
            to_char(COALESCE(h.start_time, (h.check_in AT TIME ZONE 'America/Chicago')::time, s.start_time),'HH24:MI') AS start,
            to_char(COALESCE(h.end_time, (h.check_out AT TIME ZONE 'America/Chicago')::time, s.end_time),'HH24:MI') AS "end"
       FROM hours h LEFT JOIN shifts s ON s.id=h.shift_id
      WHERE h.status='approved' AND h.date BETWEEN $1::date AND $2::date AND h.employee_id = ANY($3::int[])`, [`${year}-01-01`, `${year}-12-31`, pids]) : [];
  const meets = await meetingsIn(year);
  const att = pids.length ? await many(`SELECT to_char(meeting_date,'YYYY-MM-DD') AS d, employee_id, status FROM cc_meeting_attendance
      WHERE meeting_date BETWEEN $1::date AND $2::date AND employee_id = ANY($3::int[])`, [`${year}-01-01`, `${year}-12-31`, pids]) : [];
  const lim = await setting('cc_limited_months', []);
  const limited = new Set(Array.isArray(lim) ? lim : []);
  const out = people.map(p => {
    const rows = months.map(mo => {
      let h = 0, o = 0;
      for (const x of hrs) if (x.employee_id === p.id && x.date.startsWith(mo)) { h += x.minutes; o += P.volunteer(x).after; }
      const mt = meets.find(m => m.date.startsWith(mo));
      let meeting = 'none';
      if (mt) {
        const a = att.find(z => z.employee_id === p.id && z.d === mt.date);
        meeting = a ? a.status : mt.date > cur ? 'upcoming' : 'unmarked';
      }
      const x = { month: mo, h: Math.round(h / 6) / 10, o: Math.round(o / 6) / 10, meeting, meeting_date: mt ? mt.date : null, limited: limited.has(mo) };
      const [label, tone] = status(x, mo, cur, x.limited);
      return { ...x, status: label, tone };
    });
    return { id: p.id, name: `${p.first_name} ${p.last_name}`, dept: p.dept, market: p.market, months: rows };
  });
  return { year: Number(year), months, meetings: meets, cards: out, limited: [...limited], need: NEED, today: cur };
}

r.get('/cc/report', signedIn, async (req, res) => {
  const year = int(req.query.year || today().slice(0, 4), 'Year', { min: 2025, max: 2100 });
  if (isAdmin(req.user)) return res.json({ ...(await cards(year, null)), all: true });
  if (!(await isMember(req.user.id))) throw new Bad('Report cards are for Culture Committee members.', 403);
  res.json({ ...(await cards(year, [req.user.id])), all: false });
});

// Meeting attendance: one meeting date, every member's status. Administrators only.
r.get('/cc/report/attendance', adminOnly, async (req, res) => {
  const date = isoDate(req.query.date, 'Meeting date');
  const rows = await many(`SELECT e.id, e.first_name || ' ' || e.last_name AS name, COALESCE(d.name,'') AS dept, a.status
      FROM employees e LEFT JOIN departments d ON d.id=e.department_id LEFT JOIN cc_meeting_attendance a ON a.employee_id=e.id AND a.meeting_date=$1
     WHERE e.active AND e.culture_committee AND NOT ('admin' = ANY(e.roles)) ORDER BY e.first_name, e.last_name`, [date]);
  res.json({ date, people: rows });
});
r.put('/cc/report/attendance', adminOnly, async (req, res) => {
  const b = req.body || {};
  const date = isoDate(b.date, 'Meeting date');
  if (date > today()) throw new Bad('Mark attendance on or after the meeting day.');
  const meets = await meetingsIn(Number(date.slice(0, 4)));
  if (!meets.some(m => m.date === date)) throw new Bad('There was no committee meeting that day.');
  const list = Array.isArray(b.people) ? b.people : [{ employee_id: b.employee_id, status: b.status }];
  let n = 0;
  for (const x of list.slice(0, 200)) {
    const id = int(x.employee_id, 'Member', { min: 1 });
    const st = oneOf(x.status, 'Attendance', ['present', 'absent', 'excused', 'clear']);
    if (!(await isMember(id))) throw new Bad('That person is not on the Culture Committee.');
    if (st === 'clear') await q('DELETE FROM cc_meeting_attendance WHERE meeting_date=$1 AND employee_id=$2', [date, id]);
    else await q(`INSERT INTO cc_meeting_attendance (meeting_date, employee_id, status, marked_by) VALUES ($1,$2,$3,$4)
      ON CONFLICT (meeting_date, employee_id) DO UPDATE SET status=EXCLUDED.status, marked_by=EXCLUDED.marked_by, marked_at=now()`, [date, id, st, req.user.id]);
    n++;
  }
  await audit(req.user.id, 'cc.attendance', `cc_meeting:${date}`, { people: n });
  res.json({ ok: true, people: n });
});
// Limited-opportunity month: 4 hours meets the requirement.
r.put('/cc/report/limited', adminOnly, async (req, res) => {
  const b = req.body || {};
  const month = String(b.month || '');
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) throw new Bad('Month is not valid.');
  const cur = await setting('cc_limited_months', []);
  const set = new Set(Array.isArray(cur) ? cur : []);
  if (b.on) set.add(month); else set.delete(month);
  await q(`INSERT INTO settings (key, value) VALUES ('cc_limited_months', $1) ON CONFLICT (key) DO UPDATE SET value=EXCLUDED.value`, [JSON.stringify([...set].sort())]);
  await audit(req.user.id, 'cc.limited_month', `month:${month}`, { on: !!b.on });
  res.json({ ok: true, limited: [...set].sort() });
});

module.exports = { name, migrate, router: r, perms, status, cards, NEED };
