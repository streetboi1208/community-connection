'use strict';
// Saved guests (Eddie, Dec 13 2026): when an employee brings family or friends, the app remembers each person so next
// time they pick them from a list instead of retyping. The goal is that one person ("Joe", "Joe Rodriguez",
// "Joe Daniel Rodriguez") counts as ONE guest in Friends & family reports, not four.
//   - Each employee has their own guest list. Nobody else sees it except people who manage profiles (people.edit).
//   - Kept on purpose: name, relationship (optional), the age group last picked (never a birthday), shirt size.
//   - A new name that looks like a saved guest ("Did you mean Joe Daniel Rodriguez?") must be picked or confirmed
//     as someone new before the sign-up or ticket claim saves.
//   - Employees edit or remove their guests. Removing hides the guest from their list; past events still count.
//   - Admins merge duplicates for one employee. Merging moves kiosk friends-and-family records to the kept guest,
//     so reports count unique people.
// Hooks: checkSignup (volunteer sign-ups: runs after eventreqs, so the age group is known) and resolve() (tickets).
const crypto = require('crypto');
const express = require('express');
const { q, one, many, tx, audit } = require('../db');
const A = require('../auth');
const { Bad, int, oneOf, today } = require('../util');

const name = 'guests';
// Guests can be kids, so youth sizes are allowed here (never for employees).
const SIZES = require('../sizes').GUEST;
const RELATIONSHIPS = ['Spouse or partner', 'Child', 'Grandchild', 'Parent', 'Grandparent', 'Sibling', 'Other family', 'Friend'];

async function migrate(pool) {
  await pool.query(`CREATE TABLE IF NOT EXISTS saved_guests (
    id serial PRIMARY KEY,
    employee_id int NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
    name text NOT NULL,
    name_key text NOT NULL,
    aliases text[] NOT NULL DEFAULT '{}',   -- other spellings merged into this guest
    relationship text,
    age_group text,                         -- the label last picked at sign-up (e.g. "13 to 17"); never a birth date
    shirt_size text,
    times int NOT NULL DEFAULT 0,           -- sign-ups and ticket claims this guest was part of
    last_used date,
    merged_into int REFERENCES saved_guests(id) ON DELETE SET NULL,
    removed_at timestamptz,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now())`);
  await pool.query(`CREATE INDEX IF NOT EXISTS saved_guests_emp_idx ON saved_guests(employee_id)`);
  await pool.query(`CREATE UNIQUE INDEX IF NOT EXISTS saved_guests_key_uq ON saved_guests(employee_id, name_key) WHERE merged_into IS NULL`);
}

const canManage = user => A.can(user, 'people.edit');
async function perms(user) { return canManage(user) ? ['guests.manage'] : []; }

