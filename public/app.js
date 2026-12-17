'use strict';
/* Community Connection, pilot phase 1. Vanilla JS single-page app; the server enforces every permission. */
(function () {
  const I = window.ICONS;
  const $ = s => document.querySelector(s);
  const main = $('#main');
  const S = { me: null, perms: [], meta: null, admin: false, checkin: null, checkinShown: false };

  // ---------- helpers ----------
  const esc = v => String(v == null ? '' : v).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const can = p => S.perms.includes(p);
  const roles = () => (S.me && S.me.roles) || [];
  const hasAdmin = () => roles().length > 0;
  const n1 = x => (Math.round(x * 10) / 10).toLocaleString('en-US');
  // Headquarters floor: stored "10" or "Ground", shown "10th floor" / "Ground floor".
  const floorLabel = f => { if (!f) return ''; const n = Number(f); if (!Number.isInteger(n)) return /floor/i.test(f) ? f : `${f} floor`; return `${n}${n % 100 >= 11 && n % 100 <= 13 ? 'th' : ({ 1: 'st', 2: 'nd', 3: 'rd' })[n % 10] || 'th'} floor`; };
  const n2 = x => (Math.round(x * 100) / 100).toLocaleString('en-US', { maximumFractionDigits: 2 });
  const money = x => '$' + Math.round(x).toLocaleString('en-US');
  const d8 = iso => new Date(iso + 'T12:00:00');
  const fmtDate = (iso, o = { weekday: 'short', month: 'short', day: 'numeric' }) => iso ? d8(iso).toLocaleDateString('en-US', o) : '';
  const fmtT = t => { if (!t) return ''; const [h, m] = t.split(':').map(Number); return `${(h % 12) || 12}:${String(m).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`; };
  const hrs = m => n1(m / 60);
  const ROLE = { admin: 'Administrator', mkt: 'Marketing', comp: 'Compliance', ccm: 'Culture Committee', mkta: 'Market admin', it: 'IT help desk' };
  // What each role does, shown next to the role switches on a person's page (Eddie, Dec 15 2026).
  const ROLE_ABOUT = { admin: 'Everything, including App Usage and settings', mkt: 'Ticketed events, photos, videos and swag. No volunteer, CNB or off-the-clock events, and no shirt hand-outs',
    comp: 'Reports and reviews. No App Usage report', ccm: 'Kiosk, sign-up lists, 50-Hour Club shirts and the committee hub', mkta: 'Events, volunteer opportunities, people and hours for their own market', it: 'Find people and reset sign-ins' };
  const OT = { community: 'Volunteer (nonprofit)', bank: 'CNB internal event', social: 'Off the clock' };
  const STATUS = { pending: '<span class="pill warn">Pending</span>', approved: '<span class="pill ok">Approved</span>', rejected: '<span class="pill">Not approved</span>' };

  function toast(msg) {
    const t = $('#toast'); t.textContent = msg; t.hidden = false;
    clearTimeout(toast.h); toast.h = setTimeout(() => { t.hidden = true; }, 3200);
  }
  async function api(method, path, body) {
    const r = await fetch('/api' + path, {
      method, credentials: 'same-origin',
      headers: { 'X-Requested-With': 'cc', ...(body ? { 'Content-Type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined
    });
    let data = {};
    try { data = await r.json(); } catch (e) { /* non-JSON */ }
    if (r.status === 401 && path !== '/login' && path !== '/me/password') { S.me = null; go('#/login'); throw new Error(data.error || 'Please sign in.'); }
    if (r.status === 403 && data.mustChange) { go('#/password'); throw new Error(data.error); }
    if (r.status === 428 && data.terms) { S.me = null; go('#/terms'); throw new Error(data.error); }
    if (!r.ok) { const e = new Error(data.error || 'Something went wrong.'); e.data = data; e.status = r.status; throw e; }
    return data;
  }
  const get = p => api('GET', p);
  const go = h => { if (location.hash !== h) location.hash = h; else route(); };
  const formData = form => Object.fromEntries(new FormData(form).entries());
  function showErr(el, e) { if (el) { el.textContent = e.message; el.hidden = false; } else toast(e.message); }
  // Download a CSV through fetch so the session cookie and headers apply.
  async function download(path, name) {
    const r = await fetch('/api' + path, { credentials: 'same-origin' });
    if (!r.ok) return toast('Download failed.');
    const url = URL.createObjectURL(await r.blob());
    const a = document.createElement('a'); a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  // ---------- dialogs ----------
  // Keeps keyboard focus inside an open dialog and closes it with Escape (when it can be closed).
  function trapFocus(wrap, onEsc) {
    const prev = document.activeElement;
    wrap.addEventListener('keydown', e => {
      if (e.key === 'Escape' && onEsc) { e.preventDefault(); onEsc(); return; }
      if (e.key !== 'Tab') return;
      const f = [...wrap.querySelectorAll('button:not([disabled]),a[href],input:not([disabled]),select,textarea')].filter(x => x.offsetParent !== null);
      if (!f.length) return;
      if (e.shiftKey && document.activeElement === f[0]) { e.preventDefault(); f[f.length - 1].focus(); }
      else if (!e.shiftKey && document.activeElement === f[f.length - 1]) { e.preventDefault(); f[0].focus(); }
    });
    return () => { if (prev && prev.focus) prev.focus(); };
  }
  // In-app replacement for window.confirm: same look on every phone, and screen-reader friendly.
  function ask(message, { yes = 'Yes', no = 'Go back', danger = true } = {}) {
    return new Promise(resolve => {
      const wrap = document.createElement('div');
      wrap.className = 'ccmodal'; wrap.setAttribute('role', 'alertdialog'); wrap.setAttribute('aria-modal', 'true'); wrap.setAttribute('aria-labelledby', 'askT');
      wrap.innerHTML = `<div class="ccbox sheet"><h2 id="askT">${esc(message)}</h2><button class="btn ${danger ? 'red' : ''}" data-a="1">${esc(yes)}</button><button class="btn ghost" data-a="0">${esc(no)}</button></div>`;
      document.body.appendChild(wrap);
      let restore;
      const end = v => { wrap.remove(); restore(); resolve(v); };
      restore = trapFocus(wrap, () => end(false));
      wrap.addEventListener('click', e => { const b = e.target.closest('[data-a]'); if (b) end(b.dataset.a === '1'); else if (e.target === wrap) end(false); });
      wrap.querySelector('[data-a="0"]').focus();
    });
  }

  // Asks for a 6-digit code from the authenticator app. Resolves to the code, or null if cancelled.
  function askCode(message = 'Enter the 6-digit code from your authenticator app.') {
    return new Promise(resolve => {
      const wrap = document.createElement('div');
      wrap.className = 'ccmodal'; wrap.setAttribute('role', 'dialog'); wrap.setAttribute('aria-modal', 'true'); wrap.setAttribute('aria-labelledby', 'acT');
      wrap.innerHTML = `<form class="ccbox sheet"><h2 id="acT">${esc(message)}</h2><input class="input" name="code" inputmode="numeric" autocomplete="one-time-code" maxlength="7" required aria-label="Code"><button class="btn red" type="submit">Continue</button><button class="btn ghost" type="button" data-x>Cancel</button></form>`;
      document.body.appendChild(wrap);
      let restore;
      const end = v => { wrap.remove(); restore(); resolve(v); };
      restore = trapFocus(wrap, () => end(null));
      wrap.querySelector('form').addEventListener('submit', e => { e.preventDefault(); end(e.target.code.value.trim() || null); });
      wrap.querySelector('[data-x]').addEventListener('click', () => end(null));
      wrap.querySelector('input').focus();
    });
  }

  // ---------- install (add to home screen) ----------
  const INST = { evt: null };
  const standalone = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
  const isIOS = () => /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const canInstall = () => !standalone() && (INST.evt || isIOS());
  window.addEventListener('beforeinstallprompt', e => { e.preventDefault(); INST.evt = e; if (location.hash === '' || location.hash === '#/') { const n = $('#instSlot'); if (n) n.innerHTML = installCard(); } });
  window.addEventListener('appinstalled', () => { INST.evt = null; localStorage.setItem('cc_inst_hide', '1'); toast('Installed. Open Community Connection from your home screen.'); });
  function installCard() {
    if (!canInstall() || localStorage.getItem('cc_inst_hide') === '1') return '';
    return `<div class="instcard"><img src="/img/icon-192.png?v=heart1" alt=""><div class="grow"><b>Put the app on your phone</b><small>One tap from your home screen, full screen, no app store.</small></div>
      <button class="btn sm red" data-install>Install</button><button class="iconbtn" data-insthide aria-label="Hide this">${I.x}</button></div>`;
  }
  async function install() {
    if (INST.evt) { INST.evt.prompt(); const r = await INST.evt.userChoice.catch(() => ({})); INST.evt = null; if (r.outcome === 'accepted') localStorage.setItem('cc_inst_hide', '1'); return; }
    const wrap = document.createElement('div');
    wrap.className = 'ccmodal'; wrap.setAttribute('role', 'dialog'); wrap.setAttribute('aria-modal', 'true'); wrap.setAttribute('aria-labelledby', 'insT');
    const safari = !/crios|fxios|edgios/i.test(navigator.userAgent);
    wrap.innerHTML = `<div class="ccbox sheet"><h2 id="insT">Add It to Your Home Screen</h2>
      ${isIOS() ? `<ol class="steps">${safari ? '' : '<li>Open this page in <b>Safari</b> (iPhone only lets Safari add web apps).</li>'}
        <li>Tap the <b>Share</b> button <span class="shareico" aria-hidden="true">${SHARE}</span> at the bottom of the screen.</li>
        <li>Scroll down and tap <b>Add to Home Screen</b>.</li><li>Tap <b>Add</b>. The CNB icon appears with your other apps.</li></ol>`
      : `<ol class="steps"><li>Open your browser menu (<b>⋮</b> at the top right).</li><li>Tap <b>Install app</b> or <b>Add to Home screen</b>.</li><li>Tap <b>Install</b>.</li></ol>`}
      <button class="btn red" data-x>Got it</button></div>`;
    document.body.appendChild(wrap);
    let restore;
    const close = () => { wrap.remove(); restore(); };
    restore = trapFocus(wrap, close);
    wrap.addEventListener('click', e => { if (e.target === wrap || e.target.closest('[data-x]')) close(); });
    wrap.querySelector('[data-x]').focus();
  }
  const SHARE = '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3v12M8 7l4-4 4 4M5 12v7a2 2 0 002 2h10a2 2 0 002-2v-7"/></svg>';
  document.addEventListener('click', e => {
    if (e.target.closest('[data-install]')) { e.preventDefault(); install(); }
    const h = e.target.closest('[data-insthide]');
    if (h) { localStorage.setItem('cc_inst_hide', '1'); h.closest('.instcard').remove(); }
  });

  // ---------- refresh helpers (Dec 2026 visual refresh) ----------
  const SUN = '<img class="xsun" src="/img/sun-white.png" alt="">';
  const band = inner => `<section class="xband">${SUN}${inner}</section>`;
  const helloWord = () => { const hr = new Date().getHours(); return hr < 12 ? 'Good morning' : hr < 17 ? 'Good afternoon' : 'Good evening'; };
  const compact = x => x >= 1000 ? '$' + n1(x / 1000) + 'K' : money(x);
  const stub = iso => `<div class="xstub"><span class="xmo">${fmtDate(iso, { month: 'short' })}</span><span class="xdy">${d8(iso).getDate()}</span><span class="xwd">${fmtDate(iso, { weekday: 'short' })}</span></div>`;
  const chev = () => (I.right || '').replace('<svg', '<svg class="xchev"');
  const ic = name => `<span class="xic">${I[name] || ''}</span>`;

  // ---------- chrome ----------
  // Five places on a phone: Home, Volunteer, Play, Activity, More. Everything else lives under More.
  function navItems() {
    const items = [['#/', 'Home', I.home], ['#/volunteer', 'Volunteer', I.heart], ['#/play', 'Play', I.game], ['#/activity', 'Activity', I.cal], ['#/more', 'More', I.more]];
    // Ledger (the AI assistant) is no longer a tab: it floats in the bottom-right corner on every page (Eddie, Dec 15 2026).
    // People with a role get one more link on wide screens; on phones their tools are on Home and under More.
    if (hasAdmin()) items.splice(items.length - 1, 0, ['#/admin', 'Admin Desk', I.grid]);
    return items;
  }
  // "View as": a yellow bar on every page while an Administrator sees the app as someone else.
  function paintViewAs() {
    let bar = document.getElementById('viewasBar');
    if (!S.viewAs) { if (bar) bar.remove(); document.body.classList.remove('viewing-as'); return; }
    if (!bar) { bar = document.createElement('div'); bar.id = 'viewasBar'; bar.setAttribute('role', 'status'); document.body.prepend(bar); }
    document.body.classList.add('viewing-as');
    bar.innerHTML = `<span>👁 Viewing as <b>${esc(S.viewAs.name)}</b>. Anything you do is logged as ${esc(S.viewAs.by)} for ${esc(S.viewAs.name)}.</span><button class="btn sm" type="button" id="viewasStop">Stop viewing</button>`;
    bar.querySelector('#viewasStop').onclick = async () => {
      const back = S.viewAs.id;
      try { await api('POST', '/view-as/stop'); } catch (e) { /* signed out already */ }
      S.me = null; S.meta = null; S.sum = null; S.viewAs = null; S.checkinShown = false; paintViewAs(); go('#/admin/person/' + back);
    };
  }
  function paintChrome(hash) {
    paintViewAs();
    const signedIn = !!S.me && !S.me.must_change && !S.terms;
    $('#top').hidden = !signedIn;
    const tb = $('#tabbar');
    tb.hidden = !signedIn;
    paintLedgerFab(signedIn, hash);
    if (!signedIn) return;
    const items = navItems();
    const tabs = items.filter(i => i[0] !== '#/admin'); // phones keep five tabs
    const cur = (h, phone) => (h === '#/' ? hash === '#/' || hash === ''
      : h === '#/admin' ? hash.startsWith('#/admin')
      : h === '#/more' ? ['#/more', '#/profile', '#/resume', '#/password', '#/committee', '#/guests'].some(x => hash.startsWith(x)) || (phone && hash.startsWith('#/admin'))
      : hash.startsWith(h));
    const waiting = waitingTotal();
    const badge = waiting ? `<span class="xbdg" aria-label="${waiting} waiting on you">${waiting}</span>` : '';
    // The waiting count sits on Admin Desk (wide screens) or More (phones).
    const link = phone => ([h, l, ic]) => `<a href="${h}" ${h === '#/ask' ? 'class="xled" ' : ''}${cur(h, phone) ? 'aria-current="page"' : ''}>${ic}<span>${l}</span>${(phone ? h === '#/more' : h === '#/admin') ? badge : ''}</a>`;
    $('#nav').innerHTML = items.map(link(false)).join('');
    tb.innerHTML = tabs.map(link(true)).join('');
    tb.classList.toggle('six', tabs.length > 5);
    if (hasAdmin() && !S.sum && !S.sumLoading) { S.sumLoading = true; get('/admin/summary').then(x => { S.sum = x; S.sumLoading = false; paintChrome(location.hash); }).catch(() => { S.sumLoading = false; S.sum = {}; }); }
    const av = $('#avBtn');
    av.textContent = (S.me.first_name[0] + S.me.last_name[0]).toUpperCase();
    if (S.me.has_photo) av.innerHTML = `<img class="avimg" alt="" src="/api/people/${S.me.id}/photo">`;
    av.setAttribute('aria-label', 'Your account menu');
    paintAvMenu();
  }
  // Ledger's floating button (bottom right, above the tab bar on phones). Tapping it opens a small chat panel over the
  // page, so people can ask a question without losing their place. The full page (#/ask) still works from the menu.
  function paintLedgerFab(signedIn, hash) {
    let fab = document.getElementById('ledFab');
    // Hidden on its own page and during a practice call (the call has its own microphone and send buttons there).
    const show = signedIn && !!S.asst && !/^#\/(ask|practice\/\d+\/talk)/.test(String(hash || ''));
    if (!show) { if (fab) fab.hidden = true; closeLedger(); return; }
    if (!fab) {
      fab = document.createElement('button'); fab.id = 'ledFab'; fab.type = 'button'; fab.className = 'ledfab';
      fab.setAttribute('aria-haspopup', 'dialog'); fab.setAttribute('aria-expanded', 'false');
      fab.addEventListener('click', () => (document.getElementById('ledPanel') ? closeLedger(true) : openLedger()));
      $('#app').appendChild(fab);
    }
    fab.hidden = false;
    fab.innerHTML = `${I.chat}<span class="ledfab-l">${esc(S.asst.name)}</span>`;
    fab.setAttribute('aria-label', `Ask ${S.asst.name}, the AI assistant`);
  }
  function openLedger() {
    if (document.getElementById('ledPanel')) return;
    const p = document.createElement('section');
    p.id = 'ledPanel'; p.className = 'ledpanel'; p.setAttribute('role', 'dialog'); p.setAttribute('aria-label', `Ask ${S.asst.name}`);
    p.innerHTML = `<header class="ledhead"><span class="ledav">${I.chat}</span><b>${esc(S.asst.name)}</b><span class="aitag">AI assistant</span><span style="flex:1"></span>
      <a class="linkbtn" href="#/ask" id="ledFull">Full page</a><button type="button" class="ledx" id="ledX" aria-label="Close">✕</button></header><div class="ledbody" id="ledBody"></div>`;
    $('#app').appendChild(p);
    const fab = document.getElementById('ledFab'); if (fab) { fab.setAttribute('aria-expanded', 'true'); fab.classList.add('open'); }
    p.querySelector('#ledX').addEventListener('click', () => closeLedger(true));
    p.querySelector('#ledFull').addEventListener('click', () => closeLedger());
    p.addEventListener('keydown', e => { if (e.key === 'Escape') { e.preventDefault(); closeLedger(true); } });
    vAsk(p.querySelector('#ledBody'));
  }
  function closeLedger(focusFab) {
    const p = document.getElementById('ledPanel'); if (p) p.remove();
    const fab = document.getElementById('ledFab');
    if (fab) { fab.setAttribute('aria-expanded', 'false'); fab.classList.remove('open'); if (focusFab) fab.focus(); }
  }

  // Tap your initials (top right) for a short menu: profile, activity, notifications, Admin Desk, Ledger, and Sign Out.
  // Keyboard friendly: Enter/Space or Down Arrow opens it, arrows move, Esc or a tap outside closes it.
  function paintAvMenu() {
    const av = $('#avBtn');
    let m = document.getElementById('avMenu');
    if (!m) { m = document.createElement('div'); m.id = 'avMenu'; m.className = 'acctmenu'; m.setAttribute('role', 'menu'); m.hidden = true; $('#top').appendChild(m); }
    av.setAttribute('aria-haspopup', 'menu'); av.setAttribute('aria-controls', 'avMenu');
    if (m.hidden) av.setAttribute('aria-expanded', 'false');
    const item = (h, label, icn, extra) => `<a role="menuitem" tabindex="-1" href="${h}">${I[icn] || ''}<span>${esc(label)}</span>${extra || ''}</a>`;
    const w = waitingTotal();
    m.innerHTML = `<div class="avhead"><b>${esc(S.me.first_name + ' ' + S.me.last_name)}</b><small>${esc(S.me.market || '')}${S.me.branch ? ', ' + esc(S.me.branch) : ''}</small></div>`
      + item('#/profile', 'My Profile', 'user') + item('#/activity', 'My Activity', 'cal')
      + item(live('inbox') || '#/more', 'Notifications', 'bell')
      + (hasAdmin() ? item('#/admin', 'Admin Desk', 'grid', w ? `<span class="avbdg" aria-label="${w} waiting on you">${w}</span>` : '') : '')
      + (S.asst ? item('#/ask', `Ask ${S.asst.name}`, 'chat') : '')
      + item('#/more', 'Everything Else', 'more')
      + '<div class="avsep" role="separator"></div>'
      + `<button role="menuitem" tabindex="-1" type="button" class="avout" id="avOut">${I.out}<span>Sign Out</span></button>`;
    m.querySelector('#avOut').addEventListener('click', () => { closeAvMenu(); signOut(); });
    m.querySelectorAll('a').forEach(a => a.addEventListener('click', () => closeAvMenu()));
    if (av.dataset.wired) return;
    av.dataset.wired = '1';
    const items = () => [...m.querySelectorAll('[role="menuitem"]')];
    const open = focusFirst => {
      const r = av.getBoundingClientRect();
      m.style.top = Math.round(r.bottom + 8) + 'px';
      m.style.right = Math.max(8, Math.round(window.innerWidth - r.right)) + 'px';
      m.hidden = false; av.setAttribute('aria-expanded', 'true');
      if (focusFirst) items()[0].focus();
    };
    av.addEventListener('click', e => { e.preventDefault(); m.hidden ? open(e.detail === 0) : closeAvMenu(); });
    av.addEventListener('keydown', e => { if (e.key === 'ArrowDown') { e.preventDefault(); open(true); } });
    m.addEventListener('keydown', e => {
      const list = items(), i = list.indexOf(document.activeElement);
      if (e.key === 'Escape') { e.preventDefault(); closeAvMenu(true); }
      else if (e.key === 'ArrowDown') { e.preventDefault(); list[(i + 1) % list.length].focus(); }
      else if (e.key === 'ArrowUp') { e.preventDefault(); list[(i - 1 + list.length) % list.length].focus(); }
      else if (e.key === 'Home') { e.preventDefault(); list[0].focus(); }
      else if (e.key === 'End') { e.preventDefault(); list[list.length - 1].focus(); }
      else if (e.key === 'Tab') closeAvMenu();
      else if (e.key === ' ' && document.activeElement && document.activeElement.tagName === 'A') { e.preventDefault(); document.activeElement.click(); }
    });
    document.addEventListener('pointerdown', e => { if (!m.hidden && !m.contains(e.target) && !av.contains(e.target)) closeAvMenu(); });
    document.addEventListener('keydown', e => { if (e.key === 'Escape' && !m.hidden) closeAvMenu(true); });
    window.addEventListener('resize', () => closeAvMenu());
    window.addEventListener('hashchange', () => closeAvMenu());
  }
  function closeAvMenu(refocus) {
    const m = document.getElementById('avMenu'), av = $('#avBtn');
    if (!m || m.hidden) return;
    m.hidden = true; av.setAttribute('aria-expanded', 'false');
    if (refocus) av.focus();
  }

  // Feature modules: routes, live links that replace preview links, and admin tools.
  const MODS = () => window.CC_MODS || [];
  const modRoutes = () => MODS().flatMap(m => m.routes || []);
  // The live screen for a preview view key ('events', 'rewards'...), or null while it's still preview-only.
  const live = v => { for (const m of MODS()) { const f = m.links && m.links[v]; const h = f && f(); if (h) return h; } return null; };
  const modTools = () => MODS().flatMap(m => (m.tools ? m.tools() : []));
  // Home cards from modules (live raffle, next ticketed event...), filled in after Home paints so Home never waits on them.
  async function modHome() {
    const slot = $('#modHome'); if (!slot) return;
    const parts = await Promise.all(MODS().filter(m => m.home).map(m => m.home().catch(() => '')));
    if (slot.isConnected) { slot.innerHTML = parts.join(''); MODS().forEach(m => m.wireHome && m.wireHome(slot)); }
  }

  // Play page sections from modules (Game Day: Daily Five, streak, scratch card, bingo, live games), at the top of Play.
  async function modPlay() {
    const slot = $('#modPlay'); if (!slot) return;
    const parts = await Promise.all(MODS().filter(m => m.play).map(m => m.play().catch(() => '')));
    if (slot.isConnected) { slot.innerHTML = parts.join(''); MODS().forEach(m => m.wirePlay && m.wirePlay(slot)); }
  }

  // ---------- router ----------
  const routes = [
    [/^#\/login$/, vLogin], [/^#\/password$/, vPassword], [/^#\/2step$/, vTwoStep],
    [/^#\/?$/, vHome], [/^#\/volunteer$/, vVolunteer], [/^#\/opp\/(\d+)$/, vOpp], [/^#\/activity$/, vActivity],
    [/^#\/log$/, vLog], [/^#\/log\/board(?:\/(\d+))?$/, vLogBoard], [/^#\/terms$/, vTerms], [/^#\/gallery$/, vGallery], [/^#\/share-photos(?:\/([a-z0-9-]+))?$/, vSharePhotos], [/^#\/admin\/photos$/, vAdminPhotos], [/^#\/dashboard$/, vDashboard], [/^#\/gallery\/([a-z0-9-]+)$/, vGalleryAlbum],
    [/^#\/admin\/terms$/, vAdminTerms], [/^#\/admin\/push$/, vAdminPush], [/^#\/profile$/, vProfile], [/^#\/resume$/, vResume], [/^#\/points$/, vPoints],
    [/^#\/play$/, vPlay], [/^#\/play\/([a-z]+)$/, vGame], [/^#\/more$/, vMore], [/^#\/admin\/more$/, () => go('#/more')],
    [/^#\/admin$/, vAdminHome], [/^#\/admin\/opps$/, vAdminOpps], [/^#\/admin\/opp\/(new|\d+)$/, vAdminOppEdit],
    [/^#\/admin\/roster\/(\d+)$/, vAdminRoster], [/^#\/admin\/approvals$/, vApprovals], [/^#\/admin\/people$/, vPeople],
    [/^#\/admin\/person\/(\d+)$/, vPerson], [/^#\/admin\/import(?:\/([a-z]+))?$/, vImport], [/^#\/admin\/album\/(\d+)$/, vAlbum], [/^#\/admin\/reports$/, vReports], [/^#\/admin\/reports\/build$/, vBuilder], [/^#\/admin\/points$/, vAdminPoints], [/^#\/admin\/points\/(\d+)$/, vAdminPointsPerson],
    [/^#\/admin\/settings$/, vSettings], [/^#\/admin\/security$/, vSecurity], [/^#\/admin\/content$/, vContent], [/^#\/admin\/content\/import$/, vContentImport], [/^#\/admin\/content\/guide$/, vContentGuide],
    [/^#\/admin\/content\/(new-[a-z_]+|\d+)$/, vContentEdit], [/^#\/admin\/601$/, v601], [/^#\/admin\/601\/(new|\d+)$/, v601Edit],
    [/^#\/ask$/, vAsk], [/^#\/committee$/, vCommittee], [/^#\/admin\/assistant$/, vAdminAssistant], [/^#\/admin\/org$/, vAdminOrg],
    [/^#\/admin\/email$/, vAdminEmail], [/^#\/admin\/email\/(new|\d+)$/, vAdminEmailEdit], [/^#\/admin\/texting$/, vTexting], [/^#\/admin\/texting\/opp\/(\d+)$/, vTexting]
  ];
  async function route() {
    const hash = location.hash || '#/';
    try {
      if (!S.me && hash !== '#/login') {
        const r = await get('/me');
        // A shared form link (/r/<code>) opens the form after sign-in.
        if (!r.user) { if (/^#\/r\/[a-z0-9]+$/i.test(hash)) sessionStorage.setItem('cc_next', hash); return go('#/login'); }
        S.me = r.user; S.perms = r.perms; S.dash = !!r.dash; S.checkin = r.checkin || null; S.hub = !!r.hub; S.asst = r.assistant || null; S.terms = r.terms || null; S.viewAs = r.viewAs || null;
        if (!S.me.must_change && !S.terms) { const mm = await get('/mods').catch(() => ({ perms: [] })); S.perms = S.perms.concat(mm.perms || []); }
      }
      if (S.me && S.me.must_change && hash !== '#/password') return go('#/password');
      // Terms and disclosures come right after the password: nothing else opens until they're accepted.
      if (S.me && !S.me.must_change && S.terms && hash !== '#/terms') return go('#/terms');
      if (hash === '#/terms' && S.me && !S.terms) return go('#/');
      // Admin roles: the code step comes right after the password (it can be put off; admin tools stay off until then).
      // Terms first, then the code step; otherwise the two pages would keep sending people to each other.
      if (S.me && !S.me.must_change && !S.terms && S.me.mfa && S.me.mfa.pending && !S.mfaLater && hash !== '#/2step') return go('#/2step');
      if (S.me && !S.meta && !S.me.must_change && !S.terms) S.meta = await get('/meta');
      S.admin = hash.startsWith('#/admin');
      if (S.admin && !hasAdmin()) return go('#/');
      if (hash === '#/' && sessionStorage.getItem('cc_next')) { const nx = sessionStorage.getItem('cc_next'); sessionStorage.removeItem('cc_next'); return go(nx); }
      if (hash.startsWith('#/admin/approvals')) S.sum = null; // refresh the waiting count
      paintChrome(hash);
      const m = routes.concat(modRoutes()).find(([re]) => re.test(hash));
      if (!m) return go('#/');
      // Bank-network lock: show its screen before a closed section loads (the server blocks the data either way).
      if (S.me && !S.terms && !S.me.must_change && hash !== '#/admin/network') {
        if (!S.net || S.net.at < Date.now() - 60000) S.net = { at: Date.now(), ...(await get('/netlock').catch(() => ({ sections: [] }))) };
        const sec = S.net.sections.find(x => x.hash.some(h => hash === h || hash.startsWith(h + '/')));
        if (sec) { const e = new Error(sec.label); e.data = { networkOnly: true, section: sec.label, test: S.net.test }; throw e; }
      }
      main.innerHTML = '<p class="muted">Loading…</p>';
      await m[1](...hash.match(m[0]).slice(1));
      // Feature modules can add to a screen once it has painted (a tab, a panel, the header bell).
      MODS().forEach(x => { if (x.after) { try { x.after(hash); } catch (err) { console.error(err); } } });
      window.scrollTo(0, 0);
      if (S.checkin && S.checkin.due && !S.checkinShown && S.meta) { S.checkinShown = true; checkinModal(); }
    } catch (e) {
      // Bank-network lock (src/netlock.js): a friendly screen instead of an error.
      if (e.data && e.data.networkOnly) {
        main.innerHTML = `<div class="panel" style="max-width:560px;margin:24px auto;text-align:center">${e.data.test ? '<p><span class="pill warn">Test mode</span></p>' : ''}
          <div style="color:var(--navy,#26337a)">${I.lock.replace('<svg', '<svg width="48" height="48"')}</div><h1>Available on the Bank Network Only</h1>
          <p>${esc(e.data.section || 'This section')} opens only from CNB's network. Connect to CNB Wi-Fi or use a bank computer, then try again.</p>
          <p class="muted">Everything else in the app still works from anywhere.</p>
          ${e.data.test ? '<p class="muted">You\'re testing as if you were off the bank network. Nobody else sees this. <a href="#/admin/network">Stop the test</a></p>' : (S.perms || []).includes('security.view') ? '<p class="muted"><a href="#/admin/network">Bank Network Lock settings</a></p>' : ''}
          <a class="btn red" href="#/">Go Home</a></div>`;
        return;
      }
      main.innerHTML = `<div class="panel"><p class="err">${esc(e.message)}</p><a class="btn ghost" href="#/">Go home</a></div>`;
    }
  }
  window.addEventListener('hashchange', route);

  // ================= sign-in =================
  function vLogin() {
    $('#top').hidden = true; $('#tabbar').hidden = true;
    main.innerHTML = '';
    const wrap = document.createElement('div');
    wrap.className = 'login';
    wrap.innerHTML = `<div class="xlhd"><img class="xlogo" src="/img/logo-white.png" alt="Community National Bank"><h1>Community Connection</h1><p>Volunteer, play and keep up with your CNB team.</p></div>
      <img class="xlsun" src="/img/sun-white.png" alt="">
      <form class="panel" id="lf" autocomplete="on">
      <div class="field"><label for="lu">Username</label><input class="input" id="lu" name="username" autocomplete="username" autocapitalize="none" required></div>
      <div class="field"><label for="lp">Password</label><div class="xpw"><input class="input" id="lp" name="password" type="password" autocomplete="current-password" required><button type="button" id="lpShow" aria-label="Show password" aria-pressed="false">${I.eye}</button></div></div>
      <p class="err" id="le" hidden></p>
      <button class="btn red" type="submit">Sign in</button>
      <details class="xforgot"><summary>Forgot your password?</summary><p id="forgot" style="margin:0">Ask your Culture Committee lead or an admin to reset it. They can give you a temporary one right away.</p></details>
    </form>`;
    main.appendChild(wrap);
    main.style.padding = '0';
    $('#lpShow').addEventListener('click', e => {
      const b = e.currentTarget, p = $('#lp'), show = p.type === 'password';
      p.type = show ? 'text' : 'password';
      b.setAttribute('aria-pressed', String(show)); b.setAttribute('aria-label', show ? 'Hide password' : 'Show password');
      b.innerHTML = show ? I.eyeoff : I.eye;
    });
    get('/public-config').then(c => {
      if (!c.helpdeskEmail) return;
      const subj = encodeURIComponent('Community Connection password reset');
      const body = encodeURIComponent('Hi IT,\n\nPlease reset my Community Connection password.\n\nName:\nBranch:\nUsername (if you know it):\nBest phone number to reach me:\n');
      $('#forgot').innerHTML = `Ask your Culture Committee lead or an admin to reset it. They can give you a temporary one right away. If you have work email, you can also <a href="mailto:${esc(c.helpdeskEmail)}?subject=${subj}&body=${body}">email the IT help desk</a>.`;
    }).catch(() => {});
    $('#lf').addEventListener('submit', async e => {
      e.preventDefault();
      try {
        const r = await api('POST', '/login', formData(e.target));
        main.style.padding = '';
        S.me = null; S.meta = null; S.sum = null;
        S.mfaLater = false;
        go(r.mustChange ? '#/password' : r.mfa ? '#/2step' : '#/');
      } catch (err) { showErr($('#le'), err); }
    });
  }

  function vPassword() {
    const first = S.me && S.me.must_change;
    main.innerHTML = `<form class="panel" id="pf" style="max-width:460px">
      <h1>${first ? 'Set Your Password' : 'Change Password'}</h1>
      ${first ? '<p class="muted" style="margin:0">Welcome! Replace the temporary password with one only you know.</p>' : ''}
      <div class="field"><label for="p0">${first ? 'Temporary password' : 'Current password'}</label><input class="input" id="p0" name="current" type="password" autocomplete="current-password" required></div>
      <div class="field"><label for="p1">New password</label><input class="input" id="p1" name="next" type="password" autocomplete="new-password" minlength="10" required><small>At least 10 characters, mixing letters with numbers or symbols.</small></div>
      <div class="field"><label for="p2">New password again</label><input class="input" id="p2" name="again" type="password" autocomplete="new-password" required></div>
      <p class="err" id="pe" hidden></p>
      <div class="btnrow"><button class="btn red" type="submit">Save password</button>${first ? '' : '<a class="btn ghost" href="#/profile">Cancel</a>'}</div>
    </form>`;
    $('#pf').addEventListener('submit', async e => {
      e.preventDefault();
      const f = formData(e.target);
      if (f.next !== f.again) return showErr($('#pe'), new Error("The new passwords don't match."));
      try {
        await api('POST', '/me/password', { current: f.current, next: f.next });
        S.me = null; S.meta = null; toast('Password saved.'); go('#/');
      } catch (err) { showErr($('#pe'), err); }
    });
  }

  // ================= terms and disclosures =================
  // First sign-in (and each new version): read, agree to the terms and to texts, or decline.
  async function vTerms() {
    const t = S.terms; if (!t) return go('#/');
    $('#top').hidden = true; $('#tabbar').hidden = true;
    const paras = esc(t.text).split(/\n{2,}/).map(x => `<p>${x.replace(/\n/g, '<br>')}</p>`).join('');
    main.innerHTML = `<form class="panel terms" id="tf" style="max-width:640px;margin:0 auto">
      <img class="tlogo" src="/img/logo-navy.png" alt="Community National Bank">
      <h1>Terms and Disclosures</h1>
      <p class="muted" style="margin:0">${t.declinedBefore ? 'Welcome back. ' : ''}Before you start, please read and agree to how Community Connection is used.${t.updated ? ` Updated ${fmtDate(t.updated, { month: 'long', day: 'numeric', year: 'numeric' })}.` : ''}</p>
      <div class="tbody" tabindex="0" aria-label="Terms and disclosures">${paras}</div>
      <label class="toggle tchk"><input type="checkbox" name="agree" required><span class="sw"></span><small><b>I agree to the terms and disclosures.</b> I'll use Community Connection for CNB purposes and won't share its information outside the bank.</small></label>
      <label class="toggle tchk"><input type="checkbox" name="texts" required><span class="sw"></span><small><b>I agree to receive text messages</b> from Community National Bank about Community Connection at the mobile number below. Message and data rates may apply. Reply HELP for help, STOP to stop.</small></label>
      <div class="field"><label for="tph">Mobile number</label><input class="input" id="tph" name="phone" type="tel" inputmode="tel" autocomplete="tel" placeholder="(432) 555-0100" value="${esc(S.me.phone || '')}" required><small>Only administrators see it. Never shown to coworkers.</small></div>
      <p class="err" id="te" hidden></p>
      <button class="btn red" type="submit">Agree and continue</button>
      <button class="btn ghost" type="button" id="tno">I don't agree</button>
      <small class="muted">Without agreeing you can't use Community Connection. If you choose "I don't agree", an administrator will reach out to talk it through, and you can sign in again any time to agree.</small>
    </form>`;
    $('#tf').addEventListener('submit', async e => {
      e.preventDefault();
      const f = e.target;
      try {
        await api('POST', '/terms/accept', { version: t.version, agree: f.agree.checked, texts: f.texts.checked, phone: f.phone.value });
        S.terms = null; S.me = null; S.meta = null; toast('Thanks! You\'re all set.'); go('#/');
      } catch (err) { showErr($('#te'), err); }
    });
    $('#tno').addEventListener('click', async () => {
      if (!await ask('Leave without agreeing? You won\'t be able to use Community Connection until you agree.', { yes: "I don't agree", no: 'Go back' })) return;
      try { await api('POST', '/terms/decline'); } catch (err) { /* signed out either way */ }
      S.me = null; S.terms = null; S.meta = null;
      $('#top').hidden = true; $('#tabbar').hidden = true;
      main.innerHTML = `<div class="panel" style="max-width:520px;margin:0 auto"><h1>You're Signed Out</h1>
        <p style="margin:0">Community Connection needs your agreement to the terms and to texts. An administrator has been told and will reach out to answer any questions.</p>
        <p class="muted" style="margin:0">Changed your mind? Sign in again and choose "Agree and continue".</p>
        <a class="btn red" href="#/login">Back to sign in</a></div>`;
    });
  }

  // ================= two-step sign-in (admin roles) =================
  async function vTwoStep() {
    const m = S.me && S.me.mfa;
    if (!m || !m.pending) return go('#/');
    const later = '<button class="btn ghost" type="button" id="tsLater">Not now (admin tools stay off)</button>';
    if (m.pending === 'verify') {
      main.innerHTML = `<form class="panel" id="tsf" style="max-width:460px"><h1>Two-Step Sign-In</h1>
        <p class="muted" style="margin:0">Open your authenticator app and enter the 6-digit code for CNB Community Connection.</p>
        <div class="field"><label for="tsc">Code</label><input class="input" id="tsc" name="code" inputmode="numeric" autocomplete="one-time-code" maxlength="12" required autofocus></div>
        <details><summary>Lost your phone?</summary><p class="muted" style="margin:6px 0 0">Enter one of your recovery codes (like 7KQ4-M2XD) in the box above. Each works once. No codes left? An Administrator can reset two-step sign-in for you.</p></details>
        <p class="err" id="tse" hidden></p><div class="btnrow"><button class="btn red" type="submit">Continue</button>${later}</div></form>`;
      $('#tsf').addEventListener('submit', async e => {
        e.preventDefault();
        try { const r = await api('POST', '/mfa/verify', { code: e.target.code.value }); S.me = null; S.sum = null; if (r.recoveryCodesLeft !== undefined && r.recoveryCodesLeft <= 2) toast(`Only ${r.recoveryCodesLeft} recovery codes left. Make new ones on your profile.`); go('#/'); } catch (err) { showErr($('#tse'), err); }
      });
    } else {
      const s = await api('POST', '/mfa/setup');
      main.innerHTML = `<form class="panel" id="tsf" style="max-width:520px"><h1>Set Up Two-Step Sign-In</h1>
        <p class="muted" style="margin:0">Your admin role can see coworkers' information, so it needs a second step: a code from an app on your phone. It takes about a minute, and you'll enter a code each time you sign in.</p>
        <ol class="tsteps"><li>Install an authenticator app if you don't have one: Microsoft Authenticator, Google Authenticator or Authy (all free).</li>
          <li>In the app, add an account and scan this code.</li></ol>
        <img src="${s.qr}" alt="QR code to add CNB Community Connection to your authenticator app" width="200" height="200" style="display:block;margin:4px auto;background:#fff;padding:6px;border-radius:8px">
        <small class="muted">Can't scan? Choose "enter a setup key" in the app and type: <span class="pw">${esc(s.secret)}</span></small>
        <div class="field"><label for="tsc">3. Enter the 6-digit code the app shows</label><input class="input" id="tsc" name="code" inputmode="numeric" autocomplete="one-time-code" maxlength="7" required></div>
        <p class="err" id="tse" hidden></p><div class="btnrow"><button class="btn red" type="submit">Turn on</button>${later}</div></form>`;
      $('#tsf').addEventListener('submit', async e => {
        e.preventDefault();
        try { const r = await api('POST', '/mfa/enable', { code: e.target.code.value }); showRecovery(r.recoveryCodes, true); } catch (err) { showErr($('#tse'), err); }
      });
    }
    $('#tsLater').addEventListener('click', () => { S.mfaLater = true; go('#/'); });
  }
  function showRecovery(codes, first) {
    main.innerHTML = `<div class="panel" style="max-width:520px"><h1>${first ? 'Two-Step Sign-In Is On' : 'New Recovery Codes'}</h1>
      <p style="margin:0">Save these recovery codes somewhere safe (not in a text or email). If you lose your phone, each one signs you in once.${first ? '' : ' Your old codes no longer work.'}</p>
      <div class="tscodes">${codes.map(c => `<span class="pw">${esc(c)}</span>`).join('')}</div>
      <small class="muted">These won't be shown again.</small>
      <div class="btnrow"><button class="btn red" id="tsDone">I saved them</button></div></div>`;
    $('#tsDone').addEventListener('click', () => { S.me = null; S.sum = null; go(first ? '#/' : '#/profile'); });
  }

  // ================= employee =================
  // Home: who you are and what to do next, in that order. One featured game, not the whole library.
  async function vHome() {
    const [h, g, sum] = await Promise.all([get('/home'), get('/games').catch(() => null), hasAdmin() ? get('/admin/summary').catch(() => ({})) : null]);
    if (sum) S.sum = sum;
    const nx = h.next;
    main.innerHTML = band(`<p class="xhello">${helloWord()}, ${esc(S.me.first_name)}</p>
        <div class="xtally"><strong>${n1(h.myHours)}</strong><span>hours you've given in ${h.year}</span></div>
        <a class="xptsln" href="#/points">${I.star}<b>${n2(h.myPoints || 0)}</b> points in ${h.year}${chev()}</a>
        <div class="xhz"></div>
        <div class="xtwin"><div title="Community hours × $${h.impactRate} per hour"><b>${Math.round(h.marketHours).toLocaleString('en-US')}</b><small>${esc(h.market)} in ${h.year}</small><small class="xval">${compact(h.marketImpact)} value</small></div>
          <div title="Community hours × $${h.impactRate} per hour"><b>${Math.round(h.cnbHours).toLocaleString('en-US')}</b><small>All of CNB in ${h.year}</small><small class="xval">${compact(h.cnbImpact)} value</small></div></div>`)
      + quickRow()
      + `<div class="xacts"><a class="btn red" href="#/volunteer">${I.heart}Find a way to help</a><a class="btn xout" href="#/log">${I.plus}Log hours</a></div>
      ${h.boards ? `<a class="mrow xboardrow" href="#/boards">${ic('org')}<span class="grow"><b>Board Service</b><small>Log hours, see your seats and what counts for your ${h.boards > 1 ? h.boards + ' boards' : 'board'}. No photo needed.</small></span>${I.right}</a>` : ''}
      ${h.markets ? marketBreakdown(h) : ''}
      ${pushCard()}
      ${S.me.mfa && S.me.mfa.pending ? `<a class="mrow" href="#/2step"><span class="pill warn">Admin tools off</span><span class="grow">Finish two-step sign-in to use your admin tools</span>${I.right}</a>` : ''}
      <div id="instSlot">${installCard()}</div>
      ${askCard()}
      ${h.pendingHours ? `<a class="mrow" href="#/activity"><span class="pill warn">Pending</span><span class="grow">${h.pendingHours} hour entr${h.pendingHours > 1 ? 'ies are' : 'y is'} waiting for approval</span>${I.right}</a>` : ''}
      ${sum ? homeTools(sum) : ''}
      ${nx ? `<section class="xsec"><div class="xsh"><h2>Your Next Shift</h2><a href="#/activity">My activity</a></div>
        <a class="xtk" href="#/opp/${nx.id}">${stub(nx.date)}<div class="xbd"><span class="xorg">${esc(nx.nonprofit || 'Community National Bank')}</span><h3>${esc(nx.title)}</h3>
          <span class="xmeta">${I.clock}${fmtT(nx.start_time)}${nx.end_time ? ' to ' + fmtT(nx.end_time) : ''}</span><span class="xmeta">${I.pin}${esc(nx.location)}</span>
          <span class="xtags"><span class="xchip n">${I.check}You're signed up</span></span></div></a></section>` : ''}
      ${!nx && h.open ? `<section class="xsec"><div class="xsh"><h2>Coming Up</h2><a href="#/volunteer">All opportunities</a></div>
        <a class="xtk" href="#/opp/${h.open.id}">${stub(h.open.date)}<div class="xbd"><span class="xorg">${esc(h.open.nonprofit || 'Community National Bank')}</span><h3>${esc(h.open.title)}</h3>
          ${h.open.start_time ? `<span class="xmeta">${I.clock}${fmtT(h.open.start_time)}${h.open.end_time ? ' to ' + fmtT(h.open.end_time) : ''}</span>` : ''}${h.open.location ? `<span class="xmeta">${I.pin}${esc(h.open.location)}</span>` : ''}
          <span class="xtags"><span class="xchip">${h.open.left != null ? `${h.open.left} spot${h.open.left === 1 ? '' : 's'} left` : 'Spots open'}</span></span></div></a></section>` : ''}
      ${h.committeeMeeting ? `<section class="xsec"><div class="xsh"><h2>Next Committee Meeting</h2><a href="#/committee">All meetings</a></div>${meetingTicket(h.committeeMeeting, h.committeeMeeting.time_confirmed, '#/committee')}</section>` : ''}
      <div id="modHome"></div>
      ${g ? `<section class="xsec"><div class="xsh"><h2>Just for Fun</h2><a href="#/play">All games</a></div>${dailyLine(g)}</section>` : ''}`;
    wirePushCard();
    modHome();
  }
  // Executives: all of CNB with each market broken out.
  function marketBreakdown(h) {
    const peak = Math.max(1, ...h.markets.map(m => m.hours));
    return `<section class="xsec"><div class="xsh"><h2>Hours by Market</h2><span class="muted">${h.year}, executive view</span></div>
      <div class="panel xmk">${h.markets.map(m => `<div class="xmkrow${m.name === h.market ? ' me' : ''}"><div class="xmkhd"><b>${esc(m.name)}</b><span><b>${Math.round(m.hours).toLocaleString('en-US')}</b> hrs</span></div>
        <div class="xmkbar"><i style="width:${Math.max(2, m.hours / peak * 100)}%"></i></div><small class="muted">${m.people} volunteer${m.people === 1 ? '' : 's'} · ${compact(m.impact)} value</small></div>`).join('')}
        <div class="xmkrow tot"><div class="xmkhd"><b>All of CNB</b><span><b>${Math.round(h.cnbHours).toLocaleString('en-US')}</b> hrs</span></div><small class="muted">${h.cnbPeople} volunteers · ${compact(h.cnbImpact)} value to our communities</small></div></div></section>`;
  }

  // ---------- app notifications (push) ----------
  const pushSupported = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
  function pushCard() {
    if (localStorage.getItem('cc_push_hide') === '1') return '';
    if (pushSupported() && Notification.permission === 'default') {
      return `<div class="instcard" id="pushCard"><span class="xic">${I.bell || ''}</span><div class="grow"><b>Turn on reminders</b><small>Get a heads-up 24 hours before your shifts, plus news from the bank.</small></div>
        <button class="btn sm red" data-pushon>Turn on</button><button class="iconbtn" data-pushhide aria-label="Hide this">${I.x}</button></div>`;
    }
    if (!pushSupported() && isIOS() && !standalone()) {
      return `<div class="instcard" id="pushCard"><span class="xic">${I.bell || ''}</span><div class="grow"><b>Want shift reminders?</b><small>On iPhone, add the app to your Home Screen first, then turn on reminders.</small></div>
        <button class="btn sm red" data-install>How</button><button class="iconbtn" data-pushhide aria-label="Hide this">${I.x}</button></div>`;
    }
    return '';
  }
  function wirePushCard() {
    const c = $('#pushCard'); if (!c) return;
    const on = c.querySelector('[data-pushon]');
    if (on) on.addEventListener('click', async () => { if (await pushOn()) c.remove(); });
    const hide = c.querySelector('[data-pushhide]');
    if (hide) hide.addEventListener('click', () => { localStorage.setItem('cc_push_hide', '1'); c.remove(); });
  }
  const b64u = s0 => { const p = '='.repeat((4 - s0.length % 4) % 4); const raw = atob((s0 + p).replace(/-/g, '+').replace(/_/g, '/')); return Uint8Array.from([...raw].map(ch => ch.charCodeAt(0))); };
  async function pushOn() {
    if (!pushSupported()) { toast(isIOS() ? 'On iPhone, add the app to your Home Screen first (iOS 16.4 or later).' : "This browser can't show notifications."); return false; }
    try {
      const perm = await Notification.requestPermission();
      if (perm !== 'granted') { toast('Notifications are blocked. You can allow them in your phone\'s settings.'); return false; }
      const { publicKey } = await get('/push');
      const reg = await navigator.serviceWorker.ready;
      const sub = (await reg.pushManager.getSubscription()) || await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64u(publicKey) });
      const device = /iphone|ipad/i.test(navigator.userAgent) ? 'iPhone' : /android/i.test(navigator.userAgent) ? 'Android' : 'Computer';
      await api('POST', '/push/subscribe', { subscription: sub.toJSON(), device });
      toast('Reminders are on for this device.');
      return true;
    } catch (err) { toast('Could not turn on notifications: ' + err.message); return false; }
  }
  async function pushOff() {
    try {
      const reg = await navigator.serviceWorker.ready;
      const sub = await reg.pushManager.getSubscription();
      if (sub) { await api('POST', '/push/unsubscribe', { endpoint: sub.endpoint }); await sub.unsubscribe(); }
      toast('Notifications are off for this device.');
    } catch (err) { toast(err.message); }
  }
  // One line on Home for the daily puzzles, so Home still shows only one featured game.
  function dailyLine(g) {
    if (!g.daily || !g.daily.length) return '';
    const doneN = g.daily.filter(d => d.today != null).length;
    const next = g.daily.find(d => d.today == null);
    return `<a class="mrow xdaily" href="${next ? '#/play/' + next.key : '#/play'}">${gameArt(next ? next.key : g.daily[0].key)}<span class="grow"><b>Need a break? Today's puzzles</b><small>${doneN === g.daily.length ? 'All done for today. New puzzles tomorrow.' : `${doneN} of ${g.daily.length} done${next ? `. Up next: ${esc(next.title)}` : ''}`}</small></span>${I.right}</a>`;
  }
  // The four shortcuts sit right under the hero, so nobody scrolls or opens More to reach them (Eddie, Dec 13).
  function quickRow() {
    return `<nav class="xquick" aria-label="Shortcuts">${EXPLORE.filter(([v]) => v === 'gallery' || live(v) || hasAdmin()).map(([v, l, icn]) => `<a href="${v === 'gallery' ? '#/gallery' : live(v) || '/preview?view=' + v}">${I[icn]}<span>${l}</span></a>`).join('')}</nav>${exploreNote()}`;
  }
  function exploreNote() {
    const pv = hasAdmin() ? EXPLORE.filter(([v]) => v !== 'gallery' && !live(v)).map(x => x[1]) : [];
    if (!pv.length) return '';
    const list = pv.length === 1 ? pv[0] : pv.slice(0, -1).join(', ') + ' and ' + pv[pv.length - 1];
    return `<p class="xnote">${list} ${pv.length === 1 ? 'opens' : 'open'} the preview: sample data, nothing is saved.</p>`;
  }
  const EXPLORE = [['events', 'Events', 'ticket'], ['training', 'Training', 'book'], ['rewards', 'Rewards', 'gift'], ['gallery', 'Photos', 'camera']];
  // ================= games =================
  const GART = { quiz: '?', scramble: '<span>A</span><span>B</span><span>C</span>', match: '<i></i><i></i>',
    sunrush: '<b class="gsun"></b>', stack: '<i></i><i></i><i></i>', scam: '<span class="gx">✕</span><span class="gok">✓</span>', wordhunt: '<span>W</span><span class="hl">O</span><span>R</span><span>D</span>',
    sunword: '<span class="n">S</span><span class="s">U</span><span>N</span>', huddle: '<i></i><i></i><i></i><i></i>', spokes: '<b class="gsun"></b><em>A</em>',
    crosstown: '<span>C</span><span class="x"></span><span>R</span><span>O</span>', sixsquare: '<span>3</span><span>6</span><span>1</span><span>4</span>', trail: '<svg viewBox="0 0 40 40"><path d="M4 20H20V36M20 20V4H36"/></svg>',
    branches: '<span class="pin">601</span>', whocall: '<span class="ph">☎</span>', timeline: '<i></i><i></i><i></i>', products: '<b>⇄</b>' };
  const gameArt = key => `<div class="gart gart-${key}" aria-hidden="true">${GART[key] || ''}</div>`;
  const weekLabel = ([a, b]) => `${fmtDate(a, { month: 'short', day: 'numeric' })} – ${fmtDate(b, { month: 'short', day: 'numeric' })}`;
  function featuredCard(g) {
    const f = g.games.find(x => x.key === g.featured);
    const best = g.mine[f.key];
    const rank = g.board.findIndex(b => b.me) + 1;
    const ord = n => n + (['th', 'st', 'nd', 'rd'][(n % 100 > 10 && n % 100 < 14) ? 0 : n % 10] || 'th');
    return `<article class="xfeat">${gameArt(f.key)}<div class="xfb"><small>Game of the week, ${weekLabel(g.range).replace(' – ', ' to ')}</small><h3>${esc(f.title)}</h3><p style="margin:0 0 12px;color:#dfe3f2">${esc(f.blurb)}</p>
      <div class="xfr"><a class="btn red" href="#/play/${f.key}">${I.play}${best ? 'Play again' : 'Play now'}</a>
      ${best ? `<div class="xbest"><b>${best.best}</b>your best</div>` : `<div class="xbest"><b>${f.minutes} min</b>to play</div>`}${rank ? `<div class="xbest"><b>${ord(rank)}</b>this week</div>` : ''}</div></div></article>`;
  }
  // Play (Eddie, Dec 14 2026): two clearly labeled zones. Bank and CNB games first (the ones we promote, and the
  // ones that earn Game Day Drawing entries), then games just for fun, to unwind during the day.
  async function vPlay() {
    const g = await get('/games');
    const dn = g.daily.filter(d => d.today != null).length;
    const bank = g.games.filter(x => x.bank), fun = g.games.filter(x => !x.bank);
    const f = g.games.find(x => x.key === g.featured);
    const row = x => `<a href="#/play/${x.key}">${gameArt(x.key)}<span class="xtx"><b>${esc(x.title)}${x.key === g.featured ? ' <span class="xchip ro" style="margin-left:4px">This week</span>' : ''}</b><small>${esc(x.blurb)}</small>${g.mine[x.key] ? `<small>Your best this week: ${g.mine[x.key].best}</small>` : ''}</span>${chev()}</a>`;
    const week = () => `<section class="xsec"><div class="xsh"><h2>Game of the Week</h2></div>${featuredCard(g)}</section>`
      + (g.board.length ? `<section class="xsec"><div class="xsh"><h2>This Week's Top ${g.board.length === 1 ? 'Score' : g.board.length}</h2></div><div class="xlist xboard"><ol>${g.board.map((b, i) => `<li ${b.me ? 'class="me"' : ''}><span class="xrk">${i + 1}</span>${b.me ? 'You' : esc(b.name)}<span class="xsc">${b.score}</span></li>`).join('')}</ol></div></section>` : '');
    main.innerHTML = band(`<h1>Play</h1><p>Bank and CNB games come first: learn something new and earn Game Day Drawing entries. Below them are games just for fun, for a quick break.</p>`)
      + `<div class="xzone xbank"><div class="xzh"><span class="xztag">Bank and CNB</span><h2>Learn and Earn</h2><p>Know our bank, our products and our community. These earn Game Day Drawing entries.</p></div>
        <div id="modPlay"></div>
        ${bank.length ? `<section class="xsec"><div class="xsh"><h2>Bank Games</h2></div><div class="xlist">${bank.map(row).join('')}</div></section>` : ''}
        ${f && f.bank ? week() : ''}</div>`
      + `<div class="xzone xfun"><div class="xzh"><span class="xztag">Just for Fun</span><h2>Take a Break</h2><p><b>You don't need to know a thing about banking here, and that's the point.</b> They're here so you can decompress, reset your brain between tasks, or give it a little workout. Bored? You've come to the right place. No quiz, no pressure, just play.</p></div>
        <section class="xsec"><div class="xsh"><h2>Today's Puzzles</h2><span class="muted">${dn} of ${g.daily.length} done</span></div>
        <div class="xdgrid">${g.daily.map(d => `<a href="#/play/${d.key}" class="${d.today != null ? 'done' : ''}">${gameArt(d.key)}<span class="xtx"><b>${esc(d.title)}</b><small>${d.today != null ? `${I.check}Done: ${d.today} points` : `About ${d.minutes} min`}</small>${d.players ? `<small>${d.players} teammate${d.players > 1 ? 's' : ''} played today</small>` : ''}</span></a>`).join('')}</div>
        <p class="xnote">A new puzzle each day you play, picked just for you: no repeats until you've seen them all.</p></section>
        ${f && !f.bank ? week() : ''}
        <section class="xsec"><div class="xsh"><h2>Quick Games</h2></div><div class="xlist">${fun.map(row).join('')}</div></section></div>`;
    modPlay();
  }
  async function vGame(key) {
    const [g, ctx] = await Promise.all([get('/games'), get(`/games/${key}/today`).catch(() => ({}))]);
    const meta = g.games.concat(g.daily || []).find(x => x.key === key);
    if (!meta || !window.CC_GAMES[key]) return go('#/play');
    const daily = (g.daily || []).some(x => x.key === key);
    main.innerHTML = `<a class="back" href="#/play">${I.left}All games</a><section class="panel gpanel"><div class="ghead">${gameArt(key)}<div><h1>${esc(meta.title)}</h1><p class="muted">${esc(daily ? `Your puzzle #${ctx.number || 1}. ${meta.blurb}` : meta.blurb)}</p></div></div><div id="groot" class="groot"></div></section>`;
    const root = $('#groot');
    const fact = () => (ctx.fact ? `<aside class="gfact"><b>${ctx.fact.featured ? 'This month at CNB:' : 'Did you know?'}</b> ${esc(ctx.fact.text)}${ctx.fact.link ? ` <a href="${esc(ctx.fact.link)}" target="_blank" rel="noopener">Learn more</a>` : ''}</aside>` : '');
    const nextDaily = () => { const n = (g.daily || []).find(x => x.key !== key && x.today == null); return n ? `<a class="btn red" href="#/play/${n.key}">Next: ${esc(n.title)}</a>` : ''; };
    // Daily puzzles count once: after your first finish, show today's result.
    if (daily && ctx.played != null) {
      root.innerHTML = `<div class="gdone" tabindex="-1"><div class="gscore"><b>${ctx.played}</b><span>points today</span></div><p><b>You've finished today's ${esc(meta.title)}.</b><br><span class="muted">Your next one is ready tomorrow.</span></p>${fact()}
        <div class="btnrow">${nextDaily()}<a class="btn ghost" href="#/play">All games</a></div></div>`;
      return;
    }
    window.CC_GAMES[key](root, async (score, detail) => {
      let r = { best: score };
      try { r = await api('POST', `/games/${key}/play`, { score }); } catch (err) { toast(err.message); }
      if (daily) { const d = g.daily.find(x => x.key === key); if (d) d.today = r.best; }
      root.innerHTML = `<div class="gdone" tabindex="-1"><div class="gscore"><b>${score}</b><span>points</span></div><p><b>${esc(detail)}</b><br><span class="muted">${daily ? (r.players > 1 ? `${r.players} teammates have played today.` : 'You\'re one of the first to play today.') : `Your best this week: ${r.best}`}</span></p>${daily ? fact() : ''}
        <div class="btnrow">${daily ? nextDaily() : '<button class="btn red" id="gAgain">Play again</button>'}<a class="btn ghost" href="#/play">All games</a></div></div>`;
      root.querySelector('.gdone').focus();
      if ($('#gAgain')) $('#gAgain').addEventListener('click', () => vGame(key));
    }, ctx);
  }

  // ================= content library (games) =================
  // What the games draw from. Marketing, the Culture Committee and Administrators add; Compliance reviews.
  const CK_ICON = { question: 'book', word: 'list', category_set: 'grid', fact: 'star', photo_set: 'camera', scenario: 'bell', match_set: 'grid', timeline: 'clock' };
  let CMETA = null;
  const cmeta = async () => (CMETA ||= await get('/admin/content/meta'));
  const S_CF = { kind: '', status: '', topic: '', attention: false, q: '' };
  function contentPills(c) {
    const live = c.live ? '<span class="pill ok">In games</span>' : c.status === 'draft' ? '<span class="pill">Draft</span>' : c.status === 'retired' ? '<span class="pill">Retired</span>' : '<span class="pill warn">Not in games</span>';
    return (c.featured ? '<span class="pill pri">This month\'s priority</span>' : '') + live + (c.needs_compliance ? (c.reviewed_at ? '<span class="pill ok">Compliance reviewed</span>' : `<span class="pill warn">${c.review_note ? 'Compliance asked for changes' : 'Waiting on Compliance'}</span>`) : '')
      + c.attention.filter(a => a !== 'Waiting on Compliance').map(a => `<span class="pill ${/Expired|overdue|release/.test(a) ? 'bad' : 'warn'}">${esc(a)}</span>`).join('');
  }
  async function vContent() {
    const m = await cmeta();
    const qs = new URLSearchParams(Object.entries({ kind: S_CF.kind, status: S_CF.status, topic: S_CF.topic, attention: S_CF.attention ? '1' : '', featured: S_CF.featured ? '1' : '', from601: S_CF.from601 ? '1' : '', q: S_CF.q }).filter(([, v]) => v)).toString();
    const { rows, counts } = await get('/admin/content' + (qs ? '?' + qs : ''));
    // Bulk actions work on exactly what's shown, so filter first (e.g. "From The 601").
    const drafts = m.canManage ? rows.filter(c => c.status === 'draft') : [];
    const waiting = m.canReview ? rows.filter(c => c.needs_compliance && !c.reviewed_at && c.status !== 'retired') : [];
    const bulkBar = () => (drafts.length || waiting.length) && (S_CF.from601 || S_CF.status || S_CF.kind || S_CF.topic || S_CF.q)
      ? `<div class="note">${S_CF.from601 && counts.from601_drafts ? `Games written from The 601 start as drafts. Once the answer book is approved, turn them on here. ` : ''}<span class="btnrow" style="display:inline-flex;margin:.4rem 0 0">${drafts.length ? `<button class="btn red" id="clBulkOn">Turn on ${drafts.length} draft${drafts.length === 1 ? '' : 's'} shown</button>` : ''}${waiting.length ? `<button class="btn ghost" id="clBulkOk">Compliance: approve ${waiting.length} shown</button>` : ''}</span></div>` : '';
    const chip = (k, l, n) => `<button class="chip" data-kind="${k}" aria-pressed="${S_CF.kind === k}">${esc(l)}${n != null ? ` <span class="muted">${n}</span>` : ''}</button>`;
    main.innerHTML = `<a class="back" href="#/admin">${I.left}Admin Desk</a>`
      + band(`<h1>Content Library</h1><p>The questions, words, category sets, facts and photos our games use. A game only uses an item that is active, has a source, isn't expired, and has Compliance's OK when it talks about products, rates, fees or deposit insurance.</p>
        <div class="xstrip"><div><b>${counts.live}</b><small>in games now</small></div><div><b>${counts.attention}</b><small>need attention</small></div><div><b>${counts.compliance}</b><small>waiting on Compliance</small></div><div><b>${counts.featured}</b><small>this month's priority</small></div></div>`)
      + `<div class="btnrow cl-actions">${m.canManage ? `<label class="sr" for="clAdd">Add an item</label><select class="input" id="clAdd" style="width:auto"><option value="">+ Add an item…</option>${Object.entries(m.kinds).map(([k, v]) => `<option value="${k}">${esc(v.label)}</option>`).join('')}</select>
          <a class="btn ghost" href="#/admin/content/import">Import a spreadsheet</a>` : ''}<a class="btn ghost" href="#/admin/content/guide">${I.book}Who gathers what</a><button class="btn ghost" id="clBook">${I.download}Answer book (PDF)</button>${can('the601.view') ? `<a class="btn ghost" href="#/admin/601">${I.org}The 601</a>` : ''}</div>
        ${bulkBar()}
        <div class="toolbar" role="group" aria-label="Filter by type">${chip('', 'All', counts.all)}${Object.entries(m.kinds).map(([k, v]) => chip(k, v.plural, counts[k])).join('')}</div>
        <div class="toolbar cl-filters"><button class="chip ${counts.attention ? 'warnchip' : ''}" id="clAtt" aria-pressed="${S_CF.attention}">Needs attention <span class="muted">${counts.attention}</span></button><button class="chip" id="clFeat" aria-pressed="${!!S_CF.featured}">This month's priority <span class="muted">${counts.featured}</span></button><button class="chip" id="cl601" aria-pressed="${!!S_CF.from601}">From The 601 <span class="muted">${counts.from601}</span></button>
          <label class="sr" for="clSt">Status</label><select class="input" id="clSt"><option value="">Any status</option>${m.statuses.map(x => `<option ${S_CF.status === x ? 'selected' : ''} value="${x}">${x[0].toUpperCase() + x.slice(1)}</option>`).join('')}</select>
          <label class="sr" for="clTp">Topic</label><select class="input" id="clTp"><option value="">Any topic</option>${Object.entries(m.topics).map(([k, v]) => `<option ${S_CF.topic === k ? 'selected' : ''} value="${k}">${esc(v.label)}</option>`).join('')}</select>
          <form id="clQf" role="search" style="flex:1;min-width:180px"><label class="sr" for="clQ">Search</label><input class="input" id="clQ" type="search" placeholder="Search text, source or owner" value="${esc(S_CF.q)}"></form></div>
        <div class="xlist cl-list">${rows.map(c => `<a href="#/admin/content/${c.id}">${ic(CK_ICON[c.kind])}<span class="xtx"><b>${esc(c.title)}</b><small>${esc(m.kinds[c.kind].label)} · ${esc((m.topics[c.topic] || {}).label || c.topic)}${c.market ? ' · ' + esc(c.market) : ''} · Owner: ${esc(c.owner || 'none')} · Review by ${fmtDate(c.review_date, { month: 'short', day: 'numeric', year: 'numeric' })}</small><span class="cl-pills">${contentPills(c)}</span></span>${chev()}</a>`).join('')
          || `<div class="cl-empty"><span class="xtx"><b>${counts.all ? 'Nothing matches these filters.' : 'The library is empty.'}</b><small>${counts.all ? 'Try another filter.' : 'Start with a spreadsheet: download a template under "Import a spreadsheet", fill it in, and import it. Until then, games use their built-in puzzles.'}</small></span></div>`}</div>`;
    main.querySelectorAll('[data-kind]').forEach(b => b.addEventListener('click', () => { S_CF.kind = b.dataset.kind; vContent(); }));
    $('#clAtt').addEventListener('click', () => { S_CF.attention = !S_CF.attention; vContent(); });
    $('#clFeat').addEventListener('click', () => { S_CF.featured = !S_CF.featured; vContent(); });
    $('#clBook').addEventListener('click', () => download('/admin/content/answer-book.pdf', 'CNB Game Answer Book.pdf'));
    $('#cl601').addEventListener('click', () => { S_CF.from601 = !S_CF.from601; vContent(); });
    const bulk = async (action, ids, msg) => {
      if (!(await ask(msg, { yes: action === 'activate' ? 'Turn them on' : 'Approve them', danger: false }))) return;
      try { const r = await api('POST', '/admin/content/bulk', { action, ids }); toast(`${r.changed} item${r.changed === 1 ? '' : 's'} updated.`); vContent(); } catch (err) { toast(err.message); }
    };
    if ($('#clBulkOn')) $('#clBulkOn').addEventListener('click', () => bulk('activate', drafts.map(c => c.id), `Turn on ${drafts.length} draft${drafts.length === 1 ? '' : 's'} shown here? Product and money items still wait for Compliance before they reach a game.`));
    if ($('#clBulkOk')) $('#clBulkOk').addEventListener('click', () => bulk('approve', waiting.map(c => c.id), `Mark ${waiting.length} item${waiting.length === 1 ? '' : 's'} shown here as Compliance reviewed?`));
    $('#clSt').addEventListener('change', e => { S_CF.status = e.target.value; vContent(); });
    $('#clTp').addEventListener('change', e => { S_CF.topic = e.target.value; vContent(); });
    $('#clQf').addEventListener('submit', e => { e.preventDefault(); S_CF.q = $('#clQ').value.trim(); vContent(); });
    if ($('#clAdd')) $('#clAdd').addEventListener('change', e => { if (e.target.value) go('#/admin/content/new-' + e.target.value); });
  }

  async function vContentEdit(which) {
    const m = await cmeta();
    const isNew = which.startsWith('new-');
    const c = isNew ? { kind: which.slice(4), data: {}, topic: '', status: 'active', attention: [] } : (await get('/admin/content/' + which)).item;
    if (!m.kinds[c.kind]) return go('#/admin/content');
    const K = m.kinds[c.kind], d = c.data || {}, ro = !m.canManage ? 'disabled' : '';
    const f = (id, label, val, o = {}) => `<div class="field ${o.wide ? 'span2' : ''}"><label for="${id}">${label}</label>${o.area ? `<textarea class="input" id="${id}" name="${id}" rows="${o.rows || 2}" maxlength="${o.max || 300}" ${o.req ? 'required' : ''} ${ro}>${esc(val || '')}</textarea>` : `<input class="input" id="${id}" name="${id}" value="${esc(val || '')}" maxlength="${o.max || 200}" ${o.req ? 'required' : ''} ${o.type ? `type="${o.type}"` : ''} ${o.ph ? `placeholder="${esc(o.ph)}"` : ''} ${ro}>`}${o.help ? `<small>${o.help}</small>` : ''}</div>`;
    let body = '';
    if (c.kind === 'question') body = f('question', 'Question', d.question, { area: 1, req: 1, wide: 1 }) + f('answer', 'Correct answer', d.answer, { req: 1, max: 150 })
      + [0, 1, 2].map(i => f('wrong' + (i + 1), `Wrong answer ${i + 1}`, (d.wrong || [])[i], { req: 1, max: 150 })).join('') + f('explanation', 'Why it\'s right (shown after answering)', d.explanation, { area: 1, wide: 1 });
    if (c.kind === 'word') body = f('word', 'Word', d.word, { req: 1, max: 12, help: 'Letters only, 3 to 12. Five-letter words can be a Sunword answer.' }) + f('clue', 'Clue', d.clue, { max: 120, help: 'Needed for Crosstown and Word Scramble. Keep it short and fair.' });
    if (c.kind === 'category_set') body = f('title', 'Name for this set (optional)', c.title !== (d.groups || []).map(g => g.name).join(' · ') ? c.title : '', { max: 80, wide: 1 })
      + [1, 2, 3, 4].map(n => { const g = (d.groups || [])[n - 1] || {}; return f(`g${n}_name`, `Group ${n}: what they share`, g.name, { req: 1, max: 40 }) + f(`g${n}_words`, `Group ${n}: four words, separated by commas`, (g.words || []).join(', '), { req: 1, max: 80 }); }).join('')
      + '<p class="muted span2" style="margin:0">Group 1 should be the easiest and group 4 the trickiest. A word that seems to fit two groups makes it fun, but each word must belong to only one.</p>';
    if (c.kind === 'scenario') body = f('question', 'Situation (a customer needs help)', d.question, { area: 1, req: 1, wide: 1, help: 'For example: "It\'s 9 PM on a Saturday and a customer lost their debit card. What should they do?"' }) + f('answer', 'Right number or team', d.answer, { req: 1, max: 150 })
      + [0, 1, 2].map(i => f('wrong' + (i + 1), `Wrong answer ${i + 1}`, (d.wrong || [])[i], { req: 1, max: 150 })).join('') + f('explanation', 'Why it\'s right (shown after answering)', d.explanation, { area: 1, wide: 1 });
    if (c.kind === 'match_set') body = `<div class="field"><label for="game">Game</label><select class="input" id="game" name="game" required ${ro}><option value="">Choose…</option><option value="branch" ${d.game === 'branch' ? 'selected' : ''}>Name That Branch</option><option value="product" ${d.game === 'product' ? 'selected' : ''}>Product Match</option></select></div>`
      + f('title', 'Title', c.title, { req: 1, max: 80, help: 'Shown to players, for example "Midland addresses".' }) + f('prompt', 'Instructions (optional)', d.prompt, { max: 120, wide: 1, ph: 'Match each address to its branch.' })
      + f('pairs', 'Pairs: 4 to 6, one per line, left | right', (d.pairs || []).map(x => x.left + ' | ' + x.right).join('\n'), { area: 1, rows: 6, max: 1000, req: 1, wide: 1, help: 'For example: 3005 W. Cuthbert Ave | Cuthbert. Each side must be different so there is only one right match.' });
    if (c.kind === 'timeline') body = f('title', 'Title', c.title, { req: 1, max: 80, wide: 1, help: 'Shown to players, for example "The early years".' })
      + f('events', 'Events: 4 to 6, earliest first, one per line, date | what happened', (d.events || []).map(x => x.when + ' | ' + x.what).join('\n'), { area: 1, rows: 6, max: 1000, req: 1, wide: 1, help: 'For example: 1984 | CNB opens its doors. Players see only what happened; the date shows once they place it.' });
    if (c.kind === 'fact') body = f('fact', 'Fact', d.fact, { area: 1, req: 1, wide: 1, help: 'One or two sentences, true today. Add an expiry date if it will go stale (a count, a year, a person\'s title).' }) + f('link', 'Link to learn more (optional)', d.link, { type: 'url', ph: 'https://', wide: 1 });
    if (c.kind === 'photo_set') body = f('title', 'Name', c.title, { req: 1, max: 80, help: 'Shown to players, for example "Holiday Meal Delivery 2026".' })
      + `<div class="field"><label for="album_id">Event photo album</label><select class="input" id="album_id" name="album_id" ${ro}><option value="">Loading…</option></select><small>Only published albums are listed. To add new photos, use <a href="#/admin/import/photos">Event photos</a> first.</small></div>
        <div class="span2" id="psPhotos"></div>
        <label class="toggle span2"><input type="checkbox" id="faces" ${d.faces === false ? '' : 'checked'} ${ro}><span class="sw"></span><small>People's faces can be recognized in these photos</small></label>
        <label class="toggle span2"><input type="checkbox" id="consent" ${c.consent_at ? 'checked' : ''} ${ro}><span class="sw"></span><small>I confirm everyone recognizable agreed to their photo being used: employees through their photo release, and guests, children or other non-employees through a signed release. No customers, screens or documents appear.</small></label>
        ${c.consent_at ? `<small class="muted span2">Release confirmed by ${esc(c.consent_by_name || 'an admin')} on ${fmtDate(String(c.consent_at).slice(0, 10), { month: 'short', day: 'numeric', year: 'numeric' })}.</small>` : ''}`;
    const topicSel = `<div class="field"><label for="topic">Topic</label><select class="input" id="topic" name="topic" required ${ro}><option value="">Choose…</option>${Object.entries(m.topics).map(([k, v]) => `<option value="${k}" ${c.topic === k ? 'selected' : ''}>${esc(v.label)}</option>`).join('')}</select><small id="topicHelp"></small></div>`;
    const comp = c.needs_compliance ? (c.reviewed_at ? `<div class="note ok"><b>Compliance reviewed</b> by ${esc(c.reviewed_by_name || 'Compliance')} on ${fmtDate(String(c.reviewed_at).slice(0, 10), { month: 'short', day: 'numeric', year: 'numeric' })}.${c.review_note ? ' Note: ' + esc(c.review_note) : ''} Changing the wording sends it back for review.</div>`
      : `<div class="note warn"><b>${c.review_note ? 'Compliance asked for changes.' : 'Waiting on Compliance.'}</b> ${c.review_note ? esc(c.review_note) : 'This item mentions products, rates, fees, credit or deposit insurance, so it stays out of games until Compliance reviews it.'}</div>`)
      : (isNew ? '<p class="muted" style="margin:0">Items about products, money, rates, fees, credit or deposit insurance go to Compliance automatically when you save.</p>' : '');
    main.innerHTML = `<a class="back" href="#/admin/content">${I.left}Content library</a><h1>${isNew ? 'New ' + esc(K.label.toLowerCase()) : esc(K.label)}</h1>
      <p class="muted" style="margin:0">Used by: ${esc(K.usedBy)}.</p>
      ${c.the601_id ? `<div class="note ${c.the601_ok ? '' : 'warn'}" style="max-width:980px"><b>Written from The 601:</b> <a href="#/admin/601/${c.the601_id}">${esc(c.the601_section)} › ${esc(c.the601_title)}</a>, last checked ${fmtDate(String(c.the601_checked).slice(0, 10), { month: 'short', day: 'numeric', year: 'numeric' })}.${c.the601_ok ? '' : ' That item is retired, not settled, or past its recheck, so this stays out of games until the 601 item is rechecked.'}</div>` : ''}
      ${!isNew ? `<div class="cl-pills">${contentPills(c)}</div>` : ''}
      <form class="panel formgrid cl-form" id="clf" style="max-width:980px" novalidate>
        <h2 class="span2">Content</h2>${body}
        <h2 class="span2">Where It Came From and Who Keeps It Current</h2>
        ${topicSel}
        <div class="field"><label for="market_id">Market</label><select class="input" id="market_id" name="market_id" ${ro}><option value="">All markets</option>${m.markets.map(x => `<option value="${x.id}" ${c.market_id === x.id ? 'selected' : ''}>${esc(x.name)}</option>`).join('')}</select></div>
        ${f('source', 'Source', c.source, { req: 1, max: 300, wide: 1, help: 'Where this came from, so someone can check it later. For example: "HR new-hire packet, 2026" or "Lubbock market president, Dec 2026".' })}
        ${f('owner', 'Owner', c.owner, { max: 120, help: 'The team or person who keeps it accurate.' })}
        <div class="field"><label for="status">Status</label><select class="input" id="status" name="status" ${ro}>${m.statuses.map(x => `<option value="${x}" ${c.status === x ? 'selected' : ''}>${({ draft: 'Draft (not in games)', active: 'Active', retired: 'Retired (kept for the record)' })[x]}</option>`).join('')}</select></div>
        ${f('review_date', 'Review by', c.review_date ? String(c.review_date).slice(0, 10) : '', { type: 'date', help: 'Leave blank for the default: 6 months for products and money, 12 months for everything else.' })}
        ${f('expires_on', 'Expires on (optional)', c.expires_on ? String(c.expires_on).slice(0, 10) : '', { type: 'date', help: 'After this date, games stop using it automatically.' })}
        ${c.kind !== 'photo_set' ? `<label class="toggle span2"><input type="checkbox" id="featured" ${c.featured ? 'checked' : ''} ${ro}><span class="sw"></span><small><b>This month's priority.</b> Everyone sees it the next time they play, before anything else (for example, Product of the Month or a campaign). Set an expiry date at the end of the month so it rotates out.</small></label>` : ''}
        <h2 class="span2">Compliance</h2><div class="span2">${comp}</div>
        ${m.canManage ? `<label class="toggle span2"><input type="checkbox" id="stc"><span class="sw"></span><small>Send to Compliance for review even if it isn't flagged</small></label>` : ''}
        <p class="err span2" id="clErr" hidden></p>
        ${m.canManage ? `<div class="btnrow span2"><button class="btn red" type="submit">Save</button><a class="btn ghost" href="#/admin/content">Cancel</a>${!isNew ? `<button class="btn ghost" type="button" id="clDel">Delete</button>` : ''}</div>` : ''}
      </form>
      ${!isNew && m.canReview && c.needs_compliance ? `<div class="panel" style="max-width:980px"><h2>Compliance Review</h2><div class="field"><label for="rvNote">Note (required to ask for changes)</label><textarea class="input" id="rvNote" rows="2" maxlength="500"></textarea></div>
        <div class="btnrow"><button class="btn red" id="rvOk">Approve for games</button><button class="btn ghost" id="rvNo">Ask for changes</button></div></div>` : ''}
      ${!isNew && !m.canReview && !c.needs_compliance ? '' : ''}`;
    const tp = () => { const t = m.topics[$('#topic').value]; $('#topicHelp').textContent = t ? `Usually owned by ${t.owner}.` : ''; if (t && !$('#owner').value && m.canManage) $('#owner').value = t.owner; };
    $('#topic').addEventListener('change', tp); tp();
    if (c.kind === 'photo_set') {
      const sel = new Set(d.photo_ids || []);
      const albums = m.canManage ? (await get('/admin/content/albums')).rows : [];
      $('#album_id').innerHTML = `<option value="">Choose an album…</option>${albums.map(a => `<option value="${a.id}" ${d.album_id === a.id ? 'selected' : ''}>${esc(a.title)}${a.event_date ? ' (' + fmtDate(a.event_date, { month: 'short', year: 'numeric' }) + ')' : ''}, ${a.photos} photos</option>`).join('')}`;
      const showPhotos = async () => {
        const id = $('#album_id').value; const el = $('#psPhotos');
        if (!id) { el.innerHTML = albums.length ? '' : '<div class="note warn">No published albums yet. Import and publish event photos first.</div>'; return; }
        const { rows } = await get(`/admin/content/albums/${id}/photos`);
        const count = () => { $('#psCount').textContent = `${sel.size} picked${sel.size < 8 ? ` (pick at least 8)` : ''}`; };
        el.innerHTML = `<div class="btnrow" style="justify-content:space-between"><b id="psCount"></b><span><button class="btn sm ghost" type="button" id="psAll">Pick all</button> <button class="btn sm ghost" type="button" id="psNone">Clear</button></span></div>
          <p class="muted" style="margin:4px 0 8px">Pick clear, cheerful photos that look different from each other. Skip anything with customers, children without a release, or screens and paperwork.</p>
          <div class="thumbs pick">${rows.map(p => `<label><input type="checkbox" value="${p.id}" ${sel.has(p.id) ? 'checked' : ''}><img alt="Photo ${p.id}" src="/api/photos/${p.id}?size=t" loading="lazy"></label>`).join('')}</div>`;
        el.querySelectorAll('.thumbs input').forEach(i => i.addEventListener('change', () => { i.checked ? sel.add(Number(i.value)) : sel.delete(Number(i.value)); count(); }));
        $('#psAll').addEventListener('click', () => { el.querySelectorAll('.thumbs input').forEach(i => { i.checked = true; sel.add(Number(i.value)); }); count(); });
        $('#psNone').addEventListener('click', () => { el.querySelectorAll('.thumbs input').forEach(i => { i.checked = false; }); sel.clear(); count(); });
        count();
      };
      $('#album_id').addEventListener('change', () => { sel.clear(); showPhotos(); });
      showPhotos();
      $('#clf').photoSel = sel;
    }
    if (m.canManage) $('#clf').addEventListener('submit', async e => {
      e.preventDefault();
      const body = { ...formData(e.target), kind: c.kind, send_to_compliance: $('#stc') && $('#stc').checked, featured: !!($('#featured') && $('#featured').checked) };
      if (c.kind === 'photo_set') { body.photo_ids = [...e.target.photoSel]; body.faces = $('#faces').checked; body.consent = $('#consent').checked; if (!body.source) body.source = 'Event photo album: ' + ($('#album_id').selectedOptions[0] || {}).textContent; }
      try {
        const r = await api(isNew ? 'POST' : 'PUT', isNew ? '/admin/content' : '/admin/content/' + which, body);
        toast(r.reviewCleared ? 'Saved. The wording changed, so it went back to Compliance.' : 'Saved.');
        go('#/admin/content');
      } catch (err) { showErr($('#clErr'), err); $('#clErr').scrollIntoView({ block: 'center' }); }
    });
    if ($('#clDel')) $('#clDel').addEventListener('click', async () => {
      if (!await ask('Delete this item? To keep a record instead, set its status to Retired.', { yes: 'Delete' })) return;
      await api('DELETE', '/admin/content/' + which); toast('Deleted.'); go('#/admin/content');
    });
    const review = async decision => { try { await api('POST', `/admin/content/${which}/review`, { decision, note: $('#rvNote').value }); toast(decision === 'ok' ? 'Approved for games.' : 'Sent back with your note.'); vContentEdit(which); } catch (err) { toast(err.message); } };
    if ($('#rvOk')) { $('#rvOk').addEventListener('click', () => review('ok')); $('#rvNo').addEventListener('click', () => review('changes')); }
  }

  async function vContentImport() {
    const m = await cmeta();
    if (!m.canManage) return go('#/admin/content');
    const kinds = Object.entries(m.kinds).filter(([k]) => k !== 'photo_set');
    main.innerHTML = `<a class="back" href="#/admin/content">${I.left}Content library</a><h1>Import a Spreadsheet</h1>
      <div class="panel" style="max-width:980px">
        <p style="margin:0">One type of content per file. Download the template, replace the example rows with real content, and save it as CSV or Excel. Every row needs a topic and a source.</p>
        <div class="field"><label for="ik">What's in the file?</label><select class="input" id="ik">${kinds.map(([k, v]) => `<option value="${k}">${esc(v.plural)}</option>`).join('')}</select></div>
        <div class="btnrow">${kinds.map(([k, v]) => `<button class="btn sm ghost" data-tpl="${k}">${I.download}${esc(v.plural)} template</button>`).join('')}</div>
        <div class="field"><label for="impf">Excel (.xlsx) or CSV file</label><input class="input" type="file" id="impf" accept=".csv,.xlsx,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"></div>
        <label class="toggle"><input type="checkbox" id="idr"><span class="sw"></span><small>Import as drafts, so someone can look them over before games use them</small></label>
        <div class="btnrow"><button class="btn ghost" id="ichk" disabled>Check file</button><button class="btn red" id="igo" disabled>Import</button></div>
        <div id="iout" aria-live="polite"></div>
        <small class="muted">Topics: ${Object.entries(m.topics).map(([k, v]) => `<code>${k}</code> (${esc(v.label)})`).join(', ')}. Dates as YYYY-MM-DD. Rows already in the library are skipped.</small></div>`;
    let file = null;
    main.querySelectorAll('[data-tpl]').forEach(b => b.addEventListener('click', () => download(`/admin/content/templates/${b.dataset.tpl}`, `content-${b.dataset.tpl.replace('_', '-')}-template.csv`)));
    const reset = () => { $('#igo').disabled = true; $('#iout').innerHTML = ''; };
    $('#ik').addEventListener('change', reset); $('#idr').addEventListener('change', reset);
    $('#impf').addEventListener('change', async e => {
      const fl = e.target.files[0]; reset(); if (!fl) return;
      if (fl.size > 8 * 1024 * 1024) { file = null; return toast('That file is over 8 MB. Split it into smaller files.'); }
      file = { name: fl.name, data: await fileB64(fl) }; $('#ichk').disabled = false;
    });
    const run = async commit => {
      const btn = commit ? $('#igo') : $('#ichk'); btn.disabled = true;
      try {
        const r = await api('POST', '/admin/content/import', { kind: $('#ik').value, file, commit, drafts: $('#idr').checked });
        const s = r.summary;
        $('#iout').innerHTML = `<div class="note ${s.errorCount ? 'warn' : 'ok'}"><b>${commit && r.committed ? `Imported ${s.valid} item${s.valid === 1 ? '' : 's'}.` : `${s.valid} of ${s.rows} rows are ready to import.`}</b>
          ${s.duplicates ? ` ${s.duplicates} already in the library (skipped).` : ''}${s.compliance ? ` ${s.compliance} will wait for Compliance review before games use them.` : ''}${s.errorCount ? ` ${s.errorCount} row${s.errorCount > 1 ? 's have' : ' has'} a problem and won't be imported:` : ''}</div>
          ${s.errors.length ? `<table class="table"><thead><tr><th>Row</th><th>Problem</th></tr></thead><tbody>${s.errors.map(x => `<tr><td>${x.row}</td><td>${esc(x.problem)}</td></tr>`).join('')}</tbody></table>` : ''}`;
        $('#igo').disabled = commit || !s.valid;
        if (commit && r.committed) toast('Imported.');
      } catch (err) { $('#iout').innerHTML = `<p class="err">${esc(err.message)}</p>`; }
      if (!commit) btn.disabled = false;
    };
    $('#ichk').addEventListener('click', () => run(false));
    $('#igo').addEventListener('click', async () => { if (await ask('Import these rows now?', { yes: 'Import', danger: false })) run(true); });
  }

  // Who gathers what: the standing assignments for keeping the library fresh.
  async function vContentGuide() {
    const m = await cmeta();
    const ROWS = [
      ['About CNB, history and milestones', 'HR / Employee Engagement', 'Founding story, milestones, values, leadership facts that rarely change, employee counts (with an expiry date).', 'HR records, CNB website, annual report', 'Yearly'],
      ['Products and services', 'Marketing', 'Product of the Month questions and words, what a product does and who it helps. Never rates, fees or APYs.', 'Product sheets, training decks', 'Every 6 months, and Compliance reviews each item first'],
      ['Money smarts and fraud awareness', 'Marketing with Compliance', 'Budgeting, saving, scam warning signs, deposit insurance basics.', 'FDIC, CFPB and FTC consumer pages, fraud training', 'Every 6 months, Compliance reviews'],
      ['Our markets and branches', 'Each market leader', 'Branch facts, local landmarks, community partners in that market. Tag the market.', 'Market president, branch managers', 'Yearly'],
      ['Nonprofit partners and volunteering', 'Culture Committee', 'Who our partners serve, volunteer stats (with an expiry date), event photo sets.', 'Partner websites, Community Connection reports, event albums', 'Quarterly'],
      ['Just for fun, Texas and local', 'Culture Committee', 'Category sets for Huddle, words and clues for Crosstown, fun trivia. Keep it inclusive and work-appropriate.', 'Written by the committee; cite any outside source', 'Add a few each month'],
      ['Photo sets', 'Marketing (event photos)', 'Pick 8 to 40 clear photos from a published album and confirm photo releases.', 'Published event albums', 'One new set a month']
    ];
    main.innerHTML = `<a class="back" href="#/admin/content">${I.left}Content library</a><h1>Who Gathers What</h1>
      <div class="panel" style="max-width:1080px"><p style="margin:0">Each topic has an owner who adds content and keeps it current. The Content library shows every item's source, owner and review date, and flags anything expired, overdue or waiting on Compliance under <b>Needs attention</b>. These owners are a starting point. Change them to fit your teams.</p>
        <div class="tablewrap"><table class="table cl-guide"><thead><tr><th>Topic</th><th>Owner</th><th>What to gather</th><th>Good sources</th><th>Review</th></tr></thead><tbody>${ROWS.map(r => `<tr>${r.map((x, i) => `<td>${i === 0 ? `<b>${esc(x)}</b>` : esc(x)}</td>`).join('')}</tr>`).join('')}</tbody></table></div></div>
      <div class="panel" style="max-width:1080px"><h2>Rules for Every Item</h2><ul class="cl-rules">
        <li><b>Name a source</b> for every item, so anyone can check it later.</li>
        <li><b>No rates, fees, APYs or promises</b> in games. Product and money items wait for Compliance before any game uses them, and an edit sends them back for review.</li>
        <li><b>Give it a shelf life.</b> Anything with a number, a year, or a person's title gets an expiry date. Games stop using expired items on their own.</li>
        <li><b>Photos need releases.</b> Only published albums can be used, and someone confirms that releases cover everyone recognizable before a photo set goes into Photo Match.</li>
        <li><b>Keep it kind.</b> No customer names or account details, no inside jokes at someone's expense, nothing political or religious.</li></ul></div>
      <div class="panel" style="max-width:1080px"><h2>How the Games Use It</h2><ul class="cl-rules">${Object.values(m.kinds).map(k => `<li><b>${esc(k.plural)}:</b> ${esc(k.usedBy)}.</li>`).join('')}
        <li><b>Everyone works through the library in their own order.</b> Each time someone plays, they get something they haven't seen yet, so a person who plays once a month still gets new content. Nothing repeats for them until they've seen it all.</li>
        <li>Library and built-in puzzles take turns, so there's always a mix of CNB content and just-for-fun puzzles.</li>
        <li><b>This month's priority</b> items (Product of the Month, a campaign) jump the line: everyone sees them the next time they play. Give them an expiry date so they rotate out.</li></ul></div>`;
  }

  // ================= The 601 (CNB information library) =================
  // Named after CNB's first address, 601 E. Florida. The source for training, games, trivia and
  // new-employee material. Admin side only: it includes internal Products guide wording.
  const S_601 = { section: '', status: '', due: false, often: false, q: '' };
  const d601 = v => (v ? fmtDate(String(v).slice(0, 10), { month: 'short', day: 'numeric', year: 'numeric' }) : '');
  function pills601(t) {
    const out = [];
    if (t.status === 'unsettled') out.push('<span class="pill bad">Not settled: do not use</span>');
    else if (t.status === 'retired') out.push('<span class="pill">Retired</span>');
    else if (t.kind !== 'source') {
      const due = String(t.recheck_on).slice(0, 10), today = new Date().toISOString().slice(0, 10);
      if (due < today) out.push('<span class="pill bad">Recheck overdue</span>');
      else if (t.usable && due <= new Date(Date.now() + 30 * 864e5).toISOString().slice(0, 10)) out.push('<span class="pill warn">Recheck due soon</span>');
    }
    if (t.changes_often) out.push('<span class="pill">Changes often: 90-day recheck</span>');
    if (t.internal) out.push('<span class="pill">Internal Products guide</span>');
    if (t.games) out.push(`<span class="pill ok">${t.games} game item${t.games === 1 ? '' : 's'}</span>`);
    return out.join('');
  }
  async function v601() {
    const qs = new URLSearchParams(Object.entries({ section: S_601.section, status: S_601.status, due: S_601.due ? '1' : '', often: S_601.often ? '1' : '', tips: S_601.tips ? '1' : '', q: S_601.q }).filter(([, v]) => v)).toString();
    const r = await get('/admin/601' + (qs ? '?' + qs : ''));
    const k = r.counts;
    // Group rows under their section headings, in library order.
    const groups = []; let cur = null;
    for (const t of r.rows) { if (!cur || cur.name !== t.section) groups.push(cur = { name: t.section, rows: [] }); cur.rows.push(t); }
    const prodStart = r.sections.findIndex(s => s.products);
    const secOpts = r.sections.map((s, i) => `${i === prodStart ? '<optgroup label="Product library">' : ''}<option value="${esc(s.name)}" ${S_601.section === s.name ? 'selected' : ''}>${esc(s.name)} (${s.n})</option>${s.products && !(r.sections[i + 1] || {}).products ? '</optgroup>' : ''}`).join('');
    main.innerHTML = `<a class="back" href="#/admin">${I.left}Admin Desk</a>`
      + band(`<h1>The 601</h1><p>Everything CNB, from our first address. This is the source for training, games, trivia and new-employee material. If a fact isn't here, ask before using it. No customer information and no interest rates.</p>
        <div class="xstrip"><div><b>${k.active}</b><small>items in use</small></div><div><b>${k.due}</b><small>recheck due in 30 days</small></div><div><b>${k.unsettled}</b><small>not settled</small></div><div><b>${k.sources}</b><small>sources</small></div></div>`)
      + `<div class="note">Admin only. Some product wording comes from CNB's internal Products guide, so nothing here goes on a public page. Items marked "changes often" (people, hours, fees, balances) need a recheck every ${r.recheck.often} days; everything else yearly. A game written from an item stops automatically when that item is retired, not settled, or past its recheck.</div>
        <div class="btnrow cl-actions">${r.canManage ? '<a class="btn red" href="#/admin/601/new">+ Add an item</a>' : ''}<button class="btn ghost" id="t6Games">${I.book}Games written from The 601</button>${can('policies.manage') ? `<a class="btn ghost" href="#/admin/policies">${I.lock}Policies (hidden)</a>` : ''}</div>
        <div class="toolbar cl-filters"><button class="chip ${k.due ? 'warnchip' : ''}" id="t6Due" aria-pressed="${S_601.due}">Recheck due <span class="muted">${k.due}</span></button><button class="chip" id="t6Often" aria-pressed="${S_601.often}">Changes often <span class="muted">${k.often}</span></button>${k.tips_pending || S_601.tips ? `<button class="chip ${k.tips_pending ? 'warnchip' : ''}" id="t6Tips" aria-pressed="${!!S_601.tips}">Ledger tips to review <span class="muted">${k.tips_pending}</span></button>` : ''}
          <label class="sr" for="t6Sec">Section</label><select class="input" id="t6Sec"><option value="">All sections</option>${secOpts}</select>
          <label class="sr" for="t6St">Status</label><select class="input" id="t6St"><option value="">Any status</option>${[['active', 'In use'], ['unsettled', 'Not settled yet'], ['retired', 'Retired']].map(([v, l]) => `<option value="${v}" ${S_601.status === v ? 'selected' : ''}>${l}</option>`).join('')}</select>
          <form id="t6Qf" role="search" style="flex:1;min-width:180px"><label class="sr" for="t6Q">Search</label><input class="input" id="t6Q" type="search" placeholder="Search The 601" value="${esc(S_601.q)}"></form></div>
        ${groups.map(g => `<h2 class="t6-sec">${esc(g.name)}${/^Products/.test(g.name) ? ' <span class="pill">Product library</span>' : ''}</h2>
          <div class="xlist cl-list">${g.rows.map(t => `<a href="#/admin/601/${t.id}"><span class="xtx"><b>${esc(t.title)}</b>${t.body ? `<small class="t6-body">${esc(t.body)}</small>` : ''}<small>${t.kind === 'source' ? 'Source' : 'Updated ' + d601(String(t.updated_at).slice(0, 10)) + ' · Last checked ' + d601(t.last_checked) + (t.checked_by_name ? ' by ' + esc(t.checked_by_name) : '') + ' · Recheck by ' + d601(t.recheck_on)}</small><span class="cl-pills">${pills601(t)}${t.ledger_tip_status === 'pending' ? '<span class="pill warn">Ledger tip to review</span>' : t.ledger_tip_status === 'approved' ? '<span class="pill ok">Ledger tip</span>' : ''}</span></span>${chev()}</a>`).join('')}</div>`).join('')
        || '<div class="cl-empty"><span class="xtx"><b>Nothing matches these filters.</b></span></div>'}`;
    $('#t6Games').addEventListener('click', () => { Object.assign(S_CF, { kind: '', status: '', topic: '', attention: false, featured: false, q: '', from601: true }); go('#/admin/content'); });
    $('#t6Due').addEventListener('click', () => { S_601.due = !S_601.due; v601(); });
    $('#t6Often').addEventListener('click', () => { S_601.often = !S_601.often; v601(); });
    if ($('#t6Tips')) $('#t6Tips').addEventListener('click', () => { S_601.tips = !S_601.tips; v601(); });
    $('#t6Sec').addEventListener('change', e => { S_601.section = e.target.value; v601(); });
    $('#t6St').addEventListener('change', e => { S_601.status = e.target.value; v601(); });
    $('#t6Qf').addEventListener('submit', e => { e.preventDefault(); S_601.q = $('#t6Q').value.trim(); v601(); });
  }

  // Ledger tip: what else the AI assistant should say when it answers from this item, and what kind of thanks fits.
  function tipPanel(t, canManage, canApprove) {
    const nm = S.asst ? S.asst.name : 'The AI assistant';
    const who = t.ledger_tip_by_name ? `Written by ${esc(t.ledger_tip_by_name)}` : 'Drafted from Eddie\'s note on Dec 13; please confirm the details';
    const state = !t.ledger_tip ? '' : t.ledger_tip_status === 'approved'
      ? `<p style="margin:0 0 8px"><span class="pill ok">In use</span> <small class="muted">${who}. Approved by ${esc(t.ledger_tip_ok_by_name || 'Compliance')}${t.ledger_tip_ok_at ? ' on ' + fmtDate(String(t.ledger_tip_ok_at).slice(0, 10), { month: 'short', day: 'numeric', year: 'numeric' }) : ''}.</small></p>`
      : `<p style="margin:0 0 8px"><span class="pill warn">Waiting for review</span> <small class="muted">${who}. ${esc(nm)} won't use it until Compliance approves it.</small></p>`;
    return `<div class="panel" style="max-width:980px"><h2>${esc(nm)} Tip</h2>
      <p class="muted" style="margin:0 0 8px">What else should ${esc(nm)} tell employees when it answers from this item, and what kind of thanks fits? For example: "Thank them for taking care of our customers. The line is answered after hours too." Facts only, no customer details, no interest rates. Every change is reviewed by Compliance before ${esc(nm)} uses it.</p>
      ${state}
      ${canManage ? `<form id="tipf"><label class="sr" for="tipText">${esc(nm)} tip</label><textarea class="input" id="tipText" rows="3" maxlength="600">${esc(t.ledger_tip || '')}</textarea>
        <p class="err" id="tipErr" hidden></p><div class="btnrow"><button class="btn ghost" type="submit">Save tip for review</button>${canApprove && t.ledger_tip_status === 'pending' && t.ledger_tip_by !== S.me.id ? '<button class="btn red" type="button" id="tipOk">Approve</button>' : ''}</div></form>`
        : `${t.ledger_tip ? `<blockquote style="margin:0 0 8px">${esc(t.ledger_tip)}</blockquote>` : '<p class="muted">No tip yet.</p>'}${canApprove && t.ledger_tip_status === 'pending' && t.ledger_tip_by !== S.me.id ? '<button class="btn red" type="button" id="tipOk">Approve</button>' : ''}`}</div>`;
  }

  async function v601Edit(which) {
    const isNew = which === 'new';
    const list = await get('/admin/601');
    const canManage = list.canManage, ro = canManage ? '' : 'disabled';
    const { item: t, games } = isNew ? { item: { section: S_601.section || '', title: '', body: '', kind: 'fact', status: 'active', last_checked: new Date().toISOString().slice(0, 10) }, games: [] } : await get('/admin/601/' + which);
    main.innerHTML = `<a class="back" href="#/admin/601">${I.left}The 601</a><h1>${isNew ? 'Add to The 601' : esc(t.title)}</h1>
      ${!isNew ? `<div class="cl-pills">${pills601(t)}</div>` : ''}
      <form class="panel formgrid cl-form" id="t6f" style="max-width:980px" novalidate>
        <div class="field"><label for="section">Section</label><input class="input" id="section" list="t6secs" value="${esc(t.section)}" maxlength="120" required ${ro}><datalist id="t6secs">${list.sections.map(s => `<option value="${esc(s.name)}">`).join('')}</datalist><small>Product items go in a section that starts with "Products" so the product library stays together.</small></div>
        <div class="field"><label for="title">Title</label><input class="input" id="title" value="${esc(t.title)}" maxlength="200" required ${ro}></div>
        <div class="field span2"><label for="body">Details</label><textarea class="input" id="body" rows="${t.kind === 'branch' ? 8 : 4}" maxlength="4000" ${ro}>${esc(t.body)}</textarea><small>Facts only, as checked. No customer information and no interest rates.</small></div>
        <div class="field"><label for="status">Status</label><select class="input" id="status" ${ro}>${[['active', 'In use'], ['unsettled', 'Not settled yet: do not use'], ['retired', 'Retired (kept for the record)']].map(([v, l]) => `<option value="${v}" ${t.status === v ? 'selected' : ''}>${l}</option>`).join('')}</select></div>
        <div class="field"><label for="last_checked">Last checked (reviewed)</label><input class="input" id="last_checked" type="date" value="${String(t.last_checked).slice(0, 10)}" ${ro}>${t.checked_by_name ? `<small>By ${esc(t.checked_by_name)}.</small>` : ''}${!isNew && t.updated_at ? `<small>Last updated ${fmtDate(String(t.updated_at).slice(0, 10), { month: 'short', day: 'numeric', year: 'numeric' })}${t.updated_by_name ? ' by ' + esc(t.updated_by_name) : ''}.</small>` : ''}</div>
        <label class="toggle span2"><input type="checkbox" id="changes_often" ${t.changes_often ? 'checked' : ''} ${ro}><span class="sw"></span><small><b>Changes often</b> (people, hours, fees, balances). Needs a recheck every 90 days instead of yearly.</small></label>
        <label class="toggle span2"><input type="checkbox" id="internal" ${t.internal ? 'checked' : ''} ${ro}><span class="sw"></span><small>Includes wording from the internal Products guide. Never on a public page.</small></label>
        <div class="field span2"><label for="note">Admin note (optional)</label><input class="input" id="note" value="${esc(t.note || '')}" maxlength="500" ${ro}></div>
        <input type="hidden" id="kind" value="${esc(t.kind)}">
        <p class="err span2" id="t6Err" hidden></p>
        ${canManage ? `<div class="btnrow span2"><button class="btn red" type="submit">Save</button>${!isNew ? '<button class="btn ghost" type="button" id="t6Chk">Checked today, still correct</button>' : ''}<a class="btn ghost" href="#/admin/601">Cancel</a></div>` : ''}
      </form>
      ${!isNew && t.kind !== 'source' ? tipPanel(t, canManage, list.canApprove) : ''}
      ${!isNew ? `<div class="panel" style="max-width:980px"><h2>Games Written From This Item</h2>${games.length ? `<div class="xlist cl-list">${games.map(g => `<a href="#/admin/content/${g.id}"><span class="xtx"><b>${esc(g.title)}</b><small>${esc(g.kind.replace('_', ' '))} · ${esc(g.status)}</small></span>${chev()}</a>`).join('')}</div><p class="muted">If you change this item's details, these come up for review in the Content library.</p>` : '<p class="muted">None yet.</p>'}</div>` : ''}`;
    const tf = $('#tipf');
    if (tf) tf.addEventListener('submit', async e => {
      e.preventDefault();
      try { const r = await api('PUT', `/admin/601/${which}/ledger-tip`, { tip: $('#tipText').value }); toast(r.status ? 'Saved. Waiting for Compliance to review.' : 'Tip removed.'); v601Edit(which); } catch (err) { const el = $('#tipErr'); el.textContent = err.message; el.hidden = false; }
    });
    const ta = $('#tipOk');
    if (ta) ta.addEventListener('click', async () => {
      try { await api('POST', `/admin/601/${which}/ledger-tip/approve`); toast(`Approved. ${S.asst ? S.asst.name : 'The AI assistant'} uses it starting now.`); v601Edit(which); } catch (err) { toast(err.message); }
    });
    if (!canManage) return;
    $('#t6f').addEventListener('submit', async e => {
      e.preventDefault();
      const body = { section: $('#section').value, title: $('#title').value, body: $('#body').value, kind: $('#kind').value, status: $('#status').value, last_checked: $('#last_checked').value, changes_often: $('#changes_often').checked, internal: $('#internal').checked, note: $('#note').value };
      try {
        const r = await api(isNew ? 'POST' : 'PUT', isNew ? '/admin/601' : '/admin/601/' + which, body);
        toast(r.flagged ? `Saved. ${r.flagged} game item${r.flagged === 1 ? '' : 's'} flagged for review.` : 'Saved.');
        go('#/admin/601');
      } catch (err) { const el = $('#t6Err'); el.textContent = err.message; el.hidden = false; }
    });
    if ($('#t6Chk')) $('#t6Chk').addEventListener('click', async () => { try { await api('POST', `/admin/601/${which}/checked`); toast('Marked as checked today.'); v601Edit(which); } catch (err) { toast(err.message); } });
  }

  // ================= points =================
  // Same look and words as the preview's Rewards page; the numbers come from real hours and events.
  const ptsLine = l => `<div><span class="xtx"><b>${esc(l.what)}</b><small>${fmtDate(l.date, { month: 'short', day: 'numeric', year: 'numeric' })} · ${l.kind === 'training' || l.kind === 'noshow' ? esc(l.src) : `${n2(l.hours)} hr${l.counted < l.hours ? ` (${n2(l.counted)} counted)` : ''} · ${esc(l.when)}`}</small></span><span class="xchip n">${n2(l.points)} pts</span></div>`;
  const rulesPanel = rules => `<div class="panel"><h2>How You Earn</h2><div class="summary">${rules.map(([a, b]) => `<div><span>${esc(a)}</span><b>${esc(b)}</b></div>`).join('')}</div><small class="muted">Points only count for tracked hours: check in and out at the event, or log your time after. No tracked hours, no points. Work hours are Monday to Friday, 8 AM to 5 PM.</small></div>`;
  async function vPoints() {
    const year = sessionStorage.getItem('cc_pyear') || S.meta.today.slice(0, 4);
    const r = await get('/points?year=' + year);
    const LIMIT = 25;
    main.innerHTML = (live('rewards') ? `<a class="back" href="${live('rewards')}">${I.left}Points and Rewards</a>` : '') + band(`<p class="xhello">Points history</p><div class="xtally"><strong>${n2(r.points)}</strong><span>points in ${r.year}</span></div>
        <div class="xtwin"><div><b>${n2(r.volunteerPoints)}</b><small>from volunteering</small></div><div><b>${n2(r.eventPoints)}</b><small>from events</small></div>${r.boardHours ? `<div><b>${n2(r.boardPoints)}</b><small>from board service (${n1(r.boardHours)} hrs)</small></div>` : ''}${r.trainingPoints ? `<div><b>${n2(r.trainingPoints)}</b><small>from training</small></div>` : ''}</div>`)
      + (r.years.length > 1 ? `<div class="toolbar">${r.years.map(y => `<button class="chip" data-y="${y}" aria-pressed="${y === r.year}">${y}</button>`).join('')}</div>` : '')
      + `<section class="xsec">${rulesPanel(r.rules)}</section>
      <section class="xsec"><div class="xsh"><h2>Points History</h2><span class="muted">${r.lines.length} entr${r.lines.length === 1 ? 'y' : 'ies'}</span></div>
        ${r.lines.length ? `<div class="xlist" id="plist">${r.lines.slice(0, LIMIT).map(ptsLine).join('')}</div>${r.lines.length > LIMIT ? `<button class="btn ghost" id="pall">Show all ${r.lines.length}</button>` : ''}`
        : `<div class="xlist"><a href="#/volunteer">${ic('heart')}<span class="xtx"><b>No points yet in ${r.year}</b><small>Volunteer or come to a CNB event to start earning</small></span>${chev()}</a></div>`}</section>
      ${live('rewards') ? `<div class="xlist"><a href="${live('rewards')}">${ic('gift')}<span class="xtx"><b>Rewards store</b><small>Spend your points on gift cards and employee-only CNB gear</small></span>${chev()}</a></div>` : '<p class="xnote">Spending points in the Rewards store is coming soon.</p>'}`;
    main.querySelectorAll('[data-y]').forEach(b => b.addEventListener('click', () => { sessionStorage.setItem('cc_pyear', b.dataset.y); vPoints(); }));
    if ($('#pall')) $('#pall').addEventListener('click', e => { $('#plist').innerHTML = r.lines.map(ptsLine).join(''); e.target.remove(); });
  }
  async function vAdminPoints() {
    const year = sessionStorage.getItem('cc_apyear') || S.meta.today.slice(0, 4);
    const scoped = roles().includes('mkta') && !roles().includes('admin');
    const mk = scoped ? '' : (sessionStorage.getItem('cc_apmk') || '');
    const qs = `year=${year}${mk ? '&market=' + mk : ''}`;
    const r = await get('/admin/points?' + qs);
    const show = sessionStorage.getItem('cc_apall') === '1' ? r.rows : r.rows.filter(x => x.points > 0 || x.noshowPoints);
    main.innerHTML = `<a class="back" href="#/admin">${I.left}Admin Desk</a>` + band(`<h1>Points</h1><p>Worked out from approved hours and event attendance, using the rules below.</p>
        <div class="xstrip"><div><b>${n2(r.total)}</b><small>points in ${r.year}</small></div><div><b>${r.earners}</b><small>people earned points</small></div><div><b>${r.earners ? n2(r.total / r.earners) : 0}</b><small>average per earner</small></div></div>`)
      + `<div class="xsel"><label>Year<select class="input" id="apy">${r.years.map(y => `<option ${y === r.year ? 'selected' : ''}>${y}</option>`).join('')}</select></label>
        ${scoped ? '' : `<label>Market<select class="input" id="apm"><option value="">All markets</option>${S.meta.markets.map(m => `<option value="${m.id}" ${String(m.id) === mk ? 'selected' : ''}>${esc(m.name)}</option>`).join('')}</select></label>`}
        <button class="btn sm ghost" id="apcsv">${I.download}CSV</button></div>
      <div class="detail even" style="margin-top:12px">${rulesPanel(r.rules)}
        <div class="panel"><h2>Where Points Came From</h2><div class="summary">${Object.keys(PKIND).filter(k => r.byKind[k]).map(k => `<div><span>${PKIND[k]}<br><small class="muted">${r.byKind[k].rows.toLocaleString('en-US')} entries, ${n1(r.byKind[k].hours)} hours</small></span><b>${n2(r.byKind[k].points)} pts</b></div>`).join('') || '<div><span class="muted">No points yet this year.</span></div>'}</div>
        ${r.noTime ? `<small class="muted">${r.noTime} weekday volunteer entr${r.noTime === 1 ? 'y has' : 'ies have'} no start or end time, so ${r.noTime === 1 ? 'it counts' : 'they count'} at the work-hours rate (0.75). Uploads with start_time and end_time split work and after-hours time.</small>` : ''}</div></div>
      <section class="xsec"><div class="xsh"><h2>People</h2><label class="toggle" style="margin:0"><input type="checkbox" id="apall" ${sessionStorage.getItem('cc_apall') === '1' ? 'checked' : ''}><span class="sw"></span><small>Show people with 0 points</small></label></div>
        ${tbl(['#', 'Name', 'Market', 'Branch', 'Volunteer pts', 'Board pts', 'Event pts', ...(r.byKind.training ? ['Training pts'] : []), ...(r.byKind.noshow ? ['No-show pts'] : []), 'Points'], show.map((x, i) => `<tr><td class="num">${i + 1}</td><td><a href="#/admin/points/${x.id}">${esc(x.first_name + ' ' + x.last_name)}</a>${x.active ? '' : ' <small class="muted">(former)</small>'}</td><td>${esc(x.market)}</td><td>${esc(x.branch || '')}</td><td class="num">${n2(x.volunteerPoints)}</td><td class="num">${n2(x.boardPoints || 0)}</td><td class="num">${n2(x.eventPoints)}</td>${r.byKind.training ? `<td class="num">${n2(x.trainingPoints || 0)}</td>` : ''}${r.byKind.noshow ? `<td class="num">${n2(x.noshowPoints || 0)}</td>` : ''}<td class="num"><b>${n2(x.points)}</b></td></tr>`))}</section>`;
    $('#apy').addEventListener('change', e => { sessionStorage.setItem('cc_apyear', e.target.value); vAdminPoints(); });
    if ($('#apm')) $('#apm').addEventListener('change', e => { sessionStorage.setItem('cc_apmk', e.target.value); vAdminPoints(); });
    $('#apall').addEventListener('change', e => { sessionStorage.setItem('cc_apall', e.target.checked ? '1' : '0'); vAdminPoints(); });
    $('#apcsv').addEventListener('click', () => download(`/admin/points?${qs}&format=csv`, `points-${r.year}.csv`));
  }
  async function vAdminPointsPerson(id) {
    const year = sessionStorage.getItem('cc_apyear') || S.meta.today.slice(0, 4);
    const r = await get(`/admin/points/${id}?year=${year}`);
    main.innerHTML = `<a class="back" href="#/admin/points">${I.left}Points</a>` + band(`<h1>${esc(r.person.first_name + ' ' + r.person.last_name)}</h1><p>${esc(r.person.market)}</p>
        <div class="xtally"><strong>${n2(r.total)}</strong><span>points in ${r.year}</span></div>`)
      + `<section class="xsec"><div class="xsh"><h2>Points History</h2></div>${r.lines.length ? `<div class="xlist">${r.lines.map(ptsLine).join('')}</div>` : '<p class="muted">No points this year.</p>'}</section>`;
  }

  // ================= Culture Committee meetings =================
  // Standing meeting (first Wednesday, 10th floor conference room). Admins and the Culture Committee role change or cancel one date at a time.
  const isCommittee = () => !!(S.me && (S.me.culture_committee || can('meetings.manage')));
  const WDN = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
  const NTH = [[1, 'First'], [2, 'Second'], [3, 'Third'], [4, 'Fourth'], [-1, 'Last']];
  const mtgTime = (m, ok) => `${fmtT(m.start)} to ${fmtT(m.end)}${ok ? '' : ' (time to be confirmed)'}`;
  function meetingTicket(m, timeOk, href) {
    const chips = [m.status === 'cancelled' ? '<span class="xchip ro">Cancelled</span>' : '', m.status === 'changed' ? `<span class="xchip n">${m.date !== m.series_date ? `Moved from ${fmtDate(m.series_date, { month: 'short', day: 'numeric' })}` : 'Changed'}</span>` : ''].join('');
    const tag = href ? 'a' : 'div';
    return `<${tag} class="xtk xmtg${m.status === 'cancelled' ? ' off' : ''}" ${href ? `href="${href}"` : ''}>${stub(m.date)}<div class="xbd"><span class="xorg">Culture Committee</span><h3>${fmtDate(m.date, { weekday: 'long', month: 'long', day: 'numeric' })}</h3>
      ${m.status === 'cancelled' ? `<span class="xmeta">${I.clock}No meeting this month</span>` : `<span class="xmeta">${I.clock}${mtgTime(m, timeOk)}</span><span class="xmeta">${I.pin}${esc(m.location)}</span>`}
      ${m.notes && m.status !== 'cancelled' ? `<span class="xmeta xnotes">${esc(m.notes)}</span>` : ''}${m.change_note ? `<span class="xmeta xnotes"><b>Why:</b> ${esc(m.change_note)}</span>` : ''}
      ${chips ? `<span class="xtags">${chips}</span>` : ''}</div></${tag}>`;
  }
  async function vCommittee() {
    if (!isCommittee()) return go('#/more');
    const d = await get('/committee/meetings?months=6');
    const s = d.series;
    if (!s) { main.innerHTML = band('<h1>Culture Committee Meetings</h1><p>No standing meeting is set up yet.</p>'); return; }
    const next = d.meetings.find(m => m.status !== 'cancelled');
    const row = m => `<div class="xmrow">${meetingTicket(m, s.time_confirmed || (m.status === 'changed' && m.start !== s.start))}
      ${d.canManage ? `<div class="btnrow xmact"><button class="btn sm ghost" data-mchg="${m.series_date}" type="button">${m.status === 'scheduled' ? 'Change this date' : 'Edit change'}</button>
        ${m.status !== 'cancelled' ? `<button class="btn sm ghost" data-mcan="${m.series_date}" type="button">Cancel this date</button>` : ''}
        ${m.changed ? `<button class="btn sm ghost" data-mres="${m.series_date}" type="button">Back to usual</button>` : ''}</div>` : ''}</div>`;
    main.innerHTML = '<div id="cmP">' + band(`<h1>Culture Committee Meetings</h1><p>${esc(s.rule)}, ${s.time_confirmed ? `${fmtT(s.start)} to ${fmtT(s.end)}` : 'time to be confirmed'}, ${esc(s.location)}.</p>`)
      + (next ? `<section class="xsec"><div class="xsh"><h2>Next Meeting</h2></div>${meetingTicket(next, s.time_confirmed || (next.status === 'changed' && next.start !== s.start))}</section>` : '')
      + `<section class="xsec"><div class="xsh"><h2>Coming Up</h2><span class="muted">Next 6 months</span></div><div class="xmlist">${d.meetings.map(row).join('')}</div>
        ${d.canManage ? '<p class="xnote">Changing or cancelling one date leaves every other meeting as it is.</p>' : ''}</section>`
      + (d.canManage ? `<section class="xsec"><div class="panel"><details id="mSer"${s.time_confirmed ? '' : ' open'}><summary><b>Usual meeting</b> <span class="muted">${esc(s.rule)}${s.time_confirmed ? '' : ' · time not confirmed yet'}</span></summary>
        <form id="serF" class="formgrid" style="margin-top:12px">
          <div class="field"><label for="sNth">Week</label><select class="input" id="sNth" name="nth">${NTH.map(([v, l]) => `<option value="${v}" ${v === s.nth ? 'selected' : ''}>${l}</option>`).join('')}</select></div>
          <div class="field"><label for="sWd">Day</label><select class="input" id="sWd" name="weekday">${WDN.map((l, i) => `<option value="${i}" ${i === s.weekday ? 'selected' : ''}>${l}</option>`).join('')}</select></div>
          <div class="field"><label for="sSt">Starts</label><input class="input" type="time" id="sSt" name="start" value="${s.start}" required></div>
          <div class="field"><label for="sEn">Ends</label><input class="input" type="time" id="sEn" name="end" value="${s.end}" required></div>
          <div class="field" style="grid-column:1/-1"><label for="sLoc">Room</label><input class="input" id="sLoc" name="location" maxlength="120" value="${esc(s.location)}" required></div>
          <div class="field" style="grid-column:1/-1"><label for="sNo">Notes for every meeting (optional)</label><textarea class="input" id="sNo" name="notes" rows="2" maxlength="1000">${esc(s.notes)}</textarea></div>
          <p class="err" id="sErr" hidden style="grid-column:1/-1"></p>
          <div class="btnrow" style="grid-column:1/-1"><button class="btn red" type="submit">Save usual meeting</button>${s.time_confirmed ? '' : '<span class="muted">Saving confirms the time for everyone.</span>'}</div>
        </form>${s.updated_by ? `<p class="muted" style="margin:8px 0 0;font-size:.82rem">Last changed by ${esc(s.updated_by)}.</p>` : ''}</details></div></section>` : '')
      + `<section class="xsec"><div class="xlist"><a href="${live('cc') || '/preview?view=cc'}">${ic('people')}<span class="xtx"><b>Culture Committee Hub</b><small>Agenda, ideas, minutes, budgets and more</small></span>${live('cc') ? '' : '<span class="xtag">Preview</span>'}${chev()}</a></div></section></div>`;
    if (!d.canManage) return;
    const byDate = Object.fromEntries(d.meetings.map(m => [m.series_date, m]));
    $('#cmP').addEventListener('click', async e => {
      const c = e.target.closest('[data-mchg]'), x = e.target.closest('[data-mcan]'), r = e.target.closest('[data-mres]');
      if (c) meetingModal(s, byDate[c.dataset.mchg], false);
      if (x) meetingModal(s, byDate[x.dataset.mcan], true);
      if (r) {
        if (!(await ask(`Put the ${fmtDate(r.dataset.mres, { month: 'long', day: 'numeric' })} meeting back to the usual day, time and room?`, { yes: 'Yes, back to usual', danger: false }))) return;
        try { await api('DELETE', '/committee/meetings/' + r.dataset.mres); toast('Back to the usual meeting.'); vCommittee(); } catch (err) { toast(err.message); }
      }
    });
    $('#serF').addEventListener('submit', async e => {
      e.preventDefault();
      const f = formData(e.target);
      try {
        const out = await api('PUT', '/committee/series', { ...f, nth: Number(f.nth), weekday: Number(f.weekday) });
        toast(out.dropped ? `Saved. ${out.dropped} one-date change${out.dropped > 1 ? 's' : ''} no longer matched and ${out.dropped > 1 ? 'were' : 'was'} removed.` : 'Saved. Every meeting without its own change uses this.');
        vCommittee();
      } catch (err) { showErr($('#sErr'), err); }
    });
  }
  function meetingModal(s, m, cancel) {
    const wrap = document.createElement('div');
    wrap.className = 'ccmodal'; wrap.setAttribute('role', 'dialog'); wrap.setAttribute('aria-modal', 'true'); wrap.setAttribute('aria-labelledby', 'mT');
    const when = fmtDate(m.series_date, { weekday: 'long', month: 'long', day: 'numeric' });
    wrap.innerHTML = `<div class="ccbox sheet"><h2 id="mT">${cancel ? 'Cancel' : 'Change'} the ${esc(when)} Meeting</h2>
      <p class="muted" style="margin-top:0">Only this date changes. Every other meeting stays the same.</p>
      <form id="mF" class="formgrid">${cancel ? '' : `
        <div class="field" style="grid-column:1/-1"><label for="mD">Date</label><input class="input" type="date" id="mD" name="date" value="${m.status === 'cancelled' ? m.series_date : m.date}" min="${S.meta ? S.meta.today : ''}"></div>
        <div class="field"><label for="mS">Starts</label><input class="input" type="time" id="mS" name="start" value="${m.start}"></div>
        <div class="field"><label for="mE">Ends</label><input class="input" type="time" id="mE" name="end" value="${m.end}"></div>
        <div class="field" style="grid-column:1/-1"><label for="mL">Room</label><input class="input" id="mL" name="location" maxlength="120" value="${esc(m.location)}"></div>
        <div class="field" style="grid-column:1/-1"><label for="mN">Notes for this meeting (optional)</label><textarea class="input" id="mN" name="notes" rows="2" maxlength="1000">${esc(m.notes !== s.notes ? m.notes : '')}</textarea></div>`}
        <div class="field" style="grid-column:1/-1"><label for="mR">${cancel ? 'Reason (optional, members see it)' : 'What changed and why (optional, members see it)'}</label><input class="input" id="mR" name="reason" maxlength="300" value="${esc(m.change_note)}" placeholder="${cancel ? 'Example: Holiday week' : 'Example: Room booked for the board meeting'}"></div>
        <p class="err" id="mErr" hidden style="grid-column:1/-1"></p>
        <button class="btn red" type="submit" style="grid-column:1/-1">${cancel ? 'Cancel this meeting' : 'Save this date'}</button>
        <button class="btn ghost" type="button" data-x style="grid-column:1/-1">Go back</button></form></div>`;
    document.body.appendChild(wrap);
    let restore;
    const close = () => { wrap.remove(); restore(); };
    restore = trapFocus(wrap, close);
    wrap.addEventListener('click', e => { if (e.target === wrap || e.target.closest('[data-x]')) close(); });
    wrap.querySelector('#mF').addEventListener('submit', async e => {
      e.preventDefault();
      try {
        await api('PUT', '/committee/meetings/' + m.series_date, { ...formData(e.target), cancelled: cancel });
        close(); toast(cancel ? 'Meeting cancelled. The rest of the series is unchanged.' : 'Saved for this date only.'); vCommittee();
      } catch (err) { showErr(wrap.querySelector('#mErr'), err); }
    });
    wrap.querySelector('input,button').focus();
  }

  // ================= more =================
  // Every module in one place, grouped. Items not yet live open the full preview (sample data).
  function vMore() {
    const row = ([href, label, , icn, tag]) => `<a href="${href}">${ic(icn)}<span class="xtx"><b>${esc(label)}</b></span>${tag ? `<span class="xtag">${tag}</span>` : ''}${chev()}</a>`;
    let anyPv = false;
    const group = (title, rows) => { rows = rows.filter(Boolean); if (rows.some(r => r[4] === 'Preview')) anyPv = true; return rows.length ? `<section class="xsec"><div class="xgrp">${title}</div><div class="xlist">${rows.map(row).join('')}</div></section>` : ''; };
    // Not built yet: people with a role see the sample-data preview; everyone else doesn't see the item at all.
    const pv = (v, l, sub, icn, admin) => (live(v) ? [live(v), l, sub, icn] : hasAdmin() ? [`/preview?view=${v}${admin ? '&admin=1' : ''}`, l, sub, icn, 'Preview'] : null);
    const av = S.me.has_photo ? `<img class="avimg" alt="" src="/api/people/${S.me.id}/photo">` : esc((S.me.first_name[0] + S.me.last_name[0]).toUpperCase());
    const tiles = [
      hasAdmin() ? `<a class="nv" href="#/admin">${I.grid}Admin Desk${waitingTotal() ? ` <span class="xbdg" style="position:static;margin-left:auto">${waitingTotal()}</span>` : ''}</a>` : '',
      S.hub ? `<a href="/hub/">${I.chart}Team Hub</a>` : ''  // Only people with Team Hub access see this; the server checks again.
    ].join('');
    const inst = canInstall() ? `<div class="xlist"><button data-install>${ic('download')}<span class="xtx"><b>Install the app</b><small>Add Community Connection to your home screen</small></span>${chev()}</button></div>` : '';
    // Find Opportunities, Games, My Activity and the assistant are already in the tab bar, so they aren't repeated here.
    // Grouped by the app's modules (Eddie, Dec 16 2026), so the More page and Admin Desk read the same way.
    // Find Opportunities, Games, My Activity and the assistant are already in the tab bar, so they aren't repeated here.
    // The Culture Committee Hub preview is only for the committee and Administrators, not every role holder.
    const ccPeek = isCommittee() || roles().includes('admin');
    const body = group('Community', [['#/log', 'Log Outside Volunteering', '', 'plus'], ['#/boards', 'Board Service', '', 'org'], ['#/guests', 'My Guests', '', 'people'], ['#/resume', 'Volunteer Résumé', '', 'doc'],
        ...(can('team.view') ? [['#/team', 'My Team\'s Volunteering', '', 'people']] : []),
        pv('events', 'Events and Tickets', '', 'ticket'), ['#/culture', 'Culture Days Calendar', '', 'cal'], ['#/gallery', 'Photo Gallery', '', 'camera'], ['#/videos', 'Videos', 'Beyond the Bank and CNB Videos', 'play'],
        ['#/news', 'The Rising Sun', 'Our employee newsletter', 'book'], pv('leaders', 'Leaderboard and Badges', '', 'trophy'),
        ...(isCommittee() ? [['#/committee', 'Culture Committee Meetings', '', 'cal'], ['#/cc/report', 'My Committee Report Card', '', 'doc']] : []), ccPeek ? pv('cc', 'Culture Committee Hub', '', 'people') : null])
      + group('Grow', [pv('training', 'Training', 'Product of the Month and lessons', 'book')])
      // Project Boards (public/mods/projects.js): only people added to a board, or allowed to start one.
      // Requests (public/mods/requests.js): everyone can send requests through a form.
      // Product Reviews (public/mods/prodreviews.js): owners, approvers and product review managers.
      + group('Workspace', [can('projects.use') ? ['#/projects', 'Project Boards', '', 'grid'] : null, ['#/requests', 'Requests', '', 'list'], can('prv.use') ? ['#/product-reviews', 'Product Reviews', 'Product Book questionnaires and due dates', 'cal'] : null])
      + group('Operations', [[live('rewards') || '#/points', 'Points and Rewards', '', 'star'], live('supplies') ? [live('supplies'), 'Order Supplies', '', 'list'] : null, ...(S.me.officer ? [pv('swag', 'Marketing Swag', '', 'shirt')] : [])])
      + group('The Lobby', [pv('inbox', 'Notifications', '', 'bell')])
      + (S.dash ? group('Internal Controls', [['#/dashboard', 'Dashboard and TV Mode', '', 'chart']]) : '');
    main.innerHTML = band(`<div class="xprof"><span class="avatar">${av}</span><div><b>${esc(S.me.first_name + ' ' + S.me.last_name)}</b><small>${esc(S.me.market)}${S.me.branch ? ', ' + esc(S.me.branch) : ''}</small></div></div>
        <a class="btn sm xghost" href="#/profile">Edit profile</a>`)
      + (tiles ? `<div class="xduo">${tiles}</div>` : '') + '<div id="mSurveys"></div>' + inst + body
      + `<section class="xsec"><div class="xgrp">Account</div><div class="xlist"><a href="#/password">${ic('key')}<span class="xtx"><b>Change password</b></span>${chev()}</a>
        <button class="xred" id="mOut">${ic('out')}<span class="xtx"><b>Sign out</b></span></button></div></section>
      ${anyPv ? '<p class="xnote">"Preview" items open the full preview: sample data, nothing is saved.</p>' : ''}`;
    // Open employee surveys (anonymous ones never record who answered).
    fetch('/api/surveys/open', { credentials: 'same-origin' }).then(r => r.ok ? r.json() : []).then(list => {
      const el = document.getElementById('mSurveys'); if (!el || !list.length) return;
      el.innerHTML = `<section class="xsec"><div class="xgrp">Surveys</div><div class="xlist">${list.map(x => `<a href="/hub/s/${Number(x.id)}">${ic('check')}<span class="xtx"><b>${esc(x.title)}</b><small>${x.anonymous === false ? 'Survey' : 'Anonymous survey'}${x.closes_on ? ', open through ' + esc(fmtDate(x.closes_on)) : ''}</small></span>${chev()}</a>`).join('')}</div></section>`;
    }).catch(() => {});
    $('#mOut').addEventListener('click', signOut);
  }
  // Dashboard and TV mode (public/dash.js). Administrators, Compliance, Market admins and executives.
  function vDashboard() {
    if (!S.dash) return go('#/');
    window.CCDash.view(main, { get, api, esc, toast, fmtDate, fmtT, n1, can, ask });
  }
  async function signOut() { closeAvMenu(); await api('POST', '/logout').catch(() => {}); S.me = null; S.meta = null; S.sum = null; S.checkinShown = false; S.asst = null; S.chat = null; go('#/login'); }

  function oppCard(o) {
    const left = o.cap - o.filled;
    const d = o.next_date || o.first_date;
    const when = o.next_start ? `${fmtT(o.next_start)}${o.next_end ? ' to ' + fmtT(o.next_end) : ''}${o.nshifts > 1 ? `, ${o.nshifts} shifts` : ''}` : fmtDate(d);
    const pct = o.cap ? Math.min(100, Math.round((o.filled / o.cap) * 100)) : 0;
    const tags = [o.mine ? `<span class="xchip n">${I.check}You're signed up</span>` : '', o.otype === 'social' ? `<span class="xchip">${OT[o.otype]}</span>` : '', o.cra ? '<span class="xchip">CRA</span>' : ''].join('');
    return `<a class="xtk" href="#/opp/${o.id}">${stub(d)}<div class="xbd"><span class="xorg">${esc(o.nonprofit || 'Community National Bank')}</span><h3>${esc(o.title)}</h3>
      <span class="xmeta">${I.clock}${when}</span><span class="xmeta">${I.pin}<span>${esc(o.location)}${o.address ? ', ' + esc(o.address.split(',')[0]) : ''}</span></span>
      ${tags ? `<span class="xtags">${tags}</span>` : ''}
      ${o.cap ? `<span class="xcap ${left > 0 ? '' : 'full'}"><span class="xtr"><i style="width:${pct}%"></i></span>${left > 0 ? `${left} of ${o.cap} spots left` : 'Full, join the waitlist'}</span>` : ''}</div></a>`;
  }
  // Groups upcoming opportunities as This week, Next week, then by month.
  function weekGroups(opps) {
    const t = d8(S.meta.today); const mon = new Date(t); mon.setDate(t.getDate() - ((t.getDay() + 6) % 7));
    const nextMon = new Date(mon); nextMon.setDate(mon.getDate() + 7); const after = new Date(mon); after.setDate(mon.getDate() + 14);
    const label = o => { const d = d8(o.next_date || o.first_date); return d < nextMon ? 'This week' : d < after ? 'Next week' : (d.getMonth() === t.getMonth() && d.getFullYear() === t.getFullYear() ? 'Later this month' : d.toLocaleDateString('en-US', { month: 'long', year: d.getFullYear() === t.getFullYear() ? undefined : 'numeric' })); };
    const out = [];
    for (const o of opps) { const l = label(o); if (!out.length || out[out.length - 1][0] !== l) out.push([l, []]); out[out.length - 1][1].push(o); }
    return out;
  }
  async function vVolunteer() {
    const all = sessionStorage.getItem('cc_all') === '1';
    const r = await get('/opps' + (all ? '?market=all' : ''));
    const opps = r.opps.slice().sort((a, b) => String(a.next_date || a.first_date).localeCompare(String(b.next_date || b.first_date)));
    const list = q => {
      const f = q ? opps.filter(o => [o.title, o.nonprofit, o.location, o.address].join(' ').toLowerCase().includes(q)) : opps;
      if (!f.length) return `<div class="empty panel">${q ? 'Nothing matches that search. Try a nonprofit name or a city.' : 'No upcoming opportunities right now. Check back soon.'}</div>`;
      return weekGroups(f).map(([l, os]) => `<div class="xgrp">${l}</div><div class="xtks">${os.map(oppCard).join('')}</div>`).join('');
    };
    main.innerHTML = band(`<h1>Volunteer</h1><label class="xsrch">${I.search}<input type="search" id="oq" placeholder="Search nonprofits or events" aria-label="Search nonprofits or events" autocomplete="off"></label>`)
      + `<div class="xseg" role="group" aria-label="Which markets"><button aria-pressed="${!all}" data-all="0">${esc(S.me.market)}</button><button aria-pressed="${all}" data-all="1">All markets</button></div>
      <div class="xsec" id="olist">${list('')}</div>`;
    main.querySelectorAll('[data-all]').forEach(b => b.addEventListener('click', () => { sessionStorage.setItem('cc_all', b.dataset.all); vVolunteer(); }));
    $('#oq').addEventListener('input', e => { $('#olist').innerHTML = list(e.target.value.trim().toLowerCase()); });
  }

  async function vOpp(id) {
    const d = await get('/opps/' + id);
    const { opp: o, shifts, going } = d;
    const open = shifts.filter(s => !s.my_signup && !s.my_wait);
    const anyOpen = open.some(s => s.filled < s.capacity);
    const maxG = o.max_guests || 0;
    const vg = (S.vg && S.vg.opp === id) ? S.vg.list : [];
    S.vg = { opp: id, list: vg };
    // Saved guests (public/mods/guests.js): tap someone brought before; a look-alike name asks "Did you mean ...?"
    const GS = window.CC_GUESTS;
    if (GS && maxG) await GS.load();
    const gOpts = { sizes: !!o.collect_shirts, ages: ((d.requirements && d.requirements.age_groups) || []).map(x => x.label) };
    const guestRows = () => (GS ? GS.chips(vg, vg.length < maxG) : '') + vg.map((g, i) => `<div class="vgrow">${GS ? GS.nameHtml(g, i) : `<input class="input" data-vgn="${i}" value="${esc(g.name)}" placeholder="Guest ${i + 1} full name" aria-label="Guest ${i + 1} full name" maxlength="80">`}${o.collect_shirts ? `<select class="input" data-vgs="${i}" aria-label="Guest ${i + 1} shirt size" style="width:auto"><option value="">Shirt size</option>${guestSizeOpts(g.size)}</select>${GS ? GS.sizeAsk(g) : ''}` : ''}${MODS().map(m => (m.guestFields ? m.guestFields(d, g, i) : '')).join('')}<button type="button" class="btn sm ghost" data-vgrm="${i}" aria-label="Remove guest ${i + 1}">${I.x || '✕'}</button></div>`).join('')
      + (vg.length < maxG ? `<button type="button" class="btn sm ghost" id="vgAdd" style="align-self:flex-start">${I.plus} ${GS && GS.list && GS.list.length ? 'Add someone new' : 'Add a guest'}</button>` : `<small class="muted">Up to ${maxG} guest${maxG > 1 ? 's' : ''} for this one.</small>`);
    // Guests can be kids: youth sizes first, then adult sizes (youth sizes are never offered to employees).
    const gsz = S.meta.guestSizes || S.meta.sizes;
    const guestSizeOpts = cur => `<optgroup label="Youth">${gsz.filter(z => /^Youth/.test(z)).map(z => `<option ${cur === z ? 'selected' : ''}>${z}</option>`).join('')}</optgroup><optgroup label="Adult">${gsz.filter(z => !/^Youth/.test(z)).map(z => `<option ${cur === z ? 'selected' : ''}>${z}</option>`).join('')}</optgroup>`;
    // Your shirt size: the one you picked last time is filled in, with "Same size?" so you can confirm or change it.
    const mySize = S.me.shirt_size && S.meta.sizes.includes(S.me.shirt_size) ? S.me.shirt_size : '';
    const sizeField = () => `<div class="field"><label for="sz">Your shirt size</label>${mySize ? `<div class="szq" id="szq"><span>Same size as last time: <b>${esc(mySize)}</b>?</span><button type="button" class="btn sm red" id="szYes" aria-pressed="true">Yes, ${esc(mySize)}</button><button type="button" class="btn sm ghost" id="szChg">No, change it</button></div>` : ''}
        <select class="input" id="sz" name="shirt_size" required ${mySize ? 'hidden' : ''}><option value="">Pick a size</option>${S.meta.sizes.map(z => `<option ${mySize === z ? 'selected' : ''}>${z}</option>`).join('')}</select>${mySize ? '' : '<small class="muted">We\'ll remember it for next time.</small>'}</div>`;
    const guestNote = g => g && g.length ? `<br><small class="sub">With ${g.map(x => esc(x.name)).join(', ')}</small>` : '';
    main.innerHTML = `<a class="back" href="#/volunteer">${I.left}All opportunities</a>
      <div class="detail"><div class="panel">
        <div class="eyebrow">${esc(o.nonprofit || 'Community National Bank')}</div><h1>${esc(o.title)}</h1>
        ${o.otype === 'social' ? `<span class="pill">${OT[o.otype]}</span>` : ''}
        <dl class="facts"><dt>${I.pin}Where</dt><dd><b>${esc(o.location)}</b>${o.address ? '<br>' + esc(o.address) : ''}</dd><dt>${I.org}Market</dt><dd>${esc(o.market)}</dd></dl>
        <p class="desc">${esc(o.description).replace(/\n/g, '<br>')}</p>
        ${going.length ? `<div><h2>Who's Going</h2><p class="muted">${going.map(g => esc(g.first_name + ' ' + g.li + '.')).join(', ')}</p></div>` : ''}
      </div>
      <form class="panel" id="sf"><h2>Pick Your Shifts</h2>
        ${shifts.map(s => `<label class="shift ${s.my_signup ? 'mine' : ''} ${!s.my_signup && s.filled >= s.capacity ? 'full' : ''}">
          ${s.my_signup || s.my_wait ? '' : `<input type="checkbox" name="shift" value="${s.id}">`}
          <span class="t"><b>${fmtDate(s.date)}</b>, ${fmtT(s.start)} – ${fmtT(s.end)}${s.label ? `<br><small class="sub">${esc(s.label)}</small>` : ''}${s.my_signup ? guestNote(s.my_guests) : ''}</span>
          <span class="cap">${s.my_signup ? `<button type="button" class="btn sm ghost" data-cancel="${s.my_signup}">Cancel</button>`
            : s.my_wait ? `<span class="pill warn">#${s.my_place} on waitlist</span> <button type="button" class="btn sm ghost" data-leave="${s.my_wait}">Leave</button>`
            : s.filled >= s.capacity ? `Full · join waitlist${s.waiting ? ` (${s.waiting} waiting)` : ''}` : `${s.capacity - s.filled} of ${s.capacity} open`}</span></label>`).join('')}
        ${shifts.some(s => !s.my_signup && !s.my_wait && s.filled >= s.capacity) ? '<small class="muted">Full shifts have a waitlist. If a spot opens, the next person in line moves up automatically and sees it in My activity.</small>' : ''}
        ${o.collect_shirts && open.length ? sizeField() : ''}
        ${maxG && open.length ? `<div class="field"><span class="flabel">Bringing anyone? <span class="muted" style="font-weight:500">(family or friends, not employees)</span></span><div class="vglist" id="vgl">${guestRows()}</div>
          <small class="muted">Guests join you on every shift you pick and take a spot each.${o.collect_shirts ? ' Each guest needs a shirt size.' : ''} Guests don't earn points. Anyone under 18 needs a parent or guardian with them.</small></div>` : ''}
        <p class="err" id="se" hidden></p>
        ${open.length ? `<button class="btn red" type="submit">${anyOpen ? 'Sign me up' : 'Join the waitlist'}</button>` : '<p class="muted">You\'re on every shift here.</p>'}
      </form></div>`;
    const f = $('#sf');
    f.addEventListener('submit', async e => {
      e.preventDefault();
      const ids = [...f.querySelectorAll('input[name=shift]:checked')].map(x => Number(x.value));
      if (!ids.length) return showErr($('#se'), new Error('Pick at least one shift.'));
      try {
        const body = { shiftIds: ids, shirt_size: f.shirt_size ? f.shirt_size.value : undefined, guests: GS ? GS.clean(vg) : vg };
        MODS().forEach(m => m.signupBody && Object.assign(body, m.signupBody(f, d)));
        const r = await api('POST', `/opps/${id}/signup`, body);
        S.vg = null;
        if (body.shirt_size && body.shirt_size !== S.me.shirt_size) S.me.shirt_size = body.shirt_size;
        const w = (r.waitlisted || []).length, a = (r.added || []).length;
        if (GS && vg.length) await GS.load(true);
        // Confirmation that flashes on screen, with Add to calendar (public/mods/selfcheck.js).
        if (window.CC_CONFIRM) window.CC_CONFIRM.signup({ title: o.title, shifts: r.added || [], waitlisted: w });
        else toast(a && w ? `Signed up for ${a} shift${a > 1 ? 's' : ''} and waitlisted for ${w}.` : w ? "You're on the waitlist. We'll move you up if a spot opens." : "You're signed up. Thank you!");
        vOpp(id);
      } catch (err) { if (GS && GS.showConflict(err, () => vg, () => { $('#vgl').innerHTML = guestRows(); })) $('#vgl').scrollIntoView({ block: 'center' }); showErr($('#se'), err); }
    });
    if ($('#szChg')) $('#szChg').addEventListener('click', () => { $('#szq').hidden = true; const z = $('#sz'); z.hidden = false; z.focus(); });
    const vgl = $('#vgl');
    if (vgl) {
      vgl.addEventListener('input', e => { const t = e.target; if (t.dataset.vgn) vg[t.dataset.vgn].name = t.value; });
      vgl.addEventListener('change', e => {
        const t = e.target; if (t.dataset.vgs) { const g = vg[t.dataset.vgs]; g.size = t.value; if (g._lastSize) vgl.innerHTML = guestRows(); }
        // Extra guest fields from feature modules: data-vgx="key|index" (checkboxes save true/false).
        if (t.dataset.vgx) { const [k, i] = t.dataset.vgx.split('|'); vg[i][k] = t.type === 'checkbox' ? t.checked : t.value; if (t.dataset.vgredraw) vgl.innerHTML = guestRows(); }
      });
      vgl.addEventListener('click', e => {
        const rm = e.target.closest('[data-vgrm]');
        if (rm) { vg.splice(Number(rm.dataset.vgrm), 1); vgl.innerHTML = guestRows(); return; }
        if (e.target.closest('#vgAdd')) { vg.push({ name: '', size: '' }); vgl.innerHTML = guestRows(); const ins = vgl.querySelectorAll('[data-vgn],[data-gn]'); if (ins.length) ins[ins.length - 1].focus(); }
      });
      if (GS) GS.wire(vgl, { rows: () => vg, redraw: () => { vgl.innerHTML = guestRows(); }, add: () => (vg.length < maxG ? (vg.push({ name: '', size: '' }), vg[vg.length - 1]) : null), opts: gOpts });
    }
    // Feature modules add their parts to this page (what to wear, teams...).
    MODS().forEach(m => { if (m.oppView) { try { m.oppView({ d, form: f, refresh: () => vOpp(id) }); } catch (err) { console.error(err); } } });
    f.querySelectorAll('[data-cancel]').forEach(b => b.addEventListener('click', async () => {
      if (!await ask('Cancel this shift? Any guests you added are canceled with you.')) return;
      try { await api('DELETE', '/signups/' + b.dataset.cancel); toast('Shift canceled.'); vOpp(id); } catch (err) { toast(err.message); }
    }));
    f.querySelectorAll('[data-leave]').forEach(b => b.addEventListener('click', async () => {
      try { await api('DELETE', '/waitlist/' + b.dataset.leave); toast('Removed from the waitlist.'); vOpp(id); } catch (err) { toast(err.message); }
    }));
  }

  const TREND = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 17l6-6 4 4 8-8"/><path d="M15 7h6v6"/></svg>';
  // My Activity hero: pick a year with hours, see its months, and how it compares (Eddie, Dec 13 2026).
  // The math lives in activity-compare.js (tested on the server side too).
  async function vActivity() {
    const { upcoming, hours, waiting = [], byDay: recorded = {}, estDay = {}, estimates = [], pointsByYear = {}, today = S.meta.today } = await get('/activity');
    const C = window.ActCmp;
    // Estimated hours (admin adjustment for a stretch with no records) count in this year view only, with a note.
    const byDay = { ...recorded };
    for (const [d, m] of Object.entries(estDay)) byDay[d] = (byDay[d] || 0) + Number(m || 0);
    const years = C.years(byDay, today);
    if (!years.includes(S.actYear)) S.actYear = years[0];
    const sm = C.summary(byDay, today, S.actYear);
    const year = sm.year;
    const estHere = estimates.filter(e => Number(e.from.slice(0, 4)) === year);
    const estNote = estHere.length ? `<p class="xnote" style="margin:0 0 4px">${year} includes ${estHere.map(e => `${hrs(e.minutes)} estimated hours (${esc(e.label)})`).join('; ')}. Estimates don't earn points and aren't in reports or your résumé.</p>` : '';
    const ok = hours.filter(h => h.status === 'approved' && !h.board);
    const months = sm.months.map(m => m / 60), prev = sm.prevMonths ? sm.prevMonths.map(m => m / 60) : null;
    const peak = Math.max(1, ...months, ...(prev || []));
    const px = v => (v ? Math.max(4, v / peak * 64) : 2);
    const thisMo = sm.current ? Number(today.slice(5, 7)) - 1 : -1;
    const pts = Number(pointsByYear[year] || 0);
    const yearBar = years.length > 1 ? `<div class="xyears" role="group" aria-label="Show a year">${years.map(y => `<button type="button" data-yr="${y}" aria-pressed="${y === year}">${y}</button>`).join('')}</div>` : '';
    const cards = sm.cards.map(c => `<${c.link ? `a href="${c.link}"` : 'div'} class="xcmpc ${c.tone}"><small>${c.tone === 'up' ? TREND : ''}${esc(c.label)}</small><b>${esc(c.big)}</b><span>${esc(c.sub)}</span></${c.link ? 'a' : 'div'}>`).join('');
    const items = [...upcoming.map(u => ({ ...u, k: 'up' })), ...waiting.map(w => ({ ...w, k: 'wait' }))].sort((a, b) => String(a.date + a.start).localeCompare(String(b.date + b.start)));
    const LIMIT = 8;
    const hrow = h => `<div><span class="xtx"><b>${esc(h.what || 'Volunteering')}${h.board ? ' <span class="xchip ro" style="margin-left:4px">Board</span>' : ''}</b><small>${fmtDate(h.date, { month: 'short', day: 'numeric', year: 'numeric' })}, ${hrs(h.minutes)} hrs${h.photos ? ` · ${h.photos} photo${h.photos > 1 ? 's' : ''}` : ''}${h.decision_note ? ' · ' + esc(h.decision_note) : ''}</small></span>
      ${h.status === 'approved' ? '<span class="xchip n">Approved</span>' : h.status === 'pending' ? `<span class="xchip">${I.clock}In review</span>` : '<span class="xchip ro">Not approved</span>'}</div>`;
    main.innerHTML = band(`<div class="xacthd"><h1>My Activity</h1>${yearBar}</div>
        <div class="xtally" style="margin-top:8px"><strong style="font-size:3.4rem">${hrs(sm.total)}</strong><span>approved hours in ${year}</span></div>
        <a class="xptsln" href="#/points">${I.star}<b>${n2(pts)}</b> points in ${year}${chev()}</a>
        <div class="xbars xbars2" role="img" aria-label="Approved hours by month in ${year}${prev ? ', with ' + (year - 1) + ' for comparison' : ''}">${months.map((m, i) => `<div class="${i === thisMo ? 'now' : ''}"><em>${prev && prev[i] ? `<u style="height:${px(prev[i])}px"></u>` : ''}<i class="${m ? '' : 'z'}" style="height:${px(m)}px"></i></em><span>${'JFMAMJJASOND'[i]}</span></div>`).join('')}</div>
        ${prev ? `<p class="xlegend"><span class="a"></span>${year}<span class="b"></span>${year - 1}</p>` : ''}`)
      + (cards ? `<section class="xcmp" aria-label="How ${year} compares">${cards}</section>` : '')
      + `<div class="xacts"><a class="btn red" href="#/log">${I.plus}Log hours</a><a class="btn xout" href="#/resume">${I.doc}Volunteer résumé</a></div>
      ${estNote}${hours.some(h => h.board) ? `<p class="xnote" style="margin:0 0 4px">Board hours are tracked on their own and aren't in the volunteer total above.</p>` : ''}
      <section class="xsec"><div class="xsh"><h2>Coming Up</h2></div>
        ${items.length ? `<div class="xtl">${items.map(u => `<div class="xit"><b><a href="#/opp/${u.opp_id}">${esc(u.title)}</a></b>
          <span class="xmeta">${I.cal}${fmtDate(u.date)}, ${fmtT(u.start)} to ${fmtT(u.end)}</span><span class="xmeta">${I.pin}${esc(u.location)}</span>
          ${u.k === 'up' && (u.shirt_size || (u.guests && u.guests.length)) ? `<small class="muted">${u.shirt_size ? 'Shirt ' + esc(u.shirt_size) : ''}${u.shirt_size && u.guests && u.guests.length ? ', ' : ''}${u.guests && u.guests.length ? 'with ' + u.guests.map(g => esc(g.name)).join(', ') : ''}</small>` : ''}
          <div class="xrow">${u.k === 'up' ? `<span class="xchip n">${I.check}${u.from_waitlist ? "You're in, moved up from the waitlist" : 'Signed up'}</span><button class="btn sm ghost" data-cancel="${u.signup_id}">Cancel</button>`
            : `<span class="xchip ro">Waitlist, #${u.place} in line</span><button class="btn sm ghost" data-leave="${u.wait_id}">Leave</button>`}</div></div>`).join('')}</div>
          ${waiting.length ? '<p class="xnote">Waitlists are first come, first served. If a spot opens, you move up automatically.</p>' : ''}`
        : `<div class="xlist"><a href="#/volunteer">${ic('heart')}<span class="xtx"><b>Nothing on your calendar yet</b><small>Find a way to help in your market</small></span>${chev()}</a></div>`}</section>
      <section class="xsec"><div class="xsh"><h2>Recent Hours</h2></div>
        ${hours.length ? `<div class="xlist" id="hlist">${hours.slice(0, LIMIT).map(hrow).join('')}</div>${hours.length > LIMIT ? `<button class="btn ghost" id="hall">Show all ${hours.length}</button>` : ''}
          <p class="xnote">${hrs(ok.reduce((a, h) => a + h.minutes, 0))} approved hours all time.</p>`
        : `<div class="xlist"><a href="#/log">${ic('plus')}<span class="xtx"><b>No hours yet</b><small>Volunteered on your own? Log it for credit.</small></span>${chev()}</a></div>`}</section>`;
    if ($('#hall')) $('#hall').addEventListener('click', e => { $('#hlist').innerHTML = hours.map(hrow).join(''); e.currentTarget.remove(); });
    main.querySelectorAll('[data-yr]').forEach(b => b.addEventListener('click', () => { S.actYear = Number(b.dataset.yr); vActivity(); }));
    main.querySelectorAll('[data-cancel]').forEach(b => b.addEventListener('click', async () => {
      if (!await ask('Cancel this shift?')) return;
      try { await api('DELETE', '/signups/' + b.dataset.cancel); toast('Shift canceled.'); vActivity(); } catch (err) { toast(err.message); }
    }));
    main.querySelectorAll('[data-leave]').forEach(b => b.addEventListener('click', async () => {
      try { await api('DELETE', '/waitlist/' + b.dataset.leave); toast('Removed from the waitlist.'); vActivity(); } catch (err) { toast(err.message); }
    }));
  }

  // Outside volunteering needs at least one photo of the employee at the event (Eddie, Dec 13 2026).
  // Board service is logged on its own page and needs no photo.
  async function vLog() {
    const { seats } = await get('/my-boards').catch(() => ({ seats: [] }));
    const shots = []; // { full, thumb, url }
    main.innerHTML = `<a class="back" href="#/activity">${I.left}My activity</a>
      ${seats.length ? `<div class="xseg" role="tablist"><a role="tab" aria-selected="true" href="#/log">Volunteering</a><a role="tab" aria-selected="false" href="#/log/board">Board service</a></div>` : ''}
      <form class="panel" id="hf" style="max-width:640px"><h1>Log Volunteering</h1>
      <p class="muted" style="margin:0">For volunteering you did on your own. Add a photo of you at the event (or tell us why there isn't one); a coordinator reviews it before it counts.</p>
      <div class="formgrid">
        <div class="field"><label for="hd">Date</label><input class="input" type="date" id="hd" name="date" min="${(Number(S.meta.today.slice(0, 4)) - 1) + S.meta.today.slice(4)}" max="${S.meta.today}" required><small>Within the last 12 months.</small></div>
        <div class="field"><label for="hh">Hours</label><input class="input" type="number" id="hh" name="hours" min="0.25" max="12" step="0.25" required></div>
        <div class="field span"><label for="ho">Organization</label><input class="input" id="ho" name="org_name" maxlength="120" required></div>
        <div class="field span"><label for="ht">What you did</label><textarea class="input" id="ht" name="details" maxlength="1000" required></textarea></div>
      </div>
      <fieldset class="hphotos"><legend>Photo of you at the event <span class="req">Required</span></legend>
        <small class="muted">At least 1, up to 4. A selfie at the event or a photo a teammate took works. Only you and the coordinators who approve hours see these.</small>
        <div class="hpgrid" id="hpgrid"></div>
        <label class="btn ghost hpadd" id="hpadd">${I.camera || ''}Add a photo<input type="file" id="hpin" accept="image/*" multiple hidden></label>
        <label class="toggle" id="npT"><input type="checkbox" id="npC"><span class="sw"></span><small>I don't have a photo from this event</small></label>
        <div class="field" id="npF" hidden><label for="npR">Why is there no photo?</label><textarea class="input" id="npR" name="no_photo_reason" maxlength="500" rows="2" placeholder="My phone died, and the organizer didn't allow photos at the shelter."></textarea><small>Required without a photo. The coordinator reviewing your hours sees this.</small></div>
      </fieldset>
      ${seats.length ? `<p class="xnote" style="margin:0">Logging a board meeting? Use <a href="#/log/board">Board service</a> instead. No photo needed.</p>` : ''}
      <fieldset class="craq"><legend>CRA questions</legend><small class="muted">Answer what you know. Compliance confirms what counts for CRA.</small>
        <label class="toggle"><input type="checkbox" name="cra_lmi" ><span class="sw"></span><small>It mainly served low- to moderate-income people or neighborhoods</small></label>
        <label class="toggle"><input type="checkbox" name="cra_finance" ><span class="sw"></span><small>It used financial knowledge (budgeting, banking, lending, a finance or treasurer role)</small></label></fieldset>
      <p class="err" id="he" hidden></p>
      <div class="btnrow"><button class="btn red" type="submit">Submit for approval</button><a class="btn ghost" href="#/activity">Cancel</a></div></form>`;
    const paint = () => {
      $('#hpgrid').innerHTML = shots.map((x, i) => `<div class="hp"><img src="${x.url}" alt="Photo ${i + 1}"><button type="button" class="iconbtn" data-rm="${i}" aria-label="Remove photo ${i + 1}">${I.x}</button></div>`).join('');
      $('#hpadd').hidden = shots.length >= 4;
      $('#npT').hidden = shots.length > 0;
      if (shots.length) { $('#npC').checked = false; $('#npF').hidden = true; }
    };
    $('#npC').addEventListener('change', e => { $('#npF').hidden = !e.target.checked; $('#npR').required = e.target.checked; if (e.target.checked) $('#npR').focus(); });
    $('#hpgrid').addEventListener('click', e => { const b = e.target.closest('[data-rm]'); if (b) { shots.splice(Number(b.dataset.rm), 1); paint(); } });
    $('#hpin').addEventListener('change', async e => {
      const files = [...e.target.files].slice(0, 4 - shots.length);
      e.target.value = '';
      for (const f of files) {
        try {
          const img = await decode(f);
          const full = await toJpeg(img, 1280, 0.8), th = await toJpeg(img, 360, 0.75);
          const thumb = await fileB64(th.blob);
          shots.push({ full: await fileB64(full.blob), thumb, url: 'data:image/jpeg;base64,' + thumb });
        } catch (err) { toast("That photo couldn't be read. Try a different one."); }
      }
      paint();
    });
    paint();
    $('#hf').addEventListener('submit', async e => {
      e.preventDefault();
      const f = e.target;
      const why = $('#npC').checked ? $('#npR').value.trim() : '';
      if (!shots.length && !why) return showErr($('#he'), new Error('Add at least one photo of you at the event, or tell us why there is no photo.'));
      const btn = f.querySelector('button[type=submit]'); btn.disabled = true;
      try {
        await api('POST', '/hours', { ...formData(f), no_photo_reason: shots.length ? undefined : why, cra_lmi: f.cra_lmi.checked, cra_finance: f.cra_finance.checked, photos: shots.map(x => ({ full: x.full, thumb: x.thumb })) });
        toast('Sent for approval.'); go('#/activity');
      } catch (err) { showErr($('#he'), err); btn.disabled = false; }
    });
  }

  // Board members log hours against their board every time: pick the board, date and hours. No photo.
  async function vLogBoard(seatId) {
    const { seats } = await get('/my-boards');
    if (!seats.length) {
      main.innerHTML = `<a class="back" href="#/boards">${I.left}Board Service</a><div class="panel" style="max-width:640px"><h1>Board Service</h1>
        <p style="margin:0">You're not listed on a board yet. Add your board seat on Board Service; once a coordinator approves it, you can log board hours here.</p>
        <a class="btn red" href="#/boards">Add a board seat</a></div>`;
      return;
    }
    const pick = Number(seatId) || (seats.length === 1 ? seats[0].id : null);
    main.innerHTML = `<a class="back" href="#/boards">${I.left}Board Service</a>
      <div class="xseg" role="tablist"><a role="tab" aria-selected="false" href="#/log">Volunteering</a><a role="tab" aria-selected="true" href="#/log/board">Board service</a></div>
      <form class="panel" id="bhf" style="max-width:640px"><h1>Log Board Hours</h1>
      <p class="muted" style="margin:0">Board meetings, committee work and other service for a board you're on. No photo needed. A coordinator confirms it before it counts.</p>
      <fieldset class="bpick"><legend class="flabel">Which board?</legend>
        ${seats.map(x => `<label class="bopt"><input type="radio" name="board_seat_id" value="${x.id}" ${x.id === pick ? 'checked' : ''} required><span><b>${esc(x.org_name)}</b><small>${esc(x.title)} · ${n1(x.hours_ytd || 0)} hrs this year${x.last_logged ? ` · last logged ${fmtDate(x.last_logged, { month: 'short', day: 'numeric' })}` : ''}</small></span></label>`).join('')}
      </fieldset>
      <div class="formgrid">
        <div class="field"><label for="bhd">Date</label><input class="input" type="date" id="bhd" name="date" value="${S.meta.today}" min="${(Number(S.meta.today.slice(0, 4)) - 1) + S.meta.today.slice(4)}" max="${S.meta.today}" required></div>
        <div class="field"><label for="bhh">Hours</label><input class="input" type="number" id="bhh" name="hours" min="0.25" max="12" step="0.25" required></div>
        <div class="field span"><label for="bht">What it was for (optional)</label><input class="input" id="bht" name="details" maxlength="300" placeholder="Monthly board meeting"></div>
      </div>
      <p class="err" id="bhe" hidden></p>
      <div class="btnrow"><button class="btn red" type="submit">Log board hours</button><a class="btn ghost" href="#/boards">Cancel</a></div></form>`;
    $('#bhf').addEventListener('submit', async e => {
      e.preventDefault();
      try { await api('POST', '/board-hours', formData(e.target)); toast('Board hours logged. A coordinator will confirm them.'); go('#/boards'); } catch (err) { showErr($('#bhe'), err); }
    });
  }

  async function vProfile() {
    const { user: p } = await get('/me');
    main.innerHTML = `<h1>${esc(p.first_name + ' ' + p.last_name)}</h1>
      <div class="detail even"><div class="panel"><h2>About You</h2>
        <dl class="facts"><dt>${I.org}Market</dt><dd>${esc(p.market)}</dd><dt>${I.pin}Branch</dt><dd>${esc(p.branch || '—')}</dd>${p.floor ? `<dt>${I.pin}Floor</dt><dd>${esc(floorLabel(p.floor))}</dd>` : ''}<dt>${I.people}Department</dt><dd>${esc(p.department || '—')}</dd>
        <dt>${I.star}Title</dt><dd>${esc(p.title || '—')}</dd><dt>${I.user}Manager</dt><dd>${esc(p.manager || p.manager_name || '—')}</dd>
        <dt>${I.list}Employee #</dt><dd>${esc(p.emp_no)}</dd>
        <dt>${I.user}Username</dt><dd>${esc(p.username)}</dd>${p.roles.length ? `<dt>${I.star}Roles</dt><dd>${p.roles.map(r => ROLE[r]).join(', ')}</dd>` : ''}</dl>
        ${S.checkin && S.checkin.pending ? `<div class="note"><span class="pill warn">Waiting for review</span> You asked for a change on ${new Date(S.checkin.pending.created_at).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}. An admin will update your profile once it's approved.</div>`
          : '<button class="btn ghost sm" id="fixInfo" type="button">Something wrong? Request a change</button>'}
        ${p.mfa ? `<div class="note">${p.mfa.pending ? `<b>Two-step sign-in:</b> not finished, so your admin tools are off. <a href="#/2step">Finish now</a>` : `<b>Two-step sign-in is on.</b> <button class="btn ghost sm" type="button" id="newRc">New recovery codes</button>`}</div>` : ''}
        <div class="btnrow"><a class="btn ghost" href="#/resume">Volunteer résumé</a><a class="btn ghost" href="#/password">Change password</a><button class="btn ghost" id="so">Sign out</button></div></div>
      <form class="panel" id="prf"><h2>How We Reach You</h2>
        <p class="muted" style="margin:0">CNB reaches everyone by text and email about events you signed up for and program news, never work. Messages go out 8 AM to 5 PM on weekdays; the only exception is a day-of update from an event you're at.</p>
        <div class="field"><label for="pp">Mobile number</label><input class="input" id="pp" name="phone" type="tel" value="${esc(p.phone || '')}" autocomplete="tel"><small>Only admins see it. Never shown to coworkers.</small></div>
        <div class="note"><b>Texts</b> ${p.text_consent_at ? 'are on, like they are for everyone.' : p.phone ? 'are off because this number replied STOP. Text START to the CNB number to turn them back on.' : 'go to the mobile number above.'} Message and data rates may apply. Reply HELP for help or STOP to stop texts; the Community Connection team is told so someone can follow up.</div>
        <div class="note"><b>Email</b> goes to your CNB work email from the Culture Committee (culture@cnbtx.com). These are bank work emails, so they're always on.</div>
        <div class="field"><label>App notifications on this device</label><div class="btnrow" id="pushRow"><span class="muted">Checking…</span></div></div>
        ${p.personal_email ? `<div class="field"><label>Personal email</label><p style="margin:0">${esc(p.personal_email)} <button class="btn ghost sm" type="button" id="rmPe">Remove</button></p><small>We no longer collect personal email. You can remove the one on file.</small></div>` : ''}
        <div class="field"><label for="ps">Shirt size</label><select class="input" id="ps" name="shirt_size"><option value="">Not set</option>${S.meta.sizes.map(z => `<option ${p.shirt_size === z ? 'selected' : ''}>${z}</option>`).join('')}</select></div>
        <p class="err" id="pre" hidden></p>
        <button class="btn red" type="submit">Save</button></form></div>
      <a class="mrow" href="#/boards">${ic('org')}<span class="grow"><b>Board Service</b><small>Nonprofit boards and committees you serve on, and your board hours</small></span>${I.right}</a>`;
    pushRow();
    $('#so').addEventListener('click', signOut);
    if ($('#fixInfo')) $('#fixInfo').addEventListener('click', () => checkinModal(true));
    if ($('#rmPe')) $('#rmPe').addEventListener('click', async () => { try { await api('PATCH', '/me', { personal_email: '' }); S.me = null; toast('Removed.'); route(); } catch (err) { toast(err.message); } });
    if ($('#newRc')) $('#newRc').addEventListener('click', async () => {
      const code = await askCode(); if (!code) return;
      try { const r = await api('POST', '/mfa/recovery-codes', { code }); showRecovery(r.recoveryCodes, false); } catch (err) { toast(err.message); }
    });
    $('#prf').addEventListener('submit', async e => {
      e.preventDefault();
      const f = e.target;
      try {
        await api('PATCH', '/me', { phone: f.phone.value, shirt_size: f.shirt_size.value });
        S.me = null; toast('Saved.'); route();
      } catch (err) { showErr($('#pre'), err); }
    });
  }

  // ================= board seats =================
  // Employees list boards and committees they serve on; a coordinator reviews each one for CRA reporting.
  async function boardSeats(edit) {
    const box = $('#seats'); if (!box) return;
    const { rows } = await get('/board-seats');
    const ST = { pending: '<span class="pill warn">Waiting for review</span>', approved: '<span class="pill ok">Approved</span>', rejected: '<span class="pill">Declined</span>' };
    const when = x => `${fmtDate(x.start_date, { month: 'short', year: 'numeric' })} – ${x.is_current ? 'present' : fmtDate(x.end_date, { month: 'short', year: 'numeric' })}`;
    const form = x => `<form class="seatform" id="bsf"><div class="formgrid">
        <div class="field"><label for="bo">Organization</label><input class="input" id="bo" name="org_name" maxlength="120" value="${esc(x.org_name || '')}" required></div>
        <div class="field"><label for="bt">Your title</label><input class="input" id="bt" name="title" maxlength="80" placeholder="Treasurer, board member…" value="${esc(x.title || '')}" required></div>
        <div class="field"><label for="bsd">Start date</label><input class="input" type="date" id="bsd" name="start_date" max="${S.meta.today}" value="${esc(x.start_date || '')}" required></div>
        <div class="field" id="bef"><label for="bed">End date</label><input class="input" type="date" id="bed" name="end_date" value="${esc(x.end_date || '')}"></div>
        <div class="field span"><label for="bde">What you do there</label><textarea class="input" id="bde" name="description" maxlength="1000" required>${esc(x.description || '')}</textarea></div></div>
      <label class="toggle"><input type="checkbox" name="is_current" ${x.is_current !== false ? 'checked' : ''}><span class="sw"></span><small>I still serve on this board</small></label>
      <fieldset class="craq"><legend>CRA questions</legend><small class="muted">Answer what you know. Compliance confirms what counts for CRA.</small>
        <label class="toggle"><input type="checkbox" name="cra_lmi" ${x.cra_lmi ? 'checked' : ''}><span class="sw"></span><small>It mainly served low- to moderate-income people or neighborhoods</small></label>
        <label class="toggle"><input type="checkbox" name="cra_finance" ${x.cra_finance ? 'checked' : ''}><span class="sw"></span><small>It used financial knowledge (budgeting, banking, lending, a finance or treasurer role)</small></label></fieldset>
      <p class="err" id="bse" hidden></p>
      <div class="btnrow"><button class="btn red" type="submit">${x.id ? 'Save and send for review' : 'Send for review'}</button><button class="btn ghost" type="button" id="bsc">Cancel</button></div></form>`;
    box.innerHTML = `<div class="btnrow" style="justify-content:space-between"><h2>Board and Committee Seats</h2>${edit ? '' : '<button class="btn sm ghost" id="bsa" type="button">Add a seat</button>'}</div>
      <p class="muted" style="margin:0">Nonprofit boards, committees and advisory roles you serve on. A coordinator reviews each one; approved seats show on your volunteer résumé and in CRA reports.</p>
      ${edit === 'new' ? form({}) : ''}
      ${rows.some(x => x.status === 'approved' && x.is_current) ? `<div class="note ok"><span class="pill ok">Board member</span> Log your board meetings any time with <b>Log hours</b> below. No photo needed.</div>` : ''}
      ${rows.length ? `<div class="list">${rows.map(x => edit === x.id ? form(x) : `<div class="row"><div class="grow"><h3>${esc(x.title)}, ${esc(x.org_name)}</h3><small class="muted">${when(x)}</small><br>${ST[x.status]}${x.cra_lmi && x.cra_finance ? ' <span class="pill">CRA</span>' : ''}${x.decision_note ? `<br><small class="muted">${esc(x.decision_note)}</small>` : ''}</div>
        ${edit ? '' : `${x.status === 'approved' && x.is_current ? `<a class="btn sm red" href="#/log/board/${x.id}">Log hours</a>` : ''}<button class="btn sm ghost" data-ed="${x.id}" type="button">Edit</button><button class="iconbtn" data-del="${x.id}" type="button" title="Remove">${I.x}</button>`}</div>`).join('')}</div>` : (edit ? '' : '<p class="muted">None added yet. On a nonprofit board? Add it here; once a coordinator approves it, you can log board hours in a couple of taps.</p>')}`;
    const f = $('#bsf');
    if (f) {
      const sync = () => { $('#bef').hidden = f.is_current.checked; f.end_date.required = !f.is_current.checked; };
      f.is_current.addEventListener('change', sync); sync();
      $('#bsc').addEventListener('click', () => boardSeats());
      f.addEventListener('submit', async e => {
        e.preventDefault();
        const body = { org_name: f.org_name.value, title: f.title.value, start_date: f.start_date.value, end_date: f.is_current.checked ? null : f.end_date.value,
          is_current: f.is_current.checked, description: f.description.value, cra_lmi: f.cra_lmi.checked, cra_finance: f.cra_finance.checked };
        try { await api(edit === 'new' ? 'POST' : 'PUT', edit === 'new' ? '/board-seats' : '/board-seats/' + edit, body); toast('Sent for review.'); boardSeats(); } catch (err) { showErr($('#bse'), err); }
      });
      f.org_name.focus();
    }
    if ($('#bsa')) $('#bsa').addEventListener('click', () => boardSeats('new'));
    box.querySelectorAll('[data-ed]').forEach(b => b.addEventListener('click', () => boardSeats(Number(b.dataset.ed))));
    box.querySelectorAll('[data-del]').forEach(b => b.addEventListener('click', async () => {
      if (!await ask('Remove this board seat?')) return;
      try { await api('DELETE', '/board-seats/' + b.dataset.del); toast('Removed.'); boardSeats(); } catch (err) { toast(err.message); }
    }));
  }

  // ================= volunteer résumé =================
  async function vResume() {
    const r = await get('/resume');
    const m = r.me, t = r.totals;
    main.innerHTML = `<div class="noprint"><a class="back" href="#/activity">${I.left}My activity</a></div>
      <article class="panel resume"><div class="btnrow noprint" style="justify-content:flex-end;align-items:center;gap:10px"><small class="muted" style="flex:1;min-width:200px">Your résumé as a one- to two-page PDF on CNB letterhead, with your hours, where you serve, board seats and milestones.</small><a class="btn red" href="/api/resume.pdf" target="_blank" rel="noopener">${I.doc || ''}Open PDF résumé</a><a class="btn ghost" href="/api/resume.pdf?download=1">Download</a><button class="btn ghost" id="rpr" type="button">Print this page</button></div>
        <div class="eyebrow">Volunteer résumé · Community National Bank</div><h1>${esc(m.first_name + ' ' + m.last_name)}</h1>
        <p class="muted" style="margin:0">${[m.title, m.branch, m.market].filter(Boolean).map(esc).join(' · ')}</p>
        <div class="kpis"><div class="kpi"><b>${n1(t.hours)}</b><span>Volunteer hours</span></div><div class="kpi"><b>${t.events}</b><span>Activities</span></div>
          <div class="kpi"><b>${t.orgs}</b><span>Organizations served</span></div><div class="kpi"><b>${money(t.impact)}</b><span>Community impact</span><small>Community hours × $${t.rate}/hr</small></div>${r.guests ? `<div class="kpi"><b>${r.guests.people}</b><span>${r.guests.people === 1 ? 'Guest' : 'Guests'} I Brought</span><small>${n1(r.guests.hours)} volunteer hours from family and friends</small></div>` : ''}</div>
        ${r.seats.length ? `<h2>Board and Committee Service</h2><ul class="rlist">${r.seats.map(x => `<li><b>${esc(x.title)}</b>, ${esc(x.org_name)} <span class="muted">· ${fmtDate(x.start_date, { month: 'short', year: 'numeric' })} – ${x.is_current ? 'present' : fmtDate(x.end_date, { month: 'short', year: 'numeric' })}</span></li>`).join('')}</ul>` : ''}
        ${r.years.length ? `<h2>By Year</h2><div class="tablewrap"><table class="stbl tight"><thead><tr><th>Year</th><th class="num">Hours</th><th class="num">Activities</th></tr></thead><tbody>${r.years.map(y => `<tr><td>${y.year}</td><td class="num">${n1(y.hours)}</td><td class="num">${y.entries}</td></tr>`).join('')}</tbody></table></div>` : ''}
        <h2>Volunteer History</h2>${r.activity.length ? `<div class="tablewrap"><table class="stbl tight"><thead><tr><th>Date</th><th>Activity</th><th>Organization</th><th class="num">Hours</th></tr></thead><tbody>
        ${r.activity.map(a => `<tr><td>${fmtDate(a.date, { month: 'short', day: 'numeric', year: 'numeric' })}</td><td>${esc(a.what || '')}</td><td>${esc(a.org || 'Community National Bank')}</td><td class="num">${n1(a.hours)}</td></tr>`).join('')}</tbody></table></div>`
          : '<p class="muted">No approved hours yet. <a href="#/volunteer">Find a way to help</a>.</p>'}
        <small class="muted">Approved hours as of ${fmtDate(r.today, { month: 'long', day: 'numeric', year: 'numeric' })}.</small></article>`;
    $('#rpr').addEventListener('click', () => window.print());
  }

  // ================= manager picker =================
  // Managers are picked, never typed (Eddie, Dec 13 2026). rows = the manager list (src/managers.js): id, name, title, branch, department, market.
  // Writes the chosen id into a hidden input. opts.everyone: a second list an admin can search (any active person).
  function managerPicker(box, rows, { selected = null, selectedName = '', everyone = null, notListed = false, clearable = false, label = 'Manager', onNotListed = null } = {}) {
    const uid = 'mp' + Math.random().toString(36).slice(2, 7);
    const sub = x => [x.title, x.branch, x.department, x.market].filter(Boolean).join(' · ');
    let pool = rows; let cur = selected ? (rows.concat(everyone || []).find(x => x.id === selected) || { id: selected, name: selectedName }) : null;
    box.classList.add('field', 'mpick');
    box.innerHTML = `<label for="${uid}q">${esc(label)}</label><input type="hidden" name="manager_id">
      <div class="mpsel" hidden><div class="grow"><b data-n></b><small class="muted" data-s></small></div><button class="btn ghost sm" type="button" data-chg>Change</button>${clearable ? '<button class="btn ghost sm" type="button" data-clr>Clear</button>' : ''}</div>
      <div data-find>${rows.length || everyone ? `<input class="input" id="${uid}q" type="search" autocomplete="off" placeholder="Search by name, branch or department" aria-controls="${uid}l">
        <div class="mplist" id="${uid}l" role="listbox" aria-label="${esc(label)} list"></div>`
        : '<p class="muted" style="margin:0">The manager list isn\'t set up yet.</p>'}
        ${everyone ? `<label class="toggle"><input type="checkbox" data-all><span class="sw"></span><small>Search everyone, not just managers</small></label>` : ''}</div>
      ${notListed ? `<label class="toggle"><input type="checkbox" name="manager_not_listed" data-nl ${rows.length ? '' : 'checked'}><span class="sw"></span><small>My manager isn't listed</small></label>` : ''}`;
    const hid = box.querySelector('[name=manager_id]'), sel = box.querySelector('.mpsel'), find = box.querySelector('[data-find]');
    const qi = box.querySelector('input[type=search]'), list = box.querySelector('.mplist'), nl = box.querySelector('[data-nl]');
    const draw = () => {
      if (!list) return;
      const words = qi.value.toLowerCase().split(/\s+/).filter(Boolean);
      const hits = pool.filter(x => words.every(w => (x.name + ' ' + sub(x)).toLowerCase().includes(w)));
      list.innerHTML = hits.slice(0, 8).map(x => `<button type="button" role="option" class="mprow" data-id="${x.id}"><b>${esc(x.name)}</b><small class="muted">${esc(sub(x))}</small></button>`).join('')
        + (hits.length > 8 ? `<small class="muted">${hits.length - 8} more. Keep typing to narrow it down.</small>` : '')
        + (!hits.length ? `<small class="muted">No ${pool === rows ? 'managers' : 'one'} match "${esc(qi.value)}".</small>` : '');
    };
    const show = () => {
      hid.value = cur ? cur.id : '';
      sel.hidden = !cur; find.hidden = !!cur || !!(nl && nl.checked);
      if (cur) { sel.querySelector('[data-n]').textContent = cur.name; sel.querySelector('[data-s]').textContent = sub(cur); }
      if (nl && cur) nl.checked = false;
    };
    if (list) {
      qi.addEventListener('input', draw);
      qi.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); const b = list.querySelector('.mprow'); if (b) b.click(); } });
      list.addEventListener('click', e => {
        const b = e.target.closest('[data-id]'); if (!b) return;
        cur = pool.find(x => x.id === Number(b.dataset.id)); show(); sel.querySelector('[data-chg]').focus();
      });
    }
    sel.querySelector('[data-chg]').addEventListener('click', () => { cur = null; show(); if (qi) { qi.value = ''; draw(); qi.focus(); } });
    if (sel.querySelector('[data-clr]')) sel.querySelector('[data-clr]').addEventListener('click', () => { cur = null; show(); if (qi) { qi.value = ''; draw(); } });
    if (box.querySelector('[data-all]')) box.querySelector('[data-all]').addEventListener('change', e => { pool = e.target.checked ? everyone : rows; draw(); });
    if (nl) nl.addEventListener('change', () => { if (nl.checked) cur = null; show(); if (onNotListed) onNotListed(nl.checked); });
    draw(); show();
    if (nl && onNotListed && nl.checked) onNotListed(true);
    return { value: () => (hid.value ? Number(hid.value) : null) };
  }

  // ================= profile check-in =================
  // Once or twice a year: confirm work details, or send corrections for an admin to approve.
  async function checkinModal(startWithForm) {
    const [{ user: p }, { rows: managers }] = await Promise.all([get('/me'), get('/managers').catch(() => ({ rows: [] }))]);
    const wrap = document.createElement('div');
    wrap.className = 'ccmodal';
    wrap.setAttribute('role', 'dialog'); wrap.setAttribute('aria-modal', 'true'); wrap.setAttribute('aria-labelledby', 'ciT');
    document.body.appendChild(wrap);
    let restore = () => {};
    const close = () => { wrap.remove(); restore(); };
    // Escape closes it for now; it asks again next time they sign in.
    restore = trapFocus(wrap, close);
    const row = (l, v) => `<dt>${l}</dt><dd>${esc(v || '—')}</dd>`;
    const facts = () => {
      wrap.innerHTML = `<div class="ccbox"><div class="eyebrow">Quick check</div><h2 id="ciT">Is Your Info Still Right?</h2>
        <p class="muted" style="margin:0">We ask ${S.checkin && S.checkin.months === 6 ? 'twice a year' : 'once a year'} so events and reports stay accurate.</p>
        <dl class="cifacts">${row('Name', p.first_name + ' ' + p.last_name)}${row('Employee #', p.emp_no)}${row('Market', p.market)}${row('Branch', p.branch)}${row('Department', p.department)}${row('Title', p.title)}${row('Manager', p.manager || p.manager_name)}</dl>
        <button class="btn red" id="ciYes">Yes, it's correct</button><button class="btn ghost" id="ciNo">Something's wrong</button></div>`;
      $('#ciYes').addEventListener('click', async () => {
        try { await api('POST', '/me/confirm'); S.checkin = { ...S.checkin, due: false }; close(); toast('Thanks! You\'re all set.'); } catch (err) { toast(err.message); }
      });
      $('#ciNo').addEventListener('click', form);
      $('#ciYes').focus();
    };
    const form = () => {
      const brs = S.meta.markets.map(m => `<optgroup label="${esc(m.name)}">${S.meta.branches.filter(b => b.market_id === m.id).map(b => `<option value="${b.id}" ${b.id === p.branch_id ? 'selected' : ''}>${esc(b.name)}</option>`).join('')}</optgroup>`).join('');
      wrap.innerHTML = `<form class="ccbox" id="cif"><h2 id="ciT">What Needs to Change?</h2>
        <p class="muted" style="margin:0">Fix what's wrong. Nothing changes until an admin reviews it.</p>
        <div class="field"><label for="ciB">Branch</label><select class="input" id="ciB" name="branch_id"><option value="">Not set</option>${brs}</select></div>
        <div class="field"><label for="ciD">Department</label><select class="input" id="ciD" name="department_id"><option value="">Not set</option>${S.meta.departments.map(d => `<option value="${d.id}" ${d.id === p.department_id ? 'selected' : ''}>${esc(d.name)}</option>`).join('')}</select></div>
        <div class="field"><label for="ciTi">Title</label><input class="input" id="ciTi" name="title" maxlength="80" value="${esc(p.title || '')}"></div>
        <div id="ciM"></div>
        <div class="field"><label for="ciN">Anything else? (optional)</label><textarea class="input" id="ciN" name="note" maxlength="500" rows="2" placeholder="Name spelling, market, anything we missed"></textarea></div>
        <p class="err" id="ciE" hidden></p>
        <button class="btn red" type="submit">Send for review</button>${startWithForm ? '<button class="btn ghost" type="button" id="ciX">Cancel</button>' : '<button class="btn ghost" type="button" id="ciBack">Back</button>'}</form>`;
      managerPicker($('#ciM'), managers, { selected: p.manager_id, selectedName: p.manager || '', notListed: true,
        onNotListed: on => { const n = $('#ciN'); n.placeholder = on ? "Your manager's full name and branch" : 'Name spelling, market, anything we missed'; if (on) n.focus(); } });
      if ($('#ciBack')) $('#ciBack').addEventListener('click', facts);
      if ($('#ciX')) $('#ciX').addEventListener('click', close);
      $('#cif').addEventListener('submit', async e => {
        e.preventDefault();
        try {
          await api('POST', '/me/change-request', formData(e.target));
          close(); toast('Sent. An admin will review your change.'); S.me = null; route();
        } catch (err) { showErr($('#ciE'), err); }
      });
      $('#ciB').focus();
    };
    if (startWithForm) form(); else facts();
  }

  // ================= your tools (role-based, no separate admin view) =================
  // Everyone uses the same app. People with a role see the tools their permissions allow, on Home and under Admin Desk.
  // Admin Desk, in the groups admins think in. Each entry: [permission, link, icon, label, group, note].
  // Two entries with the same link are one tile: the first one this person's role allows wins
  // (so the help desk still sees "Reset a password" where an Administrator sees "People").
  // Admin Desk groups follow the app's modules (Eddie, Dec 16 2026: Community, Grow, Play, Workspace, Operations,
  // The Lobby and Internal Controls; see the module map PDF). Each tool sits in its module by link, so a module tool
  // never needs to know about groups. Settings and Security stays folded away at the end (Administrators only).
  const TOOL_GROUPS = [
    ['Community', 'Volunteering, events, Culture Committee, photos and recognition'],
    ['Grow', 'Training and learning'],
    ['Play', 'Games'],
    ['Workspace', 'Team work'],
    ['Operations', 'Store, supplies, shirts and giveaways'],
    ['The Lobby', 'Calendar, points, messages and Ledger'],
    ['Internal Controls', 'People, sign-ins, approvals and reports'],
    ['Settings and Security', 'Internal Controls']
  ];
  const SETTINGS_GROUP = 7;
  const MODULE_OF = {
    '#/admin/opp/new': 0, '#/admin/opps': 0, '#/admin/attendance': 0, '#/admin/boards': 0, '#/admin/nonprofits': 0, '#/admin/tickets': 0,
    '#/admin/guests': 0, '#/admin/raffle': 0, '#/leaders': 0, '#/admin/photos': 0, '#/admin/faces': 0, '#/findme/search': 0, '#/admin/videos': 0,
    '#/admin/news': 0, '#/committee': 0,
    '#/admin/training': 1, '#/admin/practice': 1, '#/admin/601': 1, '#/admin/interviews': 1, '#/admin/money': 1, '#/admin/policies': 1,
    '#/admin/content': 2, '#/admin/ff': 2, '#/ff/quick': 2, '#/ff/review': 2, '#/live/host': 2,
    '#/interactive': 3, '#/admin/projects': 3, '#/forms': 3, '#/product-reviews': 3,
    '#/admin/store': 4, '#/admin/supplies': 4, '#/admin/shirts': 4, '#/admin/giveaways': 4, '#/admin/swag': 4,
    '#/calendar': 5, '#/admin/points': 5, '#/admin/email': 5, '#/admin/texting': 5, '#/admin/push': 5, '#/admin/assistant': 5, '#/reviews': 5,
    '#/admin/approvals': 6, '#/admin/people': 6, '#/admin/helpdesk': 6, '#/admin/signins': 6, '#/admin/org': 6, '#/admin/import': 6,
    '#/dashboard': 6, '#/admin/reports': 6, '#/admin/engagement': 6, '#/admin/resumes': 6, '#/admin/usage': 6, '#/admin/access': 6,
    '#/admin/settings': 7, '#/admin/terms': 7, '#/admin/security': 7, '#/admin/findme': 7, '#/admin/network': 7
  };
  // A tool not listed above: Culture Committee pages go to Community; otherwise its old group decides
  // (0 events, 1 people, 2 rewards, 3 photos and games, 4 messages, 5 committee, 6 reports, 7 other, 8 settings).
  const OLD_GROUP = [0, 6, 4, 0, 5, 0, 6, 6, 7];
  const toolGroup = t => (MODULE_OF[t[1]] != null ? MODULE_OF[t[1]] : String(t[1]).startsWith('#/cc') ? 0 : t[4] != null && OLD_GROUP[t[4]] != null ? OLD_GROUP[t[4]] : 6);
  function myTools() {
    const seen = new Set();
    const ok = t => can(t[0]) && !seen.has(t[1]) && seen.add(t[1]);
    return [
      ['opps.create', '#/admin/opp/new', 'plus', can('opps.createVolunteer') ? 'New Opportunity or Event' : 'New Event', 0],
      ['rosters.view', '#/admin/opps', 'list', 'Opportunities and Sign-Ups', 0, 'Rosters, attendance and the kiosk'],
      ['kiosk.run', '#/admin/opps', 'ipad', 'Opportunities and Sign-Ups', 0, 'Open the kiosk from any event'],
      ['hours.approve', '#/admin/approvals', 'check', 'Approvals', 1, 'Volunteer hours, profile changes, terms'],
      ['people.edit', '#/admin/approvals', 'check', 'Approvals', 1, 'Profile changes, terms'],
      ['people.view', '#/admin/people', 'user', 'People', 1, 'Reset a password or View as from a person'],
      ['settings.edit', '#/admin/org', 'org', 'Departments and Managers', 1],
      ['data.import', '#/admin/import', 'up', 'Data Imports', 1],
      ['reports.hours', '#/admin/points', 'star', 'Points', 2],
      ['photos.manage', '#/admin/photos', 'camera', 'Photos', 3, 'Photos to approve and event albums'],
      ['content.manage', '#/admin/content', 'book', 'Content Library', 3, 'Questions, words and facts for games'],
      ['content.review', '#/admin/content', 'book', 'Content Library', 3, 'Items waiting on Compliance'],
      ['the601.view', '#/admin/601', 'org', 'The 601', 3],
      ['email.draft', '#/admin/email', 'mail', 'Email From the Bank', 4],
      ['email.send', '#/admin/email', 'mail', 'Email From the Bank', 4],
      ['texts.send', '#/admin/texting', 'bell', 'Text Messages', 4],
      ['settings.edit', '#/admin/push', 'bell', 'App Notifications', 4],
      ['assistant.review', '#/admin/assistant', 'chat', 'AI Assistant', 4],
      ['meetings.manage', '#/committee', 'cal', 'Committee Meetings', 5],
      ['reports.hours', '#/dashboard', 'chart', 'Dashboard and TV Mode', 6],
      ['reports.hours', '#/admin/reports', 'chart', 'Reports', 6, 'Custom report builder inside'],
      ['settings.edit', '#/admin/settings', 'gear', 'Settings and Audit Log', 8],
      ['settings.edit', '#/admin/terms', 'doc', 'Terms and Disclosures', 8],
      ['security.view', '#/admin/security', 'lock', 'Security and Contact List', 8]
    ].concat(modTools().filter(t => t[1] !== '#/admin/viewas' && !IN_BOARDS.includes(t[1]))).filter(ok);  // View as lives on each person's page
  }
  // Boards that live inside Interactive Boards (#/interactive) instead of their own Admin Desk row (Eddie, Dec 15 2026).
  // Their pages and links are unchanged; only the Admin Desk row moved into the section.
  const IN_BOARDS = ['#/admin/shirts', '#/admin/giveaways'];
  // The four tools on Home: the everyday ones first, whatever group they sit in.
  const HOME_TOOL_ORDER = ['#/admin/opp/new', '#/admin/approvals', '#/admin/opps', '#/admin/people', '#/admin/photos', '#/dashboard'];
  const homeToolPick = t => t.slice().sort((a, b) => { const i = x => { const k = HOME_TOOL_ORDER.indexOf(x[1]); return k < 0 ? 99 : k; }; return i(a) - i(b); }).slice(0, 4);
  function toolGroupsHtml(t) {
    const row = x => `<a href="${x[1]}" data-tool="${esc((x[3] + ' ' + (x[5] || '')).toLowerCase())}">${ic(x[2])}<span class="xtx"><b>${esc(x[3])}</b>${x[5] ? `<small>${esc(x[5])}</small>` : ''}</span>${chev()}</a>`;
    return `<div class="xtgroups">${TOOL_GROUPS.map(([g, sub], gi) => {
      const rows = t.filter(x => toolGroup(x) === gi); if (!rows.length) return '';
      if (gi === SETTINGS_GROUP) return `<section class="xsec" data-tgroup><div class="xlist"><details class="xtset"><summary>${ic('gear')}<span class="xtx"><b>${g}</b><small>${rows.map(x => esc(x[3])).join(', ')}</small></span>${chev()}</summary>${rows.map(row).join('')}</details></div></section>`;
      return `<section class="xsec" data-tgroup><div class="xgrp">${g}<span class="xgsub"> · ${esc(sub)}</span></div><div class="xlist">${rows.map(row).join('')}</div></section>`;
    }).join('')}</div>`;
  }
  // "Find a tool" box on Admin Desk: filters the rows as you type and opens folded groups that match.
  function toolSearch(root) {
    const box = root.querySelector('#toolQ'); if (!box) return;
    box.addEventListener('input', () => {
      const v = box.value.trim().toLowerCase();
      root.querySelectorAll('[data-tgroup]').forEach(sec => {
        let any = false;
        sec.querySelectorAll('[data-tool]').forEach(a => { const hit = !v || a.dataset.tool.includes(v); a.hidden = !hit; any = any || hit; });
        sec.hidden = !any;
        const d = sec.querySelector('details'); if (d) d.open = !!v && any;
      });
      const none = root.querySelector('#toolNone'); if (none) none.hidden = !v || [...root.querySelectorAll('[data-tgroup]')].some(x => !x.hidden);
    });
  }
  const NEED = [['hours', 'Hours to Approve'], ['profiles', 'Profile Changes'], ['board', 'Board Seats and Hours', '#/admin/boards'], ['terms', 'Declined Terms'], ['photos', 'Photos to Approve', '#/admin/photos'], ['videos', 'Videos to Approve', '#/admin/videos'], ['content', 'Content to Review', '#/admin/content']];
  const waitingTotal = () => (S.sum ? NEED.reduce((a, [k]) => a + (S.sum[k] || 0), 0) : 0);
  const needTiles = sum => { const n = NEED.filter(([k]) => sum[k]);/* only what is actually waiting */ return n.length ? `<div class="xneed">${n.map(([k, l, href]) => `<a href="${href || '#/admin/approvals'}" class="${sum[k] ? '' : 'zero'}"><b>${sum[k]}</b><small>${l}</small></a>`).join('')}</div>` : ''; };
  // Home section for people with a role: what's waiting, then their first few tools.
  function homeTools(sum) {
    if (!hasAdmin()) return '';
    const t = myTools(); if (!t.length) return '';
    const waiting = NEED.some(([k]) => sum[k]);
    return `<section class="xsec"><div class="xsh"><h2>Admin Desk</h2>${t.length > 4 ? `<a href="#/admin">All ${t.length} tools</a>` : ''}</div>
      ${waiting ? needTiles(sum) : ''}
      <div class="xtools">${homeToolPick(t).map(x => `<a href="${x[1]}">${I[x[2]]}${esc(x[3])}</a>`).join('')}</div></section>`;
  }
  async function vAdminHome() {
    const sum = await get('/admin/summary').catch(() => ({}));
    S.sum = sum; paintChrome(location.hash);
    const t = myTools();
    const first = t[0] && t[0][0] === 'opps.create' ? t.shift() : null;
    const scope = roles().includes('mkta') && !roles().includes('admin') ? ` You manage ${esc(S.me.market)}.` : '';
    main.innerHTML = band(`<h1>Admin Desk</h1><p>${roles().map(r => ROLE[r]).join(', ')}.${scope}</p>
        ${sum.month ? `<div class="xstrip"><div><b>${n1(sum.month.hours)}</b><small>hours in ${new Date().toLocaleDateString('en-US', { month: 'long' })}</small></div><div><b>${sum.month.volunteers}</b><small>volunteers this month</small></div><div><b>${sum.participation}%</b><small>participation in ${S.meta.today.slice(0, 4)}</small></div></div>` : ''}`)
      // Waiting on you: only what's above zero; otherwise one quiet line.
      + (NEED.some(([k]) => sum[k] != null) ? `<section class="xsec"><div class="xsh"><h2>Waiting on You</h2></div>${needTiles(sum) || '<div class="xcaught"><b>All caught up.</b> Nothing needs you right now.</div>'}</section>` : '')
      + (first ? `<a class="btn red xwide" href="${first[1]}">${I.plus}${esc(first[3])}</a>` : '')
      + (t.length > 8 ? `<label class="xsrch" style="margin-top:12px">${I.search}<input type="search" id="toolQ" placeholder="Find a tool" aria-label="Find a tool" autocomplete="off"></label><p class="muted" id="toolNone" hidden>No tool matches that. Try another word.</p>` : '')
      + toolGroupsHtml(t);
    toolSearch(main);
  }

  async function vAdminOpps() {
    const past = sessionStorage.getItem('cc_past') === '1';
    const { opps } = await get('/admin/opps' + (past ? '?past=1' : ''));
    main.innerHTML = `<div class="btnrow" style="justify-content:space-between"><h1>Opportunities</h1>${can('opps.create') ? '<a class="btn red" href="#/admin/opp/new">New</a>' : ''}</div>
      <div class="toolbar"><button class="chip" aria-pressed="${!past}" data-p="0">Upcoming</button><button class="chip" aria-pressed="${past}" data-p="1">Include past</button></div>
      <div class="tablewrap"><table class="stbl tight" data-tools><thead><tr><th>Date</th><th>Title</th><th>Type</th><th>Market</th><th class="num">Signed up</th><th>Status</th><th></th></tr></thead><tbody>
      ${opps.map(o => `<tr><td data-sort="${esc(o.first_date || '')}">${fmtDate(o.first_date, { month: 'short', day: 'numeric', year: o.first_date && o.first_date.slice(0, 4) !== S.meta.today.slice(0, 4) ? 'numeric' : undefined })}</td><td><b>${esc(o.title)}</b><br><small class="muted">${esc(o.nonprofit || '')}</small></td><td>${OT[o.otype]}</td><td>${esc(o.market)}</td><td class="num">${o.filled} / ${o.cap}</td><td>${esc(o.status)}</td>
        <td><div class="btnrow">${can('opps.create') ? `<a class="btn sm ghost" href="#/admin/opp/${o.id}">Edit</a>` : ''}${can('rosters.view') || can('kiosk.run') ? `<a class="btn sm ghost" href="#/admin/roster/${o.id}">Sign-ups</a>` : ''}${can('kiosk.run') && o.status === 'published' ? `<button class="btn sm red" data-kiosk="${o.id}">Kiosk</button>` : ''}</div></td></tr>`).join('') || '<tr><td colspan="7" class="muted">Nothing yet.</td></tr>'}
      </tbody></table></div>`;
    main.querySelectorAll('[data-p]').forEach(b => b.addEventListener('click', () => { sessionStorage.setItem('cc_past', b.dataset.p); vAdminOpps(); }));
    main.querySelectorAll('[data-kiosk]').forEach(b => b.addEventListener('click', async () => {
      try {
        const r = await api('POST', '/admin/kiosk', { opp_id: Number(b.dataset.kiosk) });
        window.location.href = r.url; // the kiosk page keeps its token for this device only
      } catch (err) { toast(err.message); }
    }));
  }

  async function vAdminOppEdit(id) {
    const isNew = id === 'new';
    const d = isNew ? { opp: { otype: can('opps.createVolunteer') ? 'community' : 'bank', market_id: S.me.market_id, status: 'published' }, shifts: [{ date: S.meta.today, start: '09:00', end: '12:00', capacity: 10 }] } : await get('/admin/opps/' + id);
    const o = d.opp;
    const mktLocked = roles().includes('mkta') && !roles().includes('admin');
    const shiftRow = (s, i) => `<div class="shiftedit" data-i="${i}">${s.id ? `<input type="hidden" name="sid" value="${s.id}">` : ''}
      <div class="field"><label>Date</label><input class="input" type="date" name="sdate" value="${esc(s.date)}" required></div>
      <div class="field"><label>Start</label><input class="input" type="time" name="sstart" value="${esc(s.start)}" required></div>
      <div class="field"><label>End</label><input class="input" type="time" name="send" value="${esc(s.end)}" required></div>
      <div class="field"><label>Spots</label><input class="input" type="number" min="1" name="scap" value="${esc(s.capacity)}" required></div>
      <div class="field lbl"><label>Label (optional)</label><input class="input" name="slabel" value="${esc(s.label || '')}" maxlength="60"></div>
      <button type="button" class="iconbtn" data-rm title="Remove shift">${I.x}</button></div>`;
    main.innerHTML = `<a class="back" href="#/admin/opps">${I.left}Opportunities</a>
      <form class="panel" id="of"><h1>${isNew ? 'New Opportunity' : 'Edit Opportunity'}</h1>
      <div class="formgrid">
        <div class="field"><label for="ot">Type</label><select class="input" id="ot" name="otype">${Object.entries(OT).filter(([k]) => k !== 'community' || can('opps.createVolunteer')).map(([k, l]) => `<option value="${k}" ${o.otype === k ? 'selected' : ''}>${l}</option>`).join('')}</select><small>CNB internal event: our own events (cook-off setup, pickleball, family night). Employees see it like any opportunity; it earns 0.5 point an hour and stays out of the impact $.</small></div>
        <div class="field"><label for="om">Market</label><select class="input" id="om" name="market_id" ${mktLocked ? 'disabled' : ''}>${S.meta.markets.map(m => `<option value="${m.id}" ${Number(o.market_id) === m.id ? 'selected' : ''}>${esc(m.name)}</option>`).join('')}</select></div>
        <div class="field span"><label for="oti">Title</label><input class="input" id="oti" name="title" value="${esc(o.title || '')}" maxlength="120" required></div>
        <div class="field span" id="npf"><label for="onp">Nonprofit</label><input class="input" id="onp" name="nonprofit" list="nps" value="${esc(o.nonprofit || '')}" maxlength="120"><datalist id="nps">${S.meta.nonprofits.map(n => `<option value="${esc(n.name)}">`).join('')}</datalist></div>
        <div class="field"><label for="ol">Location name</label><input class="input" id="ol" name="location" value="${esc(o.location || '')}" maxlength="120" required></div>
        <div class="field"><label for="oa">Address</label><input class="input" id="oa" name="address" value="${esc(o.address || '')}" maxlength="200"></div>
        <div class="field span"><label for="od">Description</label><textarea class="input" id="od" name="description" maxlength="4000">${esc(o.description || '')}</textarea></div>
      </div>
      <label class="toggle"><input type="checkbox" name="collect_shirts" ${o.collect_shirts ? 'checked' : ''}><span class="sw"></span><small>Shirts provided (ask each volunteer and guest for a size)</small></label>
      <div class="field" style="max-width:320px"><label for="omg">Guests per employee</label><select class="input" id="omg" name="max_guests">${[0, 1, 2, 3, 4, 5, 6, 8, 10].map(n => `<option value="${n}" ${(o.max_guests ?? 4) === n ? 'selected' : ''}>${n ? 'Up to ' + n : 'Employees only'}</option>`).join('')}</select><small>Family or friends an employee can add by name when they sign up. Each guest takes a spot.</small></div>
      <fieldset class="craq" id="craf"><legend>CRA questions</legend>
        <label class="toggle"><input type="checkbox" name="cra_lmi" ${o.cra_lmi ? 'checked' : ''}><span class="sw"></span><small>Does it mainly serve low- to moderate-income people or neighborhoods?</small></label>
        <label class="toggle"><input type="checkbox" name="cra_finance" ${o.cra_finance ? 'checked' : ''}><span class="sw"></span><small>Does it use financial knowledge (financial education, budgeting, homebuying, small business, a finance role)?</small></label>
        <small class="muted" id="crah"></small>
        <div class="field"><label for="ocn">CRA note (why it qualifies)</label><input class="input" id="ocn" name="cra_note" value="${esc(o.cra_note || '')}" maxlength="300"></div></fieldset>
      <h2>Shifts</h2><div id="shifts">${d.shifts.map(shiftRow).join('')}</div>
      <div><button type="button" class="btn sm ghost" id="addS">${I.plus} Add shift</button></div>
      <div class="field"><label for="ost">Status</label><select class="input" id="ost" name="status">${['published', 'draft', 'cancelled'].map(s => `<option ${o.status === s ? 'selected' : ''}>${s}</option>`).join('')}</select></div>
      <p class="err" id="oe" hidden></p>
      <div class="btnrow"><button class="btn red" type="submit">Save</button><a class="btn ghost" href="#/admin/opps">Cancel</a></div></form>`;
    const sync = () => {
      $('#npf').hidden = $('#ot').value !== 'community';
      $('#craf').hidden = $('#ot').value === 'social';
      const f = $('#of'); const both = f.cra_lmi.checked && f.cra_finance.checked;
      $('#crah').innerHTML = both ? '<span class="pill ok">CRA qualifying</span> Both answers are yes. Compliance confirms before it is reported.' : 'Counts as CRA community development service only when both answers are yes.';
    };
    $('#ot').addEventListener('change', sync); $('#of').addEventListener('change', e => { if (e.target.name && e.target.name.startsWith('cra_')) sync(); }); sync();
    // Feature modules can add fields to this form (nonprofit picker, repeats...) and send them with the save.
    MODS().forEach(m => m.oppForm && m.oppForm({ form: $('#of'), opp: o, shifts: d.shifts, isNew }));
    $('#addS').addEventListener('click', () => {
      const rows = $('#shifts').querySelectorAll('.shiftedit');
      const last = rows[rows.length - 1];
      const base = last ? { date: last.querySelector('[name=sdate]').value, start: last.querySelector('[name=sstart]').value, end: last.querySelector('[name=send]').value, capacity: last.querySelector('[name=scap]').value } : { date: S.meta.today, start: '09:00', end: '12:00', capacity: 10 };
      $('#shifts').insertAdjacentHTML('beforeend', shiftRow(base, rows.length));
    });
    $('#shifts').addEventListener('click', e => { const b = e.target.closest('[data-rm]'); if (b) b.closest('.shiftedit').remove(); });
    $('#of').addEventListener('submit', async e => {
      e.preventDefault();
      const f = e.target;
      const shifts = [...f.querySelectorAll('.shiftedit')].map(r => ({
        id: r.querySelector('[name=sid]') ? Number(r.querySelector('[name=sid]').value) : undefined,
        date: r.querySelector('[name=sdate]').value, start: r.querySelector('[name=sstart]').value, end: r.querySelector('[name=send]').value,
        capacity: Number(r.querySelector('[name=scap]').value), label: r.querySelector('[name=slabel]').value
      }));
      const body = { otype: f.otype.value, market_id: Number(mktLocked ? S.me.market_id : f.market_id.value), title: f.title.value, nonprofit: f.nonprofit.value,
        location: f.location.value, address: f.address.value, description: f.description.value, collect_shirts: f.collect_shirts.checked, max_guests: Number(f.max_guests.value),
        cra_lmi: f.cra_lmi.checked, cra_finance: f.cra_finance.checked, cra_note: f.cra_note.value, status: f.status.value, shifts };
      MODS().forEach(m => m.oppBody && Object.assign(body, m.oppBody(f)));
      try {
        await api(isNew ? 'POST' : 'PUT', isNew ? '/admin/opps' : '/admin/opps/' + id, body);
        S.meta = await get('/meta'); toast('Saved.'); go('#/admin/opps');
      } catch (err) { showErr($('#oe'), err); }
    });
  }

  async function vAdminRoster(id) {
    const { opp, rows, waiting = [] } = await get(`/admin/opps/${id}/roster`);
    const byShift = {};
    rows.forEach(r => { (byShift[r.shift_id] = byShift[r.shift_id] || { s: r, people: [] }); if (r.employee_id) byShift[r.shift_id].people.push(r); });
    main.innerHTML = `<a class="back" href="#/admin/opps">${I.left}Opportunities</a>
      <div class="btnrow" style="justify-content:space-between"><h1>${esc(opp.title)}: Sign-Ups</h1><div class="btnrow">${can('texts.send') ? `<a class="btn ghost" href="#/admin/texting/opp/${id}">${I.bell}Text these volunteers</a>` : ''}<button class="btn ghost" id="csv">Export CSV</button></div></div>
      ${Object.values(byShift).map(({ s, people }) => `<div class="panel"><h2>${fmtDate(s.date)}, ${fmtT(s.start)} – ${fmtT(s.end)} ${s.label ? '· ' + esc(s.label) : ''}</h2>
        <p class="muted" style="margin:0">${people.reduce((a, p) => a + 1 + (p.guests || []).length, 0)} of ${s.capacity} spots filled${people.some(p => (p.guests || []).length) ? ` · ${people.length} employee${people.length === 1 ? '' : 's'}, ${people.reduce((a, p) => a + (p.guests || []).length, 0)} guest${people.reduce((a, p) => a + (p.guests || []).length, 0) === 1 ? '' : 's'}` : ''}</p>
        ${people.length ? `<div class="tablewrap"><table class="stbl tight"><thead><tr><th>Name</th><th>Branch</th><th>Shirt</th></tr></thead><tbody>${people.map(p => `<tr><td>${esc(p.first_name + ' ' + p.last_name)}</td><td>${esc(p.branch || '')}</td><td>${esc(p.shirt_size || '')}</td></tr>${(p.guests || []).map(g => `<tr class="guestrow"><td>${esc(g.name)} <span class="pill">Guest of ${esc(p.first_name)}</span>${g.age ? ` <span class="pill">${esc(g.age)}${g.free ? ' · free' : ''}</span>` : ''}</td><td></td><td>${esc(g.size || '')}</td></tr>`).join('')}`).join('')}</tbody></table></div>` : ''}
        ${(w => w.length ? `<p style="margin:0"><b>Waitlist</b> <small class="muted">(moves up automatically, in this order)</small><br>${w.map((x, i) => `${i + 1}. ${esc(x.first_name + ' ' + x.last_name)}${x.guests ? ` +${x.guests} guest${x.guests > 1 ? 's' : ''}` : ''}`).join('<br>')}</p>` : '')(waiting.filter(x => x.shift_id === s.shift_id))}</div>`).join('')}`;
    $('#csv').addEventListener('click', () => download(`/admin/opps/${id}/roster?format=csv`, `roster-${id}.csv`));
    dayOfPanel(id);
  }
  // Event day only: the organizer can text and notify everyone signed up, any time of day.
  async function dayOfPanel(id) {
    const d = await get(`/admin/opps/${id}/day-of`).catch(() => null);
    if (!d || !d.eventDay) return;
    const box = document.createElement('form');
    box.className = 'panel dayof'; box.id = 'dof';
    box.innerHTML = `<h2>${I.bell}Day-of Update</h2>
      <p class="muted" style="margin:0">It's event day. Send a quick text and app notification to the ${d.people} ${d.people === 1 ? 'person' : 'people'} signed up for today, any time (for example, a parking or meeting-spot change). Only for this event's logistics.</p>
      ${d.shifts.length > 1 ? `<div class="field"><label for="dofs">Who</label><select class="input" id="dofs" name="shift_id"><option value="">Everyone signed up today</option>${d.shifts.map(x => `<option value="${x.id}">${fmtT(x.start)} shift${x.label ? ' · ' + esc(x.label) : ''}</option>`).join('')}</select></div>` : ''}
      <div class="field"><label for="dofm">Message</label><textarea class="input" id="dofm" name="message" maxlength="300" rows="3" placeholder="Good morning! Please park in lot C, not lot B. See you soon." required></textarea><small>Starts with the event name. "Reply STOP to opt out" is added to texts.</small></div>
      <p class="err" id="dofe" hidden></p>
      <button class="btn red" type="submit">Send to today's volunteers</button>
      ${d.sent.length ? `<div class="list">${d.sent.map(x => `<div class="row"><div class="grow"><small class="muted">${new Date(x.created_at).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })} · ${esc(x.sender || '')} · ${x.total} people</small><br>${esc(x.body)}</div></div>`).join('')}</div>` : ''}`;
    main.insertBefore(box, main.children[2] || null);
    box.addEventListener('submit', async e => {
      e.preventDefault();
      const f = e.target;
      if (!await ask(`Send this to ${d.people} ${d.people === 1 ? 'person' : 'people'} now?`, { yes: 'Send now', danger: false })) return;
      try { const r = await api('POST', `/admin/opps/${id}/day-of`, { message: f.message.value, shift_id: f.shift_id ? f.shift_id.value || null : null }); toast(`Sent to ${r.people} ${r.people === 1 ? 'person' : 'people'}.`); vAdminRoster(id); } catch (err) { showErr($('#dofe'), err); }
    });
  }

  async function vApprovals() {
    const [{ rows, board = [] }, pr, bs, td] = await Promise.all([can('hours.approve') ? get('/admin/approvals') : { rows: [] }, can('people.edit') ? get('/admin/profile-requests') : { rows: [] },
      can('hours.approve') ? get('/admin/board-seats?status=pending') : { rows: [] }, can('people.view') ? get('/admin/terms/declined') : { rows: [] }]);
    const craPills = x => `${x.cra_lmi ? '<span class="pill">Serves LMI</span> ' : ''}${x.cra_finance ? '<span class="pill">Financial knowledge</span> ' : ''}${x.cra_lmi && x.cra_finance ? '<span class="pill ok">CRA qualifying</span>' : ''}`;
    const chg = (label, from, to) => to ? `<tr><td>${label}</td><td>${esc(from || '—')}</td><td><b>${esc(to)}</b></td></tr>` : '';
    main.innerHTML = `<h1>Approvals</h1>
      ${td.rows.length ? `<h2>Declined the Terms</h2><p class="muted" style="margin:0">These people chose "I don't agree" at sign-in, so they can't use the app. Reach out, explain what Community Connection is for, and ask them to sign in again and agree. Mark them once you've talked.</p>
      ${td.rows.map(x => `<div class="panel" data-td="${x.id}"><div class="btnrow" style="justify-content:space-between"><b>${esc(x.first_name + ' ' + x.last_name)}</b><small class="muted">#${esc(x.emp_no)} · ${esc(x.branch || '')} · ${esc(x.market)} · declined ${new Date(x.terms_declined_at).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}</small></div>
        <div class="btnrow"><input class="input" style="flex:1;min-width:160px" placeholder="Note (optional)" maxlength="300" data-note><button class="btn sm ghost" data-ok>We talked</button></div></div>`).join('')}` : ''}
      ${can('people.edit') ? `<h2>Profile Changes</h2><p class="muted" style="margin:0">Corrections employees sent from their yearly check-in or profile. Approving updates their profile. Also update the HR system, or the next roster import will undo it.</p>
      ${pr.rows.length ? pr.rows.map(x => `<div class="panel" data-pr="${x.id}"><div class="btnrow" style="justify-content:space-between"><b>${esc(x.first_name + ' ' + x.last_name)}</b><small class="muted">#${esc(x.emp_no)} · ${esc(x.market)} · sent ${new Date(x.created_at).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}</small></div>
        ${x.new_branch || x.new_department || x.new_title || x.new_manager ? `<div class="tablewrap"><table class="stbl tight"><thead><tr><th></th><th>Now</th><th>Change to</th></tr></thead><tbody>
          ${chg('Branch', x.branch, x.new_branch && x.new_branch + (x.new_branch_market_id !== x.market_id ? ` (moves to ${x.new_market})` : ''))}${chg('Department', x.department, x.new_department)}${chg('Title', x.title, x.new_title)}${chg('Manager', x.manager_name, x.new_manager)}</tbody></table></div>` : ''}
        ${x.note ? `<p style="margin:0"><span class="muted">Note:</span> ${esc(x.note)}</p>` : ''}
        <div class="btnrow"><button class="btn sm red" data-ok>Approve</button><input class="input" style="flex:1;min-width:160px" placeholder="Reason (needed to decline)" maxlength="300" data-note><button class="btn sm ghost" data-no>Decline</button></div></div>`).join('') : '<div class="panel empty">No profile changes waiting.</div>'}` : ''}
      ${can('hours.approve') ? `<h2>Volunteer Hours</h2><p class="muted" style="margin:0">Volunteering employees logged on their own.${roles().includes('mkta') && !roles().includes('admin') ? ` Showing ${esc(S.me.market)} only.` : ''}</p>
      ${rows.length ? rows.map(h => `<div class="panel" data-h="${h.id}"><div class="btnrow" style="justify-content:space-between"><b>${esc(h.first_name + ' ' + h.last_name)}</b><small class="muted">${esc(h.branch || '')} · ${esc(h.market)}</small></div>
        <div>${fmtDate(h.date, { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' })} · <b>${hrs(h.minutes)} hours</b> · ${esc(h.org_name || '')}</div>
        <p class="muted" style="margin:0">${esc(h.details || '')}</p>${craPills(h) ? `<div>${craPills(h)}</div>` : ''}
        ${h.photos && h.photos.length ? `<div class="hpgrid">${h.photos.map((pid, i) => `<a class="hp" href="/api/hours/${h.id}/photos/${pid}" target="_blank" rel="noopener"><img src="/api/hours/${h.id}/photos/${pid}?size=t" alt="Proof photo ${i + 1}" loading="lazy"></a>`).join('')}</div>`
          : h.no_photo_reason ? `<div class="note"><span class="pill warn">No photo</span> <b>Why:</b> ${esc(h.no_photo_reason)}</div>` : '<p class="muted" style="margin:0"><span class="pill warn">No photo</span> Logged before photos were required.</p>'}
        <div class="btnrow"><button class="btn sm red" data-ok>Approve</button><input class="input" style="flex:1;min-width:160px" placeholder="Reason (needed to decline)" maxlength="300" data-note><button class="btn sm ghost" data-no>Decline</button></div></div>`).join('') : '<div class="panel empty">All caught up. Nothing waiting.</div>'}` : ''}
      ${can('hours.approve') && (board.length || bs.rows.length) ? `<a class="mrow" href="#/admin/boards">${ic('org')}<span class="grow"><b>Board Service</b><small>${board.length + bs.rows.length} board seat${board.length + bs.rows.length === 1 ? '' : 's'} and board hour entr${board.length + bs.rows.length === 1 ? 'y' : 'ies'} waiting. Board items are reviewed together on Board Service.</small></span>${I.right}</a>` : ''}`;
    main.querySelectorAll('[data-td]').forEach(p => p.querySelector('[data-ok]').addEventListener('click', async () => {
      try { await api('POST', `/admin/terms/declined/${p.dataset.td}/followed-up`, { note: p.querySelector('[data-note]').value }); toast('Marked. They still need to sign in and agree.'); vApprovals(); } catch (err) { toast(err.message); }
    }));
    main.querySelectorAll('[data-bh]').forEach(p => {
      const act = async decision => {
        try { await api('POST', `/admin/board-hours/${p.dataset.bh}/decide`, { decision, note: p.querySelector('[data-note]').value }); toast(decision === 'approved' ? 'Approved.' : 'Declined.'); vApprovals(); } catch (err) { toast(err.message); }
      };
      p.querySelector('[data-ok]').addEventListener('click', () => act('approved'));
      p.querySelector('[data-no]').addEventListener('click', () => act('rejected'));
    });
    main.querySelectorAll('[data-bs]').forEach(p => {
      const id = p.dataset.bs;
      const act = async decision => {
        try { await api('POST', `/admin/board-seats/${id}/decide`, { decision, note: p.querySelector('[data-note]').value }); toast(decision === 'approved' ? 'Approved.' : 'Declined.'); vApprovals(); } catch (err) { toast(err.message); }
      };
      p.querySelector('[data-ok]').addEventListener('click', () => act('approved'));
      p.querySelector('[data-no]').addEventListener('click', () => act('rejected'));
    });
    main.querySelectorAll('[data-pr]').forEach(p => {
      const id = p.dataset.pr;
      const act = async decision => {
        try { await api('POST', `/admin/profile-requests/${id}/decide`, { decision, note: p.querySelector('[data-note]').value }); toast(decision === 'approved' ? 'Profile updated.' : 'Declined.'); vApprovals(); } catch (err) { toast(err.message); }
      };
      p.querySelector('[data-ok]').addEventListener('click', () => act('approved'));
      p.querySelector('[data-no]').addEventListener('click', () => act('rejected'));
    });
    main.querySelectorAll('[data-h]').forEach(p => {
      const id = p.dataset.h;
      const act = async decision => {
        try { await api('POST', `/admin/hours/${id}/decide`, { decision, note: p.querySelector('[data-note]').value }); toast(decision === 'approved' ? 'Approved.' : 'Declined.'); vApprovals(); } catch (err) { toast(err.message); }
      };
      p.querySelector('[data-ok]').addEventListener('click', () => act('approved'));
      p.querySelector('[data-no]').addEventListener('click', () => act('rejected'));
    });
  }

  async function vPeople() {
    // Search + filters + paging, remembered for this browser tab.
    const F = Object.assign({ q: '', market: '', branch: '', dept: '', role: '', status: 'active', signin: '', hrs: '', sort: 'name', dir: 'asc', page: 1 }, JSON.parse(sessionStorage.getItem('cc_pf') || '{}'));
    const save = () => sessionStorage.setItem('cc_pf', JSON.stringify(F));
    const qs = Object.entries(F).filter(([, v]) => v !== '' && v != null).map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join('&');
    const d = await get('/admin/people?' + qs);
    const { rows, total, per } = d;
    const page = d.page || 1, pages = Math.max(1, Math.ceil(total / per));
    const full = can('people.view');
    const brs = S.meta.branches.filter(b => !F.market || b.market_id === Number(F.market));
    const opt = (v, l, cur) => `<option value="${esc(v)}" ${String(cur) === String(v) ? 'selected' : ''}>${esc(l)}</option>`;
    const filtersOn = ['market', 'branch', 'dept', 'role', 'signin', 'hrs'].some(k => F[k]) || F.status !== 'active' || F.q;
    // Click a column heading to sort (the server sorts, so it works across every page). Click again to flip.
    const sortTh = (key, label, cls = '') => { const on = (d.sort || F.sort) === key; const dir = d.dir || F.dir;
      return `<th class="${cls} sortable${on ? ' sorted' : ''}" data-sortk="${key}" tabindex="0" aria-sort="${on ? (dir === 'desc' ? 'descending' : 'ascending') : 'none'}" title="Sort by ${esc(label.toLowerCase())}">${esc(label)}<span class="sarrow" aria-hidden="true">${on ? (dir === 'desc' ? '▼' : '▲') : '↕'}</span></th>`; };
    main.innerHTML = `<a class="back" href="#/admin">${I.left}Admin Desk</a>
      <div class="btnrow" style="justify-content:space-between"><h1>${full ? 'People' : 'Password Resets'}</h1>${can('data.import') ? '<a class="btn ghost" href="#/admin/import">Import roster</a>' : ''}</div>
      ${full ? '<p class="muted" style="margin:0 0 8px">Open a person to edit their profile, reset their password or view the app as them.</p>' : ''}
      <form id="pq" class="pfilters">
        <input class="input search" name="q" value="${esc(F.q)}" placeholder="Search name, username or employee #" aria-label="Search">
        ${d.marketLocked ? '' : `<select class="input" name="market" aria-label="Market">${opt('', 'All markets', F.market)}${S.meta.markets.map(m => opt(m.id, m.name, F.market)).join('')}</select>`}
        <select class="input" name="branch" aria-label="Branch">${opt('', 'All branches', F.branch)}${brs.map(b => opt(b.id, b.name, F.branch)).join('')}</select>
        ${full ? `<select class="input" name="dept" aria-label="Department">${opt('', 'All departments', F.dept)}${(S.meta.departments || []).map(x => opt(x.id, x.name, F.dept)).join('')}</select>` : ''}
        ${full ? `<select class="input" name="role" aria-label="Role">${opt('', 'Any role', F.role)}${opt('none', 'No admin role', F.role)}${Object.entries(ROLE).map(([k, l]) => opt(k, l, F.role)).join('')}</select>` : ''}
        <select class="input" name="status" aria-label="Status">${opt('active', 'Active', F.status)}${opt('inactive', 'Inactive', F.status)}${opt('all', 'Active and inactive', F.status)}</select>
        <select class="input" name="signin" aria-label="Sign-in">${opt('', 'Any sign-in', F.signin)}${opt('yes', 'Has a sign-in', F.signin)}${opt('no', 'No sign-in yet', F.signin)}</select>
        ${full ? `<select class="input" name="hrs" aria-label="Hours this year">${opt('', 'Any hours', F.hrs)}${opt('yes', 'Has hours this year', F.hrs)}${opt('no', 'No hours this year', F.hrs)}</select>` : ''}
        <button class="btn ghost">Search</button>${filtersOn ? '<button class="btn ghost" type="button" id="pclr">Clear</button>' : ''}
      </form>
      <div class="tablewrap"><table class="stbl tight" data-nosmart><thead><tr>${sortTh('name', 'Name')}${sortTh('market', 'Market / branch')}${full ? sortTh('dept', 'Department') : ''}${sortTh('signin', 'Sign-in')}<th>Roles</th>${full ? sortTh('hours', 'Hours this year', 'num') : ''}</tr></thead><tbody>
      ${rows.length ? rows.map(p => `<tr class="click" data-id="${p.id}"><td><a href="#/admin/person/${p.id}">${esc(p.first_name + ' ' + p.last_name)}</a>${p.active ? '' : ' <span class="pill">Inactive</span>'}<br><small class="muted">${esc(p.emp_no)}</small></td><td>${esc(p.market)}<br><small class="muted">${esc([p.branch, floorLabel(p.floor)].filter(Boolean).join(' · '))}</small></td>${full ? `<td>${esc(p.department || '')}</td>` : ''}<td>${p.username ? esc(p.username) : '<span class="muted">None yet</span>'}</td><td>${p.roles.map(r => ROLE[r]).join(', ')}</td>${full ? `<td class="num">${p.ytd_min == null ? '—' : hrs(p.ytd_min)}</td>` : ''}</tr>`).join('') : `<tr><td colspan="${full ? 6 : 4}" class="muted">No one matches. Try clearing a filter.</td></tr>`}
      </tbody></table></div>
      <div class="btnrow pager" style="justify-content:space-between;align-items:center"><small class="muted">${total ? `${((page - 1) * per + 1).toLocaleString('en-US')} to ${Math.min(page * per, total).toLocaleString('en-US')} of ${total.toLocaleString('en-US')} people` : '0 people'}</small>
        ${pages > 1 ? `<span class="btnrow"><button class="btn sm ghost" type="button" data-pg="${page - 1}" ${page <= 1 ? 'disabled' : ''}>Previous</button><span class="muted">Page ${page} of ${pages}</span><button class="btn sm ghost" type="button" data-pg="${page + 1}" ${page >= pages ? 'disabled' : ''}>Next</button></span>` : ''}</div>`;
    const f = $('#pq');
    const apply = () => { ['q', 'market', 'branch', 'dept', 'role', 'status', 'signin', 'hrs'].forEach(k => { if (f[k]) F[k] = f[k].value; }); F.page = 1; save(); vPeople().then(() => { const q = $('#pq') && $('#pq').q; if (q && S.pqFocus) { q.focus(); q.setSelectionRange(q.value.length, q.value.length); } S.pqFocus = false; }); };
    f.addEventListener('submit', e => { e.preventDefault(); apply(); });
    // Results update as you type (a short pause first so each keystroke isn't a trip to the server).
    let tq; f.q.addEventListener('input', () => { clearTimeout(tq); tq = setTimeout(() => { S.pqFocus = true; apply(); }, 350); });
    main.querySelectorAll('th[data-sortk]').forEach(th => {
      const flip = () => { const k = th.dataset.sortk; F.dir = F.sort === k ? (F.dir === 'asc' ? 'desc' : 'asc') : (k === 'hours' ? 'desc' : 'asc'); F.sort = k; F.page = 1; save(); vPeople(); };
      th.addEventListener('click', flip); th.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); flip(); } });
    });
    f.querySelectorAll('select').forEach(x => x.addEventListener('change', () => { if (x.name === 'market') f.branch.value = ''; apply(); }));
    if ($('#pclr')) $('#pclr').addEventListener('click', () => { sessionStorage.removeItem('cc_pf'); vPeople(); });
    main.querySelectorAll('[data-pg]').forEach(b => b.addEventListener('click', () => { F.page = Number(b.dataset.pg); save(); vPeople(); }));
    main.querySelectorAll('tr.click').forEach(tr => tr.addEventListener('click', e => { if (!e.target.closest('a')) go('#/admin/person/' + tr.dataset.id); }));
  }

  async function vPerson(id) {
    const { person: p, hours, limited, seats = [] } = await get('/admin/people/' + id);
    if (limited) return vPersonReset(id, p);
    const isAdmin = roles().includes('admin');
    const brs = S.meta.branches.filter(b => b.market_id === p.market_id);
    // Linked manager (the org chart behind Ledger's "managers see their own team" rule).
    const org = can('people.edit') ? await get('/admin/org').catch(() => null) : null;
    main.innerHTML = `<a class="back" href="#/admin/people">${I.left}People</a><h1>${esc(p.first_name + ' ' + p.last_name)}</h1>
      <div class="detail even"><form class="panel" id="ef"><h2>Profile</h2>
        <div class="formgrid">
          <div class="field"><label>First name</label><input class="input" name="first_name" value="${esc(p.first_name)}" required></div>
          <div class="field"><label>Last name</label><input class="input" name="last_name" value="${esc(p.last_name)}" required></div>
          <div class="field"><label>Market</label><select class="input" name="market_id" ${isAdmin ? '' : 'disabled'}>${S.meta.markets.map(m => `<option value="${m.id}" ${m.id === p.market_id ? 'selected' : ''}>${esc(m.name)}</option>`).join('')}</select></div>
          <div class="field"><label>Branch</label><select class="input" name="branch_id"><option value="">—</option>${brs.map(b => `<option value="${b.id}" ${b.id === p.branch_id ? 'selected' : ''}>${esc(b.name)}</option>`).join('')}</select></div>
          <div class="field"><label>Department</label><select class="input" name="department_id"><option value="">—</option>${S.meta.departments.map(dd => `<option value="${dd.id}" ${dd.id === p.department_id ? 'selected' : ''}>${esc(dd.name)}</option>`).join('')}</select></div>
          <div class="field"><label>Title</label><input class="input" name="title" value="${esc(p.title || '')}"></div>
          <div class="field"><label for="pfloor">Floor</label><input class="input" id="pfloor" name="floor" value="${esc(p.floor || '')}" maxlength="20" placeholder="${p.branch === 'Midland HQ' ? 'For example 10 or Ground' : 'Headquarters only'}"><small>${p.floor ? esc(floorLabel(p.floor)) + '. ' : ''}From HR's file (Data imports). Used on shirt labels.</small></div>
          ${org ? `<div class="span"><div id="pmgr"></div><small class="muted">${p.manager_name && p.manager_name !== p.manager_link ? `HR roster says: ${esc(p.manager_name)}. ` : ''}Managers see their own team's volunteering and can ask ${esc(S.asst ? S.asst.name : 'the AI assistant')} about the people who report to them, and only them.</small></div>`
            : `<div class="field"><label>Manager</label><input class="input" value="${esc(p.manager_link || p.manager_name || '')}" disabled></div>`}
        </div>
        <small class="muted">Info last confirmed by employee: ${p.info_confirmed_at ? new Date(p.info_confirmed_at).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }) : 'never'}</small>
        <label class="toggle"><input type="checkbox" name="officer" ${p.officer ? 'checked' : ''}><span class="sw"></span><small>Bank officer</small></label>
        ${can('people.edit') ? `<label class="toggle"><input type="checkbox" name="is_manager" ${p.is_manager || p.direct_reports ? 'checked' : ''} ${p.direct_reports ? 'disabled' : ''}><span class="sw"></span><small>Manager: employees can pick ${esc(p.first_name)} as their manager${p.direct_reports ? ` (automatic: ${p.direct_reports} ${p.direct_reports === 1 ? 'person reports' : 'people report'} to ${esc(p.first_name)})` : ''}</small></label>` : ''}
        ${isAdmin ? `<label class="toggle"><input type="checkbox" name="executive" ${p.executive || p.exec_by_title ? 'checked' : ''} ${p.exec_by_title ? 'disabled' : ''}><span class="sw"></span><small>Executive: sees hours for every market on Home${p.exec_by_title ? ` (automatic from officer title ${esc(p.officer_title)})` : ''}</small></label>` : ''}
        <label class="toggle"><input type="checkbox" name="active" ${p.active ? 'checked' : ''}><span class="sw"></span><small>Active employee (turning off signs them out)</small></label>
        ${isAdmin ? `<fieldset style="border:0;padding:0;margin:0"><legend class="flabel">Roles</legend>${Object.entries(ROLE).map(([k, l]) => `<label class="toggle"><input type="checkbox" name="role" value="${k}" ${p.roles.includes(k) ? 'checked' : ''}><span class="sw"></span><small><b>${l}</b> · ${ROLE_ABOUT[k]}</small></label>`).join('')}<small class="muted">Market admins manage only the market on this person's profile.</small></fieldset>` : ''}
        ${isAdmin && (p.phone || p.personal_email || p.work_email) ? `<div id="ctc"><small class="muted">Work email: ${esc(p.work_email || '—')} · Mobile: ${esc(p.phone || '—')}${p.personal_email ? ` · Personal email: ${esc(p.personal_email)}` : ''}</small> <button class="btn ghost sm" type="button" id="ctcShow">Show (logged)</button></div>` : ''}
        <p class="err" id="ee" hidden></p><button class="btn red" type="submit">Save</button></form>
      <div style="display:flex;flex-direction:column;gap:16px">
        <div class="panel"><h2>Sign-In</h2>
          ${p.has_account ? `<p style="margin:0">Username <b>${esc(p.username)}</b>${p.must_change ? ' · <span class="pill warn">Temporary password</span>' : ''}${p.locked_until && new Date(p.locked_until) > new Date() ? ' · <span class="pill">Locked</span>' : ''}</p>` : '<p class="muted" style="margin:0">No sign-in yet.</p>'}
          ${can('people.edit') ? `<div class="btnrow"><button class="btn ghost" id="acct">${p.has_account ? 'Reset password' : 'Create sign-in'}</button>${p.username ? '<button class="btn ghost" type="button" id="unEdit">Change username</button>' : ''}</div>` : ''}<div id="acctOut"></div>
          ${can('viewas.use') && p.active && p.id !== S.me.id ? `<button class="btn ghost" type="button" id="viewAs">👁 View as ${esc(p.first_name)}</button><small class="muted">See the app exactly as ${esc(p.first_name)} does. Logged; passwords and sign-in can't be changed.</small>` : ''}
          ${p.roles.length && p.has_account ? `<p style="margin:8px 0 0">Two-step sign-in: ${p.mfa_enrolled ? '<span class="pill ok">On</span>' : '<span class="pill warn">Not set up yet</span>'}</p>${isAdmin && p.mfa_enrolled && p.id !== S.me.id ? '<button class="btn ghost sm" id="mfaReset" type="button">Reset two-step (lost phone)</button>' : ''}` : ''}</div>
        ${can('hours.approve') ? `<form class="panel" id="ahf"><h2>Add Hours</h2><div class="formgrid">
          <div class="field"><label>Date</label><input class="input" type="date" name="date" max="${S.meta.today}" required></div>
          <div class="field"><label>Hours</label><input class="input" type="number" name="hours" min="0.25" max="16" step="0.25" required></div>
          <div class="field span"><label>Organization</label><input class="input" name="org_name" maxlength="120" required></div></div>
          <p class="err" id="ahe" hidden></p><button class="btn ghost" type="submit">Add approved hours</button></form>` : ''}
        ${can('hours.approve') ? `<div class="panel" id="pseats"><h2>Board Seats</h2>
          <p class="muted" style="margin:0">Mark someone as a board member by adding their seat here (approved right away). They can then log board hours, tied to that board, from Board Service. <a href="#/admin/boards">All board members</a></p>
          ${seats.length ? `<div class="list">${seats.map(x => `<div class="row"><div class="grow"><b>${esc(x.title)}, ${esc(x.org_name)}</b><br><small class="muted">${fmtDate(x.start_date, { month: 'short', year: 'numeric' })} – ${x.is_current ? 'present' : fmtDate(x.end_date, { month: 'short', year: 'numeric' })}</small> ${STATUS[x.status] || ''}${x.status === 'approved' && x.is_current ? ' <span class="pill ok">Board member</span>' : ''}</div>${x.is_current ? `<button class="btn ghost sm" type="button" data-endseat="${x.id}">Ended</button>` : ''}</div>`).join('')}</div>` : ''}
          <form id="psf" class="formgrid"><div class="field"><label for="pso">Organization</label><input class="input" id="pso" name="org_name" maxlength="120" required></div>
            <div class="field"><label for="pst">Title</label><input class="input" id="pst" name="title" maxlength="80" placeholder="Board member, treasurer…" required></div>
            <div class="field"><label for="psd">Since</label><input class="input" type="date" id="psd" name="start_date" max="${S.meta.today}" required></div>
            <div class="field" style="align-self:end"><button class="btn ghost" type="submit">${I.plus}Add board seat</button></div></form><p class="err" id="pse" hidden></p></div>` : ''}
        <div class="panel"><h2>Hours</h2>${hours.length ? `<div class="tablewrap"><table class="stbl tight"><tbody>${hours.map(h => `<tr><td>${fmtDate(h.date, { month: 'short', day: 'numeric', year: 'numeric' })}</td><td>${esc(h.what || '')}</td><td class="num">${hrs(h.minutes)}</td><td>${STATUS[h.status]}</td></tr>`).join('')}</tbody></table></div>` : '<p class="muted" style="margin:0">None yet.</p>'}</div>
      </div></div>`;
    if (org) managerPicker($('#pmgr'), (org.managers || []).filter(x => x.id !== p.id), { label: 'Reports to', selected: p.manager_id, selectedName: p.manager_link || '', clearable: true,
      everyone: org.people.filter(x => x.id !== p.id).map(x => ({ ...x, department: x.dept })) });
    $('#ef').addEventListener('submit', async e => {
      e.preventDefault();
      const f = e.target;
      const body = { first_name: f.first_name.value, last_name: f.last_name.value, title: f.title.value, floor: f.floor.value, officer: f.officer.checked, active: f.active.checked,
        ...(f.is_manager && !f.is_manager.disabled ? { is_manager: f.is_manager.checked } : {}),
        ...(f.executive && !f.executive.disabled ? { executive: f.executive.checked } : {}),
        branch_id: f.branch_id.value || null, department_id: f.department_id.value || null,
        ...(f.manager_id ? { manager_id: f.manager_id.value ? Number(f.manager_id.value) : null } : {}) };
      if (isAdmin) { body.market_id = Number(f.market_id.value); body.roles = [...f.querySelectorAll('[name=role]:checked')].map(x => x.value); }
      if (isAdmin && body.market_id !== p.market_id) body.branch_id = null;
      try { await api('PATCH', '/admin/people/' + id, body); toast('Saved.'); vPerson(id); } catch (err) { showErr($('#ee'), err); }
    });
    if ($('#psf')) $('#psf').addEventListener('submit', async e => {
      e.preventDefault();
      try { await api('POST', `/admin/people/${id}/board-seats`, formData(e.target)); toast('Board seat added.'); vPerson(id); } catch (err) { showErr($('#pse'), err); }
    });
    main.querySelectorAll('[data-endseat]').forEach(b => b.addEventListener('click', async () => {
      if (!await ask('Mark this board seat as ended today?', { yes: 'Mark ended', danger: false })) return;
      try { await api('POST', `/admin/people/${id}/board-seats/${b.dataset.endseat}/end`); toast('Updated.'); vPerson(id); } catch (err) { toast(err.message); }
    }));
    const cs = $('#ctcShow');
    if (cs) cs.addEventListener('click', async () => {
      try {
        const c = await api('POST', `/admin/people/${id}/contact`);
        $('#ctc').innerHTML = `<small>Work email: ${esc(c.work_email || '—')} · Mobile: ${esc(c.phone || '—')}${c.personal_email ? ` · Personal email: ${esc(c.personal_email)}` : ''}</small>`;
      } catch (err) { toast(err.message); }
    });
    const va = $('#viewAs');
    if (va) va.addEventListener('click', async () => {
      if (!await ask(`View the app as ${p.first_name} ${p.last_name}? You'll see exactly what they see for up to an hour. Everything you do is logged as you, for them.`, { yes: 'View as', danger: false })) return;
      try { await api('POST', '/admin/view-as', { employee_id: id }); S.me = null; S.meta = null; S.sum = null; S.checkinShown = true; go('#/'); } catch (err) { toast(err.message); }
    });
    const mr = $('#mfaReset');
    if (mr) mr.addEventListener('click', async () => {
      if (!await ask(`Reset two-step sign-in for ${p.first_name}? Do this only after confirming it's really them (call them back at a number on file with HR). They'll set it up again at their next sign-in.`)) return;
      try { await api('POST', `/admin/people/${id}/mfa-reset`); toast('Two-step sign-in reset.'); vPerson(id); } catch (err) { toast(err.message); }
    });
    const ab = $('#acct');
    if (ab) ab.addEventListener('click', () => acctForm(id, p, ab));
    const un = $('#unEdit');
    if (un) un.addEventListener('click', () => {
      $('#acctOut').innerHTML = `<form id="unf" class="formgrid" style="margin-top:8px"><div class="field span"><label for="unv">New username</label><input class="input" id="unv" name="username" value="${esc(p.username || '')}" maxlength="40" autocapitalize="none" autocomplete="off" spellcheck="false" required></div>
        <p class="err span" id="une" hidden></p><div class="btnrow span"><button class="btn red" type="submit">Save username</button></div></form>
        <small class="muted">Their password stays the same. If they already use the app, tell them the new username.</small>`;
      $('#unf').addEventListener('submit', async e => {
        e.preventDefault();
        try { const r = await api('POST', `/admin/people/${id}/username`, { username: $('#unv').value }); toast(`Username is now ${r.username}.`); vPerson(id); } catch (err) { showErr($('#une'), err); }
      });
    });
    const ah = $('#ahf');
    if (ah) ah.addEventListener('submit', async e => {
      e.preventDefault();
      try { await api('POST', '/admin/hours', { employee_id: Number(id), ...formData(e.target) }); toast('Hours added.'); vPerson(id); } catch (err) { showErr($('#ahe'), err); }
    });
  }

  // IT help desk view: identity check and reset only.
  function vPersonReset(id, p) {
    const roleHolder = p.roles.length > 0;
    main.innerHTML = `<a class="back" href="#/admin/helpdesk">${I.left}IT Help Desk</a><h1>${esc(p.first_name + ' ' + p.last_name)}</h1>
      <div class="panel" style="max-width:620px"><dl class="facts"><dt>${I.user}Employee #</dt><dd>${esc(p.emp_no)}</dd><dt>${I.org}Market</dt><dd>${esc(p.market)}</dd><dt>${I.pin}Branch</dt><dd>${esc(p.branch || '—')}</dd><dt>${I.check}Sign-in</dt><dd>${p.has_account ? esc(p.username) : 'None yet'}${p.locked_until && new Date(p.locked_until) > new Date() ? ' · <span class="pill">Locked</span>' : ''}</dd></dl>
        <div class="note"><b>Before you reset:</b> confirm it's really them. Call them back at a number on file with HR, or check with their manager. Never reset based on an email or text alone.</div>
        ${!p.active ? '<p class="err">Marked inactive. An admin must reactivate them first.</p>' : roleHolder ? '<p class="err">This person has an admin role. Only an Administrator can reset their sign-in.</p>' : `<div class="btnrow"><button class="btn red" id="acct">${p.has_account ? 'Reset password' : 'Create sign-in'}</button><a class="btn ghost" href="#/admin/helpdesk/find/${encodeURIComponent(p.first_name + ' ' + p.last_name)}">Unlock or sign out</a></div>`}
        <div id="acctOut"></div></div>`;
    const ab = $('#acct');
    if (!ab) return;
    ab.addEventListener('click', () => acctForm(id, p, ab));
  }

  // Create sign-in / Reset password: username pre-filled from their work email (emontoya@cnbtx.com -> emontoya),
  // and an optional temporary password the admin types. Blank = the app makes a random one.
  // How the caller confirmed it's really them (same list as src/modules/helpdesk.js). The help desk and Market admins must pick one.
  const VERIFY_HOW = [['in_person', 'In person, checked their CNB badge or photo ID'], ['callback', 'Called them back at the number HR has on file'],
    ['manager', 'Their manager confirmed it is them'], ['video', 'Video call with camera on, matched their photo']];
  const verifyField = (fid, required) => `<div class="field span"><label for="${fid}">How did you confirm it's really them?</label><select class="input" id="${fid}" name="verified_how" ${required ? 'required' : ''}>
      <option value="">${required ? 'Choose one' : 'Choose one (optional for Administrators)'}</option>${VERIFY_HOW.map(([v, l]) => `<option value="${v}">${esc(l)}</option>`).join('')}</select>
      <small class="muted">Never reset from an email or text alone. This is saved in the Help Desk Log.</small></div>`;
  async function acctForm(id, p, btn) {
    const out = $('#acctOut');
    let sug = { username: p.username || '', fromEmail: false };
    try { sug = await get(`/admin/people/${id}/username-suggestion`); } catch { /* keep what we have */ }
    out.innerHTML = `<form id="acf" class="formgrid" style="margin-top:8px">
      <div class="field span"><label for="acu">Username</label><input class="input" id="acu" value="${esc(sug.username)}" maxlength="40" autocapitalize="none" autocomplete="off" spellcheck="false" required>
        <small class="muted">${sug.current ? 'Their current username. Change it only if you need to.' : sug.fromEmail ? 'From their work email. You can type a different one.' : 'No CNB work email on file, so this is first.last. You can type a different one.'}</small></div>
      ${verifyField('acv', !roles().includes('admin'))}
      <div class="field span"><label for="acp">Temporary password (optional)</label><input class="input" id="acp" type="text" maxlength="200" autocomplete="off" spellcheck="false" placeholder="Leave blank and the app makes one">
        <small class="muted">At least 10 characters with two kinds (letters, numbers, symbols). Works until they sign in and choose their own.</small></div>
      <p class="err span" id="ace" hidden></p>
      <div class="btnrow span"><button class="btn red" type="submit">${p.has_account ? 'Reset password' : 'Create sign-in'}</button><button class="btn ghost" type="button" id="acx">Cancel</button></div></form>`;
    btn.style.display = 'none';
    $('#acx').addEventListener('click', () => { out.innerHTML = ''; btn.style.display = ''; });
    $('#acf').addEventListener('submit', async e => {
      e.preventDefault();
      if (p.has_account && !await ask('Reset this password? They will be signed out everywhere.')) return;
      const username = $('#acu').value.trim();
      try {
        const r = await api('POST', `/admin/people/${id}/account`, { username: username === (sug.current || '') ? '' : username, password: $('#acp').value, verified_how: $('#acv').value });
        out.innerHTML = `<p style="margin:8px 0 4px">Give these to ${esc(p.first_name)} in person or by phone, not by email. They'll choose their own password at first sign-in.</p>
          <div>Username: <span class="pw">${esc(r.username)}</span></div>
          <div style="margin-top:6px">Temporary password: ${r.typed ? '<b>the one you typed</b>' : `<span class="pw">${esc(r.tempPassword)}</span>`}</div>
          ${r.typed ? '' : '<small class="muted">This password won\'t be shown again.</small>'}`;
      } catch (err) { showErr($('#ace'), err); }
    });
  }

  // ================= Data imports (Administrators; Marketing sees Event photos) =================
  const IMPORT_TABS = [['roster', 'Employee profiles', 'data.import'], ['org', 'Supervisors & floors', 'data.import'], ['history', 'Past events and hours', 'data.import'], ['photos', 'Event photos', 'photos.manage'],
    ['faces', 'Profile photos', 'data.import'], ['sample', 'Sample data', 'data.import'], ['log', 'Import history', 'data.import']];
  const fileB64 = file => new Promise((res, rej) => { const fr = new FileReader(); fr.onload = () => res(String(fr.result).split(',')[1] || ''); fr.onerror = () => rej(new Error('Could not read that file.')); fr.readAsDataURL(file); });
  const blobB64 = blob => fileB64(blob);
  const tbl = (head, rows) => `<div class="tablewrap"><table class="stbl tight"><thead><tr>${head.map(h => `<th>${esc(h)}</th>`).join('')}</tr></thead><tbody>${rows.join('') || `<tr><td colspan="${head.length}" class="muted">None.</td></tr>`}</tbody></table></div>`;
  const problemsTable = errs => tbl(['Row', 'Who', 'Problem'], errs.map(e => `<tr><td class="num">${e.line}</td><td>${esc(e.name || e.emp_no || '')}</td><td>${esc(e.problem)}</td></tr>`));
  async function postCsv(path, body, name) {
    const r = await fetch('/api' + path, { method: 'POST', credentials: 'same-origin', headers: { 'X-Requested-With': 'cc', 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    if (!r.ok) return toast('Download failed.');
    const url = URL.createObjectURL(await r.blob()); const a = document.createElement('a'); a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  async function vImport(tab) {
    const tabs = IMPORT_TABS.filter(t => can(t[2]));
    if (!tabs.length) return go('#/admin');
    if (!tab || !tabs.some(t => t[0] === tab)) tab = tabs[0][0];
    // Event albums share one Photos tool with Photos to approve.
    if (tab === 'photos') main.innerHTML = `<a class="back" href="#/admin">${I.left}Admin Desk</a><h1>Photos</h1>
      <div class="toolbar">${can('photos.manage') ? '<a class="chip" href="#/admin/photos">Photos to approve</a>' : ''}<span class="chip" aria-pressed="true">Event albums</span></div><div id="itab"></div>`;
    else main.innerHTML = `<a class="back" href="#/admin">${I.left}Admin Desk</a><h1>Data Imports</h1>
      <p class="muted" style="margin:0">Load CNB's real employees, past events, hours and photos. Every file is checked first and nothing is saved until you press Import. Importing the same file again won't create duplicates.</p>
      <div class="toolbar" role="tablist">${tabs.map(t => `<a class="chip" role="tab" href="#/admin/import/${t[0]}" aria-pressed="${t[0] === tab}">${esc(t[1])}</a>`).join('')}</div><div id="itab"></div>`;
    const el = $('#itab');
    ({ roster: impRoster, org: impOrg, history: impHistory, photos: impPhotos, faces: impFaces, sample: impSample, log: impLog })[tab](el);
  }

  // A file picker + Check + Import flow shared by the roster and history imports.
  function fileImport(el, { path, intro, template, options, render }) {
    el.innerHTML = `<div class="panel" style="max-width:980px">${intro}
      <div class="btnrow"><button class="btn sm ghost" id="tpl">${I.down || ''}Download template (CSV)</button></div>
      <div class="field"><label for="impf">Excel (.xlsx) or CSV file</label><input class="input" type="file" id="impf" accept=".csv,.xlsx,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"></div>
      ${options}
      <div class="btnrow"><button class="btn ghost" id="ichk" disabled>Check file</button><button class="btn red" id="igo" disabled>Import</button></div>
      <div id="iout" aria-live="polite"></div><small class="muted">The file is read on the server and not stored. Only the columns listed above are loaded.</small></div>`;
    let file = null;
    $('#tpl').addEventListener('click', () => download(`/admin/import/templates/${template}`, `${template}-template.csv`));
    const opts = () => Object.fromEntries([...el.querySelectorAll('[data-opt]')].map(i => [i.dataset.opt, i.checked]));
    el.querySelectorAll('[data-opt]').forEach(i => i.addEventListener('change', () => { $('#igo').disabled = true; $('#iout').innerHTML = ''; }));
    $('#impf').addEventListener('change', async e => {
      const f = e.target.files[0]; $('#iout').innerHTML = ''; $('#igo').disabled = true;
      if (!f) return;
      if (f.size > 8 * 1024 * 1024) { file = null; return toast('That file is over 8 MB. Split it into smaller files.'); }
      file = { name: f.name, data: await fileB64(f) }; $('#ichk').disabled = false;
    });
    const run = async commit => {
      const btn = commit ? $('#igo') : $('#ichk'); btn.disabled = true; const label = btn.textContent; btn.textContent = commit ? 'Importing…' : 'Checking…';
      try {
        const r = await api('POST', path, { file, commit, ...opts() });
        $('#iout').innerHTML = render(r, commit && r.committed);
        const dl = $('#iprob'); if (dl) dl.addEventListener('click', () => postCsv('/admin/import/errors.csv', { errors: r.summary.errors }, 'import-problems.csv'));
        $('#igo').disabled = !r.ok && !(opts().skipErrors && r.summary.valid) || (commit && r.committed);
        if (commit && r.committed) { S.meta = await get('/meta'); toast('Imported.'); }
      } catch (err) { $('#iout').innerHTML = `<p class="err">${esc(err.message)}</p>`; }
      btn.textContent = label; if (!commit) btn.disabled = false;
    };
    $('#ichk').addEventListener('click', () => run(false));
    $('#igo').addEventListener('click', async () => { if (await ask('Import this file now?', { yes: 'Import', danger: false })) run(true); });
  }

  function impRoster(el) {
    fileImport(el, {
      path: '/admin/import/roster', template: 'roster',
      intro: `<h2>Employee Profiles (HR Roster)</h2>
        <p class="muted" style="margin:0">Load every employee, including people who never use the app, so participation % is true. People are matched by employee number. Re-import any time to update titles, branches and who has left.</p>
        <p style="margin:0"><b>Columns:</b> emp_no, first_name, last_name (or one "name" column), work_email, market, branch, department, title, officer, hire_date, active, manager, manager_emp_no, is_manager (yes/no), culture_committee, previous_id. Employee number and name are required. Market can be left blank when the branch sets it. Common HR headings like "Employee ID" or "Job Title" also work.</p>
        <p class="muted" style="margin:0">People already in the app from Galaxy (numbers starting with G-) are linked to their real employee number by name, so their volunteer history stays with them. Use previous_id when two people share a name.</p>`,
      options: `<label class="toggle"><input type="checkbox" data-opt="deactivateMissing"><span class="sw"></span><small>This is the full roster: mark anyone not in the file as a former employee (they keep their hours; demo sign-ins are not touched)</small></label>`,
      render: (r, done) => {
        const s = r.summary; const A2 = { add: 'New', update: 'Update', link: 'Link to Galaxy record' };
        return `<div class="note ${s.errorCount ? '' : 'ok'}"><b>${done ? 'Imported.' : 'Check complete.'}</b> ${s.valid} of ${s.rows} rows ready · ${s.adds} new · ${s.updates} updated · ${s.links} linked to Galaxy history${s.merges ? ` (${s.merges} duplicate Galaxy records merged in)` : ''}${s.deactivations ? ` · ${s.deactivations} will be marked former employees` : ''}${s.errorCount ? ` · <b>${s.errorCount} problem(s) to fix before importing</b>` : ''}</div>
          ${s.ignoredColumns && s.ignoredColumns.length ? `<p class="muted" style="margin:0">Not loaded (the app doesn't use these columns): ${s.ignoredColumns.map(esc).join(', ')}.</p>` : ''}
          ${s.withoutEmail ? `<p class="muted" style="margin:0">${s.withoutEmail} people have no work email.</p>` : ''}
          ${s.unmatchedGalaxy ? `<p class="muted" style="margin:0">${s.unmatchedGalaxy} people from the Galaxy history didn't match anyone in this file (they may have left, or go by a different name). ${'Full roster' } marks them as former employees; their past hours still count.</p>` : ''}
          ${s.errorCount ? `<h3>Problems</h3>${problemsTable(s.errors)}<button class="btn sm ghost" id="iprob">Download problems (CSV)</button>` : ''}
          ${s.warnings.length ? `<h3>Please Check</h3><ul>${s.warnings.map(w => `<li>Row ${w.line}: ${esc(w.problem)}</li>`).join('')}</ul>` : ''}
          <h3>First Rows</h3>${tbl(['Row', 'Emp #', 'Name', 'Work email', 'Market', 'Branch', 'Department', 'Title', 'Active', 'What happens'],
            s.sample.map(x => `<tr><td class="num">${x.line}</td><td>${esc(x.emp_no)}</td><td>${esc(x.name)}</td><td>${esc(x.email || '')}</td><td>${esc(x.market)}</td><td>${esc(x.branch || '')}</td><td>${esc(x.department || '')}</td><td>${esc(x.title || '')}${x.officer_title ? `<br><small class="muted">${esc(x.officer_title)}</small>` : ''}</td><td>${x.active ? 'Yes' : 'No'}</td><td>${A2[x.action]}${x.link_from ? ` (${esc(x.link_from)})` : ''}</td></tr>`))}`;
      }
    });
  }

  // Supervisors and floors from HR's "Active Employees and Supervisors" file: updates only who people report to and their floor.
  function impOrg(el) {
    el.innerHTML = `<div class="panel" style="max-width:980px"><h2>Supervisors &amp; Floors (from HR)</h2>
      <p class="muted" style="margin:0">Upload HR's active employees file with each person's supervisor and headquarters floor. This updates only <b>who each person reports to</b> and <b>their floor</b>; names, titles and branches stay as they are (use Employee profiles for those). People are matched by work email, then employee number, then name.</p>
      <p style="margin:0"><b>Columns read:</b> work email (or employee number, or name), supervisor (HR's "Supervisor_Primary" works, as LAST, FIRST), floor ("HeadquarterFloor#" works: 10th, 2nd, Ground). Phone numbers and other columns are ignored.</p>
      <div class="field"><label for="impf">Excel (.xlsx) or CSV file</label><input class="input" type="file" id="impf" accept=".csv,.xlsx,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"></div>
      <label class="toggle"><input type="checkbox" id="hqOnly" checked><span class="sw"></span><small>Floors for Midland HQ people only (remote and other branches get no floor, even if HR lists one)</small></label>
      <div class="btnrow"><button class="btn ghost" id="ichk" disabled>Check file</button><button class="btn red" id="igo" disabled>Import</button></div>
      <div id="iout" aria-live="polite"></div><small class="muted">The file is read on the server and not stored. Every import can be undone from Import history.</small></div>`;
    let file = null; const tops = {};
    const reset = () => { $('#igo').disabled = true; $('#iout').innerHTML = ''; };
    $('#hqOnly').addEventListener('change', reset);
    $('#impf').addEventListener('change', async e => {
      const f = e.target.files[0]; reset(); if (!f) return;
      if (f.size > 8 * 1024 * 1024) { file = null; return toast('That file is over 8 MB.'); }
      file = { name: f.name, data: await fileB64(f) }; $('#ichk').disabled = false;
    });
    const render = (r, done) => {
      const s = r.summary;
      const ch = s.changes.filter(x => x.manager || x.floor);
      return `<div class="note ${s.loopsOpen || s.unmatched.length ? '' : 'ok'}"><b>${done ? 'Imported.' : 'Check complete.'}</b> ${s.matched} of ${s.rows} rows matched · ${s.supervisorsLinked} supervisors found · ${s.managerChanges} manager changes · ${s.floorChanges} floors set${s.floorCleared ? ` · ${s.floorCleared} floors cleared` : ''}${s.floorSkipped ? ` · ${s.floorSkipped} floors outside Midland HQ not loaded` : ''}${s.loopsOpen ? ` · <b>${s.loopsOpen} reporting loop${s.loopsOpen === 1 ? '' : 's'} to settle before importing</b>` : ''}</div>
        ${s.loops.length ? `<h3>Reporting Loops</h3><p class="muted" style="margin:0">These people are listed as reporting to each other. Pick who is at the top; that person won't have a manager in the app.</p>
          ${s.loops.map(l => `<div class="field"><label>${l.people.map(x => esc(x.name)).join(' ↔ ')}</label><select class="input" data-loop="${esc(l.key)}"><option value="">Who is at the top?</option>${l.people.map(x => `<option value="${x.id}" ${l.top === x.id ? 'selected' : ''}>${esc(x.name)}${x.title ? ` (${esc(x.title)})` : ''}</option>`).join('')}</select></div>`).join('')}` : ''}
        ${s.unmatched.length ? `<h3>Not Matched (skipped)</h3>${problemsTable(s.unmatched)}` : ''}
        ${s.supervisorProblems.length ? `<h3>Supervisors Not Found (skipped)</h3>${tbl(['Supervisor in file', 'Rows', 'Problem'], s.supervisorProblems.map(x => `<tr><td>${esc(x.name)}</td><td class="num">${x.count}</td><td>${esc(x.problem)}</td></tr>`))}` : ''}
        ${s.warnings.length ? `<h3>Please Check</h3><ul>${s.warnings.map(w => `<li>Row ${w.line}: ${esc(w.problem)}</li>`).join('')}</ul>` : ''}
        ${s.outsideHq.length ? `<h3>Floors Outside Midland HQ</h3><p class="muted" style="margin:0">HR lists a floor for these people, but their branch isn't Midland HQ.${s.hqOnly ? ' They get no floor.' : ' They will be loaded because "Floors for Midland HQ people only" is off.'}</p>${tbl(['Name', 'Branch', 'Floor'], s.outsideHq.map(x => `<tr><td>${esc(x.name)}</td><td>${esc(x.branch || '')}</td><td>${esc(floorLabel(x.floor))}</td></tr>`))}` : ''}
        ${s.ignoredColumns && s.ignoredColumns.length ? `<p class="muted" style="margin:0">Not loaded: ${s.ignoredColumns.map(esc).join(', ')}.</p>` : ''}
        <h3>What Changes (${ch.length})</h3>${tbl(['Name', 'Branch', 'Reports to', 'Floor'], ch.map(x => `<tr><td>${esc(x.name)}</td><td>${esc(x.branch)}</td><td>${x.manager ? `${x.manager.from ? `<s class="muted">${esc(x.manager.from)}</s> → ` : ''}${x.manager.to ? esc(x.manager.to) : '<i>No manager (top)</i>'}` : '<span class="muted">No change</span>'}</td><td>${x.floor ? `${x.floor.from ? `<s class="muted">${esc(floorLabel(x.floor.from))}</s> → ` : ''}${x.floor.to ? esc(floorLabel(x.floor.to)) : '<i>Cleared</i>'}` : '<span class="muted">No change</span>'}</td></tr>`))}`;
    };
    const run = async commit => {
      const btn = commit ? $('#igo') : $('#ichk'); btn.disabled = true; const label = btn.textContent; btn.textContent = commit ? 'Importing…' : 'Checking…';
      try {
        const r = await api('POST', '/admin/import/org', { file, commit, floorScope: $('#hqOnly').checked ? 'hq' : 'all', tops });
        $('#iout').innerHTML = render(r, commit && r.committed);
        $('#iout').querySelectorAll('[data-loop]').forEach(sel => sel.addEventListener('change', () => { tops[sel.dataset.loop] = Number(sel.value) || null; run(false); }));
        $('#igo').disabled = !r.ok || (commit && r.committed);
        if (commit && r.committed) toast('Supervisors and floors updated.');
      } catch (err) { $('#iout').innerHTML = `<p class="err">${esc(err.message)}</p>`; }
      btn.textContent = label; if (!commit) btn.disabled = false;
    };
    $('#ichk').addEventListener('click', () => run(false));
    $('#igo').addEventListener('click', async () => { if (await ask('Update supervisors and floors from this file?', { yes: 'Import', danger: false })) run(true); });
  }

  const PKIND = { volunteer: 'Volunteer (nonprofit)', bank: 'CNB volunteer event', board: 'Board service', evening: 'Evening dinner or event', luncheon: 'Luncheon', social: 'Off-the-clock event', training: 'Training' };
  function pointsPreview(pts) {
    const ks = Object.keys(PKIND).filter(k => pts && pts[k]);
    if (!ks.length) return '';
    const tot = ks.reduce((a, k) => a + pts[k].points, 0);
    const noTime = ks.reduce((a, k) => a + (pts[k].noTime || 0), 0);
    return `<h3>Points These Rows Will Earn</h3>${tbl(['Kind', 'Rows', 'Hours', 'Points'], ks.map(k => `<tr><td>${PKIND[k]}</td><td class="num">${pts[k].rows}</td><td class="num">${n2(pts[k].hours)}</td><td class="num">${n2(pts[k].points)}</td></tr>`).concat(`<tr><td><b>Total</b></td><td></td><td></td><td class="num"><b>${n2(tot)}</b></td></tr>`))}
      ${noTime ? `<small class="muted">${noTime} volunteer row${noTime === 1 ? ' has' : 's have'} no start and end time. Weekday rows without times count at the work-hours rate (0.75); add start_time and end_time to split work and after-hours time.</small>` : ''}`;
  }
  async function removeYearPanel(box) {
    const yr = Number(S.meta.today.slice(0, 4));
    box.innerHTML = `<div class="panel" style="max-width:980px"><h2>Remove a Year's Hours</h2>
      <p class="muted" style="margin:0">Use this before uploading a corrected file for a year. It removes that year's hours, friends-and-family hours and event attendance, and past events that came in with an upload. The Galaxy history will not reload the year.</p>
      <div class="btnrow"><div class="field" style="margin:0"><label for="ryY">Year</label><select class="input" id="ryY">${[yr, yr - 1, yr - 2].map(y => `<option>${y}</option>`).join('')}</select></div>
        <div class="field" style="margin:0"><label for="ryS">What to remove</label><select class="input" id="ryS"><option value="imported">Uploaded and Galaxy hours only (keep hours logged in the app)</option><option value="all">Everything in that year, including kiosk and self-logged hours</option></select></div></div>
      <div id="ryOut" aria-live="polite"></div></div>`;
    const show = async () => {
      const y = $('#ryY').value, sc = $('#ryS').value;
      const r = await get(`/admin/import/year/${y}?scope=${sc}`);
      const c = r.counts;
      $('#ryOut').innerHTML = `<p style="margin:8px 0">${y}: <b>${c.hours.n.toLocaleString('en-US')} hour records (${n1(c.hours.h)} hours)</b>, ${c.guests} friends-and-family records, ${c.boardHours || 0} board service records and ${c.eventHours} event attendance records will be removed.${c.kept && c.kept.n ? ` ${c.kept.n} hour records logged in the app (${n1(c.kept.h)} hours) stay.` : ''} This can't be undone.</p>
        <div class="btnrow"><input class="input" id="ryC" placeholder="Type DELETE ${y}" style="max-width:220px" aria-label="Type DELETE ${y} to confirm"><button class="btn red" id="ryGo" ${c.hours.n + c.guests + c.eventHours + (c.boardHours || 0) ? '' : 'disabled'}>Remove ${y}</button></div>`;
      $('#ryGo').addEventListener('click', async () => {
        try {
          const x = await api('POST', `/admin/import/year/${y}/remove`, { scope: sc, confirm: $('#ryC').value });
          toast(`Removed ${x.result.hours} hour records from ${y}.`); S.meta = await get('/meta'); show();
        } catch (err) { toast(err.message); }
      });
    };
    $('#ryY').addEventListener('change', show); $('#ryS').addEventListener('change', show); show().catch(err => { $('#ryOut').innerHTML = `<p class="err">${esc(err.message)}</p>`; });
  }
  function impHistory(el) {
    fileImport(el, {
      path: '/admin/import/history', template: 'history',
      intro: `<h2>Past Events and Volunteer Hours</h2>
        <p class="muted" style="margin:0">Load past volunteering from Galaxy or a spreadsheet. Each row is one person at one event.</p>
        <p style="margin:0"><b>Columns:</b> date, event, hours, and who: emp_no, email, or first_name + last_name. Optional: organization, type, brought_by, market, start_time, end_time, record_id.</p>
        <ul class="muted" style="margin:0;padding-left:18px"><li>Volunteer hours: an event named "Nonprofit | Event", or type volunteer or CNB event.</li>
        <li>Events that earn points but are never volunteer hours: type <b>evening event</b> (or dinner, banquet, ticketed), <b>luncheon</b>, or <b>off the clock</b>. Without a type column, names with "Off the Clock", "luncheon", "dinner", "banquet" or "gala" count as events. Sponsorships and everything else are skipped.</li>
        <li>Board service: type <b>board</b>. Kept apart from volunteer hours, with its own line in Points.</li>
        <li>Add start_time and end_time so points can split time during work hours (Mon to Fri, 8 to 5) from after hours.</li>
        <li>Only @cnbtx.com emails are employees. Other emails become anonymous Friends and family records (no names saved), credited to the brought_by employee when given.</li>
        <li>Rows already in the app (same person, date and hours) are skipped, so the Galaxy history already loaded won't double.</li></ul>`,
      options: `<label class="toggle"><input type="checkbox" data-opt="createEvents" checked><span class="sw"></span><small>Create past events from the event names and dates (shows them under Events)</small></label>
        <label class="toggle"><input type="checkbox" data-opt="addFormer"><span class="sw"></span><small>Add people who aren't on the roster as former employees (needs first and last name)</small></label>
        <label class="toggle"><input type="checkbox" data-opt="skipErrors"><span class="sw"></span><small>Import the good rows and skip rows with problems</small></label>`,
      render: (r, done) => {
        const s = r.summary; const res = r.result || {};
        const yrs = Object.keys({ ...s.hoursByYear, ...(s.inApp || {}) }).sort();
        return `<div class="note ${s.errorCount ? '' : 'ok'}"><b>${done ? `Imported: ${res.hoursAdded} hour records, ${res.boardHoursAdded ? res.boardHoursAdded + ' board service records, ' : ''}${res.eventHoursAdded || 0} event attendance records, ${res.guestsAdded} friends-and-family records, ${res.eventsCreated} events.` : 'Check complete.'}</b>
            ${s.rows} rows · ${s.newRecords} new (${s.employeeRecords} volunteer, ${s.boardRecords ? s.boardRecords + ' board service, ' : ''}${s.eventRecords || 0} event attendance, ${s.guestRecords} friends and family) · ${s.events} events · ${s.alreadyImported} already imported · ${s.duplicates} already in the app · ${s.notVolunteer} not counted (skipped)${s.zeroHours ? ` · ${s.zeroHours} with 0 hours` : ''}${s.formerEmployees ? ` · ${s.formerEmployees} former employees to add` : ''}${s.errorCount ? ` · <b>${s.errorCount} problem(s)</b>` : ''}</div>
          ${yrs.length ? `<h3>Employee Volunteer Hours by Year</h3>${tbl(['Year', 'In the app now', 'New from this file', 'Total after import'], yrs.map(y => { const a = (s.inApp || {})[y] || 0, b = done ? 0 : (s.hoursByYear[y] || 0); return `<tr><td>${y}</td><td class="num">${n1(a)}</td><td class="num">${done ? '—' : n1(b)}</td><td class="num">${n1(a + b)}</td></tr>`; }))}
            <small class="muted">2025 should tie to the year-end total of 2,316.25 hours. The Galaxy history loaded at start-up shows 2,327.75; the 11.5-hour difference is branch adjustments not tied to a person.</small>
            ${Object.keys(s.estimates || {}).length ? `<small class="muted" style="display:block">Estimated hours (admin adjustments, not in the numbers above or in any report): ${Object.entries(s.estimates).map(([y, h]) => `${y}: ${n1(h)}`).join(', ')}.</small>` : ''}` : ''}
          ${done ? '' : pointsPreview(s.points)}
          ${s.errorCount ? `<h3>Problems</h3>${problemsTable(s.errors)}<button class="btn sm ghost" id="iprob">Download problems (CSV)</button>` : ''}
          ${s.sample.length ? `<h3>First New Rows</h3>${tbl(['Row', 'Date', 'Who', 'Organization', 'Event', 'Hours', 'Type', 'Points'], s.sample.map(x => `<tr><td class="num">${x.line}</td><td>${esc(x.date)}</td><td>${esc(x.who)}</td><td>${esc(x.org || '')}</td><td>${esc(x.event)}</td><td class="num">${n1(x.hours)}</td><td>${PKIND[x.type === 'community' ? 'volunteer' : x.type] || ''}</td><td class="num">${x.points == null ? '' : n2(x.points)}</td></tr>`))}` : ''}
          ${done ? '<p class="muted">Changed your mind? Undo this import under Import history.</p>' : ''}`;
      }
    });
    const ry = document.createElement('div'); ry.style.marginTop = '16px'; el.appendChild(ry); removeYearPanel(ry);
  }

  // ---------- photos: resize in the browser (also strips camera and GPS data) ----------
  const IMG_RX = /\.(jpe?g|png|heic|heif|webp|gif)$/i;
  async function decode(file) {
    try { return await createImageBitmap(file, { imageOrientation: 'from-image' }); } catch (e) { /* fall back to <img>, e.g. HEIC in Safari */ }
    const url = URL.createObjectURL(file);
    try { const img = new Image(); img.src = url; await img.decode(); return img; } finally { setTimeout(() => URL.revokeObjectURL(url), 5000); }
  }
  function toJpeg(src, max, quality, square) {
    const w0 = src.width, h0 = src.height;
    let sx = 0, sy = 0, sw = w0, sh = h0;
    if (square) { const m = Math.min(w0, h0); sx = (w0 - m) / 2; sy = (h0 - m) * (square === 'face' && h0 > w0 ? 0.2 : 0.5); sw = sh = m; }
    const k = Math.min(1, max / Math.max(sw, sh)); const w = Math.round(sw * k), h = Math.round(sh * k);
    const cv = document.createElement('canvas'); cv.width = w; cv.height = h;
    const cx = cv.getContext('2d'); cx.fillStyle = '#fff'; cx.fillRect(0, 0, w, h); cx.drawImage(src, sx, sy, sw, sh, 0, 0, w, h);
    return new Promise(res => cv.toBlob(b => res({ blob: b, w, h }), 'image/jpeg', quality));
  }
  async function sha256(file) { const d = await crypto.subtle.digest('SHA-256', await file.arrayBuffer()); return [...new Uint8Array(d)].map(b => b.toString(16).padStart(2, '0')).join(''); }
  async function photoDate(file) {
    try {
      const t = new TextDecoder('latin1').decode(await file.slice(0, 131072).arrayBuffer());
      const m = /(\d{4}):(\d{2}):(\d{2}) \d{2}:\d{2}:\d{2}/.exec(t);
      if (m && m[1] > '1990') return `${m[1]}-${m[2]}-${m[3]}`;
    } catch (e) { /* no date */ }
    return null;
  }
  async function preparePhoto(file) {
    const src = await decode(file);
    const full = await toJpeg(src, 1400, 0.82); const th = await toJpeg(src, 480, 0.75);
    if (src.close) src.close();
    return { sha: await sha256(file), file_name: file.name.slice(0, 200), taken_on: await photoDate(file), width: full.w, height: full.h, full: await blobB64(full.blob), thumb: await blobB64(th.blob) };
  }
  // Upload a list of {file, album} with 3 at a time. Returns counts.
  async function uploadPhotos(jobs, batch, onProgress) {
    const out = { added: 0, skipped: 0, failed: [], dates: {} }; let i = 0, done = 0;
    const worker = async () => {
      while (i < jobs.length) {
        const j = jobs[i++];
        try {
          const p = await preparePhoto(j.file);
          // The app can be briefly unreachable (an update restarting it, a dropped connection): wait and try again, so
          // a short blip doesn't leave a run of photos behind. Photos already saved are never duplicated.
          let r;
          for (let t = 0; ; t++) {
            try { r = await api('POST', `/admin/import/albums/${j.album}/photos`, { ...p, batch, sort: j.sort || 0 }); break; }
            catch (e) {
              const blip = !e.status || e.status >= 500 || e.status === 429;
              if (!blip || t >= 4) { if (blip) e.message = "the app couldn't be reached (it may have been restarting). Upload the same folder again: photos already saved are skipped"; else if (e.status === 413) e.message = 'this photo is too large to send'; throw e; }
              await new Promise(res => setTimeout(res, [3, 8, 15, 30][t] * 1000));
            }
          }
          if (r.added) out.added++; else out.skipped++;
          if (p.taken_on && (!out.dates[j.album] || p.taken_on < out.dates[j.album])) out.dates[j.album] = p.taken_on;
        } catch (e) { out.failed.push(`${j.label || j.file.name}: ${/decode|source|Image/i.test(e.message) || e.name === 'EncodingError' ? "this browser can't open that file type (try Safari for HEIC, or convert to JPG)" : e.message}`); }
        done++; onProgress(done, jobs.length, out);
      }
    };
    await Promise.all([worker(), worker(), worker()]);
    return out;
  }
  const progressHtml = (d, n, o) => `<div class="prog"><span style="width:${n ? Math.round(d / n * 100) : 0}%"></span></div><small>${d} of ${n} photos · ${o.added} added · ${o.skipped} already there · ${o.failed.length} couldn't be read</small>`;

  // After an upload, read the faces in the new photos right here so Find Me is up to date (Dec 16 2026: no separate Face
  // Groups step). Needs the face finder and Face Groups access; if either is missing, Face Groups can still do it later.
  async function findFacesAfterUpload(albums, el) {
    if (!window.CC_FACES || !window.CC_FACES.scanAlbums || !can('findme.group') || !albums.length) return;
    const box = document.createElement('div'); box.className = 'note'; el.appendChild(box);
    const show = t => { box.innerHTML = `<b>Finding faces for Find Me.</b> Keep this page open. <small class="muted">${esc(t)}</small>`; };
    show('Starting…');
    try {
      const r = await window.CC_FACES.scanAlbums([...new Set(albums)].map(a => 'u-' + a), show);
      box.className = 'note ok'; box.innerHTML = `<b>Find Me is up to date.</b> ${r.faces} faces found in ${r.n} photos. Name new faces in <a href="#/admin/faces">Face Groups</a>.`;
    } catch (err) { box.innerHTML = `Faces weren't read (${esc(err.message)}). Open <a href="#/admin/faces">Face Groups</a> to check these albums later.`; }
  }
  async function impPhotos(el) {
    const [{ rows }, { sources }] = await Promise.all([get('/admin/import/albums'), get('/admin/import/gallery-sources')]);
    const mopts = sel => S.meta.markets.map(m => `<option value="${m.id}" ${m.name === sel ? 'selected' : ''}>${esc(m.name)}</option>`).join('');
    el.innerHTML = `<div class="panel" style="max-width:980px"><h2>Bulk Upload by Event</h2>
        <p class="muted" style="margin:0">Pick your <b>CNB 2026</b> folder (or any folder of event folders). Each event folder becomes an album, using only the photos in its <b>Final</b> folder. Event folders without a Final folder start unticked. Photos are resized to 1,400 px and camera and GPS details are removed before upload. Albums start as drafts; only you and Marketing see them until you publish.</p>
        <div class="field"><label for="pdir">Folder of event folders</label><input class="input" type="file" id="pdir" webkitdirectory multiple></div>
        <div id="pplan"></div></div>
      <div class="panel" style="max-width:980px"><h2>Add Photos to One Event</h2>
        <div class="formgrid"><div class="field"><label for="palb">Album</label><select class="input" id="palb"><option value="">New album…</option>${rows.map(a => `<option value="${a.id}">${esc(a.title)}${a.event_date ? ' · ' + fmtDate(a.event_date, { month: 'short', day: 'numeric', year: 'numeric' }) : ''}</option>`).join('')}</select></div>
          <div class="field" id="pnew"><label for="ptitle">New album name</label><input class="input" id="ptitle" maxlength="120" placeholder="e.g. Food Bank, December"></div>
          <div class="field"><label for="pdate">Event date</label><input class="input" type="date" id="pdate"></div>
          <div class="field"><label for="pmkt">Market</label><select class="input" id="pmkt">${mopts('Permian Basin')}</select></div></div>
        <div class="field"><label for="pfiles">Photos</label><input class="input" type="file" id="pfiles" multiple accept="image/*,.heic,.heif"></div>
        <button class="btn red" id="pone" disabled>Upload</button><div id="pone-out"></div></div>
      <div class="panel" style="max-width:980px" id="alist"></div>`;
    const drawAlbums = async list => {
      const rows2 = list || (await get('/admin/import/albums')).rows;
      $('#alist').innerHTML = `<h2>Albums</h2>${tbl(['', 'Album', 'Date', 'Market', 'Photos', 'Size', 'Status'], rows2.map(a => `<tr class="click" data-album="${a.id}"><td>${a.cover ? `<img class="thumb" alt="" src="/api/photos/${a.cover}?size=t" loading="lazy">` : ''}</td><td><a href="#/admin/album/${a.id}">${esc(a.title)}</a>${a.source ? `<br><small class="muted">${esc(a.source)}</small>` : ''}</td><td>${a.event_date ? esc(fmtDate(a.event_date, { month: 'short', day: 'numeric', year: 'numeric' })) : '—'}</td><td>${esc(a.market || '')}</td><td class="num">${a.photos}</td><td class="num">${n1(Number(a.bytes) / 1048576)} MB</td><td>${a.status === 'published' ? '<span class="pill ok">Published</span>' : '<span class="pill warn">Draft</span>'}</td></tr>`))}
        <small class="muted">The 2026 albums already in the Photo Gallery (${sources.length}) are built into the app and aren't listed here.</small>`;
      $('#alist').querySelectorAll('[data-album]').forEach(tr => tr.addEventListener('click', e => { if (e.target.tagName !== 'A') go('#/admin/album/' + tr.dataset.album); }));
    };
    drawAlbums(rows);
    $('#palb').addEventListener('change', e => { $('#pnew').hidden = !!e.target.value; });
    $('#pfiles').addEventListener('change', e => { $('#pone').disabled = !e.target.files.length; });
    $('#pone').addEventListener('click', async () => {
      const files = [...$('#pfiles').files].filter(f => IMG_RX.test(f.name));
      if (!files.length) return toast('Pick some photos first.');
      $('#pone').disabled = true;
      try {
        let album = $('#palb').value;
        if (!album) album = (await api('POST', '/admin/import/albums', { title: $('#ptitle').value, event_date: $('#pdate').value || null, market_id: $('#pmkt').value })).id;
        const { batch } = await api('POST', '/admin/import/photo-batch', { label: 'Photos for one event', albums: 1 });
        const o = await uploadPhotos(files.map((f, k) => ({ file: f, album, sort: k })), batch, (d, n, x) => { $('#pone-out').innerHTML = progressHtml(d, n, x); });
        await api('POST', `/admin/import/photo-batch/${batch}/done`, { failed: o.failed.length });
        if (!$('#palb').value && !$('#pdate').value && o.dates[album]) await api('PATCH', `/admin/import/albums/${album}`, { event_date: o.dates[album] });
        $('#pone-out').innerHTML = `<div class="note ${o.failed.length ? '' : 'ok'}"><b>Done.</b> ${o.added} added, ${o.skipped} already there.${o.failed.length ? `<br>${o.failed.map(esc).join('<br>')}` : ''}</div><a class="btn sm ghost" href="#/admin/album/${album}">Open album to review and publish</a>`;
        drawAlbums();
        if (o.added) await findFacesAfterUpload([album], $('#pone-out'));
      } catch (err) { toast(err.message); }
      $('#pone').disabled = false;
    });
    $('#pdir').addEventListener('change', e => planFolder([...e.target.files], sources, mopts, drawAlbums));
  }

  // Group a picked folder into events: <root>/<MM>/<Event>/(Final/)photo.jpg or <root>/<Event>/photo.jpg
  // "Final", "FINAL", "FInal " (trailing space) all count as the Final folder.
  const FINAL_RX = /^\s*final\s*$/i;
  const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  function planFolder(all, builtIn, mopts, drawAlbums) {
    const ev = new Map();
    const VID_RX = /\.(mp4|mov|m4v|avi|mts)$/i;
    const segs = f => (f.webkitRelativePath || f.name).split('/');
    // With month folders (CNB 2026/02, 03 ...), only month/event folders count: loose files in a month folder and
    // other top-level folders (videos, CNB history) are left out.
    const hasMonths = all.some(f => { const g = segs(f); return g.length > 3 && /^\d{1,2}$/.test(g[1]); });
    const videoOnly = new Map();
    for (const f of all) {
      if (f.name.startsWith('._') || f.name.startsWith('.') || f.size === 0) continue; // macOS AppleDouble / hidden files
      const seg = segs(f);
      const root = seg.length > 1 ? seg[0] : ''; const dirs = seg.slice(1, -1);
      let month = '', name;
      if (dirs.length && /^\d{1,2}$/.test(dirs[0])) { month = dirs[0].padStart(2, '0'); name = dirs[1] || ''; } else name = dirs[0] || root || 'Photos';
      if (hasMonths && (!month || dirs.length < 2)) continue;
      name = name.trim();
      if (!name || FINAL_RX.test(name)) name = root || 'Photos';
      const key = `${month}/${name}`;
      if (!IMG_RX.test(f.name)) { if (VID_RX.test(f.name)) videoOnly.set(key, { month, name, root, videos: (videoOnly.get(key)?.videos || 0) + 1 }); continue; }
      if (!ev.has(key)) ev.set(key, { key, month, name, root, final: [], other: [] });
      (dirs.some(d => FINAL_RX.test(d)) ? ev.get(key).final : ev.get(key).other).push(f);
    }
    for (const k of ev.keys()) videoOnly.delete(k);
    const list = [...ev.values()].sort((a, b) => a.key.localeCompare(b.key));
    const yr = (list[0] && /20\d\d/.exec(list[0].root)) ? /20\d\d/.exec(list[0].root)[0] : S.meta.today.slice(0, 4);
    const built = new Set(builtIn.map(s => s.toLowerCase()));
    list.forEach(x => {
      x.files = x.final.length ? x.final : x.other;
      x.inGallery = built.has(`${x.month}/${x.name}`.toLowerCase());
      // Eddie's rule (Dec 14): only photos in a Final folder are uploaded. Events without one start unchecked
      // (they are on the audit list for review); an admin can still tick one on purpose.
      x.use = !x.inGallery && x.final.length > 0;
      x.source = [x.root, x.month, x.name].filter(Boolean).join('/');
      x.title = x.name.replace(/[_-]+/g, ' ').replace(/\s+/g, ' ').trim();
    });
    // The same event name in several months (Off the Clock, Summer Mummers) gets the month added so albums are told apart.
    const seen = {}; list.forEach(x => { const t = x.title.toLowerCase(); seen[t] = (seen[t] || 0) + 1; });
    list.forEach(x => { if (seen[x.title.toLowerCase()] > 1 && x.month && MONTHS[+x.month - 1]) x.title += `, ${MONTHS[+x.month - 1]}`; });
    const total = () => list.filter(x => x.use).reduce((s, x) => s + x.files.length, 0);
    $('#pplan').innerHTML = !list.length ? '<p class="err">No photos found in that folder.</p>' : `<h3>${list.length} Event Folders Found</h3>
      ${tbl(['Use', 'Album name', 'Folder', 'Photos', 'Market', 'Note'], list.map((x, k) => `<tr><td><input type="checkbox" data-use="${k}" ${x.use ? 'checked' : ''} aria-label="Upload ${esc(x.name)}"></td>
        <td><input class="input" data-title="${k}" value="${esc(x.title)}" maxlength="120"></td><td><small>${esc(x.source)}</small></td><td class="num">${x.files.length}</td>
        <td><select class="input" data-mkt="${k}">${mopts(/lubbock|ttu/i.test(x.name) ? 'Lubbock' : /dallas|dfw|fort worth/i.test(x.name) ? 'Dallas' : 'Permian Basin')}</select></td>
        <td><small>${x.inGallery ? 'Already in the Photo Gallery' : x.final.length ? `Final folder (${x.other.length} others ignored)` : 'No Final folder: not uploaded unless you tick it'}</small></td></tr>`))}
      <div class="btnrow"><button class="btn red" id="pgo">Upload <span id="pcount">${total()}</span> photos</button>${list.some(x => !x.final.length) || videoOnly.size ? `<button class="btn" id="pmiss" type="button">Download the list of folders without a Final (${list.filter(x => !x.final.length).length + videoOnly.size})</button>` : ''}</div><div id="pprog" aria-live="polite"></div>`;
    // A checklist of event folders with no Final folder, so they can be exported and picked again later.
    const miss = $('#pmiss');
    if (miss) miss.addEventListener('click', () => {
      const cell = v => `"${String(v).replace(/"/g, '""')}"`;
      const path = x => [x.root, x.month, x.name].filter(Boolean).join('/');
      const rows = [...list.filter(x => !x.final.length).map(x => [x.month, x.name, x.other.length, path(x), 'Photos, no Final folder']),
        ...[...videoOnly.values()].map(x => [x.month, x.name, 0, path(x), `Video only (${x.videos})`])]
        .sort((a, b) => `${a[0]}/${a[1]}`.localeCompare(`${b[0]}/${b[1]}`)).map(r => r.map(cell).join(','));
      const csv = ['Month,Event folder,Photos outside Final,Folder path,Note', ...rows].join('\r\n');
      const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv' }));
      a.download = 'Event folders without a Final folder.csv'; document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(a.href), 5000);
    });
    $('#pplan').querySelectorAll('[data-use]').forEach(c => c.addEventListener('change', () => { list[c.dataset.use].use = c.checked; $('#pcount').textContent = total(); }));
    const go2 = $('#pgo'); if (!go2) return;
    go2.addEventListener('click', async () => {
      const chosen = list.filter((x, k) => { x.title = $(`[data-title="${k}"]`).value.trim() || x.name; x.market = $(`[data-mkt="${k}"]`).value; return x.use; });
      if (!chosen.length) return toast('Pick at least one event.');
      if (!await ask(`Upload ${total()} photos into ${chosen.length} draft album(s)? You can leave this page open and keep working in another tab.`, { yes: 'Upload', danger: false })) return;
      go2.disabled = true;
      try {
        const { batch } = await api('POST', '/admin/import/photo-batch', { label: `Folder ${chosen[0].root || ''}`.trim(), albums: chosen.length });
        const jobs = [];
        for (const x of chosen) {
          const a = await api('POST', '/admin/import/albums', { title: x.title, market_id: x.market, source: x.source,
            event_date: x.month ? `${yr}-${x.month}-01` : null });
          x.album = a.id; x.existing = a.existing;
          x.files.sort((p, q2) => p.name.localeCompare(q2.name)).forEach((f, k) => jobs.push({ file: f, album: a.id, sort: k, label: `${x.name}/${f.name}` }));
        }
        const o = await uploadPhotos(jobs, batch, (d, n, r2) => { $('#pprog').innerHTML = progressHtml(d, n, r2); });
        await api('POST', `/admin/import/photo-batch/${batch}/done`, { failed: o.failed.length });
        for (const x of chosen) if (!x.existing && o.dates[x.album]) await api('PATCH', `/admin/import/albums/${x.album}`, { event_date: o.dates[x.album] });
        $('#pprog').innerHTML = `<div class="note ${o.failed.length ? '' : 'ok'}"><b>Done.</b> ${o.added} photos added to ${chosen.length} draft album(s), ${o.skipped} were already there.${o.failed.length ? `<br>${o.failed.length} couldn't be read:<br>${o.failed.slice(0, 40).map(esc).join('<br>')}` : ''}</div>
          <p class="muted">Event dates come from the photos' camera dates. Open each album below to check it, confirm photo releases, and publish.</p>`;
        drawAlbums();
        if (o.added) await findFacesAfterUpload(chosen.map(x => x.album), $('#pprog'));
      } catch (err) { toast(err.message); go2.disabled = false; }
    });
  }

  async function vAlbum(id) {
    const { album: a, photos } = await get('/admin/import/albums/' + id);
    main.innerHTML = `<a class="back" href="#/admin/import/photos">${I.left}Event photos</a><h1>${esc(a.title)}</h1>
      <div class="panel" style="max-width:980px"><form id="af" class="formgrid">
        <div class="field"><label for="at">Album name</label><input class="input" id="at" name="title" maxlength="120" value="${esc(a.title)}" required></div>
        <div class="field"><label for="ad">Event date</label><input class="input" type="date" id="ad" name="event_date" value="${esc(a.event_date || '')}"></div>
        <div class="field"><label for="am">Market</label><select class="input" id="am" name="market_id">${S.meta.markets.map(m => `<option value="${m.id}" ${m.id === a.market_id ? 'selected' : ''}>${esc(m.name)}</option>`).join('')}</select></div>
        <div class="btnrow" style="align-self:end"><button class="btn ghost" type="submit">Save</button></div></form>
        ${a.source ? `<small class="muted">From folder ${esc(a.source)}</small>` : ''}
        <div class="note ${a.status === 'published' ? 'ok' : ''}">${a.status === 'published' ? '<b>Published.</b> Everyone signed in sees this album in the Photo Gallery.' : '<b>Draft.</b> Only Administrators and Marketing can see it.'}</div>
        ${a.status === 'published' ? '<button class="btn ghost" id="aunpub">Unpublish</button>' : `<label class="toggle"><input type="checkbox" id="arel" ${a.releases_confirmed_at ? 'checked disabled' : ''}><span class="sw"></span><small>Photo releases are on file for any guests, children, or other non-employees in these photos, or none appear. (Employees gave permission at orientation.)</small></label>
          <div class="btnrow"><button class="btn red" id="apub" ${photos.length ? '' : 'disabled'}>Publish album</button></div>`}
        <div class="btnrow"><button class="btn sm ghost" id="adel">Delete album</button></div></div>
      <div class="panel" style="max-width:980px"><h2>${photos.length} Photos</h2><p class="muted" style="margin:0">Remove any photo that shouldn't be shared (closed eyes, customers, children without a release, anything on a screen or desk).</p>
        <div class="thumbs">${photos.map(p => `<figure><a href="/api/photos/${p.id}" target="_blank" rel="noopener"><img alt="${esc(p.file_name || '')}" src="/api/photos/${p.id}?size=t" loading="lazy"></a><button class="btn sm ghost" data-del="${p.id}" aria-label="Remove ${esc(p.file_name || 'photo')}">Remove</button></figure>`).join('')}</div></div>`;
    $('#af').addEventListener('submit', async e => { e.preventDefault(); try { await api('PATCH', '/admin/import/albums/' + id, formData(e.target)); toast('Saved.'); } catch (err) { toast(err.message); } });
    if ($('#apub')) $('#apub').addEventListener('click', async () => {
      try { await api('PATCH', '/admin/import/albums/' + id, { status: 'published', releasesConfirmed: $('#arel').checked }); toast('Published.'); vAlbum(id); } catch (err) { toast(err.message); }
    });
    if ($('#aunpub')) $('#aunpub').addEventListener('click', async () => { await api('PATCH', '/admin/import/albums/' + id, { status: 'draft' }); vAlbum(id); });
    $('#adel').addEventListener('click', async () => {
      if (!await ask(`Delete "${a.title}" and its ${photos.length} photos? This can't be undone.`, { yes: 'Delete album' })) return;
      await api('DELETE', '/admin/import/albums/' + id); toast('Album deleted.'); go('#/admin/import/photos');
    });
    main.querySelectorAll('[data-del]').forEach(b => b.addEventListener('click', async () => {
      try { await api('DELETE', '/admin/import/photos/' + b.dataset.del); b.closest('figure').remove(); toast('Removed.'); } catch (err) { toast(err.message); }
    }));
  }

  function impFaces(el) {
    el.innerHTML = `<div class="panel" style="max-width:1100px"><h2>Profile Photos</h2>
      <p class="muted" style="margin:0">Pick a folder of headshots. Files are matched by employee number (<b>10234.jpg</b>), name (<b>Jane Example.jpg</b> or <b>Example, Jane.jpg</b>) or work email name (<b>jane.example.jpg</b>). Copies like "Jane Example 2.jpg" or "(2)" are fine: when someone has more than one photo, the newest file is used. For anyone the app can't match (a married name, a nickname), pick the person from the list. Your picks are remembered for next time. Photos are cropped square, resized to 400 px, and camera and GPS details are removed. Signed-in employees can see profile photos. Your files are never changed.</p>
      <div class="formgrid"><div class="field"><label for="fd">A whole folder</label><input class="input" type="file" id="fd" webkitdirectory multiple></div>
        <div class="field"><label for="ff">Or some photos</label><input class="input" type="file" id="ff" multiple accept="image/*,.heic,.heif"></div></div>
      <div id="fplan"></div></div><div id="ffaces"></div>`;
    // Find Me: each headshot's face becomes the person's starting face (Eddie, Dec 15 2026). Read in this browser.
    const faceStatus = () => get('/admin/findme/profile-faces').catch(() => ({ on: false, why: null, people: [] }));
    const saveFace = async (id, src) => {
      if (!window.CC_FACES) throw new Error('face finder not loaded');
      const d = await window.CC_FACES.headshot(src, t => { const el = $('#fprog small'); if (el) el.textContent = t; });
      if (!d) return false;
      await api('PUT', `/admin/findme/profile-faces/${id}`, { descriptor: d });
      return true;
    };
    const faceBox = async () => {
      const st = await faceStatus(); const box = $('#ffaces'); if (!box) return;
      const todo = st.people.filter(p => p.todo);
      box.innerHTML = `<div class="panel" style="max-width:1100px"><h2>Find Me Faces From Headshots</h2>
        <p class="muted" style="margin:0">Each headshot's face is saved (encrypted, as 128 numbers) as that person's starting face, so Find Me works without a selfie and Face Groups can suggest names. ${st.on ? 'It happens automatically when you upload above.' : esc(st.why || '')}</p>
        <p style="margin:8px 0"><b>${st.people.length - todo.length}</b> of ${st.people.length} people with a headshot have a Find Me face.${todo.length ? ` ${todo.length} still to read.` : ''}</p>
        ${st.on && todo.length ? `<button class="btn ghost" id="fface">Read faces from ${todo.length} saved headshots</button>` : ''}<div id="ffprog" aria-live="polite"></div></div>`;
      if ($('#fface')) $('#fface').addEventListener('click', async () => {
        $('#fface').disabled = true; let n = 0; const none = [];
        for (const p of todo) {
          try { if (!await saveFace(p.id, `/api/people/${p.id}/photo?v=${Date.parse(p.photo_at) || 0}`)) none.push(p.name); } catch (e) { none.push(`${p.name} (${e.message})`); }
          n++; $('#ffprog').innerHTML = `<div class="prog"><span style="width:${Math.round(n / todo.length * 100)}%"></span></div><small>${n} of ${todo.length}</small>`;
        }
        $('#ffprog').innerHTML = `<div class="note ${none.length ? '' : 'ok'}"><b>Done.</b> ${todo.length - none.length} faces saved.${none.length ? `<br>No face found: ${none.map(esc).join(', ')}` : ''}</div>`;
      });
    };
    faceBox();
    const NOT_FACE = /\b(logo|pass|badge|banner|letterhead)\b/i;
    const plan = async files => {
      files = files.filter(f => IMG_RX.test(f.name) && f.size > 0 && !f.name.startsWith('._'));
      if (!files.length) { $('#fplan').innerHTML = '<p class="err">No photos found.</p>'; return; }
      $('#fplan').innerHTML = '<p class="muted">Matching…</p>';
      const { rows, people, dbBytes } = await api('POST', '/admin/import/profile-photos/match', { names: files.map(f => f.name) });
      const pById = new Map(people.map(p => [p.id, p]));
      const R = rows.map((r2, k) => ({ ...r2, file: files[k], url: URL.createObjectURL(files[k]), pick: r2.employee_id && r2.active !== false && !NOT_FACE.test(r2.name) ? r2.employee_id : null, auto: r2.employee_id || null }));
      // One photo per person: keep the newest file (Eddie, Dec 15 2026), skip the other copies (they can still be picked).
      const byPerson = new Map();
      for (const x of R) if (x.pick) { if (!byPerson.has(x.pick)) byPerson.set(x.pick, []); byPerson.get(x.pick).push(x); }
      for (const list of byPerson.values()) if (list.length > 1) { list.sort((a, b) => (b.file.lastModified - a.file.lastModified) || (b.file.size - a.file.size)); list.slice(1).forEach(x => { x.pick = null; x.copyOf = list[0].name; }); }
      const opt = (p, sel) => `<option value="${p.id}" ${sel ? 'selected' : ''}>${esc(p.name)}${p.has_photo ? ' (has a photo)' : ''}</option>`;
      const select = (x, i) => {
        const sug = (x.suggest || []).map(id => pById.get(id)).filter(Boolean);
        const auto = x.auto && pById.get(x.auto);
        return `<select class="input sm" data-i="${i}" aria-label="Person for ${esc(x.name)}"><option value="">— Skip —</option>
          ${auto ? `<optgroup label="Matched">${opt(auto, x.pick === auto.id)}</optgroup>` : ''}
          ${sug.length ? `<optgroup label="Suggested">${sug.filter(p => !auto || p.id !== auto.id).map(p => opt(p, x.pick === p.id)).join('')}</optgroup>` : ''}
          ${x.pick && !(auto && auto.id === x.pick) && !sug.some(s2 => s2.id === x.pick) && pById.get(x.pick) ? `<optgroup label="Picked">${opt(pById.get(x.pick), true)}</optgroup>` : ''}</select>`;
      };
      const note = x => x.copyOf ? `Another copy is used: ${esc(x.copyOf)}` : x.problem ? esc(x.problem) : x.employee_id && x.active === false ? 'Former employee (skipped unless you pick them)' : x.how === 'picked before' ? 'Picked before' : x.replaces ? 'Replaces their current photo' : '';
      const summary = () => {
        const chosen = R.filter(x => x.pick);
        const ids = chosen.map(x => x.pick); const dup = ids.length - new Set(ids).size;
        const missing = people.filter(p => !p.has_photo && !ids.includes(p.id));
        $('#fsum').innerHTML = `<div class="note ${dup ? '' : 'ok'}"><b>${chosen.length} of ${R.length} photos</b> will be saved (${new Set(ids).size} people). ${R.length - chosen.length} skipped.${dup ? ` <b>${dup} people have more than one photo picked</b>; only the last one is kept.` : ''}</div>
          <details><summary>${missing.length} active employees still without a photo</summary><p class="muted">${missing.map(p => esc(p.name)).join(' · ') || 'None.'}</p></details>
          <small class="muted">Database size now: ${(dbBytes / 1048576).toFixed(0)} MB. Each profile photo adds about 40 KB.</small>`;
        $('#fgo').textContent = `Upload ${chosen.length} profile photos`; $('#fgo').disabled = !chosen.length;
      };
      const show = $('#fshow') ? $('#fshow').value : 'all';
      $('#fplan').innerHTML = `<div id="fsum"></div>
        <div class="field" style="max-width:320px"><label for="fshow">Show</label><select class="input" id="fshow"><option value="all">All photos</option><option value="todo">Needs a look (no match, close match, copies)</option><option value="on">Will be saved</option></select></div>
        <div class="tablewrap"><table class="stbl tight" id="ftbl" data-nosmart><thead><tr><th>Photo</th><th>File</th><th>Person</th><th>Note</th></tr></thead><tbody>
        ${R.map((x, i) => `<tr data-row="${i}" data-todo="${!x.employee_id || x.check || x.copyOf || x.active === false ? 1 : 0}"><td><img src="${x.url}" alt="" loading="lazy" style="width:56px;height:56px;object-fit:cover;border-radius:50%"></td><td>${esc(x.name)}</td><td>${select(x, i)}</td><td><small>${note(x)}</small></td></tr>`).join('')}
        </tbody></table></div>
        <button class="btn red" id="fgo">Upload</button><div id="fprog" aria-live="polite"></div>`;
      const filter = () => { const v = $('#fshow').value; main.querySelectorAll('#ftbl tbody tr').forEach(tr => { const x = R[+tr.dataset.row]; tr.hidden = v === 'todo' ? tr.dataset.todo !== '1' : v === 'on' ? !x.pick : false; }); };
      $('#fshow').value = show; $('#fshow').addEventListener('change', filter); filter();
      // The full list of people is added when a list is first opened (400 rows x 300 people is too much to draw up front).
      const everyone = people.map(p => opt(p, false)).join('');
      main.querySelectorAll('#ftbl select[data-i]').forEach(s2 => ['focus', 'mousedown', 'touchstart'].forEach(ev => s2.addEventListener(ev, () => {
        if (s2.dataset.full) return; s2.dataset.full = '1'; s2.insertAdjacentHTML('beforeend', `<optgroup label="Everyone">${everyone}</optgroup>`);
      }, { passive: true })));
      main.querySelectorAll('#ftbl select[data-i]').forEach(s2 => s2.addEventListener('change', () => { const x = R[+s2.dataset.i]; x.pick = s2.value ? +s2.value : null; x.changed = true; summary(); }));
      summary();
      $('#fgo').addEventListener('click', async () => {
        const todo = R.filter(x => x.pick);
        $('#fgo').disabled = true; let done = 0; const failed = [];
        // Remember picks that differ from the automatic match, and un-picks of a remembered match.
        const picks = R.filter(x => x.changed && x.pick !== x.auto && !x.copyOf).map(x => ({ name: x.name, employee_id: x.pick }))
          .concat(R.filter(x => x.changed && !x.pick && x.how === 'picked before').map(x => ({ name: x.name, employee_id: null })));
        if (picks.length) { try { await api('POST', '/admin/import/profile-photos/picks', { picks }); } catch (e) { failed.push(`Saving your picks: ${e.message}`); } }
        const fstat = await faceStatus(); const noFace = [];
        for (const x of todo) {
          try { const src = await decode(x.file); const j = await toJpeg(src, 400, 0.85, 'face'); await api('PUT', `/admin/import/profile-photos/${x.pick}`, { data: await blobB64(j.blob) }); }
          catch (e) { failed.push(`${x.name}: ${e.message}`); continue; }
          if (fstat.on) { try { if (!await saveFace(x.pick, x.file)) noFace.push(x.name); } catch (e) { noFace.push(`${x.name} (${e.message})`); } }
          done++; $('#fprog').innerHTML = `<div class="prog"><span style="width:${Math.round(done / todo.length * 100)}%"></span></div><small>${done} of ${todo.length}</small>`;
        }
        $('#fprog').innerHTML = `<div class="note ${failed.length ? '' : 'ok'}"><b>Done.</b> ${todo.length - failed.filter(f => !f.startsWith('Saving')).length} profile photos saved.${fstat.on ? ` Find Me faces read from ${todo.length - failed.length - noFace.length} headshots.` : fstat.why ? ` Find Me faces not saved: ${esc(fstat.why)}` : ''}${failed.length ? '<br>' + failed.map(esc).join('<br>') : ''}${noFace.length ? `<br><b>No face found</b> in ${noFace.length} (they still have a profile photo): ${noFace.map(esc).join(', ')}` : ''}</div>`;
        faceBox();
      });
    };
    $('#ff').addEventListener('change', e => plan([...e.target.files]));
    $('#fd').addEventListener('change', e => plan([...e.target.files]));
  }

  async function impSample(el) {
    const s = await get('/admin/import/sample');
    const c = s.counts;
    el.innerHTML = `<div class="panel" style="max-width:820px"><h2>Clear Sample Data</h2>
      ${s.cleared ? `<div class="note ok">Sample data was cleared on ${esc(new Date(s.cleared.at).toLocaleString('en-US', { dateStyle: 'medium', timeStyle: 'short' }))}. It won't be loaded again.</div>` : ''}
      <p class="muted" style="margin:0">Removes the made-up records the pilot started with, so reports show only CNB's real data. Real people, Galaxy history and anything you imported stay.</p>
      <ul><li>${c.fictionalPeople} fictional employees and ${c.sampleHours} sample hour records</li><li>${c.sampleEvents} sample events and their sign-ups</li>${c.hub ? `<li>${c.hubSampleMetrics.toLocaleString('en-US')} made-up Team Hub dashboard numbers</li>` : ''}</ul>
      <label class="toggle"><input type="checkbox" id="sdemo"><span class="sw"></span><small>Also turn off the ${c.demoAccounts} demo sign-ins (demo.admin, demo.employee, …) and remove what they did: ${c.demoEvents} test event(s) they created and ${c.demoActivity} test sign-ups and hours (imported history is kept). Leave this off to keep them for training and testing; they never count in reports.</small></label>
      ${s.signedInWithDemo ? '<p class="err">You\'re signed in with a demo account. To turn off demo sign-ins, first give yourself a real account with the Administrator role and sign in with it.</p>' : ''}
      <div class="field"><label for="sconf">Type CLEAR to confirm</label><input class="input" id="sconf" autocomplete="off" style="max-width:200px"></div>
      <button class="btn red" id="sgo">Clear sample data</button><div id="sout"></div>
      <small class="muted">The clickable preview (More &gt; Preview screens) is a design mockup and always shows sample content; it saves nothing.</small></div>`;
    $('#sgo').addEventListener('click', async () => {
      try {
        const r2 = await api('POST', '/admin/import/sample/clear', { confirm: $('#sconf').value.trim(), removeDemo: $('#sdemo').checked });
        const x = r2.result;
        $('#sout').innerHTML = `<div class="note ok"><b>Cleared.</b> ${x.fictionalPeople} fictional people, ${x.events} events${x.hubMetrics ? `, ${x.hubMetrics.toLocaleString('en-US')} Team Hub sample numbers` : ''}${x.keptDemo ? '. Demo sign-ins kept.' : `, and ${x.demoAccountsRemoved} demo sign-ins turned off.`}</div>`;
      } catch (err) { $('#sout').innerHTML = `<p class="err">${esc(err.message)}</p>`; }
    });
  }

  async function impLog(el) {
    const { rows } = await get('/admin/import/batches');
    const K = { roster: 'Employee roster', history: 'Events and hours', photos: 'Event photos', profile_photos: 'Profile photos', sample_clear: 'Sample data cleared', remove_year: 'Year removed', org: 'Supervisors & floors' };
    const what = b => {
      const s = b.summary || {};
      if (b.kind === 'roster') return `${s.added || 0} new, ${s.updated || 0} updated, ${s.linked || 0} linked${s.deactivated ? `, ${s.deactivated} marked former` : ''}`;
      if (b.kind === 'history') return `${s.hoursAdded || 0} hour records, ${s.boardHoursAdded ? s.boardHoursAdded + ' board service, ' : ''}${s.eventHoursAdded ? s.eventHoursAdded + ' event attendance, ' : ''}${s.guestsAdded || 0} friends and family, ${s.eventsCreated || 0} events`;
      if (b.kind === 'remove_year') return `Removed ${s.year}: ${s.hours || 0} hour records, ${s.eventHours || 0} event attendance, ${s.guests || 0} friends and family, ${s.events || 0} events`;
      if (b.kind === 'org') return `${s.managers || 0} supervisors set, ${s.floors || 0} floors set${s.unmatched ? `, ${s.unmatched} rows not matched` : ''}`;
      if (b.kind === 'photos') return `${s.photos || 0} photos in ${s.albums || 0} album(s)`;
      if (b.kind === 'sample_clear') return `${s.fictionalPeople || 0} people, ${s.events || 0} events${s.keptDemo ? '' : `, ${s.demoAccountsRemoved || 0} demo sign-ins`}`;
      return '';
    };
    el.innerHTML = `<div class="panel" style="max-width:980px"><h2>Import History</h2>${tbl(['When', 'What', 'File', 'Result', 'By', ''], rows.map(b => `<tr><td>${esc(new Date(b.created_at).toLocaleString('en-US', { dateStyle: 'medium', timeStyle: 'short' }))}</td><td>${K[b.kind] || b.kind}</td><td><small>${esc(b.file_name || '')}</small></td><td>${esc(what(b))}</td><td>${esc(b.by || '')}</td>
      <td>${b.undone_at ? '<span class="pill">Undone</span>' : ['history', 'photos', 'org'].includes(b.kind) ? `<button class="btn sm ghost" data-undo="${b.id}">Undo</button>` : ''}</td></tr>`))}
      <small class="muted">Undo removes the hours, friends-and-family records, events and photos that import added. Undoing a supervisors and floors import puts everyone's previous manager and floor back. Roster imports can't be undone; import a corrected file instead.</small></div>`;
    el.querySelectorAll('[data-undo]').forEach(b => b.addEventListener('click', async () => {
      if (!await ask('Undo this import? Everything it added will be removed.', { yes: 'Undo import' })) return;
      try { const r2 = await api('POST', `/admin/import/batches/${b.dataset.undo}/undo`); toast(r2.removed.restored != null ? `Put back the previous manager and floor for ${r2.removed.restored} people.` : `Removed ${r2.removed.hours} hour records, ${r2.removed.events} events, ${r2.removed.photos} photos.`); impLog(el); } catch (err) { toast(err.message); }
    }));
  }

  async function vReports() {
    const by = sessionStorage.getItem('cc_by') || 'market';
    const year = sessionStorage.getItem('cc_year') || S.meta.today.slice(0, 4);
    const scoped = roles().includes('mkta') && !roles().includes('admin');
    const mk = scoped ? '' : (sessionStorage.getItem('cc_mk') || '');
    const qs = `by=${by}&year=${year}${mk ? '&market=' + mk : ''}`;
    const r = await get(`/admin/reports/participation?${qs}`);
    const y0 = Number(S.meta.today.slice(0, 4));
    const T = r.total;
    const bar = p => `<div class="xpbar"><span class="xtr"><i style="width:${Math.min(100, p)}%"></i></span>${p}%</div>`;
    main.innerHTML = band(`<h1>Reports</h1><p>${esc(r.scope)}. Approved hours. Impact uses $${r.rate} an hour of community volunteering.</p>`)
      + `<div class="xsel"><label>Year<select class="input" id="yr">${[y0, y0 - 1, y0 - 2].map(y => `<option ${String(y) === String(year) ? 'selected' : ''}>${y}</option>`).join('')}</select></label>
        ${scoped ? '' : `<label>Market<select class="input" id="mk"><option value="">All markets</option>${S.meta.markets.map(m => `<option value="${m.id}" ${String(m.id) === mk ? 'selected' : ''}>${esc(m.name)}</option>`).join('')}</select></label>`}</div>
      <div class="xkpi"><div class="wide"><b>${T.participation}%</b><small>participation, ${T.volunteers} of ${T.employees} employees volunteered</small><div class="xpbar" style="margin-top:10px"><span class="xtr"><i style="width:${Math.min(100, T.participation)}%"></i></span></div></div>
        <div><b>${n1(T.hours)}</b><small>volunteer hours</small></div><div><b>${money(T.impact)}</b><small>value to our communities</small></div></div>
      <section><div class="xtabs" role="group" aria-label="Group by">${['market', 'branch', 'department', 'officer'].map(b => `<button data-by="${b}" aria-pressed="${by === b}">${b[0].toUpperCase() + b.slice(1)}</button>`).join('')}</div>
      <div class="xtbl"><table><thead><tr><th>${by[0].toUpperCase() + by.slice(1)}</th><th class="num">Staff</th><th class="num xw">Volunteers</th><th>Participation</th><th class="num xw">Hours</th><th class="num xw">Impact</th></tr></thead><tbody>
      ${r.rows.map(x => `<tr><td>${esc(x.group)}</td><td class="num">${x.employees}</td><td class="num xw">${x.volunteers}</td><td class="xp">${bar(x.participation)}</td><td class="num xw">${n1(x.hours)}</td><td class="num xw">${money(x.impact)}</td></tr>`).join('')}
      </tbody><tfoot><tr><td>Total</td><td class="num">${T.employees}</td><td class="num xw">${T.volunteers}</td><td class="xp">${bar(T.participation)}</td><td class="num xw">${n1(T.hours)}</td><td class="num xw">${money(T.impact)}</td></tr></tfoot></table></div></section>
      <a class="btn xout xwide" href="#/admin/reports/build">${I.doc}Build a custom report</a>
      ${can('usage.view') ? `<a class="btn xout xwide" href="#/admin/usage">${I.chart}App usage: page visits and time on screen</a>` : ''}
      <div class="btnrow"><button class="btn ghost" id="d1">Export this table</button><button class="btn ghost" id="d2">Export all hours</button>${can('reports.cra') ? '<button class="btn ghost" id="d3">Export CRA hours</button><button class="btn ghost" id="d4">Export board seats</button>' : ''}</div>
      <small class="muted">Participation uses the employee roster. Load the full roster under People for accurate numbers. On a phone, turn sideways or use Export to see hours and impact by group.</small>`;
    main.querySelectorAll('[data-by]').forEach(b => b.addEventListener('click', () => { sessionStorage.setItem('cc_by', b.dataset.by); vReports(); }));
    $('#yr').addEventListener('change', e => { sessionStorage.setItem('cc_year', e.target.value); vReports(); });
    if ($('#mk')) $('#mk').addEventListener('change', e => { sessionStorage.setItem('cc_mk', e.target.value); vReports(); });
    $('#d1').addEventListener('click', () => download(`/admin/reports/participation?${qs}&format=csv`, `participation-${by}-${year}.csv`));
    $('#d2').addEventListener('click', () => download(`/admin/reports/hours?year=${year}&format=csv`, `hours-${year}.csv`));
    if ($('#d3')) $('#d3').addEventListener('click', () => download(`/admin/reports/hours?year=${year}&cra=1&format=csv`, `cra-hours-${year}.csv`));
    if ($('#d4')) $('#d4').addEventListener('click', () => download('/admin/board-seats?format=csv', 'board-seats.csv'));
  }

  // ---------- Report builder: run your own reports ----------
  const RB_KEY = 'cc_rb';
  const rbLoad = () => { try { return JSON.parse(sessionStorage.getItem(RB_KEY)) || {}; } catch (e) { return {}; } };
  const rbSave = p => { try { sessionStorage.setItem(RB_KEY, JSON.stringify(p)); } catch (e) { /* private mode */ } };
  function rbPeriod(name, today) {
    const y = Number(today.slice(0, 4)), m = Number(today.slice(5, 7)), qn = Math.floor((m - 1) / 3);
    const iso = d => d.toISOString().slice(0, 10);
    const D = (yy, mm, dd) => new Date(Date.UTC(yy, mm, dd));
    const t = D(y, m - 1, Number(today.slice(8, 10)));
    const mon = new Date(t); mon.setUTCDate(t.getUTCDate() - ((t.getUTCDay() + 6) % 7));
    const sun = new Date(mon); sun.setUTCDate(mon.getUTCDate() + 6);
    const lmon = new Date(mon); lmon.setUTCDate(mon.getUTCDate() - 7); const lsun = new Date(lmon); lsun.setUTCDate(lmon.getUTCDate() + 6);
    return {
      year: [`${y}-01-01`, `${y}-12-31`], lastyear: [`${y - 1}-01-01`, `${y - 1}-12-31`],
      quarter: [iso(D(y, qn * 3, 1)), iso(D(y, qn * 3 + 3, 0))], lastquarter: [iso(D(y, qn * 3 - 3, 1)), iso(D(y, qn * 3, 0))],
      month: [iso(D(y, m - 1, 1)), iso(D(y, m, 0))], lastmonth: [iso(D(y, m - 2, 1)), iso(D(y, m - 1, 0))],
      week: [iso(mon), iso(sun)], lastweek: [iso(lmon), iso(lsun)]
    }[name];
  }
  const RB_PERIODS = [['year', 'This year'], ['lastyear', 'Last year'], ['quarter', 'This quarter'], ['lastquarter', 'Last quarter'], ['month', 'This month'], ['lastmonth', 'Last month'], ['week', 'This week'], ['lastweek', 'Last week'], ['custom', 'Custom dates']];
  const RB_TEMPLATES = [
    ['Top 25 volunteers', { group: 'person', sort: 'hours', dir: 'desc', top: '25', who: 'volunteered' }],
    ["Who hasn't volunteered", { group: 'person', who: 'not', sort: 'group', dir: 'asc', top: '' }],
    ['Repeat volunteers (10+ times)', { group: 'person', minTimes: '10', sort: 'records', dir: 'desc', top: '' }],
    ['One-time volunteers', { group: 'person', minTimes: '1', maxTimes: '1', sort: 'group', dir: 'asc', top: '' }],
    ['Participation by branch', { group: 'branch', who: 'all', sort: 'participation', dir: 'desc', top: '' }],
    ['Participation by department', { group: 'department', who: 'all', sort: 'participation', dir: 'desc', top: '' }],
    ['Nonprofits we served', { group: 'nonprofit', sort: 'hours', dir: 'desc', top: '' }],
    ['Hours by month', { group: 'month', sort: 'group', dir: 'asc', top: '' }],
    ['Culture Committee', { group: 'person', committee: 'yes', who: 'all', sort: 'hours', dir: 'desc', top: '' }],
    ['Friends and family', { kind: 'guests', top: '' }]
  ];
  const RB_COLS = {
    group: 'Group', employees: 'Employees', participation: 'Participation', volunteers: 'Volunteers', records: 'Activities', hours: 'Hours', hours_each: 'Hours each', impact: 'Impact'
  };

  async function vBuilder() {
    const o = await get('/admin/reports/options');
    const saved = await get('/admin/reports/saved');
    const p = Object.assign({ period: 'year', group: 'person', who: 'volunteered', sort: 'hours', dir: 'desc', top: '25', kind: 'hours' }, rbLoad());
    if (p.period !== 'custom') [p.from, p.to] = rbPeriod(p.period, S.meta.today);
    if (o.scope) p.market = String(o.scope);
    const opt = (v, l, cur) => `<option value="${esc(v)}" ${String(cur ?? '') === String(v) ? 'selected' : ''}>${esc(l)}</option>`;
    const branches = S.meta.branches.filter(b => !p.market || String(b.market_id) === String(p.market));
    const roster = o.groups[p.group] && o.groups[p.group].roster;
    const guests = p.kind === 'guests';
    main.innerHTML = `<div class="btnrow noprint" style="justify-content:space-between"><h1>Report Builder</h1><a class="btn ghost" href="#/admin/reports">Back to Reports</a></div>
      <p class="muted noprint" style="margin:0">Pick what to look at, then run it. Export to a spreadsheet, print it, or save it to run again later. Approved hours only.</p>
      <div class="toolbar noprint" aria-label="Quick start">${RB_TEMPLATES.map(([l], i) => `<button class="chip" data-tpl="${i}">${esc(l)}</button>`).join('')}</div>
      ${saved.length ? `<div class="toolbar noprint" aria-label="Saved reports"><span class="flabel">Saved:</span>${saved.map(s => `<span class="chip" style="display:inline-flex;gap:8px;align-items:center"><button class="linkbtn" data-saved="${s.id}" style="all:unset;cursor:pointer">${esc(s.name)}</button><button data-del="${s.id}" aria-label="Delete ${esc(s.name)}" style="all:unset;cursor:pointer">×</button></span>`).join('')}</div>` : ''}
      <form class="panel noprint" id="rbf">
        <div class="grid" style="grid-template-columns:repeat(auto-fill,minmax(200px,1fr));gap:12px">
          <div class="field"><label for="rk">Report</label><select class="input" id="rk" name="kind">${opt('hours', 'Volunteer hours', p.kind)}${opt('guests', 'Friends and family', p.kind)}</select></div>
          <div class="field"><label for="rp">Period</label><select class="input" id="rp" name="period">${RB_PERIODS.map(([v, l]) => opt(v, l, p.period)).join('')}</select></div>
          <div class="field"><label for="rf">From</label><input class="input" id="rf" name="from" type="date" value="${esc(p.from)}"></div>
          <div class="field"><label for="rt">To</label><input class="input" id="rt" name="to" type="date" value="${esc(p.to)}"></div>
          ${guests ? '' : `<div class="field"><label for="rg">Group by</label><select class="input" id="rg" name="group">${Object.entries(o.groups).map(([k, g]) => opt(k, g.label, p.group)).join('')}</select></div>
          <div class="field"><label for="rw">Show</label><select class="input" id="rw" name="who" ${roster ? '' : 'disabled'}>${opt('volunteered', 'People who volunteered', p.who)}${opt('all', 'Everyone on the roster', p.who)}${opt('not', "Only who hasn't volunteered", p.who)}</select>${roster ? '' : '<small>Only for employee groups</small>'}</div>`}
          <div class="field"><label for="rm">Market</label><select class="input" id="rm" name="market" ${o.scope ? 'disabled' : ''}>${opt('', 'All markets', p.market)}${S.meta.markets.map(m => opt(m.id, m.name, p.market)).join('')}</select></div>
          ${guests ? '' : `<div class="field"><label for="rbr">Branch</label><select class="input" id="rbr" name="branch">${opt('', 'All branches', p.branch)}${branches.map(b => opt(b.id, b.name, p.branch)).join('')}</select></div>
          <div class="field"><label for="rd">Department</label><select class="input" id="rd" name="department">${opt('', 'All departments', p.department)}${S.meta.departments.map(d => opt(d.id, d.name, p.department)).join('')}</select></div>
          <div class="field"><label for="rti">Officer level / job group</label><select class="input" id="rti" name="title">${opt('', 'All', p.title)}${o.titles.map(t => opt(t, t, p.title)).join('')}</select></div>
          <div class="field"><label for="ro">Officers</label><select class="input" id="ro" name="officer">${opt('', 'Officers and non-officers', p.officer)}${opt('yes', 'Officers only', p.officer)}${opt('no', 'Non-officers only', p.officer)}</select></div>
          <div class="field"><label for="rc">Culture Committee</label><select class="input" id="rc" name="committee">${opt('', 'Everyone', p.committee)}${opt('yes', 'Committee members only', p.committee)}${opt('no', 'Not on the committee', p.committee)}</select></div>
          <div class="field"><label for="rty">Type</label><select class="input" id="rty" name="otype">${opt('', 'All volunteering', p.otype)}${opt('community', 'Community (nonprofit)', p.otype)}${opt('bank', 'CNB internal events', p.otype)}</select></div>
          <div class="field"><label for="rn">Nonprofit</label><select class="input" id="rn" name="nonprofit">${opt('', 'All nonprofits', p.nonprofit)}${o.nonprofits.map(n => opt(n, n, p.nonprofit)).join('')}</select></div>
          ${o.cra ? `<div class="field"><label for="rcr">CRA</label><select class="input" id="rcr" name="cra">${opt('', 'All hours', p.cra)}${opt('any', 'Serves LMI or uses financial knowledge', p.cra)}${opt('qualifying', 'CRA qualifying (both)', p.cra)}</select></div>` : ''}
          ${p.group === 'person' ? `<div class="field"><label for="rmin">Times volunteered</label><div style="display:flex;gap:6px;align-items:center"><input class="input" id="rmin" name="minTimes" type="number" min="1" placeholder="At least" value="${esc(p.minTimes || '')}"><span>to</span><input class="input" name="maxTimes" type="number" min="1" placeholder="At most" value="${esc(p.maxTimes || '')}" aria-label="At most"></div></div>` : ''}
          <div class="field"><label for="rs">Sort by</label><select class="input" id="rs" name="sort">${Object.entries(RB_COLS).map(([k, l]) => opt(k, k === 'group' ? 'Name (A to Z)' : l, p.sort)).join('')}</select></div>
          <div class="field"><label for="rdr">Order</label><select class="input" id="rdr" name="dir">${opt('desc', 'Most first', p.dir)}${opt('asc', 'Least first', p.dir)}</select></div>`}
          <div class="field"><label for="rtop">How many rows</label><select class="input" id="rtop" name="top">${[['', 'All rows'], ['5', 'Top 5'], ['10', 'Top 10'], ['25', 'Top 25'], ['50', 'Top 50'], ['100', 'Top 100']].map(([v, l]) => opt(v, l, p.top)).join('')}</select></div>
        </div>
        <div class="btnrow"><button class="btn red" type="submit">Run report</button><button class="btn ghost" type="button" id="rbcsv">Export to spreadsheet (CSV)</button><button class="btn ghost" type="button" id="rbprint">Print or save as PDF</button><button class="btn ghost" type="button" id="rbsave">Save this report</button></div>
      </form>
      <div id="rbout"><p class="muted">Loading…</p></div>`;
    const read = () => {
      const f = formData($('#rbf'));
      const q = Object.assign({}, p, f);
      if (o.scope) q.market = String(o.scope);
      if (q.period !== 'custom' && (f.from !== p.from || f.to !== p.to)) q.period = 'custom';
      if (q.period !== 'custom') [q.from, q.to] = rbPeriod(q.period, S.meta.today);
      return q;
    };
    const qs = q => new URLSearchParams(Object.entries(q).filter(([k, v]) => v !== '' && v != null && k !== 'period' && k !== 'kind').concat([['kind', q.kind || 'hours']])).toString();
    const rerun = q => { rbSave(q); vBuilder.jump = true; vBuilder(); };
    $('#rbf').addEventListener('change', e => { if (['kind', 'period', 'group', 'market'].includes(e.target.name)) { const q = read(); if (e.target.name === 'period' && q.period !== 'custom') [q.from, q.to] = rbPeriod(q.period, S.meta.today); if (e.target.name === 'market') q.branch = ''; if (e.target.name === 'group' && !o.groups[q.group].roster) q.who = 'volunteered'; if (e.target.name === 'group' && q.group !== 'person') { q.minTimes = ''; q.maxTimes = ''; } rerun(q); } });
    $('#rbf').addEventListener('submit', e => { e.preventDefault(); rerun(read()); });
    main.querySelectorAll('[data-tpl]').forEach(b => b.addEventListener('click', () => {
      const t = RB_TEMPLATES[+b.dataset.tpl][1];
      rerun(Object.assign({ period: p.period, from: p.from, to: p.to, kind: 'hours', market: o.scope ? String(o.scope) : p.market }, t));
    }));
    main.querySelectorAll('[data-saved]').forEach(b => b.addEventListener('click', () => { const s = saved.find(x => String(x.id) === b.dataset.saved); rerun(Object.assign({ kind: 'hours' }, s.params)); }));
    main.querySelectorAll('[data-del]').forEach(b => b.addEventListener('click', async () => {
      const s = saved.find(x => String(x.id) === b.dataset.del);
      if (!await ask(`Delete the saved report "${s.name}"?`)) return;
      try { await api('DELETE', '/admin/reports/saved/' + s.id); toast('Deleted.'); vBuilder(); } catch (err) { toast(err.message); }
    }));
    $('#rbcsv').addEventListener('click', () => { const q = read(); download('/admin/reports/custom?' + qs(q) + '&format=csv', `${q.kind === 'guests' ? 'friends-and-family' : 'report-' + q.group}-${q.from}-to-${q.to}.csv`); });
    $('#rbprint').addEventListener('click', () => window.print());
    $('#rbsave').addEventListener('click', async () => {
      const name = window.prompt('Name this report so you can run it again (for example "Top 25 by branch").');
      if (!name) return;
      try { await api('POST', '/admin/reports/saved', { name, params: read() }); toast('Saved.'); vBuilder(); } catch (err) { toast(err.message); }
    });
    // Run it
    let r;
    try { r = await get('/admin/reports/custom?' + qs(p)); } catch (err) { $('#rbout').innerHTML = `<p class="err">${esc(err.message)}</p>`; return; }
    const filt = [];
    const name = (list, id) => (list.find(x => String(x.id) === String(id)) || {}).name;
    if (p.market) filt.push(name(S.meta.markets, p.market));
    if (!guests) {
      if (p.branch) filt.push(name(S.meta.branches, p.branch));
      if (p.department) filt.push(name(S.meta.departments, p.department));
      if (p.title) filt.push(p.title);
      if (p.officer) filt.push(p.officer === 'yes' ? 'Officers' : 'Non-officers');
      if (p.committee) filt.push(p.committee === 'yes' ? 'Culture Committee' : 'Not on the committee');
      if (p.otype) filt.push(p.otype === 'community' ? 'Community volunteering' : 'CNB events');
      if (p.nonprofit) filt.push(p.nonprofit);
      if (p.cra) filt.push(p.cra === 'qualifying' ? 'CRA qualifying' : 'CRA related');
      if (p.minTimes || p.maxTimes) filt.push(`Volunteered ${p.minTimes || 1}${p.maxTimes ? ' to ' + p.maxTimes : '+'} times`);
    }
    const when = `${new Date(p.from + 'T12:00:00Z').toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' })} to ${new Date(p.to + 'T12:00:00Z').toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' })}`;
    const out = $('#rbout');
    // On a phone the form is long, so jump to the results after a run.
    if (vBuilder.jump && window.innerWidth < 760) setTimeout(() => out.scrollIntoView({ behavior: 'smooth', block: 'start' }), 50);
    vBuilder.jump = false;
    if (guests) {
      out.innerHTML = `<h2>Friends and Family</h2><p class="muted" style="margin:0">${esc(when)}${filt.length ? ' · ' + esc(filt.join(' · ')) : ''}. Guests are family and friends an employee brought (named at sign-up or added at the kiosk), plus Galaxy history: people without an @cnbtx.com email, credited to the employee on the same team for that shift.</p>
        <div class="kpis"><div class="kpi"><b>${r.total.guests}</b><span>Guests</span></div><div class="kpi"><b>${r.total.signups}</b><span>Guest sign-ups</span></div><div class="kpi"><b>${n1(r.total.hours)}</b><span>Guest volunteer hours</span></div><div class="kpi"><b>${r.total.hosts}</b><span>Employees who brought guests</span></div></div>
        <div class="tablewrap"><table class="stbl tight"><thead><tr><th class="num">#</th><th>Employee who brought them</th><th>Branch</th><th class="num">Guests</th><th class="num">Guest sign-ups</th><th class="num">Guest hours</th></tr></thead><tbody>
        ${r.rows.length ? r.rows.map(x => `<tr><td class="num">${x.rank ?? ''}</td><td>${esc(x.group)}</td><td>${esc(x.branch || '')}</td><td class="num">${x.guests}</td><td class="num">${x.signups}</td><td class="num">${n1(x.hours)}</td></tr>`).join('') : '<tr><td colspan="6" class="muted">No guests in this period.</td></tr>'}</tbody></table></div>`;
      return;
    }
    const person = p.group === 'person';
    const showRoster = r.rosterGroup && !person;
    const cols = ['group', ...(showRoster ? ['employees', 'participation'] : []), 'volunteers', 'records', 'hours', 'hours_each', 'impact'].filter(c => !(person && (c === 'volunteers' || c === 'hours_each')));
    const head = c => `<th class="${c === 'group' ? '' : 'num'}"><button class="linkbtn rbsort" data-sort="${c}" style="all:unset;cursor:pointer" aria-sort="${p.sort === c ? (p.dir === 'asc' ? 'ascending' : 'descending') : 'none'}">${c === 'group' ? esc(r.groupLabel) : RB_COLS[c]}${p.sort === c ? (p.dir === 'asc' ? ' ▲' : ' ▼') : ''}</button></th>`;
    const cell = (x, c) => c === 'group' ? `<td>${esc(x.group)}${person && x.active === false ? ' <span class="pill">Former</span>' : ''}</td>` : `<td class="num">${c === 'participation' ? (x.participation == null ? '—' : x.participation + '%') : c === 'impact' ? money(x.impact) : c === 'hours' || c === 'hours_each' ? n1(x[c]) : x[c]}</td>`;
    const drill = !person && r.rosterGroup;
    const title = (RB_TEMPLATES.find(([, t]) => Object.entries(t).every(([k, v]) => String(p[k] ?? '') === String(v))) || [])[0] || `Volunteer hours by ${r.groupLabel.toLowerCase()}`;
    out.innerHTML = `<h2>${esc(title)}</h2><p class="muted" style="margin:0">${esc(when)}${filt.length ? ' · ' + esc(filt.join(' · ')) : ''}${p.who === 'not' ? " · people who haven't volunteered" : p.who === 'all' ? ' · everyone on the roster' : ''}${p.top ? ' · top ' + p.top : ''}</p>
      <div class="kpis"><div class="kpi"><b>${r.total.volunteers}</b><span>Employees who volunteered</span></div><div class="kpi"><b>${n1(r.total.hours)}</b><span>Volunteer hours</span></div><div class="kpi"><b>${money(r.total.impact)}</b><span>Impact</span><small>community hours × $${r.rate}</small></div><div class="kpi"><b>${r.total.groups}</b><span>Rows${p.top && r.total.groups > r.rows.length ? ` (showing ${r.rows.length})` : ''}</span></div></div>
      ${drill ? '<p class="muted noprint" style="margin:0">Tap a row to see the people in it, including who hasn\'t volunteered.</p>' : ''}
      <div class="tablewrap"><table class="stbl tight"><thead><tr><th class="num">#</th>${cols.map(head).join('')}${person ? '<th>Branch</th><th>Department</th><th>Officer level / job group</th>' : ''}</tr></thead><tbody>
      ${r.rows.length ? r.rows.map(x => `<tr ${drill ? `data-drill="${esc(x.key)}" tabindex="0" role="button" style="cursor:pointer"` : ''}><td class="num">${x.rank}</td>${cols.map(c => cell(x, c)).join('')}${person ? `<td>${esc(x.branch || '')}</td><td>${esc(x.department || '')}</td><td>${esc(x.title || '')}</td>` : ''}</tr>`).join('') : `<tr><td colspan="${cols.length + (person ? 4 : 1)}" class="muted">Nothing matches these choices.</td></tr>`}
      </tbody></table></div>`;
    out.querySelectorAll('.rbsort').forEach(b => b.addEventListener('click', () => {
      const c = b.dataset.sort; rerun(Object.assign({}, p, { sort: c, dir: p.sort === c ? (p.dir === 'asc' ? 'desc' : 'asc') : (c === 'group' ? 'asc' : 'desc') }));
    }));
    // Drill down: from a group to its people (who volunteered and who hasn't).
    const pickDrill = key => {
      const q = Object.assign({}, p, { group: 'person', who: 'all', sort: 'hours', dir: 'desc', top: '' });
      const id = (list, nm) => { const m = list.find(x => x.name === nm); return m ? String(m.id) : ''; };
      if (p.group === 'market') q.market = id(S.meta.markets, key);
      if (p.group === 'branch') { if (key === '(no branch)') { toast("People without a branch can't be filtered yet."); return; } q.branch = id(S.meta.branches, key); }
      if (p.group === 'department') { if (key === '(no department)') { toast("People without a department can't be filtered yet."); return; } q.department = id(S.meta.departments, key); }
      if (p.group === 'officer') q.officer = key === 'Officers' ? 'yes' : 'no';
      if (p.group === 'title') { if (key === '(none)') { toast("People without a title can't be filtered yet."); return; } q.title = key; }
      if (p.group === 'committee') q.committee = key === 'Culture Committee' ? 'yes' : 'no';
      rerun(q);
    };
    out.querySelectorAll('[data-drill]').forEach(tr => {
      tr.addEventListener('click', () => pickDrill(tr.dataset.drill));
      tr.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); pickDrill(tr.dataset.drill); } });
    });
  }

  async function vSettings() {
    const [s, a] = await Promise.all([get('/admin/settings'), get('/admin/audit')]);
    main.innerHTML = `<h1>Settings</h1><form class="panel" id="stf" style="max-width:520px"><div class="field"><label for="ir">Impact rate ($ per community volunteer hour)</label><input class="input" id="ir" name="impact_rate" type="number" step="0.01" min="1" value="${s.impact_rate}"><small>Internal standard. Cite a source if the number is shared outside the bank.</small></div><div class="field"><label for="hde">IT help desk email</label><input class="input" id="hde" name="helpdesk_email" type="email" value="${esc(s.helpdesk_email || '')}"><small>Shown on the sign-in page as "Email the IT help desk" for forgotten passwords.</small></div><div class="field"><label for="pcm">Profile check-in</label><select class="input" id="pcm" name="profile_check_months">${[[12, 'Once a year'], [6, 'Twice a year'], [0, 'Off']].map(([v, l]) => `<option value="${v}" ${s.profile_check_months === v ? 'selected' : ''}>${l}</option>`).join('')}</select><small>Employees confirm their branch, department, title and manager. Corrections come to Approvals.</small></div><div class="field"><label for="fg">Game of the Week</label><select class="input" id="fg" name="featured_game"><option value="auto" ${s.featured_game === 'auto' ? 'selected' : ''}>Rotate automatically every Monday</option>${(s.games || []).map(g => `<option value="${g.key}" ${s.featured_game === g.key ? 'selected' : ''}>Always show ${esc(g.title)}</option>`).join('')}</select><small>Home shows one featured game, plus one quick play. Pin a game to promote it, for example during a campaign.</small></div><div class="field"><label for="pem">Event credit (dinners, luncheons, off-the-clock)</label><select class="input" id="pem" name="points_event_minutes">${[30, 45, 60, 75, 90, 105, 120, 150, 180].map(m => `<option value="${m}" ${(s.points_event_minutes || 90) === m ? 'selected' : ''}>${m} minutes${m === 90 ? ' (standard)' : ''}</option>`).join('')}</select><small>Each confirmed attendance (ticket check-in or marked by an admin) counts this many minutes, however long the event runs. Nobody logs hours for these. At 90 minutes a dinner earns 0.75 point and a luncheon 0.38.</small></div><div class="field"><label for="psoc">Off-the-clock events earn</label><select class="input" id="psoc" name="points_social"><option value="event" ${s.points_social !== 'none' ? 'selected' : ''}>Event rate: 0.5 point an hour of credit</option><option value="none" ${s.points_social === 'none' ? 'selected' : ''}>No points</option></select><small>Dinners and evening events earn 0.5 an hour of credit and luncheons 0.25. Off-the-clock events are never volunteer hours.</small></div><div class="field"><label for="pbd">Board service earns</label><select class="input" id="pbd" name="points_board"><option value="volunteer" ${s.points_board !== 'none' ? 'selected' : ''}>0.5 point an hour, any time of day</option><option value="none" ${s.points_board === 'none' ? 'selected' : ''}>No points</option></select><small>Hands-on volunteering earns 1 an hour after work hours and 0.75 during. Board hours are always kept apart from volunteer hours.</small></div><button class="btn red">Save</button></form>
      <div class="panel"><h2>Audit Log (Latest 300)</h2><div class="tablewrap"><table class="stbl tight"><thead><tr><th>When</th><th>Who</th><th>What</th><th>Target</th></tr></thead><tbody>
      ${a.rows.map(x => `<tr><td>${new Date(x.at).toLocaleString('en-US', { dateStyle: 'short', timeStyle: 'short' })}</td><td>${esc(x.actor || 'Kiosk / system')}</td><td>${esc(x.action)}</td><td>${esc(x.target || '')}</td></tr>`).join('')}</tbody></table></div></div>`;
    $('#stf').addEventListener('submit', async e => {
      e.preventDefault();
      try { await api('PUT', '/admin/settings', { impact_rate: Number(e.target.impact_rate.value), helpdesk_email: e.target.helpdesk_email.value, profile_check_months: Number(e.target.profile_check_months.value), featured_game: e.target.featured_game.value, points_social: e.target.points_social.value, points_board: e.target.points_board.value, points_event_minutes: Number(e.target.points_event_minutes.value) }); S.meta = await get('/meta'); toast('Saved.'); } catch (err) { toast(err.message); }
    });
  }


  // ================= chat helper =================
  // Signed-in employees only, and only once an admin has it set up (S.asst is null otherwise).
  const AI_TAG = '<span class="aitag">AI assistant</span>';
  const SpeechRec = window.SpeechRecognition || window.webkitSpeechRecognition || null;
  function askCard() {
    if (!S.asst) return '';
    return `<a class="mrow xask" href="#/ask"><span class="xaskic">${I.chat}</span><span class="grow"><b>Ask ${esc(S.asst.name)}${AI_TAG}</b><small>Keeps track of your hours and points and helps you find your way around the bank</small></span>${I.right}</a>`;
  }
  const SUGGEST = ['How many points do I have?', 'How many hours have I given this year?', 'When is my next shift?', 'How do I log hours I did on my own?', 'How do I earn points?', 'What is the customer service number?'];
  // root: the floating panel's body; without it, the full page. A fresh holder each time, so listeners never pile up.
  async function vAsk(root) {
    const panel = !!root;
    const into = document.createElement('div'); into.className = panel ? 'ledchat' : '';
    (root || main).replaceChildren(into);
    const $ = s => into.querySelector(s);
    if (!S.asst) { const r = await get('/assistant'); S.asst = r.assistant; }
    if (!S.asst) { into.innerHTML = `<div class="panel"><h1>Not Available</h1><p class="muted">The chat helper isn't turned on right now. For help, ask the Culture Committee.</p><a class="btn ghost" href="#/">Go home</a></div>`; return; }
    const name = esc(S.asst.name);
    S.chat = S.chat || [];
    into.innerHTML = (panel ? '' : band(`<h1>Ask ${name}${AI_TAG}</h1><p>${name} keeps track of your hours and points and helps you find your way around the bank. It's an AI assistant that answers only from CNB's approved information, the app guide, and your own hours, points and sign-ups. If it doesn't know, it will say so.</p>`))
      + `<div class="chat" id="chat" aria-live="polite"></div>
      <div id="sugg"></div>
      <form class="chatbar" id="chatf"><label class="sr-only" for="chatq">Your question</label>
        <textarea id="chatq" rows="1" maxlength="500" placeholder="Ask a question" ${S.asst.open ? '' : 'disabled'}></textarea>
        ${SpeechRec && S.asst.open ? `<button class="btn ghost xmic" type="button" id="chatMic" aria-pressed="false" aria-label="Speak your question">${I.mic}</button>` : ''}
        <button class="btn red" type="submit" aria-label="Send" ${S.asst.open ? '' : 'disabled'}>${I.send}</button></form>
      <p class="chatfine" id="micNote" hidden></p>
      <p class="chatfine">${name} can make mistakes, so double-check anything important. Questions are saved so admins can improve answers. Never enter customer, account or personal contact details.${S.chat.length ? ' <button class="linkbtn" id="chatClear" type="button">Start over</button>' : ''}</p>`;
    const box = $('#chat');
    // "Source" link: hover (or tap on a phone) shows the item, when it was last updated and who last reviewed it.
    const sd = d => d ? fmtDate(d, { month: 'short', day: 'numeric', year: 'numeric' }) : 'not recorded';
    // (one line: chat bubbles keep line breaks, so no newlines inside this markup)
    // HR policy sources name the policy, section, page and effective date. There is no link: only Administrators open the files.
    const srcChip = x => (x.policy ? `<details class="srcd"><summary>Source</summary><span class="srcpop" role="note">`
      + `<b>CNB policy: ${esc(x.section)} › ${esc(x.title)}</b>${x.page ? `<span>Page ${esc(String(x.page))}</span>` : ''}`
      + `<span>Effective ${sd(x.effective)}</span></span></details>` : `<details class="srcd"><summary>Source</summary><span class="srcpop" role="note">`
      + `<b>${esc(x.id.startsWith('G') ? 'App guide' : 'The 601')}: ${esc(x.section)} › ${esc(x.title)}</b>`
      + `<span>Last updated ${sd(x.updated)}</span>`
      + (x.id.startsWith('G') ? '' : `<span>Last reviewed ${sd(x.reviewed)}${x.reviewedBy ? ' by ' + esc(x.reviewedBy) : ''}</span>`) + '</span></details>');
    const paint = () => {
      box.innerHTML = (S.chat.length ? '' : `<div class="msg bot"><span class="who">${name}</span>Hi ${esc(S.me.first_name)}! ${S.asst.open ? 'What can I help you with?' : `I've reached this month's limit and will be back on the 1st. Until then, the Culture Committee can help.`}</div>`)
        + S.chat.map((m, i) => m.role === 'user' ? `<div class="msg me">${esc(m.content)}</div>`
          : `<div class="msg bot ${m.outcome === 'not_found' ? 'unknown' : ''}"><span class="who">${name} · AI</span>${esc(m.content)}${m.note ? `<span class="note">${esc(m.note)}</span>` : ''}${m.sources && m.sources.length ? `<span class="src">${m.sources.map(srcChip).join('')}</span>` : ''}${m.id ? `<span class="fb"><button type="button" data-fb="${i}" data-v="1" aria-pressed="${m.helpful === true}">${I.thumb}Helpful</button><button type="button" class="down" data-fb="${i}" data-v="0" aria-pressed="${m.helpful === false}">${I.thumb}Not helpful</button></span>` : ''}</div>`).join('');
      $('#sugg').innerHTML = !S.chat.length && S.asst.open ? `<div class="chatsugg">${SUGGEST.map(x => `<button type="button" data-s="${esc(x)}">${esc(x)}</button>`).join('')}</div>` : '';
    };
    paint();
    const send = async text => {
      const qn = text.trim(); if (!qn) return;
      const history = S.chat.filter(m => m.role === 'user' || m.outcome === 'answered' || m.outcome === 'not_found').map(m => ({ role: m.role, content: m.content })).slice(-12);
      S.chat.push({ role: 'user', content: qn }); paint();
      box.insertAdjacentHTML('beforeend', `<div class="typing">${name} is thinking…</div>`);
      $('#chatq').value = ''; $('#chatq').disabled = true;
      try {
        const r = await api('POST', '/assistant/ask', { question: qn, history });
        S.chat.push({ role: 'assistant', content: r.answer, outcome: r.outcome, sources: r.sources, note: r.note, id: r.id });
        if (r.outcome === 'capped') S.asst.open = false;
      } catch (e) { S.chat.push({ role: 'assistant', content: e.message, outcome: 'error' }); }
      paint();
      const q = $('#chatq'); q.disabled = !S.asst.open; if (S.asst.open) q.focus();
      box.lastElementChild && box.lastElementChild.scrollIntoView({ block: 'nearest' });
    };
    $('#chatf').addEventListener('submit', e => { e.preventDefault(); stopMic(); send($('#chatq').value); });
    // Voice to text: the browser's own speech recognition (Safari and Chrome). Words land in the box so people can check them before sending.
    // Phones without it still have the keyboard's microphone key.
    let rec = null;
    const stopMic = () => { if (rec) { try { rec.stop(); } catch (e) { /* already stopped */ } } };
    const mic = $('#chatMic');
    if (mic) mic.addEventListener('click', () => {
      if (rec) return stopMic();
      const box = $('#chatq'); const before = box.value ? box.value.replace(/\s*$/, ' ') : '';
      rec = new SpeechRec(); rec.lang = 'en-US'; rec.interimResults = true; rec.continuous = false;
      rec.onresult = ev => { box.value = (before + [...ev.results].map(r => r[0].transcript).join('')).slice(0, 500); };
      rec.onerror = ev => {
        const n = $('#micNote'); n.hidden = false;
        n.textContent = ev.error === 'not-allowed' || ev.error === 'service-not-allowed' ? 'To talk to ' + S.asst.name + ', allow the microphone for this site in your browser settings. You can also tap the microphone key on your keyboard.' : ev.error === 'no-speech' ? "I didn't hear anything. Tap the microphone and try again." : "Voice isn't working right now. Try the microphone key on your keyboard instead.";
      };
      rec.onend = () => { rec = null; mic.setAttribute('aria-pressed', 'false'); mic.classList.remove('on'); box.focus(); };
      $('#micNote').hidden = true;
      mic.setAttribute('aria-pressed', 'true'); mic.classList.add('on');
      try { rec.start(); } catch (e) { rec = null; mic.setAttribute('aria-pressed', 'false'); mic.classList.remove('on'); }
    });
    $('#chatq').addEventListener('keydown', e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send(e.target.value); } });
    into.addEventListener('click', async e => {
      const sg = e.target.closest('[data-s]'); if (sg) return send(sg.dataset.s);
      if (e.target.closest('#chatClear')) { S.chat = []; return vAsk(root); }
      const fb = e.target.closest('[data-fb]');
      if (fb) {
        const m = S.chat[Number(fb.dataset.fb)]; const v = fb.dataset.v === '1';
        const next = m.helpful === v ? null : v;
        try { await api('POST', '/assistant/feedback/' + m.id, { helpful: next }); m.helpful = next; paint(); if (next === false) toast('Thanks. An admin will look at this answer.'); } catch (err) { toast(err.message); }
      }
    });
  }

  const OUTCOME = { answered: ['Answered', 'ok'], not_found: ["Didn't know", 'warn'], declined: ['Declined', ''], private: ['Privacy: someone else', 'warn'], blocked: ['Stopped: personal details', 'warn'], error: ['Error', ''], capped: ['Over the cap', ''], busy: ['Too many questions', ''] };
  async function vAdminAssistant() {
    const f = S.alogF || (S.alogF = { outcome: '', flagged: false, q: '', page: 0 });
    const qs = new URLSearchParams({ ...(f.outcome ? { outcome: f.outcome } : {}), ...(f.flagged ? { flagged: '1' } : {}), ...(f.q ? { q: f.q } : {}), page: f.page });
    const d = await get('/admin/assistant?' + qs);
    const st = d.settings; const pct = st.cap > 0 ? Math.min(100, Math.round(d.spend.usd / st.cap * 100)) : 0;
    const usd = x => '$' + Number(x).toFixed(x < 1 ? 4 : 2);
    const status = !st.keySet ? '<span class="pill warn">Waiting for the API key</span>' : !st.enabled ? '<span class="pill">Turned off</span>' : st.cap > 0 && d.spend.usd >= st.cap ? '<span class="pill warn">Paused: monthly cap reached</span>' : '<span class="pill ok">On for employees</span>';
    const chip = (v, l, n) => `<button class="chip" data-o="${v}" aria-pressed="${f.outcome === v && !f.flagged}">${l}${n != null ? ` (${n})` : ''}</button>`;
    main.innerHTML = `<a class="back" href="#/admin">${I.left}Admin Desk</a><h1>AI Assistant ${status}</h1>
      <div class="formgrid">
      <div class="panel"><h2>This Month</h2><p style="margin:0"><b>${usd(d.spend.usd)}</b> of ${st.cap > 0 ? usd(st.cap) + ' cap' : 'no cap'} · ${d.spend.questions} question${d.spend.questions === 1 ? '' : 's'}</p>
        ${st.cap > 0 ? `<div class="meter ${pct >= 80 ? 'hot' : ''}"><i style="width:${pct}%"></i></div>` : ''}
        <p class="muted" style="margin:6px 0 0">Last 30 days: ${d.counts.all} questions from ${d.counts.people} people · ${d.counts.not_found} it didn't know · ${d.counts.declined} declined or stopped · ${d.counts.unhelpful} marked not helpful.</p>
        ${!st.keySet ? `<p class="muted">Employees can't see the assistant until an administrator adds <code>ANTHROPIC_API_KEY</code> in the Render environment settings. The key is never shown here.</p>` : ''}</div>
      ${d.canManage ? `<form class="panel" id="asf"><h2>Settings</h2>
        <label class="toggle"><input type="checkbox" name="enabled" ${st.enabled ? 'checked' : ''}><span class="sw"></span>Turned on for employees</label>
        <div class="field"><label for="asn">Name</label><input class="input" id="asn" name="name" value="${esc(st.name)}" maxlength="24" required><small>Shown everywhere with an "AI assistant" label.</small></div>
        <div class="field"><label for="asc">Monthly spending cap (US dollars)</label><input class="input" id="asc" name="cap" type="number" min="0" max="1000" step="1" value="${st.cap}"><small>When the month's cost reaches this, the assistant pauses until the 1st. 0 means no cap.</small></div>
        <div class="field"><label for="asm">Model</label><select class="input" id="asm" name="model">${d.models.map(m => `<option value="${m.id}" ${m.id === st.model ? 'selected' : ''}>${esc(m.id)} ($${m.in} in / $${m.out} out per million tokens)</option>`).join('')}</select><small>The small, fast model is plenty for short answers.</small></div>
        <div class="btnrow"><button class="btn red">Save</button>${st.keySet ? '<button class="btn ghost" type="button" id="astest">Test connection</button>' : ''}</div><p class="muted" id="astres" hidden></p></form>` : ''}
      </div>
      <div class="panel"><h2>Questions</h2>
        <div class="toolbar">${chip('', 'All')}${chip('not_found', "Didn't know", d.counts.not_found)}${chip('declined', 'Declined')}${chip('blocked', 'Stopped')}${chip('private', 'Privacy')}<button class="chip" data-flag aria-pressed="${f.flagged}">Flagged (${d.counts.flagged})</button>
          <input class="input" id="alq" placeholder="Search questions and answers" value="${esc(f.q)}" style="max-width:260px"></div>
        <p class="muted" style="margin:4px 0 10px">"Didn't know" questions show what to add to The 601 or the app guide. Flag one to follow up.</p>
        <div class="tablewrap"><table class="stbl tight alog"><thead><tr><th>When</th><th>Who</th><th>Question and answer</th><th>Result</th><th></th></tr></thead><tbody>
        ${d.rows.map(x => `<tr><td>${new Date(x.created_at).toLocaleString('en-US', { dateStyle: 'short', timeStyle: 'short' })}</td><td>${esc(x.who)}<br><small class="muted">${esc(x.market)}</small></td>
          <td><div class="q">${esc(x.question)}</div><div class="a">${esc(x.answer)}</div>${x.sources.length ? `<small class="muted">Sources: ${x.sources.map(esc).join(', ')}</small>` : ''}${x.review_note ? `<br><small><b>Note:</b> ${esc(x.review_note)}</small>` : ''}</td>
          <td><span class="pill ${OUTCOME[x.outcome][1]}">${OUTCOME[x.outcome][0]}</span>${x.helpful === false ? '<br><small>Marked not helpful</small>' : x.helpful ? '<br><small>Marked helpful</small>' : ''}</td>
          <td><button class="btn sm ghost" data-flagrow="${x.id}" data-on="${x.flagged ? 0 : 1}">${x.flagged ? 'Unflag' : 'Flag'}</button></td></tr>`).join('') || '<tr><td colspan="5" class="muted">No questions yet.</td></tr>'}
        </tbody></table></div>
        <div class="btnrow">${f.page ? '<button class="btn sm ghost" data-pg="-1">Newer</button>' : ''}${d.more ? '<button class="btn sm ghost" data-pg="1">Older</button>' : ''}</div></div>`;
    main.querySelectorAll('[data-o]').forEach(b => b.addEventListener('click', () => { f.outcome = b.dataset.o; f.flagged = false; f.page = 0; vAdminAssistant(); }));
    main.querySelector('[data-flag]').addEventListener('click', () => { f.flagged = !f.flagged; f.outcome = ''; f.page = 0; vAdminAssistant(); });
    main.querySelectorAll('[data-pg]').forEach(b => b.addEventListener('click', () => { f.page = Math.max(0, f.page + Number(b.dataset.pg)); vAdminAssistant(); }));
    $('#alq').addEventListener('change', e => { f.q = e.target.value.trim(); f.page = 0; vAdminAssistant(); });
    main.querySelectorAll('[data-flagrow]').forEach(b => b.addEventListener('click', async () => {
      const on = b.dataset.on === '1';
      try { await api('PUT', '/admin/assistant/log/' + b.dataset.flagrow, { flagged: on }); vAdminAssistant(); } catch (err) { toast(err.message); }
    }));
    const tb = $('#astest');
    if (tb) tb.addEventListener('click', async () => {
      tb.disabled = true; const out = $('#astres'); out.hidden = false; out.textContent = 'Testing…';
      try { const r = await api('POST', '/admin/assistant/test'); out.innerHTML = (r.ok ? '<span class="pill ok">Working</span> ' : '<span class="pill warn">Not working</span> ') + esc(r.message); } catch (err) { out.textContent = err.message; }
      tb.disabled = false;
    });
    const form = $('#asf');
    if (form) form.addEventListener('submit', async e => {
      e.preventDefault();
      const t = e.target;
      try {
        await api('PUT', '/admin/assistant/settings', { enabled: t.enabled.checked, name: t.name.value, cap: Number(t.cap.value), model: t.model.value });
        const r = await get('/assistant'); S.asst = r.assistant; toast('Saved.'); vAdminAssistant();
      } catch (err) { toast(err.message); }
    });
  }

  // ================= departments and managers (who can see whose details) =================
  async function vAdminOrg() {
    const d = await get('/admin/org');
    const st = d.stats; const byId = new Map(d.depts.map(x => [x.id, x]));
    const path = x => { const out = []; let c = x, n = 0; while (c && n++ < 20) { out.unshift(c.name); c = byId.get(c.parent_id); } return out.join(' › '); };
    const sorted = d.depts.slice().sort((a, b) => path(a).localeCompare(path(b)));
    main.innerHTML = `<a class="back" href="#/admin">${I.left}Admin Desk</a><h1>Departments and Managers</h1>
      <p class="muted" style="max-width:70ch">This decides whose volunteer details each person can ask ${esc(S.asst ? S.asst.name : 'the AI assistant')} about. Everyone: only themselves and their own rank. Managers: the people who report to them. Bank officers: everyone in their department and the departments under it. Culture Committee: their department, but not other committee members. Administrators and executives: the whole bank.</p>
      <div class="xneed"><a><b>${st.active}</b><small>Active people</small></a><a><b>${st.linked}</b><small>Linked to a manager</small></a><a class="${d.managers.length ? '' : 'zero'}"><b>${d.managers.length}</b><small>On the manager list</small></a><a class="${st.unlinked ? '' : 'zero'}"><b>${st.unlinked}</b><small>Manager name not matched</small></a><a class="${st.no_dept ? '' : 'zero'}"><b>${st.no_dept}</b><small>No department</small></a></div>
      <div class="formgrid">
      <div class="panel"><h2>Managers</h2>
        <p class="muted" style="margin:0 0 8px">Best: import the HR roster with a <code>manager_emp_no</code> column (Data imports). You can also set "Reports to" on anyone's People page, or match the manager names already on file.</p>
        <p class="muted" style="margin:0 0 8px">Employees pick their manager from a list when they update their profile. Someone is on the list when at least one active person reports to them, or when "Manager" is turned on for them on their People page (or <code>is_manager</code> is yes in the HR roster).</p>
        ${d.canManage ? '<button class="btn ghost" id="olink" type="button">Match manager names now</button><p class="muted" id="olinkOut" hidden></p>' : ''}
        ${d.unlinked.length ? `<h3 style="margin:12px 0 4px">Names That Don't Match Anyone</h3><div class="list">${d.unlinked.map(u => `<div class="row"><div class="grow">${esc(u.name)}</div><small class="muted">${u.n} ${u.n === 1 ? 'person' : 'people'}</small></div>`).join('')}</div>` : ''}</div>
      ${d.canManage ? `<form class="panel" id="oscope"><h2>Check Someone</h2><div class="field"><label for="osp">Person</label><select class="input" id="osp">${d.people.map(x => `<option value="${x.id}">${esc(x.name)}${x.dept ? ` (${esc(x.dept)})` : ''}</option>`).join('')}</select></div>
        <button class="btn ghost">Who can they ask about?</button><div id="oscOut"></div></form>` : ''}
      </div>
      <div class="panel"><h2>Departments</h2><p class="muted" style="margin:0 0 8px">Put a department under a larger one (for example, a division). Officers in the larger one can then see the departments under it. Roster imports can fill this from a <code>parent_department</code> column.</p>
        <div class="tablewrap"><table class="stbl tight"><thead><tr><th>Department</th><th class="num">People</th><th class="num">Officers</th><th>Sits under</th></tr></thead><tbody>
        ${sorted.map(x => `<tr><td>${esc(path(x))}</td><td class="num">${x.people}</td><td class="num">${x.officers}</td><td>${d.canManage ? `<select class="input" data-dpar="${x.id}" aria-label="Parent of ${esc(x.name)}"><option value="">Top level</option>${d.depts.filter(o => o.id !== x.id).map(o => `<option value="${o.id}" ${o.id === x.parent_id ? 'selected' : ''}>${esc(o.name)}</option>`).join('')}</select>` : esc(x.parent_id ? byId.get(x.parent_id).name : 'Top level')}</td></tr>`).join('') || '<tr><td colspan="4" class="muted">No departments yet. They come from the roster import.</td></tr>'}
        </tbody></table></div></div>`;
    main.querySelectorAll('[data-dpar]').forEach(sel => sel.addEventListener('change', async () => {
      try { await api('PUT', '/admin/org/departments/' + sel.dataset.dpar, { parent_id: sel.value ? Number(sel.value) : null }); toast('Saved.'); vAdminOrg(); } catch (err) { toast(err.message); vAdminOrg(); }
    }));
    const lb = $('#olink');
    if (lb) lb.addEventListener('click', async () => {
      lb.disabled = true;
      try { const r = await api('POST', '/admin/org/link-managers'); toast(`Linked ${r.linked}.`); vAdminOrg(); } catch (err) { toast(err.message); lb.disabled = false; }
    });
    const sf = $('#oscope');
    if (sf) sf.addEventListener('submit', async e => {
      e.preventDefault();
      try {
        const r = await get('/admin/org/scope/' + $('#osp').value);
        const label = { bank: 'The whole bank', team: `${r.count} ${r.count === 1 ? 'person' : 'people'}`, self: 'Only themselves' }[r.kind];
        $('#oscOut').innerHTML = `<p style="margin:8px 0 4px"><b>${label}</b>${r.why.length ? ` <small class="muted">(${r.why.map(esc).join(', ')})</small>` : ''}</p>${r.sample.length ? `<small class="muted">${r.sample.map(esc).join(', ')}${r.count > r.sample.length ? '…' : ''}</small>` : ''}`;
      } catch (err) { toast(err.message); }
    });
  }

  // ================= text messages (Twilio) =================
  async function vTexting(oppId) {
    const [d, cp] = await Promise.all([get('/admin/sms'), get('/admin/sms/compose')]);
    const st = d.status, s = d.settings, c = d.counts;
    const MODE = {
      off: ['<span class="pill">Not set up</span>', 'Twilio keys are not saved in Render yet. Texts are written to the log below and nothing is sent.'],
      ready: ['<span class="pill warn">Waiting for approval</span>', 'Twilio keys are saved. Texts are logged, not sent, until carriers approve the campaign and SMS_LIVE is set to true in Render. The test button below does try a real text.'],
      live: ['<span class="pill ok">Live</span>', 'Texts are sending.']
    }[st.mode];
    const STS = { logged: 'Logged only', queued: 'Waiting for business hours', sending: 'Sending', sent: 'Sent', delivered: 'Delivered', undelivered: 'Not delivered', failed: 'Failed', skipped: 'Skipped' };
    const WHY = { no_consent: 'No text consent', no_phone: 'No mobile number', opted_out: 'Replied STOP', daily_cap: 'Daily limit reached', not_active: 'Inactive' };
    const KIND = { shift_reminder: 'Shift reminder', test: 'Test', general: 'Message' };
    const when = t => t ? new Date(t).toLocaleString('en-US', { dateStyle: 'short', timeStyle: 'short' }) : '';
    const RES = { logged: 'logged only', queued: 'queued', sent: 'sent', failed: 'failed', no_consent: 'no text consent', no_phone: 'no mobile number', opted_out: 'replied STOP', daily_cap: 'daily limit', not_active: 'inactive' };
    const shiftLbl = x => `${fmtDate(x.date)}, ${new Date('2000-01-01T' + x.start).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })}${x.label ? ' · ' + esc(x.label) : ''}`;
    main.innerHTML = `<a class="back" href="#/admin">${I.left}Admin Desk</a><h1>Text Messages</h1>
      <form class="panel" id="bcf"><h2>Send a Text</h2>
        ${cp.mode !== 'live' ? '<p class="note">Texting isn\'t connected to a vendor yet. Sending writes the texts to the log below so you can see exactly who would get them. Nobody\'s phone gets a text.</p>' : ''}
        <div class="field"><label for="bty">Send to</label><select class="input" id="bty" name="type"><option value="all">Everyone</option><option value="market">Everyone in one market</option><option value="opp" ${oppId ? 'selected' : ''}>Everyone signed up for a volunteer opportunity</option></select></div>
        <div class="field" id="bmk" hidden><label for="bmkt">Market</label><select class="input" id="bmkt" name="market_id">${cp.markets.map(m => `<option value="${m.id}">${esc(m.name)}</option>`).join('')}</select></div>
        <div id="bop" hidden><div class="field"><label for="bopp">Opportunity</label><select class="input" id="bopp" name="opp_id">${cp.opps.length ? cp.opps.map(o => `<option value="${o.id}" ${String(o.id) === String(oppId) ? 'selected' : ''}>${esc(o.title)} · ${esc(o.market)}${o.first_date ? ' · ' + fmtDate(o.first_date) : ''}</option>`).join('') : '<option value="">No current opportunities</option>'}</select></div>
          <div class="field"><label for="bsh">Shift</label><select class="input" id="bsh" name="shift_id"></select></div></div>
        <div class="field"><label for="bmsg">Message</label><textarea class="input" id="bmsg" name="message" rows="3" maxlength="300" placeholder="Example: Tomorrow's food pantry starts at 9 instead of 8. Same place."></textarea>
          <small id="bcnt"></small></div>
        <label class="toggle" style="align-items:flex-start"><input type="checkbox" name="urgent"><span class="sw"></span><small>Urgent (same-day change or cancellation): goes out even if the person already got a text today. Quiet hours still apply.</small></label>
        <p class="muted" id="breach">Checking who gets it…</p>
        <div class="btnrow"><button class="btn red" id="bsend">Send text</button></div>
        <div id="bconfirm" hidden class="note"></div></form>
      ${cp.sent.length ? `<div class="panel"><h2>Sent Texts (Latest 25)</h2><div class="tablewrap"><table class="stbl tight"><thead><tr><th>When</th><th>To</th><th>Message</th><th>Result</th></tr></thead><tbody>
        ${cp.sent.map(b => `<tr><td>${when(b.created_at)}<br><small>${esc(b.sender || '')}</small></td><td>${esc(b.label)}${b.urgent ? ' <span class="pill warn">Urgent</span>' : ''}</td><td><small>${esc(b.body)}</small></td><td><small>${b.total} people: ${Object.entries(b.results || {}).map(([k, v]) => `${v} ${RES[k] || esc(k)}`).join(', ') || 'none'}</small></td></tr>`).join('')}</tbody></table></div></div>` : ''}
      <div class="panel"><h2>Status ${MODE[0]}</h2><p>${MODE[1]}</p>
        <dl class="facts"><dt>${I.bell}Sends from</dt><dd>${esc(st.sender || 'Not set')}</dd><dt>${I.key}Twilio account</dt><dd>${esc(st.account || 'Not set')}${st.account && !st.has_token ? ' (auth token missing)' : ''}</dd></dl>
        <div class="kpis"><div class="kpi"><b>${c.consented}</b><span>Agreed to texts</span><small>of ${c.with_phone} with a mobile number</small></div><div class="kpi"><b>${c.opted_out}</b><span>Replied STOP</span></div><div class="kpi"><b>${c.sent30}</b><span>Sent in 30 days</span>${c.logged30 ? `<small>${c.logged30} logged only</small>` : ''}</div><div class="kpi"><b>${c.held}</b><span>Waiting for business hours</span></div></div>
        <div class="btnrow"><button class="btn ghost" id="smsTest" type="button">Text me a test</button><small>${d.me.phone ? `Goes to your number ${esc(d.me.phone)}.` : 'Add your mobile number in your profile first.'}${d.me.phone && !d.me.consent ? ' Turn on "Text me" in your profile first.' : ''}</small></div></div>
      <form class="panel" id="smsf" style="max-width:520px"><h2>Rules</h2>
        <input type="hidden" name="sms_quiet_start" value="${esc(s.sms_quiet_start)}"><input type="hidden" name="sms_quiet_end" value="${esc(s.sms_quiet_end)}">
        <div class="note"><b>When texts go out:</b> 8 AM to 5 PM Central, Monday to Friday, never on Federal Reserve holidays. Anything that comes up outside those hours waits for the next business morning. The only exception is a day-of update an event's organizer sends to that event's sign-ups. Holidays and extra closed days are under <a href="#/admin/push">App notifications</a>.</div>
        <div class="field"><label for="cap">Texts per person per day</label><input class="input" id="cap" name="sms_daily_cap" type="number" min="1" max="5" value="${s.sms_daily_cap}"><small>Test texts don't count.</small></div>
        <label class="toggle"><input type="checkbox" name="sms_shift_reminders" ${s.sms_shift_reminders ? 'checked' : ''}><span class="sw"></span><small>Text a reminder about 24 hours before each shift (weekend and holiday events get theirs the business day before, at 3 PM)</small></label>
        <input type="hidden" name="sms_reminder_time" value="${esc(s.sms_reminder_time)}">
        <button class="btn red">Save</button></form>
      <div class="panel"><div class="btnrow" style="justify-content:space-between"><h2>Message Log (Latest 100)</h2><button class="btn ghost sm" id="smsCsv" type="button">${I.download}CSV</button></div>
        ${d.rows.length ? `<div class="tablewrap"><table class="stbl tight"><thead><tr><th>When</th><th>To</th><th>Type</th><th>Status</th><th>Message</th></tr></thead><tbody>
        ${d.rows.map(x => `<tr><td>${when(x.sent_at || x.created_at)}</td><td>${esc(x.name || '')} ${esc(x.to_phone || '')}</td><td>${KIND[x.kind] || esc(x.kind)}</td><td>${STS[x.status] || esc(x.status)}${x.reason ? `<br><small>${esc(WHY[x.reason] || x.reason)}${x.error_code ? ` (error ${esc(x.error_code)})` : ''}</small>` : ''}</td><td><small>${esc(x.body)}</small></td></tr>`).join('')}</tbody></table></div>` : '<p class="muted">No texts yet.</p>'}</div>
      <div class="panel"><h2>Replies (Latest 50)</h2>
        ${d.inbound.length ? `<div class="tablewrap"><table class="stbl tight"><thead><tr><th>When</th><th>From</th><th>Keyword</th></tr></thead><tbody>
        ${d.inbound.map(x => `<tr><td>${when(x.received_at)}</td><td>${esc(x.name || 'Unknown number')} ${esc(x.from_phone)}</td><td>${esc((x.keyword || 'other').toUpperCase())}</td></tr>`).join('')}</tbody></table></div>` : '<p class="muted">No replies yet. STOP, START and HELP replies show here.</p>'}</div>`;
    const f = $('#bcf');
    const aud = () => { const t = f.type.value; return t === 'opp' ? { type: 'opp', opp_id: f.opp_id.value, shift_id: f.shift_id.value || undefined } : (t === 'market' ? { type: 'all', market_id: f.market_id.value } : { type: 'all' }); };
    const fillShifts = () => { const o = cp.opps.find(x => String(x.id) === f.opp_id.value); f.shift_id.innerHTML = `<option value="">All shifts</option>${((o && o.shifts) || []).map(x => `<option value="${x.id}">${shiftLbl(x)}</option>`).join('')}`; };
    const count = () => { const n = f.message.value.trim().length; const total = n ? 'CNB Community Connection: '.length + n + ' Reply STOP to opt out.'.length : 0; $('#bcnt').textContent = n ? `${n} of 300 characters. With the CNB name and "Reply STOP to opt out." added: ${total} characters${total > 160 ? ' (sends as 2 or more texts on some phones)' : ''}.` : 'The CNB name and "Reply STOP to opt out." are added for you.'; };
    let seq = 0;
    const reach = async () => {
      const my = ++seq; $('#bconfirm').hidden = true;
      if (f.type.value === 'opp' && !f.opp_id.value) { $('#breach').textContent = 'Pick an opportunity.'; return; }
      try {
        const qs = new URLSearchParams(Object.entries(aud()).filter(([, v]) => v != null && v !== ''));
        const r = await get('/admin/sms/audience?' + qs);
        if (my !== seq) return;
        const miss = [['no_consent', 'haven\'t agreed to texts'], ['no_phone', 'have no mobile number'], ['opted_out', 'replied STOP']].filter(([k]) => r[k]).map(([k, l]) => `${r[k]} ${l}`);
        $('#breach').innerHTML = `<b>${r.reachable} of ${r.total}</b> people will get this text.${miss.length ? ` Not texted: ${miss.join(', ')}.` : ''}`;
        f.dataset.reach = r.reachable; f.dataset.label = r.label;
      } catch (err) { $('#breach').textContent = err.message; }
    };
    const sync = () => { $('#bmk').hidden = f.type.value !== 'market'; $('#bop').hidden = f.type.value !== 'opp'; reach(); };
    f.type.addEventListener('change', sync); f.market_id.addEventListener('change', reach);
    f.opp_id.addEventListener('change', () => { fillShifts(); reach(); }); f.shift_id.addEventListener('change', reach);
    f.message.addEventListener('input', count);
    fillShifts(); count(); sync();
    f.addEventListener('submit', async e => {
      e.preventDefault();
      if (!f.message.value.trim()) return toast('Write a message first.');
      const box = $('#bconfirm');
      if (box.hidden) {
        box.hidden = false;
        box.innerHTML = `Send to <b>${esc(f.dataset.label || '')}</b>: ${f.dataset.reach || 0} people${cp.mode !== 'live' ? ' (logged only, nothing is sent)' : ''}? <div class="btnrow" style="margin-top:8px"><button class="btn red sm" type="submit">Yes, send</button><button class="btn ghost sm" type="button" id="bno">Cancel</button></div>`;
        $('#bno').addEventListener('click', () => { box.hidden = true; });
        return;
      }
      try {
        const r = await api('POST', '/admin/sms/broadcast', { ...aud(), message: f.message.value, urgent: f.urgent.checked });
        const done = r.results.sent || 0, logged = r.results.logged || 0, queued = r.results.queued || 0;
        toast(logged ? `Logged for ${logged} people. Nothing was sent.` : queued ? `Sending to ${queued} people now.` : done ? `Sent to ${done} people.` : 'Nobody in that group can get texts yet.');
        vTexting(oppId);
      } catch (err) { box.hidden = true; toast(err.message); }
    });
    $('#smsTest').addEventListener('click', async () => {
      try { const r = await api('POST', '/admin/sms/test'); toast(r.status === 'sent' ? 'Test text sent.' : r.status === 'logged' ? 'Logged only. Twilio is not set up yet.' : `Twilio refused it${r.code ? ` (error ${r.code})` : ''}: ${r.message || ''}`); vTexting(); } catch (err) { toast(err.message); }
    });
    $('#smsCsv').addEventListener('click', () => download('/admin/sms/log.csv', 'text-message-log.csv'));
    $('#smsf').addEventListener('submit', async e => {
      e.preventDefault(); const f = e.target;
      try { await api('PUT', '/admin/sms/settings', { sms_quiet_start: f.sms_quiet_start.value, sms_quiet_end: f.sms_quiet_end.value, sms_daily_cap: Number(f.sms_daily_cap.value), sms_shift_reminders: f.sms_shift_reminders.checked, sms_reminder_time: f.sms_reminder_time.value }); toast('Saved.'); } catch (err) { toast(err.message); }
    });
  }

  // ================= Security (Administrators) =================
  const ALERT = { failed_logins: 'Failed sign-ins', failed_logins_ip: 'Failed sign-ins (one address)', large_export: 'Large export', contact_export: 'Contact list export',
    mfa_lockout: 'Two-step lockout', mfa_enrolled: 'Two-step set up', mfa_reset: 'Two-step reset', mfa_recovery_used: 'Recovery code used', role_granted: 'Role given', netlock_changed: 'Bank network lock' };
  async function vSecurity() {
    const s = await get('/admin/security');
    const e = s.encryption;
    const when = x => new Date(x).toLocaleString('en-US', { dateStyle: 'short', timeStyle: 'short' });
    main.innerHTML = `<h1>Security</h1>
      <div class="detail even"><div class="panel"><h2>Protection Status</h2>
        <dl class="facts">
          <dt>${I.lock}Contact details</dt><dd>${e.on ? `<span class="pill ok">Encrypted</span> ${e.plain ? `<span class="pill warn">${e.plain} not yet encrypted (restart the app)</span>` : ''}` : '<span class="pill warn">Not encrypted</span> Add PII_KEY in the hosting dashboard.'}</dd>
          <dt>${I.people}On file</dt><dd>${e.work} work emails · ${e.phone} mobile numbers${e.personal ? ` · ${e.personal} personal emails (no longer collected)` : ''}</dd>
          <dt>${I.key}Two-step sign-in</dt><dd>${s.adminsWithoutTwoStep.length ? `<span class="pill warn">${s.adminsWithoutTwoStep.length} with a role haven't set it up</span>` : '<span class="pill ok">Everyone with a role has it on</span>'}</dd>
          <dt>${I.bell}Alerts sent outside the app</dt><dd>${s.webhook ? '<span class="pill ok">Yes (webhook)</span>' : 'Not set up. Add ALERT_WEBHOOK_URL to post alerts to a Teams or Slack channel.'}</dd>
        </dl>
        ${s.adminsWithoutTwoStep.length ? `<small class="muted">Not set up yet: ${s.adminsWithoutTwoStep.map(x => `<a href="#/admin/person/${x.id}">${esc(x.name)}</a>`).join(', ')}. Their admin tools stay off until they do.</small>` : ''}</div>
      <form class="panel" id="cxf"><h2>Contact List for a Mail Merge</h2>
        <p class="muted" style="margin:0">The only way to see everyone's contact details at once. Each export is logged with your reason and raises a security alert. Delete the file when you're done.</p>
        <div class="field"><label for="cxp">Why do you need it?</label><input class="input" id="cxp" name="purpose" maxlength="200" required placeholder="e.g. Mailing volunteer award letters"></div>
        <div class="formgrid"><div class="field"><label for="cxm">Market</label><select class="input" id="cxm" name="market_id"><option value="">All markets</option>${S.meta.markets.map(m => `<option value="${m.id}">${esc(m.name)}</option>`).join('')}</select></div>
          <div class="field"><label for="cxw">Include</label><select class="input" id="cxw" name="fields"><option value="all">Emails and mobile numbers</option><option value="work_email">Emails only</option><option value="phone">Mobile numbers only</option></select></div></div>
        <label class="toggle"><input type="checkbox" name="text_ok_only"><span class="sw"></span><small>Only people who agreed to texts</small></label>
        <p class="err" id="cxe" hidden></p><button class="btn red" type="submit">Export CSV</button></form></div>
      <a class="panel" href="#/admin/network" style="display:flex;gap:12px;align-items:center;text-decoration:none;color:inherit">${I.lock}<span style="flex:1"><b>Bank Network Lock</b><br><small class="muted">Choose sections that open only from the bank's network. Built, switched off until go-live.</small></span>›</a>
      <div class="panel"><div class="btnrow" style="justify-content:space-between"><h2>Alerts${s.unseen ? ` <span class="pill warn">${s.unseen} new</span>` : ''}</h2>${s.unseen ? '<button class="btn ghost sm" id="seen">Mark all as seen</button>' : ''}</div>
        <div class="tablewrap"><table class="stbl tight"><thead><tr><th>When</th><th>Type</th><th>What happened</th><th>Seen</th></tr></thead><tbody>
        ${s.alerts.map(x => `<tr><td>${when(x.at)}</td><td>${esc(ALERT[x.kind] || x.kind)}</td><td>${esc(x.message)}</td><td>${x.seen_at ? esc(x.seen_by || '') : '<span class="pill warn">New</span>'}</td></tr>`).join('') || '<tr><td colspan="4" class="muted">No alerts.</td></tr>'}
        </tbody></table></div></div>`;
    if ($('#seen')) $('#seen').addEventListener('click', async () => { try { await api('POST', '/admin/security/alerts/seen'); vSecurity(); } catch (err) { toast(err.message); } });
    $('#cxf').addEventListener('submit', async ev => {
      ev.preventDefault();
      const f = ev.target;
      try {
        const r = await fetch('/api/admin/contacts/export', { method: 'POST', credentials: 'same-origin', headers: { 'X-Requested-With': 'cc', 'Content-Type': 'application/json' },
          body: JSON.stringify({ purpose: f.purpose.value, market_id: f.market_id.value || null, fields: f.fields.value, text_ok_only: f.text_ok_only.checked }) });
        if (!r.ok) { let d = {}; try { d = await r.json(); } catch (x) { /* */ } throw new Error(d.error || 'Export failed.'); }
        const url = URL.createObjectURL(await r.blob());
        const a = document.createElement('a'); a.href = url; a.download = `contact-list-${S.meta.today}.csv`; document.body.appendChild(a); a.click(); a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
        toast('Exported. This was logged.'); vSecurity();
      } catch (err) { showErr($('#cxe'), err); }
    });
  }

  // ================= email from the bank (culture@cnbtx.com) =================
  // Writers (Culture Committee, Marketing) save drafts. Administrators send a test to themselves, then send.
  // Emails stay drafts until the sending service is set up and turned on in Render.
  const EST = { draft: '<span class="pill">Draft</span>', sending: '<span class="pill warn">Sending</span>', sent: '<span class="pill ok">Sent</span>' };
  function emailService(sv) {
    if (sv.live) return `<span class="pill ok">Live from ${esc(sv.from)}</span>`;
    if (sv.configured) return '<span class="pill warn">Set up, not turned on</span>';
    return '<span class="pill warn">Drafts only</span>';
  }
  function emailServiceNote(sv) {
    if (sv.live) return `Emails go out through ${esc(sv.providerLabel)} from <b>${esc(sv.fromName)} &lt;${esc(sv.from)}&gt;</b>, to CNB work email only (${sv.domains.map(esc).join(', ')}).`;
    if (sv.configured) return `${esc(sv.providerLabel)} is connected. Administrators can send a test to their own work email to check that it arrives. Sending to employees turns on when an administrator sets <code>MAIL_LIVE</code> to <code>true</code> in Render.`;
    return `You can write and save drafts now. Nothing is sent until IT finishes the email setup for ${esc(sv.from)} and an administrator adds the service keys in Render${sv.missing.length ? ` (still missing: ${sv.missing.map(k => `<code>${esc(k)}</code>`).join(', ')})` : ''}. Keys are never shown here.`;
  }
  const reachLine = r => `<b>${r.reach}</b> of ${r.total} ${r.total === 1 ? 'person' : 'people'} can get this email${r.noEmail ? ` · ${r.noEmail} have no CNB work email on file` : ''}${r.otherDomain ? ` · ${r.otherDomain} have a non-CNB address (skipped)` : ''}`;

  async function vAdminEmail() {
    const d = await get('/admin/email');
    const e = d.everyone;
    main.innerHTML = `<a class="back" href="#/admin">${I.left}Admin Desk</a><h1>Email From the Bank ${emailService(d.service)}</h1>
      <div class="formgrid">
      <div class="panel"><h2>Sending</h2><p style="margin:0">${emailServiceNote(d.service)}</p></div>
      <div class="panel"><h2>Who Email Reaches</h2><p style="margin:0">${reachLine(e)}.</p>
        <p class="muted" style="margin:6px 0 0">Work emails come from the roster import. Many employees don't check their CNB email, so post important news on Home too.</p></div>
      </div>
      <a class="btn red xwide" href="#/admin/email/new">${I.plus}New email</a>
      <div class="panel"><h2>Emails</h2><div class="tablewrap"><table class="stbl tight"><thead><tr><th>Subject</th><th>Status</th><th>People</th><th>Who</th><th>When</th></tr></thead><tbody>
      ${d.rows.map(m => `<tr><td><a href="#/admin/email/${m.id}">${esc(m.subject)}</a></td><td>${EST[m.status]}</td>
        <td>${m.status === 'draft' ? '—' : `${m.n_sent} sent${m.n_pending ? `, ${m.n_pending} to go` : ''}${m.n_failed ? `, ${m.n_failed} failed` : ''}`}</td>
        <td>${esc(m.status === 'draft' ? m.created_name : m.sent_name || '')}</td>
        <td>${new Date(m.sent_at || m.updated_at).toLocaleString('en-US', { dateStyle: 'short', timeStyle: 'short' })}</td></tr>`).join('') || '<tr><td colspan="5" class="muted">No emails yet.</td></tr>'}
      </tbody></table></div></div>`;
  }

  async function vAdminEmailEdit(id) {
    const isNew = id === 'new';
    const [o, d] = await Promise.all([get('/admin/email/options'), isNew ? null : get('/admin/email/' + id)]);
    const m = d ? d.message : { subject: '', body: 'Hi {first_name},\n\n', button_label: '', button_url: '', audience: {}, status: 'draft' };
    const sv = d ? d.service : (await get('/admin/email')).service;
    const canSend = d ? d.canSend : can('email.send');
    const a = { markets: [], departments: [], branches: [], groups: [], ...(m.audience || {}) };
    const draft = m.status === 'draft';
    const ro = draft ? '' : 'disabled';
    const checks = (name, list, sel) => `<div class="chips" style="display:flex;flex-wrap:wrap;gap:6px">${list.map(x => `<label class="chip" style="display:inline-flex;gap:6px;align-items:center"><input type="checkbox" name="${name}" value="${x.id}" ${sel.includes(x.id) ? 'checked' : ''} ${ro}>${esc(x.name)}</label>`).join('')}</div>`;
    const groups = o.groups.map(([k, l]) => ({ id: k, name: l }));
    main.innerHTML = `<a class="back" href="#/admin/email">${I.left}Email from the bank</a><h1>${isNew ? 'New Email' : esc(m.subject)} ${EST[m.status]} ${emailService(sv)}</h1>
      ${!draft ? `<div class="panel"><h2>Sent</h2><p style="margin:0">Sent by ${esc(m.sent_name || '')} on ${new Date(m.sent_at).toLocaleString('en-US', { dateStyle: 'medium', timeStyle: 'short' })} through ${esc(m.provider || '')}.
        <b>${m.n_sent}</b> sent${m.n_pending ? `, ${m.n_pending} still going out` : ''}${m.n_failed ? `, <b>${m.n_failed}</b> failed` : ''}${m.n_skipped ? `, ${m.n_skipped} skipped (stopped emails or no work email)` : ''}.</p>
        ${d.failures.length ? `<ul>${d.failures.map(f => `<li>${esc(f.who)}: ${esc(f.error)}</li>`).join('')}</ul>` : ''}</div>` : ''}
      <form class="panel" id="emf" style="max-width:980px"><h2>Message</h2>
        ${d && d.attachment ? `<p class="note" style="background:var(--surface-2);color:var(--fg)"><b>Attached:</b> ${esc(d.attachment.label)}${d.attachment.period ? `, ${d.attachment.period.quarter ? 'Q' + d.attachment.period.quarter + ' ' : ''}${d.attachment.period.year}` : ''}. Each PDF is made at the moment it's sent.</p>` : ''}
        <div class="field"><label for="ems">Subject</label><input class="input" id="ems" name="subject" maxlength="150" value="${esc(m.subject)}" required ${ro}></div>
        <div class="field"><label for="emb">Message</label><textarea class="input" id="emb" name="body" rows="12" maxlength="20000" required ${ro}>${esc(m.body)}</textarea>
          <small>Plain text. A blank line starts a new paragraph. **Two stars** make bold. Links must start with https://. {first_name} becomes each person's first name. Don't include customer information or anything confidential.</small></div>
        <div class="formgrid"><div class="field"><label for="ebl">Button text (optional)</label><input class="input" id="ebl" name="button_label" maxlength="40" value="${esc(m.button_label || '')}" placeholder="Sign up" ${ro}></div>
          <div class="field"><label for="ebu">Button link (optional)</label><input class="input" id="ebu" name="button_url" maxlength="500" value="${esc(m.button_url || '')}" placeholder="https://…" ${ro}><small>Leave empty to link to the app.</small></div></div>
        <h2>Who Gets It</h2><p class="muted" style="margin-top:0">Leave a section empty to include everyone. Picks in different sections narrow the list.</p>
        <div class="field"><label>Market</label>${checks('markets', o.markets, a.markets)}</div>
        <div class="field"><label>Department</label>${checks('departments', o.departments, a.departments)}</div>
        <div class="field"><label>Branch</label>${checks('branches', o.branches, a.branches)}</div>
        <div class="field"><label>Group</label>${checks('groups', groups, a.groups)}</div>
        <div class="field"><label for="eop">Signed up for an event</label><select class="input" id="eop" name="opp" ${ro}><option value="">Any (not limited to an event)</option>${o.opps.map(x => `<option value="${x.id}" ${Number(a.opp) === x.id ? 'selected' : ''}>${esc(x.title)} (${fmtDate(x.date)})</option>`).join('')}</select></div>
        <p id="emr" class="note" style="background:var(--surface-2);color:var(--fg)">${d && d.reach ? reachLine(d.reach) : 'Counting…'}</p>
        <p class="err" id="eme" hidden></p>
        ${draft ? `<div class="btnrow"><button class="btn ${canSend ? 'ghost' : 'red'}" type="submit">Save draft</button>
          ${!isNew ? '<button class="btn ghost" type="button" id="emdel">Delete draft</button>' : ''}
          ${!isNew && canSend && sv.configured ? '<button class="btn ghost" type="button" id="emtest">Send me a test</button>' : ''}
          ${!isNew && canSend ? `<button class="btn red" type="button" id="emsend" ${sv.live ? '' : 'disabled'}>${I.send}Send</button>` : ''}</div>
          <p class="muted" id="emnote">${!canSend ? 'An administrator reviews and sends it.' : !sv.live ? 'Send turns on when the sending service is set up and turned on. Until then this stays a draft.' : 'Save first. Then send yourself a test before sending to everyone.'}</p>` : ''}
      </form>
      ${d ? `<div class="panel" style="max-width:680px"><h2>Preview</h2><p class="muted" style="margin-top:0">What ${esc(S.me.first_name)} would see (saved version).</p>
        <iframe id="emprev" title="Email preview" sandbox="allow-same-origin" style="width:100%;height:520px;border:1px solid var(--line);border-radius:8px;background:#fff"></iframe></div>` : ''}`;
    if (d) $('#emprev').srcdoc = d.preview;
    const f = $('#emf');
    const read = () => ({
      subject: f.subject.value, body: f.body.value, button_label: f.button_label.value, button_url: f.button_url.value,
      audience: { markets: [...f.querySelectorAll('[name=markets]:checked')].map(x => Number(x.value)), departments: [...f.querySelectorAll('[name=departments]:checked')].map(x => Number(x.value)),
        branches: [...f.querySelectorAll('[name=branches]:checked')].map(x => Number(x.value)), groups: [...f.querySelectorAll('[name=groups]:checked')].map(x => x.value), opp: f.opp.value ? Number(f.opp.value) : null }
    });
    let lastReach = d && d.reach ? d.reach.reach : null;
    let dirty = false;
    const recount = async () => { try { const r = await api('POST', '/admin/email/reach', { audience: read().audience, attachment: d && d.attachment ? d.attachment.kind : null }); lastReach = r.reach; $('#emr').innerHTML = reachLine(r); } catch (err) { $('#emr').textContent = err.message; } };
    if (draft) {
      f.addEventListener('change', e => { dirty = true; if (e.target.closest('[name=markets],[name=departments],[name=branches],[name=groups],[name=opp]')) recount(); });
      f.addEventListener('input', () => { dirty = true; });
      if (isNew) recount();
      f.addEventListener('submit', async e => {
        e.preventDefault();
        try {
          if (isNew) { const r = await api('POST', '/admin/email', read()); toast('Draft saved.'); go('#/admin/email/' + r.id); }
          else { await api('PUT', '/admin/email/' + id, read()); toast('Draft saved.'); vAdminEmailEdit(id); }
        } catch (err) { showErr($('#eme'), err); }
      });
    }
    const del = $('#emdel');
    if (del) del.addEventListener('click', async () => {
      if (!(await ask('Delete this draft?', { yes: 'Delete' }))) return;
      try { await api('DELETE', '/admin/email/' + id); toast('Draft deleted.'); go('#/admin/email'); } catch (err) { showErr($('#eme'), err); }
    });
    const tb = $('#emtest');
    if (tb) tb.addEventListener('click', async () => {
      if (dirty) return showErr($('#eme'), new Error('Save the draft first, so the test matches.'));
      tb.disabled = true;
      try { const r = await api('POST', '/admin/email/' + id + '/test'); toast('Test sent.'); $('#emnote').textContent = r.message; } catch (err) { showErr($('#eme'), err); }
      tb.disabled = false;
    });
    const sb = $('#emsend');
    if (sb) sb.addEventListener('click', async () => {
      if (dirty) return showErr($('#eme'), new Error('Save the draft first.'));
      if (!lastReach) return showErr($('#eme'), new Error('No one in this audience can get email.'));
      if (!(await ask(`Send "${m.subject}" to ${lastReach} ${lastReach === 1 ? 'person' : 'people'} from ${sv.from}? This can't be undone.`, { yes: `Send to ${lastReach}` }))) return;
      sb.disabled = true;
      try {
        const r = await api('POST', '/admin/email/' + id + '/send', { expected: lastReach });
        toast(`Sending to ${r.people}. About ${r.minutes} minute${r.minutes === 1 ? '' : 's'}.`); vAdminEmailEdit(id);
      } catch (err) { sb.disabled = false; showErr($('#eme'), err); }
    });
  }

  // Profile: app notifications on this device.
  async function pushRow() {
    const box = $('#pushRow'); if (!box) return;
    if (!pushSupported()) { box.innerHTML = `<small class="muted">${isIOS() && !standalone() ? 'On iPhone, add the app to your Home Screen first (Share, then Add to Home Screen), then turn them on here.' : "This browser doesn't support app notifications."}</small>`; return; }
    const reg = await navigator.serviceWorker.ready.catch(() => null);
    const sub = reg ? await reg.pushManager.getSubscription().catch(() => null) : null;
    const on = !!sub && Notification.permission === 'granted';
    box.innerHTML = on ? `<span class="pill ok">On</span><button class="btn ghost sm" type="button" id="pTest">Send me a test</button><button class="btn ghost sm" type="button" id="pOff">Turn off</button>`
      : `<button class="btn ghost sm" type="button" id="pOn">${I.bell}Turn on reminders</button><small class="muted">A heads-up 24 hours before your shifts.</small>`;
    if ($('#pOn')) $('#pOn').addEventListener('click', async () => { await pushOn(); pushRow(); });
    if ($('#pOff')) $('#pOff').addEventListener('click', async () => { await pushOff(); pushRow(); });
    if ($('#pTest')) $('#pTest').addEventListener('click', async () => { try { const r = await api('POST', '/push/test'); toast(r.delivered ? 'Sent. It should pop up in a moment.' : 'Not delivered. Try turning notifications off and on.'); } catch (err) { toast(err.message); } });
  }
  // ================= photo gallery (live) =================
  // Kept simple (Eddie, Dec 13 2026): albums grouped by month in a tight photo grid; the date and photo count sit on a
  // navy bar inside each cover. Dec 16 2026: Eddie added a one-line event name bar above the date (see fitEventNames).
  const monthName = iso => iso ? d8(iso.slice(0, 7) + '-15').toLocaleDateString('en-US', { month: 'long', year: 'numeric' }) : 'Other';
  async function vGallery() {
    const { albums, market, markets: allMk = [] } = await get('/gallery');
    // Market picker: your market, any other market, or all of CNB.
    const markets = [...new Set([...allMk, ...albums.map(a => a.market)])].sort((x, y) => (x === market ? -1 : y === market ? 1 : x.localeCompare(y)));
    let pick = sessionStorage.getItem('cc_galm') || 'all';
    if (pick === 'mine') pick = market;
    if (pick !== 'all' && !markets.includes(pick)) pick = 'all';
    const list = pick === 'all' ? albums : albums.filter(a => a.market === pick);
    const groups = [];
    for (const a of list) { const m = monthName(a.date); const g = groups[groups.length - 1]; if (g && g.m === m) g.items.push(a); else groups.push({ m, items: [a] }); }
    main.innerHTML = band(`<h1>Photo Gallery</h1><p>${pick === 'all' ? '' : esc(pick) + ': '}${list.length} events, ${list.reduce((x, a) => x + a.count, 0).toLocaleString('en-US')} photos</p>`)
      + `<div class="galtop"><a class="btn red sm" href="#/share-photos">${I.camera}Share photos</a>
        ${markets.length > 1 ? `<label class="galsel"><span class="sr">Market</span><select class="input" id="galm">${[...markets, 'all'].map(m => `<option value="${esc(m)}" ${pick === m ? 'selected' : ''}>${m === 'all' ? 'All of CNB' : esc(m)}</option>`).join('')}</select></label>` : ''}</div>
      ${groups.length ? groups.map(g => `<section class="galmonth"><h2>${esc(g.m)}</h2><div class="galgrid">${g.items.map(a => `<a class="galbum" href="#/gallery/${esc(a.id)}" aria-label="${a.title ? esc(a.title) + ', ' : ''}${a.date ? fmtDate(a.date, { month: 'long', day: 'numeric' }) : 'Photos'}, ${a.count} photos, ${esc(a.market)}"><img src="${esc(a.cover)}" alt="" loading="lazy"><span class="galbar">${a.title ? `<em class="galev" title="${esc(a.title)}">${esc(a.title)}</em>` : ''}<span class="galrow"><b>${a.date ? fmtDate(a.date, { month: 'short', day: 'numeric' }) : 'Photos'}</b><small>${I.camera}${a.count}</small></span></span></a>`).join('')}</div></section>`).join('')
        : `<div class="panel empty">No albums${pick === 'all' ? '' : ' from ' + esc(pick)} yet. <a href="#/share-photos">Share your photos</a></div>`}`;
    if ($('#galm')) $('#galm').addEventListener('change', e => { sessionStorage.setItem('cc_galm', e.target.value); vGallery(); });
    fitEventNames();
  }
  // Event names on album covers (Eddie, Dec 16 2026): one line, one font size for every card. The size is set so the
  // longest name in the whole gallery fits the card width (never smaller than 9px); anything still too long ends in "…".
  function fitEventNames() {
    const grids = [...document.querySelectorAll('.galgrid')];
    const names = [...document.querySelectorAll('.galgrid .galev')];
    if (!names.length) return;
    const first = names[0], cs = getComputedStyle(first);
    const avail = first.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
    if (!(avail > 0)) return;
    const ctx = (fitEventNames.c = fitEventNames.c || document.createElement('canvas')).getContext('2d');
    const BASE = 13, MIN = 9;
    ctx.font = `${cs.fontWeight} ${BASE}px ${cs.fontFamily}`;
    const widest = Math.max(...names.map(n => ctx.measureText(n.textContent).width));
    const size = Math.max(MIN, Math.min(BASE, Math.floor(BASE * avail / widest * 10) / 10));
    grids.forEach(g => g.style.setProperty('--galev', size + 'px'));
    if (!fitEventNames.on) { fitEventNames.on = true; let t; window.addEventListener('resize', () => { clearTimeout(t); t = setTimeout(fitEventNames, 150); }); }
  }
  async function vGalleryAlbum(id) {
    const { album: a, canEdit } = await get('/gallery/' + encodeURIComponent(id));
    const paras = t => esc(t).split(/\n{2,}/).map(x => `<p>${x.replace(/\n/g, '<br>')}</p>`).join('');
    main.innerHTML = `<a class="back" href="#/gallery">${I.left}Photo gallery</a>
      <header class="galhead"><h1>${a.date ? fmtDate(a.date, { month: 'long', day: 'numeric', year: 'numeric' }) : 'Photos'}<small>${a.count} photos · ${esc(a.market)}</small></h1>
        ${canEdit ? `<p class="galname">Event name <b>${esc(a.title)}</b> <small class="muted">(shown on the album cover in the gallery, on one line)</small> <button class="btn ghost sm" type="button" id="gnEdit">Rename</button></p>` : ''}</header>
      <div class="galdesc" id="gdesc">${a.description ? `<h2>What We Did</h2>${paras(a.description)}` : ''}
        ${canEdit ? `<button class="btn ghost sm" type="button" id="gdEdit">${a.description ? 'Edit description' : `${I.plus}Add what we did`}</button>` : ''}</div>
      <div class="btnrow galshare"><a class="btn ghost sm" href="#/share-photos/${esc(a.id)}">${I.camera}Add your photos</a></div>
      ${canEdit ? '<p class="xnote" style="margin:0 0 8px">Tap a photo, then "Make cover" to pick the album cover.</p>' : ''}
      <div class="galthumbs">${a.photos.map((p, i) => `<button type="button" data-ph="${i}" aria-label="Open photo ${i + 1}" class="${i === a.cover && canEdit ? 'iscover' : ''}"><img src="${esc(p.th)}" alt="" loading="lazy">${i === a.cover && canEdit ? '<span class="covtag">Cover</span>' : ''}</button>`).join('')}</div>`;
    if ($('#gnEdit')) $('#gnEdit').addEventListener('click', () => {
      $('.galname').outerHTML = `<form id="gnf" class="galname"><label class="flabel" for="gnt">Event name</label><input class="input" id="gnt" name="title" maxlength="120" value="${esc(a.title)}">
        <div class="btnrow"><button class="btn red sm" type="submit">Save</button><button class="btn ghost sm" type="button" id="gnX">Cancel</button></div></form>`;
      $('#gnt').focus();
      $('#gnX').addEventListener('click', () => vGalleryAlbum(id));
      $('#gnf').addEventListener('submit', async e => {
        e.preventDefault();
        try { await api('PUT', '/gallery/' + encodeURIComponent(id), { title: e.target.title.value }); toast('Renamed.'); vGalleryAlbum(id); } catch (err) { toast(err.message); }
      });
    });
    if ($('#gdEdit')) $('#gdEdit').addEventListener('click', () => {
      $('#gdesc').innerHTML = `<form id="gdf" class="panel"><label class="flabel" for="gdt">What we did</label>
        <textarea class="input" id="gdt" name="description" rows="5" maxlength="2000" placeholder="We spent the morning sorting 4,000 pounds of food with the West Texas Food Bank. Thanks to everyone who came out!">${esc(a.description)}</textarea>
        <div class="btnrow"><button class="btn red" type="submit">Save</button><button class="btn ghost" type="button" id="gdX">Cancel</button></div></form>`;
      $('#gdt').focus();
      $('#gdX').addEventListener('click', () => vGalleryAlbum(id));
      $('#gdf').addEventListener('submit', async e => {
        e.preventDefault();
        try { await api('PUT', '/gallery/' + encodeURIComponent(id), { description: e.target.description.value }); toast('Saved.'); vGalleryAlbum(id); } catch (err) { toast(err.message); }
      });
    });
    const open = i => {
      const wrap = document.createElement('div');
      wrap.className = 'ccmodal gallight'; wrap.setAttribute('role', 'dialog'); wrap.setAttribute('aria-modal', 'true'); wrap.setAttribute('aria-label', 'Photo viewer');
      const paint = () => { wrap.innerHTML = `<div class="glbox"><img src="${esc(a.photos[i].src)}" alt="Photo ${i + 1} of ${a.count}">
        <div class="glbar"><button type="button" class="btn ghost sm" data-g="-1" ${i === 0 ? 'disabled' : ''} aria-label="Previous">${I.left}</button><span>${i + 1} of ${a.count}</span>
        <button type="button" class="btn ghost sm" data-g="1" ${i === a.count - 1 ? 'disabled' : ''} aria-label="Next">${I.right}</button>
        <a class="btn ghost sm" href="${esc(a.photos[i].src)}" download="CNB-${esc(a.date || 'photo')}-${i + 1}.jpg">${I.download}Save</a>
        ${canEdit ? (i === a.cover ? '<span class="pill ok">Cover photo</span>' : '<button type="button" class="btn ghost sm" data-cover>Make cover</button>') : ''}
        <button type="button" class="iconbtn" data-x aria-label="Close">${I.x}</button></div></div>`; };
      paint();
      document.body.appendChild(wrap);
      let restore;
      let changed = false;
      const close = () => { wrap.remove(); restore(); document.removeEventListener('keydown', key); if (changed) vGalleryAlbum(id); };
      const key = e => { if (e.key === 'ArrowRight' && i < a.count - 1) { i++; paint(); } if (e.key === 'ArrowLeft' && i > 0) { i--; paint(); } };
      document.addEventListener('keydown', key);
      restore = trapFocus(wrap, close);
      wrap.addEventListener('click', async e => {
        if (e.target === wrap || e.target.closest('[data-x]')) return close();
        if (e.target.closest('[data-cover]')) {
          try { await api('PUT', '/gallery/' + encodeURIComponent(id), { cover: i }); a.cover = i; changed = true; toast('Cover photo set.'); paint(); } catch (err) { toast(err.message); }
          return;
        }
        const g = e.target.closest('[data-g]'); if (g) { i = Math.min(a.count - 1, Math.max(0, i + Number(g.dataset.g))); paint(); }
      });
    };
    main.querySelectorAll('[data-ph]').forEach(b => b.addEventListener('click', () => open(Number(b.dataset.ph))));
  }

  // ================= share photos (employees) =================
  // Eddie, Dec 13 2026: anyone can share photos from an event; Marketing or an admin approves them first.
  // One photo (take it with the camera) or many (pick from the phone's library). Photos only; videos will live
  // in a separate video library.
  const SHARE_MAX = 30;
  async function vSharePhotos(albumId) {
    const [{ albums }, { rows: mine }] = await Promise.all([get('/gallery'), get('/gallery-share/mine')]);
    const picks = []; // { file, url }
    const mgr = can('photos.manage'); // Marketing and Administrators: their own photos need no approval
    const ST = { pending: ['Waiting for approval', 'warn'], approved: ['In the gallery', 'ok'], rejected: ['Not approved', 'bad'] };
    main.innerHTML = `<a class="back" href="${albumId ? '#/gallery/' + esc(albumId) : '#/gallery'}">${I.left}Photo gallery</a>
      <header class="galhead"><h1>Share Your Photos</h1><p class="muted">${mgr ? 'Your photos go straight into the gallery. Photos other employees share wait for approval.' : 'Marketing reviews photos before they show in the gallery.'}</p></header>
      <form id="spf" class="panel" novalidate>
        <div class="field"><label class="flabel" for="spa">Which event?</label><select class="input" id="spa" name="album">
          ${albums.map(a => `<option value="${esc(a.id)}" ${a.id === albumId ? 'selected' : ''}>${esc(a.title)}${a.date ? ' · ' + fmtDate(a.date, { month: 'short', day: 'numeric' }) : ''}</option>`).join('')}
          <option value="" ${albumId ? '' : 'selected'}>Another event (not listed)</option></select></div>
        <div id="spo"><div class="field"><label class="flabel" for="spt">Event name</label><input class="input" id="spt" name="event_title" maxlength="120" placeholder="Habitat build on Garfield St."></div>
          <div class="field"><label class="flabel" for="spd">Date</label><input class="input" type="date" id="spd" name="event_date" max="${S.meta.today}"></div></div>
        <div class="field"><label class="flabel" for="spc">Caption <span class="muted">(optional)</span></label><textarea class="input" id="spc" name="caption" rows="2" maxlength="500" placeholder="What was happening?"></textarea></div>
        <div class="sppick"><label class="btn ghost">${I.camera}Take a photo<input type="file" accept="image/*" capture="environment" id="spcam" hidden></label>
          <label class="btn ghost">${I.plus}Choose photos<input type="file" accept="image/*" multiple id="spmany" hidden></label></div>
        <p class="xnote">Up to ${SHARE_MAX} at a time. Only share photos of CNB events, and only of people who are OK being in the gallery. Videos will go in the video library, coming later.</p>
        <div class="hphotos"><div id="spgrid" class="hpgrid"></div></div>
        ${mgr ? '<label class="toggle tchk" style="align-items:flex-start"><input type="checkbox" id="sprel"><span class="sw"></span><span>No guests, children or other non-employees appear, or their photo releases are on file.</span></label>' : ''}
        <div id="spe" class="err" role="alert" hidden></div>
        <div class="btnrow"><button class="btn red" type="submit" id="spgo" disabled>${mgr ? 'Add to the gallery' : 'Send for approval'}</button></div>
      </form>
      ${mine.length ? `<section class="panel"><h2>Your Shared Photos</h2><ul class="xlist">${mine.map(x => `<li><div class="spmine">${x.photos.slice(0, 3).map(pid => `<img src="/api/gallery-share/photo/${pid}?size=t" alt="">`).join('')}</div>
        <span class="xtx"><b>${esc(x.album_title)}</b><small>${x.photos.length} photo${x.photos.length === 1 ? '' : 's'} · sent ${fmtDate(String(x.submitted_at).slice(0, 10), { month: 'short', day: 'numeric' })}${x.decision_note ? ' · ' + esc(x.decision_note) : ''}</small></span>
        <span class="pill ${ST[x.status][1]}">${ST[x.status][0]}</span></li>`).join('')}</ul></section>` : ''}`;
    const other = () => { $('#spo').hidden = !!$('#spa').value; };
    $('#spa').addEventListener('change', other); other();
    const paint = () => {
      $('#spgrid').innerHTML = picks.map((x, i) => `<div class="hp"><img src="${x.url}" alt="Photo ${i + 1}"><button type="button" class="iconbtn" data-rm="${i}" aria-label="Remove photo ${i + 1}">${I.x}</button></div>`).join('');
      $('#spgo').disabled = !picks.length;
      const n = `${picks.length} photo${picks.length === 1 ? '' : 's'}`;
      $('#spgo').textContent = mgr ? (picks.length ? `Add ${n} to the gallery` : 'Add to the gallery') : (picks.length ? `Send ${n} for approval` : 'Send for approval');
    };
    $('#spgrid').addEventListener('click', e => { const b = e.target.closest('[data-rm]'); if (b) { picks.splice(Number(b.dataset.rm), 1); paint(); } });
    const add = async e => {
      const all = [...e.target.files]; e.target.value = '';
      const files = all.filter(f => /^image\//.test(f.type) || IMG_RX.test(f.name));
      if (files.length < all.length) toast('Only photos can be shared here. Videos will go in the video library.');
      if (picks.length + files.length > SHARE_MAX) toast(`Up to ${SHARE_MAX} photos at a time.`);
      for (const f of files.slice(0, SHARE_MAX - picks.length)) {
        try { const img = await decode(f); const th = await toJpeg(img, 360, 0.75); if (img.close) img.close(); picks.push({ file: f, url: 'data:image/jpeg;base64,' + await fileB64(th.blob) }); paint(); }
        catch (err) { toast("A photo couldn't be read. Try a different one."); }
      }
    };
    $('#spcam').addEventListener('change', add); $('#spmany').addEventListener('change', add);
    paint();
    $('#spf').addEventListener('submit', async e => {
      e.preventDefault();
      const f = e.target, btn = $('#spgo');
      if (!f.album.value && !f.event_title.value.trim()) return showErr($('#spe'), new Error('Name the event, or pick one from the list.'));
      if (mgr && !$('#sprel').checked) return showErr($('#spe'), new Error('Check the photo releases box first.'));
      btn.disabled = true;
      let sub = null;
      try {
        sub = (await api('POST', '/gallery-share', { album: f.album.value, event_title: f.event_title.value, event_date: f.event_date.value, caption: f.caption.value })).id;
        for (let i = 0; i < picks.length; i++) {
          btn.textContent = `Uploading ${i + 1} of ${picks.length}…`;
          const img = await decode(picks[i].file);
          const full = await toJpeg(img, 1400, 0.82), th = await toJpeg(img, 480, 0.75);
          if (img.close) img.close();
          await api('POST', `/gallery-share/${sub}/photos`, { full: await fileB64(full.blob), thumb: await fileB64(th.blob) });
        }
        const done = await api('POST', `/gallery-share/${sub}/submit`, mgr ? { releases: true } : {});
        toast(done.published ? 'Added to the gallery.' : 'Thanks! Your photos were sent for approval.');
        vSharePhotos(albumId);
      } catch (err) {
        if (sub) api('DELETE', `/gallery-share/${sub}`).catch(() => {});
        showErr($('#spe'), err); paint();
      }
    });
  }

  // ================= admin: shared photos to approve =================
  async function vAdminPhotos() {
    const { rows, albums } = await get('/admin/gallery-submissions');
    main.innerHTML = `<a class="back" href="#/admin">${I.left}Admin Desk</a>
      <header class="galhead"><h1>Photos</h1><p class="muted">Photos employees shared. Nothing shows in the gallery until you approve it.</p></header>
      <div class="toolbar"><span class="chip" aria-pressed="true">Photos to approve</span><a class="chip" href="#/admin/import/photos">Event albums</a></div>
      ${rows.length ? rows.map(x => `<section class="panel spq" data-sid="${x.id}">
        <h2>${esc(x.first_name)} ${esc(x.last_name)} <small class="muted">${esc(x.branch || x.market || '')}</small></h2>
        <p class="muted">${x.album_title ? esc(x.album_title) : `New event: <b>${esc(x.event_title || '')}</b>${x.event_date ? ' · ' + fmtDate(x.event_date, { month: 'long', day: 'numeric', year: 'numeric' }) : ''}`} · ${x.photos.length} photo${x.photos.length === 1 ? '' : 's'}</p>
        ${x.caption ? `<p>“${esc(x.caption)}”</p>` : ''}
        <div class="spqgrid">${x.photos.map(pid => `<label class="spqph"><img src="/api/gallery-share/photo/${pid}?size=t" alt="" loading="lazy"><input type="checkbox" data-keep="${pid}" checked aria-label="Keep this photo"><span>Keep</span></label>`).join('')}</div>
        <div class="field"><label class="flabel" for="spa${x.id}">Put in album</label><select class="input" id="spa${x.id}" data-album>
          ${x.album_key ? '' : `<option value="" selected>New album: ${esc(x.event_title || 'Shared photos')}</option>`}
          ${albums.map(a => `<option value="${esc(a.id)}" ${a.id === x.album_key ? 'selected' : ''}>${esc(a.title)}</option>`).join('')}</select></div>
        <label class="toggle tchk"><input type="checkbox" data-rel><span class="sw"></span><small>No guests, children or other non-employees appear, or their photo releases are on file.</small></label>
        <div class="field"><label class="flabel" for="spn${x.id}">Note to ${esc(x.first_name)} <span class="muted">(required to decline)</span></label><input class="input" id="spn${x.id}" data-note maxlength="300"></div>
        <div class="btnrow"><button class="btn red" type="button" data-d="approved">Approve</button><button class="btn ghost" type="button" data-d="rejected">Decline</button></div>
      </section>`).join('') : '<div class="panel empty">Nothing waiting. Shared photos will show here.</div>'}`;
    main.querySelectorAll('.spq').forEach(p => p.addEventListener('click', async e => {
      const b = e.target.closest('[data-d]'); if (!b) return;
      const remove = [...p.querySelectorAll('[data-keep]')].filter(c => !c.checked).map(c => Number(c.dataset.keep));
      b.disabled = true;
      try {
        await api('POST', `/admin/gallery-submissions/${p.dataset.sid}/decide`, { decision: b.dataset.d, note: p.querySelector('[data-note]').value, releases: p.querySelector('[data-rel]').checked, album: p.querySelector('[data-album]').value || undefined, remove });
        toast(b.dataset.d === 'approved' ? 'Approved. The photos are in the gallery.' : 'Declined.'); S.sum = null; vAdminPhotos();
      } catch (err) { toast(err.message); b.disabled = false; }
    }));
  }

  // ================= admin: terms and disclosures =================
  async function vAdminTerms() {
    const t = await get('/admin/terms');
    main.innerHTML = `<a class="back" href="#/admin">${I.left}Admin Desk</a><h1>Terms and Disclosures</h1>
      <div class="kpis"><div class="kpi"><b>${t.counts.accepted}</b><span>Accepted version ${t.version}</span></div><div class="kpi"><b>${t.counts.declined}</b><span>Declined</span><small><a href="#/admin/approvals">Follow up</a></small></div><div class="kpi"><b>${t.counts.with_signin}</b><span>People with a sign-in</span></div></div>
      <div class="note"><b>Everyone sees these the first time they sign in</b>, and again after you publish a new version. Agreeing includes agreeing to texts (with a mobile number). "I don't agree" signs them out and lists them under Approvals so someone can reach out.${t.isDefault ? ' <b>This is the draft wording.</b> Have Compliance and HR review it before employees start signing in.' : ''}</div>
      <form class="panel" id="tmf"><h2>Wording</h2>
        <textarea class="input" name="text" rows="22" style="font:inherit;line-height:1.5">${esc(t.text)}</textarea>
        <small class="muted">Plain text. A blank line starts a new paragraph. Version ${t.version}${t.updated ? `, published ${fmtDate(t.updated, { month: 'short', day: 'numeric', year: 'numeric' })}` : ''}.</small>
        <p class="err" id="tme" hidden></p>
        <button class="btn red" type="submit">Publish as version ${t.version + 1}</button></form>`;
    $('#tmf').addEventListener('submit', async e => {
      e.preventDefault();
      if (!await ask(`Publish version ${t.version + 1}? Everyone will be asked to agree again at their next sign-in.`, { yes: 'Publish', danger: false })) return;
      try { await api('PUT', '/admin/terms', { text: e.target.text.value }); toast('Published.'); vAdminTerms(); } catch (err) { showErr($('#tme'), err); }
    });
  }

  // ================= admin: app notifications (push) and sending rules =================
  async function vAdminPush() {
    const [d, w] = await Promise.all([get('/admin/push'), get('/admin/send-window')]);
    const st = d.stats, set = d.settings;
    const when = x => x ? new Date(x).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : '—';
    const REP = { none: 'Once', weekly: 'Every week', monthly: 'Every month' };
    const KIND = { shift_reminder: 'Shift reminder', board_reminder: 'Board time reminder', campaign: 'Scheduled message', day_of: 'Day-of update' };
    main.innerHTML = `<a class="back" href="#/admin">${I.left}Admin Desk</a><h1>App Notifications</h1>
      <div class="kpis"><div class="kpi"><b>${st.people}</b><span>People with notifications on</span><small>of ${st.employees} employees</small></div><div class="kpi"><b>${st.devices}</b><span>Devices</span></div><div class="kpi"><b>${w.openNow ? 'Open' : 'Closed'}</b><span>Sending window now</span><small>${w.openNow ? 'Until 5 PM Central' : 'Next: ' + when(w.nextOpen)}</small></div></div>
      <div class="note"><b>When anything goes out</b> (texts, notifications, emails): 8 AM to 5 PM Central, Monday to Friday, never on Federal Reserve holidays or the extra closed days below. Shift reminders go about ${set.push_reminder_hours} hours ahead; a weekend or holiday event gets its reminder the business day before, at 3 PM. The only exception is a day-of update an event's organizer sends from the event's sign-up list. iPhones need the app added to the Home Screen (iOS 16.4 or later) to get notifications.</div>
      <form class="panel" id="psf2" style="max-width:560px"><h2>Shift Reminders</h2>
        <label class="toggle"><input type="checkbox" name="push_shift_reminders" ${set.push_shift_reminders ? 'checked' : ''}><span class="sw"></span><small>Remind people before each shift they signed up for</small></label>
        <div class="field"><label for="prh">Hours before</label><input class="input" id="prh" name="push_reminder_hours" type="number" min="1" max="72" value="${set.push_reminder_hours}"><small>Also used for text reminders.</small></div>
        <h2>Board Time Reminders</h2>
        <label class="toggle"><input type="checkbox" name="push_board_reminders" ${set.push_board_reminders ? 'checked' : ''}><span class="sw"></span><small>Each month, remind people with a board seat to log last month's board time</small></label>
        <div class="field"><label for="pbd">Day of the month</label><input class="input" id="pbd" name="push_board_day" type="number" min="1" max="28" value="${set.push_board_day}"><small>Goes out that day during business hours (or the next business day). Skipped if they already logged time for that board last month. Opens the board-hours form for that seat.</small></div>
        <button class="btn red">Save</button></form>
      <form class="panel" id="pcf" style="max-width:640px"><h2>Schedule a Message</h2>
        <p class="muted" style="margin:0">For program news like "New volunteer opportunities are up." Goes to everyone who turned on notifications.</p>
        <div class="formgrid"><div class="field span"><label for="pct">Title</label><input class="input" id="pct" name="title" maxlength="60" required placeholder="New ways to help this month"></div>
          <div class="field span"><label for="pcb">Message</label><textarea class="input" id="pcb" name="body" maxlength="200" rows="2" required placeholder="Check out the new volunteer opportunities in your market."></textarea></div>
          <div class="field"><label for="pcu">Opens</label><select class="input" id="pcu" name="url"><option value="/#/volunteer">Volunteer</option><option value="/#/">Home</option><option value="/#/play">Play</option><option value="/#/gallery">Photo gallery</option></select></div>
          <div class="field"><label for="pcm">Who</label><select class="input" id="pcm" name="market_id"><option value="">Everyone</option>${S.meta.markets.map(m => `<option value="${m.id}">${esc(m.name)}</option>`).join('')}</select></div>
          <div class="field"><label for="pcn">First send</label><input class="input" id="pcn" name="next_at" type="datetime-local" required></div>
          <div class="field"><label for="pcr">Repeat</label><select class="input" id="pcr" name="repeat"><option value="none">Once</option><option value="monthly">Every month</option><option value="weekly">Every week</option></select></div></div>
        <small class="muted">If the time falls outside business hours, it goes out when the window next opens.</small>
        <p class="err" id="pce" hidden></p>
        <div class="btnrow"><button class="btn red" type="submit">Schedule</button></div></form>
      <div class="panel"><h2>Scheduled</h2>${d.campaigns.length ? `<div class="list">${d.campaigns.map(c => `<div class="row"><div class="grow"><b>${esc(c.title)}</b> <span class="pill ${c.status === 'scheduled' ? 'ok' : ''}">${esc(c.status)}</span><br><small class="muted">${esc(c.body)}</small><br>
          <small>${REP[c.repeat]} · ${esc(c.market || 'Everyone')} · next ${when(c.next_at)}${c.sends ? ` · sent ${c.sends}×` : ''}</small></div>
          <button class="btn ghost sm" data-pc="${c.id}" data-a="test" type="button">Send me a test</button>${c.status === 'scheduled' ? `<button class="btn ghost sm" data-pc="${c.id}" data-a="pause" type="button">Pause</button>` : c.status === 'paused' ? `<button class="btn ghost sm" data-pc="${c.id}" data-a="resume" type="button">Resume</button>` : ''}${['scheduled', 'paused'].includes(c.status) ? `<button class="iconbtn" data-pc="${c.id}" data-a="cancel" type="button" title="Cancel">${I.x}</button>` : ''}</div>`).join('')}</div>` : '<p class="muted">Nothing scheduled.</p>'}</div>
      <form class="panel" id="swf" style="max-width:640px"><h2>Holidays and Closed Days</h2>
        <p class="muted" style="margin:0">Nothing goes out on these upcoming Federal Reserve holidays (built in, updated automatically each year):</p>
        <ul class="hol">${w.holidays.map(h => `<li>${fmtDate(h.date, { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' })} · ${esc(h.name)}</li>`).join('')}</ul>
        <div class="field"><label for="swx">Extra closed days (one date per line, like 2026-12-24)</label><textarea class="input" id="swx" name="extra" rows="3">${esc(w.extra.join('\n'))}</textarea></div>
        <button class="btn red">Save closed days</button></form>
      <div class="panel"><h2>Sent (Latest 50)</h2>${d.log.length ? `<div class="tablewrap"><table class="stbl tight"><thead><tr><th>When</th><th>Type</th><th>Title</th><th class="num">People</th><th class="num">Delivered</th></tr></thead><tbody>
        ${d.log.map(x => `<tr><td>${when(x.at)}</td><td>${KIND[x.kind] || esc(x.kind)}</td><td>${esc(x.title)}</td><td class="num">${x.people}</td><td class="num">${x.delivered}</td></tr>`).join('')}</tbody></table></div>` : '<p class="muted">Nothing sent yet.</p>'}</div>`;
    $('#psf2').addEventListener('submit', async e => {
      e.preventDefault(); const f = e.target;
      try { await api('PUT', '/admin/push/settings', { push_shift_reminders: f.push_shift_reminders.checked, push_reminder_hours: Number(f.push_reminder_hours.value), push_board_reminders: f.push_board_reminders.checked, push_board_day: Number(f.push_board_day.value) }); toast('Saved.'); } catch (err) { toast(err.message); }
    });
    $('#pcf').addEventListener('submit', async e => {
      e.preventDefault(); const f = formData(e.target);
      try { await api('POST', '/admin/push/campaigns', { ...f, next_at: new Date(f.next_at).toISOString() }); toast('Scheduled.'); vAdminPush(); } catch (err) { showErr($('#pce'), err); }
    });
    $('#swf').addEventListener('submit', async e => {
      e.preventDefault();
      const extra = e.target.extra.value.split(/[\s,]+/).map(x => x.trim()).filter(Boolean);
      try { await api('PUT', '/admin/send-window', { extra }); toast('Saved.'); vAdminPush(); } catch (err) { toast(err.message); }
    });
    main.querySelectorAll('[data-pc]').forEach(b => b.addEventListener('click', async () => {
      if (b.dataset.a === 'cancel' && !await ask('Cancel this scheduled message?')) return;
      try { const r = await api('POST', `/admin/push/campaigns/${b.dataset.pc}/${b.dataset.a}`); toast(b.dataset.a === 'test' ? (r.delivered ? 'Test sent to your devices.' : 'Turn on notifications on your profile first.') : 'Updated.'); if (b.dataset.a !== 'test') vAdminPush(); } catch (err) { toast(err.message); }
    }));
  }

  // ---------- feature modules ----------
  // Live features that grew out of the preview (tickets, raffles, rewards store...) are in public/mods/*.js, served as /mods.js.
  // They register routes, links and tools on window.CC_MODS and use these shared helpers.
  window.CC = { S, I, $, main, esc, can, roles, hasAdmin, api, get, go, toast, ask, trapFocus, formData, showErr, download, band, ic, chev, stub,
    fmtDate, fmtT, n1, n2, money, compact, d8, tbl, route, boardSeats, hrs };
  // ---------- start ----------
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => {});
  route();
})();
