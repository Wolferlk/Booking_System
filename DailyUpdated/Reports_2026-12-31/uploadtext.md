# Daily Task Report – 31 December 2026 (Thursday)

**Owner:** Sasindu Diluranga

---

**TASK 1: Booking System – D-7 and Last-Minute Popup Display Correction**

Corrected an issue reported by QA where the D-7 amendment and last-minute booking popups were confined inside the header bar, leaving the title cut off and the page behind undimmed. Both popups now open in the centre of the screen with the whole page dimmed.

Aligned the D-7 popup design with the last-minute popup, including group counts, and defined the closing order when both are open. The popups were tested in an offline preview, and a QA recheck on the live site remains pending.

Kind of Work: Frontend Development / Alerts and Notifications
Priority: High
Status: Completed – Live Verification Pending
Reference: d5ae8623

---

**TASK 2: Booking System – Alert Auto Mail Settings Correction**

Investigated missing "Amended after agenda confirm" emails and established that email sending was working, but the team address had never been saved for this alert. The screen had still displayed a "Live" status while the only Save button was out of view.

Added a save bar that remains in view, an accurate status when no To address is set, a control for skipping test bookings, and removal of hidden characters from pasted addresses. The team address must still be saved in the settings before QA can retest.

Kind of Work: Full-Stack Development / Email Automation
Priority: High
Status: Completed – Live Verification Pending
Reference: a73e34cd

---

**TASK 3: Booking System – Amended Filter on All Bookings**

Introduced an Amended filter on All Bookings covering all amended bookings, Apple System updates, updates waiting to apply, Aahaas order changes, and amendments made after agenda confirmation. Each row displays the reason, and the Excel export and print list follow the filter.

Restricted Apple System amendments to real changes in dates, passengers, guest name, total, hotels or itinerary, so that wording changes are not counted. The filter identified 592 of 8,027 bookings on the day's data.

Kind of Work: Full-Stack Development / Booking Management
Priority: High
Status: Completed – Deployed on 31 December
Reference: 39661aa8

---

**TASK 4: Booking System – B2C Source Classification for Orders with a Changed Agent**

Corrected an issue where order 17197 moved to B2B after its agent was changed, because the Source filter relied only on the agent name. Eight other bookings were found to have the same problem.

Updated All Bookings to recognise Aahaas orders by their import record across the list, top cards, agent list, Excel export and B2C tag. No booking data was changed. The daily update, sales report, drive log and feedbacks still count these nine bookings as B2B.

Kind of Work: Backend Development / Data Accuracy
Priority: High
Status: Completed – Deployed on 31 December
Reference: 39661aa8

---

**TASK 5: Booking System – Reconfirmation Count Accuracy**

Corrected the D-7 reconfirmation headline, which showed 99 of 115 files as done although only 30 were fully reconfirmed. Only fully reconfirmed files now count as done, partly completed files are shown separately, and files with only a delay reason remain pending.

Applied the same rule to the report mail, Excel, preview, Ops Board ring and drill-down. A change of currency alone is also no longer counted as a B2B amendment.

Kind of Work: Backend Development / Operations Reporting
Priority: High
Status: Completed – Live Verification Pending
Reference: 39661aa8

---

**TASK 6: Booking System – Hotel Name Synchronization with Agendas**

Resolved an issue identified on booking VN44381, where hotel names had been saved but the agenda activities still displayed general wording. The causes were the timing of AI agenda generation and limited recognition of general hotel descriptions.

Updated the agenda process to replace general hotel wording and apply names added while the AI is working, including those entered through Tour Missing Details. All nine test cases passed. Existing agendas are not repaired automatically, and 261 upcoming agendas still contain general wording.

Kind of Work: Backend Development / Agenda Automation
Priority: High
Status: Completed – Deployed on 31 December
References: 39661aa8, c3231887

---

**TASK 7: Booking System – B2C Cancellation and Reconfirmation Handling**

Extended the TravelQuoteGPT cancellation watch to handle bookings that are cancelled and then confirmed again, after order 17214 showed that such bookings did not return in the Booking System.

Where Accounts has not yet approved the cancellation, the request is now withdrawn, the previous status is restored and the approvers are emailed. Bookings with an approved cancellation remain cancelled with a note. The restoration process has not yet been observed on the live site.

Kind of Work: Backend Development / API Integration
Priority: High
Status: Completed – Deployed on 31 December
Reference: a73e34cd

---

**TASK 8: Booking System – Duplicate Airport Transfer Correction**

Investigated order 17197, where the Hanoi airport transfer was added twice because the product name did not indicate a direction of travel.

Enhanced the matching process to recognise a transfer already on the agenda for the same day and airport, while still adding transfers that are genuinely missing. Approximately 20 upcoming duplicate rows require manual checking, as they are not removed automatically.

Kind of Work: Backend Development / Agenda Automation
Priority: High
Status: Completed – Deployment Pending
Reference: fa7010a9

---

**TASK 9: Booking System – Airport Pickup Time Consistency Correction**

Identified that 190 of 501 upcoming airport drop-offs checked showed two different pickup times, because the time written in the AI-generated text did not match the time column.

Updated new agendas, PDFs, Word files, the guest portal and driver messages so that the text follows the time column. Checks confirmed that all 190 times are corrected by the change. PDFs already sent to guests still contain the wrong time and require follow-up.

Kind of Work: Backend Development / Agenda and Document Generation
Priority: Critical
Status: Completed – Deployment Pending
Reference: fa7010a9

