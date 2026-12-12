# Daily Task List — 10 December 2026 (Thursday)

**Owner:** Sasindu Diluranga
**Date:** 10 December 2026
**Written:** 11 December 2026, from git history (OPS `LIVE-1.0.0v`, Accounts `Master-Live`, Online Work `main`, n8n-project `AIImproved-V5`) and Claude Code session notes. Covers my commits from 10:35 to 17:07.

| Project | Branch | Work on 10 Dec |
|---|---|---|
| Booking System / OPS | `LIVE-1.0.0v` | 3 commits · pushed · in sync with `origin` |
| Accounts System | `Master-Live` | 8 commits by me + 7 by Sewmini (PRs #83–#87 merged) · pushed · in sync with `origin` |
| Online Work | `main` | 1 commit · pushed |
| AI Quotation / TE service (n8n-project) | `AIImproved-V5` | No commits by me · 6 by Parinda |

> **About the commit messages:** some say *"not deployed"* or *"not pushed"*. Every commit listed is now pushed. **Bulk payments was deployed on 10 Dec** and its first migration is applied on live (batch `BP-2612-0001` exists). Nothing else built today is confirmed deployed. Checks were type-check / lint and read-only replica queries. No app was started locally. **I made no writes to any live database.** Several Accounts migrations and one OPS SQL file are still to be applied (see "Still to do").

## What was done

1. **Accounts — Bulk payments for credit agents:** upload the agent's sheet and slip, auto-match each booking, post one receipt per row with an emailed one-time code, revert. Deployed.
2. **Accounts — Auto Invoice Payment mails:** payment-received emails to agents (off by default).
3. **Accounts — Payable Requests:** request → approve → confirm paid on Payable 1.0, plus parts from 1.1 / 1.3, column templates, USD→LKR on SL lines.
4. **OPS — Activity Only mark** next to Hotel Only / Flight Only (needs SQL before deploy).
5. **OPS — Complaints country filter** (All · VN · SL · SG/MY).
6. **OPS — All Bookings deep search by guest or agent mobile.**
7. **Online Work — Connect API** returns former employees with offboarding details.
8. **Accounts — Sewmini's PRs merged** (#83–#87): Pending Cancellation flags, Settings Hub, Accounts Receivable / Non-Tour Receivable views.

---

## 1. Accounts — Bulk payments (`ef9fbb0`, `5acb0d3`, `441cd9b`)

30 files · about +4,250 / −86

- [x] **New `/invoice-payments/bulk` screens:** upload the agent's sheet (or a SharePoint link) and the payment slip. Every booking is matched automatically, and each row is reviewed as full / part / overpaid. Posting creates one ordinary receipt per row, signed with an **emailed one-time code**. A batch can be **reverted** with another code; receipts are cancelled, never deleted. History is kept by batch, agent and booking.
- [x] OTP recipients are set in **Settings → Invoice Payments** (otherwise the posting user gets the code). `destroyPayment` no longer deletes a slip that a bulk batch shares.
- [x] **MakeMyTrip "Received Amt" sheets:** the first live batch read no amounts. Columns headed "Received Amt", "Amt", "Collected" etc. are now detected. Each row's UTR and received date (Excel serial dates too) are posted on its own receipt.
- [x] **Lag-proof:** live batch `BP-2612-0001` came back with 0 lines evaluated (the read went to a lagging replica). Evaluation and preview now run in one DB transaction, and a resumed draft is evaluated again.
- [x] **Fix rows before posting:** *not found* → create a pending credit invoice from the sheet, link to another invoice number, refund to agent, or skip. *Cancelled* → recover the booking (Accounts side only), refund, link elsewhere, or skip. Fixes are applied only when the batch is posted with its code. Refunds are tracked as due → refunded on the batch page and stay off the ledger.
- [x] **Deployed;** migration `2026_12_10_120000_create_bulk_payment_tables` applied on live.
- [ ] Migration `2026_12_10_150000_add_resolutions_to_bulk_payment_lines` (additive) is needed for the row fixes; the screens work without it.
- [ ] The SharePoint-link import needs a valid Graph secret (expired 23 Nov).

## 2. Accounts — Auto Invoice Payment mails (`7dd07f6`)

15 files · +1,274 / −1

- [x] **Agent Management:** one or more email addresses per agent.
- [x] **Invoice Payments → "Auto Invoice Payment" popup:** master switch (**off by default**), one mail per invoice (non-credit only, or all), one mail per credit bulk batch, internal CC, reply-to, company name / signature, previews and mail history.
- [x] Mails go after the response, so a failed mail never touches the payment. Each payment or batch is mailed at most once. B2C auto-settle payments and refunds are never mailed.
- [ ] Migration `2026_12_10_180000` (emails column + `payment_receipt_mails` log, additive) **not applied**; until then no mails are sent.

## 3. Accounts — Payable Requests (`24d84ff`, `9236861`, `58113ef`, `9290736`)

58 files · about +7,950 / −170

- [x] **Payable 1.0 → "Request Payable":** an Excel-like sheet of the filtered lines, with editable amount and remark. Numbers run `PR-YYMM-####`. Lines already requested, SL transport and fully paid lines are refused.
- [x] **Three new pages:** **Payable Requests** (register, amend / withdraw, timeline, mail thread), **Approve Payables** (filters, grouping, line or bulk approve / reject, four-eyes rule on your own requests) and **Confirm Paids** (payee cards, receipts for all or per line). Paying records the payment on the Payable 1.0 ledger.
- [x] **One email thread per request,** with the Excel and receipts attached. Mail settings popup; master switch **off by default**.
- [x] **Payable 1.1 and 1.3:** request **parts** of a line (one board per line, re-checked under a lock). A line is requested either whole from 1.0 or in parts, never both.
- [x] **Supplier is confirmed on Confirm Paids,** before paying (Confirm / Find / Confirm all). The request only keeps the match as a suggestion. An unconfirmed line can't be paid.
- [x] **Request sheet:** remove lines, add lines back from the board, or type in a new line by hand (IS number looked up read-only in the P&L; no ledger entry).
- [x] **Column templates:** drag headers to reorder, drag edges to resize, show / hide; named templates shared by everyone, a personal default and a team default. No migration.
- [x] **USD→LKR on Sri Lanka lines:** each line keeps the rate the board showed when requested (the fixed rate if pinned), with LKR amounts and totals on every page, the email and the Excel.
- [ ] Migrations `2026_12_10_200000` (4 tables), `2026_12_10_210000` (parts fields) and `2026_12_10_220000` (supplier confirmation), all additive, **not confirmed applied**. Never run in a browser.

## 4. OPS — Activity Only mark (`02df604a`)

16 files · +1,071 / −21

- [x] **Set Activity Only** button (violet) in the Open & Manage row. It switches off **only hotels (incl. hotel reconfirmation) and flights**; the agenda, drivers, tickets, client reconfirmation, QC and checklist still apply.
- [x] Confirm popup listing what's off and what stays; violet banner and badge; the Hotels and Flights cards shrink to "Not required — Activity Only". Every set / remove goes in the booking history with who and the optional reason.
- [x] **Only one mark at a time:** Hotel Only, Flight Only and Activity Only can't be on together (buttons hide; the server refuses too).
- [x] **All Bookings:** Activity Only filter switch, violet row tag, count in the results bar; carried through to Export and Print.
- [ ] ⚠️ **SQL first:** `prisma/sql/2026-12-10-activity-only.sql` (4 columns + index, additive) must be applied **before** OPS is deployed, or every booking page fails to load. The Flight Only SQL from 4 Dec is in the same position.

## 5. OPS — Complaints country filter (`dfb33e52`)

4 files · +62 / −10

- [x] Toolbar buttons after the dates: **All countries · VN · SL · SG/MY**, each with its count for the date range. They narrow the whole page: board / list, headline numbers, pulse chart, channel cards and the "still open from earlier days" banner.
- [x] SG/MY is one button (Singapore, Malaysia or the old combined value). A **No country** button appears only when some complaints can't be matched to a booking. Staff limited to some countries still see only theirs. Links work with `?country=VIETNAM|SRILANKA|SGMY|NONE`. No database changes.

## 6. OPS — All Bookings search by mobile (`97c964a3`)

2 files · +127 / −14

- [x] The purple **Deep search** finds bookings by mobile number (spaces, +, - or brackets; at least 7 digits). Only the last 9 digits are compared, so `+84 912 345 678`, `0912345678` and `84912345678` all match.
- [x] Guest side: WhatsApp, phone, each passenger's number and extra WhatsApp numbers. Agent side: the agent phone and WhatsApp on the booking.
- [x] New switch **📱 Mobile: Guest + Agent | Guest | Agent**, active only when the box holds a phone number.

## 7. Online Work — Connect API offboarded employees (`2ed6bc9`)

8 files · +236 / −126

- [x] `GET /employees/{id}` now finds people who have left (a 404 before). It looks for a current employee first, then a former one. Every other endpoint and every write still works only for current employees.
- [x] New `employment` block: `status` (onboard / offboard), `offboardDate`, `lastWorkingDate`, `offboardScheduled`; `today` is null for former staff. Exit type and reason are deliberately left out (sensitive).
- [x] API docs regenerated (Markdown, PDF, Postman, OpenAPI).
- [ ] Old offboards (before the offboarding feature) have no `offboardDate`. Not deployed.

## 8. Accounts — Sewmini's PRs merged (#83–#87)

7 commits · about +3,900 / −650

- [x] **Pending Cancellation flags** across several screens (`a31da45`).
- [x] **Settings Hub:** one place for settings and admin pages, iframe navigation, loading indicators, "under development" sections in the menu (`36ca8dc`, `669b3a5`, `1890310`, `7a4d8b7`).
- [x] **P&L styling:** negative figures yellow instead of red (`931db81`, 26 files).
- [x] **Accounts Receivable** and **Non-Tour Receivable** views (`1b61e45`, `2b31f32`).

> n8n-project: Parinda pushed 6 commits (Marketing Arena calls from the chat on the office line, team report with named members and the flight team, file handler on trip confirmations, itinerary PDFs in order confirmations). Not my work; listed for completeness.

---

## Still to do

- [ ] ⚠️ **OPS SQL before the next deploy:** `2026-12-10-activity-only.sql` and the Flight Only SQL from 4 Dec. Show counts and get approval first.
- [ ] **Accounts migrations (additive):** `2026_12_10_150000` (bulk row fixes), `2026_12_10_180000` (payment mails), `2026_12_10_200000` / `210000` / `220000` (Payable Requests). Preview with `--pretend` on the server.
- [ ] **Decide:** turn on Auto Invoice Payment mails and Payable Request mails; set OTP recipients for bulk payments.
- [ ] Try Payable Requests end to end in a browser (request → approve → confirm paid).
- [ ] ⚠️ **Renew the Graph secret** (expired 23 Nov): SharePoint import, VN supplier emails, Guest Auto emails.
- [ ] Carried over from 9 Dec: deploy OPS items after 13:33 on 9 Dec; server split (`OPS_PROCESS_ROLE`); check the 8 missed Apple System cancellations; post-deploy checks (VN43813 mailbox, amended-after-confirm, D-7 chip, Agenda Confirm column…); fill in the file-handler directory; commit `.githooks/`.
