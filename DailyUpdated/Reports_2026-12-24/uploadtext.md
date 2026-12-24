# Daily Task Report – 24 December 2026 (Thursday)

**Owner:** Sasindu Diluranga

---

**TASK 1: Booking System – Immediate Accounts Refresh for Amended TravelQuoteGPT Bookings**

Investigated booking 17059, where the bookings list and P&L continued to show old figures after the guest amended the booking. The Accounts System's scheduled jobs had run nothing for 35 minutes, and the auto-invoice job had not picked up the amendment. The booking has since caught up with a revised invoice.

Updated the amendment process so that the Booking System asks the Accounts System to refresh the booking's P&L and invoice as soon as an amendment is picked up. Invoices are revised only when the total has changed, and the result is written to the booking's version history. The cause of the scheduler stall remains unknown pending review of the server logs.

Kind of Work: Backend Development / Accounts Integration
Priority: High
Status: Completed – Deployment Pending
Reference: c9cceb2b

---

**TASK 2: Booking System – Selective Holding of Apple System Amendments**

Investigated booking VN44182, where the daily check had found an amendment but held all of it for review without notifying anyone. The check had also skipped bookings arriving on the same day.

Revised the process so that only high-risk changes wait for a decision, including agent, total, passenger count, distant date moves, and reduced hotels or itinerary. All other changes are applied in the same run. Same-day arrivals are now included, with additional checks through the day for arrivals in the next 10 days.

Kind of Work: Backend Development / Booking Synchronization
Priority: High
Status: Completed – Deployment Pending
Reference: c9cceb2b

---

**TASK 3: Booking System – Amendment Decision Card and Needs Review Improvements**

Added a decision card to the booking page showing the old and new value of each waiting field, with options to take the Apple System value or keep the existing one. Differences already decided are not flagged again unless the Apple System sends a new value.

Improved the Needs Review tab by sorting bookings by arrival, highlighting urgent bookings, displaying changes already applied, and folding away ended or cancelled trips. At the time of reporting, 50 bookings were waiting for review.

Kind of Work: Full-Stack Development / Operations Management
Priority: High
Status: Completed – Deployment Pending
Reference: c9cceb2b

---

**TASK 4: Booking System – File Handler Assignment for TravelQuoteGPT Bookings**

Implemented automatic File Handler assignment for TravelQuoteGPT bookings, using the quotation's own handler, then the agency's handler, and otherwise the Aahaas colleague who built the quotation. The booking page shows where the name came from, and upcoming bookings are refreshed every 30 minutes.

Ensured that manually entered names are never overwritten, with a button provided to accept the suggested name instead. Read-only checks confirmed the expected handlers for the sampled bookings, including 17017 and 17019.

Kind of Work: Full-Stack Development / Operations Management
Priority: High
Status: Completed – Deployment Pending
Reference: c9cceb2b

---

**TASK 5: Booking System – Missing Guest Email Retrieval from Apple System**

Identified why booking VN44226 had no guest email: the Apple System saves the address on the booking's confirm record, but the API used for imports sends the field blank.

Added a secondary lookup that retrieves the email during new imports and later syncs when it is blank. Existing emails are never overwritten, and a failed lookup does not stop the import or sync. Confirmation against the live Apple System is still required.

Kind of Work: Backend Development / API Integration
Priority: Medium
Status: Completed – Deployment Pending
Reference: a188fc09

---

**TASK 6: Accounts System – Automatic Apple Hotel Vouchers on Payable Requests**

Developed automatic retrieval of Apple hotel voucher PDFs for hotel lines without a file, completed before the payable request email is sent. Hotels are matched by name, with the check-in date as a tie-break, while uncertain matches and cancelled stays are skipped.

Added manual fetch and refresh buttons, a toolbar action to fill all visible hotel lines, an Apple badge on retrieved files, and a mail settings switch. The feature requires a database migration and an API key on the server before it can be used.

Kind of Work: Full-Stack Development / API Integration
Priority: High
Status: Completed – Deployment, Migration and Server Setup Pending
Reference: 15e76a8

---

**TASK 7: Accounts System – Lifestyle Sub-Categories in Aahaas Payables**

Divided the Lifestyle section of Aahaas Payables into sub-categories such as Tours, Tickets, Transport, and Dining, each showing its line count and payable total and available as a filter.

