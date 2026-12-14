'use strict';
// Builds read-only PDF snapshots with PDFKit (no browser needed on the server).
const PDFDocument = require('pdfkit');
const NAVY = '#26337a', RED = '#cc0000', GRAY = '#5f5f5f', LINE = '#dadada';

function begin(title, { subtitle, sample, final, landscape } = {}) {
  const doc = new PDFDocument({ size: 'LETTER', layout: landscape ? 'landscape' : 'portrait', margin: 48, info: { Title: title, Author: 'CNB Community Connection Team Hub' } });
  const chunks = []; doc.on('data', c => chunks.push(c));
  const done = new Promise(res => doc.on('end', () => res(Buffer.concat(chunks))));
  const W = doc.page.width;
  doc.rect(0, 0, W, 78).fill(NAVY);
  doc.fillColor('#fff').font('Helvetica-Bold').fontSize(20).text(title, 48, 22, { width: W - 96 });
  doc.font('Helvetica').fontSize(10).text(subtitle || '', 48, 50, { width: W - 96 });
  doc.y = 96; doc.x = 48;
  const tags = [final ? 'FINAL: approved items only' : 'WORKING DRAFT', sample ? 'Sample data' : null, 'Internal use only. No customer data.'].filter(Boolean);
  doc.fillColor(final ? NAVY : RED).font('Helvetica-Bold').fontSize(9).text(tags.join('   |   '), { width: W - 96 });
  doc.moveDown(0.8).fillColor('#1f1f1f').font('Helvetica').fontSize(11);
  return { doc, done, W };
}
const h = (doc, t, size = 14) => { doc.moveDown(0.4).fillColor(NAVY).font('Helvetica-Bold').fontSize(size).text(t).fillColor('#1f1f1f').font('Helvetica').fontSize(11); };
// Always start at the left margin (or o.x) on the current line, full width unless told otherwise.
const p = (doc, t, o = {}) => doc.fillColor(o.color || '#1f1f1f').font(o.bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(o.size || 11)
  .text(t, o.x == null ? 48 : o.x, doc.y, { width: o.width || doc.page.width - 96 - (o.x ? o.x - 48 : 0), indent: o.indent || 0 });
const rule = (doc, W) => { doc.moveDown(0.3); doc.strokeColor(LINE).moveTo(48, doc.y).lineTo(W - 48, doc.y).stroke(); doc.moveDown(0.3); };

// Rich text (already sanitized) to simple PDF blocks.
function htmlBlocks(html) {
  const out = [];
  const decode = s => s.replace(/<[^>]+>/g, '').replace(/&nbsp;/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&').trim();
  const re = /<(h2|h3|p|li|blockquote)[^>]*>([\s\S]*?)<\/\1>/gi; let m;
  while ((m = re.exec(html))) { const t = decode(m[2]); if (t) out.push([m[1].toLowerCase(), t]); }
  if (!out.length) { const t = decode(html); if (t) out.push(['p', t]); }
  return out;
}
async function docPdf(d, opt) {
  const { doc, done } = begin(d.title, opt);
  for (const [tag, t] of htmlBlocks(d.body)) {
    if (tag === 'h2') h(doc, t, 14); else if (tag === 'h3') h(doc, t, 12);
    else if (tag === 'li') p(doc, '•  ' + t, { indent: 12 });
    else if (tag === 'blockquote') p(doc, t, { color: GRAY, indent: 12 });
    else { p(doc, t); doc.moveDown(0.3); }
  }
  doc.end(); return done;
}
async function calendarPdf(months, names, opt) {
  const { doc, done, W } = begin(opt.title, { ...opt, landscape: true });
  const colW = (W - 96 - 12) / 2;
  months.forEach((m, i) => {
    if (doc.y > doc.page.height - 120) doc.addPage();
    const y = doc.y;
    doc.fillColor(NAVY).font('Helvetica-Bold').fontSize(13).text(m.label, 48, y, { width: 150 });
    doc.fillColor(m.include ? GRAY : RED).font('Helvetica').fontSize(9).text(m.statusText, 200, y + 3, { width: W - 248 });
    doc.y = y + 18;
    if (!m.include) { p(doc, 'Left out of this final PDF because it is not approved by Compliance yet.', { color: GRAY, size: 10 }); rule(doc, W); return; }
    p(doc, m.hook ? `Hook: ${m.hook}` : 'Hook: (none)', { size: 10 });
    const yy = doc.y + 2;
    doc.fillColor(NAVY).font('Helvetica-Bold').fontSize(10).text('Consumer', 48, yy, { width: colW });
    doc.fillColor('#1f1f1f').font('Helvetica').text(m.consumer.map(s => names[s] || s).join(', ') || '(empty)', 48, doc.y, { width: colW });
    const yl = doc.y;
    doc.fillColor(RED).font('Helvetica-Bold').text('Commercial', 60 + colW, yy, { width: colW });
    doc.fillColor('#1f1f1f').font('Helvetica').text(m.commercial.map(s => names[s] || s).join(', ') || '(empty)', 60 + colW, doc.y, { width: colW });
    doc.y = Math.max(yl, doc.y);
    doc.moveDown(0.2);
    if (m.channels?.length) p(doc, 'Channels: ' + m.channels.join('; '), { size: 9, color: GRAY });
    if (m.assets?.length) p(doc, 'Final assets: ' + m.assets.join('; '), { size: 9, color: GRAY });
    rule(doc, W);
    void i;
  });
  doc.end(); return done;
}
async function boardPdf(cols, opt) {
  const { doc, done } = begin(opt.title, opt);
  for (const [label, cards] of cols) {
    h(doc, `${label} (${cards.length})`, 13);
    for (const c of cards) p(doc, `•  ${c.body}${c.meta ? '  [' + c.meta + ']' : ''}`, { indent: 10, size: 10 });
    if (!cards.length) p(doc, '(none)', { color: GRAY, size: 10 });
  }
  doc.end(); return done;
}
async function tablePdf(title, sections, opt) {
  const { doc, done, W } = begin(title, { ...opt, landscape: true });
  for (const s of sections) {
    h(doc, s.heading, 13);
    if (s.note) p(doc, s.note, { color: GRAY, size: 9 });
    if (s.bars) {
      const max = Math.max(1, ...s.bars.map(b => b.value));
      const x0 = 48, y0 = doc.y + 4, hgt = 120, bw = Math.min(28, (W - 96) / s.bars.length - 4);
      s.bars.forEach((b, i) => {
        const bh = (b.value / max) * hgt; const x = x0 + i * (bw + 4);
        doc.rect(x, y0 + hgt - bh, bw, bh).fill(b.mark ? RED : NAVY);
        doc.fillColor(GRAY).fontSize(6).text(b.label, x - 2, y0 + hgt + 3, { width: bw + 4, align: 'center' });
      });
      doc.y = y0 + hgt + 20; doc.x = 48;
      if (s.legend) p(doc, s.legend, { size: 8, color: GRAY });
    }
    if (s.rows) {
      const cw = (W - 96) / s.cols.length;
      const row = (cells, bold) => {
        if (doc.y > doc.page.height - 60) doc.addPage();
        const y = doc.y;
        cells.forEach((c, i) => doc.fillColor(bold ? NAVY : '#1f1f1f').font(bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(9).text(String(c), 48 + i * cw, y, { width: cw - 6 }));
        doc.y = y + 14; doc.x = 48;
      };
      row(s.cols, true);
      for (const r of s.rows) row(r, r.bold);
    }
    doc.moveDown(0.5);
  }
  doc.end(); return done;
}
module.exports = { docPdf, calendarPdf, boardPdf, tablePdf };
