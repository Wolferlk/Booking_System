/**
 * Amended bookings — the "Amended" filter on All Bookings.
 *
 * No column says "this booking was amended": each kind of amendment is recorded
 * by the path that found it. This module reads those records (system_settings,
 * read-only) and answers which bookings were amended, when and how.
 *
 *   apple    Apple System amended the file and OPS was updated (as_upd_log).
 *            Most rows in that log only bring terms, file handler or CNTL
 *            wording in step, or finish a booking on the day it was created —
 *            those are NOT amendments. Dates, pax, guest name, total, hotels
 *            and itinerary are, and only when the content really differs.
 *   waiting  Apple System amended it; OPS has not applied it (as_upd_pending).
 *   aahaas   A newer store / Travel Quote GPT version of the order
 *            (b2c_version_link, b2c_amendment). Replaced bookings are left out:
 *            the active one stands for the order.
 *   agenda   Changed after Travel Experience confirmed the agenda — the same
 *            records as the Ops Board "Amended" filter (agenda_confirmed).
 *            A cancellation alone is not an amendment.
 *
 * OneDrive / mail document versions (booking_versions) are not used: a file
 * re-read raises the version with nothing changed.
 */
import { prisma } from './prisma'
import {
  UPDATE_LOG_PREFIX, UPDATE_PENDING_PREFIX, dateInTz,
  type PendingUpdate, type UpdateLogEntry, type UpdateRowRecord,
} from './as-update-log'
import { SEAL_KEY_PREFIX, type AgendaSeal } from './agenda-confirm'
import { listVersionLinks, type B2cVersionLink } from './b2c-version-links'
import { B2C_AMENDMENT_PREFIX, type B2cAmendmentNotice } from './b2c-order-chain'
import { isAmendedKind, type AmendedFilter, type AmendedKind, type AmendedReason } from './amended-bookings-shared'

/** What the booking holds now, to tell a real hotel / itinerary change from a re-spelling. */
export interface CurrentContent {
  createdAt: Date
  hotels: { date: string; text: string }[]
  itinerary: { date: string; text: string }[]
}

type Row = { date: string; text: string }

