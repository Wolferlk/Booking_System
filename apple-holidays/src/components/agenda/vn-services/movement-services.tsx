'use client'

/**
 * The services strip on one Vietnam movement: what is booked on it (transport,
 * restaurant, hotel, day cruise, tickets), each with its status and a one-click
 * step forward, plus "+" buttons to add one and a hint of what the movement's
 * own text suggests it needs.
 */
import { useState } from 'react'
import { ArrowRight, CalendarRange, Clock, Loader2, Mail, Plus, Repeat2, Sparkles, Store } from 'lucide-react'
import { cn } from '@/lib/utils'
import { to12h } from '@/lib/clock-time'
import {
  KIND_CONFIG, SERVICE_KINDS, STATUS_CONFIG, nextStatus, suggestKinds, summarise,
  type MovementContext, type PartResponse, type ServiceKind, type VnService,
} from '@/lib/vn-services/shared'
import { KIND_ICON, ReadinessBar, StatusPill, SupplierAnswer } from './parts'
import type { VnServicesState } from './use-vn-services'

interface Props {
  movement: MovementContext & { id?: string }
  services: VnService[]
  state: VnServicesState
  canEdit: boolean
  onAdd: (kind: ServiceKind) => void
  onOpen: (service: VnService) => void
  /** Compact: the read-only chart view — chips only, no add bar. */
  compact?: boolean
  /** Opens the availability request panel on this movement. */
  onRequest?: () => void
  /** Same service on several days (this movement ticked) — one supplier, one email. */
  onBulk?: () => void
}

