'use strict';
// Content library admin API. Mounted at /api/admin/content.
// Marketing, the Culture Committee and Administrators add and edit; Compliance reviews.
const express = require('express');
const { q, one, many, tx, audit } = require('../db');
const A = require('../auth');
const { Bad, int, bool, toCsv } = require('../util');
const I = require('../imports');
const C = require('../content');
const T = require('../the601');

const r = express.Router();
const view = A.requirePerm('content.manage', 'content.review');
const manage = A.requirePerm('content.manage');
const review = A.requirePerm('content.review');

const shape = c => ({ ...c, attention: C.attention(c) });
// jsonb reorders keys, so compare with keys sorted.
const canon = v => JSON.stringify(v, (k, x) => (x && typeof x === 'object' && !Array.isArray(x) ? Object.fromEntries(Object.keys(x).sort().map(key => [key, x[key]])) : x));

r.get('/meta', view, async (req, res) => {
  res.json({ kinds: C.KINDS, topics: C.TOPICS, statuses: C.STATUSES, markets: await many('SELECT id, name FROM markets ORDER BY name'),
    canManage: A.can(req.user, 'content.manage'), canReview: A.can(req.user, 'content.review') });
});

r.get('/', view, async (req, res) => {
  const kind = C.KINDS[req.query.kind] ? req.query.kind : null;
  const status = C.STATUSES.includes(req.query.status) ? req.query.status : null;
  const topic = C.TOPICS[req.query.topic] ? req.query.topic : null;
  const att = req.query.attention === '1';
  const feat = req.query.featured === '1';
  const from601 = req.query.from601 === '1';
  const s = String(req.query.q || '').trim().slice(0, 80);
  const rows = await many(`SELECT c.*, m.name AS market, rv.first_name || ' ' || rv.last_name AS reviewed_by_name, (${C.USABLE}) AS live,
      CASE WHEN c.the601_id IS NULL THEN NULL ELSE EXISTS (SELECT 1 FROM the601_items t WHERE t.id=c.the601_id AND ${T.ITEM_OK('t')}) END AS the601_ok
      FROM content_items c LEFT JOIN markets m ON m.id=c.market_id LEFT JOIN employees rv ON rv.id=c.reviewed_by
     WHERE ($1::text IS NULL OR c.kind=$1) AND ($2::text IS NULL OR c.status=$2) AND ($3::text IS NULL OR c.topic=$3)
       AND (NOT $4 OR ${C.ATTENTION_SQL}) AND (NOT $6 OR c.featured) AND (NOT $7 OR c.the601_id IS NOT NULL) AND ($5 = '' OR c.title ILIKE '%' || $5 || '%' OR c.source ILIKE '%' || $5 || '%' OR c.owner ILIKE '%' || $5 || '%')
     ORDER BY c.featured DESC, c.updated_at DESC LIMIT 1000`, [kind, status, topic, att, s, feat, from601]);
  const counts = await one(`SELECT count(*)::int AS all,
      count(*) FILTER (WHERE kind='question')::int AS question, count(*) FILTER (WHERE kind='word')::int AS word,
      count(*) FILTER (WHERE kind='category_set')::int AS category_set, count(*) FILTER (WHERE kind='fact')::int AS fact,
      count(*) FILTER (WHERE kind='photo_set')::int AS photo_set,
      count(*) FILTER (WHERE kind='scenario')::int AS scenario, count(*) FILTER (WHERE kind='match_set')::int AS match_set,
      count(*) FILTER (WHERE kind='timeline')::int AS timeline,
      count(*) FILTER (WHERE ${C.ATTENTION_SQL})::int AS attention,
      count(*) FILTER (WHERE c.needs_compliance AND c.reviewed_at IS NULL AND c.status <> 'retired')::int AS compliance,
      count(*) FILTER (WHERE ${C.USABLE})::int AS live,
      count(*) FILTER (WHERE ${C.USABLE} AND c.featured)::int AS featured,
      count(*) FILTER (WHERE c.the601_id IS NOT NULL)::int AS from601,
      count(*) FILTER (WHERE c.the601_id IS NOT NULL AND c.status='draft')::int AS from601_drafts
    FROM content_items c`);
  res.json({ rows: rows.map(shape), counts });
});

