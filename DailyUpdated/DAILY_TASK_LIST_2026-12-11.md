# Daily Task List — 11 December 2026 (Friday)

**Owner:** Sasindu Diluranga
**Date:** 11 December 2026
**Written:** 11 December 2026, evening, from git history (OPS `LIVE-1.0.0v`, Accounts `Master-Live`, n8n-project `AIImproved-V5`, Online Work `main`) and Claude Code session notes. Covers my commits from 09:02 to 15:44, plus the server work up to about 16:30.

| Project | Branch | Work on 11 Dec |
|---|---|---|
| Booking System / OPS | `LIVE-1.0.0v` | 11 commits · pushed · in sync with `origin` |
| Accounts System | `Master-Live` | 4 commits by me + 6 by Sewmini (PRs #88–#89 merged) · pushed · **4 files uncommitted** (item 7) |
| Online Work | `main` | No commits |
| AI Quotation / TE service (n8n-project) | `AIImproved-V5` | 1 commit + merge · pushed |

> **About the commit messages:** most OPS commits are QA-list fixes and say *"not deployed"*. All are pushed (OPS automatically, under the `wolferlk` account). **Nothing built today is deployed.** The OPS server was changed today, though: it is now split into a web process and a worker process (item 1). Checks were type-check / lint, offline tests on sample data and read-only replica queries. No app was started locally. **No SQL is needed for the OPS work, and I made no writes to any live database.** Two Accounts migrations from today are not applied.

## What was done

1. **OPS server — freezes came back; web / worker split now live** on the server.
2. **OPS — QA fixes:** #3, #6, #12, #16, #22 / #38, #24, #33, #34, #39, #41. #10 not started.
3. **OPS — B2C bookings show the Accounts P&L** instead of OPS's own import P&L (AHS-16716).
4. **Accounts — B2C order-time rate from the checkout session** (AHS-16725: mail 1,445.93 vs modal 1,445.90 vs invoice 1,446.13).
5. **Accounts — Detailed P&L "View in" USD / INR / LKR / VND** with a per-booking fixed rate.
6. **Accounts — Payable Requests:** booking invoice check before approving, and a Hold tag.
7. **Accounts — Confirm Paids supplier review panel** (in progress, uncommitted).
8. **Checked, no change made:** B2C bookings dated 31 Oct 2027; IS49303 missing from the SL Drive Log.
9. **Accounts — Sewmini's PRs merged** (#88–#89).

---

## 1. OPS server — freezes and the web / worker split

Server only; no code change.

- [x] **Freezes back** 15:59–16:03 (39 s, a Cloudflare 522, ≥ 60 s, 21 s within 3 minutes). The server split hadn't been done yet, so I sent the pm2 steps: web first, then the worker, so two schedulers never send twice.
- [x] **Found after the first attempt:** a worker `apple-booking-worker` (id 7, port 3016) was running, but there were **two** `apple-booking` entries. id 6 was crash-looping (↺ 187 → 202, port 3015 already taken). id 6 was deleted and pm2 saved (≈16:12). Roles checked: **id 2 = web, id 7 = worker.**
- [x] Freezes went on (45 s, 45 s, > 60 s) on the old web process at 1.1 GB. id 2 was restarted at 16:19; the new process started at 534 MB with no swap, and `/login` was fast 16:24–16:27.
- [ ] **Working theory:** the web process slows down as its memory grows (garbage-collection pauses). Watch memory over the next hours with `/root/ops-web-watch.log` (60 s loop).
- [ ] **Found on the way:** `/api/mail/webhook` sits behind the login check, so Microsoft's subscription validation gets 401 (mail still arrives through 5-minute polling). The OPS server's `GRAPH_CLIENT_SECRET` is still the expired value; `Azure_CLIENT_SECRET` works.

## 2. OPS — QA fixes

10 commits · about +2,750 / −130 (#33 is counted in item 3)

- [x] **#3 Evening tours got 08:00** (`3228a88f`): a night safari, night market, dinner cruise / show, water puppet or sunset tour now takes the time in its own text, otherwise **18:30** (the desk's own default). A second driven movement on the same day no longer copies the first one's 08:00. Not in Sri Lanka, where one chauffeur covers the day. 24 sample tests pass.
- [x] **#6 Missing flight details, VN40692** (`159e510d`): an airport pickup now matches flights that land on its day (VN982 saved on 01 Dec, landing 02 Dec), and names like "Da Nang Airport" / "Noi Bai" match their codes. ⚠️ Not tested; the safety hook blocked the test script.
- [x] **#12 Own-arrangement days became Private Transfer, VN42330** (`a5f8ab18`): the AI is now told which hotels are own arrangement. An own-arrangement row is no longer forced to Private Transfer, and "own arrangement for the transfer" no longer counts as a vehicle. Checks whether a transfer was actually sold that day. Tests written but not run (hook).
- [x] **#16 WhatsApp formatting** (`7fab80d0`): the inbox and mini chat show bold, italic, strike-through and clickable links the way the guest's phone shows them, without the raw `*` and `_`. Search highlighting still works. Monospace blocks and bullet lists still show as typed.
- [x] **#22 / #38 Reconfirm call after Allow** (`775ca0b6`): on the Reconfirmation desk, a guest who taps Allow is called on the next 2-minute check (09:00–19:00 guest time), and the earlier "not approved" tries no longer count. Not on the desk: an "✅ Approved" reply asks the AI call server for the waiting reconfirmation call straight away, with the same checks (arrival 1–7 days, not reconfirmed, not cancelled / test, AI calls on, agenda confirmed, call window).
- [x] **#24 Hotels with no SIC** (`0f971e71`): new Settings card listing hotels the shared coach doesn't pick up from (city, note, own switch, master switch, test box). For those hotels the agenda editor hides SIC Tour / SIC Transfer; Private Transfer and Private Transfer + SIC Tour stay. Movements already on SIC get a red suggestion; saved charts are never changed. Settings row only, no SQL.
- [x] **#33 Daily AI service call at 15:00** (part of `ca4b2604`, n8n `0566af70`): bookings registered from now on get their daily call at **3 PM guest time** instead of 18:00. One default in `lib/te/call-defaults.ts` used by every registration path, and the call server matches it.
- [x] **#34 Sidebar country on every page** (`ecd9d42b`): Complaints, Feedbacks, AI Messages, Calls Overview, Pre-checking, Reconfirmation, Journey, Agenda Confirmation, AI Call Bot alerts (new SG/MY button), AS Bookings, Cancellations, Booking Logs and B2C now follow the sidebar country. It can only narrow what someone already sees. B2C Import still brings in every order.
- [x] **#39 Mini chat missing guest replies, VN43793** (`03ffb861`): the guest has two bookings on one number (VN43793 and VN43794, 22 minutes apart), and every reply was filed under the newer one. The mini chat now also shows replies from the guest's numbers filed under their other bookings.
- [x] **#41 Daily File Arrival Change Report** (`552d866f`): 06:00 Sri Lanka time email to Arusha, Sikkandar and the Boss. It lists every file arriving today to +7 days and every change to them in the last 24 hours (who, when, old → new; Apple System changes named with the file handler), with a CSV. **Off** until turned on in Settings; the Boss's email must be added there. Checked on sample data only.
- [ ] **#10 Edit destination by hand** — not started.
- [x] Small: All Bookings search box layout tidied (`e987e3da`).

## 3. OPS — B2C P&L from Accounts (`ca4b2604` + Accounts `8a8cfb5`)

OPS 12 files · +1,153 / −14 (includes #33) · Accounts 2 files · +87 / −2

- [x] **Found:** AHS-16716 showed **+$7.83** in OPS against **−$109.17** in Accounts. OPS's own import P&L covers lifestyles only, with no transport and no order-header discount or service charges.
- [x] **Accounts:** new read-only `/api/integrations/b2c-pnl` (same shared secret, its own throttle). It returns the stored row exactly as the B2C P&L modal shows it, for every order-time currency. Nothing is written.
- [x] **OPS:** for B2C bookings, the P&L Summary card and the Detailed P&L (booking page and `/pnl`) now show the Accounts figures. If Accounts can't be reached, OPS falls back to a read-only `pnl_records` read with the same calculation. 60 s cache.
- [ ] Until the Accounts change is deployed, OPS uses the fallback.

## 4. Accounts — B2C checkout-session rate (`0dc90cb`)

7 files · +206 / −5

- [x] **Found (AHS-16725):** mail USD 1,445.93, Accounts modal 1,445.90, invoice 1,446.13. The stored rate has only 6 decimals (0.003003 → 333.0003; real 332.9932), and the invoice was raised **1 second before** the price snapshot landed.
- [x] **Fix:** rate = checkout `amount ÷ display_amount` when the checkout showed USD and its amount equals the order net (toggle `b2c.checkout_session_rate`). The invoice now **waits** up to 15 minutes after checkout for the snapshot, with auto-invoice retrying every 2 minutes. The modal's balance = total − paid when the stored balance is empty. The rate box says "from checkout (USD x)".
- [x] Read-only dry run: 72 USD-checkout orders, 52 now tie to the checkout total exactly. 16725 = 1,557.85 + 94.59 − 206.51 = **1,445.93**.
- [ ] Older orders (14xxx–15xxx) move by up to ~1.2% (e.g. 15059: 2,245.12 → 2,273.00). Stored invoices / P&L change only on a regenerate or re-sync, which are live writes and need approval.

## 5. Accounts — Detailed P&L "View in" currency (`25f9ac4`)

8 files · +862 / −16

- [x] The Detailed P&L modal (`/pnl/db`, Payable 1.0, Daily Updates) and its PDF / Excel downloads can be read in the booking currency or **USD, INR, LKR, VND**. View only: nothing stored is converted.
- [x] **Default rate, best first:** a rate fixed for the booking → the agent invoice rate → the Apple System quotation rate → the booking-day market rate → today's rate. Any of them, or a typed rate, can be picked. Invoice rows, the exchange-rate line and distances are never converted, and editing drops the lens first.
- [ ] Migration for `pnl_fx_pins` (fixed rate per booking, kept across revisions; additive) **not run**. The Fix button stays hidden until it is.

## 6. Accounts — Payable Requests: invoice check + Hold (`dbb4704`)

9 files · +630 / −22

- [x] **Booking invoice column** on Approve, Confirm Paids and the request detail: received in full / part received (%) / not received / no invoice / cancelled. Click for value, paid, balance, every receipt and the invoice PDF. New filter and a "Customer not paid in full" card. The approve popup **warns** about unpaid bookings; the approver decides, and the state at that moment is saved on the timeline.
- [x] **Hold tag** on every line, from any of the three pages, per line or in bulk, with a required reason. A held line can't be approved or paid until released; reject and withdraw still work. Holds go on the timeline; no mail.
- [ ] Migration `2026_12_11_090000_add_hold_to_payable_request_lines` (6 columns, additive) **not applied**.

## 7. Accounts — Confirm Paids supplier review panel (uncommitted)

4 files · +389 / −62 · not committed

- [ ] **In progress:** on Confirm Paids, a supplier panel shows the matched or confirmed supplier read live from Suppliers Manage (bank details included) and up to 5 near matches. A search hit can be checked before it is chosen.
- [ ] **Add a missing supplier** and confirm the line to it in one step (`paids.supplier.create`), saved as an ordinary Suppliers Manage row. Also: clicking a button inside a group header no longer folds the group.
- [ ] Finish, check and commit.

## 8. Checked today, no change made

- [x] **B2C bookings dated 31 Oct 2027** (asked about 15840): AI-quote orders briefly saved the rate's end date (2027-10-31) as the service date. OPS imported it within a minute, and its importer never updates. The store data has since been repaired. **33 OPS bookings** have that date; **6 still upcoming:** 15940, 15515 (departure only), 15840, 15960, 15798, 15874. Fix per booking: Update Booking, then Regenerate agenda (live write, needs a go-ahead).
- [x] **IS49303 not in the SL Drive Log:** the booking is fine (SRILANKA, QC1_PASS, Make My Trip, arrival **12 Dec**). The Drive Log only searches inside its date window, which was 13 Dec. Option offered: let a search ignore the date window, like All Bookings.

## 9. Accounts — Sewmini's PRs merged (#88–#89)

6 commits · about +3,160 / −64

- [x] SafeCache for raw third-party payloads, with unit tests (`03f4097`).
- [x] Bulk settlement payment processing and reporting (`223e493`).
- [x] Detailed P&L modal expand / collapse and guest travel details (`8bcaa23`); booking updates panel no longer opens by default (`87054fa`).
- [x] **B2B INR invoice layout for Sharmila Tours** (`5f119d5`).
- [x] Large refactor commit, 12 files +2,370 (`2b62768`).

---

## Still to do

- [ ] ⚠️ **Deploy** OPS (after the SQL below), Accounts and the n8n call server. Use `deploy-safe.sh`.
- [ ] ⚠️ **OPS SQL before deploy:** Activity Only (10 Dec) and Flight Only (4 Dec).
- [ ] **Accounts migrations (additive):** `2026_12_11_090000` (Hold), `pnl_fx_pins`, plus the 10 Dec ones (bulk row fixes, payment mails, Payable Requests).
- [ ] **Watch the OPS web process memory** (`/root/ops-web-watch.log`); move `/api/mail/webhook` out of the login check; put the renewed Graph secret on the OPS server.
- [ ] **After deploy, check:** #3 on an evening tour; #6 on VN40692; #12 on VN42330; #16 formatting; #39 on VN43793; B2C P&L on AHS-16716; AHS-16725 invoice = 1,445.93.
- [ ] **Settings:** add the Boss's email and switch on the File Arrival Change Report; fill in the Hotels with no SIC list.
- [ ] **Decide:** repair the 6 upcoming 2027-10-31 B2C bookings; regenerate older B2C invoices on the checkout rate or leave them; change the Drive Log search to ignore the date window.
- [ ] Finish and commit the Confirm Paids supplier panel (item 7).
- [ ] QA #10 (edit destination by hand).
- [ ] Carried over: server freeze follow-up; 8 missed Apple System cancellations; file-handler directory; Guest Auto emails on/off; `.githooks/`; Meta templates; Reconfirmation desk trial; passwords out of `CLAUDE.md`; rotate the Gemini key.
