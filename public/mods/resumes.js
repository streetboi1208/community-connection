/* Résumés for everyone + supervisor team overviews (Eddie, Dec 13 2026).
   Admin: #/admin/resumes (employee résumés: open, download one, download many as a zip or one PDF to print, email each
   person their own) and #/admin/resumes/team (supervisor overviews by year or quarter: open, download, email).
   Supervisors: #/team, a year or quarter view of the people who report to them. */
(function () {
  const C = () => window.CC;
  const st = { q: '', market: '', dept: '', withHours: false, sel: new Set(), year: null, quarter: '' };
  const css = document.createElement('style');
  css.textContent = `.rsbar{display:flex;flex-wrap:wrap;gap:8px;align-items:center;margin:12px 0}.rsbar .input{width:auto;max-width:240px}
.rsbulk{position:sticky;bottom:calc(var(--tabbar-h,0px) + 8px);z-index:5;display:flex;flex-wrap:wrap;gap:8px;align-items:center;background:#fff;border:1px solid var(--line);border-radius:12px;padding:10px 12px;box-shadow:0 4px 16px rgba(0,0,0,.08);margin-top:12px}
.rsbulk b{flex:1;min-width:140px}
.rsq{display:grid;grid-template-columns:repeat(4,1fr);gap:10px;align-items:end;height:150px;margin:8px 0 4px}
.rsq div{display:flex;flex-direction:column;justify-content:flex-end;align-items:center;gap:4px;height:100%}
.rsq i{display:block;width:70%;max-width:80px;background:var(--navy,#26337a);border-radius:6px 6px 0 0;min-height:3px}.rsq i.off{background:#c5cae6}
.rsq small{color:var(--muted)}
.rsnote{background:var(--surface-2,#f3f4f6);border-radius:10px;padding:10px 12px;margin:8px 0}`;
  document.head.appendChild(css);

  const yearPick = (y, q) => {
    const now = Number(new Date().getFullYear());
    return `<select class="input" id="rsY" aria-label="Year">${[now, now - 1, now - 2].map(v => `<option ${v === y ? 'selected' : ''}>${v}</option>`).join('')}</select>
      <select class="input" id="rsQ" aria-label="Quarter"><option value="">Whole year</option>${[1, 2, 3, 4].map(v => `<option value="${v}" ${String(q) === String(v) ? 'selected' : ''}>Q${v}</option>`).join('')}</select>`;
  };
  const tabs = on => `<div class="xseg" role="tablist" style="margin:8px 0"><a role="tab" aria-selected="${on === 'r'}" href="#/admin/resumes">Employee résumés</a><a role="tab" aria-selected="${on === 't'}" href="#/admin/resumes/team">Supervisor overviews</a></div>`;
  const emailState = async () => {
    try { const d = await C().get('/admin/email'); return d.service; } catch { return null; }
  };
  const emailLine = sv => !sv ? '' : sv.live
    ? `Email is live: it goes from ${C().esc(sv.from)} to CNB work email addresses only.`
    : `Email isn't sending yet (the culture@cnbtx.com setup with IT isn't finished), so this saves a draft you can send later. Until then, download and print.`;

  // ---------- employee résumés ----------
  async function vList() {
    const { get, esc, main, I, n1 } = C();
    const d = await get('/admin/resumes'); st.d = d;
    const sv = d.canEmail ? await emailState() : null;
    const people = () => d.people.filter(p => (!st.market || p.market_id === Number(st.market)) && (!st.dept || p.department_id === Number(st.dept))
      && (!st.withHours || p.hours > 0) && (!st.q || `${p.first_name} ${p.last_name} ${p.department || ''} ${p.branch || ''}`.toLowerCase().includes(st.q)));
    const paint = () => {
      const list = people();
      const allOn = list.length && list.every(p => st.sel.has(p.id));
      main.innerHTML = `<a class="back" href="#/admin">${I.left}Admin Desk</a><h1>Résumés</h1>
        <p class="muted">Every employee's volunteer résumé, ready to open, download, print or email. Only approved hours count.</p>${tabs('r')}
        <div class="rsbar"><input class="input" id="rsS" placeholder="Find a name, department or branch" value="${esc(st.q)}">
          ${d.markets.length > 1 ? `<select class="input" id="rsM" aria-label="Market"><option value="">All markets</option>${d.markets.map(m => `<option value="${m.id}" ${String(m.id) === st.market ? 'selected' : ''}>${esc(m.name)}</option>`).join('')}</select>` : ''}
          <select class="input" id="rsD" aria-label="Department"><option value="">All departments</option>${d.departments.map(m => `<option value="${m.id}" ${String(m.id) === st.dept ? 'selected' : ''}>${esc(m.name)}</option>`).join('')}</select>
          <label class="chip" style="display:inline-flex;gap:6px;align-items:center"><input type="checkbox" id="rsH" ${st.withHours ? 'checked' : ''}>Has volunteer hours</label></div>
        <div class="tablewrap"><table class="stbl tight"><thead><tr><th><input type="checkbox" id="rsAll" aria-label="Select everyone shown" ${allOn ? 'checked' : ''}></th><th>Name</th><th>Department / branch</th><th style="text-align:right">${d.year}</th><th style="text-align:right">All time</th><th>Work email</th><th></th></tr></thead><tbody>
        ${list.map(p => `<tr><td><input type="checkbox" data-sel="${p.id}" ${st.sel.has(p.id) ? 'checked' : ''} aria-label="Select ${esc(p.first_name + ' ' + p.last_name)}"></td>
          <td><b>${esc(p.first_name + ' ' + p.last_name)}</b>${p.title ? `<br><small class="muted">${esc(p.title)}</small>` : ''}</td>
          <td><small>${esc([p.department, p.branch].filter(Boolean).join(' · ') || p.market)}</small></td>
          <td style="text-align:right">${n1(p.year_hours)}</td><td style="text-align:right"><b>${n1(p.hours)}</b></td>
          <td>${p.has_work_email ? (p.email_off ? '<small class="muted">Turned off</small>' : '<span class="pill ok">Yes</span>') : '<small class="muted">None</small>'}</td>
          <td style="white-space:nowrap"><a class="btn sm ghost" href="/api/admin/resumes/${p.id}/pdf" target="_blank" rel="noopener">Open</a> <button class="btn sm ghost" type="button" data-one="${p.id}">Download</button></td></tr>`).join('') || '<tr><td colspan="7" class="muted">No one matches.</td></tr>'}
        </tbody></table></div>
        <div class="rsbulk"><b>${st.sel.size ? `${st.sel.size} selected` : `${list.length} shown`}</b>
          <button class="btn sm ghost" type="button" data-bulk="zip">${I.download}Download ${st.sel.size ? 'selected' : 'all shown'} (zip)</button>
          <button class="btn sm ghost" type="button" data-bulk="pdf">One PDF to print</button>
          ${d.canEmail ? `<button class="btn sm red" type="button" data-email>Email each person their résumé</button>` : ''}</div>
        ${d.canEmail ? `<p class="rsnote"><small>${esc(emailLine(sv))} The email goes to everyone in the market and department picked above who has a CNB work email and hasn't turned emails off. Each person gets only their own résumé. You'll see the count and can send yourself a test first.</small></p>` : ''}
        <p class="muted"><small>Most employees don't use work email, so "One PDF to print" puts everyone on separate pages to hand out. Employees can always open their own under More > Volunteer résumé.</small></p>`;
      wire(list);
    };
    const wire = list => {
      const { toast, download, api, go, ask } = C();
      const on = (id, ev, f) => { const el = document.getElementById(id); if (el) el.addEventListener(ev, f); };
      on('rsS', 'input', e => { st.q = e.target.value.trim().toLowerCase(); const pos = e.target.selectionStart; paint(); const s = document.getElementById('rsS'); s.focus(); s.setSelectionRange(pos, pos); });
      on('rsM', 'change', e => { st.market = e.target.value; paint(); });
      on('rsD', 'change', e => { st.dept = e.target.value; paint(); });
      on('rsH', 'change', e => { st.withHours = e.target.checked; paint(); });
      on('rsAll', 'change', e => { list.forEach(p => (e.target.checked ? st.sel.add(p.id) : st.sel.delete(p.id))); paint(); });
      main.querySelectorAll('[data-sel]').forEach(b => b.addEventListener('change', () => { const id = Number(b.dataset.sel); b.checked ? st.sel.add(id) : st.sel.delete(id); paint(); }));
      main.querySelectorAll('[data-one]').forEach(b => b.addEventListener('click', () => { const p = d.people.find(x => x.id === Number(b.dataset.one)); download(`/admin/resumes/${p.id}/pdf?download=1`, `CNB Volunteer Resume - ${p.first_name} ${p.last_name}.pdf`); }));
      main.querySelectorAll('[data-bulk]').forEach(b => b.addEventListener('click', async () => {
        const ids = st.sel.size ? [...st.sel] : list.map(p => p.id);
        if (!ids.length) return toast('No one to download.');
        if (ids.length > d.maxBulk) return toast(`That's more than ${d.maxBulk} at once. Narrow the list.`);
        b.disabled = true; toast(`Making ${ids.length} résumé${ids.length === 1 ? '' : 's'}. Big lists take a minute.`);
        await download(`/admin/resumes/bulk?format=${b.dataset.bulk}&ids=${ids.join(',')}`, `CNB Volunteer Resumes.${b.dataset.bulk}`);
        b.disabled = false;
      }));
      const em = main.querySelector('[data-email]');
      if (em) em.addEventListener('click', async () => {
        const audience = { markets: st.market ? [Number(st.market)] : [], departments: st.dept ? [Number(st.dept)] : [] };
        if (!(await ask('Start an email that sends each person their own résumé? It opens as a draft so you can check who gets it, preview it and send yourself a test.', { yes: 'Start the email', danger: false }))) return;
        try { const r = await api('POST', '/admin/resumes/email-draft', { kind: 'resume', audience }); go('#/admin/email/' + r.id); } catch (err) { toast(err.message); }
      });
    };
    paint();
  }

  // ---------- supervisor overviews (admin) ----------
  async function vTeams() {
    const { get, esc, main, I } = C();
    st.year = st.year || new Date().getFullYear();
    const [d, r0] = await Promise.all([get('/admin/team'), get('/admin/resumes')]);
    const sv = r0.canEmail ? await emailState() : null;
    const qs = () => `year=${st.year}${st.quarter ? '&quarter=' + st.quarter : ''}`;
    main.innerHTML = `<a class="back" href="#/admin">${I.left}Admin Desk</a><h1>Résumés</h1>
      <p class="muted">A year or quarter overview for each supervisor of how the people who report to them volunteered. A supervisor's team comes from the HR reporting lines, every level down, so nobody sees anyone else's people.</p>${tabs('t')}
      ${!r0.managersLoaded ? `<div class="note">Reporting lines aren't loaded yet. Add each person's manager in the HR roster import (Data imports) or under Departments and managers, and supervisors will show up here.</div>` : ''}
      <div class="rsbar">${yearPick(st.year, st.quarter)}<span style="flex:1"></span>
        ${d.supervisors.length ? `<button class="btn sm ghost" type="button" id="rsTz">${I.download}Download all (zip)</button>` : ''}
        ${r0.canEmail && d.supervisors.length ? `<button class="btn sm red" type="button" id="rsTe">Email each supervisor their overview</button>` : ''}</div>
      ${r0.canEmail ? `<p class="rsnote"><small>${esc(emailLine(sv))} Each supervisor gets only their own team. Clear this with HR before the first send.</small></p>` : ''}
      <div class="tablewrap"><table class="stbl tight"><thead><tr><th>Supervisor</th><th>Department</th><th style="text-align:right">Direct reports</th><th></th></tr></thead><tbody>
      ${d.supervisors.map(s => `<tr><td><b>${esc(s.first_name + ' ' + s.last_name)}</b>${s.title ? `<br><small class="muted">${esc(s.title)}</small>` : ''}</td><td><small>${esc(s.department || s.market)}</small></td><td style="text-align:right">${s.direct}</td>
        <td style="white-space:nowrap"><a class="btn sm ghost" href="#/admin/resumes/team/${s.id}">View</a> <a class="btn sm ghost" data-pdf href="/api/admin/team/${s.id}/pdf?${qs()}" target="_blank" rel="noopener">PDF</a></td></tr>`).join('') || '<tr><td colspan="4" class="muted">No supervisors yet.</td></tr>'}
      </tbody></table></div>`;
    const re = () => { st.year = Number(document.getElementById('rsY').value); st.quarter = document.getElementById('rsQ').value; vTeams(); };
    document.getElementById('rsY').addEventListener('change', re);
    document.getElementById('rsQ').addEventListener('change', re);
    const z = document.getElementById('rsTz');
    if (z) z.addEventListener('click', async () => { z.disabled = true; C().toast('Making the overviews. This can take a minute.'); await C().download(`/admin/team/bulk?${qs()}&ids=${d.supervisors.map(s => s.id).join(',')}`, `CNB Team Overviews.zip`); z.disabled = false; });
    const e = document.getElementById('rsTe');
    if (e) e.addEventListener('click', async () => {
      const label = st.quarter ? `Q${st.quarter} ${st.year}` : String(st.year);
      if (!(await C().ask(`Start an email that sends each supervisor their own team overview for ${label}? It opens as a draft so you can check who gets it and send yourself a test.`, { yes: 'Start the email', danger: false }))) return;
      try { const r = await C().api('POST', '/admin/resumes/email-draft', { kind: 'team', year: st.year, quarter: st.quarter || null, audience: {} }); C().go('#/admin/email/' + r.id); } catch (err) { C().toast(err.message); }
    });
  }

  // ---------- one team (supervisor's own, or an admin viewing one) ----------
  async function vTeam(adminId) {
    const { get, esc, main, I, n1, money } = C();
    st.year = st.year || new Date().getFullYear();
    const qs = `year=${st.year}${st.quarter ? '&quarter=' + st.quarter : ''}`;
    const base = adminId ? `/admin/team/${adminId}` : '/team';
    let t;
    try { t = await get(`${base}?${qs}`); } catch (err) { main.innerHTML = `<h1>My Team's Volunteering</h1><p class="muted">${esc(err.message)}</p>`; return; }
    const T = t.totals; const maxQ = Math.max(1, ...t.quarters.map(q => q.hours));
    const mname = `${t.manager.first_name} ${t.manager.last_name}`;
    main.innerHTML = (adminId ? `<a class="back" href="#/admin/resumes/team">${I.left}Supervisor overviews</a><h1>${esc(mname)}'s Team</h1>` : `<a class="back" href="#/more">${I.left}More</a><h1>My Team's Volunteering</h1>`)
      + `<p class="muted">The people who report to ${adminId ? esc(t.manager.first_name) : 'you'}${T.people > T.direct ? ', directly or through their managers' : ''}. Approved hours only. ${esc(t.period.long)}.</p>
      <div class="rsbar">${yearPick(t.period.year, t.period.quarter || '')}<span style="flex:1"></span><a class="btn sm red" href="/api${base}/pdf?${qs}" target="_blank" rel="noopener">Open PDF</a><button class="btn sm ghost" type="button" id="rsDl">${I.download}Download</button></div>
      <div class="kpis"><div class="kpi"><span>Volunteer hours</span><b>${n1(T.hours)}</b><small>${esc(t.period.label)}</small></div>
        <div class="kpi"><span>Took part</span><b>${T.participated} of ${T.people}</b><small>${T.pct}% participation</small></div>
        <div class="kpi"><span>Activities</span><b>${T.activities}</b><small>${t.orgs.length} organization${t.orgs.length === 1 ? '' : 's'}</small></div>
        <div class="kpi"><span>Community impact</span><b>${money(T.impact)}</b><small>at $${T.rate}/hr</small></div></div>
      <div class="panel" style="margin-top:14px"><h2>${t.period.year} by Quarter</h2><div class="rsq">${t.quarters.map(q => `<div><b>${n1(q.hours)} h</b><i class="${t.period.quarter && t.period.quarter !== q.q ? 'off' : ''}" style="height:${Math.max(3, q.hours / maxQ * 100)}px"></i><small>Q${q.q} · ${q.people} ${q.people === 1 ? 'person' : 'people'}</small></div>`).join('')}</div></div>
      <div class="panel" style="margin-top:14px"><h2>Your Team, ${esc(t.period.label)}</h2>
        <div class="tablewrap"><table class="stbl tight"><thead><tr><th>Name</th><th>Role</th><th style="text-align:right">Activities</th><th style="text-align:right">${esc(t.period.label)}</th>${t.period.quarter ? `<th style="text-align:right">${t.period.year}</th>` : ''}</tr></thead><tbody>
        ${t.people.map(p => `<tr><td><b>${esc(p.first_name + ' ' + p.last_name)}</b>${p.direct ? '' : ' <small class="muted">(indirect)</small>'}</td><td><small>${esc([p.title, p.branch || p.department].filter(Boolean).join(' · '))}</small></td><td style="text-align:right">${p.activities}</td><td style="text-align:right"><b>${n1(p.hours)}</b></td>${t.period.quarter ? `<td style="text-align:right">${n1(p.year_hours)}</td>` : ''}</tr>`).join('') || '<tr><td colspan="5" class="muted">No one yet.</td></tr>'}
        </tbody></table></div></div>
      ${t.orgs.length ? `<div class="panel" style="margin-top:14px"><h2>Where the Team Served</h2>${t.orgs.map(o => `<div class="row"><span class="grow">${esc(o.org)}</span><small class="muted">${o.people} ${o.people === 1 ? 'person' : 'people'}</small>&nbsp;<b>${n1(o.hours)} h</b></div>`).join('')}</div>` : ''}`;
    const re = () => { st.year = Number(document.getElementById('rsY').value); st.quarter = document.getElementById('rsQ').value; vTeam(adminId); };
    document.getElementById('rsY').addEventListener('change', re);
    document.getElementById('rsQ').addEventListener('change', re);
    document.getElementById('rsDl').addEventListener('click', () => C().download(`${base}/pdf?${qs}&download=1`, `CNB Team Volunteer Overview ${t.period.label}.pdf`));
  }

  window.CC_MODS.push({
    name: 'resumes',
    routes: [[/^#\/admin\/resumes$/, vList], [/^#\/admin\/resumes\/team$/, vTeams], [/^#\/admin\/resumes\/team\/(\d+)$/, id => vTeam(Number(id))], [/^#\/team$/, () => vTeam(null)]],
    tools: () => [['resumes.manage', '#/admin/resumes', 'doc', 'Résumés and Team Overviews']]
  });
})();
