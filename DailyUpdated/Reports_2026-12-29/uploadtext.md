# Daily Task Report – 29 December 2026 (Tuesday)

**Owner:** Sasindu Diluranga

---

**TASK 1: Booking System – Transport Cost Breakdown on Vehicle & Driver Card**

Developed a visual transport breakdown on the Vehicle & Driver card, presenting the trip as a road with one stretch per day, including kilometres, overnight stops, airport runs and hill days. A cost bar explains the reason for each charge, followed by margin and selling price, with financial figures restricted to users with P&L access.

The card opens minimised with a Maximise / Minimise control and a warning badge. All 54 store orders with transport were reconciled to the store's net cost. The interface was reviewed in an offline preview only.

Kind of Work: Full-Stack Development / Operations Management  
Priority: High  
Status: Completed – Deployment Pending  
References: e75f3bac, e6813107

---

**TASK 2: Booking System – B2C P&L Transport Cost Explanation**

Added a "What makes up this cost" section to the Transport line of the B2C P&L, available in USD or LKR, to clarify how each transport cost is formed.

Presented the hill and airport road zone uplift as a separate row, as the quote application includes it within its kilometre figure. The overall transport total remains unchanged.

Kind of Work: Full-Stack Development / Financial Reporting  
Priority: Medium  
Status: Completed – Deployment Pending  
References: e75f3bac, e6813107

---

**TASK 3: Booking System – Driver Advance Display on Vehicle & Driver Card**

Introduced driver advance information on the Vehicle & Driver card for both IS and Aahaas B2C bookings, supported by related changes in the Accounts System. The card shows the advance and its payment status in LKR and USD, with the calculation and individual payments available in the expanded view. Driver bank details are never sent to the page.

Corrected the handling of 386 amended IS bookings with more than one saved figure by using the figure with payments, or otherwise the newest. The two IS bookings checked matched the ERP. The ERP snapshot was last updated on 28 December, and its refresh job requires checking on the server.

Kind of Work: Full-Stack Development / Accounts Integration  
Priority: High  
Status: Completed – Deployment Pending  
References: a22a9d5e, 04a4b76

---

**TASK 4: Booking System – TravelQuoteGPT Details on Agenda Lines**

Enhanced agenda activities to show staff the vehicle and seats, package, applicable rate hours, number travelling, product number and remarks from TravelQuoteGPT. These details are not saved into the agenda or added to the guest PDF.

Added vehicle seats and previously missing private transfers and tours to the Vehicle & Driver card, along with a warning when the booked vehicle differs from the quotation. Mismatches were identified on orders 17166 and 17170, and their cause remains to be investigated.

Kind of Work: Full-Stack Development / Operations Management  
Priority: High  
Status: Completed – Deployment Pending  
Reference: 895f9c23

---

**TASK 5: Booking System – Hotel Change Synchronization with Agenda**

Corrected an issue identified on booking IS49799, where changing a hotel on the Accommodation card left the previous hotel name on the agenda lines. Agenda lines and pickup text now take the new hotel, including when a hotel is deleted and replaced for the same nights in one save.

Confirmed agendas remain protected, with a message advising staff to release the confirmation first. The rename, replacement and confirmed agenda scenarios worked in a temporary database. Bookings changed before deployment are not repaired automatically.

Kind of Work: Full-Stack Development / Agenda Automation  
Priority: High  
Status: Completed – Deployment Pending  
Reference: 0b2f4262

---

**TASK 6: Booking System – Booking Changes on the Same Order Number**

Implemented Booking System support for TravelQuoteGPT changes made to a booking without creating a new order number. Notifications now show the store's reason for the change, while older amendments that created a new order number continue to work as before.

All 36 Booking System checks passed. Activation depends on deployment of the related n8n-project change and enabling of the store setting, followed by a test booking.

Kind of Work: Backend Development / API Integration  
Priority: High  
Status: Completed – Deployment Pending  
Reference: e840e1b0

