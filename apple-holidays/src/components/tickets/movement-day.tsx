'use client'

/**
 * Small shared pieces for "which movement day is this ticket for".
 * Used by the booking Tickets page and the MC Report tickets drawer.
 */
import { CalendarDays, Sparkles } from 'lucide-react'
import type { TicketDayMovement, TicketDaySuggestion, MovementTicketStat } from '@/lib/ticket-days-match'

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']

/** "Sun 14 Dec" from YYYY-MM-DD, without the browser's timezone moving the day. */
export function shortDay(date: string): string {
  const [y, m, d] = date.slice(0, 10).split('-').map(Number)
  if (!y || !m || !d) return date
  const wd = new Date(Date.UTC(y, m - 1, d)).getUTCDay()
  return `${WEEKDAYS[wd]} ${d} ${MONTHS[m - 1]}`
}

/** What the movement is, in a few words: its details' first clause, else from → to. */
export function movementWhat(m: Pick<TicketDayMovement, 'details' | 'fromPoint' | 'toPoint' | 'location'>): string {
  const first = (m.details ?? '').split(/[\n.;|]/).map(s => s.trim()).find(Boolean)
  if (first) return first.length > 70 ? `${first.slice(0, 68)}…` : first
  if (m.fromPoint || m.toPoint) return `${m.fromPoint ?? '—'} → ${m.toPoint ?? '—'}`
  return m.location
}

export function movementLabel(m: TicketDayMovement): string {
  return `Day ${m.dayNo} · ${shortDay(m.date)} · ${movementWhat(m)}`
}

/** A movement picker grouped by day. Empty value = not on a day. */
export function MovementDaySelect({
  movements, value, onChange, disabled, suggestedId, className = '',
}: {
  movements: TicketDayMovement[]
  value: string | null
  onChange: (id: string | null) => void
  disabled?: boolean
  /** Marked with ✨ in the list. */
  suggestedId?: string | null
  className?: string
}) {
  const days = Array.from(new Map(movements.map(m => [m.dayNo, m.date])).entries())
  return (
    <select
      value={value ?? ''}
      disabled={disabled}
      onChange={e => onChange(e.target.value || null)}
      className={`form-select text-xs py-1.5 ${className}`}
    >
      <option value="">— Not on a movement day —</option>
      {days.map(([dayNo, date]) => (
        <optgroup key={dayNo} label={`Day ${dayNo} · ${shortDay(date)}`}>
          {movements.filter(m => m.dayNo === dayNo).map(m => (
            <option key={m.id} value={m.id}>
              {m.id === suggestedId ? '✨ ' : ''}{m.time ? `${m.time} · ` : ''}{movementWhat(m)}{m.isLeisure ? ' (leisure)' : ''}
            </option>
          ))}
        </optgroup>
      ))}
    </select>
  )
}

/** Confidence as a tiny bar + percent. */
export function ConfidenceBar({ value }: { value: number }) {
  const pct = Math.round(value * 100)
  const tone = pct >= 80 ? 'bg-emerald-500' : pct >= 55 ? 'bg-amber-400' : 'bg-rose-400'
  return (
    <span className="inline-flex items-center gap-1.5" title={`${pct}% sure`}>
      <span className="h-1.5 w-12 overflow-hidden rounded-full bg-slate-200">
        <span className={`block h-full rounded-full ${tone}`} style={{ width: `${Math.max(6, pct)}%` }} />
      </span>
      <span className="text-[10px] font-semibold tabular-nums text-slate-500">{pct}%</span>
    </span>
  )
}

/** "✨ AI · Day 3 · Sentosa tour — reason" line. */
export function SuggestionLine({ s, movement }: { s: TicketDaySuggestion; movement: TicketDayMovement | undefined }) {
  if (!s.agendaItemId || !movement) {
    return (
      <p className="flex items-center gap-1.5 text-[11px] text-slate-400">
        <Sparkles className="h-3 w-3" /> {s.reason}
      </p>
    )
  }
  return (
    <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px]">
      <span className="inline-flex items-center gap-1 font-semibold text-violet-700">
        <Sparkles className="h-3 w-3" /> {s.source === 'ai' ? 'AI' : 'Keywords'}
      </span>
      <span className="inline-flex items-center gap-1 text-slate-700">
        <CalendarDays className="h-3 w-3 text-slate-400" /> {movementLabel(movement)}
      </span>
      <ConfidenceBar value={s.confidence} />
      <span className="w-full text-slate-500">{s.reason}</span>
    </div>
  )
}

/** The fields the stats need from a ticket as /api/tickets returns it. */
export interface StatTicket {
  agendaItemId?: string | null
  activated: boolean
  fileUrl: string | null
  onGround?: boolean
  extraFiles?: unknown[]
}

export function isUploaded(t: StatTicket): boolean {
  return !!t.fileUrl || (t.extraFiles?.length ?? 0) > 0
}

/** Same counting as loadMovementTicketStats on the server. */
export function computeTicketStats(tickets: StatTicket[]): {
  byItem: Record<string, MovementTicketStat>
  unplaced: number
} {
  const byItem: Record<string, MovementTicketStat> = {}
  let unplaced = 0
  for (const t of tickets) {
    if (!t.activated) continue
    if (!t.agendaItemId) { unplaced++; continue }
    const s = (byItem[t.agendaItemId] ??= { total: 0, uploaded: 0, onGround: 0 })
    s.total++
    if (isUploaded(t)) s.uploaded++
    else if (t.onGround) s.onGround++
  }
  return { byItem, unplaced }
}
