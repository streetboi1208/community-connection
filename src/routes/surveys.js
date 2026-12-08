'use strict';
// Surveys: the Team Hub builder and results (hub), the signed-in employee survey page (employee),
// and the public customer survey page (pub).
//
// Anonymous employee surveys: the submit route never reads or stores who is answering. The response row has
// no employee column, no IP and no time of day (date only), and the submit is not written to the audit log.
const express = require('express');
const rateLimit = require('express-rate-limit');
const qrcode = require('qrcode-generator');
const { one, many, q, tx, audit } = require('../db');
const { Bad, str, int, isoDate, toCsv, today, TZ } = require('../util');
const P = require('../hub/perms');
const R = require('../hub/review');
const T = require('../surveys/templates');
const Core = require('../../public/survey-core');
const Res = require('../surveys/results');
const Sample = require('../surveys/sample');

const wrap = fn => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
const MARKET_LABEL = { Dallas: 'DFW', 'Fort Worth': 'DFW' };
const STATUS = ['test', 'live', 'closed'];
const code = (n = 8) => { const a = 'abcdefghjkmnpqrstuvwxyz23456789'; let s = ''; for (let i = 0; i < n; i++) s += a[Math.floor(Math.random() * a.length)]; return s; };

// ---------- dates ----------
function firstWeekday(year, month, weekday) { const d = new Date(Date.UTC(year, month - 1, 1)); while (d.getUTCDay() !== weekday) d.setUTCDate(d.getUTCDate() + 1); return d; }
const iso = d => d.toISOString().slice(0, 10);
function scheduleDates(s, now = today()) {
  const y = Number(now.slice(0, 4));
  if (s.rule === 'first_monday') { const o = firstWeekday(y, s.month, 1); const c = new Date(o); c.setUTCDate(c.getUTCDate() + (s.days || 14)); return { opens_on: iso(o), closes_on: iso(c) }; }
  if (s.rule === 'month') {
    let yy = y; if (now.slice(0, 7) > `${y}-${String(s.month).padStart(2, '0')}`) yy = y + 1;
    return { opens_on: `${yy}-${String(s.month).padStart(2, '0')}-01`, closes_on: iso(new Date(Date.UTC(yy, s.month, 0))) };
  }
  return { opens_on: null, closes_on: null };
}
const isOpen = s => s.status === 'live' && (!s.opens_on || s.opens_on <= today()) && (!s.closes_on || s.closes_on >= today());

// ---------- Team Hub permissions for someone who isn't inside a /api/hub request ----------
async function hubPerms(employeeId) {
  const m = await one('SELECT * FROM hub_members WHERE employee_id=$1', [employeeId]);
  if (!m) return new Set();
  const t = Object.fromEntries((await many('SELECT key, grants FROM hub_templates WHERE key = ANY($1)', [m.roles])).map(x => [x.key, x]));
  return P.effective(m, t, await many('SELECT perm, effect, expires_on FROM hub_overrides WHERE employee_id=$1', [employeeId]));
}

// ---------- creating a survey from a template ----------
async function createFromTemplate(key, actor, { sample = false } = {}) {
  const t = T.BY_KEY[key]; if (!t) throw new Bad('Pick a template.');
  const def = { sections: t.sections };
  const dates = scheduleDates(t.schedule);
  return tx(async c => {
    const ins = (lang, parent) => c.query(`INSERT INTO sv_surveys (template_key, title, lang, parent_id, translation_status, audience, eligible_groups, anonymous, min_group, status, schedule, opens_on, closes_on, intro, thanks, definition, settings, public_code, created_by, updated_by)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,'test',$10,$11,$12,$13,$14,$15,$16,$17,$18,$18) RETURNING *`,
    [t.key, lang === 'es' ? `${t.title} (Spanish)` : t.title, lang, parent, lang === 'es' ? 'needed' : null, t.audience, t.eligible_groups, t.anonymous, t.min_group, t.schedule, dates.opens_on, dates.closes_on,
      t.intro, t.thanks, def, t.settings, t.audience === 'public' && lang === 'en' ? code(10) : null, actor]);
    const en = (await ins('en', null)).rows[0];
    await ins('es', en.id);
    if (sample) await addSample(en, c);
    return en;
  });
}
async function addSample(s, c) {
  let perMarket;
  if (s.template_key === 'year_end') { // about 60% of each market's roster, at least 8 so every market shows
    const roster = (await c.query(`SELECT m.name, count(*)::int n FROM employees e JOIN markets m ON m.id=e.market_id WHERE e.active AND coalesce(e.username,'') NOT LIKE 'demo.%' GROUP BY m.name`)).rows;
    const by = {}; for (const x of roster) { const k = MARKET_LABEL[x.name] || x.name; by[k] = (by[k] || 0) + x.n; }
    if (Object.values(by).reduce((a, b) => a + b, 0) >= 60) perMarket = Object.fromEntries(T.MARKETS.map(m => [m, Math.max(8, Math.round((by[m] || 0) * 0.6))]));
  }
  const rows = s.template_key === 'year_end' ? Sample.yearEnd(perMarket) : s.template_key === 'customer_product' ? Sample.customer() : s.template_key === 'frontline' ? Sample.frontline() : [];
  for (const r of rows) {
    const x = await c.query(`INSERT INTO sv_responses (survey_id, kind, submitted_on, path, source, branch, answers) VALUES ($1,'sample',$2,$3,$4,$5,$6) RETURNING id`, [s.id, r.submitted_on, r.path || null, r.source || null, r.branch || null, r.answers]);
    if (s.template_key === 'customer_product' && Sample.SAMPLE_CONTACTS.length && x.rows[0].id % 37 === 0) {
      const [name, phone, email] = Sample.SAMPLE_CONTACTS[(x.rows[0].id / 37) % Sample.SAMPLE_CONTACTS.length | 0];
      await makeFollowup(s, x.rows[0].id, { ...r.answers, [r.answers.path === 'Business' ? 'b9' : 'p9']: { name, phone, email, consent: true } }, r, 'sample', c);
    }
  }
  if (s.template_key === 'year_end') for (const [to, msg] of Sample.SAMPLE_SHOUTOUTS) await c.query(`INSERT INTO sv_shoutouts (to_name, message, kind) VALUES ($1,$2,'sample')`, [to, msg]);
}

