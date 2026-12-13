'use strict';
// Volunteering vs. events (Eddie, Dec 13 2026): for each employee, volunteer hours next to the dinners, luncheons and
// social events they attended, plus the friends and family they brought to volunteer. Admin-only insight into who
// mostly volunteers and who mostly comes to events. Each employee also has an "event résumé" here: the events they went to.
//   Volunteer = approved hours (community nonprofits and CNB volunteer events).
//   Events = event_hours (ticketed dinners and luncheons once attendance is confirmed, imported social events).
//   Guests = guest_hours credited to the employee (kiosk check-ins and imported history), counted as unique people.
// Who sees it: anyone with reports.hours; market admins only see their own market.
const express = require('express');
const { one, many } = require('../db');
const A = require('../auth');
const { Bad, int, today } = require('../util');

const name = 'engagement';
async function perms(user) { return A.can(user, 'reports.hours') ? ['engagement.view'] : []; }

// Volunteer-first, balanced or event-first, from the share of visits that were volunteering.
function lean(volVisits, eventVisits) {
  if (!volVisits && !eventVisits) return null;
  if (!eventVisits) return 'Volunteer only';
  if (!volVisits) return 'Events only';
  const share = volVisits / (volVisits + eventVisits);
  return share >= 0.67 ? 'Mostly volunteers' : share <= 0.33 ? 'Mostly events' : 'Balanced';
}
const LEANS = ['Volunteer only', 'Mostly volunteers', 'Balanced', 'Mostly events', 'Events only'];
const r1 = v => Math.round(Number(v || 0) * 10) / 10;

function range(req) {
  const y = req.query.year ? int(req.query.year, 'Year', { min: 2000, max: 2100 }) : Number(today().slice(0, 4));
  return { year: y, from: `${y}-01-01`, to: `${y}-12-31` };
}

async function rows(user, p) {
  const scope = A.marketScope(user);
  const list = await many(`
    WITH v AS (SELECT employee_id, count(*)::int AS n, sum(minutes)::int AS m FROM hours
                WHERE status='approved' AND date BETWEEN $1 AND $2 GROUP BY 1),
         ev AS (SELECT employee_id, count(*)::int AS n, sum(minutes)::int AS m,
                       count(*) FILTER (WHERE kind='evening')::int AS dinners, count(*) FILTER (WHERE kind='luncheon')::int AS lunches,
                       count(*) FILTER (WHERE kind='social')::int AS socials
                  FROM event_hours WHERE date BETWEEN $1 AND $2 GROUP BY 1),
         g AS (SELECT host AS employee_id, count(DISTINCT guest_code)::int AS people, COALESCE(sum(minutes) FILTER (WHERE otype <> 'other'),0)::int AS m
                 FROM guest_hours, unnest(host_ids) AS host WHERE date BETWEEN $1 AND $2 GROUP BY 1)
    SELECT e.id, e.first_name || ' ' || e.last_name AS name, m.name AS market, b.name AS branch, d.name AS department,
           COALESCE(v.n,0) AS vol_visits, COALESCE(v.m,0) AS vol_min, COALESCE(ev.n,0) AS event_visits, COALESCE(ev.m,0) AS event_min,
           COALESCE(ev.dinners,0) AS dinners, COALESCE(ev.lunches,0) AS lunches, COALESCE(ev.socials,0) AS socials,
           COALESCE(g.people,0) AS guests, COALESCE(g.m,0) AS guest_min
      FROM employees e JOIN markets m ON m.id=e.market_id LEFT JOIN branches b ON b.id=e.branch_id LEFT JOIN departments d ON d.id=e.department_id
      LEFT JOIN v ON v.employee_id=e.id LEFT JOIN ev ON ev.employee_id=e.id LEFT JOIN g ON g.employee_id=e.id
     WHERE (v.n IS NOT NULL OR ev.n IS NOT NULL OR g.people IS NOT NULL) AND ($3::int IS NULL OR e.market_id=$3)
     ORDER BY e.last_name, e.first_name`, [p.from, p.to, scope]);
  return list.map(x => ({ id: x.id, name: x.name, market: x.market, branch: x.branch, department: x.department,
    volunteer: { visits: x.vol_visits, hours: r1(x.vol_min / 60) }, events: { visits: x.event_visits, hours: r1(x.event_min / 60), dinners: x.dinners, luncheons: x.lunches, social: x.socials },
    guests: { people: x.guests, hours: r1(x.guest_min / 60) }, lean: lean(x.vol_visits, x.event_visits) }));
}

