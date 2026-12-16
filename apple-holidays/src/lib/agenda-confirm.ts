/**
 * Agenda Confirmed — the Travel Experience "slide to confirm" seal.
 *
 * Once a TE user slides the seal on the Movement Chart, the chart is theirs:
 * no automation may change a movement again — not the late-flight time fill,
 * the MC Excel feed, the VN Excel auto-update, VN Driver Sync, the hotel meal
 * plan sync, leisure marks, a mail rebuild, OPS AI or a version restore. Each
 * of those asks `agendaSealFor()` first and, when sealed, records what it held
 * back (`noteHeld`) instead of writing. The only way to change the chart is
 * to slide the seal back (release), edit, and confirm again.
 *
 * Driver / vendor / guide allocation is NOT agenda content and stays open —
 * the ground team keeps allocating on a confirmed chart.
 *
 * Storage: one `system_settings` row per booking, key `agenda_confirmed:<REF>`
 * (JSON below). No schema change. A released seal keeps its row (sealed=false)
 * so the history survives.
 */
import { createHash } from 'crypto'
import { prisma } from '@/lib/prisma'
import { logBookingEvent } from '@/lib/booking-logs'
import { resolveIsLeisure } from '@/lib/leisure-day'

export const SEAL_KEY_PREFIX = 'agenda_confirmed:'
const keyOf = (ref: string) => `${SEAL_KEY_PREFIX}${ref.trim().toUpperCase()}`

/** Roles allowed to slide the seal on or off. */
export const SEAL_ROLES = ['TE_USER', 'GT_TE_USER', 'SUPER_ADMIN', 'ULTRA_SUPER_ADMIN'] as const
export function canSealAgenda(role: string | null | undefined): boolean {
  return (SEAL_ROLES as readonly string[]).includes(String(role ?? ''))
}

export interface SealActor { id: string | null; name: string | null; role?: string | null }

export interface HeldChange {
  /** Which automation was stopped, e.g. 'Flight time fill'. */
  source: string
  summary: string
  at: string
  lastAt: string
  times: number
}

export interface SealHistory { action: 'confirmed' | 'released'; by: SealActor; at: string; note?: string | null }

/** A booking change made after the agenda was confirmed — see agenda-amendment-alert.ts. */
export interface AgendaAmendment {
  id: string
  source: string
  summary: string
  changes?: { field: string; from: string | null; to: string | null }[]
  /** Who changed the booking, when a person did. */
  by: string | null
  byId?: string | null
  at: string
  lastAt: string
  times: number
  emailedTo?: string[]
  emailedAt?: string | null
  emailError?: string | null
  reviewedBy?: SealActor | null
  reviewedAt?: string | null
  reviewNote?: string | null
  /**
   * Step 1 of the follow-up: someone in the team has seen it. The popup, side
   * notifications and poster stop; the alert turns into the update step until
   * it is closed (reviewedAt) or the agenda is confirmed again.
   */
  ackedBy?: SealActor | null
  ackedAt?: string | null
  ackNote?: string | null
  /** Team mail (Settings → Alert Auto Mail → "Amended after agenda confirm"). */
  teamMailedTo?: string[]
  teamMailedAt?: string | null
  teamMailNote?: string | null
}

export interface AgendaSeal {
  sealed: boolean
  by: SealActor | null
  at: string | null
  note: string | null
  /** Content fingerprint of the chart at the moment it was confirmed. */
  fingerprint: string | null
  itemCount: number
  held: HeldChange[]
  history: SealHistory[]
  /** Booking changes since it was confirmed (open = not reviewed yet). */
  amendments?: AgendaAmendment[]
}

const EMPTY: AgendaSeal = { sealed: false, by: null, at: null, note: null, fingerprint: null, itemCount: 0, held: [], history: [] }

function parse(raw: string | null | undefined): AgendaSeal {
  if (!raw) return { ...EMPTY }
  try {
    const v = JSON.parse(raw) as Partial<AgendaSeal>
    return {
      ...EMPTY, ...v,
      held: Array.isArray(v.held) ? v.held : [],
      history: Array.isArray(v.history) ? v.history : [],
      amendments: Array.isArray(v.amendments) ? v.amendments : [],
    }
  } catch { return { ...EMPTY } }
}

/** Write the whole seal row (used by the amendment alerts). */
export async function saveAgendaSeal(ref: string, seal: AgendaSeal): Promise<void> {
  return save(ref, seal)
}

async function save(ref: string, seal: AgendaSeal): Promise<void> {
  const key = keyOf(ref)
  const value = JSON.stringify(seal)
  await prisma.systemSetting.upsert({ where: { key }, create: { key, value }, update: { value } })
}

export async function readAgendaSeal(ref: string): Promise<AgendaSeal> {
  const row = await prisma.systemSetting.findUnique({ where: { key: keyOf(ref) } })
  return parse(row?.value)
}

