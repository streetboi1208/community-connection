'use strict';
// Optional requirements on an opportunity (Eddie, Dec 13 2026). All off by default; most events use none of them.
//   - Minimum age (for guests; employees are adults)
//   - What to wear: dress code, footwear, which shirt (with a photo of the shirt)
//   - Guest age groups (e.g. "Under 6, free" / "6 to 12" / "Adult") for family events, free entry and team sports
// Privacy: guests give an age GROUP, never a birth date or exact age. Employees are never asked their age.
// The admin form sends `reqs` with the opportunity save (afterOppSave, same transaction). Employees get the
// requirements with the opportunity (oppExtras), and the sign-up checks each guest's age group (checkSignup).
const express = require('express');
const A = require('../auth');
const { one, audit } = require('../db');
const { Bad, str, int } = require('../util');

const name = 'eventreqs';
const DRESS = ['Casual', 'CNB shirt and jeans', 'Business casual', 'Business', 'Athletic wear', 'Costume or theme', 'Clothes that can get dirty'];
const SHOES = ['Closed-toe shoes', 'Athletic shoes', 'Non-slip shoes', 'Work boots'];

async function migrate(pool) {
  await pool.query(`CREATE TABLE IF NOT EXISTS opp_requirements (
    opp_id int PRIMARY KEY REFERENCES opportunities(id) ON DELETE CASCADE,
    min_age int CHECK (min_age BETWEEN 1 AND 99),
    min_age_note text NOT NULL DEFAULT '',
    dress text NOT NULL DEFAULT '',
    dress_note text NOT NULL DEFAULT '',
    shoes text NOT NULL DEFAULT '',
    shoes_note text NOT NULL DEFAULT '',
    shirt text NOT NULL DEFAULT '',
    shirt_photo bytea,
    age_groups jsonb NOT NULL DEFAULT '[]',
    updated_by int REFERENCES employees(id),
    updated_at timestamptz NOT NULL DEFAULT now())`);
}

const clean = (v, label, max) => str(v ?? '', label, { max, required: false }) || '';
function readPhoto(v) {
  const buf = Buffer.from(String(v).replace(/^data:image\/jpeg;base64,/, ''), 'base64');
  if (!(buf[0] === 0xff && buf[1] === 0xd8)) throw new Bad('The shirt photo could not be read. Try a different photo.');
  if (buf.length > 1200 * 1024) throw new Bad('The shirt photo is too large.');
  return buf;
}
// Age groups: label, ages from/to (to empty = and up), free entry. Ordered youngest first.
function readGroups(list) {
  if (!Array.isArray(list)) return [];
  if (list.length > 8) throw new Bad('Up to 8 age groups.');
  const out = list.map((g, i) => {
    const label = str(g?.label, `Age group ${i + 1} name`, { max: 40 });
    const from = int(g?.from ?? 0, `${label}: ages from`, { min: 0, max: 99 });
    const to = g?.to === '' || g?.to == null ? null : int(g.to, `${label}: ages to`, { min: from, max: 120 });
    return { label, from, to, free: !!g?.free };
  }).sort((a, b) => a.from - b.from);
  if (new Set(out.map(g => g.label.toLowerCase())).size !== out.length) throw new Bad('Each age group needs a different name.');
  return out;
}

