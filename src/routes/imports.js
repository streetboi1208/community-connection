'use strict';
// Admin data tools: import the real roster, past events and hours, event photos and profile photos,
// and clear the pilot's sample data. Mounted at /api/admin/import (admin permission checks below).
const express = require('express');
const crypto = require('crypto');
const { q, one, many, tx, audit } = require('../db');
const A = require('../auth');
const { Bad, str, int, bool, isoDate, toCsv } = require('../util');
const I = require('../imports');
const Org = require('../org-import');
const pii = require('../pii');
const Pts = require('../points');
const Est = require('../estimates');

const r = express.Router();
const admin = A.requirePerm('data.import');
const photosPerm = A.requirePerm('photos.manage');

// ---------- templates ----------
r.get('/templates/:kind', admin, (req, res) => {
  const t = I.TEMPLATES[String(req.params.kind).replace(/\.csv$/, '')];
  if (!t) throw new Bad('Not found.', 404);
  res.type('text/csv').attachment(t.file).send(toCsv(t.head, t.rows));
});

// ---------- roster ----------
r.post('/roster', admin, async (req, res) => {
  const b = req.body || {};
  const commit = b.commit === true; const deactivateMissing = b.deactivateMissing === true;
  const out = await tx(async c => {
    const p = await I.previewRoster(c, b);
    let deact = 0;
    if (deactivateMissing) {
      const keepNos = p.recs.map(x => x.emp_no).concat(p.recs.filter(x => x.link_from).map(x => x.link_from), p.recs.flatMap(x => (x.merge || []).map(d => d.emp_no)));
      const keepIds = p.recs.filter(x => x.alias_of).map(x => x.alias_of);
      deact = (await c.query(`SELECT count(*)::int n FROM employees WHERE active AND emp_no NOT LIKE 'D-%' AND NOT (emp_no = ANY($1::text[])) AND NOT (id = ANY($2::int[]))`,
        [keepNos, keepIds])).rows[0].n;
    }
    const summary = I.rosterSummary(p, deact);
    if (!commit || p.errors.length) return { ok: !p.errors.length, committed: false, summary };
    if (deactivateMissing && deact > Math.max(25, p.recs.length * 0.5)) {
      throw new Bad(`This would mark ${deact} people inactive, more than half the file. Check that this is the full roster, or turn off "Mark people not in this file as inactive".`);
    }
    const done = await I.commitRoster(c, p, { deactivateMissing, actorId: req.user.id, fileName: b.file && b.file.name });
    await audit(req.user.id, 'import.roster', `batch:${done.batch}`, { ...done, file: b.file && b.file.name }, c);
    return { ok: true, committed: true, summary, result: done };
  });
  res.json(out);
});

// ---------- supervisors and floors (HR's "Active Employees and Supervisors" file) ----------
r.post('/org', admin, async (req, res) => {
  const b = req.body || {};
  const commit = b.commit === true;
  const out = await tx(async c => {
    const pv = await Org.previewOrg(c, b);
    const s = pv.summary;
    if (!commit) return { ok: !s.loopsOpen, committed: false, summary: s };
    if (s.loopsOpen) throw new Bad('Pick who is at the top of each reporting loop first.');
    const done = await Org.commitOrg(c, pv, { actorId: req.user.id, fileName: b.file && b.file.name });
    await audit(req.user.id, 'import.org', `batch:${done.batch}`, { file: b.file && b.file.name, ...done, floorScope: s.hqOnly ? 'hq' : 'all' }, c);
    return { ok: true, committed: true, summary: s, result: done };
  });
  res.json(out);
});

// ---------- past events and hours ----------
r.post('/history', admin, async (req, res) => {
  const b = req.body || {};
  const commit = b.commit === true;
  const out = await tx(async c => {
    const p = await I.previewHistory(c, b, { addFormer: b.addFormer === true });
    const summary = I.historySummary(p, await Pts.socialRate(), await Pts.boardEarns(), await Pts.eventMinutes());
    // Approved employee hours already in the app, by year, so the totals can be tied out before importing.
    summary.inApp = Object.fromEntries((await c.query(`SELECT to_char(date,'YYYY') y, round(sum(minutes)/60.0, 2)::float h FROM hours h JOIN employees e ON e.id=h.employee_id
      WHERE h.status='approved' AND e.emp_no NOT LIKE 'D-%' GROUP BY 1 ORDER BY 1`)).rows.map(x => [x.y, x.h]));
    summary.estimates = await Est.byYear(c);
    if (!commit) return { ok: !p.errors.length, committed: false, summary };
    if (p.errors.length && b.skipErrors !== true) return { ok: false, committed: false, summary };
    const done = await I.commitHistory(c, p, { actorId: req.user.id, fileName: b.file && b.file.name, createEvents: b.createEvents !== false });
    await audit(req.user.id, 'import.history', `batch:${done.batch}`, { file: b.file && b.file.name, hoursAdded: done.hoursAdded, guestsAdded: done.guestsAdded, eventHoursAdded: done.eventHoursAdded, boardHoursAdded: done.boardHoursAdded, eventsCreated: done.eventsCreated }, c);
    return { ok: true, committed: true, summary, result: done };
  });
  res.json(out);
});

