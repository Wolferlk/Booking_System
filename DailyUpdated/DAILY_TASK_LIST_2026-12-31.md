# Daily Task List — 31 December 2026 (Thursday)

**Owner:** Sasindu Diluranga
**Date:** 31 December 2026
**Written:** 31 December 2026, about 17:45, generated automatically from git history (OPS `LIVE-1.0.0v`, Accounts `Master-Live`, n8n-project `AIUIUX-V2`, Aahaas Flow `AIImproved-V5`, Online Work `main`) and Claude Code session notes. Covers commits from 10:51 to 15:25.

| Project | Branch | Work on 31 Dec |
|---|---|---|
| Booking System / OPS | `LIVE-1.0.0v` | 6 commits · about +2,731 / −245 (includes yesterday's report files, 616 lines) · pushed (level with origin) |
| Accounts System | `Master-Live` | 2 own commits + 1 merge · own work about +2,412 / −963 · pushed (level with origin) · merged work about +1,309 / −41 |
| AI Quotation / TE service (n8n-project) | `AIUIUX-V2` | No commits |
| Online Work | `main` | No commits |
| Aahaas Flow, Online Work mobile, Admin Dashboard | — | No commits |

> **Status:** All the commits listed here are pushed. **An OPS build went live at 13:54.** The notes confirm these parts as live: the Amended filter (item 3), the B2C source filter (item 4), hotel names on agendas (item 6) and the B2C cancellation watch (item 7). The login screens were not opened on the live site. The D-7 popup, Alert Auto Mail and reconfirmation count changes were committed before that build, but the notes do not confirm them as live. The airport transfer and pickup time fixes (item 8) and the new My Profile tabs (item 10) came after it and still need an OPS deploy. No Accounts deploy is recorded.
>
> **Urgent:** 190 of 501 upcoming airport drop-offs checked show two different pickup times. PDFs already sent to guests still have the wrong time (item 8).
>
> **Before any Accounts deploy:** commit `9f08587` holds a half-finished My Profile page that gives a 500 error. The notes say a fix came later, but no later commit is in today's history (item 13).

## What was done

1. **OPS — D-7 and last-minute popups** now open properly in the centre of the screen.
2. **OPS — Alert Auto Mail:** cause of the missing amendment emails found, settings screen fixed.
3. **OPS — "Amended" filter** on All Bookings. Live.
4. **OPS — B2C orders with a changed agent** stay under B2C. Live.
5. **OPS — Reconfirmation counts** now include fully reconfirmed files only.
6. **OPS — Hotel names added later** now reach the agenda. Live.
7. **OPS — B2C cancellations** from TravelQuoteGPT, including bookings confirmed again. Live.
8. **OPS — Airport transfers and pickup times** on agendas corrected.
9. **OPS — Complete QC** in two clicks, and the QC pass no longer disappears.
10. **OPS — My Profile:** Notifications and Sidebar tabs.
11. **Accounts — Invoice file handler name** fixed on View and Download.
12. **Accounts — Payable Request** mail and Excel redesigned.
13. **Accounts — My Profile:** alerts and sidebar settings, not finished in the pushed commit.
14. **Accounts — Reviewed / merged** payable request updates from `Master-Live`.
15. **OPS — Checks** on order 17179 and on vehicle and package details.

---

## 1. OPS — D-7 and last-minute popups (`d5ae8623`)

5 files · +654 / −10, including yesterday's report files

- [x] **What was wrong:** QA was right that this was not fixed yesterday. Both popups were trapped inside the thin header bar, so the title was cut off and the page behind was not dimmed.
- [x] **Fix:** both popups now open in the centre of the screen, with the whole page dimmed.
- [x] The D-7 popup has the same glow and group counts as the last-minute one.
- [x] **Both open together:** Escape closes the last-minute popup first and leaves the D-7 one showing.
- [x] Both popups were tested in an offline preview with the real header and yesterday's booking data.
- [ ] The Late files panel header should no longer shrink when the list is long. This was not tested.
- [ ] The full type-check was still running at the time of the commit. Its result is not recorded.
- [ ] **QA recheck on live:** refresh with Ctrl+F5, then edit a hotel or flight on a test booking arriving within 7 days. The popup should appear within about a minute.

If it does not appear, someone may already have clicked "Acknowledge all", which clears it for everyone who can see those bookings. Muting the last-minute popup on a browser also mutes the D-7 one.

## 2. OPS — Alert Auto Mail, "Amended after agenda confirm" (`a73e34cd`)

6 files · +292 / −16, shared with item 7

- [x] **What was wrong:** email sending works, but the team address was never saved for this alert. The screen still showed a green "Live", and the only Save button was out of view.
- [x] **Save bar:** "You have unsaved changes" with a Save button now stays in view.
- [x] **Status:** with no To address, it shows an amber "File handler only".
- [x] **Skip test bookings** can now be switched on or off for this alert.
- [x] Hidden characters in pasted addresses are removed, as they can make emails bounce.
- [x] Typing and saving an address worked on the settings card with sample data. No real email was sent.
- [ ] **Someone must save the address:** Settings → Alert Auto Mail → Amended after agenda confirm. Type it in To, press Enter, then click **Save changes** at the top.
- [ ] **QA retest:** confirm the agenda on a booking not marked as a test, change something small, then check Recent alert mails.

## 3. OPS — "Amended" filter on All Bookings (`39661aa8`)

21 files · +656 / −77, shared with items 4, 5 and 6

- [x] **New filter:** all amended, Apple System, waiting to apply, Aahaas order, or after agenda confirm.
- [x] Each row shows the reason, and the Excel export and print list follow the filter.
- [x] **Real changes only:** an Apple System update counts when dates, passengers, guest name, total, hotels or itinerary really differ. Wording changes do not count.
- [x] On today's data it finds 592 of 8,027 bookings.
- [x] **Live** since 13:54.
- [ ] Apple System amendments before 25 November 2026 are not listed, because the log starts then.
- [ ] The Excel and PDF exports still ignore the separate AS updates and Agenda filters. Seen, not changed.

## 4. OPS — B2C orders with a changed agent (`39661aa8`)

- [x] **What was wrong (17197):** its agent was changed from "Aahaas B2C" to "Swiggy Crew". The Source filter looked only at the agent name, so the order moved to B2B.
- [x] **Eight other bookings had the same problem:** 14417, 14429, 14481, 15025, 15026, 15058, 15091 and 15476.
- [x] **Fix:** All Bookings now recognises an Aahaas order by its import record. This covers the list, top cards, agent list, Excel export and the "Aahaas B2C" tag.
- [x] No booking data was changed. The agent on 17197 stays "Swiggy Crew".
- [x] **Live** since 13:54.
- [ ] The daily update, sales report, drive log and feedbacks still count these 9 bookings as B2B.

## 5. OPS — Reconfirmation counts (`39661aa8`)

- [x] **What was wrong:** the D-7 headline showed 99 of 115 as done, but only 30 were fully reconfirmed. 54 had only a delay reason.
- [x] **New rule:** only fully reconfirmed files count as done. Partly done files are shown beside the total, and a delay reason alone counts as pending.
- [x] The same rule is used in the report mail, Excel, preview, Ops Board ring and drill-down.
- [x] **B2B amended:** a switch of currency alone no longer counts as an amendment (IS49822, IS49827).
- [ ] The notes still mark this as not deployed, although its commit was seen in the 13:54 build. Check the live board.
- [ ] The automatic report worker needs the new build too.
- [ ] The D-10 "Completed" figure in the mail still accepts either signal.

## 6. OPS — Hotel names added later now reach the agenda (`39661aa8`, summary in `c3231887`)

- [x] **What was wrong (VN44381):** the hotel names were saved, but all 5 activity cards still said "Guest's own arrangement".
- [x] **Cause 1, timing:** the names were saved 3 seconds before the AI agenda, which had started without them.
- [x] **Cause 2, wording:** OPS only replaced the exact word "Hotel", not "Hanoi Hotel", "Kandy" or "Guest's own arrangement". IS49831, VN43155 and VN43215 had the same problem.
- [x] **Fix:** these general words are now replaced, and names added while the AI is working are applied straight after.
- [x] Names added through Tour Missing Details now reach the agenda too.
- [x] If it is unclear which hotel a line means, it is left as it is. Confirmed agendas are not changed.
- [x] All 9 test cases passed, and the rules were checked against all upcoming bookings.
- [x] **Live** since 13:54.
- [ ] The full save was not tested on a running system.
- [ ] **Old agendas are not repaired by the deploy:** 261 upcoming agendas have general wording although a hotel name is on file, and 89 of them are confirmed.
- [ ] Two cases are not covered yet: the manual Generate button's timing, and the B2C own-stay sync.

## 7. OPS — B2C cancellations from TravelQuoteGPT (`a73e34cd`)

- [x] **Cancellation watch is live:** it had sent 7 bookings to Accounts for approval by today.
- [x] **What was missing (17214):** a booking cancelled and then confirmed again in TravelQuoteGPT did not come back in OPS.
- [x] **Fix:** if Accounts has not approved the cancellation yet, the request is withdrawn, the previous status returns and the approvers are emailed.
- [x] If the cancellation is already approved, the booking stays cancelled with a note.
- [x] 17214 was last left as cancelled in TravelQuoteGPT, so its pending cancellation in OPS is correct.
- [x] **Live** since 13:54.
- [ ] The put-back has not been seen working on the live site yet.

## 8. OPS — Airport transfers and pickup times (`fa7010a9`)

20 files · +202 / −42

- [x] **Transfer shown twice (17197):** QA was right. OPS added the Hanoi airport transfer twice, on 8 and 11 January. Abdul Hameed deleted the two extra rows by hand at 09:30.
- [x] **Cause:** the product is called "Hanoi Airport – Hanoi Centre or Vice Versa", so OPS could not tell the direction and added it again.
- [x] **Fix:** OPS now matches it to the transfer already on the agenda for that day and airport. A transfer that is really missing is still added.
- [x] **Pickup time (17197):** 02:20 is correct, 4 hours before the 06:20 international flight. The AI had written 03:20 in the text.
- [x] **Many bookings affected:** 190 of 501 upcoming airport drop-offs checked (31 December to 31 March) show two different times. On VN43845 the column says 02:55 and the text says 11:30.
- [x] **Fix:** the text now follows the time column in new agendas, PDFs, Word files, the guest portal and driver messages.
- [x] Checks passed for both fixes, and all 190 times come out right. A 17197 agenda PDF made locally shows 2:20 AM everywhere.
- [ ] **Not live yet:** needs an OPS deploy. It was not tested with a new AI agenda or on the live site.
- [ ] **PDFs already sent to guests still have the wrong time.**
- [ ] About 20 upcoming duplicate rows need checking, for example on 17142, 17170 and 17189. They are not removed automatically.
- [ ] The agenda edit screen shows the old text until someone saves it. Confirmed agendas keep the old text on that screen.

## 9. OPS — Complete QC in fewer clicks (`c3231887`)

9 files · +28 / −17

- [x] **What was wrong:** going from Draft to QC2 Pass took 10 clicks by hand. The Complete QC button does it in 2, but staff were not using it.
- [x] **Fix:** the button is now first in the Workflow row and labelled "2 clicks".
- [x] The QC pass no longer disappears after the booking moves to In Progress.
- [x] GT_TE_USER can now use the steps that refused that role.
- [ ] The notes mark this as not deployed.
- [ ] **Decision needed:** BT_USER, GT_USER, GT_VN_USER and AC_USER are allowed to do "Client Confirmed" in the workflow, but the server refuses them, so their run stops there.

Complete QC marks drivers and tickets as done without checking them, and sends the QC1 and QC2 guest messages.

The commit message describes the hotel name fix (item 6), but the files in this commit are the QC changes.

## 10. OPS — My Profile: Notifications and Sidebar tabs (`71dbfc25`)

18 files · +899 / −83

- [x] **Notifications tab:** each user can switch these on or off:

| Alert | What can be switched |
|---|---|
| Last-minute bookings | Pop-up, sound |
| D-7 amendments | Pop-up, sound |
| Changed after agenda confirmed | Pop-up, side cards |
| Apple System import failed | Pop-up |
| Notes and reminders | Reminder cards, new note cards, sound |
| Team chat | Message pop-up, sound |
| Icons at the top | Traveller alerts bell, late bookings, updated B2C bookings, OPS AI button |

- [x] **Sidebar tab:** show or hide pages and sections, and change their order by dragging or with the arrows. "Back to standard" resets everything.
- [x] The last-minute and D-7 counts in the header can never be hidden.
- [x] Hidden pages can still be found in the menu search.
- [x] GT_VN_USER can now open My Profile.
- [x] Working locally.
- [ ] **Not live yet:** needs an OPS deploy.

## 11. Accounts — File handler name on invoices (`27019c9`)

4 files · +96 / −13

- [x] **What was wrong:** the invoices for VN44375 and VN44379 showed "getquote mmt", although the system already had the right names (Hariprasath and Akash Kumar).
- [x] **Likely cause:** the server could not replace the saved PDF, so it showed the old one without an error. The same result was seen locally.
- [x] **Fix:** View and Download now always show the newly built invoice.
- [x] **Revised invoices:** if the name is missing, it is taken from another version of the same booking (for example VN43557 R3).
- [ ] **Not live yet:** needs an Accounts deploy. No database migration is needed for this fix.
- [ ] The "all versions" ZIP uses the same fix but was not tested.
- [ ] The cause is not confirmed, because the live server log has not been checked.

## 12. Accounts — Payable Request mail and Excel (`9f08587`)

25 files · +2,316 / −950, shared with item 13

- [x] **Why the Excel looked empty (PR-2612-0014):** the data was there, but the long title had stretched the first column so far that the first screen was blank. This is the most likely cause, as the copy received was not opened.
- [x] **New Excel:** coloured boxes at the top for To process, On hold, Requested, Approved and Paid, then separate Process and Hold tables with totals.
- [x] **Paid, rejected and withdrawn lines** have their own tables. Before, a paid line still showed under "release now", which could have led to paying it twice.
- [x] **New mail:** the amount and a **Review & approve** button at the top, a bar for process and hold, and the full table below.
- [x] Requests of up to 6 lines also show a card for each booking.
- [x] Approved, rejected, amended, withdrawn and paid mails use the same design.
- [x] If the Excel cannot be created, the mail is marked as failed and can be resent.
- [ ] **Not live yet:** the live site sends the old mail until Accounts is deployed. No real email was sent.
- [ ] If the new file still looks empty, the received file is needed to check it.

## 13. Accounts — My Profile: alerts and sidebar (`9f08587`)

- [x] **Alerts & popups** and **My sidebar** settings started: order, hide and favourite pages.
- [x] All sidebar links now come from one list, which Page Master also uses.
- [x] Profile photos were all missing because their link had been lost. It is restored, but not checked with a real photo.
- [ ] **Do not deploy `9f08587` alone:** My Profile gives a 500 error in that commit. The notes say the fix came later, so make sure it is committed and included.
- [ ] **Database migration needed** for these settings. Without it, pages open but saving fails.
- [ ] **To confirm:** only super admins can take an alert out of the bell, and urgent alerts still pop up for staff. This rule has not been approved yet.

## 14. Accounts — Reviewed / merged (`4487e33`)

12 files · +1,309 / −41

- [x] Merged the latest `Master-Live` from GitHub. The files cover payable request history, a payable sheet export, the requests and paid pages, and the dark theme.

The material does not name the author of the merged work.

## 15. OPS — Checks with no code change

- [x] **Order 17179 "not shown in All Bookings":** its payment link is still unpaid, so it never became an OPS booking. The number QA meant was 17197 (item 4).
- [x] **January 2027 arrivals match:** 757 shown + 64 hidden Agent Portal + 39 hidden tests = 860 in the database.
- [x] **Vehicle and package details on documents** are confirmed live since yesterday's build of about 17:45.
- [ ] 26 orders have a paid link but no order lines and no OPS booking (for example 17087 and 16919). Some look like tests.
- [ ] **Decision needed:** 14 of 35 orders checked have a transfer with the vehicle left out, because the quotation and order disagree (22 lines).

---

## Still to do

**Urgent**

- [ ] Deploy OPS so the pickup time and duplicate transfer fixes go live (item 8).
- [ ] Check which guests were already sent a PDF with the wrong pickup time.
- [ ] Check the roughly 20 upcoming duplicate transfer rows, including 17142, 17170 and 17189.

**Deploys**

- [ ] OPS: the same deploy carries the My Profile tabs (item 10). Afterwards, check that the D-7 popup, Alert Auto Mail, reconfirmation counts and Complete QC changes are live.
- [ ] OPS: update the automatic report worker to the new build.
- [ ] Accounts: commit the My Profile fix, run the migration, then deploy items 11 to 13.

**Settings and checks**

- [ ] Save the team address for "Amended after agenda confirm", then ask QA to retest.
- [ ] Ask QA to recheck the D-7 popup on the live site.
- [ ] Complaints mail list: three addresses pasted with a hidden character need retyping. This was still open on 30 December.
- [ ] Check the live Accounts log for the cause of the old invoice PDFs.
- [ ] Look into the 26 paid orders with no OPS booking.

**Decisions needed**

- [ ] Which roles may do "Client Confirmed" in Complete QC (item 9).
- [ ] Who may switch off Accounts alerts (item 13).
- [ ] What to show when the quotation and order vehicles disagree (item 15).

**Known gaps**

- [ ] 261 upcoming agendas still have general hotel wording, 89 of them confirmed.
- [ ] Daily update, sales report, drive log and feedbacks still count the 9 renamed B2C orders as B2B.
