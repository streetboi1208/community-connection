'use strict';
// Board Service in one place (Eddie, Dec 15 2026: "group all the board things together so we know what you can do as a board").
// Everything a board member does, and everything a coordinator does for board members, now has one home:
//   #/boards          employee: what board service is, your seats (add, edit, end), log hours, your board hours
//   #/admin/boards    coordinators: seats and hours waiting, everyone on a board, add a seat for someone, export
// The seat and hour rules themselves are unchanged (src/routes/employee.js and admin.js): a seat is approved by a coordinator
// (or added by one), hours are logged against an approved, current seat with no photo, approved before they count,
// kept apart from volunteer hours, and earn the board rate (src/points.js) unless an admin turned board points off.
const express = require('express');
const { many, one } = require('../db');
const A = require('../auth');
const P = require('../points');

const name = 'boards';
const r = express.Router();
const signedIn = (req, res, next) => (req.user ? next() : res.status(401).json({ error: 'Please sign in.' }));
const canAdmin = u => A.can(u, 'hours.approve') || A.can(u, 'reports.cra');
async function perms(user) { return canAdmin(user) ? ['boards.admin'] : []; }

// The employee's board hours (last 12 months and anything still waiting) with this year's totals.
r.get('/my-board-hours', signedIn, async (req, res) => {
  const rows = await many(`SELECT bh.id, to_char(bh.date,'YYYY-MM-DD') AS date, bh.minutes, bh.details, bh.status, bh.decision_note, bs.org_name, bs.title
      FROM board_hours bh JOIN board_seats bs ON bs.id=bh.board_seat_id
     WHERE bh.employee_id=$1 AND (bh.date >= CURRENT_DATE - 365 OR bh.status='pending') ORDER BY bh.date DESC, bh.id DESC LIMIT 200`, [req.user.id]);
  const y = await one(`SELECT COALESCE(sum(minutes),0)::int AS min FROM board_hours WHERE employee_id=$1 AND status='approved' AND date >= date_trunc('year', CURRENT_DATE)`, [req.user.id]);
  const earns = await P.boardEarns();
  res.json({ rows, ytdMinutes: y.min, ytdPoints: earns ? P.round2(y.min / 60 * P.RATE.board) : 0, rate: earns ? P.RATE.board : 0 });
});

// Coordinators: everyone on a board right now, with this year's board hours, plus what's waiting.
r.get('/admin/boards', signedIn, async (req, res) => {
  if (!canAdmin(req.user)) return res.status(403).json({ error: "You don't have access to that." });
  const m = A.marketScope(req.user);
  const members = await many(`SELECT bs.id, bs.org_name, bs.title, to_char(bs.start_date,'YYYY-MM-DD') AS start_date, bs.cra_lmi, bs.cra_finance,
        e.id AS employee_id, e.first_name, e.last_name, mk.name AS market, b.name AS branch,
        (SELECT COALESCE(sum(minutes),0)::int FROM board_hours h WHERE h.board_seat_id=bs.id AND h.status='approved' AND h.date >= date_trunc('year', CURRENT_DATE)) AS ytd_min,
        (SELECT to_char(max(date),'YYYY-MM-DD') FROM board_hours h WHERE h.board_seat_id=bs.id) AS last_logged
      FROM board_seats bs JOIN employees e ON e.id=bs.employee_id JOIN markets mk ON mk.id=e.market_id LEFT JOIN branches b ON b.id=e.branch_id
     WHERE bs.status='approved' AND bs.is_current AND e.active AND ($1::int IS NULL OR e.market_id=$1)
     ORDER BY e.last_name, e.first_name, bs.org_name`, [m]);
  const waiting = await one(`SELECT
      (SELECT count(*)::int FROM board_seats bs JOIN employees e ON e.id=bs.employee_id WHERE bs.status='pending' AND ($1::int IS NULL OR e.market_id=$1)) AS seats,
      (SELECT count(*)::int FROM board_hours bh JOIN employees e ON e.id=bh.employee_id WHERE bh.status='pending' AND ($1::int IS NULL OR e.market_id=$1)) AS hours`, [m]);
  res.json({ members, waiting, canApprove: A.can(req.user, 'hours.approve'), canExport: A.can(req.user, 'reports.cra') || A.can(req.user, 'reports.hours'),
    rate: (await P.boardEarns()) ? P.RATE.board : 0, scope: m ? 'market' : 'all' });
});

module.exports = { name, router: r, perms };
