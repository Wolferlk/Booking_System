'use client'

/**
 * VN Services board — the whole trip's suppliers at a glance, above the chart.
 *
 *   Timeline     every service, day by day, in time order
 *   By supplier  one card per supplier with a combined "LỊCH TRÌNH" request
 *                (copy / WhatsApp / email) and "mark all requested"
 *   Unplaced     services whose movement left the chart — move or remove
 *
 * Reads the same state as the movement strips; nothing is sent from here.
 */
import { useEffect, useMemo, useState } from 'react'
import { toast } from 'sonner'
import {
  AlertTriangle, CalendarDays, CalendarRange, CheckCircle2, ChevronDown, ChevronUp, ClipboardCopy, Eye, Layers, Loader2, Mail,
  MessageCircle, RefreshCw, Reply, Send, Store, Trash2, XCircle,
} from 'lucide-react'
import { cn } from '@/lib/utils'
import { to12h } from '@/lib/clock-time'
import {
  KIND_CONFIG, REQUEST_STATUS_CONFIG, SERVICE_KINDS, buildSupplierSchedule, formatMoney, longDate, summarise, whatsappLink,
  type BookingContext, type ServiceKind, type VnService,
} from '@/lib/vn-services/shared'
import { KIND_ICON, KindTile, ProgressRing, ReadinessBar, StatusPill, SupplierAnswer } from './parts'
import type { VnServicesState } from './use-vn-services'
import type { SendTarget } from './request-panel'

