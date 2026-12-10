# Daily Task List — 9 December 2026 (Wednesday)

**Owner:** Sasindu Diluranga
**Date:** 9 December 2026
**Written:** 9 December 2026, evening, from git history (OPS `LIVE-1.0.0v`, Accounts `Master-Live`, Online Work `main`) and Claude Code session notes. Covers commits from 08:40 to 17:30.

| Project | Branch | Work on 9 Dec |
|---|---|---|
| Booking System / OPS | `LIVE-1.0.0v` | 19 commits · pushed · in sync with `origin` |
| Accounts System | `Master-Live` | No commits · in sync with `origin` · `.githooks/` still not committed |
| Online Work | `main` | No commits |
| AI Quotation / TE service (n8n-project) | `AIImproved-V5` | No commits |

> **About the commit messages:** some say *"not deployed"*. Every OPS commit listed is pushed (automatically, under the `wolferlk` account). **OPS was deployed on the server this afternoon:** the freeze fix (item 1) was confirmed working on the live server at 15:33 (10:03 UTC), and the VN services tables were on live with test emails sent (VN43813) by midday. So commits up to at least 13:33 are live; the later ones (guest emails, complaints catch-up, amended-after-confirm, Autopilot About, All Bookings agenda column, D-7 alert, agenda CC, VN services bulk / cancel / threads) need the next deploy. Auto-commits mixed some items: `f7945242` also carries the Activity Check and Check List VN fixes described in `078f0862`; `1381399f` also carries the Apple System cancel fix; `af0a51e5` also carries agenda email CC. Checks were type-check / lint and read-only replica queries. No app was started locally. **No SQL is needed for anything built today, and I made no writes to any live database.**

## What was done

1. **OPS — Server freezes fixed:** VN Driver Sync blocked the whole site for 1–2.5 minutes at a time. Verified on live.
2. **OPS — Apple System cancellations never synced:** the cancel row has no IS number; now matched by control number.
3. **OPS — VN services:** Save · Request & email sends straight away; supplier replies were never read (fixed); several days in one email, Cancel, one email thread per supplier.
4. **OPS — Amended after agenda confirm:** alert naming the confirmer + automatic "Please review" email.
5. **OPS — D-7 amendment alert** in the header, like the last-minute alert.
6. **OPS — Agenda Confirm visibility:** Ops Board column, All Bookings column + filter, agent filter on the desk.
7. **OPS — Guest Auto emails** (off by default) and Guest Autopilot **ⓘ About** timeline.
8. **OPS — Feedback invite at 15:00 guest local time** (was 18:00 Vietnam time for everyone).
9. **OPS — Guest call-ins shown in the chat**, and **call-request replies** now show Approved / Declined.
10. **OPS — Complaints catch-up after AI credits run out**, Activity Check meeting time + PDF fix, Check List VN figures.
11. **OPS — Agenda email CC** with file handler by default, and a Settings directory.
12. **OPS — Smaller items:** AI Call Bot Alerts filters, All Bookings guest mobile search, Vehicle Vendors search + filters, Check List button scrolls to Checklist VN.

---

## 1. OPS — Server freezes (`71073666`)

7 files · +205 / −17

- [x] **Found (read-only probing):** `/login` froze 4 times in 15 minutes, 75 s–2.5 min each. A VN Driver Sync run started at 07:32:35 UTC and the freeze began 3 seconds later. Every 15 minutes it downloaded the whole Movement Chart (20,448 rows, 7 tabs) and parsed it on the web thread, even when the file hadn't changed. All ~30 schedulers run inside the web process.
- [x] **Fix:**
  - The Excel is read in a **separate thread**; each tab is cut to its real last row (stretched used ranges were read in full); an unchanged file is not downloaded or read again.
  - Local test: a stretched workbook blocked the old code **51 s**; the new code takes 0.75 s with at most a 35 ms pause. Same 20,559 rows out.
  - New setting **`OPS_PROCESS_ROLE`** = `web` / `worker` (unset = both, as today); a web process no longer starts background syncs on page reads. `deploy-safe.sh` reloads both processes.
