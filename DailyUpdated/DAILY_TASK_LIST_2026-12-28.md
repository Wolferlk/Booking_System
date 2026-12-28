# Daily Task List — 28 December 2026 (Monday)

**Owner:** Sasindu Diluranga
**Date:** 28 December 2026
**Written:** 28 December 2026, about 17:45, generated automatically from git history (OPS `LIVE-1.0.0v`, Accounts `Master-Live`, n8n-project `AIUIUX-V2`, Aahaas Flow `AIImproved-V5`, Online Work `main`) and Claude Code session notes. Covers commits from 08:33 to 17:29.

| Project | Branch | Work on 28 Dec |
|---|---|---|
| Booking System / OPS | `LIVE-1.0.0v` | 2 commits · about +770 / −90 · pushed (level with origin) |
| Accounts System | `Master-Live` | 4 own commits + 2 merges · own work about +8,181 / −252 · pushed (level with origin) · PR #116 (Sewmini, 4 commits + 1 merge, +548 / −138) reviewed / merged |
| AI Quotation / TE service (n8n-project) | `AIUIUX-V2` | No commits |
| Online Work | `main` | 3 commits · about +1,706 / −109 · pushed (level with origin) |
| Aahaas Flow, Online Work mobile, Admin Dashboard | — | No commits |

> **Status:** Everything listed here is committed and pushed. **Nothing from today is recorded as deployed**, so QA and staff may still see the old behaviour. Where testing is recorded, it was mostly type checks, scripted checks and sample data, not live data. Three new Accounts database migrations are recorded as not run. **Urgent:** booking 16767 arrives tomorrow (29 December) and still shows the old lead name (item 1). The New Year countdown must be deployed before 31 December (item 9).

## What was done

1. **OPS — Lead passenger name** now follows a B2C amendment (16767).
2. **OPS — Ticket package** chosen in TravelQuoteGPT now shows on tickets and itineraries (16740).
3. **OPS — Daily report:** D-7 reconfirmed figure matched to the Ops Board.
4. **OPS — B2C Detailed P&L:** download as PDF and Excel.
5. **Accounts — Driver Advance:** exact "Pay advance" amounts, and Request Payable now works.
6. **Accounts — Supplier vouchers:** new API and Proforma - Supplier Invoices page.
7. **Accounts — Cheque photo capture and WhatsApp Chat.**
8. **Accounts — Reviewed / merged** PR #116, cheque upload (Sewmini).
9. **Online Work — New Year 2027 theme** on the workplace page.
10. **Online Work — Connect API:** limit a key to one employee.
11. **Online Work — Automatic daily filing** setup.

---

## 1. OPS — Lead passenger name after an amendment (`02045e18`)

This commit also covers items 2 and 3. In total: 24 files · +410 / −50

- [x] **What happened on 16767:** the amendment changed the lead passenger from Agarwal to Gupta (order 17111), but OPS kept the old name because it looked like a staff edit.
- [x] **Fix:** OPS now replaces the name if it is still the one given by an earlier version of the order.
- [x] **Names typed in OPS are kept.** Update Booking shows a warning if the store's new name is different.
- [x] **Safety rule:** only a name confirmed in TravelQuoteGPT can replace a real name.
- [x] **Update Booking** shows the change, with a reminder to check tickets and vouchers already printed.
- [x] All 10 new lead name checks and the 29 existing package checks passed.
- [ ] **16767 still shows "Agarwal".** Confirm "Gupta" with the agent, change the name with Edit in OPS, then check the agenda, tickets and vouchers.
- [ ] If the fix is deployed first, press Update Booking on 16767. Its amendment is already marked as applied, so it will not update by itself.
- [ ] Not tried in the browser, and no real Update Booking was run. Not deployed.

## 2. OPS — Ticket package from TravelQuoteGPT (`02045e18`)

- [x] **What was wrong:** the chosen package (Premium, Non Peak, Indian dinner) was saved correctly in the store, but OPS never read it. Example: order 16740, Ice Cream Museum on 1 January 2027, is a Premium ticket but OPS showed only the product name.
- [x] **Fix:** the package now appears in ticket notes and itinerary descriptions, and as a violet chip on ticket screens.
- [x] **Bulk Issue Desk:** groups are split by package. Before, Premium and normal tickets could be bought as one option.
- [x] **Package-only amendments:** the cost updates on an untouched ticket. A ticket already worked on is only flagged.
- [ ] Existing bookings need Update Booking or Create Tickets after deploy. They do not update by themselves.
- [ ] Not deployed.

