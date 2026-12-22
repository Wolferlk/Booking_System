# Daily Task Report – 21 December 2026 (Monday)

**Owner:** Sasindu Diluranga

---

**TASK 1: Booking System – WhatsApp Mini Chat Quoted Replies**

Implemented WhatsApp Web-style quoted replies in the OPS WhatsApp mini chat. Desk users can reply to a specific message from a hover action or by double-clicking it. Guests receive a genuine quoted reply on their phones, and the quote is displayed in OPS with a link that scrolls to the original message.

Added capture of guest-quoted replies from both the Meta webhook and the n8n shared inbox sync. Messages sent outside the 24-hour window, or rejected quotes, fall back to plain sending. The only database change is one new empty column, prepared as a separate SQL script, and the code remains safe to deploy before or after it is applied.

Kind of Work: Full-Stack Development / WhatsApp Integration  
Priority: High  
Status: Completed – Deployment and Live SQL Approval Pending  
Reference: f97d86a9

---

**TASK 2: Booking System – TravelQuoteGPT Cancellation Detection**

Investigated why cancellations made in TravelQuoteGPT were not reaching OPS. The cause was that cancellations are recorded only on the quote record, while the store order remains Confirmed. A read-only review of live data identified three affected bookings: 15735, 16938 and 16235.

Developed an automated cancellation check that runs within the existing five-minute B2C live-watch. It moves affected bookings to Pending Cancellation, sends the Accounts approval email and records a timeline entry. It never cancels bookings outright and includes safeguards for active quotes, started tours, earlier rejections and a configuration switch. Accounts must be notified before deployment, as the first run will raise the three identified bookings.

Kind of Work: Backend Development / Booking Automation  
Priority: Critical  
Status: Completed – Deployment Pending (Accounts Notification Required)  
Reference: ec4c1b43

---

**TASK 3: Booking System – Vietnam SIC Service Category**

Introduced SIC as a new primary service category in the Add Service window, the MC Report quick-add menu and the agenda. It is suggested automatically for shared or join-in tours. A single SIC service captures the full package, including inclusions, pickup and drop-off, itinerary, guide language, dietary notes and per-adult and per-child rates, with automatic cost calculation.

Updated supplier emails to present SIC details in English, Vietnamese or both, without disclosing buying rates. No schema change was required.

Kind of Work: Full-Stack Development / Operations Management  
Priority: High  
Status: Completed – Deployment Pending  
Reference: ec4c1b43

---

**TASK 4: Booking System – Reusable SIC Templates Library**

Developed a reusable SIC templates library with a ranked picker in the service editor. The picker includes best-match suggestions and search, and it fills operator, contact, timing, inclusion, pickup, itinerary and rate details in one click. Templates can be saved or updated from the editor without affecting the booking save.

Added a SIC Templates tab under VN Suppliers with search, city filtering and full template management. SIC-type suppliers can now be added manually.

Kind of Work: Full-Stack Development / Supplier Management  
Priority: Medium  
Status: Completed – Deployment Pending  
Reference: ec4c1b43

---

**TASK 5: Booking System – Missing Details WhatsApp Thank-You Message**

Investigated a guest concern on booking VN42289 and confirmed that the hotel details had been submitted after the WhatsApp request was sent. The review found that guests contacted only through WhatsApp did not receive a thank-you message.

Extended the thank-you process to send a WhatsApp reply that confirms the information received and lists any outstanding items. The reply respects the 24-hour window and the guest's messaging preferences, and it is recorded in the booking's WhatsApp history.

Kind of Work: Backend Development / Guest Communication  
Priority: Medium  
Status: Completed – Deployment Pending  
Reference: ec4c1b43

---

**TASK 6: Booking System – MC Report VN Services Column**

Added a VN Services column to the MC Report for Vietnam bookings. It shows each service as a status-coloured indicator with a confirmed-to-total count, and allows direct editing.

Implemented a quick-add menu with keyboard shortcuts, suggested service types, multi-day addition and supplier request options. All actions use the agenda's existing editors to keep behaviour consistent. A new read-only endpoint was introduced without database changes.

Kind of Work: Full-Stack Development / Operations Reporting  
Priority: High  
Status: Completed – Deployment Pending  
Reference: 0893a01a