// ---------- names ----------
const cleanName = s => String(s ?? '').trim().replace(/\s+/g, ' ').slice(0, 80);
const SUFFIX = new Set(['jr', 'sr', 'ii', 'iii', 'iv']);
const keyOf = s => cleanName(s).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim();
const tokens = s => keyOf(s).split(' ').filter(t => t && !SUFFIX.has(t));
// Common nicknames, so "Joe" and "Joseph" are the same first name.
const NICK = {};
[['joseph', 'joe', 'joey', 'jose'], ['albert', 'al', 'bert'], ['alfred', 'al', 'alfie'], ['allen', 'al'], ['alan', 'al'], ['ronald', 'ron', 'ronnie'], ['donald', 'don', 'donnie'], ['gerald', 'jerry'], ['charles', 'charlie', 'chuck'], ['gregory', 'greg'], ['jeffrey', 'jeff'], ['joshua', 'josh'], ['zachary', 'zach'], ['nathaniel', 'nate', 'nathan'], ['amanda', 'mandy'], ['melissa', 'missy'], ['cynthia', 'cindy'], ['kimberly', 'kim'], ['angela', 'angie'], ['michael', 'mike', 'mikey'], ['william', 'will', 'bill', 'billy', 'liam'], ['robert', 'rob', 'bob', 'bobby', 'robbie'],
  ['richard', 'rick', 'ricky', 'rich', 'dick'], ['james', 'jim', 'jimmy', 'jamie'], ['john', 'johnny', 'jack'], ['jonathan', 'jon'], ['thomas', 'tom', 'tommy'],
  ['christopher', 'chris'], ['christina', 'chris', 'tina', 'christine'], ['daniel', 'dan', 'danny'], ['david', 'dave'], ['matthew', 'matt'], ['anthony', 'tony'],
  ['andrew', 'andy', 'drew'], ['edward', 'ed', 'eddie', 'ted'], ['benjamin', 'ben', 'benny'], ['samuel', 'sam', 'sammy'], ['samantha', 'sam', 'sammy'],
  ['alexander', 'alex'], ['alexandra', 'alex', 'lexi'], ['nicholas', 'nick'], ['steven', 'steve', 'stephen'], ['timothy', 'tim'], ['kenneth', 'ken', 'kenny'],
  ['elizabeth', 'liz', 'beth', 'betty', 'lizzie', 'eliza'], ['katherine', 'kate', 'katie', 'kathy', 'catherine', 'kat'], ['margaret', 'maggie', 'meg', 'peggy'],
  ['jennifer', 'jen', 'jenny'], ['jessica', 'jess', 'jessie'], ['rebecca', 'becky', 'becca'], ['patricia', 'pat', 'patty', 'trish'], ['patrick', 'pat'],
  ['victoria', 'vicky', 'tori'], ['abigail', 'abby'], ['deborah', 'debbie', 'deb'], ['susan', 'sue', 'susie'], ['francisco', 'frank', 'paco', 'pancho'],
  ['guadalupe', 'lupe'], ['jesus', 'chuy'], ['roberto', 'beto'], ['alberto', 'beto'], ['eduardo', 'lalo'], ['ignacio', 'nacho'], ['enrique', 'kike']
].forEach(([full, ...n]) => [full, ...n].forEach(x => { (NICK[x] = NICK[x] || new Set()).add(full); }));
const firstSame = (a, b) => a === b || (a.length === 1 && b[0] === a) || (b.length === 1 && a[0] === b)
  || [...(NICK[a] || [])].some(x => x === b || (NICK[b] && NICK[b].has(x)));
function dist(a, b) {
  if (a === b) return 0;
  const m = a.length, n = b.length; let prev = Array.from({ length: n + 1 }, (_, j) => j);
  for (let i = 1; i <= m; i++) { const cur = [i]; for (let j = 1; j <= n; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)); prev = cur; }
  return prev[n];
}
const tokSame = (a, b) => a === b || (Math.min(a.length, b.length) >= 5 && dist(a, b) <= 1) || firstSame(a, b);
// Could these two names be the same person? Catches "Joe Rodriguez" vs "Joe Daniel Rodriguez", "Daniel Rodriguez",
// "Joseph Rodriguez", "Joe Rodriquez" (typo) and "Joe". Different first names with the same last name don't match.
function similar(x, y) {
  const a = tokens(x), b = tokens(y);
  if (!a.length || !b.length) return false;
  if (a.join(' ') === b.join(' ')) return true;
  const [s, l] = a.length <= b.length ? [a, b] : [b, a];
  if (s.length === 1) return firstSame(s[0], l[0]) || s[0] === l[0];
  // Same first and last name (middle names aside).
  if (tokSame(s[0], l[0]) && tokSame(s[s.length - 1], l[l.length - 1])) return true;
  // Every name in the shorter one is in the longer one ("Daniel Rodriguez" in "Joe Daniel Rodriguez").
  const used = new Set();
  if (s.every(t => { const i = l.findIndex((u, k) => !used.has(k) && (t === u || (t.length >= 5 && dist(t, u) <= 1))); if (i < 0) return false; used.add(i); return true; })) return true;
  const ka = a.join(' '), kb = b.join(' ');
  return Math.min(ka.length, kb.length) >= 8 && dist(ka, kb) <= 2;
}

