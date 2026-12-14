'use strict';
// One nonprofit, one name (Eddie, Dec 13 2026: "Senior Life" and "Senior Life Midland" are the same nonprofit).
//
// Nonprofit names live in two places: the directory (nonprofits table, linked from opportunities) and as typed text
// (org_name) on hours, guest hours, event hours, board hours and board seats (Galaxy history, the history import,
// self-logged hours). A merge makes every one of those say the kept name, so reports, impact, badges and résumés count
// one nonprofit. Hours are never added, removed or changed in length: only the name on them changes.
//
// Every merge is recorded (which rows had which name, which opportunities moved, the removed directory record) so it
// can be undone. The merged-away name becomes an alias: anything typed or imported later under that name is saved
// under the kept name.
const NAME_TABLES = ['hours', 'guest_hours', 'event_hours', 'board_hours', 'board_seats'];
const KEYED = new Set(['hours', 'guest_hours', 'event_hours', 'board_hours']); // tables with import_key (re-imports get new ids)
const COPY_FIELDS = ['ein', 'address', 'cause', 'website', 'contact_name', 'contact_phone', 'contact_email', 'notes', 'market_id'];

// Same name, typed differently: case, spacing, and the "&amp;" Galaxy exports.
function nameKey(s) {
  return String(s || '').replace(/&amp;/gi, '&').replace(/\s+/g, ' ').trim().toLowerCase();
}
const cleanName = s => String(s || '').replace(/&amp;/gi, '&').replace(/\s+/g, ' ').trim();
// SQL twin of nameKey, for org_name columns.
const SQL_KEY = col => `lower(btrim(regexp_replace(replace(replace(replace(${col}, '&amp;', '&'), '&AMP;', '&'), '&Amp;', '&'), '\\s+', ' ', 'g')))`;

async function migrate(pool) {
  await pool.query(`CREATE TABLE IF NOT EXISTS nonprofit_merges (
    id serial PRIMARY KEY,
    into_id int,                 -- the kept directory record
    into_name text NOT NULL,     -- its name at the time of the merge
    from_name text NOT NULL,     -- the name merged away
    from_np jsonb,               -- the removed directory record (logo as base64), if there was one
    opp_ids int[] NOT NULL DEFAULT '{}',
    renamed jsonb NOT NULL DEFAULT '[]',   -- [[table, id, import_key, old name], ...]
    copied jsonb NOT NULL DEFAULT '{}',    -- blank fields on the kept record filled from the removed one
    moved_aliases int[] NOT NULL DEFAULT '{}',
    totals jsonb,                -- hours before and after, by year (must match)
    merged_by int REFERENCES employees(id),
    merged_at timestamptz NOT NULL DEFAULT now(),
    undone_by int REFERENCES employees(id),
    undone_at timestamptz)`);
  await pool.query(`CREATE TABLE IF NOT EXISTS nonprofit_aliases (
    id serial PRIMARY KEY,
    alias_key text NOT NULL UNIQUE,
    alias text NOT NULL,
    nonprofit_id int NOT NULL REFERENCES nonprofits(id) ON DELETE CASCADE,
    merge_id int REFERENCES nonprofit_merges(id),
    created_by int REFERENCES employees(id),
    created_at timestamptz NOT NULL DEFAULT now())`);
  // "These two are different nonprofits": hidden from the possible-duplicates list.
  await pool.query(`CREATE TABLE IF NOT EXISTS nonprofit_not_dupes (
    a_key text NOT NULL, b_key text NOT NULL, created_by int REFERENCES employees(id), created_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (a_key, b_key))`);
}

// The name to save: a merged-away name maps to the kept one. Anything else comes back as typed (trimmed, &amp; fixed).
async function canonical(db, name) {
  if (name == null || String(name).trim() === '') return name;
  const k = nameKey(name);
  const a = (await db.query(`SELECT n.name FROM nonprofit_aliases a JOIN nonprofits n ON n.id=a.nonprofit_id WHERE a.alias_key=$1`, [k])).rows[0];
  if (a) return a.name;
  // Already in the directory under this name: use the directory's spelling.
  const n = (await db.query(`SELECT name FROM nonprofits WHERE ${SQL_KEY('name')}=$1 ORDER BY id LIMIT 1`, [k])).rows[0];
  return n ? n.name : cleanName(name);
}
// Cached version for imports: one lookup per distinct name.
function canonicalizer(db) {
  const cache = new Map();
  return async name => {
    if (name == null || String(name).trim() === '') return name;
    const k = nameKey(name);
    if (!cache.has(k)) cache.set(k, await canonical(db, name));
    return cache.get(k);
  };
}

