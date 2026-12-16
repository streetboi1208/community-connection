/* Find Me: "Photos of You" by face matching, plus face groups for admins. Server: src/modules/findme.js.
   #/findme          employee: terms and consent, selfie, Photos of You. No turn-off or delete button (Eddie, Dec 15 2026):
                     changes are handled by hand. An employee with a concern tells HR or the team; an Administrator acts on it.
   #/admin/faces     Marketing and Administrators: find faces in albums, name the groups
   #/admin/findme    Administrators: switches, consent basis, strictness, consent records, delete everything, log
   Face detection and the 128-number face templates are made here in the browser with face-api.js (served from our own
   server under /vendor/face-api). Photos and selfies are never uploaded for this. */
(function () {
  const C = () => window.CC;
  const FA_URL = '/vendor/face-api';
  const MAXPX = 1280;          // photos are shrunk to this before looking for faces
  const MIN_FACE = 36;         // faces smaller than this many pixels are skipped (too small to compare reliably)
  (function css() {
    if (document.getElementById('fmcss')) return;
    const s = document.createElement('style'); s.id = 'fmcss';
    s.textContent = `
.fm-wrap{max-width:820px;margin:0 auto}
.fm-step{background:#fff;border:1px solid var(--line);border-radius:14px;padding:16px;margin:12px 0}
.fm-step h2{font-family:var(--display);font-weight:500;margin:0 0 6px;font-size:1.25rem}
.fm-terms{background:var(--surface-2);border-radius:12px;padding:14px 16px;line-height:1.5}
.fm-terms ul{margin:6px 0 0;padding-left:20px}.fm-terms li{margin:4px 0}
.fm-wrap [hidden]{display:none!important}
.fm-note{background:var(--surface-2);border-radius:10px;padding:10px 12px;margin:0 0 10px;line-height:1.45}
.fm-test{background:var(--warn-bg);color:var(--warn);border-radius:10px;padding:10px 14px;margin:12px 0;font-weight:600;font-size:.92rem}
.fm-selfie{display:flex;gap:16px;align-items:center;flex-wrap:wrap}
.fm-selfie canvas{width:150px;height:150px;border-radius:50%;background:var(--surface-2);border:3px solid var(--navy)}
.fm-prog{height:10px;background:#e4e5e7;border-radius:6px;overflow:hidden;margin:8px 0 4px}.fm-prog i{display:block;height:100%;background:var(--red);border-radius:6px;transition:width .3s}
.fm-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(150px,1fr));gap:10px;margin-top:10px}
.fm-ph{background:#fff;border:1px solid var(--line);border-radius:12px;overflow:hidden;display:flex;flex-direction:column}
.fm-ph button.open{border:0;padding:0;background:#ddd;cursor:pointer;aspect-ratio:1/1}
.fm-ph img{width:100%;height:100%;object-fit:cover;display:block}
.fm-ph .acts{display:flex;gap:4px;padding:6px}
.fm-ph .acts button{flex:1;min-height:40px;border-radius:8px;border:1px solid var(--line);background:#fff;font:inherit;font-size:.82rem;font-weight:700;cursor:pointer;color:var(--navy)}
.fm-ph .acts button.yes{background:var(--navy);color:#fff;border-color:var(--navy)}
.fm-ph .tag{font-size:.78rem;color:var(--ok);font-weight:700;padding:8px;text-align:center}
.fm-ph small{display:block;padding:0 8px 6px;color:var(--muted);font-size:.78rem}
.fm-big{position:fixed;inset:0;background:rgba(10,14,40,.92);display:grid;place-items:center;z-index:90;padding:16px}
.fm-big img{max-width:100%;max-height:86vh;border-radius:8px}.fm-big button{position:absolute;top:14px;right:14px}
.fm-stats{display:grid;grid-template-columns:repeat(auto-fill,minmax(130px,1fr));gap:8px;margin:8px 0}
.fm-stats div{background:var(--surface-2);border-radius:10px;padding:10px}.fm-stats b{display:block;font-size:1.4rem;color:var(--navy)}.fm-stats small{color:var(--muted)}
.fm-sw{display:flex;gap:12px;align-items:flex-start;padding:10px 0;border-bottom:1px solid var(--line)}.fm-sw:last-child{border-bottom:0}
.fm-wrap input[type=range],#fmSet input{accent-color:var(--red)}
.fm-sw input[type=checkbox]{width:24px;height:24px;flex:none;margin-top:2px}
.fm-albums{max-height:340px;overflow:auto;border:1px solid var(--line);border-radius:10px}
.fm-albums label{display:flex;gap:10px;align-items:center;padding:9px 12px;border-bottom:1px solid var(--line);cursor:pointer}
.fm-albums input{width:20px;height:20px;flex:none}
.fm-groups{display:grid;grid-template-columns:repeat(auto-fill,minmax(250px,1fr));gap:12px;margin-top:10px}
.fm-group{background:#fff;border:1px solid var(--line);border-radius:12px;padding:10px}
.fm-group.named{border-color:var(--navy)}
.fm-faces{display:grid;grid-template-columns:repeat(3,1fr);gap:6px;margin-bottom:8px}
.fm-face{position:relative}.fm-face canvas{width:100%;aspect-ratio:1/1;border-radius:10px;background:var(--surface-2);display:block}
.fm-face button[data-rmface]{position:absolute;top:2px;right:2px;width:26px;height:26px;border-radius:50%;border:0;background:rgba(0,0,0,.6);color:#fff;cursor:pointer;font-weight:700;line-height:1}
.fm-group .who{display:flex;gap:6px}.fm-group .who input{flex:1;min-width:0}
.fm-group .linkbtn{font-size:.88rem}.fm-group .meta{font-size:.82rem;color:var(--muted);margin:0 0 6px}
.fm-log td,.fm-log th{padding:6px 8px;border-bottom:1px solid var(--line);text-align:left;font-size:.88rem;vertical-align:top}
.fm-log{width:100%;border-collapse:collapse}
.fm-who{display:block;font-size:.78rem;margin-top:2px}.fm-whof{display:grid;gap:4px;margin-top:4px}
`;
    document.head.appendChild(s);
  })();

  // ---------- face-api.js (loaded only when needed) ----------
  let FA = null;
  async function faceapi(status) {
    if (FA) return FA;
    if (status) status('Loading the face finder (about 12 MB, once)…');
    const fa = await import(FA_URL + '/face-api.esm.js');
    try { await fa.tf.setBackend('webgl'); } catch (e) { /* falls back below */ }
    if (fa.tf.getBackend() !== 'webgl') { try { await fa.tf.setBackend('cpu'); } catch (e) { /* keep default */ } }
    await fa.tf.ready();
    await Promise.all([fa.nets.ssdMobilenetv1.loadFromUri(FA_URL), fa.nets.faceLandmark68Net.loadFromUri(FA_URL), fa.nets.faceRecognitionNet.loadFromUri(FA_URL)]);
    FA = fa;
    return fa;
  }
  // A photo (by address, same site, signed in) or a picked file, drawn on a canvas no bigger than MAXPX.
  async function canvasFrom(src) {
    let blob = src;
    if (typeof src === 'string') { const r = await fetch(src, { credentials: 'same-origin' }); if (!r.ok) throw new Error('photo ' + r.status); blob = await r.blob(); }
    const bmp = await createImageBitmap(blob, { imageOrientation: 'from-image' });
    const k = Math.min(1, MAXPX / Math.max(bmp.width, bmp.height));
    const cv = document.createElement('canvas'); cv.width = Math.round(bmp.width * k); cv.height = Math.round(bmp.height * k);
    cv.getContext('2d').drawImage(bmp, 0, 0, cv.width, cv.height);
    if (bmp.close) bmp.close();
    return cv;
  }
  async function facesIn(cv) {
    const fa = await faceapi();
    const rs = await fa.detectAllFaces(cv, new fa.SsdMobilenetv1Options({ minConfidence: 0.5 })).withFaceLandmarks().withFaceDescriptors();
    return rs.filter(x => x.detection.box.width >= MIN_FACE).map(x => {
      const b = x.detection.box;
      return { score: x.detection.score, px: b, box: { x: b.x / cv.width, y: b.y / cv.height, w: b.width / cv.width, h: b.height / cv.height }, d: Array.from(x.descriptor) };
    });
  }
  const dist = (a, b) => { let t = 0; for (let i = 0; i < a.length; i++) { const x = a[i] - b[i]; t += x * x; } return Math.sqrt(t); };
  const nearest = (d, samples) => Math.min(...samples.map(s => dist(d, s.d)));
  // Draws a square crop around a face (box as fractions) onto a canvas.
  function drawFace(target, img, box, pad = 0.35) {
    const W = img.width, H = img.height;
    const s = Math.max(box.w * W, box.h * H) * (1 + pad * 2);
    const cx = (box.x + box.w / 2) * W, cy = (box.y + box.h / 2) * H;
    target.width = target.height = 160;
    const g = target.getContext('2d'); g.fillStyle = '#e9eaee'; g.fillRect(0, 0, 160, 160);
    g.drawImage(img, cx - s / 2, cy - s / 2, s, s, 0, 0, 160, 160);
  }

  const fmtDate = x => (x ? new Date(x).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }) : '');
  const photoDate = d => (d ? new Date(d + 'T12:00:00').toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }) : '');

  // ---------- employee: #/findme ----------
  let scan = null;   // the running photo check, so leaving the page stops it
  function stopScan() { if (scan) scan.stop = true; scan = null; }

  async function vFind() {
    stopScan();
    const { get, esc, main, band } = C();
    const d = await get('/findme');
    if (!d.available) { main.innerHTML = '<div class="panel"><h1>Not Available</h1><p class="muted">Find Me isn\'t switched on right now.</p><a class="btn ghost" href="#/gallery">Photo gallery</a></div>'; return; }
    const head = band('<h1>Find Me</h1><p>Find photos of you in the gallery.</p>') + `<div class="fm-wrap">${d.live ? '' : '<div class="fm-test">Testing mode: only Administrators and Marketing can see Find Me right now.</div>'}`;
    if (!d.consent && !d.paper) return paintTerms(head, d);
    if (!d.consent || (!d.samples && !d.named)) return paintSelfie(head, d);
    return paintPhotos(head, d);
  }

  const esc = s => C().esc(s);
  const TERMS = d => `<div class="fm-terms"><b>What Find Me does, in plain words</b><ul>
    ${d.paper ? `<li>This is covered by ${esc(d.paper.document)}, which you agreed to as a CNB employee.</li>` : ''}
    <li>You take one selfie. Your phone turns your face into a list of 128 numbers (a "face template"). <b>The selfie itself never leaves your phone</b> and is never saved.</li>
    <li>The 128 numbers are a biometric identifier under Texas law. They're stored encrypted in the app, used only to find you in CNB's photo gallery, and <b>never sold, shared or sent to any outside company</b>.</li>
    <li>Your phone checks gallery photos and tells the app which ones look like you. Other people's faces are compared on your phone and thrown away, never saved.</li>
    <li>Your Photos of You list is yours. Nobody ever sees your face template. When Photo Search is on, people CNB allows (Administrators, and any groups or people they add) can look up the gallery photos you're in for a stated reason, such as a retirement or recognition. Every search is logged with who searched and why.</li>
    <li>It can be wrong. If a photo isn't you, tap "That's not me" and an administrator will check it. Photos stay in your list until they do.</li>
    <li><b>Deleting:</b> your face template and matches are deleted when you leave CNB, after 12 months without using Find Me, or if CNB stops using Find Me. HR can also have them deleted.</li>
    <li>Questions: ask HR or Eddie Montoya. Terms version ${d.termsVersion}.</li></ul></div>`;

  function paintTerms(head, d) {
    const { main, api, toast } = C();
    main.innerHTML = head + `<div class="fm-step"><h2>Before You Start</h2>${TERMS(d)}
      <label style="display:flex;gap:10px;align-items:flex-start;margin:14px 0"><input type="checkbox" id="fmOk" style="width:24px;height:24px;flex:none"> <span>I read this and I agree to let CNB create and store my face template for Find Me.</span></label>
      <div class="btnrow"><button class="btn red" id="fmAgree" type="button">Turn on Find Me</button><a class="btn ghost" href="#/gallery">No thanks</a></div></div></div>`;
    document.getElementById('fmAgree').addEventListener('click', async () => {
      if (!document.getElementById('fmOk').checked) return toast('Check the box to agree, or tap No thanks.');
      try { await api('POST', '/findme/consent', { agree: true, termsVersion: d.termsVersion }); vFind(); } catch (err) { toast(err.message); }
    });
  }

  function paintSelfie(head, d, again) {
    const { main, api, toast, esc } = C();
    main.innerHTML = head + `<div class="fm-step"><h2>${again ? 'Take a New Selfie' : 'Take a Selfie'}</h2>
      ${d.paper && !d.consent ? `<p class="fm-note">Covered by ${esc(d.paper.document)}. Your selfie stays on your phone; only an encrypted face reading is saved. Photo Search lets approved people find gallery photos you're in, and every search is logged. <button class="linkbtn" id="fmMore" type="button">Details</button></p><div id="fmMoreBox"></div>` : ''}
      <p class="muted" style="margin-top:0">Face the camera in good light, no sunglasses. Just you in the picture. The photo stays on your phone.</p>
      <div class="fm-selfie"><canvas id="fmPrev" width="160" height="160" aria-label="Your face"></canvas>
        <div><label class="btn red" for="fmFile" style="cursor:pointer">Take selfie</label><input id="fmFile" type="file" accept="image/*" capture="user" hidden>
        <p id="fmMsg" class="muted" style="margin:8px 0 0"></p>
        <div class="btnrow" style="margin-top:8px"><button class="btn" id="fmUse" type="button" hidden>Use this</button>${again ? '<a class="btn ghost" href="#/findme">Cancel</a>' : ''}</div></div></div></div>
      </div>`;
    const msg = t => { document.getElementById('fmMsg').textContent = t; };
    const more = document.getElementById('fmMore'); if (more) more.addEventListener('click', () => { document.getElementById('fmMoreBox').innerHTML = TERMS(d); more.remove(); });
    let face = null;
    document.getElementById('fmFile').addEventListener('change', async e => {
      const f = e.target.files[0]; if (!f) return;
      face = null; document.getElementById('fmUse').hidden = true;
      try {
        await faceapi(msg);
        msg('Looking for your face…');
        const cv = await canvasFrom(f);
        const fs = await facesIn(cv);
        if (!fs.length) return msg('No face found. Try again closer, facing the camera, in good light.');
        if (fs.length > 1) return msg(`Found ${fs.length} faces. Please take a selfie with just you in it.`);
        if (fs[0].score < 0.8 || fs[0].px.width < 90) return msg('Your face is too small or unclear. Hold the phone closer and try again.');
        drawFace(document.getElementById('fmPrev'), cv, fs[0].box, 0.25);
        face = fs[0];
        msg('Got it. If this looks like you, tap Use this.');
        document.getElementById('fmUse').hidden = false;
      } catch (err) { msg('Something went wrong reading that photo. Try again.'); console.error(err); }
      e.target.value = '';
    });
    document.getElementById('fmUse').addEventListener('click', async () => {
      if (!face) return;
      try { await api('POST', '/findme/selfie', { descriptor: face.d }); toast('Saved. Now looking for you in the gallery.'); vFind(); } catch (err) { toast(err.message); }
    });
  }

  async function paintPhotos(head, d) {
    const { main, get, api, esc, toast } = C();
    const { photos } = await get('/findme/photos');
    const left = Math.max(0, d.total - d.checked);
    main.innerHTML = head + `
      ${d.samples ? `<div class="fm-step" id="fmScan"><h2>Checking the Gallery</h2>
        <div class="fm-prog"><i id="fmBar" style="width:${d.total ? Math.round(d.checked / d.total * 100) : 100}%"></i></div>
        <p class="muted" id="fmScanMsg" style="margin:0">${left ? `${left.toLocaleString('en-US')} photos left to check. Keep this page open; you can leave and pick up later.` : 'All caught up. New photos are checked the next time you open Find Me.'}</p>
        ${left ? '<div class="btnrow" style="margin-top:8px"><button class="btn red sm" id="fmGo" type="button">Check now</button></div>' : ''}</div>`
      : `<div class="fm-step"><h2>Find More Photos</h2><p class="muted" style="margin-top:0">These photos came from face groups an admin named. Add a selfie and your phone can find more.</p><button class="btn red sm" id="fmNew" type="button">Add a selfie</button></div>`}
      <div class="fm-step"><h2>Photos of You <small class="muted" style="font-size:1rem">(${photos.length})</small></h2>
        ${photos.length ? '<p class="muted" style="margin:0">These are the photos you\'re in. If one isn\'t you, tap "That\'s not me" and an administrator will check it.</p>' : '<p class="muted">None yet.</p>'}
        <div class="fm-grid" id="fmGrid">${photos.map((p, i) => `<div class="fm-ph" data-i="${i}"><button class="open" type="button" data-open="${i}" aria-label="Open photo"><img src="${esc(p.th)}" alt="" loading="lazy"></button>
          <small>${esc(photoDate(p.date))}</small>
          ${p.review === 'pending' ? '<div class="tag">Sent to an admin to check</div>' : p.review === 'kept' ? '<div class="tag">✓ You</div>' : `<div class="acts"><button data-not="${i}" type="button">That's not me</button></div>`}</div>`).join('')}</div></div>
      <div class="fm-step"><h2>Your Find Me Settings</h2>
        <p style="margin:0 0 6px">${d.consent.basis === 'in_app' ? `You agreed on ${esc(fmtDate(d.consent.at))}.` : `On since ${esc(fmtDate(d.consent.at))}${d.consent.basisDoc ? `, under ${esc(d.consent.basisDoc)}` : ''}.`} Using Find Me keeps your face data; after 12 months without use it's deleted.</p>
        <p class="muted" style="margin:0 0 10px">${d.samples} face sample${d.samples === 1 ? '' : 's'} saved (up to ${d.maxSamples}).</p>
        <p class="muted" style="margin:0 0 10px">Questions or concerns about Find Me? Talk to HR or the Community Connection team and we'll take care of it with you.</p>
        <div class="btnrow">${d.samples ? '<button class="btn ghost sm" id="fmNew" type="button">Take a new selfie</button>' : ''}<button class="btn ghost sm" id="fmTerms" type="button">Read the terms</button></div>
        <div id="fmTermsBox"></div></div></div>`;
    const by = id => document.getElementById(id);
    if (by('fmTerms')) by('fmTerms').addEventListener('click', () => { by('fmTermsBox').innerHTML = TERMS(d); });
    document.querySelectorAll('#fmNew').forEach(b => b.addEventListener('click', () => paintSelfie(head, d, true)));
    by('fmGrid').addEventListener('click', async e => {
      const o = e.target.closest('[data-open]'), me = e.target.closest('[data-me]'), no = e.target.closest('[data-not]');
      if (o) { const p = photos[Number(o.dataset.open)]; const ov = document.createElement('div'); ov.className = 'fm-big'; ov.innerHTML = `<img src="${esc(p.src)}" alt=""><button class="btn ghost sm" type="button">Close</button>`; ov.addEventListener('click', () => ov.remove()); document.body.appendChild(ov); return; }
      if (no) {
        try { await api('POST', '/findme/photos/answer', { key: photos[Number(no.dataset.not)].key, answer: 'not_me' }); no.closest('.acts').outerHTML = '<div class="tag">Sent to an admin to check</div>'; toast('Thanks. An administrator will check this photo.'); } catch (err) { toast(err.message); }
        return;
      }
      if (me) {
        const p = photos[Number(me.dataset.me)];
        me.disabled = true; me.textContent = 'Saving…';
        // Add this face as another sample: find the face in the photo closest to the person's own samples.
        let descriptor = null;
        try {
          if (d.samples && d.samples < d.maxSamples) {
            const mine = (await get('/findme/me')).samples;
            const fs = await facesIn(await canvasFrom(p.src));
            const best = fs.map(f => ({ f, x: nearest(f.d, mine) })).sort((a, b) => a.x - b.x)[0];
            if (best && best.x <= d.threshold) descriptor = best.f.d;
          }
        } catch (err) { console.error(err); }
        try { const r = await api('POST', '/findme/photos/answer', { key: p.key, answer: 'me', descriptor }); me.closest('.acts').outerHTML = '<div class="tag">✓ You</div>'; if (r.added) { d.samples++; toast('Thanks. Added as another sample to find you better.'); } } catch (err) { toast(err.message); me.disabled = false; me.textContent = 'That\'s me'; }
      }
    });
    if (by('fmGo')) by('fmGo').addEventListener('click', () => runScan(d));
    if (d.samples && left) runScan(d);
  }

  // Checks gallery photos in batches. Only the photo address, and the distance for photos that matched, go to the server.
  async function runScan(d) {
    if (scan && !scan.stop) return;
    const { get, api } = C();
    const me = scan = { stop: false };
    const msg = t => { const el = document.getElementById('fmScanMsg'); if (el) el.textContent = t; };
    const bar = n => { const el = document.getElementById('fmBar'); if (el) el.style.width = Math.round(n / Math.max(1, d.total) * 100) + '%'; };
    const go = document.getElementById('fmGo'); if (go) go.hidden = true;
    try {
      await faceapi(msg);
      const mine = (await get('/findme/me')).samples;
      let found = 0; let done = d.checked;
      for (;;) {
        if (me.stop) return;
        const t = await get('/findme/todo');
        if (!t.photos.length) break;
        const checked = []; const matches = [];
        for (const p of t.photos) {
          if (me.stop) break;
          try {
            const fs = await facesIn(await canvasFrom(p.key));
            const best = fs.length ? Math.min(...fs.map(f => nearest(f.d, mine))) : 9;
            if (best <= d.threshold) matches.push({ key: p.key, distance: Math.round(best * 1000) / 1000 });
          } catch (err) { console.error(err); }
          checked.push(p.key); done++; bar(done);
          msg(`Checked ${done.toLocaleString('en-US')} of ${d.total.toLocaleString('en-US')} photos${found + matches.length ? `, found you in ${found + matches.length}` : ''}…`);
        }
        if (checked.length) { const r = await api('POST', '/findme/results', { checked, matches }); found += r.matched; }
        if (me.stop) return;
      }
      if (scan === me) { scan = null; msg(found ? `Done. Found you in ${found} more photo${found === 1 ? '' : 's'}.` : 'Done. All caught up.'); if (found) setTimeout(() => { if (location.hash === '#/findme') vFind(); }, 1200); }
    } catch (err) { msg('Checking stopped: ' + (err.message || 'something went wrong') + '. Tap Check now to try again.'); if (go) go.hidden = false; console.error(err); if (scan === me) scan = null; }
  }

  // ---------- face groups: #/admin/faces ----------
  const imgCache = new Map();
  function img(src) { if (!imgCache.has(src)) imgCache.set(src, canvasFrom(src).catch(() => null)); if (imgCache.size > 120) imgCache.delete(imgCache.keys().next().value); return imgCache.get(src); }
  let grun = null;
  async function vFaces() {
    const { get, main, esc, band, I, can } = C();
    const [al, gr, pp] = await Promise.all([get('/admin/findme/albums'), get('/admin/findme/groups'), get('/admin/findme/people')]);
    const open = gr.groups.filter(g => !g.employee_id), named = gr.groups.filter(g => g.employee_id);
    // Faces seen only once are folded away: groups of 2 or more are the quickest wins.
    const multi = open.filter(g => g.faces > 1), single = open.filter(g => g.faces <= 1);
    const people = pp.people;
    const days = x => Math.max(0, Math.ceil((Date.parse(x) - Date.now()) / 864e5));
    const card = g => `<div class="fm-group ${g.employee_id ? 'named' : ''}" data-g="${g.id}">
      <div class="fm-faces">${g.sample.map(f => `<div class="fm-face"><canvas data-photo="${esc(f.photo)}" data-box='${esc(JSON.stringify(f.box))}' width="160" height="160"></canvas><button type="button" data-rmface="${f.id}" title="Not the same person" aria-label="Remove this face">×</button><button type="button" class="linkbtn fm-who" data-whoface="${f.id}">Who is this?</button></div>`).join('')}</div>
      <p class="meta">${g.faces} face${g.faces === 1 ? '' : 's'}${g.employee_id ? '' : ` · deleted in ${days(g.expires)} days unless named`}</p>
      ${g.employee_id ? `<p style="margin:0 0 6px"><b>${esc(g.name)}</b></p><button class="linkbtn" type="button" data-unname="${g.id}">Remove name and delete these faces</button>`
        : `${g.suggest ? `<p style="margin:0 0 6px;font-size:.9rem">Looks like <b>${esc(g.suggest.name)}</b> <small class="muted">(from their headshot)</small></p>` : ''}<form class="who" data-name="${g.id}"><input class="input" list="fmPeople" name="who" placeholder="Who is this?" aria-label="Who is this?" value="${g.suggest ? esc(g.suggest.name) : ''}"${g.suggest ? ` data-sid="${g.suggest.employee_id}"` : ''}><button class="btn red sm" type="submit">${g.suggest ? 'Yes, name' : 'Name'}</button></form>
           <p style="margin:6px 0 0"><button class="linkbtn" type="button" data-dismiss="${g.id}">Not an employee: don't keep</button></p>`}</div>`;
    main.innerHTML = `<a class="back" href="#/admin">${I.left}Admin Desk</a>` + band('<h1>Face Groups</h1><p>Find faces in event albums, then name each group. Named people see these photos in Find Me.</p>')
      + `<div class="fm-wrap" style="max-width:1100px">
      <div class="fm-step"><h2>1. Find Faces in Albums</h2>
        <p class="muted" style="margin-top:0">Your browser finds the faces. Only the face readings go to the app (photos stay where they are), and nothing goes to any outside company. Look-alike faces are grouped together. Faces nobody names are deleted after ${gr.keepDays} days. Big albums take a few minutes: keep this page open.</p>
        ${al.albums.length ? `<div class="fm-albums">${al.albums.map(a => `<label><input type="checkbox" value="${esc(a.id)}" ${a.scanned ? '' : 'checked'}><span style="flex:1"><b>${esc(photoDate(a.date) || 'No date')}</b> · ${esc(a.title)}${a.draft ? ' <span class="pill">Draft</span>' : ''}<br><small class="muted">${a.count} photos · ${esc(a.market)}${a.scanned ? ' · already checked' : ''}</small></span></label>`).join('')}</div>
        ${al.albums.some(a => a.draft) ? '<p class="muted" style="margin:6px 0 0;font-size:.88rem">Draft albums can be checked and named now. Their photos show in people\'s Photos of You once the album is published.</p>' : ''}
        <div class="btnrow" style="margin-top:10px"><button class="btn red" id="fmRun" type="button">Find faces</button></div>`
        : `<div class="fm-note"><b>No albums yet.</b> Upload the event photos first (draft albums are fine), then come back here to find faces.${can('photos.manage') ? ' <a href="#/admin/photos">Go to Event Photos</a>' : ''}</div>`}
        <div id="fmRunBox"></div></div>
      <div class="fm-step"><h2>2. Name the Groups <small class="muted" style="font-size:1rem">(${open.length} to name)</small></h2>
        <p class="muted" style="margin-top:0">Type a name and pick from the list. Tap × on a face that isn't the same person.</p>
        <div class="fm-groups">${multi.map(card).join('') || (single.length ? '<p class="muted">No look-alike groups yet. Faces seen only once are below.</p>' : '<p class="muted">Nothing to name. Find faces in an album first.</p>')}</div>
        ${single.length ? `<details class="fm-single" style="margin-top:12px"><summary style="cursor:pointer;min-height:44px;display:flex;align-items:center;font-weight:700;color:var(--navy)">Faces seen only once (${single.length})</summary><div class="fm-groups">${single.map(card).join('')}</div></details>` : ''}</div>
      ${named.length ? `<div class="fm-step"><h2>Named <small class="muted" style="font-size:1rem">(${named.length})</small></h2><div class="fm-groups">${named.map(card).join('')}</div></div>` : ''}
      <datalist id="fmPeople">${people.filter(p => !p.opted_out).map(p => `<option value="${esc(p.name)}${p.place ? ' (' + esc(p.place) + ')' : ''}"></option>`).join('')}</datalist></div>`;
    paintCrops();
    wireFaces(people);
    const fold = main.querySelector('.fm-single'); if (fold) fold.addEventListener('toggle', paintCrops);
  }
  async function paintCrops() {
    for (const cv of document.querySelectorAll('canvas[data-photo]')) {
      if (cv.dataset.done || !cv.offsetParent) continue;
      cv.dataset.done = '1';
      const im = await img(cv.dataset.photo);
      if (im && cv.isConnected) drawFace(cv, im, JSON.parse(cv.dataset.box));
    }
  }
  function wireFaces(people) {
    const { api, toast, ask, main } = C();
    const pick = v => people.find(p => `${p.name}${p.place ? ' (' + p.place + ')' : ''}` === v) || people.filter(p => p.name.toLowerCase() === v.trim().toLowerCase()).slice(0, 2).reduce((a, p, i, l) => (l.length === 1 ? p : a), null);
    main.querySelectorAll('form[data-name]').forEach(f => f.addEventListener('submit', async e => {
      e.preventDefault();
      const p = (f.who.dataset.sid && people.find(x => String(x.id) === f.who.dataset.sid && x.name === f.who.value)) || pick(f.who.value);
      if (!p) return toast('Pick a name from the list.');
      try { const r = await api('PUT', '/admin/findme/groups/' + f.dataset.name, { employee_id: p.id }); toast(r.merged ? `Added to ${r.name}'s faces.` : `Named ${r.name}.`); vFaces(); } catch (err) { toast(err.message); }
    }));
    main.querySelector('.fm-wrap').addEventListener('click', async e => {
      const rm = e.target.closest('[data-rmface]'), dm = e.target.closest('[data-dismiss]'), un = e.target.closest('[data-unname]');
      const wf = e.target.closest('[data-whoface]');
      if (wf) {
        const box = wf.closest('.fm-face');
        if (box.querySelector('form')) return;
        box.insertAdjacentHTML('beforeend', `<form class="fm-whof"><input class="input sm" list="fmPeople" name="who" placeholder="Employee name" aria-label="Who is this face?"><button class="btn red sm" type="submit">Move</button></form>`);
        const fm = box.querySelector('form'); fm.who.focus();
        fm.addEventListener('submit', async ev => {
          ev.preventDefault();
          const p = pick(fm.who.value);
          if (!p) return toast('Pick a name from the list.');
          try { const r = await api('PUT', '/admin/findme/faces/' + wf.dataset.whoface, { employee_id: p.id }); toast(`Moved to ${r.name}.`); vFaces(); } catch (err) { toast(err.message); }
        });
        return;
      }
      if (rm) { try { await api('DELETE', '/admin/findme/faces/' + rm.dataset.rmface); rm.closest('.fm-face').remove(); } catch (err) { toast(err.message); } }
      if (dm || un) {
        if (un && !(await ask('Remove the name and delete these faces? The person\'s matches from this group are removed too.', { yes: 'Remove' }))) return;
        try { await api('DELETE', '/admin/findme/groups/' + (dm || un).dataset[dm ? 'dismiss' : 'unname']); (dm || un).closest('.fm-group').remove(); toast('Deleted.'); } catch (err) { toast(err.message); }
      }
      if (e.target.id === 'fmRun') runGroups();
    });
  }
  // Reads every face in the chosen albums (up to 50 per run) and sends them to the app, 10 photos at a time. Used by
  // Face Groups and, since Dec 16 2026, automatically right after event photos are uploaded.
  async function scanAlbums(ids, msg, me = { stop: false }, alive = () => true, bar = () => {}) {
    const { get, api } = C();
    await faceapi(msg);
    let n = 0, faces = 0;
    for (let s0 = 0; s0 < ids.length; s0 += 50) {
      if (me.stop || !alive()) break;
      const part = ids.slice(s0, s0 + 50);
      const { run } = await api('POST', '/admin/findme/runs', { albums: part });
      const photos = [];
      for (const id of part) photos.push(...(await get(`/admin/findme/albums/${encodeURIComponent(id)}/photos`)).photos);
      let k = 0, batch = { photos: [], faces: [] };
      const flush = async () => { if (!batch.photos.length) return; const r = await api('POST', `/admin/findme/runs/${run}/faces`, batch); faces += r.faces; batch = { photos: [], faces: [] }; };
      for (const p of photos) {
        if (me.stop || !alive()) break;
        try {
          const fs = await facesIn(await canvasFrom(p.key));
          batch.photos.push(p.key);
          fs.forEach(f => batch.faces.push({ photo: p.key, box: f.box, descriptor: f.d }));
        } catch (err) { console.error(err); }
        n++; k++;
        bar(Math.round(k / photos.length * 100));
        msg(`Photo ${k} of ${photos.length}…`);
        if (batch.photos.length >= 10) await flush();
      }
      await flush();
    }
    return { n, faces };
  }
  async function runGroups() {
    const { get, api, toast } = C();
    const ids = [...document.querySelectorAll('.fm-albums input:checked')].map(x => x.value);
    if (!ids.length) return toast('Pick at least one album.');
    if (grun && !grun.stop) return toast('Already running.');
    const me = grun = { stop: false };
    const box = document.getElementById('fmRunBox');
    box.innerHTML = '<div class="fm-prog"><i id="fmGBar" style="width:0"></i></div><p class="muted" id="fmGMsg" style="margin:0"></p><button class="btn ghost sm" id="fmStop" type="button" style="margin-top:6px">Stop</button>';
    const msg = t => { const el = document.getElementById('fmGMsg'); if (el) el.textContent = t; };
    document.getElementById('fmStop').addEventListener('click', () => { me.stop = true; msg('Stopping after this photo…'); });
    try {
      const { n, faces } = await scanAlbums(ids, msg, me, () => !!document.getElementById('fmRunBox'), pct => { const b = document.getElementById('fmGBar'); if (b) b.style.width = pct + '%'; });
      grun = null;
      toast(`Done: ${n} photos, ${faces} faces.`);
      if (location.hash === '#/admin/faces') vFaces();
    } catch (err) { grun = null; msg('Stopped: ' + err.message); console.error(err); }
  }

  // ---------- Administrators: #/admin/findme ----------
  const ACT = { 'findme.consented': 'Started Find Me', 'findme.renewed': 'Renewed', 'findme.enrolled': 'Took a selfie', 'findme.checked': 'Checked photos', 'findme.confirmed': 'That\'s me', 'findme.search': 'Photo search', 'findme.search_download': 'Photo search ZIP', 'findme.search_settings': 'Photo search access', 'findme.face_assigned': 'Moved a face', 'findme.profile_face': 'Headshot face',
    'findme.not_me': '"That\'s not me" report', 'findme.report_decided': 'Decided a "not me" report', 'findme.deleted': 'Face data deleted', 'findme.deleted_all': 'Deleted everyone\'s face data', 'findme.settings': 'Settings changed',
    'findme.group_run': 'Found faces in albums', 'findme.group_named': 'Named a face group', 'findme.group_deleted': 'Deleted a face group', 'findme.face_removed': 'Removed a face from a group',
    'findme.unnamed_deleted': 'Unnamed faces deleted (30 days)' };
  async function vAdmin() {
    const { get, main, esc, api, toast, ask, I } = C();
    const d = await get('/admin/findme');
    const s = d.settings, st = d.stats, cb = s.consent_basis || {};
    const why = { withdrawn: 'turned it off', admin_removed: 'deleted by an admin', expired: '12 months unused', left: 'left CNB', not_a_tester: 'not a tester', feature_off: 'feature off 30 days', no_consent: 'no consent', admin_deleted_all: 'admin deleted all' };
    const detail = x => { const dd = x.detail || {}; if (x.action === 'findme.settings') return `on: ${dd.enabled ? 'yes' : 'no'}, everyone: ${dd.live ? 'yes' : 'no'}, groups: ${dd.grouping ? 'yes' : 'no'}, strictness ${dd.threshold}`;
      if (x.action === 'findme.deleted') return `${esc(why[dd.reason] || dd.reason || '')}${dd.samples != null ? ` · ${dd.samples} samples, ${dd.matches} matches${dd.groups ? `, ${dd.groups} groups` : ''}` : ''}`;
      if (x.action === 'findme.checked') return `${dd.photos} photos, ${dd.matched} matched`;
      if (x.action === 'findme.group_named') return `${dd.faces} faces${dd.merged ? ' (merged)' : ''}`;
      return ''; };
    main.innerHTML = `<a class="back" href="#/admin">${I.left}Admin Desk</a><h1>Find Me (Face Recognition)</h1>
      <p class="muted">Employees find photos of themselves in the gallery. Face templates are biometric identifiers under Texas law (Bus. &amp; Com. Code §503.001): consent first, no selling or sharing, reasonable care, and deleting on time.</p>
      <div class="detail even">
      <form class="panel" id="fmSet"><h2>Switches</h2>
        <label class="fm-sw"><input type="checkbox" name="enabled" ${s.enabled ? 'checked' : ''}><span><b>Find Me is on</b><br><small class="muted">Off hides everything. Face data is kept 30 days after switching off (in case it's a pause), then deleted.</small></span></label>
        <label class="fm-sw"><input type="checkbox" name="live" ${s.live ? 'checked' : ''}><span><b>Open to every employee</b><br><small class="muted">Unchecked = testing mode: only Administrators and Marketing see Find Me.</small></span></label>
        <label class="fm-sw"><input type="checkbox" name="grouping" ${s.grouping ? 'checked' : ''}><span><b>Face groups</b> (Marketing and Administrators)<br><small class="muted">Find every face in chosen albums and name the groups. Needs the consent basis below. Turning this off deletes faces nobody has named.</small></span></label>
        <h2 style="margin-top:14px">Consent on File</h2>
        <p class="muted" style="margin-top:0">The policy or signed form that covers face recognition (now the Employee Personnel Policy). With it named here, employees see a one-line notice and go straight to the selfie, and face groups can be turned on. Leave it empty and employees check "I agree" in the app instead.</p>
        <div class="field"><label for="fmDoc">Form or policy</label><input class="input" id="fmDoc" name="document" maxlength="300" value="${esc(cb.document || '')}"></div>
        <div class="field"><label for="fmDated">Dated</label><input class="input" id="fmDated" name="dated" type="date" value="${esc(cb.dated || '')}"></div>
        <div class="field"><label for="fmNote">Note</label><textarea class="input" id="fmNote" name="note" rows="3" maxlength="500">${esc(cb.note || '')}</textarea></div>
        ${cb.recorded_by ? `<small class="muted">Recorded by ${esc(cb.recorded_by)}${cb.recorded_at ? ' on ' + esc(fmtDate(cb.recorded_at)) : ''}</small>` : ''}
        <h2 style="margin-top:14px">Match Strictness</h2>
        <div class="field"><label for="fmTh">How close a face must be (lower = stricter): <b id="fmThV">${Number(s.threshold).toFixed(2)}</b></label><input id="fmTh" name="threshold" type="range" min="0.35" max="0.6" step="0.01" value="${s.threshold}" style="width:100%"></div>
        <small class="muted">0.50 is the starting point. Lower it if people report "Not me" often; raise it if people are missed.</small>
        <div class="btnrow" style="margin-top:12px"><button class="btn red" type="submit">Save</button></div>
        ${s.updated_at ? `<small class="muted">Last changed ${esc(fmtDate(s.updated_at))} by ${esc(s.updated_by || '')}</small>` : ''}</form>
      <div><div class="panel"><h2>Right Now</h2><div class="fm-stats">
        <div><b>${st.active}</b><small>people with Find Me on</small></div><div><b>${st.enrolled}</b><small>took a selfie</small></div>
        <div><b>${st.matches}</b><small>photo matches</small></div><div><b>${st.confirmed}</b><small>confirmed "That's me"</small></div>
        <div><b>${st.not_me}</b><small>"Not me" answers</small></div><div><b>${st.withdrawn}</b><small>ended (left, deleted, unused)</small></div>
        <div><b>${st.named_groups}</b><small>named face groups</small></div><div><b>${st.open_groups}</b><small>groups to name</small></div>
        <div><b>${st.faces}</b><small>faces stored</small></div><div><b>${st.optouts}</b><small>said don't recognize me</small></div></div>
        ${s.grouping && s.enabled ? '<a class="btn ghost sm" href="#/admin/faces">Open face groups</a>' : ''}</div>
        <div class="panel"><h2>Delete All Face Data</h2><p class="muted" style="margin-top:0">Deletes every face template, match and face group now (for example, when the test ends or Legal asks). Consent records stay.</p>
          <button class="btn ghost sm" id="fmWipe" type="button">Delete everything</button></div>
        <div class="panel"><h2>How It's Built</h2><p class="muted" style="margin:0">Model: ${esc(d.model)} (open source, MIT license), runs in each person's browser. Selfies and photos are never uploaded for this. Templates are stored encrypted. Face data is deleted after ${Math.round(d.limits.expireDays / 30)} months without use, when someone leaves, or by an admin here.</p></div></div></div>
      <div class="panel"><h2>Consent Records</h2><p class="muted" style="margin-top:0">Who has Find Me on, under what consent, and when it ended. No face data is shown here. Employees can't delete their own face data (personnel policy); delete it here if HR asks.</p>
        <table class="fm-log"><thead><tr><th>Person</th><th>How</th><th>Since</th><th>Ends</th><th>Ended</th><th></th></tr></thead><tbody>${d.people.map(p => `<tr><td>${esc(p.name)}</td><td>${{ company: 'Named in a face group', profile: 'Headshot (profile photo)', paper: 'Paper form (took own selfie)', in_app: 'Agreed in app' }[p.basis] || esc(p.basis)}</td><td>${esc(fmtDate(p.consented_at))}</td><td>${p.withdrawn_at ? '' : esc(fmtDate(p.expires_at))}</td><td>${p.withdrawn_at ? `${esc(fmtDate(p.withdrawn_at))} (${esc(why[p.ended_reason] || p.ended_reason || '')})` : ''}</td><td>${p.withdrawn_at ? '' : `<button class="linkbtn" type="button" data-del="${p.employee_id}" data-name="${esc(p.name)}">Delete face data</button>`}</td></tr>`).join('') || '<tr><td colspan="6" class="muted">None yet.</td></tr>'}</tbody></table></div>
      <div id="fmReportBox"></div>
      <div id="fmSearchBox"></div>
      <div class="panel"><h2>Activity Log</h2><table class="fm-log"><tbody>${d.log.map(x => `<tr><td>${esc(new Date(x.created_at).toLocaleString('en-US', { dateStyle: 'short', timeStyle: 'short' }))}</td><td>${esc(x.who || 'Automatic')}</td><td>${esc(ACT[x.action] || x.action)}</td><td>${detail(x)}</td></tr>`).join('') || '<tr><td class="muted">Nothing yet.</td></tr>'}</tbody></table></div>`;
    reportPanel(document.getElementById('fmReportBox'));
    searchPanel(document.getElementById('fmSearchBox'));
    const f = document.getElementById('fmSet');
    f.threshold.addEventListener('input', () => { document.getElementById('fmThV').textContent = Number(f.threshold.value).toFixed(2); });
    f.addEventListener('submit', async e => {
      e.preventDefault();
      const b = { enabled: f.enabled.checked, live: f.live.checked, grouping: f.grouping.checked, threshold: Number(f.threshold.value), consent_basis: { document: f.document.value, dated: f.dated.value, note: f.note.value } };
      if (s.grouping && !b.grouping && st.open_groups && !(await ask(`Turn off face groups? The ${st.open_groups} group${st.open_groups === 1 ? '' : 's'} nobody has named will be deleted.`, { yes: 'Turn off' }))) return;
      try { await api('PUT', '/admin/findme', b); toast('Saved.'); vAdmin(); } catch (err) { toast(err.message); }
    });
    main.querySelectorAll('[data-del]').forEach(b => b.addEventListener('click', async () => {
      if (!(await ask(`Delete ${b.dataset.name}'s face template, matches and named face groups now?`, { yes: 'Delete' }))) return;
      try { await api('POST', `/admin/findme/people/${b.dataset.del}/delete`); toast('Deleted.'); vAdmin(); } catch (err) { toast(err.message); }
    }));
    document.getElementById('fmWipe').addEventListener('click', async () => {
      if (!(await ask('Delete every face template, match and face group now? This can\'t be undone.', { yes: 'Delete everything' }))) return;
      try { const r = await api('POST', '/admin/findme/delete-all', { confirm: 'DELETE' }); toast(`Deleted face data for ${r.people} people.`); vAdmin(); } catch (err) { toast(err.message); }
    });
  }

  // ---------- Photo search: every photo someone is in (#/findme/search) ----------
  async function vSearch() {
    const { get, api, main, esc, toast, band, I } = C();
    const d = await get('/findme/search');
    main.innerHTML = `<a class="back" href="#/gallery">${I.left}Gallery</a>` + band('<h1>Photo Search</h1><p>Find every gallery photo someone is in, for a retirement, a recognition or a recap.</p>')
      + `<div class="fm-wrap" style="max-width:1100px"><form class="fm-step" id="fsF">
        <p class="muted" style="margin-top:0">Each search is logged with your name and the reason. Use it only for the reason you pick.</p>
        <div class="formgrid"><div class="field"><label for="fsWho">Employee</label><input class="input" id="fsWho" list="fsPeople" autocomplete="off" placeholder="Start typing a name"></div>
          <div class="field"><label for="fsWhy">Reason</label><select class="input" id="fsWhy"><option value="">Pick one</option>${Object.entries(d.reasons).map(([k, v]) => `<option value="${k}">${esc(v)}</option>`).join('')}</select></div>
          <div class="field"><label for="fsNote">Note <small class="muted">(required for Other)</small></label><input class="input" id="fsNote" maxlength="200"></div></div>
        <div class="btnrow"><button class="btn red" type="submit">Search</button></div></form>
        <datalist id="fsPeople">${d.people.map(p => `<option value="${esc(p.name)}${p.place ? ' (' + esc(p.place) + ')' : ''}${p.active ? '' : ' (former)'}"></option>`).join('')}</datalist>
        <div id="fsOut"></div></div>`;
    const label = p => `${p.name}${p.place ? ' (' + p.place + ')' : ''}${p.active ? '' : ' (former)'}`;
    const f = document.getElementById('fsF');
    f.addEventListener('submit', async e => {
      e.preventDefault();
      const v = document.getElementById('fsWho').value.trim();
      const p = d.people.find(x => label(x) === v) || (d.people.filter(x => x.name.toLowerCase() === v.toLowerCase()).length === 1 ? d.people.find(x => x.name.toLowerCase() === v.toLowerCase()) : null);
      if (!p) return toast('Pick a name from the list.');
      const why = { reason: document.getElementById('fsWhy').value, note: document.getElementById('fsNote').value };
      try {
        const r = await api('POST', `/findme/search/${p.id}`, why);
        const out = document.getElementById('fsOut');
        out.innerHTML = `<div class="fm-step"><h2>${esc(r.name)} <small class="muted" style="font-size:1rem">(${r.photos.length} photo${r.photos.length === 1 ? '' : 's'})</small></h2>
          ${r.photos.length ? '<p class="muted" style="margin-top:0">Includes photos they confirmed, faces named in Face Groups, and close matches to their headshot or selfie. Check before you use them.</p><div class="btnrow"><button class="btn red sm" id="fsZip" type="button">Download all (ZIP)</button></div>' : '<p class="muted">No photos found yet. Faces are found when Marketing runs Face Groups on an album, or when the person uses Find Me.</p>'}
          <div class="fm-grid">${r.photos.map(x => `<div class="fm-ph"><a class="open" href="${esc(x.key)}" target="_blank" rel="noopener"><img src="${esc(x.th)}" alt="" loading="lazy"></a><small>${esc(photoDate(x.date))}${x.title ? ' · ' + esc(x.title) : ''}${x.confirmed ? ' · ✓ confirmed' : x.sure ? '' : ' · maybe'}</small></div>`).join('')}</div></div>`;
        const z = document.getElementById('fsZip');
        if (z) z.addEventListener('click', async () => {
          z.disabled = true; z.textContent = 'Preparing…';
          try {
            const res = await fetch(`/api/findme/search/${p.id}/zip`, { method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json', 'x-requested-with': 'cc' }, body: JSON.stringify(why) });
            if (!res.ok) throw new Error('Download failed.');
            const url = URL.createObjectURL(await res.blob());
            const a = document.createElement('a'); a.href = url; a.download = `${r.name} photos.zip`; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 2000);
          } catch (err) { toast(err.message); }
          z.disabled = false; z.textContent = 'Download all (ZIP)';
        });
      } catch (err) { toast(err.message); }
    });
  }
  // Administrators: who may use Photo Search (panel on #/admin/findme).
  // "That's not me" reports: an administrator decides. Many reports from one person stand out (shy untagging).
  async function reportPanel(el) {
    const { get, api, toast } = C();
    let rs;
    try { rs = (await get('/admin/findme/reports')).reports; } catch (err) { el.innerHTML = ''; return; }
    const open = rs.filter(r => r.review === 'pending'), done = rs.filter(r => r.review !== 'pending').slice(0, 30);
    const when = t => t ? new Date(t).toLocaleString('en-US', { dateStyle: 'short', timeStyle: 'short' }) : '';
    el.innerHTML = `<div class="panel"><h2>"That's Not Me" Reports ${open.length ? `<span class="pill">${open.length} to check</span>` : ''}</h2>
      <p class="muted" style="margin-top:0">Find Me counts every match as the person. "That's not me" doesn't untag anyone: it comes here. Check the photo, then choose. People with many reports are flagged so shy untagging stands out.</p>
      ${open.length ? `<div class="fm-grid">${open.map((r, i) => `<div class="fm-ph"><a href="${esc(r.photo)}" target="_blank" rel="noopener"><img src="${esc(r.th)}" alt="" loading="lazy"></a>
        <small><b>${esc(r.name)}</b> · ${esc(when(r.reported_at))}<br>${r.reports_90d} report${r.reports_90d === 1 ? '' : 's'} in 90 days${r.reports_90d >= 5 ? ' <b style="color:var(--red)">· check with them</b>' : ''}</small>
        <div class="acts"><button data-rep="${i}" data-dec="not_them" type="button">Not them</button><button class="yes" data-rep="${i}" data-dec="them" type="button">It is them</button></div></div>`).join('')}</div>` : '<p class="muted">Nothing to check.</p>'}
      ${done.length ? `<details style="margin-top:8px"><summary>Decided (${done.length})</summary><table class="fm-log"><tbody>${done.map(r => `<tr><td>${esc(when(r.reviewed_at))}</td><td>${esc(r.name)}</td><td>${r.review === 'kept' ? 'It is them (kept)' : 'Not them (removed)'}</td><td>${esc(r.reviewed_by || '')}</td></tr>`).join('')}</tbody></table></details>` : ''}</div>`;
    el.querySelectorAll('[data-rep]').forEach(b => b.addEventListener('click', async () => {
      const r = open[Number(b.dataset.rep)];
      try { await api('PUT', '/admin/findme/reports', { employee_id: r.employee_id, photo: r.photo, decision: b.dataset.dec }); toast('Saved.'); reportPanel(el); } catch (err) { toast(err.message); }
    }));
  }
  async function searchPanel(el) {
    const { get, api, esc, toast } = C();
    const [d, pp] = await Promise.all([get('/admin/findme/search'), get('/admin/findme/people').catch(() => ({ people: [] }))]);
    const s = d.settings; let allow = d.allow.slice(), deny = d.deny.slice();
    const people = pp.people;
    const RA = { 'findme.search': 'Searched', 'findme.search_download': 'Downloaded ZIP', 'findme.search_settings': 'Changed who can search' };
    const chips = (list, k) => list.map(p => `<span class="pill">${esc(p.name)} <button type="button" class="linkbtn" data-rm${k}="${p.id}" aria-label="Remove ${esc(p.name)}">×</button></span>`).join(' ') || '<small class="muted">Nobody.</small>';
    const paint = () => {
      el.innerHTML = `<div class="panel"><h2>Photo Search</h2>
        <p class="muted" style="margin-top:0">Lets someone pick any employee and see (and download) every gallery photo they're in. It uses face data for a new purpose: finding a specific person for someone else. Each search requires a reason and is logged below. Confirm with Legal and HR that the personnel policy covers this.</p>
        <label class="fm-sw"><input type="checkbox" id="psOn" ${s.enabled ? 'checked' : ''}><span><b>Photo Search is on</b><br><small class="muted">Administrators can always use it while it's on.</small></span></label>
        <p style="margin:10px 0 4px"><b>Also open to</b></p>
        ${Object.entries(d.groups).map(([k, v]) => `<label class="fm-sw"><input type="checkbox" data-grp="${k}" ${s.groups.includes(k) ? 'checked' : ''}><span>${esc(v)}${k === 'all' ? '<br><small class="muted">Any employee can see every photo any coworker is in. Remove people below if needed.</small>' : ''}</span></label>`).join('')}
        <div class="field"><label for="psAdd">Add a person</label><input class="input" id="psAdd" list="psPeople" placeholder="Name"></div>
        <div>${chips(allow, 'a')}</div>
        <div class="field" style="margin-top:10px"><label for="psDeny">Remove a person <small class="muted">(even if a group includes them; not Administrators)</small></label><input class="input" id="psDeny" list="psPeople" placeholder="Name"></div>
        <div>${chips(deny, 'd')}</div>
        <datalist id="psPeople">${people.map(p => `<option value="${esc(p.name)}"></option>`).join('')}</datalist>
        <div class="btnrow" style="margin-top:12px"><button class="btn red" id="psSave" type="button">Save</button>${s.enabled ? ' <a class="btn ghost" href="#/findme/search">Open Photo Search</a>' : ''}</div>
        ${s.updated_at ? `<small class="muted">Last changed ${esc(fmtDate(s.updated_at))} by ${esc(s.updated_by || '')}</small>` : ''}
        <h2 style="margin-top:16px">Search Log</h2>
        <table class="fm-log"><tbody>${d.log.map(x => { const dd = x.detail || {}; return `<tr><td>${esc(new Date(x.created_at).toLocaleString('en-US', { dateStyle: 'short', timeStyle: 'short' }))}</td><td>${esc(x.who || '')}</td><td>${esc(RA[x.action] || x.action)}${x.whom && x.action !== 'findme.search_settings' ? ': ' + esc(x.whom) : ''}</td><td>${esc(d.reasons[dd.reason] || '')}${dd.note ? ' · ' + esc(dd.note) : ''}${dd.photos != null ? ` · ${dd.photos} photos` : ''}</td></tr>`; }).join('') || '<tr><td class="muted">No searches yet.</td></tr>'}</tbody></table></div>`;
      const pickP = v => people.find(p => p.name.toLowerCase() === String(v).trim().toLowerCase());
      el.querySelector('#psAdd').addEventListener('change', e => { const p = pickP(e.target.value); if (!p) return toast('Pick a name from the list.'); if (!allow.some(x => x.id === p.id)) allow.push({ id: p.id, name: p.name }); deny = deny.filter(x => x.id !== p.id); paint(); });
      el.querySelector('#psDeny').addEventListener('change', e => { const p = pickP(e.target.value); if (!p) return toast('Pick a name from the list.'); if (!deny.some(x => x.id === p.id)) deny.push({ id: p.id, name: p.name }); allow = allow.filter(x => x.id !== p.id); paint(); });
      el.querySelectorAll('[data-rma]').forEach(b => b.addEventListener('click', () => { allow = allow.filter(x => String(x.id) !== b.dataset.rma); paint(); }));
      el.querySelectorAll('[data-rmd]').forEach(b => b.addEventListener('click', () => { deny = deny.filter(x => String(x.id) !== b.dataset.rmd); paint(); }));
      el.querySelector('#psOn').addEventListener('change', e => { s.enabled = e.target.checked; });
      el.querySelectorAll('[data-grp]').forEach(c => c.addEventListener('change', () => { s.groups = [...el.querySelectorAll('[data-grp]:checked')].map(x => x.dataset.grp); }));
      el.querySelector('#psSave').addEventListener('click', async () => {
        try { await api('PUT', '/admin/findme/search', { enabled: s.enabled, groups: s.groups, allow: allow.map(x => x.id), deny: deny.map(x => x.id) }); toast('Saved.'); searchPanel(el); } catch (err) { toast(err.message); }
      });
    };
    paint();
  }

  // Find me button on the gallery.
  function after(hash) {
    const { can, main, I } = C();
    if (hash !== '#/findme') stopScan();
    if (hash !== '#/admin/faces' && grun) grun.stop = true;
    if (hash === '#/gallery' && can('findme.use') && !main.querySelector('#fmBtn')) {
      const top = main.querySelector('.galtop');
      if (top) top.insertAdjacentHTML('afterbegin', `<a class="btn ghost sm" id="fmBtn" href="#/findme">${I.user || ''}Find me</a>`);
    }
    if (hash === '#/gallery' && can('findme.search') && !main.querySelector('#fsBtn')) {
      const top = main.querySelector('.galtop');
      if (top) top.insertAdjacentHTML('afterbegin', `<a class="btn ghost sm" id="fsBtn" href="#/findme/search">Photo search</a>`);
    }
  }

  // For Admin Desk > Data imports > Profile photos: read the face in a headshot (largest face wins).
  window.CC_FACES = {
    async headshot(fileOrUrl, status) {
      await faceapi(status);
      const fs = await facesIn(await canvasFrom(fileOrUrl));
      if (!fs.length) return null;
      return fs.sort((a, b) => b.px.width * b.px.height - a.px.width * a.px.height)[0].d;
    },
    // Event photos > after an upload: find the faces in the new albums so Find Me is up to date without a separate step.
    scanAlbums: (ids, status) => scanAlbums(ids, status || (() => {}))
  };
  window.CC_MODS.push({
    name: 'findme',
    routes: [[/^#\/findme$/, vFind], [/^#\/findme\/search$/, vSearch], [/^#\/admin\/faces$/, vFaces], [/^#\/admin\/findme$/, vAdmin]],
    tools: () => [['findme.group', '#/admin/faces', 'camera', 'Face Groups', 3, 'Name the faces found in event albums'], ['findme.admin', '#/admin/findme', 'user', 'Find Me (Face Recognition)', 8, 'Switches, consent records, deleting'], ['findme.search', '#/findme/search', 'camera', 'Photo Search', 3, 'Every photo an employee is in']],
    after
  });
})();
