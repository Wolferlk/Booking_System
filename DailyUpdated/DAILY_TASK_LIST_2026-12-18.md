# Daily Task List — 18 December 2026 (Friday)

**Owner:** Sasindu Diluranga
**Date:** 18 December 2026
**Written:** 18 December 2026, about 17:45, generated automatically from git history (OPS `LIVE-1.0.0v`, Accounts `Master-Live`, n8n-project `AIUIUX-V2`, Online Work `main`) and Claude Code session notes. Covers commits from 09:55 to 15:39.

| Project | Branch | Work on 18 Dec |
|---|---|---|
| Booking System / OPS | `LIVE-1.0.0v` | 6 commits · about +3,850 / −180 (about 510 of those lines are earlier daily reports) · auto-committed · **6 files uncommitted** |
| Accounts System | `Master-Live` | 4 own commits + 3 merges · own work about +1,130 / −90 · pushed · PR #101 and #102 (Sewmini) reviewed / merged |
| AI Quotation / TE service (n8n-project) | `AIUIUX-V2` | No commits · 3 live call-number corrections (item 12, approved) |
| Online Work | `main` | No commits · daily filing automation built (item 20) |
| Aahaas Flow, Online Work mobile, Admin Dashboard | — | No commits |

> **Status:** **Nothing from today is deployed.** The OPS and Accounts work is committed but not deployed and not browser-tested. The checks were type-check / lint, PHP syntax checks, offline replays and read-only queries on live data. The auto-commit job picked up the OPS changes. Accounts `Master-Live` is level with origin. There were two live data changes today, both approved: the call numbers on 3 AI-call rows (item 12), and the GAT vendor removal, which the user ran (item 13). The 17 Dec OPS deploy is confirmed working (item 8).

## What was done

1. **OPS — Complaints board:** a separate Guest requests section, and complaints pending from earlier days now show on Today.
2. **OPS — Automatic agenda sends attach the agenda page's own PDF** (VN42219).
3. **OPS — Ops Board:** the Flight Only tag, drill-down counts that match the tiles, and Call Requests without flight bookings.
4. **OPS — B2C `shared_ride` flag now gives SIC Transfer** in generated agendas.
5. **OPS — VN44063:** unsold transfers in own-arrangement hotels (follow-up fix).
6. **OPS — Reconfirmation:** Allow now rings even after the normal call time has passed.
7. **OPS — Header:** the last-minute and D-7 amendment icons are merged into one panel.
8. **OPS — "Amended after agenda confirm" alerts** now show on every dashboard page, plus a live check.
9. **OPS — "Own Arrangement" listed twice** in the agenda Service Type dropdown.
10. **OPS — Booking Source column and badge** (New AI System, Old Apple System, Aahaas channel).
11. **OPS — Flight link with two flights from the same airport** (16864).
12. **OPS + AI call server — call numbers without a country code** (3 live rows corrected).
13. **OPS — GAT vendor removed from 68 upcoming VN movements** (run by the user).
14. **OPS — Read-only checks:** amendment mail bounces, the AS cancel sync, No-SIC marks, and guest free-day plans.
15. **OPS — Earlier daily reports and the B2C destination AI fix committed.**
16. **Accounts — Vietnam payable routing:** hotels go to 1.1, everything else to 2.2VN, and 1.0 / 1.3 are retired for VN.
17. **Accounts — VND Paid column** on the Payable Request screens.
18. **Accounts — Invoice travel start date wrong** (VN42854): parser fixed.
19. **Accounts — P&L and invoice parity follow-up.**
20. **Online Work — Daily filing automation** (this report).
21. **Accounts — Reviewed / merged** PR #101 and #102 (Sewmini).

---

## 1. OPS — Complaints board (`53250056`, `6fe6ebe7`)

**Guest requests section** (`53250056`)
- [x] **Found:** most WhatsApp items on the board are requests ("Can u send driver number", "Hotel change request"), but the AI could only answer complaint yes or no. About 330 unresolved WhatsApp items are on the board.
- [x] **AI:** it now answers complaint, request or nothing. A message that reports a problem and asks for a fix still counts as a complaint.
- [x] **Board:** a **Complaints (N) | Guest requests (M)** switch. Requests have their own columns: New requests, In progress, Done.
- [x] **Alerts and reports:** requests send no instant alert and are left out of the 6 AM digest and the daily report's complaint numbers.
- [x] **Corrections:** each item has "Move to Guest requests / Move to Complaints". Managers get "Sort existing WhatsApp items": the AI lists the likely requests, and nothing moves until someone confirms and presses Move.
- [ ] **Needs approval:** add the `kind` column to `ops_complaints` on the live OPS database. The column add is instant, changes no rows and is saved as `prisma/sql/2026-12-18-ops-complaints-kind.sql`. Until it is applied, the page works as today and the switch is greyed out.
- [ ] Not tried in a browser. The new AI wording has not been tried on real messages.