/**
 * The seal on a booking, or null when the chart is open. Never throws: an
 * unreadable seal must not take an automation down — it then behaves as open,
 * exactly as before this feature existed.
 */
export async function agendaSealFor(ref: string | null | undefined): Promise<AgendaSeal | null> {
  if (!ref) return null
  try {
    const s = await readAgendaSeal(ref)
    return s.sealed ? s : null
  } catch (err) {
    console.warn('[agenda-confirm] reading seal failed (treated as open):', err instanceof Error ? err.message : err)
    return null
  }
}

export async function agendaSealForBookingId(bookingId: string | null | undefined): Promise<AgendaSeal | null> {
  if (!bookingId) return null
  const b = await prisma.booking.findUnique({ where: { id: bookingId }, select: { bookingRef: true } }).catch(() => null)
  return agendaSealFor(b?.bookingRef)
}

/** Refs (upper-cased) among `refs` whose chart is sealed — one query for sweeps and bulk tools. */
export async function sealedRefSet(refs: string[]): Promise<Set<string>> {
  const keys = Array.from(new Set(refs.filter(Boolean).map(keyOf)))
  if (!keys.length) return new Set()
  try {
    const rows = await prisma.systemSetting.findMany({ where: { key: { in: keys } }, select: { key: true, value: true } })
    return new Set(rows.filter(r => parse(r.value).sealed).map(r => r.key.slice(SEAL_KEY_PREFIX.length)))
  } catch {
    return new Set()
  }
}

/**
 * Every ref (upper-cased) whose chart is sealed right now — the All Bookings
 * "Agenda confirmed" filter. One read of the seal rows only (one row per
 * booking a TE user ever slid). Throws, so a filter never silently lists
 * everything when the read failed.
 */
export async function allSealedRefs(): Promise<string[]> {
  const rows = await prisma.systemSetting.findMany({
    where: { key: { startsWith: SEAL_KEY_PREFIX } },
    select: { key: true, value: true },
  })
  return rows.filter(r => parse(r.value).sealed).map(r => r.key.slice(SEAL_KEY_PREFIX.length))
}

/**
 * Full seals (sealed or released) for many refs in one query, keyed by the
 * upper-cased ref. Refs with no row are absent. Never throws.
 */
export async function readAgendaSeals(refs: string[]): Promise<Map<string, AgendaSeal>> {
  const keys = Array.from(new Set(refs.filter(Boolean).map(keyOf)))
  const out = new Map<string, AgendaSeal>()
  if (!keys.length) return out
  try {
    const rows = await prisma.systemSetting.findMany({ where: { key: { in: keys } }, select: { key: true, value: true } })
    for (const r of rows) out.set(r.key.slice(SEAL_KEY_PREFIX.length), parse(r.value))
  } catch { /* treated as "no seals" — the caller then holds, never sends */ }
  return out
}

export function sealMessage(seal: AgendaSeal, ref?: string): string {
  const who = seal.by?.name || 'Travel Experience'
  return `${ref ? `${ref}: ` : ''}this agenda was confirmed by ${who}${seal.at ? ` on ${seal.at.slice(0, 10)}` : ''} and is locked. Slide the seal back on the Movement Chart to edit it.`
}

/**
 * Record a change an automation held back because the chart is sealed. The
 * same change seen again is counted at most once every 6 hours, so a
 * 30-second sweep doesn't rewrite the settings row on every tick.
 */
export async function noteHeld(ref: string, source: string, summary: string): Promise<void> {
  try {
    const seal = await readAgendaSeal(ref)
    if (!seal.sealed) return
    const now = new Date().toISOString()
    const clipped = summary.slice(0, 240)
    const same = seal.held.find(h => h.source === source && h.summary === clipped)
    if (same) {
      if (Date.now() - Date.parse(same.lastAt) < 6 * 3_600_000) return
      same.lastAt = now
      same.times += 1
    } else {
      seal.held.unshift({ source, summary: clipped, at: now, lastAt: now, times: 1 })
      seal.held = seal.held.slice(0, 30)
      await logBookingEvent({
        bookingRef: ref, section: 'agenda', action: 'seal_held', source: 'system', status: 'skipped',
        summary: `${source} held back — agenda is confirmed`, reason: clipped,
      })
    }
    await save(ref, seal)
  } catch (err) {
    console.warn('[agenda-confirm] noteHeld failed (non-fatal):', err instanceof Error ? err.message : err)
  }
}

// ── Fingerprint ──────────────────────────────────────────────────────────────
// What "the agenda" means for the seal: every movement's content, in order.
// Assignments are deliberately left out — allocation stays open on a sealed chart.

export interface FingerprintItem {
  date: Date | string | null | undefined
  location?: string | null
  fromPoint?: string | null
  toPoint?: string | null
  details?: string | null
  mealPlan?: string | null
  meetingTime?: string | null
  timeFrom?: string | null
  timeTo?: string | null
  serviceType?: string | null
  isLeisure?: boolean | null
  isHotelOnly?: boolean | null
}