## 3. OPS — Daily report D-7 figure (`02045e18`)

- [x] **Why the figures differed:** the mail showed 16/72 and the Ops Board showed 32/58. The mail counted every country (Vietnam 58, Sri Lanka 12, Singapore 1, Malaysia 1), while the board was set to Vietnam only. The board also counts partly done bookings, and the mail did not.
- [x] **Fix:** the report headline now counts completed plus partly done, the same as the board.
- [x] **Per country:** the report now prints one line for each country.
- [ ] Not deployed.

## 4. OPS — B2C Detailed P&L download (`ff839bf6`)

2 files · +360 / −40

- [x] **Download P&L button** on the B2C Detailed P&L.
- [x] **PDF** in the currency shown on screen.
- [x] **Excel** with one tab per currency.
- [x] The type check shows no errors in the changed files. The 15 remaining errors were there before, are in other parts of OPS, and do not block a deploy.
- [x] Tested in a browser with sample data only.
- [ ] Ready to deploy, not deployed.

## 5. Accounts — Driver Advance: exact amounts and Request Payable (`a447fe2`)

12 files · +751 / −49

- [x] **Cause of the wrong amounts:** the system changed LKR to USD and back to LKR, which added or lost a few rupees.
- [x] **Fix:** the blue "Pay advance" button now matches the Excel. The "Advance still to release" total, payment window and saved payment use the same amount.

| Booking | Button before (LKR) | Button now (LKR) |
|---|---|---|
| IS 49000 | 25,001.05 | 25,000.00 |
| IS 49029 | 90,000.08 | 90,000.00 |
| IS 49433 | 33,999.15 | 34,000.00 |
| IS 49794 | 33,999.15 | 34,000.00 |
| IS 49813 | 49,998.75 | 50,000.00 |

- [x] **Request Payable** now accepts Driver Advance, using the same columns as the Excel. The five bookings come to LKR 199,000 Process and LKR 34,000 Hold.
- [x] **Email and its Excel** show a Process table and a Hold table, each with its total.
- [x] **Confirm Paid** records the advance on the board. Bookings on Hold cannot be paid until released.
- [x] **No double request:** the same advance cannot be requested twice, and a ticket already inside an advance cannot be requested separately.
- [x] **Part-paid advances:** the Excel now shows only what is left.
- [x] **No driver yet:** the booking can still be requested and shows "Driver not allocated".
- [x] Tested with sample data in a temporary local database.
- [ ] After deploy, check one real booking from request to paid before the team uses it.
- [ ] Not deployed. No new migration is needed if Payable Requests already works on the server.

## 6. Accounts — Supplier vouchers API and page (`8212fdc`)

23 files · +2,567 / −3

- [x] **New API** for Aahaas to send supplier confirmations and invoices to Accounts without email.
- [x] **New page, "Proforma - Supplier Invoices":** separate from the older Proforma Invoices page.
- [x] **Separate test and live keys** on the same address.
- [x] **Documents:** a guide for Aahaas, a Postman collection and server setup steps.
- [x] Tested on a temporary local database only.
- [ ] Not tested on MySQL or S3.
- [ ] Before use: run the migration (4 new tables), raise the PHP upload limit to 25M, create both keys, and give the two page permissions.
- [ ] "Mark as paid" is a record only and is not linked to Aahaas Payables, so the same order could be paid in both places.
- [ ] Ask Aahaas whether the voucher number stays the same when the version goes up. If it changes, a duplicate record is created.
- [ ] Not deployed.

## 7. Accounts — Cheque photo capture and WhatsApp Chat (`be70fd4`, `4db0f98`)

Photo capture: 18 files · +3,674 / −13. WhatsApp: 20 files · +1,189 / −187

