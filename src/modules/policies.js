'use strict';
// HR policies as hidden sources for Ledger (Eddie, Dec 16 2026).
// Eddie gave six CNB policies (Acceptable Use, Employee Handbook, Suspected Misconduct and Dishonesty, Insider Trading,
// ADA, Arbitration) to sit "hidden within The 601 in case people ask questions".
// Rules:
//   - Only Administrators can see, open, download or change the policy files (Eddie: "only the admin should see this").
//     There is no employee page and no employee download link.
//   - Ledger answers ANY signed-in employee from the current version of each policy that is switched on (Eddie picked
//     this on Dec 16 2026), and each answer's "Source" link names the policy, section and effective date.
//   - HR and legal topics: Ledger says what the policy says, never decides how it applies to someone, never gives legal
//     advice, and points people to Human Resources for their own situation (src/assistant.js).
//   - A new version replaces the old one in Ledger at once; old versions stay for the record (Administrators only).
// Files are small (largest is about 550 KB), so the original file is kept in Postgres with its words and sections.
const express = require('express');
const { q, one, many, audit, setting } = require('../db');
const { Bad, str, int, isoDate } = require('../util');
const T = require('../policy-text');

const name = 'policies';
const FILE_MAX = 15 * 1024 * 1024;
const MAX_PAGES = 400;

async function migrate(pool) {
  await pool.query(`CREATE TABLE IF NOT EXISTS hr_policies (
    id serial PRIMARY KEY,
    title text NOT NULL,
    active boolean NOT NULL DEFAULT true,
    created_by int REFERENCES employees(id) ON DELETE SET NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now())`);
  await pool.query(`CREATE UNIQUE INDEX IF NOT EXISTS hr_policies_title_idx ON hr_policies (lower(title))`);
  await pool.query(`CREATE TABLE IF NOT EXISTS hr_policy_versions (
    id serial PRIMARY KEY,
    policy_id int NOT NULL REFERENCES hr_policies(id) ON DELETE CASCADE,
    effective_date date NOT NULL,
    file_name text NOT NULL,
    file_type text NOT NULL CHECK (file_type IN ('pdf','docx')),
    file_data bytea NOT NULL,
    page_count int,
    sections jsonb NOT NULL DEFAULT '[]',
    word_count int NOT NULL DEFAULT 0,
    note text NOT NULL DEFAULT '',
    is_current boolean NOT NULL DEFAULT false,
    uploaded_by int REFERENCES employees(id) ON DELETE SET NULL,
    uploaded_at timestamptz NOT NULL DEFAULT now())`);
  await pool.query(`CREATE UNIQUE INDEX IF NOT EXISTS hr_policy_current_idx ON hr_policy_versions (policy_id) WHERE is_current`);
}

// ---------- who can do what ----------
const isAdmin = u => !!u && (u.roles || []).includes('admin');
async function perms(user) { return isAdmin(user) ? ['policies.manage'] : []; }
const admin = (req, res, next) => {
  if (!req.user) return res.status(401).json({ error: 'Please sign in.' });
  if (!isAdmin(req.user)) return res.status(403).json({ error: 'Only Administrators can see HR policies.' });
  next();
};

