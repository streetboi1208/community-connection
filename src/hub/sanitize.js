'use strict';
// Allow-list HTML sanitizer for Team Hub documents. Anything not listed is dropped; text is escaped.
const TAGS = new Set(['p', 'h2', 'h3', 'strong', 'b', 'em', 'i', 'u', 'ul', 'ol', 'li', 'br', 'a', 'blockquote']);
const escText = s => s.replace(/&(?!(amp|lt|gt|quot|#39|nbsp);)/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
function sanitize(html) {
  const s = String(html || '').replace(/<!--[\s\S]*?-->/g, '').replace(/<(script|style|iframe|object|embed|svg|math|template)[\s\S]*?<\/\1\s*>/gi, '');
  let out = ''; let i = 0;
  const re = /<\/?([a-zA-Z0-9]+)([^>]*)>/g; let m;
  while ((m = re.exec(s))) {
    out += escText(s.slice(i, m.index)); i = re.lastIndex;
    const tag = m[1].toLowerCase(); const closing = m[0][1] === '/';
    if (tag === 'div') { if (closing) out += '</p>'; else out += '<p>'; continue; }
    if (!TAGS.has(tag)) continue;
    if (closing) { if (tag !== 'br') out += `</${tag}>`; continue; }
    if (tag === 'a') {
      const href = (m[2].match(/href\s*=\s*("([^"]*)"|'([^']*)')/i) || [])[2] || (m[2].match(/href\s*=\s*'([^']*)'/i) || [])[1] || '';
      out += /^(https?:|mailto:)/i.test(href.trim()) ? `<a href="${href.trim().replace(/"/g, '&quot;')}" rel="noopener noreferrer" target="_blank">` : '<a>';
      continue;
    }
    out += tag === 'br' ? '<br>' : `<${tag}>`;
  }
  out += escText(s.slice(i));
  return out.replace(/<p>\s*<\/p>/g, '').slice(0, 200000);
}
module.exports = { sanitize };
