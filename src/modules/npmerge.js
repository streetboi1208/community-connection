'use strict';
// Merge duplicate nonprofit names (Eddie, Dec 13 2026). Admin > Opportunities > Nonprofits > Merge Duplicates.
//   - Possible duplicates: names that look alike (spelling, "&" vs "and", "Inc.", a city on the end, initials,
//     one name inside another). Admins merge them or mark them as different nonprofits.
//   - Merge: every record with the merged-away name takes the kept name, its opportunities move to the kept record,
//     and the old name becomes an alias so later imports and self-logged hours land on the kept name.
//     Hour totals never change (checked inside the merge; it stops if they would).
//   - Merge history with Undo.
// Only Administrators merge: one merge changes every market's reports. Logic: src/nonprofit-names.js.
const express = require('express');
const { pool: db, many, one, tx, setting } = require('../db');
const N = require('../nonprofit-names');
const { Bad, int, str } = require('../util');

const name = 'npmerge';
const canMerge = user => (user?.roles || []).includes('admin');
async function perms(user) { return canMerge(user) ? ['nonprofits.merge'] : []; }

// Senior Life and Senior Life Midland are the same nonprofit (Eddie, Dec 13 2026). Runs once, when both names are
// in use; undoing it from Merge History keeps it undone.
const SEED_KEY = 'np_merge_senior_life';
async function seedSeniorLife(pool) {
  if (await setting(SEED_KEY, null)) return null;
  const names = new Set((await N.allNames(pool)).map(x => x.key));
  if (!names.has('senior life') || !names.has('senior life midland')) return null;
  const r = await tx(async c => {
    const m = await N.mergeOne(c, { intoName: 'Senior Life Midland', fromName: 'Senior Life' });
    await c.query(`INSERT INTO settings (key, value) VALUES ($1,$2) ON CONFLICT (key) DO UPDATE SET value=EXCLUDED.value`, [SEED_KEY, JSON.stringify({ merge: m.id, at: new Date().toISOString() })]);
    return m;
  });
  console.log(`Nonprofits: merged "Senior Life" into "Senior Life Midland" (${r.records} records, ${r.opportunities} opportunities).`);
  return r;
}

async function migrate(pool) {
  await N.migrate(pool);
  try { await seedSeniorLife(pool); } catch (e) { console.error('Senior Life merge skipped:', e.message); }
}

const r = express.Router();
const admin = (req, res, next) => {
  if (!req.user) return res.status(401).json({ error: 'Please sign in.' });
  if (req.user.must_change) return res.status(403).json({ error: 'Please set a new password first.', mustChange: true });
  return canMerge(req.user) ? next() : res.status(403).json({ error: 'Only Administrators can merge nonprofits.' });
};
const run = fn => async (req, res) => {
  try { res.json(await fn(req)); } catch (e) { if (e instanceof N.MergeError) throw new Bad(e.message, e.status); throw e; }
};

r.get('/admin/nonprofit-merge', admin, run(async () => {
  const [groups, names, history, aliases] = await Promise.all([
    N.duplicates(db),
    N.allNames(db),
    many(`SELECT m.id, m.into_id, m.into_name, m.from_name, cardinality(m.opp_ids) AS opportunities, jsonb_array_length(m.renamed) AS records,
                 to_char(m.merged_at AT TIME ZONE 'America/Chicago', 'YYYY-MM-DD HH24:MI') AS merged_at, COALESCE(e.first_name || ' ' || e.last_name, 'Set up automatically') AS merged_by,
                 to_char(m.undone_at AT TIME ZONE 'America/Chicago', 'YYYY-MM-DD HH24:MI') AS undone_at, u.first_name || ' ' || u.last_name AS undone_by
            FROM nonprofit_merges m LEFT JOIN employees e ON e.id=m.merged_by LEFT JOIN employees u ON u.id=m.undone_by ORDER BY m.id DESC LIMIT 200`),
    many(`SELECT a.alias, n.id, n.name FROM nonprofit_aliases a JOIN nonprofits n ON n.id=a.nonprofit_id ORDER BY lower(n.name), lower(a.alias)`)
  ]);
  return { groups, names: names.map(x => ({ name: x.name, inDirectory: !!x.id, hours: x.hours, records: x.records, events: x.events })).sort((a, b) => a.name.localeCompare(b.name)), history, aliases };
}));

// { into: 'Kept name', from: ['Other name', ...] }
r.post('/admin/nonprofit-merge', admin, run(async req => {
  const b = req.body || {};
  const into = str(b.into, 'Name to keep', { max: 120 });
  const from = (Array.isArray(b.from) ? b.from : [b.from]).filter(x => x != null && String(x).trim()).map(x => str(x, 'Name to merge', { max: 120 }));
  if (!from.length) throw new Bad('Pick at least one name to merge into it.');
  if (from.length > 20) throw new Bad('Merge up to 20 names at a time.');
  const done = await tx(async c => {
    const out = [];
    for (const f of from) out.push(await N.mergeOne(c, { intoName: into, fromName: f, actorId: req.user.id }));
    return out;
  });
  return { ok: true, merges: done, into: done[done.length - 1].into };
}));

r.post('/admin/nonprofit-merge/:id/undo', admin, run(async req => {
  const id = int(req.params.id, 'id', { min: 1 });
  const x = await tx(c => N.undo(c, id, req.user.id));
  return { ok: true, ...x };
}));

// "These are different nonprofits": { names: ['United Way of Lubbock', 'United Way of Midland'] }
r.post('/admin/nonprofit-merge/not-duplicates', admin, run(async req => {
  const names = (Array.isArray(req.body?.names) ? req.body.names : []).map(x => N.nameKey(str(x, 'Name', { max: 120 }))).filter(Boolean);
  if (new Set(names).size < 2) throw new Bad('Pick at least two names.');
  for (let i = 0; i < names.length; i++) for (let j = i + 1; j < names.length; j++) {
    const [a, b2] = [names[i], names[j]].sort();
    if (a !== b2) await one('INSERT INTO nonprofit_not_dupes (a_key, b_key, created_by) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING RETURNING 1', [a, b2, req.user.id]);
  }
  return { ok: true };
}));
r.delete('/admin/nonprofit-merge/not-duplicates', admin, run(async () => {
  await one('DELETE FROM nonprofit_not_dupes RETURNING 1');
  return { ok: true };
}));

module.exports = { name, migrate, router: r, perms, seedSeniorLife };
