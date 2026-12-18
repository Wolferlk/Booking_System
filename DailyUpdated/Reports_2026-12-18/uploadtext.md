# Daily Task Report – 18 December 2026 (Friday)

**Owner:** Sasindu Diluranga

---

**TASK 1: Booking System – Complaints Board Guest Requests Section**

Introduced a separate Guest requests section on the Complaints board after identifying that most of the approximately 330 unresolved WhatsApp items were service requests rather than complaints. The AI classification was extended to distinguish complaints, requests and non-actionable messages, and the board now offers a Complaints | Guest requests switch with dedicated request columns for New, In progress and Done.

Guest requests were excluded from instant alerts, the 6 AM digest and the daily complaint figures. Manual reclassification options and a manager-confirmed bulk sorting tool for existing WhatsApp items were added. The required database column was prepared as a migration script and awaits approval; until it is applied, the page continues to operate as before.

Kind of Work: Full-Stack Development / AI Classification
Priority: High
Status: Completed – Database Change Approval and Deployment Pending
Reference: 53250056

---

**TASK 2: Booking System – Pending Complaints from Earlier Days on Today View**

Updated the Complaints board so that the Today view, and date ranges ending today, also display unresolved complaints from earlier days, each marked with a "Pending since" tag. Added an All filter and a pending summary bar with a direct link to all pending items, while keeping the top summary limited to the selected dates.

A read-only review of live data found 482 complaints pending from earlier days, of which 479 had never been acknowledged, indicating a team process issue. A bulk resolution option was proposed and is awaiting a decision.

Kind of Work: Frontend Development / Operations Monitoring
Priority: High
Status: Completed – Deployment Pending
Reference: 6fe6ebe7

---

**TASK 3: Booking System – Agenda Sends Attach the Agenda Page PDF**

Investigated booking VN42219, where the Reconfirmation desk and the D-3 release sent a server-generated PDF that differed from the agenda page document, and where the desk send was recorded in OPS as a text-only message. Since the server cannot render the agenda page, the browser now generates the detailed agenda PDF in the background whenever staff open, save or confirm an agenda, linked to the booking's current data.

The D-3 release and the Reconfirmation desk now attach this copy, falling back to the full-detail server PDF when no current copy exists, and record which version was sent. The PDF is now retained in the OPS chat log, and a Guest PDF line with View and Redraw options was added to the agenda page. The D-3 release now includes driver details for all countries, which requires confirmation.

Kind of Work: Full-Stack Development / Agenda Automation
Priority: Critical
Status: Completed – Deployment Pending
Reference: 53250056

---

**TASK 4: Booking System – Ops Board Flight Only Tag and Drill-Down Alignment**

Extended the Flight Only tag to cover detected B2C flight-only store orders in addition to manually marked bookings, across the main table, header count and Excel export, and corrected the drill-down that displayed such bookings as Hotel Only.

Aligned the drill-down with its tile by applying the board's own filters and excluding cancelled bookings, resolving a discrepancy of 9 pending items on the tile against 144 in the expanded list. A Show everything toggle, pending reasons, an agent filter and an additional CSV column were also added.

Kind of Work: Full-Stack Development / Operations Dashboard
Priority: High
Status: Completed – Deployment Pending
References: 53250056, 12323f39

---

**TASK 5: Booking System – Call Requests Exclude Flight Bookings**

Updated Call Requests so that flight bookings, Hotel Only and Flight Only files are no longer listed or counted, ensuring the tour total matches the board.

Call requests are no longer sent to any flight booking, with the booking page's Start now action retained as the only exception.

Kind of Work: Backend Development / Call Automation
Priority: Medium
Status: Completed – Deployment Pending
Reference: 12323f39

---

**TASK 6: Booking System – B2C Shared Ride Flag Mapped to SIC Transfer**

Enabled OPS to read the n8n shared_ride flag so that movements from flagged B2C lines, including first and last airport transfers, are generated as SIC Transfers with a 30-minute pickup window. Private, existing SIC, flight and hotel rows remain unchanged.

A live read-only review found 288 flagged lines, three of which are on confirmed orders. A possible false positive involving SIC pickup point transfer lines was identified for follow-up.

Kind of Work: Backend Development / Agenda Automation
Priority: Medium
Status: Completed – Deployment Pending
Reference: 12323f39

---

**TASK 7: Booking System – VN44063 Own-Arrangement Transfer Correction**

Corrected the safety check for unsold transfers in own-arrangement hotels, which failed to recognise sold transfer lines worded as "Pick up from … Airport" or "Drop off to … Airport" and consequently left unsold transfers as Private Transfers.

