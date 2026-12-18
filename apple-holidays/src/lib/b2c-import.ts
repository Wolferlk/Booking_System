/**
 * Aahaas B2C order importer.
 *
 * Reads upcoming travel orders from the live Aahaas store (read-only) and
 * persists each as a native ops `Booking` marked with `agent = 'Aahaas B2C'`
 * (see `booking-source.ts` — the channel is derived from that field so this
 * feature needs no schema change to the live ops database). Because they are
 * ordinary bookings, everything downstream — tour agenda, driver assignment,
 * ticket issuing, P&L sign-off, contact logs, WhatsApp — works on them with no
 * special-casing. That is the whole point of importing rather than building a
 * parallel B2C screen.
 *
 * Two entry points share this module and the same DB dedup guard so they can
 * coexist without double-importing: the node-cron scheduler
 * (`b2c-import-scheduler.ts`) and the HTTP route (`/api/cron/b2c-import`).
 */
import { prisma } from './prisma'
import {
  fetchFlightBookings,
  fetchOrderCustomers,
  fetchOrderHeaders,
  fetchOrderProducts,
  fetchOrderTransportLegs,
  fetchQuotationTrips,
  isB2cConfigured,
  type B2cOrderProduct,
  type B2cTransportLeg,
} from './b2c-db'
import { mapB2cOrder } from './b2c-booking-map'
import { parseFlightBooking, type ParsedFlightBooking } from './b2c-flight'
import {
  buildDestinationEvidence,
  describePlan,
  resolveDestinationWithAI,
  saveDestination,
  type DestinationOutcome,
} from './b2c-destination-ai'
import { isB2cBooking } from './booking-source'
import { getAutomationUserId } from './as-booking-import'
import type { B2cSkipReason, MappedB2cBooking } from './b2c-booking-map'
import { loadOrderTravellers, repairB2cLeadName } from './b2c-lead-name'
import type { LeadNameRepair } from './b2c-lead-name'
import { repairB2cGuestContact } from './b2c-guest-contact'
import { engageB2cGuests } from './b2c-guest-engage'
import { markB2bFlightOnly, sweepB2bFlightOnly } from './b2b-flight-only-apply'
import { fetchOrderChainFacts, isLaterDay, type B2cOrderFact } from './b2c-order-chain'
import { handleAmendment, sweepRecentAmendments, type AmendmentOutcome } from './b2c-amendment-sweep'
import { syncRecentVersionLinks } from './b2c-version-links'
import { placeOnceForImport } from './b2c-placement'

/** Store orders placed into tickets/hotels/flights per run (each is ~3 store reads). */
const MAX_PLACEMENTS_PER_RUN = 10

export const SETTING_ENABLED       = 'auto_b2c_import_enabled'
export const SETTING_HOUR          = 'auto_b2c_import_hour'
export const SETTING_MINUTE        = 'auto_b2c_import_minute'
export const SETTING_LAST_RUN_DATE = 'auto_b2c_import_last_run_date'
/** KV log of recent runs, newest first — powers the B2C page's activity feed. */
export const SETTING_RUN_LOG       = 'auto_b2c_import_runs'

/** How many recent runs to retain in the KV log. */
const MAX_RUNS = 25

/** Nightly default: 00:30 in `AUTO_BOOKING_TZ`, i.e. just after midnight. */
const DEFAULT_HOUR = 0
const DEFAULT_MINUTE = 30

export interface B2cImportSettings {
  enabled: boolean
  hour: number
  minute: number
}

export async function getB2cImportSettings(): Promise<B2cImportSettings> {
  const rows = await prisma.systemSetting.findMany({
    where: { key: { in: [SETTING_ENABLED, SETTING_HOUR, SETTING_MINUTE] } },
  })
  const map = Object.fromEntries(rows.map((r) => [r.key, r.value])) as Record<string, string>
  const hour = parseInt(map[SETTING_HOUR] ?? String(DEFAULT_HOUR), 10)
  const minute = parseInt(map[SETTING_MINUTE] ?? String(DEFAULT_MINUTE), 10)
  return {
    // Opt-out rather than opt-in, matching the other automations.
    enabled: map[SETTING_ENABLED] !== 'false',
    hour: Number.isFinite(hour) && hour >= 0 && hour <= 23 ? hour : DEFAULT_HOUR,
    minute: Number.isFinite(minute) && minute >= 0 && minute <= 59 ? minute : DEFAULT_MINUTE,
  }
}

