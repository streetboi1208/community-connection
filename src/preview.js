'use strict';
// Full-app preview: the final clickable mockup, shown to signed-in people only.
// It runs entirely in the browser on fictional sample data and saves nothing to the server.
const fs = require('fs');
const path = require('path');
const { loadUser } = require('./auth');
const { many } = require('./db');

// 2026 photo albums (the "Final" folders from CNB's event photos), resized for the web.
// Served only to signed-in people; see gallery/README.md.
const GDIR = path.join(__dirname, '..', 'gallery', '2026');
function galleryEntries() {
  const f = path.join(GDIR, 'albums.json');
  if (!fs.existsSync(f)) return null;
  let id = 1000;
  return JSON.parse(fs.readFileSync(f, 'utf8')).flatMap(a => Array.from({ length: a.count }, (_, i) => {
    const n = String(i + 1).padStart(3, '0');
    return { id: id++, src: `/preview/photos/${a.key}/${n}.jpg`, th: `/preview/photos/${a.key}/${n}t.jpg`, cap: `Photo ${i + 1} of ${a.count}`, ev: a.ev,
      date: a.date, market: a.market, by: 'CNB Marketing', status: 'published' };
  }));
}

const FILE = path.join(__dirname, '..', 'preview', 'full.html');
const BANNER = '<div class="pvbar" role="note"><a href="/#/more" class="pvback">&#8592; Back to the app</a>'
  + '<span>Preview: sample data, nothing is saved.</span></div>';
// Makes the mockup behave on a real phone: fit the screen, open the right screen, and show regular
// employees only the employee side. Admin roles still get the prototype's role switcher.
const HEAD = '<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover"><meta name="theme-color" content="#26337a">'
  + '<style>.pvbar{position:sticky;top:0;z-index:100;display:flex;align-items:center;gap:12px;height:44px;overflow:hidden;background:#ffd54a;color:#13294b;'
  + 'font:600 13px/1.3 Montserrat,system-ui,sans-serif;padding:0 12px}.pvbar a{color:#13294b;height:44px;display:inline-flex;align-items:center;font-weight:700;white-space:nowrap}'
  + '.pvbar span{white-space:nowrap;overflow:hidden;text-overflow:ellipsis;min-width:0}'
  + 'body.pv-emp .proto>div:has(#roleSeg),body.pv-emp .proto .hint{display:none}'
  + '@media (max-width:700px){.proto{display:none}.stage.phone{padding:0}.stage.phone .frame{width:100%;height:calc(100dvh - 44px);border:0;border-radius:0;box-shadow:none}'
  + '.stage.phone .statusbar{display:none!important}}</style>';
const boot = isAdmin => '<script>(function(){var q=new URLSearchParams(location.search);'
  + 'function c(s){var b=document.querySelector(s);if(b)b.click()}'
  + (isAdmin ? '' : "document.body.classList.add('pv-emp');c('[data-acct=emp]');")
  + "if(matchMedia('(max-width:700px)').matches)c('[data-dev=phone]');"
  + "var v=q.get('view');if(v&&/^[a-z]+$/.test(v)){" + (isAdmin ? "if(q.get('admin')==='1')S.role='coordinator';" : '') + 'try{go(v)}catch(e){}}'
  + '})();</script>';
// App usage: each preview screen is recorded as "Preview: <screen>", kept apart from the live pages (public/track.js).
const NAMES = { home: 'Home', list: 'Volunteer', detail: 'Event Details', mine: 'My Activity', profile: 'Profile', more: 'More',
  games: 'Games', glive: 'Live Game', trivia: 'Live Game', training: 'Training', trlesson: 'Training Lesson', rewards: 'Points Store',
  cc: 'Culture Committee', leaders: 'Leaderboard', gallery: 'Photo Gallery', btb: 'Beyond the Bank', raffle: 'Raffles', tickets: 'Tickets',
  events: 'Events', swag: 'Swag Orders', inbox: 'Notifications', nset: 'Notification Settings', nonprofits: 'Nonprofits', np: 'Nonprofits',
  ownlog: 'Log Hours', donpublic: 'Donation Request', kiosk: 'Kiosk', tradmin: 'Admin Training', storeadmin: 'Admin Store',
  gadmin: 'Admin Games', swagadmin: 'Admin Swag', galadmin: 'Admin Gallery', ahome: 'Admin Home', dash: 'Admin Dashboard',
  manage: 'Admin Opportunities', new: 'Admin Opportunities', rosters: 'Admin Roster', roster: 'Admin Roster', approvals: 'Admin Approvals',
  people: 'Admin People', person: 'Admin People', roles: 'Admin Roles', creports: 'Admin Reports', donations: 'Admin Donations',
  notify: 'Admin Notifications', attendance: 'Admin Attendance', venues: 'Admin Tickets', tnew: 'Admin Tickets', rnew: 'Admin Raffles' };
