'use strict';
// Culture Committee hub: Overview and Budgets & spending, live from the preview's Committee hub (mockup v89).
// Rules (Eddie, Nov 15-16 2026):
//   - Executive-level finance view that doesn't invite "y'all are wasting money": cost per employee per month,
//     % of the annual budget used vs. how far through the year we are, and "where it goes" as a share, not dollars.
//   - Event budgets: each line has Proposed (what the team asks for), Estimated (the working budget; blank = same
//     as proposed) and Actual (adds up from receipts tied to the line).
//     Flow: Draft (propose) > Submitted > Reviewed by the Treasurer > Approved (spending) > Closed (close-out notes).
//   - Eddie, Dec 13 2026: the Treasurer REVIEWS budgets and receipts; only an Administrator (Eddie, the liaison)
//     APPROVES them. The Treasurer can still send a budget or receipt back with a note.
//     "What we used" list + CSV, and "Start next year's budgets" (proposed = last year's actual, rounded up to $5).
//   - Every expense needs a receipt photo; the Treasurer reviews it, an Administrator approves it, and nobody
//     approves their own expense. The event lead can propose and track their own event.
//   - Members see percentages only; dollars, receipts and other people's expenses are for the Treasurer and the
//     liaison (Administrators). Members can turn in their own receipts for reimbursement.
const express = require('express');
const { q, one, many, tx, audit, setting } = require('../db');
const { Bad, str, int, isoDate, oneOf, today, toCsv } = require('../util');

const name = 'ccbudget';
const CATS = [['Volunteer events', 'Supplies, shirts and food for community service days'], ['Off the clock', 'Team socials and celebrations that build connection'],
  ['Recognition', 'Thank-yous, milestones and appreciation'], ['Raffle prizes', 'Prizes that reward volunteering and training'], ['Supplies', 'Committee materials and printing']];
const KINDS = ['Culture day', 'Community impact day', 'Off the Clock', 'Family night', 'Committee event'];
const STAGES = ['Draft', 'Submitted', 'Approved', 'Closed'];
const PAY = ['Committee card', 'Reimbursement', 'Invoice'];

async function migrate(pool) {
  await pool.query(`CREATE TABLE IF NOT EXISTS cc_events (
    id serial PRIMARY KEY,
    name text NOT NULL,
    kind text NOT NULL DEFAULT 'Committee event',
    category text NOT NULL DEFAULT 'Volunteer events',
    date date NOT NULL,
    lead_id int REFERENCES employees(id),
    status text NOT NULL DEFAULT 'Draft' CHECK (status IN ('Draft','Submitted','Approved','Closed')),
    from_id int REFERENCES cc_events(id) ON DELETE SET NULL,
    approved_by int REFERENCES employees(id),
    approved_at timestamptz,
    created_by int REFERENCES employees(id),
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now())`);
  await pool.query(`CREATE TABLE IF NOT EXISTS cc_lines (
    id serial PRIMARY KEY,
    event_id int NOT NULL REFERENCES cc_events(id) ON DELETE CASCADE,
    sort int NOT NULL DEFAULT 0,
    name text NOT NULL,
    proposed numeric(10,2) NOT NULL DEFAULT 0 CHECK (proposed >= 0),
    estimated numeric(10,2) CHECK (estimated >= 0),
    note text NOT NULL DEFAULT '')`);
  await pool.query(`CREATE TABLE IF NOT EXISTS cc_expenses (
    id serial PRIMARY KEY,
    date date NOT NULL,
    vendor text NOT NULL,
    amount numeric(10,2) NOT NULL CHECK (amount > 0),
    category text NOT NULL,
    event_id int REFERENCES cc_events(id) ON DELETE SET NULL,
    line_id int REFERENCES cc_lines(id) ON DELETE SET NULL,
    paid_with text NOT NULL DEFAULT 'Committee card',
    by_id int NOT NULL REFERENCES employees(id),
    receipt bytea,
    status text NOT NULL DEFAULT 'Needs receipt' CHECK (status IN ('Needs receipt','Pending approval','Approved','Rejected')),
    decided_by int REFERENCES employees(id),
    decided_at timestamptz,
    decision_note text,
    created_at timestamptz NOT NULL DEFAULT now())`);
  await pool.query(`CREATE INDEX IF NOT EXISTS cc_expenses_event_idx ON cc_expenses(event_id)`);
  // Treasurer review (Dec 13 2026): recorded on both budgets and receipts; approval stays with Administrators.
  for (const t of ['cc_events', 'cc_expenses']) {
    await pool.query(`ALTER TABLE ${t} ADD COLUMN IF NOT EXISTS reviewed_by int REFERENCES employees(id)`);
    await pool.query(`ALTER TABLE ${t} ADD COLUMN IF NOT EXISTS reviewed_at timestamptz`);
  }
}

