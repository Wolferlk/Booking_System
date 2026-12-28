# Daily Task List — 26 December 2026 (Saturday)

**Owner:** Sasindu Diluranga
**Date:** 26 December 2026
**Written:** 26 December 2026, about 17:45, generated automatically from git history (OPS `LIVE-1.0.0v`, Accounts `Master-Live`, n8n-project `AIUIUX-V2`, Aahaas Flow `AIImproved-V5`, Online Work `main`) and Claude Code session notes. Covers commits from 10:30 to 15:59.

| Project | Branch | Work on 26 Dec |
|---|---|---|
| Booking System / OPS | `LIVE-1.0.0v` | 10 commits · about +2,940 / −460 · pushed (level with origin) |
| Accounts System | `Master-Live` | 1 own commit + 2 merges · own work +26 / −2 · pushed (level with origin) · PR #115 (Sewmini, 1 commit, +4,668 / −1) reviewed / merged |
| AI Quotation / TE service (n8n-project) | `AIUIUX-V2` | 1 commit · +64 / −3 · pushed (level with origin) |
| Online Work | `main` | No commits |
| Aahaas Flow, Online Work mobile, Admin Dashboard | — | No commits |

> **Status:** Everything is committed and pushed. The only work from today recorded as live is the **15-minute Apple System amendment check** (item 1, `dccd31ef`). The rest is **not recorded as deployed**, so QA may still see the old behaviour. Testing was mostly type checks, sample data and read-only checks on live data. No new screen is recorded as tried in the running app. **Waiting for a decision:** switching Guest email off now on 333 existing flight-only bookings (item 7).

## What was done

1. **OPS — Apple System amendments** arriving late, and agent changes being held (VN44260).
2. **OPS — TravelQuoteGPT amendments:** tickets, own flights and agenda now follow the amended order.
3. **OPS and TravelQuoteGPT — Three QA issues:** agent details, booking source and amendment numbers.
4. **OPS — Same movement times** on the agenda and the Tour Confirmation (VN43582).
5. **OPS — Agenda settings gear**, with a "Hide SIC" hotel list and change history.
6. **OPS — All Bookings:** B2B Agent Portal bookings hidden by default.
7. **OPS — Guest email OFF by default** on B2B flight-only bookings (17104).
8. **OPS — WhatsApp inbox:** search finds B2C / TravelQuoteGPT files, and the trip panel shows every file on a number.
9. **OPS — Daily report:** Upcoming count matched to All Bookings, with a breakdown.
10. **OPS — Version line** in the sidebar.
11. **Accounts — Detailed P&L:** missing exchange rate, sub total and GST lines.
12. **Accounts — Reviewed / merged** PR #115, cheque management (Sewmini).
13. **QA rechecks** (no code change).

---

## 1. OPS — Apple System amendments (`dccd31ef`, `9d794cab`)

6 files · +130 / −182

- [x] **Why amendments were late:** the field where the 15-minute job remembers booking versions filled up on 13 December. Amendments to newer bookings then waited for the 04:30 daily check, unless the guest was arriving within 10 days. VN44244 was amended at 15:13 on 25 December and updated in OPS at 04:35 the next day.
- [x] **Fix:** normal amendments should now reach OPS in about 15 minutes, for any arrival date. This is live.
- [x] **Guest email:** follows the Apple System if it originally came from there. If it was typed in OPS or imported before the deploy, staff choose Take or Keep on the booking page.
- [x] **False updates** such as "1520.00 → 1520.00" stop.
- [x] **VN44260 (QA: "still not synced"):** amended at 14:45 and found by OPS at 14:48, but held because the agent changed from Apple International to Al Mousim Travel & Tours.
- [x] **Second fix:** normal agent changes now apply automatically. This will release VN43878, VN42293 and VN44226.
- [x] **Al Mousim still waits for approval, with a note:** it is the default agent on the Apple System's save screen, so the change may not be real. Five other upcoming files are held for the same switch.
- [x] 15 of 15 sync checks passed on a fake in-memory database. The agent rule was tested on sample cases.
- [ ] QA to open VN44260, choose the correct agent in the amber box, and say exactly what was amended.
- [ ] Room category and changes to an existing guest name do not sync today.
- [ ] Not run: the check that the daily job waits while the 15-minute job is running.
- [ ] The agent rule (`9d794cab`) is not deployed and was not tested against the live Apple System.

