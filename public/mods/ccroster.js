/* Culture Committee roster: who is on the committee, officer roles, department and market. Administrators also see
   meeting attendance for the year at a glance (tap a past meeting to mark it), this month's report card status,
   and set officers or add and remove members. The server enforces every rule. */
(function () {
  const C = () => window.CC;
  const st = { year: null, add: false };
  const CELL = { present: ['✓', 'Attended', 'ok'], excused: ['E', 'Excused', 'warn'], absent: ['✕', 'Missed', 'bad'], unmarked: ['?', 'Not marked yet', ''], upcoming: ['·', 'Upcoming', ''], none: ['', 'No meeting', ''] };
  const NEXT = { unmarked: 'present', present: 'absent', absent: 'excused', excused: 'clear' };
  const mon = mo => new Date(mo + '-15T12:00:00').toLocaleDateString('en-US', { month: 'short' });
  (function css() {
    if (document.getElementById('ccrocss')) return;
    const s = document.createElement('style'); s.id = 'ccrocss';
    s.textContent = '.ccatt{display:inline-flex;align-items:center;justify-content:center;width:28px;height:28px;border-radius:6px;font-weight:700;font-size:.85rem;border:1px solid var(--line);background:var(--surface);color:var(--muted)}'
      + 'button.ccatt{cursor:pointer;font:inherit;font-weight:700}.ccatt.ok{background:#e6f4ea;color:#1e6b3a;border-color:#bfe0c9}.ccatt.bad{background:#fde8e8;color:#b00000;border-color:#f5c2c2}.ccatt.warn{background:#fff4dc;color:#8a5a00;border-color:#f1d9a6}'
      + '.ccrole{display:inline-block;margin-left:6px;padding:1px 8px;border-radius:99px;font-size:.72rem;font-weight:700;background:var(--navy);color:#fff;vertical-align:middle}.ccrole.liaison{background:var(--surface-2);color:var(--muted)}'
      + '.ccroster td.c,.ccroster th.c{text-align:center;padding-left:4px;padding-right:4px}.ccroster td{white-space:nowrap}';
    document.head.appendChild(s);
  })();

  async function vRoster() {
    const { get, esc, main } = C();
    const d = await get('/cc/roster' + (st.year ? '?year=' + st.year : ''));
    st.year = d.year; st.d = d;
    const A = d.manage; const att = d.attendance || {};
    const head = window.CC_CCHEAD ? window.CC_CCHEAD('roster', A ? 'Everyone on the committee, their role, and meeting attendance this year.' : 'Everyone on the Culture Committee and their role.') : '<h1>Culture Committee</h1>';
    const rate = (() => { let a = 0, m = 0; for (const k in att) { a += att[k].attended; m += att[k].marked; } return m ? Math.round(a / m * 100) : null; })();
    const short = Math.max(0, d.quorum - d.voting);
    const row = p => {
      const x = att[p.id];
      const cells = A ? d.meetings.map((m, i) => {
        if (p.liaison) return '<td class="c"><span class="muted">–</span></td>';
        const c = x ? x.cells[i] : 'none'; const [sym, label, tone] = CELL[c] || CELL.none;
        const can = c !== 'upcoming' && c !== 'none';
        return `<td class="c">${can ? `<button type="button" class="ccatt ${tone}" data-rcell="${p.id}|${m.date}|${c}" title="${esc(C().fmtDate(m.date, { month: 'short', day: 'numeric' }))}: ${label}. Tap to change." aria-label="${esc(p.name)}, ${mon(m.month)} meeting: ${label}">${sym}</button>` : `<span class="ccatt" title="${label}">${sym}</span>`}</td>`;
      }).join('') + `<td class="num">${p.liaison ? '' : x ? `${x.attended} of ${x.marked}` : ''}</td><td>${!p.liaison && x && x.status ? `<span class="ccst ${x.status.tone}">${esc(x.status.label)}</span>` : ''}</td>` : '';
      return `<tr><td><b>${esc(p.name)}</b>${p.role ? `<span class="ccrole ${p.liaison ? 'liaison' : ''}">${esc(p.role)}</span>` : ''}${p.title ? `<br><small class="muted">${esc(p.title)}</small>` : ''}</td><td>${esc(p.dept) || '<span class="muted">–</span>'}</td><td>${esc(p.market)}${p.branch ? `<br><small class="muted">${esc(p.branch)}</small>` : ''}</td>${cells}${A ? `<td>${p.liaison ? '' : `<button class="btn sm ghost" type="button" data-rrm="${p.id}" aria-label="Remove ${esc(p.name)} from the committee">Remove</button>`}</td>` : ''}</tr>`;
    };
    const opts = (k) => `<option value="">Not set</option>${d.members.filter(m => !m.liaison).map(m => `<option value="${m.id}" ${d.officers[k] === m.id ? 'selected' : ''}>${esc(m.name)}</option>`).join('')}`;
    main.innerHTML = `${head}<div id="roP" style="display:flex;flex-direction:column;gap:14px;margin-top:12px">
      <div class="kpis"><div class="kpi"><span>Voting Members</span><b>${d.voting}</b><small>${short ? `${short} short of a quorum of ${d.quorum}` : `quorum is ${d.quorum}`}</small></div>
        <div class="kpi"><span>Officers</span><b>${['president', 'secretary', 'treasurer'].filter(k => d.officers[k]).length} of 3</b><small>President, Secretary, Treasurer</small></div>
        ${A ? `<div class="kpi"><span>Meeting Attendance</span><b>${rate === null ? '–' : rate + '%'}</b><small>${d.year}, marked meetings (excused counts)</small></div>` : `<div class="kpi"><span>Departments</span><b>${Object.keys(d.byDept).length}</b><small>represented</small></div>`}</div>
      <div class="panel" style="gap:10px"><div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap"><h2 style="flex:1">Committee Roster</h2>
        ${A ? `<select class="input" id="roY" style="width:auto" aria-label="Year">${[Number(C().S.meta.today.slice(0, 4)), Number(C().S.meta.today.slice(0, 4)) - 1].map(y => `<option ${y === d.year ? 'selected' : ''}>${y}</option>`).join('')}</select><button class="btn sm red" type="button" data-radd>${st.add ? 'Cancel' : '+ Add a member'}</button>` : ''}</div>
        ${A && st.add ? `<div class="trbcard" style="border:2px solid var(--navy)"><b>Add a Member</b>${window.CC_PICK ? window.CC_PICK.picker('ro-pick') : ''}<small class="muted">This turns on Culture Committee on their profile, the same as the switch on their People page.</small></div>` : ''}
        ${d.members.length ? `<div class="tablewrap"><table class="stbl ccroster" style="min-width:${A ? 560 + d.meetings.length * 40 : 480}px"><thead><tr><th>Name</th><th>Department</th><th>Market</th>${A ? d.meetings.map(m => `<th class="c" title="${esc(C().fmtDate(m.date, { weekday: 'short', month: 'short', day: 'numeric' }))}">${mon(m.month)}</th>`).join('') + '<th class="num">Attended</th><th>This Month</th><th></th>' : ''}</tr></thead><tbody>${d.members.map(row).join('')}</tbody></table></div>`
          : '<p class="muted" style="margin:0">No one is on the committee yet.</p>'}
        ${A ? `<small class="muted">Attendance: <span class="ccatt ok">✓</span> attended · <span class="ccatt warn">E</span> excused · <span class="ccatt bad">✕</span> missed · <span class="ccatt">?</span> not marked yet. Tap a box to change it. "This Month" is the report card status (6 hours, 4 outside banking hours, and the meeting). The liaison doesn't count toward quorum.</small>` : '<small class="muted">Hours and attendance are private. Only you and the liaison see your report card.</small>'}</div>
      ${A ? `<div class="panel" style="gap:10px"><h2>Officers</h2><div class="formgrid">${[['president', 'President'], ['secretary', 'Secretary'], ['treasurer', 'Treasurer']].map(([k, l]) => `<div class="field"><label for="ro-${k}">${l}</label><select class="input" id="ro-${k}">${opts(k)}</select></div>`).join('')}</div><small class="muted">The Treasurer reviews budgets and receipts and sees dollar detail. Administrators approve.</small><div><button class="btn sm red" type="button" data-roff>Save Officers</button></div></div>` : ''}
      ${Object.keys(d.byDept).length ? `<div class="panel" style="gap:8px"><h2>Seats by Department</h2><div style="display:flex;flex-wrap:wrap;gap:6px">${Object.entries(d.byDept).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([k, n]) => `<span class="pill">${esc(k)} · ${n}</span>`).join('')}</div><small class="muted">The Culture Committee Guide asks for 3 from Branch Ops and 1 each from the other departments.</small></div>` : ''}
    </div>`;
    wire();
  }

  function wire() {
    const { api, toast, ask } = C();
    const P = document.getElementById('roP'); if (!P) return;
    if (st.add && window.CC_PICK) window.CC_PICK.wirePicker(P, 'ro-pick', async w => {
      if (!w.id) return;
      try { const r = await api('POST', '/cc/roster/members', { employee_id: w.id }); toast(`${r.name} is on the committee.`); st.add = false; } catch (e) { toast(e.message); }
      vRoster();
    });
    P.addEventListener('click', async e => {
      const b = e.target.closest('button'); if (!b) return; const ds = b.dataset;
      if (ds.radd !== undefined) { st.add = !st.add; return vRoster(); }
      if (ds.rcell) {
        const [id, date, cur] = ds.rcell.split('|');
        try { await api('PUT', '/cc/report/attendance', { date, employee_id: Number(id), status: NEXT[cur] || 'present' }); } catch (err) { toast(err.message); }
        return vRoster();
      }
      if (ds.rrm) {
        const m = st.d.members.find(x => x.id === Number(ds.rrm));
        if (!(await ask(`Take ${m.name} off the Culture Committee? Their past attendance and hours stay on record.${m.role ? ` They also stop being ${m.role}.` : ''}`, { yes: 'Remove' }))) return;
        try { await api('DELETE', '/cc/roster/members/' + m.id); toast('Removed from the committee.'); } catch (err) { toast(err.message); }
        return vRoster();
      }
      if (ds.roff !== undefined) {
        const v = k => P.querySelector('#ro-' + k).value || null;
        try { await api('PUT', '/cc/roster/officers', { president: v('president'), secretary: v('secretary'), treasurer: v('treasurer') }); toast('Officers saved.'); } catch (err) { toast(err.message); }
        return vRoster();
      }
    });
    P.addEventListener('change', e => { if (e.target.id === 'roY') { st.year = Number(e.target.value); vRoster(); } });
  }

  window.CC_MODS.push({
    name: 'ccroster',
    routes: [[/^#\/cc\/roster$/, vRoster]],
    ccTabs: () => (C().can('ccroster.view') ? [['roster', '#/cc/roster', 'Members', 1]] : []),
    tools: () => [['ccroster.manage', '#/cc/roster', 'people', 'Culture Committee Roster']]
  });
})();