// Answer book: every library item that isn't retired, plus the games' built-in content, as a PDF.
r.get('/answer-book.pdf', view, async (req, res) => {
  const rows = await many(`SELECT c.*, t.section AS t_section, t.title AS t_title, t.changes_often AS t_often, ${T.RECHECK_SQL('t')} AS t_recheck
    FROM content_items c LEFT JOIN the601_items t ON t.id=c.the601_id
    WHERE c.status <> 'retired' AND c.kind <> 'photo_set' ORDER BY c.kind, c.id`);
  const count = {};
  const items = rows.map(c => ({ n: (count[c.kind] = (count[c.kind] || 0) + 1), kind: c.kind, topic: c.topic, title: c.title, data: c.data, source: c.source,
    needs_compliance: c.needs_compliance && !c.reviewed_at, status: c.status, featured: c.featured,
    the601: c.the601_id ? { section: c.t_section, title: c.t_title, changes_often: c.t_often, recheck: c.t_recheck } : null }));
  const buf = await require('../answer-book').render({ items, title: 'CNB Game Answer Book',
    subtitle: `Every game and every answer in the Content library today (drafts and active items), plus built-in content. Downloaded ${new Date().toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric', timeZone: 'America/Chicago' })}.` });
  res.type('application/pdf').attachment('CNB Game Answer Book.pdf').send(buf);
});

r.get('/templates/:kind', view, (req, res) => {
  const t = C.templateFor(String(req.params.kind).replace(/\.csv$/, '').replace('-', '_'));
  if (!t) throw new Bad('Not found.', 404);
  res.type('text/csv').attachment(t.file).send(toCsv(t.head, t.rows));
});

// Published albums only: a photo set can't use photos nobody is allowed to see yet.
r.get('/albums', manage, async (req, res) => {
  res.json({ rows: await many(`SELECT a.id, a.title, a.event_date, a.releases_confirmed_at IS NOT NULL AS releases,
      (SELECT count(*)::int FROM photos p WHERE p.album_id=a.id) AS photos
    FROM photo_albums a WHERE a.status='published' ORDER BY a.event_date DESC NULLS LAST, a.id DESC`) });
});
r.get('/albums/:id/photos', manage, async (req, res) => {
  const id = int(req.params.id, 'id', { min: 1 });
  res.json({ rows: await many(`SELECT p.id FROM photos p JOIN photo_albums a ON a.id=p.album_id WHERE a.id=$1 AND a.status='published' ORDER BY p.sort, p.id`, [id]) });
});

r.get('/:id', view, async (req, res) => {
  const id = int(req.params.id, 'id', { min: 1 });
  const c = await one(`SELECT c.*, m.name AS market, rv.first_name || ' ' || rv.last_name AS reviewed_by_name,
      cb.first_name || ' ' || cb.last_name AS created_by_name, cs.first_name || ' ' || cs.last_name AS consent_by_name, (${C.USABLE}) AS live,
      t.section AS the601_section, t.title AS the601_title, t.body AS the601_body, t.last_checked AS the601_checked, t.status AS the601_status,
      ${T.ITEM_OK('t')} AS the601_ok
    FROM content_items c LEFT JOIN markets m ON m.id=c.market_id LEFT JOIN employees rv ON rv.id=c.reviewed_by
    LEFT JOIN employees cb ON cb.id=c.created_by LEFT JOIN employees cs ON cs.id=c.consent_by
    LEFT JOIN the601_items t ON t.id=c.the601_id WHERE c.id=$1`, [id]);
  if (!c) throw new Bad('Not found.', 404);
  res.json({ item: shape(c) });
});

async function checkPhotos(d) {
  const ok = await one(`SELECT count(*)::int AS n FROM photos p JOIN photo_albums a ON a.id=p.album_id WHERE a.id=$1 AND a.status='published' AND p.id = ANY($2::int[])`, [d.album_id, d.photo_ids]);
  if (ok.n !== d.photo_ids.length) throw new Bad('Some photos are not in that published album.');
}
const dupMsg = e => { if (e.code === '23505') throw new Bad('That item is already in the library.'); throw e; };

