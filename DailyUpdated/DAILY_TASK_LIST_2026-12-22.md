# Daily Task List — 22 December 2026 (Tuesday)

**Owner:** Sasindu Diluranga
**Date:** 22 December 2026
**Written:** 28 December 2026, after the day, generated automatically from git history (OPS `LIVE-1.0.0v`, Accounts `Master-Live`, n8n-project `AIUIUX-V2`, Aahaas Flow `AIImproved-V5`, Online Work `main`) and Claude Code session notes. Covers commits from 08:09 to 16:51.

| Project | Branch | Work on 22 Dec |
|---|---|---|
| Booking System / OPS | `LIVE-1.0.0v` | 6 commits · about +4,107 / −103 (includes 582 lines of daily report files) |
| Accounts System | `Master-Live` | 23 commits: 16 own + 3 merges, own work about +5,452 / −317 · Sewmini: 3 commits + 1 merge, about +332 / −66, reviewed / merged (includes PR #112) |
| AI Quotation / TE service (n8n-project) | `AIUIUX-V2` | 5 commits, all by Parinda · about +10,937 / −1,011 (8,053 lines are one JSON file) · no own commits |
| Online Work | `main` | No commits |
| Aahaas Flow, Online Work mobile, Admin Dashboard | — | No commits |

> **Status:** All the work below is committed. The TravelQuoteGPT hotel fixes and the customer's own flights (items 1 and 2) **went live the same day at about 17:00**, confirmed on 24 December. The other own work is not recorded as deployed. Testing was mostly syntax and type checks, plus read-only checks on live data. Most new screens have not been opened in a browser. **Waiting for a decision:** the QC1/QC2 rows on the OPS main dashboard (item 3) and whether Apple Payables ledger payments count in Real money (item 9).

## What was done

1. **OPS — TravelQuoteGPT amendments:** own-arrangement and company hotels now follow the confirmed version (17017).
2. **OPS — Customer's own flights** from TravelQuoteGPT now reach the booking (17019).
3. **OPS — QC1/QC2** on the Ops Board, reports and booking page now match the Trip Journey.
4. **OPS — Mail Box booking thread** and a split-screen agenda check with mail.
5. **Accounts — Payment-received mails:** reply in the booking's thread, with a recipient check before saving.
6. **Accounts — Mail thread pane** on the invoice, B2C order and P&L popups.
7. **Accounts — Request Payable sheets:** data columns are now editable.
8. **Accounts — Confirm Paids:** Delete button for super admins.
9. **Accounts — File Flow:** Real money panel.
10. **Accounts — Accounts Received:** Aahaas booking payments added.
11. **Accounts — Bank Settlements:** quick period buttons and a second ICICI statement layout.
12. **Accounts — Payable 1.1 Vietnam and 2.2VN:** date range export.
13. **Accounts — B2C report mails:** flight PNR tag.
14. **Accounts — Reviewed / merged** Sewmini's work, including PR #112.
15. **AI Quotation / TE service — Team commits** by Parinda, for information.

---

## 1. OPS — TravelQuoteGPT amendments: hotels (`6f2bc6d8`, `b7abefd2`)

First fix: 6 files · +529 / −41. Second fix: 6 files · +200 / −36

- [x] **Cause:** own-arrangement hotels were only ever created in OPS, never updated or removed. The automatic amendment sweep did not check them at all.
- [x] **First fix:** renamed stays are updated, stays switched to company-assigned are removed, and new own stays are added if that night has no hotel yet. This is live.
- [x] **Update Booking:** new "Own-arrangement hotels" section listing what will change, with a checkbox.
- [x] **QA re-test on 17017 (quotation AH520110, amended to order 17018):** still wrong. The live fix had correctly removed the Hanoi own row, but Sunrise Hanoi Hotel was missing and Hoang Sa Hotel still showed "Company Arranged".
- [x] **Second fix:** the sweep now adds new company hotels, switches company stays to own arrangement, and removes company hotels that were replaced.
- [x] **Not touched:** hotels typed or renamed by hand, company hotels still on the store order, bookings with accommodation locked, and unconfirmed drafts.
- [x] Changes are logged on the booking and raise the "amended" alert.
- [x] TravelQuoteGPT saved the amendment correctly, so no change was needed there.
- [x] The second fix went live the same day. 17017 now shows Hoang Sa as own arrangement and Sunrise as a company hotel.
- [ ] Agenda text that already names the old hotel is not regenerated. The TE team must check it from the alert.

## 2. OPS — Customer's own flights from TravelQuoteGPT (`598cfa62`)

5 files · +436 / −3

- [x] **What QA found (test booking 17019):** flight details added in TravelQuoteGPT were not shown in OPS. OPS had never read them.
- [x] **Fix:** OPS now reads them whether they are saved under the order or only under the quotation. It checks every 5 minutes, at import and on Update Booking.
- [x] **Details:** each flight is marked as the customer's own, with PNR, direction and passengers in its notes. Later edits and removals update the same row.
- [x] **Not touched:** flights typed by hand, flights booked through the store, and bookings with flights locked. Matching flights are not added twice.
- [x] Changes are logged in the Flights history and raise the "amended" alert, because flight times affect airport pickups.
- [x] Live the same day. 16992 now has VN 167 and VN 168, and 17019 has its test flight.

## 3. OPS — QC1/QC2 match the Trip Journey (`a3a02a8b`, `b8c05358`)

First round: 8 files · +103 / −5. Second round: 5 files · +50 / −14

- [x] **Cause:** the board and reports used the booking's stored status, which nobody moves to QC1/QC2 Pass any more. IS49775 showed "Pending" on the Ops Board but "Pass" on the booking page.
- [x] **Ops Board:** columns, quality-round tiles, drill-down and CSV/Excel export now use the journey.
- [x] **Daily and weekly reports:** the board table, readiness section and daily Excel are corrected.
- [x] **Booking page:** the Operation Checklist now agrees with the Trip Journey.
- [x] **Column popup:** now splits into QC1 + QC2 passed, QC1 only, QC2 only and No QC yet.
- [x] **Left on stored status on purpose:** status buttons, automatic QC messages and feedback checks, because changing them would change what is sent to guests.
- [ ] Decide on the main dashboard's QC1/QC2 Pass rows, which will mostly show 0: remove them or point them at the Trip Journey board.
- [ ] Pages not opened to check. Not deployed.

## 4. OPS — Mail Box booking thread and agenda check (`81944a56`)

12 files · +2,789 / −4 (includes the 21 December report files)

- [x] **New Booking thread tab:** timeline of revisions, the original email, a check against OPS (dates, passengers, flights, hotels) and everything already sent.
- [x] **Reply in thread:** To and Cc are filled from the thread, and no-reply and system addresses are left out.
- [x] **One-click content:** agenda table, booking details, agenda PDF or booking PDF, plus quick starter messages.
- [x] **Signature:** the logged-in user's name is always added, and replies come back to that user's email.
- [x] **Agenda check with mail:** the agenda stays editable on the left with the mail thread on the right. Each day is compared, and missing days, airport transfers, leisure days and flights are flagged.
- [x] Mail reading was checked against two real emails (VN44151 and IS49795).
- [ ] The ERP invoice mailbox setting must be added on the OPS server. Without it, replies go out as "RE:" but are not threaded.
- [ ] Not deployed.

## 5. Accounts — Payment-received mails (`2166148`, `0593724`, `2a7d41a`)

`2166148` also covers parts of items 11 and 13: 15 files · +1,222 / −21. `0593724`: 1 file · +12. `2a7d41a`: 8 files · +449 / −50

- [x] **Finding:** since 1 December, 1,944 of 2,719 invoices came from mailbox emails, but only one sender was outside the company. The agent's saved addresses therefore stay the main To.
- [x] **Pay popup, step 5:** shows the thread and the To and Cc addresses, which staff can edit before saving.
- [x] **Checks:** a bad address, or Send ticked with no To, stops the save before any money is recorded.
- [x] **Settings:** thread reply on/off, who from the thread is included, internal domains and a never-mail list.
- [x] **B2C (AHS-) invoices:** now find their mail thread in the n8n project's data and reply in it, the same way as B2B.
- [x] Dry runs on read-only data gave the expected result. Nothing was sent.
- [ ] The new database migration for the thread fields is not applied. The code works without it.
- [ ] Sending, and reading the thread from the mailbox, are not tested. One real test payment is needed on the server.
- [ ] No agent has email addresses saved yet, and the feature is still switched off on live.
- [ ] Bulk payment mails do not reply in a thread. Not deployed.

## 6. Accounts — Mail thread pane (`1519c5f`, `0472e2d`, `d46ff6f`, `f8549ad`, `b3e753d`)

Five commits · +1,030 / −162

- [x] **Invoice popup:** a pane on the right shows every email behind the booking's revisions, plus payment mails already sent. It stays hidden if there is no thread.
- [x] **Rebuilt as a conversation view:** one card per email, newest first, with a timeline strip and "Open all". The invoice card and thread are the same size.
- [x] **Scroll fixed:** the mouse wheel now works over the emails. Scripts, forms and unsafe links are removed first. Checked in headless Chrome with a test copy.
- [x] **B2C order popup:** shows the partner conversation and B2C invoice mails already sent. Matches by guest name are tagged "possible".
- [x] **P&L page:** now shows the booking's P&L mails instead of tour confirmations, with revisions labelled R1, R2 and so on.
- [x] The first version was checked read-only on VN43613 (6 emails) and IS49615 (2 emails).
- [ ] The P&L page version has not been opened in the app. No deploy is recorded for the pane.

## 7. Accounts — Editable Request Payable sheets (`07a9b06`, `feab071`)

`07a9b06`: 6 files · +480 / −38 (also includes OneDrive trip field changes that the commit message does not describe). `feab071`: 4 files · +130 / −4

- [x] **Payable 1.1, 1.3 and 2.2VN:** the data columns can be edited, not just Request amount and Remark. Paste and fill down work.
- [x] **Payable 1.0:** board details and money columns can be edited, plus the optional hidden columns.
- [x] **On Send:** edited values go into the request, the mail and the Excel. The original board value is kept beside each change.
- [x] **Still locked on purpose:** P&L approval, and on the 1.1, 1.3 and 2.2VN sheets also Check and Invoice paid.
- [ ] Aahaas Payables does not support these edits yet.
- [ ] Not tested in a browser or with a real request. Not deployed.

## 8. Accounts — Delete on Confirm Paids (`2d378fc`)

5 files · +102 / −2

- [x] **Delete button:** shows only for super admins in Edit mode, with a confirmation and an optional reason. The server also checks the role.
- [x] **Soft delete:** lines are marked cancelled and stay in their request. Paid lines cannot be deleted.
- [x] The request timeline, totals and company expense ledger are updated. No email is sent.
- [ ] There is no Restore button. A mistake must be corrected by hand.
- [ ] Not tried in a browser. Not deployed.

## 9. Accounts — File Flow Real money panel (`2b84112`)

2 files · +271

- [x] **Real profit:** live invoice value minus supplier payments confirmed paid, with the margin and P&L plan against real.
- [x] **To pay:** approved but unpaid lines are shown separately and do not change the real profit.
- [x] **Other currencies:** converted only with the rate saved on the line. Otherwise the line is marked "Not counted".
- [x] The calculation passed a test with sample figures.
- [ ] Decide whether Apple Payables ledger payments should count. Without them, some Sri Lanka files may show a higher profit than they really have.
- [ ] Not viewed in a browser. Not deployed.

## 10. Accounts — Aahaas payments in Accounts Received (`ff4b695`)

5 files · +1,145 / −21

- [x] **New Aahaas source:** has its own tab and card, and is included in the All list, the grouped views and the CSV export.
- [x] **22 November to 22 December:** 69 payments, LKR 11,568,524.51 (40 card and 29 bank transfers). Agent figures are unchanged.
- [x] **Ledger check:** 52 are banked, 1 is part banked and 16 (LKR 2.60M) have no AHS invoice yet.
- [x] **Proof of payment only:** counts card receipts, transfer slips and Aahaas Pay debits. The order's paid amount is not used alone, because abandoned checkouts also look paid.
- [x] Tested against live data through the read-only replica.
- [ ] Orders 16580, 16499 and 16415 look like tests. They are counted, with a warning, until accounts add them to the Test Bookings register.
- [ ] The scheduled received-payments email does not include Aahaas.
- [ ] Not deployed.

## 11. Accounts — Bank Settlements (`2166148`, `b954182`)

ICICI fix: 2 files · +94

- [x] **Period dropdown:** Today, Yesterday, This week, Last week, This month, Last month and Custom range. The export follows the chosen period.
- [x] **ICICI upload:** the file for 17–31 October found 0 transactions because the date format was not recognised. Dates like 17/Oct/2026 now work.
- [x] **Second ICICI layout:** statements with separate Withdrawal and Deposit columns are now supported.
- [x] **Result on the actual file:** 213 lines read, the running balance matches on every line, and 118 lines have a payment reference.
- [ ] The dropdown has not been checked in a browser.
- [ ] Not recorded as deployed. This file will keep failing on the upload screen until it is.

## 12. Accounts — Vietnam payable exports by date range (`d4baa9b`)

7 files · +392 / −17

- [x] **Payable 1.1 Vietnam and 2.2VN:** the export now offers "Selected payment window" or "Date range", like Sri Lanka, with quick period buttons.
- [x] **Limits:** 31 days on 1.1 and 62 days on 2.2VN.
- [x] **No extra AI cost:** a range export on 1.1 skips the paid automatic AI splits.
- [ ] Neither page has been opened in a browser. Not deployed.

## 13. Accounts — Flight PNR on B2C report mails (`84f0867`, `2166148`)

P&L mail: 3 files · +125 / −2

- [x] **B2C P&L report:** a PNR tag shows under the order number on orders with a flight, in both the daily and weekly mail.
- [x] **B2C invoice report:** the same tag shows under the invoice number.
- [x] The airline's own reference shows only when it is different. Reports already sent or saved stay as they were.
- [x] If the PNR lookup fails, the P&L report still sends without tags.
- [ ] No full email has been previewed or sent as a test. Not deployed.

## 14. Accounts — Reviewed / merged: Sewmini (`79afde2`, `46214c9`)

- [x] **PR #112 (`aed5b4f`, `9f6fda7`), +148 / −15:** mail thread for IS numbers on Approvals, plus an approved-date filter and better grouping on Confirm Paids.
- [x] **P&L mail thread (`9c0a3bb`), +184 / −51:** mail thread pane in the Detailed P&L view and booking popups.

## 15. AI Quotation / TE service — Team commits by Parinda, for information (`c28e3eb9`, `70c54acc`, `6b3a52c4`, `2201108a`, `9459b5f0`)

Not the owner's own work. No review by the owner is recorded for these.

- [x] **Tap-to-choose options:** a WhatsApp option picker, with checks for Messenger, Instagram, email and Suggest mode.
- [x] **Hotel Desk:** room mix changes with a new check.
- [x] **Marketing inbox:** contact details and package send changes, plus a wording fix in the contact message.
- [x] **Other updates:** WhatsApp agent, visa and quote settings changes, and a rebuilt admin page.

## Still to do

- [ ] **OPS:** confirm QC1/QC2 and the Mail Box booking thread are live.
- [ ] **Deploy Accounts:** today's own work (items 5 to 13).
- [ ] **OPS server:** add the ERP invoice mailbox setting so replies are threaded.
- [ ] **Payment-received mails:** apply the migration, add agent email addresses, and run one real test payment before switching the feature on.
- [ ] **Browser checks:** Ops Board and booking page QC, Request Payable sheets, Confirm Paids Delete, Real money panel, Bank Settlements periods, Vietnam exports and the P&L mail pane.
- [ ] **B2C report mails:** preview one full email with the PNR tag.
- [ ] **Accounts team:** review the 16 Aahaas payments with no AHS invoice, and the three orders that look like tests.
- [ ] **Decisions:** the dashboard QC1/QC2 rows, and whether Apple Payables ledger payments count in Real money.
- [ ] **Optional, if wanted:** Restore button on Confirm Paids, editing on Aahaas Payables, and a day/week/month summary on Bank Settlements.
