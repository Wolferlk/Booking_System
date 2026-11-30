# Booking Status Identification — OPS System

How to tell whether an OPS booking is a **Test booking**, a **Cancel approval pending** booking,
a **Cancelled** booking, or a **Fully cancelled** booking. For each one this covers where it is
stored, which code sets it, and how to check it.

> All queries below are read-only `SELECT`s with a `LIMIT`. The databases are live production.

---

## Quick summary

| Status | Where it is stored | How to identify it |
|---|---|---|
| **Test booking** | Accounts DB → table `test_bookings` (**not** in the OPS `bookings` table) | Active row in `test_bookings` (`released_at IS NULL`) whose `booking_key` matches the booking |
| **Cancel approval pending** | OPS DB → `bookings.status` | `bookings.status = 'PENDING_CANCELLATION'` |
| **Cancelled** (can still be recovered) | OPS DB → `bookings.status` | `bookings.status = 'CANCELLED'` and **no** `[FULL-CANCEL]` event in `status_events` |
| **Fully cancelled** (sealed, can never be recovered) | OPS DB → `bookings.status` + `status_events.note` | `bookings.status = 'CANCELLED'` **and** a `status_events` row with `toState = 'CANCELLED'` whose `note` starts with `[FULL-CANCEL]` |

Test status is separate from the other three. A booking can be a test booking **and** be in any
status, because marking a test booking never changes `bookings.status`.

---

## 1. Tables involved

| Prisma model | DB table | Database | Purpose |
|---|---|---|---|
| `Booking` | `bookings` | OPS (`apple_booking_system`) | Main booking row: `status` and all `cancel*` columns |
| `StatusEvent` | `status_events` | OPS (`apple_booking_system`) | Append-only history of every status change, including the `[FULL-CANCEL]` seal |
| `SystemSetting` | `system_settings` | OPS (`apple_booking_system`) | Cancellation policy switches (`cancel_*` keys) |
| — | `test_bookings` | Accounts / ERP (`invoice_processor`) | Shared register of test bookings, read by both ERP and OPS |

Schema: [prisma/schema.prisma](../prisma/schema.prisma) (`Booking` model, `BookingStatus` enum,
`StatusEvent` model).

### Cancellation columns on `bookings`

| Column | Meaning |
|---|---|
| `status` | `BookingStatus` enum: `PENDING_CANCELLATION` or `CANCELLED` for the cancellation states |
| `cancelPrevStatus` | Status the booking had before the cancel request. Used when accounts rejects or someone recovers it |
| `cancelRequestedAt` | When the cancellation was requested |
| `cancelledById` / `cancelledByName` / `cancelledByEmail` | Who requested the cancellation |
| `cancellationReason` | Reason typed on the request form |
| `cancellationFees` (JSON) / `cancellationFeeTotal` | Fee lines `{ note, amount }` and the total, which the server recomputes |
| `cancelDecidedAt` / `cancelDecidedByName` / `cancelDecidedByEmail` | Accounts decision (approve or reject) |
| `cancelDecisionNote` | Accounts note. Required when a request is rejected |
| `cancelledAt` | Set **only** when the cancellation actually took effect (approved or full cancel) |
| `cancelMailSentAt` | When the customer cancellation notice was emailed |

---

## 2. Test Booking

### What it is
A booking that was only ever a test. It is hidden from booking lists, counts, reports, daily
mails and **all automatic guest WhatsApp**, in both OPS and the Accounts/ERP system.

### Where it is stored
**Accounts DB, table `test_bookings`.** It is not stored on the OPS `bookings` row. Marking a
booking as a test writes **one row** to this register and nothing else. Status, flags, invoices and
P&L are not touched.

Migration: [ERP System/email-invoice-processor/database/migrations/2026_10_05_120000_create_test_bookings_table.php](../../../ERP%20System/email-invoice-processor/database/migrations/2026_10_05_120000_create_test_bookings_table.php)

The full column-by-column structure and values are in **section 2.1** below.

### How to identify it
A booking **is a test booking** when an `test_bookings` row exists with `released_at IS NULL` and
`booking_key` equal to the normalised key of any of these:
- `bookings.bookingRef`
- `bookings.isNumber`
- `bookings.agentBookingId`
- for B2C orders (agent = B2C and the ref is a bare number): `AHS-<bookingRef>`

