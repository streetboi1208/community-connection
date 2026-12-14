'use strict';
// The 601 admin API. Mounted at /api/admin/601. Admin side only.
const express = require('express');
const { q, one, many, audit } = require('../db');
const A = require('../auth');
const { Bad, int, str, isoDate, today } = require('../util');
const T = require('../the601');

const r = express.Router();
const view = A.requirePerm('the601.view', 'the601.manage');
const manage = A.requirePerm('the601.manage');

// Eddie's rule: no interest rates in The 601.
const RATE = /\bAPY\b|\bAPR\b|\d(?:\.\d+)?\s?%\s*(?:APY|APR|interest|rate)|\binterest rate (?:is|of)\s+\d/i;

const COLS = `t.*, ${T.RECHECK_SQL('t')} AS recheck_on, ${T.ITEM_OK('t')} AS usable,
  (SELECT count(*)::int FROM content_items c WHERE c.the601_id=t.id AND c.status <> 'retired') AS games,
  cb.first_name || ' ' || cb.last_name AS checked_by_name,
  (SELECT tb.first_name || ' ' || tb.last_name FROM employees tb WHERE tb.id=t.ledger_tip_by) AS ledger_tip_by_name,
  (SELECT tk.first_name || ' ' || tk.last_name FROM employees tk WHERE tk.id=t.ledger_tip_ok_by) AS ledger_tip_ok_by_name`;

r.get('/', view, async (req, res) => {
  const section = String(req.query.section || '').slice(0, 120) || null;
  const status = T.STATUSES.includes(req.query.status) ? req.query.status : null;
  const due = req.query.due === '1';
  const often = req.query.often === '1';
  const tips = req.query.tips === '1';
  const s = String(req.query.q || '').trim().slice(0, 80);
  const rows = await many(`SELECT ${COLS} FROM the601_items t LEFT JOIN employees cb ON cb.id=t.checked_by
     WHERE ($1::text IS NULL OR t.section=$1) AND ($2::text IS NULL OR t.status=$2)
       AND (NOT $3 OR (t.status='active' AND t.kind <> 'source' AND ${T.RECHECK_SQL('t')} <= CURRENT_DATE + 30))
       AND (NOT $5 OR t.changes_often) AND (NOT $6 OR t.ledger_tip_status='pending')
       AND ($4 = '' OR t.title ILIKE '%' || $4 || '%' OR t.body ILIKE '%' || $4 || '%' OR t.section ILIKE '%' || $4 || '%')
     ORDER BY t.sort, t.id`, [section, status, due, s, often, tips]);
  // Sections in library order; the "Products" sections stay together because they were seeded together.
  const sections = await many(`SELECT section, min(sort) AS o, count(*)::int AS n FROM the601_items GROUP BY section ORDER BY o`);
  const counts = await one(`SELECT count(*) FILTER (WHERE kind <> 'source')::int AS items,
      count(*) FILTER (WHERE status='active' AND kind <> 'source')::int AS active,
      count(*) FILTER (WHERE status='unsettled')::int AS unsettled,
      count(*) FILTER (WHERE status='retired')::int AS retired,
      count(*) FILTER (WHERE changes_often AND status='active')::int AS often,
      count(*) FILTER (WHERE status='active' AND kind <> 'source' AND ${T.RECHECK_SQL('the601_items')} <= CURRENT_DATE + 30)::int AS due,
      count(*) FILTER (WHERE status='active' AND kind <> 'source' AND ${T.RECHECK_SQL('the601_items')} < CURRENT_DATE)::int AS overdue,
      count(*) FILTER (WHERE kind='source')::int AS sources,
      count(*) FILTER (WHERE ledger_tip_status='pending')::int AS tips_pending
    FROM the601_items`);
  res.json({ rows, sections: sections.map(x => ({ name: x.section, n: x.n, products: T.isProducts(x.section) })), counts,
    canManage: A.can(req.user, 'the601.manage'), canApprove: A.can(req.user, 'the601.approve'), recheck: { often: T.RECHECK_OFTEN_DAYS, other: T.RECHECK_DAYS } });
});

r.get('/:id', view, async (req, res) => {
  const id = int(req.params.id, 'id', { min: 1 });
  const item = await one(`SELECT ${COLS}, ub.first_name || ' ' || ub.last_name AS updated_by_name
    FROM the601_items t LEFT JOIN employees cb ON cb.id=t.checked_by LEFT JOIN employees ub ON ub.id=t.updated_by WHERE t.id=$1`, [id]);
  if (!item) throw new Bad('Not found.', 404);
  const games = await many(`SELECT id, kind, title, status FROM content_items WHERE the601_id=$1 ORDER BY kind, id`, [id]);
  res.json({ item, games });
});

function read(b) {
  const section = str(b.section, 'Section', { max: 120 });
  const title = str(b.title, 'Title', { max: 200 });
  const body = str(b.body, 'Details', { max: 4000, required: false });
  const kind = T.KINDS.includes(b.kind) ? b.kind : 'fact';
  if (kind !== 'source' && !body) throw new Bad('Details are required.');
  if (RATE.test(title + ' ' + body)) throw new Bad('The 601 does not hold interest rates. Take the rate out and try again.');
  const status = T.STATUSES.includes(b.status) ? b.status : 'active';
  const last_checked = isoDate(b.last_checked, 'Last checked', { required: false }) || today();
  if (last_checked > today()) throw new Bad('Last checked can\'t be in the future.');
  const note = str(b.note, 'Note', { max: 500, required: false }) || null;
  return { section, title, body, kind, status, last_checked, note, changes_often: !!b.changes_often, internal: !!b.internal };
}
const dup = e => { if (e.code === '23505') throw new Bad('That section already has an item with this title.'); throw e; };

