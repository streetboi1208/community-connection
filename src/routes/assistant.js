'use strict';
// Chat helper API.
//   /api/assistant        employees: status and ask (signed in only)
//   /api/admin/assistant  admins: settings, spending, question log
const express = require('express');
const { q, one, many, audit } = require('../db');
const A = require('../auth');
const { Bad, int, str, bool } = require('../util');
const H = require('../assistant');

// ---------- employees ----------
const emp = express.Router();
emp.use(A.requireUser);
emp.get('/', async (req, res) => res.json({ assistant: await H.publicStatus() }));
emp.post('/ask', async (req, res) => {
  const b = req.body || {};
  const question = String(b.question || '').trim();
  if (!question) throw new Bad('Type a question first.');
  if (question.length > H.LIMITS.question) throw new Bad(`Please keep questions under ${H.LIMITS.question} characters.`);
  if (!(await H.publicStatus())) throw new Bad('The assistant is not available.', 404);
  res.json(await H.ask(req.user, question, b.history));
});
// Thumbs up or down on an answer (only on your own questions).
emp.post('/feedback/:id', async (req, res) => {
  const id = int(req.params.id, 'id', { min: 1 });
  const v = req.body && req.body.helpful;
  const r = await q(`UPDATE assistant_log SET helpful=$3 WHERE id=$1 AND employee_id=$2`, [id, req.user.id, v === null ? null : bool(v)]);
  if (!r.rowCount) throw new Bad('Not found.', 404);
  res.json({ ok: true });
});

// ---------- admins ----------
const adm = express.Router();
const review = A.requirePerm('assistant.review', 'settings.edit');
const manage = A.requirePerm('settings.edit');
const OUTCOMES = ['answered', 'not_found', 'declined', 'private', 'blocked', 'error', 'capped', 'busy'];

adm.get('/', review, async (req, res) => {
  const c = await H.config();
  const spend = await H.monthSpend();
  const outcome = OUTCOMES.includes(req.query.outcome) ? req.query.outcome : null;
  const flagged = req.query.flagged === '1';
  const s = String(req.query.q || '').trim().slice(0, 80);
  const page = Math.max(0, Number(req.query.page) || 0);
  const rows = await many(`SELECT l.id, l.created_at, l.question, l.answer, l.outcome, l.sources, l.helpful, l.flagged, l.review_note, l.cost_usd::float AS cost_usd,
        e.first_name || ' ' || e.last_name AS who, m.name AS market
      FROM assistant_log l JOIN employees e ON e.id=l.employee_id JOIN markets m ON m.id=e.market_id
     WHERE ($1::text IS NULL OR l.outcome=$1) AND (NOT $2 OR l.flagged)
       AND ($3 = '' OR l.question ILIKE '%' || $3 || '%' OR l.answer ILIKE '%' || $3 || '%')
     ORDER BY l.id DESC LIMIT 51 OFFSET $4`, [outcome, flagged, s, page * 50]);
  const counts = await one(`SELECT count(*)::int AS all,
      count(*) FILTER (WHERE outcome='not_found')::int AS not_found,
      count(*) FILTER (WHERE outcome IN ('declined','blocked','private'))::int AS declined,
      count(*) FILTER (WHERE flagged)::int AS flagged,
      count(*) FILTER (WHERE helpful = false)::int AS unhelpful
    FROM assistant_log WHERE created_at > now() - interval '30 days'`);
  const daily = await one(`SELECT count(DISTINCT employee_id)::int AS people FROM assistant_log WHERE created_at > now() - interval '30 days'`);
  res.json({
    settings: { ...c, keySet: H.hasKey() }, models: H.MODELS.map(m => ({ id: m, ...H.PRICES[m] })),
    spend, counts: { ...counts, people: daily.people }, rows: rows.slice(0, 50), more: rows.length > 50, page,
    canManage: A.can(req.user, 'settings.edit')
  });
});

adm.put('/settings', manage, async (req, res) => {
  const b = req.body || {};
  const name = str(b.name, 'Name', { max: 24 });
  if (!/^[\p{L}][\p{L} '.-]*$/u.test(name)) throw new Bad('Use letters for the name (spaces, apostrophes, periods and dashes are fine).');
  const cap = Number(b.cap);
  if (!Number.isFinite(cap) || cap < 0 || cap > 1000) throw new Bad('Monthly cap must be between $0 and $1,000.');
  const model = H.MODELS.includes(b.model) ? b.model : H.DEFAULTS.model;
  const enabled = bool(b.enabled);
  const before = await H.config();
  for (const [k, v] of [['assistant_enabled', enabled], ['assistant_name', name], ['assistant_cap', Math.round(cap * 100) / 100], ['assistant_model', model]]) {
    await q(`INSERT INTO settings (key, value) VALUES ($1, $2) ON CONFLICT (key) DO UPDATE SET value=EXCLUDED.value`, [k, JSON.stringify(v)]);
  }
  await audit(req.user.id, 'assistant.settings', 'assistant', { before, after: { enabled, name, cap, model } });
  res.json({ ok: true });
});

adm.post('/test', manage, async (req, res) => res.json(await H.testConnection(req.user.id)));

// Mark a question for follow-up (for example, add a missing fact to The 601).
adm.put('/log/:id', review, async (req, res) => {
  const id = int(req.params.id, 'id', { min: 1 });
  const note = str(req.body && req.body.review_note, 'Note', { max: 500, required: false });
  const r = await q(`UPDATE assistant_log SET flagged=$2, review_note=$3, reviewed_by=$4, reviewed_at=now() WHERE id=$1`, [id, bool(req.body && req.body.flagged), note, req.user.id]);
  if (!r.rowCount) throw new Bad('Not found.', 404);
  res.json({ ok: true });
});

module.exports = { emp, adm };
