# Daily Task List — 16 December 2026 (Wednesday)

**Owner:** Sasindu Diluranga
**Date:** 16 December 2026
**Written:** 17 December 2026, from git history (OPS `LIVE-1.0.0v`, Accounts `Master-Live`, n8n-project, Online Work `main`) and Claude Code session notes. Covers my commits from 10:12 to 17:47.

| Project | Branch | Work on 16 Dec |
|---|---|---|
| Booking System / OPS | `LIVE-1.0.0v` | 11 commits · about +3,300 / −290 · pushed |
| Accounts System | `Master-Live` | 4 commits + 2 merges by me · PRs #98, #99 merged · 7 commits by Sewmini |
| AI Quotation / TE service (n8n-project) | `AIImproved-V5` / `AIUIUX-V2` | No commits by me (Parinda: UI kit, card-render worker threads) |
| Online Work | `main` | 1 commit (TV staff video) |

> **Status:** everything was pushed. **The OPS work from today was deployed on 17 Dec** with a worker restart. The Accounts work is **not confirmed deployed**. Checks were type-check / lint / PHP lint, offline replays on real data and read-only queries. **I made no writes to any live database.**

> ⚠️ **Found today: background jobs run old code after every deploy** (item 1). The worker must be restarted by hand once more.

## What was done

1. **OPS — Scheduled daily mail was wrong:** the pm2 worker ran an old build. Self-restart added.
2. **OPS — Daily report D-7 reconfirm tile** now matches the Reconfirmation block (68 / 173).
3. **OPS — Agenda gate:** calls and messages wait for TE's agenda confirm, when the switch is on.
4. **OPS — Amended after agenda confirm:** team mail, popups, step tracker, All Bookings poster.
5. **OPS — Guest emails on by default,** with a per-booking switch; tickets emailed too.
6. **OPS — Agenda fixes:** VN42330 own-arrangement days, VN41774 AI paragraph, No-SIC hotels per booking, AI Autofill own-arrangement hotels.
7. **OPS — Missing Sales Person / guest name:** read from the quote database directly.
8. **OPS — Complaints hide test bookings;** Call Request leaves out B2C flight-only orders.
9. **OPS — Call request shown as the full greeting** in the chats.
10. **Accounts — B2C invoices:** INR uses the quoted total; Travel Date follows the quotation; ledger stops re-revising.
11. **Accounts — Payable 1.1:** transfers named with "hotel" go to Transport.
12. **Online Work — TV staff video** upload and scheduling.
13. **Accounts — Sewmini's PRs merged** (#98, #99).

---

## 1. OPS — Scheduled daily mail from an old build (`4285e76e`)

5 files · +114

- [x] **Found:** the 00:15 mail said "381 late reconfirmations unexplained" while the manual send said 111. Both build the report the same way. The scheduled mail comes from the worker (`apple-booking-worker`, pm2 id 7), which a deploy doesn't reload, so it ran code from before 15 Dec 11:44 (121 non-draft + 248 draft ≈ 381).
- [x] **This affects every background job:** reconfirmation sweeps, guest automations, arrival engage sweep, complaints digest.
- [x] **Fix:** the worker checks each minute for a newer build on disk; 10 minutes after one lands it exits between jobs and pm2 restarts it. Production worker under pm2 only. Each run log entry now records the build and process that sent it.
- [x] Worker restarted by hand with the 17 Dec deploy.

## 2. OPS — Daily report D-7 tile (`6721a226`)

- [x] The top tile (79) counted a tour as done with a client confirm **or** a pre-tour call; the Reconfirmation block (68) uses the Ops Board rule. The tile now uses the board rule: **68 / 173** for 15 Dec. Dashboard preview and Excel follow.
- [ ] The Reconfirmation Status hero (113 / 272, D-10) still uses the old rule. Move it too?

## 3. OPS — Agenda gate for calls and messages (`000e73e1`, part)

- [x] **Found:** "Only after TE confirms the agenda" was switched **off** on live by nandini on 12 Dec. Even when on, it only held the reconfirmation desk, not Autopilot calls or the daily trip plan. In the last 3 days AI calls went to guests with unconfirmed agendas: 6 reconfirmation, 13 arrival, 55 on tour, 27 departure, 24 post-tour.
- [x] **Fix:** when the switch is on, the booking's AI calls, the daily trip plan (WhatsApp and email) and the D-3 "Ready to travel?" wait for TE's confirm and restart by themselves. Trips already on tour are not held.
- [x] Not held on purpose: trip-page Welcome, Allow-calls request and reminders, feedback invite, post-tour call.
- [ ] ⚠️ **The switch is still OFF on live** (checked 17 Dec). Someone must turn it on in Reconfirm settings.

## 4. OPS — Amended after agenda confirm (`000e73e1`, `ba1bffc8`)

- [x] Besides the confirmer's personal mail, the **team** gets an auto-mail (Settings → Alert Auto Mail → "Amended after agenda confirm"; falls back to the file handler).
- [x] Agenda Confirmation page: popup, side notifications, header chip "N amended after confirm".
- [x] Booking page and Movement Chart: alert with a step tracker (Amended & mailed → Acknowledge → Update → Done) and what changed. After Acknowledge: Review Apple System update / Unlock & update agenda / Done — agenda still right.
- [x] All Bookings poster with "to acknowledge" and "to update" counts. Amendment filters for auto-updates and pending changes (`ba1bffc8`, 3 files · +235).

## 5. OPS — Guest emails on by default (`0b4f8a4f`)

9 files · +112 / −41