// ---------- remove a year's hours (to replace it with a corrected upload) ----------
// What would go: hours, friends-and-family hours and event attendance dated in the year, plus past events
// that came in with an upload and have nothing left on them. "imported" keeps hours logged in the app
// (kiosk, self-reported, added by hand); "all" removes those too.
async function yearScope(c, year, scope) {
  const from = `${year}-01-01`, to = `${year}-12-31`;
  const mine = scope === 'all' ? '' : `AND (h.import_key IS NOT NULL OR h.import_batch IS NOT NULL)`;
  const n = {};
  n.hours = (await c.query(`SELECT count(*)::int n, COALESCE(round(sum(minutes)/60.0,2),0)::float h FROM hours h WHERE date BETWEEN $1 AND $2 ${mine}`, [from, to])).rows[0];
  n.kept = scope === 'all' ? { n: 0, h: 0 } : (await c.query(`SELECT count(*)::int n, COALESCE(round(sum(minutes)/60.0,2),0)::float h FROM hours h WHERE date BETWEEN $1 AND $2 AND h.import_key IS NULL AND h.import_batch IS NULL`, [from, to])).rows[0];
  n.guests = (await c.query(`SELECT count(*)::int n FROM guest_hours h WHERE date BETWEEN $1 AND $2 ${scope === 'all' ? '' : 'AND (h.import_key IS NOT NULL OR h.import_batch IS NOT NULL)'}`, [from, to])).rows[0].n;
  n.eventHours = (await c.query(`SELECT count(*)::int n FROM event_hours h WHERE date BETWEEN $1 AND $2 ${scope === 'all' ? '' : 'AND (h.import_key IS NOT NULL OR h.import_batch IS NOT NULL)'}`, [from, to])).rows[0].n;
  n.boardHours = (await c.query(`SELECT count(*)::int n FROM board_hours h WHERE date BETWEEN $1 AND $2 ${scope === 'all' ? '' : 'AND (h.import_key IS NOT NULL OR h.import_batch IS NOT NULL)'}`, [from, to])).rows[0].n;
  return n;
}
r.get('/year/:year', admin, async (req, res) => {
  const year = int(req.params.year, 'Year', { min: 2000, max: 2100 });
  const scope = req.query.scope === 'all' ? 'all' : 'imported';
  res.json({ year, scope, counts: await tx(c => yearScope(c, year, scope)) });
});
r.post('/year/:year/remove', admin, async (req, res) => {
  const year = int(req.params.year, 'Year', { min: 2000, max: 2100 });
  const b = req.body || {};
  const scope = b.scope === 'all' ? 'all' : 'imported';
  if (String(b.confirm || '').trim().toUpperCase() !== `DELETE ${year}`) throw new Bad(`Type DELETE ${year} to confirm.`);
  const out = await tx(async c => {
    const before = await yearScope(c, year, scope);
    const from = `${year}-01-01`, to = `${year}-12-31`;
    const imp = scope === 'all' ? '' : 'AND (import_key IS NOT NULL OR import_batch IS NOT NULL)';
    const opps = (await c.query(`SELECT DISTINCT opp_id FROM (SELECT opp_id FROM hours WHERE date BETWEEN $1 AND $2 ${imp} UNION SELECT opp_id FROM event_hours WHERE date BETWEEN $1 AND $2 ${imp}) x WHERE opp_id IS NOT NULL`, [from, to])).rows.map(x => x.opp_id);
    const hours = (await c.query(`DELETE FROM hours WHERE date BETWEEN $1 AND $2 ${imp}`, [from, to])).rowCount;
    const guests = (await c.query(`DELETE FROM guest_hours WHERE date BETWEEN $1 AND $2 ${imp}`, [from, to])).rowCount;
    const eventHours = (await c.query(`DELETE FROM event_hours WHERE date BETWEEN $1 AND $2 ${imp}`, [from, to])).rowCount;
    const boardHours = (await c.query(`DELETE FROM board_hours WHERE date BETWEEN $1 AND $2 ${imp}`, [from, to])).rowCount;
    // Past events that came in with an upload and now have nothing on them.
    const gone = (await c.query(`SELECT o.id FROM opportunities o WHERE o.id = ANY($1::int[]) AND o.import_batch IS NOT NULL
        AND NOT EXISTS (SELECT 1 FROM hours h WHERE h.opp_id=o.id) AND NOT EXISTS (SELECT 1 FROM event_hours x WHERE x.opp_id=o.id)
        AND NOT EXISTS (SELECT 1 FROM signups su JOIN shifts s ON s.id=su.shift_id WHERE s.opp_id=o.id)`, [opps])).rows.map(x => x.id);
    await c.query('UPDATE photo_albums SET opp_id=NULL WHERE opp_id = ANY($1::int[])', [gone]);
    const events = (await c.query('DELETE FROM opportunities WHERE id = ANY($1::int[])', [gone])).rowCount;
    // The built-in Galaxy loader must never bring this year back.
    const cur = (await c.query(`SELECT value FROM settings WHERE key='removed_years'`)).rows[0];
    const years = [...new Set([...((cur && cur.value) || []), year])].sort();
    await c.query(`INSERT INTO settings (key, value) VALUES ('removed_years', $1) ON CONFLICT (key) DO UPDATE SET value=EXCLUDED.value`, [JSON.stringify(years)]);
    const result = { year, scope, hours, hoursTotal: before.hours.h, guests, eventHours, boardHours, events };
    await c.query(`INSERT INTO import_batches (kind, file_name, summary, created_by) VALUES ('remove_year',$1,$2,$3)`, [`Removed ${year}`, JSON.stringify(result), req.user.id]);
    await audit(req.user.id, 'hours.year_removed', `year:${year}`, result, c);
    return result;
  });
  res.json({ ok: true, result: out });
});

