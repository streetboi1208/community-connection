'use strict';
const express = require('express');
const { q, one, many, tx, audit, setting } = require('../db');
const A = require('../auth');
const { Bad, str, int, bool, isoDate, hhmm, oneOf, today, parseCsv, toCsv } = require('../util');
const { normFloor } = require('../floors');

const { promoteWaitlist, SPOTS } = require('../waitlist');
const pii = require('../pii');
const canonicalOrg = name => require('../nonprofit-names').canonical(require('../db').pool, name);
const security = require('../security');
const U = require('../usernames');
const r = express.Router();

// Every admin route needs a signed-in user with at least one role.
r.use((req, res, next) => {
  if (!req.user) return res.status(401).json({ error: 'Please sign in.' });
  if (req.user.must_change) return res.status(403).json({ error: 'Please set a new password first.', mustChange: true });
  if (!A.isAdminish(req.user)) return res.status(403).json({ error: "You don't have access to that." });
  next();
});

// Market admins only act inside the market on their own profile.
function assertMarket(user, marketId) {
  const m = A.marketScope(user);
  if (m && Number(marketId) !== Number(m)) throw new Bad('That belongs to another market.', 403);
}
async function employeeInScope(user, id) {
  const e = await one('SELECT id, market_id, first_name, last_name, username, roles FROM employees WHERE id=$1', [id]);
  if (!e) throw new Bad('Employee not found.', 404);
  assertMarket(user, e.market_id);
  return e;
}

// ================= Opportunities =================
r.get('/opps', A.requirePerm('opps.create', 'rosters.view', 'kiosk.run'), async (req, res) => {
  const m = A.marketScope(req.user);
  const rows = await many(
    `SELECT o.id, o.otype, o.title, o.status, o.location, m.name AS market, n.name AS nonprofit, o.market_id,
            (SELECT min(date) FROM shifts WHERE opp_id=o.id) AS first_date,
            (SELECT max(date) FROM shifts WHERE opp_id=o.id) AS last_date,
            (SELECT COALESCE(sum(capacity),0)::int FROM shifts WHERE opp_id=o.id) AS cap,
            (SELECT ${SPOTS} FROM signups su JOIN shifts s ON s.id=su.shift_id WHERE s.opp_id=o.id) AS filled
       FROM opportunities o JOIN markets m ON m.id=o.market_id LEFT JOIN nonprofits n ON n.id=o.nonprofit_id
      WHERE ($1::int IS NULL OR o.market_id=$1) AND ($2 OR (SELECT max(date) FROM shifts WHERE opp_id=o.id) >= $3::date)
      ORDER BY first_date DESC NULLS FIRST, o.id DESC LIMIT 300`, [m, req.query.past === '1', today()]);
  res.json({ opps: rows });
});

r.get('/opps/:id', A.requirePerm('opps.create', 'rosters.view', 'kiosk.run'), async (req, res) => {
  const id = int(req.params.id, 'id', { min: 1 });
  const o = await one(`SELECT o.*, n.name AS nonprofit FROM opportunities o LEFT JOIN nonprofits n ON n.id=o.nonprofit_id WHERE o.id=$1`, [id]);
  if (!o) throw new Bad('Not found.', 404);
  assertMarket(req.user, o.market_id);
  const shifts = await many(
    `SELECT id, label, date, to_char(start_time,'HH24:MI') AS start, to_char(end_time,'HH24:MI') AS "end", capacity
       FROM shifts WHERE opp_id=$1 ORDER BY date, start_time`, [id]);
  res.json({ opp: o, shifts });
});

async function saveOpp(req, id) {
  const b = req.body || {};
  const otype = oneOf(b.otype || 'community', 'Type', ['community', 'bank', 'social']);
  // Only roles that can create volunteer opportunities post them (Marketing creates ticketed events only).
  if (otype === 'community' && !A.can(req.user, 'opps.createVolunteer')) throw new Bad('Your role can create CNB and off-the-clock events, not volunteer opportunities.', 403);
  const marketId = int(b.market_id, 'Market', { min: 1 });
  assertMarket(req.user, marketId);
  const title = str(b.title, 'Title', { max: 120 });
  const location = str(b.location, 'Location', { max: 120 });
  const address = str(b.address, 'Address', { max: 200, required: false });
  const description = str(b.description, 'Description', { max: 4000, required: false }) || '';
  const status = oneOf(b.status || 'published', 'Status', ['draft', 'published', 'cancelled']);
  let nonprofitId = null;
  if (otype === 'community') {
    const npName = await canonicalOrg(str(b.nonprofit, 'Nonprofit', { max: 120 })); // a merged-away name lands on the kept record
    const np = await one('INSERT INTO nonprofits (name, market_id) VALUES ($1,$2) ON CONFLICT (name) DO UPDATE SET name=EXCLUDED.name RETURNING id', [npName, marketId]);
    nonprofitId = np.id;
  }
  const shifts = (Array.isArray(b.shifts) ? b.shifts : []).map((s, i) => {
    const start = hhmm(s.start, `Shift ${i + 1} start`), end = hhmm(s.end, `Shift ${i + 1} end`);
    if (end <= start) throw new Bad(`Shift ${i + 1} must end after it starts.`);
    return {
      id: s.id ? int(s.id, 'Shift id', { min: 1 }) : null,
      date: isoDate(s.date, `Shift ${i + 1} date`), start, end,
      capacity: int(s.capacity, `Shift ${i + 1} spots`, { min: 1, max: 5000 }),
      label: str(s.label, 'Shift label', { max: 60, required: false })
    };
  });
  if (!shifts.length) throw new Bad('Add at least one shift.');
  // CRA community development service: serves low- to moderate-income people AND uses financial knowledge.
  const lmi = otype === 'social' ? false : bool(b.cra_lmi);
  const fin = otype === 'social' ? false : bool(b.cra_finance);
  const cols = [otype, title, nonprofitId, marketId, location, address, description, bool(b.collect_shirts), lmi && fin,
    str(b.cra_note, 'CRA note', { max: 300, required: false }), status, lmi, fin,
    b.max_guests === undefined ? 4 : int(b.max_guests, 'Guests per employee', { min: 0, max: 10 })];
  return tx(async c => {
    let oppId = id;
    if (id) {
      const cur = (await c.query('SELECT market_id FROM opportunities WHERE id=$1 FOR UPDATE', [id])).rows[0];
      if (!cur) throw new Bad('Not found.', 404);
      assertMarket(req.user, cur.market_id);
      await c.query(`UPDATE opportunities SET otype=$2,title=$3,nonprofit_id=$4,market_id=$5,location=$6,address=$7,description=$8,
                     collect_shirts=$9,cra=$10,cra_note=$11,status=$12,cra_lmi=$13,cra_finance=$14,max_guests=$15 WHERE id=$1`, [id, ...cols]);
    } else {
      oppId = (await c.query(`INSERT INTO opportunities (otype,title,nonprofit_id,market_id,location,address,description,collect_shirts,cra,cra_note,status,cra_lmi,cra_finance,max_guests,created_by)
                              VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15) RETURNING id`, [...cols, req.user.id])).rows[0].id;
    }
    const keep = shifts.filter(s => s.id).map(s => s.id);
    // Removing a shift that has sign-ups is blocked so nobody is silently dropped.
    const dropped = (await c.query(`SELECT s.id FROM shifts s WHERE s.opp_id=$1 AND NOT (s.id = ANY($2::int[]))
                                     AND EXISTS (SELECT 1 FROM signups WHERE shift_id=s.id)`, [oppId, keep])).rows;
    if (dropped.length) throw new Bad('A shift you removed has people signed up. Move or cancel them first.', 409);
    await c.query('DELETE FROM shifts WHERE opp_id=$1 AND NOT (id = ANY($2::int[]))', [oppId, keep]);
    for (const s of shifts) {
      if (s.id) {
        const n = (await c.query(`SELECT ${SPOTS} AS n FROM signups WHERE shift_id=$1`, [s.id])).rows[0].n;
        if (s.capacity < n) throw new Bad(`A shift has ${n} people signed up (guests included); spots can't go below that.`, 409);
        const u = await c.query('UPDATE shifts SET date=$3,start_time=$4,end_time=$5,capacity=$6,label=$7 WHERE id=$1 AND opp_id=$2',
          [s.id, oppId, s.date, s.start, s.end, s.capacity, s.label]);
        if (!u.rowCount) throw new Bad('A shift was not found.');
        await promoteWaitlist(c, s.id); // more spots: move people up from the waitlist
      } else {
        await c.query('INSERT INTO shifts (opp_id,date,start_time,end_time,capacity,label) VALUES ($1,$2,$3,$4,$5,$6)',
          [oppId, s.date, s.start, s.end, s.capacity, s.label]);
      }
    }
    // Feature modules save their own parts of the form (repeats...) in the same transaction.
    for (const m of require('../modules').mods) if (m.afterOppSave) await m.afterOppSave(c, oppId, b, req.user, { isNew: !id });
    await audit(req.user.id, id ? 'opp.update' : 'opp.create', `opp:${oppId}`, { title, status }, c);
    return oppId;
  });
}
r.post('/opps', A.requirePerm('opps.create'), async (req, res) => res.json({ ok: true, id: await saveOpp(req, null) }));
r.put('/opps/:id', A.requirePerm('opps.create'), async (req, res) => res.json({ ok: true, id: await saveOpp(req, int(req.params.id, 'id', { min: 1 })) }));

// Roster: who signed up, by shift
r.get('/opps/:id/roster', A.requirePerm('rosters.view', 'kiosk.run'), async (req, res) => {
  const id = int(req.params.id, 'id', { min: 1 });
  const o = await one('SELECT id, title, market_id FROM opportunities WHERE id=$1', [id]);
  if (!o) throw new Bad('Not found.', 404);
  assertMarket(req.user, o.market_id);
  const rows = await many(
    `SELECT s.id AS shift_id, s.date, to_char(s.start_time,'HH24:MI') AS start, to_char(s.end_time,'HH24:MI') AS "end", s.capacity, s.label,
            e.id AS employee_id, e.first_name, e.last_name, b.name AS branch, su.shirt_size, COALESCE(su.guests, '[]') AS guests
       FROM shifts s LEFT JOIN signups su ON su.shift_id=s.id LEFT JOIN employees e ON e.id=su.employee_id
       LEFT JOIN branches b ON b.id=e.branch_id
      WHERE s.opp_id=$1 ORDER BY s.date, s.start_time, e.last_name`, [id]);
  if (req.query.format === 'csv') {
    await security.exported(req, `event roster ${id}`, rows.filter(x => x.employee_id).length);
    res.type('text/csv').attachment(`roster-${id}.csv`);
    // One row per person; guests follow their host, marked as guests.
    return res.send(toCsv(['Date', 'Start', 'End', 'Shift', 'First', 'Last', 'Branch', 'Shirt', 'Guest of', 'Age group'],
      rows.filter(x => x.employee_id).flatMap(x => [[x.date, x.start, x.end, x.label, x.first_name, x.last_name, x.branch, x.shirt_size, '', ''],
        ...x.guests.map(g => { const [f, ...l] = g.name.split(' '); return [x.date, x.start, x.end, x.label, f, l.join(' '), '', g.size || '', `${x.first_name} ${x.last_name}`, g.age ? g.age + (g.free ? ' (free)' : '') : '']; })])));
  }
  const waiting = await many(
    `SELECT w.shift_id, e.first_name, e.last_name, jsonb_array_length(w.guests) AS guests, w.created_at FROM waitlist w JOIN shifts s ON s.id=w.shift_id JOIN employees e ON e.id=w.employee_id
      WHERE s.opp_id=$1 ORDER BY w.shift_id, w.created_at, w.id`, [id]);
  res.json({ opp: o, rows, waiting });
});

