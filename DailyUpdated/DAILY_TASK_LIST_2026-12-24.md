# Daily Task List — 24 December 2026 (Thursday)

**Owner:** Sasindu Diluranga
**Date:** 24 December 2026
**Written:** 24 December 2026, about 17:45, generated automatically from git history (OPS `LIVE-1.0.0v`, Accounts `Master-Live`, n8n-project `AIUIUX-V2`, Aahaas Flow `AIImproved-V5`, Online Work `main`) and Claude Code session notes. Covers commits from 10:00 to 17:38.

| Project | Branch | Work on 24 Dec |
|---|---|---|
| Booking System / OPS | `LIVE-1.0.0v` | 2 commits · about +1,375 / −50 · pushed (level with origin) |
| Accounts System | `Master-Live` | 4 own commits + 4 merges · own work about +4,580 / −70 · pushed (level with origin) · PR #113 and #114 (Sewmini, 2 commits) reviewed / merged |
| Online Work | `main` | 1 commit · +60 / −35 · pushed (level with origin) |
| AI Quotation / TE service (n8n-project) | `AIUIUX-V2` | No commits |
| Aahaas Flow, Online Work mobile, Admin Dashboard | — | No commits |

> **Status:** Everything is committed and pushed, but **nothing from today is recorded as deployed**, and the new screens have not been tried in a browser. Accounts checks were syntax checks, offline tests with sample figures, and read-only queries on the live replica. The live-data checks for OPS were also read-only. **Before the Accounts features can be used:** two migrations must be run (items 5 and 7), and the Apple voucher API key must be added on the server (item 5).

## What was done

1. **OPS — Amended TravelQuoteGPT bookings:** Accounts P&L and invoice are now refreshed right away (17059).
2. **OPS — Apple System amendments:** only the risky fields wait, with a decision card on the booking page (VN44182).
3. **OPS — File Handler for TravelQuoteGPT bookings** (17017, 17019).
4. **OPS — Missing guest email from the Apple System** (VN44226).
5. **Accounts — Apple hotel vouchers** fetched automatically on Payable Requests.
6. **Accounts — Aahaas Payables:** Lifestyle split into sub-categories.
7. **Accounts — Aahaas Payables:** new Driver Advance · LK tab for Sri Lanka.
8. **Accounts — Apple Payables:** Driver Advance settings box, with Aahaas following Apple's rules by default.
9. **Accounts — Reviewed / merged** PR #113 and #114 (Sewmini).
10. **Online Work — Daily report:** shows early arrivals, no longer shows late ones.
11. **QA recheck of 3 points** (read-only).

---

## 1. OPS — Amended B2C bookings sent to Accounts right away (`c9cceb2b`)

This commit also covers items 2 and 3. In total: 14 files · +1,312 / −49

