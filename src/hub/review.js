'use strict';
// Compliance sign-off shared by every reviewable item type.
// Statuses: draft, sent, changes, approved, needs_review (edited after approval).
const { one, q } = require('../db');

const TYPES = {
  idea: { table: 'hub_ideas', key: 'id', area: 'brainstorm', title: r => r.body, label: 'Idea' },
  product: { table: 'hub_products', key: 'slug', area: 'products', title: r => `${r.name} product copy`, label: 'Product copy' },
  month: { table: 'hub_months', key: 'month', area: 'calendar', title: r => `Calendar month ${r.month}`, label: 'Calendar month' },
  channel: { table: 'hub_channels', key: 'id', area: 'calendar', title: r => `${r.month} ${r.channel} message`, label: 'Statement / channel message' },
  asset: { table: 'hub_assets', key: 'id', area: 'assets', title: r => r.title, label: 'Asset' },
  doc: { table: 'hub_docs', key: 'id', area: 'plans', title: r => r.title, label: 'Plan document' },
  survey: { table: 'sv_surveys', key: 'id', area: 'surveys', title: r => r.title + (r.lang === 'es' ? ' (Spanish translation)' : ''), label: 'Survey' }
};
const APPROVED = ['approved'];

async function getItem(type, id, client) {
  const t = TYPES[type];
  if (!t) return null;
  const r = await (client || { query: q }).query(`SELECT * FROM ${t.table} WHERE ${t.key}::text = $1`, [String(id)]);
  return r.rows[0] || null;
}
function contentOf(type, r) {
  const { data, pdf, ...rest } = r; // eslint-disable-line no-unused-vars
  return rest;
}
async function log(type, id, action, actor, comment, snapshot, client) {
  await (client || { query: q }).query('INSERT INTO hub_reviews (item_type, item_id, action, comment, actor_id, snapshot) VALUES ($1,$2,$3,$4,$5,$6)',
    [type, String(id), action, comment || null, actor, snapshot ? JSON.stringify(snapshot) : null]);
}
// Call after any edit. An approved item goes back to "Needs review"; the old approval stays in hub_reviews.
async function markEdited(type, id, actor, client) {
  const t = TYPES[type];
  const r = await (client || { query: q }).query(
    `UPDATE ${t.table} SET review_status='needs_review' WHERE ${t.key}::text=$1 AND review_status = ANY($2) RETURNING *`, [String(id), APPROVED]);
  if (r.rows[0]) {
    await log(type, id, 'reset', actor, 'Edited after approval, so it needs review again.', null, client);
    if (type === 'month') await (client || { query: q }).query('UPDATE hub_months SET final=false WHERE month=$1', [String(id)]);
    if (type === 'asset') await (client || { query: q }).query('UPDATE hub_month_assets SET final=false WHERE asset_id=$1', [Number(id)]);
    return true;
  }
  return false;
}
async function setStatus(type, id, status, client) {
  const t = TYPES[type];
  await (client || { query: q }).query(`UPDATE ${t.table} SET review_status=$2 WHERE ${t.key}::text=$1`, [String(id), status]);
  if (type === 'idea') {
    const col = status === 'sent' ? 'sent' : status === 'approved' ? 'approved' : status === 'changes' ? 'exploring' : null;
    if (col) await (client || { query: q }).query('UPDATE hub_ideas SET col=$2 WHERE id=$1', [Number(id), col]);
  }
  if (type === 'asset' || type === 'month') {
    if (status !== 'approved' && type === 'month') await (client || { query: q }).query('UPDATE hub_months SET final=false WHERE month=$1', [String(id)]);
    if (status !== 'approved' && type === 'asset') await (client || { query: q }).query('UPDATE hub_month_assets SET final=false WHERE asset_id=$1', [Number(id)]);
  }
}
module.exports = { TYPES, getItem, contentOf, log, markEdited, setStatus, one };
