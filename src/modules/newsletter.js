'use strict';
// The Rising Sun: CNB's employee newsletter (Eddie, Dec 16 2026).
// Each issue is a PDF made in Canva (12 to 32 half-letter pages, 25 to 90 MB). Phones can't open files that size
// comfortably, so when Marketing or an Administrator adds an issue, THEIR browser turns every page into a picture
// (pdf.js, served from our own server) and reads the page's words. The app stores:
//   - one large JPEG per page (about 1600 px wide, sharp enough to zoom) and a small one for the page grid,
//     on the app's disk (NEWS_DIR, or the Render disk at /var/data that the Video Library already uses), never in Postgres;
//   - each page's words in Postgres, so every issue is searchable and readable as plain text (phones, screen readers);
//   - optionally the original PDF, for anyone who wants to download or print it.
// Rules:
//   - Marketing and Administrators add, edit and publish issues (news.manage). No second approval (Eddie, Dec 14 2026:
//     admin/Marketing uploads go live without approval).
//   - Employees see published issues only. Drafts (still uploading, or unpublished) are visible to news.manage only.
//   - Pages can only be replaced while the issue is a draft.
const express = require('express');
const fs = require('fs');
const fsp = require('fs/promises');
const path = require('path');
const crypto = require('crypto');
const { q, one, many, audit } = require('../db');
const { Bad, str, int, isoDate } = require('../util');

const name = 'newsletter';
const MB = 1024 * 1024;
const PAGE_MAX = 8 * MB;          // one page picture
const CHUNK_MAX = 16 * MB;        // one piece of the original PDF
const PDF_MAX = 400 * MB;
const MAX_PAGES = 120;
const NEW_DAYS = 30;              // Home card shows a new issue this long

const RENDER_DISK = process.env.VIDEO_DISK_PATH || '/var/data';
function newsDir() {
  if (process.env.NEWS_DIR) return process.env.NEWS_DIR;
  if (process.env.NODE_ENV === 'production') {
    try { if (fs.statSync(RENDER_DISK).isDirectory()) return path.join(RENDER_DISK, 'newsletter'); } catch (e) { /* no disk */ }
    return null;
  }
  return path.join(require('os').tmpdir(), 'cc-newsletter');
}

async function migrate(pool) {
  await pool.query(`CREATE TABLE IF NOT EXISTS newsletter_issues (
    id serial PRIMARY KEY,
    title text NOT NULL,
    issue_date date NOT NULL,
    description text NOT NULL DEFAULT '',
    folder text NOT NULL,
    page_count int NOT NULL DEFAULT 0,
    page_w real,
    page_h real,
    complete boolean NOT NULL DEFAULT false,
    pdf_file text,
    pdf_bytes bigint,
    status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','published')),
    published_at timestamptz,
    created_by int REFERENCES employees(id) ON DELETE SET NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now())`);
  await pool.query(`CREATE INDEX IF NOT EXISTS newsletter_pub_idx ON newsletter_issues(issue_date DESC) WHERE status='published'`);
  await pool.query(`CREATE TABLE IF NOT EXISTS newsletter_pages (
    issue_id int NOT NULL REFERENCES newsletter_issues(id) ON DELETE CASCADE,
    page_no int NOT NULL,
    body text NOT NULL DEFAULT '',
    has_full boolean NOT NULL DEFAULT false,
    has_thumb boolean NOT NULL DEFAULT false,
    PRIMARY KEY (issue_id, page_no))`);
  await pool.query(`CREATE TABLE IF NOT EXISTS newsletter_reads (
    issue_id int NOT NULL REFERENCES newsletter_issues(id) ON DELETE CASCADE,
    employee_id int NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
    first_at timestamptz NOT NULL DEFAULT now(),
    last_at timestamptz NOT NULL DEFAULT now(),
    opens int NOT NULL DEFAULT 1,
    PRIMARY KEY (issue_id, employee_id))`);
}