// ---------- estimated hours (admin adjustment for a stretch with no records) ----------
// Never written to `hours`: see src/estimates.js for where an estimate shows and where it doesn't.
r.get('/estimates', admin, async (req, res) => {
  res.json({ estimates: await many(`SELECT x.id, x.employee_id, e.first_name, e.last_name, to_char(x.period_from,'YYYY-MM-DD') AS period_from,
      to_char(x.period_to,'YYYY-MM-DD') AS period_to, round(x.minutes/60.0, 2)::float AS hours, x.label, x.note, x.approved_by, to_char(x.approved_on,'YYYY-MM-DD') AS approved_on
      FROM hour_estimates x JOIN employees e ON e.id=x.employee_id ORDER BY x.period_from, x.id`) });
});
r.post('/estimates', admin, async (req, res) => {
  const b = req.body || {};
  const empNo = str(b.emp_no, 'Employee number', { max: 40 });
  const from = isoDate(b.period_from, 'From'), to = isoDate(b.period_to, 'To');
  if (to < from) throw new Bad('"To" is before "From".');
  const hours = Number(b.hours);
  if (!(hours > 0 && hours <= 2000)) throw new Bad('Hours must be more than 0.');
  const label = str(b.label, 'Label', { max: 200 });
  const approvedBy = str(b.approved_by, 'Approved by', { max: 120 });
  const approvedOn = isoDate(b.approved_on, 'Approved on');
  const note = b.note ? str(b.note, 'Note', { max: 1000 }) : null;
  const out = await tx(async c => {
    const e = (await c.query(`SELECT id, first_name, last_name FROM employees WHERE emp_no=$1`, [empNo])).rows[0];
    if (!e) throw new Bad(`Employee ${empNo} isn't in the app.`);
    const row = (await c.query(`INSERT INTO hour_estimates (employee_id, period_from, period_to, minutes, label, note, approved_by, approved_on, created_by)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id`, [e.id, from, to, Math.round(hours * 60), label, note, approvedBy, approvedOn, req.user.id])).rows[0];
    await audit(req.user.id, 'hours.estimate_added', `estimate:${row.id}`, { employee: `${e.first_name} ${e.last_name}`, employee_id: e.id, period_from: from, period_to: to,
      hours, label, note, approved_by: approvedBy, approved_on: approvedOn, kind: 'admin adjustment (estimate, not actual service)' }, c);
    return { id: row.id, employee: `${e.first_name} ${e.last_name}` };
  });
  res.json({ ok: true, ...out });
});
r.delete('/estimates/:id', admin, async (req, res) => {
  const id = int(req.params.id, 'Estimate', { min: 1 });
  const out = await tx(async c => {
    const x = (await c.query(`DELETE FROM hour_estimates WHERE id=$1 RETURNING employee_id, period_from, period_to, minutes, label`, [id])).rows[0];
    if (!x) throw new Bad('Not found.', 404);
    await audit(req.user.id, 'hours.estimate_removed', `estimate:${id}`, x, c);
    return x;
  });
  res.json({ ok: true, removed: out });
});

// The 2026 albums built into the app (gallery/2026/albums.json), so a bulk upload can skip them.
r.get('/gallery-sources', photosPerm, (req, res) => {
  let list = [];
  try { list = JSON.parse(require('fs').readFileSync(require('path').join(__dirname, '..', '..', 'gallery', '2026', 'albums.json'), 'utf8')).map(a => a.source).filter(Boolean); } catch (e) { /* none */ }
  res.json({ sources: list });
});

// Error list as a CSV the admin can fix and re-upload.
r.post('/errors.csv', admin, (req, res) => {
  const rows = (Array.isArray(req.body?.errors) ? req.body.errors : []).slice(0, 5000);
  res.type('text/csv').attachment('import-problems.csv').send(toCsv(['Row', 'Who', 'Problem'], rows.map(e => [e.line, e.name || e.emp_no || '', e.problem])));
});

// ---------- import history ----------
r.get('/batches', admin, async (req, res) => {
  res.json({ rows: await many(`SELECT b.id, b.kind, b.file_name, b.summary, b.created_at, b.undone_at, e.first_name||' '||e.last_name AS by
    FROM import_batches b LEFT JOIN employees e ON e.id=b.created_by ORDER BY b.id DESC LIMIT 100`) });
});
r.post('/batches/:id/undo', admin, async (req, res) => {
  const id = int(req.params.id, 'id', { min: 1 });
  const n = await tx(async c => {
    const x = await I.undoBatch(c, id, req.user.id);
    await audit(req.user.id, 'import.undone', `batch:${id}`, x, c);
    return x;
  });
  res.json({ ok: true, removed: n });
});

// ---------- event photo albums ----------
const JPEG = buf => buf.length > 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff;
function jpeg(b64, name, maxBytes) {
  const buf = Buffer.from(String(b64 || ''), 'base64');
  if (!buf.length) throw new Bad(`${name} is missing.`);
  if (!JPEG(buf)) throw new Bad(`${name} must be a JPEG.`);
  if (buf.length > maxBytes) throw new Bad(`${name} is too large.`);
  return buf;
}

