'use strict';
/* Survey page. Public customer surveys live at /s/<code>; employee surveys at /hub/s/<id> (signed in).
   Branching and validation come from survey-core.js; the server checks everything again. */
(function () {
  const $ = (s, el = document) => el.querySelector(s);
  const $$ = (s, el = document) => [...el.querySelectorAll(s)];
  const main = $('#main');
  const esc = v => String(v == null ? '' : v).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const C = window.SurveyCore;
  const pub = location.pathname.startsWith('/s/');
  const key = location.pathname.split('/').pop();
  const API = pub ? `/api/public/surveys/${encodeURIComponent(key)}` : `/api/surveys/${encodeURIComponent(key)}`;
  const S = { survey: null, a: {}, page: -1 };
  // Employee surveys: the logo goes back to Community Connection Home. The public customer survey has no way into the app.
  if (!pub) { const img = document.querySelector('.top img'); if (img) { const a = document.createElement('a'); a.href = '/'; a.className = 'home'; a.setAttribute('aria-label', 'Back to Community Connection Home'); img.replaceWith(a); a.appendChild(img); } }

  async function call(method, url, body) {
    const r = await fetch(url, { method, credentials: 'same-origin', headers: { 'X-Requested-With': 'cc', ...(body ? { 'Content-Type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });
    const d = await r.json().catch(() => ({}));
    if (r.status === 401 && !pub) { location.href = location.pathname; throw new Error('Please sign in.'); }
    if (!r.ok) throw new Error(d.error || 'Something went wrong. Please try again.');
    return d;
  }

  const pages = () => C.sections(S.survey.definition, S.a);
  function nav(html) {
    let n = $('.nav'); if (!n) { n = document.createElement('div'); n.className = 'nav'; document.body.appendChild(n); }
    n.innerHTML = `<div class="in">${html}</div>`; n.hidden = !html;
    return n;
  }
  function progress() {
    const p = pages(); const bar = $('#bar');
    bar.hidden = S.page < 0 || S.page >= p.length;
    $('#barFill').style.width = `${Math.round(((S.page + 1) / (p.length + 0)) * 100)}%`;
  }

  // ---------- intro ----------
  function intro() {
    const s = S.survey; S.page = -1; progress();
    $('#tag').textContent = s.anonymous ? 'Anonymous' : ''; $('#tag').hidden = !s.anonymous;
    main.innerHTML = `${s.test ? '<div class="testbar">Test mode. Answers are saved as test answers and deleted when this survey goes Live.</div>' : ''}
      <section class="card"><div class="eyebrow">Community National Bank</div><h1>${esc(s.title)}</h1><p>${esc(s.intro)}</p>
      ${s.anonymous ? '<div class="anon"><span><b>Anonymous.</b> We never save who answered. Results only show for groups of 5 or more.</span></div>' : ''}
      ${s.closes_on ? `<p class="small muted">Open through ${new Date(s.closes_on + 'T12:00:00').toLocaleDateString('en-US', { month: 'long', day: 'numeric' })}.</p>` : ''}</section>`;
    nav('<button class="btn wide" id="go">Start</button>');
    $('#go').onclick = () => { S.page = 0; render(); };
  }

  // ---------- questions ----------
  function qHtml(q) {
    const n = S.survey.numbers[q.id]; const v = S.a[q.id];
    const head = `<div class="qt">${n ? `<span class="n">${n}.</span>` : ''}<span>${esc(q.text)}${q.required ? ' <span class="warn" aria-hidden="true">*</span>' : ''}</span></div>${q.help ? `<div class="help">${esc(q.help)}</div>` : ''}`;
    const name = `q_${q.id}`;
    let body = '';
    switch (q.type) {
      case 'nps':
        body = `<div class="nps" role="radiogroup" aria-label="${esc(q.text)}">${Array.from({ length: 11 }, (_, i) => `<button type="button" data-v="${i}" aria-pressed="${v === i}" aria-label="${i}">${i}</button>`).join('')}</div>
          <div class="ends"><span>0 = ${esc(q.low || 'Not likely')}</span><span>10 = ${esc(q.high || 'Very likely')}</span></div>`; break;
      case 'agree': {
        const L = ['Strongly disagree', 'Disagree', 'Neutral', 'Agree', 'Strongly agree'];
        body = `<div class="opts">${L.map((l, i) => `<label class="opt"><input type="radio" name="${name}" value="${i + 1}" ${v === i + 1 ? 'checked' : ''}>${l}</label>`).join('')}
          ${q.extra ? `<label class="opt extra"><input type="radio" name="${name}" value="x" ${v === 'x' ? 'checked' : ''}>${esc(q.extra)}</label>` : ''}</div>`; break;
      }
      case 'scale':
        if (q.low) body = `<div class="pick">${q.labels.map((l, i) => `<button type="button" data-v="${i + 1}" aria-pressed="${v === i + 1}">${esc(l)}</button>`).join('')}</div><div class="ends"><span>1 = ${esc(q.low)}</span><span>5 = ${esc(q.high)}</span></div>`;
        else body = `<div class="opts">${q.labels.map((l, i) => `<label class="opt"><input type="radio" name="${name}" value="${i + 1}" ${v === i + 1 ? 'checked' : ''}>${esc(l)}</label>`).join('')}</div>`;
        break;
      case 'single': case 'yesno':
        body = `<div class="opts">${q.options.map(o => `<label class="opt"><input type="radio" name="${name}" value="${esc(o)}" ${v === o ? 'checked' : ''}>${esc(o)}</label>`).join('')}</div>`; break;
      case 'multi': {
        const sel = v || []; const full = q.max && sel.length >= q.max;
        body = `<div class="opts">${q.options.map(o => `<label class="opt"><input type="checkbox" name="${name}" value="${esc(o)}" ${sel.includes(o) ? 'checked' : ''} ${full && !sel.includes(o) ? 'disabled' : ''}>${esc(o)}</label>`).join('')}</div>`; break;
      }
      case 'open':
        body = `<textarea name="${name}" maxlength="2000" aria-label="${esc(q.text)}">${esc(v || '')}</textarea>${pub ? '<div class="hint">Please don\'t include account numbers or personal financial details.</div>' : ''}`; break;
      case 'grid':
        body = q.rows.map((row, i) => {
          const cur = (v || {})[i];
          const btns = q.scale ? Array.from({ length: q.scale }, (_, k) => `<button type="button" data-row="${i}" data-v="${k + 1}" aria-pressed="${cur === k + 1}">${k + 1}</button>`).join('')
            : q.cols.map((c, k) => `<button type="button" data-row="${i}" data-v="${k}" aria-pressed="${cur === k}">${esc(c)}</button>`).join('');
          return `<div class="grow-row"><div class="rl">${esc(row)}</div><div class="pick ${q.scale ? '' : 'three'}" role="radiogroup" aria-label="${esc(row)}">${btns}</div></div>`;
        }).join('') + (q.scale ? `<div class="ends"><span>1 = ${esc(q.low)}</span><span>5 = ${esc(q.high)}</span></div>` : '');
        break;
      case 'selects':
        body = q.fields.map(f => `<label class="f">${esc(f.label)}<select class="in" data-field="${esc(f.key)}"><option value="">Choose</option>${f.options.map(o => `<option ${(v || {})[f.key] === o ? 'selected' : ''}>${esc(o)}</option>`).join('')}</select></label>`).join(''); break;
      case 'contact': {
        const c = v || {};
        body = `<div class="hint">Optional. Leave this blank if you don't want a call or email.</div>
          <label class="f">Name<input class="in" data-c="name" autocomplete="name" maxlength="100" value="${esc(c.name || '')}"></label>
          <label class="f">Phone<input class="in" data-c="phone" type="tel" autocomplete="tel" maxlength="30" value="${esc(c.phone || '')}"></label>
          <label class="f">Email<input class="in" data-c="email" type="email" autocomplete="email" maxlength="150" value="${esc(c.email || '')}"></label>
          <label class="consent"><input type="checkbox" data-c="consent" ${c.consent ? 'checked' : ''}><span>${esc(q.consent)}</span></label>
          <div class="hint" data-cw>${(c.name || c.phone || c.email) && !c.consent ? 'Check the box if you\'d like a banker to contact you. Without it, we won\'t keep these details.' : 'We only use these details to answer your request.'}</div>`;
        break;
      }
      default: body = '';
    }
    return `<div class="q" data-q="${q.id}">${head}${body}</div>`;
  }

  function wire(sec) {
    const vis = () => JSON.stringify(pages().map(p => [p.id, p.questions.map(q => q.id)]));
    let before = vis();
    const changed = rerender => { const after = vis(); if (rerender || after !== before) { before = after; render(true); } };
    for (const el of $$('.q', main)) {
      const q = sec.questions.find(x => x.id === el.dataset.q);
      el.addEventListener('click', e => {
        const b = e.target.closest('button[data-v]'); if (!b) return;
        const val = Number(b.dataset.v);
        if (q.type === 'grid') { const g = { ...(S.a[q.id] || {}) }; g[b.dataset.row] = val; S.a[q.id] = g; $$(`button[data-row="${b.dataset.row}"]`, el).forEach(x => x.setAttribute('aria-pressed', String(x === b))); }
        else { S.a[q.id] = val; $$('button[data-v]', el).forEach(x => x.setAttribute('aria-pressed', String(x === b))); }
        changed();
      });
      el.addEventListener('change', e => {
        const t = e.target;
        if (q.type === 'multi') {
          let sel = $$('input:checked', el).map(x => x.value);
          if ((q.exclusive || []).includes(t.value) && t.checked) sel = [t.value];
          else if (t.checked) sel = sel.filter(x => !(q.exclusive || []).includes(x));
          S.a[q.id] = sel; changed(true); return;
        }
        if (['agree', 'scale', 'single', 'yesno'].includes(q.type) && t.type === 'radio') { S.a[q.id] = q.type === 'agree' && t.value === 'x' ? 'x' : (['agree', 'scale'].includes(q.type) ? Number(t.value) : t.value); changed(); return; }
        if (q.type === 'selects') { S.a[q.id] = { ...(S.a[q.id] || {}), [t.dataset.field]: t.value }; changed(); return; }
        if (q.type === 'contact') contact(el, q);
      });
      el.addEventListener('input', e => {
        if (q.type === 'open') S.a[q.id] = e.target.value;
        if (q.type === 'contact') contact(el, q);
      });
    }
  }
  function contact(el, q) {
    const c = {}; $$('[data-c]', el).forEach(x => { c[x.dataset.c] = x.type === 'checkbox' ? x.checked : x.value; });
    S.a[q.id] = c;
    $('[data-cw]', el).textContent = (c.name || c.phone || c.email) && !c.consent ? 'Check the box if you\'d like a banker to contact you. Without it, we won\'t keep these details.' : 'We only use these details to answer your request.';
  }

  function render(keepScroll) {
    const p = pages(); const y = window.scrollY;
    if (S.page >= p.length) S.page = p.length - 1;
    const sec = p[S.page]; progress();
    // A branching question that isn't answered yet: more parts follow, so don't say "1 of 1" or "Submit".
    const pending = sec.questions.some(q => q.path && C.isEmpty(S.a[q.id]));
    main.innerHTML = `${S.survey.test ? '<div class="testbar">Test mode</div>' : ''}
      <div class="secthead"><div class="eyebrow">${esc(S.survey.title)} · Part ${S.page + 1}${pending ? '' : ` of ${p.length}`}</div><h2>${esc(sec.title)}</h2>${sec.note ? `<p class="small muted" style="margin:0">${esc(sec.note)}</p>` : ''}</div>
      ${sec.questions.map(q => `<section class="card">${qHtml(q)}</section>`).join('')}
      ${pub ? '<label class="hp" aria-hidden="true">Website<input tabindex="-1" autocomplete="off" id="hp"></label>' : ''}
      <p class="err" id="err" role="alert" hidden></p>`;
    wire(sec);
    const last = S.page === p.length - 1 && !pending;
    nav(`${S.page > 0 ? '<button class="btn ghost" id="back">Back</button>' : ''}<button class="btn wide" id="next">${last ? 'Submit' : 'Next'}</button>`);
    if ($('#back')) $('#back').onclick = () => { S.page--; render(); };
    $('#next').onclick = async () => {
      const req = sec.questions.filter(q => q.required && C.isEmpty(S.a[q.id]));
      if (req.length) return showErr('Please answer the required question.');
      for (const q of sec.questions) { try { C.clean(q, S.a[q.id]); } catch (x) { return showErr(x.message); } }
      if (!last) { if (S.page < pages().length - 1) S.page++; render(); return; }
      await submit();
    };
    if (keepScroll) window.scrollTo(0, y); else { window.scrollTo(0, 0); main.focus({ preventScroll: true }); }
  }
  function showErr(m) { const e = $('#err'); e.textContent = m; e.hidden = false; e.scrollIntoView({ block: 'center' }); }

  async function submit() {
    const b = $('#next'); b.disabled = true; b.textContent = 'Sending…';
    const { answers, errors } = C.validate(S.survey.definition, S.a);
    if (errors.length) { b.disabled = false; b.textContent = 'Submit'; return showErr(errors[0]); }
    try {
      const d = await call('POST', API + '/responses', { answers, website: ($('#hp') || {}).value || '' });
      try { if (!S.survey.test) localStorage.setItem('sv_done_' + S.survey.id, '1'); } catch (e) { /* private mode */ }
      thanks(d);
    } catch (x) { b.disabled = false; b.textContent = 'Submit'; showErr(x.message); }
  }
  function thanks(d) {
    S.page = 99; $('#bar').hidden = true; nav('');
    const so = !pub && S.survey.shoutout;
    main.innerHTML = `<section class="card done"><div class="ck"><svg width="34" height="34" viewBox="0 0 24 24" fill="none" stroke="#fff" stroke-width="3" stroke-linecap="round"><path d="M4 12l5 5L20 6"/></svg></div>
      <h1>Thank You</h1><p>${esc(S.survey.thanks)}</p>${d && d.followup ? '<p class="small muted">A banker will reach out about your request.</p>' : ''}
      ${so ? `<hr style="width:100%;border:0;border-top:1px solid #eee"><p><b>${esc(so)}</b></p><p class="small muted">This is a separate form. It records names, and it is not connected to your survey answers.</p><button class="btn" id="so">Give a shout-out</button>` : ''}
      ${!pub ? '<a class="btn ghost" href="/">Back to Community Connection</a>' : ''}</section>`;
    if (so) $('#so').onclick = shoutout;
  }
  function shoutout() {
    $('#tag').hidden = true; // this form is not anonymous
    main.innerHTML = `<section class="card"><div class="eyebrow">Shout-out</div><h1>Thank a Coworker</h1><p class="small muted">Not anonymous: your name is saved with this shout-out so it can be shared in Community Connection recognition. It is stored apart from the survey.</p>
      <form id="sf" class="q"><label class="f">Coworker's name<input class="in" name="to" maxlength="100" required></label>
      <label class="f">What did they do that made your year better?<textarea name="msg" maxlength="1000" required></textarea></label><p class="err" id="err" hidden></p>
      <button class="btn">Send shout-out</button></form></section>`;
    $('#sf').onsubmit = async e => {
      e.preventDefault();
      try { await call('POST', '/api/surveys/shoutouts', { to_name: e.target.to.value, message: e.target.msg.value }); main.innerHTML = '<section class="card done"><h1>Shout-Out Sent</h1><p>Thank you for recognizing a coworker.</p><a class="btn ghost" href="/">Back to Community Connection</a></section>'; } catch (x) { showErr(x.message); }
    };
  }

  (async () => {
    try {
      S.survey = await call('GET', API);
      document.title = `${S.survey.title} · Community National Bank`;
      let done = false; try { done = !S.survey.test && localStorage.getItem('sv_done_' + S.survey.id) === '1'; } catch (e) { /* ignore */ }
      if (done) { main.innerHTML = `<section class="card done"><h1>You've Already Answered</h1><p>Thank you for taking the ${esc(S.survey.title)}.</p>${!pub ? '<a class="btn ghost" href="/">Back to Community Connection</a>' : ''}</section>`; return; }
      intro();
    } catch (x) { main.innerHTML = `<section class="card"><h1>Survey</h1><p class="err">${esc(x.message)}</p>${!pub ? '<a href="/">Back to Community Connection</a>' : ''}</section>`; }
  })();
})();
