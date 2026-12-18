# Daily Task List — 17 December 2026 (Thursday)

**Owner:** Sasindu Diluranga
**Date:** 17 December 2026
**Written:** 17 December 2026, about 17:30, from git history (OPS `LIVE-1.0.0v`, Accounts `Master-Live`, n8n-project `AIImproved-V5` / `AIUIUX-V2`) and Claude Code session notes. Covers commits from 10:33 to 17:22.

| Project | Branch | Work on 17 Dec |
|---|---|---|
| Booking System / OPS | `LIVE-1.0.0v` | 3 commits · about +270 / −15 · pushed · **1 file uncommitted** (item 6) · **deployed this morning (work up to 16 Dec)** |
| Accounts System | `Master-Live` | 4 commits + 1 merge · about +1,120 / −40 · pushed |
| AI Quotation / TE service (n8n-project) | `AIImproved-V5`, `AIUIUX-V2` | 2 commits + merges · pushed |
| Online Work | `main` | No commits |

> **Status:** **OPS was deployed today and the worker restarted**, so the OPS work up to 16 Dec is live. Today's own work is pushed but **not deployed** (OPS, Accounts and the n8n call server). Checks were type-check / PHP lint, replays against the read-only replica and offline tests. **I made no writes to any live database.**

## What was done

1. **OPS deploy check:** read-only proof of what is now running on live.
2. **OPS + n8n — AI call went to a number without the country code** (VN19872).
3. **n8n — AI call read a leisure day as a tour.**
4. **OPS — VN44024: unsold airport pickup became Own Arrangement.**
5. **OPS — All Bookings "Active" chip** matches the daily report rule.
6. **OPS — B2C destination AI** for hotel-less trips (in progress, uncommitted).
7. **Accounts — P&L vs invoice arrival counts** (749 vs 858): cause, fixes and a parity page.
8. **Accounts — B2C order table** drops every version of a test booking.
9. **Accounts — data-safety pre-commit hook** now tracked.

---

## 1. OPS deploy check (read-only)

- [x] Everything was deployed and `apple-booking-worker` restarted. Live proof: the agenda gate and release jobs are ticking; D-7 amendment mails sending since 16 Dec 05:00 UTC; 17 guest daily plans emailed at 05:00 UTC.
- [x] ⚠️ The agenda gate shows **OFF**: `requireConfirmedAgenda` is still false (switched off 12 Dec), so calls are not held for unconfirmed agendas until someone turns it on.
- [x] ⚠️ D-7 amendment mails are noisy: one booking save sends one mail per flight / hotel section (16867 got about 10 in a day).
- [x] Not seen yet: no "amended after confirm" team mail (no amendment since the deploy), no hotel marked No SIC yet, SG40099 parties fill only when its page is opened.

## 2. OPS + n8n — AI call to the wrong number, VN19872

OPS `79588a77` (6 files · +115 / −14) · n8n `9e7ab8ca` (3 files · +70 / −3)

- [x] **Found:** the call server's intake crashed half-way on 13 Dec (the saved row wasn't readable yet), so it kept `9686947640` without the country code. Every Allow request failed (131026) while OPS's own messages to `+919686947640` were delivered. A second cause: the call server picked the lead passenger's TC contact before OPS's guest WhatsApp.
- [x] **n8n:** waits up to about 3.5 s for the saved row instead of crashing; prefers OPS's guest WhatsApp and the first number with a country code; refreshes the stored number from OPS before calls.
- [x] **OPS:** automatic registrations retry once, read back the stored number and correct it. Reconfirm calls check and correct the number before every try, so old bad rows fix themselves. The chat bubble says "not delivered — sent to 9686947640 (no country code)".
- [ ] VN19872's live row was not corrected by hand (a live write, needs approval).

## 3. n8n — AI call read a leisure day as a tour (`650f46c9`)

3 files · +49 / −8

- [x] The 26 Dec row was marked Own Arrangement and Leisure Day but still had the old title "SIC-Marble mountain – Hoi An ancient town" and 15:00, so the AI read it out as a 3 PM tour.
- [x] Leisure Day / Own Arrangement rows no longer count as a booked service, pickup, transfer or driver; a fully own day drops the quotation tour text. Hotel Only rows tell the AI the guest arranges their own transport.
- [x] A date outside the trip ("Jan 26th") makes the AI say the trip dates and ask which day.
- [ ] ⚠️ This commit is on **`AIUIUX-V2` only**, not on `AIImproved-V5` (the call server branch). Bring it across before deploying the call server.

## 4. OPS — VN44024 unsold airport pickup (`96d4c628`)

2 files · +157 / −2

- [x] The inclusions list every airport run except a Noi Bai pickup, yet the AI chart had "HAN Airport → Hanoi" as a Private Transfer. On days in the guest's own hotels, an airport transfer at an airport the file doesn't list now becomes Own Arrangement (VN only, unclear lines keep the transfer).
- [x] Replay on 800 recent VN own-hotel files: none change (first version wrongly flipped VN41758 and VN41804; tightened). Earlier QA files unchanged. Check script `scripts/agenda-own-arrival-check.mts`.
- [ ] VN44024's saved chart still shows the old row: regenerate or edit it by hand.

