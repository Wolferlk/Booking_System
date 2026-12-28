'use client'

/**
 * MC Report → click a movement's Tickets cell → this drawer.
 *
 * The movement as a ticket stub at the top, then:
 *   1. tickets on this movement, each with its files (upload right here),
 *   2. the booking's tickets that are on no movement yet — the AI reads the
 *      movements and says which belong here (one tap to place),
 *   3. a quick "add a ticket for this movement" form.
 * Purchase / issue / Accounts steps stay on the full Tickets page (linked).
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import Link from 'next/link'
import { useSession } from 'next-auth/react'
import { toast } from 'sonner'
import {
  X, Ticket as TicketIcon, Sparkles, Loader2, Plus, ExternalLink, CheckCircle2, Footprints,
  Clock, Users, ArrowRight, CalendarDays, Undo2, Wand2, FileText,
} from 'lucide-react'
import type { UserRole } from '@prisma/client'
import { hasPermission } from '@/lib/rbac'
import { normalizeUploadUrl } from '@/lib/upload-path'
import TicketFilesPanel, { type TicketExtraFile } from '@/components/tickets/ticket-files-panel'
import type { TicketDayMovement, TicketDaySuggestion, MovementTicketStat } from '@/lib/ticket-days-match'
import PackageChip from '@/components/tickets/package-chip'
import {
  MovementDaySelect, SuggestionLine, computeTicketStats, isUploaded, movementLabel, movementWhat, shortDay,
} from '@/components/tickets/movement-day'

export interface DrawerMovement {
  id: string
  bookingRef: string
  date: string
  location: string | null
  fromPoint: string | null
  toPoint: string | null
  details: string | null
  paxAdults: number
  paxChildren: number
  leadGuest?: string | null
}

interface DrawerTicket {
  id: string
  type: string
  notes?: string | null
  qty: number
  category: string | null
  status: string
  activated: boolean
  agendaItemId: string | null
  fileUrl: string | null
  fileName: string | null
  costPerUnit: string | null
  currency: string
  onGround?: boolean
  extraFiles?: TicketExtraFile[]
  pnlLine: { activity: string; category: string } | null
}

const CATEGORIES = ['TICKETS', 'CRUISE', 'WATER', 'GUIDES', 'MEALS', 'TRANSPORT', 'OTHER']
const FILE_ROLES = ['GT_USER', 'GT_VN_USER', 'SUPER_ADMIN', 'ULTRA_SUPER_ADMIN']

interface Props {
  movement: DrawerMovement | null
  onClose: () => void
  /** Fresh counts for every movement of the booking, after any change. */
  onStatsChange?: (bookingRef: string, byItem: Record<string, MovementTicketStat>, unplaced: number) => void
}

// ─── Upload ring ───────────────────────────────────────────────────────────

function Ring({ done, total }: { done: number; total: number }) {
  const r = 22, c = 2 * Math.PI * r
  const pct = total ? done / total : 0
  const tone = total === 0 ? '#cbd5e1' : pct >= 1 ? '#10b981' : pct > 0 ? '#f59e0b' : '#f43f5e'
  return (
    <div className="relative h-14 w-14 shrink-0">
      <svg viewBox="0 0 56 56" className="h-14 w-14 -rotate-90">
        <circle cx="28" cy="28" r={r} fill="none" stroke="#e2e8f0" strokeWidth="6" />
        <circle cx="28" cy="28" r={r} fill="none" stroke={tone} strokeWidth="6" strokeLinecap="round"
          strokeDasharray={`${c * pct} ${c}`} className="transition-all duration-700" />
      </svg>
      <span className="absolute inset-0 flex items-center justify-center text-sm font-black tabular-nums text-slate-800">
        {done}<span className="text-slate-400 font-semibold">/{total}</span>
      </span>
    </div>
  )
}

