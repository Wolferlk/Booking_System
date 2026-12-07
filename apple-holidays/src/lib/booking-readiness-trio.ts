/**
 * Booking readiness trio  (moved from booking-readiness.ts: that name belongs to the QC checklist, computeReadiness) — three yes/no facts every desk asks about a file:
 *
 *   1. Checklist  — is the tour on the VN desk's Excel checklist (Checklist VN 2.1
 *                   mirror, `vn_sheet_checklist_tours`)? Vietnam only; other
 *                   countries have no checklist, so they read `na`.
 *   2. Agenda     — has Travel Experience slid "confirm agenda" (the seal in
 *                   `system_settings` agenda_confirmed:<REF>)? Otherwise: is there
 *                   at least a draft chart, or nothing at all?
 *   3. P&L        — is there a costing sheet: the Accounts system's Detailed P&L
 *                   (pnl_records, matched on IS no. / tour ref) or OPS' own P&L.
 *
 * Read-only. Every source degrades on its own to `unknown` ("we could not ask"),
 * never to a false "missing", and never throws — the three pages that show it
 * must load whether or not the Accounts DB or the sheet mirror is reachable.
 */
import { prisma } from '@/lib/prisma'
import { sealedRefSet, readAgendaSeal, chartFingerprint } from '@/lib/agenda-confirm'
import { fetchDetailedPnlAvailability, normaliseRef } from '@/lib/detailed-pnl'
import { refsInCode } from '@/lib/vn-checklist-sheet/shared'
import type {
  BookingReadiness, ReadinessAgenda, ReadinessChecklist, ReadinessPnl,
} from '@/lib/booking-readiness-shared'

export type { BookingReadiness } from '@/lib/booking-readiness-shared'

export interface ReadinessInput {
  bookingRef: string
  isNumber?: string | null
  operationCountry?: string | null
  flightOnly?: boolean | null
  /** Agenda rows on the chart, when the caller already has them. */
  agendaItems?: number | null
  /** OPS' own P&L record exists (booking.pnl). */
  opsPnl?: boolean | null
}

const PNL_BUDGET_MS = 4_000

function budget<T>(work: Promise<T>, ms: number): Promise<T | null> {
  return new Promise(resolve => {
    const t = setTimeout(() => resolve(null), ms)
    work.then(v => { clearTimeout(t); resolve(v) }, () => { clearTimeout(t); resolve(null) })
  })
}

const upper = (s: string) => s.trim().toUpperCase()

/** Tours on the checklist mirror for these VN refs, keyed by ref. Null = could not read. */
async function checklistFor(refs: string[]): Promise<Map<string, { tourCode: string; lines: number; paid: number; changedAt: string }> | null> {
  const out = new Map<string, { tourCode: string; lines: number; paid: number; changedAt: string }>()
  const vnRefs = Array.from(new Set(refs.flatMap(r => refsInCode(r))))
  if (!vnRefs.length) return out
  try {
    const CHUNK = 200
    for (let i = 0; i < vnRefs.length; i += CHUNK) {
      const slice = vnRefs.slice(i, i + CHUNK)
      const tours = await prisma.vnSheetTour.findMany({
        where: {
          isActive: true,
          OR: [{ primaryRef: { in: slice } }, ...slice.map(r => ({ refKey: { contains: `,${r},` } }))],
        },
        select: { tourCode: true, primaryRef: true, refKey: true, lineCount: true, paidLineCount: true, changedAt: true },
        take: 2_000,
      })
      for (const t of tours) {
        const tourRefs = new Set([...(t.refKey ? t.refKey.split(',').filter(Boolean) : []), ...(t.primaryRef ? [t.primaryRef] : [])])
        for (const r of Array.from(tourRefs)) {
          if (!slice.includes(r) || out.has(r)) continue
          out.set(r, { tourCode: t.tourCode, lines: t.lineCount, paid: t.paidLineCount, changedAt: t.changedAt.toISOString() })
        }
      }
    }
    return out
  } catch (err) {
    console.warn('[readiness] checklist mirror unreadable:', err instanceof Error ? err.message : err)
    return null
  }
}

/** Agenda row counts by booking ref, for callers that did not bring them. */
async function agendaCounts(refs: string[]): Promise<Map<string, number> | null> {
  if (!refs.length) return new Map()
  try {
    const rows = await prisma.booking.findMany({
      where: { bookingRef: { in: refs } },
      select: { bookingRef: true, tourAgenda: { select: { _count: { select: { items: true } } } } },
    })
    return new Map(rows.map(r => [upper(r.bookingRef), r.tourAgenda?._count.items ?? 0]))
  } catch {
    return null
  }
}