// ================= Hours and approvals =================
r.get('/approvals', A.requirePerm('hours.approve'), async (req, res) => {
  const m = A.marketScope(req.user);
  const rows = await many(
    `SELECT h.id, h.date, h.minutes, h.otype, h.org_name, h.details, h.created_at, h.cra_lmi, h.cra_finance, h.no_photo_reason, h.source, e.id AS employee_id, e.first_name, e.last_name,
            mk.name AS market, b.name AS branch,
            COALESCE((SELECT array_agg(hp.id ORDER BY hp.id) FROM hours_photos hp WHERE hp.hours_id=h.id), '{}') AS photos
       FROM hours h JOIN employees e ON e.id=h.employee_id JOIN markets mk ON mk.id=e.market_id LEFT JOIN branches b ON b.id=e.branch_id
      WHERE h.status='pending' AND ($1::int IS NULL OR e.market_id=$1) ORDER BY h.created_at`, [m]);
  // Board service hours members logged against an approved seat (no photo needed).
  const board = await many(
    `SELECT bh.id, bh.date, bh.minutes, bh.details, bh.created_at, bs.org_name, bs.title, e.id AS employee_id, e.first_name, e.last_name,
            mk.name AS market, b.name AS branch
       FROM board_hours bh JOIN board_seats bs ON bs.id=bh.board_seat_id JOIN employees e ON e.id=bh.employee_id
       JOIN markets mk ON mk.id=e.market_id LEFT JOIN branches b ON b.id=e.branch_id
      WHERE bh.status='pending' AND ($1::int IS NULL OR e.market_id=$1) ORDER BY bh.created_at`, [m]);
  res.json({ rows, board });
});

r.post('/hours/:id/decide', A.requirePerm('hours.approve'), async (req, res) => {
  const id = int(req.params.id, 'id', { min: 1 });
  const decision = oneOf(req.body?.decision, 'Decision', ['approved', 'rejected']);
  const note = str(req.body?.note, 'Note', { max: 300, required: decision === 'rejected' });
  const h = await one('SELECT h.id, h.status, h.employee_id, e.market_id FROM hours h JOIN employees e ON e.id=h.employee_id WHERE h.id=$1', [id]);
  if (!h) throw new Bad('Not found.', 404);
  assertMarket(req.user, h.market_id);
  if (h.employee_id === req.user.id) throw new Bad("You can't approve your own hours.", 403);
  if (h.status !== 'pending') throw new Bad('That entry was already decided.', 409);
  await q('UPDATE hours SET status=$2, decided_by=$3, decided_at=now(), decision_note=$4 WHERE id=$1', [id, decision, req.user.id, note]);
  await audit(req.user.id, `hours.${decision}`, `hours:${id}`, { note });
  res.json({ ok: true });
});

r.post('/board-hours/:id/decide', A.requirePerm('hours.approve'), async (req, res) => {
  const id = int(req.params.id, 'id', { min: 1 });
  const decision = oneOf(req.body?.decision, 'Decision', ['approved', 'rejected']);
  const note = str(req.body?.note, 'Note', { max: 300, required: decision === 'rejected' });
  const h = await one('SELECT bh.id, bh.status, bh.employee_id, e.market_id FROM board_hours bh JOIN employees e ON e.id=bh.employee_id WHERE bh.id=$1', [id]);
  if (!h) throw new Bad('Not found.', 404);
  assertMarket(req.user, h.market_id);
  if (h.employee_id === req.user.id) throw new Bad("You can't approve your own hours.", 403);
  if (h.status !== 'pending') throw new Bad('That entry was already decided.', 409);
  await q('UPDATE board_hours SET status=$2, decided_by=$3, decided_at=now(), decision_note=$4 WHERE id=$1', [id, decision, req.user.id, note]);
  await audit(req.user.id, `board_hours.${decision}`, `board_hours:${id}`, { note });
  res.json({ ok: true });
});

// ---------- shared photos waiting for approval (Marketing and admins) ----------
r.get('/gallery-submissions', A.requirePerm('photos.manage'), async (req, res) => {
  const rows = await many(`SELECT s.id, s.album_key, s.event_title, to_char(s.event_date,'YYYY-MM-DD') AS event_date, s.caption, s.submitted_at,
      e.id AS employee_id, e.first_name, e.last_name, mk.name AS market, b.name AS branch,
      COALESCE((SELECT array_agg(u.id ORDER BY u.id) FROM gallery_uploads u WHERE u.submission_id=s.id AND NOT u.removed), '{}') AS photos
    FROM gallery_submissions s JOIN employees e ON e.id=s.employee_id LEFT JOIN markets mk ON mk.id=e.market_id LEFT JOIN branches b ON b.id=e.branch_id
    WHERE s.status='pending' ORDER BY s.submitted_at`);
  const albums = (await require('../gallery').albums()).map(a => ({ id: a.id, title: a.title, date: a.date }));
  const titles = Object.fromEntries(albums.map(a => [a.id, a.title]));
  res.json({ rows: rows.map(x => ({ ...x, album_title: titles[x.album_key] || null })), albums });
});
r.post('/gallery-submissions/:id/decide', A.requirePerm('photos.manage'), async (req, res) => {
  const id = int(req.params.id, 'id', { min: 1 });
  const b = req.body || {};
  const decision = oneOf(b.decision, 'Decision', ['approved', 'rejected']);
  const note = str(b.note, 'Note', { max: 300, required: decision === 'rejected' });
  const s = await one('SELECT * FROM gallery_submissions WHERE id=$1', [id]);
  if (!s) throw new Bad('Not found.', 404);
  if (s.employee_id === req.user.id) throw new Bad("You can't approve your own photos.", 403);
  if (s.status !== 'pending') throw new Bad('Those photos were already decided.', 409);
  const remove = (Array.isArray(b.remove) ? b.remove : []).map(x => int(x, 'Photo', { min: 1 }));
  let albumKey = s.album_key;
  if (decision === 'approved') {
    if (!bool(b.releases)) throw new Bad('Confirm no guests, children or other non-employees appear, or that their photo releases are on file.');
    if (b.album) { if (!await require('../gallery').albumBase(String(b.album))) throw new Bad('Pick an album from the list.'); albumKey = String(b.album); }
    const left = (await one('SELECT count(*)::int AS n FROM gallery_uploads WHERE submission_id=$1 AND NOT removed AND NOT (id = ANY($2::int[]))', [id, remove])).n;
    if (!left) throw new Bad('Keep at least one photo, or decline the upload.');
  }
  if (decision === 'approved') albumKey = await require('../gallery').publishSubmission(s, req.user.id, { albumKey, remove, note });
  else await tx(async c => {
    if (remove.length) await c.query('UPDATE gallery_uploads SET removed=true WHERE submission_id=$1 AND id = ANY($2::int[])', [id, remove]);
    await c.query(`UPDATE gallery_submissions SET status='rejected', decided_by=$2, decided_at=now(), decision_note=$3, releases_confirmed=false WHERE id=$1`, [id, req.user.id, note]);
  });
  await audit(req.user.id, `gallery.${decision}`, `gallery_submission:${id}`, { album: albumKey, removed: remove.length, note });
  res.json({ ok: true, album: albumKey });
});

// Admin adds hours for someone (approved right away)
r.post('/hours', A.requirePerm('hours.approve'), async (req, res) => {
  const b = req.body || {};
  const emp = await employeeInScope(req.user, int(b.employee_id, 'Employee', { min: 1 }));
  const date = isoDate(b.date, 'Date');
  if (date > today()) throw new Bad("Hours can't be for a future date.");
  const minutes = Math.round(Number(b.hours) * 60);
  if (!Number.isFinite(minutes) || minutes < 15 || minutes > 16 * 60) throw new Bad('Hours must be between 0.25 and 16.');
  const oppId = b.opp_id ? int(b.opp_id, 'Opportunity', { min: 1 }) : null;
  let otype = oneOf(b.otype || 'community', 'Type', ['community', 'bank']);
  if (oppId) { const o = await one('SELECT otype, market_id FROM opportunities WHERE id=$1', [oppId]); if (!o) throw new Bad('Opportunity not found.'); if (o.otype === 'social') throw new Bad('Off-the-clock events do not log volunteer hours.'); otype = o.otype; }
  const h = await one(
    `INSERT INTO hours (employee_id, opp_id, source, date, minutes, otype, org_name, details, status, decided_by, decided_at, created_by)
     VALUES ($1,$2,'admin',$3,$4,$5,$6,$7,'approved',$8,now(),$8) RETURNING id`,
    [emp.id, oppId, date, minutes, otype, await canonicalOrg(str(b.org_name, 'Organization', { max: 120, required: !oppId })), str(b.details, 'Details', { max: 1000, required: false }), req.user.id]);
  await audit(req.user.id, 'hours.added', `hours:${h.id}`, { employee: emp.id, minutes });
  res.json({ ok: true, id: h.id });
});

// ================= People =================
r.get('/people', A.requirePerm('people.view', 'accounts.reset'), async (req, res) => {
  const m = A.marketScope(req.user);
  const s = String(req.query.q || '').trim().toLowerCase().slice(0, 60);
  // Filters: market, branch, role, status (active | inactive | all), sign-in (yes | no). 50 a page.
  const mk = m != null ? m : (Number(req.query.market) || null);
  const br = Number(req.query.branch) || null;
  const role = /^[a-z]{1,12}$/.test(String(req.query.role || '')) ? String(req.query.role) : '';
  const status = ['inactive', 'all'].includes(req.query.status) ? req.query.status : 'active';
  const signin = ['yes', 'no'].includes(req.query.signin) ? req.query.signin : '';
  const dept = Number(req.query.dept) || null;
  const hrsF = ['yes', 'no'].includes(req.query.hrs) ? req.query.hrs : '';
  // Click-to-sort columns. Only these whitelisted orders reach the SQL.
  const SORTS = {
    name: 'e.last_name {d}, e.first_name {d}',
    market: 'mk.name {d}, b.name {d} NULLS LAST, e.last_name, e.first_name',
    dept: 'd.name {d} NULLS LAST, e.last_name, e.first_name',
    signin: 'e.username {d} NULLS LAST, e.last_name, e.first_name',
    hours: 'ytd_min {d}, e.last_name, e.first_name'
  };
  const sortKey = SORTS[req.query.sort] ? req.query.sort : 'name';
  const dir = req.query.dir === 'desc' ? 'DESC' : 'ASC';
  const orderBy = SORTS[sortKey].replace(/\{d\}/g, dir);
  const per = 50, page = Math.max(1, Math.min(1000, Number(req.query.page) || 1));
  const where = `WHERE ($1::int IS NULL OR e.market_id=$1)
        AND ($2 = '' OR lower(e.first_name||' '||e.last_name) LIKE '%'||$2||'%' OR lower(COALESCE(e.username,'')) LIKE '%'||$2||'%' OR e.emp_no = $2)
        AND ($3::int IS NULL OR e.branch_id=$3)
        AND ($4 = '' OR ($4 = 'none' AND cardinality(e.roles) = 0) OR $4 = ANY(e.roles))
        AND ($5 = 'all' OR ($5 = 'active') = e.active)
        AND ($6 = '' OR ($6 = 'yes') = (e.username IS NOT NULL))
        AND ($7::int IS NULL OR e.department_id=$7)
        AND ($8 = '' OR ($8 = 'yes') = EXISTS (SELECT 1 FROM hours h WHERE h.employee_id=e.id AND h.status='approved' AND h.date >= date_trunc('year', $9::date)))`;
  const args = [mk, s, br, role, status, signin, dept, A.can(req.user, 'people.view') ? hrsF : '', today()];
  const { n } = await one(`SELECT count(*)::int AS n FROM employees e ${where}`, args);
  const rows = await many(
    `SELECT e.id, e.emp_no, e.first_name, e.last_name, e.username, e.roles, e.active, e.officer, e.title, e.floor,
            mk.name AS market, b.name AS branch, d.name AS department,
            (SELECT COALESCE(sum(minutes),0)::int FROM hours WHERE employee_id=e.id AND status='approved' AND date >= date_trunc('year', $9::date)) AS ytd_min
       FROM employees e JOIN markets mk ON mk.id=e.market_id LEFT JOIN branches b ON b.id=e.branch_id LEFT JOIN departments d ON d.id=e.department_id
      ${where}
      ORDER BY e.active DESC, ${sortKey === 'hours' && !A.can(req.user, 'people.view') ? SORTS.name.replace(/\{d\}/g, 'ASC') : orderBy}, e.id LIMIT ${per} OFFSET ${(page - 1) * per}`, args);
  if (!A.can(req.user, 'people.view')) rows.forEach(r => { r.ytd_min = null; }); // help desk doesn't need hours
  res.json({ rows, total: n, page, per, sort: sortKey, dir: dir.toLowerCase(), marketLocked: m != null });
});

