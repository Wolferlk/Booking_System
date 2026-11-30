# Daily Task List — 27 November 2026 (Friday)

**Owner:** Sasindu Diluranga
**Date:** 27 November 2026
**Written:** 28 November 2026, from git history (GitHub `Wolferlk/Booking_System`, `Wolferlk/Accounts_system`, Online Work) and Claude Code session history. Covers commits from 08:43 to 17:03.

| Project | Branch | Work on 27 Nov |
|---|---|---|
| Booking System / OPS | `LIVE-1.0.0v` | 7 commits · pushed · in sync with `origin` |
| Accounts System | `Master-Live` | 3 commits · pushed · in sync with `origin` |
| Online Work | `main` | 1 commit (`1da35ef`) · pushed · in sync with `origin` |
| AI Quotation (n8n-project) | `AIImproved-V5` | No work |

> **About the commit messages:** many say *"Nothing is committed or deployed"*. That was true when written. **Every commit listed here is now pushed.** `7a877803` is titled "Update excell" but holds the Create Missing Agendas work (section 6). **Nothing is deployed.** Checks were type-check / lint / PHP syntax plus read-only queries on the replica. **Nothing was written to any live database.**

## What was done

1. **OPS:** WhatsApp mini-chat readable in dark mode.
2. **OPS:** **AI calls shown inside the chats** (mini-chat + inbox) — answered / missed / retrying cards, recording player, transcript.
3. **OPS:** **Agenda built automatically ~1 minute after a booking is created.**
4. **OPS:** MC Excel Feed booking colours actually painted (grey + sky) and checked.
5. **OPS:** WhatsApp inbox — **driver / vendor profile panel**.
6. **OPS:** **1,098 of 1,909 upcoming arrivals had no agenda** → "Create Missing Agendas" in Settings.
7. **OPS:** B2C agenda Lifestyle rows use the **admin dashboard product description**.
8. **Accounts:** B2C Daily Invoice Report — order list marks "Amended" the same way as the Results table.
9. **Accounts:** Basis column / "re-priced" badge and warning removed from the B2C order modal.
10. **Online Work:** new **Connect API** (17 endpoints) + Settings → Connect API page + docs.

---

## 1. OPS — Mini-chat dark mode (`14032287`)

2 files · +226 / −21

- [x] The booking page's dark theme turned message text near-white but left the outgoing bubble light green. Bubbles now follow the dark theme.
- [ ] Reload a booking in dark mode to check.

## 2. OPS — AI call cards in chats (`a5cf80ad`)

4 files · +729 / −28

