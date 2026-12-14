/* Video Library: Beyond the Bank and CNB Videos.
   #/videos                 everyone: the library (collection chips, market filter), newest first
   #/videos/<id>            everyone: the player, captions, transcript, more from the collection
   #/admin/videos           Marketing and Administrators: drafts, waiting for approval, published, disk space
   #/admin/videos/bulk      add several videos at once (a folder): published as each finishes, captions matched by file name
   #/admin/videos/<id|new>  add or edit a video: upload a file (straight to the app's disk) or paste a Vimeo/YouTube link,
                            thumbnail, optional captions, publish (no second approval: only Marketing/admins add videos).
   Home shows a "New Videos" card for 21 days after a video is published. The server enforces every rule. */
(function () {
  const C = () => window.CC;
  const CHUNK = 8 * 1024 * 1024;
  const dur = s => { if (!s && s !== 0) return ''; s = Math.round(s); const h = Math.floor(s / 3600), m = Math.floor(s % 3600 / 60), x = String(s % 60).padStart(2, '0'); return h ? `${h}:${String(m).padStart(2, '0')}:${x}` : `${m}:${x}`; };
  const mb = b => (b >= 1073741824 ? (b / 1073741824).toFixed(1) + ' GB' : b >= 1048576 ? Math.round(b / 1048576) + ' MB' : Math.max(1, Math.round(b / 1024)) + ' KB');
  const when = v => (v.event_date ? C().fmtDate(v.event_date, { month: 'short', day: 'numeric', year: 'numeric' }) : v.published_at ? C().fmtDate(String(v.published_at).slice(0, 10), { month: 'short', day: 'numeric', year: 'numeric' }) : '');
  const PLAY = '<svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true"><path fill="currentColor" d="M8 5.5v13a1 1 0 0 0 1.5.86l10.2-6.5a1 1 0 0 0 0-1.72L9.5 4.64A1 1 0 0 0 8 5.5Z"/></svg>';
  const STATUS = { draft: ['', 'Draft'], pending: ['warn', 'Waiting for approval'], published: ['ok', 'Published'] };

  function card(v, big) {
    const { esc } = C();
    return `<a class="vcard${big ? ' vbig' : ''}" href="#/videos/${v.id}">
      <span class="vthumb">${v.thumb ? `<img src="${esc(v.thumb)}" alt="" loading="lazy">` : '<span class="vnothumb"></span>'}<span class="vplay">${PLAY}</span>${v.duration_sec ? `<span class="vdur">${dur(v.duration_sec)}</span>` : ''}</span>
      <span class="vtxt"><b>${esc(v.title)}</b><small>${esc(v.collection_name)}${when(v) ? ' · ' + esc(when(v)) : ''}${v.market ? ' · ' + esc(v.market) : ''}</small></span></a>`;
  }

  // ---------- library ----------
  const lib = { collection: '', market: '' };
  async function vLibrary() {
    const { get, esc, band, main, S } = C();
    const qs = new URLSearchParams(); if (lib.collection) qs.set('collection', lib.collection); if (lib.market) qs.set('market', lib.market);
    let d;
    try { d = await get('/videos' + (qs.toString() ? '?' + qs : '')); } catch (e) { main.innerHTML = band('<h1>Videos</h1>') + `<div class="empty">${esc(e.message)}</div>`; return; }
    const btb = d.videos.filter(v => v.collection === 'beyond-the-bank');
    const feature = !lib.collection && btb.length ? btb[0] : null;
    const rest = d.videos.filter(v => v !== feature);
    const cur = d.collections.find(c => c.slug === lib.collection);
    main.innerHTML = band(`<h1>Videos</h1><p>${cur ? esc(cur.blurb) : 'Beyond the Bank episodes, event recaps and celebrations from across Community National Bank.'}</p>`)
      + `<div id="vlP" style="display:flex;flex-direction:column;gap:16px">
        <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center">
          <div role="group" aria-label="Collection" style="display:flex;gap:6px;flex-wrap:wrap;flex:1 1 100%">
            <button class="chip" type="button" data-vc="" aria-pressed="${!lib.collection}">All Videos</button>
            ${d.collections.map(c => `<button class="chip" type="button" data-vc="${esc(c.slug)}" aria-pressed="${lib.collection === c.slug}">${esc(c.name)}</button>`).join('')}</div>
          <label class="sr-only" for="vlM">Market</label><select class="input" id="vlM" style="width:auto"><option value="">All of CNB</option>${S.meta.markets.map(m => `<option value="${m.id}" ${String(m.id) === lib.market ? 'selected' : ''}>${esc(m.name)}</option>`).join('')}</select>
          ${d.canManage ? '<a class="btn sm ghost" href="#/admin/videos">Manage videos</a>' : ''}</div>
        ${feature ? `<section class="xsec"><div class="xsh"><h2>Latest Beyond the Bank</h2><a href="#/videos" data-vc="beyond-the-bank">All episodes</a></div>${card(feature, true)}</section>` : ''}
        ${rest.length ? `<section class="xsec">${feature ? '<div class="xsh"><h2>More Videos</h2></div>' : ''}<div class="vgrid">${rest.map(v => card(v)).join('')}</div></section>`
          : feature ? '' : `<div class="empty">No videos here yet.${lib.market ? ' Try All of CNB.' : ''}</div>`}</div>`;
    const P = document.getElementById('vlP');
    P.addEventListener('click', e => { const b = e.target.closest('[data-vc]'); if (!b) return; e.preventDefault(); lib.collection = b.dataset.vc; vLibrary(); });
    P.querySelector('#vlM').addEventListener('change', e => { lib.market = e.target.value; vLibrary(); });
  }

  // ---------- player ----------
  async function vPlayer(id) {
    const { get, api, esc, main, I } = C();
    let d;
    try { d = await get('/videos/' + id); } catch (e) { main.innerHTML = `<a class="back" href="#/videos">${I.left}Videos</a><div class="empty">${esc(e.message)}</div>`; return; }
    const v = d.video;
    const player = v.src
      ? `<video id="vpV" controls playsinline preload="metadata"${v.thumb ? ` poster="${esc(v.thumb)}"` : ''}><source src="${esc(v.src)}" type="video/mp4">${d.tracks.map((t, k) => `<track kind="captions" src="${esc(t.src)}" srclang="${esc(t.lang)}" label="${esc(t.label)}"${k === 0 ? ' default' : ''}>`).join('')}Your browser can't play this video.</video>`
      : v.embed ? `<iframe src="${esc(v.embed)}" title="${esc(v.title)}" allow="autoplay; fullscreen; picture-in-picture" allowfullscreen referrerpolicy="strict-origin-when-cross-origin"></iframe>`
        : '<div class="vnothumb" style="display:grid;place-items:center;color:#fff">This video isn\'t ready yet.</div>';
    main.innerHTML = `<div id="vpP" style="display:flex;flex-direction:column;gap:14px"><a class="back" href="#/videos">${I.left}Videos</a>
      <div class="vplayer">${player}</div>
      <div><span class="pill">${esc(v.collection_name)}</span>${v.status && v.status !== 'published' ? ` <span class="pill ${STATUS[v.status][0]}">${STATUS[v.status][1]}</span>` : ''}
        <h1 style="margin:8px 0 4px">${esc(v.title)}</h1>
        <p class="muted" style="margin:0">${[when(v), v.market || 'All of CNB', v.duration_sec ? dur(v.duration_sec) : ''].filter(Boolean).map(esc).join(' · ')}</p></div>
      ${v.description ? `<p style="margin:0;white-space:pre-line">${esc(v.description)}</p>` : ''}
      ${v.embed ? `<p class="xnote" style="margin:0">Won't play at the bank? This video plays from ${v.kind === 'vimeo' ? 'Vimeo' : 'YouTube'}, which the bank network may block. It plays on your phone's cell data.</p>` : ''}
      ${d.transcript.length ? `<details class="panel vtr"><summary><b>Read the Transcript</b></summary><div>${d.transcript.map(x => `<p><span class="muted">${esc(x.at)}</span> ${esc(x.text)}</p>`).join('')}</div></details>` : ''}
      ${C().can('videos.manage') ? `<div><a class="btn sm ghost" href="#/admin/videos/${v.id}">Edit this video</a></div>` : ''}
      ${d.more.length ? `<section class="xsec"><div class="xsh"><h2>More From ${esc(v.collection_name)}</h2></div><div class="vgrid">${d.more.map(x => card(x)).join('')}</div></section>` : ''}</div>`;
    let counted = false;
    const count = () => { if (counted) return; counted = true; api('POST', `/videos/${v.id}/view`).catch(() => {}); };
    const el = document.getElementById('vpV');
    if (el) el.addEventListener('play', count, { once: true }); else if (v.embed) count();
  }

  // ---------- Home ----------
  async function home() {
    const d = await C().get('/videos/new');
    if (!d.videos.length) return '';
    return `<section class="xsec"><div class="xsh"><h2>${d.videos.length > 1 ? 'New Videos' : 'New Video'}</h2><a href="#/videos">All videos</a></div>
      <div class="vgrid">${d.videos.map(v => card(v)).join('')}</div></section>`;
  }

  // ---------- admin: list ----------
  async function vAdmin() {
    const { get, esc, main, I, tbl } = C();
    if (!C().can('videos.manage')) { main.innerHTML = `<a class="back" href="#/admin">${I.left}Admin Desk</a><div class="empty">Marketing and Administrators manage the video library.</div>`; return; }
    const d = await get('/admin/videos');
    const st = d.storage;
    const row = v => `<tr class="click" data-vid="${v.id}"><td style="width:120px">${v.thumb ? `<img class="vadmthumb" src="${esc(v.thumb)}" alt="">` : '<span class="vadmthumb vnothumb"></span>'}</td>
      <td><a href="#/admin/videos/${v.id}"><b>${esc(v.title)}</b></a><br><small class="muted">${esc(v.collection_name)}${when(v) ? ' · ' + esc(when(v)) : ''} · ${esc(v.market || 'All of CNB')}</small>
        ${v.review_note && v.status === 'draft' ? `<br><small class="err">Sent back: ${esc(v.review_note)}</small>` : ''}</td>
      <td>${v.kind === 'file' ? (v.file_bytes ? 'File, ' + mb(v.file_bytes) : '<span class="pill warn">No file yet</span>') : v.kind === 'vimeo' ? 'Vimeo link' : 'YouTube link'}</td>
      <td>${v.captions || (v.kind !== 'file' && v.host_captions) ? '<span class="pill ok">Yes</span>' : '<span class="muted">None</span>'}</td>
      <td class="num">${v.viewers}</td><td><span class="pill ${STATUS[v.status][0]}">${STATUS[v.status][1]}</span>${v.status === 'pending' && v.submitted_name ? `<br><small class="muted">from ${esc(v.submitted_name)}</small>` : ''}</td></tr>`;
    const sec = (title, list, empty) => `<div class="panel"><h2>${title}</h2>${list.length ? tbl(['', 'Video', 'Plays from', 'Captions', 'Viewers', 'Status'], list.map(row)) : `<p class="muted" style="margin:0">${empty}</p>`}</div>`;
    const pend = d.videos.filter(v => v.status === 'pending'), drafts = d.videos.filter(v => v.status === 'draft'), pub = d.videos.filter(v => v.status === 'published');
    main.innerHTML = `<div id="vaP" style="display:flex;flex-direction:column;gap:14px"><a class="back" href="#/admin">${I.left}Admin Desk</a>
      <div style="display:flex;flex-wrap:wrap;gap:10px;align-items:center"><div style="flex:1;min-width:220px"><h1>Video Library</h1><p class="muted" style="margin:0">Beyond the Bank and CNB Videos. Publish a video and every employee can watch it right away. Drafts are only visible here.</p></div>
        <div class="btnrow" style="margin:0"><a class="btn red" href="#/admin/videos/new">${I.plus}Add a Video</a>${st.ready ? `<a class="btn ghost" href="#/admin/videos/bulk">${I.plus}Add Several Videos</a>` : ''}</div></div>
      <div class="note ${st.ready ? '' : 'warn'}">${st.ready
        ? `<b>Video disk:</b> ${mb(st.used)} used by ${st.files} file${st.files === 1 ? '' : 's'}${st.free !== undefined ? `, ${mb(st.free)} free` : ''}. Largest upload ${mb(st.maxBytes)}.`
        : '<b>Uploads are off until the video disk is set up.</b> An Administrator adds a disk in Render and sets VIDEO_DIR. Vimeo and YouTube links work now.'}</div>
      ${sec('Waiting for Approval', pend, 'Nothing is waiting.')}${sec('Drafts', drafts, 'No drafts.')}${sec('Published', pub, 'Nothing published yet.')}</div>`;
    document.querySelectorAll('#vaP [data-vid]').forEach(tr => tr.addEventListener('click', e => { if (e.target.tagName !== 'A') C().go('#/admin/videos/' + tr.dataset.vid); }));
  }

  // ---------- admin: upload helpers ----------
  async function putChunk(id, file, offset) {
    const end = Math.min(offset + CHUNK, file.size);
    const r = await fetch(`/api/admin/videos/${id}/upload?offset=${offset}&total=${file.size}`, {
      method: 'PUT', credentials: 'same-origin', headers: { 'X-Requested-With': 'cc', 'Content-Type': 'application/octet-stream' }, body: file.slice(offset, end)
    });
    let data = {}; try { data = await r.json(); } catch (e) { /* none */ }
    if (r.status === 409 && typeof data.bytes === 'number') return data.bytes;
    if (!r.ok) { const e = new Error(data.error || 'The upload failed.'); e.fatal = r.status < 500 || r.status === 503 || r.status === 507; throw e; }
    return data.bytes;
  }
  async function uploadFile(id, file, onProg, resume) {
    let offset = 0;
    try { const s = await C().get(`/admin/videos/${id}/upload-status`); if (s.bytes && s.bytes < file.size && (resume || canResume(file))) offset = s.bytes; } catch (e) { /* start over */ }
    let tries = 0;
    while (offset < file.size) {
      try { offset = await putChunk(id, file, offset); tries = 0; onProg(offset, file.size); } catch (e) {
        if (e.fatal || ++tries > 4) throw e;
        await new Promise(r => setTimeout(r, 1500 * tries));
        try { offset = (await C().get(`/admin/videos/${id}/upload-status`)).bytes; } catch (x) { /* keep offset */ }
      }
    }
  }
  // A half-finished upload of the same file can carry on where it stopped (same name and size picked again).
  const canResume = file => sessionStorage.getItem('cc-vup') === `${file.name}|${file.size}`;
  // Length, size and a thumbnail frame (about 15% in) read from the video in the browser, before or after upload.
  function probe(src) {
    return new Promise(resolve => {
      const el = document.createElement('video');
      el.muted = true; el.playsInline = true; el.preload = 'metadata'; el.src = src;
      const done = x => { el.removeAttribute('src'); el.load(); resolve(x); };
      const t = setTimeout(() => done(null), 20000);
      el.addEventListener('error', () => { clearTimeout(t); done(null); });
      el.addEventListener('loadedmetadata', () => { el.currentTime = Math.min(Math.max(1, el.duration * 0.15), 30); });
      el.addEventListener('seeked', async () => {
        clearTimeout(t);
        const meta = { duration_sec: Math.round(el.duration), width: el.videoWidth, height: el.videoHeight };
        try { meta.jpg = await frameJpeg(el, el.videoWidth, el.videoHeight); } catch (e) { /* no frame */ }
        done(meta);
      }, { once: true });
    });
  }
  function frameJpeg(src, w, h) {
    const W = Math.min(1280, w || 1280); const H = Math.round(W * ((h || 720) / (w || 1280)));
    const cv = document.createElement('canvas'); cv.width = W; cv.height = H;
    cv.getContext('2d').drawImage(src, 0, 0, W, H);
    return new Promise((res, rej) => cv.toBlob(b => { if (!b) return rej(new Error('no frame')); const fr = new FileReader(); fr.onload = () => res(String(fr.result).split(',')[1]); fr.readAsDataURL(b); }, 'image/jpeg', 0.82));
  }
  async function pictureJpeg(file) {
    const url = URL.createObjectURL(file);
    try { const img = new Image(); img.src = url; await img.decode(); return await frameJpeg(img, img.naturalWidth, img.naturalHeight); } finally { URL.revokeObjectURL(url); }
  }


  // ---------- admin: add several videos at once ----------
  // Pick a folder (or several files). Every video becomes its own DRAFT, titled from its file name, and uploads one after
  // another. A .vtt or .srt file with the same name as a video is attached as its captions. Files in a subfolder whose name
  // starts with "Not used" are uploaded too, marked as older cuts. Running it again skips videos that already finished.
  const VID_RX = /\.(mp4|m4v|mov)$/i, CAP_RX = /\.(vtt|srt)$/i;
  const baseName = f => f.name.replace(/\.[^.]+$/, '');
  const capKey = f => baseName(f).trim().toLowerCase().replace(/\s+/g, ' ');
  const notUsed = f => /(^|\/)not used/i.test(f.webkitRelativePath || '');
  function niceTitle(f) {
    const t = baseName(f).replace(/_+/g, ' ').replace(/\s*\((?:\d{3,4}p|compressed)\)/gi, '').replace(/\s{2,}/g, ' ').trim();
    return (notUsed(f) && !/older cut/i.test(t) ? t + ' (Older Cut)' : t).slice(0, 140);
  }
  async function vBulk() {
    const { get, api, esc, main, I, toast, S } = C();
    if (!C().can('videos.manage')) return vAdmin();
    const d = await get('/admin/videos');
    if (!d.storage.ready) { main.innerHTML = `<a class="back" href="#/admin/videos">${I.left}Video library</a><div class="note warn">Uploads are off until the video disk is set up.</div>`; return; }
    let rows = [];
    main.innerHTML = `<div id="vbP" style="display:flex;flex-direction:column;gap:14px"><a class="back" href="#/admin/videos">${I.left}Video library</a>
      <div><h1>Add Several Videos</h1><p class="muted" style="margin:0">Pick a folder or several files. Each video becomes its own draft, named from its file name (you can change the names below and later). A caption file (.vtt or .srt) with the same name as a video is attached to it. Leave "Publish" checked and each video goes live as soon as it finishes uploading. Videos in a "Not used" folder stay drafts.</p></div>
      <div class="panel" style="gap:12px"><div class="formgrid">
        <div class="field"><label for="vb-c">Collection</label><select class="input" id="vb-c">${d.collections.map(c => `<option value="${esc(c.slug)}">${esc(c.name)}</option>`).join('')}</select></div>
        <div class="field"><label for="vb-m">Market</label><select class="input" id="vb-m"><option value="">All of CNB</option>${S.meta.markets.map(m => `<option value="${m.id}">${esc(m.name)}</option>`).join('')}</select></div></div>
        <label class="toggle"><input type="checkbox" id="vb-pub" checked><span class="sw"></span><span>Publish each video as soon as it finishes uploading</span></label>
        <div class="btnrow"><label class="btn red" style="cursor:pointer">Choose a Folder<input type="file" id="vb-dir" webkitdirectory multiple hidden></label>
          <label class="btn ghost" style="cursor:pointer">Choose Files<input type="file" id="vb-files" multiple accept="video/mp4,video/quicktime,.mp4,.m4v,.mov,.vtt,.srt" hidden></label></div>
        <small class="muted">Up to ${mb(d.storage.maxBytes)} each. ${d.storage.free !== undefined ? mb(d.storage.free) + ' free on the video disk.' : ''} Keep this page open until every row says Done.</small></div>
      <div id="vb-list"></div></div>`;
    const P = document.getElementById('vbP'), list = P.querySelector('#vb-list');
    const existing = t => d.videos.find(v => v.title === t);
    function pick(files) {
      // Skip Mac "._" sidecar files, hidden files and folders starting with "_" or ".".
      const all = [...files].filter(f => !/(^|\/)[._]/.test(f.webkitRelativePath || f.name) && !/^[._]/.test(f.name));
      const caps = all.filter(f => CAP_RX.test(f.name));
      rows = all.filter(f => VID_RX.test(f.name)).sort((a, b) => (notUsed(a) - notUsed(b)) || a.name.localeCompare(b.name)).map(f => {
        const title = niceTitle(f), ex = existing(title);
        return { f, title, cap: caps.find(c => capKey(c) === capKey(f)) || null, ex, done: !!(ex && Number(ex.file_bytes) === f.size) };
      });
      if (!rows.length) { list.innerHTML = '<div class="note warn">No videos found. Pick MP4, M4V or MOV files.</div>'; return; }
      list.innerHTML = `<div class="panel" style="gap:10px"><h2>${rows.length} Video${rows.length === 1 ? '' : 's'}</h2>
        ${C().tbl(['Title', 'File', 'Captions', 'Status'], rows.map((r, i) => `<tr><td style="width:45%;min-width:260px"><label class="sr-only" for="vb-t${i}">Title</label><input class="input" style="width:100%" id="vb-t${i}" data-vbt="${i}" maxlength="140" value="${esc(r.title)}" ${r.done ? 'disabled' : ''}></td>
          <td><small>${esc(r.f.webkitRelativePath || r.f.name)}<br>${mb(r.f.size)}</small></td><td>${r.cap ? '<span class="pill ok">Matched</span>' : '<span class="pill warn">None</span>'}</td>
          <td id="vb-s${i}">${r.done ? `<span class="pill ok">Already uploaded</span>${r.cap && !r.ex.captions ? '<br><small>Captions will be added</small>' : ''}` : r.f.size > d.storage.maxBytes ? '<span class="pill warn">Too large</span>' : 'Ready'}</td></tr>`))}
        <div class="btnrow"><button class="btn red" type="button" id="vb-go">Upload All</button></div></div>`;
      list.querySelectorAll('[data-vbt]').forEach(x => x.addEventListener('input', () => { rows[x.dataset.vbt].title = x.value.trim(); }));
      list.querySelector('#vb-go').addEventListener('click', go);
    }
    async function go(e) {
      const btn = e.target; btn.disabled = true;
      const collection = P.querySelector('#vb-c').value, market_id = P.querySelector('#vb-m').value || null, pubAll = P.querySelector('#vb-pub').checked;
      let ok = 0, bad = 0;
      for (let i = 0; i < rows.length; i++) {
        const r = rows[i], cell = list.querySelector('#vb-s' + i);
        const say = h => { cell.innerHTML = h; };
        if (r.done) {
          // Already uploaded: still attach a matching caption file if the video has none yet.
          if (r.cap && !r.ex.captions && !r.capDone) {
            try { await api('POST', `/admin/videos/${r.ex.id}/captions`, { text: await r.cap.text(), lang: 'en' }); r.capDone = true; ok++; say('<span class="pill ok">Captions added</span>'); } catch (err) { bad++; say(`<span class="pill warn">Captions failed</span><br><small class="err">${esc(err.message)}</small>`); }
          }
          continue;
        }
        if (r.f.size > d.storage.maxBytes) continue;
        try {
          if (!r.title) throw new Error('Needs a title.');
          let id = r.ex && r.ex.kind === 'file' && !r.ex.file_bytes && r.ex.status === 'draft' ? r.ex.id : null;
          const body = { collection, title: r.title, description: notUsed(r.f) ? 'Older cut kept for reference (a newer version of this episode is in the library).' : '', market_id, kind: 'file' };
          if (!id) id = (await api('POST', '/admin/videos', body)).id;
          say('Reading the video…');
          const url = URL.createObjectURL(r.f); const meta = await probe(url).catch(() => null); URL.revokeObjectURL(url);
          await uploadFile(id, r.f, (a, b) => say(`<div class="prog"><span style="width:${Math.round(a / b * 100)}%"></span></div><small>${mb(a)} of ${mb(b)}</small>`), true);
          if (meta) {
            await api('PATCH', `/admin/videos/${id}`, { duration_sec: meta.duration_sec, width: meta.width, height: meta.height }).catch(() => {});
            if (meta.jpg) await api('PUT', `/admin/videos/${id}/thumb`, { jpg: meta.jpg }).catch(() => {});
          }
          if (r.cap) await api('POST', `/admin/videos/${id}/captions`, { text: await r.cap.text(), lang: 'en' }).catch(err => { throw new Error('Uploaded, but the captions failed: ' + err.message); });
          const live = pubAll && !notUsed(r.f);
          if (live) await api('POST', `/admin/videos/${id}/publish`);
          r.done = true; ok++;
          say(`<span class="pill ok">${live ? 'Published' : 'Done (draft)'}</span> <a href="#/admin/videos/${id}">Open</a>`);
        } catch (err) { bad++; say(`<span class="pill warn">Stopped</span><br><small class="err">${esc(err.message)}</small>`); }
      }
      btn.disabled = false;
      toast(bad ? `${ok} done, ${bad} stopped. Pick the same folder again to retry the rest.` : `${ok} video${ok === 1 ? '' : 's'} done.`);
    }
    P.querySelector('#vb-dir').addEventListener('change', e => pick(e.target.files));
    P.querySelector('#vb-files').addEventListener('change', e => pick(e.target.files));
  }

  // ---------- admin: add / edit ----------
  async function vEdit(id) {
    const { get, api, esc, main, I, toast, ask, S } = C();
    if (!C().can('videos.manage')) return vAdmin();
    const isNew = id === 'new';
    const d = isNew ? { ...(await get('/admin/videos')), video: null, captions: [] } : await get('/admin/videos/' + id);
    const v = d.video || { kind: 'file', collection: 'beyond-the-bank', title: '', description: '', event_date: '', market_id: null, status: 'draft', captions: 0 };
    const pub = v.status === 'published';
    const caps = d.captions || [];
    const capOk = v.captions || v.no_speech || (v.kind !== 'file' && v.host_captions);
    main.innerHTML = `<div id="veP" style="display:flex;flex-direction:column;gap:14px"><a class="back" href="#/admin/videos">${I.left}Video library</a>
      <div style="display:flex;gap:10px;align-items:center;flex-wrap:wrap"><h1 style="flex:1;margin:0">${isNew ? 'Add a Video' : esc(v.title)}</h1>${isNew ? '' : `<span class="pill ${STATUS[v.status][0]}">${STATUS[v.status][1]}</span>`}</div>
      ${v.review_note && v.status === 'draft' ? `<div class="note warn"><b>Sent back:</b> ${esc(v.review_note)}</div>` : ''}
      ${!isNew && v.status === 'pending' ? (`<div class="panel" style="gap:10px"><h2>Review This Video</h2><p class="muted" style="margin:0">Watch it first: <a href="#/videos/${v.id}">open the player</a>. Approving publishes it to every employee.</p>
          <div class="field"><label for="ve-note">If it needs a change, say what</label><textarea class="input" id="ve-note" rows="2" maxlength="600"></textarea></div>
          <div class="btnrow"><button class="btn red" type="button" data-ve="approve">Approve and publish</button><button class="btn ghost" type="button" data-ve="back">Send back</button></div></div>`) : ''}
      <form id="ve-f" class="panel" style="gap:12px"><h2>Details</h2>
        <div class="formgrid">
          <div class="field"><label for="ve-c">Collection</label><select class="input" id="ve-c" name="collection">${d.collections.map(c => `<option value="${esc(c.slug)}" ${c.slug === v.collection ? 'selected' : ''}>${esc(c.name)}</option>`).join('')}</select></div>
          <div class="field" style="grid-column:1/-1"><label for="ve-t">Title</label><input class="input" id="ve-t" name="title" maxlength="140" required value="${esc(v.title)}" placeholder="e.g. Beyond the Bank: March 2026"></div>
          <div class="field" style="grid-column:1/-1"><label for="ve-d">Description</label><textarea class="input" id="ve-d" name="description" rows="3" maxlength="2000" placeholder="What it's about and who's in it.">${esc(v.description || '')}</textarea></div>
          <div class="field"><label for="ve-dt">Date</label><input class="input" type="date" id="ve-dt" name="event_date" value="${esc(v.event_date || '')}"></div>
          <div class="field"><label for="ve-m">Market</label><select class="input" id="ve-m" name="market_id"><option value="">All of CNB</option>${S.meta.markets.map(m => `<option value="${m.id}" ${m.id === v.market_id ? 'selected' : ''}>${esc(m.name)}</option>`).join('')}</select></div></div>
        <fieldset class="field" style="border:0;padding:0;margin:0"><legend><b>The Video</b></legend>
          <div role="radiogroup" style="display:flex;gap:6px;flex-wrap:wrap">${[['file', 'Upload a file'], ['vimeo', 'Vimeo link'], ['youtube', 'YouTube link']].map(([k, l]) => `<label class="chip" style="display:inline-flex;align-items:center;gap:6px"><input type="radio" name="kind" value="${k}" ${v.kind === k ? 'checked' : ''} ${pub ? 'disabled' : ''}>${l}</label>`).join('')}</div>
          <div id="ve-file" ${v.kind === 'file' ? '' : 'hidden'}>
            ${v.file_bytes ? `<p class="muted" style="margin:6px 0">Uploaded: ${mb(v.file_bytes)}${v.duration_sec ? ', ' + dur(v.duration_sec) : ''}${v.width ? `, ${v.width}×${v.height}` : ''}. Pick a new file to replace it.</p>` : ''}
            ${d.storage.ready ? `<input class="input" type="file" id="ve-up" accept="video/mp4,video/quicktime,.mp4,.m4v,.mov" ${pub ? 'disabled' : ''}>
              <small class="muted">MP4 (H.264) plays everywhere. Export at 1080p or 720p: a 6-minute 1080p episode is about 300 MB, 720p about 150 MB. Up to ${mb(d.storage.maxBytes)}.</small>`
              : '<div class="note warn">Uploads are off until the video disk is set up in Render. Use a Vimeo or YouTube link for now.</div>'}
            <div id="ve-prog" aria-live="polite"></div></div>
          <div id="ve-link" ${v.kind === 'file' ? 'hidden' : ''}><label class="sr-only" for="ve-l">Link</label><input class="input" id="ve-l" name="link" value="${esc(v.link || '')}" placeholder="https://vimeo.com/123456789/abc123" ${pub ? 'disabled' : ''}>
            <small class="muted">On Vimeo, set Privacy to "Hide from Vimeo" (Embed only) and allow this app's web address under Where can this be embedded. The bank network may block Vimeo and YouTube; employees can watch on cell data.</small></div>
          ${pub ? '<small class="muted">Unpublish to change what plays.</small>' : ''}</fieldset>
        <div class="btnrow">${isNew ? '<button class="btn red" type="submit" data-pub="1">Save and publish</button><button class="btn ghost" type="submit">Save as draft</button><a class="btn ghost" href="#/admin/videos">Cancel</a>' : '<button class="btn red" type="submit">Save</button>'}</div></form>
      ${isNew ? '' : `<div class="panel" style="gap:10px"><h2>Thumbnail</h2>
        <div style="display:flex;gap:14px;flex-wrap:wrap;align-items:center">${v.thumb ? `<img class="vadmthumb" style="width:240px" src="${esc(v.thumb)}" alt="Current thumbnail">` : '<span class="vadmthumb vnothumb" style="width:240px"></span>'}
          <div style="display:flex;flex-direction:column;gap:6px">${v.kind === 'file' && v.file_bytes ? '<button class="btn sm ghost" type="button" data-ve="frame">Use a frame from the video</button>' : ''}
            <label class="btn sm ghost" style="cursor:pointer">Choose a picture<input type="file" id="ve-pic" accept="image/*" hidden></label>
            ${v.thumb && v.kind !== 'youtube' ? '<button class="btn sm ghost" type="button" data-ve="nothumb">Remove</button>' : ''}</div></div>
        ${v.kind === 'vimeo' ? '<small class="muted">Vimeo thumbnails don\'t come across automatically: choose a picture (a screenshot works).</small>' : ''}</div>
      <div class="panel" style="gap:10px"><h2>Captions</h2>
        <p class="muted" style="margin:0">Optional. Captions let people follow along without sound. Upload a WebVTT (.vtt) or SubRip (.srt) file. Most editors (Premiere, CapCut, Descript) export one. The text also shows as a transcript under the video.</p>
        ${caps.length ? `<ul style="margin:0;padding-left:18px">${caps.map(c => `<li>${esc(c.label)} (${esc(c.lang)}) <button class="btn sm ghost" type="button" data-capdel="${c.id}">Remove</button></li>`).join('')}</ul>` : ''}
        <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:end"><div class="field"><label for="ve-cl">Language</label><select class="input" id="ve-cl"><option value="en">English</option><option value="es">Español</option></select></div>
          <label class="btn sm ghost" style="cursor:pointer">Upload caption file<input type="file" id="ve-cap" accept=".vtt,.srt,text/vtt" hidden></label></div>
        ${v.kind !== 'file' ? `<label class="toggle"><input type="checkbox" id="ve-hc" ${v.host_captions ? 'checked' : ''}><span class="sw"></span><span>Captions are turned on for this video at ${v.kind === 'vimeo' ? 'Vimeo' : 'YouTube'}</span></label>` : ''}
        <label class="toggle"><input type="checkbox" id="ve-ns" ${v.no_speech ? 'checked' : ''}><span class="sw"></span><span>No spoken words (music only), so no captions are needed</span></label>
        ${capOk ? '<div class="note ok" style="margin:0">Captions: added.</div>' : ''}</div>
      <div class="panel" style="gap:10px"><h2>Publishing</h2>
        ${v.status === 'draft' ? `<p class="muted" style="margin:0">It's a draft, so only Marketing and Administrators can see it. Publish it and every employee can watch it right away.</p><div class="btnrow"><button class="btn red" type="button" data-ve="submit">Publish</button><a class="btn ghost" href="#/videos/${v.id}">Preview</a></div>` : ''}
        ${pub ? `<p class="muted" style="margin:0">Published. ${d.viewers} ${d.viewers === 1 ? 'person has' : 'people have'} watched (${d.plays} plays).</p><div class="btnrow"><a class="btn ghost" href="#/videos/${v.id}">Open the player</a><button class="btn ghost" type="button" data-ve="unpub">Unpublish</button></div>` : ''}
        ${v.status === 'pending' ? `<div class="btnrow"><a class="btn ghost" href="#/videos/${v.id}">Preview</a></div>` : ''}
        <div><button class="btn sm ghost" type="button" data-ve="delete">Delete video</button></div></div>`}</div>`;

    const P = document.getElementById('veP');
    const kindEls = () => P.querySelectorAll('input[name="kind"]');
    kindEls().forEach(r => r.addEventListener('change', () => { const k = P.querySelector('input[name="kind"]:checked').value; P.querySelector('#ve-file').hidden = k !== 'file'; P.querySelector('#ve-link').hidden = k === 'file'; }));
    const reload = nid => (nid ? C().go('#/admin/videos/' + nid) : vEdit(id));

    async function sendFile(vidId, file) {
      const prog = P.querySelector('#ve-prog');
      const bar = (a, b, msg) => { prog.innerHTML = `<div class="prog"><span style="width:${Math.round(a / b * 100)}%"></span></div><small>${msg || `${mb(a)} of ${mb(b)} uploaded. Keep this page open.`}</small>`; };
      sessionStorage.setItem('cc-vup', `${file.name}|${file.size}`);
      bar(0, file.size, 'Reading the video…');
      const url = URL.createObjectURL(file);
      const meta = await probe(url).catch(() => null);
      URL.revokeObjectURL(url);
      await uploadFile(vidId, file, (a, b) => bar(a, b));
      sessionStorage.removeItem('cc-vup');
      if (meta) {
        await api('PATCH', `/admin/videos/${vidId}`, { duration_sec: meta.duration_sec, width: meta.width, height: meta.height }).catch(() => {});
        if (meta.jpg && !v.thumb) await api('PUT', `/admin/videos/${vidId}/thumb`, { jpg: meta.jpg }).catch(() => {});
      }
      bar(1, 1, 'Uploaded.');
    }

    P.querySelector('#ve-f').addEventListener('submit', async e => {
      e.preventDefault();
      const f = e.target; const btn = e.submitter || f.querySelector('button[type="submit"]');
      const publish = !!(e.submitter && e.submitter.dataset.pub);
      const kind = (P.querySelector('input[name="kind"]:checked') || {}).value || v.kind;
      const body = { collection: f.collection.value, title: f.title.value.trim(), description: f.description.value.trim(), event_date: f.event_date.value || null, market_id: f.market_id.value || null };
      if (!pub) { if (kind === 'file') body.kind = 'file'; else body.link = f.link.value.trim(); }
      if (!pub && kind !== 'file' && !body.link) return toast(`Paste the ${kind === 'vimeo' ? 'Vimeo' : 'YouTube'} link.`);
      const file = kind === 'file' && P.querySelector('#ve-up') ? P.querySelector('#ve-up').files[0] : null;
      btn.disabled = true;
      try {
        let vidId = isNew ? null : v.id;
        if (isNew) vidId = (await api('POST', '/admin/videos', body)).id; else await api('PATCH', '/admin/videos/' + v.id, body);
        if (file) await sendFile(vidId, file);
        if (isNew && publish) { await api('POST', `/admin/videos/${vidId}/publish`); toast('Published. Everyone can watch it now.'); }
        else toast(file ? 'Saved and uploaded.' : 'Saved.');
        reload(isNew ? vidId : null);
      } catch (err) { toast(err.message); btn.disabled = false; }
    });
    if (isNew) return;

    const hc = P.querySelector('#ve-hc'), ns = P.querySelector('#ve-ns');
    [hc, ns].forEach(x => x && x.addEventListener('change', async () => {
      try { await api('PATCH', '/admin/videos/' + v.id, { host_captions: hc ? hc.checked : undefined, no_speech: ns.checked }); vEdit(id); } catch (err) { toast(err.message); }
    }));
    P.querySelector('#ve-cap').addEventListener('change', async e => {
      const file = e.target.files[0]; if (!file) return;
      try { const r = await api('POST', `/admin/videos/${v.id}/captions`, { text: await file.text(), lang: P.querySelector('#ve-cl').value }); toast(`Captions added (${r.lines} lines).`); vEdit(id); } catch (err) { toast(err.message); }
    });
    P.querySelector('#ve-pic').addEventListener('change', async e => {
      const file = e.target.files[0]; if (!file) return;
      try { await api('PUT', `/admin/videos/${v.id}/thumb`, { jpg: await pictureJpeg(file) }); toast('Thumbnail saved.'); vEdit(id); } catch (err) { toast(err.message); }
    });
    P.addEventListener('click', async e => {
      const cd = e.target.closest('[data-capdel]');
      if (cd) { try { await api('DELETE', `/admin/videos/${v.id}/captions/${cd.dataset.capdel}`); vEdit(id); } catch (err) { toast(err.message); } return; }
      const b = e.target.closest('[data-ve]'); if (!b) return;
      const a = b.dataset.ve;
      try {
        if (a === 'frame') { const m = await probe(v.src || `/api/videos/${v.id}/stream`); if (!m || !m.jpg) return toast("Couldn't read a frame from this video."); await api('PUT', `/admin/videos/${v.id}/thumb`, { jpg: m.jpg }); toast('Thumbnail saved.'); return vEdit(id); }
        if (a === 'nothumb') { await api('PUT', `/admin/videos/${v.id}/thumb`, { remove: true }); return vEdit(id); }
        if (a === 'submit') { await api('POST', `/admin/videos/${v.id}/publish`); toast('Published. Everyone can watch it now.'); return vEdit(id); }
        if (a === 'approve') { await api('POST', `/admin/videos/${v.id}/decide`, { approve: true }); toast('Published. Everyone can watch it now.'); return vEdit(id); }
        if (a === 'back') { await api('POST', `/admin/videos/${v.id}/decide`, { approve: false, note: P.querySelector('#ve-note').value.trim() }); toast('Sent back.'); return vEdit(id); }
        if (a === 'unpub') { if (!await ask('Unpublish this video? Employees won\'t see it until it is approved again.', { yes: 'Unpublish' })) return; await api('POST', `/admin/videos/${v.id}/unpublish`); return vEdit(id); }
        if (a === 'delete') { if (!await ask(`Delete "${v.title}"? The file is removed from the app.`, { yes: 'Delete' })) return; await api('DELETE', `/admin/videos/${v.id}`); toast('Deleted.'); return C().go('#/admin/videos'); }
      } catch (err) { toast(err.message); }
    });
  }

  window.CC_MODS.push({
    name: 'videos',
    routes: [[/^#\/videos$/, vLibrary], [/^#\/videos\/(\d+)$/, vPlayer], [/^#\/admin\/videos$/, vAdmin], [/^#\/admin\/videos\/bulk$/, vBulk], [/^#\/admin\/videos\/(new|\d+)$/, vEdit]],
    links: { videos: () => '#/videos' },
    tools: () => [['videos.manage', '#/admin/videos', 'play', 'Video Library', 3, 'Beyond the Bank and CNB Videos']],
    home
  });
})();
