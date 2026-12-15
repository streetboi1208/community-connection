'use strict';
// Feature modules (Dec 2026): each live feature that grew out of the preview keeps its server code in one file here,
// so features can ship as separate pull requests without editing the same shared files.
// A module file exports any of:
//   name            short key ('tickets')
//   migrate(pool)   creates its tables (safe to run more than once); called at the end of db/migrate.js
//   router          an express Router mounted at /api (after sign-in and the terms check)
//   perms(user)     the module's permission names this person has (sent to the browser with /api/mods)
//   tick()          background work, run every 5 minutes by the worker
// Browser code lives in public/mods/<name>.js and is served as one file, /mods.js.
const fs = require('fs');
const path = require('path');

const files = fs.readdirSync(__dirname).filter(f => f.endsWith('.js') && f !== 'index.js').sort();
const mods = files.map(f => require(path.join(__dirname, f)));

async function migrate(pool) {
  for (const m of mods) if (m.migrate) await m.migrate(pool);
}

function mount(app) {
  // What each feature lets this person do, so the browser shows the right links. The server still checks every request.
  app.get('/api/mods', async (req, res, next) => {
    try {
      if (!req.user) return res.status(401).json({ error: 'Please sign in.' });
      const perms = [];
      for (const m of mods) if (m.perms) perms.push(...(await m.perms(req.user)));
      res.json({ perms, mods: mods.map(m => m.name).filter(Boolean) });
    } catch (e) { next(e); }
  });
  for (const m of mods) if (m.router) app.use('/api', m.router);
  // Public pages a module serves outside /api (for example signed calendar files).
  for (const m of mods) if (m.pub) m.pub(app);
}

const CLIENT_DIR = path.join(__dirname, '..', '..', 'public', 'mods');
let bundle = null;
function clientBundle() {
  if (bundle && process.env.NODE_ENV === 'production') return bundle;
  const parts = fs.existsSync(CLIENT_DIR) ? fs.readdirSync(CLIENT_DIR).filter(f => f.endsWith('.js')).sort() : [];
  bundle = "'use strict';\nwindow.CC_MODS = window.CC_MODS || [];\n" + parts.map(f => `// ---- ${f} ----\n` + fs.readFileSync(path.join(CLIENT_DIR, f), 'utf8')).join('\n');
  return bundle;
}
function serveClient(app) {
  app.get('/mods.js', (req, res) => {
    res.type('application/javascript');
    // no-cache: the browser checks for a newer copy every time (a quick "not changed" when nothing changed), so a new
    // feature shows on the next open instead of up to an hour later (Dec 15 2026: Shirt Orders didn't show after deploy).
    res.set('Cache-Control', 'no-cache');
    res.send(clientBundle());
  });
}

async function tick() {
  for (const m of mods) if (m.tick) { try { await m.tick(); } catch (e) { console.error(`${m.name || 'module'} worker:`, e.message); } }
}
let timer = null;
function startWorker() {
  if (timer || !mods.some(m => m.tick)) return;
  timer = setInterval(() => tick(), 5 * 60 * 1000);
  timer.unref();
  setTimeout(() => tick(), 12000).unref();
}

module.exports = { migrate, mount, serveClient, clientBundle, tick, startWorker, mods };
