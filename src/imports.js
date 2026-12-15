'use strict';
// Real-data import tools for administrators: employee roster, past events and volunteer hours.
// Every import is checked first (nothing saved), then committed in one transaction. Re-importing the same
// file changes nothing. History imports are logged as batches and can be undone.
//
// Volunteer rules (Eddie Montoya, Nov 16 2026):
//  - Only volunteer events count as hours. In Galaxy exports these are the entries named "Nonprofit | Event".
//    Off the Clock, ticketed events and sponsorships never count.
//  - Only people with an @cnbtx.com email are CNB employees. Anyone else (Gmail, Yahoo, shared or duplicate
//    emails) is "Friends and family": kept as an anonymous guest record, never as a person, and no name is stored.
const crypto = require('crypto');
const { Bad, parseCsv } = require('./util');
const { readXlsx } = require('./xlsx');
const pii = require('./pii');
const Pts = require('./points');
const { normFloor } = require('./floors');

const EMPLOYEE_DOMAIN = '@cnbtx.com';
const MAX_ROWS = 20000;

// ---------- reading files ----------
// body.file = { name, data (base64) } for .xlsx or .csv; body.csv = text (older clients).
function readTable(body) {
  const f = body && body.file;
  let rows;
  if (f && f.data) {
    const buf = Buffer.from(String(f.data), 'base64');
    if (buf.length > 8 * 1024 * 1024) throw new Bad('That file is over 8 MB. Split it into smaller files.');
    const name = String(f.name || '').toLowerCase();
    if (name.endsWith('.xlsx') || buf.subarray(0, 2).toString() === 'PK') rows = readXlsx(buf);
    else if (name.endsWith('.xls')) throw new Bad('Old .xls files are not supported. In Excel, use File > Save As > Excel Workbook (.xlsx) or CSV.');
    else rows = parseCsv(buf.toString('utf8'));
  } else rows = parseCsv(String((body && body.csv) || ''));
  if (rows.length < 2) throw new Bad('The file needs a header row and at least one data row.');
  if (rows.length > MAX_ROWS + 1) throw new Bad(`That file is too large (${MAX_ROWS.toLocaleString('en-US')} rows max). Split it into smaller files.`);
  return rows;
}

// Column names people actually use in HR and Galaxy exports, mapped to ours.
const ALIASES = {
  emp_no: ['emp_no', 'employee_no', 'employee_number', 'employee_id', 'emp_id', 'empid', 'id_number', 'associate_id', 'file_number', 'employee'],
  first_name: ['first_name', 'first', 'firstname', 'given_name', 'legal_first_name', 'preferred_first_name'],
  last_name: ['last_name', 'last', 'lastname', 'surname', 'family_name'],
  name: ['name', 'full_name', 'employee_name', 'volunteer', 'volunteer_name', 'user'],
  work_email: ['work_email', 'email', 'email_address', 'e_mail', 'business_email', 'cnb_email', 'user_email'],
  market: ['market', 'region'],
  branch: ['branch', 'location', 'office', 'branch_name', 'work_location'],
  department: ['department', 'dept', 'department_name', 'depatment', 'departament'],
  title: ['title', 'job_title', 'position', 'officer_title'],
  officer: ['officer', 'is_officer', 'officer_yes_no'],
  officer_title: ['officer_title', 'officertitle', 'officer_level', 'officer_rank'],
  hire_date: ['hire_date', 'start_date', 'date_of_hire', 'original_hire_date'],
  active: ['active', 'status', 'employment_status', 'is_active'],
  manager: ['manager', 'manager_name', 'supervisor', 'reports_to', 'supervisor_primary', 'primary_supervisor', 'supervisor_name', 'supervisor_primary_name'],
  manager_email: ['manager_email', 'supervisor_email', 'manager_work_email', 'supervisor_work_email'],
  floor: ['floor', 'headquarterfloor', 'headquarter_floor', 'headquarters_floor', 'hq_floor', 'floor_number', 'floor_no'],
  manager_emp_no: ['manager_emp_no', 'manager_id', 'manager_employee_number', 'manager_number', 'supervisor_emp_no', 'supervisor_id', 'reports_to_id'],
  is_manager: ['is_manager', 'people_manager', 'manager_flag', 'supervisor_flag', 'is_supervisor', 'has_direct_reports'],
  parent_department: ['parent_department', 'division', 'department_group', 'parent_dept'],
  culture_committee: ['culture_committee', 'committee', 'culture_committee_member', 'culture'],
  previous_id: ['previous_id', 'old_id', 'galaxy_id', 'old_emp_no', 'previous_emp_no'],
  // history
  record_id: ['record_id', 'import_id', 'id', 'row_id', 'entry_id'],
  date: ['date', 'event_date', 'shift_date', 'date_of_service', 'activity_date'],
  event: ['event', 'event_name', 'opportunity', 'need', 'need_title', 'activity', 'shift'],
  organization: ['organization', 'nonprofit', 'agency', 'agency_name', 'organization_name', 'charity'],
  type: ['type', 'event_type', 'category', 'kind'],
  hours: ['hours', 'hours_served', 'volunteer_hours', 'total_hours', 'duration_hours'],
  brought_by: ['brought_by', 'guest_of', 'host', 'host_email', 'host_emp_no', 'team_captain'],
  start_time: ['start_time', 'start'],
  end_time: ['end_time', 'end']
};
const norm = h => String(h || '').trim().toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '');
function columns(headRow, wanted) {
  const head = headRow.map(norm);
  const at = {};
  for (const k of wanted) {
    const i = head.findIndex(h => (ALIASES[k] || [k]).includes(h));
    if (i >= 0) at[k] = i;
  }
  // Columns in the file that nothing reads (shown in the preview so nobody assumes they were loaded).
  const used = new Set(Object.values(at));
  Object.defineProperty(at, 'ignored', { value: headRow.map((h, i) => (used.has(i) || !String(h || '').trim() ? null : String(h).trim())).filter(Boolean) });
  return at;
}
const getter = (at, row) => k => (at[k] === undefined ? '' : String(row[at[k]] ?? '').trim());

