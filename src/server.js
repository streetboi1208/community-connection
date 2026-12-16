'use strict';
const path = require('path');
const express = require('express');
const helmet = require('helmet');
const rateLimit = require('express-rate-limit');
const { loadUser } = require('./auth');

function createApp() {
  const app = express();
  app.disable('x-powered-by');
  if (process.env.TRUST_PROXY) app.set('trust proxy', Number(process.env.TRUST_PROXY) || 1);

  app.use(helmet({
    contentSecurityPolicy: {
      useDefaults: true,
      directives: {
        'default-src': ["'self'"],
        'script-src': ["'self'"],
        'style-src': ["'self'", 'https://fonts.googleapis.com', "'unsafe-inline'"],
        'font-src': ["'self'", 'https://fonts.gstatic.com'],
        'img-src': ["'self'", 'data:', 'blob:', 'https://i.ytimg.com', 'https://i.vimeocdn.com'],
        // Video library: uploaded videos stream from this app; Vimeo and YouTube links play in their own players.
        'media-src': ["'self'", 'blob:', 'data:'],
        'frame-src': ['https://player.vimeo.com', 'https://www.youtube-nocookie.com'],
        'connect-src': ["'self'"],
        'frame-ancestors': ["'none'"],
        'form-action': ["'self'"]
      }
    },
    strictTransportSecurity: process.env.NODE_ENV === 'production' ? { maxAge: 31536000, includeSubDomains: true } : false
  }));

  // No search engines, AI crawlers or link previews, anywhere on the site (src/robots.js).
  require('./robots').mount(app);

  // Team Hub CSV imports and admin data imports (spreadsheets, resized photos) can be larger than other requests.
  app.use('/api/admin/import', express.json({ limit: '12mb' }));
  app.use('/api/admin/content/import', express.json({ limit: '12mb' }));
  app.use('/api/hub', express.json({ limit: '8mb' }));
  // HR policy files (Administrators only) arrive as base64 with their words: up to 15 MB files.
  app.use('/api/admin/policies', express.json({ limit: '24mb' }));
  // Logged hours carry up to 4 resized proof photos.
  app.use('/api/hours', express.json({ limit: '8mb' }));
  app.use('/api', express.json({ limit: '3mb' }));

  // CSRF defense: every state-changing API call must carry this header, which
  // a cross-site form or image cannot set. Cookies are also SameSite=Lax.
  app.use('/api', (req, res, next) => {
    if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();
    // Page-visit beacons can't carry headers. They only add a visit for the signed-in person, and the
    // SameSite=Lax cookie means another site can't send one as them.
    if (req.method === 'POST' && req.path === '/track') return next();
    if (req.get('x-requested-with') !== 'cc') return res.status(403).json({ error: 'Request blocked.' });
    next();
  });
  app.use('/api', (req, res, next) => { res.set('Cache-Control', 'no-store'); next(); });

  const loginLimiter = rateLimit({ windowMs: 15 * 60 * 1000, limit: Number(process.env.LOGIN_RATE_LIMIT || 30), standardHeaders: 'draft-7', legacyHeaders: false,
    message: { error: 'Too many sign-in attempts from this device. Try again in 15 minutes.' } });
  app.use('/api/login', loginLimiter);
  app.use(['/api/mfa/verify', '/api/mfa/enable'], loginLimiter);
  app.use('/api', rateLimit({ windowMs: 60 * 1000, limit: 600, standardHeaders: 'draft-7', legacyHeaders: false }));

  // Old "stop these emails" links from earlier emails: explains work emails can't be turned off.
  app.use('/email', require('./routes/email').pub);
  app.get('/healthz', (req, res) => res.json({ ok: true }));
  // Twilio webhooks (inbound STOP/START/HELP and delivery receipts). Signed by Twilio, so no session or CSRF header.
  require('./sms').mountWebhooks(app, express);
  app.use('/api/kiosk', require('./routes/kiosk'));
  // Office TV slideshow: a paired TV has its own device cookie, no employee session (src/routes/tv.js).
  app.use('/api/tv', require('./routes/tv').tv);
  // Public customer surveys: mounted before sessions are read, so answers can't be tied to a signed-in person.
  app.use('/api/public/surveys', require('./routes/surveys').pub);
  app.use('/api', loadUser);
  app.use('/api', require('./viewas').guard);
  // Bank-network lock (src/netlock.js): off until an Administrator switches it on. Sign-in is never affected.
  const netlock = require('./netlock');
  app.use('/api', netlock.apiGuard);
  // Terms and disclosures must be accepted before anything else works (src/terms.js).
  app.use('/api', require('./terms').gate);
  app.use('/api/mfa', require('./routes/mfa'));
  app.use('/api/admin/netlock', netlock.router);
  app.use('/api/netlock', netlock.status);
  app.use('/api/hub', require('./routes/hub'));
  app.use('/api/admin/import', require('./routes/imports'));
  app.use('/api/admin/content', require('./routes/content'));
  app.use('/api/admin/601', require('./routes/the601'));
  const assistant = require('./routes/assistant');
  app.use('/api/admin/assistant', assistant.adm);
  app.use('/api/admin/org', require('./routes/org'));
  app.use('/api/assistant', assistant.emp);
  const email = require('./routes/email');
  app.use('/api/admin/email', email.adm);
  app.use('/api/committee', require('./routes/committee'));
  app.use('/api/dashboard', require('./routes/tv').dash);
  // Feature modules (tickets, raffles, rewards store...): one file each in src/modules.
  require('./modules').mount(app);
  app.use('/api/surveys', require('./routes/surveys').employee);
  app.use('/api/admin', require('./routes/admin'));
  app.use('/api', require('./routes/employee'));
  app.use('/api', (req, res) => res.status(404).json({ error: 'Not found.' }));

  require('./modules').serveClient(app);
  require('./preview')(app);
  app.use('/hub', loadUser, netlock.pageGuard);
  require('./hub/pages')(app);
  // Public survey page (customer survey links and QR codes).
  app.get(/^\/s\/[a-z0-9]{6,20}$/, (req, res) => res.sendFile(path.join(__dirname, '..', 'public', 'survey.html')));

  // Find Me face matching runs in the browser (src/modules/findme.js): the face-api.js library and its three models,
  // served from our own server so no outside site is involved.
  const FA = path.join(__dirname, '..', 'node_modules', '@vladmandic', 'face-api');
  const FA_FILES = /^\/(face-api\.esm\.js|(ssd_mobilenetv1|face_landmark_68|face_recognition)_model(-weights_manifest\.json|\.bin))$/;
  app.get(/^\/vendor\/face-api\/[^/]+$/, (req, res, next) => {
    const f = req.path.replace('/vendor/face-api', '');
    if (!FA_FILES.test(f)) return next();
    res.set('Cache-Control', 'public, max-age=604800');
    res.sendFile(path.join(FA, f.startsWith('/face-api') ? 'dist' : 'model', f.slice(1)));
  });
  // Code, styles and pages are checked for a newer copy on every open (ETag, so unchanged files are a quick "not modified"),
  // so a release shows right away. Pictures can be kept for an hour.
  app.use(express.static(path.join(__dirname, '..', 'public'), { extensions: ['html'], maxAge: process.env.NODE_ENV === 'production' ? '1h' : 0,
    setHeaders: (res, file) => { if (/\.(js|css|html|webmanifest)$/.test(file)) res.setHeader('Cache-Control', 'no-cache'); } }));
  app.get(/^\/(?!api\/).*/, (req, res) => res.sendFile(path.join(__dirname, '..', 'public', 'index.html')));

  // Errors: show friendly messages for validation errors, hide internals otherwise.
  // eslint-disable-next-line no-unused-vars
  app.use((err, req, res, next) => {
    if (err.status && err.status < 500) return res.status(err.status).json({ error: err.message, ...(err.extra || {}) });
    if (err.type === 'entity.parse.failed') return res.status(400).json({ error: 'Bad request.' });
    console.error(err);
    res.status(500).json({ error: 'Something went wrong. Please try again.' });
  });
  // Finish any email that was mid-send when the server restarted.
  if (process.env.NODE_ENV !== 'test') setTimeout(() => require('./mail').kick(), 5000).unref();
  return app;
}

if (require.main === module) {
  const port = Number(process.env.PORT || 3000);
  createApp().listen(port, () => console.log(`Community Connection listening on :${port}`));
  const sms = require('./sms');
  sms.startWorker(); // releases texts held for quiet hours and sends day-before shift reminders
  console.log(`Text messages: ${sms.mode()}`);
  require('./push').startWorker(); // shift reminders and scheduled app notifications
  require('./modules').startWorker(); // feature modules: ticket releases, raffle and store notices
}

module.exports = { createApp };
