'use strict';
// Points: what each tracked hour earns (Eddie's rules, Nov 15 2026; same as the preview's "How you earn").
//   Volunteer hour after work hours ........ 1 pt / hour
//   Volunteer hour during work hours ....... 0.75 pt / hour   (work hours = Mon-Fri 8:00 AM - 5:00 PM)
//     (the two rates above are for nonprofit opportunities posted in the app: kiosk check-in or added by an admin)
//   Volunteering logged on your own ......... 0.5 pt / hour, any time of day (Eddie, Dec 13 2026)
//   CNB event (internal volunteering) ...... 0.5 pt / hour, any time of day (Eddie, Dec 13 2026; never in impact $)
//   Evening dinner or event ................ 0.5 pt / hour x a flat 90 minutes = 0.75 pt each time
//   Luncheon ............................... 0.25 pt / hour x a flat 90 minutes = 0.38 pt each time
//   Off-the-clock event .................... event rate (0.5 x 90 minutes) or none: admin setting
//     Events count a flat credit however long they run (Eddie, Dec 13 2026: they already get free food and drinks,
//     and nobody has to log hours). Credit comes only from confirmed attendance (ticket check-in or an admin marking it).
//     The 90 minutes is an admin setting (points_event_minutes).
//   Board service .......................... 0.5 pt / hour, any time of day (Eddie, Dec 13 2026) or none: admin setting
// Points are worked out from the hours every time, so a fixed entry or a rule change shows up everywhere at once.
// No tracked hours, no points. Rejected or pending hours earn nothing until approved.
const { many, setting } = require('./db');

const RATE = { after: 1, work: 0.75, evening: 0.5, luncheon: 0.25, board: 0.5, self: 0.5, cnb: 0.5 };
const EVENT_CREDIT_MIN = 90;
const WORK_START = 8 * 60, WORK_END = 17 * 60;
const KIND_LABEL = { evening: 'Evening dinner or event', luncheon: 'Luncheon', social: 'Off-the-clock event', board: 'Board service' };

const round2 = n => Math.round(n * 100) / 100;
const toMin = t => { if (!t) return null; const [h, m] = String(t).split(':').map(Number); return Number.isFinite(h) ? h * 60 + (m || 0) : null; };
const weekday = iso => { const d = new Date(String(iso).slice(0, 10) + 'T12:00:00Z').getUTCDay(); return d >= 1 && d <= 5; };
const fmtH = m => String(round2(m / 60));

// One approved volunteer entry -> { work, after, points, when }.
function volunteer({ date, minutes, start, end }) {
  const a = toMin(start), b = toMin(end);
  let workMin;
  let when;
  if (a != null && b != null && b > a) {
    const overlap = weekday(date) ? Math.max(0, Math.min(b, WORK_END) - Math.max(a, WORK_START)) : 0;
    workMin = Math.round(minutes * (overlap / (b - a)));
  } else if (!weekday(date)) {
    workMin = 0;
  } else {
    // A weekday with no start or end time on record: counted at the work-hours rate. Upload start and end times to split it.
    workMin = minutes;
    when = 'Weekday, time not recorded';
  }
  const afterMin = minutes - workMin;
  if (!when) when = !workMin ? 'After work hours' : !afterMin ? 'During work hours' : `${fmtH(workMin)} hr work, ${fmtH(afterMin)} hr after`;
  return { work: workMin, after: afterMin, points: round2(workMin / 60 * RATE.work + afterMin / 60 * RATE.after), when };
}

// Self-logged volunteering and CNB (internal) events earn a flat rate instead of the after/during split.
// Time added for a CNB opportunity they signed up for but didn't check into ("Add my time", src/modules/selfcheck.js)
// keeps the normal rate once approved; only volunteering logged on their own is flat.
function flatRate({ otype, source, opp_id }) { return otype === 'bank' ? RATE.cnb : source === 'self' && !opp_id ? RATE.self : null; }
function hoursLine(h) { const p = volunteer(h); const r = flatRate(h); return r == null ? p : { ...p, points: round2(h.minutes / 60 * r) }; }