const r = express.Router();
const perm = A.requirePerm('reports.hours');
r.get('/admin/engagement', perm, async (req, res) => {
  const p = range(req);
  const list = await rows(req.user, p);
  const years = (await many(`SELECT DISTINCT y FROM (SELECT to_char(date,'YYYY') y FROM hours WHERE status='approved' UNION SELECT to_char(date,'YYYY') FROM event_hours) x ORDER BY y DESC`)).map(x => Number(x.y));
  const counts = Object.fromEntries(LEANS.map(l => [l, list.filter(x => x.lean === l).length]));
  res.json({ year: p.year, years: years.length ? years : [p.year], rows: list, leans: LEANS, counts,
    totals: { people: list.length, guests: list.reduce((a, x) => a + x.guests.people, 0), guestHours: r1(list.reduce((a, x) => a + x.guests.hours, 0)) } });
});
// One employee's event résumé: events attended, volunteering, and the guests they brought.
r.get('/admin/engagement/:id', perm, async (req, res) => {
  const id = int(req.params.id, 'id', { min: 1 });
  const p = range(req);
  const scope = A.marketScope(req.user);
  const e = await one(`SELECT e.id, e.first_name || ' ' || e.last_name AS name, e.market_id, m.name AS market, b.name AS branch, e.title, e.officer_title
      FROM employees e JOIN markets m ON m.id=e.market_id LEFT JOIN branches b ON b.id=e.branch_id WHERE e.id=$1`, [id]);
  if (!e || (scope && e.market_id !== scope)) throw new Bad('Employee not found.', 404);
  const [events, volunteer, guests] = await Promise.all([
    many(`SELECT to_char(x.date,'YYYY-MM-DD') AS date, COALESCE(o.title, x.event_name, 'Event') AS what, x.org_name AS org, x.kind, round(x.minutes/60.0, 2)::float AS hours
            FROM event_hours x LEFT JOIN opportunities o ON o.id=x.opp_id WHERE x.employee_id=$1 AND x.date BETWEEN $2 AND $3 ORDER BY x.date DESC`, [id, p.from, p.to]),
    many(`SELECT to_char(h.date,'YYYY-MM-DD') AS date, COALESCE(o.title, h.org_name, 'Volunteering') AS what, COALESCE(n.name, h.org_name) AS org, h.otype,
                 round(h.minutes/60.0, 2)::float AS hours, h.guests
            FROM hours h LEFT JOIN opportunities o ON o.id=h.opp_id LEFT JOIN nonprofits n ON n.id=o.nonprofit_id
           WHERE h.employee_id=$1 AND h.status='approved' AND h.date BETWEEN $2 AND $3 ORDER BY h.date DESC`, [id, p.from, p.to]),
    // Guests by name where they're saved guests; older records (imports, before saved guests) only as a count.
    many(`SELECT gh.guest_code, sg.name, sg.relationship, count(*)::int AS visits, COALESCE(round(sum(gh.minutes) FILTER (WHERE gh.otype <> 'other')/60.0, 2), 0)::float AS hours
            FROM guest_hours gh LEFT JOIN saved_guests sg ON gh.guest_code = 'G' || sg.id
           WHERE $1 = ANY(gh.host_ids) AND gh.date BETWEEN $2 AND $3 GROUP BY 1, 2, 3 ORDER BY 5 DESC, 2`, [id, p.from, p.to]).catch(() => [])
  ]);
  const vv = volunteer.length, evn = events.length;
  res.json({ year: p.year, employee: { id: e.id, name: e.name, market: e.market, branch: e.branch, title: e.officer_title || e.title },
    events, volunteer, guests: guests.map(g => ({ name: g.name, relationship: g.relationship, visits: g.visits, hours: g.hours })),
    totals: { events: evn, eventHours: r1(events.reduce((a, x) => a + x.hours, 0)), volunteer: vv, volunteerHours: r1(volunteer.reduce((a, x) => a + x.hours, 0)),
      guests: guests.length, guestHours: r1(guests.reduce((a, x) => a + x.hours, 0)) }, lean: lean(vv, evn) });
});

module.exports = { name, perms, router: r, lean, LEANS };
