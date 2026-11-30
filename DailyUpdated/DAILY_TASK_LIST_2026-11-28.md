# Daily Task List — 28 November 2026 (Saturday)

**Owner:** Sasindu Diluranga
**Date:** 28 November 2026
**Written:** 28 November 2026, afternoon, from git history (GitHub `Wolferlk/Booking_System`, Online Work) and Claude Code session history. Covers commits from 10:43 to 14:01 and sessions up to 14:30.

| Project | Branch | Work on 28 Nov |
|---|---|---|
| Booking System / OPS (incl. driver app) | `LIVE-1.0.0v` | 15 commits · pushed · clean · in sync with `origin` |
| Online Work | `main` | 3 commits · pushed · clean · in sync with `origin` |
| Accounts System | `Master-Live` | No commits |
| AI Quotation (n8n-project) | `AIImproved-V5` | No work |

> **About the commit messages:** many say *"Nothing is committed or deployed"*. That was true when written. **Every commit listed here is now pushed.** Several commits hold a different fix from their message, because work was committed in batches (see each section). **Server code is not deployed.** The driver app was **built** (Android AAB 1.0.10 / build 10) but not uploaded to Play. Checks were type-check / lint plus read-only replica queries. **Nothing was written to any live database.**

## What was done

1. **OPS:** empty airport meeting times **fill in by themselves** when flights are added later.
2. **OPS:** VN Driver Sync — dead "To review" cards fixed + **"Wrong match? Fix"** (pin Excel line ↔ movement).
3. **OPS:** MC Report hides bookings marked as test.
4. **OPS:** "Also save this number on the movement" now saves even when the WhatsApp isn't sent.
5. **OPS:** hotel **meal plan** from the booking page now reaches the agenda.
6. **OPS:** **test bookings get no guest WhatsApp** (all automatic and bulk senders).
7. **OPS:** new **Agenda Edit Report** (who edited which agenda).
8. **OPS:** WhatsApp customer replies shown twice (VN40854) fixed.
9. **OPS:** **airport pickup exceptions** per city / airport (PQC, SGN …) + duplicate-quotation guard (VN41106).
10. **Driver app:** QA bug log 26/11 (driver) — 16 fixed; QA bug log 27/11 (vendor) — 10 fixed, incl. OD0033 vendor lost on IS49189.
11. **Driver app:** free Android map (no Google key) + **release AAB 1.0.10 (10)** built and downloaded; Expo running for iPhone test.
12. **Online Work:** **/ceo Director Board login** (password + email code, access requests, settings).
13. **Online Work:** new leave type **Holiday in lieu** + 3-page PDF guide.

---

## 1. OPS — Late flights fill empty agenda times (`d1e62ac0`)

14 files · +1,334 / −7 · *started 27 Nov 17:09*

- [x] One Prisma hook sees every flight save (booking edit, AS sync, B2C, amendments, file handler, OPS-AI) + 5-minute background check.
- [x] Fills only **empty** meeting times on upcoming private / shared airport transfers, from Settings → Airport Pickup Timings. Skips own arrangement, ticket-only, leisure, past, cancelled; cruise / SIC drop-offs left for a person. Typed times never changed; no WhatsApp.
- [x] **Bug fixed:** "1:35 PM" was read as 1:35 AM (wrong pickup on editor, PDF and Word).
- [x] Agenda page panel (filled / can be set now / waiting) + "from flight" badge; 2 new Settings switches.
- [x] Read-only check: 80 empty upcoming airport rows → 25 fill at once, 33 wait for a flight, 4 by hand, 1 overnight.
- [ ] **Decision:** generator still times Own Arrangement airport rows when flights are known at build time — align?

## 2. OPS — VN Driver Sync (`ce927aba`, `c6c0c5de`)

1 file · +28 · 5 files · +761 / −124

- [x] **Why the Apply error:** regenerated agendas (VN41108, VN43382) gave movements new ids; old cards still pointed at deleted movements. 13 "To review" + 58 "No number" upcoming cards stuck (read-only count).
- [x] Each sync removes dead cards (keeps ones with undo history); Apply on a deleted movement re-syncs instead of the misleading "changed a moment ago".
- [x] **"Wrong match? Fix":** pick the right Excel line and / or system movement with fit %, preview, **Pin & apply** (📌 Picked by hand); hint chips; pins kept on later syncs; undo works.
- [x] **Bug found:** row numbers don't uniquely identify a sheet line (row 4006 held by two lines); lines now keyed by row + content.