r.get('/albums', photosPerm, async (req, res) => {
  res.json({ rows: await many(`SELECT a.id, a.title, a.event_date, a.status, a.source, a.opp_id, a.market_id, m.name AS market, a.releases_confirmed_at,
      (SELECT count(*)::int FROM photos p WHERE p.album_id=a.id) AS photos,
      (SELECT COALESCE(sum(bytes),0)::bigint FROM photos p WHERE p.album_id=a.id) AS bytes,
      (SELECT min(id) FROM photos p WHERE p.album_id=a.id) AS cover
    FROM photo_albums a LEFT JOIN markets m ON m.id=a.market_id ORDER BY a.event_date DESC NULLS LAST, a.id DESC`) });
});

// Create an album, or return the one already made from the same folder (so re-running a bulk upload is safe).
r.post('/albums', photosPerm, async (req, res) => {
  const b = req.body || {};
  const title = str(b.title, 'Event name', { max: 120 });
  const date = isoDate(b.event_date, 'Event date', { required: false });
  const market = b.market_id ? int(b.market_id, 'Market', { min: 1 }) : null;
  const opp = b.opp_id ? int(b.opp_id, 'Event', { min: 1 }) : null;
  const source = str(b.source, 'Folder', { max: 300, required: false });
  if (source) {
    const ex = await one('SELECT id, title, status FROM photo_albums WHERE lower(source)=lower($1)', [source]);
    if (ex) return res.json({ ok: true, id: ex.id, existing: true, status: ex.status });
  }
  const a = await one(`INSERT INTO photo_albums (title, event_date, market_id, opp_id, source, created_by) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id`,
    [title, date, market, opp, source, req.user.id]);
  await audit(req.user.id, 'album.created', `album:${a.id}`, { title, source });
  res.json({ ok: true, id: a.id, existing: false, status: 'draft' });
});

r.get('/albums/:id', photosPerm, async (req, res) => {
  const id = int(req.params.id, 'id', { min: 1 });
  const a = await one('SELECT a.*, m.name AS market FROM photo_albums a LEFT JOIN markets m ON m.id=a.market_id WHERE a.id=$1', [id]);
  if (!a) throw new Bad('Album not found.', 404);
  const photos = await many('SELECT id, file_name, taken_on, width, height, bytes FROM photos WHERE album_id=$1 ORDER BY sort, taken_on NULLS LAST, id', [id]);
  res.json({ album: a, photos });
});

r.patch('/albums/:id', photosPerm, async (req, res) => {
  const id = int(req.params.id, 'id', { min: 1 });
  const b = req.body || {};
  const a = await one('SELECT * FROM photo_albums WHERE id=$1', [id]);
  if (!a) throw new Bad('Album not found.', 404);
  const set = {};
  if (b.title !== undefined) set.title = str(b.title, 'Event name', { max: 120 });
  if (b.event_date !== undefined) set.event_date = isoDate(b.event_date, 'Event date', { required: false });
  if (b.market_id !== undefined) set.market_id = b.market_id ? int(b.market_id, 'Market', { min: 1 }) : null;
  if (b.status !== undefined) {
    set.status = b.status === 'published' ? 'published' : 'draft';
    // Privacy: before anyone sees an album, an admin confirms photo releases cover the non-employees in it.
    if (set.status === 'published' && !a.releases_confirmed_at && !bool(b.releasesConfirmed)) {
      throw new Bad('Confirm that photo releases are on file for any guests, children or other non-employees in these photos (or that none appear) before publishing.');
    }
  }
  if (bool(b.releasesConfirmed) && !a.releases_confirmed_at) { set.releases_confirmed_by = req.user.id; set.releases_confirmed_at = new Date(); }
  const keys = Object.keys(set);
  if (!keys.length) return res.json({ ok: true });
  await q(`UPDATE photo_albums SET ${keys.map((k, i) => `${k}=$${i + 2}`).join(', ')} WHERE id=$1`, [id, ...keys.map(k => set[k])]);
  await audit(req.user.id, set.status ? `album.${set.status}` : 'album.updated', `album:${id}`, { ...set, releases_confirmed_at: undefined });
  res.json({ ok: true });
});

r.delete('/albums/:id', photosPerm, async (req, res) => {
  const id = int(req.params.id, 'id', { min: 1 });
  const x = await q('DELETE FROM photo_albums WHERE id=$1', [id]);
  if (!x.rowCount) throw new Bad('Album not found.', 404);
  await audit(req.user.id, 'album.deleted', `album:${id}`);
  res.json({ ok: true });
});

// A bulk upload session. Every photo it adds can be undone together from Import history.
r.post('/photo-batch', photosPerm, async (req, res) => {
  const b = await one(`INSERT INTO import_batches (kind, file_name, summary, created_by) VALUES ('photos',$1,$2,$3) RETURNING id`,
    [str(req.body?.label, 'Label', { max: 200, required: false }), JSON.stringify({ albums: int(req.body?.albums || 0, 'Albums', { min: 0, max: 5000 }) }), req.user.id]);
  res.json({ ok: true, batch: b.id });
});
r.post('/photo-batch/:id/done', photosPerm, async (req, res) => {
  const id = int(req.params.id, 'id', { min: 1 });
  const s = await one(`SELECT count(*)::int AS photos, count(DISTINCT album_id)::int AS albums, COALESCE(sum(bytes),0)::bigint AS bytes FROM photos WHERE import_batch=$1`, [id]);
  await q(`UPDATE import_batches SET summary = summary || $2::jsonb WHERE id=$1 AND kind='photos' AND created_by=$3`, [id, JSON.stringify({ ...s, failed: int(req.body?.failed || 0, 'Failed', { min: 0 }) }), req.user.id]);
  await audit(req.user.id, 'import.photos', `batch:${id}`, s);
  res.json({ ok: true, ...s });
});