- [x] **Cheque photos by phone:** staff open a link from WhatsApp or a QR code. The link lasts 30 minutes, allows up to 10 photos and can only add photos.
- [x] **Direct WhatsApp sending:** Accounts now sends straight to Meta, with no OPS code needed. The first version went through OPS and was removed.
- [x] **New WhatsApp Chat page** with search, new chat and message history.
- [x] **"Cheque ready to collect" message:** built to send when the cheque is ready for release, not at hand-over.
- [x] **Chat history limit:** full history shows only for drivers. Other numbers show only messages sent from Accounts and later replies.
- [ ] Before use: add the WhatsApp settings on the server, run the 2 migrations and get the Meta message templates approved.
- [ ] Messages sent from Accounts do not show in the OPS inbox.
- [ ] Not deployed.

## 8. Accounts — Reviewed / merged PR #116, cheque upload (Sewmini) (`f592e64`, `2500f41`)

19 files · +548 / −138. Sewmini's work, merged at 14:58.

- [x] **Last-minute bookings in Payable 1.1** (`7ebfaaa`, `d379b55`): a dedicated button replaces the D-window. The same change appears in two commits.
- [x] **Destination filter** (`71ee6f9`): work on the data mismatch between Aahaas Invoices and Aahaas B2C PNL.
- [x] **Cheque release** (`f946d4b`): "verify" is now "mark ready for release", release codes also go by WhatsApp alongside email, and the old OTP verification route is removed.
- [ ] No test or deploy is recorded for this work.

## 9. Online Work — New Year 2027 theme (`0979bf4`)

8 files · +736 / −10

- [x] **Until 31 December:** a boarding pass from 2026 to 2027 with a live countdown, and a gold 2026 sign.
- [x] **At midnight:** a full-screen 10-to-1 count, then fireworks. It clears after about 10 seconds, never blocks clicks, and follows each person's own computer clock.
- [x] **1–31 January:** a Happy New Year greeting, an "Arrived 2027" stamp, a day counter and a rotating daily wish. Staff can light a firework or turn fireworks off.
- [x] **From 1 February** the page returns to normal by itself.
- [x] **Preview links** for the midnight show and the January theme affect only the person who opens them.
- [x] Checked with sample data in light and dark mode, on desktop and phone sizes, and on the 31 January and 1 February dates. The type check passes.
- [ ] Full production build not run, and not opened in the real app.
- [ ] **Deploy before 31 December** so staff see the countdown.

## 10. Online Work — Connect API employee limit (`be1d909`)

13 files · +227 / −99

- [x] **API keys can be limited to one employee**, with a new field in the Connect API settings.
- [x] **New error** for calls that break the employee limit.
- [x] **Documents updated:** API guide, OpenAPI file, Postman collection and admin guide.
- [ ] No test or deploy is recorded.

## 11. Online Work — Automatic daily filing (`4d61baa`)

11 files · +743

- [x] **New setup package** that files the daily report to Online Work on a schedule.
- [x] **Simple files to run:** install, change the key, try it without saving, and uninstall.
- [x] **Uninstall** removes the scheduled tasks and the saved key.
- [x] **Guides:** a README, an admin guide and an example report.
- [ ] No test result is recorded.

---

## Still to do

**Urgent**

- [ ] **16767 (arrives 29 December):** confirm "Gupta" with the agent, correct the name in OPS, and check the agenda, tickets and vouchers.
- [ ] **Online Work:** deploy the New Year theme before 31 December.

**OPS**

- [ ] Deploy the lead name, ticket package, daily report and P&L download changes.
- [ ] After deploy, use Update Booking or Create Tickets on existing bookings that need the package shown, such as 16740 (1 January 2027).
- [ ] Try the lead name change with a real Update Booking.

**Accounts System**

- [ ] Deploy today's work and run the 3 new migrations (supplier vouchers, cheque messaging, WhatsApp messages).
- [ ] Driver Advance: check one real booking from request to paid.
- [ ] Supplier vouchers: raise the upload limit, create the keys, give page permissions, and test on MySQL and S3.
- [ ] Supplier vouchers: get Aahaas's answer on voucher numbers, and watch for the same order being paid in both places.
- [ ] WhatsApp: add the server settings and get the Meta templates approved.

**Online Work**

- [ ] Run a full production build and open the New Year theme in the real app.