```sql
-- Accounts DB: active test bookings
SELECT id, booking_key, booking_ref, channel, reason, marked_by, marked_from, marked_at
FROM test_bookings
WHERE released_at IS NULL
ORDER BY id DESC
LIMIT 50;

-- Is one reference a test?
SELECT * FROM test_bookings
WHERE booking_key = 'IS48715' AND released_at IS NULL
LIMIT 5;
```

### Code paths
| What | Path |
|---|---|
| Register logic (key normaliser, load, mark, release, list filter) | [src/lib/test-bookings.ts](../src/lib/test-bookings.ts) |
| API: check / mark / release one booking | [src/app/api/bookings/[ref]/test-booking/route.ts](../src/app/api/bookings/%5Bref%5D/test-booking/route.ts) (`GET`, `POST {action:'mark'\|'release'}`) |
| Banner on the booking page | [src/components/bookings/test-booking-banner.tsx](../src/components/bookings/test-booking-banner.tsx) |
| Accounts-side equivalent | `app/Services/TestBookingService.php` in the ERP (`keyFor()` must match `testBookingKey()`) |

Key functions in `test-bookings.ts`:
- `testBookingKey(ref)`: the normaliser
- `testBookingWhere('exclude' | 'include' | 'only')`: Prisma clause that list screens use to hide or show tests
- `isTestBookingForGuestMessages(ref)`: blocks automatic guest WhatsApp

### Rules
- Only **ULTRA_SUPER_ADMIN, SUPER_ADMIN, AC_USER** can mark or restore (`canManageTestBookings`).
- OPS **refuses** to mark a booking that has payment receipts in accounts. That has to be done
  from Accounts → Test Bookings by a super admin.
- **Fail-open:** if the accounts DB can't be read, nothing is hidden and nothing is blocked.

---

## 2.1 ERP `test_bookings` table: structure and values

**Database:** Accounts / ERP (`invoice_processor`), the Laravel app's default connection.
OPS reaches it through [src/lib/accounts-db.ts](../src/lib/accounts-db.ts) (`accountsQuery` / `accountsWrite`).

**Code (ERP):**
| File | Role |
|---|---|
| `database/migrations/2026_10_05_120000_create_test_bookings_table.php` | Creates the table. This is the only migration for it; nothing else alters it |
| `app/Models/TestBooking.php` | Eloquent model, channel constants and labels, `active()` scope |
| `app/Services/TestBookingService.php` | **Read side.** Answers "is this a test?" and filters invoices, P&Ls, emails, B2B and B2C out of lists |
| `app/Services/TestBookingRegistry.php` | **Write side.** Mark, bulk mark, release, impact preview and the "suspects" list |
| `app/Http/Controllers/TestBookingController.php` | ERP page **Accounts → Test Bookings** (`/test-bookings`) |
| `app/Support/BookingKey.php` | Shared reference normaliser |

### Columns

| # | Column | Type | Null | Default | What it holds |
|---|---|---|---|---|---|
| 1 | `id` | BIGINT UNSIGNED, auto-increment, PK | no | — | Row id. One row is **one act of marking**, not one booking |
| 2 | `booking_key` | VARCHAR(64) | no | — | **Normalised reference** used for all matching (see the key rules below). Example: `IS48715` |
| 3 | `booking_ref` | VARCHAR(120) | no | — | Reference as entered, cleaned up for display. Example: `IS 48715`, `AHS-14748`, `AAH-B2B-000123` |
| 4 | `channel` | VARCHAR(20) | yes | NULL | Where the reference comes from: `as` / `b2c` / `b2b` / `b2b_ticket` / `doc`. **For information only.** Matching never uses it |
| 5 | `reason` | TEXT | yes | NULL | Why it is a test. The app requires at least 3 characters and stores up to 2,000. Example: `Staff training booking` |
| 6 | `snapshot` | JSON | yes | NULL | What was found under the reference **when it was marked**, frozen so the register can later show what the mark hid |
| 7 | `marked_by` | VARCHAR(120) | yes | NULL | Who marked it: the signed-in user's name or email (OPS sends email, then name, then user id) |
| 8 | `marked_from` | VARCHAR(20) | no | `'accounts'` | Which system made the mark: `accounts` (ERP page) or `ops` (OPS booking page) |
| 9 | `marked_at` | TIMESTAMP | yes | NULL | When it was marked. ERP writes `now()` in the app timezone; OPS writes `UTC_TIMESTAMP()` |
| 10 | `released_at` | TIMESTAMP | yes | NULL | **NULL = mark is active (booking is a test).** Set = restored as a real booking |
| 11 | `released_by` | VARCHAR(120) | yes | NULL | Who restored it |
| 12 | `release_note` | TEXT | yes | NULL | Optional note on why it was restored (max 2,000 characters) |
| 13 | `created_at` | TIMESTAMP | yes | NULL | Laravel timestamp |
| 14 | `updated_at` | TIMESTAMP | yes | NULL | Laravel timestamp. Also updated when the mark is released |