const ymd = (d: Date | string | null | undefined): string => {
  if (!d) return ''
  const t = d instanceof Date ? d : new Date(d)
  return Number.isNaN(t.getTime()) ? String(d) : t.toISOString().slice(0, 10)
}
const txt = (v: unknown) => String(v ?? '').replace(/\r\n?/g, '\n').trim()

/** Rows in the order given (callers pass chart order). */
export function agendaFingerprint(items: FingerprintItem[]): string {
  const rows = items
    .map((i, idx) => ({ i, idx, d: ymd(i.date) }))
    .sort((a, b) => (a.d < b.d ? -1 : a.d > b.d ? 1 : a.idx - b.idx))
    .map(({ i, d }) => [
      d, txt(i.location), txt(i.fromPoint), txt(i.toPoint), txt(i.details), txt(i.mealPlan),
      txt(i.meetingTime), txt(i.timeFrom), txt(i.timeTo), txt(i.serviceType || 'OWN_ARRANGEMENT'),
      // Undecided (null) rows count as what the chart shows: the text verdict.
      resolveIsLeisure({ ...i, serviceType: i.serviceType || 'OWN_ARRANGEMENT' }) ? 'L' : '',
      i.isHotelOnly === true ? 'H' : '',
    ].join('␟'))
  return createHash('sha256').update(rows.join('␞')).digest('hex').slice(0, 32)
}

export async function chartFingerprint(ref: string): Promise<{ fingerprint: string; count: number } | null> {
  const b = await prisma.booking.findUnique({
    where: { bookingRef: ref },
    select: {
      tourAgenda: {
        select: {
          items: {
            orderBy: [{ date: 'asc' }, { sortOrder: 'asc' }],
            select: {
              date: true, location: true, fromPoint: true, toPoint: true, details: true, mealPlan: true,
              meetingTime: true, timeFrom: true, timeTo: true, serviceType: true, isLeisure: true, isHotelOnly: true,
            },
          },
        },
      },
    },
  })
  if (!b) return null
  const items = b.tourAgenda?.items ?? []
  return { fingerprint: agendaFingerprint(items), count: items.length }
}

// ── Confirm / release ────────────────────────────────────────────────────────

export async function confirmAgenda(ref: string, actor: SealActor, note?: string | null): Promise<AgendaSeal> {
  const fp = await chartFingerprint(ref)
  if (!fp) throw new Error('Booking not found')
  if (fp.count === 0) throw new Error('There is no movement on this chart yet — build the agenda before confirming it')
  const prev = await readAgendaSeal(ref)
  const at = new Date().toISOString()
  const cleanNote = note?.trim().slice(0, 300) || null
  const seal: AgendaSeal = {
    sealed: true, by: actor, at, note: cleanNote,
    fingerprint: fp.fingerprint, itemCount: fp.count,
    held: [],
    history: [{ action: 'confirmed' as const, by: actor, at, note: cleanNote }, ...prev.history].slice(0, 20),
    // Confirming again is the review: any open "amended after confirmation" alert closes.
    amendments: (prev.amendments ?? []).map(a => a.reviewedAt ? a : { ...a, reviewedBy: actor, reviewedAt: at, reviewNote: 'Agenda re-confirmed' }),
  }
  await save(ref, seal)
  await logBookingEvent({
    bookingRef: ref, section: 'agenda', action: 'confirmed', source: 'user',
    actor: { id: actor.id, name: actor.name },
    summary: `Agenda confirmed as correct · ${fp.count} movement${fp.count === 1 ? '' : 's'} locked against automatic changes`,
    reason: cleanNote,
  })
  return seal
}

export async function releaseAgenda(ref: string, actor: SealActor, reason?: string | null): Promise<AgendaSeal> {
  const prev = await readAgendaSeal(ref)
  if (!prev.sealed) return prev
  const at = new Date().toISOString()
  const cleanReason = reason?.trim().slice(0, 300) || null
  const seal: AgendaSeal = {
    ...prev, sealed: false,
    history: [{ action: 'released' as const, by: actor, at, note: cleanReason }, ...prev.history].slice(0, 20),
  }
  await save(ref, seal)
  const heldCount = prev.held.reduce((n, h) => n + h.times, 0)
  await logBookingEvent({
    bookingRef: ref, section: 'agenda', action: 'unconfirmed', source: 'user',
    actor: { id: actor.id, name: actor.name },
    summary: `Agenda unlocked for editing (was confirmed by ${prev.by?.name ?? 'someone'})${heldCount ? ` · ${heldCount} held-back automatic change${heldCount === 1 ? '' : 's'} may now apply` : ''}`,
    reason: cleanReason,
  })
  return seal
}