---

**TASK 10: Booking System – Complete QC Workflow Simplification**

Improved access to the Complete QC function, which takes a booking from Draft to QC2 Pass in two clicks instead of ten manual clicks. The button is now placed first in the Workflow row and clearly labelled.

Corrected an issue where the QC pass disappeared after a booking moved to In Progress, and enabled GT_TE_USER to use the steps that had previously refused that role. A decision is still required on which other roles may perform the Client Confirmed step.

Kind of Work: Full-Stack Development / Workflow Management
Priority: Medium
Status: Completed – Live Verification Pending
Reference: c3231887

---

**TASK 11: Booking System – My Profile Notification Preferences**

Developed a Notifications tab in My Profile that allows each user to switch individual popups, sounds, cards and header icons on or off. The settings cover booking alerts, agenda changes, Apple System import failures, notes, reminders and team chat.

Ensured that the last-minute and D-7 counts in the header cannot be hidden, and enabled GT_VN_USER to open My Profile. The feature was confirmed as working locally.

Kind of Work: Full-Stack Development / User Preferences
Priority: Medium
Status: Completed – Deployment Pending
Reference: 71dbfc25

---

**TASK 12: Booking System – My Profile Sidebar Customization**

Developed a Sidebar tab in My Profile that allows users to show or hide pages and sections and change their order by dragging or using arrows.

Included an option to restore the standard layout and kept hidden pages available through the menu search. The feature was confirmed as working locally.

Kind of Work: Full-Stack Development / User Interface
Priority: Medium
Status: Completed – Deployment Pending
Reference: 71dbfc25

---

**TASK 13: Accounts System – Invoice File Handler Name Correction**

Corrected an issue where the invoices for VN44375 and VN44379 displayed an incorrect file handler name although the system held the right names. The likely cause was an older saved PDF that the server could not replace, which remains to be confirmed from the live server log.

Updated View and Download to always present the newly built invoice. For revised invoices with a missing name, the name is now taken from another version of the same booking.

Kind of Work: Backend Development / Invoice Management
Priority: High
Status: Completed – Deployment Pending
Reference: 27019c9

---

**TASK 14: Accounts System – Payable Request Excel Redesign**

Investigated a report that the Excel file for PR-2612-0014 appeared empty and found that the data was present. The most likely cause was a long title that had stretched the first column and left the first screen blank.

Redesigned the file with summary boxes, separate Process and Hold tables with totals, and dedicated tables for paid, rejected and withdrawn lines. This removes paid lines from the release section, where they could have led to duplicate payment.

Kind of Work: Backend Development / Financial Reporting
Priority: High
Status: Completed – Deployment Pending
Reference: 9f08587

---

**TASK 15: Accounts System – Payable Request Mail Redesign**

Redesigned the payable request mail to present the amount and a Review & approve button at the top, followed by a process and hold summary and the full table. Requests of up to six lines also display a card for each booking.

Applied the same design to approved, rejected, amended, withdrawn and paid mails. If the Excel file cannot be created, the mail is now marked as failed and can be resent. No real email was sent during testing.

Kind of Work: Full-Stack Development / Email Automation
Priority: High
Status: Completed – Deployment Pending
Reference: 9f08587

---

**TASK 16: Accounts System – My Profile Alerts and Sidebar Settings**

Started the development of alert, popup and sidebar settings in My Profile, including page order, hidden pages and favourites. Consolidated all sidebar links into one list that is also used by Page Master, and restored the missing profile photo link, which has not yet been checked with a real photo.

The pushed commit contains an unfinished My Profile page that returns a 500 error and must not be deployed alone. The later fix mentioned in the notes must be confirmed as committed, and a database migration is required before the settings can be saved.

Kind of Work: Full-Stack Development / User Preferences
Priority: High
Status: In Progress – Fix Commit and Migration Pending
Reference: 9f08587

---

**TASK 17: Accounts System – Payable Request Updates Integration**

Reviewed and merged the latest Accounts System updates from the Master-Live branch.

The merged changes covered payable request history, a payable sheet export, the requests and paid pages, and the dark theme.

Kind of Work: Code Integration / Financial Management
Priority: Medium
Status: Merged – Deployment Not Confirmed
Reference: 4487e33

---

**TASK 18: Booking System – Order and Booking Data Investigations**

Investigated the report that order 17179 was not shown in All Bookings and confirmed that its payment link was still unpaid, so it had never become a booking. Also reconciled the January 2027 arrivals, with all 860 database records accounted for.

Confirmed that vehicle and package details on documents were live. The checks also identified 26 orders with a paid link but no order lines or booking, and 14 of 35 orders checked with a vehicle omitted because the quotation and order disagreed. These matters require further review.

Kind of Work: Data Investigation / Operations Support
Priority: Medium
Status: Completed – Follow-Up Actions Pending

---

**TASK 19: Development – Code Validation and Version Control**

Performed offline popup previews, agenda test cases, pickup time and transfer checks, a sample-data review of the mail settings screen, and local document generation. The result of the full type-check for the popup changes was not recorded, and several changes still require verification on the live site.

Committed and pushed six Booking System commits and two Accounts System commits, together with one Accounts System merge. A Booking System build went live at 13:54, while later Booking System changes remain pending deployment and no Accounts System deployment was recorded.

Kind of Work: Development / Testing & Version Control
Priority: High
Status: Completed – Production Verification Pending
