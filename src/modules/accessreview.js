'use strict';
// Annual user access review (Eddie, Dec 16 2026). The report of who holds which access lives in src/access-review.js;
// this module is the admin page's API, the exports used as audit evidence, and review cycles:
//   1. An Administrator starts a cycle and picks the reviewer from the employee list (never a typed name).
//      The access of everyone in scope is copied into the cycle, so the record shows what was reviewed.
//   2. The reviewer marks each person Keep, Remove all, or Remove some, with a comment for any removal.
//      Nobody decides their own access: another Administrator decides the reviewer's own line.
//   3. The reviewer signs off (timestamped). Removals then apply right away or wait in a queue for an Administrator,
//      whichever was chosen when the cycle started. Access the app can't remove by itself is queued as manual follow-up.
//   4. An Administrator closes the cycle once every removal is applied or marked done. Cycles are never deleted.
// Who: Administrators run it. Compliance sees and exports everything, read-only. The reviewer sees their own cycle.
// Other features add their access by exporting accessSources from their module (see src/access-review.js).
const express = require('express');
const PDFDocument = require('pdfkit');
const { q, one, many, tx, audit } = require('../db');
const A = require('../auth');
const AR = require('../access-review');
const security = require('../security');
const { Bad, str, int, isoDate, oneOf, toCsv } = require('../util');

const name = 'accessreview';
const r = express.Router();

async function migrate(pool) {
  await pool.query(`CREATE TABLE IF NOT EXISTS access_review_cycles (
    id serial PRIMARY KEY,
    name text NOT NULL,
    reviewer_id int NOT NULL REFERENCES employees(id),
    due_on date,
    scope text NOT NULL DEFAULT 'elevated' CHECK (scope IN ('elevated','all')),
    on_signoff text NOT NULL DEFAULT 'queue' CHECK (on_signoff IN ('queue','apply')),
    status text NOT NULL DEFAULT 'open' CHECK (status IN ('open','signed_off','closed','cancelled')),
    started_by int NOT NULL REFERENCES employees(id),
    started_at timestamptz NOT NULL DEFAULT now(),
    summary jsonb,
    signed_off_by int REFERENCES employees(id),
    signed_off_at timestamptz,
    signoff_ip text,
    attestation text,
    closed_by int REFERENCES employees(id),
    closed_at timestamptz,
    close_note text,
    reviewer_log jsonb NOT NULL DEFAULT '[]')`);
  // Only one cycle is in progress at a time.
  await pool.query(`CREATE UNIQUE INDEX IF NOT EXISTS access_review_one_open ON access_review_cycles ((true)) WHERE status IN ('open','signed_off')`);
  await pool.query(`CREATE TABLE IF NOT EXISTS access_review_rows (
    id serial PRIMARY KEY,
    cycle_id int NOT NULL REFERENCES access_review_cycles(id),
    employee_id int NOT NULL REFERENCES employees(id),
    snapshot jsonb NOT NULL,
    decision text CHECK (decision IN ('keep','remove','change')),
    remove_keys text[] NOT NULL DEFAULT '{}',
    comment text,
    decided_by int REFERENCES employees(id),
    decided_at timestamptz,
    UNIQUE (cycle_id, employee_id))`);
  await pool.query(`CREATE TABLE IF NOT EXISTS access_review_removals (
    id serial PRIMARY KEY,
    cycle_id int NOT NULL REFERENCES access_review_cycles(id),
    row_id int NOT NULL REFERENCES access_review_rows(id),
    employee_id int NOT NULL REFERENCES employees(id),
    item_key text NOT NULL,
    access text NOT NULL,
    removable boolean NOT NULL,
    status text NOT NULL DEFAULT 'queued' CHECK (status IN ('queued','applied','done','failed')),
    result text,
    done_by int REFERENCES employees(id),
    done_at timestamptz,
    UNIQUE (row_id, item_key))`);
}

// ---------------- who can do what ----------------
const isAdmin = u => (u?.roles || []).includes('admin');
const canView = u => A.can(u, 'access.view');
async function openCycleFor(u) {
  return u ? one(`SELECT id FROM access_review_cycles WHERE reviewer_id=$1 AND status='open' ORDER BY id DESC LIMIT 1`, [u.id]) : null;
}
async function perms(user) {
  const p = [];
  if (canView(user)) p.push('access.view');
  if (isAdmin(user)) p.push('access.manage');
  if (!canView(user) && (await openCycleFor(user))) p.push('access.decide');
  return p;
}
const signedIn = (req, res, next) => {
  if (!req.user) return res.status(401).json({ error: 'Please sign in.' });
  if (req.user.must_change) return res.status(403).json({ error: 'Please set a new password first.', mustChange: true });
  next();
};
const view = (req, res, next) => signedIn(req, res, () => (canView(req.user) ? next() : res.status(403).json({ error: 'The access review is for Administrators and Compliance.' })));
const manage = (req, res, next) => signedIn(req, res, () => (isAdmin(req.user) ? next() : res.status(403).json({ error: 'Only Administrators can do that.' })));
// A cycle: anyone who can view the access review, or that cycle's reviewer.
async function cycleFor(req) {
  const id = int(req.params.id, 'Review', { min: 1 });
  const c = await one(`SELECT c.*, to_char(c.due_on,'YYYY-MM-DD') AS due_on, rv.first_name || ' ' || rv.last_name AS reviewer, rv.totp_enabled_at IS NOT NULL AS reviewer_two_step,
      sb.first_name || ' ' || sb.last_name AS started_by_name, so.first_name || ' ' || so.last_name AS signed_off_by_name, cb.first_name || ' ' || cb.last_name AS closed_by_name
    FROM access_review_cycles c JOIN employees rv ON rv.id=c.reviewer_id JOIN employees sb ON sb.id=c.started_by
    LEFT JOIN employees so ON so.id=c.signed_off_by LEFT JOIN employees cb ON cb.id=c.closed_by WHERE c.id=$1`, [id]);
  if (!c) throw new Bad('That review was not found.', 404);
  if (!canView(req.user) && c.reviewer_id !== req.user.id) throw new Bad("You don't have access to that.", 403);
  return c;
}
const pname = u => `${u.first_name} ${u.last_name}`;

