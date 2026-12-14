'use strict';
// Team Hub API. Every route checks the caller's own Team Hub permissions (area + action) on the server.
const express = require('express');
const { one, many, q, tx, audit } = require('../db');
const { Bad, str, int, isoDate, bool, parseCsv, toCsv, TZ } = require('../util');
const pii = require('../pii');
const { hashPassword, tempPassword } = require('../auth');
const P = require('../hub/perms');
const C = require('../hub/catalog');
const R = require('../hub/review');
const { provider } = require('../hub/identity');
const { sanitize } = require('../hub/sanitize');
const PDF = require('../hub/pdf');

const r = express.Router();
const wrap = fn => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
const MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/;
const month = (v, name = 'Month', required = false) => { if (!v && !required) return null; if (!MONTH_RE.test(String(v))) throw new Bad(`${name} must look like 2027-01.`); return String(v); };
const COLS = ['new', 'exploring', 'ready', 'sent', 'approved', 'parked'];
const COL_LABEL = { new: 'New ideas', exploring: 'Exploring', ready: 'Ready for calendar', sent: 'Sent to compliance', approved: 'Approved', parked: 'Parked' };
const nowLabel = () => new Intl.DateTimeFormat('en-US', { timeZone: TZ, month: 'short', day: 'numeric', year: 'numeric' }).format(new Date());
const monthLabel = m => { const [y, mo] = m.split('-').map(Number); return new Date(Date.UTC(y, mo - 1, 15)).toLocaleDateString('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' }); };
const hubAudit = (req, action, target, detail) => audit(req.hub.actor, 'hub.' + action, target, { ...(detail || {}), ...(req.hub.viewAs ? { viewAs: req.hub.viewAs } : {}) });

// ---------- who is calling, and what may they do ----------
async function loadMember(employeeId) {
  const m = await one(`SELECT h.*, e.first_name, e.last_name, e.username, e.must_change, e.active AS emp_active
                         FROM hub_members h JOIN employees e ON e.id=h.employee_id WHERE h.employee_id=$1`, [employeeId]);
  if (!m || !m.emp_active) return null;
  const templates = Object.fromEntries((await many('SELECT key, grants FROM hub_templates')).map(t => [t.key, t]));
  const overrides = await many('SELECT perm, effect, expires_on FROM hub_overrides WHERE employee_id=$1', [employeeId]);
  m.perms = P.effective(m, templates, overrides);
  m.overrides = overrides;
  return m;
}
r.use(wrap(async (req, res, next) => {
  const id = provider().identify(req);
  if (!id) return res.status(401).json({ error: 'Please sign in.' });
  if (req.user?.must_change) return res.status(403).json({ error: 'Please set a new password first.', mustChange: true });
  // People with an admin role finish two-step sign-in before opening the Team Hub.
  if (req.user?.mfaPending) return res.status(403).json({ error: 'Finish two-step sign-in to open the Team Hub.', mfa: req.user.mfaPending });
  const me = await loadMember(id);
  if (!me || !me.perms.size) return res.status(403).json({ error: "You don't have Team Hub access.", noHub: true });
  let who = me; let viewAs = null;
  const asId = Number(req.get('x-hub-view-as') || 0);
  if (asId && asId !== id) {
    if (!me.perms.has('settings.manage')) return res.status(403).json({ error: 'Only people who manage access can preview the hub as someone else.' });
    const t = await loadMember(asId);
    if (!t) return res.status(404).json({ error: 'That person has no Team Hub access.' });
    who = t; viewAs = asId;
    if (req.method !== 'GET') return res.status(403).json({ error: 'Preview is read-only. Stop previewing to make changes.' });
  }
  req.hub = { actor: id, me, who, viewAs, perms: who.perms, scope: P.branchScope(who) };
  next();
}));
const has = (req, perm) => req.hub.perms.has(perm);
const need = (...perms) => (req, res, next) => (perms.some(p => has(req, p)) ? next() : res.status(403).json({ error: "You don't have permission to do that in the Team Hub." }));
const viewLog = area => (req, res, next) => { hubAudit(req, 'view', area).catch(() => {}); next(); };

// ---------- surveys (builder, results, follow-ups, scorecard) ----------
r.use('/surveys', require('./surveys').hub);

// ---------- me ----------
r.get('/me', wrap(async (req, res) => {
  const w = req.hub.who;
  if (req.hub.viewAs) await hubAudit(req, 'view_as', `employee:${req.hub.viewAs}`);
  res.json({
    id: w.employee_id, name: `${w.first_name} ${w.last_name}`, roles: w.roles, perms: [...req.hub.perms].sort(),
    scope: P.scopeLabel(w), branches: req.hub.scope, viewAs: req.hub.viewAs, actorName: `${req.hub.me.first_name} ${req.hub.me.last_name}`,
    areas: P.AREAS, actions: P.ACTIONS, markets: P.MARKETS, channels: C.CHANNELS, metrics: C.METRICS, cols: COLS.map(k => [k, COL_LABEL[k]])
  });
}));

// People who can be tagged as an idea owner.
r.get('/members', need('brainstorm.view', 'capture.add'), wrap(async (req, res) => {
  res.json(await many(`SELECT h.employee_id AS id, e.first_name || ' ' || e.last_name AS name FROM hub_members h JOIN employees e ON e.id=h.employee_id
    WHERE h.active AND e.active AND (h.expires_on IS NULL OR h.expires_on >= CURRENT_DATE) ORDER BY e.first_name, e.last_name`));
}));

// ---------- files (uploads) ----------
const MIME = ['image/png', 'image/jpeg', 'image/gif', 'image/webp', 'application/pdf', 'video/mp4', 'video/quicktime'];
r.post('/files', need('capture.add', 'brainstorm.add', 'assets.add', 'plans.add'), express.raw({ type: () => true, limit: '12mb' }), wrap(async (req, res) => {
  const mime = String(req.get('content-type') || '').split(';')[0].trim().toLowerCase();
  if (!MIME.includes(mime)) throw new Bad('Upload a picture (PNG, JPG, GIF, WebP), a PDF, or an MP4/MOV video.');
  if (!Buffer.isBuffer(req.body) || !req.body.length) throw new Bad('The file is empty.');
  const name = str(req.query.name, 'File name', { max: 150 }).replace(/[^\w .()-]/g, '_');
  const f = await one('INSERT INTO hub_files (name, mime, size, data, created_by) VALUES ($1,$2,$3,$4,$5) RETURNING id, name, mime, size', [name, mime, req.body.length, req.body, req.hub.actor]);
  await hubAudit(req, 'file.upload', `file:${f.id}`, { name, size: f.size });
  res.json(f);
}));
r.get('/files/:id', wrap(async (req, res) => {
  const f = await one('SELECT name, mime, data FROM hub_files WHERE id=$1', [int(req.params.id, 'File')]);
  if (!f) return res.status(404).json({ error: 'Not found.' });
  res.set({ 'Content-Type': f.mime, 'Content-Security-Policy': "default-src 'none'; img-src 'self' data:; style-src 'unsafe-inline'; sandbox", 'X-Content-Type-Options': 'nosniff',
    'Content-Disposition': `${req.query.download ? 'attachment' : 'inline'}; filename="${f.name.replace(/"/g, '')}"`, 'Cache-Control': 'private, max-age=300' });
  res.send(f.data);
}));

// ---------- comments ----------
r.get('/comments/:type/:id', wrap(async (req, res) => {
  const t = R.TYPES[req.params.type]; if (!t) throw new Bad('Unknown item.');
  if (!has(req, `${t.area}.view`)) return res.status(403).json({ error: "You don't have permission to do that in the Team Hub." });
  res.json(await many(`SELECT c.id, c.body, c.created_at, e.first_name || ' ' || e.last_name AS author FROM hub_comments c LEFT JOIN employees e ON e.id=c.author_id
                        WHERE item_type=$1 AND item_id=$2 ORDER BY c.created_at`, [req.params.type, req.params.id]));
}));
r.post('/comments/:type/:id', wrap(async (req, res) => {
  const t = R.TYPES[req.params.type]; if (!t) throw new Bad('Unknown item.');
  if (!has(req, `${t.area}.comment`)) return res.status(403).json({ error: "You don't have permission to comment here." });
  if (!(await R.getItem(req.params.type, req.params.id))) return res.status(404).json({ error: 'Not found.' });
  const body = str(req.body.body, 'Comment', { max: 2000 });
  const c = await one('INSERT INTO hub_comments (item_type, item_id, body, author_id) VALUES ($1,$2,$3,$4) RETURNING id', [req.params.type, req.params.id, body, req.hub.actor]);
  await hubAudit(req, 'comment', `${req.params.type}:${req.params.id}`);
  res.json(c);
}));