// ---------- follow-up cards (only with the consent box checked) ----------
async function makeFollowup(s, responseId, answers, meta, kind, c) {
  const contact = [answers.p9, answers.b9].find(x => x && x.consent === true);
  if (!contact) return null;
  const fu = (s.settings || {}).followup || {};
  const tags = [...new Set((fu.tag_questions || []).flatMap(id => [].concat(answers[id] || [])).filter(x => x && !['None', 'Other'].includes(x)))];
  const products = [...new Set(tags.map(t => (fu.routes || {})[t]).filter(Boolean))];
  let owner = null;
  for (const slug of products) { const p = (await c.query('SELECT owner_id FROM hub_products WHERE slug=$1', [slug])).rows[0]; if (p && p.owner_id) { owner = p.owner_id; break; } }
  const r = await c.query(`INSERT INTO sv_followups (survey_id, response_id, kind, name, phone, email, consent_text, path, source, branch, tags, products, owner_id) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) RETURNING id`,
    [s.id, responseId, kind, contact.name || null, contact.phone || null, contact.email || null, fu.consent_text || T.CONSENT, meta.path || null, meta.source || null, meta.branch || null, tags, products, owner]);
  return r.rows[0].id;
}

// Store a response. Returns { id }. Nothing about the person answering is passed in or saved.
async function storeResponse(s, body, { kind, source, branch }) {
  const { answers, errors } = Core.validate(s.definition, body && body.answers);
  if (errors.length) throw new Bad(errors[0]);
  for (const qq of Core.allQuestions(s.definition)) if (qq.type === 'open' && answers[qq.id]) answers[qq.id] = Core.maskDigits(answers[qq.id]);
  let path = null;
  if (answers.path) path = answers.path === 'Business' ? (answers.also_personal === 'Yes' && Object.keys(answers).some(k => /^p\d/.test(k)) ? 'both' : 'business') : 'personal';
  // Contact details live only on the follow-up card, never inside the response.
  const stored = { ...answers }; for (const k of ['p9', 'b9']) if (stored[k]) stored[k] = stored[k].consent ? { consent: true } : { declined: true };
  return tx(async c => {
    const r = (await c.query(`INSERT INTO sv_responses (survey_id, kind, submitted_on, lang, path, source, branch, answers) VALUES ($1,$2,(now() AT TIME ZONE $7)::date,$3,$4,$5,$6,$8) RETURNING id`,
      [s.id, kind, s.lang, path, source || null, branch || null, TZ, stored])).rows[0];
    const fid = s.audience === 'public' ? await makeFollowup(s, r.id, answers, { path, source, branch }, kind, c) : null;
    return { id: r.id, followup: !!fid };
  });
}

function publicView(s, nums) {
  return { id: s.id, title: s.title, intro: s.intro, thanks: s.thanks, audience: s.audience, anonymous: s.anonymous, status: s.status, lang: s.lang,
    definition: s.definition, numbers: nums || Core.numbers(s.definition), shoutout: s.audience === 'employees' && s.settings && s.settings.shoutout ? s.settings.shoutout.text : null,
    closes_on: s.closes_on };
}

// =====================================================================
// HUB ROUTER (mounted at /api/hub/surveys, after the Team Hub member check)
// =====================================================================
const hub = express.Router();
const has = (req, p) => req.hub.perms.has(p);
const need = (...perms) => (req, res, next) => (perms.some(p => has(req, p)) ? next() : res.status(403).json({ error: "You don't have permission to do that in the Team Hub." }));
const hubAudit = (req, action, target, detail) => audit(req.hub.actor, 'hub.' + action, target, detail || null);
const getSurvey = async id => one('SELECT * FROM sv_surveys WHERE id=$1', [int(id, 'Survey')]);

