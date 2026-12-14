'use strict';
// Recurring opportunities (Galaxy replacement; Eddie, Nov 15 2026; mockup v89 opportunity form "Repeats").
//   - Repeats: every day, every weekday, every <day>, every other <day>, monthly on the nth <day>, monthly on the last <day>,
//     monthly on the Nth, every 3 months on the nth <day>, every year, or custom (every 1-4 weeks on chosen days).
//   - The shifts on the first date are the pattern for every date. Employees sign up for each date like any shift.
//   - Show the next 4-52 dates. Admins can skip dates (holidays). As dates pass, the next ones roll in automatically
//     (worker, every 5 minutes), so a series is set up once. Choosing "Does not repeat" ends the series; dates already
//     posted stay.
// Real series Eddie named: Meals on Wheels Midland every Thursday 10:30-12:00; West Texas Food Bank mobile pantry
// Odessa every 3rd Tuesday. Nothing is created automatically; admins set them up.
const express = require('express');
const { q, one, many, tx, audit } = require('../db');
const A = require('../auth');
const { Bad, int, isoDate, oneOf, today } = require('../util');

const name = 'repeats';
const RULES = ['daily', 'weekdays', 'weekly', 'biweekly', 'monthly', 'monthlast', 'monthday', 'quarterly', 'yearly', 'custom'];
const COUNTS = [4, 6, 8, 12, 26, 52];

async function migrate(pool) {
  await pool.query(`CREATE TABLE IF NOT EXISTS opp_repeats (
    opp_id int PRIMARY KEY REFERENCES opportunities(id) ON DELETE CASCADE,
    rule text NOT NULL,
    first_date date NOT NULL,
    every int NOT NULL DEFAULT 1,
    days int[] NOT NULL DEFAULT '{}',
    show_count int NOT NULL DEFAULT 8,
    skips date[] NOT NULL DEFAULT '{}',
    templates jsonb NOT NULL DEFAULT '[]',
    updated_by int REFERENCES employees(id),
    updated_at timestamptz NOT NULL DEFAULT now())`);
}

// ---------- dates (pure, UTC so time zones never shift a day) ----------
const D = s => { const [y, m, d] = s.split('-').map(Number); return new Date(Date.UTC(y, m - 1, d)); };
const iso = d => d.toISOString().slice(0, 10);
const addDays = (d, n) => new Date(d.getTime() + n * 864e5);
function nthWeekday(y, m, n, wd) { // m may overflow; returns null if the month has no nth weekday
  const f = new Date(Date.UTC(y, m, 1));
  const d = new Date(Date.UTC(f.getUTCFullYear(), f.getUTCMonth(), 1 + ((wd - f.getUTCDay() + 7) % 7) + (n - 1) * 7));
  return d.getUTCMonth() === f.getUTCMonth() ? d : null;
}
// Every date of the pattern from the first date on, in order (generator, so callers stop when they have enough).
function* pattern(r) {
  const d = D(String(r.first_date).slice(0, 10)), wd = d.getUTCDay(), n = Math.ceil(d.getUTCDate() / 7);
  const Y = d.getUTCFullYear(), M = d.getUTCMonth(), dom = d.getUTCDate();
  const LIMIT = 3000;
  if (r.rule === 'daily') for (let i = 0; i < LIMIT; i++) yield addDays(d, i);
  else if (r.rule === 'weekdays') for (let i = 0; i < LIMIT; i++) { const x = addDays(d, i); if (x.getUTCDay() % 6) yield x; }
  else if (r.rule === 'weekly' || r.rule === 'biweekly') for (let i = 0; i < LIMIT; i++) yield addDays(d, i * (r.rule === 'weekly' ? 7 : 14));
  else if (r.rule === 'monthly') for (let k = 0; k < LIMIT; k++) { const x = nthWeekday(Y, M + k, n, wd); if (x) yield x; }
  else if (r.rule === 'monthlast') for (let k = 0; k < LIMIT; k++) { const e = new Date(Date.UTC(Y, M + k + 1, 0)); yield addDays(e, -((e.getUTCDay() - wd + 7) % 7)); }
  else if (r.rule === 'monthday') for (let k = 0; k < LIMIT; k++) { const x = new Date(Date.UTC(Y, M + k, dom)); if (x.getUTCDate() === dom) yield x; }
  else if (r.rule === 'quarterly') for (let k = 0; k < LIMIT; k += 3) { const x = nthWeekday(Y, M + k, n, wd); if (x) yield x; }
  else if (r.rule === 'yearly') for (let k = 0; k < 200; k++) { const x = new Date(Date.UTC(Y + k, M, dom)); if (x.getUTCDate() === dom) yield x; }
  else if (r.rule === 'custom') {
    const days = r.days && r.days.length ? r.days.map(Number) : [wd], ev = Number(r.every) || 1;
    const wk0 = addDays(d, -wd);
    for (let i = 0; i < LIMIT * 7; i++) { const x = addDays(d, i); const wk = Math.floor((x - wk0) / (7 * 864e5)); if (wk % ev === 0 && days.includes(x.getUTCDay())) yield x; }
  } else yield d;
}
// The next `count` dates on or after `from` (skipped dates included, so admins see and can restore them).
function upcoming(r, from = today(), count = r.show_count) {
  const out = [];
  for (const x of pattern(r)) { const s = iso(x); if (s >= from) out.push(s); if (out.length >= count) break; }
  return out;
}