- [x] **Verified on live (15:33):** the driver sync read the changed sheet in **0.3 s** (was 46–76 s); probing 15:28–15:43 showed a 2.2 s maximum, no freeze. Someone set the sync interval to 60 min at 13:43.
- [ ] **Server split not done yet** (optional, recommended): run `apple-booking` with `OPS_PROCESS_ROLE=web` and a new `apple-booking-worker` on 127.0.0.1:3016 with `OPS_PROCESS_ROLE=worker`, then `pm2 save`. The server has 5.6 GB free.
- [ ] Three other freezes (07:25, 07:30, 07:35 UTC) aren't matched to a job yet; check pm2 logs if they come back.

## 2. OPS — Apple System cancellations (part of `1381399f`)

`as-watch-cancel.ts` +108 / −8, `cancel-sweep-card.tsx`

- [x] **Found:** Live Watch, the daily cancel check and the Parity Check are all on, but **none has ever cancelled a booking**. All 85 cancellations since 1 Nov were done by hand.
- [x] **Why:** when Apple cancels, it inserts a new quotation row with status 3 and never writes its IS number. OPS looks up the booking by IS number, so it skipped every one. 9 cancelled files were missed between 20 Nov and 4 Dec; 8 were still open in OPS (IS49347, IS49383, IS49395, IS49537, IS49602, IS49648, IS49652, VN43684).
- [x] **Fix:** status-3 rows with no IS number are matched by `cntlNumber`; several open bookings on one quotation = "ambiguous". The upstream check now searches Apple's spaced spelling ("IS 49641"); the compact spelling found nothing, so the check always passed. It also refuses if the quotation is status 2 again.
- [x] The Parity Check was left alone on purpose, so these files still go through Accounts approval.
- [ ] Look at the 8 open files above and cancel them by hand if they're still open.

## 3. OPS — VN services: send, replies, several days, cancel, threads (`1381399f`, `041bd29e`, `8e331c07`)

23 files · about +1,430 / −110

- [x] **Save · Request & email** (and Request availability) now email the supplier from OPS straight away with the Confirm link. CC = Settings CC + the person who clicked, no duplicates. Also copies the text for WhatsApp. No supplier email → saves and copies, and says so.
- [x] **Replies were never read:** the request for VN43813 sat at SENT with 0 replies, and **none of the 6 threads** OPS has sent had ever been checked again. The mailbox query asked Microsoft to filter by thread and sort by time, which Microsoft rejects; the code only logged a warning, and "Check the mailbox now" pretended to work. Now OPS sorts itself and the button shows the real error.
- [x] **Several days, one email:** a **Several days** button on each movement and **Several days · 1 email** on the board. Pick type, supplier and days (quick picks: All days, Private transfers, SIC, Airport); each day pre-filled from its movement; one vehicle for all days; warning if a day already has that type. **Add only / Add & edit email / Add N & send 1 email**.
- [x] **Cancel:** tick services on a supplier card, add a reason. Already requested or confirmed → a red **HỦY DỊCH VỤ / CANCELLATION** email goes first, and the service is cancelled only once it's sent. Never-sent services are just cancelled. "Noted, cancelled" replies show as cancellation noted, not a refusal.
- [x] **One thread per supplier per booking:** extra services, reminders and cancellations go as replies in the same Outlook thread and join the same request, so the supplier keeps one Confirm link listing every service. The supplier card shows the thread as a timeline. **Start a new email instead** to opt out; a missing old email starts a new thread.
- [ ] ⚠️ The reply fix is **not verified** against the mailbox. After deploy, press Check the mailbox now on VN43813 and confirm the AI reads the supplier's "We are pleased to confirm…" reply.
- [ ] Confirm links are now built from a secret + request id; older requests get a new link the first time they're reused, and their old link stops working.

