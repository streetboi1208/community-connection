'use strict';
/* Dashboard (live), ported from mockup v89's Dashboard screen. app.js calls CCDash.view(main, helpers).
   Data comes from /api/dashboard; the server applies every permission and the hidden-hours rule. */
(function () {
  let st = { by: 'market', market: undefined, timer: null };

  function view(main, H) {
    const { get, api, esc, toast, fmtDate, fmtT, n1, can, ask } = H;
    clearInterval(st.timer);
    const money = x => '$' + Math.round(x).toLocaleString('en-US');
    const num = x => Number(x || 0).toLocaleString('en-US');

    async function load(quiet) {
      const qs = st.market === undefined ? '' : '?market=' + encodeURIComponent(st.market);
      let d;
      try { d = await get('/dashboard' + qs); } catch (e) { if (!quiet) main.innerHTML = `<div class="panel"><p class="err">${esc(e.message)}</p></div>`; return; }
      if (!location.hash.startsWith('#/dashboard')) return;
      if (st.market === undefined) st.market = d.marketId == null ? 'all' : String(d.marketId);
      paint(d);
    }

    function paint(d) {
      const mk = d.marketId == null ? 'all markets' : d.market;
      const wkLabel = `${fmtDate(d.week.start, { month: 'short', day: 'numeric' })} – ${fmtDate(d.week.end, d.week.start.slice(5, 7) === d.week.end.slice(5, 7) ? { day: 'numeric' } : { month: 'short', day: 'numeric' })}`;
      const upd = new Date(d.updated).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
      const rows = d.by[st.by] || [];
      const max = Math.max(1, ...rows.map(r => r[1]));
      const mSel = d.locked ? `<span class="pill">${esc(d.market)}</span>`
        : `<select class="input" id="dMk" aria-label="Market" style="width:auto;min-height:40px">${d.markets.map(m => `<option value="${m.id}" ${String(m.id) === String(d.marketId) ? 'selected' : ''}>${esc(m.name)}</option>`).join('')}<option value="all" ${d.marketId == null ? 'selected' : ''}>All markets</option></select>`;
      const TOP = [['hours', 'Most hours', 'hrs'], ['events', 'Most events', 'events'], ['nonprofits', 'Most nonprofits', 'nonprofits']].filter(c => d.top[c[0]]);
      const revealTxt = d.reveal.at ? new Date(d.reveal.at).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : '';
      const c = d.committee;
      const low = c ? c.rows.filter(x => x.pct != null && x.pct < 75) : [];

      main.innerHTML = `<div style="display:flex;flex-wrap:wrap;gap:10px;align-items:center"><h1 style="flex:1">Dashboard</h1>${mSel}<span class="live">Auto-refreshing · updated ${upd}</span><button class="btn red" id="tvOpen">TV mode</button></div>
      <div class="note ok" style="display:flex;flex-wrap:wrap;gap:8px;align-items:center">Put this on an office TV with <b>TV mode</b>: a full-screen slideshow that changes on its own. It can run with a 6-digit access code, no full login.</div>
      <div class="kpis">
       <div class="kpi"><span>Events this week</span><b>${d.week.events.length}</b><small>${wkLabel}</small></div>
       <div class="kpi"><span>Volunteers still needed</span><b style="color:var(--red)">${d.need}</b><small>open spots this week</small></div>
       <div class="kpi"><span>Signed up, all upcoming</span><b>${num(d.signed)}</b><small>across ${d.upcomingOpps} opportunit${d.upcomingOpps === 1 ? 'y' : 'ies'}</small></div>
       <div class="kpi"><span>Sign-ups missing hours</span><b style="color:var(--red)">${d.missing}</b><small>past events this year, not logged yet${d.canTexts && d.missing ? ' · <a href="#/admin/texting">Send a reminder</a>' : ''}</small></div>
       <div class="kpi"><span>Volunteer hours, ${d.year}</span><b>${n1(d.hours)}</b><small>${n1(d.community)} community · ${n1(d.bank)} CNB events. Only events with "|" in the name count. Board service (${n1(d.boardHours)} hrs) is counted separately.</small></div>
       <div class="kpi"><span>Financial impact, ${d.year}</span><b>${money(d.impact)}</b><small>community hours × $${d.rate}/hr (rate set by admin)</small></div>
      </div>
      <div class="detail">
       <div class="panel"><h2>This week</h2>${d.week.events.length ? d.week.events.map(o => `<div class="vol" style="flex-wrap:wrap;align-items:flex-start"><div class="cal"><div class="m">${fmtDate(o.date, { month: 'short' })}</div><div class="d">${Number(o.date.slice(8))}</div></div><div style="flex:1;min-width:0"><b>${esc(o.title)}</b><br><span class="muted" style="font-size:.8rem">${esc(o.nonprofit || 'Community National Bank')} · ${esc(o.market)}</span>
         ${o.shifts.map(s => `<div style="font-size:.82rem;margin-top:6px"><b style="font-variant-numeric:tabular-nums">${fmtT(s.start)}</b> ${esc(s.label || 'Shift')}: ${s.filled}/${s.cap} ${s.cap - s.filled > 0 ? `<span class="pill warn">need ${s.cap - s.filled}</span>` : '<span class="pill ok">full</span>'}<br><span class="muted">${(s.names || []).map(esc).join(', ') || 'No one yet'}</span></div>`).join('')}</div>
         ${can('rosters.view') || can('kiosk.run') ? `<a class="btn sm ghost" href="#/admin/roster/${o.id}">Roster</a>` : ''}</div>`).join('') : '<div class="muted">No events this week.</div>'}</div>
       <div class="panel"><div style="display:flex;flex-wrap:wrap;gap:8px;align-items:center"><h2 style="flex:1">Volunteer hours by</h2>
         <span class="seg2">${[['market', 'Market'], ['branch', 'Branch'], ['dept', 'Department'], ['officer', 'Officer status']].map(([k, l]) => `<button class="chip" data-dashby="${k}" aria-pressed="${st.by === k}">${l}</button>`).join('')}</span></div>
         <div style="display:flex;flex-direction:column;gap:8px">${rows.map(([k, v]) => `<div class="hbar"><span style="min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap" title="${esc(k)}">${esc(k)}</span><span class="track"><i style="width:${v / max * 100}%"></i></span><b>${n1(v)}</b></div>`).join('') || '<div class="muted">No hours yet.</div>'}</div>
         <small class="muted">Approved hours, Jan 1 to today, ${esc(mk)}. Hours count where each employee works (their profile). Board service and friends and family are not included.</small></div>
      </div>
      <div class="panel"><div style="display:flex;flex-wrap:wrap;gap:8px;align-items:center"><h2 style="flex:1">${d.year} participation by branch</h2><span class="pill ok">${d.participation.pct}% overall · ${d.participation.volunteered} of ${d.participation.roster}</span></div>
       <div style="overflow-x:auto"><table class="stbl"><thead><tr><th>Branch</th><th class="num">On roster</th><th class="num">Volunteered</th><th class="num">Participation</th><th class="num">Hours</th></tr></thead><tbody>${d.participation.rows.map(r => `<tr><td>${esc(r.branch)}</td><td class="num">${r.roster}</td><td class="num">${r.volunteered}</td><td class="num">${r.roster ? `<span class="pill ${r.volunteered / r.roster >= 0.6 ? 'ok' : 'warn'}">${Math.round(r.volunteered / r.roster * 100)}%</span>` : '—'}</td><td class="num">${n1(r.hours)}</td></tr>`).join('')}</tbody></table></div>
       <small class="muted">Volunteered = approved hours on a true volunteer opportunity, one with "|" in its name. Off the Clock, tickets, sponsorships and flexible entries don't count. On roster = active employees in the app. ${d.participation.volunteered} people volunteered in ${d.year} for ${n1(d.hours)} hours.</small></div>
      <div class="panel"><div style="display:flex;flex-wrap:wrap;gap:8px;align-items:center"><h2 style="flex:1">Top volunteers, ${esc(mk)}</h2><span class="pill">Placeholder categories until you send yours</span></div>
       ${TOP.some(([k]) => d.top[k].length) ? `<div class="topcats">${TOP.map(([k, l, u]) => `<div><h3>${l}</h3><ol class="toplist">${d.top[k].map(x => `<li><b>${esc(x.name)}</b><small class="muted">${esc(x.dept)}</small><span>${n1(x.value)} ${u}</span></li>`).join('') || '<li class="muted">No one yet</li>'}</ol></div>`).join('')}</div>` : '<div class="muted">No volunteer hours yet in this market.</div>'}
       <small class="muted">${d.top.hours ? (d.reveal.open ? `Hours standings were revealed ${esc(revealTxt)} and show for everyone until Dec 31.` : `Most hours is for Administrators only. Employees and the TV see it after the reveal (${esc(revealTxt)}).`) : `Most hours stays hidden until the reveal (${esc(revealTxt)}).`} Current employees only; guests are not ranked.</small></div>
      ${c ? `<div class="panel"><div style="display:flex;flex-wrap:wrap;gap:8px;align-items:center"><h2 style="flex:1">Culture Committee, ${esc(mk)}</h2>${low.length ? `<span class="pill warn">${low.length} below 75% attendance</span>` : c.rows.some(x => x.pct != null) ? '<span class="pill ok">Everyone at 75% or better</span>' : '<span class="pill">No app sign-ups yet</span>'}</div>
       ${c.rows.length ? `<div style="overflow-x:auto"><table class="stbl"><thead><tr><th>Member</th>${c.months.map(x => `<th class="num">${x[1]} hrs</th>`).join('')}<th class="num">3-mo hrs</th><th class="num">Events</th><th class="num">Signed up</th><th class="num">Attended</th><th class="num">No-shows</th><th class="num">Showed up</th></tr></thead>
       <tbody>${c.rows.map(x => `<tr><td><b>${esc(x.name)}</b><br><small class="muted">${esc([x.branch, x.dept].filter(Boolean).join(' · '))}</small></td>${x.h.map(v => `<td class="num">${n1(v)}</td>`).join('')}<td class="num"><b>${n1(x.tot)}</b></td><td class="num">${x.events}</td><td class="num">${x.su}</td><td class="num">${x.at}</td><td class="num">${x.ns ? `<b style="color:var(--red)">${x.ns}</b>` : 0}</td><td class="num">${x.pct == null ? '<span class="muted">—</span>' : `<span class="pill ${x.pct < 75 ? 'warn' : 'ok'}">${x.pct}%</span>`}</td></tr>`).join('')}</tbody></table></div>` : '<div class="muted">No committee members in this market. Mark members on their People page.</div>'}
       <small class="muted">${fmtDate(c.from, { month: 'short', day: 'numeric' })} to today. ${esc(c.months[2][1])} is month to date. Events = events with approved hours (including walk-ins and imported history). Showed up = attended ÷ signed up, from app sign-ups only; "—" means no app sign-ups yet. Below 75% is flagged.</small></div>` : ''}
      ${d.isAdmin ? '<div class="panel" id="tvSet"><h2>TV mode setup</h2><p class="muted">Loading…</p></div>' : ''}`;

      main.querySelector('#tvOpen').addEventListener('click', () => { location.href = '/tv' + (st.market && st.market !== 'all' ? '?market=' + st.market : '?market=all'); });
      const sel = main.querySelector('#dMk');
      if (sel) sel.addEventListener('change', () => { st.market = sel.value; load(); });
      main.querySelectorAll('[data-dashby]').forEach(b => b.addEventListener('click', () => { st.by = b.dataset.dashby; paint(d); }));
      if (d.isAdmin) tvSetup();
    }

    // Administrators: pairing code, paired TVs, committee slide, hours reveal.
    async function tvSetup(newCode) {
      const box = main.querySelector('#tvSet'); if (!box) return;
      let t; try { t = await get('/dashboard/tv'); } catch (e) { box.innerHTML = `<h2>TV mode setup</h2><p class="err">${esc(e.message)}</p>`; return; }
      const when = iso => new Date(iso).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
      const local = iso => { const d = new Date(iso); const p = n => String(n).padStart(2, '0'); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`; };
      box.innerHTML = `<h2>TV mode setup</h2>
        <p class="muted" style="margin-top:0">On the office TV's browser, open <b>${esc(location.host)}/tv</b> and type the 6-digit code once. The TV stays connected after that. No one signs in on the TV.</p>
        ${newCode ? `<div class="note ok"><div>TV code: <b style="font-family:var(--display);font-size:1.8rem;letter-spacing:.18em">${esc(newCode.code)}</b></div><div>Works until ${when(newCode.expires)}. Write it down now: it won't show again. Make a new one anytime.</div></div>` : ''}
        <div class="btnrow" style="flex-wrap:wrap">
          <span>${t.code ? (t.code.locked ? '<span class="pill warn">Code locked after too many wrong tries</span>' : t.code.active ? `<span class="pill ok">Code active until ${when(t.code.expires)}</span>` : '<span class="pill">Code expired</span>') : '<span class="pill">No code yet</span>'}</span>
          <button class="btn sm red" id="tvCode">${t.code ? 'Make a new TV code' : 'Make a TV code'}</button>
        </div>
        <h3 style="margin:14px 0 6px">Connected TVs (${t.devices.length})</h3>
        ${t.devices.length ? `<div class="tablewrap"><table class="stbl tight"><thead><tr><th>Screen</th><th>Connected</th><th>Last seen</th></tr></thead><tbody>${t.devices.map(x => `<tr><td>${esc(x.label || 'Unnamed TV')}</td><td>${when(x.paired_at)}</td><td>${when(x.last_seen)}</td></tr>`).join('')}</tbody></table></div>
          <button class="btn sm ghost" id="tvOff" style="margin-top:8px">Disconnect all TVs</button>` : '<p class="muted" style="margin:0">None yet.</p>'}
        <h3 style="margin:14px 0 6px">Slides</h3>
        <label class="toggle"><input type="checkbox" id="tvComm" ${t.committee ? 'checked' : ''}><span class="sw"></span><small>Show the Culture Committee slide (names and attendance). Use it only on screens the committee sees.</small></label>
        <div class="field" style="margin-top:10px"><label for="tvRev">Volunteer-hours reveal (names and hours show for everyone from this time until Dec 31)</label>
          <div class="btnrow"><input class="input" type="datetime-local" id="tvRev" value="${t.reveal.at ? local(t.reveal.at) : ''}" style="width:auto"><button class="btn sm ghost" id="tvRevSave">Save reveal</button></div>
          <small class="muted">${t.reveal.open ? 'Revealed now.' : 'Hidden now.'} Training, branch challenge, ticketed events and raffle slides join the TV when those modules go live.</small></div>`;
      box.querySelector('#tvCode').addEventListener('click', async () => {
        if (t.code && t.code.active && !(await ask('Make a new TV code? The old code stops working. TVs already connected stay connected.', { yes: 'Make a new code', danger: false }))) return;
        try { tvSetup(await api('POST', '/dashboard/tv/code')); } catch (e) { toast(e.message); }
      });
      const off = box.querySelector('#tvOff');
      if (off) off.addEventListener('click', async () => {
        if (!(await ask('Disconnect every TV? Each one will need the current code again.', { yes: 'Disconnect all' }))) return;
        try { const r = await api('POST', '/dashboard/tv/disconnect'); toast(`${r.devices} TV${r.devices === 1 ? '' : 's'} disconnected.`); tvSetup(); } catch (e) { toast(e.message); }
      });
      box.querySelector('#tvComm').addEventListener('change', async e => {
        try { await api('PUT', '/dashboard/tv/settings', { committee: e.target.checked }); toast(e.target.checked ? 'Committee slide added. It shows names and attendance, so use it on screens only the committee sees.' : 'Committee slide removed from the slideshow.'); } catch (err) { toast(err.message); }
      });
      box.querySelector('#tvRevSave').addEventListener('click', async () => {
        const v = box.querySelector('#tvRev').value; if (!v) return toast('Pick a date and time.');
        try { await api('PUT', '/dashboard/tv/settings', { reveal_at: new Date(v).toISOString() }); toast('Reveal saved.'); load(true); } catch (err) { toast(err.message); }
      });
    }

    main.innerHTML = '<p class="muted">Loading…</p>';
    load();
    // Auto-refresh every 5 minutes while the dashboard is open.
    st.timer = setInterval(() => { if (location.hash.startsWith('#/dashboard') && !document.hidden) load(true); else if (!location.hash.startsWith('#/dashboard')) clearInterval(st.timer); }, 5 * 60 * 1000);
  }

  window.CCDash = { view };
})();