export async function saveB2cImportSettings(s: B2cImportSettings): Promise<void> {
  const pairs: [string, string][] = [
    [SETTING_ENABLED, s.enabled ? 'true' : 'false'],
    [SETTING_HOUR, String(s.hour)],
    [SETTING_MINUTE, String(s.minute)],
  ]
  await Promise.all(
    pairs.map(([key, value]) =>
      prisma.systemSetting.upsert({ where: { key }, update: { value }, create: { key, value } }),
    ),
  )
}

// ─── Run summary ──────────────────────────────────────────────────────────────

export interface B2cImportSummary {
  /** Who/what started the run — shown in the activity feed. */
  trigger?: 'scheduler' | 'cron-http' | 'manual' | 'watch'
  triggeredBy?: string | null
  /** True for a preview: everything is computed, nothing is written. */
  dryRun?: boolean
  mode: 'nightly' | 'backfill'
  bookedFrom: string | null
  upcomingFrom: string
  candidates: number
  created: string[]
  alreadyImported: string[]
  /** Ref exists but belongs to a non-B2C booking — never overwritten. */
  conflicts: { bookingRef: string; reason: string }[]
  skipped: { orderId: number; reason: B2cSkipReason; detail: string }[]
  failed: { orderId: number; error: string }[]
  /**
   * Already-imported bookings whose lead passenger was the store account name
   * ("admin6611") and now carries the real traveller. In a preview these are
   * the renames that *would* happen.
   */
  leadNamesFixed?: { bookingRef: string; from: string; to: string }[]
  /**
   * Already-imported bookings that held the desk's inbox (or no phone) and now
   * carry the guest's own contact. In a preview, the ones that *would* change.
   */
  guestContactsFixed?: { bookingRef: string; changes: string[] }[]
  /** Bookings put on AI calls + sent the call-permission request this run. */
  guestsEngaged?: { bookingRef: string; status: string; approval?: string }[]
  /**
   * Special B2B flight-only bookings (agent-portal flight orders) found this run:
   * auto WhatsApp + AI calls switched off, never engaged. See b2b-flight-only.ts.
   */
  flightOnlyMarked?: string[]
  /**
   * Store orders that are a NEW VERSION of a booking (b2c-order-chain). Never a
   * second booking: filed as a notice on the original, applied by Update Booking.
   * `imported` = the original was never in ops, so the booking was created
   * under the original's ref from this version.
   */
  amendments?: { orderId: number; bookingRef: string; version: number; isOld: boolean; action: 'noticed' | 'imported' | 'duplicate' | 'applied' | 'failed'; newVersion?: number | null }[]
  /** Non-fatal problems, e.g. the traveller lookup was unavailable. */
  warnings?: string[]
  startedAt: string
  finishedAt: string
}

// ─── Import ───────────────────────────────────────────────────────────────────

export interface RunB2cImportOptions {
  /** 'nightly' imports recently-booked orders; 'backfill' sweeps all upcoming. */
  mode?: 'nightly' | 'backfill'
  /**
   * Compute the full result but write NOTHING. Used by the B2C page's preview so
   * staff can see exactly what an import would create before committing to it.
   */
  dryRun?: boolean
  trigger?: 'scheduler' | 'cron-http' | 'manual' | 'watch'
  triggeredBy?: string | null
  /**
   * Drop orders whose ref already exists in ops before any per-order work, with
   * one bulk lookup. Used by the live watch so a quiet tick costs two queries
   * instead of one per upcoming order. Skips the lead-name repair for existing
   * bookings, which the nightly run still does.
   */
  onlyNew?: boolean
  /** Persist the summary to the run log. Off for previews. */
  log?: boolean
  /**
   * 'YYYY-MM-DD' inclusive floor on `booked_date`. Nightly only.
   * Defaults to *yesterday* in the scheduler timezone: the job runs just after
   * midnight, so "today's orders" from a user's point of view are the ones placed
   * on the day that has just ended.
   */
  bookedFrom?: string | null
  /** 'YYYY-MM-DD' travel-date floor. Defaults to today. */
  upcomingFrom?: string
  limit?: number
}