function StatusPill({ t }: { t: DrawerTicket }) {
  if (isUploaded(t)) return <span className="inline-flex items-center gap-1 rounded-full bg-emerald-100 px-2 py-0.5 text-[10px] font-bold text-emerald-700"><CheckCircle2 className="h-3 w-3" />Uploaded</span>
  if (t.onGround) return <span className="inline-flex items-center gap-1 rounded-full bg-teal-100 px-2 py-0.5 text-[10px] font-bold text-teal-700"><Footprints className="h-3 w-3" />On Ground</span>
  return <span className="inline-flex items-center gap-1 rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-bold text-amber-700"><Clock className="h-3 w-3" />Waiting for file</span>
}

// ─── Drawer ────────────────────────────────────────────────────────────────

export default function MovementTicketsDrawer({ movement, onClose, onStatsChange }: Props) {
  const { data: session } = useSession()
  const role = session?.user?.role as UserRole | undefined
  const canCreate = role ? hasPermission(role, 'ticket:create') : false
  const canFiles  = role ? FILE_ROLES.includes(role) : false

  const [mounted, setMounted]       = useState(false)
  const [visible, setVisible]       = useState(false)
  const [loading, setLoading]       = useState(true)
  const [tickets, setTickets]       = useState<DrawerTicket[]>([])
  const [movements, setMovements]   = useState<TicketDayMovement[]>([])
  const [canPlace, setCanPlace]     = useState(false)
  const [busy, setBusy]             = useState<string | null>(null)
  const [suggestions, setSuggestions] = useState<Record<string, TicketDaySuggestion>>({})
  const [thinking, setThinking]     = useState(false)
  const askedRef = useRef<string | null>(null)
  // Held in a ref so a parent passing a fresh callback each render cannot re-trigger loading.
  const statsCbRef = useRef(onStatsChange)
  statsCbRef.current = onStatsChange

  const [addOpen, setAddOpen] = useState(false)
  const [form, setForm] = useState({ type: '', category: 'TICKETS', qty: '1', costPerUnit: '', currency: 'USD', notes: '' })
  const [adding, setAdding] = useState(false)

  const ref = movement?.bookingRef
  const here = movement?.id

  useEffect(() => { setMounted(true) }, [])

  // Slide in / out.
  useEffect(() => {
    if (!movement) { setVisible(false); return }
    const id = requestAnimationFrame(() => setVisible(true))
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }
    document.addEventListener('keydown', onKey)
    return () => { cancelAnimationFrame(id); document.removeEventListener('keydown', onKey) }
  }, [movement, onClose])

  const load = useCallback(async () => {
    if (!ref) return
    try {
      const [tRes, mRes] = await Promise.all([
        fetch(`/api/tickets?bookingRef=${encodeURIComponent(ref)}`).then(r => r.json()),
        fetch(`/api/bookings/${encodeURIComponent(ref)}/ticket-days`).then(r => r.json()),
      ])
      if (!tRes.success) throw new Error(tRes.error || 'Could not load tickets')
      const list = (tRes.data ?? []) as DrawerTicket[]
      setTickets(list)
      if (mRes.success) { setMovements(mRes.data.movements ?? []); setCanPlace(!!mRes.data.canPlace) }
      const stats = computeTicketStats(list)
      statsCbRef.current?.(ref, stats.byItem, stats.unplaced)
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not load tickets')
    } finally {
      setLoading(false)
    }
  }, [ref])

  // New movement → fresh state.
  useEffect(() => {
    if (!movement) return
    setLoading(true); setTickets([]); setSuggestions({}); setAddOpen(false)
    setForm({ type: '', category: 'TICKETS', qty: String(Math.max(1, movement.paxAdults + movement.paxChildren)), costPerUnit: '', currency: 'USD', notes: '' })
    askedRef.current = null
    void load()
  }, [movement, load])

  const active   = useMemo(() => tickets.filter(t => t.activated), [tickets])
  const onHere   = useMemo(() => active.filter(t => t.agendaItemId === here), [active, here])
  const unplaced = useMemo(() => active.filter(t => !t.agendaItemId), [active])
  const movementById = useMemo(() => new Map(movements.map(m => [m.id, m])), [movements])
  const thisMovement = here ? movementById.get(here) : undefined

  const askAi = useCallback(async (ids: string[]) => {
    if (!ref || !ids.length) return
    setThinking(true)
    try {
      const res = await fetch(`/api/bookings/${encodeURIComponent(ref)}/ticket-days`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ticketIds: ids }),
      }).then(r => r.json())
      if (!res.success) throw new Error(res.error)
      const next: Record<string, TicketDaySuggestion> = {}
      for (const s of res.data.suggestions as TicketDaySuggestion[]) next[s.ticketId] = s
      setSuggestions(prev => ({ ...prev, ...next }))
      if (res.data.movements?.length) setMovements(res.data.movements)
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'AI suggestion failed')
    } finally {
      setThinking(false)
    }
  }, [ref])

  // Ask once per opened movement, as soon as there is something to place.
  useEffect(() => {
    if (loading || !canPlace || !here || askedRef.current === here) return
    if (!unplaced.length) return
    askedRef.current = here
    void askAi(unplaced.map(t => t.id))
  }, [loading, canPlace, here, unplaced, askAi])

  async function place(items: { ticketId: string; agendaItemId: string | null }[], quiet = false) {
    if (!ref || !items.length) return
    setBusy(items.length === 1 ? items[0].ticketId : 'bulk')
    try {
      const res = await fetch(`/api/bookings/${encodeURIComponent(ref)}/ticket-days`, {
        method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ placements: items }),
      }).then(r => r.json())
      if (!res.success) throw new Error(res.error)
      if (!quiet) toast.success(res.message || 'Placed')
      await load()
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not place the ticket')
    } finally {
      setBusy(null)
    }
  }

  async function addTicket() {
    if (!ref || !here || !form.type.trim()) return
    setAdding(true)
    try {
      const res = await fetch('/api/tickets', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          bookingRef: ref, agendaItemId: here, type: form.type.trim(), category: form.category,
          qty: Number(form.qty) || 1, costPerUnit: form.costPerUnit || null, currency: form.currency, notes: form.notes || null,
        }),
      }).then(r => r.json())
      if (!res.success) throw new Error(res.error)
      toast.success('Ticket added to this movement — add its files below')
      setForm(f => ({ ...f, type: '', costPerUnit: '', notes: '' }))
      setAddOpen(false)
      await load()
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not add the ticket')
    } finally {
      setAdding(false)
    }
  }

  if (!mounted || !movement) return null

  const uploaded = onHere.filter(isUploaded).length
  const onGround = onHere.filter(t => !isUploaded(t) && t.onGround).length
  const waiting  = onHere.length - uploaded - onGround
  const forHere  = unplaced.filter(t => suggestions[t.id]?.agendaItemId === here)
  const forOther = unplaced.filter(t => { const s = suggestions[t.id]; return s?.agendaItemId && s.agendaItemId !== here })
  const forNone  = unplaced.filter(t => !suggestions[t.id]?.agendaItemId)
  const confidentElsewhere = forOther.filter(t => (suggestions[t.id]?.confidence ?? 0) >= 0.6)

  const ticketName = (t: DrawerTicket) => (
    <div className="min-w-0">
      <p className="truncate text-sm font-semibold text-slate-800" title={t.type}>{t.type}</p>
      <PackageChip notes={t.notes} />
      <p className="text-[11px] text-slate-400">
        {t.qty} × {(t.category ?? t.pnlLine?.category ?? 'OTHER').replace('_', ' ').toLowerCase()}
        {t.costPerUnit ? ` · ${t.currency} ${Number(t.costPerUnit).toLocaleString()}` : ''}
        {t.pnlLine?.activity && t.pnlLine.activity !== t.type ? ` · P&L: ${t.pnlLine.activity}` : ''}
      </p>
    </div>
  )

  return createPortal(
    <div className="fixed inset-0 z-[70]">
      <div
        onClick={onClose}
        className={`absolute inset-0 bg-slate-900/40 backdrop-blur-[2px] transition-opacity duration-300 ${visible ? 'opacity-100' : 'opacity-0'}`}
      />
      <aside
        className={`absolute right-0 top-0 flex h-full w-full max-w-[600px] flex-col bg-slate-50 shadow-2xl transition-transform duration-300 ease-out ${visible ? 'translate-x-0' : 'translate-x-full'}`}
        role="dialog" aria-label="Movement tickets"
      >
        {/* ── Ticket-stub header ── */}
        <div className="relative bg-gradient-to-br from-violet-600 via-fuchsia-600 to-rose-500 px-5 pb-6 pt-4 text-white">
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-widest text-white/80">
              <TicketIcon className="h-4 w-4" /> Movement tickets
            </div>
            <button onClick={onClose} className="rounded-lg p-1 text-white/80 hover:bg-white/15 hover:text-white" title="Close (Esc)">
              <X className="h-5 w-5" />
            </button>
          </div>

          <div className="relative mt-3 flex overflow-visible rounded-2xl bg-white text-slate-800 shadow-lg">
            {/* perforation notches */}
            <span className="absolute -top-2.5 left-[104px] h-5 w-5 rounded-full bg-fuchsia-600" />
            <span className="absolute -bottom-2.5 left-[104px] h-5 w-5 rounded-full bg-fuchsia-600" />
            <div className="flex w-[114px] shrink-0 flex-col items-center justify-center border-r-2 border-dashed border-slate-200 px-3 py-3 text-center">
              <span className="text-[10px] font-bold uppercase tracking-wider text-violet-500">
                {thisMovement ? `Day ${thisMovement.dayNo}` : 'Day'}
              </span>
              <span className="text-lg font-black leading-tight">{shortDay(movement.date).split(' ').slice(1).join(' ')}</span>
              <span className="text-[11px] text-slate-400">{shortDay(movement.date).split(' ')[0]}{thisMovement?.time ? ` · ${thisMovement.time}` : ''}</span>
            </div>
            <div className="min-w-0 flex-1 px-4 py-3">
              <div className="flex items-center gap-2">
                <span className="rounded-md bg-violet-50 px-1.5 py-0.5 font-mono text-[11px] font-bold text-violet-700">{movement.bookingRef}</span>
                {movement.leadGuest && <span className="truncate text-[11px] text-slate-500">{movement.leadGuest}</span>}
                <span className="ml-auto inline-flex items-center gap-1 text-[11px] text-slate-500"><Users className="h-3 w-3" />{movement.paxAdults}A{movement.paxChildren ? ` ${movement.paxChildren}C` : ''}</span>
              </div>
              <p className="mt-1 flex items-center gap-1.5 text-sm font-semibold">
                <span className="truncate">{movement.fromPoint || movement.location || '—'}</span>
                <ArrowRight className="h-3.5 w-3.5 shrink-0 text-slate-400" />
                <span className="truncate">{movement.toPoint || '—'}</span>
              </p>
              {movement.details && (
                <p className="mt-1 line-clamp-3 text-[11px] leading-snug text-slate-500" title={movement.details}>{movement.details}</p>
              )}
            </div>
          </div>
        </div>

        {/* ── Body ── */}
        <div className="flex-1 space-y-5 overflow-y-auto px-5 py-5">
          {loading ? (
            <div className="flex items-center justify-center gap-2 py-16 text-sm text-slate-400">
              <Loader2 className="h-4 w-4 animate-spin" /> Loading tickets…
            </div>
          ) : (
            <>
              {/* Progress */}
              <div className="flex items-center gap-4 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
                <Ring done={uploaded + onGround} total={onHere.length} />
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-bold text-slate-800">
                    {onHere.length === 0
                      ? 'No tickets on this movement yet'
                      : uploaded + onGround === onHere.length
                        ? 'All tickets ready for this movement'
                        : `${waiting} ticket${waiting === 1 ? ' still needs' : 's still need'} a file`}
                  </p>
                  <p className="mt-0.5 flex flex-wrap gap-x-3 text-[11px] text-slate-500">
                    <span><b className="text-emerald-600">{uploaded}</b> uploaded</span>
                    {onGround > 0 && <span><b className="text-teal-600">{onGround}</b> on ground</span>}
                    <span><b className="text-amber-600">{waiting}</b> waiting</span>
                    {unplaced.length > 0 && <span><b className="text-violet-600">{unplaced.length}</b> on no day</span>}
                  </p>
                </div>
              </div>

              {/* 1 — on this movement */}
              <section>
                <h3 className="mb-2 flex items-center gap-2 text-[11px] font-bold uppercase tracking-wider text-slate-500">
                  <CalendarDays className="h-3.5 w-3.5" /> On this movement ({onHere.length})
                </h3>
                {onHere.length === 0 ? (
                  <p className="rounded-xl border border-dashed border-slate-300 bg-white px-4 py-5 text-center text-xs text-slate-400">
                    Nothing placed here yet. {unplaced.length ? 'Pick from the tickets below, or add a new one.' : 'Add a ticket below.'}
                  </p>
                ) : (
                  <div className="space-y-2.5">
                    {onHere.map(t => (
                      <div key={t.id} className={`relative overflow-hidden rounded-xl border bg-white p-3 pl-4 shadow-sm ${isUploaded(t) ? 'border-emerald-200' : t.onGround ? 'border-teal-200' : 'border-amber-200'}`}>
                        <span className={`absolute inset-y-0 left-0 w-1.5 ${isUploaded(t) ? 'bg-emerald-400' : t.onGround ? 'bg-teal-400' : 'bg-amber-400'}`} />
                        <div className="flex items-start gap-3">
                          {ticketName(t)}
                          <div className="ml-auto flex shrink-0 items-center gap-1.5">
                            <StatusPill t={t} />
                            {canPlace && (
                              <button
                                onClick={() => place([{ ticketId: t.id, agendaItemId: null }])}
                                disabled={busy === t.id}
                                className="rounded-md p-1 text-slate-300 hover:bg-slate-100 hover:text-slate-600"
                                title="Take off this movement (the ticket is kept)"
                              >
                                {busy === t.id ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Undo2 className="h-3.5 w-3.5" />}
                              </button>
                            )}
                          </div>
                        </div>
                        {t.fileUrl && (
                          <a href={normalizeUploadUrl(t.fileUrl) ?? t.fileUrl} target="_blank" rel="noopener noreferrer"
                            className="mt-2 inline-flex items-center gap-1 text-[11px] font-medium text-brand-700 hover:underline">
                            <FileText className="h-3 w-3" /> {t.fileName || 'Receipt'}
                          </a>
                        )}
                        <TicketFilesPanel ticketId={t.id} files={t.extraFiles ?? []} canEdit={canFiles} onChanged={() => void load()} />
                        {canPlace && movements.length > 1 && (
                          <div className="mt-2 flex items-center gap-2 text-[11px] text-slate-400">
                            Move to
                            <MovementDaySelect
                              movements={movements} value={t.agendaItemId}
                              onChange={id => id !== t.agendaItemId && place([{ ticketId: t.id, agendaItemId: id }])}
                              disabled={busy === t.id} className="min-w-0 flex-1"
                            />
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </section>

              {/* 2 — unplaced tickets, with the AI's reading */}
              {unplaced.length > 0 && (
                <section className="rounded-2xl border border-violet-200 bg-gradient-to-b from-violet-50 to-white p-4">
                  <div className="mb-3 flex items-center gap-2">
                    <Sparkles className="h-4 w-4 text-violet-600" />
                    <h3 className="text-sm font-bold text-violet-900">Tickets on no day yet ({unplaced.length})</h3>
                    {canPlace && (
                      <button
                        onClick={() => askAi(unplaced.map(t => t.id))}
                        disabled={thinking}
                        className="ml-auto inline-flex items-center gap-1 rounded-lg border border-violet-200 bg-white px-2 py-1 text-[11px] font-semibold text-violet-700 hover:bg-violet-100 disabled:opacity-50"
                        title="Ask the AI again"
                      >
                        {thinking ? <Loader2 className="h-3 w-3 animate-spin" /> : <Wand2 className="h-3 w-3" />} Re-read
                      </button>
                    )}
                  </div>

                  {thinking && Object.keys(suggestions).length === 0 && (
                    <div className="mb-3 flex items-center gap-2 rounded-xl bg-white/70 px-3 py-2 text-xs text-violet-700">
                      <Loader2 className="h-3.5 w-3.5 animate-spin" /> AI is reading every movement’s details, from and to…
                    </div>
                  )}

                  {canPlace && (forHere.length > 1 || confidentElsewhere.length > 0) && (
                    <div className="mb-3 flex flex-wrap gap-2">
                      {forHere.length > 1 && (
                        <button
                          onClick={() => place(forHere.map(t => ({ ticketId: t.id, agendaItemId: here! })))}
                          disabled={busy === 'bulk'}
                          className="inline-flex items-center gap-1.5 rounded-lg bg-violet-600 px-3 py-1.5 text-xs font-bold text-white shadow-sm hover:bg-violet-700 disabled:opacity-50"
                        >
                          <CheckCircle2 className="h-3.5 w-3.5" /> Place the {forHere.length} AI picked for here
                        </button>
                      )}
                      {confidentElsewhere.length > 0 && (
                        <button
                          onClick={() => place([...forHere, ...confidentElsewhere].map(t => ({ ticketId: t.id, agendaItemId: suggestions[t.id].agendaItemId })))}
                          disabled={busy === 'bulk'}
                          className="inline-flex items-center gap-1.5 rounded-lg border border-violet-300 bg-white px-3 py-1.5 text-xs font-bold text-violet-700 hover:bg-violet-50 disabled:opacity-50"
                          title="Every ticket goes to the movement the AI chose (60%+ sure)"
                        >
                          <Wand2 className="h-3.5 w-3.5" /> Place all {forHere.length + confidentElsewhere.length} on their AI days
                        </button>
                      )}
                    </div>
                  )}

                  <div className="space-y-2">
                    {[...forHere, ...forOther, ...forNone].map(t => {
                      const s = suggestions[t.id]
                      const belongsHere = s?.agendaItemId === here
                      return (
                        <div key={t.id} className={`rounded-xl border bg-white p-3 ${belongsHere ? 'border-violet-400 ring-2 ring-violet-200' : 'border-slate-200'}`}>
                          <div className="flex items-start gap-3">
                            {ticketName(t)}
                            {belongsHere && <span className="ml-auto shrink-0 rounded-full bg-violet-600 px-2 py-0.5 text-[10px] font-bold text-white">Belongs here</span>}
                          </div>
                          {s && <div className="mt-1.5"><SuggestionLine s={s} movement={s.agendaItemId ? movementById.get(s.agendaItemId) : undefined} /></div>}
                          {canPlace && (
                            <div className="mt-2 flex flex-wrap items-center gap-2">
                              <button
                                onClick={() => place([{ ticketId: t.id, agendaItemId: here! }])}
                                disabled={busy === t.id}
                                className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-[11px] font-bold disabled:opacity-50 ${belongsHere ? 'bg-violet-600 text-white hover:bg-violet-700' : 'border border-slate-200 bg-white text-slate-700 hover:bg-slate-50'}`}
                              >
                                {busy === t.id ? <Loader2 className="h-3 w-3 animate-spin" /> : <Plus className="h-3 w-3" />}
                                Place on this movement
                              </button>
                              {s?.agendaItemId && !belongsHere && (
                                <button
                                  onClick={() => place([{ ticketId: t.id, agendaItemId: s.agendaItemId }])}
                                  disabled={busy === t.id}
                                  className="inline-flex items-center gap-1 rounded-lg border border-violet-200 bg-violet-50 px-2.5 py-1 text-[11px] font-bold text-violet-700 hover:bg-violet-100 disabled:opacity-50"
                                  title={movementById.get(s.agendaItemId) ? movementLabel(movementById.get(s.agendaItemId)!) : ''}
                                >
                                  <Sparkles className="h-3 w-3" /> Place on Day {movementById.get(s.agendaItemId)?.dayNo ?? '?'}
                                </button>
                              )}
                            </div>
                          )}
                        </div>
                      )
                    })}
                  </div>
                </section>
              )}

              {/* 3 — add a ticket for this movement */}
              {canCreate && (
                <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
                  {!addOpen ? (
                    <button onClick={() => setAddOpen(true)} className="flex w-full items-center justify-center gap-2 rounded-xl border-2 border-dashed border-slate-300 py-3 text-sm font-semibold text-slate-500 hover:border-violet-400 hover:bg-violet-50 hover:text-violet-700">
                      <Plus className="h-4 w-4" /> Add a ticket for this movement
                    </button>
                  ) : (
                    <div className="space-y-3">
                      <div className="flex items-center justify-between">
                        <h3 className="text-sm font-bold text-slate-800">New ticket · {thisMovement ? `Day ${thisMovement.dayNo}` : shortDay(movement.date)}</h3>
                        <button onClick={() => setAddOpen(false)} className="text-slate-400 hover:text-slate-600"><X className="h-4 w-4" /></button>
                      </div>
                      <input
                        autoFocus value={form.type} onChange={e => setForm(f => ({ ...f, type: e.target.value }))}
                        placeholder={`e.g. ${thisMovement ? movementWhat(thisMovement) : 'Cable car'} ticket`}
                        className="form-input w-full text-sm"
                        onKeyDown={e => { if (e.key === 'Enter') void addTicket() }}
                      />
                      <div className="grid grid-cols-4 gap-2">
                        <select value={form.category} onChange={e => setForm(f => ({ ...f, category: e.target.value }))} className="form-select col-span-2 text-xs">
                          {CATEGORIES.map(c => <option key={c} value={c}>{c.charAt(0) + c.slice(1).toLowerCase()}</option>)}
                        </select>
                        <input type="number" min={1} value={form.qty} onChange={e => setForm(f => ({ ...f, qty: e.target.value }))} className="form-input text-xs" title="Quantity" />
                        <div className="flex">
                          <input type="number" min={0} step="0.01" value={form.costPerUnit} onChange={e => setForm(f => ({ ...f, costPerUnit: e.target.value }))} placeholder="Cost" className="form-input w-full text-xs" title={`Cost per unit (${form.currency})`} />
                        </div>
                      </div>
                      <input value={form.notes} onChange={e => setForm(f => ({ ...f, notes: e.target.value }))} placeholder="Notes (optional)" className="form-input w-full text-xs" />
                      <button
                        onClick={() => void addTicket()} disabled={adding || !form.type.trim()}
                        className="flex w-full items-center justify-center gap-2 rounded-xl bg-violet-600 py-2.5 text-sm font-bold text-white shadow-sm hover:bg-violet-700 disabled:opacity-50"
                      >
                        {adding ? <Loader2 className="h-4 w-4 animate-spin" /> : <TicketIcon className="h-4 w-4" />} Add ticket to this movement
                      </button>
                    </div>
                  )}
                </section>
              )}
            </>
          )}
        </div>

        {/* ── Footer ── */}
        <div className="flex items-center justify-between gap-2 border-t border-slate-200 bg-white px-5 py-3">
          <p className="text-[11px] text-slate-400">Purchase, issue and Accounts steps are on the full page.</p>
          <Link
            href={`/dashboard/bookings/${encodeURIComponent(movement.bookingRef)}/tickets?movement=${encodeURIComponent(movement.id)}`}
            target="_blank"
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:border-violet-300 hover:bg-violet-50 hover:text-violet-700"
          >
            Full ticket page <ExternalLink className="h-3.5 w-3.5" />
          </Link>
        </div>
      </aside>
    </div>,
    document.body,
  )
}