// ---------- data ----------
const COLS = 'id, name, relationship, age_group, shirt_size, times, last_used, aliases';
const view = g => ({ id: g.id, name: g.name, relationship: g.relationship, age_group: g.age_group, shirt_size: g.shirt_size, times: g.times, last_used: g.last_used, aliases: g.aliases || [] });
const run = (c, sql, args) => (c ? c.query(sql, args).then(r => r.rows) : many(sql, args));
const active = (empId, c) => run(c, `SELECT ${COLS}, name_key FROM saved_guests WHERE employee_id=$1 AND merged_into IS NULL AND removed_at IS NULL ORDER BY last_used DESC NULLS LAST, name`, [empId]);
// Saved guests that look like this name (never the exact same one).
async function matches(empId, nm, c) {
  const k = keyOf(nm);
  const list = await active(empId, c);
  const exact = list.find(g => g.name_key === k || (g.aliases || []).some(x => keyOf(x) === k)) || null;
  const close = list.filter(g => g !== exact && (similar(nm, g.name) || (g.aliases || []).some(x => similar(nm, x))));
  return { exact, similar: close };
}

// Turns typed or picked guests into saved guests. list: [{ name, gid, new_ok }]. Returns [{ id, name }] in order.
// A picked guest (gid) keeps its saved spelling. A typed name that matches a saved one exactly reuses it.
// A typed name that only looks like a saved guest is refused until the employee picks them or says it's someone new.
async function resolve(empId, list, c) {
  const out = [];
  const k0 = new Set();
  for (const [i, raw] of list.entries()) {
    const nm = cleanName(raw && raw.name);
    const gid = raw && raw.gid ? Number(raw.gid) : null;
    let g = null;
    if (gid) {
      g = (await run(c, `SELECT ${COLS}, name_key, merged_into, removed_at FROM saved_guests WHERE id=$1 AND employee_id=$2`, [gid, empId]))[0];
      if (g && g.merged_into) g = (await run(c, `SELECT ${COLS}, name_key, merged_into, removed_at FROM saved_guests WHERE id=$1`, [g.merged_into]))[0];
      if (g && g.removed_at) await run(c, 'UPDATE saved_guests SET removed_at=NULL WHERE id=$1', [g.id]);
      // Picked from the list but then retyped as someone else: treat it as typed.
      if (g && nm && keyOf(nm) !== g.name_key && !(g.aliases || []).some(x => keyOf(x) === keyOf(nm)) && !similar(nm, g.name)) g = null;
    }
    if (!g) {
      if (!nm) throw new Bad(`Add guest ${i + 1}'s full name.`);
      const k = keyOf(nm);
      // Removed guests come back when typed again, so their history stays with them.
      g = (await run(c, `SELECT ${COLS}, name_key, removed_at FROM saved_guests WHERE employee_id=$1 AND merged_into IS NULL AND (name_key=$2 OR $2 = ANY(SELECT lower(x) FROM unnest(aliases) x))
                        ORDER BY removed_at NULLS FIRST LIMIT 1`, [empId, k]))[0];
      if (g && g.removed_at) await run(c, 'UPDATE saved_guests SET removed_at=NULL WHERE id=$1', [g.id]);
      if (!g) {
        const m = await matches(empId, nm, c);
        if (m.similar.length && !(raw && raw.new_ok)) {
          const e = new Bad(`Is "${nm}" the same person as ${m.similar.map(x => x.name).join(' or ')}? Pick them from your saved guests, or confirm ${nm} is someone new.`, 409);
          e.extra = { similar: { index: i, name: nm, guests: m.similar.map(view) } };
          throw e;
        }
        g = (await run(c, `INSERT INTO saved_guests (employee_id, name, name_key) VALUES ($1,$2,$3)
                          ON CONFLICT (employee_id, name_key) WHERE merged_into IS NULL DO UPDATE SET removed_at=NULL RETURNING ${COLS}`, [empId, nm, k]))[0];
      }
    }
    if (k0.has(g.id)) throw new Bad(`${g.name} is listed twice.`);
    k0.add(g.id);
    out.push({ id: g.id, name: g.name });
  }
  return out;
}
// Counts a use and keeps the latest age group and shirt size picked for each guest.
async function used(empId, guests, c) {
  for (const g of guests) {
    if (!g.gid && !g.id) continue;
    await run(c, `UPDATE saved_guests SET times=times+1, last_used=$3, age_group=COALESCE($4, age_group), shirt_size=COALESCE($5, shirt_size), updated_at=now()
                  WHERE id=$1 AND employee_id=$2`, [g.gid || g.id, empId, today(), g.age || null, g.size || null]);
  }
}