export async function runB2cImport(opts: RunB2cImportOptions = {}): Promise<B2cImportSummary> {
  const startedAt = new Date().toISOString()
  const mode = opts.mode ?? 'nightly'
  const tz = process.env.AUTO_BOOKING_TZ || 'Asia/Colombo'
  const today = dateInTz(new Date(), tz)
  const upcomingFrom = opts.upcomingFrom ?? today
  const bookedFrom = mode === 'nightly' ? (opts.bookedFrom ?? addDays(today, -1)) : null

  const dryRun = opts.dryRun === true

  const summary: B2cImportSummary = {
    trigger: opts.trigger ?? 'manual',
    triggeredBy: opts.triggeredBy ?? null,
    dryRun,
    mode, bookedFrom, upcomingFrom,
    candidates: 0, created: [], alreadyImported: [],
    conflicts: [], skipped: [], failed: [],
    leadNamesFixed: [], guestContactsFixed: [], guestsEngaged: [], flightOnlyMarked: [], amendments: [], warnings: [],
    startedAt, finishedAt: startedAt,
  }

  if (!isB2cConfigured()) {
    summary.failed.push({ orderId: 0, error: 'B2C database is not configured' })
    return finish(summary, opts)
  }

  let headers = await fetchOrderHeaders({ upcomingFrom, bookedFrom, limit: opts.limit })

  // ── Order versions: one booking per chain, filed under the ORIGINAL id ─────
  // A superseded order is never imported fresh; an amendment never becomes a
  // second booking — it is noticed on the original (or, when the original was
  // never imported, imported under the original's ref from this version).
  const chainFacts = await fetchOrderChainFacts(headers.map((h) => Number(h.order_id)))
  const chainRefFor = new Map<number, string>()
  const handled = new Set<number>()
  let automationUser: string | null = null
  const automation = async () => (automationUser ??= await getAutomationUserId())
  const noteOutcome = (r: AmendmentOutcome) => {
    if (!r.bookingRef || r.action === 'no-booking' || r.action === 'not-b2c' || r.action === 'already-applied' || r.action === 'gave-up') return
    const action = r.action === 'applied' || r.action === 'nothing-to-apply' ? 'applied' : r.action === 'failed' ? 'failed' : r.action
    summary.amendments!.push({ orderId: r.orderId, bookingRef: r.bookingRef, version: r.version, isOld: r.isOld, action, newVersion: r.newVersion ?? null })
    if (r.action === 'failed') summary.warnings!.push(`Order ${r.orderId} amends booking ${r.bookingRef} but could not be applied automatically: ${r.error}`)
  }
  if (headers.length > 0) {
    const amendments = headers
      .map((h) => chainFacts.get(Number(h.order_id)))
      .filter((f): f is B2cOrderFact => !!f && f.isAmendment && f.supersededBy === null)
    const originFacts = await fetchOrderChainFacts(amendments.map((f) => f.chainId))
    const keep: typeof headers = []
    for (const h of headers) {
      const f = chainFacts.get(Number(h.order_id))
      if (f?.supersededBy) {
        const present = await prisma.booking.findUnique({ where: { bookingRef: String(h.order_id) }, select: { id: true } })
        // Already in ops: it is the booking, and Update Booking follows its chain.
        if (present) keep.push(h)
        else summary.skipped.push({ orderId: f.id, reason: 'superseded', detail: `Amended into order ${f.supersededBy} — that version is the booking.` })
        continue
      }
      if (!f?.isAmendment) { keep.push(h); continue }

      const chainRef = String(f.chainId)
      const refs = Array.from(new Set([chainRef, f.previousOrderId ? String(f.previousOrderId) : null].filter((r): r is string => !!r)))
      const [original, duplicate] = await Promise.all([
        prisma.booking.findFirst({ where: { bookingRef: { in: refs } }, select: { bookingRef: true }, orderBy: { createdAt: 'asc' } }),
        prisma.booking.findUnique({ where: { bookingRef: String(f.id) }, select: { bookingRef: true } }),
      ])
      const isOld = isLaterDay(originFacts.get(f.chainId)?.checkoutDate ?? null, f.checkoutDate)

      if (original) {
        // File the notice and apply the new version to the original booking.
        handled.add(f.id)
        try {
          noteOutcome(await handleAmendment(f, { originAt: originFacts.get(f.chainId)?.checkoutDate ?? null, dryRun, automationUserId: await automation() }))
        } catch (err) {
          summary.warnings!.push(`${f.id}: amendment not handled: ${err instanceof Error ? err.message : String(err)}`)
        }
        if (duplicate) {
          summary.warnings!.push(`Order ${f.id} amends booking ${original.bookingRef} and has its own booking ${duplicate.bookingRef} — ${duplicate.bookingRef} is the active version; ${original.bookingRef} is shown as replaced.`)
        }
        continue
      }
      if (duplicate) {
        // Imported on its own before versions were understood, original absent: leave it be.
        summary.amendments!.push({ orderId: f.id, bookingRef: duplicate.bookingRef, version: f.version, isOld, action: 'duplicate' })
        continue
      }
      chainRefFor.set(f.id, chainRef)
      summary.amendments!.push({ orderId: f.id, bookingRef: chainRef, version: f.version, isOld, action: 'imported' })
      keep.push(h)
    }
    headers = keep
  }

  if (opts.onlyNew && headers.length > 0) {
    const present = await prisma.booking.findMany({
      where: { bookingRef: { in: headers.map((h) => String(h.order_id)) } },
      select: { bookingRef: true },
    })
    const presentRefs = new Set(present.map((p) => p.bookingRef))
    headers = headers.filter((h) => !presentRefs.has(String(h.order_id)) && !presentRefs.has(chainRefFor.get(Number(h.order_id)) ?? ''))
  }
  summary.candidates = headers.length
  // Amendments of trips already under way — the header read above only sees
  // upcoming travel. Filed and applied the same way; never costs an import.
  // Runs on every check, including the usual "nothing new to import" one.
  async function sweepAmendments() {
    try {
      const recent = await sweepRecentAmendments({ days: 3, dryRun, automationUserId: await automation(), skip: handled })
      recent.forEach(noteOutcome)
    } catch (err) {
      summary.warnings!.push(`Recent-amendment sweep skipped: ${err instanceof Error ? err.message : String(err)}`)
    }
    // Link bookings of the same store chain (old version → active booking).
    // Throttled inside; never throws.
    if (!dryRun) await syncRecentVersionLinks(30)
    // Upcoming B2C bookings not yet checked for "special B2B flight-only"
    // (imported before the check existed): switch their guest automation off.
    // Throttled to every 30 min inside; never throws.
    if (!dryRun) {
      const swept = await sweepB2bFlightOnly({ apply: true })
      if (swept) summary.flightOnlyMarked!.push(...swept.newlyMarked.map((m) => m.bookingRef))
    }
  }

  if (headers.length === 0) {
    await sweepAmendments()
    return finish(summary, opts)
  }

  const orderIds = headers.map((h) => Number(h.order_id))

  // Three bulk reads rather than per-order queries — one round trip each.
  const [products, customers, flightRows, travellers, transportLegs, quoteTrips] = await Promise.all([
    fetchOrderProducts(orderIds),
    fetchOrderCustomers(orderIds),
    fetchFlightBookings(orderIds),
    loadOrderTravellers(orderIds),
    // Transport (category 7) legs. Optional: a failed read costs the transfer
    // rows, never the import.
    fetchOrderTransportLegs(orderIds).catch((err) => {
      summary.warnings!.push(`Transport legs unavailable, imported without them: ${err instanceof Error ? err.message : String(err)}`)
      return []
    }),
    // Travel Quote GPT trips: the quoted dates and leisure days. Never throws.
    fetchQuotationTrips(orderIds),
  ])
  if (travellers.error) {
    summary.warnings!.push(`Traveller names unavailable, used store account names: ${travellers.error}`)
  }

  const productsByOrder = groupBy(products, (p) => Number(p.order_id))
  const transportByOrder = groupBy(transportLegs, (l) => Number(l.order_id))
  const customerByOrder = new Map(customers.map((c) => [Number(c.order_id), c]))
  const flightsByOrder = groupBy(
    flightRows.map((r) => parseFlightBooking(r)),
    (f) => f.orderId,
  )

  const automationUserId = await getAutomationUserId()
  const engageCandidates: { bookingRef: string; guestPhone: string | null; storeStatus: string | null }[] = []

  let placements = 0
  for (const header of headers) {
    const orderId = Number(header.order_id)
    try {
      const result = mapB2cOrder({
        header,
        products: productsByOrder.get(orderId) ?? [],
        customer: customerByOrder.get(orderId),
        flights: flightsByOrder.get(orderId) ?? [],
        travellers: travellers.byOrder.get(orderId),
        transportLegs: transportByOrder.get(orderId) ?? [],
        quoteTrip: quoteTrips.get(orderId) ?? null,
      })

      if (!result.ok) {
        summary.skipped.push({ orderId, reason: result.reason, detail: result.detail })
        continue
      }

      // A booking whose original never reached ops: filed under the original's
      // ref, so ops, Accounts (AHS-{original}) and the customer's thread agree.
      const chainRef = chainRefFor.get(orderId)
      if (chainRef) {
        result.booking.bookingRef = chainRef
        result.booking.isNumber = chainRef
        result.booking.source = { ...result.booking.source, storeOrderId: orderId, chainId: Number(chainRef) }
      }

      // Preview mode: report what *would* happen without writing anything.
      if (dryRun) {
        const existing = await prisma.booking.findUnique({
          where: { bookingRef: result.booking.bookingRef },
          select: { agent: true },
        })
        if (!existing) summary.created.push(result.booking.bookingRef)
        else if (isB2cBooking(existing.agent)) {
          summary.alreadyImported.push(result.booking.bookingRef)
          noteRepair(summary, await repairLead(result.booking, customerByOrder.get(orderId)?.customer_name, false, automationUserId))
          await repairContact(summary, result.booking, false, automationUserId)
          engageCandidates.push(engageCandidate(result.booking))
        }
        else summary.conflicts.push({
          bookingRef: result.booking.bookingRef,
          reason: 'bookingRef already used by a non-B2C booking',
        })
        continue
      }

      // Destination by AI from every line of the order — asked only when the
      // booking is actually being created, never for one already in ops.
      const destination = () => resolveImportDestination({
        mapped: result.booking,
        orderId,
        bookingRef: result.booking.bookingRef,
        arrival: result.booking.arrivalDate,
        departure: result.booking.departureDate,
        products: productsByOrder.get(orderId) ?? [],
        transportLegs: transportByOrder.get(orderId) ?? [],
        flights: flightsByOrder.get(orderId) ?? [],
      })
      const outcome = await persistB2cBooking(result.booking, automationUserId, destination, summary)
      // Tickets, hotels and flights into their own places — once per booking,
      // bounded per run so a backlog cannot stretch a run. Never throws.
      if ((outcome === 'created' || outcome === 'exists') && placements < MAX_PLACEMENTS_PER_RUN) {
        const placed = await placeOnceForImport(result.booking.bookingRef)
        if (placed.done) placements++
        if (placed.message && !placed.done) summary.warnings!.push(placed.message)
      }
      if (outcome === 'created') summary.created.push(result.booking.bookingRef)
      else if (outcome === 'exists') {
        summary.alreadyImported.push(result.booking.bookingRef)
        noteRepair(summary, await repairLead(result.booking, customerByOrder.get(orderId)?.customer_name, true, automationUserId))
        await repairContact(summary, result.booking, true, automationUserId)
      }
      if (outcome === 'created' || outcome === 'exists') {
        engageCandidates.push(engageCandidate(result.booking))
      }
      else {
        summary.conflicts.push({
          bookingRef: result.booking.bookingRef,
          reason: 'bookingRef already used by a non-B2C booking',
        })
      }
    } catch (err) {
      summary.failed.push({ orderId, error: err instanceof Error ? err.message : String(err) })
    }
  }

  await sweepAmendments()

  // Special B2B flight-only bookings (agent-portal flight orders) never get the
  // guest automations: mark them and switch both off BEFORE anything engages.
  // A booking the check could not answer is held back this run (fail closed) —
  // the next run asks again.
  let toEngage = engageCandidates
  try {
    const fo = await markB2bFlightOnly(engageCandidates.map((c) => c.bookingRef), { apply: !dryRun })
    const hold = new Set([...fo.flightOnly, ...fo.unknown])
    toEngage = engageCandidates.filter((c) => !hold.has(c.bookingRef.trim().toUpperCase()))
    summary.flightOnlyMarked!.push(...fo.newlyMarked.map((m) => m.bookingRef))
    if (fo.error) summary.warnings!.push(`B2B flight-only check: ${fo.error}`)
  } catch (err) {
    toEngage = []
    summary.warnings!.push(`B2B flight-only check failed, AI call registration held back: ${err instanceof Error ? err.message : String(err)}`)
  }

  // After every order is in place, so a failure here can never cost an import.
  try {
    const engaged = await engageB2cGuests(toEngage, { apply: !dryRun, actor: 'auto (B2C import)' })
    for (const r of engaged) {
      if (r.status !== 'skipped') summary.guestsEngaged!.push({ bookingRef: r.bookingRef, status: r.status, approval: r.approval })
      else if (r.reason?.startsWith('failed')) summary.warnings!.push(`${r.bookingRef}: AI call registration ${r.reason}`)
    }
  } catch (err) {
    summary.warnings!.push(`AI call registration skipped: ${err instanceof Error ? err.message : String(err)}`)
  }

  return finish(summary, opts)
}

