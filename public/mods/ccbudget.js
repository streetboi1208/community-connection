/* Culture Committee hub: Overview and Budgets & spending (event budgets with proposed / estimated / actual,
   receipts, Treasurer review then Administrator approval, close-out, "What we used", next year's budgets). Same screens and words as the
   preview (mockup v89). Members see percentages; dollars and receipts are for the Treasurer and the liaison. */
(function () {
  const C = () => window.CC;
  const STAGES = ['Draft', 'Submitted', 'Reviewed', 'Approved', 'Closed'];
  const STAGE_LABEL = { Draft: 'Propose', Submitted: 'Submitted', Reviewed: 'Treasurer Reviewed', Approved: 'Approved and Spending', Closed: 'Closed Out' };
  const st = { tab: 'home', exp: null, evnew: false, sf: '' };
  const money = n => '$' + Number(n || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const whole = n => money(n).replace(/\.\d\d$/, '');
  const pill = (s, rv) => `<span class="pill ${s === 'Approved' ? 'ok' : s === 'Submitted' ? 'warn' : ''}">${s === 'Submitted' ? (rv ? 'Reviewed · Waiting for Approval' : 'Waiting for Treasurer Review') : s}</span>`;
  const meter = (p, h) => `<div class="ccmeter" ${h ? `style="height:${h}px"` : ''}><i style="width:${Math.min(100, p)}%;background:${p > 100 ? 'var(--red)' : 'var(--navy)'}"></i></div>`;
  const md = (d, y) => C().fmtDate(d, { month: 'short', day: 'numeric', ...(y ? { year: 'numeric' } : {}) });
  (function css() { if (document.getElementById('ccbcss')) return; const s = document.createElement('style'); s.id = 'ccbcss'; s.textContent = '.ccflow{display:flex;flex-wrap:wrap;gap:6px}.ccflow span{font-size:12px;padding:4px 10px;border-radius:99px;background:var(--surface-2);color:var(--muted)}.ccflow span.on{background:var(--navy);color:#fff}'; document.head.appendChild(s); })();

  function shrink(file) {
    return new Promise((resolve, reject) => {
      const url = URL.createObjectURL(file); const im = new Image();
      im.onload = () => { const s = Math.min(1, 1600 / Math.max(im.width, im.height)); const cv = document.createElement('canvas'); cv.width = Math.round(im.width * s); cv.height = Math.round(im.height * s);
        const cx = cv.getContext('2d'); cx.fillStyle = '#fff'; cx.fillRect(0, 0, cv.width, cv.height); cx.drawImage(im, 0, 0, cv.width, cv.height); URL.revokeObjectURL(url); resolve(cv.toDataURL('image/jpeg', 0.85)); };
      im.onerror = () => { URL.revokeObjectURL(url); reject(new Error('That photo could not be read. Take a photo of the receipt, or use a JPG or PNG.')); };
      im.src = url;
    });
  }

  // ================= hub =================
  // Hub tabs: Overview and Budgets & spending live here; other hub modules add theirs with ccTabs: () => [[key, href, label, order]].
  // window.CC_CCHEAD(active, note) gives every hub page the same header and tabs.
  const hubTabs = () => [['home', '#/cc', 'Overview', 0], ['money', '#/cc/money', 'Budgets & Spending', 40]]
    .concat((window.CC_MODS || []).flatMap(m => (m.ccTabs ? m.ccTabs() : []))).sort((a, b) => a[3] - b[3]);
  window.CC_CCHEAD = (active, note) => {
    const { esc } = C(); const keys = hubTabs().map(t => t[0]);
    return `<div class="cchero"><div style="flex:1;min-width:220px"><span class="eyebrow" style="color:#ffd27a">Culture Committee · ${C().S.meta.today.slice(0, 4)}</span><h1>Committee Hub</h1><small>${note || ''}</small></div></div>
      <div class="notif">${hubTabs().map(([k, h, l]) => `<a class="chip" style="text-decoration:none" href="${h}" aria-pressed="${active === k}">${esc(l)}</a>`).join('')}${keys.includes('meet') ? '' : '<a class="chip" style="text-decoration:none" href="#/committee">Meetings</a>'}${['meet', 'subs', 'days', 'prizes', 'payouts'].every(k => keys.includes(k)) ? '' : '<a class="chip" style="text-decoration:none" href="/preview?view=cc">More hub tools <span class="xtag">Preview</span></a>'}</div>`;
  };
  async function vCC() {
    const { get, esc, main } = C();
    const d = await get('/cc/hub'); st.d = d;
    const fin = d.role.finance;
    st.tab = location.hash === '#/cc/money' ? 'money' : 'home';
    main.innerHTML = window.CC_CCHEAD(st.tab, fin ? (d.role.admin ? "You're the liaison: you see everything, including receipts and every event's dollars." : "You're the Treasurer: you review budgets and receipts. An Administrator approves them.") : 'Committee member view. Receipts and dollar detail are private.')
      + '<div id="ccbody"></div>';
    const body = main.querySelector('#ccbody');
    body.innerHTML = st.tab === 'money' ? (fin ? money_(d) : moneyMember(d)) : overview(d);
    wireHub(body, d);
    void esc;
  }
  function overview(d) {
    const { esc } = C(); const o = d.overview; const fin = d.role.finance;
    return `<div class="ccgrid"><div class="panel" style="gap:12px"><h2>Our Investment in People, ${o.year}</h2>
        <div style="display:flex;align-items:baseline;gap:10px;flex-wrap:wrap"><b style="font-family:var(--display);font-size:2.4rem;color:var(--navy)">${whole(o.perEmployeeMonth)}</b><span>per employee, per month</span></div>
        ${o.pct !== null ? `<div class="ccmeter" title="Budget used"><i style="width:${Math.min(100, o.pct)}%"></i><b style="left:${o.yrPct}%" title="How far we are through the year"></b></div>
        <small class="muted"><b>${o.pct}% of the annual budget used</b> with ${100 - o.yrPct}% of the year left. The red mark shows where we'd be if we spent evenly all year. ${o.pct <= o.yrPct ? "We're on pace or under." : "We're a little ahead of pace."}</small>` : `<small class="muted">${fin ? 'Set the annual budget under Budgets & spending to see how much is used.' : 'The annual budget hasn’t been set yet.'}</small>`}
        ${fin && d.budget !== null ? `<small class="muted">Totals: ${money(d.spent)} of ${money(d.budget)}. Members see the per-employee view and percentages, not dollar totals.</small>` : ''}</div>
      <div class="panel" style="gap:10px"><h2>What It Made Possible</h2><div class="ccimpact"><div><b>${o.impact.hours.toLocaleString('en-US')}</b><small>volunteer hours by employees</small></div><div><b>${o.impact.events.toLocaleString('en-US')}</b><small>events and service days</small></div><div><b>${o.impact.people.toLocaleString('en-US')}</b><small>employees took part</small></div><div><b>${o.impact.nonprofits.toLocaleString('en-US')}</b><small>nonprofits supported</small></div></div><small class="muted">From approved volunteer hours in Community Connection, ${o.year} so far.</small></div></div>
      <div class="panel" style="gap:10px"><h2>Where It Goes</h2>${o.whereItGoes.map((x, i) => `<div class="ccbar"><span><b>${esc(x.c)}</b><br><small class="muted">${esc(x.d)}</small></span><span class="track"><i style="width:${x.pct}%;background:${['#26337a', '#5b6aa8', '#2e8b57', '#e8a317', '#9aa0a6'][i]}"></i></span><b style="text-align:right">${x.pct}%</b></div>`).join('')}
        <small class="muted">Shown as a share of spending so the focus stays on priorities, not price tags. ${fin ? 'Dollar detail and receipts are under Budgets & spending.' : ''}</small></div>`;
  }
  function expForm(d, evId, lines) {
    const { esc } = C(); const e = st.exp;
    const evs = d.role.finance ? d.events.filter(x => x.status !== 'Closed') : d.eventsForReceipts || [];
    const ev = evs.find(x => x.id === +e.ev);
    const lineList = lines || (ev && ev.lines) || [];
    return `<div class="trbcard" style="border:2px solid var(--navy)" id="ccx"><div class="formgrid">
      <div class="field"><label for="cx-v">Vendor or what it was</label><input class="input" id="cx-v" placeholder="e.g. H-E-B" maxlength="120" value="${esc(e.v || '')}"></div>
      <div class="field"><label for="cx-a">Amount</label><input class="input" type="number" step="0.01" min="0.01" id="cx-a" value="${esc(e.a || '')}"></div>
      <div class="field"><label for="cx-d">Date</label><input class="input" type="date" id="cx-d" value="${esc(e.d || C().S.meta.today)}"></div>
      <div class="field"><label for="cx-c">Category</label><select class="input" id="cx-c">${d.cats.map(c => `<option ${e.c === c[0] ? 'selected' : ''}>${esc(c[0])}</option>`).join('')}</select></div>
      ${evId ? '' : `<div class="field"><label for="cx-e">Event</label><select class="input" id="cx-e"><option value="">None</option>${evs.map(v => `<option value="${v.id}" ${+e.ev === v.id ? 'selected' : ''}>${esc(v.name)}</option>`).join('')}</select></div>`}
      ${lineList.length ? `<div class="field"><label for="cx-l">Budget line</label><select class="input" id="cx-l"><option value="">Not sure</option>${lineList.map(l => `<option value="${l.id}" ${+e.l === l.id ? 'selected' : ''}>${esc(l.name)}</option>`).join('')}</select></div>` : ''}
      <div class="field"><label for="cx-p">Paid with</label><select class="input" id="cx-p">${d.pay.map(x => `<option ${e.p === x ? 'selected' : ''}>${x}</option>`).join('')}</select></div></div>
      <div class="trimgrow">${e.img ? `<img src="${e.img}" alt="">` : ''}<label class="btn sm ghost" style="cursor:pointer">🧾 ${e.img ? 'Change receipt' : 'Add receipt photo'}<input type="file" accept="image/*" id="cx-r" hidden></label><small class="muted">Required. A clear photo of the itemized receipt.</small></div>
      <div style="display:flex;gap:6px"><button class="btn sm red" type="button" id="cx-save">Save expense</button><button class="btn sm ghost" type="button" id="cx-x">Cancel</button></div></div>`;
  }
  function wireExpForm(root, d, evId, after) {
    const f = root.querySelector('#ccx'); if (!f) return;
    const keep = () => Object.assign(st.exp, { v: f.querySelector('#cx-v').value, a: f.querySelector('#cx-a').value, d: f.querySelector('#cx-d').value, c: f.querySelector('#cx-c').value,
      p: f.querySelector('#cx-p').value, l: (f.querySelector('#cx-l') || {}).value || '', ev: evId || (f.querySelector('#cx-e') || {}).value || '' });
    const ev = f.querySelector('#cx-e'); if (ev) ev.addEventListener('change', () => { keep(); st.exp.l = ''; after(false); });
    f.querySelector('#cx-r').addEventListener('change', async e => { const fl = e.target.files[0]; if (!fl) return; try { keep(); st.exp.img = await shrink(fl); after(false); } catch (err) { C().toast(err.message); } });
    f.querySelector('#cx-x').addEventListener('click', () => { st.exp = null; after(false); });
    f.querySelector('#cx-save').addEventListener('click', async b => {
      keep(); const x = st.exp;
      if (!x.img && !await C().ask('Save without a receipt? It stays as "Needs receipt" until you add one, and it can’t be approved before then.', { yes: 'Save without receipt', danger: false })) return;
      b.target.disabled = true;
      try {
        const r = await C().api('POST', '/cc/expenses', { vendor: x.v, amount: x.a, date: x.d, category: x.c, paid_with: x.p, event_id: x.ev || null, line_id: x.l || null, receipt: x.img || null });
        C().toast(r.status === 'Needs receipt' ? 'Saved. Add the receipt when you have it.' : 'Saved. The Treasurer reviews it, then an Administrator approves it.'); st.exp = null; after(true);
      } catch (err) { b.target.disabled = false; C().toast(err.message); }
    });
  }
  function expRow(x, fin) {
    const { esc } = C();
    const pic = x.has_receipt ? `<a class="ccrcpt" href="/api/cc/expenses/${x.id}/receipt" target="_blank" rel="noopener" title="Open receipt">🧾</a>` : '<span class="ccrcpt" title="No receipt yet">⚠️</span>';
    const act = x.status === 'Approved' ? '<span class="pill ok">Approved</span>' : x.status === 'Rejected' ? `<span class="pill" title="${esc(x.decision_note || '')}">Sent back</span>`
      : x.status === 'Needs receipt' ? `<label class="btn sm ghost" style="cursor:pointer">Add receipt<input type="file" accept="image/*" data-ccrcpt="${x.id}" hidden></label>`
        : fin && x.by_id !== C().S.me.id ? (C().roles().includes('admin') ? `<button class="btn sm red" type="button" data-ccappr="${x.id}">Approve</button>` : x.reviewed_on ? '<span class="pill warn">Reviewed · Waiting for Approval</span>' : `<button class="btn sm red" type="button" data-ccrv="${x.id}">Mark reviewed</button>`) + `<button class="btn sm ghost" type="button" data-ccrej="${x.id}">Send back</button>`
          : `<span class="pill warn">${x.reviewed_on ? 'Reviewed · Waiting for Approval' : 'Waiting for Review'}</span>`;
    return `<div class="ccag" style="align-items:center">${pic}<span style="flex:1;min-width:0"><b>${esc(x.vendor)}</b><br><small class="muted">${md(x.date)} · ${esc(x.category)}${x.event ? ' · ' + esc(x.event) + (x.line ? ': ' + esc(x.line) : '') : ''}${x.by ? ' · ' + esc(x.by) : ''}${x.paid_with ? ' · ' + esc(x.paid_with) : ''}${x.status === 'Rejected' && x.decision_note ? ' · ' + esc(x.decision_note) : ''}${x.reviewed_by_name && x.status === 'Pending approval' ? ' · Reviewed by ' + esc(x.reviewed_by_name) : ''}</small></span><b>${money(x.amount)}</b>${act}</div>`;
  }
  function wireExpRows(root, after) {
    const { api, toast } = C();
    root.querySelectorAll('[data-ccrv]').forEach(b => b.addEventListener('click', async () => { try { await api('POST', `/cc/expenses/${b.dataset.ccrv}/review`); toast('Marked reviewed. An Administrator approves it.'); after(); } catch (e) { toast(e.message); } }));
    root.querySelectorAll('[data-ccappr]').forEach(b => b.addEventListener('click', async () => { try { await api('POST', `/cc/expenses/${b.dataset.ccappr}/status`, { status: 'Approved' }); toast('Approved.'); after(); } catch (e) { toast(e.message); } }));
    root.querySelectorAll('[data-ccrej]').forEach(b => b.addEventListener('click', async () => {
      const note = prompt('Why is it going back? (The person who turned it in sees this.)'); if (!note) return; // eslint-disable-line no-alert
      try { await api('POST', `/cc/expenses/${b.dataset.ccrej}/status`, { status: 'Rejected', note }); toast('Sent back.'); after(); } catch (e) { toast(e.message); }
    }));
    root.querySelectorAll('[data-ccrcpt]').forEach(x => x.addEventListener('change', async () => { const fl = x.files[0]; if (!fl) return; try { await api('POST', `/cc/expenses/${x.dataset.ccrcpt}/receipt`, { receipt: await shrink(fl) }); toast('Receipt added. The Treasurer reviews it, then an Administrator approves it.'); after(); } catch (e) { toast(e.message); } }));
  }
  function moneyMember(d) {
    const { esc } = C();
    return `<div class="note">Event budgets show as % used. The Treasurer and liaison keep the receipts and dollar detail.</div>
      <div class="ccgrid">${d.events.map(e => `<a class="panel" style="gap:8px;text-decoration:none;color:inherit" href="#/cc/event/${e.id}"><b>${esc(e.name)}</b>${e.mine ? '<span class="pill ok" style="width:max-content">Your event: open to propose and track</span>' : ''}<small class="muted">${md(e.date)} · ${esc(e.category)}</small>${meter(e.pct)}<small>${e.pct}% of budget used</small></a>`).join('') || '<div class="panel muted">No event budgets yet.</div>'}</div>
      <div class="panel" style="gap:8px"><h2>Turn in a Receipt</h2><small class="muted">Spent your own money on a committee event? Snap the receipt The Treasurer reviews it and an Administrator approves the reimbursement.</small>${st.exp ? expForm(d) : '<div><button class="btn red sm" type="button" data-ccexpnew>Add a receipt</button></div>'}</div>
      ${d.myExpenses.length ? `<div class="panel" style="gap:8px"><h2>My Receipts</h2>${d.myExpenses.map(x => expRow(x, false)).join('')}</div>` : ''}`;
  }
  function money_(d) {
    const { esc } = C(); const y = d.overview.year;
    const ev = d.events.slice().sort((a, b) => a.date.localeCompare(b.date));
    const exps = d.expenses.filter(x => !st.sf || x.status === st.sf || (st.sf === 'open' && (x.status === 'Pending approval' || x.status === 'Needs receipt')));
    return `<div class="kpis"><div class="kpi"><span>Annual budget</span><b>${d.budget !== null ? whole(d.budget) : '—'}</b><small>${y}${d.budget === null ? ' · not set' : ''}</small></div><div class="kpi"><span>Spent</span><b>${whole(d.spent)}</b><small>${d.budget ? Math.round(d.spent / d.budget * 100) + '% used' : 'this year'}</small></div><div class="kpi"><span>Committed</span><b>${whole(d.committed)}</b><small>approved but not spent yet</small></div><div class="kpi"><span>Needs attention</span><b style="color:var(--red)">${d.needs}</b><small>receipts, approvals and budgets to review</small></div></div>
      ${d.role.admin ? `<div class="panel" style="gap:10px"><h2>Budget and Treasurer</h2><div class="formgrid"><div class="field"><label for="cs-b">${y} annual budget</label><input class="input" type="number" min="0" step="100" id="cs-b" value="${d.budget !== null ? d.budget : ''}" placeholder="e.g. 18000"></div>
        <div class="field"><label for="cs-t">Treasurer</label><select class="input" id="cs-t"><option value="">Not set</option>${d.members.map(m => `<option value="${m.id}" ${d.treasurer === m.name ? 'selected' : ''}>${esc(m.name)}</option>`).join('')}</select><small class="muted">The Treasurer reviews budgets and receipts and sees the dollar detail. Administrators approve. Members are people marked Culture Committee on their profile.</small></div></div><div><button class="btn sm red" type="button" id="cs-save">Save</button></div></div>` : ''}
      <div class="panel" style="gap:10px"><div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap"><h2 style="flex:1">Event Budgets</h2><button class="btn sm red" type="button" data-ccevnew>${st.evnew ? 'Cancel' : '+ New event budget'}</button></div>
        ${st.evnew ? `<div class="trbcard" style="border:2px solid var(--navy)"><div class="formgrid"><div class="field"><label for="ce-n">Name</label><input class="input" id="ce-n" placeholder="e.g. Teacher appreciation" maxlength="120"></div><div class="field"><label for="ce-k">Kind</label><select class="input" id="ce-k">${d.kinds.map(k => `<option>${k}</option>`).join('')}</select></div><div class="field"><label for="ce-d">Date</label><input class="input" type="date" id="ce-d"></div>
          <div class="field"><label for="ce-ld">Lead</label><select class="input" id="ce-ld"><option value="">No lead yet</option>${d.members.map(m => `<option value="${m.id}">${esc(m.name)}</option>`).join('')}</select></div><div class="field"><label for="ce-t">Budget category</label><select class="input" id="ce-t">${d.cats.map(c => `<option>${esc(c[0])}</option>`).join('')}</select></div></div>
          <div class="field"><label for="ce-l">Budget lines (optional)</label><input class="input" id="ce-l" placeholder="Food 300, Decorations 100, Prizes 100"></div><div><button class="btn sm red" type="button" id="ce-save">Create</button></div></div>` : ''}
        ${ev.length ? `<div class="tablewrap"><table class="stbl" style="min-width:720px"><thead><tr><th>Event</th><th>Date</th><th>Status</th><th class="num">Proposed</th><th class="num">Estimated</th><th class="num">Actual</th><th>Used</th></tr></thead><tbody>${ev.map(e => `<tr style="cursor:pointer" data-ccev="${e.id}"><td><a href="#/cc/event/${e.id}"><b>${esc(e.name)}</b></a><br><small class="muted">${esc(e.category)}${e.lead ? ' · ' + esc(e.lead) : ''}</small></td><td>${md(e.date, !e.date.startsWith(String(y)))}</td><td>${pill(e.status, e.reviewed)}</td><td class="num">${money(e.proposed)}</td><td class="num">${e.estimated !== null ? money(e.estimated) : '<small class="muted">—</small>'}</td><td class="num">${money(e.actual)}</td><td style="min-width:120px">${meter(e.pct, 10)}<small>${e.pct}%</small></td></tr>`).join('')}</tbody></table></div>` : '<p class="muted">No event budgets yet.</p>'}
        <small class="muted">Open an event to propose, approve, track receipts and close it out. Totals here add up as the team works.</small></div>
      <div class="panel" style="gap:10px"><div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap"><h2 style="flex:1">What We Used in ${y}</h2>${d.used.length ? `<button class="btn sm ghost" type="button" id="cc-usedcsv">Download CSV</button><button class="btn sm red" type="button" id="cc-nextall">Start ${y + 1} budgets from this list</button>` : ''}</div>
        <small class="muted">Builds itself as events close out: what each line actually cost and the team's note for next time. ${d.openPast ? `<b>${d.openPast} past event${d.openPast === 1 ? ' is' : 's are'} not closed out yet.</b>` : ''}</small>
        ${d.used.length ? `<div class="tablewrap"><table class="stbl" style="min-width:620px"><thead><tr><th>Event</th><th>Line</th><th class="num">Proposed</th><th class="num">Actual</th><th>Note for next year</th></tr></thead><tbody>${d.used.map(u => `<tr><td>${esc(u.event)}</td><td>${esc(u.line)}</td><td class="num">${money(u.proposed)}</td><td class="num">${money(u.actual)}</td><td><small>${esc(u.note || '')}</small></td></tr>`).join('')}</tbody></table></div>` : '<small class="muted">No events closed out yet this year.</small>'}</div>
      <div class="panel" style="gap:10px"><div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap"><h2 style="flex:1">All Expenses</h2><button class="btn sm red" type="button" data-ccexpnew>+ Add expense</button><button class="btn sm ghost" type="button" id="cc-csv">Download CSV</button></div>
        <div class="notif">${[['', 'All'], ['open', 'Needs attention'], ['Approved', 'Approved'], ['Rejected', 'Sent back']].map(([k, l]) => `<button class="chip" type="button" data-ccsf="${k}" aria-pressed="${st.sf === k}">${l}</button>`).join('')}</div>
        ${st.exp ? expForm(d) : ''}${exps.map(x => expRow(x, true)).join('') || '<small class="muted">No expenses here.</small>'}
        <small class="muted">Every expense needs a receipt. The Treasurer reviews it, an Administrator approves it, and nobody approves their own.</small></div>`;
  }
  function wireHub(body, d) {
    const { api, toast, download, go } = C(); const y = d.overview.year;
    const again = () => vCC();
    body.querySelectorAll('[data-ccexpnew]').forEach(b => b.addEventListener('click', () => { st.exp = {}; again(); }));
    wireExpForm(body, d, null, () => again());
    wireExpRows(body, again);
    body.querySelectorAll('[data-ccsf]').forEach(b => b.addEventListener('click', () => { st.sf = b.dataset.ccsf; again(); }));
    body.querySelectorAll('tr[data-ccev]').forEach(t => t.addEventListener('click', e => { if (e.target.closest('a')) return; go('#/cc/event/' + t.dataset.ccev); }));
    const nb = body.querySelector('[data-ccevnew]'); if (nb) nb.addEventListener('click', () => { st.evnew = !st.evnew; again(); });
    const ce = body.querySelector('#ce-save'); if (ce) ce.addEventListener('click', async () => {
      const lines = body.querySelector('#ce-l').value.split(',').map(s => s.trim()).filter(Boolean).map(s => { const m = /^(.*?)\s*\$?([\d.]+)$/.exec(s); return m ? { name: m[1] || 'Line', proposed: +m[2] } : { name: s, proposed: 0 }; });
      try { const r = await api('POST', '/cc/events', { name: body.querySelector('#ce-n').value, kind: body.querySelector('#ce-k').value, date: body.querySelector('#ce-d').value, lead_id: body.querySelector('#ce-ld').value || null, category: body.querySelector('#ce-t').value, lines }); st.evnew = false; toast('Event budget created.'); go('#/cc/event/' + r.id); } catch (e) { toast(e.message); }
    });
    const cs = body.querySelector('#cs-save'); if (cs) cs.addEventListener('click', async () => {
      try { await api('PUT', '/cc/settings', { year: y, budget: body.querySelector('#cs-b').value, treasurer_id: body.querySelector('#cs-t').value || null }); toast('Saved.'); again(); } catch (e) { toast(e.message); }
    });
    const csv = body.querySelector('#cc-csv'); if (csv) csv.addEventListener('click', () => download('/cc/expenses.csv?year=' + y, `committee-expenses-${y}.csv`));
    const ucsv = body.querySelector('#cc-usedcsv'); if (ucsv) ucsv.addEventListener('click', () => download('/cc/used.csv?year=' + y, `what-we-used-${y}.csv`));
    const na = body.querySelector('#cc-nextall'); if (na) na.addEventListener('click', async () => {
      if (!await C().ask(`Start ${y + 1} draft budgets for every closed-out ${y} event? Each line's proposed amount starts at what it actually cost this year.`, { yes: 'Start drafts', danger: false })) return;
      try { const r = await api('POST', '/cc/copy-next-all', { year: y }); toast(r.created ? `${r.created} draft budget${r.created === 1 ? '' : 's'} started for ${y + 1}.` : 'Every closed event was already copied.'); again(); } catch (e) { toast(e.message); }
    });
  }

  // ================= one event's budget =================
  async function vEvent(id) {
    const { get, esc, main } = C();
    const r = await get('/cc/events/' + id); const e = r.event;
    const back = `<a class="back" href="#/cc/money">${C().I.left}Budgets & Spending</a>`;
    st.tab = 'money';
    if (!r.full) {
      main.innerHTML = `${back}<div class="panel" style="gap:6px"><span class="eyebrow">${esc(e.kind)} · ${C().fmtDate(e.date, { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' })}</span><h2 style="margin:0">${esc(e.name)}</h2>${e.lead ? `<small class="muted">Lead: <b>${esc(e.lead)}</b></small>` : ''}</div>
        <div class="panel" style="gap:8px"><h2>Budget</h2>${meter(e.pct)}<small>${e.pct}% of budget used</small><div><a class="btn sm ghost" href="#/cc/money">Turn in a receipt</a></div></div>`;
      return;
    }
    const role = r.role; const own = role.finance || e.lead_id === C().S.me.id; const s = e.status;
    const editProp = own && (s === 'Draft' || s === 'Submitted'); const editEst = role.finance && s !== 'Closed'; const notes = s === 'Approved' || s === 'Closed';
    st.lines = e.lines.map(l => ({ ...l }));
    const base = e.estimated !== null ? e.estimated : e.proposed; const p = base ? Math.round(e.actual / base * 100) : 0;
    const left = v => (v >= 0 ? money(v) : `<b style="color:var(--red)">${money(-v)} over</b>`);
    const cell = (v, i, k, ed) => (ed ? `<input class="input" type="number" min="0" step="5" style="width:96px;text-align:right" data-cl="${i}|${k}" value="${v === null || v === undefined ? '' : v}" placeholder="${k === 'estimated' ? 'Same' : '0'}" aria-label="${k === 'proposed' ? 'Proposed' : 'Estimated'}">` : (v === null || v === undefined ? '<small class="muted">—</small>' : money(v)));
    const draw = () => {
      main.innerHTML = `${back}<div class="panel" style="gap:6px"><span class="eyebrow">${esc(e.kind)} · ${C().fmtDate(e.date, { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' })}</span><h2 style="margin:0">${esc(e.name)}</h2><small class="muted">Lead: <b>${esc(e.lead || 'not set')}</b> · ${esc(e.category)}</small></div>
      <div class="panel" style="gap:10px"><div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap"><h2 style="flex:1">Budget</h2>${pill(s, e.reviewed)}</div>
        <div class="ccflow">${STAGES.map((x, i) => `<span class="${STAGES.indexOf(s === 'Submitted' && e.reviewed ? 'Reviewed' : s) >= i ? 'on' : ''}">${i + 1}. ${STAGE_LABEL[x]}</span>`).join('')}</div>
        <div class="kpis" style="grid-template-columns:repeat(auto-fit,minmax(120px,1fr))"><div class="kpi"><span>Proposed</span><b>${money(e.proposed)}</b><small>What the team asked for</small></div><div class="kpi"><span>Estimated</span><b>${e.estimated !== null ? money(e.estimated) : '—'}</b><small>${e.estimated !== null ? 'Approved working budget' : 'Set when approved'}</small></div><div class="kpi"><span>Actual</span><b>${money(e.actual)}</b><small>From receipts</small></div><div class="kpi"><span>Left</span><b style="${base - e.actual < 0 ? 'color:var(--red)' : ''}">${base - e.actual < 0 ? '−' : ''}${money(Math.abs(base - e.actual))}</b><small>${p}% used</small></div></div>
        <div class="tablewrap"><table class="stbl" style="min-width:600px"><thead><tr><th>Line</th><th class="num">Proposed</th><th class="num">Estimated</th><th class="num">Actual</th><th class="num">Left</th>${notes ? '<th>Note for next year</th>' : ''}${editProp ? '<th></th>' : ''}</tr></thead><tbody>
        ${st.lines.map((l, i) => { const b = l.estimated === null || l.estimated === '' ? (+l.proposed || 0) : +l.estimated; return `<tr><td>${editProp ? `<input class="input" style="min-width:120px" data-cl="${i}|name" value="${esc(l.name)}" aria-label="Line name" maxlength="80">` : `<b>${esc(l.name)}</b>`}</td><td class="num">${cell(l.proposed, i, 'proposed', editProp)}</td><td class="num">${cell(l.estimated, i, 'estimated', editEst)}</td><td class="num">${money(l.actual || 0)}</td><td class="num">${left(b - (l.actual || 0))}</td>${notes ? `<td>${own ? `<input class="input" style="min-width:160px" data-cl="${i}|note" value="${esc(l.note || '')}" placeholder="e.g. Order less next time" maxlength="300">` : esc(l.note || '')}</td>` : ''}${editProp ? `<td><button class="btn sm ghost" type="button" data-clrm="${i}" aria-label="Remove line">✕</button></td>` : ''}</tr>`; }).join('')}
        ${e.unassigned ? `<tr><td><small class="muted">Not tied to a line</small></td><td></td><td></td><td class="num">${money(e.unassigned)}</td><td></td>${notes ? '<td></td>' : ''}${editProp ? '<td></td>' : ''}</tr>` : ''}
        <tr style="font-weight:700"><td>Total</td><td class="num">${money(e.proposed)}</td><td class="num">${e.estimated !== null ? money(e.estimated) : '—'}</td><td class="num">${money(e.actual)}</td><td class="num">${left(base - e.actual)}</td>${notes ? '<td></td>' : ''}${editProp ? '<td></td>' : ''}</tr></tbody></table></div>
        <div style="display:flex;gap:6px;flex-wrap:wrap">${editProp ? '<button class="btn sm ghost" type="button" id="cl-add">+ Add a line</button>' : ''}${editProp || editEst || (notes && own) ? '<button class="btn sm red" type="button" id="cl-save">Save budget</button>' : ''}</div>
        <small class="muted">Proposed is what the team asks for. Estimated is the working budget (blank means the same as proposed). The Treasurer reviews it and an Administrator approves it. Actual adds up automatically from approved and pending receipts tied to each line.</small>
        <div style="display:flex;gap:6px;flex-wrap:wrap">${s === 'Draft' && own ? '<button class="btn sm red" type="button" data-ccst="Submitted">Submit for approval</button>' : ''}${s === 'Submitted' && role.admin ? '<button class="btn sm red" type="button" data-ccst="Approved">Approve budget</button>' : ''}${s === 'Submitted' && role.finance && !role.admin && !e.reviewed ? '<button class="btn sm red" type="button" data-ccrev>Mark reviewed</button>' : ''}${s === 'Submitted' && role.finance ? '<button class="btn sm ghost" type="button" data-ccst="Draft">Send back</button>' : ''}${s === 'Submitted' ? `<small class="muted" style="align-self:center">${e.reviewed ? `Reviewed by ${C().esc(e.reviewed.by || 'the Treasurer')} on ${md(e.reviewed.at)}. ${role.admin ? 'Ready for your approval.' : 'Waiting for an Administrator to approve.'}` : role.admin ? 'The Treasurer hasn’t reviewed it yet. You can still approve it.' : role.finance ? 'Review it, then an Administrator approves it.' : 'The Treasurer reviews it, then an Administrator approves it.'}</small>` : ''}${s !== 'Draft' && s !== 'Submitted' && e.approved ? `<small class="muted" style="align-self:center">Approved by ${C().esc(e.approved.by || '')} on ${md(e.approved.at)}${e.reviewed ? ` · reviewed by ${C().esc(e.reviewed.by || '')}` : ''}</small>` : ''}${s === 'Approved' && own ? '<button class="btn sm red" type="button" data-ccst="Closed">Close out the event</button>' : ''}${s === 'Closed' && role.finance ? '<button class="btn sm ghost" type="button" data-ccst="Approved">Reopen</button><button class="btn sm red" type="button" id="cc-next">Copy to next year</button>' : ''}${role.finance && !r.expenses.length ? '<span style="flex:1"></span><button class="btn sm ghost" type="button" id="cc-del">Delete event</button>' : ''}</div>
        <h3 style="margin:0">Expenses and Receipts</h3>${r.expenses.map(x => expRow(x, role.finance)).join('') || '<small class="muted">No expenses yet.</small>'}
        ${s !== 'Closed' ? (st.exp ? expForm({ ...r, events: [e], role }, e.id, e.lines) : '<div><button class="btn sm red" type="button" data-ccexpnew>Add an expense</button></div>') : ''}</div>`;
      wireEvent();
    };
    const wireEvent = () => {
      const { api, toast, go } = C();
      main.querySelectorAll('[data-cl]').forEach(x => x.addEventListener('input', () => { const [i, k] = x.dataset.cl.split('|'); st.lines[+i][k] = k === 'name' || k === 'note' ? x.value : (x.value === '' ? null : +x.value); }));
      main.querySelectorAll('[data-clrm]').forEach(b => b.addEventListener('click', () => { st.lines.splice(+b.dataset.clrm, 1); draw(); }));
      const add = main.querySelector('#cl-add'); if (add) add.addEventListener('click', () => { st.lines.push({ name: '', proposed: 0, estimated: null, note: '', actual: 0 }); draw(); });
      const sv = main.querySelector('#cl-save'); if (sv) sv.addEventListener('click', async () => {
        try { await api('PUT', `/cc/events/${e.id}/lines`, { lines: st.lines.map(l => ({ id: l.id, name: l.name, proposed: l.proposed, estimated: l.estimated, note: l.note })) }); toast('Budget saved.'); vEvent(e.id); } catch (err) { toast(err.message); }
      });
      const rv = main.querySelector('[data-ccrev]'); if (rv) rv.addEventListener('click', async () => { try { await api('POST', `/cc/events/${e.id}/review`); toast('Marked reviewed. Administrators get a notification to approve it.'); vEvent(e.id); } catch (err) { toast(err.message); } });
      main.querySelectorAll('[data-ccst]').forEach(b => b.addEventListener('click', async () => {
        const to = b.dataset.ccst;
        if (to === 'Closed' && !await C().ask('Close out this event? Add any notes for next year first. The Treasurer can reopen it.', { yes: 'Close out', danger: false })) return;
        try { await api('POST', `/cc/events/${e.id}/status`, { status: to }); toast(to === 'Submitted' ? 'Submitted. The Treasurer reviews it, then an Administrator approves it.' : to === 'Approved' ? (s === 'Closed' ? 'Reopened.' : 'Budget approved.') : to === 'Closed' ? 'Closed out. It shows in "What we used".' : 'Sent back to the lead.'); vEvent(e.id); } catch (err) { toast(err.message); }
      }));
      const nx = main.querySelector('#cc-next'); if (nx) nx.addEventListener('click', async () => { try { const x = await api('POST', `/cc/events/${e.id}/copy-next`); toast('Next year\'s draft is ready.'); go('#/cc/event/' + x.id); } catch (err) { toast(err.message); } });
      const del = main.querySelector('#cc-del'); if (del) del.addEventListener('click', async () => { if (!await C().ask('Delete this event budget? This can’t be undone.')) return; try { await api('DELETE', '/cc/events/' + e.id); toast('Deleted.'); go('#/cc/money'); } catch (err) { toast(err.message); } });
      main.querySelectorAll('[data-ccexpnew]').forEach(b => b.addEventListener('click', () => { st.exp = { ev: e.id }; draw(); }));
      wireExpForm(main, { ...r, events: [e] }, e.id, saved => (saved ? vEvent(e.id) : draw()));
      wireExpRows(main, () => vEvent(e.id));
    };
    st.exp = null;
    draw();
  }

  window.CC_MODS.push({
    name: 'ccbudget',
    routes: [[/^#\/cc$/, vCC], [/^#\/cc\/money$/, vCC], [/^#\/cc\/event\/(\d+)$/, vEvent]],
    links: { cc: () => (C().can('cc.member') ? '#/cc' : null) },
    tools: () => [['cc.finance', '#/cc', 'people', 'Committee Budgets']]
  });
})();
