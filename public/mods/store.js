/* Rewards store: employee Rewards page (points, how you earn, raffle, store, my requests) and the admin back office
   (Inventory, Requests, Reports, item editor). Same screens and words as the preview (mockup v89). No payroll wording. */
(function () {
  const C = () => window.CC;
  const st = { confirm: null, size: {}, tab: 'inv', recv: null, of: 'open', send: null, per: 'month' };
  const money = n => '$' + Number(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const pts = n => C().n2(n);
  const SAMPLE = '<span class="pill warn" title="Sample item to show the idea. Not redeemable.">Sample</span>';
  const TAXNOTE = 'Gift cards are generally taxable to the employee, like cash. Confirm the tax treatment with Payroll before gift cards go live.';
  const art = it => (it.hasPhoto ? `<img src="/api/store/items/${it.id}/photo" alt="${C().esc(it.name)}" loading="lazy" style="width:100%;height:100%;object-fit:cover">`
    : `<span style="display:flex;flex-direction:column;align-items:center;justify-content:center;gap:6px;height:100%;color:var(--navy);font-weight:700;text-align:center;padding:10px">${(C().I.gift || '').replace('<svg', '<svg style="width:40px;height:40px"')}<small>${C().esc(it.name)}</small></span>`);

  // ================= employees: Rewards =================
  async function vRewards() {
    const { get, esc, band, fmtDate } = C();
    const [d, rf] = await Promise.all([get('/store'), get('/raffle').catch(() => ({ raffle: null }))]);
    const R = rf.raffle; const bal = d.points.balance;
    C().main.innerHTML = '<div id="rwP">' + band(`<p class="xhello">Your points</p><div class="xtally"><strong>${pts(bal)}</strong><span>points to spend</span></div>
        <p style="margin:6px 0 0;opacity:.9">Earn points by volunteering and showing up for the community. Spend them on gift cards and employee-only CNB gear.</p>
        ${R && R.eligible ? `<div class="xtwin"><div><b>${R.myEntries}</b><small>${esc(R.title)} raffle entries</small></div><div><b>${pts(d.points.earned)}</b><small>earned since ${fmtDate(d.points.from, { month: 'short', day: 'numeric', year: 'numeric' })}</small></div></div>` : `<div class="xtwin"><div><b>${pts(d.points.earned)}</b><small>earned since ${fmtDate(d.points.from, { month: 'short', day: 'numeric', year: 'numeric' })}</small></div><div><b>${pts(d.points.spent)}</b><small>spent</small></div></div>`}`)
      + `<div class="xlist" style="margin-top:12px"><a href="#/points">${C().ic('star')}<span class="xtx"><b>Points History</b><small>Every point you've earned, by year</small></span>${C().chev()}</a></div>
      <div class="detail even" style="margin-top:12px">
        <div class="panel"><h2>How You Earn</h2><div class="summary">${d.rules.map(([a, b]) => `<div><span>${esc(a)}</span><b>${esc(b)}</b></div>`).join('')}</div><small class="muted">Points only count for tracked hours: check in and out at the event, or log your time after. No tracked hours, no points. <a href="#/points">See your points history</a></small></div>
        ${R ? `<div class="panel"><div class="eyebrow">Raffle · ${esc(R.range)}</div><h2>${esc(R.title)}: ${esc(R.prize)}</h2><p class="desc muted" style="font-size:.88rem">${esc(R.ruleHint)}. If you win, your other entries come out of the drawing.</p>${R.eligible ? `<div class="note ok">You have <b>${R.myEntries} entr${R.myEntries === 1 ? 'y' : 'ies'}</b>.${R.draw ? ` Drawing is live on ${fmtDate(R.draw, { month: 'short', day: 'numeric' })}.` : ''}</div>` : ''}</div>` : ''}
      </div>
      <section class="xsec"><div class="xsh"><h2>Store</h2></div>
      ${d.items.some(it => it.sample) ? '<div class="note" style="margin-bottom:10px">Items tagged <b>Sample</b> show the idea and can\'t be redeemed. Only people who run the store see them. Remove them from Rewards Store in the Admin Desk.</div>' : ''}
      ${d.items.length ? `<div class="store" style="grid-template-columns:repeat(auto-fill,minmax(150px,1fr))">${d.items.map(it => {
        const short = Math.max(0, it.points - bal); const need = it.sizes.length && !st.size[it.id];
        return `<div class="item"><div class="ph">${art(it)}</div><div class="in"><b>${esc(it.name)}</b>${it.sample ? `<span style="align-self:flex-start">${SAMPLE}</span>` : ''}<small class="muted">${esc(it.sub)}</small>
          ${it.sizes.length && it.stock && !short ? `<select class="input" data-size="${it.id}" aria-label="Size for ${esc(it.name)}" style="padding:6px"><option value="">Pick a size</option>${it.sizes.map(z => `<option ${st.size[it.id] === z ? 'selected' : ''}>${esc(z)}</option>`).join('')}</select>` : ''}
          <div style="display:flex;align-items:center;gap:8px;margin-top:auto"><span class="cost">${pts(it.points)} pts</span><span class="muted" style="font-size:.75rem;margin-left:auto">${it.stock ? it.stock + ' left' : 'Out of stock'}</span></div>
          ${st.confirm === it.id ? `<div style="display:flex;gap:6px"><button class="btn sm red" type="button" data-doredeem="${it.id}">Redeem ${pts(it.points)} pts</button><button class="btn sm ghost" type="button" data-keep>Cancel</button></div>`
            : it.sample ? '<button class="btn sm" type="button" disabled>Sample only</button>'
            : `<button class="btn sm" type="button" data-redeem="${it.id}" ${!it.stock || short || need ? 'disabled' : ''}>${!it.stock ? 'Out of stock' : short ? 'Need ' + pts(short) + ' more' : need ? 'Pick a size' : 'Redeem'}</button>`}
        </div></div>`;
      }).join('')}</div>` : '<div class="empty">The store is being stocked. Check back soon.</div>'}
      <small class="muted">Rewards are handed out by the Culture Committee. You'll get a notice when yours is on the way.</small></section>
      ${d.orders.length ? `<section class="xsec"><div class="xsh"><h2>Your Requests</h2></div><div class="list">${d.orders.map(o => `<div class="row"><div class="grow"><b>${esc(o.item_name)}${o.size ? ' · size ' + esc(o.size) : ''}</b><br><small class="muted">#${o.id} · ${new Date(o.created_at).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })} · ${pts(o.points)} pts${o.sent_date ? ` · sent ${fmtDate(o.sent_date, { month: 'short', day: 'numeric' })} by ${esc(o.sent_method)}` : ''}</small></div><span class="pill ${o.status === 'Delivered' ? 'ok' : o.status === 'Cancelled' ? '' : 'warn'}">${o.status === 'Cancelled' ? 'Cancelled, points returned' : o.status}</span></div>`).join('')}</div></section>` : ''}</div>`;
    const P = document.getElementById('rwP');
    P.addEventListener('change', e => { const s = e.target.closest('[data-size]'); if (s) { st.size[s.dataset.size] = s.value; vRewards(); } });
    P.addEventListener('click', async e => {
      const b = e.target.closest('button'); if (!b || b.disabled) return;
      if (b.dataset.redeem) { st.confirm = Number(b.dataset.redeem); return vRewards(); }
      if (b.dataset.keep !== undefined) { st.confirm = null; return vRewards(); }
      if (b.dataset.doredeem) {
        b.disabled = true;
        const id = Number(b.dataset.doredeem);
        try { const r = await C().api('POST', '/store/redeem', { item_id: id, size: st.size[id] || null }); st.confirm = null; C().toast(`Requested (#${r.order}). The Culture Committee will get it to you.`); vRewards(); }
        catch (err) { C().toast(err.message); st.confirm = null; vRewards(); }
      }
    });
  }

  // ================= admin: store back office =================
  const sRange = (k, today) => { const t = new Date(today + 'T12:00:00'), y = t.getFullYear(), m = t.getMonth(); const f = k === 'month' ? new Date(y, m, 1) : k === 'quarter' ? new Date(y, m - m % 3, 1) : k === 'year' ? new Date(y, 0, 1) : new Date(2000, 0, 1); return f.getFullYear() + '-' + String(f.getMonth() + 1).padStart(2, '0') + '-' + String(f.getDate()).padStart(2, '0'); };
  const sPerLbl = (k, today) => { const t = new Date(today + 'T12:00:00'); return k === 'month' ? t.toLocaleDateString('en-US', { month: 'long', year: 'numeric' }) : k === 'quarter' ? 'Q' + (Math.floor(t.getMonth() / 3) + 1) + ' ' + t.getFullYear() : k === 'year' ? String(t.getFullYear()) : 'All time'; };
  const SPER = [['month', 'This month'], ['quarter', 'This quarter'], ['year', 'This year'], ['all', 'All time']];
  const level = it => (it.stock <= 0 ? ['Out', 'bad'] : it.stock <= it.low_alert ? ['Low', 'warn'] : ['OK', 'ok']);
  let D = null;
  async function vStoreAdmin() {
    const { get, esc, I, fmtDate } = C();
    D = await get('/admin/store');
    const today = D.today; const tab = st.tab;
    const real = D.items.filter(it => !it.sample);
    const lowN = real.filter(it => it.active && level(it)[0] !== 'OK').length; const openN = D.orders.filter(o => o.status === 'Requested').length;
    const tabs = `<div class="notif">${[['inv', 'Inventory' + (lowN ? ' (' + lowN + ' low)' : '')], ['ord', 'Requests' + (openN ? ' (' + openN + ' new)' : '')], ['rep', 'Reports']].map(([k, l]) => `<button class="chip" type="button" data-stab="${k}" aria-pressed="${tab === k}">${l}</button>`).join('')}</div>`;
    const day = iso => fmtDate(iso, { month: 'short', day: 'numeric' });
    let body = '';
    if (tab === 'inv') {
      const val = real.reduce((a, it) => a + Math.max(0, it.stock) * it.unit_cost, 0);
      const f30 = new Date(today + 'T12:00:00'); f30.setDate(f30.getDate() - 29); const from30 = f30.toISOString().slice(0, 10);
      const rc = st.recv; const rit = rc && D.items.find(x => x.id === rc.id);
      body = `<div class="kpis"><div class="kpi"><b>${real.reduce((a, it) => a + Math.max(0, it.stock), 0)}</b><span>Items on the shelf</span></div><div class="kpi"><b>${money(val)}</b><span>Value on hand, at cost</span></div><div class="kpi"><b>${lowN}</b><span>Low or out of stock</span></div><div class="kpi"><b>${money(D.orders.filter(o => o.date >= from30 && o.status !== 'Cancelled').reduce((a, o) => a + o.unit_cost, 0))}</b><span>Cost of rewards, last 30 days</span></div></div>
      <div style="display:flex;gap:8px;flex-wrap:wrap"><a class="btn red" href="#/admin/store/item/new">${I.plus.replace('<svg', '<svg width="18" height="18"')}Add a reward</a>${D.samples ? `<button class="btn ghost" type="button" id="sSampRm">Remove all samples (${D.samples})</button>` : '<button class="btn ghost" type="button" id="sSampAdd">Show sample items</button>'}</div>
      <div class="note ok">Point value: <b>1 point = ${money(D.dollarsPerPoint)}</b>. Price a reward at what the bank pays ÷ ${money(D.dollarsPerPoint)}, using the lowest cost (a $25 gift card = ${pts(25 / D.dollarsPerPoint)} points).</div>
      <div class="note">${TAXNOTE}</div>
      ${D.samples ? `<small class="muted">${D.samples} sample item${D.samples > 1 ? 's are' : ' is'} in the store to show the idea. Samples aren't counted in the totals above, can't be redeemed, and only people who run the store see them.</small>` : ''}
      ${rit ? `<div class="panel" style="gap:10px"><h2>${rc.mode === 'recv' ? 'Receive Stock' : 'Adjust Count'}: ${esc(rit.name)}</h2><div class="formgrid">
        <div class="field"><label for="sr-q">${rc.mode === 'recv' ? 'How many came in' : 'Actual count on the shelf'}</label><input class="input" type="number" min="0" id="sr-q" value="${rc.mode === 'recv' ? '' : rit.stock}"></div>
        ${rc.mode === 'recv' ? `<div class="field"><label for="sr-c">Cost per item ($)</label><input class="input" type="number" min="0" step="0.01" id="sr-c" value="${rit.unit_cost}"></div>` : ''}
        <div class="field span"><label for="sr-n">Note</label><input class="input" id="sr-n" maxlength="200" placeholder="${rc.mode === 'recv' ? 'e.g. Vendor invoice 4471' : 'e.g. Quarterly count, 2 damaged'}"></div></div>
        <div style="display:flex;gap:8px"><button class="btn red" type="button" id="srSave">Save</button><button class="btn ghost" type="button" id="srCancel">Cancel</button></div></div>` : ''}
      <div class="panel" style="padding:0;overflow:auto"><table class="stbl"><thead><tr><th>Reward</th><th>On shelf</th><th>Not yet delivered</th><th>Low alert at</th><th>Cost each</th><th>Value</th><th>Points</th><th></th></tr></thead><tbody>
      ${D.items.map(it => { const [l, c] = level(it); return `<tr><td><b>${esc(it.name)}</b>${it.sample ? ' ' + SAMPLE : ''}${it.active ? '' : ' <span class="pill">Hidden</span>'}<br><small class="muted">${esc(it.sku || '')}${it.sizes.length ? ' · sizes ' + it.sizes.map(esc).join(', ') : ''}</small></td><td><b>${it.stock}</b> <span class="pill ${c}">${l}</span></td><td>${it.undelivered}</td><td><input class="input" type="number" min="0" data-slow="${it.id}" value="${it.low_alert}" style="width:70px;padding:6px" aria-label="Low stock alert for ${esc(it.name)}"></td><td>${money(it.unit_cost)}</td><td>${money(Math.max(0, it.stock) * it.unit_cost)}</td><td>${pts(it.points)}</td><td style="white-space:nowrap"><button class="btn sm" type="button" data-srecv="recv|${it.id}">Receive</button> <button class="btn sm ghost" type="button" data-srecv="adj|${it.id}">Adjust</button> <a class="btn sm ghost" href="#/admin/store/item/${it.id}">Edit</a></td></tr>`; }).join('') || '<tr><td colspan="8" class="muted">No rewards yet. Add one to open the store.</td></tr>'}</tbody></table></div>
      <small class="muted">"On shelf" drops the moment someone redeems, so employees never order something you don't have. When an item reaches its alert level, the Culture Committee and Administrators get a low-stock notice.</small>
      <div class="panel"><h2>Stock History</h2><div class="list">${D.log.map(x => `<div class="row"><div class="grow"><b>${x.qty > 0 ? '+' : ''}${x.qty} ${esc(x.item)}</b><br><small class="muted">${fmtDate(x.date, { month: 'short', day: 'numeric', year: 'numeric' })} · ${esc(x.note)} · ${esc(x.by || '')}</small></div>${x.unit != null ? `<span class="muted">${money(x.unit)} each · ${money(x.unit * Math.abs(x.qty))}</span>` : ''}</div>`).join('') || '<div class="muted">Nothing received or counted yet.</div>'}</div></div>
      ${C().roles().includes('admin') ? `<div class="panel" style="gap:10px"><h2>Points Balance and Value</h2><div class="formgrid"><div class="field"><label for="spf">Points count from</label><input class="input" type="date" id="spf" value="${D.pointsFrom}"><small class="muted">Points earned before this date don't count toward what employees can spend.</small></div>
        <div class="field"><label for="sdpp">Dollars per point ($)</label><input class="input" type="number" min="0.25" step="0.25" id="sdpp" value="${D.dollarsPerPoint}"><small class="muted">Used to suggest a points price from what an item costs. Changing it doesn't reprice existing rewards. Employees don't see dollar values.</small></div></div><button class="btn sm" type="button" id="spfSave" style="align-self:flex-start">Save</button></div>` : ''}`;
    }
    if (tab === 'ord') {
      const f = st.of; const l = D.orders.filter(o => f === 'all' || (f === 'open' ? o.status === 'Requested' || o.status === 'Sent' : o.status === f));
      body = `<div class="notif">${[['open', 'Open'], ['Requested', 'New'], ['Sent', 'Sent'], ['Delivered', 'Delivered'], ['all', 'All']].map(([k, lb]) => `<button class="chip" type="button" data-sof="${k}" aria-pressed="${f === k}">${lb}</button>`).join('')}</div>
      <div class="list">${l.map(o => `<div class="row" style="flex-wrap:wrap;gap:10px"><div class="grow" style="min-width:220px"><b>#${o.id} · ${esc(o.item)}${o.size ? ' · size ' + esc(o.size) : ''}</b><br><small class="muted">${esc(o.name)} · ${esc(o.market)} · requested ${day(o.date)} · ${pts(o.points)} pts · cost ${money(o.unit_cost)}${o.sent ? `<br>${o.status === 'Delivered' ? 'Delivered' : 'Sent'} ${day(o.sent.date)} by ${esc(o.sent.method)}${o.sent.ref ? ' (' + esc(o.sent.ref) + ')' : ''} · logged by ${esc(o.sent.by || '')}${o.done && o.done !== o.sent.date ? ' · arrived ' + day(o.done) : ''}` : ''}${o.cancel_note ? '<br>' + esc(o.cancel_note) : ''}</small></div>
        <span class="pill ${o.status === 'Requested' ? 'warn' : o.status === 'Delivered' ? 'ok' : ''}">${o.status}</span>
        ${o.status === 'Requested' ? `<button class="btn sm red" type="button" data-sost="${o.id}|Sent">Mark sent</button><button class="btn sm ghost" type="button" data-sost="${o.id}|Delivered">Delivered</button>` : o.status === 'Sent' ? `<button class="btn sm red" type="button" data-sost="${o.id}|Delivered">Mark delivered</button>` : ''}
        ${o.status === 'Requested' || o.status === 'Sent' ? `<button class="btn sm ghost" type="button" data-sprint="${o.id}">Print packing slip</button><button class="btn sm ghost" type="button" data-scan="${o.id}">Cancel and refund</button>` : ''}
        ${st.send && st.send.id === o.id ? `<div class="panel" style="width:100%;gap:10px;padding:12px;background:var(--bg)"><b>${st.send.to === 'Delivered' ? 'Log delivery' : 'Log how it was sent'}</b><div class="formgrid">${st.send.to === 'Delivered' && o.sent ? '' : `<div class="field"><label for="ss-m">How</label><select class="input" id="ss-m">${D.methods.map(m => `<option ${(st.send.to === 'Delivered' ? 'In person' : 'Branch courier') === m ? 'selected' : ''}>${m}</option>`).join('')}</select></div>`}
          <div class="field"><label for="ss-d">Date</label><input class="input" type="date" id="ss-d" value="${today}" max="${today}"></div>${st.send.to === 'Delivered' && o.sent ? '' : `<div class="field span"><label for="ss-r">Tracking number or note (optional)</label><input class="input" id="ss-r" maxlength="200" placeholder="e.g. USPS 9400 1000 0000 0000, or 'left with branch manager'"></div>`}</div>
          <div style="display:flex;gap:8px"><button class="btn sm red" type="button" id="ssSave">Save</button><button class="btn sm ghost" type="button" id="ssCancel">Cancel</button></div></div>` : ''}</div>`).join('') || '<div class="empty">Nothing here.</div>'}</div>
      <small class="muted">Print a packing slip for each new request. Mark it Sent when it goes out (branch courier, interoffice or mail) and Delivered when it arrives, or Delivered right away if you hand it over in person. Cancel and refund puts the item back on the shelf and returns the points. The employee gets a notice each step.</small>`;
    }
    if (tab === 'rep') {
      const per = st.per; const from = sRange(per, today);
      const l = D.orders.filter(o => o.date >= from && o.status !== 'Cancelled');
      const sl = D.orders.filter(o => o.sent && o.status !== 'Cancelled' && o.sent.date >= from).sort((a, b) => b.sent.date.localeCompare(a.sent.date));
      const sc = sl.reduce((a, o) => a + o.unit_cost, 0);
      const bm = {}; sl.forEach(o => { const m = o.sent.method; (bm[m] = bm[m] || { n: 0 }); bm[m].n++; });
      const by = {}; l.forEach(o => { const k = o.item; (by[k] = by[k] || { n: 0, c: 0, sz: {} }); by[k].n++; by[k].c += o.unit_cost; if (o.size) by[k].sz[o.size] = (by[k].sz[o.size] || 0) + 1; });
      const mk = {}; l.forEach(o => { mk[o.market] = (mk[o.market] || 0) + 1; });
      body = `<div class="notif">${SPER.map(([k, lb]) => `<button class="chip" type="button" data-sper="${k}" aria-pressed="${per === k}">${lb}</button>`).join('')}<button class="btn sm" type="button" id="srepCsv" style="margin-left:auto">Download report (Excel)</button></div>
      <div class="kpis"><div class="kpi"><b>${l.length}</b><span>Rewards requested</span></div><div class="kpi"><b>${sl.length}</b><span>Items sent</span></div><div class="kpi"><b>${money(sc)}</b><span>Cost of items sent</span></div><div class="kpi"><b>${pts(l.reduce((a, o) => a + o.points, 0))}</b><span>Points spent</span></div><div class="kpi"><b>${l.filter(o => o.status === 'Requested' || o.status === 'Sent').length}</b><span>Not yet delivered</span></div></div>
      <div class="detail even"><div class="panel"><h2>What's Being Requested</h2><div class="summary">${Object.entries(by).sort((a, b) => b[1].n - a[1].n).map(([k, v]) => `<div><span>${esc(k)}${Object.keys(v.sz).length ? ' <small class="muted">(' + Object.entries(v.sz).map(([z, n]) => esc(z) + ' ×' + n).join(', ') + ')</small>' : ''}</span><b>${v.n} · ${money(v.c)}</b></div>`).join('') || '<div><span>No requests in this period</span><b>0</b></div>'}</div></div>
        <div class="panel"><h2>By Market</h2><div class="summary">${Object.entries(mk).map(([m, n]) => `<div><span>${esc(m)}</span><b>${n}</b></div>`).join('') || '<div><span>None</span><b>0</b></div>'}</div></div></div>
      <div class="panel" style="gap:10px;padding:0;overflow:auto"><div style="padding:16px 16px 0;display:flex;flex-wrap:wrap;gap:8px;align-items:baseline"><h2 style="margin:0;flex:1">Items Sent · ${sPerLbl(per, today)}</h2><span class="muted">${Object.entries(bm).map(([m, v]) => esc(m) + ' ' + v.n).join(' · ')}</span></div>
        <table class="stbl"><thead><tr><th>Sent</th><th>Request</th><th>Employee</th><th>Reward</th><th>How</th><th>Delivered</th><th style="text-align:right">Cost</th></tr></thead><tbody>
        ${sl.map(o => `<tr><td>${fmtDate(o.sent.date, { month: 'short', day: 'numeric', year: 'numeric' })}</td><td>#${o.id}</td><td>${esc(o.name)}<br><small class="muted">${esc(o.market)}</small></td><td>${esc(o.item)}${o.size ? ' (' + esc(o.size) + ')' : ''}</td><td>${esc(o.sent.method)}${o.sent.ref ? '<br><small class="muted">' + esc(o.sent.ref) + '</small>' : ''}</td><td>${o.done ? day(o.done) : '<span class="pill warn">On the way</span>'}</td><td style="text-align:right">${money(o.unit_cost)}</td></tr>`).join('') || '<tr><td colspan="7" class="muted">Nothing sent in this period.</td></tr>'}
        ${sl.length ? `<tr><td colspan="6"><b>Total, ${sl.length} item${sl.length > 1 ? 's' : ''}</b></td><td style="text-align:right"><b>${money(sc)}</b></td></tr>` : ''}</tbody></table></div>`;
    }
    C().main.innerHTML = `<div id="saP"><a class="back" href="#/admin">${I.left}Admin Desk</a><div style="display:flex;flex-wrap:wrap;gap:10px;align-items:center"><div style="flex:1;min-width:220px"><h1>Rewards Store</h1><p class="muted" style="margin:0">Stock, cost, requests and reports for the points store.</p></div>${lowN ? `<span class="pill warn">${lowN} item${lowN > 1 ? 's' : ''} low or out</span>` : ''}</div>${tabs}${body}</div>`;
    wireAdmin();
  }
  function slip(o) {
    const { esc } = C();
    const w = window.open('', '_blank', 'width=420,height=560'); if (!w) return C().toast('Allow pop-ups to print the packing slip.');
    w.document.write(`<!doctype html><title>Packing slip #${o.id}</title><body style="font:15px/1.5 system-ui,sans-serif;padding:24px;max-width:360px"><h2 style="margin:0">Community Connection</h2><p style="margin:0 0 12px;color:#555">Rewards store · packing slip</p>
      <p><b>Request #${o.id}</b><br>${esc(o.date)}</p><p><b>For:</b> ${esc(o.name)}<br><b>Market:</b> ${esc(o.market)}</p><p style="font-size:18px"><b>${esc(o.item)}</b>${o.size ? '<br>Size: ' + esc(o.size) : ''}</p>
      <p style="margin-top:28px;border-top:1px solid #999;padding-top:6px">Handed out by the Culture Committee</p></body>`);
    w.document.close(); w.focus(); w.print();
  }
  function wireAdmin() {
    const { api, toast, ask, download } = C();
    const P = document.getElementById('saP'); if (!P) return;
    P.addEventListener('change', async e => {
      const lo = e.target.closest('[data-slow]'); if (!lo) return;
      try { await api('PATCH', `/admin/store/items/${lo.dataset.slow}/low`, { low_alert: Number(lo.value) }); toast('Saved.'); } catch (err) { toast(err.message); }
    });
    P.addEventListener('click', async e => {
      const b = e.target.closest('button'); if (!b || b.disabled) return;
      if (b.dataset.stab) { st.tab = b.dataset.stab; st.recv = null; st.send = null; return vStoreAdmin(); }
      if (b.dataset.sof) { st.of = b.dataset.sof; return vStoreAdmin(); }
      if (b.dataset.sper) { st.per = b.dataset.sper; return vStoreAdmin(); }
      if (b.dataset.srecv) { const [mode, id] = b.dataset.srecv.split('|'); st.recv = { mode, id: Number(id) }; await vStoreAdmin(); const q = document.getElementById('sr-q'); if (q) q.focus(); return; }
      if (b.id === 'srCancel') { st.recv = null; return vStoreAdmin(); }
      if (b.id === 'srSave') {
        const body = { mode: st.recv.mode, qty: Number(document.getElementById('sr-q').value), note: document.getElementById('sr-n').value };
        const c = document.getElementById('sr-c'); if (c) body.unit_cost = c.value;
        try { await api('POST', `/admin/store/items/${st.recv.id}/stock`, body); st.recv = null; toast('Saved.'); vStoreAdmin(); } catch (err) { toast(err.message); }
        return;
      }
      if (b.dataset.sost) { const [id, to] = b.dataset.sost.split('|'); st.send = { id: Number(id), to }; return vStoreAdmin(); }
      if (b.id === 'ssCancel') { st.send = null; return vStoreAdmin(); }
      if (b.id === 'ssSave') {
        const v = id => { const el = document.getElementById(id); return el ? el.value : undefined; };
        try { await api('POST', `/admin/store/orders/${st.send.id}`, { status: st.send.to, method: v('ss-m'), date: v('ss-d'), ref: v('ss-r') }); st.send = null; toast('Saved. The employee gets a notice.'); vStoreAdmin(); } catch (err) { toast(err.message); }
        return;
      }
      if (b.dataset.scan) {
        if (!(await ask('Cancel this request? The item goes back on the shelf and the points go back to the employee.', { yes: 'Cancel and refund' }))) return;
        try { await api('POST', `/admin/store/orders/${b.dataset.scan}`, { status: 'Cancelled' }); toast('Cancelled and refunded.'); vStoreAdmin(); } catch (err) { toast(err.message); }
        return;
      }
      if (b.dataset.sprint) return slip(D.orders.find(o => o.id === Number(b.dataset.sprint)));
      if (b.id === 'srepCsv') return download(`/admin/store/report.csv?from=${sRange(st.per, D.today)}`, `rewards-store-${st.per}.csv`);
      if (b.id === 'spfSave') { try { await api('PUT', '/admin/store/settings', { points_from: document.getElementById('spf').value, dollars_per_point: document.getElementById('sdpp').value }); toast('Saved.'); vStoreAdmin(); } catch (err) { toast(err.message); } return; }
      if (b.id === 'sSampRm') {
        if (!(await ask(`Remove all ${D.samples} sample items from the store? Real rewards aren't touched.`, { yes: 'Remove samples' }))) return;
        try { const r = await api('DELETE', '/admin/store/samples'); toast(`Removed ${r.removed} sample item${r.removed === 1 ? '' : 's'}.`); vStoreAdmin(); } catch (err) { toast(err.message); }
        return;
      }
      if (b.id === 'sSampAdd') { try { const r = await api('POST', '/admin/store/samples'); toast(`Added ${r.added} sample items.`); vStoreAdmin(); } catch (err) { toast(err.message); } }
    });
  }

  // ---------- add / edit a reward ----------
  function shrink(file) {
    return new Promise((resolve, reject) => {
      const img = new Image(); const url = URL.createObjectURL(file);
      img.onload = () => { const s = Math.min(1, 900 / Math.max(img.width, img.height)); const cv = document.createElement('canvas'); cv.width = Math.round(img.width * s); cv.height = Math.round(img.height * s);
        const ctx = cv.getContext('2d'); ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, cv.width, cv.height); ctx.drawImage(img, 0, 0, cv.width, cv.height); URL.revokeObjectURL(url); resolve(cv.toDataURL('image/jpeg', 0.85)); };
      img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('That photo could not be read. Try a JPG or PNG.')); };
      img.src = url;
    });
  }
  async function vItem(id) {
    const { get, esc, I, api, toast, go, showErr } = C();
    const isNew = id === 'new';
    const all = await get('/admin/store'); const per = all.dollarsPerPoint || 5;
    const it = isNew ? { name: '', sub: '', sku: '', points: '', unit_cost: '', stock: 0, low_alert: 5, sizes: [], active: true, sort: 0 } : all.items.find(x => x.id === Number(id));
    if (!it) return go('#/admin/store');
    let photo; // undefined = unchanged
    C().main.innerHTML = `<a class="back" href="#/admin/store">${I.left}Rewards store</a><h1>${isNew ? 'Add a Reward' : 'Edit Reward'}</h1>
      <form class="panel" id="siF"><div class="formgrid">
        <div class="field span"><label for="si-n">Reward name</label><input class="input" id="si-n" name="name" maxlength="80" required value="${esc(it.name)}" placeholder="e.g. Team CNB quarter-zip"></div>
        <div class="field span"><label for="si-s">Short description</label><input class="input" id="si-s" name="sub" maxlength="160" value="${esc(it.sub)}" placeholder="e.g. Employee exclusive. Sizes XS to 3XL"></div>
        <div class="field"><label for="si-p">Points</label><input class="input" type="number" min="0.25" step="0.25" id="si-p" name="points" required value="${esc(it.points)}"></div>
        <div class="field"><label for="si-c">Cost each ($)</label><input class="input" type="number" min="0" step="0.01" id="si-c" name="unit_cost" value="${esc(it.unit_cost)}"><small class="muted">What the bank pays. Admins only. If the price is a range, use the lowest.</small><div id="si-sug" class="note ok" hidden style="margin-top:6px"></div></div>
        ${isNew ? '<div class="field"><label for="si-q">Starting count on the shelf</label><input class="input" type="number" min="0" id="si-q" name="stock" value="0"></div>' : `<div class="field"><label>On shelf</label><input class="input" value="${it.stock}" disabled><small class="muted">Use Receive or Adjust on the Inventory tab.</small></div>`}
        <div class="field"><label for="si-l">Low alert at</label><input class="input" type="number" min="0" id="si-l" name="low_alert" value="${esc(it.low_alert)}"></div>
        <div class="field"><label for="si-k">SKU (optional)</label><input class="input" id="si-k" name="sku" maxlength="40" value="${esc(it.sku || '')}" placeholder="e.g. CNB-QZ"></div>
        <div class="field"><label for="si-z">Sizes (optional)</label><input class="input" id="si-z" name="sizes" maxlength="120" value="${esc(it.sizes.join(', '))}" placeholder="e.g. XS, S, M, L, XL, 2XL, 3XL"><small class="muted">Employees pick one when they redeem.</small></div>
        <div class="field"><label for="si-o">Order in the store</label><input class="input" type="number" min="0" id="si-o" name="sort" value="${esc(it.sort)}"><small class="muted">Lower numbers show first.</small></div>
        <div class="field span"><label for="si-f">Photo</label><div style="display:flex;gap:12px;align-items:center;flex-wrap:wrap"><div id="si-pv" style="width:120px;height:120px;border-radius:8px;overflow:hidden;background:var(--surface-2);border:1px solid var(--line)">${art({ ...it, hasPhoto: !isNew && it.hasPhoto, id })}</div>
          <input type="file" id="si-f" accept="image/*">${!isNew && it.hasPhoto ? '<button class="btn sm ghost" type="button" id="si-x">Remove photo</button>' : ''}</div><small class="muted">A real photo of the item. It's resized on your device before upload.</small></div>
      </div>
      <label class="toggle"><input type="checkbox" name="active" ${it.active ? 'checked' : ''}><span class="sw"></span><small>Show in the store</small></label>
      ${it.sample ? `<div class="note">This is a <b>sample</b> item: only people who run the store see it, and it can't be redeemed.</div>` : ''}
      <small class="muted">${TAXNOTE}</small>
      <p class="err" id="siErr" hidden></p>
      <div class="btnrow"><button class="btn red" type="submit">${isNew ? 'Add reward' : 'Save'}</button><a class="btn ghost" href="#/admin/store">Cancel</a></div></form>`;
    document.getElementById('si-f').addEventListener('change', async e => {
      const f = e.target.files[0]; if (!f) return;
      try { photo = await shrink(f); document.getElementById('si-pv').innerHTML = `<img src="${photo}" alt="" style="width:100%;height:100%;object-fit:cover">`; } catch (err) { toast(err.message); }
    });
    // Suggest points from the cost: cost ÷ dollars per point, to the nearest quarter point.
    const sug = () => {
      const c = Number(document.getElementById('si-c').value), box = document.getElementById('si-sug');
      if (!(c > 0)) { box.hidden = true; return; }
      const p = Math.max(0.25, Math.round((c / per) * 4) / 4);
      box.hidden = false;
      box.innerHTML = `Suggested: <b>${pts(p)} points</b> (${money(c)} ÷ ${money(per)} a point) <button class="btn sm" type="button" id="si-use" data-p="${p}" style="margin-left:6px">Use ${pts(p)}</button>`;
    };
    document.getElementById('si-c').addEventListener('input', sug); sug();
    document.getElementById('siF').addEventListener('click', e => { const u = e.target.closest('#si-use'); if (u) { document.getElementById('si-p').value = u.dataset.p; toast('Points set to ' + pts(Number(u.dataset.p)) + '.'); } });
    const x = document.getElementById('si-x'); if (x) x.addEventListener('click', () => { photo = null; document.getElementById('si-pv').innerHTML = art({ ...it, hasPhoto: false }); });
    document.getElementById('siF').addEventListener('submit', async e => {
      e.preventDefault();
      const fd = new FormData(e.target); const body = Object.fromEntries(fd.entries()); body.active = fd.get('active') === 'on';
      if (photo !== undefined) body.photo = photo;
      try {
        if (isNew) await api('POST', '/admin/store/items', body); else await api('PUT', '/admin/store/items/' + id, body);
        toast('Saved.'); go('#/admin/store');
      } catch (err) { showErr(document.getElementById('siErr'), err); }
    });
  }

  window.CC_MODS.push({
    name: 'store',
    routes: [[/^#\/rewards$/, vRewards], [/^#\/admin\/store$/, vStoreAdmin], [/^#\/admin\/store\/item\/(new|\d+)$/, vItem]],
    links: { rewards: () => '#/rewards', storeadmin: () => (C().can('store.manage') ? '#/admin/store' : null) },
    tools: () => [['store.manage', '#/admin/store', 'gift', 'Rewards Store']]
  });
})();
