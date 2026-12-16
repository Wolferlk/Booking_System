# Shared (SIC) transfer note — handover

Written 2026-12-15. Covers two repos: **n8n-project** (the gateway) and
**aahaas_dev_backend** (Laravel). Nothing is committed or deployed yet.

---

## 1. What this fixes

A SIC (seat-in-coach) or shared transfer leaves from a fixed pick-up point on the
operator's timetable. It does **not** collect the guest from their hotel. Until
now no customer document said so, so a guest sold
"SIC - 02 Way Transfer and Standard Admission to Universal Studio" could wait in
the hotel lobby for a car that was never coming.

Every customer-facing itinerary now prints this note under a shared ride:

> Shared (seat-in-coach) transfer: it does not pick you up from your hotel.
> Please make your way to the shared pick-up point to board it.

The flag is also **saved on the booking**, so the order confirmation prints the
same note after the booking is confirmed.

---

## 2. Which products get the note

A line is a shared ride when **both** of these are true:

1. **Its basis is SIC.** The catalogue snapshot's `transfer_type` says SIC, or
   the product name carries a shared word: `SIC`, `shared`, `seat in coach` or
   `join-in`. This is the same rule the product matcher already uses
   (`transferBasisOf` in `product-search.js`), so the matcher and the note never
   disagree.
2. **It actually moves people.** The name carries a transport word (transfer, pick-up,
   one way, 2 way…), the snapshot declares a basis, or the name says `SIC` /
   `seat in coach` outright.

| Product | Note? |
|---|---|
| Shared Airport Transfer Changi to Singapore Hotel | Yes |
| SIC - 02 Way Transfer and Standard Admission to Universal Studio | Yes |
| Singapore City Tour - SIC (3 hours) | Yes |
| Night Safari, with `transfer_type` = "SIC (package basis, no car in the name)" | Yes |
| Private - Singapore Airport to Hotel | No |
| Shared cooking class | No (not a ride) |
| Classic Manicure ("sic" inside a word) | No |
| Join-in fishing charter, with `transfer_type` "(exclusive-use boat, not a car)" | No |

On the PDF, a **transfer row** is also flagged when its booked vehicle package
(`package_type` / `package_name`) says SIC or shared. The exception is a product
whose own name says private.

---

## 3. How the flag travels

```
Gateway: isSharedRide(line.product)            product-search.js
   │
   ├─► WhatsApp / Messenger day text            wa-say.js
   │
   └─► add-to-cart body: shared_ride: true      cart.js (planCartPush)
          │
          ▼
Laravel: LifestyleCartService::addToCart
          → tbl_lifestyle_bookings.shared_ride = 1
          │
          ├─► Quote / itinerary PDF             ItineraryGenerationController
          │                                     → itinerary_view_ai + transfer_line
          │
          └─► Order confirmation                OrderVoucherBuilder
                                                → order_confirmation.blade
```

On the Laravel side, `SharedRide::isShared()` decides for every document:

- **Saved flag = 1:** print the note.
- **No saved flag** (bookings made before this change, or made through another
  path): fall back to the name and package rule from section 2.

---

## 4. Files changed

### n8n-project (gateway)

| File | Change |
|---|---|
| `src/modules/gateway-aahaasv3/product-search.js` | `isSharedRide(product)` and `SHARED_RIDE_NOTE` |
| `src/modules/gateway-aahaasv3/wa/wa-say.js` | Prints the note under a shared activity line, under "🚐 N transfers included" when one of the day's transfers is shared, and in the product-only basket |
| `src/modules/gateway-aahaasv3/cart.js` | Sends `shared_ride: true` on a shared line's add-to-cart body |

`cart.js` and `product-search.js` now import each other. This is safe because
each only calls the other inside functions. Both load orders were tested.

### aahaas_dev_backend (Laravel)