- [x] The Settings "Also email guests" switch is now ON unless turned off (it was never saved on live). Each booking has a Guest email switch next to Auto messages and Auto AI calls.
- [x] The daily ticket send also emails newly issued tickets as links, once per ticket.
- [x] When deployed: 32 of 809 upcoming bookings have an email; 13 of them on tour. **Live 17 Dec: 17 daily plans emailed at 05:00 UTC.**

## 6. OPS — Agenda fixes

- [x] **VN42330 own-arrangement days** (`0bccd560`): place-name-only days (3 and 6 Dec) in the guest's own hotels now become Own Arrangement when the transfer isn't sold anywhere in the file. VN only. Replay on completed VN trips: 11 rows change, 10 of them had no driver.
- [x] **No-SIC hotels reworked per booking** (`0bccd560`, 9 files · +970 / −51): a "SIC pickup by hotel" card on the agenda page; staff mark a hotel stay "No SIC pickup" (with reason), and "Switch N to private" changes that hotel's SIC lines in the draft. The global Settings list is gone.
- [x] **VN41774 extra AI paragraph** (`69f89d5b`): chart generation joined the official description with an AI paragraph copied from its own instructions ("SIC pickup … 07:30 … 18:30"). Now only the official text is kept.
- [x] **AI Autofill own-arrangement hotels** (`000e73e1`): pasted vouchers with "(Own arrangement)" now come through as Own Arrangement, with a server-side backup check of the pasted text.
- [x] **Same-day tour timing** for arrivals (`ece2be3f`).

## 7. OPS — Sales Person / guest name from the quote database (`7590f0f7`)

4 files · +256 / −15

- [x] **Found:** of 55 Small & Medium bookings confirmed since 20 Nov, 7 lack the Sales Person and 10 still show "Aahaas Enquiry". The web link OPS uses returns nothing on live (likely a wrong shared key, not confirmed).
- [x] **Fix:** OPS reads straight from the AI Quotation database (connection already used for file handler names), with the web link as backup. Dry run: 11 bookings would fill (VN43935, VN43915, SG40099…), when their page is opened.

## 8. OPS — Complaints and Call Request (`3f6084a3`)

12 files · +201 / −25

- [x] **Complaints:** test-booking complaints are hidden by default, checked at load time, so a booking marked test later also drops out. A Test bookings switch shows them. Also the stats, 6 AM brief and daily report counts.
- [x] **Call Request:** 61 B2C flight-ticket orders were counted as "Not asked" / "Waiting". Orders with only flight lines now show "Flight booking" / N/A and are left out of the gauge, pop-up totals, bulk bar, Excel and summary mail.

## 9. OPS — Call request as the full greeting (`c5e2396d`)

- [x] The greeting the guest sees and the call request are one Meta template (`apple_holidays_call_permission`). The chat now shows the full sent bubble: header, body, footer, ticks and the "Can Aahaas Operations call you?" card; red with Meta's reason if it failed.

## 10. Accounts — B2C invoices

- [x] **INR invoice uses the quoted INR total** (`b05def1`, AHS-16781): the ERP converted USD 30.97 again at Xe + 1 (93.36) instead of the quote (92.99). Sub Total is now the quoted INR with "Quotation rate" in the footer. All 21 INR-quoted invoices match their quotes offline.
- [x] **Travel Date follows the Travel Quote GPT quotation** (`2c9f016`, AHS-16851 printed 15/01 – 15/01 for a 15 → 16 Jan trip). Update order offers a revision when the dates differ.
- [x] **Ledger revision loop** (`2929ae8`): since the 12 Dec admin-basis P&L, every discounted Quote GPT order "drifted" and got a new revision at the same total on every run (AHS-16761 R178). Drift now compares with the invoice total. Report and modal show the real revision number.
- [ ] After deploy, genuinely stale invoices (e.g. AHS-16626) get revised once.

## 11. Accounts — Payable 1.1 transfer as Hotel (`5758bba`, OPS copy `ece2be3f`)

- [x] "Phu Quoc hotel To Airport" (VN40346) went to Hotel because the word "hotel" was checked before the route. For "Other Rates" lines, routes (airport / hotel / station) are Transport, and "hotel" next to transfer / shuttle / pick up is ignored. 277 real VN names compared: 44 move, all to Transport.

## 12. Online Work — TV staff video (`d9a2935`)

14 files · +1,998 / −13

- [x] TV control has a video panel: chunked upload, playback and scheduling by office hours and time zone.

## 13. Accounts — Sewmini's PRs #98, #99

- [x] B2C original margin tracking, Confirm Paids date filter and export, refunds page and drawer, cancellation mails (new `cancellation_mails` migration), receipt paste in the pay modal, GST number on invoices, navigation for invoice payments.

---

## Still to do (as of 16 Dec)

- [x] ~~Deploy OPS and restart the worker by hand~~ — done 17 Dec.
- [ ] ⚠️ **Turn on "Only after TE confirms the agenda"** in Reconfirm settings (still OFF on live).
- [ ] **Deploy Accounts** and apply the new migrations (vouchers, company expenses, cancellation mails), checked with `--pretend` first.
- [ ] Check the OPS server's quote-system shared key (the web link returns nothing).
- [ ] **n8n call server:** deploy `AIImproved-V5` (live-agenda fix `e329eda0` from 12 Dec) and run `apply-traveller-experience-agent.mjs` for ElevenLabs. Both reach live; not done.
- [ ] Decide: should the post-tour call also wait for the agenda confirm? Move the Reconfirmation hero onto the board rule?