// ---------- posting the dates as shifts ----------
const SPOTS = 'COALESCE(sum(1 + jsonb_array_length(guests)),0)::int';
async function generate(c, oppId, { strict = false } = {}) {
  const r = (await c.query('SELECT * FROM opp_repeats WHERE opp_id=$1', [oppId])).rows[0];
  if (!r) return { added: 0 };
  const o = (await c.query(`SELECT status FROM opportunities WHERE id=$1`, [oppId])).rows[0];
  if (!o || o.status === 'cancelled') return { added: 0 };
  const from = today();
  const first = String(r.first_date instanceof Date ? iso(r.first_date) : r.first_date).slice(0, 10);
  const dates = upcoming({ ...r, first_date: first }, from);
  const skips = new Set((r.skips || []).map(x => (x instanceof Date ? iso(x) : String(x).slice(0, 10))));
  const want = dates.filter(d => !skips.has(d));
  const tpl = r.templates || [];
  const have = (await c.query(`SELECT s.id, to_char(s.date,'YYYY-MM-DD') AS date, to_char(s.start_time,'HH24:MI') AS start,
      (SELECT ${SPOTS} FROM signups WHERE shift_id=s.id) AS n FROM shifts s WHERE s.opp_id=$1 AND s.date >= $2::date`, [oppId, from])).rows;
  let added = 0;
  // Dates that left the pattern (skipped, or the pattern changed): remove their shifts unless people signed up.
  const horizon = dates.length ? dates[dates.length - 1] : from;
  const keepKey = new Set(want.flatMap(d => tpl.map(t => `${d}|${t.start}`)));
  for (const s of have) {
    if (s.date < first || s.date > horizon && !skips.has(s.date)) continue; // before the series, or beyond what's shown
    if (keepKey.has(`${s.date}|${s.start}`)) continue;
    if (s.n) { if (strict) throw new Bad(`People are signed up for ${s.date} at ${s.start}. Move or cancel them before skipping that date or changing the pattern.`, 409); continue; }
    await c.query('DELETE FROM shifts WHERE id=$1', [s.id]);
  }
  for (const d of want) {
    for (const t of tpl) {
      const ex = have.find(s => s.date === d && s.start === t.start);
      if (ex) {
        if (d === first) continue; // the first date's shifts are the pattern itself
        if (t.capacity < ex.n) continue; // never squeeze out people who already signed up
        await c.query('UPDATE shifts SET end_time=$2, capacity=$3, label=$4 WHERE id=$1', [ex.id, t.end, t.capacity, t.label || null]);
      } else {
        await c.query('INSERT INTO shifts (opp_id, date, start_time, end_time, capacity, label) VALUES ($1,$2,$3,$4,$5,$6)', [oppId, d, t.start, t.end, t.capacity, t.label || null]);
        added++;
      }
    }
  }
  return { added };
}

