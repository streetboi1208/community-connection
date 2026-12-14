'use strict';
// Culture Committee hub: Year planner (Eddie, Dec 13 2026). A shared board with the 12 months and a side list of ideas.
// Committee members drag ideas onto months together; the board warns when a month looks overloaded, stacks days
// back to back, or lands on a bank holiday or weekend. When the plan is final, officers send the dated culture days,
// community impact days, Off the Clock and family nights to the employee calendar (cc_events, on_calendar).
// Kinds:
//   culture  Culture day (fun, dress-up, gifts)           impact  Community impact day (thank-you / PR days)
//   otc      Off the Clock (family + bingo)               family  Family night (Pickleball Palooza, Rockhounds...)
//   night    Culture Night (committee only)               btb     Beyond the Bank newscast recording
// Who: every committee member can add ideas, move them and edit them (it's a shared board). Officers, the liaison and
// the Treasurer can also delete anyone's idea, load the starter list and send the plan to the calendar.
const fs = require('fs');
const path = require('path');
const express = require('express');
const { q, one, many, tx, audit } = require('../db');
const { Bad, str, int, isoDate } = require('../util');
const D = require('./ccdays');

const name = 'ccplan';
const KINDS = {
  culture: { label: 'Culture day', w: 1, staff: true, event: 'Culture day' },
  impact: { label: 'Community impact day', w: 1, staff: true, event: 'Community impact day' },
  otc: { label: 'Off the Clock', w: 3, staff: true, event: 'Off the Clock' },
  family: { label: 'Family night', w: 3, staff: true, event: 'Family night' },
  night: { label: 'Culture Night', w: 1.5, staff: false, event: null },
  btb: { label: 'Beyond the Bank', w: 0.5, staff: false, event: null }
};
const STARTER = path.join(__dirname, '..', '..', 'data');

async function migrate(pool) {
  await pool.query(`CREATE TABLE IF NOT EXISTS cc_plan_items (
    id serial PRIMARY KEY,
    year int NOT NULL,
    name text NOT NULL,
    kind text NOT NULL,
    month int NOT NULL DEFAULT 0 CHECK (month BETWEEN 0 AND 12),
    date date,
    blurb text,
    note text,
    idea boolean NOT NULL DEFAULT false,
    event_id int REFERENCES cc_events(id) ON DELETE SET NULL,
    created_by int REFERENCES employees(id) ON DELETE SET NULL,
    updated_by int REFERENCES employees(id) ON DELETE SET NULL,
    updated_at timestamptz NOT NULL DEFAULT now())`);
  await pool.query(`CREATE INDEX IF NOT EXISTS cc_plan_items_year ON cc_plan_items(year)`);
}

const r = express.Router();
const gate = need => async (req, res, next) => {
  if (!req.user) return res.status(401).json({ error: 'Please sign in.' });
  if (req.user.must_change) return res.status(403).json({ error: 'Please set a new password first.', mustChange: true });
  req.cc = await D.who(req.user);
  if (!req.cc[need]) return res.status(403).json({ error: need === 'run' ? 'Committee officers and the liaison do this.' : 'This is for Culture Committee members.' });
  next();
};
const member = gate('member');
const run = gate('run');
const yearOf = v => int(v, 'Year', { min: 2024, max: 2100 });
const COLS = `p.id, p.year, p.name, p.kind, p.month, p.created_by, to_char(p.date,'YYYY-MM-DD') AS date, p.blurb, p.note, p.idea, p.event_id,
  to_char(p.updated_at,'YYYY-MM-DD"T"HH24:MI:SS') AS updated_at, u.first_name || ' ' || u.last_name AS updated_by_name`;

function readItem(b, cur = {}) {
  const kind = b.kind !== undefined ? String(b.kind) : cur.kind || 'culture';
  if (!KINDS[kind]) throw new Bad('Pick a kind.');
  const month = b.month !== undefined ? int(b.month, 'Month', { min: 0, max: 12 }) : cur.month || 0;
  const date = b.date !== undefined ? (b.date ? isoDate(b.date, 'Date') : null) : cur.date || null;
  return {
    name: b.name !== undefined ? str(b.name, 'Name', { max: 120 }) : cur.name,
    kind, month, date,
    blurb: b.blurb !== undefined ? str(b.blurb, 'Description', { max: 600, required: false }) : cur.blurb || null,
    note: b.note !== undefined ? str(b.note, 'Note', { max: 600, required: false }) : cur.note || null
  };
}

r.get('/cc/plan/:year', member, async (req, res) => {
  const year = yearOf(req.params.year);
  const items = await many(`SELECT ${COLS} FROM cc_plan_items p LEFT JOIN employees u ON u.id=p.updated_by WHERE p.year=$1 ORDER BY p.month, p.date NULLS LAST, p.id`, [year]);
  const SW = require('../sendwindow');
  res.json({ year, items, kinds: KINDS, holidays: SW.fedHolidays(year), canRun: req.cc.run, me: req.user.id,
    starter: req.cc.run && !items.length && fs.existsSync(path.join(STARTER, `culture-plan-${year}.json`)) });
});

