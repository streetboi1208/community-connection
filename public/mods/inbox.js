/* Notification inbox: bell in the header with an unread count, and the inbox (kept 60 days).
   Same words as the preview (mockup v89 "inbox"). */
(function () {
  const C = () => window.CC;
  (function css() {
    if (document.getElementById('inbcss')) return;
    const s = document.createElement('style'); s.id = 'inbcss';
    s.textContent = '#bellBtn{position:relative;display:inline-grid;place-items:center;width:40px;height:40px;border-radius:99px;color:#fff;margin-right:2px;flex:none}'
      + '#bellBtn svg{width:22px;height:22px}#bellBtn:focus-visible{outline:2px solid #fff;outline-offset:2px}'
      + '#bellBtn .bdg{position:absolute;top:2px;right:0;min-width:18px;height:18px;padding:0 5px;border-radius:99px;background:var(--red,#cc0000);color:#fff;font-size:11px;font-weight:700;line-height:18px;text-align:center}'
      + '.inb{display:grid;gap:8px}.inb a{display:flex;gap:12px;align-items:flex-start;padding:12px 14px;border:1px solid var(--line);border-radius:var(--r,10px);background:var(--surface,#fff);color:inherit;text-decoration:none}'
      + '.inb a.unread{border-left:4px solid var(--red,#cc0000)}.inb a.unread b{font-weight:700}.inb a b{font-weight:600}.inb .dot{width:8px;height:8px;border-radius:99px;background:var(--red,#cc0000);margin-top:7px;flex:none}.inb .dot.off{background:transparent}'
      + '';
    document.head.appendChild(s);
  })();
  let unread = 0, timer = null;
  function paint() {
    const top = document.getElementById('top'); if (!top || top.hidden) return;
    let b = document.getElementById('bellBtn');
    if (!b) {
      b = document.createElement('a'); b.id = 'bellBtn'; b.href = '#/inbox';
      top.insertBefore(b, document.getElementById('avBtn'));
    }
    // The bell sits at the right: after the menu on wide screens, or pushed right when the menu is hidden (phones).
    const nav = document.getElementById('nav');
    b.style.marginLeft = nav && getComputedStyle(nav).display !== 'none' ? '0' : 'auto';
    b.setAttribute('aria-label', unread ? `Notifications, ${unread} unread` : 'Notifications');
    b.innerHTML = C().I.bell + (unread ? `<span class="bdg">${unread > 99 ? '99+' : unread}</span>` : '');
  }
  async function refresh() {
    try { unread = (await C().get('/inbox/count')).unread; } catch (e) { return; }
    paint();
  }
  const when = d => {
    const t = new Date(d), now = new Date();
    const sameDay = t.toDateString() === now.toDateString();
    return sameDay ? t.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' }) : t.toLocaleDateString('en-US', { month: 'short', day: 'numeric' }) + ', ' + t.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
  };
  async function vInbox() {
    const { get, api, esc, band, main, toast } = C();
    const d = await get('/inbox');
    unread = d.unread; paint();
    const today = new Date().toDateString();
    const groups = [['Today', d.items.filter(x => new Date(x.created_at).toDateString() === today)], ['Earlier', d.items.filter(x => new Date(x.created_at).toDateString() !== today)]].filter(g => g[1].length);
    main.innerHTML = band(`<h1>Notifications</h1><p>Everything the app has sent you in the last ${d.keepDays} days.</p>`)
      + `<section class="xsec">${d.unread ? '<div class="btnrow" style="justify-content:flex-end"><button class="btn sm ghost" type="button" id="inbAll">Mark all as read</button></div>' : ''}
        ${groups.map(([h, list]) => `<h2>${h}</h2><div class="inb">${list.map(x => `<a href="${esc(x.url.replace(/^\//, ''))}" data-inb="${x.id}" class="${x.read ? '' : 'unread'}"><span class="dot ${x.read ? 'off' : ''}" aria-hidden="true"></span><span style="flex:1;min-width:0"><b>${esc(x.title)}</b>${x.read ? '' : ' <span class="sr-only">(unread)</span>'}<br><span class="muted" style="font-size:.88rem">${esc(x.body)}</span></span><small class="muted" style="white-space:nowrap">${when(x.created_at)}</small></a>`).join('')}</div>`).join('')
        || '<div class="empty panel">No notifications yet. Reminders, event updates and news will show up here.</div>'}
        <small class="muted">To get these on your phone too, turn on app notifications on your profile.</small></section>`;
    const all = main.querySelector('#inbAll');
    if (all) all.addEventListener('click', async () => { try { await api('POST', '/inbox/read', { all: true }); toast('All caught up.'); vInbox(); } catch (err) { toast(err.message); } });
    main.querySelectorAll('[data-inb]').forEach(a => a.addEventListener('click', () => { if (a.classList.contains('unread')) api('POST', '/inbox/read', { id: Number(a.dataset.inb) }).catch(() => {}); }));
  }
  function after(hash) {
    if (!C().S.me || hash === '#/login' || hash === '#/password' || hash === '#/terms' || hash === '#/2step') return;
    paint(); if (hash !== '#/inbox') refresh();
    if (!timer) window.addEventListener('resize', paint);
    if (!timer) timer = setInterval(() => { if (!document.hidden) refresh(); }, 120000);
  }
  window.CC_MODS.push({ name: 'inbox', routes: [[/^#\/inbox$/, vInbox]], links: { inbox: () => '#/inbox' }, after });
})();