hub.get('/', need('surveys.view'), wrap(async (req, res) => {
  const list = await many(`SELECT s.id, s.template_key, s.title, s.lang, s.audience, s.status, s.opens_on, s.closes_on, s.schedule, s.anonymous, s.min_group, s.eligible_groups, s.review_status, s.updated_at,
      (SELECT json_agg(json_build_object('id', x.id, 'translation_status', x.translation_status, 'review_status', x.review_status)) FROM sv_surveys x WHERE x.parent_id=s.id) AS translations
    FROM sv_surveys s WHERE s.parent_id IS NULL ORDER BY s.created_at, s.id`);
  if (has(req, 'results.view')) {
    const counts = await many(`SELECT survey_id, kind, count(*)::int n FROM sv_responses GROUP BY survey_id, kind`);
    for (const s of list) s.counts = Object.fromEntries(counts.filter(c => c.survey_id === s.id).map(c => [c.kind, c.n]));
  }
  res.json({ surveys: list, templates: T.TEMPLATES.map(t => ({ key: t.key, title: t.title, blurb: t.blurb, audience: t.audience, schedule: t.schedule.label, questions: t.sections.reduce((n, s) => n + s.questions.length, 0) })),
    canResults: has(req, 'results.view') });
}));
hub.post('/', need('surveys.add'), wrap(async (req, res) => {
  const s = await createFromTemplate(String(req.body.template || ''), req.hub.actor);
  await hubAudit(req, 'survey.add', `survey:${s.id}`, { template: s.template_key });
  res.json({ id: s.id });
}));

// Routing table and product owners for customer follow-ups.
hub.get('/followups', need('surveys.view', 'results.view'), wrap(async (req, res) => {
  const all = has(req, 'results.view');
  const rows = await many(`SELECT f.*, s.title AS survey, o.first_name || ' ' || o.last_name AS owner,
      (SELECT array_agg(p.name ORDER BY p.name) FROM hub_products p WHERE p.slug = ANY(f.products)) AS product_names
    FROM sv_followups f JOIN sv_surveys s ON s.id=f.survey_id LEFT JOIN employees o ON o.id=f.owner_id
    WHERE ${all ? 'true' : 'f.owner_id=$1'} ORDER BY (f.status='new') DESC, f.consent_at DESC LIMIT 300`, all ? [] : [req.hub.actor]);
  const owners = await many(`SELECT h.employee_id AS id, e.first_name || ' ' || e.last_name AS name FROM hub_members h JOIN employees e ON e.id=h.employee_id WHERE h.active ORDER BY e.first_name`);
  const routes = await many(`SELECT p.slug, p.name, p.owner_id, o.first_name || ' ' || o.last_name AS owner FROM hub_products p LEFT JOIN employees o ON o.id=p.owner_id ORDER BY p.sort, p.name`);
  await hubAudit(req, 'view', 'survey-followups');
  res.json({ followups: rows, owners, products: routes, all, canRoute: has(req, 'products.edit') });
}));
hub.patch('/followups/:id', need('surveys.view', 'results.view'), wrap(async (req, res) => {
  const id = int(req.params.id, 'Follow-up'); const f = await one('SELECT * FROM sv_followups WHERE id=$1', [id]);
  if (!f || (!has(req, 'results.view') && f.owner_id !== req.hub.actor)) return res.status(404).json({ error: 'Not found.' });
  const status = req.body.status !== undefined ? req.body.status : f.status; if (!['new', 'contacted', 'closed'].includes(status)) throw new Bad('Pick a status.');
  let owner = f.owner_id;
  if (req.body.owner_id !== undefined) { if (!has(req, 'results.view')) throw new Bad('Only people with survey results access can reassign follow-ups.'); owner = req.body.owner_id ? int(req.body.owner_id, 'Owner') : null; }
  await q('UPDATE sv_followups SET status=$2, owner_id=$3, note=$4, updated_by=$5, updated_at=now() WHERE id=$1', [id, status, owner, req.body.note !== undefined ? str(req.body.note, 'Note', { max: 1000, required: false }) : f.note, req.hub.actor]);
  await hubAudit(req, 'survey.followup', `followup:${id}`, { status, owner });
  res.json({ ok: true });
}));
hub.put('/owners/:slug', need('products.edit'), wrap(async (req, res) => {
  const p = await one('SELECT slug FROM hub_products WHERE slug=$1', [req.params.slug]); if (!p) return res.status(404).json({ error: 'Not found.' });
  const owner = req.body.owner_id ? int(req.body.owner_id, 'Owner') : null;
  await q('UPDATE hub_products SET owner_id=$2 WHERE slug=$1', [p.slug, owner]);
  await hubAudit(req, 'product.owner', `product:${p.slug}`, { owner });
  res.json({ ok: true });
}));