An offline replay across 1,178 own-hotel Vietnam charts confirmed no unintended changes. The VN44063 agenda must be regenerated after deployment.

Kind of Work: Backend Development / Agenda Automation
Priority: High
Status: Completed – Deployment Pending
Reference: 12323f39

---

**TASK 8: Booking System – Reconfirmation Allow Rings After Call Window**

Updated the Reconfirmation flow so that when a guest taps Allow within 60 minutes, the call proceeds even outside the normal call window, the last-call-day cutoff or the retry limit, including on the arrival day.

Desk cases awaiting a YES response now return to the waiting state instead of re-sending the final agenda.

Kind of Work: Backend Development / Call Automation
Priority: High
Status: Completed – Deployment Pending
Reference: 12323f39

---

**TASK 9: Booking System – Unified Header Panel for Late Files**

Merged the last-minute and D-7 amendment header icons into a single panel with All, Last minute and Amendments tabs, together with Outstanding, Taken and Landed-or-over filters.

The badge now turns red whenever any last-minute file is open. The two superseded panel files remain in the repository unused.

Kind of Work: Frontend Development / Operations Management
Priority: Medium
Status: Completed – Deployment Pending
Reference: 12323f39

---

**TASK 10: Booking System – Amended After Confirm Alerts on All Dashboard Pages**

Extended the amended-after-agenda-confirmation pop-up and side cards to every OPS dashboard page, with Remind me later applying across all pages for 15 minutes and Open and Acknowledge available to TE and admin users from any page.

A live read-only check confirmed the feature has operated correctly since the 17 December deployment, with nine amendments recorded between 16 and 18 December.

Kind of Work: Frontend Development / Operations Alerts
Priority: High
Status: Completed – Deployment Pending
Reference: 43cdffab

---

**TASK 11: Booking System – Duplicate Own Arrangement Service Type**

Identified that a misspelled custom service type, saved as a near-duplicate of Own Arrangement, had been selected on 40 rows across 33 bookings, 17 of which are upcoming, causing the option to appear twice in the agenda dropdown.

Near-matches of built-in types are now mapped to the correct type on save, display and in the dropdown. A data correction for the 40 affected rows has been prepared with a backup and awaits approval.

Kind of Work: Full-Stack Development / Data Quality
Priority: Medium
Status: Completed – Data Update Approval and Deployment Pending
Reference: 43cdffab

---

**TASK 12: Booking System – Booking Source Column and Badge**

Added a Source column to All Bookings and a source badge on the booking page. Apple bookings are labelled New AI System when the CNTL quote exists in the AI Quotation database, otherwise Old Apple System, while Aahaas bookings display their channel using the ERP B2C report rules.

Live read-only matching since 1 November showed 1,017 of 1,055 Vietnam bookings sourced from the New AI System. Badges load after page render and perform no writes. B2C label counts on live remain to be verified.

Kind of Work: Full-Stack Development / Reporting
Priority: Medium
Status: Completed – Deployment Pending
Reference: 3fb90547

---

**TASK 13: Booking System – Flight Linking for Multiple Flights from One Airport**

Corrected flight linking for booking 16864, where two Singapore departures on the same day caused both drop-offs to display the same flight.

Drop-offs now link to the first flight after their time and pickups to the last flight landed by their time, which was verified against 16864. The change affects display only.

Kind of Work: Backend Development / Agenda Automation
Priority: Medium
Status: Completed – Deployment Pending
Reference: 3fb90547

---

**TASK 14: Booking System – Call Numbers Without Country Code**

Corrected, with approval, the call numbers on the AI call server for VN19872, VN44003 and VN41880 by adding the missing country code, with verification and a backup retained.

The booking page Register and Edit actions now replace a number lacking a country code with the booking's matching number, or reject it. Numbers for VN43421 and 16613 remain to be corrected in OPS.

Kind of Work: Backend Development / Live Data Correction
Priority: High
Status: Live Correction Completed – Code Deployment Pending
Reference: 53250056

---

**TASK 15: Booking System – GAT Vendor Removal from Upcoming Vietnam Movements**

Removed the GAT vendor from 68 upcoming Vietnam movements across 54 tours between 19 and 27 December, covering entries in the driver name and phone fields as well as the tour vendor field that the earlier search had not identified.

The script was executed on live by the user and the result was verified through read-only queries.

Kind of Work: Data Maintenance / Operations Support
Priority: High
Status: Completed – Live Data Updated and Verified

---

**TASK 16: Booking System – Operational Read-Only Investigations**

