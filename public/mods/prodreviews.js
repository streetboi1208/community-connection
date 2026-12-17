/* Product Reviews (Eddie, Dec 17 2026). Server: src/modules/prodreviews.js.
   #/product-reviews                 Calendar (month, CNB-branded, tap a review for details), then "coming up" grouped by cluster
   #/product-reviews?t=tracker       Tracker: every review by status band (late, off track, 5/15/30 days out), checklist, progress
   #/product-reviews?t=setup         Clusters and owners: approver per cluster, owner and how often per area, plan a year, copy list
   #/product-reviews?t=email         Who was told what, and whether the email has gone out
   #/product-reviews/r/:id           The questionnaire, laid out like the CNB Product Questions page Eddie liked in Claude
   #/product-reviews/print?m=YYYY-MM Print or save as PDF: the month calendar plus the list by cluster with who approves
   The server checks every request; this only decides what to show. */
(function () {
  const C = () => window.CC;
  const esc = s => C().esc(s == null ? '' : String(s));
  const SpeechRec = window.SpeechRecognition || window.webkitSpeechRecognition || null;
  const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  const fd = (d, o = { month: 'short', day: 'numeric', year: 'numeric' }) => (d ? new Date(String(d).slice(0, 10) + 'T12:00:00Z').toLocaleDateString('en-US', { ...o, timeZone: 'UTC' }) : '');
  const ft = t => (t ? new Date(t).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : '');
  const BAND_ORDER = ['late', 'off_track', 'd5', 'd15', 'd30', 'upcoming', 'done'];
  const BAND_HELP = {
    late: 'Past the due date and not approved yet', off_track: '15 days or less left and under half the questions answered',
    d5: 'Due within 5 days', d15: 'Due within 15 days', d30: 'Due within 30 days', upcoming: 'More than 30 days away', done: 'Approved'
  };
  const WHO = { k: 'A customer asks', e: 'A new employee asks' };
  const KIND = { p: '', b: ' b', x: ' x' };
  const LOGO = '<img src="/img/logo-white.png" alt="Community National Bank">';
  const days = n => (n < 0 ? `${-n} day${n === -1 ? '' : 's'} late` : n === 0 ? 'Due today' : `${n} day${n === 1 ? '' : 's'} left`);
  const pill = (b, bands) => `<span class="pr-pill b-${b}">${esc(bands[b] || b)}</span>`;
  const statusText = r => ({ open: 'In progress', submitted: 'Waiting for sign-off', approved: 'Approved', changes: 'Changes asked' }[r.status] || r.status);

  const css = document.createElement('style');
  css.textContent = `
.pr{max-width:1180px;margin:0 auto;min-width:0;width:100%}.pr-body,.pr-hd,.pr-tabs{min-width:0;max-width:100%}.pr-scroll{overflow-x:auto;max-width:100%}
.pr-hd{background:#26337a;color:#fff;display:flex;align-items:center;gap:18px;padding:16px 22px;border-bottom:5px solid #cc0000;border-radius:12px 12px 0 0}
.pr-hd img{height:42px;width:auto;flex:none}.pr-hd .pr-ht{flex:1 1 auto;min-width:0;width:auto}
.pr-hd h1{margin:0;font:500 1.7rem/1.15 var(--display);color:#fff;letter-spacing:.01em}.pr-hd small{display:block;opacity:.9;font-size:.85rem;margin-top:2px}
.pr-hd .pr-ha{display:flex;gap:8px;flex-wrap:wrap;flex:none}.pr-hd .pr-ha a,.pr-hd .pr-ha button{background:#fff;color:#26337a;border:0;border-radius:8px;padding:8px 14px;font-weight:700;min-height:40px;cursor:pointer;text-decoration:none;display:inline-flex;align-items:center}
.pr-tabs{display:flex;gap:2px;background:#1b2560;padding:0 12px;overflow-x:auto}
.pr-tabs a{color:#fff;text-decoration:none;font-weight:600;padding:10px 14px;border-bottom:4px solid transparent;white-space:nowrap}
.pr-tabs a[aria-current=page]{border-color:#cc0000;background:#26337a}
.pr-body{background:#fff;border:1px solid var(--line);border-top:0;border-radius:0 0 12px 12px;padding:18px 20px 24px}
.pr-note{background:#f4f4f5;border-left:4px solid #cc0000;border-radius:8px;padding:9px 13px;font-size:.88rem;margin:0 0 14px}
.pr-legend{display:flex;flex-wrap:wrap;gap:6px;margin:0 0 12px}
.pr-legend button{border:1px solid var(--line);background:#fff;border-radius:99px;padding:5px 12px 5px 6px;font-weight:600;font-size:.85rem;cursor:pointer;display:inline-flex;align-items:center;gap:6px;min-height:36px}
.pr-legend button[aria-pressed=true]{border-color:#26337a;box-shadow:inset 0 0 0 1px #26337a}
.pr-legend i{width:14px;height:14px;border-radius:4px;display:inline-block}.pr-legend b{font-variant-numeric:tabular-nums}
.pr-pill{display:inline-block;border-radius:99px;padding:2px 10px;font-size:.78rem;font-weight:700;white-space:nowrap}
.b-upcoming{background:#fff;color:#3c3c3c;box-shadow:inset 0 0 0 1px #b5b7bb}
.b-d30{background:#ececec;color:#26337a}
.b-d15{background:#26337a;color:#fff}
.b-d5{background:#fff;color:#cc0000;box-shadow:inset 0 0 0 2px #cc0000}
.b-off_track{background:#cc0000;color:#fff}
.b-late{background:#7a0c0c;color:#fff}
.b-done{background:#e3f4ec;color:#1d7a4f}
.pr-legend i.b-upcoming{box-shadow:inset 0 0 0 1px #b5b7bb}
.pr-month{display:flex;align-items:center;gap:10px;margin:0 0 10px;flex-wrap:wrap}
.pr-month h2{margin:0;font:500 1.6rem var(--display);color:#26337a;flex:1}
.pr-month button,.pr-month a{min-height:40px;border:1px solid var(--line);background:#fff;border-radius:8px;padding:6px 12px;font-weight:700;color:#26337a;cursor:pointer;text-decoration:none;display:inline-flex;align-items:center}
.pr-cal{display:grid;grid-template-columns:repeat(7,minmax(0,1fr));border-top:1px solid #d1d3d4;border-left:1px solid #d1d3d4}
.pr-cal .dow{background:#26337a;color:#fff;font-weight:700;font-size:.78rem;text-transform:uppercase;letter-spacing:.05em;padding:6px 8px;border-right:1px solid #1b2560}
.pr-cal .day{min-height:108px;border-right:1px solid #d1d3d4;border-bottom:1px solid #d1d3d4;padding:4px 5px 6px;display:flex;flex-direction:column;gap:3px;min-width:0}
.pr-cal .day.out{background:#f6f6f6}.pr-cal .day.out .n{color:#9a9a9a}
.pr-cal .day .n{font-weight:700;font-size:.85rem;color:#1f1f1f}.pr-cal .day.today .n{background:#cc0000;color:#fff;border-radius:99px;padding:0 7px;align-self:flex-start}
.pr-chip{display:block;width:100%;text-align:left;border:0;border-radius:6px;padding:3px 6px;font-size:.76rem;font-weight:700;line-height:1.25;cursor:pointer;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;min-height:24px}
.pr-chip small{font-weight:500;opacity:.85}
.pr-chip.opens{background:#fff;color:#5f5f5f;box-shadow:inset 0 0 0 1px dashed;border:1px dashed #b5b7bb;font-weight:600}
.pr-grp{margin-top:22px}
.pr-grp h3{font:500 1.25rem var(--display);color:#26337a;margin:0;display:flex;gap:10px;align-items:baseline;flex-wrap:wrap;border-bottom:3px solid #26337a;padding-bottom:4px}
.pr-grp h3 small{font:600 .85rem var(--body);color:#5f5f5f}
.pr-tbl{width:100%;border-collapse:collapse;font-size:.9rem}
.pr-tbl th{text-align:left;font-size:.75rem;text-transform:uppercase;letter-spacing:.05em;color:#5f5f5f;padding:8px 8px 6px;border-bottom:1px solid #d1d3d4}
.pr-tbl td{padding:9px 8px;border-bottom:1px solid #ececec;vertical-align:middle}
.pr-tbl tr[data-open]{cursor:pointer}.pr-tbl tr[data-open]:hover td{background:#f6f6f6}
.pr-tbl .who small{display:block;color:#5f5f5f;font-size:.78rem}
.pr-bar{height:8px;background:#e4e5e7;border-radius:5px;overflow:hidden;min-width:80px}.pr-bar i{display:block;height:100%;background:#26337a}
.pr-dots{display:flex;gap:4px}.pr-dots i{width:12px;height:12px;border-radius:50%;background:#e4e5e7;box-shadow:inset 0 0 0 1px #c9ccd1}.pr-dots i.on{background:#26337a;box-shadow:none}
.pr-band-h{font:500 1.1rem var(--display);margin:20px 0 6px;display:flex;gap:8px;align-items:center}
.pr-empty{color:#5f5f5f;padding:12px 0}
.pr-kpis{display:grid;grid-template-columns:repeat(auto-fit,minmax(120px,1fr));gap:8px;margin:0 0 14px}
.pr-kpis button{border:0;border-radius:10px;padding:10px 12px;text-align:left;cursor:pointer;min-height:64px}
.pr-kpis b{display:block;font:500 1.7rem/1 var(--display)}.pr-kpis span{font-size:.8rem;font-weight:700}
.pr-dlg{border:0;border-radius:14px;padding:0;max-width:560px;width:calc(100% - 24px);box-shadow:0 12px 40px #0004}
.pr-dlg::backdrop{background:#0006}
.pr-dlg .hd{background:#26337a;color:#fff;padding:14px 18px;border-bottom:4px solid #cc0000}
.pr-dlg .hd h2{margin:0;font:500 1.35rem var(--display)}.pr-dlg .hd small{opacity:.9}
.pr-dlg .bd{padding:14px 18px 18px;display:flex;flex-direction:column;gap:10px}
.pr-dl{display:grid;grid-template-columns:110px 1fr;gap:4px 10px;margin:0;font-size:.92rem}.pr-dl dt{color:#5f5f5f;font-weight:600}.pr-dl dd{margin:0}
.pr-chk{list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:6px}
.pr-chk li{display:flex;gap:8px;align-items:flex-start;font-size:.92rem}.pr-chk li::before{content:"";flex:none;width:18px;height:18px;border-radius:5px;border:2px solid #b5b7bb;margin-top:1px}
.pr-chk li.on::before{background:#26337a url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 16 16'%3E%3Cpath d='M3 8l3 3 7-7' fill='none' stroke='%23fff' stroke-width='2.4'/%3E%3C/svg%3E") center/12px no-repeat;border-color:#26337a}
.pr-chk small{color:#cc0000;display:block;font-weight:600}
.pr-row{display:flex;gap:8px;flex-wrap:wrap;align-items:center}
.pr-card{border:1px solid var(--line);border-radius:12px;padding:14px 16px;margin:0 0 14px;background:#fff}
.pr-card h3{margin:0 0 8px;font:500 1.2rem var(--display);color:#26337a}
#prPlan label{display:flex;flex-direction:column;gap:4px;font-weight:600}#prPlan select{min-height:40px;border:1px solid var(--line);border-radius:8px;padding:4px 8px;max-width:240px}
.pr-pick{position:relative;display:inline-block;min-width:220px}
.pr-pick input{width:100%;min-height:40px;border:1px solid var(--line);border-radius:8px;padding:6px 10px}
.pr-pick .res{position:absolute;z-index:20;left:0;right:0;top:100%;background:#fff;border:1px solid var(--line);border-radius:8px;box-shadow:0 6px 18px #0002;max-height:260px;overflow:auto}
.pr-pick .res button{display:block;width:100%;text-align:left;border:0;background:#fff;padding:8px 10px;cursor:pointer;min-height:40px}.pr-pick .res button:hover{background:#f2f2f2}
.pr-pick .res small{display:block;color:#5f5f5f}
.pr-tag{display:inline-flex;gap:6px;align-items:center;background:#ececec;border-radius:99px;padding:4px 6px 4px 12px;font-weight:600;font-size:.88rem}
.pr-tag button{border:0;background:#fff;border-radius:50%;width:26px;height:26px;cursor:pointer;font-weight:700}
@media (max-width:760px){.pr-hd{padding:12px 14px;gap:12px}.pr-hd img{height:32px}.pr-hd h1{font-size:1.3rem}.pr-body{padding:12px}.pr-cal .day{min-height:74px;padding:3px}.pr-chip{font-size:.68rem;padding:2px 4px}.pr-chip small{display:none}.pr-cal .dow{font-size:.66rem;padding:4px}
  .pr-tbl .hide-sm{display:none}.pr-chip.opens{display:none}.pr-hd .pr-ha{display:none}.pr-month h2{font-size:1.25rem}}

/* The questionnaire: same layout and look as the CNB Product Questions page. */
.pq-wrap{min-width:0;max-width:100%;overflow:hidden}
.pq{min-width:0;--navy:#26337a;--deep:#1b2560;--line:#d1d3d4;--soft:#f1f2f4;--mut:#555b7c;--sun:#ffc21a;--red2:#c4242a;max-width:1280px;margin:0 auto;background:#fff;border-radius:12px;overflow:hidden;border:1px solid #d1d3d4;display:flex;flex-direction:column;min-height:calc(100vh - 150px);color:#171b3d;font-size:16px}
.pq h1,.pq h2,.pq h3{font-family:Oswald,"Arial Narrow",sans-serif;font-weight:500;line-height:1.15;margin:0}
.pq button,.pq textarea,.pq select{font:inherit;color:inherit}
.pq button{min-height:44px;cursor:pointer;border:1px solid var(--mut);border-radius:8px;background:none;padding:8px 16px}
.pq :focus-visible{outline:3px solid var(--sun);outline-offset:2px}
.pq-hd{background:var(--navy);color:#fff}
.pq-top{display:flex;align-items:center;gap:16px;padding:12px 20px}.pq-top img{width:92px;height:auto;display:block}.pq-top .pq-tt{flex:1 1 auto;min-width:0}.pq-top h1{font-size:24px;color:#fff}.pq-top small{display:block;font-size:13px;opacity:.9}
.pq-top a{color:#fff;font-weight:700;text-decoration:none;border:1px solid #9aa4df;border-radius:8px;padding:6px 12px;white-space:nowrap}
.pq-sync{font-size:14px;text-align:right;min-width:70px}
.pq-nav{display:flex;background:var(--deep);overflow-x:auto}
.pq-nav button{flex:0 0 auto;min-width:130px;max-width:200px;border:0;border-radius:0;color:#fff;text-align:left;padding:6px 12px 8px;display:grid;gap:1px;align-content:start;border-top:4px solid transparent}
.pq-nav b{font:500 15px/1.2 Oswald,"Arial Narrow",sans-serif;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.pq-nav span{font-size:13px}
.pq-nav i{display:block;height:6px;border-radius:3px;background:#4a569c;overflow:hidden;margin-top:3px}.pq-nav u{display:block;height:100%;background:var(--sun)}
.pq-nav [aria-current=true]{background:var(--navy);border-color:#e13a3e}
.pq-who{display:flex;gap:8px;padding:8px 20px;background:var(--navy);overflow-x:auto}
.pq-who button{flex:none;border-color:#9aa4df;color:#fff;border-radius:22px;font-weight:600;font-size:15px}.pq-who [aria-pressed=true]{background:#fff;color:#26337a}
.pq-hd,.pq-nav,.pq-who{min-width:0;max-width:100%}.pq-main{flex:1;min-height:0;min-width:0;display:grid;grid-template-columns:minmax(230px,320px) minmax(0,1fr)}
.pq-list{overflow:auto;background:var(--soft);padding-bottom:24px;max-height:calc(100vh - 150px)}
.pq-list h3{font-size:17px;padding:18px 16px 6px}
.pq-list button{display:grid;grid-template-columns:20px minmax(0,1fr);gap:10px;width:100%;text-align:left;border:0;border-radius:0;padding:9px 16px;font-size:15px;line-height:1.35}
.pq-list svg{width:18px;height:18px;margin-top:1px}.pq-list [aria-current=true]{background:var(--navy);color:#fff}
.pq-pane{overflow:auto;padding:clamp(18px,3vw,36px) clamp(16px,4vw,52px) 60px}.pq-w{max-width:820px}
.pq .meta{color:var(--mut);font-size:15px}.pq h2{font-size:clamp(26px,3.6vw,38px);margin:4px 0 14px;text-wrap:balance}
.pq .tags{display:flex;flex-wrap:wrap;gap:8px;margin:8px 0 6px}.pq .tags span{font-weight:700;padding:3px 12px;border-radius:6px;font-size:15px}
.pq .voice{background:var(--sun);color:#171b3d}.pq .kind{background:#26337a;color:#fff}.pq .kind.b{background:var(--red2)}.pq .kind.x{background:none;color:inherit;box-shadow:inset 0 0 0 2px var(--mut)}
.pq .have{background:var(--soft);border-radius:10px;padding:12px 16px;margin-bottom:18px}.pq .have small{display:block;font-size:14px;color:var(--mut);margin-top:4px}.pq .have b{display:block;font-size:13px;text-transform:uppercase;letter-spacing:.05em;color:var(--mut)}
.pq fieldset{border:0;margin:0;padding:0}.pq legend,.pq label{font-weight:700;padding:0;margin-bottom:8px;display:block}
.pq .ch{display:grid;grid-template-columns:repeat(auto-fill,minmax(min(100%,236px),1fr));gap:10px}
.pq .ch button{display:flex;align-items:center;gap:12px;text-align:left;min-height:56px;font-weight:600;line-height:1.3;background:#fff}
.pq .ch button::before{content:"";flex:none;width:22px;height:22px;border:2px solid currentColor;border-radius:50%}.pq .ch.many button::before{border-radius:5px}
.pq .ch [aria-pressed=true]{background:#26337a;color:#fff;border-color:#26337a}.pq .ch [aria-pressed=true]::before{background:var(--sun);box-shadow:inset 0 0 0 3px #26337a}
.pq .ch button:disabled{cursor:default;opacity:.85}
.pq .more{margin-top:22px}.pq textarea,.pq select{width:100%;border:1px solid var(--mut);border-radius:8px;background:#fff;padding:10px 12px;min-height:48px}.pq textarea{min-height:104px;resize:vertical;display:block}
.pq-mic{margin-top:10px;display:flex;align-items:center;gap:10px;font-weight:600}.pq-mic svg{width:20px;height:20px}.pq-mic.on{background:#c4242a;border-color:#c4242a;color:#fff}
.pq-live{color:var(--mut);font-style:italic}.pq-live:not(:empty){margin-top:8px}
.pq-fub{margin-top:22px;display:flex;align-items:center;gap:12px;min-height:56px;border-width:2px!important;font-weight:700;text-align:left}.pq-fub svg{flex:none;width:22px;height:22px}.pq-fub[aria-pressed=true]{background:var(--sun);border-color:var(--sun)!important;color:#171b3d}
.pq-fubox{margin-top:12px;border-left:4px solid var(--sun);padding-left:14px}.pq-fubox textarea{min-height:72px}
.pq .to{margin-top:20px}.pq .to select{max-width:340px}
.pq .navb{display:flex;flex-wrap:wrap;gap:10px;margin-top:24px;align-items:center}.pq .pri{background:#c4242a;border-color:#c4242a;color:#fff;font-weight:700;padding-inline:26px}
.pq .said{font-weight:600;flex:1 1 160px}.pq .allq{display:none}
.pq .note{font-size:14px;color:var(--mut);margin-top:22px}
.pq .chk{font-weight:600}.pq .chk::before{content:"";display:inline-block;width:12px;height:12px;background:var(--sun);margin-right:8px}
.pq .ans h3{font-size:24px;margin:30px 0 4px}.pq .ans dl{margin:0}.pq .ans>dl>div{border-top:1px solid var(--line);padding:12px 0;display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr) auto;gap:6px 20px;align-items:start}
.pq .ans dt{font-weight:600}.pq .ans dd{margin:0;white-space:pre-wrap;overflow-wrap:anywhere}.pq .ans .ask{color:#c4242a;font-weight:600}
.pq .ans small{display:block;font-weight:400;color:var(--mut);font-size:14px}
.pq-banner{border-radius:10px;padding:12px 16px;margin:0 0 18px;font-weight:600}.pq-banner.wait{background:var(--soft)}.pq-banner.ok{background:#e3f4ec;color:#1d7a4f}.pq-banner.chg{background:#fff2f2;color:#9d1c1c;border-left:4px solid #c4242a}
.pq-sum{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:10px;margin:10px 0 18px}.pq-sum div{background:var(--soft);border-radius:10px;padding:10px 14px}.pq-sum b{display:block;font:500 28px Oswald,sans-serif;color:#26337a}
@media(max-width:760px){.pq{border-radius:0;min-height:calc(100vh - 120px)}.pq-who{padding:8px 12px}.pq-who button{padding-inline:12px;font-size:14px}.pq-top{padding:10px 14px;gap:12px}.pq-top img{width:64px}.pq-top h1{font-size:20px}.pq-sync{font-size:12px;min-width:0}
  .pq-nav button{min-width:120px}.pq-main{grid-template-columns:minmax(0,1fr)}.pq-list{display:none;max-height:none}.pq-main.lst .pq-list{display:block}.pq-main.lst .pq-pane{display:none}.pq .allq{display:inline-block}.pq .ans>dl>div{grid-template-columns:minmax(0,1fr)}}

/* Print and Save as PDF */
.prp{background:#fff;color:#1f1f1f;max-width:1050px;margin:0 auto;box-shadow:0 2px 14px #0002;font-family:Montserrat,Arial,sans-serif}
.prp .pr-hd{border-radius:0}.prp .pr-cal .day{min-height:86px}.prp .pr-chip{white-space:normal;overflow:visible}
.prp .in{padding:14px 22px}
.prp .ft{border-top:1px solid #d9dbe0;margin:14px 22px 0;padding:8px 0 14px;font-size:10px;color:#5f5f5f;display:flex;justify-content:space-between;gap:10px}
.prp .io{display:inline-block;background:#cc0000;color:#fff;border-radius:4px;padding:0 6px;font-size:10px;letter-spacing:.04em;text-transform:uppercase}
.prp .list{page-break-before:always}
@media print{
  @page{size:letter landscape;margin:.4in}
  body.pr-printing>:not(#prRoot){display:none !important}
  body.pr-printing{background:#fff !important;padding:0 !important;margin:0 !important}
  #prRoot .prp{max-width:none;box-shadow:none;margin:0}
  .prp,.prp *{-webkit-print-color-adjust:exact;print-color-adjust:exact}
  .prp .noprint{display:none !important}
  .prp .pr-grp{break-inside:avoid}
}`;
  document.head.appendChild(css);

  // ---------- shared ----------
  const st = { m: null, filter: null };
  let D = null;
  async function load() { D = await C().get('/prv/home'); return D; }
  const thisMonth = () => (D ? D.today.slice(0, 7) : new Date().toISOString().slice(0, 7));
  const parseQ = qs => Object.fromEntries(new URLSearchParams(qs || ''));
  const shiftMonth = (m, n) => { const [y, mo] = m.split('-').map(Number); const t = new Date(Date.UTC(y, mo - 1 + n, 1)); return t.toISOString().slice(0, 7); };
  const monthName = m => { const [y, mo] = m.split('-').map(Number); return `${MONTHS[mo - 1]} ${y}`; };
  const counts = list => { const o = {}; for (const r of list) o[r.band] = (o[r.band] || 0) + 1; return o; };
  const waiting = list => list.filter(r => r.status === 'submitted').length;

  function header(title, sub, act = '') {
    return `<div class="pr-hd">${LOGO}<div class="pr-ht"><h1>${esc(title)}</h1>${sub ? `<small>${sub}</small>` : ''}</div>${act ? `<div class="pr-ha noprint">${act}</div>` : ''}</div>`;
  }
  function tabs(cur) {
    const t = [['calendar', 'Calendar'], ['tracker', 'Tracker'], ...(D.canManage ? [['setup', 'Clusters and owners'], ['email', 'Reminder log']] : [])];
    return `<nav class="pr-tabs" aria-label="Product reviews">${t.map(([k, l]) => `<a href="#/product-reviews${k === 'calendar' ? '' : '?t=' + k}"${k === cur ? ' aria-current="page"' : ''}>${l}</a>`).join('')}</nav>`;
  }
  function legend(list, filterable) {
    const c = counts(list);
    return `<div class="pr-legend" role="group" aria-label="Status bands">${BAND_ORDER.map(b => `<button type="button" ${filterable ? `data-band="${b}" aria-pressed="${st.filter === b}"` : 'disabled'} title="${esc(BAND_HELP[b])}"><i class="b-${b}"></i>${esc(D.bands[b])} <b>${c[b] || 0}</b></button>`).join('')}</div>`;
  }
  function mailNote() {
    if (!D.canManage) return '';
    const copy = D.copy.length ? `Every reminder is copied to <b>${D.copy.map(x => esc(x.name)).join(', ')}</b>.` : '<b>No one is on the copy list yet.</b> Add yourself under Clusters and owners.';
    const live = D.mail.live ? 'Reminder emails go out 8 AM to 5 PM on business days.' : 'Bank email isn\'t turned on yet, so reminders show in the bell inbox now and their emails wait in the Reminder log until it is.';
    return `<p class="pr-note">Reminders go out when a review opens (30 days before it's due), then at 30, 15 and 5 days, then weekly while late. The approver is copied from 15 days out. ${copy} ${live}</p>`;
  }

  // ---------- details dialog ----------
  function details(r, after) {
    const dlg = document.createElement('dialog'); dlg.className = 'pr-dlg';
    const mgr = D.canManage;
    dlg.innerHTML = `<div class="hd"><h2>${esc(r.area)}</h2><small>${esc(r.cluster)} cluster · ${esc(statusText(r))}</small></div>
      <div class="bd">
        <div class="pr-row">${pill(r.band, D.bands)}<b>${r.status === 'approved' ? 'Approved' : esc(days(r.days_left))}</b></div>
        <dl class="pr-dl"><dt>Owner</dt><dd>${r.owner ? esc(r.owner) + (r.owner_title ? ` <small class="muted">${esc(r.owner_title)}</small>` : '') : '<b style="color:#cc0000">No owner yet</b>'}</dd>
          <dt>Approver</dt><dd>${r.approver ? esc(r.approver) + (r.approver_title ? ` <small class="muted">${esc(r.approver_title)}</small>` : '') : '<b style="color:#cc0000">No approver yet</b>'}</dd>
          <dt>Opens</dt><dd>${fd(r.opens_on)}</dd><dt>Due</dt><dd>${fd(r.due_on, { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' })}</dd>
          <dt>Progress</dt><dd><div class="pr-bar" style="margin-top:7px"><i style="width:${Math.round(r.progress.pct * 100)}%"></i></div>${r.progress.answered} of ${r.progress.total} answered${r.progress.follow ? `, ${r.progress.follow} to follow up` : ''}</dd></dl>
        <ul class="pr-chk">${r.checklist.map(c => `<li class="${c.done ? 'on' : ''}"><span>${esc(c.label)}${c.note ? `<small>${esc(c.note)}</small>` : ''}</span></li>`).join('')}</ul>
        ${mgr ? `<details><summary style="cursor:pointer;font-weight:700;min-height:36px">Change dates or people</summary>
          <form class="pr-edit" style="display:grid;gap:8px;margin-top:8px">
            <label>Opens <input type="date" name="opens_on" value="${r.opens_on}" required></label>
            <label>Due <input type="date" name="due_on" value="${r.due_on}" required></label>
            <div><b>Owner</b><div class="pr-row" data-pick="owner"></div></div>
            <div><b>Approver</b><div class="pr-row" data-pick="approver"></div></div>
            <div class="pr-row"><button class="btn sm red" type="submit">Save</button><button class="btn sm ghost" type="button" data-cancel>Cancel this review</button></div>
          </form></details>` : ''}
        <div class="pr-row"><a class="btn red" href="#/product-reviews/r/${r.id}">${r.status === 'submitted' && r.approver_id === D.me ? 'Review and sign off' : r.owner_id === D.me && ['open', 'changes'].includes(r.status) ? 'Answer the questions' : 'Open the questionnaire'}</a><button class="btn ghost" type="button" data-close>Close</button></div>
      </div>`;
    document.body.appendChild(dlg);
    const close = () => { dlg.close(); dlg.remove(); };
    dlg.addEventListener('close', () => dlg.remove());
    dlg.querySelector('[data-close]').addEventListener('click', close);
    dlg.querySelectorAll('a').forEach(a => a.addEventListener('click', () => close()));
    if (mgr) {
      const sel = { owner_id: r.owner_id, approver_id: r.approver_id };
      picker(dlg.querySelector('[data-pick=owner]'), r.owner_id ? { id: r.owner_id, name: r.owner } : null, p => { sel.owner_id = p ? p.id : null; });
      picker(dlg.querySelector('[data-pick=approver]'), r.approver_id ? { id: r.approver_id, name: r.approver } : null, p => { sel.approver_id = p ? p.id : null; });
      dlg.querySelector('.pr-edit').addEventListener('submit', async e => {
        e.preventDefault();
        const f = new FormData(e.target);
        try { await C().api('PUT', '/prv/reviews/' + r.id, { opens_on: f.get('opens_on'), due_on: f.get('due_on'), ...sel }); C().toast('Saved.'); close(); after(); } catch (err) { C().toast(err.message); }
      });
      dlg.querySelector('[data-cancel]').addEventListener('click', async () => {
        if (!await C().ask(`Cancel the ${r.area} review due ${fd(r.due_on)}? Its waiting reminders stop.`, { yes: 'Cancel the review' })) return;
        try { await C().api('DELETE', '/prv/reviews/' + r.id); C().toast('Review cancelled.'); close(); after(); } catch (err) { C().toast(err.message); }
      });
    }
    dlg.showModal();
  }

  // People picker: type part of a name, tap a person. Shows the current pick with a clear button.
  function picker(box, cur, onPick) {
    const draw = () => {
      box.innerHTML = cur ? `<span class="pr-tag">${esc(cur.name)}<button type="button" aria-label="Clear ${esc(cur.name)}">×</button></span>`
        : `<span class="pr-pick"><input type="search" placeholder="Type a name" aria-label="Find a person" autocomplete="off"><span class="res" hidden></span></span>`;
      if (cur) { box.querySelector('button').addEventListener('click', () => { cur = null; onPick(null); draw(); }); return; }
      const inp = box.querySelector('input'); const res = box.querySelector('.res'); let t = 0;
      inp.addEventListener('input', () => {
        clearTimeout(t);
        t = setTimeout(async () => {
          const v = inp.value.trim();
          if (v.length < 2) { res.hidden = true; return; }
          try {
            const d = await C().get('/prv/people?q=' + encodeURIComponent(v));
            res.innerHTML = d.people.length ? d.people.map(p => `<button type="button" data-id="${p.id}" data-n="${esc(p.name)}">${esc(p.name)}${p.title ? `<small>${esc(p.title)}</small>` : ''}</button>`).join('') : '<div style="padding:8px 10px" class="muted">No one found.</div>';
            res.hidden = false;
            res.querySelectorAll('button').forEach(b => b.addEventListener('click', () => { cur = { id: Number(b.dataset.id), name: b.dataset.n }; onPick(cur); draw(); }));
          } catch (err) { C().toast(err.message); }
        }, 200);
      });
    };
    draw();
  }

  // ---------- calendar ----------
  function grid(m, list, { print = false } = {}) {
    const [y, mo] = m.split('-').map(Number);
    const first = new Date(Date.UTC(y, mo - 1, 1));
    const start = new Date(first); start.setUTCDate(1 - first.getUTCDay());
    const last = new Date(Date.UTC(y, mo, 0));
    const end = new Date(last); end.setUTCDate(last.getUTCDate() + (6 - last.getUTCDay()));
    const byDay = {};
    for (const r of list) {
      (byDay[r.due_on] = byDay[r.due_on] || []).push(['due', r]);
      if (r.status !== 'approved' && r.opens_on !== r.due_on) (byDay[r.opens_on] = byDay[r.opens_on] || []).push(['opens', r]);
    }
    let h = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].map(d => `<div class="dow">${d}</div>`).join('');
    for (let d = new Date(start); d <= end; d.setUTCDate(d.getUTCDate() + 1)) {
      const k = d.toISOString().slice(0, 10);
      const items = (byDay[k] || []).sort((a, b) => (a[0] === b[0] ? 0 : a[0] === 'due' ? -1 : 1));
      h += `<div class="day${d.getUTCMonth() !== mo - 1 ? ' out' : ''}${k === D.today ? ' today' : ''}"><span class="n">${d.getUTCDate()}</span>
        ${items.map(([t, r]) => (t === 'due'
    ? `<button type="button" class="pr-chip b-${r.band}" data-open="${r.id}" title="${esc(`${r.area}: due, ${D.bands[r.band]}. Owner ${r.owner || 'not picked'}, approver ${r.approver || 'not picked'}`)}">${esc(r.area)}${print ? '' : ` <small>due</small>`}</button>`
    : `<button type="button" class="pr-chip opens" data-open="${r.id}" title="${esc(r.area)}: review opens">Opens: ${esc(r.area)}</button>`)).join('')}</div>`;
    }
    return `<div class="pr-cal">${h}</div>`;
  }
  // Grouped by cluster: each cluster's approver, then its reviews.
  function byCluster(list, { clickable = true } = {}) {
    const groups = [];
    for (const r of list) { let g = groups.find(x => x.key === r.cluster_key); if (!g) groups.push(g = { key: r.cluster_key, name: r.cluster, items: [] }); g.items.push(r); }
    const approvers = g => [...new Set(g.items.map(r => r.approver).filter(Boolean))];
    groups.sort((a, b) => a.items[0].cluster_sort - b.items[0].cluster_sort);
    return groups.map(g => `<section class="pr-grp"><h3>${esc(g.name)}<small>Approves: ${approvers(g).length ? approvers(g).map(esc).join(', ') : 'not picked yet'}</small></h3>
      <div class="pr-scroll"><table class="pr-tbl"><thead><tr><th>Area</th><th>Owner</th><th>Due</th><th>Status</th><th class="hide-sm">Answered</th></tr></thead><tbody>
      ${g.items.map(r => `<tr${clickable ? ` data-open="${r.id}" tabindex="0"` : ''}><td><b>${esc(r.area)}</b></td><td>${r.owner ? esc(r.owner) : '<span style="color:#cc0000;font-weight:700">Not picked</span>'}</td>
        <td>${fd(r.due_on)}<small style="display:block;color:#5f5f5f">${r.status === 'approved' ? 'Approved' : esc(days(r.days_left))}</small></td><td>${pill(r.band, D.bands)}</td>
        <td class="hide-sm">${r.progress.answered} of ${r.progress.total}</td></tr>`).join('')}</tbody></table></div></section>`).join('');
  }
  const coming = (m) => {
    const endM = shiftMonth(m, 3) + '-01';
    return D.reviews.filter(r => (r.band === 'late' || r.band === 'off_track' || (r.due_on >= m + '-01' && r.due_on < endM)));
  };

  async function vMain(qs) {
    const { main } = C();
    const p = parseQ(qs);
    const t = p.t || 'calendar';
    try { await load(); } catch (e) {
      main.innerHTML = `<a class="back" href="#/more">${C().I.left}Everything Else</a><div class="panel"><h1>Product Reviews</h1><p class="muted">${esc(e.message)}</p></div>`; return;
    }
    if ((t === 'setup' || t === 'email') && !D.canManage) return C().go('#/product-reviews');
    st.m = p.m && /^\d{4}-\d{2}$/.test(p.m) ? p.m : st.m || thisMonth();
    const sub = D.canManage ? 'Product Book questionnaires: who reviews what, who approves it, and when it is due' : 'Your product reviews';
    const act = t === 'calendar' ? `<a href="#/product-reviews/print?m=${st.m}">Print or save as PDF</a>` : '';
    let body = '';
    if (t === 'calendar') body = calendar();
    if (t === 'tracker') body = tracker();
    if (t === 'setup') body = await setup();
    if (t === 'email') body = await maillog();
    main.innerHTML = `<div class="pr">${header('Product Review Calendar', sub, act)}${tabs(t)}<div class="pr-body">${body}</div></div>`;
    wire(t);
  }
  function calendar() {
    const list = D.reviews;
    return `${mailNote()}${legend(list, false)}
      <div class="pr-month"><button type="button" data-m="${shiftMonth(st.m, -1)}" aria-label="Previous month">‹ ${MONTHS[Number(shiftMonth(st.m, -1).slice(5)) - 1].slice(0, 3)}</button><h2>${monthName(st.m)}</h2>
        ${st.m !== thisMonth() ? `<button type="button" data-m="${thisMonth()}">This month</button>` : ''}<button type="button" data-m="${shiftMonth(st.m, 1)}" aria-label="Next month">${MONTHS[Number(shiftMonth(st.m, 1).slice(5)) - 1].slice(0, 3)} ›</button></div>
      ${grid(st.m, list)}
      <h2 style="font:500 1.4rem var(--display);color:#26337a;margin:26px 0 0">Coming up by cluster <small style="font:600 .9rem var(--body);color:#5f5f5f">${monthName(st.m)} to ${monthName(shiftMonth(st.m, 2))}, plus anything late or off track</small></h2>
      ${coming(st.m).length ? byCluster(coming(st.m)) : `<p class="pr-empty">Nothing is due in these three months.${D.canManage ? ' Plan the year under Clusters and owners.' : ''}</p>`}`;
  }
  function tracker() {
    const list = D.reviews;
    const c = counts(list);
    const kp = [['late', 'Late'], ['off_track', 'Off track'], ['d5', '5 days out'], ['d15', '15 days out'], ['d30', '30 days out'], ['upcoming', 'Upcoming'], ['done', 'Done']];
    const shown = st.filter ? list.filter(r => r.band === st.filter) : list;
    const rows = b => shown.filter(r => r.band === b);
    return `${mailNote()}<div class="pr-kpis" role="group" aria-label="Filter by status">${kp.map(([b, l]) => `<button type="button" class="b-${b}" data-band="${b}" aria-pressed="${st.filter === b}" title="${esc(BAND_HELP[b])}"><b>${c[b] || 0}</b><span>${l}</span></button>`).join('')}</div>
      ${waiting(list) ? `<p class="pr-note">${waiting(list)} ${waiting(list) === 1 ? 'review is' : 'reviews are'} waiting for the approver to sign off.</p>` : ''}
      ${st.filter ? `<p><button class="btn sm ghost" data-band="${st.filter}">Show every status</button></p>` : ''}
      ${BAND_ORDER.filter(b => rows(b).length).map(b => `<h3 class="pr-band-h">${pill(b, D.bands)}<span>${esc(BAND_HELP[b])}</span></h3>
        <div style="overflow-x:auto"><table class="pr-tbl"><thead><tr><th>Review</th><th>Owner</th><th class="hide-sm">Approver</th><th>Due</th><th>Answered</th><th class="hide-sm">Checklist</th><th class="hide-sm">Where it is</th></tr></thead><tbody>
        ${rows(b).map(r => `<tr data-open="${r.id}" tabindex="0"><td class="who"><b>${esc(r.area)}</b><small>${esc(r.cluster)}</small></td>
          <td class="who">${r.owner ? esc(r.owner) : '<b style="color:#cc0000">Not picked</b>'}</td><td class="who hide-sm">${r.approver ? esc(r.approver) : '<b style="color:#cc0000">Not picked</b>'}</td>
          <td class="who">${fd(r.due_on)}<small>${r.status === 'approved' ? 'Approved ' + fd(r.decided_at) : esc(days(r.days_left))}</small></td>
          <td><div class="pr-bar"><i style="width:${Math.round(r.progress.pct * 100)}%"></i></div><small>${r.progress.answered} of ${r.progress.total}${r.progress.follow ? ` · ${r.progress.follow} follow-up` : ''}</small></td>
          <td class="hide-sm"><span class="pr-dots" title="${esc(r.checklist.map(x => (x.done ? 'Done: ' : 'Not yet: ') + x.label).join('\n'))}">${r.checklist.map(x => `<i class="${x.done ? 'on' : ''}"></i>`).join('')}</span></td>
          <td class="hide-sm">${esc(statusText(r))}</td></tr>`).join('')}</tbody></table></div>`).join('') || '<p class="pr-empty">No product reviews yet.</p>'}`;
  }

  async function setup() {
    const y = Number(D.today.slice(0, 4));
    const areas = cl => D.areas.filter(a => a.cluster_key === cl.key);
    const CAD = [[12, 'Every year'], [6, 'Every 6 months'], [3, 'Every 3 months'], [0, 'Doesn\'t repeat']];
    return `<p class="pr-note">Each cluster has one approver who signs off on its reviews. Each area has an owner (usually the department supervisor) who answers the questions. The owner can't approve their own review.</p>
      <div class="pr-card"><h3>Plan a year</h3><p class="muted" style="margin:0 0 10px">Pick a month for each cluster. Every area in it is due the last business day of that month and opens 30 days before. Areas already planned that year are skipped.</p>
        <form id="prPlan"><div class="pr-row" style="margin-bottom:10px"><label>Year <select name="year">${[y, y + 1, y + 2].map(v => `<option${v === y + 1 ? ' selected' : ''}>${v}</option>`).join('')}</select></label></div>
        <div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(210px,1fr));gap:8px">${D.clusters.map((c, i) => `<label>${esc(c.name)} <small class="muted">(${areas(c).length} areas)</small><select name="m_${c.key}"><option value="">Not this year</option>${MONTHS.map((m, k) => `<option value="${k + 1}"${k === (i * 1 + 1) % 12 ? ' selected' : ''}>${m}</option>`).join('')}</select></label>`).join('')}</div>
        <p style="margin:12px 0 0"><button class="btn red" type="submit">Schedule the reviews</button></p></form></div>
      ${D.clusters.map(c => `<div class="pr-card"><h3>${esc(c.name)}</h3>
        <div class="pr-row" style="margin-bottom:10px"><b>Approver:</b><span data-capp="${c.key}"></span></div>
        <div style="overflow-x:auto"><table class="pr-tbl"><thead><tr><th>Area</th><th>Questions</th><th>Owner</th><th>How often</th><th>Schedule one now</th></tr></thead><tbody>
        ${areas(c).map(a => `<tr><td><b>${esc(a.name)}</b></td><td>${a.questions}</td><td data-aown="${a.key}"></td>
          <td><select data-cad="${a.key}" aria-label="How often for ${esc(a.name)}">${CAD.map(([v, l]) => `<option value="${v}"${v === a.cadence_months ? ' selected' : ''}>${l}</option>`).join('')}</select></td>
          <td><span class="pr-row"><input type="date" data-due="${a.key}" aria-label="Due date for ${esc(a.name)}"><button class="btn sm ghost" type="button" data-add="${a.key}">Add</button></span></td></tr>`).join('')}</tbody></table></div></div>`).join('')}
      <div class="pr-card"><h3>Copied on every reminder</h3><p class="muted" style="margin:0 0 8px">The product development officer, and anyone else who should know reviews are getting done.</p><div class="pr-row" id="prCopy"></div><div id="prCopyAdd" style="margin-top:8px"></div></div>
      ${D.isAdmin ? `<div class="pr-card"><h3>Product review managers</h3><p class="muted" style="margin:0 0 8px">Administrators can always manage product reviews. Add people from the product team here.</p><div class="pr-row" id="prMgrs"></div><div id="prMgrAdd" style="margin-top:8px"></div></div>` : ''}`;
  }
  async function maillog() {
    const d = await C().get('/prv/mail');
    const ST = { pending: D.mail.live ? 'Waiting for business hours' : 'Waiting for bank email to be turned on', sent: 'Sent', skipped: 'No CNB work email', failed: 'Didn\'t send', expired: 'Dropped (waited too long)' };
    const ROLE = { owner: 'Owner', approver: 'Approver', copy: 'Copy' };
    return `${mailNote()}<div style="overflow-x:auto"><table class="pr-tbl"><thead><tr><th>When</th><th>To</th><th>As</th><th>Subject</th><th>Email</th></tr></thead><tbody>
      ${d.rows.map(m => `<tr${m.review_id ? ` data-go="${m.review_id}" tabindex="0" style="cursor:pointer"` : ''}><td>${ft(m.created_at)}</td><td>${esc(m.who)}</td><td>${ROLE[m.role] || esc(m.role)}</td><td>${esc(m.subject)}</td><td>${esc(ST[m.status] || m.status)}${m.sent_at ? ` <small class="muted">${ft(m.sent_at)}</small>` : ''}${m.error && m.status === 'failed' ? `<small style="display:block;color:#cc0000">${esc(m.error)}</small>` : ''}</td></tr>`).join('') || '<tr><td colspan="5" class="muted">No reminders yet.</td></tr>'}</tbody></table></div>`;
  }

  function wire(t) {
    const { main } = C();
    const again = () => vMain(new URLSearchParams({ ...(t !== 'calendar' ? { t } : {}), m: st.m }).toString());
    main.querySelectorAll('[data-m]').forEach(b => b.addEventListener('click', () => { st.m = b.dataset.m; again(); }));
    main.querySelectorAll('[data-band]').forEach(b => b.addEventListener('click', () => { st.filter = st.filter === b.dataset.band ? null : b.dataset.band; again(); }));
    const open = id => { const r = D.reviews.find(x => x.id === Number(id)); if (r) details(r, again); };
    main.querySelectorAll('[data-open]').forEach(el => {
      el.addEventListener('click', () => open(el.dataset.open));
      if (el.tagName === 'TR') el.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); open(el.dataset.open); } });
    });
    main.querySelectorAll('[data-go]').forEach(el => el.addEventListener('click', () => C().go('#/product-reviews/r/' + el.dataset.go)));
    if (t !== 'setup') return;
    const save = async (fn, msg) => { try { await fn(); C().toast(msg || 'Saved.'); } catch (err) { C().toast(err.message); again(); } };
    for (const c of D.clusters) picker(main.querySelector(`[data-capp="${c.key}"]`), c.approver_id ? { id: c.approver_id, name: c.approver } : null, p => save(() => C().api('PUT', '/prv/clusters/' + c.key, { approver_id: p ? p.id : null })));
    for (const a of D.areas) picker(main.querySelector(`[data-aown="${a.key}"]`), a.owner_id ? { id: a.owner_id, name: a.owner } : null, p => save(() => C().api('PUT', '/prv/areas/' + a.key, { owner_id: p ? p.id : null })));
    main.querySelectorAll('[data-cad]').forEach(s => s.addEventListener('change', () => {
      const a = D.areas.find(x => x.key === s.dataset.cad);
      save(() => C().api('PUT', '/prv/areas/' + a.key, { owner_id: a.owner_id, cadence_months: Number(s.value) }));
    }));
    main.querySelectorAll('[data-add]').forEach(b => b.addEventListener('click', async () => {
      const due = main.querySelector(`[data-due="${b.dataset.add}"]`).value;
      if (!due) return C().toast('Pick a due date first.');
      try { await C().api('POST', '/prv/reviews', { area_key: b.dataset.add, due_on: due }); C().toast('Review scheduled.'); again(); } catch (err) { C().toast(err.message); }
    }));
    main.querySelector('#prPlan').addEventListener('submit', async e => {
      e.preventDefault();
      const f = new FormData(e.target); const months = {};
      for (const c of D.clusters) months[c.key] = f.get('m_' + c.key);
      try { const r = await C().api('POST', '/prv/plan', { year: Number(f.get('year')), months }); C().toast(`${r.made} review${r.made === 1 ? '' : 's'} scheduled${r.skipped ? `, ${r.skipped} already planned` : ''}.`); again(); } catch (err) { C().toast(err.message); }
    });
    const copyIds = D.copy.map(x => x.id);
    main.querySelector('#prCopy').innerHTML = D.copy.map(x => `<span class="pr-tag">${esc(x.name)}<button type="button" data-uncopy="${x.id}" aria-label="Stop copying ${esc(x.name)}">×</button></span>`).join('') || '<span class="muted">No one yet.</span>';
    main.querySelectorAll('[data-uncopy]').forEach(b => b.addEventListener('click', () => save(async () => { await C().api('PUT', '/prv/settings', { copy_ids: copyIds.filter(i => i !== Number(b.dataset.uncopy)) }); again(); })));
    picker(main.querySelector('#prCopyAdd'), null, p => p && save(async () => { await C().api('PUT', '/prv/settings', { copy_ids: [...copyIds, p.id] }); again(); }));
    if (D.isAdmin) {
      main.querySelector('#prMgrs').innerHTML = D.managers.map(x => `<span class="pr-tag">${esc(x.name)}<button type="button" data-unmgr="${x.id}" aria-label="Remove ${esc(x.name)}">×</button></span>`).join('') || '<span class="muted">Only Administrators for now.</span>';
      main.querySelectorAll('[data-unmgr]').forEach(b => b.addEventListener('click', () => save(async () => { await C().api('DELETE', '/prv/managers/' + b.dataset.unmgr); again(); })));
      picker(main.querySelector('#prMgrAdd'), null, p => p && save(async () => { await C().api('POST', '/prv/managers', { employee_id: p.id }); again(); }));
    }
  }

  // ---------- print ----------
  async function vPrint(qs) {
    const { main } = C();
    await load();
    const m = (parseQ(qs).m || thisMonth()).slice(0, 7);
    const list = D.reviews;
    let root = document.getElementById('prRoot');
    if (!root) { root = document.createElement('div'); root.id = 'prRoot'; document.body.appendChild(root); }
    main.innerHTML = `<a class="back" href="#/product-reviews?m=${m}">${C().I.left}Back to the calendar</a>
      <div class="pr-row" style="margin:8px 0 12px"><button class="btn red" id="prGo">Print or save as PDF</button><label class="pr-row"><input type="checkbox" id="prList" checked> Include the list by cluster</label></div>
      <p class="muted">Letter size, landscape. In the print window, pick "Save as PDF" to keep a copy.</p><div id="prPrev"></div>`;
    const page = () => `<article class="prp">${header('Product Review Calendar', `${monthName(m)} · who reviews what, who approves it, and when it is due`)}
      <div class="in">${legend(list, false)}${grid(m, list, { print: true })}</div>
      ${document.getElementById('prList').checked ? `<div class="in list">${header('Product reviews by cluster', `${monthName(m)} to ${monthName(shiftMonth(m, 2))}, plus anything late or off track`)}${coming(m).length ? byCluster(coming(m), { clickable: false }) : '<p class="pr-empty">Nothing is due in these three months.</p>'}</div>` : ''}
      <div class="ft"><span><span class="io">Internal use only</span> Community National Bank · Product Development</span><span>Printed ${fd(D.today)}</span></div></article>`;
    const draw = () => { main.querySelector('#prPrev').innerHTML = page(); main.querySelectorAll('#prPrev [data-open]').forEach(el => el.addEventListener('click', () => { const r = list.find(x => x.id === Number(el.dataset.open)); if (r) details(r, () => vPrint(qs)); })); };
    draw();
    main.querySelector('#prList').addEventListener('change', draw);
    main.querySelector('#prGo').addEventListener('click', () => {
      root.innerHTML = page();
      document.body.classList.add('pr-printing');
      const done = () => { document.body.classList.remove('pr-printing'); root.innerHTML = ''; window.removeEventListener('afterprint', done); };
      window.addEventListener('afterprint', done);
      setTimeout(() => window.print(), 50);
    });
  }

  // ---------- the questionnaire ----------
  const ICON = {
    ok: '<svg viewBox="0 0 20 20" aria-label="Answered"><circle cx="10" cy="10" r="9" fill="#26337a"/><path d="M5.5 10.5l3 3 6-6.5" fill="none" stroke="#fff" stroke-width="2.2"/></svg>',
    fu: '<svg viewBox="0 0 20 20" aria-label="Follow up"><rect x="2" y="2" width="16" height="16" rx="3" fill="#ffc21a"/><path d="M10 5v6M10 13.5v1.5" stroke="#171b3d" stroke-width="2.2"/></svg>',
    ask: '<svg viewBox="0 0 20 20" aria-label="Passed to a department"><circle cx="10" cy="10" r="9" fill="#c4242a"/><path d="M5 10h9M11 6.5l3.5 3.5-3.5 3.5" fill="none" stroke="#fff" stroke-width="2"/></svg>',
    '': '<svg viewBox="0 0 20 20" aria-label="Not answered"><circle cx="10" cy="10" r="8" fill="none" stroke="currentColor" stroke-width="2"/></svg>'
  };
  const FLAG = '<svg viewBox="0 0 22 22" aria-hidden="true"><path d="M5 20V3m0 1h11l-2.5 4L16 12H5" fill="none" stroke="currentColor" stroke-width="2"/></svg>';
  const MIC = '<svg viewBox="0 0 20 20" aria-hidden="true"><rect x="7" y="1" width="6" height="11" rx="3" fill="currentColor"/><path d="M4 9a6 6 0 0012 0M10 15v4" fill="none" stroke="currentColor" stroke-width="2"/></svg>';

  async function vReview(id) {
    const { main } = C();
    let d;
    try { d = await C().get('/prv/reviews/' + id); } catch (e) {
      main.innerHTML = `<a class="back" href="#/product-reviews">${C().I.left}Product reviews</a><div class="panel"><p>${esc(e.message)}</p></div>`; return;
    }
    const R = d.review; const Q = d.questions; const A = d.answers; const can = d.can;
    const topics = [...new Set(Q.map(x => x.t))];
    const S = { t: topics[0], i: 0, f: '', special: can.decide ? 'answers' : null };
    const rec = qid => A[qid] || { choices: [], text: '', to_dept: '', follow_up: false, fu_note: '' };
    const has = r => !!((r.choices && r.choices.length) || (r.text || '').trim() || r.to_dept);
    const state = qid => { const r = rec(qid); return r.follow_up ? 'fu' : r.to_dept ? 'ask' : has(r) ? 'ok' : ''; };
    const F = t => Q.filter(x => x.t === t && (!S.f || x.w === S.f));
    const cur = () => F(S.t)[S.i] || F(S.t)[0];
    const done = t => Q.filter(x => x.t === t && has(rec(x.id))).length;
    const total = () => Q.filter(x => has(rec(x.id))).length;
    const said = r => (r.to_dept ? `Passed to ${r.to_dept}` : has(r) ? 'Saved' : '');
    let sync = 'Saved'; let micOn = false; let rec0 = null;
    const pend = {}; let timer = 0;

    main.innerHTML = `<a class="back" href="#/product-reviews">${C().I.left}Product reviews</a>
      <div class="pq-wrap"><div class="pq" id="pq"><header class="pq-hd"><div class="pq-top"><img src="/img/logo-white.png" alt="CNB" width="400" height="172"><div class="pq-tt"><h1>${esc(R.area)}</h1>
        <small>${esc(R.cluster)} · Product review due ${fd(R.due_on)} · Owner ${esc(R.owner || 'not picked')} · Approver ${esc(R.approver || 'not picked')}</small></div>
        <span class="pq-sync" id="pqSync" role="status"></span></div>
        <nav class="pq-nav" aria-label="Topics"></nav><div class="pq-who" role="group" aria-label="Show questions from"></div></header>
        <div class="pq-main" id="pqMain"><div class="pq-list" id="pqList"></div><div class="pq-pane" id="pqPane"><div class="pq-w" id="pqW"></div></div></div></div></div>`;
    const $ = s => main.querySelector(s);
    const drawSync = () => { $('#pqSync').textContent = !can.edit ? statusText(R) : sync; };
    function drawNav() {
      $('.pq-nav').innerHTML = topics.map(t => { const n = Q.filter(x => x.t === t).length; const k = done(t);
        return `<button data-t="${esc(t)}" aria-current="${!S.special && S.t === t}"><b>${esc(t)}</b><span>${k} of ${n}</span><i><u style="width:${n ? Math.round(k / n * 100) : 0}%"></u></i></button>`; }).join('')
        + `<button data-sp="answers" aria-current="${S.special === 'answers'}"><b>${can.decide ? 'Sign off' : can.edit ? 'Review and send' : 'All answers'}</b><span>${total()} of ${Q.length}</span><i><u style="width:${Q.length ? Math.round(total() / Q.length * 100) : 0}%"></u></i></button>`;
      const on = $('.pq-nav [aria-current=true]'); if (on) on.parentNode.scrollLeft = Math.max(0, on.offsetLeft - 40);
      $('.pq-who').innerHTML = [['', 'All questions'], ['k', 'A customer asks'], ['e', 'A new employee asks']].map(([k, l]) => `<button data-f="${k}" aria-pressed="${S.f === k}">${l}</button>`).join('');
    }
    function drawList() {
      if (S.special) { $('#pqList').innerHTML = `<h3>${esc(R.area)}</h3>${topics.map(t => `<button data-t="${esc(t)}"><span>${ICON[done(t) === Q.filter(x => x.t === t).length ? 'ok' : '']}</span><span>${esc(t)}</span></button>`).join('')}`; return; }
      $('#pqList').innerHTML = `<h3>${esc(S.t)}</h3>` + F(S.t).map((x, i) => `<button data-i="${i}" aria-current="${i === S.i}"><span>${ICON[state(x.id)]}</span><span>${esc(x.q)}</span></button>`).join('');
    }
    function banner() {
      if (R.status === 'submitted') return `<div class="pq-banner wait">Sent for sign-off ${fd(R.submitted_at)}. ${can.decide ? 'Look it over below, then approve it or ask for changes.' : `Waiting for ${esc(R.approver || 'the approver')}. Answers are locked.`}</div>`;
      if (R.status === 'approved') return `<div class="pq-banner ok">Approved by ${esc(R.approver || 'the approver')} ${fd(R.decided_at)}.${R.decision_note ? ' ' + esc(R.decision_note) : ''}</div>`;
      if (R.status === 'changes') return `<div class="pq-banner chg">${esc(R.approver || 'The approver')} asked for changes: ${esc(R.decision_note)}</div>`;
      return '';
    }
    function drawQ() {
      const L = F(S.t); const x = cur();
      if (!x) { $('#pqW').innerHTML = '<p>No questions here for this filter.</p>'; return; }
      S.i = L.indexOf(x);
      const r = rec(x.id); const dis = can.edit ? '' : ' disabled';
      const nextT = topics[topics.indexOf(S.t) + 1];
      $('#pqW').innerHTML = `${banner()}<p class="meta">Question ${S.i + 1} of ${L.length} in ${esc(S.t)}</p>
        <div class="tags">${x.w ? `<span class="voice">${WHO[x.w]}</span>` : ''}${x.kl ? `<span class="kind${x.kc in KIND ? KIND[x.kc] : ' x'}">${esc(x.kl)}</span>` : ''}</div>
        <h2>${esc(x.q)}</h2>
        ${x.h ? `<div class="have"><b>What we have so far</b>${esc(x.h)}${x.s ? `<small>Source: ${esc(x.s)}</small>` : ''}</div>` : ''}
        <fieldset><legend>${x.n ? 'Tap every answer that is right' : 'Tap the right answer'}</legend><div class="ch${x.n ? ' many' : ''}">${x.c.map((c, k) => `<button type="button" data-c="${k}" aria-pressed="${(r.choices || []).includes(c)}"${dis}>${esc(c)}</button>`).join('')}</div></fieldset>
        <div class="more"><label for="pqV">${esc(x.m || 'Anything to add?')}</label><textarea id="pqV" placeholder="Type, or tap Talk instead"${can.edit ? '' : ' readonly'}>${esc(r.text || '')}</textarea>
          ${SpeechRec && can.edit ? `<button type="button" class="pq-mic${micOn ? ' on' : ''}" id="pqMic">${MIC}${micOn ? 'Stop talking' : 'Talk instead'}</button><p class="pq-live" id="pqLive"></p>` : ''}</div>
        <button type="button" class="pq-fub" id="pqFub" aria-pressed="${!!r.follow_up}"${dis}>${FLAG}<span>${r.follow_up ? 'Marked to follow up' : 'Follow up: I need to check this before I am sure'}</span></button>
        <div class="pq-fubox" id="pqFubox"${r.follow_up ? '' : ' hidden'}><label for="pqFn">What still needs checking?</label><textarea id="pqFn"${can.edit ? '' : ' readonly'}>${esc(r.fu_note || '')}</textarea></div>
        <div class="to"><label for="pqTo">Not yours to answer? Pass it to</label><select id="pqTo"${dis}><option value="">Keep it with me</option>${d.depts.map(o => `<option${r.to_dept === o ? ' selected' : ''}>${esc(o)}</option>`).join('')}</select></div>
        <div class="navb"><button type="button" data-a="prev"${S.i ? '' : ' disabled'}>Back</button><button type="button" class="allq" data-a="all">All questions</button>
          <button type="button" class="pri" data-a="next">${S.i < L.length - 1 ? 'Next question' : nextT ? 'Go to ' + esc(nextT) : can.edit ? 'Review and send' : 'See all answers'}</button><span class="said" id="pqSaid" role="status">${esc(said(r))}</span></div>
        <p class="note">Please leave out customer names, account numbers, and the steps we use to check who someone is.</p>`;
    }
    const line = r => [(r.choices || []).join('; '), (r.text || '').trim()].filter(Boolean).join('\n');
    function drawAnswers() {
      const n = total(); const fu = Q.filter(x => rec(x.id).follow_up); const passed = Q.filter(x => rec(x.id).to_dept);
      const missing = Q.length - n;
      $('#pqW').innerHTML = `${banner()}<h2>${n ? `${n} of ${Q.length} answered` : 'No answers yet'}</h2>
        <div class="pq-sum"><div><b>${n}</b>answered</div><div><b>${missing}</b>still open</div><div><b>${fu.length}</b>to follow up</div><div><b>${passed.length}</b>passed to a department</div></div>
        ${can.edit ? `<div class="navb" style="margin-top:0"><button class="pri" data-a="submit"${missing ? ' disabled' : ''}>Send to ${esc(R.approver || 'the approver')} for sign-off</button><span class="said">${missing ? `Answer or pass the last ${missing} question${missing === 1 ? '' : 's'} first.` : fu.length ? `${fu.length} follow-up${fu.length === 1 ? ' is' : 's are'} still open. You can send it, and the approver will see them.` : 'Everything is answered.'}</span></div>` : ''}
        ${can.decide ? `<div class="pr-card" style="margin-top:6px"><h3>Sign off</h3><label for="pqNote">Note for ${esc(R.owner || 'the owner')} (needed if you ask for changes)</label><textarea id="pqNote" style="min-height:72px"></textarea>
          <div class="navb"><button class="pri" data-a="approve">Approve</button><button data-a="changes">Ask for changes</button></div></div>` : ''}
        <div class="navb"><button data-a="copy">Copy every answer</button><span class="said" id="pqSaid2" role="status"></span></div>
        <div class="ans">${topics.map(t => { const L = Q.filter(x => x.t === t && (has(rec(x.id)) || rec(x.id).follow_up));
          return L.length ? `<h3>${esc(t)}</h3><dl>${L.map(x => { const r = rec(x.id);
            return `<div><dt>${esc(x.q)}<small>${x.w ? WHO[x.w] : ''}${x.kl ? ' · ' + esc(x.kl) : ''}</small></dt><dd>${r.follow_up ? `<span class="chk">Follow up${(r.fu_note || '').trim() ? ': ' + esc(r.fu_note.trim()) : ''}</span>${line(r) ? '\n' : ''}` : ''}${esc(line(r))}${r.to_dept ? `${line(r) ? '\n' : ''}<span class="ask">Ask ${esc(r.to_dept)}</span>` : ''}</dd>
              <button data-g="${x.id}">${can.edit ? 'Change' : 'Open'}</button></div>`; }).join('')}</dl>` : ''; }).join('')}</div>
        ${d.history.length ? `<details style="margin-top:26px"><summary style="cursor:pointer;font-weight:700;min-height:40px">Reminders sent for this review (${d.history.length})</summary><table class="pr-tbl"><tbody>${d.history.map(h => `<tr><td>${ft(h.created_at)}</td><td>${esc(h.who)}</td><td>${esc(h.role)}</td><td>${esc(h.kind)}</td><td>${esc(h.status)}</td></tr>`).join('')}</tbody></table></details>` : ''}`;
    }
    function draw() { drawNav(); drawList(); if (S.special) drawAnswers(); else drawQ(); drawSync(); }
    // Saving: each change is kept here and sent half a second after the last tap or keystroke.
    function put(o) {
      const x = cur(); const r = { ...rec(x.id), ...o };
      A[x.id] = r; pend[x.id] = r; sync = 'Saving'; drawSync();
      const s = $('#pqSaid'); if (s) s.textContent = said(r);
      clearTimeout(timer); timer = setTimeout(flush, 500);
    }
    async function flush() {
      for (const qid of Object.keys(pend)) {
        const r = pend[qid]; delete pend[qid];
        try { await C().api('PUT', `/prv/reviews/${R.id}/answers/${qid}`, { c: r.choices, v: r.text, to: r.to_dept, fu: r.follow_up, fn: r.fu_note }); sync = 'Saved'; }
        catch (err) { sync = 'Not saved'; C().toast(err.message); }
      }
      drawSync(); drawNav(); if (!S.special) { const b = $(`#pqList [data-i="${S.i}"] span`); if (b) b.innerHTML = ICON[state(cur().id)]; }
    }
    const stopMic = () => { if (rec0) { try { rec0.stop(); } catch { /* already stopped */ } } };
    const go = i => { stopMic(); S.special = null; S.i = Math.max(0, i); draw(); $('#pqMain').classList.remove('lst'); $('#pqPane').scrollTop = 0; window.scrollTo({ top: 0 }); };
    $('#pq').addEventListener('click', async e => {
      const b = e.target.closest('button'); if (!b) return; const ds = b.dataset;
      if (ds.t !== undefined) { S.t = ds.t; return go(0); }
      if (ds.sp) { stopMic(); await flush(); S.special = ds.sp; return draw(); }
      if (ds.f !== undefined) { S.f = ds.f; S.i = 0; return draw(); }
      if (ds.i !== undefined) return go(Number(ds.i));
      if (ds.g) { const x = Q.find(z => z.id === ds.g); S.t = x.t; S.f = ''; return go(F(S.t).indexOf(x)); }
      if (ds.c !== undefined && can.edit) {
        const x = cur(); const o = x.c[Number(ds.c)]; const r = rec(x.id); const on = (r.choices || []).includes(o);
        const c = x.n ? (on ? r.choices.filter(z => z !== o) : x.c.filter(z => z === o || (r.choices || []).includes(z))) : on ? [] : [o];
        main.querySelectorAll('.ch button').forEach((z, k) => z.setAttribute('aria-pressed', c.includes(x.c[k])));
        return put({ choices: c });
      }
      if (b.id === 'pqFub' && can.edit) { const fu = !rec(cur().id).follow_up; put({ follow_up: fu }); b.setAttribute('aria-pressed', fu); b.lastElementChild.textContent = fu ? 'Marked to follow up' : 'Follow up: I need to check this before I am sure'; $('#pqFubox').hidden = !fu; return; }
      if (b.id === 'pqMic') {
        if (micOn) return stopMic();
        const x = cur(); rec0 = new SpeechRec(); rec0.lang = 'en-US'; rec0.interimResults = true; rec0.continuous = true;
        rec0.onresult = ev => { let fin = ''; let part = ''; for (let k = ev.resultIndex; k < ev.results.length; k++) { if (ev.results[k].isFinal) fin += ev.results[k][0].transcript; else part += ev.results[k][0].transcript; }
          const lv = $('#pqLive'); if (lv) lv.textContent = part;
          if (fin && cur() === x) { const v = $('#pqV'); const cur0 = v.value; v.value = cur0 + (cur0 && !/\s$/.test(cur0) ? ' ' : '') + fin.trim(); put({ text: v.value }); } };
        rec0.onend = () => { micOn = false; rec0 = null; const m = $('#pqMic'); if (m) { m.className = 'pq-mic'; m.innerHTML = MIC + 'Talk instead'; } const lv = $('#pqLive'); if (lv) lv.textContent = ''; };
        rec0.onerror = ev => { const lv = $('#pqLive'); if (lv) lv.textContent = ev.error === 'not-allowed' ? 'The microphone is off for this page. You can still type.' : 'The microphone did not start. Try again, or type.'; };
        try { rec0.start(); micOn = true; b.className = 'pq-mic on'; b.innerHTML = MIC + 'Stop talking'; } catch { micOn = false; }
        return;
      }
      if (ds.a === 'prev') return go(S.i - 1);
      if (ds.a === 'all') { $('#pqMain').classList.add('lst'); return; }
      if (ds.a === 'next') { if (S.i < F(S.t).length - 1) return go(S.i + 1); const n = topics[topics.indexOf(S.t) + 1]; if (n) { S.t = n; return go(0); } await flush(); S.special = 'answers'; return draw(); }
      if (ds.a === 'copy') {
        const txt = topics.map(t => { const L = Q.filter(x => x.t === t && (has(rec(x.id)) || rec(x.id).follow_up)); return L.length ? t + '\n\n' + L.map(x => { const r = rec(x.id); return `${x.q}\n${line(r)}${r.to_dept ? `\nAsk ${r.to_dept}` : ''}${r.follow_up ? `\nFollow up${(r.fu_note || '').trim() ? ': ' + r.fu_note.trim() : ''}` : ''}`; }).join('\n\n') : ''; }).filter(Boolean).join('\n\n\n');
        try { await navigator.clipboard.writeText(`${R.area} product review\n\n${txt}`); $('#pqSaid2').textContent = 'Copied.'; } catch { $('#pqSaid2').textContent = 'Could not copy on this device.'; }
        return;
      }
      if (ds.a === 'submit') {
        await flush();
        if (!await C().ask(`Send the ${R.area} review to ${R.approver || 'the approver'} for sign-off? Answers lock until they approve it or ask for changes.`, { yes: 'Send it', danger: false })) return;
        try { await C().api('POST', `/prv/reviews/${R.id}/submit`); C().toast('Sent for sign-off.'); vReview(id); } catch (err) { C().toast(err.message); }
        return;
      }
      if (ds.a === 'approve' || ds.a === 'changes') {
        const note = $('#pqNote').value.trim();
        if (ds.a === 'changes' && !note) { C().toast('Add a note that says what needs to change.'); $('#pqNote').focus(); return; }
        try { const r = await C().api('POST', `/prv/reviews/${R.id}/decide`, { decision: ds.a === 'approve' ? 'approved' : 'changes', note }); C().toast(ds.a === 'approve' ? `Approved.${r.next ? ' The next review is on the calendar.' : ''}` : 'Sent back for changes.'); vReview(id); } catch (err) { C().toast(err.message); }
      }
    });
    $('#pq').addEventListener('input', e => {
      if (!can.edit) return;
      if (e.target.id === 'pqV') put({ text: e.target.value });
      if (e.target.id === 'pqFn') put({ fu_note: e.target.value });
    });
    $('#pq').addEventListener('change', e => { if (can.edit && e.target.id === 'pqTo') put({ to_dept: e.target.value }); });
    // Start on the first question not answered yet.
    if (!S.special) { const first = Q.find(x => !has(rec(x.id))); if (first) { S.t = first.t; S.i = F(S.t).indexOf(first); } }
    draw();
  }

  // ---------- Home card for owners and approvers ----------
  async function home() {
    if (!C().can('prv.use')) return '';
    const d = await C().get('/prv/home').catch(() => null);
    if (!d) return '';
    const mine = d.reviews.filter(r => (r.owner_id === d.me && ['open', 'changes'].includes(r.status) && r.band !== 'upcoming') || (r.approver_id === d.me && r.status === 'submitted'));
    if (!mine.length) return '';
    const r = mine[0];
    const what = r.status === 'submitted' ? `${esc(r.area)} is waiting for your sign-off` : `${esc(r.area)} is due ${fd(r.due_on)}`;
    return `<div class="panel" style="gap:6px"><span class="eyebrow">Product review</span><h2 style="margin:0">${what}</h2>
      <p class="muted" style="margin:0">${r.progress.answered} of ${r.progress.total} questions answered · ${esc(d.bands[r.band])}${mine.length > 1 ? ` · ${mine.length - 1} more` : ''}</p>
      <div><a class="btn sm red" href="#/product-reviews/r/${r.id}">${r.status === 'submitted' ? 'Review and sign off' : 'Open the review'}</a></div></div>`;
  }

  window.CC_MODS.push({
    name: 'prodreviews',
    routes: [[/^#\/product-reviews(?:\?(.*))?$/, vMain], [/^#\/product-reviews\/r\/(\d+)$/, vReview], [/^#\/product-reviews\/print(?:\?(.*))?$/, vPrint]],
    tools: () => (C().can('prv.manage') && C().hasAdmin() ? [['prv.manage', '#/product-reviews', 'cal', 'Product Review Calendar', 0, 'Product Book questionnaires: schedule, owners, approvers, reminders and the tracker']] : []),
    home
  });
})();