// Volunteer sign-up hook (runs after eventreqs, before teams): every guest becomes a saved guest and carries its id.
async function checkSignup({ rawGuests, guests, user }) {
  if (!guests.length) return;
  const r = await resolve(user.id, guests.map((g, i) => ({ name: g.name, gid: rawGuests[i] && rawGuests[i].gid, new_ok: rawGuests[i] && rawGuests[i].new_ok })));
  r.forEach((x, i) => { guests[i].name = x.name; guests[i].gid = x.id; });
}
async function afterSignup({ guests, user, added, waited }) {
  if (guests.length && (added.length || waited.length)) await used(user.id, guests);
}

// Kiosk friends-and-family code for one guest. Saved guests use their id, so spelling never splits a person.
const legacyCode = (empId, nm) => 'K' + crypto.createHash('sha1').update(`${empId}|${String(nm).toLowerCase()}`).digest('hex').slice(0, 10);
const guestCode = (empId, g, fallback) => (g && g.gid ? 'G' + g.gid : legacyCode(empId, g && g.name ? g.name : fallback));

// Groups of saved guests (one employee each) that look like the same person.
function dupeGroups(rows) {
  const by = new Map();
  rows.forEach(g => { if (!by.has(g.employee_id)) by.set(g.employee_id, []); by.get(g.employee_id).push(g); });
  const groups = [];
  for (const list of by.values()) {
    const seen = new Set();
    list.forEach((g, i) => {
      if (seen.has(g.id)) return;
      const grp = [g];
      for (let j = i + 1; j < list.length; j++) if (!seen.has(list[j].id) && grp.some(x => similar(x.name, list[j].name))) grp.push(list[j]);
      if (grp.length > 1) { grp.forEach(x => seen.add(x.id)); groups.push(grp); }
    });
  }
  return groups;
}

async function merge(user, keepId, ids) {
  return tx(async c => {
    const keep = (await c.query('SELECT * FROM saved_guests WHERE id=$1 AND merged_into IS NULL', [keepId])).rows[0];
    if (!keep) throw new Bad('Guest not found.', 404);
    const rest = (await c.query('SELECT * FROM saved_guests WHERE id = ANY($1::int[]) AND id<>$2 AND merged_into IS NULL', [ids, keepId])).rows;
    if (!rest.length) throw new Bad('Pick at least one other guest to merge.');
    if (rest.some(g => g.employee_id !== keep.employee_id)) throw new Bad('Only guests saved by the same employee can be merged.');
    const names = [...new Set([...keep.aliases, ...rest.flatMap(g => [g.name, ...g.aliases])].filter(n => keyOf(n) !== keep.name_key))];
    const sum = rest.reduce((a, g) => a + g.times, 0);
    const last = [keep, ...rest].map(g => g.last_used).filter(Boolean).sort((a, b) => b - a)[0] || null;
    await c.query(`UPDATE saved_guests SET aliases=$2, times=times+$3, last_used=$4, removed_at=NULL,
        relationship=COALESCE(relationship,$5), age_group=COALESCE(age_group,$6), shirt_size=COALESCE(shirt_size,$7), updated_at=now() WHERE id=$1`,
    [keep.id, names, sum, last, rest.find(g => g.relationship)?.relationship || null, rest.find(g => g.age_group)?.age_group || null, rest.find(g => g.shirt_size)?.shirt_size || null]);
    await c.query('UPDATE saved_guests SET merged_into=$1, updated_at=now() WHERE id = ANY($2::int[])', [keep.id, rest.map(g => g.id)]);
    // Point anything that referenced the old records at the kept guest.
    await c.query('UPDATE saved_guests SET merged_into=$1 WHERE merged_into = ANY($2::int[])', [keep.id, rest.map(g => g.id)]);
    const codes = [...rest.map(g => 'G' + g.id), ...[keep, ...rest].flatMap(g => [g.name, ...g.aliases]).map(n => legacyCode(keep.employee_id, n))];
    const moved = (await c.query(`UPDATE guest_hours SET guest_code=$1 WHERE guest_code = ANY($2::text[]) AND $3 = ANY(host_ids)`, ['G' + keep.id, codes, keep.employee_id])).rowCount;
    const gids = rest.map(g => g.id);
    for (const t of ['signups', 'waitlist']) {
      await c.query(`UPDATE ${t} SET guests = (SELECT jsonb_agg(CASE WHEN (g->>'gid')::int = ANY($2::int[]) THEN jsonb_set(g, '{gid}', to_jsonb($1::int)) ELSE g END)
                       FROM jsonb_array_elements(guests) g)
                     WHERE employee_id=$3 AND jsonb_typeof(guests)='array' AND jsonb_array_length(guests) > 0 AND guests::text LIKE '%"gid"%'`, [keep.id, gids, keep.employee_id]);
    }
    await audit(user.id, 'guests.merge', `saved_guest:${keep.id}`, { merged: gids, employee: keep.employee_id, kiosk_records: moved }, c);
    return { kept: keep.id, merged: gids.length, kiosk_records: moved };
  });
}

