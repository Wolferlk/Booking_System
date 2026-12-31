# Daily Task Report – 30 December 2026 (Wednesday)

**Owner:** Sasindu Diluranga

---

**TASK 1: Booking System – Guest Name Synchronization from Apple System**

Corrected an issue identified on booking IS49378, where guest name changes made in the Apple System did not reach the Booking System. Names that originated from the Apple System are now updated automatically with the rest of the amendment.

Changes to manually entered names, or names of unknown origin, are held on the booking page for staff to accept or keep. All 13 scripted checks passed, and the live check at 17:05 updated IS49378, VN44260, VN44197 and VN43557.

Kind of Work: Backend Development / Booking Synchronization
Priority: High
Status: Completed – Deployed on 30 December
Reference: 8e07ea6f

---

**TASK 2: Booking System – Missing B2C Flight Recovery**

Investigated missing flights on booking 13766 and found that bookings imported before store flight copying began on 10 November had never been revisited. The same problem affected 55 upcoming or in-progress B2C bookings.

Built an automatic process that adds missing flights in batches of 20, only to unlocked bookings that have no flights. It was tested with sample data only, and the flights on booking 13766 still require confirmation on the live system before the guest travels on 31 December.

Kind of Work: Backend Development / Flight Data Automation
Priority: Critical
Status: Completed – Deployment Not Confirmed
Reference: a83139d0

---

**TASK 3: Booking System – Verteil Flight Order Reading Correction**

Corrected the reading of Verteil flight orders, which had produced a placeholder "TBA" flight for each journey, broken notes and no PNR.

The revised reader returned proper flights and a PNR for all 55 affected bookings when checked against real store data. The removal of 119 existing placeholder rows on 82 bookings is awaiting approval.

Kind of Work: Backend Development / Data Integration
Priority: High
Status: Completed – Deployment Not Confirmed
Reference: a83139d0

---

**TASK 4: Booking System – B2C Tour Country Detection and Correction Script**

Reviewed all 1,198 B2C bookings and identified 10 that were incorrectly saved as Sri Lanka. The cause was an earlier rule that took the country from the first product only. Detection now considers all hotels, activities and flights.

Built a correction script that lists suspicious bookings for review and writes a backup file before saving any change. The full script has not yet been run on real bookings, and no booking is recorded as corrected, including the time-sensitive bookings 14881 and 14880.

Kind of Work: Backend Development / Data Correction
Priority: Critical
Status: Completed – Deployment and Data Correction Pending
References: 78ec45f9, bfc83a2b

---

**TASK 5: Booking System – Customer Origin Country Detection from Flights**

Corrected the "Customer Came From" information after booking 14881 showed Malaysia for a guest travelling from Chennai, because an old AI estimate had been saved and retained.

The country is now determined from the flights by defined rules, with AI used only as a fallback. Previously saved answers are ignored, so no data repair is required.

Kind of Work: Backend Development / Booking Data Accuracy
Priority: Medium
Status: Completed – Deployment Not Confirmed
Reference: 78ec45f9

---

**TASK 6: Booking System – Vehicle and Package Details on Travel Documents**

Added package, operating hours and traveller numbers beneath each agenda movement, with the vehicle sold for the trip shown at the top. The details appear in agenda and booking documents, print pages, and files sent by WhatsApp and email.

Internal remarks, product numbers and conflicting vehicle or package information were excluded because guests read these documents. The PDF layouts and agenda print page were reviewed, while Word files were checked for text only and the booking print page was not opened.

Kind of Work: Full-Stack Development / Document Generation
Priority: High
Status: Completed – Deployment Not Confirmed
References: 78ec45f9, 413e6a85

---

**TASK 7: Booking System – Customizable Service Type Dropdown**

Developed a "Service types" tab in the agenda settings, allowing administrators to add types with a name, icon and colour. The 12 built-in types remain locked, and all changes are recorded in a history with an Undo option.

Renaming or removing a type does not alter saved agendas. The screens and rules were tested separately with sample data, while a real database save and the full agenda page remain untested.

Kind of Work: Full-Stack Development / Agenda Management
Priority: Medium
Status: Completed – Deployment Not Confirmed
Reference: bfc83a2b

