'use strict';
// Test helper: after a password sign-in that asks for two-step, set up or enter an authenticator code
// the way a person would (codes are computed from the stored secret).
const assert = require('node:assert/strict');
const T = require('../src/totp');
const pii = require('../src/pii');

async function passTwoStep(client, username, login, { one, q }) {
  if (!login || !login.mfa || login.mustChange) return;
  if (login.mfa === 'setup') {
    const s = await client.post('/api/mfa/setup', {});
    assert.equal(s.status, 200, JSON.stringify(s.data));
    const secret = s.data.secret.replace(/\s/g, '');
    const r = await client.post('/api/mfa/enable', { code: T.codeAt(secret, T.stepNow()) });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    return r.data;
  }
  const e = await one('SELECT id, totp_secret FROM employees WHERE lower(username)=$1', [username.toLowerCase()]);
  // The same 30-second code can't be used twice; tests sign in faster than that.
  await q('UPDATE employees SET totp_last_step=NULL WHERE id=$1', [e.id]);
  const r = await client.post('/api/mfa/verify', { code: T.codeAt(pii.decrypt(e.totp_secret), T.stepNow()) });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  return r.data;
}
module.exports = { passTwoStep };