// ---------- reading an upload ----------
// body: { file_name, data (base64), pages: [text per page] (PDFs, read in the admin's browser) }
function readUpload(body) {
  const fileName = str(body.file_name, 'File name', { max: 200 });
  const b64 = String(body.data || '');
  if (!b64) throw new Bad('Choose a file.');
  const buf = Buffer.from(b64, 'base64');
  if (!buf.length) throw new Bad('That file is empty.');
  if (buf.length > FILE_MAX) throw new Bad('That file is too large (15 MB at most).');
  const k = T.kind(buf);
  if (k === 'doc') throw new Bad('This is the old Word format (.doc), which the app can\'t read. Open it in Word, choose File > Save As, pick Word Document (.docx) or PDF, and upload that copy.');
  let pages, type, hasPages;
  if (k === 'zip') {
    try { pages = [T.docxLines(buf)]; } catch (e) { throw new Bad('That doesn\'t look like a Word document. Upload a .docx or PDF file.'); }
    type = 'docx'; hasPages = false;
  } else if (k === 'pdf') {
    if (!Array.isArray(body.pages) || !body.pages.length) throw new Bad('The PDF\'s words didn\'t come through. Reload the page and try again.');
    if (body.pages.length > MAX_PAGES) throw new Bad(`That PDF has more than ${MAX_PAGES} pages.`);
    pages = body.pages.map(p => String(p || '').slice(0, 200000));
    type = 'pdf'; hasPages = true;
  } else throw new Bad('Upload a PDF or a Word (.docx) file.');
  const sections = T.sections(pages, { hasPages });
  const words = sections.reduce((a, s) => a + s.words, 0);
  if (words < 20) throw new Bad(type === 'pdf' ? 'No words could be read from this PDF. It may be a scan (pictures of pages). Upload the Word version, or a PDF saved from Word.' : 'No words could be read from this file.');
  const all = pages.join('\n');
  // Pages with almost no words (pictures of text) can't be read, so the admin is told which ones.
  // (Page footers like "Page 20 of 43" don't count as words. Example: Handbook page 20, the Pay Transparency poster.)
  const realWords = p => p.split(/\r?\n/).filter(l => !/^\s*page\s+\d+(\s+of\s+\d+)?\s*$/i.test(l)).join(' ').match(/\S+/g) || [];
  const blank = type === 'pdf' ? pages.map((p, i) => (realWords(p).length < 6 ? i + 1 : 0)).filter(Boolean) : [];
  return { fileName, buf, type, pageCount: type === 'pdf' ? pages.length : null, sections, words, blank,
    guess: { title: T.guessTitle(fileName), effective_date: T.guessDate(all.replace(/\u0001/g, '')) } };
}
const preview = u => ({ file_name: u.fileName, file_type: u.type, page_count: u.pageCount, words: u.words, blank_pages: u.blank,
  title: u.guess.title, effective_date: u.guess.effective_date,
  sections: u.sections.map(s => ({ n: s.n, heading: s.heading, page: s.page, words: s.words, start: s.body.slice(0, 160) })) });

async function addVersion(client, policyId, u, effective, note, userId) {
  await client.query('UPDATE hr_policy_versions SET is_current=false WHERE policy_id=$1 AND is_current', [policyId]);
  const r = await client.query(`INSERT INTO hr_policy_versions (policy_id, effective_date, file_name, file_type, file_data, page_count, sections, word_count, note, is_current, uploaded_by)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,true,$10) RETURNING id`,
  [policyId, effective, u.fileName, u.type, u.buf, u.pageCount, JSON.stringify(u.sections), u.words, note || '', userId]);
  await client.query('UPDATE hr_policies SET updated_at=now() WHERE id=$1', [policyId]);
  return r.rows[0].id;
}

// ---------- for Ledger ----------
// Every section of the current version of each switched-on policy. Ids look like "P3-12" (policy 3, section 12).
async function ledgerItems() {
  if ((await setting('hr_policies_in_ledger', true)) === false) return [];
  const rows = await many(`SELECT p.id, p.title, to_char(v.effective_date,'YYYY-MM-DD') AS effective, v.sections, v.file_type
      FROM hr_policies p JOIN hr_policy_versions v ON v.policy_id=p.id AND v.is_current
     WHERE p.active ORDER BY lower(p.title)`).catch(() => []);
  const out = [];
  for (const p of rows) {
    for (const s of p.sections || []) {
      out.push({ id: `P${p.id}-${s.n}`, section: `HR policy: ${p.title} (effective ${p.effective})`, title: s.heading, body: s.body, product: false, policy: true,
        meta: { policy: p.title, effective: p.effective, page: s.page || null } });
    }
  }
  return out;
}

// ---------- routes (Administrators only) ----------
const r = express.Router();
const pid = req => int(req.params.id, 'Policy', { min: 1 });
const send = fn => async (req, res, next) => { try { await fn(req, res); } catch (e) { if (e instanceof Bad) return res.status(e.status).json({ error: e.message }); next(e); } };

r.get('/admin/policies', admin, send(async (req, res) => {
  const list = await many(`SELECT p.id, p.title, p.active, p.updated_at,
      v.id AS version_id, to_char(v.effective_date,'YYYY-MM-DD') AS effective_date, v.file_name, v.file_type, v.page_count, v.word_count,
      jsonb_array_length(v.sections) AS section_count, v.uploaded_at, ub.first_name || ' ' || ub.last_name AS uploaded_by,
      (SELECT count(*)::int FROM hr_policy_versions x WHERE x.policy_id=p.id) AS versions
    FROM hr_policies p LEFT JOIN hr_policy_versions v ON v.policy_id=p.id AND v.is_current LEFT JOIN employees ub ON ub.id=v.uploaded_by
    ORDER BY lower(p.title)`);
  const used = await one(`SELECT count(*)::int AS n FROM assistant_log WHERE sources::text LIKE '%"P%' AND created_at > now() - interval '30 days'`).catch(() => ({ n: 0 }));
  res.json({ policies: list, inLedger: (await setting('hr_policies_in_ledger', true)) !== false, answers30: used.n });
}));