---

**TASK 8: Booking System – VN Driver Sync Auto-Assign Settings**

Addressed an issue where strong driver matches remained under review because a new sheet tab brought in about 1,100 lines and exhausted the fixed limit of 400 writes per sweep.

Added settings for the auto-assign percentage, the handling of sure matches below that percentage, and the limit per sweep, which is now 2,000. Lines dated on a different day from the movement still wait for review unless they are a high match.

Kind of Work: Full-Stack Development / Driver Assignment Automation
Priority: High
Status: Completed – Deployment Not Confirmed
Reference: 413e6a85

---

**TASK 9: Booking System – Complaints Board and Intake Updates**

Updated the Complaints board, request sorting and intake code, and added a database script to support a complaint "kind".

Confirmation is still required on whether the database script has been run on the server.

Kind of Work: Full-Stack Development / Complaints Management
Priority: Medium
Status: Completed – Deployment Not Confirmed
Reference: 413e6a85

---

**TASK 10: Booking System – Show Tests Switch on Agenda Amendment Notice**

Added a "Show tests" switch to the notice listing bookings changed after agenda confirmation. It is off by default, and each user's choice is remembered in their own browser.

Test bookings carry a clear label when displayed and remain excluded from pop-ups and side cards. The switch was verified both ways on a read-only copy of live data.

Kind of Work: Frontend Development / Operations Management
Priority: Low
Status: Completed – Deployment Not Confirmed
Reference: 7d3be745

---

**TASK 11: Booking System – Hotel Only Bookings in Call Requests**

Included Hotel Only bookings in the Ops Board Call Request figures, while continuing to exclude flight bookings. The same rule applies to the drill-down, the bulk "not sent" bar, Excel and the daily report.

Added an administrator-only setting in the board header to switch this inclusion off when required.

Kind of Work: Full-Stack Development / Operations Reporting
Priority: Medium
Status: Completed – Deployment Not Confirmed
Reference: 2f33554d

---

**TASK 12: Booking System – Amended Tag for Unchanged Order Numbers**

Corrected the amendment indicator after booking 17206 was amended without showing its tag, because the tag appeared only when the order number changed.

Bookings amended under the same order number will now receive the tag. A read-only check of live records showed the new tag on 17206 only, with the 53 previously tagged bookings unaffected. The change has not yet been viewed in a browser.

Kind of Work: Booking System Development / Amendment Tracking
Priority: Medium
Status: Completed – Deployment Pending
Reference: 62e3d563

---

**TASK 13: Accounts System – Multiple Tour Allocation on Cheques**

Enhanced the cheque screen so that one cheque can cover several tours, showing the guest name, travel dates and any existing cheque allocation for each.

Amounts can be entered per tour or split equally, with a warning when they do not match the cheque total. The full flow passed browser testing on a temporary local database, and a migration must be run before the tours section becomes available.

Kind of Work: Full-Stack Development / Cheque Management
Priority: High
Status: Completed – Deployment and Migration Pending
Reference: fbb6869

---

**TASK 14: Accounts System – Cheque Driver Linking, Details and Registration**

Corrected an issue where the cheque screen continued to report that no driver was linked after one had been selected. The screen now also shows the driver's contacts, vehicle, licence, bank accounts and recent cheques.

Added driver registration directly from the cheque screen, with an existing driver offered when the phone number is already on file.

Kind of Work: Full-Stack Development / Driver Payment Management
Priority: High
Status: Completed – Deployment and Migration Pending
Reference: fbb6869

---

**TASK 15: Accounts System – Cheque Release Code and Hand-Over Message by WhatsApp**

Introduced delivery of cheque release codes to the driver's WhatsApp, with alternative recipient and email options, delivery status, resend limits and audit history. A hand-over message is also sent after the cheque is released.

A WhatsApp failure does not reverse the release, and failed messages can be retried. Testing was completed on an isolated local copy without sending real messages. Server setup and Meta approval of both messages are still required.

Kind of Work: Full-Stack Development / WhatsApp Integration
Priority: High
Status: Completed – Deployment and Meta Approval Pending
References: fbb6869, f94e59e

---

**TASK 16: Accounts System – Flow Accounts API Development**