const num = v => (v === null || v === undefined ? null : Number(v));
const ymd = d => (d ? (typeof d === 'string' ? d.slice(0, 10) : new Date(d).toISOString().slice(0, 10)) : null);
const r2 = n => Math.round(n * 100) / 100;

// ---------- who's who ----------
// Settings: cc_budget { "<year>": amount }, cc_treasurer employee id. The liaison is any Administrator.
async function treasurerId() { const v = await setting('cc_treasurer', null); return v ? Number(v) : null; }
async function who(user) {
  const e = await one('SELECT id, culture_committee FROM employees WHERE id=$1', [user.id]);
  const roles = user.roles || [];
  const admin = roles.includes('admin');
  const treasurer = (await treasurerId()) === user.id;
  const finance = admin || treasurer;
  const member = finance || roles.includes('ccm') || !!(e && e.culture_committee);
  return { id: user.id, admin, treasurer, finance, member };
}
async function perms(user) {
  const w = await who(user);
  return [...(w.member ? ['cc.member'] : []), ...(w.finance ? ['cc.finance'] : [])];
}

const r = express.Router();
const gate = need => async (req, res, next) => {
  if (!req.user) return res.status(401).json({ error: 'Please sign in.' });
  if (req.user.must_change) return res.status(403).json({ error: 'Please set a new password first.', mustChange: true });
  req.cc = await who(req.user);
  if (!req.cc[need]) return res.status(403).json({ error: need === 'finance' ? 'Only the Treasurer and the liaison can do that.' : 'This is for Culture Committee members.' });
  next();
};
const member = gate('member');
const finance = gate('finance');
const nameOf = async id => (id ? ((await one(`SELECT first_name || ' ' || last_name AS n FROM employees WHERE id=$1`, [id])) || {}).n || null : null);
async function notify(ids, msg) { if (!ids.length) return; try { await require('../push').sendTo(ids, msg); } catch (err) { console.error('cc push:', err.message); } }
const adminIds = async () => (await many(`SELECT id FROM employees WHERE active AND 'admin' = ANY(roles)`)).map(x => x.id);

// ---------- money ----------
async function eventsWithTotals(where = 'TRUE', args = []) {
  const ev = await many(`SELECT e.*, to_char(e.date,'YYYY-MM-DD') AS d, l.first_name || ' ' || l.last_name AS lead_name,
      rv.first_name || ' ' || rv.last_name AS reviewed_name, ap.first_name || ' ' || ap.last_name AS approved_name
    FROM cc_events e LEFT JOIN employees l ON l.id=e.lead_id LEFT JOIN employees rv ON rv.id=e.reviewed_by LEFT JOIN employees ap ON ap.id=e.approved_by
    WHERE ${where} ORDER BY e.date, e.id`, args);
  if (!ev.length) return [];
  const ids = ev.map(e => e.id);
  const lines = await many(`SELECT * FROM cc_lines WHERE event_id = ANY($1::int[]) ORDER BY sort, id`, [ids]);
  const act = await many(`SELECT event_id, line_id, sum(amount)::numeric AS a FROM cc_expenses WHERE event_id = ANY($1::int[]) AND status <> 'Rejected' GROUP BY event_id, line_id`, [ids]);
  return ev.map(e => {
    const L = lines.filter(l => l.event_id === e.id).map(l => ({ id: l.id, name: l.name, proposed: num(l.proposed), estimated: num(l.estimated), note: l.note,
      actual: r2(act.filter(a => a.event_id === e.id && a.line_id === l.id).reduce((s, a) => s + Number(a.a), 0)) }));
    const prop = r2(L.reduce((s, l) => s + l.proposed, 0));
    const hasEst = L.some(l => l.estimated !== null);
    const est = hasEst ? r2(L.reduce((s, l) => s + (l.estimated === null ? l.proposed : l.estimated), 0)) : 0;
    const actual = r2(act.filter(a => a.event_id === e.id).reduce((s, a) => s + Number(a.a), 0));
    const unassigned = r2(act.filter(a => a.event_id === e.id && (a.line_id === null || !L.some(l => l.id === a.line_id))).reduce((s, a) => s + Number(a.a), 0));
    const base = hasEst ? est : prop;
    return { id: e.id, name: e.name, kind: e.kind, category: e.category, date: e.d, lead_id: e.lead_id, lead: e.lead_name, status: e.status, from_id: e.from_id,
      reviewed: e.reviewed_at ? { by: e.reviewed_name, at: ymd(e.reviewed_at) } : null, approved: e.approved_at ? { by: e.approved_name, at: ymd(e.approved_at) } : null,
      lines: L, proposed: prop, estimated: hasEst ? est : null, actual, unassigned, budget: base, pct: base ? Math.round(actual / base * 100) : (actual ? 100 : 0) };
  });
}
// What a member who isn't the Treasurer, liaison or the event's lead sees: percentages only.
const memberEvent = (e, me) => ({ id: e.id, name: e.name, kind: e.kind, category: e.category, date: e.date, lead: e.lead, status: e.status, reviewed: !!e.reviewed, pct: e.pct, mine: e.lead_id === me });
const canEditOwn = (cc, e) => cc.finance || e.lead_id === cc.id;