// ---------------- the live report ----------------
const filters = qy => ({ q: String(qy.q || '').slice(0, 60), source: String(qy.source || ''), flag: String(qy.flag || ''), market: String(qy.market || ''), status: String(qy.status || '') });
const fmtTs = d => (d ? new Date(d).toLocaleString('en-US', { timeZone: 'America/Chicago', year: 'numeric', month: '2-digit', day: '2-digit', hour: 'numeric', minute: '2-digit' }) : '');
const fmtDay = d => (d ? new Date(d).toLocaleDateString('en-US', { timeZone: 'America/Chicago', year: 'numeric', month: '2-digit', day: '2-digit' }) : '');
const flagText = p => p.flags.map(f => AR.FLAG_LABEL[f] || f).join('; ');

r.get('/admin/access-review', view, async (req, res) => {
  const every = req.query.every === '1';
  const rep = await AR.build({ everyAccount: every });
  const f = filters(req.query);
  const people = AR.filter(rep.people, f);
  if (req.query.format === 'csv' || req.query.format === 'pdf') {
    await security.exported(req, `access review (${req.query.format})`, people.length, { detail: { filters: f, every } });
    await audit(req.user.id, 'access_review.export', 'access-review', { format: req.query.format, people: people.length, filters: f, every });
    const stamp = rep.generated_at.slice(0, 10);
    if (req.query.format === 'csv') {
      res.set('Cache-Control', 'no-store').type('text/csv').attachment(`cnb-user-access-review-${stamp}.csv`);
      return res.send(reportCsv(people, rep, pname(req.user)));
    }
    const buf = await reportPdf({ title: 'User Access Review', subtitle: `Who holds which access in Community Connection · generated ${fmtTs(rep.generated_at)} Central by ${pname(req.user)}`, people, rep, f, every });
    return res.set('Cache-Control', 'no-store').type('application/pdf').attachment(`cnb-user-access-review-${stamp}.pdf`).send(buf);
  }
  const markets = (await many('SELECT name FROM markets ORDER BY id')).map(x => x.name);
  res.json({ ...rep, people, total: rep.people.length, filters: f, markets, flag_labels: AR.FLAG_LABEL, manage: isAdmin(req.user) });
});

function reportCsv(people, rep, by) {
  const rows = [];
  for (const p of people) {
    const base = [p.name, p.emp_no, p.username || '', p.active ? 'Current' : 'Former', p.market, p.branch || '', p.department || '', p.title || '',
      p.two_step ? 'Yes' : 'No', fmtTs(p.last_sign_in), p.days_since == null ? 'Never' : p.days_since, flagText(p)];
    for (const i of p.items) rows.push([...base, i.sourceLabel, i.access, i.detail, i.expires_on || '', i.removable ? 'In the app' : 'Manual']);
  }
  const head = ['Employee', 'Employee number', 'Username', 'Status', 'Market', 'Branch', 'Department', 'Title', 'Two-step on', 'Last sign-in (Central)',
    'Days since last activity', 'Flags', 'Source', 'Access', 'What it allows', 'Ends on', 'How it is removed'];
  return `# CNB Community Connection user access review. Generated ${fmtTs(rep.generated_at)} Central by ${by}. ${people.length} people, ${rows.length} grants.\r\n` + toCsv(head, rows);
}