Built five read-only endpoints to supply accounts information to Aahaas Flow, together with a README, ERP setup notes and a Postman collection of 13 requests.

Checks on a read-only copy of the live database matched all 65 supplier lines and all 127 invoice balances. Supplier payments, driver payments and refunds were checked with invented data only, and the automated tests and Postman collection have not yet been run. Response times also need to be measured on the server.

Kind of Work: Backend Development / API Integration
Priority: High
Status: Completed – Deployment Not Confirmed
Reference: 62a2492

---

**TASK 17: Accounts System – Approve Payables Mail Popup Correction**

Corrected the mail popup in Approve Payables to show the booking's P&L, tour confirmation and tour cancellation emails, labelled and ordered from newest to oldest.

Loading failures are now reported clearly instead of being shown as an absence of mail. The search was verified on read-only live data and the popup on a temporary test database, with a full browser click-through still outstanding.

Kind of Work: Full-Stack Development / Payables Management
Priority: Medium
Status: Completed – Deployment Not Confirmed
Reference: 8124077

---

**TASK 18: Accounts System – Invoice Editing Before Download**

Added an edit option to Incoming Emails that opens Invoice Studio with the invoice displayed live beside it. The invoice is saved before downloading, and if the save fails, the download is stopped and the entered text is retained.

Edited invoices are marked with an indicator, and each save can be undone from the History tab. All 22 browser checks passed on a mocked server, while a real database save remains to be tested.

Kind of Work: Full-Stack Development / Invoice Management
Priority: High
Status: Completed – Deployment Pending
Reference: 515753a

---

**TASK 19: Accounts System – Invoice Studio Data and Design Fault Corrections**

Resolved existing Invoice Studio faults that cleared guest and billing details on saving, could remove GST, and could replace an invoice's original design. The file handler name on ERP invoices was also corrected.

A comparison of 48 recent invoices confirmed that their text and amounts were unchanged. Separately, 48 invoices edited before this correction have a blank bill-to or guest name and await a decision on repair.

Kind of Work: Full-Stack Development / Invoice Accuracy
Priority: High
Status: Completed – Deployment Pending
Reference: 515753a

---

**TASK 20: Accounts System – Cheque Register and Payables Enhancements Integration**

Reviewed and merged the Accounts System updates submitted through Sewmini's pull request #122.

The changes included a read-only Cheque Register sourced from an Excel file on OneDrive, light and dark display modes, settlement of part-received invoices with a note, and emergency approval for cancelled bookings with a required remark.

Kind of Work: Code Integration / Financial Management
Priority: High
Status: PR Merged – Deployment Not Confirmed
References: PR #122, 1eb4aaf

---

**TASK 21: Booking System – Guest Email, Alert and Supplier Voucher Live Checks**

Performed read-only live checks on guest emails, amendment alerts and supplier vouchers. Of 1,930 guest email records checked for trip days from 18 to 31 December, only one was a genuine miss. The D-7 amendment mail had sent 862 of 865 messages since 15 December, and the supplier voucher API was confirmed live.

Identified follow-up items, including three invalid addresses in the Complaints mail list that caused about 1,500 bounces, popups cut off at the top in an offline preview, and weaknesses in guest email handling.

Kind of Work: System Verification / Operations Monitoring
Priority: Medium
Status: Checks Completed – Follow-Up Actions Pending

---

**TASK 22: Accounts System – ERP Amendment Email Investigation**

Investigated the ERP amendment email through read-only checks and found that it had never been sent. It covers only lines fully paid through Payable 1.0, and the last such payment was made on 2 December.

A decision is required on which bookings the email should cover.

Kind of Work: System Investigation / Payables Notification
Priority: Medium
Status: Investigation Completed – Decision Pending

---

**TASK 23: Development – Code Validation and Version Control**

Performed scripted checks, local browser checks and read-only live data verification across the Booking System and Accounts System. The type check still lists 15 errors in Booking System files that were not changed in this work.

Committed and pushed all completed work, comprising eight Booking System commits and five Accounts System commits, along with three Accounts System merges.

Kind of Work: Development / Testing & Version Control
Priority: High
Status: Completed – Production Verification Pending