const TRACK = '<script src="/track.js"></script><script>(function(){var N=' + JSON.stringify(NAMES)
  + ';if(typeof render!=="function"||!window.ccTrack)return;var r0=render,last="";function t(){try{var n="Preview: "+(N[S.view]||"Other");if(n!==last){last=n;ccTrack(n)}}catch(e){}}'
  + 'render=function(){var o=r0.apply(this,arguments);t();return o};t()})();</script>';
let parts = null;
// The mockup split around its gallery list, so each request can add albums uploaded in Admin > Data imports.
function pageParts() {
  if (!parts) {
    // full.html is the mockup's body without a document skeleton, so wrap it: head bits first, then the banner.
    const src = fs.readFileSync(FILE, 'utf8');
    const cut = src.indexOf('</style>') + '</style>'.length;
    const html = '<!doctype html><html lang="en"><head><meta charset="utf-8">' + src.slice(0, cut) + HEAD + '</head><body>' + BANNER + src.slice(cut);
    // Swap the mockup's few sample photos for the real 2026 albums; keep its pending-approval examples.
    const real = galleryEntries();
    const at = html.indexOf('const REALGAL=');
    if (at < 0) parts = { pre: html, list: null, post: '' };
    else {
      const start = at + 'const REALGAL='.length;
      let depth = 0, end = start;
      for (; end < html.length; end++) { const ch = html[end]; if (ch === '[') depth++; else if (ch === ']' && --depth === 0) break; }
      const orig = JSON.parse(html.slice(start, end + 1));
      const pending = orig.filter(g => g.status !== 'published');
      parts = { pre: html.slice(0, start), list: real ? real.concat(pending) : orig, post: html.slice(end + 1) };
    }
  }
  return parts;
}
// Published albums uploaded through Admin > Data imports (stored in the database).
async function uploadedEntries() {
  try {
    const rows = await many(`SELECT p.id, a.title, a.event_date, m.name AS market, a.id AS album,
        row_number() OVER (PARTITION BY a.id ORDER BY p.sort, p.taken_on NULLS LAST, p.id) AS n, count(*) OVER (PARTITION BY a.id) AS total
      FROM photos p JOIN photo_albums a ON a.id=p.album_id LEFT JOIN markets m ON m.id=a.market_id
      WHERE a.status='published' ORDER BY a.event_date DESC NULLS LAST, a.id, n LIMIT 20000`);
    return rows.map(r => ({ id: 100000 + r.id, src: `/api/photos/${r.id}`, th: `/api/photos/${r.id}?size=t`, cap: `Photo ${r.n} of ${r.total}`,
      ev: r.title, date: r.event_date || '', market: r.market || 'Permian Basin', by: 'CNB Marketing', status: 'published' }));
  } catch (e) { return []; } // tables not created yet
}
async function page() {
  const p = pageParts();
  if (!p.list) return p.pre;
  const up = await uploadedEntries();
  return p.pre + JSON.stringify(up.concat(p.list)).replace(/</g, '\\u003c') + p.post;
}

module.exports = function preview(app) {
  app.get('/preview/photos/:album/:file', loadUser, (req, res) => {
    if (!req.user || req.user.must_change) return res.status(401).end();
    const { album, file } = req.params;
    if (!/^[0-9]{2}-[a-z0-9-]+$/.test(album) || !/^[0-9]{3}t?\.jpg$/.test(file)) return res.status(404).end();
    res.set('Cache-Control', 'private, max-age=604800');
    res.sendFile(path.join(GDIR, album, file), err => { if (err && !res.headersSent) res.status(404).end(); });
  });

  app.get('/preview', loadUser, async (req, res) => {
    if (!req.user || req.user.must_change) return res.redirect('/');
    res.set({
      'Cache-Control': 'no-store',
      'X-Robots-Tag': 'noindex',
      // The mockup is one self-contained file with inline scripts, so it gets its own policy.
      'Content-Security-Policy': [
        "default-src 'self'",
        "script-src 'self' 'unsafe-inline' https://cdnjs.cloudflare.com",
        "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
        "font-src 'self' data: https://fonts.gstatic.com",
        "img-src 'self' data: blob:",
        "media-src 'self' data: blob:",
        "connect-src 'self' data: blob:",
        "frame-ancestors 'none'", "form-action 'self'", "base-uri 'self'", "object-src 'none'"
      ].join('; ')
    });
    const isAdmin = (req.user.roles || []).length > 0;
    // Not tracked in View as, so the person being viewed doesn't get the visits.
    res.type('html').send(await page() + boot(isAdmin) + (req.viewAs ? '' : TRACK) + '</body></html>');
  });
};
