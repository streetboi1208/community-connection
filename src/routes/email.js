'use strict';
// Email from the bank.
//   /api/admin/email   writers (Culture Committee, Marketing) save drafts; Administrators send
//   /api/email-prefs   an employee turns Community Connection emails on or off
//   /email/stop        the "stop these emails" link (no sign-in; the link carries a personal token)
const express = require('express');
const { q, one, many, audit } = require('../db');
const A = require('../auth');
const { Bad, int, str, bool } = require('../util');
const M = require('../mail');
// Contact details may be encrypted (data-protection change). Work either way.
const pii = (() => { try { return require('../pii'); } catch { return { decrypt: v => v }; } })();

const write = A.requirePerm('email.draft', 'email.send');
const send = A.requirePerm('email.send');

function readDraft(b) {
  const subject = str(b.subject, 'Subject', { max: M.LIMITS.subject });
  const body = str(b.body, 'Message', { max: M.LIMITS.body });
  const label = str(b.button_label, 'Button text', { max: 40, required: false });
  const url = str(b.button_url, 'Button link', { max: 500, required: false });
  if (url && !/^https:\/\/[^\s<>"']+$/.test(url)) throw new Bad('The button link must start with https://');
  return { subject, body, button_label: label, button_url: url, audience: M.cleanAudience(b.audience) };
}
const withNames = `SELECT m.*, c.first_name || ' ' || c.last_name AS created_name, s.first_name || ' ' || s.last_name AS sent_name,
    (SELECT count(*) FROM email_recipients r WHERE r.message_id=m.id)::int AS n_all,
    (SELECT count(*) FROM email_recipients r WHERE r.message_id=m.id AND r.status='sent')::int AS n_sent,
    (SELECT count(*) FROM email_recipients r WHERE r.message_id=m.id AND r.status='failed')::int AS n_failed,
    (SELECT count(*) FROM email_recipients r WHERE r.message_id=m.id AND r.status='skipped')::int AS n_skipped,
    (SELECT count(*) FROM email_recipients r WHERE r.message_id=m.id AND r.status='pending')::int AS n_pending
  FROM email_messages m LEFT JOIN employees c ON c.id=m.created_by LEFT JOIN employees s ON s.id=m.sent_by`;

// ---------- admins ----------
const adm = express.Router();

adm.get('/', write, async (req, res) => {
  const rows = await many(`${withNames} ORDER BY COALESCE(m.sent_at, m.updated_at) DESC LIMIT 100`);
  const everyone = M.counts(await M.resolveAudience({}));
  const optouts = await one(`SELECT count(*)::int AS n FROM employees WHERE active AND email_optout_at IS NOT NULL`);
  res.json({ service: M.publicConfig(), everyone, optouts: optouts.n, rows, canSend: A.can(req.user, 'email.send') });
});

adm.get('/options', write, async (req, res) => {
  const [markets, departments, branches, opps] = await Promise.all([
    many(`SELECT id, name FROM markets ORDER BY name`), many(`SELECT id, name FROM departments ORDER BY name`),
    many(`SELECT id, name FROM branches ORDER BY name`),
    many(`SELECT o.id, o.title, min(sh.date) AS date FROM opportunities o JOIN shifts sh ON sh.opp_id=o.id
           WHERE o.status='published' AND sh.date >= CURRENT_DATE - 14 GROUP BY o.id ORDER BY min(sh.date) LIMIT 60`)]);
  res.json({ markets, departments, branches, opps, groups: [['committee', 'Culture Committee'], ['officers', 'Officers'], ['roles', 'People with an app role'], ['supervisors', 'Supervisors (anyone with reports)']] });
});

// How many people an audience reaches (counts only, never names or addresses).
adm.post('/reach', write, async (req, res) => res.json(M.counts(await M.resolveAudience(req.body && req.body.audience, { attachment: req.body && req.body.attachment }))));

adm.get('/:id', write, async (req, res) => {
  const m = await one(`${withNames} WHERE m.id=$1`, [int(req.params.id, 'id', { min: 1 })]);
  if (!m) throw new Bad('Not found.', 404);
  const reach = m.status === 'draft' ? M.counts(await M.resolveAudience(m.audience, { attachment: m.attachment })) : null;
  const failures = await many(`SELECT e.first_name || ' ' || e.last_name AS who, r.error FROM email_recipients r JOIN employees e ON e.id=r.employee_id
     WHERE r.message_id=$1 AND r.status='failed' ORDER BY r.id LIMIT 50`, [m.id]);
  const preview = M.render({ subject: m.subject, body: m.body, button: { label: m.button_label, url: m.button_url } },
    { firstName: req.user.first_name || 'there', unsubUrl: M.unsubUrl('example') || '#' });
  const attachment = m.attachment ? { kind: m.attachment, label: M.ATTACHMENTS[m.attachment], period: m.attach_period } : null;
  res.json({ message: m, reach, failures, attachment, preview: preview.html, service: M.publicConfig(), canSend: A.can(req.user, 'email.send') });
});

adm.post('/', write, async (req, res) => {
  const d = readDraft(req.body || {});
  const r = await one(`INSERT INTO email_messages (subject, body, button_label, button_url, audience, created_by, updated_by)
    VALUES ($1,$2,$3,$4,$5,$6,$6) RETURNING id`, [d.subject, d.body, d.button_label, d.button_url, JSON.stringify(d.audience), req.user.id]);
  await audit(req.user.id, 'email.draft.created', `email:${r.id}`, { subject: d.subject });
  res.json({ id: r.id });
});

adm.put('/:id', write, async (req, res) => {
  const id = int(req.params.id, 'id', { min: 1 });
  const d = readDraft(req.body || {});
  const r = await q(`UPDATE email_messages SET subject=$2, body=$3, button_label=$4, button_url=$5, audience=$6, updated_by=$7, updated_at=now()
    WHERE id=$1 AND status='draft'`, [id, d.subject, d.body, d.button_label, d.button_url, JSON.stringify(d.audience), req.user.id]);
  if (!r.rowCount) throw new Bad('Only drafts can be changed.', 409);
  await audit(req.user.id, 'email.draft.updated', `email:${id}`, { subject: d.subject });
  res.json({ ok: true });
});

adm.delete('/:id', write, async (req, res) => {
  const id = int(req.params.id, 'id', { min: 1 });
  const r = await q(`DELETE FROM email_messages WHERE id=$1 AND status='draft'`, [id]);
  if (!r.rowCount) throw new Bad('Only drafts can be deleted. Sent emails stay in the log.', 409);
  await audit(req.user.id, 'email.draft.deleted', `email:${id}`);
  res.json({ ok: true });
});

// Send a test copy to your own work email. Works once the service is set up, before MAIL_LIVE, so IT can
// check that the DNS records pass before anything goes to everyone.
const testLog = new Map();
adm.post('/:id/test', send, async (req, res) => {
  const id = int(req.params.id, 'id', { min: 1 });
  const m = await one(`SELECT * FROM email_messages WHERE id=$1`, [id]);
  if (!m) throw new Bad('Not found.', 404);
  const c = M.config();
  if (!c.configured) throw new Bad('The sending service is not set up yet, so the email stays a draft.', 409);
  const recent = (testLog.get(req.user.id) || []).filter(t => t > Date.now() - 3600000);
  if (recent.length >= M.LIMITS.testsPerHour) throw new Bad('That\'s a lot of test emails. Try again in an hour.', 429);
  const me = await one(`SELECT first_name, work_email FROM employees WHERE id=$1`, [req.user.id]);
  const to = pii.decrypt(me.work_email);
  if (!to || !M.allowed(to, c.domains)) throw new Bad('Your profile has no CNB work email, so there\'s nowhere to send a test.');
  testLog.set(req.user.id, [...recent, Date.now()]);
  const url = M.unsubUrl(await M.unsubToken(req.user.id));
  const msg = M.render({ subject: '[Test] ' + m.subject, body: m.body, button: { label: m.button_label, url: m.button_url } }, { firstName: me.first_name, unsubUrl: url });
  let attachments = [], note = '';
  if (m.attachment) {
    try { attachments = await M.attachmentFor(m.attachment, m.attach_period, req.user.id); note = ' It has your own PDF attached, so you can see what each person gets.'; }
    catch { note = ' No PDF is attached to the test because no one reports to you; each supervisor gets their own team overview.'; }
  }
  try {
    await M.deliver(to, { ...msg, unsubUrl: url, attachments });
  } catch (e) {
    await audit(req.user.id, 'email.test.failed', `email:${id}`, { error: String(e.message).slice(0, 200) });
    throw new Bad(e.message, 502);
  }
  await audit(req.user.id, 'email.test.sent', `email:${id}`);
  res.json({ ok: true, message: `Test sent to your work email from ${c.from}.${note} Check that it arrived in your inbox (not junk).` });
});

adm.post('/:id/send', send, async (req, res) => {
  const id = int(req.params.id, 'id', { min: 1 });
  const c = M.config();
  if (!c.live) throw new Bad(c.configured ? 'Sending is set up but not turned on yet (MAIL_LIVE). The email stays a draft.' : 'The sending service is not set up yet, so the email stays a draft.', 409);
  const m = await one(`SELECT * FROM email_messages WHERE id=$1`, [id]);
  if (!m) throw new Bad('Not found.', 404);
  if (m.status !== 'draft') throw new Bad('This email was already sent.', 409);
  const reach = await M.resolveAudience(m.audience, { attachment: m.attachment });
  if (!reach.reach.length) throw new Bad('No one in this audience can get email.');
  const expected = Number(req.body && req.body.expected);
  if (expected !== reach.reach.length) throw new Bad(`The number of people changed to ${reach.reach.length}. Check the count and send again.`, 409);
  const started = await q(`UPDATE email_messages SET status='sending', sent_by=$2, sent_at=now(), provider=$3, recipient_count=$4 WHERE id=$1 AND status='draft'`,
    [id, req.user.id, c.provider, reach.reach.length]);
  if (!started.rowCount) throw new Bad('This email was already sent.', 409);
  await q(`INSERT INTO email_recipients (message_id, employee_id) SELECT $1, unnest($2::int[]) ON CONFLICT DO NOTHING`, [id, reach.reach.map(x => x.id)]);
  await audit(req.user.id, 'email.sent', `email:${id}`, { subject: m.subject, people: reach.reach.length, provider: c.provider, audience: m.audience, attachment: m.attachment || null, period: m.attach_period || null });
  M.kick();
  res.json({ ok: true, people: reach.reach.length, minutes: Math.ceil(reach.reach.length / c.perMin) });
});

// ---------- employees ----------
const emp = express.Router();
emp.use(A.requireUser);
emp.get('/', async (req, res) => {
  const r = await one(`SELECT work_email IS NOT NULL AS has_work_email, email_optout_at FROM employees WHERE id=$1`, [req.user.id]);
  res.json({ hasWorkEmail: r.has_work_email, on: !r.email_optout_at, from: M.config().from });
});
emp.put('/', async (req, res) => {
  const on = bool(req.body && req.body.on);
  const r = await q(`UPDATE employees SET email_optout_at = CASE WHEN $2 THEN NULL ELSE COALESCE(email_optout_at, now()) END WHERE id=$1`, [req.user.id, on]);
  if (!r.rowCount) throw new Bad('Not found.', 404);
  await audit(req.user.id, on ? 'email.optin' : 'email.optout', `employee:${req.user.id}`, { source: 'profile' });
  res.json({ ok: true });
});

// ---------- the stop-these-emails link (public) ----------
const pub = express.Router();
pub.use(express.urlencoded({ extended: false, limit: '4kb' }));
const page = (title, inner) => `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex">
<title>${title}</title><style>body{margin:0;font-family:Arial,Helvetica,sans-serif;background:#f3f4f6;color:#1f2933}header{background:#0B2341;color:#fff;padding:16px 20px;font-weight:bold}
main{max-width:520px;margin:24px auto;background:#fff;border-radius:8px;padding:24px}button{background:#CC0000;color:#fff;border:0;border-radius:6px;padding:12px 20px;font-size:16px;font-weight:bold;cursor:pointer}</style></head>
<body><header>CNB Community Connection</header><main>${inner}</main></body></html>`;
const tokenOk = t => typeof t === 'string' && /^[A-Za-z0-9_-]{20,64}$/.test(t);
pub.get('/stop', async (req, res) => {
  res.set('Cache-Control', 'no-store').set('Referrer-Policy', 'no-referrer');
  const t = req.query.t;
  const who = tokenOk(t) ? await one(`SELECT id, email_optout_at FROM employees WHERE email_token=$1`, [t]) : null;
  if (!who) return res.status(404).send(page('Link not recognized', '<h1>That link didn\'t work</h1><p>Sign in to Community Connection and turn emails off under Profile.</p>'));
  if (who.email_optout_at) return res.send(page('Emails stopped', '<h1>You\'re all set</h1><p>Community Connection emails are already off for you. You can turn them back on under Profile in the app.</p>'));
  res.send(page('Stop these emails', `<h1>Stop Community Connection emails?</h1><p>You won't get emails from the Culture Committee through Community Connection. You can turn them back on under Profile in the app.</p>
    <form method="post" action="/email/stop"><input type="hidden" name="t" value="${t}"><button type="submit">Stop these emails</button></form>`));
});
pub.post('/stop', async (req, res) => {
  res.set('Cache-Control', 'no-store');
  const t = (req.body && req.body.t) || req.query.t; // body for the button; query for one-click List-Unsubscribe
  const who = tokenOk(t) ? await one(`UPDATE employees SET email_optout_at = COALESCE(email_optout_at, now()) WHERE email_token=$1 RETURNING id`, [t]) : null;
  if (!who) return res.status(404).send(page('Link not recognized', '<h1>That link didn\'t work</h1><p>Sign in to Community Connection and turn emails off under Profile.</p>'));
  await audit(who.id, 'email.optout', `employee:${who.id}`, { source: 'link' });
  res.send(page('Emails stopped', '<h1>Done</h1><p>You won\'t get Community Connection emails anymore. You can turn them back on under Profile in the app.</p>'));
});

module.exports = { adm, emp, pub };
