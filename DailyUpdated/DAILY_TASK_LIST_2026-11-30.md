# Daily Task List — 30 November 2026 (Monday)

**Owner:** Sasindu Diluranga
**Date:** 30 November 2026
**Written:** 30 November 2026, evening, from git history (OPS `LIVE-1.0.0v`, Accounts `Master-Live`, AI Quotation `AIImproved-V5`) and Claude Code session notes. Covers commits from 10:04 to 16:58.

| Project | Branch | Work on 30 Nov |
|---|---|---|
| Booking System / OPS (incl. driver app) | `LIVE-1.0.0v` | 6 commits · pushed · in sync with `origin` · 2 small uncommitted files (`.env.example`, `wa-web-bridge/README.md`) |
| AI Quotation / TE service (n8n-project) | `AIImproved-V5` | 3 commits + 1 merge · pushed · clean |
| Accounts System | `Master-Live` | 2 commits · pushed · clean |
| Online Work | `main` | No commits |

> **About the commit messages:** many say *"not committed"* or *"not deployed"*. That was true when written. **Every commit listed here is now pushed.** OPS changes are being committed and pushed automatically within minutes under the `wolferlk` account, so some commits hold work from a different task than their message (see each section). **OPS was deployed once today, at about 06:57 UTC (12:27 SL)**, which put the B2B flight-only change live. **Everything after that is not deployed.** Checks were type-check / PHP lint plus read-only replica queries. **Nothing was written to any live database by hand.**

## What was done

1. **Driver app:** QA bug log 28/11 (Company Login, OD0040–OD0066) fixed; app version now **1.2.11** (Android shows "1.2.11v").
2. **OPS:** **B2B flight-only bookings** get no automatic WhatsApp or AI calls. **Deployed;** 172 bookings marked on live.
3. **TE service + OPS:** **"Auto AI calls OFF" never actually paused calls** (old bug). Fixed, not deployed. 117 AI-call services are still active.
4. **TE service:** AI calls used a **3-day-old copy of the booking** and the quotation text beat the agenda (IS49431 "leisure day"). Fixed, not deployed.
5. **AI Quotation:** own-arrangement hotel names reach OPS **within about a minute** of import (IS49666). Fixed, not deployed.
6. **OPS:** B2C **hotel rows** in the agenda now take their description from the admin dashboard / Ratehawk.
7. **OPS:** new **TEMP WhatsApp desk**: posts into real WhatsApp groups made on phones (WhatsApp Web bridge).
8. **Accounts:** B2C P&L — **service charges count as cost as well as sale** (no profit on them). AHS-16497: 11.99% → 5.45%.
9. **Accounts:** Vendor Payable — new **Departing** option in "Tours that are".
10. **Security finding:** the `appletech` DB login can write even on the "read-only" replica. MySQL Workbench set up with read-only profiles.

---

## 1. Driver app — QA bug log 28/11, Company Login (`776267ec`, `3f881a9e`)

21 files · +1,491 / −157 · 3 files · +56 / −5 · *`3f881a9e` is labelled as the IS49666 fix but holds the version change and `Buglog3.md`*