function engageCandidate(mapped: MappedB2cBooking) {
  const status = mapped.source.checkoutStatus
  return {
    bookingRef: mapped.bookingRef,
    guestPhone: mapped.guestContact.phone,
    storeStatus: typeof status === 'string' ? status : null,
  }
}

/**
 * Give an already-imported booking the guest's own contact where it still holds
 * the desk's inbox or nothing. Like the lead-name repair, a failure is a warning.
 */
async function repairContact(
  summary: B2cImportSummary,
  mapped: MappedB2cBooking,
  apply: boolean,
  actorId: string,
): Promise<void> {
  try {
    const r = await repairB2cGuestContact({
      bookingRef: mapped.bookingRef,
      email: mapped.guestContact.email,
      phone: mapped.guestContact.phone,
      source: 'b2c-import',
      apply,
      actorId,
    })
    if (r.status !== 'unchanged') {
      summary.guestContactsFixed!.push({
        bookingRef: r.bookingRef,
        changes: r.changes.map((c) => `${c.field}: ${c.from ?? '—'} → ${c.to}`),
      })
    }
  } catch (err) {
    summary.warnings!.push(`${mapped.bookingRef}: guest contact repair failed: ${err instanceof Error ? err.message : String(err)}`)
  }
}

/**
 * Bring an already-imported booking's lead name in line with the store's
 * travellers. A failure here is a warning, never a failed import — the booking
 * itself is already in place.
 */
