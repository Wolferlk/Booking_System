/**
 * Client-safe shapes for the booking readiness trio (Checklist · Agenda · P&L).
 * The loader lives in `booking-readiness.ts` (server only).
 *
 * `unknown` always means "we could not ask just now". It is never drawn as a
 * failure. `na` means the fact does not apply to this file (checklist outside
 * Vietnam, agenda on a Flight Only file).
 */
export interface ReadinessChecklist {
  state: 'yes' | 'no' | 'na' | 'unknown'
  tourCode?: string
  lines?: number
  paidLines?: number
  changedAt?: string
}

export interface ReadinessAgenda {
  /** confirmed = TE slid the seal; draft = chart exists, not sealed; none = no chart rows. */
  state: 'confirmed' | 'draft' | 'none' | 'na' | 'unknown'
  items?: number | null
  by?: string | null
  at?: string | null
  /** Booking page only. */
  note?: string | null
  drifted?: boolean
  held?: number
}

export interface ReadinessPnl {
  state: 'yes' | 'no' | 'unknown'
  /** detailed = Accounts system's Detailed P&L; ops = OPS' own P&L record. */
  source?: 'detailed' | 'ops'
}

export interface BookingReadiness {
  checklist: ReadinessChecklist
  agenda: ReadinessAgenda
  pnl: ReadinessPnl
}

export type ReadinessKey = 'checklist' | 'agenda' | 'pnl'
export type Tone = 'ok' | 'partial' | 'missing' | 'na' | 'unknown'

export function toneOf(r: BookingReadiness, key: ReadinessKey): Tone {
  if (key === 'checklist') {
    const s = r.checklist.state
    return s === 'yes' ? 'ok' : s === 'no' ? 'missing' : s
  }
  if (key === 'agenda') {
    const s = r.agenda.state
    if (s === 'confirmed') return r.agenda.drifted ? 'partial' : 'ok'
    if (s === 'draft') return 'partial'
    if (s === 'none') return 'missing'
    return s
  }
  const s = r.pnl.state
  return s === 'yes' ? 'ok' : s === 'no' ? 'missing' : 'unknown'
}

/** Ready / applicable — N/A facts are left out of the score entirely. */
export function scoreOf(r: BookingReadiness): { ready: number; of: number; pending: number } {
  let ready = 0, of = 0, pending = 0
  for (const k of ['checklist', 'agenda', 'pnl'] as ReadinessKey[]) {
    const t = toneOf(r, k)
    if (t === 'na') continue
    of += 1
    if (t === 'ok') ready += 1
    else if (t === 'partial') pending += 1
  }
  return { ready, of, pending }
}