// ---------------- PDF (audit evidence) ----------------
const NAVY = '#26337a', RED = '#cc0000', GRAY = '#5f5f5f', LINE = '#dadada';
function pdfStart(title, subtitle) {
  const doc = new PDFDocument({ size: 'LETTER', layout: 'landscape', margin: 40, bufferPages: true, info: { Title: title, Author: 'CNB Community Connection' } });
  const chunks = []; doc.on('data', c => chunks.push(c));
  const done = new Promise(res => doc.on('end', () => res(Buffer.concat(chunks))));
  const W = doc.page.width;
  doc.rect(0, 0, W, 70).fill(NAVY);
  doc.fillColor('#fff').font('Helvetica-Bold').fontSize(18).text(title, 40, 18, { width: W - 80 });
  doc.font('Helvetica').fontSize(9).text(subtitle, 40, 44, { width: W - 80 });
  doc.y = 84;
  doc.fillColor(RED).font('Helvetica-Bold').fontSize(8).text('CONFIDENTIAL · Internal use only · Audit evidence', 40, doc.y);
  doc.moveDown(0.6);
  return { doc, done, W };
}
function pdfFinish(doc) {
  const range = doc.bufferedPageRange();
  for (let i = range.start; i < range.start + range.count; i++) {
    doc.switchToPage(i);
    doc.fillColor(GRAY).font('Helvetica').fontSize(7).text(`Page ${i + 1} of ${range.count}`, 40, doc.page.height - 28, { width: doc.page.width - 80, align: 'right', lineBreak: false });
  }
  doc.end();
}
const COLS = [['Person', 125], ['Access', 170], ['What it allows / ends', 170], ['Two-step · last sign-in', 90], ['Flags / decision', 157]]; // 712 = landscape letter minus margins
function tableHead(doc) {
  let x = 40; const y = doc.y;
  doc.rect(40, y - 2, doc.page.width - 80, 14).fill('#eef0f7');
  doc.fillColor(NAVY).font('Helvetica-Bold').fontSize(8);
  for (const [t, w] of COLS) { doc.text(t, x + 3, y + 1, { width: w - 6, lineBreak: false }); x += w; }
  doc.y = y + 16;
}
function tableRow(doc, cells, { shade } = {}) {
  doc.font('Helvetica').fontSize(7.5);
  const hs = cells.map((c, i) => doc.heightOfString(c || '', { width: COLS[i][1] - 6 }));
  const h = Math.max(...hs) + 6;
  if (doc.y + h > doc.page.height - 40) { doc.addPage(); doc.y = 40; tableHead(doc); doc.font('Helvetica').fontSize(7.5); }
  const y = doc.y;
  if (shade) doc.rect(40, y, doc.page.width - 80, h).fill(shade);
  let x = 40;
  cells.forEach((c, i) => { doc.fillColor(i === 4 && /Remove/.test(c) ? RED : '#1f1f1f').text(c || '', x + 3, y + 3, { width: COLS[i][1] - 6 }); x += COLS[i][1]; });
  doc.strokeColor(LINE).moveTo(40, y + h).lineTo(doc.page.width - 40, y + h).stroke();
  doc.y = y + h;
}
const personCell = p => `${p.name}\n#${p.emp_no}${p.username ? ' · ' + p.username : ''}\n${[p.active ? null : 'FORMER EMPLOYEE', p.market, p.department || p.branch].filter(Boolean).join(' · ')}`;
const accessCell = p => p.items.map(i => `• ${i.access}`).join('\n');
const allowCell = p => p.items.map(i => `• ${[i.detail, i.expires_on ? `ends ${i.expires_on}` : null].filter(Boolean).join(' · ') || '—'}`).join('\n');
const signCell = p => `Two-step: ${p.two_step ? 'on' : 'OFF'}\nLast sign-in: ${p.last_sign_in ? fmtDay(p.last_sign_in) : 'never'}${p.days_since != null ? `\n(${p.days_since} days ago)` : ''}`;

async function reportPdf({ title, subtitle, people, rep, f, every }) {
  const { doc, done } = pdfStart(title, subtitle);
  const c = rep.counts;
  doc.fillColor('#1f1f1f').font('Helvetica').fontSize(9).text(
    `${people.length} people shown (of ${rep.people.length}) · ${c.grants} grants in all · ${every ? 'every sign-in account' : 'people with access beyond a regular employee'}` +
    `${Object.values(f).some(Boolean) ? ` · filters: ${Object.entries(f).filter(([, v]) => v).map(([k, v]) => `${k}=${v}`).join(', ')}` : ''}`, 40, doc.y);
  doc.text(`Flags: ${c.former} former employees with access · ${c.dormant} dormant or never signed in (${rep.dormant_days}+ days) · ${c.no_two_step} admin roles without two-step · ${c.demo} demo accounts · ${c.expiring} ending soon or past end date`);
  for (const n of rep.notices) doc.fillColor(RED).text(n);
  doc.moveDown(0.6);
  tableHead(doc);
  people.forEach((p, i) => tableRow(doc, [personCell(p), accessCell(p), allowCell(p), signCell(p), flagText(p) || '—'], { shade: p.active ? (i % 2 ? '#fafafa' : null) : '#fdecec' }));
  doc.moveDown(1).fillColor(GRAY).font('Helvetica').fontSize(7.5).text('Sources: ' + rep.sources.map(s => `${s.label} (${s.count}): ${s.about}`).join('  ·  '), 40, doc.y, { width: doc.page.width - 80 });
  pdfFinish(doc);
  return done;
}

// ---------------- review cycles ----------------
// The reviewer's open review, for the Home reminder.
r.get('/access-review/mine', signedIn, async (req, res) => {
  const c = await one(`SELECT c.id, c.name, to_char(c.due_on,'YYYY-MM-DD') AS due_on,
      (SELECT count(*)::int FROM access_review_rows x WHERE x.cycle_id=c.id AND x.employee_id <> c.reviewer_id) AS people,
      (SELECT count(*)::int FROM access_review_rows x WHERE x.cycle_id=c.id AND x.employee_id <> c.reviewer_id AND x.decision IS NOT NULL) AS decided
    FROM access_review_cycles c WHERE c.reviewer_id=$1 AND c.status='open' ORDER BY c.id DESC LIMIT 1`, [req.user.id]);
  res.json({ cycle: c || null });
});

