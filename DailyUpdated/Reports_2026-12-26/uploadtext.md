# Daily Task Report – 26 December 2026 (Saturday)

**Owner:** Sasindu Diluranga

---

**TASK 1: Booking System – Apple System Amendment Synchronization Delay Correction**

Investigated and corrected delays in Apple System amendments reaching the Booking System. The field used by the 15-minute job to remember booking versions had filled up on 13 December, so amendments to newer bookings waited for the 04:30 daily check unless the guest was arriving within 10 days.

Following the correction, normal amendments are expected to reach the system in about 15 minutes for any arrival date. False updates with unchanged values were also stopped, and guest email now follows the Apple System where it originally came from there. All 15 synchronization checks passed on an in-memory test database.

Kind of Work: Backend Development / API Integration  
Priority: Critical  
Status: Completed – Deployed on 26 December  
Reference: dccd31ef

---

**TASK 2: Booking System – Automatic Application of Apple System Agent Changes**

Investigated booking VN44260, where an amendment was detected within minutes but held because the agent had changed. Updated the rule so that normal agent changes apply automatically, which will release VN43878, VN42293 and VN44226.

Changes to Al Mousim Travel & Tours continue to wait for approval with an explanatory note, as it is the default agent on the Apple System save screen and the change may not be genuine. The rule was tested on sample cases but not against the live Apple System.

Kind of Work: Backend Development / Booking Synchronization  
Priority: High  
Status: Completed – Deployment Pending  
Reference: 9d794cab

---

**TASK 3: Booking System – TravelQuoteGPT Amendment Synchronization for Tickets and Flights**

Corrected the handling of TravelQuoteGPT amendments so that tickets and the customer's own flights follow the amended order. Tickets are now created, updated or switched off to match the live order, and removed tickets that have not been touched are deactivated and marked rather than deleted.

Prevented Update Booking from doubling carried-over tickets, excluded deactivated tickets from mobile tickets, and added quotation number tracking to the version history.

Kind of Work: Backend Development / API Integration  
Priority: High  
Status: Completed – Deployment Pending  
Reference: 03a45990

---

**TASK 4: Booking System – Agenda Rebuild Control for Amended TravelQuoteGPT Orders**

Implemented agenda updates for amended TravelQuoteGPT orders. An agenda is rebuilt only when nobody has edited it; otherwise, it is retained and the amendment notice states that a manual update is required.

Agendas created before the deployment cannot be recognized as unedited, so they are retained and flagged for staff.

Kind of Work: Backend Development / Agenda Automation  
Priority: High  
Status: Completed – Deployment Pending  
Reference: 03a45990

---

**TASK 5: Booking System – Consistent Movement Times Across Agenda and Tour Confirmation**

Investigated booking VN43582, where the times in the guest's agenda and the Tour Confirmation did not agree. The review identified missing times on SIC rows with a pickup window, an agenda print page that ignored the configured airport rules, and leisure days printed with an 8:00 AM time.

Introduced one shared time rule for the agenda page, PDF, Word file and Tour Confirmation. The edit log now also records the pickup from and until values.

Kind of Work: Full-Stack Development / Document Generation  
Priority: High  
Status: Completed – Deployment Pending  
Reference: 03a45990

---

**TASK 6: Booking System – TravelQuoteGPT Agent Details and Booking Source Display**

Resolved a QA issue where TravelQuoteGPT bookings showed only "Aahaas B2C" instead of the actual agent. The agency and contact name now appear under Agent / Tour Operator, with email and phone in Agent Contact. The details are display only, and staff can use Copy to form when they wish to save them.

Added a booking source badge to the OPS Board rows, the expanded list, and the CSV and Excel exports. The agent lookup was checked against real bookings.

Kind of Work: Full-Stack Development / Operations Management  
Priority: High  
Status: Completed – Deployment Pending  
Reference: ec5b9ec3

---

**TASK 7: AI Quotation – Amendment Number Display Enhancement**

Updated TravelQuoteGPT to show the previous amendment number struck through before the new one, on both the open trip and the quotation cards.

The display was verified in a preview using typed-in order numbers and has not yet been tried in a browser with live orders.

Kind of Work: Frontend Development / Quotation Management  
Priority: Medium  
Status: Completed – Deployment Pending  
Reference: 2f2df57d

---

**TASK 8: Booking System – Agenda Settings Panel with Change History**

Developed a settings panel, opened from a gear icon in the agenda toolbar, containing 21 agenda rules in four groups. Each rule shows its current value and default, with a one-click reset. Agendas continue to generate as before until a rule is edited.

Added a History tab recording who made each change, the old and new values, the reason and the booking, together with an Undo option. Staff with agenda access can view the settings, while only Super Admins can change them.

Kind of Work: Full-Stack Development / Agenda Automation  
Priority: High  
Status: Completed – Deployment Pending  
Reference: 42cf75b7

---

**TASK 9: Booking System – Hide SIC Option for Hotels Without SIC Transfers**

Added a setting that prevents SIC Tour and SIC Transfer from being offered for listed hotels without SIC transfers. A separate switch makes new agendas use private transfers at those hotels.

Both options are OFF by default, and saved agenda lines are never changed. The function was tested with sample data, and management confirmation is to be obtained before the list is turned ON.

Kind of Work: Full-Stack Development / Agenda Automation  
Priority: Medium  
Status: Completed – Deployment Pending  
Reference: 42cf75b7

---

**TASK 10: Booking System – B2B Agent Portal Filter in All Bookings**

Added a B2B Agent Portal switch to All Bookings, with these bookings hidden by default and the number of hidden bookings displayed. The list, top cards, agent counts, Excel download and print or PDF list all follow the switch.

