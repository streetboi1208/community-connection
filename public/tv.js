'use strict';
/* TV mode (live), ported from mockup v89. A full-screen 16:9 slideshow for an office monitor.
   - A TV pairs once with the Administrator's 6-digit code; after that it keeps a device cookie.
   - Signed-in dashboard users open it from the Dashboard without a code.
   - Slides use live data from /api/tv/data, refreshed every 5 minutes. */
(function () {
  const root = document.getElementById('root');
  const esc = v => String(v == null ? '' : v).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const n1 = x => (Math.round(Number(x || 0) * 10) / 10).toLocaleString('en-US');
  const d8 = iso => new Date(iso + 'T12:00:00');
  const fmtDate = (iso, o) => d8(iso).toLocaleDateString('en-US', o);
  async function api(method, path, body) {
    const r = await fetch('/api/tv' + path, { method, credentials: 'same-origin', headers: { 'X-Requested-With': 'cc', ...(body ? { 'Content-Type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) { const e = new Error(d.error || 'Something went wrong.'); e.status = r.status; throw e; }
    return d;
  }

  // Slides from the mockup. Training leaders, Branch challenge and Ticketed events join when those modules are live.
  const SLIDES = [['glance', 'At a glance'], ['week', 'This week'], ['need', 'Volunteers needed'], ['branch', 'Hours by branch'], ['dept', 'Hours by department'],
    ['top', 'Top volunteers'], ['committee', 'Culture Committee'], ['club', '50-Hour Club'], ['raffle', 'Raffle'], ['photos', 'Photo Gallery']];
  const params = new URLSearchParams(location.search);
  const TVS = { i: 0, paused: false, sec: Number(localStorage.getItem('cc_tv_sec')) || 15, m: params.get('market') || localStorage.getItem('cc_tv_market') || '', timer: null, d: null, armExit: false };

  // ---------------- pairing ----------------
  function pairScreen(msg) {
    root.innerHTML = `<div class="tvpair"><form id="pf" autocomplete="off">
      <img src="/img/logo-white.png" alt="Community National Bank">
      <h1>Connect This TV</h1>
      <p>Type the 6-digit TV code from the Dashboard (Administrators: Dashboard, TV mode setup). You only do this once on each TV.</p>
      ${msg ? `<div class="err" role="alert">${esc(msg)}</div>` : ''}
      <label for="pc">TV code</label><input class="code" id="pc" inputmode="numeric" pattern="[0-9]*" maxlength="6" required autofocus>
      <label for="pl">Name this screen (optional)</label><input id="pl" maxlength="60" placeholder="For example, Midland HQ break room">
      <button type="submit">Connect</button></form></div>`;
    document.getElementById('pf').addEventListener('submit', async e => {
      e.preventDefault();
      try { await api('POST', '/pair', { code: document.getElementById('pc').value, label: document.getElementById('pl').value }); start(); }
      catch (err) { pairScreen(err.message); }
    });
  }

  // ---------------- data ----------------
  async function load() {
    const d = await api('GET', '/data' + (TVS.m ? '?market=' + encodeURIComponent(TVS.m) : ''));
    TVS.d = d;
    return d;
  }
  async function start() {
    try {
      // First visit: default to Permian Basin (Eddie's main focus), or the only market a Market admin may see.
      if (!TVS.m) {
        const first = await load();
        const pb = first.markets.find(x => /permian/i.test(x.name)) || first.markets[0];
        TVS.m = pb ? String(pb.id) : 'all';
      }
      await load();
      paint(); arm();
    } catch (e) {
      if (e.status === 401) return pairScreen();
      root.innerHTML = `<div class="tvpair"><form><h1>TV Mode</h1><p>${esc(e.message)}</p></form></div>`;
      setTimeout(start, 60000);
    }
  }
  setInterval(() => { if (TVS.d) load().then(() => paint()).catch(e => { if (e.status === 401) { clearTimeout(TVS.timer); TVS.d = null; pairScreen('This TV was disconnected. Type the current TV code to reconnect.'); } }); }, 5 * 60 * 1000);
  setInterval(() => { const c = document.getElementById('tvClock'); if (c) c.innerHTML = clock(); }, 20000);

  // ---------------- slides ----------------
  // The 50-Hour Club and Raffle slides only show when there's something to show.
  const list = () => SLIDES.filter(x => (x[0] !== 'committee' || (TVS.d && TVS.d.committeeOn)) && (x[0] !== 'club' || (TVS.d && TVS.d.club && (TVS.d.club.names.length || (TVS.d.club.returning || []).length))) && (x[0] !== 'raffle' || (TVS.d && TVS.d.raffle)));
  const cal = (top, num) => `<div class="tvcal">${top ? `<small>${esc(top)}</small>` : ''}<b>${num}</b></div>`;
  function bars(rows, unit) {
    const max = Math.max(1, ...rows.map(r => r[1]));
    return `<div class="tvbars">${rows.slice(0, 8).map(([k, v]) => `<div class="tvbar"><span>${esc(k)}</span><span class="tr"><i style="width:${v / max * 100}%"></i></span><b>${n1(v)}${unit || ''}</b></div>`).join('') || '<div class="tvempty">No hours yet for this market.</div>'}</div>`;
  }
  function slide(id, d) {
    const mk = d.marketId == null ? 'all markets' : d.market;
    if (id === 'glance') return `<div class="tvk"><div><b>${Math.round(d.hours).toLocaleString('en-US')}</b><span>Volunteer hours, ${d.year}</span></div><div><b>$${Math.round(d.impact).toLocaleString('en-US')}</b><span>Financial impact, ${d.year}</span></div><div><b>${d.week.events.length}</b><span>Events this week</span></div><div class="hot"><b>${d.need}</b><span>Volunteers still needed this week</span></div><div><b>${d.signed}</b><span>Signed up, all upcoming</span></div><div><b>${d.volunteers}</b><span>Employees volunteering, ${d.year}</span></div></div>`;
    if (id === 'week') return d.week.events.length ? `<div class="tvlist">${d.week.events.slice(0, 5).map(o => { const c = o.cap, f = o.filled; return `<div class="tvrow">${cal(fmtDate(o.date, { weekday: 'short' }), Number(o.date.slice(8)))}<div class="g"><b>${esc(o.title)}</b><span>${esc(o.nonprofit || 'Community National Bank')} · ${esc(o.location || o.market)} · ${o.shifts.length} shift${o.shifts.length > 1 ? 's' : ''}</span><span class="tr"><i style="width:${c ? f / c * 100 : 0}%"></i></span></div><div class="n ${c - f > 0 ? 'warn' : 'ok'}">${c - f > 0 ? (c - f) + ' open' : 'Full'}</div></div>`; }).join('')}</div>` : `<div class="tvempty">No events this week in ${esc(mk)}.</div>`;
    if (id === 'need') return d.needList.length ? `<div class="tvlist">${d.needList.map(o => `<div class="tvrow">${cal(fmtDate(o.date, { month: 'short' }), Number(o.date.slice(8)))}<div class="g"><b>${esc(o.title)}</b><span>${esc(o.nonprofit || 'Community National Bank')}</span></div><div class="n warn">${o.gap} needed</div></div>`).join('')}</div><div class="tvfoot">Sign up in the Community Connection app</div>` : '<div class="tvempty">Every upcoming shift is full. Thank you!</div>';
    if (id === 'branch') return bars(d.by.branch, ' hrs');
    if (id === 'dept') return bars(d.by.dept, ' hrs');
    if (id === 'top') {
      const cats = [['hours', 'Most hours', 'hrs'], ['events', 'Most events', 'events'], ['nonprofits', 'Most nonprofits', 'nonprofits']].filter(c => d.top[c[0]]);
      if (!cats.some(c => d.top[c[0]].length)) return `<div class="tvempty">No volunteer hours yet in ${esc(mk)}.</div>`;
      return `<div class="tvcats" style="grid-template-columns:repeat(${cats.length},1fr)">${cats.map(([k, l, u]) => `<div class="tvcat"><h3>${l}</h3>${d.top[k].map((x, i) => `<div class="tvp"><span class="rk">${i + 1}</span><b>${esc(x.name)}</b><span>${n1(x.value)} ${u}</span></div>`).join('')}</div>`).join('')}</div>`
        + (d.top.hours ? '<div class="tvfoot">Hours standings are revealed through Dec 31</div>' : '<div class="tvfoot">Volunteer-hours standings are a secret until the reveal</div>');
    }
    if (id === 'committee') {
      const c = d.committee;
      if (!c || !c.rows.length) return `<div class="tvempty">No Culture Committee members in ${esc(mk)}.</div>`;
      return `<table class="tvtbl"><thead><tr><th>Member</th>${c.months.map(x => `<th class="n">${x[1]} hrs</th>`).join('')}<th class="n">Events</th><th class="n">Showed up</th></tr></thead><tbody>${c.rows.slice(0, 7).map(x => `<tr><td>${esc(x.name)}</td>${x.h.map(v => `<td class="n">${n1(v)}</td>`).join('')}<td class="n">${x.events}</td><td class="n">${x.pct == null ? '—' : `<span class="tvpct ${x.pct < 75 ? 'low' : ''}">${x.pct}%</span>`}</td></tr>`).join('')}</tbody></table><div class="tvfoot">Last 3 months · ${esc(c.months[2][1])} is month to date</div>`;
    }
    if (id === 'club') {
      // New members this year; returning members are named underneath (their star goes beside their name on the wall).
      const c = d.club; const shown = c.names.slice(0, 16); const back = c.returning || [];
      return `<div class="tvclubh"><b>${c.year}</b><span>${c.names.length} new ${c.names.length === 1 ? 'member' : 'members'} gave 50+ volunteer hours this year</span></div>
        ${shown.length ? `<div class="tvclub">${shown.map(x => `<div>${esc(x.name)}</div>`).join('')}</div>` : ''}
        <div class="tvfoot">${c.names.length > shown.length ? `And ${c.names.length - shown.length} more. ` : ''}${back.length ? `★ Back again in ${c.year}: ${back.slice(0, 8).map(x => esc(x.name)).join(', ')}${back.length > 8 ? ` and ${back.length - 8} more` : ''}` : 'See the whole wall in the app: Leaderboard, 50-Hour Club'}</div>`;
    }
    if (id === 'raffle') {
      const r = d.raffle;
      return `<div class="tvraffle"><span>${esc(r.title)} · ${esc(r.range)}</span><b>${esc(r.prize)}</b>
        <span>${r.draw ? 'Drawing ' + fmtDate(r.draw, { weekday: 'long', month: 'long', day: 'numeric' }) : 'Drawing soon'} · ${r.prizes} ${r.prizes === 1 ? 'winner' : 'winners'}</span></div>
        <div class="tvk" style="grid-template-columns:repeat(3,1fr);margin-top:40px"><div><b>${r.entries.toLocaleString('en-US')}</b><span>Entries so far</span></div><div><b>${r.people}</b><span>Employees in the drawing</span></div><div class="hot"><b style="font-size:3rem;line-height:1.15">${esc(r.rule)}</b><span>How to earn entries</span></div></div>
        ${r.winners.length ? `<div class="tvfoot">Winners so far: ${r.winners.map(esc).join(' · ')}</div>` : '<div class="tvfoot">Entries add up automatically in the Community Connection app</div>'}`;
    }
    if (id === 'photos') {
      const a = d.photos;
      if (!a || !a.photos.length) return '<div class="tvempty">No photos yet.</div>';
      return `<div class="tvphotos">${a.photos.map(g => `<img src="${esc(g.src)}" alt="">`).join('')}</div><div class="tvfoot">${esc(a.title)}${a.date ? ' · ' + fmtDate(a.date, { month: 'long', day: 'numeric' }) : ''} · more in the Photo Gallery</div>`;
    }
    return '';
  }
  const clock = () => `${new Date().toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' })}<br><b>${new Date().toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })}</b>`;

  function paint() {
    const d = TVS.d; if (!d) return;
    const SL = list(); if (TVS.i >= SL.length) TVS.i = 0;
    const [id, title] = SL[TVS.i];
    const mk = d.marketId == null ? 'All markets' : d.market;
    const mopts = d.markets.map(m => [String(m.id), m.name]).concat(d.markets.length > 1 ? [['all', 'All markets']] : []);
    root.innerHTML = `<div id="tv" role="region" aria-label="Dashboard TV mode"><div class="tvstage" id="tvStage"><div class="tvprog"><i style="animation-duration:${TVS.sec}s;animation-play-state:${TVS.paused ? 'paused' : 'running'}"></i></div>
      <div class="tvhead"><img src="/img/logo-white.png" alt="Community National Bank"><div class="t"><span>${esc(mk)}</span><h1>${title}</h1></div><div class="clock" id="tvClock">${clock()}</div></div>
      <div class="tvbody">${slide(id, d)}</div>
      <div class="tvdots">${SL.map((x, i) => `<i class="${i === TVS.i ? 'on' : ''}"></i>`).join('')}</div></div>
      <div class="tvctl"><button data-tvgo="-1" aria-label="Previous slide">◀</button><button data-tvpause aria-label="${TVS.paused ? 'Play' : 'Pause'}">${TVS.paused ? '▶ Play' : '❚❚ Pause'}</button><button data-tvgo="1" aria-label="Next slide">▶</button>
       <select data-tvjump aria-label="Jump to slide">${SL.map(([, l], i) => `<option value="${i}" ${i === TVS.i ? 'selected' : ''}>${i + 1}. ${l}</option>`).join('')}</select>
       <select data-tvm aria-label="Market">${mopts.map(([v, l]) => `<option value="${v}" ${String(TVS.m) === v || (v === 'all' && d.marketId == null) ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select>
       <select data-tvsec aria-label="Seconds per slide">${[8, 15, 30, 60].map(n => `<option value="${n}" ${TVS.sec === n ? 'selected' : ''}>${n} sec per slide</option>`).join('')}</select>
       ${d.canToggle ? `<button data-tvcomm aria-pressed="${!!d.committeeOn}">Committee slide: ${d.committeeOn ? 'on' : 'off'}</button>` : ''}<button data-tvfull>Full screen</button>
       <button data-tvexit>${d.device ? (TVS.armExit ? 'Tap again to disconnect this TV' : 'Disconnect TV') : 'Exit'}</button></div></div>`;
    fit();
  }
  function fit() { const st = document.getElementById('tvStage'); if (!st) return; const k = Math.min(innerWidth / 1920, (innerHeight - 56) / 1080); st.style.transform = `translate(-50%,-50%) scale(${k})`; }
  function arm() { clearTimeout(TVS.timer); if (TVS.d && !TVS.paused) TVS.timer = setTimeout(() => { TVS.i = (TVS.i + 1) % list().length; paint(); arm(); }, TVS.sec * 1000); }
  function step(n) { const L = list().length; TVS.i = (TVS.i + n + L) % L; paint(); arm(); }
  function toast(msg) { let t = document.getElementById('tvToast'); if (!t) { t = document.createElement('div'); t.id = 'tvToast'; t.setAttribute('role', 'status'); t.style.cssText = 'position:fixed;left:50%;bottom:72px;transform:translateX(-50%);background:#fff;color:#1b2560;padding:10px 16px;border-radius:10px;font-weight:600;z-index:300;max-width:90vw'; document.body.appendChild(t); } t.textContent = msg; t.hidden = false; clearTimeout(toast.h); toast.h = setTimeout(() => { t.hidden = true; }, 3500); }
  async function exit() {
    if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
    if (!TVS.d.device) { location.href = '/#/dashboard'; return; }
    if (!TVS.armExit) { TVS.armExit = true; paint(); setTimeout(() => { TVS.armExit = false; if (TVS.d) paint(); }, 4000); return; }
    await api('POST', '/forget').catch(() => {});
    clearTimeout(TVS.timer); TVS.d = null; pairScreen();
  }

  window.addEventListener('resize', fit);
  document.addEventListener('keydown', e => {
    if (!TVS.d || e.target.tagName === 'SELECT') return;
    if (e.key === 'ArrowRight') step(1);
    else if (e.key === 'ArrowLeft') step(-1);
    else if (e.key === ' ') { e.preventDefault(); TVS.paused = !TVS.paused; paint(); arm(); }
    else if (e.key === 'Escape' && !TVS.d.device) exit();
  });
  document.addEventListener('click', async e => {
    const b = e.target.closest('#tv button'); if (!b) return;
    const ds = b.dataset;
    if (ds.tvgo) step(+ds.tvgo);
    else if ('tvpause' in ds) { TVS.paused = !TVS.paused; paint(); arm(); }
    else if ('tvexit' in ds) exit();
    else if ('tvcomm' in ds) {
      const on = !TVS.d.committeeOn;
      try {
        const r = await fetch('/api/dashboard/tv/settings', { method: 'PUT', credentials: 'same-origin', headers: { 'X-Requested-With': 'cc', 'Content-Type': 'application/json' }, body: JSON.stringify({ committee: on }) });
        if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || 'Not saved.');
        toast(on ? 'Committee slide added. It shows names and attendance, so use it on screens only the committee sees.' : 'Committee slide removed from the slideshow.');
        await load(); paint(); arm();
      } catch (err) { toast(err.message); }
    } else if ('tvfull' in ds) {
      const el = document.documentElement;
      (document.fullscreenElement ? document.exitFullscreen() : el.requestFullscreen ? el.requestFullscreen() : Promise.reject()).catch(() => toast("Full screen isn't available here. On the office TV, set the browser to full screen (often F11)."));
    }
  });
  document.addEventListener('change', async e => {
    const t = e.target; if (!t.closest || !t.closest('#tv')) return;
    if (t.dataset.tvm !== undefined) { TVS.m = t.value; localStorage.setItem('cc_tv_market', TVS.m); try { await load(); } catch (err) { toast(err.message); } TVS.i = 0; paint(); arm(); }
    else if (t.dataset.tvsec !== undefined) { TVS.sec = +t.value; localStorage.setItem('cc_tv_sec', String(TVS.sec)); paint(); arm(); }
    else if (t.dataset.tvjump !== undefined) { TVS.i = +t.value; paint(); arm(); }
  });

  start();
})();
