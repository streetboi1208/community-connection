'use strict';
// Résumés for everyone, and supervisor team overviews (Eddie, Dec 13 2026).
//   Admins: download any employee's volunteer résumé one at a time, or many at once (a zip of separate PDFs, or one
//   PDF to print and hand out, since most employees don't use work email). Start an email that sends each person
//   their own résumé from culture@cnbtx.com (it goes through Email from the bank: drafts until sending is live).
//   Supervisors: "My team's volunteering", a year or quarter overview of the people who report to them (HR reporting
//   lines, every level down, the same rule Ledger uses). Admins can open or email any supervisor's overview.
// Who: Administrators (whole bank) and Market admins (their own market). Supervisors see only their own team.
// Every download and email draft is written to the audit log.
const express = require('express');
const { one, many, audit } = require('../db');
const A = require('../auth');
const { Bad, int, str, today } = require('../util');
const R = require('../resume');
const T = require('../team-report');
const { zip } = require('../zip');

const name = 'resumes';
const MAX_BULK = 600;

const manager = user => !!user && ['admin', 'mkta'].some(r => (user.roles || []).includes(r));
async function perms(user) {
  const p = [];
  if (manager(user)) p.push('resumes.manage');
  if (user && await T.isSupervisor(user.id)) p.push('team.view');
  return p;
}
const r = express.Router();
const signedIn = (req, res, next) => {
  if (!req.user) return res.status(401).json({ error: 'Please sign in.' });
  if (req.user.must_change) return res.status(403).json({ error: 'Please set a new password first.', mustChange: true });
  next();
};
const gate = (req, res, next) => signedIn(req, res, () => {
  if (!manager(req.user)) return res.status(403).json({ error: 'Administrators handle résumés for everyone.' });
  next();
});
r.use('/admin/resumes', gate);
r.use('/admin/team', gate);

const fileName = s => s.replace(/[^\w .-]/g, '');
const pdfOut = (res, buf, file, download) => res.set('Cache-Control', 'no-store').type('application/pdf')
  .set('Content-Disposition', `${download ? 'attachment' : 'inline'}; filename="${fileName(file)}"`).send(buf);
// Market admins are limited to their own market.
const scopeMarket = user => A.marketScope(user);
async function inScope(user, employeeId) {
  const e = await one('SELECT id, market_id FROM employees WHERE id=$1', [employeeId]);
  if (!e) throw new Bad('Not found.', 404);
  const m = scopeMarket(user);
  if (m && e.market_id !== m) throw new Bad('That person is outside your market.', 403);
  return e;
}
function idList(v) {
  const ids = [...new Set(String(v || '').split(',').map(Number).filter(n => Number.isInteger(n) && n > 0))];
  if (!ids.length) throw new Bad('Pick at least one person.');
  if (ids.length > MAX_BULK) throw new Bad(`That's more than ${MAX_BULK} at once. Narrow the list.`);
  return ids;
}
async function scopedIds(user, ids) {
  const m = scopeMarket(user);
  const rows = await many(`SELECT id FROM employees WHERE id = ANY($1::int[]) ${m ? 'AND market_id=$2' : ''} ORDER BY last_name, first_name`, m ? [ids, m] : [ids]);
  if (!rows.length) throw new Bad('No one on that list is in your scope.', 403);
  return rows.map(x => x.id);
}
const per = q => {
  const year = q.year ? int(q.year, 'Year', { min: 2000, max: 2100 }) : Number(today().slice(0, 4));
  const quarter = q.quarter ? int(q.quarter, 'Quarter', { min: 1, max: 4 }) : null;
  return { year, quarter };
};

