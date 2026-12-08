'use client'

/**
 * Agenda Confirmation — right panel. Everything the guest has been sent or
 * told for the selected booking: WhatsApp (automatic, daily plan, desk
 * replies), AI calls, the D-7 / D-3 / D-1 rail and the booking itself.
 * Read-only — built on the Guest Reach 360 feed.
 */
import { useCallback, useEffect, useMemo, useState } from 'react'
import Link from 'next/link'
import {
  MessageCircle, PhoneCall, Route, FileText, RefreshCw, Maximize2, Check, CheckCheck, Clock, XCircle,
  PhoneIncoming, PhoneMissed, PhoneOff, Loader2, Bot, UserRound, Mail, Plane, Hotel, Users, Star,
  ExternalLink, AlertTriangle, Smile, Frown, Meh, CalendarClock, Sparkles,
} from 'lucide-react'
import { cn } from '@/lib/utils'
import { CATEGORY_META } from '@/lib/ai-messages/shared'
import type { GuestReach, ReachMessage, ReachCall, ReachMilestone } from '@/lib/guest-reach'
import GuestReach360 from '@/components/bookings/guest-reach-360'

type Tab = 'messages' | 'calls' | 'journey' | 'booking'
type MsgFilter = 'all' | 'auto' | 'daily' | 'replies' | 'desk'