// ---------- routes ----------
const r = express.Router();
const signedIn = A.requireUser;
function readFields(b, partial) {
  const v = {};
  if (!partial || b.name !== undefined) {
    v.name = cleanName(b.name);
    if (!/\S+ \S+/.test(v.name)) throw new Bad('Add their first and last name.');
  }
  if (!partial || b.relationship !== undefined) v.relationship = b.relationship ? oneOf(b.relationship, 'Relationship', RELATIONSHIPS) : null;
  if (!partial || b.shirt_size !== undefined) v.shirt_size = b.shirt_size ? oneOf(b.shirt_size, 'Shirt size', SIZES) : null;
  return v;
}

r.get('/my-guests', signedIn, async (req, res) => {
  res.json({ guests: (await active(req.user.id)).map(view), relationships: RELATIONSHIPS, sizes: SIZES });
});
// "Did you mean...?" while typing a new guest.
r.post('/my-guests/match', signedIn, async (req, res) => {
  const nm = cleanName(req.body && req.body.name);
  if (!nm) return res.json({ exact: null, similar: [] });
  const m = await matches(req.user.id, nm);
  res.json({ exact: m.exact ? view(m.exact) : null, similar: m.similar.map(view) });
});
r.post('/my-guests', signedIn, async (req, res) => {
  const b = req.body || {};
  const v = readFields(b);
  const m = await matches(req.user.id, v.name);
  if (m.exact) throw new Bad(`${m.exact.name} is already on your list.`, 409);
  if (m.similar.length && !b.new_ok) return res.status(409).json({ error: `Is this the same person as ${m.similar.map(x => x.name).join(' or ')}?`, similar: m.similar.map(view) });
  const g = await one(`INSERT INTO saved_guests (employee_id, name, name_key, relationship, shirt_size) VALUES ($1,$2,$3,$4,$5)
      ON CONFLICT (employee_id, name_key) WHERE merged_into IS NULL DO UPDATE SET removed_at=NULL, relationship=EXCLUDED.relationship, shirt_size=EXCLUDED.shirt_size, updated_at=now()
      RETURNING ${COLS}`, [req.user.id, v.name, keyOf(v.name), v.relationship, v.shirt_size]);
  await audit(req.user.id, 'guests.add', `saved_guest:${g.id}`, null);
  res.json({ guest: view(g) });
});
r.put('/my-guests/:id', signedIn, async (req, res) => {
  const id = int(req.params.id, 'id', { min: 1 });
  const g = await one('SELECT * FROM saved_guests WHERE id=$1 AND employee_id=$2 AND merged_into IS NULL AND removed_at IS NULL', [id, req.user.id]);
  if (!g) throw new Bad('Guest not found.', 404);
  const v = readFields(req.body || {}, true);
  if (v.name !== undefined) {
    const k = keyOf(v.name);
    if (k !== g.name_key && await one('SELECT 1 FROM saved_guests WHERE employee_id=$1 AND name_key=$2 AND merged_into IS NULL AND id<>$3', [req.user.id, k, id])) throw new Bad(`You already have ${v.name} saved.`, 409);
    // Keep the old spelling so past kiosk records still find this guest.
    if (k !== g.name_key) await q('UPDATE saved_guests SET aliases = array_append(aliases, $2) WHERE id=$1 AND NOT ($2 = ANY(aliases))', [id, g.name]);
    v.name_key = k;
  }
  const keys = Object.keys(v);
  if (keys.length) await q(`UPDATE saved_guests SET ${keys.map((k, i) => `${k}=$${i + 2}`).join(', ')}, updated_at=now() WHERE id=$1`, [id, ...keys.map(k => v[k])]);
  res.json({ guest: view(await one(`SELECT ${COLS} FROM saved_guests WHERE id=$1`, [id])) });
});
// Remove from my list. Past events keep counting; typing the name again brings them back.
r.delete('/my-guests/:id', signedIn, async (req, res) => {
  const id = int(req.params.id, 'id', { min: 1 });
  const x = await q('UPDATE saved_guests SET removed_at=now() WHERE id=$1 AND employee_id=$2 AND merged_into IS NULL AND removed_at IS NULL', [id, req.user.id]);
  if (!x.rowCount) throw new Bad('Guest not found.', 404);
  await audit(req.user.id, 'guests.remove', `saved_guest:${id}`, null);
  res.json({ ok: true });
});

