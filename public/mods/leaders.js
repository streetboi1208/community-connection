/* Leaderboard and badges: the employee Leaderboard (podium, your rank, ranks 4-20, badges) and, for main admins,
   the reveal settings and the volunteer hours report. Same screens and words as the preview (mockup v89).
   Before the reveal the server never sends hours, or the top 10 names, to employees. */
(function () {
  const C = () => window.CC;
  const CATS = [['hrs', 'Volunteer hours', 'hrs'], ['ev', 'Events attended', 'events'], ['tr', 'Training completed', 'lessons'], ['perf', 'Perfect 100s', 'perfect scores']];
  const st = { k: 'hrs', year: null, scope: 'market', asEmp: false, ry: null, rs: 'hrs', rm: '' };
  const fmtReveal = rv => { if (!rv || !rv.at) return 'not set'; const [d, t] = rv.at.split('T'); return C().fmtDate(d, { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' }) + ' at ' + C().fmtT(t) + ' CT'; };
  const num = v => C().n2(v);

  async function vLeaders() {
    const { get, esc, main } = C();
    const qs = new URLSearchParams({ k: st.k, scope: st.scope, ...(st.year ? { year: st.year } : {}), ...(st.asEmp ? { view: 'employee' } : {}) });
    const r = await get('/leaders?' + qs);
    const [, , u] = CATS.find(x => x[0] === r.k);
    const sec = r.secret; const cur = r.years[0];
    const bdg = list => list.map(b => { const [e, t] = b.split('|'); return `<span title="${esc(t)}">${e}</span>`; }).join('');
    const nm = x => (x.secret ? '<span class="secret">Secret volunteer</span>' : x.me ? 'You' : esc(x.name));
    const av = x => `<span class="lbav ${x.secret ? 'q' : ''}">${x.secret ? '?' : esc(x.initials)}</span>`;
    const val = x => (x.value === null || x.value === undefined ? '' : num(x.value) + ' ' + u);
    const pod = r.rows.slice(0, 3); const order = [1, 0, 2].filter(i => pod[i]);
    const m = r.me; const rv = r.reveal;
    let banner = '';
    if (r.k === 'hrs') {
      if (sec) banner = `<div class="lbreveal"><span class="eyebrow" style="color:#ffd27a">The big reveal</span><b>${fmtReveal(rv)}</b><small>The top 10 stay secret until ${rv && rv.label ? 'the ' + esc(rv.label) : 'then'}. Until then you just see where you stand.</small></div>`;
      else if (r.revealed && r.year === cur) banner = `<div class="note ok" style="font-size:.88rem"><b>Revealed${rv && rv.label ? ' at the ' + esc(rv.label) : ''}!</b> Here's everyone's ${r.year} total. The board resets Jan 1.</div>`;
      else if (r.year < cur) banner = `<div class="note" style="font-size:.88rem">Final standings for the ${r.year} volunteer year (Jan 1 – Dec 31).</div>`;
      else if (r.main) banner = '<div class="note" style="font-size:.88rem">Main admin view: you see every name and hour total. Employees see the top 10 as "Secret volunteer" with no hours until the reveal.</div>';
    }
    main.innerHTML = `<div style="display:flex;flex-wrap:wrap;gap:10px;align-items:center"><h1 style="flex:1">Leaderboard</h1>
        <span class="seg2"><button class="chip" type="button" data-lbsc="market" aria-pressed="${r.scope === 'market'}">${esc(r.market || 'My market')}</button><button class="chip" type="button" data-lbsc="all" aria-pressed="${r.scope === 'all'}">All CNB</button></span>
        <select class="input" style="width:auto" id="lby" aria-label="Season">${r.years.map(y => `<option value="${y}" ${r.year === y ? 'selected' : ''}>${y} season${y === cur ? ' (now)' : ''}</option>`).join('')}</select></div>
      ${banner}
      <div class="notif">${CATS.map(([c, l]) => `<button class="chip" type="button" data-lbk="${c}" aria-pressed="${r.k === c}">${l}</button>`).join('')}</div>
      ${m ? `<div class="lbme"><span class="lbrank">${m.rank ? '#' + m.rank : '–'}</span><span class="grow"><b>You</b>${sec ? (m.rank && m.rank <= 10 ? " · you're in the top 10! Keep it up." : m.rank ? ' · ' + (m.rank - 10) + ' spot' + (m.rank - 10 === 1 ? '' : 's') + ' from the top 10' : '') : ` · ${num(m.value)} ${u}${m.behind ? (m.behind.gap === 0 ? ` · tied with #${m.behind.rank}` : ` · ${num(m.behind.gap)} behind #${m.behind.rank}`) : m.rank === 1 ? " · you're in first!" : ''}`}</span><span class="lbbadges">${bdg(m.badges)}</span></div>` : ''}
      ${pod.length ? `<div class="podium">${order.map(i => `<div class="pod p${i + 1}">${av(pod[i])}<b>${nm(pod[i])}</b><small>${val(pod[i])}</small><div class="step">${i + 1}</div></div>`).join('')}</div>` : '<div class="panel muted">No one yet. Be the first!</div>'}
      <div class="panel lblist">${r.rows.slice(3).map(x => `<div class="lbrow ${x.me ? 'me' : ''}"><span class="lbn">${x.rank}</span>${av(x)}<span class="grow"><b>${nm(x)}</b>${x.secret ? '' : `<br><small class="muted">${esc([x.branch || x.market, x.department].filter(Boolean).join(' · '))}</small>`}</span><span class="lbbadges">${x.secret ? '' : bdg(x.badges)}</span>${sec ? '' : `<b class="lbv">${num(x.value)}</b>`}</div>${sec && x.rank === 10 && r.total > 10 ? '<div class="lbcut">Top 10 stays secret until the end of the season</div>' : ''}`).join('') || '<small class="muted">Everyone who has started is on the podium.</small>'}</div>
      ${r.main ? `<div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center"><button class="btn sm ${st.asEmp ? 'red' : 'ghost'}" type="button" id="lbemp">${st.asEmp ? 'Back to main admin view' : 'See what employees see'}</button></div><div id="lbadmin"><p class="muted">Loading…</p></div>` : ''}
      <div class="panel" style="gap:8px"><h2>Badges</h2><div class="badgekey">${r.badgeKey.map(([e, t, d]) => `<div><span class="be">${e}</span><b>${esc(t)}</b><small class="muted">${esc(d)}</small></div>`).join('')}</div></div>`;
    main.querySelectorAll('[data-lbk]').forEach(b => b.addEventListener('click', () => { st.k = b.dataset.lbk; vLeaders(); }));
    main.querySelectorAll('[data-lbsc]').forEach(b => b.addEventListener('click', () => { st.scope = b.dataset.lbsc; vLeaders(); }));
    main.querySelector('#lby').addEventListener('change', e => { st.year = +e.target.value; vLeaders(); });
    const emp = main.querySelector('#lbemp'); if (emp) emp.addEventListener('click', () => { st.asEmp = !st.asEmp; vLeaders(); });
    if (r.main) adminPanel();
  }

  async function adminPanel() {
    const { get, esc, api, toast, download } = C();
    const slot = document.getElementById('lbadmin'); if (!slot) return;
    const qs = new URLSearchParams({ sort: st.rs, ...(st.ry ? { year: st.ry } : {}), ...(st.rm ? { market: st.rm } : {}) });
    const R = await get('/admin/leaders?' + qs);
    const rv = R.reveal || {};
    slot.innerHTML = `<div class="panel" style="gap:12px;border:2px solid var(--navy)"><div style="display:flex;flex-wrap:wrap;gap:8px;align-items:center"><h2 style="flex:1">Reveal the top 10</h2><span class="pill">Main admins only</span><span class="pill ${R.revealed ? 'ok' : 'warn'}">${R.revealed ? 'Revealed: everyone sees names and hours' : 'Hidden from employees'}</span></div>
        <div class="formgrid"><div class="field"><label for="lb-rv">Reveal on</label><input class="input" type="datetime-local" id="lb-rv" value="${esc(rv.at || '')}" min="${R.current}-01-01T00:00" max="${R.current}-12-31T23:59"><small class="muted">Central Time. At this moment every name and hour total shows for everyone, and stays visible through Dec 31.</small></div>
        <div class="field"><label for="lb-lab">Occasion (optional)</label><input class="input" id="lb-lab" value="${esc(rv.label || '')}" placeholder="e.g. Christmas party" maxlength="60"><small class="muted">Employees see "Revealed at the ${esc(rv.label || '…')}".</small></div></div>
        <div><button class="btn sm red" type="button" id="lb-save">Save reveal</button></div>
        <small class="muted">The volunteer year runs Jan 1 to Dec 31. On Jan 1 the board resets and the new year is hidden again until its reveal date. Past years stay in the report below.</small></div>
      <div class="panel" style="gap:10px"><div style="display:flex;flex-wrap:wrap;gap:8px;align-items:center"><h2 style="flex:1">Volunteer hours report</h2><button class="btn sm ghost" type="button" id="lb-csv">Download CSV</button></div>
        <div style="display:flex;flex-wrap:wrap;gap:8px"><span class="seg2">${[...R.years.map(v => [String(v), String(v)]), ['all', 'All years']].map(([v, l]) => `<button class="chip" type="button" data-lbry="${v}" aria-pressed="${String(R.year) === v}">${l}</button>`).join('')}</span>
          <select class="input" style="max-width:220px" id="lb-rs" aria-label="Sort by">${[['hrs', 'Sort: most hours'], ['ev', 'Sort: most events'], ['np', 'Sort: most nonprofits'], ['tr', 'Sort: most training'], ['name', 'Sort: name'], ['market', 'Sort: market']].map(([v, l]) => `<option value="${v}" ${R.sort === v ? 'selected' : ''}>${l}</option>`).join('')}</select>
          <select class="input" style="max-width:200px" id="lb-rm" aria-label="Market"><option value="">All markets</option>${R.markets.map(x => `<option value="${x.id}" ${String(x.id) === st.rm ? 'selected' : ''}>${esc(x.name)}</option>`).join('')}</select></div>
        <div class="tablewrap"><table class="stbl" style="min-width:560px"><thead><tr><th class="num">#</th><th>Employee</th><th>Market</th><th>Department</th><th class="num">Hours</th><th class="num">Events</th><th class="num">Nonprofits</th><th class="num">Training</th></tr></thead><tbody>${R.rows.map((x, i) => `<tr><td class="num">${i + 1}</td><td><b>${esc(x.name)}</b>${x.active ? '' : ' <small class="muted">(former)</small>'}</td><td>${esc(x.market)}</td><td>${esc(x.department || '')}</td><td class="num"><b>${num(x.hrs)}</b></td><td class="num">${x.ev}</td><td class="num">${x.np}</td><td class="num">${x.tr}</td></tr>`).join('') || '<tr><td colspan="8" class="muted">No hours yet.</td></tr>'}</tbody></table></div>
        <small class="muted">${String(R.year) === String(R.current) ? `${R.current} is year to date.` : ''} Demo sign-ins are left out.</small></div>`;
    slot.querySelector('#lb-save').addEventListener('click', async () => {
      try { const x = await api('PUT', '/admin/leaders/reveal', { year: R.current, at: slot.querySelector('#lb-rv').value, label: slot.querySelector('#lb-lab').value }); toast(x.reveal ? 'Reveal set for ' + fmtReveal(x.reveal) + '.' : 'Reveal cleared. The top 10 stay hidden until the year ends.'); vLeaders(); } catch (e) { toast(e.message); }
    });
    slot.querySelectorAll('[data-lbry]').forEach(b => b.addEventListener('click', () => { st.ry = b.dataset.lbry; adminPanel(); }));
    slot.querySelector('#lb-rs').addEventListener('change', e => { st.rs = e.target.value; adminPanel(); });
    slot.querySelector('#lb-rm').addEventListener('change', e => { st.rm = e.target.value; adminPanel(); });
    slot.querySelector('#lb-csv').addEventListener('click', () => download('/admin/leaders?csv=1&' + qs, `volunteer-hours-${R.year}.csv`));
  }

  window.CC_MODS.push({
    name: 'leaders',
    routes: [[/^#\/leaders$/, vLeaders]],
    links: { leaders: () => '#/leaders' },
    tools: () => [['leaders.main', '#/leaders', 'trophy', 'Leaderboard and reveal']]
  });
})();
