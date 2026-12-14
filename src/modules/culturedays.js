'use strict';
// Culture days calendar (Eddie, Dec 13 2026): the fun, silly days CNB makes up, shown to every employee.
// A culture day is a committee day (cc_events, planned in the Committee hub's "Culture & impact days") with
// "Show on the employee calendar" turned on. Each day carries:
//   blurb         what the day is and how to take part
//   emoji         optional, shown on the calendar and on Home
//   promote_days  how many days ahead it shows on everyone's Home page (default 14; 7 for smaller days)
// Employees see the calendar at #/culture and a "Coming up" card on Home once a day is inside its window.
// Planners (liaison, committee officers, Treasurer, and each day's lead) edit the calendar details.
// They can also paste a whole year at once, one day per line, without the 8-week planning timeline.
const express = require('express');
const { q, one, many, tx, audit } = require('../db');
const { Bad, str, int, isoDate, today } = require('../util');
const D = require('./ccdays');

const name = 'culturedays';
const DEFAULT_LEAD = 14;
const MAX_LEAD = 60;

async function migrate(pool) {
  // cc_events is created by ccbudget.js, which loads first (modules run in file-name order).
  await pool.query(`ALTER TABLE cc_events ADD COLUMN IF NOT EXISTS on_calendar boolean NOT NULL DEFAULT false`);
  await pool.query(`ALTER TABLE cc_events ADD COLUMN IF NOT EXISTS blurb text`);
  await pool.query(`ALTER TABLE cc_events ADD COLUMN IF NOT EXISTS emoji text`);
  await pool.query(`ALTER TABLE cc_events ADD COLUMN IF NOT EXISTS promote_days int NOT NULL DEFAULT ${DEFAULT_LEAD}`);
  await pool.query(`CREATE INDEX IF NOT EXISTS cc_events_calendar ON cc_events(date) WHERE on_calendar`);
}

const r = express.Router();
const signedIn = (req, res, next) => {
  if (!req.user) return res.status(401).json({ error: 'Please sign in.' });
  if (req.user.must_change) return res.status(403).json({ error: 'Please set a new password first.', mustChange: true });
  next();
};
const COLS = `id, name, kind, to_char(date,'YYYY-MM-DD') AS date, blurb, emoji, promote_days`;
const lead = v => (v === undefined || v === null || v === '' ? DEFAULT_LEAD : int(v, 'Days ahead', { min: 0, max: MAX_LEAD }));
const emoji = v => { const s = String(v || '').trim(); if ([...s].length > 8 || s.length > 16) throw new Bad('Use one emoji, or leave it blank.'); return s || null; };

// Days now inside their Home window: from (date - promote_days) through the day itself.
const soon = t => many(`SELECT ${COLS}, (date - $1::date) AS days_away FROM cc_events
  WHERE on_calendar AND date >= $1::date AND date - promote_days <= $1::date ORDER BY date, id`, [t]);

// ---------- everyone ----------
r.get('/culture-days', signedIn, async (req, res) => {
  const t = today();
  const year = req.query.year ? int(req.query.year, 'Year', { min: 2020, max: 2100 }) : Number(t.slice(0, 4));
  const days = await many(`SELECT ${COLS} FROM cc_events WHERE on_calendar AND to_char(date,'YYYY')=$1 ORDER BY date, id`, [String(year)]);
  const yrs = (await many(`SELECT DISTINCT to_char(date,'YYYY')::int AS y FROM cc_events WHERE on_calendar ORDER BY y`)).map(x => x.y);
  const cc = await D.who(req.user);
  res.json({ today: t, year, years: yrs, days, soon: await soon(t), canPlan: cc.run });
});
r.get('/culture-days/soon', signedIn, async (req, res) => res.json({ today: today(), soon: await soon(today()) }));

// ---------- planners ----------
async function planOne(req) {
  const cc = await D.who(req.user);
  const e = await one(`SELECT id, lead_id FROM cc_events WHERE id=$1`, [int(req.params.id, 'id', { min: 1 })]);
  if (!e) throw new Bad('That day was not found.', 404);
  if (!D.canPlan(cc, e)) throw new Bad("Only the day's lead, committee officers and the liaison can change the calendar.", 403);
  return e;
}
r.get('/cc/days/:id/calendar', signedIn, async (req, res) => {
  const e = await planOne(req);
  res.json(await one(`SELECT ${COLS}, on_calendar FROM cc_events WHERE id=$1`, [e.id]));
});
r.put('/cc/days/:id/calendar', signedIn, async (req, res) => {
  const e = await planOne(req);
  const b = req.body || {};
  const cur = await one(`SELECT name, to_char(date,'YYYY-MM-DD') AS date FROM cc_events WHERE id=$1`, [e.id]);
  const nm = b.name !== undefined ? str(b.name, 'Name', { max: 120 }) : cur.name;
  const date = b.date !== undefined ? isoDate(b.date, 'Date') : cur.date;
  const on = !!b.on_calendar;
  const blurb = str(b.blurb, 'Description', { max: 600, required: false }) || null;
  await q(`UPDATE cc_events SET name=$2, date=$3, on_calendar=$4, blurb=$5, emoji=$6, promote_days=$7, updated_at=now() WHERE id=$1`,
    [e.id, nm, date, on, blurb, emoji(b.emoji), lead(b.promote_days)]);
  await audit(req.user.id, 'culture.day.calendar', 'cc_events:' + e.id, { on_calendar: on });
  res.json({ ok: true });
});

