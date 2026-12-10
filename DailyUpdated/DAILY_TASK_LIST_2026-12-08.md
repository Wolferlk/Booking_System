# Daily Task List — 8 December 2026 (Tuesday)

**Owner:** Sasindu Diluranga
**Date:** 8 December 2026
**Written:** 9 December 2026, from git history (OPS `LIVE-1.0.0v`, Accounts `Master-Live`, Online Work `main`, Online-work-mobile `master`) and Claude Code session notes. Covers commits from 08:49 to 14:44.

| Project | Branch | Work on 8 Dec |
|---|---|---|
| Booking System / OPS | `LIVE-1.0.0v` | 7 commits · pushed · in sync with `origin` |
| Accounts System | `Master-Live` | 1 commit by Sewmini (PR #79 merged) · pushed |
| Online Work | `main` | 2 commits · pushed |
| Online Work mobile app (new repo) | `master` | 2 commits · pushed |
| AI Quotation / TE service (n8n-project) | `AIImproved-V5` | No commits |

> **About the commit messages:** some say *"nothing is committed"*. Every commit listed is now pushed (OPS and Online Work automatically under the `wolferlk` account). Auto-commits sometimes bundle two sessions' work: `502cd446` carries the WhatsApp fix **and** the VN services SQL files; `11b88c32` carries the Reconfirmation changes **and** the first Agenda Confirmation files. Checks were type-check / lint, offline tests on made-up data and read-only replica queries. No app was started locally. **I made no writes to any live database.** The 3 VN services tables (item 2) needed SQL; by 9 Dec they existed on live.

## What was done

1. **OPS — WhatsApp "held back" (131026) vs "not on WhatsApp":** clearer reason, retry after 1 hour, and one automatic resend of the daily plan.
2. **OPS — VN agenda services:** + Transport / Restaurant / Hotel / Day Cruise / Tickets on every VN movement, a supplier request panel, AI-read replies and a new **VN Suppliers** page.
3. **OPS — VN supplier workbook sync rewritten** to read all five tabs, with a Preview.
4. **OPS — Supplier request panel** opens as an English email preview.
5. **OPS — Reconfirmation desk:** opens on today's work; an answered call no longer sends the final agenda, it sends a short "Tour reconfirmed" email with the transcript.
6. **OPS — Agenda Confirmation desk** (`/dashboard/agenda-confirmation`): one place for TE to review and confirm every upcoming agenda.
7. **Online Work — Mobile app** (Expo) plus `/mobile` phone screens in the portal.
8. **Online Work — Department move box** no longer clipped.
9. **Accounts — Sewmini's PR #79:** USD amount uses Sub Total before CGST / SGST.

---

## 1. OPS — WhatsApp held-back messages (`502cd446`)

7 files · +429 / −17 (includes the VN services SQL files from item 2)

- [x] **Case:** IS49254 (Ravi): the daily plan was refused with 131026 ("not on WhatsApp") although the number had received and read our messages the day before.
- [x] **A. Clearer reason in the chat:** a 131026 on a number that has received our messages (or written to us) now says **"Meta held this message back … send it again in a few hours, or call the guest."** Numbers that never received anything keep "not on WhatsApp". 131049 (Meta's per-guest limit) no longer says "retrying will not help".
- [x] **B. Retry all failed** allows held-back messages, but only **1 hour after** the original send ("retry after 2:45 PM"). Real "not on WhatsApp" numbers are never retried. AI Messages follows the same rule.
- [x] **C. Automatic second try for the daily plan:** one resend of the same text to the same number 3 hours later. A second refusal stops and writes "Meta refused the automatic resend too — call the guest" in the booking logs. Skipped if the guest already got that day's plan, auto messages are off, or it's a test booking.
- [x] Tested on six days of live receipts: of 10–41 daily 131026 refusals, only about **1 a day** is a held-back case; the rest are numbers that never received anything. The resend will fire rarely.
- [ ] Not built: fallback to the booking's other numbers (they are drivers / forwarders), a staff alert for a second refusal, ticket attachment resend, and "D" (holding back low-priority messages).

## 2. OPS — VN agenda services + VN Suppliers (`f5d1cc86`, `06c7e47d`)

48 files · +7,269 / −80

- [x] **On every VN movement:** + Transport · + Restaurant · + Hotel · + Day Cruise · + Tickets next to Assign Driver. Each service is a chip (supplier, time, status) that moves Planned → Requested → Confirmed. Hints come from the movement text (a Cozy cruise row suggests Day Cruise, Tickets, Restaurant, Transport). Several tickets in one go, each with quantity, adults / children and cost.
- [x] **Add / edit form** fills itself from the movement and booking (date, guests, that night's hotel, meal times, the day's flight). Title searches the VN product sheet and takes the sheet price; supplier box suggests past suppliers and OPS vendors.
- [x] **Trip board above the chart:** % confirmed ring, count per type, day-by-day timeline, one combined LỊCH TRÌNH message per supplier, "Mark all requested", and orphaned services (movement deleted) listed to move or remove.
- [x] **Request panel** (slides in from the right): pick a supplier, tick parts, set To / CC (CC from Settings) / subject / note, edit the email freely, then Send. The email carries the chosen logo (Aahaas or Asia Charm), tour code, lead guest and contact (optional), pax and ages, MC date, pickup / drop, hotel, description and a **Confirm** button for the supplier.
- [x] **Supplier replies:** OpenAI reads each reply (approved / rejected / partly / question / unclear) and applies it automatically at ≥ 75% confidence (switchable). A "no" moves the part to **Declined — reassign** and emails the requester and the alert list.
- [x] **New VN Suppliers page** (sidebar, Vietnam team): **Requests** (Need supplier / To request / Waiting / Declined / Confirmed), **Suppliers** directory filled from the SharePoint workbook daily (read-only) plus hand-added ones, **Settings** (on / off, logo upload, sender name, default CC, guest contact in email, workbook link and sync hour, AI reading, decline alerts). Only VN Country Admin or Ultra admin can change Settings.
- [x] **Safety:** 3 new tables only (`agenda_item_services`, `agenda_service_requests`, `vn_suppliers`); nothing existing changed. Never writes to tickets, P&L, Accounts or automations. Every write needs agenda-edit permission and goes in the booking log. Cancelled bookings can't get new services. Until the tables exist the board says "not set up yet".
- [x] Helper logic tested on a made-up copy of VN42583.
- [x] SQL: `prisma/sql/2026-12-08-vn-agenda-services.sql`, `…-vn-service-requests.sql`, `…-vn-suppliers.sql` + `apply-vn-agenda-services.sh`. By 9 Dec the tables were on live and test emails had gone out (VN43813).
- [ ] Not opened in a browser on 8 Dec.

## 3. OPS — VN supplier workbook sync (`ffad8e72`)

5 files · +640 / −106

- [x] The first sync read only the Day Cruise tab, and only its price lines (**61 junk "suppliers"**). Now each tab is read its own way:
  - **restaurant:** "Vendors" = name, merged Location carried down, Contact numbers = phone, second email = CC, type from each row's Service Type.
  - **transport & SIC:** short name (GAT, COZY, VMT…) = supplier, company name = legal name, Zalo = phone, headerless city column recognised.
  - **ticket suppliers and portals:** one supplier per column-D value with its products in notes; "on spot", "email", "GT", "no tickets" skipped.
  - **Day Cruise / hotel:** price lines ("01/4 - 15/8: 27 USD/pax") become rate notes on the supplier above.
- [x] Same supplier across tabs / cities → one supplier with all its cities. Desk notes are kept on every sync.
- [x] **Preview** button: shows every tab, columns used, skipped rows and why, new / changed / unchanged suppliers, and which old ones would be switched off (the 61 junk rows are only made inactive, not deleted).
- [ ] ⚠️ **Not tested on the real workbook** (the SharePoint download was blocked by the permission check). Hotel and Day Cruise tabs are the most likely to need work. Download a copy and run Preview.

## 4. OPS — Supplier request as email preview (`bfc9547e`)

2 files · +198 / −62

- [x] The request panel in the add / edit form now opens as an **email preview in English** by default (Vietnamese still available).

## 5. OPS — Reconfirmation desk: today's view + transcript email (`11b88c32`)

18 files · +2,175 / −30 (includes the Agenda Confirmation API, viewer and queue from item 6)

- [x] **Opens on "D-7 today + pending":** tours whose D-7 is today, every tour in D-7 → D-0 not yet reconfirmed, and those reconfirmed today. Switch back to "D-7 window" or "All".
- [x] **Four cards:** D-7 today (called / reconfirmed / to go / held), Pending reconfirmation, **Tomorrow's calls** (planned try times in guest and Sri Lanka time, e.g. "09:00 VN · 07:30 LK", and which won't ring), Reconfirmed yesterday (+ today so far). "D-7 today" tag on cards.
- [x] **Flow change:**
  - Not answered after 3 tries → final agenda by email + WhatsApp (as before).
  - **Answered → "Reconfirmed by AI call", and the final agenda is never sent.** If there's a guest or agent email, a short **"Tour reconfirmed"** email goes with the call summary, any requested change and the transcript (waits up to 20 min for it). With a requested change the subject is "Reconfirmation Call Summary". No email → nothing sent, nothing flagged. Never for test bookings.
- [x] New setting "Call answered → transcript email", on by default; only sends when Automatic is on. Booking panel: **Send transcript email now** and **Test copy to me**.

## 6. OPS — Agenda Confirmation desk (`276d5445`, part of `11b88c32`)

3 files · +805 / −1 (plus about 1,350 lines in `11b88c32`)

- [x] **New page** `/dashboard/agenda-confirmation` (sidebar under Travel Experience, next to Reconfirmation, and Quick Access).
- [x] **Left — agenda list:** arrivals in the next 10 days plus last-minute files (sold within 4 days of arrival, created in the last 72 h), grouped by arrival day with a "confirmed x/y" bar. Quick views (All, To confirm, Urgent ≤ D-3, No agenda, Last minute, Confirmed), date presets, search across all dates, filters (country, B2B / B2C, new in 24 h, guest replied, no contact; show / hide cancelled, hotel / flight-only, test), sort. Cards show D-countdown, badges, who confirmed, movements, messages and AI calls.
- [x] **Middle — the agenda:** day-by-day timeline (hotel, flights, times, meal plan, driver / guide / vendor), pre-confirm checks with a score (empty days, movements outside the trip, airport on day 1 / last day, no time, no hotel, flights, drivers; advice only), **Edit** loads the full agenda page in the panel, **Slide to confirm** fixed at the bottom (the same seal as item 1 of 7 Dec), Guest delivery card, auto-next.
- [x] **Right — guest contact:** sent / read / replies / calls totals, Open chat, tabs for WhatsApp, AI calls, Journey (D-7 / D-3 / D-1) and Booking; one click to Guest Reach 360.
- [ ] ⚠️ **Not opened in a browser** (this checkout had no `.env`). First click-through after deploy.

## 7. Online Work — Mobile app (`ed34959`; Online-work-mobile `b7e859e`, `48fe5cd`)

Portal: 49 files · +3,236 / −170 · App: 17 files · +7,240 / −17

- [x] **New repo `Online-work-mobile`:** React Native (Expo) app that opens `https://online-work.aahaas.com/mobile` in a web frame, so updating the portal updates every phone without a store release. Native bridge for haptics, location at check-in, fingerprint / Face ID, lock screen and offline screen.
- [x] **Sign-in:** a sign-in from the app gets a **90-day session** that renews each day the app is used; an account switched off by HR is signed out on the next tap.
- [x] **Check-in / out:** press and hold a big orb (vibrations, so a pocket tap can't clock in) → fingerprint / Face ID → location at that moment only (no tracking, background location blocked) → celebration card (On time / Marked late, streak; hours worked on check-out). Live timer while checked in; sky changes with the time of day.
- [x] **Other screens:** Profile (photo, details, password), Daily filing (swipeable day strip), Leave (balances, request sheet, calendar, history), Shifts (14-day agenda, request different hours), Equipment, Activity heat-map, Support. 12 clay-style illustrations, app icon and splash; light and dark mode.
- [x] **Portal changes:** session token / middleware, sign-in and register routes, attendance API accepts optional location and fingerprint flag, `next.config.ts` allows location on `/mobile` only; leave and "which day to file" logic moved to shared files.
- [x] **Checks:** web type-check + full production build, app type-check, Expo checks 20/20, Android code compiles. Today, hold-to-check-in, celebration cards and sign-in screens seen working in a copy with no `.env` and the database disabled.
- [ ] Not run on a real phone (needs an Android SDK or EAS cloud build). Filing, Leave, Shifts, Equipment, Activity, Support and Profile screens only known to build.
- [ ] Phone check-in still needs the per-person web-clock permission.

## 8. Online Work — Move box clipped (`c12cbbe`)

1 file · +8 / −4

- [x] The department Move box was drawn inside the table and cut off. It now sits on top of the page over a dimmed background; on short screens the middle scrolls while the title and buttons stay visible.

## 9. Accounts — Sewmini's PR #79 (`9ae2039`)

3 files · +27 / −4

- [x] Invoice payments: USD amount now uses the Sub Total **before** CGST / SGST, with clearer display information.

---

## Still to do

- [ ] ⚠️ **Deploy OPS** (QC module fix from 7 Dec still needed on the server).
- [ ] ⚠️ **Server deploy script → `scripts/deploy-safe.sh`.** Carried over.
- [ ] **VN Suppliers:** download a copy of the supplier workbook and run Preview; check the hotel and Day Cruise tabs before Sync now.
- [ ] **Agenda Confirmation desk:** first click-through after deploy.
- [ ] **Reconfirmation:** try the transcript email on a test booking (Test copy to me) before Automatic goes on.
- [ ] **Mobile app:** EAS / Android build and a real-phone test; decide on store release.
- [ ] Accounts: commit `.githooks/`; preview + approve Sewmini's 3 migrations from 7 Dec.
- [ ] Carried over from 7 Dec: WhatsApp channel decision for D-3 agendas; Checklist VN Full re-read; VN43761 Expand check; SIC choices; VN40522; System access decisions; Meta templates; Reconfirmation desk trial; Trip Journey; extra-number gaps; live writes awaiting approval; Christmas party date and place; Guide PDF; passwords out of `CLAUDE.md`; rotate the Gemini key.