---

**TASK 7: Booking System – Sri Lanka Settlement Sheets from P&L**

Enabled the Sri Lanka Transport and Tour settlement sheets to populate automatically from the booking's Detailed P&L. This covers mileage, vehicle rates, batta, extra charges and entrance tickets. The implementation derives the original quote rate from the stored figures, converts values back to rounded rupees and avoids double counting.

Validated the calculations offline against the stored P&L for booking IS48737, which produced a total cost of LKR 85,940.

Kind of Work: Full-Stack Development / Financial Operations  
Priority: High  
Status: Completed – Deployment Pending  
Reference: 32adbcea

---

**TASK 8: Booking System – Settlement Sheet LKR Rate and Manual Totals**

Introduced LKR display by default with an editable exchange rate and an option to restore the P&L rate. Rate changes re-price only P&L-derived figures and leave manually entered values unchanged.

Allowed manual overrides of key totals, with a "Set by hand" indicator, the calculated difference and an option to revert to the calculated sum. Offline checks on IS48737 confirmed correct re-pricing and restoration.

Kind of Work: Full-Stack Development / Financial Operations  
Priority: Medium  
Status: Completed – Deployment Pending  
Reference: add8be39

---

**TASK 9: Booking System – Amended B2C P&L Version Warning**

Investigated test booking AHS-16968, where OPS displayed outdated P&L figures after the order was amended. The cause was that invoice creation does not refresh the P&L, combined with a temporary stop of the ERP scheduled jobs.

Updated OPS to show the order version the figures were priced from, to display a warning when the figures belong to an older order, and to re-fetch cached data from older versions.

Kind of Work: Full-Stack Development / Financial Reporting  
Priority: High  
Status: Completed – Deployment Pending  
Reference: 8ba8bc04

---

**TASK 10: Accounts System – Auto-Invoice P&L Refresh**

Enhanced the B2C auto-invoice process to refresh the P&L immediately after an invoice is created or revised, so that amended bookings no longer show outdated figures.

The refresh is controlled by a configuration switch that is enabled by default, and failures are logged without interrupting invoicing. A follow-up review of why the test-order check did not exclude order 16969 remains open.

Kind of Work: Backend Development / Invoice Automation  
Priority: High  
Status: Completed – Deployment Pending  
Reference: 962ab61

---

**TASK 11: Booking System – VN Movement Chart AHS Code Recognition**

Investigated booking 16905, which was not recognised by Excel MC Generate or VN Driver Sync. The cause was that the Movement Chart code reader did not support AHS-prefixed B2C booking codes.

Extended the reader to recognise AHS code variants, including revision suffixes, and to map them to the corresponding OPS booking numbers.

Kind of Work: Backend Development / Data Integration  
Priority: High  
Status: Completed – Deployment Pending  
Reference: db496f08

---

**TASK 12: Booking System – Fetch Now and Transport-Only B2C Order Import**

Extended the Fetch Now function to check the Aahaas B2C store as well as AppleSystem, with per-source result messages.

Enabled the import of transport-only B2C orders that had previously not reached OPS. Order details and dates are now read from the transport legs, and a single summary line records pax, currency and total.

Kind of Work: Backend Development / Order Integration  
Priority: High  
Status: Completed – Deployment Pending  
Reference: 0ace5228

---

**TASK 13: Booking System – Complete QC Action and Daily Ops Report Counts**

Introduced a Complete QC button that replaces about ten manual steps from Draft to QC2 Pass. It runs only the steps the user's role permits, uses the existing workflow endpoints and stops at the first failure.

Corrected the daily operations report to exclude test bookings and superseded B2C versions, to separate tomorrow's arrivals from days two to seven, and to include complaints pending from earlier days.

Kind of Work: Full-Stack Development / Workflow Automation  
Priority: Medium  
Status: Completed – Deployment Pending  
Reference: 0ace5228

---

**TASK 14: Accounts System – Team Performance Page Crash Resolution**

Resolved a crash on the Team Performance page caused by the live cache table rejecting emoji characters. The report is now cached in JSON format with a new cache key, and the page continues to display emoji correctly.

A database change to switch the cache table to utf8mb4 has been proposed and is awaiting approval.

