# Bank-network lock: what IT needs to provide

Community Connection can make chosen sections (Team Hub, Admin Desk tools, Training, Culture Committee hub,
Dashboard, Ledger) open only from the bank's network. Sign-in and everything else keep working anywhere.
It ships **switched off**. Settings: Admin Desk > Security > Bank Network Lock (Administrators, with two-step).

## What IT supplies
1. The bank's **public** (internet-facing) IPv4 addresses or ranges that employee traffic leaves from:
   every branch, the main offices, guest/employee Wi-Fi if it should count, and the VPN egress for remote staff.
   Private addresses (10.x, 172.16-31.x, 192.168.x) are never seen by the app and won't work.
2. IPv6 egress ranges, if bank traffic can leave over IPv6.
3. Whether any traffic goes out through a cloud web proxy or secure web gateway (Zscaler, Netskope, etc.).
   If so, the app sees the gateway's addresses, and those need to be on the list (they may be shared with other companies).
4. Who to tell when those addresses change (new branch, new internet provider).

## How to verify from a bank computer
Open the Bank Network Lock page. "Address the app sees" should be one of the bank's public addresses, and
"Details for IT" shows the forwarded-for chain from the hosting proxy. The app uses only the last address in
that chain (the one Render's proxy adds), with `TRUST_PROXY=1`, so a visitor can't claim a bank address.

## Turning it on safely
1. Enter the addresses, choose the sections, save with **Dry run**. Nobody is blocked; visits that would be
   blocked are logged on the page. Watch it for a few days.
2. From the bank network, switch to **On**. The page refuses if your own address isn't on the list.
3. If it blocks the wrong people: switch it Off on the same page (allowed from anywhere; raises a security alert),
   or add `NETLOCK_FORCE_OFF=true` in Render > Environment and restart.
