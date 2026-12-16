'use strict';
// Reading CNB's HR policies into sections Ledger can cite (Eddie, Dec 16 2026).
//   - Word files (.docx) are read here on the server: word/document.xml, with Word's own heading styles.
//   - PDFs are read in the Administrator's browser with pdf.js (the same copy The Rising Sun uses) and arrive as
//     one string of words per page.
//   - The old Word format (.doc, a "compound file") can't be read: the admin is asked to save it as .docx or PDF.
//     (A file named .doc that is really a .docx inside, like the 2026 Suspected Misconduct policy, reads fine.)
// Sections: each heading starts a section; a long section is split into parts so every citation stays specific.
const zlib = require('zlib');

const MAX_WORDS = 450;      // a section longer than this is split into parts
const MIN_WORDS = 3;        // headings with nothing under them are dropped

function kind(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 8) return 'unknown';
  if (buf.slice(0, 5).toString('latin1') === '%PDF-') return 'pdf';
  if (buf[0] === 0x50 && buf[1] === 0x4b && buf[2] === 0x03 && buf[3] === 0x04) return 'zip';
  if (buf.slice(0, 8).equals(Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]))) return 'doc';
  return 'unknown';
}

// ---------- a small zip reader (stored or deflated entries; enough for Word files) ----------
function unzip(buf, wanted) {
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 66000); i--) if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  if (eocd < 0) throw new Error('not a zip file');
  const count = buf.readUInt16LE(eocd + 10);
  let p = buf.readUInt32LE(eocd + 16);
  const out = {};
  for (let n = 0; n < count && p + 46 <= buf.length; n++) {
    if (buf.readUInt32LE(p) !== 0x02014b50) break;
    const method = buf.readUInt16LE(p + 10), csize = buf.readUInt32LE(p + 20);
    const nlen = buf.readUInt16LE(p + 28), xlen = buf.readUInt16LE(p + 30), clen = buf.readUInt16LE(p + 32);
    const local = buf.readUInt32LE(p + 42);
    const name = buf.slice(p + 46, p + 46 + nlen).toString('utf8');
    p += 46 + nlen + xlen + clen;
    if (!wanted.includes(name)) continue;
    const start = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
    const data = buf.slice(start, start + csize);
    out[name] = method === 0 ? data : method === 8 ? zlib.inflateRawSync(data) : null;
  }
  return out;
}

const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
const unxml = s => s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e) => (e[0] === '#' ? String.fromCodePoint(e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : Number(e.slice(1))) : ENT[e] || m));

// Word paragraphs as lines. Headings (Word "heading 1-4" or "Title" styles) are marked with "\u0001" in front.
function docxLines(buf) {
  const parts = unzip(buf, ['word/document.xml', 'word/styles.xml']);
  const xml = parts['word/document.xml'];
  if (!xml) throw new Error('no word/document.xml');
  const styles = {};
  const sx = parts['word/styles.xml'] ? parts['word/styles.xml'].toString('utf8') : '';
  for (const m of sx.matchAll(/<w:style\b[^>]*w:styleId="([^"]+)"[^>]*>([\s\S]*?)<\/w:style>/g)) {
    const nm = (m[2].match(/<w:name w:val="([^"]+)"/) || [])[1] || '';
    styles[m[1]] = nm.toLowerCase();
  }
  const isHeadingStyle = id => {
    const nm = styles[id] || String(id).toLowerCase();
    return /^heading [1-4]$/.test(nm) || /^heading[1-4]$/.test(nm) || nm === 'title';
  };
  const isTocStyle = id => /^toc/i.test(styles[id] || id);
  const body = xml.toString('utf8').replace(/<w:del\b[\s\S]*?<\/w:del>/g, '');
  const lines = [];
  for (const m of body.matchAll(/<w:p\b[^>]*?(?:\/>|>([\s\S]*?)<\/w:p>)/g)) {
    const p = m[1] || '';
    const st = (p.match(/<w:pStyle w:val="([^"]+)"/) || [])[1];
    if (st && isTocStyle(st)) continue;
    if (/<w:instrText[^>]*>\s*TOC\b/.test(p)) continue;
    let t = '';
    for (const r of p.matchAll(/<w:t(?:\s[^>]*)?>([^<]*)<\/w:t>|<w:tab\/>|<w:br\/>|<w:cr\/>/g)) t += r[1] != null ? unxml(r[1]) : r[0] === '<w:tab/>' ? ' ' : '\n';
    t = t.replace(/[ \t ]+/g, ' ').trim();
    if (!t) { lines.push(''); continue; }
    const heading = st && isHeadingStyle(st) && t.length <= 90 && !/[;,:]$|;\s*(?:or|and)$/.test(t) && !/^[a-z]/.test(t)
      && !(/\.$/.test(t) && t.split(/\s+/).length > 4) && t.split(/\s+/).length <= 12;
    lines.push(heading ? '\u0001' + t : t);
  }
  return lines.join('\n');
}

