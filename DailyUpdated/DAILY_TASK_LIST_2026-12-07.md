# Daily Task List — 7 December 2026 (Monday)

**Owner:** Sasindu Diluranga
**Date:** 7 December 2026
**Written:** 9 December 2026, from git history (OPS `LIVE-1.0.0v`, Accounts `Master-Live`, Online Work `main`) and Claude Code session notes. Covers commits from 09:34 to 18:09. (No work on Sunday 6 Dec.)

| Project | Branch | Work on 7 Dec |
|---|---|---|
| Booking System / OPS | `LIVE-1.0.0v` | 8 commits · pushed · in sync with `origin` |
| Accounts System | `Master-Live` | 2 commits by me + 7 by Sewmini (PRs #76–#78 merged) · pushed · `.githooks/` still not committed |
| Online Work | `main` | 4 commits · pushed |
| AI Quotation / TE service (n8n-project) | `AIImproved-V5` | No commits |

> **About the commit messages:** some say *"uncommitted"* or *"not deployed"*. Every commit listed is now pushed (OPS and Online Work are committed and pushed automatically under the `wolferlk` account). An OPS deploy ran on the server some time after 13:07: its build warned that `computeReadiness` was missing (item 6), so that deploy shipped a broken QC module, fixed at 14:08 but waiting for the next deploy. Checks were type-check / lint, offline logic tests and read-only replica queries. No app was started locally. **No SQL is needed for anything built today (OPS / Online Work), and I made no writes to any live database.** Sewmini's Accounts PRs add 3 migrations (see item 10).

## What was done

1. **OPS — Agenda Confirmed seal:** TE slides "Confirm agenda" on the Movement Chart, and from then on no automation can change it.
2. **OPS — Agenda goes to the guest only after TE confirms:** D-3 send by email + WhatsApp, reconfirmation calls and final-agenda emails all wait for the seal.
3. **OPS — VN SIC pickup times** as editable conditions in Settings, applied when the AI builds a VN chart.
4. **OPS — Guest Reach 360:** an "Expand · 360°" view on Guest Autopilot showing every number, message, call and email for a booking.
5. **OPS + Accounts — Checklist VN dates read wrong (VN43694)** and tour-code search fixed in both systems.
6. **OPS — Broken QC module restored** after two sessions used the same file name.
7. **OPS — Checklist VN sheet "Graph can't reach the link"** message was a display bug.
8. **OPS — AI Call Bot Calls Overview** tiles now add up to the total.
9. **Accounts — Payable 2.2VN:** checklist CODE "Meal" filed under Meals, not Day Cruise.
10. **Accounts — Sewmini's PRs merged** (#76–#78): settlement changes, payable change emails, USD rates on invoice payments, cancellation approver, email search indexes, P&L amendment runner.
11. **Online Work — System access page:** every system a person can sign in to (OW, OPS, ERP, Admin Dashboard, Flow, Connect, Supplier), read-only.
12. **Online Work — Department move** now asks for confirmation and logs where the person came from.

---

## 1. OPS — Agenda Confirmed seal (`5b0d4b93`)

17 files · +976 / −11 (includes the 5 Dec daily task list)

- [x] **New card under Booking Details** on the Movement Chart (`agenda-seal-card.tsx`):
  - Before: "Is this agenda correct?" with a green **Slide to confirm agenda** and an optional note.
  - After: a stamped **TE CONFIRMED • AGENDA LOCKED** seal with name and time. Header shows **Confirmed**; **Edit agenda** becomes **Locked · confirmed**.
  - "Shield held back N automatic changes": click to see which automation wanted to change what, and when.
  - Orange **Slide back to unlock & edit** with an optional "What needs to change?" note.
  - Full history of confirms and unlocks, also written to the booking logs. If the chart drifts from what was confirmed, a warning and **Re-confirm as it is now**.
- [x] **Who can slide it:** Travel Experience, Ground & Travel Experience and admins.
- [x] **Blocked once confirmed:** flight meeting-time fill, MC Excel Feed meeting times, VN Excel auto-update, VN Driver Sync time fill, hotel meal plan sync, Leisure Days marking, mail / OneDrive rebuild, OPS AI edits, version restore (agenda kept), the full-booking API, the SL board Hotel Only switch, and manual edits on the chart.
- [x] **Drivers can still be allocated** on a confirmed agenda; only the movements are locked.
- [x] **No SQL.** Stored in `system_settings` (`agenda_confirmed:<REF>`). Core logic in `lib/agenda-confirm.ts`; any new code that writes to the agenda must check the lock there.
- [ ] Decide whether driver allocation should also be locked.

## 2. OPS — Agenda released only after TE confirms (`4ecf767a`)

32 files · +1,888 / −217

- [x] **Automatic agenda send:** the old job emailed the agenda to *every* guest arriving in 3 days, confirmed or not. Now only confirmed agendas go, by **email and WhatsApp** (same approved template as Send Movement Chart):
  - D-3 from 09:00 guest local time.
  - Confirmed late (D-2 / D-1): goes within minutes of confirming.
  - Unlocked, changed and confirmed again after sending: the updated copy goes once.
  - Not confirmed: held, and the booking log says so.
- [x] **Reconfirmation desk:** AI calls and final-agenda emails also wait for the seal. The booking shows "Agenda not confirmed by TE" with **Open agenda to confirm**. New desk setting, on by default.
- [x] **Agenda page:** "Guest delivery" card under the slider: Agenda built → TE confirmed → D-3 send → Delivered, with countdown, recipients, WhatsApp ticks, history and **Send now**.
- [x] **Send Movement Chart window** shows whether the agenda is confirmed (manual send still allowed, with a warning) and is remembered, so the automatic send won't repeat it.
- [x] **AI Messages:** new "Confirmed agenda · D-3" panel: % of upcoming arrivals confirmed; Sent / Scheduled / Held / Needs TE confirm / Failed; a "Next sweep" preview that sends nothing; settings.
- [x] Tested offline on 16 situations (not confirmed at D-3, confirmed late at D-1, changed after sending, already sent by hand, failed and retrying, …). All correct. **No SQL.**
- [ ] ⚠️ **On deploy:** WhatsApp is a new channel for this send, so confirmed agendas start going to real guests' WhatsApp too (can be switched off in AI Messages → panel settings first). Unconfirmed D-3 arrivals stop getting the email they get today.
- [ ] Not covered: when the desk's Automatic is off, the external AI-call server still runs its own reconfirmation calls; OPS can't hold those.

## 3. OPS — VN SIC pickup times (`981a27a0`)

7 files · +863 / −3

- [x] The desk's SIC timing sheet is now a list of conditions in **Settings → VN SIC Pickup Times**: on / off each, edit, reorder, delete, add; plus a master switch.
- [x] Each condition: words the tour title must contain (`,` = all, `|` = either), optional From-point / Details words, pickup window or single time, meal, "keep if already at this time", and an extra row after it (e.g. Water Puppet Theater → hotel at 6:00 PM). First match from the top wins.
- [x] **Test a tour title** box; separate **Indian meals** switch (Local Lunch → Indian Lunch).
- [x] **Where it applies:** new VN charts built by AI (SIC rows only, airport rows skipped), and a new **Apply SIC times** button in the VN agenda editor (draft only until Save). Saved charts are not changed by saving Settings.
- [x] Tested on 18 real VN tour titles; each hit the right condition. **No SQL** (`system_settings`).
- [ ] **Choices to confirm with the desk:** Meeting Time = start of the window; "Marble Mountain, Coconut Forest and Hoi An" takes the Coconut Forest time; Hoang Ngan return bus recognised by a pier / cruise pickup (no data to check); South Island (John Tour) always 8:30–9:00; "15:00 PM" format not used; unlisted Halong cruises fall under "Any other SIC tour" 7:30–8:00.

## 4. OPS — Guest Reach 360 (`d7ec3009`)

6 files · +1,462 / −391

- [x] **Expand · 360°** button in the Guest Autopilot header opens a full-screen view:
  - **Banner:** who gets auto messages and AI calls (Guest / Agent / Both), daily plan time, days to arrival; counters for numbers connected, messages sent / read, replies, calls answered / placed, call permission allowed / asked.
  - **Countdown timeline:** D-7 reconfirmation → D-3 agenda → D-1 first plan → trip days → departure feedback → after-tour call, each with done / due / missed / off and the reason (e.g. "Will skip unless fixed · no guest email · booking is draft").
  - **Connected numbers:** one card per number (guest WhatsApp, extra numbers, agent WhatsApp / phone, guest phone, passengers) with auto status, call permission, sent / read / failed bar, replies and an Open chat link. Click a card to filter the tabs.
  - **Tabs:** Messages (by day, type chips, ticks), AI calls, Emails.
- [x] Read-only API `GET /api/bookings/[ref]/guest-reach`.
- [ ] Not checked against VN43761's real data (the safety check blocked it). Open VN43761 → Expand after deploy.
- [ ] ⚠️ This commit also overwrote `booking-readiness.ts` (see item 6).

## 5. OPS + Accounts — Checklist VN dates and tour-code search (`5206550a`, Accounts `535126a`)

OPS: 2 files · +93 / −2 · Accounts: 1 file · +9 / −2

- [x] **Why VN43694 was missing in OPS Checklist VN 2.1:** its arrival was saved as 12 Jul instead of 7 Dec. The desk's Excel reads typed dates as month/day, so "7/12/2026" becomes 12 July; "16/12/2026" stays text and reads correctly. **106 tours** were wrong this way, almost all December arrivals (e.g. VN43692 8–11 Dec saved as 12 Aug → 12 Nov).
- [x] **Fix (`parse.ts`):** each date is also tried with day and month swapped, keeping the reading that fits the DAYS column. Line dates ("dd/mm") are corrected when only the swapped date falls inside the tour. Tested on a read-only copy of the real workbook: VN43694 → 07–16 Dec, 290 tours in December.
- [x] **Board search:** typing a tour code ("VN43694" or "vn 43694") searches every month, whatever the month picker says.
- [x] **Accounts Check List:** that page reads the ERP Vietnam P&L, where the code is saved as "VN 43694" with a space. The search now ignores spaces, dashes and dots.
- [ ] One tour is impossible in the sheet itself: **VN40522** (4 Dec → 29 Nov, 1 day). Ask the desk.
- [ ] After deploy: Settings → **Full re-read** so stored rows get the corrected dates.

## 6. OPS — QC module restored (`8dd57532`)

2 files · +606 / −195

- [x] **What went wrong:** `d7ec3009` overwrote `src/lib/booking-readiness.ts` (the QC checklist, `computeReadiness`, used by 13 files) with an unrelated "readiness trio" (VN checklist / agenda seal / P&L) from another session that picked the same file name.
- [x] **Effect on the server:** the build only warned, but the deployed code broke the Trip Journey panel, the reconfirm-delay check, the Ops Board and ops reports, and the scheduled auto-reports.
- [x] **Fix:** QC file restored; the trio moved to `booking-readiness-trio.ts`.
- [ ] ⚠️ **Needs the next OPS deploy** to repair the live site.

## 7. OPS — Checklist VN sheet link message (`03939383`)

4 files · +51 / −18

- [x] The red "Graph can't reach the link" was a display bug. The new link works (Graph opens Checklist 2026.xlsx), production has used it since 5 Dec, and every sync succeeded, including Sync now at 09:09.
- [x] **Cause:** after Sync now / Save, the server returned the card without the file details and admin flag, so the card read "no file details" as "unreachable" and hid Save / Full re-read. Fixed; reloading the page clears it until deploy.
- [x] The old default link was deleted on Tina's OneDrive; the default is now the new link.

## 8. OPS — Calls Overview tiles add up (`8be425c1`)

1 file · +21 / −7

- [x] The three tiles came to 158 of 281 because **123 skipped calls** had no tile. Now: Answered 43 + Missed 77 + Not dialled 38 + Retrying 0 + Not called 0 + **Skipped 123** = 281. "On call" counts under Retrying.
- [x] Answer-rate card explains the gap ("38 not dialled · 123 skipped"); Reconfirm / On-tour / Post-tour cards also show pending and skipped (e.g. Reconfirm "4 ans · 2 miss · 8 n/d · 40 skip").

## 9. Accounts — Payable 2.2VN "Meal" code (`fbaa841`)

1 file · +11

- [x] VN42965's "Meal – lunch, PVT Da Nang Combo (…)" was filed as **Day Cruise**: the code map didn't know "Meal", so the text guess matched "Basket Boat".
- [x] meal / meals / lunch / dinner / breakfast now map to **Meals**, and a line that opens with a meal word is guessed as Meals before the boat rule.
- [ ] If someone later saves the board settings, the stored code map replaces these defaults.

## 10. Accounts — Sewmini's PRs merged (#76, #77, #78)

- [x] **Settlement changes** (`86a4de3`, `eb547fc`): compares settled payable reports, outstanding amounts, new page + tests. Migration `2026_12_05_120000_add_settled_reports_to_payable_records`.
- [x] **Payable change notifications** (`98701a9`): `payables:notify-changes` command emails recipients when a paid payable line is amended; recipient management. Migration `2026_12_07_120000_create_payable_change_notifications_table`.
- [x] **Cancellations** (`69e8fbd`): uses the signed-in user as the actor; approver selection updated.
- [x] **Invoice payments USD** (`b175666`, `99853d6`): USD rate calculations with loading / missing states.
- [x] **Email search** (`89bd8ec`): indexed queries. Migration `2026_12_07_130000_add_incoming_email_search_indexes`.
- [x] **Mail fetch status** (`dff017f`): mailbox authentication errors handled and shown; **P&L amendment runner** (`72c39cd`) with review emails.
- [ ] ⚠️ **3 new migrations** to preview with `php artisan migrate --pretend` and approve before the next Accounts deploy (all additive).
- [ ] The new scheduled command will email people on deploy; confirm recipients first.

## 11. Online Work — System access page (`6fcd41a`, `f66a707`, `b89aa82`)

19 files · +2,988 / −66

- [x] **New page** Settings → System access (sidebar under Fleet). Search a person by name or email and see every system they can sign in to, matched by email.
- [x] **Systems (7 columns):** OW, OPS, ERP, ADM (Admin Dashboard), FLOW, CNX (Aahaas Connect), SUP (Supplier · Supplier AI).
- [x] **Person card** (role, level, status, last sign-in, link to that system's user screen), **Access matrix**, **Review** (leavers who can still sign in, accounts with no employee, admin in 3+ systems, ERP no sign-in 90+ days), **Requests** history, **Systems** tab with "Apps inside" bars.
- [x] **Flow:** 82 staff accounts (4 super admins, 5 team leaders, 73 staff) in 5 teams; 27 Apple Team members have no Flow login; 488 outside accounts counted, not listed.
- [x] **Connect:** 32 staff listed; 323 agency logins in 221 agencies counted only. **Supplier:** 29 super admins + 9 staff listed; about 2,527 vendor logins counted only. 12 super admins have used Supplier AI.
- [x] **Protects live data:** only Online Work admin levels change directly (from a file). Every other system is read-only; a change raises a request with a link, and the page marks it Verified when it sees the change. Only super admins can change anything.
- [x] Replica counts: OPS 56 staff logins (39 active), ERP 19, Admin Dashboard 42.
- [ ] Add `N8N_BASE_URL` / `N8N_API_KEY` if an n8n server should be shown.
- [ ] Decide whether the page should change OPS / ERP access itself (needs a write-capable DB login; deliberately not built).
- [ ] Check the staff email domains (`SYSTEM_ACCESS_STAFF_DOMAINS`, default aahaas.com, appleholidaysds.com).

## 12. Online Work — Department move confirmation (`472d626`)

5 files · +397 / −17

- [x] Attendance, filings, activity, leave, shifts and roster were already kept with the person on a move. Three real problems fixed:
  - The dropdown saved instantly; now a **confirmation box** shows old → new department, what stays (attendance days), and warns if their team will be cleared, they head the old department, or they are on its roster. It lists earlier moves.
  - The team was cleared silently; now recorded.
  - The log stored only the new department; now from / to / team cleared, including moves from Master edit.
- [x] Picking the same department does nothing.

---

## Still to do

- [ ] ⚠️ **Deploy OPS with the QC module fix** (item 6); the live site's Ops Board, reports, Trip Journey and auto-reports are broken until then.
- [ ] ⚠️ **Server deploy script → `scripts/deploy-safe.sh`** (no `prisma db push`). Carried over from 4 Dec.
- [ ] ⚠️ **Accounts:** commit `ERP System/.githooks/`; preview + approve the 3 new migrations before deploy.
- [ ] ⚠️ **Before deploying item 2:** decide whether confirmed agendas should also go by WhatsApp; tell TE that unconfirmed agendas will no longer be emailed at D-3.
- [ ] After deploy: Checklist VN **Full re-read**; open VN43761 → Expand · 360°; check the SIC choices with the VN desk; ask about VN40522.
- [ ] WhatsApp templates to submit to Meta: `ops_complaint_alert`, `aahaas_final_agenda_reconfirm` (from 5 Dec).
- [ ] Carried over from 5 Dec: Reconfirmation desk trial before Automatic; Trip Journey due days; extra-number gaps; "Both" default; live writes awaiting approval; Christmas party date and place; Guide PDF; AnyDesk / laptop passwords out of `CLAUDE.md`; rotate the Gemini key.