### Indexes

| Index | Columns | Used for |
|---|---|---|
| PRIMARY | `id` | — |
| `test_bookings_key_active` | `booking_key`, `released_at` | "Is this key actively marked?" lookups |
| (auto-named) | `released_at` | Loading every active mark (`WHERE released_at IS NULL`) |

There is **no UNIQUE constraint**. The application enforces the rule "at most one active row per
`booking_key`":
- ERP: `lockForUpdate()` inside a transaction ([TestBookingRegistry::markInspected](../../../ERP%20System/email-invoice-processor/app/Services/TestBookingRegistry.php))
- OPS: `INSERT … SELECT … WHERE NOT EXISTS (active row for key)` ([markTestBooking](../src/lib/test-bookings.ts))

If two marks still end up active, release clears **every** active row for that key, and readers
take the first one per key.

### `booking_key`: how a reference is normalised

Rule (ERP `TestBookingService::keyFor()` + `BookingKey::for()`; OPS `testBookingKey()`; the two
must stay identical):
1. Trim the value.
2. Remove a trailing revision suffix: `_R2`, `_R2/R2`.
3. Remove a trailing `CXL` or `-CXL`.
4. Upper-case it and remove every character that is not `A–Z` or `0–9`.
5. `NA`, `N/A`, `NULL`, `-`, `—` and empty values give an empty key, which cannot be matched.

The ERP form also rewrites a B2B invoice number into its booking first (`canonicalRef()`):
`INV-B2B-2026-000123` → `AAH-B2B-000123`.

| Entered | `booking_ref` stored | `booking_key` stored |
|---|---|---|
| `IS 48715` | `IS 48715` | `IS48715` |
| `is-48715` | `IS-48715` | `IS48715` |
| `IS48715_R2/R2` | `IS48715` | `IS48715` |
| `IS48715-CXL` | `IS48715` | `IS48715` |
| `VN40334` | `VN40334` | `VN40334` |
| `AHS-14748` | `AHS-14748` | `AHS14748` |
| `AAH-B2B-000123` | `AAH-B2B-000123` | `AAHB2B000123` |
| `INV-B2B-2026-000123` | `AAH-B2B-000123` | `AAHB2B000123` |
| `AAH-TKT-000045` | `AAH-TKT-000045` | `AAHTKT000045` |

Because revisions and CXL are stripped, **one mark covers every revision and the cancellation
document** of that booking.

Rejected keys (`problemWith()` / `testBookingProblem()`):
- no letters or no digits, for example `48715` (a bare number is a control or tour number other bookings also carry)
- shorter than 5 or longer than 40 characters

### `channel` values

Worked out from the key when the row is marked (`channelOf()`):

| Value | Label (ERP UI) | Key pattern | Example key | What it hides |
|---|---|---|---|---|
| `as` | Apple System / OPS | 2–3 letters + 4 or more digits | `IS48715`, `VN40334`, `SG1234` | OPS booking, invoices, P&Ls, emails |
| `b2c` | Aahaas B2C | `AHS` + digits | `AHS14748` | B2C storefront order id 14748 (+ its amendments), B2C P&L (`pnl_records.source='b2c'`, `control_number=14748`), invoices. In OPS: booking whose `bookingRef = '14748'` and agent is B2C |
| `b2b` | Aahaas B2B booking | `AAHB2B` + digits | `AAHB2B000123` | `b2b_bookings.id = 123`, its payments and invoices |
| `b2b_ticket` | Aahaas B2B ticket | `AAHTKT` + digits | `AAHTKT000045` | `b2b_tickets.id = 45` and its payments |
| `doc` | Other reference | anything else that passes validation | `TC2026ABC1` | Invoices, P&Ls and emails carrying that reference |