**Pending from earlier days** (`6fe6ebe7`, 3 files · +97 / −19)
- [x] Today, and 7 / 30 day or custom ranges that end today, now also show unresolved complaints from earlier days. Each carries an orange "Pending since …" tag.
- [x] A new **All** chip shows every complaint. A bar reads "N pending from earlier days" with an **All pending →** button. The top summary still counts only the picked dates.
- [x] **Live, read-only:** 21 complaints were raised today. 482 are still pending from earlier days, going back to 4 Dec. 479 of them have never been acknowledged. The old banner stopped counting at 100.
- [ ] ⚠️ This looks like a team process problem. Offered a "Resolve selected" bulk button; waiting for a decision.

## 2. OPS — Agenda sends attach the page PDF (`53250056`)

- [x] **VN42219 (live, read-only):**
  - On 12 Dec the Reconfirmation desk sent the final agenda with a PDF, and the guest read it. OPS saved only the text, so OPS showed "message only".
  - On 16 Dec the D-3 release sent and stored the PDF.
  - Both sends used the server-made PDF, which looks different from the agenda page's document.
- [x] **Why the browser makes the PDF:** the server (arm64) can't render the agenda page itself. So the browser now draws "Download with all details" in the background when staff open, save or confirm the agenda. The copy is tied to the booking's current data and is redrawn when that data changes.
- [x] **Sending:** the D-3 release and the Reconfirmation desk attach that copy. If no up-to-date copy exists, they send the server PDF, now always with all details. Each send records which one went out.
- [x] **Chat log:** the desk's WhatsApp messages now keep the PDF in the OPS chat.
- [x] **Agenda page:** a new "Guest PDF" line with View and Redraw buttons.
- [ ] ⚠️ **Behaviour change to confirm:** the D-3 release now sends driver details for every country, not only Vietnam. Setting Drivers to **None** still sends the version without drivers.
- [ ] VN42219 arrives 19 Dec. After the deploy, use Send now on its guest delivery card.

## 3. OPS — Ops Board (`53250056`, `12323f39`)

- [x] **Flight Only tag:**
  - The tag only showed for the manual mark. Detected B2C flight-only store orders (for example 16555, 16771, 16898, 16779) had none.
  - The main table, header count and Excel "Booking Type" now cover both kinds. The tooltip says which kind it is.
  - The drill-down showed Flight Only bookings as "Hotel Only"; fixed.
- [x] **Drill-down vs tile (QA):** the tile showed 9 pending but the expanded list showed 144.
  - The drill-down now uses the board's own filters and leaves out cancelled bookings. A "Show everything" toggle brings back the old view.
  - Added "Why they are pending" reasons, an agent filter, and a CSV column.
- [x] **Call Requests:** flight bookings, Hotel Only and Flight Only files are no longer listed or counted, so the tour total matches.
- [x] **Sending:** call requests are no longer sent to any flight booking (B2B mark, Flight Only mark or B2C flight order). The only exception is the booking page's "Start now".

## 4. OPS — B2C `shared_ride` gives SIC Transfer (`12323f39`)

- [x] OPS now reads the n8n `shared_ride` flag. A movement from a flagged line becomes SIC Transfer with the 30-minute pickup window. This includes a first or last airport transfer.
- [x] Rows that say private, existing SIC rows, and flight or hotel rows are left as they are.
- [x] **Live:** 288 flagged lines, only 3 on confirmed orders (16861, 16865, 16901). Only the part that finds flagged lines was tested. A full generation needs the live store and the AI.
- [ ] Possible false positive: "Transfer from the SIC pickup point (1 way)" lines are flagged as shared. Existing agendas change only when regenerated.

## 5. OPS — VN44063 own-arrangement transfers (`12323f39`)

- [x] **Found:** the safety check only knew lines like "Hotel to Airport". The one sold run reads "Drop off to Da Nang International Airport", so the check turned the rule off. The HAN arrival and Hanoi→Da Nang stayed Private Transfer.
- [x] "Pick up from … Airport" and "Drop off to … Airport" lines now count as named transfers.
- [x] Replay on 1,178 own-hotel VN charts: 0 rows changed.
- [ ] VN44063's saved chart still shows the old rows: regenerate it after the deploy.

## 6. OPS — Reconfirmation: Allow rings late (`12323f39`)