// Hours by year from every table that has hours. A merge must leave these exactly as they were.
async function totals(db) {
  const rows = (await db.query(`
    SELECT 'hours' AS t, extract(year from date)::int AS y, sum(minutes)::bigint AS m, count(*)::int AS n FROM hours GROUP BY 2
    UNION ALL SELECT 'guest_hours', extract(year from date)::int, sum(minutes)::bigint, count(*)::int FROM guest_hours GROUP BY 2
    UNION ALL SELECT 'event_hours', extract(year from date)::int, sum(minutes)::bigint, count(*)::int FROM event_hours GROUP BY 2
    UNION ALL SELECT 'board_hours', extract(year from date)::int, sum(minutes)::bigint, count(*)::int FROM board_hours GROUP BY 2`)).rows;
  const out = {};
  for (const r of rows) out[`${r.t}:${r.y}`] = [Number(r.m), r.n];
  return out;
}
const sameTotals = (a, b) => JSON.stringify(Object.entries(a).sort()) === JSON.stringify(Object.entries(b).sort());

// Every name in use: directory records plus typed names, with how many records and hours use each.
async function allNames(db) {
  const dir = (await db.query(`SELECT id, name, market_id FROM nonprofits`)).rows;
  const typed = (await db.query(`
    SELECT org_name AS name, count(*)::int AS n, COALESCE(sum(minutes),0)::bigint AS m FROM (
      SELECT org_name, minutes FROM hours WHERE org_name IS NOT NULL
      UNION ALL SELECT org_name, minutes FROM guest_hours WHERE org_name IS NOT NULL
      UNION ALL SELECT org_name, minutes FROM event_hours WHERE org_name IS NOT NULL
      UNION ALL SELECT org_name, minutes FROM board_hours WHERE org_name IS NOT NULL
      UNION ALL SELECT org_name, 0 FROM board_seats WHERE org_name IS NOT NULL) x
    GROUP BY org_name`)).rows;
  const opp = (await db.query(`SELECT o.nonprofit_id AS id, count(DISTINCT o.id)::int AS events, COALESCE(sum(h.minutes),0)::bigint AS m
      FROM opportunities o LEFT JOIN hours h ON h.opp_id=o.id AND h.org_name IS NULL WHERE o.nonprofit_id IS NOT NULL GROUP BY 1`)).rows;
  const oppBy = Object.fromEntries(opp.map(x => [x.id, x]));
  const by = new Map();
  const get = name => {
    const k = nameKey(name);
    if (!by.has(k)) by.set(k, { key: k, name: cleanName(name), spellings: new Map(), id: null, records: 0, minutes: 0, events: 0 });
    return by.get(k);
  };
  // One entry per spelling too, so "Be the Change" and "Be The Change" can be tidied into one.
  const sp = (x, name) => { if (!x.spellings.has(name)) x.spellings.set(name, { name, id: null, records: 0, minutes: 0, events: 0 }); return x.spellings.get(name); };
  for (const d of dir) {
    const x = get(d.name), o = oppBy[d.id] || {}, v = sp(x, d.name);
    if (!x.id) { x.id = d.id; x.name = d.name; }
    v.id = d.id; v.events += o.events || 0; v.minutes += Number(o.m || 0);
    x.events += o.events || 0; x.minutes += Number(o.m || 0);
  }
  for (const t of typed) { const x = get(t.name), v = sp(x, t.name); v.records += t.n; v.minutes += Number(t.m); x.records += t.n; x.minutes += Number(t.m); }
  const hrs = m => Math.round(m / 6) / 10;
  return [...by.values()].map(x => ({ ...x, spellings: [...x.spellings.values()].map(v => ({ ...v, hours: hrs(v.minutes) })), hours: hrs(x.minutes) }));
}

