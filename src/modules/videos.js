'use strict';
// Video Library (Eddie, Dec 14 2026). Two collections to start:
//   Beyond the Bank   CNB's video series
//   CNB Videos        everything else made through the year (event recaps, celebrations, messages)
// Eddie chose "Stored in our own app": uploaded video files live on a disk attached to the web service
// (VIDEO_DIR, e.g. a Render persistent disk mounted at /var/data/videos), never in Postgres. The app streams them
// to signed-in employees with HTTP range requests, so phones can seek without downloading the whole file.
// A video can also point at a Vimeo or YouTube link instead, so hosting can change later without redoing the library.
//
// Rules:
//   - Marketing and Administrators add and edit videos (videos.manage). New videos are drafts.
//   - "Send for approval" needs a title, something to play, and captions (an uploaded caption file, captions turned on
//     at Vimeo/YouTube, or "no spoken words"). Accessibility: captions are required before anyone can approve.
//   - Someone else with videos.manage approves; nobody approves their own video. Approved = published to everyone.
//   - Market is optional: blank means all of CNB. Employees see every published video and can filter by market.
const express = require('express');
const fs = require('fs');
const fsp = require('fs/promises');
const path = require('path');
const crypto = require('crypto');
const { q, one, many, tx, audit } = require('../db');
const { Bad, str, int, isoDate } = require('../util');

const name = 'videos';
const MB = 1024 * 1024;
const CHUNK_MAX = 16 * MB;
const maxBytes = () => (Number(process.env.VIDEO_MAX_MB) || 1500) * MB;
// Where uploaded files go. Production uses VIDEO_DIR, or the Render persistent disk at /var/data when it is mounted
// (so a missed environment variable doesn't turn uploads off). Local runs and tests fall back to a temp folder.
const RENDER_DISK = process.env.VIDEO_DISK_PATH || '/var/data';
function videoDir() {
  if (process.env.VIDEO_DIR) return process.env.VIDEO_DIR;
  if (process.env.NODE_ENV === 'production') {
    try { if (fs.statSync(RENDER_DISK).isDirectory()) return path.join(RENDER_DISK, 'videos'); } catch (e) { /* no disk */ }
    return null;
  }
  return path.join(require('os').tmpdir(), 'cc-videos');
}

const COLLECTIONS = [
  ['beyond-the-bank', 'Beyond the Bank', 'Our own series about the people, places and causes behind Community National Bank.', 1],
  ['cnb-videos', 'CNB Videos', 'Event recaps, celebrations and messages from throughout the year.', 2]
];

async function migrate(pool) {
  await pool.query(`CREATE TABLE IF NOT EXISTS video_collections (
    id serial PRIMARY KEY,
    slug text UNIQUE NOT NULL,
    name text NOT NULL,
    blurb text NOT NULL DEFAULT '',
    sort int NOT NULL DEFAULT 0,
    active boolean NOT NULL DEFAULT true)`);
  for (const [slug, nm, blurb, sort] of COLLECTIONS) {
    await pool.query(`INSERT INTO video_collections (slug, name, blurb, sort) VALUES ($1,$2,$3,$4) ON CONFLICT (slug) DO NOTHING`, [slug, nm, blurb, sort]);
  }
  await pool.query(`CREATE TABLE IF NOT EXISTS videos (
    id serial PRIMARY KEY,
    collection_id int NOT NULL REFERENCES video_collections(id),
    title text NOT NULL,
    description text NOT NULL DEFAULT '',
    event_date date,
    market_id int REFERENCES markets(id),
    kind text NOT NULL DEFAULT 'file' CHECK (kind IN ('file','vimeo','youtube')),
    ext_id text,
    ext_hash text,
    file_name text,
    file_bytes bigint,
    duration_sec int,
    width int,
    height int,
    thumb_jpg bytea,
    no_speech boolean NOT NULL DEFAULT false,
    host_captions boolean NOT NULL DEFAULT false,
    status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','pending','published')),
    review_note text,
    submitted_by int REFERENCES employees(id) ON DELETE SET NULL,
    submitted_at timestamptz,
    approved_by int REFERENCES employees(id) ON DELETE SET NULL,
    approved_at timestamptz,
    published_at timestamptz,
    created_by int REFERENCES employees(id) ON DELETE SET NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now())`);
  await pool.query(`CREATE INDEX IF NOT EXISTS videos_pub_idx ON videos(collection_id, published_at DESC) WHERE status='published'`);
  await pool.query(`CREATE TABLE IF NOT EXISTS video_captions (
    id serial PRIMARY KEY,
    video_id int NOT NULL REFERENCES videos(id) ON DELETE CASCADE,
    lang text NOT NULL DEFAULT 'en',
    label text NOT NULL DEFAULT 'English',
    vtt text NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    UNIQUE (video_id, lang))`);
  await pool.query(`CREATE TABLE IF NOT EXISTS video_views (
    video_id int NOT NULL REFERENCES videos(id) ON DELETE CASCADE,
    employee_id int NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
    first_at timestamptz NOT NULL DEFAULT now(),
    last_at timestamptz NOT NULL DEFAULT now(),
    plays int NOT NULL DEFAULT 1,
    PRIMARY KEY (video_id, employee_id))`);
}

