# Find Me: face recognition for the photo gallery

Built Dec 14, 2026 (proof of concept). Code: `src/modules/findme.js`, `public/mods/findme.js`, `test/findme.test.js`.

## What it does

- **Find Me** (`#/findme`, button on the Photo Gallery): an employee sees a one-line notice that this is covered by the consent on file (the Employee Personnel Policy), takes one selfie, and gets **Photos of You**: gallery photos that look like them. They can answer "That's me" (which can add that face as another sample, up to 5) or "Not me" (which hides the photo).
- **Face Groups** (`#/admin/faces`, Marketing and Administrators): pick albums (for example, the Christmas party). The browser finds every face, the app groups look-alike faces, and an admin names each group. The named person sees those photos in Find Me, and new photos of them join their group automatically.
- **Admin page** (`#/admin/findme`, Administrators): switches, consent basis, match strictness, counts, consent records, "Delete everything", and an activity log.

## Switches (ships ON at Eddie's request, Dec 14 2026)

| Switch | Default | Off means |
|---|---|---|
| Find Me is on | On | Nobody sees Find Me or Face Groups. Face data kept 30 days, then deleted. |
| Open to every employee | On | Testing mode: only Administrators and Marketing. |
| Face groups | On | No grouping. Faces nobody has named are deleted on the next 5-minute run. |

**Consent on file** (admin page): pre-filled with "CNB Employee Personnel Policy: consent to photography and biometric collection" (Eddie, 12/13-12/14: the policy requires employees to consent to photos and biometrics, which they already use to sign in to bank systems). With it filled in, employees skip the in-app checkbox and the selfie records a per-person consent (basis "paper"). Empty: employees check "I agree" in the app first. Face groups can't be switched on while it's empty.

## How data flows

```
Employee's phone or admin's computer                     Our server (Render)                     Outside companies
------------------------------------                     -------------------                     -----------------
selfie / gallery photo -> face-api.js finds faces
-> 128 numbers per face (face template)
selfie: never uploaded, never saved
Find Me check: compares in memory, sends only    ----->  photo address + match distance          none
  "photo X matched, distance 0.41"
Face groups: sends 128 numbers + face box        ----->  stored encrypted (PII_KEY), grouped     none
  for each face found
```

- The model is face-api.js 1.7.15 (MIT license, open source), served from our own server at `/vendor/face-api/`. No CDN, no API, no vendor.
- Templates (`findme_samples`, `findme_faces`, `findme_groups`) are encrypted with the same key as contact details (`PII_KEY`).
- Admins see counts, consent records and the log. They never see anyone's template or Photos of You list.

## Deleting (retention)

- **No employee self-delete** (Eddie, 12/14, personnel policy). An **Administrator** can delete one person's face data from Consent records (for example, at HR's request), or everyone's with Delete everything.
- **12 months without using Find Me**: deleted (each use pushes the date out).
- **Leaves CNB** (account deactivated): deleted within 5 minutes.
- **Faces nobody names** (other people, guests, children): deleted after 30 days, or right away with "Not an employee: don't keep".
- **Master switch off**: deleted after 30 days. **Delete everything** button: deleted now.
- Consent records (dates only, no face data) and the activity log are kept.

## Options compared (recommendation: in-browser, built here)

