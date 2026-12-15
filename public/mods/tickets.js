/* Ticketed events: employee Events page and admin Tickets page, live from the preview (mockup v89).
   Same screens and words as the preview; everything saves. The server enforces every rule. */
(function () {
  const C = () => window.CC;
  const TIERS = ['Executive Officers', 'SVPs', 'Banking officers', 'Culture Committee', 'All employees'];
  const KINDS = [['evening', 'Dinner or evening event (0.75 pt for showing up)'], ['luncheon', 'Luncheon (0.38 pt for showing up)'], ['none', 'Other (no points)']];
  const KLABEL = { evening: 'Evening event · 0.75 pt for showing up', luncheon: 'Luncheon · 0.38 pt for showing up', none: 'No points' };
  const DRESS = ['Casual', 'Business casual', 'Business professional', 'Cocktail attire', 'Black tie', 'Western or ranch wear', 'Bank shirt or CNB gear', 'See notes'];
  const st = { claimFor: null, guests: [], releaseFor: null, relSel: new Set(), all: false, past: false };

  const addD = (iso, n) => { const d = new Date(iso + 'T12:00:00'); d.setDate(d.getDate() + n); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); };
  const md = iso => C().fmtDate(iso, { month: 'short', day: 'numeric' });
  // Same release schedule as the server (src/modules/tickets.js).
  function schedule(t) {
    if (t.mode === 'all') return { opens: [0, 1, 2, 3, 4].map(() => t.offer_start), cap: null, late: false };
    const opens = [0, 1, 2, 3, 4].map(i => addD(t.offer_start, i * t.days_per_tier));
    const cap = t.all_by ? addD(t.date, -t.all_by) : null;
    return { opens, cap, late: !!(cap && opens[4] > cap) };
  }
  const windowsFor = t => { const o = schedule(t).opens; return o.map((a, i) => { if (i === 4) return md(a) + ' on'; const b = addD(a, t.days_per_tier - 1); return md(a) + '–' + (a.slice(0, 7) === b.slice(0, 7) ? new Date(b + 'T12:00:00').getDate() : md(b)); }); };
  const MODES = { tiers: 'Tiers: executives first, then each group', all: 'Everyone at once' };
  const nextNote = t => (t.next ? `Unclaimed seats go to ${TIERS[t.next.stage]} on ${md(t.next.date)}. Anyone who can claim and hasn't gets a "last call" notice the business day before.` : '');
  const lateNote = t => { const sc = schedule(t); return sc.late ? `This schedule opens to everyone ${md(sc.opens[4])}, after your ${md(sc.cap)} deadline. Shorten the days per group or start the offer sooner.` : ''; };
  const ttime = t => C().fmtT(t.start) + (t.end ? ' to ' + C().fmtT(t.end) : '');

  // ================= employees: Events =================
  // Guest names: saved guests to tap (public/mods/guests.js), or typed names with "Did you mean ...?".
  function guestRows(t) {
    const { esc } = C(); const GS = window.CC_GUESTS; const g = st.guests;
    const max = Math.min(t.max_guests, t.left - 1);
    if (!GS) return g.map((x, i) => `<div class="field"><label for="guest-${i}">Guest ${i + 1} full name</label><input class="input" id="guest-${i}" data-guest="${i}" value="${esc(x.name)}" placeholder="First and last name" maxlength="80"></div>`).join('');
    return GS.chips(g, g.some(x => !x.gid && !x.name.trim()) || g.length < max) + g.map((x, i) => `<div class="field"><span class="flabel">Guest ${i + 1}</span>${GS.nameHtml(x, i, `Guest ${i + 1} full name`)}</div>`).join('');
  }
  function claimForm(t) {
    const { esc } = C();
    const g = st.guests; const max = Math.min(t.max_guests, t.left - 1); const ok = g.every(x => x.gid || x.name.trim());
    return `<div class="panel" style="width:100%;background:var(--surface-2);gap:10px">
      <span class="flabel">${t.max_guests ? `Bringing anyone? Up to ${t.max_guests} guest${t.max_guests > 1 ? 's' : ''} for this event.` : 'This event is employees only.'}</span>
      <div class="notif" role="group" aria-label="Number of guests">${Array.from({ length: t.max_guests + 1 }, (_, n) => n).map(n => `<button class="chip" type="button" data-gcount="${n}" aria-pressed="${g.length === n}" ${n > max ? 'disabled' : ''}>${n ? '+' + n : 'Just me'}</button>`).join('')}</div>
      <div id="tkGuests" style="display:flex;flex-direction:column;gap:10px">${guestRows(t)}</div>
      <small class="muted">${t.left} seat${t.left === 1 ? '' : 's'} left. Guests count toward the table; points go to employees only.</small>
      <div style="display:flex;gap:8px;flex-wrap:wrap"><button class="btn sm red" type="button" id="claimGo" ${ok ? '' : 'disabled'}>Claim ${1 + g.length} seat${g.length ? 's' : ''}</button><button class="btn sm ghost" type="button" id="claimCancel">Cancel</button></div>
    </div>`;
  }
  function releaseForm(m) {
    const { esc } = C();
    const sel = st.relSel, me = sel.has('me'); const n = me ? 1 + m.guests.length : sel.size;
    return `<div class="panel" style="width:100%;background:var(--surface-2);gap:10px"><span class="flabel">Which seats are you giving back?</span>
      <div class="notif" role="group" aria-label="Seats to give back"><button class="chip" type="button" data-relpick="me" aria-pressed="${me}">My seat</button>${m.guests.map((g, i) => `<button class="chip" type="button" data-relpick="g${i}" aria-pressed="${me || sel.has('g' + i)}" ${me ? 'disabled' : ''}>${esc(g)} (guest)</button>`).join('')}</div>
      ${me && m.guests.length ? '<small class="muted">Giving back your seat also releases your guests\' seats.</small>' : ''}
      <div style="display:flex;gap:8px;flex-wrap:wrap"><button class="btn sm red" type="button" id="relGo" ${n ? '' : 'disabled'}>Give back ${n || ''} seat${n === 1 ? '' : 's'}</button><button class="btn sm ghost" type="button" id="relCancel">Keep my seats</button></div></div>`;
  }
  function tkMine(t) {
    const { esc, I } = C(); const m = t.mine;
    if (!t.isToday) return `<div class="meta" style="color:var(--muted)">${I.bell || I.clock}<span>On event day you'll get a reminder to check in when you arrive. Can't make it? Give your seat back so someone else can go.</span></div>`;
    if (m.checked_in_at) {
      const at = new Date(m.checked_in_at).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
      return `<div class="panel" style="background:#e9f7ef;border-color:#9fd6b4;gap:4px;padding:14px"><b style="color:#1d6b3e">${I.check.replace('<svg', '<svg width="18" height="18" style="vertical-align:-3px"')} You're checked in (${at})</b><small class="muted">${m.checked_guests.length ? 'With ' + m.checked_guests.map(esc).join(', ') + '. ' : ''}Enjoy the event. Your points post afterward.</small></div>`;
    }
    return `<div class="panel" style="border:2px solid var(--red);gap:10px;padding:14px"><b>You're going ${Number((t.start || '0').slice(0, 2)) >= 17 ? 'tonight' : 'today'}. Check in when you get there.</b>
      <div class="formgrid" style="grid-template-columns:repeat(auto-fit,minmax(160px,1fr))"><div class="field"><label for="tkc-${t.id}">Check-in code</label><input class="input" id="tkc-${t.id}" inputmode="numeric" maxlength="4" autocomplete="off" placeholder="4 digits" style="font-size:1.2rem;letter-spacing:.2em"><small class="muted">Posted at the CNB table</small></div>
      ${m.guests.length ? `<div class="field"><span class="flabel">Who's with you?</span>${m.guests.map(g => `<label style="display:flex;gap:8px;align-items:center"><input type="checkbox" data-tkg="${t.id}" value="${esc(g)}" checked> ${esc(g)}</label>`).join('')}</div>` : ''}</div>
      <button class="btn red" type="button" data-tkin="${t.id}" style="align-self:flex-start">Check in</button></div>`;
  }
  let evData = null;
  async function vEvents() {
    const { get, band, esc, I, fmtDate, d8, S } = C();
    evData = await get('/tickets');
    if (window.CC_GUESTS && evData.events.some(t => t.max_guests)) await window.CC_GUESTS.load();
    const myM = evData.myMarketId;
    const mkName = id => (S.meta.markets.find(m => m.id === id) || {}).name || '';
    let list = evData.events; const allN = list.length;
    if (!st.all) list = list.filter(t => t.market_id === myM);
    C().main.innerHTML = '<div id="evP">' + band('<h1>Events</h1><p>Tables and tickets the bank has purchased. Claim a seat, then check in when you get there.</p>')
      + `<div class="scopebar">${st.all ? `Showing all markets. <button type="button" data-allm="0">Back to my market</button>` : `Showing ${esc(mkName(myM))} (${list.length} of ${allN}). <button type="button" data-allm="1">View all markets</button>`}</div>
      ${list.length ? '' : '<div class="empty">No events are open to you right now. You will get a notice when one opens.</div>'}<div class="list">${list.map(t => {
        const m = t.mine;
        return `<div class="row" style="flex-direction:column;align-items:stretch;gap:12px">
        <div style="display:flex;gap:12px;align-items:center;flex-wrap:wrap"><div class="cal"><div class="m">${fmtDate(t.date, { month: 'short' })}</div><div class="d">${d8(t.date).getDate()}</div></div>
          <div class="grow"><div class="eyebrow">${esc(t.kindLabel)}</div><h3>${esc(t.title)}</h3><div class="meta">${I.clock}${fmtDate(t.date, { weekday: 'short', month: 'short', day: 'numeric' })}, ${ttime(t)} · ${esc(t.venue)}</div>
          <div class="meta">${I.pin}${esc(t.address)}</div>${t.dress ? `<section class="wear" aria-label="Dress code" style="max-width:520px"><h2>${I.shirt}Dress Code</h2><div class="wbody"><span><span class="wtag">${esc(t.dress)}</span>${t.dress_note ? '<br>' + esc(t.dress_note) : ''}</span></div></section>` : ''}
          ${t.contact ? `<div class="meta">${I.people}<span><b>CNB contact:</b> ${esc(t.contact)}</span></div>` : ''}${t.host ? `<small class="muted">Hosted by ${esc(t.host)}</small>` : ''}
          ${t.details ? `<p class="muted" style="margin:4px 0 0;font-size:.88rem;white-space:pre-line">${esc(t.details)}</p>` : ''}
          ${t.going.length ? `<div class="meta">${I.check}<span><b>Going:</b> ${t.going.map(c => esc(c.name) + (c.me ? ' (you)' : '') + (c.guests ? ' +' + c.guests : '')).join(', ')}</span></div>` : ''}</div>
          <span class="spots">${t.left} of ${t.seats} seats left</span></div>
        ${m ? tkMine(t) : ''}
        <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center">${m ? `<span class="pill ok">You${m.guests.length ? ' + ' + m.guests.length + ': ' + m.guests.map(esc).join(', ') : ''} · ${1 + m.guests.length} seat${m.guests.length ? 's' : ''}</span>${m.checked_in_at ? '' : st.releaseFor === t.id ? releaseForm(m) : `<button class="btn sm ghost" type="button" data-release="${t.id}">Give back seats</button>`}`
          : st.claimFor === t.id ? claimForm(t) : t.left <= 0 ? '<span class="pill warn">All seats claimed</span>' : `<button class="btn sm red" type="button" data-claim="${t.id}">Claim a seat</button>`}</div>
      </div>`;
      }).join('')}</div></div>`;
    wireEvents();
  }
  function wireEvents() {
    const { api, toast, showErr } = C();
    const P = document.getElementById('evP'); if (!P) return;
    const ev = id => evData.events.find(t => t.id === Number(id));
    P.addEventListener('click', async e => {
      const b = e.target.closest('button'); if (!b || b.disabled) return;
      if (b.dataset.allm) { st.all = b.dataset.allm === '1'; return vEvents(); }
      if (b.dataset.claim) { st.claimFor = Number(b.dataset.claim); st.guests = []; st.releaseFor = null; return vEvents(); }
      if (b.dataset.gcount != null) { const n = Number(b.dataset.gcount); st.guests = Array.from({ length: n }, (_, i) => st.guests[i] || { name: '' }); return vEvents(); }
      if (b.id === 'claimCancel') { st.claimFor = null; st.guests = []; return vEvents(); }
      if (b.id === 'claimGo') {
        b.disabled = true;
        const GS = window.CC_GUESTS;
        try { const r = await api('POST', `/tickets/${st.claimFor}/claim`, { guests: GS ? GS.clean(st.guests) : st.guests.map(x => x.name) }); if (GS && st.guests.length) await GS.load(true); const tid = st.claimFor; if (window.CC_CONFIRM) window.CC_CONFIRM.signup({ ticket: tid, title: (ev(tid) || {}).title }); else toast(`You claimed ${r.seats} seat${r.seats > 1 ? 's' : ''}. See you there.`); st.claimFor = null; st.guests = []; vEvents(); }
        catch (err) { if (GS) GS.showConflict(err, () => st.guests, redrawGuests); toast(err.message); b.disabled = false; }
        return;
      }
      if (b.dataset.release) { st.releaseFor = Number(b.dataset.release); st.relSel = new Set(); st.claimFor = null; return vEvents(); }
      if (b.dataset.relpick) { const k = b.dataset.relpick; if (st.relSel.has(k)) st.relSel.delete(k); else st.relSel.add(k); return vEvents(); }
      if (b.id === 'relCancel') { st.releaseFor = null; return vEvents(); }
      if (b.id === 'relGo') {
        const me = st.relSel.has('me');
        const guests = [...st.relSel].filter(k => k[0] === 'g').map(k => Number(k.slice(1)));
        b.disabled = true;
        try { const r = await api('POST', `/tickets/${st.releaseFor}/release`, me ? { me: true } : { guests }); toast(`Gave back ${r.seats} seat${r.seats > 1 ? 's' : ''}. Thanks for letting someone else go.`); st.releaseFor = null; vEvents(); }
        catch (err) { toast(err.message); b.disabled = false; }
        return;
      }
      if (b.dataset.tkin) {
        const t = ev(b.dataset.tkin);
        const code = (document.getElementById('tkc-' + t.id) || {}).value || '';
        const guests = [...P.querySelectorAll(`[data-tkg="${t.id}"]:checked`)].map(x => x.value);
        if (!/^\d{4}$/.test(code.trim())) return toast('Type the 4-digit code posted at the CNB table.');
        b.disabled = true;
        try { await api('POST', `/tickets/${t.id}/checkin`, { code: code.trim(), guests }); toast("You're checked in. Enjoy the event."); vEvents(); }
        catch (err) { showErr(null, err); b.disabled = false; }
      }
    });
    const okNow = () => { const go = document.getElementById('claimGo'); if (go) go.disabled = !st.guests.every(x => x.gid || x.name.trim()); };
    P.addEventListener('input', e => {
      const g = e.target.closest('[data-guest]'); if (!g) return;
      st.guests[Number(g.dataset.guest)].name = g.value;
      okNow();
    });
    const tg = document.getElementById('tkGuests'); const t0 = st.claimFor && ev(st.claimFor);
    function redrawGuests() { const box = document.getElementById('tkGuests'); if (box && t0) box.innerHTML = guestRows(t0); okNow(); }
    if (tg && t0 && window.CC_GUESTS) {
      // Tapping a saved guest fills the first empty name, or adds a seat when there's room.
      window.CC_GUESTS.wire(tg, { rows: () => st.guests, redraw: redrawGuests, removed: () => vEvents(), opts: { onInput: okNow },
        add: () => { const empty = st.guests.find(x => !x.gid && !x.name.trim()); if (empty) return empty; if (st.guests.length >= Math.min(t0.max_guests, t0.left - 1)) return null; st.guests.push({ name: '' }); setTimeout(() => vEvents(), 0); return st.guests[st.guests.length - 1]; } });
    }
  }

  // ================= admin: Tickets =================
  function tkStatus(t, c, today) {
    if (c.checked_in_at) { const at = new Date(c.checked_in_at).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' }); return ['in', 'Checked in ' + at + (c.guests.length ? ' · ' + c.checked_guests.length + ' of ' + c.guests.length + ' guest' + (c.guests.length > 1 ? 's' : '') : '')]; }
    if (c.attendance === 'attended') return ['in', 'Attended (marked)'];
    if (c.attendance === 'noshow') return ['ns', 'No-show'];
    if (c.attendance === 'excused') return ['ex', 'Excused'];
    return t.date < today ? ['open', 'Not checked in'] : t.date === today ? ['wait', 'Not here yet'] : ['fut', ''];
  }
  let adData = null;
  async function vTickets() {
    const { get, esc, I, fmtDate, S } = C();
    adData = await get('/admin/tickets' + (st.past ? '?past=1' : ''));
    const today = adData.today;
    const dayOpts = (cur, list, lbl) => list.map(n => `<option value="${n}" ${cur === n ? 'selected' : ''}>${lbl(n)}</option>`).join('');
    C().main.innerHTML = `<div id="tkA"><a class="back" href="#/admin">${I.left}Admin Desk</a>
      <div style="display:flex;flex-wrap:wrap;gap:12px;align-items:center"><h1 style="flex:1">Tickets</h1><a class="btn red" href="#/admin/tickets/new">${I.plus.replace('<svg', '<svg width="18" height="18"')}New ticketed event</a></div>
      <p class="muted" style="margin:-8px 0 0">Each event builds its own release schedule from its start date and the days you give each group. Release early anytime if seats aren't moving.</p>
      ${st.past ? '' : `<details class="panel" style="gap:8px"><summary><b>Release rules by market</b> <small class="muted">${esc(adData.rules.map(x => x.market + ': ' + (x.mode === 'all' ? 'everyone at once' : 'tiers')).join(' · '))}</small></summary>
        <small class="muted">Smaller markets can open every event to everyone at once. Each event follows its market's rule unless you pick one on the event.</small>
        <div class="formgrid" style="grid-template-columns:repeat(auto-fit,minmax(220px,1fr))">${adData.rules.filter(x => !adData.myScope || x.market_id === adData.myScope).map(x => `<div class="field"><label for="tr-${x.market_id}">${esc(x.market)}</label><select class="input" id="tr-${x.market_id}" data-trule="${x.market_id}">${Object.entries(MODES).map(([k, l]) => `<option value="${k}" ${x.mode === k ? 'selected' : ''}>${l}</option>`).join('')}</select></div>`).join('')}</div></details>`}
      <div class="toolbar"><button class="chip" type="button" data-past="0" aria-pressed="${!st.past}">Coming up</button><button class="chip" type="button" data-past="1" aria-pressed="${st.past}">Past events</button></div>
      <div class="list">${adData.events.map(t => {
        const used = t.used; const past = t.date < today; const cancelled = t.status === 'cancelled';
        const notIn = t.claims.filter(c => !c.checked_in_at && !c.attendance).length;
        return `<div class="panel">
        <div style="display:flex;flex-wrap:wrap;gap:10px;align-items:flex-start"><div style="flex:1;min-width:0"><div class="eyebrow">${esc(t.market)} · ${fmtDate(t.date, { weekday: 'short', month: 'short', day: 'numeric' })}, ${C().fmtT(t.start)}</div><h2>${esc(t.title)}</h2><small class="muted">${esc(t.venue)} · ${esc(KLABEL[t.kind])}${t.contact ? ' · CNB contact: ' + esc(t.contact) : ''}</small></div>
          ${cancelled ? '<span class="pill bad">Cancelled</span>' : `<span class="pill ${used >= t.seats ? 'warn' : ''}">${used} of ${t.seats} seats claimed</span>${t.date <= today ? `<span class="pill ${t.seatsIn < used ? 'warn' : 'ok'}">${t.seatsIn} of ${used} checked in</span>` : ''}`}</div>
        ${!cancelled && t.date === today ? `<div class="panel" style="background:var(--navy);color:#fff;flex-direction:row;flex-wrap:wrap;gap:14px;align-items:center;padding:14px"><div style="flex:1;min-width:200px"><div class="eyebrow" style="color:#ffd27a">${Number(t.start.slice(0, 2)) >= 17 ? 'Tonight' : 'Today'} · check-in code</div><b style="font-size:2rem;letter-spacing:.25em">${esc(t.code)}</b><br><small style="opacity:.85">Post this at the table. Employees type it in the app to check in.</small></div>${notIn ? `<button class="btn sm" type="button" style="background:#fff;color:var(--navy)" data-tkremind="${t.id}">Remind ${notIn} who haven't checked in</button>` : ''}</div>` : ''}
        ${!cancelled && !past && t.date !== today ? `<small class="muted">Check-in code for the CNB table: <b>${esc(t.code)}</b> (shown big here on event day)</small>` : ''}
        ${past || cancelled ? '' : `${t.mode === 'all' ? `<div class="tiers"><div class="tier ${t.stage >= 4 ? 'now' : ''}">All employees at once<small>${md(t.offer_start)} on${t.release_mode === 'market' ? " · market's rule" : ''}</small></div></div>` : `<div class="tiers">${TIERS.map((n, i) => `<div class="tier ${i < t.stage ? 'done' : i === t.stage ? 'now' : ''}">${n}<small>${windowsFor(t)[i]}</small></div>`).join('')}</div>`}
        <div style="display:flex;flex-wrap:wrap;gap:12px;align-items:center">
          ${t.stage < 4 ? `<button class="btn sm red" type="button" data-nexttier="${t.id}">Release to ${TIERS[t.stage + 1]} now</button>` : '<span class="pill ok">Open to all employees</span>'}
          ${t.stage < 0 ? `<small class="muted">Not open to anyone yet. Offer starts ${md(t.offer_start)}.</small>` : ''}
          <a class="btn sm ghost" href="#/admin/tickets/${t.id}">Edit event</a>
        </div>
        <div class="formgrid" style="grid-template-columns:repeat(auto-fit,minmax(170px,1fr));background:var(--surface-2);padding:12px;border-radius:8px">
          <div class="field"><label for="ts-${t.id}">Offer starts</label><input class="input" type="date" id="ts-${t.id}" data-tset="${t.id}" data-k="offer_start" value="${t.offer_start}"></div>
          ${t.mode === 'all' ? '' : `<div class="field"><label for="td-${t.id}">Days for each group</label><select class="input" id="td-${t.id}" data-tset="${t.id}" data-k="days_per_tier">${dayOpts(t.days_per_tier, [1, 2, 3, 4, 5, 7], n => n + ' day' + (n > 1 ? 's' : ''))}</select></div>`}
          <div class="field"><label for="tg-${t.id}">Guests per employee</label><select class="input" id="tg-${t.id}" data-tset="${t.id}" data-k="max_guests">${dayOpts(t.max_guests, [0, 1, 2, 3, 4, 5, 6], n => (n ? 'Up to +' + n : 'No guests'))}</select></div>
          ${t.mode === 'all' ? '' : `<div class="field"><label for="ta-${t.id}">Open to everyone by</label><select class="input" id="ta-${t.id}" data-tset="${t.id}" data-k="all_by">${dayOpts(t.all_by, [...new Set([0, 3, 7, 14, t.all_by])].sort((a, b) => a - b), n => (n ? n + ' days before event' : 'No deadline'))}</select></div>`}
          <div style="grid-column:1/-1;font-size:.82rem" class="${t.late ? 'note' : 'muted'}">${t.late ? lateNote(t) : (t.mode === 'all' ? 'Everyone ' : 'Each group ') + `${t.notify_scope === 'all' ? 'in every market' : 'in ' + esc(t.market)} gets a push, text and email notice when it opens to them, with a reminder to name their guests. ${nextNote(t)}`}</div>
        </div>`}
        <div class="tablewrap"><table style="min-width:420px"><thead><tr><th>Employee</th><th>Guests</th><th class="num">Seats</th>${t.date <= today && !cancelled ? '<th>Check-in</th>' : ''}</tr></thead><tbody>${t.claims.map(c => {
          const [k, l] = tkStatus(t, c, today); const act = `${t.id}|${c.id}`;
          return `<tr><td><b>${esc(c.name)}</b>${c.active ? '' : ' <small class="muted">(former)</small>'}</td><td>${c.guests.length ? c.guests.map(esc).join(', ') : '<span class="muted">None</span>'}</td><td class="num">${1 + c.guests.length}</td>${t.date <= today && !cancelled ? `<td><span class="pill ${k === 'in' ? 'ok' : k === 'ns' ? 'bad' : k === 'ex' ? '' : 'warn'}">${l}</span>${k === 'open' || k === 'wait' ? ` <button class="btn sm ghost" type="button" data-tkmark="${act}|attended">Mark attended</button>${k === 'open' ? ` <button class="btn sm ghost" type="button" data-tkmark="${act}|noshow">No-show</button> <button class="btn sm ghost" type="button" data-tkmark="${act}|excused">Excused</button>` : ''}` : k === 'ns' || k === 'ex' || (k === 'in' && c.attendance === 'attended' && !c.checked_in_at) ? ` <button class="btn sm ghost" type="button" data-tkmark="${act}|clear">Undo</button>` : ''}</td>` : ''}</tr>`;
        }).join('') || '<tr><td colspan="4" class="muted">No claims yet.</td></tr>'}</tbody></table></div>
        ${past && !cancelled && t.claims.some(c => tkStatus(t, c, today)[0] === 'open') ? '<small class="muted">Anyone not checked in gets a "Did you make it?" notice the morning after. Mark each person attended, no-show or excused.</small>' : ''}
      </div>`;
      }).join('') || `<div class="empty">${st.past ? 'No past ticketed events.' : 'No ticketed events coming up. Add one with New ticketed event.'}</div>`}</div></div>`;
    wireTickets();
  }
  function wireTickets() {
    const { api, toast, ask } = C();
    const P = document.getElementById('tkA'); if (!P) return;
    P.addEventListener('click', async e => {
      const b = e.target.closest('button'); if (!b || b.disabled) return;
      if (b.dataset.past !== undefined && b.dataset.past !== '') { st.past = b.dataset.past === '1'; return vTickets(); }
      if (b.dataset.nexttier) {
        const t = adData.events.find(x => x.id === Number(b.dataset.nexttier));
        if (!(await ask(`Release ${t.title} to ${TIERS[t.stage + 1]} now? They'll get a notice.`, { yes: 'Release now', danger: false }))) return;
        try { await api('POST', `/admin/tickets/${t.id}/release-next`); toast(`Released to ${TIERS[t.stage + 1]}.`); vTickets(); } catch (err) { toast(err.message); }
        return;
      }
      if (b.dataset.tkremind) {
        b.disabled = true;
        try { const r = await api('POST', `/admin/tickets/${b.dataset.tkremind}/remind`); toast(`Reminder sent to ${r.people} ${r.people === 1 ? 'person' : 'people'}.`); } catch (err) { toast(err.message); b.disabled = false; }
        return;
      }
      if (b.dataset.tkmark) {
        const [id, cid, status] = b.dataset.tkmark.split('|');
        try { await api('POST', `/admin/tickets/${id}/claims/${cid}`, { status }); vTickets(); } catch (err) { toast(err.message); }
      }
    });
    P.addEventListener('change', async e => {
      const rl = e.target.closest('[data-trule]');
      if (rl) { try { await api('PUT', '/admin/tickets/rules', { market_id: Number(rl.dataset.trule), mode: rl.value }); toast('Saved. Events in this market follow the new rule.'); vTickets(); } catch (err) { toast(err.message); vTickets(); } return; }
      const el = e.target.closest('[data-tset]'); if (!el) return;
      const k = el.dataset.k; const v = k === 'offer_start' ? el.value : Number(el.value);
      try { await api('PUT', `/admin/tickets/${el.dataset.tset}`, { [k]: v }); toast('Saved.'); vTickets(); } catch (err) { toast(err.message); vTickets(); }
    });
  }

  // ---------- new / edit ticketed event ----------
  let draft = null;
  async function vTNew(id) {
    const { get, esc, I, S, fmtDate, fmtT, roles } = C();
    const isNew = id === 'new';
    const [cs, vs, rl, cur] = await Promise.all([get('/admin/tickets/contacts'), get('/admin/tickets/venues'), get('/admin/tickets/rules'), isNew ? null : get('/admin/tickets').then(async r => r.events.find(x => x.id === Number(id)) || (await get('/admin/tickets?past=1')).events.find(x => x.id === Number(id)))]);
    if (!isNew && !cur) return C().go('#/admin/tickets');
    const mktLocked = roles().includes('mkta') && !roles().includes('admin');
    if (!draft || draft._id !== id) {
      draft = cur ? { _id: id, title: cur.title, host: cur.host || '', market_id: cur.market_id, venue: cur.venue, address: cur.address, date: cur.date, start_time: cur.start, end_time: cur.end || '', kind: cur.kind, dress: cur.dress, dress_note: cur.dress_note, seats: cur.seats, max_guests: cur.max_guests, details: cur.details, poc_id: cur.poc_id || S.me.id, poc_mode: cur.poc_mode, offer_start: cur.offer_start, days_per_tier: cur.days_per_tier, all_by: cur.all_by, release_mode: cur.release_mode || 'market', notify_scope: cur.notify_scope || 'market', status: cur.status, claimed: cur.used }
        : { _id: id, title: '', host: '', market_id: S.me.market_id, venue: '', address: '', date: '', start_time: '18:30', end_time: '', kind: 'evening', dress: 'Business casual', dress_note: '', seats: 8, max_guests: 1, details: '', poc_id: S.me.id, poc_mode: 'each', offer_start: S.meta.today, days_per_tier: 3, all_by: 7, release_mode: 'market', notify_scope: 'market' };
    }
    const d = draft;
    const f = (k, l, ph, span, type, extra) => `<div class="field${span ? ' span' : ''}"><label for="tn-${k}">${l}</label><input class="input" ${type ? `type="${type}"` : ''} id="tn-${k}" data-tn="${k}" value="${esc(d[k])}" placeholder="${ph || ''}" ${extra || ''}></div>`;
    const sel = (k, l, opts, span, note) => `<div class="field${span ? ' span' : ''}"><label for="tn-${k}">${l}</label><select class="input" id="tn-${k}" data-tn="${k}" ${k === 'market_id' && mktLocked ? 'disabled' : ''}>${opts.map(([v, t]) => `<option value="${esc(v)}" ${String(d[k]) === String(v) ? 'selected' : ''}>${esc(t)}</option>`).join('')}</select>${note ? `<small class="muted">${note}</small>` : ''}</div>`;
    const mktRule = (rl.rules.find(x => x.market_id === Number(d.market_id)) || {}).mode || 'tiers';
    const t = { ...d, mode: d.release_mode === 'market' ? mktRule : d.release_mode, date: d.date || S.meta.today, offer_start: d.offer_start || S.meta.today, days_per_tier: Number(d.days_per_tier), all_by: Number(d.all_by) };
    const valid = d.title.trim() && d.venue.trim() && d.address.trim() && d.date && d.start_time && Number(d.seats) > 0;
    const curV = vs.venues.find(v => v.venue === d.venue && v.address === d.address);
    const mk = id2 => (S.meta.markets.find(m => m.id === Number(id2)) || {}).name || '';
    C().main.innerHTML = `<div id="tnP"><a class="back" href="#/admin/tickets">${I.left}Tickets</a><h1>${isNew ? 'New Ticketed Event' : 'Edit Ticketed Event'}</h1>
    <div class="detail"><div class="panel"><div class="formgrid">
      ${f('title', 'Event name', 'e.g. Chamber of Commerce Annual Banquet', true, '', 'maxlength="160"')}
      ${f('host', 'Hosted by (optional)', 'e.g. Midland Chamber of Commerce', true, '', 'maxlength="160"')}
      ${sel('market_id', 'Market', S.meta.markets.map(m => [m.id, m.name]))}
      ${vs.venues.length ? `<div class="field span"><label for="tn-vpick">Saved venue (optional)</label><select class="input" id="tn-vpick" data-vpick><option value="">${curV ? 'Type a different venue below' : 'Pick a saved venue, or type one below'}</option>${S.meta.markets.map(m => { const list = vs.venues.filter(v => v.market_id === m.id); return list.length ? `<optgroup label="${esc(m.name)}">${list.map(v => `<option value="${vs.venues.indexOf(v)}" ${curV === v ? 'selected' : ''}>${esc(v.venue)}</option>`).join('')}</optgroup>` : ''; }).join('')}</select><small class="muted">Fills in the venue name and address. Every venue used on a ticketed event is saved here.</small></div>` : ''}
      ${f('venue', 'Venue name', 'e.g. Horseshoe Arena', false, '', 'maxlength="160"')}
      ${f('address', 'Street address', 'Street, city, state, ZIP', true, '', 'maxlength="240"')}
      ${f('date', 'Event date', '', false, 'date', `min="${S.meta.today}"`)}${f('start_time', 'Start time', '', false, 'time')}
      ${f('end_time', 'End time (optional)', '', false, 'time')}
      ${sel('kind', 'Event type', KINDS, true, 'Sets the points employees earn when they check in: a flat 90 minutes of credit, however long it runs (admin setting).')}
      ${sel('dress', 'Dress code', DRESS.map(x => [x, x]))}
      ${f('dress_note', 'Dress code notes (optional)', 'e.g. Jeans OK, boots encouraged', false, '', 'maxlength="200"')}
      <div class="field"><label for="tn-seats">Seats the bank has</label><input class="input" type="number" min="${d.claimed || 1}" max="500" id="tn-seats" data-tn="seats" value="${esc(d.seats)}"></div>
      ${sel('max_guests', 'Guests per employee', [0, 1, 2, 3, 4, 5, 6].map(n => [n, n ? 'Up to +' + n : 'Employees only']))}
      <div class="field span"><label for="tn-details">Details (optional)</label><textarea class="input" id="tn-details" data-tn="details" maxlength="2000" placeholder="Parking, who to find at the door, what to bring">${esc(d.details)}</textarea></div>
    </div>
    <div class="panel" style="background:var(--surface-2);gap:10px;padding:16px"><b>CNB contact</b>
      <div class="formgrid">${sel('poc_id', 'CNB contact person', cs.contacts.map(p => [p.id, p.name + (p.id === S.me.id ? ' (you)' : '')]))}
      ${sel('poc_mode', 'Notify them', [['each', 'On every sign-up or cancellation'], ['daily', 'Once a day, summary'], ['off', "Don't notify"]])}</div>
      <small class="muted">Defaults to whoever creates it. Employees see this person as the contact for questions. Notices go to the app.</small></div>
    <h2>Release Schedule</h2>
    <div class="formgrid">
      ${sel('release_mode', 'Release', [['market', `${mk(d.market_id)} rule (${mktRule === 'all' ? 'everyone at once' : 'tiers'})`], ['tiers', MODES.tiers], ['all', MODES.all]], true)}
      ${f('offer_start', 'Offer starts', '', false, 'date')}
      ${t.mode === 'all' ? '' : sel('days_per_tier', 'Days for each group', [1, 2, 3, 4, 5, 7].map(n => [n, n + ' day' + (n > 1 ? 's' : '')]))}
      ${t.mode === 'all' ? '' : sel('all_by', 'Open to everyone by', [...new Set([0, 3, 5, 7, 10, 14, Number(d.all_by)])].sort((a, b) => a - b).map(n => [n, n ? n + ' days before event' : 'No deadline']))}
      ${sel('notify_scope', 'Who gets the notices', [['market', `${mk(d.market_id)} employees`], ['all', 'Employees in every market']])}
    </div>
    ${t.mode === 'all' ? `<div class="tiers"><div class="tier now">All employees at once<small>${md(t.offer_start)} on</small></div></div>` : `<div class="tiers">${TIERS.map((n, i) => `<div class="tier ${i === 0 ? 'now' : ''}">${n}<small>${windowsFor(t)[i]}</small></div>`).join('')}</div>`}
    ${d.date && lateNote(t) ? `<div class="note">${lateNote(t)}</div>` : `<small class="muted">${t.mode === 'all' ? 'Everyone gets' : 'Each group gets'} a push, text and email notice when it opens to them, with a reminder to name their guests${t.mode === 'all' ? '' : ' and the date unclaimed seats move to the next group. The business day before each release, anyone who can claim and hasn\'t gets a "last call" notice. You can release early from the Tickets page'}. Notices go out 8 to 5 on business days.</small>`}
    <p class="err" id="tnErr" hidden></p>
    <div style="display:flex;gap:10px;flex-wrap:wrap"><button class="btn red" type="button" id="tnGo" ${valid ? '' : 'disabled'}>${isNew ? 'Create event' : 'Save changes'}</button><a class="btn ghost" href="#/admin/tickets">Cancel</a>
      ${!isNew && d.status !== 'cancelled' ? (d.claimed ? '<button class="btn ghost" type="button" id="tnCancel">Cancel this event</button>' : '<button class="btn ghost" type="button" id="tnDel">Delete event</button>') : ''}</div>
    ${valid ? '' : '<small class="muted">Add a name, venue, address, date, time, and number of seats.</small>'}
    </div>
    <div class="panel" style="background:var(--surface-2)"><div class="eyebrow" style="color:var(--muted)">What employees will see</div>
      <div class="panel" style="gap:6px"><div class="eyebrow">${esc(KLABEL[d.kind])}</div><h3>${esc(d.title || 'Event name')}</h3><div class="meta">${I.clock}${[d.date ? fmtDate(d.date, { weekday: 'short', month: 'short', day: 'numeric' }) : '', d.start_time ? fmtT(d.start_time) : ''].filter(Boolean).join(', ')}${d.end_time ? ' to ' + fmtT(d.end_time) : ''} · ${esc(d.venue || 'Venue')}</div><div class="meta">${I.pin}${esc(d.address || 'Address')}</div><div class="meta">${I.shirt}<span><b>Dress code:</b> ${esc(d.dress)}${d.dress_note ? ' · ' + esc(d.dress_note) : ''}</span></div>${d.host ? `<small class="muted">Hosted by ${esc(d.host)}</small>` : ''}<span class="pill" style="align-self:flex-start">${esc(d.seats)} seats · ${Number(d.max_guests) ? 'up to +' + d.max_guests + ' guest' + (Number(d.max_guests) > 1 ? 's' : '') : 'employees only'}</span><small class="muted">${esc(mk(d.market_id))}</small></div>
      <small class="muted">Employees only see it once it opens to their group.</small></div>
    </div></div>`;
    wireTNew(id, vs.venues);
  }
  function wireTNew(id, venues) {
    const { api, toast, go, ask, showErr } = C();
    const P = document.getElementById('tnP');
    const NUM = ['market_id', 'seats', 'max_guests', 'poc_id', 'days_per_tier', 'all_by'];
    let timer = null;
    const rerender = () => { const a = document.activeElement; const key = a && a.dataset && a.dataset.tn; const pos = a && a.selectionStart; vTNew(id).then(() => { if (key) { const el = document.querySelector(`[data-tn="${key}"]`); if (el) { el.focus(); try { if (pos != null) el.setSelectionRange(pos, pos); } catch (e) { /* date inputs */ } } } }); };
    P.addEventListener('input', e => {
      const el = e.target.closest('[data-tn]'); if (!el) return;
      draft[el.dataset.tn] = NUM.includes(el.dataset.tn) ? Number(el.value) : el.value;
      const go2 = document.getElementById('tnGo');
      if (go2) go2.disabled = !(draft.title.trim() && draft.venue.trim() && draft.address.trim() && draft.date && draft.start_time && Number(draft.seats) > 0);
      clearTimeout(timer); timer = setTimeout(rerender, el.tagName === 'SELECT' || el.type === 'date' ? 0 : 600);
    });
    P.addEventListener('change', e => {
      const v = e.target.closest('[data-vpick]'); if (!v || v.value === '') return;
      const x = venues[Number(v.value)]; draft.venue = x.venue; draft.address = x.address; draft.market_id = x.market_id; rerender();
    });
    P.addEventListener('click', async e => {
      const b = e.target.closest('button'); if (!b || b.disabled) return;
      if (b.id === 'tnGo') {
        b.disabled = true;
        const body = { ...draft }; delete body._id; delete body.status; delete body.claimed;
        try {
          if (id === 'new') { await api('POST', '/admin/tickets', body); toast('Event created. It opens on the release schedule.'); }
          else { await api('PUT', '/admin/tickets/' + id, body); toast('Saved.'); }
          draft = null; go('#/admin/tickets');
        } catch (err) { showErr(document.getElementById('tnErr'), err); b.disabled = false; }
      }
      if (b.id === 'tnDel') {
        if (!(await ask('Delete this event? Nobody has claimed a seat yet.', { yes: 'Delete event' }))) return;
        try { await api('DELETE', '/admin/tickets/' + id); draft = null; toast('Deleted.'); go('#/admin/tickets'); } catch (err) { toast(err.message); }
      }
      if (b.id === 'tnCancel') {
        if (!(await ask('Cancel this event? Everyone with a seat gets a notice and their seats are released.', { yes: 'Cancel event' }))) return;
        try { const r = await api('POST', `/admin/tickets/${id}/cancel`, {}); draft = null; toast(`Cancelled. ${r.people} ${r.people === 1 ? 'person was' : 'people were'} told.`); go('#/admin/tickets'); } catch (err) { toast(err.message); }
      }
    });
  }

  window.CC_MODS.push({
    name: 'tickets',
    routes: [[/^#\/events$/, vEvents], [/^#\/admin\/tickets$/, vTickets], [/^#\/admin\/tickets\/(new|\d+)$/, vTNew]],
    // Replaces the preview links for Events (everyone) and Tickets (people who manage them).
    links: { events: () => '#/events', tickets: () => (C().can('tickets.manage') ? '#/admin/tickets' : null) },
    tools: () => [['tickets.manage', '#/admin/tickets', 'ticket', 'Ticketed Events']]
  });
})();