r.post('/', manage, async (req, res) => {
  const b = req.body || {};
  const kind = String(b.kind || '');
  if (!C.KINDS[kind]) throw new Bad('Choose a content type.');
  const d = C.readData(kind, b);
  const c = C.readCommon(b);
  if (kind === 'photo_set') await checkPhotos(d.data);
  const consent = kind === 'photo_set' && bool(b.consent);
  const row = await one(`INSERT INTO content_items (kind, key, title, data, topic, market_id, source, owner, needs_compliance, review_date, expires_on, status, consent_by, consent_at, created_by, updated_by, featured)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$15,$16) RETURNING id`,
  [kind, d.key, d.title, JSON.stringify(d.data), c.topic, c.market_id, c.source, c.owner, C.needsCompliance(c.topic, d.text) || bool(b.send_to_compliance),
    c.review_date, c.expires_on, c.status, consent ? req.user.id : null, consent ? new Date() : null, req.user.id, c.featured]).catch(dupMsg);
  await audit(req.user.id, 'content.created', `content:${row.id}`, { kind, topic: c.topic });
  res.json({ ok: true, id: row.id });
});

r.put('/:id', manage, async (req, res) => {
  const id = int(req.params.id, 'id', { min: 1 });
  const old = await one('SELECT * FROM content_items WHERE id=$1', [id]);
  if (!old) throw new Bad('Not found.', 404);
  const b = req.body || {};
  const d = C.readData(old.kind, b);
  const c = C.readCommon(b);
  if (old.kind === 'photo_set') await checkPhotos(d.data);
  // Changing the words or the topic of a reviewed item sends it back to Compliance.
  const changed = canon(d.data) !== canon(old.data) || c.topic !== old.topic;
  const needs = C.needsCompliance(c.topic, d.text) || bool(b.send_to_compliance) || (old.needs_compliance && !changed);
  const keepReview = needs && !changed && old.reviewed_at;
  // A changed photo set needs its release confirmed again.
  const consent = old.kind === 'photo_set' && bool(b.consent);
  const keepConsent = old.consent_at && !changed && consent;
  await q(`UPDATE content_items SET key=$2, title=$3, data=$4, topic=$5, market_id=$6, source=$7, owner=$8, needs_compliance=$9, review_date=$10, expires_on=$11, status=$12,
      reviewed_by=$13, reviewed_at=$14, review_note=$15, consent_by=$16, consent_at=$17, updated_by=$18, featured=$19, updated_at=now() WHERE id=$1`,
  [id, d.key, d.title, JSON.stringify(d.data), c.topic, c.market_id, c.source, c.owner, needs, c.review_date, c.expires_on, c.status,
    keepReview ? old.reviewed_by : null, keepReview ? old.reviewed_at : null, keepReview ? old.review_note : null,
    keepConsent ? old.consent_by : (consent ? req.user.id : null), keepConsent ? old.consent_at : (consent ? new Date() : null), req.user.id, c.featured]).catch(dupMsg);
  await audit(req.user.id, 'content.updated', `content:${id}`, { changed, review_cleared: !!old.reviewed_at && !keepReview });
  res.json({ ok: true, reviewCleared: !!old.reviewed_at && !keepReview });
});

r.post('/:id/status', manage, async (req, res) => {
  const id = int(req.params.id, 'id', { min: 1 });
  const status = String(req.body?.status || '');
  if (!C.STATUSES.includes(status)) throw new Bad('Status is not valid.');
  const x = await q('UPDATE content_items SET status=$2, updated_by=$3, updated_at=now() WHERE id=$1', [id, status, req.user.id]);
  if (!x.rowCount) throw new Bad('Not found.', 404);
  await audit(req.user.id, 'content.' + status, `content:${id}`);
  res.json({ ok: true });
});

// Compliance: approve as written, or send back with a note (the item stays out of games).
// Bulk actions on a list the admin is looking at (e.g. every draft written from The 601, once approved).
r.post('/bulk', view, async (req, res) => {
  const ids = [...new Set((Array.isArray(req.body?.ids) ? req.body.ids : []).map(Number).filter(n => Number.isInteger(n) && n > 0))].slice(0, 1000);
  if (!ids.length) throw new Bad('Nothing selected.');
  const action = req.body?.action;
  let x;
  if (action === 'activate') {
    if (!A.can(req.user, 'content.manage')) throw new Bad('You do not have access to that.', 403);
    x = await q(`UPDATE content_items SET status='active', updated_by=$2, updated_at=now() WHERE id = ANY($1::int[]) AND status='draft'`, [ids, req.user.id]);
  } else if (action === 'approve') {
    if (!A.can(req.user, 'content.review')) throw new Bad('You do not have access to that.', 403);
    x = await q(`UPDATE content_items SET reviewed_by=$2, reviewed_at=now(), review_note=NULL, updated_at=now()
      WHERE id = ANY($1::int[]) AND needs_compliance AND reviewed_at IS NULL AND status <> 'retired'`, [ids, req.user.id]);
  } else throw new Bad('Unknown action.');
  await audit(req.user.id, 'content.bulk_' + action, 'content', { count: x.rowCount });
  res.json({ ok: true, changed: x.rowCount });
});

