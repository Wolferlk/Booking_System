/**
 * Own-arrangement hotels of an Aahaas B2C booking, kept in step with its
 * Travel Quote GPT quotation.
 *
 * Placement used to be create-only: an own stay was added when its check-in
 * night had no hotel row, and never looked at again. So an amendment on
 * Travel Quote GPT that renamed the own hotel (AH518119: "Liberty Hotel Saigon
 * Greenview" v8 → "…Parkview" v9 = order 16947), or switched the stay to a
 * hotel the company books, never reached OPS (QA, 22 Dec 2026).
 *
 * Which OPS rows are ours: `ownArrangement` AND a hotel name that appears as an
 * own stay in some saved version of the quotation. A row a person typed, or
 * renamed, carries another name and is never touched.
 *
 * Company-booked rows are touched only when the switch made them stale
 * (AH520110 / 17017 → 17018, QA 22 Dec: Hanoi own → Sunrise, Da Nang
 * Hoang Sa company → own): the row's name was a company hotel on some version
 * of the quotation, is no company hotel on the confirmed version, AND is no
 * hotel line on the live store order. Such a row becomes the own stay when
 * the quotation now has that same hotel as the customer's own arrangement on
 * that night, else it is removed. New company hotels come from the store
 * order (placement), never from here.
 *
 * Changes and removals only follow the version confirmed (or paid) as the
 * booking's live order — never a later unconfirmed draft. Adding a missing
 * stay keeps the old rule (fallback: latest version; never onto a night that
 * already has any hotel).
 *
 * `planOwnStaySync` is pure; `applyOwnStayPlan` writes.
 */
import { prisma } from '@/lib/prisma'
import type { B2cQuoteOwnStay, B2cQuoteTrip } from '@/lib/b2c-db'
import { logBookingEvent, type LogChange } from '@/lib/booking-logs'
import { noteAmendment } from '@/lib/agenda-amendment-alert'
import { cityFromAddress } from '@/lib/b2c-hotel-place'

export interface OpsHotelRow {
  id: string
  hotel: string
  city: string
  checkIn: Date
  checkOut: Date
  nights: number
  address: string | null
  ownArrangement: boolean
}

export interface OwnStayRowView { id: string; hotel: string; city: string; checkIn: string; nights: number; address: string | null }

export type OwnStayAction =
  | { kind: 'create'; stay: B2cQuoteOwnStay }
  /** `toOwn`: the row is company-arranged today and becomes the customer's own stay. */
  | { kind: 'update'; row: OwnStayRowView; stay: B2cQuoteOwnStay; changes: LogChange[]; toOwn?: boolean }
  /** `company`: a company-arranged row the amendment left stale. */
  | { kind: 'remove'; row: OwnStayRowView; company?: boolean }

export interface OwnStayPlan {
  orderId: number
  quotationRef: string | null
  version: number | null
  /** The version is the one confirmed / paid as this order (changes + removals allowed). */
  fromOrder: boolean
  locked: boolean
  actions: OwnStayAction[]
  /** Why something was left alone — shown to the desk. */
  notes: string[]
}

const norm = (v: string | null | undefined) => (v ?? '').toLowerCase().replace(/[^a-z0-9]+/g, '')
const ymd = (d: Date) => d.toISOString().slice(0, 10)
const clean = (v: string | null | undefined) => (v ?? '').replace(/\s+/g, ' ').trim()

export function addDaysYmd(d: string, n: number): string {
  const t = new Date(`${d}T00:00:00Z`)
  t.setUTCDate(t.getUTCDate() + n)
  return t.toISOString().slice(0, 10)
}

function view(r: OpsHotelRow): OwnStayRowView {
  return { id: r.id, hotel: r.hotel, city: r.city, checkIn: ymd(r.checkIn), nights: r.nights, address: r.address }
}