## 5. OPS — All Bookings "Active" chip (`1e4b08b9`)

- [x] Arrivals from 18 Dec: the "Active" chip said 1,587 while the "N active" line said 1,583. The chip now also leaves out Pending Cancellation, the same rule as the line and the daily report.
- [x] Report UPCOMING (1,569) vs live list: the remaining gap is bookings created after the report was built (15 between 09:39 and 12:26).

## 6. OPS — B2C destination AI for trips without a hotel (in progress)

1 file · +26 / −6 · not committed (`src/lib/b2c-destination-ai.ts`)

- [x] **Found:** 209 B2C plans saved since 26 Nov; 110 came back "no usable cities". 105 are flight-only (correct). 5 are hotel-less trips (16781, 16848, 16686, 16688, 16542) because the model left the stops empty.
- [x] Fix: the prompt asks for a stop even with no hotel, and the check builds stops from the line / day cities when the model leaves them empty.
- [ ] Commit. 85 upcoming B2C trips have no AI plan (mostly older bookings on the first-product rule, e.g. 16296). A backfill moves countries between teams on live, so it needs approval.

## 7. Accounts — P&L vs invoice arrival counts (`5e813ef`)

15 files · +680 / −28

- [x] **Question:** arrivals 1–20 Dec showed 749 P&Ls but 858 invoices. **Cause:** different date fields (P&L arrival re-synced from Apple System vs the invoice's email date), the invoice board showing cancelled by default (53 CXL + 53 cancelled), stray bare-quotation invoices, and duplicate invoice chains (VN41546, VN43076).
- [x] **Built:** both boards show "Active" counts with cancelled rows in red and not counted; invoice board arrival uses the P&L arrival; duplicate-chain guard on new invoices (setting, on by default); `/pnl/db/parity` page and chips; bare-number invoices hidden; OneDrive sign-in errors shown. Gaps for 1–20 Dec: 21 → 4.
- [x] **Invoices with no P&L (Dec–Mar), checked against Apple System and OneDrive:**
  - Import from Apple System via `/pnl/db` search (6): VN40155, VN40192, VN40203, VN40225, VN40229, VN40286.
  - Create from OneDrive with Add New PNL (1): **VN40346 (arrives 18 Dec)**, PNL - VN 40346.docx, cost USD 839.43; enter arrival 18/12/2026.
  - Cancelled in Apple System, cancel instead (8): VN40139, VN41130, VN41137, VN41122, VN41166, VN41172, VN41246, IS49103.
  - Nothing to create from yet (4): VN40578, VN41509, VN42063, VN43514 (TC file only).
  - Wrong IS number (2): VN41499 → VN 41636, VN41631 → VN 41634.
  - Unknown (1): MV21733.
- [x] **Found:** every local `.env` still has the old Graph secret (Azure now says "invalid client secret"), so OneDrive can't be read from this laptop. The check used credentials given for that session only; nothing saved.

## 8. Accounts — B2C order table and test bookings (`69784b7`, `737a326`)

- [x] The invoice mail's order table removed test orders by their own number only, so AHS-16855 (an amendment of test AHS-16812) counted under Bangalore Team. It now uses the same test check as the invoice side. 16/12 table: 15 → 14.
- [x] 14 orders vs 12 invoices is expected: 2 app flight-only orders have no invoice, 1 invoice is for an order from 15/12, and 1 invoice is still unexplained (8 non-test invoices on 16/12, the mail shows 7).

## 9. Accounts — data-safety hook tracked (`f32078e`)

- [x] `.githooks/pre-commit` (set as hooks path on 4 Dec) is now in the repo, LF-only, like the OPS copy.

---

## Still to do

- [ ] ⚠️ **VN40346 (18 Dec):** create its P&L from OneDrive with Add New PNL today.
- [ ] ⚠️ **Turn on "Only after TE confirms the agenda"** in Reconfirm settings.
- [ ] **Deploy:** OPS (today's 3 commits), Accounts (16–17 Dec work + migrations, `--pretend` first), n8n call server (merge `650f46c9` into `AIImproved-V5` first).
- [ ] Import the 6 Apple System P&Ls; cancel the 8 cancelled files; review the 2 wrong-IS duplicates; ask Reservations for P&Ls for the 4 TC-only files; check MV21733.
- [ ] Put the renewed Graph secret into the local `.env` files (OPS, Accounts, Online Work).
- [ ] Commit the B2C destination fix (item 6); decide on a B2C destination backfill.
- [ ] Regenerate or fix VN44024's agenda; correct VN19872's stored call number (needs approval).
- [ ] Reduce the D-7 amendment mail noise (one mail per save, not per section).
- [ ] Find the one unexplained 16/12 invoice in the B2C order table.
- [ ] **Still open from 15 Dec:** AI calls not connecting since 13 Dec 12:48 — ElevenLabs account and call server logs.
