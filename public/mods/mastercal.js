/* Master calendar: everything on one month view, with a toggle per kind and a market filter.
   Each person only gets the toggles their role allows; the server checks every request.
   Phones get a day-by-day list instead of the grid. */
(function () {
  const C = () => window.CC;
  const COLOR = { culture: '#cc0000', family: '#2e8b57', committee: '#7a5ea8', volunteer: '#1b2a5c', tickets: '#d9822b', marketing: '#0f7c8a', training: '#b8860b', holidays: '#8a94a6' };
  const KEY = 'cc-mastercal';
  const st = (() => { try { return JSON.parse(localStorage.getItem(KEY)) || {}; } catch { return {}; } })();
  const keep = () => { try { localStorage.setItem(KEY, JSON.stringify({ off: st.off || [], market: st.market || '' })); } catch { /* private mode */ } };
  const CSS = `.mcbar{display:flex;flex-wrap:wrap;gap:8px;align-items:center;margin:12px 0}
    .mclay{display:flex;flex-wrap:wrap;gap:6px;margin-bottom:10px}
    .mclay button{display:inline-flex;align-items:center;gap:6px;min-height:40px;padding:4px 12px;border-radius:99px;border:1.5px solid var(--xline,#dfe2e8);background:#fff;font:600 .82rem var(--sans,inherit);color:var(--fg,#1b1f2a);cursor:pointer}
    .mclay button i{width:10px;height:10px;border-radius:50%}
    .mclay button[aria-pressed=false]{opacity:.45;text-decoration:line-through}
    .mcgrid{display:grid;grid-template-columns:repeat(7,minmax(0,1fr));border:1px solid var(--xline,#dfe2e8);border-radius:12px;overflow:hidden;background:#fff}
    .mcgrid .wd{background:var(--navy);color:#fff;font:600 .78rem var(--display,sans-serif);padding:6px;text-align:center}
    .mcday{min-height:112px;border-top:1px solid var(--xline,#e6e8ec);border-left:1px solid var(--xline,#e6e8ec);padding:4px;display:flex;flex-direction:column;gap:3px;min-width:0}
    .mcday:nth-child(7n+1){border-left:0}.mcday.out{background:#f6f7f9}.mcday.busy{background:#fff5f5}.mcday.today .n{background:var(--red);color:#fff;border-radius:99px;padding:0 6px}
    .mcday .n{font:600 .8rem var(--display,sans-serif);align-self:flex-start}
    .mcit{display:block;width:100%;text-align:left;border:0;border-left:4px solid;border-radius:5px;padding:2px 5px;font-size:.72rem;line-height:1.25;background:#f3f4f6;color:inherit;cursor:pointer;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-family:inherit}
    .mcit.draft{border-left-style:dashed;opacity:.8}
    .mcmore{font-size:.72rem;color:var(--xmut,#5d6372);border:0;background:none;text-align:left;cursor:pointer;padding:0 4px}
    .mcwarn{font-size:.82rem;padding:6px 10px;border-radius:8px;background:#fff1f1;color:#8a0d0d}
    .mcband{border-left:5px solid #0f7c8a;background:#fff;border-radius:10px;padding:10px 12px;display:flex;flex-direction:column;gap:2px}
    .mclist{display:none;flex-direction:column;gap:10px}
    .mclist .dh{font:600 1rem var(--display,sans-serif);margin-top:6px}
    .mclist .mcit{white-space:normal;font-size:.85rem;padding:6px 8px}
    @media(max-width:760px){.mcgrid{display:none}.mclist{display:flex}}
    .mcdlg{border:0;border-radius:16px;padding:0;width:min(480px,94vw)}.mcdlg::backdrop{background:#0b1230aa}
    .mcdlg .hd{background:var(--navy);color:#fff;padding:14px 18px}.mcdlg .hd h2{color:#fff;margin:0;font-size:1.3rem}
    .mcdlg .bd{padding:14px 18px;display:flex;flex-direction:column;gap:8px}.mcdlg .ft{display:flex;flex-wrap:wrap;gap:8px;justify-content:flex-end;padding:0 18px 16px}`;
  const styleOnce = () => { if (!document.getElementById('mccss')) { const s = document.createElement('style'); s.id = 'mccss'; s.textContent = CSS; document.head.appendChild(s); } };
  const shift = (m, n) => { const [y, mo] = m.split('-').map(Number); const d = new Date(Date.UTC(y, mo - 1 + n, 1)); return d.toISOString().slice(0, 7); };
  const mname = m => C().fmtDate(m + '-01', { month: 'long', year: 'numeric' });

  async function vCal() {
    styleOnce();
    const { get, esc, main, band } = C();
    st.month = st.month || C().S.meta.today.slice(0, 7);
    const qs = new URLSearchParams({ month: st.month });
    if (st.market) qs.set('market', st.market);
    let d;
    try { d = await get('/calendar?' + qs); } catch (e) { main.innerHTML = band('<h1>Master calendar</h1>') + `<div class="empty">${esc(e.message)}</div>`; return; }
    st.d = d;
    const off = new Set(st.off || []);
    const on = d.layers.map(l => l.key).filter(k => !off.has(k));
    const items = d.items.filter(i => on.includes(i.layer));
    const busy = new Set(d.warnings.filter(w => w.kind === 'day').map(w => w.date));
    const byDay = {};
    const add1 = (d1, n) => { const x = new Date(d1 + 'T12:00:00Z'); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };
    // Items with an end date (a marketing push that runs all week) show on every day they run.
    items.forEach(i => { const stop = i.end && i.end < d.to ? i.end : i.end ? d.to : i.date; for (let x = i.date; x <= stop; x = add1(x, 1)) (byDay[x] = byDay[x] || []).push(i); });
    Object.values(byDay).forEach(l => l.sort((a, b) => (a.layer === 'holidays' ? -1 : b.layer === 'holidays' ? 1 : (a.time || '').localeCompare(b.time || ''))));
    const it = i => `<button type="button" class="mcit${i.draft ? ' draft' : ''}" data-mci="${esc(i.id)}" style="border-left-color:${COLOR[i.layer]}" title="${esc(i.title)}${i.sub ? ' · ' + esc(i.sub) : ''}">${i.time ? C().fmtT(i.time).replace(':00', '').replace(' ', '') + ' ' : ''}${esc(i.title)}</button>`;
    // Grid: Sunday-first weeks covering the month.
    const first = new Date(d.from + 'T12:00:00Z'); const start = new Date(first); start.setUTCDate(1 - first.getUTCDay());
    const last = new Date(d.to + 'T12:00:00Z'); const end = new Date(last); end.setUTCDate(last.getUTCDate() + (6 - last.getUTCDay()));
    const cells = [];
    for (let x = new Date(start); x <= end; x.setUTCDate(x.getUTCDate() + 1)) {
      const iso = x.toISOString().slice(0, 10); const inM = iso.slice(0, 7) === d.month; const l = inM ? byDay[iso] || [] : [];
      cells.push(`<div class="mcday${inM ? '' : ' out'}${busy.has(iso) ? ' busy' : ''}${iso === d.today ? ' today' : ''}"><span class="n">${x.getUTCDate()}</span>${l.slice(0, 4).map(it).join('')}${l.length > 4 ? `<button type="button" class="mcmore" data-mcday="${iso}">+${l.length - 4} more</button>` : ''}</div>`);
    }
    const days = Object.keys(byDay).sort();
    const mk = d.marketing.find(x => x.month === d.month);
    main.innerHTML = band(`<h1>Master calendar</h1><p>Everything on one calendar: culture days, volunteering, events, marketing and training. Turn kinds on or off and pick a market to check that nothing is overbooked.</p>`)
      + `<div id="mcP"><div class="mcbar">
          <button class="btn sm ghost" type="button" data-mcm="-1" aria-label="Previous month">‹</button><h2 style="margin:0;min-width:10ch;text-align:center">${esc(mname(d.month))}</h2><button class="btn sm ghost" type="button" data-mcm="1" aria-label="Next month">›</button>
          ${d.month !== d.today.slice(0, 7) ? '<button class="btn sm ghost" type="button" data-mcm="0">Today</button>' : ''}
          <span style="flex:1"></span>
          ${d.lockedMarket ? `<span class="pill">${esc(d.markets[0] ? d.markets[0].name : '')}</span>` : `<label class="sr-only" for="mc-mk">Market</label><select class="input" id="mc-mk" style="width:auto"><option value="">All markets</option>${d.markets.map(m => `<option value="${m.id}" ${String(m.id) === String(st.market || '') ? 'selected' : ''}>${esc(m.name)}</option>`).join('')}</select>`}
          ${d.canEditMarketing ? '<button class="btn sm red" type="button" data-mca="add">+ Marketing date</button>' : ''}</div>
        <div class="mclay" role="group" aria-label="Show">${d.layers.map(l => `<button type="button" data-mcl="${l.key}" aria-pressed="${on.includes(l.key)}"><i style="background:${COLOR[l.key]}"></i>${esc(l.label)} <small>${l.n}</small></button>`).join('')}</div>
        ${mk && on.includes('marketing') ? `<div class="mcband"><small style="font-weight:700;color:#0f7c8a">Marketing focus this month${mk.final ? '' : ' (draft)'}</small><b>${esc(mk.hook || 'No theme yet')}</b><small class="muted">${mk.consumer.length ? 'Consumer: ' + esc(mk.consumer.join(', ')) : ''}${mk.consumer.length && mk.commercial.length ? ' · ' : ''}${mk.commercial.length ? 'Commercial: ' + esc(mk.commercial.join(', ')) : ''}</small><small class="muted">From the Team Hub marketing calendar. Applies to all markets.</small></div>` : ''}
        ${d.warnings.length ? `<div style="display:flex;flex-direction:column;gap:4px;margin:10px 0">${d.warnings.map(w => `<div class="mcwarn">${esc(w.text)}</div>`).join('')}</div>` : ''}
        <div class="mcgrid" style="margin-top:10px">${['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].map(x => `<div class="wd">${x}</div>`).join('')}${cells.join('')}</div>
        <div class="mclist" style="margin-top:10px">${days.map(x => `<div><div class="dh">${C().fmtDate(x, { weekday: 'long', month: 'short', day: 'numeric' })}${busy.has(x) ? ' <span class="pill warn">Busy</span>' : ''}</div>${byDay[x].map(it).join('')}</div>`).join('') || '<div class="empty">Nothing this month for the kinds you have on.</div>'}</div>
        <p class="xnote">Culture days, training and marketing without a market apply to every market. Volunteer and ticketed events belong to one market. A day turns red when one market has ${3} or more things for employees; dashed items are still being planned.</p></div>`;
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
    dl.innerHTML = `<div class="hd"><h2>${C().fmtDate(iso, { weekday: 'long', month: 'long', day: 'numeric' })}</h2></div><div class="bd">${l.map(i => `<button type="button" class="mcit" data-mci="${esc(i.id)}" style="border-left-color:${COLOR[i.layer]};white-space:normal;font-size:.85rem;padding:6px 8px">${esc(i.title)}${i.sub ? `<br><small class="muted">${esc(i.sub)}</small>` : ''}</button>`).join('')}</div><div class="ft"><button class="btn sm ghost" type="button" data-x="close">Close</button></div>`;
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
    });
    const mk = P.querySelector('#mc-mk'); if (mk) mk.addEventListener('change', () => { st.market = mk.value; keep(); vCal(); });
  }

  window.CC_MODS.push({
    name: 'mastercal',
    routes: [[/^#\/calendar$/, vCal]],
    tools: () => [['calendar.view', '#/calendar', 'cal', 'Master calendar']],
    ccTabs: () => (C().can('calendar.view') && C().can('ccdays.view') ? [['cal', '#/calendar', 'Calendar', 3]] : [])
  });
})();
