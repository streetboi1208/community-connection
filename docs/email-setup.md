# Email from culture@cnbtx.com: setup

The **Email from the bank** page (Your tools) saves drafts today. Nothing is sent until the steps below are done.

## Render environment (type values in the Render dashboard only, never in chat, email or code)

| Key | Value |
|---|---|
| `MAIL_PROVIDER` | `graph` (Microsoft 365, recommended) or `postmark` |
| `MAIL_FROM` | `culture@cnbtx.com` |
| `MAIL_FROM_NAME` | optional, default `CNB Culture Committee` |
| `GRAPH_TENANT_ID`, `GRAPH_CLIENT_ID`, `GRAPH_CLIENT_SECRET` | from IT's Entra app registration (Microsoft 365 only) |
| `POSTMARK_SERVER_TOKEN` | Postmark only; `POSTMARK_STREAM` defaults to `broadcast` |
| `PUBLIC_BASE_URL` | the app address, e.g. `https://wearecnb.com` (needed for the stop-these-emails link) |
| `MAIL_ALLOWED_DOMAINS` | optional, default `cnbtx.com`; any other address is refused |
| `MAIL_LIVE` | `false` until a test email arrives in an inbox (not junk); then `true` |

## Order

1. IT sets up the service and DNS (see the DNS guide shared in the project).
2. Add the keys above in Render with `MAIL_LIVE=false`. The page shows "Set up, not turned on".
3. An Administrator opens a draft and presses **Send me a test**. Check it arrived, from culture@cnbtx.com, not in junk, and that the message headers show `spf=pass`, `dkim=pass`, `dmarc=pass`.
4. Set `MAIL_LIVE=true`. **Send** turns on.

## Rules built in

- Culture Committee and Marketing write drafts; only Administrators send. Every draft, test, send and opt-out is in the audit log.
- CNB work email only. Personal emails are never used. Addresses are read (and decrypted, with the data-protection key) only at the moment of sending; the send log stores employee ids and results, never addresses.
- No opt-out (Eddie, Dec 14 2026): these are bank work emails sent from culture@cnbtx.com by bank-owned software to CNB work email, so employees can't turn them off. There is no "Stop these emails" link and no Profile switch. Old opt-outs were cleared on deploy, with one `email.optout.cleared` audit row per person. Links in emails sent before then open a page explaining this and change nothing. Text messages are different: they stay opt-out-able (STOP replies) for TCPA and carrier rules.
- If Postmark is ever used, send on its transactional stream (`POSTMARK_STREAM`, default `outbound`); Postmark's broadcast streams add their own unsubscribe link.
- Send asks for the exact number of people and stops if the count changed.
- Microsoft 365 sends one email per person at 30 a minute (Exchange Online's per-minute limit), and copies land in the culture@ Sent Items for retention.
