/* Culture Committee hub: Prizes (with receipt split and employee picker), the HR report, and Lead payouts.
   Same screens and words as the preview's Committee hub tabs (mockup v89). The server enforces every rule. */
(function () {
  const C = () => window.CC;
  const st = { pnew: false, pw: null, ln: false };
  const md = d => C().fmtDate(d, { month: 'short', day: 'numeric' });
  const m0 = v => C().money(v).replace('.00', '');
  const m2 = n => '$' + Number(n || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }); // to the penny
  const head = (key, note) => window.CC_CCHEAD ? window.CC_CCHEAD(key, note) : `<a class="back" href="#/cc">${C().I.left}Committee hub</a>`;

  // ================= employee picker =================
  // Type two letters of a first or last name, pick the person. Stops "Joe", "Joe Rodriguez" and "Daniel Rodriguez"
  // from becoming three different winners. "Not an employee" keeps a typed name for outside guests.
  function picker(id, opts = {}) {
    return `<div class="ccpick" id="${id}"><input class="input" data-pkq placeholder="Start typing a name" maxlength="60" autocomplete="off" aria-label="Find an employee"><div class="ccpick-list" data-pkl role="listbox"></div>${opts.typed ? '<button class="btn sm ghost" type="button" data-pktyped>Not an employee? Use the typed name</button>' : ''}</div>`;
  }
  function wirePicker(root, id, onPick) {
    const box = root.querySelector('#' + id); if (!box) return;
    const inp = box.querySelector('[data-pkq]'); const list = box.querySelector('[data-pkl]'); let t = null, seq = 0;
    inp.focus();
    inp.addEventListener('input', () => {
      clearTimeout(t); const term = inp.value.trim();
      if (term.length < 2) { list.innerHTML = ''; return; }
      t = setTimeout(async () => {
        const my = ++seq; const r = await C().get('/cc/people?q=' + encodeURIComponent(term)); if (my !== seq) return;
        const { esc } = C();
        list.innerHTML = r.people.map(p => `<button type="button" class="ccpick-item" role="option" data-pkid="${p.id}" data-pkn="${esc(p.name)}"><b>${esc(p.name)}</b><small class="muted">${esc([p.title, p.dept, p.branch || p.market, '#' + p.emp_no].filter(Boolean).join(' · '))}</small></button>`).join('') || '<small class="muted" style="padding:6px 2px">No employee by that name.</small>';
      }, 200);
    });
    box.addEventListener('click', e => {
      const b = e.target.closest('[data-pkid]'); if (b) return onPick({ id: Number(b.dataset.pkid), name: b.dataset.pkn });
      if (e.target.closest('[data-pktyped]')) { const n = inp.value.trim(); if (!n) return C().toast('Type the name first.'); onPick({ name: n }); }
    });
  }
  window.CC_PICK = { picker, wirePicker }; // shared with the committee roster's "Add a member"
  (function css() {
    if (document.getElementById('ccpzcss')) return;
    const s = document.createElement('style'); s.id = 'ccpzcss';
    s.textContent = '.ccpick{display:flex;flex-direction:column;gap:6px;min-width:220px}.ccpick-list{display:flex;flex-direction:column;max-height:220px;overflow:auto}.ccpick-item{display:flex;flex-direction:column;align-items:flex-start;gap:1px;text-align:left;padding:7px 10px;border:0;border-bottom:1px solid var(--line);background:var(--surface);cursor:pointer;font:inherit}.ccpick-item:hover,.ccpick-item:focus{background:var(--surface-2)}'
      + '.ccsplit{display:grid;grid-template-columns:minmax(160px,2fr) minmax(110px,1fr) 70px 110px 92px 32px;gap:6px;align-items:center}.ccsplit.head{font-size:.75rem;text-transform:uppercase;letter-spacing:.04em;color:var(--muted)}.ccsplit .num{text-align:right;font-variant-numeric:tabular-nums}'
      + '@media (max-width:700px){.ccsplit{grid-template-columns:1fr 1fr}.ccsplit.head{display:none}}'
      + '.ccsum{display:flex;flex-wrap:wrap;gap:6px 18px;font-variant-numeric:tabular-nums}.ccsum b{font-weight:700}';
    document.head.appendChild(s);
  })();

  // Same math as the server: tax spread by share of the pre-tax price, in cents, largest remainder.
  function allocate(total, prices) {
    const T = Math.round(total * 100); const P = prices.map(p => Math.round(p * 100)); const sub = P.reduce((a, b) => a + b, 0);
    if (!sub) return P.map(() => 0);
    const tax = T - sub; const raw = P.map(p => tax * p / sub); const base = raw.map(Math.floor); let left = tax - base.reduce((a, b) => a + b, 0);
    raw.map((v, i) => [v - base[i], i]).sort((a, b) => b[0] - a[0] || a[1] - b[1]).forEach(([, i]) => { if (left > 0) { base[i]++; left--; } });
    return base.map(c => c / 100);
  }

  // ================= prizes =================
  async function vPrizes() {
    const { get, esc, main } = C();
    const d = await get('/cc/prizes'); st.d = d;
    const lead = d.role.run; const fin = d.role.finance;
    const plural = t => ({ 'Gift card': 'Gift Cards', Cash: 'Cash', 'Amazon item': 'Amazon Items', Tickets: 'Tickets' })[t];
    const kpis = lead ? `<div class="kpis">${['Gift card', 'Cash', 'Amazon item', 'Tickets'].map(t => `<div class="kpi"><span>${plural(t)}</span><b>${m0(d.totals[t].value)}</b><small>${d.totals[t].count} prize${d.totals[t].count === 1 ? '' : 's'}</small></div>`).join('')}</div>` : '';
    const form = `<div class="trbcard"><div class="formgrid"><div class="field"><label for="cp-r">Raffle or event</label><input class="input" id="cp-r" list="cp-rl" maxlength="120"><datalist id="cp-rl">${(d.raffles || []).map(x => `<option>${esc(x)}</option>`).join('')}</datalist></div><div class="field"><label for="cp-p">Prize</label><input class="input" id="cp-p" placeholder="e.g. $25 Starbucks gift card" maxlength="160"></div><div class="field"><label for="cp-t">Type</label><select class="input" id="cp-t">${d.types.map(x => `<option>${x}</option>`).join('')}</select></div><div class="field"><label for="cp-v">Full cost (with tax)</label><input class="input" type="number" min="0" step="0.01" id="cp-v"></div></div><small class="muted">Bought several prizes on one receipt? Use "Split a Receipt into Prizes" below so the tax is shared out for you.</small><div style="display:flex;gap:6px"><button class="btn sm red" type="button" data-ppsave>Save</button><button class="btn sm ghost" type="button" data-ppnew>Cancel</button></div></div>`;
    const row = p => {
      let winner;
      if (lead && st.pw === p.id) winner = picker('cp-pick', { typed: true }) + '<button class="btn sm ghost" type="button" data-ppwx style="margin-top:4px">Cancel</button>';
      else if (p.winner) winner = `${esc(p.winner)}${lead && !p.winner_id ? ' <small class="muted" title="Typed name, not matched to an employee">· typed</small>' : ''}`;
      else winner = lead ? `<button class="btn sm ghost" type="button" data-ppw="${p.id}">Assign winner</button>` : '<span class="muted">Not drawn yet</span>';
      const given = p.given ? `${md(p.given)} · ${esc(p.given_by || '')}` : lead && p.winner ? `<button class="btn sm ghost" type="button" data-ppgive="${p.id}">Mark handed out</button>${p.from_drawing ? '' : ` <button class="btn sm ghost" type="button" data-ppw="${p.id}">Change winner</button>`}` : '<span class="muted">–</span>';
      const cost = p.expense_id ? `<td class="num"><b>${m2(p.value)}</b><br><small class="muted" style="white-space:nowrap">${m2(p.price)} + ${m2(p.tax)} tax</small></td>`
        : `<td class="num"><input class="input" type="number" min="0" step="0.01" style="width:96px;padding:2px 6px;text-align:right" data-ppval="${p.id}" value="${p.value === null ? '' : p.value}" placeholder="$" aria-label="Full cost"></td>`;
      const type = lead ? `<td><select class="input" style="width:auto;padding:2px 6px" data-pptype="${p.id}" aria-label="Type">${d.types.map(t => `<option ${t === p.type ? 'selected' : ''}>${t}</option>`).join('')}</select></td>${cost}` : '';
      return `<tr><td>${esc(p.raffle)}${p.from_drawing ? ' <small class="muted">· live drawing</small>' : p.expense_id ? ' <small class="muted">· from receipt</small>' : ''}</td><td><b>${esc(p.prize)}</b></td>${type}<td>${winner}</td><td>${given}</td></tr>`;
    };
    const people = lead && d.byPerson.length ? `<div class="panel" style="gap:10px"><div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap"><h2 style="flex:1">Prizes Won by Person</h2>${C().can('ccprizes.hr') ? '<a class="btn sm ghost" href="#/cc/hr-report">HR Report</a>' : ''}</div>
      <div class="tablewrap"><table class="stbl" style="min-width:520px"><thead><tr><th>Person</th><th class="num">Prizes</th><th class="num">Value</th><th>What they won</th></tr></thead><tbody>${d.byPerson.map(x => `<tr><td><b>${esc(x.name)}</b>${x.employee ? '' : ' <small class="muted">· typed name</small>'}</td><td class="num">${x.count}</td><td class="num">${m2(x.value)}${x.missing ? `<br><small class="muted">${x.missing} without a cost</small>` : ''}</td><td><small>${x.prizes.map(esc).join(', ')}</small></td></tr>`).join('')}</tbody></table></div></div>` : '';
    main.innerHTML = `${head('prizes', lead ? 'Who won what, what it cost, and whether it has been handed out.' : 'Who won what from committee raffles.')}<div id="prP" style="display:flex;flex-direction:column;gap:14px;margin-top:12px">${kpis}
      <div class="panel" style="gap:10px"><div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap"><h2 style="flex:1">Who Got What</h2>${lead ? '<button class="btn sm red" type="button" data-ppnew>+ Add a prize</button><button class="btn sm ghost" type="button" data-ppcsv>Download CSV</button>' : ''}</div>
      ${st.pnew && lead ? form : ''}
      ${d.prizes.length ? `<div class="tablewrap"><table class="stbl" style="min-width:${lead ? 760 : 480}px"><thead><tr><th>Raffle or Event</th><th>Prize</th>${lead ? '<th>Type</th><th class="num">Full Cost</th>' : ''}<th>Winner</th><th>Handed Out</th></tr></thead><tbody>${d.prizes.map(row).join('')}</tbody></table></div>` : '<p class="muted" style="margin:0">No prizes yet.</p>'}
      <small class="muted">Winners from the live raffle drawing fill in here automatically.${lead ? ' Pick winners from the employee list so one person never shows up under several spellings.' : ''}</small></div>
      ${fin ? splitPanel(d) : ''}${people}</div>`;
    wirePrizes();
  }
  function splitPanel(d) {
    const { esc } = C();
    const open = st.split && d.receipts.find(x => x.id === st.split.id);
    const list = d.receipts.map(x => `<div style="display:flex;flex-wrap:wrap;gap:8px;align-items:center;border-top:1px solid var(--line);padding-top:8px"><span style="flex:1;min-width:200px"><b>${esc(x.vendor)}</b> <small class="muted">${md(x.date)}${x.event ? ' · ' + esc(x.event) : ''}${x.status !== 'Approved' ? ' · ' + esc(x.status.toLowerCase()) : ''}</small></span><b>${m2(x.amount)}</b>${x.split ? `<span class="pill ok">${x.split} prize${x.split === 1 ? '' : 's'}</span><button class="btn sm ghost" type="button" data-ppunsplit="${x.id}">Undo split</button>` : `<button class="btn sm red" type="button" data-ppsplit="${x.id}">Split into prizes</button>`}</div>`).join('');
    return `<div class="panel" style="gap:10px"><h2>Split a Receipt into Prizes</h2>
      <small class="muted">For committee receipts in the Raffle prizes category. Enter each prize at its price before tax. The sales tax on the receipt is shared across the prizes by price, so each prize carries its full cost and the prizes add up to the receipt exactly.</small>
      ${open ? splitForm(open) : list || '<small class="muted">No receipts in the Raffle prizes category yet. Add one under Budgets &amp; Spending.</small>'}</div>`;
  }
  function splitForm(x) {
    const { esc } = C(); const S = st.split;
    const units = S.items.flatMap((it, i) => Array.from({ length: Math.max(1, Math.min(50, Number(it.qty) || 1)) }, () => ({ i, price: Number(it.price) || 0 })));
    const tax = allocate(x.amount, units.map(u => u.price));
    const sub = Math.round(units.reduce((a, u) => a + u.price, 0) * 100) / 100;
    const taxTotal = Math.round((x.amount - sub) * 100) / 100;
    const lineTax = i => units.reduce((a, u, k) => a + (u.i === i ? tax[k] : 0), 0);
    const each = (it, i) => { const q = Math.max(1, Number(it.qty) || 1); return (Number(it.price) || 0) + lineTax(i) / q; };
    const over = sub > x.amount + 0.001;
    return `<div class="trbcard" style="border:2px solid var(--navy);gap:8px" id="ccsplit"><b>${esc(x.vendor)} · ${md(x.date)} · ${m2(x.amount)}</b>
      <div class="field" style="max-width:360px"><label for="cs-raf">Raffle or event</label><input class="input" id="cs-raf" maxlength="120" value="${esc(S.raffle || x.event || '')}" placeholder="e.g. Holiday party raffle"></div>
      <div class="ccsplit head"><span>Prize</span><span>Type</span><span>Qty</span><span>Price each, before tax</span><span class="num">Full cost each</span><span></span></div>
      ${S.items.map((it, i) => `<div class="ccsplit"><input class="input" data-sp="${i}|prize" value="${esc(it.prize || '')}" placeholder="e.g. AirPods" maxlength="160" aria-label="Prize"><select class="input" data-sp="${i}|type" aria-label="Type">${st.d.types.map(t => `<option ${t === (it.type || 'Amazon item') ? 'selected' : ''}>${t}</option>`).join('')}</select><input class="input" type="number" min="1" max="50" step="1" data-sp="${i}|qty" value="${esc(String(it.qty || 1))}" aria-label="Quantity"><input class="input" type="number" min="0" step="0.01" data-sp="${i}|price" value="${esc(String(it.price || ''))}" placeholder="0.00" aria-label="Price each before tax"><span class="num">${it.price ? m2(each(it, i)) : '–'}</span><button class="btn sm ghost" type="button" data-sprm="${i}" aria-label="Remove line" ${S.items.length === 1 ? 'disabled' : ''}>✕</button></div>`).join('')}
      <div><button class="btn sm ghost" type="button" data-spadd>+ Add a line</button></div>
      <div class="ccsum"><span>Prizes before tax: <b>${m2(sub)}</b></span><span>Receipt total: <b>${m2(x.amount)}</b></span><span>Tax and fees shared out: <b style="${over ? 'color:var(--red)' : ''}">${over ? 'Prices are more than the receipt' : m2(taxTotal)}</b></span>${!over && sub ? `<span>Tax rate: <b>${(taxTotal / sub * 100).toFixed(2)}%</b></span>` : ''}</div>
      <small class="muted">Anything on the receipt that isn't a prize line (tax, shipping, fees) is shared out the same way. If the rate looks wrong, check for a missed item.</small>
      <div style="display:flex;gap:6px"><button class="btn sm red" type="button" data-spgo ${over ? 'disabled' : ''}>Create ${units.length} prize${units.length === 1 ? '' : 's'}</button><button class="btn sm ghost" type="button" data-spx>Cancel</button></div></div>`;
  }
  function wirePrizes() {
    const { api, toast, download, ask } = C();
    const P = document.getElementById('prP'); if (!P) return;
    const v = id => (P.querySelector('#' + id) || {}).value || '';
    const call = async (p, b, ok) => { try { await api('PUT', '/cc/prizes/' + p, b); if (ok) toast(ok); } catch (e) { toast(e.message); } vPrizes(); };
    if (st.pw) wirePicker(P, 'cp-pick', w => { const id = st.pw; st.pw = null; call(id, w.id ? { winner_id: w.id } : { winner_name: w.name }, `Winner set: ${w.name}.`); });
    P.addEventListener('click', async e => {
      const b = e.target.closest('button'); if (!b) return; const ds = b.dataset;
      if (ds.ppnew !== undefined) { st.pnew = !st.pnew; return vPrizes(); }
      if (ds.ppsave !== undefined) {
        const prize = v('cp-p').trim(); if (!prize) return toast('Name the prize.');
        try { await api('POST', '/cc/prizes', { raffle: v('cp-r').trim(), prize, type: v('cp-t'), value: v('cp-v') }); st.pnew = false; toast('Prize added. Assign the winner when you know it.'); } catch (err) { return toast(err.message); }
        return vPrizes();
      }
      if (ds.ppcsv !== undefined) return download('/cc/prizes.csv', `prizes-${C().S.meta.today}.csv`);
      if (ds.ppw) { st.pw = Number(ds.ppw); return vPrizes(); }
      if (ds.ppwx !== undefined) { st.pw = null; return vPrizes(); }
      if (ds.ppgive) return call(ds.ppgive, { given: true }, 'Marked handed out.');
      if (ds.ppsplit) { st.split = { id: Number(ds.ppsplit), items: [{ prize: '', type: 'Amazon item', qty: 1, price: '' }] }; return vPrizes(); }
      if (ds.ppunsplit) { if (!(await ask('Undo this split? Its prizes come off the list. Prizes already handed out keep the split in place.', { yes: 'Undo split' }))) return; try { await api('DELETE', '/cc/prizes/from-receipt/' + ds.ppunsplit); toast('Split undone.'); } catch (err) { toast(err.message); } return vPrizes(); }
      if (ds.spadd !== undefined) { st.split.items.push({ prize: '', type: 'Amazon item', qty: 1, price: '' }); return vPrizes(); }
      if (ds.sprm) { st.split.items.splice(Number(ds.sprm), 1); return vPrizes(); }
      if (ds.spx !== undefined) { st.split = null; return vPrizes(); }
      if (ds.spgo !== undefined) {
        const items = st.split.items.filter(it => String(it.prize || '').trim() || it.price);
        if (!items.length || items.some(it => !String(it.prize || '').trim() || !(Number(it.price) > 0))) return toast('Give every line a prize name and a price.');
        try { const r = await api('POST', '/cc/prizes/from-receipt', { expense_id: st.split.id, raffle: st.split.raffle || '', items }); st.split = null; toast(`${r.ids.length} prize${r.ids.length === 1 ? '' : 's'} added with ${m2(r.tax)} tax shared out. Assign the winners in the list.`); } catch (err) { return toast(err.message); }
        return vPrizes();
      }
    });
    P.addEventListener('change', e => {
      const sp = e.target.closest('[data-sp]');
      // Redraw only the split form, after focus has moved on, and put focus back where the person tabbed to.
      if (sp) {
        const [i, k] = sp.dataset.sp.split('|'); st.split.items[Number(i)][k] = sp.value;
        return setTimeout(() => {
          const f = document.getElementById('ccsplit'); if (!f) return;
          const to = document.activeElement && document.activeElement.dataset ? document.activeElement.dataset.sp : null;
          const x = st.d.receipts.find(r => r.id === st.split.id); const tmp = document.createElement('div'); tmp.innerHTML = splitForm(x);
          f.replaceWith(tmp.firstElementChild);
          if (to) { const n = document.querySelector(`#ccsplit [data-sp="${to}"]`); if (n) n.focus(); }
        }, 0);
      }
      if (e.target.id === 'cs-raf') { st.split.raffle = e.target.value; return; }
      const s = e.target.closest('[data-pptype]'); if (s) call(s.dataset.pptype, { type: s.value });
      const n = e.target.closest('[data-ppval]'); if (n) call(n.dataset.ppval, { value: n.value }, 'Cost saved.');
    });
  }

  // ================= HR report (Administrators) =================
  async function vHr() {
    const { get, esc, main } = C();
    const y = st.hy || Number(C().S.meta.today.slice(0, 4));
    const d = await get('/cc/hr-report?year=' + y);
    const M = m2; const T = d.totals;
    main.innerHTML = `${head('prizes', 'Money and prize value given to employees, for HR and Payroll.')}<div id="hrP" style="display:flex;flex-direction:column;gap:14px;margin-top:12px">
      <div style="display:flex;flex-wrap:wrap;gap:8px;align-items:center"><h2 style="flex:1;margin:0">Money and Prizes Given to Employees</h2><select class="input" id="hrY" style="width:auto" aria-label="Year">${[y + 1, y, y - 1, y - 2].filter(x => x <= Number(C().S.meta.today.slice(0, 4))).map(x => `<option ${x === y ? 'selected' : ''}>${x}</option>`).join('')}</select><button class="btn sm red" type="button" data-hrcsv>Download CSV</button></div>
      <div class="kpis"><div class="kpi"><span>Total</span><b>${M(T.total)}</b><small>${d.people.length} employee${d.people.length === 1 ? '' : 's'}</small></div><div class="kpi"><span>Cash</span><b>${M(T.cash)}</b></div><div class="kpi"><span>Gift Cards</span><b>${M(T.gift)}</b></div><div class="kpi"><span>Items</span><b>${M(T.item)}</b><small>Amazon items, tickets, other</small></div><div class="kpi"><span>Lead Payouts</span><b>${M(T.lead)}</b><small>paid${d.pendingLeadPay ? ` · ${M(d.pendingLeadPay)} pending` : ''}</small></div><div class="kpi"><span>Store Rewards</span><b>${M(T.store)}</b><small>at our cost</small></div></div>
      ${T.missing || d.unmatched.length ? `<div class="note">${T.missing ? `<b>${T.missing} prize${T.missing === 1 ? ' has' : 's have'} no cost entered</b>, so the totals are short. Add the cost on the Prizes tab. ` : ''}${d.unmatched.length ? `<b>${d.unmatched.length} prize${d.unmatched.length === 1 ? ' was' : 's were'} given to a typed name</b> (${d.unmatched.map(u => esc(u.name)).join(', ')}) and can't be tied to an employee. Use "Change winner" on the Prizes tab to pick them from the list.` : ''}</div>` : ''}
      <div class="panel" style="gap:10px"><h2>By Employee</h2>${d.people.length ? `<div class="tablewrap"><table class="stbl" style="min-width:820px"><thead><tr><th>Employee</th><th>Department</th><th class="num">Cash</th><th class="num">Gift Cards</th><th class="num">Items</th><th class="num">Lead Payouts</th><th class="num">Store</th><th class="num">Total</th></tr></thead><tbody>
        ${d.people.map(p => `<tr><td><b>${esc(p.name)}</b><br><small class="muted">#${esc(p.emp_no)}</small></td><td>${esc(p.dept)}</td>${['cash', 'gift', 'item', 'lead', 'store'].map(k => `<td class="num">${p[k] ? M(p[k]) : '<span class="muted">–</span>'}</td>`).join('')}<td class="num"><b>${M(p.total)}</b>${p.missing ? `<br><small class="muted">+${p.missing} without cost</small>` : ''}</td></tr>`).join('')}</tbody></table></div>` : `<p class="muted" style="margin:0">Nothing given to employees in ${y} yet.</p>`}</div>
      <small class="muted">Prizes count in the year they were handed out (or recorded, if not handed out yet), at full cost including their share of sales tax; the CSV also shows the price before tax and the tax share. Lead payouts count when marked paid. Store rewards are what CNB paid for the item. This report is a record only. Cash and gift cards given to employees are generally taxable wages regardless of amount (IRS, de minimis fringe benefits), so confirm how Payroll treats each kind with the CFO.</small></div>`;
    const P = document.getElementById('hrP');
    P.querySelector('#hrY').addEventListener('change', e => { st.hy = Number(e.target.value); vHr(); });
    P.querySelector('[data-hrcsv]').addEventListener('click', () => C().download('/cc/hr-report.csv?year=' + y, `money-and-prizes-to-employees-${y}.csv`));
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
    routes: [[/^#\/cc\/prizes$/, vPrizes], [/^#\/cc\/payouts$/, vPayouts], [/^#\/cc\/hr-report$/, vHr]],
    tools: () => [['ccprizes.hr', '#/cc/hr-report', 'doc', 'HR Report: Money and Prizes to Employees']],
    ccTabs: () => (C().can('ccprizes.view') ? [['prizes', '#/cc/prizes', 'Prizes', 50], ['payouts', '#/cc/payouts', 'Lead Payouts', 70]] : [])
  });
})();