// ---------- compliance review ----------
r.post('/review/:type/:id/send', wrap(async (req, res) => {
  const { type, id } = req.params; const t = R.TYPES[type]; if (!t) throw new Bad('Unknown item.');
  if (!has(req, `${t.area}.edit`)) return res.status(403).json({ error: "You don't have permission to send this to compliance." });
  const item = await R.getItem(type, id); if (!item) return res.status(404).json({ error: 'Not found.' });
  if (item.review_status === 'sent') throw new Bad('This is already waiting on compliance.');
  if (item.review_status === 'approved') throw new Bad('This is already approved.');
  await tx(async c => { await R.setStatus(type, id, 'sent', c); await R.log(type, id, 'sent', req.hub.actor, str(req.body.comment, 'Note', { max: 1000, required: false }), null, c); });
  await hubAudit(req, 'review.send', `${type}:${id}`);
  res.json({ ok: true });
}));
r.post('/review/:type/:id/decide', wrap(async (req, res) => {
  const { type, id } = req.params; const t = R.TYPES[type]; if (!t) throw new Bad('Unknown item.');
  if (!has(req, `${t.area}.approve`)) return res.status(403).json({ error: "You don't have permission to approve this." });
  const decision = req.body.decision;
  if (!['approved', 'approved_notes', 'changes'].includes(decision)) throw new Bad('Choose Approve, Approve with notes, or Request changes.');
  const comment = str(req.body.comment, 'Comment', { max: 2000, required: decision !== 'approved' });
  const item = await R.getItem(type, id); if (!item) return res.status(404).json({ error: 'Not found.' });
  if (item.created_by === req.hub.actor) return res.status(403).json({ error: 'You created this item, so someone else has to approve it.' });
  if (item.review_status !== 'sent') throw new Bad('Only items sent to compliance can be approved or sent back.');
  await tx(async c => {
    await R.setStatus(type, id, decision === 'changes' ? 'changes' : 'approved', c);
    await R.log(type, id, decision, req.hub.actor, comment, R.contentOf(type, item), c);
  });
  await hubAudit(req, 'review.' + decision, `${type}:${id}`, { comment });
  res.json({ ok: true });
}));
r.get('/review/queue', wrap(async (req, res) => {
  const out = [];
  for (const [type, t] of Object.entries(R.TYPES)) {
    if (!has(req, `${t.area}.approve`)) continue;
    const rows = await many(`SELECT x.*, e.first_name || ' ' || e.last_name AS creator,
        (SELECT at FROM hub_reviews WHERE item_type=$1 AND item_id = x.${t.key}::text AND action='sent' ORDER BY at DESC LIMIT 1) AS sent_at,
        (SELECT comment FROM hub_reviews WHERE item_type=$1 AND item_id = x.${t.key}::text AND action='sent' ORDER BY at DESC LIMIT 1) AS sent_note
      FROM ${t.table} x LEFT JOIN employees e ON e.id=x.created_by WHERE x.review_status='sent'`, [type]);
    for (const x of rows) out.push({ type, id: String(x[t.key]), label: t.label, title: t.title(x), creator: x.creator, mine: x.created_by === req.hub.who.employee_id, sent_at: x.sent_at, note: x.sent_note,
      preview: type === 'asset' ? { file_id: x.file_id } : type === 'product' ? { text: x.ad_copy } : type === 'channel' ? { text: x.message } : type === 'month' ? { text: `${x.hook} | Consumer: ${x.consumer.join(', ')} | Commercial: ${x.commercial.join(', ')}` } : type === 'idea' ? { text: x.body } : { text: '' } });
  }
  out.sort((a, b) => String(a.sent_at).localeCompare(String(b.sent_at)));
  res.json(out);
}));
r.get('/review/:type/:id/history', wrap(async (req, res) => {
  const t = R.TYPES[req.params.type]; if (!t) throw new Bad('Unknown item.');
  if (!has(req, `${t.area}.view`)) return res.status(403).json({ error: "You don't have permission to do that in the Team Hub." });
  res.json(await many(`SELECT r.action, r.comment, r.at, e.first_name || ' ' || e.last_name AS actor FROM hub_reviews r LEFT JOIN employees e ON e.id=r.actor_id
                        WHERE item_type=$1 AND item_id=$2 ORDER BY r.at DESC, r.id DESC`, [req.params.type, req.params.id]));
}));

// ---------- ideas: Quick Capture + Brainstorm board ----------
r.get('/ideas', need('brainstorm.view'), viewLog('brainstorm'), wrap(async (req, res) => {
  res.json(await many(`SELECT i.id, i.body, i.col, i.sort, i.product, p.name AS product_name, i.month, i.market, i.owner_id, i.file_ids, i.review_status, i.created_at, i.created_by,
      ow.first_name || ' ' || ow.last_name AS owner, cr.first_name || ' ' || cr.last_name AS creator,
      (SELECT count(*)::int FROM hub_votes v WHERE v.idea_id=i.id) AS votes,
      EXISTS (SELECT 1 FROM hub_votes v WHERE v.idea_id=i.id AND v.employee_id=$1) AS voted,
      (SELECT count(*)::int FROM hub_comments c WHERE c.item_type='idea' AND c.item_id=i.id::text) AS comments
    FROM hub_ideas i LEFT JOIN hub_products p ON p.slug=i.product LEFT JOIN employees ow ON ow.id=i.owner_id LEFT JOIN employees cr ON cr.id=i.created_by
    ORDER BY i.sort, i.id`, [req.hub.who.employee_id]));
}));
r.get('/ideas/mine', need('capture.view', 'capture.add'), wrap(async (req, res) => {
  res.json(await many(`SELECT i.id, i.body, i.col, p.name AS product_name, i.created_at FROM hub_ideas i LEFT JOIN hub_products p ON p.slug=i.product WHERE i.created_by=$1 ORDER BY i.created_at DESC LIMIT 10`, [req.hub.who.employee_id]));
}));
async function productSlug(v) { if (!v) return null; const p = await one('SELECT slug FROM hub_products WHERE slug=$1', [String(v)]); if (!p) throw new Bad('Pick a product from the list.'); return p.slug; }
const market = v => { if (!v) return null; if (!P.MARKETS[v]) throw new Bad('Pick a market from the list.'); return v; };
r.post('/ideas', need('capture.add', 'brainstorm.add'), wrap(async (req, res) => {
  const body = str(req.body.body, 'Idea', { max: 2000 });
  const fileIds = (Array.isArray(req.body.file_ids) ? req.body.file_ids : []).slice(0, 5).map(x => int(x, 'File'));
  const minSort = (await one(`SELECT coalesce(min(sort),0) - 1 AS s FROM hub_ideas WHERE col='new'`)).s;
  const i = await one(`INSERT INTO hub_ideas (body, col, sort, product, month, market, owner_id, file_ids, created_by, updated_by) VALUES ($1,'new',$2,$3,$4,$5,$6,$7,$6,$6) RETURNING id`,
    [body, minSort, await productSlug(req.body.product), month(req.body.month), market(req.body.market), req.hub.actor, fileIds]);
  await hubAudit(req, 'idea.add', `idea:${i.id}`);
  res.json(i);
}));
r.patch('/ideas/:id', need('brainstorm.edit'), wrap(async (req, res) => {
  const id = int(req.params.id, 'Idea'); const b = req.body;
  const cur = await one('SELECT * FROM hub_ideas WHERE id=$1', [id]); if (!cur) return res.status(404).json({ error: 'Not found.' });
  await q(`UPDATE hub_ideas SET body=$2, product=$3, month=$4, market=$5, owner_id=$6, updated_by=$7, updated_at=now() WHERE id=$1`,
    [id, b.body !== undefined ? str(b.body, 'Idea', { max: 2000 }) : cur.body, b.product !== undefined ? await productSlug(b.product) : cur.product,
      b.month !== undefined ? month(b.month) : cur.month, b.market !== undefined ? market(b.market) : cur.market,
      b.owner_id !== undefined ? (b.owner_id ? int(b.owner_id, 'Owner') : null) : cur.owner_id, req.hub.actor]);
  await R.markEdited('idea', id, req.hub.actor);
  await hubAudit(req, 'idea.edit', `idea:${id}`);
  res.json({ ok: true });
}));
r.post('/ideas/:id/move', need('brainstorm.edit'), wrap(async (req, res) => {
  const id = int(req.params.id, 'Idea'); const col = req.body.col;
  if (!COLS.includes(col)) throw new Bad('Pick a column.');
  const cur = await one('SELECT * FROM hub_ideas WHERE id=$1', [id]); if (!cur) return res.status(404).json({ error: 'Not found.' });
  if (col === 'approved' && cur.review_status !== 'approved') return res.status(400).json({ error: 'Only a compliance approval moves a card to Approved.' });
  if (cur.col === 'sent' && col !== 'sent') return res.status(400).json({ error: 'This card is waiting on compliance. It moves when they decide.' });
  const sort = Number.isFinite(Number(req.body.sort)) ? Number(req.body.sort) : (await one('SELECT coalesce(max(sort),0)+1 AS s FROM hub_ideas WHERE col=$1', [col])).s;
  await tx(async c => {
    await c.query('UPDATE hub_ideas SET col=$2, sort=$3, updated_by=$4, updated_at=now() WHERE id=$1', [id, col, sort, req.hub.actor]);
    if (col === 'sent' && cur.col !== 'sent') { await R.setStatus('idea', id, 'sent', c); await R.log('idea', id, 'sent', req.hub.actor, 'Moved to Sent to compliance', null, c); }
  });
  await hubAudit(req, 'idea.move', `idea:${id}`, { from: cur.col, to: col });
  res.json({ ok: true });
}));
r.delete('/ideas/:id', need('brainstorm.delete'), wrap(async (req, res) => {
  const id = int(req.params.id, 'Idea');
  await q('DELETE FROM hub_ideas WHERE id=$1', [id]); await hubAudit(req, 'idea.delete', `idea:${id}`);
  res.json({ ok: true });
}));
r.post('/ideas/:id/vote', need('brainstorm.comment'), wrap(async (req, res) => {
  const id = int(req.params.id, 'Idea');
  const d = await q('DELETE FROM hub_votes WHERE idea_id=$1 AND employee_id=$2', [id, req.hub.actor]);
  if (!d.rowCount) await q('INSERT INTO hub_votes (idea_id, employee_id) VALUES ($1,$2) ON CONFLICT DO NOTHING', [id, req.hub.actor]);
  res.json({ voted: !d.rowCount });
}));
r.post('/ideas/:id/to-calendar', need('calendar.edit'), wrap(async (req, res) => {
  const id = int(req.params.id, 'Idea'); const m = month(req.body.month, 'Month', true);
  const idea = await one('SELECT i.*, p.lanes FROM hub_ideas i LEFT JOIN hub_products p ON p.slug=i.product WHERE i.id=$1', [id]);
  if (!idea) return res.status(404).json({ error: 'Not found.' });
  if (!idea.product) throw new Bad('Tag this idea with a product first, then place it on the calendar.');
  const lane = req.body.lane === 'commercial' ? 'commercial' : req.body.lane === 'consumer' ? 'consumer' : (idea.lanes === 'b' ? 'commercial' : 'consumer');
  await placeProduct(req, m, lane, idea.product);
  await q('UPDATE hub_ideas SET month=$2 WHERE id=$1', [id, m]);
  res.json({ ok: true });
}));