// Pick the reviewer from the employee list. Only active employees with a sign-in.
r.get('/admin/access-review/people', manage, async (req, res) => {
  const s = String(req.query.q || '').trim().toLowerCase().slice(0, 60);
  if (s.length < 2) return res.json({ people: [] });
  const rows = await many(`SELECT e.id, e.first_name || ' ' || e.last_name AS name, e.emp_no, e.title, d.name AS dept, m.name AS market, e.roles,
      e.totp_enabled_at IS NOT NULL AS two_step
    FROM employees e JOIN markets m ON m.id=e.market_id LEFT JOIN departments d ON d.id=e.department_id
    WHERE e.active AND e.username IS NOT NULL AND e.pass_hash IS NOT NULL AND e.emp_no NOT LIKE 'D-%'
      AND (lower(e.first_name || ' ' || e.last_name) LIKE '%' || $1 || '%' OR lower(e.last_name) LIKE $1 || '%' OR lower(e.username) LIKE $1 || '%')
    ORDER BY e.last_name, e.first_name LIMIT 12`, [s]);
  res.json({ people: rows.map(p => ({ id: p.id, name: p.name, emp_no: p.emp_no, title: p.title, dept: p.dept, market: p.market,
    roles: p.roles.map(x => (AR.ROLE_INFO[x] || [x])[0]), two_step: p.two_step })) });
});

async function pickReviewer(id) {
  const p = await one(`SELECT id, first_name, last_name FROM employees WHERE id=$1 AND active AND username IS NOT NULL AND pass_hash IS NOT NULL AND emp_no NOT LIKE 'D-%'`, [id]);
  if (!p) throw new Bad('Pick the reviewer from the employee list (an active employee with a sign-in).');
  return p;
}

r.get('/admin/access-review/cycles', signedIn, async (req, res) => {
  const all = canView(req.user);
  if (!all && !(await openCycleFor(req.user))) {
    const any = await one('SELECT 1 FROM access_review_cycles WHERE reviewer_id=$1 LIMIT 1', [req.user.id]);
    if (!any) return res.status(403).json({ error: "You don't have access to that." });
  }
  const rows = await many(`SELECT c.id, c.name, c.status, c.scope, c.on_signoff, to_char(c.due_on,'YYYY-MM-DD') AS due_on, c.started_at, c.signed_off_at, c.closed_at,
      rv.first_name || ' ' || rv.last_name AS reviewer, c.reviewer_id,
      (SELECT count(*)::int FROM access_review_rows x WHERE x.cycle_id=c.id) AS people,
      (SELECT count(*)::int FROM access_review_rows x WHERE x.cycle_id=c.id AND x.decision IS NOT NULL) AS decided,
      (SELECT count(*)::int FROM access_review_rows x WHERE x.cycle_id=c.id AND x.decision IN ('remove','change')) AS removing,
      (SELECT count(*)::int FROM access_review_removals x WHERE x.cycle_id=c.id AND x.status IN ('queued','failed')) AS waiting
    FROM access_review_cycles c JOIN employees rv ON rv.id=c.reviewer_id
    WHERE $1 OR c.reviewer_id=$2 ORDER BY c.id DESC`, [all, req.user.id]);
  res.json({ cycles: rows, manage: isAdmin(req.user), view: all });
});

r.post('/admin/access-review/cycles', manage, async (req, res) => {
  const b = req.body || {};
  const nm = str(b.name, 'Name', { max: 120 });
  const rv = await pickReviewer(int(b.reviewer_id, 'Reviewer', { min: 1 }));
  const due = isoDate(b.due_on, 'Due date', { required: false });
  const scope = oneOf(b.scope || 'elevated', 'Who to review', ['elevated', 'all']);
  const on = oneOf(b.on_signoff || 'queue', 'Removals', ['queue', 'apply']);
  if (await one(`SELECT 1 FROM access_review_cycles WHERE status IN ('open','signed_off')`)) throw new Bad('A review is already in progress. Close or cancel it first.');
  const rep = await AR.build({ everyAccount: scope === 'all' });
  if (!rep.people.length) throw new Bad('No one holds access to review yet.');
  const id = await tx(async c => {
    const cy = (await c.query(`INSERT INTO access_review_cycles (name, reviewer_id, due_on, scope, on_signoff, started_by, summary)
      VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id`, [nm, rv.id, due, scope, on, req.user.id,
      JSON.stringify({ counts: rep.counts, sources: rep.sources, notices: rep.notices, generated_at: rep.generated_at })])).rows[0].id;
    for (const p of rep.people) await c.query('INSERT INTO access_review_rows (cycle_id, employee_id, snapshot) VALUES ($1,$2,$3)', [cy, p.id, JSON.stringify(p)]);
    return cy;
  });
  await audit(req.user.id, 'access_review.started', `access_review:${id}`, { name: nm, reviewer_id: rv.id, people: rep.people.length, scope, on_signoff: on });
  try {
    await require('../push').sendTo([rv.id], { title: 'Access review assigned to you', body: `${nm}: confirm who keeps access to Community Connection${due ? ` by ${due}` : ''}.`, url: `/#/access/cycle/${id}`, tag: `access-review-${id}` });
  } catch (e) { console.error('access review notice:', e.message); }
  res.json({ ok: true, id, people: rep.people.length });
});

