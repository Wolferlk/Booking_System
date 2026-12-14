/**
 * Ticket ↔ movement day.
 *
 * A ticket is for one movement on one day (`Ticket.agendaItemId`). The column
 * has always existed but nothing filled it, so the MC Report could not say
 * which movement a ticket belongs to. This module:
 *
 *   - lists a booking's movements in the shape the day picker shows,
 *   - suggests a movement for each ticket — AI first (reads the movement's
 *     details / from / to against the ticket's name and P&L line), with a
 *     keyword scorer as the fallback when the AI is unavailable,
 *   - places tickets on movements (and carries the placement across an
 *     agenda save, which recreates every movement under a new id — the FK is
 *     ON DELETE SET NULL, so without the carry a save would silently unplace),
 *   - counts, per movement, how many of its tickets have a file uploaded.
 *
 * Nothing here changes a ticket's status, money or files. Only
 * `agendaItemId` is ever written.
 */
import { prisma } from '@/lib/prisma'
import openai, { logAiUsage } from '@/lib/openai'

import {
  keywordMatch,
  type TicketDayMovement, type TicketDaySuggestion, type TicketText, type MovementTicketStat,
} from '@/lib/ticket-days-match'

export type { TicketDayMovement, TicketDaySuggestion, MovementTicketStat, SuggestionSource } from '@/lib/ticket-days-match'
export { keywordMatch } from '@/lib/ticket-days-match'

export const PLACE_ROLES = [
  'GT_USER', 'GT_VN_USER', 'TE_USER', 'GT_TE_USER', 'SUPER_ADMIN', 'ULTRA_SUPER_ADMIN',
] as const

// ─── Movements ─────────────────────────────────────────────────────────────

/** The booking's movements, in chart order, ready for the day picker. */
export async function loadTicketDayMovements(bookingId: string): Promise<TicketDayMovement[]> {
  const items = await prisma.agendaItem.findMany({
    where: { agenda: { bookingId } },
    select: {
      id: true, date: true, location: true, fromPoint: true, toPoint: true, details: true,
      serviceType: true, timeFrom: true, meetingTime: true, isLeisure: true, sortOrder: true,
    },
    orderBy: [{ date: 'asc' }, { sortOrder: 'asc' }],
  })
  const dayOf = new Map<string, number>()
  for (const i of items) {
    const d = i.date.toISOString().slice(0, 10)
    if (!dayOf.has(d)) dayOf.set(d, dayOf.size + 1)
  }
  return items.map(i => {
    const date = i.date.toISOString().slice(0, 10)
    return {
      id: i.id,
      date,
      dayNo: dayOf.get(date) ?? 0,
      location: i.location,
      fromPoint: i.fromPoint ?? null,
      toPoint: i.toPoint ?? null,
      details: i.details ?? null,
      serviceType: i.serviceType,
      time: i.timeFrom || i.meetingTime || null,
      isLeisure: i.isLeisure === true,
    }
  })
}

// ─── AI matcher ────────────────────────────────────────────────────────────

const clip = (s: string | null | undefined, n: number) => {
  const v = (s ?? '').replace(/\s+/g, ' ').trim()
  return v.length > n ? `${v.slice(0, n)}…` : v
}

