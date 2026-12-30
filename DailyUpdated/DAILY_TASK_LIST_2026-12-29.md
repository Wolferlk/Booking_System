# Daily Task List — 29 December 2026 (Tuesday)

**Owner:** Sasindu Diluranga
**Date:** 29 December 2026
**Written:** 29 December 2026, about 17:45, generated automatically from git history (OPS `LIVE-1.0.0v`, Accounts `Master-Live`, n8n-project `AIUIUX-V2`, Aahaas Flow `AIImproved-V5`, Online Work `main`) and Claude Code session notes. Covers commits from 09:34 to 17:37.

| Project | Branch | Work on 29 Dec |
|---|---|---|
| Booking System / OPS | `LIVE-1.0.0v` | 7 commits · about +3,674 / −182 · pushed (level with origin) |
| Accounts System | `Master-Live` | 8 own commits + 5 merges · own work about +1,887 / −61 · pushed (level with origin) · PRs #119 and #120 (Sewmini, 5 commits + 1 merge, about +1,566 / −18) reviewed / merged |
| AI Quotation / TE service (n8n-project) | `AIUIUX-V2` | No own commits · 1 commit by parindaSathsara (marketing ad reports, +477 / −304) |
| Online Work | `main` | 4 commits · about +1,129 / −148 · pushed (level with origin) |
| Aahaas Flow, Online Work mobile, Admin Dashboard | — | No commits |

> **Status:** Everything listed here is committed and pushed. **Nothing from today is recorded as deployed**, so QA and staff may still see the old behaviour. Testing was mostly scripted checks, type checks and sample data, not the live apps. Saturday's 10 OPS changes (26 December) look live, based on the live build time of 9:20 AM today; the screens were not opened. **Urgent:** the New Year theme must be deployed to OPS, Accounts and Online Work before 6 PM on 31 December (item 6).

## What was done

1. **OPS — Transport cost breakdown** on the Vehicle & Driver card and in the B2C P&L.
2. **OPS + Accounts — Driver advance** shown next to the driver.
3. **OPS — TravelQuoteGPT details** under each agenda line, with vehicle seats.
4. **OPS — Hotel changes** on the Accommodation card now update the agenda.
5. **OPS + Accounts — Booking changes on the same order number** from TravelQuoteGPT.
6. **OPS + Accounts + Online Work — New Year 2027 theme**, replacing Christmas by itself.
7. **Accounts — Duplicate payment warning.**
8. **Accounts — B2C INR invoice:** agency GST number and trip dates fixed.
9. **Accounts — B2C margin** now leaves out the 7% service charge.
10. **Accounts — Invoice revisions from repeat emails** are now controlled.
11. **Accounts — Reviewed / merged** PRs #119 and #120, supplier payment advice (Sewmini).
12. **Online Work — Past attendance:** missing biometric times restored.
13. **Online Work — Asset register:** missing items and stuck page fixed.
14. **Online Work — Daily filings** database copy, switched off for now.

---

## 1. OPS — Transport cost breakdown (`e75f3bac`, `e6813107`)

About +953 / −48

- [x] **Vehicle & Driver card:** the trip is drawn as a road, one stretch per day, with km, overnight stops, airport runs and hill days. Click a day to see each drive.
- [x] **Cost:** a coloured bar gives the reason for every charge, then margin and selling price. Only people with P&L access see money.
- [x] **B2C P&L:** the Transport line now has a "What makes up this cost" section, in USD or LKR.
- [x] **Opens minimised**, with a Maximise / Minimise button. A small badge shows if there are warnings.
- [x] **Zone uplift shown separately:** the quote app includes the hill and airport road extra (LKR 15,958 in the example) in its kilometre figure. OPS shows it as its own row. The total is the same, LKR 160,207.
- [x] All 54 store orders with transport add up to the store's net cost. Order 16497 shows a single price because the store saved no breakdown for it.
- [x] The type check shows no errors in the changed files. 15 errors remain in other files.
- [ ] Checked in an offline preview only, not in the running app. Not deployed.

## 2. OPS + Accounts — Driver advance on the Vehicle & Driver card (`a22a9d5e`, Accounts part in `04a4b76`)

OPS: 7 files · +387 / −19

- [x] **Minimised:** shows the advance and its status (due, paid with rest due, or settled), in LKR and USD.
- [x] **Maximised:** shows how the advance was worked out and each payment made.
- [x] Works for both IS and Aahaas B2C bookings. The two IS bookings below match the ERP.