r.get('/admin/access-review/cycles/:id', signedIn, async (req, res) => {
  const c = await cycleFor(req);
  const rows = await many(`SELECT x.id, x.employee_id, x.snapshot, x.decision, x.remove_keys, x.comment, x.decided_at, d.first_name || ' ' || d.last_name AS decided_by
    FROM access_review_rows x LEFT JOIN employees d ON d.id=x.decided_by WHERE x.cycle_id=$1 ORDER BY (x.snapshot->>'active')::boolean, x.snapshot->>'name'`, [c.id]);
  const removals = await many(`SELECT r.id, r.employee_id, r.item_key, r.access, r.removable, r.status, r.result, r.done_at, e.first_name || ' ' || e.last_name AS name,
      d.first_name || ' ' || d.last_name AS done_by
    FROM access_review_removals r JOIN employees e ON e.id=r.employee_id LEFT JOIN employees d ON d.id=r.done_by WHERE r.cycle_id=$1 ORDER BY e.last_name, r.id`, [c.id]);
  const me = req.user.id;
  const isReviewer = c.reviewer_id === me;
  res.json({
    cycle: { id: c.id, name: c.name, status: c.status, scope: c.scope, on_signoff: c.on_signoff, due_on: c.due_on, reviewer: c.reviewer, reviewer_id: c.reviewer_id,
      reviewer_two_step: c.reviewer_two_step, started_by: c.started_by_name, started_at: c.started_at, summary: c.summary, signed_off_by: c.signed_off_by_name,
      signed_off_at: c.signed_off_at, attestation: c.attestation, closed_by: c.closed_by_name, closed_at: c.closed_at, close_note: c.close_note, reviewer_log: c.reviewer_log },
    rows: rows.map(x => ({ id: x.id, employee_id: x.employee_id, person: x.snapshot, decision: x.decision, remove_keys: x.remove_keys, comment: x.comment,
      decided_at: x.decided_at, decided_by: x.decided_by, can_decide: c.status === 'open' && (x.employee_id === me ? false : isReviewer || (isAdmin(req.user) && x.employee_id === c.reviewer_id)) })),
    removals, flag_labels: AR.FLAG_LABEL, attestation_text: ATTEST(c.reviewer),
    me: { reviewer: isReviewer, manage: isAdmin(req.user), view: canView(req.user) }
  });
});

const ATTEST = who => `I, ${who}, reviewed the access listed in this review. Each person marked Keep still needs that access for their job, and each removal I marked should be taken away.`;

// Keep, Remove all, or Remove some (change). The reviewer decides everyone except themselves; another Administrator decides the reviewer's line.
r.put('/admin/access-review/cycles/:id/rows/:rowId', signedIn, async (req, res) => {
  const c = await cycleFor(req);
  if (c.status !== 'open') throw new Bad('This review is signed off. Decisions can no longer change.');
  const row = await one('SELECT * FROM access_review_rows WHERE id=$1 AND cycle_id=$2', [int(req.params.rowId, 'Row', { min: 1 }), c.id]);
  if (!row) throw new Bad('That person is not in this review.', 404);
  if (row.employee_id === req.user.id) throw new Bad('Nobody decides their own access. Another Administrator decides this line.', 403);
  const ok = c.reviewer_id === req.user.id || (isAdmin(req.user) && row.employee_id === c.reviewer_id);
  if (!ok) throw new Bad(row.employee_id === c.reviewer_id ? "An Administrator other than the reviewer decides the reviewer's own access." : 'Only the reviewer marks decisions.', 403);
  const b = req.body || {};
  if (b.decision === null) {
    await q('UPDATE access_review_rows SET decision=NULL, remove_keys=$2, comment=NULL, decided_by=NULL, decided_at=NULL WHERE id=$1', [row.id, []]);
    return res.json({ ok: true });
  }
  const decision = oneOf(b.decision, 'Decision', ['keep', 'remove', 'change']);
  const keys = row.snapshot.items.map(i => i.key);
  let remove = [];
  if (decision === 'remove') remove = keys;
  if (decision === 'change') {
    remove = [...new Set((Array.isArray(b.remove_keys) ? b.remove_keys : []).map(String))].filter(k => keys.includes(k));
    if (!remove.length) throw new Bad('Tick the access to remove.');
    if (remove.length === keys.length) remove = keys;
  }
  const comment = str(b.comment, 'Comment', { max: 500, required: decision !== 'keep' });
  if (decision !== 'keep' && (!comment || comment.length < 3)) throw new Bad('Add a short comment saying why the access should be removed.');
  const final = decision === 'change' && remove.length === keys.length ? 'remove' : decision;
  await q('UPDATE access_review_rows SET decision=$2, remove_keys=$3, comment=$4, decided_by=$5, decided_at=now() WHERE id=$1', [row.id, final, remove, comment, req.user.id]);
  await audit(req.user.id, 'access_review.decision', `access_review:${c.id}`, { employee_id: row.employee_id, decision: final, remove, comment });
  res.json({ ok: true, decision: final });
});

// Keep everyone still undecided in one go (with no flags), so the reviewer can focus on the flagged lines.
r.post('/admin/access-review/cycles/:id/keep-unflagged', signedIn, async (req, res) => {
  const c = await cycleFor(req);
  if (c.status !== 'open') throw new Bad('This review is signed off.');
  if (c.reviewer_id !== req.user.id) throw new Bad('Only the reviewer marks decisions.', 403);
  const n = await q(`UPDATE access_review_rows SET decision='keep', remove_keys='{}', decided_by=$2, decided_at=now()
    WHERE cycle_id=$1 AND decision IS NULL AND employee_id <> $2 AND jsonb_array_length(snapshot->'flags') = 0`, [c.id, req.user.id]);
  await audit(req.user.id, 'access_review.keep_unflagged', `access_review:${c.id}`, { rows: n.rowCount });
  res.json({ ok: true, kept: n.rowCount });
});

