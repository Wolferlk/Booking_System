# Daily Task List — 21 December 2026 (Monday)

**Owner:** Sasindu Diluranga
**Date:** 21 December 2026
**Written:** 21 December 2026, about 17:45, generated automatically from git history (OPS `LIVE-1.0.0v`, Accounts `Master-Live`, n8n-project `AIUIUX-V2`, Aahaas Flow `AIImproved-V5`, Online Work `main`) and Claude Code session notes. Covers commits from 08:16 to 16:52.

| Project | Branch | Work on 21 Dec |
|---|---|---|
| Booking System / OPS | `LIVE-1.0.0v` | 8 commits · about +3,980 / −170 · auto-committed · pushed (level with origin) |
| Accounts System | `Master-Live` | 5 own commits + 8 merges · own work about +800 / −30 (about 280 of those lines are the `INVOICE_SYSTEM_FUNCTIONS.md` doc) · pushed · PR #107, #108, #109, #110 and #111 (Sewmini, 6 commits) reviewed / merged · **2 files uncommitted** (OneDrive scanner, item 16) |
| AI Quotation / TE service (n8n-project) | `AIUIUX-V2` | No commits |
| Online Work | `main` | No commits |
| Aahaas Flow, Online Work mobile, Admin Dashboard | — | No commits |

> **Status:** **Nothing from today is deployed.** The OPS and Accounts work is committed and pushed, but it is not deployed and not browser-tested. Starting OPS locally would connect to live data and start the live crons. The checks were type-check / lint, PHP syntax checks, offline replays on real P&L data (IS48737), and read-only queries on live data. **No live data was changed today.** Two live database changes are waiting for approval: the new `replyToWaId` column in OPS (item 1), and moving the Accounts cache table to utf8mb4 (item 10). **Before the OPS deploy**, Accounts should be told that the first run of the new cancel check will email them about 3 bookings (item 2).

## What was done

1. **OPS — WhatsApp mini chat:** reply to a message (quoted replies), like WhatsApp Web.
2. **OPS — TravelQuoteGPT cancellations now reach OPS** as Pending Cancellation (15735, 16938, 16235).
3. **OPS — VN services:** new SIC category and a reusable SIC templates library.
4. **OPS — Missing details:** a WhatsApp thank-you after the guest submits (VN42289).
5. **OPS — MC Report:** new VN Services column with a quick-add menu.
6. **OPS — Sri Lanka settlement sheets:** filled from the P&L, shown in LKR with an editable rate (IS48737).
7. **OPS + Accounts — Amended B2C P&L showing old figures** (16968).
8. **OPS — VN Movement Chart `AHS` codes** are now read for B2C bookings (16905).
9. **OPS — Fetch Now checks Aahaas B2C, transport-only B2C orders are imported, Complete QC button, and fixes to the daily ops report counts.**
10. **Accounts — Team Performance page crash** (emoji in the cache), plus the Accounts System functions doc.
11. **Accounts — Invoice Payments "Download Excel" button.**
12. **Accounts — Malaysia invoice currency:** `pnlRateAndSell`.
13. **Accounts — B2C P&L:** store orders that are missing (order 16375).
14. **Accounts — MYOB vs ERP arrival report, 1–20 Dec** (read-only comparison).
15. **Accounts — Reviewed / merged** PR #107, #108, #109, #110 and #111 (Sewmini).
16. **Accounts — OneDrive TC scanner:** trip dates and tour refs (uncommitted).

---

## 1. OPS — WhatsApp mini chat: Reply to a message (`f97d86a9`)

9 files · +319 / −14