r.get('/people/:id', A.requirePerm('people.view', 'accounts.reset'), async (req, res) => {
  const e0 = await employeeInScope(req.user, int(req.params.id, 'id', { min: 1 }));
  // IT help desk sees only what it needs to reset a sign-in.
  if (!A.can(req.user, 'people.view')) {
    const p = await one(`SELECT e.id, e.first_name, e.last_name, e.emp_no, e.username, e.roles, e.active, e.must_change, e.locked_until, (e.pass_hash IS NOT NULL) AS has_account,
                                mk.name AS market, b.name AS branch FROM employees e JOIN markets mk ON mk.id=e.market_id LEFT JOIN branches b ON b.id=e.branch_id WHERE e.id=$1`, [e0.id]);
    return res.json({ person: p, hours: [], limited: true });
  }
  const e = await one(
    `SELECT e.id, e.emp_no, e.first_name, e.last_name, e.username, e.roles, e.active, e.officer, e.title, e.hire_date,
            e.market_id, e.branch_id, e.department_id, e.manager_name, e.manager_id, e.is_manager, e.floor,
            (SELECT count(*)::int FROM employees x WHERE x.manager_id=e.id AND x.active AND x.id<>e.id) AS direct_reports, (SELECT mm.first_name || ' ' || mm.last_name FROM employees mm WHERE mm.id=e.manager_id) AS manager_link, e.info_confirmed_at, e.shirt_size, e.must_change, e.locked_until,
            (e.pass_hash IS NOT NULL) AS has_account, (e.totp_enabled_at IS NOT NULL) AS mfa_enrolled,
            CASE WHEN $2 THEN e.phone END AS phone, CASE WHEN $2 THEN e.personal_email END AS personal_email,
            CASE WHEN $2 THEN e.work_email END AS work_email, e.executive, e.officer_title
       FROM employees e WHERE e.id=$1`, [e0.id, req.user.roles.includes('admin')]);
  e.exec_by_title = A.EXEC_TITLE.test(e.officer_title || '');
  // Contact details are shown masked. The full value is one logged click away (POST /people/:id/contact).
  e.phone = pii.maskPhone(pii.decrypt(e.phone));
  e.personal_email = pii.maskEmail(pii.decrypt(e.personal_email));
  e.work_email = pii.maskEmail(pii.decrypt(e.work_email));
  const hours = await many(
    `SELECT h.id, h.date, h.minutes, h.status, h.source, COALESCE(o.title, h.org_name) AS what
       FROM hours h LEFT JOIN opportunities o ON o.id=h.opp_id WHERE h.employee_id=$1 ORDER BY h.date DESC LIMIT 100`, [e0.id]);
  const seats = await many(`SELECT id, org_name, title, is_current, start_date, end_date, status FROM board_seats WHERE employee_id=$1 ORDER BY is_current DESC, start_date DESC`, [e0.id]);
  res.json({ person: e, hours, seats });
});

// A coordinator marks someone as a board member by adding the seat for them (approved right away).
r.post('/people/:id/board-seats', A.requirePerm('hours.approve'), async (req, res) => {
  const e = await employeeInScope(req.user, int(req.params.id, 'id', { min: 1 }));
  const b = req.body || {};
  const org = await canonicalOrg(str(b.org_name, 'Organization', { max: 120 }));
  const title = str(b.title, 'Title', { max: 80 });
  const start = isoDate(b.start_date, 'Start date');
  const row = await one(`INSERT INTO board_seats (employee_id, org_name, title, is_current, start_date, description, cra_lmi, cra_finance, status, decided_by, decided_at, added_by)
    VALUES ($1,$2,$3,true,$4,$5,$6,$7,'approved',$8,now(),$8) RETURNING id`,
  [e.id, org, title, start, str(b.description, 'Description', { max: 1000, required: false }) || '', bool(b.cra_lmi), bool(b.cra_finance), req.user.id]);
  await audit(req.user.id, 'board_seat.added_for', `board_seat:${row.id}`, { employee: e.id, org });
  res.json({ ok: true, id: row.id });
});
r.post('/people/:id/board-seats/:sid/end', A.requirePerm('hours.approve'), async (req, res) => {
  const e = await employeeInScope(req.user, int(req.params.id, 'id', { min: 1 }));
  const sid = int(req.params.sid, 'seat', { min: 1 });
  const u = await q(`UPDATE board_seats SET is_current=false, end_date=GREATEST(start_date, CURRENT_DATE), updated_at=now() WHERE id=$1 AND employee_id=$2 AND is_current`, [sid, e.id]);
  if (!u.rowCount) throw new Bad('Not found.', 404);
  await audit(req.user.id, 'board_seat.ended', `board_seat:${sid}`, { employee: e.id });
  res.json({ ok: true });
});

r.patch('/people/:id', A.requirePerm('people.edit'), async (req, res) => {
  const e = await employeeInScope(req.user, int(req.params.id, 'id', { min: 1 }));
  const b = req.body || {};
  const isAdmin = req.user.roles.includes('admin');
  const set = {};
  if (b.first_name !== undefined) set.first_name = str(b.first_name, 'First name', { max: 60 });
  if (b.last_name !== undefined) set.last_name = str(b.last_name, 'Last name', { max: 60 });
  if (b.title !== undefined) set.title = str(b.title, 'Title', { max: 80, required: false });
  if (b.manager_name !== undefined) set.manager_name = str(b.manager_name, 'Manager', { max: 120, required: false }) || null;
  if (b.officer !== undefined) set.officer = bool(b.officer);
  // Headquarters floor (HR's file loads it; admins can correct it here).
  if (b.floor !== undefined) set.floor = normFloor(str(b.floor, 'Floor', { max: 20, required: false }));
  if (b.manager_id !== undefined) {
    const mid = b.manager_id ? int(b.manager_id, 'Manager', { min: 1 }) : null;
    if (mid === e.id) throw new Bad('Someone can\'t be their own manager.');
    if (mid) {
      if (!(await one('SELECT 1 FROM employees WHERE id=$1', [mid]))) throw new Bad('Manager not found.');
      if ((await require('../scope').reportsOf(e.id)).includes(mid)) throw new Bad('That person already reports to this employee.');
    }
    set.manager_id = mid;
    // Keep the name on file in step with the link, so every screen shows the same manager.
    if (mid && b.manager_name === undefined && mid !== (await one('SELECT manager_id FROM employees WHERE id=$1', [e.id])).manager_id) set.manager_name = (await one(`SELECT first_name || ' ' || last_name AS n FROM employees WHERE id=$1`, [mid])).n;
  }
  if (b.is_manager !== undefined) set.is_manager = bool(b.is_manager);
  if (b.executive !== undefined) {
    if (!isAdmin) throw new Bad('Only Administrators can mark someone as an executive.', 403);
    set.executive = bool(b.executive);
  }
  if (b.active !== undefined) set.active = bool(b.active);
  if (b.branch_id !== undefined) set.branch_id = b.branch_id ? int(b.branch_id, 'Branch', { min: 1 }) : null;
  if (b.department_id !== undefined) set.department_id = b.department_id ? int(b.department_id, 'Department', { min: 1 }) : null;
  if (b.market_id !== undefined) {
    if (!isAdmin) throw new Bad('Only Administrators can move someone to another market.', 403);
    set.market_id = int(b.market_id, 'Market', { min: 1 });
  }
  if (b.roles !== undefined) {
    if (!A.can(req.user, 'roles.assign')) throw new Bad('Only Administrators can assign roles.', 403);
    const roles = (Array.isArray(b.roles) ? b.roles : []).map(x => oneOf(x, 'Role', ['admin', 'mkt', 'comp', 'ccm', 'mkta', 'it']));
    if (e.id === req.user.id && !roles.includes('admin')) throw new Bad("You can't remove your own Administrator role.");
    set.roles = [...new Set(roles)];
  }
  if (set.branch_id) {
    const br = await one('SELECT market_id FROM branches WHERE id=$1', [set.branch_id]);
    if (!br) throw new Bad('Branch not found.');
    if (br.market_id !== (set.market_id || e.market_id)) throw new Bad("That branch is in a different market than this person's profile.");
  }
  const keys = Object.keys(set); // fixed whitelist
  if (!keys.length) return res.json({ ok: true });
  await q(`UPDATE employees SET ${keys.map((k, i) => `${k}=$${i + 2}`).join(', ')}, updated_at=now() WHERE id=$1`, [e.id, ...keys.map(k => set[k])]);
  if (set.active === false) await q('DELETE FROM sessions WHERE employee_id=$1', [e.id]);
  await audit(req.user.id, set.roles ? 'roles.changed' : 'person.updated', `employee:${e.id}`, set);
  if (set.roles && set.roles.some(x => !e.roles.includes(x))) {
    await security.raise('role_granted', `${req.user.first_name} ${req.user.last_name} gave ${e.first_name} ${e.last_name} the role(s): ${set.roles.filter(x => !e.roles.includes(x)).join(', ')}.`, { key: `g${e.id}-${Date.now()}` }, { dedupeMinutes: 0 });
  }
  res.json({ ok: true });
});

// Administrators only: show one person's full contact details. Every view is logged.
r.post('/people/:id/contact', A.requirePerm('contacts.export'), async (req, res) => {
  const e = await employeeInScope(req.user, int(req.params.id, 'id', { min: 1 }));
  const c = await one('SELECT work_email, personal_email, phone FROM employees WHERE id=$1', [e.id]);
  await audit(req.user.id, 'contact.viewed', `employee:${e.id}`);
  res.json({ work_email: pii.decrypt(c.work_email), personal_email: pii.decrypt(c.personal_email), phone: pii.decrypt(c.phone) });
});