// ---------- who can do what ----------
const canManage = u => !!u && (u.roles || []).some(x => x === 'admin' || x === 'mkt');
async function perms(user) { return canManage(user) ? ['videos.manage'] : []; }
const signedIn = (req, res, next) => {
  if (!req.user) return res.status(401).json({ error: 'Please sign in.' });
  if (req.user.must_change) return res.status(403).json({ error: 'Please set a new password first.', mustChange: true });
  next();
};
const manage = (req, res, next) => signedIn(req, res, () => (canManage(req.user) ? next() : res.status(403).json({ error: 'Marketing and Administrators manage the video library.' })));

// ---------- links ----------
// Vimeo: vimeo.com/123456789, vimeo.com/123456789/abcdef1234 (unlisted hash), player.vimeo.com/video/123?h=abc
// YouTube: youtu.be/ID, youtube.com/watch?v=ID, youtube.com/shorts/ID, youtube.com/embed/ID
function parseLink(raw) {
  const s = String(raw || '').trim();
  if (!s) throw new Bad('Paste the Vimeo or YouTube link.');
  let u;
  try { u = new URL(/^https?:\/\//i.test(s) ? s : 'https://' + s); } catch { throw new Bad("That doesn't look like a link."); }
  const host = u.hostname.replace(/^www\./, '').toLowerCase();
  const parts = u.pathname.split('/').filter(Boolean);
  if (host === 'vimeo.com' || host === 'player.vimeo.com') {
    const i = parts.findIndex(p => /^\d{5,12}$/.test(p));
    if (i < 0) throw new Bad("That Vimeo link doesn't include a video number.");
    const h = u.searchParams.get('h') || (parts[i + 1] && /^[a-f0-9]{6,20}$/i.test(parts[i + 1]) ? parts[i + 1] : null);
    return { kind: 'vimeo', ext_id: parts[i], ext_hash: h };
  }
  const YT = /^[A-Za-z0-9_-]{11}$/;
  if (host === 'youtu.be' && YT.test(parts[0] || '')) return { kind: 'youtube', ext_id: parts[0], ext_hash: null };
  if (['youtube.com', 'm.youtube.com', 'youtube-nocookie.com'].includes(host)) {
    const v = u.searchParams.get('v') || (['shorts', 'embed', 'live'].includes(parts[0]) ? parts[1] : null);
    if (v && YT.test(v)) return { kind: 'youtube', ext_id: v, ext_hash: null };
  }
  throw new Bad('Use a Vimeo or YouTube link, or upload the video file.');
}
const linkOf = v => (v.kind === 'vimeo' ? `https://vimeo.com/${v.ext_id}${v.ext_hash ? '/' + v.ext_hash : ''}` : v.kind === 'youtube' ? `https://youtu.be/${v.ext_id}` : null);
const embedOf = v => (v.kind === 'vimeo' ? `https://player.vimeo.com/video/${encodeURIComponent(v.ext_id)}?${v.ext_hash ? 'h=' + encodeURIComponent(v.ext_hash) + '&' : ''}dnt=1&title=0&byline=0&portrait=0`
  : v.kind === 'youtube' ? `https://www.youtube-nocookie.com/embed/${encodeURIComponent(v.ext_id)}?rel=0&modestbranding=1&cc_load_policy=1` : null);

// ---------- captions ----------
// Accepts WebVTT, or SubRip (.srt) which is converted. Returns clean WebVTT text.
function toVtt(raw) {
  let s = String(raw || '').replace(/^﻿/, '').replace(/\r\n?/g, '\n').trim();
  if (!s) throw new Bad('The caption file is empty.');
  if (!/^WEBVTT/.test(s)) {
    if (!/\d{2}:\d{2}:\d{2},\d{3}\s*-->/.test(s)) throw new Bad('Use a WebVTT (.vtt) or SubRip (.srt) caption file.');
    s = 'WEBVTT\n\n' + s.replace(/(\d{2}:\d{2}:\d{2}),(\d{3})/g, '$1.$2');
  }
  if (!/-->/.test(s)) throw new Bad('That caption file has no timed lines.');
  return s + '\n';
}
// Plain transcript lines from WebVTT, for the "Read the transcript" panel.
function transcript(vtt) {
  const out = [];
  for (const block of String(vtt).split(/\n{2,}/)) {
    const lines = block.split('\n');
    const t = lines.findIndex(l => l.includes('-->'));
    if (t < 0) continue;
    const start = lines[t].split('-->')[0].trim().replace(/\.\d+$/, '').replace(/^00:/, '');
    const text = lines.slice(t + 1).join(' ').replace(/<[^>]+>/g, '').trim();
    if (text && (!out.length || out[out.length - 1].text !== text)) out.push({ at: start, text });
  }
  return out;
}

// ---------- shaping ----------
const COLS = `v.id, v.collection_id, c.slug AS collection, c.name AS collection_name, v.title, v.description, to_char(v.event_date,'YYYY-MM-DD') AS event_date,
  v.market_id, m.name AS market, v.kind, v.ext_id, v.ext_hash, v.file_bytes, v.duration_sec, v.width, v.height, v.thumb_jpg IS NOT NULL AS has_thumb,
  v.no_speech, v.host_captions, v.status, v.review_note, v.submitted_by, v.submitted_at, v.approved_at, v.published_at, v.created_by, v.updated_at,
  (v.kind <> 'file' OR v.file_name IS NOT NULL) AS playable,
  (SELECT count(*)::int FROM video_captions vc WHERE vc.video_id=v.id) AS captions`;
const FROM = `FROM videos v JOIN video_collections c ON c.id=v.collection_id LEFT JOIN markets m ON m.id=v.market_id`;
function shape(v, admin) {
  const out = {
    id: v.id, collection: v.collection, collection_name: v.collection_name, title: v.title, description: v.description, event_date: v.event_date,
    market: v.market || null, market_id: v.market_id, kind: v.kind, duration_sec: v.duration_sec, width: v.width, height: v.height,
    thumb: v.has_thumb ? `/api/videos/${v.id}/thumb.jpg?v=${new Date(v.updated_at).getTime()}` : v.kind === 'youtube' ? `https://i.ytimg.com/vi/${v.ext_id}/hqdefault.jpg` : null,
    src: v.kind === 'file' && v.playable ? `/api/videos/${v.id}/stream` : null, embed: embedOf(v), captions: v.captions, published_at: v.published_at
  };
  if (admin) Object.assign(out, { status: v.status, link: linkOf(v), file_bytes: v.file_bytes ? Number(v.file_bytes) : null, playable: v.playable, no_speech: v.no_speech,
    host_captions: v.host_captions, review_note: v.review_note, submitted_by: v.submitted_by, submitted_at: v.submitted_at, created_by: v.created_by, collection_id: v.collection_id });
  return out;
}
async function getVideo(id, user) {
  const v = await one(`SELECT ${COLS} ${FROM} WHERE v.id=$1`, [id]);
  if (!v || (v.status !== 'published' && !canManage(user))) throw new Bad('That video was not found.', 404);
  return v;
}
const vid = req => int(req.params.id, 'id', { min: 1 });

const r = express.Router();

// ---------- everyone signed in ----------
r.get('/videos', signedIn, async (req, res) => {
  const cols = await many(`SELECT c.slug, c.name, c.blurb, (SELECT count(*)::int FROM videos v WHERE v.collection_id=c.id AND v.status='published') AS count
    FROM video_collections c WHERE c.active ORDER BY c.sort, c.id`);
  const args = []; const where = [`v.status='published'`];
  if (req.query.collection) { args.push(String(req.query.collection)); where.push(`c.slug=$${args.length}`); }
  if (req.query.market) { args.push(int(req.query.market, 'Market', { min: 1 })); where.push(`(v.market_id=$${args.length} OR v.market_id IS NULL)`); }
  const rows = await many(`SELECT ${COLS} ${FROM} WHERE ${where.join(' AND ')} ORDER BY COALESCE(v.event_date, v.published_at::date) DESC, v.id DESC LIMIT 300`, args);
  res.json({ collections: cols, videos: rows.map(v => shape(v)), canManage: canManage(req.user) });
});
// Newest published videos (Home card): published in the last 21 days.
r.get('/videos/new', signedIn, async (req, res) => {
  const rows = await many(`SELECT ${COLS} ${FROM} WHERE v.status='published' AND v.published_at > now() - interval '21 days' ORDER BY v.published_at DESC LIMIT 3`);
  res.json({ videos: rows.map(v => shape(v)) });
});
r.get('/videos/:id', signedIn, async (req, res) => {
  const v = await getVideo(vid(req), req.user);
  const caps = await many(`SELECT id, lang, label, vtt FROM video_captions WHERE video_id=$1 ORDER BY lang='en' DESC, id`, [v.id]);
  const more = await many(`SELECT ${COLS} ${FROM} WHERE v.status='published' AND v.collection_id=$1 AND v.id<>$2 ORDER BY COALESCE(v.event_date, v.published_at::date) DESC LIMIT 6`, [v.collection_id, v.id]);
  res.json({
    video: shape(v, canManage(req.user)),
    tracks: caps.map(c => ({ id: c.id, lang: c.lang, label: c.label, src: `/api/videos/${v.id}/captions/${c.id}.vtt` })),
    transcript: caps.length ? transcript(caps[0].vtt) : [],
    more: more.map(x => shape(x))
  });
});
r.post('/videos/:id/view', signedIn, async (req, res) => {
  const v = await getVideo(vid(req), req.user);
  if (v.status === 'published') {
    await q(`INSERT INTO video_views (video_id, employee_id) VALUES ($1,$2)
      ON CONFLICT (video_id, employee_id) DO UPDATE SET plays=video_views.plays+1, last_at=now()`, [v.id, req.user.id]);
  }
  res.json({ ok: true });
});
r.get('/videos/:id/thumb.jpg', signedIn, async (req, res) => {
  const v = await getVideo(vid(req), req.user);
  const t = await one('SELECT thumb_jpg FROM videos WHERE id=$1', [v.id]);
  if (!t || !t.thumb_jpg) return res.status(404).end();
  res.set('Cache-Control', 'private, max-age=86400').type('image/jpeg').send(t.thumb_jpg);
});
r.get('/videos/:id/captions/:cid.vtt', signedIn, async (req, res) => {
  const v = await getVideo(vid(req), req.user);
  const c = await one('SELECT vtt FROM video_captions WHERE id=$1 AND video_id=$2', [int(req.params.cid, 'Caption', { min: 1 }), v.id]);
  if (!c) return res.status(404).end();
  res.set('Cache-Control', 'private, max-age=3600').type('text/vtt').send(c.vtt);
});
// The video itself, from the app's own disk. Express answers Range requests, so phones can seek and stream.
r.get('/videos/:id/stream', signedIn, async (req, res, next) => {
  const v = await getVideo(vid(req), req.user);
  const f = await one('SELECT file_name FROM videos WHERE id=$1', [v.id]);
  const dir = videoDir();
  if (v.kind !== 'file' || !f.file_name || !dir) return res.status(404).json({ error: 'This video has no file.' });
  res.set('Cache-Control', 'private, max-age=3600');
  res.sendFile(path.join(dir, f.file_name), { acceptRanges: true, dotfiles: 'deny', headers: { 'Content-Type': 'video/mp4' } }, err => {
    if (err && !res.headersSent) next(err.code === 'ENOENT' ? new Bad('The video file is missing. Ask Marketing to upload it again.', 404) : err);
  });
});

// ---------- Marketing and Administrators ----------
async function storageInfo() {
  const dir = videoDir();
  const used = (await one(`SELECT COALESCE(sum(file_bytes),0)::bigint AS b, count(*) FILTER (WHERE file_name IS NOT NULL)::int AS n FROM videos`));
  const out = { ready: !!dir, used: Number(used.b), files: used.n, maxBytes: maxBytes() };
  if (dir) {
    try { await fsp.mkdir(dir, { recursive: true }); const s = await fsp.statfs(dir); out.free = s.bavail * s.bsize; out.size = s.blocks * s.bsize; } catch (e) { out.ready = false; out.error = 'The video folder could not be opened.'; }
  }
  return out;
}
r.get('/admin/videos', manage, async (req, res) => {
  const rows = await many(`SELECT ${COLS}, (SELECT count(*)::int FROM video_views w WHERE w.video_id=v.id) AS viewers,
      COALESCE(e.first_name||' '||e.last_name,'') AS submitted_name ${FROM} LEFT JOIN employees e ON e.id=v.submitted_by
    ORDER BY CASE v.status WHEN 'pending' THEN 0 WHEN 'draft' THEN 1 ELSE 2 END, v.updated_at DESC`);
  const cols = await many(`SELECT id, slug, name FROM video_collections WHERE active ORDER BY sort, id`);
  res.json({ videos: rows.map(v => ({ ...shape(v, true), viewers: v.viewers, submitted_name: v.submitted_name })), collections: cols, storage: await storageInfo(), me: req.user.id });
});
r.get('/admin/videos/:id', manage, async (req, res) => {
  const v = await getVideo(vid(req), req.user);
  const caps = await many(`SELECT id, lang, label, length(vtt) AS bytes FROM video_captions WHERE video_id=$1 ORDER BY id`, [v.id]);
  const cols = await many(`SELECT id, slug, name FROM video_collections WHERE active ORDER BY sort, id`);
  const viewers = (await one('SELECT count(*)::int n, COALESCE(sum(plays),0)::int p FROM video_views WHERE video_id=$1', [v.id]));
  res.json({ video: shape(v, true), captions: caps, collections: cols, viewers: viewers.n, plays: viewers.p, storage: await storageInfo(), me: req.user.id });
});

async function readFields(b, cur) {
  const set = {};
  if (b.collection !== undefined || !cur) {
    const c = await one('SELECT id FROM video_collections WHERE (slug=$1 OR id::text=$1) AND active', [String(b.collection ?? '')]);
    if (!c) throw new Bad('Pick a collection: Beyond the Bank or CNB Videos.');
    set.collection_id = c.id;
  }
  if (b.title !== undefined || !cur) set.title = str(b.title, 'Title', { max: 140 });
  if (b.description !== undefined) set.description = str(b.description, 'Description', { max: 2000, required: false }) || '';
  if (b.event_date !== undefined) set.event_date = isoDate(b.event_date, 'Date', { required: false }) || null;
  if (b.market_id !== undefined) set.market_id = b.market_id === '' || b.market_id === null ? null : int(b.market_id, 'Market', { min: 1 });
  if (b.no_speech !== undefined) set.no_speech = b.no_speech === true;
  if (b.host_captions !== undefined) set.host_captions = b.host_captions === true;
  if (b.link !== undefined && String(b.link || '').trim()) Object.assign(set, parseLink(b.link));
  if (b.duration_sec !== undefined) set.duration_sec = b.duration_sec === null ? null : int(Math.round(Number(b.duration_sec) || 0), 'Length', { min: 0, max: 86400 });
  if (b.width !== undefined) set.width = int(b.width || 0, 'Width', { min: 0, max: 8000 }) || null;
  if (b.height !== undefined) set.height = int(b.height || 0, 'Height', { min: 0, max: 8000 }) || null;
  return set;
}
r.post('/admin/videos', manage, async (req, res) => {
  const set = await readFields(req.body || {}, null);
  if (!set.kind) set.kind = 'file';
  const keys = Object.keys(set);
  const row = await one(`INSERT INTO videos (${keys.join(',')}, created_by) VALUES (${keys.map((k, i) => '$' + (i + 1)).join(',')}, $${keys.length + 1}) RETURNING id`,
    [...keys.map(k => set[k]), req.user.id]);
  await audit(req.user.id, 'video.create', 'videos:' + row.id, { title: set.title, kind: set.kind });
  res.json({ ok: true, id: row.id });
});
r.patch('/admin/videos/:id', manage, async (req, res) => {
  const v = await getVideo(vid(req), req.user);
  const b = req.body || {};
  const set = await readFields(b, v);
  // Switching to a link drops an uploaded file; switching to "upload" keeps the link until a file arrives.
  if (b.kind === 'file' && v.kind !== 'file') Object.assign(set, { kind: 'file', ext_id: null, ext_hash: null });
  if ((set.kind && set.kind !== v.kind) || set.ext_id) {
    if (v.status === 'published') throw new Bad('Unpublish the video before changing what plays.');
  }
  let old = null;
  if (set.kind && set.kind !== 'file' && v.kind === 'file') { old = (await one('SELECT file_name FROM videos WHERE id=$1', [v.id])).file_name; set.file_name = null; set.file_bytes = null; }
  const keys = Object.keys(set);
  if (!keys.length) return res.json({ ok: true });
  await q(`UPDATE videos SET ${keys.map((k, i) => `${k}=$${i + 2}`).join(', ')}, updated_at=now() WHERE id=$1`, [v.id, ...keys.map(k => set[k])]);
  if (old) await removeFile(old);
  await audit(req.user.id, 'video.edit', 'videos:' + v.id, { fields: keys });
  res.json({ ok: true });
});
async function removeFile(fileName) {
  const dir = videoDir();
  if (!dir || !fileName) return;
  await fsp.unlink(path.join(dir, path.basename(fileName))).catch(() => {});
}
r.delete('/admin/videos/:id', manage, async (req, res) => {
  const v = await getVideo(vid(req), req.user);
  const f = await one('DELETE FROM videos WHERE id=$1 RETURNING file_name', [v.id]);
  await removeFile(f.file_name);
  await removeFile(`upload-${v.id}.part`);
  await audit(req.user.id, 'video.delete', 'videos:' + v.id, { title: v.title });
  res.json({ ok: true });
});

// Upload in pieces (up to 16 MB each), straight to the app's disk. A dropped connection resumes from /upload-status.
const MAGIC = buf => buf.length >= 12 && (buf.slice(4, 8).toString('latin1') === 'ftyp');
r.get('/admin/videos/:id/upload-status', manage, async (req, res) => {
  const v = await getVideo(vid(req), req.user);
  const dir = videoDir();
  if (!dir) return res.json({ bytes: 0, ready: false });
  const st = await fsp.stat(path.join(dir, `upload-${v.id}.part`)).catch(() => null);
  res.json({ bytes: st ? st.size : 0, ready: true });
});
r.put('/admin/videos/:id/upload', manage, express.raw({ type: 'application/octet-stream', limit: CHUNK_MAX + 1024 }), async (req, res) => {
  const v = await getVideo(vid(req), req.user);
  if (v.status === 'published') throw new Bad('Unpublish the video before replacing its file.');
  const dir = videoDir();
  if (!dir) throw new Bad('Video storage is not set up yet. An Administrator needs to add a disk in Render and set VIDEO_DIR (see docs/video-library.md).', 503);
  const total = int(req.query.total, 'File size', { min: 1 });
  const offset = int(req.query.offset ?? 0, 'Offset', { min: 0 });
  if (total > maxBytes()) throw new Bad(`That file is ${Math.round(total / MB)} MB. The limit is ${Math.round(maxBytes() / MB)} MB: export it as a 1080p or 720p MP4 (H.264) and try again.`, 413);
  const chunk = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
  if (!chunk.length) throw new Bad('That piece of the file was empty.');
  if (offset + chunk.length > total) throw new Bad('That piece goes past the end of the file.');
  await fsp.mkdir(dir, { recursive: true });
  const part = path.join(dir, `upload-${v.id}.part`);
  const have = (await fsp.stat(part).catch(() => ({ size: 0 }))).size;
  if (offset === 0 && have) await fsp.truncate(part, 0);
  else if (offset !== have) return res.status(409).json({ error: 'The upload got out of step. Resuming.', bytes: have });
  if (offset === 0 && !MAGIC(chunk)) throw new Bad('That file is not an MP4 or MOV video. Export it as an MP4 (H.264) and try again.');
  if (offset === 0) {
    const st = await storageInfo();
    if (st.free !== undefined && st.free < total + 200 * MB) throw new Bad('The video disk is almost full. Delete old videos or make the disk bigger in Render.', 507);
  }
  await fsp.appendFile(part, chunk);
  const now = offset + chunk.length;
  if (now < total) return res.json({ ok: true, bytes: now, done: false });
  const fileName = `video-${v.id}-${crypto.randomBytes(6).toString('hex')}.mp4`;
  await fsp.rename(part, path.join(dir, fileName));
  const old = await one('SELECT file_name FROM videos WHERE id=$1', [v.id]);
  await q(`UPDATE videos SET kind='file', ext_id=NULL, ext_hash=NULL, file_name=$2, file_bytes=$3, updated_at=now() WHERE id=$1`, [v.id, fileName, total]);
  if (old.file_name && old.file_name !== fileName) await removeFile(old.file_name);
  await audit(req.user.id, 'video.upload', 'videos:' + v.id, { bytes: total });
  res.json({ ok: true, bytes: now, done: true });
});

// Thumbnail: a JPEG, usually a frame the browser grabbed from the video, or a picture Marketing picks.
r.put('/admin/videos/:id/thumb', manage, async (req, res) => {
  const v = await getVideo(vid(req), req.user);
  if (req.body?.remove === true) { await q('UPDATE videos SET thumb_jpg=NULL, updated_at=now() WHERE id=$1', [v.id]); return res.json({ ok: true }); }
  const buf = Buffer.from(String(req.body?.jpg || ''), 'base64');
  if (!(buf.length > 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff)) throw new Bad('The thumbnail must be a JPEG.');
  if (buf.length > 600 * 1024) throw new Bad('The thumbnail is too large.');
  await q('UPDATE videos SET thumb_jpg=$2, updated_at=now() WHERE id=$1', [v.id, buf]);
  res.json({ ok: true });
});

r.post('/admin/videos/:id/captions', manage, async (req, res) => {
  const v = await getVideo(vid(req), req.user);
  const b = req.body || {};
  const text = String(b.text || '');
  if (text.length > 600 * 1024) throw new Bad('That caption file is too large.');
  const vtt = toVtt(text);
  const lang = /^[a-z]{2}(-[A-Z]{2})?$/.test(b.lang || '') ? b.lang : 'en';
  const label = str(b.label || (lang.startsWith('es') ? 'Español' : 'English'), 'Label', { max: 40 });
  await q(`INSERT INTO video_captions (video_id, lang, label, vtt) VALUES ($1,$2,$3,$4)
    ON CONFLICT (video_id, lang) DO UPDATE SET label=EXCLUDED.label, vtt=EXCLUDED.vtt, created_at=now()`, [v.id, lang, label, vtt]);
  await q('UPDATE videos SET updated_at=now() WHERE id=$1', [v.id]);
  await audit(req.user.id, 'video.captions', 'videos:' + v.id, { lang });
  res.json({ ok: true, lines: transcript(vtt).length });
});
r.delete('/admin/videos/:id/captions/:cid', manage, async (req, res) => {
  const v = await getVideo(vid(req), req.user);
  if (v.status === 'published' && !v.no_speech && !v.host_captions && v.captions <= 1) throw new Bad('A published video needs captions. Upload the new caption file first, or unpublish.');
  await q('DELETE FROM video_captions WHERE id=$1 AND video_id=$2', [int(req.params.cid, 'Caption', { min: 1 }), v.id]);
  res.json({ ok: true });
});

// ---------- approval ----------
function readyProblems(v) {
  const p = [];
  if (!v.playable) p.push(v.kind === 'file' ? 'Upload the video file.' : 'Add the video link.');
  const hasCaps = v.captions > 0 || v.no_speech || (v.kind !== 'file' && v.host_captions);
  if (!hasCaps) p.push(v.kind === 'file' ? 'Add a caption file (.vtt or .srt), or check "No spoken words".' : `Add a caption file, turn captions on at ${v.kind === 'vimeo' ? 'Vimeo' : 'YouTube'} and check the box, or check "No spoken words".`);
  return p;
}
r.post('/admin/videos/:id/submit', manage, async (req, res) => {
  const v = await getVideo(vid(req), req.user);
  if (v.status !== 'draft') throw new Bad(v.status === 'pending' ? 'It is already waiting for approval.' : 'It is already published.');
  const p = readyProblems(v);
  if (p.length) throw new Bad(p.join(' '));
  await q(`UPDATE videos SET status='pending', submitted_by=$2, submitted_at=now(), review_note=NULL, updated_at=now() WHERE id=$1`, [v.id, req.user.id]);
  await audit(req.user.id, 'video.submit', 'videos:' + v.id, {});
  // Let the other people who can approve know (their bell inbox and phone, if notifications are on).
  try {
    const ids = (await many(`SELECT id FROM employees WHERE active AND id<>$1 AND roles && ARRAY['admin','mkt']::text[]`, [req.user.id])).map(x => x.id);
    if (ids.length) await require('../push').sendTo(ids, { title: 'Video waiting for approval', body: v.title, url: `/#/admin/videos/${v.id}`, tag: `video-${v.id}` });
  } catch (e) { /* notifications are best effort */ }
  res.json({ ok: true });
});
r.post('/admin/videos/:id/decide', manage, async (req, res) => {
  const v = await getVideo(vid(req), req.user);
  if (v.status !== 'pending') throw new Bad('This video is not waiting for approval.');
  if (v.submitted_by === req.user.id || (!v.submitted_by && v.created_by === req.user.id)) throw new Bad('Someone else needs to approve a video you sent.', 403);
  const approve = req.body?.approve === true;
  if (approve) {
    const p = readyProblems(v);
    if (p.length) throw new Bad(p.join(' '));
    await q(`UPDATE videos SET status='published', approved_by=$2, approved_at=now(), published_at=COALESCE(published_at, now()), updated_at=now() WHERE id=$1`, [v.id, req.user.id]);
  } else {
    const note = str(req.body?.note, 'What needs to change', { max: 600 });
    await q(`UPDATE videos SET status='draft', review_note=$2, updated_at=now() WHERE id=$1`, [v.id, note]);
  }
  await audit(req.user.id, approve ? 'video.approve' : 'video.sendback', 'videos:' + v.id, {});
  if (v.submitted_by) {
    try { await require('../push').sendTo([v.submitted_by], { title: approve ? 'Your video is published' : 'Your video needs a change', body: v.title, url: approve ? `/#/videos/${v.id}` : `/#/admin/videos/${v.id}`, tag: `video-${v.id}` }); } catch (e) { /* best effort */ }
  }
  res.json({ ok: true, status: approve ? 'published' : 'draft' });
});
r.post('/admin/videos/:id/unpublish', manage, async (req, res) => {
  const v = await getVideo(vid(req), req.user);
  if (v.status !== 'published') throw new Bad('It is not published.');
  await q(`UPDATE videos SET status='draft', updated_at=now() WHERE id=$1`, [v.id]);
  await audit(req.user.id, 'video.unpublish', 'videos:' + v.id, {});
  res.json({ ok: true });
});

module.exports = { name, migrate, router: r, perms, parseLink, toVtt, transcript, videoDir };
