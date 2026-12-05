# Daily Task List — 4 December 2026 (Friday)

**Owner:** Sasindu Diluranga
**Date:** 4 December 2026
**Written:** 4 December 2026, evening, from git history (OPS `LIVE-1.0.0v`, Accounts `Master-Live`, Online Work `main`), Claude Code session notes and read-only replica checks. Covers commits from 10:05 to 18:08.

| Project | Branch | Work on 4 Dec |
|---|---|---|
| Booking System / OPS | `LIVE-1.0.0v` | 10 commits · pushed · in sync with `origin` · clean |
| Accounts System | `Master-Live` | 3 commits by me + 3 by Sewmini (PRs #72–#75 merged) · **1 commit not pushed** (`5a7b75e`) · `.githooks/` not committed |
| Online Work | `main` | 2 commits · pushed · clean |
| AI Quotation / TE service (n8n-project) | `AIImproved-V5` | No commits |

> **About the commit messages:** some say *"uncommitted"* or *"not deployed"*. The first was true when written: every OPS and Online Work commit listed is now pushed (committed and pushed automatically under the `wolferlk` account). **OPS was deployed on the server today at about 17:12 (11:42 UTC)**, and that deploy dropped 5 tables on the live database (see item 1). Flight Only is already in use on 5 bookings, so at least the commits up to 16:11 are live. The later ones (guest automations "Both" default, Leisure Days, commit guard) are **not deployed**. Accounts and Online Work changes are not deployed. Checks were type-check / lint / PHP lint, made-up data tests and read-only replica queries. No app was started locally. **I made no writes to any live database.** The repair SQL was run on the server, not by me.

## What was done

1. **OPS — Live tables dropped by the server deploy, then restored empty.** Repair SQL, a safe deploy script and a block on `db push` against live.
2. **OPS + Accounts — Commit guard:** every commit is checked, and anything that could drop a table or harm data is kept out.
3. **OPS — Driver-Auto page:** live driver map, "what is this driver / booking doing now", APP vs LINK requests, switch-all morning message, per-driver app usage.
4. **OPS — Complaints WhatsApp alerts:** they were wrongly logged as "sent". Now template first, 24-hour window check and real delivery status.
5. **OPS — Flight Only booking mark**, the same as Hotel Only.
6. **OPS — On Ground tickets** (TE buys at the venue) and **QC1 / QC2 as two cards** on the Ops Board.
7. **OPS — Guest automations: Guest / Agent / Both.** Choosing the agent no longer cuts off the guest. Messages now **default to Both**.
8. **OPS — Leisure Days auto-mark** on every agenda build path, plus a Settings switch and a backfill.
9. **Accounts — Detailed P&L:** Entrance columns show only the API's value. New Adult / Child Rate columns.
10. **Accounts — Sri Lanka "without entrance" city tours** no longer counted as cost, with an on/off switch.
11. **Accounts — Sewmini's PRs merged** (#72–#75): payable report date range, Detailed P&L PDF / Excel export, PayableV1 tests.
12. **Online Work — Filings report:** "missing" now follows the roster, with the exact missed dates.
13. **Online Work — Earlier filing days open for everyone** (Settings switch, on by default).

---

## 1. OPS — Live tables dropped by deploy, repaired (`bb9a91b2`)

6 files · +488 / −1

- [x] **What happened:** at 11:42 UTC the server's own deploy script (on the server, not in the repo) saw `schema.prisma` change and ran `prisma db push --accept-data-loss` on live `apple_booking_system`. Tables made with raw SQL and missing from `schema.prisma` were deleted:
  - `ops_complaints` (55 rows), `ops_complaint_events` (81), `staff_notes` (10), `staff_note_recipients` (10), `tbl_te_inbound_call` (20).
  - It also made `service_id` / `booking_ref` required again on `tbl_te_feedback`, `tbl_te_reconfirmation` and `tbl_te_post_tour`, and removed the `uk_schedule` key on `tbl_te_feedback`.
  - The replica copied the drop and has no binlog, so the rows can't be recovered from it. **Decision: accept the loss, no RDS restore, recreate the tables empty.**
- [x] **Repair:** `prisma/sql/2026-12-04-restore-dropped-tables.sql` + `apply-restore-dropped-tables.sh`. `CREATE TABLE IF NOT EXISTS` for the 5 tables, the 6 AI-call columns made nullable again, `uk_schedule` put back last (checked first: no duplicates in 739 rows).
- [x] **Checked on the replica (read-only):** all 5 tables exist again (created 12:04 UTC), the 6 columns are nullable and `uk_schedule` is back. Complaints have started filling again (10 complaints, 23 events since).
- [x] **So it can't happen again:**
  - The 5 tables are now models in `schema.prisma`, plus `@@unique uk_schedule`.
  - `scripts/deploy-safe.sh`: a deploy that never touches the database.
  - `npm run db:push` now goes through `scripts/no-live-db-push.mjs`, which refuses anything that isn't localhost.
- [ ] ⚠️ **The server's deploy script still contains `prisma db push`.** Replace it with `deploy-safe.sh` before the next deploy, or the same thing can happen again.
- [ ] Rule from now on: every table created by raw SQL must also get a model in `schema.prisma`.

## 2. OPS + Accounts — Commit guard (`47536cc1`, `5a7b75e`)

OPS: `.githooks/pre-commit` (+203) + `.gitattributes`

- [x] Every commit in both repos is checked. These are **kept out of the commit**:
  - SQL: `DROP TABLE`, `DROP COLUMN`, `ALTER TABLE … DROP`, `RENAME`, `TRUNCATE`, `DELETE` / `UPDATE` without `WHERE`.
  - Prisma: `db push`, `--accept-data-loss`, `migrate reset`, `deleteMany({})`.
  - `schema.prisma`: removing a model or field, or changing a table / column name mapping (the cause of today's drop).
  - Laravel: `migrate:fresh / reset / refresh / rollback`, `db:wipe`, `db:seed`, drop / rename inside a migration's `up()`.
  - Editing or deleting a committed migration, deleting a `prisma/sql` file, any `.env` file.
- [x] The file stays in the folder unchanged and everything else is committed. If nothing safe is left, the commit stops. Each hit goes to `.git/data-guard.log`.
- [x] Tested in a throwaway repo: 5 safe files committed, all 8 harmful examples kept out, a harmful-only commit stopped.
- [ ] ⚠️ **Accounts:** the hook folder `ERP System/.githooks/` is **not committed**, and `5a7b75e` (`.gitattributes`) is **not pushed**. The hook works on this laptop (`core.hooksPath` is set) but isn't in the repo yet.
- [ ] Only guards commits made on this laptop. It does not protect the server deploy (see item 1). Check `.git/data-guard.log` after the next auto-commit to confirm the auto-commit tool runs hooks.

## 3. OPS — Driver-Auto monitor (`4f2ae0e3`)

13 files · +2,033 / −26

- [x] **App requests (Get Bookings):** each request shows **APP** (driver / vendor app) or **LINK** (WhatsApp trip-board link), with All / App / Link chips. **Review trip** shows the day-by-day movements, pax, vehicle, agent, lead guest and a booking link. It warns if the chart or allocation changed after the request. Requests made before today have no badge.
- [x] **Live map:** one pin per driver, coloured driving / break / no GPS 20+ min / finished. Full-screen mode, refresh every 30 s. Only drivers who swiped "Start day" in the app appear.
- [x] **Driver or booking "now" panel:** click a driver to see their booking and tour day, today's movements with **NOW** / **NEXT**, break reason, speed, km today, last GPS and today's route. Search by IS number or ref to see who drives each movement and whether they are live.
- [x] **Switch all on / off** for the morning message, only for the rows listed (search or filter first), with a confirm step. New All / On app / Not on app filter.
- [x] **App usage drawer per driver or vendor:** app status, phone and app version, last seen, devices, app vs link requests won / declined, trips and km (30 days), help calls, every morning message sent, and which of a vendor's drivers are on the app.
- [x] No SQL. The request source is saved in the existing claim snapshot (`snapshot.via`).
- [ ] Item 6 of the original request was left blank, so it is still open.

## 4. OPS — Complaints WhatsApp delivery (`da80132c`)

12 files · +508 / −38

- [x] **Found:** by this morning the complaints alerts were live (1 team, "OPS team Sri lanka", 4 WhatsApp numbers). Every alert was logged as **4/4 sent**, but that was wrong: free text outside the 24-hour window is accepted by Meta and then fails later. Only one of the 4 numbers had messaged us recently, and no template was set.
- [x] **Now, three steps:** (1) send the approved `ops_complaint_alert` template, (2) otherwise free text, but only inside the 24-hour window, (3) otherwise mark the number **"not sent"**.
- [x] Alerts are saved as WhatsApp messages (`COMPLAINT-ALERT`), so delivered / read / failed receipts update them. The complaint drawer shows a chip per number.
- [x] Settings → Instant alerts → **WhatsApp delivery** panel: template status, **Submit to Meta** button, and each number's 24-hour window. The morning brief's WhatsApp uses the same window check.
- [ ] ⚠️ The `ops_complaint_alert` template **has not been submitted to Meta yet.** Until it is approved, only numbers that messaged us in the last 24 h get alerts.

## 5. OPS — Flight Only booking mark (`fb3f287e`)

24 files · +835 / −58

- [x] **Set Flight Only** button next to Set Hotel Only, with a confirm box that lists what gets switched off and what stays.
  - Off: hotels and hotel reconfirmation, itinerary, agenda, drivers, tickets, client reconfirmation, QC.
  - Kept: flights and P&L. Checklist shrinks to Booking Confirmed → Flights Loaded → P&L Added → E-tickets Sent → Completed.
- [x] Blue banner + "Flight Only" chip. A booking can't be Hotel Only and Flight Only at once; cancelled bookings can't be changed. Same desks as Hotel Only can set it; every change is in the booking history.
- [x] Also shows on: Ops Board ("N Flight Only" in the header, checks show Flight Only), daily report (left out of chase lists), SL Driver Allocation (never pending), All Bookings (filter + chip, also in Excel / print). The agenda sweep and Create Missing Agendas skip them.
- [x] DB step `prisma/sql/2026-12-04-flight-only.sql` (4 columns + index, additive). **Checked on the replica: the columns exist and 5 bookings are already marked Flight Only.**
- [ ] No change to automatic WhatsApp or AI calls for Flight Only bookings (B2B flight-only orders have their own switch-off).

## 6. OPS — On Ground tickets + QC1 / QC2 cards (`61d2d7ac`)

10 files · +571 / −17

- [x] **On Ground** button on draft tickets and tickets waiting for activation; **On Ground (N)** for several. Confirm box with quick reasons ("Paid at the gate by the TE team", "Guide buys on the day", …) or a note.
- [x] Ticket becomes **PURCHASED** and activated, so QC, the Ops Board and the daily report count it as done. Green "Bought on the ground by the TE team" strip with who / when / why and **Undo**.
- [x] Skips the portal and Accounts approval. Left out of the guest ticket WhatsApp, the "purchased but no file" chase and Print Tickets (unless a file is uploaded).
- [x] Refused while a portal booking is in progress or an Accounts approval is pending / approved / paid. If a portal was picked, it is cleared (shown in the dialog, old name kept in the log).
- [x] Who can mark: GT, admins, TE_USER, GT_TE_USER. Header reads like "6 purchased (2 on ground)".
- [x] **Ops Board:** QC1 and QC2 are now two cards ("→ 28 handed on to QC2 · 13 not started" / "⏳ 20 cleared QC1 · waiting here"). Click opens the list for that round.
- [x] `onGround*` columns confirmed on the replica.
- [ ] Decision: split QC1 / QC2 in the **daily Ops Board email** too? It still shows one card.

## 7. OPS — Guest automations: Guest / Agent / Both (`29a86ea4`, `c1935161`, `31404808`)

- [x] **Problem:** yesterday's switch sent everything to the agent *instead of* the guest.
- [x] Now one card, **"Who gets the guest automations"**:
  - Automatic messages (daily plan, feedback, tickets, trip-portal link, QC confirmations): **Guest · Agent · Both**.
  - AI calls (call-permission request + calls): **Guest · Agent**. The AI-call server keeps one number per booking, so calls can't ring both without a change on that server.
- [x] Both = one copy each. If one side has no number, the other still gets it. Same number = one copy. Confirm box before saving; written to the Contact log.
- [x] Bookings already switched to the agent keep working (shown as Agent + Agent). No SQL.
- [x] **Default changed to: messages Both, calls Guest.** Bookings set to Guest only stay Guest only. The sweeps now also pick up bookings that have only an agent number. "Agent only" needs a saved agent number.
- [ ] ⚠️ **Behaviour change on deploy:** every booking with a saved agent number and no explicit choice will start sending its automatic WhatsApps to the agent as well. Confirm this is wanted for all agents (including large ones) before deploying.
- [ ] Try it on a test booking after deploy. No real message was sent.

## 8. OPS — Leisure Days auto-mark (`e9d9f986`)

14 files · +1,014 / −33

- [x] **Why rows were missed:** only AI Generate set the leisure mark, and only for "Own Arrangement" rows. Email intake, booking save, OPS AI and hand edits never did, and a version restore dropped the mark.
- [x] **Wider detection:** titles starting with "Day at leisure…", "Free day…", "Relax at the resort" count even when typed as a transfer or Hotel Only. Tours, tickets, meals, spa and flights never count; driver / transfer words in the details stop it. 12 sample titles all correct.
- [x] Marked on every build path: AI Generate, 1-minute auto-build, email intake, booking save, OPS AI, Excel MC Generate and auto-update. Restoring a version brings the marks back.
- [x] Movement chart: typing or picking a leisure title marks the row straight away ("Auto · Day at leisure"); changing the text unmarks it. Rows with a driver are never auto-marked. Older rows show a dashed "Looks like a leisure day — mark it" button.
- [x] **Settings → Operations → Leisure Days (Auto-mark):** on/off (on by default), a test box, and **Mark existing charts** (date range → Scan → Mark N, each row re-checked by ID and logged). No schema change.
- [x] VN43461's 16 Dec row is already marked in the database (probably from a click in the app).

## 9. Accounts — Detailed P&L entrance vs rate columns (`f9dad07`)

3 files · +94 / −104

- [x] **Question from Accounts (IS 49571):** three SL "without entrance" city tours show **4.00 under Adult Entrance Rate**, $48 in cost.
- [x] **Cause:** when the API sends entrance 0, the page filled the Entrance column with the whole per-person tour rate. ~99% of costed lines have entrance 0, so this mislabelled almost every booking.
- [x] **Fix:** Entrance columns show only the API's value. New **Adult Rate / Child Rate** columns in the modal, PDF and Excel. Totals unchanged.

## 10. Accounts — SL "without entrance" city tours not costed (`c4740bf`)

8 files · +430 / −2

- [x] **Decision (Accounts):** Sri Lanka "… city tour (without Entrance)" lines are not a real cost. The driver uses a vehicle already paid under Transport.
- [x] New rule `app/Support/SriLankaFreeCityTours.php`: these lines are left out of the Detailed P&L, PDF / Excel, confirmation and payables, and their cost is added back to profit. **Only while the page loads; nothing is saved.**
- [x] Dry run on 140 live SL P&Ls: **138 changed, $2,908.60 cost removed, 0 problems.** IS 49571: $48 off. Newer Apple quotes already cost these at 0 (IS 49561).
- [x] **Switch:** Settings → Excel Product Prices → top card. ON (default) = rule applies; OFF = back to Apple System figures (full undo). Takes up to 30 s to show.
- [ ] Stored `cost_total` / `profit_loss` on `pnl_records` (PNL board, tiles, reports, mails) still hold Apple System figures. Changing them = live write, **needs approval**.
- [ ] Accounts to confirm: "Yala safari without entrance" ($2–3 pp) also matches the rule.
- [ ] Better long-term fix: cost these tours at 0 in Apple System itself.

## 11. Accounts — Sewmini's work merged (PRs #72–#75)

- [x] `63e59a1` — optional **date range** on payable reports.
- [x] `872aacd` — Detailed P&L **PDF and Excel export**.
- [x] `ca89960` — PDF export refactor (text, page breaks) + PayableV1 feature tests with mocked services (no live data).

## 12. Online Work — Filings report follows the roster (`38a1f25`)

3 files · +243 / −21

- [x] **Was wrong:** "missing" = Monday–Friday minus filed days. Ignored roster, shifts, leave and holidays; weekends never counted as due but weekend filings counted as filed (e.g. Mohamed Aadhil 10 filed / 14 missing).
- [x] **Now:** same rules as the attendance register. Day off, lieu, approved full-day leave, holidays and team holidays aren't due. Rostered shifts (incl. weekends / holidays) are due. No roster → own shift pattern → Mon–Fri default. Today is never counted.
- [x] Click a person to see a **"Not filed"** list with due hours and where they came from, plus "N days not counted" with reasons. By-date view shows "Due but not filed".
- [x] Excel / PDF: new **Not filed** sheet; By employee shows missing dates; By date "Not filed" counts only people who were due.

## 13. Online Work — Earlier filing days open for everyone (`a4a8dc5`)

7 files · +627 / −10

- [x] Settings → **Daily filing** → company-wide switch, **on by default**. On: everyone gets the "Earlier day" picker (still marked late). Off: back to the last 7 days; per-person openings are kept.
- [x] Audit-logged; the employee page shows "Earlier days open · for everyone" while on.
- [ ] ⚠️ Takes effect on deploy for **all staff**, with **no limit** on how far back. Add a "how far back" cap (30 / 60 days)?

---

## Still to do

- [ ] ⚠️ **Change the server deploy script** to `scripts/deploy-safe.sh` (no `prisma db push`) before the next OPS deploy.
- [ ] ⚠️ **Accounts repo:** commit `ERP System/.githooks/` and push `Master-Live` (1 commit ahead).
- [ ] ⚠️ **Submit the `ops_complaint_alert` WhatsApp template** to Meta (Settings → Instant alerts → WhatsApp delivery).
- [ ] ⚠️ **Decide on the "Both" default** for guest automations before the next deploy (item 7).
- [ ] Tell the team the 10 staff notes and the earlier complaints history are gone. Complaint team settings live in `system_settings`, so they should have survived; check once.
- [x] **Done since yesterday (checked on the replica):** `booking_quoted_vehicles` (853 rows), `te_call_followups`, complaints and notes tables, Flight Only and On Ground columns.
- [ ] **Live writes still awaiting approval (backup + approval for each):** `whatsapp_messages` index, MMT "143" Agent ID backfill (~1,100 rows, only if wanted), SL free city tours in stored `pnl_records` totals, own-stay backlog (921 rows), Quote GPT P&L re-sync, TEMP WhatsApp tables, ElevenLabs prompt push, VN41106 duplicate, IS49189 / IS49580 / IS48914 driver-vendor onto charts, 4 AHQ… test bookings, Create Missing Agendas run.
- [ ] **Deploy (with `deploy-safe.sh`):** OPS `LIVE-1.0.0v` (guest automations, Leisure Days, anything after 16:11), `Master-Live` (Detailed P&L columns, SL city tours, Sewmini's PRs, Process/Hold tables, `/pnl/db` fix), Online Work `main` (filings report, earlier-days switch, Director quotes, Christmas TV, new figure), TE service and Flow `AIImproved-V5`.
- [ ] **After deploy, check:**
  - Driver-Auto: live map, Review trip, switch-all on one country
  - Flight Only and On Ground on one test booking each; Ops Board QC1 / QC2 cards
  - Guest / Agent / Both on a test booking; Leisure Days Scan (preview only first)
  - IS 49571 Detailed P&L (Adult Rate column, $48 gone) and the switch
  - Online Work filings report for one person; earlier-day picker
  - Carried over: vehicle column on SL board, Daily Update PDF, NL search, Booking Logs, Detailed P&L Excel, MC Report Automate, AI Messages numbers, Agenda Edit Report, SL Driver Advance export, Christmas TV / advert
- [ ] Decisions:
  - New: QC split in the daily email; earlier-days cap; Yala safari in the city-tour rule; AI calls to both guest and agent (needs a call-server change); Driver-Auto item 6.
  - Carried over: hide "no field changes" rows in Booking Logs, Checklist VN 2.1, MC brief in SL or VN time, WhatsApp template column, `tbl_te_feedback.booking_ref` index, mid-tour flights on MC Report, Vendor Payable ageing by departure, SELECT-only DB user, MC Excel Feed test filter, QC emails for test bookings, Own Arrangement airport times.
- [ ] Christmas party **date and place** still not set in TV control.
- [ ] Rebuild Guide PDF with chapters 07–12; Guide Part 2.
- [ ] Fix "Vehicle #981" on the AS Bookings list; new driver app build (1.2.11) + Play upload.
- [ ] 16475: Refresh API after deploy; wrong location (Ella) and duplicate transfer rows.
- [ ] ⚠️ Carried over: remove AnyDesk / laptop passwords from `OPS System/apple-holidays/CLAUDE.md` and change them; rotate the Gemini key.