// A 4-hour photo upload key for a script on the admin's own computer (e.g. a large drive of Final folders).
// Only a signed-in person with photo rights who passed two-step can make one; the key itself can only add photos
// and draft albums (src/auth.js UPLOAD_KEY_ROUTES), never publish. Shown once; stored hashed.
r.post('/photo-upload-key', photosPerm, async (req, res) => {
  if (req.user.uploadKey || req.viewAs || !req.user.mfa_ok) throw new Bad('Sign in yourself to make an upload key.', 403);
  const key = crypto.randomBytes(32).toString('base64url');
  await q(`INSERT INTO photo_upload_keys (key_hash, employee_id, expires_at) VALUES ($1,$2, now() + interval '4 hours')`, [A.sha(key), req.user.id]);
  await audit(req.user.id, 'photos.upload_key', `employee:${req.user.id}`, { hours: 4 });
  res.json({ key, hours: 4 });
});
r.post('/photo-upload-key/revoke', photosPerm, async (req, res) => {
  if (req.user.uploadKey) throw new Bad('Not allowed.', 403);
  const x = await q('UPDATE photo_upload_keys SET revoked_at = now() WHERE employee_id=$1 AND revoked_at IS NULL AND expires_at > now()', [req.user.id]);
  await audit(req.user.id, 'photos.upload_key_revoked', `employee:${req.user.id}`, { keys: x.rowCount });
  res.json({ ok: true, revoked: x.rowCount });
});

// One photo, already resized in the browser (which also drops camera and GPS data).
r.post('/albums/:id/photos', photosPerm, async (req, res) => {
  const id = int(req.params.id, 'id', { min: 1 });
  const b = req.body || {};
  if (!await one('SELECT 1 FROM photo_albums WHERE id=$1', [id])) throw new Bad('Album not found.', 404);
  const hash = String(b.sha || '');
  if (!/^[a-f0-9]{64}$/.test(hash)) throw new Bad('Photo fingerprint is missing.');
  const full = jpeg(b.full, 'Photo', 2.5 * 1024 * 1024);
  const thumb = jpeg(b.thumb, 'Thumbnail', 400 * 1024);
  const batch = b.batch ? int(b.batch, 'Batch', { min: 1 }) : null;
  if (batch && !await one(`SELECT 1 FROM import_batches WHERE id=$1 AND kind='photos' AND undone_at IS NULL`, [batch])) throw new Bad('Upload session not found.');
  const x = await q(`INSERT INTO photos (album_id, sha, file_name, taken_on, width, height, full_jpg, thumb_jpg, bytes, sort, import_batch, created_by)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) ON CONFLICT (album_id, sha) DO NOTHING RETURNING id`,
  [id, hash, str(b.file_name, 'File name', { max: 200, required: false }), isoDate(b.taken_on, 'Photo date', { required: false }),
    int(b.width || 0, 'Width', { min: 0, max: 10000 }), int(b.height || 0, 'Height', { min: 0, max: 10000 }), full, thumb, full.length + thumb.length,
    int(b.sort || 0, 'Order', { min: 0, max: 100000 }), batch, req.user.id]);
  res.json({ ok: true, added: x.rowCount === 1, id: x.rows[0] ? x.rows[0].id : null });
});

r.delete('/photos/:id', photosPerm, async (req, res) => {
  const id = int(req.params.id, 'id', { min: 1 });
  const x = await q('DELETE FROM photos WHERE id=$1 RETURNING album_id', [id]);
  if (!x.rowCount) throw new Bad('Photo not found.', 404);
  await audit(req.user.id, 'photo.deleted', `photo:${id}`, { album: x.rows[0].album_id });
  res.json({ ok: true });
});