| | In the browser (built) | Self-hosted on our server | AWS Rekognition |
|---|---|---|---|
| Where faces are processed | Employee's or admin's own device | Our Render server | Amazon |
| Who receives face data | Only our app (templates, encrypted) | Only our app | Amazon (images + face vectors in a collection) |
| Running cost | $0 | Likely needs a bigger Render plan (ML on 512 MB is tight) | About $1 per 1,000 images checked, plus a small monthly fee per stored face (based on trained knowledge; confirm on the [pricing page](https://aws.amazon.com/rekognition/pricing/)) |
| Accuracy | Good on clear, front-facing faces; weaker on small, turned or dark faces | Same models, or larger ones | Generally the strongest of the three (trained knowledge) |
| Speed | Phone checks roughly 0.5 to 3 seconds per photo; a full gallery takes a while the first time | One pass for everyone | Fast |
| Vendor review | None (open source library) | None | ISO vendor review, AWS [AI services opt-out](https://docs.aws.amazon.com/organizations/latest/userguide/orgs_manage_policies_ai-opt-out.html), AWS [biometric notice and consent terms](https://aws.amazon.com/legal/biometric-notice-and-consent-terms) |

Recommendation: keep the in-browser version for the pilot (confidence 70%). Move to Rekognition only if accuracy on real CNB event photos isn't good enough, after ISO and Compliance review the vendor terms.

## Proof run (Dec 14, 2026, local test copy, not the live site)

Nine demo photos (the face-api.js sample party photos, plus mirrored and cropped copies) in a "Christmas Party (demo photos)" album:

- Face Groups found 31 faces in 28 seconds in a headless browser with software graphics, and correctly grouped each repeated person's 2 or 3 faces.
- A selfie cropped from one photo found that person in all 3 photos she appears in, with no wrong matches.
- This proves the pipeline works end to end. It does **not** measure accuracy on real CNB photos: copies of the same photo are easy. Eddie's first real run is the real test.

## Before relying on it (for Compliance, ISO and HR)

1. **Consent basis.** Replace the pre-filled text with the exact form or policy name and date, and confirm it covers face recognition (a biometric identifier under Tex. Bus. & Com. Code §503.001), not only a photo release.
2. **Faces of people who didn't consent.** Face groups store templates of everyone in the photos (guests, children, employees who didn't sign) for up to 30 days until named or dismissed. Legal should confirm this is covered, or the 30 days should be shortened.
3. **Minors and guests.** Never name a child or guest. Use "Not an employee: don't keep" right away for family-event albums.
4. **Personnel policy wording.** The policy covers sign-in biometrics. Confirm with Legal that it also covers matching faces in event photos (a new purpose), and that there's no employee right to deletion CNB must honor. Taking the selfie is still the employee's own step.
5. **Accuracy and bias.** Face models are less accurate on some skin tones, ages and lighting. Watch the "Not me" count on the admin page and lower strictness if it climbs.
6. **Privacy Guide and terms.** Add Find Me to the Privacy Guide and app terms (what is collected, why, how long, how to turn it off).
7. **Records.** Keep the consent records; export them if Compliance asks.

## Headshots as starting faces (Dec 15 2026)

Eddie chose to use each employee's headshot as their Find Me starting face.

- When an admin uploads profile photos (Admin Desk > Data imports > Profile photos), the admin's browser reads the largest face in each headshot and saves it as that person's `profile` sample (128 numbers, encrypted with PII_KEY). The photo itself is stored only as the profile picture.
- This relies on the consent basis named on the Find Me admin page. With Find Me off or no basis named, no headshot faces are saved. People on the opt-out list are skipped. The consent record's basis is `profile` ("Headshot (profile photo)").
- Employees then get Photos of You without taking a selfie. A selfie adds to the headshot face instead of replacing it. Up to 5 samples are kept in total.
- Face Groups suggests a name for each unnamed group whose center is within the strictness setting of someone's headshot face. An admin still confirms it with "Yes, name".
- Uploading a newer headshot replaces that person's headshot face and checks the gallery again. Removing the profile photo deletes the headshot face.
- Face Groups: each face has "Who is this?" to move that one face to the right employee (their named group; they get the photo; consent basis "company").
- "Find Me Faces From Headshots" on the Profile photos tab reads faces for headshots that are already saved (backfill).
- Retention is the same as for other samples: 12 months without use, deleted when the person leaves, and deleted by an Administrator on request.

## Photo Search (Dec 15 2026)

Eddie chose to build it and turn it on now, with access he controls. It lets someone pick an employee and see, or download as a ZIP, every published gallery photo that person is in. It's meant for retirements, recognition and recaps.

- **Where:** the "Photo search" button on Gallery (#/findme/search), and the Photo Search tool on Admin Desk.
- **What it finds:**
  - the person's matches, except photos they marked "Not me"
  - faces in Face Groups named as them
  - any face Face Groups found that is within the strictness setting of one of their face samples (headshot, selfie or "That's me")
- **Who can use it:** set on Admin Desk > Find Me > Photo Search, by Administrators only.
  - Administrators can always use it while it's on.
  - Tick groups to open it wider: every employee, supervisors (managers), Compliance, Marketing, HR (HR department) or Culture Committee.
  - Add people by name.
  - Remove people by name. A removal wins over any group, but it doesn't apply to Administrators.
- **Safeguards:**
  - Every search requires a reason (Retirement, Recognition or anniversary, Event recap or story, The employee asked, or Other with a note).
  - Every search and every ZIP download is audit-logged (`findme.search`, `findme.search_download`) and listed on the admin page with the reason.
  - People who said "don't recognize me" can't be searched.
  - Turning off the Photo Search switch, or Find Me itself, stops it for everyone.
- **Retirements:** run the search before HR deactivates the person. Find Me deletes a person's face data shortly after they're deactivated, so their photos can no longer be found by face after that.
- **Privacy Guide and terms:** the in-app Find Me terms now say that approved people can find the gallery photos you're in and that every search is logged. The Privacy Guide Claude Doc should say the same.
- **Compliance:** this is a new purpose for biometric data: finding a specific person for someone else (Texas CUBI §503.001). Opening it to every employee means any coworker can pull every photo any other employee is in. Legal and HR should confirm the personnel policy covers this.

## Faces from a Face Groups scan feed Photos of You (Dec 16 2026)
Once an admin has scanned albums in Face Groups, every face in them is stored (encrypted). Employees' phones no longer
read those photos again: when someone opens Find Me, the app compares their own face (headshot, selfie, confirmed photos)
with the stored faces and fills in Photos of You. New scans are matched right away against everyone who has a face on file
(consent active, not opted out). Photos in scanned albums count as checked; the phone only reads photos nobody has scanned.
"Not me" answers still stick.

## Faces are read automatically after an upload (Dec 16 2026)
Event photos (one event or a folder of events): when the upload finishes, the same page reads the faces in the new
albums (needs Face Groups access: Marketing or Administrators) and shows "Find Me is up to date". Keep the page open
until it says so. If it's interrupted, Face Groups pre-ticks every album that hasn't been checked yet, and can check more
than 50 albums in one go.

## "That's not me" goes to an administrator (Dec 16 2026, Eddie)
Every match counts as the person. Employees no longer confirm photos; the only button is "That's not me". It does not
untag: the photo stays in their list marked "Sent to an admin to check", and every Administrator gets a bell/push
notice. Admin Desk > Find Me > "That's Not Me" Reports shows the photo, who reported it and how many reports they've
made in 90 days (5+ is flagged, to catch shy untagging). "Not them" hides it from that person; "It is them" keeps it
and they can't report that photo again. Photo Search keeps showing reported photos until an admin says "Not them".
