'use client'

/**
 * Booking mail thread — the ERP's confirmation emails for a B2B booking, read
 * and answered from OPS.
 *
 * Used in two places:
 *   - Mail Box (booking page) → "Booking thread" tab   (variant 'modal')
 *   - Agenda page → "Agenda check with mail" split view (variant 'panel'),
 *     where the agenda's live rows are passed in so the day-by-day check
 *     follows the desk's edits before they are even saved.
 *
 * Three views over one thread:
 *   Mail   the email itself (sandboxed frame), revision timeline on top
 *   Check  what the mail says vs. what OPS holds — dates, pax, flights,
 *          hotels, and every programme day against the agenda
 *   Sent   what OPS already sent for this booking
 * plus a composer that replies INTO the thread, signed with your name.
 * Backend: src/app/api/bookings/[ref]/mail-thread/*.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { toast } from 'sonner'
import {
  Mail, RefreshCw, X, Reply, Send, Loader2, Paperclip, CheckCircle2, AlertTriangle, Info,
  CalendarDays, Plane, Hotel, ListChecks, Inbox, Copy, ChevronDown, ChevronUp, Link2, Unlink,
  FileText, ClipboardList, Sparkles, ShieldCheck, Plus, MousePointerClick, Maximize2, Minimize2,
} from 'lucide-react'
import { cn, formatDateTime } from '@/lib/utils'
import { serviceTypeLabel } from '@/lib/service-types'

/* eslint-disable @typescript-eslint/no-explicit-any */

// ─── Types mirroring the API ─────────────────────────────────────────────────

interface ThreadEmail {
  id: number
  kind: string
  kindLabel: string
  isMailbox: boolean
  invoice: string | null
  revision: number | null
  matchedBy: 'revision' | 'tour_ref'
  subject: string
  from: string
  fromName: string
  at: string | null
  hasAttachments: boolean
}

interface SentThread {
  id: string
  subject: string
  toAddresses: string
  ccAddresses: string
  status: string
  error: string | null
  replyCount: number
  unreadReplies: number
  lastMessageAt: string
  createdAt: string
  sentByName: string | null
}

export interface MailAgendaDay {
  date: string
  serviceType: string
  location: string
  fromPoint: string
  toPoint: string
  details: string
  isLeisure: boolean
}

interface ThreadPayload {
  booking: { bookingRef: string; agent: string | null; cntl: string | null }
  emails: ThreadEmail[]
  sent: SentThread[]
  selected: number | null
  agendaDays: MailAgendaDay[]
  threading: boolean
  erpError: string | null
}

interface MailCheck { key: string; label: string; status: 'ok' | 'warn' | 'info'; detail: string }

interface EmailPayload {
  email: {
    id: number; subject: string; from: string; fromName: string; at: string | null; html: string
    kind: string; kindLabel: string
    attachments: { name: string; size: number | null }[]
    parsed: { travelStart: string | null; travelEnd: string | null; pax: number | null; guest: string | null; fileHandler: string | null; tourRef: string | null }
  }
  facts: {
    flights: { no: string; airline: string; date: string | null; from: string; dep: string; to: string; arr: string; onBooking: boolean }[]
    hotels: { city: string; name: string; checkIn: string | null; checkOut: string | null; nights: number | null; room: string; meal: string; onBooking: boolean }[]
    days: { n: number; date: string | null; title: string; text: string }[]
  }
  checks: MailCheck[]
}

interface ComposePayload {
  subject: string
  threaded: boolean
  threadNote: string | null
  people: { email: string; name: string; role: string }[]
  leftOut: { email: string; why: string }[]
  agentTo: string[]
  suggestedTo: string[]
  suggestedCc: string[]
  lockedCc: string[]
  internal: { email: string; name: string; alwaysCc: boolean }[]
  testMode: { enabled: boolean; to: string; cc: string }
  sender: string
  you: { name: string; email: string }
  snippets: { agenda: string; booking: string; signature: string }
  agendaItems: number
}

// ─── Small helpers ───────────────────────────────────────────────────────────

const fmtDay = (d: string | null) =>
  d ? new Date(`${d}T00:00:00Z`).toLocaleDateString('en-GB', { weekday: 'short', day: '2-digit', month: 'short', timeZone: 'UTC' }) : '—'

const revLabel = (e: ThreadEmail) =>
  e.revision ? `R${e.revision}` : e.kind === 'as_api' ? 'AS' : e.kind === 'b2c' ? 'B2C' : e.isMailbox ? 'Mail' : 'Rec'

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

function frameDoc(html: string) {
  return `<!doctype html><html><head><meta charset="utf-8"><base target="_blank"><style>
    html,body{margin:0;background:#fff}
    body{padding:18px 20px;font-family:Segoe UI,Arial,Helvetica,sans-serif;font-size:13px;color:#1e293b;word-wrap:break-word}
    img{max-width:100%;height:auto} table{max-width:100%}
  </style></head><body>${html}</body></html>`
}

function StatusIcon({ status, className }: { status: 'ok' | 'warn' | 'info'; className?: string }) {
  if (status === 'ok') return <CheckCircle2 className={cn('text-emerald-500', className)} />
  if (status === 'warn') return <AlertTriangle className={cn('text-amber-500', className)} />
  return <Info className={cn('text-sky-500', className)} />
}

// ─── Recipients ──────────────────────────────────────────────────────────────