// ---------- profile photos ----------
// Match file names to people: "10234.jpg" (employee number), "Jane Example.jpg", "Example, Jane.jpg" or "jane.example.jpg".
// HR folders are messy, so the base name is cleaned first: copy markers ("Jane Example 2.jpg", "(2)", "#2", "- Copy",
// "2.0"), the word "headshot" and doubled extensions ("x.jpg.png") are ignored. When a name is shared, an active employee
// wins over a former one. Close names (Andrea/Drea, Becca/Rebecca) come back as a match to check, and names that don't
// match (married names) come back with suggestions; the admin picks the person on the page. Picks are remembered by
// cleaned file name, so the next upload of the same folder needs no picking.
const PHOTO_PICKS = 'profile_photo_picks';
function photoBase(n) {
  let b = String(n).replace(/^.*[\\/]/, '');
  while (/\.(jpe?g|png|heic|heif|webp|gif)$/i.test(b)) b = b.replace(/\.(jpe?g|png|heic|heif|webp|gif)$/i, '');
  b = b.replace(/[_]+/g, ' ').replace(/\s*-\s*copy(\s*\(\d+\))?$/i, '').replace(/head\s*shot/ig, ' ')
    .replace(/\(\d+\)|#\s*\d+/g, ' ').replace(/(\s|-)\d+(\.\d+)?\s*$/, '').replace(/\s+/g, ' ').trim();
  return b;
}
const words = s => String(s || '').normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z ]+/g, ' ').split(' ').filter(Boolean);
r.post('/profile-photos/match', admin, async (req, res) => {
  const names = (Array.isArray(req.body?.names) ? req.body.names : []).slice(0, 3000).map(String);
  const emps = await many(`SELECT e.id, e.emp_no, e.first_name, e.last_name, e.active, e.work_email_hash AS email, (p.employee_id IS NOT NULL) AS has_photo
    FROM employees e LEFT JOIN profile_photos p ON p.employee_id=e.id WHERE e.emp_no NOT LIKE 'D-%'`);
  const byId = new Map(emps.map(e => [e.id, e]));
  const byNo = new Map(emps.map(e => [e.emp_no.toLowerCase(), e]));
  for (const a of await many('SELECT alias, employee_id FROM emp_aliases')) { const e = byId.get(a.employee_id); if (e) byNo.set(a.alias.toLowerCase(), e); }
  // Work emails are matched by keyed hash: a file named jane.example.jpg is checked as jane.example@cnbtx.com.
  const byEmail = new Map(emps.filter(e => e.email).map(e => [e.email, e]));
  const named = new Map();
  for (const e of emps) { const k = I.nameKey(e.first_name, e.last_name); if (!named.has(k)) named.set(k, []); named.get(k).push(e); }
  const pickOne = list => { if (!list) return undefined; if (list.length === 1) return list[0]; const act = list.filter(e => e.active); return act.length === 1 ? act[0] : null; };
  const active = emps.filter(e => e.active).map(e => ({ ...e, fw: words(e.first_name), lw: words(e.last_name) }));
  const picks = (await one('SELECT value FROM settings WHERE key=$1', [PHOTO_PICKS]))?.value || {};
  const view = (e, extra) => ({ employee_id: e.id, who: `${e.first_name} ${e.last_name}`, emp_no: e.emp_no, active: e.active, replaces: e.has_photo, ...extra });
  const out = names.map(n => {
    const base = photoBase(n);
    const k = base.toLowerCase();
    const remembered = picks[k] && byId.get(picks[k]);
    if (remembered) return { name: n, base, ...view(remembered, { how: 'picked before' }) };
    const raw = String(n).replace(/^.*[\\/]/, '').replace(/\.[a-z0-9]+$/i, '').trim().toLowerCase();   // "H-1001.jpg" before copy markers are dropped
    let e = byNo.get(raw) || byNo.get(k) || byEmail.get(pii.emailHash(`${k.replace(/\s+/g, '.')}${I.EMPLOYEE_DOMAIN}`));
    if (!e) {
      const [f, l] = I.splitName(base);
      const m = pickOne(named.get(I.nameKey(f, l)));
      if (m === null) return { name: n, base, problem: `Two people are named ${base}. Pick the right one.`, suggest: named.get(I.nameKey(f, l)).map(x => x.id) };
      e = m;
    }
    if (e) return { name: n, base, ...view(e) };
    if (!/[a-z]/.test(k)) return { name: n, base, problem: 'No one on the roster matches this file name.' };
    // Close names among active employees: the file's last name is one of theirs ("Gloria Dolbow" = Tavarez-Dolbow,
    // "Tommy Johnson" = Johnson III) and the first names agree or one is a short form of the other (Drea/Andrea, Lexi/Lexie).
    const w = words(base); const fw = w[0]; const lw = w[w.length - 1];
    if (w.length >= 2) {
      const sameLast = active.filter(p => p.lw.includes(lw));
      const close = sameLast.filter(p => { const pf = p.fw[0] || ''; return pf === fw || (pf.length >= 3 && fw.length >= 3 && (pf.includes(fw) || fw.includes(pf) || pf.slice(0, 3) === fw.slice(0, 3))); });
      if (close.length === 1) {
        const exact = close[0].fw[0] === fw;
        return { name: n, base, ...view(close[0], exact ? {} : { check: true, problem: `Close match: check that this is ${close[0].first_name} ${close[0].last_name}.` }) };
      }
      // No match: suggest people with the same first name (married or maiden names) or the same last name.
      const suggest = [...active.filter(p => p.fw[0] === fw), ...sameLast].map(p => p.id);
      return { name: n, base, problem: 'No one on the roster matches this file name.', suggest: [...new Set(suggest)].slice(0, 12) };
    }
    return { name: n, base, problem: 'No one on the roster matches this file name.' };
  });
  const people = emps.filter(e => e.active).sort((a, b) => a.last_name.localeCompare(b.last_name) || a.first_name.localeCompare(b.first_name))
    .map(e => ({ id: e.id, name: `${e.last_name}, ${e.first_name}`, emp_no: e.emp_no, has_photo: e.has_photo }));
  const db = await one('SELECT pg_database_size(current_database())::bigint AS bytes');
  res.json({ rows: out, people, dbBytes: Number(db.bytes) });
});

