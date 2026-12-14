/**
 * The pure half of src/lib/ticket-days.ts — shapes and the keyword matcher.
 * No server imports, so the browser can use it too (the Tickets page
 * preselects a movement day while a new ticket's name is being typed).
 */

// ─── Shapes ────────────────────────────────────────────────────────────────

export interface TicketDayMovement {
  id: string
  /** YYYY-MM-DD */
  date: string
  /** 1-based tour day, counted over the chart's distinct dates. */
  dayNo: number
  location: string
  fromPoint: string | null
  toPoint: string | null
  details: string | null
  serviceType: string
  time: string | null
  isLeisure: boolean
}

export type SuggestionSource = 'ai' | 'keywords'

export interface TicketDaySuggestion {
  ticketId: string
  /** null = no movement fits (the AI or the scorer would not guess). */
  agendaItemId: string | null
  /** 0–1. */
  confidence: number
  reason: string
  source: SuggestionSource
}

/** Per movement, for the MC Report "Tickets" column. */
export interface MovementTicketStat {
  total: number
  /** Has the receipt file or at least one ticket file. */
  uploaded: number
  /** Bought at the venue — nothing to upload, counted as done. */
  onGround: number
}

// ─── Keyword scorer (fallback, and a hint the AI never depends on) ─────────

const STOP = new Set([
  'the', 'and', 'with', 'for', 'from', 'into', 'only', 'ticket', 'tickets', 'entrance', 'entry',
  'admission', 'combo', 'adult', 'adults', 'child', 'children', 'kid', 'kids', 'pax', 'per', 'person',
  'way', 'two', 'one', 'return', 'round', 'trip', 'tour', 'tours', 'day', 'full', 'half', 'private',
  'pvt', 'sic', 'shared', 'transfer', 'transfers', 'include', 'included', 'including', 'incl', 'visit',
  'hotel', 'pick', 'pickup', 'drop', 'via', 'bay', 'park', 'city', 'standard', 'basic', 'package', 'option',
  'car', 'van', 'bus', 'coach', 'vehicle', 'seater', 'airport', 'arrival', 'departure',
])

function tokens(s: string | null | undefined): string[] {
  return (s ?? '')
    .toLowerCase()
    .normalize('NFD').replace(/[̀-ͯ]/g, '')
    .split(/[^a-z0-9]+/)
    .filter(w => w.length >= 3 && !STOP.has(w))
}

function movementText(m: TicketDayMovement): string {
  return [m.details, m.toPoint, m.fromPoint, m.location].filter(Boolean).join(' ')
}

export interface TicketText { id: string; name: string; activity: string | null; notes: string | null; category: string | null }

/** Best movement by shared words — the ticket's distinctive words found in the movement text. */
export function keywordMatch(t: TicketText, movements: TicketDayMovement[]): TicketDaySuggestion {
  const want = Array.from(new Set([...tokens(t.name), ...tokens(t.activity)]))
  let best: { m: TicketDayMovement; score: number; hits: string[] } | null = null
  if (want.length) {
    for (const m of movements) {
      const have = new Set(tokens(movementText(m)))
      const hits = want.filter(w => have.has(w) || Array.from(have).some(h => h.length >= 5 && (h.startsWith(w) || w.startsWith(h))))
      if (!hits.length) continue
      let score = hits.length / want.length
      if (m.isLeisure) score *= 0.5
      if (!best || score > best.score) best = { m, score, hits }
    }
  }
  if (!best || best.score < 0.34) {
    return { ticketId: t.id, agendaItemId: null, confidence: 0, reason: 'No movement mentions this ticket', source: 'keywords' }
  }
  return {
    ticketId: t.id,
    agendaItemId: best.m.id,
    confidence: Math.min(0.85, Math.round(best.score * 80) / 100),
    reason: `Movement mentions “${best.hits.slice(0, 3).join(', ')}”`,
    source: 'keywords',
  }
}