- [x] **Desk:** hover a message and click **Reply** (next to Copy), or double-click the bubble. A "Replying to …" bar appears above the typing box, and ✕ or **Esc** cancels it.
- [x] **Guest side:** the guest gets a real quoted reply on their phone.
- [x] **In OPS:** the quote shows at the top of the bubble. Clicking it scrolls to the original message and highlights it.
- [x] **Guest replies:** when a guest quotes one of our messages, OPS captures the quote from both the Meta webhook and the n8n shared inbox sync.
- [x] **Outside the 24h window:** the message goes out on the template without the quote, and the bar warns about this before sending. If WhatsApp rejects a quote (for example on a very old message), the text is sent again without it.
- [x] **Live data safety:** the only database change is one new empty column, `whatsapp_messages.replyToWaId`, in `prisma/sql/2026-12-21-whatsapp-reply-to.sql`. It is kept **out of** `schema.prisma` on purpose, because of the auto-push. All access goes through `src/lib/whatsapp-reply.ts`, which does nothing until the column exists, so the code is safe to deploy before or after the SQL.
- [x] Type check passes on the changed files. One remaining error is in older webhook code that wasn't touched.
- [ ] **Needs approval:** run the SQL once on the server, then check it with `SHOW COLUMNS FROM whatsapp_messages LIKE 'replyToWaId';`. Until then, Reply still sends quoted replies, but OPS won't show the quotes.
- [ ] Add `replyToWaId` to `schema.prisma` only after the SQL is confirmed on live.
- [ ] Guest quotes received before the column is added won't show.
- [ ] Not tried in the app.

## 2. OPS — TravelQuoteGPT cancellations sent to Accounts (`ec4c1b43`)

- [x] **Why they were missed:** TravelQuoteGPT marks a cancel only on its own quote record (`tbl_future_travel_quote_state`). The store order stays "Confirmed", which is the only thing OPS read. The store's "Cancelled" header doesn't help either: since order 15500, all 57 TravelQuoteGPT headers marked "Cancelled" are superseded amendment versions, not real cancels.
- [x] **Found (live, read-only):** 3 bookings were cancelled in TravelQuoteGPT but are still DRAFT in OPS:

  | OPS booking | Cancelled in TravelQuoteGPT | Arrival |
  |---|---|---|
  | 15735 | 21 Dec, Siddiq KR | 30 Dec |
  | 16938 | 19 Dec, Parinda | 2 Jan |
  | 16235 | 30 Nov, Prem | **24 Dec** |

- [x] **New `b2c-cancel-watch.ts`:** runs on the existing B2C live-watch (every 5 minutes), after the new-order import. If the cancel check fails, the import still goes through. It does what a manual cancel does: the booking moves to Pending Cancellation, Accounts get the approval email, and a timeline entry records who cancelled it in TravelQuoteGPT and when. It **never cancels outright** and only ever reads the store.
- [x] **When it changes nothing:**
  - another TravelQuoteGPT quote that isn't cancelled still holds the booking;
  - the tour has already started;
  - the booking isn't from the B2C store, or it's already cancelled, completed or waiting for Accounts;
  - Accounts rejected an earlier request (never raised again);
  - `b2c_cancel_action_enabled` is set to `false` (then it only records what it found).
- [x] Type check passes. The store queries were run read-only on live: they find exactly these 3 bookings, and none is held by another quote.
- [ ] ⚠️ **Before deploy:** the first run will move 15735, 16938 and 16235 to Pending Cancellation and email Accounts for all three. 16235 arrives on 24 Dec, so Accounts should be told first.
- [ ] Held cases are recorded only in the `b2c_cancel_ledger` setting. There is no page for them yet.
- [ ] The write part (moving the booking and sending the email) has not been run.

## 3. OPS — VN services: SIC category and SIC templates (`ec4c1b43`)

- [x] **SIC is the new first kind** in the Add service window, the MC Report quick-add menu and the agenda. It is suggested when a movement is SIC or reads like a shared or join-in tour. For example, "Full-Day Vung Tau Tour with Lunch" starts filled in: Includes = Transport and Lunch, pickup = that night's hotel, drop = back to the hotel.
- [x] **One SIC service = the whole package:**
  - Includes chips: Transport, Breakfast, Lunch, Dinner, Day cruise, Entrance tickets, Guide, Water.
  - Pickup and drop, itinerary, guide language, dietary notes, and rates per adult and per child.
  - Cost = adult rate × adults + child rate × children, unless someone types their own cost. A "use rates" link switches back.
- [x] **Supplier email:** shows Type = SIC / Shared tour, Includes, Pickup, Drop-off, Itinerary and Guide, in EN, VI or both. Buying rates are never sent to the supplier.
- [x] **Templates in the editor:**
  - A picker ranked by best match for the movement (tour name, match words, city), with a "Best match" badge and search. One click fills operator, contacts, times, includes, pickup, itinerary and rates.
  - A "Save as SIC template" / "Update template" box. It saves after the service saves, so a template problem never blocks the booking.
