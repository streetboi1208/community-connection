/* Raffles with a live drawing: admin Raffle page (drum, winners, entries, up next, history) and New raffle form,
   plus the employee raffle card on Home and the Raffle page. Same screens and words as the preview (mockup v89). */
(function () {
  const C = () => window.CC;
  const RRULES = [['hour', '1 entry per volunteer hour', 'Logged hours in the entry period, including approved self-logged time'],
    ['event', '1 entry per event attended', 'Each opportunity or CNB event they check in to'],
    ['training', '1 entry per training completed', 'Product of the Month lessons and quizzes'],
    ['flat', '1 entry per person', 'Everyone eligible gets one entry, no matter how much they did'],
    ['games', 'Game Day entries', 'Daily Five, scratch cards, 7-day streaks and monthly bingo on the Play page']];
  const EARN = { hour: 'Every volunteer hour you log during the raffle is one entry.', event: 'Every opportunity or CNB event you check in to during the raffle is one entry.',
    training: 'Every training you complete during the raffle is one entry.', flat: 'Everyone eligible gets one entry.',
    games: 'Earn entries on the Play page: 1 for each Daily Five you finish, 1 to 3 from each scratch card, 2 for every 7 days in a row, and 3 for a monthly bingo.' };
  const st = { drawing: false, drawName: '', open: null };
  const at = d => new Date(d).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
  const day = (d, y) => new Date(d).toLocaleDateString('en-US', { month: 'short', day: 'numeric', ...(y ? { year: 'numeric' } : {}) });

  // ================= employees =================
  function card(R, full) {
    const { esc, fmtDate } = C();
    return `<div class="panel"><div class="eyebrow">Raffle · ${esc(R.range)}</div><h2>${esc(R.title)}: ${esc(R.prize)}</h2>
      <p class="desc muted" style="font-size:.88rem">${EARN[R.rule] || ''}${R.prizes > 1 ? ` ${R.prizes} winners.` : ''} If you win, your other entries come out of the drawing.</p>
      ${R.note ? `<p class="muted" style="font-size:.88rem;white-space:pre-line;margin:0">${esc(R.note)}</p>` : ''}
      ${R.iWon ? '<div class="note ok"><b>You won!</b> The Culture Committee will be in touch about your prize.</div>'
        : R.eligible ? `<div class="note ok">You have <b>${R.myEntries} entr${R.myEntries === 1 ? 'y' : 'ies'}</b>.${R.draw ? ` Drawing is live on ${fmtDate(R.draw, { month: 'short', day: 'numeric' })}.` : ''}</div>`
          : `<div class="note">This raffle is for ${R.market_id ? esc(R.market) + ' employees' : 'other employees'}${R.no_committee ? ' (Culture Committee members sit this one out)' : ''}.</div>`}
      ${full && R.winners.length ? `<h3 style="margin:8px 0 0">Winners So Far</h3>${R.winners.map(w => `<div class="vol"><span class="avatar">${w.place}</span><span style="flex:1"><b>${esc(w.name)}</b><br><span class="muted" style="font-size:.78rem">${esc(w.market || '')}</span></span></div>`).join('')}` : ''}
</div>`;
  }
  async function vRaffleEmp() {
    const { get, band } = C();
    const r = await get('/raffle');
    C().main.innerHTML = band('<h1>Raffle</h1><p>Entries add up automatically as you volunteer and take part. No one enters by hand.</p>')
      + `<section class="xsec">${r.raffle ? card(r.raffle, true) : '<div class="empty">No raffle is running right now. You will see the next one here and on Home.</div>'}</section>`;
  }
  async function home() {
    const r = await C().get('/raffle');
    return r.raffle ? `<section class="xsec"><div class="xsh"><h2>Raffle</h2><a href="#/raffle">Details</a></div>${card(r.raffle, false)}</section>` : '';
  }

  // ================= admin: Raffle =================
  let data = null;
  async function vRaffle() {
    const { get, esc, I } = C();
    data = await get('/admin/raffles');
    const L = data.live;
    const R = L && L.raffle;
    const done = R && R.winners.length >= R.prizes;
    const rl = k => (RRULES.find(x => x[0] === k) || RRULES[0])[1];
    C().main.innerHTML = `<div id="rfA"><a class="back" href="#/admin">${I.left}Admin Desk</a>`
      + (R ? `<div style="display:flex;flex-wrap:wrap;gap:10px;align-items:flex-end"><div style="flex:1;min-width:0"><div class="eyebrow">Live drawing · ${esc(R.range)}</div><h1>${esc(R.title)}: ${esc(R.prize)}</h1></div><span class="pill">${R.winners.length} of ${R.prizes} prizes drawn</span><a class="btn sm" href="/stage?show=raffle" target="_blank" rel="noopener">Present on TV or Zoom</a><a class="btn red sm" href="#/admin/raffle/new">${I.plus.replace('<svg', '<svg width="16" height="16"')}New raffle</a></div>
      <div class="drum"><div class="sub">${st.drawing ? 'Drawing…' : R.winners.length ? 'Winner' : 'Ready to draw'}</div><div class="nm" aria-live="polite">${esc(st.drawName || '')}</div><div class="sub">${L.total} entries from ${L.entries.length} employees in the drum</div>
        <div style="margin-top:16px;display:flex;gap:10px;justify-content:center;flex-wrap:wrap"><button class="btn red" type="button" id="drawBtn" ${st.drawing || done || !L.total ? 'disabled' : ''}>${done ? 'All prizes drawn' : 'Draw winner ' + (R.winners.length + 1)}</button></div></div>
      <p class="muted" style="margin:10px 0 4px;font-size:.85rem">Showing the drawing on a TV or in a Zoom meeting? Open <b>Present on TV or Zoom</b> on that screen. You can draw there, or keep drawing here and the big screen spins and shows each winner a moment later.</p>
      <div class="detail">
        <div class="panel"><div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap"><h2 style="flex:1">Winners</h2>${R.winners.length ? `<button class="btn sm ghost" type="button" data-rafx="${R.id}">Export winners record</button>` : ''}</div>
          ${R.winners.length ? R.winners.map(w => `<div class="vol"><span class="avatar">${w.place}</span><span style="flex:1"><b>${esc(w.name)}</b><br><span class="muted" style="font-size:.78rem">${esc(w.department || 'No department')} · ${esc(w.market || '')} · drawn ${at(w.drawn_at)} by ${esc(w.drawn_by || '')}</span></span><span class="pill">${w.entries} of ${w.pool} entries</span></div>`).join('')
            + (done ? `<button class="btn red" type="button" id="rafClose">Close raffle and save the record</button>` : `<small class="muted">Each winner is saved to the record the moment they are drawn.</small>${R.winners.length ? ' <button class="btn sm ghost" type="button" id="rafClose">Close early and save the record</button>' : ''}`)
            + '<small class="muted">The record lists each winner, their department and market, when they were drawn and by whom, and their entries out of the total in the drum.</small>'
            : '<div class="muted">No winners yet. Each winner\'s remaining entries leave the drum, so no one wins twice.</div>'}</div>
        <div class="panel"><h2>Entries in the Drum</h2>${L.entries.map(e => `<div class="vol"><span style="flex:1">${esc(e.name)}</span><b style="font-variant-numeric:tabular-nums">${e.n}</b></div>`).join('') || '<div class="muted">No entries yet.</div>'}
          <small class="muted">${rl(R.rule).replace(/^1/, 'One')}, ${esc(R.range)}${R.market_id ? ', ' + esc(R.market) + ' only' : ''}${R.no_committee ? ', Culture Committee left out' : ''}. Former employees are left out.</small></div>
      </div>`
        : `<div style="display:flex;flex-wrap:wrap;gap:12px;align-items:center"><h1 style="flex:1">Raffle</h1><a class="btn red" href="#/admin/raffle/new">${I.plus.replace('<svg', '<svg width="18" height="18"')}New raffle</a></div>
      <div class="empty">${data.upcoming.length ? 'No raffle is live. Make one from Up next the live raffle.' : 'No raffle is running. Start one with New raffle.'}</div>`)
      + (data.upcoming.length ? `<div class="panel"><h2>Up Next</h2><div class="list">${data.upcoming.map(U => `<div class="row" style="flex-wrap:wrap;gap:10px"><div class="grow" style="min-width:200px"><b>${esc(U.title)}</b> · ${esc(U.prize)}<br><small class="muted">${esc(U.range)} · ${U.prizes} winner${U.prizes > 1 ? 's' : ''} · ${rl(U.rule)} · ${U.market_id ? esc(U.market) : 'all markets'}</small></div>
          <button class="btn sm" type="button" data-rlive="${U.id}" ${R ? 'disabled' : ''}>Make it the live raffle</button><button class="btn sm ghost" type="button" data-rdel="${U.id}">Remove</button></div>`).join('')}</div>${R ? '<small class="muted">Close the current raffle and save its record first. Then make the next one live.</small>' : ''}</div>` : '')
      + `<div class="panel"><h2>Raffle History</h2><small class="muted" style="margin-top:-6px">Every finished raffle's winners record is saved here permanently, so you can pull it again even if a download gets lost. Records can't be edited after the raffle closes.</small>
        <div class="list">${data.history.map(H => `<div class="row" style="flex-direction:column;align-items:stretch;gap:8px"><div style="display:flex;gap:10px;flex-wrap:wrap;align-items:center"><div class="grow" style="min-width:200px"><b>${esc(H.title)}</b> · ${esc(H.prize)}<br><small class="muted">${esc(H.range)} · ${H.winners.length} winner${H.winners.length === 1 ? '' : 's'} · ${H.total_entries} entries from ${H.total_people} employees · closed ${day(H.closed_at, true)} by ${esc(H.closed_by || '')}</small></div>
          <button class="btn sm ghost" type="button" data-rafhv="${H.id}" aria-expanded="${st.open === H.id}">${st.open === H.id ? 'Hide winners' : 'View winners'}</button><button class="btn sm" type="button" data-rafx="${H.id}">Export</button></div>
          ${st.open === H.id ? `<div class="tablewrap"><table style="min-width:560px"><thead><tr><th>#</th><th>Winner</th><th>Department · market</th><th>Drawn</th><th class="num">Entries</th><th class="num">Odds</th></tr></thead><tbody>${H.winners.map(w => `<tr><td>${w.place}</td><td><b>${esc(w.name)}</b></td><td>${esc(w.department || '')} · ${esc(w.market || '')}</td><td>${day(w.drawn_at, true)} ${at(w.drawn_at)} by ${esc(w.drawn_by || '')}</td><td class="num">${w.entries} of ${w.pool}</td><td class="num">${(w.entries / w.pool * 100).toFixed(1)}%</td></tr>`).join('')}</tbody></table></div>` : ''}</div>`).join('') || '<div class="muted">No closed raffles yet.</div>'}</div></div></div>`;
    wire();
  }
  function wire() {
    const { api, toast, ask, download } = C();
    const P = document.getElementById('rfA'); if (!P) return;
    P.addEventListener('click', async e => {
      const b = e.target.closest('button'); if (!b || b.disabled) return;
      if (b.id === 'drawBtn') return draw(b);
      if (b.id === 'rafClose') {
        if (!(await ask('Close this raffle and save the winners record? It can\'t be edited after that.', { yes: 'Close and save', danger: false }))) return;
        try { await api('POST', `/admin/raffles/${data.live.raffle.id}/close`); st.drawName = ''; toast('Closed and saved to Raffle history.'); vRaffle(); } catch (err) { toast(err.message); }
      }
      if (b.dataset.rafx) { const x = data.history.find(h => h.id === Number(b.dataset.rafx)) || data.live.raffle; download(`/admin/raffles/${b.dataset.rafx}/export`, `${x.title.replace(/\W+/g, '-').toLowerCase()}-winners.csv`); toast('Exported. The record also stays saved under Raffle history.'); }
      if (b.dataset.rafhv) { st.open = st.open === Number(b.dataset.rafhv) ? null : Number(b.dataset.rafhv); vRaffle(); }
      if (b.dataset.rlive) { try { await api('POST', `/admin/raffles/${b.dataset.rlive}/make-live`); st.drawName = ''; toast('It\'s the live raffle now. Employees see it on Home.'); vRaffle(); } catch (err) { toast(err.message); } }
      if (b.dataset.rdel) { if (!(await ask('Remove this raffle from Up next?', { yes: 'Remove' }))) return; try { await api('DELETE', '/admin/raffles/' + b.dataset.rdel); vRaffle(); } catch (err) { toast(err.message); } }
    });
  }
  // The server picks the winner; the names spin for a moment first (skipped with reduced motion).
  async function draw(btn) {
    const { api, toast } = C();
    const R = data.live.raffle;
    btn.disabled = true; st.drawing = true;
    let res;
    try { res = await api('POST', `/admin/raffles/${R.id}/draw`); } catch (err) { st.drawing = false; btn.disabled = false; return toast(err.message); }
    const names = res.names.length ? res.names : [res.winner.name];
    const nm = document.querySelector('.drum .nm'); const sub = document.querySelector('.drum .sub');
    if (sub) sub.textContent = 'Drawing…';
    const fin = () => { st.drawing = false; st.drawName = res.winner.name; vRaffle(); };
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) return fin();
    let i = 0;
    const t = setInterval(() => { if (nm) nm.textContent = names[i++ % names.length]; if (i > 24) { clearInterval(t); fin(); } }, 90);
  }

  // ---------- new raffle ----------
  let draft = null;
  async function vRNew() {
    const { esc, I, S, fmtDate, api } = C();
    const d = draft || (draft = { title: '', prize: '', prizes: 1, market_id: '', start: S.meta.today, end: '', draw: '', rule: 'hour', no_committee: false, note: '' });
    let pv = null;
    if (d.start && d.end) pv = await api('POST', '/admin/raffles/preview', d).catch(() => null);
    const f = (k, l, inp, hint) => `<div class="field"><label for="rf-${k}">${l}</label>${inp}${hint ? `<small class="muted">${hint}</small>` : ''}</div>`;
    const txt = (k, ph, max) => `<input class="input" id="rf-${k}" data-rf="${k}" value="${esc(d[k])}" placeholder="${ph}" maxlength="${max}">`;
    const date = k => `<input class="input" type="date" id="rf-${k}" data-rf="${k}" value="${esc(d[k])}">`;
    const rRange = () => fmtDate(d.start, { month: 'short', day: 'numeric' }) + ' – ' + fmtDate(d.end, { month: 'short', day: 'numeric', year: 'numeric' });
    C().main.innerHTML = `<div id="rnP"><a class="back" href="#/admin/raffle">${I.left}Raffle</a><h1>New Raffle</h1>
    <div class="detail"><div class="panel" style="gap:14px"><div class="formgrid">
      ${f('title', 'Raffle name', txt('title', 'e.g. Spring Volunteer Challenge', 120))}
      ${f('prize', 'Prize', txt('prize', 'e.g. Rangers tickets (pair)', 160))}
      ${f('prizes', 'Number of winners', `<select class="input" id="rf-prizes" data-rf="prizes">${[1, 2, 3, 4, 5, 6, 8, 10].map(n => `<option ${Number(d.prizes) === n ? 'selected' : ''}>${n}</option>`).join('')}</select>`, 'Each winner gets one prize. A winner\'s other entries leave the drum.')}
      ${f('market_id', 'Who can enter', `<select class="input" id="rf-market_id" data-rf="market_id"><option value="">All employees, every market</option>${S.meta.markets.map(m => `<option value="${m.id}" ${String(d.market_id) === String(m.id) ? 'selected' : ''}>${esc(m.name)} only</option>`).join('')}</select>`)}
      ${f('start', 'Entries count from', date('start'))}
      ${f('end', 'Through', date('end'))}
      ${f('draw', 'Drawing date', date('draw'), 'Employees see this on the raffle card. You still press Draw yourself.')}
    </div>
    <div class="field"><span class="flabel">How people earn entries</span><div class="list" style="gap:6px">${RRULES.map(([k, l, h]) => `<label class="row" style="cursor:pointer;gap:10px;align-items:flex-start"><input type="radio" name="rrule" data-rf="rule" value="${k}" ${d.rule === k ? 'checked' : ''} style="margin-top:4px"><span><b>${l}</b><br><small class="muted">${h}</small></span></label>`).join('')}</div></div>
    <label class="toggle" for="rf-nc"><input type="checkbox" id="rf-nc" data-rf="no_committee" ${d.no_committee ? 'checked' : ''}><span class="sw"></span><span><b>Leave Culture Committee members out</b><br><small class="muted">Common when the committee runs the drawing.</small></span></label>
    ${f('note', 'Note for employees (optional)', `<textarea class="input" id="rf-note" data-rf="note" rows="2" maxlength="1000" placeholder="How to earn entries, when the drawing is, any rules">${esc(d.note)}</textarea>`)}
    <p class="err" id="rfErr" hidden></p>
    <div style="display:flex;gap:10px;flex-wrap:wrap"><button class="btn red" type="button" id="rfCreate">Create raffle</button><a class="btn ghost" href="#/admin/raffle">Cancel</a></div></div>
    <div class="panel" style="gap:8px;align-self:start"><h2>Preview</h2><div class="eyebrow">${d.start && d.end ? rRange() : 'Pick the entry dates'}</div><h3 style="margin:0">${esc(d.title || 'Raffle name')}: ${esc(d.prize || 'Prize')}</h3>
      <span class="muted">${d.prizes} winner${Number(d.prizes) > 1 ? 's' : ''}${d.draw ? ' · drawing ' + fmtDate(d.draw, { weekday: 'short', month: 'short', day: 'numeric' }) : ''}</span>
      <div class="kpis" style="grid-template-columns:1fr 1fr"><div class="kpi"><span>Eligible employees</span><b>${pv ? pv.eligible : '–'}</b></div><div class="kpi"><span>Entries so far</span><b>${pv ? pv.total : '–'}</b></div></div>
      <small class="muted">Entries add up automatically from the app as people volunteer. No one enters by hand, and former employees are left out.</small></div></div></div>`;
    const P = document.getElementById('rnP');
    let timer = null;
    const set = el => { const k = el.dataset.rf; draft[k] = el.type === 'checkbox' ? el.checked : el.value; };
    P.addEventListener('input', e => { const el = e.target.closest('[data-rf]'); if (!el) return; set(el); if (el.type === 'text' || el.tagName === 'TEXTAREA') return; clearTimeout(timer); timer = setTimeout(vRNew, 150); });
    P.addEventListener('change', e => { const el = e.target.closest('[data-rf]'); if (!el) return; set(el); if (el.type === 'text' || el.tagName === 'TEXTAREA') { clearTimeout(timer); timer = setTimeout(vRNew, 0); } });
    document.getElementById('rfCreate').addEventListener('click', async e => {
      e.target.disabled = true;
      try { const r = await api('POST', '/admin/raffles', draft); draft = null; C().toast(r.status === 'live' ? 'Raffle created. It\'s live now.' : 'Raffle created. It waits in Up next until the current raffle closes.'); C().go('#/admin/raffle'); }
      catch (err) { C().showErr(document.getElementById('rfErr'), err); e.target.disabled = false; }
    });
  }

  window.CC_MODS.push({
    name: 'raffles',
    routes: [[/^#\/raffle$/, vRaffleEmp], [/^#\/admin\/raffle$/, vRaffle], [/^#\/admin\/raffle\/new$/, vRNew]],
    links: { raffle: () => (C().can('raffles.manage') ? '#/admin/raffle' : null) },
    tools: () => [['raffles.manage', '#/admin/raffle', 'gift', 'Raffles and Live Drawing']],
    home
  });
})();
