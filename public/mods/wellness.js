/* Money Power Sessions: a short financial literacy course inside Training (money basics, budgeting, saving, credit cards,
   loans). Each session is a regular Training lesson; this file adds the course page (#/money), the starter materials
   (download or "Send to me" by email to any address), the materials box on each session, and the Administrator usage
   report (#/admin/money). Server: src/modules/wellness.js, worksheets: src/wellness-materials.js. */
(function () {
  const C = () => window.CC;
  const svg = (n, s) => (C().I[n] || '').replace('<svg', `<svg width="${s}" height="${s}"`);
  const md = iso => C().fmtDate(iso, { month: 'short', day: 'numeric' });
  const kindTag = t => (t === 'xlsx' ? 'Excel' : 'PDF, fillable');
  const fileOf = m => `CNB ${m.title}.${m.type}`;
  let EMAIL = { on: false, work: null };

  function get(key, lesson) { return C().download(`/wellness/materials/${key}${lesson ? '?lesson=' + lesson : ''}`, fileOf(window.CC_WL_MATS[key] || { title: key, type: 'pdf' })); }
  window.CC_WL_MATS = window.CC_WL_MATS || {};
  const remember = list => list.forEach(m => { window.CC_WL_MATS[m.key] = m; });

  // ---------- Send to me ----------
  function sendDialog(mats, lesson) {
    const { esc, api, toast, trapFocus } = C();
    const wrap = document.createElement('div');
    wrap.className = 'ccmodal'; wrap.setAttribute('role', 'dialog'); wrap.setAttribute('aria-modal', 'true'); wrap.setAttribute('aria-labelledby', 'wlT');
    const off = !EMAIL.on;
    wrap.innerHTML = `<form class="ccbox sheet wlsend" novalidate><h2 id="wlT">Send to me</h2>
      ${off ? `<div class="note">Email from the app isn't turned on yet, so nothing will be sent. Download the worksheets instead for now. You can still try, and we'll let you know.</div>` : ''}
      <fieldset class="wlpick"><legend>What to send</legend>${mats.map(m => `<label class="wlrow"><input type="checkbox" name="m" value="${esc(m.key)}" checked> <span><b>${esc(m.title)}</b><small class="muted">${kindTag(m.type)}</small></span></label>`).join('')}</fieldset>
      <fieldset class="wlpick"><legend>Where to send it</legend>
        ${EMAIL.work ? `<label class="wlrow"><input type="radio" name="to" value="work" checked> <span><b>My CNB work email</b><small class="muted">${esc(EMAIL.work)}</small></span></label>` : ''}
        <label class="wlrow"><input type="radio" name="to" value="other" ${EMAIL.work ? '' : 'checked'}> <span><b>Another email address</b><small class="muted">Your personal email is fine</small></span></label>
        <input class="input" type="email" name="addr" autocomplete="email" inputmode="email" maxlength="254" placeholder="name@example.com" aria-label="Email address" ${EMAIL.work ? 'hidden' : ''}>
      </fieldset>
      <small class="muted">We keep a record of what was sent and the address it went to, protected like other contact details, so the team can see how the course is used. The bank uses the address only to send what you asked for.</small>
      <button class="btn red" type="submit">${svg('mail', 16)} Send</button><button class="btn ghost" type="button" data-x>Cancel</button></form>`;
    document.body.appendChild(wrap);
    const f = wrap.querySelector('form'); let restore;
    const end = () => { wrap.remove(); restore(); };
    restore = trapFocus(wrap, end);
    f.querySelectorAll('[name="to"]').forEach(x => x.addEventListener('change', () => { const other = f.querySelector('[name="to"]:checked').value === 'other'; f.addr.hidden = !other; if (other) f.addr.focus(); }));
    wrap.querySelector('[data-x]').addEventListener('click', end);
    wrap.addEventListener('click', e => { if (e.target === wrap) end(); });
    f.addEventListener('submit', async e => {
      e.preventDefault();
      const materials = [...f.querySelectorAll('[name="m"]:checked')].map(x => x.value);
      if (!materials.length) return toast('Pick at least one worksheet.');
      const which = f.querySelector('[name="to"]:checked').value;
      const to = which === 'work' ? 'work' : f.addr.value.trim();
      if (which === 'other' && !/^[^@\s]+@[^@\s]+\.[^@\s]{2,}$/.test(to)) { f.addr.focus(); return toast('Check the email address. It should look like name@example.com.'); }
      const btn = f.querySelector('[type="submit"]'); btn.disabled = true;
      try {
        const r = await api('POST', '/wellness/send', { materials, to, lesson: lesson || null });
        end();
        if (r.sent) toast(`Sent to ${r.to}. Check your inbox (and spam folder) in a few minutes.`);
        else C().ask("Email isn't turned on in the app yet, so it wasn't sent. Download the worksheets instead?", { yes: 'Download now', no: 'Not now', danger: false })
          .then(ok => { if (ok) materials.reduce((p, k) => p.then(() => get(k, lesson)), Promise.resolve()); });
      } catch (err) { btn.disabled = false; toast(err.message); }
    });
    (EMAIL.work ? f.querySelector('[type="submit"]') : f.addr).focus();
  }

  // A box of starter materials: download each, or send some or all.
  function kitBox(mats, lesson, title = 'Your Starter Materials') {
    const { esc } = C();
    if (!mats.length) return '';
    remember(mats);
    return `<div class="panel wlkit" style="gap:10px"><div class="wlkith"><span class="grow"><b>${esc(title)}</b><small>CNB worksheets to get you started. Fill them in on your phone or print them.</small></span>
      <button class="btn sm red" type="button" data-wlsend="${mats.map(m => m.key).join(',')}" data-wllesson="${lesson || ''}">${svg('mail', 14)} Send to me</button></div>
      ${mats.map(m => `<div class="wlmat"><span class="wlic">${svg(m.type === 'xlsx' ? 'chart' : 'doc', 20)}</span><span class="grow"><b>${esc(m.title)}</b><small class="muted">${esc(m.blurb)} · ${kindTag(m.type)}</small></span>
        <button class="btn sm ghost" type="button" data-wlget="${esc(m.key)}" data-wllesson="${lesson || ''}" aria-label="Download ${esc(m.title)}">${svg('download', 14)} Download</button></div>`).join('')}</div>`;
  }
  function wireKits(root) {
    root.querySelectorAll('[data-wlget]').forEach(b => b.addEventListener('click', () => get(b.dataset.wlget, b.dataset.wllesson)));
    root.querySelectorAll('[data-wlsend]').forEach(b => b.addEventListener('click', () => sendDialog(b.dataset.wlsend.split(',').map(k => window.CC_WL_MATS[k]).filter(Boolean), b.dataset.wllesson ? Number(b.dataset.wllesson) : null)));
  }

  // ================= the course page =================
  async function vMoney() {
    const { get: g, esc, main } = C();
    const r = await g('/wellness');
    EMAIL = r.email; remember(r.materials);
    const S = r.sessions; const done = S.filter(s => s.done).length; const open = S.filter(s => s.state === 'Live');
    const next = open.find(s => !s.done);
    const card = s => `<div class="panel wlsess ${s.done ? 'done' : ''}"><span class="wln">${s.done ? svg('check', 18) : s.n}</span><span class="grow"><b>${esc(s.title)}</b>
        <small class="muted">${s.state === 'Draft' ? `Draft${r.preview ? (s.cr ? ' · Compliance reviewed' : ' · waiting on Compliance review') : ''}` : s.state === 'Scheduled' ? 'Opens ' + C().fmtDate(s.month + '-01', { month: 'long', day: 'numeric' }) : `About ${s.mins} minutes · ${s.cards} short cards and a ${s.questions}-question quiz${s.pts ? ` · +${C().n2(s.pts)} point${s.pts === 1 ? '' : 's'}` : ''}`}${s.done ? ` · Done ${md(s.done.date)}` : ''}</small></span>
        <a class="btn sm ${s.done ? 'ghost' : 'red'}" href="#/training/${s.id}">${s.done ? 'Review' : r.preview && s.state !== 'Live' ? 'Preview' : 'Start'}</a></div>`;
    main.innerHTML = `<a class="back" href="#/training">${C().I.left}Training</a>
      <div class="wlhero"><span class="eyebrow">Financial wellness</span><h1>Money Power Sessions</h1><p>Five quick sessions on budgeting, saving, credit cards, loans and money basics. About 5 to 10 minutes each, with worksheets to get you started.</p></div>
      ${r.preview && S.some(s => s.state === 'Draft') ? '<div class="note">Admins and Compliance see drafts here. Employees see each session once it is published in Training, which needs the Compliance review box checked.</div>' : ''}
      ${S.length ? `<div class="kpis"><div class="kpi"><span>Sessions done</span><b>${done}</b><small>of ${S.length}</small></div><div class="kpi"><span>Open now</span><b>${open.length}</b><small>${next ? 'next: session ' + next.n : 'all caught up'}</small></div><div class="kpi"><span>Worksheets</span><b>${r.materials.length}</b><small>to download or email</small></div></div>
        <div class="list" style="gap:10px">${S.map(card).join('')}</div>` : `<div class="note">The first session opens soon. You'll get a notification when it's ready.</div>`}
      ${kitBox(r.materials, null, 'Starter Kit: All Worksheets')}
      <small class="muted">${esc(r.disclaimer)}</small>`;
    wireKits(main);
  }

  // ================= inside a session (Training lesson screen) =================
  const seen = new Map(); // lesson id -> promise of { ok, kits, email }
  function lessonSlot(main, lesson) {
    const slot = main.querySelector('#trKitSlot'); if (!slot || !lesson) return;
    if (!seen.has(lesson.id)) seen.set(lesson.id, C().api('POST', `/wellness/open/${lesson.id}`, {}).catch(() => ({ ok: false })));
    seen.get(lesson.id).then(r => {
      if (!r.ok || !slot.isConnected) return;
      EMAIL = { ...EMAIL, on: r.email.on };
      if (EMAIL.work === null && !EMAIL._asked) { EMAIL._asked = true; C().get('/wellness').then(x => { EMAIL = { ...x.email, _asked: true }; }).catch(() => {}); }
      slot.innerHTML = kitBox(r.kits, lesson.id) + `<a class="mrow" href="#/money"><span class="grow"><b>Money Power Sessions</b><small>See all five sessions and every worksheet</small></span>${C().I.right || ''}</a>`;
      wireKits(slot);
    });
  }
  // Forget the "opened" call when leaving, so a later visit counts as a new open (the server counts once a day).
  window.addEventListener('hashchange', () => { if (!/^#\/training\/\d+$/.test(location.hash)) seen.clear(); });

  // Training page: a card that leads to the course.
  function trainingSlot(main) {
    const rp = main.querySelector('#rpSlot'); if (!rp) return;
    C().get('/wellness').then(r => {
      if (!rp.isConnected || !r.sessions.length) return;
      const left = r.sessions.filter(s => s.state === 'Live' && !s.done).length;
      const el = document.createElement('div');
      el.innerHTML = `<a class="mrow xask" href="#/money"><span class="xaskic">${C().I.star || ''}</span><span class="grow"><b>Money Power Sessions</b><small>Budgeting, saving, credit and loans in short sessions, plus worksheets. ${left ? `${left} to do.` : r.sessions.every(s => s.done) ? 'All done. Worksheets anytime.' : ''}</small></span>${C().I.right || ''}</a>`;
      rp.after(el);
    }).catch(() => {});
  }

  // ================= Administrator usage report =================
  const st = { from: null, to: null };
  async function vAdmin() {
    const { get: g, esc, main } = C();
    const qs = st.from ? `?from=${st.from}&to=${st.to}` : '';
    const r = await g('/admin/wellness' + qs);
    st.from = r.from; st.to = r.to;
    const T = r.totals;
    const rows = r.rows;
    const state = s => (s.state === 'Draft' ? `<span class="pill ${s.cr ? '' : 'warn'}">Draft${s.cr ? '' : ' · needs Compliance'}</span>` : `<span class="pill ${s.state === 'Live' ? 'ok' : ''}">${s.state}</span>`);
    main.innerHTML = `<a class="back" href="#/admin">${C().I.left}Admin Desk</a>
      <h1>Money Power Sessions Usage</h1><p class="muted" style="margin:-8px 0 0">Who used each session, what they downloaded, and where materials were emailed. Sent-to addresses are personal information: viewing or exporting this report is recorded in the audit log.</p>
      <div class="panel" style="flex-direction:row;flex-wrap:wrap;gap:10px;align-items:end"><label>From<br><input class="input" type="date" id="wlFrom" value="${r.from}"></label><label>To<br><input class="input" type="date" id="wlTo" value="${r.to}"></label>
        <button class="btn ghost" type="button" id="wlGo">Show</button><span class="grow"></span><button class="btn ghost" type="button" id="wlCsv">${svg('download', 14)} Export CSV</button><a class="btn ghost" href="#/admin/training">Edit sessions in Training</a></div>
      ${r.emailOn ? '' : '<div class="note">Email from the app is not turned on yet, so "Send to me" offers a download instead. Those requests show below as "Not sent".</div>'}
      <div class="kpis"><div class="kpi"><span>People</span><b>${T.people}</b><small>used the course</small></div><div class="kpi"><span>Sessions passed</span><b>${T.completions}</b><small>${C().n2(T.points)} points paid</small></div>
        <div class="kpi"><span>Downloads</span><b>${T.downloads}</b><small>worksheets</small></div><div class="kpi"><span>Emails sent</span><b>${T.emails}</b><small>to ${T.addresses} address${T.addresses === 1 ? '' : 'es'}${T.emailsNotSent ? ` · ${T.emailsNotSent} not sent` : ''}</small></div></div>
      <div class="panel" style="gap:10px"><h2>By Session</h2><div class="tablewrap"><table class="stbl tight"><thead><tr><th>Session</th><th>Status</th><th class="num">Opened (people)</th><th class="num">Passed</th><th class="num">Downloads</th><th class="num">Emails Sent</th></tr></thead><tbody>
        ${r.sessions.map(s => `<tr><td><a href="#/admin/training/${s.id}">${s.n}. ${esc(s.title)}</a></td><td>${state(s)}</td><td class="num">${s.opened}</td><td class="num">${s.completed}</td><td class="num">${s.downloads}</td><td class="num">${s.emails}</td></tr>`).join('')}</tbody></table></div></div>
      <div class="panel" style="gap:10px"><h2>By Worksheet</h2><div class="tablewrap"><table class="stbl tight"><thead><tr><th>Worksheet</th><th class="num">Downloads</th><th class="num">Emails Sent</th></tr></thead><tbody>
        ${r.materials.map(m => `<tr><td>${esc(m.title)}</td><td class="num">${m.downloads}</td><td class="num">${m.emails}</td></tr>`).join('')}</tbody></table></div></div>
      <div class="panel" style="gap:10px"><h2>Activity (${rows.length})</h2><small class="muted" style="margin-top:-6px">Search, filter and sort with the boxes above the table.</small>
        ${rows.length ? `<div class="tablewrap"><table class="stbl tight"><thead><tr><th>When</th><th>Employee</th><th>Branch</th><th>Session</th><th>Action</th><th>Worksheets</th><th>Sent To</th><th>Status</th></tr></thead><tbody>
          ${rows.map(x => `<tr><td>${esc(x.at)}</td><td>${esc(x.name)}</td><td>${esc(x.branch || x.market)}</td><td>${esc(x.session)}</td><td>${esc(x.action)}</td><td>${esc(x.materials.join(', '))}</td>
            <td>${x.to ? `${esc(x.to)}<br><small class="muted">${esc(x.toKind)}</small>` : ''}</td><td>${x.status ? `<span class="pill ${x.status === 'Sent' ? 'ok' : 'warn'}">${esc(x.status)}</span>` : ''}</td></tr>`).join('')}</tbody></table></div>` : '<div class="note">Nothing in these dates yet.</div>'}
      </div>`;
    const re = () => { const y = window.scrollY; vAdmin().then(() => window.scrollTo(0, y)); };
    main.querySelector('#wlGo').addEventListener('click', () => { st.from = main.querySelector('#wlFrom').value; st.to = main.querySelector('#wlTo').value; re(); });
    main.querySelector('#wlCsv').addEventListener('click', () => C().download(`/admin/wellness/export.csv?from=${st.from}&to=${st.to}`, `money-power-sessions-usage-${st.from}-to-${st.to}.csv`));
  }

  window.CC_MODS.push({
    name: 'wellness',
    routes: [[/^#\/money$/, vMoney], [/^#\/admin\/money$/, vAdmin]],
    tools: () => [['wellness.report', '#/admin/money', 'chart', 'Money Power Sessions Usage', 2, 'Who used each session and where worksheets were sent']],
    trainingSlot, lessonSlot
  });
})();
