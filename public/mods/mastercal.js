/* Balance Sheet (the master calendar): everything on one month view, with a toggle per kind and a market filter.
   Each person only gets the toggles their role allows; the server checks every request.
   Phones get a day-by-day list instead of the grid. */
(function () {
  const C = () => window.CC;
  const COLOR = { culture: '#cc0000', family: '#2e8b57', committee: '#7a5ea8', volunteer: '#1b2a5c', tickets: '#d9822b', marketing: '#0f7c8a', training: '#b8860b', holidays: '#8a94a6' };
  const KEY = 'cc-mastercal';
  const st = (() => { try { return JSON.parse(localStorage.getItem(KEY)) || {}; } catch { return {}; } })();
  const keep = () => { try { localStorage.setItem(KEY, JSON.stringify({ off: st.off || [], market: st.market || '' })); } catch { /* private mode */ } };
  const TITLE = 'Balance Sheet';  // Eddie's pick, Dec 13 2026
  const TAGLINE = 'Balance your life. Serve your community.';
  const CSS = `.mctop{display:flex;flex-wrap:wrap;gap:8px;align-items:center;margin:4px 0 10px}
    .mctop h1{font-size:1.7rem;margin:0}.mctop .tl{flex:1;min-width:12ch;display:flex;flex-direction:column}.mctop .tl small{color:var(--red);font-weight:700;font-size:.85rem}
    .mcnav{display:flex;align-items:center;gap:4px}
    .mcnav h2{margin:0;font-size:1.25rem;min-width:9.5ch;text-align:center}
    .mcicon{min-width:40px;min-height:40px;border-radius:10px;border:1px solid var(--xline,#dfe2e8);background:#fff;font-size:1.2rem;cursor:pointer;color:inherit}
    .mcfilt{display:none;flex-wrap:wrap;gap:6px;margin:0 0 10px;padding:10px;background:#fff;border:1px solid var(--xline,#dfe2e8);border-radius:12px}
    .mcfilt.open{display:flex}
    .mcfilt button{display:inline-flex;align-items:center;gap:6px;min-height:36px;padding:3px 11px;border-radius:99px;border:1px solid var(--xline,#dfe2e8);background:#fff;font:600 .8rem inherit;color:inherit;cursor:pointer}
    .mcfilt button i{width:9px;height:9px;border-radius:50%}
    .mcfilt button[aria-pressed=false]{opacity:.4}
    .mcline{display:flex;flex-wrap:wrap;gap:6px 14px;align-items:center;font-size:.85rem;color:var(--xmut,#5d6372);margin-bottom:8px}
    .mcline b{color:var(--fg,#1b1f2a)}
    .mcline button{border:0;background:none;color:var(--red);font:700 .85rem inherit;cursor:pointer;padding:4px 0}
    .mcwarns{display:none;flex-direction:column;gap:4px;margin-bottom:8px}.mcwarns.open{display:flex}
    .mcwarn{font-size:.82rem;padding:6px 10px;border-radius:8px;background:#fff1f1;color:#8a0d0d}
    .mcgrid{display:grid;grid-template-columns:repeat(7,minmax(0,1fr));border:1px solid var(--xline,#e3e6eb);border-radius:12px;overflow:hidden;background:#fff}
    .mcgrid .wd{font:600 .72rem var(--display,sans-serif);color:var(--xmut,#5d6372);padding:6px 8px;text-transform:none;border-bottom:1px solid var(--xline,#e3e6eb)}
    .mcday{min-height:96px;border-left:1px solid #eef0f3;border-top:1px solid #eef0f3;padding:5px 6px;display:flex;flex-direction:column;gap:2px;min-width:0}
    .mcday:nth-child(7n+1){border-left:0}.mcday.out{background:#fafbfc;color:#b5bac4}.mcday.busy{background:#fff6f6}
    .mcday .n{font:600 .82rem var(--display,sans-serif);display:flex;gap:6px;align-items:baseline}
    .mcday.today .n b{background:var(--red);color:#fff;border-radius:99px;padding:0 6px}
    .mcday .n small{font:500 .66rem var(--sans,inherit);color:var(--xmut,#5d6372);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
    .mcit{display:flex;align-items:center;gap:5px;width:100%;text-align:left;border:0;border-radius:5px;padding:1px 3px;font-size:.72rem;line-height:1.3;background:none;color:inherit;cursor:pointer;font-family:inherit;min-width:0}
    .mcit:hover{background:#f3f4f6}
    .mcit i{flex:none;width:7px;height:7px;border-radius:50%}
    .mcit span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
    .mcit.draft i{background:transparent!important;border:1.5px solid currentColor}
    .mcmore{font-size:.7rem;color:var(--red);font-weight:700;border:0;background:none;text-align:left;cursor:pointer;padding:0 3px}
    .mclist{display:none;flex-direction:column;gap:12px}
    .mclist .dh{font:600 .95rem var(--display,sans-serif);margin-bottom:2px}
    .mclist .mcit{font-size:.88rem;padding:5px 4px}.mclist .mcit span{white-space:normal}
    @media(max-width:760px){.mcgrid{display:none}.mclist{display:flex}}
    .mcdlg{border:0;border-radius:16px;padding:0;width:min(480px,94vw)}.mcdlg::backdrop{background:#0b1230aa}
    .mcdlg .hd{background:var(--navy);color:#fff;padding:14px 18px}.mcdlg .hd h2{color:#fff;margin:0;font-size:1.3rem}
    .mcdlg .bd{padding:14px 18px;display:flex;flex-direction:column;gap:8px}.mcdlg .ft{display:flex;flex-wrap:wrap;gap:8px;justify-content:flex-end;padding:0 18px 16px}`;
  const styleOnce = () => { if (!document.getElementById('mccss')) { const s = document.createElement('style'); s.id = 'mccss'; s.textContent = CSS; document.head.appendChild(s); } };
  const shift = (m, n) => { const [y, mo] = m.split('-').map(Number); const d = new Date(Date.UTC(y, mo - 1 + n, 1)); return d.toISOString().slice(0, 7); };
  const mname = m => C().fmtDate(m + '-01', { month: 'long', year: 'numeric' });

  async function vCal() {
    styleOnce();
    const { get, esc, main } = C();
    st.month = st.month || C().S.meta.today.slice(0, 7);
    const qs = new URLSearchParams({ month: st.month });
    if (st.market) qs.set('market', st.market);  // empty = your own market (server default)
    let d;
    try { d = await get('/calendar?' + qs); } catch (e) { main.innerHTML = `<h1>${TITLE}</h1><div class="empty">${esc(e.message)}</div>`; return; }
    st.d = d;
    const off = new Set(st.off || []);
    const on = d.layers.map(l => l.key).filter(k => !off.has(k));
    const items = d.items.filter(i => on.includes(i.layer));
    const busy = new Set(d.warnings.filter(w => w.kind === 'day').map(w => w.date));
    const byDay = {}; const hol = {};
    const add1 = (d1, n) => { const x = new Date(d1 + 'T12:00:00Z'); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };
    // Holidays sit beside the day number. Items that run several days (a marketing push) get one line above the grid
    // instead of repeating on every day, which made the month look cluttered.
    const running = [];
    items.forEach(i => {
      if (i.layer === 'holidays') { hol[i.date] = i.title; return; }
      if (i.end && i.end > (i.start || i.date)) { running.push(i); return; }
      (byDay[i.date] = byDay[i.date] || []).push(i);
    });
    void add1;
    Object.values(byDay).forEach(l => l.sort((a, b) => (a.time || '').localeCompare(b.time || '')));
    const it = i => `<button type="button" class="mcit${i.draft ? ' draft' : ''}" data-mci="${esc(i.id)}" style="color:inherit" title="${esc(i.title)}${i.sub ? ' · ' + esc(i.sub) : ''}"><i style="background:${COLOR[i.layer]};color:${COLOR[i.layer]}"></i><span>${esc(i.title)}</span></button>`;
    const first = new Date(d.from + 'T12:00:00Z'); const start = new Date(first); start.setUTCDate(1 - first.getUTCDay());
    const last = new Date(d.to + 'T12:00:00Z'); const end = new Date(last); end.setUTCDate(last.getUTCDate() + (6 - last.getUTCDay()));
    const cells = [];
    for (let x = new Date(start); x <= end; x.setUTCDate(x.getUTCDate() + 1)) {
      const iso = x.toISOString().slice(0, 10); const inM = iso.slice(0, 7) === d.month; const l = inM ? byDay[iso] || [] : [];
      cells.push(`<div class="mcday${inM ? '' : ' out'}${busy.has(iso) ? ' busy' : ''}${iso === d.today ? ' today' : ''}"><span class="n"><b>${x.getUTCDate()}</b>${inM && hol[iso] ? `<small title="Bank closed">${esc(hol[iso])}</small>` : ''}</span>${l.slice(0, 3).map(it).join('')}${l.length > 3 ? `<button type="button" class="mcmore" data-mcday="${iso}">+${l.length - 3} more</button>` : ''}</div>`);
    }
    const days = [...new Set([...Object.keys(byDay), ...Object.keys(hol)])].sort();
    const mk = d.marketing.find(x => x.month === d.month);
    const mkName = d.market ? (d.markets.find(m => m.id === d.market) || {}).name : 'All markets';
    const nOn = on.length, nAll = d.layers.length;
    const nBusy = d.warnings.length;
    main.innerHTML = `<div id="mcP"><div class="mctop"><div class="tl"><h1>${TITLE}</h1><small>${TAGLINE}</small></div>
        <div class="mcnav"><button class="mcicon" type="button" data-mcm="-1" aria-label="Previous month">‹</button><h2>${esc(mname(d.month))}</h2><button class="mcicon" type="button" data-mcm="1" aria-label="Next month">›</button></div>
        ${d.month !== d.today.slice(0, 7) ? '<button class="btn sm ghost" type="button" data-mcm="0">Today</button>' : ''}</div>
      <div class="mcline">
        ${d.lockedMarket ? `<b>${esc(mkName)}</b>` : `<label class="sr-only" for="mc-mk">Market</label><select class="input" id="mc-mk" style="width:auto;min-height:38px;padding:4px 10px"><option value="all" ${!d.market ? 'selected' : ''}>All markets</option>${d.markets.map(m => `<option value="${m.id}" ${m.id === d.market ? 'selected' : ''}>${esc(m.name)}</option>`).join('')}</select>`}
        <button type="button" data-mca="filt" aria-expanded="${!!st.filt}">Showing ${nOn === nAll ? 'everything' : `${nOn} of ${nAll} kinds`} ▾</button>
        ${nBusy ? `<button type="button" data-mca="warn" aria-expanded="${!!st.warn}">⚠ ${nBusy} busy ${nBusy > 1 ? 'spots' : 'spot'}</button>` : '<span>Nothing overbooked</span>'}
        ${mk && on.includes('marketing') ? `<span>Marketing: <b>${esc(mk.hook || 'no theme yet')}</b>${mk.consumer.length || mk.commercial.length ? ` (${esc([...mk.consumer, ...mk.commercial].slice(0, 3).join(', '))}${mk.consumer.length + mk.commercial.length > 3 ? '…' : ''})` : ''}</span>` : ''}
        <span style="flex:1"></span>${d.canEditMarketing ? '<button type="button" data-mca="add">+ Marketing date</button>' : ''}</div>
      ${running.length ? `<div class="mcline">${running.map(i => `<button type="button" class="mcit" data-mci="${esc(i.id)}" style="width:auto;color:inherit;font-size:.82rem"><i style="background:${COLOR[i.layer]}"></i><span><b>${esc(i.title)}</b> · ${C().fmtDate(i.start || i.date, { month: 'short', day: 'numeric' })} to ${C().fmtDate(i.end, { month: 'short', day: 'numeric' })}</span></button>`).join('')}</div>` : ''}
      <div class="mcfilt${st.filt ? ' open' : ''}" role="group" aria-label="Show">${d.layers.map(l => `<button type="button" data-mcl="${l.key}" aria-pressed="${on.includes(l.key)}"><i style="background:${COLOR[l.key]}"></i>${esc(l.label)} <small class="muted">${l.n}</small></button>`).join('')}</div>
      <div class="mcwarns${st.warn ? ' open' : ''}">${d.warnings.map(w => `<div class="mcwarn">${esc(w.text)}</div>`).join('')}</div>
      <div class="mcgrid">${['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].map(x => `<div class="wd">${x}</div>`).join('')}${cells.join('')}</div>
      <div class="mclist">${days.map(x => `<div><div class="dh">${C().fmtDate(x, { weekday: 'long', month: 'short', day: 'numeric' })}${hol[x] ? ` <small class="muted">· ${esc(hol[x])}</small>` : ''}${busy.has(x) ? ' <span class="pill warn">Busy</span>' : ''}</div>${(byDay[x] || []).map(it).join('')}</div>`).join('') || '<div class="empty">Nothing this month for what you have showing.</div>'}</div>
      <p class="xnote">Tap anything for details. A day turns pink when one market has 3 or more things for employees. Hollow dots are still being planned.</p></div>`;
    wire();
  }

  function detail(i) {
    const { esc } = C(); const d = st.d;
    const dl = document.createElement('dialog'); dl.className = 'mcdlg';
    const L = (d.layers.find(l => l.key === i.layer) || {}).label || '';
    const edit = i.layer === 'marketing' && d.canEditMarketing;
    dl.innerHTML = `<div class="hd"><small style="color:#cfd6ee">${esc(L)}</small><h2>${esc(i.title)}</h2></div><div class="bd">
      <span>${C().fmtDate(i.start || i.date, { weekday: 'long', month: 'long', day: 'numeric' })}${i.end ? ' to ' + C().fmtDate(i.end, { month: 'long', day: 'numeric' }) : ''}${i.time ? ', ' + C().fmtT(i.time) : ''}</span>
      ${i.sub ? `<span class="muted">${esc(i.sub)}</span>` : ''}${i.note ? `<span>${esc(i.note)}</span>` : ''}${i.draft ? '<span class="pill">Still being planned</span>' : ''}</div>
      <div class="ft">${edit ? '<button class="btn sm ghost" type="button" data-x="edit">Edit</button>' : ''}<button class="btn sm ghost" type="button" data-x="close">Close</button>${i.href ? `<a class="btn sm red" href="${esc(i.href)}">Open</a>` : ''}</div>`;
    document.body.appendChild(dl);
    dl.addEventListener('close', () => dl.remove());
    dl.addEventListener('click', e => {
      const b = e.target.closest('[data-x],a'); if (!b) return;
      if (b.tagName === 'A' || b.dataset.x === 'close') dl.close();
      if (b.dataset.x === 'edit') { dl.close(); mktForm(i); }
    });
    dl.showModal();
  }
  function dayList(iso) {
    const { esc } = C(); const off = new Set(st.off || []);
    const l = st.d.items.filter(i => i.date === iso && !off.has(i.layer));
    const dl = document.createElement('dialog'); dl.className = 'mcdlg';
    dl.innerHTML = `<div class="hd"><h2>${C().fmtDate(iso, { weekday: 'long', month: 'long', day: 'numeric' })}</h2></div><div class="bd">${l.map(i => `<button type="button" class="mcit" data-mci="${esc(i.id)}" style="font-size:.88rem;padding:6px 4px;align-items:flex-start"><i style="background:${COLOR[i.layer]};margin-top:6px"></i><span style="white-space:normal">${esc(i.title)}${i.sub ? `<br><small class="muted">${esc(i.sub)}</small>` : ''}</span></button>`).join('')}</div><div class="ft"><button class="btn sm ghost" type="button" data-x="close">Close</button></div>`;
    document.body.appendChild(dl);
    dl.addEventListener('close', () => dl.remove());
    dl.addEventListener('click', e => {
      if (e.target.closest('[data-x]')) return dl.close();
      const b = e.target.closest('[data-mci]'); if (b) { dl.close(); detail(st.d.items.find(x => x.id === b.dataset.mci)); }
    });
    dl.showModal();
  }
  function mktForm(i) {
    const { esc, api, toast, ask } = C(); const d = st.d;
    const dl = document.createElement('dialog'); dl.className = 'mcdlg';
    dl.innerHTML = `<form method="dialog"><div class="hd"><h2>${i ? 'Edit marketing date' : 'Add a marketing date'}</h2></div><div class="bd">
      <div class="field"><label for="mf-t">What's happening</label><input class="input" id="mf-t" maxlength="120" required placeholder="e.g. Mortgage mailer drops" value="${esc(i ? i.title : '')}"></div>
      <div class="formgrid"><div class="field"><label for="mf-d">Date</label><input class="input" type="date" id="mf-d" required value="${i ? i.start || i.date : d.from}"></div>
        <div class="field"><label for="mf-e">Through (optional)</label><input class="input" type="date" id="mf-e" value="${i && i.end ? i.end : ''}"></div></div>
      <div class="field"><label for="mf-m">Market</label><select class="input" id="mf-m"><option value="">All markets</option>${d.markets.map(m => `<option value="${m.id}" ${i && i.market_id === m.id ? 'selected' : ''}>${esc(m.name)}</option>`).join('')}</select></div>
      <div class="formgrid"><div class="field"><label for="mf-p">Products (optional)</label><input class="input" id="mf-p" maxlength="200" value="${esc(i ? i.products || '' : '')}" placeholder="e.g. CNB Mortgage"></div>
        <div class="field"><label for="mf-c">Channel (optional)</label><input class="input" id="mf-c" maxlength="80" value="${esc(i ? i.channel || '' : '')}" placeholder="e.g. Social, mailer, radio"></div></div>
      <div class="field"><label for="mf-n">Note (optional)</label><textarea class="input" id="mf-n" rows="2" maxlength="600">${esc(i ? i.note || '' : '')}</textarea></div></div>
      <div class="ft">${i ? '<button class="btn sm ghost" type="button" data-x="del">Delete</button>' : ''}<button class="btn sm ghost" value="cancel" formnovalidate>Cancel</button><button class="btn sm red" value="save">Save</button></div></form>`;
    document.body.appendChild(dl);
    const v = s => dl.querySelector(s).value.trim();
    dl.addEventListener('close', () => dl.remove());
    dl.querySelector('form').addEventListener('submit', async e => {
      if (!e.submitter || e.submitter.value !== 'save') return;
      const body = { title: v('#mf-t'), date: v('#mf-d'), end_date: v('#mf-e') || null, market_id: v('#mf-m') ? Number(v('#mf-m')) : null, products: v('#mf-p'), channel: v('#mf-c'), note: v('#mf-n') };
      if (!body.title || !body.date) { e.preventDefault(); return; }
      try { await api(i ? 'PUT' : 'POST', '/calendar/marketing' + (i ? '/' + i.mid : ''), body); toast('Saved.'); vCal(); } catch (err) { toast(err.message); }
    });
    const del = dl.querySelector('[data-x="del"]');
    if (del) del.addEventListener('click', async () => { if (!(await ask(`Delete "${i.title}"?`, { yes: 'Delete' }))) return; dl.close(); try { await api('DELETE', '/calendar/marketing/' + i.mid); toast('Deleted.'); vCal(); } catch (err) { toast(err.message); } });
    dl.showModal();
  }

  function wire() {
    const P = document.getElementById('mcP'); if (!P) return;
    P.addEventListener('click', e => {
      const m = e.target.closest('[data-mcm]'); if (m) { const n = Number(m.dataset.mcm); st.month = n ? shift(st.month, n) : C().S.meta.today.slice(0, 7); return vCal(); }
      const l = e.target.closest('[data-mcl]'); if (l) { const s = new Set(st.off || []); s.has(l.dataset.mcl) ? s.delete(l.dataset.mcl) : s.add(l.dataset.mcl); st.off = [...s]; keep(); return vCal(); }
      const i = e.target.closest('[data-mci]'); if (i) return detail(st.d.items.find(x => x.id === i.dataset.mci));
      const dy = e.target.closest('[data-mcday]'); if (dy) return dayList(dy.dataset.mcday);
      if (e.target.closest('[data-mca="add"]')) return mktForm(null);
      if (e.target.closest('[data-mca="filt"]')) { st.filt = !st.filt; return vCal(); }
      if (e.target.closest('[data-mca="warn"]')) { st.warn = !st.warn; return vCal(); }
    });
    const mk = P.querySelector('#mc-mk'); if (mk) mk.addEventListener('change', () => { st.market = mk.value; keep(); vCal(); });
  }

  window.CC_MODS.push({
    name: 'mastercal',
    routes: [[/^#\/calendar$/, vCal]],
    tools: () => [['calendar.view', '#/calendar', 'cal', TITLE]],
    ccTabs: () => (C().can('calendar.view') && C().can('ccdays.view') ? [['cal', '#/calendar', TITLE, 3]] : [])
  });
})();