// ---------- admins: the list ----------
r.get('/admin/resumes', async (req, res) => {
  const m = scopeMarket(req.user);
  const year = Number(today().slice(0, 4));
  const people = await many(`SELECT e.id, e.first_name, e.last_name, COALESCE(e.officer_title, e.title) AS title, mk.name AS market, e.market_id,
      d.name AS department, e.department_id, b.name AS branch, e.manager_id,
      (e.work_email IS NOT NULL) AS has_work_email, (e.email_optout_at IS NOT NULL) AS email_off,
      EXISTS (SELECT 1 FROM employees x WHERE x.manager_id=e.id AND x.active AND x.id<>e.id) AS supervisor,
      round(COALESCE(sum(h.minutes), 0)/60.0, 2)::float AS hours,
      round(COALESCE(sum(h.minutes) FILTER (WHERE h.date >= make_date($1, 1, 1)), 0)/60.0, 2)::float AS year_hours
    FROM employees e JOIN markets mk ON mk.id=e.market_id LEFT JOIN departments d ON d.id=e.department_id LEFT JOIN branches b ON b.id=e.branch_id
    LEFT JOIN hours h ON h.employee_id=e.id AND h.status='approved'
    WHERE e.active ${m ? 'AND e.market_id=$2' : ''}
    GROUP BY e.id, mk.name, d.name, b.name ORDER BY e.last_name, e.first_name`, m ? [year, m] : [year]);
  const [markets, departments] = await Promise.all([
    many(`SELECT id, name FROM markets ${m ? 'WHERE id=$1' : ''} ORDER BY name`, m ? [m] : []),
    many(`SELECT id, name FROM departments ORDER BY name`)]);
  const managersLoaded = people.some(p => p.manager_id);
  res.json({ people, markets, departments, year, managersLoaded, maxBulk: MAX_BULK,
    canEmail: A.can(req.user, 'email.draft') || A.can(req.user, 'email.send') });
});

// One résumé.
r.get('/admin/resumes/:id/pdf', async (req, res) => {
  const id = int(req.params.id, 'id', { min: 1 });
  await inScope(req.user, id);
  const d = await R.resumeData(id);
  const pdf = await R.resumePdf(d);
  await audit(req.user.id, 'resume.downloaded', `employee:${id}`);
  pdfOut(res, pdf, `CNB Volunteer Resume - ${d.me.first_name} ${d.me.last_name}.pdf`, !!req.query.download);
});

// Many résumés: format=zip (one PDF per person) or format=pdf (one file to print, each person on new pages).
r.get('/admin/resumes/bulk', async (req, res) => {
  const ids = await scopedIds(req.user, idList(req.query.ids));
  const format = req.query.format === 'pdf' ? 'pdf' : 'zip';
  const data = [];
  for (const id of ids) data.push(await R.resumeData(id));
  await audit(req.user.id, 'resume.bulk_downloaded', 'resumes', { people: ids.length, format });
  const stamp = today();
  if (format === 'pdf') return pdfOut(res, await R.resumesPdf(data), `CNB Volunteer Resumes ${stamp}.pdf`, true);
  const entries = [];
  for (const d of data) entries.push({ name: `${d.me.last_name}, ${d.me.first_name} - CNB Volunteer Resume.pdf`, data: await R.resumePdf(d) });
  res.set('Cache-Control', 'no-store').type('application/zip')
    .set('Content-Disposition', `attachment; filename="CNB Volunteer Resumes ${stamp}.zip"`).send(zip(entries));
});

// ---------- admins: supervisor overviews ----------
r.get('/admin/team', async (req, res) => {
  res.json({ supervisors: await T.supervisors({ market: scopeMarket(req.user) }) });
});
r.get('/admin/team/bulk', async (req, res) => {
  const p = per(req.query);
  const ids = await scopedIds(req.user, idList(req.query.ids));
  const entries = [];
  for (const id of ids) {
    const t = await T.teamData(id, p);
    if (!t.people.length) continue;
    entries.push({ name: `${t.manager.last_name}, ${t.manager.first_name} - Team Volunteer Overview ${t.period.label}.pdf`, data: await T.teamPdf(t) });
  }
  if (!entries.length) throw new Bad('None of those people have anyone reporting to them.');
  await audit(req.user.id, 'team_overview.bulk_downloaded', 'team', { supervisors: entries.length, ...p });
  res.set('Cache-Control', 'no-store').type('application/zip')
    .set('Content-Disposition', `attachment; filename="CNB Team Overviews ${p.quarter ? 'Q' + p.quarter + ' ' : ''}${p.year}.zip"`).send(zip(entries));
});
r.get('/admin/team/:id', async (req, res) => {
  const id = int(req.params.id, 'id', { min: 1 });
  await inScope(req.user, id);
  res.json(await T.teamData(id, per(req.query)));
});
r.get('/admin/team/:id/pdf', async (req, res) => {
  const id = int(req.params.id, 'id', { min: 1 });
  await inScope(req.user, id);
  const t = await T.teamData(id, per(req.query));
  await audit(req.user.id, 'team_overview.downloaded', `employee:${id}`, { period: t.period.label });
  pdfOut(res, await T.teamPdf(t), `CNB Team Volunteer Overview - ${t.manager.first_name} ${t.manager.last_name} ${t.period.label}.pdf`, !!req.query.download);
});

