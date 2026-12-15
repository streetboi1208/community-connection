/* Giveaway boards (e.g. the 50-hour club shirts): stock by size, drag people into size buckets, live count of what's left.
   Drag a card onto a size, or use the size picker on the card (phones). The board refreshes every few seconds so
   everyone working the giveaway sees the same counts. The server refuses a size that's out. */
(function () {
  const C = () => window.CC;
  const st = { q: '', poll: null, drag: null, stockEdit: false };
  // Board styles live here so this feature stays in its own files.
  const css = document.createElement('style');
  css.textContent = `.gvboard{display:grid;grid-auto-flow:column;grid-auto-columns:minmax(220px,1fr);gap:12px;overflow-x:auto;padding-bottom:8px;align-items:start}\n.gvcol{background:var(--surface-2,#f3f4f6);border:2px solid transparent;border-radius:14px;padding:10px;display:flex;flex-direction:column;gap:6px;min-height:160px}\n.gvcol.over{border-color:var(--navy);background:#fff}\n.gvcol.out .gvhead b{color:var(--red)}\n.gvhead{display:flex;align-items:center;gap:8px}.gvhead b{flex:1;font-size:1.05rem}\n.gvleft{font-weight:700;font-size:.85rem;padding:2px 8px;border-radius:99px;background:#fff}.gvleft.low{background:#fff3cd}.gvleft.zero{background:var(--red);color:#fff}\n.gvlist{display:flex;flex-direction:column;gap:6px;margin-top:4px}\n.gvcard{background:#fff;border:1px solid var(--line);border-radius:10px;padding:8px 10px;display:flex;flex-direction:column;gap:4px;cursor:grab}\n.gvcard.given{opacity:.7;cursor:default}.gvcard.dragging{opacity:.4}\n.gvcard[hidden]{display:none}\n.gvrow{display:flex;gap:6px;flex-wrap:wrap;align-items:center}.gvrow select{width:auto;padding:2px 6px;font-size:.85rem}\n.gvempty{padding:12px 0;text-align:center}\n.clubgrid{display:grid;grid-template-columns:repeat(auto-fill,minmax(210px,1fr));gap:10px}\n.clubplate{position:relative;display:flex;flex-direction:column;gap:2px;padding:12px 14px 12px 18px;border-radius:12px;background:#fff;border:1px solid var(--line);overflow:hidden;min-width:0}\n.clubplate::before{content:'';position:absolute;left:0;top:0;bottom:0;width:5px;background:var(--navy)}\n.clubplate b{font-size:1.02rem;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}\n.clubplate small{color:var(--muted);font-size:.8rem}\n.clubplate .x{align-self:flex-start;order:-1;background:var(--red);color:#fff;font-size:.68rem;font-weight:700;padding:1px 8px;border-radius:99px;margin-bottom:2px}\n.cnm{display:flex;align-items:center;gap:6px;min-width:0}.cnm b{min-width:0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}\n.cbd{flex:none;font-style:normal;font-weight:700;font-size:.72rem;color:var(--navy);background:#ffe7a8;border-radius:99px;padding:1px 7px;white-space:nowrap}\n.cyr{font-style:normal;font-weight:700;color:var(--navy);background:#eef0f6;border-radius:99px;padding:0 7px;font-size:.75rem}`;
  document.head.appendChild(css);

  async function vList() {
    const { get, esc, main } = C();
    stopPoll();
    const d = await get('/giveaways');
    main.innerHTML = `<a class="back" href="#/admin">${C().I.left}Admin</a><h1>Giveaways</h1>
      <p class="muted">Boards for giveaways tied to volunteer hours, like the 50-hour club shirts. People who qualify show up automatically.</p>
      <div id="gvP" style="display:flex;flex-direction:column;gap:14px">
      ${d.giveaways.map(g => `<a class="row" href="#/admin/giveaways/${g.id}" style="text-decoration:none;color:inherit"><span class="grow"><b>${esc(g.title)}</b><br><small class="muted">${g.year} · ${g.min_hours}+ volunteer hours · ${g.given} of ${g.stock} ${esc(g.item.toLowerCase())}s handed out${g.closed ? ' · closed' : ''}</small></span>›</a>`).join('') || '<p class="muted">No giveaways yet.</p>'}
      <form class="panel" id="gvNew" style="gap:10px"><h2>New Giveaway</h2><div class="formgrid">
        <div class="field"><label for="gn-t">Name</label><input class="input" id="gn-t" value="${d.year} 50-Hour Club shirts" maxlength="120" required></div>
        <div class="field"><label for="gn-y">Year</label><input class="input" type="number" id="gn-y" value="${d.year}" min="2020" max="2100"></div>
        <div class="field"><label for="gn-h">Volunteer hours to qualify</label><input class="input" type="number" id="gn-h" value="50" min="0" step="0.25"></div>
        <div class="field"><label for="gn-i">Item</label><input class="input" id="gn-i" value="Shirt" maxlength="60"></div></div>
        <div><button class="btn red" type="submit">Create board</button></div></form></div>`;
    document.getElementById('gvNew').addEventListener('submit', async e => {
      e.preventDefault(); const v = id => document.getElementById(id).value;
      try { const r = await C().api('POST', '/giveaways', { title: v('gn-t'), year: Number(v('gn-y')), min_hours: Number(v('gn-h')), item: v('gn-i') }); C().go('#/admin/giveaways/' + r.id); } catch (err) { C().toast(err.message); }
    });
  }

  function stopPoll() { if (st.poll) { clearInterval(st.poll); st.poll = null; } }
  async function vBoard(id) {
    stopPoll();
    st.id = id; st.stockEdit = false; st.q = '';
    await paint(true);
    st.poll = setInterval(() => {
      if (location.hash !== '#/admin/giveaways/' + id) return stopPoll();
      if (document.hidden || st.drag || document.activeElement && document.activeElement.closest && document.activeElement.closest('#gvStock')) return;
      paint(false).catch(() => {});
    }, 6000);
  }

  async function paint(first) {
    const { get, esc, main } = C();
    const d = await get('/giveaways/' + st.id); st.d = d;
    const g = d.giveaway; const T = d.totals; const item = g.item.toLowerCase();
    const match = p => !st.q || p.name.toLowerCase().includes(st.q) || (p.department || '').toLowerCase().includes(st.q);
    const card = p => `<div class="gvcard${p.given ? ' given' : ''}" draggable="${!g.closed && !p.given}" data-emp="${p.id}" ${match(p) ? '' : 'hidden'}>
        <b>${esc(p.name)}${p.cc ? ' <span class="pill">Culture Committee</span>' : ''}</b><small class="muted">${esc([p.department, p.market].filter(Boolean).join(' · '))} · ${p.hours} h${p.profile_size ? ' · profile ' + esc(p.profile_size) : ''}</small>
        <span class="gvrow">${p.given ? `<span class="pill ok">Handed out ${C().fmtDate(p.given_on, { month: 'short', day: 'numeric' })}</span>${g.closed ? '' : `<button class="btn sm ghost" type="button" data-gvgive="${p.id}|0">Undo</button>`}`
          : g.closed ? '' : `<select class="input" data-gvsize="${p.id}" aria-label="Size for ${esc(p.name)}"><option value="">Not sorted</option><option value="__has" ${p.has_shirt ? 'selected' : ''}>Already has a shirt</option>${d.sizes.map(s => `<option value="${esc(s.size)}" ${p.size === s.size && !p.has_shirt ? 'selected' : ''} ${p.size !== s.size && s.left <= 0 ? 'disabled' : ''}>${esc(s.size)}${p.size !== s.size && s.left <= 0 ? ' (out)' : ''}</option>`).join('')}</select>${p.size ? `<button class="btn sm red" type="button" data-gvgive="${p.id}|1">Handed out</button>` : ''}`}</span></div>`;
    const col = (key, label, list, s) => `<div class="gvcol${s && s.left <= 0 ? ' out' : ''}" data-drop="${esc(key)}"><div class="gvhead"><b>${esc(label)}</b>${s ? `<span class="gvleft ${s.left <= 0 ? 'zero' : s.left <= 3 ? 'low' : ''}">${s.left} left</span>` : `<span class="gvleft">${list.length}</span>`}</div>
        ${s ? `<small class="muted">${s.onHand} on hand · ${s.assigned} of ${s.qty} spoken for · ${s.given} handed out</small><div class="ccmeter" style="height:6px"><i style="width:${s.qty ? Math.min(100, s.assigned / s.qty * 100) : 0}%;background:${s.left <= 0 ? 'var(--red)' : 'var(--navy)'}"></i></div>` : (key === '__has' ? '<small class="muted">Culture Committee members land here. No shirt to order.</small>' : '<small class="muted">Drag each person to their size</small>')}
        <div class="gvlist">${list.map(card).join('') || '<small class="muted gvempty">Drop here</small>'}</div></div>`;
    const unsorted = d.people.filter(p => !p.size && !p.has_shirt);
    const hasOne = d.people.filter(p => p.has_shirt);
    const sizesShown = d.sizes.filter(s => s.qty > 0 || d.people.some(p => p.size === s.size));
    const stockForm = `<div class="panel" id="gvStock" style="gap:10px"><h2>${esc(g.item)} Stock by Size</h2><small class="muted">Enter the total for this giveaway. Handing a shirt out lowers "on hand" automatically.</small><div style="display:flex;flex-wrap:wrap;gap:8px">${d.sizes.map(s => `<label class="field" style="width:104px"><small>${esc(s.size)}</small><input class="input" type="number" min="${s.assigned}" value="${s.qty}" data-stock="${esc(s.size)}"></label>`).join('')}</div>
      <div style="display:flex;gap:6px"><button class="btn sm red" type="button" data-gvsave>Save stock</button><button class="btn sm ghost" type="button" data-gvstock>Cancel</button></div><small class="muted">A size can't go below the number of people already in it.</small></div>`;
    const html = `<a class="back" href="#/admin/giveaways">${C().I.left}Giveaways</a>
      <div style="display:flex;flex-wrap:wrap;gap:10px;align-items:center"><h1 style="flex:1;margin:0">${esc(g.title)}</h1>${g.closed ? '<span class="pill">Closed</span>' : ''}</div>
      <p class="muted" style="margin:4px 0 12px">Only admins and the Culture Committee see sizes here. Employees see just the names on the <a href="#/club">50-Hour Club</a> page. Everyone with ${g.min_hours}+ approved volunteer hours in ${g.year} qualifies and shows up here automatically, even after the board is set up. Updates live.</p>
      <div class="kpis"><div class="kpi"><span>Qualify</span><b>${T.qualified}</b><small>${g.min_hours}+ hours in ${g.year}</small></div><div class="kpi"><span>Already have one</span><b>${T.hasShirt}</b><small>Culture Committee or marked</small></div><div class="kpi"><span>Need a ${esc(item)}</span><b>${T.need}</b><small>${T.sorted} sized · ${T.need - T.sorted} not sorted</small></div><div class="kpi"><span>Handed out</span><b>${T.given}</b><small>${T.sorted - T.given} still to hand out</small></div><div class="kpi"><span>On hand</span><b>${T.onHand}</b><small>${T.left} not spoken for</small></div><div class="kpi"><span>Short</span><b style="${T.short ? 'color:var(--red)' : ''}">${T.short}</b><small>${T.short ? 'order more' : 'enough on hand'}</small></div></div>
      ${T.short ? `<div class="note">${T.need - T.sorted} people still need a ${esc(item)} and only ${T.left} are left. Order at least ${T.short} more.</div>` : ''}
      <div style="display:flex;flex-wrap:wrap;gap:8px;align-items:center;margin:12px 0"><input class="input" id="gvQ" placeholder="Find a name or department" value="${esc(st.q)}" style="max-width:280px">
        <span style="flex:1"></span>${g.closed ? '' : `<button class="btn sm ghost" type="button" data-gvstock>Set stock</button><button class="btn sm ghost" type="button" data-gvauto>Sort by profile size</button>`}<button class="btn sm ghost" type="button" data-gvcsv>Download list (CSV)</button><button class="btn sm ghost" type="button" data-gvclose="${g.closed ? 0 : 1}">${g.closed ? 'Reopen' : 'Close giveaway'}</button></div>
      ${st.stockEdit ? stockForm : ''}
      ${!T.stock && !st.stockEdit ? `<div class="note">Start by setting how many ${item}s you have in each size.</div>` : ''}
      <div class="gvboard">${col('', 'Not sorted', unsorted, null)}${col('__has', 'Already has a shirt', hasOne, null)}${sizesShown.map(s => col(s.size, s.size, d.people.filter(p => p.size === s.size), s)).join('')}</div>`;
    const sx = window.scrollX, sy = window.scrollY;
    const board = main.querySelector('.gvboard'); const bx = board ? board.scrollLeft : 0;
    main.innerHTML = `<div id="gvB">${html}</div>`;
    if (!first) { window.scrollTo(sx, sy); const nb = main.querySelector('.gvboard'); if (nb) nb.scrollLeft = bx; }
    wire();
  }

  function wire() {
    const { api, toast, download, ask } = C();
    const P = document.getElementById('gvB'); if (!P) return;
    const move = async (emp, size) => { try { await api('PUT', `/giveaways/${st.id}/people/${emp}`, { size: size || null }); } catch (e) { toast(e.message); } paint(false); };
    P.addEventListener('input', e => { if (e.target.id === 'gvQ') { st.q = e.target.value.trim().toLowerCase(); P.querySelectorAll('.gvcard').forEach(c => { const p = st.d.people.find(x => x.id === Number(c.dataset.emp)); c.hidden = !!st.q && !(p.name.toLowerCase().includes(st.q) || (p.department || '').toLowerCase().includes(st.q)); }); } });
    P.addEventListener('change', e => { const s = e.target.closest('[data-gvsize]'); if (s) move(Number(s.dataset.gvsize), s.value); });
    P.addEventListener('click', async e => {
      const b = e.target.closest('button'); if (!b) return; const ds = b.dataset;
      if (ds.gvstock !== undefined) { st.stockEdit = !st.stockEdit; return paint(false); }
      if (ds.gvsave !== undefined) {
        const stock = {}; P.querySelectorAll('[data-stock]').forEach(i => { stock[i.dataset.stock] = Number(i.value || 0); });
        try { await api('PUT', `/giveaways/${st.id}/stock`, { stock }); st.stockEdit = false; toast('Stock saved.'); } catch (err) { return toast(err.message); }
        return paint(false);
      }
      if (ds.gvauto !== undefined) { try { const r = await api('POST', `/giveaways/${st.id}/auto-sort`); toast(`Sorted ${r.placed}.${r.skipped ? ` ${r.skipped} skipped (size out).` : ''}${r.noSize ? ` ${r.noSize} have no size on their profile.` : ''}`); } catch (err) { toast(err.message); } return paint(false); }
      if (ds.gvgive) { const [emp, on] = ds.gvgive.split('|'); try { await api('PUT', `/giveaways/${st.id}/people/${emp}`, { given: on === '1' }); } catch (err) { toast(err.message); } return paint(false); }
      if (ds.gvcsv !== undefined) return download(`/giveaways/${st.id}/export.csv`, `giveaway-${st.id}.csv`);
      if (ds.gvclose) { if (ds.gvclose === '1' && !(await ask('Close this giveaway? The board stays readable; no more changes until you reopen it.', { yes: 'Close', danger: false }))) return; await api('PUT', `/giveaways/${st.id}`, { closed: ds.gvclose === '1' }).catch(err => toast(err.message)); return paint(false); }
    });
    // Drag and drop between buckets (desktop and tablets).
    P.addEventListener('dragstart', e => { const c = e.target.closest('.gvcard'); if (!c) return; st.drag = Number(c.dataset.emp); e.dataTransfer.setData('text/plain', c.dataset.emp); e.dataTransfer.effectAllowed = 'move'; c.classList.add('dragging'); });
    P.addEventListener('dragend', e => { st.drag = null; const c = e.target.closest('.gvcard'); if (c) c.classList.remove('dragging'); P.querySelectorAll('.gvcol.over').forEach(x => x.classList.remove('over')); });
    P.addEventListener('dragover', e => { const col = e.target.closest('.gvcol'); if (!col || st.drag === null) return; if (col.classList.contains('out') && col.dataset.drop) return; e.preventDefault(); P.querySelectorAll('.gvcol.over').forEach(x => x !== col && x.classList.remove('over')); col.classList.add('over'); });
    P.addEventListener('drop', e => { const col = e.target.closest('.gvcol'); if (!col || st.drag === null) return; e.preventDefault(); const emp = st.drag; st.drag = null; col.classList.remove('over'); const p = st.d.people.find(x => x.id === emp); if ((p.has_shirt ? '__has' : p.size || '') === col.dataset.drop) return; move(emp, col.dataset.drop); });
  }

  // Employee page: the 50-Hour Club wall of fame (Eddie, Dec 15 2026). Each person is recognized once a year, with the
  // year they made it, and stays on the wall for good. Names, market and the day they made it (no hours, no sizes).
  async function vClub(yr) {
    const { get, esc, main, band } = C();
    stopPoll();
    const d = await get('/club/wall');
    const yrs = d.years.map(y => y.year);
    const pick = yr === 'all' ? 'all' : yrs.includes(Number(yr)) ? Number(yr) : (yrs[0] || d.year);
    const since = d.allTime.length ? Math.min(...d.allTime.map(x => x.since)) : null;
    const chip = (v, l) => `<a class="xchip${String(pick) === String(v) ? ' n' : ''}" style="text-decoration:none" href="#/club/${v}" aria-current="${String(pick) === String(v)}">${l}</a>`;
    const Y = d.years.find(y => y.year === pick);
    // Each person sits under the first year they made it; a gold ★ year beside the name for each later year (Eddie, Dec 15 2026).
    const plate = (name, line, badge, later) => `<div class="clubplate">${badge ? `<span class="x">${badge}</span>` : ''}<span class="cnm"><b>${esc(name)}</b>${(later || []).map(y => `<i class="cbd" title="Made the club again in ${y}">★ ${y}</i>`).join('')}</span><small>${line}</small></div>`;
    const grid = pick === 'all'
      ? d.allTime.map(p => plate(p.name, p.years.map(y => `<i class="cyr">${y}</i>`).join(' '), p.years.length > 1 ? `${p.years.length} years` : '')).join('')
      : (Y ? Y.members.map(m => plate(m.name, `${esc(m.market || '')}${m.joined_on ? ' · made it ' + C().fmtDate(m.joined_on, { month: 'short', day: 'numeric' }) : ''}`, '', m.badges)).join('') : '');
    main.innerHTML = `<a class="back" href="#/leaders">${C().I.left}Leaderboard</a>`
      + band(`<h1>The 50-Hour Club</h1><p>Give ${d.min_hours} volunteer hours in a year and your name goes on the wall with the year you made it. It stays here for good.</p>`)
      + `<section class="xsec">${d.me.includes(d.year) ? `<div class="note ok"><b>You made it in ${d.year}!</b> The Culture Committee will get your shirt to you.</div>` : d.me.length ? `<div class="note ok">You're on the wall for ${d.me.join(', ')}. Thank you!</div>` : ''}
      <div style="display:flex;flex-wrap:wrap;gap:8px;align-items:center;margin:4px 0 12px">${yrs.map(y => chip(y, y)).join('')}${yrs.length > 1 ? chip('all', 'All years') : ''}<span style="flex:1"></span>
        <a class="btn sm ghost" href="/stage?show=club" target="_blank" rel="noopener">Show on a TV</a></div>
      <div class="panel"><h2>${pick === 'all' ? `${d.total} ${d.total === 1 ? 'Member' : 'Members'}${since ? ' Since ' + since : ''}` : `${Y ? Y.members.length : 0} New ${Y && Y.members.length === 1 ? 'Member' : 'Members'} in ${pick}`}</h2>
        ${pick !== 'all' ? `<small class="muted" style="margin-top:-6px">Everyone is listed under the year they first made it. A gold ★ year beside a name means they made it again that year.${Y && Y.returning ? ` ${Y.returning} returning ${Y.returning === 1 ? 'member' : 'members'} made it again in ${pick}.` : ''}</small>` : ''}
        ${grid ? `<div class="clubgrid">${grid}</div>` : `<p class="muted">No one yet${pick === d.year ? ' this year. Be the first!' : '.'}</p>`}</div></section>`;
  }
  // A link to the club on the Leaderboard page.
  function after(hash) {
    if (hash !== '#/leaders' && hash !== '#/leaders/') return;
    const m = C().main; if (!m || m.querySelector('#gvClubLink')) return;
    const a = document.createElement('a');
    a.id = 'gvClubLink'; a.className = 'row'; a.href = '#/club'; a.style.cssText = 'text-decoration:none;color:inherit;margin:0 0 12px';
    a.innerHTML = '<span class="grow"><b>50-Hour Club</b><br><small class="muted">See who has made it this year</small></span>›';
    const h1 = m.querySelector('h1'); if (h1) h1.after(a); else m.prepend(a);
  }

  window.CC_MODS.push({
    name: 'giveaways',
    after,
    routes: [[/^#\/club$/, () => vClub()], [/^#\/club\/(all|\d{4})$/, y => vClub(y)], [/^#\/admin\/giveaways$/, vList], [/^#\/admin\/giveaways\/(\d+)$/, id => vBoard(Number(id))]],
    tools: () => [['giveaways.manage', '#/admin/giveaways', 'shirt', 'Giveaways (50-Hour Club Shirts)']]
  });
})();