- [x] **OD0044 / 53 / 59 / 60 crashes:** all the same Live drivers screen. Android drew Google's map with no Maps key. Already fixed in build 1.0.10 (28/11 13:58), so QA probably tested an older build. Added a fallback message if the map can't load and a "Try again" screen instead of a crash.
- [x] **OD0043 — real server bug:** driver WhatsApp ignored the 24-hour rule and saved every message as "sent". 2 of 3 drivers messaged on 28/11 had never written to us, so WhatsApp dropped them. Now sends a template if one is set up, otherwise refuses with a clear reason.
- [x] OD0040 password eye icon (5 screens); OD0041 / 45 search clear (×); OD0047 Delete account removed for company logins only.
- [x] OD0049 / 50 / 52 Bookings filters: On ground today, AS updates, searchable All agents (same server filters as the website).
- [x] OD0054 Vehicles tab; OD0055 / 61 loaders; OD0056 New chat (WhatsApp to any number or team chat).
- [x] OD0057 WhatsApp banner now above bottom sheets; OD0062 / 63 swipe-down closes sheets.
- [x] OD0064 Ops Board share: **Excel, PDF or text** (new `GET /api/accounts/report/ops/export`, same workbook as the website).
- [x] OD0065 Cancelled / test files: Hide · Show · Only these. OD0066 "X of Y fully ready" uses the website formula + pax.
- [x] Not bugs, explained: OD0042 (outside 24 h, no re-engage template on live), OD0046 (228 = all active incl. 45 vendor drivers), OD0058 (test files hidden in app, shown on web → now aligned).
- [x] App version **1.2.11**; Android shows "1.2.11v", iPhone builds keep plain digits.
- [ ] New build + Play upload; deploy OPS for the server fixes (OD0043, OD0064).
- [ ] OD0032 (vendor photo) and OD0037 (vendor language) still not built.

## 2. OPS — B2B flight-only bookings: no automatic WhatsApp or AI calls (`500653ef`) — **DEPLOYED**

10 files · +378 / −4

- [x] **Rule:** store order has a `platform='b2b'` row in `aahaas_flight_bookingsv2` **and** no non-flight lines. A flight sold with a hotel or tour stays normal. The WhatsApp on these is usually the agent's number (e.g. 94742727224, 94761604114).
- [x] Marked once → both Guest Autopilot switches turned off (Auto messages, Auto AI calls). New orders are checked before AI-call registration. If the store can't be read, the order is held back (fails closed). Sweep of upcoming B2C bookings every 30 min. Backstop on the automatic engage paths.
- [x] Staff can switch it back on by hand and it stays on.
- [x] Booking page: **"B2B Flight only"** chip + banner in Guest Autopilot.
- [x] **Live result:** sweep ran 06:58 UTC, marked **172 flight-only bookings** (16482 included). Automatic WhatsApp to them has stopped.
- [ ] Not covered: if a flight-only order is later amended to add a hotel / tour, staff must switch automation back on by hand.

## 3. TE service + OPS — AI calls never actually paused (`f1394a5e` OPS, `f95a8154` n8n)

3 files · +604 / −2 (OPS, incl. `docs/booking-status-identification.md`) · 1 file · +5 / −1 (n8n)

- [x] **Found after deploy:** the TE service only accepted `active / completed / cancelled`. OPS sent `paused`, got "OK", and nothing changed. **All 117 AI-call services are still active**, and the dialer calls every active one.
- [x] **Old bug:** every time staff turned "Auto AI calls" off on any booking, the calls never stopped either.
- [x] TE accepts `paused`; dialer skips paused; re-registering keeps it paused.
- [x] OPS only shows "paused" when TE confirms it. Sweep re-sends the pause every 30 min for flight-only bookings that are still active (up to 150 per run) → catches the 117.
- [ ] **Deploy order: TE service (n8n-project) first, then OPS.**
- [ ] ⚠️ Until TE is deployed, the 117 AI calls are live. **16482 has a reconfirm call on 3 Dec**. Stop by hand in the AI Calls panel if TE isn't deployed by then.
- [ ] Check which copy runs TE on the server: `Aahaasflow-n8nproject` has the same file **without** this fix.

## 4. TE service — AI calls read stale booking data (IS49431) (`3779c9ec`)

3 files · +158 / −16

