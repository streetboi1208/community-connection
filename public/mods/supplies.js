/* Supplies: one inventory for every division (branch and operations supplies, Marketing swag...).
   Employees: Order Supplies (#/supplies), My Orders, Approvals (managers). Back office: #/admin/supplies.
   Rules are in src/modules/supplies.js. Employees never see costs. */
(function () {
  const C = () => window.CC;
  const st = { div: null, cart: {}, forKind: 'branch', branch: null, dept: null, note: '', tab: 'orders', of: 'open', per: 'month', dv: 'all', item: null, deny: null, count: null, restock: null, recv: null, imp: null, clover: null, find: [] };
  const money = n => '$' + Number(n || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const day = (iso, y) => C().fmtDate(iso, { weekday: 'short', month: 'short', day: 'numeric', ...(y ? { year: 'numeric' } : {}) });
  const SLBL = { Pending: 'Waiting for approval', Approved: 'Approved', Sent: 'On the way', Delivered: 'Delivered', Denied: 'Not approved', Cancelled: 'Cancelled' };
  const SCLS = { Pending: 'warn', Approved: '', Sent: '', Delivered: 'ok', Denied: 'bad', Cancelled: '' };
  const pill = s => `<span class="pill ${SCLS[s] || ''}">${SLBL[s] || s}</span>`;
  const LVL = { ok: ['OK', 'ok'], reorder: ['Reorder', 'warn'], on_order: ['On order', ''], out: ['Out', 'bad'], untracked: ['Not counted yet', ''] };
  const PH = '<span class="pill warn" title="Placeholder to show the idea. Only managers see it; it can\'t be ordered.">Placeholder</span>';
  const tabs = (list, cur, attr) => `<div class="notif">${list.map(([k, l]) => `<button class="chip" type="button" data-${attr}="${k}" aria-pressed="${cur === k}">${l}</button>`).join('')}</div>`;

  // ================= employees =================
  let E = null;
  async function vOrder(sub) {
    const { get, esc, band, I } = C();
    E = await get('/supplies');
    const tab = sub || 'order';
    if (st.branch == null) st.branch = E.me.branch_id; if (st.dept == null) st.dept = E.me.department_id;
    if (!st.branch && st.dept && st.forKind === 'branch') st.forKind = 'department';
    const can = E.divisions.filter(d => d.canOrder);
    if (!st.div || !can.some(d => d.id === st.div)) st.div = can[0] ? can[0].id : null;
    const T = tabs([['order', 'Order'], ['mine', 'My Orders' + (E.orders.filter(o => ['Pending', 'Approved', 'Sent'].includes(o.status)).length ? ' (' + E.orders.filter(o => ['Pending', 'Approved', 'Sent'].includes(o.status)).length + ')' : '')], ...(E.approvals || C().can('supplies.approve') ? [['approve', 'Approvals' + (E.approvals ? ' (' + E.approvals + ')' : '')]] : [])], tab, 'sut');
    let body = '';
    if (tab === 'order') {
      const div = E.divisions.find(d => d.id === st.div);
      const items = E.items.filter(i => i.division_id === st.div);
      // Same order as the bank's old order form: Paper, Teller, Edible, then anything else.
      const FORM = ['Paper Supplies', 'Teller Supplies', 'Edible Consumables', 'Flags'];
      const rank = c => { const i = FORM.indexOf(c); return i < 0 ? 99 : i; };
      const cats = [...new Set(items.map(i => i.category))].sort((a, b) => rank(a) - rank(b) || a.localeCompare(b));
      const inCart = Object.entries(st.cart).filter(([id, n]) => n > 0 && items.some(i => i.id === Number(id)));
      const appr = div && (div.approval === 'manager' ? (E.me.hasManager ? 'Your manager approves it.' : 'The supplies team approves it (no manager on file for you).') : div.approval === 'division' ? `${esc(div.name)} approves it.` : 'No approval needed.');
      body = !can.length ? '<div class="empty">Nothing to order right now.</div>' : `
        ${can.length > 1 ? tabs(can.map(d => [d.id, esc(d.name)]), st.div, 'sudv') : ''}
        ${div && div.about ? `<p class="muted" style="margin:0">${esc(div.about)}</p>` : ''}
        <div class="panel" style="gap:10px"><h2>Deliver To</h2><div class="formgrid">
          <div class="field"><label for="su-k">Order for</label><select class="input" id="su-k"><option value="branch" ${st.forKind === 'branch' ? 'selected' : ''}>A branch</option><option value="department" ${st.forKind === 'department' ? 'selected' : ''}>A department</option></select></div>
          ${st.forKind === 'branch' ? `<div class="field"><label for="su-b">Branch</label><select class="input" id="su-b"><option value="">Pick a branch</option>${E.branches.map(b => `<option value="${b.id}" ${st.branch === b.id ? 'selected' : ''}>${esc(b.name)}${b.id === E.me.branch_id ? ' (yours)' : ''}</option>`).join('')}</select></div>`
            : `<div class="field"><label for="su-d">Department</label><select class="input" id="su-d"><option value="">Pick a department</option>${E.departments.map(b => `<option value="${b.id}" ${st.dept === b.id ? 'selected' : ''}>${esc(b.name)}${b.id === E.me.department_id ? ' (yours)' : ''}</option>`).join('')}</select></div>`}
        </div><div class="note ok">Order today and it arrives <b>${day(E.deliveryIfToday)}</b>. Orders placed Monday through Thursday arrive that Friday; orders placed Friday arrive the following Friday.${E.holiday ? ' <b>That Friday is a bank holiday</b>, so the courier may deliver a day early or late.' : ''}</div></div>
        ${items.length ? cats.map(cat => `<section class="xsec"><div class="xsh"><h2>${esc(cat)}</h2></div><div class="list">${items.filter(i => i.category === cat).map(it => {
          const n = st.cart[it.id] || 0; const max = Math.min(it.available == null ? Infinity : it.available, it.max || Infinity);
          return `<div class="row" style="gap:10px;flex-wrap:wrap"><div class="grow" style="min-width:180px"><b>${esc(it.name)}</b>${it.placeholder ? ' ' + PH : ''}<br><small class="muted">${esc(it.unit)}${it.available == null ? '' : ' · ' + (it.available ? it.available + ' available' : 'Out of stock')}${it.max ? ' · up to ' + it.max + ' per order' : ''}</small></div>
            ${it.placeholder ? '<span class="muted">Placeholder</span>' : max > 0 ? `<div style="display:flex;align-items:center;gap:6px"><button class="btn sm ghost" type="button" data-sq="${it.id}|-1" aria-label="One less ${esc(it.name)}" ${n ? '' : 'disabled'}>−</button><input class="input" type="number" min="0" max="${max === Infinity ? '' : max}" data-sqn="${it.id}" value="${n}" style="width:64px;padding:6px;text-align:center" aria-label="How many ${esc(it.name)}"><button class="btn sm ghost" type="button" data-sq="${it.id}|1" aria-label="One more ${esc(it.name)}" ${n >= max ? 'disabled' : ''}>+</button></div>` : '<span class="pill bad">Out of stock</span>'}</div>`;
        }).join('')}</div></section>`).join('') : '<div class="empty">This list is being stocked. Check back soon.</div>'}
        <div class="panel" style="gap:10px"><h2>Your Order</h2>${inCart.length ? `<div class="summary">${inCart.map(([id, n]) => { const it = items.find(i => i.id === Number(id)); return `<div><span>${esc(it.name)} <small class="muted">(${esc(it.unit)})</small></span><b>${n}</b></div>`; }).join('')}</div>` : '<p class="muted" style="margin:0">Nothing added yet.</p>'}
          <div class="field"><label for="su-n">Note (optional)</label><input class="input" id="su-n" maxlength="500" value="${esc(st.note)}" placeholder="e.g. Drive-thru is out of deposit slips"></div>
          <small class="muted">${appr || ''} You'll get a notice when it's approved and when it's on the way.</small>
          <p class="err" id="suErr" hidden></p>
          <button class="btn red" type="button" id="suGo" ${inCart.length ? '' : 'disabled'} style="align-self:flex-start">Place order</button></div>`;
    }
    if (tab === 'mine') {
      body = `<div class="list">${E.orders.map(o => `<div class="row" style="flex-wrap:wrap;gap:10px"><div class="grow" style="min-width:220px"><b>#${o.id} · ${esc(o.for_name)}</b><br>
        <small class="muted">Ordered ${day(o.created_at.slice(0, 10))} · ${(o.lines || []).map(l => `${l.qty} ${esc(l.name)}`).join(', ')}${['Pending', 'Approved', 'Sent'].includes(o.status) ? ` · <b>arrives by ${day(o.expected_date)}</b>` : ''}${o.delivered_date ? ' · delivered ' + day(o.delivered_date) : ''}${o.status === 'Pending' && o.approver_name ? ' · waiting on ' + esc(o.approver_name) : ''}${o.deny_note ? '<br>' + esc(o.deny_note) : ''}</small></div>
        ${pill(o.status)}${o.status === 'Pending' ? `<button class="btn sm ghost" type="button" data-sucan="${o.id}">Cancel</button>` : ''}${o.status === 'Sent' ? `<button class="btn sm red" type="button" data-surec="${o.id}">We got it</button>` : ''}</div>`).join('') || '<div class="empty">No orders yet.</div>'}</div>`;
    }
    if (tab === 'approve') {
      const A = await get('/supplies/approvals');
      body = `${A.waiting.map(o => orderCard(o, true)).join('') || '<div class="empty">Nothing waiting for you.</div>'}
        ${A.recent.length ? `<section class="xsec"><div class="xsh"><h2>You Decided</h2></div><div class="list">${A.recent.map(o => `<div class="row"><div class="grow"><b>#${o.id} · ${esc(o.who)} · ${esc(o.for_name)}</b><br><small class="muted">${o.lines.map(l => `${l.qty} ${esc(l.name)}`).join(', ')}</small></div>${pill(o.status)}</div>`).join('')}</div></section>` : ''}`;
    }
    C().main.innerHTML = `<div id="suP">${band(`<p class="xhello">Supplies</p><p style="margin:6px 0 0;opacity:.9">Order supplies for your branch or department. Every order is tracked, and the courier gets it by email.</p>`)}${T}${body}</div>`;
    wireOrder(tab);
  }
  function orderCard(o, approve) {
    const { esc } = C();
    return `<div class="panel" style="gap:8px"><div style="display:flex;gap:10px;flex-wrap:wrap;align-items:baseline"><h2 style="margin:0;flex:1">#${o.id} · ${esc(o.for_name)}</h2>${pill(o.status)}</div>
      <small class="muted">${esc(o.who)}${o.who_title ? ', ' + esc(o.who_title) : ''} · ${esc(o.division)} · ordered ${day(o.date)} · arrives by ${day(o.expected)}</small>
      <div class="summary">${o.lines.map(l => `<div><span>${esc(l.name)} <small class="muted">(${esc(l.unit)})</small></span><b>${l.qty}</b></div>`).join('')}<div><span>Total cost</span><b>${money(o.total)}</b></div></div>
      ${o.note ? `<div class="note">${esc(o.note)}</div>` : ''}
      ${approve ? (st.deny === o.id ? `<div class="field"><label for="su-dn">Why not? (the orderer sees this)</label><input class="input" id="su-dn" maxlength="300"></div><div style="display:flex;gap:8px"><button class="btn sm red" type="button" data-sudeny="${o.id}">Don't approve</button><button class="btn sm ghost" type="button" data-sudk>Back</button></div>`
        : `<div style="display:flex;gap:8px"><button class="btn sm red" type="button" data-suok="${o.id}">Approve</button><button class="btn sm ghost" type="button" data-sudq="${o.id}">Don't approve</button></div>`) : ''}</div>`;
  }
  function wireOrder(tab) {
    const P = document.getElementById('suP'); const { api, toast, go } = C();
    const re = () => vOrder(tab);
    P.addEventListener('click', async e => {
      const b = e.target.closest('button'); if (!b || b.disabled) return;
      if (b.dataset.sut) return go(b.dataset.sut === 'order' ? '#/supplies' : '#/supplies/' + b.dataset.sut);
      if (b.dataset.sudv) { st.div = Number(b.dataset.sudv); return re(); }
      if (b.dataset.sq) { const [id, d] = b.dataset.sq.split('|').map(Number); st.cart[id] = Math.max(0, (st.cart[id] || 0) + d); return re(); }
      if (b.id === 'suGo') {
        b.disabled = true;
        const lines = Object.entries(st.cart).filter(([, n]) => n > 0).map(([id, n]) => ({ item_id: Number(id), qty: n })).filter(l => E.items.some(i => i.id === l.item_id && i.division_id === st.div));
        try {
          const r = await api('POST', '/supplies/orders', { division_id: st.div, for_kind: st.forKind, branch_id: st.branch, department_id: st.dept, lines, note: st.note });
          lines.forEach(l => { delete st.cart[l.item_id]; }); st.note = '';
          toast(r.status === 'Approved' ? `Order #${r.id} placed. Arrives by ${day(r.expected)}.` : `Order #${r.id} sent for approval. Arrives by ${day(r.expected)} once approved.`);
          go('#/supplies/mine');
        } catch (err) { C().showErr(document.getElementById('suErr'), err); b.disabled = false; }
      }
      if (b.dataset.sucan) { if (!await C().ask('Cancel this order?')) return; try { await api('POST', `/supplies/orders/${b.dataset.sucan}/cancel`); toast('Cancelled.'); re(); } catch (err) { toast(err.message); } }
      if (b.dataset.surec) { try { await api('POST', `/supplies/orders/${b.dataset.surec}/received`); toast('Marked delivered. Thanks!'); re(); } catch (err) { toast(err.message); } }
      if (b.dataset.suok) { b.disabled = true; try { await api('POST', `/supplies/orders/${b.dataset.suok}/decide`, { decision: 'approve' }); toast('Approved. The courier gets the order.'); re(); } catch (err) { toast(err.message); re(); } }
      if (b.dataset.sudq) { st.deny = Number(b.dataset.sudq); return re(); }
      if (b.dataset.sudk !== undefined) { st.deny = null; return re(); }
      if (b.dataset.sudeny) { try { await api('POST', `/supplies/orders/${b.dataset.sudeny}/decide`, { decision: 'deny', note: document.getElementById('su-dn').value }); st.deny = null; toast('Sent back to the orderer.'); re(); } catch (err) { toast(err.message); } }
    });
    P.addEventListener('change', e => {
      const t = e.target;
      if (t.id === 'su-k') { st.forKind = t.value; return re(); }
      if (t.id === 'su-b') st.branch = Number(t.value) || null;
      if (t.id === 'su-d') st.dept = Number(t.value) || null;
      if (t.dataset.sqn) { const it = E.items.find(i => i.id === Number(t.dataset.sqn)); st.cart[it.id] = Math.max(0, Math.min(Number(t.value) || 0, it.available == null ? Infinity : it.available, it.max || Infinity)); return re(); }
    });
    P.addEventListener('input', e => { if (e.target.id === 'su-n') st.note = e.target.value; });
  }

  // ================= back office =================
  const PER = [['month', 'This month'], ['quarter', 'This quarter'], ['year', 'This year'], ['all', 'All time']];
  const from = (k, t) => { const d = new Date(t + 'T12:00:00'), y = d.getFullYear(), m = d.getMonth(); const f = k === 'month' ? new Date(y, m, 1) : k === 'quarter' ? new Date(y, m - m % 3, 1) : k === 'year' ? new Date(y, 0, 1) : new Date(2000, 0, 1); return `${f.getFullYear()}-${String(f.getMonth() + 1).padStart(2, '0')}-01`; };
  let D = null;
  async function vAdmin() {
    const { get, esc, I } = C();
    D = await get('/admin/supplies');
    const t = D.today; const tab = st.tab;
    const dvOk = x => st.dv === 'all' || x.division_id === Number(st.dv);
    const items = D.items.filter(dvOk); const orders = D.orders.filter(dvOk);
    const real = items.filter(i => !i.placeholder && i.active);
    const low = real.filter(i => i.status === 'reorder' || i.status === 'out');
    const pend = orders.filter(o => o.status === 'Pending').length; const toSend = orders.filter(o => o.status === 'Approved').length;
    const T = tabs([['orders', 'Orders' + (toSend ? ` (${toSend} to send)` : '')], ['inv', 'Inventory' + (low.length ? ` (${low.length} to reorder)` : '')], ['restock', 'Restock'], ['rep', 'Reports'], ['imp', 'Import'], ['clover', 'Clover'], ...(D.isAdmin ? [['set', 'Settings']] : [])], tab, 'sat');
    const divName = id => (D.divisions.find(d => d.id === id) || {}).name || '';
    let body = '';
    if (tab === 'orders') {
      const f = st.of; const l = orders.filter(o => f === 'all' || (f === 'open' ? ['Pending', 'Approved', 'Sent'].includes(o.status) : o.status === f));
      body = `${tabs([['open', 'Open'], ['Pending', 'Waiting for approval'], ['Approved', 'To send'], ['Sent', 'On the way'], ['Delivered', 'Delivered'], ['all', 'All']], f, 'saof')}
        ${D.heldEmails ? `<div class="note">${D.email.live ? `${D.heldEmails} courier email${D.heldEmails > 1 ? 's are' : ' is'} waiting (no courier address, or a send failed). Check Settings.` : `<b>Email isn't turned on yet</b>, so ${D.heldEmails} courier email${D.heldEmails > 1 ? 's are' : ' is'} held and will go out once IT finishes the email setup. Until then, use <b>Courier email</b> on an order to copy it.`}</div>` : ''}
        <div class="list">${l.map(o => `<div class="row" style="flex-wrap:wrap;gap:10px"><div class="grow" style="min-width:240px"><b>#${o.id} · ${esc(o.for_name)}</b>${st.dv === 'all' && D.divisions.length > 1 ? ` <small class="muted">${esc(o.division)}</small>` : ''}<br>
          <small class="muted">${esc(o.who)} · ${day(o.date)} · ${o.lines.map(l => `${l.qty} ${esc(l.name)}`).join(', ')} · ${money(o.total)}<br>Arrives by ${day(o.expected)}${o.status === 'Pending' ? ' · waiting on ' + esc(o.approver || 'the supplies team') : o.approved_by ? ' · approved by ' + esc(o.approved_by) : o.auto ? ' · no approval needed' : ''}${o.emails.length ? ' · courier email ' + (o.emails.every(m => m.status === 'sent') ? 'sent' : 'held') : ''}${o.clover ? ' · ' + esc(o.clover) : ''}${o.deny_note ? '<br>' + esc(o.deny_note) : ''}</small></div>
          ${pill(o.status)}
          ${o.status === 'Approved' ? `<button class="btn sm red" type="button" data-saost="${o.id}|Sent">Mark sent</button>` : ''}${o.status === 'Sent' ? `<button class="btn sm red" type="button" data-saost="${o.id}|Delivered">Mark delivered</button>` : ''}
          ${o.status === 'Pending' && o.employee_id !== D.me ? `<button class="btn sm" type="button" data-saok="${o.id}">Approve</button>` : ''}
          ${['Approved', 'Sent', 'Delivered'].includes(o.status) ? `<button class="btn sm ghost" type="button" data-saem="${o.id}">Courier email</button>` : ''}
          ${['Pending', 'Approved'].includes(o.status) ? `<button class="btn sm ghost" type="button" data-saost="${o.id}|Cancelled">Cancel</button>` : ''}</div>`).join('') || '<div class="empty">Nothing here.</div>'}</div>
        <small class="muted">Approved orders are emailed to the courier. Mark an order <b>sent</b> when it leaves: that takes it off the shelf. The branch can tap <b>We got it</b> when it arrives, or you can mark it delivered.</small>`;
    }
    if (tab === 'inv') {
      const val = real.reduce((a, i) => a + Math.max(0, i.stock) * i.unit_cost, 0);
      const c = st.count && D.items.find(i => i.id === st.count);
      body = `<div class="kpis"><div class="kpi"><b>${real.length}</b><span>Items</span></div><div class="kpi"><b>${money(val)}</b><span>Value on hand, at cost</span></div><div class="kpi"><b>${low.length}</b><span>Need reordering</span></div><div class="kpi"><b>${real.filter(i => i.status === 'on_order').length}</b><span>On order from vendors</span></div></div>
        <div style="display:flex;gap:8px;flex-wrap:wrap"><a class="btn red" href="#/admin/supplies/item/new">${I.plus.replace('<svg', '<svg width="18" height="18"')}Add an item</a>${D.placeholders ? `<button class="btn ghost" type="button" id="saPh">Remove placeholders (${D.placeholders})</button>` : ''}</div>
        ${D.placeholders ? '<small class="muted">Items tagged Placeholder show the idea. Only managers see them and they can\'t be ordered. Add the real list on the Import tab.</small>' : ''}
        ${c ? `<div class="panel" style="gap:10px"><h2>Count the Shelf: ${esc(c.name)}</h2><div class="formgrid"><div class="field"><label for="sa-cq">Actual count</label><input class="input" type="number" min="0" id="sa-cq" value="${c.stock == null ? '' : c.stock}"></div><div class="field"><label for="sa-cn">Note</label><input class="input" id="sa-cn" maxlength="200" placeholder="e.g. Quarterly count"></div></div>${c.clover_item_id ? '<div class="note">This item\'s count comes from Clover. Change it in Clover, or it will be overwritten at the next sync.</div>' : ''}<div style="display:flex;gap:8px"><button class="btn red" type="button" id="saCSave">Save</button><button class="btn ghost" type="button" id="saCCancel">Cancel</button></div></div>` : ''}
        <div class="panel" style="padding:0;overflow:auto"><table class="stbl"><thead><tr><th>Item</th><th>Status</th><th>On shelf</th><th>Held</th><th>Used, 90 days</th><th>Runs out</th><th>Vendor and lead time</th><th>Cost each</th><th>Last restock</th><th></th></tr></thead><tbody>
        ${items.map(i => { const [l, k] = LVL[i.status]; return `<tr><td><b>${esc(i.name)}</b>${i.placeholder ? ' ' + PH : ''}${i.active ? '' : ' <span class="pill">Hidden</span>'}${i.clover_item_id ? ' <span class="pill">Clover</span>' : ''}<br><small class="muted">${esc(i.category)} · ${esc(i.unit)}${st.dv === 'all' && D.divisions.length > 1 ? ' · ' + esc(divName(i.division_id)) : ''}</small></td>
          <td><span class="pill ${k}">${l}</span>${i.why && i.status !== 'untracked' ? `<br><small class="muted">${esc(i.why)}</small>` : ''}${i.status === 'reorder' || i.status === 'out' ? `<br><small><b>${i.orderBy && i.orderBy > t && !/reorder point|None available/.test(i.why) ? 'Order by ' + day(i.orderBy) : 'Order now'}</b></small>` : ''}${i.onOrder ? `<br><small class="muted">${i.onOrder.n} due ${day(i.onOrder.next)}</small>` : ''}</td>
          <td>${i.stock == null ? '<span class="muted">Count it</span>' : `<b>${i.stock}</b><br><small class="muted">reorder at ${i.reorder_point}</small>`}</td><td>${i.held}</td><td>${i.usedRecent}</td><td>${i.runsOut ? day(i.runsOut, true) : '<span class="muted">No recent use</span>'}</td>
          <td>${esc(i.vendor || '')}${i.vendor_sku ? `<br><small class="muted">#${esc(i.vendor_sku)}</small>` : ''}<br><small class="muted">${esc(i.leadLabel)} to restock</small></td><td>${money(i.unit_cost)}</td>
          <td>${i.lastRestock ? `${day(i.lastRestock.date, true)}<br><small class="muted">${i.lastRestock.qty} ordered</small>` : '<span class="muted">None yet</span>'}</td>
          <td style="white-space:nowrap"><button class="btn sm" type="button" data-sarst="${i.id}">Restock</button> <button class="btn sm ghost" type="button" data-sacnt="${i.id}">Count</button> <a class="btn sm ghost" href="#/admin/supplies/item/${i.id}">Edit</a></td></tr>`; }).join('') || '<tr><td colspan="10" class="muted">No items yet. Add one, or import a list.</td></tr>'}</tbody></table></div>
        <small class="muted"><b>Not counted yet</b> items can be ordered with no limit and no alerts until you count them (Count), receive a restock, or import an On hand number. <b>Reorder</b> shows when what's available (on the shelf minus what's held for open orders) reaches the reorder point, or when, at the last 90 days' rate of use, it will run out before a restock could arrive from the vendor. Managers of the division get one notice when an item needs reordering.</small>`;
    }
    if (tab === 'restock') {
      const it = st.restock && D.items.find(i => i.id === st.restock);
      const rs = D.restocks.filter(dvOk); const rv = st.recv && rs.find(x => x.id === st.recv);
      body = `<div class="panel" style="gap:10px"><h2>Order From a Vendor</h2><div class="formgrid">
          <div class="field span"><label for="sa-ri">Item</label><select class="input" id="sa-ri"><option value="">Pick an item</option>${items.filter(i => !i.placeholder).map(i => `<option value="${i.id}" ${st.restock === i.id ? 'selected' : ''}>${esc(i.name)} (${esc(i.unit)})${i.status === 'reorder' || i.status === 'out' ? ' · needs reorder' : ''}</option>`).join('')}</select></div>
          ${it ? `<div class="field"><label for="sa-rq">How many</label><input class="input" type="number" min="1" id="sa-rq" value="${it.reorder_qty || ''}"></div><div class="field"><label for="sa-rc">Cost each ($)</label><input class="input" type="number" min="0" step="0.01" id="sa-rc" value="${it.unit_cost}"></div>
          <div class="field"><label for="sa-rv">Vendor</label><input class="input" id="sa-rv" maxlength="120" value="${esc(it.vendor || '')}"></div><div class="field"><label for="sa-rr">PO or invoice (optional)</label><input class="input" id="sa-rr" maxlength="80"></div>
          <div class="field"><label for="sa-ro">Ordered on</label><input class="input" type="date" id="sa-ro" value="${t}" max="${t}"></div><div class="field"><label for="sa-re">Expected</label><input class="input" type="date" id="sa-re" placeholder=""><small class="muted">Leave blank to use the lead time (${esc(it.leadLabel)}).</small></div>` : ''}
        </div>${it ? '<button class="btn red" type="button" id="saRSave" style="align-self:flex-start">Save restock order</button>' : ''}</div>
        ${rv ? `<div class="panel" style="gap:10px"><h2>Received: ${esc(rv.item)}</h2><div class="formgrid"><div class="field"><label for="sa-vq">How many came in</label><input class="input" type="number" min="0" id="sa-vq" value="${rv.qty}"></div><div class="field"><label for="sa-vd">Date</label><input class="input" type="date" id="sa-vd" value="${t}" max="${t}"></div></div><div style="display:flex;gap:8px"><button class="btn red" type="button" id="saVSave">Add to the shelf</button><button class="btn ghost" type="button" id="saVCancel">Cancel</button></div></div>` : ''}
        <div class="panel" style="padding:0;overflow:auto"><table class="stbl"><thead><tr><th>Ordered</th><th>Item</th><th>Qty</th><th>Cost</th><th>Vendor</th><th>Expected</th><th>Received</th><th></th></tr></thead><tbody>
        ${rs.map(x => `<tr><td>${day(x.ordered, true)}<br><small class="muted">${esc(x.by || '')}</small></td><td>${esc(x.item)}<br><small class="muted">${esc(x.unit)}</small></td><td>${x.qty}</td><td>${money(x.qty * x.unit_cost)}<br><small class="muted">${money(x.unit_cost)} each</small></td><td>${esc(x.vendor)}${x.ref ? `<br><small class="muted">${esc(x.ref)}</small>` : ''}</td><td>${x.expected ? day(x.expected, true) : ''}</td>
          <td>${x.cancelled ? '<span class="pill">Cancelled</span>' : x.received ? `${day(x.received, true)}${x.received_qty !== x.qty ? `<br><small class="muted">${x.received_qty} came in</small>` : ''}` : (x.expected && x.expected < t ? '<span class="pill warn">Late</span>' : '<span class="pill">On order</span>')}</td>
          <td style="white-space:nowrap">${!x.received && !x.cancelled ? `<button class="btn sm red" type="button" data-sarcv="${x.id}">Received</button> <button class="btn sm ghost" type="button" data-sarcx="${x.id}">Cancel</button>` : ''}</td></tr>`).join('') || '<tr><td colspan="8" class="muted">No restock orders yet.</td></tr>'}</tbody></table></div>
        <small class="muted">This is the bank's reorder history: when you last ordered from the vendor and how many. Receiving adds to the shelf and updates the cost each.</small>`;
    }
    if (tab === 'rep') {
      const f = from(st.per, t); const l = orders.filter(o => o.date >= f && !['Denied', 'Cancelled', 'Pending'].includes(o.status));
      const sum = key => { const m = {}; l.forEach(o => { const k = key(o); if (!k) return; m[k] = m[k] || { n: 0, c: 0 }; m[k].n++; m[k].c += o.total; }); return Object.entries(m).sort((a, b) => b[1].c - a[1].c); };
      const lineSum = key => { const m = {}; l.forEach(o => o.lines.forEach(x => { const k = key(x, o); m[k] = m[k] || { n: 0, c: 0 }; m[k].n += x.qty; m[k].c += x.qty * x.unit_cost; })); return Object.entries(m).sort((a, b) => b[1].c - a[1].c); };
      const box = (title, rows, unit) => `<div class="panel"><h2>${title}</h2><div class="summary">${rows.slice(0, 15).map(([k, v]) => `<div><span>${esc(k)}</span><b>${money(v.c)} <small class="muted">· ${v.n} ${v.n === 1 ? unit.replace(/s$/, '') : unit}</small></b></div>`).join('') || '<div><span>None in this period</span><b>$0.00</b></div>'}</div></div>`;
      body = `<div class="notif">${PER.map(([k, lb]) => `<button class="chip" type="button" data-saper="${k}" aria-pressed="${st.per === k}">${lb}</button>`).join('')}<button class="btn sm" type="button" id="saCsv" style="margin-left:auto">Download every order line (Excel)</button></div>
        <div class="kpis"><div class="kpi"><b>${l.length}</b><span>Approved orders</span></div><div class="kpi"><b>${money(l.reduce((a, o) => a + o.total, 0))}</b><span>Spend</span></div><div class="kpi"><b>${new Set(l.map(o => o.for_name)).size}</b><span>Branches and departments</span></div><div class="kpi"><b>${new Set(l.map(o => o.who)).size}</b><span>People ordering</span></div></div>
        <div class="detail even">${box('Spend by Branch', sum(o => o.for_kind === 'branch' ? o.for_name : null), 'orders')}${box('Spend by Department', sum(o => o.for_kind === 'department' ? o.for_name : null), 'orders')}</div>
        <div class="detail even">${box('Who Orders', sum(o => o.who), 'orders')}${box('Most Used Items', lineSum(x => x.name), 'units')}</div>
        <div class="detail even">${box('By Vendor', lineSum(x => x.vendor || 'No vendor'), 'units')}${D.divisions.length > 1 ? box('By Division', sum(o => o.division), 'orders') : ''}</div>
        <small class="muted">Spend counts approved orders at the cost each when ordered. Market totals and every line are in the download.</small>`;
    }
    if (tab === 'imp') {
      const r = st.imp;
      body = `<div class="panel" style="gap:10px"><h2>Import Items From a Spreadsheet</h2><p class="muted" style="margin:0">One row per item: division, item, category, unit, vendor, vendor item number, cost each, on hand, reorder point, reorder quantity, vendor lead time ("2 weeks", "6 weeks", "6 months") and most per order. An item with the same name in the same division is updated, not added twice.</p>
        <div style="display:flex;gap:8px;flex-wrap:wrap"><button class="btn sm ghost" type="button" id="saTpl">Download the template</button><input type="file" id="saFile" accept=".csv,text/csv"></div>
        ${r ? `<div class="note ${r.errors.length ? '' : 'ok'}">${r.dry ? 'Check: ' : 'Done: '}<b>${r.add}</b> to add, <b>${r.update}</b> to update${r.errors.length ? `, <b>${r.errors.length}</b> row${r.errors.length > 1 ? 's' : ''} skipped:<br>${r.errors.slice(0, 20).map(esc).join('<br>')}` : '.'}</div>${r.dry && (r.add || r.update) ? '<button class="btn red" type="button" id="saImpGo" style="align-self:flex-start">Import now</button>' : ''}` : ''}</div>
        <small class="muted">Save Excel files as CSV first. Nothing changes until you press Import now.</small>`;
    }
    if (tab === 'clover') {
      const c = D.clover; const cl = st.clover;
      body = `<div class="panel" style="gap:10px"><h2>Clover (Merchant Services)</h2>
        <div class="note ${c.mode === 'off' ? '' : 'ok'}">Clover is <b>${c.mode === 'off' ? 'off' : c.mode === 'read' ? 'on: read only' : 'on: read and print'}</b>.${c.configured ? '' : ' The keys aren\'t in Render yet.'}</div>
        <p class="muted" style="margin:0">When it's on, items you link here take their count and cost from Clover every hour, so nothing is entered twice. With printing on, each approved order also prints on the Clover order printer as a $0 ticket. An Administrator turns it on in Settings after ISO and vendor review.</p>
        ${c.mode !== 'off' ? '<div style="display:flex;gap:8px;flex-wrap:wrap"><button class="btn sm" type="button" id="saClLoad">Show Clover items</button><button class="btn sm ghost" type="button" id="saClSync">Sync counts now</button></div>' : ''}</div>
        ${cl ? `<div class="panel" style="padding:0;overflow:auto"><table class="stbl"><thead><tr><th>Clover item</th><th>Count</th><th>Cost</th><th>Linked to</th><th></th></tr></thead><tbody>${cl.map(x => `<tr><td><b>${esc(x.name)}</b><br><small class="muted">${esc(x.category || '')}${x.sku ? ' · ' + esc(x.sku) : ''}</small></td><td>${x.quantity == null ? '' : x.quantity}</td><td>${x.cost == null ? '' : money(x.cost)}</td><td>${x.linked ? esc(x.linked.name) : '<span class="muted">Not linked</span>'}</td>
          <td style="white-space:nowrap">${x.linked ? `<button class="btn sm ghost" type="button" data-saclun="${x.linked.id}">Unlink</button>` : `<select class="input" data-sacll="${esc(x.id)}" style="padding:6px;max-width:220px" aria-label="Link ${esc(x.name)}"><option value="">Bring in or link...</option>${D.divisions.map(d => `<option value="new:${d.id}">New item in ${esc(d.name)}</option>`).join('')}${D.items.filter(i => !i.clover_item_id && !i.placeholder).map(i => `<option value="item:${i.id}">Link to ${esc(i.name)}</option>`).join('')}</select>`}</td></tr>`).join('') || '<tr><td colspan="5" class="muted">No items in Clover.</td></tr>'}</tbody></table></div>` : ''}`;
    }
    if (tab === 'set' && D.isAdmin) {
      const c = D.clover;
      body = D.divisions.map(d => `<form class="panel" data-sadiv="${d.id}" style="gap:10px"><h2>${esc(d.name)}</h2><div class="formgrid">
        <div class="field"><label>Division name</label><input class="input" name="name" maxlength="80" value="${esc(d.name)}"></div>
        <div class="field"><label>Who can order</label><select class="input" name="who_orders"><option value="all" ${d.who_orders === 'all' ? 'selected' : ''}>Everyone</option><option value="officers" ${d.who_orders === 'officers' ? 'selected' : ''}>Officers only</option></select></div>
        <div class="field"><label>Who approves</label><select class="input" name="approval"><option value="manager" ${d.approval === 'manager' ? 'selected' : ''}>The orderer's manager (HR reporting line)</option><option value="division" ${d.approval === 'division' ? 'selected' : ''}>This division's managers</option><option value="none" ${d.approval === 'none' ? 'selected' : ''}>No approval</option></select></div>
        <div class="field"><label>Approve automatically under ($)</label><input class="input" type="number" min="0" step="0.01" name="auto_under" value="${d.auto_under}"><small class="muted">0 = every order is approved by a person.</small></div>
        <div class="field span"><label>Courier email (where orders go)</label><input class="input" name="notify_emails" value="${esc(d.notify_emails.join(', '))}" placeholder="e.g. courier@cnbtx.com"><small class="muted">Up to 10 addresses, separated by commas. Each approved order is emailed here.</small></div>
        <div class="field span"><label>About (employees see this)</label><input class="input" name="about" maxlength="300" value="${esc(d.about)}"></div>
        <div class="field"><label>Also managed by everyone with the role</label><select class="input" name="staff_role"><option value="">Nobody by role</option>${[['mkt', 'Marketing'], ['ccm', 'Culture Committee'], ['comp', 'Compliance'], ['mkta', 'Market admin']].map(([k, l]) => `<option value="${k}" ${d.staff_role === k ? 'selected' : ''}>${l}</option>`).join('')}</select></div>
        </div><label class="toggle"><input type="checkbox" name="active" ${d.active ? 'checked' : ''}><span class="sw"></span><small>Taking orders</small></label>
        <div><b>Managers</b> <small class="muted">(run inventory, approve orders, see this division's reports; Administrators always can)</small><div class="list">${d.staff.map(s => `<div class="row"><div class="grow">${esc(s.name)}</div><button class="btn sm ghost" type="button" data-sarm="${d.id}|${s.id}">Remove</button></div>`).join('') || '<div class="muted">None added.</div>'}</div>
        <div style="display:flex;gap:8px;margin-top:6px"><input class="input" data-safind="${d.id}" placeholder="Add a manager: type a name" style="max-width:260px">${(st.find[0] === d.id ? st.find[1] : []).map(p => `<button class="btn sm" type="button" data-saadd="${d.id}|${p.id}">${esc(p.name)}</button>`).join('')}</div></div>
        <button class="btn red sm" type="submit" style="align-self:flex-start">Save ${esc(d.name)}</button></form>`).join('')
        + `<div class="panel" style="gap:10px"><h2>Add a Division</h2><div style="display:flex;gap:8px;flex-wrap:wrap"><input class="input" id="sa-nd" maxlength="80" placeholder="e.g. IT Equipment" style="max-width:280px"><button class="btn sm" type="button" id="saNd">Add</button></div></div>
        <div class="panel" style="gap:10px"><h2>Clover Connection</h2>
          <div class="note">Merchant services is a regulated bank system. Turn this on only after ISO and vendor review. Start with <b>read only</b>.</div>
          <p class="muted" style="margin:0">Keys in Render: CLOVER_MERCHANT_ID ${c.merchantSet ? '✓' : '(missing)'}, CLOVER_API_TOKEN ${c.configured ? '✓' : '(missing)'}${c.sandbox ? ', sandbox' : ''}. Printing also needs CLOVER_ALLOW_WRITE=true ${c.writeAllowed ? '✓' : '(not set)'}.</p>
          <div style="display:flex;gap:8px;flex-wrap:wrap">${[['off', 'Off'], ['read', 'Read only'], ['print', 'Read and print']].map(([k, l]) => `<button class="chip" type="button" data-saclm="${k}" aria-pressed="${c.mode === k}">${l}</button>`).join('')}</div></div>
        <div class="panel" style="gap:6px"><h2>Email</h2><p class="muted" style="margin:0">Courier emails go out from the bank's email setup (Admin Desk > Email from the bank). Right now email is <b>${D.email.live ? 'on' : 'not turned on yet'}</b>${D.email.live ? '' : ': orders are saved and their emails are held until it is'}.</p></div>`;
    }
    const dvSel = D.divisions.length > 1 && tab !== 'set' && tab !== 'clover' ? `<select class="input" id="saDv" style="max-width:260px;padding:6px" aria-label="Division"><option value="all">All divisions</option>${D.divisions.map(d => `<option value="${d.id}" ${String(st.dv) === String(d.id) ? 'selected' : ''}>${esc(d.name)}</option>`).join('')}</select>` : '';
    C().main.innerHTML = `<div id="saP"><a class="back" href="#/admin">${I.left}Admin Desk</a><div style="display:flex;flex-wrap:wrap;gap:10px;align-items:center"><div style="flex:1;min-width:220px"><h1>Supplies and Inventory</h1><p class="muted" style="margin:0">Orders, stock, vendors and spend for every division.</p></div>${pend ? `<a class="pill warn" href="#/supplies/approve">${pend} waiting for approval</a>` : ''}${dvSel}</div>${T}${body}</div>`;
    wireAdmin();
  }
  function wireAdmin() {
    const P = document.getElementById('saP'); const { api, toast, esc } = C();
    const v = id => (document.getElementById(id) || {}).value;
    P.addEventListener('click', async e => {
      const b = e.target.closest('button'); if (!b || b.disabled) return;
      try {
        if (b.dataset.sat) { st.tab = b.dataset.sat; return vAdmin(); }
        if (b.dataset.saof) { st.of = b.dataset.saof; return vAdmin(); }
        if (b.dataset.saper) { st.per = b.dataset.saper; return vAdmin(); }
        if (b.dataset.saost) { const [id, to] = b.dataset.saost.split('|'); if (to === 'Cancelled' && !await C().ask('Cancel this order? The orderer gets a notice.')) return; await api('POST', `/admin/supplies/orders/${id}`, { status: to }); toast(to === 'Sent' ? 'Marked sent. Stock updated.' : 'Updated.'); return vAdmin(); }
        if (b.dataset.saok) { await api('POST', `/supplies/orders/${b.dataset.saok}/decide`, { decision: 'approve' }); toast('Approved.'); return vAdmin(); }
        if (b.dataset.saem) {
          const m = await C().get(`/admin/supplies/orders/${b.dataset.saem}/email`);
          const txt = `Subject: ${m.subject}\n\n${m.body}`;
          try { await navigator.clipboard.writeText(txt); toast('Courier email copied. Paste it into Outlook.'); } catch { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([txt], { type: 'text/plain' })); a.download = `supplies-order-${b.dataset.saem}-email.txt`; document.body.appendChild(a); a.click(); a.remove(); toast('Courier email downloaded.'); }
          return;
        }
        if (b.id === 'saPh') { if (!await C().ask('Remove the placeholder items?')) return; await api('DELETE', '/admin/supplies/placeholders'); toast('Placeholders removed.'); return vAdmin(); }
        if (b.dataset.sacnt) { st.count = Number(b.dataset.sacnt); return vAdmin(); }
        if (b.id === 'saCCancel') { st.count = null; return vAdmin(); }
        if (b.id === 'saCSave') { await api('POST', `/admin/supplies/items/${st.count}/count`, { qty: v('sa-cq'), note: v('sa-cn') }); st.count = null; toast('Count saved.'); return vAdmin(); }
        if (b.dataset.sarst) { st.tab = 'restock'; st.restock = Number(b.dataset.sarst); return vAdmin(); }
        if (b.id === 'saRSave') { const r = await api('POST', '/admin/supplies/restocks', { item_id: st.restock, qty: v('sa-rq'), unit_cost: v('sa-rc'), vendor: v('sa-rv'), ref: v('sa-rr'), ordered_on: v('sa-ro'), expected_on: v('sa-re') || null }); st.restock = null; toast(`Saved. Expected ${day(r.expected, true)}.`); return vAdmin(); }
        if (b.dataset.sarcv) { st.recv = Number(b.dataset.sarcv); return vAdmin(); }
        if (b.id === 'saVCancel') { st.recv = null; return vAdmin(); }
        if (b.id === 'saVSave') { await api('POST', `/admin/supplies/restocks/${st.recv}/receive`, { qty: v('sa-vq'), date: v('sa-vd') }); st.recv = null; toast('Added to the shelf.'); return vAdmin(); }
        if (b.dataset.sarcx) { if (!await C().ask('Cancel this restock order?')) return; await api('POST', `/admin/supplies/restocks/${b.dataset.sarcx}/cancel`); return vAdmin(); }
        if (b.id === 'saCsv') return C().download(`/admin/supplies/report.csv?from=${from(st.per, D.today)}`, `supplies-orders-${from(st.per, D.today)}.csv`);
        if (b.id === 'saTpl') return C().download('/admin/supplies/template.csv', 'supplies-items-template.csv');
        if (b.id === 'saImpGo') { st.imp = await api('POST', '/admin/supplies/import', { csv: st.impCsv, dry: false }); toast('Imported.'); return vAdmin(); }
        if (b.id === 'saClLoad') { st.clover = (await C().get('/admin/supplies/clover/items')).items; return vAdmin(); }
        if (b.id === 'saClSync') { const r = await api('POST', '/admin/supplies/clover/sync'); toast(`${r.synced} item${r.synced === 1 ? '' : 's'} synced from Clover.`); return vAdmin(); }
        if (b.dataset.saclun) { await api('POST', `/admin/supplies/clover/unlink/${b.dataset.saclun}`); st.clover = (await C().get('/admin/supplies/clover/items')).items; return vAdmin(); }
        if (b.dataset.saclm) { await api('PUT', '/admin/supplies/clover', { mode: b.dataset.saclm }); toast('Saved.'); return vAdmin(); }
        if (b.dataset.sarm) { const [d, p] = b.dataset.sarm.split('|'); await api('POST', `/admin/supplies/divisions/${d}/staff`, { employee_id: p, remove: true }); return vAdmin(); }
        if (b.dataset.saadd) { const [d, p] = b.dataset.saadd.split('|'); await api('POST', `/admin/supplies/divisions/${d}/staff`, { employee_id: p }); st.find = []; return vAdmin(); }
        if (b.id === 'saNd') { await api('POST', '/admin/supplies/divisions', { name: v('sa-nd') }); toast('Division added.'); return vAdmin(); }
      } catch (err) { toast(err.message); }
    });
    P.addEventListener('change', async e => {
      const t = e.target;
      try {
        if (t.id === 'saDv') { st.dv = t.value; return vAdmin(); }
        if (t.id === 'sa-ri') { st.restock = Number(t.value) || null; return vAdmin(); }
        if (t.id === 'saFile' && t.files[0]) { st.impCsv = await t.files[0].text(); st.imp = await api('POST', '/admin/supplies/import', { csv: st.impCsv, dry: true }); return vAdmin(); }
        if (t.dataset.sacll && t.value) { const [k, id] = t.value.split(':'); await api('POST', '/admin/supplies/clover/link', { clover_id: t.dataset.sacll, ...(k === 'new' ? { division_id: Number(id) } : { item_id: Number(id) }) }); toast('Linked. Its count now comes from Clover.'); st.clover = (await C().get('/admin/supplies/clover/items')).items; return vAdmin(); }
      } catch (err) { toast(err.message); }
    });
    let tm = null;
    P.addEventListener('input', e => {
      const t = e.target; if (!t.dataset.safind) return;
      clearTimeout(tm); tm = setTimeout(async () => { const list = t.value.trim().length >= 2 ? await C().get('/admin/supplies/people?q=' + encodeURIComponent(t.value.trim())) : []; st.find = [Number(t.dataset.safind), list]; const val = t.value; await vAdmin(); const n = document.querySelector(`[data-safind="${t.dataset.safind}"]`); if (n) { n.value = val; n.focus(); } }, 300);
    });
    P.addEventListener('submit', async e => {
      const f = e.target.closest('[data-sadiv]'); if (!f) return; e.preventDefault();
      const fd = new FormData(f); const body = Object.fromEntries(fd.entries()); body.active = fd.get('active') === 'on'; body.staff_role = body.staff_role || null;
      try { await api('PUT', `/admin/supplies/divisions/${f.dataset.sadiv}`, body); toast('Saved.'); vAdmin(); } catch (err) { toast(err.message); }
    });
  }

  async function vItem(id) {
    const { get, esc, I, api, toast, go, showErr } = C();
    const isNew = id === 'new';
    const all = D || await get('/admin/supplies');
    const it = isNew ? { division_id: st.dv !== 'all' ? Number(st.dv) : (all.divisions[0] || {}).id, name: '', category: '', unit: 'each', vendor: '', vendor_sku: '', vendor_link: '', unit_cost: '', reorder_point: 0, reorder_qty: 0, lead_days: 14, max: '', active: true } : all.items.find(x => x.id === Number(id));
    if (!it) return go('#/admin/supplies');
    const cats = [...new Set(all.items.map(i => i.category))];
    const vendors = [...new Set(all.items.map(i => i.vendor).filter(Boolean))];
    C().main.innerHTML = `<a class="back" href="#/admin/supplies">${I.left}Supplies and Inventory</a><h1>${isNew ? 'Add an Item' : 'Edit Item'}</h1>
      <form class="panel" id="siF"><div class="formgrid">
        <div class="field span"><label for="si-n">Item name</label><input class="input" id="si-n" name="name" maxlength="120" required value="${esc(it.name)}" placeholder="e.g. Deposit slips"></div>
        <div class="field"><label for="si-d">Division</label><select class="input" id="si-d" name="division_id">${all.divisions.map(d => `<option value="${d.id}" ${d.id === it.division_id ? 'selected' : ''}>${esc(d.name)}</option>`).join('')}</select></div>
        <div class="field"><label for="si-c">Category</label><input class="input" id="si-c" name="category" maxlength="60" list="si-cl" value="${esc(it.category)}" placeholder="e.g. Teller supplies"><datalist id="si-cl">${cats.map(c => `<option value="${esc(c)}">`).join('')}</datalist></div>
        <div class="field"><label for="si-u">Unit</label><input class="input" id="si-u" name="unit" maxlength="40" value="${esc(it.unit)}" placeholder="e.g. box of 500"></div>
        <div class="field"><label for="si-m">Most per order (optional)</label><input class="input" type="number" min="1" id="si-m" name="max" value="${esc(it.max || '')}"></div>
        <div class="field"><label for="si-v">Vendor</label><input class="input" id="si-v" name="vendor" maxlength="120" list="si-vl" value="${esc(it.vendor)}"><datalist id="si-vl">${vendors.map(c => `<option value="${esc(c)}">`).join('')}</datalist></div>
        <div class="field"><label for="si-k">Vendor item number</label><input class="input" id="si-k" name="vendor_sku" maxlength="60" value="${esc(it.vendor_sku || '')}"></div>
        <div class="field span"><label for="si-l">Vendor link (optional)</label><input class="input" id="si-l" name="vendor_link" maxlength="300" value="${esc(it.vendor_link || '')}" placeholder="https://"></div>
        <div class="field"><label for="si-$">Cost each ($)</label><input class="input" type="number" min="0" step="0.01" id="si-$" name="unit_cost" value="${esc(it.unit_cost)}"><small class="muted">Managers only. Employees never see costs.</small></div>
        <div class="field"><label for="si-t">Vendor lead time</label><input class="input" id="si-t" name="lead_days" value="${esc(isNew ? '2 weeks' : it.leadLabel || it.lead_days)}" placeholder="2 weeks, 6 weeks, 6 months"><small class="muted">How long the vendor takes to restock the bank. Branch delivery is always by Friday.</small></div>
        <div class="field"><label for="si-r">Reorder point</label><input class="input" type="number" min="0" id="si-r" name="reorder_point" value="${esc(it.reorder_point)}"><small class="muted">Alert when what's available drops to this.</small></div>
        <div class="field"><label for="si-q">Usual reorder quantity</label><input class="input" type="number" min="0" id="si-q" name="reorder_qty" value="${esc(it.reorder_qty)}"></div>
        ${isNew ? '<div class="field"><label for="si-s">Starting count on the shelf</label><input class="input" type="number" min="0" id="si-s" name="stock" value="0"></div>' : `<div class="field"><label>On shelf</label><input class="input" value="${it.stock}" disabled><small class="muted">Use Count or Restock on the Inventory tab.</small></div>`}
      </div>
      <label class="toggle"><input type="checkbox" name="active" ${it.active ? 'checked' : ''}><span class="sw"></span><small>Employees can order it</small></label>
      <label class="toggle"><input type="checkbox" name="track_stock" ${it.track_stock !== false ? 'checked' : ''}><span class="sw"></span><small>Track the shelf count (limits orders to what's available and sends reorder alerts). Counting, receiving or importing a count turns this on.</small></label>
      ${it.placeholder ? '<div class="note">This is a <b>placeholder</b>: only managers see it, and it can\'t be ordered.</div>' : ''}
      <p class="err" id="siErr" hidden></p>
      <div class="btnrow"><button class="btn red" type="submit">${isNew ? 'Add item' : 'Save'}</button><a class="btn ghost" href="#/admin/supplies">Cancel</a></div></form>`;
    document.getElementById('siF').addEventListener('submit', async e => {
      e.preventDefault();
      const fd = new FormData(e.target); const body = Object.fromEntries(fd.entries()); body.active = fd.get('active') === 'on'; body.track_stock = fd.get('track_stock') === 'on';
      try { if (isNew) await api('POST', '/admin/supplies/items', body); else await api('PUT', '/admin/supplies/items/' + id, body); toast('Saved.'); st.tab = 'inv'; go('#/admin/supplies'); }
      catch (err) { showErr(document.getElementById('siErr'), err); }
    });
  }

  // Home card for anyone with orders to approve.
  async function home() {
    if (!C().can('supplies.approve')) return '';
    const d = await C().get('/supplies/approvals');
    return d.waiting.length ? `<section class="xsec"><div class="xlist"><a href="#/supplies/approve">${C().ic('list')}<span class="xtx"><b>${d.waiting.length} supplies order${d.waiting.length > 1 ? 's' : ''} to approve</b><small>Approve so the courier can deliver by Friday</small></span>${C().chev()}</a></div></section>` : '';
  }

  window.CC_MODS.push({
    name: 'supplies',
    routes: [[/^#\/supplies$/, () => vOrder('order')], [/^#\/supplies\/(mine|approve)$/, s => vOrder(s)], [/^#\/admin\/supplies$/, vAdmin], [/^#\/admin\/supplies\/item\/(new|\d+)$/, vItem]],
    links: { supplies: () => '#/supplies' },
    tools: () => [['supplies.manage', '#/admin/supplies', 'list', 'Supplies and Inventory', 7, 'Orders, stock, vendors, reorders and spend']],
    home
  });
})();
