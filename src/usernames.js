'use strict';
// Usernames (Eddie, Dec 13 2026): everyone's username is their CNB work email without "@cnbtx.com"
// (emontoya@cnbtx.com -> emontoya). Admins can type a different one. People without a CNB work email
// fall back to first.last. Two people with the same email name can't happen (emails are unique), but a
// typed or first.last name can collide, so a number is added (jmartinez2).
const { one } = require('./db');
const pii = require('./pii');

const DOMAIN = '@cnbtx.com';
const RULE = /^[a-z0-9][a-z0-9._-]{1,39}$/;
const RULE_TEXT = 'Use 2 to 40 letters, numbers, dots, dashes or underscores, starting with a letter or number.';

const clean = s => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9._-]/g, '').replace(/^[._-]+/, '').slice(0, 40);

// The part before @cnbtx.com, or null when the address isn't a CNB work email.
function fromWorkEmail(stored) {
  const email = String(pii.decrypt(stored) || '').trim().toLowerCase();
  if (!email.endsWith(DOMAIN)) return null;
  const local = clean(email.slice(0, -DOMAIN.length));
  return RULE.test(local) ? local : null;
}
const fromName = (first, last) => clean(`${first}.${last}`.replace(/\s+/g, '')) || null;

// The username this person should get, before checking for duplicates.
const suggested = e => fromWorkEmail(e.work_email) || fromName(e.first_name, e.last_name) || `user${e.id}`;

async function taken(name, exceptId) {
  return !!(await one('SELECT 1 FROM employees WHERE (lower(username)=$1 OR lower(old_username)=$1) AND id <> $2', [name, exceptId || 0]));
}
// base, then base2, base3 ... until one is free.
async function unique(base, exceptId) {
  let name = base;
  for (let i = 2; await taken(name, exceptId); i++) name = `${base.slice(0, 37)}${i}`;
  return name;
}

module.exports = { DOMAIN, RULE, RULE_TEXT, clean, fromWorkEmail, fromName, suggested, taken, unique };
