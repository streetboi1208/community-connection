'use strict';
// Supervisors and floors from HR (Eddie, Dec 15 2026).
// HR's "Active Employees and Supervisors" export lists each person's primary supervisor and, for headquarters people,
// their floor. This import updates ONLY those two things on people already in the app: who they report to
// (employees.manager_id + manager_name) and their floor (employees.floor, also used on shirt-order labels).
// Names, titles, branches and everything else are left alone; use the roster import for those.
//
// Matching: employee number, then work email (by keyed hash, never decrypted), then a unique active name.
// Supervisors are named "LAST, FIRST" in HR files: they're matched to the person with that name in the same file
// (then by email), else to a unique active person with that name. Anything not found or ambiguous is listed and skipped.
// Reporting loops (A reports to B, B reports to A) are shown in the preview: an admin picks who is at the top, and
// that person gets no manager. Every run is logged and can be undone from Import history (restores the old values).
const { Bad } = require('./util');
const pii = require('./pii');
const I = require('./imports');

const COLS = ['emp_no', 'work_email', 'name', 'first_name', 'last_name', 'branch', 'manager', 'manager_emp_no', 'manager_email', 'floor'];
const HQ_BRANCH = 'Midland HQ';

const { normFloor, floorLabel } = require('./floors');
const personKey = full => { const [f, l] = I.splitName(full); return I.nameKey(f, l); };
// The app's branch decides; HR's location text only when the profile has no branch.
const isHq = x => (x.p.branch ? x.p.branch === HQ_BRANCH : isHqText(x.branchText));
const isHqText = v => /^(midland\s*)?(hq|headquarters)\b/i.test(String(v || '').trim());

