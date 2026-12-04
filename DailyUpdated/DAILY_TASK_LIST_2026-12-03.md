# Daily Task List — 3 December 2026 (Thursday)

**Owner:** Sasindu Diluranga
**Date:** 3 December 2026
**Written:** 3 December 2026, evening, from git history (OPS `LIVE-1.0.0v`, Accounts `Master-Live`, Online Work `main`) and Claude Code session notes. Covers commits from 09:31 to 17:25.

| Project | Branch | Work on 3 Dec |
|---|---|---|
| Booking System / OPS | `LIVE-1.0.0v` | 14 commits · pushed · in sync with `origin` · clean |
| Accounts System | `Master-Live` | No commits (but the Detailed P&L Excel fix is in OPS, see item 7) |
| Online Work | `main` | 1 commit · pushed · clean |
| AI Quotation / TE service (n8n-project) | `AIImproved-V5` | No commits |

> **About the commit messages:** some say *"not deployed"*. That is still true: **nothing from today is deployed.** Every commit listed is pushed (OPS and Online Work changes are committed and pushed automatically under the `wolferlk` account). Checks were type-check / lint, made-up data tests and read-only replica queries. No app was started locally (it would start live cron jobs). **Nothing was written to any live database.** Two new OPS features need new tables before they work (see "Still to do").

## What was done

1. **OPS — Vehicle type in three more places:** SL Driver Allocation board, agenda page (Vehicle & Driver card) and the Tour Confirmation PDF.
2. **OPS — Notes:** sticky-note icon next to the bell + `/dashboard/notes` page, with reminders and a 2-day fade (tables **not created**).
3. **OPS — Agent Contact switch:** "Send guest automations to the agent" routes every automatic WhatsApp and AI call to the agent.
4. **OPS — Daily Update sheet:** Malaysia / Singapore filter fixed, sidebar country buttons now work, and the **PDF button works on the ARM server** (falls back to a browser-made PDF).
5. **OPS — All Bookings NL ID search:** Make My Trip NL numbers (e.g. NL2202296129180 → IS49696) now find their booking.
6. **OPS — Booking Logs page crash fixed** ("Unexpected end of JSON input").
7. **OPS — Detailed P&L Excel export** now has the full report as real numbers, not scrambled text.
8. **OPS — New Complaints page** (`/dashboard/complaints`): AI calls, feedback forms and WhatsApp in one board, with team alerts and a 06:00 brief (tables **not created**).
9. **OPS — Help Guide:** new chapters 07–12 (Movement Chart, Agenda Edit Report, Complaints, VN Driver Sync, Feedbacks, Notes). Web page only; the PDF is unchanged.
10. **OPS — MC Report Automate:** scheduled email / WhatsApp MC reports with keyword counts (VinWonders, Symphony, Safari) and Excel.
11. **OPS — Sidebar:** Pre-checking, Reservations, Check List VN and Booking Logs moved to **Under Development**.
12. **Online Work — New face** on the stand-in check-in figure.

---

## 1. OPS — Vehicle type on board, agenda and PDF (`9e7ff118`)

7 files · +526 / −27