const when = (iso: string | null | undefined) => {
  if (!iso) return ''
  const d = new Date(iso)
  return d.toLocaleString('en-GB', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' })
}
const ago = (iso: string | null | undefined) => {
  if (!iso) return ''
  const m = Math.round((Date.now() - Date.parse(iso)) / 60_000)
  if (m < 1) return 'now'
  if (m < 60) return `${m}m`
  const h = Math.round(m / 60)
  if (h < 48) return `${h}h`
  return `${Math.round(h / 24)}d`
}
const chatHref = (k: string) => `/dashboard/whatsapp?phone=${encodeURIComponent(k)}`

function StatusTick({ s }: { s: ReachMessage['status'] }) {
  if (s === 'read') return <CheckCheck className="h-3.5 w-3.5 text-sky-500" />
  if (s === 'delivered') return <CheckCheck className="h-3.5 w-3.5 text-slate-400" />
  if (s === 'sent') return <Check className="h-3.5 w-3.5 text-slate-400" />
  if (s === 'failed') return <XCircle className="h-3.5 w-3.5 text-rose-500" />
  return <Clock className="h-3.5 w-3.5 text-amber-500" />
}

// ─── Messages ───────────────────────────────────────────────────────────────

function Messages({ data }: { data: GuestReach }) {
  const [f, setF] = useState<MsgFilter>('all')
  const msgs = useMemo(() => {
    const all = [...data.messages].sort((a, b) => b.at.localeCompare(a.at))
    switch (f) {
      case 'auto':    return all.filter(m => m.direction === 'out' && m.auto)
      case 'daily':   return all.filter(m => m.category === 'daily_plan')
      case 'replies': return all.filter(m => m.direction === 'in')
      case 'desk':    return all.filter(m => m.direction === 'out' && !m.auto)
      default:        return all
    }
  }, [data.messages, f])
  const count = (x: MsgFilter) => x === 'all' ? data.messages.length
    : x === 'auto' ? data.messages.filter(m => m.direction === 'out' && m.auto).length
    : x === 'daily' ? data.messages.filter(m => m.category === 'daily_plan').length
    : x === 'replies' ? data.messages.filter(m => m.direction === 'in').length
    : data.messages.filter(m => m.direction === 'out' && !m.auto).length

  return (
    <div>
      <div className="sticky top-0 z-10 flex gap-1 overflow-x-auto bg-white px-3 pb-2 pt-2">
        {([['all', 'All'], ['auto', 'Automatic'], ['daily', 'Daily plan'], ['replies', 'Replies'], ['desk', 'Desk']] as const).map(([k, l]) => (
          <button key={k} type="button" onClick={() => setF(k)}
            className={cn('shrink-0 rounded-full px-2.5 py-1 text-[11px] font-semibold transition',
              f === k ? 'bg-slate-900 text-white' : 'bg-slate-100 text-slate-600 hover:bg-slate-200')}>
            {l} <span className="opacity-60">{count(k)}</span>
          </button>
        ))}
      </div>
      {!msgs.length ? (
        <Empty icon={MessageCircle} text={f === 'all' ? 'No WhatsApp messages for this booking yet.' : 'Nothing in this filter.'} />
      ) : (
        <ul className="space-y-2 px-3 pb-4">
          {msgs.map(m => {
            const out = m.direction === 'out'
            const meta = m.category !== 'reply' ? CATEGORY_META[m.category] : null
            return (
              <li key={m.id} className={cn('flex', out ? 'justify-end' : 'justify-start')}>
                <a href={chatHref(m.numberKey ?? m.phone)} target="_blank" rel="noreferrer"
                  className={cn('block max-w-[92%] rounded-2xl px-3 py-2 text-left shadow-sm ring-1 transition hover:shadow-md',
                    out ? 'rounded-tr-md bg-emerald-50/80 ring-emerald-100' : 'rounded-tl-md bg-white ring-slate-200')}>
                  <div className="mb-1 flex flex-wrap items-center gap-1">
                    {out ? (
                      meta ? (
                        <span className={cn('inline-flex items-center gap-0.5 rounded-full border px-1.5 py-px text-[9.5px] font-bold', meta.chip)}>
                          <span>{meta.emoji}</span>{meta.label}
                        </span>
                      ) : null
                    ) : (
                      <span className="inline-flex items-center gap-0.5 rounded-full bg-sky-50 px-1.5 py-px text-[9.5px] font-bold text-sky-700 ring-1 ring-sky-200">
                        <UserRound className="h-2.5 w-2.5" />Guest replied
                      </span>
                    )}
                    {out && (m.auto
                      ? <Bot className="h-3 w-3 text-slate-400" aria-label="Automatic" />
                      : m.staff && <span className="text-[9.5px] font-medium text-slate-500">{m.staff}</span>)}
                  </div>
                  <p className="line-clamp-4 whitespace-pre-line break-words text-[12px] leading-snug text-slate-700">{m.snippet || '—'}</p>
                  <div className="mt-1 flex items-center justify-end gap-1 text-[10px] text-slate-400">
                    <span>+{m.phone}</span><span>·</span><span>{when(m.at)}</span>
                    {out && <StatusTick s={m.status} />}
                  </div>
                </a>
              </li>
            )
          })}
        </ul>
      )}
    </div>
  )
}

// ─── Calls ──────────────────────────────────────────────────────────────────

const CALL_LOOK: Record<ReachCall['state'], { icon: typeof PhoneCall; cls: string; label: string }> = {
  answered:  { icon: PhoneIncoming, cls: 'bg-emerald-50 text-emerald-600 ring-emerald-200', label: 'Answered' },
  missed:    { icon: PhoneMissed,   cls: 'bg-rose-50 text-rose-600 ring-rose-200',          label: 'Missed' },
  calling:   { icon: PhoneCall,     cls: 'bg-violet-50 text-violet-600 ring-violet-200',    label: 'Calling' },
  scheduled: { icon: CalendarClock, cls: 'bg-sky-50 text-sky-600 ring-sky-200',             label: 'Scheduled' },
  cancelled: { icon: PhoneOff,      cls: 'bg-slate-50 text-slate-500 ring-slate-200',       label: 'Cancelled' },
}
const PHASE: Record<ReachCall['phase'], string> = { reconfirm: 'Reconfirmation', 'on-tour': 'On tour', 'after-tour': 'After tour' }

function Sentiment({ s }: { s: string | null }) {
  const v = (s ?? '').toLowerCase()
  if (!v) return null
  if (/pos|happy|good/.test(v)) return <Smile className="h-3.5 w-3.5 text-emerald-500" aria-label={s ?? ''} />
  if (/neg|bad|angry/.test(v)) return <Frown className="h-3.5 w-3.5 text-rose-500" aria-label={s ?? ''} />
  return <Meh className="h-3.5 w-3.5 text-slate-400" aria-label={s ?? ''} />
}

function Calls({ data }: { data: GuestReach }) {
  const calls = [...data.calls].sort((a, b) => (b.at ?? b.date).localeCompare(a.at ?? a.date))
  if (!calls.length) return <Empty icon={PhoneCall} text="No AI calls planned or placed for this booking." />
  return (
    <ul className="space-y-2 p-3">
      {calls.map(c => {
        const L = CALL_LOOK[c.state]
        return (
          <li key={c.id} className="rounded-xl border border-slate-200 bg-white p-3 shadow-sm">
            <div className="flex items-center gap-2">
              <span className={cn('grid h-8 w-8 place-items-center rounded-full ring-1', L.cls)}><L.icon className="h-4 w-4" /></span>
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-1.5 text-[12.5px] font-semibold text-slate-800">
                  {PHASE[c.phase]}{c.dayNo != null && c.phase === 'on-tour' ? ` · Day ${c.dayNo}` : ''}
                  <Sentiment s={c.sentiment} />
                </div>
                <div className="text-[10.5px] text-slate-500">
                  {L.label} · {c.at ? when(c.at) : c.date}{c.attempts > 1 ? ` · ${c.attempts} tries` : ''}
                </div>
              </div>
            </div>
            {c.summary && <p className="mt-2 rounded-lg bg-slate-50 px-2.5 py-2 text-[11.5px] leading-snug text-slate-600">{c.summary}</p>}
            {c.issues && (
              <p className="mt-1.5 flex gap-1 rounded-lg bg-rose-50 px-2.5 py-1.5 text-[11.5px] text-rose-700">
                <AlertTriangle className="mt-0.5 h-3 w-3 shrink-0" />{c.issues}
              </p>
            )}
            {c.error && !c.summary && <p className="mt-1.5 text-[11px] text-slate-400">{c.error}</p>}
          </li>
        )
      })}
    </ul>
  )
}

// ─── Journey rail ───────────────────────────────────────────────────────────

const MS_DOT: Record<ReachMilestone['state'], string> = {
  done: 'bg-emerald-500 ring-emerald-100', partial: 'bg-amber-500 ring-amber-100', failed: 'bg-rose-500 ring-rose-100',
  due: 'bg-violet-500 ring-violet-100 animate-pulse', upcoming: 'bg-white ring-slate-200 border-2 border-slate-300',
  skipped: 'bg-slate-300 ring-slate-100', off: 'bg-slate-200 ring-slate-100',
}
const CH_CLS = { done: 'bg-emerald-50 text-emerald-700', failed: 'bg-rose-50 text-rose-700', pending: 'bg-slate-50 text-slate-500', skipped: 'bg-slate-50 text-slate-400 line-through' } as const

function Journey({ data }: { data: GuestReach }) {
  return (
    <div className="p-3">
      <div className="mb-3 grid grid-cols-2 gap-1.5 text-[11px]">
        <div className={cn('rounded-lg px-2 py-1.5 ring-1', data.switches.messages ? 'bg-emerald-50 text-emerald-700 ring-emerald-200' : 'bg-slate-50 text-slate-500 ring-slate-200')}>
          Auto messages <b>{data.switches.messages ? 'ON' : 'OFF'}</b>
        </div>
        <div className={cn('rounded-lg px-2 py-1.5 ring-1', data.switches.calls ? 'bg-emerald-50 text-emerald-700 ring-emerald-200' : 'bg-slate-50 text-slate-500 ring-slate-200')}>
          AI calls <b>{data.switches.calls ? 'ON' : 'OFF'}</b>
        </div>
        <div className="col-span-2 rounded-lg bg-slate-50 px-2 py-1.5 text-slate-600 ring-1 ring-slate-200">
          Daily plan {data.briefing.enabled ? <>every day at <b>{data.briefing.time}</b> ({data.timezone})</> : <b>off</b>}
        </div>
      </div>
      <ol className="relative ml-2 space-y-4 border-l-2 border-slate-100 pl-5">
        {data.milestones.map(m => (
          <li key={m.key} className="relative">
            <span className={cn('absolute -left-[27px] top-1 h-3.5 w-3.5 rounded-full ring-4', MS_DOT[m.state])} />
            <div className="flex items-center gap-1.5">
              <span className="rounded bg-slate-900 px-1.5 py-px text-[9.5px] font-bold text-white">{m.badge}</span>
              <span className="text-[12.5px] font-semibold text-slate-800">{m.title}</span>
              {m.date && <span className="ml-auto text-[10.5px] text-slate-400">{m.date.slice(5)}</span>}
            </div>
            <div className="mt-0.5 text-[11.5px] text-slate-600">{m.headline}</div>
            {m.detail && <div className="text-[11px] text-slate-400">{m.detail}</div>}
            {m.channels.length > 0 && (
              <div className="mt-1 flex flex-wrap gap-1">
                {m.channels.map((c, i) => (
                  <span key={i} className={cn('rounded-md px-1.5 py-px text-[10px] font-semibold', CH_CLS[c.state])}>{c.label}</span>
                ))}
              </div>
            )}
          </li>
        ))}
      </ol>
      {data.emails.length > 0 && (
        <div className="mt-4">
          <div className="mb-1.5 text-[10px] font-bold uppercase tracking-wider text-slate-400">Agenda emails</div>
          <ul className="space-y-1.5">
            {data.emails.map((e, i) => (
              <li key={i} className="flex items-start gap-2 rounded-lg border border-slate-200 bg-white px-2.5 py-2 text-[11.5px]">
                <Mail className={cn('mt-0.5 h-3.5 w-3.5', e.ok ? 'text-emerald-500' : 'text-rose-500')} />
                <div className="min-w-0">
                  <div className="font-semibold text-slate-700">{e.title}</div>
                  <div className="truncate text-slate-500">{e.to ?? '—'} · {when(e.at)}</div>
                </div>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  )
}

// ─── Booking ────────────────────────────────────────────────────────────────

interface BookingFull {
  bookingRef: string; agent: string | null; fileHandler: string | null; status: string
  contactEmail: string | null; contactWhatsapp: string | null; contactPhone: string | null
  agentEmail: string | null; agentWhatsapp: string | null
  languagePreference: string | null; specialOccasions: string | null; clientRequest: string | null; importantNotes: string | null
  passengers?: { id: string; name: string; type: string; isLead: boolean; mealPreference: string | null; nationality: string | null }[]
  flights?: { id: string; flightNo: string; date: string; fromApt: string; toApt: string; depTime: string; arrTime: string }[]
  accommodations?: { id: string; hotel: string; city: string; checkIn: string; checkOut: string; nights: number; roomType: string | null; mealType: string | null }[]
}

function Booking({ bookingRef }: { bookingRef: string }) {
  const [b, setB] = useState<BookingFull | null>(null)
  const [err, setErr] = useState<string | null>(null)
  useEffect(() => {
    let live = true
    setB(null); setErr(null)
    fetch(`/api/bookings/${encodeURIComponent(bookingRef)}`).then(r => r.json())
      .then(j => { if (live) j?.success ? setB(j.data) : setErr(j?.error ?? 'Could not load') })
      .catch(() => live && setErr('Could not load'))
    return () => { live = false }
  }, [bookingRef])
  if (err) return <Empty icon={FileText} text={err} />
  if (!b) return <Spinner />
  const day = (s: string) => new Date(s).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', timeZone: 'UTC' })
  const notes = [
    ['Special occasion', b.specialOccasions], ['Client request', b.clientRequest], ['Important', b.importantNotes], ['Language', b.languagePreference],
  ].filter(([, v]) => v && String(v).trim()) as [string, string][]
  return (
    <div className="space-y-3 p-3 text-[12px]">
      <Block title="Contacts" icon={UserRound}>
        <Row k="Guest WA" v={b.contactWhatsapp || b.contactPhone} href={b.contactWhatsapp ? chatHref(b.contactWhatsapp.replace(/\D/g, '')) : undefined} />
        <Row k="Guest email" v={b.contactEmail} />
        <Row k="Agent" v={b.agent} />
        <Row k="Agent WA" v={b.agentWhatsapp} href={b.agentWhatsapp ? chatHref(b.agentWhatsapp.replace(/\D/g, '')) : undefined} />
        <Row k="Agent email" v={b.agentEmail} />
        <Row k="File handler" v={b.fileHandler} />
      </Block>
      {!!b.passengers?.length && (
        <Block title={`Passengers · ${b.passengers.length}`} icon={Users}>
          {b.passengers.map(p => (
            <div key={p.id} className="flex items-center gap-1.5 py-0.5">
              {p.isLead && <Star className="h-3 w-3 fill-amber-400 text-amber-400" />}
              <span className="font-medium text-slate-700">{p.name}</span>
              <span className="text-[10.5px] text-slate-400">{p.type?.toLowerCase()}{p.nationality ? ` · ${p.nationality}` : ''}</span>
              {p.mealPreference && <span className="ml-auto rounded bg-orange-50 px-1 text-[10px] text-orange-700">{p.mealPreference}</span>}
            </div>
          ))}
        </Block>
      )}
      {!!b.flights?.length && (
        <Block title="Flights" icon={Plane}>
          {b.flights.map(f => (
            <div key={f.id} className="flex items-center gap-2 py-0.5">
              <span className="font-mono font-semibold text-indigo-700">{f.flightNo}</span>
              <span className="text-slate-600">{f.fromApt} → {f.toApt}</span>
              <span className="ml-auto text-[10.5px] text-slate-500">{day(f.date)} · {f.depTime}–{f.arrTime}</span>
            </div>
          ))}
        </Block>
      )}
      {!!b.accommodations?.length && (
        <Block title="Hotels" icon={Hotel}>
          {b.accommodations.map(h => (
            <div key={h.id} className="py-1">
              <div className="font-medium text-slate-700">{h.hotel}</div>
              <div className="text-[10.5px] text-slate-500">{h.city} · {day(h.checkIn)} → {day(h.checkOut)} · {h.nights}N{h.mealType ? ` · ${h.mealType}` : ''}{h.roomType ? ` · ${h.roomType}` : ''}</div>
            </div>
          ))}
        </Block>
      )}
      {notes.length > 0 && (
        <Block title="Notes" icon={Sparkles}>
          {notes.map(([k, v]) => (
            <div key={k} className="py-0.5"><span className="text-[10.5px] font-semibold uppercase text-slate-400">{k}</span><p className="whitespace-pre-line text-slate-600">{v}</p></div>
          ))}
        </Block>
      )}
      <Link href={`/dashboard/bookings/${encodeURIComponent(bookingRef)}`} target="_blank"
        className="flex items-center justify-center gap-1.5 rounded-xl border border-slate-200 bg-white py-2 font-semibold text-slate-700 hover:bg-slate-50">
        Open full booking <ExternalLink className="h-3.5 w-3.5" />
      </Link>
    </div>
  )
}

function Block({ title, icon: Icon, children }: { title: string; icon: typeof Users; children: React.ReactNode }) {
  return (
    <div className="rounded-xl border border-slate-200 bg-white p-3 shadow-sm">
      <div className="mb-1.5 flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wider text-slate-400"><Icon className="h-3.5 w-3.5" />{title}</div>
      {children}
    </div>
  )
}
function Row({ k, v, href }: { k: string; v: string | null | undefined; href?: string }) {
  return (
    <div className="flex items-center gap-2 py-0.5">
      <span className="w-20 shrink-0 text-[10.5px] text-slate-400">{k}</span>
      {v ? (href ? <a href={href} target="_blank" rel="noreferrer" className="truncate font-medium text-emerald-700 hover:underline">{v}</a>
        : <span className="truncate font-medium text-slate-700">{v}</span>)
        : <span className="text-slate-300">—</span>}
    </div>
  )
}
function Empty({ icon: Icon, text }: { icon: typeof Users; text: string }) {
  return (
    <div className="px-6 py-14 text-center">
      <div className="mx-auto grid h-11 w-11 place-items-center rounded-2xl bg-slate-100 text-slate-400"><Icon className="h-5 w-5" /></div>
      <p className="mt-2 text-[12px] text-slate-500">{text}</p>
    </div>
  )
}
const Spinner = () => <div className="flex items-center justify-center gap-2 py-14 text-[12px] text-slate-400"><Loader2 className="h-4 w-4 animate-spin" />Loading…</div>

// ─── Panel ──────────────────────────────────────────────────────────────────

export default function ActivityPanel({ bookingRef, refreshKey }: { bookingRef: string; refreshKey?: unknown }) {
  const [tab, setTab] = useState<Tab>('messages')
  const [data, setData] = useState<GuestReach | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)
  const [full, setFull] = useState(false)

  const load = useCallback(async (signal?: AbortSignal) => {
    setLoading(true); setError(null)
    try {
      const r = await fetch(`/api/bookings/${encodeURIComponent(bookingRef)}/guest-reach`, { signal, cache: 'no-store' })
      const j = await r.json()
      if (signal?.aborted) return
      if (!j?.success) throw new Error(j?.error ?? 'Could not load')
      setData(j.data as GuestReach)
    } catch (e) {
      if (!signal?.aborted) setError(e instanceof Error ? e.message : 'Could not load')
    } finally {
      if (!signal?.aborted) setLoading(false)
    }
  }, [bookingRef])

  useEffect(() => {
    const ctl = new AbortController()
    setData(null)
    load(ctl.signal)
    return () => ctl.abort()
  }, [load, refreshKey])

  const t = data?.totals
  const main = data?.numbers.find(n => n.roles.some(r => r.kind === 'guest-main')) ?? data?.numbers[0]
  const tabs: { key: Tab; label: string; icon: typeof Users; n?: number }[] = [
    { key: 'messages', label: 'WhatsApp', icon: MessageCircle, n: data?.messages.length },
    { key: 'calls', label: 'AI calls', icon: PhoneCall, n: data?.calls.length },
    { key: 'journey', label: 'Journey', icon: Route },
    { key: 'booking', label: 'Booking', icon: FileText },
  ]

  return (
    <aside className="flex h-full min-h-0 flex-col border-l border-slate-200 bg-white">
      <div className="border-b border-slate-200 px-3 pb-2.5 pt-3">
        <div className="flex items-center gap-2">
          <div className="text-[13px] font-bold text-slate-900">Guest contact</div>
          <button type="button" title="Reload" onClick={() => load()} className="ml-auto grid h-7 w-7 place-items-center rounded-lg text-slate-400 hover:bg-slate-100">
            <RefreshCw className={cn('h-3.5 w-3.5', loading && 'animate-spin')} />
          </button>
          <button type="button" title="Open Guest Reach 360" onClick={() => setFull(true)} className="grid h-7 w-7 place-items-center rounded-lg text-slate-400 hover:bg-slate-100">
            <Maximize2 className="h-3.5 w-3.5" />
          </button>
        </div>
        <div className="mt-2 grid grid-cols-4 gap-1.5">
          {[
            { k: 'Sent', v: t?.autoSent ?? '—', c: 'text-slate-800' },
            { k: 'Read', v: t?.read ?? '—', c: 'text-sky-600' },
            { k: 'Replies', v: t?.replies ?? '—', c: 'text-emerald-600' },
            { k: 'Calls', v: t ? `${t.callsAnswered}/${t.callsPlaced}` : '—', c: 'text-violet-600' },
          ].map(x => (
            <div key={x.k} className="rounded-lg bg-slate-50 px-1.5 py-1 text-center">
              <div className={cn('text-[14px] font-bold tabular-nums', x.c)}>{x.v}</div>
              <div className="text-[9.5px] font-semibold uppercase tracking-wide text-slate-400">{x.k}</div>
            </div>
          ))}
        </div>
        {main && (
          <a href={chatHref(main.key)} target="_blank" rel="noreferrer"
            className="mt-2 flex items-center gap-2 rounded-xl bg-emerald-600 px-3 py-1.5 text-[12px] font-semibold text-white shadow-sm hover:bg-emerald-700">
            <MessageCircle className="h-3.5 w-3.5" /> Open chat · +{main.key}
            <span className={cn('ml-auto rounded-full px-1.5 py-px text-[9.5px] font-bold',
              main.approval.state === 'approved' ? 'bg-white/25' : 'bg-amber-300 text-amber-900')}>
              {main.approval.state === 'approved' ? 'Calls allowed' : main.approval.state === 'requested' ? 'Call asked' : 'Calls not asked'}
            </span>
          </a>
        )}
      </div>

      <div className="flex border-b border-slate-200 px-1">
        {tabs.map(x => (
          <button key={x.key} type="button" onClick={() => setTab(x.key)}
            className={cn('relative flex flex-1 items-center justify-center gap-1 py-2 text-[11.5px] font-semibold transition',
              tab === x.key ? 'text-indigo-700' : 'text-slate-500 hover:text-slate-700')}>
            <x.icon className="h-3.5 w-3.5" />{x.label}
            {x.n != null && x.n > 0 && <span className="rounded-full bg-slate-100 px-1 text-[9.5px] text-slate-600">{x.n}</span>}
            {tab === x.key && <span className="absolute inset-x-2 bottom-0 h-0.5 rounded-full bg-indigo-600" />}
          </button>
        ))}
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto bg-slate-50/50">
        {tab === 'booking' ? <Booking bookingRef={bookingRef} />
          : error && !data ? <Empty icon={AlertTriangle} text={error} />
          : !data ? <Spinner />
          : tab === 'messages' ? <Messages data={data} />
          : tab === 'calls' ? <Calls data={data} />
          : <Journey data={data} />}
      </div>
      {data && (
        <div className="border-t border-slate-100 px-3 py-1 text-[10px] text-slate-400">
          {data.numbers.length} number{data.numbers.length === 1 ? '' : 's'} connected
          {data.messages[0] && <> · last message {ago([...data.messages].sort((a, b) => b.at.localeCompare(a.at))[0].at)} ago</>}
        </div>
      )}

      <GuestReach360 bookingRef={bookingRef} open={full} onClose={() => setFull(false)} />
    </aside>
  )
}
