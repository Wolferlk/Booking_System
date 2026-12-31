# Daily Task List — 30 December 2026 (Wednesday)

**Owner:** Sasindu Diluranga
**Date:** 30 December 2026
**Written:** 30 December 2026, about 17:45, generated automatically from git history (OPS `LIVE-1.0.0v`, Accounts `Master-Live`, n8n-project `AIUIUX-V2`, Aahaas Flow `AIImproved-V5`, Online Work `main`) and Claude Code session notes. Covers commits from 09:09 to 17:33.

| Project | Branch | Work on 30 Dec |
|---|---|---|
| Booking System / OPS | `LIVE-1.0.0v` | 8 commits · about +3,246 / −324 (includes yesterday's report files, 526 lines) · pushed (level with origin) |
| Accounts System | `Master-Live` | 5 own commits + 3 merges · own work about +5,797 / −548 · pushed (level with origin) · PR #122 (Sewmini, 4 commits, about +1,968 / −40) reviewed / merged |
| AI Quotation / TE service (n8n-project) | `AIUIUX-V2` | No commits |
| Online Work | `main` | No commits |
| Aahaas Flow, Online Work mobile, Admin Dashboard | — | No commits |

> **Status:** Everything listed here is committed and pushed. **Only the OPS lead guest name fix (item 1) is recorded as live**, confirmed at the 17:05 check. Other OPS work pushed before it may have gone out in the same deploy, but the notes do not confirm that. No Accounts deploy is recorded. Testing was mostly scripted checks, local browser checks and read-only live data.
>
> **Urgent:** booking 13766 flies tomorrow, 31 December, so check that its flights show in OPS (item 2). Bookings 14881 (started today) and 14880 (ends today) had the wrong tour country when checked this morning (item 3).

## What was done

1. **OPS — Guest name changes** in the Apple System now reach OPS. Live.
2. **OPS — Missing B2C flights:** cause found and automatic fill built.
3. **OPS — Wrong tour country** on 10 B2C bookings: cause found and fix script built.
4. **OPS — "Customer Came From"** is now worked out from the flights.
5. **OPS — Vehicle and package details** on agenda and booking documents.
6. **OPS — Service Type dropdown** can be customised by admins.
7. **OPS — VN Driver Sync** auto-assign settings, plus Complaints board changes.
8. **OPS — "Show tests" switch** on the agenda amendment notice.
9. **OPS — Ops Board:** Hotel Only bookings count in Call Requests.
10. **OPS — Amended tag** for bookings changed under the same order number.
11. **Accounts — Cheques:** tours, driver details and driver registration.
12. **Accounts — Cheques:** release code and hand-over message by WhatsApp.
13. **Accounts — Flow accounts API**, with documentation and Postman collection.
14. **Accounts — Approve Payables** mail popup fixed.
15. **Accounts — Edit an invoice before download**, with Invoice Studio faults fixed.
16. **Accounts — Reviewed / merged** PR #122 (Sewmini).
17. **OPS + Accounts — Live checks** (read-only) on emails, alerts and supplier vouchers.

---

## 1. OPS — Guest name changes from the Apple System (`8e07ea6f`)

12 files · +365 / −51

- [x] **What was wrong (IS49378):** a guest name changed in the Apple System never reached OPS.
- [x] **Name came from Apple:** OPS now updates it automatically with the rest of the amendment.
- [x] **Name typed in OPS, or origin unknown:** the change waits on the booking page for someone to accept or keep. It also waits if the old guest's passport is on file or the new name is already on the passenger list.
- [x] Special notes move with the new name. The "Aahaas Enquiry" placeholder never replaces a real name.
- [x] All 13 scripted checks passed on a made-up booking.
- [x] **Live:** the 17:05 check renamed IS49378, VN44260, VN44197 and VN43557.
- [ ] VN44001 is due at the 31 December 04:30 check.
- [ ] VN44093, VN44226 and VN44305: open each one and press **Fetch Data from API**.
- [ ] IS49378's total change (422.68 to 8,931.99) waits for someone to approve it.

## 2. OPS — Missing flights on B2C bookings (`a83139d0`)

7 files · +900 / −30, including yesterday's report files

- [x] **What was wrong (13766):** OPS started copying store flights on 10 November, but this booking was imported on 28 October and was never revisited. 55 upcoming or in-progress B2C bookings had the same problem.
- [x] **Verteil orders** were read wrongly: a fake "TBA" flight per journey, broken notes and no PNR. The reader is fixed.
- [x] **Automatic fill:** the 5-minute check adds missing flights, 20 bookings at a time. It only touches bookings with no flights and skips locked ones.
- [x] The new reader gave proper flights and a PNR for all 55 bookings, using real store data.

Flights that 13766 should show:

| Flight | From | To |
|---|---|---|
| GF 4 | MAN, 31 Dec 10:10 | BAH, 31 Dec 20:00 |
| GF 144 | BAH, 31 Dec 23:45 | CMB, 1 Jan 09:45 |
| GF 145 | CMB, 26 Jan 17:00 | BAH, 26 Jan 22:15 |
| GF 5 | BAH, 27 Jan 02:10 | MAN, 27 Jan 06:35 |

- [ ] **Urgent:** check 13766 on live OPS. If the flights are missing, deploy or type them in by hand. The booking says arrival is 31 December, but the guest lands on 1 January.
- [ ] 13766 has 2 passengers in the store but 1 in OPS. After the deploy, press **Update Booking** and apply.
- [ ] The automatic fill was tested with fake data only. A live deploy is not recorded.
- [ ] **Old fake rows remain:** 119 "TBA" rows on 82 bookings, 34 of them upcoming or in progress. Removing them needs approval.

The commit message also describes hotel changes updating the agenda lines, but the files in this commit cover flights only.

## 3. OPS — B2C bookings with the wrong tour country (`78ec45f9`, `bfc83a2b`)

- [x] **Checked all 1,198 B2C bookings:** 10 are clearly wrong, all saved as Sri Lanka.

| Booking | Travel dates | Should be |
|---|---|---|
| 14881 | 30 Dec – 2 Jan (started today) | Malaysia |
| 14880 | 26 – 30 Dec (ends today) | Singapore |
| 15639 | 7 Nov 2026 – 31 Oct 2027 (looks like a test) | Singapore |
| 16297 | 21 – 24 Dec | Singapore |
| 14779 | 16 Dec | Singapore |
| 16228 | 11 Dec | Singapore |
| 16405 | 10 – 14 Dec | Vietnam |
| 16227 | 26 Nov | Singapore |
| 16128 | 24 – 27 Nov | Malaysia |
| 15862 | 21 – 25 Nov | Malaysia |

- [x] **Cause:** they were imported before the AI destination check was in use. The old rule took the country from the first product, and some hotels carried another product's country.
- [x] **Prevention:** all hotels, activities and flights now count, not just the first product.
- [x] **Fix script built:** `--scan` finds suspicious bookings and shows old → new without changing them. Saving is a separate step that writes a backup file first.
- [x] On this morning's data the scan picks 28 bookings to check, including all 10 above.
- [ ] **No booking is recorded as corrected yet.** For 14881 and 14880, open the booking, click **Detect destination** and accept the result if it is right.
- [ ] Existing agendas do not change, so check the agenda, team and driver on 14881 and 14880.
- [ ] Run the scan on the OPS server for the rest. The full script has not been run on real bookings.
- [ ] Someone should check 15699, 15797 and 15830 (starts today), which only have "Pondicherry Surf School".
- [ ] No country saved on 16400 and 16688 (look like Sri Lanka) and 16686 (looks like Vietnam).

## 4. OPS — "Customer Came From" country (`78ec45f9`)

- [x] **What was wrong (14881):** the card said Malaysia, but the guest is from Chennai. An old AI guess had been saved and kept.
- [x] **Fix:** the country is now worked out from the flights by rules, with AI only as a fallback. Old saved answers are ignored, so no data repair is needed.
- [ ] 52 checked bookings hold a flight dated 300 or more days away from the trip. The new rule copes with this, but the dates are not corrected.
- [ ] A live deploy is not recorded. After it, 14881 should show India.

## 5. OPS — Vehicle and package details on documents (`78ec45f9`, summary in `413e6a85`)

- [x] **Under each movement:** package, hours and number travelling. For example, 17176 on 8 February reads "Package: Limousine transfer · Runs 7:30 AM – 6:20 PM · 2 travelling".
- [x] **At the top:** the vehicle sold for the trip, for example "Van 9 seater".
- [x] **Where it shows:** agenda PDF and Word, Tour Confirmation, Full Details, the print pages, and the files sent by WhatsApp and email.
- [x] **No agenda yet:** booking documents list the packages in their own section.
- [x] **Left out on purpose, because guests read these:** staff remarks, product numbers, "chosen by hand", private transfer time windows, and the vehicle or package where quotation and store order disagree (17166, 17170).
- [x] The agenda PDF, Tour Confirmation PDF and agenda print page looked right.
- [ ] Word files were checked for text only. The booking print page was not opened.
- [ ] A live deploy is not recorded. After it, each saved agenda PDF is redrawn when someone next opens that agenda.

Package details exist only for Aahaas (B2C) bookings. Apple System bookings show the vehicle only.

## 6. OPS — Customise the Service Type dropdown (`bfc83a2b`)

- [x] **New "Service types" tab** behind the gear on the agenda page. Admins can add a type with a name, icon and colour, and see a preview.
- [x] **Locked:** the 12 built-in types and anything typed straight into an agenda line cannot be edited or removed.
- [x] **History:** every change shows who made it and when, with an Undo.
- [x] Renaming or removing a type does not change saved agendas. Duplicate names are refused.
- [x] The screens were tested with sample data, and the add, rename and remove rules separately.
- [ ] A real save to the database and the full agenda page were not tested. A live deploy is not recorded.

## 7. OPS — VN Driver Sync settings and Complaints board (`413e6a85`)

- [x] **What was wrong:** strong driver matches stayed in "To review". The new "Jan 2027" tab brought about 1,100 lines in one sweep, and the fixed limit of 400 writes ran out.
- [x] **New gear on the page:** auto-assign percentage (default 75), a switch for sure matches below that percentage, and the limit per sweep (now 2,000).
- [x] A line dated on a different day than the movement still waits for review unless it is a high match.
- [x] **Complaints:** the board, request sorting and intake code were also changed, and a database script for a complaint "kind" was added. The commit has no written summary of this part.
- [ ] Confirm whether the complaints database script has been run on the server.
- [ ] The separate VN vendor sync still has its own fixed limit of 400.
- [ ] A live deploy is not recorded.

## 8. OPS — "Show tests" switch on the amendment notice (`7d3be745`)

3 files · +71 / −15

- [x] The "Bookings changed after the agenda was confirmed" notice in All Bookings now has a **Show tests** switch, off by default.
- [x] With today's data, 15 real bookings show when it is off. The 3 test bookings also appear when it is on, each with a purple TEST label.
- [x] Each person's choice is remembered in their own browser. Pop-ups and side cards still never show test bookings.
- [x] The switch worked both ways on a read-only copy of today's live data.
- [ ] Not recorded as deployed.

## 9. OPS — Hotel Only bookings in Call Requests (`2f33554d`)

10 files · +207 / −22

- [x] **Hotel Only bookings now count** in the Ops Board Call Request figures. Flight bookings stay out.
- [x] **New gear in the board header**, for admins only, to switch this off. It is on by default.
- [x] The same rule applies to the drill-down, the bulk "not sent" bar, Excel and the daily report.
- [x] Only 1 Hotel Only booking is on the ground today (Sri Lanka), so the visible change is small.
- [ ] Not recorded as deployed.

## 10. OPS — Amended tag for the same order number (`62e3d563`)

2 files · +14

- [x] **What was wrong (17206):** the booking was amended correctly but had no amber tag, because the tag only appeared when the order number changed.
- [x] **Fix:** 17206 will show "Amended · V3 · AH521775/AMD4" beside "V3 · Active". Later bookings amended the same way will get the tag too.
- [x] A read-only check of live records shows the new tag on 17206 only. The 53 bookings that already had a tag are unaffected.
- [ ] Not opened in a browser. Not live yet; Nandini will see it after the next OPS deploy.
- [ ] Check 17206's confirmed agenda against V3, and confirm that invoice AHS-17206 shows the new $10.34 total.

## 11. Accounts — Cheques: tours and drivers (`fbb6869`)

14 files · +1,418 / −287, shared with item 12

- [x] **One cheque can cover many tours:** type IS / VN / MY / SG numbers or Aahaas booking IDs. Each shows the guest name and dates, and whether it is already on another cheque.
- [x] **Amounts:** enter one per tour or press **Split equally**. A warning shows if they do not add up to the cheque.
- [x] **Driver link fixed:** "No driver is linked" stayed on screen after picking a driver. The driver now links at once.
- [x] **Driver details:** photo, contacts, vehicle, licence, bank accounts and recent cheques.
- [x] **Register a new driver** from the cheque screen. If the phone number is already on file, it offers that driver instead.
- [x] The full flow passed in Chrome on a temporary local database.
- [ ] Not recorded as deployed. Run migration `2026_12_30_100000` first; until then the tours section and register button stay hidden.
- [ ] **To decide:** should a tour be required before a cheque is marked ready? It is only a warning now.
- [ ] **To decide:** is it fine that new drivers are saved in the ERP Payables list and not in OPS?

## 12. Accounts — Cheques: WhatsApp release code and hand-over message (`fbb6869`, `f94e59e`)

- [x] **Release code** now goes to the driver's WhatsApp. Staff can choose another driver, type a number, or use email instead.
- [x] The screen shows Sent, Delivered, Read or Not delivered, with options to send again.
- [x] **Safety rules:** only the newest code works, with a 45-second wait before resending to the same place and at most 10 codes an hour per cheque. Numbers that are not the driver's are kept in the audit history.
- [x] **"Cheque Handed Over" message** goes out after release to the driver, and to the number that received the code if it was different.
- [x] If WhatsApp fails, the cheque still stays released. Failed messages have a **Try again** button.
- [x] Tested in a browser on a sealed local copy. No real messages were sent.
- [ ] Not recorded as deployed. The ERP server needs its WhatsApp setup and the `wa_messages` table.
- [ ] Meta must approve both messages: the release code and "Cheque handed over".
- [ ] Restart the queue worker after the deploy, because it sends the hand-over messages.
- [ ] Cheque #7246578 was released before this change. After the deploy and approval, open it and click **Send now**.

## 13. Accounts — Flow accounts API (`62a2492`)

17 files · +3,584

- [x] **Built:** five read-only endpoints for Aahaas Flow, a README, ERP setup notes and a Postman collection with 13 requests.
- [x] Checked on a read-only copy of the live database:

| Check | Result |
|---|---|
| Supplier lines against the Aahaas Payables board | 65 of 65 match |
| Invoice paid amounts and balances against receipts | 127 of 127 match |
| Apple Holidays records | Refused |
| Bank details or storage paths in the booking data | None found |
| Wrong secret, bad input, replaced invoice | Correct error each time |
| Store database down | Clear error, no wrong data |

- [ ] **Not proven yet:** supplier payments, driver payments and refunds were checked with invented data only. Opening a real stored file was not tested.
- [ ] The automated tests and Postman collection are written but were not run.
- [ ] **Speed:** 100 bookings took about 18 seconds and one long invoice PDF took 14 seconds from this PC. Flow gives up after 25 seconds, so time both on the server.
- [ ] Not recorded as deployed. The same new secret must be set on both the ERP and Flow servers. No migration is needed.
- [ ] Flow needs a full refresh every night, because store-only changes do not show in the "updated since" results.

## 14. Accounts — Mail popup on Approve Payables (`8124077`)

4 files · +56 / −22

- [x] The mail icon now opens the booking's P&L, tour confirmation and tour cancellation mails, newest first, each labelled.
- [x] **IS 49635** will show its two tour confirmation mails, from 25 and 30 November.
- [x] If loading fails, it now says so instead of claiming there is no mail.
- [x] The search was run read-only on live data, and the popup was checked on a temporary test database.
- [ ] Not clicked through in a browser. Not recorded as deployed. After the deploy, open the mail icon on IS 49635 once.

## 15. Accounts — Edit an invoice before download (`515753a`)

9 files · +600 / −194

- [x] **New pencil button** between View and Download on Incoming Emails. It opens Invoice Studio with the invoice shown live beside it.
- [x] **Save & download** saves first. If the save fails, nothing downloads and the typing stays.
- [x] Edited invoices get an orange dot, and every save can be undone from the History tab.
- [x] **Faults fixed in the existing Studio:**

| Fault | What happened |
|---|---|
| Details wiped | Saving blanked the guest, bill-to, dates and file handler |
| GST could disappear | VN42570 dropped from INR 41,663.26 to 41,134.76 in October and had to be re-entered |
| Design changed | A SHARMILA invoice became a plain Apple Holidays one without its GSTIN or bank details |

- [x] **File handler name (VN44358):** ERP invoices now read the person's name from OPS, then from the invoice's email, then use the old value.
- [x] 48 recent invoices print the same text and amounts as before. All 22 browser checks passed on a mocked server.
- [ ] A real save to the database was not tested. Try one invoice after the deploy.
- [ ] 48 invoices edited before this fix have a blank bill-to or guest, 36 of them current versions. They are not repaired and need a decision.
- [ ] Not live until deployed. No migration is needed.

## 16. Accounts — Reviewed / merged: PR #122 by Sewmini (`1eb4aaf`)

4 commits · about +1,968 / −40

- [x] **Cheque Register** read from an Excel file on OneDrive, read-only (`97548ae`).
- [x] **Light / dark mode** (`8d22443`).
- [x] **Settle part-received invoices** as "payment done" with a note (`ad47fb2`).
- [x] **Emergency approval for cancelled bookings**, with a required remark and coloured rows (`b209a99`).

Two other merges (`498997c`, `f724c51`) only brought the branch up to date.

## 17. OPS + Accounts — Live checks, read-only (session notes, no commits)

- [x] **Guest auto emails** have been sending since 17 December. For trip days 18–31 December, 1,930 were checked, 1,384 were emailed and 1 was a real miss. The rest had a reason.
- [x] **OPS D-7 amendment mail works:** 862 of 865 sent since 15 December, with no bounces.
- [x] **D-7 alerts are live:** 592 bookings and 1,310 changes recorded since 9 December, 1,288 acknowledged by staff.
- [x] **Supplier voucher API is live:** 6 vouchers and 12 documents received from Aahaas on 28–29 December.
- [ ] **ERP amendment email has never been sent.** It only covers lines fully paid through Payable 1.0, and the last such payment was on 2 December. A decision is needed on which bookings it should cover.
- [ ] **Complaints mail list:** three addresses contain a hidden character, which caused about 1,500 bounces. Retype them in Complaints settings.
- [ ] **D-7 and last-minute popups** are cut off at the top in an offline preview. Not fixed, and not viewed on the live site.
- [ ] **Guest email weak points:** bounces count as sent and repeat daily, an email address added after the noon send is missed that day, a manual WhatsApp plan also skips the email, and 10 guest replies sat unread.

---

## Still to do

**Urgent**

- [ ] **13766:** confirm the flights show in OPS before the guest flies on 31 December, and add the second passenger.
- [ ] **14881 and 14880:** correct the tour country, then check the agenda, team and driver.
- [ ] **15830:** check the destination, as the trip starts today.

**Deploy**

- [ ] **OPS:** deploy the latest code. The Amended tag (17:33) is not live, and items 2 to 9 need confirming on the live site.
- [ ] **Accounts:** deploy, run the cheque migration and restart the queue worker.
- [ ] Submit the cheque WhatsApp messages to Meta and wait for approval.
- [ ] Set the Flow API secret on both servers, then run the Postman collection and time the slow calls.

**After the deploy**

- [ ] Run the wrong-country scan on the OPS server, review the list and save the corrections.
- [ ] Press **Fetch Data from API** on VN44093, VN44226 and VN44305, and check VN44001 after 04:30.
- [ ] Approve or reject the IS49378 total change.
- [ ] Check 17206's agenda against V3 and the total on invoice AHS-17206.
- [ ] Test one real invoice edit, and the mail icon on IS 49635.
- [ ] Send the hand-over message for cheque #7246578.

**Decisions needed**

- [ ] Remove the 119 fake "TBA" flight rows on 82 bookings?
- [ ] Repair the 48 invoices with blank details?
- [ ] Make a tour required on every cheque?
- [ ] Keep new cheque drivers in the ERP only?
- [ ] Which bookings should the ERP amendment email cover?
- [ ] Which guest email weak points should be fixed?

**Other open items**

- [ ] Fix the three addresses in the Complaints mail list.
- [ ] Fix the cut-off D-7 and last-minute popups.
- [ ] The type check still lists 15 errors in OPS files not changed in this work, mostly the WhatsApp webhook.
