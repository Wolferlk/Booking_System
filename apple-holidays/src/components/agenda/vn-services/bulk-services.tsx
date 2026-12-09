'use client'

/**
 * "Several days" — the same kind of service, from ONE supplier, on many
 * movements at once, and one email to that supplier for all of them.
 *
 *   1. pick the kind (Transport by default) and the supplier;
 *   2. tick the days (quick picks: all, private transfers, SIC, airport);
 *      each row is pre-filled from its movement and can be adjusted;
 *   3. Add & email → the parts are saved and ONE request goes to the supplier.
 *      When the supplier already has an email thread on this booking it goes
 *      into that thread as "Additional services", with the same confirm link —
 *      so the supplier keeps one conversation and one page to confirm on.
 *
 * Confirmations come back through the link page or the email reply (read by
 * AI), exactly like single requests.
 */
import { useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { CalendarRange, CheckSquare, Loader2, Mail, MessageSquareReply, Pencil, Plus, Send, Sparkles, Square, Store, X } from 'lucide-react'
import { toast } from 'sonner'
import { cn } from '@/lib/utils'
import { TimeInput } from '@/components/ui/time-input'
import {
  KIND_CONFIG, SERVICE_KINDS, VEHICLE_OPTIONS, longDate, prefillService,
  type BookingContext, type MovementContext, type ProviderSuggestion, type ServiceInput, type ServiceKind,
} from '@/lib/vn-services/shared'
import { KIND_ICON } from './parts'
import { ProviderInput } from './service-editor'
import type { VnServicesState } from './use-vn-services'

export interface BulkTarget {
  kind?: ServiceKind
  /** Movement ids ticked when it opens (e.g. the movement it was opened from). */
  preselect?: string[]
}

type Movement = MovementContext & { id?: string }
type Row = { on: boolean; title: string; timeFrom: string }

const isEmail = (v: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v.trim())
const inputCls = 'w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-800 placeholder:text-slate-400 focus:border-teal-400 focus:outline-none focus:ring-2 focus:ring-teal-100'
const ago = (iso: string) => {
  const h = Math.round((Date.now() - new Date(iso).getTime()) / 3_600_000)
  return h < 1 ? 'just now' : h < 36 ? `${h} h ago` : `${Math.round(h / 24)} days ago`
}

const QUICK: { key: string; label: string; test: (m: Movement) => boolean }[] = [
  { key: 'all', label: 'All days', test: () => true },
  { key: 'pvt', label: 'Private transfers', test: m => /private|pvt/i.test(String(m.serviceType ?? '')) },
  { key: 'sic', label: 'SIC', test: m => /sic/i.test(String(m.serviceType ?? '')) },
  { key: 'apt', label: 'Airport', test: m => /airport|sân bay|\b(SGN|HAN|DAD|PQC|CXR|HPH|VCA|HUI|DLI)\b/i.test(`${m.fromPoint ?? ''} ${m.toPoint ?? ''}`) },
]

export default function BulkServices({ target, onClose, movements, booking, state, bookingRef, myEmail, onEditEmail }: {
  target: BulkTarget | null
  onClose: () => void
  movements: Movement[]
  booking: BookingContext
  state: VnServicesState
  bookingRef: string
  myEmail?: string | null
  /** After adding: open the request panel's editor on these parts instead of sending straight away. */
  onEditEmail: (providerName: string, serviceIds: string[]) => void
}) {
  const saved = useMemo(() => movements.filter((m): m is Movement & { id: string } => !!m.id), [movements])
  const [kind, setKind] = useState<ServiceKind>('TRANSPORT')
  const [rows, setRows] = useState<Record<string, Row>>({})
  const [provider, setProvider] = useState('')
  const [pick, setPick] = useState<ProviderSuggestion | null>(null)
  const [email, setEmail] = useState('')
  const [vehicle, setVehicle] = useState<string | null>(null)
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState<null | 'add' | 'send' | 'edit'>(null)
  const [shown, setShown] = useState(false)
  const lastTarget = useRef<BulkTarget | null>(null)

  // (Re)build the rows from the movements whenever the modal opens or the kind changes.
  useEffect(() => {
    if (!target) { setShown(false); return }
    const k = target.kind ?? kind
    if (target.kind && target.kind !== kind) setKind(target.kind)
    const pre = new Set(target.preselect ?? [])
    // A new opening starts from its preselection; a kind change keeps the ticks.
    const fresh = lastTarget.current !== target
    lastTarget.current = target
    setRows(prev => Object.fromEntries(saved.map(m => {
      const p = prefillService(k, m, booking)
      return [m.id, { on: fresh ? pre.has(m.id) : (prev[m.id]?.on ?? false), title: p.title, timeFrom: p.timeFrom ?? '' }]
    })))
    const t = requestAnimationFrame(() => setShown(true))
    return () => cancelAnimationFrame(t)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [target, kind, saved.map(m => m.id).join('|')])

  useEffect(() => {
    if (!target) return
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape' && !busy) onClose() }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [target, busy, onClose])

  if (!target) return null

  const picked = saved.filter(m => rows[m.id]?.on)
  const missingTitle = picked.some(m => !rows[m.id]?.title.trim())
  const name = provider.trim()
  const thread = name
    ? state.requests.find(r => r.providerName.toLowerCase() === name.toLowerCase() && r.status !== 'FAILED')
    : undefined
  const k = KIND_CONFIG[kind]

  const set = (id: string, p: Partial<Row>) => setRows(r => ({ ...r, [id]: { ...r[id], ...p } }))
  const quick = (test: (m: Movement) => boolean) => setRows(r => Object.fromEntries(saved.map(m => [m.id, { ...r[m.id], on: test(m) }])))

  /** Existing parts of this kind on a movement — shown so nothing is booked twice. */
  const existing = (id: string) => (state.byItem[id] ?? []).filter(s => s.kind === kind && s.status !== 'CANCELLED')

  async function run(after: 'add' | 'send' | 'edit') {
    if (busy || !picked.length || missingTitle) return
    if (after !== 'add' && !name) { toast.error('Pick the supplier first'); return }
    if (email.trim() && !isEmail(email)) { toast.error(`"${email}" is not an email address`); return }
    setBusy(after)
    try {
      const contactEmail = email.trim() || pick?.email || null
      const bulk = picked.map(m => {
        const base = prefillService(kind, m, booking)
        const r = rows[m.id]
        const service: ServiceInput = {
          ...base,
          title: r.title.trim(),
          timeFrom: r.timeFrom || null,
          providerName: name || base.providerName || null,
          contactName: pick?.name === name ? pick.contactName : null,
          contactPhone: pick?.name === name ? pick.phone : null,
          contactEmail,
          notes: note.trim() || null,
          meta: { ...(base.meta ?? {}), ...(kind === 'TRANSPORT' && vehicle ? { vehicleType: vehicle } : {}) },
        }
        return { agendaItemId: m.id, service }
      })
      const created = await state.addBulk(bulk)
      if (!created) return
      const ids = created.map(c => c.id)
      if (after === 'add') { onClose(); return }
      if (after === 'edit') { onClose(); onEditEmail(name, ids); return }

      // One email for every part just added — into the supplier's thread when there is one.
      const d = await state.compose({ providerName: name, serviceIds: ids, note: null })
      if (!d) return
      const to = d.to.filter(isEmail)
      if (!to.length) {
        toast.message('No email saved for this supplier — type it in the request panel')
        onClose(); onEditEmail(name, ids); return
      }
      const cc = Array.from(new Set([...d.cc, ...(myEmail ? [myEmail] : [])].filter(isEmail)))
        .filter(a => !to.some(t => t.toLowerCase() === a.toLowerCase()))
      const sent = await state.sendRequest({ providerName: name, serviceIds: ids, to, cc, note: null, subject: d.subject, bodyHtml: null })
      if (sent) onClose()
    } finally {
      setBusy(null)
    }
  }

  return createPortal(
    <div className="fixed inset-0 z-[76] flex items-center justify-center p-4" role="dialog" aria-label="Add a service on several days">
      <div className={cn('absolute inset-0 bg-slate-900/40 backdrop-blur-[2px] transition-opacity duration-200', shown ? 'opacity-100' : 'opacity-0')}
        onMouseDown={() => { if (!busy) onClose() }} />
      <div className={cn(
        'relative flex max-h-[92vh] w-full max-w-5xl flex-col overflow-hidden rounded-3xl bg-white shadow-2xl transition-all duration-200',
        shown ? 'translate-y-0 opacity-100' : 'translate-y-3 opacity-0',
      )}>
        {/* Header */}
        <header className="relative overflow-hidden bg-gradient-to-br from-indigo-600 via-violet-600 to-teal-600 px-6 pb-4 pt-5 text-white">
          <div className="pointer-events-none absolute -right-12 -top-16 h-48 w-48 rounded-full bg-white/10 blur-2xl" />
          <div className="relative flex items-start gap-3">
            <span className="flex h-11 w-11 items-center justify-center rounded-2xl bg-white/15 ring-1 ring-white/25"><CalendarRange className="h-5 w-5" /></span>
            <div className="min-w-0 flex-1">
              <p className="text-[11px] font-semibold uppercase tracking-widest text-white/75">Several days · one supplier · one email · {bookingRef}</p>
              <h3 className="text-lg font-bold">Add {k.label.toLowerCase()} on the days you pick</h3>
            </div>
            <button onClick={onClose} disabled={!!busy} className="rounded-lg p-1.5 text-white/80 hover:bg-white/15"><X className="h-5 w-5" /></button>
          </div>
          <div className="relative mt-4 flex flex-wrap gap-1.5">
            {SERVICE_KINDS.map(kk => {
              const Icon = KIND_ICON[kk]
              return (
                <button key={kk} onClick={() => setKind(kk)} disabled={!!busy}
                  className={cn('flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-semibold transition-all',
                    kind === kk ? 'bg-white text-indigo-700 shadow' : 'bg-white/15 text-white/90 ring-1 ring-white/25 hover:bg-white/25')}>
                  <Icon className="h-3.5 w-3.5" />{kk === 'TICKET' ? 'Tickets' : KIND_CONFIG[kk].label}
                </button>
              )
            })}
          </div>
        </header>

        <div className="grid min-h-0 flex-1 grid-cols-1 overflow-hidden md:grid-cols-[1fr_320px]">
          {/* Days */}
          <div className="min-h-0 overflow-y-auto bg-slate-50/60 p-5">
            <div className="mb-3 flex flex-wrap items-center gap-1.5">
              <span className="mr-1 text-[11px] font-semibold uppercase tracking-wide text-slate-500">Pick days</span>
              {QUICK.map(q => (
                <button key={q.key} onClick={() => quick(q.test)}
                  className="rounded-full border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-600 hover:border-indigo-300 hover:text-indigo-700">
                  {q.label}
                </button>
              ))}
              <button onClick={() => quick(() => false)} className="rounded-full px-2.5 py-1 text-[11px] font-semibold text-slate-400 hover:text-slate-700">Clear</button>
              <span className="ml-auto text-[11px] font-semibold text-indigo-700">{picked.length} of {saved.length} selected</span>
            </div>

            {!saved.length && (
              <p className="rounded-xl border border-dashed border-slate-300 bg-white px-4 py-8 text-center text-sm text-slate-500">Save the chart first — new movements have nothing to attach to yet.</p>
            )}

            <div className="space-y-2">
              {saved.map(m => {
                const r = rows[m.id]
                if (!r) return null
                const ex = existing(m.id)
                return (
                  <div key={m.id} className={cn('rounded-2xl border bg-white p-3 transition-all',
                    r.on ? 'border-indigo-300 shadow-sm ring-1 ring-indigo-100' : 'border-slate-200 hover:border-slate-300')}>
                    <button type="button" onClick={() => set(m.id, { on: !r.on })} className="flex w-full items-start gap-3 text-left">
                      {r.on ? <CheckSquare className="mt-0.5 h-5 w-5 flex-shrink-0 text-indigo-600" /> : <Square className="mt-0.5 h-5 w-5 flex-shrink-0 text-slate-300" />}
                      <span className="min-w-0 flex-1">
                        <span className="flex flex-wrap items-center gap-2">
                          <span className="text-sm font-bold text-slate-800">{longDate(m.date)}</span>
                          {m.serviceType && <span className="rounded-full bg-slate-100 px-2 py-px text-[10px] font-semibold text-slate-600">{m.serviceType}</span>}
                          {(m.meetingTime || m.timeFrom) && <span className="text-[11px] text-slate-500">Meet {m.meetingTime || m.timeFrom}</span>}
                        </span>
                        <span className="mt-0.5 block truncate text-xs text-slate-500">
                          {[m.fromPoint, m.toPoint].filter(Boolean).join(' → ') || m.location || '—'}
                        </span>
                        {ex.length > 0 && (
                          <span className="mt-1 inline-flex items-center gap-1 rounded-full bg-amber-50 px-2 py-px text-[10px] font-semibold text-amber-700 ring-1 ring-amber-200">
                            Already has {k.label.toLowerCase()}: {ex.map(s => s.providerName || s.title).join(', ')}
                          </span>
                        )}
                      </span>
                    </button>
                    {r.on && (
                      <div className="mt-2.5 grid grid-cols-1 gap-2 pl-8 sm:grid-cols-[1fr_150px]">
                        <input value={r.title} onChange={e => set(m.id, { title: e.target.value })}
                          placeholder={k.titlePlaceholder} className={cn(inputCls, 'py-1.5 text-xs', !r.title.trim() && 'border-rose-300')} />
                        {kind !== 'HOTEL' && (
                          <TimeInput value={r.timeFrom} onChange={v => set(m.id, { timeFrom: v })} className="text-xs" />
                        )}
                      </div>
                    )}
                  </div>
                )
              })}
            </div>
          </div>

          {/* Supplier */}
          <aside className="min-h-0 space-y-4 overflow-y-auto border-t border-slate-200 p-5 md:border-l md:border-t-0">
            <div>
              <p className="mb-1 flex items-center gap-1 text-[11px] font-semibold uppercase tracking-wide text-slate-500"><Store className="h-3.5 w-3.5" />{k.providerLabel}</p>
              <ProviderInput bookingRef={bookingRef} kind={kind} value={provider}
                onChange={v => { setProvider(v); if (pick && pick.name !== v) setPick(null) }}
                onPick={p => { setProvider(p.name); setPick(p); if (p.email) setEmail(p.email) }} />
            </div>
            <div>
              <p className="mb-1 text-[11px] font-semibold uppercase tracking-wide text-slate-500">Supplier email</p>
              <input value={email} onChange={e => setEmail(e.target.value)} placeholder="from VN Suppliers, or type it" className={inputCls} />
            </div>
            {kind === 'TRANSPORT' && (
              <div>
                <p className="mb-1 text-[11px] font-semibold uppercase tracking-wide text-slate-500">Vehicle (all days)</p>
                <div className="flex flex-wrap gap-1">
                  {VEHICLE_OPTIONS.map(v => (
                    <button key={v} onClick={() => setVehicle(vehicle === v ? null : v)}
                      className={cn('rounded-full border px-2 py-0.5 text-[11px] font-semibold',
                        vehicle === v ? 'border-indigo-500 bg-indigo-600 text-white' : 'border-slate-200 bg-white text-slate-600 hover:border-indigo-300')}>
                      {v}
                    </button>
                  ))}
                </div>
              </div>
            )}
            <div>
              <p className="mb-1 text-[11px] font-semibold uppercase tracking-wide text-slate-500">Note on every part <span className="font-normal normal-case text-slate-400">— optional</span></p>
              <textarea value={note} onChange={e => setNote(e.target.value)} rows={2} placeholder="e.g. English-speaking driver, child seat…" className={inputCls} />
            </div>

            {/* What will happen */}
            <div className="rounded-2xl border border-teal-200 bg-gradient-to-br from-teal-50 to-white p-3 text-xs text-teal-900">
              <p className="mb-1.5 flex items-center gap-1.5 font-bold"><Sparkles className="h-3.5 w-3.5" />What happens</p>
              <ul className="space-y-1 text-[11px] text-teal-800">
                <li>• <b>{picked.length}</b> {k.label.toLowerCase()} part{picked.length === 1 ? '' : 's'} added{name ? <> for <b>{name}</b></> : ''}</li>
                {thread ? (
                  <li className="flex gap-1"><MessageSquareReply className="mt-0.5 h-3 w-3 flex-shrink-0" />
                    <span><b>1 email</b> as a reply in the existing thread with {thread.providerName} (started {ago(thread.sentAt)}) — same confirm link, now listing every service</span>
                  </li>
                ) : (
                  <li>• <b>1 email</b> listing all {picked.length || ''} days, with one confirm page</li>
                )}
                <li>• Supplier confirms on the page or by reply — AI reads replies and marks each part Confirmed / Declined</li>
              </ul>
            </div>
          </aside>
        </div>

        <footer className="flex flex-wrap items-center gap-2 border-t border-slate-200 bg-white px-5 py-3">
          {missingTitle && <p className="text-[11px] font-semibold text-rose-600">Every ticked day needs a {k.titleLabel.toLowerCase()}</p>}
          <div className="ml-auto flex flex-wrap items-center gap-2">
            <button onClick={() => void run('add')} disabled={!!busy || !picked.length || missingTitle}
              className="flex items-center gap-1.5 rounded-lg px-3 py-2 text-sm font-medium text-slate-600 hover:bg-slate-100 disabled:opacity-40">
              {busy === 'add' ? <Loader2 className="h-4 w-4 animate-spin" /> : <Plus className="h-4 w-4" />}Add only
            </button>
            <button onClick={() => void run('edit')} disabled={!!busy || !picked.length || missingTitle || !name}
              className="flex items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-40">
              {busy === 'edit' ? <Loader2 className="h-4 w-4 animate-spin" /> : <Pencil className="h-4 w-4" />}Add &amp; edit email
            </button>
            <button onClick={() => void run('send')} disabled={!!busy || !picked.length || missingTitle || !name}
              className="flex items-center gap-1.5 rounded-lg bg-gradient-to-r from-teal-600 to-emerald-600 px-4 py-2 text-sm font-bold text-white shadow-sm hover:from-teal-700 hover:to-emerald-700 disabled:opacity-40">
              {busy === 'send' ? <Loader2 className="h-4 w-4 animate-spin" /> : thread ? <Mail className="h-4 w-4" /> : <Send className="h-4 w-4" />}
              Add {picked.length || ''} &amp; send 1 email
            </button>
          </div>
        </footer>
      </div>
    </div>,
    document.body,
  )
}