| Booking | Advance (LKR) | In scope (LKR) | Rest (LKR) |
|---|---|---|---|
| IS 49152 | 33,000.00 | 122,528.79 | 89,528.79 |
| IS 49686 | 34,000.00 | 125,655.46 | 91,655.46 |
| B2C 16767 | 45,000.00 | 160,206.46 | 115,206.46 |

- [x] **Amended bookings:** 386 IS bookings have more than one saved figure. OPS now uses the one with payments, otherwise the newest. Some amounts on the Driver Allocation board and Drive Log may change.
- [x] The driver's bank details are never sent to the page.
- [ ] **ERP figures are about a day old.** The saved copy should refresh every minute but last updated on 28 December at 11:14 AM. Check the `sl:driver-advance-snapshot` job on the ERP server.
- [ ] Checked in an offline preview only. Not deployed. Deploy Accounts first, then OPS.

## 3. OPS — TravelQuoteGPT details on agenda lines (`895f9c23`)

8 files · +675 / −64

- [x] **Under each activity**, staff now see the vehicle and seats, package, hours the rate runs, number travelling, product number and remark.
- [x] **Staff only:** nothing is saved into the agenda or added to the guest PDF.
- [x] **Vehicle & Driver card** now shows seats. Private transfers and tours that the store only calls "Regular" used to be missing and now appear.
- [x] **Mismatch warning:** an amber note shows when the order was booked on a different vehicle than the quote.

| Order | Picked in the quote | Booked in the store |
|---|---|---|
| 17166 | 4 seats | 8 seats |
| 17170 (both airport transfers) | 2 seats | 8 seats |

- [x] Matching rules were checked with real order rows. Five other recent orders matched.
- [ ] **Cause of the mismatch not found.** It is probably in the n8n project when the order is placed. Not investigated yet.
- [ ] Full pages were not opened on a running OPS. Not deployed. No database change is needed.

## 4. OPS — Hotel changes now update the agenda (`0b2f4262`)

10 files · +277 / −7

- [x] **What was wrong (IS49799):** changing a hotel on the Accommodation card left the old hotel name on the agenda lines.
- [x] **Fix:** the agenda lines now take the new hotel, including pickup text. Deleting a hotel and adding another for the same nights in one save also works.
- [x] **Confirmed agendas are not touched.** The hotel is saved and a message tells the user to release the confirmation first.
- [x] Tested on screen with a copy of the IS49799 hotels and lines in a temporary database. Rename, delete and add, and confirmed agenda all worked.
- [ ] Not tested: saving to the real database, or hotel edits from the file handler portal, OPS AI or AppleSystem refetch.
- [ ] Bookings whose hotel was changed before the deploy are not repaired.
- [ ] Not deployed. After deploy, change one hotel on a test booking and check its agenda.

## 5. OPS + Accounts — Booking changes on the same order number (`e840e1b0`, `407d228`)

OPS: 11 files · +596 / −20. Accounts: 8 files · +181 / −6

- [x] **Both sides are built** for when TravelQuoteGPT changes a booking without creating a new order number.

| Change | ERP invoice |
|---|---|
| Product, date, price or margin | Revised invoice, as before |
| Lead passenger name | Revised invoice in the new name |
| Contact, agency or remarks only | No new invoice |
| Both kinds at once | Revised invoice |
| New name cannot be read at that moment | Waits and tries again |

- [x] **New switch in B2C settings:** "Also revise when only booking details changed". Off by default.
- [x] **Notifications** now show the store's reason for the change.
- [x] Older amendments that created a new order number work as before.
- [x] All 22 Accounts checks and 36 OPS checks passed.
- [ ] The full Accounts test suite, including the new tests, was not run. No real booking has used this yet.
- [ ] The n8n-project part must also be deployed by its developer, then `ORDER_VERSION_MODE=same_order` turned on.
- [ ] After that, make one test booking and change a product, then the name, then a remark. Check the name change closely.
- [ ] Not deployed. No database migration is needed.

## 6. OPS + Accounts + Online Work — New Year 2027 theme (`69e21ddd`, `b6ab7db`, `2fbf627`)

36 files across the three systems · about +1,936 / −87

- [x] **Changes by itself, on OPS, ERP and the office TV:**

| When | What people see |
|---|---|
| Until 31 Dec, 6 PM | Christmas, as now |
| 31 Dec, 6 PM | Live countdown to 2027 |
| Midnight | Fireworks and "Happy New Year 2027" |
| 1–31 January | New Year look |
| 1 February | Back to normal |

