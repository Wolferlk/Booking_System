# Daily Task List — 23 November 2026 (Monday)

**Owner:** Sasindu Diluranga
**Date:** 23 November 2026
**Written:** 28 November 2026, from git history (GitHub `Wolferlk/Booking_System`, `Wolferlk/Accounts_system`, `parindaSathsara/n8n-project`) and Claude Code session history. Covers commits from 08:24 to 18:28.

| Project | Branch | Work on 23 Nov |
|---|---|---|
| Booking System / OPS | `LIVE-1.0.0v` | 11 commits · pushed · in sync with `origin` |
| Accounts System | `Master-Live` | 10 commits · pushed · in sync with `origin` |
| AI Quotation (n8n-project) | `AIImproved-V5` | 1 commit by me (`b3ccd5cf`) + 1 merge · pushed. (4 other commits on the branch today are not mine: ElevenLabs cutover, order-info repository, sales-call E.164, Instagram token.) |
| Online Work | `main` | No work |

> **About the commit messages:** many say *"Nothing is committed or deployed"*. That was true when written. **Every commit listed here is now pushed.** Some commits also hold more than their message describes, because work was committed in batches. Most changes were checked with type-check / PHP syntax check only. Live databases were only read; **nothing was written to any live database by me.** The read-only replica and prod-4 timed out for part of the day, so some checks could not be run.

## What was done