### `marked_from` values

| Value | Written by | Notes |
|---|---|---|
| `accounts` | ERP page `/test-bookings` (single or bulk) | Default. Can mark a booking that has payments if the person ticks "I have checked the payments". In bulk, only a super admin can do this |
| `ops` | OPS booking page → `POST /api/bookings/[ref]/test-booking` | **Refuses** any booking with payment receipts in `invoice_payments`. Roles: ULTRA_SUPER_ADMIN, SUPER_ADMIN, AC_USER |

### `snapshot` JSON

The two systems write different shapes. Both are for display only and never used for matching.

**From the ERP** (`TestBookingRegistry::snapshotOf`). Illustrative values:
```json
{
  "invoices": 2,
  "invoice_numbers": ["IS48715", "IS48715_R2/R2"],
  "pnls": 1,
  "emails": 3,
  "payments": { "count": 0, "by_currency": {} },
  "guest": "Mr Test Guest",
  "customer": "Sample Agent Ltd",
  "value": { "amount": 1250.0, "currency": "USD" },
  "ops": { "ref": "IS48715", "status": "BT_CONFIRMED", "agent": "Sample Agent Ltd",
           "arrival": "2026-12-10", "departure": "2026-12-15", "pax": 2, "created": "2026-11-20" },
  "b2b": null,
  "b2c": null,
  "ledger": { "channel": "...", "state": "...", "day": "2026-11-20" },
  "found": true,
  "booked_on": "2026-11-20"
}
```
| Key | Meaning |
|---|---|
| `invoices` / `invoice_numbers` | How many `generated_invoices` matched, and up to 30 of their numbers |
| `pnls` | How many `pnl_records` matched |
| `emails` | How many `incoming_emails` matched |
| `payments` | Receipts found (`count`) and the total per currency |
| `guest`, `customer`, `value` | From the first matching invoice (customer falls back to the P&L agent) |
| `ops` / `b2b` / `b2c` | The matching OPS booking, B2B booking or ticket, or B2C order (`null` if none) |
| `ledger` | Latest `sync_ledger_entries` row for the key, if any |
| `found` | `false` when the mark was registered before anything carried the reference ("Register before it exists") |
| `booked_on` | Booking date: OPS created date, then B2B, then B2C, then the first invoice date |

**From OPS** (`/api/bookings/[ref]/test-booking`). Smaller:
```json
{
  "found": true,
  "ops": { "ref": "IS48715", "status": "BT_CONFIRMED", "agent": "Sample Agent Ltd",
           "arrival": "2026-12-10", "pax": 2, "created": "2026-11-20" },
  "booked_on": "2026-11-20"
}
```

### Row lifecycle (history is kept)

Rows are **never deleted**. Releasing a mark sets `released_at`, `released_by`, `release_note`
and `updated_at`. Marking again inserts a **new** row. One booking can therefore have several rows,
and only the one with `released_at IS NULL` counts.

Example history for one booking (illustrative):

| id | booking_key | marked_from | marked_at | released_at | State |
|---|---|---|---|---|---|
| 12 | IS48715 | ops | 2026-11-01 09:10 | 2026-11-01 11:30 | released (marked by mistake) |
| 37 | IS48715 | accounts | 2026-11-05 14:02 | NULL | **active → IS48715 is a test booking** |

### What an active row hides (ERP side)

| ERP table | Columns matched against the key |
|---|---|
| `generated_invoices` | `base_invoice_number` (or `invoice_number` if there is no base), `tour_ref`, `<key>CXL`, `<key>R…` legacy revisions |
| `pnl_records` | `is_number`, `invoice_number`, `original_is_number` (each also `<key>R…`), plus `control_number` where `source = 'b2c'` |
| `incoming_emails` | `invoice_number` (also `<key>R…`), `tour_ref` |
| B2B / B2C storefront | Numeric ids taken from `AAHB2B…`, `AAHTKT…` and `AHS…` keys |

Daily report mails list what they left out in a **"Test bookings (excluded)"** block
(`TestBookingService::forWindow()`).

