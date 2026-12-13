'use strict';
// Culture Committee hub: Culture & impact days, live from the preview's Committee hub tab (mockup v89).
// Each day is a committee event (cc_events, shared with Budgets & spending) plus:
//   - a to-do timeline: tasks with an owner (a committee member, a subcommittee or "Volunteers") and a due date.
//     Owners get a push 3 days before a task is due (inside the 8-5 weekday sending window).
//   - volunteer spots committee members sign up for. "Post to the Volunteer page" opens the spots to every employee
//     as a CNB event (otype 'bank': kiosk check-in and hours, never volunteer hours), carrying over who signed up.
// Who plans: the liaison (Administrators), officers (Culture Committee role), the Treasurer, and each day's own lead.
// Everyone on the committee can see the plans and sign up. Employees not on the committee see none of it.
const express = require('express');
const { q, one, many, tx, audit, setting } = require('../db');
const A = require('../auth');
const { Bad, str, int, isoDate, oneOf, today } = require('../util');

const name = 'ccdays';
const KINDS = ['Culture day', 'Community impact day', 'Off the Clock', 'Family night', 'Committee event'];
// The standard timeline (Eddie, Nov 15): days before the event.
const TEMPLATE = [['Pick date and lead', 56], ['Budget approved', 42], ['Order supplies', 28], ['Recruit volunteers', 21], ['Announce', 14], ['Day-of setup', 0]];

async function migrate(pool) {
  await pool.query(`CREATE TABLE IF NOT EXISTS cc_tasks (
    id serial PRIMARY KEY,
    event_id int NOT NULL REFERENCES cc_events(id) ON DELETE CASCADE,
    title text NOT NULL,
    owner_id int REFERENCES employees(id) ON DELETE SET NULL,
    owner_sub_id int,
    owner_label text,
    due date NOT NULL,
    done_at timestamptz,
    done_by int REFERENCES employees(id),
    created_at timestamptz NOT NULL DEFAULT now())`);
  await pool.query(`CREATE INDEX IF NOT EXISTS cc_tasks_event ON cc_tasks(event_id)`);
  await pool.query(`CREATE TABLE IF NOT EXISTS cc_slots (
    id serial PRIMARY KEY,
    event_id int NOT NULL REFERENCES cc_events(id) ON DELETE CASCADE,
    label text NOT NULL,
    date date NOT NULL,
    start_time time NOT NULL,
    end_time time NOT NULL,
    cap int NOT NULL CHECK (cap > 0),
    shift_id int REFERENCES shifts(id) ON DELETE SET NULL,
    CONSTRAINT cc_slot_times CHECK (end_time > start_time))`);
  await pool.query(`CREATE TABLE IF NOT EXISTS cc_slot_signups (
    slot_id int NOT NULL REFERENCES cc_slots(id) ON DELETE CASCADE,
    employee_id int NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
    created_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (slot_id, employee_id))`);
  await pool.query(`ALTER TABLE cc_events ADD COLUMN IF NOT EXISTS opp_id int REFERENCES opportunities(id) ON DELETE SET NULL`);
}

async function who(user) {
  const e = await one('SELECT culture_committee FROM employees WHERE id=$1', [user.id]);
  const roles = user.roles || [];
  const admin = roles.includes('admin');
  const tr = await setting('cc_treasurer', null);
  const run = admin || roles.includes('ccm') || A.can(user, 'meetings.manage') || (tr && Number(tr) === user.id);
  return { id: user.id, admin, run: !!run, member: !!run || !!(e && e.culture_committee) };
}
async function perms(user) { const w = await who(user); return [...(w.member ? ['ccdays.view'] : []), ...(w.run ? ['ccdays.plan'] : [])]; }

