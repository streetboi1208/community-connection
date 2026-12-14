'use strict';
// Live Photo Gallery (Eddie, Dec 13 2026). Two sources, one list:
//   - built-in albums from gallery/2026/albums.json, if that folder exists (removed Dec 14 2026; none now)
//   - albums Marketing uploads and publishes under Admin Desk > Event photos (photos / photo_albums tables)
// Photos are only served to signed-in people.
const fs = require('fs');
const path = require('path');
const { many, one, tx } = require('./db');

const GDIR = path.join(__dirname, '..', 'gallery', '2026');
let built = null;
function builtIn() {
  if (built) return built;
  try { built = JSON.parse(fs.readFileSync(path.join(GDIR, 'albums.json'), 'utf8')); } catch (e) { built = []; }
  return built;
}
// The built-in folder list says DFW; the app calls that market Dallas.
const mk = m => (!m ? 'Permian Basin' : m === 'DFW' ? 'Dallas' : m);
const n3 = i => String(i).padStart(3, '0');
const builtPhotos = a => Array.from({ length: a.count }, (_, i) => ({ th: `/preview/photos/${a.key}/${n3(i + 1)}t.jpg`, src: `/preview/photos/${a.key}/${n3(i + 1)}.jpg` }));

// Photos employees shared that Marketing or an admin approved, added to the end of their album.
async function extras(key) {
  try {
    return (await many(`SELECT u.id FROM gallery_uploads u JOIN gallery_submissions s ON s.id=u.submission_id
        WHERE s.status='approved' AND NOT u.removed AND s.album_key=$1 ORDER BY s.decided_at, u.id`, [key]))
      .map(u => ({ th: `/api/gallery-share/photo/${u.id}?size=t`, src: `/api/gallery-share/photo/${u.id}`, shared: true }));
  } catch (e) { return []; }
}
async function extraCounts() {
  try { return Object.fromEntries((await many(`SELECT s.album_key, count(*)::int AS n FROM gallery_uploads u JOIN gallery_submissions s ON s.id=u.submission_id
      WHERE s.status='approved' AND NOT u.removed AND s.album_key IS NOT NULL GROUP BY s.album_key`)).map(r => [r.album_key, r.n])); } catch (e) { return {}; }
}

// Cover photo (index into the album's photos) and description, set by Marketing or admins.
async function metaMap() {
  try { return Object.fromEntries((await many('SELECT album_key, cover, description, title FROM gallery_meta')).map(m => [m.album_key, m])); } catch (e) { return {}; }
}
async function albums() {
  const [meta, xc] = await Promise.all([metaMap(), extraCounts()]);
  const out = builtIn().map(a => { const id = 'b-' + a.key; return { id, title: a.ev, date: a.date, market: mk(a.market), count: a.count + (xc[id] || 0), cover: `/preview/photos/${a.key}/${n3(1)}t.jpg` }; });
  let db = [];
  try {
    db = await many(`SELECT a.id, a.title, to_char(a.event_date,'YYYY-MM-DD') AS date, COALESCE(m.name,'Permian Basin') AS market,
        (SELECT count(*)::int FROM photos p WHERE p.album_id=a.id) AS count,
        (SELECT p.id FROM photos p WHERE p.album_id=a.id ORDER BY p.sort, p.taken_on NULLS LAST, p.id LIMIT 1) AS cover
      FROM photo_albums a LEFT JOIN markets m ON m.id=a.market_id WHERE a.status='published'`);
  } catch (e) { db = []; }
  for (const a of db) {
    const id = 'u-' + a.id, count = a.count + (xc[id] || 0);
    if (!count) continue;
    out.push({ id, title: a.title, date: a.date || '', market: a.market, count, cover: a.cover ? `/api/photos/${a.cover}?size=t` : null });
  }
  // A chosen cover (or an album made only of shared photos): look up that photo. A renamed album uses its new name.
  for (const a of out) {
    if (meta[a.id] && meta[a.id].title) a.title = meta[a.id].title;
    const i = meta[a.id] && meta[a.id].cover;
    if ((i && i < a.count) || !a.cover) { const full = await albumBase(a.id); const p = full && (full.photos[i] || full.photos[0]); if (p) a.cover = p.th; }
  }
  return out.sort((x, y) => String(y.date).localeCompare(String(x.date)) || x.title.localeCompare(y.title));
}

