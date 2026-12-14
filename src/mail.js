'use strict';
const SW = require('./sendwindow');
// Email from the bank (Eddie, Dec 12 2026): admins write an email in the app and it goes out from
// culture@cnbtx.com to employees' CNB work email.
//
// Rules:
//  - Drafts only until the sending service is set up. Nothing leaves the app until MAIL_LIVE=true is set in
//    Render, after IT has finished the DNS steps and a test email arrived.
//  - Work email only, and only to the domains in MAIL_ALLOWED_DOMAINS (default cnbtx.com). Personal email
//    addresses are never used.
//  - Addresses are read (and decrypted, when the data-protection key is on) only at the moment of sending.
//    The send log keeps the employee id and the result, never the address.
//  - Every email has a "stop these emails" link, and people who stopped them are skipped.
//  - Keys live only in the Render environment. They are never shown, logged or sent to the browser.
//
// Services (MAIL_PROVIDER):
//  - graph:    Microsoft 365 through Microsoft Graph. Needs GRAPH_TENANT_ID, GRAPH_CLIENT_ID, GRAPH_CLIENT_SECRET.
//              The app registration should be limited to the culture@ mailbox (RBAC for Applications).
//              Copies land in the mailbox's Sent Items, so the bank's mail retention keeps them.
//  - postmark: Postmark. Needs POSTMARK_SERVER_TOKEN (and POSTMARK_STREAM, default "broadcast").
const crypto = require('crypto');
const { q, one, many } = require('./db');

// Contact details may be encrypted (data-protection change). Work either way.
const pii = (() => { try { return require('./pii'); } catch { return { decrypt: v => v }; } })();

const env = k => String(process.env[k] || '').trim();
const PROVIDERS = {
  graph: { label: 'Microsoft 365', needs: ['GRAPH_TENANT_ID', 'GRAPH_CLIENT_ID', 'GRAPH_CLIENT_SECRET'], perMin: 30 },
  postmark: { label: 'Postmark', needs: ['POSTMARK_SERVER_TOKEN'], perMin: 300 }
};
const LIMITS = { subject: 150, body: 20000, testsPerHour: 10 };

function config() {
  const provider = PROVIDERS[env('MAIL_PROVIDER').toLowerCase()] ? env('MAIL_PROVIDER').toLowerCase() : null;
  // PUBLIC_BASE_URL is needed for the stop-these-emails link, so no email goes out without one.
  const missing = provider ? [...PROVIDERS[provider].needs, 'PUBLIC_BASE_URL'].filter(k => !env(k)) : [];
  const from = env('MAIL_FROM') || 'culture@cnbtx.com';
  const fromName = env('MAIL_FROM_NAME') || 'CNB Culture Committee';
  const domains = (env('MAIL_ALLOWED_DOMAINS') || 'cnbtx.com').toLowerCase().split(',').map(s => s.trim()).filter(Boolean);
  const perMin = Math.max(1, Math.min(600, Number(env('MAIL_RATE_PER_MIN')) || (provider ? PROVIDERS[provider].perMin : 30)));
  const configured = !!provider && !missing.length;
  return {
    provider, providerLabel: provider ? PROVIDERS[provider].label : null, missing, from, fromName, domains, perMin,
    configured, live: configured && env('MAIL_LIVE').toLowerCase() === 'true'
  };
}
// What the admin screen may see: no secrets.
const publicConfig = () => { const c = config(); return { provider: c.provider, providerLabel: c.providerLabel, missing: c.missing, from: c.from, fromName: c.fromName, domains: c.domains, configured: c.configured, live: c.live }; };

