'use client'

/**
 * Trip Journey — small shared pieces: the stage chip, the 8-dot gate strip and
 * the gate icon. Used by the booking-page panel and the Journey board.
 */
import {
  CheckCircle2, Circle, CircleDashed, AlertTriangle, MinusCircle, Clock, XCircle, Navigation,
} from 'lucide-react'
import { cn } from '@/lib/utils'
import { STAGE_META, type GateState, type JourneyGate, type StageKey } from '@/lib/trip-journey'

export const GATE_STYLE: Record<GateState, { ring: string; text: string; bg: string; label: string }> = {
  done:     { ring: 'border-emerald-500', text: 'text-emerald-700', bg: 'bg-emerald-500',  label: 'Done' },
  met:      { ring: 'border-emerald-300 border-dashed', text: 'text-emerald-600', bg: 'bg-emerald-200', label: 'Ready — waiting on an earlier step' },
  open:     { ring: 'border-slate-300', text: 'text-slate-600', bg: 'bg-slate-300',    label: 'To do' },
  late:     { ring: 'border-red-500', text: 'text-red-700', bg: 'bg-red-500',          label: 'Late' },
  na:       { ring: 'border-slate-200', text: 'text-slate-400', bg: 'bg-slate-200',    label: 'Not needed' },
  active:   { ring: 'border-sky-500', text: 'text-sky-700', bg: 'bg-sky-500',          label: 'Happening now' },
  upcoming: { ring: 'border-slate-200', text: 'text-slate-400', bg: 'bg-slate-100',    label: 'Not yet' },
  missed:   { ring: 'border-rose-400', text: 'text-rose-700', bg: 'bg-rose-400',       label: 'Missed — trip started without it' },
}

export function GateIcon({ state, className }: { state: GateState; className?: string }) {
  const c = cn('h-4 w-4', GATE_STYLE[state].text, className)
  switch (state) {
    case 'done': return <CheckCircle2 className={c} />
    case 'met': return <CircleDashed className={c} />
    case 'late': return <AlertTriangle className={c} />
    case 'na': return <MinusCircle className={c} />
    case 'active': return <Navigation className={cn(c, 'animate-pulse')} />
    case 'missed': return <XCircle className={c} />
    case 'upcoming': return <Clock className={c} />
    default: return <Circle className={c} />
  }
}

export function StageChip({ stage, label, className }: { stage: StageKey; label?: string; className?: string }) {
  const m = STAGE_META[stage]
  return (
    <span className={cn('inline-flex items-center gap-1 whitespace-nowrap rounded-full border px-2 py-0.5 text-[11px] font-semibold', m.chip, className)}>
      <span aria-hidden>{m.emoji}</span>{label ?? m.label}
    </span>
  )
}

/** Eight dots, one per gate — the whole journey at a glance in a table cell. */
export function GateStrip({ gates, className }: { gates: JourneyGate[]; className?: string }) {
  return (
    <span className={cn('inline-flex items-center gap-[3px]', className)}>
      {gates.map(g => (
        <span
          key={g.key}
          title={`${g.label}: ${GATE_STYLE[g.state].label} — ${g.summary}`}
          className={cn('h-2.5 w-2.5 rounded-full', GATE_STYLE[g.state].bg, g.state === 'active' && 'animate-pulse', g.state === 'met' && 'ring-1 ring-emerald-400')}
        />
      ))}
    </span>
  )
}

export function fmtWhen(iso: string | null | undefined): string {
  if (!iso) return ''
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return iso
  return d.toLocaleString('en-GB', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' })
}

export function fmtDay(day: string | null | undefined): string {
  if (!day) return ''
  const d = new Date(day.length === 10 ? `${day}T00:00:00Z` : day)
  if (Number.isNaN(d.getTime())) return day
  return d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', ...(day.length === 10 ? { timeZone: 'UTC' } : {}) })
}