function diff(row: OpsHotelRow, s: B2cQuoteOwnStay): LogChange[] {
  const out: LogChange[] = []
  const name = s.name.slice(0, 191)
  // "Park View" typed here and "Parkview" on the quotation are one hotel: keep the row's spelling.
  if (norm(row.hotel) !== norm(name)) out.push({ field: 'Hotel', from: row.hotel, to: name })
  if (ymd(row.checkIn) !== s.checkIn) out.push({ field: 'Check-in', from: ymd(row.checkIn), to: s.checkIn })
  if (row.nights !== s.nights || ymd(row.checkOut) !== addDaysYmd(s.checkIn, s.nights)) {
    out.push({ field: 'Nights', from: String(row.nights), to: String(s.nights) })
  }
  if (s.address && clean(row.address) !== clean(s.address)) out.push({ field: 'Address', from: row.address, to: s.address })
  if (s.city && clean(row.city) !== clean(s.city.slice(0, 191))) out.push({ field: 'City', from: row.city || null, to: s.city })
  return out
}

/** What it takes to make the booking's own-arrangement rows match the quotation. Pure. */
export function planOwnStaySync(input: {
  orderId: number
  rows: OpsHotelRow[]
  trip: B2cQuoteTrip | null
  locked: boolean
  /** Hotel names on the live store order — a company row still booked there is never touched. */
  storeHotelNames?: string[]
}): OwnStayPlan {
  const { orderId, rows, trip, locked } = input
  const plan: OwnStayPlan = {
    orderId,
    quotationRef: trip?.quotationRef ?? null,
    version: trip?.ownStaysVersion ?? null,
    fromOrder: !!trip?.ownStaysFromOrder,
    locked,
    actions: [],
    notes: [],
  }
  if (!trip) return plan

  const ownEver = new Set(trip.ownStayNamesEver.map(norm).filter(Boolean))
  const companyEver = new Set((trip.companyStayNamesEver ?? []).map(norm).filter(Boolean))
  const companyNow = new Set((trip.companyStays ?? []).map((c) => norm(c.name)))
  const onStore = new Set((input.storeHotelNames ?? []).map(norm).filter(Boolean))
  // A company row the amendment left behind: the quotation once booked it, the
  // confirmed version and the live store order no longer do.
  const staleCompany = (r: OpsHotelRow) => {
    const n = norm(r.hotel)
    return !r.ownArrangement && !!n && companyEver.has(n) && !companyNow.has(n) && !onStore.has(n)
  }

  const ours = rows.filter((r) => r.ownArrangement && ownEver.has(norm(r.hotel)))
  const used = new Set<string>()
  const removed = new Set<string>()
  // Final check-in night of every row once the plan is applied.
  const nightOf = new Map(rows.map((r) => [r.id, ymd(r.checkIn)] as const))
  const pendingCreates: B2cQuoteOwnStay[] = []
  const blocked = (what: string) =>
    plan.notes.push(`${what}, but no quotation version is confirmed as order ${orderId} yet — left as it is.`)

  const stays = [...trip.ownStays].sort((a, b) => a.checkIn.localeCompare(b.checkIn))
  for (const s of stays) {
    const free = ours.filter((r) => !used.has(r.id))
    const match =
      free.find((r) => ymd(r.checkIn) === s.checkIn) ??
      free.find((r) => norm(r.hotel) === norm(s.name)) ??
      null
    if (match) {
      used.add(match.id)
      const changes = diff(match, s)
      if (!changes.length) continue
      if (!plan.fromOrder) { blocked(`${match.hotel} (${ymd(match.checkIn)}) differs from the quotation`); continue }
      plan.actions.push({ kind: 'update', row: view(match), stay: s, changes })
      nightOf.set(match.id, s.checkIn)
      continue
    }

    // Switched from a company hotel to the customer's own on this night.
    const company = rows.find((r) => !r.ownArrangement && !used.has(r.id) && ymd(r.checkIn) === s.checkIn)
    if (company && norm(company.hotel) === norm(s.name) && onStore.has(norm(company.hotel))) {
      used.add(company.id)
      plan.notes.push(`${s.name} (${s.checkIn}) is the customer's own arrangement on the quotation, but it is still a hotel line on store order ${orderId} — left as company arranged.`)
      continue
    }
    if (company && (norm(company.hotel) === norm(s.name) || staleCompany(company))) {
      used.add(company.id)
      if (!plan.fromOrder) { blocked(`${company.hotel} (${s.checkIn}) is now the customer's own arrangement on the quotation`); continue }
      if (norm(company.hotel) === norm(s.name)) {
        plan.actions.push({
          kind: 'update', row: view(company), stay: s, toOwn: true,
          // Same hotel: keep the street address the store gave it (the quotation's own
          // stay often only says "Da Nang" — AH520110 Hoang Sa).
          changes: [
            { field: 'Arranged by', from: 'Company', to: 'Own arrangement' },
            ...diff(company, s).filter((c) => !(c.field === 'Address' && clean(company.address)) && !(c.field === 'City' && clean(company.city))),
          ],
        })
        nightOf.set(company.id, s.checkIn)
      } else {
        plan.actions.push({ kind: 'remove', row: view(company), company: true })
        removed.add(company.id)
        nightOf.delete(company.id)
        pendingCreates.push(s)
      }
      continue
    }
    pendingCreates.push(s)
  }

  // Ours, but no longer an own stay in the confirmed version: renamed beyond
  // recognition, moved, removed, or switched to a hotel the company books.
  for (const r of ours) {
    if (used.has(r.id)) continue
    if (!plan.fromOrder) { blocked(`${r.hotel} (${ymd(r.checkIn)}) is no longer an own arrangement on the quotation`); continue }
    plan.actions.push({ kind: 'remove', row: view(r) })
    removed.add(r.id)
    nightOf.delete(r.id)
  }

  // Company hotels the amendment replaced (the new one comes from the store order).
  for (const r of rows) {
    if (used.has(r.id) || removed.has(r.id) || !staleCompany(r)) continue
    if (!plan.fromOrder) { blocked(`${r.hotel} (${ymd(r.checkIn)}) is no longer booked on the quotation`); continue }
    plan.actions.push({ kind: 'remove', row: view(r), company: true })
    removed.add(r.id)
    nightOf.delete(r.id)
  }

  for (const s of pendingCreates) {
    const taken = Array.from(nightOf.entries()).find(([id, night]) => night === s.checkIn && !removed.has(id))
    if (taken) {
      const row = rows.find((r) => r.id === taken[0])
      plan.notes.push(`Own arrangement ${s.name} (${s.checkIn}) not added: that night already has ${row?.hotel || 'a hotel'} on OPS.`)
      continue
    }
    plan.actions.push({ kind: 'create', stay: s })
    nightOf.set(`new:${s.checkIn}`, s.checkIn)
  }

  return plan
}

