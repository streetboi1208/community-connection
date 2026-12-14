/* Culture Committee hub: Year planner. A shared board: 12 months, with ideas in a side list to drag onto them.
   Each month warns when it looks overloaded, stacks days back to back, or lands on a bank holiday or weekend.
   Phones: tap a day to open it and pick its month. Officers send the final plan to the employee calendar.
   The server enforces every rule. */
(function () {
  const C = () => window.CC;
  const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  const COLOR = { culture: '#cc0000', impact: '#1b2a5c', otc: '#d9822b', family: '#2e8b57', night: '#7a5ea8', btb: '#8a94a6' };
  const st = { year: null, d: null, filt: 'all', busy: false, timer: null };
  const ord = d => Number(d.slice(5, 7));
  const dow = d => new Date(d + 'T12:00:00Z').getUTCDay();
  const fmt = d => C().fmtDate(d, { weekday: 'short', month: 'numeric', day: 'numeric' });
  const CSS = `.cpwrap{display:grid;grid-template-columns:300px minmax(0,1fr);gap:16px;margin-top:12px}
    @media(max-width:860px){.cpwrap{grid-template-columns:minmax(0,1fr)}.cpside{position:static!important;max-height:none!important}}
    .cpside{position:sticky;top:12px;align-self:start;max-height:calc(100vh - 24px);overflow:auto}
    .cppool{display:flex;flex-direction:column;gap:6px;min-height:60px;padding:4px;border-radius:10px;border:2px dashed transparent}
    .cpmonths{display:grid;grid-template-columns:repeat(auto-fill,minmax(250px,1fr));gap:12px}
    .cpm{background:#fff;border:2px solid var(--xline,#dfe2e8);border-radius:14px;padding:12px;display:flex;flex-direction:column;gap:8px;min-height:170px}
    .cpm.over,.cppool.over{border-color:var(--red);background:#fff5f5}
    .cpm h3{font-size:1.4rem;margin:0}
    .cpmh{display:flex;justify-content:space-between;align-items:baseline;gap:8px}
    .cpload{height:8px;border-radius:99px;background:#eef0f3;overflow:hidden}.cpload i{display:block;height:100%;border-radius:99px}
    .cpchip{display:grid;grid-template-columns:6px minmax(0,1fr) auto;gap:8px;align-items:center;background:#fff;border:1px solid var(--xline,#dfe2e8);border-radius:10px;padding:7px 9px 7px 0;cursor:grab;text-align:left;width:100%;min-height:44px;overflow:hidden;font:inherit;color:inherit}
    .cpchip .k{align-self:stretch;border-radius:0 3px 3px 0}
    .cpchip b{display:block;font-size:.88rem;line-height:1.25}.cpchip small{display:block;color:var(--xmut,#5d6372);font-size:.75rem;line-height:1.3}
    .cpchip .d{font:600 .8rem var(--display,sans-serif);color:var(--xmut,#5d6372);white-space:nowrap}
    .cpchip.warn .d{color:var(--red)}
    .cpmsg{font-size:.78rem;line-height:1.35;padding:4px 8px;border-radius:7px;background:#fff1f1;color:#8a0d0d}.cpmsg.i{background:#f3f4f6;color:#5d6372}
    .cpdrop{font-size:.8rem;color:#5d6372;text-align:center;padding:10px;border:1.5px dashed #d5d9e0;border-radius:10px}
    .cpyr{display:flex;gap:4px;margin:8px 0 2px}.cpyr div{flex:1;height:10px;border-radius:3px}
    .cpdlg{border:0;border-radius:16px;padding:0;width:min(520px,94vw)}.cpdlg::backdrop{background:#0b1230aa}
    .cpdlg .hd{background:var(--navy);color:#fff;padding:14px 18px}.cpdlg .hd h2{color:#fff;margin:0}
    .cpdlg .bd{padding:16px 18px;display:flex;flex-direction:column;gap:10px}.cpdlg .ft{display:flex;flex-wrap:wrap;gap:8px;justify-content:flex-end;padding:0 18px 16px}`;

  function styleOnce() { if (!document.getElementById('cpcss')) { const s = document.createElement('style'); s.id = 'cpcss'; s.textContent = CSS; document.head.appendChild(s); } }
  const hol = () => Object.fromEntries((st.d.holidays || []).map(h => [h.date, h.name]));
  function dateFlag(it) {
    if (!it.date) return it.month ? 'Needs a date' : '';
    if (it.month && ord(it.date) !== it.month) return `Date is in ${MONTHS[ord(it.date) - 1]}. Pick a ${MONTHS[it.month - 1]} date.`;
    const H = hol(); if (H[it.date]) return 'Bank closed: ' + H[it.date];
    const w = dow(it.date);
    if ((w === 0 || w === 6) && ['culture', 'impact', 'btb'].includes(it.kind)) return 'Falls on a weekend';
    return '';
  }
  function chip(it) {
    const { esc } = C(); const K = st.d.kinds[it.kind]; const f = dateFlag(it);
    const ok = it.date && (!it.month || ord(it.date) === it.month);
    return `<button type="button" class="cpchip${f ? ' warn' : ''}" draggable="true" data-pid="${it.id}" aria-label="${esc(it.name)}, ${esc(K.label)}. Open to edit or move.">
      <span class="k" style="background:${COLOR[it.kind]}"></span><span><b>${esc(it.name)}</b><small>${esc(K.label)}${it.event_id ? ' · on the calendar' : ''}${f ? ' · ' + esc(f) : ''}</small></span>
      <span class="d">${ok ? fmt(it.date) : it.month ? 'Date?' : ''}</span></button>`;
  }
  function analyze(m) {
    const K = st.d.kinds; const list = st.d.items.filter(i => i.month === m);
    const staff = list.filter(i => K[i.kind].staff); const score = list.reduce((s, i) => s + K[i.kind].w, 0);
    const msgs = []; const info = [];
    if (score >= 8) msgs.push(`Overloaded: ${staff.length} things for employees this month. Move one or two.`);
    else if (score >= 6) msgs.push(`Getting heavy: ${staff.length} things for employees.`);
    const big = list.filter(i => i.kind === 'otc' || i.kind === 'family');
    if (big.length > 1) msgs.push(`${big.length} family events in one month. Spread them out.`);
    const dated = staff.filter(i => i.date && ord(i.date) === m).sort((a, b) => a.date.localeCompare(b.date));
    for (let i = 1; i < dated.length; i++) {
      const gap = (Date.parse(dated[i].date) - Date.parse(dated[i - 1].date)) / 864e5;
      if (gap === 0) msgs.push(`Same day: ${dated[i - 1].name} and ${dated[i].name}.`);
      else if (gap <= 2) msgs.push(`Back to back: ${dated[i - 1].name} and ${dated[i].name}.`);
    }
    list.forEach(i => { const f = dateFlag(i); if (f.startsWith('Bank')) msgs.push(`${i.name}: ${f}.`); });
    if (!staff.length) info.push('Quiet month. Room for a culture day.');
    return { list, score, msgs, info, staff: staff.length };
  }
  const lvl = s => (s >= 8 ? ['#cc0000', 'Overloaded'] : s >= 6 ? ['#e08a00', 'Heavy'] : s >= 2 ? ['#2e8b57', 'Balanced'] : s > 0 ? ['#8a94a6', 'Light'] : ['#c5cad3', 'Empty']);

  async function load() { st.d = await C().get('/cc/plan/' + st.year); }
  async function vPlan(y) {
    const { main, esc } = C();
    styleOnce();
    const T = C().S.meta.today; const cy = Number(T.slice(0, 4));
    st.year = y || st.year || (Number(T.slice(5, 7)) >= 9 ? cy + 1 : cy);
    try { await load(); } catch (e) { main.innerHTML = (window.CC_CCHEAD ? window.CC_CCHEAD('plan', '') : '<h1>Year Planner</h1>') + `<p class="muted">${esc(e.message)}</p>`; return; }
    draw();
    clearInterval(st.timer);
    // Others may be moving things too: refresh every 30 seconds while this page is open and you're not mid-edit.
    st.timer = setInterval(async () => {
      if (!document.getElementById('cpP')) return clearInterval(st.timer);
      if (st.busy || document.hidden || document.querySelector('.cpdlg[open]')) return;
      try { await load(); draw(); } catch { /* keep the board as is */ }
    }, 30000);
  }
  function draw() {
    const { main, esc } = C(); const d = st.d; const T = C().S.meta.today; const cy = Number(T.slice(0, 4));
    const pool = d.items.filter(i => !i.month && (st.filt === 'all' || (st.filt === 'idea' ? i.idea : i.kind === st.filt)));
    const groups = [['To place', pool.filter(i => !i.idea)], ['New ideas', pool.filter(i => i.idea)]];
    const filters = [['all', 'All'], ['idea', 'New ideas'], ...Object.entries(d.kinds).map(([k, v]) => [k, v.label])];
    let tot = 0, over = 0;
    const months = MONTHS.map((n, i) => {
      const m = i + 1; const a = analyze(m); const [c, lb] = lvl(a.score); tot += a.staff; if (a.score >= 8) over++;
      const hl = d.holidays.filter(h => ord(h.date) === m).map(h => `${fmt(h.date)} ${h.name}`).join(' · ');
      return `<div class="cpm" data-m="${m}"><div class="cpmh"><h3>${n}</h3><small style="font-weight:700;color:${c};text-align:right">${a.staff ? `${lb} · ${a.staff}` : lb}</small></div>
        <div class="cpload" aria-hidden="true"><i style="width:${Math.min(100, a.score / 9 * 100)}%;background:${c}"></i></div>
        ${hl ? `<small class="muted">Bank closed: ${esc(hl)}</small>` : ''}
        ${a.msgs.map(t => `<div class="cpmsg">${esc(t)}</div>`).join('')}${a.info.map(t => `<div class="cpmsg i">${esc(t)}</div>`).join('')}
        ${a.list.sort((x, y) => (x.date || '9').localeCompare(y.date || '9')).map(chip).join('') || '<div class="cpdrop">Drop a day here</div>'}</div>`;
    }).join('');
    const yrs = [cy, cy + 1, ...(st.year < cy ? [st.year] : [])].sort();
    main.innerHTML = (window.CC_CCHEAD ? window.CC_CCHEAD('plan', 'Plan the whole year together. Drag ideas onto months; each month tells you when it gets crowded.') : `<h1>Year Planner</h1>`)
      + `<div id="cpP"><div style="display:flex;flex-wrap:wrap;gap:8px;align-items:center;margin-top:12px">
          <div role="group" aria-label="Year" style="display:flex;gap:6px">${yrs.map(v => `<button class="chip" type="button" data-cpy="${v}" aria-pressed="${v === st.year}">${v}</button>`).join('')}</div>
          <span style="flex:1"></span>
          <button class="btn sm ghost" type="button" data-cpa="add">+ Add an idea</button>
          ${d.canRun && d.items.length ? '<button class="btn sm red" type="button" data-cpa="publish">Send to the employee calendar</button>' : ''}</div>
        <div class="cpyr" aria-hidden="true">${MONTHS.map((n, i) => `<div title="${n}" style="background:${lvl(analyze(i + 1).score)[0]}"></div>`).join('')}</div>
        <small class="muted">${tot} days and events for employees placed · ${d.items.filter(i => !i.month).length} ideas waiting · ${over ? over + ' overloaded month' + (over > 1 ? 's' : '') : 'no overloaded months'}</small>
        ${!d.items.length ? `<div class="panel" style="margin-top:12px;gap:8px"><h2>Nothing Planned for ${st.year} Yet</h2><p class="muted" style="margin:0">Add ideas one at a time${d.starter ? ', or load the starter list: last year\'s culture days and community impact days on their new dates, plus new ideas to consider' : ''}.</p>${d.starter ? '<div><button class="btn red" type="button" data-cpa="starter">Load the starter list</button></div>' : ''}</div>` : ''}
        <div class="cpwrap"><div class="panel cpside" style="gap:8px"><h2>Ideas</h2>
          <div style="display:flex;flex-wrap:wrap;gap:6px">${filters.map(([k, l]) => `<button class="chip" type="button" data-cpf="${k}" aria-pressed="${st.filt === k}" style="font-size:.78rem;padding:4px 10px">${esc(l)}</button>`).join('')}</div>
          <div class="cppool" data-m="0">${groups.map(([t, l]) => (l.length ? `<small class="muted" style="font-weight:700;margin-top:6px">${t} (${l.length})</small>` + l.map(chip).join('') : '')).join('') || `<div class="cpdrop">${d.items.length ? 'Everything is placed. Drag a day back here to take it off the plan.' : 'Ideas you add show here.'}</div>`}</div></div>
          <div class="cpmonths">${months}</div></div>
        <p class="xnote">Everyone on the committee sees the same board and can move things; it refreshes every 30 seconds. Nothing reaches employees until an officer sends it to the calendar. Culture Night and Beyond the Bank stay on the committee's board only.</p></div>`;
    wire();
  }

  async function save(id, body, quiet) {
    st.busy = true;
    try { await C().api('PUT', '/cc/plan/items/' + id, body); if (!quiet) C().toast('Saved.'); } catch (e) { C().toast(e.message); }
    try { await load(); } catch { /* keep */ }
    st.busy = false; draw();
  }
  async function move(id, m) {
    const it = st.d.items.find(i => String(i.id) === String(id)); if (!it || it.month === m) return;
    it.month = m; draw();  // show it right away
    if (m && it.date && ord(it.date) !== m) C().toast(`${it.name} moved. Pick a ${MONTHS[m - 1]} date.`);
    await save(it.id, { month: m }, true);
  }

  function editor(it) {
    const { esc } = C(); const d = st.d;
    const dl = document.createElement('dialog'); dl.className = 'cpdlg';
    const canDel = it && (d.canRun || it.created_by === d.me);
    dl.innerHTML = `<form method="dialog"><div class="hd"><h2>${it ? 'Edit' : 'Add an idea'}</h2></div><div class="bd">
      <div class="field"><label for="cp-n">Name</label><input class="input" id="cp-n" maxlength="120" required value="${esc(it ? it.name : '')}"></div>
      <div class="formgrid"><div class="field"><label for="cp-k">Kind</label><select class="input" id="cp-k">${Object.entries(d.kinds).map(([k, v]) => `<option value="${k}" ${(it ? it.kind : 'culture') === k ? 'selected' : ''}>${esc(v.label)}</option>`).join('')}</select></div>
        <div class="field"><label for="cp-d">Date</label><input class="input" type="date" id="cp-d" min="${st.year}-01-01" max="${st.year}-12-31" value="${it && it.date ? it.date : ''}"></div></div>
      <div class="field"><label for="cp-m">Month</label><select class="input" id="cp-m"><option value="0">Not placed (ideas list)</option>${MONTHS.map((n, i) => `<option value="${i + 1}" ${it && it.month === i + 1 ? 'selected' : ''}>${n}</option>`).join('')}</select></div>
      <div class="field"><label for="cp-b">What it is and how to join in</label><textarea class="input" id="cp-b" rows="2" maxlength="600">${esc(it ? it.blurb || '' : '')}</textarea></div>
      <div class="field"><label for="cp-t">Notes for the committee</label><textarea class="input" id="cp-t" rows="2" maxlength="600">${esc(it ? it.note || '' : '')}</textarea></div>
      ${it && it.updated_by_name ? `<small class="muted">Last changed by ${esc(it.updated_by_name)}</small>` : ''}</div>
      <div class="ft">${canDel ? '<button class="btn sm ghost" type="button" data-x="del">Delete</button>' : ''}<button class="btn sm ghost" value="cancel" formnovalidate>Cancel</button><button class="btn sm red" value="save">Save</button></div></form>`;
    document.body.appendChild(dl);
    const v = s => dl.querySelector(s).value;
    dl.querySelector('#cp-d').addEventListener('change', () => { const x = v('#cp-d'); if (x) dl.querySelector('#cp-m').value = ord(x); });
    dl.addEventListener('close', () => dl.remove());
    dl.querySelector('form').addEventListener('submit', async e => {
      if (!e.submitter || e.submitter.value !== 'save') return;
      const body = { name: v('#cp-n').trim(), kind: v('#cp-k'), date: v('#cp-d') || null, month: Number(v('#cp-m')), blurb: v('#cp-b').trim(), note: v('#cp-t').trim() };
      if (!body.name) { e.preventDefault(); return; }
      if (it) return save(it.id, body);
      try { await C().api('POST', `/cc/plan/${st.year}/items`, body); C().toast('Idea added.'); await load(); draw(); } catch (err) { C().toast(err.message); }
    });
    const del = dl.querySelector('[data-x="del"]');
    if (del) del.addEventListener('click', async () => {
      if (!(await C().ask(`Delete "${it.name}" from the plan?`, { yes: 'Delete' }))) return;
      dl.close();
      try { await C().api('DELETE', '/cc/plan/items/' + it.id); C().toast('Deleted.'); await load(); draw(); } catch (err) { C().toast(err.message); }
    });
    dl.showModal();
  }

  async function publish() {
    const { api, ask, toast, esc } = C();
    let p; try { p = await api('POST', `/cc/plan/${st.year}/publish`, { preview: true }); } catch (e) { return toast(e.message); }
    if (!p.preview.length) return toast('Nothing to send yet. Place days on a month and give each one a date.');
    const add = p.preview.filter(x => !x.update).length; const upd = p.preview.length - add;
    if (!(await ask(`Send ${p.preview.length} day${p.preview.length > 1 ? 's' : ''} to the employee calendar? ${add} new${upd ? `, ${upd} updated` : ''}. Employees will see each one on Home ahead of time.`, { yes: 'Send', danger: false }))) return;
    try { const r = await api('POST', `/cc/plan/${st.year}/publish`, {}); toast(`On the calendar: ${r.added} added, ${r.updated} updated.`); await load(); draw(); } catch (e) { toast(esc(e.message)); }
  }

  function wire() {
    const P = document.getElementById('cpP'); if (!P) return;
    P.addEventListener('dragstart', e => { const c = e.target.closest('.cpchip'); if (!c) return; st.busy = true; e.dataTransfer.setData('text/plain', c.dataset.pid); e.dataTransfer.effectAllowed = 'move'; });
    const zone = e => e.target.closest('.cpm,.cppool');
    P.addEventListener('dragover', e => { const z = zone(e); if (!z) return; e.preventDefault(); P.querySelectorAll('.over').forEach(x => x !== z && x.classList.remove('over')); z.classList.add('over'); });
    P.addEventListener('dragleave', e => { const z = zone(e); if (z && !z.contains(e.relatedTarget)) z.classList.remove('over'); });
    P.addEventListener('drop', e => { const z = zone(e); if (!z) return; e.preventDefault(); z.classList.remove('over'); st.busy = false; move(e.dataTransfer.getData('text/plain'), Number(z.dataset.m)); });
    P.addEventListener('dragend', () => { st.busy = false; P.querySelectorAll('.over').forEach(x => x.classList.remove('over')); });
    P.addEventListener('click', async e => {
      const y = e.target.closest('[data-cpy]'); if (y) return vPlan(Number(y.dataset.cpy));
      const f = e.target.closest('[data-cpf]'); if (f) { st.filt = f.dataset.cpf; return draw(); }
      const c = e.target.closest('.cpchip'); if (c) return editor(st.d.items.find(i => String(i.id) === c.dataset.pid));
      const a = e.target.closest('[data-cpa]'); if (!a) return;
      if (a.dataset.cpa === 'add') return editor(null);
      if (a.dataset.cpa === 'publish') return publish();
      if (a.dataset.cpa === 'starter') { try { const r = await C().api('POST', `/cc/plan/${st.year}/starter`, {}); C().toast(`Loaded ${r.added} days and ideas.`); await load(); draw(); } catch (err) { C().toast(err.message); } }
    });
  }

  window.CC_MODS.push({
    name: 'ccplan',
    routes: [[/^#\/cc\/plan$/, () => vPlan()]],
    ccTabs: () => (C().can('ccdays.view') ? [['plan', '#/cc/plan', 'Year planner', 4]] : [])
  });
})();