r.get('/admin/policies/:id', admin, send(async (req, res) => {
  const p = await one('SELECT id, title, active FROM hr_policies WHERE id=$1', [pid(req)]);
  if (!p) throw new Bad('That policy was not found.', 404);
  const versions = await many(`SELECT v.id, to_char(v.effective_date,'YYYY-MM-DD') AS effective_date, v.file_name, v.file_type, v.page_count, v.word_count, v.note, v.is_current,
      v.uploaded_at, ub.first_name || ' ' || ub.last_name AS uploaded_by, jsonb_array_length(v.sections) AS section_count
    FROM hr_policy_versions v LEFT JOIN employees ub ON ub.id=v.uploaded_by WHERE v.policy_id=$1 ORDER BY v.effective_date DESC, v.id DESC`, [p.id]);
  const cur = await one('SELECT sections FROM hr_policy_versions WHERE policy_id=$1 AND is_current', [p.id]);
  res.json({ ...p, versions, sections: ((cur && cur.sections) || []).map(s => ({ n: s.n, id: `P${p.id}-${s.n}`, heading: s.heading, page: s.page, words: s.words, body: s.body })) });
}));

// Read a file and show what Ledger would get, without saving anything.
r.post('/admin/policies/check', admin, send(async (req, res) => {
  res.json(preview(readUpload(req.body || {})));
}));

// Add a new policy with its first version.
r.post('/admin/policies', admin, send(async (req, res) => {
  const b = req.body || {};
  const title = str(b.title, 'Policy name', { max: 120 });
  const eff = isoDate(b.effective_date, 'Effective date');
  const u = readUpload(b);
  if (await one('SELECT 1 FROM hr_policies WHERE lower(title)=lower($1)', [title])) throw new Bad(`"${title}" is already here. Use "Replace with a new version" on it instead.`, 409);
  const client = await require('../db').pool.connect();
  let id;
  try {
    await client.query('BEGIN');
    id = (await client.query('INSERT INTO hr_policies (title, created_by) VALUES ($1,$2) RETURNING id', [title, req.user.id])).rows[0].id;
    await addVersion(client, id, u, eff, str(b.note, 'Note', { max: 300, required: false }), req.user.id);
    await client.query('COMMIT');
  } catch (e) { await client.query('ROLLBACK'); throw e; } finally { client.release(); }
  await audit(req.user.id, 'hr_policy.add', `hr_policy:${id}`, { title, effective_date: eff, file: u.fileName, sections: u.sections.length });
  res.json({ id, sections: u.sections.length, words: u.words });
}));

// Replace with a new version (a new effective date). The old one is kept for the record.
r.post('/admin/policies/:id/versions', admin, send(async (req, res) => {
  const p = await one('SELECT id, title FROM hr_policies WHERE id=$1', [pid(req)]);
  if (!p) throw new Bad('That policy was not found.', 404);
  const b = req.body || {};
  const eff = isoDate(b.effective_date, 'Effective date');
  const u = readUpload(b);
  const client = await require('../db').pool.connect();
  let vid;
  try {
    await client.query('BEGIN');
    vid = await addVersion(client, p.id, u, eff, str(b.note, 'Note', { max: 300, required: false }), req.user.id);
    await client.query('COMMIT');
  } catch (e) { await client.query('ROLLBACK'); throw e; } finally { client.release(); }
  await audit(req.user.id, 'hr_policy.replace', `hr_policy:${p.id}`, { title: p.title, effective_date: eff, file: u.fileName, version: vid });
  res.json({ id: p.id, version_id: vid, sections: u.sections.length, words: u.words });
}));

// Rename, or switch a policy on or off for Ledger.
r.put('/admin/policies/:id', admin, send(async (req, res) => {
  const p = await one('SELECT id, title, active FROM hr_policies WHERE id=$1', [pid(req)]);
  if (!p) throw new Bad('That policy was not found.', 404);
  const b = req.body || {};
  const title = b.title != null ? str(b.title, 'Policy name', { max: 120 }) : p.title;
  const active = b.active != null ? !!b.active : p.active;
  if (title.toLowerCase() !== p.title.toLowerCase() && await one('SELECT 1 FROM hr_policies WHERE lower(title)=lower($1)', [title])) throw new Bad(`"${title}" is already here.`, 409);
  await q('UPDATE hr_policies SET title=$2, active=$3, updated_at=now() WHERE id=$1', [p.id, title, active]);
  await audit(req.user.id, 'hr_policy.edit', `hr_policy:${p.id}`, { title, active });
  res.json({ ok: true });
}));

