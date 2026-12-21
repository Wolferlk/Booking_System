'use client'

/**
 * MC Report → "VN Services" cell (Vietnam movements only).
 *
 *  · Booked services show as small beads, one per service, coloured by status
 *    (grey planned · amber requested · green confirmed). Click a bead → edit it.
 *  · An empty movement shows "+ Add" plus one-click icons for what the movement's
 *    own text suggests (airport → Transport, cruise → Day Cruise…).
 *  · "+" opens a quick menu: the five kinds (keys 1–5), the same service on
 *    several days, and the supplier requests for this movement.
 */
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { CalendarRange, ExternalLink, Mail, Plus, Repeat2, Sparkles, X } from 'lucide-react'
import { cn } from '@/lib/utils'
import {
  KIND_CONFIG, SERVICE_KINDS, STATUS_CONFIG, suggestKinds, summarise,
  type MovementContext, type ServiceKind, type VnService,
} from '@/lib/vn-services/shared'
import { KIND_ICON } from '@/components/agenda/vn-services/parts'
import type { VnDeskAction } from './vn-services-desk'

const BEAD: Record<VnService['status'], string> = {
  PLANNED:   'bg-white ring-slate-300',
  REQUESTED: 'bg-amber-50 ring-amber-400',
  CONFIRMED: 'bg-emerald-50 ring-emerald-500',
  CANCELLED: 'bg-rose-50 ring-rose-200 opacity-50',
}

