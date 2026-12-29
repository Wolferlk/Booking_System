# Changing a confirmed booking without changing its order number

**Status, 29 December 2026:** built and tested on dev. **Not deployed and not switched on.** Live still creates a new order number for every amendment.

**Switch:** `ORDER_VERSION_MODE=same_order` in the `.env` of `aahaas_dev_backend` (the booking API).

---

## 1. In short

| | Today on live | With the switch on |
|---|---|---|
| Order number | A new one for every amendment. All 90 amendments so far got one. | Stays the same for the life of the booking |
| Example: order 15726, amended twice | 3 orders (15726, 15833, 15834) and 37 product rows for 13 products | 1 order (15726), versions 1, 2 and 3, 14 product rows |
| Reference the customer sees | `AHCNF_15834/AMD3` | `AHCNF_15726/AMD3` |
| The previous order | Marked `Cancelled` | There is none. The old version is kept as history inside the order |
| Products that did not change | Copied to the new order | Not touched |
| Name, contact, agency or remark changed | No way to do it on a confirmed booking | A version of the same order, also on a paid one |

**The rule:** one row in `tbl_checkouts` is one supplier reservation. If the reservation stays, the row stays. If it has to be booked again, the old row is cancelled and kept, and a new row is added.

---

## 2. Every kind of change

| What changes | What happens on the order | Supplier called? |
|---|---|---|
| **Product added** | New row, booked now | Yes, for the new one |
| **Product removed** | Row becomes `Cancel` and stays as history | No. If a supplier holds it, the desk must cancel it with them |
| **Product or hotel swapped** | Old row `Cancel`, new row booked | Yes, for the new one |
| **Date moved** | Old row `Cancel`, new row booked. Logged as one rebooking | Yes |
| **Adults, children or infants** | The products affected are rebooked | Yes |
| **Room type, board, bedding, number of rooms or nights** | That hotel is rebooked | Yes |
| **Trip vehicle** | Always rebooked with a new version. It is our own booking | No |
| **Price only** (same reservation) | Same row, new price. Its cost is worked out again | No |
| **Margin** | Order total changes. No product row is touched | No |
| **Discount** | Taken from the new quotation version and applied to the order total | No |
| **Flight fare difference** | Same row, new price. The reissue itself still goes through the Flight Desk | As today |
| **Lead passenger name** | Every product on the order carries the new name. Logged on every line | **No. See section 4** |
| **Title, phone, email, passport number** | Updated on the booking. The log says "changed" and never shows the number | No |
| **Agency** | Order is filed under the new agency | No |
| **Remarks** (trip, hotel or product) | Old and new text are kept with the version | No |
| **Several of these at once** | One version | Only for what is rebooked |

Every version records who made it, when, why, and a full copy of the order as it stood.

---

## 3. How the desk does it

**A product, date, party, price or margin change** works as today:

1. Change the trip.
2. Press **Update quotation**.
3. Press **Amend confirmation**. The button now reads "Same order #15726" and shows how many products will be booked and taken off.

**A name, contact, agency or remark change** is new:

1. Press **Change details** on the confirmed booking, beside **Cancel tour**. It is there on paid bookings too.
2. Type over what changed. Remarks and agency already changed on the trip are listed and saved with it.
3. Press **Save the change**. The window then shows the new reference, who was emailed, and which suppliers still have the old name.

Only Aahaas staff see these buttons. Partners, guests and customers do not.

### What it refuses

| Situation | What the desk is told |
|---|---|
| A product or price change after money has been received | Refer it to finance. **Change details** still works |
| The booking is cancelled | It cannot take a new version |
| Somebody else is amending it at that moment | Try again when that has finished |
| Nothing is different | Nothing was changed, and no version is made |
| The passenger name is empty | The booking needs a name |
| A supplier-held product is being taken off | The desk must tick that it will cancel it with the supplier |
| An older version is opened and amended | Open the latest version instead |

### Bookings paid by a WhatsApp or website link

- **Costs more:** the customer gets a link for the difference only. Nothing is booked until it is paid.
- **Costs the same or less:** the change is made at once. The refund due is recorded and handed to the team.
- **Bank reports the payment twice:** it is booked once.
- **Name change:** the desk makes it. Customers cannot change the name themselves on WhatsApp.

---

## 4. What people still do by hand

1. **Tell suppliers and airlines about a new name.** The system does not contact them. **Change details** and the team email list every hotel, every flight, and every activity booked through an outside provider. Activities with our own suppliers are not listed.
2. **Cancel a taken-off product with an outside supplier.** Same as today. It appears in Flow under "Supplier to cancel".
3. **Change a name on a flight ticket.** That is the airline's process, through the Flight Desk.

---

## 5. Tables

**Changed by a version**

