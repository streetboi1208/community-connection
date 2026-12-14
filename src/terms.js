'use strict';
// Terms and disclosures (Eddie, Dec 13 2026). Everyone accepts them the first time they sign in, and again
// whenever an admin publishes a new version. Accepting includes agreeing to texts. Declining blocks the
// app and puts the person on the admins' "Declined terms" list so someone can reach out.
const { q, one, many, setting, audit } = require('./db');

// Rules 2 and 4 were revised Dec 13 2026 (Eddie): employees are encouraged to share event photos and videos with
// family and friends; only harmful sharing, coworkers' personal details and bank business stay off limits.
// Rules restrict personal details, not coworker names or working conditions (National Labor Relations Act).
const OLD_RULE_2 = "2. Keep CNB information inside CNB. Do not share what you see here (coworker names, schedules, photos, bank information, training content or reports) with anyone outside the bank, including competitors and the media. CNB's Code of Conduct and confidentiality policies apply here just as they do at work.";
const OLD_RULE_4 = '4. Be respectful. Only share photos and comments you would be comfortable sharing at work.';
const RULE_2 = `2. Share our moments, protect our information. We want you to save and share photos and videos from CNB events with your family and friends, including on your personal social media. When you share, please:
   - Keep coworkers' personal details private. That means phone numbers, addresses, schedules and anything else from their profiles.
   - Keep bank business private: customer information, bank information, reports, training content, and anything marked internal.
   - Respect the people in the picture. Don't post a photo a coworker has asked you not to share, and take a post down if a coworker or CNB asks you to. Only share photos of people a nonprofit serves, especially children, if the nonprofit allows it.
   - Represent CNB honestly. Don't edit photos or write captions that misrepresent CNB, speak for the bank, or suggest CNB endorses a cause, candidate or product. Send media and press questions to Marketing.
   - Keep the app itself private. Don't share your sign-in or give anyone outside CNB access to Community Connection.
CNB's Code of Conduct and social media policy apply here just as they do at work.`;
const RULE_4 = `4. Be respectful. Only post photos and comments you'd be comfortable sharing at work. Never use anything from Community Connection to embarrass, harass or harm a coworker, a nonprofit partner or CNB.`;

// Draft wording for Compliance and HR to review. Admins can edit and publish it under Settings.
const DEFAULT_TEXT = `Welcome to CNB Community Connection, Community National Bank's app for volunteering, events, training and team news.

By using Community Connection, you agree to:

1. Use it for CNB purposes. Use the app to take part in CNB volunteering, events, training and culture programs, for your benefit as a CNB employee.

${RULE_2}

3. Be accurate. Hours, photos and other details you submit must be true. Photos you submit to prove volunteer hours must show you at the event.

${RULE_4}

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

// One-time update for the Dec 13 2026 photo-sharing revision (run from db/migrate.js). If an admin saved their
// own copy of the old wording, rules 2 and 4 are swapped in place. If anyone had already accepted the terms,
// the version goes up by one so everyone re-accepts at their next sign-in. Fresh installs just start on the new text.
async function migratePhotoSharing(pool) {
  const FLAG = 'terms_rev_photo_sharing';
  const get = async k => { const r = await pool.query('SELECT value FROM settings WHERE key=$1', [k]); return r.rows[0] ? r.rows[0].value : undefined; };
  const put = (k, v) => pool.query(`INSERT INTO settings (key, value) VALUES ($1,$2) ON CONFLICT (key) DO UPDATE SET value=EXCLUDED.value`, [k, JSON.stringify(v)]);
  if (await get(FLAG)) return;
  const saved = String((await get('terms_text')) || '');
  if (saved && saved.includes(OLD_RULE_2)) await put('terms_text', saved.replace(OLD_RULE_2, RULE_2).replace(OLD_RULE_4, RULE_4));
  else if (saved) console.warn('Terms: an admin saved custom wording, so the photo-sharing revision was not applied to it.');
  const accepted = (await pool.query('SELECT 1 FROM employees WHERE terms_version > 0 LIMIT 1')).rowCount > 0;
  if (accepted) {
    const version = (Number(await get('terms_version')) || 1) + 1;
    await put('terms_version', version);
    await put('terms_updated_on', new Date().toLocaleDateString('en-CA', { timeZone: 'America/Chicago' }));
    await pool.query('INSERT INTO audit_log (actor_id, action, target, detail) VALUES (NULL,$1,$2,$3)', ['terms.published', 'settings', JSON.stringify({ version, reason: 'photo sharing revision' })]);
  }
  await put(FLAG, true);
}

module.exports = { DEFAULT_TEXT, current, stateFor, gate, record, declined, migratePhotoSharing };