// Administrators only: clear someone's two-step sign-in (lost phone). They set it up again at next sign-in.
r.post('/people/:id/mfa-reset', A.requirePerm('security.view'), async (req, res) => {
  const e = await employeeInScope(req.user, int(req.params.id, 'id', { min: 1 }));
  if (e.id === req.user.id) throw new Bad('Ask another Administrator to reset your two-step sign-in.', 400);
  await q(`UPDATE employees SET totp_secret=NULL, totp_pending=NULL, totp_enabled_at=NULL, totp_last_step=NULL, totp_recovery='{}', mfa_failed=0, updated_at=now() WHERE id=$1`, [e.id]);
  await q('DELETE FROM sessions WHERE employee_id=$1', [e.id]);
  await audit(req.user.id, 'mfa.reset', `employee:${e.id}`);
  await security.raise('mfa_reset', `${req.user.first_name} ${req.user.last_name} reset two-step sign-in for ${e.first_name} ${e.last_name}.`, { key: `m${e.id}-${Date.now()}` }, { dedupeMinutes: 0 });
  res.json({ ok: true });
});

// Create a sign-in for an employee, or reset it. Returns a temporary password to read to them once.
r.post('/people/:id/account', A.requirePerm('people.edit', 'accounts.reset'), async (req, res) => {
  const e = await employeeInScope(req.user, int(req.params.id, 'id', { min: 1 }));
  // Only Administrators reset sign-ins for people who hold an admin role, so a help desk
  // reset can't be used to take over a more powerful account.
  if (e.roles.length && !req.user.roles.includes('admin')) throw new Bad('Only an Administrator can reset the sign-in for someone with an admin role.', 403);
  if (e.id === req.user.id) throw new Bad('Use Change password on your own profile.', 400);
  const cur = await one('SELECT active, work_email, first_name, last_name, id FROM employees WHERE id=$1', [e.id]);
  if (!cur.active) throw new Bad("That person is marked inactive. An admin must reactivate them first.", 409);
  // How the caller confirmed it's really them (src/modules/helpdesk.js). Required for the help desk and Market admins.
  const HD = require('../modules/helpdesk');
  const verified = HD.verifiedHow(req.body, { required: HD.mustVerify(req.user) });
  // Username: the one the admin typed, else the one they already have, else from their work email (emontoya@cnbtx.com -> emontoya).
  const typedName = String(req.body?.username || '').trim().toLowerCase();
  let username = e.username;
  if (typedName) {
    if (!U.RULE.test(typedName)) throw new Bad(U.RULE_TEXT);
    if (await U.taken(typedName, e.id)) throw new Bad(`The username ${typedName} is already taken.`, 409);
    username = typedName;
  } else if (!username) username = await U.unique(U.suggested(cur), e.id);
  // Temporary password: the one the admin typed, else a random readable one.
  const typedPw = String(req.body?.password || '');
  if (typedPw) {
    const prob = A.passwordProblem(typedPw, username);
    if (prob) throw new Bad(`Temporary password: ${prob}`);
  }
  const temp = typedPw || A.tempPassword();
  await q(`UPDATE employees SET username=$2, pass_hash=$3, must_change=true, starter_until=NULL, failed_logins=0, locked_until=NULL, updated_at=now() WHERE id=$1`,
    [e.id, username, A.hashPassword(temp)]);
  await q('DELETE FROM sessions WHERE employee_id=$1', [e.id]);
  await audit(req.user.id, e.username ? 'account.reset' : 'account.created', `employee:${e.id}`, { typed_password: !!typedPw, typed_username: !!typedName, verified_how: verified });
  await HD.watchVolume(req.user);
  // A password the admin typed is never sent back; they already know it.
  res.json({ ok: true, username, tempPassword: typedPw ? null : temp, typed: !!typedPw });
});

// ================= Roster import (all employees, for participation %) =================
// CSV columns: emp_no, first_name, last_name, market, branch, department, title, officer, hire_date, active, manager
r.post('/roster/import', A.requirePerm('roster.import'), async (req, res) => {
  const commit = req.body?.commit === true;
  const deactivateMissing = req.body?.deactivateMissing === true;
  const rows = parseCsv(req.body?.csv || '');
  if (rows.length < 2) throw new Bad('The file needs a header row and at least one employee.');
  if (rows.length > 20001) throw new Bad('That file is too large (20,000 rows max).');
  const head = rows[0].map(h => h.trim().toLowerCase().replace(/[^a-z_]/g, '_'));
  const need = ['emp_no', 'first_name', 'last_name', 'market'];
  const missing = need.filter(n => !head.includes(n));
  if (missing.length) throw new Bad(`Missing column(s): ${missing.join(', ')}.`);
  const col = n => head.indexOf(n);
  const markets = Object.fromEntries((await many('SELECT id, lower(name) AS n FROM markets')).map(m => [m.n, m.id]));
  const errors = []; const recs = []; const seen = new Set();
  rows.slice(1).forEach((r0, i) => {
    const g = n => (col(n) >= 0 ? String(r0[col(n)] || '').trim() : '');
    const line = i + 2;
    const rec = { emp_no: g('emp_no'), first_name: g('first_name'), last_name: g('last_name'), market: g('market'),
      branch: g('branch') || null, department: g('department') || null, title: g('title') || null, manager: g('manager') || null,
      officer: bool(g('officer')), hire_date: g('hire_date') || null, active: col('active') >= 0 ? !['n', 'no', 'false', '0', 'inactive'].includes(g('active').toLowerCase()) : true };
    if (!rec.emp_no || !rec.first_name || !rec.last_name) return errors.push(`Row ${line}: employee number, first and last name are required.`);
    if (seen.has(rec.emp_no)) return errors.push(`Row ${line}: employee number ${rec.emp_no} appears twice.`);
    seen.add(rec.emp_no);
    rec.market_id = markets[rec.market.toLowerCase()];
    if (!rec.market_id) return errors.push(`Row ${line}: market "${rec.market}" is not one of: ${Object.keys(markets).join(', ')}.`);
    if (rec.hire_date && !/^\d{4}-\d{2}-\d{2}$/.test(rec.hire_date)) return errors.push(`Row ${line}: hire date must be YYYY-MM-DD.`);
    recs.push(rec);
  });
  const existing = new Set((await many('SELECT emp_no FROM employees')).map(x => x.emp_no));
  const adds = recs.filter(x => !existing.has(x.emp_no)).length;
  const updates = recs.length - adds;
  const missingCount = deactivateMissing ? (await one('SELECT count(*)::int AS n FROM employees WHERE active AND NOT (emp_no = ANY($1::text[]))', [[...seen]])).n : 0;
  const summary = { rows: rows.length - 1, valid: recs.length, adds, updates, deactivations: missingCount, errors: errors.slice(0, 50), errorCount: errors.length };
  if (!commit || errors.length) return res.json({ ok: !errors.length, committed: false, summary });
  await tx(async c => {
    const branchId = async (name, marketId) => name ? (await c.query(
      'INSERT INTO branches (name, market_id) VALUES ($1,$2) ON CONFLICT (name) DO UPDATE SET name=EXCLUDED.name RETURNING id, market_id', [name, marketId])).rows[0].id : null;
    const deptId = async name => name ? (await c.query(
      'INSERT INTO departments (name) VALUES ($1) ON CONFLICT (name) DO UPDATE SET name=EXCLUDED.name RETURNING id', [name])).rows[0].id : null;
    for (const x of recs) {
      await c.query(
        `INSERT INTO employees (emp_no, first_name, last_name, market_id, branch_id, department_id, title, officer, hire_date, active, manager_name)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
         ON CONFLICT (emp_no) DO UPDATE SET first_name=EXCLUDED.first_name, last_name=EXCLUDED.last_name, market_id=EXCLUDED.market_id,
           branch_id=EXCLUDED.branch_id, department_id=EXCLUDED.department_id, title=EXCLUDED.title, officer=EXCLUDED.officer,
           hire_date=EXCLUDED.hire_date, active=EXCLUDED.active, manager_name=COALESCE(EXCLUDED.manager_name, employees.manager_name), updated_at=now()`,
        [x.emp_no, x.first_name, x.last_name, x.market_id, await branchId(x.branch, x.market_id), await deptId(x.department), x.title, x.officer, x.hire_date, x.active, x.manager]);
    }
    if (deactivateMissing) {
      await c.query('UPDATE employees SET active=false, updated_at=now() WHERE active AND NOT (emp_no = ANY($1::text[]))', [[...seen]]);
      await c.query('DELETE FROM sessions WHERE employee_id IN (SELECT id FROM employees WHERE NOT active)');
    }
    await audit(req.user.id, 'roster.imported', 'roster', summary, c);
  });
  res.json({ ok: true, committed: true, summary });
});

// ================= Reports =================
function yearRange(req) {
  const y = int(req.query.year || today().slice(0, 4), 'Year', { min: 2020, max: 2100 });
  return [`${y}-01-01`, `${y}-12-31`, y];
}
// Participation: volunteers / active employees on the roster, by market, branch or department.
r.get('/reports/participation', A.requirePerm('reports.hours'), async (req, res) => {
  const [from, to, year] = yearRange(req);
  const by = oneOf(req.query.by || 'market', 'Group by', ['market', 'branch', 'department', 'officer']);
  // Market admins stay in their own market; everyone else may pick one market or see all.
  const m = A.marketScope(req.user) || (req.query.market ? int(req.query.market, 'Market', { min: 1 }) : null);
  const rate = Number(await setting('impact_rate', 34.99));
  const grp = { market: 'mk.name', branch: "COALESCE(b.name,'(no branch)')", department: "COALESCE(d.name,'(no department)')", officer: "CASE WHEN e.officer THEN 'Officers' ELSE 'Non-officers' END" }[by];
  const rows = await many(
    `WITH h AS (SELECT employee_id, sum(minutes) AS min, sum(minutes) FILTER (WHERE otype='community') AS comm
                  FROM hours WHERE status='approved' AND date BETWEEN $1 AND $2 GROUP BY employee_id)
     SELECT ${grp} AS grp, count(*)::int AS employees, count(h.employee_id)::int AS volunteers,
            COALESCE(sum(h.min),0)::int AS minutes, COALESCE(sum(h.comm),0)::int AS comm_minutes
       FROM employees e JOIN markets mk ON mk.id=e.market_id LEFT JOIN branches b ON b.id=e.branch_id
       LEFT JOIN departments d ON d.id=e.department_id LEFT JOIN h ON h.employee_id=e.id
      WHERE e.active AND ($3::int IS NULL OR e.market_id=$3)
      GROUP BY 1 ORDER BY 1`, [from, to, m]);
  const out = rows.map(x => ({ group: x.grp, employees: x.employees, volunteers: x.volunteers,
    participation: x.employees ? Math.round((x.volunteers / x.employees) * 1000) / 10 : 0,
    hours: Math.round(x.minutes / 6) / 10, impact: Math.round((x.comm_minutes / 60) * rate) }));
  const tot = out.reduce((a, x) => ({ employees: a.employees + x.employees, volunteers: a.volunteers + x.volunteers, hours: a.hours + x.hours, impact: a.impact + x.impact }), { employees: 0, volunteers: 0, hours: 0, impact: 0 });
  tot.participation = tot.employees ? Math.round((tot.volunteers / tot.employees) * 1000) / 10 : 0;
  tot.hours = Math.round(tot.hours * 10) / 10;
  if (req.query.format === 'csv') {
    await security.exported(req, `participation by ${by} ${year}`, out.length);
    res.type('text/csv').attachment(`participation-${by}-${year}.csv`);
    return res.send(toCsv([by, 'Employees on roster', 'Volunteers', 'Participation %', 'Hours', `Impact $ (community hrs x $${rate})`],
      [...out.map(x => [x.group, x.employees, x.volunteers, x.participation, x.hours, x.impact]), ['Total', tot.employees, tot.volunteers, tot.participation, tot.hours, tot.impact]]));
  }
  const scope = m ? (A.marketScope(req.user) ? req.user.market : ((await one('SELECT name FROM markets WHERE id=$1', [m])) || {}).name || 'That market') : 'All markets';
  res.json({ year, by, rate, rows: out, total: tot, scope, market: m });
});