| File | Change |
|---|---|
| `app/Services/TravelAi/SharedRide.php` | **New.** `NOTE`, `isShared()`, `hasColumn()`, `selectColumn()`, `insertValue()` |
| `database/migrations/2026_12_15_000001_add_shared_ride_to_tbl_lifestyle_bookings.php` | **New.** Adds the column |
| `app/Services/TravelAi/LifestyleCartService.php` | Saves `shared_ride` on the booking insert |
| `app/Http/Controllers/ItineraryGenerationController.php` | Selects `service_shared_ride`; sets `shared_note` on transfer rows and activity cards |
| `resources/views/Itinerary/itinerary_view_ai.blade.php` | `.shared-note` style; note on "Things to do" cards |
| `resources/views/Itinerary/partials/transfer_line.blade.php` | Note under the route |
| `app/Services/Checkout/OrderVoucherBuilder.php` | `shared_note` on each experience line |
| `resources/views/Itinerary/order_confirmation.blade.php` | Prints the note in "Your itinerary at a glance" |

> ⚠️ The note's sentence is written in two places: `SHARED_RIDE_NOTE`
> (gateway) and `SharedRide::NOTE` (Laravel). Change both together.

---

## 5. Database

### Add the column

```sql
ALTER TABLE tbl_lifestyle_bookings
  ADD COLUMN shared_ride TINYINT NULL DEFAULT NULL AFTER display_label;
```

- It is nullable, with no default and no index. On MariaDB 10.11 that makes it an
  instant add: the table is not rewritten and nothing is locked.
- Values are `1` (shared ride) or `NULL` (not shared, or booked before this change).
- Running `php artisan migrate` does the same thing. The migration skips itself
  if the column already exists.

### Check it

```sql
SHOW COLUMNS FROM tbl_lifestyle_bookings LIKE 'shared_ride';
```

### See flagged bookings

```sql
SELECT b.lifestyle_booking_id, l.lifestyle_name, b.booking_date, b.shared_ride
FROM tbl_lifestyle_bookings b
JOIN tbl_lifestyle l ON l.lifestyle_id = b.lifestyle_id
WHERE b.shared_ride = 1
ORDER BY b.lifestyle_booking_id DESC
LIMIT 50;
```

### No backfill

Existing bookings are left as they are, because previous data must not be
changed. Their documents still get the note from the name rule.

---

## 6. Deploying

The steps can run in any order. Until the column exists, Laravel neither writes
nor selects it (`SharedRide::hasColumn()`), so add-to-cart and every PDF behave
exactly as before.

1. Deploy **aahaas_dev_backend**.
2. Run the `ALTER TABLE` above, or `php artisan migrate`.
3. **Restart the Laravel workers** (php-fpm / queue). `hasColumn()` is cached for
   the life of each process, so a worker that started before the column existed
   keeps skipping it until it restarts.
4. Deploy **n8n-project** (the gateway). Committing to n8n-project deploys it
   and restarts the app.

After this, every shared line added to a cart saves `shared_ride = 1`. The
WhatsApp text and the quote PDF show the note as soon as their own repo is
deployed; neither needs the column.

---

## 7. Verified

- **Gateway**
  - `isSharedRide` gives the results in the section 2 table.
  - A sample WhatsApp itinerary prints the note only on the shared lines.
  - A `planCartPush` dry run sends `shared_ride: true` for the shared transfer and the snapshot-declared SIC product, and nothing for the private transfer.
- **Laravel**
  - `SharedRide::isShared` cases pass, including a saved flag on a product whose name says nothing.
  - `insertValue()` returns nothing while the column is missing (checked against `production_test6`).
  - PHP lint passes on all changed classes, and the three edited Blade views compile.
  - A dompdf render of a transfer row shows the amber note on the shared transfer only.
- **Not done**
  - A full itinerary PDF from a real cart.
  - A confirmation rendered from a real order.

---

## 8. Not covered

- **Other ways of creating bookings:** `AutomatedCartProcess` and the order-edit
  controllers (`AdvanceOrderEditAI`, `OrderEditController`) insert booking rows
  without the flag. Their documents use the name rule.
- **Other documents:** the Apple quotation PDF (`itinerary_view_ai_apple`) and
  the voice / call agent.
