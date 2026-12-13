'use strict';
// Volunteer résumé (Eddie, Dec 13 2026): the on-screen list stays, plus a polished one- to two-page PDF on CNB
// letterhead that shows the person's service visually: hours by year, where they serve, board seats, milestones.
// Only approved hours count. Impact $ = community hours x the Independent Sector Texas rate (setting impact_rate).
// Brand: navy panel with the white CNB logo exactly as supplied (never rotated, flipped or circled), Texas Tech red accents.
const fs = require('fs');
const path = require('path');
const PDFDocument = require('pdfkit');
const { one, many, setting } = require('./db');
const { today } = require('./util');

const NAVY = '#26337a', RED = '#cc0000', INK = '#1f2933', GRAY = '#5f6b7a', LINE = '#dde1e6', SOFT = '#f3f4f6';
const ASSET = f => path.join(__dirname, 'assets', 'resume', f);
const MILESTONES = [10, 25, 50, 100, 250, 500];

async function resumeData(employeeId) {
  const me = await one(
    `SELECT e.first_name, e.last_name, e.title, e.officer_title, e.hire_date, m.name AS market, b.name AS branch, d.name AS department
       FROM employees e JOIN markets m ON m.id=e.market_id LEFT JOIN branches b ON b.id=e.branch_id LEFT JOIN departments d ON d.id=e.department_id
      WHERE e.id=$1`, [employeeId]);
  const rate = Number(await setting('impact_rate', 34.99));
  const years = await many(
    `SELECT extract(year FROM date)::int AS year, round(sum(minutes)/60.0, 2)::float AS hours, count(*)::int AS entries,
            round((sum(minutes) FILTER (WHERE otype='community'))/60.0, 2)::float AS community_hours
       FROM hours WHERE employee_id=$1 AND status='approved' GROUP BY 1 ORDER BY 1 DESC`, [employeeId]);
  const activity = await many(
    `SELECT h.date, round(h.minutes/60.0, 2)::float AS hours, COALESCE(o.title, h.org_name) AS what, COALESCE(n.name, h.org_name) AS org, h.otype
       FROM hours h LEFT JOIN opportunities o ON o.id=h.opp_id LEFT JOIN nonprofits n ON n.id=o.nonprofit_id
      WHERE h.employee_id=$1 AND h.status='approved' ORDER BY h.date DESC LIMIT 500`, [employeeId]);
  const orgs = await many(
    `SELECT COALESCE(n.name, h.org_name, 'Community National Bank') AS org, round(sum(h.minutes)/60.0, 2)::float AS hours, count(*)::int AS times
       FROM hours h LEFT JOIN opportunities o ON o.id=h.opp_id LEFT JOIN nonprofits n ON n.id=o.nonprofit_id
      WHERE h.employee_id=$1 AND h.status='approved' GROUP BY 1 ORDER BY 2 DESC, 1`, [employeeId]);
  const seats = await many(
    `SELECT org_name, title, is_current, start_date, end_date FROM board_seats WHERE employee_id=$1 AND status='approved' ORDER BY is_current DESC, start_date DESC`, [employeeId]);
  const board = await one(`SELECT COALESCE(round(sum(minutes)/60.0, 2), 0)::float AS hours FROM board_hours WHERE employee_id=$1 AND status='approved'`, [employeeId]).catch(() => ({ hours: 0 }));
  // Friends and family brought to volunteer events (kiosk check-ins and imported history). Shown only when there are some.
  const guests = await one(`SELECT count(DISTINCT guest_code)::int AS people, count(*)::int AS visits,
      COALESCE(round(sum(minutes) FILTER (WHERE otype <> 'other')/60.0, 2), 0)::float AS hours
      FROM guest_hours WHERE $1 = ANY(host_ids)`, [employeeId]).catch(() => ({ people: 0, visits: 0, hours: 0 }));
  const total = years.reduce((a, y) => a + y.hours, 0);
  const comm = years.reduce((a, y) => a + (y.community_hours || 0), 0);
  const hours = Math.round(total * 100) / 100;
  return {
    me, years, activity, seats, orgs: orgs.slice(0, 8),
    totals: { hours, events: activity.length, orgs: orgs.length, impact: Math.round(comm * rate), rate, board: board.hours },
    guests: guests && guests.people ? guests : null,
    milestones: MILESTONES.filter(m => hours >= m), next: MILESTONES.find(m => hours < m) || null,
    today: today()
  };
}