- [x] **OPS and ERP:** a night skyline sidebar, gold star lights, confetti and a small plane with a banner. Staff can still choose "Hide for me".
- [x] **Office TV:** a baby elephant hosts the countdown board, with fireworks. The Christmas party advert stops too.
- [x] The 6 PM switch, midnight and January worked in a browser with sample data. The 1 February switch-off was checked on OPS and ERP.
- [ ] **Deploy all three before 6 PM on 31 December.**
- [ ] Check that the Festive Theme is on in the ERP (Administration → Festive Theme). It is already on in live OPS.
- [ ] If the TVs are set to mute outside check-in hours (the default), midnight will be silent.
- [ ] Not run inside the full live apps.

## 7. Accounts — Duplicate payment warning (`52a63e3`)

4 files · +125 / −3

- [x] **New warning before saving:** the ERP asks the user to confirm when a payment looks like it is already recorded.
- [x] **When it warns:** the same reference is already on any booking, or the same amount and date are on this booking with a blank or partly matching reference.
- [x] **Warning, not a block,** because many real transfers correctly cover two bookings.
- [x] Works in the Invoice Payments Pay popup and the B2C pay screen.
- [x] All 9 rule checks passed on a temporary test database.
- [ ] **VN42782 duplicate is still there.** Accounts needs to cancel payment 1087.
- [ ] Bulk Payments and automatic Aahaas settlements are not checked. Future payment dates are still allowed.
- [ ] Popup not tried in a browser. Not deployed. No database change is needed.

## 8. Accounts — B2C INR invoice: GST number and trip dates (`04a4b76`, `11ef131`)

`04a4b76`: 5 files · +140 / −3 (also holds the Accounts part of item 2). `11ef131`: 1 file · +47

- [x] **GST showed "NA" (AHS-17156, WanderOn):** the invoice looked up the GST under "Aahaas B2C" instead of the real agency.
- [x] **GST fix:** it now uses the agency the invoice is addressed to. Only a full name or keyword match counts, so another company's GST is never printed.
- [x] **Old trip dates (AHS-16851):** a day was added to the quotation after the invoice was raised, and the invoice kept its original dates.
- [x] **Dates fix:** the INR PDF now checks the latest saved quotation at each download and adds the extra days. It never moves or shortens a trip.
- [x] 14 of the 83 invoices matched to a quotation show old dates. The fix corrects 13 without re-raising them. AHS-17059R2 stays as it is because its later draft is unconfirmed.
- [x] Six date logic cases passed.
- [ ] No real PDF was generated and the test suite was not run.
- [ ] The date saved in the ERP stays old until Update booking is pressed.
- [ ] **AHS-16851 amount:** AMD2 totals USD 2.08 but the invoice is still USD 14.10. It changes only when AMD2 is confirmed as an amended order.
- [ ] Make My Trip has no GST number in Agent Management, so its invoices still print "NA".
- [ ] Not deployed.

## 9. Accounts — B2C margin without the 7% service charge (`774cc4d`)

5 files · +82 / −31

- [x] **Fix:** the ERP margin now leaves out TravelQuoteGPT's 7% service charge on every order, amended or not.

| File | Before | After |
|---|---|---|
| Unamended (AHS-16825, AHS-16826) | about 23% | about 15% |
| Amended (AHS-16849) | 15% | 15%, "as first booked" |

- [x] The tile also shows the service charge left out and the total profit %. Sale, cost, profit and invoice amounts do not change.
- [x] **Older saved margins** are corrected by the normal P&L sync when it next refreshes each file.
- [x] A small offline check gave 15% before and after the amendment.
- [ ] Updated unit tests were not run, and the invoice window was not opened in a browser.
- [ ] Not deployed.

## 10. Accounts — Invoice revisions from repeat emails (`45bc072`, `90d399e`)

About +552 / −6

- [x] **What was wrong (VN43933, VN40621, VN40911):** the ERP made a new invoice revision from every email quoting a tour confirmation, priced at that day's exchange rate. VN40911 reached R14 with only 3 vouchers.
- [x] **Repeat emails** no longer raise a revision.
- [x] **Staff emails with different figures** are held, with a choice of "Create revision" or "Keep current invoice" on Incoming Emails and in the bell.
- [x] **Apple vouchers with new text** still revise the invoice.
- [x] **Exchange rate:** the current invoice's rate is kept when the tour cost moves by less than USD 1.
- [ ] Extra revisions already made were not cleaned up.
- [ ] The manual Regenerate buttons and Apple sync still use today's rate.
- [ ] New unit tests were not run. Not deployed. No migration is needed.

## 11. Accounts — Reviewed / merged PRs #119 and #120, supplier payment advice (Sewmini) (`91ad21a`, `2dec85d`)

