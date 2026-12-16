# The Rising Sun (employee newsletter)

Where: **More > Community > The Rising Sun** (`#/news`), a Home card for 30 days after a new issue is published,
and **Admin Desk > The Rising Sun** (`#/admin/news`) for Marketing and Administrators.

## Reading
- Computer or tablet held sideways: a two-page magazine spread. The cover sits alone, then 2-3, 4-5 and so on.
  Pages turn with an animation that narrows the page toward the spine and opens the next one; no page is ever
  mirrored or rotated (brand rule: never flip or rotate the CNB sun). Arrow keys, the red arrows, clicking the
  outer edge of a page, or a swipe all turn pages. People who ask their device for reduced motion get no animation.
- Phone (or tablet upright): one page at a time, swipe left and right.
- Tap or click a page to zoom (pinch, double-tap, +/-, or Ctrl + mouse wheel).
- **Pages** jumps to any page, **Text** shows the words on the page in plain type (phones, screen readers),
  **PDF** downloads the original when it was kept.
- Search on the shelf looks through the words of every published issue and opens the exact page.
- The app remembers each person's page on that device ("Keep reading, page 7").

## Adding issues (Marketing and Administrators, no approval needed)
1. Admin Desk > The Rising Sun > **Add Issues**, pick one or several PDFs.
2. Check each title and date (guessed from the file name, e.g. "Rising Sun Fall 2026.pdf" -> Fall 2026, Sep 1 2026).
   The date sets the order on the shelf.
3. Keep the page open until each row says Done. The browser turns every page into a picture with pdf.js (served
   from this app, `public/vendor/pdfjs`, Apache-2.0) and reads its words; nothing goes to an outside service.
   All 9 back issues (212 pages, 390 MB of PDFs) took about 2-3 minutes in testing.

## Storage
Page pictures (about 0.5 MB each) and kept PDFs are stored on the Render disk at `/var/data/newsletter`, the same
disk as the Video Library. `NEWS_DIR` overrides the folder. Words are in Postgres (`newsletter_pages`).
Reader counts (`newsletter_reads`) are shown to Marketing/admins as a number per issue.
