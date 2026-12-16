/* CNB policies: hidden sources for Ledger (Eddie, Dec 16 2026). HR policies first, then the bank's full 2026 set.
   #/admin/policies        Administrators only: add policies (PDF or Word .docx), see what Ledger reads, switch Ledger use on/off.
   #/admin/policies/<id>   Administrators only: one policy, its sections, every version; replace with a new version
                           and its effective date; download; put an older version back.
   Employees never see these files or pages. Ledger answers their questions from the current versions and its
   "Source" link names the policy, section and effective date (no link to the file).
   PDFs are read in this browser with pdf.js (served from our own server, nothing goes to an outside service);
   Word files are read on the server. */
(function () {
  const C = () => window.CC;
  const ACCEPT = '.pdf,.docx,.doc,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document,application/msword';
  const nf = n => Number(n || 0).toLocaleString('en-US');
  const AUD = { all: 'Everyone', officers: 'Officers and executives', executives: 'Executives only', admins: 'Administrators only' };
  const audSelect = (v, name) => `<select class="input" name="${name || 'audience'}">${Object.entries(AUD).map(([k, l]) => `<option value="${k}" ${k === v ? 'selected' : ''}>${l}</option>`).join('')}</select>`;
  const dd = d => (d ? C().fmtDate(String(d).slice(0, 10), { month: 'short', day: 'numeric', year: 'numeric' }) : '');

  let pdfjs = null;
  async function loadPdfJs() {
    if (pdfjs) return pdfjs;
    pdfjs = await import('/vendor/pdfjs/pdf.min.mjs');
    pdfjs.GlobalWorkerOptions.workerSrc = '/vendor/pdfjs/pdf.worker.min.mjs';
    return pdfjs;
  }
  // A page's words in reading order, one line per printed line, a blank line between paragraphs.
  function pageText(items) {
    let out = '', prev = null;
    for (const t of items) {
      const s = t.str || '';
      if (!s.trim()) { if (t.hasEOL && prev && !out.endsWith('\n')) out += '\n'; continue; }
      const x = t.transform[4], y = t.transform[5], h = Math.abs(t.transform[3]) || t.height || 10;
      if (prev) {
        const dy = Math.abs(y - prev.y), gap = x - prev.xEnd;
        if (dy > Math.max(h, prev.h) * 1.9) out = out.replace(/\n*$/, '\n\n');
        else if (dy > Math.min(h, prev.h) * 0.5) { if (!out.endsWith('\n')) out += '\n'; }
        else if ((gap > h * 0.12 || gap < -h) && !/\s$/.test(out) && !/^\s/.test(s)) out += ' ';
      }
      out += s; if (t.hasEOL) out += '\n';
      prev = { y, h, xEnd: x + (t.width || 0) };
    }
    return out.replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
  }
  const b64 = file => new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(String(r.result).split(',')[1] || ''); r.onerror = () => rej(new Error('Could not read the file.')); r.readAsDataURL(file); });
  // { file_name, data, pages? } ready for the server. PDFs: words read here, page by page.
  async function readFile(file, onStep) {
    if (file.size > 15 * 1024 * 1024) throw new Error(`${file.name} is too large (15 MB at most).`);
    const head = new Uint8Array(await file.slice(0, 5).arrayBuffer());
    const isPdf = String.fromCharCode(...head) === '%PDF-';
    const body = { file_name: file.name, data: await b64(file) };
    if (isPdf) {
      const lib = await loadPdfJs();
      const task = lib.getDocument({ data: new Uint8Array(await file.arrayBuffer()), wasmUrl: '/vendor/pdfjs/wasm/', standardFontDataUrl: '/vendor/pdfjs/standard_fonts/', isEvalSupported: false });
      try {
        const doc = await task.promise;
        body.pages = [];
        for (let n = 1; n <= doc.numPages; n++) {
          if (onStep) onStep(`Reading page ${n} of ${doc.numPages}…`);
          const page = await doc.getPage(n);
          body.pages.push(pageText((await page.getTextContent()).items));
          page.cleanup();
        }
      } catch (e) { throw new Error(`${file.name} couldn't be opened: ${e.message}`); } finally { task.destroy(); }
    }
    return body;
  }

  function sectionsHtml(list, full) {
    const { esc } = C();
    return `<ol class="pol-secs">${list.map(s => `<li>${full ? `<details><summary><b>${esc(s.heading)}</b> <small class="muted">${s.page ? `page ${s.page} · ` : ''}${nf(s.words)} words</small></summary><p class="pol-body">${esc(s.body)}</p></details>`
      : `<b>${esc(s.heading)}</b> <small class="muted">${s.page ? `page ${s.page} · ` : ''}${nf(s.words)} words</small>${s.start ? `<br><small class="muted">${esc(s.start)}…</small>` : ''}`}</li>`).join('')}</ol>`;
  }
  const checkSummary = (c) => `${nf(c.sections.length)} sections, ${nf(c.words)} words${c.page_count ? `, ${c.page_count} pages` : ''}`
    + (c.blank_pages && c.blank_pages.length ? `. <b>Little or no readable text on page${c.blank_pages.length === 1 ? '' : 's'} ${c.blank_pages.join(', ')}</b> (likely a picture; Ledger won't know what's there)` : '');

  // ---------- the list ----------
  async function vList() {
    const { get, api, esc, band, main, I, toast, showErr } = C();
    let d;
    try { d = await get('/admin/policies'); } catch (e) { main.innerHTML = band('<h1>Policies</h1>') + `<div class="empty">${esc(e.message)}</div>`; return; }
    main.innerHTML = `<a class="back" href="#/admin/601">${I.left}The 601</a>`
      + band(`<h1>Policies</h1><p>All CNB policies, HR and bank, in one place. They are hidden sources for Ledger: employees can ask Ledger about them, but only Administrators can see or open the files.</p>
        <div class="xstrip"><div><b>${d.policies.filter(p => p.active && p.version_id).length}</b><small>policies Ledger uses</small></div><div><b>${nf(d.policies.reduce((a, p) => a + (p.active ? p.section_count || 0 : 0), 0))}</b><small>sections Ledger can cite</small></div><div><b>${nf(d.answers30)}</b><small>answers from policies, last 30 days</small></div></div>`)
      + `<div class="note" style="max-width:980px"><b>How this works.</b> Ledger answers from the current version of each policy below, for the people each policy is open to, and cites the policy and section in the answer's Source link. For each question it reads only the sections that best match. It sticks to what the policy says, gives no legal advice, and sends people to Human Resources (HR topics) or their supervisor and Compliance (everything else). There is no employee page for these files and no download link outside this page.</div>
        <div class="panel" style="max-width:980px">
          <label class="toggle"><input type="checkbox" id="polOn" ${d.inLedger ? 'checked' : ''}><span class="sw"></span><span><b>Ledger answers from these policies</b><br><small class="muted">Turn off to stop every policy answer at once. The files stay here.</small></span></label>
        </div>
        <div class="panel" style="max-width:980px"><h2>Add Policies</h2>
          <p class="muted" style="margin-top:0">Pick one or more PDF or Word (.docx) files, even a whole folder's worth. You'll check the names and effective dates before Ledger uses anything. A file whose name matches a policy already here is added as its new version. Copies like "Policy (1).pdf" next to "Policy.pdf" are skipped. Old Word files (.doc) need to be saved as .docx or PDF first.</p>
          <label class="btn red" for="polPick">Choose files</label><input id="polPick" type="file" accept="${ACCEPT}" multiple hidden>
          <div class="btnrow" id="polAllRow" hidden style="margin-top:12px"><button class="btn red" type="button" id="polAll">Save all</button><span class="muted" id="polAllNote"></span></div>
          <div id="polChecks"></div><p class="err" id="polErr" hidden></p></div>
        <div class="panel" style="max-width:980px"><h2>Policies</h2>${d.policies.length ? `<div class="xlist">${d.policies.map(p => `<a href="#/admin/policies/${p.id}"><span class="xtx"><b>${esc(p.title)}</b>
            <small>${p.version_id ? `Effective ${dd(p.effective_date)} · ${nf(p.section_count)} sections · ${p.file_type === 'pdf' ? `PDF, ${p.page_count} pages` : 'Word file'} · Uploaded ${dd(p.uploaded_at)}${p.uploaded_by ? ' by ' + esc(p.uploaded_by) : ''}${p.versions > 1 ? ` · ${p.versions} versions` : ''}` : 'No file yet'}</small>
            <span class="cl-pills">${!p.active ? '<span class="pill">Off for Ledger</span>' : d.inLedger ? `<span class="pill ok">Ledger answers: ${esc(AUD[p.audience] || 'Everyone')}</span>` : ''}</span></span>${C().chev()}</a>`).join('')}</div>` : '<p class="muted">No policies yet.</p>'}</div>`;

    document.getElementById('polOn').addEventListener('change', async e => {
      try { await api('PUT', '/admin/policies-settings', { inLedger: e.target.checked }); toast(e.target.checked ? 'Ledger will answer from the policies.' : 'Ledger stopped using the policies.'); } catch (x) { e.target.checked = !e.target.checked; toast(x.message); }
    });
    const err = document.getElementById('polErr');
    const box = document.getElementById('polChecks');
    const allRow = document.getElementById('polAllRow');
    const pending = () => [...box.querySelectorAll('form.pol-form')];
    const refreshAll = () => { const n = pending().length; allRow.hidden = n < 2; document.getElementById('polAllNote').textContent = n ? `${n} files ready to save` : ''; };
    // Saves one checked file: a new policy, or a new version of the one with the same name.
    async function saveCard(card) {
      const form = card.querySelector('form'); if (!form || form.dataset.busy) return true;
      form.dataset.busy = '1';
      const btn = form.querySelector('[type=submit]'); btn.disabled = true; btn.textContent = 'Saving…';
      const title = form.title.value.trim();
      const same = d.policies.find(p => p.title.toLowerCase() === title.toLowerCase());
      try {
        const r = same
          ? await api('POST', `/admin/policies/${same.id}/versions`, { ...card._body, effective_date: form.effective_date.value })
          : await api('POST', '/admin/policies', { ...card._body, title, effective_date: form.effective_date.value, audience: form.audience.value });
        if (!same) d.policies.push({ id: r.id, title });
        card.innerHTML = `<p class="note">${same ? 'New version of' : 'Saved'} <b>${esc(title)}</b>: ${nf(r.sections)} sections. Ledger can use it now.</p>`;
        return true;
      } catch (x) { delete form.dataset.busy; btn.disabled = false; btn.textContent = 'Save'; showErr(form.querySelector('.err'), x); return false; } finally { refreshAll(); }
    }
    document.getElementById('polAll').addEventListener('click', async () => {
      const cards = pending().map(f => f.closest('.pol-check'));
      const missing = cards.filter(c => !c.querySelector('[name=effective_date]').value);
      if (missing.length) { toast(`Add the effective date for ${missing.length} file${missing.length === 1 ? '' : 's'} first.`); missing[0].scrollIntoView({ block: 'center' }); return; }
      let bad = 0;
      for (const c of cards) if (!(await saveCard(c))) bad++;
      toast(bad ? `${bad} file${bad === 1 ? '' : 's'} couldn't be saved. See the red notes.` : 'All saved. Ledger can use them now.');
      if (!bad) vList();
    });
    document.getElementById('polPick').addEventListener('change', async e => {
      const picked = [...e.target.files]; e.target.value = '';
      err.hidden = true;
      // "Policy (1).pdf" next to "Policy.pdf" is the same file twice.
      const dup = /\s*\(\d+\)(\.[a-z]+)$/i;
      const names = new Set(picked.map(f => f.name.toLowerCase()));
      const files = picked.filter(f => !(dup.test(f.name) && names.has(f.name.replace(dup, '$1').toLowerCase())));
      if (files.length < picked.length) toast(`Skipped ${picked.length - files.length} duplicate cop${picked.length - files.length === 1 ? 'y' : 'ies'}.`);
      const seen = new Set();
      for (const f of files) {
        const card = document.createElement('div'); card.className = 'pol-check'; card.innerHTML = `<p class="muted">Reading ${esc(f.name)}…</p>`; box.appendChild(card);
        try {
          const body = await readFile(f, m => { card.querySelector('p').textContent = `${f.name}: ${m}`; });
          const c = await api('POST', '/admin/policies/check', body);
          card._body = body;
          const same = d.policies.find(p => p.title.toLowerCase() === c.title.toLowerCase());
          const twin = seen.has(c.title.toLowerCase()); seen.add(c.title.toLowerCase());
          card.innerHTML = `<form class="pol-form"><p><b>${esc(f.name)}</b><br><small class="muted">${checkSummary(c)}</small></p>
            ${same && same.effective_date ? `<p class="note">"${esc(same.title)}" is already here (effective ${dd(same.effective_date)}). Saving adds this file as its new version.${c.effective_date && c.effective_date <= same.effective_date ? ' <b>This file\'s date isn\'t newer</b>, so skip it if it\'s the same version.' : ''}</p>` : ''}
            ${twin ? '<p class="note warn">Another file you picked has the same name. Rename one or skip it.</p>' : ''}
            <div class="formgrid"><label>Policy name<input class="input" name="title" required maxlength="120" value="${esc(c.title)}"></label>
            <label>Effective date<input class="input" name="effective_date" type="date" required value="${esc(c.effective_date || '')}"></label>
            <label>Ledger answers${audSelect(c.audience)}</label></div>
            ${c.effective_date ? '<small class="muted">Date read from the "Approved by the Board" line. Check it.</small>' : '<small class="muted"><b>No date found in the file.</b> Enter the effective date.</small>'}
            <details><summary>What Ledger will read (${c.sections.length} sections)</summary>${sectionsHtml(c.sections)}</details>
            <div class="btnrow"><button class="btn red" type="submit">Save</button><button class="btn ghost" type="button" data-x>Skip</button></div><p class="err" hidden></p></form>`;
          const form = card.querySelector('form');
          card.querySelector('[data-x]').addEventListener('click', () => { card.remove(); refreshAll(); });
          form.addEventListener('submit', async ev => { ev.preventDefault(); if (await saveCard(card) && !pending().length) vList(); });
        } catch (x) { card.innerHTML = `<p class="err">${esc(f.name)}: ${esc(x.message)}</p>`; }
        refreshAll();
      }
    });
  }

  // ---------- one policy ----------
  async function vOne(id) {
    const { get, api, esc, band, main, I, toast, ask, download, showErr, go } = C();
    let p;
    try { p = await get('/admin/policies/' + id); } catch (e) { main.innerHTML = `<a class="back" href="#/admin/policies">${I.left}Policies</a><div class="empty">${esc(e.message)}</div>`; return; }
    const cur = p.versions.find(v => v.is_current);
    const fileName = (v) => `${p.title} (effective ${v.effective_date})${v.file_type === 'pdf' ? '.pdf' : '.docx'}`;
    main.innerHTML = `<a class="back" href="#/admin/policies">${I.left}Policies</a>`
      + band(`<h1>${esc(p.title)}</h1><p>${cur ? `Effective ${dd(cur.effective_date)} · ${nf(cur.section_count)} sections Ledger can cite` : 'No file yet'}${p.active ? '' : ' · Off for Ledger'}</p>`)
      + `<div class="panel" style="max-width:980px"><div class="btnrow">
          ${cur ? `<button class="btn ghost" id="polDl">${I.download || ''}Download current file</button>` : ''}
          <button class="btn ghost" id="polAct">${p.active ? 'Stop using in Ledger' : 'Use in Ledger again'}</button>
          <button class="btn ghost" id="polRen">Rename</button>
          <label class="pol-aud">Ledger answers ${audSelect(p.audience, 'polAud')}</label>
          <button class="btn ghost" id="polDel">Delete policy</button></div></div>
        <div class="panel" style="max-width:980px"><h2>Replace With a New Version</h2>
          <p class="muted" style="margin-top:0">When HR or the Board approves a new version, upload it here with its effective date. Ledger switches to it right away. The old version stays below for the record.</p>
          <label class="btn red" for="polNew">Choose the new file</label><input id="polNew" type="file" accept="${ACCEPT}" hidden><div id="polNewBox"></div></div>
        <div class="panel" style="max-width:980px"><h2>Versions</h2><div class="tablewrap"><table class="table"><thead><tr><th>Effective</th><th>File</th><th>Uploaded</th><th></th></tr></thead><tbody>
          ${p.versions.map(v => `<tr><td>${dd(v.effective_date)}${v.is_current ? ' <span class="pill ok">Current</span>' : ''}</td><td>${esc(v.file_name)}<br><small class="muted">${nf(v.section_count)} sections, ${nf(v.word_count)} words${v.note ? ' · ' + esc(v.note) : ''}</small></td>
            <td>${dd(v.uploaded_at)}${v.uploaded_by ? '<br><small class="muted">' + esc(v.uploaded_by) + '</small>' : ''}</td>
            <td class="btnrow"><button class="btn sm ghost" data-dl="${v.id}">Download</button>${v.is_current ? '' : `<button class="btn sm ghost" data-cur="${v.id}">Make current</button>`}${p.versions.length > 1 ? `<button class="btn sm ghost" data-delv="${v.id}">Delete</button>` : ''}</td></tr>`).join('')}
        </tbody></table></div></div>
        <div class="panel" style="max-width:980px"><h2>What Ledger Reads</h2><p class="muted" style="margin-top:0">The current version, split into sections. Each answer's Source link names the section it came from. Open a section to see its words.</p>${sectionsHtml(p.sections, true)}</div>`;

    const $ = s => document.querySelector(s);
    if (cur) $('#polDl').addEventListener('click', () => download(`/admin/policies/${p.id}/file`, fileName(cur)));
    main.querySelectorAll('[data-dl]').forEach(b => b.addEventListener('click', () => { const v = p.versions.find(x => String(x.id) === b.dataset.dl); download(`/admin/policies/${p.id}/file?v=${v.id}`, fileName(v)); }));
    main.querySelectorAll('[data-cur]').forEach(b => b.addEventListener('click', async () => {
      if (!await ask('Make this older version the one Ledger uses?', { yes: 'Make current', danger: false })) return;
      try { await api('POST', `/admin/policies/${p.id}/versions/${b.dataset.cur}/current`); toast('Ledger now uses that version.'); vOne(id); } catch (e) { toast(e.message); }
    }));
    main.querySelectorAll('[data-delv]').forEach(b => b.addEventListener('click', async () => {
      if (!await ask('Delete this version for good?', { yes: 'Delete version' })) return;
      try { await api('DELETE', `/admin/policies/${p.id}/versions/${b.dataset.delv}`); toast('Version deleted.'); vOne(id); } catch (e) { toast(e.message); }
    }));
    $('#polAct').addEventListener('click', async () => {
      try { await api('PUT', '/admin/policies/' + p.id, { active: !p.active }); toast(p.active ? 'Ledger stopped using this policy.' : 'Ledger uses this policy again.'); vOne(id); } catch (e) { toast(e.message); }
    });
    main.querySelector('[name=polAud]').addEventListener('change', async e => {
      try { await api('PUT', '/admin/policies/' + p.id, { audience: e.target.value }); toast(`Ledger answers from this policy for: ${AUD[e.target.value]}.`); } catch (x) { toast(x.message); }
    });
    $('#polRen').addEventListener('click', async () => {
      const t = window.prompt('Policy name', p.title);
      if (!t || t.trim() === p.title) return;
      try { await api('PUT', '/admin/policies/' + p.id, { title: t.trim() }); vOne(id); } catch (e) { toast(e.message); }
    });
    $('#polDel').addEventListener('click', async () => {
      if (!await ask(`Delete "${p.title}" and every version of it? Ledger stops using it right away.`, { yes: 'Delete policy' })) return;
      try { await api('DELETE', '/admin/policies/' + p.id); toast('Policy deleted.'); go('#/admin/policies'); } catch (e) { toast(e.message); }
    });
    $('#polNew').addEventListener('change', async e => {
      const f = e.target.files[0]; e.target.value = '';
      if (!f) return;
      const box = $('#polNewBox'); box.innerHTML = `<p class="muted">Reading ${esc(f.name)}…</p>`;
      try {
        const body = await readFile(f, m => { box.innerHTML = `<p class="muted">${esc(f.name)}: ${esc(m)}</p>`; });
        const c = await api('POST', '/admin/policies/check', body);
        box.innerHTML = `<form class="pol-form"><p><b>${esc(f.name)}</b><br><small class="muted">${checkSummary(c)}</small></p>
          <div class="formgrid"><label>Effective date<input class="input" name="effective_date" type="date" required value="${esc(c.effective_date || '')}"></label>
          <label>Note (optional)<input class="input" name="note" maxlength="300" placeholder="What changed"></label></div>
          ${cur && c.effective_date && c.effective_date <= cur.effective_date ? `<p class="note warn">This file's date (${dd(c.effective_date)}) isn't after the current version's (${dd(cur.effective_date)}). Check you picked the new file.</p>` : ''}
          <details><summary>What Ledger will read (${c.sections.length} sections)</summary>${sectionsHtml(c.sections)}</details>
          <div class="btnrow"><button class="btn red" type="submit">Replace</button><button class="btn ghost" type="button" data-x>Cancel</button></div><p class="err" hidden></p></form>`;
        const form = box.querySelector('form');
        box.querySelector('[data-x]').addEventListener('click', () => { box.innerHTML = ''; });
        form.addEventListener('submit', async ev => {
          ev.preventDefault();
          const btn = form.querySelector('[type=submit]'); btn.disabled = true;
          try { await api('POST', `/admin/policies/${p.id}/versions`, { ...body, effective_date: form.effective_date.value, note: form.note.value }); toast('New version saved. Ledger uses it now.'); vOne(id); } catch (x) { btn.disabled = false; showErr(form.querySelector('.err'), x); }
        });
      } catch (x) { box.innerHTML = `<p class="err">${esc(x.message)}</p>`; }
    });
  }

  window.CC_MODS.push({
    name: 'policies',
    routes: [[/^#\/admin\/policies$/, vList], [/^#\/admin\/policies\/(\d+)$/, vOne]],
    tools: () => [['policies.manage', '#/admin/policies', 'lock', 'Policies', 3, 'All CNB policies, HR and bank, in one place. Hidden; Ledger answers from them']]
  });
})();
