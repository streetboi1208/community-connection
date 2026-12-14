# Video Library: Setup

Eddie chose (Dec 14, 2026) to store videos **in our own app**: files live on a Render persistent disk attached to
the web service and stream from the app's own address. They are never stored in Postgres. Vimeo and YouTube links
also work, so hosting can change later.

## One-time setup in Render (an Administrator, about 5 minutes)

1. Render dashboard > **community-connection-pilot** (the web service) > **Disks** > **Add disk**.
2. Mount path: `/var/data`. Size: **10 GB** to start. Render lists disks at $0.25 per GB per month, so 10 GB is about $2.50 a month ([pricing](https://render.com/pricing)).
3. Click **Add disk**. Render redeploys the app.
4. Optional: **Environment** > add `VIDEO_DIR` = `/var/data/videos`. Since Dec 14 2026 the app finds a disk mounted at `/var/data` on its own and uses `/var/data/videos`, so a missed variable doesn't turn uploads off.
5. In the app, open **Admin Desk > Video Library**. The yellow "Uploads are off" note is replaced by "Video disk: … free".

Know before you add it ([Render disk docs](https://render.com/docs/disks)):
- With a disk, each deploy has a few seconds of downtime (no zero-downtime deploys), and the service stays at one instance.
- Disks can grow later without downtime but cannot shrink.
- Render snapshots the disk every 24 hours and keeps each snapshot for 7 days.

Optional: `VIDEO_MAX_MB` (default 1500) caps a single upload.

## Sizing

- A 6-minute Beyond the Bank episode is about 300 MB at 1080p, or about 150 MB at 720p (H.264 MP4).
  The raw 4K exports on the drive (0.7–2 GB each) should be exported again at 1080p or 720p first.
- Ten episodes plus a dozen recaps at 1080p fit in about 7 GB.
- Bandwidth: Render charges $0.15/GB beyond what the workspace includes. 300 views of a 300 MB episode
  are about 90 GB, or about $13. At 720p it's about half that.

## How it works

- Collections: **Beyond the Bank** and **CNB Videos** (everything else made through the year).
- Marketing and Administrators add videos. Upload in 8 MB pieces straight to the disk (a dropped connection
  picks up where it stopped), or paste a Vimeo/YouTube link. The browser reads the length and grabs a thumbnail frame.
- Captions are required before approval: a .vtt or .srt file, captions turned on at Vimeo/YouTube for links, or
  "No spoken words". Caption files also show as a transcript under the video.
- Someone other than the sender approves. Approval publishes to every signed-in employee.
- Employees: More > Videos (`#/videos`), a "New Videos" card on Home for 21 days, a market filter, and a player that works on phones.
- Videos stream only to signed-in people (range requests, so phones can skip ahead).

## Bank network

Uploaded videos play from the app's own address, so they work wherever the app works. Vimeo/YouTube links need IT to
allow `player.vimeo.com` and `*.vimeocdn.com` (Vimeo), or YouTube, on the bank network. On cell data they always play.

## Adding several videos at once

Admin Desk > Video Library > **Add Several Videos** (`#/admin/videos/bulk`). Pick a folder (or several files), choose the
collection and market, check the titles (taken from the file names, minus tags like "(1080p)"), then **Upload All as Drafts**.
- Each video becomes its own draft. Nothing is published; each still needs captions and someone else's approval.
- A `.vtt` or `.srt` file with the same name as a video (anywhere in the picked folder) is attached as its captions.
- Videos inside a subfolder whose name starts with "Not used" are uploaded too, titled "(Older Cut)" unless the name says so.
- Folders whose names start with `_` are skipped.
- Running it again on the same folder skips videos already uploaded and finishes any that stopped part way.
