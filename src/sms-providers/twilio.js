'use strict';
// Twilio adapter for src/sms.js. Every texting vendor implements the same small interface:
//   name, label                      'twilio', 'Twilio'
//   configured()                     true when the keys it needs are in the environment
//   describe()                       { sender, account, has_token } for the admin screen (never secrets)
//   send(to, body, { statusUrl })    -> { ok, id } or { ok:false, code, message, optedOut? }
//   verify(req)                      true when an inbound webhook really came from the vendor
//   parseInbound(body)               -> { from, text, keyword? }  (keyword: 'stop' | 'start' | 'help')
//   parseStatus(body)                -> { id, status, errorCode, to, optedOut? }  (status: sent | delivered | undelivered | failed)
//   inboundReply                     { type, body } sent back to the vendor after an inbound text
// To switch vendors (for example SolutionsByText), add a file like this one and set SMS_PROVIDER.
//
// Environment (Render > Environment, never in code):
//   TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN, and TWILIO_MESSAGING_SERVICE_SID (preferred) or TWILIO_FROM_NUMBER.
const crypto = require('crypto');

const env = () => ({
  sid: process.env.TWILIO_ACCOUNT_SID || '',
  token: process.env.TWILIO_AUTH_TOKEN || '',
  service: process.env.TWILIO_MESSAGING_SERVICE_SID || '',
  from: process.env.TWILIO_FROM_NUMBER || '',
  base: (process.env.PUBLIC_BASE_URL || '').replace(/\/+$/, '')
});
const e164 = raw => { const d = String(raw || '').replace(/\D/g, ''); return d.length === 10 ? '+1' + d : (d.length === 11 && d[0] === '1' ? '+' + d : null); };

function configured() {
  const e = env();
  return /^AC[0-9a-f]{32}$/i.test(e.sid) && !!e.token && (/^MG[0-9a-f]{32}$/i.test(e.service) || !!e164(e.from));
}
function describe() {
  const e = env();
  return {
    sender: e.service ? `Messaging Service …${e.service.slice(-4)}` : (e164(e.from) ? `Number ${e164(e.from).replace(/^\+1(\d{3})(\d{3})(\d{4})$/, '($1) $2-$3')}` : null),
    account: e.sid ? `…${e.sid.slice(-4)}` : null,
    has_token: !!e.token
  };
}

async function send(to, body, { statusUrl } = {}) {
  const e = env();
  const form = new URLSearchParams({ To: to, Body: body });
  if (e.service) form.set('MessagingServiceSid', e.service); else form.set('From', e164(e.from));
  if (statusUrl) form.set('StatusCallback', statusUrl);
  const r = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(e.sid)}/Messages.json`, {
    method: 'POST',
    headers: { authorization: 'Basic ' + Buffer.from(`${e.sid}:${e.token}`).toString('base64'), 'content-type': 'application/x-www-form-urlencoded' },
    body: form, signal: AbortSignal.timeout(15000)
  });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) {
    const code = data.code ? String(data.code) : String(r.status);
    return { ok: false, code, message: data.message || 'Twilio error', optedOut: code === '21610' }; // 21610: the person texted STOP
  }
  return { ok: true, id: data.sid };
}

// Twilio signs each webhook: HMAC-SHA1 of the full URL plus the sorted POST fields, keyed with the auth token.
function verify(req) {
  const { token, base } = env();
  const sig = req.get('x-twilio-signature');
  if (!token || !sig) return false;
  const url = (base || `${req.protocol}://${req.get('host')}`) + req.originalUrl;
  const params = req.body || {};
  const data = url + Object.keys(params).sort().map(k => k + params[k]).join('');
  const expect = crypto.createHmac('sha1', token).update(Buffer.from(data, 'utf8')).digest('base64');
  const a = Buffer.from(expect), b = Buffer.from(String(sig));
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

const parseInbound = b => ({ from: b.From, text: b.Body, keyword: { STOP: 'stop', START: 'start', HELP: 'help' }[String(b.OptOutType || '').toUpperCase()] || null });
const parseStatus = b => ({ id: b.MessageSid, status: String(b.MessageStatus || '').toLowerCase(), errorCode: b.ErrorCode ? String(b.ErrorCode) : null, to: b.To, optedOut: String(b.ErrorCode) === '21610' });

// Twilio sends the STOP/START/HELP replies itself (wording set in the Messaging Service's Opt-Out Management),
// so the app answers with an empty response and nobody gets two replies.
const inboundReply = { type: 'text/xml', body: '<?xml version="1.0" encoding="UTF-8"?><Response></Response>' };

module.exports = { name: 'twilio', label: 'Twilio', configured, describe, send, verify, parseInbound, parseStatus, inboundReply, bodyFormat: 'form' };
