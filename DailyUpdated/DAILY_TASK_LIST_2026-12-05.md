# Daily Task List — 5 December 2026 (Saturday)

**Owner:** Sasindu Diluranga
**Date:** 5 December 2026
**Written:** 5 December 2026, afternoon (about 16:00), from git history (OPS `LIVE-1.0.0v`, Accounts `Master-Live`, Online Work `main`, TE service `AIImproved-V5`) and Claude Code session notes. Covers commits from 11:18 to 14:44.

| Project | Branch | Work on 5 Dec |
|---|---|---|
| Booking System / OPS | `LIVE-1.0.0v` | 5 commits · pushed · in sync with `origin` · clean |
| Accounts System | `Master-Live` | No commits · still **1 commit not pushed** (`5a7b75e`) · `.githooks/` still not committed |
| Online Work | `main` | No commits |
| AI Quotation / TE service (n8n-project) | `AIImproved-V5` | No commits (the extra-number AI calls needed no change on the call server) |

> **About the commit messages:** some say *"the files aren't committed"*. That was true when written: every OPS commit listed is now pushed (committed and pushed automatically under the `wolferlk` account). **Nothing from today is deployed.** Yesterday's 17:12 deploy covered OPS commits up to 16:11 on 4 Dec, so the Complaints WhatsApp delivery panel is live, and that is where the Meta template submit failed (item 4). Checks today were type-check and lint only. No app was started locally, because the Reconfirmation desk, extra numbers and Trip Journey would all act on live guests. **No SQL is needed for anything built today, and I made no writes to any live database.**

## What was done

1. **OPS — Reconfirmation desk** (`/dashboard/te/reconfirmation`): D-7 AI reconfirmation calls (3 tries), then the final agenda by email and WhatsApp, with proof of how each tour was reconfirmed. **Automatic is OFF.**
2. **OPS — Reconfirmation "Needs attention" + Fix-it:** a final agenda that would only reach our own inbox is no longer sent. Bookings with no contact or no agenda wait in Needs attention, and staff can fix them from the panel.
3. **OPS — Guest extra WhatsApp numbers:** up to 4 more numbers per guest. Every number gets all guest messages and its own AI calls.
4. **OPS — Complaint alert template fixed** after Meta rejected it on the live site.
5. **OPS — Trip Journey:** an 8-step flow per booking (Confirmed → Reconfirmed → QC1 → QC2 → Ready → On Ground → Feedback → Completed) that moves by itself from real signals, plus a `/dashboard/journey` board.

---

## 1. OPS — Reconfirmation desk (`a56088aa`)