| Table | What it holds |
|---|---|
| `tbl_checkout_ids` | One header per booking: current totals and `order_version` |
| `tbl_checkouts` | One row per reservation. `added_in_version` and `removed_in_version` say when it came and went |
| `travel_ai_checkout_sessions` | The confirmation: cart, lead passenger, agency. A product change adds a row and marks the old one `superseded`. A details change updates the current row |
| `booking_payment_links` | For paid bookings: the payment for a version, and the lead passenger |
| `tbl_order_margins` | The current margin |
| `tbl_lifestyle_bookings`, `hotel_prebooking` | The guest names on each reservation |
| `aahaas_passenger_details` | A new row for the new lead passenger. The old one is left alone |
| `order_status_logs` | One entry per product taken off |

**New, only for versions**

| Table | What it holds |
|---|---|
| `tbl_checkout_versions` | One row per version: totals, margin, reason, who, status |
| `tbl_checkout_version_lines` | A frozen copy of every product in every version, for invoices by version |
| `tbl_checkout_line_changes` | What happened to each product: `added`, `removed`, `rebooked`, `repriced`, `renamed` |
| `checkouts_more_data_refresh` | Products whose cost must be worked out again |

These tables and columns are already on the live database, and the version tables are empty.

**`checkouts_more_data`** is still written only by the dashboard's one-minute job. Nothing else may insert there: the job continues from the highest id it finds, so a row added from elsewhere makes it skip other orders for good.

**Existing orders are not converted.** An order confirmed before the switch keeps its number. At its next change, the version it stands at is saved first as the starting point.

---

## 6. What the other systems show

| System | With the switch on |
|---|---|
| **Customer email** | "Your booking has been amended. Your order number stays the same." For a details change it shows the new name or contact only, never the agency or the remarks |
| **Team email** | What was added, taken off and re-priced. For a details change: old and new name, agency, remarks, and who to tell |
| **Voucher** | Same order number, new name, current products |
| **Aahaas Flow** | The same card. Unchanged products keep their progress, taken-off ones are cancelled, and the timeline gets one line per version |
| **Cancel tour** | Cancels only what is still on the order |
| **P&L, payable and API reports** | Skip products a version took off, so nothing is counted twice |
| **AdminDashboard** | Not changed. Taken-off products show as `Cancel` under the order |
| **Accounts** | Reads versions already. See the decision below |

### Decision needed: invoices for changes that cost nothing

Accounts raises a revised invoice (`AHS-15726R2`) by itself for **every** version, and a details change is a version. So a remark-only change would also produce a revised invoice for the same amount. The email to the customer waits for review by default.

That is useful for a name change and unnecessary for a remark. To skip it, accounts can ignore versions whose `lane` is `details` unless the name changed. Nothing has been changed in the accounts system.

---

## 7. Tests

All dev database tests ran inside a transaction that was undone afterwards, with email and outside calls blocked.

| Area | Result |
|---|---|
| Add, remove, re-price, margin, remark with a product change | 21 of 21 |
| Name, contact, agency, remarks, then a product change that keeps the new name | 28 of 28 |
| Date, party and hotel rebooking, double press, amend already running, cancelled order | 15 of 15 |
| Paid booking: dearer, cheaper, name corrected before payment, bank reporting twice | 20 of 20 |
| Paid booking: name typed with the change, an old link paid late | 5 of 5 |
| Switch off: behaves exactly as today | 6 of 6 |
| Through the real API routes, access key, voucher | 11 of 11 |
| Dashboard cost job and P&L over several versions | 23 of 23 |
| Flow's product matching, and what Cancel tour would cancel | 6 of 6 |
| Booking API unit tests | 44 of 44 |
| Gateway: emails, Flow, WhatsApp wording, routes, refusals | `check:same-order-versions` 50, `check:order-confirmation` 99, `check:order-versioning` 64, all pass |
| Travel Quote GPT in a real browser, with stand-in replies | Change details window in 5 situations, trip page in 6: all pass |

Two checks still fail, and fail the same way without this work: `check:aahaas-flow` (9 of 109, no booking database in the test) and `check:amendment-duplicates` (it imports a function that no longer exists).

### Not tested

- A booking with a **real outside supplier**. Dev tests used our own products.
- **Flights.** They were only read and syntax-checked, never booked or changed.
- The **card gateway** accepting an order reference such as `15726-V3-K7QZ`, used when a customer pays for a version.
- The **live servers**.
- The **payable, API and remaining P&L reports**. They have the same one-line filter as the tested P&L queries, but were only syntax-checked.
- **Accounts** raising an invoice from a details version. Its code was read, not run.

---

## 8. Known gaps

- **Infants** are noticed when the party is changed through the trip chat. Trips saved before this keep working as they did.
- **Pickup time and pickup hotel** are not compared, so changing only those does not offer an amendment.
- **Hotel products on unpaid orders are recorded as fully paid** on their own row (149 of 178 on live). The order header is correct. This is how live works today and was left alone. Reports should read paid amounts from the header.
- **If saving fails after suppliers were booked**, the version is marked `failed` and the order stays locked for a person to check. Nothing is undone automatically, because a supplier may hold the new booking.

---

## 9. Switching it on

Do these in order. Steps 1 to 3 change almost nothing while the switch is off.