### ERP routes (`/test-bookings`)

| Method | Path | Action |
|---|---|---|
| GET | `/test-bookings` | Register page (active and released rows) |
| GET | `/test-bookings/inspect?ref=…` | Impact preview: what a mark would hide |
| GET | `/test-bookings/suspects` | Unmarked invoices or P&Ls whose guest, customer, agent or vendor contains "test", "dummy", "demo", "sample" or "trial booking" (last 120 days). Suggestion only |
| GET | `/test-bookings/export` | Export |
| POST | `/test-bookings` | Mark one |
| POST | `/test-bookings/bulk/inspect` · `/test-bookings/bulk` | Preview and mark up to 150 pasted references |
| GET | `/test-bookings/{id}` | One row |
| POST | `/test-bookings/{id}/release` | Restore as a real booking |

### Useful read-only queries (Accounts DB)

```sql
-- Table structure
SHOW CREATE TABLE test_bookings;

-- Active test bookings by channel
SELECT channel, COUNT(*) AS active
FROM test_bookings
WHERE released_at IS NULL
GROUP BY channel;

-- Full history of one booking (all marks and releases)
SELECT id, booking_ref, marked_from, marked_by, marked_at, released_at, released_by, release_note
FROM test_bookings
WHERE booking_key = 'IS48715'
ORDER BY id
LIMIT 20;

-- What was frozen when it was marked
SELECT id, booking_ref, JSON_PRETTY(snapshot) AS snapshot
FROM test_bookings
WHERE booking_key = 'AHS14748' AND released_at IS NULL
LIMIT 1;

-- Marked from OPS vs from Accounts in the last 30 days
SELECT marked_from, COUNT(*) AS n
FROM test_bookings
WHERE marked_at >= NOW() - INTERVAL 30 DAY
GROUP BY marked_from;
```

### Separate heuristic (not the register)
[src/lib/test-file.ts](../src/lib/test-file.ts) `isTestText()` treats a booking as a "test file"
when the word `test` / `testing` appears in the lead guest name or the notes. Only the **Ops Board**
(`reports/ops-day-data.ts`) and the **MC report** (`api/mc-report/route.ts`) use it. It is a guess,
**not** the official test status. The official status is the `test_bookings` register.

---

## 3. Cancel Approval Pending Booking

### What it is
Someone asked to cancel the booking. The booking is **not cancelled yet**. It waits for the
Accounts team to approve or reject the request.

UI label: **"Pending Approval — Accounts Team (Cancelling)"** (orange badge).

### How to identify it
```
bookings.status = 'PENDING_CANCELLATION'
```
These columns will also be filled: `cancelPrevStatus`, `cancelRequestedAt`, `cancelledByName`,
`cancellationReason`. `cancelledAt` and `cancelDecidedAt` will be **NULL**.

```sql
-- OPS DB
SELECT bookingRef, isNumber, status, cancelPrevStatus, cancelRequestedAt,
       cancelledByName, cancellationReason, cancellationFeeTotal
FROM bookings
WHERE status = 'PENDING_CANCELLATION'
ORDER BY cancelRequestedAt DESC
LIMIT 50;
```

### How a booking gets here
1. **Manual request** by BT_USER / TE_USER / GT_VN_USER / SUPER_ADMIN / ULTRA_SUPER_ADMIN, from the
   booking page. This needs a reason and a 6-digit email verification code (`action_verifications`).
   → [src/app/api/bookings/[ref]/cancel/route.ts](../src/app/api/bookings/%5Bref%5D/cancel/route.ts)
2. **File handler portal** → [src/app/api/filehandler/bookings/[ref]/cancel/route.ts](../src/app/api/filehandler/bookings/%5Bref%5D/cancel/route.ts)
   and [src/app/api/public/fh/v1/bookings/[ref]/cancel/route.ts](../src/app/api/public/fh/v1/bookings/%5Bref%5D/cancel/route.ts)
3. **Automatically from AppleSystem.** When an AppleSystem quotation goes to status `3`
   (cancelled), the Live Watch and the daily cancellation check move the booking to
   `PENDING_CANCELLATION`. The booking is never cancelled outright, and a quotation that an
   amendment replaced is skipped.
   → [src/lib/as-watch-cancel.ts](../src/lib/as-watch-cancel.ts), [src/lib/as-cancel-sweep.ts](../src/lib/as-cancel-sweep.ts),
   cron [src/app/api/cron/as-cancel-sweep/route.ts](../src/app/api/cron/as-cancel-sweep/route.ts)