- [x] **What happened:** IS49431 enrolled 27 Nov with no agenda and no flights. The reconfirm call on 29 Nov 6 PM used that copy + Apple quotation text ("Day at leisure at the Hotel!"). The agenda (08:00 Mirissa Excursion) was added 30 Nov.
- [x] **Two bugs:** the booking copy is saved once at enrolment and never refreshed; quotation day text beat the agenda.
- [x] **Wider:** 116 of 431 active upcoming trips already have an agenda the AI can't see.
- [x] Fix: each call re-reads the booking live (read-only, 5 s timeout, falls back to the saved copy). **Agenda wins** over quotation text. A day is never called "free" when the agenda books a service that day.
- [ ] The prompt change only reaches ElevenLabs via `scripts/apply-traveller-experience-agent.mjs` (a live push). Needs approval.
- [ ] Deploy before the IS49431 4–6 Dec trip-day calls.

## 5. AI Quotation — own-arrangement hotel names delayed (IS49666) (`e5a66981`)

1 file · +58 / −3 · `apple-quote.routes.js`

- [x] **What happened:** names saved in Flow 05:15:58 UTC; OPS imported 47 s later with blanks; Flow only re-checked every 5+ min. A re-confirm also sent the same update twice at once.
- [x] Colombo now correct in OPS. Kandy correctly blank: switched to "Apple books the hotel" (Royal Classic Resort) at 05:20:51. OPS will show it once Apple's change is picked up.
- [x] Fix: when OPS doesn't have the booking yet, retry after 30 s, 1, 2, 4, 8 min. Updates for one quotation run one at a time. Only blank hotels filled, as before.
- [x] Confirmed the 5-minute Flow sweep **is** live (pushes land 0–12 min after import).
- [ ] **(Live write — needs approval)** backlog: **921 upcoming blank hotel rows (385 VN bookings)** have names in Flow corporate notes older than the 14-day window. Dry run saved: `.claude/backups/own-stays-backlog-dryrun-2026-11-30.csv`.

## 6. OPS — B2C hotel descriptions from admin dashboard (`2ceb8230`)

*Commit is 38 files / +5,532 because most of the TEMP WhatsApp desk (section 7) was auto-committed with it. The hotel-description part is 5 files.*