// ---------- possible duplicates ----------
const CITY = ['midland', 'lubbock', 'dallas', 'odessa', 'stanton', 'big spring', 'tx', 'texas'];
const SUFFIX = ['inc', 'incorporated', 'llc', 'corp', 'corporation', 'co'];
const SMALL = new Set(['of', 'the', 'and', 'for', 'a', 'de']);
function words(name) {
  return nameKey(name).replace(/&/g, ' and ').replace(/theatre/g, 'theater').replace(/['’]/g, '').replace(/[^a-z0-9 ]+/g, ' ').split(' ').filter(Boolean);
}
// Loose form: no punctuation or spaces, no "Inc."/"LLC", no trailing city ("Senior Life Midland", "Arts Council of Midland").
function looseKey(name) {
  let w = words(name);
  while (w.length && SUFFIX.includes(w[w.length - 1])) w.pop();
  let again = true;
  while (again && w.length > 1) {
    again = false;
    for (const c of CITY) {
      const cw = c.split(' ');
      const tail = w.slice(-cw.length).join(' ');
      if (tail === c && w.length > cw.length) { w = w.slice(0, -cw.length); again = true; if (w[w.length - 1] === 'of') w.pop(); break; }
    }
  }
  if (w[0] === 'the' && w.length > 1) w = w.slice(1);
  return w.join('');
}
// Initials, keeping acronyms already in the name: "Midland ISD" -> "misd", "American Cancer Society" -> "acs".
function initials(name) {
  return cleanName(name).replace(/&/g, ' ').split(/[\s-]+/).filter(Boolean).map(t => {
    const plain = t.replace(/[^A-Za-z0-9]/g, '');
    if (!plain || SMALL.has(plain.toLowerCase())) return '';
    return /^[A-Z]{2,}$/.test(plain) ? plain.toLowerCase() : plain[0].toLowerCase();
  }).join('');
}
function why(a, b) {
  if (a.key === b.key) return null;
  if (looseKey(a.name) && looseKey(a.name) === looseKey(b.name)) return 'Same name, written differently';
  const isAcr = s => /^[A-Z0-9&]{2,6}$/.test(cleanName(s).replace(/\s/g, ''));
  if (isAcr(a.name) && initials(b.name).length >= 2 && initials(b.name) === a.name.replace(/[^A-Za-z0-9]/g, '').toLowerCase()) return 'Short form (initials)';
  if (isAcr(b.name) && initials(a.name).length >= 2 && initials(a.name) === b.name.replace(/[^A-Za-z0-9]/g, '').toLowerCase()) return 'Short form (initials)';
  const wa = words(a.name), wb = words(b.name);
  const inside = (s, l) => s.length >= 2 && s.length < l.length && l.join(' ').includes(s.join(' ')) && (` ${l.join(' ')} `).includes(` ${s.join(' ')} `);
  if (inside(wa, wb) || inside(wb, wa)) return 'One name is part of the other';
  return null;
}
async function duplicates(db) {
  const names = await allNames(db);
  const no = new Set((await db.query('SELECT a_key, b_key FROM nonprofit_not_dupes')).rows.map(r => `${r.a_key}|${r.b_key}`));
  const pairs = [];
  for (let i = 0; i < names.length; i++) {
    for (let j = i + 1; j < names.length; j++) {
      const r = why(names[i], names[j]);
      if (!r) continue;
      const [a, b] = [names[i].key, names[j].key].sort();
      if (no.has(`${a}|${b}`)) continue;
      pairs.push([i, j, r]);
    }
  }
  // Group pairs that share a name.
  const parent = names.map((_, i) => i);
  const find = i => (parent[i] === i ? i : (parent[i] = find(parent[i])));
  pairs.forEach(([i, j]) => { parent[find(i)] = find(j); });
  const groups = new Map();
  for (const [i, j, r] of pairs) {
    const g = find(i);
    if (!groups.has(g)) groups.set(g, { names: new Set(), reasons: new Set() });
    groups.get(g).names.add(i); groups.get(g).names.add(j); groups.get(g).reasons.add(r);
  }
  const row = (x, v) => ({ name: v.name, key: x.key, inDirectory: !!v.id, id: v.id, records: v.records, events: v.events, hours: v.hours });
  const SPELL = 'Same name, different capitals or spacing';
  const inPair = new Set();
  const out = [...groups.values()].map(g => {
    const reasons = [...g.reasons];
    const list = [];
    for (const i of g.names) {
      inPair.add(i);
      const x = names[i];
      if (x.spellings.length > 1 && !reasons.includes(SPELL)) reasons.push(SPELL);
      x.spellings.forEach(v => list.push(row(x, v)));
    }
    list.sort((a, b) => b.hours - a.hours || a.name.localeCompare(b.name));
    return { reasons, names: list };
  });
  // Same name in different capitals or spacing: reports list these separately.
  names.forEach((x, i) => {
    if (x.spellings.length < 2 || inPair.has(i)) return;
    const list = x.spellings.map(v => row(x, v)).sort((a, b) => b.hours - a.hours || a.name.localeCompare(b.name));
    out.push({ reasons: [SPELL], names: list });
  });
  return out.sort((a, b) => a.names[0].name.localeCompare(b.names[0].name));
}

// ---------- merge and undo ----------
class MergeError extends Error { constructor(msg, status = 400) { super(msg); this.status = status; } }

// Merge one name into another. c is a client inside a transaction. Returns the merge id.
async function mergeOne(c, { intoName, fromName, actorId = null }) {
  const ik = nameKey(intoName), fk = nameKey(fromName);
  if (!ik || !fk) throw new MergeError('Pick both names.');
  if (String(intoName).trim() === String(fromName).trim()) throw new MergeError('Those are the same name.');
  const before = await totals(c);
  // Exact spelling first (two directory records can differ only in capitals), then the same name typed differently.
  const dirRow = async (nm, notId) => (await c.query(`SELECT * FROM nonprofits WHERE ${SQL_KEY('name')}=$1 AND id IS DISTINCT FROM $3
      ORDER BY (name=$2) DESC, id LIMIT 1 FOR UPDATE`, [nameKey(nm), String(nm).trim(), notId || null])).rows[0];
  // A name that is already an alias points at its kept record.
  const aliasOf = async k => (await c.query('SELECT n.* FROM nonprofit_aliases a JOIN nonprofits n ON n.id=a.nonprofit_id WHERE a.alias_key=$1', [k])).rows[0];
  if (fk !== ik && await aliasOf(fk)) throw new MergeError(`"${cleanName(fromName)}" is already merged into another nonprofit.`);
  let into = (await dirRow(intoName)) || (await aliasOf(ik));
  const from = await dirRow(fromName, into && into.id);
  if (!into) {
    // Only typed so far: add it to the directory so it has a page.
    into = (await c.query('INSERT INTO nonprofits (name, market_id) VALUES ($1,$2) RETURNING *', [cleanName(intoName), from ? from.market_id : null])).rows[0];
  }
  if (from && from.id === into.id) throw new MergeError('Those are the same nonprofit.');
  // Kept record found under another spelling ("&amp;", other capitals): it takes the spelling the admin picked.
  let intoWas = null;
  if (into.name !== String(intoName).trim() && nameKey(into.name) === ik) {
    intoWas = into.name;
    into = (await c.query('UPDATE nonprofits SET name=$2 WHERE id=$1 RETURNING *', [into.id, cleanName(intoName)])).rows[0];
  }
  const m = (await c.query('INSERT INTO nonprofit_merges (into_id, into_name, from_name, merged_by) VALUES ($1,$2,$3,$4) RETURNING id',
    [into.id, into.name, from ? from.name : cleanName(fromName), actorId])).rows[0].id;
  // Typed names on every hours-like record.
  const renamed = [];
  for (const t of NAME_TABLES) {
    const rows = (await c.query(`UPDATE ${t} x SET org_name=$2 FROM (SELECT id, org_name${KEYED.has(t) ? ', import_key' : ', NULL::text AS import_key'} FROM ${t} WHERE ${SQL_KEY('org_name')}=$1 AND org_name IS DISTINCT FROM $2 FOR UPDATE) old
       WHERE x.id=old.id RETURNING x.id, old.import_key, old.org_name`, [fk, into.name])).rows;
    rows.forEach(r => renamed.push([t, r.id, r.import_key, r.org_name]));
  }
  let oppIds = [], copied = intoWas ? { name: intoWas } : {}, moved = [], snap = null;
  if (from) {
    oppIds = (await c.query('UPDATE opportunities SET nonprofit_id=$2 WHERE nonprofit_id=$1 RETURNING id', [from.id, into.id])).rows.map(r => r.id);
    for (const f of COPY_FIELDS) {
      const v = from[f];
      if (v != null && v !== '' && (into[f] == null || into[f] === '')) copied[f] = v;
    }
    if (from.logo && !into.logo) copied.logo = true;
    const sets = Object.keys(copied).filter(k => k !== 'logo');
    if (sets.length) await c.query(`UPDATE nonprofits SET ${sets.map((k, i) => `${k}=$${i + 2}`).join(', ')} WHERE id=$1`, [into.id, ...sets.map(k => copied[k])]);
    if (copied.logo) await c.query('UPDATE nonprofits SET logo=$2, logo_type=$3, logo_at=now() WHERE id=$1', [into.id, from.logo, from.logo_type]);
    moved = (await c.query('UPDATE nonprofit_aliases SET nonprofit_id=$2 WHERE nonprofit_id=$1 RETURNING id', [from.id, into.id])).rows.map(r => r.id);
    snap = { ...from, logo: from.logo ? from.logo.toString('base64') : null };
    await c.query('DELETE FROM nonprofits WHERE id=$1', [from.id]);
  }
  if (!from && !renamed.length) throw new MergeError(`Nothing uses "${cleanName(fromName)}" right now.`);
  // Different names: the old one now means the kept one. (Same name in other capitals needs no alias.)
  if (fk !== ik) {
    await c.query(`INSERT INTO nonprofit_aliases (alias_key, alias, nonprofit_id, merge_id, created_by) VALUES ($1,$2,$3,$4,$5)
      ON CONFLICT (alias_key) DO UPDATE SET nonprofit_id=EXCLUDED.nonprofit_id, merge_id=EXCLUDED.merge_id`, [fk, from ? from.name : cleanName(fromName), into.id, m, actorId]);
  }
  const after = await totals(c);
  if (!sameTotals(before, after)) throw new MergeError('Stopped: the merge would have changed hour totals. Nothing was changed.', 409);
  await c.query('UPDATE nonprofit_merges SET from_np=$2, opp_ids=$3, renamed=$4, copied=$5, moved_aliases=$6, totals=$7 WHERE id=$1',
    [m, snap ? JSON.stringify(snap) : null, oppIds, JSON.stringify(renamed), JSON.stringify(copied), moved, JSON.stringify({ before, after })]);
  await c.query(`INSERT INTO audit_log (actor_id, action, target, detail) VALUES ($1,'nonprofit.merge',$2,$3)`,
    [actorId, `nonprofit:${into.id}`, JSON.stringify({ merge: m, from: from ? from.name : cleanName(fromName), into: into.name, records: renamed.length, opportunities: oppIds.length })]);
  return { id: m, into: { id: into.id, name: into.name }, records: renamed.length, opportunities: oppIds.length };
}

async function undo(c, id, actorId = null) {
  const m = (await c.query('SELECT * FROM nonprofit_merges WHERE id=$1 FOR UPDATE', [id])).rows[0];
  if (!m) throw new MergeError('Merge not found.', 404);
  if (m.undone_at) throw new MergeError('That merge was already undone.');
  const into = (await c.query('SELECT * FROM nonprofits WHERE id=$1 FOR UPDATE', [m.into_id])).rows[0];
  if (!into) {
    const later = (await c.query('SELECT into_name FROM nonprofit_merges WHERE from_name=$1 AND undone_at IS NULL AND id>$2 ORDER BY id DESC LIMIT 1', [m.into_name, id])).rows[0];
    throw new MergeError(later ? `"${m.into_name}" was later merged into "${later.into_name}". Undo that merge first.` : `"${m.into_name}" is no longer in the directory, so this can't be undone.`);
  }
  if (nameKey(into.name) !== nameKey(m.into_name)) throw new MergeError(`"${m.into_name}" was renamed to "${into.name}" after this merge. Rename it back first, then undo.`);
  const before = await totals(c);
  let fromId = null;
  if (m.from_np) {
    const s = m.from_np;
    if ((await c.query('SELECT 1 FROM nonprofits WHERE id=$1 OR name=$2', [s.id, s.name])).rows.length) throw new MergeError(`"${s.name}" is already back in the directory.`);
    const cols = Object.keys(s).filter(k => s[k] !== undefined);
    const vals = cols.map(k => (k === 'logo' && s.logo ? Buffer.from(s.logo, 'base64') : s[k]));
    fromId = (await c.query(`INSERT INTO nonprofits (${cols.join(',')}) VALUES (${cols.map((_, i) => '$' + (i + 1)).join(',')}) RETURNING id`, vals)).rows[0].id;
    await c.query(`SELECT setval(pg_get_serial_sequence('nonprofits','id'), GREATEST((SELECT max(id) FROM nonprofits), 1))`);
    if (m.opp_ids.length) await c.query('UPDATE opportunities SET nonprofit_id=$2 WHERE id = ANY($1::int[]) AND nonprofit_id=$3', [m.opp_ids, fromId, into.id]);
    if (m.moved_aliases.length) await c.query('UPDATE nonprofit_aliases SET nonprofit_id=$2 WHERE id = ANY($1::int[]) AND nonprofit_id=$3', [m.moved_aliases, fromId, into.id]);
  }
  {
    const cp = m.copied || {};
    const s = m.from_np || {};
    if (cp.name) await c.query('UPDATE nonprofits SET name=$2 WHERE id=$1 AND name=$3', [into.id, cp.name, m.into_name]);
    for (const f of Object.keys(cp)) {
      if (f === 'logo') { if (s.logo) await c.query('UPDATE nonprofits SET logo=NULL, logo_type=NULL WHERE id=$1 AND logo=$2', [into.id, Buffer.from(s.logo, 'base64')]); continue; }
      if (COPY_FIELDS.includes(f)) await c.query(`UPDATE nonprofits SET ${f}=NULL WHERE id=$1 AND ${f}::text=$2::text`, [into.id, cp[f]]);
    }
  }
  // Put the old names back, only where the record still has the kept name.
  let restored = 0;
  for (const [t, rid, key, old] of m.renamed) {
    const where = key && KEYED.has(t) ? '(id=$1 OR import_key=$4)' : 'id=$1';
    const r = await c.query(`UPDATE ${t} SET org_name=$2 WHERE ${where} AND ${SQL_KEY('org_name')}=$3`, key && KEYED.has(t) ? [rid, old, nameKey(m.into_name), key] : [rid, old, nameKey(m.into_name)]);
    restored += r.rowCount;
  }
  await c.query('DELETE FROM nonprofit_aliases WHERE merge_id=$1', [id]);
  const after = await totals(c);
  if (!sameTotals(before, after)) throw new MergeError('Stopped: undoing would have changed hour totals. Nothing was changed.', 409);
  await c.query('UPDATE nonprofit_merges SET undone_at=now(), undone_by=$2 WHERE id=$1', [id, actorId]);
  await c.query(`INSERT INTO audit_log (actor_id, action, target, detail) VALUES ($1,'nonprofit.merge.undo',$2,$3)`,
    [actorId, `nonprofit:${into.id}`, JSON.stringify({ merge: id, from: m.from_name, into: m.into_name, restored })]);
  return { restored, fromId };
}

// Renaming a directory record carries its typed name along, and keeps the old name as an alias.
async function renameCascade(c, id, oldName, newName, actorId) {
  const ok = nameKey(oldName), nk = nameKey(newName);
  for (const t of NAME_TABLES) await c.query(`UPDATE ${t} SET org_name=$2 WHERE ${SQL_KEY('org_name')}=$1`, [ok, newName]);
  if (ok === nk) return;
  await c.query('DELETE FROM nonprofit_aliases WHERE alias_key=$1 AND nonprofit_id=$2', [nk, id]);
  await c.query(`INSERT INTO nonprofit_aliases (alias_key, alias, nonprofit_id, created_by) VALUES ($1,$2,$3,$4)
    ON CONFLICT (alias_key) DO UPDATE SET nonprofit_id=EXCLUDED.nonprofit_id`, [ok, oldName, id, actorId]);
}

module.exports = { NAME_TABLES, nameKey, cleanName, looseKey, initials, migrate, canonical, canonicalizer, totals, allNames, duplicates, mergeOne, undo, renameCascade, MergeError };