async function repairLead(
  mapped: MappedB2cBooking,
  accountName: string | null | undefined,
  apply: boolean,
  actorId: string,
): Promise<LeadNameRepair> {
  try {
    return await repairB2cLeadName({
      bookingRef: mapped.bookingRef,
      newName: mapped.leadPassengerName,
      via: String(mapped.source.leadPassengerResolvedVia ?? ''),
      accountName: accountName ?? null,
      apply,
      actorId,
    })
  } catch (err) {
    return {
      bookingRef: mapped.bookingRef,
      status: 'unchanged',
      reason: `lead name repair failed: ${err instanceof Error ? err.message : String(err)}`,
    }
  }
}

function noteRepair(summary: B2cImportSummary, r: LeadNameRepair): void {
  if ((r.status === 'renamed' || r.status === 'would-rename') && r.from && r.to) {
    summary.leadNamesFixed!.push({ bookingRef: r.bookingRef, from: r.from, to: r.to })
  } else if (r.reason?.startsWith('lead name repair failed')) {
    summary.warnings!.push(`${r.bookingRef}: ${r.reason}`)
  }
}

/**
 * Stamp the finish time and, unless this was a preview, append the summary to the
 * run log. Logging is best-effort: a failed log write must never fail an import
 * that already succeeded.
 */