- [x] **VN Suppliers → new "SIC Templates" tab:** totals, search, city filter, and new, edit, duplicate, retire and delete. Suppliers of type SIC can now be added by hand; the daily sheet sync only turns off suppliers that came from the sheet.
- [x] **No schema change:** the service kind is a text field. Each template is one `system_settings` row, written only when someone saves a template.
- [x] Type check and lint pass.
- [ ] ⚠️ **Behaviour change:** MC Report quick-add keys shifted (1 = SIC, 2 = Transport …), and the menu is now a 3×2 grid.
- [ ] Not browser-tested.

## 4. OPS — Missing details: WhatsApp thank-you (`ec4c1b43`)

- [x] **VN42289:** the guest's "hotel names are already in" complaint was a false alarm. The WhatsApp request went out on 19 Dec while the names were still blank, and the guest filled them in through the link on 20 Dec.
- [x] **Real gap found:** that request went out on WhatsApp only, so there was no mail thread, and the guest got no thank-you.
- [x] **Fix (`outreach.ts`, `render.ts`):** the thank-you step now also sends a WhatsApp reply when the request went out on WhatsApp. It says what was received and lists anything still needed. It is sent only inside the 24h window, respects the guest's messages-off switch, and is recorded in the booking's WhatsApp history. When it can't be sent, the history notes that. The email thank-you is unchanged.
- [x] No type errors in the two files. The 15 errors the check reports are in other files and were already there.
- [ ] Not tried in a browser.

## 5. OPS — MC Report VN Services column (`0893a01a`)

5 files · +588 / −2

- [x] **New VN Services column** next to Tickets. It shows only on Vietnam rows, when a Vietnam movement is in view.
- [x] **Cell:** one bead per service, coloured by status, with a confirmed/total count. Click a bead to edit that service.
- [x] **"+ Add" menu:** the service kinds with number keys, suggested kinds highlighted, "Same service on several days", "Request N from suppliers" and "Open the agenda". Empty rows show 1–2 suggested-kind icons that add in one click.
- [x] **Same editor as the agenda:** the desk opens the agenda's own service editor, several-days and request panels, so the writes, emails and logs are identical.
- [x] New read-only endpoint `/api/mc-report/vn-services`. No SQL or schema change.
- [x] Type check and lint are clean.
- [ ] One bulk action across several bookings is not built (each booking still gets its own email).
- [ ] Not browser-tested.

## 6. OPS — Sri Lanka settlement sheets from the P&L (`32adbcea`, `add8be39`)

**Fill from the P&L** (`32adbcea`, 5 files · +400 / −17)
- [x] The Transport and Tour settlement sheets now fill themselves from the booking's Detailed P&L.
- [x] **Checked offline on IS48737's stored P&L (read-only):**
  - Km: 750 (the system's 800 less 50; the deduction isn't shown anywhere, on the PDF or on screen).
  - Car, LKR 90 / km → 750 × 90 = 67,500.
  - Batta 2,000 × 5 days = 10,000. Highway: blank (0 on the P&L).
  - Extra lines: Paging 2,500 · Driver accommodation 2 × 2,640 = 5,280 · Water 660.
  - **Total cost 85,940.**
- [x] **Rupees:** the P&L stores rupee prices divided by the quote rate (330 here), which isn't saved anywhere. The code works the rate out from the figures and turns them back into round rupees.
- [x] **No double counting:** when the P&L is itemised, the old lump "Package cost" (91,140.10) is left blank. The guide fee is left off the transport sheet because it isn't the driver's money.
- [x] **Tour sheet:** entrance tickets come from the P&L attractions (adult and child, per head, in USD), plus tickets already raised on Tickets & Vouchers. IS48737's tour sheet stays empty because its P&L has no attractions.

**LKR rate and hand-typed totals** (`add8be39`, 4 files · +445 / −96)
- [x] Sheets show LKR by default. An LKR strip on the Transport and Tour tabs shows the rate ("… 330 LKR per USD · not printed") with a **Change rate** button and a **P&L rate** button to go back.
- [x] A rate change re-prices every figure that came from the P&L in one go. Figures the desk typed, advances, parking and extra lines never change with the rate.
- [x] Total cost, Total amount due and Total tour cost can be typed over. They print exactly as typed and get a "Set by hand" badge, the real sum with the difference, and a **Use the sum** button.
- [x] **Offline check on IS48737:**
  - At rate 300: per km 81.82 → 61,365, and total cost 78,128.63.
  - Typing 85,000 printed 85,000, with "Lines add up to 85,940" shown in the editor only.
  - A saved sheet switched back to 330 returned exactly to 85,940.