// Saved with the opportunity form (hook in routes/admin.js saveOpp), in the same transaction.
async function afterOppSave(c, oppId, b, user) {
  const rp = b.repeat;
  if (!rp || rp.rule === 'none' || !rp.rule) {
    const had = await c.query('DELETE FROM opp_repeats WHERE opp_id=$1', [oppId]);
    if (had.rowCount) await audit(user.id, 'opp.repeat.end', `opp:${oppId}`, null, c);
    return;
  }
  const rule = oneOf(rp.rule, 'Repeats', RULES);
  const first = isoDate(rp.first, 'First date');
  const count = COUNTS.includes(Number(rp.count)) ? Number(rp.count) : 8;
  const every = int(rp.every ?? 1, 'Every', { min: 1, max: 4 });
  const days = Array.isArray(rp.days) ? [...new Set(rp.days.map(x => int(x, 'Day', { min: 0, max: 6 })))].sort() : [];
  if (rule === 'custom' && !days.length) throw new Bad('Pick at least one day for the custom repeat.');
  const skips = Array.isArray(rp.skips) ? [...new Set(rp.skips.map(x => isoDate(x, 'Skipped date')))] : [];
  const tpl = (await c.query(`SELECT to_char(start_time,'HH24:MI') AS start, to_char(end_time,'HH24:MI') AS "end", capacity, label
      FROM shifts WHERE opp_id=$1 AND date=$2::date ORDER BY start_time`, [oppId, first])).rows;
  if (!tpl.length) throw new Bad('Add the shifts for the first date; each repeat date gets the same shifts.');
  await c.query(`INSERT INTO opp_repeats (opp_id, rule, first_date, every, days, show_count, skips, templates, updated_by, updated_at)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,now())
      ON CONFLICT (opp_id) DO UPDATE SET rule=EXCLUDED.rule, first_date=EXCLUDED.first_date, every=EXCLUDED.every, days=EXCLUDED.days,
        show_count=EXCLUDED.show_count, skips=EXCLUDED.skips, templates=EXCLUDED.templates, updated_by=EXCLUDED.updated_by, updated_at=now()`,
  [oppId, rule, first, every, days, count, skips, JSON.stringify(tpl), user.id]);
  const res = await generate(c, oppId, { strict: true });
  await audit(user.id, 'opp.repeat', `opp:${oppId}`, { rule, count, skips: skips.length, added: res.added }, c);
}

const r = express.Router();
const staff = (req, res, next) => {
  if (!req.user) return res.status(401).json({ error: 'Please sign in.' });
  if (!A.can(req.user, 'opps.create')) return res.status(403).json({ error: "You don't have access to that." });
  next();
};
r.get('/admin/opps/:id/repeat', staff, async (req, res) => {
  const id = int(req.params.id, 'id', { min: 1 });
  const x = await one(`SELECT rule, to_char(first_date,'YYYY-MM-DD') AS first, every, days, show_count AS count,
      ARRAY(SELECT to_char(d,'YYYY-MM-DD') FROM unnest(skips) d ORDER BY d) AS skips, templates FROM opp_repeats WHERE opp_id=$1`, [id]);
  res.json({ repeat: x || null });
});
// Which opportunities repeat (for a "Repeats" pill on the admin list).
r.get('/admin/repeats', staff, async (req, res) => {
  res.json({ repeats: await many(`SELECT opp_id, rule FROM opp_repeats`) });
});

// Worker: roll the next dates in as old ones pass.
async function tick() {
  const rows = await many(`SELECT r.opp_id FROM opp_repeats r JOIN opportunities o ON o.id=r.opp_id WHERE o.status <> 'cancelled'`);
  for (const x of rows) {
    try { await tx(c => generate(c, x.opp_id)); } catch (e) { console.error('repeats:', x.opp_id, e.message); }
  }
}

module.exports = { name, migrate, router: r, afterOppSave, tick, pattern, upcoming, generate, RULES };