// Remember which person a file name belongs to (after the admin picks one on the page), or forget it (employee_id null).
r.post('/profile-photos/picks', admin, async (req, res) => {
  const list = (Array.isArray(req.body?.picks) ? req.body.picks : []).slice(0, 3000);
  const set = {}; const drop = [];
  for (const p of list) {
    const k = photoBase(str(p?.name, 'File name', { max: 300 })).toLowerCase();
    if (!k) continue;
    if (p.employee_id == null) { drop.push(k); continue; }
    set[k] = int(p.employee_id, 'employee_id', { min: 1 });
  }
  const ids = [...new Set(Object.values(set))];
  if (ids.length) {
    const found = await many('SELECT id FROM employees WHERE id = ANY($1::int[])', [ids]);
    if (found.length !== ids.length) throw new Bad('Employee not found.', 404);
  }
  await tx(async c => {
    const cur = (await c.query('SELECT value FROM settings WHERE key=$1 FOR UPDATE', [PHOTO_PICKS])).rows[0]?.value || {};
    for (const k of drop) delete cur[k];
    Object.assign(cur, set);
    await c.query(`INSERT INTO settings (key, value) VALUES ($1,$2) ON CONFLICT (key) DO UPDATE SET value=EXCLUDED.value`, [PHOTO_PICKS, JSON.stringify(cur)]);
  });
  await audit(req.user.id, 'profile_photo.picks', 'profile_photos', { saved: Object.keys(set).length, removed: drop.length });
  res.json({ ok: true, saved: Object.keys(set).length });
});

r.put('/profile-photos/:id', admin, async (req, res) => {
  const id = int(req.params.id, 'id', { min: 1 });
  const e = await one('SELECT id FROM employees WHERE id=$1', [id]);
  if (!e) throw new Bad('Employee not found.', 404);
  const img = jpeg(req.body?.data, 'Photo', 600 * 1024);
  const hash = crypto.createHash('sha256').update(img).digest('hex');
  await q(`INSERT INTO profile_photos (employee_id, sha, jpg, updated_by) VALUES ($1,$2,$3,$4)
    ON CONFLICT (employee_id) DO UPDATE SET sha=EXCLUDED.sha, jpg=EXCLUDED.jpg, updated_by=EXCLUDED.updated_by, updated_at=now()`, [id, hash, img, req.user.id]);
  await audit(req.user.id, 'profile_photo.set', `employee:${id}`);
  res.json({ ok: true });
});
r.delete('/profile-photos/:id', A.requirePerm('data.import', 'people.edit'), async (req, res) => {
  const id = int(req.params.id, 'id', { min: 1 });
  const x = await q('DELETE FROM profile_photos WHERE employee_id=$1', [id]);
  // The face read from that headshot for Find Me goes with it (the table exists once the Find Me module has run).
  try { await q(`DELETE FROM findme_samples WHERE employee_id=$1 AND source='profile'`, [id]); } catch (e) { if (e.code !== '42P01') throw e; }
  if (x.rowCount) await audit(req.user.id, 'profile_photo.removed', `employee:${id}`);
  res.json({ ok: true });
});

// ---------- sample data ----------
// Fictional people (E####) and events from db/seed.js, demo sign-ins (D-...), Team Hub sample content.
async function sampleCounts(c) {
  const n = async (sql, p) => Number((await c.query(sql, p)).rows[0].n);
  const hub = !!(await c.query(`SELECT to_regclass('hub_metrics') AS t`)).rows[0].t;
  return {
    fictionalPeople: await n(`SELECT count(*) n FROM employees WHERE emp_no ~ '^E[0-9]+$'`),
    sampleHours: await n(`SELECT count(*) n FROM hours h JOIN employees e ON e.id=h.employee_id WHERE e.emp_no ~ '^E[0-9]+$' OR h.details='Sample past volunteering'`),
    sampleEvents: await n(`SELECT count(*) n FROM opportunities WHERE sample`),
    demoAccounts: await n(`SELECT count(*) n FROM employees WHERE emp_no LIKE 'D-%' AND username IS NOT NULL`),
    demoEvents: await n(`SELECT count(*) n FROM opportunities o JOIN employees e ON e.id=o.created_by WHERE e.emp_no LIKE 'D-%' AND NOT o.sample AND o.import_batch IS NULL`),
    demoActivity: await n(`SELECT (SELECT count(*) FROM hours h JOIN employees e ON e.id=h.employee_id WHERE e.emp_no LIKE 'D-%')
                              + (SELECT count(*) FROM signups s JOIN employees e ON e.id=s.employee_id WHERE e.emp_no LIKE 'D-%') AS n`),
    hubSampleMetrics: hub ? await n(`SELECT count(*) n FROM hub_metrics WHERE source='sample'`) : 0,
    hub
  };
}
r.get('/sample', admin, async (req, res) => {
  const cleared = await one(`SELECT value FROM settings WHERE key='sample_data_cleared'`);
  const counts = await tx(c => sampleCounts(c));
  const you = req.user.emp_no && req.user.emp_no.startsWith('D-');
  res.json({ counts, cleared: cleared ? cleared.value : null, signedInWithDemo: !!you });
});