const r = express.Router();
const gate = need => async (req, res, next) => {
  if (!req.user) return res.status(401).json({ error: 'Please sign in.' });
  if (req.user.must_change) return res.status(403).json({ error: 'Please set a new password first.', mustChange: true });
  req.cc = await who(req.user);
  if (!req.cc[need]) return res.status(403).json({ error: need === 'run' ? 'Committee officers and the liaison plan these days.' : 'This is for Culture Committee members.' });
  next();
};
const member = gate('member');
const run = gate('run');
const roster = () => many(`SELECT id, first_name || ' ' || last_name AS name FROM employees WHERE active AND culture_committee ORDER BY first_name, last_name`);
const subsList = async () => { try { return await many(`SELECT id, name FROM cc_subs WHERE retired_at IS NULL ORDER BY name`); } catch { return []; } };
async function eventFor(id) {
  const e = await one(`SELECT e.id, e.name, e.kind, to_char(e.date,'YYYY-MM-DD') AS date, e.lead_id, e.opp_id, e.status,
      l.first_name || ' ' || l.last_name AS lead FROM cc_events e LEFT JOIN employees l ON l.id=e.lead_id WHERE e.id=$1`, [id]);
  if (!e) throw new Bad('That day was not found.', 404);
  return e;
}
// Planning rights for one day: officers/liaison/Treasurer, or that day's lead.
const canPlan = (cc, e) => cc.run || e.lead_id === cc.id;
async function planGate(req) {
  const e = await eventFor(int(req.params.id, 'id', { min: 1 }));
  if (!canPlan(req.cc, e)) throw new Bad("Only the day's lead, committee officers and the liaison can change the plan.", 403);
  return e;
}

// ---------- reads ----------
async function tasksFor(ids) {
  if (!ids.length) return [];
  return many(`SELECT t.id, t.event_id, t.title, to_char(t.due,'YYYY-MM-DD') AS due, t.done_at IS NOT NULL AS done, t.owner_id, t.owner_sub_id,
      COALESCE(e.first_name || ' ' || e.last_name, s.name, t.owner_label, 'Anyone') AS who
    FROM cc_tasks t LEFT JOIN employees e ON e.id=t.owner_id LEFT JOIN cc_subs s ON s.id=t.owner_sub_id
    WHERE t.event_id = ANY($1::int[]) ORDER BY t.due, t.id`, [ids]).catch(() =>
    many(`SELECT t.id, t.event_id, t.title, to_char(t.due,'YYYY-MM-DD') AS due, t.done_at IS NOT NULL AS done, t.owner_id, t.owner_sub_id,
      COALESCE(e.first_name || ' ' || e.last_name, t.owner_label, 'Anyone') AS who
    FROM cc_tasks t LEFT JOIN employees e ON e.id=t.owner_id WHERE t.event_id = ANY($1::int[]) ORDER BY t.due, t.id`, [ids]));
}
// Spots: before posting, sign-ups live in cc_slot_signups; once posted, the Volunteer page's own sign-ups count.
async function slotsFor(ids) {
  if (!ids.length) return [];
  const sl = await many(`SELECT id, event_id, label, to_char(date,'YYYY-MM-DD') AS date, to_char(start_time,'HH24:MI') AS start, to_char(end_time,'HH24:MI') AS "end", cap, shift_id
    FROM cc_slots WHERE event_id = ANY($1::int[]) ORDER BY date, start_time, id`, [ids]);
  if (!sl.length) return [];
  const sids = sl.map(s => s.id); const shids = sl.map(s => s.shift_id).filter(Boolean);
  const a = await many(`SELECT x.slot_id, e.id, e.first_name || ' ' || e.last_name AS name FROM cc_slot_signups x JOIN employees e ON e.id=x.employee_id WHERE x.slot_id = ANY($1::int[]) ORDER BY x.created_at`, [sids]);
  const b = shids.length ? await many(`SELECT g.shift_id, e.id, e.first_name || ' ' || e.last_name AS name FROM signups g JOIN employees e ON e.id=g.employee_id WHERE g.shift_id = ANY($1::int[]) ORDER BY g.created_at`, [shids]) : [];
  return sl.map(s => ({ ...s, who: (s.shift_id ? b.filter(x => x.shift_id === s.shift_id) : a.filter(x => x.slot_id === s.id)).map(x => ({ id: x.id, name: x.name })) }));
}

r.get('/cc/days', member, async (req, res) => {
  const t = today();
  const ev = await many(`SELECT e.id, e.name, e.kind, to_char(e.date,'YYYY-MM-DD') AS date, e.lead_id, e.opp_id, e.on_calendar, l.first_name || ' ' || l.last_name AS lead
    FROM cc_events e LEFT JOIN employees l ON l.id=e.lead_id WHERE e.date >= $1 ORDER BY e.date, e.id`, [t]);
  const ids = ev.map(e => e.id);
  const tasks = await tasksFor(ids); const slots = await slotsFor(ids);
  const days = ev.map(e => {
    const tk = tasks.filter(x => x.event_id === e.id); const sl = slots.filter(x => x.event_id === e.id);
    return { ...e, posted: !!e.opp_id, tasks: tk.length, done: tk.filter(x => x.done).length, cap: sl.reduce((s, x) => s + x.cap, 0), got: sl.reduce((s, x) => s + x.who.length, 0) };
  });
  const next = tasks.filter(x => !x.done).slice(0, 7).map(x => ({ id: x.id, title: x.title, due: x.due, who: x.who, event_id: x.event_id, event: (ev.find(e => e.id === x.event_id) || {}).name }));
  res.json({ role: { run: req.cc.run }, today: t, days, next, kinds: KINDS, roster: req.cc.run ? await roster() : undefined, subs: req.cc.run ? await subsList() : undefined });
});