// Admin: every saved guest, possible duplicates, and merge.
const manage = (req, res, next) => (canManage(req.user) ? next() : res.status(403).json({ error: "You don't have access to that." }));
r.get('/admin/guests', signedIn, manage, async (req, res) => {
  const scope = A.marketScope(req.user);
  const rows = await many(`SELECT g.id, g.employee_id, g.name, g.relationship, g.age_group, g.times, to_char(g.last_used,'YYYY-MM-DD') AS last_used, g.aliases, g.removed_at IS NOT NULL AS removed,
      e.first_name || ' ' || e.last_name AS employee, b.name AS branch,
      COALESCE((SELECT round(sum(minutes) FILTER (WHERE otype <> 'other')/60.0, 1) FROM guest_hours gh WHERE gh.guest_code = 'G' || g.id), 0)::float AS hours
    FROM saved_guests g JOIN employees e ON e.id=g.employee_id LEFT JOIN branches b ON b.id=e.branch_id
    WHERE g.merged_into IS NULL AND ($1::int IS NULL OR e.market_id=$1) ORDER BY e.last_name, e.first_name, g.name`, [scope]);
  const groups = dupeGroups(rows);
  const hosts = new Set(rows.map(g => g.employee_id)).size;
  res.json({ guests: rows, dupes: groups.map(g => g.map(x => x.id)), totals: { guests: rows.length, hosts, dupes: groups.length } });
});
r.post('/admin/guests/merge', signedIn, manage, async (req, res) => {
  const b = req.body || {};
  const keep = int(b.keep, 'Guest to keep', { min: 1 });
  const ids = (Array.isArray(b.merge) ? b.merge : []).map(x => int(x, 'Guest', { min: 1 }));
  const scope = A.marketScope(req.user);
  if (scope && !(await one('SELECT 1 FROM saved_guests g JOIN employees e ON e.id=g.employee_id WHERE g.id=$1 AND e.market_id=$2', [keep, scope]))) throw new Bad('Guest not found.', 404);
  res.json(await merge(req.user, keep, ids));
});

module.exports = { name, migrate, perms, router: r, checkSignup, afterSignup, resolve, used, guestCode, similar, keyOf, dupeGroups, merge, RELATIONSHIPS };