## 2. OPS — TravelQuoteGPT amendments: tickets, own flights and agenda (`03a45990`)

This commit also covers item 4. In total: 24 files · +650 / −111

- [x] **What QA found:** partly right. Total, dates, pax, itinerary, P&L and hotels already updated in 1–5 minutes. Tickets, the customer's own flights and the agenda did not.
- [x] **Tickets:** created, updated or switched off to match the live order. A removed ticket that nobody has touched is deactivated and marked, never deleted.
- [x] **Update Booking:** no longer doubles carried-over tickets.
- [x] **Mobile tickets:** deactivated tickets are left out.
- [x] **Agenda:** rebuilt only if nobody has edited it. Otherwise it is kept, and the amendment notice says it needs a manual update.
- [x] **Amended number:** quotation numbers are now tracked in the version history. The booking keeps its original number by design (17088 → order 17092).
- [ ] Agendas made before the deploy cannot be recognised as unedited, so they are kept and flagged for staff.
- [ ] After deploy, check the one-time catch-up for upcoming trips.
- [ ] Not deployed.

## 3. OPS and TravelQuoteGPT — Three QA issues (`ec5b9ec3`, `2f2df57d`)

OPS: 10 files · +285 / −30. AI Quotation / TE service: 5 files · +64 / −3

- [x] **Agent details (OPS booking):** the agency and contact name now show under Agent / Tour Operator, with email and phone in Agent Contact. Before, every TravelQuoteGPT booking showed only "Aahaas B2C". Example: 17088 is Excellence Vacations.
- [x] **Display only:** saving an agent's email or phone could start automatic messages to them, so staff press **Copy to form** and then Save if they want that.
- [x] **Booking source (OPS Board):** the source badge shows on each row, in the expanded list, and in the CSV and Excel exports. The phone app's PDF does not have it.
- [x] **Amendment numbers (TravelQuoteGPT):** the previous number is struck through before the new one, e.g. ~~AHCNF_17060/AMD2~~ AHCNF_17061/AMD3. It shows on the open trip and on the quotation cards.
- [x] The agent lookup was checked against real bookings. The amendment number was seen only in a preview with typed-in order numbers.
- [ ] 11 of the 116 recent B2B orders have no agent selected in TravelQuoteGPT. OPS will say so on those bookings.
- [ ] Order 17007: the quotation says Nandini Travels, the older order record says Abdul Travels. Someone should check which is right.
- [ ] Three existing checks in TravelQuoteGPT fail with or without this change.
- [ ] Not tried in a browser. Both OPS and n8n-project need deploying.

## 4. OPS — Same movement times on every document (`03a45990`)

- [x] **What happened on VN43582:** the guest got the automatic agenda, then staff edited the chart and sent the Tour Confirmation, which is a different document. The edited chart was not re-confirmed, so the corrected agenda never went out.
- [x] **Time errors found:** the Tour Confirmation printed no time on SIC rows with a pickup window, the agenda print page ignored the airport rules in Settings, and "Day at leisure" rows printed 8:00 AM.
- [x] **Fix:** one shared time rule for the agenda page, PDF, Word file and Tour Confirmation. The edit log now records pickup from / until.
- [ ] The two documents still look different by design. Only their times must agree.
- [ ] Cruise descriptions in 30 files arrive with line breaks lost. The source has not been traced.
- [ ] Not deployed.

## 5. OPS — Agenda settings gear (`42cf75b7`)

This commit also covers item 6. In total: 21 files · +1,330 / −58

