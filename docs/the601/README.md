# The 601

CNB's information library, named after the bank's first address, 601 E. Florida Avenue. It is the
source that training, games, trivia and new-employee material are written from.

## Where it lives

- Admin side only: **Your tools > The 601** (`#/admin/601`). Marketing and the Culture Committee add,
  edit, retire and mark items checked. Compliance can read it. Administrators can do everything.
- It is never shown to regular employees or on any public page, because some product wording comes
  from CNB's internal Products guide.
- First loaded from `data/the601.md` (Eddie's text, checked Dec 11, 2026). After that the database is
  the record; the file is the original.

## Rules (Eddie, Dec 12, 2026)

| Rule | How the app applies it |
|---|---|
| Don't add or guess facts. If it isn't here, ask. | Games are written only from 601 items. Each game item links to its 601 item. |
| "Changes often" items need a recheck every 90 days. | Recheck date = last checked + 90 days (others: 1 year). "Recheck due" filter. Past the date, every game written from it drops out until someone presses **Checked today, still correct**. |
| No customer information, no interest rates. | Saving an item with an APY, APR or "x% interest/rate" is refused. Customer information can't be detected automatically, so reviewers watch for it. |
| Admins add, edit, retire; keep the last-checked date. | Last checked + who checked it are stored. Editing a fact flags its game items for review. |
| "Not settled yet" items stay unused. | Status "Not settled yet". Games linked to them drop out. |
| Products headings stay together. | The seven "Products" sections are kept in order and grouped as the Product library. |

## Games written from The 601

Loaded once as **drafts**: 80 questions, 35 words and clues, 5 Huddle sets, 40 facts, plus the four knowledge games Eddie approved Dec 12: **Who to Call** (15 scenarios), **Name That Branch** (5 match sets), **Product Match** (4 match sets) and **Timeline** (6 timelines). The knowledge games appear on Play only once they have approved content. Nothing reaches
employees until:

1. Eddie approves the answer book (Content library > **Answer book (PDF)**, or the copy in project files).
2. An admin opens Content library > **From The 601** and presses **Turn on N drafts shown**.
3. Compliance approves the product and money items (same screen, **Compliance: approve N shown**, or one by one).

Everyone still gets their own rotation. "This month's priority" (Product of the Month, the monthly
priority question) is shared by everyone and shown first.

## Planned, not built: CNB social feed

Eddie's idea: a feed in the app showing posts from CNB's three Facebook pages (main `cnbtx`, Lubbock
`cnblubbock`, DFW Metroplex), filtered by market, with text, date, page and a link. No Facebook login.
Use Marketing's own photos rather than copies from Facebook. Leave out comments, reviews and rate
promotions.

**Phase 1 (admin-approved file).** Marketing drops a daily `SOCIAL FEED.json` (page, date, text, link);
an admin reviews and approves each post before it shows. What we'd need:

- Who prepares the daily file and who approves posts (suggest Marketing prepares, Marketing approves).
- The exact JSON fields and a sample file; which market each page maps to (DFW = Dallas + Fort Worth?).
- Where photos come from (Marketing's library) and the photo release rule for people in them.
- How long posts stay up, and Compliance's rule for anything that mentions a product or a rate.
- Whether employees can share or react (recommend view-only, so no new records to retain).

**Phase 2 (direct from Facebook, optional).** Needs a Meta developer app, a page access token from a
page admin for each page, Meta's app review, and IT/ISO approval for the connection and token storage.
Facebook's terms on showing page content would need review. Still keep admin approval before posts show.

Considerations: social posts are bank advertising, so the same review rules as the website apply
(UDAAP, and no rate promotions per Eddie). Keep an approval log.
