# Daily Task List — 19 December 2026 (Saturday)

**Owner:** Sasindu Diluranga
**Date:** 19 December 2026
**Written:** 28 December 2026, after the day, generated automatically from git history (OPS `LIVE-1.0.0v`, Accounts `Master-Live`, n8n-project `AIUIUX-V2`, Aahaas Flow `AIImproved-V5`, Online Work `main`) and Claude Code session notes. Covers commits from 11:18 to 17:54.

| Project | Branch | Work on 19 Dec |
|---|---|---|
| Booking System / OPS | `LIVE-1.0.0v` | 2 commits · +534 / −22 (335 of the added lines are a notes file) |
| Accounts System | `Master-Live` | 1 own commit + 3 merges · own work +684 / −23 · PRs #105 and #106 (Sewmini, 3 commits, +287 / −60) reviewed / merged · 2 more commits by Sewmini (+2,058 / −20) |
| AI Quotation / TE service (n8n-project) | `AIUIUX-V2` | No own commits · 10 commits by Parinda · about +16,670 / −3,430, including built files and data |
| Online Work | `main` | No commits |
| Aahaas Flow, Online Work mobile, Admin Dashboard | — | No commits |

> **Status:** OPS was deployed this morning with every commit up to 18 December 18:53. **Today's two OPS commits are not in that build and are not deployed**, so the bookings list and the daily mail still show the old behaviour. Nothing from today is recorded as deployed for Accounts or AI Quotation. The material does not record whether today's commits were pushed. OPS testing was type checks and read-only checks on live data; the new B2C invoice display has not been opened in a browser.

## What was done

1. **OPS — B2C invoices** from Accounts now matched in the bookings list and on the booking page.
2. **OPS — Daily ops mail:** Agenda, D-7 and B2B counts checked and made clearer.
3. **OPS — Morning deploy and QA rechecks** (no code change).
4. **Accounts — PNL Check & Approve:** B2C side checked against the Aahaas admin P&L.
5. **Accounts — Reviewed / merged** PRs #105 and #106, P&L currency and B2C order versions (Sewmini).
6. **Team commits** by Sewmini (Accounts) and Parinda (AI Quotation / TE service), for information.

---

## 1. OPS — B2C invoices in the bookings list (`178aa559`)

6 files · +449 / −8

- [x] **Why every B2C order said "Not invoiced":** OPS read the right table but searched for the bare order number (16928). Accounts numbers B2C invoices AHS-16928, and an amended order is a revision of the first order's number, such as AHS-16905R4.
- [x] **Fix:** for a B2C order, OPS also searches AHS-{order}, plus AHS-{first order} when the order is an amendment. The booking page's invoice panel does the same.
- [x] **Checked against live data (read-only):**
  - 16928: AHS-16928, $519, unpaid
  - 16935: AHS-16935, $55.95, paid
  - 16905: AHS-16905 R4, $310, unpaid
  - 16937 (amends 16832): AHS-16832 R2, $680
- [x] **Receipt stub:** each B2C invoice shows an orange-to-pink tab with its AHS number and a revision mark. Hovering shows the full breakdown.
- [x] **Awaiting invoice:** a B2C order with no invoice yet (e.g. 16936) shows a faded dashed tab instead of the grey "Not invoiced" box. It changes once Accounts raises the invoice.
- [x] B2B and B2C Flight Portal rows are unchanged. The changed files type-check cleanly.
- [ ] Not opened in a browser.
- [ ] Not deployed.

## 2. OPS — Daily ops mail counts (`0cc361ae`)

4 files · +85 / −14. The [TEST] mail from 10:17 was compared with live data (read-only) and the Ops Board opened at 10:20.

- [x] **Agenda Confirmed (36 / 181) is right:** 182 tours arriving 20–26 December need an agenda, less 1 test booking. The Ops Board shows the same figure.
- [x] **Agenda wording:** "145 pending · 6 unlocked" read like 151 open. The mail now uses the board's wording ("waiting for TE"), with a note on what is counted.
- [x] **D-7 Reconfirmed (mail 59, board 133):** the mail counts only fully reconfirmed tours. The board also counts 74 partly done tours as done.
- [x] **D-7 tile:** now shows 59 reconfirmed · 74 partly done · 48 not started, with a note explaining the board's 133.
- [x] **B2B "amended" was too high:** almost every new VN booking on 18 December got a second invoice (_R2) shortly after the first, at the same amount. Only about 4 of the 37 really changed: VN44075, VN44073, VN44070 and VN44067.
- [x] **New rule:** "amended" means re-issued the same day with a changed amount or currency. Totals do not change, so the mail still matches the accounts mail.
- [x] **Subject line:** now reads "B2B 37 new & same-day + 29 old amendments". The 29 are older bookings re-opened that day.
- [ ] The Ops Board legend still says "133 done". Splitting it was offered and is not done.
- [ ] Not deployed.

## 3. OPS — Morning deploy and QA rechecks (no code change)

