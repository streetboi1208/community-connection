'use strict';
// Who is signed in, for the Team Hub. Kept behind one small interface so the bank can switch
// from the app's own username/password sign-in to Microsoft 365 (Entra ID) single sign-on later
// without touching any Team Hub permission code.
//
// A provider has: name, and identify(req) -> employee id or null.
//   local: the existing Community Connection session cookie (req.user is set by src/auth.js loadUser).
//   m365:  placeholder. To turn on: register an Entra ID app, add an OpenID Connect sign-in route that
//          validates the ID token (issuer, audience, signature, nonce), then map the token's `oid` to
//          hub_members.sso_subject (or its UPN to employees.username) and create the same session cookie.
//          Group claims can map to Team Hub role templates. Until then it refuses everyone.
const providers = {
  local: { name: 'local', identify: req => (req.user ? req.user.id : null) },
  m365: { name: 'm365', identify: () => null }
};
const provider = () => providers[process.env.HUB_AUTH_PROVIDER || 'local'] || providers.local;
module.exports = { provider, providers };