## 4. OPS — Amended after agenda confirm (`62779164`)

15 files · +573 / −2

- [x] **Triggers (only when the agenda is confirmed and locked):** staff edits to flights, hotels, passengers, dates, pax, country, amendment note, client request or includes / excludes; Apple System updates (applied, or found by the daily check but not applied); Aahaas store amendments; cancellations from any source. Contact details, passports and general notes don't trigger it.
- [x] **Booking page:** amber banner "Booking amended after the agenda was confirmed — please review" with who confirmed, each change (old → new, who, when) and the email status. The same alert on the Movement Chart and the Agenda Confirmation desk; flashing **AMENDED** badge on the desk card.
- [x] **Clearing it:** **Mark reviewed — agenda still right** (optional note), or unlock, edit and confirm again.
- [x] **Email** to the person who confirmed, with what changed and links. Not sent when they made the change themselves; a repeat within 6 hours is counted, not re-emailed.
- [x] **No SQL.** `agenda_amend_alert_email` = false turns emails off; `agenda_amend_alert_cc` adds recipients.

## 5. OPS — D-7 amendment alert (`af0a51e5`)

15 files · +1,347 / −5 (includes item 11)

- [x] **What counts:** any change to a booking arriving within 7 days or on tour now: Apple System update applied or held back, Aahaas store re-version, staff edit to dates / pax / flights / hotels, cancellation. Works whether or not the agenda is confirmed.
- [x] **Header chip** "D-7 amended" next to Last minute (red for today / tomorrow / on tour, purple otherwise) and a **popup with sound** listing each change.
- [x] **Urgency:** today / tomorrow / on tour → alarm, back in 5 min; 2–3 days → alarm, 10 min; 4–7 days → chime, 20 min. Closing only snoozes; **I've got this** / **Acknowledge all** clears it for the whole team with their name. A new change re-alerts.
- [x] Country rules match the bookings list; sound and mute shared with the last-minute alert. **No SQL.**

## 6. OPS — Agenda Confirm visibility (`93e6385b`, `abe127ce`, `676e9148`)

8 files · +356 / −31

- [x] **Ops Board:** new **Agenda Confirm** column after Reconfirm: Done (who / when on hover), Pending (not confirmed / no agenda / unlocked by X), N/A for Hotel Only, Flight Only and cancelled. Also in the CSV / Excel / PDF exports.
- [x] **All Bookings:** under Agenda / View each row shows "✓ Confirmed by [name]", "Not confirmed" or "Not confirmed · unlocked by [name]". New **Agenda** filter (confirmed / not confirmed / no agenda yet) as a removable tag.
- [x] **All Bookings keeps your filters** per browser tab (search, status, source, agents, switches, AS updates, agenda, dates, sort, page). Rows, booking numbers and Agenda links **open in a new tab**. Links that carry their own filters still win.
- [x] **Agenda Confirmation desk:** **Agent** filter (multi-select, counts, search when > 6, "No agent"), chips under the country buttons, counted in the Filters badge, remembered on reload; agent name on each card.

## 7. OPS — Guest Auto emails + Autopilot About (`f7945242`, `8e95bd08`)

Guest emails: about 9 of the 18 files in `f7945242` · About: 4 files · +550