r.get('/cc/days/:id', member, async (req, res) => {
  const e = await eventFor(int(req.params.id, 'id', { min: 1 }));
  const plan = canPlan(req.cc, e);
  res.json({ day: { ...e, posted: !!e.opp_id }, tasks: await tasksFor([e.id]), slots: await slotsFor([e.id]), canPlan: plan,
    roster: plan ? await roster() : undefined, subs: plan ? await subsList() : undefined, me: req.user.id });
});

// ---------- plan a new day ----------
r.post('/cc/days', run, async (req, res) => {
  const b = req.body || {};
  const nm = str(b.name, 'Name', { max: 120 });
  const kind = oneOf(b.kind || KINDS[0], 'Kind', KINDS);
  const date = isoDate(b.date, 'Date');
  const lead = b.lead_id ? int(b.lead_id, 'Lead', { min: 1 }) : null;
  if (lead && !(await one('SELECT 1 FROM employees WHERE id=$1 AND active AND culture_committee', [lead]))) throw new Bad('The lead has to be on the Culture Committee.');
  const SW = require('../sendwindow');
  const id = await tx(async c => {
    const e = (await c.query(`INSERT INTO cc_events (name, kind, date, lead_id, created_by) VALUES ($1,$2,$3,$4,$5) RETURNING id`, [nm, kind, date, lead, req.user.id])).rows[0].id;
    if (b.template !== false) for (const [t, d] of TEMPLATE) await c.query(`INSERT INTO cc_tasks (event_id, title, owner_id, due) VALUES ($1,$2,$3,$4)`, [e, t, lead, SW.addDays(date, -d)]);
    return e;
  });
  await audit(req.user.id, 'cc.day.create', 'cc_events:' + id, { name: nm, kind });
  res.json({ ok: true, id });
});

// ---------- timeline ----------
async function readOwner(v) {
  // "e:<employee id>", "s:<subcommittee id>" or a plain label such as "Volunteers".
  const s = String(v || '').trim();
  if (!s) return { owner_id: null, owner_sub_id: null, owner_label: null };
  if (/^e:\d+$/.test(s)) {
    const id = Number(s.slice(2));
    if (!(await one('SELECT 1 FROM employees WHERE id=$1 AND active AND culture_committee', [id]))) throw new Bad('The owner has to be on the Culture Committee.');
    return { owner_id: id, owner_sub_id: null, owner_label: null };
  }
  if (/^s:\d+$/.test(s)) {
    const id = Number(s.slice(2));
    if (!(await one('SELECT 1 FROM cc_subs WHERE id=$1 AND retired_at IS NULL', [id]).catch(() => null))) throw new Bad('That subcommittee was not found.');
    return { owner_id: null, owner_sub_id: id, owner_label: null };
  }
  return { owner_id: null, owner_sub_id: null, owner_label: s.slice(0, 60) };
}
r.post('/cc/days/:id/tasks', member, async (req, res) => {
  const e = await planGate(req);
  const b = req.body || {};
  const o = await readOwner(b.owner);
  const row = await one(`INSERT INTO cc_tasks (event_id, title, owner_id, owner_sub_id, owner_label, due) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id`,
    [e.id, str(b.title, 'Task', { max: 160 }), o.owner_id, o.owner_sub_id, o.owner_label, isoDate(b.due, 'Due date')]);
  res.json({ ok: true, id: row.id });
});
// Check off: the planners, or the task's own owner.
r.put('/cc/tasks/:tid', member, async (req, res) => {
  const t = await one('SELECT * FROM cc_tasks WHERE id=$1', [int(req.params.tid, 'id', { min: 1 })]);
  if (!t) throw new Bad('Not found.', 404);
  const e = await eventFor(t.event_id);
  const mineSub = t.owner_sub_id ? await one('SELECT 1 FROM cc_sub_members WHERE sub_id=$1 AND employee_id=$2', [t.owner_sub_id, req.user.id]).catch(() => null) : null;
  if (!canPlan(req.cc, e) && t.owner_id !== req.user.id && !mineSub) throw new Bad('Only the owner, the lead, officers and the liaison can check this off.', 403);
  const done = !!(req.body || {}).done;
  await q('UPDATE cc_tasks SET done_at=$2, done_by=$3 WHERE id=$1', [t.id, done ? new Date() : null, done ? req.user.id : null]);
  res.json({ ok: true });
});
r.delete('/cc/tasks/:tid', member, async (req, res) => {
  const t = await one('SELECT * FROM cc_tasks WHERE id=$1', [int(req.params.tid, 'id', { min: 1 })]);
  if (!t) throw new Bad('Not found.', 404);
  if (!canPlan(req.cc, await eventFor(t.event_id))) throw new Bad("Only the day's lead, committee officers and the liaison can change the plan.", 403);
  await q('DELETE FROM cc_tasks WHERE id=$1', [t.id]);
  res.json({ ok: true });
});

