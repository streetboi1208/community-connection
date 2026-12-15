'use strict';
/* Presenting screens, built for an office TV or a Zoom screen share (Eddie, Dec 15 2026).
   /stage?show=raffle   the live raffle drawing. Administrators and Culture Committee raffle managers can draw from here
                        (button or Space bar). A paired office TV, or a second screen, watches: when a winner is drawn
                        anywhere (phone, laptop), the reel spins and lands on them here too.
   /stage?show=club     the 50-Hour Club wall of fame: each year's members with the year they made it, then everyone
                        all-time with every year they made it. Pages turn on their own.
   The stage is a fixed 1920x1080 canvas scaled to fit, the same way TV mode works. */
(function () {
  const root = document.getElementById('root');
  const show = new URLSearchParams(location.search).get('show') === 'club' ? 'club' : 'raffle';
  const esc = v => String(v == null ? '' : v).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const calm = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
  const day = (iso, o) => new Date(String(iso).slice(0, 10) + 'T12:00:00').toLocaleDateString('en-US', o || { month: 'short', day: 'numeric' });
  const ord = n => n + (['th', 'st', 'nd', 'rd'][(n % 100 > 10 && n % 100 < 14) ? 0 : n % 10] || 'th');
  async function get(path) {
    const r = await fetch(path, { credentials: 'same-origin', headers: { 'X-Requested-With': 'cc' } });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) { const e = new Error(d.error || 'Something went wrong.'); e.status = r.status; throw e; }
    return d;
  }
  async function post(path) {
    const r = await fetch(path, { method: 'POST', credentials: 'same-origin', headers: { 'X-Requested-With': 'cc' } });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(d.error || 'Something went wrong.');
    return d;
  }
  // Signed in first (managers can draw; anyone signed in sees the wall), then a paired office TV (watch only).
  async function load(own, tv) {
    try { return await get(own); } catch (e) { if (e.status !== 401 && e.status !== 403) throw e; }
    return get(tv);
  }
  function toast(msg) {
    let t = document.getElementById('sToast');
    if (!t) { t = document.createElement('div'); t.id = 'sToast'; t.setAttribute('role', 'status'); document.body.appendChild(t); }
    t.textContent = msg; t.hidden = false; clearTimeout(toast.h); toast.h = setTimeout(() => { t.hidden = true; }, 4000);
  }
  function message(title, text) {
    root.innerHTML = `<div class="smsg"><div><img src="/img/logo-white.png" alt="Community National Bank"><h1>${esc(title)}</h1><p>${text}</p></div></div>`;
  }

  // ---------- frame: stage, scaling, control bar ----------
  function frame(head, body, ctl, extra) {
    root.innerHTML = `<div class="stg${document.fullscreenElement ? ' full' : ''}" id="stg">${extra || ''}<div class="shead"><img src="/img/logo-white.png" alt="Community National Bank">${head}</div>
      <div class="sbody">${body}</div><canvas id="conf" width="1920" height="1080" aria-hidden="true"></canvas></div>
      <div class="sctl" id="sctl">${ctl}<button type="button" data-full>Full screen</button><a href="${show === 'club' ? '/#/club' : '/#/admin/raffle'}">Exit</a></div>`;
    fit(); idle();
  }
  function fit() {
    const st = document.getElementById('stg'); if (!st) return;
    const full = !!document.fullscreenElement; st.classList.toggle('full', full);
    const k = Math.min(innerWidth / 1920, (innerHeight - (full ? 0 : 56)) / 1080);
    st.style.transform = `translate(-50%,-50%) scale(${k})`;
  }
  // The control bar fades after a few seconds so it isn't in the shot; moving the mouse brings it back.
  function idle() {
    const c = document.getElementById('sctl'); if (!c) return;
    c.classList.remove('hide'); clearTimeout(idle.t);
    idle.t = setTimeout(() => { if (!c.matches(':hover') && !c.contains(document.activeElement)) c.classList.add('hide'); }, 3500);
  }
  addEventListener('resize', fit);
  document.addEventListener('fullscreenchange', fit);
  document.addEventListener('mousemove', idle);
  document.addEventListener('click', e => {
    if (e.target.closest('[data-full]')) {
      (document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen ? document.documentElement.requestFullscreen() : Promise.reject())
        .catch(() => toast('Full screen isn\'t available here. Use the browser\'s full screen (often F11).'));
    }
  });

  // ---------- confetti (brand colors; skipped with reduced motion) ----------
  function confetti() {
    const cv = document.getElementById('conf'); if (!cv || calm()) return;
    const x = cv.getContext('2d'); const cols = ['#cc0000', '#ffffff', '#ffd27a', '#f7a21b', '#ff5a5a'];
    const bits = Array.from({ length: 260 }, (_, i) => ({ x: 960 + (Math.random() - 0.5) * 300, y: 420, vx: (Math.random() - 0.5) * 34, vy: -12 - Math.random() * 22,
      w: 10 + Math.random() * 12, h: 6 + Math.random() * 8, r: Math.random() * 6, vr: (Math.random() - 0.5) * 0.4, c: cols[i % cols.length] }));
    const t0 = performance.now();
    (function tick(now) {
      const t = (now - t0) / 1000; x.clearRect(0, 0, 1920, 1080);
      for (const b of bits) { b.vy += 0.55; b.vx *= 0.985; b.x += b.vx; b.y += b.vy; b.r += b.vr;
        x.save(); x.globalAlpha = Math.max(0, 1 - Math.max(0, t - 3.2)); x.translate(b.x, b.y); x.rotate(b.r); x.fillStyle = b.c; x.fillRect(-b.w / 2, -b.h / 2, b.w, b.h); x.restore(); }
      if (t < 4.3) requestAnimationFrame(tick); else x.clearRect(0, 0, 1920, 1080);
    })(t0);
  }

  // ================= raffle =================
  const R = { d: null, shown: -1, spinning: false, last: null, poll: null };
  const ROW = 130;
  async function raffleStart() {
    try { R.d = await load('/api/raffle/stage', '/api/tv/raffle'); }
    catch (e) {
      if (e.status === 401) return message('Raffle Drawing', 'Sign in to Community Connection as an Administrator or Culture Committee member, then open this page again. An office TV that is already connected in <a href="/tv">TV mode</a> can show it too.');
      return message('Raffle Drawing', esc(e.message));
    }
    const R0 = R.d.raffle;
    R.shown = R0 ? R0.winners.length : 0;
    R.last = R0 && R0.winners.length ? R0.winners[R0.winners.length - 1] : null;
    rafflePaint();
    clearInterval(R.poll); R.poll = setInterval(rafflePoll, 2500);
  }
  async function rafflePoll() {
    if (R.spinning || document.hidden) return;
    let d; try { d = await load('/api/raffle/stage', '/api/tv/raffle'); } catch (e) { return; }
    const was = R.d.raffle ? R.d.raffle.id : null; R.d = d;
    const X = d.raffle;
    if (!X || X.id !== was) { R.shown = X ? X.winners.length : 0; R.last = X && X.winners.length ? X.winners[X.winners.length - 1] : null; return rafflePaint(); }
    // Someone drew a winner from another screen: spin here too, then land on them.
    if (X.winners.length > R.shown) { const w = X.winners[X.winners.length - 1]; return spin(w, d.names.concat(X.winners.map(v => v.name))); }
    rafflePaint(true);
  }
  function raffleHead(X) {
    if (!X) return `<div class="t"><div class="eb">Community Connection</div><h1>Raffle Drawing</h1></div>`;
    return `<div class="t"><div class="eb">Live drawing · ${esc(X.range)}</div><h1>${esc(X.title)}</h1></div>
      <div class="sbig"><b>${X.winners.length} of ${X.prizes}</b><span>${X.prizes === 1 ? 'Prize' : 'Prizes'} drawn</span></div>`;
  }
  function slots(X, fresh) {
    const list = [];
    for (let i = 1; i <= X.prizes; i++) {
      const w = X.winners.find(v => v.place === i);
      list.push(w ? `<div class="rw${fresh === i ? ' new' : ''}"><span class="n">${i}</span><span class="g"><b>${esc(w.name)}</b><span>${esc([w.department, w.market].filter(Boolean).join(' · '))}</span></span></div>`
        : `<div class="rw open"><span class="n">${i}</span><span class="g"><b>Still in the drum</b></span></div>`);
    }
    return `<div class="rlist${X.prizes > 6 ? ' tight' : ''}">${list.slice(0, 12).join('')}</div>`;
  }
  function rafflePaint(soft, fresh) {
    const d = R.d; const X = d.raffle;
    const ctl = `${d.canDraw && X ? `<button type="button" class="red" data-draw ${X.winners.length >= X.prizes || !d.entries ? 'disabled' : ''}>Draw winner ${Math.min(X.winners.length + 1, X.prizes)}</button><span>or press Space</span>` : '<span>Watching. Winners appear here as they are drawn.</span>'}`;
    if (!X) {
      const N = d.next, L = d.last;
      const body = `<div class="sempty"><div>${N ? `<div class="eb">Up next</div><h2>${esc(N.title)}</h2><p>Prize: ${esc(N.prize)}${N.draw ? ` · Drawing ${day(N.draw, { weekday: 'long', month: 'long', day: 'numeric' })}` : ''}</p>`
        : L ? `<div class="eb">Last drawing · ${esc(L.title)}</div><h2>Congratulations!</h2><p>${L.winners.map(w => `<b>${esc(w.name)}</b>`).join(' · ') || 'No winners recorded.'}</p><p style="margin-top:16px;font-size:1.8rem">Prize: ${esc(L.prize)}</p>`
          : '<h2>No raffle is running</h2><p>When the Culture Committee starts a raffle, the drawing shows here.</p>'}</div></div>`;
      if (soft && document.querySelector('.sempty')) { document.querySelector('.sbody').innerHTML = body; return; }
      return frame(raffleHead(null), body, '<span>No live raffle right now. This screen updates on its own.</span>');
    }
    const done = X.winners.length >= X.prizes;
    const stats = `<span><b>${d.entries.toLocaleString('en-US')}</b>entries in the drum</span><span><b>${d.people}</b>employees still in it</span>`;
    if (soft && document.getElementById('reel')) {
      // Light refresh while nothing is spinning: counts, button, winners list.
      document.querySelector('.rstats').innerHTML = stats;
      document.querySelector('.sbig b').textContent = `${X.winners.length} of ${X.prizes}`;
      const b = document.querySelector('.rdraw'); if (b) { b.disabled = done || !d.entries; b.textContent = done ? 'All prizes drawn' : `Draw winner ${X.winners.length + 1}`; }
      const sl = document.querySelector('.rright .rlist'); if (sl) sl.outerHTML = slots(X, fresh);
      return;
    }
    const w = R.last;
    const body = `<div class="rgrid"><div class="rleft">
        <div class="rprize"><div class="eb">Drawing for · ${esc(X.ruleLabel)}</div><b>${esc(X.prize)}</b></div>
        <div class="reel${w ? ' won' : ''}" id="reel"><div class="rribbon">WINNER</div><div class="rwin"></div><div class="rstrip" id="strip">${w ? `<div></div><div class="w">${esc(w.name)}</div><div></div>` : `<div></div><div class="idle">${d.entries ? 'Ready to draw' : 'No entries yet'}</div><div></div>`}</div></div>
        <div class="rwho${w ? ' on' : ''}" id="who">${w ? whoLine(w) : ''}</div>
        <div class="rbar"><div class="rstats">${stats}</div>
        ${d.canDraw ? `<button type="button" class="rdraw" data-draw ${done || !d.entries ? 'disabled' : ''}>${done ? 'All prizes drawn' : `Draw winner ${X.winners.length + 1}`}</button>` : ''}</div>
      </div><div class="rright"><h2>Winners</h2>${slots(X, fresh)}</div></div>
      <div class="sfoot"><span>Entries add up automatically in the Community Connection app. A winner's other entries leave the drum, so no one wins twice.</span></div>`;
    frame(raffleHead(X), body, ctl);
  }
  const whoLine = w => `<b>${ord(w.place)} prize</b> · ${esc([w.department, w.market].filter(Boolean).join(' · '))}`;

  // The reel: a column of names that slows down and stops on the winner.
  function spin(w, pool) {
    R.spinning = true;
    const reel = document.getElementById('reel'); const strip = document.getElementById('strip');
    const land = () => {
      R.spinning = false; R.shown = Math.max(R.shown, w.place); R.last = w;
      if (R.d.raffle) { if (!R.d.raffle.winners.some(v => v.place === w.place)) R.d.raffle.winners.push(w); }
      rafflePaint(false, w.place); confetti();
      // Pull fresh counts (the winner's entries left the drum).
      load('/api/raffle/stage', '/api/tv/raffle').then(d => { if (!R.spinning) { R.d = d; rafflePaint(true); } }).catch(() => {});
    };
    if (!reel || !strip || calm()) return land();
    reel.classList.remove('won'); document.getElementById('who').classList.remove('on');
    const names = (pool && pool.length ? pool : [w.name]).filter(n => n !== w.name);
    if (!names.length) names.push(w.name);
    const seq = [];
    for (let i = 0; i < 46; i++) seq.push(names[(i * 7 + Math.floor(Math.random() * names.length)) % names.length]);
    seq.push(w.name, names[0]);
    strip.style.transition = 'none';
    strip.innerHTML = '<div></div>' + seq.map((n, i) => `<div class="${i === seq.length - 2 ? 'w' : ''}">${esc(n)}</div>`).join('');
    strip.style.transform = 'translateY(0)';
    void strip.offsetHeight;
    // Row i+1 sits in the window when the strip is moved up by i rows.
    strip.style.transition = 'transform 5.6s cubic-bezier(.12,.62,.1,1)';
    strip.style.transform = `translateY(${-(seq.length - 2) * ROW}px)`;
    let ok = false;
    const fin = () => { if (ok) return; ok = true; land(); };
    strip.addEventListener('transitionend', fin, { once: true });
    setTimeout(fin, 6200);
  }
  async function draw() {
    const X = R.d && R.d.raffle;
    if (!X || !R.d.canDraw || R.spinning || X.winners.length >= X.prizes) return;
    document.querySelectorAll('[data-draw]').forEach(b => { b.disabled = true; });
    let res;
    try { res = await post(`/api/admin/raffles/${X.id}/draw`); }
    catch (e) { toast(e.message); return rafflePaint(true); }
    R.shown = res.winner.place - 1;
    spin(res.winner, res.names);
  }
  document.addEventListener('click', e => { if (e.target.closest('[data-draw]')) draw(); });

  // ================= 50-Hour Club =================
  const K = { d: null, pages: [], i: 0, paused: false, sec: 12, timer: null };
  async function clubStart() {
    try { K.d = await load('/api/club/wall', '/api/tv/club'); }
    catch (e) {
      if (e.status === 401) return message('50-Hour Club', 'Sign in to Community Connection, then open this page again. An office TV that is already connected in <a href="/tv">TV mode</a> can show it too.');
      return message('50-Hour Club', esc(e.message));
    }
    clubPages(); clubPaint(); clubArm();
  }
  // Each person once, under their first year: 12 names a page for each year (newest first), then the all-time list, 15 a page.
  function clubPages() {
    const P = [];
    for (const y of K.d.years) for (let i = 0; i < y.members.length; i += 12) P.push({ kind: 'year', y, list: y.members.slice(i, i + 12), n: i / 12 + 1, of: Math.ceil(y.members.length / 12) });
    const all = K.d.allTime;
    if (K.d.years.length > 1) for (let i = 0; i < all.length; i += 15) P.push({ kind: 'all', list: all.slice(i, i + 15), n: i / 15 + 1, of: Math.ceil(all.length / 15) });
    K.pages = P; if (K.i >= P.length) K.i = 0;
  }
  function clubPaint() {
    const d = K.d; const p = K.pages[K.i];
    const since = d.allTime.length ? Math.min(...d.allTime.map(x => x.since)) : d.year;
    const head = `<div class="t"><div class="eb">Volunteer Wall of Fame</div><h1>The 50-Hour Club</h1></div>
      <div class="sbig"><b>${d.total}</b><span>${d.total === 1 ? 'Member' : 'Members'}${d.total ? ' since ' + since : ''}</span></div>`;
    const ctl = `<button type="button" data-cgo="-1" aria-label="Previous page">◀</button><button type="button" data-cpause>${K.paused ? '▶ Play' : '❚❚ Pause'}</button><button type="button" data-cgo="1" aria-label="Next page">▶</button>
      <select data-cjump aria-label="Jump to page">${K.pages.map((x, i) => `<option value="${i}" ${i === K.i ? 'selected' : ''}>${x.kind === 'year' ? x.y.year : 'All years'}${x.of > 1 ? ` (${x.n} of ${x.of})` : ''}</option>`).join('')}</select>`;
    let body;
    if (!p) body = `<div class="sempty"><div><h2>Who will be first?</h2><p>Give ${d.min_hours} volunteer hours in a year and your name goes on this wall, with the year you made it. It stays here for good.</p></div></div>`;
    else if (p.kind === 'year') {
      const total = p.y.members.length;
      body = `<div class="ctitle"><span class="cyear">${p.y.year}</span><span class="d"><b>${total} new ${total === 1 ? 'member' : 'members'} gave ${d.min_hours}+ hours</b>${p.y.year === d.year ? 'and counting. ' : ''}A ★ beside a name is each later year they made it again.</span>${p.of > 1 ? `<span class="pg">Page ${p.n} of ${p.of}</span>` : ''}</div>
        <div class="cgrid">${p.list.map((m, i) => `<div class="plate" style="animation-delay:${i * 45}ms"><span class="nm"><b>${esc(m.name)}</b>${(m.badges || []).map(y => `<i class="bd" title="Made the club again in ${y}">★ ${y}</i>`).join('')}</span><span>${esc(m.market || '')}${m.joined_on ? ' · made it ' + day(m.joined_on) : ''}</span></div>`).join('')}</div>${p.n === p.of && p.y.returning ? `<div class="cret">★ ${p.y.returning} returning ${p.y.returning === 1 ? 'member' : 'members'} made it again in ${p.y.year}. Their star is beside their name under the year they first joined.</div>` : ''}`;
    } else {
      body = `<div class="ctitle"><span class="cyear" style="font-size:6rem">All years</span><span class="d"><b>Every member, every year they made it</b>Most years first.</span>${p.of > 1 ? `<span class="pg">Page ${p.n} of ${p.of}</span>` : ''}</div>
        <div class="cgrid all">${p.list.map((m, i) => `<div class="plate" style="animation-delay:${i * 45}ms"><b>${esc(m.name)}</b><span class="yrs">${m.years.map(y => `<i>${y}</i>`).join('')}</span></div>`).join('')}</div>`;
    }
    const prog = p && K.pages.length > 1 ? `<div class="sprog"><i style="animation-duration:${K.sec}s;animation-play-state:${K.paused ? 'paused' : 'running'}"></i></div>` : '';
    frame(head, body + (K.pages.length > 1 ? `<div style="flex:1"></div><div class="sdots">${K.pages.map((x, i) => `<i class="${i === K.i ? 'on' : ''}"></i>`).join('')}</div>` : ''), ctl, prog);
  }
  function clubArm() { clearTimeout(K.timer); if (!K.paused && K.pages.length > 1) K.timer = setTimeout(() => { K.i = (K.i + 1) % K.pages.length; clubPaint(); clubArm(); }, K.sec * 1000); }
  function clubStep(n) { const L = K.pages.length || 1; K.i = (K.i + n + L) % L; clubPaint(); clubArm(); }
  document.addEventListener('click', e => {
    const b = e.target.closest('[data-cgo],[data-cpause]'); if (!b) return;
    if (b.dataset.cgo) clubStep(+b.dataset.cgo); else { K.paused = !K.paused; clubPaint(); clubArm(); }
  });
  document.addEventListener('change', e => { if (e.target.dataset.cjump !== undefined) { K.i = +e.target.value; clubPaint(); clubArm(); } });
  // New members join on their own: refresh every 5 minutes.
  setInterval(() => { if (show !== 'club' || !K.d) return; load('/api/club/wall', '/api/tv/club').then(d => { K.d = d; clubPages(); }).catch(() => {}); }, 5 * 60 * 1000);

  document.addEventListener('keydown', e => {
    if (e.target.tagName === 'SELECT' || e.target.tagName === 'INPUT') return;
    idle();
    if (show === 'raffle' && (e.key === ' ' || e.key === 'Enter') && !e.target.closest('button,a')) { e.preventDefault(); draw(); }
    if (show === 'club') {
      if (e.key === 'ArrowRight') clubStep(1);
      else if (e.key === 'ArrowLeft') clubStep(-1);
      else if (e.key === ' ') { e.preventDefault(); K.paused = !K.paused; clubPaint(); clubArm(); }
    }
  });

  document.title = show === 'club' ? '50-Hour Club · Community Connection' : 'Raffle Drawing · Community Connection';
  (show === 'club' ? clubStart : raffleStart)();
})();
