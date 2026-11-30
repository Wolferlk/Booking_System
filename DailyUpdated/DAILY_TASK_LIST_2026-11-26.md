# Daily Task List — 26 November 2026 (Thursday)

**Owner:** Sasindu Diluranga
**Date:** 26 November 2026
**Written:** 28 November 2026, from git history (GitHub `Wolferlk/Booking_System`, `Wolferlk/Accounts_system`) and Claude Code session history. Covers commits from 09:48 to 17:19.

| Project | Branch | Work on 26 Nov |
|---|---|---|
| Booking System / OPS | `LIVE-1.0.0v` | 6 commits · pushed · in sync with `origin` |
| Accounts System | `Master-Live` | 3 commits · pushed · in sync with `origin` |
| AI Quotation (n8n-project) | `AIImproved-V5` | No work |
| Online Work | `main` | No work |

> **About the commit messages:** many say *"Nothing is committed or deployed"*. That was true when written. **Every commit listed here is now pushed.** `3d19f87` (Accounts) carries the OPS test-send message by mistake; its files are the B2C P&L header adjustment (section 7). **Nothing is deployed.** Checks were type-check / lint / PHP syntax plus read-only queries on the replica. **Nothing was written to any live database, workbook or mailbox.**

## What was done

1. **OPS:** 🧪 **Test send** for daily WhatsApp plans — sends the real plan text to 1–2 saved staff numbers, plus a Copy message button.
2. **OPS:** B2C hotel lines no longer take an activity's country (VN order 16404 was filed as Sri Lanka / Negombo).
3. **OPS:** B2C **destination decided by AI** (gpt-4o) + "✨ Detect destination" button.
4. **OPS:** new **MC Excel Feed** — OPS movements written to the desk's Excel workbook, two-way Meeting Time / Driver Details.
5. **Accounts:** B2C P&L and invoices use **only the order-time rate**.
6. **Accounts:** second Cost (LKR) column removed from the routes & mileage table.
7. **Accounts:** B2C P&L sale = what the customer was charged (service charges + header discount) — 16399 is now a loss.

---

## 1. OPS — Daily WhatsApp Test send (`8478b84a`, `5dd35825`)

7 files · +893 / −19 · 4 files · +17 / −22

- [x] 🧪 Test send button on the floating Daily WhatsApp bar: every picked plan goes to 1–2 saved test numbers, each as its own WhatsApp. Guests get nothing.
- [x] Test numbers saved per user, checked as typed; count before sending; live run board (sent / failed / queued, Stop, Retry failed, Copy report).
- [x] Server only sends to numbers on the saved list.
- [x] Logged under `[DAILY-BRIEFING-TEST]` so the guest's real automatic plan isn't skipped.
- [x] Follow-up: the "TEST COPY" header removed — test numbers get the plan word-for-word; **Copy message** button next to Send to guest.
- [ ] Deploy, then send "hi" from the test phone first (opens the 24-hour window) and try one run.

## 2. OPS — B2C hotel ↔ lifestyle id collision (`784ef555`)

3 files · +165 / −6

- [x] **Why:** the import looked up every line's country / city in `tbl_lifestyle`. Hotel 592 (Eco Luxury, Hanoi) matched activity 592 ("Archery in Negombo") → order 16404 saved as SRILANKA / Negombo; RateHawk hotel then took "Negombo" as its city.
- [x] Lifestyle lookup only for lifestyle lines; Aahaas hotels from `hotels`; RateHawk from `ratehawk_hotels.region` → supplier fields → address; street addresses replaced by the city.
- [x] Read-only run on 16404: Hanoi / Da Nang / Ho Chi Minh City, all Vietnam.
- [x] Found 33 hotel lines since order #15500 with the wrong country.
- [ ] 11 bookings already stored wrong — fix with Detect destination (section 3) after deploy.

## 3. OPS — B2C destination by AI (`e10c2bd9`)

11 files · +941 / −13

