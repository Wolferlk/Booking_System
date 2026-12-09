'use client'

/**
 * Availability request panel — slides in on the right of the agenda.
 *
 *   Overview   every part (this movement or the whole booking) grouped by
 *              supplier: pick a supplier for parts that have none, see each
 *              request (opened, replies, what the AI read), accept the AI's
 *              reading, record an answer given by phone, and reassign a part a
 *              supplier declined.
 *   Request availability (on a supplier card) emails the open parts straight
 *              away to the supplier's saved email, CC = Settings default CC +
 *              you. No saved email → it opens Compose instead.
 *   Compose    ("Edit email first") one supplier: tick the parts, To / CC,
 *              subject, a note, and the email itself — editable in place —
 *              then Send.
 *   One thread per supplier per booking: once a supplier has been emailed, more
 *              services, reminders and cancellations go as replies in that same
 *              thread (same confirm link). "Start a new email instead" opts out.
 *   Cancel     (on a supplier card) tick parts + reason → requested / confirmed
 *              parts are cancelled with the supplier by email first; planned
 *              ones are simply cancelled.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import {
  ArrowLeft, Ban, Bot, CheckCircle2, CheckSquare, ChevronRight, Clock, Eye, Inbox, Loader2, Mail, MailOpen, MessageSquareReply,
  Pencil, Phone, RefreshCw, Repeat2, Send, Sparkles, Square, Store, UserPlus, X, XCircle,
} from 'lucide-react'
import { cn } from '@/lib/utils'
import {
  AI_DECISION_LABEL, KIND_CONFIG, REQUEST_STATUS_CONFIG, longDate,
  type ProviderSuggestion, type SupplierRequest, type ThreadEmail, type VnService,
} from '@/lib/vn-services/shared'
import { KindTile, StatusPill, SupplierAnswer } from './parts'
import { ProviderInput } from './service-editor'
import type { ComposedRequest, VnServicesState } from './use-vn-services'

/** Open the panel on one supplier (from the board / editor). */
export interface SendTarget {
  providerName: string
  services: VnService[]
  preselect?: string[]
}

export interface PanelTarget {
  /** Opened from a movement: show its parts first. */
  movement?: { id: string; date: string; activity: string } | null
  /** Open straight on composing to this supplier. */
  providerName?: string | null
  preselect?: string[]
}

const split = (v: string) => v.split(/[,;\s]+/).map(x => x.trim()).filter(Boolean)
const isEmail = (v: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v)
const ago = (iso: string) => {
  const m = Math.round((Date.now() - new Date(iso).getTime()) / 60_000)
  if (m < 1) return 'just now'
  if (m < 60) return `${m} min ago`
  const h = Math.round(m / 60)
  if (h < 36) return `${h} h ago`
  return new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })
}
const inputCls = 'w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-800 placeholder:text-slate-400 focus:border-teal-400 focus:outline-none focus:ring-2 focus:ring-teal-100'