Kind of Work: Backend Development / Bug Fix  
Priority: High  
Status: Completed – Deployment Pending  
Reference: 19b17cb

---

**TASK 15: Accounts System – Invoice System Functions Documentation**

Prepared documentation covering the functions and process flow of the Accounts (Invoice) System to support maintenance and knowledge sharing.

Kind of Work: Technical Documentation  
Priority: Low  
Status: Completed  
Reference: 19b17cb

---

**TASK 16: Accounts System – Invoice Payments Excel Download**

Added a Download Excel function to Invoice Payments. It shows the active filters, warns about unapplied filter changes and the 3,000-invoice limit, and offers three export formats: an invoice list, the daily report format and a custom column selection.

A read-only test for 1–20 December returned 859 invoices in about 18 seconds.

Kind of Work: Full-Stack Development / Financial Reporting  
Priority: Medium  
Status: Completed – Deployment Pending  
Reference: 459f6e0

---

**TASK 17: Accounts System – Malaysia Invoice Currency Conversion**

Added rate and selling-price handling to Malaysia invoice currency processing to improve conversion accuracy, supported by unit tests. The change complements the related revision currency correction merged through Sewmini's pull requests.

Kind of Work: Backend Development / Financial Systems  
Priority: Medium  
Status: Completed – Deployment Pending  
Reference: 9b46112

---

**TASK 18: Accounts System – Missing B2C Store Order Handling**

Investigated a mismatch between the B2C P&L and invoice views for 1–20 December and traced it to order 16375. This order no longer exists in the store and appears to duplicate order 16374.

Implemented handling for missing store orders in the B2C P&L view and report service. The cancellation of the related P&L row and invoices is awaiting a decision.

Kind of Work: Backend Development / Financial Reconciliation  
Priority: Medium  
Status: Completed – Deployment Pending, Data Decision Required  
Reference: 97160dc

---

**TASK 19: Accounts System – MYOB vs ERP Arrival Report Reconciliation**

Performed a read-only comparison of the MYOB arrival report and the ERP Invoice Payments export for 1–20 December. Of the 829 MYOB rows and 859 ERP rows, 783 were matched by IS number.

Identified the causes of the differences: invoices missing travel dates, cancellation documents, status differences, outdated revisions in MYOB and exchange-rate variations. Open findings on Malaysian amounts and one Vietnam revision were documented for follow-up. No data was changed.

Kind of Work: Financial Analysis / Data Reconciliation  
Priority: Medium  
Status: Completed – Follow-Up Pending  
Reference: MYOB-vs-ERP-arrival-1-20Dec-2026-12-21.xlsx

---

**TASK 20: Accounts System – Team Performance and Currency Enhancements Integration**

Reviewed and merged the Accounts System updates submitted through Sewmini's pull requests #107, #108, #109, #110 and #111.

The changes included the Team Performance service and pages, the Malaysia invoice revision currency correction with a repair command, user activity logging, per-person activity summaries, and section currency handling with an MYR fallback.

Kind of Work: Code Integration / Code Review  
Priority: High  
Status: PRs Merged – Deployment Not Confirmed  
References: PR #107, PR #108, PR #109, PR #110, PR #111

---

**TASK 21: Accounts System – OneDrive TC Scanner Trip Field Extraction**

Identified that all 2,755 OneDrive P&L records lacked start and end dates, and that tour references were often missing or incorrect.

Developed a trip field service that resolves dates from OPS, the AI output, TC labels and folder dates, and extracts tour references from TC text. A read-only dry run on 299 TCs found arrival dates for all records and tour references for 187. A backfill of the existing records requires approval.

Kind of Work: Backend Development / Data Extraction  
Priority: High  
Status: In Progress – Not Committed  
Reference: Uncommitted

---

**TASK 22: Development – Code Validation and Version Control**

Performed TypeScript checks, lint validation, PHP syntax checks, offline replays on real P&L data and read-only live database investigations. No live data was changed.

Committed and pushed the Booking System and Accounts System changes, and reviewed and merged the Accounts System pull requests. The OneDrive scanner work remains uncommitted.

Kind of Work: Development / Testing & Version Control  
Priority: High  
Status: Completed – Deployment and Browser Testing Pending
