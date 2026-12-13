/* Optional requirements on an opportunity: minimum age, what to wear (dress code, footwear, which shirt with a photo),
   and guest age groups for family events (free entry under an age, sports teams). All off by default.
   Admin: a "Requirements" section on the opportunity form. Employees: a "What to wear" box and an age box on the
   opportunity page, and an age group picker on each guest when the event asks. Guests give an age group, never a birthday. */
(function () {
  const C = () => window.CC;
  const css = document.createElement('style');
  css.textContent = `.rqsec{border:1px solid var(--line);border-radius:12px;padding:12px 14px;display:grid;gap:10px;margin:0}
.rqsec legend{font-weight:700;padding:0 6px}
.rqpart{display:grid;gap:8px;padding:10px 12px;background:var(--surface-2,#f4f5f7);border-radius:10px}
.rqpart[hidden]{display:none}
.rqgrp{display:grid;grid-template-columns:minmax(120px,1.4fr) 80px 80px auto auto;gap:6px;align-items:center}
.rqgrp .input{padding:6px 8px}
.rqshirt{max-width:220px;max-height:220px;border-radius:10px;border:1px solid var(--line);object-fit:contain;background:#fff}
.wear{border:2px solid var(--navy);border-radius:14px;overflow:hidden;margin:6px 0}
.wear h2{margin:0;background:var(--navy);color:#fff;font-size:1rem;padding:8px 14px;display:flex;gap:8px;align-items:center}
.wear h2 svg{width:18px;height:18px}
.wear .wbody{padding:12px 14px;display:grid;gap:10px;background:#fff}
.wear .wrow{display:grid;grid-template-columns:110px 1fr;gap:10px}
.wear .wrow b{color:var(--navy)}
.wear .wtag{font-size:1.05rem;font-weight:700}
.wear .wshirt{display:flex;gap:12px;align-items:flex-start;flex-wrap:wrap}
.agebox{border-left:4px solid var(--red);background:var(--surface-2,#f4f5f7);border-radius:8px;padding:10px 12px;margin:6px 0}
.agebox b{color:var(--red)}
.agelist{display:flex;flex-wrap:wrap;gap:6px;margin-top:6px}
.vgrow select[data-vgx]{width:auto}
.vgrow .vgok{display:flex;gap:6px;align-items:center;font-size:.85rem;white-space:nowrap}
@media (max-width:560px){.wear .wrow{grid-template-columns:1fr;gap:2px}.rqgrp{grid-template-columns:1fr 64px 64px;}.rqgrp .rqfree,.rqgrp .rqx{grid-column:auto}}`;
  document.head.appendChild(css);

  const FAMILY = [{ label: 'Under 6', from: 0, to: 5, free: true }, { label: '6 to 12', from: 6, to: 12, free: false }, { label: '13 to 17', from: 13, to: 17, free: false }, { label: 'Adult (18+)', from: 18, to: '', free: false }];
  const range = g => g.to === '' || g.to == null ? `${g.from}+` : g.from === 0 ? `under ${Number(g.to) + 1}` : `${g.from} to ${g.to}`;
  let st = null;

  // Shrinks the shirt photo to a JPEG under about 1 MB before sending.
  function shrink(file) {
    return new Promise((resolve, reject) => {
      const url = URL.createObjectURL(file); const img = new Image();
      img.onload = () => { const k = Math.min(1, 900 / Math.max(img.width, img.height)); const cv = document.createElement('canvas'); cv.width = Math.round(img.width * k); cv.height = Math.round(img.height * k);
        const ctx = cv.getContext('2d'); ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, cv.width, cv.height); ctx.drawImage(img, 0, 0, cv.width, cv.height); URL.revokeObjectURL(url); resolve(cv.toDataURL('image/jpeg', 0.85)); };
      img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('That file is not a photo we can read.')); };
      img.src = url;
    });
  }

  async function oppForm({ form, opp, isNew }) {
    const { get, esc } = C();
    const d = isNew ? { requirements: null, ...(await get('/admin/requirements/presets').catch(() => ({ dress: [], shoes: [] }))) }
      : await get(`/admin/opps/${opp.id}/requirements`).catch(() => ({ requirements: null, dress: [], shoes: [] }));
    const r = d.requirements || {};
    st = { form, photo: undefined, photoUrl: r.photo || null, groups: (r.age_groups || []).map(g => ({ ...g, to: g.to == null ? '' : g.to })) };
    const on = { age: !!r.min_age, wear: !!(r.dress || r.dress_note || r.shoes || r.shoes_note || r.shirt || r.photo), groups: st.groups.length > 0 };
    const sel = (id, list, v, blank) => `<select class="input" id="${id}"><option value="">${blank}</option>${list.map(x => `<option ${v === x ? 'selected' : ''}>${esc(x)}</option>`).join('')}${v && !list.includes(v) ? `<option selected>${esc(v)}</option>` : ''}</select>`;
    const box = document.createElement('fieldset');
    box.className = 'rqsec'; box.id = 'rqf';
    box.innerHTML = `<legend>Requirements (optional)</legend>
      <small class="muted">Most events need none of these. Turn on only what applies; employees see each one on the sign-up page.</small>
      <label class="toggle"><input type="checkbox" id="rq-age-on" ${on.age ? 'checked' : ''}><span class="sw"></span><small>Minimum age</small></label>
      <div class="rqpart" id="rq-age" ${on.age ? '' : 'hidden'}>
        <div class="formgrid"><div class="field"><label for="rq-min">Must be at least</label><input class="input" type="number" id="rq-min" min="1" max="99" value="${esc(r.min_age || '')}" placeholder="e.g. 16"></div>
        <div class="field"><label for="rq-minn">Why or details (optional)</label><input class="input" id="rq-minn" maxlength="200" value="${esc(r.min_age_note || '')}" placeholder="e.g. Nonprofit's rule for warehouse work"></div></div>
        <small class="muted">Applies to guests (employees are all adults). Each guest is confirmed at sign-up; we don't ask for birthdays.</small></div>
      <label class="toggle"><input type="checkbox" id="rq-wear-on" ${on.wear ? 'checked' : ''}><span class="sw"></span><small>What to wear (dress code, shoes, which shirt)</small></label>
      <div class="rqpart" id="rq-wear" ${on.wear ? '' : 'hidden'}>
        <div class="formgrid"><div class="field"><label for="rq-dress">Dress code</label>${sel('rq-dress', d.dress, r.dress || '', 'No dress code')}</div>
          <div class="field"><label for="rq-dressn">Dress code details</label><input class="input" id="rq-dressn" maxlength="400" value="${esc(r.dress_note || '')}" placeholder="e.g. Jeans OK. No open-back tops."></div>
          <div class="field"><label for="rq-shoes">Footwear</label>${sel('rq-shoes', d.shoes, r.shoes || '', 'Any shoes')}</div>
          <div class="field"><label for="rq-shoesn">Footwear details</label><input class="input" id="rq-shoesn" maxlength="200" value="${esc(r.shoes_note || '')}" placeholder="e.g. No sandals or Crocs"></div>
          <div class="field span"><label for="rq-shirt">Which shirt to wear</label><input class="input" id="rq-shirt" maxlength="200" value="${esc(r.shirt || '')}" placeholder="e.g. Red CNB volunteer shirt"></div></div>
        <div class="field"><span class="flabel">Shirt photo (optional)</span><div id="rq-ph" style="display:flex;gap:12px;align-items:center;flex-wrap:wrap"></div><small class="muted">A clear photo of the shirt so people know exactly which one to wear.</small></div></div>
      <label class="toggle"><input type="checkbox" id="rq-grp-on" ${on.groups ? 'checked' : ''}><span class="sw"></span><small>Guest age groups (family events, free entry by age, sports teams)</small></label>
      <div class="rqpart" id="rq-grp" ${on.groups ? '' : 'hidden'}>
        <small class="muted">Each guest picks a group when the employee signs up. Groups also help balance teams. Only the group is kept, not a birth date or exact age.</small>
        <div id="rq-glist" style="display:grid;gap:6px"></div>
        <div class="btnrow"><button type="button" class="btn sm ghost" id="rq-gadd">${C().I.plus} Add a group</button><button type="button" class="btn sm ghost" id="rq-gfam">Use family groups</button></div></div>`;
    const anchor = form.querySelector('#craf') || form.querySelector('h2');
    anchor.insertAdjacentElement('beforebegin', box);
    const drawPhoto = () => {
      const url = st.photo || (st.photo === null ? null : st.photoUrl);
      box.querySelector('#rq-ph').innerHTML = (url ? `<img class="rqshirt" src="${esc(url)}" alt="Shirt to wear">` : '')
        + `<label class="btn sm ghost" style="cursor:pointer">${url ? 'Change photo' : 'Add a shirt photo'}<input type="file" accept="image/*" id="rq-file" hidden></label>`
        + (url ? '<button type="button" class="btn sm ghost" id="rq-phx">Remove</button>' : '');
    };
    const drawGroups = () => {
      box.querySelector('#rq-glist').innerHTML = st.groups.length ? `<div class="rqgrp muted" style="font-size:.8rem;font-weight:600"><span>Group name</span><span>Ages from</span><span>to</span><span></span><span></span></div>`
        + st.groups.map((g, i) => `<div class="rqgrp"><input class="input" data-g="label|${i}" value="${esc(g.label)}" maxlength="40" aria-label="Group ${i + 1} name" placeholder="e.g. Kids">
          <input class="input" type="number" min="0" max="99" data-g="from|${i}" value="${esc(g.from)}" aria-label="Group ${i + 1} ages from">
          <input class="input" type="number" min="0" max="120" data-g="to|${i}" value="${esc(g.to)}" placeholder="and up" aria-label="Group ${i + 1} ages to">
          <label class="vgok rqfree"><input type="checkbox" data-g="free|${i}" ${g.free ? 'checked' : ''}> Free</label>
          <button type="button" class="iconbtn rqx" data-gx="${i}" title="Remove group">${C().I.x}</button></div>`).join('') : '<small class="muted">No groups yet.</small>';
    };
    drawPhoto(); drawGroups();
    box.addEventListener('change', async e => {
      const t = e.target;
      if (t.id === 'rq-age-on') box.querySelector('#rq-age').hidden = !t.checked;
      if (t.id === 'rq-wear-on') box.querySelector('#rq-wear').hidden = !t.checked;
      if (t.id === 'rq-grp-on') { box.querySelector('#rq-grp').hidden = !t.checked; if (t.checked && !st.groups.length) { st.groups = FAMILY.map(g => ({ ...g })); drawGroups(); } }
      if (t.dataset.g) { const [k, i] = t.dataset.g.split('|'); st.groups[i][k] = k === 'free' ? t.checked : t.value; }
      if (t.id === 'rq-file' && t.files[0]) {
        try { st.photo = await shrink(t.files[0]); drawPhoto(); } catch (err) { C().toast(err.message); }
      }
      e.stopPropagation();
    });
    box.addEventListener('input', e => { const t = e.target; if (t.dataset.g) { const [k, i] = t.dataset.g.split('|'); if (k !== 'free') st.groups[i][k] = t.value; } });
    box.addEventListener('click', e => {
      if (e.target.closest('#rq-phx')) { st.photo = null; drawPhoto(); }
      if (e.target.closest('#rq-gadd')) { const last = st.groups[st.groups.length - 1]; st.groups.push({ label: '', from: last && last.to !== '' ? Number(last.to) + 1 : 0, to: '', free: false }); drawGroups(); }
      if (e.target.closest('#rq-gfam')) { st.groups = FAMILY.map(g => ({ ...g })); drawGroups(); }
      const x = e.target.closest('[data-gx]'); if (x) { st.groups.splice(Number(x.dataset.gx), 1); drawGroups(); }
    });
  }

  function oppBody(f) {
    if (!st || st.form !== f) return {};
    const v = id => (f.querySelector('#' + id) || {}).value || '';
    const ck = id => !!(f.querySelector('#' + id) || {}).checked;
    const wear = ck('rq-wear-on');
    return { reqs: {
      min_age: ck('rq-age-on') ? v('rq-min') : '', min_age_note: v('rq-minn'),
      dress: wear ? v('rq-dress') : '', dress_note: wear ? v('rq-dressn') : '', shoes: wear ? v('rq-shoes') : '', shoes_note: wear ? v('rq-shoesn') : '', shirt: wear ? v('rq-shirt') : '',
      ...(wear ? (st.photo !== undefined ? { shirt_photo: st.photo } : {}) : { shirt_photo: null }),
      age_groups: ck('rq-grp-on') ? st.groups.filter(g => String(g.label).trim()).map(g => ({ label: String(g.label).trim(), from: Number(g.from || 0), to: g.to === '' ? '' : Number(g.to), free: !!g.free })) : []
    } };
  }

  // Employee sign-up: each guest picks an age group, and confirms the minimum age when the group doesn't settle it.
  function guestFields(d, g, i) {
    const r = d.requirements; if (!r) return '';
    const { esc } = C();
    const groups = r.age_groups || [];
    let html = '';
    let needOk = !!r.min_age && !groups.length;
    if (groups.length) {
      html += `<select class="input" data-vgx="age|${i}" data-vgredraw="1" aria-label="Guest ${i + 1} age group"><option value="">Age group</option>${groups.map(x => {
        const young = r.min_age && x.to != null && x.to < r.min_age;
        return `<option value="${esc(x.label)}" ${g.age === x.label ? 'selected' : ''} ${young ? 'disabled' : ''}>${esc(x.label)}${x.free ? ' (free)' : ''}${young ? ' (too young)' : ''}</option>`;
      }).join('')}</select>`;
      const cur = groups.find(x => x.label === g.age);
      needOk = !!(r.min_age && cur && cur.from < r.min_age && (cur.to == null || cur.to >= r.min_age));
    }
    if (needOk) html += `<label class="vgok"><input type="checkbox" data-vgx="age_ok|${i}" ${g.age_ok ? 'checked' : ''}> ${r.min_age} or older</label>`;
    return html;
  }

  function oppView({ d, form }) {
    const r = d.requirements; if (!r) return;
    const { esc, I, main } = C();
    const detail = main.querySelector('.detail .panel');
    const desc = detail && detail.querySelector('.desc');
    const parts = [];
    const hasWear = r.dress || r.dress_note || r.shoes || r.shoes_note || r.shirt || r.photo;
    if (hasWear) {
      parts.push(`<section class="wear" aria-label="Dress code"><h2>${I.shirt}Dress code: what to wear</h2><div class="wbody">
        ${r.dress || r.dress_note ? `<div class="wrow"><b>Dress code</b><span>${r.dress ? `<span class="wtag">${esc(r.dress)}</span>` : ''}${r.dress && r.dress_note ? '<br>' : ''}${esc(r.dress_note || '')}</span></div>` : ''}
        ${r.shoes || r.shoes_note ? `<div class="wrow"><b>Shoes</b><span>${r.shoes ? `<span class="wtag">${esc(r.shoes)}</span>` : ''}${r.shoes && r.shoes_note ? '<br>' : ''}${esc(r.shoes_note || '')}</span></div>` : ''}
        ${r.shirt || r.photo ? `<div class="wrow"><b>Shirt</b><span class="wshirt">${r.photo ? `<a href="${esc(r.photo)}" target="_blank" rel="noopener"><img class="rqshirt" src="${esc(r.photo)}" alt="${esc(r.shirt || 'The shirt to wear')}"></a>` : ''}${r.shirt ? `<span class="wtag">${esc(r.shirt)}</span>` : ''}</span></div>` : ''}
      </div></section>`);
    }
    const groups = r.age_groups || [];
    if (r.min_age || groups.length) {
      parts.push(`<div class="agebox">${r.min_age ? `<b>Ages ${r.min_age} and up.</b> ${esc(r.min_age_note || '')}` : ''}
        ${groups.length ? `${r.min_age ? '<br>' : ''}<span class="muted">Guests pick an age group when you sign up:</span><div class="agelist">${groups.map(g => `<span class="pill${g.free ? ' ok' : ''}">${esc(g.label)}${/\d/.test(g.label) ? '' : ' · ages ' + range(g)}${g.free ? ' · free' : ''}</span>`).join('')}</div>` : ''}</div>`);
    }
    if (!parts.length || !detail) return;
    const html = parts.join('');
    if (desc) desc.insertAdjacentHTML('afterend', html); else detail.insertAdjacentHTML('beforeend', html);
    // Repeat the age rule next to the guest list so nobody misses it.
    const vgl = form && form.querySelector('#vgl');
    if (vgl && r.min_age) vgl.insertAdjacentHTML('beforebegin', `<small><b style="color:var(--red)">Guests must be ${r.min_age} or older.</b></small>`);
  }

  window.CC_MODS.push({ name: 'eventreqs', oppForm, oppBody, guestFields, oppView });
})();