// Shout-outs (not anonymous, separate from survey answers).
hub.get('/shoutouts', need('results.view'), wrap(async (req, res) => {
  res.json(await many(`SELECT s.id, s.to_name, s.message, s.status, s.kind, s.created_at, f.first_name || ' ' || f.last_name AS from_name FROM sv_shoutouts s LEFT JOIN employees f ON f.id=s.from_id ORDER BY s.created_at DESC LIMIT 200`));
}));
hub.patch('/shoutouts/:id', need('results.view'), wrap(async (req, res) => {
  const st = req.body.status; if (!['new', 'shared', 'hidden'].includes(st)) throw new Bad('Pick a status.');
  await q('UPDATE sv_shoutouts SET status=$2 WHERE id=$1', [int(req.params.id, 'Shout-out'), st]);
  await hubAudit(req, 'survey.shoutout', `shoutout:${req.params.id}`, { status: st });
  res.json({ ok: true });
}));

// People and Product scorecard: quarterly pulse + matching year-end questions on one trend line.
hub.get('/scorecard', need('results.view'), wrap(async (req, res) => {
  const pts = await many('SELECT period, metric, value::float8 AS value, n, source FROM sv_pulse ORDER BY period');
  const periods = [...new Set(pts.map(p => p.period))];
  const series = periods.map(p => ({ period: p, label: p.replace(/^(\d{4})-Q(\d)$/, 'Q$2 $1'), kind: 'Quarterly pulse', sample: pts.some(x => x.period === p && x.source === 'sample'),
    ...Object.fromEntries(pts.filter(x => x.period === p).map(x => [x.metric, x.value])), n: Math.max(0, ...pts.filter(x => x.period === p).map(x => x.n)) }));
  const ye = await one(`SELECT * FROM sv_surveys WHERE template_key='year_end' AND parent_id IS NULL ORDER BY created_at DESC LIMIT 1`);
  let yearEnd = null;
  if (ye) {
    const kinds = ye.status === 'test' ? ['sample', 'test'] : ['live'];
    const rows = await many('SELECT answers FROM sv_responses WHERE survey_id=$1 AND kind = ANY($2)', [ye.id, kinds]);
    if (rows.length >= ye.min_group) {
      const recog = Res.agreeOf(rows.map(r => r.answers.q13).filter(v => v !== undefined)); const conf = Res.agreeOf(rows.map(r => r.answers.q17).filter(v => v !== undefined));
      yearEnd = { period: `${(ye.opens_on || today()).slice(0, 4)}-YE`, label: `Year-end ${(ye.opens_on || today()).slice(0, 4)}`, kind: 'Year-End Survey', sample: ye.status === 'test',
        enps: Res.npsOf(rows.map(r => r.answers.q1)).score, recognized: recog.rate, product_confidence: conf.rate, n: rows.length,
        reasons: rows.map(r => r.answers.q2).filter(Boolean).length };
      series.push(yearEnd);
    }
  }
  res.json({ series, metrics: [['enps', 'Employee Net Promoter Score', 'Q1'], ['recognized', 'I feel recognized for the work I do (% agree)', 'Q13'], ['product_confidence', 'I could explain our top three products (% agree)', 'Q17']],
    reasonNote: 'Q2 (main reason for your score) is an open answer, so it appears as comments on each survey, not as a line.', pulseBuilt: false, sample: series.some(s => s.sample) });
}));

hub.get('/:id', need('surveys.view'), wrap(async (req, res) => {
  const s = await getSurvey(req.params.id); if (!s) return res.status(404).json({ error: 'Not found.' });
  const translations = await many('SELECT id, lang, translation_status, review_status, updated_at FROM sv_surveys WHERE parent_id=$1', [s.id]);
  const links = s.audience === 'public' && !s.parent_id ? await many('SELECT id, code, source, branch, created_at FROM sv_links WHERE survey_id=$1 ORDER BY id', [s.id]) : [];
  res.json({ ...s, numbers: Core.numbers(s.definition), translations, links, branches: P.BRANCHES.map(b => b.name), canResults: has(req, 'results.view') });
}));