- [x] **OPS deployed this morning**, with every commit up to 18 December 18:53.
- [x] **VN42219:** the 12 December reconfirmation sent the Final Agenda PDF, but OPS stored only the text. The 16 December D-3 message sent the PDF as a document, and it was read. Future sends store the PDF (deployed).
- [x] **16296:** already set to Malaysia / Kuala Lumpur since 18 December. No "Kandy" was found in any related record.
- [x] **16864:** the deployed flight matching gives the right results (08:00 → TR 644, 15:40 → AI 2108). If QA still sees it wrong, it is an old PDF or a cached page.
- [x] **VN44096 ("not fixed" amendment mail and D-7):** this is a QA test booking, and the only later change was the guest email. Contact edits do not count as amendments, so no mail was due.
- [x] **D-7 alerts and mails** are working live: 9 bookings on 19 December.
- [ ] **Complaints / requests:** the code is live, but the database change is not applied, so everything is still filed as a complaint (414 open WhatsApp items).
- [ ] The "agenda amended" mail type has no saved To address.
- [ ] Three addresses on the D-7 CC list (Venkadesh, Rajesh Kanna, Karthik) bounced 63 times each today.

## 4. Accounts — PNL Check & Approve, B2C side (`c251a2a`)

5 files · +684 / −23

- [x] **B2C list:** uses the same source as the B2C P&L page. The earlier source returned no rows.
- [x] **Check against the admin dashboard:** the page compares the ERP P&L with the Aahaas admin dashboard's own P&L report for the order, and can show that report's PDF.
- [x] **Mapping noted:** the admin "Internal margin" is the "charges" figure on the ERP statement, and the admin Sale Total is the lines plus internal margin.
- [ ] **Commit message is wrong:** it repeats the OPS B2C invoice text from item 1, but the changed files are the PNL Check page.
- [ ] OneDrive file checks cannot be tested from the laptop because the local Microsoft Graph secret is invalid.
- [ ] **Security issue to raise:** the admin P&L report opens without a login and shows customer email and phone to anyone with an order number.
- [ ] Not recorded as deployed.

## 5. Accounts — Reviewed / merged PRs #105 and #106 (`1db34a0`, `df52109`)

Work by Sewmini. PR #105: 8 files · +274 / −60. PR #106: 1 file · +13

- [x] **PR #105, section currency (`8fccd56`):** currency handling for each P&L section on quotations labelled USD, with unit tests.
- [x] **PR #105, B2C P&L report (`1cff05b`):** shows order version and amended status on the page and in the PDF exports.
- [x] **PR #106 (`23c267b`):** handles USD-quoted bookings whose sections are in the destination currency.
- [x] Remote `Master-Live` merged into the local branch at 14:46 (`1b5b0ef`).
- [ ] Not recorded as deployed.

## 6. Team commits, for information

Not the owner's own work. No review by the owner is recorded for these.

**Accounts System (Sewmini)**

- [x] **USD-quoted bookings (`5031e03`):** refined currency handling in the detailed P&L, a new Malaysia invoice currency rule, and unit tests. +344 / −18
- [x] **Team Performance (`21b7641`):** new section with leaderboards, awards, badges and hourly activity. +1,714 / −2
- [ ] `5031e03` is on the `fix/confirm-paid-pay-action` branch, and no pull request merge is recorded for it today.

**AI Quotation / TE service (Parinda, 10 commits)**

- [x] **Visa desk (`87322bbe`, `d2a5f36f`, `782db178`):** office visits page, office visit invitations, visa reservation logic and document submission changes.
- [x] **Inbox translation (`a2efd644`):** translate single messages or whole chats.
- [x] **Hotel picker (`ed95b944`):** choose a specific room together with the hotel.
- [x] **WhatsApp fare calendar (`aa246f5e`):** fare calendar sent as a picture.
- [x] **Christmas Party 2026 (`fcd82a92`, `7d4dd94d`, `a88af823`):** event data, calculations and a new party page. `fcd82a92` also changes flight payment and PNR tools.
- [x] **Later update (`757b9018`):** changes to the quote panel, party pages and WhatsApp documents.
- [ ] **`.env` is in git:** `87322bbe` added 8 lines to the tracked `.env` file. Check whether they include secrets.

---

## Still to do

**Deploy and test**

- [ ] Deploy OPS with today's two commits (`178aa559`, `0cc361ae`).
- [ ] Open the bookings list and a B2C booking in a browser and check the invoice display.
- [ ] After the deploy, confirm the next daily mail shows the new wording and counts.
- [ ] Deploy the Accounts work: PNL Check & Approve and PRs #105 / #106.

**OPS**

- [ ] Run the complaints database change on the server, then use "Sort existing WhatsApp items".
- [ ] Set a To address for the "agenda amended" mail.
- [ ] Correct or remove the three bouncing addresses on the D-7 CC list.
- [ ] Decide whether to split "133 done" in the Ops Board legend.

**Accounts and security**

- [ ] Raise the admin P&L report that opens without a login.
- [ ] Renew the local Microsoft Graph secret so OneDrive checks can be tested.
- [ ] Confirm whether `5031e03` still needs merging into `Master-Live`.
- [ ] Check the `.env` file committed in n8n-project. If it holds secrets, remove it from git and change them.
