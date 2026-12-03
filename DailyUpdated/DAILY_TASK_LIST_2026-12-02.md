# Daily Task List — 2 December 2026 (Wednesday)

**Owner:** Sasindu Diluranga
**Date:** 2 December 2026
**Written:** 2 December 2026, evening, from git history (OPS `LIVE-1.0.0v`, Accounts `Master-Live`, Online Work `main`) and Claude Code session notes. Covers commits from 08:42 to 16:58.

| Project | Branch | Work on 2 Dec |
|---|---|---|
| Booking System / OPS | `LIVE-1.0.0v` | 8 commits · pushed · in sync with `origin` · clean |
| Accounts System | `Master-Live` | 1 commit · pushed · clean |
| Online Work | `main` | 3 commits · pushed · clean |
| AI Quotation / TE service (n8n-project) | `AIImproved-V5` | No commits |

> **About the commit messages:** some say *"not committed"* or *"not deployed"*. The first was true when written: **every commit listed here is now pushed** (OPS and Online Work changes are committed and pushed automatically under the `wolferlk` account). The second is still true: **nothing from today is deployed.** Checks were type-check / lint / PHP lint, sample-data tests and read-only replica queries. No app was started locally (it would start live cron jobs). **Nothing was written to any live database.** Two new OPS tables are waiting for approval (see "Still to do").

## What was done

1. **OPS — Vehicle & Driver card** on the booking page. Apple code **"981"** is an `apple_vehicle_rate` id. It now shows as a real name, e.g. "Van (F/R) (4 - 4)". B2C orders show the vehicle sold in the store. All assigned drivers are listed.
2. **OPS — Quoted vehicle saved at import** into new table `booking_quoted_vehicles` (SQL **not applied**).
3. **OPS — Guide Part 1 (PDF, now 31 pages) + `/dashboard/help` page**, both built from one content file.
4. **OPS — VN Driver Sync:** Ticket Only lines now go to the **tour vendor**, and the guest's day plan shows *"🎫 Ticket contact: name (number)"*.
5. **OPS — New AI Messages page** (`/dashboard/ai-messages`): every WhatsApp sent, with status, template and failure reason. Click a message to open the chat at that message.
6. **OPS — AI Call Bot:** **Acknowledge / Resolve** on Bad calls (table `te_call_followups`, SQL **not applied**). "Trans-Reconsultation" renamed **"Reconciliation - SG & MY"**.
7. **OPS — MC Report:** **Meet Time** can be edited straight from the table.
8. **OPS — Agenda Edit Report showed 0. Fixed:** it now finds **1,591 edits** across 332 bookings by 12 people since 25 Nov.
9. **OPS — Feedbacks explorer:** advanced filters. **All / B2B / B2C switch** on AI Call Bot and AI Messages.
10. **Accounts — SL Driver Advance export:** tables 3 and 4 added, **Process** (pay now) and **Hold** (waiting for client money).
11. **Online Work — Director Board** can answer from the Apple System quotation database (new source "quote").
12. **Online Work — TV Christmas:** 3 themes rotating hourly, plus a 60-second **Christmas party advert** (`/ad/5`) that plays 3× every 30 min.

---

## 1. OPS — Vehicle & Driver card on the booking page (`a97a81c4`)

8 files · +1,143 · *also swept in yesterday's daily list and the 3 uncommitted vehicle files from 1 Dec*

- [x] **Finding:** an Apple quote's `vehicle_type` (e.g. **981** on IS 49675) is an `apple_vehicle_rate` id: one vehicle for one pax range in one country, with its per-km rate (LKR) and bata. The quote's rate 0.236 / bata 6.06 are those LKR amounts in USD.
- [x] Apple gives names in pages of 15 (1,000+ rows for SL). The old lookup read page 1 only. The new one (`as-vehicle-catalog.ts`, same method as the n8n project) searches the pages and caches what it finds.
- [x] Card under "Chauffeur / Tour Guide Contact":
  - **AppleSystem:** quoted vehicle, code, pax range and km. Rate and bata are shown only to users with P&L access.
  - **B2C:** chauffeur trips (e.g. 16382: "Van – High Roof · Premium", 1,118 km) and transfer packages ("Van", "13 Seater").
  - **Drivers:** phone, vehicle, plate, vendor, guide and dates, plus a count like "5/7 movements assigned".