// ---------- PDF ----------
const n1 = v => (Math.round(Number(v) * 10) / 10).toLocaleString('en-US');
const money = v => '$' + Math.round(Number(v)).toLocaleString('en-US');
const dstr = (v, o) => new Date(String(v instanceof Date ? v.toISOString() : v).slice(0, 10) + 'T12:00:00Z').toLocaleDateString('en-US', { timeZone: 'UTC', ...o });
const since = d => dstr(d, { month: 'long', year: 'numeric' });

// Shared letterhead pieces (résumé and the supervisor team overview use the same look).
const SB = 188;                     // navy side panel width
function newDoc(title) {
  const doc = new PDFDocument({ size: 'LETTER', margin: 0, info: { Title: title, Author: 'Community National Bank · Community Connection' } });
  const chunks = []; doc.on('data', c => chunks.push(c));
  const done = new Promise(res => doc.on('end', () => res(Buffer.concat(chunks))));
  return { doc, done };
}
// Navy side panel with the white CNB logo. body(y) draws the first page's stats; later pages show name + label.
// Brand: the swoosh is never floating. It sits on the bottom edge of the page, right behind #WeAreCommunity.
function panelFrame(doc, { first, name, contLabel, body }) {
  const H = doc.page.height;
  doc.rect(0, 0, SB, H).fill(NAVY);
  doc.save().rect(0, 0, SB, H).clip();
  try {
    const w = SB + 260, h = w * (375 / 800);   // swoosh.png is 800 x 375
    doc.opacity(0.35).image(ASSET('swoosh.png'), -150, H - h + 1, { width: w });
  } catch { /* optional art */ }
  doc.restore().opacity(1);
  try { doc.image(ASSET('logo-white.png'), 24, 30, { width: SB - 48 }); } catch { doc.fillColor('#fff').font('Helvetica-Bold').fontSize(22).text('CNB', 24, 34); }
  let y = 30 + (SB - 48) * (384 / 900) + 8;
  doc.fillColor('#ffffff').font('Helvetica').fontSize(7.5).text('COMMUNITY NATIONAL BANK', 20, y, { width: SB - 40, align: 'center', characterSpacing: 0.9 });
  y = doc.y + 22;
  if (!first) {
    doc.fillColor('#fff').font('Helvetica-Bold').fontSize(13).text(name, 24, y, { width: SB - 48 });
    doc.fillColor('#c9cff0').font('Helvetica').fontSize(9).text(contLabel, 24, doc.y + 2, { width: SB - 48 });
  } else {
    doc.moveTo(24, y - 10).lineTo(SB - 24, y - 10).lineWidth(2).strokeColor(RED).stroke();
    body(y);
  }
  doc.fillColor('#ffffff').font('Helvetica-BoldOblique').fontSize(15).text('#WeAre', 24, H - 52, { continued: true }).fillColor('#ff4d4d').text('Community');
}
// One big number with a small label under it, in the side panel. Returns the next y.
function panelStat(doc, y, big, label) {
  doc.fillColor('#fff').font('Helvetica-Bold').fontSize(24).text(big, 24, y, { width: SB - 48 });
  doc.fillColor('#c9cff0').font('Helvetica').fontSize(8.5).text(label.toUpperCase(), 24, doc.y, { width: SB - 48, characterSpacing: 0.6 });
  return doc.y + 12;
}