async function previewOrg(c, body) {
  const rows = I.readTable(body);
  const at = I.columns(rows[0], COLS);
  if (at.emp_no === undefined && at.work_email === undefined && at.name === undefined && at.first_name === undefined)
    throw new Bad('Missing a column to find people by: work_email (best), emp_no, or employee name.');
  if (at.manager === undefined && at.manager_emp_no === undefined && at.manager_email === undefined && at.floor === undefined)
    throw new Bad('Nothing to load: the file needs a supervisor column (Supervisor, Manager, Reports To) and/or a floor column.');
  const hqOnly = body.floorScope !== 'all'; // default: Midland HQ only
  const people = (await c.query(`SELECT e.id, e.emp_no, e.first_name, e.last_name, e.title, e.active, e.work_email_hash, e.manager_id, e.manager_name, e.floor, b.name AS branch
      FROM employees e LEFT JOIN branches b ON b.id=e.branch_id WHERE e.emp_no NOT LIKE 'D-%'`)).rows;
  const byId = new Map(people.map(p => [p.id, p]));
  const byNo = new Map(people.map(p => [p.emp_no, p]));
  for (const a of (await c.query('SELECT alias, employee_id FROM emp_aliases')).rows) if (!byNo.has(a.alias) && byId.has(a.employee_id)) byNo.set(a.alias, byId.get(a.employee_id));
  const byHash = new Map(people.filter(p => p.work_email_hash).map(p => [p.work_email_hash, p]));
  const byName = new Map();
  for (const p of people.filter(x => x.active)) { const k = I.nameKey(p.first_name, p.last_name); byName.set(k, byName.has(k) ? null : p); }
  const nm = p => `${p.first_name} ${p.last_name}`;

  const g0 = r => k => (at[k] === undefined ? '' : String(r[at[k]] ?? '').trim());
  const recs = []; const unmatched = []; const warnings = []; const seen = new Set();
  rows.slice(1).forEach((r, i) => {
    const g = g0(r); const line = i + 2;
    if (!r.some(v => String(v ?? '').trim())) return;
    const fullName = g('name') || `${g('last_name')}, ${g('first_name')}`.replace(/^, |, $/g, '');
    const email = g('work_email').toLowerCase();
    let p = null, how = '';
    const no = g('emp_no').replace(/\.0$/, '');
    if (no && byNo.get(no)) { p = byNo.get(no); how = 'emp_no'; }
    else if (email && byHash.get(pii.emailHash(email))) { p = byHash.get(pii.emailHash(email)); how = 'email'; }
    else if (fullName) {
      const hit = byName.get(personKey(fullName));
      if (hit) { p = hit; how = 'name'; } else if (hit === null) { unmatched.push({ line, name: fullName, problem: 'More than one active person has this name. Add their work email.' }); return; }
    }
    if (!p) { unmatched.push({ line, name: fullName || email || no, problem: email ? 'No one in the app has this work email or name.' : 'No work email, and no one in the app has this name.' }); return; }
    if (seen.has(p.id)) { warnings.push({ line, problem: `${nm(p)} is in the file more than once. The first row was used.` }); return; }
    seen.add(p.id);
    if (how === 'name') warnings.push({ line, problem: `${fullName} was matched by name only (no work email match).` });
    recs.push({ line, p, fileName: fullName, fileKey: fullName ? personKey(fullName) : null, email, branchText: g('branch'),
      mgrName: g('manager'), mgrNo: g('manager_emp_no').replace(/\.0$/, ''), mgrEmail: g('manager_email').toLowerCase(),
      hasFloor: at.floor !== undefined, floor: normFloor(g('floor')) });
  });
  // The file's own people by name (a supervisor is usually in the same file).
  const fileByName = new Map();
  for (const x of recs) if (x.fileKey) fileByName.set(x.fileKey, fileByName.has(x.fileKey) ? null : x.p);

  const supProblems = new Map(); // name -> {name, problem, count}
  const supProblem = (name, problem) => { const k = name.toUpperCase(); const s = supProblems.get(k) || { name, problem, count: 0 }; s.count++; supProblems.set(k, s); };
  const proposed = new Map(); // employee id -> new manager id
  for (const x of recs) {
    let m = null;
    if (x.mgrNo) m = byNo.get(x.mgrNo) || null;
    if (!m && x.mgrEmail) m = byHash.get(pii.emailHash(x.mgrEmail)) || null;
    if (!m && x.mgrName) {
      const k = personKey(x.mgrName);
      const inFile = fileByName.get(k);
      const inApp = byName.get(k);
      if (inFile) m = inFile;
      else if (inFile === null || inApp === null) { supProblem(x.mgrName, 'More than one person has this name.'); continue; }
      else if (inApp) m = inApp;
      else { supProblem(x.mgrName, 'Not found in the app (not an active employee).'); continue; }
    }
    if (!m) { if (x.mgrNo || x.mgrEmail) supProblem(x.mgrName || x.mgrNo || x.mgrEmail, 'Not found in the app.'); continue; }
    if (m.id === x.p.id) { warnings.push({ line: x.line, problem: `${nm(x.p)} is listed as their own supervisor. Skipped.` }); continue; }
    if (!m.active) warnings.push({ line: x.line, problem: `${nm(x.p)}'s supervisor ${nm(m)} is marked as a former employee.` });
    x.mgr = m; proposed.set(x.p.id, m.id);
  }
  // Loops: follow the new reporting lines (and the current ones for people not in the file).
  const managerOf = id => (proposed.has(id) ? proposed.get(id) : (byId.get(id) || {}).manager_id || null);
  const loops = []; const loopOf = new Map();
  for (const start of proposed.keys()) {
    if (loopOf.has(start)) continue;
    const path = []; const at2 = new Map(); let cur = start;
    while (cur && !at2.has(cur) && path.length < 500) { at2.set(cur, path.length); path.push(cur); cur = managerOf(cur); }
    if (!cur || !at2.has(cur)) continue;
    const cyc = path.slice(at2.get(cur));
    const key = [...cyc].sort((a, b) => a - b).join('-');
    if (loops.some(l => l.key === key)) continue;
    const top = body.tops && Number(body.tops[key]);
    loops.push({ key, top: cyc.includes(top) ? top : null, people: cyc.map(id => ({ id, name: nm(byId.get(id)), title: byId.get(id).title || '' })) });
    cyc.forEach(id => loopOf.set(id, key));
  }
  for (const l of loops) if (l.top) proposed.set(l.top, null);

  // What changes.
  const changes = [];
  for (const x of recs) {
    const ch = { id: x.p.id, line: x.line, name: nm(x.p), branch: x.p.branch || '' };
    if (proposed.has(x.p.id)) {
      const mid = proposed.get(x.p.id);
      const top = mid === null;
      if ((x.p.manager_id || null) !== mid) { ch.manager = { from: x.p.manager_id ? nm(byId.get(x.p.manager_id) || { first_name: '?', last_name: '' }) : (x.p.manager_name || ''), to: top ? '' : nm(byId.get(mid)), to_id: mid }; }
      if (top) ch.top = true;
    }
    if (x.hasFloor) {
      const hq = isHq(x);
      // Midland HQ only (Eddie, Dec 15 2026): remote and other-market people get no floor, even if HR lists one.
      const f = hqOnly && !hq ? null : x.floor;
      if (hqOnly && !hq && x.floor) ch.floorSkipped = x.floor;
      if ((x.p.floor || null) !== f) ch.floor = { from: x.p.floor || '', to: f || '' };
    }
    if (ch.manager || ch.floor || ch.floorSkipped) changes.push(ch);
  }
  const floorsInFile = {};
  for (const x of recs) if (x.floor) floorsInFile[x.floor] = (floorsInFile[x.floor] || 0) + 1;
  const outsideHq = recs.filter(x => x.floor && !isHq(x)).map(x => ({ name: nm(x.p), branch: x.p.branch || x.branchText, floor: x.floor }));
  const summary = {
    rows: rows.length - 1, matched: recs.length, unmatched, warnings,
    supervisorsLinked: [...proposed.values()].filter(Boolean).length,
    supervisorProblems: [...supProblems.values()],
    loops, loopsOpen: loops.filter(l => !l.top).length,
    managerChanges: changes.filter(x => x.manager).length,
    floorChanges: changes.filter(x => x.floor && x.floor.to).length, floorCleared: changes.filter(x => x.floor && !x.floor.to).length,
    floorSkipped: changes.filter(x => x.floorSkipped).length,
    floorsInFile, outsideHq, hqOnly, hasFloor: at.floor !== undefined, hasManager: at.manager !== undefined || at.manager_emp_no !== undefined || at.manager_email !== undefined,
    ignoredColumns: at.ignored, changes
  };
  return { summary, changes, byId };
}