const ago = (iso: string) => {
  const m = Math.round((Date.now() - new Date(iso).getTime()) / 60_000)
  return m < 1 ? 'just now' : m < 60 ? `${m} min ago` : m < 1440 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} d ago`
}

export interface BoardMovement { id?: string; date: string; location?: string | null; toPoint?: string | null }

interface Props {
  state: VnServicesState
  booking: BookingContext
  movements: BoardMovement[]
  canEdit: boolean
  onOpen: (s: VnService) => void
  /** Open the "email booking request" dialog for one supplier. */
  onSendEmail?: (t: SendTarget) => void
  /** Same service on several days, one supplier, one email. */
  onBulk?: () => void
}

type Tab = 'timeline' | 'supplier' | 'unplaced'
const OPEN_KEY = 'vn-services-board-open'

const movementLabel = (m: BoardMovement | undefined) =>
  m ? `${longDate(m.date)} · ${(m.toPoint || m.location || 'Movement').slice(0, 70)}` : 'Not on the chart'

export default function ServicesBoard({ state, booking, movements, canEdit, onOpen, onSendEmail, onBulk }: Props) {
  const [open, setOpen] = useState(true)
  const [tab, setTab] = useState<Tab>('timeline')
  const [kindFilter, setKindFilter] = useState<ServiceKind | null>(null)
  const [busy, setBusy] = useState<string | null>(null)

  useEffect(() => {
    const v = typeof window !== 'undefined' ? window.localStorage.getItem(OPEN_KEY) : null
    if (v !== null) setOpen(v === '1')
  }, [])
  const toggle = () => setOpen(o => {
    window.localStorage.setItem(OPEN_KEY, o ? '0' : '1')
    return !o
  })

  const byId = useMemo(() => new Map(movements.filter(m => m.id).map(m => [m.id!, m])), [movements])
  const sum = summarise(state.all)
  const shown = state.all.filter(s => !kindFilter || s.kind === kindFilter)

  const days = useMemo(() => {
    const map = new Map<string, VnService[]>()
    for (const s of shown) map.set(s.serviceDate, [...(map.get(s.serviceDate) ?? []), s])
    return Array.from(map.entries()).sort(([a], [b]) => a.localeCompare(b))
  }, [shown])

  const suppliers = useMemo(() => {
    const map = new Map<string, VnService[]>()
    for (const s of shown.filter(x => x.status !== 'CANCELLED')) {
      const key = s.providerName?.trim() || ''
      map.set(key, [...(map.get(key) ?? []), s])
    }
    return Array.from(map.entries()).sort(([a], [b]) => (a ? 0 : 1) - (b ? 0 : 1) || a.localeCompare(b))
  }, [shown])

  if (!state.enabled) return null

  async function markAllRequested(list: VnService[]) {
    const todo = list.filter(s => s.status === 'PLANNED')
    if (!todo.length) { toast.info('Nothing planned left for this supplier'); return }
    setBusy('bulk')
    for (const s of todo) await state.setStatus(s.id, 'REQUESTED')
    setBusy(null)
  }

  const copy = (text: string) => navigator.clipboard.writeText(text).then(() => toast.success('Copied — paste it to the supplier')).catch(() => toast.error('Could not copy'))

  return (
    <section className="overflow-hidden rounded-2xl border border-indigo-100 bg-white shadow-sm">
      {/* Header */}
      <div className="relative flex flex-wrap items-center gap-4 bg-gradient-to-r from-indigo-600 via-violet-600 to-fuchsia-600 px-5 py-4 text-white">
        <div className="flex items-center gap-3">
          <span className="flex h-11 w-11 items-center justify-center rounded-xl bg-white/15 ring-1 ring-white/25 backdrop-blur">
            <Layers className="h-5 w-5" />
          </span>
          <div>
            <h3 className="text-base font-bold leading-tight">VN Services</h3>
            <p className="text-xs text-white/75">Transport · Restaurants · Hotels · Day cruises · Tickets</p>
          </div>
        </div>

        {state.installed && sum.total > 0 && (
          <div className="flex items-center gap-4">
            <div className="rounded-full bg-white p-0.5"><ProgressRing pct={sum.pct} size={52} /></div>
            <div className="text-xs leading-5">
              <p><span className="font-bold">{sum.confirmed}</span> confirmed</p>
              <p className="text-white/80"><span className="font-bold text-white">{sum.requested}</span> requested · <span className="font-bold text-white">{sum.planned}</span> planned</p>
            </div>
            {(sum.costVnd > 0 || sum.costUsd > 0) && (
              <div className="hidden rounded-xl bg-white/10 px-3 py-1.5 text-xs ring-1 ring-white/20 md:block">
                <p className="text-white/70">Supplier cost</p>
                <p className="font-bold">{[sum.costVnd ? formatMoney(sum.costVnd, 'VND') : null, sum.costUsd ? formatMoney(sum.costUsd, 'USD') : null].filter(Boolean).join(' + ')}</p>
              </div>
            )}
          </div>
        )}

        <div className="ml-auto flex items-center gap-1.5">
          {canEdit && onBulk && state.installed && (
            <button onClick={onBulk} title="Same service on several days — one supplier, one email"
              className="flex items-center gap-1.5 rounded-lg bg-white px-3 py-1.5 text-xs font-bold text-violet-700 shadow-sm hover:bg-violet-50">
              <CalendarRange className="h-3.5 w-3.5" />Several days · 1 email
            </button>
          )}
          <button onClick={() => void state.reload()} title="Refresh"
            className="rounded-lg p-2 text-white/80 hover:bg-white/15 hover:text-white">
            {state.loading ? <Loader2 className="h-4 w-4 animate-spin" /> : <RefreshCw className="h-4 w-4" />}
          </button>
          <button onClick={toggle} className="flex items-center gap-1 rounded-lg bg-white/15 px-2.5 py-1.5 text-xs font-semibold hover:bg-white/25">
            {open ? <>Hide <ChevronUp className="h-3.5 w-3.5" /></> : <>Show <ChevronDown className="h-3.5 w-3.5" /></>}
          </button>
        </div>
      </div>

      {open && (
        !state.installed ? (
          <div className="flex items-start gap-3 p-5 text-sm text-slate-600">
            <AlertTriangle className="mt-0.5 h-4 w-4 flex-shrink-0 text-amber-500" />
            <p>
              VN services are not set up on this database yet. Once <code className="rounded bg-slate-100 px-1 text-xs">prisma/sql/apply-vn-agenda-services.sh</code> has
              been run, every movement gets <b>+ Transport · Restaurant · Hotel · Day Cruise · Tickets</b>. Nothing else on this page is affected.
            </p>
          </div>
        ) : (
          <div className="p-4">
            {/* All parts done? */}
            {sum.total > 0 && (sum.confirmed === sum.total ? (
              <div className="mb-3 flex items-center gap-3 rounded-xl bg-gradient-to-r from-emerald-500 to-teal-500 px-4 py-3 text-white shadow-sm">
                <CheckCircle2 className="h-6 w-6 flex-shrink-0" />
                <div>
                  <p className="text-sm font-bold">All parts confirmed</p>
                  <p className="text-xs text-white/85">Every transport, restaurant, hotel, cruise and ticket on this trip is confirmed by its supplier.</p>
                </div>
              </div>
            ) : (() => {
              const waiting = state.all.filter(x => x.status === 'PLANNED' || x.status === 'REQUESTED')
              const declined = waiting.filter(x => state.responses[x.id]?.answer === 'DECLINED')
              const who = Array.from(new Set(waiting.map(x => x.providerName || 'no supplier'))).slice(0, 4)
              return (
                <div className={cn('mb-3 flex flex-wrap items-center gap-x-3 gap-y-1 rounded-xl border px-4 py-2.5 text-xs',
                  declined.length ? 'border-rose-200 bg-rose-50 text-rose-800' : 'border-amber-200 bg-amber-50 text-amber-800')}>
                  {declined.length ? <XCircle className="h-4 w-4" /> : <AlertTriangle className="h-4 w-4" />}
                  <span className="font-semibold">
                    {waiting.length} part{waiting.length === 1 ? '' : 's'} not confirmed yet
                    {declined.length ? ` · ${declined.length} declined by the supplier` : ''}
                  </span>
                  <span className="text-[11px] opacity-80">waiting on {who.join(', ')}{waiting.length > 4 ? '…' : ''}</span>
                  {suppliers.some(([n]) => n) && (
                    <button onClick={() => setTab('supplier')} className="ml-auto rounded-full bg-white/70 px-2.5 py-1 font-semibold hover:bg-white">
                      Email suppliers →
                    </button>
                  )}
                </div>
              )
            })())}

            {/* Kind tiles */}
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-5">
              {SERVICE_KINDS.map(kind => {
                const k = KIND_CONFIG[kind]
                const list = state.all.filter(s => s.kind === kind && s.status !== 'CANCELLED')
                const conf = list.filter(s => s.status === 'CONFIRMED').length
                const on = kindFilter === kind
                return (
                  <button key={kind} type="button" onClick={() => setKindFilter(on ? null : kind)}
                    className={cn('flex items-center gap-2.5 rounded-xl border p-2.5 text-left transition-all',
                      on ? cn('ring-2', k.tone.ring, k.tone.soft, 'border-transparent') : 'border-slate-100 hover:border-slate-200 hover:bg-slate-50')}>
                    <KindTile kind={kind} />
                    <span className="min-w-0 flex-1">
                      <span className="block text-xs font-semibold text-slate-700">{k.plural}</span>
                      <span className="block text-[11px] text-slate-500">{list.length ? `${conf}/${list.length} confirmed` : 'none yet'}</span>
                      {list.length > 0 && (
                        <ReadinessBar className="mt-1"
                          confirmed={conf}
                          requested={list.filter(s => s.status === 'REQUESTED').length}
                          planned={list.filter(s => s.status === 'PLANNED').length} />
                      )}
                    </span>
                  </button>
                )
              })}
            </div>

            {/* Tabs */}
            <div className="mt-4 flex items-center gap-1 border-b border-slate-100">
              {([
                ['timeline', 'Timeline', CalendarDays],
                ['supplier', 'By supplier', Store],
                ...(state.unplaced.length ? [['unplaced', `Not on a movement (${state.unplaced.length})`, AlertTriangle]] : []),
              ] as [Tab, string, typeof CalendarDays][]).map(([id, label, Icon]) => (
                <button key={id} onClick={() => setTab(id)}
                  className={cn('-mb-px flex items-center gap-1.5 border-b-2 px-3 py-2 text-xs font-semibold transition-colors',
                    tab === id ? 'border-indigo-600 text-indigo-700' : 'border-transparent text-slate-500 hover:text-slate-700',
                    id === 'unplaced' && 'text-amber-600')}>
                  <Icon className="h-3.5 w-3.5" />{label}
                </button>
              ))}
              {kindFilter && (
                <button onClick={() => setKindFilter(null)} className="ml-auto rounded-full bg-slate-100 px-2 py-0.5 text-[11px] text-slate-600 hover:bg-slate-200">
                  {KIND_CONFIG[kindFilter].plural} only ✕
                </button>
              )}
            </div>

            {/* Timeline */}
            {tab === 'timeline' && (
              days.length === 0 ? (
                <p className="py-8 text-center text-sm text-slate-400">
                  Nothing booked yet. Use <b>+ Transport · Restaurant · Hotel · Day Cruise · Tickets</b> on any movement below.
                </p>
              ) : (
                <ol className="relative mt-4 space-y-4 border-l-2 border-indigo-100 pl-5">
                  {days.map(([date, list]) => (
                    <li key={date} className="relative">
                      <span className="absolute -left-[27px] top-0.5 h-3.5 w-3.5 rounded-full border-2 border-white bg-indigo-500 shadow" />
                      <p className="mb-1.5 text-xs font-bold text-slate-700">{longDate(date)}</p>
                      <div className="space-y-1.5">
                        {list.map(s => {
                          const Icon = KIND_ICON[s.kind]
                          return (
                            <button key={s.id} type="button" onClick={() => onOpen(s)}
                              className={cn('flex w-full flex-wrap items-center gap-x-3 gap-y-1 rounded-xl border border-slate-100 bg-white px-3 py-2 text-left text-xs transition-all hover:border-indigo-200 hover:shadow-sm',
                                s.status === 'CANCELLED' && 'opacity-50')}>
                              <span className="w-16 font-mono text-[11px] text-slate-500">{s.timeFrom ? to12h(s.timeFrom) : '—'}</span>
                              <Icon className={cn('h-4 w-4', KIND_CONFIG[s.kind].tone.icon)} />
                              <span className={cn('min-w-0 flex-1 truncate font-semibold text-slate-800', s.status === 'CANCELLED' && 'line-through')}>
                                {s.kind === 'TICKET' && s.quantity > 1 ? `${s.quantity}× ` : ''}{s.title}
                                {s.kind === 'HOTEL' && s.endDate ? <span className="font-normal text-slate-500"> · until {longDate(s.endDate)}</span> : null}
                              </span>
                              <span className="max-w-[180px] truncate text-slate-500">{s.providerName || <i className="text-amber-600">no supplier</i>}</span>
                              {s.costAmount !== null && <span className="text-slate-500">{formatMoney(s.costAmount, s.currency)}</span>}
                              <SupplierAnswer r={state.responses[s.id]} />
                              <StatusPill status={s.status} />
                              <span className="w-full truncate pl-[76px] text-[10px] text-slate-400">
                                on {movementLabel(s.agendaItemId ? byId.get(s.agendaItemId) : undefined)}
                              </span>
                            </button>
                          )
                        })}
                      </div>
                    </li>
                  ))}
                </ol>
              )
            )}

            {/* By supplier */}
            {tab === 'supplier' && (
              suppliers.length === 0 ? (
                <p className="py-8 text-center text-sm text-slate-400">No suppliers yet.</p>
              ) : (
                <div className="mt-4 grid grid-cols-1 gap-3 lg:grid-cols-2">
                  {suppliers.map(([name, list]) => {
                    const contact = list.find(s => s.contactPhone || s.contactEmail)
                    const text = name ? buildSupplierSchedule(name, list, booking) : ''
                    const wa = name ? whatsappLink(contact?.contactPhone, text) : null
                    const s = summarise(list)
                    const reqs = state.requests.filter(r => r.providerName === name)
                    const latest = reqs[0]
                    const all = state.all.filter(x => (x.providerName?.trim() || '') === name)
                    return (
                      <div key={name || '—'} className={cn('rounded-xl border p-3', name ? 'border-slate-200' : 'border-dashed border-amber-300 bg-amber-50/40')}>
                        <div className="flex items-start gap-2">
                          <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-slate-100 text-sm font-bold text-slate-600">
                            {name ? name.slice(0, 1).toUpperCase() : '?'}
                          </span>
                          <div className="min-w-0 flex-1">
                            <p className="truncate text-sm font-bold text-slate-800">{name || 'No supplier chosen yet'}</p>
                            <p className="truncate text-[11px] text-slate-500">
                              {[contact?.contactName, contact?.contactPhone, contact?.contactEmail].filter(Boolean).join(' · ') || `${list.length} service${list.length === 1 ? '' : 's'}`}
                            </p>
                          </div>
                          <span className="text-[11px] text-slate-500">{s.confirmed}/{s.total} ✓</span>
                        </div>
                        {latest && (
                          <div className="mt-2 space-y-1 rounded-lg bg-slate-50 px-2.5 py-2 text-[11px]">
                            <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                              <span className={cn('rounded-full border px-2 py-px font-semibold', REQUEST_STATUS_CONFIG[latest.status].chip)}>
                                {REQUEST_STATUS_CONFIG[latest.status].label}
                              </span>
                              <span className="text-slate-500">
                                <Mail className="mr-0.5 inline h-3 w-3" />{ago(latest.sentAt)}{latest.sentByName ? ` by ${latest.sentByName}` : ''}
                                {reqs.length > 1 ? ` · ${reqs.length} emails` : ''}
                              </span>
                              {latest.openedAt && <span className="text-sky-600"><Eye className="mr-0.5 inline h-3 w-3" />link opened</span>}
                              {latest.respondedAt && <span className="text-emerald-700">answered by {latest.responderName} · {ago(latest.respondedAt)}</span>}
                            </div>
                            {latest.status === 'FAILED' && latest.error && <p className="text-rose-600">{latest.error}</p>}
                            {latest.lastReply && (
                              <p className="text-slate-600" title={latest.lastReply.snippet}>
                                <Reply className="mr-0.5 inline h-3 w-3 text-indigo-500" />
                                <b>{latest.replyCount} email repl{latest.replyCount === 1 ? 'y' : 'ies'}</b> · {latest.lastReply.from}, {ago(latest.lastReply.at)}:
                                <span className="italic"> “{latest.lastReply.snippet.slice(0, 140)}{latest.lastReply.snippet.length > 140 ? '…' : ''}”</span>
                                {canEdit && <span className="text-slate-400"> — mark the parts Confirmed if this confirms them.</span>}
                              </p>
                            )}
                          </div>
                        )}
                        <ul className="mt-2 space-y-1">
                          {list.map(x => {
                            const Icon = KIND_ICON[x.kind]
                            return (
                              <li key={x.id}>
                                <button type="button" onClick={() => onOpen(x)} className="flex w-full items-center gap-2 rounded-lg px-1.5 py-1 text-left text-xs hover:bg-slate-50">
                                  <Icon className={cn('h-3.5 w-3.5', KIND_CONFIG[x.kind].tone.icon)} />
                                  <span className="w-24 text-slate-500">{longDate(x.serviceDate).replace(/ \d{4}$/, '')}</span>
                                  <span className="min-w-0 flex-1 truncate text-slate-700">{x.title}</span>
                                  <SupplierAnswer r={state.responses[x.id]} />
                                  <StatusPill status={x.status} />
                                </button>
                              </li>
                            )
                          })}
                        </ul>
                        {name && (
                          <div className="mt-2 flex flex-wrap gap-1.5 border-t border-slate-100 pt-2">
                            <button onClick={() => copy(text)} className="flex items-center gap-1 rounded-lg bg-slate-900 px-2.5 py-1.5 text-[11px] font-semibold text-white hover:bg-slate-700">
                              <ClipboardCopy className="h-3 w-3" /> Copy LỊCH TRÌNH
                            </button>
                            {wa && (
                              <a href={wa} target="_blank" rel="noreferrer" className="flex items-center gap-1 rounded-lg bg-emerald-500 px-2.5 py-1.5 text-[11px] font-semibold text-white hover:bg-emerald-600">
                                <MessageCircle className="h-3 w-3" /> WhatsApp
                              </a>
                            )}
                            {canEdit && onSendEmail && state.requestsInstalled && (
                              <button onClick={() => onSendEmail({ providerName: name, services: all })}
                                className="flex items-center gap-1 rounded-lg bg-sky-600 px-2.5 py-1.5 text-[11px] font-semibold text-white hover:bg-sky-700">
                                <Mail className="h-3 w-3" /> {latest ? 'Remind / send again' : 'Send email'}
                              </button>
                            )}
                            {canEdit && s.planned > 0 && (
                              <button onClick={() => markAllRequested(list)} disabled={busy === 'bulk'}
                                className="ml-auto flex items-center gap-1 rounded-lg border border-amber-300 bg-amber-50 px-2.5 py-1.5 text-[11px] font-semibold text-amber-800 hover:bg-amber-100">
                                {busy === 'bulk' ? <Loader2 className="h-3 w-3 animate-spin" /> : <Send className="h-3 w-3" />}
                                Mark {s.planned} requested
                              </button>
                            )}
                          </div>
                        )}
                      </div>
                    )
                  })}
                </div>
              )
            )}

            {/* Unplaced */}
            {tab === 'unplaced' && (
              <div className="mt-4 space-y-2">
                <p className="text-xs text-slate-500">
                  These were booked on a movement that is no longer on the chart (it was deleted or its date changed). They are kept, not lost: move each one to a movement or remove it.
                </p>
                {state.unplaced.map(s => (
                  <div key={s.id} className="flex flex-wrap items-center gap-2 rounded-xl border border-amber-200 bg-amber-50/50 p-2.5 text-xs">
                    <KindTile kind={s.kind} size="sm" />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate font-semibold text-slate-800">{s.title}</span>
                      <span className="block truncate text-[11px] text-slate-500">was on {longDate(s.itemDate)} · {s.itemActivity ?? '—'}{s.providerName ? ` · ${s.providerName}` : ''}</span>
                    </span>
                    <StatusPill status={s.status} />
                    {canEdit && (
                      <>
                        <select defaultValue="" disabled={busy === s.id}
                          onChange={async e => {
                            if (!e.target.value) return
                            setBusy(s.id); await state.move(s.id, e.target.value); setBusy(null)
                          }}
                          className="max-w-[260px] rounded-lg border border-slate-200 bg-white px-2 py-1 text-xs">
                          <option value="">Move to movement…</option>
                          {movements.filter(m => m.id).map(m => <option key={m.id} value={m.id}>{movementLabel(m)}</option>)}
                        </select>
                        <button onClick={async () => { setBusy(s.id); await state.remove(s.id); setBusy(null) }} disabled={busy === s.id}
                          className="rounded-lg p-1.5 text-slate-400 hover:bg-rose-50 hover:text-rose-600" title="Remove">
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        )
      )}
    </section>
  )
}
