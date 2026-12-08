'use strict';
// Serves the private Team Hub pages at /hub. Signed-out visitors get only a sign-in form;
// signed-in people without Team Hub access get "Not found". Nothing here is linked from public pages,
// search engines are told not to index it, and the service worker never caches it.
const path = require('path');
const fs = require('fs');
const { loadUser } = require('../auth');
const { one, many } = require('../db');
const P = require('./perms');

const DIR = path.join(__dirname, '..', '..', 'hub');
const PUBLIC = { '/login.js': 'application/javascript', '/login.css': 'text/css', '/manifest.webmanifest': 'application/manifest+json' };
const PRIVATE = { '/hub.js': 'application/javascript', '/hub.css': 'text/css', '/surveys.js': 'application/javascript' };
const SURVEY_PAGE = path.join(__dirname, '..', '..', 'public', 'survey.html');

async function isMember(user) {
  if (!user) return false;
  const m = await one('SELECT * FROM hub_members WHERE employee_id=$1', [user.id]);
  if (!m || !m.active || !P.live(m.expires_on)) return false;
  const t = await many('SELECT key, grants FROM hub_templates WHERE key = ANY($1)', [m.roles]);
  const o = await many('SELECT perm, effect, expires_on FROM hub_overrides WHERE employee_id=$1', [user.id]);
  return P.effective(m, Object.fromEntries(t.map(x => [x.key, x])), o).size > 0;
}

module.exports = function mountHub(app) {
  app.get('/robots.txt', (req, res) => res.type('text/plain').send('User-agent: *\nDisallow: /hub\nDisallow: /api/\nDisallow: /preview\n'));
  app.use(['/hub', '/api/hub'], (req, res, next) => { res.set('X-Robots-Tag', 'noindex, nofollow, noarchive'); next(); });
  app.use('/hub', loadUser, async (req, res, next) => {
    try {
      if (req.method !== 'GET' && req.method !== 'HEAD') return next();
      const p = req.path;
      if (PUBLIC[p]) return res.type(PUBLIC[p]).set('Cache-Control', 'no-cache').send(fs.readFileSync(path.join(DIR, p.slice(1))));
      res.set('Cache-Control', 'no-store');
      if (!req.user) return p === '/' || p === '' || /^\/s\/\d+$/.test(p) ? res.sendFile(path.join(DIR, 'login.html')) : res.redirect(302, '/hub/');
      if (req.user.must_change) return res.redirect(302, '/#/password');
      // Employee surveys open to every signed-in employee through the Team Hub; the API decides who may answer.
      if (/^\/s\/\d+$/.test(p)) return res.sendFile(SURVEY_PAGE);
      if (!(await isMember(req.user))) return res.status(404).sendFile(path.join(DIR, 'notfound.html'));
      if (PRIVATE[p]) return res.type(PRIVATE[p]).send(fs.readFileSync(path.join(DIR, p.slice(1))));
      if (p === '/' || p === '' || p === '/capture') return res.sendFile(path.join(DIR, 'index.html'));
      return res.status(404).sendFile(path.join(DIR, 'notfound.html'));
    } catch (e) { next(e); }
  });
};