async function finish(
  summary: B2cImportSummary,
  opts: RunB2cImportOptions,
): Promise<B2cImportSummary> {
  summary.finishedAt = new Date().toISOString()
  const shouldLog = opts.log ?? opts.dryRun !== true
  if (shouldLog) await appendRunLog(summary)
  return summary
}

/** Prepend a run to the activity feed. Best-effort: never throws. */
export async function appendRunLog(summary: B2cImportSummary): Promise<void> {
  try {
    const runs = await getRunLog()
    await prisma.systemSetting.upsert({
      where: { key: SETTING_RUN_LOG },
      update: { value: JSON.stringify([summary, ...runs].slice(0, MAX_RUNS)) },
      create: { key: SETTING_RUN_LOG, value: JSON.stringify([summary]) },
    })
  } catch {
    /* activity feed is a convenience, never a correctness requirement */
  }
}

/** Recent import runs, newest first. Never throws — a bad row reads as empty. */
export async function getRunLog(): Promise<B2cImportSummary[]> {
  try {
    const row = await prisma.systemSetting.findUnique({ where: { key: SETTING_RUN_LOG } })
    if (!row?.value) return []
    const parsed = JSON.parse(row.value)
    return Array.isArray(parsed) ? (parsed as B2cImportSummary[]) : []
  } catch {
    return []
  }
}