async function album(id) {
  const a0 = await albumBase(id);
  if (!a0) return null;
  let meta = null;
  try { meta = await one('SELECT cover, description, title FROM gallery_meta WHERE album_key=$1', [id]); } catch (e) { meta = null; }
  return { ...a0, title: (meta && meta.title) || a0.title, cover: meta && meta.cover != null && meta.cover < a0.count ? meta.cover : 0, description: (meta && meta.description) || '' };
}
async function setMeta(id, { description, cover, title }, userId) {
  const a = await albumBase(id);
  if (!a) return null;
  const c = cover == null ? null : Math.max(0, Math.min(a.count - 1, Number(cover) || 0));
  await one(`INSERT INTO gallery_meta (album_key, cover, description, title, updated_by) VALUES ($1,$2,$3,NULLIF($6,''),$4)
    ON CONFLICT (album_key) DO UPDATE SET cover=COALESCE($2, gallery_meta.cover), description=COALESCE($5, gallery_meta.description),
      title=CASE WHEN $6::text IS NULL THEN gallery_meta.title ELSE NULLIF($6,'') END, updated_by=$4, updated_at=now() RETURNING album_key`,
  [id, c, description == null ? '' : description, userId, description == null ? null : description, title == null ? null : title]);
  return album(id);
}
async function albumBase(id) {
  const m = /^(b|u)-([a-z0-9-]+)$/.exec(String(id || ''));
  if (!m) return null;
  let base;
  if (m[1] === 'b') {
    const a = builtIn().find(x => x.key === m[2]);
    if (!a) return null;
    base = { id, title: a.ev, date: a.date, market: mk(a.market), photos: builtPhotos(a) };
  } else {
    if (!/^\d+$/.test(m[2])) return null;
    const a = await one(`SELECT a.id, a.title, to_char(a.event_date,'YYYY-MM-DD') AS date, COALESCE(mk.name,'Permian Basin') AS market
        FROM photo_albums a LEFT JOIN markets mk ON mk.id=a.market_id WHERE a.id=$1 AND a.status='published'`, [Number(m[2])]);
    if (!a) return null;
    const ps = await many('SELECT id FROM photos WHERE album_id=$1 ORDER BY sort, taken_on NULLS LAST, id', [a.id]);
    base = { id, title: a.title, date: a.date || '', market: a.market, photos: ps.map(p => ({ th: `/api/photos/${p.id}?size=t`, src: `/api/photos/${p.id}` })) };
  }
  base.photos = base.photos.concat(await extras(id));
  base.count = base.photos.length;
  return base;
}


// Puts a shared-photo upload in the gallery: removes unchecked photos, files it under its album (or starts a new published
// album for "another event") and marks it approved. Used when Marketing/admins approve an employee's upload, and right away
// when Marketing or an Administrator shares photos themselves (their uploads need no approval).
async function publishSubmission(s, userId, { albumKey = s.album_key, remove = [], note = null } = {}) {
  await tx(async c => {
    if (remove.length) await c.query('UPDATE gallery_uploads SET removed=true WHERE submission_id=$1 AND id = ANY($2::int[])', [s.id, remove]);
    if (!albumKey) {
      const e = (await c.query('SELECT market_id FROM employees WHERE id=$1', [s.employee_id])).rows[0];
      const a = (await c.query(`INSERT INTO photo_albums (title, event_date, market_id, status, releases_confirmed_by, releases_confirmed_at, created_by)
        VALUES ($1,$2,$3,'published',$4,now(),$4) RETURNING id`, [s.event_title || 'Shared photos', s.event_date, e ? e.market_id : null, userId])).rows[0];
      albumKey = 'u-' + a.id;
      if (s.caption) await c.query(`INSERT INTO gallery_meta (album_key, description, updated_by) VALUES ($1,$2,$3) ON CONFLICT (album_key) DO NOTHING`, [albumKey, s.caption, userId]);
    }
    await c.query(`UPDATE gallery_submissions SET status='approved', submitted_at=COALESCE(submitted_at, now()), album_key=$2, decided_by=$3, decided_at=now(), decision_note=$4, releases_confirmed=true WHERE id=$1`,
      [s.id, albumKey, userId, note]);
  });
  return albumKey;
}

module.exports = { albums, album, setMeta, albumBase, publishSubmission };