// Admin home: what is waiting on this person, and this month at a glance. Each count only appears with its permission.
r.get('/summary', async (req, res) => {
  const m = A.marketScope(req.user);
  const out = {};
  if (A.can(req.user, 'hours.approve')) {
    out.hours = (await one(`SELECT count(*)::int AS n FROM hours h JOIN employees e ON e.id=h.employee_id WHERE h.status='pending' AND ($1::int IS NULL OR e.market_id=$1)`, [m])).n;
    // Board seats and board hours waiting: reviewed together on Board Service (#/admin/boards).
    out.board = (await one(`SELECT (SELECT count(*) FROM board_hours h JOIN employees e ON e.id=h.employee_id WHERE h.status='pending' AND ($1::int IS NULL OR e.market_id=$1))::int
        + (SELECT count(*) FROM board_seats bs JOIN employees e ON e.id=bs.employee_id WHERE bs.status='pending' AND ($1::int IS NULL OR e.market_id=$1))::int AS n`, [m])).n;
  }
  if (A.can(req.user, 'people.view')) {
    out.terms = (await require('../terms').declined(m)).length;
  }
  if (A.can(req.user, 'people.edit')) {
    out.profiles = (await one(`SELECT count(*)::int AS n FROM profile_requests r JOIN employees e ON e.id=r.employee_id WHERE r.status='pending' AND ($1::int IS NULL OR e.market_id=$1)`, [m])).n;
  }
  if (A.can(req.user, 'photos.manage')) {
    out.photos = (await one(`SELECT count(*)::int AS n FROM gallery_submissions WHERE status='pending'`)).n;
    // Video library: videos someone else sent for approval (nobody approves their own).
    out.videos = (await one(`SELECT count(*)::int AS n FROM videos WHERE status='pending' AND COALESCE(submitted_by,0)<>$1`, [req.user.id]).catch(() => ({ n: 0 }))).n;
  }
  // Compliance: Content library items waiting for review before games can use them.
  if (A.can(req.user, 'content.review') && !req.user.roles.includes('admin')) {
    out.content = (await one(`SELECT count(*)::int AS n FROM content_items WHERE needs_compliance AND reviewed_at IS NULL AND review_note IS NULL AND status <> 'retired'`)).n;
  }
  if (A.can(req.user, 'reports.hours')) {
    const t = today(), month = t.slice(0, 7) + '-01', year = t.slice(0, 4) + '-01-01';
    const mo = await one(`SELECT COALESCE(sum(h.minutes),0)::int AS min, count(DISTINCT h.employee_id)::int AS people
                            FROM hours h JOIN employees e ON e.id=h.employee_id
                           WHERE h.status='approved' AND h.date >= $1::date AND h.date <= $2::date AND ($3::int IS NULL OR e.market_id=$3)`, [month, t, m]);
    const yr = await one(`SELECT count(*)::int AS employees,
                                 count(*) FILTER (WHERE EXISTS (SELECT 1 FROM hours h WHERE h.employee_id=e.id AND h.status='approved' AND h.date BETWEEN $1::date AND $2::date))::int AS volunteers
                            FROM employees e WHERE e.active AND ($3::int IS NULL OR e.market_id=$3)`, [year, t.slice(0, 4) + '-12-31', m]);
    out.month = { hours: Math.round(mo.min / 6) / 10, volunteers: mo.people };
    out.participation = yr.employees ? Math.round((yr.volunteers / yr.employees) * 1000) / 10 : 0;
  }
  res.json(out);
});

// Detailed hours (Compliance and Market admins). CRA column shows CRA-eligible service.
r.get('/reports/hours', A.requirePerm('reports.hours'), async (req, res) => {
  const [from, to, year] = yearRange(req);
  const m = A.marketScope(req.user);
  const craOnly = req.query.cra === '1';
  if (craOnly && !A.can(req.user, 'reports.cra')) throw new Bad("You don't have access to CRA reports.", 403);
  const rows = await many(
    `SELECT h.date, e.emp_no, e.first_name, e.last_name, mk.name AS market, b.name AS branch, d.name AS department,
            COALESCE(n.name, h.org_name) AS organization, COALESCE(o.title, h.details) AS activity, h.otype,
            round(h.minutes/60.0, 2)::float AS hours, COALESCE(o.cra, h.cra_lmi AND h.cra_finance) AS cra, o.cra_note, h.source,
            COALESCE(o.cra_lmi, h.cra_lmi) AS cra_lmi, COALESCE(o.cra_finance, h.cra_finance) AS cra_finance
       FROM hours h JOIN employees e ON e.id=h.employee_id JOIN markets mk ON mk.id=e.market_id
       LEFT JOIN branches b ON b.id=e.branch_id LEFT JOIN departments d ON d.id=e.department_id
       LEFT JOIN opportunities o ON o.id=h.opp_id LEFT JOIN nonprofits n ON n.id=o.nonprofit_id
      WHERE h.status='approved' AND h.date BETWEEN $1 AND $2 AND ($3::int IS NULL OR e.market_id=$3) AND (NOT $4 OR COALESCE(o.cra_lmi, h.cra_lmi) OR COALESCE(o.cra_finance, h.cra_finance))
      ORDER BY h.date DESC, e.last_name LIMIT 20000`, [from, to, m, craOnly]);
  if (req.query.format === 'csv') {
    await security.exported(req, `${craOnly ? 'CRA ' : ''}hours ${year}`, rows.length);
    res.type('text/csv').attachment(`${craOnly ? 'cra-' : ''}hours-${year}.csv`);
    return res.send(toCsv(['Date', 'Employee #', 'First', 'Last', 'Market', 'Branch', 'Department', 'Organization', 'Activity', 'Type', 'Hours',
      'Serves LMI', 'Uses financial knowledge', 'CRA qualifying', 'CRA note', 'Source'],
      rows.map(x => [x.date, x.emp_no, x.first_name, x.last_name, x.market, x.branch, x.department, x.organization, x.activity, x.otype, x.hours,
        x.cra_lmi ? 'Yes' : 'No', x.cra_finance ? 'Yes' : 'No', x.cra ? 'Yes' : 'No', x.cra_note, x.source])));
  }
  res.json({ year, rows: rows.slice(0, 500), count: rows.length });
});

// ================= Board seats =================
const SEAT_SELECT = `
  SELECT bs.*, e.emp_no, e.first_name, e.last_name, mk.name AS market, b.name AS branch, d.name AS department
    FROM board_seats bs JOIN employees e ON e.id=bs.employee_id JOIN markets mk ON mk.id=e.market_id
    LEFT JOIN branches b ON b.id=e.branch_id LEFT JOIN departments d ON d.id=e.department_id`;
r.get('/board-seats', A.requirePerm('hours.approve', 'reports.cra'), async (req, res) => {
  const m = A.marketScope(req.user);
  const status = req.query.status === 'pending' ? 'pending' : null;
  const rows = await many(`${SEAT_SELECT} WHERE ($1::int IS NULL OR e.market_id=$1) AND ($2::text IS NULL OR bs.status=$2)
                           ORDER BY bs.status='pending' DESC, bs.is_current DESC, e.last_name LIMIT 5000`, [m, status]);
  if (req.query.format === 'csv') {
    if (!A.can(req.user, 'reports.cra') && !A.can(req.user, 'reports.hours')) throw new Bad("You don't have access to reports.", 403);
    await security.exported(req, 'board seats', rows.length);
    res.type('text/csv').attachment('board-seats.csv');
    return res.send(toCsv(['Employee #', 'First', 'Last', 'Market', 'Branch', 'Department', 'Organization', 'Title', 'Current', 'Start', 'End',
      'Serves LMI', 'Uses financial knowledge', 'CRA qualifying', 'Description', 'Status'],
      rows.map(x => [x.emp_no, x.first_name, x.last_name, x.market, x.branch, x.department, x.org_name, x.title, x.is_current ? 'Yes' : 'No',
        x.start_date, x.end_date, x.cra_lmi ? 'Yes' : 'No', x.cra_finance ? 'Yes' : 'No', x.cra_lmi && x.cra_finance ? 'Yes' : 'No', x.description, x.status])));
  }
  res.json({ rows });
});
r.post('/board-seats/:id/decide', A.requirePerm('hours.approve'), async (req, res) => {
  const id = int(req.params.id, 'id', { min: 1 });
  const decision = oneOf(req.body?.decision, 'Decision', ['approved', 'rejected']);
  const note = str(req.body?.note, 'Note', { max: 300, required: decision === 'rejected' });
  const s = await one('SELECT bs.id, bs.status, bs.employee_id, e.market_id FROM board_seats bs JOIN employees e ON e.id=bs.employee_id WHERE bs.id=$1', [id]);
  if (!s) throw new Bad('Not found.', 404);
  assertMarket(req.user, s.market_id);
  if (s.employee_id === req.user.id) throw new Bad("You can't approve your own board seat.", 403);
  if (s.status !== 'pending') throw new Bad('That board seat was already reviewed.', 409);
  await q('UPDATE board_seats SET status=$2, decided_by=$3, decided_at=now(), decision_note=$4 WHERE id=$1', [id, decision, req.user.id, note]);
  await audit(req.user.id, `board_seat.${decision}`, `board_seat:${id}`, { note });
  res.json({ ok: true });
});

// ================= Profile change requests =================
const PR_SELECT = `
  SELECT r.id, r.created_at, r.note, r.title AS new_title, r.manager_id AS new_manager_id,
         COALESCE((SELECT mm.first_name || ' ' || mm.last_name FROM employees mm WHERE mm.id=r.manager_id), r.manager_name) AS new_manager,
         nb.name AS new_branch, nb.market_id AS new_branch_market_id, nm.name AS new_market, nd.name AS new_department,
         e.id AS employee_id, e.emp_no, e.first_name, e.last_name, e.title, e.market_id,
         COALESCE((SELECT mm.first_name || ' ' || mm.last_name FROM employees mm WHERE mm.id=e.manager_id), e.manager_name) AS manager_name,
         mk.name AS market, b.name AS branch, d.name AS department
    FROM profile_requests r JOIN employees e ON e.id=r.employee_id JOIN markets mk ON mk.id=e.market_id
    LEFT JOIN branches b ON b.id=e.branch_id LEFT JOIN departments d ON d.id=e.department_id
    LEFT JOIN branches nb ON nb.id=r.branch_id LEFT JOIN markets nm ON nm.id=nb.market_id LEFT JOIN departments nd ON nd.id=r.department_id`;

r.get('/profile-requests', A.requirePerm('people.edit'), async (req, res) => {
  const m = A.marketScope(req.user);
  res.json({ rows: await many(`${PR_SELECT} WHERE r.status='pending' AND ($1::int IS NULL OR e.market_id=$1) ORDER BY r.created_at`, [m]) });
});

