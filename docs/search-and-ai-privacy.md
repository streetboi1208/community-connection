# Keeping Community Connection out of search engines and AI

_Last updated: December 16, 2026_

Eddie's rule (Dec 16, 2026): nothing from the site should have SEO data or be searchable, and nothing should go out for other AI models to learn from.

## What the site does

| Layer | What it does | Where |
|---|---|---|
| No-index header | Every response (pages, API answers, photos, newsletter PDFs, videos, calendar files) carries `X-Robots-Tag: noindex, nofollow, noarchive, nosnippet, noimageindex, notranslate`. Search engines obey this header on files that aren't web pages, too. | `src/robots.js` |
| robots.txt | Tells every crawler to stay out of the whole site (`Disallow: /`) and names the AI crawlers one by one (GPTBot, ChatGPT-User, OAI-SearchBot, ClaudeBot, anthropic-ai, CCBot, Google-Extended, PerplexityBot, Bytespider, Applebot-Extended, meta-externalagent, Amazonbot and more). It no longer lists private paths such as /hub. | `src/robots.js` |
| Server block | Known AI crawlers, search engines and link-preview bots (Teams, Slack, Facebook, LinkedIn cards) get "403 Private site" from the server itself, because robots.txt is only a request. Normal browsers, phones, the kiosk iPad and TVs are never matched. | `src/robots.js` |
| Robots meta tag | Every HTML page has `<meta name="robots" ...>` with the same words. | all `.html` pages |
| No SEO data | No description, keywords, Open Graph, Twitter card, canonical or structured-data tags. | `public/index.html` |
| Sign-in | The real protection. Without sign-in the site returns no names, hours, photos, files or reports. | everywhere |

## What robots rules can and cannot do

- They stop well-behaved search engines and AI companies that follow the rules (Google, Bing, OpenAI, Anthropic, Common Crawl, Apple, Perplexity and others publish that they do).
- They do not stop a person who has a link, or a scraper that ignores the rules or lies about who it is. Sign-in is what stops those.
- Screenshots or files that people download and post somewhere else are outside the site's control.

## Pages anyone can open without signing in

None of these show employee data.

- `/` sign-in screen (app code, styles, logos and icons load here; they hold no employee data)
- `/hub/` Team Hub sign-in form
- `/kiosk` check-in iPad page: works only after a committee member opens the kiosk for an event
- `/tv` and `/stage` TV pages: show a pairing screen until an Administrator's 6-digit TV code is entered
- `/s/<code>` customer survey links and QR codes: show only the survey's questions, and only while that survey is live and set to public
- `/cal/<signed link>.ics` "Add to calendar" files: one event, behind a long unguessable link
- `/email/stop`, `/offline`, `/network-only`: fixed messages
- `/healthz`: says "ok" for Render's health check
- Text-message webhooks (accept only messages signed by the texting vendor)

The public donation request page from the mockup is not built in the live app. It exists only inside the sign-in-only preview.

## If a page ever shows up in Google

1. Search `site:wearecnb.com` (and `site:community-connection-pilot.onrender.com`) in Google and Bing.
2. In Google Search Console (search.google.com/search-console), add the domain property `wearecnb.com` and verify it with the DNS TXT record Google gives you (add it at Porkbun).
3. Use **Indexing > Removals > New request** for each URL. This hides it for about 6 months.
4. To make removal permanent, Google must be able to fetch the page and see "noindex". In Render > Environment add `ROBOTS_ALLOW_CRAWL=true` for a few weeks: robots.txt then lets search engines in (AI crawlers stay blocked) and every page still says noindex. Remove the setting once the page is gone.
5. Bing Webmaster Tools has the same "Block URLs" tool.

Google: "For the noindex rule to be effective, the page or resource must not be blocked by a robots.txt file" (developers.google.com/search/docs/crawling-indexing/block-indexing).

## Ledger (our AI helper)

Ledger sends a question plus the approved sources to Anthropic's API. Anthropic's Commercial Terms say "Anthropic may not train models on Customer Content from Services." By default Anthropic deletes API inputs and outputs within 30 days (up to 2 years if flagged for a usage-policy violation). Zero data retention is available to organizations by request through Anthropic's sales team.

The API key currently belongs to Eddie's personal Console account. Moving it to a CNB-owned organization makes CNB the customer under those terms.
