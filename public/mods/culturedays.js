/* Culture days calendar: the fun days CNB celebrates, for every employee.
   #/culture             the year's calendar, month by month
   Home                  a "Coming up" card once a day is inside its window (14 days ahead by default, adjustable per day)
   #/cc/culture/add      planners paste a year of days at once
   Committee Hub day page: an "Employee calendar" panel (show it, description, emoji, how far ahead it shows on Home).
   The server enforces every rule. */
(function () {
  const C = () => window.CC;
  const md = (d, o) => C().fmtDate(d, o || { weekday: 'short', month: 'short', day: 'numeric' });
  const away = n => (n <= 0 ? 'Today!' : n === 1 ? 'Tomorrow' : `In ${n} days`);
  const daysTo = (iso, t) => Math.round((Date.parse(iso + 'T12:00:00Z') - Date.parse(t + 'T12:00:00Z')) / 864e5);
  const LEADS = [[7, '1 week before'], [14, '2 weeks before'], [21, '3 weeks before'], [0, 'Only on the day']];

  function ticket(d, t, href) {
    const { esc, stub } = C();
    const n = daysTo(d.date, t); const past = n < 0;
    const chip = past ? '' : n <= 0 ? '<span class="xchip n">Today!</span>' : n <= d.promote_days ? `<span class="xchip ro">${away(n)}</span>` : '';
    const tag = href ? 'a' : 'div';
    return `<${tag} class="xtk"${href ? ` href="${href}"` : ''}${past ? ' style="opacity:.55"' : ''}>${stub(d.date)}<div class="xbd"><span class="xorg">${esc(d.kind || 'Culture day')}</span>
      <h3>${d.emoji ? esc(d.emoji) + ' ' : ''}${esc(d.name)}</h3>${d.blurb ? `<span style="color:var(--xmut);font-size:.92rem;line-height:1.4">${esc(d.blurb)}</span>` : ''}
      ${chip ? `<span class="xtags" style="margin-top:6px">${chip}</span>` : ''}</div></${tag}>`;
  }

  // ---------- calendar ----------
  async function vCal(y) {
    const { get, esc, band, main } = C();
    let d;
    try { d = await get('/culture-days' + (y ? '?year=' + y : '')); } catch (e) { main.innerHTML = band('<h1>Culture Days</h1>') + `<div class="empty">${esc(e.message)}</div>`; return; }
    const T = d.today;
    const years = [...new Set([...d.years, Number(T.slice(0, 4)), d.year])].sort();
    const months = [];
    for (const x of d.days) { const k = x.date.slice(0, 7); let m = months.find(z => z.k === k); if (!m) months.push(m = { k, list: [] }); m.list.push(x); }
    const next = d.days.find(x => x.date >= T);
    main.innerHTML = band(`<h1>Culture Days</h1><p>Where #WeAreCommunity meets a little fun: dress-up days, surprises, and days we thank the people who serve our community. Each one shows on Home ahead of time so you can plan.</p>`)
      + `<div id="cdP" style="display:flex;flex-direction:column;gap:16px">
        <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center"><div role="group" aria-label="Year" style="display:flex;gap:6px;flex:1;flex-wrap:wrap">${years.map(v => `<button class="chip" type="button" data-cy="${v}" aria-pressed="${v === d.year}">${v}</button>`).join('')}</div>
          ${d.canPlan ? '<a class="btn sm ghost" href="#/cc/days">Manage in the Committee Hub</a>' : ''}</div>
        ${d.soon.length ? `<section class="xsec"><div class="xsh"><h2>Coming Up</h2></div>${d.soon.map(x => ticket(x, T)).join('')}</section>` : ''}
        ${months.length ? months.map(m => `<section class="xsec"><div class="xgrp">${md(m.k + '-01', { month: 'long', year: 'numeric' })}</div>${m.list.map(x => ticket(x, T)).join('')}</section>`).join('')
          : `<div class="empty">No culture days on the ${d.year} calendar yet.${d.year >= Number(T.slice(0, 4)) ? ' Check back soon.' : ''}</div>`}
        ${!d.soon.length && next ? `<p class="xnote">Next up: ${esc(next.name)} on ${md(next.date, { weekday: 'long', month: 'long', day: 'numeric' })}.</p>` : ''}</div>`;
    document.getElementById('cdP').addEventListener('click', e => { const b = e.target.closest('[data-cy]'); if (b) vCal(Number(b.dataset.cy)); });
  }

  // ---------- Home ----------
  async function home() {
    const d = await C().get('/culture-days/soon');
    if (!d.soon.length) return '';
    return `<section class="xsec"><div class="xsh"><h2>${d.soon.length > 1 ? 'Culture Days Coming Up' : 'Culture Day Coming Up'}</h2><a href="#/culture">Full calendar</a></div>${d.soon.slice(0, 3).map(x => ticket(x, d.today, '#/culture')).join('')}</section>`;
  }

  // ---------- planners: the "Employee calendar" panel on a committee day ----------
  async function panel(slot, id) {
    const { get, api, esc, toast } = C();
    let d;
    try { d = await get(`/cc/days/${id}/calendar`); } catch { slot.innerHTML = ''; return; }
    const known = LEADS.some(([v]) => v === d.promote_days);
    slot.innerHTML = `<div class="panel" style="gap:10px"><h2>Employee Calendar</h2>
      <label class="toggle"><input type="checkbox" id="cd-on" ${d.on_calendar ? 'checked' : ''}><span class="sw"></span><span><b>Show on the employee calendar</b><br><small class="muted">Every employee sees it in Culture days, and on Home ahead of time.</small></span></label>
      <div class="formgrid"><div class="field" style="grid-column:1/-1"><label for="cd-b">What it is and how to join in</label><textarea class="input" id="cd-b" rows="2" maxlength="600" placeholder="e.g. Wear your loudest socks and post a photo in the gallery.">${esc(d.blurb || '')}</textarea></div>
        <div class="field"><label for="cd-e">Emoji (optional)</label><input class="input" id="cd-e" maxlength="16" value="${esc(d.emoji || '')}" placeholder="🧦"></div>
        <div class="field"><label for="cd-l">Show on Home</label><select class="input" id="cd-l">${LEADS.map(([v, l]) => `<option value="${v}" ${v === d.promote_days ? 'selected' : ''}>${l}</option>`).join('')}${known ? '' : `<option value="${d.promote_days}" selected>${d.promote_days} days before</option>`}</select></div></div>
      <div><button class="btn sm red" type="button" id="cd-save">Save</button></div></div>`;
    slot.querySelector('#cd-save').addEventListener('click', async () => {
      const v = s => slot.querySelector(s).value;
      try {
        await api('PUT', `/cc/days/${id}/calendar`, { on_calendar: slot.querySelector('#cd-on').checked, blurb: v('#cd-b').trim(), emoji: v('#cd-e').trim(), promote_days: Number(v('#cd-l')) });
        toast(slot.querySelector('#cd-on').checked ? 'Saved. It is on the employee calendar.' : 'Saved.');
      } catch (e) { toast(e.message); }
    });
  }

  // ---------- planners: paste a year of days ----------
  const st = { text: '', prev: null, lead: 14, kind: 'Culture day' };
  async function vAdd() {
    const { esc, main, I } = C();
    if (!C().can('ccdays.plan')) { main.innerHTML = `<a class="back" href="#/cc/days">${I.left}Back</a><div class="empty">Committee officers and the liaison add culture days.</div>`; return; }
    main.innerHTML = `<div id="caP" style="display:flex;flex-direction:column;gap:14px"><a class="back" href="#/cc/days">${I.left}Culture &amp; impact days</a><h1>Add Culture Days</h1>
      <div class="panel" style="gap:10px"><p class="muted" style="margin:0">Paste one day per line: <b>date | name | what it is and how to join in (optional) | emoji (optional)</b>. Dates can be 2027-01-15 or 1/15/2027. Each day goes straight on the employee calendar, without the 8-week planning timeline. Add a timeline or volunteer spots later from the day's page if it needs one.</p>
        <textarea class="input" id="ca-t" rows="10" style="font-family:ui-monospace,Menlo,monospace;font-size:.85rem" placeholder="1/15/2027 | Crazy Sock Day | Wear your loudest socks and post a photo. | 🧦">${esc(st.text)}</textarea>
        <div class="field" style="max-width:260px"><label for="ca-k">Kind</label><select class="input" id="ca-k">${['Culture day', 'Community impact day'].map(k => `<option ${k === st.kind ? 'selected' : ''}>${k}</option>`).join('')}</select></div>
        <div class="field" style="max-width:260px"><label for="ca-l">Show each on Home</label><select class="input" id="ca-l">${LEADS.map(([v, l]) => `<option value="${v}" ${v === st.lead ? 'selected' : ''}>${l}</option>`).join('')}</select><small class="muted">You can change any single day later.</small></div>
        <div style="display:flex;gap:6px"><button class="btn sm ghost" type="button" data-ca="preview">Check the list</button><button class="btn sm red" type="button" data-ca="save" ${st.prev ? '' : 'disabled'}>Add ${st.prev ? st.prev.length + ' day' + (st.prev.length === 1 ? '' : 's') : 'days'}</button></div></div>
      ${st.prev ? `<section class="xsec"><div class="xgrp">Preview</div>${st.prev.map(x => ticket({ ...x, kind: st.kind, promote_days: st.lead }, C().S.meta ? C().S.meta.today : x.date)).join('')}</section>` : ''}</div>`;
    const P = document.getElementById('caP');
    P.querySelector('#ca-t').addEventListener('input', e => { st.text = e.target.value; if (st.prev) { st.prev = null; P.querySelector('[data-ca="save"]').disabled = true; } });
    P.querySelector('#ca-l').addEventListener('change', e => { st.lead = Number(e.target.value); });
    P.querySelector('#ca-k').addEventListener('change', e => { st.kind = e.target.value; });
    P.addEventListener('click', async e => {
      const b = e.target.closest('[data-ca]'); if (!b || b.disabled) return;
      const body = { text: st.text, promote_days: st.lead, kind: st.kind };
      try {
        if (b.dataset.ca === 'preview') { const r = await C().api('POST', '/cc/culture-days/bulk', { ...body, preview: true }); st.prev = r.preview; return vAdd(); }
        const r = await C().api('POST', '/cc/culture-days/bulk', body);
        st.text = ''; st.prev = null; C().toast(`Added ${r.added} culture day${r.added === 1 ? '' : 's'} to the calendar.`); C().go('#/culture');
      } catch (err) { C().toast(err.message); }
    });
  }

  window.CC_CULTURE = { panel };
  window.CC_MODS.push({
    name: 'culturedays',
    routes: [[/^#\/culture$/, () => vCal()], [/^#\/cc\/culture\/add$/, vAdd]],
    home
  });
})();
