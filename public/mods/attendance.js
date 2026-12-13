/* No-shows and cancellations: the cancel box (optional reason, late warning), roster attendance marking
   (Attended / No-show / Excused) and cancellations, and the "Attendance and cancellations" report.
   Same words as the preview (mockup v89). */
(function () {
  const C = () => window.CC;
  const REASONS = ['Sick or family emergency', 'Work conflict', 'Schedule changed', 'Weather or travel', 'Other'];
  const LABEL = { attended: 'Attended', no_show: 'No-show', excused: 'Excused' };
  const pill = s => s === 'attended' ? '<span class="pill ok">Attended</span>' : s === 'no_show' ? '<span class="pill" style="background:var(--red,#cc0000);color:#fff">No-show</span>' : s === 'excused' ? '<span class="pill">Excused</span>' : '<span class="pill warn">Not marked</span>';
  const notice = h => h < 1 ? Math.max(0, Math.round(h * 60)) + ' min' : h >= 48 ? Math.round(h / 24) + ' days' : (Math.round(h * 10) / 10) + ' hrs';

  // ================= employees: cancel box =================
  function cancelBox(chk) {
    const { esc, trapFocus } = C();
    return new Promise(resolve => {
      const wrap = document.createElement('div');
      wrap.className = 'ccmodal'; wrap.setAttribute('role', 'dialog'); wrap.setAttribute('aria-modal', 'true'); wrap.setAttribute('aria-labelledby', 'cxT');
      const h = chk.hours_before;
      wrap.innerHTML = `<form class="ccbox sheet"><h2 id="cxT">Cancel this shift?</h2>
        <p class="muted" style="margin:0">${esc(chk.title)}. Any guests you added are canceled with you.</p>
        ${chk.late ? `<div class="note" style="border-color:var(--red,#cc0000);color:var(--red,#cc0000)">This shift starts in ${h < 1 ? 'under an hour' : Math.round(h) + ' hours'}. Cancelling now counts as a late cancellation, and the event's organizer is notified right away.</div>` : ''}
        <label class="sr-only" for="cxr">Reason</label><select class="input" id="cxr" name="reason"><option value="">Reason (optional)</option>${REASONS.map(x => `<option>${x}</option>`).join('')}</select>
        <button class="btn red" type="submit">Yes, cancel</button><button class="btn ghost" type="button" data-x>Keep</button></form>`;
      document.body.appendChild(wrap);
      let restore;
      const end = v => { wrap.remove(); restore(); resolve(v); };
      restore = trapFocus(wrap, () => end(null));
      wrap.querySelector('form').addEventListener('submit', e => { e.preventDefault(); end({ reason: e.target.reason.value }); });
      wrap.querySelector('[data-x]').addEventListener('click', () => end(null));
      wrap.addEventListener('click', e => { if (e.target === wrap) end(null); });
      wrap.querySelector('[data-x]').focus();
    });
  }
  // Takes over the Cancel buttons on an opportunity page and My activity (before the built-in handler runs).
  function hookCancel() {
    const main = C().main;
    if (main.dataset.cxHook) return;
    main.dataset.cxHook = '1';
    main.addEventListener('click', async e => {
      const b = e.target.closest('[data-cancel]');
      if (!b || !/^#\/(opp\/\d+|activity)$/.test(location.hash)) return;
      e.preventDefault(); e.stopImmediatePropagation();
      const { get, api, toast, route } = C();
      try {
        const chk = await get(`/signups/${b.dataset.cancel}/cancel-check`);
        const ans = await cancelBox(chk); if (!ans) return;
        const r = await api('POST', `/signups/${b.dataset.cancel}/cancel`, ans);
        toast(r.late ? 'Shift canceled. This was a late cancellation, so the organizer was notified.' : 'Shift canceled.');
        route();
      } catch (err) { toast(err.message); }
    }, true);
  }

  // ================= roster: attendance and cancellations =================
  async function rosterPanels(id) {
    const { get, api, esc, fmtDate, fmtT, main, toast } = C();
    const d = await get(`/admin/opps/${id}/attendance`).catch(() => null);
    if (!d || !main.isConnected || location.hash !== `#/admin/roster/${id}`) return;
    main.querySelectorAll('.attPanel').forEach(x => x.remove());
    const box = document.createElement('div'); box.className = 'attPanel'; box.style.display = 'grid'; box.style.gap = '16px';
    const byShift = {};
    d.people.forEach(p => { (byShift[p.shift_id] = byShift[p.shift_id] || { p, list: [] }).list.push(p); });
    box.innerHTML = (d.people.length ? `<div class="panel"><h2>Attendance</h2><p class="muted" style="margin:0">Mark each person after the event. Anyone who checked in at the kiosk counts as attended. Marks feed the Attendance and cancellations report.</p>
      ${Object.values(byShift).map(({ p, list }) => `<h3 style="margin:8px 0 0">${fmtDate(p.date, { weekday: 'short', month: 'short', day: 'numeric' })}, ${fmtT(p.start)}${p.label ? ' · ' + esc(p.label) : ''}</h3>
        ${list.map(x => `<div class="vol" style="flex-wrap:wrap;gap:6px"><span style="flex:1 1 160px;min-width:0"><b>${esc(x.first_name + ' ' + x.last_name)}</b>${x.guests ? ` <small class="muted">+${x.guests} guest${x.guests > 1 ? 's' : ''}</small>` : ''}${x.auto ? '<br><small class="muted">Checked in at the kiosk</small>' : ''}</span>${pill(x.status)}
          ${['attended', 'no_show', 'excused'].filter(a => a !== x.status).map(a => `<button class="btn sm ghost" type="button" style="padding:2px 8px;font-size:.72rem" data-att="${x.shift_id}|${x.employee_id}|${a}">Mark ${LABEL[a].toLowerCase()}</button>`).join('')}</div>`).join('')}`).join('')}</div>` : '')
      + (d.cancels.length ? `<div class="panel"><h2>Cancellations (${d.cancels.length})</h2><div class="list">${d.cancels.map(c => `<div class="vol" style="flex-wrap:wrap"><span style="flex:1;min-width:0"><b>${esc(c.first_name + ' ' + c.last_name)}</b><br><span class="muted" style="font-size:.78rem">${fmtDate(c.date, { weekday: 'short', month: 'short', day: 'numeric' })}, ${fmtT(c.start)} shift · cancelled ${new Date(c.cancelled_at).toLocaleString('en-US', { month: 'numeric', day: 'numeric', hour: 'numeric', minute: '2-digit' })} · ${notice(c.hours_before)} notice · ${esc(c.reason || 'No reason')}</span></span>${c.late ? '<span class="pill" style="background:var(--red,#cc0000);color:#fff">Late cancel</span>' : ''}</div>`).join('')}</div></div>` : '');
    if (!box.innerHTML) return;
    main.appendChild(box);
    box.addEventListener('click', async e => {
      const b = e.target.closest('[data-att]'); if (!b) return;
      const [shift_id, employee_id, status] = b.dataset.att.split('|');
      try { await api('PUT', `/admin/opps/${id}/attendance`, { shift_id: Number(shift_id), employee_id: Number(employee_id), status }); toast('Marked ' + LABEL[status].toLowerCase() + '.'); rosterPanels(id); } catch (err) { toast(err.message); }
    });
  }

  // ================= report =================
  const rs = { from: null, to: null, market: '' };
  async function vReport() {
    const { get, esc, I, S, main, download, fmtDate } = C();
    const qs = () => new URLSearchParams(Object.entries({ from: rs.from || '', to: rs.to || '', market: rs.market || '' }).filter(([, v]) => v)).toString();
    const d = await get('/admin/attendance?' + qs());
    rs.from = d.from; rs.to = d.to;
    const T = d.totals;
    main.innerHTML = `<a class="back" href="#/admin">${I.left}Your tools</a><h1>Attendance and cancellations</h1>
      <p class="muted" style="margin:-8px 0 0">A cancellation within ${d.lateHours} hours of the start counts as late. No-shows come from the roster after each event; anyone who checked in at the kiosk counts as attended. Nothing here changes points or sign-up priority.</p>
      <div class="toolbar"><div class="field"><label for="arF">From</label><input class="input" type="date" id="arF" value="${d.from}"></div><div class="field"><label for="arT">To</label><input class="input" type="date" id="arT" value="${d.to}"></div>
        ${d.scoped ? '' : `<div class="field"><label for="arM">Market</label><select class="input" id="arM"><option value="">All markets</option>${S.meta.markets.map(m => `<option value="${m.id}" ${rs.market === String(m.id) ? 'selected' : ''}>${esc(m.name)}</option>`).join('')}</select></div>`}
        <button class="btn ghost" type="button" id="arCsv" style="align-self:flex-end">Export CSV</button></div>
      <div class="kpis"><div class="kpi"><span>Show rate</span><b>${T.showRate == null ? '—' : T.showRate + '%'}</b><small>attended out of everyone marked</small></div>
        <div class="kpi"><span>No-shows</span><b style="color:var(--red,#cc0000)">${T.no_show}</b><small>signed up, never came</small></div>
        <div class="kpi"><span>Cancellations</span><b>${T.cancels}</b><small>${T.late} were late (under ${d.lateHours} hrs)</small></div>
        <div class="kpi"><span>Not marked yet</span><b>${T.unmarked}</b><small>past sign-ups to mark on the roster</small></div></div>
      <h2>By employee</h2><small class="muted" style="margin-top:-8px">Sorted with the most no-shows and late cancellations first. ${fmtDate(d.from, { month: 'short', day: 'numeric', year: 'numeric' })} to ${fmtDate(d.to, { month: 'short', day: 'numeric', year: 'numeric' })}.</small>
      <div class="tablewrap"><table class="stbl" style="min-width:680px"><thead><tr><th>Employee</th><th class="num">Attended</th><th class="num">No-shows</th><th class="num">Excused</th><th class="num">Cancellations</th><th class="num">Late</th><th class="num">Show rate</th></tr></thead><tbody>
        ${d.people.map(p => `<tr><td><b>${esc(p.name)}</b><br><small class="muted">${esc([p.department, p.market].filter(Boolean).join(' · '))}</small></td><td class="num">${p.attended}</td><td class="num">${p.no_show ? `<b style="color:var(--red,#cc0000)">${p.no_show}</b>` : '0'}</td><td class="num">${p.excused}</td><td class="num">${p.cancels}</td><td class="num">${p.late ? `<b style="color:var(--red,#cc0000)">${p.late}</b>` : '0'}</td><td class="num">${p.showRate == null ? '—' : p.showRate + '%'}</td></tr>`).join('') || '<tr><td colspan="7" class="muted">No sign-ups or cancellations in these dates.</td></tr>'}
      </tbody></table></div>`;
    const re = () => { rs.from = main.querySelector('#arF').value; rs.to = main.querySelector('#arT').value; const m = main.querySelector('#arM'); rs.market = m ? m.value : ''; vReport(); };
    main.querySelectorAll('#arF,#arT,#arM').forEach(x => x.addEventListener('change', re));
    main.querySelector('#arCsv').addEventListener('click', () => download('/admin/attendance?format=csv&' + qs(), `attendance-${d.from}-to-${d.to}.csv`));
  }

  function after(hash) {
    hookCancel();
    const m = /^#\/admin\/roster\/(\d+)$/.exec(hash);
    if (m) {
      rosterPanels(m[1]);
      if (C().can('attendance.report') && !C().main.querySelector('#attLink')) {
        const h = C().main.querySelector('h1');
        if (h) h.insertAdjacentHTML('afterend', '<a id="attLink" class="btn sm ghost" href="#/admin/attendance" style="align-self:flex-start">Attendance and cancellations report</a>');
      }
    }
  }

  window.CC_MODS.push({
    name: 'attendance',
    routes: [[/^#\/admin\/attendance$/, vReport]],
    tools: () => [['attendance.report', '#/admin/attendance', 'check', 'Attendance and cancellations']],
    after
  });
})();