- [ ] Not run in the app (no local database settings).

## 7. OPS + Accounts — Amended B2C P&L showing old figures (`8ba8bc04`, `962ab61`)

- [x] **AHS-16968 (test booking):**
  - The P&L was stored at 10:26 from one hotel.
  - The order was amended at 10:29 into #16969 (two hotels), and the R2 invoice was raised at 10:31.
  - The stored P&L row stayed on the old version, so OPS showed old figures under the label "order #16969".
- [x] **Cause:** the invoice path never writes the P&L. Only the 15-minute ledger sync, the 3-hour B2C P&L job, or a manual refresh update it. On top of that, the ERP's scheduled jobs stopped after about 10:37 that day.
- [x] **Live data caught up** at 11:09, once the scheduler resumed:

  | | Screenshot (10:35) | Now |
  |---|---|---|
  | Sale | USD 36.05 (LKR 12,004.66) | USD 61.09 (LKR 20,342.99) |
  | Cost | USD 35.00 | USD 59.31 |
  | Profit | USD 1.05 | USD 1.78 |

- [x] **OPS fix** (`8ba8bc04`, 3 files · +45 / −3):
  - The badge now shows the order the figures were actually priced from.
  - A red warning appears in the P&L summary and on the Detailed P&L when the figures are from an older order.
  - A 60-second cached copy from an older order is re-fetched.
- [x] **Accounts fix** (`962ab61`, 2 files · +43 / −1): after the auto-invoice creates or revises an invoice, it now refreshes the P&L straight away. It has an on/off switch, `b2c.auto_invoice_refresh_pnl` (default on), and a failure is only logged.
- [ ] The R2 for 16968 was raised even though the auto-invoice skips test orders, so the test-order check missed #16969. Not looked into yet.
- [ ] The cause of the scheduler stop was not visible from the replica.

## 8. OPS — VN Movement Chart `AHS` codes (`db496f08`)

1 file · +12 / −1

- [x] **Booking 16905:** Excel MC Generate said "16905 is not on the Movement Chart yet", and VN Driver Sync made no allocation.
- [x] **Cause:** the shared Code-column reader in `sheet.ts` only knew `VN…` codes. The VN desk writes B2C bookings as `AHS16905`, but OPS stores them as `16905`, so the 5 rows on the Dec 2026 tab were skipped.
- [x] **Fix:** `AHS16905`, `AHS-16905`, `AHS 16905` and `AHS-16905R2` all map to 16905. A cell holding both kinds gives both bookings.
- [x] Tested on sample codes, and the type check is clean.
- [ ] Not run against the real Movement Chart. The live site keeps missing 16905 until deploy.

## 9. OPS — Fetch Now, transport-only orders, Complete QC, report counts (`0ace5228`)

8 files · +473 / −24

- [x] **Fetch Now:** it now checks the Aahaas store (TravelQuoteGPT, app, website) as well as AppleSystem. It shows a message per source (for example "2 Aahaas order(s) imported", "1 amendment(s) applied") and explains skipped checks.
- [x] **Transport-only B2C orders now import:**
  - Car-and-driver orders (for example TravelQuoteGPT Sri Lanka 16626, 16722, 16760) never reached OPS, because transport lines aren't stored where the import reads.
  - New functions read these orders and dates from the transport legs and add one stand-in line for pax, currency and total. The stand-in line doesn't become an extra itinerary row.
- [x] **Complete QC button** (new `qc-fast-track.tsx`):
  - Replaces about 10 clicks from Draft to QC2 Pass. It shows the remaining steps and runs them in order.
  - Each step goes through its own Workflow endpoint, so permission checks and automatic sends still happen.
  - It runs only the steps the user's role allows and stops at the first failure.
- [x] **Daily ops report:**
  - Upcoming now leaves out test bookings and older B2C versions, the same way All Bookings does.
  - The 7-day number is split into "tomorrow" and "days 2–7".
  - The Complaints total includes those pending from earlier days ("X raised · Y open · Z pending from earlier days").
