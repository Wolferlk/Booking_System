# Daily Task List — 12 December 2026 (Saturday)

**Owner:** Sasindu Diluranga
**Date:** 12 December 2026
**Written:** 17 December 2026, from git history (OPS `LIVE-1.0.0v`, Accounts `Master-Live`, n8n-project `AIImproved-V5`, Online Work `main`) and Claude Code session notes. Covers my commits from 09:24 to 14:52.

| Project | Branch | Work on 12 Dec |
|---|---|---|
| Booking System / OPS | `LIVE-1.0.0v` | 8 commits · about +10,900 / −170 · pushed |
| Accounts System | `Master-Live` | 5 commits + 2 merges by me · PRs #90–#92 merged · 4 commits by Sewmini |
| AI Quotation / TE service (n8n-project) | `AIImproved-V5` | 1 commit · pushed |
| Online Work | `main` | No commits |

> **Status:** everything was pushed on the day, but nothing was deployed on 12 Dec. **The OPS work was deployed on 17 Dec** with a worker restart. The Accounts and n8n work is **not confirmed deployed**. Checks were type-check / lint, offline tests on sample data, preview screenshots and read-only queries. **I made no writes to any live database.**

## What was done

1. **OPS — Booking Logs: Team performance tab** with scores, awards and scheduled report emails.
2. **OPS — Guest Autopilot PRE / POST columns** for pre-tour and post-tour calls, messages and mails.
3. **OPS — Activity Check → Final Agenda: D-7 Check panel.**
4. **OPS — Reconfirmation call times 9 AM / 1 PM / 6 PM.**
5. **OPS — Daily trip plan** recognises free / own-arrangement days.
6. **OPS + Accounts — Festive Theme (Christmas),** off by default.
7. **OPS — Layout fixes:** Ops Board readiness cards, Reconfirmation Fix-it Centre.
8. **n8n — AI calls read the latest itinerary,** also for extra WhatsApp numbers.
9. **Accounts — B2C P&L follows the admin dashboard** (AHS-16725).
10. **Accounts — File Flow page** (new): one booking file on one screen.
11. **Accounts — Confirm Paids supplier review panel;** B2C Update booking crash fixed.
12. **Accounts — Sewmini's PRs merged** (#90–#92).

---

## 1. OPS — Booking Logs: Team performance (`39d0e6bc`)

31 files · +4,151 / −4

- [x] New tab on Booking Logs: each person's work for a day, week, month, year or custom range, with a score and 1–5 stars.
- [x] Star of the period, team totals with trend, counters (agenda confirms, allocations, saves, confirmation sends, WhatsApp chats, complaints resolved), awards (most improved, first in, last out, most active), leaderboard, category champions, hours heatmap, day-by-day chart, per-person timeline and report card. Excel export and editable points per action.
- [x] Reads 15 existing activity sources; changes nothing. Repeats on one booking on one day are capped. "Super Admin" (the import bot, 272 status changes last week) is left out.
- [x] Working hours: in → out, active 5-minute blocks, and "online" from a new 5-minute dashboard ping (on by default, switch in Settings).
- [x] **Automate:** scheduled team briefs or personal report cards (daily / weekly / monthly / yearly), with preview, test send, Send now and history. Nothing is emailed until switched on.
- [x] 41 offline checks with made-up data pass. Not seen in a browser.

## 2. OPS — Guest Autopilot PRE / POST (`ad042074`)

15 files · +2,048 / −69

- [x] PRE is pinned left of D1 and POST right of the last day, with Msg / Call / Mail rows. Each dot shows the best result; a number shows more than one item; clicking opens the full list (call summaries, ratings, recipients, failure reasons).
- [x] Before: automatic WhatsApps before arrival, reconfirmation AI calls, agenda / reconfirmation / portal emails. After: feedback invite, anything after departure, after-tour call and feedback email. Mail row on trip days shows the daily-plan email.
- [x] Read-only.

## 3. OPS — Final Agenda D-7 Check panel (`1fdccf35`)

7 files · +2,467 / −6

- [x] Panel at the top of Activity Check → Final Agenda: files arriving D-7 (or D-10 / D-5 / D-3 / D-1 / today / any date), own country buttons and a D-7 Excel (Summary, All Files, Pending + Reasons, By Country).
- [x] Shows total files and guests; confirmed and called / confirmed only / called only; waiting for client confirmation; Hotel / Flight / Activity Only counts; the pending reason per file, red with "No reason — record" when missing. Every file is in one bucket, so they add up.
- [x] The main register got Only-mark and reconfirmation filters and a Client column.
- [x] Live preview for arrivals 19 Dec (read-only): 20 files (SL 6, VN 14), 1 client confirmed, 7 with a reason.

## 4. OPS — Reconfirmation call times (`21171e8c`)

14 files · +804 / −50

