'use strict';
// Terms and disclosures (Eddie, Dec 13 2026). Everyone accepts them the first time they sign in, and again
// whenever an admin publishes a new version. Accepting includes agreeing to texts. Declining blocks the
// app and puts the person on the admins' "Declined terms" list so someone can reach out.
const { q, one, many, setting, audit } = require('./db');

// Draft wording for Compliance and HR to review. Admins can edit and publish it under Settings.
const DEFAULT_TEXT = `Welcome to CNB Community Connection, Community National Bank's app for volunteering, events, training and team news.

By using Community Connection, you agree to:

1. Use it for CNB purposes. Use the app to take part in CNB volunteering, events, training and culture programs, for your benefit as a CNB employee.

2. Keep CNB information inside CNB. Do not share what you see here (coworker names, schedules, photos, bank information, training content or reports) with anyone outside the bank, including competitors and the media. CNB's Code of Conduct and confidentiality policies apply here just as they do at work.

3. Be accurate. Hours, photos and other details you submit must be true. Photos you submit to prove volunteer hours must show you at the event.

4. Be respectful. Only share photos and comments you would be comfortable sharing at work.

Text messages and other notices
By selecting "I agree to receive text messages" you agree that Community National Bank may send automated text messages about Community Connection (volunteer shift reminders, event updates and program news) to the mobile number on your profile. Message frequency varies; usually no more than one text a day. Message and data rates may apply. Reply HELP for help. You can reply STOP at any time to stop texts; when you do, the Community Connection team is told so someone can follow up with you. Texts are part of using Community Connection, so the app itself has no separate opt-out switch. CNB also contacts you by email at your CNB work email and, if you turn them on, by app notifications on your phone.

Privacy
Community Connection keeps only what it needs: your work details from HR, the hours and events you take part in, and a mobile number for texts. Contact details are encrypted and are seen only by administrators who need them.

If you choose not to agree, you will not be able to use Community Connection, and an administrator will contact you to talk it through. You can sign in again at any time to agree.`;

async function current() {
  const version = Number(await setting('terms_version', 1)) || 1;
  const text = String(await setting('terms_text', '') || '') || DEFAULT_TEXT;
  const updated = await setting('terms_updated_on', null);
  return { version, text, updated };
}

// What the signed-in person still has to do (null when they're all set).
async function stateFor(userId) {
  const c = await current();
  const e = await one('SELECT terms_version, terms_declined_at FROM employees WHERE id=$1', [userId]);
  if (e && Number(e.terms_version || 0) >= c.version) return null;
  return { version: c.version, text: c.text, updated: c.updated, declinedBefore: !!(e && e.terms_declined_at) };
}

// Express middleware for /api (after loadUser): until the current terms are accepted, only sign-in,
// password, two-step and the terms themselves work. TERMS_GATE=off is for the automated tests only.
const OPEN = [/^\/me$/, /^\/me\/password$/, /^\/logout$/, /^\/login$/, /^\/public-config$/, /^\/terms$/, /^\/terms\/(accept|decline)$/, /^\/mfa(\/|$)/];
async function gate(req, res, next) {
  try {
    if (process.env.TERMS_GATE === 'off' || !req.user || req.user.must_change || req.viewAs) return next();
    if (OPEN.some(re => re.test(req.path))) return next();
    if (req._termsOk === undefined) req._termsOk = !(await stateFor(req.user.id));
    if (req._termsOk) return next();
    res.status(428).json({ error: 'Please review and accept the terms and disclosures first.', terms: true });
  } catch (e) { next(e); }
}

async function record(employeeId, version, accepted, texts) {
  await q('INSERT INTO terms_responses (employee_id, version, accepted, texts) VALUES ($1,$2,$3,$4)', [employeeId, version, accepted, texts]);
  if (accepted) await q('UPDATE employees SET terms_version=$2, terms_accepted_at=now(), terms_declined_at=NULL, terms_followup_at=NULL, updated_at=now() WHERE id=$1', [employeeId, version]);
  else await q('UPDATE employees SET terms_declined_at=now(), terms_followup_at=NULL, updated_at=now() WHERE id=$1', [employeeId]);
  await audit(employeeId, accepted ? 'terms.accepted' : 'terms.declined', `employee:${employeeId}`, { version, texts });
}

// People who declined (or stopped texts after agreeing) and haven't been followed up yet.
async function declined(marketId) {
  return many(`SELECT e.id, e.first_name, e.last_name, e.emp_no, m.name AS market, b.name AS branch, e.terms_declined_at
      FROM employees e JOIN markets m ON m.id=e.market_id LEFT JOIN branches b ON b.id=e.branch_id
     WHERE e.active AND e.terms_declined_at IS NOT NULL AND e.terms_followup_at IS NULL AND ($1::int IS NULL OR e.market_id=$1)
     ORDER BY e.terms_declined_at DESC`, [marketId]);
}

module.exports = { DEFAULT_TEXT, current, stateFor, gate, record, declined };
