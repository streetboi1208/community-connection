/* App usage (admin): which pages people open, how often, and how long each stays on screen.
   Every screen change is recorded through public/track.js; survey pages are never tracked.
   Server: src/modules/usage.js. */
(function () {
  const C = () => window.CC;
  // Friendly page names for the report. Anything not listed is named from its link (#/admin/tickets -> Admin: Tickets).
  const NAMES = [[/^#\/?$/, 'Home'], [/^#\/volunteer$/, 'Volunteer'], [/^#\/opp\//, 'Event Details'], [/^#\/activity$/, 'My Activity'],
    [/^#\/log/, 'Log Hours'], [/^#\/profile$/, 'Profile'], [/^#\/resume$/, 'Volunteer Résumé'], [/^#\/points$/, 'Points'],
    [/^#\/play$/, 'Games'], [/^#\/play\//, 'Games: Playing'], [/^#\/gallery/, 'Photo Gallery'], [/^#\/share-photos/, 'Share Photos'],
    [/^#\/dashboard$/, 'Dashboard'], [/^#\/more$/, 'More'], [/^#\/ask$/, 'AI Assistant'], [/^#\/committee$/, 'Committee Meetings'],
    [/^#\/cc/, 'Culture Committee'], [/^#\/admin$/, 'Admin: Home'], [/^#\/admin\/opp/, 'Admin: Opportunities'], [/^#\/admin\/roster\//, 'Admin: Roster'],
    [/^#\/admin\/(people|person)/, 'Admin: People'], [/^#\/admin\/reports/, 'Admin: Reports'], [/^#\/admin\/usage$/, 'Admin: App Usage']];
  const SKIP = /^#\/(login|password|terms|2step)$/;
  const cap = s => s.replace(/[-_]/g, ' ').replace(/\b\w/g, c => c.toUpperCase());
  function pageName(hash) {
    const hit = NAMES.find(([re]) => re.test(hash));
    if (hit) return hit[1];
    const seg = hash.replace(/^#\/?/, '').split('/').filter(x => x && !/^\d+$/.test(x));
    if (!seg.length) return 'Home';
    return seg[0] === 'admin' ? 'Admin: ' + cap(seg[1] || 'Home') : cap(seg[0]);
  }

  // Monday-to-Sunday weeks, calendar months, quarters and years, from the server's today (Central time).
  function period(name, today) {
    const y = Number(today.slice(0, 4)), m = Number(today.slice(5, 7)), qn = Math.floor((m - 1) / 3);
    const iso = d => d.toISOString().slice(0, 10), D = (yy, mm, dd) => new Date(Date.UTC(yy, mm, dd));
    const t = D(y, m - 1, Number(today.slice(8, 10)));
    const mon = new Date(t); mon.setUTCDate(t.getUTCDate() - ((t.getUTCDay() + 6) % 7));
    const sun = new Date(mon); sun.setUTCDate(mon.getUTCDate() + 6);
    return { week: [iso(mon), iso(sun)], month: [iso(D(y, m - 1, 1)), iso(D(y, m, 0))], lastmonth: [iso(D(y, m - 2, 1)), iso(D(y, m - 1, 0))],
      quarter: [iso(D(y, qn * 3, 1)), iso(D(y, qn * 3 + 3, 0))], year: [`${y}-01-01`, `${y}-12-31`] }[name];
  }
  const st = { per: 'month', by: 'market' };

  async function vUsage() {
    const { get, esc, main, I, n1, fmtDate, download, S } = C();
    const [from, to] = period(st.per, S.meta.today);
    const by = st.by;
    const r = await get(`/admin/reports/usage?from=${from}&to=${to}&by=${by}`);
    const pct = r.roster ? Math.round(r.total.people / r.roster * 1000) / 10 : 0;
    const day = x => fmtDate(x, { month: 'short', day: 'numeric', year: 'numeric' });
    const mname = k => new Date(k + '-15T12:00:00Z').toLocaleDateString('en-US', { month: 'short', year: 'numeric', timeZone: 'UTC' });
    const maxV = Math.max(1, ...r.months.map(x => x.visits));
    const nf = x => x.toLocaleString('en-US');
    const periods = [['week', 'This Week'], ['month', 'This Month'], ['lastmonth', 'Last Month'], ['quarter', 'This Quarter'], ['year', 'This Year']];
    const BY = { market: 'Market', branch: 'Branch', department: 'Department', officer: 'Officer Level' };
    main.innerHTML = `<a class="back" href="#/admin/reports">${I.left}Reports</a><h1>App Usage</h1>
      <p class="muted" style="margin:0">${esc(r.scope)} · ${esc(day(r.from))} to ${esc(day(r.to))} · time counts only while a page is on screen</p>
      <div style="display:flex;flex-direction:column;gap:14px;margin-top:12px">
      <div class="notif" role="group" aria-label="Period">${periods.map(([k, l]) => `<button class="chip" type="button" data-uper="${k}" aria-pressed="${st.per === k}">${l}</button>`).join('')}</div>
      <div class="kpis"><div class="kpi"><span>Page Visits</span><b>${nf(r.total.visits)}</b></div>
        <div class="kpi"><span>People Who Used the App</span><b>${r.total.people}</b><small>${pct}% of ${r.roster} employees on the roster</small></div>
        <div class="kpi"><span>Minutes per Person</span><b>${r.total.people ? n1(r.total.minutes / r.total.people) : 0}</b></div></div>
      <div class="panel" style="gap:10px"><h2>Pages</h2>${r.pages.length ? `<div class="tablewrap"><table class="stbl tight"><thead><tr><th>Page</th><th class="num">Visits</th><th class="num">People</th><th class="num">Avg. Minutes per Visit</th><th class="num">Total Hours</th></tr></thead><tbody>
        ${r.pages.map(x => `<tr><td>${esc(x.page)}</td><td class="num">${nf(x.visits)}</td><td class="num">${x.people}</td><td class="num">${n1(x.avgMin)}</td><td class="num">${n1(x.hours)}</td></tr>`).join('')}
        </tbody></table></div>` : '<p class="muted" style="margin:0">No visits in this period yet.</p>'}</div>
      <div class="panel" style="gap:10px"><h2>Who's Using It</h2>
        <div class="notif" role="group" aria-label="Group by">${Object.entries(BY).map(([k, l]) => `<button class="chip" type="button" data-uby="${k}" aria-pressed="${by === k}">By ${l}</button>`).join('')}</div>
        <div class="tablewrap"><table class="stbl tight"><thead><tr><th>${BY[by]}</th><th class="num">Employees</th><th class="num">Used the App</th><th class="num">Share</th><th class="num">Visits</th></tr></thead><tbody>
        ${r.groups.map(x => `<tr><td>${esc(x.group)}</td><td class="num">${x.employees}</td><td class="num">${x.active}</td><td class="num">${x.pct}%</td><td class="num">${nf(x.visits)}</td></tr>`).join('')}
        </tbody></table></div></div>
      <div class="panel" style="gap:10px"><h2>Visits by Month</h2>${r.months.length ? `<div class="tablewrap"><table class="stbl tight"><thead><tr><th>Month</th><th>Visits</th><th class="num">People</th></tr></thead><tbody>
        ${r.months.map(x => `<tr><td>${mname(x.month)}</td><td><span style="display:inline-block;height:10px;border-radius:5px;background:var(--navy,#26337a);width:${Math.max(2, Math.round(x.visits / maxV * 160))}px;vertical-align:middle"></span> ${nf(x.visits)}</td><td class="num">${x.people}</td></tr>`).join('')}
        </tbody></table></div>` : '<p class="muted" style="margin:0">No visits yet.</p>'}</div>
      <div style="display:flex;gap:8px;flex-wrap:wrap"><button class="btn ghost" type="button" id="uX1">Export Pages</button><button class="btn ghost" type="button" id="uX2">Export by Person</button></div>
      <small class="muted">The export by person lists every employee on the roster, including people who haven't opened the app in this period. Survey pages are never tracked.</small>
      </div>`;
    main.querySelectorAll('[data-uper]').forEach(b => b.addEventListener('click', () => { st.per = b.dataset.uper; vUsage(); }));
    main.querySelectorAll('[data-uby]').forEach(b => b.addEventListener('click', () => { st.by = b.dataset.uby; vUsage(); }));
    document.getElementById('uX1').addEventListener('click', () => download(`/admin/reports/usage?from=${from}&to=${to}&format=csv`, `app-usage-pages-${from}-to-${to}.csv`));
    document.getElementById('uX2').addEventListener('click', () => download(`/admin/reports/usage?from=${from}&to=${to}&format=csv&kind=people`, `app-usage-people-${from}-to-${to}.csv`));
  }

  window.CC_MODS.push({
    name: 'usage',
    routes: [[/^#\/admin\/usage$/, vUsage]],
    tools: () => [['usage.view', '#/admin/usage', 'chart', 'App Usage', 6, 'Page visits and time on screen']],
    // Record each screen once it has painted. Nothing is recorded in View as, so the person viewed doesn't get the visit.
    after: hash => {
      if (!window.ccTrack) return;
      const S = C().S;
      if (SKIP.test(hash) || !S.me || (S.viewAs && S.viewAs.id)) { window.ccTrackStop(); return; }
      window.ccTrack(pageName(hash));
    }
  });
})();