- [x] Answered: mood, Good / Warning / Bad verdict, outcome, stars, AI summary, issues, recording player (seek, 1× / 1.5× / 2×, download), View transcript.
- [x] Missed (tries + error), Still retrying (next try), Ringing now, "Next AI call" chip; dark mode.
- [x] **Found:** ~1,500 calls in 30 days marked "missed" were never dialled (guest hadn't allowed WhatsApp calls / no number). Shown as a slim grey line instead; missed-call counts elsewhere probably overstate.
- [x] Call data checked read-only on the replica.

## 3. OPS — Agenda auto-generate after booking creation (`22aa3d87`)

9 files · +1,470 / −769

- [x] **Why:** the old auto build only ran for email / OneDrive bookings (both switched off). AS and B2C bookings got a chart only when someone opened the page.
- [x] 30-second sweep: bookings created 60 s – 72 h ago with an itinerary but no chart, up to 2 per tick → chart ready 1–2 min after the booking lands; survives restarts.
- [x] Same generator as the AI Generate button (moved to `agenda-ai-generate.ts`); per-booking lock (`agenda_autogen:<ref>`), so never a second AI call.
- [x] Agenda page shows a live step tracker while the sweep builds it, or asks the server to build now.

## 4. OPS — MC Excel Feed booking colours (`856b9a29`)

8 files · +199 / −65

- [x] **Why:** colours sent in bulk `$batch` requests — Microsoft answered "done" but nothing was coloured, and OPS never retried.
- [x] Each booking painted directly, then a few read back; self-repair spot check each sync; colour pairs in Settings (grey + sky default / mint / peach / white).
- [ ] Deploy — first sync after deploy paints every booking.

## 5. OPS — WhatsApp driver / vendor profile panel (`2dd4b8fd`)

7 files · +1,683 / −30

- [x] Driver: photo, status, plate, vendor, licence; **driver app status** (using app / code sent / not using); trips done, upcoming, km, rating; live "Now" card; upcoming trips day by day; past 120 days with guest feedback and TE call rating; vehicle and photo-check pictures.
- [x] Vendor: counts, warnings for trips missing a driver / vehicle, today / upcoming / past jobs, drivers (with open-chat button), vehicle photos.
- [ ] Not run against real data (copy had no `.env`) — check Anura's chat after deploy.

## 6. OPS — Create Missing Agendas (`7a877803`)

7 files · +829 / −10 · *commit titled "Update excell"*

- [x] Read-only count: **1,098 of 1,909 upcoming arrivals have no agenda** (Nov 27–30: 60 · Dec: 668 · Jan: 211 · Feb: 102 · Mar–Nov 2027: 57); **120 arrive in the next 7 days**. Cause: auto builder only looked at bookings created in the last 72 h.
- [x] Settings → Automation & AI → **Create Missing Agendas**: pick arrival range (7 / 30 / 90 days / all), see counts, build in the background with progress.
- [ ] **(Live write — needs go-ahead)** after deploy, run it for the next 7 days first, then wider.

## 7. OPS — B2C agenda = admin product description (`1f7733ef`)

8 files · +405 / −16

- [x] Each B2C Lifestyle row's Details / Timings now uses `tbl_lifestyle.lifestyle_description` (HTML → text), same as the admin dashboard.
- [x] B2C skips the AppleSystem confirmation fill; Refresh API works for B2C.

## 8. Accounts — B2C Daily Invoice Report "Amended" (`e71cfb3`)

3 files · +108 / −4

- [x] The order list now marks "Amended" whenever the invoice has an R number (16382, 16378), and includes in-place amendments (16347 was missing).
- [ ] Mail not generated — check the 25/11 report output.

## 9. Accounts — Basis column / re-priced warning removed (`78d4b6d`, `d7545fd`)

1 file · +1 / −2 · 1 file · +1 / −12

- [x] Basis column, per-line "order-time / re-priced" tag, the badge by Computed P&L and the yellow "re-priced from the current catalogue" warning removed. Display only.

## 10. Online Work — Connect API (`1da35ef`)

28 files · +10,647 / −11

- [x] `/api/integrations/connect/v1/…`: mark attendance (today only), view attendance (range, up to 50 employees), request / withdraw leave, save / view daily filings, employee details (EMP ID, name, office country, department), shifts, agenda, holidays.
- [x] One key per system with ticked scopes, optional IP allow-list and expiry; rate limit; dry-run mode; idempotency key; every call logged. Writes go through the portal's own functions.
- [x] Settings → Connect API: overview, clients & keys, explorer (dry runs only), call log, downloads; Postman / OpenAPI / PDF guide in `Documents/ConnectAPI/`.
- [x] 119 end-to-end checks pass on an isolated copy with no `.env`.
- [x] No new `.env` needed (`PORTAL_URL` recommended). Explained how to create a key; short email for the third-party developer drafted.
- [ ] Deploy; IP allow-list trusts `X-Forwarded-For` — treat as an extra layer only.

---

## Questions answered (no code change)

- [x] AHS-16426 P&L: transport (booking #833, 18 legs) **is** in cost and totals (Rs 134,446.43 cost / 147,891.07 sale). The −2.95 row is leg-distance rounding (838.29 vs 838.26 km), but its label wrongly says "minimum km / zone allowances". Label not changed yet.

## Still to do

- [ ] Deploy `LIVE-1.0.0v`, `Master-Live`, Online Work `main`.
- [ ] Create Missing Agendas run (live write) after deploy.
- [ ] Fix the −2.95 "rounding" label in the B2C P&L modal / PDF.