// ---------- volunteer spots ----------
const hm = (v, n) => { const s = String(v || ''); if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(s)) throw new Bad(`${n} is not a valid time.`); return s; };
r.post('/cc/days/:id/slots', member, async (req, res) => {
  const e = await planGate(req);
  const b = req.body || {};
  const s = { label: str(b.label, 'Job', { max: 120 }), date: isoDate(b.date, 'Date'), start: hm(b.start, 'Start'), end: hm(b.end, 'End'), cap: int(b.cap, 'Spots', { min: 1, max: 500 }) };
  if (s.end <= s.start) throw new Bad('The end time has to be after the start time.');
  const row = await tx(async c => {
    let shift = null;
    if (e.opp_id) shift = (await c.query(`INSERT INTO shifts (opp_id, label, date, start_time, end_time, capacity) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id`, [e.opp_id, s.label, s.date, s.start, s.end, s.cap])).rows[0].id;
    return (await c.query(`INSERT INTO cc_slots (event_id, label, date, start_time, end_time, cap, shift_id) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id`, [e.id, s.label, s.date, s.start, s.end, s.cap, shift])).rows[0];
  });
  res.json({ ok: true, id: row.id });
});
r.delete('/cc/slots/:sid', member, async (req, res) => {
  const s = await one('SELECT * FROM cc_slots WHERE id=$1', [int(req.params.sid, 'id', { min: 1 })]);
  if (!s) throw new Bad('Not found.', 404);
  if (!canPlan(req.cc, await eventFor(s.event_id))) throw new Bad("Only the day's lead, committee officers and the liaison can change the plan.", 403);
  if (s.shift_id && (await one('SELECT 1 FROM signups WHERE shift_id=$1 LIMIT 1', [s.shift_id]))) throw new Bad('People have signed up for this spot on the Volunteer page. Cancel it there instead.');
  await tx(async c => { await c.query('DELETE FROM cc_slots WHERE id=$1', [s.id]); if (s.shift_id) await c.query('DELETE FROM shifts WHERE id=$1', [s.shift_id]); });
  res.json({ ok: true });
});
// Sign me up / cancel my spot (committee members).
r.post('/cc/slots/:sid/toggle', member, async (req, res) => {
  const s = await one('SELECT * FROM cc_slots WHERE id=$1', [int(req.params.sid, 'id', { min: 1 })]);
  if (!s) throw new Bad('Not found.', 404);
  const me = req.user.id;
  const out = await tx(async c => {
    await c.query('SELECT id FROM cc_slots WHERE id=$1 FOR UPDATE', [s.id]);
    if (s.shift_id) {
      const had = (await c.query('DELETE FROM signups WHERE shift_id=$1 AND employee_id=$2 RETURNING id', [s.shift_id, me])).rowCount;
      if (had) return 'cancelled';
      const n = (await c.query('SELECT count(*)::int AS n FROM signups WHERE shift_id=$1', [s.shift_id])).rows[0].n;
      if (n >= s.cap) throw new Bad('This spot is full.');
      await c.query('INSERT INTO signups (shift_id, employee_id) VALUES ($1,$2)', [s.shift_id, me]);
      return 'signed';
    }
    const had = (await c.query('DELETE FROM cc_slot_signups WHERE slot_id=$1 AND employee_id=$2', [s.id, me])).rowCount;
    if (had) return 'cancelled';
    const n = (await c.query('SELECT count(*)::int AS n FROM cc_slot_signups WHERE slot_id=$1', [s.id])).rows[0].n;
    if (n >= s.cap) throw new Bad('This spot is full.');
    await c.query('INSERT INTO cc_slot_signups (slot_id, employee_id) VALUES ($1,$2)', [s.id, me]);
    return 'signed';
  });
  res.json({ ok: true, result: out });
});

