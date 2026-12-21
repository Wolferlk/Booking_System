'use client'

import { BedDouble, Bus, BusFront, Check, CheckCircle2, Ship, Ticket, UtensilsCrossed, X, XCircle, type LucideIcon } from 'lucide-react'
import { cn } from '@/lib/utils'
import { KIND_CONFIG, STATUS_CONFIG, type PartResponse, type ServiceKind, type ServiceStatus } from '@/lib/vn-services/shared'

export const KIND_ICON: Record<ServiceKind, LucideIcon> = {
  SIC: BusFront,
  TRANSPORT: Bus,
  RESTAURANT: UtensilsCrossed,
  HOTEL: BedDouble,
  DAY_CRUISE: Ship,
  TICKET: Ticket,
}

export function KindTile({ kind, size = 'md', className }: { kind: ServiceKind; size?: 'sm' | 'md' | 'lg'; className?: string }) {
  const Icon = KIND_ICON[kind]
  const t = KIND_CONFIG[kind].tone
  const box = size === 'sm' ? 'w-6 h-6 rounded-md' : size === 'lg' ? 'w-10 h-10 rounded-xl' : 'w-8 h-8 rounded-lg'
  const ico = size === 'sm' ? 'w-3.5 h-3.5' : size === 'lg' ? 'w-5 h-5' : 'w-4 h-4'
  return (
    <span className={cn('inline-flex items-center justify-center flex-shrink-0', box, t.tile, className)}>
      <Icon className={cn(ico, t.icon)} />
    </span>
  )
}

export function StatusPill({ status, className }: { status: ServiceStatus; className?: string }) {
  const c = STATUS_CONFIG[status]
  return (
    <span className={cn('inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-semibold whitespace-nowrap', c.chip, className)}>
      <span className={cn('w-1.5 h-1.5 rounded-full', c.dot, status === 'REQUESTED' && 'animate-pulse')} />
      {c.label}
    </span>
  )
}

/**
 * Planned → Requested → Confirmed as three connected steps; click a step to set
 * it. Cancelled sits apart, so it is never one click away by accident.
 */
export function StatusStepper({ value, onChange, disabled }: { value: ServiceStatus; onChange: (s: ServiceStatus) => void; disabled?: boolean }) {
  const steps: ServiceStatus[] = ['PLANNED', 'REQUESTED', 'CONFIRMED']
  const cur = STATUS_CONFIG[value].step
  return (
    <div className="flex items-center gap-3 flex-wrap">
      <div className="flex items-center">
        {steps.map((s, i) => {
          const done = cur >= STATUS_CONFIG[s].step && value !== 'CANCELLED'
          const active = value === s
          return (
            <div key={s} className="flex items-center">
              {i > 0 && <span className={cn('h-0.5 w-6 sm:w-10', done ? 'bg-emerald-400' : 'bg-slate-200')} />}
              <button
                type="button"
                disabled={disabled}
                onClick={() => onChange(s)}
                className={cn(
                  'flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-semibold transition-all',
                  active ? 'shadow-sm ring-2 ring-offset-1' : 'hover:bg-slate-50',
                  done ? 'border-emerald-300 bg-emerald-50 text-emerald-700 ring-emerald-200' : 'border-slate-200 bg-white text-slate-500 ring-slate-200',
                  disabled && 'opacity-60 cursor-not-allowed',
                )}
              >
                <span className={cn('flex h-4 w-4 items-center justify-center rounded-full text-[9px]', done ? 'bg-emerald-500 text-white' : 'bg-slate-200 text-slate-500')}>
                  {done ? <Check className="h-2.5 w-2.5" /> : i + 1}
                </span>
                {STATUS_CONFIG[s].label}
              </button>
            </div>
          )
        })}
      </div>
      <button
        type="button"
        disabled={disabled}
        onClick={() => onChange(value === 'CANCELLED' ? 'PLANNED' : 'CANCELLED')}
        className={cn(
          'flex items-center gap-1 rounded-full border px-2.5 py-1 text-[11px] font-semibold transition-colors',
          value === 'CANCELLED' ? 'border-rose-300 bg-rose-50 text-rose-700' : 'border-slate-200 text-slate-400 hover:text-rose-600 hover:border-rose-200',
        )}
        title={value === 'CANCELLED' ? 'Restore to Planned' : 'Mark cancelled (kept on record)'}
      >
        <X className="h-3 w-3" />
        {value === 'CANCELLED' ? 'Cancelled — restore' : 'Cancel'}
      </button>
    </div>
  )
}

/** Thin confirmed / requested / planned bar. */
export function ReadinessBar({ confirmed, requested, planned, className }: { confirmed: number; requested: number; planned: number; className?: string }) {
  const total = confirmed + requested + planned
  if (!total) return null
  const pct = (n: number) => `${(n / total) * 100}%`
  return (
    <div className={cn('flex h-1.5 w-full overflow-hidden rounded-full bg-slate-100', className)}>
      <span className="bg-emerald-500 transition-all" style={{ width: pct(confirmed) }} />
      <span className="bg-amber-400 transition-all" style={{ width: pct(requested) }} />
      <span className="bg-slate-300 transition-all" style={{ width: pct(planned) }} />
    </div>
  )
}

/** Circular progress — confirmed share of the live services. */
export function ProgressRing({ pct, size = 56 }: { pct: number; size?: number }) {
  const r = (size - 8) / 2
  const c = 2 * Math.PI * r
  return (
    <svg width={size} height={size} className="-rotate-90">
      <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="currentColor" strokeWidth={6} className="text-slate-100" />
      <circle
        cx={size / 2} cy={size / 2} r={r} fill="none" stroke="currentColor" strokeWidth={6} strokeLinecap="round"
        strokeDasharray={c} strokeDashoffset={c - (c * Math.max(0, Math.min(100, pct))) / 100}
        className={cn('transition-all duration-700', pct >= 100 ? 'text-emerald-500' : pct >= 50 ? 'text-teal-500' : 'text-amber-500')}
      />
      <text x="50%" y="50%" dominantBaseline="central" textAnchor="middle" className="rotate-90 fill-slate-700 text-[13px] font-bold" style={{ transformOrigin: 'center' }}>
        {pct}%
      </text>
    </svg>
  )
}

/** What the supplier said about one part on their confirmation page. */
export function SupplierAnswer({ r }: { r: PartResponse | undefined }) {
  if (!r) return null
  return r.answer === 'CONFIRMED' ? (
    <span title={`Confirmed by ${r.by ?? 'supplier'} · ${new Date(r.at).toLocaleString()}`}
      className="inline-flex items-center gap-0.5 rounded-full bg-emerald-600 px-1.5 py-px text-[9px] font-bold text-white">
      <CheckCircle2 className="h-2.5 w-2.5" /> supplier{r.ref ? ` #${r.ref}` : ''}
    </span>
  ) : (
    <span title={`${r.by ?? 'Supplier'}: ${r.note ?? ''}`}
      className="inline-flex max-w-[220px] items-center gap-0.5 truncate rounded-full bg-rose-600 px-1.5 py-px text-[9px] font-bold text-white">
      <XCircle className="h-2.5 w-2.5 flex-shrink-0" /> can&apos;t do: {r.note}
    </span>
  )
}