// ---------- headings in plain text (PDFs) ----------
const LEADERS = /\.{4,}|…{2,}|_{4,}|(?:\. ){4,}/;
const RUNNING = /^(?:page\s+\d+(?:\s+of\s+\d+)?|.{0,90}\bpage\s+\d+(?:\s+of\s+\d+)?)$/i;
function isHeadingLine(line) {
  const s = line.trim();
  if (!s || s.length > 80 || LEADERS.test(s) || !/^[A-Za-z0-9(]/.test(s)) return false;
  if (/[,;:]$/.test(s)) return false;
  // Handbook style: "302 VACATION POLICY" or "302 Vacation Policy"
  if (/^\d{3}\s+[A-Z][A-Z0-9 &/'’,()-]+$/.test(s)) return true;
  if (/^\d{3}\s+[A-Z][A-Za-z&/'’,()\- ]{2,60}$/.test(s) && s.split(/\s+/).length <= 9) return true;
  // Lettered or numbered sections: "A. Agreement to use Dispute Resolution Procedure", "2.3 Data Storage"
  // Numbered ones must read like a title (mostly capitalized words), so a numbered step in a list isn't taken for one.
  if (/^(?:[A-Z]|[IVX]{1,4}|\d{1,2}(?:\.\d{1,2})*)[.)]?\s+[A-Z][^.!?]{2,70}$/.test(s) && s.split(/\s+/).length <= 12 && !/^[A-Z]\s+[A-Z]\b/.test(s)) {
    if (!/^\d/.test(s)) return true;
    const w = s.split(/\s+/).slice(1).filter(x => !/^(?:a|an|and|of|the|to|for|in|on|or|with|at|by|&|-)$/i.test(x));
    if (w.length && w.filter(x => /^[A-Z0-9(]/.test(x)).length / w.length >= 0.75) return true;
  }
  // SHORT ALL-CAPS LINES (long all-caps paragraphs, like an acknowledgement in capitals, don't count)
  const letters = s.replace(/[^A-Za-z]/g, '');
  if (letters.length >= 4 && s === s.toUpperCase() && s.split(/\s+/).length <= 7 && !/[.!?]$/.test(s)) return true;
  return false;
}

const words = s => (String(s).match(/\S+/g) || []).length;
const titleCase = s => s.toLowerCase().replace(/(^|[\s(/&-])([a-z])/g, (m, a, b) => a + b.toUpperCase())
  .replace(/\b(And|Of|The|To|For|In|On|Or|With|A|An|At|By)\b/g, (m, w, i) => (i === 0 ? m : m.toLowerCase()))
  .replace(/\b(Cnb|Ada|Cobra|Fmla|Eeo|Ai|Tcpa|Ftc|Usa|Pto|Fdic|Ii|Iii)\b/g, m => m.toUpperCase())
  .replace(/\b(\d{3}\s+)([a-z])/, (m, a, b) => a + b.toUpperCase())
  .replace(/^([ivx]{1,4})\./i, m => m.toUpperCase());
// Headings in capitals read better in title case: "302 VACATION POLICY" -> "302 Vacation Policy".
const niceHeading = h => { const s = h.replace(/\s+/g, ' ').trim(); return s === s.toUpperCase() && /[A-Z]{3}/.test(s) ? titleCase(s) : s; };

// pages: array of strings (one per PDF page; a Word file is one "page" with no page numbers).
// Returns [{ n, heading, page, body, words }].
function sections(pages, { hasPages = true } = {}) {
  const raw = [];
  let cur = { heading: 'Opening', page: hasPages ? 1 : null, lines: [] };
  const push = () => { if (cur.lines.join(' ').trim()) raw.push(cur); };
  pages.forEach((pg, i) => {
    // A section number alone on its line ("101"), then its title a line or two later ("At-Will Employment"): one heading.
    const lines = String(pg || '').split(/\r?\n/);
    for (let k = 0; k < lines.length; k++) {
      if (!hasPages || !/^\s*\d{3}\s*$/.test(lines[k])) continue;
      let j = k + 1; while (j < lines.length && !lines[j].trim()) j++;
      const t = (lines[j] || '').trim();
      if (j < lines.length && j - k <= 3 && t.length <= 60 && /^[A-Z]/.test(t) && !/[.,;:]$/.test(t) && t.split(/\s+/).length <= 8) {
        lines[k] = '\u0001' + lines[k].trim() + ' ' + t; lines.splice(k + 1, j - k);
      }
    }
    for (const ln of lines) {
      const marked = ln.startsWith('\u0001');
      const s = (marked ? ln.slice(1) : ln).replace(/[ \t ]+/g, ' ').trim();
      if (!s) { cur.lines.push(''); continue; }
      if (RUNNING.test(s) || LEADERS.test(s)) continue;
      if (/^table of contents$/i.test(s)) { push(); cur = { heading: 'Table of Contents', page: hasPages ? i + 1 : null, lines: [], toc: true }; continue; }
      if (marked || (hasPages && isHeadingLine(s))) {
        // Two heading lines in a row ("DISPUTE RESOLUTION PROCEDURE" / "& MUTUAL BINDING ARBITRATION AGREEMENT") join up.
        const empty = !cur.lines.join('').trim() && !cur.toc;
        if (empty && !marked && cur.heading !== 'Opening' && (/^[&(]/.test(s) || /(?:&|\b(?:AND|OF|THE|FOR))$/.test(cur.heading)) && (cur.heading + ' ' + s).length <= 110) { cur.heading += ' ' + s; continue; }
        // An empty heading just before another one (a Word "Policies" chapter heading) gives way to the more specific one.
        if (empty && cur.heading !== 'Opening') { cur = { heading: s, page: hasPages ? i + 1 : cur.page, lines: [] }; continue; }
        push();
        cur = { heading: s, page: hasPages ? i + 1 : null, lines: [] };
        continue;
      }
      cur.lines.push(s);
    }
  });
  push();
  const out = [];
  for (const sec of raw) {
    if (sec.toc) continue;
    // Paragraphs: blank lines split them; lines inside a paragraph join with spaces.
    const paras = [];
    let buf = [];
    for (const l of sec.lines) { if (!l || !hasPages) { if (l && !hasPages) buf.push(l); if (buf.length) paras.push(buf.join(' ')); buf = []; } else buf.push(l); }
    if (buf.length) paras.push(buf.join(' '));
    const text = paras.map(p => p.replace(/\s+/g, ' ').trim()).filter(Boolean);
    if (words(text.join(' ')) < MIN_WORDS) continue;
    // Split long sections at paragraph breaks.
    const chunks = [];
    let c = [];
    for (const p of text) {
      if (c.length && words(c.join(' ')) + words(p) > MAX_WORDS) { chunks.push(c); c = []; }
      c.push(p);
    }
    if (c.length) chunks.push(c);
    const heading = niceHeading(sec.heading);
    chunks.forEach((ch, k) => {
      const body = ch.join('\n');
      out.push({ n: out.length + 1, heading: chunks.length > 1 ? `${heading} (part ${k + 1} of ${chunks.length})` : heading, page: sec.page, body, words: words(body) });
    });
  }
  return out;
}

// ---------- guesses for the review screen ----------
const MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];
// "APPROVED BY THE BOARD OF DIRECTORS March 18, 2026", "April 15,2026", "September 16th, 2026" -> 2026-03-18 ...
function guessDate(text) {
  const s = String(text || '').slice(0, 6000);
  const near = s.match(/(?:approved|adopted|effective|revised)[^\n]{0,60}?([A-Za-z]{3,9})\.?\s+(\d{1,2})(?:st|nd|rd|th)?\s*,\s*((?:19|20)\d{2})/i)
    || s.match(/\b([A-Za-z]{3,9})\.?\s+(\d{1,2})(?:st|nd|rd|th)?\s*,\s*((?:19|20)\d{2})/);
  if (near) {
    const m = MONTHS.findIndex(x => x.startsWith(near[1].toLowerCase().slice(0, 3)));
    const d = Number(near[2]);
    if (m >= 0 && d >= 1 && d <= 31) return `${near[3]}-${String(m + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
  }
  return null;
}
// "CNB_Acceptable_Use_Policy__2_.docx" -> "Acceptable Use Policy"; "Employee_Handbook_2026__1_.pdf" -> "Employee Handbook".
function guessTitle(fileName) {
  let s = String(fileName || '').replace(/\.(pdf|docx?|txt)$/i, '').replace(/^[0-9a-f]{8}-/i, '');
  s = s.replace(/_+/g, ' ').replace(/\b\d{1,2}\.(?=(?:19|20)\d{2}\b)/g, ' ').replace(/\(\s*\d+\s*\)/g, ' ').replace(/\s\d\s*$/g, ' ').replace(/\b(19|20)\d{2}\b/g, ' ').replace(/^\s*CNB\s+/i, '');
  s = s.replace(/\s+\d{1,2}\s*$/, '').replace(/\s+/g, ' ').trim();
  return s ? s.replace(/(^|[\s(/-])([a-z])/g, (m, a, c) => a + c.toUpperCase()) : 'CNB Policy';
}

module.exports = { kind, unzip, docxLines, isHeadingLine, sections, guessDate, guessTitle, niceHeading, MAX_WORDS };