- [x] **Gear icon in the agenda toolbar:** opens a panel with 21 agenda rules in four groups, each with its current value, its default and a one-click reset.
- [x] **No change until a rule is edited:** agendas generate exactly as they do today.
- [x] **Shared settings:** airport timings, SIC pickup times and leisure days are the same settings as on the Settings page.
- [x] **New "Hide SIC at hotels without SIC transfers", OFF by default:** SIC Tour and SIC Transfer are not offered for the listed hotels. A separate switch, also OFF, makes new agendas use private transfers there. Saved agenda lines are never changed.
- [x] **History tab:** who changed what, when, the old and new value, the reason and the booking. **Undo** loads the old values to check and save.
- [x] **Access:** staff who can open agendas can view the settings. Only Super Admins can change them.
- [x] Saving, the log and SIC hiding were tested with sample data.
- [ ] On 16 December the boss preferred marking "No SIC" on each booking over one hotel list. Check before turning the new list ON.
- [ ] Not tested on the live system. Not deployed.

## 6. OPS — All Bookings: B2B Agent Portal hidden by default (`42cf75b7`)

- [x] **New B2B Agent Portal switch** next to Hotel Only, Flight Only and Activity Only. It shows how many bookings are hidden (570 in OPS in total now).
- [x] **What follows the switch:** the list, top cards, agent counts, Excel download and print / PDF list.
- [x] **Still shown while hidden:** search results, the "B2C — Flight Portal" source filter and the view behind the daily report figure.
- [ ] Not tried in a browser. Not deployed.

## 7. OPS — Guest email OFF on B2B flight-only bookings (`ade57db8`, `688bbcbe`)

7 files changed across the two commits · +73 / −19

- [x] **Why it was on (17104):** the flight-only rule was made before the Guest email switch became standard, so it turned off only messages and AI calls.
- [x] **New flight-only bookings:** messages, AI calls and guest email are all OFF from import.
- [x] **Existing bookings:** after deploy, the regular import check (about every 30 minutes) turns email off once. Staff can turn it back on, and it stays on.
- [x] **What stops:** the emailed daily plan, feedback request, trip-page links and tickets. The blue banner on the booking now says so.
- [x] **Direct update prepared for 333 bookings:** current values are backed up, and it will be cancelled if the row count is not 333.
- [ ] **Needs approval:** the direct update has not been run. It would take effect without a deploy.
- [ ] 25 flight-only bookings have already been sent automatic emails.
- [ ] Not deployed, so 17104 still shows email ON.

## 8. OPS — WhatsApp inbox: search and multiple files (`bf741639`, `fe8e432f`)

- [x] **Why search failed:** any number-only text was treated as a phone number, so all 1,160 number-only files in OPS could not be found.
- [x] **What search finds now:**

  | Typed | Finds |
  |---|---|
  | 17081 or #17081 | The order's file |
  | AH520067 (quotation number) | File 17088 |
  | 17092 (amendment order number) | Its original file, 17088 |
  | AHS-17081 (invoice number) | File 17081 |
  | 43244 without "VN" | VN43244 |

- [x] **Clearer results:** the exact file comes first. A booking with no phone number shows a note instead of "No matches", and a chat hidden by the number filter gets an **Open chat** option.
- [x] **Several files on one number:** of the 504 chats checked read-only, 43 have more than one file, and the rules find every file.
- [x] **Trip panel beside the chat:** its booking switcher used an older lookup that could miss files in 15 chats. It now uses the same lookup as the chat header.
- [ ] Contacts typed in local format are still not matched to the chat with the country code.
- [ ] The staff mobile app gets the search fix when OPS is deployed, but not the "no phone number" note.
- [ ] Not deployed.

## 9. OPS — Daily report: Upcoming count and breakdown (`afebe36b`)

This commit also covers item 10. In total: 10 files · +308 / −31

- [x] **What QA found:** the mail said 1,357 upcoming while All Bookings said 1,306 (1,268 active).
- [x] **Why:** All Bookings began hiding B2B Agent Portal flights and the report did not. There was also a gap of about 5 hours between the two figures.
- [x] **Fix:** the report now counts the same way as the page, with a breakdown by status, country and channel in the mail and the Excel file.
- [x] **Check on the replica:** 1,308 / 1,270 active, against 1,306 / 1,268 on the page minutes earlier.
- [ ] Not deployed. The background worker must be reloaded after the deploy.

## 10. OPS — Version line in the sidebar (`afebe36b`)