async function yearBudget(y) { const b = await setting('cc_budget', {}); return b && b[y] !== undefined ? Number(b[y]) : null; }

// ================= hub =================
r.get('/cc/hub', member, async (req, res) => {
  const cc = req.cc;
  const on = today(); const y = Number(on.slice(0, 4)); const from = `${y}-01-01`, to = `${y}-12-31`;
  const budget = await yearBudget(y);
  const spent = Number((await one(`SELECT COALESCE(sum(amount),0) AS s FROM cc_expenses WHERE status <> 'Rejected' AND date BETWEEN $1 AND $2`, [from, to])).s);
  const byCat = await many(`SELECT category, sum(amount)::numeric AS s FROM cc_expenses WHERE status <> 'Rejected' AND date BETWEEN $1 AND $2 GROUP BY category`, [from, to]);
  const headcount = (await one(`SELECT count(*)::int AS n FROM employees WHERE active AND emp_no NOT LIKE 'D-%'`)).n;
  const monthsIn = Number(on.slice(5, 7));
  const yrPct = Math.round((new Date(on + 'T12:00:00Z') - new Date(from + 'T00:00:00Z')) / (365 * 864e5) * 100);
  const impact = await one(`SELECT COALESCE(round(sum(h.minutes)/60.0),0)::int AS hours, count(DISTINCT h.employee_id)::int AS people,
      count(DISTINCT COALESCE(n.id::text, lower(h.org_name)))::int AS nonprofits, count(DISTINCT COALESCE(h.opp_id::text, h.date::text || lower(COALESCE(h.org_name,''))))::int AS events
    FROM hours h JOIN employees e ON e.id=h.employee_id LEFT JOIN opportunities o ON o.id=h.opp_id LEFT JOIN nonprofits n ON n.id=o.nonprofit_id
    WHERE h.status='approved' AND h.date BETWEEN $1 AND $2 AND e.emp_no NOT LIKE 'D-%'`, [from, to]);
  const evs = await eventsWithTotals();
  const overview = { year: y, perEmployeeMonth: headcount && monthsIn ? r2(spent / headcount / monthsIn) : 0, pct: budget ? Math.round(spent / budget * 100) : null, yrPct,
    whereItGoes: CATS.map(([c, d]) => { const v = Number((byCat.find(x => x.category === c) || { s: 0 }).s); return { c, d, pct: spent ? Math.round(v / spent * 100) : 0 }; }), impact };
  const tr = await treasurerId();
  const base = { role: cc, overview, treasurer: await nameOf(tr), cats: CATS, kinds: KINDS, pay: PAY };
  if (!cc.finance) {
    const mine = await many(`SELECT x.id, to_char(x.date,'YYYY-MM-DD') AS date, x.vendor, x.amount, x.category, x.status, x.decision_note, e.name AS event, x.receipt IS NOT NULL AS has_receipt
      FROM cc_expenses x LEFT JOIN cc_events e ON e.id=x.event_id WHERE x.by_id=$1 ORDER BY x.date DESC, x.id DESC`, [cc.id]);
    return res.json({ ...base, events: evs.map(e => memberEvent(e, cc.id)), myExpenses: mine.map(x => ({ ...x, amount: Number(x.amount) })),
      eventsForReceipts: evs.filter(e => e.status !== 'Closed').map(e => ({ id: e.id, name: e.name, lines: e.lead_id === cc.id ? e.lines.map(l => ({ id: l.id, name: l.name })) : [] })) });
  }
  const committed = r2(evs.filter(e => e.date.startsWith(String(y)) && e.status !== 'Draft').reduce((s, e) => s + Math.max(0, e.budget - e.actual), 0));
  // Needs attention: the Treasurer's queue is what isn't reviewed yet; an Administrator's is everything waiting.
  const needs = cc.admin
    ? (await one(`SELECT count(*)::int AS n FROM cc_expenses WHERE status IN ('Needs receipt','Pending approval')`)).n + evs.filter(e => e.status === 'Submitted').length
    : (await one(`SELECT count(*)::int AS n FROM cc_expenses WHERE status='Pending approval' AND reviewed_at IS NULL AND by_id <> $1`, [cc.id])).n + evs.filter(e => e.status === 'Submitted' && !e.reviewed).length;
  res.json({ ...base, budget, spent: r2(spent), committed, needs, headcount, events: evs, expenses: await expenseList(), used: usedRows(evs, y), openPast: evs.filter(e => e.date.startsWith(String(y)) && e.status !== 'Closed' && e.date < on).length,
    members: await many(`SELECT id, first_name || ' ' || last_name AS name FROM employees WHERE active AND (culture_committee OR 'ccm' = ANY(roles) OR 'admin' = ANY(roles)) AND emp_no NOT LIKE 'D-%' ORDER BY last_name, first_name`) });
});
async function expenseList(where = 'TRUE', args = []) {
  const rows = await many(`SELECT x.id, to_char(x.date,'YYYY-MM-DD') AS date, x.vendor, x.amount, x.category, x.event_id, x.line_id, x.paid_with, x.status, x.decision_note, x.by_id,
      b.first_name || ' ' || b.last_name AS by, e.name AS event, l.name AS line, x.receipt IS NOT NULL AS has_receipt, d.first_name || ' ' || d.last_name AS decided_by_name,
      rv.first_name || ' ' || rv.last_name AS reviewed_by_name, to_char(x.reviewed_at,'YYYY-MM-DD') AS reviewed_on
    FROM cc_expenses x JOIN employees b ON b.id=x.by_id LEFT JOIN cc_events e ON e.id=x.event_id LEFT JOIN cc_lines l ON l.id=x.line_id LEFT JOIN employees d ON d.id=x.decided_by
    LEFT JOIN employees rv ON rv.id=x.reviewed_by
    WHERE ${where} ORDER BY x.date DESC, x.id DESC`, args);
  return rows.map(x => ({ ...x, amount: Number(x.amount) }));
}
function usedRows(evs, y) {
  return evs.filter(e => e.status === 'Closed' && e.date.startsWith(String(y))).flatMap(e => e.lines.map(l => ({ event: e.name, event_id: e.id, line: l.name, proposed: l.proposed, actual: l.actual, note: l.note })));
}