## 3. OPS — MC Report test bookings (`ab7d4599`)

1 file · +15 / −2

- [x] MC Report now checks the same test-bookings list as All Bookings (movements + Hotel Only rows; page and print). `tests=include` / `tests=only` to see them.
- [ ] **Decision:** MC Excel Feed still shows test bookings (it's live on a schedule) — apply the same filter?

## 4. OPS — Movement WhatsApp "save number" (`da024192`, `92bcb4d4`)

6 files · +267 / −31 · 2 files · +608 · *`da024192` also holds the meal-plan files; `92bcb4d4` holds the Agenda Edit Report page*

- [x] Number was only saved after WhatsApp accepted the message — lost in test mode, on duplicates, on template errors. Now saved as soon as it passes the format check, test mode included (never the test number).
- [ ] **Decision:** guide / tour vendor dialog still shows the directory number first — change?

## 5. OPS — Hotel meal plan → agenda (`b90de097`, files in `da024192`)

- [x] Existing hotels now have a Meal Plan field (was only on "Add Another Hotel"); server saves it.
- [x] New `agenda-hotel-meal-sync.ts`: updates movements inside the stay dates (BB → Breakfast, HB → Half Board, Room Only → none); hand-typed meals never overwritten; logged.
- [x] Open Agenda tab re-reads hotels when you come back (not in edit mode).
- [ ] Old bookings are not backfilled.

## 6. OPS — Test bookings get no guest WhatsApp (`48dac61a`, files in `b90de097`)

- [x] No WhatsApp sender checked the test list. Now skipped: daily plan, feedback invite, ticket send, portal links, QC1 / QC2 WhatsApp, AI-call approval + reminders, group automations (incl. Send buttons and MC Report bulk send).
- [x] Still works: staff test sends, previews, typed replies.
- [ ] **Decisions:** QC **emails** still go out for test bookings; check uses the test list only (not the word "test").
- [ ] AHQ6CFD2, AHQ9WDRU, AHQ9WFDJ, AHQ9WI8T (30 Sundays duplicates) **not marked yet** — mark them in Accounts → Test Bookings (bulk) or on each OPS booking page.

## 7. OPS — Agenda Edit Report (`1e165f38`, `92bcb4d4`, `48dac61a`)

- [x] Saves were already logged with names (~280 saves, 330 movement edits, 360 driver / vendor changes, 13 people in 7 days); there was no report.
- [x] `/dashboard/logs/agenda`: filters (person, ref, 7 / 30 / 90 days, include automatic), totals, By person, Agendas edited, per-booking history, CSV. Super Admin / Ultra Super Admin menu.
- [x] OPS-AI agenda edits and the SL "Hotel Only" switch now logged with the user.
- [ ] **Decision:** show the report to Ground / Booking / TE team users too?

## 8. OPS — WhatsApp replies shown twice (VN40854) (`188502ff`)

5 files · +89 / −16

- [x] Overlapping inbox syncs saved the same wamid twice. Per-phone lock + re-check before save; every chat view (inbox, booking panel, list, groups) shows each message once.
- [ ] Old duplicate rows are still in the DB (hidden only).

## 9. OPS — Airport pickup exceptions + duplicate quotation guard (`6686c676`)

13 files · +803 / −16

- [x] Settings → Airport Pickup Timings: per-airport exceptions (pqc, "PQC Airport", Phu Quoc … all recognised), pickup-before-take-off and meet-after-landing (30 min / 45 / 1 h / 2 h / custom), All / Domestic / International.
- [x] Applied in `linkFlight` → editor, PDF, Word, AI agenda, auto-fill; AI instructions updated. Matching tested with a script.
- [x] **VN41106 = duplicate of VN41108** (quotation 485929): AS watcher only checked the IS no. Guard now also checks the quotation no. (files in this commit).
- [ ] **(Live write — needs approval)** VN41106 still exists with 10 draft tickets and a 19-movement agenda built on it; remove / merge.

## 10. Driver app — QA bug logs (`2ceb627d`, `fada2ee2`)

29 files · +515 / −133 · 12 files · +186 / −28

- [x] **Driver log 26/11:** 16 fixed (OD001, 003–008, 011, 013 keyboard on every screen, 014, 017, 018 / 023, 019 / 020 permission loop, 021, 022, 024); OD002 not a bug (flags swapped for script letters); OD010 / OD016 explained; OD009 empty.
- [x] **Vendor log 27/11:** 10 fixed (OD0025–0031, 0033–0036, 0038, 0039); OD0032 / OD0037 planned.
- [x] **OD0033:** IS49189 vendor approved before the chart existed; AI chart built a minute later didn't carry them over. Now copied onto driven movements on first build.
- [x] Short replies for the QA team written.
- [ ] **(Live write — needs approval)** IS49189, IS49580, IS48914 still have the allocation but nobody on the chart.
- [ ] OD010: check WhatsApp template `aahaas_driver_app_code` in Meta Business Manager.

## 11. Driver app — Free Android map + release build (`ff85a895`, `09b66140`)

8 files · +296 / −7 · 1 file · +1 / −1

- [x] No build ever had an Android Google Maps key (Android staff Live tab was blank). New `OpenMap` (WebView, free tiles) for Android; iPhone keeps Apple Maps.
- [x] Builds 9 and the first 10 cancelled; **release AAB version 1.0.10, build 10** built on EAS and downloaded to the Desktop (`Aahaas-CORE-1.0.10-10.aab`, ~84 MB). Next build will be 11.
- [x] Expo dev server started for the iPhone test (Expo Go, same Wi-Fi). ⚠️ It uses the **live** server.
- [x] Explained the App Store steps (Apple Developer org account, App Store Connect app, `eas build --platform ios`, `eas submit`).
- [ ] Upload AAB to Play Console (testing track first); deploy OPS for the server-side fixes (OD0033–0035, Driver-Auto search, old values).
- [ ] Stop the Expo server when testing is done.

## 12. Online Work — /ceo Director Board login (`65035a4`)

18 files · +3,181 / −74

- [x] Sign-in page + two-step (password + 6-digit email code, 10 min, 5 tries; 5 wrong passwords = 15 min lock).
- [x] Request access (WhatsApp with country code), email confirm, super-admin approve / reject by email.
- [x] Settings gear: Profile, Security, My history, Activity log; super admins also Requests, Members, Live sessions, Sign-in rules. Chats private per person.
- [x] 67 end-to-end checks pass on an isolated copy with no `.env`.
- [ ] Add `DIRECTOR_SUPER_ADMINS` to the server `.env` on deploy; real email delivery not tested.

## 13. Online Work — Holiday in lieu (`95ff89b`, `36c2240`)

21 files · +1,031 / −46 · PDF guide

- [x] Worked public holiday (from attendance or daily filing) → credit (full day 1, half 0.5) → take a normal working day off; wallet with proof and use-by bar (90 days); long-weekend suggestions; no double use; claim without record needs a reason (amber).
- [x] Approvers / HR see the proof; ★ on calendar, In lieu column in attendance Excel; 4 settings; Connect API `lieu` / `lieu_half`.
- [x] 3-page A4 guide `Online-Work/Documents/Holiday-in-Lieu-Guide.pdf`.
- [x] Empty wallet explained: no closed holidays on the company calendar — add them in Attendance → Holidays as "Day off for everyone" (incl. past ones like 24 Nov Poya).

---

## Questions answered (no code change)

- [x] SG40099 Agent ID / Sales Person / guest still blank in production — fix already written on 25 Nov (`flow-parties.ts`), just not deployed.

## Still to do

- [ ] **Deploy** `LIVE-1.0.0v` (OPS — includes 23–28 Nov work), `Master-Live`, `AIImproved-V5`, Online Work `main`.
- [ ] Upload driver app AAB 1.0.10 (10) to Play.
- [ ] **Live writes (approval + backup each):** VN41106 duplicate; IS49189 / IS49580 / IS48914 driver-vendor onto charts; mark the 4 AHQ… test bookings; Create Missing Agendas run.
- [ ] Decisions: MC Excel Feed test filter; QC emails for test bookings; Agenda Edit Report for team users; guide / vendor saved number; Own Arrangement airport times.
- [ ] ⚠️ Carried over: remove AnyDesk / laptop passwords from `OPS System/apple-holidays/CLAUDE.md` and change them; rotate the Gemini key.