Added a category mix bar, row tags, a By Type grouping with payment totals, sub-category search, and a Type column in the Excel export. Products without a category are placed according to the product name and clearly marked as approximate.

Kind of Work: Full-Stack Development / Financial Reporting
Priority: Medium
Status: Completed – Deployment Pending
Reference: 70ed2ea

---

**TASK 8: Accounts System – Sri Lanka Driver Advance Tab in Aahaas Payables**

Developed a new Driver Advance tab for Sri Lanka showing the number of bookings, the total envelope value in LKR, and the envelopes due for hand-over that day. Booking cards display the amount by type, driver and vehicle, hand-over date, payment progress, and warning flags.

Added an envelope editor for each booking, allowing types and lines to be included or excluded, extras to be added, and overrides to be set with a reason. A settings box covers envelope rules, extras, rounding and limits, Sri Lanka scope, and controls.

Kind of Work: Full-Stack Development / Payables Management
Priority: High
Status: Completed – Deployment and Migration Pending
Reference: 1dc6ce3

---

**TASK 9: Accounts System – Driver Advance Hand-Over Payments and Printouts**

Implemented hand-over of the advance or remaining balance, with the cash split across vendor lines and recorded as payments to prevent the same lines from being paid twice. Lines already included in a Payable Request are skipped.

Added a printable receipt and voucher PDF, marked as a draft before hand-over, together with a day sheet containing a signature column.

Kind of Work: Full-Stack Development / Payment Processing
Priority: High
Status: Completed – Deployment and Migration Pending
Reference: 1dc6ce3

---

**TASK 10: Accounts System – Driver Advance Settings for Apple Payables**

Added a settings screen to the Apple Payables Driver Advance section, covering envelope rules, rounding, limits, and controls, with a live worked example. The default values preserve the previous behaviour until changes are saved, and payments already made keep their figures.

Introduced a switch, enabled by default, that allows Aahaas Payables to follow the Apple Payables rules for transport, sections, rounding, and minimum envelope. Switching it off lets Aahaas use its own rules.

Kind of Work: Full-Stack Development / Payables Configuration
Priority: Medium
Status: Completed – Deployment Pending
Reference: ab02167

---

**TASK 11: Accounts System – Review and Integration of Pull Requests**

Reviewed and merged the Accounts System updates submitted through Sewmini's pull requests #113 and #114.

The changes added Aahaas payments to the Accounts Received Report email, with clear messages for missing or unreadable data and supporting unit tests, and introduced a toggle for switching between the Apple and Aahaas invoice boards.

Kind of Work: Code Integration / Financial Reporting
Priority: Medium
Status: PRs Merged – Deployment Not Confirmed
References: PR #113, PR #114

---

**TASK 12: Online Work – Early Arrivals in the Daily Report**

Updated the daily report email, PDF, and Excel outputs to show employees who arrived early and to stop highlighting late arrivals. Late days are now printed as Present.

Limited the change to the daily report, so the attendance register, roster, and Reports pages continue to show late arrivals.

Kind of Work: Full-Stack Development / Attendance Reporting
Priority: Medium
Status: Completed – Deployment Pending
Reference: 52253db

---

**TASK 13: Booking System – QA Recheck of Three Reported Points**

Completed a read-only recheck of three points raised by QA. The 22 December fixes for own hotels and flights were confirmed as live, with bookings 17017, 17019, and 16992 showing the correct details.

Identified the causes of the File Handler issue and the missed amendment on VN44182, and prepared fixes for both. An agent name difference on VN44182 was noted for further checking.

Kind of Work: Quality Assurance / Issue Investigation
Priority: Medium
Status: Completed – Related Fixes Pending Deployment
Reference: c9cceb2b

---

**TASK 14: Development – Code Validation and Version Control**

Performed PHP, Blade, and JavaScript syntax checks on Accounts System work, offline tests with sample figures, and read-only checks on live replica data. A comparison of the old and new Driver Advance rounding gave identical results on 20,000 random amounts.

Committed and pushed all Booking System, Accounts System, and Online Work changes. The new screens have not yet been tested in a browser, and no deployment was recorded for the day's work.

Kind of Work: Development / Testing & Version Control
Priority: High
Status: Completed – Browser Testing and Deployment Pending
