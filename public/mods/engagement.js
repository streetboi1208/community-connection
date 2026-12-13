/* Volunteering vs. Events (admin): each employee's volunteer visits and hours next to the dinners, luncheons and
   social events they attended, and the family and friends they brought to volunteer. Tap a name for their
   event résumé. Server: src/modules/engagement.js. */
(function () {
  const C = () => window.CC;
  const st = { year: null, lean: '', q: '', sort: 'name' };
  const LEAN_CLS = { 'Volunteer only': 'ok', 'Mostly volunteers': 'ok', Balanced: '', 'Mostly events': 'warn', 'Events only': 'warn' };

  async function vList() {
    const { get, esc, main, I, n1 } = C();
    const d = await get('/admin/engagement' + (st.year ? '?year=' + st.year : ''));
    st.year = d.year;
    const q = st.q.toLowerCase();
    let rows = d.rows.filter(r => (!st.lean || r.lean === st.lean) && (!q || (r.name + ' ' + (r.branch || '') + ' ' + (r.department || '')).toLowerCase().includes(q)));
    const sorts = { name: null, volunteer: r => -r.volunteer.hours, events: r => -r.events.visits, guests: r => -r.guests.people };
    if (sorts[st.sort]) rows = rows.slice().sort((a, b) => sorts[st.sort](a) - sorts[st.sort](b));
    main.innerHTML = `<a class="back" href="#/admin">${I.left}Admin</a><h1>Volunteering vs. Events</h1>
      <p class="muted">Volunteer visits next to the dinners, luncheons and social events each person attended, plus the family and friends they brought to volunteer. Tap a name for their event résumé.</p>
      <div id="enP" style="display:flex;flex-direction:column;gap:14px">
      <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center"><select class="input" id="enY" aria-label="Year" style="width:auto">${d.years.map(y => `<option ${y === d.year ? 'selected' : ''}>${y}</option>`).join('')}</select>
        <input class="input" type="search" id="enQ" value="${esc(st.q)}" placeholder="Search name, branch or department" aria-label="Search name, branch or department" style="max-width:280px"></div>
      <div class="notif" role="group" aria-label="Filter">${[''].concat(d.leans).map(l => `<button class="chip" type="button" data-enlean="${esc(l)}" aria-pressed="${st.lean === l}">${l ? esc(l) + ' · ' + d.counts[l] : 'Everyone · ' + d.totals.people}</button>`).join('')}</div>
      <div class="kpis"><div class="kpi"><span>People With Activity</span><b>${d.totals.people}</b><small>${d.year}</small></div><div class="kpi"><span>Guests Brought to Volunteer</span><b>${d.totals.guests}</b><small>non-employees</small></div><div class="kpi"><span>Hours From Guests</span><b>${n1(d.totals.guestHours)}</b><small>kiosk check-ins and history</small></div></div>
      <div class="panel" style="gap:10px">${rows.length ? `<div class="tablewrap"><table class="stbl tight" style="min-width:720px"><thead><tr>
        <th><button class="linkbtn" style="color:inherit" type="button" data-ensort="name">Employee</button></th><th class="num"><button class="linkbtn" style="color:inherit" type="button" data-ensort="volunteer">Volunteer Hours</button></th><th class="num">Volunteer Visits</th>
        <th class="num"><button class="linkbtn" style="color:inherit" type="button" data-ensort="events">Events Attended</button></th><th class="num"><button class="linkbtn" style="color:inherit" type="button" data-ensort="guests">Guests Brought</button></th><th class="num">Guest Hours</th><th>Leans</th></tr></thead><tbody>
        ${rows.map(r => `<tr><td><a href="#/admin/engagement/${r.id}"><b>${esc(r.name)}</b></a><br><small class="muted">${[r.branch, r.department].filter(Boolean).map(esc).join(' · ') || esc(r.market)}</small></td>
          <td class="num">${n1(r.volunteer.hours)}</td><td class="num">${r.volunteer.visits}</td>
          <td class="num">${r.events.visits}${r.events.visits ? `<br><small class="muted">${[r.events.dinners ? r.events.dinners + ' dinner' + (r.events.dinners > 1 ? 's' : '') : '', r.events.luncheons ? r.events.luncheons + ' lunch' + (r.events.luncheons > 1 ? 'es' : '') : '', r.events.social ? r.events.social + ' social' : ''].filter(Boolean).join(', ')}</small>` : ''}</td>
          <td class="num">${r.guests.people || ''}</td><td class="num">${r.guests.people ? n1(r.guests.hours) : ''}</td><td><span class="pill ${LEAN_CLS[r.lean] || ''}">${esc(r.lean || '')}</span></td></tr>`).join('')}</tbody></table></div>`
        : '<p class="muted" style="margin:0">Nobody matches.</p>'}
        <small class="muted">Leans compares visits: two-thirds or more volunteering is "Mostly volunteers", two-thirds or more events is "Mostly events". Events count once attendance is confirmed. Guests are counted once each, even across several events.</small></div></div>`;
    const P = document.getElementById('enP');
    P.addEventListener('click', e => {
      const b = e.target.closest('button'); if (!b) return;
      if (b.dataset.enlean != null) { st.lean = b.dataset.enlean; vList(); }
      if (b.dataset.ensort) { st.sort = b.dataset.ensort; vList(); }
    });
    document.getElementById('enY').addEventListener('change', e => { st.year = Number(e.target.value); vList(); });
    document.getElementById('enQ').addEventListener('change', e => { st.q = e.target.value; vList(); });
  }

  async function vOne(id) {
    const { get, esc, main, I, n1, fmtDate } = C();
    const d = await get(`/admin/engagement/${id}` + (st.year ? '?year=' + st.year : ''));
    const e = d.employee, t = d.totals;
    const day = x => fmtDate(x, { month: 'short', day: 'numeric', year: 'numeric' });
    const KIND = { evening: 'Dinner or evening', luncheon: 'Luncheon', social: 'Social' };
    main.innerHTML = `<a class="back" href="#/admin/engagement">${I.left}Volunteering vs. Events</a>
      <div class="eyebrow">Event résumé · ${d.year}</div><h1>${esc(e.name)}</h1><p class="muted" style="margin:0">${[e.title, e.branch, e.market].filter(Boolean).map(esc).join(' · ')}</p>
      <div style="display:flex;flex-direction:column;gap:14px;margin-top:12px">
      <div class="kpis"><div class="kpi"><span>Volunteer Hours</span><b>${n1(t.volunteerHours)}</b><small>${t.volunteer} visit${t.volunteer === 1 ? '' : 's'}</small></div><div class="kpi"><span>Events Attended</span><b>${t.events}</b><small>${n1(t.eventHours)} hours at events</small></div>
        ${t.guests ? `<div class="kpi"><span>Guests Brought</span><b>${t.guests}</b><small>${n1(t.guestHours)} volunteer hours</small></div>` : ''}<div class="kpi"><span>Leans</span><b style="font-size:1.1rem">${esc(d.lean || 'No activity')}</b></div></div>
      <div class="panel" style="gap:8px"><h2>Events Attended</h2>${d.events.length ? `<div class="tablewrap"><table class="stbl tight"><thead><tr><th>Date</th><th>Event</th><th>Type</th><th class="num">Hours</th></tr></thead><tbody>${d.events.map(x => `<tr><td>${day(x.date)}</td><td>${esc(x.what)}${x.org ? `<br><small class="muted">${esc(x.org)}</small>` : ''}</td><td>${esc(KIND[x.kind] || x.kind)}</td><td class="num">${n1(x.hours)}</td></tr>`).join('')}</tbody></table></div>` : '<p class="muted" style="margin:0">No events this year.</p>'}</div>
      <div class="panel" style="gap:8px"><h2>Volunteering</h2>${d.volunteer.length ? `<div class="tablewrap"><table class="stbl tight"><thead><tr><th>Date</th><th>Activity</th><th class="num">Guests</th><th class="num">Hours</th></tr></thead><tbody>${d.volunteer.map(x => `<tr><td>${day(x.date)}</td><td>${esc(x.what)}${x.org && x.org !== x.what ? `<br><small class="muted">${esc(x.org)}</small>` : ''}</td><td class="num">${x.guests || ''}</td><td class="num">${n1(x.hours)}</td></tr>`).join('')}</tbody></table></div>` : '<p class="muted" style="margin:0">No volunteer hours this year.</p>'}</div>
      ${d.guests.length ? `<div class="panel" style="gap:8px"><h2>Family and Friends Brought</h2><div class="tablewrap"><table class="stbl tight"><thead><tr><th>Guest</th><th class="num">Visits</th><th class="num">Hours</th></tr></thead><tbody>${d.guests.map(g => `<tr><td>${g.name ? esc(g.name) + (g.relationship ? ` <small class="muted">· ${esc(g.relationship)}</small>` : '') : '<span class="muted">Guest from older records</span>'}</td><td class="num">${g.visits}</td><td class="num">${n1(g.hours)}</td></tr>`).join('')}</tbody></table></div></div>` : ''}
      </div>`;
  }

  window.CC_MODS.push({
    name: 'engagement',
    routes: [[/^#\/admin\/engagement$/, vList], [/^#\/admin\/engagement\/(\d+)$/, id => vOne(Number(id))]],
    tools: () => [['engagement.view', '#/admin/engagement', 'chart', 'Volunteering vs. events']]
  });
})();
