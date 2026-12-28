# Daily Task Report – 19 December 2026 (Saturday)

**Owner:** Sasindu Diluranga

---

**TASK 1: Booking System – B2C Invoice Matching Correction**

Investigated and corrected an issue where every B2C order was displayed as "Not invoiced" in the bookings list. The system searched for the bare order number, whereas Accounts numbers B2C invoices with an AHS prefix and records amended orders as revisions of the first order's number.

Extended the invoice search in both the bookings list and the booking page invoice panel to cover the AHS number and, for amendments, the first order's number. The results were verified against live data using read-only checks on orders 16928, 16935, 16905 and 16937.

Kind of Work: Full-Stack Development / Invoice Integration  
Priority: High  
Status: Completed – Deployment Pending  
Reference: 178aa559

---

**TASK 2: Booking System – B2C Invoice Display in the Bookings List**

Introduced a receipt-style tab for each B2C invoice, showing the AHS number and a revision mark, with the full breakdown available on hover. B2C orders without an invoice now show a faded dashed tab, which changes once Accounts raises the invoice.

B2B and B2C Flight Portal rows remained unchanged. The changed files passed type checks, while the new display had not yet been reviewed in a browser.

Kind of Work: Frontend Development / User Interface  
Priority: Medium  
Status: Completed – Browser Testing and Deployment Pending  
Reference: 178aa559

---

**TASK 3: Booking System – Daily Operations Mail Agenda and D-7 Count Clarification**

Compared the test daily operations mail with live data and the Ops Board. The Agenda Confirmed figure of 36 out of 181 was verified as correct, and the agenda wording was aligned with the Ops Board to avoid misinterpretation of pending items.

Updated the D-7 tile to show 59 reconfirmed, 74 partly done and 48 not started, with a note explaining why the Ops Board reports 133. Splitting the figure in the Ops Board legend was proposed and remains undecided.

Kind of Work: Backend Development / Operations Reporting  
Priority: High  
Status: Completed – Deployment Pending  
Reference: 0cc361ae

---

**TASK 4: Booking System – B2B Amended Invoice Count Correction**

Identified that the B2B amended count in the daily operations mail was overstated because almost every new VN booking on 18 December received a second invoice at the same amount. Only about 4 of the 37 bookings had genuinely changed.

Revised the rule so that a booking is counted as amended only when it is re-issued on the same day with a changed amount or currency. The subject line was also clarified to separate new and same-day bookings from older amendments, while the totals continued to match the accounts mail.

Kind of Work: Backend Development / Operations Reporting  
Priority: High  
Status: Completed – Deployment Pending  
Reference: 0cc361ae

---

**TASK 5: Booking System – Morning Production Deployment**

Deployed the Booking System with every commit up to 18 December at 18:53. The two Booking System commits made later on 19 December were not included in this build.

Confirmed that the D-7 alerts and mails were working live, covering 9 bookings on 19 December.

Kind of Work: Deployment / Production Support  
Priority: High  
Status: Completed – Deployed on 19 December

---

**TASK 6: Booking System – QA Issue Rechecks**

Rechecked the QA items raised for VN42219, 16296, 16864 and VN44096, with no code changes required. Order 16296 was already set to Malaysia / Kuala Lumpur, and the deployed flight matching returned the correct results for 16864.

Confirmed that the final agenda PDF for VN42219 had been sent, although only the message text was stored at that time; future sends store the PDF. For VN44096, a QA test booking, no amendment mail was due because only the guest email had been changed.

Kind of Work: Quality Assurance / Issue Investigation  
Priority: Medium  
Status: Completed – No Code Change Required

---

**TASK 7: Booking System – Complaints and Mail Configuration Review**

Identified that the complaints and requests feature was live but its database change had not been applied, so all items continued to be filed as complaints, including 414 open WhatsApp items.

Noted that the "agenda amended" mail type had no saved To address and that three addresses on the D-7 CC list had each bounced 63 times during the day. These items were recorded for follow-up.

Kind of Work: Production Support / Configuration Review  
Priority: Medium  
Status: Review Completed – Corrective Actions Pending

---

**TASK 8: Accounts System – PNL Check & Approve for B2C Orders**

Updated the B2C list on the PNL Check & Approve page to use the same source as the B2C P&L page, as the earlier source returned no rows.

Added a comparison between the ERP P&L and the Aahaas admin dashboard's own P&L report for each order, with the option to view that report's PDF. The mapping of internal margin and sale total between the two systems was also documented. OneDrive file checks could not be tested locally because the local Microsoft Graph secret was invalid.

Kind of Work: Full-Stack Development / Financial Reporting  
Priority: High  
Status: Completed – Deployment Not Confirmed  
Reference: c251a2a

---

**TASK 9: Accounts System – Admin P&L Report Access Issue Identified**

Identified a security issue in which the admin P&L report opened without a login and displayed customer email and phone details to anyone with an order number.

Recorded the issue so that it could be raised for corrective action.

Kind of Work: Security Review / Data Protection  
Priority: Critical  
Status: Identified – Escalation Pending

---

**TASK 10: Accounts System – P&L Currency and B2C Order Version Integration**

Reviewed and merged the Accounts System updates delivered through Sewmini's pull requests #105 and #106, and merged the remote Master-Live branch into the local branch.

The changes included section-level currency handling for quotations labelled USD, support for USD-quoted bookings with sections in the destination currency, and the display of order version and amended status in the B2C P&L report and its PDF exports.

Kind of Work: Code Integration / Financial Reporting  
Priority: High  
Status: PRs Merged – Deployment Not Confirmed  
References: PR #105, PR #106, 1db34a0, df52109, 1b5b0ef

---

**TASK 11: Development – Code Validation and Version Control**

Performed type checks on the Booking System changes and read-only checks against live data to verify the invoice matching and daily mail counts.

Committed the Booking System and Accounts System changes and completed the Accounts System merges. It was noted that the message on the PNL Check & Approve commit incorrectly repeated the B2C invoice description from the Booking System.

Kind of Work: Development / Testing & Version Control  
Priority: High  
Status: Completed – Browser and Production Verification Pending  
References: 178aa559, 0cc361ae, c251a2a