- [ ] Not browser-tested.

## 10. Accounts — Team Performance crash and system functions doc (`19b17cb`)

2 files · +292 / −3

- [x] **Cause:** the report is cached in the live `cache` table, whose value column can't hold emoji (✅ ⛔ ✏️ 💰), so MySQL rejected the save.
- [x] **Fix:** the report is cached as JSON (emoji stored as plain-text codes), and the cache key moved to v2. The page shows the same emoji.
- [x] Checked with a PHP syntax check (`php -l`) and a small round-trip test. No database was touched.
- [x] Local `Master-Live` was first brought level with GitHub.
- [x] Added `INVOICE_SYSTEM_FUNCTIONS.md`, documentation of the Accounts (Invoice) System functions and flow.
- [ ] **Needs approval:** switch the `cache` table to utf8mb4 (a change to the live table structure). Until then, other cached data with emoji could fail the same way.

## 11. Accounts — Invoice Payments "Download Excel" (`459f6e0`)

3 files · +290 / −16

- [x] A green **Download Excel** button with an invoice count sits next to Apply Filters / Reset, and a smaller Excel button sits on the Active Invoices bar.
- [x] **Panel:**
  - Shows the filters going into the file (for example "Arrival: 01/12/2026 → 20/12/2026", "Cancelled: included").
  - Warns in amber when the filters were changed without Apply, and warns past the 3,000-invoice cap.
- [x] **Three formats:**
  - **Invoice list** (Summary, Invoices, Payments sheets, with column filters and a totals row).
  - **Daily report format** (cuts on confirmation date).
  - **Choose my own columns…** (opens the Detailed Report).
- [x] The Invoices sheet gained an Arrival column, and the file is named after the filters. The button shows progress, then the file name and count, or a clear error.
- [x] **Read-only test, arrival 1–20 Dec with cancelled shown:** 859 rows (749 active + 110 cancelled), all inside the window, in about 18 s.
- [ ] Not deployed.

## 12. Accounts — Malaysia invoice currency (`9b46112`)

2 files · +61 / −10

- [x] Added `pnlRateAndSell` to `MalaysiaInvoiceCurrency` for accurate currency conversion on Malaysia invoices, with unit tests. This follows Sewmini's fix for revisions billed in MYR (item 15).

## 13. Accounts — B2C P&L vs invoices: missing store orders (`97160dc`)

3 files · +118

- [x] **Found (read-only):** for service dates 1–20 Dec, `/b2c/pnl` showed 57 orders and `/b2c/invoices` showed 56. The only difference is order 16375.
  - 16375 is gone from the store (16374 and 16376 exist).
  - The ERP still has its P&L row (882.89) and invoices AHS-16375 (877.06) and AHS-16375R2 (882.89), both pending.
  - It is very likely a duplicate of TravelQuoteGPT order 16374 (same date, same first total). The 16374 chain carries the booking as AHS-16374R3.
- [x] **Commit:** handling for store orders that are missing, in the B2C P&L view and the report service.
- [ ] **Decision needed:** cancel the 16375 P&L row and invoices. No data fix was done.

## 14. Accounts — MYOB vs ERP arrival report, 1–20 Dec (read-only)

- [x] Compared Kevin's MYOB arrival report (829 rows) with the ERP Invoice Payments export (859 rows). 783 rows match by IS number. Output: `reports/MYOB-vs-ERP-arrival-1-20Dec-2026-12-21.xlsx`.
- [x] **Why they don't tally:**
  - **13 VN19xxx invoices** came from the first OneDrive scan on 13 Jul with tour ref 'NA' and no travel date, so the ERP arrival filter can't find them. They are real future trips (for example VN19480, VN19192, VN19682).
  - **Not in MYOB:** the 55 -CXL documents. 8 active ERP invoices are also missing from MYOB.
  - **6 status differences:** IS49347, IS49599 and VN42606 are cancelled in the ERP but Open in MYOB. IS48553, IS49688 and VN43417 are Closed/0 in MYOB but active in the ERP.
  - **87 amount differences:**
    - 48 are an older revision still in MYOB.
    - 4 are USD figures entered on INR invoices.
    - Most of the rest are the same USD at a different INR rate.
