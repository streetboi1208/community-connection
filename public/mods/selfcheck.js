/* Phone self check-in (0.25-mile geofence), "Are you still here?", missed check-in time, and the sign-up
   confirmation with "Add to calendar" (Eddie, Dec 15 2026). Server: src/modules/selfcheck.js.
   - Sign-up confirmation: a full-screen check mark with the shift details and calendar buttons (window.CC_CONFIRM).
   - Opportunity page on event day: a "Check in" box. The phone shares its location once, when the button is tapped.
   - #/here/:opp: the check-in / check-out page the "Are you still here?" notification opens.
   - #/addtime/:shift: "I was there but didn't check in" (goes to an admin for approval).
   - Home: "You're checked in", "Check in now", and "Did you make it?" cards.
   - Admin opportunity form: phone check-in switch and the map pin for the geofence. */
(function () {
  const C = () => window.CC;
  const css = document.createElement('style');
  css.textContent = `.sc-ov{position:fixed;inset:0;z-index:9999;background:rgba(13,20,56,.72);display:flex;align-items:center;justify-content:center;padding:16px;animation:scfade .18s ease-out}
.sc-card{background:#fff;border-radius:20px;max-width:440px;width:100%;padding:26px 22px 20px;text-align:center;box-shadow:0 20px 60px rgba(0,0,0,.35);animation:scpop .32s cubic-bezier(.2,1.4,.4,1)}
.sc-tick{width:84px;height:84px;margin:0 auto 10px;border-radius:50%;background:var(--red,#cc0000);display:flex;align-items:center;justify-content:center}
.sc-tick svg{width:46px;height:46px;stroke:#fff;stroke-width:3.2;fill:none;stroke-dasharray:40;stroke-dashoffset:40;animation:scdraw .45s .2s ease-out forwards}
.sc-tick.wait{background:var(--navy,#26337a)}
.sc-card h2{margin:4px 0 4px;font-size:1.5rem;color:var(--navy,#26337a)}
.sc-card .sc-sub{color:#555;margin:0 0 14px}
.sc-items{display:grid;gap:10px;text-align:left;margin:0 0 14px}
.sc-item{border:1px solid var(--line,#ddd);border-radius:12px;padding:10px 12px;background:var(--surface-2,#f6f6f7)}
.sc-item b{display:block;color:var(--navy,#26337a)}
.sc-item small{color:#555}
.sc-cal{display:flex;gap:6px;flex-wrap:wrap;margin-top:8px}
.sc-cal a{flex:1;min-width:130px;text-align:center}
.sc-box{border:2px solid var(--navy,#26337a);border-radius:14px;overflow:hidden;margin:8px 0}
.sc-box h2{margin:0;background:var(--navy,#26337a);color:#fff;font-size:1rem;padding:8px 14px;display:flex;gap:8px;align-items:center}
.sc-box h2 svg{width:18px;height:18px}
.sc-box .sc-b{padding:12px 14px;display:grid;gap:10px;background:#fff}
.sc-big{font-size:1.15rem;padding:14px 18px;width:100%}
.sc-note{font-size:.85rem;color:#555;margin:0}
.sc-here{font-size:1.1rem;font-weight:700;color:var(--navy,#26337a)}
.sc-err{color:var(--red,#cc0000);font-weight:600;margin:0}
.sc-pin{display:grid;gap:8px;border:1px solid var(--line);border-radius:12px;padding:12px 14px;margin:0}
.sc-pin legend{font-weight:700;padding:0 6px}
.sc-pin .sc-row{display:flex;gap:6px;flex-wrap:wrap;align-items:center}
@keyframes scfade{from{opacity:0}to{opacity:1}}
@keyframes scpop{from{transform:scale(.85);opacity:0}to{transform:scale(1);opacity:1}}
@keyframes scdraw{to{stroke-dashoffset:0}}
@media (prefers-reduced-motion:reduce){.sc-ov,.sc-card,.sc-tick svg{animation:none;stroke-dashoffset:0}}`;
  document.head.appendChild(css);

  const TICK = '<svg viewBox="0 0 24 24" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>';
  const tm = d => new Date(d).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZone: 'America/Chicago' });
  const day = d => new Date(d).toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric', timeZone: 'America/Chicago' });
  const hm = m => { const h = Math.floor(m / 60), r = m % 60; return h && r ? `${h} hr ${r} min` : h ? `${h} hr` : `${r} min`; };
  const isApple = /iPhone|iPad|Macintosh/.test(navigator.userAgent);

  // ---------- sign-up confirmation ----------
  function calButtons(it) {
    const { esc } = C();
    return `<div class="sc-cal"><a class="btn sm ghost" href="${esc(it.ics)}" target="_blank" rel="noopener">${C().I.cal}${isApple ? 'Apple / Outlook' : 'Outlook / phone'}</a><a class="btn sm ghost" href="${esc(it.google)}" target="_blank" rel="noopener">${C().I.cal}Google Calendar</a></div>`;
  }
  function overlay(html) {
    const ov = document.createElement('div');
    ov.className = 'sc-ov'; ov.setAttribute('role', 'dialog'); ov.setAttribute('aria-modal', 'true'); ov.setAttribute('aria-labelledby', 'scT');
    ov.innerHTML = `<div class="sc-card">${html}</div>`;
    document.body.appendChild(ov);
    const close = () => { ov.remove(); document.removeEventListener('keydown', onKey); };
    const onKey = e => { if (e.key === 'Escape') close(); };
    document.addEventListener('keydown', onKey);
    ov.addEventListener('click', e => { if (e.target === ov || e.target.closest('[data-scclose]')) close(); });
    const done = ov.querySelector('[data-scclose]'); if (done) done.focus();
    if (navigator.vibrate) try { navigator.vibrate(30); } catch { /* not supported */ }
    return ov;
  }
  // opts: { title, shifts: [ids], ticket: id, waitlisted: n }
  async function confirm(opts) {
    const { get, esc } = C();
    const q = opts.ticket ? `ticket=${opts.ticket}` : `shifts=${(opts.shifts || []).join(',')}`;
    const items = (opts.shifts && opts.shifts.length) || opts.ticket ? ((await get('/selfcheck/calendar?' + q).catch(() => ({ items: [] }))).items) : [];
    const waitOnly = !items.length && opts.waitlisted;
    overlay(`<div class="sc-tick ${waitOnly ? 'wait' : ''}">${TICK}</div>
      <h2 id="scT">${waitOnly ? "You're on the waitlist" : opts.ticket ? 'Your seat is saved!' : "You're signed up!"}</h2>
      <p class="sc-sub">${waitOnly ? "If a spot opens, we'll move you up and let you know." : `Thank you for showing up for ${esc(opts.title || 'our community')}.`}${opts.waitlisted && !waitOnly ? ` You're also on the waitlist for ${opts.waitlisted} full shift${opts.waitlisted > 1 ? 's' : ''}.` : ''}</p>
      ${items.length ? `<div class="sc-items">${items.map(it => `<div class="sc-item"><b>${esc(day(it.starts))}</b><small>${tm(it.starts)} – ${tm(it.ends)}${it.where ? ' · ' + esc(it.where) : ''}</small>${calButtons(it)}</div>`).join('')}</div>
      <p class="sc-note" style="margin-bottom:12px">Add it to your phone or computer calendar so you don't miss it.</p>` : ''}
      <button class="btn red" type="button" data-scclose style="width:100%">Done</button>`);
  }
  window.CC_CONFIRM = { signup: confirm };

  // ---------- location ----------
  function locate() {
    return new Promise((resolve, reject) => {
      if (!navigator.geolocation) return reject(new Error("This phone or browser can't share a location. Use the check-in table, or add your time later."));
      navigator.geolocation.getCurrentPosition(p => resolve({ lat: p.coords.latitude, lng: p.coords.longitude, accuracy: p.coords.accuracy }),
        e => reject(new Error(e.code === 1 ? 'Location is turned off for this app. Turn it on in your phone\'s Settings (Privacy > Location), then try again.' : "We couldn't get your location. Step outside or near a window and try again.")),
        { enableHighAccuracy: true, timeout: 15000, maximumAge: 0 });
    });
  }

  // ---------- the check-in box (opportunity page and #/here) ----------
  function boxHtml(st, full) {
    const { esc, I } = C();
    const why = { off: 'Phone check-in is off for this event. Find the check-in table.', no_pin: "Phone check-in isn't set up for this event yet. Find the check-in table, or ask the organizer.",
      early: `Check-in opens at ${st.opensAt ? tm(st.opensAt) : 'an hour before it starts'}.`, over: 'Check-in is closed for today.' };
    let body;
    if (st.checkedIn) {
      body = `<p class="sc-here">${TICK.replace('<svg', '<svg width="20" height="20" style="vertical-align:-4px;stroke:var(--red,#cc0000);stroke-width:3;fill:none"')} You're checked in since ${tm(st.checkedIn.since)}${st.checkedIn.guests ? ` with ${st.checkedIn.guests} guest${st.checkedIn.guests > 1 ? 's' : ''}` : ''}.</p>
        <button class="btn red sc-big" type="button" data-scout>Check out now</button>
        <details><summary class="muted" style="cursor:pointer">I already left. Set the time I left</summary>
          <div style="display:flex;gap:6px;align-items:center;margin-top:8px"><input class="input" type="time" id="scLeft" style="width:auto" aria-label="Time you left"><button class="btn sm ghost" type="button" data-scleft>Check out at this time</button></div></details>
        ${st.checkedIn.via === 'phone' ? '<button class="btn sm ghost" type="button" data-scundo style="justify-self:start">Wrong event? Undo check-in</button>' : ''}`;
    } else if (st.checkedOut) {
      body = `<p class="sc-here">${st.social ? "You're checked out. Thanks for coming!" : `You're checked out. ${hm(st.checkedOut.minutes)} recorded. Thank you!`}</p>`;
    } else if (st.canCheckIn) {
      body = `${st.kioskOpen ? '<p class="sc-note"><b>The check-in table is open too.</b> Check in there or here, not both.</p>' : ''}
        ${st.maxGuests ? `<div class="field"><label for="scG">Guests with you</label><select class="input" id="scG" style="width:auto">${Array.from({ length: st.maxGuests + 1 }, (_, i) => `<option value="${i}" ${i === st.maxGuests ? 'selected' : ''}>${i}</option>`).join('')}</select></div>` : ''}
        <button class="btn red sc-big" type="button" data-scin>${I.pin}I'm here. Check me in</button>
        <p class="sc-note">You need to be within ${st.fenceMiles} miles of ${esc(st.location)}. Your phone shares its location once, when you tap. We save only how far away you were, never where you are, and we don't track you after.</p>`;
    } else {
      body = `<p class="sc-note">${why[st.why] || ''}</p>`;
    }
    return `<section class="sc-box" id="scBox" aria-label="Check in"><h2>${I.check}${full ? esc(st.title) : 'Check In Today'}</h2><div class="sc-b">${body}<p class="sc-err" id="scErr" hidden></p></div></section>`;
  }
  function wireBox(root, oppId, again) {
    const { api, toast } = C();
    const err = m => { const e = root.querySelector('#scErr'); if (e) { e.textContent = m; e.hidden = !m; } };
    root.addEventListener('click', async e => {
      const b = e.target.closest('[data-scin],[data-scout],[data-scleft],[data-scundo]'); if (!b) return;
      err(''); b.disabled = true;
      const label = b.innerHTML;
      try {
        if (b.dataset.scin !== undefined) {
          b.textContent = 'Checking your location…';
          const p = await locate();
          const g = root.querySelector('#scG');
          await api('POST', `/selfcheck/opp/${oppId}/checkin`, { ...p, guests: g ? Number(g.value) : 0 });
          toast("You're checked in. Have a great time!");
        } else if (b.dataset.scout !== undefined) {
          const r = await api('POST', `/selfcheck/opp/${oppId}/checkout`, {});
          toast(r.social ? "You're checked out. Thanks for coming!" : `Checked out. ${hm(r.minutes)} recorded.`);
        } else if (b.dataset.scleft !== undefined) {
          const v = root.querySelector('#scLeft').value; if (!v) throw new Error('Pick the time you left.');
          const r = await api('POST', `/selfcheck/opp/${oppId}/checkout`, { left_at: v });
          toast(`Checked out. ${hm(r.minutes)} recorded.`);
        } else if (b.dataset.scundo !== undefined) {
          await api('POST', `/selfcheck/opp/${oppId}/undo`, {}); toast('Check-in undone.');
        }
        again();
      } catch (x) { err(x.message); b.innerHTML = label; b.disabled = false; }
    });
  }
  async function oppView({ d, refresh }) {
    const { get, main } = C();
    const o = d.opp; if (!o) return;
    const st = await get(`/selfcheck/opp/${o.id}`).catch(() => null);
    const panel = main.querySelector('.detail .panel'); if (!panel) return;
    // Add to calendar for the shifts I'm already on.
    const mine = (d.shifts || []).filter(s => s.my_signup).map(s => s.id);
    if (mine.length) {
      const facts = panel.querySelector('.facts');
      const btn = document.createElement('button'); btn.type = 'button'; btn.className = 'btn sm ghost'; btn.style.justifySelf = 'start';
      btn.innerHTML = `${C().I.cal}Add my shift${mine.length > 1 ? 's' : ''} to my calendar`;
      btn.addEventListener('click', () => confirm({ title: o.title, shifts: mine }));
      (facts || panel).insertAdjacentElement('afterend', btn);
    }
    if (!st || !st.available) return;
    if (!st.checkedIn && !st.checkedOut && !st.canCheckIn && st.why === 'over') return;
    const h = panel.querySelector('h1');
    (h || panel).insertAdjacentHTML('afterend', boxHtml(st, false));
    wireBox(panel.querySelector('#scBox'), o.id, refresh);
  }
  async function vHere(id) {
    const { get, main, I } = C();
    const st = await get(`/selfcheck/opp/${id}`);
    if (!st.available) { main.innerHTML = `<a class="back" href="#/opp/${id}">${I.left}Event details</a><div class="panel"><p>This event isn't happening today.</p></div>`; return; }
    main.innerHTML = `<a class="back" href="#/opp/${id}">${I.left}Event details</a><div style="max-width:520px;margin:0 auto">${boxHtml(st, true)}</div>`;
    wireBox(main.querySelector('#scBox'), id, () => vHere(id));
  }

  // ---------- "I was there but didn't check in" ----------
  async function vAddTime(shiftId) {
    const { get, api, main, esc, I, toast, go } = C();
    const r = await get('/selfcheck/missed');
    const m = r.rows.find(x => x.shift_id === Number(shiftId));
    if (!m) { main.innerHTML = `<a class="back" href="#/activity">${I.left}My activity</a><div class="panel"><p>Your time for this one is already recorded, or the sign-up is too old. Ask a coordinator if something's missing.</p></div>`; return; }
    main.innerHTML = `<a class="back" href="#/">${I.left}Home</a><form class="panel" id="atF" style="max-width:560px;margin:0 auto">
      <div class="eyebrow">Add my time</div><h1>${esc(m.title)}</h1>
      <p class="muted">${esc(day(m.date + 'T12:00:00-06:00'))} · signed up ${m.start ? new Date('2000-01-01T' + m.start).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' }) : ''}–${new Date('2000-01-01T' + m.end).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })}</p>
      <p>You didn't check in at this event. Tell us when you were there and an admin will approve it. Time from the check-in table or phone check-in is approved automatically; time added here needs an admin.</p>
      <div class="formgrid"><div class="field"><label for="atS">Arrived</label><input class="input" type="time" id="atS" value="${esc(m.start)}" required></div>
      <div class="field"><label for="atE">Left</label><input class="input" type="time" id="atE" value="${esc(m.end)}" required></div></div>
      <div class="field"><label for="atW">Why didn't you check in?</label><input class="input" id="atW" maxlength="300" required placeholder="For example: nobody opened check-in, my phone died"></div>
      <p class="err" id="atErr" hidden></p><button class="btn red" type="submit">Send for approval</button></form>`;
    document.getElementById('atF').addEventListener('submit', async e => {
      e.preventDefault();
      try {
        await api('POST', `/selfcheck/missed/${m.shift_id}`, { start: document.getElementById('atS').value, end: document.getElementById('atE').value, why: document.getElementById('atW').value });
        toast('Sent. An admin will approve your time.'); go('#/activity');
      } catch (err) { C().showErr(document.getElementById('atErr'), err); }
    });
  }

  // ---------- Home cards ----------
  async function home() {
    const { get, esc } = C();
    const r = await get('/selfcheck/now');
    const cards = [];
    for (const h of r.here) cards.push(`<a class="sc-item" href="#/here/${h.opp_id}" style="display:block;text-decoration:none"><b>You're checked in at ${esc(h.title)}</b><small>Since ${tm(h.check_in)}. Tap to check out when you leave.</small></a>`);
    for (const o of r.open) cards.push(`<a class="sc-item" href="#/here/${o.opp_id}" style="display:block;text-decoration:none;border-color:var(--red,#cc0000)"><b>${esc(o.title)} is happening now</b><small>At ${esc(o.location)}? Tap to check in from your phone.</small></a>`);
    for (const m of r.missed.slice(0, 2)) cards.push(`<a class="sc-item" href="#/addtime/${m.shift_id}" style="display:block;text-decoration:none"><b>Did you make it to ${esc(m.title)}?</b><small>${esc(day(m.date + 'T12:00:00-06:00'))}. You didn't check in. Tap to add your time for approval.</small></a>`);
    return cards.length ? `<section class="xsec"><div class="xsh"><h2>Check In</h2></div><div class="sc-items">${cards.join('')}</div></section>` : '';
  }

  // ---------- admin: phone check-in + map pin on the opportunity form ----------
  let pin = null;
  async function oppForm({ form, opp, isNew }) {
    const { get, api, esc } = C();
    const cur = isNew ? { on: true, lat: null, lng: null, source: null, miles: 0.25 } : await get(`/admin/selfcheck/opp/${opp.id}`).catch(() => ({ on: true, miles: 0.25 }));
    pin = { form, on: cur.on !== false, lat: cur.lat, lng: cur.lng, source: cur.source, changed: false, clear: false };
    const box = document.createElement('fieldset'); box.className = 'sc-pin'; box.id = 'scPin';
    const status = () => pin.lat != null
      ? `<span class="pill ok">Pinned</span> <small class="muted">${pin.lat.toFixed(5)}, ${pin.lng.toFixed(5)} · ${{ address: 'from the address', here: 'from your location', typed: 'typed in' }[pin.source] || 'set'}</small> <a href="https://www.google.com/maps?q=${pin.lat},${pin.lng}" target="_blank" rel="noopener">Check on map</a>`
      : '<span class="pill warn">No pin yet</span> <small class="muted">Saving with a street address pins it automatically when the address can be found.</small>';
    box.innerHTML = `<legend>Phone check-in</legend>
      <label class="toggle"><input type="checkbox" id="scOn" ${pin.on ? 'checked' : ''}><span class="sw"></span><small>Let people check in and out on their phone when no one has the check-in table open</small></label>
      <small class="muted">Works on event day, from an hour before the first shift, within ${cur.miles || 0.25} miles of the pin. Kiosk and phone check-ins are approved automatically.</small>
      <div id="scSt">${status()}</div>
      <div class="sc-row"><button class="btn sm ghost" type="button" id="scFind">Find the address on the map</button><button class="btn sm ghost" type="button" id="scHere">Use my location (I'm at the spot)</button>${pin.lat != null ? '<button class="btn sm ghost" type="button" id="scClr">Remove pin</button>' : ''}</div>
      <div class="sc-row"><input class="input" id="scPaste" placeholder="Or paste a Google Maps link or 31.9973, -102.0779" style="flex:1;min-width:220px"><button class="btn sm ghost" type="button" id="scUse">Use</button></div>
      <p class="err" id="scPe" hidden></p>`;
    const anchor = form.querySelector('#oa'); const field = anchor && anchor.closest('.field');
    (field ? field.parentNode.insertBefore(box, field.nextSibling) : form.querySelector('button[type=submit]').insertAdjacentElement('beforebegin', box));
    const redraw = () => { box.querySelector('#scSt').innerHTML = status(); };
    const perr = m => { const e = box.querySelector('#scPe'); e.textContent = m || ''; e.hidden = !m; };
    const set = (p, source) => { pin.lat = p.lat; pin.lng = p.lng; pin.source = source; pin.changed = true; pin.clear = false; redraw(); perr(''); };
    box.addEventListener('click', async e => {
      const b = e.target.closest('button'); if (!b) return;
      try {
        if (b.id === 'scFind') { const a = form.querySelector('#oa').value.trim(); if (!a) throw new Error('Type the street address first.'); b.disabled = true; const r = await api('POST', '/admin/selfcheck/geocode', { address: a }); set(r, r.source); }
        if (b.id === 'scHere') { b.disabled = true; set(await locate(), 'here'); }
        if (b.id === 'scUse') { const r = await api('POST', '/admin/selfcheck/geocode', { address: box.querySelector('#scPaste').value }); set(r, 'typed'); }
        if (b.id === 'scClr') { pin.lat = pin.lng = null; pin.clear = true; pin.changed = true; redraw(); }
      } catch (x) { perr(x.message); }
      b.disabled = false;
    });
    box.querySelector('#scOn').addEventListener('change', e => { pin.on = e.target.checked; });
    void esc;
  }
  function oppBody(f) {
    if (!pin || pin.form !== f) return {};
    return { selfcheck: { on: pin.on, ...(pin.changed && pin.lat != null ? { lat: pin.lat, lng: pin.lng, source: pin.source } : {}), ...(pin.clear ? { clear: true } : {}) } };
  }

  window.CC_MODS.push({
    name: 'selfcheck', oppView, oppForm, oppBody, home,
    routes: [[/^#\/here\/(\d+)$/, id => vHere(Number(id))], [/^#\/addtime\/(\d+)$/, vAddTime]]
  });
})();
