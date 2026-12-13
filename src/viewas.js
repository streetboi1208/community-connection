'use strict';
// "View as" (Eddie, Dec 13 2026): an Administrator sees the app exactly as a chosen employee does.
// The admin's own session carries view_as (sessions.view_as / view_as_at). While it is set:
//   - req.user is the employee (their roles, market, data); req.viewAs names both people.
//   - every audit row is written with the admin as the actor and detail.viewing_as = the employee
//     ("Eddie for Maria"), and every change request is logged too.
//   - password, two-step, terms, push-device and sign-in changes are blocked.
//   - it ends on Stop, sign-out, or after an hour.
const { AsyncLocalStorage } = require('async_hooks');

const store = new AsyncLocalStorage();
const MAX_MINUTES = 60;
// Things that would change the employee's own sign-in, consent or devices.
const BLOCKED = [/^\/me\/password$/, /^\/mfa(\/|$)/, /^\/terms\/(accept|decline)$/, /^\/push\/(subscribe|unsubscribe|test)$/, /^\/admin\/view-as$/,
  /^\/admin\/people\/\d+\/(account|mfa-reset)$/];

function current() { return store.getStore() || null; }

// After loadUser: block what "View as" may not do, and log every change made while viewing.
function guard(req, res, next) {
  if (!req.viewAs) return next();
  const write = !['GET', 'HEAD', 'OPTIONS'].includes(req.method);
  if (write && BLOCKED.some(re => re.test(req.path))) {
    return res.status(403).json({ error: `You're viewing as ${req.viewAs.targetName}. Passwords, two-step sign-in, terms and devices can't be changed in View as.`, viewAs: true });
  }
  if (write && req.path !== '/view-as/stop') {
    const { audit } = require('./db');
    audit(req.viewAs.adminId, 'viewas.request', `employee:${req.viewAs.targetId}`, { method: req.method, path: req.path.slice(0, 200) }).catch(() => {});
  }
  next();
}

module.exports = { store, current, guard, MAX_MINUTES, BLOCKED };
