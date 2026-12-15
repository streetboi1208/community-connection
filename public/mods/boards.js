/* Board Service in one place (Eddie, Dec 15 2026): what you can do as a board member, your seats, logging hours and your
   board hours on one page (#/boards), and everything coordinators do for board members on one page (#/admin/boards):
   seats and hours waiting, everyone on a board, adding a seat for someone, ending a seat, and the CRA export.
   Server: src/modules/boards.js plus the existing board seat and board hour routes. */
(function () {
  const C = () => window.CC;
  const css = document.createElement('style');
  css.textContent = `.bdhow{display:grid;grid-template-columns:repeat(auto-fit,minmax(210px,1fr));gap:10px;margin:0;padding:0;list-style:none;counter-reset:bd}
.bdhow li{counter-increment:bd;background:var(--surface);border:1px solid var(--line);border-radius:12px;padding:12px 14px 12px 50px;position:relative;font-size:.92rem;line-height:1.35}
.bdhow li::before{content:counter(bd);position:absolute;left:12px;top:12px;width:28px;height:28px;border-radius:50%;background:var(--navy,#26337a);color:#fff;display:grid;place-items:center;font-weight:700;font-size:.9rem}
.bdhow b{display:block;margin-bottom:2px}
.bdrow{display:flex;gap:10px;align-items:center;padding:10px 0;border-top:1px solid var(--line)}.bdrow:first-child{border-top:0}.bdrow .grow{flex:1;min-width:0}
.bdwait{border-left:3px solid var(--red);background:var(--surface);border-radius:8px;padding:10px 12px;display:flex;flex-direction:column;gap:6px}
.bdtabs{display:flex;gap:6px;flex-wrap:wrap}`;
  document.head.appendChild(css);

  // ---------- employee: Board Service ----------
  async function vBoards() {
    const { get, esc, main, I, band, fmtDate, n1, n2, hrs, boardSeats } = C();
    const [{ seats }, mine] = await Promise.all([get('/my-boards'), get('/my-board-hours')]);
    const rate = mine.rate;
    const ST = { approved: '<span class="pill ok">Approved</span>', pending: '<span class="pill warn">In review</span>', rejected: '<span class="pill">Not approved</span>' };
    main.innerHTML = band(`<h1>Board Service</h1><p>Everything for the nonprofit boards and committees you serve on, in one place.</p>`)
      + `<div style="display:flex;flex-direction:column;gap:14px;margin-top:12px">
      <section class="panel" style="gap:10px"><h2>What You Can Do as a Board Member</h2>
        <ol class="bdhow">
          <li><b>Add your seat</b>The board, your title and when you started. A coordinator approves it. That makes you a board member in the app.</li>
          <li><b>Log board hours</b>Board meetings, committee work and other service, any time. No photo needed. A coordinator confirms each entry.</li>
          <li><b>Earn points</b>${rate ? `${rate} point an hour, any time of day.` : 'Board points are turned off right now.'} Board hours are kept apart from volunteer hours.</li>
          <li><b>Get credit</b>Approved seats show on your volunteer résumé and in CRA reports. On the 1st of each month we remind you to log last month's board time.</li>
        </ol>
        <div class="btnrow">${seats.length ? `<a class="btn red" href="#/log/board">${I.plus}Log board hours</a>` : ''}<a class="btn ghost" href="#/resume">${I.doc || ''}Volunteer résumé</a></div></section>
      <div class="kpis"><div class="kpi"><span>Boards You're On</span><b>${seats.length}</b></div><div class="kpi"><span>Board Hours This Year</span><b>${hrs(mine.ytdMinutes)}</b></div>${rate ? `<div class="kpi"><span>Board Points This Year</span><b>${n2(mine.ytdPoints)}</b></div>` : ''}</div>
      <div class="panel" id="seats"></div>
      <section class="panel" style="gap:6px"><h2>Your Board Hours</h2>
        ${mine.rows.length ? mine.rows.map(h => `<div class="bdrow"><div class="grow"><b>${esc(h.org_name)}</b><br><small class="muted">${fmtDate(h.date, { month: 'short', day: 'numeric', year: 'numeric' })} · ${n1(h.minutes / 60)} hrs${h.details ? ' · ' + esc(h.details) : ''}${h.decision_note ? ' · ' + esc(h.decision_note) : ''}</small></div>${ST[h.status] || ''}</div>`).join('')
          : `<p class="muted" style="margin:0">${seats.length ? 'Nothing logged in the last 12 months yet.' : 'Once a coordinator approves your seat, the hours you log show here.'}</p>`}
      </section></div>`;
    boardSeats();
  }

  // ---------- coordinators: Board Service ----------
  const st = { tab: 'waiting', q: '', found: null, addFor: null };
  async function vAdmin() {
    const { get, api, esc, main, I, band, fmtDate, n1, hrs, toast, can, download, ask } = C();
    const d = await get('/admin/boards');
    const [ap, bs] = d.canApprove ? await Promise.all([get('/admin/approvals'), get('/admin/board-seats?status=pending')]) : [{ board: [] }, { rows: [] }];
    const board = ap.board || [], pend = bs.rows || [];
    const waitN = board.length + pend.length;
    const craPills = x => `${x.cra_lmi ? '<span class="pill">Serves LMI</span> ' : ''}${x.cra_finance ? '<span class="pill">Financial knowledge</span> ' : ''}${x.cra_lmi && x.cra_finance ? '<span class="pill ok">CRA qualifying</span>' : ''}`;
    const decide = `<div class="btnrow"><button class="btn sm red" data-ok>Approve</button><input class="input" style="flex:1;min-width:160px" placeholder="Reason (needed to decline)" maxlength="300" data-note><button class="btn sm ghost" data-no>Decline</button></div>`;
    const tabs = [['waiting', `Waiting${waitN ? ` (${waitN})` : ''}`], ['members', `Board Members (${d.members.length})`]].filter(([k]) => k !== 'waiting' || d.canApprove);
    if (!tabs.some(([k]) => k === st.tab)) st.tab = tabs[0][0];
    const people = new Set(d.members.map(x => x.employee_id)).size;
    const orgs = new Set(d.members.map(x => x.org_name.toLowerCase())).size;
    const ytd = d.members.reduce((a, x) => a + x.ytd_min, 0);
    let body = '';
    if (st.tab === 'waiting') {
      body = `<h2>Board Seats to Review</h2><p class="muted" style="margin:0">Seats employees added. Approving one makes them a board member, so they can log board hours. Approved seats go on the CRA board seat export.</p>
        ${pend.length ? pend.map(x => `<div class="panel" data-bs="${x.id}"><div class="btnrow" style="justify-content:space-between"><b>${esc(x.first_name + ' ' + x.last_name)}</b><small class="muted">${esc(x.branch || '')} · ${esc(x.market)}</small></div>
          <div><b>${esc(x.title)}</b>, ${esc(x.org_name)} · ${fmtDate(x.start_date, { month: 'short', year: 'numeric' })} – ${x.is_current ? 'present' : fmtDate(x.end_date, { month: 'short', year: 'numeric' })}</div>
          <p class="muted" style="margin:0">${esc(x.description || '')}</p>${craPills(x) ? `<div>${craPills(x)}</div>` : ''}${decide}</div>`).join('') : '<div class="panel empty">No board seats waiting.</div>'}
        <h2>Board Hours to Review</h2><p class="muted" style="margin:0">Time board members logged for an approved seat. No photo needed.</p>
        ${board.length ? board.map(h => `<div class="panel" data-bh="${h.id}"><div class="btnrow" style="justify-content:space-between"><b>${esc(h.first_name + ' ' + h.last_name)}</b><small class="muted">${esc(h.branch || '')} · ${esc(h.market)}</small></div>
          <div>${fmtDate(h.date, { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' })} · <b>${hrs(h.minutes)} hours</b> · ${esc(h.title)}, ${esc(h.org_name)}</div>
          <p class="muted" style="margin:0">${esc(h.details || '')}</p>${decide}</div>`).join('') : '<div class="panel empty">No board hours waiting.</div>'}`;
    } else {
      const q = st.q.toLowerCase();
      const shown = q ? d.members.filter(x => `${x.first_name} ${x.last_name} ${x.org_name} ${x.title} ${x.market} ${x.branch || ''}`.toLowerCase().includes(q)) : d.members;
      body = `<div class="panel" style="gap:10px"><div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap"><h2 style="flex:1">Everyone on a Board</h2><input class="input" type="search" id="bdQ" value="${esc(st.q)}" placeholder="Search person or board" aria-label="Search person or board" style="max-width:260px"></div>
        ${shown.length ? `<div class="tablewrap"><table class="stbl tight" style="min-width:640px"><thead><tr><th>Person</th><th>Board</th><th>Since</th><th class="num">Hours This Year</th><th>Last Logged</th><th>CRA</th><th></th></tr></thead><tbody>
        ${shown.map(x => `<tr><td><a href="#/admin/person/${x.employee_id}">${esc(x.first_name + ' ' + x.last_name)}</a><br><small class="muted">${esc([x.branch, x.market].filter(Boolean).join(' · '))}</small></td><td><b>${esc(x.org_name)}</b><br><small class="muted">${esc(x.title)}</small></td>
          <td>${fmtDate(x.start_date, { month: 'short', year: 'numeric' })}</td><td class="num">${n1(x.ytd_min / 60)}</td><td>${x.last_logged ? fmtDate(x.last_logged, { month: 'short', day: 'numeric' }) : '<span class="muted">Never</span>'}</td>
          <td>${x.cra_lmi && x.cra_finance ? '<span class="pill ok">Qualifying</span>' : ''}</td><td>${d.canApprove ? `<button class="btn sm ghost" type="button" data-end="${x.employee_id}|${x.id}" data-nm="${esc(x.first_name + ' ' + x.last_name)}" data-org="${esc(x.org_name)}">Ended</button>` : ''}</td></tr>`).join('')}</tbody></table></div>`
          : `<p class="muted" style="margin:0">${q ? 'Nobody matches that search.' : 'Nobody is on a board yet.'}</p>`}</div>
        ${d.canApprove && can('people.view') ? `<div class="panel" style="gap:10px"><h2>Add a Seat for Someone</h2><p class="muted" style="margin:0">Adds the seat already approved, so they can log board hours right away.</p>
          <div class="btnrow"><input class="input" type="search" id="bdFind" placeholder="Find an employee by name" aria-label="Find an employee by name" style="flex:1;min-width:200px" value="${esc(st.find || '')}"><button class="btn ghost" type="button" id="bdFindGo">${I.search || ''}Find</button></div>
          ${st.found ? (st.found.length ? `<div>${st.found.map(p => `<div class="bdrow"><div class="grow"><b>${esc(p.first_name + ' ' + p.last_name)}</b><br><small class="muted">${esc([p.branch, p.market].filter(Boolean).join(' · '))}</small></div>${st.addFor === p.id ? '' : `<button class="btn sm red" type="button" data-addfor="${p.id}">Add a seat</button>`}</div>
            ${st.addFor === p.id ? `<form class="formgrid" id="bdAdd" data-emp="${p.id}"><div class="field"><label for="bdo">Organization</label><input class="input" id="bdo" name="org_name" maxlength="120" required></div>
              <div class="field"><label for="bdt">Title</label><input class="input" id="bdt" name="title" maxlength="80" placeholder="Board member, treasurer…" required></div>
              <div class="field"><label for="bdd">Since</label><input class="input" type="date" id="bdd" name="start_date" max="${C().S.meta.today}" required></div>
              <div class="field" style="align-self:end"><button class="btn red" type="submit">Add board seat</button></div><p class="err" hidden style="grid-column:1/-1"></p></form>` : ''}`).join('')}</div>` : '<p class="muted" style="margin:0">Nobody found by that name.</p>') : ''}</div>` : ''}`;
    }
    main.innerHTML = band(`<h1>Board Service</h1><p>Board seats, board hours and board members, all in one place.${d.scope === 'market' ? ` Showing ${esc(C().S.me.market)} only.` : ''}</p>`)
      + `<div id="bdA" style="display:flex;flex-direction:column;gap:14px;margin-top:12px">
      <div class="kpis"><div class="kpi"><span>Board Members</span><b>${people}</b></div><div class="kpi"><span>Boards</span><b>${orgs}</b></div><div class="kpi"><span>Board Hours This Year</span><b>${n1(ytd / 60)}</b></div>${d.canApprove ? `<div class="kpi"><span>Waiting on You</span><b${waitN ? ' style="color:var(--red)"' : ''}>${waitN}</b></div>` : ''}</div>
      <div class="bdtabs" role="tablist">${tabs.map(([k, l]) => `<button class="chip" type="button" role="tab" data-bdtab="${k}" aria-pressed="${st.tab === k}" aria-selected="${st.tab === k}">${l}</button>`).join('')}
        ${d.canExport ? '<button class="btn sm ghost" type="button" id="bdCsv" style="margin-left:auto">Export board seats (CRA)</button>' : ''}</div>
      ${body}
      <small class="muted">Board hours earn ${d.rate ? d.rate + ' point an hour' : 'no points (turned off in Settings)'} and stay apart from volunteer hours. Board members get a reminder each month to log last month's board time (App Notifications).</small></div>`;
    const A = document.getElementById('bdA');
    const act = async (path, decision, note) => { try { await api('POST', path, { decision, note }); toast(decision === 'approved' ? 'Approved.' : 'Declined.'); vAdmin(); } catch (err) { toast(err.message); } };
    A.querySelectorAll('[data-bs],[data-bh]').forEach(p => {
      const path = p.dataset.bs ? `/admin/board-seats/${p.dataset.bs}/decide` : `/admin/board-hours/${p.dataset.bh}/decide`;
      p.querySelector('[data-ok]').addEventListener('click', () => act(path, 'approved', p.querySelector('[data-note]').value));
      p.querySelector('[data-no]').addEventListener('click', () => act(path, 'rejected', p.querySelector('[data-note]').value));
    });
    A.querySelectorAll('[data-bdtab]').forEach(b => b.addEventListener('click', () => { st.tab = b.dataset.bdtab; vAdmin(); }));
    const csv = document.getElementById('bdCsv'); if (csv) csv.addEventListener('click', () => download('/admin/board-seats?format=csv', 'board-seats.csv'));
    const qi = document.getElementById('bdQ'); if (qi) qi.addEventListener('change', () => { st.q = qi.value; vAdmin(); });
    A.querySelectorAll('[data-end]').forEach(b => b.addEventListener('click', async () => {
      if (!await ask(`Mark ${b.dataset.nm}'s seat on ${b.dataset.org} as ended today?`, { yes: 'Mark ended', danger: false })) return;
      const [emp, sid] = b.dataset.end.split('|');
      try { await api('POST', `/admin/people/${emp}/board-seats/${sid}/end`); toast('Updated.'); vAdmin(); } catch (err) { toast(err.message); }
    }));
    const find = async () => {
      st.find = document.getElementById('bdFind').value.trim(); st.addFor = null;
      if (st.find.length < 2) { st.found = null; return vAdmin(); }
      try { st.found = (await get('/admin/people?q=' + encodeURIComponent(st.find))).rows.slice(0, 8); } catch (err) { toast(err.message); st.found = []; }
      vAdmin();
    };
    const fb = document.getElementById('bdFindGo'); if (fb) fb.addEventListener('click', find);
    const fi = document.getElementById('bdFind'); if (fi) fi.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); find(); } });
    A.querySelectorAll('[data-addfor]').forEach(b => b.addEventListener('click', () => { st.addFor = Number(b.dataset.addfor); vAdmin(); }));
    const af = document.getElementById('bdAdd');
    if (af) {
      af.org_name.focus();
      af.addEventListener('submit', async e => {
        e.preventDefault();
        try { await api('POST', `/admin/people/${af.dataset.emp}/board-seats`, { org_name: af.org_name.value, title: af.title.value, start_date: af.start_date.value }); toast('Board seat added.'); st.addFor = null; st.found = null; st.find = ''; vAdmin(); }
        catch (err) { const p = af.querySelector('.err'); p.textContent = err.message; p.hidden = false; }
      });
    }
  }

  window.CC_MODS.push({
    name: 'boards',
    routes: [[/^#\/boards$/, vBoards], [/^#\/admin\/boards$/, vAdmin]],
    tools: () => [['boards.admin', '#/admin/boards', 'org', 'Board Service', 0, 'Board seats and hours to review, board members, CRA export']]
  });
})();