// ---------- admins: start an email (goes through Email from the bank) ----------
// kind 'resume': everyone in the audience gets their own résumé. kind 'team': supervisors get their team overview.
r.post('/admin/resumes/email-draft', async (req, res) => {
  if (!A.can(req.user, 'email.draft') && !A.can(req.user, 'email.send')) throw new Bad('Ask an administrator to start this email.', 403);
  const b = req.body || {};
  const kind = b.kind === 'team' ? 'team' : 'resume';
  const p = kind === 'team' ? per(b) : null;
  const M = require('../mail');
  const audience = M.cleanAudience(b.audience);
  const m = scopeMarket(req.user);
  if (m) audience.markets = [m];
  const pl = p ? (p.quarter ? `Q${p.quarter} ${p.year}` : String(p.year)) : '';
  const subject = str(b.subject, 'Subject', { max: M.LIMITS.subject, required: false })
    || (kind === 'resume' ? 'Your CNB volunteer résumé' : `Your team's volunteering, ${pl}`);
  const body = kind === 'resume'
    ? 'Hi {first_name},\n\nThank you for everything you do in our communities. Your volunteer résumé is attached: your approved volunteer hours, where you serve, board seats and milestones.\n\nYou can open the latest version any time in Community Connection under More > Volunteer résumé.\n\n#WeAreCommunity'
    : `Hi {first_name},\n\nAttached is a look at how the people who report to you gave back in ${pl}: hours, who took part, and where they served. Approved hours only.\n\nIt's a great reason to say thank you. You can see the latest numbers any time in Community Connection under More > My team's volunteering.\n\nThis overview is for you only. Please don't forward it.\n\n#WeAreCommunity`;
  const row = await one(`INSERT INTO email_messages (subject, body, audience, attachment, attach_period, created_by, updated_by)
    VALUES ($1,$2,$3,$4,$5,$6,$6) RETURNING id`, [subject, body, JSON.stringify(audience), kind, p ? JSON.stringify(p) : null, req.user.id]);
  await audit(req.user.id, 'email.draft.created', `email:${row.id}`, { subject, attachment: kind, period: p });
  res.json({ id: row.id, reach: M.counts(await M.resolveAudience(audience, { attachment: kind })) });
});

// ---------- supervisors: their own team ----------
r.get('/team', signedIn, async (req, res) => {
  if (!(await T.isSupervisor(req.user.id))) throw new Bad('No one reports to you in Community Connection. Reporting lines come from the HR roster.', 403);
  res.json(await T.teamData(req.user.id, per(req.query)));
});
r.get('/team/pdf', signedIn, async (req, res) => {
  if (!(await T.isSupervisor(req.user.id))) throw new Bad('No one reports to you in Community Connection.', 403);
  const t = await T.teamData(req.user.id, per(req.query));
  await audit(req.user.id, 'team_overview.downloaded', `employee:${req.user.id}`, { period: t.period.label, self: true });
  pdfOut(res, await T.teamPdf(t), `CNB Team Volunteer Overview ${t.period.label}.pdf`, !!req.query.download);
});

module.exports = { name, perms, router: r };