r.post('/profile-requests/:id/decide', A.requirePerm('people.edit'), async (req, res) => {
  const id = int(req.params.id, 'id', { min: 1 });
  const decision = oneOf(req.body?.decision, 'Decision', ['approved', 'rejected']);
  const note = str(req.body?.note, 'Note', { max: 300, required: decision === 'rejected' });
  await tx(async c => {
    const p = (await c.query(`SELECT r.*, e.market_id AS cur_market, nb.market_id AS new_market
                                FROM profile_requests r JOIN employees e ON e.id=r.employee_id LEFT JOIN branches nb ON nb.id=r.branch_id
                               WHERE r.id=$1 FOR UPDATE OF r`, [id])).rows[0];
    if (!p) throw new Bad('Not found.', 404);
    assertMarket(req.user, p.cur_market);
    if (p.employee_id === req.user.id) throw new Bad("You can't approve a change to your own profile.", 403);
    if (p.status !== 'pending') throw new Bad('That request was already decided.', 409);
    if (decision === 'approved') {
      const moving = p.branch_id && p.new_market !== p.cur_market;
      if (moving && !req.user.roles.includes('admin')) throw new Bad('This change moves them to another market. An Administrator needs to approve it.', 403);
      const set = {};
      if (p.branch_id) { set.branch_id = p.branch_id; if (moving) set.market_id = p.new_market; }
      if (p.department_id) set.department_id = p.department_id;
      if (p.title) set.title = p.title;
      if (p.manager_id) {
        // Still a manager, and not someone who reports to this employee (no loops in the reporting lines).
        const m = await require('../managers').isManager(p.manager_id, c);
        if (!m) throw new Bad('The manager they picked is no longer on the manager list. Decline it, or set their manager on their People page.', 409);
        if ((await require('../scope').reportsOf(p.employee_id)).includes(p.manager_id)) throw new Bad('That manager reports to this employee. Fix the reporting lines on their People page.', 409);
        set.manager_id = p.manager_id; set.manager_name = m.name;
      } else if (p.manager_name) set.manager_name = p.manager_name; // requests sent before the picker
      const keys = Object.keys(set); // fixed whitelist
      if (keys.length) {
        await c.query(`UPDATE employees SET ${keys.map((k, i) => `${k}=$${i + 2}`).join(', ')}, updated_at=now() WHERE id=$1`, [p.employee_id, ...keys.map(k => set[k])]);
      }
    }
    await c.query('UPDATE profile_requests SET status=$2, decided_by=$3, decided_at=now(), decision_note=$4 WHERE id=$1', [id, decision, req.user.id, note]);
    await audit(req.user.id, `profile.change_${decision}`, `profile_request:${id}`, { employee: p.employee_id, note }, c);
  });
  res.json({ ok: true });
});