function resumePdf(r) {
  const { doc, done } = newDoc(`Volunteer Résumé: ${r.me.first_name} ${r.me.last_name}`);
  drawResume(doc, r);
  doc.end();
  return done;
}
// Many résumés in one PDF (for printing and handing out). Each person starts on a new page.
function resumesPdf(list) {
  const { doc, done } = newDoc('CNB Volunteer Résumés');
  list.forEach((r, i) => { if (i) doc.addPage(); drawResume(doc, r); });
  doc.end();
  return done;
}

function drawResume(doc, r) {
  const W = doc.page.width, H = doc.page.height;
  const L = SB + 32, R = W - 36, CW = R - L;
  const name = `${r.me.first_name} ${r.me.last_name}`;
  const role = r.me.officer_title || r.me.title;
  let page = 1;

  function sidePanel(first) {
    panelFrame(doc, { first, name, contLabel: 'Volunteer résumé, continued', body: y => {
      const stat = (big, label) => { y = panelStat(doc, y, big, label); };
      stat(n1(r.totals.hours), 'Volunteer hours');
      stat(String(r.totals.events), 'Activities');
      stat(String(r.totals.orgs), r.totals.orgs === 1 ? 'Organization served' : 'Organizations served');
      stat(money(r.totals.impact), 'Community impact');
      doc.fillColor('#c9cff0').font('Helvetica-Oblique').fontSize(7).text(`Community hours x $${r.totals.rate}/hr, the Independent Sector value of volunteer time for Texas.`, 24, y - 6, { width: SB - 48 });
      y = doc.y + 14;
      if (r.totals.board) stat(n1(r.totals.board), 'Board service hours');
      if (r.guests) { stat(String(r.guests.people), r.guests.people === 1 ? 'Guest brought to volunteer' : 'Guests brought to volunteer'); if (r.guests.hours) stat(n1(r.guests.hours), 'Hours given by their guests'); }
      if (r.milestones.length) {
        doc.fillColor('#fff').font('Helvetica-Bold').fontSize(9).text('MILESTONES', 24, y, { width: SB - 48, characterSpacing: 0.8 });
        y = doc.y + 6;
        let x = 24;
        for (const m of r.milestones) {
          const t = `${m}+ hrs`; doc.font('Helvetica-Bold').fontSize(8.5);
          const w = doc.widthOfString(t) + 14;
          if (x + w > SB - 20) { x = 24; y += 20; }
          doc.roundedRect(x, y, w, 16, 8).fill('#ffffff');
          doc.fillColor(NAVY).text(t, x + 7, y + 4, { lineBreak: false });
          x += w + 6;
        }
        y += 26;
        if (r.next) doc.fillColor('#c9cff0').font('Helvetica').fontSize(8).text(`${n1(r.next - r.totals.hours)} hours to the ${r.next}-hour milestone.`, 24, y, { width: SB - 48 });
      }
    } });
  }
  function footer() {
    doc.fillColor(GRAY).font('Helvetica').fontSize(7.5).text(`Approved hours in Community Connection as of ${dstr(r.today, { month: 'short', day: 'numeric', year: 'numeric' })}  ·  Page ${page}`,
      L, H - 30, { width: CW, lineBreak: false });
  }
  function section(t) {
    if (doc.y > H - 120) newPage();
    const y = doc.y + 6;
    doc.fillColor(NAVY).font('Helvetica-Bold').fontSize(12.5).text(t.toUpperCase(), L, y, { width: CW, characterSpacing: 0.8 });
    doc.moveTo(L, doc.y + 3).lineTo(L + 36, doc.y + 3).lineWidth(2.5).strokeColor(RED).stroke();
    doc.y += 12;
  }
  function newPage() {
    footer(); doc.addPage(); page++;
    sidePanel(false); doc.y = 40;
  }

  // ---- page 1 header ----
  sidePanel(true);
  doc.fillColor(RED).font('Helvetica-Bold').fontSize(9).text('VOLUNTEER RÉSUMÉ', L, 40, { characterSpacing: 1.5 });
  doc.fillColor(NAVY).font('Helvetica-Bold').fontSize(28).text(name, L, doc.y + 4, { width: CW });
  const sub = [role, r.me.department, r.me.branch, r.me.market].filter(Boolean).join('  ·  ');
  if (sub) doc.fillColor(GRAY).font('Helvetica').fontSize(10.5).text(sub, L, doc.y + 2, { width: CW });
  const firstYear = r.years.length ? r.years[r.years.length - 1].year : null;
  const intro = r.totals.hours
    ? `${r.me.first_name} has given ${n1(r.totals.hours)} volunteer hours${r.totals.orgs ? ` to ${r.totals.orgs} organization${r.totals.orgs === 1 ? '' : 's'}` : ''}${firstYear ? ` since ${firstYear}` : ''} as part of Community National Bank's commitment to the communities we serve.${r.me.hire_date ? ` CNB team member since ${since(r.me.hire_date)}.` : ''}`
    : `${r.me.first_name}'s volunteer story starts here. Approved hours appear on this résumé automatically.`;
  doc.fillColor(INK).font('Helvetica').fontSize(10.5).text(intro, L, doc.y + 12, { width: CW, lineGap: 2 });
  doc.y += 8;

  // ---- hours by year (bar chart) ----
  const yrs = [...r.years].reverse().slice(-6);
  if (yrs.length) {
    section('Hours by year');
    const ch = 96, top = doc.y + 4, max = Math.max(...yrs.map(y => y.hours), 1);
    const bw = Math.min(56, (CW - (yrs.length - 1) * 14) / yrs.length);
    yrs.forEach((y, i) => {
      const x = L + i * (bw + 14), hgt = Math.max(2, (y.hours / max) * ch);
      const comm = Math.min(y.community_hours || 0, y.hours), ch2 = (comm / max) * ch;
      doc.rect(x, top + ch - hgt, bw, hgt).fill('#9aa3d6');
      if (ch2 > 0) doc.rect(x, top + ch - ch2, bw, ch2).fill(NAVY);
      doc.fillColor(INK).font('Helvetica-Bold').fontSize(9).text(n1(y.hours), x - 6, top + ch - hgt - 13, { width: bw + 12, align: 'center' });
      doc.fillColor(GRAY).font('Helvetica').fontSize(9).text(String(y.year), x - 6, top + ch + 5, { width: bw + 12, align: 'center' });
    });
    const ly = top + ch + 22;
    doc.rect(L, ly + 1, 8, 8).fill(NAVY); doc.fillColor(GRAY).fontSize(8).text('Community nonprofits', L + 12, ly, { lineBreak: false });
    doc.rect(L + 120, ly + 1, 8, 8).fill('#9aa3d6'); doc.fillColor(GRAY).text('CNB events', L + 132, ly, { lineBreak: false });
    doc.y = ly + 18;
  }

  // ---- where I serve (horizontal bars) ----
  if (r.orgs.length) {
    section('Where I serve');
    const max = Math.max(...r.orgs.map(o => o.hours), 1);
    const labW = 190, barW = CW - labW - 56;
    for (const o of r.orgs.slice(0, 6)) {
      const y = doc.y;
      doc.fillColor(INK).font('Helvetica').fontSize(9.5).text(o.org, L, y, { width: labW - 8, height: 12, ellipsis: true, lineBreak: false });
      doc.roundedRect(L + labW, y + 1, barW, 9, 4.5).fill(SOFT);
      doc.roundedRect(L + labW, y + 1, Math.max(9, (o.hours / max) * barW), 9, 4.5).fill(RED);
      doc.fillColor(INK).font('Helvetica-Bold').fontSize(9).text(`${n1(o.hours)} h`, L + labW + barW + 6, y, { width: 50, lineBreak: false });
      doc.y = y + 17;
    }
    if (r.totals.orgs > 6) doc.fillColor(GRAY).font('Helvetica').fontSize(8).text(`Plus ${r.totals.orgs - 6} more.`, L, doc.y, { width: CW });
  }

  // ---- board and committee service ----
  if (r.seats.length) {
    section('Board and committee service');
    for (const s of r.seats) {
      if (doc.y > H - 70) newPage();
      const y = doc.y;
      doc.circle(L + 4, y + 6, 3).fill(RED);
      doc.fillColor(INK).font('Helvetica-Bold').fontSize(10).text(`${s.title}, ${s.org_name}`, L + 14, y, { width: CW - 130 });
      const yb = doc.y;
      doc.fillColor(GRAY).font('Helvetica').fontSize(9).text(`${dstr(s.start_date, { month: 'short', year: 'numeric' })} – ${s.is_current ? 'present' : dstr(s.end_date, { month: 'short', year: 'numeric' })}`, R - 116, y + 1, { width: 116, align: 'right' });
      doc.y = Math.max(yb, doc.y) + 5;
    }
  }

  // ---- volunteer history ----
  if (r.activity.length) {
    section(page === 1 && r.activity.length > 12 ? 'Recent volunteer service' : 'Volunteer service');
    const cols = [[L, 70, 'Date'], [L + 72, CW - 72 - 48, 'Service'], [R - 44, 44, 'Hours']];
    const head = () => {
      const y = doc.y; doc.rect(L, y - 3, CW, 16).fill(SOFT);
      cols.forEach(([x, w, t], i) => doc.fillColor(GRAY).font('Helvetica-Bold').fontSize(8).text(t.toUpperCase(), x + 3, y + 1, { width: w - 6, align: i === 2 ? 'right' : 'left', lineBreak: false }));
      doc.y = y + 17;
    };
    head();
    // Fit on two pages: page 1 takes what fits, page 2 holds up to ~40 more rows.
    const limit = Math.min(r.activity.length, 60);
    let shown = 0;
    for (let i = 0; i < limit; i++, shown++) {
      if (doc.y > H - 66) { if (page >= 2) break; newPage(); section('Volunteer service, continued'); head(); }
      const a = r.activity[i]; const y = doc.y;
      const what = a.what || 'Volunteering', org = a.org || 'Community National Bank';
      doc.fillColor(GRAY).font('Helvetica').fontSize(8.5).text(dstr(a.date, { month: 'short', day: 'numeric', year: 'numeric' }), cols[0][0] + 3, y, { width: cols[0][1] - 6, lineBreak: false });
      doc.fillColor(INK).font('Helvetica-Bold').fontSize(8.5).text(what, cols[1][0] + 3, y, { width: cols[1][1] - 6, height: 11, ellipsis: true, lineBreak: false, continued: org.toLowerCase() !== what.toLowerCase() });
      if (org.toLowerCase() !== what.toLowerCase()) doc.fillColor(GRAY).font('Helvetica').text('  ·  ' + org, { lineBreak: false });
      doc.fillColor(INK).font('Helvetica').fontSize(8.5).text(n1(a.hours), cols[2][0] + 3, y, { width: cols[2][1] - 6, align: 'right', lineBreak: false });
      doc.moveTo(L, y + 13).lineTo(R, y + 13).lineWidth(0.5).strokeColor(LINE).stroke();
      doc.y = y + 16;
    }
    if (r.activity.length > shown) doc.fillColor(GRAY).font('Helvetica-Oblique').fontSize(8).text(`Most recent entries shown. The full history is in Community Connection under My activity.`, L, Math.min(doc.y + 2, H - 46), { width: CW });
  }
  footer();
}

module.exports = { resumeData, resumePdf, resumesPdf, MILESTONES,
  // shared letterhead pieces for the team overview (src/team-report.js)
  newDoc, panelFrame, panelStat, SB, NAVY, RED, INK, GRAY, LINE, SOFT, n1, money, dstr };