r.put('/admin/access-review/cycles/:id/reviewer', manage, async (req, res) => {
  const c = await cycleFor(req);
  if (c.status !== 'open') throw new Bad('The reviewer can only change before sign-off.');
  const rv = await pickReviewer(int((req.body || {}).reviewer_id, 'Reviewer', { min: 1 }));
  if (rv.id === c.reviewer_id) return res.json({ ok: true });
  const log = [...(c.reviewer_log || []), { from: c.reviewer_id, from_name: c.reviewer, to: rv.id, to_name: pname(rv), by: pname(req.user), at: new Date().toISOString() }];
  await q('UPDATE access_review_cycles SET reviewer_id=$2, reviewer_log=$3 WHERE id=$1', [c.id, rv.id, JSON.stringify(log)]);
  // The new reviewer can't keep decisions on their own line made by someone else's hand under the old reviewer.
  await q('UPDATE access_review_rows SET decision=NULL, remove_keys=$3, comment=NULL, decided_by=NULL, decided_at=NULL WHERE cycle_id=$1 AND employee_id=$2', [c.id, rv.id, []]);
  await audit(req.user.id, 'access_review.reviewer', `access_review:${c.id}`, { from: c.reviewer_id, to: rv.id });
  try { await require('../push').sendTo([rv.id], { title: 'Access review assigned to you', body: `${c.name}: confirm who keeps access to Community Connection.`, url: `/#/access/cycle/${c.id}`, tag: `access-review-${c.id}` }); } catch (e) { console.error('access review notice:', e.message); }
  res.json({ ok: true });
});

async function applyRemoval(rm, actorId) {
  if (!rm.removable) return { status: 'queued', result: null };
  try {
    const r2 = await AR.revoke(rm.employee_id, rm.item_key, actorId);
    if (!r2.done) return { status: 'queued', result: 'The app cannot remove this by itself. Remove it by hand, then mark it done.' };
    await audit(actorId, 'access_review.removed', `employee:${rm.employee_id}`, { cycle: rm.cycle_id, key: rm.item_key, access: rm.access, result: r2.text });
    return { status: 'applied', result: r2.text };
  } catch (e) {
    return { status: 'failed', result: e.message };
  }
}
async function saveRemoval(id, out, by) {
  await q('UPDATE access_review_removals SET status=$2, result=$3, done_by=$4, done_at=CASE WHEN $2 IN (\'applied\',\'done\') THEN now() ELSE NULL END WHERE id=$1', [id, out.status, out.result, out.status === 'queued' ? null : by]);
}

r.post('/admin/access-review/cycles/:id/signoff', signedIn, async (req, res) => {
  const c = await cycleFor(req);
  if (c.status !== 'open') throw new Bad('This review is already signed off.');
  if (c.reviewer_id !== req.user.id) throw new Bad('Only the reviewer signs off.', 403);
  if ((req.body || {}).confirm !== true) throw new Bad('Tick the statement to sign off.');
  const open = await one('SELECT count(*)::int AS n FROM access_review_rows WHERE cycle_id=$1 AND decision IS NULL', [c.id]);
  if (open.n) throw new Bad(`${open.n} ${open.n === 1 ? 'person still needs' : 'people still need'} a decision${open.n === 1 ? '' : 's'} first.`);
  const rows = await many(`SELECT id, employee_id, snapshot, remove_keys FROM access_review_rows WHERE cycle_id=$1 AND cardinality(remove_keys) > 0`, [c.id]);
  await tx(async t => {
    await t.query(`UPDATE access_review_cycles SET status='signed_off', signed_off_by=$2, signed_off_at=now(), signoff_ip=$3, attestation=$4 WHERE id=$1`, [c.id, req.user.id, req.ip, ATTEST(pname(req.user))]);
    for (const x of rows) for (const k of x.remove_keys) {
      const it = x.snapshot.items.find(i => i.key === k) || { access: k, removable: false };
      await t.query(`INSERT INTO access_review_removals (cycle_id, row_id, employee_id, item_key, access, removable, result) VALUES ($1,$2,$3,$4,$5,$6,$7) ON CONFLICT DO NOTHING`,
        [c.id, x.id, x.employee_id, k, it.access, !!it.removable, it.removable ? null : 'The app cannot remove this by itself. Remove it by hand, then mark it done.']);
    }
  });
  await audit(req.user.id, 'access_review.signed_off', `access_review:${c.id}`, { removals: rows.reduce((n, x) => n + x.remove_keys.length, 0) });
  let applied = 0;
  if (c.on_signoff === 'apply') {
    for (const rm of await many(`SELECT * FROM access_review_removals WHERE cycle_id=$1 AND status='queued' AND removable ORDER BY id`, [c.id])) {
      const out = await applyRemoval(rm, req.user.id); await saveRemoval(rm.id, out, req.user.id); if (out.status === 'applied') applied++;
    }
  }
  try {
    const admins = (await many(`SELECT id FROM employees WHERE active AND 'admin' = ANY(roles)`)).map(x => x.id);
    const waiting = (await one(`SELECT count(*)::int AS n FROM access_review_removals WHERE cycle_id=$1 AND status IN ('queued','failed')`, [c.id])).n;
    await require('../push').sendTo(admins, { title: 'Access review signed off', body: `${c.name} was signed off by ${pname(req.user)}.${waiting ? ` ${waiting} removal(s) are waiting for an Administrator.` : ''}`, url: `/#/access/cycle/${c.id}`, tag: `access-review-${c.id}` });
  } catch (e) { console.error('access review notice:', e.message); }
  res.json({ ok: true, applied });
});