- [x] When a guest taps Allow (within 60 min), the call now rings even past the call window, the last-call-day cutoff or the try cap. This includes the arrival day. An older Allow waits for the normal window.
- [x] A desk case waiting for YES goes back to waiting instead of re-sending the final agenda.

## 7. OPS — One header panel for late files (`12323f39`)

- [x] The ⚡ last-minute and pen D-7 icons are now one panel. It has All / Last minute / Amendments tabs and Outstanding / Taken / Landed-or-over filters. The badge turns red if any last-minute file is open.
- [ ] The two old panel files are left in the repo, unused.

## 8. OPS — Amended-after-confirm alerts on every page (`43cdffab`)

6 files · +110 / −12

- [x] The pop-up and side cards now show on every OPS dashboard page, not only on Agenda Confirmation. "Remind me later" hides them for 15 minutes on every page.
- [x] Open and Acknowledge work from any page for TE and admin users.
- [x] **Live check, read-only:** working since the 17 Dec deploy. 9 amendments 16–18 Dec (IS48669, IS49733, IS49636, VN40791, VN43643, VN42838, VN44002, VN43427, VN44023).

## 9. OPS — "Own Arrangement" listed twice (`43cdffab`)

- [x] **Cause:** someone saved a custom type, "Own Arrangement or Booked with another vendo" (one letter short). It has been picked on 40 rows in 33 bookings, 17 of them upcoming.
- [x] Near-misses of built-in types are now matched to the real type on save, display and in the dropdown.
- [ ] ⚠️ **Needs approval:** an UPDATE of the 40 rows (backup taken). Until then, code that checks for Own Arrangement doesn't treat them as Own Arrangement.

## 10. OPS — Booking Source column and badge (`3fb90547`)

9 files · +660 / −6

- [x] All Bookings has a Source column, and the booking page has a badge.
  - **Apple bookings:** "New AI System" if the CNTL quote is in the n8n AI Quotation database, otherwise "Old Apple System".
  - **Aahaas bookings:** the channel, using the same rules as the ERP B2C report.
- [x] **Live matching, read-only (since 1 Nov):**

  | Country | New AI System |
  |---|---|
  | VN | 1,017 of 1,055 |
  | IS | 132 of 287 |
  | MY | 14 of 22 |
  | SG | 5 of 6 |

- [x] Badges load after the page renders, and nothing is written.
- [x] An accidental overwrite of `booking-origin.ts` was restored from git and never committed.
- [ ] B2C label counts on live are not checked (the query was blocked); rerun if wanted. Not opened in a browser.

## 11. OPS — Flight link with two flights from one airport (`3fb90547`)

- [x] **16864:** two SIN departures on 23 Dec, and both drop-offs showed AI 2108.
- [x] A drop-off now takes the first flight after its time, and a pickup takes the last flight landed by its time. Check on 16864: 08:00 → TR 644, 15:40 → AI 2108. Display only; no data change.

## 12. OPS + AI call server — call numbers without a country code (`53250056`)

- [x] **Approved live change:** the AI-call server's call number was set with the 91 code for VN19872, VN44003 and VN41880 (3 rows, verified, backup kept).
- [x] **Booking page panel:** Register / Edit now swap a number without a code for the booking's number with the same digits, or refuse it.
- [ ] VN43421 and 16613 need their numbers corrected in OPS.

## 13. OPS — GAT vendor removed (user-run, verified)

- [x] GAT was cleared from 68 upcoming VN movements (54 tours, 19–27 Dec). 66 had it typed in the driver name / phone fields and 2 in the tour vendor field. The 17 Dec search had missed the 66.
- [x] The user ran the script on live, and I verified the result read-only.

## 14. OPS — Read-only checks

- [x] **Amendment mail "not received" (QA):**
  - The mails are sent. But the venkadesh, rajesh.kanna and karthik.s mailboxes have bounced every OPS mail since 16 Dec ("recipient not found"). This is an IT / mailbox issue.
  - The `agenda_amended` alert type still has no To saved.
- [x] **AS cancel sync:** the CNTL match works on live. VN44060 was detected a minute after Apple's cancel, but it is held because its arrival (14 Dec) has passed. Use the Live Watch row button.
- [x] **No-SIC stays:** still no stay marked on live.
- [x] **Guest free-day plans:** the 12 Dec fix (`352a52b3`) has been live since 14 Dec.

## 15. OPS — Earlier reports and B2C destination fix committed (`f03b93cf`)

- [x] Daily task lists for 12, 14, 16 and 17 Dec were added. The B2C destination AI fix (17 Dec item 6) is now committed.
- [ ] 6 OPS files are uncommitted (B2C preview / map / sync / import, `b2c-db.ts`, `as-watch-cancel.ts`). The notes don't describe them yet.

