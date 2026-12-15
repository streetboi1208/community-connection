'use strict';
// Estimated hours (Eddie, Dec 15 2026). See the hour_estimates table in db/migrate.js.
// An estimate stands in for a stretch with no records. It is never a row in `hours`, so points, the leaderboard,
// the 50-Hour Club, résumés, CRA/Compliance reports and the report builder never see it. Only these read it:
//   - My Activity (the person's own year view): spread evenly over the months it covers, with a label.
//   - Data imports > History year tie-out: shown in its own column, apart from recorded hours.
const { many, pool } = require('./db');

const pad = n => String(n).padStart(2, '0');

// Months (YYYY-MM) an estimate covers, first to last.
function monthsOf(from, to) {
  const out = [];
  let y = Number(from.slice(0, 4)), m = Number(from.slice(5, 7));
  const ey = Number(to.slice(0, 4)), em = Number(to.slice(5, 7));
  while (y < ey || (y === ey && m <= em)) { out.push(`${y}-${pad(m)}`); m++; if (m > 12) { m = 1; y++; } }
  return out;
}

// { 'YYYY-MM-15': minutes } with each estimate split evenly across its months (whole minutes; the last month
// takes the remainder so the total is exact). The 15th is just a stand-in day inside the month.
function spread(list) {
  const day = {};
  for (const e of list) {
    const months = monthsOf(e.period_from, e.period_to);
    const each = Math.floor(e.minutes / months.length);
    months.forEach((mo, i) => {
      const k = `${mo}-15`;
      day[k] = (day[k] || 0) + (i === months.length - 1 ? e.minutes - each * (months.length - 1) : each);
    });
  }
  return day;
}

async function forEmployee(employeeId) {
  return many(`SELECT id, to_char(period_from,'YYYY-MM-DD') AS period_from, to_char(period_to,'YYYY-MM-DD') AS period_to, minutes, label
      FROM hour_estimates WHERE employee_id=$1 ORDER BY period_from`, [employeeId]);
}

// Bank-wide estimated hours by year (by the year the period starts in), for the import tie-out.
async function byYear(c) {
  const rows = (await (c || pool).query(`SELECT to_char(period_from,'YYYY') y, round(sum(minutes)/60.0, 2)::float h
      FROM hour_estimates GROUP BY 1 ORDER BY 1`)).rows;
  return Object.fromEntries(rows.map(x => [x.y, x.h]));
}

module.exports = { monthsOf, spread, forEmployee, byYear };