// ================= events =================
r.get('/cc/events/:id', member, async (req, res) => {
  const [e] = await eventsWithTotals('e.id=$1', [int(req.params.id, 'id', { min: 1 })]);
  if (!e) throw new Bad('That event was not found.', 404);
  if (!canEditOwn(req.cc, e)) return res.json({ event: memberEvent(e, req.cc.id), full: false, role: req.cc });
  const ex = await expenseList('x.event_id=$1', [e.id]);
  res.json({ event: e, expenses: ex, full: true, role: req.cc, cats: CATS, pay: PAY });
});
function readLines(list) {
  return (Array.isArray(list) ? list : []).slice(0, 30).map((l, i) => {
    const amt = (v, n) => { if (v === null || v === undefined || v === '') return null; const x = Number(v); if (!Number.isFinite(x) || x < 0 || x > 1e6) throw new Bad(`${n} on line ${i + 1} is not valid.`); return r2(x); };
    return { id: l.id ? int(l.id, 'line', { min: 1 }) : null, name: str(l.name, `Line ${i + 1} name`, { max: 80 }), proposed: amt(l.proposed, 'Proposed') || 0, estimated: amt(l.estimated, 'Estimated'), note: String(l.note || '').trim().slice(0, 300) };
  });
}
r.post('/cc/events', finance, async (req, res) => {
  const b = req.body;
  const nm = str(b.name, 'Name', { max: 120 });
  const kind = oneOf(b.kind || 'Committee event', 'Kind', KINDS);
  const cat = oneOf(b.category || CATS[0][0], 'Budget category', CATS.map(c => c[0]));
  const date = isoDate(b.date, 'Date');
  const lead = b.lead_id ? int(b.lead_id, 'Lead', { min: 1 }) : null;
  const lines = readLines(b.lines);
  const id = await tx(async c => {
    const e = (await c.query(`INSERT INTO cc_events (name, kind, category, date, lead_id, created_by) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id`, [nm, kind, cat, date, lead, req.user.id])).rows[0].id;
    for (const [i, l] of lines.entries()) await c.query(`INSERT INTO cc_lines (event_id, sort, name, proposed) VALUES ($1,$2,$3,$4)`, [e, i, l.name, l.proposed]);
    return e;
  });
  await audit(req.user.id, 'cc.event.create', 'cc_events:' + id, { name: nm });
  res.json({ id });
});
r.put('/cc/events/:id', finance, async (req, res) => {
  const id = int(req.params.id, 'id', { min: 1 });
  const b = req.body;
  const row = await one(`UPDATE cc_events SET name=$2, kind=$3, category=$4, date=$5, lead_id=$6, updated_at=now() WHERE id=$1 RETURNING id`,
    [id, str(b.name, 'Name', { max: 120 }), oneOf(b.kind, 'Kind', KINDS), oneOf(b.category, 'Budget category', CATS.map(c => c[0])), isoDate(b.date, 'Date'), b.lead_id ? int(b.lead_id, 'Lead', { min: 1 }) : null]);
  if (!row) throw new Bad('That event was not found.', 404);
  res.json({ ok: true });
});
// Save the budget lines. Who can change what depends on the stage:
// lead or finance edit names/proposed while Draft or Submitted; finance sets Estimated until Closed; close-out notes once Approved.
r.put('/cc/events/:id/lines', member, async (req, res) => {
  const [e] = await eventsWithTotals('e.id=$1', [int(req.params.id, 'id', { min: 1 })]);
  if (!e) throw new Bad('That event was not found.', 404);
  if (!canEditOwn(req.cc, e)) throw new Bad('Only the event lead, the Treasurer and the liaison can change this budget.', 403);
  const lines = readLines(req.body.lines);
  const editProp = e.status === 'Draft' || e.status === 'Submitted';
  const editEst = req.cc.finance && e.status !== 'Closed';
  const editNote = e.status === 'Approved' || e.status === 'Closed';
  await tx(async c => {
    const keep = new Set();
    for (const [i, l] of lines.entries()) {
      const cur = l.id ? e.lines.find(x => x.id === l.id) : null;
      if (l.id && !cur) throw new Bad('A budget line was not found. Reload and try again.');
      if (!cur && !editProp) throw new Bad('Lines can only be added before the budget is approved.');
      const v = {
        name: editProp ? l.name : cur.name, proposed: editProp ? l.proposed : cur.proposed,
        estimated: editEst ? l.estimated : (cur ? cur.estimated : null), note: editNote ? l.note : (cur ? cur.note : '')
      };
      if (cur) { await c.query(`UPDATE cc_lines SET sort=$2, name=$3, proposed=$4, estimated=$5, note=$6 WHERE id=$1`, [cur.id, i, v.name, v.proposed, v.estimated, v.note]); keep.add(cur.id); }
      else { const nid = (await c.query(`INSERT INTO cc_lines (event_id, sort, name, proposed, estimated, note) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id`, [e.id, i, v.name, v.proposed, v.estimated, v.note])).rows[0].id; keep.add(nid); }
    }
    const gone = e.lines.filter(l => !keep.has(l.id));
    if (gone.length && !editProp) throw new Bad('Lines can only be removed before the budget is approved.');
    for (const l of gone) await c.query('DELETE FROM cc_lines WHERE id=$1', [l.id]);
    await c.query('UPDATE cc_events SET updated_at=now() WHERE id=$1', [e.id]);
  });
  res.json({ ok: true });
});
// Approving a budget is an Administrator's job (Eddie, Dec 13 2026); the Treasurer reviews (POST .../review) or sends it back.
const MOVES = { 'Draft>Submitted': 'own', 'Submitted>Approved': 'admin', 'Submitted>Draft': 'finance', 'Approved>Closed': 'own', 'Closed>Approved': 'finance' };
const MOVE_ERR = { finance: 'Only the Treasurer and the liaison can do that.', admin: 'The Treasurer reviews budgets. Only an Administrator approves them.', own: 'Only the event lead, the Treasurer and the liaison can do that.' };
r.post('/cc/events/:id/status', member, async (req, res) => {
  const [e] = await eventsWithTotals('e.id=$1', [int(req.params.id, 'id', { min: 1 })]);
  if (!e) throw new Bad('That event was not found.', 404);
  const to = oneOf(req.body.status, 'Status', STAGES);
  const who = MOVES[e.status + '>' + to];
  if (!who) throw new Bad(`A budget that is ${e.status.toLowerCase()} can't move to ${to.toLowerCase()}.`);
  if (who === 'finance' ? !req.cc.finance : who === 'admin' ? !req.cc.admin : !canEditOwn(req.cc, e)) throw new Bad(MOVE_ERR[who], 403);
  if (to === 'Submitted' && !e.lines.length) throw new Bad('Add at least one budget line first.');
  const approving = to === 'Approved' && e.status === 'Submitted';
  // Sending back or resubmitting clears the Treasurer's review, so a changed budget gets a fresh look.
  const clearReview = to === 'Draft' || to === 'Submitted';
  await q(`UPDATE cc_events SET status=$2, updated_at=now()${approving ? ', approved_by=$3, approved_at=now()' : ''}${clearReview ? ', reviewed_by=NULL, reviewed_at=NULL' : ''} WHERE id=$1`, approving ? [e.id, to, req.user.id] : [e.id, to]);
  await audit(req.user.id, 'cc.event.' + to.toLowerCase(), 'cc_events:' + e.id, { from: e.status });
  if (to === 'Submitted') {
    const tr = await treasurerId();
    const ids = [...new Set([...(tr ? [tr] : []), ...(await adminIds())])].filter(x => x !== req.user.id);
    await notify(ids, { title: 'Budget submitted', body: `${e.name}: proposed $${e.proposed.toLocaleString('en-US')}. The Treasurer reviews it, then an Administrator approves it.`, url: `/#/cc/event/${e.id}` });
  }
  res.json({ ok: true });
});
// Treasurer review: "I've looked at it." It doesn't approve anything; an Administrator still approves.
r.post('/cc/events/:id/review', finance, async (req, res) => {
  const [e] = await eventsWithTotals('e.id=$1', [int(req.params.id, 'id', { min: 1 })]);
  if (!e) throw new Bad('That event was not found.', 404);
  if (e.status !== 'Submitted') throw new Bad('Only a submitted budget can be reviewed.');
  if (e.reviewed) throw new Bad('This budget was already reviewed.');
  await q('UPDATE cc_events SET reviewed_by=$2, reviewed_at=now(), updated_at=now() WHERE id=$1', [e.id, req.user.id]);
  await audit(req.user.id, 'cc.event.reviewed', 'cc_events:' + e.id);
  await notify((await adminIds()).filter(x => x !== req.user.id), { title: 'Budget ready for your approval', body: `${e.name} was reviewed by ${await nameOf(req.user.id)}.`, url: `/#/cc/event/${e.id}` });
  res.json({ ok: true });
});
async function copyNext(c, e, by) {
  const ny = String(Number(e.date.slice(0, 4)) + 1) + e.date.slice(4);
  if ((await c.query('SELECT 1 FROM cc_events WHERE from_id=$1', [e.id])).rows[0]) return null;
  const id = (await c.query(`INSERT INTO cc_events (name, kind, category, date, lead_id, from_id, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id`,
    [e.name, e.kind, e.category, ny === `${ny.slice(0, 4)}-02-29` ? ny.slice(0, 8) + '28' : ny, e.lead_id, e.id, by])).rows[0].id;
  for (const [i, l] of e.lines.entries()) await c.query(`INSERT INTO cc_lines (event_id, sort, name, proposed, note) VALUES ($1,$2,$3,$4,$5)`, [id, i, l.name, Math.ceil(l.actual / 5) * 5, l.note ? 'Last year: ' + l.note : '']);
  return id;
}
r.post('/cc/events/:id/copy-next', finance, async (req, res) => {
  const [e] = await eventsWithTotals('e.id=$1', [int(req.params.id, 'id', { min: 1 })]);
  if (!e) throw new Bad('That event was not found.', 404);
  if (e.status !== 'Closed') throw new Bad('Close out the event first.');
  const id = await tx(c => copyNext(c, e, req.user.id));
  if (!id) throw new Bad('This event was already copied to next year.');
  res.json({ id });
});
r.post('/cc/copy-next-all', finance, async (req, res) => {
  const y = int(req.body.year || today().slice(0, 4), 'Year', { min: 2000, max: 2100 });
  const evs = (await eventsWithTotals(`e.status='Closed' AND to_char(e.date,'YYYY')=$1`, [String(y)]));
  let n = 0;
  await tx(async c => { for (const e of evs) if (await copyNext(c, e, req.user.id)) n++; });
  res.json({ created: n });
});
r.delete('/cc/events/:id', finance, async (req, res) => {
  const id = int(req.params.id, 'id', { min: 1 });
  if ((await one('SELECT 1 FROM cc_expenses WHERE event_id=$1 LIMIT 1', [id]))) throw new Bad('This event has expenses, so it can’t be deleted.');
  await q('DELETE FROM cc_events WHERE id=$1', [id]);
  await audit(req.user.id, 'cc.event.delete', 'cc_events:' + id, {});
  res.json({ ok: true });
});

