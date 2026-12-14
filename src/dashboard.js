'use strict';
// Dashboard and TV mode data (ported from mockup v89, live data, Dec 13 2026).
// One function builds everything both screens need for one market (or all of CNB).
// Rules kept from the mockup and Eddie's decisions:
//   - Volunteer hours = approved hours rows. Imports only load "Nonprofit | Event" entries as hours, so
//     Off the Clock, tickets and sponsorships never reach this table. Board service is kept separate.
//   - Impact $ = community hours x the admin-set impact rate (Independent Sector Texas rate).
//   - Hours count toward the market where the employee works (their profile market).
//   - The volunteer-hours ranking is hidden until the reveal date (main admins = Administrators always see it).
//     Events and nonprofits rankings keep their numbers. Names always show.
const { one, many, setting } = require('./db');
const { today } = require('./util');

const TZ = process.env.APP_TZ || 'America/Chicago';
const addDays = (iso, n) => { const d = new Date(iso + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const r1 = m => Math.round(m / 6) / 10; // minutes -> hours, 1 decimal

// Sunday to Saturday, like the mockup ("Nov 15 – 21").
function weekOf(t) {
  const dow = new Date(t + 'T12:00:00Z').getUTCDay();
  const start = addDays(t, -dow);
  return { start, end: addDays(start, 6) };
}

// Reveal of the hidden volunteer-hours standings. Default for 2026: the Christmas party, Dec 8, 7:30 PM Central.
// From the reveal until Dec 31 of that year, everyone sees names and hours. It resets Jan 1.
async function reveal() {
  const v = await setting('hours_reveal_at', '2026-12-08T19:30:00-06:00');
  const at = v ? new Date(v) : null;
  const now = new Date();
  const open = !!(at && !isNaN(at) && now >= at && String(now.getFullYear()) === new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric' }).format(at));
  return { at: at && !isNaN(at) ? at.toISOString() : null, open };
}

async function markets() { return many('SELECT id, name FROM markets ORDER BY id'); }

// opts: { marketId (null = all), hoursTop (bool: show the hours ranking), names (bool: include sign-up names), committee (bool) }
async function build({ marketId = null, hoursTop = false, names = true, committee = true } = {}) {
  const t = today(), year = t.slice(0, 4), from = `${year}-01-01`, to = `${year}-12-31`;
  const rate = Number(await setting('impact_rate', 34.99));
  const wk = weekOf(t);
  const m = marketId;
  const mk = m ? await one('SELECT id, name FROM markets WHERE id=$1', [m]) : null;

  // ---- events this week (opportunities with a shift Sun-Sat), with each shift's fill ----
  const shiftRows = await many(
    `SELECT o.id AS opp_id, o.title, o.otype, o.location, mk.name AS market, n.name AS nonprofit,
            s.id, to_char(s.date,'YYYY-MM-DD') AS date, to_char(s.start_time,'HH24:MI') AS start, s.label, s.capacity AS cap,
            (SELECT COALESCE(sum(1 + jsonb_array_length(su.guests)),0)::int FROM signups su WHERE su.shift_id=s.id) AS filled,
            (SELECT COALESCE(array_agg(e.first_name||' '||e.last_name ORDER BY su.created_at), '{}') FROM signups su JOIN employees e ON e.id=su.employee_id WHERE su.shift_id=s.id) AS names
       FROM shifts s JOIN opportunities o ON o.id=s.opp_id JOIN markets mk ON mk.id=o.market_id LEFT JOIN nonprofits n ON n.id=o.nonprofit_id
      WHERE o.status='published' AND s.date BETWEEN $1::date AND $2::date AND ($3::int IS NULL OR o.market_id=$3)
      ORDER BY s.date, s.start_time, o.id`, [wk.start, wk.end, m]);
  const evMap = new Map();
  for (const s of shiftRows) {
    if (!evMap.has(s.opp_id)) evMap.set(s.opp_id, { id: s.opp_id, title: s.title, otype: s.otype, nonprofit: s.nonprofit, market: s.market, location: s.location, date: s.date, shifts: [] });
    evMap.get(s.opp_id).shifts.push({ start: s.start, label: s.label, cap: s.cap, filled: s.filled, names: names ? s.names : undefined });
  }
  const week = [...evMap.values()].map(e => ({ ...e, cap: e.shifts.reduce((a, x) => a + x.cap, 0), filled: e.shifts.reduce((a, x) => a + Math.min(x.filled, x.cap), 0) }));
  const need = week.reduce((a, e) => a + Math.max(0, e.cap - e.filled), 0);

  // ---- all upcoming sign-ups, and upcoming events still short of volunteers ----
  const up = await one(
    `SELECT COALESCE(sum(1 + jsonb_array_length(su.guests)),0)::int AS signed, count(DISTINCT o.id)::int AS opps
       FROM signups su JOIN shifts s ON s.id=su.shift_id JOIN opportunities o ON o.id=s.opp_id
      WHERE o.status='published' AND s.date >= $1::date AND ($2::int IS NULL OR o.market_id=$2)`, [t, m]);
  const upOpps = (await one(`SELECT count(DISTINCT o.id)::int AS n FROM opportunities o JOIN shifts s ON s.opp_id=o.id
      WHERE o.status='published' AND s.date >= $1::date AND ($2::int IS NULL OR o.market_id=$2)`, [t, m])).n;
  const needList = await many(
    `SELECT o.id, o.title, n.name AS nonprofit, to_char(min(s.date),'YYYY-MM-DD') AS date,
            (sum(s.capacity) - COALESCE(sum(f.n),0))::int AS gap
       FROM opportunities o JOIN shifts s ON s.opp_id=o.id LEFT JOIN nonprofits n ON n.id=o.nonprofit_id
       LEFT JOIN LATERAL (SELECT LEAST(s.capacity, COALESCE(sum(1 + jsonb_array_length(su.guests)),0))::int AS n FROM signups su WHERE su.shift_id=s.id) f ON true
      WHERE o.status='published' AND o.otype <> 'social' AND s.date >= $1::date AND ($2::int IS NULL OR o.market_id=$2)
      GROUP BY o.id, o.title, n.name HAVING (sum(s.capacity) - COALESCE(sum(f.n),0)) > 0
      ORDER BY min(s.date), o.id LIMIT 6`, [t, m]);

  // ---- past sign-ups this year with no hours logged (not counting off-the-clock events) ----
  const missing = (await one(
    `SELECT count(*)::int AS n FROM signups su JOIN shifts s ON s.id=su.shift_id JOIN opportunities o ON o.id=s.opp_id JOIN employees e ON e.id=su.employee_id
      WHERE s.date >= $1::date AND s.date < $2::date AND o.otype <> 'social' AND o.status='published' AND ($3::int IS NULL OR e.market_id=$3)
        AND NOT EXISTS (SELECT 1 FROM hours h WHERE h.employee_id=su.employee_id AND h.status <> 'rejected' AND (h.shift_id=s.id OR (h.opp_id=o.id AND h.date=s.date)))`,
    [from, t, m])).n;

  // ---- hours this year ----
  const H = `FROM hours h JOIN employees e ON e.id=h.employee_id WHERE h.status='approved' AND h.date BETWEEN $1::date AND $2::date AND ($3::int IS NULL OR e.market_id=$3)`;
  const tot = await one(`SELECT COALESCE(sum(h.minutes),0)::int AS min, COALESCE(sum(h.minutes) FILTER (WHERE h.otype='community'),0)::int AS comm,
      COALESCE(sum(h.minutes) FILTER (WHERE h.otype='bank'),0)::int AS bank, count(DISTINCT h.employee_id)::int AS people,
      to_char(max(h.date),'YYYY-MM-DD') AS last ${H}`, [from, to, m]);
  const board = (await one(`SELECT COALESCE(sum(h.minutes),0)::int AS min FROM board_hours h JOIN employees e ON e.id=h.employee_id
      WHERE h.status='approved' AND h.date BETWEEN $1::date AND $2::date AND ($3::int IS NULL OR e.market_id=$3)`, [from, to, m]).catch(() => ({ min: 0 }))).min;

  const group = async expr => (await many(`SELECT ${expr} AS k, sum(h.minutes)::int AS min ${H.replace('FROM hours h JOIN employees e ON e.id=h.employee_id',
    'FROM hours h JOIN employees e ON e.id=h.employee_id JOIN markets mk ON mk.id=e.market_id LEFT JOIN branches b ON b.id=e.branch_id LEFT JOIN departments d ON d.id=e.department_id')} GROUP BY 1 ORDER BY 2 DESC`, [from, to, m]))
    .map(x => [x.k, r1(x.min)]);
  const by = {
    market: await group('mk.name'),
    branch: await group("COALESCE(b.name,'Branch not set')"),
    dept: await group("COALESCE(d.name,'Department not set')"),
    officer: await group("CASE WHEN e.officer THEN 'Officers' ELSE 'Non-officers' END")
  };

  // ---- participation by branch: active roster vs. people with hours this year ----
  const part = (await many(
    `WITH h AS (SELECT employee_id, sum(minutes)::int AS min FROM hours WHERE status='approved' AND date BETWEEN $1::date AND $2::date GROUP BY employee_id)
     SELECT COALESCE(b.name,'Branch not set') AS branch, count(*) FILTER (WHERE e.active)::int AS roster,
            count(h.employee_id) FILTER (WHERE e.active)::int AS volunteered, COALESCE(sum(h.min),0)::int AS min
       FROM employees e LEFT JOIN branches b ON b.id=e.branch_id LEFT JOIN h ON h.employee_id=e.id
      WHERE ($3::int IS NULL OR e.market_id=$3) AND (e.active OR h.employee_id IS NOT NULL)
      GROUP BY 1 ORDER BY 2 DESC, 1`, [from, to, m]))
    .map(x => ({ branch: x.branch, roster: x.roster, volunteered: x.volunteered, hours: r1(x.min) }));
  const roster = part.reduce((a, x) => a + x.roster, 0), volunteered = part.reduce((a, x) => a + x.volunteered, 0);

  // ---- top volunteers by category (current employees only) ----
  const st = await many(
    `SELECT e.id, e.first_name||' '||e.last_name AS name, COALESCE(d.name, b.name, '') AS dept,
            sum(h.minutes)::int AS min,
            count(DISTINCT COALESCE('o'||h.opp_id::text, 'x'||lower(COALESCE(h.org_name,''))||'|'||lower(COALESCE(h.details,''))) || '|' || h.date)::int AS events,
            count(DISTINCT lower(COALESCE(n.name, h.org_name))) FILTER (WHERE h.otype='community' AND COALESCE(n.name, h.org_name) IS NOT NULL)::int AS nonprofits
       FROM hours h JOIN employees e ON e.id=h.employee_id LEFT JOIN branches b ON b.id=e.branch_id LEFT JOIN departments d ON d.id=e.department_id
       LEFT JOIN opportunities o ON o.id=h.opp_id LEFT JOIN nonprofits n ON n.id=o.nonprofit_id
      WHERE h.status='approved' AND h.date BETWEEN $1::date AND $2::date AND e.active AND ($3::int IS NULL OR e.market_id=$3)
      GROUP BY e.id, e.first_name, e.last_name, d.name, b.name`, [from, to, m]);
  const topBy = (k, n = 5) => st.filter(x => x[k] > 0).sort((a, b) => b[k] - a[k] || a.name.localeCompare(b.name)).slice(0, n)
    .map(x => ({ name: x.name, dept: x.dept, value: k === 'min' ? r1(x.min) : x[k] }));
  const top = { events: topBy('events'), nonprofits: topBy('nonprofits') };
  if (hoursTop) top.hours = topBy('min');

  // ---- Culture Committee: last 3 months (this month is month to date) ----
  let comm = null;
  if (committee) {
    const months = [2, 1, 0].map(k => { const d = new Date(t.slice(0, 7) + '-01T12:00:00Z'); d.setUTCMonth(d.getUTCMonth() - k); return d.toISOString().slice(0, 7); });
    const cFrom = months[0] + '-01';
    const rows = await many(
      `SELECT e.id, e.first_name||' '||e.last_name AS name, COALESCE(b.name,'') AS branch, COALESCE(d.name,'') AS dept,
              (SELECT COALESCE(json_object_agg(mo, mi), '{}') FROM (SELECT to_char(h.date,'YYYY-MM') AS mo, sum(h.minutes)::int AS mi FROM hours h
                  WHERE h.employee_id=e.id AND h.status='approved' AND h.date >= $1::date AND h.date <= $2::date GROUP BY 1) z) AS mins,
              (SELECT count(*)::int FROM signups su JOIN shifts s ON s.id=su.shift_id JOIN opportunities o ON o.id=s.opp_id
                  WHERE su.employee_id=e.id AND s.date >= $1::date AND s.date < $2::date AND o.status='published') AS su,
              (SELECT count(*)::int FROM signups su JOIN shifts s ON s.id=su.shift_id JOIN opportunities o ON o.id=s.opp_id
                  WHERE su.employee_id=e.id AND s.date >= $1::date AND s.date < $2::date AND o.status='published'
                    AND NOT EXISTS (SELECT 1 FROM hours h WHERE h.employee_id=e.id AND h.status <> 'rejected' AND (h.shift_id=s.id OR (h.opp_id=o.id AND h.date=s.date)))
                    AND NOT EXISTS (SELECT 1 FROM event_hours x WHERE x.employee_id=e.id AND x.opp_id=o.id AND x.date=s.date)) AS ns,
              (SELECT count(DISTINCT COALESCE('o'||h.opp_id::text, 'x'||lower(COALESCE(h.org_name,''))) || '|' || h.date)::int FROM hours h
                  WHERE h.employee_id=e.id AND h.status='approved' AND h.date >= $1::date AND h.date <= $2::date) AS events
         FROM employees e LEFT JOIN branches b ON b.id=e.branch_id LEFT JOIN departments d ON d.id=e.department_id
        WHERE e.active AND e.culture_committee AND ($3::int IS NULL OR e.market_id=$3)
        ORDER BY e.first_name, e.last_name`, [cFrom, t, m]).catch(async () => many(
      // event_hours is optional (older databases); fall back without it.
      `SELECT e.id, e.first_name||' '||e.last_name AS name, COALESCE(b.name,'') AS branch, COALESCE(d.name,'') AS dept, '{}'::json AS mins, 0 AS su, 0 AS ns, 0 AS events
         FROM employees e LEFT JOIN branches b ON b.id=e.branch_id LEFT JOIN departments d ON d.id=e.department_id
        WHERE e.active AND e.culture_committee AND ($1::int IS NULL OR e.market_id=$1) ORDER BY e.first_name`, [m]));
    comm = {
      months: months.map(x => [x, new Date(x + '-15T12:00:00Z').toLocaleDateString('en-US', { month: 'short', timeZone: 'UTC' })]),
      from: cFrom,
      rows: rows.map(x => {
        const h = months.map(mo => r1((x.mins || {})[mo] || 0));
        const at = x.su - x.ns;
        return { name: x.name, branch: x.branch, dept: x.dept, h, tot: Math.round(h.reduce((a, v) => a + v, 0) * 10) / 10,
          su: x.su, at, ns: x.ns, events: x.events, pct: x.su ? Math.round((at / x.su) * 100) : null };
      })
    };
  }

  // ---- latest photo album for the market (TV photo slide) ----
  let photos = null;
  try {
    const G = require('./gallery');
    const all = await G.albums();
    const a = all.find(x => !mk || x.market === mk.name) || null;
    if (a) { const full = await G.album(a.id); photos = { title: full.title, date: full.date, photos: full.photos.slice(0, 3) }; }
  } catch (e) { photos = null; }

  return {
    market: mk ? mk.name : 'All markets', marketId: m, year, today: t, rate, week: { ...wk, events: week }, need,
    signed: up.signed, upcomingOpps: upOpps, needList, missing,
    hours: r1(tot.min), community: r1(tot.comm), bank: r1(tot.bank), volunteers: tot.people, lastHours: tot.last,
    impact: Math.round((tot.comm / 60) * rate), boardHours: r1(board),
    by, participation: { rows: part, roster, volunteered, pct: roster ? Math.round((volunteered / roster) * 1000) / 10 : 0 },
    top, hoursTop: !!hoursTop, committee: comm, photos, updated: new Date().toISOString()
  };
}

module.exports = { build, reveal, markets, weekOf };