async function commitOrg(c, pv, { actorId, fileName }) {
  const prev = []; let managers = 0, floors = 0;
  for (const ch of pv.changes) {
    if (!ch.manager && !ch.floor) continue;
    const p = pv.byId.get(ch.id);
    prev.push({ id: ch.id, manager_id: p.manager_id, manager_name: p.manager_name, floor: p.floor });
    if (ch.manager) {
      await c.query('UPDATE employees SET manager_id=$2, manager_name=$3, updated_at=now() WHERE id=$1', [ch.id, ch.manager.to_id || null, ch.manager.to || null]);
      managers++;
    }
    if (ch.floor) { await c.query('UPDATE employees SET floor=$2, updated_at=now() WHERE id=$1', [ch.id, ch.floor.to || null]); floors++; }
  }
  const s = pv.summary;
  const b = await c.query(`INSERT INTO import_batches (kind, file_name, summary, created_by) VALUES ('org',$1,$2,$3) RETURNING id`,
    [fileName || null, JSON.stringify({ rows: s.rows, matched: s.matched, managers, floors, unmatched: s.unmatched.length, prev }), actorId]);
  return { batch: b.rows[0].id, managers, floors };
}

// Undo: put back each person's manager and floor as they were before the import.
async function undoOrg(c, b) {
  const later = (await c.query(`SELECT 1 FROM import_batches WHERE kind='org' AND id > $1 AND undone_at IS NULL LIMIT 1`, [b.id])).rows[0];
  if (later) throw new Bad('A newer supervisors and floors import is in place. Undo that one first.');
  const prev = (b.summary && b.summary.prev) || [];
  for (const x of prev) await c.query('UPDATE employees SET manager_id=$2, manager_name=$3, floor=$4, updated_at=now() WHERE id=$1', [x.id, x.manager_id, x.manager_name, x.floor]);
  return { restored: prev.length };
}

module.exports = { previewOrg, commitOrg, undoOrg, normFloor, floorLabel };
