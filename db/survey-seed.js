'use strict';
// Team Hub surveys: loads the three ready-made templates once (Test mode; sample responses only on demo machines),
// sample quarterly pulse history for the scorecard, demo role groups and product owners.
// Safe to run on every start. A template that someone deleted is not loaded again.
const { one, q, many } = require('../src/db');
const { TEMPLATES } = require('../src/hub/perms');

// Real data only in the live app: sample responses and sample pulse points load only when SURVEY_SAMPLE_DATA=1
// (demo and test machines). In the live app, use "Load sample responses" in the builder while a survey is in Test mode.
const SAMPLE = process.env.SURVEY_SAMPLE_DATA === '1';
async function seedSurveys() {
  // Built-in role templates pick up new Survey permissions (never Survey results: those are opt-in per person).
  for (const t of TEMPLATES) {
    const add = t.grants.filter(p => p.startsWith('surveys.'));
    if (add.length) await q(`UPDATE hub_templates SET grants = (SELECT array_agg(DISTINCT g) FROM unnest(grants || $2::text[]) g) WHERE key=$1 AND built_in AND NOT grants @> $2::text[]`, [t.key, add]);
  }
  const { createFromTemplate } = require('../src/routes/surveys');
  const loaded = (await one(`SELECT value FROM settings WHERE key='survey_templates_loaded'`) || { value: [] }).value;
  const admin = await one(`SELECT id FROM employees WHERE username='demo.admin'`);
  for (const key of ['year_end', 'customer_product', 'frontline']) {
    if (loaded.includes(key)) continue;
    if (!(await one('SELECT 1 FROM sv_surveys WHERE template_key=$1', [key]))) await createFromTemplate(key, admin ? admin.id : null, { sample: SAMPLE });
    loaded.push(key);
  }
  await q(`INSERT INTO settings (key, value) VALUES ('survey_templates_loaded', $1) ON CONFLICT (key) DO UPDATE SET value=EXCLUDED.value`, [JSON.stringify(loaded)]);

  // SAMPLE quarterly pulse history (made up) so the scorecard trend line has earlier points.
  if (SAMPLE && (await one('SELECT count(*)::int n FROM sv_pulse')).n === 0) {
    const pts = [['2025-Q4', 18, 61, 64, 142], ['2026-Q1', 21, 63, 66, 151], ['2026-Q2', 19, 62, 69, 147], ['2026-Q3', 24, 66, 71, 158]];
    for (const [p, enps, rec, conf, n] of pts) {
      await q(`INSERT INTO sv_pulse (period, metric, value, n, source) VALUES ($1,'enps',$2,$5,'sample'),($1,'recognized',$3,$5,'sample'),($1,'product_confidence',$4,$5,'sample') ON CONFLICT DO NOTHING`, [p, enps, rec, conf, n]);
    }
  }

  // Demo accounts: role groups (for the Frontline survey), product owners (for follow-up routing),
  // and Survey results turned on for demo.admin only, so the demo can show the dashboards.
  const ids = Object.fromEntries((await many(`SELECT username, id FROM employees WHERE username LIKE 'demo.%'`)).map(r => [r.username, r.id]));
  const rg = { 'demo.branchmgr': 'Branch management', 'demo.employee': 'Branch', 'demo.lubbock': 'Branch management', 'demo.product': 'Support and administration', 'demo.marketing': 'Support and administration' };
  for (const [u, g] of Object.entries(rg)) if (ids[u]) await q('UPDATE employees SET role_group=$2 WHERE id=$1 AND role_group IS NULL', [ids[u], g]);
  if (ids['demo.product'] && ids['demo.marketing']) {
    await q(`UPDATE hub_products SET owner_id=$1 WHERE owner_id IS NULL AND lanes IN ('c','cb')`, [ids['demo.product']]);
    await q(`UPDATE hub_products SET owner_id=$1 WHERE owner_id IS NULL AND lanes='b'`, [ids['demo.marketing']]);
    await q(`UPDATE sv_followups f SET owner_id=(SELECT owner_id FROM hub_products WHERE slug=f.products[1]) WHERE owner_id IS NULL AND cardinality(products) > 0`);
  }
  // Eddie Montoya (emontoya) owns Community Connection and runs the surveys (asked 12/16/2026): Team Hub Admin,
  // all branches, plus the confidential Survey results permission (view + export). Done once only, so if
  // someone later changes or removes his access on purpose, a restart does not put it back.
  const ownerDone = await one(`SELECT 1 FROM settings WHERE key='hub_owner_access_v1'`);
  const owner = ownerDone ? null : await one(`SELECT id FROM employees WHERE lower(username)='emontoya' AND active`);
  if (owner) {
    await q(`INSERT INTO hub_members (employee_id, roles, scope) VALUES ($1, ARRAY['admin'], 'all')
      ON CONFLICT (employee_id) DO UPDATE SET roles = (SELECT array_agg(DISTINCT r) FROM unnest(hub_members.roles || ARRAY['admin']) r), scope='all', scope_value=NULL, active=true, expires_on=NULL, updated_at=now()`, [owner.id]);
    for (const perm of ['results.view', 'results.export']) {
      await q(`INSERT INTO hub_overrides (employee_id, perm, effect) VALUES ($1,$2,'grant') ON CONFLICT (employee_id, perm) DO UPDATE SET effect='grant', expires_on=NULL`, [owner.id, perm]);
    }
    await q(`INSERT INTO settings (key, value) VALUES ('hub_owner_access_v1', $1) ON CONFLICT (key) DO NOTHING`, [JSON.stringify({ employee_id: owner.id, at: new Date().toISOString() })]);
  }

  // ON CONFLICT DO NOTHING: if someone removes it on purpose (a "deny"), it stays removed.
  if (ids['demo.admin'] && await one('SELECT 1 FROM hub_members WHERE employee_id=$1', [ids['demo.admin']])) {
    for (const perm of ['results.view', 'results.export']) await q(`INSERT INTO hub_overrides (employee_id, perm, effect) VALUES ($1,$2,'grant') ON CONFLICT DO NOTHING`, [ids['demo.admin'], perm]);
  }
}
module.exports = { seedSurveys };