// Put an older version back as the current one (for a replacement uploaded by mistake).
r.post('/admin/policies/:id/versions/:vid/current', admin, send(async (req, res) => {
  const v = await one('SELECT id, policy_id FROM hr_policy_versions WHERE id=$1 AND policy_id=$2', [int(req.params.vid, 'Version', { min: 1 }), pid(req)]);
  if (!v) throw new Bad('That version was not found.', 404);
  // Two steps in one transaction: only one version can be current at a time.
  const client = await require('../db').pool.connect();
  try {
    await client.query('BEGIN');
    await client.query('UPDATE hr_policy_versions SET is_current=false WHERE policy_id=$1 AND is_current', [v.policy_id]);
    await client.query('UPDATE hr_policy_versions SET is_current=true WHERE id=$1', [v.id]);
    await client.query('COMMIT');
  } catch (e) { await client.query('ROLLBACK'); throw e; } finally { client.release(); }
  await audit(req.user.id, 'hr_policy.restore', `hr_policy:${v.policy_id}`, { version: v.id });
  res.json({ ok: true });
}));

// Delete a version uploaded by mistake (never the only one; delete the policy instead).
r.delete('/admin/policies/:id/versions/:vid', admin, send(async (req, res) => {
  const v = await one('SELECT id, policy_id, is_current FROM hr_policy_versions WHERE id=$1 AND policy_id=$2', [int(req.params.vid, 'Version', { min: 1 }), pid(req)]);
  if (!v) throw new Bad('That version was not found.', 404);
  if ((await one('SELECT count(*)::int AS n FROM hr_policy_versions WHERE policy_id=$1', [v.policy_id])).n < 2) throw new Bad('This is the only version. Delete the whole policy instead.');
  await q('DELETE FROM hr_policy_versions WHERE id=$1', [v.id]);
  if (v.is_current) await q(`UPDATE hr_policy_versions SET is_current=true WHERE id=(SELECT id FROM hr_policy_versions WHERE policy_id=$1 ORDER BY effective_date DESC, id DESC LIMIT 1)`, [v.policy_id]);
  await audit(req.user.id, 'hr_policy.delete_version', `hr_policy:${v.policy_id}`, { version: v.id });
  res.json({ ok: true });
}));

r.delete('/admin/policies/:id', admin, send(async (req, res) => {
  const p = await one('SELECT id, title FROM hr_policies WHERE id=$1', [pid(req)]);
  if (!p) throw new Bad('That policy was not found.', 404);
  await q('DELETE FROM hr_policies WHERE id=$1', [p.id]);
  await audit(req.user.id, 'hr_policy.delete', `hr_policy:${p.id}`, { title: p.title });
  res.json({ ok: true });
}));

// Download a version's original file (current one when no version is named).
r.get('/admin/policies/:id/file', admin, send(async (req, res) => {
  const vid = req.query.v ? int(req.query.v, 'Version', { min: 1 }) : null;
  const v = await one(`SELECT v.file_name, v.file_type, v.file_data, p.title FROM hr_policy_versions v JOIN hr_policies p ON p.id=v.policy_id
    WHERE v.policy_id=$1 AND (CASE WHEN $2::int IS NULL THEN v.is_current ELSE v.id=$2 END)`, [pid(req), vid]);
  if (!v) throw new Bad('That file was not found.', 404);
  await audit(req.user.id, 'hr_policy.download', `hr_policy:${req.params.id}`, { file: v.file_name });
  const nice = String(v.file_name).replace(/[^\w .,()&'-]+/g, '-').replace(/\.(docx?|pdf)$/i, '') + (v.file_type === 'pdf' ? '.pdf' : '.docx');
  res.set('Cache-Control', 'no-store');
  res.attachment(nice);
  res.type(v.file_type === 'pdf' ? 'application/pdf' : 'application/vnd.openxmlformats-officedocument.wordprocessingml.document');
  res.send(v.file_data);
}));

// Ledger on/off for all policies.
r.put('/admin/policies-settings', admin, send(async (req, res) => {
  const on = !!(req.body || {}).inLedger;
  await q(`INSERT INTO settings (key, value) VALUES ('hr_policies_in_ledger', $1) ON CONFLICT (key) DO UPDATE SET value=EXCLUDED.value`, [JSON.stringify(on)]);
  await audit(req.user.id, 'hr_policy.ledger', 'settings', { inLedger: on });
  res.json({ ok: true, inLedger: on });
}));

module.exports = { name, migrate, perms, router: r, ledgerItems, readUpload, FILE_MAX };