/** Seal details (who / when) for the sealed refs only — one query. */
async function sealDetails(refs: string[]): Promise<Map<string, { by: string | null; at: string | null }>> {
  const out = new Map<string, { by: string | null; at: string | null }>()
  if (!refs.length) return out
  try {
    const rows = await prisma.systemSetting.findMany({
      where: { key: { in: refs.map(r => `agenda_confirmed:${r}`) } },
      select: { key: true, value: true },
    })
    for (const r of rows) {
      try {
        const v = JSON.parse(r.value ?? '{}') as { by?: { name?: string | null } | null; at?: string | null }
        out.set(r.key.slice('agenda_confirmed:'.length), { by: v.by?.name ?? null, at: v.at ?? null })
      } catch { /* skip */ }
    }
  } catch { /* names are decoration */ }
  return out
}

/**
 * Readiness for many bookings at once (All Bookings page, Ops Board). Bounded
 * queries over the refs given; the Accounts lookup has a 4 s budget.
 */
export async function loadReadiness(
  inputs: ReadinessInput[],
  opts: { pnlAvailable?: Set<string> | null } = {},
): Promise<Map<string, BookingReadiness>> {
  const result = new Map<string, BookingReadiness>()
  if (!inputs.length) return result

  const refs = inputs.map(i => upper(i.bookingRef))
  const vnInputs = inputs.filter(i => i.operationCountry === 'VIETNAM')
  const needCounts = inputs.filter(i => i.agendaItems === undefined || i.agendaItems === null).map(i => i.bookingRef)

  const [checklist, sealed, counts, pnlSet] = await Promise.all([
    checklistFor(vnInputs.map(i => i.bookingRef)),
    sealedRefSet(refs).catch(() => null),
    agendaCounts(needCounts),
    opts.pnlAvailable !== undefined
      ? Promise.resolve(opts.pnlAvailable)
      : budget(
          fetchDetailedPnlAvailability(inputs.flatMap(i => [i.isNumber, i.bookingRef].filter((v): v is string => !!v))),
          PNL_BUDGET_MS,
        ),
  ])
  const seals = await sealDetails(sealed ? Array.from(sealed) : [])

  for (const i of inputs) {
    const ref = upper(i.bookingRef)

    // ── Checklist ──
    let ck: ReadinessChecklist
    if (i.operationCountry !== 'VIETNAM') ck = { state: 'na' }
    else if (!checklist) ck = { state: 'unknown' }
    else {
      const hit = refsInCode(ref).map(r => checklist.get(r)).find(Boolean)
      ck = hit
        ? { state: 'yes', tourCode: hit.tourCode, lines: hit.lines, paidLines: hit.paid, changedAt: hit.changedAt }
        : { state: 'no' }
    }

    // ── Agenda ──
    let ag: ReadinessAgenda
    const items = i.agendaItems ?? counts?.get(ref) ?? null
    if (i.flightOnly) ag = { state: 'na' }
    else if (sealed?.has(ref)) {
      const s = seals.get(ref)
      ag = { state: 'confirmed', items, by: s?.by ?? null, at: s?.at ?? null }
    } else if (sealed === null && items === null) ag = { state: 'unknown' }
    else if (items && items > 0) ag = { state: 'draft', items }
    else ag = { state: items === null ? 'unknown' : 'none', items }

    // ── P&L ──
    let pn: ReadinessPnl
    const detailed = pnlSet
      ? pnlSet.has(normaliseRef(i.isNumber)) || pnlSet.has(normaliseRef(i.bookingRef))
      : null
    if (detailed) pn = { state: 'yes', source: 'detailed' }
    else if (i.opsPnl) pn = { state: 'yes', source: 'ops' }
    else if (detailed === null) pn = { state: 'unknown' }
    else pn = { state: 'no' }

    result.set(ref, { checklist: ck, agenda: ag, pnl: pn })
  }
  return result
}

/**
 * One booking, with the extra detail the booking page shows: whether the
 * confirmed chart has been edited since (drift) and the checklist's last sync.
 */
export async function loadReadinessForBooking(bookingRef: string): Promise<BookingReadiness | null> {
  const b = await prisma.booking.findFirst({
    where: { bookingRef },
    select: {
      bookingRef: true, isNumber: true, operationCountry: true, flightOnly: true,
      pnl: { select: { id: true } },
      tourAgenda: { select: { _count: { select: { items: true } } } },
    },
  })
  if (!b) return null
  const map = await loadReadiness([{
    bookingRef: b.bookingRef,
    isNumber: b.isNumber,
    operationCountry: b.operationCountry,
    flightOnly: b.flightOnly,
    agendaItems: b.tourAgenda?._count.items ?? 0,
    opsPnl: !!b.pnl,
  }])
  const r = map.get(upper(b.bookingRef))
  if (!r) return null

  if (r.agenda.state === 'confirmed') {
    try {
      const [seal, now] = await Promise.all([readAgendaSeal(b.bookingRef), chartFingerprint(b.bookingRef)])
      r.agenda.note = seal.note
      r.agenda.drifted = !!(seal.fingerprint && now && now.fingerprint !== seal.fingerprint)
      r.agenda.held = seal.held.length
    } catch { /* decoration */ }
  }
  return r
}