// Paste a list: one day per line, "date | name | description (optional) | emoji (optional)".
// The kind (Culture day or Community impact day) applies to the whole paste.
// Dates may be 2027-01-15 or 1/15/2027. Lines starting with # are skipped.
function readDate(s) {
  const v = s.trim();
  let m = v.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
  let y, mo, d;
  if (m) [, y, mo, d] = m; else if ((m = v.match(/^(\d{1,2})\/(\d{1,2})\/(\d{2}|\d{4})$/))) { [, mo, d, y] = m; if (y.length === 2) y = '20' + y; } else return null;
  const iso = `${y}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
  const dt = new Date(iso + 'T12:00:00Z');
  return dt.toISOString().slice(0, 10) === iso ? iso : null;
}
function parseList(text) {
  const out = []; const errors = [];
  String(text || '').split(/\r?\n/).forEach((raw, i) => {
    const line = raw.trim(); if (!line || line.startsWith('#')) return;
    const p = line.split('|').map(x => x.trim());
    const date = readDate(p[0] || '');
    if (!date) return errors.push(`Line ${i + 1}: "${p[0]}" isn't a date. Use 2027-01-15 or 1/15/2027.`);
    if (!p[1]) return errors.push(`Line ${i + 1}: add the day's name after the date.`);
    if (p[1].length > 120) return errors.push(`Line ${i + 1}: the name is too long.`);
    let em = null; try { em = emoji(p[3]); } catch (err) { return errors.push(`Line ${i + 1}: ${err.message}`); }
    out.push({ date, name: p[1], blurb: (p[2] || '').slice(0, 600) || null, emoji: em });
  });
  return { days: out, errors };
}
r.post('/cc/culture-days/bulk', signedIn, async (req, res) => {
  const cc = await D.who(req.user);
  if (!cc.run) throw new Bad('Committee officers and the liaison add culture days.', 403);
  const b = req.body || {};
  const { days, errors } = parseList(b.text);
  if (errors.length) return res.status(400).json({ error: errors[0], errors });
  if (!days.length) throw new Bad('Paste at least one day.');
  if (days.length > 120) throw new Bad('Add up to 120 days at a time.');
  const pd = lead(b.promote_days);
  const kind = b.kind === 'Community impact day' ? 'Community impact day' : 'Culture day';
  if (b.preview) return res.json({ ok: true, preview: days });
  const ids = await tx(async c => {
    const out = [];
    for (const d of days) {
      const dup = (await c.query(`SELECT id FROM cc_events WHERE date=$1 AND lower(name)=lower($2)`, [d.date, d.name])).rows[0];
      if (dup) { await c.query(`UPDATE cc_events SET on_calendar=true, blurb=COALESCE($2, blurb), emoji=COALESCE($3, emoji), updated_at=now() WHERE id=$1`, [dup.id, d.blurb, d.emoji]); out.push(dup.id); continue; }
      out.push((await c.query(`INSERT INTO cc_events (name, kind, category, date, on_calendar, blurb, emoji, promote_days, created_by)
        VALUES ($1,$7,$8,$2,true,$3,$4,$5,$6) RETURNING id`, [d.name, d.date, d.blurb, d.emoji, pd, req.user.id, kind, kind === 'Culture day' ? 'Off the clock' : 'Recognition'])).rows[0].id);
    }
    return out;
  });
  await audit(req.user.id, 'culture.day.bulk', 'cc_events', { n: ids.length });
  res.json({ ok: true, added: ids.length });
});
// Remove a culture day that has no spending against it.
r.delete('/cc/culture-days/:id', signedIn, async (req, res) => {
  const cc = await D.who(req.user);
  if (!cc.run) throw new Bad('Committee officers and the liaison remove culture days.', 403);
  const id = int(req.params.id, 'id', { min: 1 });
  if (await one('SELECT 1 FROM cc_expenses WHERE event_id=$1 LIMIT 1', [id]).catch(() => null)) throw new Bad('This day has expenses, so it can’t be deleted. Turn off "Show on the employee calendar" instead.');
  const row = await one('DELETE FROM cc_events WHERE id=$1 RETURNING id', [id]);
  if (!row) throw new Bad('That day was not found.', 404);
  await audit(req.user.id, 'culture.day.delete', 'cc_events:' + id, {});
  res.json({ ok: true });
});

module.exports = { name, migrate, router: r, parseList, DEFAULT_LEAD };
