'use strict';
(function () {
  // The kiosk token arrives in the URL fragment (never sent to the server in logs), then moves to this tab's storage.
  const frag = location.hash.slice(1);
  if (frag) { sessionStorage.setItem('cc_kiosk', frag); history.replaceState(null, '', '/kiosk.html'); }
  const token = sessionStorage.getItem('cc_kiosk');
  const main = document.getElementById('main');
  const esc = v => String(v == null ? '' : v).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const toast = m => { const t = document.getElementById('toast'); t.textContent = m; t.hidden = false; clearTimeout(toast.h); toast.h = setTimeout(() => { t.hidden = true; }, 3500); };
  // Coordinator PIN: kept in memory only, and forgotten after 5 minutes without use.
  let pin = null, pinTimer = null;
  const keepPin = p => { pin = p; clearTimeout(pinTimer); pinTimer = setTimeout(() => { pin = null; tools = false; if (st) paint(); }, 5 * 60 * 1000); };
  async function api(method, path, body) {
    const r = await fetch('/api/kiosk' + path, { method, headers: { 'X-Kiosk': token || '', 'X-Requested-With': 'cc', ...(pin ? { 'X-Kiosk-Pin': pin } : {}), ...(body ? { 'Content-Type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) { if (d.badPin) { pin = null; tools = false; } const e = new Error(d.error || 'Something went wrong.'); e.data = d; throw e; }
    if (pin) keepPin(pin);
    return d;
  }
  // In-page sheets instead of browser pop-ups (they look the same on every iPad and never block the page).
  function sheet(html, onSubmit) {
    return new Promise(resolve => {
      const wrap = document.createElement('div');
      wrap.className = 'ccmodal'; wrap.setAttribute('role', 'dialog'); wrap.setAttribute('aria-modal', 'true');
      wrap.innerHTML = `<form class="ccbox sheet">${html}</form>`;
      document.body.appendChild(wrap);
      const end = v => { wrap.remove(); resolve(v); };
      const f = wrap.querySelector('form');
      f.addEventListener('submit', async e => { e.preventDefault(); const v = onSubmit ? await onSubmit(f) : true; if (v !== undefined && v !== false) end(v); });
      wrap.addEventListener('click', e => { if (e.target === wrap || e.target.closest('[data-x]')) end(null); });
      wrap.addEventListener('keydown', e => { if (e.key === 'Escape') end(null); });
      const first = f.querySelector('input,select,button[type=submit]'); if (first) first.focus();
    });
  }
  const confirmSheet = (title, yes, note) => sheet(`<h2>${esc(title)}</h2>${note ? `<p class="muted" style="margin:0">${esc(note)}</p>` : ''}<button class="btn red kbig" type="submit">${esc(yes)}</button><button class="btn ghost" type="button" data-x>Go back</button>`);
  const pinInput = (id, label) => `<label for="${id}">${label}</label><input class="input kbig" id="${id}" name="pin" type="password" inputmode="numeric" pattern="[0-9]*" maxlength="6" minlength="4" autocomplete="off" required style="letter-spacing:.4em;text-align:center">`;
  async function askPin() {
    if (pin) return true;
    return !!(await sheet(`<h2>Coordinator PIN</h2>${pinInput('kp', 'Enter the PIN set when this kiosk was opened')}<p class="err" id="kpe" hidden></p><button class="btn red kbig" type="submit">Unlock</button><button class="btn ghost" type="button" data-x>Cancel</button>`, async f => {
      const p = f.pin.value; pin = p;
      try { await api('POST', '/pin/check', {}); keepPin(p); return true; } catch (e) { pin = null; const er = f.querySelector('#kpe'); er.textContent = e.message; er.hidden = false; f.pin.value = ''; f.pin.focus(); return false; }
    }));
  }
  const hm = d => { const t = new Date(d); return t.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', hour12: false, timeZone: 'America/Chicago' }); };
  const hrs = m => (m / 60).toLocaleString('en-US', { maximumFractionDigits: 2 });
  let tools = false, done = [];
  let st = null; let lastIn = null;
  const since = t => new Date(t).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });

  async function load() {
    try {
      st = await api('GET', '/state');
      if (tools && pin) { try { done = (await api('GET', '/done')).rows; } catch (e) { tools = false; } }
      paint();
    } catch (e) { main.innerHTML = `<div class="panel"><h1>Kiosk Closed</h1><p>${esc(e.message)}</p></div>`; }
  }
  function paint(results) {
    main.innerHTML = `<div class="panel"><div class="eyebrow">${esc(st.nonprofit || 'Community National Bank')}</div><h1>${esc(st.title)}</h1>
        <p class="muted" style="margin:0">${esc(st.location)} · ${st.checkedIn.length} here now · ${st.checkedOutToday} checked out today${st.otype === 'social' ? ' · attendance only' : ''}</p></div>
      <div class="panel"><h2>Check In</h2><input class="input kbig" id="q" placeholder="Type your name" autocomplete="off" autocapitalize="words">
        <div class="field"><label for="g">Guests with you</label><select class="input" id="g">${[0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map(n => `<option>${n}</option>`).join('')}</select></div>
        <div class="kres" id="res">${results || ''}</div>
        ${lastIn ? `<div class="note ok">${esc(lastIn.name)} is checked in. <button class="btn sm ghost" id="undo">Undo</button></div>` : ''}</div>
      <div class="panel"><h2>Here Now</h2>${st.checkedIn.length ? `<div class="kres">${st.checkedIn.map(c => `<div style="display:flex;gap:6px;align-items:stretch"><button class="btn ghost kbig" style="flex:1" data-out="${c.id}" data-n="${esc(c.name)}"><span class="kname">${esc(c.name)}${c.guests ? ` <small class="muted">+${c.guests} guest${c.guests === 1 ? '' : 's'}</small>` : ''}</span><small class="muted kin">In at ${since(c.since)}</small><span class="kout">Check Out</span></button>${tools ? `<button class="btn ghost sm" data-rmin="${c.id}" data-n="${esc(c.name)}" title="Remove this check-in">Remove</button>` : ''}</div>`).join('')}</div>` : '<p class="muted" style="margin:0">Nobody checked in yet.</p>'}
        ${st.otype === 'social' ? '' : `<small class="muted">Time is rounded to the nearest ${st.roundTo} minutes.</small>`}</div>
      ${!st.hasPin ? `<form class="panel" id="setPin"><h2>Coordinator: Set a PIN</h2><p class="muted" style="margin:0">Pick a 4 to 6 digit PIN for this kiosk. You'll need it to fix a check-out, edit times, check everyone out, and close the kiosk. Volunteers don't need it.</p>${pinInput('np', 'New PIN')}<button class="btn red" type="submit">Set PIN</button></form>`
        : tools ? `<div class="panel"><h2>Coordinator Tools</h2>
          <div class="btnrow"><button class="btn red" id="allOut" ${st.checkedIn.length ? '' : 'disabled'}>Check everyone out (${st.checkedIn.length})</button><button class="btn ghost" id="lock">Lock tools</button></div>
          <h3 style="margin:8px 0 0">Checked Out Today</h3>
          ${done.length ? `<div class="list">${done.map(d => `<div class="vol" style="flex-wrap:wrap;gap:6px"><span style="flex:1 1 180px;min-width:0"><b>${esc(d.name)}</b>${d.guests ? ` +${d.guests}` : ''}<br><small class="muted">${d.in ? since(d.in) : '?'} to ${d.out ? since(d.out) : '?'} · ${hrs(d.minutes)} hrs</small></span><button class="btn sm ghost" data-edit="${d.id}">Edit times</button><button class="btn sm ghost" data-undo="${d.id}" data-n="${esc(d.name)}">Undo check-out</button></div>`).join('')}</div>` : '<p class="muted" style="margin:0">No one has checked out yet.</p>'}
          <small class="muted">Every change here is saved to the audit log.</small></div>`
        : ''}
      <div class="btnrow">${st.hasPin && !tools ? '<button class="btn ghost sm" id="tools">Coordinator tools</button>' : ''}<button class="btn ghost sm" id="close">Close kiosk</button></div>`;
    const q = document.getElementById('q');
    let h;
    q.addEventListener('input', () => { clearTimeout(h); h = setTimeout(() => search(q.value), 250); });
    if (results !== undefined) { q.focus(); }
    main.querySelectorAll('[data-out]').forEach(b => b.addEventListener('click', async () => {
      if (!await confirmSheet(`Check out ${b.dataset.n}?`, 'Check out')) return;
      try { const r = await api('POST', '/checkout', { employee_id: Number(b.dataset.out) }); toast(st.otype === 'social' ? 'Thanks for coming!' : `Thank you! ${hrs(r.minutes)} hours logged.`); lastIn = null; load(); } catch (e) { toast(e.message); }
    }));
    const sp = document.getElementById('setPin');
    if (sp) sp.addEventListener('submit', async e => {
      e.preventDefault();
      const p = e.target.pin.value;
      try { await api('POST', '/pin', { pin: p }); keepPin(p); toast('PIN set. Keep it to yourself.'); load(); } catch (err) { toast(err.message); }
    });
    const tb = document.getElementById('tools');
    if (tb) tb.addEventListener('click', async () => { if (await askPin()) { tools = true; load(); } });
    const lk = document.getElementById('lock');
    if (lk) lk.addEventListener('click', () => { tools = false; pin = null; paint(); });
    const ao = document.getElementById('allOut');
    if (ao) ao.addEventListener('click', async () => {
      if (!await confirmSheet(`Check everyone out (${st.checkedIn.length})?`, 'Check everyone out', 'Each person gets their own time, from when they checked in until now.')) return;
      try { const r = await api('POST', '/checkout-all', {}); toast(`${r.people} checked out.`); load(); } catch (e) { toast(e.message); }
    });
    main.querySelectorAll('[data-rmin]').forEach(b => b.addEventListener('click', async () => {
      if (!await confirmSheet(`Remove ${b.dataset.n}'s check-in?`, 'Remove check-in', 'No hours are logged for it.')) return;
      try { await api('POST', `/checkin/${b.dataset.rmin}/remove`, {}); toast('Check-in removed.'); load(); } catch (e) { toast(e.message); }
    }));
    main.querySelectorAll('[data-undo]').forEach(b => b.addEventListener('click', async () => {
      if (!await confirmSheet(`Undo ${b.dataset.n}'s check-out?`, 'Undo check-out', 'Their hours come off and they go back on Here now with their original check-in time.')) return;
      try { await api('POST', `/done/${b.dataset.undo}/undo`, {}); toast('Check-out undone.'); load(); } catch (e) { toast(e.message); }
    }));
    main.querySelectorAll('[data-edit]').forEach(b => b.addEventListener('click', async () => {
      const d = done.find(x => String(x.id) === b.dataset.edit); if (!d) return;
      const ok = await sheet(`<h2>Edit Times: ${esc(d.name)}</h2><div class="field"><label for="ei">Checked in</label><input class="input" type="time" id="ei" name="tin" value="${d.in ? hm(d.in) : ''}" required></div>
        <div class="field"><label for="eo">Checked out</label><input class="input" type="time" id="eo" name="tout" value="${d.out ? hm(d.out) : ''}" required></div><small class="muted">Today, Central time. Rounded to the nearest ${st.roundTo} minutes.</small><p class="err" id="ee" hidden></p>
        <button class="btn red" type="submit">Save times</button><button class="btn ghost" type="button" data-x>Cancel</button>`, async f => {
        try { const r = await api('PUT', `/done/${d.id}`, { in: f.tin.value, out: f.tout.value }); toast(`Saved: ${hrs(r.minutes)} hours.`); return true; } catch (e) { const er = f.querySelector('#ee'); er.textContent = e.message; er.hidden = false; return false; }
      });
      if (ok) load();
    }));
    const u = document.getElementById('undo');
    if (u) u.addEventListener('click', async () => { try { await api('POST', '/undo', { employee_id: lastIn.id }); toast('Check-in undone.'); lastIn = null; load(); } catch (e) { toast(e.message); } });
    document.getElementById('close').addEventListener('click', async () => {
      if (!st.hasPin) return toast('Set a coordinator PIN first.');
      if (!await askPin()) return;
      if (!await confirmSheet('Close this kiosk?', 'Close kiosk', st.checkedIn.length ? `${st.checkedIn.length} still checked in. Check everyone out first, or an admin will need to add their hours.` : '')) return;
      try { await api('POST', '/close', {}); sessionStorage.removeItem('cc_kiosk'); pin = null; tools = false; load(); } catch (e) { toast(e.message); }
    });
  }
  async function search(text) {
    const res = document.getElementById('res');
    if (text.trim().length < 2) { res.innerHTML = ''; return; }
    try {
      const { rows } = await api('GET', '/search?q=' + encodeURIComponent(text));
      res.innerHTML = rows.length ? rows.map(r => `<button class="btn ${r.checkedIn ? 'ghost' : 'red'} kbig" data-in="${r.id}" data-n="${esc(r.name)}" ${r.checkedIn ? 'disabled' : ''}><span>${esc(r.name)}</span><small>${esc(r.branch || '')}${r.signedUp ? ' · signed up' + (r.guests ? ` with ${r.guests} guest${r.guests > 1 ? 's' : ''}` : '') : ' · walk-in'}${r.checkedIn ? ' · already here' : ''}</small></button>`).join('') : '<p class="muted" style="margin:0">No match. Check the spelling or ask a committee member.</p>';
      res.querySelectorAll('[data-in]').forEach(b => b.addEventListener('click', async () => {
        try {
          const gsel = document.getElementById('g'); const r0 = rows.find(x => x.id === Number(b.dataset.in));
          const guests = Number(gsel.value) || (r0 && r0.guests) || 0;
          await api('POST', '/checkin', { employee_id: Number(b.dataset.in), guests });
          lastIn = { id: Number(b.dataset.in), name: b.dataset.n }; toast(`Welcome, ${b.dataset.n}!`); load();
        } catch (e) { toast(e.message); }
      }));
    } catch (e) { toast(e.message); }
  }
  if (!token) main.innerHTML = '<div class="panel"><h1>Kiosk Not Open</h1><p>Open it from Admin view &gt; Opportunities &gt; Kiosk.</p></div>';
  else load();
})();