// Post to the Volunteer page: a published CNB event with one shift per spot, carrying over committee sign-ups.
r.post('/cc/days/:id/post', run, async (req, res) => {
  const e = await eventFor(int(req.params.id, 'id', { min: 1 }));
  if (e.opp_id) throw new Bad('This day is already on the Volunteer page.');
  const b = req.body || {};
  const location = str(b.location, 'Location', { max: 120 });
  const description = str(b.description, 'Description', { max: 4000, required: false }) || '';
  const slots = await many('SELECT * FROM cc_slots WHERE event_id=$1 ORDER BY date, start_time', [e.id]);
  if (!slots.length) throw new Bad('Add volunteer spots first.');
  const lead = e.lead_id ? await one('SELECT market_id FROM employees WHERE id=$1', [e.lead_id]) : null;
  const market = b.market_id ? int(b.market_id, 'Market', { min: 1 }) : (lead && lead.market_id) || (await one(`SELECT id FROM markets WHERE name='Permian Basin'`) || await one('SELECT id FROM markets ORDER BY id LIMIT 1')).id;
  const oppId = await tx(async c => {
    const o = (await c.query(`INSERT INTO opportunities (otype, title, market_id, location, description, status, created_by) VALUES ('bank',$1,$2,$3,$4,'published',$5) RETURNING id`,
      [e.name, market, location, description, req.user.id])).rows[0].id;
    for (const s of slots) {
      const sh = (await c.query(`INSERT INTO shifts (opp_id, label, date, start_time, end_time, capacity) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id`, [o, s.label, s.date, s.start_time, s.end_time, s.cap])).rows[0].id;
      await c.query('UPDATE cc_slots SET shift_id=$2 WHERE id=$1', [s.id, sh]);
      await c.query(`INSERT INTO signups (shift_id, employee_id) SELECT $1, employee_id FROM cc_slot_signups WHERE slot_id=$2 ON CONFLICT DO NOTHING`, [sh, s.id]);
    }
    await c.query('UPDATE cc_events SET opp_id=$2, updated_at=now() WHERE id=$1', [e.id, o]);
    return o;
  });
  await audit(req.user.id, 'cc.day.post', 'cc_events:' + e.id, { opp: oppId });
  res.json({ ok: true, opp_id: oppId });
});

// ---------- reminders: owners get a push 3 days before a task is due ----------
async function tick(now = new Date()) {
  const SW = require('../sendwindow');
  await SW.loadExtra();
  if (!SW.isOpen(now)) return 0;
  const t = today();
  const due = await many(`SELECT t.id, t.title, t.owner_id, t.owner_sub_id, to_char(t.due,'YYYY-MM-DD') AS due, e.id AS event_id, e.name AS event
    FROM cc_tasks t JOIN cc_events e ON e.id=t.event_id
    WHERE t.done_at IS NULL AND t.due >= $1 AND t.due <= $2 AND (t.owner_id IS NOT NULL OR t.owner_sub_id IS NOT NULL)`, [t, SW.addDays(t, 3)]);
  let sent = 0;
  for (const x of due) {
    const key = `cctask:${x.id}:${x.due}`;
    const ins = await one(`INSERT INTO push_log (dedupe_key, kind, title) VALUES ($1,'committee','Committee task due') ON CONFLICT (dedupe_key) DO NOTHING RETURNING id`, [key]);
    if (!ins) continue;
    let ids = x.owner_id ? [x.owner_id] : [];
    if (x.owner_sub_id) ids = (await many('SELECT employee_id FROM cc_sub_members WHERE sub_id=$1', [x.owner_sub_id]).catch(() => [])).map(m => m.employee_id);
    if (!ids.length) continue;
    const day = new Date(x.due + 'T12:00:00Z').toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' });
    try { await require('../push').sendTo(ids, { title: `Due ${day}: ${x.title}`, body: `${x.event}. Check it off in the Committee hub when it's done.`, url: `/#/cc/days/${x.event_id}`, tag: key }); sent += ids.length; } catch (e) { console.error('ccdays push:', e.message); }
  }
  return sent;
}

module.exports = { name, migrate, router: r, perms, tick, TEMPLATE, who, canPlan };
