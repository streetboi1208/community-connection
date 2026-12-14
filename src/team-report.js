'use strict';
// Supervisor team overview (Eddie, Dec 13 2026): "this is how your employees did for the year", plus quarterly views.
// Who is on a supervisor's team comes only from the HR reporting lines (employees.manager_id, every level down),
// using the same rule as Ledger (src/scope.js reportsOf). Nobody else's hours are ever included.
// Only approved hours count. Quarters are calendar quarters (Q1 = Jan to Mar).
const { one, many, setting } = require('./db');
const { reportsOf } = require('./scope');
const { today } = require('./util');
const P = require('./resume');

const QLABEL = ['Q1 (Jan to Mar)', 'Q2 (Apr to Jun)', 'Q3 (Jul to Sep)', 'Q4 (Oct to Dec)'];
function period(year, quarter) {
  const y = Number(year) || Number(today().slice(0, 4));
  const qn = Number(quarter) || null;
  if (qn && (qn < 1 || qn > 4)) throw new Error('Quarter must be 1 to 4.');
  const pad = n => String(n).padStart(2, '0');
  const from = qn ? `${y}-${pad((qn - 1) * 3 + 1)}-01` : `${y}-01-01`;
  const endMonth = qn ? qn * 3 : 12;
  const to = new Date(Date.UTC(y, endMonth, 0)).toISOString().slice(0, 10);
  return { year: y, quarter: qn, from, to, label: qn ? `Q${qn} ${y}` : String(y), long: qn ? `${QLABEL[qn - 1]} ${y}` : `January to December ${y}` };
}

// The overview for one supervisor (their reports, every level down).
async function teamData(managerId, { year, quarter } = {}) {
  const per = period(year, quarter);
  const mgr = await one(`SELECT e.id, e.first_name, e.last_name, e.title, e.officer_title, d.name AS department, m.name AS market
      FROM employees e JOIN markets m ON m.id=e.market_id LEFT JOIN departments d ON d.id=e.department_id WHERE e.id=$1`, [managerId]);
  if (!mgr) throw new Error('Not found.');
  const ids = await reportsOf(managerId);
  const rate = Number(await setting('impact_rate', 34.99));
  const ystart = `${per.year}-01-01`, yend = `${per.year}-12-31`;
  const people = ids.length ? await many(
    `SELECT e.id, e.first_name, e.last_name, COALESCE(e.officer_title, e.title) AS title, d.name AS department, b.name AS branch,
            (e.manager_id = $4) AS direct,
            round(COALESCE(sum(h.minutes) FILTER (WHERE h.date BETWEEN $2 AND $3), 0)/60.0, 2)::float AS hours,
            round(COALESCE(sum(h.minutes) FILTER (WHERE h.date BETWEEN $2 AND $3 AND h.otype='community'), 0)/60.0, 2)::float AS community_hours,
            count(h.id) FILTER (WHERE h.date BETWEEN $2 AND $3)::int AS activities,
            round(COALESCE(sum(h.minutes) FILTER (WHERE h.date BETWEEN $5 AND $6), 0)/60.0, 2)::float AS year_hours
       FROM employees e LEFT JOIN departments d ON d.id=e.department_id LEFT JOIN branches b ON b.id=e.branch_id
       LEFT JOIN hours h ON h.employee_id=e.id AND h.status='approved' AND h.date BETWEEN $5 AND $6
      WHERE e.id = ANY($1::int[]) AND e.active
      GROUP BY e.id, d.name, b.name ORDER BY hours DESC, e.last_name, e.first_name`, [ids, per.from, per.to, managerId, ystart, yend]) : [];
  const quarters = [1, 2, 3, 4].map(q => ({ q, hours: 0, people: 0 }));
  const orgs = [];
  if (people.length) {
    const pids = people.map(p => p.id);
    const qs = await many(`SELECT extract(quarter FROM date)::int AS q, round(sum(minutes)/60.0, 2)::float AS hours, count(DISTINCT employee_id)::int AS people
        FROM hours WHERE employee_id = ANY($1::int[]) AND status='approved' AND date BETWEEN $2 AND $3 GROUP BY 1`, [pids, ystart, yend]);
    for (const r of qs) Object.assign(quarters[r.q - 1], r);
    orgs.push(...await many(`SELECT COALESCE(n.name, h.org_name, 'Community National Bank') AS org, round(sum(h.minutes)/60.0, 2)::float AS hours, count(DISTINCT h.employee_id)::int AS people
        FROM hours h LEFT JOIN opportunities o ON o.id=h.opp_id LEFT JOIN nonprofits n ON n.id=o.nonprofit_id
       WHERE h.employee_id = ANY($1::int[]) AND h.status='approved' AND h.date BETWEEN $2 AND $3 GROUP BY 1 ORDER BY 2 DESC, 1 LIMIT 6`, [pids, per.from, per.to]));
  }
  const sum = k => Math.round(people.reduce((a, p) => a + (p[k] || 0), 0) * 100) / 100;
  const participated = people.filter(p => p.hours > 0).length;
  const totals = {
    people: people.length, direct: people.filter(p => p.direct).length, participated,
    pct: people.length ? Math.round(participated / people.length * 100) : 0,
    hours: sum('hours'), community_hours: sum('community_hours'), activities: people.reduce((a, p) => a + p.activities, 0),
    impact: Math.round(sum('community_hours') * rate), rate
  };
  return { manager: mgr, period: per, people, quarters, orgs, totals, today: today() };
}