## 16. Accounts — Vietnam payable routing (`89b05ba`)

18 files · +939 / −45

- [x] **2.2VN:** new Request Payable and Request selected buttons, using the same sheet, approvals, Confirm Paids and mail thread. Amounts are in VND.
  - Hotels, lines already marked Paid and removed tours are left off.
  - The server re-reads the checklist when a request is sent.
- [x] **1.1** is Hotel only. The other tabs are locked and link to 2.2VN.
- [x] **1.0 and 1.3:** retired for Vietnam. 1.0's VN tab shows two cards; 1.3 shows a retired card. Malaysia, Singapore and Sri Lanka are unchanged.
- [x] **Routing:** a "Vietnam payable map" strip on each board. Super admins can change the routing (setting `vn_payable_routing`), and the server enforces it.
- [ ] Not opened in a browser. No migration is needed.

## 17. Accounts — VND Paid column (`71cb3b9`)

3 files · +14

- [x] The Request Payable sheet and the Payable Requests / Approve / Confirm Paids pages show the VND amount typed on Payable 1.1, with totals. USD is never converted.
- [x] The amount is saved when the request is sent. Older requests show it blank. Only a PHP syntax check was run.

## 18. Accounts — Invoice travel start date (`4287c17`)

- [x] **VN42854:** the invoice showed 01 Dec instead of 28 Nov.
  - **Cause:** the spaced "2026-12 -4" departure wasn't read. The hotel-range fallback then replaced the arrival with the last hotel's check-in.
  - **Fix:** the departure is now parsed like the arrival, and the fallback only fills missing dates. Offline run on the real email: 28 Nov → 04 Dec.
- [x] Read-only scan: 43 stored rows (about 38 bookings) have the wrong start, for example VN43832, VN43718 and VN40522.
- [ ] ⚠️ **Needs approval:** fix the stored dates (VN42854 and the others), then regenerate each invoice PDF.

## 19. Accounts — P&L and invoice parity follow-up (`096a532`)

8 files · +154 / −44

- [x] New filters and reporting on the parity checks.
- [x] **Recheck:** the user deleted 4 invoices and imported 6 Apple System P&Ls. GST invoices (GLK… series) are not duplicates.

## 20. Online Work — Daily filing automation

- [x] **Script:** `DailyUpdated/auto/daily-filing.mjs`, run by the Windows task "Daily Filing (Sasindu)" at 17:45, Monday to Saturday.
- [x] **Flow:** it writes the daily task list and `uploadtext.md` from git and session notes, then files the day in Online Work through the Connect API.
- [x] **Safety:** private settings and the key stay outside the repo. It skips days with no commits, days already submitted, and leave or holidays.
- [ ] Filing is in "draft" mode until it is switched to "submitted".

## 21. Accounts — Reviewed / merged (Sewmini)

- [x] **PR #101:** CSV / Excel P&L uploads and the expense list full-screen toggle.
- [x] **PR #102:** Payable 1.0 renamed to "Apple Payables", B2C payable requests, and the expense modal auto-focus fix.

---

## Still to do

- [ ] **Deploy:** OPS (all of today's commits) and Accounts (16–18 Dec work).
- [ ] ⚠️ **VN42219 (arrives 19 Dec):** after the deploy, send the page PDF from its agenda page.
- [ ] ⚠️ **Approvals needed:**
  - The `ops_complaints.kind` column.
  - The UPDATE of the 40 Own Arrangement typo rows.
  - The ERP invoice date fix for 43 rows (including VN42854), then regenerate the PDFs.
- [ ] Confirm the D-3 release now sends driver details for every country.
- [ ] Decide on a "Resolve selected" button for the 482 pending complaints.
- [ ] Regenerate VN44063's agenda.
- [ ] Mail:
  - Ask IT about the three bouncing mailboxes.
  - Save a To list for the `agenda_amended` alert.
- [ ] Cancel VN44060 via the Live Watch row button.
- [ ] Correct the call numbers for VN43421 and 16613 in OPS.
- [ ] Commit or explain the 6 uncommitted OPS B2C / cancel-sync files.
- [ ] Rerun the B2C source label counts on live, if wanted.
- [ ] Accounts open items:
  - Create VN40346's P&L from OneDrive.
  - Fix the IS number for P&L 52665.
  - Fix the email dates (2302, 2303, 15554).
  - Handle the 8 invoices cancelled in the Apple System.
- [ ] Browser-test today's OPS and Accounts screens.
- [ ] Switch the daily filing from draft to submitted when ready.