- [x] **Settings → Customer Daily Trip Details → "Also email guests"**, **off by default**. When on, Guest Autopilot shows a third switch **Auto emails** (on per booking; turning it off needs the emailed code like the other two) and where the emails go.
- [x] **What gets emailed** to the Guest / Tourist Contact email, same text as the WhatsApp: daily trip plan (with ticket and voucher links), departure-day feedback request, trip-page welcome and D-3 links. Once each per booking, up to 3 tries, logged on the booking. Automatic sends only; never for test bookings. Works even with WhatsApp off or no WhatsApp number. Guest address only, even when messages go to the agent.
- [ ] ⚠️ Uses the same mailbox as other booking emails. **The Graph secret expired on 23 Nov**; if it hasn't been renewed, these emails will fail.
- [x] **ⓘ About** in the Guest Autopilot header: "How Guest Autopilot works" with this booking's real dates and the current settings: call permission request (+24 h / +48 h reminders) → welcome link → D-7 AI reconfirmation calls → D-3 confirmed agenda → D-3 trip-page link → daily plan 18:00 the evening before → daily AI call 18:00 → feedback 15:00 on departure → D+3 post-tour call. Each step On / Waiting / Off with the reason. Cancelled, test and B2B flight-only bookings show all Off.
- [ ] The two trip-page link messages go at 10:00 **Sri Lanka** time for every country (labelled). Check that "daily AI call on the days of the agenda" matches the call server.
- [ ] If a sender's timing changes later, `guest-autopilot-guide.ts` must be updated too.

## 8. OPS — Feedback invite at 15:00 guest time (`09f2f850`)

9 files · +149 / −72

- [x] The departure-day feedback link went at **18:00 Vietnam time for every country**. Now its own setting, **15:00**, in each guest's local time (VN, Colombo, Singapore for SG / MY). Separate from the daily plan time; editable on AI Call Bot → WhatsApp Auto.
- [x] Checks every 5 minutes from 15:00, so a restart at 15:10 still sends that afternoon (a restart could skip the whole day before). Once per trip (not again within 3 days). **Run now** sends straight away. The inbox guest-care panel shows the real time (it guessed 12:00).

## 9. OPS — Guest call-ins + call-request replies (`72320bcf`, `2e9db921`)

6 files · +176 / −17

- [x] **Guest called the AI:** these calls are saved in their own table that OPS never read, so they never showed. A green card now appears in the inbox thread and booking mini chat at the time of the call: what the guest said, an orange **Requested change** box, "Call the guest back" tag, outcome tag, recording and transcript on demand. **62 calls** already stored (27 change requests) show straight away. Read-only, no SQL.
- [x] **Call-request replies:** all **485** replies showed "📞 Answered the WhatsApp call request" because the n8n inbound workflow throws away Accept / Reject. OPS now asks Meta whether the number allows calls: allowed → **✅ Approved**; not allowed and under 1 hour old → **❌ Declined**; couldn't check → as before. Replies from the last 14 days are upgraded to Approved on the next sync (never to Declined). The Ops Board Call Requests also picks this up.

## 10. OPS — Complaints, Activity Check, Check List VN (`078f0862`, part of `f7945242`)