// One event attendance -> { counted, points, when }.
function event({ minutes, kind }, socialRate, creditMin = EVENT_CREDIT_MIN) {
  const rate = kind === 'luncheon' ? RATE.luncheon : kind === 'social' ? socialRate : RATE.evening;
  const counted = minutes > 0 ? creditMin : 0;
  return { counted, points: round2(counted / 60 * rate), when: KIND_LABEL[kind] || 'Event', rate };
}

async function eventMinutes() { const n = Number(await setting('points_event_minutes', EVENT_CREDIT_MIN)); return Number.isFinite(n) && n > 0 ? n : EVENT_CREDIT_MIN; }
async function socialRate() { return (await setting('points_social', 'event')) === 'none' ? 0 : RATE.evening; }
// Board service earns a flat 0.5 pt / hour (lower than hands-on volunteering, no work/after split) unless an admin turns it off.
async function boardEarns() { return (await setting('points_board', 'volunteer')) !== 'none'; }
function board(h, earns) { const p = volunteer(h); return { ...p, points: earns ? round2(h.minutes / 60 * RATE.board) : 0 }; }

// Feature modules can add their own points lines (for example Training: points for passing a lesson).
// A source is async ({ ids, from, to }) => [line] with the same shape as the lines below and its own kind.
const SOURCES = [];
function addSource(fn, rule) { if (rule) fn.rule = rule; SOURCES.push(fn); }

// Every points line for the given people (or everyone) in a date range. Newest first.
async function ledger({ employeeIds = null, from = '1900-01-01', to = '2999-12-31' } = {}) {
  const ids = employeeIds ? employeeIds.map(Number) : null;
  const vol = await many(
    `SELECT h.id, h.employee_id, to_char(h.date,'YYYY-MM-DD') AS date, h.minutes, h.otype, h.source, h.opp_id,
            COALESCE(o.title, h.org_name, 'Volunteering') AS what, n.name AS org,
            to_char(COALESCE(h.start_time, (h.check_in AT TIME ZONE 'America/Chicago')::time, s.start_time),'HH24:MI') AS start,
            to_char(COALESCE(h.end_time, (h.check_out AT TIME ZONE 'America/Chicago')::time, s.end_time),'HH24:MI') AS "end"
       FROM hours h LEFT JOIN shifts s ON s.id=h.shift_id LEFT JOIN opportunities o ON o.id=h.opp_id LEFT JOIN nonprofits n ON n.id=o.nonprofit_id
      WHERE h.status='approved' AND h.date BETWEEN $1 AND $2 AND ($3::int[] IS NULL OR h.employee_id = ANY($3::int[]))`, [from, to, ids]);
  const ev = await many(
    `SELECT x.id, x.employee_id, to_char(x.date,'YYYY-MM-DD') AS date, x.minutes, x.kind,
            COALESCE(o.title, x.event_name, 'Event') AS what, x.org_name AS org
       FROM event_hours x LEFT JOIN opportunities o ON o.id=x.opp_id
      WHERE x.date BETWEEN $1 AND $2 AND ($3::int[] IS NULL OR x.employee_id = ANY($3::int[]))`, [from, to, ids]);
  const bh = await many(
    `SELECT b.id, b.employee_id, to_char(b.date,'YYYY-MM-DD') AS date, b.minutes, COALESCE(b.org_name, 'Board service') AS what,
            to_char(b.start_time,'HH24:MI') AS start, to_char(b.end_time,'HH24:MI') AS "end"
       FROM board_hours b WHERE b.status='approved' AND b.date BETWEEN $1 AND $2 AND ($3::int[] IS NULL OR b.employee_id = ANY($3::int[]))`, [from, to, ids]);
  const sr = await socialRate();
  const em = await eventMinutes();
  const be = await boardEarns();
  const SRC = { kiosk: 'Kiosk check-in', self: 'Self-reported, approved', admin: 'Added by admin' };
  const lines = [
    ...vol.map(h => { const p = hoursLine(h); return { key: 'h' + h.id, employee_id: h.employee_id, date: h.date, what: h.what, org: h.org, kind: h.otype === 'bank' ? 'bank' : 'volunteer', hours: round2(h.minutes / 60), counted: round2(h.minutes / 60), when: p.when, points: p.points, src: SRC[h.source] || '' }; }),
    ...bh.map(b => { const p = board(b, be); return { key: 'b' + b.id, employee_id: b.employee_id, date: b.date, what: b.what, org: null, kind: 'board', hours: round2(b.minutes / 60), counted: round2(b.minutes / 60), when: 'Board service, ' + p.when.charAt(0).toLowerCase() + p.when.slice(1), points: p.points, src: 'Board service' }; }),
    ...ev.map(x => { const p = event(x, sr, em); return { key: 'e' + x.id, employee_id: x.employee_id, date: x.date, what: x.what, org: x.org, kind: x.kind, hours: round2(x.minutes / 60), counted: round2(p.counted / 60), when: p.when, points: p.points, src: 'Event attendance' }; })
  ];
  for (const src of SOURCES) lines.push(...(await src({ ids, from, to })));
  lines.sort((a, b) => b.date.localeCompare(a.date) || a.key.localeCompare(b.key));
  return lines;
}