async function aiMatch(
  tickets: TicketText[],
  movements: TicketDayMovement[],
  bookingRef: string,
): Promise<Map<string, TicketDaySuggestion>> {
  const out = new Map<string, TicketDaySuggestion>()
  if (!process.env.OPENAI_API_KEY?.trim() || !tickets.length || !movements.length) return out

  const mLines = movements.map((m, i) =>
    `M${i + 1} | Day ${m.dayNo} ${m.date}${m.time ? ` ${m.time}` : ''} | ${m.serviceType}${m.isLeisure ? ' (LEISURE)' : ''}`
    + ` | from: ${clip(m.fromPoint, 60) || '-'} | to: ${clip(m.toPoint, 60) || '-'} | at: ${clip(m.location, 40)}`
    + ` | details: ${clip(m.details, 320) || '-'}`)
  const tLines = tickets.map((t, i) =>
    `T${i + 1} | ${clip(t.name, 120)} | category: ${t.category ?? '-'} | P&L line: ${clip(t.activity, 120) || '-'}`
    + `${t.notes ? ` | notes: ${clip(t.notes, 120)}` : ''}`)

  const prompt = `You place attraction / activity tickets on the movement (tour day) where the guests actually use them.
Booking ${bookingRef}. Read each movement's details, from and to, and decide which movement each ticket is used on.

Rules:
- Match the attraction itself: a "cable car" ticket goes to the movement whose details visit that cable car / island / hill, a theme park ticket to the day the park is visited, a cruise ticket to the cruise day, a show ticket to the evening it is seen.
- The ticket name may be abbreviated or in a different language from the movement — match meaning, not exact words.
- Prefer sightseeing / tour movements over airport transfers and hotel check-ins. Never pick a LEISURE movement unless its details name the attraction.
- If nothing mentions the attraction, return null with confidence 0 — do not guess the first day.
- Two tickets for the same attraction usually belong to the same movement.
- confidence: 0.9+ when the movement names the attraction, 0.6–0.8 when it is implied (e.g. "Sentosa tour" for a Skyline Luge ticket), below 0.5 when unsure.
- reason: one short sentence a booking agent understands, quoting the words that matched.

MOVEMENTS:
${mLines.join('\n')}

TICKETS:
${tLines.join('\n')}

Return JSON: {"matches":[{"t":"T1","m":"M3" or null,"confidence":0.0,"reason":"..."}]} — one entry per ticket.`

  const response = await openai.chat.completions.create({
    model: 'gpt-4o-mini',
    messages: [
      { role: 'system', content: 'You are a tour operations assistant. Return only a valid JSON object.' },
      { role: 'user', content: prompt },
    ],
    response_format: { type: 'json_object' },
    temperature: 0,
  })
  await logAiUsage({ callType: 'ticket_day_match', model: 'gpt-4o-mini', usage: response.usage, bookingRef, source: 'manual' })

  const content = response.choices[0]?.message?.content
  if (!content) return out
  const parsed = JSON.parse(content) as { matches?: { t?: string; m?: string | null; confidence?: number; reason?: string }[] }
  for (const row of parsed.matches ?? []) {
    const ti = Number(String(row.t ?? '').replace(/\D/g, '')) - 1
    const ticket = tickets[ti]
    if (!ticket) continue
    const mi = row.m ? Number(String(row.m).replace(/\D/g, '')) - 1 : -1
    const movement = mi >= 0 ? movements[mi] : undefined
    const confidence = Math.max(0, Math.min(1, Number(row.confidence) || 0))
    out.set(ticket.id, {
      ticketId: ticket.id,
      agendaItemId: movement?.id ?? null,
      confidence: movement ? confidence : 0,
      reason: clip(row.reason, 200) || (movement ? 'Matched by AI' : 'No movement mentions this ticket'),
      source: 'ai',
    })
  }
  return out
}

/**
 * Suggest a movement for each ticket. AI first; the keyword scorer covers any
 * ticket the AI skipped, and every ticket if the AI call fails. Never writes.
 */
export async function suggestTicketDays(
  bookingId: string,
  bookingRef: string,
  ticketIds?: string[] | null,
): Promise<{ movements: TicketDayMovement[]; suggestions: TicketDaySuggestion[]; aiUsed: boolean }> {
  const [movements, tickets] = await Promise.all([
    loadTicketDayMovements(bookingId),
    prisma.ticket.findMany({
      where: { bookingId, ...(ticketIds?.length ? { id: { in: ticketIds } } : {}) },
      select: { id: true, type: true, notes: true, category: true, pnlLine: { select: { activity: true, category: true } } },
      orderBy: { createdAt: 'asc' },
      take: 60,
    }),
  ])
  const texts: TicketText[] = tickets.map(t => ({
    id: t.id, name: t.type, notes: t.notes, activity: t.pnlLine?.activity ?? null,
    category: t.category ?? t.pnlLine?.category ?? null,
  }))
  if (!movements.length) {
    return {
      movements,
      suggestions: texts.map(t => ({ ticketId: t.id, agendaItemId: null, confidence: 0, reason: 'This booking has no movement chart yet', source: 'keywords' as const })),
      aiUsed: false,
    }
  }

  let ai = new Map<string, TicketDaySuggestion>()
  let aiUsed = false
  try {
    ai = await aiMatch(texts, movements, bookingRef)
    aiUsed = ai.size > 0
  } catch (err) {
    console.error('[ticket-days] AI match failed — keyword fallback:', err instanceof Error ? err.message : err)
  }

  const suggestions = texts.map(t => {
    const fromAi = ai.get(t.id)
    const fromWords = keywordMatch(t, movements)
    if (fromAi?.agendaItemId) return fromAi
    // The AI found nothing; a strong keyword hit is still worth offering.
    if (fromWords.agendaItemId && fromWords.confidence >= 0.6) return fromWords
    return fromAi ?? fromWords
  })
  return { movements, suggestions, aiUsed }
}

// ─── Writes ────────────────────────────────────────────────────────────────

export interface Placement { ticketId: string; agendaItemId: string | null }

/**
 * Put tickets on movements (or take them off with null). Every ticket must be
 * this booking's and every movement this booking's chart — anything else is
 * refused as a whole. Returns how many rows changed.
 */