type PersistOutcome = 'created' | 'exists' | 'conflict'

/**
 * Create the Booking (+ lead passenger, itinerary, P&L) for a mapped order.
 *
 * Idempotent on `bookingRef`. An existing B2C booking with the same ref is left
 * untouched; an existing **B2B** booking is reported as a conflict and never
 * modified — a numeric Aahaas order id must not be able to overwrite an agent
 * booking that happens to share the ref.
 *
 * `agent` is set from `mapped.agent` (always `B2C_AGENT_NAME`), which is what
 * marks the booking's sales channel.
 */
async function persistB2cBooking(
  mapped: MappedB2cBooking,
  createdById: string,
  resolveDestination: () => Promise<ImportDestination>,
  summary: B2cImportSummary,
): Promise<PersistOutcome> {
  const existing = await prisma.booking.findUnique({
    where: { bookingRef: mapped.bookingRef },
    select: { id: true, agent: true },
  })
  if (existing) return isB2cBooking(existing.agent) ? 'exists' : 'conflict'

  const arrival = new Date(`${mapped.arrivalDate}T00:00:00Z`)
  const departure = new Date(`${mapped.departureDate}T00:00:00Z`)

  const destination = await resolveDestination()
  if (!destination.ok && destination.source === 'ai') {
    summary.warnings!.push(`${mapped.bookingRef}: destination left empty — ${destination.note}`)
  }

  try {
    await createB2cBooking(mapped, createdById, arrival, departure, destination)
  } catch (err) {
    // Two runs (watch + nightly, or two server instances) raced on the same
    // order: the unique bookingRef rejected the second insert, so nothing was
    // duplicated. Report it as present rather than as a failure.
    if ((err as { code?: string })?.code === 'P2002') {
      const now = await prisma.booking.findUnique({
        where: { bookingRef: mapped.bookingRef },
        select: { agent: true },
      })
      if (now) return isB2cBooking(now.agent) ? 'exists' : 'conflict'
    }
    throw err
  }

  // Placement and agenda generation read the same plan. Best effort: the
  // booking already carries the country and destination.
  if (destination.outcome) {
    await saveDestination(mapped.bookingRef, destination.outcome).catch((err) =>
      console.error(`[b2c-import] ${mapped.bookingRef}: destination plan not saved:`, err))
  }
  return 'created'
}

// ─── Destination ──────────────────────────────────────────────────────────────

interface ImportDestination {
  ok: boolean
  /** 'ai' normally; 'rules' only when the AI step is switched off. */
  source: 'ai' | 'rules'
  operationCountry: MappedB2cBooking['operationCountry']
  tourDestination: string | null
  /** For the status event: what decided it, or why it is empty. */
  note: string
  outcome: DestinationOutcome | null
}

/**
 * Country + destination for a new B2C booking, decided by the AI from every
 * line of the order (see `b2c-destination-ai.ts`). When the AI fails or its
 * answer does not validate, both are left EMPTY — a visible "Country not set"
 * that someone fixes, rather than a confident wrong country that routes the
 * file to another team. `B2C_DESTINATION_AI_DISABLED=true` switches back to the
 * rule-based mapping.
 */
async function resolveImportDestination(input: {
  mapped: MappedB2cBooking
  orderId: number
  bookingRef: string
  arrival: string
  departure: string
  products: B2cOrderProduct[]
  transportLegs: B2cTransportLeg[]
  flights: ParsedFlightBooking[]
}): Promise<ImportDestination> {
  if (process.env.B2C_DESTINATION_AI_DISABLED === 'true') {
    return {
      ok: true, source: 'rules', outcome: null, note: 'rule-based (AI switched off)',
      operationCountry: input.mapped.operationCountry,
      tourDestination: input.mapped.tourDestination,
    }
  }
  const evidence = buildDestinationEvidence(input)
  const outcome = await resolveDestinationWithAI(evidence, { bookingRef: input.bookingRef })
  if (!outcome.ok) {
    return { ok: false, source: 'ai', outcome, operationCountry: null, tourDestination: null, note: outcome.reason }
  }
  return {
    ok: true,
    source: 'ai',
    outcome,
    operationCountry: outcome.plan.operationCountry,
    tourDestination: outcome.plan.tourDestination,
    note: `AI: ${describePlan(outcome.plan)}`,
  }
}