Investigated reports of amendment emails not being received and confirmed the emails were sent, but three recipient mailboxes had been bouncing since 16 December, requiring IT action; the agenda_amended alert type also has no recipients configured.

Confirmed the AS cancellation sync works on live, with VN44060 held because its arrival date had passed, verified that no stays are yet marked as No-SIC, and confirmed that the 12 December guest free-day plan fix has been live since 14 December.

Kind of Work: Production Support / Investigation
Priority: Medium
Status: Completed – Follow-Up Actions Pending

---

**TASK 17: Booking System – Earlier Reports and B2C Destination Fix Committed**

Committed the daily task lists for 12, 14, 16 and 17 December together with the B2C destination AI fix from 17 December.

Six OPS files relating to B2C preview, map, sync, import and cancellation sync remain uncommitted and are yet to be documented.

Kind of Work: Version Control / Documentation
Priority: Low
Status: Completed – Uncommitted Files Pending Review
Reference: f03b93cf

---

**TASK 18: Accounts System – Vietnam Payable Routing**

Restructured Vietnam payable routing so that hotels are processed through Payable 1.1 and all other services through 2.2VN, with new Request Payable and Request selected actions on 2.2VN using the existing sheet, approvals, Confirm Paids and mail thread in VND.

Payable 1.0 and 1.3 were retired for Vietnam while Malaysia, Singapore and Sri Lanka remain unchanged. A Vietnam payable map was added to each board, and super administrators can adjust the routing through a server-enforced setting.

Kind of Work: Full-Stack Development / Financial Workflow
Priority: High
Status: Completed – Deployment Pending
Reference: 89b05ba

---

**TASK 19: Accounts System – VND Paid Column on Payable Request Screens**

Added a VND Paid column with totals to the Request Payable sheet and the Payable Requests, Approve and Confirm Paids pages, displaying the VND amount entered on Payable 1.1 without converting USD values.

The amount is captured when a request is sent, so earlier requests display it as blank.

Kind of Work: Full-Stack Development / Financial Reporting
Priority: Medium
Status: Completed – Deployment Pending
Reference: 71cb3b9

---

**TASK 20: Accounts System – Invoice Travel Start Date Correction**

Corrected the invoice parser for VN42854, where an irregularly spaced departure date was not read and the hotel-range fallback overwrote the arrival date. The departure is now parsed consistently and the fallback only fills missing dates, verified offline against the original email.

A read-only scan identified 43 stored rows across approximately 38 bookings with incorrect start dates. Correction of these records and regeneration of the affected invoice PDFs await approval.

Kind of Work: Backend Development / Invoice Processing
Priority: High
Status: Completed – Data Correction Approval and Deployment Pending
Reference: 4287c17

---

**TASK 21: Accounts System – P&L and Invoice Parity Follow-Up**

Added new filters and reporting to the P&L and invoice parity checks.

Rechecked the results after the user deleted four invoices and imported six Apple System P&Ls, confirming that GST invoices in the GLK series are not duplicates.

Kind of Work: Backend Development / Financial Reconciliation
Priority: Medium
Status: Completed – Deployment Pending
Reference: 096a532

---

**TASK 22: Online Work – Daily Filing Automation**

Developed an automated daily filing script, scheduled through Windows Task Scheduler at 17:45 from Monday to Saturday, which generates the daily task list and upload text from git history and session notes and files the day in Online Work through the Connect API.

Private settings remain outside the repository, and the process skips days without commits, days already submitted, and leave or holiday dates. Filing currently operates in draft mode until it is switched to submitted.

Kind of Work: Automation / Internal Tooling
Priority: Medium
Status: Completed – Running in Draft Mode
Reference: DailyUpdated/auto/daily-filing.mjs

---

**TASK 23: Accounts System – Review and Merge of Sewmini's Pull Requests**

Reviewed and merged Sewmini's pull requests #101 and #102 into the Accounts System.

The changes included CSV and Excel P&L uploads, a full-screen toggle for the expense list, renaming Payable 1.0 to Apple Payables, B2C payable requests, and an expense modal auto-focus fix.

Kind of Work: Code Integration / Financial Reporting
Priority: High
Status: PRs Merged – Deployment Pending
References: PR #101, PR #102

---

**TASK 24: Development – Code Validation and Version Control**

Performed type checks, lint validation, PHP syntax checks, offline replays and read-only queries on live data to validate the Booking System and Accounts System changes.

Committed the Booking System changes through the automated commit job and committed and pushed the Accounts System work, while merging the reviewed pull requests. Browser testing of the updated screens remains outstanding.

Kind of Work: Development / Testing & Version Control
Priority: High
Status: Completed – Browser Testing and Deployment Pending