// ================= expenses =================
function readReceipt(v) {
  if (v === undefined || v === null || v === '') return null;
  const m = /^data:image\/jpeg;base64,([A-Za-z0-9+/=]+)$/.exec(String(v));
  if (!m) throw new Bad('The receipt photo could not be read. Try a different photo.');
  const buf = Buffer.from(m[1], 'base64');
  if (!(buf[0] === 0xff && buf[1] === 0xd8)) throw new Bad('The receipt photo could not be read. Try a different photo.');
  if (buf.length > 1500 * 1024) throw new Bad('The receipt photo is too large.');
  return buf;
}
r.post('/cc/expenses', member, async (req, res) => {
  const b = req.body;
  const amount = Number(b.amount);
  if (!Number.isFinite(amount) || amount <= 0 || amount > 100000) throw new Bad('Enter the amount.');
  const evId = b.event_id ? int(b.event_id, 'Event', { min: 1 }) : null;
  let lineId = b.line_id ? int(b.line_id, 'Budget line', { min: 1 }) : null;
  if (evId) {
    const e = await one('SELECT status FROM cc_events WHERE id=$1', [evId]);
    if (!e) throw new Bad('That event was not found.');
    if (e.status === 'Closed') throw new Bad('That event is closed out. Ask the Treasurer to reopen it.');
    if (lineId && !(await one('SELECT 1 FROM cc_lines WHERE id=$1 AND event_id=$2', [lineId, evId]))) lineId = null;
  } else lineId = null;
  const receipt = readReceipt(b.receipt);
  const row = await one(`INSERT INTO cc_expenses (date, vendor, amount, category, event_id, line_id, paid_with, by_id, receipt, status) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING id`,
    [isoDate(b.date, 'Date'), str(b.vendor, 'Vendor or what it was', { max: 120 }), r2(amount), oneOf(b.category, 'Category', CATS.map(c => c[0])), evId, lineId,
      oneOf(b.paid_with || PAY[0], 'Paid with', PAY), req.user.id, receipt, receipt ? 'Pending approval' : 'Needs receipt']);
  await audit(req.user.id, 'cc.expense.add', 'cc_expenses:' + row.id, { amount: r2(amount) });
  res.json({ id: row.id, status: receipt ? 'Pending approval' : 'Needs receipt' });
});
r.post('/cc/expenses/:id/receipt', member, async (req, res) => {
  const id = int(req.params.id, 'id', { min: 1 });
  const x = await one('SELECT by_id, status FROM cc_expenses WHERE id=$1', [id]);
  if (!x) throw new Bad('That expense was not found.', 404);
  if (x.by_id !== req.user.id && !req.cc.finance) throw new Bad("You can only add a receipt to your own expense.", 403);
  const buf = readReceipt(req.body.receipt);
  if (!buf) throw new Bad('Add the receipt photo.');
  await q(`UPDATE cc_expenses SET receipt=$2, reviewed_by=CASE WHEN status='Approved' THEN reviewed_by END, reviewed_at=CASE WHEN status='Approved' THEN reviewed_at END,
    status=CASE WHEN status IN ('Needs receipt','Rejected') THEN 'Pending approval' ELSE status END WHERE id=$1`, [id, buf]);
  res.json({ ok: true });
});
r.get('/cc/expenses/:id/receipt', member, async (req, res) => {
  const x = await one('SELECT by_id, receipt FROM cc_expenses WHERE id=$1', [int(req.params.id, 'id', { min: 1 })]);
  if (!x || !x.receipt) return res.status(404).end();
  if (x.by_id !== req.user.id && !req.cc.finance) return res.status(403).end();
  res.set('Cache-Control', 'private, max-age=300').type('image/jpeg').send(x.receipt);
});
// Approve (Administrators only) or send back (the Treasurer can send back during review).
r.post('/cc/expenses/:id/status', finance, async (req, res) => {
  const id = int(req.params.id, 'id', { min: 1 });
  const to = oneOf(req.body.status, 'Status', ['Approved', 'Rejected']);
  const x = await one('SELECT by_id, status, receipt IS NOT NULL AS has FROM cc_expenses WHERE id=$1', [id]);
  if (!x) throw new Bad('That expense was not found.', 404);
  if (to === 'Approved' && !req.cc.admin) throw new Bad('The Treasurer reviews receipts. Only an Administrator approves them.', 403);
  if (x.by_id === req.user.id) throw new Bad('Someone else has to approve your own expense.');
  if (to === 'Approved' && !x.has) throw new Bad('This expense needs a receipt before it can be approved.');
  const note = to === 'Rejected' ? str(req.body.note, 'Reason', { max: 300 }) : null;
  await q(`UPDATE cc_expenses SET status=$2, decided_by=$3, decided_at=now(), decision_note=$4 WHERE id=$1`, [id, to, req.user.id, note]);
  await audit(req.user.id, 'cc.expense.' + to.toLowerCase(), 'cc_expenses:' + id, note ? { note } : null);
  res.json({ ok: true });
});
r.post('/cc/expenses/:id/review', finance, async (req, res) => {
  const id = int(req.params.id, 'id', { min: 1 });
  const x = await one('SELECT by_id, status, reviewed_at, vendor, amount FROM cc_expenses WHERE id=$1', [id]);
  if (!x) throw new Bad('That expense was not found.', 404);
  if (x.by_id === req.user.id) throw new Bad('Someone else has to review your own expense.');
  if (x.status !== 'Pending approval') throw new Bad('Only a receipt waiting for approval can be reviewed.');
  if (x.reviewed_at) throw new Bad('This receipt was already reviewed.');
  await q('UPDATE cc_expenses SET reviewed_by=$2, reviewed_at=now() WHERE id=$1', [id, req.user.id]);
  await audit(req.user.id, 'cc.expense.reviewed', 'cc_expenses:' + id);
  res.json({ ok: true });
});
r.get('/cc/expenses.csv', finance, async (req, res) => {
  const y = req.query.year ? int(req.query.year, 'Year', { min: 2000, max: 2100 }) : Number(today().slice(0, 4));
  const rows = await expenseList(`to_char(x.date,'YYYY')=$1`, [String(y)]);
  res.type('text/csv').set('Content-Disposition', `attachment; filename="committee-expenses-${y}.csv"`)
    .send(toCsv(['Date', 'Vendor', 'Amount', 'Category', 'Event', 'Budget line', 'Paid with', 'Submitted by', 'Status', 'Reviewed by', 'Decided by', 'Receipt'],
      rows.map(x => [x.date, x.vendor, x.amount.toFixed(2), x.category, x.event || '', x.line || '', x.paid_with, x.by, x.status, x.reviewed_by_name || '', x.decided_by_name || '', x.has_receipt ? 'Yes' : 'No'])));
});
r.get('/cc/used.csv', finance, async (req, res) => {
  const y = req.query.year ? int(req.query.year, 'Year', { min: 2000, max: 2100 }) : Number(today().slice(0, 4));
  const evs = await eventsWithTotals();
  const ex = await many(`SELECT line_id, string_agg(vendor, ', ' ORDER BY date) AS items FROM cc_expenses WHERE status <> 'Rejected' AND line_id IS NOT NULL GROUP BY line_id`);
  const rows = evs.filter(e => e.status === 'Closed' && e.date.startsWith(String(y))).flatMap(e => e.lines.map(l => [e.name, e.date, l.name, l.proposed.toFixed(2), l.estimated === null ? '' : l.estimated.toFixed(2), l.actual.toFixed(2), (ex.find(x => x.line_id === l.id) || {}).items || '', l.note]));
  res.type('text/csv').set('Content-Disposition', `attachment; filename="what-we-used-${y}.csv"`).send(toCsv(['Event', 'Date', 'Line', 'Proposed', 'Estimated', 'Actual', 'What we bought', 'Note for next year'], rows));
});

