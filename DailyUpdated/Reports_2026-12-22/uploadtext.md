# Daily Task Report – 22 December 2026 (Tuesday)

**Owner:** Sasindu Diluranga

---

**TASK 1: Booking System – Own-Arrangement Hotel Amendment Correction**

Corrected an issue where own-arrangement hotels from TravelQuoteGPT were created in the Booking System but never updated or removed when a quotation was amended, as the automatic amendment sweep did not check them.

Renamed stays are now updated, stays switched to company-assigned are removed, and new own-arrangement stays are added where the night has no existing hotel. An "Own-arrangement hotels" section was also added to Update Booking, listing the pending changes with a checkbox.

Kind of Work: Backend Development / Booking Amendments  
Priority: Critical  
Status: Completed – Deployed on 22 December  
Reference: 6f2bc6d8

---

**TASK 2: Booking System – Company Hotel Amendment Synchronization**

Investigated the QA re-test of booking 17017, where Sunrise Hanoi Hotel was missing and Hoang Sa Hotel was still shown as company arranged after the amendment.

Extended the amendment sweep to add new company hotels, switch company stays to own arrangement, and remove replaced company hotels. Manually entered hotels, company hotels still on the store order, bookings with locked accommodation, and unconfirmed drafts remain untouched. Changes are logged on the booking and raise the amended alert.

Kind of Work: Backend Development / Booking Amendments  
Priority: Critical  
Status: Completed – Deployed on 22 December  
Reference: b7abefd2

---

**TASK 3: Booking System – Customer's Own Flights from TravelQuoteGPT**

Resolved a QA finding on test booking 17019, where flight details added in TravelQuoteGPT were not shown in the Booking System because they had never been read.

Implemented flight synchronization at import, on Update Booking, and through a check every five minutes. Flights are marked as the customer's own, with PNR, direction, and passenger details, and later edits or removals update the same record. Manually entered flights, store-booked flights, and bookings with locked flights are not affected.

Kind of Work: Backend Development / System Integration  
Priority: High  
Status: Completed – Deployed on 22 December  
Reference: 598cfa62

---

**TASK 4: Booking System – QC1/QC2 Status Alignment with Trip Journey**

Corrected inconsistent QC1 and QC2 results caused by the board and reports relying on a stored booking status that is no longer updated. The issue was identified on IS49775, which showed Pending on the Ops Board but Pass on the booking page.

Updated the Ops Board, exports, daily and weekly reports, and the booking page Operation Checklist to follow the Trip Journey. Status buttons, automatic QC messages, and feedback checks were intentionally left unchanged to avoid altering guest communications. A decision on the main dashboard QC rows remains pending.

Kind of Work: Full-Stack Development / Operations Reporting  
Priority: High  
Status: Completed – Deployment Pending  
References: a3a02a8b, b8c05358

---

**TASK 5: Booking System – Mail Box Booking Thread and Threaded Replies**

Developed a Booking thread tab in the Mail Box showing the revision timeline, the original email, a comparison against booking details, and all messages already sent.

Added in-thread replies with To and Cc addresses filled from the conversation, one-click insertion of agenda and booking content, and automatic user signatures. The ERP invoice mailbox setting must still be added on the server for replies to be threaded.

Kind of Work: Full-Stack Development / Email Integration  
Priority: High  
Status: Completed – Deployment Pending  
Reference: 81944a56

---

**TASK 6: Booking System – Split-Screen Agenda Check with Mail**

Introduced a split-screen agenda check that keeps the agenda editable on the left while displaying the related mail thread on the right.

Each day is compared with the mail content, and missing days, airport transfers, leisure days, and flights are flagged for review. Mail reading was checked against two real emails, for VN44151 and IS49795.

Kind of Work: Full-Stack Development / Agenda Management  
Priority: High  
Status: Completed – Deployment Pending  
Reference: 81944a56

---

**TASK 7: Accounts System – Payment-Received Mail Threading and Recipient Checks**

Enhanced payment-received mails to reply within the booking's existing email thread, including B2C invoices. The payment popup now displays the thread with editable To and Cc addresses, and an invalid or missing recipient stops the save before any payment is recorded.

Added settings for thread replies, included recipients, internal domains, and a never-mail list. Dry runs on read-only data gave the expected results, while live sending remains untested and the feature is still switched off in production. The related database migration has not yet been applied.

Kind of Work: Full-Stack Development / Email Automation  
Priority: High  
Status: Completed – Deployment and Live Send Test Pending  
References: 2166148, 0593724, 2a7d41a

---

**TASK 8: Accounts System – Mail Thread Pane on Invoice, B2C Order and P&L Popups**

Developed a mail thread pane on the invoice popup showing the emails behind a booking's revisions together with payment mails already sent. The pane was rebuilt as a conversation view with a timeline strip, corrected scrolling, and removal of scripts, forms, and unsafe links.

Extended the pane to the B2C order popup for partner conversations and invoice mails, and to the P&L page for the booking's P&L mails with labelled revisions. The P&L page version has not yet been opened in the application.

Kind of Work: Full-Stack Development / Email Integration  
Priority: Medium  
Status: Completed – Deployment Not Confirmed  
References: 1519c5f, 0472e2d, d46ff6f, f8549ad, b3e753d

---

**TASK 9: Accounts System – Editable Request Payable Sheets**