- [x] **Complaints after AI credits run out:** WhatsApp already retried; fixed a double count ("repeat" complaints) when a check failed partway. **Calls were the real gap** (in the AI call bot): with no credits it saved the transcript but raised no complaint and never retried. OPS now re-reads saved transcripts from the last 14 days and files any complaints, retrying until credits are back. Complaints found more than 3 h late don't send instant alerts. No live call has hit this yet.
- [x] **Activity Check:** every row shows **Tour date** and **Meeting time** ("Not set" if missing; itinerary rows take it from that day's Movement Chart); new "Tour dates" export column; both in the default export. **PDF download** now falls back to building the PDF in the browser (same server problem as Daily Update).
- [x] **Check List VN (old page):** Revenue / PNL / Margin were empty for all 1,244 VN bookings arriving Dec–Jan (no OPS checklist rows). Now uses the desk's 2.1 sheet cost, labelled "sheet 2.1" (453 bookings); combined tours split by quoted price.
- [x] **Checklist VN 2.1 "Has check" / "Fully paid"** weren't broken: December has none yet (the desk marks Paid after travel; September shows 332 / 118). Filter buttons now show counts and the empty message explains why.
- [x] Checklist VN panel: 6 tours have no price anywhere (VN43378, VN42522, VN19480, VN19886, VN19914, VN40639, all 30 Sundays) and show an amber note.

## 11. OPS — Agenda email CC + file handler (part of `af0a51e5`)

- [x] Agenda → Email window has a **CC** box, prefilled with the default CCs plus the booking's **file handler** (purple chip). Remove with ×, paste more, "+ CC file handler" to put them back. Guest stays in To. Agenda emails from the WhatsApp inbox get the defaults too; agenda history shows who was CC'd.
- [x] **Settings → Agenda Email — CC & File Handlers** (Super Admin / Ultra Super Admin): default CC, "CC the file handler" (on), a name → email directory (other spellings, matched ignoring titles, initials, capitals and word order), and the file-handler names on the last 120 days of bookings with the email each resolves to.
- [ ] ⚠️ **Fill in the directory:** only about **3 of ~40** recent file-handler names match a staff or File Handler account ("Esther R", "R. Esther", "ESTHER"…).
- [ ] The automatic D-3 agenda email doesn't use these CCs yet.

## 12. OPS — Smaller items (`e2c35705`, `40db465b`, `40868476`, `4484a2b5`)

- [x] **AI Call Bot → Alerts:** filters for alert date (Today … Custom), country and agent (with counts, "Aahaas B2C"), Clear filters, "Showing X of Y"; Open / High counts follow the filters; agent name on each alert. New read-only `/api/te/alert-bookings` lookup. ⚠️ Older date ranges only work if the AI-call service returns older alerts; check one on live.
- [x] **All Bookings search** finds files by **guest mobile** (digits only, last 9 digits) across WhatsApp, phone, passenger and extra numbers.
- [x] **Vehicle Vendors page:** search by vendor, driver (name, phone, licence) or vehicle (plate, brand, model), ignoring spaces / dashes / dots, with "why it matched"; filters for status, registration, country, vehicle type and fleet ("Vehicle without driver").
- [x] **Check List button** on a VN booking scrolls to the Checklist VN section instead of opening the costing popup (falls back to the popup if the section is missing).

---

## Still to do

- [ ] ⚠️ **Deploy OPS again** for everything after 13:33 (items 2–12 except the freeze fix). Use `deploy-safe.sh`.
- [ ] ⚠️ **Renew the Graph secret** (expired 23 Nov) in both `.env`s, before turning on Guest Auto emails or relying on VN supplier emails.
- [ ] **Server split** (`OPS_PROCESS_ROLE=web` + `apple-booking-worker`) — optional, recommended.
- [ ] **Apple System cancels:** check the 8 missed files (IS49347, IS49383, IS49395, IS49537, IS49602, IS49648, IS49652, VN43684).
- [ ] **After deploy, check:** VN43813 Check the mailbox now reads the reply; amended-after-confirm banner on a test booking; D-7 chip and popup; Ops Board Agenda Confirm column; All Bookings agenda filter; guest call-in cards; Approved / Declined labels; feedback invite at 15:00; Alerts date filter on an older range.
- [ ] **Agenda email:** fill in the file-handler directory in Settings.
- [ ] **Decide:** Guest Auto emails on or off; whether the D-3 automatic agenda email should use the CCs; check the Autopilot About wording against the call server.
- [ ] Accounts: commit `.githooks/`; preview + approve Sewmini's 3 migrations from 7 Dec before the Accounts deploy.
- [ ] Carried over: VN supplier workbook Preview on the real file; mobile app phone build; Agenda Confirmation desk click-through; WhatsApp channel for D-3 agendas; Checklist VN Full re-read; VN40522; SIC choices; System access decisions; Meta templates (`ops_complaint_alert`, `aahaas_final_agenda_reconfirm`); Reconfirmation desk trial before Automatic; Trip Journey due days; extra-number gaps; live writes awaiting approval; Christmas party date and place; Guide PDF; passwords out of `CLAUDE.md`; rotate the Gemini key.
