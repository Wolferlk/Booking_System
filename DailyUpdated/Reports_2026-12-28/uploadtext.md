# Daily Task Report – 28 December 2026 (Monday)

**Owner:** Sasindu Diluranga

---

**TASK 1: Booking System – Lead Passenger Name Update After B2C Amendment**

Investigated booking 16767, where an amendment changed the lead passenger from Agarwal to Gupta (order 17111) but the Booking System retained the previous name because it resembled a staff edit.

Corrected the logic so that a name originating from an earlier version of the order is replaced, while names entered by staff are preserved and flagged with a warning on Update Booking. All 10 new lead name checks and the 29 existing package checks passed. Booking 16767 still shows the previous name and requires confirmation with the agent and manual correction before arrival on 29 December.

Kind of Work: Backend Development / Booking Amendments  
Priority: Critical  
Status: Completed – Deployment Pending; Booking 16767 Correction Outstanding  
Reference: 02045e18

---

**TASK 2: Booking System – Ticket Package Display from TravelQuoteGPT**

Resolved an issue where the ticket package selected in TravelQuoteGPT was saved correctly in the store but was not read by the Booking System, as seen on order 16740 for the Ice Cream Museum Premium ticket.

The selected package now appears in ticket notes, itinerary descriptions and on ticket screens. Existing bookings will require Update Booking or Create Tickets after deployment.

Kind of Work: Full-Stack Development / Ticketing  
Priority: High  
Status: Completed – Deployment Pending  
Reference: 02045e18

---

**TASK 3: Booking System – Bulk Issue Desk Package Grouping and Amendment Handling**

Updated the Bulk Issue Desk to separate ticket groups by package, preventing Premium and normal tickets from being purchased as a single option.

Improved the handling of package-only amendments so that the cost is updated on untouched tickets, while tickets already being processed are only flagged for review.

Kind of Work: Backend Development / Ticketing Operations  
Priority: High  
Status: Completed – Deployment Pending  
Reference: 02045e18

---

**TASK 4: Booking System – Daily Report D-7 Reconfirmation Figure Alignment**

Investigated the difference between the daily report figure of 16/72 and the Ops Board figure of 32/58. The report covered all countries and excluded partly completed bookings, while the board was filtered to Vietnam and included them.

Aligned the report headline with the board by counting completed and partly completed bookings, and added a separate line for each country.

Kind of Work: Backend Development / Operational Reporting  
Priority: Medium  
Status: Completed – Deployment Pending  
Reference: 02045e18

---

**TASK 5: Booking System – B2C Detailed P&L PDF and Excel Download**

Added a Download P&L function to the B2C Detailed P&L, providing a PDF in the currency shown on screen and an Excel workbook with one tab per currency.

Tested the function in a browser using sample data. The type check showed no errors in the changed files.

Kind of Work: Full-Stack Development / Financial Reporting  
Priority: Medium  
Status: Completed – Deployment Pending  
Reference: ff839bf6

---

**TASK 6: Accounts System – Driver Advance Exact Payment Amounts**

Corrected small differences in Driver Advance amounts caused by converting LKR to USD and back to LKR. For example, booking IS 49000 previously showed LKR 25,001.05 and now shows LKR 25,000.00.

The Pay advance button now matches the Excel, and the outstanding total, payment window and saved payment all use the same amount. For part-paid advances, the Excel now shows only the remaining balance.

Kind of Work: Full-Stack Development / Driver Payments  
Priority: High  
Status: Completed – Deployment Pending  
Reference: a447fe2

---

**TASK 7: Accounts System – Request Payable Support for Driver Advance**

Extended Request Payable to accept Driver Advance using the same columns as the Excel. The request email and its Excel attachment now present separate Process and Hold tables with totals, and Confirm Paid records the advance on the board.

Added controls to prevent duplicate requests and to block payment of bookings on Hold until they are released. The work was tested with sample data in a temporary local database, and one real booking is to be checked from request to payment after deployment.

Kind of Work: Full-Stack Development / Payables Management  
Priority: High  
Status: Completed – Deployment Pending  
Reference: a447fe2

---

**TASK 8: Accounts System – Supplier Vouchers API**

Developed a new API that allows Aahaas to send supplier confirmations and invoices to the Accounts System without email, with separate test and live keys on the same address.

Prepared a guide for Aahaas, a Postman collection and server setup steps. Testing was limited to a temporary local database, and MySQL and S3 testing, the database migration and server configuration remain outstanding.