async function createB2cBooking(
  mapped: MappedB2cBooking,
  createdById: string,
  arrival: Date,
  departure: Date,
  destination: ImportDestination,
): Promise<void> {
  await prisma.$transaction(async (tx) => {
    const booking = await tx.booking.create({
      data: {
        bookingRef: mapped.bookingRef,
        isNumber: mapped.isNumber,
        agent: mapped.agent,
        arrivalDate: arrival,
        departureDate: departure,
        paxAdults: mapped.paxAdults,
        paxChildren: mapped.paxChildren,
        paxInfants: mapped.paxInfants,
        quotedTotal: mapped.quotedTotal,
        currency: mapped.currency,
        operationCountry: destination.operationCountry,
        tourDestination: destination.tourDestination,
        contactEmail: mapped.contactEmail,
        contactPhone: mapped.contactPhone,
        // The store's WhatsApp number is the same contact number.
        contactWhatsapp: mapped.contactPhone,
        contactCountry: mapped.contactCountry,
        createdById,
        passengers: mapped.leadPassengerName
          ? { create: [{ name: mapped.leadPassengerName, type: 'ADULT', isLead: true }] }
          : undefined,
        itineraryItems: {
          create: mapped.itineraryItems.map((i) => ({
            dayNo: i.dayNo,
            date: new Date(`${i.date}T00:00:00Z`),
            title: i.title,
            description: i.description,
          })),
        },
      },
      select: { id: true },
    })

    // P&L is created alongside so Accounts sees the real cost/sell split
    // immediately instead of waiting for a spreadsheet that will never arrive.
    if (mapped.pnlLines.length > 0) {
      await tx.pNL.create({
        data: {
          bookingId: booking.id,
          paxAdults: mapped.paxAdults,
          paxChildren: mapped.paxChildren,
          isPnlData: mapped.source as object,
          lineItems: {
            create: mapped.pnlLines.map((l) => ({
              activity: l.activity,
              category: l.category,
              mmtRate: l.mmtRate,
              sicRate: l.sicRate,
              pvtRatePP: l.pvtRatePP,
              adEntrance: l.adEntrance,
              chEntrance: l.chEntrance,
              otherRate: l.otherRate,
              paymentStatus: l.paymentStatus,
              sortOrder: l.sortOrder,
              notes: l.notes,
            })),
          },
        },
      })
    }

    await tx.statusEvent.create({
      data: {
        bookingId: booking.id,
        toState: 'DRAFT',
        actorId: createdById,
        note: `Imported from Aahaas B2C (order ${mapped.bookingRef}, ${mapped.pnlLines.length} product line(s)). ` +
          (destination.ok ? `Destination — ${destination.note}` : `Destination left empty — ${destination.note}`),
      },
    })
  })
}

// ─── Dedup guard shared by the scheduler and the HTTP route ───────────────────

export async function getLastRunDate(): Promise<string | null> {
  const row = await prisma.systemSetting.findUnique({ where: { key: SETTING_LAST_RUN_DATE } })
  return row?.value ?? null
}

export async function setLastRunDate(date: string): Promise<void> {
  await prisma.systemSetting.upsert({
    where: { key: SETTING_LAST_RUN_DATE },
    update: { value: date },
    create: { key: SETTING_LAST_RUN_DATE, value: date },
  })
}

// ─── Small helpers ────────────────────────────────────────────────────────────

/** Calendar date (YYYY-MM-DD) for `d` as seen in `tz`. */
export function dateInTz(d: Date, tz: string): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit',
  }).format(d)
}

/** Shift a 'YYYY-MM-DD' date by whole days, in UTC so DST cannot skew it. */
export function addDays(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00Z`)
  d.setUTCDate(d.getUTCDate() + days)
  return d.toISOString().slice(0, 10)
}

function groupBy<T>(rows: T[], key: (row: T) => number): Map<number, T[]> {
  const out = new Map<number, T[]>()
  for (const row of rows) {
    const k = key(row)
    const list = out.get(k)
    if (list) list.push(row)
    else out.set(k, [row])
  }
  return out
}