Only bookings in `CANCELLABLE_STATES` ([src/lib/state-machine.ts](../src/lib/state-machine.ts))
can be requested. `COMPLETED`, `AMENDED`, `CANCELLED` and `PENDING_CANCELLATION` cannot.

Every request writes a `status_events` row `→ PENDING_CANCELLATION` and emails all active `AC_USER`s.

### Where accounts decides
- Page: **/dashboard/accounts/cancellations** → [src/app/dashboard/accounts/cancellations/page.tsx](../src/app/dashboard/accounts/cancellations/page.tsx)
- API list: [src/app/api/accounts/cancellations/route.ts](../src/app/api/accounts/cancellations/route.ts)
- API decision: [src/app/api/bookings/[ref]/cancel/decision/route.ts](../src/app/api/bookings/%5Bref%5D/cancel/decision/route.ts)
  - `APPROVE` → `status = 'CANCELLED'`, `cancelledAt` is set, and the customer cancellation mail is sent
  - `REJECT` (needs a note) → status goes back to `cancelPrevStatus` (or `BT_CONFIRMED` if that is empty), and the cancel columns are cleared

Who can decide: AC_USER, SUPER_ADMIN, ULTRA_SUPER_ADMIN.

---

## 4. Cancelled Booking (normal, recoverable)

### What it is
Accounts approved the cancellation. The booking shows as cancelled everywhere, but for a limited
window it can be **recovered** back to the status it had before.

UI label: **"Confirmed Cancellation"** (red badge).

### How to identify it
```
bookings.status = 'CANCELLED'
AND no status_events row for this booking has a note starting with '[FULL-CANCEL]'
```
`cancelledAt` and `cancelDecidedAt` are set.

```sql
-- OPS DB: cancelled but NOT sealed
SELECT b.bookingRef, b.isNumber, b.cancelPrevStatus, b.cancelledAt,
       b.cancelledByName, b.cancelDecidedByName, b.cancellationReason
FROM bookings b
WHERE b.status = 'CANCELLED'
  AND NOT EXISTS (
        SELECT 1 FROM status_events se
        WHERE se.bookingId = b.id
          AND se.toState = 'CANCELLED'
          AND se.note LIKE '[FULL-CANCEL]%')
ORDER BY b.cancelledAt DESC
LIMIT 50;
```

### Recovery
- Policy: [src/lib/cancellation-policy.ts](../src/lib/cancellation-policy.ts) → `evaluateRecovery()`
- API: [src/app/api/bookings/[ref]/cancel/recover/route.ts](../src/app/api/bookings/%5Bref%5D/cancel/recover/route.ts)
- UI buttons: [src/components/bookings/cancellation-actions.tsx](../src/components/bookings/cancellation-actions.tsx)

Defaults (changed with `system_settings` keys `cancel_recovery_*`):

| Setting key | Default |
|---|---|
| `cancel_recovery_enabled` | `true` |
| `cancel_recovery_window_days` | `14` days from `cancelledAt` (`0` = no limit) |
| `cancel_recovery_audience` | `accounts` (AC_USER + admins) |
| `cancel_recovery_require_reason` | `true` |
| `cancel_recovery_notify` | `true` |

A recovered booking returns to `cancelPrevStatus` and gets a `status_events` note starting with
`[RECOVERED]`, which keeps a JSON copy of the old cancellation record.

---

## 5. Fully Cancelled Booking (sealed, never recoverable)

### What it is
A deliberate, permanent cancellation. **No one can recover it, ever.** It is used for duplicates,
write-offs, and files that will never come back.

### How to identify it
There is **no separate column or status** for this. The seal is a marker in the append-only status
history:

```
bookings.status = 'CANCELLED'
AND a status_events row exists with
    bookingId = bookings.id
    toState   = 'CANCELLED'
    note LIKE '[FULL-CANCEL]%'
```

In code: `isSealed(events)` in [src/lib/cancellation-policy.ts](../src/lib/cancellation-policy.ts)
(`FULL_CANCEL_MARKER = '[FULL-CANCEL]'`).