// ---------- who can do what ----------
const canManage = u => !!u && (u.roles || []).some(x => x === 'admin' || x === 'mkt');
async function perms(user) { return canManage(user) ? ['news.manage'] : []; }
const signedIn = (req, res, next) => {
  if (!req.user) return res.status(401).json({ error: 'Please sign in.' });
  if (req.user.must_change) return res.status(403).json({ error: 'Please set a new password first.', mustChange: true });
  next();
};
const manage = (req, res, next) => signedIn(req, res, () => (canManage(req.user) ? next() : res.status(403).json({ error: 'Marketing and Administrators manage The Rising Sun.' })));

// ---------- titles from file names ----------
// "Rising Sun Fall 2026.pdf" -> Fall 2026 (Sep 1), "Rising Sun WinterSpring 2025" -> Winter/Spring 2025 (Feb 1),
// "Rising Sun November 2022" -> November 2022 (Nov 1). Marketing can change both before or after publishing.
const MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];
const SEASONS = { 'winter/spring': 2, winter: 1, spring: 3, summer: 6, fall: 9, autumn: 9, holiday: 12 };
function guessFromFileName(fileName) {
  let s = String(fileName || '').replace(/\.pdf$/i, '').replace(/[_]+/g, ' ');
  s = s.replace(/^\s*(the\s+)?rising\s*sun\s*[-:|]?\s*/i, '').replace(/\s+/g, ' ').trim();
  s = s.replace(/winter\s*\/?\s*-?\s*spring/i, 'Winter/Spring');
  const year = (s.match(/\b(19|20)\d{2}\b/) || [])[0];
  const lower = s.toLowerCase();
  let month = null;
  const m = MONTHS.findIndex(x => new RegExp('\\b' + x + '\\b').test(lower) || new RegExp('\\b' + x.slice(0, 3) + '\\b').test(lower));
  if (m >= 0) month = m + 1;
  else for (const [k, v] of Object.entries(SEASONS)) if (lower.includes(k)) { month = v; break; }
  const title = s ? s.replace(/\b[a-z]/g, c => c.toUpperCase()) : 'New Issue';
  const issue_date = year ? `${year}-${String(month || 1).padStart(2, '0')}-01` : null;
  return { title, issue_date };
}

// ---------- shaping ----------
const COLS = `i.id, i.title, to_char(i.issue_date,'YYYY-MM-DD') AS issue_date, i.description, i.folder, i.page_count, i.page_w, i.page_h, i.complete,
  i.pdf_file, i.pdf_bytes, i.status, i.published_at, i.created_by, i.created_at, i.updated_at`;
function shape(i, admin) {
  const v = new Date(i.updated_at).getTime();
  const out = {
    id: i.id, title: i.title, issue_date: i.issue_date, description: i.description, page_count: i.page_count,
    aspect: i.page_w && i.page_h ? Math.round((i.page_w / i.page_h) * 10000) / 10000 : 0.647,
    cover: i.page_count ? `/api/news/${i.id}/page/1.jpg?s=t&v=${v}` : null,
    cover_big: i.page_count ? `/api/news/${i.id}/page/1.jpg?v=${v}` : null,
    pdf: i.pdf_file ? `/api/news/${i.id}/pdf` : null, pdf_bytes: i.pdf_bytes ? Number(i.pdf_bytes) : null,
    published_at: i.published_at, v
  };
  if (admin) Object.assign(out, { status: i.status, complete: i.complete, created_by: i.created_by, created_at: i.created_at });
  return out;
}
async function getIssue(id, user) {
  const i = await one(`SELECT ${COLS} FROM newsletter_issues i WHERE i.id=$1`, [id]);
  if (!i || (i.status !== 'published' && !canManage(user))) throw new Bad('That issue was not found.', 404);
  return i;
}
const iid = req => int(req.params.id, 'Issue', { min: 1 });
const pageFile = (i, n, small) => {
  const dir = newsDir();
  return dir ? path.join(dir, path.basename(i.folder), `p${String(n).padStart(3, '0')}${small ? '-t' : ''}.jpg`) : null;
};

