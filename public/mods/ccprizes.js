/* Culture Committee hub: Raffle prizes and Lead payouts.
   Same screens and words as the preview's Committee hub tabs (mockup v89). The server enforces every rule. */
(function () {
  const C = () => window.CC;
  const st = { pnew: false, pw: null, ln: false };
  const md = d => C().fmtDate(d, { month: 'short', day: 'numeric' });
  const m0 = v => C().money(v).replace('.00', '');
  const head = (key, note) => window.CC_CCHEAD ? window.CC_CCHEAD(key, note) : `<a class="back" href="#/cc">${C().I.left}Committee hub</a>`;

  // ================= raffle prizes =================
  async function vPrizes() {
    const { get, esc, main } = C();
    const d = await get('/cc/prizes'); st.d = d;
    const lead = d.role.run;
    const plural = t => ({ 'Gift card': 'Gift cards', Cash: 'Cash', 'Amazon item': 'Amazon items', Tickets: 'Tickets' })[t];
    const kpis = lead ? `<div class="kpis">${['Gift card', 'Cash', 'Amazon item', 'Tickets'].map(t => `<div class="kpi"><span>${plural(t)}</span><b>${m0(d.totals[t].value)}</b><small>${d.totals[t].count} prize${d.totals[t].count === 1 ? '' : 's'}</small></div>`).join('')}</div>` : '';
    const form = `<div class="trbcard"><div class="formgrid"><div class="field"><label for="cp-r">Raffle or event</label><input class="input" id="cp-r" list="cp-rl" maxlength="120"><datalist id="cp-rl">${(d.raffles || []).map(x => `<option>${esc(x)}</option>`).join('')}</datalist></div><div class="field"><label for="cp-p">Prize</label><input class="input" id="cp-p" placeholder="e.g. $25 Starbucks gift card" maxlength="160"></div><div class="field"><label for="cp-t">Type</label><select class="input" id="cp-t">${d.types.map(x => `<option>${x}</option>`).join('')}</select></div><div class="field"><label for="cp-v">Value</label><input class="input" type="number" min="0" step="0.01" id="cp-v"></div></div><div style="display:flex;gap:6px"><button class="btn sm red" type="button" data-ppsave>Save</button><button class="btn sm ghost" type="button" data-ppnew>Cancel</button></div></div>`;
    const row = p => {
      const winner = p.winner ? esc(p.winner) : lead && st.pw === p.id ? `<input class="input" id="cp-w" placeholder="Winner's name" maxlength="120" style="min-width:140px">` : '<span class="muted">Not drawn yet</span>';
      const given = p.given ? `${md(p.given)} · ${esc(p.given_by || '')}` : lead ? (st.pw === p.id ? `<button class="btn sm red" type="button" data-ppwgo="${p.id}">Save</button>` : `<button class="btn sm ghost" type="button" data-ppw="${p.id}">${p.winner ? 'Mark handed out' : 'Record winner'}</button>`) : '<span class="muted">–</span>';
      const type = lead ? `<td><select class="input" style="width:auto;padding:2px 6px" data-pptype="${p.id}" aria-label="Type">${d.types.map(t => `<option ${t === p.type ? 'selected' : ''}>${t}</option>`).join('')}</select></td><td class="num"><input class="input" type="number" min="0" step="0.01" style="width:96px;padding:2px 6px;text-align:right" data-ppval="${p.id}" value="${p.value === null ? '' : p.value}" placeholder="$" aria-label="Value"></td>` : '';
      return `<tr><td>${esc(p.raffle)}${p.from_drawing ? ' <small class="muted">· live drawing</small>' : ''}</td><td><b>${esc(p.prize)}</b></td>${type}<td>${winner}</td><td>${given}</td></tr>`;
    };
    main.innerHTML = `${head('prizes', lead ? 'Who got what from each raffle, by prize type.' : 'Who won what from committee raffles.')}<div id="prP" style="display:flex;flex-direction:column;gap:14px;margin-top:12px">${kpis}
      <div class="panel" style="gap:10px"><div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap"><h2 style="flex:1">Who got what</h2>${lead ? '<button class="btn sm red" type="button" data-ppnew>+ Add a prize</button><button class="btn sm ghost" type="button" data-ppcsv>Download CSV</button>' : ''}</div>
      ${st.pnew && lead ? form : ''}
      ${d.prizes.length ? `<div class="tablewrap"><table class="stbl" style="min-width:${lead ? 720 : 480}px"><thead><tr><th>Raffle</th><th>Prize</th>${lead ? '<th>Type</th><th class="num">Value</th>' : ''}<th>Winner</th><th>Handed out</th></tr></thead><tbody>${d.prizes.map(row).join('')}</tbody></table></div>` : '<p class="muted" style="margin:0">No prizes yet.</p>'}
      <small class="muted">Winners from the live raffle drawing fill in here automatically. ${lead ? 'Gift cards and cash given to employees are generally taxable income regardless of amount. Confirm handling with Payroll or your CFO. Based on trained knowledge (no live source).' : ''}</small></div></div>`;
    wirePrizes();
  }
  function wirePrizes() {
    const { api, toast, download } = C();
    const P = document.getElementById('prP'); if (!P) return;
    const v = id => (P.querySelector('#' + id) || {}).value || '';
    const call = async (p, b, ok) => { try { await api('PUT', '/cc/prizes/' + p, b); if (ok) toast(ok); } catch (e) { toast(e.message); } vPrizes(); };
    P.addEventListener('click', async e => {
      const b = e.target.closest('button'); if (!b) return; const ds = b.dataset;
      if (ds.ppnew !== undefined) { st.pnew = !st.pnew; return vPrizes(); }
      if (ds.ppsave !== undefined) {
        const prize = v('cp-p').trim(); if (!prize) return toast('Name the prize.');
        try { await api('POST', '/cc/prizes', { raffle: v('cp-r').trim(), prize, type: v('cp-t'), value: v('cp-v') }); st.pnew = false; toast('Prize added.'); } catch (err) { return toast(err.message); }
        return vPrizes();
      }
      if (ds.ppcsv !== undefined) return download('/cc/prizes.csv', `raffle-prizes-${C().S.meta.today}.csv`);
      if (ds.ppw) { const p = st.d.prizes.find(x => x.id === Number(ds.ppw)); if (p.winner) return call(p.id, { given: true }, 'Marked handed out.'); st.pw = p.id; return vPrizes(); }
      if (ds.ppwgo) { const w = v('cp-w').trim(); if (!w) return toast('Enter the winner.'); st.pw = null; return call(ds.ppwgo, { winner_name: w }); }
    });
    P.addEventListener('change', e => { const s = e.target.closest('[data-pptype]'); if (s) call(s.dataset.pptype, { type: s.value }); const n = e.target.closest('[data-ppval]'); if (n) call(n.dataset.ppval, { value: n.value }, 'Value saved.'); });
  }

  // ================= lead payouts =================
  async function vPayouts() {
    const { get, esc, main } = C();
    const d = await get('/cc/payouts'); st.l = d;
    const lead = d.role.run; const fin = d.role.finance; const T = C().S.meta.today;
    const top = lead ? `<div class="kpis"><div class="kpi"><span>Events led</span><b>${d.totals.led}</b><small>this year</small></div><div class="kpi"><span>Pending payout</span><b style="color:var(--red)">${m0(d.totals.pending)}</b><small>${d.totals.pendingCount} event${d.totals.pendingCount === 1 ? '' : 's'}</small></div><div class="kpi"><span>Paid</span><b>${m0(d.totals.paid)}</b><small>at ${m0(d.rate.amount)} per event</small></div></div>
      <div class="panel" style="gap:10px;flex-direction:row;flex-wrap:wrap;align-items:flex-end"><div class="field" style="max-width:200px"><label for="cc-lp">Payout per event</label><input class="input" type="number" min="0" step="1" id="cc-lp" value="${d.rate.amount}" ${fin ? '' : 'disabled'}></div>${fin ? '<button class="btn sm ghost" type="button" data-lprate>Save rate</button>' : ''}<small class="muted" style="flex:1">Paid when a committee member is the lead or point of contact on a volunteer event.${d.rate.sample ? ' Sample amount. Set it to your real rate.' : ''}${fin ? '' : ' The Treasurer and the liaison set the rate.'}</small>${st.ln ? '' : '<button class="btn sm red" type="button" data-lpnew>+ Record a lead</button>'}</div>
      ${st.ln ? `<div class="panel" style="gap:10px;border:2px solid var(--navy)"><div class="formgrid"><div class="field"><label for="cl-e">Event</label><select class="input" id="cl-e">${d.opps.map(o => `<option value="${o.id}" data-d="${o.last <= T ? o.last : o.first}">${esc(o.title)}</option>`).join('')}</select></div><div class="field"><label for="cl-d">Date</label><input class="input" type="date" id="cl-d" value="${T}"></div><div class="field"><label for="cl-l">Lead</label><select class="input" id="cl-l">${d.roster.map(m => `<option value="${m.id}">${esc(m.name)}</option>`).join('')}</select></div></div><small class="muted">Who participated fills in from kiosk check-ins for that event.</small><div style="display:flex;gap:6px"><button class="btn sm red" type="button" data-lpsave>Save</button><button class="btn sm ghost" type="button" data-lpnew>Cancel</button></div></div>` : ''}`
      : '<div class="note">When you lead or are point of contact on a volunteer event, it shows here with its payout status.</div>';
    const list = d.payouts.map(l => `<div class="panel" style="gap:8px"><div style="display:flex;flex-wrap:wrap;gap:8px;align-items:center"><div style="flex:1"><b>${esc(l.event)}</b><br><small class="muted">${md(l.date)} · led by <b>${esc(l.lead)}</b></small></div><b>${C().money(l.amount)}</b>${l.status === 'Paid' ? `<span class="pill ok">Paid ${md(l.paid_on)}</span>` : fin ? `<button class="btn sm red" type="button" data-lppay="${l.id}">Mark paid</button>` : '<span class="pill warn">Pending</span>'}${lead && l.status === 'Pending' ? `<button class="btn sm ghost" type="button" data-lpdel="${l.id}" aria-label="Remove">✕</button>` : ''}</div><small><b>${l.people.length} participated${l.people.length ? ':' : ''}</b> ${l.people.map(esc).join(', ')}</small></div>`).join('') || '<div class="muted">Nothing yet.</div>';
    main.innerHTML = `${head('payouts', lead ? 'Event lead payouts: who led, who participated, and what has been paid.' : 'Events you led and their payout status.')}<div id="lpP" style="display:flex;flex-direction:column;gap:14px;margin-top:12px">${top}${list}
      ${lead ? '<div><button class="btn sm ghost" type="button" data-lpcsv>Download payouts (CSV)</button></div>' : ''}</div>`;
    wirePayouts();
  }
  function wirePayouts() {
    const { api, toast, download, ask } = C();
    const P = document.getElementById('lpP'); if (!P) return;
    const v = id => (P.querySelector('#' + id) || {}).value || '';
    const call = async (m, p, b, ok) => { try { await api(m, p, b); if (ok) toast(ok); } catch (e) { toast(e.message); } vPayouts(); };
    P.addEventListener('click', async e => {
      const b = e.target.closest('button'); if (!b) return; const ds = b.dataset;
      if (ds.lpnew !== undefined) { st.ln = !st.ln; return vPayouts(); }
      if (ds.lpsave !== undefined) {
        if (!v('cl-e')) return toast('There are no recent events to pick from.');
        try { await api('POST', '/cc/payouts', { opp_id: Number(v('cl-e')), date: v('cl-d'), lead_id: Number(v('cl-l')) }); st.ln = false; toast('Recorded. Payout is pending.'); } catch (err) { return toast(err.message); }
        return vPayouts();
      }
      if (ds.lprate !== undefined) return call('PUT', '/cc/payouts/rate', { amount: Number(v('cc-lp')) }, 'Rate saved. It applies to leads recorded from now on.');
      if (ds.lppay) { if (!(await ask('Mark this payout paid?', { yes: 'Mark paid', danger: false }))) return; return call('POST', `/cc/payouts/${ds.lppay}/paid`, {}, 'Marked paid.'); }
      if (ds.lpdel) { if (!(await ask('Remove this lead record?', { yes: 'Remove' }))) return; return call('DELETE', '/cc/payouts/' + ds.lpdel); }
      if (ds.lpcsv !== undefined) return download('/cc/payouts.csv', `lead-payouts-${C().S.meta.today}.csv`);
    });
    P.addEventListener('change', e => { if (e.target.id === 'cl-e') { const o = e.target.selectedOptions[0]; if (o && o.dataset.d) P.querySelector('#cl-d').value = o.dataset.d; } });
  }

  window.CC_MODS.push({
    name: 'ccprizes',
    routes: [[/^#\/cc\/prizes$/, vPrizes], [/^#\/cc\/payouts$/, vPayouts]],
    ccTabs: () => (C().can('ccprizes.view') ? [['prizes', '#/cc/prizes', 'Raffle prizes', 50], ['payouts', '#/cc/payouts', 'Lead payouts', 70]] : [])
  });
})();