21 files · +3,620 / −3 (includes yesterday's daily task list file)

- [x] **New page** `/dashboard/te/reconfirmation`, in the sidebar under Travel Experience and pinned in Quick Access.
- [x] **Flow:**
  - **D-7:** every tour arriving within 7 days opens a case.
  - **AI calls:** the existing AI call bot rings the guest with its reconfirmation script. Up to **3 tries, 2 hours apart, 09:00–19:00 guest local time**. A try where the guest didn't approve the WhatsApp call request still counts; the "Allow" request is re-sent each time.
  - **After the 3rd failed try** (or the guest can't be called, or the trip is about to start): **email** with the agenda PDF (same as "Download with all details") and the exact final-agenda wording, plus **WhatsApp** with the same PDF and wording to the guest and / or agent, following the booking's message setting.
  - **Status:** Reconfirmed by AI call / Email / WhatsApp / Email + WhatsApp. Staff can also mark by phone, guest reply or agent.
- [x] **Page:** reconfirmed-% ring, today's call numbers, status flow (Upcoming → Queued → AI calling → Final agenda → Reconfirmed), "how reconfirmed" chart, two-week arrivals chart. Lanes or Table view with 3 dots per booking (one per try) and readiness icons. Filters: country, B2B / B2C, "Needs me". Refreshes every 60 s.
- [x] **Booking side panel:** step tracker and timeline, **AI call now**, **Mark reconfirmed**, **Send final agenda** (previews the exact email and WhatsApp and who gets them), **Test copy to me**, pause / exclude / reset.
- [x] **Settings:** Automatic on / off, days before arrival, number of tries, gap between tries, call hours, channels, always-CC addresses, countries.
- [x] **No SQL.** Stored in `system_settings` (`reconfirm_case:<REF>`, `reconfirm_settings`, `reconfirm_engine_state`). The engine runs every 2 minutes from the cron scheduler.
- [ ] ⚠️ **Automatic is OFF.** Until it is switched on, nothing goes out by itself. Staff can still press Call or Send on single bookings, and call results are still read back. Turning it on calls and messages real guests.
- [ ] ⚠️ **New WhatsApp template `aahaas_final_agenda_reconfirm` not submitted to Meta.** Until it is approved: free text to guests who messaged us in the last 24 h, otherwise the existing booking-documents template with a shortened notice (that template only fits about 300 characters).
- [ ] **Email coverage is very low:** of the 206 arrivals in the next 7 days (checked 4 Dec), only **2 have a guest email and 4 an agent email.** The page falls back to the Mail Box agent directory.

## 2. OPS — Reconfirmation "Needs attention" + Fix-it (`51a7c409`, panels in `3edaa16a`)

`51a7c409`: 5 files · +40 / −13. The Fix-it panels (`fix-panels.tsx`, +585, `reach.ts`) were picked up by the auto-commit in `3edaa16a`.

- [x] **Problem (MY40030):** a booking with no guest email or WhatsApp would send the final agenda only to our own inbox.
- [x] **New rule:** no guest or agent email (Mail Box directory included) **and** no WhatsApp, or no agenda → the booking goes to **Needs attention** and **nothing is sent**. A copy that only reaches our inbox is never sent and never counts as reconfirmed.
- [x] It moves back out by itself once the missing piece is added, even with Automatic off. The board shows this straight away; existing cases like MY40030 move over too.
- [x] **Booking panel:**
  - **Fix-it card:** what's missing (agenda, email or WhatsApp, call number) with a button for each; turns green with **Send now** when complete.
  - **Generate agenda with AI:** builds the movement chart with a progress bar (about 1 minute). Only fills an empty chart, never overwrites.
  - **Contact book:** guest and agent email, WhatsApp, phone with Add / Edit / Copy / Open; the fields that would fix the booking are in red. Saves go through the booking page's own save.
  - Shows the agent directory email and exactly where the final agenda would go now. **Guest / Both / Agent** switch.
  - **Reach score:** 5 bars (Agenda, Email, WhatsApp, Call number, Call allowed). Step tracker shows "Final agenda — reached nobody" in red. **Send final agenda** stays locked while there's nobody to send to.
- [x] **Board:** **Fix-it centre** ("X of Y upcoming tours can be reconfirmed on their own", next 14 days) with tiles for no email / WhatsApp, no agenda, no call number. **Fix-it walk** opens blocked bookings one by one, most urgent first. Cards show red "missing" chips and a Fix button; "Needs me" includes them.
- [x] **New setting "Build missing agendas with AI":** on by default, but only works when Automatic is on; at most 2 bookings per run (every 2 minutes). Uses AI tokens.
- [ ] **Reaches guests:** saving a new guest WhatsApp in the panel moves AI calls to that number and sends the call-permission request (same as the booking page). With Automatic on, a fixed booking sends its final agenda by itself.

## 3. OPS — Guest extra WhatsApp numbers (`3edaa16a`)

29 files · +2,147 / −138 (includes the Reconfirmation Fix-it panels from item 2)

- [x] **Guest / Tourist Contact card:** "+ Add another WhatsApp number", up to **4 extra** numbers, each with Remove. Saved with the existing Save Contact Info button. Each number shows a chip with its AI-call state (on / paused / following the main number). Read-only users see them with a copy button.
- [x] **Messages:** every automatic WhatsApp goes to every number: daily trip plan, feedback request, tickets, portal link, QC send and the Reconfirmation final agenda. Replies from an extra number land on the booking in the inbox.
- [x] **AI calls — every number gets every call:** the call server keeps one number and one call per day per registration, so each extra number gets its own registration, e.g. **`VN41108~2`**, with its own daily, reconfirm and post-tour calls, retries and results. **No change on the call server.**
  - A new number gets the WhatsApp "Allow calls" request straight away.
  - Extra numbers follow the main number: paused when it is paused, when AI calls are off, when calls go to the agent, or on a test booking. Cancelled when the number is removed.
  - Sync runs on save, every 5 minutes, and right after the main number is registered or calls are switched on / off.
- [x] Calls to extra numbers show on the booking chat, the inbox thread, Calls Overview, Complaints and Feedbacks. On the Reconfirmation desk an answer on any number closes the case, but only the main number's calls count as the 3 tries.
- [x] **No SQL.** Stored in `system_settings` (`guest_extra_wa:<REF>`).
- [ ] **Known gaps:**
  - The AI call report lists extra-number calls as their own line (`VN41108~2`), not under the booking.
  - The booking page's AI Calls panel shows only the main registration.
  - The 24-hour "Allow calls" reminders go only to the main number.
  - When a B2C amendment moves a booking to a new ref, the extra numbers don't move with it.

## 4. OPS — Complaint alert WhatsApp template fixed (`fc9cb912`)

2 files · +4 / −2

- [x] **Why "Submit to Meta" failed on the live site:** Meta doesn't allow a template body to start or end with a variable. Ours ended with `{{3}}` (the complaint link). The footer doesn't count; Meta checks the body on its own.
- [x] **Fix:** the body now ends with a closing line ("Thank you."). Same 3 variables, so nothing else changes. Changed in `lib/complaints/wa.ts` (submitted text) and `lib/complaints/notify.ts` (saved copy).
- [ ] ⚠️ **The button keeps failing on the live site until OPS is redeployed.** After the deploy, submit `ops_complaint_alert` again. Until Meta approves it, only numbers that messaged us in the last 24 h get alerts.
- [ ] Not type-checked or tested against Meta (a submit goes to the live WhatsApp account).

## 5. OPS — Trip Journey (`ceb5f988`)

13 files · +1,858 / −3

- [x] **Why:** the stored statuses are stale (about 1,246 upcoming bookings still DRAFT). The new flow moves by itself from real signals.
- [x] **Built as a layer on top**, worked out when the page loads. The stored booking status, the classic Workflow buttons and the QC auto-sends are **unchanged**. No schema change, no SQL.
- [x] **The 8 steps:**

| Step | Done when |
|---|---|
| 1. Booking Confirmed | First real staff action (edit, status click, agenda or driver change, WhatsApp reply). That person is shown as **"Confirmed by"**. The automation account never counts. |
| 2. Reconfirmed | Reconfirmation desk finishes it, an AI call confirms it, or someone marks it. |
| 3. QC1 Pass | Drivers allocated + reconfirmed + agenda sent to the guest (automatic or marked). |
| 4. QC2 Pass | All tickets purchased, or no tickets. |
| 5. Ready for Trip | Client portal link sent on WhatsApp. |
| 6. On Ground · Day N | From the trip dates; each day shows whether that day's message went out. |
| 7. Feedback Done | Guest feedback form filled. |
| 8. Trip Completed | Departure day has passed (same rule as today). |

- [x] **Booking page:** Trip Journey panel just above Tour Confirmation: 8 steps, current stage, "Next:" hint, warnings, "Confirmed by (name)". Click a step to see what proved it or what's missing.
- [x] **Mark done** for work done outside the system (phone reconfirmation, agenda sent from a personal WhatsApp). Saves the name; the person who marked it or an admin can undo. Also written to the booking history.
- [x] **New page Trip Journey** (`/dashboard/journey`, sidebar + Quick Access): every trip in a date window, a count per stage (click to filter), "late only", "with warnings", "hide test bookings", 8 dots per booking.
- [x] **Settings (admins only):** due days per step; switch for whether the old "Client Confirmed" status counts as reconfirmed; switch for whether an agenda email counts or only WhatsApp.
- [x] **Live check (read-only):** of the 150 Draft bookings arriving soonest, about **30** will show as Confirmed with a name. The rest get a **Confirm booking** button.
- [ ] The last check, running the rules on made-up bookings, was **blocked by the safety hook**. The script only loads the rules file (no database, no writes); run it if allowed.

---

## Still to do

- [ ] ⚠️ **Change the server deploy script** to `scripts/deploy-safe.sh` (no `prisma db push`) before the next OPS deploy. Carried over from 4 Dec.
- [ ] ⚠️ **Accounts repo:** commit `ERP System/.githooks/` and push `Master-Live` (still 1 commit ahead).
- [ ] ⚠️ **WhatsApp templates to submit to Meta (after deploy):**
  - `ops_complaint_alert` (fixed today, item 4).
  - `aahaas_final_agenda_reconfirm` (Reconfirmation desk → Settings → Submit to Meta).
- [ ] ⚠️ **Decide on the "Both" default** for guest automations before the next deploy (from 4 Dec). It now also applies to extra numbers.
- [ ] **Reconfirmation desk, before switching Automatic on:**
  - Try it on one test booking (Test copy to me, then one AI call).
  - Work through the Fix-it centre first; most arrivals have no email (2 of 206).
  - Decide whether "Build missing agendas with AI" should stay on by default.
- [ ] **Trip Journey:** allow the rules check on made-up bookings; then decide the due days and the two switches.
- [ ] **Extra numbers:** decide whether to fix the gaps (call report grouping, booking AI Calls panel, 24-h reminders, B2C amendment carry-over).
- [ ] Tell the team the 10 staff notes and earlier complaints history are gone (from 4 Dec); check the complaint team settings survived.
- [ ] **Live writes still awaiting approval (backup + approval for each):** `whatsapp_messages` index, MMT "143" Agent ID backfill (~1,100 rows, only if wanted), SL free city tours in stored `pnl_records` totals, own-stay backlog (921 rows), Quote GPT P&L re-sync, TEMP WhatsApp tables, ElevenLabs prompt push, VN41106 duplicate, IS49189 / IS49580 / IS48914 driver-vendor onto charts, 4 AHQ… test bookings, Create Missing Agendas run.
- [ ] **Deploy (with `deploy-safe.sh`):**
  - OPS `LIVE-1.0.0v`: today's Reconfirmation desk, extra numbers, complaint template, Trip Journey; plus 4 Dec after 16:11 (guest automations "Both", Leisure Days, commit guard).
  - `Master-Live`: Detailed P&L columns, SL city tours, Sewmini's PRs, Process / Hold tables, `/pnl/db` fix.
  - Online Work `main`: filings report, earlier-days switch, Director quotes, Christmas TV, new figure.
  - TE service and Flow `AIImproved-V5`.
- [ ] **After deploy, check:**
  - Reconfirmation page loads, Fix-it centre counts, MY40030 in Needs attention, Send final agenda preview
  - Extra number on a test booking: message + `REF~2` registration + Allow request
  - Trip Journey panel and board; "Confirmed by" names on a few Draft bookings
  - Submit both WhatsApp templates
  - Carried over: Driver-Auto map, Flight Only / On Ground on a test booking, Ops Board QC1 / QC2, Guest / Agent / Both, Leisure Days Scan (preview first), IS 49571 Detailed P&L, filings report, earlier-day picker, SL board vehicle column, Daily Update PDF, NL search, Booking Logs, Detailed P&L Excel, MC Report Automate, AI Messages numbers, Agenda Edit Report, SL Driver Advance export, Christmas TV / advert
- [ ] **Decisions carried over:** QC split in the daily email; earlier-days cap; Yala safari in the city-tour rule; AI calls to both guest and agent (call-server change); Driver-Auto item 6; hide "no field changes" rows in Booking Logs; Checklist VN 2.1; MC brief in SL or VN time; WhatsApp template column; `tbl_te_feedback.booking_ref` index; mid-tour flights on MC Report; Vendor Payable ageing by departure; SELECT-only DB user; MC Excel Feed test filter; QC emails for test bookings; Own Arrangement airport times.
- [ ] Christmas party **date and place** still not set in TV control.
- [ ] Rebuild Guide PDF with chapters 07–12; Guide Part 2.
- [ ] Fix "Vehicle #981" on the AS Bookings list; new driver app build (1.2.11) + Play upload.
- [ ] 16475: Refresh API after deploy; wrong location (Ella) and duplicate transfer rows.
- [ ] ⚠️ Carried over: remove AnyDesk / laptop passwords from `OPS System/apple-holidays/CLAUDE.md` and change them; rotate the Gemini key.
