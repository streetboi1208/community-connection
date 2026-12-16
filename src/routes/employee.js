'use strict';
const express = require('express');
const { q, one, many, tx, audit, setting } = require('../db');
const A = require('../auth');
const { Bad, str, int, bool, isoDate, oneOf, today, yearAgo } = require('../util');

const { promoteWaitlist, SPOTS } = require('../waitlist');
const G = require('../games');
const sms = require('../sms');
const pii = require('../pii');
const canonicalOrg = name => require('../nonprofit-names').canonical(require('../db').pool, name);
const P = require('../puzzles');
const C = require('../content');
const Terms = require('../terms');
const Push = require('../push');
const Managers = require('../managers');
const r = express.Router();
const { ADULT: SIZES, GUEST: GUEST_SIZES } = require('../sizes');

// ---------- session ----------
r.post('/login', A.login);
// Shown on the sign-in page before anyone signs in.
r.get('/public-config', async (req, res) => {
  res.json({ helpdeskEmail: await setting('helpdesk_email', '') || null });
});
r.post('/logout', async (req, res) => { await A.destroySession(req, res); res.json({ ok: true }); });

r.get('/me', async (req, res) => {
  if (!req.user) return res.json({ user: null });
  const p = await one(
    `SELECT e.id, e.first_name, e.last_name, e.username, e.roles, e.market_id, m.name AS market, b.name AS branch,
            d.name AS department, e.branch_id, e.department_id, e.emp_no, e.manager_name, e.manager_id, e.info_confirmed_at, e.floor,
            COALESCE((SELECT mm.first_name || ' ' || mm.last_name FROM employees mm WHERE mm.id=e.manager_id), e.manager_name) AS manager,
            e.title, e.officer, e.culture_committee, e.phone, e.personal_email, e.text_consent_at, e.shirt_size, e.must_change,
            EXISTS (SELECT 1 FROM profile_photos pp WHERE pp.employee_id=e.id) AS has_photo
       FROM employees e JOIN markets m ON m.id=e.market_id
       LEFT JOIN branches b ON b.id=e.branch_id LEFT JOIN departments d ON d.id=e.department_id
      WHERE e.id=$1`, [req.user.id]);
  const perms = ['opps.create', 'opps.createVolunteer', 'rosters.view', 'kiosk.run', 'people.view', 'people.edit',
    'hours.approve', 'reports.hours', 'reports.cra', 'roster.import', 'roles.assign', 'settings.edit', 'accounts.reset', 'data.import', 'photos.manage', 'content.manage', 'content.review', 'the601.view', 'the601.manage', 'the601.approve', 'assistant.review', 'meetings.manage', 'email.draft', 'email.send'].concat(['contacts.export', 'security.view']).filter(x => A.can(req.user, x));
  // Same account, same database: Team Hub access is just a permission row on this employee.
  const hub = !!(await one(`SELECT 1 FROM hub_members WHERE employee_id=$1 AND active AND (expires_on IS NULL OR expires_on >= CURRENT_DATE)`, [req.user.id]));
  p.phone = pii.decrypt(p.phone);
  // Personal email is no longer collected (nothing in the app uses it). One already on file is shown masked so it can be removed.
  p.personal_email = p.personal_email ? pii.maskEmail(pii.decrypt(p.personal_email)) : null;
  // Until two-step sign-in is finished, admin roles stay switched off for this session.
  p.roles = req.user.roles;
  p.mfa = req.user.heldRoles.length ? { pending: req.user.mfaPending, heldRoles: req.user.heldRoles } : null;
  // Chat helper: null (hidden) until the API key is set and an admin has it switched on.
  const assistant = p.must_change ? null : await require('../assistant').publicStatus();
  // Terms and disclosures still to accept (null when done). The password change comes first.
  if (req.viewAs) p.must_change = false;
  const terms = p.must_change || req.viewAs ? null : await Terms.stateFor(req.user.id);
  res.json({ user: p, perms, dash: await require('./tv').canDash(req.user), hub: hub && !req.user.mfaPending, checkin: req.viewAs ? null : await checkinState(req.user.id), assistant, terms,
    viewAs: req.viewAs ? { id: req.viewAs.targetId, name: req.viewAs.targetName, by: req.viewAs.adminName } : null });
});

// Once or twice a year, employees confirm their work details or ask for a change.
async function checkinState(employeeId) {
  const months = Number(await setting('profile_check_months', 12));
  const pending = await one(
    `SELECT r.id, r.created_at, r.title, COALESCE((SELECT mm.first_name || ' ' || mm.last_name FROM employees mm WHERE mm.id=r.manager_id), r.manager_name) AS manager_name, r.note, b.name AS branch, d.name AS department
       FROM profile_requests r LEFT JOIN branches b ON b.id=r.branch_id LEFT JOIN departments d ON d.id=r.department_id
      WHERE r.employee_id=$1 AND r.status='pending'`, [employeeId]);
  let due = false;
  if (months > 0 && !pending) {
    const e = await one(`SELECT info_confirmed_at IS NULL OR info_confirmed_at < now() - make_interval(months => $2) AS due FROM employees WHERE id=$1`, [employeeId, months]);
    due = !!(e && e.due);
  }
  return { due, pending: pending || null, months };
}

// Password change works even when must_change is set.
r.post('/me/password', async (req, res) => {
  if (!req.user) return res.status(401).json({ error: 'Please sign in.' });
  const u = await one('SELECT username, pass_hash FROM employees WHERE id=$1', [req.user.id]);
  if (!A.checkPassword(String(req.body?.current || ''), u.pass_hash)) throw new Bad('Your current password is not right.');
  const pw = String(req.body?.next || '');
  const prob = A.passwordProblem(pw, u.username);
  if (prob) throw new Bad(prob);
  if (A.checkPassword(pw, u.pass_hash)) throw new Bad('Choose a password different from the current one.');
  if (await require('../modules/signins').isStarter(pw)) throw new Bad('Choose your own password, not the starter password everyone got.');
  await q('UPDATE employees SET pass_hash=$2, must_change=false, starter_until=NULL, updated_at=now() WHERE id=$1', [req.user.id, A.hashPassword(pw)]);
  // sign out other devices
  await q('DELETE FROM sessions WHERE employee_id=$1 AND token_hash<>$2', [req.user.id, req.user.token_hash]);
  await audit(req.user.id, 'password.changed', `employee:${req.user.id}`);
  res.json({ ok: true });
});

r.use(A.requireUser);

// The manager list for the profile change form: active managers only (src/managers.js), searchable by name, branch or department.
r.get('/managers', async (req, res) => {
  res.json({ rows: await Managers.list({ exclude: req.user.id }) });
});

// ---------- terms and disclosures ----------
r.get('/terms', async (req, res) => {
  const c = await Terms.current();
  const e = await one('SELECT terms_version, terms_accepted_at FROM employees WHERE id=$1', [req.user.id]);
  res.json({ ...c, acceptedVersion: e.terms_version, acceptedAt: e.terms_accepted_at });
});
// Accepting means agreeing to the terms AND to texts, with a mobile number to text.
r.post('/terms/accept', async (req, res) => {
  const b = req.body || {};
  const c = await Terms.current();
  if (int(b.version, 'Version', { min: 1 }) !== c.version) throw new Bad('The terms were just updated. Please read the new version.', 409);
  if (!bool(b.agree)) throw new Bad('Check the box to agree to the terms and disclosures.');
  if (!bool(b.texts)) throw new Bad('Check the box to agree to text messages. If you would rather not, choose "I don\'t agree" and an administrator will reach out.');
  const cur = await one('SELECT phone, text_consent_at FROM employees WHERE id=$1', [req.user.id]);
  const raw = b.phone !== undefined && String(b.phone).trim() ? str(b.phone, 'Mobile number', { max: 20 }) : pii.decrypt(cur.phone);
  const e164 = sms.toE164(raw || '');
  if (!e164) throw new Bad('Enter your 10-digit mobile number for texts.');
  const changed = pii.normPhone(raw) !== pii.normPhone(pii.decrypt(cur.phone) || '');
  await q('UPDATE employees SET phone=$2, phone_hash=$3, text_consent_at=$4, updated_at=now() WHERE id=$1',
    [req.user.id, pii.encrypt(raw), pii.phoneHash(raw), (!changed && cur.text_consent_at) || new Date()]);
  await sms.recordOptIn(e164, 'app');
  await audit(req.user.id, 'texts.consented', `employee:${req.user.id}`, { via: 'terms', version: c.version, phone: sms.last4(e164) });
  await Terms.record(req.user.id, c.version, true, true);
  res.json({ ok: true });
});
// Declining signs the person out and puts them on the admins' follow-up list.
r.post('/terms/decline', async (req, res) => {
  const c = await Terms.current();
  await Terms.record(req.user.id, c.version, false, false);
  await A.destroySession(req, res);
  res.json({ ok: true });
});