export function ServiceChip({ s, onOpen, onAdvance, busy, answer }: {
  s: VnService; onOpen: () => void; onAdvance?: () => void; busy?: boolean; answer?: PartResponse
}) {
  const k = KIND_CONFIG[s.kind]
  const Icon = KIND_ICON[s.kind]
  const next = nextStatus(s.status)
  return (
    <div className={cn(
      'group flex max-w-full items-stretch overflow-hidden rounded-xl border bg-white text-xs shadow-sm transition-all hover:-translate-y-px hover:shadow-md',
      s.status === 'CANCELLED' ? 'border-rose-100 opacity-60' : 'border-slate-200',
    )}>
      <span className={cn('w-1 flex-shrink-0', s.status === 'CONFIRMED' ? 'bg-emerald-500' : s.status === 'REQUESTED' ? 'bg-amber-400' : s.status === 'CANCELLED' ? 'bg-rose-300' : k.tone.bar)} />
      <button type="button" onClick={onOpen} className="flex min-w-0 items-center gap-2 px-2.5 py-1.5 text-left">
        <Icon className={cn('h-3.5 w-3.5 flex-shrink-0', k.tone.icon)} />
        <span className="min-w-0">
          <span className={cn('block max-w-[240px] truncate font-semibold text-slate-800', s.status === 'CANCELLED' && 'line-through')}>
            {s.kind === 'TICKET' && s.quantity > 1 ? `${s.quantity}× ` : ''}{s.title}
          </span>
          <span className="flex items-center gap-1.5 text-[10px] text-slate-500">
            {s.timeFrom && <span className="flex items-center gap-0.5"><Clock className="h-2.5 w-2.5" />{to12h(s.timeFrom)}</span>}
            {s.providerName
              ? <span className="flex max-w-[150px] items-center gap-0.5 truncate"><Store className="h-2.5 w-2.5" />{s.providerName}</span>
              : <span className="italic text-amber-600">no supplier yet</span>}
            {s.confirmationRef && <span className="font-mono text-emerald-700">#{s.confirmationRef}</span>}
            {answer?.answer === 'DECLINED' && s.status !== 'CONFIRMED' && <SupplierAnswer r={answer} />}
          </span>
        </span>
        <StatusPill status={s.status} className="ml-1" />
      </button>
      {onAdvance && next && (
        <button type="button" onClick={onAdvance} disabled={busy}
          title={`Mark ${STATUS_CONFIG[next].label.toLowerCase()}`}
          className={cn('flex items-center gap-1 border-l px-2 text-[10px] font-semibold transition-colors',
            next === 'CONFIRMED' ? 'border-emerald-100 text-emerald-600 hover:bg-emerald-50' : 'border-amber-100 text-amber-600 hover:bg-amber-50')}>
          {busy ? <Loader2 className="h-3 w-3 animate-spin" /> : <ArrowRight className="h-3 w-3" />}
          <span className="hidden xl:inline">{STATUS_CONFIG[next].label}</span>
        </button>
      )}
    </div>
  )
}

export default function MovementServices({ movement, services, state, canEdit, onAdd, onOpen, compact, onRequest, onBulk }: Props) {
  const [busyId, setBusyId] = useState<string | null>(null)
  if (!state.enabled) return null

  // Not set up on this database yet — the board above says so once.
  if (!state.installed) return null

  const present = services.filter(s => s.status !== 'CANCELLED').map(s => s.kind)
  const suggestions = canEdit && !compact ? suggestKinds(movement, present).slice(0, 3) : []
  const sum = summarise(services)
  const saved = Boolean(movement.id)

  async function advance(s: VnService) {
    const next = nextStatus(s.status)
    if (!next) return
    setBusyId(s.id)
    await state.setStatus(s.id, next)
    setBusyId(null)
  }

  if (compact && !services.length) return null

  const live = services.filter(s => s.status !== 'CANCELLED')
  const declined = live.filter(s => s.status !== 'CONFIRMED' && state.responses[s.id]?.answer === 'DECLINED').length
  const toAsk = live.filter(s => s.status === 'PLANNED').length

  return (
    <div className={cn('rounded-xl', !compact && 'border border-indigo-100 bg-gradient-to-r from-indigo-50/60 via-white to-white p-2.5')}>
      {!compact && (
        <div className="mb-2 flex flex-wrap items-center gap-2">
          <span className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wide text-indigo-700">
            <Sparkles className="h-3.5 w-3.5" /> Services
          </span>
          {sum.total > 0 && (
            <span className="flex items-center gap-2 text-[10px] text-slate-500">
              <ReadinessBar confirmed={sum.confirmed} requested={sum.requested} planned={sum.planned} className="w-16" />
              {sum.confirmed}/{sum.total} confirmed
            </span>
          )}
          {canEdit && (
            <div className="ml-auto flex flex-wrap items-center gap-1">
              {onRequest && live.length > 0 && (
                <button type="button" onClick={onRequest}
                  title="Open the availability request panel — email the suppliers, see their answers, reassign"
                  className={cn('mr-1 flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-bold text-white shadow-sm transition-all hover:shadow',
                    declined ? 'bg-rose-600 hover:bg-rose-700' : 'bg-teal-600 hover:bg-teal-700')}>
                  {declined ? <Repeat2 className="h-3 w-3" /> : <Mail className="h-3 w-3" />}
                  {declined ? `Reassign ${declined}` : toAsk ? `Request ${toAsk}` : 'Requests'}
                </button>
              )}
              {onBulk && (
                <button type="button" disabled={!saved} onClick={onBulk}
                  title="Add the same service on several days — one supplier, one email for all of them"
                  className="flex items-center gap-1 rounded-full border border-violet-200 bg-violet-50 px-2.5 py-1 text-[11px] font-semibold text-violet-700 transition-all hover:shadow-sm hover:brightness-95 disabled:cursor-not-allowed disabled:opacity-40">
                  <CalendarRange className="h-3 w-3" /><span className="hidden sm:inline">Several days</span>
                </button>
              )}
              {SERVICE_KINDS.map(kind => {
                const Icon = KIND_ICON[kind]
                const k = KIND_CONFIG[kind]
                return (
                  <button key={kind} type="button" disabled={!saved}
                    onClick={() => onAdd(kind)}
                    title={saved ? `Add ${kind === 'TICKET' ? 'one or more tickets' : k.label.toLowerCase()}` : 'Save the chart first — a new movement has nothing saved to attach to yet'}
                    className={cn(
                      'flex items-center gap-1 rounded-full border px-2.5 py-1 text-[11px] font-semibold transition-all disabled:cursor-not-allowed disabled:opacity-40',
                      k.tone.chip, 'hover:shadow-sm hover:brightness-95',
                    )}>
                    <Plus className="h-3 w-3" /><Icon className="h-3 w-3" />
                    <span className="hidden sm:inline">{kind === 'TICKET' ? 'Tickets' : k.label}</span>
                  </button>
                )
              })}
            </div>
          )}
        </div>
      )}

      {services.length > 0 ? (
        <div className="flex flex-wrap gap-1.5">
          {services.map(s => (
            <ServiceChip key={s.id} s={s} onOpen={() => onOpen(s)} busy={busyId === s.id} answer={state.responses[s.id]}
              onAdvance={canEdit ? () => advance(s) : undefined} />
          ))}
        </div>
      ) : !compact && (
        <p className="text-[11px] italic text-slate-400">
          No transport, restaurant, hotel, cruise or tickets booked on this movement yet.
        </p>
      )}

      {suggestions.length > 0 && saved && (
        <div className="mt-2 flex flex-wrap items-center gap-1.5 text-[11px]">
          <span className="text-slate-400">Suggested:</span>
          {suggestions.map(sg => {
            const Icon = KIND_ICON[sg.kind]
            return (
              <button key={sg.kind} type="button" onClick={() => onAdd(sg.kind)} title={sg.reason}
                className="flex items-center gap-1 rounded-full border border-dashed border-indigo-200 px-2 py-0.5 font-medium text-indigo-600 hover:border-indigo-300 hover:bg-indigo-50">
                <Sparkles className="h-3 w-3" /><Icon className="h-3 w-3" />{KIND_CONFIG[sg.kind].label}
              </button>
            )
          })}
        </div>
      )}
    </div>
  )
}