// ================= settings (Administrators) =================
r.put('/cc/settings', finance, async (req, res) => {
  if (!req.cc.admin) throw new Bad('Only an Administrator can change the budget or the Treasurer.', 403);
  const y = int(req.body.year || today().slice(0, 4), 'Year', { min: 2000, max: 2100 });
  const all = (await setting('cc_budget', {})) || {};
  if (req.body.budget !== undefined) {
    if (req.body.budget === null || req.body.budget === '') delete all[y];
    else { const b = Number(req.body.budget); if (!Number.isFinite(b) || b < 0 || b > 1e7) throw new Bad('Enter the annual budget.'); all[y] = r2(b); }
    await q(`INSERT INTO settings (key, value) VALUES ('cc_budget', $1) ON CONFLICT (key) DO UPDATE SET value=EXCLUDED.value`, [JSON.stringify(all)]);
  }
  if (req.body.treasurer_id !== undefined) {
    const t = req.body.treasurer_id ? int(req.body.treasurer_id, 'Treasurer', { min: 1 }) : null;
    await q(`INSERT INTO settings (key, value) VALUES ('cc_treasurer', $1) ON CONFLICT (key) DO UPDATE SET value=EXCLUDED.value`, [JSON.stringify(t)]);
  }
  await audit(req.user.id, 'cc.settings', 'settings:cc', { year: y, budget: all[y], treasurer_id: req.body.treasurer_id });
  res.json({ ok: true });
});

module.exports = { name, migrate, router: r, perms, eventsWithTotals, CATS };
