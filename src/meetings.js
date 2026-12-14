'use strict';
// Culture Committee standing meeting (Eddie, Dec 12 2026): first Wednesday of every month, 10th floor
// conference room. One series row holds the usual day, time and room. A change row for one date
// (moved, new time or room, notes, or cancelled) overrides just that date; the rest of the series stays the same.
// Same "nth weekday of the month" rule the opportunity repeats use in the preview ("Monthly on the 1st Wednesday").

const ORD = ['1st', '2nd', '3rd', '4th', '5th'];
const WD = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

const iso = d => d.toISOString().slice(0, 10);
const pad = n => String(n).padStart(2, '0');

// The nth weekday of a month (n = 1..5, or -1 for the last one). Month is 0-based. Returns YYYY-MM-DD or null.
function nthWeekday(y, m, n, wd) {
  if (n === -1) {
    const last = new Date(Date.UTC(y, m + 1, 0));
    last.setUTCDate(last.getUTCDate() - ((last.getUTCDay() - wd + 7) % 7));
    return iso(last);
  }
  const first = new Date(Date.UTC(y, m, 1));
  const day = 1 + ((wd - first.getUTCDay() + 7) % 7) + (n - 1) * 7;
  const d = new Date(Date.UTC(y, m, day));
  return d.getUTCMonth() === ((m % 12) + 12) % 12 ? iso(d) : null;  // e.g. no 5th Wednesday this month
}

// Plain-English rule, e.g. "First Wednesday of every month".
function ruleLabel(s) {
  const nth = s.nth === -1 ? 'Last' : ['First', 'Second', 'Third', 'Fourth', 'Fifth'][s.nth - 1];
  return `${nth} ${WD[s.weekday]} of every month`;
}

// Series dates in month order, from the month of `from` on, never before the series start or after its end.
function seriesDates(s, from, months) {
  const out = [];
  const start = String(s.starts_on).slice(0, 10), end = s.ends_on ? String(s.ends_on).slice(0, 10) : null;
  const base = from > start ? from : start;
  let y = Number(base.slice(0, 4)), m = Number(base.slice(5, 7)) - 1;
  for (let i = 0; i < months; i++, m++) {
    const d = nthWeekday(y + Math.floor(m / 12), m % 12, s.nth, s.weekday);
    if (!d || d < start) continue;
    if (end && d > end) break;
    out.push(d);
  }
  return out;
}

const hm = t => (t ? String(t).slice(0, 5) : null);

// Upcoming meetings: series dates with their one-date changes applied. `changes` is keyed by original date.
// A moved meeting still belongs to its original date (that's how the change is found and undone),
// so a meeting moved back into the past drops off, and one moved forward stays listed.
function upcoming(s, changes, { from, months = 12, includePast = false } = {}) {
  const byDate = new Map(changes.map(c => [String(c.series_date).slice(0, 10), c]));
  // Start a month early so a meeting moved later from last month still shows.
  const back = new Date(from + 'T12:00:00Z'); back.setUTCMonth(back.getUTCMonth() - 1, 1);
  return seriesDates(s, iso(back), months + 1).map(d => {
    const c = byDate.get(d);
    const m = {
      series_date: d, date: d, start: hm(s.start_time), end: hm(s.end_time), location: s.location, notes: s.notes || '',
      status: 'scheduled', changed: false, change_note: ''
    };
    if (c) {
      m.changed = true;
      m.change_note = c.reason || '';
      if (c.cancelled) m.status = 'cancelled';
      else {
        if (c.new_date) m.date = String(c.new_date).slice(0, 10);
        if (c.start_time) m.start = hm(c.start_time);
        if (c.end_time) m.end = hm(c.end_time);
        if (c.location) m.location = c.location;
        if (c.notes != null && c.notes !== '') m.notes = c.notes;
        m.status = 'changed';
      }
    }
    return m;
  }).filter(m => includePast || m.date >= from).sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0)).slice(0, months);
}

// The next meeting that is still on (cancelled dates skipped).
const nextMeeting = (s, changes, from) => upcoming(s, changes, { from, months: 14 }).find(m => m.status !== 'cancelled') || null;

module.exports = { nthWeekday, seriesDates, upcoming, nextMeeting, ruleLabel, ORD, WD, pad };