---

**TASK 7: Accounts System – Invoice Revision Rules for Same-Order Changes**

Implemented invoice handling for booking changes received on the same order number. Product, date, price, margin and lead passenger name changes raise a revised invoice, while changes limited to contact, agency or remarks do not. Where a new name cannot be read, the system waits and tries again.

Added a B2C setting, off by default, to also revise invoices when only booking details change. All 22 Accounts checks passed, although the full test suite was not run and no real booking has used the process yet.

Kind of Work: Backend Development / Invoice Automation  
Priority: High  
Status: Completed – Deployment Pending  
Reference: 407d228

---

**TASK 8: Booking System – New Year 2027 Theme for OPS and ERP**

Developed a New Year 2027 theme for OPS and the ERP that replaces the Christmas theme automatically. It provides a live countdown from 6 PM on 31 December, a midnight celebration, a New Year appearance throughout January and a return to the normal design on 1 February.

The theme includes a night skyline sidebar, gold star lights, confetti and an animated plane with a banner, while retaining the "Hide for me" option. Scheduled transitions were checked in a browser with sample data. Deployment is required before 6 PM on 31 December.

Kind of Work: Frontend Development / UI Enhancement  
Priority: Critical  
Status: Completed – Deployment Required Before 31 December, 6 PM  
References: 69e21ddd, b6ab7db

---

**TASK 9: Online Work – New Year 2027 Office TV Countdown**

Created a New Year countdown board for the office TV, hosted by a baby elephant and accompanied by fireworks. The Christmas party advertisement also stops as part of the change.

The 6 PM switch, midnight and January displays worked in a browser with sample data. Midnight will be silent if the TVs remain on the default setting that mutes sound outside check-in hours.

Kind of Work: Frontend Development / Office Display  
Priority: Critical  
Status: Completed – Deployment Required Before 31 December, 6 PM  
Reference: 2fbf627

---

**TASK 10: Accounts System – Duplicate Payment Warning**

Introduced a confirmation warning in the Invoice Payments Pay popup and B2C pay screen when a payment appears to be already recorded. It checks for the same reference on any booking, or the same amount and date on the current booking with a blank or partly matching reference.

The control was designed as a warning rather than a block because many valid transfers cover two bookings. All 9 rule checks passed on a temporary test database. The existing duplicate payment 1087 on VN42782 still requires cancellation by the Accounts team.

Kind of Work: Full-Stack Development / Payment Controls  
Priority: High  
Status: Completed – Deployment Pending  
Reference: 52a63e3

---

**TASK 11: Accounts System – Agency GST Number Correction on B2C INR Invoices**

Corrected an issue identified on AHS-17156, where the B2C INR invoice displayed the GST number as "NA" because it was looked up under "Aahaas B2C" instead of the actual agency.

The invoice now uses the agency to which it is addressed and accepts only a full name or keyword match, preventing another company's GST number from being printed. Make My Trip invoices will continue to show "NA" until its GST number is added in Agent Management.

Kind of Work: Backend Development / Invoice Management  
Priority: High  
Status: Completed – Deployment Pending  
References: 04a4b76, 11ef131

---

**TASK 12: Accounts System – Trip Date Correction on B2C INR Invoices**

Resolved an issue identified on AHS-16851, where the invoice retained its original trip dates after a day was added to the quotation. The INR PDF now checks the latest saved quotation at each download and adds extra days without moving or shortening the trip.

The correction addresses 13 of the 14 affected invoices without re-raising them. Six date logic cases passed, although no real PDF was generated. Dates stored in the ERP remain unchanged until Update booking is used.

Kind of Work: Backend Development / Invoice Management  
Priority: High  
Status: Completed – Deployment Pending  
References: 04a4b76, 11ef131

---

**TASK 13: Accounts System – B2C Margin Excluding Service Charge**