const EMAIL_RE = /^[^@\s<>"]+@([^@\s<>"]+\.[^@\s<>"]+)$/;
function allowed(addr, domains = config().domains) {
  const m = EMAIL_RE.exec(String(addr || '').trim().toLowerCase());
  return !!m && domains.includes(m[1]);
}

// ---------- who an email goes to ----------
// audience: { markets: [ids], departments: [ids], branches: [ids], groups: ['committee'|'officers'|'roles'], opp: id }
// Empty lists mean "everyone". Lists are combined with AND; values inside a list with OR.
const GROUPS = { committee: 'e.culture_committee', officers: 'e.officer', roles: "cardinality(e.roles) > 0",
  // People with at least one active report in the HR reporting lines (employees.manager_id).
  supervisors: 'EXISTS (SELECT 1 FROM employees x WHERE x.manager_id=e.id AND x.active AND x.id<>e.id)' };
function cleanAudience(a) {
  a = a && typeof a === 'object' ? a : {};
  const ids = v => (Array.isArray(v) ? v : []).map(Number).filter(n => Number.isInteger(n) && n > 0).slice(0, 200);
  const out = { markets: ids(a.markets), departments: ids(a.departments), branches: ids(a.branches),
    groups: (Array.isArray(a.groups) ? a.groups : []).filter(g => GROUPS[g]) };
  const opp = Number(a.opp);
  if (Number.isInteger(opp) && opp > 0) out.opp = opp;
  return out;
}
function audienceSql(a) {
  const w = ['e.active']; const p = [];
  const add = (sql, v) => { p.push(v); w.push(sql.replace('$?', '$' + p.length)); };
  if (a.markets.length) add('e.market_id = ANY($?::int[])', a.markets);
  if (a.departments.length) add('e.department_id = ANY($?::int[])', a.departments);
  if (a.branches.length) add('e.branch_id = ANY($?::int[])', a.branches);
  if (a.groups.length) w.push('(' + a.groups.map(g => GROUPS[g]).join(' OR ') + ')');
  if (a.opp) add(`EXISTS (SELECT 1 FROM signups s JOIN shifts sh ON sh.id=s.shift_id WHERE s.employee_id=e.id AND sh.opp_id=$?)`, a.opp);
  return { where: w.join(' AND '), params: p };
}
// Everyone in the audience, sorted into who the email can reach and why the rest can't be reached.
// opts.attachment 'team': only supervisors (a team overview goes to people who have someone reporting to them).
async function resolveAudience(audience, opts = {}) {
  const a = cleanAudience(audience);
  let { where, params } = audienceSql(a);
  if (opts.attachment === 'team') where += ' AND ' + GROUPS.supervisors;
  const rows = await many(`SELECT e.id, e.first_name, e.work_email, e.email_optout_at FROM employees e WHERE ${where} ORDER BY e.id`, params);
  const c = config();
  const out = { total: rows.length, reach: [], noEmail: 0, otherDomain: 0, optedOut: 0 };
  for (const r of rows) {
    let addr = null;
    try { addr = pii.decrypt(r.work_email); } catch { addr = null; }
    if (!addr) out.noEmail++;
    else if (!allowed(addr, c.domains)) out.otherDomain++;
    else if (r.email_optout_at) out.optedOut++;
    else out.reach.push({ id: r.id, first_name: r.first_name });
  }
  return out;
}
const counts = r => ({ total: r.total, reach: r.reach.length, noEmail: r.noEmail, otherDomain: r.otherDomain, optedOut: r.optedOut });

// ---------- turning the admin's text into an email ----------
const esc = v => String(v == null ? '' : v).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
// Plain text in, simple HTML out: paragraphs, line breaks, **bold**, and https links. No raw HTML from the author.
function bodyHtml(text) {
  return String(text || '').trim().split(/\n{2,}/).map(par => {
    let h = esc(par);
    h = h.replace(/\*\*([^*\n]+)\*\*/g, '<strong>$1</strong>');
    h = h.replace(/\bhttps:\/\/[^\s<>"']+[^\s<>"'.,;:!?)]/g, u => `<a href="${u}" style="color:#CC0000">${u}</a>`);
    return `<p style="margin:0 0 16px">${h.replace(/\n/g, '<br>')}</p>`;
  }).join('');
}
const baseUrl = () => (env('PUBLIC_BASE_URL') || '').replace(/\/+$/, '');
// One email for one person. unsubUrl is personal; firstName fills {first_name}.
function render({ subject, body, button }, { firstName = 'there', unsubUrl = null } = {}) {
  const fill = s => String(s || '').replace(/\{first_name\}/g, firstName);
  const text = fill(body);
  const site = baseUrl();
  // No link given: the button opens the app (with the author's button text, if any).
  const label = (button && button.label) || null;
  const btn = button && button.url ? { label: label || 'Open', url: button.url } : (site ? { label: label || 'Open Community Connection', url: site } : null);
  const footer = unsubUrl
    ? `You're getting this because you're a CNB employee in Community Connection. <a href="${esc(unsubUrl)}" style="color:#5b6472">Stop these emails</a>.`
    : `You're getting this because you're a CNB employee in Community Connection.`;
  const html = `<!DOCTYPE html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(fill(subject))}</title></head>
<body style="margin:0;padding:0;background:#f3f4f6;font-family:Arial,Helvetica,sans-serif;color:#1f2933">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f3f4f6"><tr><td align="center" style="padding:24px 12px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:600px;background:#ffffff;border-radius:8px;overflow:hidden">
<tr><td style="background:#0B2341;color:#ffffff;padding:18px 24px;font-size:18px;font-weight:bold">CNB Community Connection</td></tr>
<tr><td style="padding:24px;font-size:16px;line-height:1.5">${bodyHtml(text)}
${btn ? `<p style="margin:8px 0 0"><a href="${esc(btn.url)}" style="display:inline-block;background:#CC0000;color:#ffffff;text-decoration:none;font-weight:bold;padding:12px 20px;border-radius:6px">${esc(btn.label)}</a></p>` : ''}
</td></tr>
<tr><td style="padding:16px 24px;background:#f9fafb;color:#5b6472;font-size:12px;line-height:1.5">${footer}<br>Community National Bank · Midland, Texas</td></tr>
</table></td></tr></table></body></html>`;
  const plain = `${text}\n\n${btn ? `${btn.label}: ${btn.url}\n\n` : ''}--\nYou're getting this because you're a CNB employee in Community Connection.${unsubUrl ? `\nStop these emails: ${unsubUrl}` : ''}\n`;
  return { subject: fill(subject), html, text: plain };
}

// ---------- stop-these-emails links ----------
// Each person has a random token; the link carries it. Opening the link shows a button (so email security
// scanners that open links don't unsubscribe anyone); pressing the button records the opt-out.
async function unsubToken(employeeId) {
  const r = await one(`SELECT email_token FROM employees WHERE id=$1`, [employeeId]);
  if (r && r.email_token) return r.email_token;
  const t = crypto.randomBytes(24).toString('base64url');
  await q(`UPDATE employees SET email_token=$2 WHERE id=$1 AND email_token IS NULL`, [employeeId, t]);
  return (await one(`SELECT email_token FROM employees WHERE id=$1`, [employeeId])).email_token;
}
const unsubUrl = token => (baseUrl() ? `${baseUrl()}/email/stop?t=${encodeURIComponent(token)}` : null);

// ---------- the sending services ----------
let fetchImpl = (...a) => fetch(...a);
const _setFetch = f => { fetchImpl = f; graphToken = null; };
let graphToken = null;
async function getGraphToken() {
  if (graphToken && graphToken.exp > Date.now() + 60000) return graphToken.value;
  const body = new URLSearchParams({ client_id: env('GRAPH_CLIENT_ID'), client_secret: env('GRAPH_CLIENT_SECRET'), scope: 'https://graph.microsoft.com/.default', grant_type: 'client_credentials' });
  const r = await fetchImpl(`https://login.microsoftonline.com/${encodeURIComponent(env('GRAPH_TENANT_ID'))}/oauth2/v2.0/token`, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body });
  const d = await r.json().catch(() => ({}));
  if (!r.ok || !d.access_token) throw new Error(`Microsoft sign-in failed (${d.error || r.status}). Check the tenant ID, client ID and client secret in Render.`);
  graphToken = { value: d.access_token, exp: Date.now() + (Number(d.expires_in) || 3000) * 1000 };
  return graphToken.value;
}
// Sends one email to one address. Returns { id } or throws with a readable message.
async function deliver(to, msg) {
  const c = config();
  if (!c.configured) throw new Error('The sending service is not set up yet.');
  if (!allowed(to, c.domains)) throw new Error('That address is not a CNB work email.');
  if (c.provider === 'graph') {
    const token = await getGraphToken();
    const r = await fetchImpl(`https://graph.microsoft.com/v1.0/users/${encodeURIComponent(c.from)}/sendMail`, {
      method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: JSON.stringify({ message: { subject: msg.subject, body: { contentType: 'HTML', content: msg.html }, toRecipients: [{ emailAddress: { address: to } }],
        ...(msg.attachments && msg.attachments.length ? { attachments: msg.attachments.map(a => ({ '@odata.type': '#microsoft.graph.fileAttachment', name: a.name, contentType: a.type, contentBytes: a.data.toString('base64') })) } : {}),
        internetMessageHeaders: [{ name: 'X-CNB-App', value: 'Community Connection' }] }, saveToSentItems: true })
    });
    if (r.status === 202) return { id: null };
    const d = await r.json().catch(() => ({}));
    const code = d.error && d.error.code ? d.error.code : r.status;
    if (r.status === 401) graphToken = null;
    throw new Error(`Microsoft 365 refused the email (${code}).${r.status === 403 ? ' The app may not have permission to send as ' + c.from + '.' : ''}`);
  }
  if (c.provider === 'postmark') {
    const r = await fetchImpl('https://api.postmarkapp.com/email', {
      method: 'POST', headers: { accept: 'application/json', 'content-type': 'application/json', 'X-Postmark-Server-Token': env('POSTMARK_SERVER_TOKEN') },
      body: JSON.stringify({ From: `${c.fromName} <${c.from}>`, To: to, Subject: msg.subject, HtmlBody: msg.html, TextBody: msg.text,
        MessageStream: env('POSTMARK_STREAM') || 'broadcast', TrackOpens: false, TrackLinks: 'None',
        ...(msg.attachments && msg.attachments.length ? { Attachments: msg.attachments.map(a => ({ Name: a.name, Content: a.data.toString('base64'), ContentType: a.type })) } : {}),
        Headers: msg.unsubUrl ? [{ Name: 'List-Unsubscribe', Value: `<${msg.unsubUrl}>` }] : [] })
    });
    const d = await r.json().catch(() => ({}));
    if (r.ok && d.ErrorCode === 0) return { id: d.MessageID || null };
    throw new Error(`Postmark refused the email (${d.ErrorCode != null ? d.ErrorCode : r.status}: ${String(d.Message || '').slice(0, 120)}).`);
  }
  throw new Error('Unknown sending service.');
}

// ---------- personal attachments ----------
// An email can carry a PDF made for each person at the moment it is sent (never stored):
//   resume   the person's own volunteer résumé
//   team     a supervisor's team overview (their reports only, src/team-report.js), for attach_period {year, quarter}
const ATTACHMENTS = {
  resume: 'Each person\'s own volunteer résumé (PDF)',
  team: 'Each supervisor\'s team volunteer overview (PDF): their own reports only'
};
async function attachmentFor(kind, per, employeeId) {
  if (!kind) return [];
  const clean = s => s.replace(/[^\w .-]/g, '');
  if (kind === 'resume') {
    const R = require('./resume');
    const d = await R.resumeData(employeeId);
    return [{ name: clean(`CNB Volunteer Resume - ${d.me.first_name} ${d.me.last_name}.pdf`), type: 'application/pdf', data: await R.resumePdf(d) }];
  }
  if (kind === 'team') {
    const T = require('./team-report');
    const t = await T.teamData(employeeId, per || {});
    if (!t.people.length) throw new Error('No one reports to this person.');
    return [{ name: clean(`CNB Team Volunteer Overview - ${t.period.label}.pdf`), type: 'application/pdf', data: await T.teamPdf(t) }];
  }
  throw new Error('Unknown attachment.');
}

// ---------- the send queue ----------
// Sending marks the email "sending" and adds one row per person (status pending). This worker works through
// pending rows at the service's pace, so a restart picks up where it left off.
let running = false;
const sleep = ms => new Promise(r => setTimeout(r, ms));
async function work() {
  if (running) return; running = true;
  try {
    for (;;) {
      const c = config();
      if (!c.live) break;
      // Emails go out 8 AM to 5 PM Central on business days only; the rest wait (src/sendwindow.js).
      await SW.loadExtra();
      if (!SW.isOpen()) break;
      const row = await one(`SELECT r.id, r.message_id, r.employee_id, m.subject, m.body, m.button_label, m.button_url, m.attachment, m.attach_period, e.first_name, e.work_email, e.email_optout_at
          FROM email_recipients r JOIN email_messages m ON m.id=r.message_id JOIN employees e ON e.id=r.employee_id
         WHERE r.status='pending' AND m.status='sending' ORDER BY r.id LIMIT 1`);
      if (!row) {
        await q(`UPDATE email_messages m SET status='sent', finished_at=now()
          WHERE status='sending' AND NOT EXISTS (SELECT 1 FROM email_recipients r WHERE r.message_id=m.id AND r.status='pending')`);
        break;
      }
      let status = 'sent'; let error = null; let pid = null;
      let addr = null; try { addr = pii.decrypt(row.work_email); } catch { addr = null; }
      if (row.email_optout_at) status = 'skipped';
      else if (!addr || !allowed(addr, c.domains)) { status = 'skipped'; error = 'No CNB work email'; }
      else {
        try {
          const token = await unsubToken(row.employee_id);
          const url = unsubUrl(token);
          const msg = render({ subject: row.subject, body: row.body, button: { label: row.button_label, url: row.button_url } }, { firstName: row.first_name, unsubUrl: url });
          const attachments = await attachmentFor(row.attachment, row.attach_period, row.employee_id);
          pid = (await deliver(addr, { ...msg, unsubUrl: url, attachments })).id;
        } catch (e) { status = 'failed'; error = String(e.message || e).slice(0, 300); }
      }
      addr = null;
      await q(`UPDATE email_recipients SET status=$2, error=$3, provider_id=$4, sent_at=now() WHERE id=$1`, [row.id, status, error, pid]);
      if (status !== 'skipped') await sleep(Math.ceil(60000 / c.perMin));
    }
  } catch (e) {
    console.error('[email] send worker stopped:', e.message);
  } finally { running = false; }
}
const kick = () => { setImmediate(() => work().catch(() => {})); };

module.exports = {
  PROVIDERS, LIMITS, GROUPS, config, publicConfig, allowed, cleanAudience, resolveAudience, counts,
  render, bodyHtml, unsubToken, unsubUrl, deliver, work, kick, ATTACHMENTS, attachmentFor, _setFetch, _isRunning: () => running
};