Kind of Work: Backend Development / API Integration  
Priority: High  
Status: Completed – Migration and Deployment Pending  
Reference: 8212fdc

---

**TASK 9: Accounts System – Proforma - Supplier Invoices Page**

Created a new Proforma - Supplier Invoices page, separate from the existing Proforma Invoices page, for the supplier documents received through the new API.

The Mark as paid function currently serves as a record only and is not linked to Aahaas Payables, so care is required to avoid the same order being paid in both places. Page permissions must be assigned before use.

Kind of Work: Full-Stack Development / Supplier Invoicing  
Priority: High  
Status: Completed – Deployment Pending  
Reference: 8212fdc

---

**TASK 10: Accounts System – Cheque Photo Capture by Phone**

Implemented cheque photo capture by phone, allowing staff to open a secure link from WhatsApp or a QR code. Each link remains valid for 30 minutes, accepts up to 10 photos and only permits photos to be added.

Kind of Work: Full-Stack Development / Cheque Management  
Priority: Medium  
Status: Completed – Migration and Deployment Pending  
References: be70fd4, 4db0f98

---

**TASK 11: Accounts System – WhatsApp Chat and Direct Messaging**

Introduced a WhatsApp Chat page with search, new chat and message history, and enabled the Accounts System to send messages directly to Meta without relying on the Booking System. Full chat history is limited to drivers.

Built a "Cheque ready to collect" message that is sent when a cheque is ready for release. Server settings, database migrations and Meta template approval are required before use.

Kind of Work: Full-Stack Development / Messaging Integration  
Priority: Medium  
Status: Completed – Configuration and Deployment Pending  
References: be70fd4, 4db0f98

---

**TASK 12: Accounts System – Cheque Upload and Payable Updates Integration**

Reviewed and merged Sewmini's pull request #116 into the Accounts System.

The changes included a dedicated button for last-minute bookings in Payable 1.1, destination filter work on the data mismatch between Aahaas Invoices and Aahaas B2C PNL, and an updated cheque release process with release codes sent by WhatsApp alongside email. No test or deployment was recorded for this work.

Kind of Work: Code Integration / Payables Management  
Priority: Medium  
Status: PR Merged – Deployment Pending  
References: PR #116, f592e64, 2500f41

---

**TASK 13: Online Work – New Year 2027 Workplace Theme**

Developed a New Year 2027 theme for the workplace page, featuring a boarding pass design with a live countdown, a midnight countdown with fireworks, and a January greeting with a day counter and rotating daily wishes. The page returns to normal automatically from 1 February.

Checked the theme with sample data in light and dark modes, on desktop and phone sizes, and on key dates. A full production build and a review in the real application remain outstanding, and deployment is required before 31 December.

Kind of Work: Frontend Development / User Experience  
Priority: High  
Status: Completed – Deployment Required Before 31 December  
Reference: 0979bf4

---

**TASK 14: Online Work – Connect API Employee Restriction**

Added the ability to limit a Connect API key to a single employee through a new field in the Connect API settings, together with a new error response for calls that breach the limit.

Updated the API guide, OpenAPI file, Postman collection and admin guide accordingly. No test or deployment was recorded for this work.

Kind of Work: Full-Stack Development / API Security  
Priority: Medium  
Status: Completed – Testing and Deployment Not Recorded  
Reference: be1d909

---

**TASK 15: Online Work – Automatic Daily Filing Setup**

Created a setup package that files the daily report to Online Work on a schedule, with simple files to install, change the key, run a trial without saving, and uninstall. Uninstalling removes the scheduled tasks and the saved key.

Prepared a README, an admin guide and an example report. No test result was recorded for this work.

Kind of Work: Automation / Internal Tools  
Priority: Medium  
Status: Completed – Testing Not Recorded  
Reference: 4d61baa

---

**TASK 16: Development – Code Validation and Version Control**

Performed type checks, scripted checks and sample-data testing across the changes where testing was recorded. Live data verification was not carried out, and 15 existing type errors in other parts of the Booking System remain but do not block deployment.

Committed and pushed all Booking System, Accounts System and Online Work changes. No deployment was recorded for the day, and three new Accounts System database migrations remain to be run.

Kind of Work: Development / Testing & Version Control  
Priority: High  
Status: Completed – Deployment and Production Verification Pending