export async function placeTickets(bookingId: string, placements: Placement[]): Promise<number> {
  if (!placements.length) return 0
  const ticketIds = Array.from(new Set(placements.map(p => p.ticketId)))
  const itemIds = Array.from(new Set(placements.map(p => p.agendaItemId).filter((v): v is string => !!v)))

  const [owned, items] = await Promise.all([
    prisma.ticket.count({ where: { bookingId, id: { in: ticketIds } } }),
    itemIds.length
      ? prisma.agendaItem.count({ where: { id: { in: itemIds }, agenda: { bookingId } } })
      : Promise.resolve(0),
  ])
  if (owned !== ticketIds.length) throw new Error('One of those tickets is not on this booking.')
  if (items !== itemIds.length) throw new Error('One of those movements is not on this booking — reload the page, the chart may have been saved.')

  const results = await prisma.$transaction(placements.map(p =>
    prisma.ticket.updateMany({ where: { id: p.ticketId, bookingId }, data: { agendaItemId: p.agendaItemId } }),
  ))
  return results.reduce((n, r) => n + r.count, 0)
}

/** Read the placements before an agenda save deletes the movements (FK sets them NULL). */
export async function snapshotTicketDays(agendaId: string | null | undefined): Promise<{ id: string; agendaItemId: string }[]> {
  if (!agendaId) return []
  try {
    const rows = await prisma.ticket.findMany({
      where: { agendaItem: { agendaId } },
      select: { id: true, agendaItemId: true },
    })
    return rows.filter((r): r is { id: string; agendaItemId: string } => !!r.agendaItemId)
  } catch (err) {
    console.error('[ticket-days] snapshot failed (non-fatal):', err)
    return []
  }
}

/**
 * After the save: put each ticket on its movement's new id. A ticket whose
 * movement was removed stays unplaced, and the AI can place it again. Only
 * tickets still unplaced are touched, so a placement made meanwhile wins.
 */
export async function carryTicketDays(
  before: { id: string; agendaItemId: string }[],
  pairs: [string, string][],
): Promise<void> {
  if (!before.length || !pairs.length) return
  const newIdFor = new Map(pairs)
  const moves = before
    .map(b => ({ id: b.id, to: newIdFor.get(b.agendaItemId) }))
    .filter((m): m is { id: string; to: string } => !!m.to)
  if (!moves.length) return
  try {
    await prisma.$transaction(moves.map(m =>
      prisma.ticket.updateMany({ where: { id: m.id, agendaItemId: null }, data: { agendaItemId: m.to } }),
    ))
  } catch (err) {
    console.error('[ticket-days] carry-over failed (non-fatal):', err)
  }
}

// ─── MC Report counts ──────────────────────────────────────────────────────

/** Ticket counts per movement, plus each booking's tickets still on no movement. Never throws. */
export async function loadMovementTicketStats(
  agendaItemIds: string[],
  bookingIds: string[],
): Promise<{ byItem: Record<string, MovementTicketStat>; unplacedByBooking: Record<string, number> }> {
  const byItem: Record<string, MovementTicketStat> = {}
  const unplacedByBooking: Record<string, number> = {}
  if (!agendaItemIds.length && !bookingIds.length) return { byItem, unplacedByBooking }
  try {
    const [placed, unplaced] = await Promise.all([
      agendaItemIds.length
        ? prisma.ticket.findMany({
            where: { agendaItemId: { in: agendaItemIds }, activated: true },
            select: { id: true, agendaItemId: true, fileUrl: true, onGround: true },
          })
        : Promise.resolve([]),
      bookingIds.length
        ? prisma.ticket.groupBy({
            by: ['bookingId'],
            where: { bookingId: { in: bookingIds }, agendaItemId: null, activated: true },
            _count: { _all: true },
          })
        : Promise.resolve([]),
    ])

    // Ticket files (one per guest) live beside the receipt. The table may not
    // exist on every database — a failed read just means "receipt only".
    const withFiles = new Set<string>()
    if (placed.length) {
      try {
        const grouped = await prisma.ticketFile.groupBy({
          by: ['ticketId'],
          where: { ticketId: { in: placed.map(p => p.id) } },
          _count: { _all: true },
        })
        for (const g of grouped) withFiles.add(g.ticketId)
      } catch { /* no ticket_files table — receipts still count */ }
    }

    for (const t of placed) {
      const s = (byItem[t.agendaItemId!] ??= { total: 0, uploaded: 0, onGround: 0 })
      s.total++
      if (t.fileUrl || withFiles.has(t.id)) s.uploaded++
      else if (t.onGround) s.onGround++
    }
    for (const u of unplaced) unplacedByBooking[u.bookingId] = u._count._all
  } catch (err) {
    console.error('[ticket-days] MC stats failed (non-fatal):', err)
  }
  return { byItem, unplacedByBooking }
}
