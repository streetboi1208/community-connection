# Team Hub (private workspace for Product and Marketing)

**One account, one database.** The Team Hub uses the same `employees` table, the same username and password, and the same sign-in session as the Community Connection app and website. There is no separate user list. Signing in once opens both. Team Hub access is just a permission record (`hub_members`) on an existing employee, and members see a "Team Hub" link on their More page.

Proof of concept. Lives at **`/hub/`** on the same server as Community Connection, uses the same sign-in, and has its own detailed permission system.

**No customer data.** Dashboards hold only totals and counts by month, branch and product. Every chart is labeled **"Sample data"** until real totals are imported with **Import CSV**.

## What's in it

| Screen | What it does |
| --- | --- |
| Home | My week at a glance: this (or next) month's featured products, ideas added this week, assets waiting on compliance, review queue count, top 3 branches and products by new accounts |
| Quick Capture | One text box (type or dictate), optional product, month, photo or file. "Add idea" button on every screen. `/hub/capture` can be saved to a phone home screen |
| Brainstorm board | Columns New ideas, Exploring, Ready for calendar, Sent to compliance, Approved, Parked. Drag cards (laptop) or use Move (phone). Tags: product, market, owner. Votes, comments, files. Dropping on Ready for calendar offers to place it on the calendar |
| Product Library | Consumer and Commercial columns (54 seeded products; ones that fit both show in both). Product page: description, who it's for, 3 talking points, rates link, ad copy (reviewable), related assets, performance chart |
| Marketing Calendar | 16 months, Jan 2027 to Apr 2028, seeded with the growth plan. Drag or tap-tap products; Consumer-only and Commercial-only rules enforced on the server. Hook line, 5 channels per month with owner and status, attach assets (only approved ones as final), Undo, Reset to plan, Copy as text, Save as PDF |
| Plans and Reports | Rich-text documents (always editable) and a history of dated, read-only PDF snapshots of documents, the calendar, the board and dashboards |
| Asset Library | Upload pictures, PDFs and video (12 MB pilot limit). Tags: product, month, channel. Status labels: Draft, Sent to compliance, Changes requested, Approved, Needs review, Expired. Search and filters |
| Performance | Product view (new accounts, balance trend, referrals vs. closed, featured-month markers), Branch view (deposits, loans, change vs last quarter, new accounts, employee referrals; sort, compare, drill by market), Goal tracking, Import CSV |
| Compliance review | Queue of items sent to compliance: Approve, Approve with notes, Request changes. Every decision saved with name, date and comment |
| Team settings | People-by-permission grid with checkboxes, role templates (copy and adjust), add or invite, end dates, "See the hub as this person" (read-only preview), audit log |

Screenshots (laptop and phone) are in [`screens/`](screens/).

## Permissions

Areas: Quick Capture, Brainstorm board, Product Library, Marketing Calendar, Plans and Reports, Asset Library, Performance dashboards, Team settings.
Actions in each: View, Add, Edit, Delete, Comment, Approve, Export/PDF, Manage access.

- A person's permissions = all their role templates combined, plus one-off additions, minus one-off removals. Roles, additions and removals can each have an end date.
- Dashboard data scope per person: all branches, one market, or one branch.
- Every API route checks the caller's permission on the server (`src/routes/hub.js`). Hiding a button is only a convenience.
- The creator of an item can never approve it. Editing an approved item sets it to **Needs review**; the old approval stays in the history (`hub_reviews` is insert-only).
- Only approved months can be marked final, only approved assets can be attached as final, and a "final" PDF includes approved items only.
- Removing someone (or an expired end date) takes effect on their next request.

Built-in role templates are in `src/hub/perms.js`. They match the table Eddie gave (Admin, Marketing, Compliance, Product team, Branch manager, Contributor, Viewer).

## Demo sign-ins (sample data)

Password is the `DEMO_PASSWORD` set on the server.

| Username | Role | Dashboard data |
| --- | --- | --- |
| demo.admin | Admin | All branches |
| demo.marketing | Marketing | All branches |
| demo.compliance | Compliance | None |
| demo.product | Product team | All branches |
| demo.branchmgr | Branch manager, plus Export PDF | Tremont branch |
| demo.lubbock | Branch manager | Lubbock market |
| demo.employee | Contributor | None |
| demo.viewer | Viewer (products and calendar) | None |
| demo.intern | Contributor, access ends May 31, 2027 | None |

## Privacy and hosting

- `/hub/` sends `X-Robots-Tag: noindex`, `robots.txt` disallows it, and it isn't linked from public pages.
- Signed-out visitors get only a sign-in form; signed-in people without Team Hub access get "Not found". The app code (`hub.js`) is only served to members.
- The service worker never caches `/hub` or `/api`.
- CSV imports must have exactly the columns `month, branch, product, metric, value`. Any extra column rejects the whole file, so customer detail can't slip in.

## Microsoft 365 sign-in later

`src/hub/identity.js` is the only place that decides who is signed in. Today it uses the app's own session. To switch: register an Entra ID app, add an OpenID Connect sign-in route that validates the ID token, map the token's `oid` to `hub_members.sso_subject` (column already exists), and set `HUB_AUTH_PROVIDER=m365`. Permission code does not change. Entra group claims can later map to role templates.

## Inviting people

Most employees don't have bank email, so "Add or invite" works two ways: pick someone already on the roster, or enter a name and email for someone new. When the person has no sign-in yet, the screen shows a username and a temporary password to hand over in person; they choose their own password at first sign-in. The pilot doesn't send email.
