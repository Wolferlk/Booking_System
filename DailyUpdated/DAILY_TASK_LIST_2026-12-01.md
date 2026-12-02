# Daily Task List — 1 December 2026 (Tuesday)

**Owner:** Sasindu Diluranga
**Date:** 1 December 2026
**Written:** 1 December 2026, evening, from git history (OPS `LIVE-1.0.0v`, Accounts `Master-Live`, Online Work `main`) and Claude Code session notes. Covers commits from 11:16 to 17:25.

| Project | Branch | Work on 1 Dec |
|---|---|---|
| Booking System / OPS | `LIVE-1.0.0v` | 9 commits · pushed · in sync with `origin` · 3 uncommitted files (Apple vehicle names + B2C order vehicles, work in progress) |
| Accounts System | `Master-Live` | 1 commit · pushed · clean |
| Online Work | `main` | 1 commit · pushed · clean |
| AI Quotation / TE service (n8n-project) | `AIImproved-V5` | No commits |

> **About the commit messages:** some say *"not committed"*. That was true when written. **Every commit listed here is now pushed.** OPS changes are committed and pushed automatically within minutes under the `wolferlk` account. **Nothing from today is deployed.** Checks were type-check / lint / PHP lint, small throwaway scripts and read-only replica queries. No app was started locally (it would start live cron jobs). **Nothing was written to any live database.**

## What was done

