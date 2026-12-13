'use strict';
// Test helper for feature-module tests: a cookie-keeping API client and quick test people.
const assert = require('node:assert/strict');
const { passTwoStep } = require('./_two-step');

const PW = 'Test-Password-123';
function makeClient(getBase, db) {
  return class Client {
    constructor() { this.cookie = ''; }
    async req(method, p, body) {
      const r = await fetch(getBase() + p, { method, headers: { ...(this.cookie ? { cookie: this.cookie } : {}), 'x-requested-with': 'cc', ...(body ? { 'content-type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });
      const sc = r.headers.get('set-cookie'); if (sc) this.cookie = sc.split(';')[0];
      const txt = await r.text(); let data; try { data = JSON.parse(txt); } catch { data = txt; }
      return { status: r.status, data };
    }
    get(p) { return this.req('GET', p); }
    post(p, b) { return this.req('POST', p, b || {}); }
    put(p, b) { return this.req('PUT', p, b || {}); }
    del(p) { return this.req('DELETE', p); }
    async login(u) { const r = await this.req('POST', '/api/login', { username: u, password: PW }); assert.equal(r.status, 200, JSON.stringify(r.data)); await passTwoStep(this, u, r.data, db); return this; }
  };
}
// Adds a signed-up employee. extra: { roles, market, officer, officer_title, executive, culture_committee }
async function addPerson(db, no, username, extra = {}) {
  const { hashPassword } = require('../src/auth');
  const m = await db.one('SELECT id FROM markets WHERE name=$1', [extra.market || 'Permian Basin']);
  const r = await db.one(`INSERT INTO employees (emp_no, first_name, last_name, market_id, username, pass_hash, must_change, roles, info_confirmed_at,
      officer, officer_title, executive, culture_committee, terms_version, terms_accepted_at)
    VALUES ($1,$2,'Tester',$3,$4,$5,false,$6,now(),$7,$8,$9,$10,0,now()) RETURNING id`,
  [no, username.split('.')[0], m.id, username, hashPassword(PW), extra.roles || [], !!extra.officer, extra.officer_title || null, !!extra.executive, !!extra.culture_committee]);
  return r.id;
}
module.exports = { PW, makeClient, addPerson };