// ---------- app notifications (push) ----------
r.get('/push', async (req, res) => {
  const k = await Push.vapid();
  const n = await one('SELECT count(*)::int AS n FROM push_subscriptions WHERE employee_id=$1', [req.user.id]);
  res.json({ publicKey: k.publicKey, devices: n.n });
});
r.post('/push/subscribe', async (req, res) => {
  const s = req.body?.subscription || {};
  const endpoint = str(s.endpoint, 'Endpoint', { max: 1000 });
  if (!/^https:\/\//.test(endpoint)) throw new Bad('That device could not be registered.');
  const p256dh = str(s.keys?.p256dh, 'Key', { max: 200 }), auth = str(s.keys?.auth, 'Key', { max: 100 });
  const device = str(req.body?.device, 'Device', { max: 80, required: false }) || null;
  await q(`INSERT INTO push_subscriptions (employee_id, endpoint, p256dh, auth, device) VALUES ($1,$2,$3,$4,$5)
           ON CONFLICT (endpoint) DO UPDATE SET employee_id=EXCLUDED.employee_id, p256dh=EXCLUDED.p256dh, auth=EXCLUDED.auth, device=EXCLUDED.device`,
  [req.user.id, endpoint, p256dh, auth, device]);
  await audit(req.user.id, 'push.on', `employee:${req.user.id}`, { device });
  res.json({ ok: true });
});
r.post('/push/unsubscribe', async (req, res) => {
  const endpoint = str(req.body?.endpoint, 'Endpoint', { max: 1000, required: false });
  if (endpoint) await q('DELETE FROM push_subscriptions WHERE employee_id=$1 AND endpoint=$2', [req.user.id, endpoint]);
  else await q('DELETE FROM push_subscriptions WHERE employee_id=$1', [req.user.id]);
  await audit(req.user.id, 'push.off', `employee:${req.user.id}`);
  res.json({ ok: true });
});
r.post('/push/test', async (req, res) => {
  const out = await Push.sendTo([req.user.id], { title: 'Community Connection', body: 'Notifications are on. We\'ll remind you before your shifts.', url: '/#/' });
  res.json({ ok: true, ...out });
});

// ---------- photo gallery ----------
// Live for everyone signed in: the 2026 albums built into the app plus albums published under Event photos.
r.get('/gallery', async (req, res) => {
  const markets = (await many('SELECT name FROM markets ORDER BY id')).map(m => m.name);
  res.json({ albums: await require('../gallery').albums(), market: req.user.market, markets });
});
r.get('/gallery/:id', async (req, res) => {
  const a = await require('../gallery').album(req.params.id);
  if (!a) throw new Bad('Album not found.', 404);
  res.json({ album: a, canEdit: A.can(req.user, 'photos.manage') });
});
// Marketing and admins set the cover photo and the "what we did" description.
r.put('/gallery/:id', A.requirePerm('photos.manage'), async (req, res) => {
  const b = req.body || {};
  const description = b.description === undefined ? null : str(b.description, 'Description', { max: 2000, required: false });
  const cover = b.cover === undefined ? null : int(b.cover, 'Cover photo', { min: 0, max: 10000 });
  const title = b.title === undefined ? null : (str(b.title, 'Event name', { max: 120, required: false }) || '');
  const a = await require('../gallery').setMeta(req.params.id, { description, cover, title }, req.user.id);
  if (!a) throw new Bad('Album not found.', 404);
  await audit(req.user.id, 'gallery.updated', `album:${req.params.id}`, { cover, description: description != null, title });
  res.json({ ok: true, album: a });
});

// ---------- employees share photos ----------
// One submission per event: pick an album (or name another event), add one or many photos, send for approval.
// Marketing or an admin approves before anything shows in the gallery. Photos only for now (videos go in a
// separate video library later).
const MAX_SHARE = 30;
const gal = () => require('../gallery');
async function mySubmission(req, statuses) {
  const id = int(req.params.id, 'id', { min: 1 });
  const s = await one('SELECT * FROM gallery_submissions WHERE id=$1 AND employee_id=$2', [id, req.user.id]);
  if (!s) throw new Bad('Not found.', 404);
  if (statuses && !statuses.includes(s.status)) throw new Bad('That upload was already sent.', 409);
  return s;
}
r.get('/gallery-share/mine', async (req, res) => {
  const rows = await many(`SELECT s.id, s.album_key, s.event_title, to_char(s.event_date,'YYYY-MM-DD') AS event_date, s.caption, s.status, s.decision_note,
      s.submitted_at, s.decided_at, COALESCE((SELECT array_agg(u.id ORDER BY u.id) FROM gallery_uploads u WHERE u.submission_id=s.id AND NOT u.removed), '{}') AS photos
    FROM gallery_submissions s WHERE s.employee_id=$1 AND s.status <> 'draft' ORDER BY s.submitted_at DESC NULLS LAST LIMIT 20`, [req.user.id]);
  const titles = Object.fromEntries((await gal().albums()).map(a => [a.id, a.title]));
  res.json({ rows: rows.map(x => ({ ...x, album_title: titles[x.album_key] || x.event_title || 'Event' })) });
});
r.post('/gallery-share', async (req, res) => {
  const b = req.body || {};
  let album = b.album ? String(b.album) : null, title = null, date = null;
  if (album) { if (!await gal().albumBase(album)) throw new Bad('Pick an album from the list.'); }
  else {
    title = str(b.event_title, 'Event name', { max: 120 });
    date = b.event_date ? isoDate(b.event_date, 'Event date') : null;
    if (date && date > today()) throw new Bad("The event date can't be in the future.");
  }
  const caption = str(b.caption, 'Caption', { max: 500, required: false }) || '';
  const s = await one(`INSERT INTO gallery_submissions (employee_id, album_key, event_title, event_date, caption) VALUES ($1,$2,$3,$4,$5) RETURNING id`,
    [req.user.id, album, title, date, caption]);
  res.json({ id: s.id });
});
r.post('/gallery-share/:id/photos', async (req, res) => {
  const s = await mySubmission(req, ['draft']);
  const full = Buffer.from(String(req.body?.full || ''), 'base64'), thumb = Buffer.from(String(req.body?.thumb || ''), 'base64');
  if (!JPEG(full) || !JPEG(thumb)) throw new Bad('That photo could not be read. Try a different photo.');
  if (full.length > 1500 * 1024 || thumb.length > 250 * 1024) throw new Bad('That photo is too large.');
  const n = (await one('SELECT count(*)::int AS n FROM gallery_uploads WHERE submission_id=$1', [s.id])).n;
  if (n >= MAX_SHARE) throw new Bad(`Share up to ${MAX_SHARE} photos at a time.`);
  const sha = require('crypto').createHash('sha256').update(full).digest('hex');
  const x = await one(`INSERT INTO gallery_uploads (submission_id, sha, full_jpg, thumb_jpg, bytes) VALUES ($1,$2,$3,$4,$5)
    ON CONFLICT (submission_id, sha) DO NOTHING RETURNING id`, [s.id, sha, full, thumb, full.length + thumb.length]);
  res.json({ ok: true, id: x ? x.id : null, duplicate: !x });
});
r.post('/gallery-share/:id/submit', async (req, res) => {
  const s = await mySubmission(req, ['draft']);
  const n = (await one('SELECT count(*)::int AS n FROM gallery_uploads WHERE submission_id=$1', [s.id])).n;
  if (!n) throw new Bad('Add at least one photo.');
  // Marketing and Administrators' own photos go straight into the gallery (Eddie, Dec 14 2026). They still confirm photo
  // releases for any guests, children or other non-employees. Everyone else's photos wait for Marketing to approve.
  if (A.can(req.user, 'photos.manage')) {
    if (!bool(req.body?.releases)) throw new Bad('Confirm no guests, children or other non-employees appear, or that their photo releases are on file.');
    const album = await gal().publishSubmission(s, req.user.id);
    await audit(req.user.id, 'gallery.shared', `gallery_submission:${s.id}`, { photos: n, album, published: true });
    return res.json({ ok: true, photos: n, published: true, album });
  }
  await q(`UPDATE gallery_submissions SET status='pending', submitted_at=now() WHERE id=$1`, [s.id]);
  await audit(req.user.id, 'gallery.shared', `gallery_submission:${s.id}`, { photos: n, album: s.album_key });
  res.json({ ok: true, photos: n });
});
r.delete('/gallery-share/:id', async (req, res) => {
  const s = await mySubmission(req, ['draft', 'pending']);
  await q('DELETE FROM gallery_submissions WHERE id=$1', [s.id]);
  res.json({ ok: true });
});
// Approved shared photos: anyone signed in. Waiting ones: the person who shared them, or Marketing/admins.
r.get('/gallery-share/photo/:pid', async (req, res) => {
  const pid = int(req.params.pid, 'photo', { min: 1 });
  const p = await one(`SELECT ${req.query.size === 't' ? 'u.thumb_jpg' : 'u.full_jpg'} AS img, u.removed, s.status, s.employee_id
      FROM gallery_uploads u JOIN gallery_submissions s ON s.id=u.submission_id WHERE u.id=$1`, [pid]);
  const ok = p && ((p.status === 'approved' && !p.removed) || p.employee_id === req.user.id || A.can(req.user, 'photos.manage'));
  if (!ok) return res.status(404).json({ error: 'Not found.' });
  res.set('Cache-Control', 'private, max-age=86400').type('image/jpeg').send(p.img);
});

// Event photos (published albums) and profile photos, for signed-in people only. Never public static files.
r.get('/photos/:id', async (req, res) => {
  const id = int(req.params.id, 'id', { min: 1 });
  const thumb = req.query.size === 't';
  const p = await one(`SELECT ${thumb ? 'p.thumb_jpg' : 'p.full_jpg'} AS img, a.status FROM photos p JOIN photo_albums a ON a.id=p.album_id WHERE p.id=$1`, [id]);
  if (!p || (p.status !== 'published' && !A.can(req.user, 'photos.manage'))) return res.status(404).json({ error: 'Not found.' });
  res.set('Cache-Control', 'private, max-age=604800').type('image/jpeg').send(p.img);
});
r.get('/people/:id/photo', async (req, res) => {
  const id = int(req.params.id, 'id', { min: 1 });
  const p = await one('SELECT jpg FROM profile_photos WHERE employee_id=$1', [id]);
  if (!p) return res.status(404).json({ error: 'Not found.' });
  res.set('Cache-Control', 'private, max-age=3600').type('image/jpeg').send(p.jpg);
});

r.patch('/me', async (req, res) => {
  const b = req.body || {};
  const cur = await one('SELECT phone, text_consent_at FROM employees WHERE id=$1', [req.user.id]);
  const set = {};
  if (b.phone !== undefined) {
    const phone = str(b.phone, 'Phone', { max: 20, required: false });
    if (phone && !/^[0-9()+\-. ]{10,20}$/.test(phone)) throw new Bad('Phone number is not valid.');
    if (phone && !pii.normPhone(phone)) throw new Bad('Enter a 10-digit mobile number.');
    set.phone = pii.encrypt(phone);
    set.phone_hash = pii.phoneHash(phone);
    if (!phone) set.text_consent_at = null; // no phone, no texts
  }
  // Minimal data: personal email isn't collected any more. It can only be removed.
  if (b.personal_email !== undefined) {
    if (String(b.personal_email || '').trim()) throw new Bad('Personal email is no longer collected.');
    set.personal_email = null;
  }
  if (b.shirt_size !== undefined) set.shirt_size = b.shirt_size ? oneOf(b.shirt_size, 'Shirt size', SIZES) : null;
  // Names always show on "Who's going" (Eddie, Nov 15 2026): there is no hide-my-name setting, so show_name is ignored.
  // Phone numbers are stored encrypted, so compare and validate the plain numbers.
  const curPhone = pii.decrypt(cur.phone);
  const finalPhone = b.phone !== undefined ? (str(b.phone, 'Phone', { max: 20, required: false })) : curPhone;
  // Everyone is texted automatically (Eddie, Dec 13 2026); the switch on the profile is an opt-out.
  // A number on the STOP list stays off until the person turns texts back on themselves.
  const finalE164 = finalPhone ? sms.toE164(finalPhone) : null;
  const phoneChanged = b.phone !== undefined && pii.normPhone(finalPhone || '') !== pii.normPhone(curPhone || '');
  let textsOn = null; // null = no change asked
  // No in-app opt-out (Eddie, Dec 13 2026): texts stop only by replying STOP. The app can only turn them back on.
  if (b.text_consent !== undefined && bool(b.text_consent)) textsOn = true;
  if (textsOn && !finalPhone) throw new Bad('Add a mobile number to get texts.');
  if (textsOn && !finalE164) throw new Bad('Texts need a 10-digit US mobile number.');
  if (finalE164 && textsOn !== false) {
    const stopped = await sms.optedOut(finalE164);
    if (textsOn === true || (!stopped && (phoneChanged || !cur.text_consent_at))) {
      // Turned on, or a number that hasn't opted out: texts are on. A new number gets a fresh consent time.
      set.text_consent_at = (!phoneChanged && cur.text_consent_at) || new Date();
    } else if (stopped) set.text_consent_at = null;
  }
  if (textsOn === false) set.text_consent_at = null;
  const keys = Object.keys(set); // fixed whitelist above, never user-supplied column names
  if (keys.length) {
    await q(`UPDATE employees SET ${keys.map((k, i) => `${k}=$${i + 2}`).join(', ')}, updated_at=now() WHERE id=$1`,
      [req.user.id, ...keys.map(k => set[k])]);
  }
  if ('text_consent_at' in set && (!!set.text_consent_at !== !!cur.text_consent_at || (set.text_consent_at && set.text_consent_at !== cur.text_consent_at))) {
    await audit(req.user.id, set.text_consent_at ? 'texts.consented' : 'texts.stopped', `employee:${req.user.id}`,
      { via: textsOn === null ? 'auto_opt_in' : 'app', phone: sms.last4(finalE164 || finalPhone || curPhone || '') });
  }
  // Opting out in the app puts the number on the STOP list; turning texts back on takes it off.
  const offNum = finalE164 || sms.toE164(curPhone || '');
  if (textsOn === false && offNum) await sms.recordOptOut(offNum, 'app');
  if (textsOn === true && finalE164) await sms.recordOptIn(finalE164, 'app');
  res.json({ ok: true });
});

// ---------- profile check-in ----------
r.post('/me/confirm', async (req, res) => {
  await q('UPDATE employees SET info_confirmed_at=now() WHERE id=$1', [req.user.id]);
  await audit(req.user.id, 'profile.confirmed', `employee:${req.user.id}`);
  res.json({ ok: true });
});

// The employee suggests corrections; nothing changes until an admin approves.
r.post('/me/change-request', async (req, res) => {
  const b = req.body || {};
  const cur = await one('SELECT branch_id, department_id, title, manager_id FROM employees WHERE id=$1', [req.user.id]);
  const branchId = b.branch_id ? int(b.branch_id, 'Branch', { min: 1 }) : null;
  const deptId = b.department_id ? int(b.department_id, 'Department', { min: 1 }) : null;
  if (branchId && !(await one('SELECT id FROM branches WHERE id=$1', [branchId]))) throw new Bad('Branch not found.');
  if (deptId && !(await one('SELECT id FROM departments WHERE id=$1', [deptId]))) throw new Bad('Department not found.');
  const title = str(b.title, 'Title', { max: 80, required: false }) || null;
  // Managers are picked from the list (src/managers.js), never typed. "My manager isn't listed" needs a note with their name.
  const managerId = b.manager_id ? int(b.manager_id, 'Manager', { min: 1 }) : null;
  let manager = null;
  if (managerId) {
    if (managerId === req.user.id) throw new Bad("You can't pick yourself as your manager.");
    manager = await Managers.isManager(managerId);
    if (!manager) throw new Bad('Pick your manager from the list.');
  }
  let note = str(b.note, 'Note', { max: 500, required: false }) || null;
  // An older copy of the app may still send a typed name: keep it for the reviewer as a note, never as the manager.
  const typed = str(b.manager_name, 'Manager', { max: 120, required: false });
  if (typed && !managerId) note = [`Manager not in the list: ${typed}`, note].filter(Boolean).join('. ').slice(0, 500);
  if ((bool(b.manager_not_listed) || b.manager_not_listed === 'on') && !managerId && !note) throw new Bad("Tell us your manager's name in the note so an admin can add them.");
  const req0 = {
    branch_id: branchId && branchId !== cur.branch_id ? branchId : null,
    department_id: deptId && deptId !== cur.department_id ? deptId : null,
    title: title && title !== cur.title ? title : null,
    manager_id: managerId && managerId !== cur.manager_id ? managerId : null
  };
  if (!Object.values(req0).some(Boolean) && !note) throw new Bad('Change at least one detail, or tell us what is wrong in the note.');
  if (await one(`SELECT id FROM profile_requests WHERE employee_id=$1 AND status='pending'`, [req.user.id])) {
    throw new Bad('You already have a change waiting for review.', 409);
  }
  const row = await one(
    `INSERT INTO profile_requests (employee_id, branch_id, department_id, title, manager_id, manager_name, note) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id`,
    [req.user.id, req0.branch_id, req0.department_id, req0.title, req0.manager_id, req0.manager_id ? manager.name : null, note]);
  await q('UPDATE employees SET info_confirmed_at=now() WHERE id=$1', [req.user.id]);
  await audit(req.user.id, 'profile.change_requested', `profile_request:${row.id}`, { ...req0, note });
  res.json({ ok: true, id: row.id });
});

// ---------- lookups ----------
r.get('/meta', async (req, res) => {
  const [markets, branches, departments, nonprofits] = await Promise.all([
    many('SELECT id, name FROM markets ORDER BY id'),
    many('SELECT id, name, market_id FROM branches ORDER BY name'),
    many('SELECT id, name FROM departments ORDER BY name'),
    many('SELECT id, name, market_id FROM nonprofits ORDER BY name')
  ]);
  res.json({ markets, branches, departments, nonprofits, sizes: SIZES, guestSizes: GUEST_SIZES, impactRate: Number(await setting('impact_rate', 34.99)), today: today() });
});

// ---------- home ----------
r.get('/home', async (req, res) => {
  const year = today().slice(0, 4);
  const rate = Number(await setting('impact_rate', 34.99));
  const mine = await one(
    `SELECT COALESCE(sum(minutes),0)::int AS min FROM hours WHERE employee_id=$1 AND status='approved' AND date >= $2::date`,
    [req.user.id, `${year}-01-01`]);
  const mk = await one(
    `SELECT COALESCE(sum(h.minutes),0)::int AS min, COALESCE(sum(h.minutes) FILTER (WHERE h.otype='community'),0)::int AS comm
       FROM hours h JOIN employees e ON e.id=h.employee_id
      WHERE e.market_id=$1 AND h.status='approved' AND h.date >= $2::date`, [req.user.market_id, `${year}-01-01`]);
  const next = await one(
    `SELECT o.id, o.title, o.location, s.date, s.start_time, s.end_time, n.name AS nonprofit
       FROM signups su JOIN shifts s ON s.id=su.shift_id JOIN opportunities o ON o.id=s.opp_id LEFT JOIN nonprofits n ON n.id=o.nonprofit_id
      WHERE su.employee_id=$1 AND s.date >= $2::date AND o.status='published' ORDER BY s.date, s.start_time LIMIT 1`, [req.user.id, today()]);
  const pending = await one(`SELECT (SELECT count(*) FROM hours WHERE employee_id=$1 AND status='pending')::int
      + (SELECT count(*) FROM board_hours WHERE employee_id=$1 AND status='pending')::int AS n`, [req.user.id]);
  // Every employee sees their market and all of CNB. Executives also get each market broken out.
  const byMarket = await many(
    `SELECT m.id, m.name, COALESCE(sum(h.minutes),0)::int AS min, COALESCE(sum(h.minutes) FILTER (WHERE h.otype='community'),0)::int AS comm,
            count(DISTINCT h.employee_id)::int AS people
       FROM markets m LEFT JOIN employees e ON e.market_id=m.id
       LEFT JOIN hours h ON h.employee_id=e.id AND h.status='approved' AND h.date >= $1::date
      GROUP BY m.id, m.name ORDER BY m.id`, [`${year}-01-01`]);
  const cnbMin = byMarket.reduce((a, x) => a + x.min, 0), cnbComm = byMarket.reduce((a, x) => a + x.comm, 0);
  const cnbPeople = (await one(`SELECT count(DISTINCT employee_id)::int AS n FROM hours WHERE status='approved' AND date >= $1::date`, [`${year}-01-01`])).n;
  const exec = await A.isExecutive(req.user);
  const P = require('../points');
  const myPoints = (P.totals(await P.ledger({ employeeIds: [req.user.id], from: `${year}-01-01`, to: `${year}-12-31` }))[req.user.id] || { points: 0 }).points;
  res.json({ myPoints,
    year, myHours: mine.min / 60, market: req.user.market,
    marketHours: mk.min / 60, marketImpact: Math.round((mk.comm / 60) * rate), impactRate: rate,
    cnbHours: cnbMin / 60, cnbImpact: Math.round((cnbComm / 60) * rate), cnbPeople,
    markets: exec ? byMarket.map(x => ({ name: x.name, hours: x.min / 60, impact: Math.round((x.comm / 60) * rate), people: x.people })) : null,
    boards: (await one(`SELECT count(*)::int AS n FROM board_seats WHERE employee_id=$1 AND status='approved' AND is_current`, [req.user.id])).n,
    next, pendingHours: pending.n,
    // No shift yet: the next opportunity in their market that still has room, so Home always has something coming up.
    open: next ? null : await nextOpenOpp(req.user),
    // Culture Committee members see their next standing meeting on Home (null for everyone else).
    committeeMeeting: await require('./committee').nextFor(req.user)
  });
});

// ---------- opportunities ----------
async function nextOpenOpp(user) {
  const rows = await oppRows(`o.status='published' AND o.market_id=$1 AND EXISTS (SELECT 1 FROM shifts s WHERE s.opp_id=o.id AND s.date >= $2::date)`, [user.market_id], user.id);
  const o = rows.filter(x => !x.mine && !(x.cap > 0 && x.filled >= x.cap))
    .sort((a, b) => String(a.next_date).localeCompare(String(b.next_date)) || String(a.next_start || '').localeCompare(String(b.next_start || '')))[0];
  return o ? { id: o.id, title: o.title, location: o.location, nonprofit: o.nonprofit, date: o.next_date, start_time: o.next_start, end_time: o.next_end,
    left: o.cap > 0 ? o.cap - o.filled : null } : null;
}
async function oppRows(where, params, userId) {
  return many(
    `SELECT o.id, o.otype, o.title, o.location, o.address, o.description, o.collect_shirts, o.max_guests, o.cra, o.cra_lmi, o.cra_finance, o.market_id, m.name AS market,
            n.name AS nonprofit,
            (SELECT min(date) FROM shifts WHERE opp_id=o.id) AS first_date,
            (SELECT max(date) FROM shifts WHERE opp_id=o.id) AS last_date,
            (SELECT min(date) FROM shifts WHERE opp_id=o.id AND date >= $${params.length + 1}::date) AS next_date,
            (SELECT to_char(s.start_time,'HH24:MI') FROM shifts s WHERE s.opp_id=o.id AND s.date >= $${params.length + 1}::date ORDER BY s.date, s.start_time LIMIT 1) AS next_start,
            (SELECT to_char(s.end_time,'HH24:MI') FROM shifts s WHERE s.opp_id=o.id AND s.date >= $${params.length + 1}::date ORDER BY s.date, s.start_time LIMIT 1) AS next_end,
            (SELECT count(*)::int FROM shifts WHERE opp_id=o.id AND date >= $${params.length + 1}::date) AS nshifts,
            (SELECT COALESCE(sum(capacity),0)::int FROM shifts WHERE opp_id=o.id AND date >= $${params.length + 1}::date) AS cap,
            (SELECT ${SPOTS} FROM signups su JOIN shifts s ON s.id=su.shift_id WHERE s.opp_id=o.id AND s.date >= $${params.length + 1}::date) AS filled,
            EXISTS (SELECT 1 FROM signups su JOIN shifts s ON s.id=su.shift_id WHERE s.opp_id=o.id AND su.employee_id=$${params.length + 2} AND s.date >= $${params.length + 1}::date) AS mine
       FROM opportunities o JOIN markets m ON m.id=o.market_id LEFT JOIN nonprofits n ON n.id=o.nonprofit_id
      WHERE ${where}
      ORDER BY first_date NULLS LAST, o.id`, [...params, today(), userId]);
}

r.get('/opps', async (req, res) => {
  const all = req.query.market === 'all';
  const params = all ? [] : [req.user.market_id];
  const t = `$${params.length + 1}`; // oppRows appends today() as the next parameter
  let where = `o.status='published' AND EXISTS (SELECT 1 FROM shifts s WHERE s.opp_id=o.id AND s.date >= ${t}::date)`;
  if (!all) where += ' AND o.market_id=$1';
  res.json({ opps: await oppRows(where, params, req.user.id), market: all ? 'All markets' : req.user.market });
});

r.get('/opps/:id', async (req, res) => {
  const id = int(req.params.id, 'id', { min: 1 });
  const [o] = await oppRows(`o.id=$1 AND o.status='published'`, [id], req.user.id);
  if (!o) throw new Bad('That opportunity was not found.', 404);
  const shifts = await many(
    `SELECT s.id, s.label, s.date, to_char(s.start_time,'HH24:MI') AS start, to_char(s.end_time,'HH24:MI') AS "end", s.capacity,
            (SELECT ${SPOTS} FROM signups WHERE shift_id=s.id) AS filled,
            (SELECT id FROM signups WHERE shift_id=s.id AND employee_id=$2) AS my_signup,
            (SELECT guests FROM signups WHERE shift_id=s.id AND employee_id=$2) AS my_guests,
            (SELECT count(*)::int FROM waitlist WHERE shift_id=s.id) AS waiting,
            (SELECT id FROM waitlist WHERE shift_id=s.id AND employee_id=$2) AS my_wait,
            (SELECT count(*)::int FROM waitlist w2 WHERE w2.shift_id=s.id AND w2.created_at <= (SELECT created_at FROM waitlist WHERE shift_id=s.id AND employee_id=$2)) AS my_place
       FROM shifts s WHERE s.opp_id=$1 AND s.date >= $3::date ORDER BY s.date, s.start_time`, [id, req.user.id, today()]);
  // Who's going: everyone signed up (names can't be hidden, Eddie Nov 15 2026).
  const going = await many(
    `SELECT DISTINCT e.first_name, left(e.last_name,1) AS li
       FROM signups su JOIN shifts s ON s.id=su.shift_id JOIN employees e ON e.id=su.employee_id
      WHERE s.opp_id=$1 AND s.date >= $2::date ORDER BY 1 LIMIT 40`, [id, today()]);
  // Feature modules add their parts (requirements, teams...).
  const extra = {};
  for (const m of require('../modules').mods) if (m.oppExtras) Object.assign(extra, await m.oppExtras(id, req.user));
  res.json({ opp: o, shifts, going, ...extra });
});

r.post('/opps/:id/signup', async (req, res) => {
  const oppId = int(req.params.id, 'id', { min: 1 });
  const ids = Array.isArray(req.body?.shiftIds) ? req.body.shiftIds.map(x => int(x, 'Shift', { min: 1 })) : [];
  if (!ids.length) throw new Bad('Pick at least one shift.');
  const o = await one(`SELECT id, collect_shirts, max_guests, status FROM opportunities WHERE id=$1`, [oppId]);
  if (!o || o.status !== 'published') throw new Bad('That opportunity is not open.', 404);
  let size = null;
  if (o.collect_shirts) {
    size = req.body?.shirt_size ? oneOf(req.body.shirt_size, 'Shirt size', SIZES) : null;
    if (!size) throw new Bad('Pick a shirt size.');
  }
  // Guests: family or friends (not employees), by full name. Each takes a spot on every shift picked.
  const rawGuests = Array.isArray(req.body?.guests) ? req.body.guests : [];
  if (rawGuests.length > o.max_guests) throw new Bad(o.max_guests ? `You can bring up to ${o.max_guests} guest${o.max_guests > 1 ? 's' : ''} to this one.` : "This one is for employees only, so guests can't come.");
  const guests = rawGuests.map((g, i) => {
    const name = String(g?.name ?? '').trim().replace(/\s+/g, ' ').slice(0, 80);
    if (!/\S+ \S+/.test(name)) throw new Bad(`Add guest ${i + 1}'s first and last name.`);
    const gs = o.collect_shirts && g?.size ? oneOf(g.size, 'Shirt size', GUEST_SIZES) : null;
    if (o.collect_shirts && !gs) throw new Bad(`Pick a shirt size for ${name}.`);
    return gs ? { name, size: gs } : { name };
  });
  // Feature modules check their parts of the sign-up (guest age groups, team picks...) before anything is saved.
  const mods = require('../modules').mods;
  for (const m of mods) if (m.checkSignup) await m.checkSignup({ oppId, body: req.body || {}, rawGuests, guests, user: req.user });
  const party = 1 + guests.length;
  const waited = [];
  const added = await tx(async c => {
    const out = [];
    for (const sid of [...new Set(ids)]) {
      const s = (await c.query(`SELECT id, capacity, date FROM shifts WHERE id=$1 AND opp_id=$2 FOR UPDATE`, [sid, oppId])).rows[0];
      if (!s) throw new Bad('A shift was not found.');
      if (s.date < today()) throw new Bad('That shift already happened.');
      const n = (await c.query(`SELECT ${SPOTS} AS n FROM signups WHERE shift_id=$1`, [sid])).rows[0].n;
      const dup = (await c.query('SELECT 1 FROM signups WHERE shift_id=$1 AND employee_id=$2', [sid, req.user.id])).rows[0];
      if (dup) continue;
      if (n + party > s.capacity) {
        // Full: join the waitlist in sign-up order (first come, first served).
        await c.query('INSERT INTO waitlist (shift_id, employee_id, shirt_size, guests) VALUES ($1,$2,$3,$4) ON CONFLICT DO NOTHING', [sid, req.user.id, size, JSON.stringify(guests)]);
        waited.push(sid);
        continue;
      }
      await c.query('INSERT INTO signups (shift_id, employee_id, shirt_size, guests) VALUES ($1,$2,$3,$4)', [sid, req.user.id, size, JSON.stringify(guests)]);
      await c.query('DELETE FROM waitlist WHERE shift_id=$1 AND employee_id=$2', [sid, req.user.id]);
      out.push(sid);
    }
    return out;
  });
  // The size they just picked becomes their saved size, so next time the form asks "Same size?" (Eddie, Dec 15 2026).
  if (size) await q('UPDATE employees SET shirt_size=$2 WHERE id=$1', [req.user.id, size]);
  await audit(req.user.id, 'signup.add', `opp:${oppId}`, { shifts: added, waitlisted: waited, guests: guests.length });
  for (const m of mods) if (m.afterSignup) await m.afterSignup({ oppId, body: req.body || {}, guests, user: req.user, added, waited });
  res.json({ ok: true, added, waitlisted: waited });
});

r.delete('/signups/:id', async (req, res) => {
  const id = int(req.params.id, 'id', { min: 1 });
  const s = await one(
    `SELECT su.id, s.date, s.opp_id FROM signups su JOIN shifts s ON s.id=su.shift_id WHERE su.id=$1 AND su.employee_id=$2`, [id, req.user.id]);
  if (!s) throw new Bad('Sign-up not found.', 404);
  if (s.date < today()) throw new Bad('That shift already happened.');
  await tx(async c => {
    const shift = (await c.query('DELETE FROM signups WHERE id=$1 RETURNING shift_id', [id])).rows[0];
    await audit(req.user.id, 'signup.cancel', `opp:${s.opp_id}`, { signup: id }, c);
    if (shift) await promoteWaitlist(c, shift.shift_id);
  });
  res.json({ ok: true });
});

r.delete('/waitlist/:id', async (req, res) => {
  const id = int(req.params.id, 'id', { min: 1 });
  const w = await one('DELETE FROM waitlist WHERE id=$1 AND employee_id=$2 RETURNING shift_id', [id, req.user.id]);
  if (!w) throw new Bad('Not found.', 404);
  await audit(req.user.id, 'waitlist.leave', `shift:${w.shift_id}`);
  res.json({ ok: true });
});

// ---------- my activity ----------
r.get('/activity', async (req, res) => {
  const upcoming = await many(
    `SELECT su.id AS signup_id, o.id AS opp_id, o.title, o.location, n.name AS nonprofit, s.date,
            to_char(s.start_time,'HH24:MI') AS start, to_char(s.end_time,'HH24:MI') AS "end", s.label, su.shirt_size, su.from_waitlist, su.guests
       FROM signups su JOIN shifts s ON s.id=su.shift_id JOIN opportunities o ON o.id=s.opp_id LEFT JOIN nonprofits n ON n.id=o.nonprofit_id
      WHERE su.employee_id=$1 AND s.date >= $2::date ORDER BY s.date, s.start_time`, [req.user.id, today()]);
  const hours = await many(
    `SELECT * FROM (
       SELECT h.id, h.date, h.minutes, h.source, h.status, h.otype, h.decision_note, COALESCE(o.title, h.org_name) AS what, h.details,
              (SELECT count(*)::int FROM hours_photos hp WHERE hp.hours_id=h.id) AS photos, false AS board
         FROM hours h LEFT JOIN opportunities o ON o.id=h.opp_id WHERE h.employee_id=$1
       UNION ALL
       SELECT b.id, b.date, b.minutes, b.source, b.status, 'board', b.decision_note, COALESCE(b.org_name, 'Board service'), b.details, 0, true
         FROM board_hours b WHERE b.employee_id=$1) x
      ORDER BY date DESC, id DESC LIMIT 200`, [req.user.id]);
  const waiting = await many(
    `SELECT w.id AS wait_id, o.id AS opp_id, o.title, o.location, s.date, to_char(s.start_time,'HH24:MI') AS start, to_char(s.end_time,'HH24:MI') AS "end",
            (SELECT count(*)::int FROM waitlist w2 WHERE w2.shift_id=w.shift_id AND w2.created_at <= w.created_at) AS place
       FROM waitlist w JOIN shifts s ON s.id=w.shift_id JOIN opportunities o ON o.id=s.opp_id
      WHERE w.employee_id=$1 AND s.date >= $2::date ORDER BY s.date, s.start_time`, [req.user.id, today()]);
  // Year toggle and comparisons: approved volunteer hours by day, all years (board service stays separate),
  // and points earned per year. The hours list above stops at 200 rows, so totals never come from it.
  const byDay = Object.fromEntries((await many(
    `SELECT to_char(date,'YYYY-MM-DD') AS d, sum(minutes)::int AS m FROM hours
      WHERE employee_id=$1 AND status='approved' GROUP BY 1 ORDER BY 1`, [req.user.id])).map(x => [x.d, x.m]));
  const pointsByYear = {};
  for (const l of await Pts.ledger({ employeeIds: [req.user.id] })) {
    const y = l.date.slice(0, 4); pointsByYear[y] = Math.round(((pointsByYear[y] || 0) + l.points) * 100) / 100;
  }
  // Estimated hours for a stretch with no records (admin adjustment): only for this year view, kept apart from byDay
  // so the hours list, points and everything else stay on recorded hours. The page adds them in and labels them.
  const est = await Est.forEmployee(req.user.id);
  const estimates = est.map(e => ({ from: e.period_from, to: e.period_to, minutes: e.minutes, label: e.label }));
  res.json({ upcoming, hours, waiting, byDay, estDay: Est.spread(est), estimates, pointsByYear, today: today() });
});

// My points: every tracked hour and event this year, with what it earned.
const Pts = require('../points');
const Est = require('../estimates');
r.get('/points', async (req, res) => {
  const year = req.query.year ? int(req.query.year, 'Year', { min: 2000, max: 2100 }) : Number(today().slice(0, 4));
  const lines = await Pts.ledger({ employeeIds: [req.user.id], from: `${year}-01-01`, to: `${year}-12-31` });
  const t = Pts.totals(lines)[req.user.id] || { points: 0, volunteerPoints: 0, eventPoints: 0, boardPoints: 0, boardHours: 0 };
  const years = (await many(`SELECT DISTINCT y FROM (SELECT to_char(date,'YYYY') y FROM hours WHERE employee_id=$1 AND status='approved'
      UNION SELECT to_char(date,'YYYY') FROM event_hours WHERE employee_id=$1 UNION SELECT to_char(date,'YYYY') FROM board_hours WHERE employee_id=$1) x ORDER BY y DESC`, [req.user.id])).map(x => Number(x.y));
  res.json({ year, years: years.includes(year) ? years : [year, ...years].sort((a, b) => b - a), rules: await Pts.rules(), ...t, lines });
});

// Employee logs volunteering done outside the app (goes to approvals).
// At least one photo of the employee at the event is required (Eddie, Dec 13 2026). Board service is logged
// separately (POST /board-hours) and needs no photo.
const JPEG = buf => buf.length > 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff;
const MAX_HOUR_PHOTOS = 4;
function hourPhotos(list, reason) {
  const arr = Array.isArray(list) ? list : [];
  if (!arr.length && !reason) throw new Bad('Add at least one photo of you at the event, or tell us why there is no photo.');
  if (arr.length > MAX_HOUR_PHOTOS) throw new Bad(`Add up to ${MAX_HOUR_PHOTOS} photos.`);
  return arr.map((p, i) => {
    const full = Buffer.from(String(p?.full || ''), 'base64');
    const thumb = Buffer.from(String(p?.thumb || ''), 'base64');
    if (!JPEG(full) || !JPEG(thumb)) throw new Bad(`Photo ${i + 1} could not be read. Try a different photo.`);
    if (full.length > 1500 * 1024 || thumb.length > 250 * 1024) throw new Bad(`Photo ${i + 1} is too large.`);
    return { full, thumb };
  });
}
r.post('/hours', async (req, res) => {
  const b = req.body || {};
  const date = isoDate(b.date, 'Date');
  if (date > today()) throw new Bad("You can't log hours for a future date.");
  if (date < yearAgo()) throw new Bad('You can log hours from the last 12 months. For anything older, ask a coordinator to add it.');
  const minutes = Math.round(Number(b.hours) * 60);
  if (!Number.isFinite(minutes) || minutes < 15 || minutes > 12 * 60) throw new Bad('Hours must be between 0.25 and 12.');
  const org = await canonicalOrg(str(b.org_name, 'Organization', { max: 120 })); // merged-away names save under the kept name
  const details = str(b.details, 'What you did', { max: 1000 });
  const otype = oneOf(b.otype || 'community', 'Type', ['community', 'bank']);
  // No photo is allowed only with a reason (at least a few words).
  const reason = str(b.no_photo_reason, 'Why there is no photo', { max: 500, required: false }) || null;
  if (reason && reason.length < 10) throw new Bad('Tell us a bit more about why there is no photo.');
  const photos = hourPhotos(b.photos, reason);
  const h = await tx(async c => {
    const row = (await c.query(
      `INSERT INTO hours (employee_id, source, date, minutes, otype, org_name, details, status, created_by, cra_lmi, cra_finance, no_photo_reason)
       VALUES ($1,'self',$2,$3,$4,$5,$6,'pending',$1,$7,$8,$9) RETURNING id`, [req.user.id, date, minutes, otype, org, details, bool(b.cra_lmi), bool(b.cra_finance), photos.length ? null : reason])).rows[0];
    for (const p of photos) {
      await c.query('INSERT INTO hours_photos (hours_id, full_jpg, thumb_jpg, bytes) VALUES ($1,$2,$3,$4)', [row.id, p.full, p.thumb, p.full.length + p.thumb.length]);
    }
    return row;
  });
  await audit(req.user.id, 'hours.self_logged', `hours:${h.id}`, { minutes, date, photos: photos.length, no_photo: !photos.length });
  res.json({ ok: true, id: h.id });
});
// Proof photos: the employee who logged the hours, or someone who approves hours in that market.
r.get('/hours/:id/photos/:pid', async (req, res) => {
  const id = int(req.params.id, 'id', { min: 1 }), pid = int(req.params.pid, 'photo', { min: 1 });
  const p = await one(`SELECT ${req.query.size === 't' ? 'hp.thumb_jpg' : 'hp.full_jpg'} AS img, h.employee_id, e.market_id
      FROM hours_photos hp JOIN hours h ON h.id=hp.hours_id JOIN employees e ON e.id=h.employee_id WHERE hp.id=$2 AND hp.hours_id=$1`, [id, pid]);
  const m = p ? A.marketScope(req.user) : null;
  const ok = p && (p.employee_id === req.user.id || (A.can(req.user, 'hours.approve') && (!m || Number(m) === Number(p.market_id))));
  if (!ok) return res.status(404).json({ error: 'Not found.' });
  res.set('Cache-Control', 'private, max-age=86400').type('image/jpeg').send(p.img);
});

// ---------- board service ----------
// A board member is anyone with an approved, current board seat (added on their profile and approved by a
// coordinator, or added for them by a coordinator). They log board hours against that seat: no photo needed.
r.get('/my-boards', async (req, res) => {
  const seats = await many(`SELECT bs.id, bs.org_name, bs.title,
      (SELECT to_char(max(date),'YYYY-MM-DD') FROM board_hours WHERE board_seat_id=bs.id) AS last_logged,
      (SELECT round(COALESCE(sum(minutes),0)/60.0, 2)::float FROM board_hours WHERE board_seat_id=bs.id AND status='approved' AND date >= date_trunc('year', CURRENT_DATE)) AS hours_ytd
    FROM board_seats bs WHERE bs.employee_id=$1 AND bs.status='approved' AND bs.is_current ORDER BY bs.org_name`, [req.user.id]);
  res.json({ seats });
});
r.post('/board-hours', async (req, res) => {
  const b = req.body || {};
  const seatId = int(b.board_seat_id, 'Board', { min: 1 });
  const seat = await one(`SELECT id, org_name, title FROM board_seats WHERE id=$1 AND employee_id=$2 AND status='approved' AND is_current`, [seatId, req.user.id]);
  if (!seat) throw new Bad('Pick one of your approved boards.');
  const date = isoDate(b.date, 'Date');
  if (date > today()) throw new Bad("You can't log hours for a future date.");
  if (date < yearAgo()) throw new Bad('You can log hours from the last 12 months. For anything older, ask a coordinator to add it.');
  const minutes = Math.round(Number(b.hours) * 60);
  if (!Number.isFinite(minutes) || minutes < 15 || minutes > 12 * 60) throw new Bad('Hours must be between 0.25 and 12.');
  const details = str(b.details, 'What it was for', { max: 300, required: false }) || 'Board meeting';
  const row = await one(`INSERT INTO board_hours (employee_id, board_seat_id, date, minutes, org_name, details, source, status, created_by)
    VALUES ($1,$2,$3,$4,$5,$6,'self','pending',$1) RETURNING id`, [req.user.id, seat.id, date, minutes, seat.org_name, details]);
  await audit(req.user.id, 'board_hours.logged', `board_hours:${row.id}`, { minutes, date, seat: seat.id });
  res.json({ ok: true, id: row.id });
});

// ---------- games ----------
// Approved, unexpired items from the Content library, grouped by kind.
async function library(kinds) {
  const rows = await many(`SELECT c.id, c.kind, c.title, c.data, c.topic, c.featured FROM content_items c WHERE c.kind = ANY($1::text[]) AND ${C.USABLE} ORDER BY c.id`, [kinds]);
  const out = {}; for (const x of rows) (out[x.kind] ||= []).push(x);
  return out;
}
const ALL_GAMES = () => G.SOLO.concat(G.KNOW, P.DAILY);
// Knowledge games that have approved content right now.
async function readyKnow() {
  const lib = await library(['match_set', 'scenario', 'timeline']);
  const n = g => (lib[g.kind] || []).filter(x => !g.game || x.data.game === g.game).length;
  return G.KNOW.filter(g => n(g) >= (g.kind === 'scenario' ? 3 : 1)).map(({ kind, game, ...g }) => g);
}

r.get('/games', async (req, res) => {
  const week = G.isoWeek(); const day = today();
  const featured = G.featuredFor(week, await setting('featured_game', 'auto'));
  const [mine, board, todays, solved] = await Promise.all([
    many(`SELECT game, max(score)::int AS best, count(*)::int AS plays FROM game_plays WHERE employee_id=$1 AND week=$2 GROUP BY game`, [req.user.id, week]),
    // Top 5 this week on the featured game.
    many(`SELECT e.first_name || ' ' || left(e.last_name, 1) || '.' AS name,
                 e.id = $3 AS me, max(p.score)::int AS score
            FROM game_plays p JOIN employees e ON e.id=p.employee_id
           WHERE p.week=$1 AND p.game=$2 GROUP BY e.id ORDER BY score DESC, min(p.played_at) LIMIT 5`, [week, featured, req.user.id]),
    many(`SELECT game, score FROM game_plays WHERE employee_id=$1 AND day=$2`, [req.user.id, day]),
    many(`SELECT game, count(DISTINCT employee_id)::int AS n FROM game_plays WHERE day=$1 GROUP BY game`, [day])
  ]);
  const t = Object.fromEntries(todays.map(x => [x.game, x.score])); const s = Object.fromEntries(solved.map(x => [x.game, x.n]));
  res.json({ week, range: G.weekRange(), featured, next: G.nextAfter(featured), games: G.SOLO.concat(await readyKnow()), day,
    daily: P.DAILY.map(g => ({ ...g, today: t[g.key] ?? null, players: s[g.key] || 0 })),
    mine: Object.fromEntries(mine.map(m => [m.game, { best: m.best, plays: m.plays }])), board });
});

// What one person has already seen: Map(ref -> time in ms). Refs are prefixed with the game or kind.
async function seenMap(employeeId, prefix) {
  const rows = await many(`SELECT ref, seen_at FROM content_seen WHERE employee_id=$1 AND ref LIKE $2`, [employeeId, prefix + '%']);
  return new Map(rows.map(x => [x.ref.slice(prefix.length), new Date(x.seen_at).getTime()]));
}
const markSeen = (employeeId, refs) => (refs.length ? q(`INSERT INTO content_seen (employee_id, ref) SELECT $1, unnest($2::text[]) ON CONFLICT (employee_id, ref) DO UPDATE SET seen_at=now()`, [employeeId, refs]) : null);
// Next items of one kind for this person: featured ones they haven't seen first, then their own unseen order.
async function nextItems(employeeId, items, kind, n) {
  if (!items.length) return [];
  const seen = await seenMap(employeeId, kind + ':');
  const out = [];
  const feat = items.filter(x => x.featured && !seen.has(String(x.id)));
  for (const x of feat) if (out.length < n) out.push(x);
  const order = items.slice().sort((a, b) => P.hash(`${employeeId}:${a.id}`) - P.hash(`${employeeId}:${b.id}`));
  const fresh = order.filter(x => !seen.has(String(x.id)) && !out.includes(x));
  const stale = order.filter(x => seen.has(String(x.id)) && !out.includes(x)).sort((a, b) => seen.get(String(a.id)) - seen.get(String(b.id)));
  for (const x of fresh.concat(stale)) if (out.length < n) out.push(x);
  await markSeen(employeeId, out.map(x => `${kind}:${x.id}`));
  return out;
}

// What a game needs to start. Daily games: this person's puzzle for today (the next one they haven't
// seen). Other games: library content picked the same way.
r.get('/games/:key/today', async (req, res) => {
  const key = req.params.key; const day = today(); const me = req.user.id;
  if (!ALL_GAMES().some(g => g.key === key)) throw new Bad('That game is not in the library.', 404);
  const out = { day };
  if (P.DAILY.some(g => g.key === key)) {
    const lib = await library(['word', 'category_set']);
    let a = await one('SELECT seq, ref FROM puzzle_assign WHERE employee_id=$1 AND game=$2 AND day=$3', [me, key, day]);
    let puzzle = a ? P.build(key, a.ref, lib) : null;
    if (!puzzle) {
      // First visit today (or the library item behind today's puzzle was retired): pick the next one.
      const seq = a ? a.seq : ((await one('SELECT COALESCE(max(seq),0)::int AS n FROM puzzle_assign WHERE employee_id=$1 AND game=$2', [me, key])).n + 1);
      let ref = P.pickRef(key, { employeeId: me, seq, lib, seen: await seenMap(me, key + ':') });
      puzzle = P.build(key, ref, lib);
      if (!puzzle) { ref = P.pickRef(key, { employeeId: me, seq: seq + 1, lib: {}, seen: new Map() }); puzzle = P.build(key, ref, {}); }
      await q(`INSERT INTO puzzle_assign (employee_id, game, day, seq, ref) VALUES ($1,$2,$3,$4,$5) ON CONFLICT (employee_id, game, day) DO UPDATE SET ref=EXCLUDED.ref`, [me, key, day, seq, ref]);
      await markSeen(me, [`${key}:${ref}`]);
      a = { seq, ref };
    }
    out.puzzle = puzzle; out.number = a.seq;
    if (key === 'sunword') out.guesses = P.sunwordGuesses(lib);
    const mine = await one('SELECT score FROM game_plays WHERE employee_id=$1 AND day=$2 AND game=$3 ORDER BY id LIMIT 1', [me, day, key]);
    out.played = mine ? mine.score : null;
    // One fact per game per day, new to this person; stays the same if they reload.
    const facts = (await library(['fact'])).fact || [];
    if (facts.length) {
      const fa = await one('SELECT ref FROM puzzle_assign WHERE employee_id=$1 AND game=$2 AND day=$3', [me, 'fact:' + key, day]);
      let f = fa && facts.find(x => 'f' + x.id === fa.ref);
      if (!f) {
        [f] = await nextItems(me, facts, 'fact', 1);
        await q(`INSERT INTO puzzle_assign (employee_id, game, day, seq, ref) VALUES ($1,$2,$3,0,$4) ON CONFLICT (employee_id, game, day) DO UPDATE SET ref=EXCLUDED.ref`, [me, 'fact:' + key, day, 'f' + f.id]);
      }
      out.fact = { text: f.data.fact, link: f.data.link || null, featured: f.featured };
    }
  } else if (key === 'quiz') {
    // Up to 3 library questions: this month's priority first, then ones this person hasn't seen.
    const items = await nextItems(me, (await library(['question'])).question || [], 'question', 3);
    out.questions = items.map(x => ({ q: x.data.question, a: [x.data.answer, ...x.data.wrong], why: x.data.explanation || '', featured: x.featured }));
  } else if (key === 'scramble') {
    const pool = ((await library(['word'])).word || []).filter(x => x.data.clue && x.data.word.length >= 4 && x.data.word.length <= 10);
    out.words = (await nextItems(me, pool, 'scramble', 3)).map(x => [x.data.word, x.data.clue]);
  } else if (key === 'whocall') {
    const items = await nextItems(me, (await library(['scenario'])).scenario || [], 'scenario', 5);
    out.questions = items.map(x => ({ q: x.data.question, a: [x.data.answer, ...x.data.wrong], why: x.data.explanation || '', featured: x.featured }));
  } else if (key === 'branches' || key === 'products') {
    // One match set this person hasn't played (Product of the Month first when it's marked this month's priority).
    const game = key === 'branches' ? 'branch' : 'product';
    const pool = ((await library(['match_set'])).match_set || []).filter(x => x.data.game === game);
    const [m] = await nextItems(me, pool, 'mset', 1);
    if (m) out.set = { title: m.title, prompt: m.data.prompt || '', pairs: m.data.pairs, featured: m.featured };
  } else if (key === 'timeline') {
    const [t] = await nextItems(me, (await library(['timeline'])).timeline || [], 'timeline', 1);
    if (t) out.timeline = { title: t.title, events: t.data.events, featured: t.featured };
  } else if (key === 'match') {
    // The next photo set this person hasn't played.
    const [ps] = await nextItems(me, (await library(['photo_set'])).photo_set || [], 'photos', 1);
    if (ps) {
      const ids = await many(`SELECT p.id FROM photos p JOIN photo_albums a ON a.id=p.album_id WHERE a.status='published' AND p.id = ANY($1::int[])`, [ps.data.photo_ids]);
      if (ids.length >= 8) out.photos = { title: ps.title, ids: ids.map(x => x.id) };
    }
  }
  res.json(out);
});

r.post('/games/:key/play', async (req, res) => {
  const game = ALL_GAMES().find(g => g.key === req.params.key);
  if (!game) throw new Bad('That game is not in the library.');
  const score = int(req.body?.score, 'Score', { min: 0, max: game.max });
  const week = G.isoWeek(); const day = today();
  if (P.DAILY.some(g => g.key === game.key)) {
    // Daily puzzles count once a day: the first finish is your score for today.
    const had = await one('SELECT score FROM game_plays WHERE employee_id=$1 AND day=$2 AND game=$3 ORDER BY id LIMIT 1', [req.user.id, day, game.key]);
    if (had) return res.json({ ok: true, best: had.score, already: true });
    await q(`INSERT INTO game_plays (employee_id, game, week, score, day) VALUES ($1,$2,$3,$4,$5)`, [req.user.id, game.key, week, score, day]);
    const n = await one('SELECT count(DISTINCT employee_id)::int AS n FROM game_plays WHERE day=$1 AND game=$2', [day, game.key]);
    return res.json({ ok: true, best: score, players: n.n });
  }
  await q(`INSERT INTO game_plays (employee_id, game, week, score) VALUES ($1,$2,$3,$4)`, [req.user.id, game.key, week, score]);
  const b = await one(`SELECT max(score)::int AS best FROM game_plays WHERE employee_id=$1 AND week=$2 AND game=$3`, [req.user.id, week, game.key]);
  res.json({ ok: true, best: b.best });
});

// ---------- board seats ----------
function seatInput(b) {
  const start = isoDate(b.start_date, 'Start date');
  const isCurrent = bool(b.is_current);
  const end = isCurrent ? null : isoDate(b.end_date, 'End date');
  if (end && end < start) throw new Bad('End date must be after the start date.');
  return {
    org_name: str(b.org_name, 'Organization', { max: 120 }), title: str(b.title, 'Your title', { max: 80 }),
    is_current: isCurrent, start_date: start, end_date: end,
    description: str(b.description, 'Description', { max: 1000 }),
    cra_lmi: bool(b.cra_lmi), cra_finance: bool(b.cra_finance)
  };
}
r.get('/board-seats', async (req, res) => {
  res.json({ rows: await many(`SELECT * FROM board_seats WHERE employee_id=$1 ORDER BY is_current DESC, start_date DESC`, [req.user.id]) });
});
r.post('/board-seats', async (req, res) => {
  const s = seatInput(req.body || {});
  s.org_name = await canonicalOrg(s.org_name);
  const row = await one(
    `INSERT INTO board_seats (employee_id, org_name, title, is_current, start_date, end_date, description, cra_lmi, cra_finance)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id`,
    [req.user.id, s.org_name, s.title, s.is_current, s.start_date, s.end_date, s.description, s.cra_lmi, s.cra_finance]);
  await audit(req.user.id, 'board_seat.added', `board_seat:${row.id}`, { org: s.org_name });
  res.json({ ok: true, id: row.id });
});
// Editing sends the seat back for review.
r.put('/board-seats/:id', async (req, res) => {
  const id = int(req.params.id, 'id', { min: 1 });
  const s = seatInput(req.body || {});
  s.org_name = await canonicalOrg(s.org_name);
  const u = await q(
    `UPDATE board_seats SET org_name=$3, title=$4, is_current=$5, start_date=$6, end_date=$7, description=$8, cra_lmi=$9, cra_finance=$10,
            status='pending', decided_by=NULL, decided_at=NULL, decision_note=NULL, updated_at=now()
      WHERE id=$1 AND employee_id=$2`,
    [id, req.user.id, s.org_name, s.title, s.is_current, s.start_date, s.end_date, s.description, s.cra_lmi, s.cra_finance]);
  if (!u.rowCount) throw new Bad('Not found.', 404);
  await audit(req.user.id, 'board_seat.updated', `board_seat:${id}`);
  res.json({ ok: true });
});
r.delete('/board-seats/:id', async (req, res) => {
  const id = int(req.params.id, 'id', { min: 1 });
  const u = await q('DELETE FROM board_seats WHERE id=$1 AND employee_id=$2', [id, req.user.id]);
  if (!u.rowCount) throw new Bad('Not found.', 404);
  await audit(req.user.id, 'board_seat.removed', `board_seat:${id}`);
  res.json({ ok: true });
});

// ---------- volunteer résumé ----------
r.get('/resume', async (req, res) => {
  res.json(await require('../resume').resumeData(req.user.id));
});
// The polished one- to two-page PDF on CNB letterhead.
r.get('/resume.pdf', async (req, res) => {
  const R = require('../resume');
  const d = await R.resumeData(req.user.id);
  const pdf = await R.resumePdf(d);
  const file = `CNB Volunteer Resume - ${d.me.first_name} ${d.me.last_name}.pdf`.replace(/[^\w .-]/g, '');
  res.set('Cache-Control', 'no-store').type('application/pdf')
    .set('Content-Disposition', `${req.query.download ? 'attachment' : 'inline'}; filename="${file}"`).send(pdf);
});

module.exports = r;
