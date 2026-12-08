'use strict';
/* Team Hub: survey builder, results dashboards, follow-ups, shout-outs and the People and Product scorecard.
   Results are confidential: the server only sends them to people with the "Survey results" permission. */
(function () {
  const H = window.HUB; if (!H) return;
  const { api, get, esc, modal, ask, toast, fail, can, canAny, $, $$, main, day } = H;
  const STAT = { test: 'Test mode', live: 'Live', closed: 'Closed' };
  const TR = { needed: 'Translation needed', in_review: 'Translation in review', approved: 'Translation approved' };
  const TYPE = { nps: '0 to 10', agree: 'Agree scale', scale: 'Scale', single: 'One answer', multi: 'Checkboxes', open: 'Open answer', grid: 'Grid', contact: 'Contact + consent', selects: 'Dropdowns', yesno: 'Yes / No' };
  const statPill = s => `<span class="pill ${s === 'live' ? 'approved' : s === 'test' ? 'sent' : 'draft'}">${STAT[s] || s}</span>`;
  const fmtD = d => d ? new Date(d + 'T12:00:00').toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }) : '';
  const qs = () => new URLSearchParams((location.hash.split('?')[1]) || '');
  const sampleBadge = d => d.sample ? '<span class="pill sample">Sample data</span>' : '<span class="pill approved">Live responses</span>';
  const pct = v => v == null ? '–' : `${Math.round(v)}%`;
  // Identical comments show once with a count.
  const commentList = (list, max = 40) => { const m = new Map(); for (const c of list) m.set(c, (m.get(c) || 0) + 1); return `<ul class="comments">${[...m].sort((a, b) => b[1] - a[1]).slice(0, max).map(([t, n]) => `<li>${esc(t)}${n > 1 ? ` <span class="muted">(×${n})</span>` : ''}</li>`).join('')}</ul>`; };

  function tabs(cur) {
    const t = [['#/surveys', 'Surveys', true], ['#/surveys/followups', 'Follow-ups', canAny('surveys.view', 'results.view')], ['#/surveys/shoutouts', 'Shout-outs', can('results.view')], ['#/surveys/scorecard', 'People and Product scorecard', can('results.view')]];
    return `<div class="row" role="tablist">${t.filter(x => x[2]).map(([h, l]) => `<a class="btn sm ${cur === h ? '' : 'ghost'}" href="${h}" role="tab" aria-selected="${cur === h}">${l}</a>`).join('')}</div>`;
  }
  const lockedNote = '<div class="panel" style="border-left:4px solid var(--red)"><b>Survey results are confidential.</b> Only people who were given the "Survey results" permission can see them. Ask someone who manages Team Hub access.</div>';
  const hbar = (label, v, { max = 100, color = 'var(--navy)', right, hi } = {}) => `<div class="sbar ${hi || ''}"><span class="l">${label}</span><span class="t"><i style="width:${Math.max(0, Math.min(100, (v || 0) / max * 100))}%;background:${color}"></i></span><span class="v">${right != null ? right : pct(v)}</span></div>`;

  // ================= list + templates =================
  async function vSurveys() {
    const d = await get('/surveys');
    const card = s => {
      const es = (s.translations || [])[0];
      const n = s.counts ? (s.counts.live || 0) + (s.status === 'test' ? (s.counts.sample || 0) + (s.counts.test || 0) : 0) : null;
      return `<section class="panel svcard"><div class="row"><h2 class="grow">${esc(s.title)}</h2>${statPill(s.status)}</div>
        <div class="row small">${s.audience === 'public' ? '<span class="pill b">Public page</span>' : '<span class="pill c">Employees only, signed in</span>'}${s.anonymous ? '<span class="pill">Anonymous</span>' : ''}
          ${s.eligible_groups.length ? `<span class="pill">${esc(s.eligible_groups.join(', '))}</span>` : ''}${es ? `<span class="pill sample">Spanish: ${esc(TR[es.translation_status] || 'Draft')}</span>` : ''}</div>
        <p class="small muted" style="margin:0">${s.opens_on ? `Opens ${fmtD(s.opens_on)}, closes ${fmtD(s.closes_on)}` : esc(s.schedule.label || 'Open while Live')}${n != null ? ` · ${n} ${s.status === 'test' ? 'sample and test' : ''} responses` : ''}</p>
        <div class="row"><a class="btn sm" href="#/surveys/${s.id}">Open builder</a>${d.canResults ? `<a class="btn sm red" href="#/surveys/${s.id}/results">Results</a>` : ''}
          <a class="btn sm ghost" href="${s.audience === 'public' ? '#/surveys/' + s.id : '/hub/s/' + s.id}" ${s.audience === 'public' ? '' : 'target="_blank" rel="noopener"'}>${s.audience === 'public' ? 'Links and QR codes' : 'Take it (test)'}</a></div></section>`;
    };
    main.innerHTML = `<div class="phead"><div><div class="eyebrow">Surveys</div><h1>Survey builder</h1><p>Every new survey starts in Test mode. Employee surveys open only to signed-in employees and never record who answered.</p></div></div>
      ${tabs('#/surveys')}${d.canResults ? '' : lockedNote}
      <div class="grid g3">${d.surveys.map(card).join('') || '<p class="empty">No surveys yet. Start from a template below.</p>'}</div>
      ${can('surveys.add') ? `<h2>Start from a template</h2><div class="grid g3">${d.templates.map(t => `<section class="panel"><div class="eyebrow">${t.audience === 'public' ? 'Public' : 'Employees'} · ${t.questions} questions</div><h3>${esc(t.title)}</h3>
        <p class="small muted">${esc(t.blurb)}</p><p class="small">${esc(t.schedule)}</p><button class="btn sm ghost" data-t="${esc(t.key)}">Use template</button></section>`).join('')}</div>` : ''}`;
    $$('[data-t]').forEach(b => b.onclick = async () => { try { const r = await api('POST', '/surveys', { template: b.dataset.t }); toast('Loaded in Test mode, with a Spanish version marked "Translation needed".'); location.hash = '#/surveys/' + r.id; } catch (x) { fail(x); } });
  }

  // ================= builder =================
  async function vBuilder(id) {
    const s = await get('/surveys/' + id);
    const edit = can('surveys.edit') && s.status === 'test';
    const nums = s.numbers;
    const sec = (x, si) => `<section class="panel"><div class="row"><h3 class="grow">${esc(x.title)}</h3>${x.path ? `<span class="pill ${x.path === 'business' ? 'b' : 'c'}">${x.path === 'business' ? 'Business path' : 'Personal path'}</span>` : ''}${x.show_if ? '<span class="pill">Shown by branching</span>' : ''}</div>
      ${x.note ? `<p class="small muted">${esc(x.note)}</p>` : ''}
      <div class="list">${x.questions.map((q, qi) => `<div class="svq"><span class="qn">${nums[q.id] ? nums[q.id] + '.' : ''}</span><div class="grow"><b>${esc(q.text)}</b>
        <div class="small muted">${TYPE[q.type] || q.type}${q.max ? `, up to ${q.max}` : ''}${q.extra ? `, plus "${esc(q.extra)}"` : ''}${q.required ? ', required' : ''}${q.show_if ? ', shown only when it applies' : ''}${q.group ? ', grouping question' : ''}</div>
        ${q.options ? `<div class="small">${q.options.map(esc).join(' · ')}</div>` : ''}${q.rows ? `<div class="small">${q.rows.map(esc).join(' · ')}</div>` : ''}${q.fields ? `<div class="small">${q.fields.map(f => esc(f.label) + ': ' + f.options.map(esc).join(', ')).join(' | ')}</div>` : ''}</div>
        ${edit ? `<div class="row"><button class="btn sm ghost" data-up="${si}:${qi}" aria-label="Move up">↑</button><button class="btn sm ghost" data-eq="${si}:${qi}">Edit</button><button class="btn sm ghost" data-dq="${si}:${qi}" aria-label="Delete question">✕</button></div>` : ''}</div>`).join('')}</div>
      ${edit ? `<button class="btn sm ghost" data-aq="${si}">+ Add a question</button>` : ''}</section>`;
    const es = s.translations[0];
    main.innerHTML = `<div class="phead"><div><div class="eyebrow"><a href="#/surveys">Surveys</a></div><h1>${esc(s.title)}</h1>
      <p>${s.audience === 'public' ? 'Public page. Anyone with a link or QR code can answer once it is Live.' : `Employees only, signed in through the Team Hub.${s.anonymous ? ' Anonymous: no names, no employee IDs, no time of day saved.' : ''}`}</p></div>
      <div class="tools">${statPill(s.status)}${s.canResults && !s.parent_id ? `<a class="btn red" href="#/surveys/${s.id}/results">Results</a>` : ''}
      <a class="btn ghost" href="${s.audience === 'public' ? '/s/' + s.public_code : '/hub/s/' + s.id}" target="_blank" rel="noopener">Preview${s.status === 'test' ? ' (test)' : ''}</a></div></div>
      ${s.lang === 'es' ? `<div class="panel" style="border-left:4px solid var(--red)"><b>Spanish version: ${esc(TR[s.translation_status] || '')}.</b> This is still the English text. Replace it with a reviewed translation, then send it to Compliance. It can't go Live until the translation is approved.</div>` : ''}
      <div class="grid g2">
        <section class="panel"><h2>Settings</h2>
          <div class="list small">
            <div><span class="grow">Audience</span><b>${s.audience === 'public' ? 'Public page' : 'Signed-in employees'}${s.eligible_groups.length ? ': ' + esc(s.eligible_groups.join(', ')) : ''}</b></div>
            <div><span class="grow">Anonymous</span><b>${s.anonymous ? 'Yes. Who answered is never stored.' : 'No'}</b></div>
            <div><span class="grow">Smallest group shown in results</span><b>${s.anonymous ? s.min_group + ' people' : 'No limit (public)'}</b></div>
            ${s.anonymous ? '<div><span class="grow">Grouping</span><b>One grouping question at a time</b></div>' : ''}
            <div><span class="grow">Schedule</span><b>${esc(s.schedule.label || '')}</b></div>
          </div>
          ${can('surveys.edit') ? `<form id="sf" class="grid g2" style="margin-top:10px"><label class="f">Opens<input class="input" type="date" name="opens_on" value="${esc(s.opens_on || '')}"></label><label class="f">Closes<input class="input" type="date" name="closes_on" value="${esc(s.closes_on || '')}"></label>
            <label class="f" style="grid-column:1/-1">Intro<textarea class="input" name="intro" maxlength="1500">${esc(s.intro)}</textarea></label>
            <div class="row" style="grid-column:1/-1"><button class="btn sm">Save settings</button></div></form>
          <h3 style="margin-top:14px">Mode</h3><div class="row">${['test', 'live', 'closed'].map(k => `<button class="btn sm ${s.status === k ? '' : 'ghost'}" data-st="${k}">${STAT[k]}</button>`).join('')}</div>
          ${s.status === 'test' && !s.parent_id ? '<button class="btn sm ghost" id="loadSample" style="margin-top:8px">Load sample responses</button>' : ''}
          <p class="small muted">Sample responses are made up and labeled "Sample data". Going Live deletes sample and test answers so they never mix with real ones. Questions are locked once Live.</p>` : ''}
        </section>
        <section class="panel"><h2>Compliance and Spanish</h2>
          <div class="list small"><div><span class="grow">Compliance review (${s.lang === 'es' ? 'Spanish' : 'English'})</span>${H.pill(s.review_status)}</div>
          ${es ? `<div><span class="grow">Spanish version</span><span class="pill sample">${esc(TR[es.translation_status])}</span><a class="btn sm ghost" href="#/surveys/${es.id}">Open</a></div>` : ''}</div>
          ${s.lang === 'es' && (can('surveys.edit') || can('surveys.approve')) ? `<div class="row" style="margin-top:8px">${['needed', 'in_review', 'approved'].filter(k => k !== 'approved' || can('surveys.approve')).map(k => `<button class="btn sm ${s.translation_status === k ? '' : 'ghost'}" data-tr="${k}">${TR[k]}</button>`).join('')}</div>` : ''}
          ${can('surveys.edit') && ['draft', 'changes', 'needs_review'].includes(s.review_status) ? `<button class="btn sm red" id="toComp" style="margin-top:10px">Send to Compliance</button>` : ''}
          <p class="small muted">${s.audience === 'public' ? 'Customer surveys need Compliance approval before they can go Live.' : 'Compliance can review the wording any time from the review queue.'}</p>
        </section>
      </div>
      ${s.audience === 'public' && !s.parent_id ? `<section class="panel"><div class="row"><h2 class="grow">Links and QR codes</h2></div>
        <p class="small muted">Each link is tagged with where it was shared, so results can be filtered by source. Teller-line links can also carry a branch.</p>
        <div class="qrs">${s.links.map(l => `<div class="qr"><img src="/api/hub/surveys/${s.id}/links/${esc(l.code)}/qr.svg" alt="QR code for ${esc(l.source)}" width="132" height="132"><div><b>${esc(l.source)}</b>${l.branch ? `<br><span class="small">${esc(l.branch)}</span>` : ''}<br><code class="small">${esc(location.origin)}/s/${esc(l.code)}</code><br>
          <a class="small" href="/api/hub/surveys/${s.id}/links/${esc(l.code)}/qr.svg?download=1">Download QR</a></div></div>`).join('') || '<p class="empty">No links yet.</p>'}</div>
        ${can('surveys.edit') ? `<form id="lf" class="row" style="margin-top:10px"><select class="input" name="source" style="max-width:300px">${(s.settings.sources || []).map(x => `<option>${esc(x)}</option>`).join('')}</select>
          <select class="input" name="branch" style="max-width:240px"><option value="">Any branch</option>${s.branches.map(b => `<option>${esc(b)}</option>`).join('')}</select><button class="btn">Create link and QR code</button>
          ${s.links.length ? '' : '<button class="btn ghost" type="button" id="allLinks">Create one for every source</button>'}</form>` : ''}</section>` : ''}
      <h2>Questions</h2><p class="small muted" style="margin-top:-10px">The builder numbers questions itself. ${s.status === 'test' ? '' : 'Questions are locked while Live or Closed.'}</p>
      ${s.definition.sections.map(sec).join('')}`;
    const save = async def => { try { await api('PATCH', '/surveys/' + s.id, { definition: def }); vBuilder(id); } catch (x) { fail(x); } };
    const def = () => JSON.parse(JSON.stringify(s.definition));
    const sf = $('#sf'); if (sf) sf.onsubmit = async e => { e.preventDefault(); try { await api('PATCH', '/surveys/' + s.id, { opens_on: sf.opens_on.value || null, closes_on: sf.closes_on.value || null, intro: sf.intro.value }); toast('Saved.'); vBuilder(id); } catch (x) { fail(x); } };
    $$('[data-st]').forEach(b => b.onclick = async () => {
      if (b.dataset.st === 'live' && !(await ask('Go Live? Sample and test answers will be deleted and questions will lock.', 'Go Live', true))) return;
      try { await api('POST', `/surveys/${s.id}/status`, { status: b.dataset.st }); toast(`Now ${STAT[b.dataset.st]}.`); vBuilder(id); } catch (x) { fail(x); }
    });
    const ls = $('#loadSample'); if (ls) ls.onclick = async () => { try { await api('POST', `/surveys/${s.id}/sample`); toast('Sample responses loaded. They are deleted when the survey goes Live.'); } catch (x) { fail(x); } };
    $$('[data-tr]').forEach(b => b.onclick = async () => { try { await api('POST', `/surveys/${s.id}/translation`, { status: b.dataset.tr }); vBuilder(id); } catch (x) { fail(x); } });
    const tc = $('#toComp'); if (tc) tc.onclick = async () => { try { await api('POST', `/review/survey/${s.id}/send`, { comment: s.lang === 'es' ? 'Spanish translation review' : 'Survey wording review' }); toast('Sent to Compliance.'); vBuilder(id); } catch (x) { fail(x); } };
    const lf = $('#lf'); if (lf) lf.onsubmit = async e => { e.preventDefault(); try { await api('POST', `/surveys/${s.id}/links`, { source: lf.source.value, branch: lf.branch.value || null }); vBuilder(id); } catch (x) { fail(x); } };
    const al = $('#allLinks'); if (al) al.onclick = async () => { try { for (const src of s.settings.sources) await api('POST', `/surveys/${s.id}/links`, { source: src }); vBuilder(id); } catch (x) { fail(x); } };
    $$('[data-dq]').forEach(b => b.onclick = async () => { const [si, qi] = b.dataset.dq.split(':').map(Number); if (!(await ask('Delete this question?', 'Delete', true))) return; const d = def(); d.sections[si].questions.splice(qi, 1); save(d); });
    $$('[data-up]').forEach(b => b.onclick = () => { const [si, qi] = b.dataset.up.split(':').map(Number); if (!qi) return; const d = def(); const a = d.sections[si].questions; [a[qi - 1], a[qi]] = [a[qi], a[qi - 1]]; save(d); });
    const editQ = (si, qi) => {
      const d = def(); const isNew = qi == null; const q = isNew ? { id: 'n' + Date.now().toString(36), type: 'agree', text: '' } : d.sections[si].questions[qi];
      const m = modal(`<h2>${isNew ? 'Add a question' : 'Edit question'}</h2>
        <label class="f">Question<textarea class="input" name="text" maxlength="400" required>${esc(q.text)}</textarea><span class="h">Don't type a number. The builder numbers questions itself.</span></label>
        ${isNew ? `<label class="f">Answer type<select class="input" name="type">${['agree', 'nps', 'single', 'multi', 'open', 'yesno'].map(t => `<option value="${t}">${TYPE[t]}</option>`).join('')}</select></label>` : ''}
        <label class="f" ${['single', 'multi', 'yesno'].includes(q.type) || isNew ? '' : 'hidden'}>Answers, one per line<textarea class="input" name="options">${esc((q.options || []).join('\n'))}</textarea><span class="h">Only for One answer, Checkboxes or Yes / No.</span></label>
        <div class="row"><button class="btn red" data-s>Save</button><button class="btn ghost" data-close>Cancel</button></div>`);
      m.el.querySelector('[data-s]').onclick = () => {
        q.text = m.el.querySelector('[name=text]').value; if (isNew) q.type = m.el.querySelector('[name=type]').value;
        const opts = m.el.querySelector('[name=options]').value.split('\n').map(x => x.trim()).filter(Boolean);
        if (['single', 'multi'].includes(q.type)) q.options = opts; if (q.type === 'yesno') q.options = opts.length ? opts : ['Yes', 'No'];
        if (isNew) d.sections[si].questions.push(q);
        m.close(); save(d);
      };
    };
    $$('[data-eq]').forEach(b => b.onclick = () => { const [si, qi] = b.dataset.eq.split(':').map(Number); editQ(si, qi); });
    $$('[data-aq]').forEach(b => b.onclick = () => editQ(Number(b.dataset.aq), null));
  }

  // ================= results =================
  async function vResults(id) {
    if (!can('results.view')) { main.innerHTML = `<div class="phead"><h1>Survey results</h1></div>${lockedNote}`; return; }
    const p = qs(); const d = await get(`/surveys/${id}/results?${p.toString()}`);
    const s = d.survey;
    const head = `<div class="phead"><div><div class="eyebrow"><a href="#/surveys">Surveys</a> · Results</div><h1>${esc(s.title)}</h1>
      <p>${s.anonymous ? `Anonymous. Groups under ${s.min_group} are hidden, and results group by one question at a time.` : 'Public customer survey.'} Confidential: visible only to people with the Survey results permission.</p></div>
      <div class="tools">${sampleBadge(d)}<a class="btn ghost" href="#/surveys/${s.id}">Builder</a></div></div>`;
    if (d.locked) { main.innerHTML = head + `<div class="panel"><h2>Not enough responses yet</h2><p>${d.n} response${d.n === 1 ? '' : 's'} so far. Results appear once at least ${d.min} people answer, so no one can be identified.</p></div>${d.participation ? partHtml(d) : ''}`; return; }
    if (s.template_key === 'year_end') main.innerHTML = head + yearEndHtml(d, p);
    else if (s.template_key === 'customer_product') main.innerHTML = head + customerHtml(d, p);
    else if (s.template_key === 'frontline') main.innerHTML = head + frontlineHtml(d);
    else main.innerHTML = head + `<section class="panel"><p>${d.n} responses.</p></section>`;
    $$('[data-by]').forEach(b => b.onclick = () => { const q2 = new URLSearchParams(); if (b.dataset.by) q2.set('by', b.dataset.by); location.hash = `#/surveys/${id}/results?${q2}`; });
    $$('select[data-f]').forEach(sel => sel.onchange = () => { const q2 = qs(); if (sel.value) q2.set(sel.dataset.f, sel.value); else q2.delete(sel.dataset.f); location.hash = `#/surveys/${id}/results?${q2}`; });
    $$('[data-idea]').forEach(b => b.onclick = async () => { try { await api('POST', `/surveys/${id}/ideas/${b.dataset.idea}/brainstorm`); toast('Sent to the Brainstorm board, New ideas column.'); b.disabled = true; b.textContent = 'On the board'; } catch (x) { fail(x); } });
  }
  function partHtml(d) {
    const t = d.participationTotal || d.participation.total || {};
    return `<section class="panel"><div class="row"><h2 class="grow">Participation by market</h2><span class="pill">Live</span></div>
      <p class="small muted">Responses by the market people chose, divided by active employees in that market on the roster. Market only, never branch.</p>
      ${d.participation.filter(x => x.employees != null).map(x => hbar(esc(x.market), x.rate, { right: `${pct(x.rate)} <span class="muted">(${x.responses} of ${x.employees})</span>` })).join('')}
      <p class="small">${d.participation.filter(x => x.employees == null).map(x => `${esc(x.market)}: ${x.responses}`).join('')}${t.rate != null ? ` · <b>Overall ${pct(t.rate)}</b> (${t.responses} of ${t.employees})` : ''}</p></section>`;
  }
  function yearEndHtml(d, p) {
    const by = p.get('by') || '';
    const e = d.enps; const top = d.agrees.filter(a => a.top).sort((a, b) => b.rate - a.rate); const bot = d.agrees.filter(a => a.bottom).sort((a, b) => a.rate - b.rate);
    const groupBtns = `<div class="row"><span class="small muted">Group by (one at a time):</span>${[['', 'No grouping'], ['market', 'Market'], ['role', 'Role group'], ['years', 'Years at CNB']].map(([k, l]) => `<button class="btn sm ${by === k ? '' : 'ghost'}" data-by="${k}">${l}</button>`).join('')}</div>`;
    const grouped = d.grouped ? `<section class="panel scroll"><h2>By ${esc(d.grouped.label.toLowerCase())}</h2><table class="t"><thead><tr><th>Statement</th>${d.grouped.groups.map(g => `<th class="num">${esc(g.label)}${g.hidden ? '' : `<br><span class="small muted">n=${g.n}</span>`}</th>`).join('')}</tr></thead><tbody>
      <tr class="mk"><td>Employee Net Promoter Score</td>${d.grouped.groups.map(g => `<td class="num">${g.hidden ? '<span class="muted small">Hidden</span>' : g.enps}</td>`).join('')}</tr>
      ${d.agrees.map(a => `<tr><td>${a.num}. ${esc(a.text)}</td>${d.grouped.groups.map(g => g.hidden ? '<td class="num muted small">Hidden</td>' : `<td class="num">${pct((g.agrees.find(x => x.id === a.id) || {}).rate)}</td>`).join('')}</tr>`).join('')}</tbody></table>
      <p class="small muted">"Hidden" = fewer than ${d.min} people, or hidden so a small group can't be worked out from the others.</p></section>` : '';
    return `${groupBtns}
      <div class="grid g4 k"><div class="panel kpi"><b>${e.score > 0 ? '+' : ''}${e.score}</b><span>Employee Net Promoter Score</span></div><div class="panel kpi"><b>${e.promoters}%</b><span>Promoters (9 to 10)</span></div>
        <div class="panel kpi"><b>${e.detractors}%</b><span>Detractors (0 to 6)</span></div><div class="panel kpi"><b>${d.n}</b><span>Responses</span></div></div>
      ${grouped}
      <div class="grid g2"><section class="panel"><h2>Highest agree rates</h2>${top.map(a => hbar(`${a.num}. ${esc(a.text)}`, a.rate, { hi: 'hitop' })).join('')}</section>
        <section class="panel"><h2>Lowest agree rates</h2>${bot.map(a => hbar(`${a.num}. ${esc(a.text)}`, a.rate, { color: 'var(--red)', hi: 'hilow' })).join('')}</section></div>
      <section class="panel"><div class="row"><h2 class="grow">Agree rate for every statement</h2><span class="small muted">% Agree + Strongly agree. Red = 3 lowest, navy bold = 3 highest.</span></div>
        ${d.agrees.map(a => hbar(`${a.num}. ${esc(a.text)}${a.extra ? ` <span class="muted small">(${a.extra} chose "${esc(a.id === 'q22' ? 'didn\'t volunteer' : 'don\'t use it')}")</span>` : ''}`, a.rate, { color: a.bottom ? 'var(--red)' : 'var(--navy)', hi: a.top ? 'hitop' : a.bottom ? 'hilow' : '' })).join('')}</section>
      ${partHtml(d)}
      <div class="grid g2">${d.others.map(o => `<section class="panel"><h3>${o.num}. ${esc(o.text)}</h3>${o.counts ? o.counts.map(c => hbar(esc(c.label), c.pct, { right: `${pct(c.pct)} <span class="muted">(${c.count})</span>` })).join('') : o.dist ? o.labels.map((l, i) => hbar(esc(l), o.n ? o.dist[i] / o.n * 100 : 0)).join('') : ''}</section>`).join('')}</div>
      <section class="panel"><h2>Open comments</h2><p class="small muted">Shown for the whole survey only, never by group. Long numbers are removed automatically.</p>
        ${d.comments.map(c => `<details ${c.id === 'q2' ? 'open' : ''}><summary><b>${c.num}. ${esc(c.text)}</b> <span class="muted">(${c.comments.length})</span></summary>${commentList(c.comments)}</details>`).join('')}</section>
      <p class="small"><a href="#/surveys/scorecard">Questions 1, 2, 13 and 17 also appear on the People and Product scorecard trend line →</a></p>`;
  }
  function customerHtml(d, p) {
    const f = d.filterOptions; const sel = (k, label, opts, fmt = x => x) => `<label class="f">${label}<select class="input" data-f="${k}"><option value="">All</option>${opts.map(o => `<option value="${esc(o)}" ${p.get(k) === o ? 'selected' : ''}>${esc(fmt(o))}</option>`).join('')}</select></label>`;
    const ml = m => new Date(m + '-15T12:00:00').toLocaleDateString('en-US', { month: 'short', year: 'numeric' });
    const nps = (x, l) => `<div class="panel kpi"><b>${x.score == null ? '–' : (x.score > 0 ? '+' : '') + x.score}</b><span>${l} (n=${x.n})</span></div>`;
    return `<section class="panel"><div class="grid g4">${sel('path', 'Path', ['personal', 'business'], x => x[0].toUpperCase() + x.slice(1))}${sel('branch', 'Branch', f.branches)}${sel('source', 'Source', f.sources)}${sel('month', 'Month', f.months, ml)}</div></section>
      <div class="grid g4 k"><div class="panel kpi"><b>${d.n}</b><span>Responses${d.n !== d.total ? ` (of ${d.total})` : ''}</span></div>${nps(d.nps.personal, 'Net Promoter Score, personal')}${nps(d.nps.business, 'Net Promoter Score, business')}
        <a class="panel kpi" href="#/surveys/followups" style="text-decoration:none;color:inherit"><b>${d.followups}</b><span>Banker follow-ups (with consent)</span></a></div>
      <section class="panel"><div class="row"><h2 class="grow">Awareness gap</h2>${can('results.export') ? `<a class="btn sm" href="/api/hub/surveys/${d.survey.id}/results/didnt-know.csv?${p}" download>Export "No, I didn't know" list for the product council</a>` : ''}</div>
        <p class="small muted">Percent who answered "No, I didn't know" for each product, largest gap first.</p>
        ${d.aware.map(a => hbar(`${esc(a.product)} <span class="pill ${a.path === 'Business' ? 'b' : 'c'}">${a.path}</span>`, a.pct, { color: a.pct >= 60 ? 'var(--red)' : 'var(--navy)', right: `${pct(a.pct)} <span class="muted">(${a.didnt} of ${a.n})</span>` })).join('')}</section>
      <div class="grid g2"><section class="panel"><h2>Business at other banks</h2><p class="small muted">Percent of business respondents who use each at another bank (n=${d.otherBanks.n}).</p>
          ${d.otherBanks.items.map(c => hbar(esc(c.label), c.pct, { color: 'var(--red)', right: `${pct(c.pct)} <span class="muted">(${c.count})</span>` })).join('')}</section>
        <section class="panel"><h2>Biggest money challenge (business)</h2>${d.challenge.counts.sort((a, b) => b.count - a.count).map(c => hbar(esc(c.label), c.pct, { right: `${pct(c.pct)} <span class="muted">(${c.count})</span>` })).join('')}</section></div>
      <div class="grid g2"><section class="panel"><h2>Usage: personal</h2>${d.usage.personal.map(c => hbar(esc(c.label), c.pct, { right: c.count })).join('')}</section>
        <section class="panel"><h2>Usage: business</h2>${d.usage.business.map(c => hbar(esc(c.label), c.pct, { right: c.count })).join('')}</section></div>
      <div class="grid g2"><section class="panel"><h2>Why they have it elsewhere (personal)</h2>${d.reasons.counts.sort((a, b) => b.count - a.count).map(c => hbar(esc(c.label), c.pct, { right: `${pct(c.pct)} <span class="muted">(${c.count})</span>` })).join('')}</section>
        <section class="panel"><h2>Plans in the next 12 months (personal)</h2>${d.plans.counts.sort((a, b) => b.count - a.count).map(c => hbar(esc(c.label), c.pct, { right: `${pct(c.pct)} <span class="muted">(${c.count})</span>` })).join('')}</section></div>
      <section class="panel"><h2>Open answers</h2>${d.open.map(o => `<details><summary><b>${esc(o.text)}</b> <span class="muted">(${o.n})</span></summary>${commentList(o.comments || [])}</details>`).join('')}</section>`;
  }
  // Same idea from several people shows once, with a count. Sending it uses one of the answers.
  function groupIdeas(list) {
    const m = new Map();
    for (const i of list) { const k = i.text.trim().toLowerCase(); const g = m.get(k) || { text: i.text, count: 0, sent: false, rid: null }; g.count++; if (i.sent) g.sent = true; if (!g.rid && !i.sent) g.rid = i.rid; m.set(k, g); }
    return [...m.values()].map(g => ({ ...g, rid: g.rid || list.find(i => i.text.trim().toLowerCase() === g.text.trim().toLowerCase()).rid })).sort((a, b) => b.count - a.count);
  }
  function frontlineHtml(d) {
    const cell = c => c.hidden ? '<td class="heat na">Hidden</td>' : c.avg == null ? '<td class="heat na">–</td>' : `<td class="heat ${c.avg < d.low ? 'low' : c.avg >= 4 ? 'hi' : 'mid'}">${c.avg.toFixed(1)}</td>`;
    return `<div class="grid g4 k"><div class="panel kpi"><b>${d.n}</b><span>Responses</span></div><div class="panel kpi" style="grid-column:span 3"><b style="font-size:1.25rem">${esc(d.asked.top.label)}</b><span>Most asked about by customers (${pct(d.asked.top.pct)} of answers)</span></div></div>
      <section class="panel scroll"><div class="row"><h2 class="grow">Product confidence heat map</h2><span class="small muted">Average 1 to 5. Red = below ${d.low}.</span></div>
        <table class="t heatmap"><thead><tr><th>Product</th>${d.markets.map(m => `<th class="num">${esc(m.label)}${m.hidden ? '' : `<br><span class="small muted">n=${m.n}</span>`}</th>`).join('')}<th class="num">All markets</th></tr></thead>
        <tbody>${d.heat.map(h => `<tr><td>${esc(h.label)}</td>${h.cells.map(cell).join('')}${cell({ avg: h.all })}</tr>`).join('')}</tbody></table>
        <p class="small muted">Markets with fewer than ${d.min} people are hidden.</p></section>
      <div class="grid g2"><section class="panel"><h2>Most asked about</h2>${d.asked.counts.slice().sort((a, b) => b.count - a.count).map(c => hbar(esc(c.label), c.pct, { right: `${pct(c.pct)} <span class="muted">(${c.count})</span>` })).join('')}</section>
        <section class="panel"><div class="row"><h2 class="grow">Product ideas</h2><span class="pill">${d.ideas.length} answers</span></div><p class="small muted">Open answers to "What do customers ask for that CNB doesn't offer?" Send any to the Brainstorm board with one click.</p>
          <div class="list">${groupIdeas(d.ideas).slice(0, 30).map(i => `<div><span class="grow">${esc(i.text)}${i.count > 1 ? ` <span class="muted">(×${i.count})</span>` : ''}</span>${canAny('brainstorm.add', 'capture.add') ? `<button class="btn sm ${i.sent ? 'ghost' : ''}" data-idea="${i.rid}" ${i.sent ? 'disabled' : ''}>${i.sent ? 'On the board' : 'Send to board'}</button>` : ''}</div>`).join('')}</div></section></div>
      <div class="grid g2">${d.others.map(o => `<section class="panel"><h3>${o.num}. ${esc(o.text)}</h3>${o.counts ? o.counts.slice().sort((a, b) => b.count - a.count).map(c => hbar(esc(c.label), c.pct, { right: `${pct(c.pct)} <span class="muted">(${c.count})</span>` })).join('') : o.dist ? o.labels.map((l, i) => hbar(esc(l), o.n ? o.dist[i] / o.n * 100 : 0)).join('') + `<p class="small">Average ${o.avg} (1 = ${esc(o.low)}, 5 = ${esc(o.high)})</p>` : o.comments ? commentList(o.comments, 15) : ''}</section>`).join('')}</div>`;
  }

  // ================= follow-ups =================
  async function vFollowups() {
    const d = await get('/surveys/followups');
    const ownerSel = (f) => `<select class="input" data-owner="${f.id}" style="max-width:220px"><option value="">Unassigned</option>${d.owners.map(o => `<option value="${o.id}" ${o.id === f.owner_id ? 'selected' : ''}>${esc(o.name)}</option>`).join('')}</select>`;
    main.innerHTML = `<div class="phead"><div><div class="eyebrow">Surveys</div><h1>Banker follow-ups</h1><p>Created only when a customer checked "Yes, CNB may contact me about this request." Routed to the owner of the first tagged product. ${d.all ? '' : 'You see the ones assigned to you.'}</p></div></div>${tabs('#/surveys/followups')}
      <div class="grid g2">${d.followups.map(f => `<section class="panel"><div class="row"><h3 class="grow">${esc(f.name || 'No name given')}</h3>${f.kind !== 'live' ? '<span class="pill sample">Sample</span>' : ''}<span class="pill ${f.status === 'new' ? 'sent' : f.status === 'contacted' ? 'approved' : 'draft'}">${f.status[0].toUpperCase() + f.status.slice(1)}</span></div>
        <p class="small" style="margin:0">${f.phone ? esc(f.phone) : ''}${f.phone && f.email ? ' · ' : ''}${f.email ? esc(f.email) : ''}</p>
        <div class="row small">${(f.product_names || []).map(n => `<span class="pill">${esc(n)}</span>`).join('')}${f.tags.map(t => `<span class="small muted">${esc(t)}</span>`).join(' · ')}</div>
        <p class="small muted" style="margin:0">${esc(f.path || '')} path · ${esc(f.source || '')}${f.branch ? ' · ' + esc(f.branch) : ''} · consent ${day(f.consent_at)}: “${esc(f.consent_text)}”</p>
        <div class="row">${d.all ? ownerSel(f) : `<span class="small">Owner: <b>${esc(f.owner || 'Unassigned')}</b></span>`}${['new', 'contacted', 'closed'].map(st => `<button class="btn sm ${f.status === st ? '' : 'ghost'}" data-fs="${f.id}:${st}">${st[0].toUpperCase() + st.slice(1)}</button>`).join('')}</div></section>`).join('') || '<p class="empty">No follow-ups yet.</p>'}</div>
      ${d.canRoute ? `<details class="panel"><summary><b>Product owners (routing)</b></summary><p class="small muted">Follow-ups go to the owner of the first product their answers map to.</p><div class="list">${d.products.map(p => `<div><span class="grow">${esc(p.name)}</span><select class="input" data-po="${esc(p.slug)}" style="max-width:220px"><option value="">No owner</option>${d.owners.map(o => `<option value="${o.id}" ${o.id === p.owner_id ? 'selected' : ''}>${esc(o.name)}</option>`).join('')}</select></div>`).join('')}</div></details>` : ''}`;
    $$('[data-fs]').forEach(b => b.onclick = async () => { const [fid, st] = b.dataset.fs.split(':'); try { await api('PATCH', '/surveys/followups/' + fid, { status: st }); vFollowups(); } catch (x) { fail(x); } });
    $$('[data-owner]').forEach(s => s.onchange = async () => { try { await api('PATCH', '/surveys/followups/' + s.dataset.owner, { owner_id: s.value || null }); toast('Reassigned.'); } catch (x) { fail(x); } });
    $$('[data-po]').forEach(s => s.onchange = async () => { try { await api('PUT', '/surveys/owners/' + s.dataset.po, { owner_id: s.value || null }); toast('Owner saved.'); } catch (x) { fail(x); } });
  }

  async function vShoutouts() {
    const rows = await get('/surveys/shoutouts');
    main.innerHTML = `<div class="phead"><div><div class="eyebrow">Surveys</div><h1>Shout-outs</h1><p>From the thank-you screen of the Year-End Survey. Not anonymous, and stored apart from survey answers. Mark one Shared once it's posted in Community Connection recognition.</p></div></div>${tabs('#/surveys/shoutouts')}
      <section class="panel list">${rows.map(r => `<div><div class="grow"><b>${esc(r.to_name)}</b>${r.kind !== 'live' ? ' <span class="pill sample">Sample</span>' : ''}<br>${esc(r.message)}<br><span class="small muted">From ${esc(r.from_name || 'sample data')} · ${day(r.created_at)}</span></div>
        ${['new', 'shared', 'hidden'].map(st => `<button class="btn sm ${r.status === st ? '' : 'ghost'}" data-ss="${r.id}:${st}">${st[0].toUpperCase() + st.slice(1)}</button>`).join('')}</div>`).join('') || '<p class="empty">No shout-outs yet.</p>'}</section>`;
    $$('[data-ss]').forEach(b => b.onclick = async () => { const [sid, st] = b.dataset.ss.split(':'); try { await api('PATCH', '/surveys/shoutouts/' + sid, { status: st }); vShoutouts(); } catch (x) { fail(x); } });
  }

  // ================= People and Product scorecard =================
  async function vScorecard() {
    if (!can('results.view')) { main.innerHTML = `<div class="phead"><h1>People and Product scorecard</h1></div>${lockedNote}`; return; }
    const d = await get('/surveys/scorecard');
    const COLORS = ['#26337a', '#cc0000', '#5f5f5f'];
    const pts = d.series; const W = 640, Hh = 240, L = 40, B = 34, T = 14;
    if (!pts.length) { main.innerHTML = `<div class="phead"><div><div class="eyebrow">Surveys</div><h1>People and Product scorecard</h1></div></div>${tabs('#/surveys/scorecard')}<div class="panel"><p>No pulse or Year-End results yet. Points appear here once a survey has at least 5 responses.</p></div>`; return; }
    const lo = Math.min(0, Math.floor(Math.min(...pts.map(p => p.enps)) / 25) * 25);
    const x = i => L + 40 + (W - L - 100) * (pts.length === 1 ? 0.5 : i / (pts.length - 1));
    const y = v => T + (Hh - T - B) * (1 - (v - lo) / (100 - lo));
    const svg = `<svg viewBox="0 0 ${W} ${Hh}" role="img" aria-label="Pulse and year-end trend">
      ${[-100, -75, -50, -25, 0, 25, 50, 75, 100].filter(v => v >= lo).map(v => `<line x1="${L}" x2="${W}" y1="${y(v)}" y2="${y(v)}" stroke="#e6e6e6"/><text x="${L - 6}" y="${y(v) + 4}" text-anchor="end" font-size="10" fill="#5f5f5f">${v}</text>`).join('')}
      ${pts.map((p, i) => p.kind === 'Year-End Survey' ? `<rect x="${x(i) - 34}" y="${T}" width="68" height="${Hh - T - B}" fill="#cc0000" opacity=".07"/>` : '').join('')}
      ${d.metrics.map(([k, l], mi) => `<polyline fill="none" stroke="${COLORS[mi]}" stroke-width="2.5" ${mi === 2 ? 'stroke-dasharray="6 4"' : ''} points="${pts.map((p, i) => `${x(i)},${y(p[k])}`).join(' ')}"/>${pts.map((p, i) => `<circle cx="${x(i)}" cy="${y(p[k])}" r="4" fill="${COLORS[mi]}"><title>${esc(p.label)} ${esc(l)}: ${p[k]}</title></circle><text x="${x(i)}" y="${y(p[k]) + (mi === 1 ? 16 : -8)}" text-anchor="middle" font-size="10" fill="${COLORS[mi]}">${Math.round(p[k])}</text>`).join('')}`).join('')}
      ${pts.map((p, i) => `<text x="${x(i)}" y="${Hh - 12}" text-anchor="middle" font-size="10.5" fill="#1f1f1f" font-weight="${p.kind === 'Year-End Survey' ? 700 : 400}">${esc(p.label)}</text>`).join('')}</svg>`;
    main.innerHTML = `<div class="phead"><div><div class="eyebrow">Surveys</div><h1>People and Product scorecard</h1><p>The quarterly pulse and the Year-End Survey on one trend line. Year-End questions 1, 13 and 17 match the pulse.</p></div><div class="tools">${d.sample ? '<span class="pill sample">Sample data</span>' : ''}</div></div>${tabs('#/surveys/scorecard')}
      <section class="panel chart"><div class="legend">${d.metrics.map(([k, l, qn], i) => `<span><i style="background:${COLORS[i]}"></i>${esc(l)} (Year-End ${qn})</span>`).join('')}</div>${svg}
        <p class="small muted">eNPS runs from -100 to +100; agree rates are percents. The shaded point is the Year-End Survey. ${esc(d.reasonNote)}</p></section>
      <section class="panel scroll"><table class="t"><thead><tr><th>Period</th><th>Source</th><th class="num">eNPS</th><th class="num">Recognized</th><th class="num">Product confidence</th><th class="num">Responses</th></tr></thead>
        <tbody>${pts.map(p => `<tr><td>${esc(p.label)}</td><td>${esc(p.kind)}${p.sample ? ' <span class="pill sample">Sample</span>' : ''}</td><td class="num">${p.enps}</td><td class="num">${pct(p.recognized)}</td><td class="num">${pct(p.product_confidence)}</td><td class="num">${p.n}</td></tr>`).join('')}</tbody></table></section>
      <div class="panel small"><b>Quarterly pulse:</b> the earlier points are sample numbers. The pulse survey itself isn't built yet; when it is, it reports the same four questions here.</div>`;
  }

  H.routes.push([/^#\/surveys$/, vSurveys], [/^#\/surveys\/followups$/, vFollowups], [/^#\/surveys\/shoutouts$/, vShoutouts], [/^#\/surveys\/scorecard$/, vScorecard],
    [/^#\/surveys\/(\d+)$/, vBuilder], [/^#\/surveys\/(\d+)\/results$/, vResults]);
})();