// A short piece of the page's words around the first match, for search results.
function snippet(text, term, width = 90) {
  const t = String(text || '').replace(/\s+/g, ' ').trim();
  const k = t.toLowerCase().indexOf(term.toLowerCase());
  if (k < 0) return t.slice(0, width * 2);
  const a = Math.max(0, k - width), b = Math.min(t.length, k + term.length + width);
  return (a > 0 ? '…' : '') + t.slice(a, b).trim() + (b < t.length ? '…' : '');
}

const r = express.Router();

// ---------- everyone signed in ----------
r.get('/news', signedIn, async (req, res) => {
  const rows = await many(`SELECT ${COLS} FROM newsletter_issues i WHERE i.status='published' ORDER BY i.issue_date DESC, i.id DESC LIMIT 200`);
  res.json({ issues: rows.map(i => shape(i)), canManage: canManage(req.user) });
});
r.get('/news/new', signedIn, async (req, res) => {
  const i = await one(`SELECT ${COLS} FROM newsletter_issues i WHERE i.status='published' AND i.published_at > now() - make_interval(days => $1)
    ORDER BY i.issue_date DESC, i.published_at DESC LIMIT 1`, [NEW_DAYS]);
  res.json({ issue: i ? shape(i) : null });
});
// Search the words of every published issue. Returns one line per matching page.
r.get('/news/search', signedIn, async (req, res) => {
  const term = String(req.query.q || '').trim().slice(0, 80);
  if (term.length < 2) return res.json({ q: term, hits: [] });
  const like = '%' + term.replace(/[\\%_]/g, m => '\\' + m) + '%';
  const rows = await many(`SELECT p.issue_id, p.page_no, p.body, i.title, to_char(i.issue_date,'YYYY-MM-DD') AS issue_date
    FROM newsletter_pages p JOIN newsletter_issues i ON i.id=p.issue_id
    WHERE i.status='published' AND p.body ILIKE $1 ORDER BY i.issue_date DESC, p.page_no LIMIT 60`, [like]);
  res.json({ q: term, hits: rows.map(x => ({ issue_id: x.issue_id, title: x.title, issue_date: x.issue_date, page: x.page_no, snippet: snippet(x.body, term) })) });
});
r.get('/news/:id', signedIn, async (req, res) => {
  const i = await getIssue(iid(req), req.user);
  const pages = await many('SELECT page_no, body FROM newsletter_pages WHERE issue_id=$1 AND page_no <= $2 ORDER BY page_no', [i.id, i.page_count]);
  const others = await many(`SELECT ${COLS} FROM newsletter_issues i WHERE i.status='published' AND i.id<>$1 ORDER BY i.issue_date DESC LIMIT 8`, [i.id]);
  res.json({ issue: shape(i, canManage(req.user)), text: pages.map(p => ({ n: p.page_no, text: p.body })), more: others.map(x => shape(x)), canManage: canManage(req.user) });
});
r.post('/news/:id/read', signedIn, async (req, res) => {
  const i = await getIssue(iid(req), req.user);
  if (i.status === 'published') {
    await q(`INSERT INTO newsletter_reads (issue_id, employee_id) VALUES ($1,$2)
      ON CONFLICT (issue_id, employee_id) DO UPDATE SET opens=newsletter_reads.opens+1, last_at=now()`, [i.id, req.user.id]);
  }
  res.json({ ok: true });
});
r.get('/news/:id/page/:n.jpg', signedIn, async (req, res, next) => {
  const i = await getIssue(iid(req), req.user);
  const n = int(req.params.n, 'Page', { min: 1, max: MAX_PAGES });
  const f = pageFile(i, n, req.query.s === 't');
  if (!f) return res.status(404).end();
  res.set('Cache-Control', 'private, max-age=604800');
  res.sendFile(f, { dotfiles: 'deny', headers: { 'Content-Type': 'image/jpeg' } }, err => { if (err && !res.headersSent) res.status(404).end(); else if (err) next(err); });
});
r.get('/news/:id/pdf', signedIn, async (req, res) => {
  const i = await getIssue(iid(req), req.user);
  const dir = newsDir();
  if (!i.pdf_file || !dir) return res.status(404).json({ error: 'There is no PDF for this issue.' });
  const nice = `The Rising Sun - ${i.title}.pdf`.replace(/[^\w .,()&'-]+/g, '-');
  res.set('Cache-Control', 'private, max-age=3600');
  res.download(path.join(dir, path.basename(i.folder), path.basename(i.pdf_file)), nice, { dotfiles: 'deny' }, err => { if (err && !res.headersSent) res.status(404).json({ error: 'The PDF is missing.' }); });
});

// ---------- Marketing and Administrators ----------
async function storageInfo() {
  const dir = newsDir();
  const out = { ready: !!dir };
  if (dir) {
    try { await fsp.mkdir(dir, { recursive: true }); const s = await fsp.statfs(dir); out.free = s.bavail * s.bsize; } catch (e) { out.ready = false; out.error = 'The newsletter folder could not be opened.'; }
  }
  return out;
}
r.get('/admin/news', manage, async (req, res) => {
  const rows = await many(`SELECT ${COLS}, (SELECT count(*)::int FROM newsletter_reads x WHERE x.issue_id=i.id) AS readers,
      (SELECT count(*)::int FROM newsletter_pages p WHERE p.issue_id=i.id AND p.has_full AND p.has_thumb) AS pages_in
    FROM newsletter_issues i ORDER BY i.issue_date DESC, i.id DESC`);
  res.json({ issues: rows.map(i => ({ ...shape(i, true), readers: i.readers, pages_in: i.pages_in })), storage: await storageInfo() });
});
r.get('/admin/news/guess', manage, (req, res) => res.json(guessFromFileName(req.query.file)));

function readFields(b, cur) {
  const set = {};
  if (b.title !== undefined || !cur) set.title = str(b.title, 'Title', { max: 80 });
  if (b.issue_date !== undefined || !cur) set.issue_date = isoDate(b.issue_date, 'Issue date');
  if (b.description !== undefined) set.description = str(b.description, 'Description', { max: 600, required: false }) || '';
  return set;
}
r.post('/admin/news', manage, async (req, res) => {
  const b = req.body || {};
  const set = readFields(b, null);
  const st = await storageInfo();
  if (!st.ready) throw new Bad('Newsletter storage is not set up. The app needs the Render disk at /var/data (the same one the Video Library uses).', 503);
  const dupe = await one('SELECT id, status FROM newsletter_issues WHERE lower(title)=lower($1)', [set.title]);
  if (dupe && b.allow_duplicate !== true) return res.status(409).json({ error: `"${set.title}" is already in The Rising Sun.`, existing: dupe.id, status: dupe.status });
  const folder = `issue-${crypto.randomBytes(8).toString('hex')}`;
  const row = await one(`INSERT INTO newsletter_issues (title, issue_date, description, folder, created_by) VALUES ($1,$2,$3,$4,$5) RETURNING id`,
    [set.title, set.issue_date, set.description || '', folder, req.user.id]);
  await fsp.mkdir(path.join(newsDir(), folder), { recursive: true });
  await audit(req.user.id, 'news.create', 'newsletter:' + row.id, { title: set.title });
  res.json({ ok: true, id: row.id });
});
r.patch('/admin/news/:id', manage, async (req, res) => {
  const i = await getIssue(iid(req), req.user);
  const set = readFields(req.body || {}, i);
  const keys = Object.keys(set);
  if (!keys.length) return res.json({ ok: true });
  await q(`UPDATE newsletter_issues SET ${keys.map((k, n) => `${k}=$${n + 2}`).join(', ')}, updated_at=now() WHERE id=$1`, [i.id, ...keys.map(k => set[k])]);
  await audit(req.user.id, 'news.edit', 'newsletter:' + i.id, { fields: keys });
  res.json({ ok: true });
});
const draftOnly = i => { if (i.status === 'published') throw new Bad('Unpublish the issue before replacing its pages.'); };
const isJpeg = b => b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff;
// One page picture: ?s=t for the small grid picture, otherwise the large reading picture.
r.put('/admin/news/:id/page/:n', manage, express.raw({ type: 'image/jpeg', limit: PAGE_MAX }), async (req, res) => {
  const i = await getIssue(iid(req), req.user);
  draftOnly(i);
  const n = int(req.params.n, 'Page', { min: 1, max: MAX_PAGES });
  const buf = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
  if (!isJpeg(buf)) throw new Bad('Each page must be sent as a JPEG picture.');
  const small = req.query.s === 't';
  const f = pageFile(i, n, small);
  await fsp.mkdir(path.dirname(f), { recursive: true });
  await fsp.writeFile(f + '.tmp', buf);
  await fsp.rename(f + '.tmp', f);
  await q(`INSERT INTO newsletter_pages (issue_id, page_no, ${small ? 'has_thumb' : 'has_full'}) VALUES ($1,$2,true)
    ON CONFLICT (issue_id, page_no) DO UPDATE SET ${small ? 'has_thumb' : 'has_full'}=true`, [i.id, n]);
  res.json({ ok: true });
});
// The words on each page (read in the browser from the PDF), for search and the text view.
r.put('/admin/news/:id/text', manage, async (req, res) => {
  const i = await getIssue(iid(req), req.user);
  draftOnly(i);
  const pages = Array.isArray(req.body?.pages) ? req.body.pages : [];
  if (pages.length > MAX_PAGES) throw new Bad('Too many pages.');
  for (const p of pages) {
    const n = int(p.n, 'Page', { min: 1, max: MAX_PAGES });
    const body = String(p.text || '').replace(/\u0000/g, '').slice(0, 40000);
    await q(`INSERT INTO newsletter_pages (issue_id, page_no, body) VALUES ($1,$2,$3)
      ON CONFLICT (issue_id, page_no) DO UPDATE SET body=EXCLUDED.body`, [i.id, n, body]);
  }
  res.json({ ok: true, pages: pages.length });
});
// All pages are in: record the page count and shape, and check nothing is missing.
r.post('/admin/news/:id/finish', manage, async (req, res) => {
  const i = await getIssue(iid(req), req.user);
  draftOnly(i);
  const b = req.body || {};
  const count = int(b.page_count, 'Page count', { min: 1, max: MAX_PAGES });
  const w = Number(b.page_w) || null, h = Number(b.page_h) || null;
  const have = await many('SELECT page_no FROM newsletter_pages WHERE issue_id=$1 AND has_full AND has_thumb AND page_no <= $2', [i.id, count]);
  const got = new Set(have.map(x => x.page_no));
  const missing = [];
  for (let n = 1; n <= count; n++) if (!got.has(n)) missing.push(n);
  if (missing.length) throw new Bad(`Pages still missing: ${missing.slice(0, 12).join(', ')}${missing.length > 12 ? '…' : ''}. Try adding the issue again.`);
  await q('DELETE FROM newsletter_pages WHERE issue_id=$1 AND page_no > $2', [i.id, count]);
  await q(`UPDATE newsletter_issues SET page_count=$2, page_w=$3, page_h=$4, complete=true, updated_at=now() WHERE id=$1`, [i.id, count, w, h]);
  await audit(req.user.id, 'news.pages', 'newsletter:' + i.id, { pages: count });
  res.json({ ok: true });
});

// The original PDF, in pieces (optional): for Download and printing.
const pdfPart = i => path.join(newsDir(), path.basename(i.folder), 'upload.part');
r.get('/admin/news/:id/pdf-status', manage, async (req, res) => {
  const i = await getIssue(iid(req), req.user);
  const st = newsDir() ? await fsp.stat(pdfPart(i)).catch(() => null) : null;
  res.json({ bytes: st ? st.size : 0 });
});
r.put('/admin/news/:id/pdf', manage, express.raw({ type: 'application/octet-stream', limit: CHUNK_MAX + 1024 }), async (req, res) => {
  const i = await getIssue(iid(req), req.user);
  if (!newsDir()) throw new Bad('Newsletter storage is not set up.', 503);
  const total = int(req.query.total, 'File size', { min: 1 });
  const offset = int(req.query.offset ?? 0, 'Offset', { min: 0 });
  if (total > PDF_MAX) throw new Bad(`That PDF is ${Math.round(total / MB)} MB; the limit is ${PDF_MAX / MB} MB. The pages are saved, so the issue still works without it.`, 413);
  const chunk = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
  if (!chunk.length) throw new Bad('That piece of the file was empty.');
  if (offset + chunk.length > total) throw new Bad('That piece goes past the end of the file.');
  if (offset === 0 && chunk.slice(0, 5).toString('latin1') !== '%PDF-') throw new Bad('That file is not a PDF.');
  const part = pdfPart(i);
  await fsp.mkdir(path.dirname(part), { recursive: true });
  const have = (await fsp.stat(part).catch(() => ({ size: 0 }))).size;
  if (offset === 0 && have) await fsp.truncate(part, 0);
  else if (offset !== have) return res.status(409).json({ error: 'The upload got out of step. Resuming.', bytes: have });
  await fsp.appendFile(part, chunk);
  const now = offset + chunk.length;
  if (now < total) return res.json({ ok: true, bytes: now, done: false });
  const fileName = `issue-${crypto.randomBytes(5).toString('hex')}.pdf`;
  await fsp.rename(part, path.join(path.dirname(part), fileName));
  if (i.pdf_file) await fsp.unlink(path.join(path.dirname(part), path.basename(i.pdf_file))).catch(() => {});
  await q('UPDATE newsletter_issues SET pdf_file=$2, pdf_bytes=$3, updated_at=now() WHERE id=$1', [i.id, fileName, total]);
  res.json({ ok: true, bytes: now, done: true });
});
r.delete('/admin/news/:id/pdf', manage, async (req, res) => {
  const i = await getIssue(iid(req), req.user);
  if (i.pdf_file && newsDir()) await fsp.unlink(path.join(newsDir(), path.basename(i.folder), path.basename(i.pdf_file))).catch(() => {});
  await q('UPDATE newsletter_issues SET pdf_file=NULL, pdf_bytes=NULL, updated_at=now() WHERE id=$1', [i.id]);
  res.json({ ok: true });
});

r.post('/admin/news/:id/publish', manage, async (req, res) => {
  const i = await getIssue(iid(req), req.user);
  if (i.status === 'published') throw new Bad('It is already published.');
  if (!i.complete || !i.page_count) throw new Bad('The pages are not all in yet. Add the issue again.');
  await q(`UPDATE newsletter_issues SET status='published', published_at=COALESCE(published_at, now()), updated_at=now() WHERE id=$1`, [i.id]);
  await audit(req.user.id, 'news.publish', 'newsletter:' + i.id, { title: i.title });
  res.json({ ok: true, status: 'published' });
});
r.post('/admin/news/:id/unpublish', manage, async (req, res) => {
  const i = await getIssue(iid(req), req.user);
  if (i.status !== 'published') throw new Bad('It is not published.');
  await q(`UPDATE newsletter_issues SET status='draft', updated_at=now() WHERE id=$1`, [i.id]);
  await audit(req.user.id, 'news.unpublish', 'newsletter:' + i.id, {});
  res.json({ ok: true });
});
r.delete('/admin/news/:id', manage, async (req, res) => {
  const i = await getIssue(iid(req), req.user);
  await q('DELETE FROM newsletter_issues WHERE id=$1', [i.id]);
  const dir = newsDir();
  if (dir) await fsp.rm(path.join(dir, path.basename(i.folder)), { recursive: true, force: true }).catch(() => {});
  await audit(req.user.id, 'news.delete', 'newsletter:' + i.id, { title: i.title });
  res.json({ ok: true });
});

module.exports = { name, migrate, router: r, perms, guessFromFileName, snippet, newsDir };
