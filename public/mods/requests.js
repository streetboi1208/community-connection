/* Request Forms (Eddie, Dec 16 2026): forms with a ready link that start work and route it to the right people.
   #/requests            Requests: waiting on me, my requests, start a request, forms I manage
   #/r/:code             fill in a form (the ready link /r/<code> lands here, after sign-in if needed)
   #/requests/:id        one request: answers, where it is, approve / turn down / mark done, comments
   #/forms               form builder list (people who can start project boards, and form managers)
   #/forms/:id           build a form: questions, workflow steps, link, managers
   #/forms/:id/requests  every request sent through a form (its managers), CSV
   The server checks every request; this only decides what to show. */
(function () {
  const C = () => window.CC;
  const esc = s => C().esc(s == null ? '' : String(s));
  const fd = d => (d ? C().fmtDate(String(d).slice(0, 10), { month: 'short', day: 'numeric', year: 'numeric' }) : '');
  const ft = t => (t ? new Date(t).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : '');
  const NOTE = 'No customer information in requests: no customer names with account details, account or card numbers, Social Security numbers or loan details.';
  const STATUS = { open: ['In progress', 'rq-open'], done: ['Complete', 'rq-done'], rejected: ['Turned down', 'rq-no'], cancelled: ['Cancelled', 'rq-off'] };
  const STEP = { waiting: 'Waiting', approved: 'Approved', rejected: 'Turned down', done: 'Done', skipped: 'Skipped', sent: 'Sent' };
  const FSTATUS = { draft: ['Draft', 'rq-off'], live: ['Live', 'rq-done'], closed: ['Closed', 'rq-no'] };
  const pill = ([t, c]) => `<span class="rq-pill ${c}">${esc(t)}</span>`;
  const linkFor = code => `${location.origin}/r/${code}`;

  const css = document.createElement('style');
  css.textContent = `.rq-top{display:flex;gap:10px;align-items:flex-start;justify-content:space-between;flex-wrap:wrap}.rq-top h1{margin:0}
.rq-sub{color:var(--muted);margin:4px 0 0;font-size:.92rem}
.rq-note{background:#f6f6f7;border-left:4px solid var(--red);border-radius:8px;padding:8px 12px;font-size:.85rem;color:#333;margin:10px 0}
.rq-tabs{display:flex;gap:6px;flex-wrap:wrap;margin:12px 0}
.rq-tabs button{border:1px solid var(--line);background:#fff;border-radius:99px;padding:7px 14px;font-weight:700;cursor:pointer;color:var(--navy);min-height:38px}
.rq-tabs button[aria-pressed=true]{background:var(--navy);color:#fff;border-color:var(--navy)}
.rq-tabs .rq-n{display:inline-block;background:var(--red);color:#fff;border-radius:99px;font-size:.72rem;padding:1px 7px;margin-left:5px}
.rq-list{display:flex;flex-direction:column;gap:8px}
.rq-row{display:flex;gap:10px;justify-content:space-between;align-items:center;background:#fff;border:1px solid var(--line);border-radius:12px;padding:11px 14px;color:inherit;text-decoration:none}
.rq-row:hover{border-color:var(--navy)}.rq-row b{color:var(--navy)}.rq-row small{color:var(--muted);display:block}
.rq-pill{display:inline-block;font-size:.74rem;font-weight:700;border-radius:99px;padding:3px 10px;white-space:nowrap}
.rq-open{background:var(--navy);color:#fff}.rq-done{background:#e6f2ea;color:#1d6b38}.rq-no{background:#fbe9eb;color:var(--red)}.rq-off{background:#ececee;color:#555}
.rq-cards{display:grid;grid-template-columns:repeat(auto-fill,minmax(240px,1fr));gap:10px}
.rq-card{background:#fff;border:1px solid var(--line);border-radius:14px;padding:14px;display:flex;flex-direction:column;gap:6px;color:inherit;text-decoration:none}
.rq-card:hover{border-color:var(--navy)}.rq-card b{color:var(--navy);font-size:1.02rem}.rq-card small{color:var(--muted)}
.rq-form{display:flex;flex-direction:column;gap:16px;max-width:680px}
.rq-q label.rq-l{font-weight:700;display:block;margin-bottom:6px}.rq-q .rq-req{color:var(--red)}.rq-q small{color:var(--muted);display:block;margin:-2px 0 6px}
.rq-q input[type=text],.rq-q input[type=number],.rq-q input[type=date],.rq-q select,.rq-q textarea{font:inherit;border:1px solid var(--line);border-radius:10px;padding:10px 12px;width:100%;background:#fff;box-sizing:border-box}
.rq-q textarea{min-height:110px}.rq-opts{display:flex;flex-direction:column;gap:6px}.rq-opts label{display:flex;gap:8px;align-items:center;font-weight:400}
.rq-opts input{accent-color:var(--red);width:18px;height:18px}
.rq-info{background:#f6f6f7;border-radius:10px;padding:10px 12px;white-space:pre-wrap}
.rq-ans{display:grid;grid-template-columns:minmax(120px,220px) 1fr;gap:6px 14px;font-size:.93rem}.rq-ans dt{color:var(--muted);font-weight:600}.rq-ans dd{margin:0;white-space:pre-wrap;overflow-wrap:anywhere}
.rq-flow{list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:0}
.rq-flow li{position:relative;padding:4px 0 16px 34px}.rq-flow li:before{content:"";position:absolute;left:11px;top:26px;bottom:0;width:2px;background:#e1e2e6}.rq-flow li:last-child:before{display:none}
.rq-dot{position:absolute;left:0;top:2px;width:24px;height:24px;border-radius:50%;display:grid;place-items:center;font-size:.72rem;font-weight:700;background:#e1e2e6;color:#555}
.rq-dot.ok{background:#1d6b38;color:#fff}.rq-dot.wait{background:var(--navy);color:#fff}.rq-dot.no{background:var(--red);color:#fff}
.rq-flow b{color:var(--navy)}.rq-flow small{display:block;color:var(--muted)}
.rq-act{background:#f3f4f8;border:1px solid #d9dbe4;border-radius:12px;padding:12px;margin-top:8px;display:flex;flex-direction:column;gap:8px}
.rq-act textarea{font:inherit;border:1px solid var(--line);border-radius:8px;padding:8px;min-height:60px}
.rq-act .rq-btns{display:flex;gap:8px;flex-wrap:wrap}
.rq-tl{list-style:none;margin:0;padding:0}.rq-tl li{padding:8px 0;border-bottom:1px solid #eee;font-size:.9rem}.rq-tl li small{color:var(--muted)}
.rq-tl li.rq-cm{background:#f6f6f7;border-radius:10px;padding:8px 10px;border:0;margin:6px 0}.rq-tl li.rq-cm p{margin:4px 0 0;white-space:pre-wrap;overflow-wrap:anywhere}
.rq-b{display:grid;grid-template-columns:minmax(0,1fr);gap:14px}
.rq-ed{background:#fff;border:1px solid var(--line);border-radius:12px;padding:12px;display:flex;flex-direction:column;gap:8px}
.rq-ed .rq-edh{display:flex;gap:8px;align-items:center;justify-content:space-between;flex-wrap:wrap}
.rq-ed .rq-edh b{color:var(--navy)}
.rq-ed .rq-tools button{border:0;background:#f1f2f4;border-radius:8px;padding:6px 9px;cursor:pointer;font:inherit;font-size:.8rem;min-height:32px}
.rq-ed .rq-tools button:hover{background:#e4e6ea}.rq-ed .rq-tools button.rq-del{color:var(--red)}
.rq-g{display:grid;grid-template-columns:130px minmax(0,1fr);gap:8px 10px;align-items:center;font-size:.9rem}.rq-g>span{color:var(--muted);font-weight:600}
.rq-g input,.rq-g select,.rq-g textarea{font:inherit;border:1px solid var(--line);border-radius:8px;padding:7px 9px;width:100%;background:#fff;box-sizing:border-box}
.rq-g textarea{min-height:70px}.rq-g label{display:flex;gap:8px;align-items:center;justify-content:flex-start;font-weight:400;margin:0}
.rq-g input[type=checkbox],.rq-tpl input,.rq-opts input{width:18px;height:18px;flex:none;accent-color:var(--red)}
.rq-find input{font:inherit;border:1px solid var(--line);border-radius:8px;padding:8px 10px;width:100%;box-sizing:border-box;background:#fff}
.rq-ed .rq-tools button{min-width:32px}
.rq-g .rq-inl{display:flex;gap:6px;flex-wrap:wrap}.rq-g .rq-inl>*{flex:1;min-width:110px}
.rq-link{display:flex;gap:8px;align-items:center;flex-wrap:wrap;background:#f3f4f8;border-radius:10px;padding:10px 12px}
.rq-link code{background:#fff;border:1px solid var(--line);border-radius:6px;padding:6px 9px;font-size:.9rem;overflow-wrap:anywhere}
.rq-find{position:relative}.rq-sug{position:absolute;left:0;right:0;top:100%;background:#fff;border:1px solid var(--line);border-radius:8px;box-shadow:0 4px 14px #0002;max-height:200px;overflow:auto;z-index:3}
.rq-sug button{display:block;width:100%;text-align:left;border:0;background:#fff;padding:9px 12px;cursor:pointer;font:inherit}.rq-sug button:hover{background:#eef0f6}
.rq-sug small{color:var(--muted)}
.rq-tpl{display:grid;grid-template-columns:repeat(auto-fill,minmax(200px,1fr));gap:8px}
.rq-tpl label{border:2px solid var(--line);border-radius:10px;padding:10px;cursor:pointer;display:flex;flex-direction:column;gap:2px}
.rq-tpl label:has(input:checked){border-color:var(--navy);background:#f3f4f8}.rq-tpl input{accent-color:var(--red)}.rq-tpl small{color:var(--muted)}
.rq-save{position:sticky;bottom:0;background:#fff;border-top:1px solid var(--line);padding:10px 0;display:flex;gap:8px;align-items:center;flex-wrap:wrap;z-index:2}
@media(max-width:640px){.rq-g{grid-template-columns:1fr}.rq-ans{grid-template-columns:1fr}.rq-ans dd{margin-bottom:6px}}`;
  document.head.appendChild(css);

  const st = { tab: null };

  // ---------- Requests page ----------
  async function vHome() {
    const { main, I } = C();
    const d = await C().get('/requests/home');
    const tabs = [['todo', 'Waiting on me', d.todo.length], ['mine', 'My requests', 0], ['start', 'Start a request', 0]];
    if (d.manage.length || d.canBuild) tabs.push(['manage', 'Forms', 0]);
    if (!st.tab || !tabs.some(t => t[0] === st.tab)) st.tab = d.todo.length ? 'todo' : 'start';
    const row = (href, title, sub, right) => `<a class="rq-row" href="${href}"><span><b>${esc(title)}</b><small>${sub}</small></span><span>${right}</span></a>`;
    const body = {
      todo: () => (d.todo.length ? `<div class="rq-list">${d.todo.map(x => row(`#/requests/${x.id}`, x.title, `${esc(x.form)} from ${esc(x.from_name || 'someone')} · ${esc(x.label)}${x.due_on ? ` · due ${fd(x.due_on)}` : ''}`,
        pill(x.type === 'approval' ? ['Approve or turn down', 'rq-open'] : ['To do', 'rq-open']))).join('')}</div>` : '<p class="muted">Nothing is waiting on you.</p>'),
      mine: () => (d.mine.length ? `<div class="rq-list">${d.mine.map(x => row(`#/requests/${x.id}`, x.title, `${esc(x.form)} · sent ${fd(x.created_at)}${x.status === 'open' && x.waiting_on ? ` · now at: ${esc(x.waiting_on)}` : ''}`, pill(STATUS[x.status]))).join('')}</div>`
        : '<p class="muted">You haven\'t sent a request yet.</p>'),
      start: () => (d.forms.length ? `<div class="rq-cards">${d.forms.map(f => `<a class="rq-card" href="#/r/${esc(f.code)}"><b>${esc(f.title)}</b>${f.description ? `<small>${esc(f.description)}</small>` : ''}</a>`).join('')}</div>`
        : '<p class="muted">No request forms are open right now. If someone sent you a link, open it to start.</p>'),
      manage: () => `${d.canBuild ? '<p><a class="btn red sm" href="#/forms">Build or change forms</a></p>' : ''}
        ${d.manage.length ? `<div class="rq-list">${d.manage.map(f => row(`#/forms/${f.id}/requests`, f.title, `${f.open} open · ${f.total} total`, pill(FSTATUS[f.status]))).join('')}</div>` : '<p class="muted">You don\'t manage any forms yet.</p>'}`
    };
    main.innerHTML = `<a class="back" href="#/more">${I.left}Everything Else</a>
      <div class="rq-top"><div><h1>Requests</h1><p class="rq-sub">Ask for something and it goes to the right people. Track where it is, and handle what's waiting on you.</p></div></div>
      <div class="rq-tabs" role="group" aria-label="Show">${tabs.map(([k, l, n]) => `<button data-t="${k}" aria-pressed="${st.tab === k}">${l}${n ? `<span class="rq-n">${n}</span>` : ''}</button>`).join('')}</div>
      <div id="rqBody">${body[st.tab]()}</div>`;
    main.querySelectorAll('[data-t]').forEach(b => b.addEventListener('click', () => { st.tab = b.dataset.t; vHome(); }));
  }

  // ---------- fill in a form ----------
  function question(f, v) {
    const req = f.required ? ' <span class="rq-req" aria-hidden="true">*</span>' : '';
    const id = 'q_' + f.key;
    const help = f.help ? `<small id="${id}h">${esc(f.help)}</small>` : '';
    const aria = `${f.required ? ' required aria-required="true"' : ''}${f.help ? ` aria-describedby="${id}h"` : ''}`;
    if (f.type === 'info') return `<div class="rq-q"><div class="rq-info">${esc(f.label)}</div></div>`;
    if (f.type === 'choice' || f.type === 'checks' || f.type === 'yesno') {
      const opts = f.type === 'yesno' ? ['Yes', 'No'] : f.options;
      const kind = f.type === 'checks' ? 'checkbox' : 'radio';
      return `<fieldset class="rq-q" style="border:0;padding:0;margin:0"><legend class="rq-l" style="font-weight:700;margin-bottom:6px">${esc(f.label)}${req}</legend>${help}
        <div class="rq-opts">${opts.map(o => `<label><input type="${kind}" name="${f.key}" value="${esc(o)}"${kind === 'radio' && f.required ? ' required' : ''}${(Array.isArray(v) ? v.includes(o) : v === o) ? ' checked' : ''}> ${esc(o)}</label>`).join('')}</div></fieldset>`;
    }
    const input = f.type === 'long' ? `<textarea id="${id}" name="${f.key}" maxlength="3000"${aria}>${esc(v || '')}</textarea>`
      : `<input id="${id}" name="${f.key}" type="${f.type === 'number' ? 'number' : f.type === 'date' ? 'date' : 'text'}"${f.type === 'number' ? ' step="any"' : ''} maxlength="200" value="${esc(v || '')}"${aria}>`;
    return `<div class="rq-q"><label class="rq-l" for="${id}">${esc(f.label)}${req}</label>${help}${input}</div>`;
  }
  function readAnswers(form, fields) {
    const a = {};
    for (const f of fields) {
      if (f.type === 'info') continue;
      if (f.type === 'checks') a[f.key] = [...form.querySelectorAll(`input[name="${f.key}"]:checked`)].map(x => x.value);
      else if (f.type === 'choice' || f.type === 'yesno') { const x = form.querySelector(`input[name="${f.key}"]:checked`); a[f.key] = x ? x.value : ''; }
      else a[f.key] = form.elements[f.key] ? form.elements[f.key].value : '';
    }
    return a;
  }
  async function vFill(code) {
    const { main, I } = C();
    let d;
    try { d = await C().get('/requests/f/' + encodeURIComponent(code)); } catch (e) {
      main.innerHTML = `<div class="panel" style="max-width:560px;margin:24px auto;text-align:center"><h1>Form not found</h1><p>${esc(e.message)}</p><a class="btn red" href="#/requests">Go to Requests</a></div>`; return;
    }
    const f = d.form;
    main.innerHTML = `<a class="back" href="#/requests">${I.left}Requests</a>
      ${d.preview ? `<p class="rq-note">${f.status === 'closed' ? 'This form is closed.' : 'Preview: this form is a draft, so it can\'t be sent yet.'} ${d.manager ? `<a href="#/forms/${''}" data-edit>Back to the builder</a>` : ''}</p>` : ''}
      <h1 style="margin-bottom:4px">${esc(f.title)}</h1>${f.description ? `<p class="rq-sub" style="white-space:pre-wrap">${esc(f.description)}</p>` : ''}
      <p class="rq-note">${NOTE}</p>
      <form class="rq-form" id="rqF" novalidate>${f.fields.map(x => question(x)).join('')}
        <p class="err" id="rqErr" role="alert" hidden></p>
        <div><button class="btn red" type="submit"${d.preview ? ' disabled' : ''}>Send request</button></div>
        <p class="muted" style="font-size:.85rem">Fields marked <span class="rq-req">*</span> are required. You can follow your request under Requests, My requests.</p></form>`;
    const ed = main.querySelector('[data-edit]'); if (ed) ed.addEventListener('click', e => { e.preventDefault(); history.back(); });
    const form = document.getElementById('rqF');
    form.addEventListener('submit', async e => {
      e.preventDefault();
      const err = document.getElementById('rqErr'); err.hidden = true;
      const miss = f.fields.find(x => {
        if (!x.required) return false;
        const a = readAnswers(form, [x])[x.key];
        return Array.isArray(a) ? !a.length : !String(a || '').trim();
      });
      if (miss) { err.textContent = `Please answer "${miss.label}".`; err.hidden = false; const el = form.querySelector(`[name="${miss.key}"]`); if (el) el.focus(); return; }
      const btn = form.querySelector('button[type=submit]'); btn.disabled = true;
      try {
        const r = await C().api('POST', '/requests/f/' + encodeURIComponent(code), { answers: readAnswers(form, f.fields) });
        C().toast(r.confirm || 'Request sent. It went to the right people.');
        C().go('#/requests/' + r.id);
      } catch (ex) { C().showErr(err, ex); btn.disabled = false; }
    });
  }

  // ---------- one request ----------
  async function vRequest(id) {
    const { main, I } = C();
    const d = await C().get('/requests/' + id);
    const q = d.request;
    const dot = s => (s.status === 'waiting' ? 'wait' : ['approved', 'done', 'sent'].includes(s.status) ? 'ok' : s.status === 'rejected' ? 'no' : '');
    const done = new Set(d.steps.map(s => s.idx));
    const flow = d.steps.map(s => `<li><span class="rq-dot ${dot(s)}" aria-hidden="true">${s.idx + 1}</span>
        <b>${esc(s.label)}</b> ${pill([STEP[s.status], s.status === 'waiting' ? 'rq-open' : s.status === 'rejected' ? 'rq-no' : s.status === 'skipped' ? 'rq-off' : 'rq-done'])}
        <small>${s.status === 'skipped' ? (s.note ? esc(s.note) : 'Not needed for this request') : `${s.type === 'approval' ? 'Approver' : s.type === 'notify' ? 'Heads-up to' : 'Assigned to'}: ${esc((s.to || []).join(', ') || 'nobody')}`}
        ${s.due_on && s.status === 'waiting' ? ` · due ${fd(s.due_on)}` : ''}${!s.blocking && s.type === 'task' ? ' · runs alongside the next steps' : ''}</small>
        ${s.routed_note ? `<small>${esc(s.routed_note)}</small>` : ''}
        ${s.decided_by && s.status !== 'skipped' ? `<small>${esc(s.decided_by)}, ${ft(s.decided_at)}${s.note ? `: "${esc(s.note)}"` : ''}</small>` : ''}
        ${s.board ? `<small>On the ${s.board.open ? `<a href="#/projects/${s.board.id}?task=${s.board.task}">${esc(s.board.name)}</a>` : esc(s.board.name)} board</small>` : ''}
        ${s.mine ? (s.type === 'approval'
    ? `<div class="rq-act"><label for="rqN${s.id}"><b>Your decision</b> <small style="display:inline">(a note is required to turn it down)</small></label><textarea id="rqN${s.id}" maxlength="1000"></textarea>
            <div class="rq-btns"><button class="btn red sm" data-ok="${s.id}">Approve</button><button class="btn ghost sm" data-no="${s.id}">Turn down</button></div><p class="err" id="rqE${s.id}" role="alert" hidden></p></div>`
    : `<div class="rq-act"><label for="rqN${s.id}"><b>When it's done</b> <small style="display:inline">(optional note for the person who asked)</small></label><textarea id="rqN${s.id}" maxlength="1000"></textarea>
            <div class="rq-btns"><button class="btn red sm" data-done="${s.id}">Mark done</button></div><p class="err" id="rqE${s.id}" role="alert" hidden></p></div>`) : ''}</li>`).join('')
      + (q.status === 'open' ? d.planned.filter(p => !done.has(p.idx)).map(p => `<li><span class="rq-dot" aria-hidden="true">${p.idx + 1}</span><b style="color:#555">${esc(p.label)}</b><small>Later, if needed</small></li>`).join('') : '');
    const tl = d.events.map(v => (v.kind === 'comment'
      ? `<li class="rq-cm"><small><b>${esc(v.who || '')}</b> · ${ft(v.at)}</small><p>${esc(v.body)}</p></li>`
      : `<li>${esc(v.body)}<br><small>${v.who ? esc(v.who) + ' · ' : ''}${ft(v.at)}</small></li>`)).join('');
    main.innerHTML = `<a class="back" href="#/requests">${I.left}Requests</a>
      <div class="rq-top"><div><span class="eyebrow">${esc(q.form)} · Request #${q.id}</span><h1 style="margin:2px 0">${esc(q.title)}</h1>
        <p class="rq-sub">From ${esc(q.from.name || 'a former employee')}${q.from.title ? `, ${esc(q.from.title)}` : ''}${q.from.dept ? ` · ${esc(q.from.dept)}` : ''}${q.from.branch ? ` · ${esc(q.from.branch)}` : ''} · sent ${ft(q.created_at)}</p></div>
        <div>${pill(STATUS[q.status])}</div></div>
      <div class="rq-b" style="margin-top:12px">
        <section class="panel"><h2 style="margin:0 0 8px">Where it is</h2><ol class="rq-flow">${flow}</ol>
          ${d.as === 'submitter' && q.status === 'open' ? '<p><button class="btn ghost sm" id="rqCancel">Cancel my request</button></p>' : ''}</section>
        <section class="panel"><h2 style="margin:0 0 8px">Answers</h2><dl class="rq-ans">${d.answers.map(a => `<dt>${esc(a.label)}</dt><dd>${/^\d{4}-\d{2}-\d{2}$/.test(a.value) ? fd(a.value) : esc(a.value)}</dd>`).join('') || '<dd class="muted">No answers</dd>'}</dl></section>
        <section class="panel"><h2 style="margin:0 0 8px">History and comments</h2><ul class="rq-tl">${tl}</ul>
          <form id="rqC" style="display:flex;flex-direction:column;gap:6px;margin-top:10px"><label for="rqCb"><b>Add a comment</b></label>
          <textarea id="rqCb" class="input" maxlength="1500" required style="min-height:70px"></textarea><p class="muted" style="font-size:.8rem;margin:0">${NOTE}</p>
          <p class="err" id="rqCe" role="alert" hidden></p><div><button class="btn sm">Comment</button></div></form></section>
      </div>`;
    const act = async (sid, path, body) => {
      const err = document.getElementById('rqE' + sid); err.hidden = true;
      try { await C().api('POST', `/requests/${q.id}/steps/${sid}/${path}`, body); C().toast('Saved.'); vRequest(id); } catch (e) { C().showErr(err, e); }
    };
    const note = sid => document.getElementById('rqN' + sid).value;
    main.querySelectorAll('[data-ok]').forEach(b => b.addEventListener('click', () => act(b.dataset.ok, 'decide', { decision: 'approve', note: note(b.dataset.ok) })));
    main.querySelectorAll('[data-no]').forEach(b => b.addEventListener('click', () => act(b.dataset.no, 'decide', { decision: 'reject', note: note(b.dataset.no) })));
    main.querySelectorAll('[data-done]').forEach(b => b.addEventListener('click', () => act(b.dataset.done, 'done', { note: note(b.dataset.done) })));
    const cx = document.getElementById('rqCancel');
    if (cx) cx.addEventListener('click', async () => {
      if (!(await C().ask('Cancel this request? The people working on it will be told.', { yes: 'Cancel request' }))) return;
      try { await C().api('POST', `/requests/${q.id}/cancel`); vRequest(id); } catch (e) { C().toast(e.message); }
    });
    document.getElementById('rqC').addEventListener('submit', async e => {
      e.preventDefault();
      const err = document.getElementById('rqCe'); err.hidden = true;
      try { await C().api('POST', `/requests/${q.id}/comments`, { body: document.getElementById('rqCb').value }); vRequest(id); } catch (ex) { C().showErr(err, ex); }
    });
  }

  // ---------- form builder: list ----------
  async function vForms() {
    const { main, I } = C();
    const d = await C().get('/requests/forms');
    const card = f => `<a class="rq-row" href="#/forms/${f.id}"><span><b>${esc(f.title)}</b><small>${f.mine ? '' : `Managed by ${esc(f.managers || 'nobody')} · `}${f.open} open · ${f.total} total${f.listed ? '' : ' · link only'}</small></span><span>${pill(FSTATUS[f.status])}</span></a>`;
    main.innerHTML = `<a class="back" href="#/requests">${I.left}Requests</a>
      <div class="rq-top"><div><h1>Request Forms</h1><p class="rq-sub">Build a form, set who each request goes to, and share its link. Anyone at CNB can fill it in, even people who aren't on your boards.</p></div>
      ${d.canBuild ? '<button class="btn red" id="rqNew">New form</button>' : ''}</div>
      <div id="rqNewBox"></div>
      <h2>${d.admin ? 'All forms' : 'My forms'}</h2>
      ${d.forms.length ? `<div class="rq-list">${d.forms.map(card).join('')}</div>` : '<p class="muted">No forms yet. Start one with New form.</p>'}
      ${d.admin ? '<p class="muted" style="margin-top:16px">People who can start project boards can also build forms. Change that on <a href="#/admin/projects">Project Boards Access</a>.</p>' : ''}`;
    const nb = document.getElementById('rqNew');
    if (nb) nb.addEventListener('click', () => {
      const box = document.getElementById('rqNewBox');
      box.innerHTML = `<form class="panel" id="rqNF" style="margin:12px 0;gap:10px"><h2 style="margin:0">New form</h2>
        <label for="rqNT"><b>Form name</b></label><input class="input" id="rqNT" name="title" maxlength="90" required placeholder="For example: Marketing request">
        <b>Start from</b><div class="rq-tpl">${d.templates.map((t, i) => `<label><span><input type="radio" name="template" value="${t.key}"${i === 0 ? ' checked' : ''}> <b>${esc(t.label)}</b></span><small>${esc(t.blurb)}</small></label>`).join('')}</div>
        <p class="err" id="rqNE" role="alert" hidden></p><div style="display:flex;gap:8px"><button class="btn red">Create</button><button class="btn ghost" type="button" id="rqNX">Cancel</button></div></form>`;
      document.getElementById('rqNT').focus();
      document.getElementById('rqNX').addEventListener('click', () => { box.innerHTML = ''; });
      document.getElementById('rqNF').addEventListener('submit', async e => {
        e.preventDefault();
        try { const r = await C().api('POST', '/requests/forms', C().formData(e.target)); C().go('#/forms/' + r.id); } catch (ex) { C().showErr(document.getElementById('rqNE'), ex); }
      });
    });
  }

  // ---------- form builder: one form ----------
  const B = { d: null, f: null, dirty: false };
  function personFinder(el, onPick) {
    const inp = el.querySelector('input'); const sug = el.querySelector('.rq-sug');
    let t;
    inp.addEventListener('input', () => {
      clearTimeout(t);
      t = setTimeout(async () => {
        const v = inp.value.trim(); if (v.length < 2) { sug.hidden = true; return; }
        const r = await C().get('/requests/people?q=' + encodeURIComponent(v)).catch(() => ({ people: [] }));
        sug.innerHTML = r.people.map(p => `<button type="button" data-p="${p.id}" data-n="${esc(p.name)}">${esc(p.name)} <small>${esc([p.dept, p.branch, p.market].filter(Boolean).join(' · '))}</small></button>`).join('') || '<p class="muted" style="padding:8px 12px;margin:0">Nobody found</p>';
        sug.hidden = false;
        sug.querySelectorAll('[data-p]').forEach(b => b.addEventListener('click', () => { sug.hidden = true; inp.value = ''; onPick({ id: Number(b.dataset.p), name: b.dataset.n }); }));
      }, 220);
    });
  }
  const personName = id => { const p = (B.d.people || []).find(x => x.id === id); return p ? p.name + (p.active === false ? ' (has left)' : '') : 'Pick a person'; };

  function fieldEditor(f, i, n) {
    const T = B.d.fieldTypes;
    return `<div class="rq-ed" data-fi="${i}"><div class="rq-edh"><b>Question ${i + 1}</b><span class="rq-tools">
        <button type="button" data-fa="up" ${i === 0 ? 'disabled' : ''} aria-label="Move question ${i + 1} up">↑</button><button type="button" data-fa="down" ${i === n - 1 ? 'disabled' : ''} aria-label="Move question ${i + 1} down">↓</button>
        <button type="button" data-fa="del" class="rq-del">Remove</button></span></div>
      <div class="rq-g"><span>Type</span><select data-ff="type" aria-label="Question ${i + 1} type">${Object.entries(T).map(([k, l]) => `<option value="${k}"${f.type === k ? ' selected' : ''}>${l}</option>`).join('')}</select>
        <span>${f.type === 'info' ? 'Text to show' : 'Question'}</span>${f.type === 'info' ? `<textarea data-ff="label" maxlength="600" aria-label="Text to show">${esc(f.label)}</textarea>` : `<input data-ff="label" maxlength="160" value="${esc(f.label)}" aria-label="Question ${i + 1}">`}
        ${f.type !== 'info' ? `<span>Help text</span><input data-ff="help" maxlength="200" value="${esc(f.help || '')}" placeholder="Optional" aria-label="Help text">
        <span></span><label><input type="checkbox" data-ff="required"${f.required ? ' checked' : ''}> Required</label>` : ''}
        ${f.type === 'choice' || f.type === 'checks' ? `<span>Choices</span><textarea data-ff="options" aria-label="Choices, one per line" placeholder="One per line">${esc((f.options || []).join('\n'))}</textarea>` : ''}</div></div>`;
  }

  function stepEditor(s, i, n) {
    const d = B.d; const qs = B.f.fields.filter(x => x.type !== 'info');
    const board = d.boards.find(b => b.id === s.board_id);
    const when = s.when || null;
    const wf = when ? qs.find(x => x.key === when.field) : null;
    const valInput = !when ? '' : when.op === 'answered' ? ''
      : wf && (wf.type === 'choice' || wf.type === 'checks' || wf.type === 'yesno')
        ? `<select data-sf="when.value" aria-label="Answer">${(wf.type === 'yesno' ? ['Yes', 'No'] : wf.options).map(o => `<option${o === when.value ? ' selected' : ''}>${esc(o)}</option>`).join('')}</select>`
        : `<input data-sf="when.value" value="${esc(when.value || '')}" aria-label="Answer" ${when.op === 'over' || when.op === 'under' ? 'type="number" step="any"' : ''}>`;
    return `<div class="rq-ed" data-si="${i}"><div class="rq-edh"><b>Step ${i + 1}</b><span class="rq-tools">
        <button type="button" data-sa="up" ${i === 0 ? 'disabled' : ''} aria-label="Move step ${i + 1} up">↑</button><button type="button" data-sa="down" ${i === n - 1 ? 'disabled' : ''} aria-label="Move step ${i + 1} down">↓</button>
        <button type="button" data-sa="del" class="rq-del">Remove</button></span></div>
      <div class="rq-g"><span>Kind</span><select data-sf="type" aria-label="Step ${i + 1} kind">${Object.entries(d.stepTypes).map(([k, l]) => `<option value="${k}"${s.type === k ? ' selected' : ''}>${l}</option>`).join('')}</select>
        <span>Step name</span><input data-sf="label" maxlength="80" value="${esc(s.label)}" aria-label="Step ${i + 1} name">
        <span>Goes to</span><div class="rq-inl"><select data-sf="to.kind" aria-label="Goes to">${Object.entries(d.toKinds).map(([k, l]) => `<option value="${k}"${s.to.kind === k ? ' selected' : ''}>${l}</option>`).join('')}</select>
          ${s.to.kind === 'role' ? `<select data-sf="to.role" aria-label="Role"><option value="">Pick a role</option>${Object.entries(d.roles).map(([k, l]) => `<option value="${k}"${s.to.role === k ? ' selected' : ''}>${l}</option>`).join('')}</select>` : ''}
          ${s.to.kind === 'person' ? `<div class="rq-find" data-pf="${i}"><input placeholder="${esc(s.to.id ? personName(s.to.id) : 'Type a name')}" aria-label="Find a person"><div class="rq-sug" hidden></div></div>` : ''}</div>
        ${s.to.kind === 'person' && s.to.id ? `<span></span><small>Set to <b>${esc(personName(s.to.id))}</b></small>` : ''}
        ${s.type === 'task' ? `<span>Also put on a board</span><div class="rq-inl"><select data-sf="board_id" aria-label="Board"><option value="">No board (the task stays on the request)</option>${d.boards.map(b => `<option value="${b.id}"${s.board_id === b.id ? ' selected' : ''}${!b.canEdit && s.board_id !== b.id ? ' disabled' : ''}>${esc(b.name)}${b.archived ? ' (archived)' : ''}</option>`).join('')}</select>
          ${board ? `<select data-sf="group_id" aria-label="Group"><option value="">First group</option>${board.groups.map(g => `<option value="${g.id}"${s.group_id === g.id ? ' selected' : ''}>${esc(g.name)}</option>`).join('')}</select>` : ''}</div>
          <span>Due</span><div class="rq-inl"><input type="number" min="0" max="365" data-sf="due_days" value="${s.due_days ?? ''}" placeholder="No due date" aria-label="Due in days"><small style="align-self:center">days after it's sent</small></div>
          <span></span><label><input type="checkbox" data-sf="wait"${s.wait !== false ? ' checked' : ''}> Wait for this task before the next step</label>` : ''}
        <span>Only when</span><div class="rq-inl"><select data-sf="when.field" aria-label="Only when this question"><option value="">Always</option>${qs.map(x => `<option value="${x.key}"${when && when.field === x.key ? ' selected' : ''}>${esc(x.label.slice(0, 60))}</option>`).join('')}</select>
          ${when ? `<select data-sf="when.op" aria-label="Condition">${Object.entries(d.ops).map(([k, l]) => `<option value="${k}"${when.op === k ? ' selected' : ''}>${l}</option>`).join('')}</select>${valInput}` : ''}</div>
      </div></div>`;
  }

  function paintBuilder() {
    const { main, I } = C();
    const d = B.d; const f = B.f;
    const url = linkFor(f.code);
    main.innerHTML = `<a class="back" href="#/forms">${I.left}Request Forms</a>
      <div class="rq-top"><div><span class="eyebrow">Form builder</span><h1 style="margin:2px 0">${esc(f.title)}</h1>
        <p class="rq-sub">${pill(FSTATUS[f.status])} · ${d.counts.open} open · ${d.counts.total} total · <a href="#/forms/${f.id}/requests">See requests</a></p></div>
        <div style="display:flex;gap:8px;flex-wrap:wrap">${d.manager ? `${f.status !== 'live' ? '<button class="btn red" data-st="live">Make it live</button>' : '<button class="btn ghost" data-st="closed">Close the form</button>'}
          ${f.status === 'closed' ? '<button class="btn ghost" data-st="draft">Back to draft</button>' : ''}` : ''}
          <button class="btn ghost" id="rqCopy">Copy</button>${d.manager && !d.counts.total ? '<button class="btn ghost" id="rqDel">Delete</button>' : ''}</div></div>
      ${!d.manager ? `<p class="rq-note">You can see this form as an Administrator. To change it or see its requests, <button class="btn sm ghost" id="rqMe">add yourself as a manager</button> (this is logged).</p>` : ''}
      <section class="panel" style="gap:8px"><h2 style="margin:0">Ready link</h2>
        <div class="rq-link"><code id="rqUrl">${esc(url)}</code><button class="btn sm" id="rqCp">Copy link</button><a class="btn sm ghost" href="#/r/${esc(f.code)}">Open it</a></div>
        <small class="muted">${f.status === 'live' ? 'Anyone at CNB with a Community Connection sign-in can use this link.' : 'The link works once the form is live. Until then only managers can open it to preview.'}</small></section>
      <fieldset ${d.manager ? '' : 'disabled'} style="border:0;padding:0;margin:0;display:flex;flex-direction:column;gap:14px;margin-top:14px">
      <section class="panel" style="gap:10px"><h2 style="margin:0">About the form</h2><div class="rq-g">
        <span>Form name</span><input id="bT" maxlength="90" value="${esc(f.title)}">
        <span>Description</span><textarea id="bD" maxlength="800" placeholder="What this form is for (shown at the top)">${esc(f.description)}</textarea>
        <span>After sending</span><input id="bC" maxlength="400" value="${esc(f.confirm)}" placeholder="Request sent. It went to the right people.">
        <span></span><label><input type="checkbox" id="bL"${f.listed ? ' checked' : ''}> List it on the Requests page (otherwise link only)</label></div></section>
      <section class="panel" style="gap:10px"><h2 style="margin:0">Questions</h2>
        <p class="rq-note" style="margin:0">Forms can't ask for Social Security, account or card numbers, dates of birth, IDs or passwords, and answers that look like one are refused.</p>
        ${f.fields.map((x, i) => fieldEditor(x, i, f.fields.length)).join('')}
        <div><button class="btn sm ghost" type="button" id="bAddQ">Add a question</button></div></section>
      <section class="panel" style="gap:10px"><h2 style="margin:0">Workflow</h2>
        <p class="muted" style="margin:0">Steps run in order. An approval waits for one person to approve; a turn-down ends the request. If the manager isn't on file or the person has left, the step goes to this form's managers. Nobody approves their own request.</p>
        ${f.steps.map((s, i) => stepEditor(s, i, f.steps.length)).join('')}
        <div><button class="btn sm ghost" type="button" id="bAddS">Add a step</button></div></section>
      <section class="panel" style="gap:10px"><h2 style="margin:0">Managers</h2>
        <p class="muted" style="margin:0">Managers change this form and see every request sent through it. They're in the annual access review.</p>
        <div class="rq-list">${d.managers.map(m => `<div class="rq-row"><span><b>${esc(m.name)}</b>${m.active ? '' : '<small>Has left</small>'}</span>${d.managers.length > 1 ? `<button class="btn sm ghost" type="button" data-rm="${m.id}">Remove</button>` : ''}</div>`).join('')}</div>
        <div class="rq-find" id="bMgr"><input placeholder="Add a manager: type a name" aria-label="Add a manager"><div class="rq-sug" hidden></div></div></section>
      </fieldset>
      ${d.manager ? `<div class="rq-save"><button class="btn red" id="bSave">Save</button><span class="muted" id="bDirty"></span><p class="err" id="bErr" role="alert" hidden style="margin:0"></p></div>` : ''}`;
    wireBuilder();
  }

  function setPath(o, p, v) { const k = p.split('.'); let x = o; while (k.length > 1) { const h = k.shift(); x[h] = x[h] || {}; x = x[h]; } x[k[0]] = v; }
  const mark = () => { B.dirty = true; const el = document.getElementById('bDirty'); if (el) el.textContent = 'Unsaved changes'; };

  function wireBuilder() {
    const { main } = C(); const f = B.f; const d = B.d;
    const keep = () => { f.title = document.getElementById('bT').value; f.description = document.getElementById('bD').value; f.confirm = document.getElementById('bC').value; f.listed = document.getElementById('bL').checked; };
    ['bT', 'bD', 'bC', 'bL'].forEach(id => document.getElementById(id).addEventListener('input', mark));
    document.getElementById('bL').addEventListener('change', mark);
    main.querySelectorAll('[data-fi]').forEach(el => {
      const i = Number(el.dataset.fi); const x = f.fields[i];
      el.querySelectorAll('[data-ff]').forEach(inp => inp.addEventListener(inp.tagName === 'SELECT' || inp.type === 'checkbox' ? 'change' : 'input', () => {
        const k = inp.dataset.ff;
        x[k] = inp.type === 'checkbox' ? inp.checked : k === 'options' ? inp.value.split('\n') : inp.value;
        mark();
        if (k === 'type') { keep(); if ((x.type === 'choice' || x.type === 'checks') && (!x.options || x.options.filter(Boolean).length < 2)) x.options = ['Choice 1', 'Choice 2']; paintBuilder(); }
      }));
      el.querySelectorAll('[data-fa]').forEach(b => b.addEventListener('click', () => {
        keep();
        const a = b.dataset.fa;
        if (a === 'del') f.fields.splice(i, 1);
        else { const j = a === 'up' ? i - 1 : i + 1; [f.fields[i], f.fields[j]] = [f.fields[j], f.fields[i]]; }
        mark(); paintBuilder();
      }));
    });
    main.querySelectorAll('[data-si]').forEach(el => {
      const i = Number(el.dataset.si); const s = f.steps[i];
      el.querySelectorAll('[data-sf]').forEach(inp => inp.addEventListener(inp.tagName === 'SELECT' || inp.type === 'checkbox' ? 'change' : 'input', () => {
        const k = inp.dataset.sf; let v = inp.type === 'checkbox' ? inp.checked : inp.value;
        if (k === 'board_id' || k === 'group_id') v = v ? Number(v) : null;
        if (k === 'due_days') v = v === '' ? null : Number(v);
        if (k === 'when.field') { s.when = v ? { field: v, op: 'is', value: '' } : null; }
        else if (k === 'to.kind') s.to = { kind: v };
        else setPath(s, k, v);
        if (k === 'board_id') s.group_id = null;
        if (k === 'type' && v !== 'task') { s.board_id = null; s.group_id = null; s.due_days = null; }
        if (k === 'type' && v === 'notify') s.wait = false;
        if (k === 'type' && v !== 'notify' && s.wait === false) s.wait = true;
        mark();
        if (inp.tagName === 'SELECT') {
          keep();
          // A pick list for the answer: start on its first choice.
          if (k === 'when.field' || k === 'when.op') { const q = f.fields.find(x => s.when && x.key === s.when.field); if (s.when && q && ['choice', 'checks', 'yesno'].includes(q.type) && !s.when.value) s.when.value = q.type === 'yesno' ? 'Yes' : q.options[0]; }
          paintBuilder();
        }
      }));
      el.querySelectorAll('[data-sa]').forEach(b => b.addEventListener('click', () => {
        keep();
        const a = b.dataset.sa;
        if (a === 'del') f.steps.splice(i, 1);
        else { const j = a === 'up' ? i - 1 : i + 1; [f.steps[i], f.steps[j]] = [f.steps[j], f.steps[i]]; }
        mark(); paintBuilder();
      }));
      const pf = el.querySelector('[data-pf]');
      if (pf) personFinder(pf, p => { keep(); s.to = { kind: 'person', id: p.id }; d.people = (d.people || []).filter(x => x.id !== p.id).concat([{ id: p.id, name: p.name, active: true }]); mark(); paintBuilder(); });
    });
    document.getElementById('bAddQ').addEventListener('click', () => { keep(); f.fields.push({ type: 'short', label: 'New question', required: false, options: [], help: '' }); mark(); paintBuilder(); });
    document.getElementById('bAddS').addEventListener('click', () => { keep(); f.steps.push({ type: 'task', label: 'New step', to: { kind: 'managers' }, wait: true, when: null }); mark(); paintBuilder(); });
    document.getElementById('rqCp').addEventListener('click', () => {
      const url = linkFor(f.code);
      (navigator.clipboard ? navigator.clipboard.writeText(url) : Promise.reject()).then(() => C().toast('Link copied.'), () => C().toast(url));
    });
    document.getElementById('rqCopy').addEventListener('click', async () => {
      try { const r = await C().api('POST', `/requests/forms/${f.id}/copy`); C().toast('Copied. This is the new form.'); C().go('#/forms/' + r.id); } catch (e) { C().toast(e.message); }
    });
    const del = document.getElementById('rqDel');
    if (del) del.addEventListener('click', async () => {
      if (!(await C().ask('Delete this form? Nobody has used it yet, so nothing else is lost.', { yes: 'Delete form' }))) return;
      try { await C().api('DELETE', `/requests/forms/${f.id}`); C().go('#/forms'); } catch (e) { C().toast(e.message); }
    });
    const me = document.getElementById('rqMe');
    if (me) me.addEventListener('click', async () => { try { await C().api('POST', `/requests/forms/${f.id}/managers`, { employee_id: C().S.me.id }); vBuilder(f.id); } catch (e) { C().toast(e.message); } });
    main.querySelectorAll('[data-st]').forEach(b => b.addEventListener('click', async () => {
      try {
        if (B.dirty) await save(true);
        await C().api('POST', `/requests/forms/${f.id}/status`, { status: b.dataset.st });
        C().toast(b.dataset.st === 'live' ? 'Live. Share the link.' : b.dataset.st === 'closed' ? 'Closed. Requests already sent keep going.' : 'Back to draft.');
        vBuilder(f.id);
      } catch (e) { const el = document.getElementById('bErr'); if (el) C().showErr(el, e); else C().toast(e.message); }
    }));
    main.querySelectorAll('[data-rm]').forEach(b => b.addEventListener('click', async () => {
      try { await C().api('DELETE', `/requests/forms/${f.id}/managers/${b.dataset.rm}`); vBuilder(f.id); } catch (e) { C().toast(e.message); }
    }));
    if (d.manager) personFinder(document.getElementById('bMgr'), async p => {
      try { await C().api('POST', `/requests/forms/${f.id}/managers`, { employee_id: p.id }); C().toast(`${p.name} is now a manager.`); vBuilder(f.id); } catch (e) { C().toast(e.message); }
    });
    const sv = document.getElementById('bSave');
    if (sv) sv.addEventListener('click', () => save(false));
    async function save(quiet) {
      keep();
      const err = document.getElementById('bErr'); err.hidden = true;
      try {
        await C().api('PUT', `/requests/forms/${f.id}`, { title: f.title, description: f.description, confirm: f.confirm, listed: f.listed, fields: f.fields, steps: f.steps });
        B.dirty = false;
        if (!quiet) { C().toast('Saved.'); vBuilder(f.id); }
      } catch (e) { C().showErr(err, e); throw e; }
    }
  }

  async function vBuilder(id) {
    const d = await C().get('/requests/forms/' + id);
    B.d = d; B.f = JSON.parse(JSON.stringify(d.form)); B.dirty = false;
    paintBuilder();
  }

  async function vFormRequests(id) {
    const { main, I } = C();
    const d = await C().get(`/requests/forms/${id}/requests`);
    main.innerHTML = `<a class="back" href="#/forms/${id}">${I.left}Form builder</a>
      <div class="rq-top"><div><span class="eyebrow">Requests</span><h1 style="margin:2px 0">${esc(d.form.title)}</h1></div>
      <button class="btn ghost" id="rqCsv">Download CSV</button></div>
      ${d.requests.length ? `<div class="rq-list" style="margin-top:12px">${d.requests.map(x => `<a class="rq-row" href="#/requests/${x.id}"><span><b>#${x.id} ${esc(x.title)}</b>
        <small>${esc(x.from_name || 'Former employee')} · sent ${fd(x.created_at)}${x.status === 'open' && x.waiting_on ? ` · now at: ${esc(x.waiting_on)}` : ''}</small></span>${pill(STATUS[x.status])}</a>`).join('')}</div>`
    : '<p class="muted">No requests yet.</p>'}`;
    document.getElementById('rqCsv').addEventListener('click', () => C().download(`/requests/forms/${id}/export.csv`, `${d.form.title}.csv`));
  }

  // Home: a card when something is waiting on you.
  async function home() {
    const d = await C().get('/requests/waiting');
    if (!d.waiting) return '';
    return `<div class="panel" style="gap:6px"><span class="eyebrow">Requests</span><h2 style="margin:0">${d.waiting} ${d.waiting === 1 ? 'request is' : 'requests are'} waiting on you</h2>
      <div><a class="btn sm red" href="#/requests">Open Requests</a></div></div>`;
  }

  window.CC_MODS.push({
    name: 'requests',
    routes: [[/^#\/requests$/, vHome], [/^#\/requests\/(\d+)$/, vRequest], [/^#\/r\/([a-z0-9]+)$/i, vFill],
      [/^#\/forms$/, vForms], [/^#\/forms\/(\d+)$/, vBuilder], [/^#\/forms\/(\d+)\/requests$/, vFormRequests]],
    tools: () => (C().can('requests.build') && C().hasAdmin() ? [['requests.build', '#/forms', 'list', 'Request Forms', 0, 'Build forms with a ready link that route requests to the right people']] : []),
    home
  });
})();
