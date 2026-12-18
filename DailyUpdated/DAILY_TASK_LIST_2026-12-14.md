# Daily Task List — 14 December 2026 (Monday)

**Owner:** Sasindu Diluranga
**Date:** 14 December 2026
**Written:** 17 December 2026, from git history (OPS `LIVE-1.0.0v`, Accounts `Master-Live`, n8n-project `AIImproved-V5`, Online Work `main`) and Claude Code session notes. Covers my commits from 08:36 to 18:16.

| Project | Branch | Work on 14 Dec |
|---|---|---|
| Booking System / OPS | `LIVE-1.0.0v` | 20 commits · about +11,200 / −420 · pushed |
| Accounts System | `Master-Live` | No commits by me · 3 PRs merged (#93, #94, #95) with 7 commits by Sewmini |
| AI Quotation / TE service (n8n-project) | `AIImproved-V5` | 1 commit + merge · pushed |
| Online Work | `main` | No commits |

> **Status:** everything was pushed on the day, but nothing was deployed on 14 Dec. **The OPS work was deployed on 17 Dec** and the worker was restarted (see the 17 Dec list). Checks on the day were type-check / lint, offline mock-ups and read-only queries. **I made no writes to any live database.**

## What was done

1. **OPS — VN43915 agenda:** duplicate airport drop, made-up airport text and AI text where Apple System had no description.
2. **OPS — VN SIC times:** set automatically on a new agenda; "Apply SIC times" is now an ON / OFF switch.
3. **OPS + n8n — Missing Agent ID / Sales Person / guest name** filled from the quote system.
4. **OPS — Tour Missing Details page** (new): flights, own hotel names, guest phone / email from D-11.
5. **OPS — AI Mails page** (new): every tracked mail thread with AI replies.
6. **OPS — Tickets get a movement day;** MC Report Tickets column.
7. **OPS — Reconfirmation, IS49696 never called:** cause found and fixed; Call now / WhatsApp now / Email now buttons.
8. **OPS — D-7 amendment:** permanent icon, tab-title count, sound and mute.
9. **OPS — Daily report:** D-7 tiles, Agenda confirms tile, AI communications section, D-10 chart dates.
10. **OPS — WhatsApp:** Meta 131000 auto-retry; Allow-calls requests shown in the chats.
11. **OPS — Layout fixes:** page header, Settings side panel, Ops Board readiness tiles, Reconfirmation desk, Arrival Change Report mail.
12. **OPS + Accounts — Santa flies 8 routes** in the festive theme.
13. **Accounts — Sewmini's PRs merged** (#93–#95).

---

## 1. OPS — VN43915 agenda fixes (`e5575c24`, `452389f0`)

9 files · +416 / −19

- [x] **Fix 1, extra day:** the agenda builder added a second airport drop because its safety check matched itinerary lines by title words. An airport line now counts as covered when there is an airport transfer on the same date going the same way. Each row stands in for only one line. Applies to AI Generate and the email / TC import.
- [x] **Fix 2, made-up airport text:** an airport transfer with no flight now uses the itinerary's own text for that day (VN43915 26 Dec: "Transfer to airport for home bound flight"). The invented "Pickup from hotel lobby at 10:30…" is gone.
- [x] **Fix 3, AI text when Apple System has no description:** the row shows the confirmed itinerary title as it is (only when the match is clear: same date, ≥ 60% of title words, no tie).
- [x] Both check scripts pass. A real generation was not run (it would call OpenAI and write to live).

## 2. OPS — VN SIC times (`5386db3e`)

3 files · +171 / −44

- [x] **Why the first chart had no SIC times:** two later steps in the same run overwrote them. The SIC step now runs last.
- [x] **"Apply SIC times" is an ON / OFF switch** on VN agenda pages. ON sets the Settings times on every SIC tour. OFF restores the earlier times (or clears them), removes added rows, and never touches a hand-typed time. Still needs Save. Disabled when the agenda is confirmed.

## 3. OPS + n8n — Booking page fills blank Agent ID / Sales Person / guest name

OPS `10c26e42` (3 files · +169) · n8n `2cf04e17`

- [x] **OPS:** when a booking page opens with a blank Agent ID or Sales Person, or a lead guest still called "Aahaas Enquiry", OPS asks the n8n quote system and fills only the blanks. At most once per 10 minutes per booking; the page waits at most 2.5 s.
- [x] **n8n:** at confirmation, the real guest name now goes to Apple System instead of "Aahaas Enquiry" (Small & Medium payload).
- [ ] Follow-up on 16 Dec: the web link returns nothing on live, so OPS now reads the quote database directly (see 16 Dec).

## 4. OPS — Tour Missing Details page (`4070d65c`)

23 files · +4,291

- [x] New page next to Agenda Confirmation. Default window D-11, presets D-3 / 7 / 11 / 14 / 30.
- [x] Flags missing arrival / departure flights, own-arrangement hotel names, guest phone and guest email. Skips what a file type never needs (Hotel Only, Activity Only, Flight Only) and test bookings.
- [x] Tiles, advanced filters, CSV export, "Ask selected now", and a booking drawer (checklist, next email / WhatsApp preview, upload link, AI suggestions, quick entry, timeline).
- [x] **Emails:** one thread per booking to guest + agent, CC from Settings; reminders and the urgent D-3 chase are replies in the same thread. A no-login upload form; guests can photograph their e-ticket.
- [x] **Replies:** read every 10 minutes by GPT-4o; only fills blanks; below 70% confidence it waits for one-click Apply.
- [x] Settings card with master switch, schedule, reminders, CC, "Preview today's round", Run now and a test email.

## 5. OPS — AI Mails page (`5e05487f`)

12 files · +2,012

- [x] `/dashboard/ai-mails`: every tracked thread (Mail Box, Tour Missing Details, VN supplier requests) with source tag, activity chart and click-to-filter figures (Conversations, Needs reply, Unread, Answered %, Failed).
- [x] Every address on the thread is shown and pre-filled in CC; a CC Team panel shared with Mail Box.
- [x] Reply all in the same thread, AI summary, and AI writing buttons (Write, Improve, Shorter, Formal, Friendly, Fix grammar, Translate, Ask AI).
- [ ] Checked only with sample data in a headless browser.

## 6. OPS — Tickets have a movement day (`f9a9c7a9`)

10 files · +1,605 / −16

- [x] Each ticket card has a Movement day picker and ✨ Suggest (AI gives the day, confidence and reason). "AI: place N on days" suggests days for all unplaced tickets for review.
- [x] **MC Report Tickets column:** 🎟 uploaded / total per movement (green / amber / red); On Ground counts as done; click opens a tickets popup where tickets can be added.
- [x] No database change: tickets already had a movement field.
- [x] **Found:** 0 of 4,767 tickets from the last 60 days were linked to a movement, so the column will show "N to place" at first.

## 7. OPS — Reconfirmation: IS49696 never got a call (`5054fb56`)

16 files · +653 / −52

- [x] **Found:** the desk had no number with a country code at 09:47, so it skipped the AI call. A number was added at 10:25, but the case went on to send the final agenda instead of calling, and the WhatsApp PDF upload failed 3 times with Meta 131000 (no retry) → "Needs a human".
- [x] **Fix:** a number added later (or AI calls switched back on) returns the booking to AI calls. The PDF upload now retries Meta's temporary errors.
- [x] **New bar in Guest Reach 360:** Call now / WhatsApp now / Email now / Retry now, each with a confirm step.
- [x] Told the team to press Call now for IS49696 on live the same day (arriving 15 Dec).

## 8. OPS — D-7 amendment alert additions (`6c6f0188`)

5 files · +590 / −12

- [x] Permanent D-7 icon next to the ⚡ last-minute icon: lists every booking amended in the D-7 window (incl. tours ended in the last 3 days), what changed, who changed it and who took it; filters and "I've got this".
- [x] Count in the browser tab title; sound and mute buttons shared with the last-minute popup.

## 9. OPS — Daily Operations report

`2a86987a`, `e85cd5b3`, `03f8e745` · about +645 / −46

- [x] **AI communications section:** WhatsApp messages, AI calls and mails in the daily report.
- [x] **Summary tiles:** D-10 Drivers and the 10-day Reconfirmed tiles removed; Reconfirmed is now **D-7** (tomorrow to +7 days); new **Agenda confirms** tile (same rule as the Ops Board column); Complaints show their time range; On ground / Upcoming explain what they count and now leave out pending cancellations.
- [x] **D-10 Arrivals chart** shows dates (15 DEC … 24 DEC) instead of D-1 … D-10.
- [x] Checked with made-up numbers and a screenshot only.
- [ ] Asked: remove the "282 tours need a driver" chip and the D-10 driver section too?

## 10. OPS — WhatsApp

- [x] **Meta 131000 auto-retry** (`619863df`, 5 files): the inbox send now retries Meta's temporary error and shows a plain message if it still fails. Nandini's test sends were a Meta-side failure, not our template.
- [x] **Allow-calls requests in the chats** (`6027a7f6`, 3 files): each automatic call request now shows as a bubble with ✓ / ✓✓ / read status, or red "held back by Meta" with the reason. E.g. VN43598 shows 7 requests it never showed before. The message text isn't stored, so only status is shown.

## 11. OPS — Layout fixes

- [x] **Page header** (`aa1971e5`, `4e32f614`): the title keeps at least 12rem; page buttons and icons split onto two right-aligned lines when they don't fit. The agenda page buttons get their own toolbar row.
- [x] **Settings side panel** (`494ea193`): scrolls on its own and keeps the highlighted section visible.
- [x] **Ops Board readiness tiles** (`4c5c3e9a`): all 7 tiles share one layout; laptop fills 4 + 3; "done" in green. Reconfirmation desk pipeline, fix-it tiles and lanes tidied.
- [x] **File Arrival Change Report mail** (`14110e54`): Gmail / Outlook strip gradients, so the header was white on grey. Now has solid colours with the gradient as an extra layer.

## 12. OPS + Accounts — Santa routes (`330040d1`)

- [x] Santa flies 8 routes (Skyline, Swoop, Loop, Dive, Rainbow, Moon, Gift drop, Zoom); every route is used before any repeats. Same code in OPS and Accounts.

## 13. Accounts — Sewmini's PRs merged

- [x] **#93** late entries for receipts in reports and mails; B2C origin with agency / staff; B2C destination filter; MMT invoices without exchange rate; Accounts Paid and Non-Tour Costs pages.
- [x] **#94** exchange rate display in the Detailed P&L sheet. **#95** payable approval with document attachments.

---

## Still to do (as of 14 Dec)

- [x] ~~Deploy OPS~~ — done 17 Dec.
- [ ] Send a test of the Arrival Change Report after deploy; the "To" box is still labelled "CC (optional)".
- [ ] Place tickets on movement days ("AI: place N on days").
- [ ] Decide whether to remove the remaining D-10 driver chip / section from the daily report.
- [ ] Upstream: the AI call system should save Meta's message id for each call request so the text and time can be shown.
