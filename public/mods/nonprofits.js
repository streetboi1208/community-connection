/* Nonprofit directory: admin Opportunities | Nonprofits toggle, the directory list, each nonprofit's page (details on file,
   logo, impact totals, history), the nonprofit picker on the opportunity form, and logos on opportunity cards.
   Same screens and words as the preview (mockup v89). Ships empty; admins type the details in. */
(function () {
  const C = () => window.CC;
  const st = { q: '', year: null, market: '' };
  (function css() {
    if (document.getElementById('npcss')) return;
    const s = document.createElement('style'); s.id = 'npcss';
    s.textContent = '.nplogo{display:inline-flex;align-items:center;justify-content:center;flex:none;border-radius:10px;background:var(--surface-2,#f1f2f4);color:var(--navy,#0b2545);font-weight:700;overflow:hidden;border:1px solid var(--line)}'
      + '.nplogo img{width:100%;height:100%;object-fit:contain;background:#fff}.xorg .nplogo{margin-right:6px;vertical-align:middle;border-radius:6px}'
      + '.nptabs{display:flex;gap:6px;flex-wrap:wrap;margin-bottom:6px}tr.click{cursor:pointer}tr.click:hover td{background:var(--surface-2,#f6f7f8)}';
    document.head.appendChild(s);
  })();

  const initials = name => (name || '?').replace(/&/g, '').split(/\s+/).filter(w => w && !/^(of|for|the|and)$/i.test(w)).map(w => w[0]).join('').slice(0, 3).toUpperCase();
  function logo(n, sz = 28) {
    const { esc } = C();
    return `<span class="nplogo" style="width:${sz}px;height:${sz}px;font-size:${Math.round(sz * 0.36)}px">${n && n.has_logo ? `<img src="/api/nonprofits/${n.id}/logo?v=${n.logo_v || 0}" alt="${esc(n.name)} logo">` : esc(initials(n && n.name))}</span>`;
  }
  const h2 = x => (Math.round(x * 100) / 100).toLocaleString('en-US');
  const tabs = cur => `<div class="nptabs" role="group" aria-label="Opportunities or nonprofits"><a class="chip" href="#/admin/opps" aria-pressed="${cur === 'opps'}">Opportunities</a><a class="chip" href="#/admin/nonprofits" aria-pressed="${cur === 'np'}">Nonprofits</a></div>`;

  // ================= directory =================
  async function vList() {
    const { get, esc, I, S, main } = C();
    const d = await get('/admin/nonprofits' + (st.year ? '?year=' + st.year : ''));
    const draw = () => {
      const q = st.q.toLowerCase();
      const list = d.nonprofits.filter(n => (!st.market || String(n.market_id) === st.market) && (!q || [n.name, n.cause, n.ein].join(' ').toLowerCase().includes(q)));
      $('#npRows').innerHTML = list.map(n => `<tr class="click" data-np="${n.id}" tabindex="0"><td><div style="display:flex;gap:10px;align-items:center">${logo(n, 36)}<div><b>${esc(n.name)}</b>${n.cra_default ? ' <span class="pill ok">CRA</span>' : ''}<br><small class="muted">Tax ID ${esc(n.ein || 'not on file')}</small></div></div></td><td>${esc(n.market || 'All markets')}</td><td>${esc(n.cause || '')}</td><td class="num">${n.events}</td><td class="num"><b>${h2(n.hours)}</b></td><td class="num">${n.upcoming || '<span class="muted">0</span>'}</td></tr>`).join('')
        || `<tr><td colspan="6" class="muted">${d.nonprofits.length ? 'No nonprofits match.' : 'No nonprofits yet. Choose Add nonprofit to enter the first one.'}</td></tr>`;
    };
    const $ = s => main.querySelector(s);
    main.innerHTML = `${tabs('np')}<div style="display:flex;flex-wrap:wrap;gap:12px;align-items:center"><h1 style="flex:1">Nonprofits</h1><a class="btn red" href="#/admin/nonprofits/new">${I.plus.replace('<svg', '<svg width="18" height="18"')}Add nonprofit</a></div>
      <p class="muted" style="margin:-8px 0 0">Every organization we've served, with its details on file and everything CNB has given it.</p>
      <div class="toolbar"><input class="input" id="nq" type="search" placeholder="Search by name, cause, or tax ID" value="${esc(st.q)}" style="max-width:420px;flex:1 1 240px" aria-label="Search nonprofits">
        <select class="input" id="nm" style="max-width:200px" aria-label="Market"><option value="">All markets</option>${S.meta.markets.map(m => `<option value="${m.id}" ${st.market === String(m.id) ? 'selected' : ''}>${esc(m.name)}</option>`).join('')}</select>
        <select class="input" id="ny" style="max-width:150px" aria-label="Year">${[String(new Date().getFullYear()), String(new Date().getFullYear() - 1), 'all'].map(y => `<option value="${y}" ${d.year === y ? 'selected' : ''}>${y === 'all' ? 'All time' : y}</option>`).join('')}</select></div>
      <div class="tablewrap"><table class="stbl" style="min-width:700px"><thead><tr><th>Nonprofit</th><th>Market</th><th>Cause</th><th class="num">Events</th><th class="num">Volunteer hours</th><th class="num">Upcoming sign-ups</th></tr></thead><tbody id="npRows"></tbody></table></div>
      <small class="muted">Totals are for ${d.year === 'all' ? 'all time' : d.year} and count approved hours only. Hours count employees only; guests are tracked separately on each nonprofit.</small>`;
    draw();
    $('#nq').addEventListener('input', e => { st.q = e.target.value; draw(); });
    $('#nm').addEventListener('change', e => { st.market = e.target.value; draw(); });
    $('#ny').addEventListener('change', e => { st.year = e.target.value; vList(); });
    const open = e => { const tr = e.target.closest('[data-np]'); if (tr && (e.type === 'click' || e.key === 'Enter')) C().go('#/admin/nonprofit/' + tr.dataset.np); };
    $('#npRows').addEventListener('click', open); $('#npRows').addEventListener('keydown', open);
  }

  // ================= one nonprofit (or a new one) =================
  async function vOne(id) {
    const { get, api, esc, I, S, main, toast, fmtDate, go, showErr, download, money } = C();
    const isNew = id === 'new';
    const d = isNew ? { nonprofit: { market_id: S.me.market_id }, causes: (await get('/admin/nonprofits')).causes } : await get(`/admin/nonprofits/${id}` + (st.year ? '?year=' + st.year : ''));
    const n = d.nonprofit, m = d.impact;
    const f = (k, l, ph, span, type) => `<div class="field${span ? ' span' : ''}"><label for="npf-${k}">${l}</label><input class="input" id="npf-${k}" name="${k}" ${type ? `type="${type}"` : ''} value="${esc(n[k] || '')}" placeholder="${ph || ''}"${k === 'name' ? ' required maxlength="120"' : ''}></div>`;
    const form = `<form class="panel" id="npForm"><h2>On File</h2>
      ${isNew ? '' : `<div class="field"><span class="flabel">Logo</span><div style="display:flex;gap:12px;align-items:center;flex-wrap:wrap">${logo(n, 56)}<label class="btn sm ghost" for="npf-logo" style="cursor:pointer">${n.has_logo ? 'Replace logo' : 'Upload logo'}</label><input type="file" id="npf-logo" accept="image/png,image/jpeg,image/webp" hidden>${n.has_logo ? '<button class="btn sm ghost" type="button" id="logoRm">Remove</button>' : ''}</div><small class="muted">Shows on every opportunity with this nonprofit. A square PNG with a clear background looks best.</small></div>`}
      <div class="formgrid">
        ${f('name', 'Legal name', '', true)}${f('ein', 'Tax ID (EIN)', '00-0000000')}
        <div class="field"><label for="npf-cause">Cause</label><select class="input" id="npf-cause" name="cause"><option value="">Not set</option>${d.causes.map(c => `<option ${n.cause === c ? 'selected' : ''}>${c}</option>`).join('')}</select></div>
        ${f('address', 'Mailing address', 'Street, city, state, ZIP', true)}
        <div class="field"><label for="npf-market">Market</label><select class="input" id="npf-market" name="market_id"><option value="">All markets</option>${S.meta.markets.map(k => `<option value="${k.id}" ${Number(n.market_id) === k.id ? 'selected' : ''}>${esc(k.name)}</option>`).join('')}</select></div>
        ${f('website', 'Website', '')}
        ${f('contact_name', 'Main contact', 'Name and title')}${f('contact_phone', 'Contact phone', '', false, 'tel')}
        ${f('contact_email', 'Contact email', '', true, 'email')}
        <label class="toggle span" style="grid-column:1/-1"><input type="checkbox" name="cra_default" ${n.cra_default ? 'checked' : ''}><span class="sw"></span><span><b>Usually CRA eligible</b><br><small class="muted">New opportunities with this nonprofit start with both CRA questions answered yes. You can still change it per event. Compliance decides eligibility.</small></span></label>
        <div class="field span"><label for="npf-notes">Notes</label><textarea class="input" id="npf-notes" name="notes" maxlength="4000" placeholder="Waivers, parking, age limits, what to wear">${esc(n.notes || '')}</textarea></div>
      </div>
      <p class="err" id="npErr" hidden></p>
      <div class="btnrow"><button class="btn red" type="submit">${isNew ? 'Add nonprofit' : 'Save'}</button>${isNew ? '<a class="btn ghost" href="#/admin/nonprofits">Cancel</a>' : ''}</div>
      <small class="muted">Visible to admins who create volunteer opportunities. The main contact here is the nonprofit's contact, not the CNB contact.</small></form>`;
    if (isNew) {
      main.innerHTML = `<a class="back" href="#/admin/nonprofits">${I.left}All nonprofits</a><h1>Add Nonprofit</h1>${form}`;
    } else {
      const yrs = [...new Set([String(new Date().getFullYear()), ...d.years.map(String)])];
      main.innerHTML = `<a class="back" href="#/admin/nonprofits">${I.left}All nonprofits</a>
      <div style="display:flex;flex-wrap:wrap;gap:12px;align-items:flex-end"><div style="flex:1 1 260px;min-width:0;display:flex;gap:14px;align-items:center">${logo(n, 64)}<div style="min-width:0"><div class="eyebrow">${esc([n.cause, n.market || 'All markets'].filter(Boolean).join(' · '))}</div><h1>${esc(n.name)}</h1></div></div>
        <select class="input" id="ny" style="max-width:140px" aria-label="Year">${yrs.concat('all').map(y => `<option value="${y}" ${d.year === y ? 'selected' : ''}>${y === 'all' ? 'All time' : y}</option>`).join('')}</select>
        ${C().can('opps.createVolunteer') ? `<button class="btn sm red" type="button" id="npNewOpp">${I.plus.replace('<svg', '<svg width="16" height="16"')}New opportunity with them</button>` : ''}<button class="btn sm ghost" type="button" id="npCsv">Export impact</button></div>
      <div class="kpis"><div class="kpi"><b>${m.events}</b><span>Events, ${d.year === 'all' ? 'all time' : d.year}</span></div><div class="kpi"><b>${h2(m.hours)}</b><span>Volunteer hours</span></div><div class="kpi"><b>${m.shifts}</b><span>Employee volunteer shifts</span></div><div class="kpi"><b>${m.guests}</b><span>Guest volunteers</span></div><div class="kpi"><b>${h2(m.craHours)}</b><span>CRA-eligible hours</span></div><div class="kpi"><b>${money(m.value)}</b><span>Value of volunteer time</span></div></div>
      <div class="detail even">${form}
       <div class="panel"><h2>History with CNB</h2>
        <div class="tablewrap"><table class="stbl" style="min-width:0"><thead><tr><th>Date</th><th>Event</th><th class="num">Volunteers</th><th class="num">Hours</th></tr></thead><tbody>${d.history.map(r => `<tr><td style="white-space:nowrap">${fmtDate(r.date, { month: 'short', day: 'numeric', year: 'numeric' })}</td><td>${r.opp_id ? `<a href="#/admin/roster/${r.opp_id}">${esc(r.title)}</a>` : esc(r.title)}${r.cra ? ' <span class="pill ok">CRA</span>' : ''}<br><small class="muted">${esc(r.src)}</small></td><td class="num">${r.vols}${r.src === 'Upcoming' ? ' signed up' : ''}</td><td class="num">${r.hours == null ? '<span class="muted">–</span>' : h2(r.hours)}</td></tr>`).join('') || '<tr><td colspan="4" class="muted">No events yet.</td></tr>'}</tbody></table></div>
        <small class="muted">Value of volunteer time uses $${m.rate} an hour. Upcoming events show sign-ups (guests included) until they happen.</small></div></div>`;
      main.querySelector('#ny').addEventListener('change', e => { st.year = e.target.value; vOne(id); });
      main.querySelector('#npCsv').addEventListener('click', () => download(`/admin/nonprofits/${id}/impact.csv?year=${d.year}`, `${n.name}-impact.csv`));
      const no = main.querySelector('#npNewOpp');
      if (no) no.addEventListener('click', () => { sessionStorage.setItem('cc_np_new', String(id)); go('#/admin/opp/new'); });
      const lf = main.querySelector('#npf-logo');
      if (lf) lf.addEventListener('change', () => {
        const file = lf.files[0]; if (!file) return;
        if (!/^image\/(png|jpeg|webp)$/.test(file.type)) return toast('Please choose a PNG, JPG or WebP image.');
        if (file.size > 1024 * 1024) return toast('That image is over 1 MB. Please use a smaller one.');
        const fr = new FileReader();
        fr.onload = async () => { try { await api('PUT', `/admin/nonprofits/${id}/logo`, { image: fr.result }); logos = null; toast('Logo saved.'); vOne(id); } catch (err) { toast(err.message); } };
        fr.readAsDataURL(file);
      });
      const rm = main.querySelector('#logoRm');
      if (rm) rm.addEventListener('click', async () => { try { await api('DELETE', `/admin/nonprofits/${id}/logo`); logos = null; toast('Logo removed.'); vOne(id); } catch (err) { toast(err.message); } });
    }
    main.querySelector('#npForm').addEventListener('submit', async e => {
      e.preventDefault();
      const fm = e.target;
      const body = { name: fm.querySelector('[name=name]').value, ein: fm.ein.value, cause: fm.cause.value, address: fm.address.value, market_id: fm.market_id.value || null, website: fm.website.value,
        contact_name: fm.contact_name.value, contact_phone: fm.contact_phone.value, contact_email: fm.contact_email.value, cra_default: fm.cra_default.checked, notes: fm.notes.value };
      try {
        const r = await api(isNew ? 'POST' : 'PUT', isNew ? '/admin/nonprofits' : `/admin/nonprofits/${id}`, body);
        picks = null; toast(isNew ? 'Added.' : 'Saved.');
        if (isNew) go('#/admin/nonprofit/' + r.id); else vOne(id);
      } catch (err) { showErr(main.querySelector('#npErr'), err); }
    });
  }

  // ================= opportunity form: pick the nonprofit, pre-fill venue and address =================
  let picks = null;
  async function oppForm({ form, opp, isNew }) {
    const inp = form.querySelector('#onp'); if (!inp) return;
    picks = picks || (await C().get('/nonprofits/pick').catch(() => ({ nonprofits: [] }))).nonprofits;
    const dl = form.querySelector('#nps');
    if (dl) dl.innerHTML = picks.map(n => `<option value="${C().esc(n.name)}">`).join('');
    const hint = document.createElement('small'); hint.className = 'muted'; hint.id = 'npHint';
    inp.insertAdjacentElement('afterend', hint);
    const apply = (n, fresh) => {
      if (!n) { hint.innerHTML = inp.value.trim() ? 'New to the directory. It will be added when you save; fill in its details under Nonprofits.' : 'Pick from the nonprofit directory, or type a new name.'; return; }
      hint.innerHTML = `From the directory.${n.address ? '' : ' No address on file yet.'} <a href="#/admin/nonprofit/${n.id}">View details</a>`;
      if (!fresh) return;
      if (!form.location.value.trim()) form.location.value = n.name;
      if (!form.address.value.trim() && n.address) form.address.value = n.address;
      if (isNew && n.cra_default && form.cra_lmi && form.cra_finance) { form.cra_lmi.checked = true; form.cra_finance.checked = true; form.cra_lmi.dispatchEvent(new Event('change', { bubbles: true })); }
    };
    const find = v => picks.find(n => n.name.toLowerCase() === String(v || '').trim().toLowerCase());
    inp.addEventListener('change', () => apply(find(inp.value), true));
    const pre = isNew && sessionStorage.getItem('cc_np_new');
    if (pre) {
      sessionStorage.removeItem('cc_np_new');
      const n = picks.find(x => String(x.id) === pre);
      if (n) {
        const ot = form.querySelector('#ot'); if (ot && [...ot.options].some(o => o.value === 'community')) { ot.value = 'community'; ot.dispatchEvent(new Event('change', { bubbles: true })); }
        if (n.market_id && form.market_id && !form.market_id.disabled) form.market_id.value = String(n.market_id);
        inp.value = n.name; apply(n, true); return;
      }
    }
    apply(find(inp.value), false);
  }

  // ================= logos on opportunity cards and pages =================
  let logos = null;
  async function decorate() {
    const els = [...document.querySelectorAll('#main .xorg, #main .eyebrow')].filter(el => !el.dataset.npl);
    if (!els.length) return;
    logos = logos || (await C().get('/nonprofits/logos').catch(() => ({ logos: [] }))).logos;
    if (!logos.length) return;
    const by = Object.fromEntries(logos.map(l => [l.name.toLowerCase(), l]));
    els.forEach(el => {
      el.dataset.npl = '1';
      const l = by[el.textContent.trim().toLowerCase()]; if (!l) return;
      el.insertAdjacentHTML('afterbegin', `<span class="nplogo" style="width:22px;height:22px"><img src="/api/nonprofits/${l.id}/logo?v=${l.v || 0}" alt=""></span>`);
    });
  }

  function after(hash) {
    const { can, main } = C();
    if (hash === '#/admin/opps' && can('nonprofits.manage') && !main.querySelector('.nptabs')) main.insertAdjacentHTML('afterbegin', tabs('opps'));
    if (hash === '#/' || hash === '' || hash === '#/volunteer' || /^#\/opp\/\d+$/.test(hash)) decorate().catch(() => {});
  }

  window.CC_MODS.push({
    name: 'nonprofits',
    routes: [[/^#\/admin\/nonprofits$/, vList], [/^#\/admin\/nonprofits\/new$/, () => vOne('new')], [/^#\/admin\/nonprofit\/(\d+)$/, vOne]],
    links: { nonprofits: () => (C().can('nonprofits.manage') ? '#/admin/nonprofits' : null) },
    tools: () => [['nonprofits.manage', '#/admin/nonprofits', 'heart', 'Nonprofits']],
    oppForm, after
  });
})();
