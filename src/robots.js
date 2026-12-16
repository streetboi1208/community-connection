'use strict';
// Keep the whole site out of search engines, AI crawlers and link previews (Eddie, Dec 16 2026:
// "nothing from the website should have SEO data or be searchable").
//
// Four layers, all on by default:
//   1. X-Robots-Tag on EVERY response: pages, API answers, photos, videos, newsletter PDFs, calendar files.
//      Search engines read this header even on files that have no HTML (PDFs, images, video).
//   2. robots.txt that asks every crawler to stay out of the whole site.
//   3. Known AI crawlers, search engines and link-preview bots get "403 Private site" from the server itself
//      (robots.txt is only a polite request; this enforces it for bots that say who they are).
//   4. <meta name="robots"> in every HTML page we serve (belt and braces for crawlers that only read the page).
//
// These rules stop well-behaved search engines. They do NOT stop a person who has a link; sign-in does that.
//
// ROBOTS_ALLOW_CRAWL=true (Render > Environment) serves a robots.txt that lets crawlers in, while the noindex
// header stays on. Use it only for a few weeks if Google has already listed a page: Google has to be able to
// fetch the page to see "noindex" and drop it. Remove the setting afterwards.
const TAG = 'noindex, nofollow, noarchive, nosnippet, noimageindex, notranslate';

// AI crawlers and AI "fetch this link" agents (Eddie, Dec 16 2026: nothing goes out for other AI models to learn from).
// Named in robots.txt AND turned away by the server, because robots.txt is only a request.
// Google-Extended and Applebot-Extended are robots.txt names only (those companies crawl with their normal bots),
// so they are listed in robots.txt; the server block catches Googlebot/Applebot below.
const AI_BOTS = ['GPTBot', 'ChatGPT-User', 'OAI-SearchBot', 'ClaudeBot', 'Claude-User', 'Claude-SearchBot', 'anthropic-ai', 'CCBot',
  'Google-Extended', 'Google-CloudVertexBot', 'PerplexityBot', 'Perplexity-User', 'Bytespider', 'Applebot-Extended', 'meta-externalagent',
  'meta-externalfetcher', 'FacebookBot', 'Amazonbot', 'cohere-ai', 'cohere-training-data-crawler', 'Diffbot', 'YouBot', 'DuckAssistBot',
  'MistralAI-User', 'AI2Bot', 'Ai2Bot-Dolma', 'ImagesiftBot', 'Timpibot', 'omgili', 'omgilibot', 'PetalBot', 'Kangaroo Bot', 'img2dataset'];
// Search engines, web archives and link-preview bots (the cards Teams, Slack, Facebook, LinkedIn etc. draw for a pasted link).
const SEARCH_BOTS = ['Googlebot', 'Google-InspectionTool', 'GoogleOther', 'Storebot-Google', 'AdsBot-Google', 'bingbot', 'BingPreview', 'msnbot',
  'Slurp', 'DuckDuckBot', 'Baiduspider', 'YandexBot', 'YandexImages', 'Applebot', 'Sogou', 'SeznamBot', 'Exabot', 'Qwantbot', 'archive.org_bot',
  'ia_archiver', 'facebookexternalhit', 'Twitterbot', 'LinkedInBot', 'Slackbot', 'Discordbot', 'TelegramBot', 'WhatsApp', 'SkypeUriPreview',
  'redditbot', 'Embedly', 'Pinterestbot', 'AhrefsBot', 'SemrushBot', 'MJ12bot', 'DotBot'];
const esc = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const AI_RE = new RegExp(AI_BOTS.map(esc).join('|'), 'i');
const SEARCH_RE = new RegExp(SEARCH_BOTS.map(esc).join('|'), 'i');
const META = `<meta name="robots" content="${TAG}">`;

const allowCrawl = () => /^(1|true|yes|on)$/i.test(String(process.env.ROBOTS_ALLOW_CRAWL || ''));

// Which known bot this is, if any: 'ai', 'search' or null. Ordinary browsers and phones are never matched.
function botKind(ua) {
  ua = String(ua || '');
  if (!ua) return null;
  if (AI_RE.test(ua)) return 'ai';
  if (SEARCH_RE.test(ua)) return 'search';
  return null;
}

function header(req, res, next) {
  res.setHeader('X-Robots-Tag', TAG);
  // Known crawlers may read robots.txt (so they see "stay out") and nothing else.
  if (req.path === '/robots.txt') return next();
  const kind = botKind(req.get('user-agent'));
  if (kind === 'ai' || (kind === 'search' && !allowCrawl())) {
    res.set('Cache-Control', 'no-store');
    return res.status(403).type('text/plain').send('Private site. Not available to crawlers.');
  }
  next();
}

function robotsTxt(req, res) {
  res.set('Cache-Control', 'public, max-age=3600');
  // AI crawlers are always told to stay out, by name, even while search engines are briefly let back in.
  const ai = AI_BOTS.map(b => `User-agent: ${b}`).join('\n') + '\nDisallow: /\n\n';
  res.type('text/plain').send('# Private site for Community National Bank employees. Not for search engines or AI training.\n\n' + ai + (allowCrawl()
    ? '# Crawling is allowed for a short time only so search engines can see "noindex" and drop old listings.\nUser-agent: *\nAllow: /\n'
    : 'User-agent: *\nDisallow: /\n'));
}

// Adds the robots meta tag to an HTML page that doesn't have one yet (used for pages built in code).
function addMeta(html) {
  if (/<meta\s+name=["']robots["']/i.test(html)) return html;
  return html.replace(/<head([^>]*)>/i, m => m + META);
}

function mount(app) {
  app.use(header);
  app.get('/robots.txt', robotsTxt);
}

module.exports = { TAG, META, AI_BOTS, SEARCH_BOTS, botKind, mount, addMeta, robotsTxt };
