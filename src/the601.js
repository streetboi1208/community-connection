'use strict';
// The 601: CNB's information library, named after the bank's first address (601 E. Florida).
// It is the source that training, games, trivia and new-employee material are written from.
// Admin side only: it holds wording from the internal Products guide.
//
// Eddie's rules (12/12/2026):
//  - Do not add or guess facts about the bank. If something is not here, ask.
//  - "Changes often" items (people, hours, fees, balances) need a recheck every 90 days.
//  - No customer information and no interest rates.
//  - Admins add, edit and retire items, and the date of the last check is kept.
//  - "Not settled yet" items stay out of use.
//  - The "Products" sections make up the product library and stay together.
const fs = require('fs');
const path = require('path');

const STATUSES = ['active', 'unsettled', 'retired'];
const KINDS = ['fact', 'branch', 'source'];
const RECHECK_OFTEN_DAYS = 90;
const RECHECK_DAYS = 365;
const SEED_FILE = path.join(__dirname, '..', 'data', 'the601.md');
const FIRST_CHECK = '2026-12-11';

const isProducts = section => /^Products\b/i.test(section);

// SQL: is this 601 item fine to build from today? Used by the content library's USABLE rule.
const ITEM_OK = t => `(${t}.status='active' AND ${t}.kind <> 'source'
  AND ${t}.last_checked >= CURRENT_DATE - (CASE WHEN ${t}.changes_often THEN ${RECHECK_OFTEN_DAYS} ELSE ${RECHECK_DAYS} END))`;
const RECHECK_SQL = t => `(${t}.last_checked + (CASE WHEN ${t}.changes_often THEN ${RECHECK_OFTEN_DAYS} ELSE ${RECHECK_DAYS} END))`;

// Read the seed file into rows: { section, title, body, kind, changes_often, status, internal, sort }.
function parse(text) {
  const rows = [];
  let section = null; let branch = null; let sort = 0;
  const flush = () => { if (branch) { rows.push(branch); branch = null; } };
  for (const raw of String(text).split(/\r?\n/)) {
    const line = raw.trimEnd();
    let m;
    if ((m = line.match(/^## (.+)$/))) { flush(); section = m[1].trim(); continue; }
    if (!section) continue;
    if ((m = line.match(/^### (.+)$/))) {
      flush();
      branch = { section, title: m[1].trim(), body: [], kind: 'branch', changes_often: true, status: 'active', internal: false, sort: sort++ };
      continue;
    }
    if (!(m = line.match(/^- (.+)$/))) continue;
    const item = m[1].trim();
    if (branch) { branch.body.push(item); continue; }
    if (/^Where this came from$/i.test(section)) {
      rows.push({ section, title: item, body: '', kind: 'source', changes_often: false, status: 'active', internal: /internal/i.test(item), sort: sort++ });
      continue;
    }
    const b = item.match(/^\*\*(.+?):\*\*\s*(.*)$/);
    if (!b) continue;
    let body = b[2].trim();
    const often = /\*\(changes often\)\*\s*$/i.test(body);
    body = body.replace(/\s*\*\(changes often\)\*\s*$/i, '').trim();
    rows.push({ section, title: b[1].trim(), body, kind: 'fact', changes_often: often,
      status: /^Not settled yet$/i.test(section) ? 'unsettled' : 'active', internal: isProducts(section), sort: sort++ });
  }
  flush();
  return rows.map(r => ({ ...r, body: Array.isArray(r.body) ? r.body.join('\n') : r.body }));
}

// Load the seed file the first time only. After that the library lives in the database.
async function seed(pool) {
  const { rows } = await pool.query('SELECT count(*)::int AS n FROM the601_items');
  if (rows[0].n > 0) return 0;
  if (!fs.existsSync(SEED_FILE)) return 0;
  const items = parse(fs.readFileSync(SEED_FILE, 'utf8'));
  for (const it of items) {
    await pool.query(`INSERT INTO the601_items (section, title, body, kind, changes_often, status, internal, sort, last_checked)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) ON CONFLICT (section, title) DO NOTHING`,
    [it.section, it.title, it.body, it.kind, it.changes_often, it.status, it.internal, it.sort, FIRST_CHECK]);
  }
  return items.length;
}

module.exports = { STATUSES, KINDS, RECHECK_OFTEN_DAYS, RECHECK_DAYS, FIRST_CHECK, ITEM_OK, RECHECK_SQL, isProducts, parse, seed };