export default function RequestPanel({ target, onClose, state, bookingRef, myEmail, canEdit, onOpenService }: {
  target: PanelTarget | null
  onClose: () => void
  state: VnServicesState
  bookingRef: string
  myEmail?: string | null
  canEdit: boolean
  onOpenService?: (s: VnService) => void
}) {
  const [scope, setScope] = useState<'movement' | 'booking'>('movement')
  const [composeFor, setComposeFor] = useState<{ provider: string; preselect?: string[] } | null>(null)
  const [shown, setShown] = useState(false)

  useEffect(() => {
    if (!target) { setShown(false); return }
    setScope(target.movement ? 'movement' : 'booking')
    setComposeFor(target.providerName ? { provider: target.providerName, preselect: target.preselect } : null)
    const t = requestAnimationFrame(() => setShown(true))
    return () => cancelAnimationFrame(t)
  }, [target])

  useEffect(() => {
    if (!target) return
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape' && !composeFor) onClose() }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [target, composeFor, onClose])

  const live = useMemo(() => state.all.filter(s => s.status !== 'CANCELLED'), [state.all])
  const inScope = useMemo(() => {
    const mv = target?.movement
    if (scope === 'movement' && mv) return live.filter(s => s.agendaItemId === mv.id)
    return live
  }, [live, scope, target])

  if (!target) return null

  const needSupplier = inScope.filter(s => !s.providerName)
  const declined = inScope.filter(s => s.providerName && s.status !== 'CONFIRMED' && state.responses[s.id]?.answer === 'DECLINED')
  const groups = new Map<string, VnService[]>()
  for (const s of inScope) if (s.providerName) groups.set(s.providerName, [...(groups.get(s.providerName) ?? []), s])
  const confirmed = inScope.filter(s => s.status === 'CONFIRMED').length
  const waiting = inScope.filter(s => s.status === 'REQUESTED' && state.responses[s.id]?.answer !== 'DECLINED').length

  return createPortal(
    <div className="fixed inset-0 z-[75]" role="dialog" aria-label="Availability requests">
      <div className={cn('absolute inset-0 bg-slate-900/25 transition-opacity duration-300', shown ? 'opacity-100' : 'opacity-0')}
        onMouseDown={() => { if (!composeFor) onClose() }} />
      <aside className={cn(
        'absolute right-0 top-0 flex h-full w-full max-w-[680px] flex-col bg-white shadow-2xl transition-transform duration-300 ease-out',
        shown ? 'translate-x-0' : 'translate-x-full',
      )}>
        {composeFor ? (
          <Compose
            key={composeFor.provider}
            provider={composeFor.provider}
            preselect={composeFor.preselect}
            services={live.filter(s => s.providerName === composeFor.provider)}
            state={state}
            myEmail={myEmail}
            bookingRef={bookingRef}
            onBack={() => setComposeFor(null)}
            onSent={() => setComposeFor(null)}
          />
        ) : (
          <>
            <header className="relative overflow-hidden bg-gradient-to-br from-teal-600 via-teal-700 to-sky-800 px-5 pb-4 pt-5 text-white">
              <div className="pointer-events-none absolute -right-10 -top-14 h-44 w-44 rounded-full bg-white/10 blur-2xl" />
              <div className="relative flex items-start gap-3">
                <span className="flex h-11 w-11 items-center justify-center rounded-2xl bg-white/15 ring-1 ring-white/25"><Mail className="h-5 w-5" /></span>
                <div className="min-w-0 flex-1">
                  <p className="text-[11px] font-semibold uppercase tracking-widest text-teal-100">Availability request · {bookingRef}</p>
                  <h3 className="truncate text-lg font-bold">
                    {scope === 'movement' && target.movement ? target.movement.activity || 'This movement' : 'Whole booking'}
                  </h3>
                  {scope === 'movement' && target.movement && <p className="text-xs text-teal-100">{longDate(target.movement.date)}</p>}
                </div>
                <button onClick={onClose} className="rounded-lg p-1.5 text-white/80 hover:bg-white/15"><X className="h-5 w-5" /></button>
              </div>
              <div className="relative mt-4 flex flex-wrap items-center gap-2 text-xs">
                <Stat n={inScope.length} label="parts" />
                <Stat n={confirmed} label="confirmed" tone="emerald" />
                <Stat n={waiting} label="waiting" tone="amber" />
                {declined.length > 0 && <Stat n={declined.length} label="to reassign" tone="rose" />}
                {needSupplier.length > 0 && <Stat n={needSupplier.length} label="need supplier" tone="violet" />}
                {target.movement && (
                  <div className="ml-auto flex rounded-full bg-white/15 p-0.5 ring-1 ring-white/20">
                    {(['movement', 'booking'] as const).map(v => (
                      <button key={v} onClick={() => setScope(v)}
                        className={cn('rounded-full px-3 py-1 font-semibold transition-colors', scope === v ? 'bg-white text-teal-800' : 'text-white/85 hover:text-white')}>
                        {v === 'movement' ? 'This movement' : 'Whole booking'}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            </header>

            <div className="min-h-0 flex-1 space-y-5 overflow-y-auto bg-slate-50/60 p-5">
              {!state.requestsInstalled && (
                <p className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800">
                  Supplier emails are not set up on this database yet — the request tables must be created first. Nothing can be sent.
                </p>
              )}
              {!inScope.length && (
                <div className="rounded-2xl border border-dashed border-slate-300 bg-white px-6 py-10 text-center">
                  <Store className="mx-auto h-8 w-8 text-slate-300" />
                  <p className="mt-2 text-sm font-semibold text-slate-600">No parts here yet</p>
                  <p className="text-xs text-slate-400">Add Transport, Restaurant, Hotel, Day cruise or Tickets on the movement first.</p>
                </div>
              )}

              {needSupplier.length > 0 && (
                <Section icon={UserPlus} title="Pick a supplier" tone="violet" hint="These parts have no supplier yet">
                  {needSupplier.map(s => (
                    <AssignRow key={s.id} s={s} bookingRef={bookingRef} canEdit={canEdit} state={state} verb="Set supplier" />
                  ))}
                </Section>
              )}

              {declined.length > 0 && (
                <Section icon={Repeat2} title="Declined — reassign" tone="rose" hint="The supplier cannot do these. Pick another and send them a request">
                  {declined.map(s => (
                    <AssignRow key={s.id} s={s} bookingRef={bookingRef} canEdit={canEdit} state={state} verb="Reassign"
                      reason={state.responses[s.id]?.note ?? null} />
                  ))}
                </Section>
              )}

              {Array.from(groups.entries()).map(([provider, list]) => (
                <SupplierCard key={provider} provider={provider} services={list}
                  allOfSupplier={live.filter(s => s.providerName === provider)}
                  state={state} canEdit={canEdit} onOpenService={onOpenService} myEmail={myEmail}
                  onCompose={pre => setComposeFor({ provider, preselect: pre })} />
              ))}
            </div>
          </>
        )}
      </aside>
    </div>,
    document.body,
  )
}

function Stat({ n, label, tone }: { n: number; label: string; tone?: 'emerald' | 'amber' | 'rose' | 'violet' }) {
  return (
    <span className={cn('inline-flex items-center gap-1 rounded-full px-2.5 py-1 ring-1',
      tone === 'emerald' ? 'bg-emerald-400/20 ring-emerald-200/40'
        : tone === 'amber' ? 'bg-amber-400/20 ring-amber-200/40'
          : tone === 'rose' ? 'bg-rose-500/30 ring-rose-200/50'
            : tone === 'violet' ? 'bg-violet-400/25 ring-violet-200/40' : 'bg-white/15 ring-white/20')}>
      <b className="tabular-nums">{n}</b> {label}
    </span>
  )
}

function Section({ icon: Icon, title, hint, tone, children }: {
  icon: typeof Mail; title: string; hint?: string; tone: 'violet' | 'rose'; children: React.ReactNode
}) {
  return (
    <section className={cn('rounded-2xl border bg-white p-4 shadow-sm', tone === 'rose' ? 'border-rose-200' : 'border-violet-200')}>
      <div className="mb-3 flex items-center gap-2">
        <span className={cn('flex h-7 w-7 items-center justify-center rounded-lg', tone === 'rose' ? 'bg-rose-100 text-rose-600' : 'bg-violet-100 text-violet-600')}>
          <Icon className="h-4 w-4" />
        </span>
        <div>
          <p className="text-sm font-bold text-slate-800">{title}</p>
          {hint && <p className="text-[11px] text-slate-500">{hint}</p>}
        </div>
      </div>
      <div className="space-y-2">{children}</div>
    </section>
  )
}

/** Pick (or change) the supplier of one part — from the VN Suppliers directory first. */
function AssignRow({ s, bookingRef, canEdit, state, verb, reason }: {
  s: VnService; bookingRef: string; canEdit: boolean; state: VnServicesState; verb: string; reason?: string | null
}) {
  const [name, setName] = useState('')
  const [pick, setPick] = useState<ProviderSuggestion | null>(null)
  const [busy, setBusy] = useState(false)
  const save = async () => {
    const n = name.trim()
    if (!n) return
    setBusy(true)
    const p = pick && pick.name === n ? pick : null
    await state.reassign(s.id, { providerName: n, contactName: p?.contactName ?? null, contactPhone: p?.phone ?? null, contactEmail: p?.email ?? null })
    setBusy(false)
    setName(''); setPick(null)
  }
  return (
    <div className="rounded-xl border border-slate-200 bg-slate-50/60 p-2.5">
      <div className="flex items-center gap-2">
        <KindTile kind={s.kind} size="sm" />
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-semibold text-slate-800">{s.title}</p>
          <p className="text-[11px] text-slate-500">
            {longDate(s.serviceDate)}{s.timeFrom ? ` · ${s.timeFrom}` : ''}
            {s.providerName && <> · was <b>{s.providerName}</b></>}
          </p>
          {reason && <p className="mt-0.5 text-[11px] text-rose-600">“{reason}”</p>}
        </div>
      </div>
      {canEdit && (
        <div className="mt-2 flex items-center gap-2">
          <div className="min-w-0 flex-1">
            <ProviderInput bookingRef={bookingRef} kind={s.kind} value={name}
              onChange={v => { setName(v); if (pick && pick.name !== v) setPick(null) }}
              onPick={p => { setName(p.name); setPick(p) }} />
          </div>
          <button onClick={save} disabled={busy || !name.trim()}
            className="flex flex-shrink-0 items-center gap-1 rounded-lg bg-teal-600 px-3 py-2 text-xs font-semibold text-white hover:bg-teal-700 disabled:opacity-40">
            {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <ChevronRight className="h-3.5 w-3.5" />}{verb}
          </button>
        </div>
      )}
    </div>
  )
}

function SupplierCard({ provider, services, allOfSupplier, state, canEdit, onCompose, onOpenService, myEmail }: {
  provider: string
  services: VnService[]
  allOfSupplier: VnService[]
  state: VnServicesState
  canEdit: boolean
  onCompose: (preselect: string[]) => void
  onOpenService?: (s: VnService) => void
  myEmail?: string | null
}) {
  const [recording, setRecording] = useState(false)
  const [cancelling, setCancelling] = useState(false)
  const [sending, setSending] = useState(false)
  const ids = new Set(allOfSupplier.map(s => s.id))
  const reqs = state.requests.filter(r => r.providerName === provider && r.serviceIds.some(id => ids.has(id)))
  const latest = reqs.find(r => r.status !== 'FAILED') ?? reqs[0] ?? null
  const contact = services.find(s => s.contactEmail || s.contactPhone)
  const open = services.filter(s => s.status !== 'CONFIRMED' && state.responses[s.id]?.answer !== 'DECLINED')
  const allDone = services.every(s => s.status === 'CONFIRMED')
  // In the supplier's thread already → the next email is a reply: new parts = "Add", else a reminder.
  const inThread = latest && latest.status !== 'FAILED' ? latest : null
  const newOnes = inThread ? open.filter(s => !inThread.serviceIds.includes(s.id)).length : open.length
  const sendLabel = !inThread ? 'Request availability' : newOnes ? `Add ${newOnes} to thread` : 'Send reminder'

  /** One click: build the email as Compose would and send it — no preview step. */
  const requestNow = async () => {
    if (sending || !open.length) return
    const ids = open.map(s => s.id)
    setSending(true)
    try {
      const d = await state.compose({ providerName: provider, serviceIds: ids, note: null })
      if (!d) return
      const to = d.to.filter(isEmail)
      if (!to.length) { onCompose(ids); return }          // no email saved → let staff type it
      const cc = Array.from(new Set([...d.cc, ...(myEmail ? [myEmail] : [])].filter(isEmail)))
        .filter(a => !to.some(t => t.toLowerCase() === a.toLowerCase()))
      await state.sendRequest({ providerName: provider, serviceIds: ids, to, cc, note: null, subject: d.subject, bodyHtml: null })
    } finally {
      setSending(false)
    }
  }

  return (
    <section className={cn('overflow-hidden rounded-2xl border bg-white shadow-sm', allDone ? 'border-emerald-200' : 'border-slate-200')}>
      <div className="flex items-start gap-3 px-4 pt-4">
        <span className={cn('flex h-10 w-10 flex-shrink-0 items-center justify-center rounded-xl text-sm font-black',
          allDone ? 'bg-emerald-100 text-emerald-700' : 'bg-slate-100 text-slate-600')}>
          {allDone ? <CheckCircle2 className="h-5 w-5" /> : provider.slice(0, 2).toUpperCase()}
        </span>
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-bold text-slate-900">{provider}</p>
          <p className="truncate text-[11px] text-slate-500">
            {[contact?.contactName, contact?.contactEmail, contact?.contactPhone].filter(Boolean).join(' · ') || 'No contact saved'}
          </p>
        </div>
        {latest && (
          <span className={cn('flex-shrink-0 rounded-full border px-2 py-0.5 text-[10px] font-semibold', REQUEST_STATUS_CONFIG[latest.status].chip)}>
            {REQUEST_STATUS_CONFIG[latest.status].label}
          </span>
        )}
      </div>

      <ul className="mt-3 space-y-1 px-4">
        {services.map(s => (
          <li key={s.id}>
            <button type="button" onClick={() => onOpenService?.(s)}
              className="flex w-full items-center gap-2 rounded-lg px-1.5 py-1 text-left hover:bg-slate-50">
              <KindTile kind={s.kind} size="sm" />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-xs font-semibold text-slate-800">{s.kind === 'TICKET' && s.quantity > 1 ? `${s.quantity}× ` : ''}{s.title}</span>
                <span className="block text-[10px] text-slate-500">{longDate(s.serviceDate)}{s.timeFrom ? ` · ${s.timeFrom}` : ''}{s.confirmationRef ? ` · #${s.confirmationRef}` : ''}</span>
              </span>
              <SupplierAnswer r={state.responses[s.id]} />
              <StatusPill status={s.status} />
            </button>
          </li>
        ))}
      </ul>

      {latest && <RequestTimeline r={latest} state={state} canEdit={canEdit} />}

      {recording && latest && (
        <RecordAnswer r={latest} services={services.filter(s => latest.serviceIds.includes(s.id))} state={state} onDone={() => setRecording(false)} />
      )}

      {cancelling && (
        <CancelBox provider={provider} services={services} state={state} onDone={() => setCancelling(false)} />
      )}

      {canEdit && (
        <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-slate-100 bg-slate-50/70 px-4 py-2.5">
          {open.length > 0 && (
            <>
              <button onClick={() => void requestNow()} disabled={sending || !state.requestsInstalled}
                className="flex items-center gap-1.5 rounded-lg bg-teal-600 px-3 py-1.5 text-xs font-semibold text-white shadow-sm hover:bg-teal-700 disabled:opacity-50">
                {sending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Send className="h-3.5 w-3.5" />}
                {sending ? 'Sending…' : sendLabel}
              </button>
              <button onClick={() => onCompose(open.map(s => s.id))} disabled={sending}
                className="flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-600 hover:bg-slate-100 disabled:opacity-50">
                <Pencil className="h-3.5 w-3.5" />Edit email first
              </button>
            </>
          )}
          {latest && latest.status !== 'FAILED' && !recording && (
            <button onClick={() => setRecording(true)}
              className="flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-600 hover:bg-slate-100">
              <Phone className="h-3.5 w-3.5" />Record answer
            </button>
          )}
          {!cancelling && services.length > 0 && (
            <button onClick={() => setCancelling(true)}
              className="ml-auto flex items-center gap-1.5 rounded-lg border border-rose-200 bg-white px-3 py-1.5 text-xs font-semibold text-rose-600 hover:bg-rose-50">
              <Ban className="h-3.5 w-3.5" />Cancel…
            </button>
          )}
          {!open.length && !latest && <span className="text-[11px] text-slate-400">Nothing left to request</span>}
        </div>
      )}
    </section>
  )
}

/** The latest request: sent → opened → replies → what the AI read → answers. */
function RequestTimeline({ r, state, canEdit }: { r: SupplierRequest; state: VnServicesState; canEdit: boolean }) {
  const [busy, setBusy] = useState<'apply-ai' | 'recheck' | null>(null)
  const act = async (a: 'apply-ai' | 'recheck') => { setBusy(a); await state.requestAction(r.id, a); setBusy(null) }
  const v = r.aiVerdict
  return (
    <ol className="mx-4 mt-3 space-y-2 border-l-2 border-slate-200 pl-4 text-[11px]">
      <Step icon={r.status === 'FAILED' ? XCircle : Send} tone={r.status === 'FAILED' ? 'rose' : 'slate'}>
        {r.status === 'FAILED' ? <>Email failed{r.error ? ` — ${r.error}` : ''}</> : <>Emailed to {r.toAddresses}{r.sentByName ? ` by ${r.sentByName}` : ''} · {ago(r.sentAt)}</>}
      </Step>
      {r.emails.length > 1 && <ThreadLog emails={r.emails} />}
      {r.openedAt && <Step icon={Eye} tone="sky">Supplier opened the confirm page · {ago(r.openedAt)}</Step>}
      {r.lastReply && (
        <Step icon={MessageSquareReply} tone="indigo">
          <span className="font-semibold">{r.replyCount} repl{r.replyCount === 1 ? 'y' : 'ies'}</span> · {r.lastReply.from} · {ago(r.lastReply.at)}
          <span className="mt-0.5 block rounded-lg bg-slate-50 px-2 py-1 text-slate-600">“{r.lastReply.snippet}”</span>
        </Step>
      )}
      {v && (
        <Step icon={Bot} tone={v.decision === 'APPROVED' ? 'emerald' : v.decision === 'REJECTED' ? 'rose' : 'violet'}>
          <span className={cn('mr-1 inline-flex rounded-full border px-1.5 py-px text-[10px] font-semibold', AI_DECISION_LABEL[v.decision].chip)}>
            {AI_DECISION_LABEL[v.decision].label}
          </span>
          <span className="text-slate-500">{Math.round(v.confidence * 100)}% sure{v.confirmationRef ? ` · ref ${v.confirmationRef}` : ''}</span>
          {v.reason && <span className="mt-0.5 block text-slate-600">{v.reason}</span>}
          {v.applied
            ? <span className="mt-0.5 block font-semibold text-emerald-600">Applied to the parts</span>
            : canEdit && (v.decision === 'APPROVED' || v.decision === 'REJECTED' || v.decision === 'PARTIAL') && (
              <button onClick={() => act('apply-ai')} disabled={!!busy}
                className="mt-1 inline-flex items-center gap-1 rounded-md bg-violet-600 px-2 py-1 text-[10px] font-semibold text-white hover:bg-violet-700 disabled:opacity-50">
                {busy === 'apply-ai' ? <Loader2 className="h-3 w-3 animate-spin" /> : <Sparkles className="h-3 w-3" />}Accept AI reading
              </button>
            )}
        </Step>
      )}
      {r.respondedAt && (
        <Step icon={CheckCircle2} tone={r.status === 'DECLINED' ? 'rose' : 'emerald'}>
          {r.responderName ? `${r.responderName} answered` : 'Answered'} · {ago(r.respondedAt)}
          {r.notifiedAt && <span className="block text-rose-600">Desk alerted about the refusal · {ago(r.notifiedAt)}</span>}
        </Step>
      )}
      {r.status !== 'FAILED' && canEdit && (
        <li className="list-none">
          <button onClick={() => act('recheck')} disabled={!!busy}
            className="inline-flex items-center gap-1 text-[10px] font-semibold text-slate-500 hover:text-teal-700 disabled:opacity-50">
            {busy === 'recheck' ? <Loader2 className="h-3 w-3 animate-spin" /> : <RefreshCw className="h-3 w-3" />}Check the mailbox now
          </button>
        </li>
      )}
    </ol>
  )
}

const EMAIL_KIND: Record<ThreadEmail['kind'], { label: string; cls: string }> = {
  REQUEST:  { label: 'Request',      cls: 'bg-teal-50 text-teal-700 ring-teal-200' },
  ADD:      { label: 'More services', cls: 'bg-sky-50 text-sky-700 ring-sky-200' },
  REMINDER: { label: 'Reminder',     cls: 'bg-amber-50 text-amber-700 ring-amber-200' },
  CANCEL:   { label: 'Cancellation', cls: 'bg-rose-50 text-rose-700 ring-rose-200' },
  REPLY:    { label: 'Reply',        cls: 'bg-indigo-50 text-indigo-700 ring-indigo-200' },
}

/** The whole supplier thread — one line per email, ours on the left, theirs on the right. */
function ThreadLog({ emails }: { emails: ThreadEmail[] }) {
  const [all, setAll] = useState(false)
  const shown = all ? emails : emails.slice(-4)
  return (
    <Step icon={Inbox} tone="slate">
      <span className="font-semibold text-slate-700">One email thread · {emails.length} emails</span>
      <span className="mt-1 block space-y-1">
        {emails.length > shown.length && (
          <button onClick={() => setAll(true)} className="text-[10px] font-semibold text-teal-700 hover:underline">Show {emails.length - shown.length} earlier</button>
        )}
        {shown.map((e, i) => (
          <span key={`${e.at}-${i}`} className={cn('flex items-start gap-1.5 rounded-lg px-2 py-1', e.direction === 'IN' ? 'ml-6 bg-indigo-50/60' : 'mr-6 bg-slate-50')}>
            <span className={cn('flex-shrink-0 rounded px-1 py-px text-[9px] font-bold uppercase ring-1', EMAIL_KIND[e.kind].cls)}>{EMAIL_KIND[e.kind].label}</span>
            <span className="min-w-0 flex-1">
              <span className="block truncate text-slate-600">{e.direction === 'IN' ? e.from : 'Us'} · {ago(e.at)}</span>
              {e.direction === 'IN' && e.snippet && <span className="line-clamp-2 block text-slate-500">“{e.snippet}”</span>}
            </span>
          </span>
        ))}
      </span>
    </Step>
  )
}

/** Cancel some of this supplier's parts — emailed to them first (in their thread) when they already have them. */
function CancelBox({ provider, services, state, onDone }: {
  provider: string; services: VnService[]; state: VnServicesState; onDone: () => void
}) {
  const [picked, setPicked] = useState<Set<string>>(() => new Set())
  const [reason, setReason] = useState('')
  const [notify, setNotify] = useState(true)
  const [busy, setBusy] = useState(false)
  const chosen = services.filter(s => picked.has(s.id))
  const told = chosen.filter(s => s.status === 'REQUESTED' || s.status === 'CONFIRMED')
  const toggle = (id: string) => setPicked(p => { const n = new Set(p); if (n.has(id)) n.delete(id); else n.add(id); return n })
  const go = async () => {
    if (!chosen.length || busy) return
    setBusy(true)
    const res = await state.cancel(chosen.map(s => s.id), { reason: reason.trim() || null, notify })
    setBusy(false)
    if (res && !res.held.length) onDone()
  }
  return (
    <div className="mx-4 mt-3 space-y-2 rounded-xl border border-rose-200 bg-rose-50/50 p-3">
      <div className="flex items-center gap-2">
        <p className="text-[11px] font-semibold text-rose-800">Cancel with {provider}</p>
        <button onClick={() => setPicked(new Set(picked.size === services.length ? [] : services.map(s => s.id)))}
          className="ml-auto text-[10px] font-semibold text-rose-700 hover:underline">
          {picked.size === services.length ? 'Clear' : 'Select all'}
        </button>
      </div>
      <div className="space-y-1">
        {services.map(s => {
          const on = picked.has(s.id)
          return (
            <button key={s.id} type="button" onClick={() => toggle(s.id)}
              className={cn('flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-xs ring-1',
                on ? 'bg-white ring-rose-300' : 'bg-white/60 ring-slate-200 hover:bg-white')}>
              {on ? <CheckSquare className="h-4 w-4 flex-shrink-0 text-rose-600" /> : <Square className="h-4 w-4 flex-shrink-0 text-slate-300" />}
              <KindTile kind={s.kind} size="sm" />
              <span className="min-w-0 flex-1">
                <span className="block truncate font-semibold text-slate-800">{s.title}</span>
                <span className="block text-[10px] text-slate-500">{longDate(s.serviceDate)}{s.confirmationRef ? ` · #${s.confirmationRef}` : ''}</span>
              </span>
              <StatusPill status={s.status} />
            </button>
          )
        })}
      </div>
      <input value={reason} onChange={e => setReason(e.target.value)}
        placeholder="Reason for the supplier (optional) — guest changed plan, flight moved…" className={cn(inputCls, 'py-1.5 text-xs')} />
      <label className="flex cursor-pointer items-center gap-2 text-[11px] text-slate-600">
        <input type="checkbox" checked={notify} onChange={e => setNotify(e.target.checked)} className="accent-rose-600" />
        Email the cancellation to {provider} (in the same thread)
      </label>
      {chosen.length > 0 && (
        <p className="text-[11px] text-rose-700">
          {notify && told.length
            ? <><b>{told.length}</b> already with the supplier → one cancellation email{chosen.length > told.length ? <>; <b>{chosen.length - told.length}</b> never sent → just cancelled</> : ''}. Parts are only cancelled once the email has gone.</>
            : <>{chosen.length} part{chosen.length === 1 ? '' : 's'} cancelled here{told.length ? ' — the supplier is NOT told' : ''}.</>}
        </p>
      )}
      <div className="flex justify-end gap-2">
        <button onClick={onDone} className="rounded-lg px-3 py-1.5 text-xs font-medium text-slate-600 hover:bg-white">Keep</button>
        <button onClick={go} disabled={busy || !chosen.length}
          className="flex items-center gap-1 rounded-lg bg-rose-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-rose-700 disabled:opacity-40">
          {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Ban className="h-3.5 w-3.5" />}
          Cancel {chosen.length || ''}{notify && told.length ? ' & email' : ''}
        </button>
      </div>
    </div>
  )
}

function Step({ icon: Icon, tone, children }: { icon: typeof Mail; tone: 'slate' | 'sky' | 'indigo' | 'emerald' | 'rose' | 'violet'; children: React.ReactNode }) {
  const c = { slate: 'bg-slate-400', sky: 'bg-sky-500', indigo: 'bg-indigo-500', emerald: 'bg-emerald-500', rose: 'bg-rose-500', violet: 'bg-violet-500' }[tone]
  return (
    <li className="relative list-none text-slate-600">
      <span className={cn('absolute -left-[25px] top-0 flex h-4 w-4 items-center justify-center rounded-full text-white ring-2 ring-white', c)}>
        <Icon className="h-2.5 w-2.5" />
      </span>
      {children}
    </li>
  )
}

/** Staff enter what the supplier said on the phone / WhatsApp. */
function RecordAnswer({ r, services, state, onDone }: { r: SupplierRequest; services: VnService[]; state: VnServicesState; onDone: () => void }) {
  const [rows, setRows] = useState<Record<string, { answer: 'CONFIRMED' | 'DECLINED' | null; ref: string; note: string }>>(
    () => Object.fromEntries(services.map(s => [s.id, { answer: null, ref: '', note: '' }])),
  )
  const [busy, setBusy] = useState(false)
  const picked = Object.entries(rows).filter(([, v]) => v.answer)
  const missingReason = picked.some(([, v]) => v.answer === 'DECLINED' && !v.note.trim())
  const set = (id: string, p: Partial<{ answer: 'CONFIRMED' | 'DECLINED' | null; ref: string; note: string }>) =>
    setRows(r0 => ({ ...r0, [id]: { ...r0[id], ...p } }))
  const save = async () => {
    setBusy(true)
    const ok = await state.answer(r.id, picked.map(([serviceId, v]) => ({ serviceId, answer: v.answer!, ref: v.ref || null, note: v.note || null })))
    setBusy(false)
    if (ok) onDone()
  }
  return (
    <div className="mx-4 mt-3 space-y-2 rounded-xl border border-sky-200 bg-sky-50/50 p-3">
      <p className="text-[11px] font-semibold text-sky-800">What did {r.providerName} say?</p>
      {services.map(s => {
        const v = rows[s.id]
        return (
          <div key={s.id} className="rounded-lg bg-white p-2 ring-1 ring-slate-200">
            <div className="flex items-center gap-2">
              <span className="min-w-0 flex-1 truncate text-xs font-semibold text-slate-700">{s.title}</span>
              {(['CONFIRMED', 'DECLINED'] as const).map(a => (
                <button key={a} onClick={() => set(s.id, { answer: v.answer === a ? null : a })}
                  className={cn('rounded-md px-2 py-1 text-[10px] font-bold ring-1',
                    v.answer === a
                      ? a === 'CONFIRMED' ? 'bg-emerald-600 text-white ring-emerald-600' : 'bg-rose-600 text-white ring-rose-600'
                      : 'bg-white text-slate-500 ring-slate-200 hover:bg-slate-50')}>
                  {a === 'CONFIRMED' ? 'Confirmed' : "Can't do"}
                </button>
              ))}
            </div>
            {v.answer === 'CONFIRMED' && (
              <input value={v.ref} onChange={e => set(s.id, { ref: e.target.value })} placeholder="Confirmation no. (optional)" className={cn(inputCls, 'mt-1.5 py-1.5 text-xs')} />
            )}
            {v.answer === 'DECLINED' && (
              <input value={v.note} onChange={e => set(s.id, { note: e.target.value })} placeholder="Why? (full, closed, no vehicle…)" className={cn(inputCls, 'mt-1.5 py-1.5 text-xs')} />
            )}
          </div>
        )
      })}
      <div className="flex justify-end gap-2">
        <button onClick={onDone} className="rounded-lg px-3 py-1.5 text-xs font-medium text-slate-600 hover:bg-white">Cancel</button>
        <button onClick={save} disabled={busy || !picked.length || missingReason}
          className="flex items-center gap-1 rounded-lg bg-sky-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-sky-700 disabled:opacity-40">
          {busy && <Loader2 className="h-3.5 w-3.5 animate-spin" />}Save answer
        </button>
      </div>
    </div>
  )
}

// ── Compose ──────────────────────────────────────────────────────────────────

function Compose({ provider, preselect, services, state, myEmail, bookingRef, onBack, onSent }: {
  provider: string
  preselect?: string[]
  services: VnService[]
  state: VnServicesState
  myEmail?: string | null
  bookingRef: string
  onBack: () => void
  onSent: () => void
}) {
  const [picked, setPicked] = useState<Set<string>>(
    () => new Set(preselect?.length ? preselect : services.filter(s => s.status !== 'CONFIRMED').map(s => s.id)),
  )
  const [to, setTo] = useState('')
  const [cc, setCc] = useState('')
  const [subject, setSubject] = useState('')
  const [note, setNote] = useState('')
  const [draft, setDraft] = useState<ComposedRequest | null>(null)
  const [building, setBuilding] = useState(false)
  const [edited, setEdited] = useState(false)
  const [stale, setStale] = useState(false)
  const [sending, setSending] = useState(false)
  const [newThread, setNewThread] = useState(false)
  const addrInit = useRef(false)
  const bodyRef = useRef<HTMLDivElement>(null)
  const ids = useMemo(() => Array.from(picked), [picked])

  const build = useCallback(async () => {
    if (!ids.length) return
    setBuilding(true)
    const d = await state.compose({ providerName: provider, serviceIds: ids, note: note.trim() || null, newThread })
    setBuilding(false)
    if (!d) return
    const switched = draft && !!draft.thread !== !!d.thread
    setDraft(d)
    setSubject(d.subject)
    setEdited(false)
    setStale(false)
    if (bodyRef.current) bodyRef.current.innerHTML = d.html
    if (!addrInit.current || switched) {
      addrInit.current = true
      setTo(d.to.join(', '))
      setCc(Array.from(new Set([...d.cc, ...(myEmail ? [myEmail] : [])])).join(', '))
    }
  }, [ids, note, provider, state, myEmail, newThread, draft])

  // Rebuild as parts / note change — unless the email was edited by hand.
  const first = useRef(true)
  useEffect(() => {
    if (first.current) { first.current = false; void build(); return }
    if (edited) { setStale(true); return }
    const t = setTimeout(() => { void build() }, 450)
    return () => clearTimeout(t)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ids.join('|'), note, newThread])

  const toList = split(to)
  const ccList = split(cc)
  const bad = [...toList, ...ccList].find(a => !isEmail(a))
  const canSend = !!draft && toList.length > 0 && ids.length > 0 && !bad && !sending && !building

  const send = async () => {
    if (!canSend) return
    setSending(true)
    const res = await state.sendRequest({
      providerName: provider, serviceIds: ids, to: toList, cc: ccList, note: note.trim() || null,
      subject: subject.trim() || null,
      bodyHtml: edited && bodyRef.current ? bodyRef.current.innerHTML : null,
      newThread,
    })
    setSending(false)
    if (res) onSent()
  }

  const toggle = (id: string) => setPicked(p => { const n = new Set(p); if (n.has(id)) n.delete(id); else n.add(id); return n })

  return (
    <>
      <header className="flex items-center gap-3 border-b border-slate-200 px-5 py-4">
        <button onClick={onBack} disabled={sending} className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100"><ArrowLeft className="h-5 w-5" /></button>
        <div className="min-w-0 flex-1">
          <p className="text-[11px] font-semibold uppercase tracking-widest text-teal-700">Request availability · {bookingRef}</p>
          <h3 className="truncate text-base font-bold text-slate-900">{provider}</h3>
        </div>
        {draft && (
          <span className="flex items-center gap-1.5 rounded-full bg-slate-100 px-2.5 py-1 text-[11px] font-semibold text-slate-600">
            {draft.logoUrl ? <img src={draft.logoUrl} alt="" className="h-4 max-w-[60px] object-contain" /> : <Sparkles className="h-3.5 w-3.5" />}
            {draft.sender}
          </span>
        )}
      </header>

      <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-5">
        {(draft?.thread || newThread) && (
          <div className={cn('flex items-start gap-2.5 rounded-xl border px-3 py-2.5 text-xs',
            newThread ? 'border-slate-200 bg-slate-50 text-slate-700' : 'border-sky-200 bg-sky-50 text-sky-900')}>
            <MessageSquareReply className="mt-0.5 h-4 w-4 flex-shrink-0" />
            <div className="min-w-0 flex-1">
              {newThread ? (
                <p>A <b>new email thread</b> will be started with {provider}.</p>
              ) : draft?.thread && (
                <p>
                  Goes as a <b>reply in the same thread</b> with {provider} (started {ago(draft.thread.sentAt)}) —{' '}
                  {draft.mode === 'ADD' ? <><b>{draft.thread.newParts}</b> new part{draft.thread.newParts === 1 ? '' : 's'} added to the same request and confirm link.</> : <>a reminder for the parts below.</>}
                </p>
              )}
              <button onClick={() => setNewThread(v => !v)} disabled={building || sending}
                className="mt-1 text-[11px] font-semibold underline decoration-dotted underline-offset-2 hover:text-teal-700">
                {newThread ? 'Use the existing thread instead' : 'Start a new email instead'}
              </button>
            </div>
          </div>
        )}
        <div className="grid grid-cols-1 gap-3">
          <Field label="To">
            <input value={to} onChange={e => setTo(e.target.value)} placeholder="supplier@example.com" className={inputCls} />
            {!toList.length && draft && <p className="mt-1 text-[11px] text-amber-600">No email saved for this supplier — type it here (add it in VN Suppliers to remember it).</p>}
          </Field>
          <Field label="CC" hint="Settings → default CC is filled in; add or remove anyone">
            <input value={cc} onChange={e => setCc(e.target.value)} placeholder="desk@…" className={inputCls} />
          </Field>
          {bad && <p className="rounded-lg bg-rose-50 px-3 py-2 text-xs text-rose-700">&quot;{bad}&quot; is not an email address</p>}
          <Field label="Subject" hint={draft?.thread && !newThread ? 'a reply keeps the thread subject' : undefined}>
            <input value={subject} onChange={e => setSubject(e.target.value)} disabled={!!draft?.thread && !newThread}
              className={cn(inputCls, 'disabled:bg-slate-50 disabled:text-slate-500')} />
          </Field>
        </div>

        <Field label={`Parts · ${ids.length}`}>
          <div className="space-y-1.5">
            {services.map(s => {
              const on = picked.has(s.id)
              return (
                <button key={s.id} type="button" onClick={() => toggle(s.id)}
                  className={cn('flex w-full items-center gap-2 rounded-xl border px-2.5 py-2 text-left text-xs transition-colors',
                    on ? 'border-teal-300 bg-teal-50' : 'border-slate-200 hover:bg-slate-50')}>
                  {on ? <CheckSquare className="h-4 w-4 flex-shrink-0 text-teal-600" /> : <Square className="h-4 w-4 flex-shrink-0 text-slate-300" />}
                  <KindTile kind={s.kind} size="sm" />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-semibold text-slate-800">{s.title}</span>
                    <span className="block text-[10px] text-slate-500">{KIND_CONFIG[s.kind].label} · {longDate(s.serviceDate)}{s.timeFrom ? ` · ${s.timeFrom}` : ''}</span>
                  </span>
                  <StatusPill status={s.status} />
                </button>
              )
            })}
          </div>
        </Field>

        <Field label="Note to the supplier" hint="optional — shown in an orange box in the email">
          <textarea value={note} onChange={e => setNote(e.target.value)} rows={2}
            placeholder="Thanh toán… / Payment, special requests, vegetarian meals…" className={inputCls} />
        </Field>

        <div className="overflow-hidden rounded-2xl border border-slate-200">
          <div className="flex items-center gap-2 border-b border-slate-200 bg-slate-50 px-3 py-2 text-[11px]">
            <Pencil className="h-3.5 w-3.5 text-slate-400" />
            <span className="font-semibold text-slate-600">Email — click anywhere in it to edit</span>
            {edited && <span className="rounded-full bg-amber-100 px-1.5 py-px font-semibold text-amber-700">edited</span>}
            {building && <Loader2 className="h-3.5 w-3.5 animate-spin text-slate-400" />}
            <button onClick={() => void build()} disabled={building || !ids.length}
              className="ml-auto flex items-center gap-1 rounded-md px-2 py-1 font-semibold text-slate-500 hover:bg-white hover:text-teal-700 disabled:opacity-40">
              <RefreshCw className="h-3 w-3" />{edited ? 'Discard edits & rebuild' : 'Rebuild'}
            </button>
          </div>
          {stale && (
            <p className="border-b border-amber-200 bg-amber-50 px-3 py-1.5 text-[11px] text-amber-800">
              Parts or note changed after you edited the email — press <b>Discard edits &amp; rebuild</b> to bring them in, or keep your version.
            </p>
          )}
          {!ids.length && <p className="px-4 py-10 text-center text-sm text-slate-400">Pick at least one part</p>}
          <div ref={bodyRef} contentEditable={!!draft && !sending} suppressContentEditableWarning
            onInput={() => setEdited(true)}
            className={cn('max-h-[52vh] min-h-[240px] overflow-auto bg-white p-4 outline-none focus:ring-2 focus:ring-inset focus:ring-teal-100', !ids.length && 'hidden')} />
          <p className="border-t border-slate-100 bg-slate-50 px-3 py-1.5 text-[10px] text-slate-500">
            The green button carries the supplier&apos;s own confirm link (put in when sent). If you delete it, it is added back at the end.
          </p>
        </div>
      </div>

      <footer className="flex items-center gap-2 border-t border-slate-200 bg-white px-5 py-3">
        <p className="flex items-center gap-1 text-[11px] text-slate-500"><Clock className="h-3.5 w-3.5" />Planned parts become Requested. Replies are read by AI.</p>
        <div className="ml-auto flex items-center gap-2">
          <button onClick={onBack} disabled={sending} className="rounded-lg px-3 py-2 text-sm font-medium text-slate-600 hover:bg-slate-100">Back</button>
          <button onClick={send} disabled={!canSend}
            className="flex items-center gap-1.5 rounded-lg bg-teal-600 px-4 py-2 text-sm font-semibold text-white shadow-sm hover:bg-teal-700 disabled:opacity-50">
            {sending ? <Loader2 className="h-4 w-4 animate-spin" /> : <MailOpen className="h-4 w-4" />}
            {draft?.thread && !newThread ? (draft.mode === 'ADD' ? 'Add to thread' : 'Send reminder') : 'Send'}{ids.length > 1 ? ` (${ids.length} parts)` : ''}
          </button>
        </div>
      </footer>
    </>
  )
}

function Field({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }) {
  return (
    <div>
      <p className="mb-1 text-[11px] font-semibold uppercase tracking-wide text-slate-500">
        {label}{hint && <span className="ml-1 font-normal normal-case text-slate-400">— {hint}</span>}
      </p>
      {children}
    </div>
  )
}
