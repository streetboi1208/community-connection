# CNB Community Connection (pilot)

The employee volunteer and engagement app for Community National Bank. This is **phase 1** of a working pilot, built from the clickable prototype.

> **Pilot rules:** sample data only until Information Security approves hosting and security. Never load customer data.

## What phase 1 does

| Area | Employees | Admin roles |
| --- | --- | --- |
| Sign-in | Username and password; temporary password must be changed at first sign-in; lockout after 5 misses | Create sign-ins and reset passwords (temporary password shown once) |
| Volunteer | Browse their market (or all markets), see who's going, sign up for one or more shifts, shirt sizes, cancel | Create and edit opportunities and events with multiple shifts, view and export sign-ups |
| Hours | Log outside volunteering for approval, see history and status | Approve or decline (with a reason), add hours for someone; nobody approves their own |
| Kiosk | Check in and out on a shared iPad; walk-ins, guests, undo | Culture Committee or Administrator opens a kiosk for one event; it expires in 18 hours |
| Roster | | Import every employee from an HR CSV so participation % is real |
| Reports | | Participation, hours and impact by market, branch, department or officer; hours and CRA exports |
| Settings | | Impact rate ($30 per community hour by default), audit log |

Roles: **Administrator** (everything), **Marketing** (CNB and off-the-clock events, rosters), **Compliance** (reports only), **Culture Committee** (rosters and kiosk), **Market admin** (opportunities, people, approvals and hours reports for the market on their own profile), **IT help desk** (find people and reset sign-ins only; can't reset anyone with an admin role). The server checks permissions on every request.

Later phases: notifications, points and store, raffles, ticketed events, training, games, gallery, committee hub, swag, donations.

## Navigation (Dec 2026 refresh)

Phones get five tabs: **Home, Volunteer, Play, Activity, More**. More lists every module; ones still in the full preview are marked "Preview" and open straight to that screen (`/preview?view=<screen>`). Admin view has its own More page.

**Game library** (`#/play`): Sun Rush (arcade catch), Scam or Safe? (swipe cards), Sky High (tower stacking), Word Hunt (themed word search), Community Quiz, Memory Match and Word Scramble run in the app (games.js, games2.js) and keep each person's best score per week (`game_plays`). One Game of the Week rotates every Monday, and Home shows only that game plus one quick play. Admins can pin a game under Settings. Games don't earn points.

**Install:** the manifest, app shortcuts, offline page and service worker make it installable. Android and desktop Chrome get an Install button; iPhone users get step-by-step Add to Home Screen instructions.

## Run it on a computer

Needs Node.js 20+ and PostgreSQL 14+.

```bash
npm install
export DATABASE_URL=postgres://user:pass@localhost:5432/community_connection
npm run db:seed        # creates tables, sample employees and one demo sign-in per role (printed once)
npm start              # http://localhost:3000
```

On a phone, open the site and choose **Add to Home Screen** to install it like an app.

## Games and the Content library

Six daily puzzles (Sunword, Huddle, Sun Spokes, Crosstown, Six Square, Trailblazer) plus the weekly game library. Games draw CNB content from the admin Content library, with source, owner, Compliance review and expiry on every item. See [docs/content-library/README.md](docs/content-library/README.md).

Each person works through the whole library in their own order, with no repeats until they've seen it all; "This month's priority" items are shared and shown first. **The 601** (`#/admin/601`, admin only) is CNB's information library that game content is written from; see [docs/the601/README.md](docs/the601/README.md). Regenerate the answer book with `node scripts/answer-book.js out.pdf`, or download the live one from the Content library.

## Tests

```bash
export TEST_DATABASE_URL=postgres://user:pass@localhost:5432/cc_test   # a throwaway database; it is wiped
LOGIN_RATE_LIMIT=1000 npm test
```

## Deploy

Any host that runs Node and PostgreSQL works (Azure App Service + Azure Database for PostgreSQL, Render, AWS). A `Dockerfile` is included.

Environment variables:

| Name | Purpose |
| --- | --- |
| `DATABASE_URL` | PostgreSQL connection string |
| `PGSSL=require` | Use TLS to the database (set in production) |
| `NODE_ENV=production` | Secure cookies, HSTS |
| `TRUST_PROXY=1` | When behind the host's load balancer, so rate limits see real client IPs |
| `PORT` | Defaults to 3000 |
| `APP_TZ` | Defaults to America/Chicago |
| `VAPID_PUBLIC_KEY` / `VAPID_PRIVATE_KEY` | Optional: keys for app notifications (web push). If unset, the app makes a pair once and keeps it in the database |
| `PUSH_CONTACT` | Optional: `mailto:` or `https:` contact sent with app notifications (defaults to `PUBLIC_BASE_URL`) |
| `DEMO_PASSWORD` | Optional, seed only: give every demo account this password with no forced change (pilot demos only) |
| `SAMPLE_DATA=0` | Optional, seed only: a new database gets no fictional people or events (real data only) |

First deploy: run `npm run db:setup` (tables only) or `npm run db:seed` (tables plus sample data) once against the database.

## Loading real data (Admin > More > Data imports)

Administrators load CNB's real records here; Marketing can manage Event photos. Every file is checked first (preview, row-by-row problems, downloadable problem list) and nothing is saved until Import. Re-importing the same file changes nothing.

- **Employee profiles:** HR roster as Excel (.xlsx) or CSV. Matched by employee number. Galaxy placeholder people (`G-...`) are linked to their real number by name (or `previous_id`), and keep their history; the old number stays as an alias. "Full roster" marks people missing from the file as former employees (never deleted), with a guard against retiring more than half the company by mistake.
- **Past events and hours:** one row per person per event. Volunteer hours: "Nonprofit | Event" names, or a type of volunteer / CNB event. Dinners/evening events, luncheons and Off the Clock (type column, or those words in the name) are kept as event attendance (`event_hours`): they earn points but are never volunteer hours. Sponsorship rows are skipped. start_time/end_time let points split work vs after-hours time. Only @cnbtx.com emails are employees; other emails become anonymous Friends and family records (no names stored). Rows already in the app (same person, date and hours, e.g. the Galaxy history) are skipped. Optionally creates past events and adds former employees. Undo from Import history.
- **Event photos:** pick a folder of event folders (e.g. CNB 2026/MM/Event/Final). Each event becomes a draft album; photos are resized in the browser to 1,400 px (480 px thumbnails) and camera/GPS data is removed. Re-running the same folder skips photos already uploaded. Publishing requires confirming photo releases for non-employees. Published albums appear in the Photo Gallery. Photos are stored in PostgreSQL and served only to signed-in people.
- **Profile photos:** files named by employee number, name or work-email name; cropped square at 400 px.
- **Remove a year's hours** (History tab): deletes a year's uploaded and Galaxy hours (or everything, by choice) before a corrected upload; the Galaxy loader never reloads a removed year (`settings.removed_years`). Type `DELETE <year>` to confirm; not undoable.
- **Sample data:** removes fictional people and events, Team Hub sample numbers, and (optional) turns off demo sign-ins. After that, `db/seed.js` and `db/hub-seed.js` never load sample data on this database again.

Templates: download from each tab (`/api/admin/import/templates/roster` and `/history`).

## Text messages (Twilio)

Code: `src/sms.js`. Admin screen: Your tools > Text messages (`#/admin/texting`, Administrators).

- **Settings come from Render > Environment only:** `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, and either `TWILIO_MESSAGING_SERVICE_SID` (preferred, the A2P 10DLC campaign is attached to it) or `TWILIO_FROM_NUMBER`. Never commit them.
- **Nothing is sent until `SMS_LIVE=true`.** Before that, every text is written to the message log as "Logged only", so the app works before carrier approval. The admin "Text me a test" button does try Twilio once keys are saved, so setup errors show.
- **Who gets texts:** only employees who turned on "Text me" in their profile with a 10-digit US mobile number, and who have not replied STOP. Changing the number resets the consent time. Consent changes go to the audit log.
- **Limits:** 1 text per person per day (admin can raise to 5), quiet hours 9 PM to 7 AM Central (texts wait until they end). Every text starts with "CNB Community Connection:" and ends with "Reply STOP to opt out."
- **Automatic:** a reminder the day before each shift, at 9:00 AM Central, once per sign-up.
- **Webhooks** (signed by Twilio, checked with the auth token): inbound replies `POST /sms/twilio/inbound`, delivery receipts `POST /sms/twilio/status`. STOP/START/HELP replies are sent by Twilio itself (edit the wording in the Messaging Service's Opt-Out Management); the app records STOP as an opt-out and START as a new opt-in. Set `PUBLIC_BASE_URL` to the site's https address so the signature check matches.

## Points

`src/points.js` works out points from approved hours and event attendance on every read (nothing stored): volunteer 1/hr after work hours, 0.75/hr during work hours (Mon-Fri 8-5; weekday rows with no times count at 0.75), evening events 0.5/hr and luncheons 0.25/hr (2 hours max), off-the-clock events at the event rate or none (Settings). Employees see `#/points` (and a line on Home); admins see `#/admin/points` with CSV. Spending points (store) is still preview.

## Security notes

- Passwords hashed with scrypt (N=2^14, r=8, p=5); older hashes upgrade at next sign-in. Sessions are random tokens stored hashed, in HttpOnly SameSite cookies, 12-hour lifetime.
- No self-registration: every sign-in is created by an admin (or a Team Hub access manager) and starts with a one-time temporary password.
- **Two-step sign-in for every admin role** (authenticator app, RFC 6238). Until the code step is done the session has employee access only. One-time recovery codes; only an Administrator can reset someone's two-step. Codes can't be replayed; 5 wrong codes lock the account and raise an alert.
- **Contact details encrypted at rest** (work email, personal email, mobile, authenticator secrets): AES-256-GCM with the key in the `PII_KEY` environment variable, never in the database. Imports and text opt-outs match by keyed hash (HMAC-SHA256), so nothing is decrypted to match. Rotate with `PII_KEY_OLD`. See `src/pii.js`.
- Work email accepts only `name@cnbtx.com`. Personal email is no longer collected (an existing one can be removed).
- Contact details are masked on screens; a full view is an Administrator-only, logged click. The only bulk view is the Administrator-only **contact list export** (Your tools > Security), which requires a reason, is logged and raises an alert.
- **Security alerts** (Your tools > Security, the server log as `[SECURITY ALERT]`, and `ALERT_WEBHOOK_URL` if set): failed sign-in bursts (all accounts, and per address), large exports, contact exports, two-step lockouts/resets/recovery-code use, and role grants.
- Login rate limiting and account lockout; generic error messages.
- CSRF: every state-changing request needs an `X-Requested-With: cc` header plus SameSite cookies.
- Strict Content-Security-Policy (no inline scripts), HSTS in production, no API caching.
- Parameterized SQL everywhere; CSV exports neutralize spreadsheet formulas and are logged.
- Audit log of sign-ins, approvals, role changes, account resets, imports, exports, contact views, kiosk activity and settings. Expired sessions are deleted.

**Setting the encryption key:** generate it on your own computer with `node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"`, paste it into Render > Environment as `PII_KEY`, and keep a copy in the bank's password vault. Losing it means the encrypted contact details can't be read. The app encrypts existing rows on the next start.

Before real data: independent penetration test, ISO review of hosting, backups and monitoring, and Privacy Guide sign-off.

## Team Hub (private)

A private workspace for the Product and Marketing team at `/hub/`, with its own per-area, per-action permissions, compliance sign-off and sample-data dashboards. See [docs/team-hub/README.md](docs/team-hub/README.md).

## Surveys (Team Hub)

The Team Hub has a survey builder at `/hub/#/surveys` with three ready-made templates, loaded once in **Test mode** (sample responses only when `SURVEY_SAMPLE_DATA=1`, or with "Load sample responses" in the builder):
Year-End Employee Survey, Customer Product Survey (public page), and Frontline Product Survey. Each has a Spanish copy marked "Translation needed" for Compliance.

- Employee surveys: `/hub/s/<id>`, signed-in employees only (no Team Hub access needed). Anonymous: `sv_responses` has no employee, IP or time-of-day column, and the submit isn't audited.
- Customer survey: `/s/<code>`, public, source-tagged links and QR codes. A banker follow-up card is created only when the unchecked consent box is checked; contact details live only on the card.
- Results are confidential: the "Survey results" permission is in no role template (Admin included) and must be turned on per person. Anonymous results hide groups under 5, group by one question at a time, and hide a second group when only one is small.
- Going Live deletes sample and test answers and locks the questions. Customer surveys need Compliance approval first; a Spanish version needs an approved translation.
- Screenshots: `docs/surveys/`. Tests: `test/surveys.test.js`.