1. **OPS + AI Quotation:** own-arrangement hotel names (SME / Corporate) now reach OPS.
2. **OPS:** Destination shows the country when a booking has none (booking page + Word agenda).
3. **OPS:** MC Report slow loading / freezing fixed (paged rows + 2 new date indexes, SQL not yet applied).
4. **OPS:** MMT flights missing on long tour confirmations — read limit raised.
5. **OPS:** "Day at leisure at the Hotel!" no longer added to activity descriptions (VN43421).
6. **OPS:** WhatsApp "[customer replied]" stand-ins replaced by the real message.
7. **OPS:** Passengers card — AI Auto-fill button no longer covers the History icon.
8. **OPS:** Agenda service types — Shared / leisure rows no longer forced to Private Transfer.
9. **OPS:** Agenda Maps — page no longer jumps under the header when Play is pressed (QA #11).
10. **OPS:** New agendas auto-fill descriptions from the AS confirmation.
11. **OPS:** WhatsApp inbox — Drivers / Auto-sent / Files filters.
12. **Accounts:** Incoming Emails page timeout fixed.
13. **Accounts:** Invoice Payments "☁" modal checks the invoice against the latest Apple System version and can raise a revision.
14. **Accounts:** revisions numbered `VN43454_R2` (with `_`), guest-name parsing bug fixed ("Yukta MahesekarAdults").
15. **Accounts:** VN43457 not invoiced (P&L had no IS no. yet) fixed + auto-create invoice when an IS search finds nothing.
16. **Accounts:** VN43462_R2 wrong customer / Ref ID (wrong booking id used) + duplicate R2 error fixed; File Handler / Sales Person now from Apple.
17. **Accounts:** ⚠️ **Microsoft Graph secret expired ~10:45** — all mailbox import stopped. Found it, the secret was renewed in the evening, import resumed at 18:43.

---

## 1. OPS + AI Quotation — Own-stay hotel names (`7cd53361`, n8n `b3ccd5cf`)

OPS: 7 files · +551 / −5 · n8n: 8 files · +424 / −2

- [x] **Why:** own-arrangement stays go to Apple System as "no hotel" (type 2), so OPS imported a blank hotel. The real name was in the AI Quotation system (`tbl_quote_draft.own_stays`, `tbl_corporate_own_stay`, partner voucher) but was never sent.
- [x] **OPS pulls** at import (`own-stay-hotels.ts`, called from `as-booking-import.ts`) via new read-only `GET /v1/aahaas-flow/own-stays/:quotationNo`; max 6 s wait, then imports as before.
- [x] **AI Quotation pushes** when OPS already has the booking (re-confirm, name typed later, Import to OPS button) through the File Handler API.
- [x] Only blank own-arrangement stays are filled; nothing added or deleted; Apple / typed names never overwritten.
- [x] Local tests with fake data pass.
- [ ] Deploy n8n-project first, then OPS. (Follow-up on 25 Nov: 5-minute sweep added because the OPS pull never filled a stay in production.)
- [ ] `Aahaasflow-n8nproject` copy was not changed — update it too if that's the one deployed.

## 2. OPS — Destination blank (VN43412) (`95e3d2d9`, `1843c87e`)

2 files · +13 / −4 · 2 files · +11 / −2

- [x] Booking page and new AS imports use the country when Destination is empty ("Vietnam").
- [x] Word agenda Destination and the agenda header use destination → country → "—" (same as the PDF).
- [x] Explained "Booking Confirmed By / Operation Ready By": filled from status history (the person who clicked Confirm / Mark Operations Ready), else from TC "Checked by / Reconfirm by". AS imports have no TC, so they stay "—" until someone confirms in OPS.
- [ ] **Decision:** TC fills blanks only / keep strict / show AS Sales Person + File Handler.

## 3. OPS — MC Report slow / freezing (`64cd7142`)

5 files · +181 / −16

- [x] **Why:** no index on `agenda_items.date` and `accommodations.checkIn` (full table reads every load); page drew every row at once; fast range clicks let an older request win.
- [x] 100 rows at a time + Show more / Show all; totals, CSV / Excel / PDF still use all rows; deep search no longer blocks typing; only the newest request updates the page; Hotel Only + Tickets lookups run in parallel.
- [x] New SQL `2026-11-23-mc-report-date-indexes.sql` + `apply-mc-report-date-indexes.sh` (2 indexes only, safe to run twice); same indexes in `schema.prisma`.
- [ ] **(Live schema change — needs approval)** run the index script on `apple_booking_system` (`--check` first).

## 4. OPS — MMT flights sometimes missing (`fe0e99d0`)

1 file · +25 / −5

- [x] **Fixed:** email / OneDrive paths read only the first 12k–16k characters of the TC, so later flights on long MMT tours never reached the AI.
- [ ] **Not fixed:** AS-imported bookings never get flights (AS sends none, OneDrive can't update them); flights shown as an image are skipped.

## 5. OPS — "Day at leisure at the Hotel!" in descriptions (VN43421) (`155421eb`)

1 file · +20 / −1

- [x] Leading leisure placeholder removed from the day text before it's merged into activity descriptions; real day overviews kept.
- [ ] Existing bookings: refetch itinerary, or wait for AS sync (expect a jump in "updated bookings" on the first sync). Saved agenda rows: Confirmation Descriptions → Replace.

## 6. OPS — WhatsApp "[customer replied]" (`0690019b`)

4 files · +290 / −15

- [x] **Why:** the n8n → OPS copy skipped messages with no text and no file link (call-permission button replies, captionless photos / voice notes still uploading, reactions, locations).
- [x] Every inbound message now has readable text ("📞 Answered the WhatsApp call request", "📷 Photo", "🎤 Voice message" …); real file attached on a later sync.
- [x] The stand-in row is overwritten by the real message (within 10 min); last 14 days fixed when the chat opens; old duplicates hidden in the inbox.
- [ ] Booking mini-chat doesn't hide old duplicates yet.

## 7. OPS — Passengers card overlap (`78a30e26`)

2 files · +15 / −4

- [x] The covered "refresh" button is the History icon. Card header title could shrink to zero, so the buttons never wrapped. Fixed in `card.tsx`.

## 8. OPS — Agenda service type mismatch (`38bf158d`)

5 files · +183 / −78 · *commit message only mentions the map fix*

- [x] **Why:** clean-up rules after the AI changed Shared and leisure rows to `PVT_TRANSFER` ("No transport or guide arranged" matched "transport"; first / last row forced to Private).
- [x] New shared `agenda-service-type.ts` used by Generate and email intake; first / last rule now only forces **airport** transfers; AI prompts updated.
- [x] 13 sample rows tested.
- [ ] **Not fixed:** Excel MC Generate / Excel → Agenda (`vn-mc-import/shared.ts` `guessServiceType`) has the same bug.

## 9. OPS — Agenda Maps header overlap (QA #11) (`38bf158d`)

- [x] `scrollIntoView` also scrolled the page, sliding the map under the sticky header. Now only the card strip scrolls sideways.
- [ ] Check on Agenda → Maps → Play.

## 10. OPS — Confirmation descriptions on first agenda (`09f8e774`)

4 files · +141 / −3

- [x] When a chart is first built, movements with an Exact / Good match get the AS confirmation text (same as the Confirmation Descriptions button); others keep the AI text. Falls back to the saved itinerary; 20 s limit.
- [x] Applies to Generate / Upload TQ and email / OneDrive intake.

## 11. OPS — WhatsApp inbox Drivers / Auto-sent / Files (`76f4ed25`)

4 files · +319 / −16

- [x] New filter buttons with counts; driver chats get a "Driver" badge and the driver's name; per-chat auto-sent and file counts.
- [ ] Not seen in a browser yet.

## 12. Accounts — Incoming Emails timeout (`1a524d3`)

2 files · +147 / −8 · code only, not tested on the real page (DB unreachable).

## 13. Accounts — Check invoice against latest Apple System version (`4d3547e`)

4 files · +859 / −22

- [x] ☁ modal reads the newest AS version live and compares amount, pax, dates, guest, agent ID, agent (✓ / ≠).
- [x] Update creates a new revision from a copy of the email (`AS-SYNC-` id); agent / billing format / FX rate kept; re-checks AS right before writing.
- [x] Never changes the agent; refuses on cancellation invoices, cancelled bookings, MYR / SGD emails.
- [ ] Test the read-only check on VN43452 (blocked from here).

## 14. Accounts — `_R` numbering + guest-name bug (`dc7a0fe`, `d6de29f`)

2 files · +10 / −6 · 2 files · +74 / −2

- [x] AS sync and Regenerate build `{IS}_R{n}`; existing numbers not renamed; duplicate guard checks both spellings.
- [x] **Guest-name bug:** since 1 Nov, 373 of 456 revisions changed the guest name ("Yukta Mahesekar" → "Yukta MahesekarAdults"; "Mr" added to women). Parser fixed; revisions keep the existing name when it's the same person.
- [x] VN43452 has no revision because its update never reached the ERP inbox.
- [ ] **Still old R style:** Incoming Emails Generate / Regenerate, Document confirmations, B2C revisions.

## 15. Accounts — VN43457 not invoiced + auto-create on search (`289a6a2`, `61f943f`)

4 files · +103 / −11 · 4 files · +355

- [x] **Why:** the P&L was read before AS gave it an IS number, so it was saved with the quotation no. (508172) and refused. Now also reads the IS no. from the AS Confirmations list.
- [x] Invoice Payments: an IS search that finds nothing checks AS Confirmations and creates the invoice if confirmed and never invoiced (3-minute lock per IS no.; deleted invoices not brought back).

## 16. Accounts — VN43462_R2 wrong + duplicate R2 + File Handler (`eaa16b5`, `858f61c`, `6ea5e76`)

2 files · +86 / −3 · 2 files · +19 / −3 · 3 files · +115 / −2

- [x] Regenerate used the original quotation no. (508183) instead of the live booking (508216) → "Apple Holidays Direct", Ref 508183CNTL. Fixed + safety net.
- [x] Next revision read `revision_number + 1` (always 1) → duplicate `VN43462_R2`. Now uses `revision_seq`.
- [x] File Handler / Sales Person filled from Apple (was "NA"); File Handler read from the Apple record for the latest version (needs 3 new server settings + Apple quotation DB access).
- [ ] **Decision:** fix VN43462_R2 by regenerating an R3 after deploy (suggested), or a live SQL correction (approval needed).
- [ ] Apple quotation DB (`:6633`) not reachable from this laptop — IP needs allow-listing.

## 17. Accounts — Graph secret expired, mailbox import stopped (`47aad43`)

2 files · +21 / −2

- [x] **Why:** the Microsoft Graph client secret expired ~10:45. No emails imported after 10:35; "PNL from Mail" failing; "Invoices from Mail" logged "No new emails" as success, so nobody noticed.
- [x] Code fix: "Invoices from Mail" now reports the real sign-in error.
- [x] New secret created and set on the server by the user (in the evening); scheduler restarted. **18:43 PNL from Mail succeeded**, Invoices from Mail started catching up (23 emails in the first minute).
- [ ] Accounts team: some bookings were already invoiced from AS during the outage (VN43453–VN43466) — check before generating from the email.

---

## Questions answered (no code change)

- [x] ERP P&L comes from the Apple System API (`/api/quotation/view/pnl`), synced by `as-pnl:sync`.
- [x] How to recover IS49209: reject the pending cancellation in Apple Accounts → Cancellation Management.
- [x] MC Report fix written up in 3 sentences.
- [x] Weekly summary 16–21 Nov written ([WEEKLY_SUMMARY_2026-11-16_to_2026-11-21.md](WEEKLY_SUMMARY_2026-11-16_to_2026-11-21.md)).
- [x] VN43466_R3 file handler from the API: "getquote mmt".
- [ ] R1 → R2 time-gap query written but not run (DB timed out).
- [ ] B2C filtered invoice Excel (22 products) — stopped, invoice number not given.

## Still to do

- [ ] Deploy `LIVE-1.0.0v`, `Master-Live`, `AIImproved-V5`.
- [ ] **(Live schema)** MC Report date indexes.
- [ ] VN43462_R2 decision; Booking Confirmed By / Operation Ready By decision.
- [ ] Fix Excel MC service-type mapping.
- [ ] Ask for this laptop's IP to be allowed on prod-4 and the Apple quotation DB.