1. **OPS — MC Report:** Arrivals now mean **tour start** and Departures mean **tour end**. Mid-tour flights go under In-tour. Tour counts added to every flow card.
2. **OPS — VN 2 Dec arrivals mismatch fixed:** MC Report 16, Ops Board 32 and All Bookings 33 now agree on **31 real tours**. Found **14 VN tours starting 2 Dec with no agenda**.
3. **OPS — Ops Board:** country buttons **All · VN · SG · MY · SL** (SG and MY now separate). Click any column title to see its counts.
4. **OPS — All Bookings:** new **result bar** (N of total, removable filter pills, status / country / channel split, "31 active · 2 cancelled").
5. **OPS — AI Call Bot:** new default **Calls Overview** tab (yesterday's AI calls, filters, Summary popup). Whole page now has **light mode** (default) and dark mode.
6. **Accounts:** `/pnl/db` timed out (`max_statement_time`) because numeric ops refs were rejected as keys. Fixed.
7. **Online Work:** TV control **Attendance** tab. Check-in animation only 05:00–10:30, TV muted after. **Boss is coming** switch.
8. **OPS (uncommitted, in progress):** Apple vehicle codes like **"#981"** (IS 49675) resolved to real vehicle names; B2C order vehicles read from the store.

---

## 1. OPS — MC Report: tour start / tour end (`d59618da`, `0e321f69`, `3b3eb4a6`, `f12d3bc9`)

6 + 3 + 2 + 2 files · +251 / −6, +25 / −7, +2 / −2, +17 / −8 · *`d59618da` also swept in yesterday's daily list, `.env.example` and `wa-web-bridge/README.md`*

- [x] **Arrivals (Tour Start):** only first-day airport pickups count. Mid-tour landings go under In-tour. Ops Board already worked this way; only its tile hint changed to "Tours starting in the window".
- [x] **Departures (Tour Ending):** a movement counts only if it falls on the booking's departure date, whether found from a flight, a route to an airport, or "airport" in the details. Mid-tour flights out (e.g. Hanoi → Phu Quoc on day 4) now go under In-tour.
- [x] Knock-on: "Any airport" = tour-start and tour-end runs only. Late & early flights view covers first and last day only. Arrival / Departure badges on chart rows and PDF / Excel labels follow the same rule.
- [x] **Tour counts** on all five flow cards, e.g. "37 movements · 85 pax · 30 tours". One booking counts once. Follows every other filter. Arrivals / Departures tiles show "85 pax · 30 tours · 12 flights".
- [ ] Optional: separate view of mid-tour flights, if wanted.

## 2. OPS — VN arrivals on 2 Dec: three screens, three numbers (`6938a596`)

6 files · +279 / −17

Live data (read-only), VN, arriving 2 Dec: **38 bookings** − 5 test files − 2 cancelled (VN41869, VN42934) = **31 real tours**.

| Screen | Showed | Why | Now |
|---|---:|---|---:|
| MC Report | 16 | Counted only tours with an airport pickup on day 1. 14 tours have no agenda yet; VN43304 starts with a Ha Long cruise, no airport row. | 31 |
| Ops Board | 32 | VN43472 is on the shared test register, but its notes / guest name don't say "test". | 31 |
| All Bookings | 33 | Not a bug: includes the 2 cancelled files. | 33 + "31 active · 2 cancelled" |

- [x] MC Report: if day 1 has no airport row, the first movement that day counts as the arrival (same for the last-day departure). Tours with no agenda row on start / end day still count. Pax counted once per tour.
- [x] MC Report: picking Arrivals shows an **amber box** listing those tours with links; tours with no agenda at all in red.
- [x] Ops Board now hides bookings on the shared test register (its "Test files" count goes up).
- [x] Departures: MC Report 26 movements / 25 tours should now match the Ops Board's 29 tours after the same test-file adjustment.
- [ ] ⚠️ **Before 2 Dec: 14 VN tours have no agenda** → no movements → no driver can be allocated: VN41426, VN41759, VN42091, VN42374, VN42400, VN42448, VN42546, VN42823, VN42972, VN42995, VN43377, VN43385, VN43408, VN43437.

## 3. OPS — Ops Board country buttons + column counts (`c085df78`)

7 files · +771 / −29

- [x] **All · VN · SG · MY · SL** buttons next to the Cancelled / Test files switches. Filter the whole board (hero cards, rings, chips, table, drill-down, Excel). Only for users who can already switch country. Choice kept in the browser.
- [x] **Singapore and Malaysia are now separate.** Old "Singapore/Malaysia" files sorted by their SG / MY booking reference. A user assigned to Singapore/Malaysia still sees both.
- [x] Every **column title is a button** → card with counts of the rows on screen (Booking, Lead Pax, Day, Pax, Movement, Reconfirm, Call Request, Driver / Vendor, Tickets, Tickets Sent, Driver Details, CS Calls D1·D2·D3, QC1 / QC2).
- [ ] Behaviour change to tell the team: choosing Singapore in the sidebar now shows only Singapore on this board.

## 4. OPS — All Bookings result bar (`4eb7d93d`, part of `6938a596`)

3 files · +301 / −1

- [x] Bar between the filter panel and the table: how many bookings match out of the scope total, removable filter pills, status / country / channel split (API `breakdown=1`).
- [x] Active / cancelled line added. Cancelled files stay in the list because people search for them there.

## 5. OPS — AI Call Bot: Calls Overview tab + light mode (`911448f5`, `b9f6fa44`)

3 files · +1,385 / −3 · 4 files · +147 / −136

- [x] New default tab **Calls Overview**, opens on **Yesterday** (‹ › day steps; Today, Last 7 days, This month, Custom up to 62 days; CSV export; refreshes every 2 min when today is in range).
- [x] Cards: answer rate (answered ÷ actually dialled), status counts, issues (bad / warning verdicts, alerts, average rating), pre / on / post-tour split, calls by hour.
- [x] Filters, sort and group; advanced filters (verdict, sentiment, country, hour, has summary, alert, 2+ attempts, manual calls).
- [x] **✨ Summary popup:** timeline, AI summary + verdict reason, fact tiles, alerts, recording, full conversation, ← → keys, Open booking.
- [x] "Awaiting call approval" / "no phone" counted as **Not dialled**, not Missed (same as chat call cards).
- [x] New read-only endpoint `/api/te/call-board` (country-scoped). All 12 old tabs unchanged; `?tab=` links still work.
- [x] **Light mode (default) + dark mode** via the ☀️/🌙 toggle, same switch as the booking page. Feedback, Transcripts, AI Chat Bot and WhatsApp Auto tabs converted from dark-only.
- [ ] Not seen in a browser yet. Check each tab in both modes after deploy.

## 6. Accounts — `/pnl/db` timeout on cancelled / test keys (`cd632d7`)

3 files · +25 / −4 · `PnlKeyMatcher.php`, `CancelledBookingService.php`, `TestBookingService.php`

- [x] PHP turns a numeric array key ("14466", an ops ref) into an int. The key matcher rejected ints, so the whole cancelled set fell back to per-row SQL, which hit `max_statement_time` on `/pnl/db`.
- [x] Numeric keys are now cast to strings before matching.
- [ ] Deploy `Master-Live`, then open `/pnl/db` to confirm it loads.

## 7. Online Work — TV check-in hours + Boss toggle (`ff644c0`)

7 files · +234 / −21

- [x] New **Attendance** tab on `/tv-control` (opens first).
- [x] Check-in animation plays only **05:00–10:30** (company time) for all scan types. Outside those hours people still appear in the team photo, quietly.
- [x] **Mute outside check-in hours** on by default: TVs silent 10:30–05:00; sound icon shows 🔕. Admins can change times, turn mute off, or remove the limit. "↺ 5:00 – 10:30" restores defaults.
- [x] **👑 Boss is coming:** one On/Off switch for every TV, sound on/off, "▶ Play test". Stays in sync with "Sound & moments".
- [x] Edge test: 4:59 outside, 5:00 inside, 10:29 inside, 10:30 muted. Not watched on a real TV.
- [ ] ⚠️ On deploy the live TV follows the 05:00–10:30 window and mute **straight away**, without anyone saving.

## 8. OPS — Apple vehicle names + B2C order vehicles (uncommitted, in progress)

3 files · `applesystem.ts` (+36), `b2c-db.ts` (+81), new `as-vehicle-catalog.ts`

- [x] **Finding:** a quotation's vehicle code (e.g. **981** on IS 49675) is an `apple_vehicle_rate` id, not an `apple_vehicle_type` id. The old lookup read only page 1 of Apple's catalogue (15 rows; 1,000+ for Sri Lanka), so most codes showed as a bare "#981".
- [x] `getVehicleCatalogPage()` reads one page of `/api/content/vehicle` (empty page = HTTP 500 "no any vehicles" → end). `as-vehicle-catalog.ts` searches the pages (~7 reads), caches rows, never throws. Read-only.
- [x] `fetchOrderVehicles()` reads what a B2C customer bought: transport (category 7) from `ai_transport_booking`; lifestyle (category 3) from the package type ("Van 9 seater"). Read-only, primary-key joins, `LIMIT 200`.
- [ ] Not wired into any page yet; not type-checked as a whole. ⚠️ Auto-commit will push these files as they are.

---

## Still to do

- [ ] ⚠️ **14 VN tours starting 2 Dec have no agenda** (list in section 2). Create them before drivers can be allocated.
- [ ] ⚠️ Carried over: **16482 reconfirm AI call on 3 Dec**. Stop by hand if the TE service isn't deployed by then. 117 AI-call services still active.
- [ ] **Deploy:** TE service (n8n-project) first, then OPS `LIVE-1.0.0v` (today's MC Report / Ops Board / All Bookings / AI Call Bot work plus yesterday's fixes). Also `Master-Live` (`/pnl/db` fix + yesterday's service charges / Departing), Online Work `main` (TV hours) and Flow `AIImproved-V5` (IS49666 retries).
- [ ] After deploy: check AI Call Bot tabs in light and dark mode; `/pnl/db` loads; MC Report and Ops Board both show 31 VN arrivals for 2 Dec.
- [ ] Finish the Apple vehicle name work (section 8) and show it on the booking / agenda pages.
- [ ] Confirm whether TE runs from `n8n-project` or `Aahaasflow-n8nproject` (the second copy lacks both TE fixes).
- [ ] New driver app build (1.2.11) + Play upload.
- [ ] **Live writes (approval + backup each), carried over:** own-stay backlog (921 rows), Quote GPT P&L re-sync, TEMP WhatsApp tables, ElevenLabs prompt push, VN41106 duplicate, IS49189 / IS49580 / IS48914 driver-vendor onto charts, 4 AHQ… test bookings, Create Missing Agendas run.
- [ ] Decisions: mid-tour flights view on MC Report; Vendor Payable ageing by departure; SELECT-only DB user. Carried over: MC Excel Feed test filter; QC emails for test bookings; Agenda Edit Report for team users; guide / vendor saved number; Own Arrangement airport times.
- [ ] 16475: Refresh API after deploy; wrong location (Ella) and duplicate transfer rows.
- [ ] ⚠️ Carried over: remove AnyDesk / laptop passwords from `OPS System/apple-holidays/CLAUDE.md` and change them; rotate the Gemini key.