Enabled editing of the data columns on the Payable 1.0, 1.1, 1.3, and 2.2VN request sheets, with paste and fill-down support on the 1.1, 1.3, and 2.2VN sheets.

Edited values are carried into the request, the email, and the Excel file, with the original board value retained beside each change. P&L approval remains locked, as do the Check and Invoice paid columns on the 1.1, 1.3, and 2.2VN sheets.

Kind of Work: Full-Stack Development / Payables Management  
Priority: High  
Status: Completed – Browser Testing and Deployment Pending  
References: 07a9b06, feab071

---

**TASK 10: Accounts System – Delete Function on Confirm Paids**

Added a Delete button on Confirm Paids, available only to super admins in Edit mode, with a confirmation step, an optional reason, and server-side role validation.

Deleted lines are marked as cancelled and retained in their request, while paid lines cannot be deleted. The request timeline, totals, and company expense ledger are updated accordingly, and no email is sent.

Kind of Work: Full-Stack Development / Payables Management  
Priority: Medium  
Status: Completed – Browser Testing and Deployment Pending  
Reference: 2d378fc

---

**TASK 11: Accounts System – File Flow Real Money Panel**

Introduced a Real money panel in File Flow that calculates real profit from the live invoice value less supplier payments confirmed as paid, with the margin and a comparison of the P&L plan against actual results.

Approved but unpaid lines are shown separately, and other currencies are converted only with the rate saved on the line. The calculation passed a test with sample figures. A decision on whether Apple Payables ledger payments should be counted remains pending.

Kind of Work: Full-Stack Development / Financial Reporting  
Priority: High  
Status: Completed – Browser Testing and Deployment Pending  
Reference: 2b84112

---

**TASK 12: Accounts System – Aahaas Booking Payments in Accounts Received**

Added Aahaas booking payments as a new source in Accounts Received, with a dedicated tab and card, and inclusion in the All list, grouped views, and CSV export. Only payments supported by card receipts, transfer slips, or Aahaas Pay debits are counted.

Testing against live data through the read-only replica identified 69 payments totalling LKR 11,568,524.51 for 22 November to 22 December. Of these, 52 were banked, 1 was partly banked, and 16 had no AHS invoice and require review by the accounts team.

Kind of Work: Full-Stack Development / Financial Reporting  
Priority: High  
Status: Completed – Deployment Pending  
Reference: ff4b695

---

**TASK 13: Accounts System – Bank Settlements Period Filters**

Added a period dropdown to Bank Settlements with options for today, yesterday, this week, last week, this month, last month, and a custom range.

The export now follows the chosen period, allowing staff to extract settlement data for the required dates more easily.

Kind of Work: Full-Stack Development / Bank Reconciliation  
Priority: Medium  
Status: Completed – Browser Testing Pending, Deployment Not Confirmed  
Reference: 2166148

---

**TASK 14: Accounts System – ICICI Statement Upload Correction**

Resolved an ICICI statement upload issue where the file for 17–31 October returned no transactions because its date format was not recognized. Support was also added for a second statement layout with separate Withdrawal and Deposit columns.

Verification on the actual file read 213 lines, with the running balance matching on every line and 118 lines containing a payment reference.

Kind of Work: Backend Development / Bank Reconciliation  
Priority: High  
Status: Completed – Deployment Not Confirmed  
Reference: b954182

---

**TASK 15: Accounts System – Vietnam Payable Exports by Date Range**

Enhanced the Payable 1.1 Vietnam and 2.2VN exports to offer either the selected payment window or a date range, with quick period buttons consistent with the Sri Lanka export.

Applied limits of 31 days on Payable 1.1 and 62 days on 2.2VN. Range exports on Payable 1.1 skip the paid automatic AI splits to avoid additional cost.

Kind of Work: Full-Stack Development / Payables Reporting  
Priority: Medium  
Status: Completed – Browser Testing and Deployment Pending  
Reference: d4baa9b

---

**TASK 16: Accounts System – Flight PNR Tags on B2C Report Mails**

Added flight PNR tags to the B2C P&L report, in both the daily and weekly mails, and to the B2C invoice report, making flight orders easier to identify.

The airline's own reference is shown only when it differs from the PNR. If the PNR lookup fails, the P&L report is still sent without the tags.

Kind of Work: Backend Development / Email Reporting  
Priority: Medium  
Status: Completed – Email Preview and Deployment Pending  
References: 84f0867, 2166148

---

**TASK 17: Accounts System – Review and Integration of Sewmini's Updates**

Reviewed and merged Sewmini's Accounts System updates, including pull request #112, which added a mail thread for IS numbers on Approvals, an approved-date filter, and improved grouping on Confirm Paids.

The integrated work also included a mail thread pane in the Detailed P&L view and booking popups.

Kind of Work: Code Review / Code Integration  
Priority: Medium  
Status: Reviewed and Merged – Deployment Not Confirmed  
References: PR #112, 79afde2, 46214c9, 9c0a3bb

---

**TASK 18: Development – Code Validation and Version Control**

Performed syntax and type checks, read-only checks on live data, dry runs of the payment-received mails, a sample-figure test of the Real money calculation, and a headless Chrome check of the mail thread pane.

Committed the day's Booking System and Accounts System changes and merged the reviewed team contributions. Most new screens still require browser verification, and the majority of the work is awaiting deployment.

Kind of Work: Development / Testing & Version Control  
Priority: High  
Status: Completed – Browser and Production Verification Pending