Corrected the ERP margin calculation to exclude TravelQuoteGPT's 7% service charge on both amended and unamended orders. Unamended files AHS-16825 and AHS-16826 now show a margin of about 15% instead of about 23%.

The margin tile also displays the excluded service charge and total profit percentage. Sale, cost, profit and invoice amounts remain unchanged, and older saved margins are corrected when the normal P&L sync refreshes each file.

Kind of Work: Backend Development / Financial Reporting  
Priority: High  
Status: Completed – Deployment Pending  
Reference: 774cc4d

---

**TASK 14: Accounts System – Invoice Revision Control for Repeat Emails**

Corrected an issue affecting VN43933, VN40621 and VN40911, where every email quoting a tour confirmation created a new invoice revision at that day's exchange rate. Repeat emails no longer raise revisions, while Apple vouchers with new text continue to do so.

Staff emails with different figures are now held for a decision to create a revision or keep the current invoice. The existing exchange rate is retained when the tour cost moves by less than USD 1. Unnecessary revisions created earlier were not cleaned up, and the new unit tests were not run.

Kind of Work: Full-Stack Development / Invoice Automation  
Priority: High  
Status: Completed – Deployment Pending  
References: 45bc072, 90d399e

---

**TASK 15: Accounts System – Supplier Payment Advice and Payables Integration**

Reviewed and merged the Accounts System updates delivered through Sewmini's pull requests #119 and #120. The changes introduced payment slip reading, supplier payment advice emails and saved supplier contacts.

The updates also included a default seven-day view on the B2C P&L page, an improved payable request board and a new control step for the payables export. PR #119 includes a database migration for three new tables, and there is no record of it having been run.

Kind of Work: Code Integration / Accounts Payable  
Priority: High  
Status: PRs Merged – Deployment Not Confirmed  
References: PR #119, PR #120, 91ad21a, 2dec85d

---

**TASK 16: Online Work – Past Attendance and Biometric Time Restoration**

Corrected an issue where older attendance days showed no biometric times and appeared as "Work from home". My attendance, the admin attendance page and Ask AI now also read saved punches, restoring times from 18 October 2026 onwards.

Protected saved punches from removal when an old day is saved again and added a nightly catch-up for punches missing from the database. A test using 20 days of copied attendance data returned correct results. The absence of saved India punches since 23 October remains under follow-up.

Kind of Work: Full-Stack Development / Attendance Management  
Priority: High  
Status: Completed – Deployment Pending  
Reference: 9f384df

---

**TASK 17: Online Work – Asset Register Reliability Improvements**

Resolved issues where newly saved assets did not appear until the page was refreshed and repeated saves caused the page to become stuck. New and assigned items now show immediately while the list updates in the background.

Improved the saving messages and item count display. The type check and production build passed, and 60 items registered and assigned at the same time were all saved. The page was not tried in a browser, and the server's asset storage path must be checked before deployment.

Kind of Work: Full-Stack Development / Asset Management  
Priority: High  
Status: Completed – Deployment Pending  
Reference: 3536ae0

---

**TASK 18: Online Work – Daily Filings Database Copy**

Developed a one-way database copy for daily filings, which were previously stored only on the portal server disk and outside the database backup. Existing files remain the master source, so live data is not affected.

The feature is switched off by default. Table creation and the import of older filings require approval after deployment, and the SQL has not yet been run on a real MySQL database.

Kind of Work: Backend Development / Data Backup  
Priority: Medium  
Status: Completed – Deployment and Activation Pending  
Reference: 44f329e

---

**TASK 19: Development – Code Validation and Version Control**

Performed scripted checks, type checks, offline previews and sample-data testing across the Booking System, Accounts System and Online Work. Some unit tests and the full Accounts test suite were not run, and most changes were not tested in the live applications.

Committed and pushed all of the day's changes across the three systems and merged the reviewed Accounts System pull requests. No deployment was recorded for the day's work.

Kind of Work: Development / Testing & Version Control  
Priority: High  
Status: Completed – Deployment and Production Verification Pending