- [x] **SL Driver Allocation board:** under "Set vehicle" each row shows the vehicle that was sold, e.g. *VAN (Ford Transit) (8 - 8)*, with source tag (AS quote / Aahaas chauffeur / Aahaas transfer), code (#186 · type 17), pax and SIC/Private. It loads a few rows at a time, only for rows on screen. No rates or bata. The picker itself is unchanged.
- [x] **Agenda page:** the same Vehicle & Driver card as the booking page, under "Booking Details". Rates only for P&L users.
- [x] **Tour Confirmation PDF** (and Full Details & Vouchers PDF): new **Vehicle Type** row with the name only. Left out for Hotel Only or when the name can't be found. Waits at most 12 s for AppleSystem, then sends without the row.
- [ ] ⚠️ Until `booking_quoted_vehicles` exists, each AS booking on the board makes one AppleSystem quote read (max once per 10 min). A full board means many reads. Create the table before or with this deploy.

## 2. OPS — Notes (`83136886`, layout fix `2785f7be`)

24 files · +2,597 / −17

- [x] **Header icon** next to the bell: unread count, bounces on new notes, shakes when a reminder is due. Panel with For me / Sent / Reminders, search and "Mark all read".
- [x] **Write a note** on a coloured sticky note: title, booking ref, 6 colours, priority (Normal / Important / Urgent). Pick one or many people, add a whole team, or "Me".
- [x] **Fades after 2 days** by default (4h / 1 day / 1 week / 1 month / Never / any date). The sender can still see and extend expired notes under Sent.
- [x] **Reminders:** pop-up card with a chime on any page; Done or snooze 10m / 1h / 4h.
- [x] Seen-by / done-by for the sender, reactions, Pin, Reply, Hide, delete for everyone.
- [x] `/dashboard/notes` wall with Unread / Urgent / Pinned / Done filters. "Notes" in the sidebar for every staff role.
- [x] Layout fix: removed the form-plugin borders inside the note, fixed blank colour circles (added `src/lib/notes/` to `tailwind.config`, needs a rebuild), right column no longer cut off.
- [ ] ⚠️ **Needs approval:** `bash prisma/sql/apply-staff-notes.sh --check`, then run it. Creates `staff_notes` and `staff_note_recipients` (`CREATE TABLE IF NOT EXISTS`, additive only). Notes do nothing until then.

## 3. OPS — Guest automations → agent switch (`cd092dae`)

18 files · +960 / −56

- [x] New switch under Office Address on the Agent Contact card: **"Send guest automations to the agent."** Off by default, asks to confirm, read-only users can't change it. Needs a saved agent number with country code.
- [x] When on, these go to the agent's WhatsApp (or phone): daily trip plan, feedback request, ticket sends, trip-portal link, QC confirmations, "allow calls" request + reminders, AI-call registration. Existing AI calls move to the agent and move back when switched off.
- [x] If the agent number is later removed, messages are **skipped**, not sent to the guest.
- [x] Every flip is written to the booking's Contact log. No SQL: stored as a per-booking setting row (`guest_route_agent:<REF>`).
- [x] Also fixed the dark inner box in the Phone / WhatsApp fields (`intl-phone-input.tsx`).
- [ ] ⚠️ **Turning it on sends a real message** to the agent (the "allow calls" request) if auto-start is on.
- [ ] Not changed on purpose: manual AI-call Register form, manual WhatsApp chat, and the Guest WhatsApp / autopilot cards at the top of the booking page.

## 4. OPS — Daily Update sheet: SG/MY filter + PDF (`6a3c45b4`, `6166fdd4`)

- [x] **SG / MY filter:** picking Malaysia also showed Singapore (and the reverse), e.g. 16362 (SG) among MY files. Now an exact split.
- [x] **Sidebar country buttons** (VN, LK, SG, MY) now filter this page too.
- [x] **PDF button error — cause:** the server is ARM (arm64); the Chromium package only runs on x64.
- [x] **Fix:** server tries Chromium first; if it can't run, the user's browser builds the same PDF (A4 landscape, max 800 rows, header repeats, rows don't split, "Page n of N"). Tested with a made-up 300-row sheet: 33 correct pages, Vietnamese and Sinhala names fine.
- [x] Also fixed the "ARRIVAL DATE — …" band stopping one column short.
- [ ] The browser PDF is a picture: text can't be selected or searched. A 300-row sheet took ~15 s in headless Chrome.

## 5. OPS — All Bookings: Make My Trip NL ID search (`6166fdd4`, `ccff28e2`)

- [x] **Cause:** Apple System sends Make My Trip's agent number **143** as the agent ref, so **1,096 bookings** have Agent ID "143". The real NL number is in OPS's per-booking Agent ID record (~1,000 NL numbers) and, for VN, in the VN Excel checklist.
- [x] Main search, IS/VN ref search, Deep search and the PDF/Excel export now look in both places. Read-only.
- [x] Checked on the replica: **NL2202296129180 → IS49696** (SL), **NL2202536180674 → VN43301**.
- [ ] Matched bookings still show "143" as Agent ID. Fixing the stored value = change the AS import + backfill ~1,100 live rows → **needs approval**.

## 6. OPS — Booking Logs crash (`0eb480ee`)

- [x] **Cause:** since 26 Nov 23:02 the Apple System sync logs changes as `{field, from, to}` objects, not field names. The page crashed and the server returned an empty response ("Unexpected end of JSON input"). The replica has **721** such entries, so the default 7-day view never loaded.
- [x] Now reads both formats: "Apple System sync updated Quoted total …" with from → to values. Search no longer breaks on non-text values. Errors now come back as a real message with status code.
- [ ] Decision: sync runs that change nothing now show as "Apple System sync (no field changes)". Hide them if they clutter the list?

## 7. OPS — Detailed P&L Excel export (`0eb480ee`)

`detailed-pnl-panel.tsx` +175 / −16

- [x] **Was wrong:** the HTML-table converter ran cell text together, e.g. hotel total *1,180.00* + working *590.00 × 2N* became the text "1,180.00590.00 × 2N". Header, fact box, cost split, per-person costs, totals and profit were missing.
- [x] Now: **"Detailed P&L" sheet first** with the whole report top to bottom, then Summary, then one tab per section.
- [x] Amounts are real numbers (`#,##0.00`); the working moves to a **Notes** column.
- [x] Tested with a made-up booking through the real P&L renderer.
- [ ] Download one real booking's Excel after deploy and compare with the screen.

## 8. OPS — Complaints hub (`332d1c63`)

27 files · +3,358 / −4

- [x] `/dashboard/complaints` (sidebar + Quick Access). Opens on today; Yesterday / 7 days / 30 days / custom.
- [x] "Complaint radar" banner (Total / Open / In progress / Resolved, time to acknowledge, % resolved, hourly chart by severity) and channel cards (AI Calls, Feedback Forms, WhatsApp).
- [x] Board: Needs attention → In progress → Resolved (or list). Timer turns red when not picked up (15 min high / 1 h medium / 4 h low). "×3" for repeat complaints. One-click Acknowledge; Resolve needs a note.
- [x] Sources, checked every 2 min: every AI-call alert; feedback forms with any POOR area or overall AVERAGE/POOR; WhatsApp guest messages filtered by AI (same guest + same complaint within 12 h is merged). Test bookings skipped.
- [x] AI-call acknowledge / resolve also updates the alert on the call server.
- [x] Settings: teams with emails, WhatsApp numbers and routing rules; instant alerts; **06:00 morning brief** mail (boss on CC) + optional WhatsApp summary; preview / test-send.
- [ ] ⚠️ **Needs approval:** `bash prisma/sql/apply-ops-complaints.sh --check`, then run it. Creates `ops_complaints` and `ops_complaint_events` (additive).
- [ ] ⚠️ Separate file `2026-12-03-ops-complaints-wa-index.sql` adds index `whatsapp_messages (direction, createdAt)` on a large live table. Run outside busy hours, separate approval.
- [ ] Once tables exist and teams are set, it **sends real email and WhatsApp alerts**.

## 9. OPS — Help Guide chapters 07–12 (`c95b5c6d`, `8319cd37`)

20 files · +1,084 / −141

- [x] **07 Movement Chart** (agenda page): 11 topics, incl. "What changes the chart by itself".
- [x] **08 Agenda Edit Report** (own chapter, explains every total), **09 Complaints**, **10 VN Driver Sync**, **11 Feedbacks**, **12 Notes**.
- [x] 11+ new screens drawn from code with made-up guests and staff. New "A day on the desk" 06:00 step, 7 "Where do I find…?" answers, 6 glossary words. Chat moved as asked.
- [x] Chapters 08–12 show **"New · on this page only, not in the PDF yet"**. Chapters 01–06 content checked unchanged.
- [ ] PDF rebuild: add the new chapter colours to the PDF build script, then rebuild.
- [ ] Agenda Edit Report counts days in **UTC** (before 05:30 SL / 07:00 VN counts as the previous day). SL "one driver, whole tour" allocations may count as Movement edits, not driver changes.

## 10. OPS — MC Report Automate (`53f4cd6d`, fixes `ee229c16`, `0a2181ff`)

18 files · +3,224 / −545

- [x] **Automate** button next to Report Studio: MC movement report by email and WhatsApp with Excel, daily or weekly.
- [x] Starter **"🌅 Phu Quoc morning brief"**: every day 05:00, today's movements, deep search "phu quoc", counting 🎢 VinWonders, 🎆 Symphony of the Sea Show, 🦒 Vinpearl Safari and ➖ Other. Per group: movements, tours, adults, children, guests, still need a driver. Matching ignores case, spaces and accents.
- [x] Settings: days / time / timezone / date range, filters (or copy the page's filters), keyword groups, email To/CC/BCC, WhatsApp numbers, 6 colour themes. Live email + WhatsApp preview, Test (to you only), Send now, Excel download, send history.
- [x] Saved in the existing settings table (`mc_auto_report:<id>`). **No SQL.** Does nothing until someone creates and switches on an automation.
- [x] Shared MC Report row loading moved to one file so the page and the automation load the same rows.
- [x] **Studio squeezed into the header strip — fixed:** the header's blur effect shrank the popup to 70 px high. It is now drawn on the page body, full-screen, and the page behind stops scrolling.
- [ ] **WhatsApp only reaches numbers that messaged us in the last 24 h** (amber dot in the editor). Email is the safe channel for 05:00.
- [ ] 05:00 is **Sri Lanka time** (06:30 in Phu Quoc). Switch to Vietnam time if that was meant.
- [ ] After deploy, open MC Report once to confirm it still loads normally.

## 11. OPS — Sidebar: Under Development group (`35206a0b`)

- [x] Moved **Pre-checking, Reservations, Check List VN, Booking Logs** to Under Development for every role. Pages still open for the same people.
- [ ] Checklist VN **2.1** stayed where it was. Confirm whether 2.1 should move too.

## 12. Online Work — New face on the check-in figure (`7c83c52`)

2 files · +87

- [x] New figure made with gpt-image-2: different face, same pose and outfit, transparent background. Used by the TV, badge check-in, farewell show and boss page.
- [x] Old figure backed up at `.data/qr-art/default-figure-original.webp`; second option at `.data/qr-art/default-figure-2.webp`. Script: `scripts/default-figure-art.mjs`.

---

## Other — Director Board QUOTE light grey (no code change)

- [x] The Apple quotation DB host is unreachable from the laptop on every port (ping, 6633, 3306, 22, 443). The server `.env` already has the keys. Not a code bug: the DB owner must allow the server's IP, or give a new host / port.

---

## Still to do

- [ ] ⚠️ **16482 reconfirm AI call was due today (3 Dec).** Check whether it ran or was stopped. 117 AI-call services are still active.
- [ ] ⚠️ **Live writes awaiting approval (backup + approval for each):**
  - New: `staff_notes` + `staff_note_recipients`, `ops_complaints` + `ops_complaint_events`, `whatsapp_messages` index, MMT "143" Agent ID backfill (~1,100 rows, only if wanted).
  - Carried over: `booking_quoted_vehicles` (now more urgent, see item 1), `te_call_followups`, own-stay backlog (921 rows), Quote GPT P&L re-sync, TEMP WhatsApp tables, ElevenLabs prompt push, VN41106 duplicate, IS49189 / IS49580 / IS48914 driver-vendor onto charts, 4 AHQ… test bookings, Create Missing Agendas run.
- [ ] **Deploy:** TE service (n8n-project) first, then OPS `LIVE-1.0.0v` (today + 1–2 Dec), `Master-Live` (Process/Hold tables + `/pnl/db` fix), Online Work `main` (Director quotes, Christmas TV, TV hours, new figure) and Flow `AIImproved-V5` (IS49666 retries).
- [ ] **After deploy, check:**
  - Vehicle column on the SL board, agenda page for IS 49675, one Tour Confirmation PDF
  - Daily Update PDF button and the MY / SG split
  - NL search for NL2202296129180 and NL2202536180674
  - Booking Logs page loads
  - One Detailed P&L Excel against the screen
  - MC Report loads; Automate opens full-screen; Test-send the Phu Quoc brief
  - Agent switch on one test booking
  - Carried over: AI Messages numbers, Agenda Edit Report not 0, SL Driver Advance export, Christmas TV / advert
- [ ] Christmas party **date and place** still not set in TV control.
- [ ] Rebuild Guide PDF with chapters 07–12; Guide Part 2.
- [ ] Fix "Vehicle #981" on the AS Bookings list using the new catalogue lookup.
- [ ] Confirm whether TE runs from `n8n-project` or `Aahaasflow-n8nproject` (the second copy lacks both TE fixes).
- [ ] New driver app build (1.2.11) + Play upload.
- [ ] Decisions:
  - New: hide "no field changes" sync rows in Booking Logs; move Checklist VN 2.1 too; MC brief in SL or VN time.
  - Carried over: WhatsApp template column, `tbl_te_feedback.booking_ref` index, mid-tour flights on MC Report, Vendor Payable ageing by departure, SELECT-only DB user, MC Excel Feed test filter, QC emails for test bookings, guide / vendor saved number, Own Arrangement airport times.
- [ ] 16475: Refresh API after deploy; wrong location (Ella) and duplicate transfer rows.
- [ ] ⚠️ Carried over: remove AnyDesk / laptop passwords from `OPS System/apple-holidays/CLAUDE.md` and change them; rotate the Gemini key.