r.post('/:id/review', review, async (req, res) => {
  const id = int(req.params.id, 'id', { min: 1 });
  const approve = req.body?.decision !== 'changes';
  const note = String(req.body?.note || '').trim().slice(0, 500) || null;
  if (!approve && !note) throw new Bad('Add a note so the owner knows what to change.');
  const x = await q(`UPDATE content_items SET needs_compliance=true, reviewed_by=$2, reviewed_at=$3, review_note=$4, updated_at=now() WHERE id=$1`,
    [id, approve ? req.user.id : null, approve ? new Date() : null, note]);
  if (!x.rowCount) throw new Bad('Not found.', 404);
  await audit(req.user.id, approve ? 'content.reviewed' : 'content.changes_requested', `content:${id}`, { note });
  res.json({ ok: true });
});

r.delete('/:id', manage, async (req, res) => {
  const id = int(req.params.id, 'id', { min: 1 });
  const x = await q('DELETE FROM content_items WHERE id=$1', [id]);
  if (!x.rowCount) throw new Bad('Not found.', 404);
  await audit(req.user.id, 'content.deleted', `content:${id}`);
  res.json({ ok: true });
});

// CSV or Excel import, one content type per file. Check first, then import.
r.post('/import', manage, async (req, res) => {
  const b = req.body || {};
  const kind = String(b.kind || '');
  const spec = C.CSV[kind];
  if (!spec) throw new Bad('Choose what kind of content this file has.');
  const rows = I.readTable(b);
  const norm = h => String(h || '').trim().toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '');
  const head = rows[0].map(norm);
  const missing = spec.cols.slice(0, 2).filter(c => !head.includes(c)).concat(head.includes('topic') ? [] : ['topic']);
  if (missing.length) throw new Bad(`The file is missing these columns: ${missing.join(', ')}. Download the template to see the layout.`);
  const markets = await many('SELECT id, name FROM markets');
  const existing = new Set((await many('SELECT key FROM content_items WHERE kind=$1', [kind])).map(x => x.key));
  const good = [], errors = [], seen = new Set(); let dupes = 0;
  rows.slice(1).forEach((cells, i) => {
    const rec = Object.fromEntries(head.map((h, k) => [h, cells[k] == null ? '' : String(cells[k])]));
    try {
      const d = C.readData(kind, spec.map(rec));
      const c = C.readCommon({ ...rec, featured: rec.this_month_priority, status: b.drafts ? 'draft' : (rec.status || 'active') }, markets);
      if (existing.has(d.key) || seen.has(d.key)) { dupes++; return; }
      seen.add(d.key); good.push({ d, c });
    } catch (e) {
      if (!(e instanceof Bad)) throw e;
      errors.push({ row: i + 2, problem: e.message });
    }
  });
  const compliance = good.filter(g => C.needsCompliance(g.c.topic, g.d.text)).length;
  const summary = { rows: rows.length - 1, valid: good.length, duplicates: dupes, compliance, errors: errors.slice(0, 200), errorCount: errors.length };
  if (!b.commit) return res.json({ ok: !errors.length || good.length > 0, committed: false, summary });
  if (!good.length) throw new Bad('Nothing to import.');
  await tx(async cl => {
    for (const { d, c } of good) {
      await cl.query(`INSERT INTO content_items (kind, key, title, data, topic, market_id, source, owner, needs_compliance, review_date, expires_on, status, created_by, updated_by, featured)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$13,$14) ON CONFLICT (kind, key) DO NOTHING`,
      [kind, d.key, d.title, JSON.stringify(d.data), c.topic, c.market_id, c.source, c.owner, C.needsCompliance(c.topic, d.text), c.review_date, c.expires_on, c.status, req.user.id, c.featured]);
    }
  });
  await audit(req.user.id, 'content.imported', 'content', { kind, added: good.length, file: b.file && b.file.name });
  res.json({ ok: true, committed: true, summary });
});

module.exports = r;
