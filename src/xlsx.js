'use strict';
// A small, dependency-free reader for the first worksheet of an Excel .xlsx file.
// Enough for HR roster and volunteer-history exports: text, numbers, booleans and dates.
// It never runs macros or formulas (it reads the cached values Excel saved).
const zlib = require('zlib');

const MAX_UNZIPPED = 40 * 1024 * 1024; // guards against "zip bombs"

function unzip(buf) {
  // End of central directory record: last 22+ bytes of the file.
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 66000); i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error('not a zip');
  const count = buf.readUInt16LE(eocd + 10);
  let p = buf.readUInt32LE(eocd + 16);
  const files = {};
  let total = 0;
  for (let n = 0; n < count; n++) {
    if (buf.readUInt32LE(p) !== 0x02014b50) throw new Error('bad zip directory');
    const method = buf.readUInt16LE(p + 10);
    const csize = buf.readUInt32LE(p + 20);
    const usize = buf.readUInt32LE(p + 24);
    const nlen = buf.readUInt16LE(p + 28), xlen = buf.readUInt16LE(p + 30), clen = buf.readUInt16LE(p + 32);
    const off = buf.readUInt32LE(p + 42);
    const name = buf.toString('utf8', p + 46, p + 46 + nlen);
    p += 46 + nlen + xlen + clen;
    files[name] = () => {
      if (buf.readUInt32LE(off) !== 0x04034b50) throw new Error('bad zip entry');
      const start = off + 30 + buf.readUInt16LE(off + 26) + buf.readUInt16LE(off + 28);
      const raw = buf.subarray(start, start + csize);
      total += usize;
      if (total > MAX_UNZIPPED) throw new Error('too large');
      if (method === 0) return raw;
      if (method === 8) return zlib.inflateRawSync(raw, { maxOutputLength: MAX_UNZIPPED });
      throw new Error('unsupported compression');
    };
  }
  return files;
}

const unxml = s => s.replace(/&(lt|gt|quot|apos|amp|#x[0-9a-f]+|#\d+);/gi, (m, e) => {
  const k = e.toLowerCase();
  if (k === 'lt') return '<'; if (k === 'gt') return '>'; if (k === 'quot') return '"'; if (k === 'apos') return "'"; if (k === 'amp') return '&';
  return String.fromCodePoint(k[1] === 'x' ? parseInt(k.slice(2), 16) : parseInt(k.slice(1), 10));
});
const texts = xml => { let s = ''; xml.replace(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g, (m, t) => { s += t; return m; }); return unxml(s); };
const colIndex = ref => { let n = 0; for (const ch of ref.replace(/\d+$/, '')) n = n * 26 + (ch.charCodeAt(0) - 64); return n - 1; };

// Excel stores dates as days since 1899-12-30.
function serialToIso(v, withTime) {
  const ms = Math.round((v - 25569) * 86400000);
  const d = new Date(ms);
  if (isNaN(d)) return String(v);
  const iso = d.toISOString();
  return withTime ? iso.slice(11, 16) : iso.slice(0, 10);
}

function readXlsx(buf) {
  let files;
  try { files = unzip(buf); } catch (e) { const err = new Error("That file isn't a readable Excel (.xlsx) file. Save it as .xlsx or CSV and try again."); err.status = 400; throw err; }
  const get = name => (files[name] ? files[name]().toString('utf8') : null);
  // First sheet in the workbook's tab order.
  let sheetPath = 'xl/worksheets/sheet1.xml';
  const wb = get('xl/workbook.xml'); const rels = get('xl/_rels/workbook.xml.rels');
  if (wb && rels) {
    const first = /<sheet\b[^>]*\br:id="([^"]+)"/.exec(wb) || /<sheet\b[^>]*\bid="([^"]+)"/.exec(wb);
    if (first) {
      const rel = new RegExp(`<Relationship\\b[^>]*Id="${first[1]}"[^>]*>`).exec(rels);
      const target = rel && /Target="([^"]+)"/.exec(rel[0]);
      if (target) sheetPath = target[1].startsWith('/') ? target[1].slice(1) : 'xl/' + target[1].replace(/^\.\//, '');
    }
  }
  const sheet = get(sheetPath);
  if (!sheet) { const err = new Error('That Excel file has no worksheet to read.'); err.status = 400; throw err; }
  const shared = [];
  const ss = get('xl/sharedStrings.xml');
  if (ss) ss.replace(/<si>([\s\S]*?)<\/si>/g, (m, x) => { shared.push(texts(x)); return m; });
  // Which cell styles are dates or times.
  const dateStyle = []; const timeStyle = [];
  const styles = get('xl/styles.xml');
  if (styles) {
    const custom = {};
    styles.replace(/<numFmt\b[^>]*numFmtId="(\d+)"[^>]*formatCode="([^"]*)"/g, (m, id, code) => { custom[id] = unxml(code); return m; });
    const xfs = (/<cellXfs\b[^>]*>([\s\S]*?)<\/cellXfs>/.exec(styles) || [])[1] || '';
    let i = 0;
    xfs.replace(/<xf\b[^>]*>/g, m => {
      const id = Number((/numFmtId="(\d+)"/.exec(m) || [])[1] || 0);
      const code = (custom[id] || '').replace(/"[^"]*"|\[[^\]]*\]|\\./g, '').toLowerCase();
      const isDate = (id >= 14 && id <= 17) || id === 22 || /[dy]/.test(code) || (/m/.test(code) && !/[hs]/.test(code));
      const isTime = (id >= 18 && id <= 21) || (id >= 45 && id <= 47) || (!isDate && /h/.test(code));
      dateStyle[i] = isDate; timeStyle[i] = isTime; i++;
      return m;
    });
  }
  const rows = [];
  sheet.replace(/<row\b[^>]*>([\s\S]*?)<\/row>/g, (m, rx) => {
    const row = [];
    rx.replace(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g, (cm, attrs, inner = '') => {
      const ref = (/\br="([A-Z]+\d+)"/.exec(attrs) || [])[1];
      const t = (/\bt="(\w+)"/.exec(attrs) || [])[1] || 'n';
      const s = Number((/\bs="(\d+)"/.exec(attrs) || [])[1] || 0);
      const v = (/<v>([\s\S]*?)<\/v>/.exec(inner) || [])[1];
      let val = '';
      if (t === 's') val = shared[Number(v)] ?? '';
      else if (t === 'inlineStr') val = texts(inner);
      else if (t === 'b') val = v === '1' ? 'TRUE' : 'FALSE';
      else if (t === 'str' || t === 'e') val = v != null ? unxml(v) : '';
      else if (v != null) {
        const num = Number(v);
        if (dateStyle[s] && num >= 1) val = serialToIso(num, false);
        else if (timeStyle[s] || (dateStyle[s] && num < 1)) val = serialToIso(num, true);
        else val = String(num);
      }
      const ci = ref ? colIndex(ref) : row.length;
      while (row.length < ci) row.push('');
      row[ci] = val;
      return cm;
    });
    rows.push(row);
    return m;
  });
  return rows.filter(r => r.some(x => String(x).trim() !== ''));
}

module.exports = { readXlsx, serialToIso };