r.post('/', manage, async (req, res) => {
  const v = read(req.body || {});
  const sort = await one(`SELECT COALESCE((SELECT max(sort) FROM the601_items WHERE section=$1), (SELECT max(sort) FROM the601_items), 0) + 1 AS s`, [v.section]);
  if (sort.s) await q('UPDATE the601_items SET sort=sort+1 WHERE sort >= $1', [sort.s]);
  const row = await one(`INSERT INTO the601_items (section, title, body, kind, status, last_checked, note, changes_often, internal, sort, checked_by, created_by, updated_by)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$11,$11) RETURNING id`,
  [v.section, v.title, v.body, v.kind, v.status, v.last_checked, v.note, v.changes_often, v.internal, sort.s, req.user.id]).catch(dup);
  await audit(req.user.id, 'the601.added', `601:${row.id}`, { title: v.title });
  res.json({ ok: true, id: row.id });
});

r.put('/:id', manage, async (req, res) => {
  const id = int(req.params.id, 'id', { min: 1 });
  const old = await one('SELECT * FROM the601_items WHERE id=$1', [id]);
  if (!old) throw new Bad('Not found.', 404);
  const v = read(req.body || {});
  await q(`UPDATE the601_items SET section=$2, title=$3, body=$4, kind=$5, status=$6, last_checked=$7, note=$8, changes_often=$9, internal=$10,
      checked_by=CASE WHEN $7::date <> last_checked THEN $11 ELSE checked_by END, updated_by=$11, updated_at=now() WHERE id=$1`,
  [id, v.section, v.title, v.body, v.kind, v.status, v.last_checked, v.note, v.changes_often, v.internal, req.user.id]).catch(dup);
  // The fact changed: games written from it need a fresh look before anyone relies on them.
  let flagged = 0;
  if (old.body !== v.body || old.title !== v.title) {
    flagged = (await q(`UPDATE content_items SET review_date=CURRENT_DATE, updated_at=now() WHERE the601_id=$1 AND status <> 'retired'`, [id])).rowCount;
  }
  await audit(req.user.id, 'the601.edited', `601:${id}`, { flagged });
  res.json({ ok: true, flagged });
});

r.post('/:id/checked', manage, async (req, res) => {
  const id = int(req.params.id, 'id', { min: 1 });
  const x = await q(`UPDATE the601_items SET last_checked=$3, checked_by=$2, updated_at=now() WHERE id=$1`, [id, req.user.id, today()]);
  if (!x.rowCount) throw new Bad('Not found.', 404);
  await audit(req.user.id, 'the601.checked', `601:${id}`, {});
  res.json({ ok: true });
});

r.post('/:id/status', manage, async (req, res) => {
  const id = int(req.params.id, 'id', { min: 1 });
  const status = req.body?.status;
  if (!T.STATUSES.includes(status)) throw new Bad('Status must be active, unsettled or retired.');
  const x = await q(`UPDATE the601_items SET status=$2, updated_by=$3, updated_at=now() WHERE id=$1`, [id, status, req.user.id]);
  if (!x.rowCount) throw new Bad('Not found.', 404);
  await audit(req.user.id, 'the601.status', `601:${id}`, { status });
  res.json({ ok: true });
});

// Ledger tips: what else Ledger should tell employees when it answers from this item, and what kind of thanks fits.
// Any change goes back to "waiting for review"; Ledger only uses approved tips (src/assistant.js).
r.put('/:id/ledger-tip', manage, async (req, res) => {
  const id = int(req.params.id, 'id', { min: 1 });
  const tip = str(req.body && req.body.tip, 'Ledger tip', { max: 600, required: false });
  if (!(await one('SELECT 1 FROM the601_items WHERE id=$1', [id]))) throw new Bad('Not found.', 404);
  if (tip && RATE.test(tip)) throw new Bad('Ledger tips can\'t include interest rates. Take the rate out and try again.');
  if (tip && /customer'?s? (name|account)|\b\d{9,}\b/i.test(tip)) throw new Bad('Ledger tips can\'t include customer details or account numbers.');
  await q(`UPDATE the601_items SET ledger_tip=$2, ledger_tip_status=CASE WHEN $2::text IS NULL THEN NULL ELSE 'pending' END,
      ledger_tip_by=$3, ledger_tip_at=now(), ledger_tip_ok_by=NULL, ledger_tip_ok_at=NULL WHERE id=$1`, [id, tip || null, req.user.id]);
  await audit(req.user.id, tip ? 'the601.tip_written' : 'the601.tip_removed', `601:${id}`, {});
  res.json({ ok: true, status: tip ? 'pending' : null });
});

r.post('/:id/ledger-tip/approve', A.requirePerm('the601.approve'), async (req, res) => {
  const id = int(req.params.id, 'id', { min: 1 });
  const t = await one('SELECT ledger_tip, ledger_tip_status, ledger_tip_by FROM the601_items WHERE id=$1', [id]);
  if (!t || !t.ledger_tip) throw new Bad('There is no Ledger tip to approve.', 404);
  if (t.ledger_tip_status === 'approved') return res.json({ ok: true });
  if (t.ledger_tip_by === req.user.id) throw new Bad('Someone other than the writer needs to approve this tip.', 403);
  await q(`UPDATE the601_items SET ledger_tip_status='approved', ledger_tip_ok_by=$2, ledger_tip_ok_at=now() WHERE id=$1`, [id, req.user.id]);
  await audit(req.user.id, 'the601.tip_approved', `601:${id}`, {});
  res.json({ ok: true });
});

module.exports = r;