- [x] **Under Sign out:** shows the version and build time, e.g. v1.1.1537 · 26 Dec 2026, 15:57 (Sri Lanka time).
- [x] **Updates by itself:** the last number is the commit count. The release number was raised from 1.0.6 to 1.1 and is changed by hand for big releases.
- [x] Two builds of a small sample app showed the right version.
- [ ] The server needs the full git history, otherwise it shows v1.1.0 with the build time.
- [ ] The welcome popup still says "Version 1.0.0". It was left because changing it would show the popup to everyone again.
- [ ] The full OPS app has not been built with it. Not deployed.

## 11. Accounts — Detailed P&L: exchange rate not shown (`49ac0bb`)

2 files · +26 / −2

- [x] **Cause:** invoices raised up to 23 November 2026 saved their calculation details in a different format, which the P&L could not read. The rate, sub total and GST lines were lost, while the total still showed.
- [x] **Size of the problem**, for arrivals from December 2026 to March 2027:

  | Agents | INR invoices | Rate missing |
  |---|---|---|
  | Credit | about 813 | about 269 |
  | Non-credit | about 249 | about 53 |

- [x] **Fix:** the P&L reads the old format too, and shows sub total, CGST, SGST, total incl. GST, exchange rate, amount received and balance. No data repair is needed.
- [x] **Make My Trip:** still shows no rate, as QA asked.
- [x] **Hand-edited invoices:** the P&L uses the edited total. The rate is labelled "as first raised", because the invoice editor does not save a new one.
- [ ] PDF and Excel copy the on-screen rows, so they should get the fix too. Still to be confirmed.
- [ ] The credit invoices page and its CSV export have the same problem and show an Xe rate of 1 on old invoices. Not fixed.
- [ ] Not recorded as deployed.

## 12. Accounts — Reviewed / merged: PR #115 (`e3dc696`, `d917c31`)

- [x] **PR #115 (Sewmini, `0e64b77`)**, cheque management: 21 files · +4,668 / −1. Users can upload, review and release cheques with AI assistance, with search, filters and a details workspace.
- [x] **OTP email template** for cheque release and verification.
- [ ] The PR includes a new migration, `2026_12_26_100000_create_cheque_management_tables`. The material does not say whether it has been run.
- [ ] Not recorded as deployed.

## 13. QA rechecks (no code change)

- [x] **Day plan "Pick-up" wording (VN43244):** both earlier fixes are live. "Arranged separately" appears in 18 plans from 19 to 25 December. The one leisure row that still says Pick-up (VN44182) is correct, because a vendor driver is assigned.
- [x] **"TravelQuoteGPT Sri Lanka files not in OPS":** the transport-only fix has been live since 21 December. Of 189 confirmed orders since 20 November, only 16626, 16799 and 16825 are missing. These are car-only trips that were over before or around that deploy.
- [ ] 16400 (3 January) and 16688 (5 January) are Sri Lanka bookings with no country set, so country-based users and filters do not show them. 16781 (Singapore) and 16848 (Vietnam) have the same gap. **Detect destination** fixes each one.

---

## Still to do

- [ ] **Deploy OPS** for items 2–10 and the agent rule in item 1, then reload the background worker.
- [ ] **Deploy TravelQuoteGPT (n8n-project)** for the struck-through amendment numbers.
- [ ] **Deploy Accounts** for the P&L fix, and confirm the cheque management migration.
- [ ] **Decide** whether to switch Guest email off now on the 333 flight-only bookings, or let the import check do it after the deploy.
- [ ] **VN44260:** QA to confirm the agent and say exactly what was amended.
- [ ] **Al Mousim:** review the five other upcoming files held for the same switch.
- [ ] **Decide** whether large total changes from the Apple System should also apply automatically.
- [ ] **Hide SIC list:** check with the boss before turning it ON.
- [ ] **Order 17007:** confirm whether the agent is Nandini Travels or Abdul Travels.
- [ ] **Detect destination** on 16400, 16688, 16781 and 16848.
- [ ] **Accounts:** fix the old-invoice rate on the credit invoices page and its CSV export.
- [ ] **Browser check** of the new screens after the deploys, then a QA retest.