/** "(30s) Hanoi Sail Hotel - Hanoi(4 Star)Jan 29 - Jan 31" → "hanoi sail hotel hanoi" */
const words = (s: string) => s.toLowerCase()
  .replace(/^\s*\(30s\)/, '').replace(/\(\s*\d(\.\d)?\s*star.*$/, '')
  .replace(/[^a-z0-9\u00c0-\u1ef9]+/g, ' ').trim()

/** The guest's own stay, whose name is filled in when it becomes known. */
const OWN_STAY = /booked by (guest|client|agent)|own (arrangement|stay|booking)/i

const sameHotel = (a: string, b: string) => {
  const [x, y] = [words(a), words(b)]
  // A row saved without a hotel name says nothing about a change.
  return x === y || !x || !y || OWN_STAY.test(a) || OWN_STAY.test(b)
    || (x.length >= 5 && y.startsWith(x)) || (y.length >= 5 && x.startsWith(y))
}

/** Same stays, whatever the order and spelling? */
export function sameHotels(a: Row[], b: Row[]): boolean {
  if (a.length !== b.length) return false
  const left = [...b]
  return a.every(r => {
    const i = left.findIndex(o => o.date === r.date && sameHotel(o.text, r.text))
    if (i < 0) return false
    left.splice(i, 1)
    return true
  })
}

/** Words that say how a service is run, not what it is. */
const FILLER = new Set(['private', 'shared', 'transfer', 'transfers', 'basis', 'pvt', 'sic', 'with', 'from', 'and', 'the', 'full', 'half', 'day', 'tour', 'for', 'hotel', 'airport'])

/** Arrival / departure legs are worded differently by every source. */
const AIRPORT_LEG = /arriv|airport|pick ?-?up|depart|drop/i
const FREE_DAY = /leisure|free day/i

const sameService = (a: string, b: string) => {
  const [x, y] = [words(a), words(b)]
  // Older rows were stored with the title cut short.
  if (x === y || (x.length >= 12 && y.startsWith(x)) || (y.length >= 12 && x.startsWith(y))) return true
  if (AIRPORT_LEG.test(a) && AIRPORT_LEG.test(b)) return true
  const pick = (s: string) => {
    const all = Array.from(new Set(s.split(' ').filter(w => w.length > 2)))
    const main = all.filter(w => !FILLER.has(w))
    return main.length ? main : all
  }
  const [p, q] = [pick(x), pick(y)]
  const [small, big] = p.length <= q.length ? [p, q] : [q, p]
  return small.length > 0 && small.filter(w => big.includes(w)).length / small.length >= 0.5
}

/**
 * Same services on the same days? A service with no match on its day, on either
 * side, is a change. Bare place names ("Hanoi") and free days are
 * headings, not services.
 */
export function sameItinerary(a: Row[], b: Row[]): boolean {
  const services = (rows: Row[]) => rows.filter(r => words(r.text).split(' ').length > 3 && !FREE_DAY.test(r.text))
  const covered = (x: Row[], y: Row[]) => services(x).every(r => y.some(o => o.date === r.date && sameService(o.text, r.text)))
  return covered(a, b) && covered(b, a)
}

const day = (v: string | null | undefined) => (v ?? '').slice(0, 10)
const hotelRows = (rows: UpdateRowRecord[] | undefined): Row[] =>
  (rows ?? []).map(r => ({ date: day(r.checkIn), text: r.hotel ?? '' }))
const itineraryRows = (rows: UpdateRowRecord[] | undefined): Row[] =>
  (rows ?? []).map(r => ({ date: day(r.date), text: r.title ?? '' }))

const FACTS: Record<string, string> = {
  arrivalDate: 'arrival date', departureDate: 'departure date',
  paxAdults: 'pax', paxChildren: 'pax', paxInfants: 'pax', leadGuest: 'guest name',
}

/**
 * The newest real Apple System amendment in one booking's update log, or null.
 * `log` oldest first. A change is judged against the next state on record: the
 * "before" of the following update that touched the same section, else today's.
 */
export function appleAmendment(log: UpdateLogEntry[], now: CurrentContent): AmendedReason | null {
  const createdDay = dateInTz(now.createdAt)
  for (let i = log.length - 1; i >= 0; i--) {
    const e = log[i]
    const what = new Set<string>()
    // On the creation day the booking is still being filled in, not amended.
    const afterCreation = dateInTz(new Date(e.at)) > createdDay
    for (const f of e.fields ?? []) {
      const from = (f.from ?? '').trim()
      if (!from || from === (f.to ?? '').trim()) continue
      if (FACTS[f.field]) what.add(FACTS[f.field])
      else if (f.field === 'quotedTotal' && afterCreation
        && Number(from) > 0 && Math.abs(Number(from) - Number(f.to)) >= 1) what.add('total')
    }
    const later = log.slice(i + 1)
    if (afterCreation && e.changed?.includes('accommodations') && e.before?.accommodations?.length) {
      const next = later.find(l => l.before?.accommodations?.length)
      if (!sameHotels(hotelRows(e.before.accommodations), next ? hotelRows(next.before!.accommodations) : now.hotels)) what.add('hotels')
    }
    if (afterCreation && e.changed?.includes('itinerary') && e.before?.itinerary?.length) {
      const next = later.find(l => l.before?.itinerary?.length)
      if (!sameItinerary(itineraryRows(e.before.itinerary), next ? itineraryRows(next.before!.itinerary) : now.itinerary)) what.add('itinerary')
    }
    if (what.size) return { kind: 'apple', at: e.at, what: Array.from(what).join(', ') }
  }
  return null
}

export function agendaAmendment(seal: Partial<AgendaSeal>): AmendedReason | null {
  const list = (Array.isArray(seal.amendments) ? seal.amendments : []).filter(a => a.source !== 'Booking cancelled')
  if (!list.length) return null
  const last = list.reduce((x, a) => ((a.lastAt || a.at) > (x.lastAt || x.at) ? a : x))
  return { kind: 'agenda', at: last.lastAt || last.at, what: last.summary }
}

export function storeAmendment(link: B2cVersionLink): AmendedReason | null {
  if (link.state !== 'active' || !(link.version > 1)) return null
  const live = link.versions.find(v => v.live) ?? link.versions[link.versions.length - 1]
  return { kind: 'aahaas', at: live?.placedAt ?? null, what: `version ${link.version}` }
}

function json<T>(raw: string): T | null {
  try {
    const v = JSON.parse(raw)
    return v && typeof v === 'object' ? (v as T) : null
  } catch { return null }
}

const refKey = (ref: string) => ref.trim().toUpperCase()
const rowsOf = (prefix: string) =>
  prisma.systemSetting.findMany({ where: { key: { startsWith: prefix } }, select: { key: true, value: true } })

async function readAll(): Promise<Map<string, AmendedReason[]>> {
  const [log, pending, seals, links, notices] = await Promise.all([
    rowsOf(UPDATE_LOG_PREFIX), rowsOf(UPDATE_PENDING_PREFIX), rowsOf(SEAL_KEY_PREFIX),
    listVersionLinks(), rowsOf(B2C_AMENDMENT_PREFIX),
  ])
  const out = new Map<string, AmendedReason[]>()
  const add = (ref: string, r: AmendedReason | null) => {
    if (!r) return
    const list = out.get(refKey(ref)) ?? []
    if (!list.some(x => x.kind === r.kind)) out.set(refKey(ref), [...list, r])
  }

  // Apple System — updates applied
  const byRef = new Map<string, UpdateLogEntry[]>()
  for (const r of log) {
    const e = json<UpdateLogEntry>(r.value)
    if (!e?.at || !e.bookingRef) continue
    // Only sections and facts that can make it an amendment.
    if (!e.changed?.some(c => c in FACTS || c === 'quotedTotal' || c === 'accommodations' || c === 'itinerary')) continue
    byRef.set(e.bookingRef, [...(byRef.get(e.bookingRef) ?? []), e])
  }
  const refs = Array.from(byRef.keys())
  for (let i = 0; i < refs.length; i += 1000) {
    const bookings = await prisma.booking.findMany({
      where: { bookingRef: { in: refs.slice(i, i + 1000) } },
      select: {
        bookingRef: true, createdAt: true,
        accommodations: { select: { hotel: true, checkIn: true } },
        itineraryItems: { select: { title: true, date: true } },
      },
    })
    for (const b of bookings) {
      const entries = (byRef.get(b.bookingRef) ?? []).sort((x, y) => x.at.localeCompare(y.at))
      add(b.bookingRef, appleAmendment(entries, {
        createdAt: b.createdAt,
        hotels: b.accommodations.map(a => ({ date: a.checkIn.toISOString().slice(0, 10), text: a.hotel })),
        itinerary: b.itineraryItems.map(a => ({ date: a.date.toISOString().slice(0, 10), text: a.title })),
      }))
    }
  }

  // Apple System — found, not applied yet
  for (const r of pending) {
    const p = json<PendingUpdate>(r.value)
    if (p) add(r.key.slice(UPDATE_PENDING_PREFIX.length), { kind: 'waiting', at: p.at ?? null, what: (p.changed ?? []).join(', ') })
  }

  // Aahaas store / Travel Quote GPT
  const replaced = new Set(links.filter(l => l.state === 'superseded').map(l => refKey(l.ref)))
  for (const l of links) add(l.ref, storeAmendment(l))
  for (const r of notices) {
    const n = json<B2cAmendmentNotice>(r.value)
    if (n?.bookingRef && n.version > 1 && !replaced.has(refKey(String(n.bookingRef)))) {
      add(String(n.bookingRef), { kind: 'aahaas', at: n.amendedAt ?? n.detectedAt, what: `version ${n.version}` })
    }
  }

  // Changed after the agenda was confirmed
  for (const r of seals) {
    const s = json<AgendaSeal>(r.value)
    if (s) add(r.key.slice(SEAL_KEY_PREFIX.length), agendaAmendment(s))
  }
  return out
}

/** Paging and the exports ask again within seconds; the log behind it is a few MB. */
const KEEP_MS = 60_000
let cache: { at: number; work: Promise<Map<string, AmendedReason[]>> } | null = null

/**
 * Amended bookings by upper-cased ref, for one filter choice. Throws when the
 * records cannot be read, so the filter never lists everything (or nothing) by mistake.
 */
export async function amendedBookings(filter: AmendedFilter): Promise<Map<string, AmendedReason[]>> {
  if (!cache || Date.now() - cache.at > KEEP_MS) {
    const work = readAll()
    const mine = { at: Date.now(), work }
    cache = mine
    work.catch(() => { if (cache === mine) cache = null })
  }
  const all = await cache.work
  if (!isAmendedKind(filter)) return all
  return new Map(Array.from(all).filter(([, list]) => list.some(r => r.kind === (filter as AmendedKind))))
}