1. **Deploy `dashboard_backend`** from the branch `same-order-versions` (based on v2.6.0, in the folder `dashboard_backend-same-order`). **Do not skip this.** Without it, new versions never get their costs, and accounts will not invoice them automatically. The local v2.5.0 copy has other uncommitted changes in `PNLController.php`, which need merging with care.
2. **Deploy `aahaas_dev_backend`.**
3. **Build and deploy `n8n-project`.** Run `npm run build` in `frontend/admin` first, or the new button will not appear. Keep `FUTURE_TRAVEL_ORDER_VERSIONING=true`.
4. **Try one version payment on the card gateway's test merchant**, to confirm it accepts a reference like `15726-V3-K7QZ`.
5. **Decide the invoice question** in section 6.
6. **Set `ORDER_VERSION_MODE=same_order`** on the booking API and reload its config.
7. **Make one test booking.** Change a product, then the name, then the margin. Run the checks below and look at the voucher, the emails, Flow, P&L and accounts.

**To switch it off:** remove `ORDER_VERSION_MODE`. New amendments create new orders again. Bookings already versioned stay readable, but **Change details** disappears.

### Checks after switching on

```sql
-- Did not finish: a person must look
SELECT * FROM tbl_checkout_versions WHERE status IN ('writing', 'failed');

-- Waiting for costs too long (normally about a minute)
SELECT * FROM tbl_checkout_versions
 WHERE status = 'pending_costs' AND created_at < NOW() - INTERVAL 10 MINUTE;

-- Costs that could not be worked out
SELECT * FROM checkouts_more_data_refresh WHERE done_at IS NULL AND attempts >= 5;
```

---

## 10. Reading a booking's history

```sql
-- Every version: total, reason, who
SELECT version, confirmation_no, total_amount, margin_total, paid_amount, refund_due,
       reason, status, created_by, created_at
  FROM tbl_checkout_versions WHERE checkout_id = 15726 ORDER BY version;

-- The order exactly as it stood at version 2 (for an invoice, use status = 'complete' only)
SELECT product_name, service_date, line_change, currency, line_total, net_cost_amount, markup
  FROM tbl_checkout_version_lines WHERE checkout_id = 15726 AND version = 2;

-- What version 3 changed
SELECT change_type, product_name, old_total, new_total, supplier_held, note
  FROM tbl_checkout_line_changes WHERE checkout_id = 15726 AND version = 3;

-- What is on the order now
SELECT * FROM tbl_checkouts
 WHERE checkout_id = 15726 AND removed_in_version IS NULL
   AND COALESCE(status, '') NOT IN ('Cancel', 'Cancelled', 'Amended', 'Refunded');
```

---

## 11. For developers

**API.** The gateway's own routes sit in front of these and add the remarks and agency from the trip.

| Call | Purpose |
|---|---|
| `POST /api/travel_ai/order-confirmation/{orderId}/amend-version` | Product, price or margin change. Needs a new cart |
| `GET /api/travel_ai/order-confirmation/{orderId}/details` | Who the booking is held under now |
| `POST /api/travel_ai/order-confirmation/{orderId}/details` | `lead_passenger`, `agency`, `notes`. Only the fields sent are changed. An empty text clears a field |

Refusal codes for details: `DETAILS_NEED_SAME_ORDER`, `NOTHING_CHANGED`, `LEAD_NAME_REQUIRED`, `AMENDMENT_IN_PROGRESS`, `ORDER_CANCELLED`, `ORDER_SUPERSEDED`, `ORDER_NOT_AMENDABLE`, `CONFIRMATION_NOT_FOUND`, `VERSION_ALREADY_WRITTEN`.

**Version status:** `writing` → `pending_costs` → `complete`, or `failed`. A details version is `complete` at once unless an earlier cost is still being worked out.

**Files**

| Project | Files |
|---|---|
| `aahaas_dev_backend` | `SameOrderVersions.php`, `OrderConfirmationService.php`, `OrderConfirmationBooker.php`, `PaidOrderVersions.php`, `LeadPassengerWriter.php`, `OrderConfirmationController.php`, `routes/api.php`, migration `2026_11_03_000001_add_same_order_versions.php` |
| `dashboard_backend` (branch `same-order-versions`) | `OrderVersionCosts.php` (new), `FetchOrderMoreInformation.php`, `PNLController.php`, `PayableReportController.php`, `ApiReportController.php` |
| `n8n-project`, gateway | `order-details.js` (new), `order-confirmation.js`, `future-travel.routes.js`, `order-notify.email.js`, `quotation.repository.js`, `cart.js`, `chat-apply.js`, `confirmed-amendment.js` |
| `n8n-project`, Flow and Arena | `flow.intake.js`, `flow.repository.js`, `flow.leads.sources.js`, `arena.customers.js` |
| `n8n-project`, Travel Quote GPT | `ChangeDetailsDialog.jsx` (new), `TravelQuoteGptV2.jsx`, `OrderConfirmPanel.jsx`, `api.js` |