export default function VnServicesCell({ bookingRef, movement, services, canEdit, onAction }: {
  bookingRef: string
  movement: MovementContext & { id: string }
  services: VnService[] | undefined
  canEdit: boolean
  onAction: (a: VnDeskAction) => void
}) {
  const [open, setOpen] = useState(false)
  const btnRef = useRef<HTMLButtonElement>(null)
  const list = services ?? []
  const live = list.filter(s => s.status !== 'CANCELLED')
  const sum = summarise(list)
  const suggestions = suggestKinds(movement, live.map(s => s.kind)).slice(0, 2)
  const toAsk = live.filter(s => s.status === 'PLANNED').length

  return (
    <div className="flex items-center gap-1.5" onClick={e => e.stopPropagation()}>
      {live.length > 0 && (
        <div className="flex items-center gap-1">
          {live.slice(0, 5).map(s => {
            const Icon = KIND_ICON[s.kind]
            return (
              <button key={s.id} type="button" onClick={() => onAction({ type: 'edit', service: s })}
                title={`${KIND_CONFIG[s.kind].label}: ${s.title}\n${STATUS_CONFIG[s.status].label}${s.providerName ? ` · ${s.providerName}` : ' · no supplier yet'}${s.confirmationRef ? ` · #${s.confirmationRef}` : ''}`}
                className={cn('relative flex h-6 w-6 items-center justify-center rounded-full ring-2 transition-transform hover:-translate-y-0.5 hover:shadow', BEAD[s.status])}>
                <Icon className={cn('h-3 w-3', KIND_CONFIG[s.kind].tone.icon)} />
                {s.status === 'CONFIRMED' && <span className="absolute -bottom-0.5 -right-0.5 h-2 w-2 rounded-full bg-emerald-500 ring-1 ring-white" />}
              </button>
            )
          })}
          {live.length > 5 && <span className="text-[10px] font-semibold text-slate-500">+{live.length - 5}</span>}
          <span className={cn('ml-0.5 text-[10px] font-bold tabular-nums', sum.confirmed === sum.total ? 'text-emerald-600' : 'text-slate-500')}
            title={`${sum.confirmed} of ${sum.total} confirmed`}>
            {sum.confirmed}/{sum.total}
          </span>
        </div>
      )}

      {canEdit && (
        <>
          <button ref={btnRef} type="button" onClick={() => setOpen(o => !o)}
            title="Add a VN service to this movement"
            className={cn(
              'inline-flex items-center gap-0.5 rounded-full border border-dashed px-1.5 py-0.5 text-[10px] font-semibold transition-colors',
              open ? 'border-indigo-400 bg-indigo-50 text-indigo-700' : 'border-indigo-200 text-indigo-500 hover:border-indigo-400 hover:bg-indigo-50',
            )}>
            <Plus className="h-3 w-3" />{live.length ? '' : 'Add'}
          </button>
          {!live.length && suggestions.map(sg => {
            const Icon = KIND_ICON[sg.kind]
            return (
              <button key={sg.kind} type="button" onClick={() => onAction({ type: 'add', kind: sg.kind })}
                title={`Suggested: ${KIND_CONFIG[sg.kind].label} — ${sg.reason}. Click to add.`}
                className={cn('inline-flex items-center gap-0.5 rounded-full border px-1.5 py-0.5 text-[10px] font-semibold hover:shadow-sm', KIND_CONFIG[sg.kind].tone.chip)}>
                <Sparkles className="h-2.5 w-2.5" /><Icon className="h-3 w-3" />
              </button>
            )
          })}
          {open && (
            <QuickMenu anchor={btnRef.current} bookingRef={bookingRef} movement={movement}
              suggested={suggestions.map(s => s.kind)} hasServices={live.length > 0} toAsk={toAsk}
              onClose={() => setOpen(false)}
              onPick={a => { setOpen(false); onAction(a) }} />
          )}
        </>
      )}
      {!canEdit && !live.length && <span className="text-[10px] text-slate-300">—</span>}
    </div>
  )
}

function QuickMenu({ anchor, bookingRef, movement, suggested, hasServices, toAsk, onClose, onPick }: {
  anchor: HTMLElement | null
  bookingRef: string
  movement: MovementContext & { id: string }
  suggested: ServiceKind[]
  hasServices: boolean
  toAsk: number
  onClose: () => void
  onPick: (a: VnDeskAction) => void
}) {
  const boxRef = useRef<HTMLDivElement>(null)
  const [pos, setPos] = useState<{ top: number; left: number } | null>(null)

  useLayoutEffect(() => {
    if (!anchor) return
    const r = anchor.getBoundingClientRect()
    const w = 300, h = 290
    const left = Math.max(8, Math.min(r.left - 120, window.innerWidth - w - 8))
    const top = r.bottom + 6 + h > window.innerHeight ? Math.max(8, r.top - h - 6) : r.bottom + 6
    setPos({ top, left })
  }, [anchor])

  useEffect(() => {
    const down = (e: MouseEvent) => {
      if (boxRef.current?.contains(e.target as Node) || anchor?.contains(e.target as Node)) return
      onClose()
    }
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
      const n = Number(e.key)
      if (n >= 1 && n <= SERVICE_KINDS.length) { e.preventDefault(); onPick({ type: 'add', kind: SERVICE_KINDS[n - 1] }) }
    }
    const scroll = () => onClose()
    document.addEventListener('mousedown', down)
    document.addEventListener('keydown', key)
    window.addEventListener('scroll', scroll, true)
    return () => {
      document.removeEventListener('mousedown', down)
      document.removeEventListener('keydown', key)
      window.removeEventListener('scroll', scroll, true)
    }
  }, [anchor, onClose, onPick])

  if (!pos || typeof document === 'undefined') return null
  const where = [movement.fromPoint, movement.toPoint].filter(Boolean).join(' → ') || movement.location || ''

  return createPortal(
    <div ref={boxRef} style={{ top: pos.top, left: pos.left }}
      className="fixed z-[60] w-[300px] overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl ring-1 ring-black/5 animate-in fade-in zoom-in-95">
      <div className="flex items-start gap-2 bg-gradient-to-r from-indigo-600 to-violet-600 px-3 py-2.5 text-white">
        <div className="min-w-0 flex-1">
          <p className="text-[10px] font-semibold uppercase tracking-wider text-indigo-100">Add VN service · {bookingRef}</p>
          <p className="truncate text-xs font-semibold">{where || 'This movement'}</p>
          <p className="text-[10px] text-indigo-100">{movement.date}</p>
        </div>
        <button type="button" onClick={onClose} className="rounded p-0.5 text-indigo-100 hover:bg-white/15 hover:text-white">
          <X className="h-3.5 w-3.5" />
        </button>
      </div>

      <div className="grid grid-cols-5 gap-1.5 p-2.5">
        {SERVICE_KINDS.map((k, i) => {
          const Icon = KIND_ICON[k]
          const cfg = KIND_CONFIG[k]
          const hint = suggested.includes(k)
          return (
            <button key={k} type="button" onClick={() => onPick({ type: 'add', kind: k })}
              title={`${cfg.label} (${i + 1})`}
              className={cn(
                'group relative flex flex-col items-center gap-1 rounded-xl border px-1 py-2 text-[10px] font-semibold transition-all hover:-translate-y-0.5 hover:shadow-md',
                cfg.tone.chip, hint && 'ring-2 ring-offset-1 ' + cfg.tone.ring,
              )}>
              {hint && <Sparkles className="absolute -right-1 -top-1 h-3 w-3 text-violet-500" />}
              <span className={cn('flex h-7 w-7 items-center justify-center rounded-lg', cfg.tone.tile)}>
                <Icon className={cn('h-4 w-4', cfg.tone.icon)} />
              </span>
              <span className="leading-none">{k === 'TICKET' ? 'Tickets' : k === 'DAY_CRUISE' ? 'Cruise' : cfg.label}</span>
              <span className="absolute left-1 top-0.5 text-[8px] font-bold opacity-40">{i + 1}</span>
            </button>
          )
        })}
      </div>
      {suggested.length > 0 && (
        <p className="-mt-1 px-3 pb-1.5 text-[10px] text-violet-600">
          <Sparkles className="mr-0.5 inline h-2.5 w-2.5" />Suggested from the movement: {suggested.map(k => KIND_CONFIG[k].label).join(', ')}
        </p>
      )}

      <div className="space-y-0.5 border-t border-slate-100 p-1.5">
        <MenuRow icon={CalendarRange} tone="text-violet-600" label="Same service on several days"
          hint="One supplier, one email for all of this file's days"
          onClick={() => onPick({ type: 'bulk' })} />
        {hasServices && (
          <MenuRow icon={toAsk ? Mail : Repeat2} tone="text-teal-600"
            label={toAsk ? `Request ${toAsk} from supplier${toAsk === 1 ? '' : 's'}` : 'Supplier requests'}
            hint="Email, answers, reassign"
            onClick={() => onPick({ type: 'requests' })} />
        )}
        <a href={`/dashboard/bookings/${encodeURIComponent(bookingRef)}/agenda`} target="_blank" rel="noreferrer"
          className="flex items-center gap-2 rounded-lg px-2 py-1.5 text-[11px] text-slate-500 hover:bg-slate-50">
          <ExternalLink className="h-3.5 w-3.5" /> Open the agenda
        </a>
      </div>
    </div>,
    document.body,
  )
}

function MenuRow({ icon: Icon, tone, label, hint, onClick }: {
  icon: typeof Plus; tone: string; label: string; hint: string; onClick: () => void
}) {
  return (
    <button type="button" onClick={onClick}
      className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left hover:bg-slate-50">
      <Icon className={cn('h-3.5 w-3.5 flex-shrink-0', tone)} />
      <span className="min-w-0">
        <span className="block text-[11px] font-semibold text-slate-700">{label}</span>
        <span className="block text-[10px] text-slate-400">{hint}</span>
      </span>
    </button>
  )
}