- [ ] **Open findings:**
  - For MY401xx, the ERP "USD" value is about 4.2× MYOB (possibly MYR).
  - VN40346 R2–R4 show 173.50 (0 USD), so the latest ERP revision looks broken.
- [x] No data was changed.

## 15. Accounts — Reviewed / merged (Sewmini) (`d603db2`, `7c3353b`, `382ee1f`, `130dab9`, `b0066f0`)

- [x] **PR #107, Team Performance:** the Team Performance service and pages, plus Malaysia invoice currency handling.
- [x] **PR #108, Malaysia invoice revision currency** (`5b1b8a8`, `0b4fb4c`, `a596e96`):
  - Revisions (for example MY40121_R2/R2) are now billed in USD, not MYR. One showed $869.92 for a USD 207.12 booking.
  - Adds the `invoices:repair-malaysia-currency` command (dry run by default).
  - Adds team performance automation and individual report pages.
  - Branch synced with `Master-Live` (`8b84817`).
- [x] **PR #109, user activity logging** (`8eef062`): `RecordUserActivity` middleware, a `user_activities` table migration, and an Activity log page.
- [x] **PR #110, "count what each person did"** (`ade8e40`): grouped activity tallies per person ("Fetched · Incoming Emails ×12"), shown on the Activity log, the person page and the leaderboard. Cache key bumped to v4.
- [x] **PR #111, section currency and MYR fallback** (`1a0c253`): currency handling in `sectionCurrency`, the detailed P&L scripts, and tests.
- [ ] No record in today's material of the Malaysia repair command being run.

## 16. Accounts — OneDrive TC scanner trip fields (uncommitted)

- [x] **Found:**
  - All 2,755 OneDrive P&Ls have no start or end date, because the code wrote fields that `pnl_records` doesn't have.
  - The AI also missed the arrival date on most TCs and sometimes returned the IS number as the tour ref.
- [x] **Built `App\Services\OneDrive\TripFields`:**
  - **Dates:** taken from OPS by booking ref, then the AI value, then the TC label, then the date folder.
  - **Tour ref:** read from the TC text.
  - The P&L now writes start and end dates, nights and pax. The arrival-board date is deliberately not set.
- [x] **Read-only dry run on 299 real TCs:**
  - Arrival found for 299/299 with OPS (295 match OPS).
  - Tour ref found for 187/299; the rest have no CNTL ref in the TC at all.
- [ ] **Not committed** (`OneDriveService.php` modified, `app/Services/OneDrive/` new).
- [ ] **Needs approval:** backfill the existing 2,755 P&Ls and the VN19 'NA' invoices (live write).
- [ ] **Not looked at yet:**
  - 896 December staging rows failing with a duplicate key error.
  - The invoice is still created before the P&L check.

---

## Still to do

- [ ] **Deploy OPS and Accounts**, then browser-test today's work. Nothing is live yet.
- [ ] **Tell Accounts before the OPS deploy:** the first cancel-check run moves 15735, 16938 and 16235 to Pending Cancellation and emails Accounts. 16235 arrives on 24 Dec.
- [ ] **Approve and run** `prisma/sql/2026-12-21-whatsapp-reply-to.sql` on live. Then add `replyToWaId` to `schema.prisma`.
- [ ] **Approve** switching the Accounts `cache` table to utf8mb4.
- [ ] **Decide on order 16375:** cancel the P&L row and the AHS-16375 / AHS-16375R2 invoices.
- [ ] **Commit the OneDrive scanner work.** Then decide on backfilling the 2,755 P&Ls and the VN19 'NA' invoices (live write, needs approval).
- [ ] **OneDrive:** look into the 896 December staging failures (duplicate key) and the invoice being created before the P&L check.
- [ ] **16968:** find out why the test-order check missed #16969.
- [ ] **MYOB follow-ups:** MY401xx amounts that may be MYR, and VN40346 R2–R4 showing 173.50.
- [ ] **After deploy:** check 16905 in Excel MC Generate and VN Driver Sync against the real Movement Chart.
- [ ] **Not built yet:**
  - Reply in the full-screen `/dashboard/whatsapp` inbox (offered).
  - A page for held cases in `b2c_cancel_ledger`.
  - An MC Report bulk action across several bookings.