// Builder edits: text, intro, dates, questions. Question ids stay fixed so results line up.
function cleanDefinition(def, old) {
  if (!def || !Array.isArray(def.sections) || !def.sections.length) throw new Bad('A survey needs at least one section.');
  const TYPES = ['nps', 'agree', 'scale', 'single', 'multi', 'open', 'grid', 'contact', 'selects', 'yesno'];
  const ids = new Set();
  const oldQ = Object.fromEntries(Core.allQuestions(old).map(x => [x.id, x]));
  const sections = def.sections.slice(0, 30).map((s, si) => {
    const out = { ...s, id: String(s.id || `s${si + 1}`).slice(0, 40), title: str(s.title, 'Section title', { max: 120 }) };
    out.questions = (Array.isArray(s.questions) ? s.questions : []).slice(0, 60).map(x => {
      if (!TYPES.includes(x.type)) throw new Bad('Unknown question type.');
      const id = /^[a-z][a-z0-9_]{0,30}$/.test(String(x.id || '')) ? x.id : null; if (!id || ids.has(id)) throw new Bad('Each question needs its own id.');
      ids.add(id);
      const prev = oldQ[id];
      const text = str(String(x.text || '').replace(/^\s*\d+[.)]\s+/, ''), 'Question', { max: 400 }); // drop typed numbering: the builder numbers questions itself
      const qq = { ...(prev || {}), ...x, id, text };
      if (['single', 'multi', 'yesno'].includes(qq.type)) {
        qq.options = (Array.isArray(qq.options) ? qq.options : []).map(o => str(o, 'Answer', { max: 160 })).slice(0, 30);
        if (qq.options.length < 2) throw new Bad(`"${text}" needs at least two answers.`);
      }
      if (qq.type === 'grid' && (!Array.isArray(qq.rows) || !qq.rows.length)) throw new Bad(`"${text}" needs at least one row.`);
      if (qq.max !== undefined && qq.max !== null) qq.max = int(qq.max, 'Most answers', { min: 1, max: 30 });
      return qq;
    });
    return out;
  });
  return { sections };
}
hub.patch('/:id', need('surveys.edit'), wrap(async (req, res) => {
  const s = await getSurvey(req.params.id); if (!s) return res.status(404).json({ error: 'Not found.' });
  const b = req.body;
  if (s.status !== 'test' && b.definition !== undefined) throw new Bad('Questions can only change while the survey is in Test mode, so answers stay comparable.');
  const min = b.min_group !== undefined ? int(b.min_group, 'Minimum group size', { min: 1, max: 100 }) : s.min_group;
  if (s.anonymous && min < 5) throw new Bad('Anonymous surveys show results only for groups of 5 or more.');
  const groups = b.eligible_groups !== undefined ? (Array.isArray(b.eligible_groups) ? b.eligible_groups : []).map(x => str(x, 'Role group', { max: 60 })) : s.eligible_groups;
  const opens = b.opens_on !== undefined ? isoDate(b.opens_on, 'Opens', { required: false }) : s.opens_on;
  const closes = b.closes_on !== undefined ? isoDate(b.closes_on, 'Closes', { required: false }) : s.closes_on;
  if (opens && closes && closes < opens) throw new Bad('The close date must be after the open date.');
  const def = b.definition !== undefined ? cleanDefinition(b.definition, s.definition) : s.definition;
  await q(`UPDATE sv_surveys SET title=$2, intro=$3, thanks=$4, min_group=$5, eligible_groups=$6, opens_on=$7, closes_on=$8, definition=$9, updated_by=$10, updated_at=now() WHERE id=$1`,
    [s.id, b.title !== undefined ? str(b.title, 'Title', { max: 150 }) : s.title, b.intro !== undefined ? str(b.intro, 'Intro', { max: 1500, required: false }) || '' : s.intro,
      b.thanks !== undefined ? str(b.thanks, 'Thank-you message', { max: 600, required: false }) || '' : s.thanks, min, groups, opens, closes, def, req.hub.actor]);
  if (s.lang === 'es' && (b.definition !== undefined || b.intro !== undefined || b.title !== undefined) && s.translation_status === 'approved') await q(`UPDATE sv_surveys SET translation_status='in_review' WHERE id=$1`, [s.id]);
  await R.markEdited('survey', s.id, req.hub.actor);
  await hubAudit(req, 'survey.edit', `survey:${s.id}`);
  res.json({ ok: true });
}));
hub.post('/:id/status', need('surveys.edit'), wrap(async (req, res) => {
  const s = await getSurvey(req.params.id); if (!s) return res.status(404).json({ error: 'Not found.' });
  const st = req.body.status; if (!STATUS.includes(st)) throw new Bad('Pick Test, Live or Closed.');
  if (s.lang === 'es' && st === 'live' && s.translation_status !== 'approved') throw new Bad('The Spanish version needs a reviewed translation and Compliance approval before it can go Live.');
  if (st === 'live' && s.audience === 'public' && s.review_status !== 'approved') throw new Bad('Customer surveys need Compliance approval before they go Live. Send it to Compliance first.');
  await tx(async c => {
    if (st === 'live' && s.status === 'test') { // test and sample answers never mix with real ones
      await c.query(`DELETE FROM sv_followups WHERE survey_id=$1 AND kind <> 'live'`, [s.id]);
      await c.query(`DELETE FROM sv_responses WHERE survey_id=$1 AND kind <> 'live'`, [s.id]);
      if (s.template_key === 'year_end') await c.query(`DELETE FROM sv_shoutouts WHERE kind <> 'live'`);
    }
    await c.query('UPDATE sv_surveys SET status=$2, updated_by=$3, updated_at=now() WHERE id=$1', [s.id, st, req.hub.actor]);
  });
  await hubAudit(req, 'survey.status', `survey:${s.id}`, { from: s.status, to: st });
  res.json({ ok: true });
}));
hub.post('/:id/sample', need('surveys.edit'), wrap(async (req, res) => {
  const s = await getSurvey(req.params.id); if (!s) return res.status(404).json({ error: 'Not found.' });
  if (s.status !== 'test') throw new Bad('Sample data is only for Test mode.');
  await tx(async c => { await c.query(`DELETE FROM sv_followups WHERE survey_id=$1 AND kind='sample'`, [s.id]); await c.query(`DELETE FROM sv_responses WHERE survey_id=$1 AND kind='sample'`, [s.id]); await addSample(s, c); });
  await hubAudit(req, 'survey.sample', `survey:${s.id}`);
  res.json({ ok: true });
}));
hub.post('/:id/translation', need('surveys.edit', 'surveys.approve'), wrap(async (req, res) => {
  const s = await getSurvey(req.params.id); if (!s || s.lang !== 'es') return res.status(404).json({ error: 'Not found.' });
  const st = req.body.status; if (!['needed', 'in_review', 'approved'].includes(st)) throw new Bad('Pick a translation status.');
  if (st === 'approved' && !has(req, 'surveys.approve')) throw new Bad('Only Compliance can mark a translation approved.');
  await q('UPDATE sv_surveys SET translation_status=$2, updated_by=$3, updated_at=now() WHERE id=$1', [s.id, st, req.hub.actor]);
  await hubAudit(req, 'survey.translation', `survey:${s.id}`, { status: st });
  res.json({ ok: true });
}));
hub.delete('/:id', need('surveys.delete'), wrap(async (req, res) => {
  const s = await getSurvey(req.params.id); if (!s) return res.status(404).json({ error: 'Not found.' });
  await q('DELETE FROM sv_surveys WHERE id=$1', [s.id]); await hubAudit(req, 'survey.delete', `survey:${s.id}`);
  res.json({ ok: true });
}));