// Totals per person: { [employee_id]: { points, volunteer, events, work, after, lines } }.
function totals(lines) {
  const out = {};
  for (const l of lines) {
    const t = out[l.employee_id] || (out[l.employee_id] = { points: 0, volunteerPoints: 0, eventPoints: 0, boardPoints: 0, trainingPoints: 0, noshowPoints: 0, volunteerHours: 0, eventHours: 0, boardHours: 0, lines: 0 });
    t.points += l.points; t.lines++;
    if (l.kind === 'volunteer' || l.kind === 'bank') { t.volunteerPoints += l.points; t.volunteerHours += l.hours; } else if (l.kind === 'board') { t.boardPoints += l.points; t.boardHours += l.hours; } else if (l.kind === 'training') { t.trainingPoints += l.points; } else if (l.kind === 'noshow') { t.noshowPoints += l.points; } else { t.eventPoints += l.points; t.eventHours += l.hours; }
  }
  for (const t of Object.values(out)) for (const k of ['points', 'volunteerPoints', 'eventPoints', 'boardPoints', 'trainingPoints', 'noshowPoints', 'volunteerHours', 'eventHours', 'boardHours']) t[k] = round2(t[k]);
  return out;
}

async function rules() {
  const sr = await socialRate();
  const em = await eventMinutes();
  const be = await boardEarns();
  const each = r => `${round2(r * em / 60)} pt each time`;
  const mins = `${em} minutes counted, however long it runs`;
  return [
    ['Volunteer hour at a nonprofit event in the app, after work hours', '1 pt / hour'],
    ['Volunteer hour at a nonprofit event in the app, during work hours', '0.75 pt / hour'],
    ['Volunteering you log on your own', '0.5 pt / hour'],
    ['CNB event (internal volunteering, not in impact $)', '0.5 pt / hour'],
    [`Evening dinner or event (${mins})`, each(RATE.evening)],
    [`Luncheon (${mins})`, each(RATE.luncheon)],
    ['Off-the-clock event' + (sr ? ` (${mins})` : ''), sr ? each(sr) : 'No points'],
    ['Board service', be ? '0.5 pt / hour' : 'No points'],
    ...SOURCES.filter(f => f.rule).map(f => f.rule)
  ];
}

module.exports = { addSource, RATE, EVENT_CREDIT_MIN, eventMinutes, volunteer, hoursLine, flatRate, event, board, ledger, totals, rules, socialRate, boardEarns, round2, KIND_LABEL };
