'use strict';
// Culture Committee standing meeting. Mounted at /api/committee.
// Committee members (roster flag), the Culture Committee role and Administrators can see it.
// Culture Committee role and Administrators can change or cancel one date, or edit the usual day, time and room.
const express = require('express');
const { q, one, many, audit } = require('../db');
const A = require('../auth');
const { Bad, str, isoDate, hhmm, bool, today } = require('../util');
const M = require('../meetings');

const r = express.Router();

async function isMember(user) {
  if (!user) return false;
  if (A.can(user, 'meetings.manage')) return true;
  const e = await one('SELECT culture_committee FROM employees WHERE id=$1', [user.id]);
  return !!(e && e.culture_committee);
}
async function memberOnly(req, res, next) {
  if (!req.user) return res.status(401).json({ error: 'Please sign in.' });
  if (req.user.must_change) return res.status(403).json({ error: 'Please set a new password first.', mustChange: true });
  if (!(await isMember(req.user))) return res.status(403).json({ error: 'This is for Culture Committee members.' });
  next();
}
const manage = A.requirePerm('meetings.manage');

const series = () => one(`SELECT s.*, u.first_name || ' ' || u.last_name AS updated_by_name FROM committee_meeting_series s
  LEFT JOIN employees u ON u.id=s.updated_by ORDER BY s.id LIMIT 1`);
const changes = id => many('SELECT * FROM committee_meeting_changes WHERE series_id=$1', [id]);
const hm = t => String(t).slice(0, 5);
const shape = s => ({ id: s.id, title: s.title, nth: s.nth, weekday: s.weekday, rule: M.ruleLabel(s), start: hm(s.start_time), end: hm(s.end_time),
  time_confirmed: s.time_confirmed, location: s.location, notes: s.notes, starts_on: String(s.starts_on).slice(0, 10),
  updated_by: s.updated_by_name || null, updated_at: s.updated_at });

// Used by Home: the next meeting that's still on, or null.
async function nextFor(user) {
  if (!(await isMember(user))) return null;
  const s = await series(); if (!s) return null;
  const m = M.nextMeeting(s, await changes(s.id), today());
  return m && { ...m, title: s.title, time_confirmed: s.time_confirmed };
}

r.get('/meetings', memberOnly, async (req, res) => {
  const s = await series();
  if (!s) return res.json({ series: null, meetings: [], canManage: A.can(req.user, 'meetings.manage') });
  const months = Math.min(Math.max(Number(req.query.months) || 6, 1), 24);
  res.json({ series: shape(s), meetings: M.upcoming(s, await changes(s.id), { from: today(), months }), canManage: A.can(req.user, 'meetings.manage') });
});

// The whole series: usual day, time, room and notes. Dates with their own change keep it.
r.put('/series', manage, async (req, res) => {
  const s = await series(); if (!s) throw new Bad('No meeting series yet.', 404);
  const b = req.body || {};
  const nth = Number(b.nth), weekday = Number(b.weekday);
  if (![1, 2, 3, 4, 5, -1].includes(nth)) throw new Bad('Week of the month is not valid.');
  if (!(Number.isInteger(weekday) && weekday >= 0 && weekday <= 6)) throw new Bad('Day of the week is not valid.');
  const start = hhmm(b.start, 'Start time'), end = hhmm(b.end, 'End time');
  if (end <= start) throw new Bad('End time must be after the start time.');
  const location = str(b.location, 'Room', { max: 120 });
  const notes = str(b.notes, 'Notes', { max: 1000, required: false }) || '';
  await q(`UPDATE committee_meeting_series SET nth=$1, weekday=$2, start_time=$3, end_time=$4, location=$5, notes=$6, time_confirmed=true,
    updated_by=$7, updated_at=now() WHERE id=$8`, [nth, weekday, start, end, location, notes, req.user.id, s.id]);
  // If the day rule changed, one-date changes for dates that are no longer in the series would never show. Drop the future ones.
  let dropped = 0;
  if (nth !== s.nth || weekday !== s.weekday) {
    const keep = M.seriesDates({ ...s, nth, weekday }, today(), 36);
    dropped = (await q(`DELETE FROM committee_meeting_changes WHERE series_id=$1 AND series_date >= $2 AND NOT (series_date = ANY($3::date[]))`, [s.id, today(), keep])).rowCount;
  }
  await audit(req.user.id, 'meeting.series_updated', `meeting_series:${s.id}`, { nth, weekday, start, end, location, dropped });
  res.json({ ok: true, dropped });
});

// One date only: move it, change the time or room, add notes, or cancel it.
r.put('/meetings/:date', manage, async (req, res) => {
  const s = await series(); if (!s) throw new Bad('No meeting series yet.', 404);
  const d = isoDate(req.params.date, 'Meeting date');
  if (!M.seriesDates(s, d, 1).includes(d)) throw new Bad("That date isn't one of the committee's meeting dates.");
  if (d < today()) throw new Bad('That meeting has already happened.');
  const b = req.body || {};
  const cancelled = bool(b.cancelled);
  const reason = str(b.reason, 'Reason', { max: 300, required: false }) || '';
  let newDate = null, start = null, end = null, location = null, notes = null;
  if (!cancelled) {
    newDate = isoDate(b.date, 'New date', { required: false });
    if (newDate === d) newDate = null;
    if (newDate && newDate < today()) throw new Bad("The new date can't be in the past.");
    start = b.start ? hhmm(b.start, 'Start time') : null;
    end = b.end ? hhmm(b.end, 'End time') : null;
    const s0 = start || hm(s.start_time), e0 = end || hm(s.end_time);
    if (e0 <= s0) throw new Bad('End time must be after the start time.');
    if (start === hm(s.start_time)) start = null;
    if (end === hm(s.end_time)) end = null;
    location = str(b.location, 'Room', { max: 120, required: false });
    if (location === s.location) location = null;
    notes = str(b.notes, 'Notes', { max: 1000, required: false });
    if (!newDate && !start && !end && !location && !notes && !reason) throw new Bad('Nothing changed. Change the date, time, room or notes, or cancel the meeting.');
  }
  await q(`INSERT INTO committee_meeting_changes (series_id, series_date, cancelled, new_date, start_time, end_time, location, notes, reason, updated_by, updated_at)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,now())
    ON CONFLICT (series_id, series_date) DO UPDATE SET cancelled=EXCLUDED.cancelled, new_date=EXCLUDED.new_date, start_time=EXCLUDED.start_time,
      end_time=EXCLUDED.end_time, location=EXCLUDED.location, notes=EXCLUDED.notes, reason=EXCLUDED.reason, updated_by=EXCLUDED.updated_by, updated_at=now()`,
  [s.id, d, cancelled, newDate, start, end, location, notes, reason, req.user.id]);
  await audit(req.user.id, cancelled ? 'meeting.cancelled' : 'meeting.changed', `meeting:${d}`, { newDate, start, end, location, reason });
  res.json({ ok: true });
});

// Put one date back to the usual day, time and room.
r.delete('/meetings/:date', manage, async (req, res) => {
  const s = await series(); if (!s) throw new Bad('No meeting series yet.', 404);
  const d = isoDate(req.params.date, 'Meeting date');
  const n = (await q('DELETE FROM committee_meeting_changes WHERE series_id=$1 AND series_date=$2', [s.id, d])).rowCount;
  if (n) await audit(req.user.id, 'meeting.restored', `meeting:${d}`, {});
  res.json({ ok: true, restored: n > 0 });
});

module.exports = r;
module.exports.nextFor = nextFor;
