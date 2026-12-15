# Phone self check-in, geofence and sign-up confirmations

Built Dec 15 2026 at Eddie's request. Code: `src/modules/selfcheck.js` (server), `public/mods/selfcheck.js` (screens), `test/selfcheck.test.js`.

## For employees
- **Sign-up confirmation.** After signing up for a shift (or claiming a ticket) a check mark fills the screen with the date, time and place, plus **Add to calendar**: an `.ics` file (iPhone, Mac, Outlook, Android) and a Google Calendar link. The opportunity page also has "Add my shifts to my calendar".
- **Check in on your phone.** On event day, from an hour before the first shift until the last one ends, the event page and Home show "I'm here. Check me in". It works only within **0.25 miles** of the event's map pin. The phone shares its location once, when tapped; the app keeps only the distance and the reading's precision, never coordinates.
- **Check out.** "Check out now", or "I already left" with the time they left (not before check-in, not in the future). Time is rounded to the nearest 15 minutes, like the kiosk.
- **Forgot to check out.** From 15 minutes after the shift ends, "Are you still at ...?" (push + bell), then hourly, 3 times at most. Four hours after the shift ends the app checks them out at the scheduled end time and sends that entry to Approvals.
- **Didn't check in at all.** Home asks "Did you make it to ...?" for sign-ups in the last 30 days with no time recorded (not marked no-show/excused). "Add my time" asks arrival, departure and why; it goes to Approvals and, once approved, earns the normal rate (not the flat self-logged rate).

## Approvals (Eddie's rule)
- Kiosk check-outs and geofenced phone check-outs: approved automatically.
- Time typed in by the employee for an event they didn't check into: needs an admin's approval.
- Auto check-out after a forgotten phone check-out: needs an admin's approval.

## For organizers
- Opportunity form > **Phone check-in**: on by default. The pin comes from the street address when saved (free U.S. Census Bureau geocoder; only the address is sent), or "Use my location (I'm at the spot)", or paste a Google Maps link / `lat, lng`. No pin = phone check-in is unavailable for that event.
- Phone check-ins show on the iPad kiosk's "Here now" list, so a kiosk opened later can check them out.

## Settings
- `GEOCODER=off` turns off address lookups (tests). `CAL_SECRET` optionally sets the calendar-link signing key (otherwise a random key is stored in settings).