async function afterOppSave(c, oppId, b, user) {
  const r = b.reqs;
  if (r === undefined) return; // older clients: leave as is
  const minAge = r.min_age === '' || r.min_age == null || r.min_age === 0 ? null : int(r.min_age, 'Minimum age', { min: 1, max: 99 });
  const v = {
    min_age: minAge, min_age_note: minAge ? clean(r.min_age_note, 'Age note', 200) : '',
    dress: clean(r.dress, 'Dress code', 60), dress_note: clean(r.dress_note, 'Dress code details', 400),
    shoes: clean(r.shoes, 'Footwear', 60), shoes_note: clean(r.shoes_note, 'Footwear details', 200),
    shirt: clean(r.shirt, 'Which shirt', 200), age_groups: readGroups(r.age_groups)
  };
  const cur = (await c.query('SELECT shirt_photo IS NOT NULL AS has FROM opp_requirements WHERE opp_id=$1', [oppId])).rows[0];
  // shirt_photo: a new JPEG (data URL), null to remove, undefined to keep.
  const photoSet = r.shirt_photo !== undefined;
  const photo = photoSet ? (r.shirt_photo ? readPhoto(r.shirt_photo) : null) : undefined;
  const empty = !v.min_age && !v.dress && !v.dress_note && !v.shoes && !v.shoes_note && !v.shirt && !v.age_groups.length && !(photoSet ? photo : cur && cur.has);
  if (empty) {
    const had = await c.query('DELETE FROM opp_requirements WHERE opp_id=$1', [oppId]);
    if (had.rowCount) await audit(user.id, 'opp.requirements.clear', `opp:${oppId}`, null, c);
    return;
  }
  await c.query(`INSERT INTO opp_requirements (opp_id, min_age, min_age_note, dress, dress_note, shoes, shoes_note, shirt, age_groups, shirt_photo, updated_by, updated_at)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,now())
      ON CONFLICT (opp_id) DO UPDATE SET min_age=EXCLUDED.min_age, min_age_note=EXCLUDED.min_age_note, dress=EXCLUDED.dress, dress_note=EXCLUDED.dress_note,
        shoes=EXCLUDED.shoes, shoes_note=EXCLUDED.shoes_note, shirt=EXCLUDED.shirt, age_groups=EXCLUDED.age_groups,
        shirt_photo=${photoSet ? 'EXCLUDED.shirt_photo' : 'opp_requirements.shirt_photo'}, updated_by=EXCLUDED.updated_by, updated_at=now()`,
  [oppId, v.min_age, v.min_age_note, v.dress, v.dress_note, v.shoes, v.shoes_note, v.shirt, JSON.stringify(v.age_groups), photo || null, user.id]);
  await audit(user.id, 'opp.requirements', `opp:${oppId}`, { min_age: v.min_age, dress: v.dress, shoes: v.shoes, age_groups: v.age_groups.length, photo: photoSet ? !!photo : undefined }, c);
}

async function load(oppId) {
  const r = await one(`SELECT min_age, min_age_note, dress, dress_note, shoes, shoes_note, shirt, age_groups, shirt_photo IS NOT NULL AS has_photo,
      extract(epoch FROM updated_at)::bigint AS v FROM opp_requirements WHERE opp_id=$1`, [oppId]);
  if (!r) return null;
  return { ...r, photo: r.has_photo ? `/api/opps/${oppId}/shirt.jpg?v=${r.v}` : null };
}
async function oppExtras(oppId) { return { requirements: await load(oppId) }; }

// A guest's group straddles the minimum age (e.g. 13 to 17 when the minimum is 16): the employee confirms.
const straddles = (g, min) => g.from < min && (g.to == null || g.to >= min);
const tooYoung = (g, min) => g.to != null && g.to < min;
// Called before the sign-up is saved. Adds each guest's age group; refuses guests under the minimum age.
async function checkSignup({ oppId, rawGuests, guests }) {
  const r = await load(oppId);
  if (!r || (!r.min_age && !r.age_groups.length)) return;
  guests.forEach((g, i) => {
    const raw = rawGuests[i] || {};
    if (r.age_groups.length) {
      const grp = r.age_groups.find(x => x.label === raw.age);
      if (!grp) throw new Bad(`Pick an age group for ${g.name}.`);
      if (r.min_age && tooYoung(grp, r.min_age)) throw new Bad(`${g.name} needs to be at least ${r.min_age} for this one.`);
      if (r.min_age && straddles(grp, r.min_age) && !raw.age_ok) throw new Bad(`Confirm ${g.name} is at least ${r.min_age}.`);
      Object.assign(g, { age: grp.label, age_from: grp.from, age_to: grp.to }, grp.free ? { free: true } : {});
    } else if (r.min_age) {
      if (!raw.age_ok) throw new Bad(`Confirm ${g.name} is at least ${r.min_age}.`);
      g.age_ok = true;
    }
  });
}

const r = express.Router();
r.get('/opps/:id/shirt.jpg', async (req, res) => {
  const id = int(req.params.id, 'id', { min: 1 });
  const row = await one('SELECT shirt_photo FROM opp_requirements WHERE opp_id=$1', [id]);
  if (!row || !row.shirt_photo) return res.status(404).end();
  res.set('Cache-Control', 'private, max-age=86400').type('image/jpeg').send(row.shirt_photo);
});
// Admin form: current requirements and the preset lists.
r.get('/admin/opps/:id/requirements', A.requirePerm('opps.create'), async (req, res) => {
  res.json({ requirements: await load(int(req.params.id, 'id', { min: 1 })), dress: DRESS, shoes: SHOES });
});
r.get('/admin/requirements/presets', A.requirePerm('opps.create'), (req, res) => res.json({ dress: DRESS, shoes: SHOES }));

module.exports = { name, migrate, router: r, afterOppSave, oppExtras, checkSignup, load, DRESS, SHOES };
