/* Shirt order boards (Eddie, Dec 15 2026): names wait on the side until they are dragged (or tapped) onto a size,
   XS to 4XL (youth sizes for guests). The order list builds itself: count per size with the names, CSV or printable sheet.
   Linked to an opportunity, sign-ups and their guests show up on their own with the size picked at sign-up.
   Administrators and the Culture Committee only. */
(function () {
  const C = () => window.CC;
  const st = { id: null, d: null, sel: null, drag: false, poll: null, undo: [], youth: false, settings: false };
  const css = document.createElement('style');
  css.textContent = `.so-top{display:grid;grid-template-columns:minmax(0,300px) minmax(0,1fr);gap:16px;margin:12px 0}
.so-shirt{display:flex;flex-direction:column;align-items:center;justify-content:center}.so-shirt svg{width:100%;max-width:280px;height:auto}
.so-stats{display:flex;gap:26px;flex-wrap:wrap;margin-bottom:10px}.so-stats b{display:block;font-size:2.2rem;line-height:1;font-weight:800}.so-stats b.r{color:var(--red)}.so-stats span{font-size:.85rem;color:var(--muted,#5b6170)}
.so-bars{display:grid;gap:5px}.so-bar{display:grid;grid-template-columns:64px minmax(0,1fr) 26px;align-items:center;gap:8px;font-size:.85rem}.so-bar i{display:block;height:12px;border-radius:6px;background:var(--navy);min-width:2px}.so-bar em{font-style:normal;text-align:right;font-weight:700}
.so-add{display:flex;gap:8px;margin-top:12px;flex-wrap:wrap}.so-add textarea{flex:1 1 220px;min-height:44px;resize:vertical}
.so-tools{display:flex;gap:8px;flex-wrap:wrap;align-items:center;margin:8px 0}.so-tools label{display:flex;gap:6px;align-items:center;font-size:.9rem}.so-tools input[type=checkbox]{width:18px;height:18px;accent-color:var(--red)}
.so-board{display:grid;grid-template-columns:minmax(0,280px) minmax(0,1fr);gap:14px;margin-bottom:18px}
.so-side{position:sticky;top:10px;align-self:start;max-height:calc(100vh - 20px);overflow:auto}
.so-cols{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:10px;align-items:start}
.so-col{background:#fff;border:2px solid var(--line,#dfe2e7);border-radius:14px;padding:10px;min-height:150px;transition:border-color .15s,background .15s}
.so-col h3{color:var(--navy);display:flex;justify-content:space-between;align-items:baseline;font-size:1.25rem;margin:0 0 8px;padding:0 2px 6px;border-bottom:1px solid var(--line,#dfe2e7)}.so-col h3 small{font-size:.85rem;color:var(--muted,#5b6170)}
.so-col.youth{background:#f7f7f8}.so-col.over,.so-armed .so-col.so-can{border-color:var(--red)}.so-armed .so-col.so-can{border-style:dashed;cursor:pointer}.so-col.over{background:#fff1f1}
.so-list{display:flex;flex-direction:column;gap:6px;min-height:36px}
.so-chip{display:flex;align-items:center;gap:6px;background:#f7f7f8;border:1px solid var(--line,#dfe2e7);border-radius:10px;padding:4px 4px 4px 10px;min-height:44px;cursor:grab;user-select:none;-webkit-user-select:none;-webkit-touch-callout:none;touch-action:manipulation}
.so-chip.sel{border-color:var(--red);box-shadow:0 0 0 2px var(--red)}.so-chip.gone{opacity:.6}
.so-chip{color:var(--fg,#1f1f1f)}.so-chip .n{color:var(--fg,#1f1f1f);flex:1;font-weight:600;font-size:.95rem;overflow-wrap:anywhere;line-height:1.2}.so-chip .n small{display:block;font-weight:400;color:var(--muted,#5b6170);font-size:.75rem}
.so-chip button{min-height:34px;min-width:34px;padding:0 8px;font-size:.8rem;border-radius:8px;border:1px solid var(--line,#dfe2e7);background:#fff;color:var(--fg,#1f1f1f);cursor:pointer;flex:none}
.so-chip .cut{font-weight:700}.so-chip .cut.W{background:#fde2e4;color:#8a0010;border-color:#f3b9be}.so-chip .cut.M{background:#e3e6f4;color:#1b2560;border-color:#c3c9e6}
.so-empty{font-size:.85rem;color:var(--muted,#5b6170);padding:6px 2px}
.so-top .stbl{min-width:0!important;width:100%}.so-order td.c{font-weight:800;font-size:1.2rem;white-space:nowrap}
#soPick{position:fixed;left:0;right:0;bottom:0;background:var(--navy);color:#fff;padding:10px 12px calc(10px + env(safe-area-inset-bottom));z-index:50;box-shadow:0 -4px 16px #0003}
#soPick p{margin:0 auto 8px;max-width:1100px}#soPick div{display:flex;gap:6px;flex-wrap:wrap;max-width:1100px;margin:0 auto}
#soPick button{flex:1 0 58px;min-height:44px;background:#fff;color:#1b2560;border:0;border-radius:10px;font-weight:700;cursor:pointer}#soPick button.on{background:var(--red);color:#fff}#soPick button.x{background:transparent;color:#fff;border:1px solid #fff8}
body.so-picking{padding-bottom:150px}
@media(max-width:900px){.so-top{grid-template-columns:minmax(0,1fr)}.so-shirt svg{max-width:220px}}
@media(max-width:760px){.so-board{grid-template-columns:minmax(0,1fr)}.so-side{position:static;max-height:none}.so-cols{grid-template-columns:repeat(2,minmax(0,1fr))}}`;
  document.head.appendChild(css);

  const shirtSvg = (color, design, title) => `<svg viewBox="0 0 400 420" role="img" aria-label="${C().esc(title)} shirt mockup"><path d="M138 20 L96 34 L18 92 L56 170 L98 146 L98 404 L302 404 L302 146 L344 170 L382 92 L304 34 L262 20 C250 46 228 58 200 58 C172 58 150 46 138 20 Z" fill="${C().esc(color)}" stroke="#0003" stroke-width="3" stroke-linejoin="round"/><path d="M138 20 C150 46 172 58 200 58 C228 58 250 46 262 20" fill="none" stroke="#0002" stroke-width="9"/>${design ? `<image href="${C().esc(design)}" x="110" y="86" width="180" height="180" preserveAspectRatio="xMidYMid meet"/>` : '<text x="200" y="190" text-anchor="middle" font-size="18" fill="#fff" opacity=".85">Add the shirt design</text>'}</svg>`;

  function stopPoll() { if (st.poll) { clearInterval(st.poll); st.poll = null; } closePick(); }

  // ---------- list ----------
  async function vList() {
    const { get, esc, main, api, go, toast, I } = C();
    stopPoll();
    const d = await get('/shirt-orders');
    const opts = d.opps.map(o => `<option value="${o.id}">${esc(o.title)}${o.first_date ? ' · ' + C().fmtDate(o.first_date, { month: 'short', day: 'numeric', year: 'numeric' }) : ''}${o.collect_shirts ? ' · shirts' : ''}</option>`).join('');
    main.innerHTML = `<a class="back" href="#/admin">${I.left}Admin</a><h1>Shirt Orders</h1>
      <p class="muted">One board per event that gives out shirts. Drag each name onto a size and the order list builds itself. Link an opportunity and everyone who signs up (and their guests) shows up with the size they picked.</p>
      <div style="display:flex;flex-direction:column;gap:12px">
      ${d.orders.map(o => `<a class="row" href="#/admin/shirts/${o.id}" style="text-decoration:none;color:inherit"><span class="grow"><b>${esc(o.title)}</b><br><small class="muted">${o.sized} of ${o.people} sized${o.opp_title ? ' · sign-ups from ' + esc(o.opp_title) : ''}${o.closed ? ' · closed' : ''}</small></span>›</a>`).join('') || '<p class="muted">No shirt orders yet.</p>'}
      <form class="panel" id="soNew" style="gap:10px"><h2>New Shirt Order</h2><div class="formgrid">
        <div class="field"><label for="so-o">Opportunity (optional)</label><select class="input" id="so-o"><option value="">None, I'll add names</option>${opts}</select><small>Pulls in everyone signed up and their guests.</small></div>
        <div class="field"><label for="so-t">Name</label><input class="input" id="so-t" maxlength="120" placeholder="CNB Wrapping Party"><small>Leave blank to use the opportunity's name.</small></div></div>
        <div class="field"><label for="so-n">Names (optional)</label><textarea class="input" id="so-n" rows="4" placeholder="One per line, or paste a list. Numbers at the start are ignored."></textarea></div>
        <div><button class="btn red" type="submit">Create board</button></div></form></div>`;
    document.getElementById('soNew').addEventListener('submit', async e => {
      e.preventDefault(); const v = id => document.getElementById(id).value;
      try { const r = await api('POST', '/shirt-orders', { opp_id: v('so-o') || null, title: v('so-t').trim() || null, names: v('so-n') }); go('#/admin/shirts/' + r.id); } catch (err) { toast(err.message); }
    });
  }

  // ---------- board ----------
  async function vBoard(id) {
    stopPoll();
    Object.assign(st, { id, sel: null, undo: [], settings: false, youth: false });
    await paint(true);
    st.poll = setInterval(() => {
      if (location.hash !== '#/admin/shirts/' + id) return stopPoll();
      if (document.hidden || st.drag || st.sel || st.settings) return;
      const a = document.activeElement; if (a && a.closest && a.closest('#soB textarea, #soB input, #soB select')) return;
      paint(false).catch(() => {});
    }, 6000);
  }
  const allowedSizes = p => p.sizes === 'adult' ? st.d.adult : [...st.d.adult, ...st.d.youth];
  // Youth buttons on the phone bar: always for guests, for added names only when youth sizes are showing.
  const pickSizes = p => p.sizes === 'adult' || (p.kind !== 'guest' && !st.youth) ? st.d.adult : [...st.d.adult, ...st.d.youth];
  const CUT = { U: 'Uni', W: 'W', M: 'M' };
  const CUTN = { U: 'Unisex', W: "Women's", M: "Men's" };

  async function paint(first) {
    const { get, esc, main, I } = C();
    const d = await get('/shirt-orders/' + st.id); st.d = d;
    const o = d.order; const live = d.people.filter(p => !p.cancelled);
    if (d.people.some(p => d.youth.includes(p.size))) st.youth = true;
    const un = d.people.filter(p => !p.size);
    const sized = live.filter(p => p.size).length;
    const chip = p => `<div class="so-chip${st.sel === p.id ? ' sel' : ''}${p.cancelled ? ' gone' : ''}" data-pid="${p.id}" tabindex="0">
      <span class="n">${esc(p.name)}${p.guest_of ? `<small>Guest of ${esc(p.guest_of)}</small>` : p.cancelled ? '' : p.from_signup ? '<small>Signed up</small>' : ''}${p.cancelled ? '<small>No longer signed up · left off the order</small>' : ''}</span>
      ${o.cuts && !o.closed ? `<button class="cut ${p.cut}" data-act="cut" title="${CUTN[p.cut]} cut. Tap to change.">${CUT[p.cut]}</button>` : o.cuts ? `<small>${CUT[p.cut]}</small>` : ''}
      ${o.closed ? '' : p.size ? `<button data-act="back" aria-label="Send ${esc(p.name)} back to the list">×</button>` : `<button data-act="del" aria-label="Remove ${esc(p.name)}">Remove</button>`}</div>`;
    const sizes = [...d.adult, ...(st.youth ? d.youth : [])];
    const col = s => { const ps = d.people.filter(p => p.size === s); const ok = !st.sel || allowedSizes(d.people.find(p => p.id === st.sel) || { sizes: 'any' }).includes(s);
      return `<div class="so-col${d.youth.includes(s) ? ' youth' : ''}${ok ? ' so-can' : ''}" data-size="${esc(s)}" tabindex="0" aria-label="Size ${esc(s)}"><h3>${esc(s)}<small>${ps.length || ''}</small></h3><div class="so-list">${ps.map(chip).join('') || '<div class="so-empty">Drop names here</div>'}</div></div>`; };
    const counts = sizes.map(s => [s, live.filter(p => p.size === s).length]);
    const mx = Math.max(1, ...counts.map(x => x[1]));
    const total = d.order_list.reduce((a, g) => a + g.qty, 0);
    const html = `<a class="back" href="#/admin/shirts">${I.left}Shirt Orders</a>
      <div style="display:flex;flex-wrap:wrap;gap:10px;align-items:center"><h1 style="flex:1;margin:0">${esc(o.title)} Shirt Order</h1>${o.closed ? '<span class="pill">Closed</span>' : ''}</div>
      <p class="muted" style="margin:4px 0 0">${o.opp ? `Everyone signed up for <b>${esc(o.opp.title)}</b> (and their guests) shows up here on their own, with the size they picked. ` : ''}Drag each name onto a size, or tap a name and pick its size. Saves as you go and updates for everyone working the board.</p>
      ${st.settings ? settingsForm(d) : ''}
      <section class="so-top"><div class="panel so-shirt">${shirtSvg(o.shirt_color, o.design, o.title)}<small class="muted" style="text-align:center">${esc(o.shirt_note || 'Mockup')}</small></div>
        <div class="panel"><div class="so-stats"><div><b>${live.length}</b><span>on the list</span></div><div><b>${sized}</b><span>sized</span></div><div><b class="${live.length - sized ? 'r' : ''}">${live.length - sized}</b><span>still need a size</span></div></div>
          <div class="so-bars">${counts.map(([s, n]) => `<div class="so-bar"><span>${esc(s)}</span><span><i style="width:${n / mx * 100}%;opacity:${n ? 1 : 0.25}"></i></span><em>${n}</em></div>`).join('')}</div>
          ${o.closed ? '' : `<div class="so-add"><textarea class="input" id="soNames" rows="1" placeholder="Add names (one per line, or paste a list)" aria-label="Add names"></textarea><button class="btn red" type="button" data-so="add">Add</button></div>`}</div></section>
      <div class="so-tools">${o.closed ? '' : `<button class="btn sm ghost" type="button" data-so="undo" ${st.undo.length ? '' : 'disabled'}>Undo</button><button class="btn sm ghost" type="button" data-so="reset">Move everyone back to the list</button>
        <label><input type="checkbox" data-so="cuts" ${o.cuts ? 'checked' : ''}> Track women's / men's cut</label>`}
        <label><input type="checkbox" data-so="youth" ${st.youth ? 'checked' : ''}> Show youth sizes (guests)</label>
        <span style="flex:1"></span><button class="btn sm ghost" type="button" data-so="settings">${st.settings ? 'Hide settings' : 'Shirt and settings'}</button><button class="btn sm ghost" type="button" data-so="close">${o.closed ? 'Reopen' : 'Close order'}</button><a class="btn sm red" href="#/admin/shirts/${o.id}/summary">Summary and labels</a></div>
      <p class="muted" style="margin:0 0 10px;font-size:.9rem">${st.sel ? `Now tap a size for ${esc((d.people.find(p => p.id === st.sel) || {}).name || '')}. Tap the name again to cancel.` : 'Tip: tap a name to pick it up, then tap a size. Tap × to send someone back to the list.'}</p>
      <section class="so-board${st.sel ? ' so-armed' : ''}" id="soBoard">
        <div class="panel so-side so-col so-can" data-size=""><h3>Needs a size <small>${un.length || ''}</small></h3><div class="so-list">${un.map(chip).join('') || '<div class="so-empty">Everyone has a size.</div>'}</div></div>
        <div class="so-cols">${sizes.map(col).join('')}</div></section>
      <section class="panel so-order"><h2>Shirt Order List</h2>
        <p class="muted" style="margin:0">${un.filter(p => !p.cancelled).length ? `${un.filter(p => !p.cancelled).length} still need a size: ${un.filter(p => !p.cancelled).map(p => esc(p.name)).join(', ')}.` : 'Everyone has a size. This list is ready to order.'}</p>
        <div class="btnrow" style="margin:10px 0"><button class="btn red" type="button" data-so="copy">Copy order list</button><button class="btn ghost" type="button" data-so="csv">Download CSV</button><button class="btn ghost" type="button" data-so="sheet">Printable summary</button><a class="btn ghost" href="#/admin/shirts/${o.id}/summary">Labels (Avery 8395)</a></div>
        <div class="tablewrap"><table class="stbl"><thead><tr><th>Size</th><th>Qty</th><th>Names</th></tr></thead><tbody>${d.order_list.map(g => `<tr><td><b>${esc(g.size)}</b>${g.cut ? ' ' + esc(g.cut) : ''}</td><td class="c">${g.qty}</td><td>${g.names.map(esc).join(', ')}</td></tr>`).join('') || '<tr><td colspan="3" class="muted">No sizes yet. Drag names onto a size above.</td></tr>'}</tbody>
        <tfoot><tr><td><b>Total</b></td><td class="c">${total}</td><td></td></tr></tfoot></table></div></section>`;
    const sx = window.scrollX, sy = window.scrollY;
    const keep = document.getElementById('soNames'); const typed = keep ? keep.value : '';
    main.innerHTML = `<div id="soB">${html}</div>`;
    if (typed && document.getElementById('soNames')) document.getElementById('soNames').value = typed;
    if (!first) window.scrollTo(sx, sy);
    wire(); pickBar();
  }

  function settingsForm(d) {
    const { esc } = C(); const o = d.order;
    return `<form class="panel" id="soSet" style="gap:10px;margin-top:12px"><h2>Shirt and Settings</h2><div class="formgrid">
      <div class="field"><label for="ss-t">Name</label><input class="input" id="ss-t" value="${esc(o.title)}" maxlength="120"></div>
      <div class="field"><label for="ss-o">Opportunity</label><select class="input" id="ss-o"><option value="">None</option>${(st.opps || []).map(x => `<option value="${x.id}" ${o.opp && o.opp.id === x.id ? 'selected' : ''}>${esc(x.title)}</option>`).join('')}</select><small>Sign-ups and their guests join the board.</small></div>
      <div class="field"><label for="ss-c">Shirt color</label><input class="input" type="color" id="ss-c" value="${esc(o.shirt_color)}" style="height:44px;padding:4px"></div>
      <div class="field"><label for="ss-n">Shirt description</label><input class="input" id="ss-n" value="${esc(o.shirt_note)}" maxlength="200" placeholder="Lighter red shirt, white CNB logo"><small>Shows under the mockup and on the printable sheet.</small></div></div>
      <div class="field"><label for="ss-d">Shirt design picture (PNG or JPEG)</label><input class="input" type="file" id="ss-d" accept="image/png,image/jpeg"><small>${o.design ? 'A picture is on file. Pick a new one to replace it.' : 'Optional. A PNG with a see-through background looks best.'}</small></div>
      <div class="btnrow"><button class="btn red" type="submit">Save</button>${o.design ? '<button class="btn ghost" type="button" data-so="nodesign">Remove picture</button>' : ''}<span style="flex:1"></span><button class="btn ghost" type="button" data-so="delete">Delete this shirt order</button></div></form>`;
  }

  // Shrinks a picture to 900px on its longest side so it uploads quickly (PNG keeps a see-through background).
  function shrink(file) {
    return new Promise((res, rej) => {
      const img = new Image(); const url = URL.createObjectURL(file);
      img.onload = () => { const k = Math.min(1, 900 / Math.max(img.width, img.height)); const c = document.createElement('canvas'); c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
        c.getContext('2d').drawImage(img, 0, 0, c.width, c.height); URL.revokeObjectURL(url); res(c.toDataURL(file.type === 'image/jpeg' ? 'image/jpeg' : 'image/png', 0.9)); };
      img.onerror = () => rej(new Error('That picture could not be read.')); img.src = url;
    });
  }

  async function move(pid, size, noUndo) {
    const { api, toast } = C();
    const p = st.d.people.find(x => x.id === pid); if (!p || (p.size || '') === (size || '')) { st.sel = null; return paint(false); }
    if (size && !allowedSizes(p).includes(size)) { toast(`${p.name} is an employee, so youth sizes aren't an option.`); return; }
    try { await api('PUT', `/shirt-orders/${st.id}/people/${pid}`, { size: size || null }); if (!noUndo) st.undo.push({ pid, size: p.size }); toast(size ? `${p.name}: ${size}` : `${p.name} back on the list`); }
    catch (e) { toast(e.message); }
    st.sel = null; paint(false);
  }

  function orderText() {
    const d = st.d; const o = d.order;
    let t = `${o.title} shirt order\n${o.shirt_note ? o.shirt_note + '\n' : ''}\n`;
    for (const g of d.order_list) t += `${g.size}${g.cut ? ' ' + g.cut : ''}: ${g.qty}  (${g.names.join(', ')})\n`;
    t += `\nTotal shirts: ${d.order_list.reduce((a, g) => a + g.qty, 0)}\n`;
    const left = d.people.filter(p => !p.size && !p.cancelled);
    if (left.length) t += `Still need a size (${left.length}): ${left.map(p => p.name).join(', ')}\n`;
    return t;
  }

  function wire() {
    const { api, toast, ask, download, go } = C();
    const P = document.getElementById('soB'); if (!P) return;
    P.addEventListener('click', async e => {
      if (st.justDragged && Date.now() - st.justDragged < 400) return;
      const b = e.target.closest('button'); const chip = e.target.closest('.so-chip');
      if (b && chip) {
        e.stopPropagation(); const p = st.d.people.find(x => x.id === Number(chip.dataset.pid)); if (!p) return;
        if (b.dataset.act === 'back') return move(p.id, null);
        if (b.dataset.act === 'del') { try { await api('DELETE', `/shirt-orders/${st.id}/people/${p.id}`); toast(`Removed ${p.name}`); } catch (err) { toast(err.message); } return paint(false); }
        if (b.dataset.act === 'cut') { const nx = p.cut === 'U' ? 'W' : p.cut === 'W' ? 'M' : 'U'; try { await api('PUT', `/shirt-orders/${st.id}/people/${p.id}`, { cut: nx }); } catch (err) { toast(err.message); } return paint(false); }
        return;
      }
      if (chip && !st.d.order.closed) { const id = Number(chip.dataset.pid); st.sel = st.sel === id ? null : id; return paint(false); }
      const col = e.target.closest('.so-col');
      if (col && st.sel && !b) return move(st.sel, col.dataset.size || null);
      if (!b) return; const a = b.dataset.so;
      if (a === 'add') {
        const t = document.getElementById('soNames'); if (!t.value.trim()) return;
        try { const r = await api('POST', `/shirt-orders/${st.id}/people`, { names: t.value }); t.value = ''; toast(`Added ${r.added} ${r.added === 1 ? 'name' : 'names'}${r.skipped ? `, ${r.skipped} already on the list` : ''}`); } catch (err) { return toast(err.message); }
        return paint(false);
      }
      if (a === 'undo') { const u = st.undo.pop(); if (u) return move(u.pid, u.size, true); return; }
      if (a === 'reset') { if (!(await ask('Move everyone back to the "Needs a size" list?', { yes: 'Move everyone', danger: false }))) return; try { await api('POST', `/shirt-orders/${st.id}/reset`); st.undo = []; } catch (err) { toast(err.message); } return paint(false); }
      if (a === 'settings') { st.settings = !st.settings; if (st.settings && !st.opps) st.opps = (await C().get('/shirt-orders')).opps; return paint(false); }
      if (a === 'close') { const closing = !st.d.order.closed; if (closing && !(await ask('Close this shirt order? Sign-ups stop joining and you go to the summary and labels. Reopen any time.', { yes: 'Close', danger: false }))) return; try { await api('PUT', `/shirt-orders/${st.id}`, { closed: closing }); } catch (err) { return toast(err.message); } if (closing) { stopPoll(); return go(`#/admin/shirts/${st.id}/summary`); } return paint(false); }
      if (a === 'copy') { try { await navigator.clipboard.writeText(orderText()); toast('Order list copied'); } catch { toast('Copy did not work here. Use Download CSV instead.'); } return; }
      if (a === 'csv') return download(`/shirt-orders/${st.id}/export.csv`, `${st.d.order.title.replace(/[^A-Za-z0-9]+/g, '-')}-shirts.csv`);
      if (a === 'sheet') { window.open(`/api/shirt-orders/${st.id}/sheet`, '_blank', 'noopener'); return; }
      if (a === 'nodesign') { await api('PUT', `/shirt-orders/${st.id}/design`, { design: null }).catch(err => toast(err.message)); return paint(false); }
      if (a === 'delete') { if (!(await ask(`Delete the ${st.d.order.title} shirt order and its sizes? This can't be undone.`, { yes: 'Delete' }))) return; try { await api('DELETE', `/shirt-orders/${st.id}`); toast('Deleted.'); stopPoll(); go('#/admin/shirts'); } catch (err) { toast(err.message); } return; }
    });
    P.addEventListener('change', async e => {
      const a = e.target.dataset && e.target.dataset.so;
      if (a === 'youth') { st.youth = e.target.checked; return paint(false); }
      if (a === 'cuts') { try { await api('PUT', `/shirt-orders/${st.id}`, { cuts: e.target.checked }); toast(e.target.checked ? 'Cut tracking on: tap Uni on a name to switch W / M' : 'Cut tracking off'); } catch (err) { toast(err.message); } return paint(false); }
    });
    const f = document.getElementById('soSet');
    if (f) f.addEventListener('submit', async e => {
      e.preventDefault(); const v = id => document.getElementById(id).value;
      try {
        await api('PUT', `/shirt-orders/${st.id}`, { title: v('ss-t'), opp_id: v('ss-o') || null, shirt_color: v('ss-c'), shirt_note: v('ss-n') });
        const file = document.getElementById('ss-d').files[0];
        if (file) await api('PUT', `/shirt-orders/${st.id}/design`, { design: await shrink(file) });
        st.settings = false; toast('Saved.');
      } catch (err) { return toast(err.message); }
      paint(false);
    });
    const N = document.getElementById('soNames');
    if (N) N.addEventListener('keydown', e => { if (e.key === 'Enter' && !e.shiftKey && !/\n/.test(N.value)) { e.preventDefault(); P.querySelector('[data-so="add"]').click(); } });
    // Keyboard: Enter/Space picks a name up, then Enter on a size drops it.
    P.addEventListener('keydown', e => {
      if ((e.key !== 'Enter' && e.key !== ' ') || e.target.tagName === 'BUTTON' || e.target.closest('textarea,input,select')) return;
      const chip = e.target.closest('.so-chip'), col = e.target.closest('.so-col');
      if (chip && !st.sel) { e.preventDefault(); st.sel = Number(chip.dataset.pid); return paint(false); }
      if (col && st.sel) { e.preventDefault(); move(st.sel, col.dataset.size || null); }
    });
    // Drag and drop with the mouse, a trackpad, a pen or a finger. Built on pointer events instead of the browser's
    // built-in drag and drop, which doesn't work in every browser (Dec 15 2026: names wouldn't drag for Eddie).
    // Mouse: press and move. Touch: press and hold a moment, then move (a quick swipe still scrolls; a tap picks the name).
    const begin = (c, x, y, id, touch) => {
      const d = { pid: Number(c.dataset.pid), chip: c, x, y, id, touch, armed: !touch, on: false };
      if (touch) d.timer = setTimeout(() => { d.armed = true; c.classList.add('sel'); if (navigator.vibrate) navigator.vibrate(15); }, 280);
      st.dd = d;
    };
    const canDrag = t => { const c = t.closest('.so-chip'); return c && !st.d.order.closed && !t.closest('button') ? c : null; };
    P.addEventListener('pointerdown', e => {
      if (e.pointerType === 'touch' || e.button !== 0) return; // fingers use the touch events below
      const c = canDrag(e.target); if (c) begin(c, e.clientX, e.clientY, 'p' + e.pointerId, false);
    });
    P.addEventListener('touchstart', e => {
      if (e.touches.length !== 1) return;
      const c = canDrag(e.target); const t = e.touches[0]; if (c) begin(c, t.clientX, t.clientY, 't' + t.identifier, true);
    }, { passive: true });
    P.addEventListener('dragstart', e => { if (e.target.closest && e.target.closest('.so-chip')) e.preventDefault(); });
  }

  // Document-level listeners for the drag (added once).
  function ddMove(e, X, Y, id) {
    const d = st.dd; if (!d || id !== d.id) return;
    const far = Math.abs(X - d.x) + Math.abs(Y - d.y) > 6;
    if (!d.on) {
      if (!far) return;
      if (!d.armed) { clearTimeout(d.timer); st.dd = null; return; } // a swipe before the hold: let the page scroll
      d.on = true; st.drag = true;
      const r = d.chip.getBoundingClientRect();
      d.dx = d.x - r.left; d.dy = d.y - r.top;
      d.ghost = d.chip.cloneNode(true);
      Object.assign(d.ghost.style, { position: 'fixed', left: r.left + 'px', top: r.top + 'px', width: r.width + 'px', zIndex: 60, pointerEvents: 'none', opacity: '.92', boxShadow: '0 8px 24px #0004', background: '#fff', transform: 'rotate(-2deg)' });
      document.body.appendChild(d.ghost); d.chip.style.opacity = '.35'; document.body.style.userSelect = 'none';
    }
    e.preventDefault();
    d.ghost.style.left = (X - d.dx) + 'px'; d.ghost.style.top = (Y - d.dy) + 'px';
    const el = document.elementFromPoint(X, Y);
    const col = el && el.closest && el.closest('#soB .so-col');
    document.querySelectorAll('#soB .so-col.over').forEach(x => x !== col && x.classList.remove('over'));
    if (col) col.classList.add('over');
    d.col = col || null;
    // Scroll the page when dragging near the top or bottom edge.
    const edge = 70; const h = window.innerHeight;
    clearInterval(d.scroll);
    if (Y < edge || Y > h - edge) { const v = Y < edge ? -12 : 12; d.scroll = setInterval(() => window.scrollBy(0, v), 16); }
  }
  function ddEnd(id, drop) {
    const d = st.dd; if (!d || id !== d.id) return;
    clearTimeout(d.timer); clearInterval(d.scroll); st.dd = null;
    if (!d.on) { if (d.touch && d.armed) d.chip.classList.remove('sel'); return; }
    st.drag = false; d.ghost.remove(); d.chip.style.opacity = ''; document.body.style.userSelect = '';
    document.querySelectorAll('#soB .so-col.over').forEach(x => x.classList.remove('over'));
    st.justDragged = Date.now(); // the click that follows a drag shouldn't pick the name up
    if (drop && d.col) move(d.pid, d.col.dataset.size || null);
  }
  document.addEventListener('pointermove', e => { if (e.pointerType !== 'touch') ddMove(e, e.clientX, e.clientY, 'p' + e.pointerId); });
  document.addEventListener('pointerup', e => ddEnd('p' + e.pointerId, true));
  document.addEventListener('pointercancel', e => ddEnd('p' + e.pointerId, false));
  // Touch: once the hold has armed the drag, the page stops scrolling under the finger.
  const touchOf = e => { const d = st.dd; return d && [...e.changedTouches].find(t => 't' + t.identifier === d.id); };
  document.addEventListener('touchmove', e => { const t = touchOf(e); if (!t) return; if (st.dd.armed) e.preventDefault(); ddMove(e, t.clientX, t.clientY, 't' + t.identifier); }, { passive: false });
  document.addEventListener('touchend', e => { const t = touchOf(e); if (t) { if (st.dd.on) e.preventDefault(); ddEnd('t' + t.identifier, true); } }, { passive: false });
  document.addEventListener('touchcancel', e => { const t = touchOf(e); if (t) ddEnd('t' + t.identifier, false); });
  document.addEventListener('contextmenu', e => { if (st.dd && st.dd.touch) e.preventDefault(); });

  // Phones: after tapping a name, a bar at the bottom offers its sizes.
  function closePick() { const b = document.getElementById('soPick'); if (b) b.remove(); document.body.classList.remove('so-picking'); }
  function pickBar() {
    closePick();
    const p = st.sel && st.d.people.find(x => x.id === st.sel); if (!p) return;
    const { esc } = C();
    const bar = document.createElement('div'); bar.id = 'soPick';
    const list = pickSizes(p);
    bar.innerHTML = `<p>Pick a size for <b>${esc(p.name)}</b></p><div>${list.map(s => `<button type="button" data-s="${esc(s)}" class="${p.size === s ? 'on' : ''}">${esc(s.replace('Youth ', 'Y-'))}</button>`).join('')}${p.size ? '<button type="button" class="x" data-s="">Back to list</button>' : ''}<button type="button" class="x" data-s="__cancel">Cancel</button></div>`;
    document.body.appendChild(bar); document.body.classList.add('so-picking');
    bar.addEventListener('click', e => { const b = e.target.closest('button'); if (!b) return; if (b.dataset.s === '__cancel') { st.sel = null; return paint(false); } move(p.id, b.dataset.s || null); });
  }
  document.addEventListener('keydown', e => { if (e.key === 'Escape' && st.sel) { st.sel = null; paint(false); } });

  // ---------- close-out: summary, who gets what, labels ----------
  async function vSummary(id) {
    stopPoll();
    const { get, esc, main, I } = C();
    const d = await get('/shirt-orders/' + id); st.id = id; st.d = d;
    const o = d.order; const live = d.people.filter(p => !p.cancelled);
    const left = live.filter(p => !p.size);
    const total = d.order_list.reduce((a, g) => a + g.qty, 0);
    const youth = d.order_list.filter(g => d.youth.includes(g.size)); const adult = d.order_list.filter(g => !d.youth.includes(g.size));
    const sum = l => l.reduce((a, g) => a + g.qty, 0);
    const rows = l => l.map(g => `<tr><td><b>${esc(g.size)}</b>${g.cut ? ' ' + esc(g.cut) : ''}</td><td class="c">${g.qty}</td></tr>`).join('');
    const shirt = x => `${x.size ? esc(x.size) : '<span style="color:var(--red)">Size needed</span>'}${o.cuts && x.size && x.cut !== 'U' ? ' ' + (x.cut === 'W' ? "Women's" : "Men's") : ''}`;
    const owners = d.labels.filter(l => l.kind === 'employee');
    const loose = d.people.filter(p => p.kind !== 'employee' && !p.cancelled && !p.guest_of);
    const hqNoFloor = d.labels.filter(l => l.hq && !l.floor).length;
    main.innerHTML = `<div id="soS"><a class="back" href="#/admin/shirts/${id}">${I.left}Back to the board</a>
      <div style="display:flex;flex-wrap:wrap;gap:10px;align-items:center"><h1 style="flex:1;margin:0">${esc(o.title)}: Order Summary</h1>${o.closed ? '<span class="pill">Closed</span>' : '<span class="pill warn">Still open</span>'}</div>
      ${left.length ? `<div class="note" style="margin-top:10px">${left.length} still need a size: ${left.map(p => esc(p.name)).join(', ')}. Their labels say "Size needed".</div>` : ''}
      <section class="so-top"><div class="panel"><h2>What to Order</h2>
        <div class="tablewrap"><table class="stbl so-order" data-nosmart><thead><tr><th>Size</th><th>Qty</th></tr></thead><tbody>${rows(adult)}
        ${youth.length ? `<tr><td><b>Adult total</b></td><td class="c">${sum(adult)}</td></tr>${rows(youth)}<tr><td><b>Youth total</b></td><td class="c">${sum(youth)}</td></tr>` : ''}</tbody>
        <tfoot><tr><td><b>Total shirts</b></td><td class="c">${total}</td></tr></tfoot></table></div></div>
        <div class="panel"><h2>Print</h2>
          <div class="btnrow"><button class="btn red" type="button" data-ss="sheet">Print summary and list</button><button class="btn ghost" type="button" data-ss="csv">Download CSV</button></div>
          <h3 style="margin:14px 0 4px">Shirt labels: Avery 8395</h3>
          <p class="muted" style="margin:0 0 8px">One label per person, with their family's shirts on the same label. ${d.labels.length} labels, 8 per sheet (${Math.ceil(d.labels.length / 8) || 0} sheet${Math.ceil(d.labels.length / 8) === 1 ? '' : 's'}). In label order: branch, then floor.</p>
          <div class="btnrow" style="align-items:flex-end"><label class="field" style="width:200px"><small>Start on label</small><select class="input" id="ssSkip">${[1, 2, 3, 4, 5, 6, 7, 8].map(n => `<option value="${n - 1}">${n}${n === 1 ? ' (new sheet)' : ''}</option>`).join('')}</select></label><button class="btn red" type="button" data-ss="labels">Print labels</button></div>
          <small class="muted">In the print window choose <b>Actual size</b> (or Scale 100%) and <b>Margins: None</b>. Print one page on plain paper first and hold it over a label sheet to check it lines up. Labels go left to right, top to bottom.</small>
          ${hqNoFloor ? `<p class="note" style="margin-top:10px">${hqNoFloor} Midland HQ ${hqNoFloor === 1 ? 'person has' : 'people have'} no floor yet. Add it below; it's saved on their profile for next time.</p>` : ''}</div></section>
      <section class="panel"><h2>Who Gets What</h2><p class="muted" style="margin:0 0 8px">One row per label. Floors are for Midland HQ.</p>
        <div class="tablewrap"><table class="stbl" data-nosmart><thead><tr><th>Name</th><th>Branch</th><th>Floor</th><th>Shirts</th></tr></thead><tbody>
        ${d.labels.map(l => `<tr><td><b>${esc(l.name)}</b>${l.kind !== 'employee' ? ' <span class="pill" title="This name didn\'t match an employee profile, so there\'s no branch or floor.">No profile match</span>' : ''}</td><td>${esc(l.branch || '')}</td>
          <td>${l.kind === 'employee' && (l.hq || l.floor) ? `<input class="input" style="width:80px;padding:4px 8px" data-floor="${l.id}" value="${esc(l.floor || '')}" placeholder="Floor" maxlength="20" aria-label="Floor for ${esc(l.name)}">` : ''}</td>
          <td>${l.shirts.map(x => `${x.self ? '' : esc(x.name) + ': '}<b>${shirt(x)}</b>`).join('<br>')}</td></tr>`).join('') || '<tr><td colspan="4" class="muted">No one on this order yet.</td></tr>'}</tbody></table></div></section>
      ${loose.length && owners.length ? `<details class="panel" ${loose.some(p => p.with_id) ? 'open' : ''}><summary style="cursor:pointer;font-weight:700">Put a family member's shirt on someone's label</summary><p class="muted" style="margin:8px 0">Guests who signed up already ride on their employee's label. For a family member you typed in by name, pick whose label their shirt goes on.</p>
        ${loose.map(p => `<div class="row" style="gap:10px"><span class="grow"><b>${esc(p.name)}</b> <small class="muted">${shirt(p)}</small></span><select class="input" style="width:auto" data-with="${p.id}" ${o.closed ? 'disabled' : ''}><option value="">Their own label</option>${owners.filter(x => x.id !== p.id).map(x => `<option value="${x.id}" ${p.with_id === x.id ? 'selected' : ''}>With ${esc(x.name)}</option>`).join('')}</select></div>`).join('')}
        ${o.closed ? '<small class="muted">Reopen the order to change these.</small>' : ''}</details>` : ''}</div>`;
    const P = document.getElementById('soS');
    P.addEventListener('click', e => {
      const b = e.target.closest('[data-ss]'); if (!b) return;
      if (b.dataset.ss === 'sheet') window.open(`/api/shirt-orders/${id}/sheet`, '_blank', 'noopener');
      if (b.dataset.ss === 'csv') C().download(`/shirt-orders/${id}/export.csv`, `${o.title.replace(/[^A-Za-z0-9]+/g, '-')}-shirts.csv`);
      if (b.dataset.ss === 'labels') window.open(`/api/shirt-orders/${id}/labels?skip=${document.getElementById('ssSkip').value}`, '_blank', 'noopener');
    });
    P.addEventListener('change', async e => {
      const f = e.target.dataset.floor, w = e.target.dataset.with;
      try {
        if (f) { await C().api('PUT', `/shirt-orders/${id}/people/${f}`, { floor: e.target.value }); C().toast('Floor saved.'); }
        else if (w !== undefined) { await C().api('PUT', `/shirt-orders/${id}/people/${w}`, { with_id: e.target.value || null }); C().toast('Saved.'); vSummary(id); }
      } catch (err) { C().toast(err.message); }
    });
  }

  // Sign-up roster: a button to this event's shirt order board.
  async function after(hash) {
    if (!/^#\/admin\/shirts\/\d+$/.test(hash)) closePick();
    const m = /^#\/admin\/roster\/(\d+)$/.exec(hash);
    if (!m || !C().can('shirtorders.manage')) return;
    const opp = Number(m[1]);
    const r = await C().get(`/shirt-orders/for-opp/${opp}`).catch(() => null);
    if (!r || (!r.id && !r.collect_shirts) || location.hash !== hash || document.getElementById('soRosterBtn')) return;
    const row = C().main.querySelector('.btnrow .btnrow') || C().main.querySelector('.btnrow'); if (!row) return;
    const b = document.createElement('button'); b.className = 'btn ghost'; b.id = 'soRosterBtn'; b.type = 'button'; b.textContent = r.id ? 'Shirt order board' : 'Start a shirt order';
    b.addEventListener('click', async () => { try { const x = r.id ? r : await C().api('POST', '/shirt-orders', { opp_id: opp }); C().go('#/admin/shirts/' + x.id); } catch (err) { C().toast(err.message); } });
    row.prepend(b);
  }

  window.CC_MODS.push({
    name: 'shirtorders',
    after,
    routes: [[/^#\/admin\/shirts$/, vList], [/^#\/admin\/shirts\/(\d+)$/, id => vBoard(Number(id))], [/^#\/admin\/shirts\/(\d+)\/summary$/, id => vSummary(Number(id))]],
    tools: () => [['shirtorders.manage', '#/admin/shirts', 'shirt', 'Shirt Orders', 0, 'Drag names onto sizes, get the order list']]
  });
})();