r.post('/cc/plan/:year/items', member, async (req, res) => {
  const year = yearOf(req.params.year);
  const v = readItem(req.body || {});
  if (v.date && Number(v.date.slice(0, 4)) !== year) throw new Bad(`Pick a date in ${year}.`);
  const row = await one(`INSERT INTO cc_plan_items (year, name, kind, month, date, blurb, note, idea, created_by, updated_by)
    VALUES ($1,$2,$3,$4,$5,$6,$7,true,$8,$8) RETURNING id`, [year, v.name, v.kind, v.month, v.date, v.blurb, v.note, req.user.id]);
  res.json({ ok: true, id: row.id });
});

r.put('/cc/plan/items/:id', member, async (req, res) => {
  const cur = await one(`SELECT id, year, name, kind, month, to_char(date,'YYYY-MM-DD') AS date, blurb, note FROM cc_plan_items WHERE id=$1`, [int(req.params.id, 'id', { min: 1 })]);
  if (!cur) throw new Bad('That idea was not found. Someone may have deleted it.', 404);
  const v = readItem(req.body || {}, cur);
  if (v.date && Number(v.date.slice(0, 4)) !== cur.year) throw new Bad(`Pick a date in ${cur.year}.`);
  await q(`UPDATE cc_plan_items SET name=$2, kind=$3, month=$4, date=$5, blurb=$6, note=$7, updated_by=$8, updated_at=now() WHERE id=$1`,
    [cur.id, v.name, v.kind, v.month, v.date, v.blurb, v.note, req.user.id]);
  res.json({ ok: true });
});

r.delete('/cc/plan/items/:id', member, async (req, res) => {
  const it = await one('SELECT id, created_by FROM cc_plan_items WHERE id=$1', [int(req.params.id, 'id', { min: 1 })]);
  if (!it) throw new Bad('Not found.', 404);
  if (!req.cc.run && it.created_by !== req.user.id) throw new Bad('You can delete ideas you added. Officers and the liaison can delete any.', 403);
  await q('DELETE FROM cc_plan_items WHERE id=$1', [it.id]);
  res.json({ ok: true });
});

// Load the starter list for an empty year (Eddie's 2026 days moved to their next dates, plus new ideas).
r.post('/cc/plan/:year/starter', run, async (req, res) => {
  const year = yearOf(req.params.year);
  const f = path.join(STARTER, `culture-plan-${year}.json`);
  if (!fs.existsSync(f)) throw new Bad(`There's no starter list for ${year}.`, 404);
  if (await one('SELECT 1 FROM cc_plan_items WHERE year=$1 LIMIT 1', [year])) throw new Bad('This year already has a plan.');
  const data = JSON.parse(fs.readFileSync(f, 'utf8'));
  await tx(async c => {
    for (const it of data.items) {
      if (!KINDS[it.kind]) continue;
      const month = it.date && !it.idea ? Number(it.date.slice(5, 7)) : 0;
      await c.query(`INSERT INTO cc_plan_items (year, name, kind, month, date, blurb, note, idea, created_by, updated_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$9)`,
        [year, it.name, it.kind, month, it.date, it.blurb || null, it.note || null, !!it.idea, req.user.id]);
    }
  });
  await audit(req.user.id, 'cc.plan.starter', 'cc_plan_items', { year, n: data.items.length });
  res.json({ ok: true, added: data.items.length });
});

// Send the plan to the employee calendar: every placed, dated item of an employee-facing kind becomes (or updates)
// a committee day with "Show on the employee calendar" on. Items whose date is outside their month are skipped.
r.post('/cc/plan/:year/publish', run, async (req, res) => {
  const year = yearOf(req.params.year);
  const items = await many(`SELECT id, name, kind, month, to_char(date,'YYYY-MM-DD') AS date, blurb, event_id FROM cc_plan_items
    WHERE year=$1 AND month > 0 AND date IS NOT NULL ORDER BY date`, [year]);
  const pick = items.filter(i => KINDS[i.kind] && KINDS[i.kind].event && Number(i.date.slice(5, 7)) === i.month);
  if (b(req).preview) return res.json({ ok: true, preview: pick.map(i => ({ id: i.id, name: i.name, date: i.date, kind: KINDS[i.kind].label, update: !!i.event_id })) });
  let added = 0, updated = 0;
  await tx(async c => {
    for (const i of pick) {
      const kind = KINDS[i.kind].event;
      const cat = i.kind === 'impact' ? 'Recognition' : 'Off the clock';
      const ex = i.event_id ? (await c.query('SELECT id FROM cc_events WHERE id=$1', [i.event_id])).rows[0] : null;
      if (ex) {
        await c.query(`UPDATE cc_events SET name=$2, kind=$3, date=$4, blurb=COALESCE($5, blurb), on_calendar=true, updated_at=now() WHERE id=$1`, [ex.id, i.name, kind, i.date, i.blurb]);
        updated++;
      } else {
        const id = (await c.query(`INSERT INTO cc_events (name, kind, category, date, on_calendar, blurb, created_by) VALUES ($1,$2,$3,$4,true,$5,$6) RETURNING id`,
          [i.name, kind, cat, i.date, i.blurb, req.user.id])).rows[0].id;
        await c.query('UPDATE cc_plan_items SET event_id=$2 WHERE id=$1', [i.id, id]);
        added++;
      }
    }
  });
  await audit(req.user.id, 'cc.plan.publish', 'cc_plan_items', { year, added, updated });
  res.json({ ok: true, added, updated });
});
const b = req => req.body || {};

module.exports = { name, migrate, router: r, KINDS };