Hidden bookings remain available through search results and the "B2C — Flight Portal" source filter.

Kind of Work: Full-Stack Development / Operations Management  
Priority: Medium  
Status: Completed – Deployment Pending  
Reference: 42cf75b7

---

**TASK 11: Booking System – Guest Email Disabled by Default on B2B Flight-Only Bookings**

Investigated booking 17104 and found that the flight-only rule turned off only messages and AI calls because it predated the standard Guest email switch. New flight-only bookings will now have messages, AI calls and guest email all turned off from import.

After deployment, the regular import check will turn guest email off once on existing bookings, and staff can turn it back on. A direct update for 333 existing bookings was also prepared with a backup and row-count safeguard, but it has not been run and is awaiting approval.

Kind of Work: Backend Development / Guest Communication  
Priority: High  
Status: Completed – Deployment and Data Update Approval Pending  
References: ade57db8, 688bbcbe

---

**TASK 12: Booking System – WhatsApp Inbox Search Correction**

Corrected the WhatsApp inbox search, which treated any number-only text as a phone number and could not find the 1,160 number-only files. Search now finds bookings by order number, quotation number, amendment order number, invoice number, and VN file number without the prefix.

Improved the results by placing the exact file first, showing a note for bookings without a phone number, and offering an Open chat option for chats hidden by the number filter.

Kind of Work: Full-Stack Development / Guest Communication  
Priority: High  
Status: Completed – Deployment Pending  
References: bf741639, fe8e432f

---

**TASK 13: Booking System – Multiple Booking Files per WhatsApp Number**

Updated the trip panel beside the WhatsApp chat to show every file linked to a number. Its booking switcher had used an older lookup that could miss files in 15 chats, and it now uses the same lookup as the chat header.

A read-only check of 504 chats identified 43 with more than one file and confirmed that the rules find every file.

Kind of Work: Full-Stack Development / Guest Communication  
Priority: Medium  
Status: Completed – Deployment Pending  
References: bf741639, fe8e432f

---

**TASK 14: Booking System – Daily Report Upcoming Count Alignment and Breakdown**

Investigated a QA finding that the daily report showed 1,357 upcoming bookings while All Bookings showed 1,306. The main cause was that All Bookings had begun hiding B2B Agent Portal flights while the report had not, with a time gap of about five hours also contributing.

Aligned the report's counting method with the page and added a breakdown by status, country and channel to the email and Excel file. A replica check returned 1,308 bookings against 1,306 on the page minutes earlier.

Kind of Work: Backend Development / Operational Reporting  
Priority: High  
Status: Completed – Deployment and Worker Reload Pending  
Reference: afebe36b

---

**TASK 15: Booking System – Application Version Display in Sidebar**

Added a version line under Sign out showing the application version and build time in Sri Lanka time. The last number updates automatically from the commit count, and the release number was raised from 1.0.6 to 1.1.

Two builds of a small sample application showed the correct version. The full Booking System has not yet been built with this change.

Kind of Work: Frontend Development / Release Management  
Priority: Low  
Status: Completed – Deployment Pending  
Reference: afebe36b

---

**TASK 16: Accounts System – Detailed P&L Exchange Rate and GST Correction**

Corrected the Detailed P&L, where the exchange rate, sub total and GST lines were missing for invoices raised up to 23 November 2026. These invoices had saved their calculation details in a different format that the P&L could not read.

The P&L now reads both formats and shows the sub total, CGST, SGST, total including GST, exchange rate, amount received and balance, without requiring data repair. MakeMyTrip continues to show no rate as requested by QA, and hand-edited invoices use the edited total with the rate labelled "as first raised".

Kind of Work: Full-Stack Development / Financial Reporting  
Priority: High  
Status: Completed – Deployment Not Confirmed  
Reference: 49ac0bb

---

**TASK 17: Accounts System – Cheque Management Integration**

Reviewed and merged Sewmini's pull request #115, which introduced cheque management. The changes allow users to upload, review and release cheques with AI assistance, supported by search, filters and a details workspace.

The pull request also included an OTP email template for cheque release and verification, and a new database migration whose execution has not been confirmed.

Kind of Work: Code Integration / Financial Management  
Priority: High  
Status: PR Merged – Deployment and Migration Not Confirmed  
References: PR #115, e3dc696, d917c31

---

**TASK 18: Booking System – QA Rechecks for Day Plans and Sri Lanka Files**

Rechecked the day plan pickup wording reported on VN43244 and confirmed that both earlier fixes are live. "Arranged separately" appeared in 18 plans from 19 to 25 December, and the one remaining leisure row showing Pick-up was correct because a vendor driver was assigned.

Reviewed the report of TravelQuoteGPT Sri Lanka files missing from the Booking System. Of 189 confirmed orders since 20 November, only 16626, 16799 and 16825 were missing, all car-only trips that were over before or around the 21 December deployment. Four other bookings were identified as having no country set and require the Detect destination function.

Kind of Work: Quality Assurance / Data Investigation  
Priority: Medium  
Status: Completed – No Code Change Required

---

**TASK 19: Development – Code Validation and Version Control**

Performed type checks, sample-data tests, and read-only checks on live data across the day's changes. Three existing checks in TravelQuoteGPT fail with or without the current change, and no new screen has been recorded as tried in the running application.

Committed and pushed all Booking System, Accounts System and AI Quotation changes, with each branch level with its remote. Browser checks and a QA retest are to follow the pending deployments.

Kind of Work: Development / Testing & Version Control  
Priority: High  
Status: Completed – Production Verification Pending