- [x] Reconfirmation desk calls at **9 AM → 1 PM → 6 PM** guest time instead of every 2 hours 9 AM–7 PM.
- [x] Confirmed with the team: nothing to change in n8n. OPS decides reconfirmation times and tells the call server to ring now; the daily check-in calls use n8n's `TE_DEFAULT_CALL_TIME` (3 PM, changed on 11 Dec). Excluded bookings use n8n's own 3 PM call.

## 5. OPS — Daily trip plan free days (`352a52b3`)

4 files · +76 / −14

- [x] The daily briefing now spots free / own-arrangement days and words the message for them (e.g. VN43244), instead of describing a tour.

## 6. OPS + Accounts — Festive Theme (Christmas)

OPS `23bad38b`, `e801d135` (23 files · +1,377) · Accounts `ce664c5` (16 files · +1,161)

- [x] Reused the TravelQuoteGPT Christmas art; no new images.
- [x] **OPS:** three looks (Northern Lights, Classic Pine, Candy Cane Noël) or rotate daily; winter-night sidebar with snow and a lit cabin; Santa hat on the logo; snow behind the cards only (None / Gentle / Cozy / Blizzard); fairy lights; Santa fly-by every 6–9 minutes; countdown chip with Let it snow / Call Santa / Hide for me. Settings card with "Only in season" (1 Dec – 6 Jan). One `system_settings` row, no migration.
- [x] **Accounts:** Administration → Festive Theme (super admins), four scenes, settings in `storage/app/appearance/festive.json`, no migration. Off by default.
- [x] Moon moved above the sidebar forest in OPS to match Accounts.

## 7. OPS — Layout fixes (`a76efe75`)

- [x] **Ops Board readiness cards:** on the seven-across layout the ring now sits on top so the text isn't wrapped letter by letter.
- [x] **Reconfirmation Fix-it Centre:** headline row on top, the four problem tiles at full width below.

## 8. n8n — AI calls read the latest itinerary (`e329eda0`)

3 files · +160 / −4

- [x] Extra WhatsApp numbers (refs like VN41108~2) now read the base booking's live agenda instead of the registration-day copy.
- [x] Each successful live read is saved over the stored copy, so a slow or failed read uses the latest itinerary.
- [ ] ⚠️ Once deployed this is a **new live write** to `tbl_te_service` (one row by id, only when the itinerary changed). Call server not deployed yet.

## 9. Accounts — B2C P&L follows the admin dashboard

`93170a4`, `462ba58` · 12 files · +172 / −55

- [x] **Service charges count as profit again** (`93170a4`): the 7% internal margin was booked as sale and cost (30 Nov rule), so it never reached profit. Old rule kept behind `B2C_SERVICE_CHARGES_AT_COST` (off).
- [x] **Header discount not taken off the sale** (`462ba58`): the team confirmed the admin P&L is right. AHS-16725 now reads sale 1,652.40 / cost 1,486.10 / profit **166.30** (was −40.17). Profit = rounded sale − rounded cost. Modal / PDF / Excel restate stored rows in memory and label the discount "not taken off the sale".
- [x] Invoices unchanged: they still bill the header net (1,445.93). About 47 stored rows change on re-sync.
- [ ] Follow-up on 16 Dec: this made the ledger re-revise discounted invoices on every run (fixed 16 Dec, `2929ae8`).

## 10. Accounts — File Flow page (`9de137a`)

9 files · +2,914

- [x] New read-only page `/file-flow` (Bookings → File Flow). Left: OPS file list with search and filters, paid %, P&L margin and open supplier requests per row. Middle: the accounts flow (8-step journey, alerts, payments, invoice revisions, receipts, P&L, payable lines, ledger, drivers, tickets, FX, log). Right: the booking as OPS holds it.
- [x] Handles "IS 49698" spellings, bare B2C numbers and SL payables in LKR. Only SELECTs.

## 11. Accounts — Confirm Paids and B2C Update booking

- [x] **Supplier review panel** (`9bac33b`, 5 files · +393 / −64): live supplier record with bank details, a warning when the bank changed after confirm, close matches with preview, and "Add new supplier". Runner-up suggestions on auto matches were lost; fixed.
- [x] **B2C Update booking crash** (`9b5fd53`): "Undefined array key sync_id" when pressed from the ERP; it threw before any write. A missing id now gets a new UUID.

## 12. Accounts — Sewmini's PRs #90–#92

- [x] **#90** guest name in P&L details. **#91** company cost categories (new `company_categories` migration). **#92** expense category on supplier bank details (new migration).
- [x] Also on the branch: exchange rate handling for payment entries; order origin and file handler on Sharmila invoices.

---

## Still to do (as of 12 Dec)

- [x] ~~Deploy OPS~~ — done 17 Dec.
- [ ] **Deploy Accounts** and apply the new migrations (`company_categories`, supplier category fields), `--pretend` first. Re-sync the ~47 B2C P&L rows after deploy.
- [ ] **Deploy the n8n call server** (`e329eda0`); note the new `tbl_te_service` write.
- [ ] Switch on the festive theme in OPS and Accounts Settings if wanted.
- [ ] Set up Team performance automations (nothing is emailed until switched on).