// Supervisors: active people with at least one active report. Optionally limited to a market.
async function supervisors({ market = null } = {}) {
  return many(`SELECT e.id, e.first_name, e.last_name, COALESCE(e.officer_title, e.title) AS title, d.name AS department, m.name AS market,
      (SELECT count(*) FROM employees x WHERE x.manager_id=e.id AND x.active AND x.id<>e.id)::int AS direct
    FROM employees e JOIN markets m ON m.id=e.market_id LEFT JOIN departments d ON d.id=e.department_id
    WHERE e.active AND EXISTS (SELECT 1 FROM employees x WHERE x.manager_id=e.id AND x.active AND x.id<>e.id) ${market ? 'AND e.market_id=$1' : ''}
    ORDER BY e.last_name, e.first_name`, market ? [market] : []);
}
const isSupervisor = async id => !!(await one(`SELECT 1 FROM employees WHERE manager_id=$1 AND active AND id<>$1 LIMIT 1`, [id]));

// ---------- PDF ----------
function teamPdf(t) {
  const { NAVY, RED, INK, GRAY, LINE, SOFT, SB, n1, money, dstr } = P;
  const mname = `${t.manager.first_name} ${t.manager.last_name}`;
  const { doc, done } = P.newDoc(`Team volunteer overview: ${mname}, ${t.period.label}`);
  const W = doc.page.width, H = doc.page.height;
  const L = SB + 32, R = W - 36, CW = R - L;
  let page = 1;
  const T = t.totals;
  const side = first => P.panelFrame(doc, { first, name: mname, contLabel: `Team overview, ${t.period.label}, continued`, body: y => {
    y = P.panelStat(doc, y, n1(T.hours), `Team volunteer hours, ${t.period.label}`);
    y = P.panelStat(doc, y, `${T.participated} of ${T.people}`, 'People who volunteered');
    y = P.panelStat(doc, y, `${T.pct}%`, 'Participation');
    y = P.panelStat(doc, y, money(T.impact), 'Community impact');
    doc.fillColor('#c9cff0').font('Helvetica-Oblique').fontSize(7).text(`Community hours x $${T.rate}/hr, the Independent Sector value of volunteer time for Texas.`, 24, y - 6, { width: SB - 48 });
  } });
  const footer = () => doc.fillColor(GRAY).font('Helvetica').fontSize(7.5).text(`Approved hours in Community Connection as of ${dstr(t.today, { month: 'short', day: 'numeric', year: 'numeric' })}  ·  Internal: for ${mname} only  ·  Page ${page}`,
    L, H - 30, { width: CW, lineBreak: false });
  const newPage = () => { footer(); doc.addPage(); page++; side(false); doc.y = 40; };
  const section = s => {
    if (doc.y > H - 120) newPage();
    const y = doc.y + 6;
    doc.fillColor(NAVY).font('Helvetica-Bold').fontSize(12.5).text(s.toUpperCase(), L, y, { width: CW, characterSpacing: 0.8 });
    doc.moveTo(L, doc.y + 3).lineTo(L + 36, doc.y + 3).lineWidth(2.5).strokeColor(RED).stroke();
    doc.y += 12;
  };

  side(true);
  doc.fillColor(RED).font('Helvetica-Bold').fontSize(9).text(`TEAM VOLUNTEER OVERVIEW  ·  ${t.period.label}`, L, 40, { characterSpacing: 1.5 });
  doc.fillColor(NAVY).font('Helvetica-Bold').fontSize(24).text(`${mname}'s team`, L, doc.y + 4, { width: CW });
  const sub = [t.manager.officer_title || t.manager.title, t.manager.department, t.manager.market].filter(Boolean).join('  ·  ');
  if (sub) doc.fillColor(GRAY).font('Helvetica').fontSize(10.5).text(sub, L, doc.y + 2, { width: CW });
  const intro = T.people
    ? `${t.period.long}: ${T.participated} of the ${T.people} people who report to you${T.people > T.direct ? ' (directly or through your managers)' : ''} gave ${n1(T.hours)} volunteer hours across ${T.activities} activit${T.activities === 1 ? 'y' : 'ies'}.`
    : 'No one reports to you in Community Connection yet. Reporting lines come from the HR roster.';
  doc.fillColor(INK).font('Helvetica').fontSize(10.5).text(intro, L, doc.y + 12, { width: CW, lineGap: 2 });
  doc.y += 8;

  // Quarter bars for the year; the chosen quarter is navy, the rest light.
  section(`${t.period.year} by quarter`);
  {
    const ch = 80, top = doc.y + 14, max = Math.max(...t.quarters.map(q => q.hours), 1);
    const bw = Math.min(70, (CW - 3 * 18) / 4);
    t.quarters.forEach((q, i) => {
      const x = L + i * (bw + 18), hgt = Math.max(2, (q.hours / max) * ch);
      const on = !t.period.quarter || t.period.quarter === q.q;
      doc.rect(x, top + ch - hgt, bw, hgt).fill(on ? NAVY : '#c5cae6');
      doc.fillColor(INK).font('Helvetica-Bold').fontSize(9).text(`${n1(q.hours)} h`, x - 6, top + ch - hgt - 13, { width: bw + 12, align: 'center' });
      doc.fillColor(GRAY).font('Helvetica').fontSize(8.5).text(`Q${q.q} · ${q.people} ${q.people === 1 ? 'person' : 'people'}`, x - 10, top + ch + 5, { width: bw + 20, align: 'center' });
    });
    doc.y = top + ch + 26;
  }

  if (t.orgs.length) {
    section('Where the team served');
    const max = Math.max(...t.orgs.map(o => o.hours), 1);
    const labW = 190, barW = CW - labW - 56;
    for (const o of t.orgs) {
      const y = doc.y;
      doc.fillColor(INK).font('Helvetica').fontSize(9.5).text(o.org, L, y, { width: labW - 8, height: 12, ellipsis: true, lineBreak: false });
      doc.roundedRect(L + labW, y + 1, barW, 9, 4.5).fill(SOFT);
      doc.roundedRect(L + labW, y + 1, Math.max(9, (o.hours / max) * barW), 9, 4.5).fill(RED);
      doc.fillColor(INK).font('Helvetica-Bold').fontSize(9).text(`${n1(o.hours)} h`, L + labW + barW + 6, y, { width: 50, lineBreak: false });
      doc.y = y + 17;
    }
  }

  if (t.people.length) {
    section(`Your team, ${t.period.label}`);
    const showYear = !!t.period.quarter;
    const cols = showYear
      ? [[L, CW - 190, 'Name'], [R - 190, 62, 'Activities'], [R - 124, 62, t.period.label], [R - 62, 62, `${t.period.year} total`]]
      : [[L, CW - 128, 'Name'], [R - 128, 64, 'Activities'], [R - 64, 64, 'Hours']];
    const head = () => {
      const y = doc.y; doc.rect(L, y - 3, CW, 16).fill(SOFT);
      cols.forEach(([x, w, s], i) => doc.fillColor(GRAY).font('Helvetica-Bold').fontSize(8).text(s.toUpperCase(), x + 3, y + 1, { width: w - 6, align: i ? 'right' : 'left', lineBreak: false }));
      doc.y = y + 17;
    };
    head();
    for (const p of t.people) {
      if (doc.y > H - 60) { newPage(); section(`Your team, ${t.period.label}, continued`); head(); }
      const y = doc.y;
      const who = `${p.first_name} ${p.last_name}`, info = [p.title, p.branch || p.department].filter(Boolean).join(', ');
      doc.fillColor(INK).font('Helvetica-Bold').fontSize(8.5).text(who, cols[0][0] + 3, y, { width: cols[0][1] - 6, height: 11, ellipsis: true, lineBreak: false, continued: !!info });
      if (info) doc.fillColor(GRAY).font('Helvetica').text('  ·  ' + info, { lineBreak: false });
      const vals = showYear ? [String(p.activities), n1(p.hours), n1(p.year_hours)] : [String(p.activities), n1(p.hours)];
      vals.forEach((v, i) => doc.fillColor(p.hours > 0 || i === vals.length - 1 ? INK : GRAY).font(i === vals.length - 1 ? 'Helvetica-Bold' : 'Helvetica').fontSize(8.5)
        .text(v, cols[i + 1][0] + 3, y, { width: cols[i + 1][1] - 6, align: 'right', lineBreak: false }));
      doc.moveTo(L, y + 13).lineTo(R, y + 13).lineWidth(0.5).strokeColor(LINE).stroke();
      doc.y = y + 16;
    }
    doc.fillColor(GRAY).font('Helvetica-Oblique').fontSize(8).text('A great time to thank the people on this list. Approved hours only; hours waiting for approval show up once approved.', L, Math.min(doc.y + 4, H - 46), { width: CW });
  }
  footer();
  doc.end();
  return done;
}

module.exports = { period, teamData, teamPdf, supervisors, isSupervisor };