- [x] **What happened on 17059:** the first invoice, AHS-17059, was raised at 10:00 for $23.12. The guest amended the booking at 10:02 and 10:08 (#17060, then #17061, now $1.04). OPS was on V3 by about 10:13, but the bookings list and P&L still showed the old figures.
- [x] **Why:** the list and P&L come from the Accounts System, whose scheduled jobs ran nothing for 35 minutes (09:46 to 10:21). The every-minute auto-invoice job was running but did not pick up the amendment.
- [x] **17059 has caught up:** Accounts raised AHS-17059R2 for $1.04 at 10:27 and refreshed the P&L.
- [x] **Fix:** when OPS picks up a TravelQuoteGPT amendment (checked every 5 minutes), it asks Accounts to refresh that booking's P&L and invoice straight away. This is the same call as the Update Booking button.
- [x] **Accounts still decides:** the invoice is revised only if the total changed, and test bookings and locked P&Ls are still refused. The result is written to the booking's version history.
- [x] **Off switch:** `b2c_amend_accounts_sync`, on by default.
- [ ] The cause of the scheduler stall and the missed revision is not known. It needs the Accounts server logs.
- [ ] Not run in the app. Not deployed.

## 2. OPS — Apple System amendments: decide on the booking page (`c9cceb2b`)

- [x] **Why VN44182 was missed:** the daily check found the amendment but held all of it as a "large change" in the Needs review list, and told nobody. Abdul then typed the changes in by hand. The check also skipped bookings arriving the same day.
- [x] **Only the risky part waits now:** agent, total, pax, a far date move, or hotels / itinerary that shrink. Everything else is applied in the same run.
- [x] **Decision card on the booking page:** each waiting field shows old → new with **Take Apple System** / **Keep OPS**, and one Apply button. It re-reads the Apple System when pressed.
- [x] **Kept values:** the same difference is not flagged again, but a new value from the Apple System is.
- [x] **More frequent checks:** today's arrivals are included, with extra passes at about 9, 11, 13, 15, 17 and 19 (Colombo time) for arrivals in the next 10 days. Off switch: `as_upsync_near_term_enabled`.
- [x] **Needs review tab:** sorted by arrival, urgent bookings marked in red, already-applied changes shown, and ended or cancelled trips folded away.
- [ ] 50 bookings are waiting in Needs review, the oldest from 25 November.
- [ ] Not run in the app. Not deployed.

## 3. OPS — File Handler for TravelQuoteGPT bookings (`c9cceb2b`)

- [x] **Rule:** the quote's own handler, otherwise the agency's handler, otherwise the Aahaas colleague who built the quotation. WhatsApp and partner owners are never used.
- [x] **On the page:** a small line shows where the name came from, and "covered by X" when a colleague is covering the agency.
- [x] **Updates:** new bookings get the name straight away, and upcoming bookings are refreshed every 30 minutes. Off switch: `b2c_file_handler_sync_enabled`.
- [x] **Names typed by hand are never overwritten.** The page shows "TravelQuoteGPT says X" with a **Use X** button instead.
- [x] **Checked on the replica:**

  | Booking | File Handler | Why |
  |---|---|---|
  | 17017, 17019 | Parinda | Built the quotation; agency 235 has no handler |
  | 17041, 17047 | Prem | Agency handler |
  | 17052 | Nifraz | Built the quotation |

- [ ] The first run will fill 378 of the 383 upcoming B2C bookings. The other 5 keep the name already typed in.
- [ ] Tell QA that 17017 and 17019 show Parinda only because agency 235 has no handler in TravelQuoteGPT. Once one is assigned, OPS follows within 30 minutes.
- [ ] Not run in the app. Not deployed.

## 4. OPS — Guest email missing from the Apple System (`a188fc09`)

2 files · +63 / −1

- [x] **Cause:** the Apple System saves the Client Email on the booking's confirm record, but the API that OPS imports from sends the guest email blank. VN44226 has no email in OPS.
- [x] **Fix:** when the email is blank, OPS reads it from another Apple System endpoint, `/api/quotation/retrieve`. This covers both new imports and later syncs.
- [x] **Existing emails are safe:** the sync only fills an empty email and never overwrites one.
- [x] **Limits:** each lookup gives up after about 10 seconds, results are kept for 2–6 hours, and a failed lookup does not stop the import or sync.
- [x] **Why it was fixed in OPS:** the code that builds that part of the API is not in the local Apple System folder. The live server runs newer code.
- [ ] Not run against the live Apple System. It still has to be confirmed that the endpoint works there with the same login.
- [ ] Not deployed.

## 5. Accounts — Apple hotel vouchers on Payable Requests (`15e76a8`)

16 files · +742 / −22

- [x] **Automatic fetch:** when a request is sent from Apple Payables 1.0 or the 1.1 / 1.3 sheets, each hotel line without a file gets its Apple voucher PDF before the email goes out.
- [x] **Finding the booking:** the quote number comes from the P&L record, otherwise from the control number. A read-only check found they agree on 1,497 of the last 1,500 records that have a quote number.
- [x] **Finding the hotel:** matched by name, with the check-in date as tie-break. Uncertain matches and cancelled stays are skipped.
- [x] **By hand:** the voucher popup has a **Get from Apple** / **Refresh from Apple** button, and a new **Apple vouchers** toolbar button fills every visible hotel line that has none. Files can still be attached manually.
- [x] **Visible result:** the message after sending says how many vouchers were attached or not found. Apple files carry an **APPLE** badge.
- [x] **Switch in the mail settings popup:** "Fetch Apple hotel vouchers automatically", on by default.
- [x] PHP, Blade and JavaScript syntax checks pass. Hotel-name matching was tested offline with sample data.
- [ ] **Needed on the server:** add `APPLE_VOUCHER_API_KEY` to the Accounts `.env`. The feature stays off until then.
- [ ] **Needed first:** run the vouchers migration `2026_12_15_090000_create_payable_request_vouchers_table`.
- [ ] Once the key is in place, test on PR-2612-0007 with Get from Apple. This only reads and sends no email.
- [ ] Requests with many hotel lines will take longer to send, up to about 75 seconds.
- [ ] Not run against the real API or in a browser. Not deployed.

## 6. Accounts — Aahaas Payables: Lifestyle sub-categories (`70ed2ea`)

7 files · +282 / −9

- [x] **Type chips under the Lifestyle tab** (Tours, Tickets, Transport, Dining and others), each with its line count and payable total. Clicking one filters the list.
- [x] **On the board:** a coloured mix bar on the Lifestyle card, a tag on each row, and a new **By type** grouping with payable, paid and payable-now totals.
- [x] **Search and Excel:** search matches sub-category names. The export has a new Type column and follows the selected chip.
- [x] **Source:** the storefront category tree, using the same ids as the n8n planner. Nothing is written to the database.
- [x] **Products without a category** are placed from the product name and marked "≈". On the live replica, 2,003 of the last 2,007 lifestyle lines already have a category.
- [x] PHP lint and JavaScript syntax check pass.
- [ ] Not seen in a browser. Not deployed.

## 7. Accounts — Aahaas Payables: Driver Advance · LK (`1dc6ce3`)

12 files · +2,864 / −1

- [x] **New tab for Sri Lanka** showing the number of bookings, the total envelope in LKR and how many are due to be handed over today.
- [x] **Booking cards:** envelope amount split by type, driver and vehicle, hand-over date, paid progress and warning flags, with filters, search and sorting.
- [x] **Envelope editor per booking:** switch types on or off, tick lines in or out, add extras (tolls and parking, driver batta, water bottles, tips), or set an override with a reason. The working is shown step by step.
- [x] **Hand-over:** pay the Advance or the Rest. The cash is split across the vendor lines and recorded as payments, so those lines are not paid twice. Lines already in a Payable Request are skipped.
- [x] **Printouts:** a receipt / voucher PDF (marked "DRAFT — NOT A RECEIPT" before hand-over) and a day sheet with a signature column.
- [x] **Settings box with 5 tabs:** envelope rules, extras, rounding and limits, Sri Lanka scope, and controls and receipt.
- [ ] **Needed before use:** run the migration `2026_12_24_120000_create_b2c_driver_advance_tables` (two new tables only).
- [ ] Not opened in a browser. Not deployed.

## 8. Accounts — Apple Payables: Driver Advance settings (`ab02167`)

10 files · +688 / −34

- [x] **New Settings button** on Apple Payables → Sri Lanka → Driver Advance, with 3 tabs and a live worked example.
- [x] **Envelope rules:** switch Transport, Attraction, Others, Hotel and Meals on or off, and choose the transport basis, advance % and held-back amount.
- [x] **Rounding, limits and controls:** rounding step and direction, a minimum envelope, a "flag above" amount, and an optional reason for overrides.
- [x] **No change until someone saves:** the defaults match the old behaviour. The old and new rounding gave identical results on 20,000 random amounts. Payments already made keep their figures.
- [x] **Aahaas follows Apple by default:** a new "Follow Apple Payables" switch copies the transport rule, sections, rounding and minimum envelope. Visa and holiday packages are always left out. Switching it off lets Aahaas use its own rules.
- [x] Code compiles, JavaScript parses, and the sums are right with sample figures. This part needs no migration.
- [ ] The transport % and held-back amount are the existing Payable Rules values, so changing them here also changes the Transport settlement section. Only people with access to Payable Rules can do this.
- [ ] Neither page has been opened in a browser. Not deployed.

## 9. Accounts — Reviewed / merged (Sewmini)

- [x] **PR #113** (`b42ed77`, 10:08): Aahaas payments added to the Accounts Received Report email, with clear messages when they are missing or unreadable, plus unit tests. 6 files · +569 / −211
- [x] **PR #114** (`10b1f92`, 15:45): a toggle for switching between the Apple and Aahaas invoice boards. 3 files · +68

## 10. Online Work — Daily report: early arrivals (`52253db`)

4 files · +60 / −35

- [x] **Shows who came in early** and no longer calls out late arrivals, in the email, PDF and Excel. Late days print as Present.
- [x] **Only the daily report changed.** The attendance register, roster and Reports pages still show late arrivals.
- [ ] Not deployed.

## 11. QA recheck — 3 points (read-only)

- [x] **Point 1, own hotels and flights:** the 22 December fixes are live. 17017, 17019 and 16992 now show the right details. QA's screenshots were taken before that deploy.
- [x] **Point 2, File Handler on TravelQuoteGPT bookings:** cause found and fix built (item 3).
- [x] **Point 3, Apple System amendment on VN44182:** cause found and fix built (item 2).
- [ ] On VN44182 the agent was typed in as "News Holidays", while the Apple System says FIT (WALK IN). This needs checking.

---

## Still to do

**Before or during deploy**

- [ ] Deploy the OPS work (items 1–4).
- [ ] Deploy the Accounts work (items 5–8).
- [ ] Deploy the Online Work daily report change (item 10).
- [ ] Run the two Accounts migrations: payable request vouchers (15 December) and B2C driver advance (24 December).
- [ ] Add `APPLE_VOUCHER_API_KEY` to the Accounts `.env` on the server.

**Testing**

- [ ] Browser-test the Accounts pages: Payable Requests vouchers, Lifestyle sub-categories, and both Driver Advance screens.
- [ ] Test Get from Apple on PR-2612-0007 once the key is in place.
- [ ] Try the OPS changes in the app: decision card, File Handler and amendment push to Accounts.
- [ ] Confirm the guest email lookup against the live Apple System, for example with VN44226.

**Follow-up**

- [ ] Get the Accounts server logs to find out why the scheduled jobs stopped from 09:46 to 10:21, and why auto-invoice missed the 17059 revision.
- [ ] Work through the 50 bookings waiting in Needs review.
- [ ] Check the agent name on VN44182.
- [ ] Assign a handler for agency 235 in TravelQuoteGPT, and tell QA why 17017 and 17019 show Parinda until then.