r.post('/admin/access-review/cycles/:id/removals/:rid', manage, async (req, res) => {
  const c = await cycleFor(req);
  if (c.status !== 'signed_off') throw new Bad('Removals are handled after sign-off and before the review is closed.');
  const rm = await one('SELECT * FROM access_review_removals WHERE id=$1 AND cycle_id=$2', [int(req.params.rid, 'Removal', { min: 1 }), c.id]);
  if (!rm) throw new Bad('That removal was not found.', 404);
  if (['applied', 'done'].includes(rm.status)) return res.json({ ok: true, status: rm.status, result: rm.result });
  const b = req.body || {};
  if (b.action === 'done') {
    const note = str(b.note, 'Note', { max: 300 });
    const out = { status: 'done', result: `Done by hand: ${note}` };
    await saveRemoval(rm.id, out, req.user.id);
    await audit(req.user.id, 'access_review.removed', `employee:${rm.employee_id}`, { cycle: c.id, key: rm.item_key, access: rm.access, manual: note });
    return res.json({ ok: true, ...out });
  }
  const out = await applyRemoval(rm, req.user.id);
  await saveRemoval(rm.id, out, req.user.id);
  res.json({ ok: out.status === 'applied', ...out });
});

r.post('/admin/access-review/cycles/:id/apply-all', manage, async (req, res) => {
  const c = await cycleFor(req);
  if (c.status !== 'signed_off') throw new Bad('Removals are handled after sign-off and before the review is closed.');
  let applied = 0, failed = 0;
  for (const rm of await many(`SELECT * FROM access_review_removals WHERE cycle_id=$1 AND status IN ('queued','failed') AND removable ORDER BY id`, [c.id])) {
    const out = await applyRemoval(rm, req.user.id); await saveRemoval(rm.id, out, req.user.id);
    if (out.status === 'applied') applied++; else if (out.status === 'failed') failed++;
  }
  res.json({ ok: true, applied, failed });
});

r.post('/admin/access-review/cycles/:id/close', manage, async (req, res) => {
  const c = await cycleFor(req);
  if (c.status !== 'signed_off') throw new Bad('The reviewer signs off before the review can be closed.');
  const w = (await one(`SELECT count(*)::int AS n FROM access_review_removals WHERE cycle_id=$1 AND status IN ('queued','failed')`, [c.id])).n;
  if (w) throw new Bad(`${w} removal${w === 1 ? ' is' : 's are'} still waiting. Apply ${w === 1 ? 'it' : 'them'} or mark ${w === 1 ? 'it' : 'them'} done first.`);
  const note = str((req.body || {}).note, 'Note', { max: 500, required: false });
  await q(`UPDATE access_review_cycles SET status='closed', closed_by=$2, closed_at=now(), close_note=$3 WHERE id=$1`, [c.id, req.user.id, note]);
  await audit(req.user.id, 'access_review.closed', `access_review:${c.id}`, { note });
  res.json({ ok: true });
});

r.post('/admin/access-review/cycles/:id/cancel', manage, async (req, res) => {
  const c = await cycleFor(req);
  if (c.status !== 'open') throw new Bad('Only a review that is not signed off yet can be cancelled.');
  const note = str((req.body || {}).note, 'Reason', { max: 300 });
  await q(`UPDATE access_review_cycles SET status='cancelled', closed_by=$2, closed_at=now(), close_note=$3 WHERE id=$1`, [c.id, req.user.id, note]);
  await audit(req.user.id, 'access_review.cancelled', `access_review:${c.id}`, { note });
  res.json({ ok: true });
});