A booking that was fully cancelled straight from a live status also has
`cancelDecisionNote = 'Full cancel — sealed against recovery, accounts queue bypassed'`. A booking
that was already cancelled and then sealed keeps its original decision note, so **always use the
`status_events` marker**, not this column.

```sql
-- OPS DB: fully cancelled (sealed)
SELECT b.bookingRef, b.isNumber, b.cancelledAt, b.cancelledByName,
       se.createdAt AS sealedAt, se.note
FROM bookings b
JOIN status_events se
  ON se.bookingId = b.id
 AND se.toState = 'CANCELLED'
 AND se.note LIKE '[FULL-CANCEL]%'
WHERE b.status = 'CANCELLED'
ORDER BY se.createdAt DESC
LIMIT 50;
```

### Two ways it happens
API: [src/app/api/bookings/[ref]/cancel/full/route.ts](../src/app/api/bookings/%5Bref%5D/cancel/full/route.ts)

| Starting point | What happens |
|---|---|
| **Live booking** (any `CANCELLABLE_STATES`) | Cancelled **immediately**, skipping the accounts queue, and sealed. Cancellation mail is sent. This is the only path that does not wait for accounts approval |
| **Already `CANCELLED`** | Status does not change. Only the seal event is added, which closes the recovery window early |

Guards: needs a reason, the booking reference typed to confirm, and a 6-digit email code.

Settings (`system_settings`):

| Setting key | Default |
|---|---|
| `cancel_full_enabled` | **`false`** (switched off until enabled in Settings) |
| `cancel_full_audience` | `admins` (SUPER_ADMIN + ULTRA_SUPER_ADMIN) |
| `cancel_full_confirm_ref` | `true` |

---

## 6. Decision flow: what status is this booking?

```
                 ┌───────────────────────────────────────────────┐
                 │ Active row in Accounts test_bookings          │
                 │ (released_at IS NULL, key matches)?           │──yes──►  TEST BOOKING
                 └───────────────────────────────────────────────┘          (also check status below;
                                    │ no                                     a test can be in any status)
                                    ▼
                 ┌───────────────────────────────────────────────┐
                 │ bookings.status = 'PENDING_CANCELLATION' ?    │──yes──►  CANCEL APPROVAL PENDING
                 └───────────────────────────────────────────────┘
                                    │ no
                                    ▼
                 ┌───────────────────────────────────────────────┐
                 │ bookings.status = 'CANCELLED' ?               │──no───►  Live / other status
                 └───────────────────────────────────────────────┘
                                    │ yes
                                    ▼
                 ┌───────────────────────────────────────────────┐
                 │ status_events has note LIKE '[FULL-CANCEL]%'  │──yes──►  FULLY CANCELLED (sealed)
                 │ with toState = 'CANCELLED' ?                  │
                 └───────────────────────────────────────────────┘
                                    │ no
                                    ▼
                              CANCELLED (recoverable within the window)
```

## 7. Status lifecycle

```
 any CANCELLABLE status
        │
        │  Request cancel (manual / File Handler / AppleSystem status 3)
        ▼
 PENDING_CANCELLATION ──── Accounts REJECT ────► back to cancelPrevStatus
        │
        │  Accounts APPROVE
        ▼
    CANCELLED ──── Recover (within window, not sealed) ────► back to cancelPrevStatus  [RECOVERED]
        │
        │  Full cancel (seal)
        ▼
    CANCELLED + [FULL-CANCEL] event  =  FULLY CANCELLED (final)

 any CANCELLABLE status ── Full cancel (direct, no accounts queue) ──► FULLY CANCELLED
```

## 8. Status labels and colours (UI)

From [src/lib/state-machine.ts](../src/lib/state-machine.ts):

| Enum | Label | Badge |
|---|---|---|
| `PENDING_CANCELLATION` | Pending Approval — Accounts Team (Cancelling) | orange (`bg-orange-100 text-orange-700`) |
| `CANCELLED` | Confirmed Cancellation | red (`bg-red-100 text-red-700`) |

Both states lock amendments and post-travel actions (`AMENDMENT_LOCKED_STATES`,
`POST_TRAVEL_LOCKED_STATES`).