// Source-tagged links and QR codes.
hub.post('/:id/links', need('surveys.edit'), wrap(async (req, res) => {
  const s = await getSurvey(req.params.id); if (!s || s.audience !== 'public') return res.status(404).json({ error: 'Not found.' });
  const source = str(req.body.source, 'Source', { max: 80 });
  const branch = req.body.branch ? str(req.body.branch, 'Branch', { max: 80 }) : null;
  if (branch && !P.MARKET_OF[branch]) throw new Bad('Pick a branch from the list.');
  const l = await one('INSERT INTO sv_links (survey_id, code, source, branch, created_by) VALUES ($1,$2,$3,$4,$5) RETURNING id, code', [s.id, code(8), source, branch, req.hub.actor]);
  await hubAudit(req, 'survey.link', `survey:${s.id}`, { source, branch });
  res.json(l);
}));
hub.get('/:id/links/:code/qr.svg', need('surveys.view'), wrap(async (req, res) => {
  const l = await one('SELECT * FROM sv_links WHERE survey_id=$1 AND code=$2', [int(req.params.id, 'Survey'), String(req.params.code)]);
  if (!l) return res.status(404).json({ error: 'Not found.' });
  const url = `${req.protocol}://${req.get('host')}/s/${l.code}`;
  const qr = qrcode(0, 'M'); qr.addData(url); qr.make();
  res.set({ 'Content-Type': 'image/svg+xml', 'Content-Disposition': `${req.query.download ? 'attachment' : 'inline'}; filename="survey-qr-${l.code}.svg"` });
  res.send(qr.createSvgTag({ cellSize: 8, margin: 4, scalable: true }));
}));

