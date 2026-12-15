# Daily Task List — 15 December 2026 (Tuesday)

**Owner:** Sasindu Diluranga
**Date:** 15 December 2026
**Written:** 15 December 2026, about 17:50, from git history (OPS `LIVE-1.0.0v`, Accounts `Master-Live`) and Claude Code session notes. Covers commits from 09:25 to 17:41.

| Project | Branch | Work on 15 Dec |
|---|---|---|
| Booking System / OPS | `LIVE-1.0.0v` | 13 commits · about +6,400 / −240 · pushed · **4 files uncommitted** (item 10) |
| Accounts System | `Master-Live` | 3 commits + 1 merge by me · pushed · 4 by Sewmini (PR #96 merged on GitHub 17:37; **my laptop copy is not pulled yet**) |
| AI Quotation / TE service (n8n-project) | `AIImproved-V5` | No commits |
| Online Work | `main` | No commits |

> **Status of today's work:** everything committed is pushed, but **nothing built today is confirmed deployed**. Checks were type-check / lint / syntax checks, offline previews on sample data and read-only queries. Nothing has been clicked through in the running app. **I made no writes to any live database.** Two features need new tables before use: DoubleTick groups (OPS) and Payable vouchers (Accounts).

> ⚠️ **Most urgent: AI calls have not connected since 13 Dec, 12:48** (item 1).

## What was done

1. **AI calls not connecting** — found while checking why there were 0 AI call complaints. Not fixed yet.
2. **OPS — DoubleTick Group Desk:** a WhatsApp group per booking that gets the guest's automatic messages.
3. **OPS — Daily report:** complaints count corrected and split by channel and country; agenda and reconfirmation counts corrected.
4. **OPS — Reconfirmation:** WhatsApp / email reconfirmations count on every screen; delay reasons show in yellow; flow map on the desk.
5. **OPS Board — QA items:** Amended filter (#4), bulk call requests (#6), cancelled files out of the reconfirm count (#8), Refresh button, Back button.
6. **OPS — Call request not sent (VN41606):** cause found, automatic catch-up added.
7. **OPS — AI Mails:** every system mail is now a tracked thread.
8. **OPS — All Bookings:** agents' flights shown separately as "B2C Flight Portal".
9. **Accounts — Payable Requests:** mail table layout, Process / Hold, vouchers. Also: cancel invoice-only files.
10. **OPS — Reconfirmation gauge and daily report status counts** (in progress, uncommitted).
11. **OPS + Accounts — Santa stereo sound** in the festive theme.
12. **Checked, no change made:** WhatsApp number verification, on ground / upcoming counts, VN40346 P&L, checklist sync error.
13. **Accounts — Sewmini's PR #96 merged.**

---

## 1. AI calls not connecting since 13 Dec

Investigation only (read-only).

- [x] **Found:** on 14 Dec **0 AI calls were answered**: 64 failed, 106 were waiting for the guest to tap Allow, 109 were skipped (calls run every 2 days). So "0 AI call complaints" meant no calls connected, not that there were no complaints.
- [x] Each failed call was started by the bot, but the AI agent never joined and no error was saved. The last call that connected was **13 Dec 12:48** (database time). It was still the same this morning.
- [ ] **Fix:** check the ElevenLabs credits / quota and the call server logs. These are the likely causes, not confirmed; the database doesn't show the reason.

## 2. OPS — DoubleTick Group Desk (`37a8ab70`)

19 files · +2,435

- [x] New **DT** button in the WhatsApp inbox header. A booking can get its own WhatsApp group (create one or link an existing one), and the guest's automatic pre-tour, on-tour and post-tour messages are also posted there about a minute later, once each.
- [x] Invite by link, QR code or WhatsApp; catch-up for earlier messages; quick posts; member list; AI chat summary; pause / unlink.
- [x] Existing senders are not changed; it only reads the message log. Driver messages, agent digests, complaint alerts and test sends are never copied. The mirror switch is **off** by default.
- [ ] **Not tested with a real DoubleTick account** (no API key here). Needs `DOUBLETICK_API_KEY` on the server, the two new tables (`apply-doubletick-groups.sh --check`, then without `--check`), and one test-booking group before switching on.

## 3. OPS — Daily report counts

- [x] **Complaints 43 vs 33** (`73fb20d2`): the mail was counting the call bot's "Guest has not allowed AI calls" notices. It now reads the same complaints as the Complaints page: **33** for 14 Dec.
- [x] **Complaints by channel** (`981e1a23`): AI calls, WhatsApp messages and Feedback forms, each with how many are resolved and the country split (VN / SL / SG-MY / no country). 14 Dec at about 13:00: AI calls 0, WhatsApp 29 (12 resolved), Feedback forms 4 (1 resolved). The Excel and CSV have a new "Raised through" column.
- [x] **D-7 agenda confirmation 52/325 vs 52/168** (`88a34a77`): the report was counting about 160 Draft files. The report, Agenda Confirmation desk, Ops Board and MC Report now use one rule: arrivals from tomorrow to +7 days, without draft, cancelled, hotel only, flight only and test files. Live check: **51 / 167**.
- [x] The **D-7 reconfirmed** tile also leaves out Draft files now.
- [x] **Why this morning's mail looked old:** the 00:15 mail went out before yesterday's new layout was on the server. The 08:36 re-send has the new layout.

## 4. OPS — Reconfirmation

- [x] **WhatsApp / email reconfirmations count everywhere** (`7ea39065`, `dfb47981`): when the AI call isn't possible and the final agenda goes by WhatsApp or email, the Ops Board, daily report, MC Report and booking page now show the tour as reconfirmed, and how. About 275 bookings were wrongly shown as "Not reconfirmed" (e.g. VN41779).
- [x] **Found:** 8 bookings are "Done by WhatsApp" on the desk, but the message failed to deliver and no email went. These now show "failed to deliver — resend" on the other screens. ⚠️ **VN43642 arrives 17 Dec.**
- [x] **Delay reasons in yellow** (`2c1c6e8b`): past D-10 with a reason recorded shows yellow with the reason as the status, on the Ops Board and in the daily mail. Only files with no reason stay red.
- [x] **"How reconfirmation works" flow map** on the Reconfirmation page (`2e581d90`), with live counts, click-to-filter and a step-by-step "Play the flow" for training.

## 5. OPS Board — QA items

- [x] **#4 Amended filter** (`ff98aefe`): finds bookings changed after TE confirmed the agenda, split into To review and Reviewed / unlocked, with a row badge, details and export columns. About 21 bookings have such changes now.
- [x] **#6 Bulk call requests** (`bdb83d2d`): a bar above the list shows bookings whose call request was not sent. Review, untick, send up to 40 at a time, and see the result per booking. Anyone who already allowed calls or was asked in the last 24 hours is skipped.
  - Known gap: a request Meta refuses after our call service accepted it still shows "Sent". This needs a call-service change.
- [x] **#8 Reconfirmation count** (`bdb83d2d`): cancelled and cancellation-pending bookings are left out of the gauge, filters, stats card, daily mail summary and exports.
- [x] **Refresh button** (`981e1a23`): now shows a spinner and "Board refreshed", always loads fresh data, and an older reply can't overwrite a newer one.
- [x] **Back button removed** from Booking Details (`981e1a23`). It did nothing when a booking was opened in a new tab.

## 6. OPS — Call request not sent automatically, VN41606 (`7ea39065`)

- [x] **Found:** the Allow request only started when staff saved a new number, pressed the button, or the reconfirmation desk called. Numbers that came in with the booking never started it. **41 B2B bookings** arriving within 10 days were affected.
- [x] **Fix:** a check every 5 minutes sends the request for B2B arrivals from today to +10 days, 09:00–20:00 guest time, at most 8 per run.
- [ ] ⚠️ It is **on by default**, so those guests get the request soon after deploy. VN41606 arrives **18 Dec**: deploy before then, or press Send Allow request by hand.

## 7. OPS — AI Mails: all system mails as threads (`4e48a486`)

38 files · +612 / −49

- [x] Reconfirmation, agenda, guest, booking, driver, alert and report mails now show on AI Mails as threads linked to the booking. Replies are matched to their thread every 5 minutes.
- [x] Sign-in and verification code mails are never stored. If Microsoft refuses the new way of sending, the mail goes the old way. Two settings can switch it off without a deploy.
- [ ] Only mails sent after the deploy will appear. Not tested on the live mailbox.

## 8. OPS — All Bookings: B2C Flight Portal (`0a4bdf2c`)

7 files · +143 / −19

- [x] **Question:** All Bookings showed 13 B2C bookings for 14 Dec and the report showed fewer. The reports are correct and were not changed. 9 of the 13 were flights bought by **agents** on the portal; 4 were customer orders.
- [x] The Source filter, channel chips, row badge, print, Excel and top cards now separate **B2C** (customers) from **B2C Flight Portal** (agents).
- [ ] ⚠️ **Order 16799 is missing from OPS:** confirmed and invoiced (USD 390.04), but it only has a transport item, which the OPS import doesn't pick up (likely cause). Decide whether to fix the import.

## 9. Accounts — Payable Requests and cancellations

**Payable Requests** (`83eca15`) — 16 files · +1,782 / −214

- [x] The Request Payable sheet now uses the same table as the payable mail (Booking Arrival … P&L Amount, Payable amount, FX Rate, Payable LKR, Status), and can still be customised. Approve Payables and Confirm Paids use the same columns.
- [x] **Process / Hold** per line with a reason. Held lines go with the request in their own mail table, but can't be approved or paid until released.
- [x] **Vouchers** per line (PDF, Word or image, 10 MB each): attach, drop, paste a screenshot, or Smart drop, which matches files by CNTL / IS number. Vouchers are attached to the mail (18 MB in total).
- [ ] Migration `2026_12_15_090000_create_payable_request_vouchers_table` (additive) **not applied**.

**Cancel invoice-only files** (`69031bb`)

- [x] A file that was never in OPS (e.g. IS48553) can be cancelled by IS number: the original invoice is cancelled, a CXL invoice is raised, its P&Ls go inactive, and a refund is raised if money was banked. Also includes festive theme tweaks.

**Merge** (`7a82771`)

- [x] Merged with 14 commits already on GitHub. Four payable files conflicted; both sides were kept (approver documents, per-row Approve button, non-tour costs).

## 10. OPS — Reconfirmation gauge and report status counts (in progress)

4 files · +22 / −6 so far · not committed

- [x] **Found:** the Ops Board reconfirmation pop-up labelled the **Partial** count as "Done". The header now shows done and partial separately.
- [ ] The Reconfirmation gauge and "Reconfirm outstanding" filter are being changed to count **arrivals only**. Tours already on the ground were being counted (SL: 112 tours vs 35 arriving).
- [ ] Add the reconfirmation status counts and details to the daily report.
- [ ] Finish, check and commit.

## 11. OPS + Accounts — Santa stereo sound (`3ab55f35`, Accounts `46df3fb`)

- [x] Sleigh bells, wind and "Ho ho ho" follow Santa from left to right (or right to left), with a different sound for each route. There is an admin switch (on by default) and a mute button per browser. Left / right movement was checked by measuring recordings, not in the running app.

## 12. Checked today, no change made

- [x] **WhatsApp number verification:** possible, but Meta has no direct "is this number on WhatsApp" check. Of 242 bookings arriving in the next 14 days, 171 are proven by delivered messages, 1 has only failed and 70 were never messaged. Suggested: show what we already know (about half a day), then a short check message when a number is added (1–2 days).
- [x] **On ground / Upcoming counts are correct:** the mail said 361 and 1,562; live was 362 and 1,562. The difference is a booking created after the mail went out.
- [x] **VN40346 has no P&L on the DB P&L page:** only the old July email P&L exists. Searching Apple System by the VN number returns nothing; it is probably held under quotation 473966 (not confirmed). Next step: an import dry run by quotation number.
- [x] **Checklist "Sync failed" at 13:32:** a one-off. The 13:47 sync worked (5,467 tours, 7 changed), and so did the automatic syncs. Probably a short OPS freeze, not confirmed.

## 13. Accounts — Sewmini's PR #96

4 commits · merged on GitHub 17:37

- [x] Accounts Paid pages reworked (`0c925dd`); B2C order profit includes service charges (`4c8d3e9`).
- [x] INR invoices show the correct tour end date (`f49f6f5`); "Aahaas B2C PNL" renamed to "Aahaas PNL" (`3a30880`).

---

## Still to do

- [ ] ⚠️ **Get AI calls working again:** ElevenLabs account and call server logs (item 1).
- [ ] ⚠️ **Deploy** OPS and Accounts. Before deploying OPS, note that the call-request catch-up (item 6) messages about 41 guests on its own.
- [ ] ⚠️ **VN43642 (17 Dec):** resend the final agenda. Check the other 7 failed deliveries. **VN41606 (18 Dec):** send the Allow request if the deploy is late.
- [ ] **Accounts migrations (additive):** `2026_12_15_090000` (vouchers), `2026_12_14_100000` (company expenses), and `2026_12_11_090000` (Hold) if not run yet.
- [ ] **DoubleTick:** API key, tables, then a test group.
- [ ] Pull `Master-Live` (PR #96) on this laptop.
- [ ] Finish and commit the reconfirmation counts (item 10).
- [ ] **After deploy, check:** tomorrow's daily mail (complaints, D-7 tiles); VN41779 on the Ops Board; Refresh and bulk call requests; AI Mails replies; B2C Flight Portal filter; Approve Payables and Confirm Paids pages.
- [ ] **Decide:**
  - Import transport-only B2C orders such as 16799?
  - Should Draft bookings get reconfirmation calls?
  - Should the desk reopen a Done booking and resend when WhatsApp fails to deliver?
  - Which WhatsApp number verification option to build?
- [ ] Run the VN40346 import dry run by quotation number.