// ---------- products ----------
r.get('/products', need('products.view'), viewLog('products'), wrap(async (req, res) => {
  res.json(await many(`SELECT p.slug, p.name, p.lanes, p.kind, p.review_status,
      (SELECT count(*)::int FROM hub_months m WHERE NOT m.past AND (p.slug = ANY(m.consumer) OR p.slug = ANY(m.commercial))) AS months
    FROM hub_products p ORDER BY p.sort, p.name`));
}));
r.get('/products/:slug', need('products.view'), wrap(async (req, res) => {
  const p = await one(`SELECT p.*, u.first_name || ' ' || u.last_name AS updated_by_name FROM hub_products p LEFT JOIN employees u ON u.id=p.updated_by WHERE slug=$1`, [req.params.slug]);
  if (!p) return res.status(404).json({ error: 'Not found.' });
  p.featured = (await many('SELECT month, past FROM hub_months WHERE $1 = ANY(consumer) OR $1 = ANY(commercial) ORDER BY month', [p.slug]));
  p.assets = has(req, 'assets.view') ? await many(`SELECT id, title, kind, file_id, month, review_status, expires_on FROM hub_assets WHERE product=$1 ORDER BY month NULLS LAST, id`, [p.slug]) : null;
  p.chart = has(req, 'dashboards.view') ? await productSeries(req, p.slug) : null;
  res.json(p);
}));
r.post('/products', need('products.add'), wrap(async (req, res) => {
  const name = str(req.body.name, 'Product name', { max: 80 });
  const lanes = ['c', 'b', 'cb'].includes(req.body.lanes) ? req.body.lanes : (() => { throw new Bad('Choose Consumer, Commercial, or both.'); })();
  const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'product';
  if (await one('SELECT 1 FROM hub_products WHERE slug=$1', [slug])) throw new Bad('A product with that name already exists.');
  await q(`INSERT INTO hub_products (slug, name, lanes, kind, sort, created_by, updated_by) VALUES ($1,$2,$3,'service',1000,$4,$4)`, [slug, name, lanes, req.hub.actor]);
  await hubAudit(req, 'product.add', `product:${slug}`);
  res.json({ slug });
}));
r.patch('/products/:slug', need('products.edit'), wrap(async (req, res) => {
  const p = await one('SELECT * FROM hub_products WHERE slug=$1', [req.params.slug]); if (!p) return res.status(404).json({ error: 'Not found.' });
  const b = req.body;
  const points = b.points !== undefined ? (Array.isArray(b.points) ? b.points : []).slice(0, 3).map((x, i) => str(x, `Talking point ${i + 1}`, { max: 200, required: false }) || '') : p.points;
  const url = b.rates_url !== undefined ? str(b.rates_url, 'Rates link', { max: 300, required: false }) : p.rates_url;
  if (url && !/^https:\/\//i.test(url)) throw new Bad('The rates link must start with https://');
  await q(`UPDATE hub_products SET description=$2, audience=$3, points=$4, rates_url=$5, ad_copy=$6, updated_by=$7, updated_at=now() WHERE slug=$1`,
    [p.slug, b.description !== undefined ? str(b.description, 'Description', { max: 600, required: false }) || '' : p.description,
      b.audience !== undefined ? str(b.audience, 'Who it is for', { max: 400, required: false }) || '' : p.audience,
      JSON.stringify(points), url, b.ad_copy !== undefined ? str(b.ad_copy, 'Ad copy', { max: 3000, required: false }) || '' : p.ad_copy, req.hub.actor]);
  const reset = await R.markEdited('product', p.slug, req.hub.actor);
  await hubAudit(req, 'product.edit', `product:${p.slug}`);
  res.json({ ok: true, reset });
}));
r.delete('/products/:slug', need('products.delete'), wrap(async (req, res) => {
  await q('UPDATE hub_months SET consumer=array_remove(consumer,$1), commercial=array_remove(commercial,$1)', [req.params.slug]);
  await q('DELETE FROM hub_products WHERE slug=$1', [req.params.slug]);
  await hubAudit(req, 'product.delete', `product:${req.params.slug}`);
  res.json({ ok: true });
}));

// ---------- marketing calendar ----------
const canWorkCalendar = req => ['calendar.add', 'calendar.edit', 'calendar.approve'].some(p => has(req, p));
async function calendarData(req) {
  const months = await many(`SELECT m.*, u.first_name || ' ' || u.last_name AS updated_by_name FROM hub_months m LEFT JOIN employees u ON u.id=m.updated_by WHERE NOT past ORDER BY month`);
  const channels = await many('SELECT * FROM hub_channels ORDER BY month, id');
  const assets = await many(`SELECT ma.month, ma.final, a.id, a.title, a.review_status, a.file_id, a.expires_on FROM hub_month_assets ma JOIN hub_assets a ON a.id=ma.asset_id ORDER BY a.id`);
  const published = !canWorkCalendar(req);
  return {
    published,
    months: months.map(m => (published && m.review_status !== 'approved')
      ? { month: m.month, label: monthLabel(m.month), hidden: true }
      : { ...m, label: monthLabel(m.month), channels: channels.filter(c => c.month === m.month), assets: assets.filter(a => a.month === m.month) })
  };
}
r.get('/calendar', need('calendar.view'), viewLog('calendar'), wrap(async (req, res) => res.json(await calendarData(req))));
async function lanesOf() { return Object.fromEntries((await many('SELECT slug, lanes, name FROM hub_products')).map(p => [p.slug, p])); }
async function placeProduct(req, m, lane, slug) {
  const L = await lanesOf(); const p = L[slug]; if (!p) throw new Bad('Unknown product.');
  if (lane === 'consumer' && p.lanes === 'b') throw new Bad(`${p.name} is a Commercial product. Put it in the Commercial slot.`);
  if (lane === 'commercial' && p.lanes === 'c') throw new Bad(`${p.name} is a Consumer product. Put it in the Consumer slot.`);
  const cur = await one('SELECT * FROM hub_months WHERE month=$1 AND NOT past', [m]); if (!cur) throw new Bad('That month is not on the calendar.');
  if (!cur[lane].includes(slug)) await q(`UPDATE hub_months SET ${lane}=array_append(${lane},$2), updated_by=$3, updated_at=now() WHERE month=$1`, [m, slug, req.hub.actor]);
  await R.markEdited('month', m, req.hub.actor);
  await hubAudit(req, 'calendar.place', `month:${m}`, { lane, product: slug });
}
r.put('/calendar/:month', need('calendar.edit'), wrap(async (req, res) => {
  const m = month(req.params.month, 'Month', true);
  const cur = await one('SELECT * FROM hub_months WHERE month=$1 AND NOT past', [m]); if (!cur) return res.status(404).json({ error: 'Not found.' });
  const L = await lanesOf();
  const list = (v, lane) => {
    const arr = [...new Set((Array.isArray(v) ? v : []).map(String))].slice(0, 8);
    for (const s of arr) {
      if (!L[s]) throw new Bad('Unknown product.');
      if (lane === 'consumer' && L[s].lanes === 'b') throw new Bad(`${L[s].name} is a Commercial product. It can only go in a Commercial slot.`);
      if (lane === 'commercial' && L[s].lanes === 'c') throw new Bad(`${L[s].name} is a Consumer product. It can only go in a Consumer slot.`);
    }
    return arr;
  };
  const consumer = req.body.consumer !== undefined ? list(req.body.consumer, 'consumer') : cur.consumer;
  const commercial = req.body.commercial !== undefined ? list(req.body.commercial, 'commercial') : cur.commercial;
  const hook = req.body.hook !== undefined ? (str(req.body.hook, 'Hook', { max: 200, required: false }) || '') : cur.hook;
  const changed = JSON.stringify([consumer, commercial, hook]) !== JSON.stringify([cur.consumer, cur.commercial, cur.hook]);
  if (changed) {
    await q('UPDATE hub_months SET consumer=$2, commercial=$3, hook=$4, updated_by=$5, updated_at=now() WHERE month=$1', [m, consumer, commercial, hook, req.hub.actor]);
    await R.markEdited('month', m, req.hub.actor);
    await hubAudit(req, 'calendar.edit', `month:${m}`, { consumer, commercial, hook });
  }
  res.json({ ok: true, changed });
}));
r.post('/calendar/reset', need('calendar.edit'), wrap(async (req, res) => {
  for (const [i, [c, b, hook]] of C.PLAN.entries()) {
    const m = C.CAL_MONTHS[i];
    const cur = await one('SELECT * FROM hub_months WHERE month=$1', [m]);
    if (cur && JSON.stringify([cur.consumer, cur.commercial, cur.hook]) !== JSON.stringify([c, b, hook])) {
      await q('UPDATE hub_months SET consumer=$2, commercial=$3, hook=$4, updated_by=$5, updated_at=now() WHERE month=$1', [m, c, b, hook, req.hub.actor]);
      await R.markEdited('month', m, req.hub.actor);
    }
  }
  await hubAudit(req, 'calendar.reset', 'calendar');
  res.json({ ok: true });
}));
r.patch('/channels/:id', need('calendar.edit'), wrap(async (req, res) => {
  const id = int(req.params.id, 'Channel'); const c = await one('SELECT * FROM hub_channels WHERE id=$1', [id]); if (!c) return res.status(404).json({ error: 'Not found.' });
  const STAT = ['Not started', 'Drafting', 'In review', 'Scheduled', 'Live', 'Done'];
  const status = req.body.status !== undefined ? req.body.status : c.status; if (!STAT.includes(status)) throw new Bad('Pick a status.');
  await q('UPDATE hub_channels SET owner_name=$2, status=$3, message=$4, updated_by=$5, updated_at=now() WHERE id=$1',
    [id, req.body.owner_name !== undefined ? (str(req.body.owner_name, 'Owner', { max: 80, required: false }) || '') : c.owner_name, status,
      req.body.message !== undefined ? (str(req.body.message, 'Message', { max: 1000, required: false }) || '') : c.message, req.hub.actor]);
  if (req.body.message !== undefined && req.body.message !== c.message) await R.markEdited('channel', id, req.hub.actor);
  await hubAudit(req, 'channel.edit', `channel:${id}`);
  res.json({ ok: true });
}));
r.post('/calendar/:month/assets', need('calendar.edit'), wrap(async (req, res) => {
  const m = month(req.params.month, 'Month', true); const aid = int(req.body.asset_id, 'Asset'); const final = bool(req.body.final);
  const a = await one('SELECT * FROM hub_assets WHERE id=$1', [aid]); if (!a) return res.status(404).json({ error: 'Not found.' });
  if (!(await one('SELECT 1 FROM hub_months WHERE month=$1 AND NOT past', [m]))) return res.status(404).json({ error: 'Not found.' });
  const expired = a.expires_on && a.expires_on < new Date().toISOString().slice(0, 10);
  if (final && (a.review_status !== 'approved' || expired)) return res.status(400).json({ error: 'Only approved assets can be attached as final.' });
  await q(`INSERT INTO hub_month_assets (month, asset_id, final, added_by) VALUES ($1,$2,$3,$4) ON CONFLICT (month, asset_id) DO UPDATE SET final=EXCLUDED.final`, [m, aid, final, req.hub.actor]);
  await hubAudit(req, 'calendar.asset', `month:${m}`, { asset: aid, final });
  res.json({ ok: true });
}));
r.delete('/calendar/:month/assets/:aid', need('calendar.edit'), wrap(async (req, res) => {
  await q('DELETE FROM hub_month_assets WHERE month=$1 AND asset_id=$2', [req.params.month, int(req.params.aid, 'Asset')]);
  await hubAudit(req, 'calendar.asset_remove', `month:${req.params.month}`);
  res.json({ ok: true });
}));
r.post('/calendar/:month/final', need('calendar.edit'), wrap(async (req, res) => {
  const m = month(req.params.month, 'Month', true); const final = bool(req.body.final);
  const cur = await one('SELECT * FROM hub_months WHERE month=$1 AND NOT past', [m]); if (!cur) return res.status(404).json({ error: 'Not found.' });
  if (final && cur.review_status !== 'approved') return res.status(400).json({ error: 'Only months approved by compliance can be marked final.' });
  await q('UPDATE hub_months SET final=$2 WHERE month=$1', [m, final]);
  await hubAudit(req, 'calendar.final', `month:${m}`, { final });
  res.json({ ok: true });
}));

// ---------- plans and reports ----------
const DOC_KINDS = ['Plan', 'Campaign brief', 'Meeting notes', 'Report'];
r.get('/docs', need('plans.view'), viewLog('plans'), wrap(async (req, res) => {
  res.json(await many(`SELECT d.id, d.title, d.kind, d.review_status, d.updated_at, u.first_name || ' ' || u.last_name AS updated_by_name FROM hub_docs d LEFT JOIN employees u ON u.id=d.updated_by ORDER BY d.updated_at DESC`));
}));
r.get('/docs/:id', need('plans.view'), wrap(async (req, res) => {
  const d = await one(`SELECT d.*, u.first_name || ' ' || u.last_name AS updated_by_name, c.first_name || ' ' || c.last_name AS created_by_name FROM hub_docs d LEFT JOIN employees u ON u.id=d.updated_by LEFT JOIN employees c ON c.id=d.created_by WHERE d.id=$1`, [int(req.params.id, 'Document')]);
  if (!d) return res.status(404).json({ error: 'Not found.' });
  res.json(d);
}));
r.post('/docs', need('plans.add'), wrap(async (req, res) => {
  const kind = DOC_KINDS.includes(req.body.kind) ? req.body.kind : 'Plan';
  const d = await one('INSERT INTO hub_docs (title, kind, body, created_by, updated_by) VALUES ($1,$2,$3,$4,$4) RETURNING id', [str(req.body.title, 'Title', { max: 150 }), kind, sanitize(req.body.body || ''), req.hub.actor]);
  await hubAudit(req, 'doc.add', `doc:${d.id}`);
  res.json(d);
}));
r.put('/docs/:id', need('plans.edit'), wrap(async (req, res) => {
  const id = int(req.params.id, 'Document'); const d = await one('SELECT * FROM hub_docs WHERE id=$1', [id]); if (!d) return res.status(404).json({ error: 'Not found.' });
  const title = req.body.title !== undefined ? str(req.body.title, 'Title', { max: 150 }) : d.title;
  const body = req.body.body !== undefined ? sanitize(req.body.body) : d.body;
  if (title === d.title && body === d.body) return res.json({ ok: true, changed: false });
  await q('UPDATE hub_docs SET title=$2, body=$3, updated_by=$4, updated_at=now() WHERE id=$1', [id, title, body, req.hub.actor]);
  const reset = await R.markEdited('doc', id, req.hub.actor);
  await hubAudit(req, 'doc.edit', `doc:${id}`);
  res.json({ ok: true, changed: true, reset });
}));
r.delete('/docs/:id', need('plans.delete'), wrap(async (req, res) => {
  const id = int(req.params.id, 'Document'); await q('DELETE FROM hub_docs WHERE id=$1', [id]); await hubAudit(req, 'doc.delete', `doc:${id}`); res.json({ ok: true });
}));

// ---------- PDF snapshots ----------
const SNAP_AREA = { doc: 'plans', calendar: 'calendar', board: 'brainstorm', 'dash-product': 'dashboards', 'dash-branch': 'dashboards' };
r.get('/snapshots', wrap(async (req, res) => {
  const areas = Object.entries(SNAP_AREA).filter(([, a]) => has(req, `${a}.view`)).map(([s]) => s);
  if (!areas.length) return res.status(403).json({ error: "You don't have permission to do that in the Team Hub." });
  res.json(await many(`SELECT s.id, s.title, s.source, s.source_id, s.final, s.created_at, length(s.pdf) AS size, e.first_name || ' ' || e.last_name AS created_by_name
    FROM hub_snapshots s LEFT JOIN employees e ON e.id=s.created_by WHERE s.source = ANY($1) ORDER BY s.created_at DESC, s.id DESC`, [areas]));
}));
r.get('/snapshots/:id/pdf', wrap(async (req, res) => {
  const s = await one('SELECT * FROM hub_snapshots WHERE id=$1', [int(req.params.id, 'Snapshot')]);
  if (!s) return res.status(404).json({ error: 'Not found.' });
  if (!has(req, `${SNAP_AREA[s.source]}.view`)) return res.status(403).json({ error: "You don't have permission to do that in the Team Hub." });
  await hubAudit(req, 'export.open', `snapshot:${s.id}`);
  res.set({ 'Content-Type': 'application/pdf', 'Content-Disposition': `${req.query.download ? 'attachment' : 'inline'}; filename="${s.title.replace(/[^\w ,.-]/g, '')}.pdf"`, 'X-Content-Type-Options': 'nosniff' });
  res.send(s.pdf);
}));
r.post('/snapshots', wrap(async (req, res) => {
  const source = req.body.source; const area = SNAP_AREA[source]; if (!area) throw new Bad('Unknown snapshot type.');
  if (!has(req, `${area}.export`)) return res.status(403).json({ error: "You don't have permission to export PDFs here." });
  const final = bool(req.body.final); const date = nowLabel(); let title, pdf, sourceId = null;
  const by = `Saved by ${req.hub.me.first_name} ${req.hub.me.last_name}, ${date}`;
  if (source === 'doc') {
    const d = await one('SELECT * FROM hub_docs WHERE id=$1', [int(req.body.source_id, 'Document')]); if (!d) return res.status(404).json({ error: 'Not found.' });
    if (final && d.review_status !== 'approved') return res.status(400).json({ error: 'Only approved documents can be saved as a final PDF.' });
    title = `${d.title} – ${date}`; sourceId = String(d.id);
    pdf = await PDF.docPdf({ title: d.title, body: d.body }, { subtitle: by, final });
  } else if (source === 'calendar') {
    const data = await calendarData(req); const L = await lanesOf(); const names = Object.fromEntries(Object.values(L).map(p => [p.slug, p.name]));
    const STATUS = { draft: 'Draft', sent: 'Sent to compliance', changes: 'Changes requested', approved: 'Approved', needs_review: 'Needs review' };
    const months = data.months.filter(m => !m.hidden).map(m => ({
      label: m.label, hook: m.hook, consumer: m.consumer, commercial: m.commercial,
      include: !final || m.review_status === 'approved',
      statusText: `${STATUS[m.review_status] || m.review_status}${m.final ? ', marked final' : ''}`,
      channels: m.channels.map(c => `${(C.CHANNELS.find(x => x[0] === c.channel) || [, c.channel])[1]}: ${c.status}${c.owner_name ? ' (' + c.owner_name + ')' : ''}`),
      assets: m.assets.filter(a => a.final && a.review_status === 'approved').map(a => a.title)
    }));
    title = `Marketing Calendar – ${date}`;
    pdf = await PDF.calendarPdf(months, names, { title: `Marketing Calendar${final ? ' (final)' : ''}`, subtitle: `January 2027 to April 2028. ${by}`, final });
  } else if (source === 'board') {
    if (final) throw new Bad('The brainstorm board is saved as a working snapshot only.');
    const ideas = await many('SELECT i.body, i.col, p.name AS product, i.market, i.month FROM hub_ideas i LEFT JOIN hub_products p ON p.slug=i.product ORDER BY sort, id');
    title = `Brainstorm Board – ${date}`;
    pdf = await PDF.boardPdf(COLS.map(c => [COL_LABEL[c], ideas.filter(i => i.col === c).map(i => ({ body: i.body, meta: [i.product, i.market, i.month].filter(Boolean).join(', ') }))]), { title: 'Brainstorm Board', subtitle: by });
  } else {
    if (final) throw new Bad('Dashboards are saved as working snapshots only.');
    if (source === 'dash-product') {
      const slug = await productSlug(req.body.source_id); if (!slug) throw new Bad('Pick a product.');
      const s = await productSeries(req, slug); const name = (await one('SELECT name FROM hub_products WHERE slug=$1', [slug])).name; sourceId = slug;
      title = `${name} Performance – ${date}`;
      pdf = await PDF.tablePdf(`${name} performance`, [
        { heading: 'New accounts by month', note: `${s.source} | ${s.scopeLabel}`, bars: s.points.map(p => ({ label: p.month.slice(2), value: p.new_accounts, mark: p.featured })), legend: 'Red bars = months the product was featured on the calendar.' },
        { heading: 'Monthly totals', cols: ['Month', 'New accounts', 'Total balance', 'Referrals', 'Referrals closed', 'Featured'],
          rows: s.points.map(p => [p.month, p.new_accounts, p.balance ? '$' + Math.round(p.balance).toLocaleString('en-US') : '–', p.referrals, p.referrals_closed, p.featured ? 'Yes' : '']) }
      ], { subtitle: by, sample: s.sample });
    } else {
      const b = await branchData(req);
      title = `Branch Performance – ${date}`;
      const fm = v => '$' + (v / 1e6).toFixed(1) + 'M';
      const rows = []; for (const mk of b.markets) { const t = [mk.market + ' (market total)', fm(mk.deposits), fm(mk.loans), pct(mk.deposits_change), mk.new_accounts, mk.employee_referrals]; t.bold = true; rows.push(t); for (const x of mk.branches) rows.push(['   ' + x.branch, fm(x.deposits), fm(x.loans), pct(x.deposits_change), x.new_accounts, x.employee_referrals]); }
      pdf = await PDF.tablePdf('Branch performance', [{ heading: `Month: ${b.month}`, note: `${b.source} | ${b.scopeLabel}`, cols: ['Branch', 'Deposits', 'Loans', 'Deposits vs last quarter', 'New accounts', 'Employee referrals'], rows }], { subtitle: by, sample: b.sample });
    }
  }
  const s = await one('INSERT INTO hub_snapshots (title, source, source_id, final, pdf, created_by) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id, title', [title, source, sourceId, final, pdf, req.hub.actor]);
  await hubAudit(req, 'export.pdf', `snapshot:${s.id}`, { source, final });
  res.json(s);
}));
const pct = v => (v == null ? '–' : (v >= 0 ? '+' : '') + (v * 100).toFixed(1) + '%');

// ---------- assets ----------
const today = () => new Date().toISOString().slice(0, 10);
const assetStatus = a => (a.expires_on && a.expires_on < today() ? 'expired' : a.review_status);
r.get('/assets', need('assets.view'), viewLog('assets'), wrap(async (req, res) => {
  const rows = await many(`SELECT a.*, p.name AS product_name, f.mime, f.name AS file_name, c.first_name || ' ' || c.last_name AS created_by_name
    FROM hub_assets a LEFT JOIN hub_products p ON p.slug=a.product LEFT JOIN hub_files f ON f.id=a.file_id LEFT JOIN employees c ON c.id=a.created_by ORDER BY a.updated_at DESC`);
  let out = rows.map(a => ({ ...a, status: assetStatus(a) }));
  if (req.query.product) out = out.filter(a => a.product === req.query.product);
  if (req.query.month) out = out.filter(a => a.month === req.query.month);
  if (req.query.status) out = out.filter(a => a.status === req.query.status);
  if (req.query.q) { const s = String(req.query.q).toLowerCase(); out = out.filter(a => [a.title, a.product_name, a.channel, a.kind].some(x => String(x || '').toLowerCase().includes(s))); }
  res.json(out);
}));
const ASSET_KINDS = ['Ad', 'Social graphic', 'Statement insert', 'Photo', 'Video', 'Banner', 'Other'];
r.post('/assets', need('assets.add'), wrap(async (req, res) => {
  const b = req.body;
  const a = await one(`INSERT INTO hub_assets (title, kind, file_id, product, month, channel, expires_on, created_by, updated_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$8) RETURNING id`,
    [str(b.title, 'Title', { max: 150 }), ASSET_KINDS.includes(b.kind) ? b.kind : 'Other', b.file_id ? int(b.file_id, 'File') : null, await productSlug(b.product), month(b.month),
      str(b.channel, 'Channel', { max: 60, required: false }), isoDate(b.expires_on, 'Expiration date', { required: false }), req.hub.actor]);
  await hubAudit(req, 'asset.add', `asset:${a.id}`);
  res.json(a);
}));
r.patch('/assets/:id', need('assets.edit'), wrap(async (req, res) => {
  const id = int(req.params.id, 'Asset'); const a = await one('SELECT * FROM hub_assets WHERE id=$1', [id]); if (!a) return res.status(404).json({ error: 'Not found.' });
  const b = req.body;
  await q(`UPDATE hub_assets SET title=$2, kind=$3, file_id=$4, product=$5, month=$6, channel=$7, expires_on=$8, updated_by=$9, updated_at=now() WHERE id=$1`,
    [id, b.title !== undefined ? str(b.title, 'Title', { max: 150 }) : a.title, b.kind !== undefined ? (ASSET_KINDS.includes(b.kind) ? b.kind : 'Other') : a.kind,
      b.file_id !== undefined ? (b.file_id ? int(b.file_id, 'File') : null) : a.file_id, b.product !== undefined ? await productSlug(b.product) : a.product,
      b.month !== undefined ? month(b.month) : a.month, b.channel !== undefined ? str(b.channel, 'Channel', { max: 60, required: false }) : a.channel,
      b.expires_on !== undefined ? isoDate(b.expires_on, 'Expiration date', { required: false }) : a.expires_on, req.hub.actor]);
  const reset = await R.markEdited('asset', id, req.hub.actor);
  await hubAudit(req, 'asset.edit', `asset:${id}`);
  res.json({ ok: true, reset });
}));
r.delete('/assets/:id', need('assets.delete'), wrap(async (req, res) => {
  const id = int(req.params.id, 'Asset'); await q('DELETE FROM hub_assets WHERE id=$1', [id]); await hubAudit(req, 'asset.delete', `asset:${id}`); res.json({ ok: true });
}));

// ---------- performance dashboards (totals only) ----------
function scopeWhere(req, col = 'branch') {
  const s = req.hub.scope; // null = all branches
  return s === null ? { sql: `${col} <> 'ALL'`, params: [] } : { sql: `${col} = ANY($SCOPE)`, params: [s] };
}
const bind = (sql, params, start) => ({ sql: sql.replace('$SCOPE', '$' + start), params });
async function sourceLabel(where, params) {
  const r2 = await one(`SELECT count(*) FILTER (WHERE source='sample')::int s, count(*) FILTER (WHERE source='import')::int i FROM hub_metrics WHERE ${where}`, params);
  const sample = r2.s > 0;
  return { sample, source: sample ? (r2.i > 0 ? 'Sample data (some imported)' : 'Sample data') : 'Imported data' };
}
async function productSeries(req, slug) {
  if (req.hub.scope !== null && !req.hub.scope.length) return { points: [], sample: true, source: 'Sample data', scopeLabel: P.scopeLabel(req.hub.who) };
  const sc = scopeWhere(req); const w = bind(sc.sql, sc.params, 2);
  const rows = await many(`SELECT month, metric, sum(value)::float8 v FROM hub_metrics WHERE product=$1 AND ${w.sql} GROUP BY month, metric ORDER BY month`, [slug, ...w.params]);
  const featured = new Set((await many('SELECT month FROM hub_months WHERE $1 = ANY(consumer) OR $1 = ANY(commercial)', [slug])).map(x => x.month));
  const by = {};
  for (const x of rows) (by[x.month] ||= { month: x.month, new_accounts: 0, balance: 0, referrals: 0, referrals_closed: 0, featured: featured.has(x.month) })[x.metric] = x.v;
  const src = await sourceLabel(`product=$1 AND ${w.sql}`, [slug, ...w.params]);
  return { points: Object.values(by), featuredMonths: [...featured].sort(), ...src, scopeLabel: P.scopeLabel(req.hub.who) };
}
async function branchData(req) {
  const scope = req.hub.scope === null ? P.BRANCHES.map(b => b.name) : req.hub.scope;
  const latest = (await one(`SELECT max(month) m FROM hub_metrics WHERE product='ALL' AND branch = ANY($1)`, [scope])).m;
  if (!latest) return { month: null, markets: [], sample: true, source: 'Sample data', scopeLabel: P.scopeLabel(req.hub.who) };
  const [y, mo] = latest.split('-').map(Number); const d = new Date(Date.UTC(y, mo - 4, 1)); const prevQ = d.toISOString().slice(0, 7);
  const rows = await many(`SELECT branch, month, metric, value::float8 v FROM hub_metrics WHERE product='ALL' AND branch = ANY($1) AND month = ANY($2)`, [scope, [latest, prevQ]]);
  const get = (b, m, k) => (rows.find(x => x.branch === b && x.month === m && x.metric === k) || {}).v || 0;
  const markets = Object.entries(P.MARKETS).map(([mk, list]) => {
    const branches = list.filter(b => scope.includes(b)).map(b => {
      const dep = get(b, latest, 'deposits'), depQ = get(b, prevQ, 'deposits'), loan = get(b, latest, 'loans'), loanQ = get(b, prevQ, 'loans');
      return { branch: b, market: mk, deposits: dep, loans: loan, deposits_change: depQ ? dep / depQ - 1 : null, loans_change: loanQ ? loan / loanQ - 1 : null,
        new_accounts: get(b, latest, 'new_accounts'), employee_referrals: get(b, latest, 'employee_referrals') };
    });
    if (!branches.length) return null;
    const sum = k => branches.reduce((a, x) => a + x[k], 0);
    const depQ = branches.reduce((a, x) => a + get(x.branch, prevQ, 'deposits'), 0), loanQ = branches.reduce((a, x) => a + get(x.branch, prevQ, 'loans'), 0);
    return { market: mk, branches, deposits: sum('deposits'), loans: sum('loans'), deposits_change: depQ ? sum('deposits') / depQ - 1 : null, loans_change: loanQ ? sum('loans') / loanQ - 1 : null,
      new_accounts: sum('new_accounts'), employee_referrals: sum('employee_referrals') };
  }).filter(Boolean);
  const src = await sourceLabel(`product='ALL' AND branch = ANY($1)`, [scope]);
  return { month: latest, prevQuarter: prevQ, markets, ...src, scopeLabel: P.scopeLabel(req.hub.who) };
}
r.get('/dash/meta', need('dashboards.view'), viewLog('dashboards'), wrap(async (req, res) => {
  const products = await many('SELECT slug, name, lanes, kind FROM hub_products ORDER BY sort, name');
  const imports = await many(`SELECT i.id, i.filename, i.rows, i.replaced_sample, i.created_at, e.first_name || ' ' || e.last_name AS by FROM hub_imports i LEFT JOIN employees e ON e.id=i.created_by ORDER BY i.id DESC LIMIT 5`);
  res.json({ products, branches: req.hub.scope === null ? P.BRANCHES : P.BRANCHES.filter(b => req.hub.scope.includes(b.name)), scopeLabel: P.scopeLabel(req.hub.who), imports });
}));
r.get('/dash/product/:slug', need('dashboards.view'), wrap(async (req, res) => {
  const slug = await productSlug(req.params.slug);
  res.json(await productSeries(req, slug));
}));
r.get('/dash/branches', need('dashboards.view'), wrap(async (req, res) => {
  if (req.query.branch && req.hub.scope !== null && !req.hub.scope.includes(req.query.branch)) return res.status(403).json({ error: "That branch is outside your dashboard access." });
  if (req.query.market && req.hub.scope !== null && !(P.MARKETS[req.query.market] || []).every(b => req.hub.scope.includes(b))) return res.status(403).json({ error: 'That market is outside your dashboard access.' });
  const d = await branchData(req);
  if (req.query.market) d.markets = d.markets.filter(m => m.market === req.query.market);
  if (req.query.branch) d.markets = d.markets.map(m => ({ ...m, branches: m.branches.filter(b => b.branch === req.query.branch) })).filter(m => m.branches.length);
  res.json(d);
}));
async function goalsData(req) {
  const latest = (await one(`SELECT max(month) m FROM hub_metrics`)).m;
  const goals = await many('SELECT * FROM hub_goals WHERE month=$1 ORDER BY kind, key', [latest]);
  const scope = req.hub.scope;
  const out = [];
  for (const g of goals) {
    if (g.kind === 'branch' && scope !== null && !scope.includes(g.key)) continue;
    if (g.kind === 'product' && scope !== null) continue; // product goals are bank-wide
    const actual = g.kind === 'branch'
      ? (await one(`SELECT coalesce(sum(value),0)::float8 v FROM hub_metrics WHERE month=$1 AND branch=$2 AND product='ALL' AND metric=$3`, [g.month, g.key, g.metric])).v
      : (await one(`SELECT coalesce(sum(value),0)::float8 v FROM hub_metrics WHERE month=$1 AND product=$2 AND branch<>'ALL' AND metric=$3`, [g.month, g.key, g.metric])).v;
    const name = g.kind === 'product' ? ((await one('SELECT name FROM hub_products WHERE slug=$1', [g.key])) || {}).name || g.key : g.key;
    out.push({ ...g, target: Number(g.target), name, actual, pct: actual / Number(g.target) });
  }
  return { month: latest, goals: out };
}
r.get('/dash/goals', need('dashboards.view'), wrap(async (req, res) => res.json(await goalsData(req))));
r.post('/dash/goals', need('dashboards.edit', 'dashboards.add'), wrap(async (req, res) => {
  const kind = req.body.kind === 'branch' ? 'branch' : 'product';
  const key = kind === 'branch' ? (P.MARKET_OF[req.body.key] ? req.body.key : (() => { throw new Bad('Pick a branch.'); })()) : await productSlug(req.body.key);
  if (!key) throw new Bad('Pick a product.');
  const m = month(req.body.month, 'Month', true); const target = Number(req.body.target);
  if (!(target > 0 && target < 1e12)) throw new Bad('Enter a goal greater than zero.');
  await q(`INSERT INTO hub_goals (kind, key, month, metric, target, created_by) VALUES ($1,$2,$3,'new_accounts',$4,$5)
           ON CONFLICT (kind, key, month, metric) DO UPDATE SET target=EXCLUDED.target, updated_at=now()`, [kind, key, m, target, req.hub.actor]);
  await hubAudit(req, 'goal.set', `${kind}:${key}`, { month: m, target });
  res.json({ ok: true });
}));
r.delete('/dash/goals/:id', need('dashboards.delete', 'dashboards.edit'), wrap(async (req, res) => {
  await q('DELETE FROM hub_goals WHERE id=$1', [int(req.params.id, 'Goal')]); await hubAudit(req, 'goal.delete', `goal:${req.params.id}`); res.json({ ok: true });
}));
r.get('/dash/sample.csv', need('dashboards.view'), (req, res) => {
  res.set({ 'Content-Type': 'text/csv', 'Content-Disposition': 'attachment; filename="team-hub-import-sample.csv"' });
  res.send(toCsv(['month', 'branch', 'product', 'metric', 'value'], [
    ['2026-11', 'Tremont', 'Personal Checking', 'new_accounts', 24], ['2026-11', 'Tremont', 'Personal Checking', 'balance', 8125000],
    ['2026-11', 'Tremont', 'Personal Checking', 'referrals', 9], ['2026-11', 'Tremont', 'Personal Checking', 'referrals_closed', 6],
    ['2026-11', 'Tremont', 'ALL', 'deposits', 61250000], ['2026-11', 'Tremont', 'ALL', 'loans', 48900000],
    ['2026-11', 'Tremont', 'ALL', 'new_accounts', 112], ['2026-11', 'Tremont', 'ALL', 'employee_referrals', 31]]));
});
r.post('/dash/import', need('dashboards.add', 'dashboards.edit'), wrap(async (req, res) => {
  const rows = parseCsv(String(req.body.csv || ''));
  if (rows.length < 2) throw new Bad('The file needs a header row and at least one data row.');
  const head = rows[0].map(h => h.trim().toLowerCase());
  const want = ['month', 'branch', 'product', 'metric', 'value'];
  if (head.length !== 5 || want.some((w, i) => head[i] !== w)) throw new Bad('Columns must be exactly: month, branch, product, metric, value. Extra columns are refused so no customer detail can slip in.');
  if (rows.length > 50001) throw new Bad('That file is too big. Split it into files of 50,000 rows or fewer.');
  const prods = await many('SELECT slug, lower(name) n FROM hub_products');
  const bySlug = Object.fromEntries(prods.map(p => [p.slug, p.slug])); const byName = Object.fromEntries(prods.map(p => [p.n, p.slug]));
  const branchByLower = Object.fromEntries(P.BRANCHES.map(b => [b.name.toLowerCase(), b.name]));
  const errors = []; const clean = [];
  rows.slice(1).forEach((r0, i) => {
    const line = i + 2; const [m, b, p, k, v] = r0.map(x => String(x || '').trim());
    if (!MONTH_RE.test(m)) return errors.push(`Row ${line}: month must look like 2026-11.`);
    const branch = !b || b.toUpperCase() === 'ALL' ? 'ALL' : branchByLower[b.toLowerCase()];
    if (!branch) return errors.push(`Row ${line}: unknown branch "${b.slice(0, 40)}".`);
    const product = !p || p.toUpperCase() === 'ALL' ? 'ALL' : (bySlug[p] || byName[p.toLowerCase()]);
    if (!product) return errors.push(`Row ${line}: unknown product "${p.slice(0, 40)}".`);
    if (!C.METRICS[k]) return errors.push(`Row ${line}: metric must be one of ${Object.keys(C.METRICS).join(', ')}.`);
    const num = Number(v.replace(/[$,]/g, ''));
    if (!Number.isFinite(num) || num < 0) return errors.push(`Row ${line}: value must be a number zero or higher.`);
    if (branch === 'ALL' && product === 'ALL') return errors.push(`Row ${line}: give a branch, a product, or both.`);
    clean.push([m, branch, product, k, num]);
  });
  if (errors.length) return res.status(400).json({ error: `${errors.length} row(s) need fixing. Nothing was imported.`, errors: errors.slice(0, 20) });
  const replace = bool(req.body.replace_sample);
  const imp = await tx(async c => {
    const i = (await c.query('INSERT INTO hub_imports (filename, rows, replaced_sample, created_by) VALUES ($1,$2,$3,$4) RETURNING id', [str(req.body.filename, 'File name', { max: 150, required: false }), clean.length, replace, req.hub.actor])).rows[0];
    if (replace) await c.query(`DELETE FROM hub_metrics WHERE source='sample' AND metric = ANY($1)`, [[...new Set(clean.map(x => x[3]))]]);
    for (let s = 0; s < clean.length; s += 5000) {
      const ch = clean.slice(s, s + 5000);
      await c.query(`INSERT INTO hub_metrics (month, branch, product, metric, value, source, import_id)
        SELECT m, b, p, k, v, 'import', $6 FROM unnest($1::text[], $2::text[], $3::text[], $4::text[], $5::numeric[]) AS t(m, b, p, k, v)
        ON CONFLICT (month, branch, product, metric) DO UPDATE SET value=EXCLUDED.value, source='import', import_id=EXCLUDED.import_id`,
      [ch.map(x => x[0]), ch.map(x => x[1]), ch.map(x => x[2]), ch.map(x => x[3]), ch.map(x => x[4]), i.id]);
    }
    return i;
  });
  await hubAudit(req, 'dash.import', `import:${imp.id}`, { rows: clean.length, replace });
  res.json({ ok: true, rows: clean.length, id: imp.id });
}));

// ---------- home ----------
r.get('/home', wrap(async (req, res) => {
  const out = { name: req.hub.who.first_name };
  if (has(req, 'calendar.view')) {
    const thisMonth = new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit' }).format(new Date()).slice(0, 7);
    const m = await one('SELECT * FROM hub_months WHERE NOT past AND month >= $1 ORDER BY month LIMIT 1', [thisMonth]);
    if (m && (canWorkCalendar(req) || m.review_status === 'approved')) {
      const names = Object.fromEntries((await many('SELECT slug, name FROM hub_products')).map(p => [p.slug, p.name]));
      out.featured = { month: m.month, label: monthLabel(m.month), current: m.month === thisMonth, hook: m.hook, consumer: m.consumer.map(s => names[s] || s), commercial: m.commercial.map(s => names[s] || s), status: m.review_status };
    }
  }
  if (has(req, 'brainstorm.view') || has(req, 'capture.add')) {
    out.ideas = await many(`SELECT i.id, i.body, i.col, p.name AS product_name, e.first_name || ' ' || e.last_name AS creator, i.created_at FROM hub_ideas i LEFT JOIN hub_products p ON p.slug=i.product LEFT JOIN employees e ON e.id=i.created_by
      WHERE i.created_at > now() - interval '7 days' ${has(req, 'brainstorm.view') ? '' : 'AND i.created_by=$1'} ORDER BY i.created_at DESC LIMIT 6`, has(req, 'brainstorm.view') ? [] : [req.hub.who.employee_id]);
  }
  if (has(req, 'assets.view')) out.waiting = await many(`SELECT id, title, kind FROM hub_assets WHERE review_status='sent' ORDER BY updated_at LIMIT 6`);
  if (Object.values(R.TYPES).some(t => has(req, `${t.area}.approve`))) {
    let n = 0; for (const [, t] of Object.entries(R.TYPES)) if (has(req, `${t.area}.approve`)) n += (await one(`SELECT count(*)::int n FROM ${t.table} WHERE review_status='sent'`)).n;
    out.queue = n;
  }
  if (has(req, 'dashboards.view')) {
    const scope = req.hub.scope === null ? P.BRANCHES.map(b => b.name) : req.hub.scope;
    const latest = (await one(`SELECT max(month) m FROM hub_metrics WHERE branch = ANY($1)`, [scope])).m;
    out.month = latest;
    out.topBranches = await many(`SELECT branch AS name, value::float8 v FROM hub_metrics WHERE month=$1 AND product='ALL' AND metric='new_accounts' AND branch = ANY($2) ORDER BY value DESC LIMIT 3`, [latest, scope]);
    out.topProducts = await many(`SELECT p.name, sum(m.value)::float8 v FROM hub_metrics m JOIN hub_products p ON p.slug=m.product WHERE m.month=$1 AND m.metric='new_accounts' AND m.branch = ANY($2) GROUP BY p.name ORDER BY v DESC LIMIT 3`, [latest, scope]);
    Object.assign(out, await sourceLabel(`month=$1 AND branch = ANY($2)`, [latest, scope]));
    out.scopeLabel = P.scopeLabel(req.hub.who);
  }
  res.json(out);
}));

// ---------- team settings: people, roles, access ----------
const adminView = need('settings.view', 'settings.manage');
const manage = need('settings.manage');
async function peopleRows() {
  const templates = Object.fromEntries((await many('SELECT key, name, grants FROM hub_templates')).map(t => [t.key, t]));
  const members = await many(`SELECT h.*, e.first_name, e.last_name, e.username, e.active AS emp_active FROM hub_members h JOIN employees e ON e.id=h.employee_id ORDER BY e.last_name, e.first_name`);
  const ov = await many('SELECT employee_id, perm, effect, expires_on FROM hub_overrides');
  return members.map(m => {
    const o = ov.filter(x => x.employee_id === m.employee_id);
    const fromRoles = P.effective({ ...m, active: true, expires_on: null }, templates, []);
    return { id: m.employee_id, name: `${m.first_name} ${m.last_name}`, username: m.username, roles: m.roles, scope: m.scope, scope_value: m.scope_value, scopeLabel: P.scopeLabel(m),
      expires_on: m.expires_on, active: m.active && m.emp_active && P.live(m.expires_on), invited_email: pii.maskEmail(pii.decrypt(m.invited_email)),
      overrides: o, fromRoles: [...fromRoles], perms: [...P.effective(m, templates, o)] };
  });
}
r.get('/admin/people', adminView, viewLog('settings'), wrap(async (req, res) => {
  res.json({ people: await peopleRows(), templates: await many('SELECT key, name, about, scope, grants, built_in FROM hub_templates ORDER BY built_in DESC, name') });
}));
r.get('/admin/employees', manage, wrap(async (req, res) => {
  const s = `%${String(req.query.q || '').trim().toLowerCase()}%`;
  res.json(await many(`SELECT e.id, e.first_name || ' ' || e.last_name AS name, e.username, m.name AS market, (h.employee_id IS NOT NULL) AS member
    FROM employees e JOIN markets m ON m.id=e.market_id LEFT JOIN hub_members h ON h.employee_id=e.id
    WHERE e.active AND (lower(e.first_name || ' ' || e.last_name) LIKE $1 OR lower(coalesce(e.username,'')) LIKE $1) ORDER BY e.last_name LIMIT 20`, [s]));
}));
async function validRoles(v) {
  const keys = new Set((await many('SELECT key FROM hub_templates')).map(t => t.key));
  const roles = [...new Set((Array.isArray(v) ? v : []).map(String))];
  if (!roles.length) throw new Bad('Pick at least one role.');
  for (const x of roles) if (!keys.has(x)) throw new Bad('Unknown role.');
  return roles;
}
function validScope(scope, value) {
  if (!['all', 'market', 'branch', 'none'].includes(scope)) throw new Bad('Pick a dashboard scope.');
  if (scope === 'market' && !P.MARKETS[value]) throw new Bad('Pick a market.');
  if (scope === 'branch' && !P.MARKET_OF[value]) throw new Bad('Pick a branch.');
  return [scope, ['market', 'branch'].includes(scope) ? value : null];
}
r.post('/admin/members', manage, wrap(async (req, res) => {
  const b = req.body; const roles = await validRoles(b.roles); const [scope, sv] = validScope(b.scope || 'none', b.scope_value);
  const expires = isoDate(b.expires_on, 'End date', { required: false });
  let empId = b.employee_id ? int(b.employee_id, 'Employee') : null; let temp = null; let username = null;
  const email = b.email ? str(b.email, 'Email', { max: 120 }).toLowerCase() : null;
  if (email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw new Bad('Enter a valid email address.');
  await tx(async c => {
    if (!empId) {
      if (!email) throw new Bad('Pick a person from the roster, or enter a name and email to invite someone new.');
      const first = str(b.first_name, 'First name', { max: 60 }); const last = str(b.last_name, 'Last name', { max: 60 });
      const mk = (await c.query('SELECT id FROM markets WHERE name=$1', [b.market === 'DFW' ? 'Dallas' : (b.market || 'Permian Basin')])).rows[0];
      if (!mk) throw new Bad('Pick a market.');
      username = email.split('@')[0].replace(/[^a-z0-9._-]/g, '').slice(0, 40) || 'hub.user';
      if ((await c.query('SELECT 1 FROM employees WHERE lower(username)=$1', [username])).rowCount) username = `${username}.${Date.now() % 10000}`;
      temp = tempPassword();
      empId = (await c.query(`INSERT INTO employees (emp_no, first_name, last_name, market_id, username, pass_hash, must_change) VALUES ($1,$2,$3,$4,$5,$6,true) RETURNING id`,
        [`HUB-${Date.now()}`, first, last, mk.id, username, hashPassword(temp)])).rows[0].id;
    } else {
      const e = (await c.query('SELECT id, username FROM employees WHERE id=$1 AND active', [empId])).rows[0];
      if (!e) throw new Bad('That person is not on the roster.');
      if (!e.username) {
        username = (b.username ? String(b.username) : `hub.${empId}`).toLowerCase().replace(/[^a-z0-9._-]/g, '').slice(0, 40);
        temp = tempPassword();
        await c.query('UPDATE employees SET username=$2, pass_hash=$3, must_change=true WHERE id=$1', [empId, username, hashPassword(temp)]);
      } else username = e.username;
    }
    const ex = (await c.query('SELECT 1 FROM hub_members WHERE employee_id=$1', [empId])).rowCount;
    if (ex) throw new Bad('That person already has Team Hub access. Edit them in the grid.');
    await c.query('INSERT INTO hub_members (employee_id, roles, scope, scope_value, expires_on, invited_email, added_by) VALUES ($1,$2,$3,$4,$5,$6,$7)', [empId, roles, scope, sv, expires, pii.encrypt(email), req.hub.actor]);
  });
  await hubAudit(req, 'access.add', `employee:${empId}`, { roles, scope, scope_value: sv, expires_on: expires, invited: !!email });
  res.json({ ok: true, id: empId, username, tempPassword: temp });
}));
r.patch('/admin/members/:id', manage, wrap(async (req, res) => {
  const id = int(req.params.id, 'Person'); const m = await one('SELECT * FROM hub_members WHERE employee_id=$1', [id]); if (!m) return res.status(404).json({ error: 'Not found.' });
  const b = req.body;
  const roles = b.roles !== undefined ? await validRoles(b.roles) : m.roles;
  const [scope, sv] = b.scope !== undefined ? validScope(b.scope, b.scope_value) : [m.scope, m.scope_value];
  const expires = b.expires_on !== undefined ? isoDate(b.expires_on, 'End date', { required: false }) : m.expires_on;
  if (id === req.hub.actor && !roles.includes('admin') && m.roles.includes('admin')) throw new Bad("You can't remove your own Admin role. Ask another admin.");
  await q('UPDATE hub_members SET roles=$2, scope=$3, scope_value=$4, expires_on=$5, updated_at=now() WHERE employee_id=$1', [id, roles, scope, sv, expires]);
  await hubAudit(req, 'access.change', `employee:${id}`, { before: { roles: m.roles, scope: m.scope, scope_value: m.scope_value, expires_on: m.expires_on }, after: { roles, scope, scope_value: sv, expires_on: expires } });
  res.json({ ok: true });
}));
r.delete('/admin/members/:id', manage, wrap(async (req, res) => {
  const id = int(req.params.id, 'Person');
  if (id === req.hub.actor) throw new Bad("You can't remove your own access.");
  await q('DELETE FROM hub_members WHERE employee_id=$1', [id]);
  await hubAudit(req, 'access.remove', `employee:${id}`);
  res.json({ ok: true });
}));
r.put('/admin/members/:id/perm', manage, wrap(async (req, res) => {
  const id = int(req.params.id, 'Person'); const perm = String(req.body.perm || '');
  if (!P.valid(perm)) throw new Bad('Unknown permission.');
  if (!(await one('SELECT 1 FROM hub_members WHERE employee_id=$1', [id]))) return res.status(404).json({ error: 'Not found.' });
  const state = req.body.state; const expires = isoDate(req.body.expires_on, 'End date', { required: false });
  if (id === req.hub.actor && perm === 'settings.manage' && state === 'deny') throw new Bad("You can't remove your own Manage access permission.");
  if (state === 'role') await q('DELETE FROM hub_overrides WHERE employee_id=$1 AND perm=$2', [id, perm]);
  else if (['grant', 'deny'].includes(state)) await q(`INSERT INTO hub_overrides (employee_id, perm, effect, expires_on, created_by) VALUES ($1,$2,$3,$4,$5)
      ON CONFLICT (employee_id, perm) DO UPDATE SET effect=EXCLUDED.effect, expires_on=EXCLUDED.expires_on, created_by=EXCLUDED.created_by, created_at=now()`, [id, perm, state, expires, req.hub.actor]);
  else throw new Bad('Choose add, remove, or follow role.');
  await hubAudit(req, 'access.perm', `employee:${id}`, { perm, state, expires_on: expires });
  res.json({ ok: true });
}));
r.post('/admin/templates', manage, wrap(async (req, res) => {
  const from = await one('SELECT * FROM hub_templates WHERE key=$1', [String(req.body.from || '')]); if (!from) throw new Bad('Pick a template to copy.');
  const name = str(req.body.name, 'Name', { max: 60 });
  const key = 'custom-' + name.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 30) + '-' + (Date.now() % 100000);
  await q('INSERT INTO hub_templates (key, name, about, scope, grants, built_in, updated_by) VALUES ($1,$2,$3,$4,$5,false,$6)', [key, name, `Copy of ${from.name}. ${from.about}`, from.scope, from.grants, req.hub.actor]);
  await hubAudit(req, 'template.copy', `template:${key}`, { from: from.key });
  res.json({ key });
}));
r.patch('/admin/templates/:key', manage, wrap(async (req, res) => {
  const t = await one('SELECT * FROM hub_templates WHERE key=$1', [req.params.key]); if (!t) return res.status(404).json({ error: 'Not found.' });
  if (t.built_in) throw new Bad('Built-in templates are starting points. Copy one to adjust it.');
  const grants = req.body.grants !== undefined ? [...new Set((Array.isArray(req.body.grants) ? req.body.grants : []).filter(p => P.valid(p) && !P.OPT_IN_AREAS.includes(p.split('.')[0])))] : t.grants;
  const name = req.body.name !== undefined ? str(req.body.name, 'Name', { max: 60 }) : t.name;
  await q('UPDATE hub_templates SET name=$2, grants=$3, updated_by=$4, updated_at=now() WHERE key=$1', [t.key, name, grants, req.hub.actor]);
  await hubAudit(req, 'template.edit', `template:${t.key}`, { before: t.grants, after: grants });
  res.json({ ok: true });
}));
r.delete('/admin/templates/:key', manage, wrap(async (req, res) => {
  const t = await one('SELECT * FROM hub_templates WHERE key=$1', [req.params.key]); if (!t) return res.status(404).json({ error: 'Not found.' });
  if (t.built_in) throw new Bad('Built-in templates cannot be deleted.');
  if (await one('SELECT 1 FROM hub_members WHERE $1 = ANY(roles)', [t.key])) throw new Bad('Someone still holds this role. Change their roles first.');
  await q('DELETE FROM hub_templates WHERE key=$1', [t.key]); await hubAudit(req, 'template.delete', `template:${t.key}`);
  res.json({ ok: true });
}));
r.get('/admin/audit', adminView, wrap(async (req, res) => {
  const kind = String(req.query.kind || '');
  const filter = { view: "a.action IN ('hub.view','hub.view_as','hub.export.open')", change: "a.action NOT LIKE 'hub.view%' AND a.action NOT LIKE 'hub.review.%' AND a.action NOT LIKE 'hub.export%' AND a.action NOT LIKE 'hub.access%' AND a.action NOT LIKE 'hub.template%'",
    approve: "a.action LIKE 'hub.review.%'", export: "a.action LIKE 'hub.export%'", access: "(a.action LIKE 'hub.access%' OR a.action LIKE 'hub.template%')" }[kind] || 'true';
  res.json(await many(`SELECT a.at, a.action, a.target, a.detail, e.first_name || ' ' || e.last_name AS actor FROM audit_log a LEFT JOIN employees e ON e.id=a.actor_id
    WHERE a.action LIKE 'hub.%' AND ${filter} ORDER BY a.at DESC, a.id DESC LIMIT 300`));
}));

r.use((req, res) => res.status(404).json({ error: 'Not found.' }));
module.exports = r;