PR #119: 12 files · +1,455 / −7, merged at 10:31. PR #120: 4 files · +111 / −11, merged at 15:12. Sewmini's work.

- [x] **Supplier payment advice** (`0d2f649`): reads payment slip details from uploaded files and sends payment advice emails to suppliers, with saved supplier contacts.
- [x] **B2C P&L page** (`e5efcd0`, `02bd33e`): opens on the last 7 days by default. The same change appears in two commits.
- [x] **Payable request board** (`8fd3fa1`): side panel can be opened and closed, with a better layout.
- [x] **Payables export** (`b0213fd`): a new step controls when the export can be used.
- [ ] PR #119 adds a database migration (3 new tables). There is no record of it being run.
- [ ] No deploy is recorded.

## 12. Online Work — Past attendance and biometric times (`9f384df`)

6 files · +237 / −76

- [x] **What was wrong:** older days showed no biometric times and "Work from home", because the pages read only the recent scan file.
- [x] **Fix:** My attendance, the admin attendance page and Ask AI now also read the saved punches. Times come back for everyone from 18 October 2026.
- [x] **Saved punches are protected:** re-saving an old day can no longer remove them.
- [x] **Nightly catch-up** after 20:00 saves older punches that never reached the database.
- [x] Tested with a copy of Randheera's November rows. All 20 days came back correctly.
- [ ] Days before 18 October stay blank.
- [ ] **India staff:** no punches have been saved since 23 October, and the reason is not known. After deploy, check Settings → Face terminal → "India · eSSL punches from HRMS".
- [ ] **Old India days can be re-read only 93 days back**, so 24 October must be done by 25 January 2027.
- [ ] Not seen in a browser. Not deployed. No migration is needed.

## 13. Online Work — Asset register (`3536ae0`)

12 files · +243 / −19

- [x] **Items looked missing:** a new item was saved but did not show until the page was refreshed.
- [x] **Page got stuck:** every save reloaded the whole page, so adding many items quickly built up a queue.
- [x] **Fix:** new or assigned items show straight away, and the list updates in the background.
- [x] **Clearer messages:** "Saving…" stops after 30 seconds and tells the user to check the list. The count now says, for example, "150 of 245 shown".
- [x] Type check and production build passed. 60 items registered and then assigned at the same time were all saved.
- [ ] The new list update test was not run, and the page was not tried in a browser.
- [ ] Ask the user to refresh and search for the "missing" items by tag or serial.
- [ ] Before deploy, check that `ASSETS_PATH` on the server points inside `/var/lib/aahaas`.
- [ ] Not deployed.

## 14. Online Work — Daily filings database copy (`44f329e`)

8 files · +259 / −2

- [x] **Daily filings can now also be copied to the database.** Until now they were only on the portal server disk, outside the database backup.
- [x] **One-way copy:** the existing files stay the master, so live data is not affected.
- [x] **Switched off by default.**
- [ ] After deploy: create the 2 tables, turn on `FILINGS_DB_COPY`, then import the old days. Creating the tables and importing both need approval.
- [ ] The SQL has not been run on a real MySQL database yet.
- [ ] Shifts, leave requests and rosters are still saved in files only.

---

## Still to do

**Urgent**
- [ ] Deploy the New Year theme to OPS, Accounts and Online Work before 6 PM on 31 December, and check the ERP Festive Theme switch.
- [ ] Check the driver advance refresh job on the ERP server.

**Deploy**
- [ ] Deploy Accounts first, then OPS, then check one real booking for each change.
- [ ] Deploy Online Work after checking `ASSETS_PATH`, then open My attendance for November 2026 to confirm.
- [ ] Confirm whether the supplier payment advice migration has been run.
- [ ] Ask the n8n-project developer to deploy the same-order change, then turn on the store switch and make a test booking.
- [ ] Check that n8n-project is deployed for Saturday's struck-through amendment numbers.

**Accounts team**
- [ ] Cancel duplicate payment 1087 on VN42782.
- [ ] Add the Make My Trip GST number in Agent Management.
- [ ] Decide whether contact, agency or remark changes should also raise a revised invoice.

**To investigate or decide**
- [ ] Find out why orders 17166 and 17170 were booked on 8-seat vehicles.
- [ ] Find out why India punches stopped after 23 October, and re-read the old days before 25 January 2027.
- [ ] Decide whether to block future payment dates in the ERP.
- [ ] Give approval to run the Accounts tests and the Online Work list update test.
- [ ] Confirm that guest email is now off on the 333 older flight-only bookings.
