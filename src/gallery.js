'use strict';
// Live Photo Gallery (Eddie, Dec 13 2026). Two sources, one list:
//   - the 2026 "Final" folder albums built into the app (gallery/2026/albums.json, served from /preview/photos/...)
//   - albums Marketing uploads and publishes under Your tools > Event photos (photos / photo_albums tables)
// Photos are only served to signed-in people.
const fs = require('fs');
const path = require('path');
const { many, one } = require('./db');

const GDIR = path.join(__dirname, '..', 'gallery', '2026');
let built = null;
function builtIn() {
  if (built) return built;
  try { built = JSON.parse(fs.readFileSync(path.join(GDIR, 'albums.json'), 'utf8')); } catch (e) { built = []; }
  return built;
}
const n3 = i => String(i).padStart(3, '0');
const builtPhotos = a => Array.from({ length: a.count }, (_, i) => ({ th: `/preview/photos/${a.key}/${n3(i + 1)}t.jpg`, src: `/preview/photos/${a.key}/${n3(i + 1)}.jpg` }));

async function albums() {
  const out = builtIn().map(a => ({ id: 'b-' + a.key, title: a.ev, date: a.date, market: a.market || 'Permian Basin', count: a.count, cover: builtPhotos(a)[0].th }));
  let db = [];
  try {
    db = await many(`SELECT a.id, a.title, to_char(a.event_date,'YYYY-MM-DD') AS date, COALESCE(m.name,'Permian Basin') AS market,
        (SELECT count(*)::int FROM photos p WHERE p.album_id=a.id) AS count,
        (SELECT p.id FROM photos p WHERE p.album_id=a.id ORDER BY p.sort, p.taken_on NULLS LAST, p.id LIMIT 1) AS cover
      FROM photo_albums a LEFT JOIN markets m ON m.id=a.market_id WHERE a.status='published'`);
  } catch (e) { db = []; }
  for (const a of db) if (a.count) out.push({ id: 'u-' + a.id, title: a.title, date: a.date || '', market: a.market, count: a.count, cover: `/api/photos/${a.cover}?size=t` });
  return out.sort((x, y) => String(y.date).localeCompare(String(x.date)) || x.title.localeCompare(y.title));
}

async function album(id) {
  const m = /^(b|u)-([a-z0-9-]+)$/.exec(String(id || ''));
  if (!m) return null;
  if (m[1] === 'b') {
    const a = builtIn().find(x => x.key === m[2]);
    return a ? { id, title: a.ev, date: a.date, market: a.market || 'Permian Basin', count: a.count, photos: builtPhotos(a) } : null;
  }
  if (!/^\d+$/.test(m[2])) return null;
  const a = await one(`SELECT a.id, a.title, to_char(a.event_date,'YYYY-MM-DD') AS date, COALESCE(mk.name,'Permian Basin') AS market
      FROM photo_albums a LEFT JOIN markets mk ON mk.id=a.market_id WHERE a.id=$1 AND a.status='published'`, [Number(m[2])]);
  if (!a) return null;
  const ps = await many('SELECT id FROM photos WHERE album_id=$1 ORDER BY sort, taken_on NULLS LAST, id', [a.id]);
  return { id, title: a.title, date: a.date || '', market: a.market, count: ps.length, photos: ps.map(p => ({ th: `/api/photos/${p.id}?size=t`, src: `/api/photos/${p.id}` })) };
}

module.exports = { albums, album };