// ---------- value parsing ----------
function normDate(v) {
  const s = String(v || '').trim();
  if (!s) return null;
  let m;
  if ((m = /^(\d{4})-(\d{1,2})-(\d{1,2})(?:[T\s].*)?$/.exec(s))) return valid(+m[1], +m[2], +m[3]);
  if ((m = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2}|\d{4})(?:\s.*)?$/.exec(s))) {
    const y = m[3].length === 2 ? 2000 + Number(m[3]) : Number(m[3]);
    return valid(y, +m[1], +m[2]);
  }
  if (/^\d{5}(\.\d+)?$/.test(s)) { // Excel serial date that came through as a number
    const d = new Date(Math.round((Number(s) - 25569) * 86400000));
    return d.toISOString().slice(0, 10);
  }
  return undefined;
  function valid(y, mo, d) {
    const dt = new Date(Date.UTC(y, mo - 1, d));
    if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== mo - 1 || dt.getUTCDate() !== d || y < 1950 || y > 2100) return undefined;
    return dt.toISOString().slice(0, 10);
  }
}
function normTime(v) {
  const s = String(v || '').trim().toLowerCase();
  if (!s) return null;
  const m = /^(\d{1,2})(?::(\d{2}))?(?::\d{2})?\s*(am|pm|a|p)?$/.exec(s);
  if (!m) return undefined;
  let h = Number(m[1]); const mi = Number(m[2] || 0);
  if (m[3]) { if (h < 1 || h > 12) return undefined; h = (h % 12) + (m[3][0] === 'p' ? 12 : 0); }
  if (h > 23 || mi > 59) return undefined;
  return `${String(h).padStart(2, '0')}:${String(mi).padStart(2, '0')}`;
}
// "1.5", "1:30", "90 min"
function normHours(v) {
  const s = String(v || '').trim().toLowerCase();
  if (!s) return undefined;
  let m;
  if ((m = /^(\d+):([0-5]\d)$/.exec(s))) return Number(m[1]) + Number(m[2]) / 60;
  if ((m = /^(\d+(?:\.\d+)?)\s*(m|min|mins|minutes)$/.exec(s))) return Number(m[1]) / 60;
  if ((m = /^(\d+(?:\.\d+)?)\s*(h|hr|hrs|hours)?$/.exec(s))) return Number(m[1]);
  return undefined;
}
const yes = v => ['y', 'yes', 'true', '1', 'x', 'officer', 'member', 'manager', 'supervisor'].includes(String(v || '').trim().toLowerCase());
const no = v => ['n', 'no', 'false', '0', 'inactive', 'terminated', 'termed', 'separated', 'retired', 'former', 'leave'].includes(String(v || '').trim().toLowerCase());
// Work email rule: one well-formed address at exactly @cnbtx.com (no subdomains, no look-alikes).
const isEmployeeEmail = e => /^[a-z0-9][a-z0-9._%+'-]{0,63}@cnbtx\.com$/.test(String(e || '').trim().toLowerCase());
const sha = (...parts) => crypto.createHash('sha256').update(parts.join('\u0001')).digest('hex');
const nameKey = (f, l) => `${String(f || '').trim().toLowerCase().replace(/\s+/g, ' ')}|${String(l || '').trim().toLowerCase().replace(/\s+/g, ' ')}`;
function splitName(full) {
  const s = String(full || '').trim().replace(/\s+/g, ' ');
  if (!s) return ['', ''];
  if (s.includes(',')) { const [l, f] = s.split(',').map(x => x.trim()); return [f, l]; }
  const parts = s.split(' ');
  return [parts.slice(0, -1).join(' ') || parts[0], parts.length > 1 ? parts[parts.length - 1] : ''];
}

// Branch to market (Eddie, Nov 15 2026). Used when a roster row has a branch but no market.
const BRANCH_MARKET = { 'milwaukee': 'Lubbock', 'lubbock hq': 'Lubbock', 'dallas hq': 'Dallas', 'fort worth hq': 'Dallas' };
// HR spellings of branch names, mapped to the app's branch list (Eddie, Nov 15 2026).
const BRANCH_NAMES = { 'odessa': 'Odessa HQ', 'dallas': 'Dallas HQ', 'fort worth': 'Fort Worth HQ', 'lubbock': 'Lubbock HQ', 'midland dr': 'Midland Drive',
  'midland dr.': 'Midland Drive', 'florida ave': 'Florida', 'remote - work from home': 'Remote', 'work from home': 'Remote', 'remote work': 'Remote' };
function branchName(v) {
  const s = String(v || '').replace(/\s+/g, ' ').trim();
  if (!s) return null;
  return BRANCH_NAMES[s.toLowerCase()] || s;
}
// "AGUERO" -> "Aguero", "MCDONALD" -> "McDonald", "O'NEIL-SMITH" -> "O'Neil-Smith". Mixed-case names are left alone.
function properCase(v) {
  const s = String(v || '').trim();
  if (!s || s !== s.toUpperCase() || !/[A-Z]/.test(s)) return s;
  return s.toLowerCase().replace(/(^|[\s\-'’.])([a-z])/g, (m, a, b) => a + b.toUpperCase()).replace(/\bMc([a-z])/g, (m, b) => 'Mc' + b.toUpperCase())
    .replace(/\b(Ii|Iii|Iv|Vi|Vii)\b/g, m => m.toUpperCase());
}
const OFFICER_TITLES = { bo: 'Banking officer', 'bank officer': 'Banking officer', 'banking officer': 'Banking officer' };
const NOT_OFFICER = ['', 'none', 'n/a', 'na', 'no', 'non-officer', 'non officer', 'nonofficer', '-'];

// ================= Roster =================
const ROSTER_COLS = ['emp_no', 'first_name', 'last_name', 'name', 'work_email', 'market', 'branch', 'department', 'title', 'officer', 'officer_title', 'hire_date',
  'active', 'manager', 'manager_emp_no', 'is_manager', 'parent_department', 'culture_committee', 'previous_id', 'floor'];

async function previewRoster(c, body) {
  const rows = readTable(body);
  const at = columns(rows[0], ROSTER_COLS);
  const missing = [];
  // Employee number, or work email when the HR export has no numbers.
  if (at.emp_no === undefined && at.work_email === undefined) missing.push('emp_no (employee number) or work_email');
  if (at.first_name === undefined && at.name === undefined) missing.push('first_name');
  if (at.last_name === undefined && at.name === undefined) missing.push('last_name');
  if (missing.length) throw new Bad(`Missing column(s): ${missing.join(', ')}. Download the template to see the expected columns.`);
  const markets = Object.fromEntries((await c.query('SELECT id, name FROM markets')).rows.map(m => [m.name.toLowerCase(), m]));
  const branches = Object.fromEntries((await c.query('SELECT b.name, m.name AS market FROM branches b JOIN markets m ON m.id=b.market_id')).rows.map(b => [b.name.toLowerCase(), b]));
  const existing = new Map((await c.query('SELECT e.id, e.emp_no, e.first_name, e.last_name, e.work_email_hash AS email, m.name AS market, e.active, (SELECT count(*)::int FROM hours h WHERE h.employee_id=e.id) AS nh FROM employees e JOIN markets m ON m.id=e.market_id')).rows.map(e => [e.emp_no, e]));
  // Work emails are matched by keyed hash (src/pii.js), never decrypted.
  const byEmailHash = new Map([...existing.values()].filter(e => e.email).map(e => [e.email, e]));
  const byEmail = { has: em => byEmailHash.has(pii.emailHash(em)), get: em => byEmailHash.get(pii.emailHash(em)) };
  const aliases = new Map((await c.query('SELECT alias, employee_id FROM emp_aliases')).rows.map(a => [a.alias, a.employee_id]));
  // Galaxy placeholder people (G-...) by name, so the HR roster can take them over and keep their history.
  // Galaxy often has two records for one person (a current sign-up and an older one holding past hours):
  // the HR row links to the active one (then the one with more hours) and the others are merged into it.
  const placeholders = new Map();
  for (const e of existing.values()) {
    if (!/^G-/.test(e.emp_no)) continue;
    const k = nameKey(e.first_name, e.last_name);
    if (!placeholders.has(k)) placeholders.set(k, []);
    placeholders.get(k).push(e);
  }
  for (const list of placeholders.values()) list.sort((a, b) => (b.active - a.active) || (b.nh - a.nh) || a.id - b.id);
  const errors = []; const warnings = []; const recs = []; const seen = new Set(); const seenEmail = new Set(); const linked = new Set();
  rows.slice(1).forEach((r0, i) => {
    const g = getter(at, r0); const line = i + 2;
    let first = g('first_name'), last = g('last_name');
    if ((!first || !last) && g('name')) [first, last] = splitName(g('name'));
    first = properCase(first); last = properCase(last);
    const email0 = g('work_email').toLowerCase() || null;
    const ot = g('officer_title');
    const officerTitle = NOT_OFFICER.includes(ot.toLowerCase()) ? null : (OFFICER_TITLES[ot.toLowerCase()] || ot);
    // No employee number: use the person already in the app with this work email, else a stable ID from the email.
    let empNo = g('emp_no').replace(/\.0$/, '');
    if (!empNo && email0) empNo = byEmail.has(email0) ? byEmail.get(email0).emp_no : 'W-' + email0.split('@')[0].toUpperCase().replace(/[^A-Z0-9._-]/g, '');
    const rec = {
      line, emp_no: empNo, first_name: first, last_name: last, work_email: email0,
      branch: branchName(g('branch')), department: g('department') || null, title: g('title') || null, manager: g('manager') || null,
      manager_emp_no: at.manager_emp_no !== undefined ? (g('manager_emp_no').replace(/\.0$/, '') || null) : undefined,
      parent_department: at.parent_department !== undefined ? (g('parent_department') || null) : undefined,
      is_manager: at.is_manager !== undefined ? yes(g('is_manager')) : undefined,
      floor: at.floor !== undefined ? normFloor(g('floor')) : undefined,
      officer: at.officer !== undefined ? yes(g('officer')) : at.officer_title !== undefined ? !!officerTitle : null,
      officer_title: at.officer_title !== undefined ? officerTitle : undefined,
      culture_committee: at.culture_committee !== undefined ? yes(g('culture_committee')) : null,
      active: at.active !== undefined ? !no(g('active')) : true, previous_id: g('previous_id') || null
    };
    const err = msg => errors.push({ line, emp_no: rec.emp_no, name: `${first} ${last}`.trim(), problem: msg });
    if (!rec.emp_no) return err('Employee number (or work email) is missing.');
    if (!first || !last) return err('First and last name are required.');
    if (rec.emp_no.length > 40 || first.length > 60 || last.length > 60) return err('A value is too long.');
    if (seen.has(rec.emp_no)) return err(`Employee number ${rec.emp_no} appears more than once in the file.`);
    seen.add(rec.emp_no);
    if (rec.work_email) {
      if (!isEmployeeEmail(rec.work_email)) return err(`Work email must end in ${EMPLOYEE_DOMAIN} (got ${rec.work_email}). Leave it blank if the person has none.`);
      if (seenEmail.has(rec.work_email)) return err(`Work email ${rec.work_email} appears more than once in the file.`);
      seenEmail.add(rec.work_email);
    }
    // Existing person by employee number (or an earlier number), then work email, else a Galaxy placeholder to take over.
    const ex = existing.get(rec.emp_no);
    let match = ex || null;
    if (ex) rec.action = 'update';
    else if (aliases.has(rec.emp_no)) { rec.action = 'update'; rec.alias_of = aliases.get(rec.emp_no); }
    else {
      let link = null;
      if (rec.work_email && byEmail.has(rec.work_email)) link = byEmail.get(rec.work_email);
      else if (rec.previous_id && existing.get(rec.previous_id)) link = existing.get(rec.previous_id);
      else if (!rec.previous_id) {
        const list = placeholders.get(nameKey(first, last));
        if (list && list.length) {
          link = list[0];
          if (list.length > 1) { rec.merge = list.slice(1).map(x => ({ id: x.id, emp_no: x.emp_no })); }
        }
      } else warnings.push({ line, problem: `previous_id ${rec.previous_id} wasn't found. Added as a new person.` });
      if (link && linked.has(link.id)) { link = null; rec.merge = null; }
      if (link && link.emp_no !== rec.emp_no) {
        rec.action = 'link'; rec.link_id = link.id; rec.link_from = link.emp_no; linked.add(link.id); match = link;
        (rec.merge || []).forEach(x => linked.add(x.id));
        placeholders.delete(nameKey(link.first_name, link.last_name));
      }
      else rec.action = 'add';
    }
    let mk = g('market');
    if (!mk && rec.branch) mk = (branches[rec.branch.toLowerCase()] || {}).market || BRANCH_MARKET[rec.branch.toLowerCase()] || (rec.branch.toLowerCase() === 'remote' ? '' : 'Permian Basin');
    // Remote with no market: keep the market the person already has in the app.
    if (!mk && match) mk = match.market;
    if (!mk) return err('Market is required for Remote employees.');
    const m = markets[mk.toLowerCase()] || (/dfw|dallas|fort worth/i.test(mk) ? markets.dallas : null);
    if (!m) return err(`Market "${mk}" is not one of: ${Object.values(markets).map(x => x.name).join(', ')}.`);
    rec.market_id = m.id; rec.market = m.name;
    if (rec.branch && branches[rec.branch.toLowerCase()] && branches[rec.branch.toLowerCase()].market !== m.name) {
      warnings.push({ line, problem: `Branch ${rec.branch} is in ${branches[rec.branch.toLowerCase()].market}, but this row says ${m.name}. The person will be in ${m.name}.` });
    }
    const hd = normDate(g('hire_date'));
    if (hd === undefined) return err(`Hire date "${g('hire_date')}" isn't a date. Use YYYY-MM-DD or M/D/YYYY.`);
    rec.hire_date = hd;
    recs.push(rec);
  });
  // Galaxy people who are still active but matched no one in this file (often a nickname vs. legal name).
  const unmatchedGalaxy = [...existing.values()].filter(e => /^G-/.test(e.emp_no) && !linked.has(e.id)).length;
  return { rows: rows.length - 1, recs, errors, warnings, ignored: at.ignored, unmatchedGalaxy, existingEmpNos: [...existing.keys()] };
}

async function commitRoster(c, p, { deactivateMissing, actorId, fileName }) {
  const branchId = async (name, marketId) => name ? (await c.query(
    'INSERT INTO branches (name, market_id) VALUES ($1,$2) ON CONFLICT (name) DO UPDATE SET name=EXCLUDED.name RETURNING id', [name, marketId])).rows[0].id : null;
  const deptId = async name => name ? (await c.query(
    'INSERT INTO departments (name) VALUES ($1) ON CONFLICT (name) DO UPDATE SET name=EXCLUDED.name RETURNING id', [name])).rows[0].id : null;
  const counts = { added: 0, updated: 0, linked: 0, merged: 0, deactivated: 0 };
  const keep = [];
  for (const x of p.recs) {
    let id = x.alias_of || x.link_id || null;
    if (x.action === 'link') {
      // Keep the old number as an alias so later Galaxy files and history imports still find this person.
      await c.query('INSERT INTO emp_aliases (alias, employee_id) VALUES ($1,$2) ON CONFLICT (alias) DO UPDATE SET employee_id=EXCLUDED.employee_id', [x.link_from, id]);
      await c.query('UPDATE employees SET emp_no=$2 WHERE id=$1', [id, x.emp_no]);
      // Duplicate Galaxy records for the same person: move their history here and retire them.
      for (const d of x.merge || []) {
        await c.query('INSERT INTO emp_aliases (alias, employee_id) VALUES ($1,$2) ON CONFLICT (alias) DO UPDATE SET employee_id=EXCLUDED.employee_id', [d.emp_no, id]);
        await c.query('UPDATE hours SET employee_id=$2 WHERE employee_id=$1', [d.id, id]);
        await c.query(`UPDATE guest_hours SET host_ids = array_replace(host_ids, $1, $2) WHERE $1 = ANY(host_ids)`, [d.id, id]);
        await c.query('UPDATE employees SET active=false, updated_at=now() WHERE id=$1', [d.id]);
        counts.merged++;
      }
    }
    // Work email is stored encrypted, with a keyed hash for matching (src/pii.js).
    const vals = [x.emp_no, x.first_name, x.last_name, x.market_id, await branchId(x.branch, x.market_id), await deptId(x.department), x.title,
      x.officer, x.hire_date, x.active, x.manager, pii.encrypt(x.work_email), x.culture_committee, pii.emailHash(x.work_email)];

    const setOfficerTitle = async eid => { if (x.officer_title !== undefined) await c.query('UPDATE employees SET officer_title=$2 WHERE id=$1', [eid, x.officer_title]); };
    if (id) {
      // Matched by an earlier number (alias) or just linked: keep the current employee number.
      await c.query(`UPDATE employees SET first_name=$1, last_name=$2, market_id=$3, branch_id=$4, department_id=$5, title=$6,
          officer=COALESCE($7, officer), hire_date=COALESCE($8, hire_date), active=$9, manager_name=COALESCE($10, manager_name),
          work_email=COALESCE($11, work_email), culture_committee=COALESCE($12, culture_committee),
          work_email_hash=COALESCE($13, work_email_hash), updated_at=now() WHERE id=$14`, [...vals.slice(1), id]);
    } else {
      id = (await c.query(
        `INSERT INTO employees (emp_no, first_name, last_name, market_id, branch_id, department_id, title, officer, hire_date, active, manager_name, work_email, culture_committee, work_email_hash)
         VALUES ($1,$2,$3,$4,$5,$6,$7,COALESCE($8,false),$9,$10,$11,$12,COALESCE($13,false),$14)
         ON CONFLICT (emp_no) DO UPDATE SET first_name=EXCLUDED.first_name, last_name=EXCLUDED.last_name, market_id=EXCLUDED.market_id,
           branch_id=EXCLUDED.branch_id, department_id=EXCLUDED.department_id, title=EXCLUDED.title,
           officer=COALESCE($8, employees.officer), hire_date=COALESCE(EXCLUDED.hire_date, employees.hire_date), active=EXCLUDED.active,
           manager_name=COALESCE(EXCLUDED.manager_name, employees.manager_name), work_email=COALESCE(EXCLUDED.work_email, employees.work_email),
           work_email_hash=COALESCE(EXCLUDED.work_email_hash, employees.work_email_hash),
           culture_committee=COALESCE($13, employees.culture_committee), updated_at=now()
         RETURNING id`, vals)).rows[0].id;
    }
    await setOfficerTitle(id);
    // HR's "is a manager" column (optional): puts them on the manager list even before their team is linked.
    if (x.is_manager !== undefined) await c.query('UPDATE employees SET is_manager=$2 WHERE id=$1', [id, x.is_manager]);
    // Headquarters floor (optional column): Midland HQ people only (Eddie, Dec 15 2026); a blank cell clears it, so HR's file stays the source.
    if (x.floor !== undefined) await c.query(`UPDATE employees e SET floor = CASE WHEN b.name = 'Midland HQ' THEN $2 END FROM employees x LEFT JOIN branches b ON b.id = x.branch_id WHERE e.id=$1 AND x.id=$1`, [id, x.floor]);
    counts[x.action === 'add' ? 'added' : x.action === 'link' ? 'linked' : 'updated']++;
    keep.push(id);
  }
  // Org chart: who reports to whom (manager employee number first, then the manager's name), and parent departments.
  const orgTouched = p.recs.filter(x => x.manager || x.manager_emp_no);
  if (orgTouched.length) {
    const byNo = new Map((await c.query('SELECT id, emp_no FROM employees')).rows.map(e => [e.emp_no, e.id]));
    for (const a of (await c.query('SELECT alias, employee_id FROM emp_aliases')).rows) if (!byNo.has(a.alias)) byNo.set(a.alias, a.employee_id);
    for (const x of orgTouched) {
      const me = byNo.get(x.emp_no);
      const mid = x.manager_emp_no ? byNo.get(x.manager_emp_no) : null;
      if (me) await c.query('UPDATE employees SET manager_id=$2 WHERE id=$1', [me, mid && mid !== me ? mid : null]);
    }
    await require('./routes/org').linkManagersByName(c);
    counts.managersLinked = (await c.query('SELECT count(*)::int AS n FROM employees WHERE id = ANY($1::int[]) AND manager_id IS NOT NULL', [keep])).rows[0].n;
  }
  for (const x of p.recs.filter(r => r.department && r.parent_department && r.parent_department.toLowerCase() !== r.department.toLowerCase())) {
    const par = (await c.query('INSERT INTO departments (name) VALUES ($1) ON CONFLICT (name) DO UPDATE SET name=EXCLUDED.name RETURNING id', [x.parent_department])).rows[0].id;
    // Skip anything that would make a loop.
    await c.query(`UPDATE departments d SET parent_id=$2 WHERE d.name=$1 AND d.id <> $2 AND NOT EXISTS (
        WITH RECURSIVE up(id) AS (SELECT $2::int UNION SELECT p.parent_id FROM departments p JOIN up ON p.id=up.id WHERE p.parent_id IS NOT NULL)
        SELECT 1 FROM up WHERE up.id = d.id)`, [x.department, par]);
  }
  if (deactivateMissing) {
    // Full roster: anyone active who isn't in the file is marked inactive (never deleted; their hours keep counting).
    // Demo sign-ins (D-...) are left alone.
    const r = await c.query(`UPDATE employees SET active=false, updated_at=now() WHERE active AND emp_no NOT LIKE 'D-%' AND NOT (id = ANY($1::int[])) RETURNING id`, [keep]);
    counts.deactivated = r.rowCount;
    await c.query('DELETE FROM sessions WHERE employee_id = ANY($1::int[])', [r.rows.map(x => x.id)]);
  }
  const b = await c.query(`INSERT INTO import_batches (kind, file_name, summary, created_by) VALUES ('roster',$1,$2,$3) RETURNING id`,
    [fileName || null, JSON.stringify({ rows: p.rows, ...counts }), actorId]);
  return { batch: b.rows[0].id, ...counts };
}

function rosterSummary(p, deactivateCount) {
  const n = a => p.recs.filter(x => x.action === a).length;
  return {
    rows: p.rows, valid: p.recs.length, adds: n('add'), updates: n('update'), links: n('link'), deactivations: deactivateCount || 0,
    merges: p.recs.reduce((n, x) => n + ((x.action === 'link' && x.merge) ? x.merge.length : 0), 0),
    ignoredColumns: p.ignored || [], unmatchedGalaxy: p.unmatchedGalaxy || 0, withoutEmail: p.recs.filter(x => !x.work_email).length,
    errorCount: p.errors.length, errors: p.errors.slice(0, 200), warnings: p.warnings.slice(0, 100),
    sample: p.recs.slice(0, 15).map(x => ({ line: x.line, emp_no: x.emp_no, name: `${x.first_name} ${x.last_name}`, email: x.work_email, market: x.market,
      branch: x.branch, department: x.department, title: x.title, officer_title: x.officer_title || null, active: x.active, action: x.action, link_from: x.link_from || null }))
  };
}

// ================= Past events and hours =================
const HIST_COLS = ['record_id', 'date', 'event', 'organization', 'type', 'hours', 'emp_no', 'work_email', 'first_name', 'last_name', 'name',
  'brought_by', 'market', 'start_time', 'end_time'];
const TYPE = {
  community: ['volunteer', 'volunteering', 'community', 'nonprofit', 'volunteer event', 'community volunteering'],
  bank: ['bank', 'cnb', 'cnb event', 'cnb volunteer', 'cnb volunteer event', 'bank event'],
  // Events earn points but are never volunteer hours (Eddie's rule): kept as attendance in event_hours.
  luncheon: ['luncheon', 'lunch', 'lunch event'],
  evening: ['evening', 'evening event', 'dinner', 'dinner event', 'banquet', 'gala', 'ticket', 'ticketed', 'ticketed event'],
  social: ['off the clock', 'off-the-clock', 'otc', 'social', 'culture', 'culture event'],
  // Board service: its own hours, never volunteer hours.
  board: ['board', 'board service', 'board hours', 'board meeting', 'board member'],
  skip: ['sponsorship', 'sponsor', 'other', 'training', 'meeting']
};
// No type column and no "|" in the name: only these words make it an event; anything else isn't counted.
function eventKindFromName(name) {
  const t = name.toLowerCase();
  if (/off[ -]the[ -]clock/.test(t)) return 'social';
  if (/\blunch(eon)?\b/.test(t)) return 'luncheon';
  if (/\b(dinner|banquet|gala)\b/.test(t)) return 'evening';
  return null;
}
const CNB_ORG = /^(cnb|community national bank)\b/i;

async function previewHistory(c, body, { addFormer = false } = {}) {
  const rows = readTable(body);
  const at = columns(rows[0], HIST_COLS);
  const missing = ['date', 'event', 'hours'].filter(k => at[k] === undefined);
  if (at.emp_no === undefined && at.work_email === undefined && at.name === undefined && at.first_name === undefined) missing.push('emp_no, email or name');
  if (missing.length) throw new Bad(`Missing column(s): ${missing.join(', ')}. Download the template to see the expected columns.`);
  const emps = (await c.query(`SELECT id, emp_no, first_name, last_name, work_email_hash AS email, market_id, active FROM employees WHERE emp_no NOT LIKE 'D-%'`)).rows;
  const byNo = new Map(emps.map(e => [e.emp_no, e]));
  for (const a of (await c.query('SELECT alias, employee_id FROM emp_aliases')).rows) { const e = emps.find(x => x.id === a.employee_id); if (e) byNo.set(a.alias, e); }
  // Keyed hashes of work emails: matching works without decrypting anyone's address.
  const byEmail = new Map(emps.filter(e => e.email).map(e => [e.email, e]));
  const findEmail = em => byEmail.get(pii.emailHash(em));
  // Same name twice: the one current employee wins over old inactive records (e.g. a leftover Galaxy placeholder).
  const named = new Map();
  for (const e of emps) { const k = nameKey(e.first_name, e.last_name); if (!named.has(k)) named.set(k, []); named.get(k).push(e); }
  const byName = new Map();
  for (const [k, list] of named) { const act = list.filter(e => e.active); byName.set(k, list.length === 1 ? list[0] : act.length === 1 ? act[0] : null); }
  const markets = Object.fromEntries((await c.query('SELECT id, name FROM markets')).rows.map(m => [m.name.toLowerCase(), m.id]));
  const keys = new Map(); // duplicate-in-file counter
  const errors = []; const recs = []; const skipped = { notVolunteer: 0, zeroHours: 0 }; const former = new Map();
  rows.slice(1).forEach((r0, i) => {
    const g = getter(at, r0); const line = i + 2;
    const err = msg => errors.push({ line, name: g('name') || `${g('first_name')} ${g('last_name')}`.trim() || g('work_email') || g('emp_no'), problem: msg });
    const date = normDate(g('date'));
    if (!date) return err(`Date "${g('date')}" isn't a date. Use YYYY-MM-DD or M/D/YYYY.`);
    let event = g('event'); let org = g('organization');
    if (!event) return err('Event name is missing.');
    const piped = event.includes('|');
    if (piped && !org) { const [o, ...rest] = event.split('|'); org = o.trim(); event = rest.join('|').trim() || org; }
    else if (piped) event = event.split('|').slice(1).join('|').trim() || event;
    // Which rows count as volunteer hours.
    const t = g('type').toLowerCase().trim();
    let otype; let kind = null;
    if (TYPE.community.includes(t)) otype = 'community';
    else if (TYPE.bank.includes(t)) otype = 'bank';
    else if (TYPE.luncheon.includes(t)) kind = 'luncheon';
    else if (TYPE.evening.includes(t)) kind = /\blunch/i.test(event) ? 'luncheon' : 'evening';
    else if (TYPE.social.includes(t)) kind = 'social';
    else if (TYPE.board.includes(t)) kind = 'board';
    else if (TYPE.skip.includes(t)) { skipped.notVolunteer++; return; }
    else if (t) return err(`Type "${g('type')}" isn't one of: volunteer, CNB event, evening event, luncheon, off the clock, sponsorship.`);
    else if (piped) otype = CNB_ORG.test(org) ? 'bank' : 'community';
    else if ((kind = eventKindFromName(event))) { /* event by name */ }
    else { skipped.notVolunteer++; return; } // Eddie's rule: no "|" in the name means it isn't volunteering
    if (kind) otype = kind === 'board' ? 'board' : 'social';
    const h = normHours(g('hours'));
    if (h === undefined) return err(`Hours "${g('hours')}" isn't a number.`);
    if (h > 24) return err(`${h} hours in one entry is more than a day. Split it into one row per day.`);
    // Who: employee number, then work email, then name. Non-CNB emails are friends and family.
    const email = g('work_email').toLowerCase();
    let [first, last] = [g('first_name'), g('last_name')];
    if ((!first || !last) && g('name')) [first, last] = splitName(g('name'));
    let emp = null; let guest = false;
    const no0 = g('emp_no').replace(/\.0$/, '');
    if (no0) { emp = byNo.get(no0) || null; if (!emp && !email && !first) return err(`Employee number ${no0} isn't on the roster.`); }
    if (!emp && email) {
      if (isEmployeeEmail(email)) emp = findEmail(email) || null;
      else guest = true;
    }
    if (!emp && !guest && first && last) {
      const m = byName.get(nameKey(first, last));
      if (m === null) return err(`Two people are named ${first} ${last}. Add their employee number or work email.`);
      emp = m || null;
    }
    if (!emp && !guest && !email && !no0 && !first) return err('No employee number, email or name.');
    if (!emp && !guest) {
      if (!addFormer || !first || !last) return err(`${[first, last].join(' ').trim() || email || no0} isn't on the roster. Import the roster first${first && last ? ', or check "Add people who aren\'t on the roster as former employees"' : ''}.`);
      const fk = no0 || email || nameKey(first, last);
      if (!former.has(fk)) former.set(fk, { key: fk, emp_no: no0 || 'H-' + sha('former', fk).slice(0, 8).toUpperCase(), first_name: first, last_name: last, email: isEmployeeEmail(email) ? email : null });
    }
    if (kind && guest) { skipped.notVolunteer++; return; } // guests at dinners and luncheons aren't tracked
    if (!(h > 0) && !guest) { skipped.zeroHours++; return; }
    const who = emp ? `e${emp.id}` : guest ? `g:${email || nameKey(first, last)}` : `f:${no0 || email || nameKey(first, last)}`;
    const base = [who, date, org.toLowerCase(), event.toLowerCase(), h.toFixed(2)].join('|');
    const n = (keys.get(base) || 0) + 1; keys.set(base, n);
    const rec = {
      line, date, event, org: org || null, otype, kind, minutes: Math.round(h * 60), guest, emp_id: emp ? emp.id : null,
      former_key: !emp && !guest ? (no0 || email || nameKey(first, last)) : null, market_id: markets[g('market').toLowerCase()] || (emp ? emp.market_id : null),
      start: normTime(g('start_time')) || null, end: normTime(g('end_time')) || null,
      import_key: (kind === 'board' ? 'b:' : kind ? 'e:' : 'h:') + (g('record_id') ? sha('rid', g('record_id')).slice(0, 24) : sha(base, n).slice(0, 24)),
      who: emp ? `${emp.first_name} ${emp.last_name}` : guest ? 'Friends and family' : `${first} ${last} (former)`
    };
    if (guest) {
      rec.guest_code = 'F-' + sha('guest', email || nameKey(first, last)).slice(0, 8).toUpperCase();
      const host = g('brought_by').toLowerCase().replace(/\.0$/, '');
      const hostEmp = host ? (byNo.get(host) || byNo.get(host.toUpperCase()) || (host.includes('@') ? findEmail(host) : null) || byName.get(nameKey(...splitName(host)))) : null;
      if (host && !hostEmp) return err(`Brought by "${g('brought_by')}" isn't on the roster.`);
      rec.host_ids = hostEmp ? [hostEmp.id] : [];
    }
    recs.push(rec);
  });
  // Already in the app? Same import key, or the same person, date and minutes (e.g. the Galaxy history loaded at start-up).
  const ek = new Set((await c.query(`SELECT import_key FROM hours WHERE import_key = ANY($1::text[]) UNION SELECT import_key FROM guest_hours WHERE import_key = ANY($1::text[])
      UNION SELECT import_key FROM event_hours WHERE import_key = ANY($1::text[]) UNION SELECT import_key FROM board_hours WHERE import_key = ANY($1::text[])`,
    [recs.map(r => r.import_key)])).rows.map(x => x.import_key));
  const empIds = [...new Set(recs.filter(r => r.emp_id).map(r => r.emp_id))];
  const same = new Set((await c.query(`SELECT employee_id||'|'||date||'|'||minutes AS k FROM hours WHERE employee_id = ANY($1::int[]) AND status <> 'rejected'`, [empIds])).rows.map(x => x.k));
  for (const r of recs) {
    if (ek.has(r.import_key)) r.status = 'already';
    else if (r.emp_id && !r.kind && same.has(`${r.emp_id}|${r.date}|${r.minutes}`)) r.status = 'duplicate';
    else r.status = 'new';
  }
  return { rows: rows.length - 1, recs, errors, skipped, former: [...former.values()] };
}

function historySummary(p, socialRate = Pts.RATE.evening, boardEarns = true, eventMin = Pts.EVENT_CREDIT_MIN) {
  const fresh = p.recs.filter(r => r.status === 'new');
  const events = new Set(fresh.filter(r => !r.guest && r.kind !== 'board').map(r => `${r.event.toLowerCase()}|${r.date}`));
  const byYear = {};
  for (const r of fresh) if (!r.guest && !r.kind) byYear[r.date.slice(0, 4)] = Math.round(((byYear[r.date.slice(0, 4)] || 0) + r.minutes / 60) * 100) / 100;
  // What the new rows will earn, by kind (same math as the Points page).
  const points = {};
  for (const r of fresh) {
    if (r.guest) continue;
    const k = r.kind || (r.otype === 'bank' ? 'bank' : 'volunteer');
    const pt = r.kind === 'board' ? Pts.board(r, boardEarns).points : r.kind ? Pts.event(r, socialRate, eventMin).points : Pts.hoursLine({ ...r, source: 'admin' }).points;
    const x = points[k] || (points[k] = { rows: 0, hours: 0, points: 0, noTime: 0 });
    x.rows++; x.hours = Pts.round2(x.hours + r.minutes / 60); x.points = Pts.round2(x.points + pt);
    if ((!r.kind || r.kind === 'board') && !(r.start && r.end)) x.noTime++;
  }
  return {
    rows: p.rows, valid: p.recs.length, newRecords: fresh.length,
    employeeRecords: fresh.filter(r => !r.guest && !r.kind).length, guestRecords: fresh.filter(r => r.guest).length,
    eventRecords: fresh.filter(r => r.kind && r.kind !== 'board').length, boardRecords: fresh.filter(r => r.kind === 'board').length, points,
    alreadyImported: p.recs.filter(r => r.status === 'already').length, duplicates: p.recs.filter(r => r.status === 'duplicate').length,
    notVolunteer: p.skipped.notVolunteer, zeroHours: p.skipped.zeroHours, formerEmployees: p.former.length, events: events.size,
    hoursByYear: byYear, errorCount: p.errors.length, errors: p.errors.slice(0, 200),
    sample: fresh.slice(0, 15).map(r => ({ line: r.line, date: r.date, who: r.who, org: r.org, event: r.event, hours: r.minutes / 60, type: r.kind || r.otype,
      points: r.guest ? null : r.kind === 'board' ? Pts.board(r, boardEarns).points : r.kind ? Pts.event(r, socialRate, eventMin).points : Pts.hoursLine({ ...r, source: 'admin' }).points }))
  };
}

async function commitHistory(c, p, { actorId, fileName, createEvents }) {
  const b = (await c.query(`INSERT INTO import_batches (kind, file_name, created_by) VALUES ('history',$1,$2) RETURNING id`, [fileName || null, actorId])).rows[0].id;
  const pb = (await c.query(`SELECT id FROM markets WHERE name='Permian Basin'`)).rows[0];
  // People in the history who left the bank before the roster was loaded.
  const formerIds = {};
  for (const f of p.former) {
    const r = await c.query(`INSERT INTO employees (emp_no, first_name, last_name, market_id, active, work_email, work_email_hash) VALUES ($1,$2,$3,$4,false,$5,$6)
      ON CONFLICT (emp_no) DO UPDATE SET emp_no=EXCLUDED.emp_no RETURNING id`, [f.emp_no, f.first_name, f.last_name, pb.id, pii.encrypt(f.email), pii.emailHash(f.email)]);
    formerIds[f.key] = r.rows[0].id;
  }
  const fresh = p.recs.filter(r => r.status === 'new');
  for (const r of fresh) if (!r.emp_id && !r.guest) r.emp_id = formerIds[r.former_key];
  // Nonprofit names an admin merged (e.g. "Senior Life" into "Senior Life Midland") save under the kept name.
  const canon = require('./nonprofit-names').canonicalizer(c);
  for (const r of fresh) if (r.org) r.org = await canon(r.org);
  // Past events: one per event name and date, so the history shows up as real events.
  const ev = {};
  if (createEvents) {
    const groups = new Map();
    for (const r of fresh) {
      if (r.guest || r.kind === 'board') continue; // board service isn't an event
      const k = `${r.event.toLowerCase()}|${r.date}`;
      if (!groups.has(k)) groups.set(k, []);
      groups.get(k).push(r);
    }
    for (const [k, list] of groups) {
      const r0 = list[0];
      const found = (await c.query(`SELECT o.id, s.id AS shift_id FROM opportunities o JOIN shifts s ON s.opp_id=o.id
         WHERE lower(o.title)=lower($1) AND s.date=$2 AND NOT o.sample ORDER BY o.id LIMIT 1`, [r0.event, r0.date])).rows[0];
      if (found) { ev[k] = found; continue; }
      const mc = {}; list.forEach(x => { if (x.market_id) mc[x.market_id] = (mc[x.market_id] || 0) + 1; });
      const market = Number(Object.keys(mc).sort((a, b2) => mc[b2] - mc[a])[0]) || pb.id;
      let np = null;
      if (r0.otype === 'community' && r0.org) np = (await c.query('INSERT INTO nonprofits (name, market_id) VALUES ($1,$2) ON CONFLICT (name) DO UPDATE SET name=EXCLUDED.name RETURNING id', [r0.org.slice(0, 120), market])).rows[0].id;
      const o = (await c.query(`INSERT INTO opportunities (otype, title, nonprofit_id, market_id, location, description, status, created_by, import_batch, points_kind)
         VALUES ($1,$2,$3,$4,$5,$6,'published',$7,$8,$9) RETURNING id`,
      [r0.otype, r0.event.slice(0, 120), np, market, (r0.org || 'See event').slice(0, 120), r0.kind ? 'Past event loaded from history.' : 'Past event loaded from volunteer history.', actorId, b, r0.kind || null])).rows[0];
      const maxMin = Math.max(...list.map(x => x.minutes));
      const start = list.find(x => x.start)?.start || '09:00';
      let end = list.find(x => x.end)?.end;
      if (!end || end <= start) { const t = Math.min(23 * 60 + 59, Number(start.slice(0, 2)) * 60 + Number(start.slice(3)) + Math.max(30, maxMin)); end = `${String(Math.floor(t / 60)).padStart(2, '0')}:${String(t % 60).padStart(2, '0')}`; }
      if (end <= start) end = '23:59';
      const s = (await c.query(`INSERT INTO shifts (opp_id, date, start_time, end_time, capacity) VALUES ($1,$2,$3,$4,$5) RETURNING id`,
        [o.id, r0.date, start, end, Math.max(1, new Set(list.map(x => x.emp_id)).size)])).rows[0];
      ev[k] = { id: o.id, shift_id: s.id };
    }
  }
  let hoursAdded = 0, guestsAdded = 0, eventsAdded = 0, boardAdded = 0;
  for (const r of fresh) {
    if (r.guest) {
      const x = await c.query(`INSERT INTO guest_hours (host_ids, guest_code, date, minutes, otype, org_name, details, import_key, import_batch)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) ON CONFLICT (import_key) DO NOTHING`,
      [r.host_ids, r.guest_code, r.date, Math.min(1440, r.minutes), r.otype, r.org, r.event, r.import_key, b]);
      guestsAdded += x.rowCount;
      continue;
    }
    const e = ev[`${r.event.toLowerCase()}|${r.date}`] || {};
    const timed = r.start && r.end && r.end > r.start;
    if (r.kind === 'board') {
      const x = await c.query(`INSERT INTO board_hours (employee_id, date, minutes, org_name, details, start_time, end_time, import_key, import_batch, created_by)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) ON CONFLICT (import_key) DO NOTHING`,
      [r.emp_id, r.date, Math.min(1440, r.minutes), r.org || r.event, r.event, timed ? r.start : null, timed ? r.end : null, r.import_key, b, actorId]);
      boardAdded += x.rowCount;
      continue;
    }
    if (r.kind) {
      const x = await c.query(`INSERT INTO event_hours (employee_id, opp_id, shift_id, date, minutes, kind, event_name, org_name, start_time, end_time, import_key, import_batch, created_by)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) ON CONFLICT (import_key) DO NOTHING`,
      [r.emp_id, e.id || null, e.shift_id || null, r.date, Math.min(1440, r.minutes), r.kind, r.event, r.org, timed ? r.start : null, timed ? r.end : null, r.import_key, b, actorId]);
      eventsAdded += x.rowCount;
      continue;
    }
    const x = await c.query(`INSERT INTO hours (employee_id, opp_id, shift_id, source, date, minutes, otype, org_name, details, status, decided_by, decided_at, created_by, import_key, import_batch, start_time, end_time)
      VALUES ($1,$2,$3,'admin',$4,$5,$6,$7,$8,'approved',$9,now(),$9,$10,$11,$12,$13) ON CONFLICT (import_key) WHERE import_key IS NOT NULL DO NOTHING`,
    [r.emp_id, e.id || null, e.shift_id || null, r.date, r.minutes, r.otype, r.org, `${r.event} (history import)`, actorId, r.import_key, b, timed ? r.start : null, timed ? r.end : null]);
    hoursAdded += x.rowCount;
  }
  const summary = { ...historySummary(p, await Pts.socialRate(), await Pts.boardEarns(), await Pts.eventMinutes()), hoursAdded, guestsAdded, eventHoursAdded: eventsAdded, boardHoursAdded: boardAdded, eventsCreated: Object.keys(ev).length, errors: undefined, sample: undefined };
  await c.query('UPDATE import_batches SET summary=$2 WHERE id=$1', [b, JSON.stringify(summary)]);
  return { batch: b, ...summary };
}

async function undoBatch(c, id, actorId) {
  const b = (await c.query('SELECT * FROM import_batches WHERE id=$1 FOR UPDATE', [id])).rows[0];
  if (!b) throw new Bad('Import not found.', 404);
  if (b.undone_at) throw new Bad('That import was already undone.');
  if (b.kind === 'remove_year') throw new Bad('Removing a year can\'t be undone. Upload the year\'s file again instead.');
  if (b.kind === 'org') { const r = await require('./org-import').undoOrg(c, b); await c.query('UPDATE import_batches SET undone_at=now(), undone_by=$2 WHERE id=$1', [id, actorId]); return r; }
  if (!['history', 'photos'].includes(b.kind)) throw new Bad('Roster imports can\'t be undone. Import a corrected roster instead.');
  const n = {};
  n.hours = (await c.query('DELETE FROM hours WHERE import_batch=$1', [id])).rowCount;
  n.guests = (await c.query('DELETE FROM guest_hours WHERE import_batch=$1', [id])).rowCount;
  n.eventHours = (await c.query('DELETE FROM event_hours WHERE import_batch=$1', [id])).rowCount;
  n.boardHours = (await c.query('DELETE FROM board_hours WHERE import_batch=$1', [id])).rowCount;
  // Events this import created, unless someone has since signed up or logged hours against them.
  const opps = (await c.query(`SELECT o.id FROM opportunities o WHERE o.import_batch=$1
      AND NOT EXISTS (SELECT 1 FROM hours h WHERE h.opp_id=o.id)
      AND NOT EXISTS (SELECT 1 FROM event_hours x WHERE x.opp_id=o.id)
      AND NOT EXISTS (SELECT 1 FROM signups su JOIN shifts s ON s.id=su.shift_id WHERE s.opp_id=o.id)`, [id])).rows.map(x => x.id);
  await c.query('UPDATE photo_albums SET opp_id=NULL WHERE opp_id = ANY($1::int[])', [opps]);
  n.events = (await c.query('DELETE FROM opportunities WHERE id = ANY($1::int[])', [opps])).rowCount;
  const albums = (await c.query('SELECT DISTINCT album_id FROM photos WHERE import_batch=$1', [id])).rows.map(x => x.album_id);
  n.photos = (await c.query('DELETE FROM photos WHERE import_batch=$1', [id])).rowCount;
  // Albums left empty by the undo go too.
  n.albums = (await c.query(`DELETE FROM photo_albums a WHERE a.id = ANY($1::int[]) AND NOT EXISTS (SELECT 1 FROM photos p WHERE p.album_id=a.id)`, [albums])).rowCount;
  await c.query('UPDATE import_batches SET undone_at=now(), undone_by=$2 WHERE id=$1', [id, actorId]);
  return n;
}

// ================= Templates =================
const TEMPLATES = {
  roster: {
    file: 'employee-roster-template.csv',
    head: ['emp_no', 'first_name', 'last_name', 'work_email', 'market', 'branch', 'department', 'title', 'officer', 'hire_date', 'active', 'manager', 'manager_emp_no', 'is_manager', 'parent_department', 'culture_committee', 'previous_id'],
    rows: [['10234', 'Jane', 'Example', 'jane.example@cnbtx.com', 'Permian Basin', 'Midland HQ', 'Lending', 'AVP', 'yes', '2019-04-15', 'yes', 'Pat Manager', '10001', 'yes', 'Lending Division', 'no', ''],
      ['10567', 'Sam', 'Sample', '', 'Lubbock', 'Lubbock HQ', 'Branch Ops', 'Personal Banker', 'no', '6/1/2023', 'yes', 'Jane Example', '10234', 'no', 'Retail Banking', 'yes', 'G-V052']]
  },
  history: {
    file: 'volunteer-history-template.csv',
    head: ['record_id', 'date', 'event', 'organization', 'type', 'hours', 'emp_no', 'email', 'first_name', 'last_name', 'brought_by', 'market', 'start_time', 'end_time'],
    rows: [['', '2025-03-14', 'Senior Life Midland | Meals on Wheels', '', '', '2', '10234', 'jane.example@cnbtx.com', 'Jane', 'Example', '', 'Permian Basin', '10:30', '12:30'],
      ['', '2025-03-14', 'Senior Life Midland | Meals on Wheels', '', '', '2', '', 'friend@gmail.com', '', '', '10234', '', '', ''],
      ['', '2025-10-31', 'Trunk or Treat', 'CNB', 'CNB event', '3', '10567', '', '', '', '', 'Lubbock', '17:00', '20:00'],
      ['', '2025-11-07', 'Off the Clock: Bowling', '', 'off the clock', '2', '10567', '', '', '', '', '', '18:00', '20:00'],
      ['', '2025-12-04', 'Chamber Holiday Luncheon', 'Midland Chamber', 'luncheon', '1.5', '10234', '', '', '', '', '', '11:30', '13:00'],
      ['', '2025-12-11', 'Chamber Annual Banquet', 'Midland Chamber', 'evening event', '3.5', '10234', '', '', '', '', '', '18:00', '21:30']]
  }
};

module.exports = {
  readTable, columns, previewRoster, commitRoster, rosterSummary, previewHistory, commitHistory, historySummary, undoBatch, TEMPLATES,
  normDate, normTime, normHours, splitName, nameKey, properCase, isEmployeeEmail, EMPLOYEE_DOMAIN
};