export function describeOwnStayAction(a: OwnStayAction): string {
  if (a.kind === 'create') return `Add own arrangement ${a.stay.name} · ${a.stay.checkIn} · ${a.stay.nights}N`
  if (a.kind === 'remove' && a.company) return `Remove company hotel ${a.row.hotel} · ${a.row.checkIn} · ${a.row.nights}N (no longer booked on the quotation or the store order)`
  if (a.kind === 'remove') return `Remove own arrangement ${a.row.hotel} · ${a.row.checkIn} · ${a.row.nights}N (no longer the customer's own stay on the quotation)`
  if (a.toOwn) return `Mark ${a.row.hotel} · ${a.row.checkIn} as the customer's own arrangement (was company arranged)`
  return `Update own arrangement ${a.row.hotel}: ${a.changes.map((c) => `${c.field} ${c.from ?? '—'} → ${c.to ?? '—'}`).join(', ')}`
}

export interface OwnStayApplyResult { created: number; updated: number; removed: number; skipped: number }

/**
 * Write the plan. Every update / delete is guarded on the row still being the
 * one planned (same id, still own-arrangement, same name), so a person's edit
 * in between wins. Never throws for one row — that row is counted as skipped.
 */
export async function applyOwnStayPlan(
  booking: { id: string; bookingRef: string },
  plan: OwnStayPlan,
  opts: { actor?: { id?: string | null; name?: string | null } | null; source: string; noteAmendment: boolean },
): Promise<OwnStayApplyResult> {
  const res: OwnStayApplyResult = { created: 0, updated: 0, removed: 0, skipped: 0 }
  if (plan.locked || plan.actions.length === 0) return res
  const done: OwnStayAction[] = []

  for (const a of plan.actions) {
    try {
      if (a.kind === 'create') {
        await prisma.accommodation.create({
          data: {
            bookingId: booking.id,
            hotel: a.stay.name.slice(0, 191),
            city: (a.stay.city ?? cityFromAddress(a.stay.address) ?? '').slice(0, 191),
            checkIn: new Date(`${a.stay.checkIn}T00:00:00Z`),
            checkOut: new Date(`${addDaysYmd(a.stay.checkIn, a.stay.nights)}T00:00:00Z`),
            nights: a.stay.nights,
            address: a.stay.address,
            ownArrangement: true,
          },
        })
        res.created++
      } else if (a.kind === 'update') {
        const s = a.stay
        const r = await prisma.accommodation.updateMany({
          where: { id: a.row.id, bookingId: booking.id, ownArrangement: !a.toOwn, hotel: a.row.hotel },
          data: {
            ...(a.toOwn ? { ownArrangement: true, roomType: null, mealType: null } : {}),
            // Same hotel by name ("Park View" vs "Parkview"): keep the row's spelling.
            ...(a.changes.some((c) => c.field === 'Hotel') ? { hotel: s.name.slice(0, 191) } : {}),
            ...(s.city && a.changes.some((c) => c.field === 'City') ? { city: s.city.slice(0, 191) } : {}),
            checkIn: new Date(`${s.checkIn}T00:00:00Z`),
            checkOut: new Date(`${addDaysYmd(s.checkIn, s.nights)}T00:00:00Z`),
            nights: s.nights,
            ...(s.address && a.changes.some((c) => c.field === 'Address') ? { address: s.address } : {}),
          },
        })
        if (r.count !== 1) { res.skipped++; continue }
        res.updated++
      } else {
        const r = await prisma.accommodation.deleteMany({
          where: { id: a.row.id, bookingId: booking.id, ownArrangement: !a.company, hotel: a.row.hotel },
        })
        if (r.count !== 1) { res.skipped++; continue }
        res.removed++
      }
      done.push(a)
    } catch (err) {
      console.warn('[b2c-own-stays] row skipped:', err instanceof Error ? err.message : err)
      res.skipped++
    }
  }
  if (!done.length) return res

  const from = `Travel Quote GPT ${plan.quotationRef ?? ''}${plan.version != null ? ` v${plan.version}` : ''}`.trim()
  for (const a of done) {
    const changes: LogChange[] =
      a.kind === 'update' ? a.changes
        : a.kind === 'create' ? [{ field: 'Hotel', from: null, to: a.stay.name }, { field: 'Check-in', from: null, to: a.stay.checkIn }, { field: 'Nights', from: null, to: String(a.stay.nights) }]
          : [{ field: 'Hotel', from: a.row.hotel, to: null }, { field: 'Check-in', from: a.row.checkIn, to: null }]
    await logBookingEvent({
      bookingRef: booking.bookingRef,
      section: 'accommodation',
      action: `own_stay_${a.kind}`,
      summary: `${describeOwnStayAction(a)} — from ${from}`,
      changes,
      status: 'ok',
      actor: opts.actor ?? null,
      source: opts.actor?.id ? 'user' : opts.source,
    }).catch(() => { /* the log is informational */ })
  }

  // A hotel moved under a confirmed agenda / inside D-7 — same alert as any
  // other amendment. Not at first import (nothing was confirmed yet).
  if (opts.noteAmendment) {
    await noteAmendment(booking.bookingRef, {
      source: 'Travel Quote GPT amendment',
      summary: `Own-arrangement hotels from ${from}: ${[
        res.updated && `${res.updated} updated`, res.created && `${res.created} added`, res.removed && `${res.removed} removed`,
      ].filter(Boolean).join(', ')}`,
      changes: done.flatMap((a) => (a.kind === 'update' ? a.changes
        : a.kind === 'create' ? [{ field: 'Own hotel', from: null, to: `${a.stay.name} (${a.stay.checkIn})` }]
          : [{ field: 'Own hotel', from: `${a.row.hotel} (${a.row.checkIn})`, to: null }])),
      by: opts.actor ?? { name: opts.source },
    })
  }
  return res
}
