/* Recurring opportunities on the opportunity form: Repeats, upcoming dates employees can sign up for (click to skip),
   how many to show, custom weeks and days. Same words as the preview (mockup v89). The shifts on the first date are
   the pattern for every date; as dates pass, the next ones roll in automatically. */
(function () {
  const C = () => window.CC;
  const WD = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'], ORD = ['first', 'second', 'third', 'fourth', 'fifth'];
  const WDS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  const COUNTS = [4, 6, 8, 12, 26, 52];
  const D = s => { const [y, m, d] = s.split('-').map(Number); return new Date(Date.UTC(y, m - 1, d)); };
  const iso = d => d.toISOString().slice(0, 10);
  const addDays = (d, n) => new Date(d.getTime() + n * 864e5);
  const ordN = n => n + ((n % 10 === 1 && n !== 11) ? 'st' : (n % 10 === 2 && n !== 12) ? 'nd' : (n % 10 === 3 && n !== 13) ? 'rd' : 'th');
  function nthWeekday(y, m, n, wd) { const f = new Date(Date.UTC(y, m, 1)); const d = new Date(Date.UTC(f.getUTCFullYear(), f.getUTCMonth(), 1 + ((wd - f.getUTCDay() + 7) % 7) + (n - 1) * 7)); return d.getUTCMonth() === f.getUTCMonth() ? d : null; }
  // Same rules as the server (src/modules/repeats.js).
  function* pattern(r) {
    const d = D(r.first), wd = d.getUTCDay(), n = Math.ceil(d.getUTCDate() / 7), Y = d.getUTCFullYear(), M = d.getUTCMonth(), dom = d.getUTCDate(), L = 3000;
    if (r.rule === 'daily') for (let i = 0; i < L; i++) yield addDays(d, i);
    else if (r.rule === 'weekdays') for (let i = 0; i < L; i++) { const x = addDays(d, i); if (x.getUTCDay() % 6) yield x; }
    else if (r.rule === 'weekly' || r.rule === 'biweekly') for (let i = 0; i < L; i++) yield addDays(d, i * (r.rule === 'weekly' ? 7 : 14));
    else if (r.rule === 'monthly') for (let k = 0; k < L; k++) { const x = nthWeekday(Y, M + k, n, wd); if (x) yield x; }
    else if (r.rule === 'monthlast') for (let k = 0; k < L; k++) { const e = new Date(Date.UTC(Y, M + k + 1, 0)); yield addDays(e, -((e.getUTCDay() - wd + 7) % 7)); }
    else if (r.rule === 'monthday') for (let k = 0; k < L; k++) { const x = new Date(Date.UTC(Y, M + k, dom)); if (x.getUTCDate() === dom) yield x; }
    else if (r.rule === 'quarterly') for (let k = 0; k < L; k += 3) { const x = nthWeekday(Y, M + k, n, wd); if (x) yield x; }
    else if (r.rule === 'yearly') for (let k = 0; k < 200; k++) { const x = new Date(Date.UTC(Y + k, M, dom)); if (x.getUTCDate() === dom) yield x; }
    else if (r.rule === 'custom') { const days = r.days.length ? r.days : [wd], ev = r.every || 1, wk0 = addDays(d, -wd); for (let i = 0; i < L * 7; i++) { const x = addDays(d, i); if (Math.floor((x - wk0) / (7 * 864e5)) % ev === 0 && days.includes(x.getUTCDay())) yield x; } }
  }
  function upcoming(r, from) { const out = []; for (const x of pattern(r)) { const s = iso(x); if (s >= from) out.push(s); if (out.length >= r.count) break; } return out; }
  function options(first, r) {
    const d = D(first), wd = WD[d.getUTCDay()], n = Math.ceil(d.getUTCDate() / 7);
    const last = d.getUTCDate() + 7 > new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
    const days = (r.days.length ? r.days : [d.getUTCDay()]).slice().sort().map(i => WDS[i]).join(', ');
    return [['none', 'Does not repeat'], ['daily', 'Every day'], ['weekdays', 'Every weekday (Mon to Fri)'], ['weekly', 'Every ' + wd], ['biweekly', 'Every other ' + wd],
      ['monthly', 'Monthly on the ' + ORD[n - 1] + ' ' + wd], ...(last ? [['monthlast', 'Monthly on the last ' + wd]] : []), ['monthday', 'Monthly on the ' + ordN(d.getUTCDate())],
      ['quarterly', 'Every 3 months on the ' + ORD[n - 1] + ' ' + wd], ['yearly', 'Every year on ' + d.toLocaleDateString('en-US', { month: 'long', day: 'numeric', timeZone: 'UTC' })],
      ['custom', 'Custom: every ' + (r.every > 1 ? r.every + ' weeks' : 'week') + ' on ' + days]];
  }

  let st = null;
  async function oppForm({ form, opp, isNew }) {
    const box = form.querySelector('#shifts'); if (!box) return;
    const saved = isNew ? null : (await C().get(`/admin/opps/${opp.id}/repeat`).catch(() => ({ repeat: null }))).repeat;
    st = { form, rule: saved ? saved.rule : 'none', count: saved ? saved.count : 8, every: saved ? saved.every : 1, days: saved ? saved.days : [], skips: new Set(saved ? saved.skips : []), first: saved ? saved.first : null };
    // Other dates of an existing series stay in the form (hidden) so saving keeps them; the visible rows are the first date's pattern.
    const park = document.createElement('div'); park.id = 'repPark'; park.hidden = true;
    form.appendChild(park);
    if (saved) box.querySelectorAll('.shiftedit').forEach(row => { if (row.querySelector('[name=sdate]').value !== saved.first) park.appendChild(row); });
    const panel = document.createElement('div'); panel.id = 'repBox'; panel.className = 'field';
    box.previousElementSibling.insertAdjacentElement('beforebegin', panel);
    const heading = box.previousElementSibling;
    const firstDate = () => { const i = box.querySelector('[name=sdate]'); return i && i.value ? i.value : null; };
    const draw = () => {
      const { esc, fmtDate, S } = C();
      const first = firstDate();
      if (!first) { panel.innerHTML = '<small class="muted">Add a shift with a date to set how it repeats.</small>'; return; }
      st.first = first;
      const on = st.rule !== 'none';
      const dates = on ? upcoming(st, S.meta.today) : [];
      heading.textContent = on ? 'Shifts on each date' : 'Shifts';
      panel.innerHTML = `<label for="repSel">Repeats</label><select class="input" id="repSel" style="max-width:420px">${options(first, st).map(([v, l]) => `<option value="${v}" ${st.rule === v ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select>
        ${on ? `<div style="background:var(--surface-2,#f4f5f7);border-radius:8px;padding:12px;margin-top:8px;display:grid;gap:10px">
          <div style="display:flex;flex-wrap:wrap;gap:10px;align-items:center"><span class="flabel" style="flex:1">Upcoming dates employees can sign up for</span><label for="repCnt" class="muted" style="font-size:.82rem;font-weight:600">Show</label><select class="input" id="repCnt" style="width:auto">${COUNTS.map(n => `<option ${st.count === n ? 'selected' : ''}>${n}</option>`).join('')}</select></div>
          ${st.rule === 'custom' ? `<div style="display:flex;flex-wrap:wrap;gap:8px;align-items:center"><span class="flabel">Every</span><select class="input" id="repEv" style="width:auto;padding:6px" aria-label="How many weeks">${[1, 2, 3, 4].map(n => `<option value="${n}" ${st.every === n ? 'selected' : ''}>${n === 1 ? 'week' : n + ' weeks'}</option>`).join('')}</select><span class="flabel">on</span>${WDS.map((w, i) => `<button type="button" class="chip" data-repday="${i}" aria-pressed="${(st.days.length ? st.days : [D(first).getUTCDay()]).includes(i)}">${w}</button>`).join('')}</div>` : ''}
          <div style="display:flex;flex-wrap:wrap;gap:6px">${dates.map(dt => `<button type="button" class="chip" data-skip="${dt}" aria-pressed="${!st.skips.has(dt)}" title="Click to skip or restore this date">${st.skips.has(dt) ? '<s>' : ''}${fmtDate(dt, { weekday: 'short', month: 'short', day: 'numeric' })}${st.skips.has(dt) ? '</s>' : ''}</button>`).join('') || '<span class="muted">No upcoming dates.</span>'}</div>
          <small class="muted">Click a date to skip it (holidays, for example). As dates pass, the next ones are added automatically, so you set this up once. You can end the series anytime by choosing Does not repeat; dates already posted stay.</small></div>` : ''}`;
    };
    panel.addEventListener('change', e => {
      if (e.target.id === 'repSel') { st.rule = e.target.value; if (st.rule === 'custom' && !st.days.length) st.days = [D(st.first).getUTCDay()]; }
      if (e.target.id === 'repCnt') st.count = Number(e.target.value);
      if (e.target.id === 'repEv') st.every = Number(e.target.value);
      e.stopPropagation(); draw();
    });
    panel.addEventListener('click', e => {
      const sk = e.target.closest('[data-skip]');
      if (sk) { const d = sk.dataset.skip; st.skips.has(d) ? st.skips.delete(d) : st.skips.add(d); draw(); }
      const dy = e.target.closest('[data-repday]');
      if (dy) { const i = Number(dy.dataset.repday); const cur = st.days.length ? st.days : [D(st.first).getUTCDay()]; st.days = cur.includes(i) ? cur.filter(x => x !== i) : cur.concat(i); if (!st.days.length) st.days = [i]; draw(); }
    });
    box.addEventListener('change', e => { if (e.target.name === 'sdate') draw(); });
    draw();
  }
  // Sent with the save: the pattern, plus the shifts. Every visible row must be on the first date.
  function oppBody(f) {
    if (!st || st.form !== f) return {};
    if (st.rule === 'none') return { repeat: { rule: 'none' } };
    const first = f.querySelector('#shifts [name=sdate]').value;
    f.querySelectorAll('#shifts [name=sdate]').forEach(i => { i.value = first; });
    const shifts = [...f.querySelectorAll('.shiftedit')].map(r => ({
      id: r.querySelector('[name=sid]') ? Number(r.querySelector('[name=sid]').value) : undefined,
      date: r.querySelector('[name=sdate]').value, start: r.querySelector('[name=sstart]').value, end: r.querySelector('[name=send]').value,
      capacity: Number(r.querySelector('[name=scap]').value), label: r.querySelector('[name=slabel]').value
    }));
    return { shifts, repeat: { rule: st.rule, first, count: st.count, every: st.every, days: st.days, skips: [...st.skips] } };
  }
  // "Repeats" pill on the admin Opportunities list.
  async function after(hash) {
    if (hash !== '#/admin/opps') return;
    const { repeats } = await C().get('/admin/repeats').catch(() => ({ repeats: [] }));
    if (!repeats.length) return;
    const ids = new Set(repeats.map(x => String(x.opp_id)));
    C().main.querySelectorAll('a[href^="#/admin/opp/"]').forEach(a => {
      const id = a.getAttribute('href').split('/').pop();
      const cell = a.closest('tr') && a.closest('tr').children[1];
      if (ids.has(id) && cell && !cell.querySelector('.reppill')) cell.querySelector('b').insertAdjacentHTML('afterend', ' <span class="pill reppill">Repeats</span>');
    });
  }
  window.CC_MODS.push({ name: 'repeats', oppForm, oppBody, after });
})();
