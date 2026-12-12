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
| `DEMO_PASSWORD` | Optional, seed only: give every demo account this password with no forced change (pilot demos only) |
| `SAMPLE_DATA=0` | Optional, seed only: a new database gets no fictional people or events (real data only) |

First deploy: run `npm run db:setup` (tables only) or `npm run db:seed` (tables plus sample data) once against the database.

## Loading real data (Admin > More > Data imports)

Administrators load CNB's real records here; Marketing can manage Event photos. Every file is checked first (preview, row-by-row problems, downloadable problem list) and nothing is saved until Import. Re-importing the same file changes nothing.

- **Employee profiles:** HR roster as Excel (.xlsx) or CSV. Matched by employee number. Galaxy placeholder people (`G-...`) are linked to their real number by name (or `previous_id`), and keep their history; the old number stays as an alias. "Full roster" marks people missing from the file as former employees (never deleted), with a guard against retiring more than half the company by mistake.
- **Past events and hours:** one row per person per event. Only volunteering counts: "Nonprofit | Event" names, or a type of volunteer / CNB event. Off the Clock, ticketed and sponsorship rows are skipped. Only @cnbtx.com emails are employees; other emails become anonymous Friends and family records (no names stored). Rows already in the app (same person, date and hours, e.g. the Galaxy history) are skipped. Optionally creates past events and adds former employees. Undo from Import history.
- **Event photos:** pick a folder of event folders (e.g. CNB 2026/MM/Event/Final). Each event becomes a draft album; photos are resized in the browser to 1,400 px (480 px thumbnails) and camera/GPS data is removed. Re-running the same folder skips photos already uploaded. Publishing requires confirming photo releases for non-employees. Published albums appear in the Photo Gallery. Photos are stored in PostgreSQL and served only to signed-in people.
- **Profile photos:** files named by employee number, name or work-email name; cropped square at 400 px.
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

## Security notes

- Passwords hashed with scrypt; sessions are random tokens stored hashed, in HttpOnly SameSite cookies, 12-hour lifetime.
- Login rate limiting and account lockout; generic error messages.
- CSRF: every state-changing request needs an `X-Requested-With: cc` header plus SameSite cookies.
- Strict Content-Security-Policy (no inline scripts), HSTS in production, no API caching.
- Parameterized SQL everywhere; CSV exports neutralize spreadsheet formulas.
- Audit log of sign-ins, approvals, role changes, account resets, imports, kiosk activity and settings.
- Phone numbers and personal email are visible only to Administrators.

Before real data: independent penetration test, ISO review of hosting, two-step verification for admin roles (planned), backups and monitoring, and Privacy Guide sign-off.

## Team Hub (private)

A private workspace for the Product and Marketing team at `/hub/`, with its own per-area, per-action permissions, compliance sign-off and sample-data dashboards. See [docs/team-hub/README.md](docs/team-hub/README.md).