function Recipients({
  label, values, onChange, locked = [], suggestions,
}: {
  label: string
  values: string[]
  onChange: (v: string[]) => void
  locked?: string[]
  suggestions: { email: string; name: string; tag: string }[]
}) {
  const [draft, setDraft] = useState('')
  const [open, setOpen] = useState(false)
  const has = (e: string) => [...values, ...locked].some(v => v.toLowerCase() === e.toLowerCase())
  const commit = (raw: string) => {
    const next = [...values]
    for (const p of raw.split(/[,;\s]+/).map(s => s.trim()).filter(Boolean)) {
      if (p.includes('@') && !next.some(v => v.toLowerCase() === p.toLowerCase()) && !locked.some(v => v.toLowerCase() === p.toLowerCase())) next.push(p)
    }
    onChange(next)
    setDraft('')
  }
  const unused = suggestions.filter(s => !has(s.email))

  return (
    <div className="relative flex items-start gap-2">
      <span className="w-7 shrink-0 pt-1.5 text-[11px] font-bold uppercase tracking-wider text-slate-400">{label}</span>
      <div className="flex min-w-0 flex-1 flex-wrap items-center gap-1 rounded-lg border border-slate-200 bg-white px-1.5 py-1 focus-within:border-indigo-400 focus-within:ring-2 focus-within:ring-indigo-100">
        {locked.map(e => (
          <span key={`l-${e}`} title="Always copied — Mail Box Settings" className="inline-flex items-center gap-1 rounded-md bg-slate-100 px-1.5 py-0.5 text-[11px] text-slate-500">
            <ShieldCheck className="h-3 w-3" />{e}
          </span>
        ))}
        {values.map(e => (
          <span key={e} className="inline-flex items-center gap-1 rounded-md border border-indigo-200 bg-indigo-50 py-0.5 pl-1.5 pr-0.5 text-[11px] font-medium text-indigo-700">
            {e}
            <button type="button" onClick={() => onChange(values.filter(v => v !== e))} className="rounded p-0.5 hover:bg-indigo-100" aria-label={`Remove ${e}`}>
              <X className="h-3 w-3" />
            </button>
          </span>
        ))}
        <input
          value={draft}
          onChange={e => setDraft(e.target.value)}
          onFocus={() => setOpen(true)}
          onBlur={() => { setTimeout(() => setOpen(false), 150); if (draft.trim()) commit(draft) }}
          onKeyDown={e => {
            if (['Enter', ',', ';', 'Tab'].includes(e.key) && draft.trim()) { e.preventDefault(); commit(draft) }
            else if (e.key === 'Backspace' && !draft && values.length) onChange(values.slice(0, -1))
          }}
          placeholder={values.length || locked.length ? '' : 'name@company.com'}
          className="min-w-[120px] flex-1 border-0 bg-transparent p-0.5 text-xs focus:outline-none focus:ring-0"
        />
      </div>
      {open && unused.length > 0 && (
        <div className="absolute left-9 right-0 top-full z-30 mt-1 max-h-52 overflow-y-auto rounded-xl border border-slate-200 bg-white p-1 shadow-xl">
          {unused.map(s => (
            <button key={s.email} type="button" onMouseDown={e => { e.preventDefault(); commit(s.email) }}
              className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left hover:bg-slate-50">
              <span className="min-w-0 flex-1">
                <span className="block truncate text-xs font-semibold text-slate-800">{s.name || s.email}</span>
                <span className="block truncate text-[10px] text-slate-400">{s.email}</span>
              </span>
              <span className="shrink-0 rounded bg-slate-100 px-1.5 py-px text-[9px] font-bold uppercase text-slate-500">{s.tag}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  )
}

// ─── The component ───────────────────────────────────────────────────────────

export default function BookingMailThread({
  bookingRef, variant, liveDays, onJumpToDate, onClose, expanded, onToggleExpand,
}: {
  bookingRef: string
  variant: 'modal' | 'panel'
  /** Agenda rows as they are on screen (agenda page) — falls back to the saved chart. */
  liveDays?: MailAgendaDay[]
  onJumpToDate?: (date: string) => void
  onClose?: () => void
  expanded?: boolean
  onToggleExpand?: () => void
}) {
  const [data, setData] = useState<ThreadPayload | null>(null)
  const [loading, setLoading] = useState(true)
  const [selected, setSelected] = useState<number | null>(null)
  const [detail, setDetail] = useState<EmailPayload | null>(null)
  const [detailLoading, setDetailLoading] = useState(false)
  const [view, setView] = useState<'mail' | 'check' | 'sent'>('mail')
  const [composeOpen, setComposeOpen] = useState(false)

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const res = await fetch(`/api/bookings/${encodeURIComponent(bookingRef)}/mail-thread`, { cache: 'no-store' })
      const json = await res.json()
      if (!json.success) throw new Error(json.error)
      setData(json.data)
      setSelected(prev => (prev && json.data.emails.some((e: ThreadEmail) => e.id === prev)) ? prev : json.data.selected)
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not load the mail thread')
    } finally {
      setLoading(false)
    }
  }, [bookingRef])

  useEffect(() => { void load() }, [load])

  useEffect(() => {
    if (!selected) { setDetail(null); return }
    let live = true
    setDetailLoading(true)
    fetch(`/api/bookings/${encodeURIComponent(bookingRef)}/mail-thread/${selected}`, { cache: 'no-store' })
      .then(r => r.json())
      .then(json => {
        if (!live) return
        if (!json.success) throw new Error(json.error)
        setDetail(json.data)
      })
      .catch(err => live && toast.error(err instanceof Error ? err.message : 'Could not open the email'))
      .finally(() => live && setDetailLoading(false))
    return () => { live = false }
  }, [bookingRef, selected])

  const emails = useMemo(() => data?.emails ?? [], [data])
  // R1 → R2 → …, the way the revisions happened (time breaks ties / no revision).
  const timeline = useMemo(() => [...emails].sort((a, b) =>
    (a.revision ?? 999) - (b.revision ?? 999) || String(a.at ?? '').localeCompare(String(b.at ?? ''))), [emails])
  const current = emails.find(e => e.id === selected) ?? null
  const days = useMemo(() => liveDays ?? data?.agendaDays ?? [], [liveDays, data])

  // ── Day-by-day: the mail's programme against the agenda ──
  const dayRows = useMemo(() => {
    const mailDays = detail?.facts.days ?? []
    const dates = new Set<string>()
    mailDays.forEach(d => d.date && dates.add(d.date))
    days.forEach(d => d.date && dates.add(d.date))
    return Array.from(dates).sort().map(date => {
      const mail = mailDays.find(d => d.date === date) ?? null
      const agenda = days.filter(d => d.date === date)
      const mailText = `${mail?.title ?? ''} ${mail?.text ?? ''}`.toLowerCase()
      const agendaText = agenda.map(a => `${a.location} ${a.fromPoint} ${a.toPoint} ${a.details}`).join(' ').toLowerCase()
      let status: 'ok' | 'missing' | 'extra' | 'hint' = 'ok'
      let note = ''
      if (mail && !agenda.length) { status = 'missing'; note = 'No agenda row on this day' }
      else if (!mail && agenda.length && mailDays.length) { status = 'extra'; note = 'Not in the mail programme' }
      else if (mail && /airport/.test(mailText) && !/airport/.test(agendaText)) { status = 'hint'; note = 'Mail mentions an airport transfer' }
      else if (mail && /leisure/.test(mailText) && agenda.length && !agenda.some(a => a.isLeisure || /leisure/i.test(`${a.details} ${a.location}`))) {
        status = 'hint'; note = 'Mail says leisure day'
      }
      return { date, mail, agenda, status, note }
    })
  }, [detail, days])

  const dayIssues = dayRows.filter(r => r.status !== 'ok').length
  const checkIssues = (detail?.checks.filter(c => c.status === 'warn').length ?? 0) + dayIssues

  const isPanel = variant === 'panel'

  // ── Render ──
  return (
    <div className="relative flex h-full min-h-0 flex-col overflow-hidden bg-white">
      {/* Header */}
      <div className="shrink-0 bg-gradient-to-r from-indigo-700 via-violet-700 to-indigo-600 px-4 py-3 text-white">
        <div className="flex items-center gap-3">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-white/15 ring-1 ring-white/20">
            <Mail className="h-4 w-4" />
          </div>
          <div className="min-w-0 flex-1">
            <p className="text-sm font-extrabold leading-none">Mail thread</p>
            <p className="mt-1 truncate text-[11px] text-white/70">
              {loading ? 'Loading…' : `${emails.length} email${emails.length === 1 ? '' : 's'} from the ERP · ${data?.sent.length ?? 0} sent from OPS`}
              {data?.booking.cntl ? ` · ${data.booking.cntl}` : ''}
            </p>
          </div>
          <button onClick={() => void load()} title="Refresh" className="rounded-lg p-1.5 text-white/70 hover:bg-white/15 hover:text-white">
            <RefreshCw className={cn('h-4 w-4', loading && 'animate-spin')} />
          </button>
          {onToggleExpand && (
            <button onClick={onToggleExpand} title={expanded ? 'Narrower' : 'Wider'} className="hidden rounded-lg p-1.5 text-white/70 hover:bg-white/15 hover:text-white lg:block">
              {expanded ? <Minimize2 className="h-4 w-4" /> : <Maximize2 className="h-4 w-4" />}
            </button>
          )}
          <button
            onClick={() => setComposeOpen(o => !o)}
            disabled={!current}
            className="inline-flex items-center gap-1.5 rounded-lg bg-white px-3 py-1.5 text-xs font-bold text-indigo-700 shadow hover:bg-indigo-50 disabled:opacity-50"
          >
            <Reply className="h-3.5 w-3.5" /> Reply in thread
          </button>
          {onClose && (
            <button onClick={onClose} title="Close" className="rounded-lg p-1.5 text-white/70 hover:bg-white/15 hover:text-white">
              <X className="h-4 w-4" />
            </button>
          )}
        </div>

        {/* Revision timeline */}
        {timeline.length > 0 && (
          <div className="mt-2.5 flex items-center gap-1 overflow-x-auto pb-0.5">
            <span className="mr-1 text-[9px] font-bold uppercase tracking-widest text-white/50">Timeline</span>
            {timeline.map((e, i) => (
              <div key={e.id} className="flex items-center">
                {i > 0 && <span className="mx-0.5 h-px w-3 bg-white/30" />}
                <button
                  onClick={() => { setSelected(e.id); setView('mail') }}
                  title={`${e.kindLabel} · ${e.subject} · ${e.at ? formatDateTime(e.at) : ''}`}
                  className={cn(
                    'rounded-full px-2.5 py-0.5 text-[10px] font-extrabold transition-all',
                    e.id === selected ? 'bg-white text-indigo-700 ring-2 ring-white/60' : e.isMailbox ? 'bg-pink-500/90 text-white hover:bg-pink-500' : 'bg-white/15 text-white/80 hover:bg-white/25',
                  )}
                >
                  {revLabel(e)}
                </button>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* View switch */}
      <div className="flex shrink-0 items-center gap-1 border-b border-slate-100 bg-slate-50 px-3 py-1.5">
        {([
          ['mail', 'Mail', Inbox, 0],
          ['check', isPanel ? 'Check vs agenda' : 'Check', ListChecks, checkIssues],
          ['sent', 'Sent from OPS', Send, data?.sent.length ?? 0],
        ] as const).map(([key, label, Icon, n]) => (
          <button key={key} onClick={() => setView(key)}
            className={cn('inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-xs font-bold transition-all',
              view === key ? 'bg-white text-slate-900 shadow-sm ring-1 ring-slate-200' : 'text-slate-500 hover:text-slate-800')}>
            <Icon className="h-3.5 w-3.5" /> {label}
            {n > 0 && (
              <span className={cn('rounded-full px-1.5 text-[10px]',
                key === 'check' ? 'bg-amber-100 text-amber-700' : 'bg-slate-200 text-slate-600')}>{n}</span>
            )}
            {key === 'check' && n === 0 && detail && <CheckCircle2 className="h-3 w-3 text-emerald-500" />}
          </button>
        ))}
        {data && !data.threading && (
          <span title="ERP_INVOICE_MAILBOX is not set on the server: replies go as RE: mails without thread headers"
            className="ml-auto inline-flex items-center gap-1 rounded-md bg-amber-50 px-1.5 py-0.5 text-[10px] font-semibold text-amber-700">
            <Unlink className="h-3 w-3" /> not threaded
          </span>
        )}
      </div>

      {/* Body */}
      <div className="relative min-h-0 flex-1">
        {loading && !data ? (
          <div className="flex h-full items-center justify-center"><Loader2 className="h-6 w-6 animate-spin text-slate-300" /></div>
        ) : data?.erpError ? (
          <Empty icon={AlertTriangle} title="ERP not reachable" note={data.erpError} />
        ) : emails.length === 0 ? (
          <Empty icon={Inbox} title="No ERP mail for this booking"
            note={`No confirmation email in the ERP is linked to ${bookingRef}${data?.booking.cntl ? ` or ${data.booking.cntl}` : ''}. Mail Box Compose can still write to the agent.`} />
        ) : view === 'mail' ? (
          <MailView current={current} detail={detail} loading={detailLoading} />
        ) : view === 'check' ? (
          <CheckView detail={detail} loading={detailLoading} dayRows={dayRows} onJumpToDate={onJumpToDate} usingLive={!!liveDays} />
        ) : (
          <SentView sent={data?.sent ?? []} />
        )}

        {composeOpen && current && (
          <Composer
            bookingRef={bookingRef}
            email={current}
            detail={detail}
            dock={isPanel}
            onClose={() => setComposeOpen(false)}
            onSent={() => { setComposeOpen(false); setView('sent'); void load() }}
          />
        )}
      </div>
    </div>
  )
}

function Empty({ icon: Icon, title, note }: { icon: typeof Inbox; title: string; note: string }) {
  return (
    <div className="flex h-full flex-col items-center justify-center px-8 text-center">
      <Icon className="h-9 w-9 text-slate-200" />
      <p className="mt-3 text-sm font-bold text-slate-600">{title}</p>
      <p className="mt-1 max-w-sm text-xs text-slate-400">{note}</p>
    </div>
  )
}

// ─── Mail view ───────────────────────────────────────────────────────────────

function MailView({ current, detail, loading }: { current: ThreadEmail | null; detail: EmailPayload | null; loading: boolean }) {
  if (!current) return <Empty icon={Inbox} title="Pick an email" note="Choose a revision on the timeline above." />
  const e = detail?.email
  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="shrink-0 border-b border-slate-100 px-4 py-2.5">
        <div className="flex items-start gap-2.5">
          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-indigo-100 text-[11px] font-extrabold text-indigo-700">
            {(current.fromName || current.from || '?').split(/\s+/).map(s => s[0]).join('').slice(0, 2).toUpperCase()}
          </div>
          <div className="min-w-0 flex-1">
            <p className="truncate text-sm font-bold text-slate-900">
              {current.fromName || current.from}
              <span className="ml-1 text-[11px] font-normal text-slate-400">&lt;{current.from}&gt;</span>
            </p>
            <div className="mt-0.5 flex flex-wrap items-center gap-1">
              <span className={cn('rounded px-1.5 py-px text-[9px] font-extrabold uppercase',
                current.isMailbox ? 'bg-pink-100 text-pink-700' : 'bg-slate-100 text-slate-600')}>{current.kindLabel}</span>
              {current.invoice && <span className="rounded bg-emerald-100 px-1.5 py-px text-[9px] font-extrabold text-emerald-700">{current.invoice}</span>}
              {current.matchedBy === 'tour_ref' && <span className="rounded bg-amber-100 px-1.5 py-px text-[9px] font-bold text-amber-700">matched by tour ref</span>}
              <span className="truncate text-[11px] text-slate-500">{current.subject}</span>
            </div>
          </div>
          <span className="shrink-0 text-[10px] text-slate-400">{current.at ? formatDateTime(current.at) : ''}</span>
        </div>
        {!!e?.attachments.length && (
          <div className="mt-2 flex flex-wrap gap-1">
            {e.attachments.map(a => (
              <span key={a.name} className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-slate-50 px-1.5 py-0.5 text-[10px] text-slate-600">
                <Paperclip className="h-3 w-3" />{a.name}
              </span>
            ))}
          </div>
        )}
      </div>
      <div className="relative min-h-0 flex-1 bg-slate-100">
        {loading || !e ? (
          <div className="flex h-full items-center justify-center"><Loader2 className="h-5 w-5 animate-spin text-slate-300" /></div>
        ) : (
          <iframe
            key={e.id}
            title={e.subject}
            srcDoc={frameDoc(e.html)}
            sandbox="allow-popups allow-popups-to-escape-sandbox"
            className="h-full w-full border-0 bg-white"
          />
        )}
      </div>
    </div>
  )
}

// ─── Check view ──────────────────────────────────────────────────────────────

type DayRow = {
  date: string
  mail: { n: number; date: string | null; title: string; text: string } | null
  agenda: MailAgendaDay[]
  status: 'ok' | 'missing' | 'extra' | 'hint'
  note: string
}

function CheckView({
  detail, loading, dayRows, onJumpToDate, usingLive,
}: {
  detail: EmailPayload | null
  loading: boolean
  dayRows: DayRow[]
  onJumpToDate?: (date: string) => void
  usingLive: boolean
}) {
  const [openDay, setOpenDay] = useState<string | null>(null)
  if (loading || !detail) return <div className="flex h-full items-center justify-center"><Loader2 className="h-5 w-5 animate-spin text-slate-300" /></div>
  const { facts, checks } = detail
  const missingFlights = facts.flights.filter(f => !f.onBooking)

  const copyFlights = async () => {
    const text = facts.flights.map(f => `${f.no} ${f.airline} ${f.date ?? ''} ${f.from} ${f.dep} → ${f.to} ${f.arr}`).join('\n')
    await navigator.clipboard.writeText(text).catch(() => {})
    toast.success('Flights copied — paste them into the booking\'s flight AI Auto-fill')
  }

  return (
    <div className="h-full space-y-3 overflow-y-auto bg-slate-50/60 p-3">
      {/* Summary */}
      <section className="rounded-xl border border-slate-200 bg-white p-3">
        <p className="mb-2 flex items-center gap-1.5 text-[10px] font-extrabold uppercase tracking-wider text-slate-500">
          <ListChecks className="h-3.5 w-3.5" /> Mail vs OPS booking
        </p>
        {checks.length === 0 ? (
          <p className="text-xs text-slate-400">Nothing in this mail could be compared.</p>
        ) : (
          <div className="grid gap-1.5 sm:grid-cols-2">
            {checks.map(c => (
              <div key={c.key} className={cn('flex items-start gap-2 rounded-lg border px-2.5 py-1.5',
                c.status === 'ok' ? 'border-emerald-100 bg-emerald-50/50' : c.status === 'warn' ? 'border-amber-200 bg-amber-50' : 'border-sky-100 bg-sky-50/60')}>
                <StatusIcon status={c.status} className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                <div className="min-w-0">
                  <p className="text-[11px] font-bold text-slate-800">{c.label}</p>
                  <p className="text-[11px] leading-snug text-slate-600">{c.detail}</p>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Day by day */}
      <section className="rounded-xl border border-slate-200 bg-white">
        <div className="flex items-center gap-1.5 border-b border-slate-100 px-3 py-2">
          <CalendarDays className="h-3.5 w-3.5 text-indigo-500" />
          <p className="text-[10px] font-extrabold uppercase tracking-wider text-slate-500">Day by day — mail programme vs agenda</p>
          {usingLive && <span className="ml-auto rounded bg-indigo-50 px-1.5 py-px text-[9px] font-bold text-indigo-600">LIVE · follows your edits</span>}
        </div>
        {dayRows.length === 0 ? (
          <p className="px-3 py-3 text-xs text-slate-400">This mail has no day programme and the agenda is empty.</p>
        ) : (
          <ol className="divide-y divide-slate-100">
            {dayRows.map(r => {
              const open = openDay === r.date
              const tone = r.status === 'ok' ? 'emerald' : r.status === 'hint' ? 'sky' : 'amber'
              return (
                <li key={r.date} className="group">
                  <div className="flex items-start gap-2.5 px-3 py-2">
                    <button
                      onClick={() => onJumpToDate?.(r.date)}
                      disabled={!onJumpToDate}
                      title={onJumpToDate ? 'Show this day in the agenda' : undefined}
                      className={cn('flex w-14 shrink-0 flex-col items-center rounded-lg border py-1 transition-all',
                        tone === 'emerald' ? 'border-emerald-200 bg-emerald-50 text-emerald-700' : tone === 'sky' ? 'border-sky-200 bg-sky-50 text-sky-700' : 'border-amber-300 bg-amber-50 text-amber-700',
                        onJumpToDate && 'hover:scale-105 hover:shadow')}
                    >
                      <span className="text-[9px] font-bold uppercase">{r.mail ? `Day ${r.mail.n}` : '—'}</span>
                      <span className="text-[11px] font-extrabold leading-tight">{fmtDay(r.date)}</span>
                      {onJumpToDate && <MousePointerClick className="mt-0.5 h-2.5 w-2.5 opacity-0 group-hover:opacity-70" />}
                    </button>
                    <div className="grid min-w-0 flex-1 gap-2 sm:grid-cols-2">
                      <div className="min-w-0">
                        <p className="text-[9px] font-bold uppercase tracking-wider text-slate-400">Agenda</p>
                        {r.agenda.length === 0 ? (
                          <p className="text-[11px] font-semibold text-amber-600">No row</p>
                        ) : r.agenda.map((a, i) => (
                          <p key={i} className="truncate text-[11px] text-slate-700">
                            <span className="font-semibold">{a.isLeisure ? 'Leisure' : serviceTypeLabel(a.serviceType)}</span>
                            {' · '}{[a.fromPoint, a.toPoint].filter(Boolean).join(' → ') || a.location}
                          </p>
                        ))}
                      </div>
                      <div className="min-w-0">
                        <p className="text-[9px] font-bold uppercase tracking-wider text-slate-400">Mail</p>
                        {r.mail ? (
                          <button onClick={() => setOpenDay(open ? null : r.date)} className="block w-full text-left">
                            <p className="truncate text-[11px] font-semibold text-slate-800">{r.mail.title || '—'}</p>
                            <p className={cn('text-[11px] leading-snug text-slate-500', !open && 'line-clamp-2')}>{r.mail.text}</p>
                          </button>
                        ) : <p className="text-[11px] text-slate-400">Not in the programme</p>}
                      </div>
                    </div>
                  </div>
                  {(r.note || open) && (
                    <div className="flex items-center gap-2 px-3 pb-2 pl-[5.25rem]">
                      {r.note && (
                        <span className={cn('inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[10px] font-semibold',
                          tone === 'sky' ? 'bg-sky-50 text-sky-700' : 'bg-amber-50 text-amber-700')}>
                          <StatusIcon status={tone === 'sky' ? 'info' : 'warn'} className="h-3 w-3" /> {r.note}
                        </span>
                      )}
                      {r.mail && (
                        <button
                          onClick={async () => {
                            await navigator.clipboard.writeText(`${r.mail!.title}\n${r.mail!.text}`.trim()).catch(() => {})
                            toast.success(`Day ${r.mail!.n} text copied`)
                          }}
                          className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[10px] font-semibold text-slate-500 hover:bg-slate-100"
                        >
                          <Copy className="h-3 w-3" /> Copy mail text
                        </button>
                      )}
                      {r.mail && (
                        <button onClick={() => setOpenDay(open ? null : r.date)} className="ml-auto text-slate-400 hover:text-slate-600">
                          {open ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
                        </button>
                      )}
                    </div>
                  )}
                </li>
              )
            })}
          </ol>
        )}
      </section>

      {/* Flights */}
      {facts.flights.length > 0 && (
        <section className="rounded-xl border border-slate-200 bg-white p-3">
          <div className="mb-2 flex items-center gap-1.5">
            <Plane className="h-3.5 w-3.5 text-sky-500" />
            <p className="text-[10px] font-extrabold uppercase tracking-wider text-slate-500">Flights in the mail</p>
            <button onClick={copyFlights} className="ml-auto inline-flex items-center gap-1 rounded-md border border-slate-200 px-2 py-0.5 text-[10px] font-bold text-slate-600 hover:bg-slate-50">
              <Copy className="h-3 w-3" /> Copy for Auto-fill
            </button>
          </div>
          <div className="space-y-1">
            {facts.flights.map(f => (
              <div key={`${f.no}-${f.date}`} className="flex items-center gap-2 text-[11px]">
                {f.onBooking ? <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-500" /> : <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-amber-500" />}
                <span className="w-14 shrink-0 font-mono font-bold text-slate-800">{f.no}</span>
                <span className="w-16 shrink-0 text-slate-500">{fmtDay(f.date)}</span>
                <span className="min-w-0 truncate text-slate-700">{f.from} {f.dep} → {f.to} {f.arr} <span className="text-slate-400">· {f.airline}</span></span>
              </div>
            ))}
          </div>
          {missingFlights.length > 0 && (
            <p className="mt-2 rounded-lg bg-amber-50 px-2 py-1 text-[10px] text-amber-800">
              {missingFlights.length} flight{missingFlights.length === 1 ? ' is' : 's are'} not on the booking — airport meeting times on the agenda stay empty until they are added.
            </p>
          )}
        </section>
      )}

      {/* Hotels */}
      {facts.hotels.length > 0 && (
        <section className="rounded-xl border border-slate-200 bg-white p-3">
          <p className="mb-2 flex items-center gap-1.5 text-[10px] font-extrabold uppercase tracking-wider text-slate-500">
            <Hotel className="h-3.5 w-3.5 text-violet-500" /> Hotels in the mail
          </p>
          <div className="space-y-1">
            {facts.hotels.map((h, i) => (
              <div key={i} className="flex items-start gap-2 text-[11px]">
                {/^own arrangement$/i.test(h.name.trim()) ? <Info className="mt-px h-3.5 w-3.5 shrink-0 text-sky-500" />
                  : h.onBooking ? <CheckCircle2 className="mt-px h-3.5 w-3.5 shrink-0 text-emerald-500" />
                    : <AlertTriangle className="mt-px h-3.5 w-3.5 shrink-0 text-amber-500" />}
                <span className="w-24 shrink-0 font-semibold text-slate-700">{h.city}</span>
                <span className="min-w-0 flex-1 text-slate-700">{h.name}<span className="text-slate-400"> · {fmtDay(h.checkIn)} → {fmtDay(h.checkOut)}{h.nights ? ` · ${h.nights}N` : ''}</span></span>
              </div>
            ))}
          </div>
        </section>
      )}
    </div>
  )
}

// ─── Sent view ───────────────────────────────────────────────────────────────

function SentView({ sent }: { sent: SentThread[] }) {
  if (!sent.length) return <Empty icon={Send} title="Nothing sent from OPS yet" note="Replies you send in the thread, and every Mail Box send for this booking, appear here." />
  return (
    <div className="h-full space-y-1.5 overflow-y-auto bg-slate-50/60 p-3">
      {sent.map(t => (
        <div key={t.id} className="rounded-xl border border-slate-200 bg-white px-3 py-2">
          <div className="flex items-start gap-2">
            <p className="min-w-0 flex-1 truncate text-xs font-bold text-slate-800">{t.subject}</p>
            <span className={cn('shrink-0 rounded px-1.5 py-px text-[10px] font-bold',
              t.status === 'FAILED' ? 'bg-rose-100 text-rose-700' : t.status === 'REPLIED' ? 'bg-emerald-100 text-emerald-700' : 'bg-slate-100 text-slate-600')}>
              {t.status === 'REPLIED' ? `${t.replyCount} repl${t.replyCount === 1 ? 'y' : 'ies'}` : t.status}
            </span>
          </div>
          <p className="mt-0.5 truncate text-[10px] text-slate-500">To {t.toAddresses}{t.ccAddresses ? ` · Cc ${t.ccAddresses}` : ''}</p>
          <p className="mt-0.5 text-[10px] text-slate-400">by {t.sentByName ?? '—'} · {formatDateTime(t.lastMessageAt)}</p>
          {t.status === 'FAILED' && t.error && <p className="mt-1 rounded bg-rose-50 px-1.5 py-0.5 text-[10px] text-rose-700">{t.error}</p>}
        </div>
      ))}
      <p className="px-1 pt-1 text-[10px] text-slate-400">Open Mail Box → Conversations to read replies.</p>
    </div>
  )
}

// ─── Composer ────────────────────────────────────────────────────────────────

function Composer({
  bookingRef, email, detail, onClose, onSent, dock,
}: {
  bookingRef: string
  email: ThreadEmail
  detail: EmailPayload | null
  onClose: () => void
  onSent: () => void
  /** Docked at the screen's right edge (agenda page) — keep clear of the floating chat buttons. */
  dock?: boolean
}) {
  const [c, setC] = useState<ComposePayload | null>(null)
  const [to, setTo] = useState<string[]>([])
  const [cc, setCc] = useState<string[]>([])
  const [agendaPdf, setAgendaPdf] = useState(false)
  const [bookingPdf, setBookingPdf] = useState(false)
  const [sending, setSending] = useState(false)
  const [tall, setTall] = useState(false)
  const editor = useRef<HTMLDivElement>(null)
  const savedRange = useRef<Range | null>(null)

  useEffect(() => {
    let live = true
    fetch(`/api/bookings/${encodeURIComponent(bookingRef)}/mail-thread/compose?email=${email.id}`, { cache: 'no-store' })
      .then(r => r.json())
      .then(json => {
        if (!live) return
        if (!json.success) throw new Error(json.error)
        const p = json.data as ComposePayload
        setC(p)
        setTo(p.suggestedTo)
        setCc(p.suggestedCc)
      })
      .catch(err => live && toast.error(err instanceof Error ? err.message : 'Could not open the composer'))
    return () => { live = false }
  }, [bookingRef, email.id])

  useEffect(() => { editor.current?.focus() }, [c])

  const remember = () => {
    const sel = window.getSelection()
    if (sel && sel.rangeCount && editor.current?.contains(sel.anchorNode)) savedRange.current = sel.getRangeAt(0).cloneRange()
  }

  /** Puts HTML where the caret was (or at the end), keeping the editor the source of truth. */
  const insert = (html: string) => {
    const el = editor.current
    if (!el) return
    el.focus()
    const sel = window.getSelection()
    if (savedRange.current && sel) { sel.removeAllRanges(); sel.addRange(savedRange.current) }
    if (!sel || !sel.rangeCount || !el.contains(sel.anchorNode)) {
      el.insertAdjacentHTML('beforeend', html)
    } else {
      document.execCommand('insertHTML', false, html)
    }
    remember()
  }

  const guest = detail?.email.parsed.guest || 'the guest'
  const missingFlights = detail?.facts.flights.filter(f => !f.onBooking).length ?? 0
  const noFlights = !!detail && detail.facts.flights.length === 0

  const starters: { label: string; icon: typeof Sparkles; run: () => void; hot?: boolean }[] = c ? [
    {
      label: 'Ask for flight details', icon: Plane, hot: noFlights || missingFlights > 0,
      run: () => insert(`<p>Dear Team,</p><p>Greetings from Apple Holidays. For booking <strong>${esc(bookingRef)}</strong> (${esc(guest)}), could you please share the arrival and departure flight details — flight number, date and times — so that we can arrange the airport transfers?</p>`),
    },
    {
      label: 'Agenda for review', icon: ClipboardList,
      run: () => { insert(`<p>Dear Team,</p><p>Please find below the movement chart for booking <strong>${esc(bookingRef)}</strong>. Kindly review it and let us know if any change is needed.</p>${c.snippets.agenda}`); if (c.agendaItems) setAgendaPdf(true) },
    },
    {
      label: 'Acknowledge', icon: CheckCircle2,
      run: () => insert(`<p>Dear Team,</p><p>Thank you — we have received the confirmation for <strong>${esc(bookingRef)}</strong> and our operations team is working on it.</p>`),
    },
  ] : []

  async function send() {
    if (!c) return
    if (!to.length) { toast.error('Add at least one recipient'); return }
    setSending(true)
    try {
      const res = await fetch(`/api/bookings/${encodeURIComponent(bookingRef)}/mail-thread/reply`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          emailId: email.id, to, cc,
          html: editor.current?.innerHTML ?? '',
          attachAgendaPdf: agendaPdf, attachBookingPdf: bookingPdf,
        }),
      })
      const json = await res.json()
      if (!json.success) throw new Error(json.error)
      toast.success(json.message ?? 'Sent')
      onSent()
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Send failed')
    } finally {
      setSending(false)
    }
  }

  const suggestions = c ? [
    ...c.people.map(p => ({ email: p.email, name: p.name, tag: p.role === 'sender' ? 'thread' : p.role })),
    ...c.agentTo.map(e => ({ email: e, name: '', tag: 'agent' })),
    ...c.internal.filter(i => !i.alwaysCc).map(i => ({ email: i.email, name: i.name, tag: 'team' })),
  ].filter((s, i, a) => a.findIndex(x => x.email.toLowerCase() === s.email.toLowerCase()) === i) : []

  return (
    <div className="absolute inset-0 z-20 flex flex-col justify-end bg-slate-900/30 backdrop-blur-[1px]" onMouseDown={e => { if (e.target === e.currentTarget) onClose() }}>
      <div className={cn('flex flex-col overflow-hidden rounded-t-2xl border-t border-slate-200 bg-white shadow-2xl transition-all', tall ? 'h-full' : 'h-[86%]')}>
        <div className="flex shrink-0 items-center gap-2 border-b border-slate-100 px-3 py-2">
          <Reply className="h-4 w-4 text-indigo-500" />
          <p className="min-w-0 flex-1 truncate text-xs font-extrabold text-slate-800">{c?.subject ?? 'Reply in thread'}</p>
          <button onClick={() => setTall(t => !t)} className="rounded p-1 text-slate-400 hover:bg-slate-100">{tall ? <Minimize2 className="h-3.5 w-3.5" /> : <Maximize2 className="h-3.5 w-3.5" />}</button>
          <button onClick={onClose} className="rounded p-1 text-slate-400 hover:bg-slate-100"><X className="h-4 w-4" /></button>
        </div>

        {!c ? (
          <div className="flex flex-1 items-center justify-center"><Loader2 className="h-5 w-5 animate-spin text-slate-300" /></div>
        ) : (
          <>
            <div className="shrink-0 space-y-1.5 border-b border-slate-100 px-3 py-2">
              {c.testMode.enabled && (
                <p className="flex items-center gap-1.5 rounded-lg bg-amber-50 px-2 py-1 text-[11px] font-semibold text-amber-800">
                  <AlertTriangle className="h-3.5 w-3.5" /> Test mode is ON — this goes to {c.testMode.to}, not to these people.
                </p>
              )}
              <p className={cn('flex items-start gap-1.5 rounded-lg px-2 py-1 text-[11px]', c.threaded ? 'bg-emerald-50 text-emerald-800' : 'bg-amber-50 text-amber-800')}>
                {c.threaded ? <Link2 className="mt-px h-3.5 w-3.5 shrink-0" /> : <Unlink className="mt-px h-3.5 w-3.5 shrink-0" />}
                <span>
                  {c.threaded
                    ? <>Threads into <strong>{email.subject}</strong> — it lands in the same conversation for everyone on it.</>
                    : <>Sent as “{c.subject}” but <strong>not threaded by headers</strong>{c.threadNote ? ` — ${c.threadNote}` : ''}.</>}
                </span>
              </p>
              <Recipients label="To" values={to} onChange={setTo} suggestions={suggestions} />
              <Recipients label="Cc" values={cc} onChange={setCc} locked={c.lockedCc} suggestions={suggestions} />
              {c.leftOut.length > 0 && (
                <p className="pl-9 text-[10px] text-slate-400" title={c.leftOut.map(l => `${l.email}: ${l.why}`).join('\n')}>
                  Left out: {c.leftOut.map(l => l.email).join(', ')} (automatic / system addresses)
                </p>
              )}
            </div>

            {/* Quick starters + inserts */}
            <div className="flex shrink-0 flex-wrap items-center gap-1 border-b border-slate-100 bg-slate-50 px-3 py-1.5">
              {starters.map(s => (
                <button key={s.label} onMouseDown={e => e.preventDefault()} onClick={s.run}
                  className={cn('inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-bold transition-all',
                    s.hot ? 'border-amber-300 bg-amber-50 text-amber-800 hover:bg-amber-100' : 'border-slate-200 bg-white text-slate-600 hover:border-indigo-300 hover:text-indigo-700')}>
                  <s.icon className="h-3 w-3" /> {s.label}
                </button>
              ))}
              <span className="mx-1 h-4 w-px bg-slate-200" />
              <button onMouseDown={e => e.preventDefault()} onClick={() => insert(c.snippets.agenda)} disabled={!c.agendaItems}
                className="inline-flex items-center gap-1 rounded-md bg-white px-2 py-0.5 text-[10px] font-bold text-indigo-700 ring-1 ring-indigo-200 hover:bg-indigo-50 disabled:opacity-40">
                <Plus className="h-3 w-3" /> Agenda
              </button>
              <button onMouseDown={e => e.preventDefault()} onClick={() => insert(c.snippets.booking)}
                className="inline-flex items-center gap-1 rounded-md bg-white px-2 py-0.5 text-[10px] font-bold text-indigo-700 ring-1 ring-indigo-200 hover:bg-indigo-50">
                <Plus className="h-3 w-3" /> Booking details
              </button>
              <span className="ml-auto flex items-center gap-0.5">
                {([['bold', 'B', 'font-black'], ['italic', 'I', 'italic font-serif'], ['insertUnorderedList', '•', '']] as const).map(([cmd, g, cls]) => (
                  <button key={cmd} onMouseDown={e => { e.preventDefault(); document.execCommand(cmd) }} className={cn('h-6 w-6 rounded text-xs text-slate-600 hover:bg-slate-200', cls)}>{g}</button>
                ))}
              </span>
            </div>

            <div className="min-h-0 flex-1 overflow-y-auto px-3 py-2">
              <div
                ref={editor}
                contentEditable
                suppressContentEditableWarning
                onKeyUp={remember}
                onMouseUp={remember}
                onBlur={remember}
                data-placeholder="Write your message — or start from a chip above."
                className="min-h-[120px] text-sm leading-relaxed text-slate-800 focus:outline-none empty:before:pointer-events-none empty:before:text-slate-300 empty:before:content-[attr(data-placeholder)] [&_table]:w-full [&_td]:align-top"
              />
              <div className="pointer-events-none mt-3 select-none rounded-lg border border-dashed border-slate-200 opacity-80" title="Added automatically to every mail">
                <div className="px-2 pt-1 text-[9px] font-bold uppercase tracking-wider text-slate-400">Signed automatically</div>
                <div className="px-2 pb-1 [&>div]:!mt-1 [&>div]:!border-0 [&>div]:!pt-0" dangerouslySetInnerHTML={{ __html: c.snippets.signature }} />
              </div>
            </div>

            <div className={cn('flex shrink-0 flex-wrap items-center gap-3 border-t border-slate-100 bg-slate-50 px-3 py-2', dock && 'pr-24')}>
              <label className={cn('flex items-center gap-1.5 text-[11px] font-semibold', c.agendaItems ? 'cursor-pointer text-slate-600' : 'cursor-not-allowed text-slate-300')}>
                <input type="checkbox" checked={agendaPdf} disabled={!c.agendaItems} onChange={e => setAgendaPdf(e.target.checked)} className="h-3.5 w-3.5 rounded border-slate-300 text-indigo-600" />
                <Paperclip className="h-3 w-3" /> Agenda PDF
              </label>
              <label className="flex cursor-pointer items-center gap-1.5 text-[11px] font-semibold text-slate-600">
                <input type="checkbox" checked={bookingPdf} onChange={e => setBookingPdf(e.target.checked)} className="h-3.5 w-3.5 rounded border-slate-300 text-indigo-600" />
                <FileText className="h-3 w-3" /> Booking PDF
              </label>
              <span className="hidden text-[10px] text-slate-400 sm:inline">as {c.you.name} · from {c.sender}</span>
              <button onClick={send} disabled={sending || !to.length}
                className="ml-auto inline-flex items-center gap-1.5 rounded-xl bg-indigo-600 px-4 py-2 text-xs font-bold text-white shadow hover:bg-indigo-700 active:scale-[0.98] disabled:opacity-50">
                {sending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Send className="h-3.5 w-3.5" />}
                {sending ? 'Sending…' : 'Send in thread'}
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  )
}