- [x] Gathers product lines, hotel names / addresses / RateHawk region, transfer routes, flight airports, plus a rule-based country score as a hint.
- [x] gpt-4o returns the country, stops in order with nights, the city for every day and line, and store data it thinks is wrong.
- [x] Rejected (left empty) if the country isn't backed by any line, confidence < 50% or no usable city.
- [x] Used at import (country + destination), for hotel cities, and in the agenda prompt.
- [x] **"✨ Detect destination"** button (B2C only): shows proposed changes, Apply writes them, locked hotels left alone, logged.
- [ ] Deploy, then run Detect destination on 16404 and the other wrongly filed bookings.

## 4. OPS — MC Excel Feed (`78882a15`, `1e08e689`)

15 files · +2,577 / −1 · 10 files · +1,078 / −262

- [x] Settings → Operations → MC Excel Feed: one row per agenda line for every booking arriving from 1 Dec, ordered by arrival, kept up to date (~4,669 VN movements / 1,224 bookings).
- [x] OPS writes only its 17 teal columns; the 17 amber desk columns are never written; rows follow their movement when a chart is re-saved; nothing deleted ("Removed in OPS", "Booking cancelled"); Preview changes; safety stops.
- [x] Second round (user's list): Guest Contact column; two colours per booking; **Meeting Time and Driver Details two-way** (Excel → OPS has its own switch, off by default; conflicts shown with Keep OPS / Keep Excel; >60 Excel changes held back; no WhatsApp sent); banner, owner-coloured header, Lists and Read me tabs.
- [x] 14 offline scenarios pass; sample `.xlsx` generated.
- [ ] Not yet tested writing through Graph to the real workbook. (Went LIVE on cron 27 Nov — see 27 Nov list.)

## 5. Accounts — B2C order-time rate only (`d50cb43`)

7 files · +249 / −181

- [x] Modal shows one fixed order-time rate (332.667997 for AHS-16375); admin table rate 332.4252, CBSL, Today, Effective and custom rates removed.
- [x] PDF / Excel read the stored order-time rate; saved P&L rows store only order-time rates; pricing / invoice discount use it (61 orders had been booked at an "effective" rate).
- [x] Read-only dry run on 16375, 16382, 16323, 16299, 16235.
- [ ] **Decision:** 16299 / 16235 / 16323 invoice totals rise at the order-time rate (header has more money than the lines) — revise those invoices?
- [ ] Listing currency view (INR / MYR / SGD / VND) still uses CBSL.

## 6. Accounts — Routes table duplicate cost column (`97fb574`)

3 files · +14 / −15

- [x] Second Cost (LKR) column removed in the modal, PDF and Excel; each leg's cost shown once in the booking's currency.

## 7. Accounts — B2C P&L header adjust (`3d19f87`)

5 files · +231 / −13 · *commit message is the OPS test-send text*

- [x] **Why:** the P&L summed only the lines, so the 16,742.83 discount and 4,690.62 service charges on AHS-16399 never reached it.
- [x] P&L sale now = lines + service charges − order discount (same as the invoice). "Order adjustments" block in the modal, PDF and Excel.
- [x] AHS-16399: sale 83,712.57 → **71,661.92 LKR**, profit +5,492.35 → **−6,558.31 (loss)**. AHS-16382 profit USD 115.88 → 145.16.

---

## Questions answered (no code change)

- [x] AHS-16404 Eco Luxury cost: the 80.00 cost is the sale (82.40) ÷ 1.03 markup, not the supplier rate; real supplier cost ≈ USD 82.38, so the line makes ~0.02 profit, not 2.40.
- [x] Explained the 16404 Negombo cause and gave a 4-layer fix plan before coding.

## Still to do

- [ ] Deploy `LIVE-1.0.0v` and `Master-Live`.
- [ ] Order-time-rate invoice revisions decision (16299, 16235, 16323).
- [ ] Fix the 11 B2C bookings filed under the wrong country (Detect destination).
- [ ] B2C cost for markup-only lines: decide whether to price from the supplier `actual_` rates.