- [x] Read-only (replica SELECTs + AppleSystem reads). Quote cached 10 min; Refresh button reads again. If Apple or the store is down, only this card shows a note.
- [ ] The old "Vehicle #981" on the AS Bookings list is not fixed yet (it still uses the page-1 lookup).

## 2. OPS — Quoted vehicle saved at import (`4df4c798`)

8 files · +449 / −52

- [x] Every AppleSystem import goes through `importMappedBooking`, which now saves the quoted vehicle to **`booking_quoted_vehicles`** (one row per booking). Each re-sync updates it.
- [x] The card reads OPS first. Old bookings are read from Apple once, then saved.
- [x] **Safe without the table:** it logs one warning and the import carries on as before.
- [ ] ⚠️ **Needs approval:** `bash prisma/sql/apply-booking-quoted-vehicles.sh --check`, then run it. It is one `CREATE TABLE IF NOT EXISTS` on `apple_booking_system`, additive only.
- [ ] Limits: B2C vehicles are not stored (still read live). If a revision removes the vehicle, the old row stays.

## 3. OPS — Guide Part 1 PDF + Help page (`6bc4c227`, updated in `b217cf7e`)

23 files · +1,035 / −4

- [x] **PDF `OPS_Guide_Part_1.pdf`** (was 26 pages, now **31** with the AI Messages chapter). It covers All Bookings, MC Report, Ops Board, AI Call Bot and WhatsApp, plus a cover, "A day on the desk" timeline, cheat sheet and glossary.
- [x] **`/dashboard/help`** ("Help Guide" in the sidebar for every staff role; also added to the VN ground team's allowed pages). It has search, a Download PDF button, click-to-enlarge pictures and **"Try it"** buttons that open the real page with the filter already set.
- [x] One source: `guide-content.json` feeds both the page and the PDF.
- [x] Screens are **redrawn from the real page code** with made-up guests, not live screenshots.
- [ ] Part 2 (booking page, agenda, tickets, driver app) is promised on the back page.

## 4. OPS — VN Driver Sync: Ticket Only → tour vendor (`b217cf7e`)

- [x] **Was wrong:** "Ticket only" lines were saved as the **driver**, so guests saw "Driver: 0858192021" with no name. Lines with no number ("Indian team") were skipped.
- [x] Now: "Lan Thanh Vé PQ 0858192021" → tour vendor name "Lan Thanh Vé PQ" + number. A name with no number is saved too.
- [x] Guest day plan: **🎫 Ticket contact: *Lan Thanh Vé PQ* (0858192021)**. Other movements are unchanged.
- [x] Same safety rules as drivers: high-confidence matches only, never over a hand-typed or directory vendor, and every write can be undone. Old wrong driver writes are moved back if nobody has changed them since.
- [x] Sync page: 🎫 Ticket vendor tag with a "Guests see …" preview. Apply / Fix match work without a number.
- [x] Live check (read-only): 2 upcoming ticket links still hold the old driver write, 10 have an empty tour vendor and 3 already have one.

## 5. OPS — AI Messages page (`b217cf7e`, channel switch in `bab0e75d`)

`messages-overview.tsx` +1,227, `ai-messages/server.ts` + `shared.ts`, `/api/ai-messages`

- [x] Opens on **yesterday**. Date options: Today, Last 7 days, This month, custom range up to 31 days.
- [x] Delivery-rate ring with Seen / Delivered / Sent / Scheduled / Failed / Replied tiles, charts, category tiles (Daily plan, Feedback invite, Driver assignment, Tickets, QC …).
- [x] Insight cards: failure reasons (Meta error code + plain reason), templates used, who sent and who received.
- [x] Advanced filters, sort, group, cards or table view, CSV export. ⓘ popup with delivery steps and timings.
- [x] **Click a message** to open the WhatsApp inbox in a new tab, scrolled to that message and highlighted.
- [ ] The template is **inferred**: `whatsapp_messages` has no template column. Exact capture would need a new nullable column.
- [ ] Not run on real data (no `.env` in the copy used). Check the numbers after deploy.

## 6. OPS — AI Call Bot: Bad-call follow-up + rename (`bb00384d`, `b217cf7e`)

6 files · +553 / −13

- [x] On **Bad** calls: **Acknowledge** (one click, records who and when), then **Resolve** (note required), then **Reopen**. Unhandled calls get a red outline.
- [x] "Bad calls" chips (Needs action / Acknowledged / Resolved), "N bad need action" on the Issues tile, and 3 new CSV columns.
- [x] Alerts on the call move with it through the **call server's own alert endpoint**, never a direct DB write.
- [x] Sidebar: "Trans-Reconsultation" → **"Reconciliation - SG & MY"**.
- [ ] ⚠️ **Needs approval:** `bash prisma/sql/apply-te-call-followups.sh --check`, then run it (creates `te_call_followups` only). Until then the buttons stay hidden and an amber note shows.

## 7. OPS — MC Report: edit Meet Time inline (`4f56cbd9`)

1 file · +97 / −7

- [x] Click the time (or "Add…") and type 3:45 pm / 1545 / 15:45 / 9am. Enter or click away saves, Esc cancels, an empty box clears the time.
- [x] Saves through the same agenda PUT as the booking page, so it shows in the **Agenda Edit Report**. Only users with `agenda:edit` can edit; Hotel Only rows stay read-only.
- [ ] Once live, each save changes the real agenda (same as the booking page).

## 8. OPS — Agenda Edit Report showed 0 (`00cdaf93`)

1 file · +8 / −3

- [x] **Cause:** Prisma `NOT: { status: 'skipped' }` becomes SQL `NOT(status='skipped')`, which drops every row where status is NULL. Every human edit has a NULL status.
- [x] **Fix:** keep rows with `status IS NULL` OR `status <> 'skipped'`.
- [x] Checked on the read-only replica, 25 Nov → today: old filter **0**, new filter **1,591 edits / 332 bookings / 12 people**.
- [ ] Watch for the same NOT-on-nullable trap in other Prisma filters.

## 9. OPS — Feedbacks filters + B2B/B2C switch (`bab0e75d`)

7 files · +650 / −70

- [x] Feedbacks booking explorer **Filters** panel:
  - Travel dates (On tour / Arriving / Departing + quick buttons)
  - Booking created range
  - Feedback kind (Any, None, call types, form, desk note, complaints, high severity)
  - Status, Channel and Country
  - Sort
- [x] Removable filter labels, remembered on reload. The list shows "40 of N" with Show more (up to 200).
- [x] **Bug fixed:** "Only bookings that left feedback" checked only the first 40 rows. It now searches everything in scope.
- [x] **All · B2B · B2C switch** on AI Call Bot Calls Overview and AI Messages. It scopes the whole page (tiles, charts, list, CSV). Messages not filed under a booking appear only under All.
- [ ] Possible slowness: `tbl_te_feedback` has no `booking_ref` index, so the feedback-kind filters scan the table.

## 10. Accounts — SL Driver Advance: Process / Hold tables (`326eee4`)

2 files · +270 / −4 · `PayableV1Controller.php`, `payables/v1/index.blade.php`

- [x] **Table 3 – Process (pay now):** Credit agents, plus Non-Credit bookings whose invoice is fully paid. Yellow **Total Payable** row (e.g. 66,000 + 23,000 = 89,000).
- [x] **Table 4 – Hold:** Non-Credit agents with an open invoice. The Reason column says why, e.g. "INR 94,429.52 not yet received". Yellow **Total On Hold** row.
- [x] Split: Driver Advance = transport share rounded to the nearest 1,000; Tour Advance = the rest. The total always equals "Driver Advance (LKR)" in the summary table.
- [x] Turned on by a checkbox in the export dialog (remembered in the browser).
- [ ] Not downloaded on a real file yet. Check one export after deploy. IS49420 gives 29,000 + 1,000 (the sample had 29,000 + 700).

## 11. Online Work — Director Board: Apple System quotations (`a3e88c8`)

8 files · +1,309 / −57

- [x] New source **quote** (`applev2_2K24`) with its own **read-only** pool. The server must confirm the session is read-only. Only a single SELECT is allowed, with a time limit.
- [x] AI rule: every save of a quotation is a new row with the same `quotation_no`, so the AI counts quotations, not rows.
- [x] New tools: **`quotation_detail`** (quote → OPS booking → invoice → P&L) and **`quotation_funnel`** (quoted → revised → confirmed → cancelled, conversion %, stale quotes, days to confirm), each with animated cards.
- [x] 54 checks against a fake DB pass; all 204 generated SQL statements are valid MySQL.
- [ ] The quotation DB port can't be reached from this laptop. Needs the connection settings on the server, then a real test.

## 12. Online Work — TV Christmas themes + party advert (`bfe7abc`, `ab47fbe`)

34 files · +2,083 / −20 · 19 files · +963 / −18

- [x] **3 themes** rotating hourly, the same on every TV: ❄️ Frost Aurora, 🎅 Santa's Workshop, 🌴 Island Noël. 19 art pieces were made with gpt-image-2.
- [x] On-the-hour transition (~8 s, waits for check-ins to finish), Christmas countdown card, festive check-in voice, header and ticker.
- [x] **TV control → 🎄 Christmas** tab: when it runs (1 Dec–6 Jan / always / off), rotate or a fixed theme, preview links.
- [x] **`/ad/5`:** 60-second "Christmas party coming soon" advert, played 3× every 30 min (:05 / :15 / :25 …). It stops after the party date. On/off switch, date and place are set in TV control.
- [x] Theme preloading for smoother transitions.
- [ ] ⚠️ **Both switch on as soon as this is deployed** (it's already December). Set them Off first if they shouldn't start yet.
- [ ] Party **date and place are not set**. Enter them in TV control when known.

---

## Still to do

- [ ] ⚠️ **16482 reconfirm AI call is tomorrow (3 Dec).** Stop it by hand if the TE service isn't deployed by then. 117 AI-call services are still active.
- [ ] ⚠️ **Live writes awaiting approval (backup + approval for each):**
  - New: `booking_quoted_vehicles` table, `te_call_followups` table.
  - Carried over: own-stay backlog (921 rows), Quote GPT P&L re-sync, TEMP WhatsApp tables, ElevenLabs prompt push, VN41106 duplicate, IS49189 / IS49580 / IS48914 driver-vendor onto charts, 4 AHQ… test bookings, Create Missing Agendas run.
- [ ] Check that the **14 VN tours that started 2 Dec without an agenda** have one now (VN41426, VN41759, VN42091, VN42374, VN42400, VN42448, VN42546, VN42823, VN42972, VN42995, VN43377, VN43385, VN43408, VN43437).
- [ ] **Deploy:** TE service (n8n-project) first, then OPS `LIVE-1.0.0v` (today + 1 Dec), `Master-Live` (Process/Hold tables + `/pnl/db` fix), Online Work `main` (Director quotes, Christmas TV, TV hours) and Flow `AIImproved-V5` (IS49666 retries).
- [ ] **After deploy, check:**
  - The Vehicle & Driver card on IS 49675 and B2C 16382
  - AI Messages numbers
  - Agenda Edit Report no longer shows 0
  - An SL Driver Advance export
  - Christmas TV / advert behaviour
- [ ] Fix "Vehicle #981" on the AS Bookings list using the new catalogue lookup.
- [ ] Guide Part 2 (booking page, agenda, tickets, driver app).
- [ ] Confirm whether TE runs from `n8n-project` or `Aahaasflow-n8nproject` (the second copy lacks both TE fixes).
- [ ] New driver app build (1.2.11) + Play upload.
- [ ] Decisions:
  - New: template column for WhatsApp messages; index on `tbl_te_feedback.booking_ref`.
  - Carried over: mid-tour flights view on MC Report, Vendor Payable ageing by departure, SELECT-only DB user, MC Excel Feed test filter, QC emails for test bookings, guide / vendor saved number, Own Arrangement airport times.
- [ ] 16475: Refresh API after deploy; wrong location (Ella) and duplicate transfer rows.
- [ ] ⚠️ Carried over: remove AnyDesk / laptop passwords from `OPS System/apple-holidays/CLAUDE.md` and change them; rotate the Gemini key.