- [x] Aahaas hotels: `hotels.hotel_description` (falls back to `sub_description`). Ratehawk hotels: `ratehawk_hotels.description_struct` as titled sections (Location, Rooms, Amenities, Dining…).
- [x] Tested on real store data read-only (no `.env`, no app started): 16494 Hotel Onrock → full admin text; 16463 Furama RiverFront → five sections.
- [ ] After deploy: **16475** chart already exists → open it, press **Refresh API** (or Confirmation Descriptions), Save.
- [ ] Still wrong on 16475 (separate issue): location says Nuwara Eliya (first hotel's city), Hotel Onrock is in Ella; one hotel line shows as two "Private Transfer" rows.

## 7. OPS — TEMP WhatsApp desk for real phone groups (`8b4eaee6`, files in `2ceb8230`)

5 files · +449 / −3 (plus ~30 files in `2ceb8230`)

- [x] **Why:** Meta refuses the Groups API for our Cloud API number (error **131215 "not eligible"**, seen on 15805 and IS48531). The desk needs to post daily plans and documents into groups made on phones.
- [x] **TEMP** button on `/dashboard/whatsapp` → `/dashboard/whatsapp/temp`: pending queue | phone chats | booking panel, plus a Send Run overlay.
- [x] Bridge `wa-web-bridge/` (WhatsApp Web via Baileys, PM2 single instance, `127.0.0.1:4815`, own secret, no DB). Smoke-tested locally with a throwaway secret; **never linked to a real phone**.
- [x] No double sends: daily-plan and group senders also check the new sends table. Admin only: link / log out phone, QR, settings (on/off, daily cap 150, quiet hours).
- [ ] **(Live DB change — needs approval)** SQL `prisma/sql/2026-11-30-temp-whatsapp.sql` (2 new tables `temp_wa_chat_links`, `temp_wa_sends`) **not applied**.
- [ ] Deploy bridge per `wa-web-bridge/README.md` (still uncommitted). ⚠️ WhatsApp terms risk: use the desk number only.

## 8. Accounts — B2C service charges at cost (`0366aaf`)

4 files · +92 / −33 · `B2cPnlService.php`, `B2cReportService.php`, `b2c-pnls.blade.php`, PDF view

- [x] Service charges go to the supplier, so they now count as **sale and cost** (no profit). Profit changes only for a header discount or cent rounding.

| AHS-16497 | Before | After |
|---|---:|---:|
| Sale total | 631.87 | 631.87 (matches invoice) |
| Total cost | 556.12 | 597.46 (+41.34 service charges) |
| Net profit | 75.75 (11.99%) | **34.41 (5.45%)**, same as admin |

- [x] Orders already saved are corrected **in memory** in the modal, PDF and Excel (no DB write). Modal shows the service-charge row at cost with profit 0 and a "Service charges cost (paid to supplier)" total.
- [ ] Not opened in a browser (running the app here would connect to live).
- [ ] **(Live write — needs approval)** P&L list page and reports read saved figures. Each Quote GPT order needs a re-sync to drop the old, higher profit. Count + row preview first.

## 9. Accounts — Vendor Payable "Departing" option (`30d7006`)

4 files · +39 / −23

- [x] "Tours that are" is now **Arriving · Departing · Travelling**. Departing counts tours whose departure date is in the span (no departure date → arrival date).
- [x] Chart groups "by departure day"; header, vendor statement, Excel and chips say "departing"; saved views / payments remember the mode; switching mode clears the clicked chart day.
- [x] PHP syntax check + template compile pass. Not loaded against real data.
- [ ] **Decision:** ageing ("Overdue > 30 days", "Due this week") still counts from arrival in every mode. Count from departure when Departing is on?

## 10. Live DB access — security finding + Workbench

- [x] `appletech` holds **READ_ONLY ADMIN + SUPER** (plus CREATE USER, SHUTDOWN…). So `read_only=1` on the replica **does not stop its writes**, and port 6033 (ProxySQL) may route writes to the primary. Only the session-level read-only in `roq.py` protects reads today.
- [x] **MySQL Workbench 26.10** installed; 3 profiles "LIVE READ-ONLY | invoice_processor / apple_booking_system / production_live1". No password stored. ⚠️ Workbench itself can't enforce read-only.
- [ ] **Recommend:** create a SELECT-only DB user for reporting / Workbench (CREATE USER + GRANT on live, needs approval from the DB owner).

---

## Still to do

- [ ] **Deploy TE service (n8n-project) first, then OPS** `LIVE-1.0.0v` (AI-call pause fix, stale-copy fix, hotel descriptions, driver app server fixes, TEMP desk). Also `Master-Live` (service charges, Departing) and Flow (`AIImproved-V5`, IS49666 retries).
- [ ] ⚠️ **16482 reconfirm AI call on 3 Dec:** stop by hand if TE isn't deployed by then.
- [ ] Confirm whether TE runs from `n8n-project` or `Aahaasflow-n8nproject` (the second copy lacks both TE fixes).
- [ ] New driver app build (1.2.11) + Play upload.
- [ ] **Live writes (approval + backup each):** own-stay backlog (921 rows), Quote GPT P&L re-sync, TEMP WhatsApp tables, ElevenLabs prompt push. Carried over: VN41106 duplicate; IS49189 / IS49580 / IS48914 driver-vendor onto charts; 4 AHQ… test bookings; Create Missing Agendas run.
- [ ] 16475: Refresh API after deploy; wrong location (Ella) and duplicate transfer rows.
- [ ] Decisions: Vendor Payable ageing by departure; SELECT-only DB user. Carried over: MC Excel Feed test filter; QC emails for test bookings; Agenda Edit Report for team users; guide / vendor saved number; Own Arrangement airport times.
- [ ] ⚠️ Carried over: remove AnyDesk / laptop passwords from `OPS System/apple-holidays/CLAUDE.md` and change them; rotate the Gemini key.