r.post('/sample/clear', admin, async (req, res) => {
  const b = req.body || {};
  if (b.confirm !== 'CLEAR') throw new Bad('Type CLEAR to confirm.');
  const removeDemo = b.removeDemo === true;
  if (removeDemo && String(req.user.emp_no || '').startsWith('D-')) {
    throw new Bad("You're signed in with a demo account. Sign in with your own account first, or keep the demo accounts.");
  }
  if (removeDemo && !(await one(`SELECT 1 FROM employees WHERE 'admin' = ANY(roles) AND active AND username IS NOT NULL AND emp_no NOT LIKE 'D-%'`))) {
    throw new Bad('Give at least one real person the Administrator role and a sign-in before removing the demo accounts, or you will be locked out.');
  }
  const done = await tx(async c => {
    const before = await sampleCounts(c);
    const del = async (sql, p) => (await c.query(sql, p)).rowCount;
    // Sample events and everything attached to them.
    const opps = (await c.query(`SELECT o.id FROM opportunities o LEFT JOIN employees e ON e.id=o.created_by
       WHERE o.sample ${removeDemo ? `OR (e.emp_no LIKE 'D-%' AND o.import_batch IS NULL)` : ''}`)).rows.map(x => x.id);
    await del('DELETE FROM hours WHERE opp_id = ANY($1::int[])', [opps]);
    await del('DELETE FROM checkins WHERE opp_id = ANY($1::int[])', [opps]);
    await del('DELETE FROM kiosks WHERE opp_id = ANY($1::int[])', [opps]);
    await c.query('UPDATE photo_albums SET opp_id=NULL WHERE opp_id = ANY($1::int[])', [opps]);
    const events = await del('DELETE FROM opportunities WHERE id = ANY($1::int[])', [opps]);
    await del(`DELETE FROM nonprofits n WHERE NOT EXISTS (SELECT 1 FROM opportunities o WHERE o.nonprofit_id=n.id)
       AND n.name IN ('West Texas Food Bank','Meals on Wheels','Casa de Amigos','South Plains Food Bank','Dallas Public Library (sample)')`);
    // Fictional people: delete them and their records. Anyone still referenced elsewhere is retired instead.
    const fict = (await c.query(`SELECT id FROM employees WHERE emp_no ~ '^E[0-9]+$'`)).rows.map(x => x.id);
    const wipePerson = async ids => {
      for (const t of ['hours', 'signups', 'waitlist', 'checkins', 'game_plays', 'board_seats', 'profile_requests', 'sessions', 'profile_photos']) {
        await del(`DELETE FROM ${t} WHERE employee_id = ANY($1::int[])`, [ids]);
      }
      await c.query(`UPDATE guest_hours SET host_ids = ARRAY(SELECT x FROM unnest(host_ids) x WHERE NOT (x = ANY($1::int[]))) WHERE host_ids && $1::int[]`, [ids]);
    };
    await wipePerson(fict);
    await del(`DELETE FROM hours WHERE details='Sample past volunteering'`);
    // 50-Hour Club wall: rebuilt from the real hours that remain (src/modules/giveaways.js), so sample people never stay on it.
    if ((await c.query(`SELECT to_regclass('club_members') AS t`)).rows[0].t) await del('DELETE FROM club_members');
    let fictRemoved = 0;
    await c.query('SAVEPOINT fict');
    try { fictRemoved = await del('DELETE FROM employees WHERE id = ANY($1::int[])', [fict]); await c.query('RELEASE SAVEPOINT fict'); }
    catch (e) { await c.query('ROLLBACK TO SAVEPOINT fict'); fictRemoved = await del(`UPDATE employees SET active=false, updated_at=now() WHERE id = ANY($1::int[])`, [fict]); }
    // Team Hub: made-up dashboard numbers.
    let hubMetrics = 0;
    if (before.hub) hubMetrics = await del(`DELETE FROM hub_metrics WHERE source='sample'`);
    // Demo sign-ins: turned off and hidden (kept as records so the audit log still makes sense).
    let demo = 0;
    if (removeDemo) {
      const ids = (await c.query(`SELECT id FROM employees WHERE emp_no LIKE 'D-%'`)).rows.map(x => x.id);
      await wipePerson(ids);
      if (before.hub) {
        for (const sql of ['DELETE FROM hub_members WHERE employee_id = ANY($1::int[])', 'DELETE FROM hub_ideas WHERE created_by = ANY($1::int[])',
          'DELETE FROM hub_docs WHERE created_by = ANY($1::int[])', 'DELETE FROM hub_goals WHERE created_by = ANY($1::int[])']) {
          await c.query('SAVEPOINT hub'); try { await c.query(sql, [ids]); await c.query('RELEASE SAVEPOINT hub'); } catch (e) { await c.query('ROLLBACK TO SAVEPOINT hub'); }
        }
      }
      demo = await del(`UPDATE employees SET active=false, username=NULL, pass_hash=NULL, roles='{}', updated_at=now() WHERE id = ANY($1::int[]) AND username IS NOT NULL`, [ids]);
    }
    const result = { events, fictionalPeople: fictRemoved, hubMetrics, demoAccountsRemoved: demo, keptDemo: !removeDemo };
    // Never seed sample data again on this database (db/seed.js and db/hub-seed.js check this).
    await c.query(`INSERT INTO settings (key, value) VALUES ('sample_data_cleared', $1) ON CONFLICT (key) DO UPDATE SET value=EXCLUDED.value`,
      [JSON.stringify({ at: new Date().toISOString(), by: req.user.id, keptDemo: !removeDemo })]);
    await c.query(`INSERT INTO import_batches (kind, summary, created_by) VALUES ('sample_clear',$1,$2)`, [JSON.stringify(result), req.user.id]);
    await audit(req.user.id, 'sample.cleared', 'database', result, c);
    return result;
  });
  res.json({ ok: true, result: done });
});

module.exports = r;