// ---------- results (confidential: separate permission) ----------
async function resultsFor(req, s) {
  const kinds = s.status === 'test' ? ['sample', 'test'] : ['live'];
  const rows = await many('SELECT id, submitted_on::text AS submitted_on, path, source, branch, answers FROM sv_responses WHERE survey_id = ANY($1) AND kind = ANY($2)',
    [[s.id, ...(await many('SELECT id FROM sv_surveys WHERE parent_id=$1', [s.id])).map(x => x.id)], kinds]);
  const ctx = { min: s.min_group, anonymous: s.anonymous, nums: Core.numbers(s.definition), sentIdeas: (s.settings || {}).sent_ideas || [] };
  const by = String(req.query.by || '');
  const groups = (s.settings || {}).group_by || [];
  if (by && !groups.includes(by)) throw new Bad('Group by one of the grouping questions.');
  if (Array.isArray(req.query.by)) throw new Bad('Results can be grouped by one question at a time.');
  ctx.by = by || null;
  let out;
  if (s.template_key === 'year_end') {
    const roster = await many(`SELECT m.name, count(*)::int n FROM employees e JOIN markets m ON m.id=e.market_id WHERE e.active AND coalesce(e.username,'') NOT LIKE 'demo.%' GROUP BY m.name`);
    const denom = {}; for (const r of roster) { const k = MARKET_LABEL[r.name] || r.name; denom[k] = (denom[k] || 0) + r.n; }
    ctx.participation = T.MARKETS.map(m => { const n = rows.filter(r => r.answers.q28 === m).length; return { market: m, responses: n, employees: denom[m] || 0, rate: denom[m] ? Math.round(n / denom[m] * 1000) / 10 : null }; });
    ctx.participation.push({ market: 'Market not answered', responses: rows.filter(r => !r.answers.q28).length, employees: null, rate: null });
    const total = Object.values(denom).reduce((a, b) => a + b, 0);
    ctx.participation.total = { responses: rows.length, employees: total, rate: total ? Math.round(rows.length / total * 1000) / 10 : null };
    out = Res.yearEnd(s.definition, rows, ctx);
    out.participationTotal = ctx.participation.total;
  } else if (s.template_key === 'customer_product') {
    const month = req.query.month && /^\d{4}-\d{2}$/.test(req.query.month) ? req.query.month : null;
    const path = ['personal', 'business'].includes(req.query.path) ? req.query.path : null;
    ctx.filters = { path, month, branch: req.query.branch ? String(req.query.branch) : null, source: req.query.source ? String(req.query.source) : null };
    out = Res.customer(s.definition, rows, ctx);
    out.filters = ctx.filters;
    out.followups = (await one(`SELECT count(*)::int n FROM sv_followups WHERE survey_id=$1 AND kind = ANY($2)`, [s.id, kinds])).n;
  } else if (s.template_key === 'frontline') {
    out = Res.frontline(s.definition, rows, ctx);
  } else {
    out = { n: rows.length, locked: s.anonymous && rows.length < s.min_group };
    if (!out.locked) out.questions = Core.allQuestions(s.definition).map(x => ({ num: ctx.nums[x.id], ...Res.summarize(x, rows) }));
  }
  return { ...out, survey: { id: s.id, title: s.title, template_key: s.template_key, status: s.status, anonymous: s.anonymous, min_group: s.min_group, audience: s.audience, group_by: groups, opens_on: s.opens_on, closes_on: s.closes_on },
    sample: s.status === 'test', source: s.status === 'test' ? 'Sample data' : 'Live responses' };
}
hub.get('/:id/results', need('results.view'), wrap(async (req, res) => {
  const s = await getSurvey(req.params.id); if (!s || s.parent_id) return res.status(404).json({ error: 'Not found.' });
  const out = await resultsFor(req, s);
  await hubAudit(req, 'survey.results', `survey:${s.id}`, { by: req.query.by || null });
  res.json(out);
}));
hub.get('/:id/results/didnt-know.csv', need('results.export'), wrap(async (req, res) => {
  const s = await getSurvey(req.params.id); if (!s || s.template_key !== 'customer_product') return res.status(404).json({ error: 'Not found.' });
  const out = await resultsFor(req, s);
  await hubAudit(req, 'survey.export', `survey:${s.id}`, { file: 'didnt-know' });
  res.set({ 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="didnt-know-${today()}.csv"` });
  res.send(toCsv(['Product', 'Path', 'Answered', 'No, I didn\'t know', 'Percent didn\'t know', 'Data'], out.aware.map(a => [a.full, a.path, a.n, a.didnt, a.pct, out.source])));
}));
hub.post('/:id/ideas/:rid/brainstorm', need('results.view'), wrap(async (req, res) => {
  if (!has(req, 'brainstorm.add') && !has(req, 'capture.add')) return res.status(403).json({ error: "You don't have permission to add ideas to the Brainstorm board." });
  const s = await getSurvey(req.params.id); if (!s || s.template_key !== 'frontline') return res.status(404).json({ error: 'Not found.' });
  const rid = int(req.params.rid, 'Answer');
  const r = await one(`SELECT answers->>'f4' AS idea FROM sv_responses WHERE id=$1 AND survey_id=$2`, [rid, s.id]);
  if (!r || !r.idea) return res.status(404).json({ error: 'Not found.' });
  if (((s.settings || {}).sent_ideas || []).includes(rid)) throw new Bad('That idea is already on the Brainstorm board.');
  const minSort = (await one(`SELECT coalesce(min(sort),0) - 1 AS s FROM hub_ideas WHERE col='new'`)).s;
  const i = await one(`INSERT INTO hub_ideas (body, col, sort, created_by, updated_by) VALUES ($1,'new',$2,$3,$3) RETURNING id`,
    [`From the Frontline Product Survey (anonymous${s.status === 'test' ? ', sample' : ''}): ${Core.maskDigits(r.idea)}`.slice(0, 2000), minSort, req.hub.actor]);
  await q(`UPDATE sv_surveys SET settings = jsonb_set(settings, '{sent_ideas}', coalesce(settings->'sent_ideas','[]'::jsonb) || to_jsonb($2::int)) WHERE id=$1`, [s.id, rid]);
  await hubAudit(req, 'idea.add', `idea:${i.id}`, { from: `survey:${s.id}` });
  res.json({ id: i.id });
}));

// =====================================================================
// EMPLOYEE ROUTER (mounted at /api/surveys; any signed-in employee)
// =====================================================================
const employee = express.Router();
employee.use((req, res, next) => (req.user ? next() : res.status(401).json({ error: 'Please sign in.' })));
async function canTake(user, s) {
  if (s.audience !== 'employees' || s.parent_id) return { ok: false };
  if (s.status === 'test') { const p = await hubPerms(user.id); return { ok: p.has('surveys.edit') || p.has('surveys.add'), kind: 'test' }; }
  if (!isOpen(s)) return { ok: false };
  if (s.eligible_groups.length) {
    const e = await one('SELECT role_group FROM employees WHERE id=$1', [user.id]);
    if (!e || !s.eligible_groups.includes(e.role_group)) return { ok: false, why: 'This survey is for ' + s.eligible_groups.join(', ') + ' employees.' };
  }
  return { ok: true, kind: 'live' };
}
employee.get('/open', wrap(async (req, res) => {
  const list = await many(`SELECT * FROM sv_surveys WHERE audience='employees' AND parent_id IS NULL AND status='live'`);
  const out = []; for (const s of list) if ((await canTake(req.user, s)).ok) out.push({ id: s.id, title: s.title, closes_on: s.closes_on });
  res.json(out);
}));
employee.get('/:id', wrap(async (req, res) => {
  const s = await getSurvey(req.params.id); if (!s) return res.status(404).json({ error: 'Not found.' });
  const c = await canTake(req.user, s);
  if (!c.ok) return res.status(404).json({ error: c.why || 'This survey isn\'t open right now.' });
  res.json({ ...publicView(s), test: c.kind === 'test' });
}));
// Deliberately takes nothing from req.user: the response is stored without any link to the person.
employee.post('/:id/responses', wrap(async (req, res) => {
  const s = await getSurvey(req.params.id); if (!s) return res.status(404).json({ error: 'Not found.' });
  const c = await canTake(req.user, s); if (!c.ok) return res.status(404).json({ error: c.why || 'This survey isn\'t open right now.' });
  await storeResponse(s, req.body, { kind: c.kind });
  res.json({ ok: true, shoutout: s.settings && s.settings.shoutout ? s.settings.shoutout.text : null });
}));
// The shout-out form is separate and records names on purpose. It never carries a survey response id.
employee.post('/shoutouts', wrap(async (req, res) => {
  const to = str(req.body.to_name, 'Coworker\'s name', { max: 100 }); const msg = str(req.body.message, 'What they did', { max: 1000 });
  const match = await one(`SELECT id FROM employees WHERE active AND lower(first_name || ' ' || last_name) = lower($1) LIMIT 1`, [to]);
  await q('INSERT INTO sv_shoutouts (from_id, to_name, to_id, message) VALUES ($1,$2,$3,$4)', [req.user.id, to, match ? match.id : null, msg]);
  res.json({ ok: true });
}));

// =====================================================================
// PUBLIC ROUTER (mounted at /api/public/surveys; no sign-in, no session read)
// =====================================================================
const pub = express.Router();
const pubLimit = rateLimit({ windowMs: 60 * 60 * 1000, limit: Number(process.env.SURVEY_RATE_LIMIT || 20), standardHeaders: 'draft-7', legacyHeaders: false, message: { error: 'Too many surveys from this device. Please try again later.' } });
async function byCode(c) {
  const codeStr = String(c || '').slice(0, 20);
  let s = await one('SELECT * FROM sv_surveys WHERE public_code=$1', [codeStr]); let link = null;
  if (!s) { link = await one('SELECT * FROM sv_links WHERE code=$1', [codeStr]); if (link) s = await one('SELECT * FROM sv_surveys WHERE id=$1', [link.survey_id]); }
  return { s, link };
}
// Test mode: only a signed-in person who builds surveys can open the public page.
async function publicAccess(req, s) {
  if (!s || s.audience !== 'public') return { ok: false };
  if (s.status === 'test') {
    const { loadUser } = require('../auth');
    await new Promise((resolve, reject) => loadUser(req, {}, e => (e ? reject(e) : resolve())));
    if (!req.user) return { ok: false };
    const p = await hubPerms(req.user.id); return { ok: p.has('surveys.edit') || p.has('surveys.add'), kind: 'test' };
  }
  return { ok: isOpen(s), kind: 'live' };
}
pub.get('/:code', wrap(async (req, res) => {
  const { s, link } = await byCode(req.params.code); const a = await publicAccess(req, s);
  if (!a.ok) return res.status(404).json({ error: 'This survey isn\'t open right now. Thank you for your interest.' });
  res.json({ ...publicView(s), test: a.kind === 'test', source: link ? link.source : null });
}));
pub.post('/:code/responses', pubLimit, wrap(async (req, res) => {
  if (req.body && req.body.website) return res.json({ ok: true }); // bot trap: real people never see this field
  const { s, link } = await byCode(req.params.code); const a = await publicAccess(req, s);
  if (!a.ok) return res.status(404).json({ error: 'This survey isn\'t open right now.' });
  const r = await storeResponse(s, req.body, { kind: a.kind, source: link ? link.source : 'Direct link', branch: link ? link.branch : null });
  res.json({ ok: true, followup: r.followup });
}));

module.exports = { hub, employee, pub, createFromTemplate, scheduleDates, storeResponse };