// ================= Settings =================
r.get('/settings', A.requirePerm('settings.edit'), async (req, res) => {
  res.json({ impact_rate: Number(await setting('impact_rate', 34.99)), helpdesk_email: await setting('helpdesk_email', ''),
    profile_check_months: Number(await setting('profile_check_months', 12)), featured_game: await setting('featured_game', 'auto'),
    points_social: await setting('points_social', 'event'), points_board: await setting('points_board', 'volunteer'), points_event_minutes: Number(await setting('points_event_minutes', 90)),
    games: require('../games').SOLO.map(g => ({ key: g.key, title: g.title })) });
});
r.put('/settings', A.requirePerm('settings.edit'), async (req, res) => {
  const rate = Number(req.body?.impact_rate);
  if (!(rate > 0 && rate < 500)) throw new Bad('Impact rate must be a dollar amount.');
  const email = str(req.body?.helpdesk_email, 'Help desk email', { max: 200, required: false }) || '';
  if (email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw new Bad('Help desk email is not valid.');
  await q(`INSERT INTO settings (key, value) VALUES ('impact_rate', $1) ON CONFLICT (key) DO UPDATE SET value=EXCLUDED.value`, [JSON.stringify(rate)]);
  await q(`INSERT INTO settings (key, value) VALUES ('helpdesk_email', $1) ON CONFLICT (key) DO UPDATE SET value=EXCLUDED.value`, [JSON.stringify(email)]);
  let months = null;
  if (req.body?.profile_check_months !== undefined) {
    months = Number(req.body.profile_check_months);
    if (![0, 6, 12].includes(months)) throw new Bad('Profile check must be every 6 months, every 12 months, or off.');
    await q(`INSERT INTO settings (key, value) VALUES ('profile_check_months', $1) ON CONFLICT (key) DO UPDATE SET value=EXCLUDED.value`, [JSON.stringify(months)]);
  }
  let featured = null;
  if (req.body?.featured_game !== undefined) {
    featured = String(req.body.featured_game);
    if (featured !== 'auto' && !require('../games').SOLO.some(g => g.key === featured)) throw new Bad('Pick a game from the library.');
    await q(`INSERT INTO settings (key, value) VALUES ('featured_game', $1) ON CONFLICT (key) DO UPDATE SET value=EXCLUDED.value`, [JSON.stringify(featured)]);
  }
  let social = null;
  if (req.body?.points_social !== undefined) {
    social = oneOf(String(req.body.points_social), 'Off-the-clock points', ['event', 'none']);
    await q(`INSERT INTO settings (key, value) VALUES ('points_social', $1) ON CONFLICT (key) DO UPDATE SET value=EXCLUDED.value`, [JSON.stringify(social)]);
  }
  let boardPts = null;
  if (req.body?.points_board !== undefined) {
    boardPts = oneOf(String(req.body.points_board), 'Board service points', ['volunteer', 'none']);
    await q(`INSERT INTO settings (key, value) VALUES ('points_board', $1) ON CONFLICT (key) DO UPDATE SET value=EXCLUDED.value`, [JSON.stringify(boardPts)]);
  }
  let eventMin = null;
  if (req.body?.points_event_minutes !== undefined) {
    eventMin = Number(req.body.points_event_minutes);
    if (![30, 45, 60, 75, 90, 105, 120, 150, 180].includes(eventMin)) throw new Bad('Event credit must be 30 to 180 minutes.');
    await q(`INSERT INTO settings (key, value) VALUES ('points_event_minutes', $1) ON CONFLICT (key) DO UPDATE SET value=EXCLUDED.value`, [JSON.stringify(eventMin)]);
  }
  await audit(req.user.id, 'settings.updated', 'settings', { rate, helpdesk_email: email, profile_check_months: months, featured_game: featured, points_social: social, points_board: boardPts, points_event_minutes: eventMin });
  res.json({ ok: true });
});

// ================= Points =================
// Everyone's points for a year, worked out from their hours and event attendance (src/points.js).
const Pts = require('../points');
r.get('/points', A.requirePerm('reports.hours'), async (req, res) => {
  const year = req.query.year ? int(req.query.year, 'Year', { min: 2000, max: 2100 }) : Number(today().slice(0, 4));
  let market = req.query.market ? int(req.query.market, 'Market', { min: 1 }) : null;
  const scope = A.marketScope(req.user);
  if (scope) market = scope;
  const people = await many(
    `SELECT e.id, e.first_name, e.last_name, e.active, e.emp_no, m.name AS market, b.name AS branch, d.name AS department
       FROM employees e JOIN markets m ON m.id=e.market_id LEFT JOIN branches b ON b.id=e.branch_id LEFT JOIN departments d ON d.id=e.department_id
      WHERE e.emp_no NOT LIKE 'D-%' AND ($1::int IS NULL OR e.market_id=$1)`, [market]);
  const lines = await Pts.ledger({ employeeIds: people.map(p => p.id), from: `${year}-01-01`, to: `${year}-12-31` });
  const t = Pts.totals(lines);
  const rows = people.filter(p => t[p.id] || p.active).map(p => ({ ...p, ...(t[p.id] || { points: 0, volunteerPoints: 0, eventPoints: 0, boardPoints: 0, volunteerHours: 0, eventHours: 0, boardHours: 0, lines: 0 }) }))
    .sort((a, b) => b.points - a.points || a.last_name.localeCompare(b.last_name));
  const byKind = {};
  for (const l of lines) { const k = byKind[l.kind] || (byKind[l.kind] = { rows: 0, hours: 0, points: 0 }); k.rows++; k.hours = Pts.round2(k.hours + l.hours); k.points = Pts.round2(k.points + l.points); }
  const noTime = lines.filter(l => l.when === 'Weekday, time not recorded').length;
  const years = (await many(`SELECT DISTINCT y FROM (SELECT to_char(date,'YYYY') y FROM hours WHERE status='approved' UNION SELECT to_char(date,'YYYY') FROM event_hours UNION SELECT to_char(date,'YYYY') FROM board_hours) x ORDER BY y DESC`)).map(x => Number(x.y));
  if (req.query.format === 'csv') {
    res.set('Content-Type', 'text/csv').set('Content-Disposition', `attachment; filename="points-${year}.csv"`);
    return res.send(toCsv(['Name', 'Employee no', 'Active', 'Market', 'Branch', 'Department', 'Points', 'Volunteer points', 'Event points', 'Board points', 'Volunteer hours', 'Event hours', 'Board hours'],
      rows.map(x => [`${x.first_name} ${x.last_name}`, x.emp_no, x.active ? 'Yes' : 'No', x.market, x.branch || '', x.department || '', x.points, x.volunteerPoints, x.eventPoints, x.boardPoints, x.volunteerHours, x.eventHours, x.boardHours])));
  }
  const total = Pts.round2(rows.reduce((a, x) => a + x.points, 0));
  res.json({ year, years: years.includes(year) ? years : [year, ...years].sort((a, b) => b - a), market, rules: await Pts.rules(), total, byKind, noTime,
    earners: rows.filter(x => x.points > 0).length, rows });
});
r.get('/points/:id', A.requirePerm('reports.hours'), async (req, res) => {
  const id = int(req.params.id, 'Employee', { min: 1 });
  const e = await one(`SELECT e.id, e.first_name, e.last_name, e.market_id, m.name AS market FROM employees e JOIN markets m ON m.id=e.market_id WHERE e.id=$1`, [id]);
  if (!e) throw new Bad('Employee not found.', 404);
  assertMarket(req.user, e.market_id);
  const year = req.query.year ? int(req.query.year, 'Year', { min: 2000, max: 2100 }) : Number(today().slice(0, 4));
  const lines = await Pts.ledger({ employeeIds: [id], from: `${year}-01-01`, to: `${year}-12-31` });
  res.json({ person: e, year, lines, total: (Pts.totals(lines)[id] || { points: 0 }).points });
});

r.get('/audit', A.requirePerm('settings.edit'), async (req, res) => {
  res.json({ rows: await many(
    `SELECT a.at, a.action, a.target, a.detail, e.first_name||' '||e.last_name AS actor
       FROM audit_log a LEFT JOIN employees e ON e.id=a.actor_id ORDER BY a.at DESC LIMIT 300`) });
});

// ================= Security (Administrators) =================
r.get('/security', A.requirePerm('security.view'), async (req, res) => {
  const alerts = await many(`SELECT a.id, a.at, a.kind, a.message, a.seen_at, e.first_name||' '||e.last_name AS seen_by
    FROM security_alerts a LEFT JOIN employees e ON e.id=a.seen_by ORDER BY a.at DESC LIMIT 100`);
  const noMfa = await many(`SELECT id, first_name||' '||last_name AS name, roles FROM employees
    WHERE active AND cardinality(roles) > 0 AND username IS NOT NULL AND totp_enabled_at IS NULL ORDER BY last_name`);
  const counts = await one(`SELECT count(*) FILTER (WHERE work_email IS NOT NULL)::int AS work, count(*) FILTER (WHERE phone IS NOT NULL)::int AS phone,
    count(*) FILTER (WHERE personal_email IS NOT NULL)::int AS personal,
    count(*) FILTER (WHERE (work_email IS NOT NULL AND work_email NOT LIKE 'enc1:%') OR (phone IS NOT NULL AND phone NOT LIKE 'enc1:%') OR (personal_email IS NOT NULL AND personal_email NOT LIKE 'enc1:%'))::int AS plain
    FROM employees`);
  res.json({ encryption: { on: pii.enabled(), keyId: pii.enabled() ? pii.lookupKeyId() : null, ...counts }, webhook: !!process.env.ALERT_WEBHOOK_URL,
    unseen: alerts.filter(a => !a.seen_at).length, alerts, adminsWithoutTwoStep: noMfa });
});
r.post('/security/alerts/seen', A.requirePerm('security.view'), async (req, res) => {
  const n = await q('UPDATE security_alerts SET seen_by=$1, seen_at=now() WHERE seen_at IS NULL', [req.user.id]);
  await audit(req.user.id, 'security.alerts_seen', 'security', { count: n.rowCount });
  res.json({ ok: true });
});

// Mail-merge contact list: the only bulk way to see decrypted contact details. Administrators only,
// a stated purpose is required, every export is logged and raises a security alert.
r.post('/contacts/export', A.requirePerm('contacts.export'), async (req, res) => {
  const purpose = str(req.body?.purpose, 'Purpose', { max: 200 });
  if (purpose.length < 8) throw new Bad('Say briefly why you need the contact list (for the audit log).');
  const marketId = req.body?.market_id ? int(req.body.market_id, 'Market', { min: 1 }) : null;
  const which = oneOf(req.body?.fields || 'all', 'Fields', ['all', 'work_email', 'phone']);
  const textOnly = bool(req.body?.text_ok_only);
  const rows = await many(`SELECT e.emp_no, e.first_name, e.last_name, m.name AS market, b.name AS branch, d.name AS department,
      e.work_email, e.personal_email, e.phone, e.text_consent_at
    FROM employees e JOIN markets m ON m.id=e.market_id LEFT JOIN branches b ON b.id=e.branch_id LEFT JOIN departments d ON d.id=e.department_id
    WHERE e.active AND e.emp_no NOT LIKE 'D-%' AND ($1::int IS NULL OR e.market_id=$1) AND (NOT $2 OR e.text_consent_at IS NOT NULL)
    ORDER BY e.last_name, e.first_name`, [marketId, textOnly]);
  const out = rows.map(x => {
    const we = pii.decrypt(x.work_email); const pe = pii.decrypt(x.personal_email); const ph = pii.decrypt(x.phone);
    return [x.emp_no, x.first_name, x.last_name, x.market, x.branch || '', x.department || '',
      ...(which !== 'phone' ? [we || '', pe || ''] : []), ...(which !== 'work_email' ? [ph || '', x.text_consent_at ? 'Yes' : 'No'] : [])];
  }).filter(r => r.slice(6).some(v => v && v !== 'No'));
  await security.exported(req, 'contact list', out.length, { contacts: true, detail: { purpose, market_id: marketId, fields: which, text_ok_only: textOnly } });
  res.type('text/csv').attachment(`contact-list-${today()}.csv`);
  res.send(toCsv(['Employee #', 'First', 'Last', 'Market', 'Branch', 'Department',
    ...(which !== 'phone' ? ['Work email', 'Personal email'] : []), ...(which !== 'work_email' ? ['Mobile', 'OK to text'] : [])], out));
});

// ================= Terms and disclosures =================
const Terms = require('../terms');
r.get('/terms/declined', A.requirePerm('people.view'), async (req, res) => {
  res.json({ rows: await Terms.declined(A.marketScope(req.user)) });
});
// After reaching out: takes the person off the list. They still have to sign in and agree to use the app.
r.post('/terms/declined/:id/followed-up', A.requirePerm('people.view'), async (req, res) => {
  const e = await employeeInScope(req.user, int(req.params.id, 'id', { min: 1 }));
  await q('UPDATE employees SET terms_followup_at=now(), terms_followup_by=$2 WHERE id=$1', [e.id, req.user.id]);
  await audit(req.user.id, 'terms.followed_up', `employee:${e.id}`, { note: str(req.body?.note, 'Note', { max: 300, required: false }) || null });
  res.json({ ok: true });
});
r.get('/terms', A.requirePerm('settings.edit'), async (req, res) => {
  const c = await Terms.current();
  const counts = await one(`SELECT count(*) FILTER (WHERE active AND terms_version >= $1)::int AS accepted,
      count(*) FILTER (WHERE active AND terms_declined_at IS NOT NULL AND terms_version < $1)::int AS declined,
      count(*) FILTER (WHERE active AND pass_hash IS NOT NULL)::int AS with_signin FROM employees`, [c.version]);
  res.json({ ...c, isDefault: c.text === Terms.DEFAULT_TEXT, counts });
});
// Publishing a new version asks everyone to accept again at their next sign-in.
r.put('/terms', A.requirePerm('settings.edit'), async (req, res) => {
  const text = str(req.body?.text, 'Terms', { max: 20000 });
  if (text.length < 200) throw new Bad('The terms look too short.');
  const c = await Terms.current();
  const version = c.version + 1;
  await smsSet('terms_text', text); await smsSet('terms_version', version); await smsSet('terms_updated_on', today());
  await audit(req.user.id, 'terms.published', 'settings', { version });
  res.json({ ok: true, version });
});

// ================= App notifications (push) =================
const Push = require('../push');
const pushPerm = A.requirePerm('settings.edit');
r.get('/push', pushPerm, async (req, res) => {
  const [stats, campaigns, log] = await Promise.all([
    one(`SELECT count(DISTINCT s.employee_id)::int AS people, count(*)::int AS devices,
        (SELECT count(*)::int FROM employees WHERE active) AS employees
        FROM push_subscriptions s JOIN employees e ON e.id=s.employee_id WHERE e.active`),
    many(`SELECT c.*, m.name AS market FROM push_campaigns c LEFT JOIN markets m ON m.id=c.market_id
           WHERE c.status IN ('scheduled','paused') OR c.created_at > now() - interval '90 days' ORDER BY c.status='scheduled' DESC, c.next_at NULLS LAST, c.id DESC LIMIT 50`),
    many(`SELECT kind, title, people, devices, delivered, at FROM push_log ORDER BY id DESC LIMIT 50`)]);
  res.json({ settings: await Push.settings(), stats, campaigns, log });
});
r.put('/push/settings', pushPerm, async (req, res) => {
  const hours = int(req.body?.push_reminder_hours, 'Hours before', { min: 1, max: 72 });
  await smsSet('push_reminder_hours', hours); await smsSet('push_shift_reminders', bool(req.body?.push_shift_reminders));
  const extra = {};
  if (req.body?.push_board_day !== undefined) {
    extra.board_day = int(req.body.push_board_day, 'Day of the month', { min: 1, max: 28 });
    extra.board = bool(req.body?.push_board_reminders);
    await smsSet('push_board_day', extra.board_day); await smsSet('push_board_reminders', extra.board);
  }
  await audit(req.user.id, 'push.settings', 'settings', { hours, reminders: bool(req.body?.push_shift_reminders), ...extra });
  res.json({ ok: true });
});
function campaignInput(b) {
  const nextAt = b.send_now ? new Date() : new Date(str(b.next_at, 'Send on', { max: 40 }));
  if (Number.isNaN(nextAt.getTime())) throw new Bad('Pick a date and time to send.');
  return {
    title: str(b.title, 'Title', { max: 60 }), body: str(b.body, 'Message', { max: 200 }),
    url: Push.cleanUrl(b.url || '/#/'), market_id: b.market_id ? int(b.market_id, 'Market', { min: 1 }) : null,
    next_at: nextAt, repeat: oneOf(b.repeat || 'none', 'Repeat', ['none', 'weekly', 'monthly'])
  };
}
r.post('/push/campaigns', pushPerm, async (req, res) => {
  const c = campaignInput(req.body || {});
  const row = await one(`INSERT INTO push_campaigns (title, body, url, market_id, next_at, repeat, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id`,
    [c.title, c.body, c.url, c.market_id, c.next_at, c.repeat, req.user.id]);
  await audit(req.user.id, 'push.scheduled', `push_campaign:${row.id}`, { title: c.title, repeat: c.repeat });
  if (req.body?.send_now) await Push.dueCampaigns();
  res.json({ ok: true, id: row.id });
});
r.post('/push/campaigns/:id/:action', pushPerm, async (req, res) => {
  const id = int(req.params.id, 'id', { min: 1 });
  const action = oneOf(req.params.action, 'Action', ['pause', 'resume', 'cancel', 'test']);
  const c = await one('SELECT * FROM push_campaigns WHERE id=$1', [id]);
  if (!c) throw new Bad('Not found.', 404);
  if (action === 'test') return res.json({ ok: true, ...(await Push.sendCampaign(c, { test: true, toIds: [req.user.id] })) });
  const status = { pause: 'paused', resume: 'scheduled', cancel: 'cancelled' }[action];
  await q('UPDATE push_campaigns SET status=$2 WHERE id=$1', [id, status]);
  await audit(req.user.id, `push.${action}`, `push_campaign:${id}`);
  res.json({ ok: true });
});

// ================= Day-of event updates =================
// On the day of an event, its organizer (whoever runs its kiosk or roster, or created it) can text and notify
// everyone signed up, any time of day: "Parking moved to lot C." This is the only send allowed outside 8-5.
r.get('/opps/:id/day-of', A.requirePerm('kiosk.run', 'rosters.view'), async (req, res) => {
  const id = int(req.params.id, 'id', { min: 1 });
  const o = await one('SELECT id, title, market_id FROM opportunities WHERE id=$1', [id]);
  if (!o) throw new Bad('Not found.', 404);
  assertMarket(req.user, o.market_id);
  const SW = require('../sendwindow');
  const d = SW.central(new Date()).date;
  const shifts = await many(`SELECT id, to_char(start_time,'HH24:MI') AS start, label FROM shifts WHERE opp_id=$1 AND date=$2::date ORDER BY start_time`, [id, d]);
  const people = (await one(`SELECT count(DISTINCT su.employee_id)::int AS n FROM signups su JOIN shifts s ON s.id=su.shift_id WHERE s.opp_id=$1 AND s.date=$2::date`, [id, d])).n;
  const sent = await many(`SELECT b.created_at, b.body, b.total, e.first_name||' '||e.last_name AS sender FROM sms_broadcasts b LEFT JOIN employees e ON e.id=b.created_by
      WHERE b.audience->>'type'='opp' AND (b.audience->>'opp_id')::int=$1 AND b.urgent AND b.created_at > now() - interval '2 days' ORDER BY b.id DESC`, [id]);
  res.json({ title: o.title, today: d, eventDay: shifts.length > 0, shifts, people, sent });
});
r.post('/opps/:id/day-of', A.requirePerm('kiosk.run', 'rosters.view'), async (req, res) => {
  const id = int(req.params.id, 'id', { min: 1 });
  const text = str(req.body?.message, 'Message', { max: 300 });
  const o = await one('SELECT id, title, market_id FROM opportunities WHERE id=$1', [id]);
  if (!o) throw new Bad('Not found.', 404);
  assertMarket(req.user, o.market_id);
  const SW = require('../sendwindow');
  const d = SW.central(new Date()).date;
  const today = await many('SELECT id FROM shifts WHERE opp_id=$1 AND date=$2::date', [id, d]);
  if (!today.length) throw new Bad('Day-of updates can only be sent on the day of the event.');
  const shiftId = req.body?.shift_id ? int(req.body.shift_id, 'Shift', { min: 1 }) : null;
  if (shiftId && !today.some(x => x.id === shiftId)) throw new Bad("That shift isn't today.");
  const sms = require('../sms');
  const tx1 = await sms.broadcast({ type: 'opp', opp_id: id, shift_id: shiftId }, `${o.title}: ${text}`, { urgent: true, createdBy: req.user.id, label: `Day-of update: ${o.title}` });
  const ids = (await many(`SELECT DISTINCT su.employee_id AS id FROM signups su JOIN shifts s ON s.id=su.shift_id WHERE s.opp_id=$1 AND s.date=$2::date AND ($3::int IS NULL OR s.id=$3)`, [id, d, shiftId])).map(x => x.id);
  const push = await require('../push').sendTo(ids, { title: 'Update: ' + o.title, body: text, url: `/#/opp/${id}`, tag: 'dayof-' + id });
  await q(`INSERT INTO push_log (kind, title, people, devices, delivered) VALUES ('day_of',$1,$2,$3,$4)`, [o.title, push.people, push.devices, push.delivered]);
  await audit(req.user.id, 'event.day_of_update', `opp:${id}`, { people: ids.length, texts: tx1.results, push: push.delivered });
  res.json({ ok: true, people: ids.length, texts: tx1.results, push });
});

// ================= When messages may go out =================
r.get('/send-window', A.requirePerm('settings.edit'), async (req, res) => {
  const SW = require('../sendwindow');
  const y = Number(today().slice(0, 4));
  const extra = await setting('send_closed_dates', []);
  res.json({ holidays: [...SW.fedHolidays(y), ...SW.fedHolidays(y + 1)].filter(h => h.date >= today()), extra: Array.isArray(extra) ? extra : [], openNow: SW.isOpen(), nextOpen: SW.nextOpen() });
});
r.put('/send-window', A.requirePerm('settings.edit'), async (req, res) => {
  const list = (Array.isArray(req.body?.extra) ? req.body.extra : []).map(x => isoDate(x, 'Date'));
  const uniq = [...new Set(list)].sort().slice(0, 60);
  await smsSet('send_closed_dates', uniq);
  require('../sendwindow').setExtra(uniq);
  await audit(req.user.id, 'send_window.updated', 'settings', { extra: uniq });
  res.json({ ok: true, extra: uniq });
});

// ================= Kiosk =================
r.post('/kiosk', A.requirePerm('kiosk.run'), async (req, res) => {
  const oppId = int(req.body?.opp_id, 'Opportunity', { min: 1 });
  const o = await one('SELECT id, otype, market_id, status FROM opportunities WHERE id=$1', [oppId]);
  if (!o || o.status !== 'published') throw new Bad('Opportunity not found.', 404);
  assertMarket(req.user, o.market_id);
  const token = A.newToken();
  await q(`INSERT INTO kiosks (token_hash, opp_id, opened_by, expires_at) VALUES ($1,$2,$3, now() + interval '18 hours')`, [A.sha(token), oppId, req.user.id]);
  await audit(req.user.id, 'kiosk.opened', `opp:${oppId}`);
  res.json({ ok: true, token, url: `/kiosk.html#${token}` });
});

// ================= Text messages (Twilio) =================
const sms = require('../sms');
const smsSet = async (k, v) => q(`INSERT INTO settings (key, value) VALUES ($1, $2) ON CONFLICT (key) DO UPDATE SET value=EXCLUDED.value`, [k, JSON.stringify(v)]);
r.get('/sms', A.requirePerm('settings.edit'), async (req, res) => {
  const [counts, rows, inbound, me] = await Promise.all([
    one(`SELECT count(*) FILTER (WHERE text_consent_at IS NOT NULL AND active)::int AS consented,
                count(*) FILTER (WHERE phone IS NOT NULL AND phone<>'' AND active)::int AS with_phone,
                (SELECT count(*)::int FROM sms_optouts) AS opted_out,
                (SELECT count(*)::int FROM sms_messages WHERE status='queued') AS held,
                (SELECT count(*)::int FROM sms_messages WHERE created_at > now() - interval '30 days' AND status IN ('sent','delivered')) AS sent30,
                (SELECT count(*)::int FROM sms_messages WHERE created_at > now() - interval '30 days' AND status='logged') AS logged30,
                (SELECT count(*)::int FROM sms_messages WHERE created_at > now() - interval '30 days' AND status IN ('failed','undelivered')) AS failed30
           FROM employees`),
    many(`SELECT m.id, m.created_at, m.sent_at, m.kind, m.status, m.reason, m.error_code, m.body, m.to_last4,
                 e.first_name||' '||e.last_name AS name
            FROM sms_messages m LEFT JOIN employees e ON e.id=m.employee_id ORDER BY m.id DESC LIMIT 100`),
    many(`SELECT i.received_at, i.keyword, i.from_last4, e.first_name||' '||e.last_name AS name
            FROM sms_inbound i LEFT JOIN employees e ON e.id=i.employee_id ORDER BY i.id DESC LIMIT 50`),
    one('SELECT phone, text_consent_at FROM employees WHERE id=$1', [req.user.id])
  ]);
  const mask = l4 => (l4 ? '•••-•••-' + l4 : '');
  const myPhone = pii.decrypt(me.phone);
  res.json({ status: sms.status(), settings: await sms.settings(), counts,
    me: { phone: myPhone ? pii.maskPhone(myPhone) : null, consent: !!me.text_consent_at },
    rows: rows.map(({ to_last4, ...x }) => ({ ...x, to_phone: mask(to_last4) })), inbound: inbound.map(({ from_last4, ...x }) => ({ ...x, from_phone: mask(from_last4) })) });
});
r.put('/sms/settings', A.requirePerm('settings.edit'), async (req, res) => {
  const b = req.body || {};
  const qs = hhmm(b.sms_quiet_start, 'Quiet hours start'), qe = hhmm(b.sms_quiet_end, 'Quiet hours end'), rt = hhmm(b.sms_reminder_time, 'Reminder time');
  const cap = int(b.sms_daily_cap, 'Texts per person per day', { min: 1, max: 5 });
  if (sms.inQuiet(rt, qs, qe)) throw new Bad('Reminder time falls inside quiet hours.');
  await smsSet('sms_quiet_start', qs); await smsSet('sms_quiet_end', qe); await smsSet('sms_reminder_time', rt);
  await smsSet('sms_daily_cap', cap); await smsSet('sms_shift_reminders', bool(b.sms_shift_reminders));
  await audit(req.user.id, 'sms.settings', 'settings', { quiet: `${qs}-${qe}`, cap, reminders: bool(b.sms_shift_reminders), reminder_time: rt });
  res.json({ ok: true });
});
// A test text to the signed-in admin's own phone. Skips quiet hours and the daily cap.
// Tries Twilio once credentials are saved, even before SMS_LIVE, so carrier errors show up here.
r.post('/sms/test', A.requirePerm('settings.edit'), async (req, res) => {
  const out = await sms.sendToEmployee(req.user.id, 'This is a test text from Community Connection.', { test: true, createdBy: req.user.id });
  await audit(req.user.id, 'sms.test', `employee:${req.user.id}`, { status: out.status, reason: out.reason || out.code || null });
  const why = { no_consent: 'Turn on "Text me" in your profile first.', no_phone: 'Add your mobile number in your profile first.', opted_out: 'Your number replied STOP. Text START to the CNB number to turn texts back on.', not_active: 'Your profile is inactive.' };
  if (out.status === 'skipped') throw new Bad(why[out.reason] || 'Could not send.');
  res.json(out);
});
// Mass texts. Administrators pick everyone, one market, or everyone signed up for an opportunity (or one shift).
async function smsAudience(src) {
  const type = oneOf(src.type || 'all', 'Audience', ['all', 'opp']);
  if (type === 'opp') {
    const oppId = int(src.opp_id, 'Opportunity', { min: 1 });
    const o = await one('SELECT id, title FROM opportunities WHERE id=$1', [oppId]);
    if (!o) throw new Bad('Opportunity not found.', 404);
    const shiftId = int(src.shift_id, 'Shift', { min: 1, required: false });
    if (shiftId && !(await one('SELECT 1 FROM shifts WHERE id=$1 AND opp_id=$2', [shiftId, oppId]))) throw new Bad('Shift not found.');
    return { a: { type, opp_id: oppId, shift_id: shiftId }, label: `Signed up: ${o.title}${shiftId ? ' (one shift)' : ''}` };
  }
  const marketId = int(src.market_id, 'Market', { min: 1, required: false });
  const m = marketId ? await one('SELECT name FROM markets WHERE id=$1', [marketId]) : null;
  if (marketId && !m) throw new Bad('Market not found.');
  return { a: { type, market_id: marketId }, label: m ? `Everyone in ${m.name}` : 'Everyone' };
}
r.get('/sms/audience', A.requirePerm('texts.send'), async (req, res) => {
  const { a, label } = await smsAudience(req.query);
  res.json({ label, ...(await sms.audiencePreview(a)) });
});
r.get('/sms/compose', A.requirePerm('texts.send'), async (req, res) => {
  const [markets, opps, sent] = await Promise.all([
    many('SELECT id, name FROM markets ORDER BY name'),
    many(`SELECT o.id, o.title, m.name AS market, (SELECT min(date) FROM shifts WHERE opp_id=o.id) AS first_date,
                 (SELECT json_agg(json_build_object('id', s.id, 'date', s.date, 'start', s.start_time, 'label', s.label) ORDER BY s.date, s.start_time) FROM shifts s WHERE s.opp_id=o.id) AS shifts
            FROM opportunities o JOIN markets m ON m.id=o.market_id
           WHERE o.status='published' AND (SELECT max(date) FROM shifts WHERE opp_id=o.id) >= $1::date - 14
           ORDER BY first_date NULLS LAST LIMIT 200`, [today()]),
    many(`SELECT b.id, b.created_at, b.label, b.body, b.total, b.results, b.urgent, e.first_name||' '||e.last_name AS sender
            FROM sms_broadcasts b LEFT JOIN employees e ON e.id=b.created_by ORDER BY b.id DESC LIMIT 25`)
  ]);
  res.json({ markets, opps, sent, mode: sms.mode() });
});
r.post('/sms/broadcast', A.requirePerm('texts.send'), async (req, res) => {
  const b = req.body || {};
  const { a, label } = await smsAudience(b);
  const text = str(b.message, 'Message', { max: 300 });
  const out = await sms.broadcast(a, text, { urgent: bool(b.urgent), createdBy: req.user.id, label });
  await audit(req.user.id, 'sms.broadcast', `sms_broadcast:${out.id}`, { label, total: out.total, results: out.results, urgent: bool(b.urgent) });
  res.json(out);
});
r.get('/sms/log.csv', A.requirePerm('settings.edit'), async (req, res) => {
  const rows = await many(`SELECT m.created_at, m.sent_at, e.first_name||' '||e.last_name AS name, m.to_last4 AS last4, m.kind, m.status, m.reason, m.error_code, m.body
                             FROM sms_messages m LEFT JOIN employees e ON e.id=m.employee_id ORDER BY m.id DESC LIMIT 20000`);
  res.type('text/csv').attachment('text-message-log.csv')
    .send(toCsv(['Created', 'Sent', 'Employee', 'Phone last 4', 'Type', 'Status', 'Reason', 'Error code', 'Message'],
      rows.map(x => [x.created_at?.toISOString(), x.sent_at?.toISOString() || '', x.name || '', x.last4 || '', x.kind, x.status, x.reason || '', x.error_code || '', x.body])));
});

require('./report-builder')(r);

module.exports = r;