// The cycle as evidence: what was reviewed, each decision with who/when/why, the sign-off and every removal.
r.get('/admin/access-review/cycles/:id/export', view, async (req, res) => {
  const c = await cycleFor(req);
  const fmt = oneOf(req.query.format || 'csv', 'Format', ['csv', 'pdf']);
  const rows = await many(`SELECT x.*, d.first_name || ' ' || d.last_name AS decided_by_name FROM access_review_rows x LEFT JOIN employees d ON d.id=x.decided_by
    WHERE x.cycle_id=$1 ORDER BY (x.snapshot->>'active')::boolean, x.snapshot->>'name'`, [c.id]);
  const rms = await many(`SELECT r.*, d.first_name || ' ' || d.last_name AS done_by_name FROM access_review_removals r LEFT JOIN employees d ON d.id=r.done_by WHERE r.cycle_id=$1`, [c.id]);
  await security.exported(req, `access review cycle ${c.id} (${fmt})`, rows.length);
  const D = { keep: 'Keep', remove: 'Remove all', change: 'Remove some' };
  const slug = `cnb-access-review-${c.id}-${String(c.started_at.toISOString()).slice(0, 10)}`;
  if (fmt === 'csv') {
    const out = [];
    for (const x of rows) {
      const p = x.snapshot;
      for (const i of p.items) {
        const rm = rms.find(m => m.row_id === x.id && m.item_key === i.key);
        out.push([p.name, p.emp_no, p.username || '', p.active ? 'Current' : 'Former', p.market, p.department || '', i.sourceLabel, i.access, i.expires_on || '',
          p.two_step ? 'Yes' : 'No', fmtTs(p.last_sign_in), flagText(p), D[x.decision] || 'Not decided', x.remove_keys.includes(i.key) ? 'Remove' : 'Keep',
          x.comment || '', x.decided_by_name || '', fmtTs(x.decided_at), rm ? rm.status : '', rm ? rm.result || '' : '', rm ? rm.done_by_name || '' : '', rm ? fmtTs(rm.done_at) : '']);
      }
    }
    const head = ['Employee', 'Employee number', 'Username', 'Status', 'Market', 'Department', 'Source', 'Access', 'Ends on', 'Two-step on', 'Last sign-in (Central)', 'Flags',
      'Decision', 'This access', 'Comment', 'Decided by', 'Decided at (Central)', 'Removal status', 'Removal result', 'Removed by', 'Removed at (Central)'];
    const top = [`# ${c.name}. Review #${c.id}. Started ${fmtTs(c.started_at)} Central by ${c.started_by_name}. Reviewer: ${c.reviewer}.`,
      `# Status: ${c.status}. Signed off: ${c.signed_off_at ? `${fmtTs(c.signed_off_at)} Central by ${c.signed_off_by_name}` : 'not yet'}. Closed: ${c.closed_at ? `${fmtTs(c.closed_at)} Central by ${c.closed_by_name}` : 'not yet'}.`,
      c.attestation ? `# Attestation: ${c.attestation}` : null].filter(Boolean).join('\r\n');
    return res.set('Cache-Control', 'no-store').type('text/csv').attachment(slug + '.csv').send(top + '\r\n' + toCsv(head, out));
  }
  const { doc, done } = pdfStart(c.name, `User access review #${c.id} · started ${fmtTs(c.started_at)} Central by ${c.started_by_name} · reviewer ${c.reviewer}${c.due_on ? ` · due ${c.due_on}` : ''}`);
  const S = { open: 'In review', signed_off: 'Signed off, removals in progress', closed: 'Closed', cancelled: 'Cancelled' };
  const n = k => rows.filter(x => x.decision === k).length;
  doc.fillColor('#1f1f1f').font('Helvetica-Bold').fontSize(10).text(`Status: ${S[c.status]}`, 40, doc.y);
  doc.font('Helvetica').fontSize(9).text(`${rows.length} people reviewed (${c.scope === 'all' ? 'every sign-in account' : 'people with access beyond a regular employee'}). Keep: ${n('keep')} · Remove all: ${n('remove')} · Remove some: ${n('change')} · Not decided: ${rows.filter(x => !x.decision).length}.`);
  doc.text(`Removals: ${rms.filter(m => m.status === 'applied').length} applied in the app · ${rms.filter(m => m.status === 'done').length} done by hand · ${rms.filter(m => ['queued', 'failed'].includes(m.status)).length} waiting. Removals ${c.on_signoff === 'apply' ? 'applied at sign-off' : 'queued for an Administrator'}.`);
  if ((c.reviewer_log || []).length) doc.text('Reviewer changes: ' + c.reviewer_log.map(l => `${l.from_name} → ${l.to_name} by ${l.by} (${fmtTs(l.at)})`).join('; '));
  doc.moveDown(0.4);
  if (c.signed_off_at) {
    doc.font('Helvetica-Bold').text(`Signed off ${fmtTs(c.signed_off_at)} Central by ${c.signed_off_by_name}`);
    doc.font('Helvetica-Oblique').text(c.attestation || '');
  } else doc.fillColor(RED).font('Helvetica-Bold').text('Not signed off yet.');
  if (c.closed_at) doc.fillColor('#1f1f1f').font('Helvetica-Bold').text(`${c.status === 'cancelled' ? 'Cancelled' : 'Closed'} ${fmtTs(c.closed_at)} Central by ${c.closed_by_name}${c.close_note ? `: ${c.close_note}` : ''}`);
  doc.moveDown(0.6);
  tableHead(doc);
  rows.forEach((x, i) => {
    const p = x.snapshot;
    const dec = x.decision ? `${D[x.decision]}${x.decision === 'change' ? ': ' + p.items.filter(it => x.remove_keys.includes(it.key)).map(it => it.access).join(', ') : ''}\n${x.comment ? `"${x.comment}"\n` : ''}${x.decided_by_name} · ${fmtTs(x.decided_at)}` : 'Not decided';
    const rmText = rms.filter(m => m.row_id === x.id).map(m => `${m.access}: ${m.status}${m.done_by_name ? ` by ${m.done_by_name} ${fmtDay(m.done_at)}` : ''}`).join('\n');
    tableRow(doc, [personCell(p), accessCell(p), allowCell(p), signCell(p), [flagText(p) ? `Flags: ${flagText(p)}` : null, dec, rmText].filter(Boolean).join('\n')], { shade: p.active ? (i % 2 ? '#fafafa' : null) : '#fdecec' });
  });
  pdfFinish(doc);
  res.set('Cache-Control', 'no-store').type('application/pdf').attachment(slug + '.pdf').send(await done);
});

module.exports = { name, migrate, perms, router: r };
