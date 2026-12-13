'use strict';
// When the app may send texts, app notifications and emails (Eddie, Dec 13 2026):
//   - Business hours only: 8:00 AM to 5:00 PM Central, Monday to Friday.
//   - Never on Federal Reserve holidays (computed below), plus any extra closed dates an admin adds.
//   - Reminders that would land outside that window go out on the business day before (3:00 PM).
//   - The one exception: day-of updates for an event, sent by its organizer to that event's sign-ups.
// Messages are only for events people signed up for and program news, never work.
// SEND_WINDOW=off is for the automated tests only.
const TZ = 'America/Chicago';
const OPEN_HM = '08:00', CLOSE_HM = '17:00', FALLBACK_HM = '15:00';

const pad = n => String(n).padStart(2, '0');
const ymd = (y, m, d) => `${y}-${pad(m)}-${pad(d)}`;
// nth weekday (0=Sun) of a month; n = -1 for the last one.
function nthWeekday(y, m, wd, n) {
  if (n > 0) { const first = new Date(Date.UTC(y, m - 1, 1)).getUTCDay(); return 1 + ((wd - first + 7) % 7) + (n - 1) * 7; }
  const lastDay = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const last = new Date(Date.UTC(y, m - 1, lastDay)).getUTCDay();
  return lastDay - ((last - wd + 7) % 7);
}
// Federal Reserve holidays. A fixed-date holiday on Sunday is observed Monday; on Saturday the Fed stays open
// (no Friday closure). Source: Federal Reserve Financial Services holiday schedule (frbservices.org).
function fedHolidays(y) {
  const fixed = [[1, 1, "New Year's Day"], [6, 19, 'Juneteenth'], [7, 4, 'Independence Day'], [11, 11, 'Veterans Day'], [12, 25, 'Christmas Day']];
  const out = [];
  for (const [m, d, name] of fixed) {
    const wd = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
    if (wd === 0) out.push({ date: ymd(y, m, d + 1), name: name + ' (observed)' });
    else if (wd !== 6) out.push({ date: ymd(y, m, d), name });
  }
  out.push({ date: ymd(y, 1, nthWeekday(y, 1, 1, 3)), name: 'Martin Luther King Jr. Day' });
  out.push({ date: ymd(y, 2, nthWeekday(y, 2, 1, 3)), name: "Washington's Birthday" });
  out.push({ date: ymd(y, 5, nthWeekday(y, 5, 1, -1)), name: 'Memorial Day' });
  out.push({ date: ymd(y, 9, nthWeekday(y, 9, 1, 1)), name: 'Labor Day' });
  out.push({ date: ymd(y, 10, nthWeekday(y, 10, 1, 2)), name: 'Columbus Day' });
  out.push({ date: ymd(y, 11, nthWeekday(y, 11, 4, 4)), name: 'Thanksgiving Day' });
  return out.sort((a, b) => a.date.localeCompare(b.date));
}

// Extra closed dates an admin added (settings key send_closed_dates: ["2026-12-24", ...]). Cached for a minute.
let extra = { at: 0, list: [] };
async function loadExtra() {
  if (Date.now() - extra.at < 60000) return extra.list;
  try {
    const { setting } = require('./db');
    const v = await setting('send_closed_dates', []);
    extra = { at: Date.now(), list: Array.isArray(v) ? v.filter(x => /^\d{4}-\d{2}-\d{2}$/.test(x)) : [] };
  } catch (e) { extra = { at: Date.now(), list: [] }; }
  return extra.list;
}
function setExtra(list) { extra = { at: Date.now(), list: list || [] }; }

// Central date, weekday and HH:MM of an instant.
function central(d) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', weekday: 'short', hourCycle: 'h23' })
    .formatToParts(d).map(x => [x.type, x.value]));
  return { date: `${p.year}-${p.month}-${p.day}`, hm: `${p.hour}:${p.minute}`, wd: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(p.weekday), year: Number(p.year) };
}
// The instant for a Central date and HH:MM (handles daylight saving time).
function at(date, hm) {
  const [y, m, d] = date.split('-').map(Number); const [h, mi] = hm.split(':').map(Number);
  let t = Date.UTC(y, m - 1, d, h + 6, mi); // CST guess, then correct
  for (let i = 0; i < 2; i++) {
    const c = central(new Date(t));
    const diff = (Date.UTC(y, m - 1, d, h, mi) - Date.UTC(...c.date.split('-').map((x, j) => (j === 1 ? Number(x) - 1 : Number(x))), ...c.hm.split(':').map(Number)));
    t += diff;
  }
  return new Date(t);
}
function addDays(date, n) { const [y, m, d] = date.split('-').map(Number); const t = new Date(Date.UTC(y, m - 1, d + n)); return ymd(t.getUTCFullYear(), t.getUTCMonth() + 1, t.getUTCDate()); }

function isBusinessDay(date, extraList = extra.list) {
  const wd = new Date(date + 'T12:00:00Z').getUTCDay();
  if (wd === 0 || wd === 6) return false;
  const y = Number(date.slice(0, 4));
  if (fedHolidays(y).some(h => h.date === date)) return false;
  return !extraList.includes(date);
}
function off() { return process.env.SEND_WINDOW === 'off'; }
function isOpen(d = new Date(), extraList = extra.list) {
  if (off()) return true;
  const c = central(d);
  return isBusinessDay(c.date, extraList) && c.hm >= OPEN_HM && c.hm < CLOSE_HM;
}
// The next moment the window opens (now, if it's open).
function nextOpen(d = new Date(), extraList = extra.list) {
  if (isOpen(d, extraList)) return d;
  const c = central(d);
  let date = c.date;
  if (isBusinessDay(date, extraList) && c.hm < OPEN_HM) return at(date, OPEN_HM);
  for (let i = 0; i < 30; i++) { date = addDays(date, 1); if (isBusinessDay(date, extraList)) return at(date, OPEN_HM); }
  return at(addDays(c.date, 1), OPEN_HM);
}
// When to send a reminder for something starting at `start`, ideally `hoursBefore` earlier.
// Outside the window, it moves back to the business day before (3:00 PM), never after the start.
function reminderAt(start, hoursBefore = 24, extraList = extra.list) {
  const ideal = new Date(start.getTime() - hoursBefore * 3600000);
  if (off() || isOpen(ideal, extraList)) return ideal;
  const c = central(ideal);
  // Same business day, but after 5 PM: send at 3 PM that day.
  if (isBusinessDay(c.date, extraList) && c.hm >= CLOSE_HM) return at(c.date, FALLBACK_HM);
  let date = c.date;
  for (let i = 0; i < 30; i++) { date = addDays(date, -1); if (isBusinessDay(date, extraList)) return at(date, FALLBACK_HM); }
  return ideal;
}

module.exports = { TZ, OPEN_HM, CLOSE_HM, FALLBACK_HM, fedHolidays, isBusinessDay, isOpen, nextOpen, reminderAt, central, at, addDays, loadExtra, setExtra };
