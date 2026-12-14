'use strict';
/* CNB Team Hub. Vanilla JS. The server checks every permission; the screens only hide what you can't use. */
(function () {
  const $ = (s, el = document) => el.querySelector(s);
  const $$ = (s, el = document) => [...el.querySelectorAll(s)];
  const main = $('#main');
  const S = { me: null, perms: new Set(), viewAs: Number(sessionStorage.getItem('hubViewAs') || 0) || null, products: null, members: null, cal: null, undo: [], sel: null };
  const esc = v => String(v == null ? '' : v).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const can = p => S.perms.has(p);
  const canAny = (...p) => p.some(can);
  const fmtN = n => Math.round(Number(n) || 0).toLocaleString('en-US');
  const fmtM = n => Math.abs(Number(n)) >= 1e9 ? '$' + (Number(n) / 1e9).toFixed(2) + 'B' : '$' + (Number(n) / 1e6).toFixed(1) + 'M';
  const fmtAxis = n => Math.abs(n) >= 1e9 ? '$' + +(n / 1e9).toFixed(1) + 'B' : Math.abs(n) >= 1e6 ? '$' + +(n / 1e6).toFixed(0) + 'M' : fmtN(n);
  const fmtPct = v => v == null ? '–' : `<span class="${v >= 0 ? 'up' : 'down'}">${v >= 0 ? '+' : ''}${(v * 100).toFixed(1)}%</span>`;
  const MN = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const mLabel = (m, long) => { if (!m) return ''; const [y, mo] = m.split('-').map(Number); return long ? new Date(Date.UTC(y, mo - 1, 15)).toLocaleDateString('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' }) : `${MN[mo - 1]} ${y}`; };
  const when = iso => iso ? new Date(iso).toLocaleString('en-US', { month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' }) : '';
  const day = iso => iso ? new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }) : '';
  const STATUS = { draft: 'Draft', sent: 'Sent to compliance', changes: 'Changes requested', approved: 'Approved', needs_review: 'Needs review', expired: 'Expired' };
  const pill = s => `<span class="pill ${esc(s)}">${esc(STATUS[s] || s)}</span>`;
  const sampleTag = d => d && d.source ? `<span class="pill ${d.sample ? 'sample' : 'approved'}">${esc(d.source)}</span>` : '';
  const CAL_MONTHS = (() => { const a = []; for (let i = 0; i < 16; i++) a.push(`${2027 + Math.floor(i / 12)}-${String(i % 12 + 1).padStart(2, '0')}`); return a; })();
  const IC = {
    home: '<path d="M3 11l9-7 9 7v9a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z"/>', bolt: '<path d="M13 2L4 14h7l-1 8 9-12h-7z"/>', board: '<rect x="3" y="4" width="5" height="16" rx="1"/><rect x="10" y="4" width="5" height="10" rx="1"/><rect x="17" y="4" width="4" height="13" rx="1"/>',
    box: '<path d="M3 7l9-4 9 4-9 4zM3 7v10l9 4 9-4V7M12 11v10"/>', cal: '<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M3 10h18M8 3v4M16 3v4"/>', doc: '<path d="M6 3h9l4 4v14H6z"/><path d="M14 3v5h5M9 13h7M9 17h7"/>',
    img: '<rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="9" cy="10" r="2"/><path d="M21 17l-6-6-9 9"/>', chart: '<path d="M4 20V10M10 20V4M16 20v-7M22 20H2"/>', check: '<path d="M4 12l5 5L20 6"/>',
    gear: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/>',
    list: '<path d="M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01"/>', survey: '<rect x="5" y="4" width="14" height="17" rx="2"/><path d="M9 4V3h6v1M9 10l1.5 1.5L13 9M9 16l1.5 1.5L13 15M15 11h1M15 17h1"/>', more: '<circle cx="5" cy="12" r="1.5"/><circle cx="12" cy="12" r="1.5"/><circle cx="19" cy="12" r="1.5"/>'
  };
  const icon = k => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${IC[k] || ''}</svg>`;

  function toast(msg) { const t = $('#toast'); t.textContent = msg; t.hidden = false; clearTimeout(toast.h); toast.h = setTimeout(() => { t.hidden = true; }, 3500); }
  async function api(method, path, body, raw) {
    const headers = { 'X-Requested-With': 'cc' };
    if (S.viewAs) headers['X-Hub-View-As'] = String(S.viewAs);
    if (body !== undefined && !raw) headers['Content-Type'] = 'application/json';
    if (raw) headers['Content-Type'] = raw;
    const r = await fetch('/api/hub' + path, { method, credentials: 'same-origin', headers, body: body === undefined ? undefined : (raw ? body : JSON.stringify(body)) });
    let d = {}; try { d = await r.json(); } catch (e) { /* not json */ }
    if (r.status === 401) { location.href = '/hub/'; throw new Error('Please sign in.'); }
    if (r.status === 403 && d.mustChange) { location.href = '/#/password'; throw new Error(d.error); }
    if (!r.ok) { const e = new Error(d.error || 'Something went wrong.'); e.data = d; throw e; }
    return d;
  }
  const get = p => api('GET', p);
  const fail = e => toast(e.message);
  async function products() { if (!S.products) S.products = await get('/products'); return S.products; }
  async function members() { if (!S.members) S.members = await get('/members').catch(() => []); return S.members; }
  const prodName = slug => ((S.products || []).find(p => p.slug === slug) || {}).name || slug;

  // ---------- dialogs ----------
  function modal(html, { wide } = {}) {
    const w = document.createElement('div'); w.className = 'modal'; w.setAttribute('role', 'dialog'); w.setAttribute('aria-modal', 'true');
    w.innerHTML = `<div class="box ${wide ? 'wide' : ''}">${html}</div>`;
    document.body.appendChild(w);
    const prev = document.activeElement;
    const close = () => { w.remove(); if (prev && prev.focus) prev.focus(); };
    w.addEventListener('click', e => { if (e.target === w || e.target.closest('[data-close]')) close(); });
    w.addEventListener('keydown', e => { if (e.key === 'Escape') close(); });
    setTimeout(() => { const f = w.querySelector('[autofocus],textarea,input,select,button'); if (f) f.focus(); }, 30);
    return { el: w.firstElementChild, close };
  }
  function ask(message, yes = 'Yes', danger) {
    return new Promise(res => {
      const m = modal(`<h2>${esc(message)}</h2><div class="row"><button class="btn ${danger ? 'red' : ''}" data-y>${esc(yes)}</button><button class="btn ghost" data-close>Go back</button></div>`);
      m.el.querySelector('[data-y]').onclick = () => { m.close(); res(true); };
      m.el.parentElement.addEventListener('click', e => { if (e.target.closest('[data-close]') || e.target === m.el.parentElement) res(false); });
    });
  }
  const productOptions = (list, sel, lane) => `<option value="">No product</option>` + list.filter(p => !lane || p.lanes.includes(lane)).map(p => `<option value="${esc(p.slug)}" ${p.slug === sel ? 'selected' : ''}>${esc(p.name)}</option>`).join('');
  const monthOptions = (sel, blank = 'No month') => `<option value="">${blank}</option>` + CAL_MONTHS.map(m => `<option value="${m}" ${m === sel ? 'selected' : ''}>${mLabel(m)}</option>`).join('');
  const marketOptions = sel => `<option value="">All markets</option>` + Object.keys(S.me.markets).map(m => `<option ${m === sel ? 'selected' : ''}>${esc(m)}</option>`).join('');

  // Item history + comments, shared by every reviewable item.
  async function itemPanel(type, id, title) {
    const t = { idea: 'brainstorm', product: 'products', month: 'calendar', channel: 'calendar', asset: 'assets', doc: 'plans' }[type];
    const [hist, comments] = await Promise.all([get(`/review/${type}/${encodeURIComponent(id)}/history`), get(`/comments/${type}/${encodeURIComponent(id)}`)]);
    const A = { sent: 'Sent to compliance', approved: 'Approved', approved_notes: 'Approved with notes', changes: 'Changes requested', reset: 'Edited after approval, back to Needs review' };
    const m = modal(`<div class="row"><h2 class="grow">${esc(title)}</h2><button class="btn ghost sm" data-close>Close</button></div>
      <h3>Compliance history</h3>${hist.length ? `<div class="list">${hist.map(h => `<div><div class="grow"><b>${esc(A[h.action] || h.action)}</b> by ${esc(h.actor || 'Unknown')}<br><span class="small muted">${when(h.at)}</span>${h.comment ? `<br>“${esc(h.comment)}”` : ''}</div></div>`).join('')}</div>` : '<p class="empty">No compliance activity yet.</p>'}
      <h3>Comments</h3><div class="list" id="cl">${comments.map(c => `<div><div class="grow"><b>${esc(c.author)}</b> <span class="small muted">${when(c.created_at)}</span><br>${esc(c.body)}</div></div>`).join('') || '<p class="empty">No comments yet.</p>'}</div>
      ${can(t + '.comment') ? `<form id="cf" class="row"><input class="input grow" name="body" placeholder="Add a comment" maxlength="2000" required><button class="btn">Post</button></form>` : ''}`);
    const f = m.el.querySelector('#cf');
    if (f) f.onsubmit = async e => { e.preventDefault(); try { await api('POST', `/comments/${type}/${encodeURIComponent(id)}`, { body: f.body.value }); m.close(); toast('Comment posted.'); itemPanel(type, id, title); } catch (x) { fail(x); } };
  }
  async function sendToCompliance(type, id, after) {
    const m = modal(`<h2>Send to compliance</h2><p class="muted">Compliance will see this in their review queue. You can't approve your own item.</p>
      <label class="f">Note for the reviewer (optional)<textarea class="input" name="c" maxlength="1000"></textarea></label><div class="row"><button class="btn red" data-s>Send</button><button class="btn ghost" data-close>Cancel</button></div>`);
    m.el.querySelector('[data-s]').onclick = async () => { try { await api('POST', `/review/${type}/${encodeURIComponent(id)}/send`, { comment: m.el.querySelector('textarea').value }); m.close(); toast('Sent to compliance.'); after && after(); } catch (x) { fail(x); } };
  }
  async function pdfDialog(source, sourceId, { finalAllowed, finalNote } = {}) {
    const m = modal(`<h2>Save as PDF</h2><p class="muted">Creates a dated, read-only snapshot in Plans and Reports. The live version stays editable.</p>
      ${finalAllowed !== undefined ? `<label class="row"><input type="radio" name="k" value="draft" checked> Working draft (everything, marked “Working draft”)</label>
      <label class="row"><input type="radio" name="k" value="final" ${finalAllowed ? '' : 'disabled'}> Final (approved items only)</label>${finalNote ? `<p class="small muted">${esc(finalNote)}</p>` : ''}` : ''}
      <div class="row"><button class="btn red" data-s>Save PDF snapshot</button><button class="btn ghost" data-close>Cancel</button></div>`);
    m.el.querySelector('[data-s]').onclick = async () => {
      const final = (m.el.querySelector('input[name=k]:checked') || {}).value === 'final';
      try { const s = await api('POST', '/snapshots', { source, source_id: sourceId, final }); m.close(); toast(`Saved “${s.title}”.`); window.open(`/api/hub/snapshots/${s.id}/pdf`, '_blank', 'noopener'); } catch (x) { fail(x); }
    };
  }

  // ---------- drag and drop (mouse and pen; phones use tap or the Move menu) ----------
  function draggable(el, { payload, targets, onOver, onDrop }) {
    el.addEventListener('pointerdown', e => {
      if (e.pointerType === 'touch' || e.button !== 0 || e.target.closest('button,select,input,textarea,a')) return;
      const sx = e.clientX, sy = e.clientY; let ghost = null; let over = null;
      const move = ev => {
        if (!ghost) {
          if (Math.hypot(ev.clientX - sx, ev.clientY - sy) < 6) return;
          ghost = el.cloneNode(true); ghost.classList.add('ghostcard'); document.body.appendChild(ghost); el.classList.add('dragging'); document.body.style.cursor = 'grabbing';
          $$(targets).forEach(t => onOver && onOver(t, payload, 'start'));
        }
        ghost.style.left = ev.clientX - 20 + 'px'; ghost.style.top = ev.clientY - 14 + 'px';
        const t = document.elementFromPoint(ev.clientX, ev.clientY); const tgt = t && t.closest(targets);
        if (tgt !== over) { if (over) over.classList.remove('hot'); over = tgt; if (over) over.classList.add('hot'); }
      };
      const up = () => {
        document.removeEventListener('pointermove', move); document.removeEventListener('pointerup', up);
        if (!ghost) return;
        ghost.remove(); el.classList.remove('dragging'); document.body.style.cursor = '';
        $$(targets).forEach(t => { t.classList.remove('hot', 'ok', 'no'); onOver && onOver(t, payload, 'end'); });
        if (over) onDrop(over, payload);
      };
      document.addEventListener('pointermove', move); document.addEventListener('pointerup', up);
    });
  }

  // ---------- shell ----------
  const NAV = [
    ['#/', 'Home', 'home', () => true], ['#/capture', 'Quick Capture', 'bolt', () => can('capture.add')], ['#/board', 'Brainstorm board', 'board', () => can('brainstorm.view')],
    ['#/products', 'Product Library', 'box', () => can('products.view')], ['#/calendar', 'Marketing Calendar', 'cal', () => can('calendar.view')],
    ['#/plans', 'Plans and Reports', 'doc', () => can('plans.view') || can('calendar.export') || can('brainstorm.export') || can('dashboards.export')],
    ['#/assets', 'Asset Library', 'img', () => can('assets.view')], ['#/dash', 'Performance', 'chart', () => can('dashboards.view')],
    ['#/surveys', 'Surveys', 'survey', () => canAny('surveys.view', 'results.view')],
    ['#/review', 'Compliance review', 'check', () => [...S.perms].some(p => p.endsWith('.approve'))], ['#/settings', 'Team settings', 'gear', () => canAny('settings.view', 'settings.manage')]
  ];
  function shell() {
    const hash = location.hash || '#/';
    const cur = h => h === '#/' ? hash === '#/' || hash === '' : hash.startsWith(h);
    const items = NAV.filter(n => n[3]());
    $('#side').innerHTML = items.slice(0, 9).map(n => `<a href="${n[0]}" ${cur(n[0]) ? 'aria-current="page"' : ''}>${icon(n[2])}${n[1]}${n[0] === '#/review' && S.queue ? `<span class="n">${S.queue}</span>` : ''}</a>`).join('')
      + (items.length > 9 ? `<div class="sec">Oversight</div>` + items.slice(9).map(n => `<a href="${n[0]}" ${cur(n[0]) ? 'aria-current="page"' : ''}>${icon(n[2])}${n[1]}${n[0] === '#/review' && S.queue ? `<span class="n">${S.queue}</span>` : ''}</a>`).join('') : '')
      + `<div class="sec">Sample data</div><p class="small muted" style="padding:0 12px">Every chart uses sample numbers until real totals are imported. No customer data is stored here.</p>`;
    const approver = [...S.perms].some(p => p.endsWith('.approve'));
    const tabs = [['#/', 'Home', 'home'], ...(can('brainstorm.view') ? [['#/board', 'Board', 'board']] : approver ? [['#/review', 'Review', 'check']] : []), ...(can('calendar.view') ? [['#/calendar', 'Calendar', 'cal']] : []),
      ...(can('dashboards.view') ? [['#/dash', 'Numbers', 'chart']] : can('products.view') ? [['#/products', 'Products', 'box']] : []), ['#/menu', 'More', 'more']];
    $('#tabbar').innerHTML = tabs.map(t => `<a href="${t[0]}" ${cur(t[0]) ? 'aria-current="page"' : ''}>${icon(t[2])}${t[1]}</a>`).join('');
    $('#who').innerHTML = `${esc(S.me.name)}<small>${esc(S.me.roles.map(r => (S.roleNames || {})[r] || r).join(', '))}</small>`;
    $('#addIdea').hidden = !can('capture.add') || !!S.viewAs;
    $('#previewBar').innerHTML = S.viewAs ? `<div class="preview">Previewing the hub as ${esc(S.me.name)} (read-only). Signed in as ${esc(S.me.actorName)}.<button class="btn sm" id="stopPrev">Stop preview</button></div>` : '';
    const sp = $('#stopPrev'); if (sp) sp.onclick = () => { S.viewAs = null; sessionStorage.removeItem('hubViewAs'); boot(); };
  }
  $('#addIdea').addEventListener('click', () => captureModal());

  const ROUTES = [
    [/^#?\/?$/, vHome], [/^#\/capture$/, vCapture], [/^#\/board$/, vBoard], [/^#\/products$/, vProducts], [/^#\/products\/([\w-]+)$/, vProduct],
    [/^#\/calendar$/, vCalendar], [/^#\/plans$/, vPlans], [/^#\/plans\/(\d+|new)$/, vDoc], [/^#\/assets$/, vAssets], [/^#\/dash$/, vDash], [/^#\/dash\/branches$/, vBranches], [/^#\/dash\/goals$/, vGoals],
    [/^#\/review$/, vReview], [/^#\/settings$/, vSettings], [/^#\/settings\/roles$/, vRoles], [/^#\/settings\/audit$/, vAudit], [/^#\/menu$/, vMenu]
  ];
  async function route() {
    shell();
    const h = (location.hash || '#/').split('?')[0];
    for (const [re, fn] of [...ROUTES, ...HUB.routes]) {
      const m = h.match(re);
      if (m) { main.innerHTML = '<p class="muted">Loading…</p>'; window.scrollTo(0, 0); try { await fn(...m.slice(1)); } catch (e) { main.innerHTML = `<div class="panel"><h2>Can't open this</h2><p class="err">${esc(e.message)}</p><a class="btn ghost" href="#/">Go to Home</a></div>`; } return; }
    }
    main.innerHTML = '<div class="panel"><h2>Not found</h2><a href="#/">Go to Home</a></div>';
  }
  window.addEventListener('hashchange', route);
  // Other Team Hub screens (surveys.js) plug in here and reuse the same helpers.
  const HUB = window.HUB = { routes: [], api, get, esc, modal, ask, toast, fail, can, canAny, icon, $, $$, main, S, day, when, pill, shell, route };

  async function boot() {
    try {
      const me = await get('/me');
      S.me = me; S.perms = new Set(me.perms); S.products = null; S.members = null;
      if (canAny('settings.view', 'settings.manage')) { try { const pp = await get('/admin/people'); S.roleNames = Object.fromEntries(pp.templates.map(t => [t.key, t.name])); } catch (e) { /* ignore */ } }
      S.roleNames = S.roleNames || { admin: 'Admin', marketing: 'Marketing', compliance: 'Compliance', product: 'Product team', branch: 'Branch manager', contributor: 'Contributor', viewer: 'Viewer' };
      route();
    } catch (e) {
      if (S.viewAs) { S.viewAs = null; sessionStorage.removeItem('hubViewAs'); return boot(); }
      main.innerHTML = `<div class="panel"><h2>Team Hub</h2><p class="err">${esc(e.message)}</p><a href="/">Back to Community Connection</a></div>`;
    }
  }

  // ================= Home =================
  async function vHome() {
    const d = await get('/home');
    S.queue = d.queue || 0; shell();
    const tile = (n, l, href) => `<a class="panel kpi" href="${href}" style="text-decoration:none;color:inherit"><b>${n}</b><span>${l}</span></a>`;
    const f = d.featured;
    main.innerHTML = `<div class="phead"><div><div class="eyebrow">My week at a glance</div><h1>Good to see you, ${esc(d.name)}</h1><p>What's featured, what's new, and what's waiting.</p></div>
      ${can('capture.add') ? `<a class="btn red" href="#/capture">${icon('bolt')} Capture an idea</a>` : ''}</div>
      <div class="grid g4 k">
        ${d.ideas ? tile(d.ideas.length, 'Ideas added this week', can('brainstorm.view') ? '#/board' : '#/capture') : ''}
        ${d.waiting ? tile(d.waiting.length, 'Assets waiting on compliance', '#/assets') : ''}
        ${d.queue !== undefined ? tile(d.queue, 'Items in my review queue', '#/review') : ''}
        ${f ? tile(f.consumer.length + f.commercial.length, `Products featured ${f.current ? 'this month' : 'in ' + esc(f.label)}`, '#/calendar') : ''}
      </div>
      <div class="grid g2">
        ${f ? `<section class="panel"><div class="row"><h2 class="grow">${f.current ? 'This month' : 'Next up'}: ${esc(f.label)}</h2>${pill(f.status)}</div>
          <p style="font-family:var(--display);font-size:1.2rem;margin:8px 0;color:var(--red)">“${esc(f.hook)}”</p>
          <div class="grid g2"><div><div class="eyebrow" style="color:var(--navy)">Consumer</div>${f.consumer.map(x => `<div class="prod">${esc(x)}</div>`).join('') || '<p class="empty">Nothing yet</p>'}</div>
          <div><div class="eyebrow">Commercial</div>${f.commercial.map(x => `<div class="prod b">${esc(x)}</div>`).join('') || '<p class="empty">Nothing yet</p>'}</div></div>
          ${f.current ? '' : '<p class="small muted">The calendar starts January 2027, so this shows the next month on it.</p>'}</section>` : ''}
        ${d.ideas ? `<section class="panel"><div class="row"><h2 class="grow">Ideas added this week</h2>${can('brainstorm.view') ? '<a href="#/board">Open board</a>' : ''}</div>
          <div class="list">${d.ideas.map(i => `<div><div class="grow">${esc(i.body)}<br><span class="small muted">${esc(i.creator)} · ${day(i.created_at)}${i.product_name ? ' · ' + esc(i.product_name) : ''}</span></div></div>`).join('') || '<p class="empty">No new ideas yet this week.</p>'}</div></section>` : ''}
        ${d.waiting ? `<section class="panel"><div class="row"><h2 class="grow">Assets waiting on compliance</h2><a href="#/assets">Asset Library</a></div>
          <div class="list">${d.waiting.map(a => `<div><span class="grow">${esc(a.title)}</span><span class="pill">${esc(a.kind)}</span></div>`).join('') || '<p class="empty">Nothing waiting.</p>'}</div></section>` : ''}
        ${d.topBranches ? `<section class="panel"><div class="row"><h2 class="grow">Top by new accounts, ${esc(mLabel(d.month, true))}</h2>${sampleTag(d)}</div>
          <p class="small muted">${esc(d.scopeLabel)}</p>
          <div class="grid g2"><div><h3>Branches</h3><ol>${d.topBranches.map(b => `<li>${esc(b.name)} <b>${fmtN(b.v)}</b></li>`).join('')}</ol></div>
          <div><h3>Products</h3><ol>${d.topProducts.map(b => `<li>${esc(b.name)} <b>${fmtN(b.v)}</b></li>`).join('')}</ol></div></div></section>` : ''}
      </div>`;
  }
  function vMenu() {
    main.innerHTML = `<h1>More</h1><nav class="panel list">${NAV.filter(n => n[3]()).map(n => `<a href="${n[0]}" style="text-decoration:none;color:inherit;min-height:48px">${icon(n[2])}<span class="grow"><b>${n[1]}</b></span></a>`).join('')}
      <a href="/" style="text-decoration:none;color:inherit;min-height:48px"><span class="grow"><b>Back to Community Connection</b></span></a></nav>`;
    $$('nav.panel svg', main).forEach(s => { s.style.width = '22px'; s.style.height = '22px'; });
  }

  // ================= Quick Capture =================
  function captureForm(id) {
    return `<form class="capture grid" id="${id}" autocomplete="off">
      <label class="f"><span class="sr">Your idea</span><textarea class="input" name="body" placeholder="Type or tap the mic and say your idea…" maxlength="2000" required autofocus></textarea></label>
      <div class="row"><button class="btn red" style="flex:1;min-height:52px;font-size:1.05rem">Save idea</button>
        <button type="button" class="mic" data-mic aria-pressed="false" title="Dictate">🎤 Dictate</button></div>
      <details><summary class="small" style="cursor:pointer;min-height:36px">Add product, month or a photo (optional)</summary>
        <div class="opts" style="margin-top:8px"><label class="f">Product<select class="input" name="product"></select></label>
        <label class="f">Month<select class="input" name="month">${monthOptions('')}</select></label>
        <label class="f">Photo or file<input class="input" type="file" name="file" accept="image/*,application/pdf,video/mp4,video/quicktime"></label></div></details>
      <p class="err" data-err hidden></p></form>`;
  }
  async function wireCapture(form, after) {
    const list = await products();
    form.product.innerHTML = productOptions(list, '');
    const mic = form.querySelector('[data-mic]'); const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SR) mic.title = 'Use the microphone key on your phone keyboard to dictate.';
    mic.onclick = () => {
      if (!SR) { form.body.focus(); toast('Tap the microphone on your keyboard to dictate.'); return; }
      const rec = new SR(); rec.lang = 'en-US'; rec.interimResults = false; mic.classList.add('on'); mic.setAttribute('aria-pressed', 'true');
      rec.onresult = e => { form.body.value = (form.body.value ? form.body.value + ' ' : '') + e.results[0][0].transcript; };
      rec.onend = () => { mic.classList.remove('on'); mic.setAttribute('aria-pressed', 'false'); };
      rec.start();
    };
    form.onsubmit = async e => {
      e.preventDefault(); const err = form.querySelector('[data-err]'); err.hidden = true;
      const btn = form.querySelector('button.red'); btn.disabled = true;
      try {
        const file_ids = [];
        const f = form.file.files[0];
        if (f) { const up = await api('POST', '/files?name=' + encodeURIComponent(f.name), f, f.type || 'application/octet-stream'); file_ids.push(up.id); }
        await api('POST', '/ideas', { body: form.body.value, product: form.product.value || null, month: form.month.value || null, file_ids });
        form.reset(); toast('Saved to New ideas.'); after && after();
      } catch (x) { err.textContent = x.message; err.hidden = false; } finally { btn.disabled = false; }
    };
  }
  async function captureModal() {
    const m = modal(`<div class="row"><h2 class="grow">Add idea</h2><button class="btn ghost sm" data-close>Close</button></div>${captureForm('capM')}`);
    await wireCapture(m.el.querySelector('#capM'), () => { m.close(); if ((location.hash || '#/') === '#/board' || location.hash === '#/' || location.hash === '#/capture') route(); });
  }
  async function vCapture() {
    if (!can('capture.add')) throw new Error("You don't have Quick Capture access.");
    main.innerHTML = `<div class="phead"><div><div class="eyebrow">Quick Capture</div><h1>Got an idea?</h1><p>Type it or say it, then Save. It lands in the Brainstorm board's New ideas column.</p></div></div>
      <section class="panel">${captureForm('cap')}</section>
      <section class="panel"><h2>Your recent ideas</h2><div class="list" id="mine"></div></section>
      <section class="panel small"><b>Save this page to your phone's home screen.</b> iPhone: tap Share, then “Add to Home Screen.” Android: tap ⋮, then “Add to Home screen.” It opens straight to this capture page.</section>`;
    const loadMine = async () => { const mine = await get('/ideas/mine'); $('#mine').innerHTML = mine.map(i => `<div><span class="grow">${esc(i.body)}</span><span class="small muted">${day(i.created_at)}</span></div>`).join('') || '<p class="empty">Nothing yet.</p>'; };
    await wireCapture($('#cap'), loadMine); loadMine();
  }

  // ================= Brainstorm board =================
  async function vBoard() {
    const [ideas, list, mem] = await Promise.all([get('/ideas'), products(), members()]);
    const cols = S.me.cols; const edit = can('brainstorm.edit');
    main.innerHTML = `<div class="phead"><div><div class="eyebrow">Brainstorm board</div><h1>Ideas, from spark to calendar</h1>
      <p>${edit ? 'Drag cards between columns (or use Move on a phone). Dropping on “Ready for calendar” offers to place it on the calendar. Only a compliance approval moves a card to Approved.' : 'Vote and comment on ideas.'}</p></div>
      <div class="tools">${can('capture.add') ? `<button class="btn red" id="nw">Add idea</button>` : ''}${can('brainstorm.export') ? `<button class="btn ghost" id="pdf">Save as PDF</button>` : ''}</div></div>
      <div class="board">${cols.map(([k, l]) => {
        const cards = ideas.filter(i => i.col === k);
        return `<section class="col ${k === 'approved' || k === 'sent' ? 'locked' : ''}" data-col="${k}" aria-label="${esc(l)}"><h3>${esc(l)}<span class="pill">${cards.length}</span></h3>${cards.map(card).join('') || '<p class="empty small">No cards</p>'}</section>`;
      }).join('')}</div>`;
    function card(i) {
      const meta = [i.product_name ? `<span class="pill ${(list.find(p => p.slug === i.product) || {}).lanes === 'b' ? 'b' : 'c'}">${esc(i.product_name)}</span>` : '', i.market ? `<span class="pill">${esc(i.market)}</span>` : '', i.month ? `<span class="pill">${mLabel(i.month)}</span>` : '', i.review_status !== 'draft' ? pill(i.review_status) : ''].join('');
      return `<article class="card" data-id="${i.id}" tabindex="0"><p>${esc(i.body)}</p><div class="meta">${meta}</div>
        <div class="small muted">Owner: ${esc(i.owner || 'Unassigned')}${i.file_ids.length ? ` · ${i.file_ids.map(f => `<a href="/api/hub/files/${f}" target="_blank" rel="noopener">file</a>`).join(', ')}` : ''}</div>
        <div class="foot">${can('brainstorm.comment') ? `<button data-vote class="${i.voted ? 'on' : ''}" aria-pressed="${i.voted}">▲ ${i.votes}</button>` : `<span>▲ ${i.votes}</span>`}
        <button data-com>💬 ${i.comments}</button>${edit ? `<button data-edit>Edit</button>` : ''}
        ${edit && i.col !== 'sent' ? `<select data-move aria-label="Move to column"><option value="">Move…</option>${cols.filter(c => c[0] !== i.col && c[0] !== 'approved').map(c => `<option value="${c[0]}">${esc(c[1])}</option>`).join('')}</select>` : ''}</div></article>`;
    }
    const byId = id => ideas.find(i => i.id === Number(id));
    const nw = $('#nw'); if (nw) nw.onclick = () => captureModal();
    const pdf = $('#pdf'); if (pdf) pdf.onclick = () => pdfDialog('board');
    async function move(id, col) {
      try {
        if (col === 'sent' && !(await ask('Send this idea to compliance?', 'Send'))) return;
        await api('POST', `/ideas/${id}/move`, { col });
        if (col === 'ready' && can('calendar.edit')) await offerCalendar(byId(id));
        vBoard();
      } catch (x) { fail(x); }
    }
    $$('.card', main).forEach(el => {
      const i = byId(el.dataset.id);
      el.querySelector('[data-com]').onclick = () => itemPanel('idea', i.id, 'Idea');
      const v = el.querySelector('[data-vote]'); if (v) v.onclick = async () => { try { await api('POST', `/ideas/${i.id}/vote`); vBoard(); } catch (x) { fail(x); } };
      const mv = el.querySelector('[data-move]'); if (mv) mv.onchange = () => mv.value && move(i.id, mv.value);
      const ed = el.querySelector('[data-edit]'); if (ed) ed.onclick = () => editIdea(i, list, mem);
      if (edit && i.col !== 'sent') draggable(el, { payload: i, targets: '.col', onOver: (t, p, ph) => { if (ph === 'start' && (t.dataset.col === 'approved' || t.dataset.col === p.col)) t.classList.add('no'); }, onDrop: t => t.dataset.col !== i.col && t.dataset.col !== 'approved' ? move(i.id, t.dataset.col) : t.dataset.col === 'approved' && toast('Only a compliance approval moves a card to Approved.') });
    });
  }
  async function offerCalendar(i) {
    if (!i.product) { toast('Tag the idea with a product to place it on the calendar.'); return; }
    const p = S.products.find(x => x.slug === i.product);
    return new Promise(res => {
      const m = modal(`<h2>Place on the Marketing Calendar?</h2><p>${esc(i.body)}</p><p class="muted">${esc(p.name)} goes in the ${p.lanes === 'b' ? 'Commercial' : 'Consumer'} slot.</p>
        <label class="f">Month<select class="input" name="m">${monthOptions(i.month || '', 'Pick a month')}</select></label>
        ${p.lanes === 'cb' ? `<label class="f">Slot<select class="input" name="l"><option value="consumer">Consumer</option><option value="commercial">Commercial</option></select></label>` : ''}
        <div class="row"><button class="btn red" data-y>Place it</button><button class="btn ghost" data-close>Not now</button></div>`);
      m.el.querySelector('[data-y]').onclick = async () => {
        const mo = m.el.querySelector('[name=m]').value; if (!mo) return toast('Pick a month.');
        try { await api('POST', `/ideas/${i.id}/to-calendar`, { month: mo, lane: (m.el.querySelector('[name=l]') || {}).value }); S.cal = null; toast(`Added to ${mLabel(mo, true)}.`); m.close(); res(); } catch (x) { fail(x); }
      };
      m.el.parentElement.addEventListener('click', e => { if (e.target.closest('[data-close]')) res(); });
    });
  }
  function editIdea(i, list, mem) {
    const m = modal(`<h2>Edit idea</h2><label class="f">Idea<textarea class="input" name="body" maxlength="2000">${esc(i.body)}</textarea></label>
      <div class="grid g2"><label class="f">Product<select class="input" name="product">${productOptions(list, i.product)}</select></label>
      <label class="f">Market<select class="input" name="market">${marketOptions(i.market)}</select></label>
      <label class="f">Owner<select class="input" name="owner"><option value="">Unassigned</option>${mem.map(x => `<option value="${x.id}" ${x.id === i.owner_id ? 'selected' : ''}>${esc(x.name)}</option>`).join('')}</select></label>
      <label class="f">Month<select class="input" name="month">${monthOptions(i.month)}</select></label></div>
      <div class="row"><button class="btn" data-s>Save</button>${can('brainstorm.delete') ? '<button class="btn ghost" data-d>Delete</button>' : ''}<button class="btn ghost" data-close>Cancel</button></div>`);
    const v = n => m.el.querySelector(`[name=${n}]`).value;
    m.el.querySelector('[data-s]').onclick = async () => { try { await api('PATCH', `/ideas/${i.id}`, { body: v('body'), product: v('product') || null, market: v('market') || null, owner_id: v('owner') || null, month: v('month') || null }); m.close(); vBoard(); } catch (x) { fail(x); } };
    const d = m.el.querySelector('[data-d]'); if (d) d.onclick = async () => { if (await ask('Delete this idea?', 'Delete', true)) { try { await api('DELETE', `/ideas/${i.id}`); m.close(); vBoard(); } catch (x) { fail(x); } } };
  }

  // ================= Product Library =================
  async function vProducts() {
    S.products = null; const list = await products();
    main.innerHTML = `<div class="phead"><div><div class="eyebrow">Product Library</div><h1>Every product, one page each</h1><p>Products that fit both sides show in both columns. The number is how many calendar months feature it.</p></div>
      <div class="tools"><input class="input" id="q" type="search" placeholder="Search products" style="max-width:260px">${can('products.add') ? '<button class="btn" id="add">Add product</button>' : ''}</div></div>
      <div class="lib2"><section class="panel"><div class="colhead c"><h2>Consumer</h2><span class="muted small" id="nc"></span></div><div class="plist" id="lc"></div></section>
      <section class="panel"><div class="colhead b"><h2>Commercial</h2><span class="muted small" id="nb"></span></div><div class="plist" id="lb"></div></section></div>`;
    const draw = () => {
      const s = $('#q').value.toLowerCase(); const f = list.filter(p => p.name.toLowerCase().includes(s));
      const row = (p, lane) => `<a class="prod ${lane}" href="#/products/${esc(p.slug)}"><span>${esc(p.name)}</span>${p.review_status !== 'draft' ? pill(p.review_status) : ''}<span class="k">${p.months}</span></a>`;
      const c = f.filter(p => p.lanes.includes('c')), b = f.filter(p => p.lanes.includes('b'));
      $('#lc').innerHTML = c.map(p => row(p, 'c')).join(''); $('#lb').innerHTML = b.map(p => row(p, 'b')).join('');
      $('#nc').textContent = `${c.length} products`; $('#nb').textContent = `${b.length} products`;
    };
    $('#q').oninput = draw; draw();
    const add = $('#add'); if (add) add.onclick = () => {
      const m = modal(`<h2>Add product</h2><label class="f">Name<input class="input" name="n" maxlength="80"></label><label class="f">Side<select class="input" name="l"><option value="c">Consumer</option><option value="b">Commercial</option><option value="cb">Both</option></select></label><div class="row"><button class="btn" data-s>Add</button><button class="btn ghost" data-close>Cancel</button></div>`);
      m.el.querySelector('[data-s]').onclick = async () => { try { const r = await api('POST', '/products', { name: m.el.querySelector('[name=n]').value, lanes: m.el.querySelector('[name=l]').value }); m.close(); S.products = null; location.hash = '#/products/' + r.slug; } catch (x) { fail(x); } };
    };
  }
  async function vProduct(slug) {
    await products();
    const p = await get('/products/' + slug);
    const edit = can('products.edit');
    const lanes = { c: 'Consumer', b: 'Commercial', cb: 'Consumer and Commercial' }[p.lanes];
    const upcoming = p.featured.filter(f => !f.past);
    main.innerHTML = `<a href="#/products" class="small">← Product Library</a>
      <div class="phead"><div><div class="eyebrow">${esc(lanes)}</div><h1>${esc(p.name)}</h1><p>Updated ${day(p.updated_at)}${p.updated_by_name ? ' by ' + esc(p.updated_by_name) : ''}</p></div>
      <div class="tools">${pill(p.review_status)}${edit && !['sent', 'approved'].includes(p.review_status) ? '<button class="btn red" id="send">Send to compliance</button>' : ''}<button class="btn ghost" id="hist">History and comments</button></div></div>
      ${p.review_status === 'needs_review' ? '<p class="panel small"><b>Needs review:</b> this page was edited after compliance approved it. The earlier approval is still in the history.</p>' : ''}
      <div class="grid g2">
        <section class="panel grid" id="info">
          <label class="f">Short description<textarea class="input" name="description" maxlength="600" ${edit ? '' : 'readonly'}>${esc(p.description)}</textarea></label>
          <label class="f">Who it's for<textarea class="input" name="audience" maxlength="400" ${edit ? '' : 'readonly'} style="min-height:60px">${esc(p.audience)}</textarea></label>
          <div class="f"><b>3 talking points</b>${[0, 1, 2].map(i => `<input class="input" name="pt${i}" maxlength="200" value="${esc(p.points[i] || '')}" ${edit ? '' : 'readonly'} aria-label="Talking point ${i + 1}">`).join('')}</div>
          <label class="f">Public rates or product page link<input class="input" name="rates_url" placeholder="https://" value="${esc(p.rates_url || '')}" ${edit ? '' : 'readonly'}>${p.rates_url ? `<span class="h"><a href="${esc(p.rates_url)}" target="_blank" rel="noopener noreferrer">Open link</a></span>` : '<span class="h">Not added yet</span>'}</label>
          <label class="f">Approved ad copy <span class="h">Status: ${STATUS[p.review_status]}. Use only after compliance approves.</span><textarea class="input" name="ad_copy" maxlength="3000" ${edit ? '' : 'readonly'}>${esc(p.ad_copy)}</textarea></label>
          ${edit ? '<div class="row"><button class="btn" id="save">Save changes</button><span class="small muted">Saving an approved page sends it back to Needs review.</span></div>' : ''}
        </section>
        <div class="grid" style="align-content:start">
          <section class="panel"><h2>On the calendar</h2>${upcoming.length ? `<div class="row" style="margin-top:8px">${upcoming.map(f => `<span class="pill final">${mLabel(f.month)}</span>`).join('')}</div>` : '<p class="empty">Not on the 2027–28 calendar yet.</p>'}</section>
          ${p.chart ? `<section class="panel"><div class="row"><h2 class="grow">Performance</h2>${sampleTag(p.chart)}<a href="#/dash?p=${esc(p.slug)}" class="small">Open dashboard</a></div><p class="small muted">${esc(p.chart.scopeLabel)}</p><div class="chart">${barChart(p.chart.points, 'new_accounts', 'New accounts')}</div>${chartLegend()}</section>` : ''}
          ${p.assets ? `<section class="panel"><h2>Related assets</h2><div class="list">${p.assets.map(a => `<div>${a.file_id ? `<img src="/api/hub/files/${a.file_id}" alt="" style="width:64px;height:36px;object-fit:cover;border-radius:4px">` : ''}<span class="grow">${esc(a.title)}<br><span class="small muted">${esc(a.kind)}${a.month ? ' · ' + mLabel(a.month) : ''}</span></span>${pill(a.review_status)}</div>`).join('') || '<p class="empty">No assets yet.</p>'}</div></section>` : ''}
        </div></div>`;
    $('#hist').onclick = () => itemPanel('product', p.slug, p.name);
    const send = $('#send'); if (send) send.onclick = () => sendToCompliance('product', p.slug, () => vProduct(slug));
    const save = $('#save'); if (save) save.onclick = async () => {
      const f = n => $(`#info [name=${n}]`).value;
      try { const r = await api('PATCH', '/products/' + p.slug, { description: f('description'), audience: f('audience'), points: [f('pt0'), f('pt1'), f('pt2')], rates_url: f('rates_url'), ad_copy: f('ad_copy') }); toast(r.reset ? 'Saved. It needs compliance review again.' : 'Saved.'); S.products = null; vProduct(slug); } catch (x) { fail(x); }
    };
  }

  // ================= charts (SVG) =================
  function chartLegend(extra = '') { return `<div class="legend"><span><i style="background:#26337a"></i>Month</span><span><i style="background:#cc0000"></i>Featured on the calendar</span>${extra}</div>`; }
  function niceMax(v) { if (v <= 0) return 1; const p = Math.pow(10, Math.floor(Math.log10(v))); return Math.ceil(v / p * 1.05) * p; }
  function barChart(points, key, label, fmt = fmtN) {
    if (!points.length) return '<p class="empty">No data in your scope.</p>';
    const W = 640, H = 220, L = 46, B = 26, T = 10; const max = niceMax(Math.max(...points.map(p => p[key])));
    const bw = (W - L - 6) / points.length;
    const y = v => T + (H - T - B) * (1 - v / max);
    const ticks = [0, .5, 1].map(f => `<line x1="${L}" x2="${W}" y1="${y(max * f)}" y2="${y(max * f)}" stroke="#e6e6e6"/><text x="${L - 6}" y="${y(max * f) + 4}" text-anchor="end" font-size="10" fill="#5f5f5f">${fmt(max * f)}</text>`).join('');
    const bars = points.map((p, i) => `<rect x="${L + i * bw + 1.5}" y="${y(p[key])}" width="${Math.max(2, bw - 3)}" height="${H - B - y(p[key])}" fill="${p.featured ? '#cc0000' : '#26337a'}" rx="2"><title>${mLabel(p.month)}: ${fmt(p[key])} ${label}${p.featured ? ' (featured)' : ''}</title></rect>`
      + (i % Math.ceil(points.length / 12) === 0 ? `<text x="${L + i * bw + bw / 2}" y="${H - 8}" text-anchor="middle" font-size="10" fill="#5f5f5f">${MN[Number(p.month.slice(5)) - 1]}${p.month.slice(5) === '01' || i === 0 ? ' ' + p.month.slice(2, 4) : ''}</text>` : '')).join('');
    return `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(label)} by month">${ticks}${bars}</svg>`;
  }
  function lineChart(points, series, fmt = fmtN) {
    if (!points.length) return '<p class="empty">No data in your scope.</p>';
    const W = 640, H = 220, L = 56, B = 26, T = 10; const max = niceMax(Math.max(...points.flatMap(p => series.map(s => p[s.key]))));
    const x = i => L + (W - L - 10) * (points.length === 1 ? 0.5 : i / (points.length - 1)); const y = v => T + (H - T - B) * (1 - v / max);
    const bands = points.map((p, i) => p.featured ? `<rect x="${x(i) - (W - L) / points.length / 2}" y="${T}" width="${(W - L) / points.length}" height="${H - T - B}" fill="#cc0000" opacity=".09"/>` : '').join('');
    const ticks = [0, .5, 1].map(f => `<line x1="${L}" x2="${W}" y1="${y(max * f)}" y2="${y(max * f)}" stroke="#e6e6e6"/><text x="${L - 6}" y="${y(max * f) + 4}" text-anchor="end" font-size="10" fill="#5f5f5f">${fmt(max * f)}</text>`).join('');
    const lines = series.map(s => `<polyline fill="none" stroke="${s.color}" stroke-width="2.5" ${s.dash ? 'stroke-dasharray="6 4"' : ''} points="${points.map((p, i) => `${x(i)},${y(p[s.key])}`).join(' ')}"/>`
      + points.map((p, i) => `<circle cx="${x(i)}" cy="${y(p[s.key])}" r="3" fill="${s.color}"><title>${mLabel(p.month)} ${s.label}: ${fmt(p[s.key])}</title></circle>`).join('')).join('');
    const labels = points.map((p, i) => i % Math.ceil(points.length / 12) === 0 ? `<text x="${x(i)}" y="${H - 8}" text-anchor="middle" font-size="10" fill="#5f5f5f">${MN[Number(p.month.slice(5)) - 1]}${p.month.slice(5) === '01' || i === 0 ? ' ' + p.month.slice(2, 4) : ''}</text>` : '').join('');
    return `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(series.map(s => s.label).join(' and '))} by month">${bands}${ticks}${lines}${labels}</svg>`;
  }

  // ================= Marketing Calendar =================
  async function vCalendar() {
    const [cal, list] = await Promise.all([get('/calendar'), products()]);
    S.cal = cal; const edit = can('calendar.edit');
    const assets = edit && can('assets.view') ? await get('/assets') : [];
    const count = slug => cal.months.filter(m => !m.hidden && (m.consumer.includes(slug) || m.commercial.includes(slug))).length;
    main.innerHTML = `<div class="phead"><div><div class="eyebrow">Marketing Calendar</div><h1>January 2027 to April 2028</h1>
      <p>${edit ? 'Drag products from the library onto a month, between months, or back to the library to remove. On a phone, tap a product, then tap a month slot.' : cal.published ? 'The published calendar: months appear once compliance approves them.' : ''}</p></div>
      <div class="tools">${edit ? `<button class="btn ghost" id="undo" ${S.undo.length ? '' : 'disabled'}>Undo</button><button class="btn ghost" id="reset">Reset to plan</button>` : ''}
      <button class="btn ghost" id="copy">Copy as text</button>${can('calendar.export') ? '<button class="btn" id="pdf">Save as PDF</button>' : ''}</div></div>
      <div class="calwrap">
        ${edit ? `<aside class="panel callib" id="lib" aria-label="Product library"><h2>Product library</h2><p class="small muted">Number = months featured. ${S.sel ? '' : 'Tap a product to pick it up.'}</p>
          <input class="input" id="q" type="search" placeholder="Search products" style="margin:6px 0">
          <div class="row onlyphone" role="tablist" style="margin-bottom:6px"><button class="btn sm" data-lt="c" role="tab" aria-selected="true">Consumer</button><button class="btn sm ghost" data-lt="b" role="tab" aria-selected="false">Commercial</button></div>
          <div class="cols" id="lcols"><div class="lc on"><div class="eyebrow hidephone" style="color:var(--navy)">Consumer</div><div class="plist" id="lc"></div></div><div class="lb"><div class="eyebrow hidephone">Commercial</div><div class="plist" id="lb"></div></div></div></aside>` : ''}
        <div class="months" id="months">${cal.months.map(monthCard).join('')}</div>
      </div>`;
    function chip(slug, lane, month) {
      return `<div class="prod ${lane === 'commercial' ? 'b' : ''} ${S.sel && S.sel.slug === slug && S.sel.month === month && S.sel.lane === lane ? 'sel' : ''}" data-slug="${esc(slug)}" data-lane="${lane}" data-month="${month}" ${edit ? 'tabindex="0" role="button"' : ''}>
        <span>${esc(prodName(slug))}</span>${edit ? `<button class="x" data-rm aria-label="Remove ${esc(prodName(slug))}">×</button>` : ''}</div>`;
    }
    function monthCard(m) {
      if (m.hidden) return `<article class="month hidden"><header><h3>${esc(m.label)}</h3></header><p class="note">Not published yet. It appears here once compliance approves this month.</p></article>`;
      const fin = m.assets.filter(a => a.final);
      return `<article class="month" data-m="${m.month}"><header><h3>${MN[Number(m.month.slice(5)) - 1]} <span style="font-size:.9rem;opacity:.8">${m.month.slice(0, 4)}</span></h3><span>${m.final ? '<span class="pill final" style="border-color:#fff">Final</span>' : ''}</span></header>
        ${edit ? `<textarea class="hook" data-hook rows="2" maxlength="200" aria-label="Hook for ${esc(m.label)}">${esc(m.hook)}</textarea>` : `<p class="hook" style="border:0">${esc(m.hook)}</p>`}
        <div class="slot c" data-lane="consumer" data-month="${m.month}"><span class="lab">Consumer</span>${m.consumer.map(s => chip(s, 'consumer', m.month)).join('') || '<span class="small muted">Drop a consumer product</span>'}</div>
        <div class="slot b" data-lane="commercial" data-month="${m.month}"><span class="lab">Commercial</span>${m.commercial.map(s => chip(s, 'commercial', m.month)).join('') || '<span class="small muted">Drop a commercial product</span>'}</div>
        <div class="mfoot"><div class="row">${pill(m.review_status)}<span class="grow"></span>
          ${edit && !['sent', 'approved'].includes(m.review_status) ? `<button class="btn sm red" data-send>Send to compliance</button>` : ''}
          ${edit && m.review_status === 'approved' ? `<button class="btn sm ${m.final ? 'ghost' : ''}" data-final>${m.final ? 'Unmark final' : 'Mark final'}</button>` : ''}
          <button class="btn sm ghost" data-hist>History</button></div>
          <details><summary>Channels (${m.channels.filter(c => c.status !== 'Not started').length}/${m.channels.length} under way)</summary>${m.channels.map(c => `<div class="chan"><span><b>${esc((S.me.channels.find(x => x[0] === c.channel) || [, c.channel])[1])}</b>${c.owner_name ? ' · ' + esc(c.owner_name) : ''}${c.channel === 'statement' && c.review_status !== 'draft' ? ' ' + pill(c.review_status) : ''}</span><span>${esc(c.status)} ${edit ? `<button class="btn sm ghost" data-ch="${c.id}">Edit</button>` : ''}</span></div>`).join('')}</details>
          <details ${fin.length ? 'open' : ''}><summary>Assets (${m.assets.length}${fin.length ? `, ${fin.length} final` : ''})</summary>${m.assets.map(a => `<div class="chan"><span>${esc(a.title)} ${a.final ? '<span class="pill final">Final</span>' : pill(a.review_status)}</span>${edit ? `<button class="btn sm ghost" data-unat="${a.id}">Remove</button>` : ''}</div>`).join('') || '<p class="small muted">None attached.</p>'}
          ${edit && assets.length ? `<div class="row" style="margin-top:6px"><select class="input" data-asel style="flex:1;min-height:36px;font-size:14px"><option value="">Attach an asset…</option>${assets.filter(a => !m.assets.some(x => x.id === a.id)).map(a => `<option value="${a.id}" data-ok="${a.status === 'approved'}">${esc(a.title)} (${STATUS[a.status]})</option>`).join('')}</select>
            <label class="small row" style="gap:4px"><input type="checkbox" data-afinal> final</label><button class="btn sm" data-attach>Attach</button></div><p class="small muted">Only approved assets can be attached as final.</p>` : ''}</details>
        </div></article>`;
    }
    const drawLib = () => {
      if (!edit) return;
      const s = ($('#q') || {}).value ? $('#q').value.toLowerCase() : '';
      const f = list.filter(p => p.name.toLowerCase().includes(s));
      const item = (p, lane) => `<div class="prod ${lane === 'commercial' ? 'b' : ''} ${S.sel && !S.sel.month && S.sel.slug === p.slug && S.sel.lane === lane ? 'sel' : ''}" data-slug="${esc(p.slug)}" data-lane="${lane}" tabindex="0" role="button"><span>${esc(p.name)}</span><span class="k">${count(p.slug)}</span></div>`;
      $('#lc').innerHTML = f.filter(p => p.lanes.includes('c')).map(p => item(p, 'consumer')).join('');
      $('#lb').innerHTML = f.filter(p => p.lanes.includes('b')).map(p => item(p, 'commercial')).join('');
      $$('#lib .prod').forEach(wireChip);
    };
    const M = mo => cal.months.find(x => x.month === mo);
    async function save(changes) { // changes: [{month, consumer, commercial, hook}]
      const before = changes.map(c => { const m = M(c.month); return { month: m.month, consumer: m.consumer.slice(), commercial: m.commercial.slice(), hook: m.hook }; });
      try {
        for (const c of changes) { await api('PUT', '/calendar/' + c.month, c); Object.assign(M(c.month), c); }
        S.undo.push(before); S.sel = null; vCalendar();
      } catch (x) { fail(x); vCalendar(); }
    }
    function place(slug, lane, month, from) {
      const p = list.find(x => x.slug === slug);
      if ((lane === 'consumer' && p.lanes === 'b') || (lane === 'commercial' && p.lanes === 'c')) return toast(`${p.name} only goes in ${p.lanes === 'b' ? 'Commercial' : 'Consumer'} slots.`);
      const ch = {}; const get2 = mo => (ch[mo] ||= { month: mo, consumer: M(mo).consumer.slice(), commercial: M(mo).commercial.slice() });
      if (from) { const s = get2(from.month); s[from.lane] = s[from.lane].filter(x => x !== slug); }
      const t = get2(month); if (!t[lane].includes(slug)) t[lane].push(slug);
      save(Object.values(ch));
    }
    function remove(slug, lane, month) { const m = M(month); save([{ month, consumer: lane === 'consumer' ? m.consumer.filter(x => x !== slug) : m.consumer, commercial: lane === 'commercial' ? m.commercial.filter(x => x !== slug) : m.commercial }]); }
    function wireChip(el) {
      const d = { slug: el.dataset.slug, lane: el.dataset.lane, month: el.dataset.month || null };
      el.addEventListener('click', e => {
        if (e.target.closest('[data-rm]')) return remove(d.slug, d.lane, d.month);
        const same = S.sel && S.sel.slug === d.slug && S.sel.month === d.month && S.sel.lane === d.lane;
        if (S.sel && !same && d.month) { e.stopPropagation(); return place(S.sel.slug, d.lane, d.month, S.sel.month ? S.sel : null); } // tapped a product already in the target slot
        if (S.sel && !same && !d.month && S.sel.month) { e.stopPropagation(); return remove(S.sel.slug, S.sel.lane, S.sel.month); } // tapped the library
        S.sel = S.sel && S.sel.slug === d.slug && S.sel.month === d.month && S.sel.lane === d.lane ? null : d;
        $$('.prod.sel').forEach(x => x.classList.remove('sel')); if (S.sel) el.classList.add('sel');
        $$('.slot').forEach(s => s.classList.toggle('ok', !!S.sel && s.dataset.lane === S.sel.lane));
        if (S.sel) toast(`Now tap a ${d.lane} slot${d.month ? ', or the library to remove it' : ''}.`);
      });
      el.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); el.click(); } });
      draggable(el, { payload: d, targets: '.slot,#lib', onOver: (t, p, ph) => { if (ph === 'start' && t.classList.contains('slot')) t.classList.add(t.dataset.lane === p.lane || (list.find(x => x.slug === p.slug) || {}).lanes === 'cb' ? 'ok' : 'no'); if (t.id === 'lib') t.classList.toggle('trash', ph === 'start' && !!p.month); },
        onDrop: t => { if (t.id === 'lib') { if (d.month) remove(d.slug, d.lane, d.month); return; } place(d.slug, t.dataset.lane, t.dataset.month, d.month ? d : null); } });
    }
    if (edit) {
      drawLib(); $('#q').oninput = drawLib;
      $$('[data-lt]').forEach(b => b.onclick = () => { $$('[data-lt]').forEach(x => { const on = x === b; x.classList.toggle('ghost', !on); x.setAttribute('aria-selected', on); }); $('#lcols .lc').classList.toggle('on', b.dataset.lt === 'c'); $('#lcols .lb').classList.toggle('on', b.dataset.lt === 'b'); });
      $$('#months .prod').forEach(wireChip);
      $$('.slot').forEach(s => s.addEventListener('click', e => { if (S.sel && !e.target.closest('.prod')) place(S.sel.slug, s.dataset.lane, s.dataset.month, S.sel.month ? S.sel : null); }));
      $('#lib').addEventListener('click', e => { if (S.sel && S.sel.month && !e.target.closest('.prod')) remove(S.sel.slug, S.sel.lane, S.sel.month); });
      $$('[data-hook]').forEach(t => t.addEventListener('change', () => { const mo = t.closest('.month').dataset.m; save([{ month: mo, hook: t.value, consumer: M(mo).consumer, commercial: M(mo).commercial }]); }));
      $('#undo').onclick = async () => { const last = S.undo.pop(); if (!last) return; try { for (const c of last) await api('PUT', '/calendar/' + c.month, c); toast('Undone.'); vCalendar(); } catch (x) { fail(x); } };
      $('#reset').onclick = async () => { if (await ask('Reset every month to the starting plan? Approved months that change will need review again.', 'Reset', true)) { try { await api('POST', '/calendar/reset'); S.undo = []; toast('Reset to plan.'); vCalendar(); } catch (x) { fail(x); } } };
    }
    $$('.month[data-m]').forEach(card => {
      const mo = card.dataset.m; const m = M(mo);
      const q2 = s => card.querySelector(s);
      q2('[data-hist]').onclick = () => itemPanel('month', mo, m.label);
      if (q2('[data-send]')) q2('[data-send]').onclick = () => sendToCompliance('month', mo, vCalendar);
      if (q2('[data-final]')) q2('[data-final]').onclick = async () => { try { await api('POST', `/calendar/${mo}/final`, { final: !m.final }); vCalendar(); } catch (x) { fail(x); } };
      $$('[data-ch]', card).forEach(b => b.onclick = () => editChannel(m.channels.find(c => c.id === Number(b.dataset.ch)), m));
      $$('[data-unat]', card).forEach(b => b.onclick = async () => { try { await api('DELETE', `/calendar/${mo}/assets/${b.dataset.unat}`); vCalendar(); } catch (x) { fail(x); } });
      const at = q2('[data-attach]'); if (at) at.onclick = async () => { const sel = q2('[data-asel]'); if (!sel.value) return toast('Pick an asset.'); try { await api('POST', `/calendar/${mo}/assets`, { asset_id: sel.value, final: q2('[data-afinal]').checked }); toast('Attached.'); vCalendar(); } catch (x) { fail(x); } };
    });
    $('#copy').onclick = async () => {
      const txt = cal.months.filter(m => !m.hidden).map(m => `${m.label}${m.hook ? ' – ' + m.hook : ''}\n  Consumer: ${m.consumer.map(prodName).join(', ') || '(none)'}\n  Commercial: ${m.commercial.map(prodName).join(', ') || '(none)'}`).join('\n\n');
      try { await navigator.clipboard.writeText(txt); toast('Calendar copied as text.'); } catch (e) { modal(`<h2>Copy as text</h2><textarea class="input" style="min-height:320px" readonly>${esc(txt)}</textarea><button class="btn" data-close>Done</button>`); }
    };
    const pdf = $('#pdf'); if (pdf) pdf.onclick = () => { const n = cal.months.filter(m => m.review_status === 'approved').length; pdfDialog('calendar', null, { finalAllowed: n > 0, finalNote: `${n} of ${cal.months.length} months are approved. A final PDF includes only those.` }); };
  }
  function editChannel(c, m) {
    const name = (S.me.channels.find(x => x[0] === c.channel) || [, c.channel])[1];
    const md = modal(`<h2>${esc(name)}, ${esc(m.label)}</h2><div class="grid g2"><label class="f">Owner<input class="input" name="o" value="${esc(c.owner_name)}" maxlength="80"></label>
      <label class="f">Status<select class="input" name="s">${['Not started', 'Drafting', 'In review', 'Scheduled', 'Live', 'Done'].map(s => `<option ${s === c.status ? 'selected' : ''}>${s}</option>`).join('')}</select></label></div>
      <label class="f">Message ${c.channel === 'statement' ? '<span class="h">Statement messages go to compliance before printing.</span>' : ''}<textarea class="input" name="msg" maxlength="1000">${esc(c.message)}</textarea></label>
      <div class="row"><button class="btn" data-s>Save</button>${c.channel === 'statement' && !['sent', 'approved'].includes(c.review_status) ? '<button class="btn red" data-send>Send statement message to compliance</button>' : ''}${c.channel === 'statement' ? `<button class="btn ghost" data-h>History</button>${pill(c.review_status)}` : ''}<button class="btn ghost" data-close>Close</button></div>`);
    const v = n => md.el.querySelector(`[name=${n}]`).value;
    md.el.querySelector('[data-s]').onclick = async () => { try { await api('PATCH', '/channels/' + c.id, { owner_name: v('o'), status: v('s'), message: v('msg') }); md.close(); vCalendar(); } catch (x) { fail(x); } };
    const s = md.el.querySelector('[data-send]'); if (s) s.onclick = async () => { try { await api('PATCH', '/channels/' + c.id, { owner_name: v('o'), status: v('s'), message: v('msg') }); md.close(); sendToCompliance('channel', c.id, vCalendar); } catch (x) { fail(x); } };
    const h = md.el.querySelector('[data-h]'); if (h) h.onclick = () => itemPanel('channel', c.id, `${name}, ${m.label}`);
  }

  // ================= Plans and Reports =================
  async function vPlans() {
    const [docs, snaps] = await Promise.all([can('plans.view') ? get('/docs') : [], get('/snapshots').catch(() => [])]);
    const SRC = { doc: 'Document', calendar: 'Marketing Calendar', board: 'Brainstorm board', 'dash-product': 'Product dashboard', 'dash-branch': 'Branch dashboard' };
    main.innerHTML = `<div class="phead"><div><div class="eyebrow">Plans and Reports</div><h1>Living documents and PDF snapshots</h1><p>Documents stay editable. “Save as PDF” keeps a dated, read-only copy below.</p></div>
      <div class="tools">${can('plans.add') ? '<button class="btn" id="nd">New document</button>' : ''}</div></div>
      ${can('plans.view') ? `<section class="panel"><h2>Documents</h2><div class="list">${docs.map(d => `<a href="#/plans/${d.id}" style="text-decoration:none;color:inherit">${icon('doc').replace('<svg', '<svg width="22" height="22"')}<span class="grow"><b>${esc(d.title)}</b><br><span class="small muted">${esc(d.kind)} · updated ${day(d.updated_at)} by ${esc(d.updated_by_name || '')}</span></span>${pill(d.review_status)}</a>`).join('') || '<p class="empty">No documents yet.</p>'}</div></section>` : ''}
      <section class="panel"><h2>PDF snapshot history</h2><div class="scroll"><table class="t"><thead><tr><th>Snapshot</th><th>From</th><th>Type</th><th>Saved by</th><th>When</th><th></th></tr></thead><tbody>
      ${snaps.map(s => `<tr><td><b>${esc(s.title)}</b></td><td>${esc(SRC[s.source])}</td><td>${s.final ? '<span class="pill final">Final</span>' : '<span class="pill">Working draft</span>'}</td><td>${esc(s.created_by_name)}</td><td>${when(s.created_at)}</td>
        <td class="row"><a class="btn sm ghost" href="/api/hub/snapshots/${s.id}/pdf" target="_blank" rel="noopener">Open</a><a class="btn sm ghost" href="/api/hub/snapshots/${s.id}/pdf?download=1">Download</a></td></tr>`).join('') || '<tr><td colspan="6" class="muted">No snapshots yet.</td></tr>'}</tbody></table></div></section>`;
    const nd = $('#nd'); if (nd) nd.onclick = () => {
      const m = modal(`<h2>New document</h2><label class="f">Title<input class="input" name="t" maxlength="150"></label><label class="f">Type<select class="input" name="k"><option>Plan</option><option>Campaign brief</option><option>Meeting notes</option><option>Report</option></select></label><div class="row"><button class="btn" data-s>Create</button><button class="btn ghost" data-close>Cancel</button></div>`);
      m.el.querySelector('[data-s]').onclick = async () => { try { const d = await api('POST', '/docs', { title: m.el.querySelector('[name=t]').value, kind: m.el.querySelector('[name=k]').value, body: '<p></p>' }); m.close(); location.hash = '#/plans/' + d.id; } catch (x) { fail(x); } };
    };
  }
  async function vDoc(id) {
    const d = await get('/docs/' + id); const edit = can('plans.edit');
    main.innerHTML = `<a href="#/plans" class="small">← Plans and Reports</a>
      <div class="phead"><div><div class="eyebrow">${esc(d.kind)}</div>${edit ? `<input class="input" id="title" value="${esc(d.title)}" maxlength="150" style="font-family:var(--display);font-size:1.6rem;min-width:min(560px,80vw)" aria-label="Title">` : `<h1>${esc(d.title)}</h1>`}
        <p>Created by ${esc(d.created_by_name)} · last edited ${when(d.updated_at)} by ${esc(d.updated_by_name)}</p></div>
      <div class="tools">${pill(d.review_status)}${edit && !['sent', 'approved'].includes(d.review_status) ? '<button class="btn red" id="send">Send to compliance</button>' : ''}<button class="btn ghost" id="hist">History and comments</button>${can('plans.export') ? '<button class="btn" id="pdf">Save as PDF</button>' : ''}</div></div>
      <section class="panel grid">${edit ? `<div class="etools" role="toolbar" aria-label="Formatting"><button data-c="bold" title="Bold"><b>B</b></button><button data-c="italic" title="Italic"><i>I</i></button><button data-c="underline" title="Underline"><u>U</u></button>
        <button data-b="h2" title="Heading">H2</button><button data-b="h3" title="Subheading">H3</button><button data-b="p" title="Paragraph">¶</button><button data-c="insertUnorderedList" title="Bullets">•</button><button data-c="insertOrderedList" title="Numbers">1.</button><button data-l title="Link">🔗</button></div>` : ''}
        <div class="editor" id="ed" ${edit ? 'contenteditable="true"' : ''} aria-label="Document text">${d.body}</div>
        ${edit ? '<div class="row"><button class="btn" id="save">Save</button><span class="small muted" id="st">Saving an approved document sends it back to Needs review.</span></div>' : ''}</section>`;
    $('#hist').onclick = () => itemPanel('doc', d.id, d.title);
    const send = $('#send'); if (send) send.onclick = () => sendToCompliance('doc', d.id, () => vDoc(id));
    const pdf = $('#pdf'); if (pdf) pdf.onclick = () => pdfDialog('doc', d.id, { finalAllowed: d.review_status === 'approved', finalNote: d.review_status === 'approved' ? '' : 'A final PDF needs compliance approval first.' });
    if (edit) {
      $$('.etools [data-c]').forEach(b => b.onclick = () => { document.execCommand(b.dataset.c); $('#ed').focus(); });
      $$('.etools [data-b]').forEach(b => b.onclick = () => { document.execCommand('formatBlock', false, b.dataset.b); $('#ed').focus(); });
      $('.etools [data-l]').onclick = () => { const u = prompt('Link address (https://…)'); if (u && /^https?:\/\//.test(u)) document.execCommand('createLink', false, u); };
      $('#save').onclick = async () => { try { const r = await api('PUT', '/docs/' + d.id, { title: $('#title').value, body: $('#ed').innerHTML }); toast(r.reset ? 'Saved. It needs compliance review again.' : r.changed ? 'Saved.' : 'No changes.'); vDoc(id); } catch (x) { fail(x); } };
    }
  }

  // ================= Asset Library =================
  async function vAssets() {
    const list = await products(); const qs = new URLSearchParams((location.hash.split('?')[1]) || '');
    const f = { q: qs.get('q') || '', product: qs.get('product') || '', month: qs.get('month') || '', status: qs.get('status') || '' };
    const assets = await get('/assets?' + new URLSearchParams(Object.entries(f).filter(([, v]) => v)).toString());
    main.innerHTML = `<div class="phead"><div><div class="eyebrow">Asset Library</div><h1>Ads, graphics, inserts, photos, video</h1><p>Only Approved assets can be attached to a calendar month as final.</p></div>
      <div class="tools">${can('assets.add') ? '<button class="btn red" id="up">Upload asset</button>' : ''}</div></div>
      <form class="panel row" id="flt"><input class="input" name="q" type="search" placeholder="Search" value="${esc(f.q)}" style="flex:2 1 200px">
        <select class="input" name="product" style="flex:1 1 160px">${productOptions(list, f.product).replace('No product', 'All products')}</select>
        <select class="input" name="month" style="flex:1 1 140px">${monthOptions(f.month, 'All months')}</select>
        <select class="input" name="status" style="flex:1 1 160px"><option value="">All statuses</option>${['draft', 'sent', 'changes', 'approved', 'needs_review', 'expired'].map(s => `<option value="${s}" ${s === f.status ? 'selected' : ''}>${STATUS[s]}</option>`).join('')}</select></form>
      <div class="assets">${assets.map(a => `<article class="asset" data-id="${a.id}"><div class="th">${a.file_id && /^image\//.test(a.mime) ? `<img src="/api/hub/files/${a.file_id}" alt="">` : a.file_id ? `<a href="/api/hub/files/${a.file_id}" target="_blank" rel="noopener">${esc(a.file_name)}</a>` : 'No file'}</div>
        <div class="b"><div class="row">${pill(a.status)}<span class="pill">${esc(a.kind)}</span></div><b>${esc(a.title)}</b>
        <span class="small muted">${[a.product_name, a.month ? mLabel(a.month) : '', a.channel].filter(Boolean).map(esc).join(' · ') || 'Untagged'}${a.expires_on ? ` · expires ${day(a.expires_on + 'T12:00')}` : ''}</span>
        <div class="row" style="margin-top:auto">${can('assets.edit') ? '<button class="btn sm ghost" data-e>Edit</button>' : ''}${can('assets.edit') && ['draft', 'changes', 'needs_review'].includes(a.status) ? '<button class="btn sm red" data-s>Send to compliance</button>' : ''}<button class="btn sm ghost" data-h>History</button></div></div></article>`).join('') || '<p class="empty">No assets match.</p>'}</div>`;
    $('#flt').onchange = e => { const fd = new FormData(e.currentTarget); location.hash = '#/assets?' + new URLSearchParams([...fd.entries()].filter(([, v]) => v)).toString(); };
    $('#flt').onsubmit = e => { e.preventDefault(); e.currentTarget.onchange(e); };
    const up = $('#up'); if (up) up.onclick = () => assetForm(null, list);
    $$('.asset').forEach(el => {
      const a = assets.find(x => x.id === Number(el.dataset.id));
      el.querySelector('[data-h]').onclick = () => itemPanel('asset', a.id, a.title);
      const e2 = el.querySelector('[data-e]'); if (e2) e2.onclick = () => assetForm(a, list);
      const s = el.querySelector('[data-s]'); if (s) s.onclick = () => sendToCompliance('asset', a.id, vAssets);
    });
  }
  function assetForm(a, list) {
    const m = modal(`<h2>${a ? 'Edit asset' : 'Upload asset'}</h2>
      <label class="f">File ${a && a.file_name ? `<span class="h">Current: ${esc(a.file_name)}</span>` : ''}<input class="input" type="file" name="file" accept="image/png,image/jpeg,image/gif,image/webp,application/pdf,video/mp4,video/quicktime"><span class="h">Pictures, PDFs or MP4/MOV video, up to 12 MB. No customer information in any asset.</span></label>
      <label class="f">Title<input class="input" name="title" maxlength="150" value="${esc(a ? a.title : '')}"></label>
      <div class="grid g2"><label class="f">Type<select class="input" name="kind">${['Ad', 'Social graphic', 'Statement insert', 'Photo', 'Video', 'Banner', 'Other'].map(k => `<option ${a && a.kind === k ? 'selected' : ''}>${k}</option>`).join('')}</select></label>
      <label class="f">Product<select class="input" name="product">${productOptions(list, a ? a.product : '')}</select></label>
      <label class="f">Month<select class="input" name="month">${monthOptions(a ? a.month : '')}</select></label>
      <label class="f">Channel<select class="input" name="channel"><option value="">None</option>${['Print', 'Social', 'Statement', 'Online banking', 'Website', 'Branch', 'Email', 'Video'].map(c => `<option ${a && a.channel === c ? 'selected' : ''}>${c}</option>`).join('')}</select></label>
      <label class="f">Expires on (optional)<input class="input" type="date" name="expires_on" value="${esc(a && a.expires_on ? a.expires_on : '')}"></label></div>
      ${a && a.review_status === 'approved' ? '<p class="small err">This asset is approved. Saving changes sends it back to Needs review.</p>' : ''}
      <div class="row"><button class="btn" data-s>${a ? 'Save' : 'Upload'}</button>${a && can('assets.delete') ? '<button class="btn ghost" data-d>Delete</button>' : ''}<button class="btn ghost" data-close>Cancel</button></div>`);
    const v = n => m.el.querySelector(`[name=${n}]`);
    m.el.querySelector('[data-s]').onclick = async () => {
      try {
        let file_id = a ? a.file_id : null; const f = v('file').files[0];
        if (f) file_id = (await api('POST', '/files?name=' + encodeURIComponent(f.name), f, f.type || 'application/octet-stream')).id;
        const body = { title: v('title').value || (f ? f.name : ''), kind: v('kind').value, product: v('product').value || null, month: v('month').value || null, channel: v('channel').value || null, expires_on: v('expires_on').value || null, file_id };
        if (a) await api('PATCH', '/assets/' + a.id, body); else await api('POST', '/assets', body);
        m.close(); toast('Saved.'); vAssets();
      } catch (x) { fail(x); }
    };
    const d = m.el.querySelector('[data-d]'); if (d) d.onclick = async () => { if (await ask('Delete this asset?', 'Delete', true)) { try { await api('DELETE', '/assets/' + a.id); m.close(); vAssets(); } catch (x) { fail(x); } } };
  }

  // ================= Performance dashboards =================
  function dashTabs(cur) {
    return `<div class="row" role="tablist">${[['#/dash', 'Product view'], ['#/dash/branches', 'Branch view'], ['#/dash/goals', 'Goal tracking']].map(([h, l]) => `<a class="btn ${cur === h ? '' : 'ghost'} sm" href="${h}" role="tab" aria-selected="${cur === h}">${l}</a>`).join('')}</div>`;
  }
  function dashTools(pdfSource, pdfId) {
    return `<div class="tools">${canAny('dashboards.add', 'dashboards.edit') ? '<button class="btn ghost" id="imp">Import CSV</button>' : ''}${can('dashboards.export') ? '<button class="btn" id="dpdf">Save as PDF</button>' : ''}</div>`;
  }
  function wireDashTools(source, id, again) {
    const i = $('#imp'); if (i) i.onclick = () => importDialog(again);
    const p = $('#dpdf'); if (p) p.onclick = () => pdfDialog(source, typeof id === 'function' ? id() : id);
  }
  function importDialog(after) {
    const m = modal(`<div class="row"><h2 class="grow">Import CSV</h2><button class="btn ghost sm" data-close>Close</button></div>
      <p>Upload monthly <b>totals</b> to replace the sample numbers. One row per month, branch, product and metric. <b>No customer names, account numbers or individual balances.</b> Any extra column makes the whole file fail.</p>
      <table class="t"><thead><tr><th>Column</th><th>What goes in it</th></tr></thead><tbody>
        <tr><td>month</td><td>YYYY-MM, for example 2026-11</td></tr><tr><td>branch</td><td>Branch name as listed (for example Tremont), or ALL for bank-wide product totals</td></tr>
        <tr><td>product</td><td>Product name from the Product Library, or ALL for branch totals</td></tr>
        <tr><td>metric</td><td>${Object.keys(S.me.metrics).map(esc).join(', ')}</td></tr><tr><td>value</td><td>A number (dollar signs and commas are fine)</td></tr></tbody></table>
      <p class="small muted">Product view uses new_accounts, balance, referrals and referrals_closed by branch and product. Branch view uses deposits, loans, new_accounts and employee_referrals with product = ALL.</p>
      <a class="btn ghost sm" href="/api/hub/dash/sample.csv" download>Download a sample file</a>
      <label class="f">CSV file<input class="input" type="file" accept=".csv,text/csv" name="f"></label>
      <label class="row small"><input type="checkbox" name="r" checked> Remove sample numbers for the metrics in this file (charts switch to “Imported data”)</label>
      <div id="ierr"></div><div class="row"><button class="btn red" data-s>Import</button></div>`);
    m.el.querySelector('[data-s]').onclick = async () => {
      const f = m.el.querySelector('[name=f]').files[0]; if (!f) return toast('Choose a CSV file.');
      try { const r = await api('POST', '/dash/import', { csv: await f.text(), filename: f.name, replace_sample: m.el.querySelector('[name=r]').checked }); m.close(); toast(`Imported ${fmtN(r.rows)} rows.`); after && after(); }
      catch (x) { $('#ierr', m.el).innerHTML = `<p class="err">${esc(x.message)}</p>${x.data && x.data.errors ? `<ul class="small">${x.data.errors.map(e => `<li>${esc(e)}</li>`).join('')}</ul>` : ''}`; }
    };
  }
  async function vDash() {
    const meta = await get('/dash/meta');
    const qs = new URLSearchParams((location.hash.split('?')[1]) || '');
    const slug = qs.get('p') || 'checking';
    const s = await get('/dash/product/' + slug);
    const p = meta.products.find(x => x.slug === slug) || {};
    const last = s.points[s.points.length - 1] || {}; const prev = s.points[s.points.length - 2] || {};
    const closeRate = last.referrals ? last.referrals_closed / last.referrals : 0;
    main.innerHTML = `<div class="phead"><div><div class="eyebrow">Performance · totals only</div><h1>Did the campaign move the needle?</h1><p>${esc(meta.scopeLabel)}. Red marks months the product was featured on the calendar.</p></div>${dashTools()}</div>
      ${dashTabs('#/dash')}
      <div class="panel row"><label class="f" style="flex:1 1 280px">Product<select class="input" id="ps">${meta.products.map(x => `<option value="${esc(x.slug)}" ${x.slug === slug ? 'selected' : ''}>${esc(x.name)}</option>`).join('')}</select></label>
        <div class="samplebar">${sampleTag(s)}${s.featuredMonths.length ? `<span class="small muted">Featured: ${s.featuredMonths.map(m => mLabel(m)).join(', ')}</span>` : ''}</div></div>
      <div class="grid g4 k"><div class="panel kpi"><b>${fmtN(last.new_accounts)}</b><span>New accounts, ${esc(mLabel(last.month))} (${last.new_accounts >= (prev.new_accounts || 0) ? '▲' : '▼'} vs ${esc(mLabel(prev.month))})</span></div>
        <div class="panel kpi"><b>${p.kind === 'service' ? '–' : fmtM(last.balance)}</b><span>${p.kind === 'service' ? 'Service, no balance' : 'Total balance'}</span></div>
        <div class="panel kpi"><b>${fmtN(last.referrals)}</b><span>Referrals</span></div><div class="panel kpi"><b>${Math.round(closeRate * 100)}%</b><span>Referrals closed</span></div></div>
      <div class="grid g2"><section class="panel chart"><div class="row"><h2 class="grow">Monthly new accounts</h2>${sampleTag(s)}</div>${barChart(s.points, 'new_accounts', 'new accounts')}${chartLegend()}</section>
        <section class="panel chart"><div class="row"><h2 class="grow">Total balance trend</h2>${sampleTag(s)}</div>${p.kind === 'service' ? '<p class="empty">This is a service, so there is no balance to chart.</p>' : lineChart(s.points, [{ key: 'balance', label: 'Balance', color: '#26337a' }], fmtAxis)}<div class="legend"><span><i style="background:#26337a"></i>Balance</span><span><i style="background:#cc0000;opacity:.3"></i>Featured month</span></div></section>
        <section class="panel chart"><div class="row"><h2 class="grow">Referrals vs. closed</h2>${sampleTag(s)}</div>${lineChart(s.points, [{ key: 'referrals', label: 'Referrals', color: '#26337a' }, { key: 'referrals_closed', label: 'Closed', color: '#cc0000', dash: true }])}
          <div class="legend"><span><i style="background:#26337a"></i>Referrals</span><span><i style="background:#cc0000"></i>Closed (dashed)</span><span><i style="background:#cc0000;opacity:.3"></i>Featured month</span></div></section>
        <section class="panel"><h2>Recent imports</h2>${meta.imports.length ? `<div class="list">${meta.imports.map(i => `<div><span class="grow">${esc(i.filename || 'CSV')} · ${fmtN(i.rows)} rows</span><span class="small muted">${esc(i.by)} · ${day(i.created_at)}</span></div>`).join('')}</div>` : '<p class="empty">No imports yet. Every chart shows sample data.</p>'}</section></div>`;
    $('#ps').onchange = e => { location.hash = '#/dash?p=' + e.target.value; };
    wireDashTools('dash-product', () => $('#ps').value, vDash);
  }
  async function vBranches() {
    const qs = new URLSearchParams((location.hash.split('?')[1]) || '');
    const d = await get('/dash/branches');
    const mk = qs.get('m') || ''; const sort = qs.get('s') || 'deposits'; const cmpMetric = qs.get('c') || 'new_accounts';
    S.cmp = S.cmp || new Set();
    const markets = d.markets.filter(m => !mk || m.market === mk);
    const all = markets.flatMap(m => m.branches);
    const cols = [['branch', 'Branch'], ['deposits', 'Deposits'], ['deposits_change', 'vs last qtr'], ['loans', 'Loans'], ['loans_change', 'vs last qtr'], ['new_accounts', 'New accounts'], ['employee_referrals', 'Employee referrals']];
    const sorted = list => list.slice().sort((a, b) => sort === 'branch' ? a.branch.localeCompare(b.branch) : (b[sort] || 0) - (a[sort] || 0));
    const cell = (k, x) => k === 'branch' ? '' : `<td class="num">${k.endsWith('_change') ? fmtPct(x[k]) : ['deposits', 'loans'].includes(k) ? fmtM(x[k]) : fmtN(x[k])}</td>`;
    const chosen = all.filter(b => S.cmp.has(b.branch)); const cmpList = chosen.length ? chosen : sorted(all).slice(0, 5);
    const cmax = Math.max(1, ...cmpList.map(b => b[cmpMetric]));
    main.innerHTML = `<div class="phead"><div><div class="eyebrow">Performance · totals only</div><h1>Branches by market</h1><p>${esc(d.scopeLabel)}. ${d.month ? `Month: ${esc(mLabel(d.month, true))}. “vs last qtr” compares with ${esc(mLabel(d.prevQuarter, true))}.` : ''}</p></div>${dashTools()}</div>
      ${dashTabs('#/dash/branches')}
      <div class="row">${d.markets.length > 1 ? `<a class="btn sm ${mk ? 'ghost' : ''}" href="#/dash/branches">All markets</a>` + d.markets.map(m => `<a class="btn sm ${mk === m.market ? '' : 'ghost'}" href="#/dash/branches?m=${encodeURIComponent(m.market)}">${esc(m.market)}</a>`).join('') : ''}<span class="grow"></span>${sampleTag(d)}</div>
      <section class="panel scroll"><table class="t"><thead><tr><th class="hidephone">Compare</th>${cols.map(([k, l]) => `<th class="${k === 'branch' ? '' : 'num'}"><button data-sort="${k}" aria-label="Sort by ${l}">${l}${sort === k ? ' ▼' : ''}</button></th>`).join('')}</tr></thead><tbody>
      ${markets.map(m => `<tr class="mk"><td class="hidephone"></td><td><a href="#/dash/branches?m=${encodeURIComponent(m.market)}">${esc(m.market)} market</a></td>${cols.slice(1).map(([k]) => cell(k, m)).join('')}</tr>`
        + sorted(m.branches).map(b => `<tr><td class="hidephone"><input type="checkbox" data-cmp="${esc(b.branch)}" ${S.cmp.has(b.branch) ? 'checked' : ''} aria-label="Compare ${esc(b.branch)}"></td><td>${esc(b.branch)}</td>${cols.slice(1).map(([k]) => cell(k, b)).join('')}</tr>`).join('')).join('') || '<tr><td colspan="8" class="muted">No branches in your scope.</td></tr>'}
      </tbody></table></section>
      <section class="panel"><div class="row"><h2 class="grow">Compare ${chosen.length ? 'selected branches' : all.length > 5 ? 'top 5 branches' : 'branches'}</h2><select class="input" id="cm" style="max-width:240px">${[['new_accounts', 'New accounts'], ['deposits', 'Deposits'], ['loans', 'Loans'], ['employee_referrals', 'Employee referrals']].map(([k, l]) => `<option value="${k}" ${k === cmpMetric ? 'selected' : ''}>${l}</option>`).join('')}</select>${sampleTag(d)}</div>
        <div class="grid" style="margin-top:10px">${cmpList.map(b => `<div><div class="row"><span class="grow">${esc(b.branch)}</span><b>${['deposits', 'loans'].includes(cmpMetric) ? fmtM(b[cmpMetric]) : fmtN(b[cmpMetric])}</b></div><div class="bar"><i style="width:${(b[cmpMetric] / cmax * 100).toFixed(1)}%"></i></div></div>`).join('')}</div>
        <p class="small muted hidephone">Tick branches in the table to compare them.</p></section>`;
    const setQ = (k, v) => { qs.set(k, v); location.hash = '#/dash/branches?' + qs.toString(); };
    $$('[data-sort]').forEach(b => b.onclick = () => setQ('s', b.dataset.sort));
    $('#cm').onchange = e => setQ('c', e.target.value);
    $$('[data-cmp]').forEach(c => c.onchange = () => { c.checked ? S.cmp.add(c.dataset.cmp) : S.cmp.delete(c.dataset.cmp); vBranches(); });
    wireDashTools('dash-branch', null, vBranches);
  }
  async function vGoals() {
    const [g, meta] = await Promise.all([get('/dash/goals'), get('/dash/meta')]);
    const edit = canAny('dashboards.edit', 'dashboards.add');
    main.innerHTML = `<div class="phead"><div><div class="eyebrow">Performance · totals only</div><h1>Monthly goals</h1><p>New accounts against goal for ${esc(mLabel(g.month, true))}. ${esc(meta.scopeLabel)}.</p></div>${dashTools()}</div>
      ${dashTabs('#/dash/goals')}
      <div class="grid g2"><section class="panel"><div class="row"><h2 class="grow">Progress</h2><span class="pill sample">Sample data</span></div>
        <div class="grid" style="margin-top:10px">${g.goals.map(x => `<div><div class="row"><span class="grow"><b>${esc(x.name)}</b> <span class="small muted">${x.kind === 'branch' ? 'Branch' : 'Product'}</span></span><span>${fmtN(x.actual)} of ${fmtN(x.target)}</span>${edit ? `<button class="btn sm ghost" data-del="${x.id}" aria-label="Delete goal">×</button>` : ''}</div>
          <div class="bar ${x.pct >= 1 ? 'done' : ''}"><i style="width:${Math.min(100, x.pct * 100).toFixed(1)}%"></i></div><span class="small muted">${Math.round(x.pct * 100)}%${x.pct >= 1 ? ' · goal met' : ''}</span></div>`).join('') || '<p class="empty">No goals set for this month.</p>'}</div></section>
      ${edit ? `<section class="panel"><h2>Set a goal</h2><form class="grid" id="gf"><label class="f">For<select class="input" name="kind"><option value="product">A product</option><option value="branch">A branch</option></select></label>
        <label class="f">Which<select class="input" name="key"></select></label><label class="f">Month<select class="input" name="month">${[g.month].concat(CAL_MONTHS).map(m => `<option value="${m}">${mLabel(m)}</option>`).join('')}</select></label>
        <label class="f">New accounts goal<input class="input" type="number" min="1" name="target" required></label><button class="btn">Save goal</button></form></section>` : ''}</div>`;
    const f = $('#gf');
    if (f) {
      const fill = () => { f.key.innerHTML = f.kind.value === 'branch' ? meta.branches.map(b => `<option>${esc(b.name)}</option>`).join('') : meta.products.map(p => `<option value="${esc(p.slug)}">${esc(p.name)}</option>`).join(''); };
      f.kind.onchange = fill; fill();
      f.onsubmit = async e => { e.preventDefault(); try { await api('POST', '/dash/goals', { kind: f.kind.value, key: f.key.value, month: f.month.value, target: f.target.value }); toast('Goal saved.'); vGoals(); } catch (x) { fail(x); } };
    }
    $$('[data-del]').forEach(b => b.onclick = async () => { try { await api('DELETE', '/dash/goals/' + b.dataset.del); vGoals(); } catch (x) { fail(x); } });
    wireDashTools('dash-branch', null, vGoals);
  }

  // ================= Compliance review queue =================
  async function vReview() {
    const items = await get('/review/queue'); S.queue = items.length; shell();
    main.innerHTML = `<div class="phead"><div><div class="eyebrow">Compliance review</div><h1>Review queue</h1><p>Approve, approve with notes, or request changes. Every decision is saved with your name, the date and your comment. You can't approve items you created.</p></div></div>
      ${items.map((it, i) => `<section class="panel grid" data-i="${i}"><div class="row"><span class="pill">${esc(it.label)}</span><h2 class="grow">${esc(it.title)}</h2><span class="small muted">Sent ${when(it.sent_at)} · created by ${esc(it.creator || 'seed data')}</span></div>
        ${it.preview.file_id ? `<img src="/api/hub/files/${it.preview.file_id}" alt="" style="max-width:420px;width:100%;border-radius:8px;border:1px solid #ddd">` : ''}${it.preview.text ? `<blockquote style="margin:0;padding:10px 14px;background:var(--s2);border-left:4px solid var(--navy);border-radius:6px">${esc(it.preview.text)}</blockquote>` : ''}
        ${it.note ? `<p class="small"><b>Note from sender:</b> ${esc(it.note)}</p>` : ''}
        ${it.mine ? '<p class="err">You created this item, so someone else has to approve it.</p>' : `<label class="f">Comment <span class="h">Required for “Approve with notes” and “Request changes.”</span><textarea class="input" data-c maxlength="2000" style="min-height:60px"></textarea></label>
        <div class="row"><button class="btn" data-d="approved">Approve</button><button class="btn ghost" data-d="approved_notes">Approve with notes</button><button class="btn red" data-d="changes">Request changes</button><button class="btn ghost" data-h>History</button></div>`}</section>`).join('') || '<section class="panel"><p class="empty">Nothing is waiting on you. Nice.</p></section>'}`;
    $$('[data-i]').forEach(sec => {
      const it = items[Number(sec.dataset.i)];
      $$('[data-d]', sec).forEach(b => b.onclick = async () => { try { await api('POST', `/review/${it.type}/${encodeURIComponent(it.id)}/decide`, { decision: b.dataset.d, comment: sec.querySelector('[data-c]').value }); toast('Decision saved.'); vReview(); } catch (x) { fail(x); } });
      const h = sec.querySelector('[data-h]'); if (h) h.onclick = () => itemPanel(it.type, it.id, it.title);
    });
  }

  // ================= Team settings =================
  function setTabs(cur) {
    return `<div class="row">${[['#/settings', 'People and permissions'], ['#/settings/roles', 'Role templates'], ['#/settings/audit', 'Audit log']].map(([h, l]) => `<a class="btn sm ${cur === h ? '' : 'ghost'}" href="${h}">${l}</a>`).join('')}</div>`;
  }
  async function vSettings() {
    const d = await get('/admin/people'); const man = can('settings.manage');
    S.roleNames = Object.fromEntries(d.templates.map(t => [t.key, t.name]));
    const qs = new URLSearchParams((location.hash.split('?')[1]) || ''); const area = qs.get('a') || '';
    const areas = Object.entries(S.me.areas).filter(([k]) => !area || k === area); const acts = Object.entries(S.me.actions);
    main.innerHTML = `<div class="phead"><div><div class="eyebrow">Team settings</div><h1>Who can do what</h1><p>Permissions are per area and per action. Roles are starting points; a checkbox you change adds or removes one permission for that person only.</p></div>
      <div class="tools">${man ? '<button class="btn red" id="inv">Add or invite a person</button>' : ''}</div></div>${setTabs('#/settings')}
      <section class="panel grid"><div class="row"><label class="f" style="max-width:280px">Show area<select class="input" id="af"><option value="">All areas</option>${Object.entries(S.me.areas).map(([k, l]) => `<option value="${k}" ${k === area ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select></label>
        <div class="legendbox grow"><span><i></i>From role</span><span><i style="background:#e3f4ec"></i>Added for this person</span><span><i style="background:#fde8e6"></i>Removed for this person</span></div></div>
      <div class="scroll" style="max-height:70vh"><table class="pgrid"><thead><tr><th rowspan="2" style="left:0;z-index:2">Person</th>${areas.map(([, l]) => `<th colspan="${acts.length}">${esc(l)}</th>`).join('')}</tr>
        <tr>${areas.map(() => acts.map(([, l]) => `<th title="${esc(l)}" style="font-size:.68rem;writing-mode:vertical-rl;transform:rotate(180deg);padding:6px 2px;height:92px">${esc(l)}</th>`).join('')).join('')}</tr></thead>
        <tbody>${d.people.map(p => `<tr><td class="name ${p.active ? '' : 'inactive'}"><button class="btn sm ghost" data-p="${p.id}" style="min-height:30px">${esc(p.name)}</button><br><span class="small muted">${esc(p.roles.map(r => S.roleNames[r] || r).join(' + '))} · ${esc(p.scopeLabel)}${p.expires_on ? ` · ends ${esc(p.expires_on)}` : ''}${p.active ? '' : ' · <b>no access</b>'}</span></td>
          ${areas.map(([a]) => acts.map(([x]) => { const perm = `${a}.${x}`; const o = p.overrides.find(v => v.perm === perm); const on = p.perms.includes(perm) || (!p.active && (o ? o.effect === 'grant' : p.fromRoles.includes(perm)));
            return `<td class="${o ? (o.effect === 'grant' ? 'g' : 'd') : ''}"><input type="checkbox" ${on ? 'checked' : ''} ${man ? '' : 'disabled'} data-pp="${p.id}" data-perm="${perm}" data-role="${p.fromRoles.includes(perm) ? 1 : 0}" aria-label="${esc(p.name)}: ${esc(S.me.areas[a])} ${esc(S.me.actions[x])}"></td>`; }).join('')).join('')}</tr>`).join('')}</tbody></table></div></section>`;
    $('#af').onchange = e => { location.hash = '#/settings' + (e.target.value ? '?a=' + e.target.value : ''); };
    $$('[data-pp]').forEach(c => c.onchange = async () => {
      const fromRole = c.dataset.role === '1';
      const state = c.checked ? (fromRole ? 'role' : 'grant') : (fromRole ? 'deny' : 'role');
      try { await api('PUT', `/admin/members/${c.dataset.pp}/perm`, { perm: c.dataset.perm, state }); toast('Saved. It takes effect right away.'); vSettings(); } catch (x) { fail(x); vSettings(); }
    });
    $$('[data-p]').forEach(b => b.onclick = () => personDialog(d.people.find(p => p.id === Number(b.dataset.p)), d.templates));
    const inv = $('#inv'); if (inv) inv.onclick = () => inviteDialog(d.templates);
  }
  const scopeFields = (scope = 'none', sv = '') => `<div class="grid g2"><label class="f">Dashboard data<select class="input" name="scope"><option value="all" ${scope === 'all' ? 'selected' : ''}>All branches</option><option value="market" ${scope === 'market' ? 'selected' : ''}>One market</option><option value="branch" ${scope === 'branch' ? 'selected' : ''}>One branch</option><option value="none" ${scope === 'none' ? 'selected' : ''}>No dashboard data</option></select></label>
    <label class="f">Market or branch<select class="input" name="sv"><option value="">—</option><optgroup label="Markets">${Object.keys(S.me.markets).map(m => `<option ${sv === m ? 'selected' : ''}>${esc(m)}</option>`).join('')}</optgroup><optgroup label="Branches">${Object.values(S.me.markets).flat().map(b => `<option ${sv === b ? 'selected' : ''}>${esc(b)}</option>`).join('')}</optgroup></select></label></div>`;
  const roleBoxes = (templates, sel) => `<fieldset class="grid" style="border:1px solid var(--line);border-radius:10px;padding:10px"><legend>Roles (pick one or more)</legend>${templates.map(t => `<label class="row small"><input type="checkbox" name="role" value="${esc(t.key)}" ${sel.includes(t.key) ? 'checked' : ''}><b>${esc(t.name)}</b><span class="muted">${esc(t.about)}</span></label>`).join('')}</fieldset>`;
  const readRoleForm = el => ({ roles: $$('[name=role]:checked', el).map(x => x.value), scope: $('[name=scope]', el).value, scope_value: $('[name=sv]', el).value || null, expires_on: $('[name=exp]', el).value || null });
  function personDialog(p, templates) {
    const man = can('settings.manage');
    const m = modal(`<div class="row"><h2 class="grow">${esc(p.name)}</h2><button class="btn ghost sm" data-close>Close</button></div><p class="muted">Username: ${esc(p.username || '—')}</p>
      ${roleBoxes(templates, p.roles)}${scopeFields(p.scope, p.scope_value || '')}
      <label class="f">Access ends on (optional)<input class="input" type="date" name="exp" value="${esc(p.expires_on || '')}"><span class="h">For temporary project help or an intern. Access stops after this date.</span></label>
      <p class="small"><b>One-off changes:</b> ${p.overrides.length ? p.overrides.map(o => `${o.effect === 'grant' ? '+' : '−'} ${esc(S.me.areas[o.perm.split('.')[0]])}: ${esc(S.me.actions[o.perm.split('.')[1]])}`).join('; ') : 'none'}</p>
      <div class="row">${man ? '<button class="btn" data-s>Save</button>' : ''}<button class="btn ghost" data-v>See the hub as this person</button>${man ? '<button class="btn ghost" data-r style="color:var(--red)">Remove access now</button>' : ''}</div>`, { wide: true });
    const s = m.el.querySelector('[data-s]'); if (s) s.onclick = async () => { try { await api('PATCH', '/admin/members/' + p.id, readRoleForm(m.el)); m.close(); toast('Saved. It takes effect right away.'); vSettings(); } catch (x) { fail(x); } };
    m.el.querySelector('[data-v]').onclick = () => { if (!can('settings.manage')) return toast('Only people who manage access can preview.'); S.viewAs = p.id; sessionStorage.setItem('hubViewAs', p.id); m.close(); location.hash = '#/'; boot(); };
    const r = m.el.querySelector('[data-r]'); if (r) r.onclick = async () => { if (await ask(`Remove ${p.name}'s Team Hub access? It takes effect immediately.`, 'Remove', true)) { try { await api('DELETE', '/admin/members/' + p.id); m.close(); toast('Access removed.'); vSettings(); } catch (x) { fail(x); } } };
  }
  function inviteDialog(templates) {
    const m = modal(`<div class="row"><h2 class="grow">Add or invite a person</h2><button class="btn ghost sm" data-close>Close</button></div>
      <div class="row"><label class="row"><input type="radio" name="w" value="r" checked> Someone on the roster</label><label class="row"><input type="radio" name="w" value="n"> Someone new (by email)</label></div>
      <div id="wr"><label class="f">Find a person<input class="input" id="es" placeholder="Type a name"></label><div class="list" id="er"></div></div>
      <div id="wn" hidden><div class="grid g2"><label class="f">First name<input class="input" name="fn" maxlength="60"></label><label class="f">Last name<input class="input" name="ln" maxlength="60"></label>
        <label class="f">Work email<input class="input" name="em" type="email" maxlength="120"></label><label class="f">Market<select class="input" name="mk">${Object.keys(S.me.markets).map(x => `<option>${esc(x)}</option>`).join('')}</select></label></div></div>
      ${roleBoxes(templates, [])}${scopeFields('none', '')}
      <label class="f">Access ends on (optional)<input class="input" type="date" name="exp"></label>
      <div class="row"><button class="btn red" data-s>Give access</button></div><div id="res"></div>`, { wide: true });
    let pick = null;
    $$('[name=w]', m.el).forEach(r => r.onchange = () => { $('#wr', m.el).hidden = r.value !== 'r' && r.checked; $('#wn', m.el).hidden = !(r.value === 'n' && r.checked); if (r.checked && r.value === 'r') $('#wn', m.el).hidden = true; });
    $('#es', m.el).oninput = async e => {
      const rows = await get('/admin/employees?q=' + encodeURIComponent(e.target.value));
      $('#er', m.el).innerHTML = rows.map(x => `<label class="small"><input type="radio" name="pick" value="${x.id}" ${x.member ? 'disabled' : ''}> ${esc(x.name)} · ${esc(x.market)} ${x.username ? '' : '<span class="pill">no sign-in yet</span>'} ${x.member ? '<span class="pill approved">has access</span>' : ''}</label>`).join('') || '<p class="empty">No match.</p>';
      $$('[name=pick]', m.el).forEach(r => r.onchange = () => { pick = Number(r.value); });
    };
    m.el.querySelector('[data-s]').onclick = async () => {
      const isNew = $('[name=w]:checked', m.el).value === 'n'; const v = n => $(`[name=${n}]`, m.el).value;
      const body = { ...readRoleForm(m.el), ...(isNew ? { email: v('em'), first_name: v('fn'), last_name: v('ln'), market: v('mk') } : { employee_id: pick }) };
      try {
        const r = await api('POST', '/admin/members', body);
        const invite = r.tempPassword ? `You now have access to the CNB Team Hub.\nGo to ${location.origin}/hub/\nUsername: ${r.username}\nTemporary password: ${r.tempPassword}\nYou'll choose your own password the first time you sign in.` : '';
        $('#res', m.el).innerHTML = `<div class="panel"><b>Access added.</b> It works the next time they open the hub.${r.tempPassword ? `<p>They need a sign-in. Give them this in person or by a secure channel (the pilot does not send email, and most employees don't have bank email):</p><textarea class="input" readonly style="min-height:120px">${esc(invite)}</textarea>` : ` Username: <b>${esc(r.username)}</b>.`}</div>`;
        m.el.querySelector('[data-s]').disabled = true; vSettings();
      } catch (x) { fail(x); }
    };
  }
  async function vRoles() {
    const d = await get('/admin/people'); const man = can('settings.manage');
    const acts = Object.entries(S.me.actions);
    main.innerHTML = `<div class="phead"><div><div class="eyebrow">Team settings</div><h1>Role templates</h1><p>Built-in templates are starting points. Copy one to make your own version and adjust its checkboxes.</p></div></div>${setTabs('#/settings/roles')}
      ${d.templates.map(t => `<section class="panel grid" data-t="${esc(t.key)}"><div class="row"><h2 class="grow">${esc(t.name)} ${t.built_in ? '<span class="pill">Built-in</span>' : '<span class="pill approved">Custom</span>'}</h2>
        <span class="small muted">${d.people.filter(p => p.roles.includes(t.key)).length} people · default data: ${esc(t.scope)}</span>${man ? `<button class="btn sm ghost" data-copy>Copy and adjust</button>${t.built_in ? '' : '<button class="btn sm ghost" data-del>Delete</button>'}` : ''}</div><p class="muted small">${esc(t.about)}</p>
        <div class="scroll"><table class="pgrid"><thead><tr><th>Area</th>${acts.map(([, l]) => `<th>${esc(l)}</th>`).join('')}</tr></thead><tbody>${Object.entries(S.me.areas).map(([a, l]) => `<tr><th class="area">${esc(l)}</th>${acts.map(([x]) => `<td><input type="checkbox" data-g="${a}.${x}" ${t.grants.includes(`${a}.${x}`) ? 'checked' : ''} ${man && !t.built_in ? '' : 'disabled'} aria-label="${esc(t.name)} ${esc(l)} ${esc(S.me.actions[x])}"></td>`).join('')}</tr>`).join('')}</tbody></table></div></section>`).join('')}`;
    $$('[data-t]').forEach(sec => {
      const key = sec.dataset.t;
      const c = sec.querySelector('[data-copy]'); if (c) c.onclick = async () => {
        const mm = modal(`<h2>Copy ${esc(key)}</h2><label class="f">New template name<input class="input" name="n" maxlength="60"></label><div class="row"><button class="btn" data-s>Copy</button><button class="btn ghost" data-close>Cancel</button></div>`);
        mm.el.querySelector('[data-s]').onclick = async () => { try { await api('POST', '/admin/templates', { from: key, name: mm.el.querySelector('[name=n]').value }); mm.close(); vRoles(); } catch (x) { fail(x); } };
      };
      const del = sec.querySelector('[data-del]'); if (del) del.onclick = async () => { try { await api('DELETE', '/admin/templates/' + key); vRoles(); } catch (x) { fail(x); } };
      $$('[data-g]:not([disabled])', sec).forEach(cb => cb.onchange = async () => { try { await api('PATCH', '/admin/templates/' + key, { grants: $$('[data-g]:checked', sec).map(x => x.dataset.g) }); toast('Template saved. Everyone with this role gets the change.'); } catch (x) { fail(x); vRoles(); } });
    });
  }
  async function vAudit() {
    const qs = new URLSearchParams((location.hash.split('?')[1]) || ''); const kind = qs.get('k') || '';
    const rows = await get('/admin/audit' + (kind ? '?kind=' + kind : ''));
    const A = { 'hub.view': 'Viewed', 'hub.view_as': 'Previewed as', 'hub.export.pdf': 'Saved PDF', 'hub.export.open': 'Opened PDF', 'hub.review.send': 'Sent to compliance', 'hub.review.approved': 'Approved', 'hub.review.approved_notes': 'Approved with notes', 'hub.review.changes': 'Requested changes',
      'hub.access.add': 'Gave access', 'hub.access.change': 'Changed roles/scope', 'hub.access.remove': 'Removed access', 'hub.access.perm': 'Changed a permission', 'hub.template.copy': 'Copied template', 'hub.template.edit': 'Edited template', 'hub.dash.import': 'Imported CSV' };
    main.innerHTML = `<div class="phead"><div><div class="eyebrow">Team settings</div><h1>Audit log</h1><p>Who viewed, changed, approved, exported or changed permissions, and when. Latest 300 entries.</p></div></div>${setTabs('#/settings/audit')}
      <div class="row">${[['', 'Everything'], ['view', 'Views'], ['change', 'Changes'], ['approve', 'Approvals'], ['export', 'Exports'], ['access', 'Permissions']].map(([k, l]) => `<a class="btn sm ${kind === k ? '' : 'ghost'}" href="#/settings/audit${k ? '?k=' + k : ''}">${l}</a>`).join('')}</div>
      <section class="panel scroll"><table class="t"><thead><tr><th>When</th><th>Who</th><th>What</th><th>Item</th><th>Detail</th></tr></thead><tbody>
      ${rows.map(r => `<tr><td>${when(r.at)}</td><td>${esc(r.actor)}</td><td>${esc(A[r.action] || r.action.replace('hub.', ''))}</td><td>${esc(r.target || '')}</td><td class="small muted" style="max-width:380px">${esc(r.detail ? JSON.stringify(r.detail).slice(0, 220) : '')}</td></tr>`).join('') || '<tr><td colspan="5" class="muted">Nothing yet.</td></tr>'}</tbody></table></section>`;
  }

  if ((location.pathname || '').endsWith('/capture')) location.replace('/hub/#/capture');
  else boot();
})();
