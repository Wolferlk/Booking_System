'use client'

/**
 * Guest Reach 360 — the Guest Autopilot "Expand" view.
 *
 *   ┌ hero: who gets what + KPIs ───────────────────────────────────────────┐
 *   │ D-7 reconfirm ─ D-3 agenda email ─ D-1 first plan ─ TRIP ─ DEP ─ AFTER │  countdown
 *   │ [Guest WA] [Guest extra] [Agent] [Guest phone] …                       │  every number
 *   │ Messages | AI calls | Emails                                          │  the detail
 *   └───────────────────────────────────────────────────────────────────────┘
 *
 * Reads GET /api/bookings/[ref]/guest-reach (lib/guest-reach.ts). The "Act now"
 * bar works the D-7 reconfirmation case through POST /api/reconfirmation/[ref]
 * (call / send_fallback by channel / retry) — each asks first, it reaches the guest.
 */
import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import Link from 'next/link'
import { toast } from 'sonner'
import {
  X, RefreshCw, Loader2, User, UserPlus, Users, Building2, Phone, MessageCircle, Bot, Mail,
  Check, CheckCheck, AlertTriangle, Clock, Pause, RotateCw, PhoneIncoming, PhoneMissed, PhoneCall,
  ShieldCheck, ShieldAlert, Hourglass, ExternalLink, Smile, Meh, Frown, Ban, Radar, CornerDownLeft, Zap,
} from 'lucide-react'
import { CATEGORY_META, type MsgStatus } from '@/lib/ai-messages/shared'
import type {
  GuestReach, ReachNumber, ReachMilestone, ReachMessage, ReachCall, RoleKind, MilestoneState, ReachChannel,
} from '@/lib/guest-reach'

// ─── small helpers ───────────────────────────────────────────────────────────

const DAY = 86_400_000
function ago(iso: string | null | undefined): string {
  if (!iso) return ''
  const t = Date.parse(iso)
  if (Number.isNaN(t)) return ''
  const diff = Date.now() - t
  if (diff < 0) {
    const d = Math.ceil(-diff / DAY)
    return d <= 1 ? 'within a day' : `in ${d} days`
  }
  if (diff < 60_000) return 'just now'
  if (diff < 3_600_000) return `${Math.round(diff / 60_000)}m ago`
  if (diff < DAY) return `${Math.round(diff / 3_600_000)}h ago`
  if (diff < 7 * DAY) return `${Math.round(diff / DAY)}d ago`
  return new Date(t).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })
}
const stamp = (iso: string) => new Date(iso).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })
const fmtDay = (d: string | null) => d ? new Date(`${d}T00:00:00Z`).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' }) : '—'
const plus = (k: string) => `+${k}`
const chatHref = (k: string, msg?: string) => `/dashboard/whatsapp?phone=${encodeURIComponent(k)}${msg ? `&msg=${encodeURIComponent(msg)}` : ''}`

const ROLE_LOOK: Record<RoleKind, { icon: typeof User; ring: string; tint: string; chip: string }> = {
  'guest-main':  { icon: User,      ring: 'from-emerald-400 to-teal-500',  tint: 'text-emerald-700', chip: 'border-emerald-200 bg-emerald-50 text-emerald-700' },
  'guest-extra': { icon: UserPlus,  ring: 'from-teal-400 to-cyan-500',     tint: 'text-teal-700',    chip: 'border-teal-200 bg-teal-50 text-teal-700' },
  agent:         { icon: Building2, ring: 'from-indigo-400 to-violet-500', tint: 'text-indigo-700',  chip: 'border-indigo-200 bg-indigo-50 text-indigo-700' },
  'guest-phone': { icon: Phone,     ring: 'from-slate-400 to-slate-500',   tint: 'text-slate-600',   chip: 'border-slate-200 bg-slate-50 text-slate-600' },
  passenger:     { icon: Users,     ring: 'from-amber-400 to-orange-500',  tint: 'text-amber-700',   chip: 'border-amber-200 bg-amber-50 text-amber-700' },
}

const MS_LOOK: Record<MilestoneState, { dot: string; card: string; label: string }> = {
  done:     { dot: 'bg-emerald-500 text-white shadow-emerald-500/30', card: 'border-emerald-200', label: 'Done' },
  partial:  { dot: 'bg-amber-400 text-white shadow-amber-400/30', card: 'border-amber-200', label: 'Part done' },
  failed:   { dot: 'bg-rose-500 text-white shadow-rose-500/30', card: 'border-rose-200', label: 'Missed' },
  due:      { dot: 'bg-amber-400 text-white ring-4 ring-amber-100 animate-pulse', card: 'border-amber-300', label: 'Due now' },
  upcoming: { dot: 'bg-white text-slate-400 border-2 border-dashed border-slate-300', card: 'border-slate-200', label: 'Upcoming' },
  skipped:  { dot: 'bg-slate-200 text-slate-500', card: 'border-slate-200', label: 'Skipped' },
  off:      { dot: 'bg-slate-300 text-white', card: 'border-slate-200', label: 'Off' },
}

const CH_ICON: Record<ReachChannel['kind'], typeof Mail> = { call: Bot, email: Mail, whatsapp: MessageCircle }
const CH_LOOK: Record<ReachChannel['state'], string> = {
  done: 'border-emerald-200 bg-emerald-50 text-emerald-700',
  failed: 'border-rose-200 bg-rose-50 text-rose-700',
  pending: 'border-slate-200 bg-white text-slate-500',
  skipped: 'border-slate-200 bg-slate-50 text-slate-400 line-through',
}

const STATUS_LOOK: Record<MsgStatus, { icon: typeof Check; cls: string; label: string }> = {
  read:      { icon: CheckCheck,    cls: 'text-sky-500',   label: 'Read' },
  delivered: { icon: CheckCheck,    cls: 'text-slate-400', label: 'Delivered' },
  sent:      { icon: Check,         cls: 'text-slate-400', label: 'Sent' },
  scheduled: { icon: Clock,         cls: 'text-amber-500', label: 'Scheduled' },
  held:      { icon: Pause,         cls: 'text-amber-500', label: 'Held' },
  failed:    { icon: AlertTriangle, cls: 'text-rose-500',  label: 'Failed' },
  retried:   { icon: RotateCw,      cls: 'text-slate-400', label: 'Retried' },
}

function moodOf(s: string | null | undefined): 'positive' | 'neutral' | 'negative' | null {
  const v = (s ?? '').toLowerCase()
  if (!v) return null
  if (/pos|happy|good|great/.test(v)) return 'positive'
  if (/neg|bad|unhappy|angry|poor/.test(v)) return 'negative'
  return 'neutral'
}
const MOOD = {
  positive: { icon: Smile, cls: 'border-emerald-200 bg-emerald-50 text-emerald-700', label: 'Happy' },
  neutral:  { icon: Meh,   cls: 'border-amber-200 bg-amber-50 text-amber-700', label: 'Okay' },
  negative: { icon: Frown, cls: 'border-rose-200 bg-rose-50 text-rose-700', label: 'Unhappy' },
} as const

// ─── Modal ───────────────────────────────────────────────────────────────────

export default function GuestReach360({ bookingRef, open, onClose }: { bookingRef: string; open: boolean; onClose: () => void }) {
  const [data, setData] = useState<GuestReach | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [tab, setTab] = useState<'messages' | 'calls' | 'emails'>('messages')
  const [focus, setFocus] = useState<string | null>(null) // number key filter

  const load = useCallback(async () => {
    setLoading(true); setError(null)
    try {
      const r = await fetch(`/api/bookings/${encodeURIComponent(bookingRef)}/guest-reach`)
      const j = await r.json()
      if (!j?.success) throw new Error(j?.error ?? 'Could not load')
      setData(j.data as GuestReach)
    } catch (e) { setError(e instanceof Error ? e.message : 'Could not load') } finally { setLoading(false) }
  }, [bookingRef])

  useEffect(() => { if (open) void load() }, [open, load])
  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }
    const prev = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    window.addEventListener('keydown', onKey)
    return () => { window.removeEventListener('keydown', onKey); document.body.style.overflow = prev }
  }, [open, onClose])

  if (!open || typeof document === 'undefined') return null

  return createPortal(
    <div className="fixed inset-0 z-[90] flex items-center justify-center bg-slate-950/60 p-2 backdrop-blur-sm sm:p-5" onMouseDown={e => { if (e.target === e.currentTarget) onClose() }}>
      <div role="dialog" aria-modal="true" aria-label={`Guest reach for ${bookingRef}`}
        className="flex h-full max-h-[94vh] w-full max-w-[1280px] flex-col overflow-hidden rounded-3xl border border-slate-200 bg-white shadow-2xl">
        <Hero data={data} bookingRef={bookingRef} loading={loading} onReload={load} onClose={onClose} />
        <div className="flex-1 overflow-y-auto bg-slate-50 px-4 pb-6 pt-4 sm:px-6">
          {error && !data && (
            <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700">{error}</div>
          )}
          {!data && !error && (
            <div className="flex h-64 items-center justify-center gap-2 text-sm text-slate-400"><Loader2 className="h-4 w-4 animate-spin" /> Gathering every message, call and email…</div>
          )}
          {data && (
            <div className="space-y-6">
              <Countdown data={data} />
              <ActNow data={data} onDone={load} />
              <Numbers data={data} focus={focus} onFocus={k => setFocus(f => f === k ? null : k)} />
              <section>
                <div className="mb-2 flex flex-wrap items-center gap-2">
                  <div className="inline-flex rounded-xl border border-slate-200 bg-white p-0.5 shadow-sm">
                    <TabBtn on={tab === 'messages'} onClick={() => setTab('messages')} icon={MessageCircle} label="Messages" count={data.messages.length} />
                    <TabBtn on={tab === 'calls'} onClick={() => setTab('calls')} icon={Bot} label="AI calls" count={data.calls.length} />
                    <TabBtn on={tab === 'emails'} onClick={() => setTab('emails')} icon={Mail} label="Emails" count={data.emails.length} />
                  </div>
                  {focus && (
                    <button type="button" onClick={() => setFocus(null)}
                      className="inline-flex items-center gap-1 rounded-full border border-violet-200 bg-violet-50 px-2.5 py-1 text-[11px] font-semibold text-violet-700 hover:bg-violet-100">
                      Only {plus(focus)} <X className="h-3 w-3" />
                    </button>
                  )}
                </div>
                {tab === 'messages' && <MessagesTab data={data} focus={focus} />}
                {tab === 'calls' && <CallsTab data={data} focus={focus} />}
                {tab === 'emails' && <EmailsTab data={data} />}
              </section>
            </div>
          )}
        </div>
      </div>
    </div>,
    document.body,
  )
}

function TabBtn({ on, onClick, icon: Icon, label, count }: { on: boolean; onClick: () => void; icon: typeof Mail; label: string; count: number }) {
  return (
    <button type="button" onClick={onClick}
      className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition ${on ? 'bg-slate-900 text-white shadow' : 'text-slate-500 hover:text-slate-800'}`}>
      <Icon className="h-3.5 w-3.5" /> {label}
      <span className={`rounded-full px-1.5 text-[10px] ${on ? 'bg-white/20' : 'bg-slate-100 text-slate-500'}`}>{count}</span>
    </button>
  )
}

// ─── Hero ────────────────────────────────────────────────────────────────────

function Hero({ data, bookingRef, loading, onReload, onClose }: { data: GuestReach | null; bookingRef: string; loading: boolean; onReload: () => void; onClose: () => void }) {
  const t = data?.totals
  const route = data?.route
  const msgTo = route ? (route.messages === 'both' ? 'Guest + Agent' : route.messages === 'agent' ? 'Agent' : 'Guest') : '…'
  const callTo = route ? (route.calls === 'agent' ? 'Agent' : 'Guest') : '…'
  const daysTo = data?.arrival ? Math.round((Date.parse(data.arrival) - Date.parse(data.today)) / DAY) : null
  return (
    <div data-theme-keep className="relative overflow-hidden bg-gradient-to-br from-slate-900 via-indigo-950 to-violet-950 px-4 pb-4 pt-4 text-white sm:px-6">
      {/* radar rings */}
      <div aria-hidden className="pointer-events-none absolute -right-16 -top-24 h-72 w-72 rounded-full border border-white/5" />
      <div aria-hidden className="pointer-events-none absolute -right-4 -top-12 h-48 w-48 rounded-full border border-white/10" />
      <div aria-hidden className="pointer-events-none absolute right-8 top-0 h-24 w-24 rounded-full border border-violet-400/20 animate-ping [animation-duration:3s]" />

      <div className="relative flex flex-wrap items-start gap-3">
        <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-gradient-to-br from-violet-500 to-fuchsia-500 shadow-lg shadow-violet-500/30">
          <Radar className="h-5 w-5" />
        </span>
        <div className="min-w-0 flex-1">
          <p className="text-[10.5px] font-bold uppercase tracking-[0.2em] text-violet-300">Guest reach 360</p>
          <h2 className="text-lg font-bold leading-tight">{bookingRef} · everyone we reach, and how</h2>
          <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-[11px]">
            <Pill on={data?.switches.messages ?? true}><MessageCircle className="h-3 w-3" /> Messages → {msgTo}</Pill>
            <Pill on={data?.switches.calls ?? true}><Bot className="h-3 w-3" /> AI calls → {callTo}</Pill>
            {data?.briefing && <Pill on={data.briefing.enabled}><Clock className="h-3 w-3" /> Daily plan {data.briefing.time}</Pill>}
            {daysTo != null && (
              <span className="rounded-full bg-white/10 px-2 py-0.5 font-semibold text-white/90">
                {daysTo > 0 ? `Arrives in ${daysTo} day${daysTo === 1 ? '' : 's'}` : daysTo === 0 ? 'Arrives today' : data?.departure && data.today <= data.departure ? 'On tour now' : 'Trip finished'}
              </span>
            )}
          </div>
        </div>
        <div className="flex items-center gap-1.5">
          <button type="button" onClick={onReload} disabled={loading} title="Refresh"
            className="flex h-9 w-9 items-center justify-center rounded-xl bg-white/10 text-white/80 hover:bg-white/20 disabled:opacity-50">
            <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />
          </button>
          <button type="button" onClick={onClose} title="Close (Esc)"
            className="flex h-9 w-9 items-center justify-center rounded-xl bg-white/10 text-white/80 hover:bg-white/20">
            <X className="h-4 w-4" />
          </button>
        </div>
      </div>

      <div className="relative mt-4 grid grid-cols-2 gap-2 sm:grid-cols-5">
        <Kpi label="Numbers connected" value={t ? String(t.numbers) : '–'} sub="WhatsApp & phone" />
        <Kpi label="Auto messages" value={t ? String(t.autoSent) : '–'} sub={t ? `${t.read} read${t.failed ? ` · ${t.failed} failed` : ''}` : ''} bar={t && t.autoSent ? t.read / t.autoSent : undefined} />
        <Kpi label="Replies" value={t ? String(t.replies) : '–'} sub="from guest / agent" />
        <Kpi label="AI calls answered" value={t ? `${t.callsAnswered}/${t.callsPlaced}` : '–'} sub="of calls placed" bar={t && t.callsPlaced ? t.callsAnswered / t.callsPlaced : undefined} />
        <Kpi label="Call permission" value={t ? `${t.approved}/${t.approvalsAsked}` : '–'} sub="allowed / asked" bar={t && t.approvalsAsked ? t.approved / t.approvalsAsked : undefined} />
      </div>
    </div>
  )
}

function Pill({ on, children }: { on: boolean; children: ReactNode }) {
  return (
    <span className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 font-semibold ${on ? 'border-emerald-400/30 bg-emerald-400/15 text-emerald-200' : 'border-rose-400/30 bg-rose-400/15 text-rose-200 line-through'}`}>
      {children}
    </span>
  )
}

function Kpi({ label, value, sub, bar }: { label: string; value: string; sub: string; bar?: number }) {
  return (
    <div className="rounded-2xl border border-white/10 bg-white/5 px-3 py-2 backdrop-blur">
      <p className="text-[9.5px] font-semibold uppercase tracking-wider text-white/50">{label}</p>
      <p className="text-xl font-bold leading-tight tabular-nums">{value}</p>
      <p className="truncate text-[10.5px] text-white/60">{sub}</p>
      {bar != null && (
        <div className="mt-1 h-1 overflow-hidden rounded-full bg-white/10">
          <div className="h-full rounded-full bg-gradient-to-r from-violet-400 to-fuchsia-400 transition-all duration-700" style={{ width: `${Math.round(Math.min(1, bar) * 100)}%` }} />
        </div>
      )}
    </div>
  )
}

// ─── Countdown rail ──────────────────────────────────────────────────────────

function Countdown({ data }: { data: GuestReach }) {
  return (
    <section>
      <SectionTitle icon={Hourglass} title="Countdown & touchpoints" sub="What goes out before, during and after the trip" />
      <div className="relative overflow-x-auto pb-1">
        <ol className="relative flex min-w-[880px] gap-3">
          <span aria-hidden className="absolute left-6 right-6 top-[22px] h-0.5 bg-gradient-to-r from-violet-200 via-slate-200 to-emerald-200" />
          {data.milestones.map(m => <MilestoneCard key={m.key} m={m} today={data.today} />)}
        </ol>
      </div>
    </section>
  )
}

function MilestoneCard({ m, today }: { m: ReachMilestone; today: string }) {
  const look = MS_LOOK[m.state]
  const isToday = m.date === today
  return (
    <li className="relative flex min-w-0 flex-1 flex-col items-center">
      <span className={`relative z-10 flex h-11 w-11 items-center justify-center rounded-full text-[10px] font-extrabold tracking-tight shadow-md ${look.dot}`}>
        {m.state === 'done' ? <Check className="h-5 w-5" strokeWidth={3} /> : m.state === 'failed' ? <AlertTriangle className="h-4 w-4" /> : m.state === 'off' ? <Ban className="h-4 w-4" /> : m.badge}
      </span>
      <div className={`mt-2 w-full flex-1 rounded-2xl border bg-white p-2.5 shadow-sm ${look.card} ${isToday ? 'ring-2 ring-amber-300' : ''}`}>
        <div className="flex items-center gap-1">
          <span className="rounded-md bg-slate-900 px-1.5 py-px text-[9.5px] font-bold text-white">{m.badge}</span>
          <span className="truncate text-[12px] font-bold text-slate-800">{m.title}</span>
        </div>
        <p className="mt-0.5 text-[10px] text-slate-400">{isToday ? 'Today' : fmtDay(m.date)} · {look.label}</p>
        <p className="mt-1 text-[11.5px] leading-snug text-slate-700" title={m.headline}>{m.headline}</p>
        {m.detail && <p className="mt-0.5 line-clamp-2 text-[10.5px] leading-snug text-slate-400" title={m.detail}>{m.detail}</p>}
        <div className="mt-1.5 flex flex-wrap gap-1">
          {m.channels.map((c, i) => {
            const Icon = CH_ICON[c.kind]
            return (
              <span key={i} className={`inline-flex items-center gap-1 rounded-full border px-1.5 py-px text-[9.5px] font-semibold ${CH_LOOK[c.state]}`}>
                <Icon className="h-2.5 w-2.5" />{c.label}
              </span>
            )
          })}
        </div>
        {m.at && <p className="mt-1 text-[9.5px] text-slate-400">{stamp(m.at)}</p>}
      </div>
    </li>
  )
}

// ─── Act now (manual reconfirmation) ─────────────────────────────────────────

type ActKey = 'call' | 'whatsapp' | 'email' | 'retry'

function ActNow({ data, onDone }: { data: GuestReach; onDone: () => void }) {
  const r = data.reconfirm
  const [busy, setBusy] = useState<ActKey | null>(null)
  const [last, setLast] = useState<{ ok: boolean; text: string } | null>(null)
  const done = r.stage === 'DONE'
  const excluded = r.stage === 'EXCLUDED'
  const locked = done || excluded
  const ringing = r.stage === 'CALLING' && busy === 'call'
  const hasEmail = !!(data.contactEmail || data.agentEmail)
  const hasWa = data.numbers.some(n => n.getsMessages)
  const retryWhat = r.lastFailed === 'both' ? 'email + WhatsApp' : r.lastFailed === 'email' ? 'email' : r.lastFailed === 'whatsapp' ? 'WhatsApp' : null

  const run = async (key: ActKey) => {
    const what: Record<ActKey, string> = {
      call: `Ring the guest NOW with the AI reconfirmation call (${data.bookingRef})?`,
      whatsapp: `Send the FINAL AGENDA on WhatsApp to the guest NOW (${data.bookingRef})?${r.waReplyOn ? '\n\nIt asks them to reply YES — a YES marks the booking reconfirmed.' : ''}`,
      email: `Email the FINAL AGENDA (PDF) to the guest / agent NOW (${data.bookingRef})?`,
      retry: `Send the final agenda again on ${retryWhat ?? 'email + WhatsApp'} NOW (${data.bookingRef})?`,
    }
    if (!window.confirm(`${what[key]}\n\nThis reaches the real customer.`)) return
    const body = key === 'call' ? { action: 'call' }
      : key === 'retry' ? { action: 'retry' }
      : { action: 'send_fallback', channels: key }
    setBusy(key); setLast(null)
    try {
      const res = await fetch(`/api/reconfirmation/${encodeURIComponent(data.bookingRef)}`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
      })
      const j = await res.json().catch(() => null)
      if (!res.ok || !j?.success) throw new Error(j?.error || `Failed (${res.status})`)
      const text = j.message || 'Done'
      setLast({ ok: true, text }); toast.success(text)
    } catch (e) {
      const text = e instanceof Error ? e.message : 'Failed'
      setLast({ ok: false, text }); toast.error(text)
    } finally {
      setBusy(null)
      onDone()
    }
  }

  const status = !r.hasCase ? 'Not on the reconfirmation desk yet — any button below opens it.'
    : r.stage === 'AWAITING_REPLY' && r.waReply ? `Waiting for the guest to reply YES on WhatsApp (until ${stamp(r.waReply.deadline)}).`
    : done ? 'Reconfirmed — nothing more to do. Reset it on the Reconfirmation desk to run again.'
    : excluded ? 'Taken off the reconfirmation desk — put it back there first.'
    : `AI call tries ${r.tries}/${r.maxTries}${r.attention ? ` · ${r.attention}` : ''}`

  return (
    <section className="rounded-2xl border border-violet-200 bg-gradient-to-r from-violet-50 via-white to-fuchsia-50 p-3 shadow-sm">
      <div className="flex flex-wrap items-center gap-2">
        <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-violet-600 text-white shadow"><Zap className="h-4 w-4" /></span>
        <div className="min-w-0 flex-1">
          <p className="text-[13px] font-bold text-slate-800">Act now · D-7 reconfirmation</p>
          <p className="truncate text-[11px] text-slate-500" title={status}>{status}</p>
        </div>
        <Link href="/dashboard/te/reconfirmation" className="inline-flex items-center gap-1 text-[11px] font-semibold text-violet-700 hover:underline">
          Reconfirmation desk <ExternalLink className="h-3 w-3" />
        </Link>
      </div>
      <div className="mt-2.5 grid grid-cols-2 gap-2 md:grid-cols-4">
        <ActBtn icon={PhoneCall} label="Call now" sub={r.canCall ? 'AI reconfirmation call' : 'No callable number / calls off'}
          tone="violet" busy={busy === 'call' || ringing} disabled={locked || !r.canCall || !!busy} onClick={() => run('call')} />
        <ActBtn icon={MessageCircle} label="WhatsApp now" sub={hasWa ? (r.waReplyOn ? 'Final agenda + "reply YES"' : 'Final agenda PDF') : 'No WhatsApp number'}
          tone="emerald" busy={busy === 'whatsapp'} disabled={locked || !hasWa || !!busy} onClick={() => run('whatsapp')} />
        <ActBtn icon={Mail} label="Email now" sub={hasEmail ? 'Final agenda PDF' : 'No email on booking — agent directory is tried'}
          tone="sky" busy={busy === 'email'} disabled={locked || !!busy} onClick={() => run('email')} />
        <ActBtn icon={RotateCw} label="Retry now" sub={retryWhat ? `Re-send failed ${retryWhat}` : 'Nothing failed to retry'}
          tone="amber" busy={busy === 'retry'} disabled={locked || !retryWhat || !!busy} onClick={() => run('retry')} />
      </div>
      {r.waReply?.reply && (
        <p className="mt-2 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-[11px] text-slate-600">
          <CornerDownLeft className="mr-1 inline h-3 w-3 text-slate-400" />Guest replied: <b>“{r.waReply.reply}”</b>
          {r.waReply.alert && <span className="text-slate-400"> · team email {r.waReply.alert}</span>}
        </p>
      )}
      {last && (
        <p className={`mt-2 rounded-lg px-2.5 py-1.5 text-[11px] ${last.ok ? 'bg-emerald-50 text-emerald-700' : 'bg-rose-50 text-rose-700'}`}>{last.text}</p>
      )}
    </section>
  )
}

const ACT_TONE = {
  violet:  'border-violet-200 hover:border-violet-400 hover:bg-violet-50 text-violet-700',
  emerald: 'border-emerald-200 hover:border-emerald-400 hover:bg-emerald-50 text-emerald-700',
  sky:     'border-sky-200 hover:border-sky-400 hover:bg-sky-50 text-sky-700',
  amber:   'border-amber-200 hover:border-amber-400 hover:bg-amber-50 text-amber-700',
} as const

function ActBtn({ icon: Icon, label, sub, tone, busy, disabled, onClick }: {
  icon: typeof Mail; label: string; sub: string; tone: keyof typeof ACT_TONE; busy: boolean; disabled: boolean; onClick: () => void
}) {
  return (
    <button type="button" onClick={onClick} disabled={disabled} title={sub}
      className={`flex items-center gap-2 rounded-xl border bg-white px-3 py-2 text-left shadow-sm transition disabled:cursor-not-allowed disabled:opacity-45 disabled:hover:bg-white ${ACT_TONE[tone]}`}>
      {busy ? <Loader2 className="h-4 w-4 shrink-0 animate-spin" /> : <Icon className="h-4 w-4 shrink-0" />}
      <span className="min-w-0">
        <span className="block text-[12.5px] font-bold">{label}</span>
        <span className="block truncate text-[10px] font-medium text-slate-400">{sub}</span>
      </span>
    </button>
  )
}

// ─── Numbers ─────────────────────────────────────────────────────────────────

function Numbers({ data, focus, onFocus }: { data: GuestReach; focus: string | null; onFocus: (k: string) => void }) {
  const live = data.numbers.filter(n => n.getsMessages || n.getsCalls || n.stats.sent || n.stats.replies || n.approval.state !== 'not_requested')
  const idle = data.numbers.filter(n => !live.includes(n))
  return (
    <section>
      <SectionTitle icon={Users} title="Connected numbers" sub="Every number on this booking — click one to filter messages & calls" />
      {data.numbers.length === 0 ? (
        <p className="rounded-xl border border-dashed border-slate-200 bg-white px-4 py-6 text-center text-sm text-slate-400">No WhatsApp or phone number on this booking yet.</p>
      ) : (
        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
          {[...live, ...idle].map(n => <NumberCard key={n.key} n={n} on={focus === n.key} dim={!!focus && focus !== n.key} onClick={() => onFocus(n.key)} />)}
        </div>
      )}
      {(data.contactEmail || data.agentEmail) && (
        <div className="mt-2 flex flex-wrap gap-1.5 text-[11px]">
          {data.contactEmail && <span className="inline-flex items-center gap-1 rounded-full border border-slate-200 bg-white px-2 py-0.5 text-slate-600"><Mail className="h-3 w-3 text-sky-500" /> Guest email · {data.contactEmail}</span>}
          {data.agentEmail && <span className="inline-flex items-center gap-1 rounded-full border border-slate-200 bg-white px-2 py-0.5 text-slate-600"><Mail className="h-3 w-3 text-indigo-500" /> Agent email · {data.agentEmail}</span>}
        </div>
      )}
    </section>
  )
}

function NumberCard({ n, on, dim, onClick }: { n: ReachNumber; on: boolean; dim: boolean; onClick: () => void }) {
  const main = n.roles[0]
  const look = ROLE_LOOK[main.kind]
  const Icon = look.icon
  const s = n.stats
  const total = s.sent + s.failed
  const onFile = !n.getsMessages && !n.getsCalls
  const seg = (v: number) => total ? `${(v / total) * 100}%` : '0%'
  return (
    <div role="button" tabIndex={0} onClick={onClick} onKeyDown={e => { if (e.key === 'Enter') onClick() }}
      className={`group relative cursor-pointer overflow-hidden rounded-2xl border bg-white p-3 shadow-sm transition hover:-translate-y-0.5 hover:shadow-md ${
        on ? 'border-violet-400 ring-2 ring-violet-200' : 'border-slate-200'} ${dim ? 'opacity-50' : ''}`}>
      <span aria-hidden className={`absolute inset-x-0 top-0 h-1 bg-gradient-to-r ${look.ring}`} />
      <div className="flex items-start gap-2.5">
        <span className={`relative flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-gradient-to-br ${look.ring} text-white shadow-md`}>
          <Icon className="h-[18px] w-[18px]" />
          {(n.getsMessages || n.getsCalls) && (
            <span className="absolute -bottom-0.5 -right-0.5 flex h-3.5 w-3.5">
              <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-400 opacity-50" />
              <span className="relative inline-flex h-3.5 w-3.5 rounded-full border-2 border-white bg-emerald-500" />
            </span>
          )}
        </span>
        <div className="min-w-0 flex-1">
          <p className="truncate font-mono text-[13.5px] font-bold text-slate-800">{plus(n.key)}</p>
          <div className="mt-0.5 flex flex-wrap gap-1">
            {n.roles.map((r, i) => (
              <span key={i} className={`rounded-full border px-1.5 py-px text-[9.5px] font-semibold ${ROLE_LOOK[r.kind].chip}`}>{r.label}</span>
            ))}
          </div>
        </div>
        <Link href={chatHref(n.key)} target="_blank" onClick={e => e.stopPropagation()} title="Open WhatsApp chat"
          className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-slate-200 text-slate-400 hover:border-emerald-300 hover:text-emerald-600">
          <ExternalLink className="h-3.5 w-3.5" />
        </Link>
      </div>

      {/* power lights */}
      <div className="mt-2.5 grid grid-cols-3 gap-1.5">
        <Light on={n.getsMessages} icon={MessageCircle} label="Auto msgs" />
        <Light on={n.getsCalls} icon={Bot} label="AI calls" sub={n.aiService?.status ?? undefined} />
        <Approval n={n} />
      </div>

      {/* delivery bar */}
      <div className="mt-2.5">
        <div className="flex items-center justify-between text-[10px] text-slate-500">
          <span>{s.sent} sent · <span className="text-sky-600">{s.read} read</span>{s.failed ? <span className="text-rose-600"> · {s.failed} failed</span> : null}</span>
          <span className="inline-flex items-center gap-0.5"><CornerDownLeft className="h-3 w-3" />{s.replies} repl{s.replies === 1 ? 'y' : 'ies'}</span>
        </div>
        <div className="mt-1 flex h-1.5 overflow-hidden rounded-full bg-slate-100">
          <span className="bg-sky-500" style={{ width: seg(s.read) }} />
          <span className="bg-slate-400" style={{ width: seg(s.delivered - s.read) }} />
          <span className="bg-slate-300" style={{ width: seg(s.sent - s.delivered) }} />
          <span className="bg-rose-500" style={{ width: seg(s.failed) }} />
        </div>
        <p className="mt-1 text-[10px] text-slate-400">
          {s.lastOutAt ? `Last sent ${ago(s.lastOutAt)}` : onFile ? 'On file only — no automation uses it' : 'Nothing sent yet'}
          {s.lastInAt ? ` · last reply ${ago(s.lastInAt)}` : ''}
        </p>
        {s.lastReply && (
          <p className="mt-1 line-clamp-2 rounded-lg bg-slate-50 px-2 py-1 text-[11px] italic text-slate-600" title={s.lastReply}>“{s.lastReply}”</p>
        )}
      </div>
    </div>
  )
}

function Light({ on, icon: Icon, label, sub }: { on: boolean; icon: typeof Mail; label: string; sub?: string }) {
  return (
    <div className={`flex items-center gap-1 rounded-lg border px-1.5 py-1 text-[10px] font-semibold ${on ? 'border-emerald-200 bg-emerald-50 text-emerald-700' : 'border-slate-200 bg-slate-50 text-slate-400'}`}>
      <Icon className="h-3 w-3 shrink-0" />
      <span className="min-w-0 truncate" title={sub ? `${label} · ${sub}` : label}>{label}{sub ? <span className="font-normal opacity-70"> · {sub}</span> : null}</span>
    </div>
  )
}

function Approval({ n }: { n: ReachNumber }) {
  const a = n.approval
  const look = a.state === 'approved'
    ? { cls: 'border-violet-200 bg-violet-50 text-violet-700', icon: ShieldCheck, label: 'Calls allowed', tip: `Tapped Allow ${a.approvedAt ? stamp(a.approvedAt) : ''}` }
    : a.state === 'requested'
      ? { cls: 'border-amber-200 bg-amber-50 text-amber-700', icon: Hourglass, label: 'Asked', tip: `Allow request sent ${a.requestedAt ? stamp(a.requestedAt) : ''}${a.requestedBy ? ` by ${a.requestedBy}` : ''} — not tapped yet` }
      : { cls: 'border-slate-200 bg-slate-50 text-slate-400', icon: ShieldAlert, label: 'Not asked', tip: 'No Allow-calls request sent to this number' }
  const Icon = look.icon
  return (
    <div title={look.tip} className={`flex items-center gap-1 rounded-lg border px-1.5 py-1 text-[10px] font-semibold ${look.cls}`}>
      <Icon className="h-3 w-3 shrink-0" />
      <span className="truncate">{look.label}{a.state === 'approved' && a.approvedAt ? <span className="font-normal opacity-70"> · {ago(a.approvedAt)}</span> : a.state === 'requested' && a.requestedAt ? <span className="font-normal opacity-70"> · {ago(a.requestedAt)}</span> : null}</span>
    </div>
  )
}

// ─── Messages ────────────────────────────────────────────────────────────────

type MsgFilter = 'auto' | 'all' | 'reply' | 'desk' | string

function MessagesTab({ data, focus }: { data: GuestReach; focus: string | null }) {
  const [f, setF] = useState<MsgFilter>('auto')
  const base = useMemo(() => focus ? data.messages.filter(m => m.numberKey === focus) : data.messages, [data.messages, focus])
  const counts = useMemo(() => {
    const c = new Map<string, number>()
    for (const m of base) c.set(m.category, (c.get(m.category) ?? 0) + 1)
    return c
  }, [base])
  const list = base.filter(m =>
    f === 'all' ? true : f === 'auto' ? m.direction === 'out' && m.auto : f === 'reply' ? m.direction === 'in' : f === 'desk' ? m.category === 'desk' : m.category === f)
  const byDay = useMemo(() => {
    const g: { day: string; rows: ReachMessage[] }[] = []
    for (const m of list) {
      const d = m.at.slice(0, 10)
      const last = g[g.length - 1]
      if (last && last.day === d) last.rows.push(m); else g.push({ day: d, rows: [m] })
    }
    return g
  }, [list])
  const label = (k: string | null) => k ? data.numbers.find(n => n.key === k)?.roles[0]?.label ?? plus(k) : 'unknown number'
  const cats = Array.from(counts.keys()).filter(k => k !== 'reply' && k !== 'desk')

  return (
    <div className="rounded-2xl border border-slate-200 bg-white p-3 shadow-sm">
      <div className="flex flex-wrap gap-1.5">
        <Chip on={f === 'auto'} onClick={() => setF('auto')}>⚡ Automatic · {base.filter(m => m.direction === 'out' && m.auto).length}</Chip>
        {cats.map(k => {
          const meta = CATEGORY_META[k as keyof typeof CATEGORY_META]
          return <Chip key={k} on={f === k} onClick={() => setF(k)}>{meta?.emoji ?? '•'} {meta?.label ?? k} · {counts.get(k)}</Chip>
        })}
        <Chip on={f === 'reply'} onClick={() => setF('reply')}>↩ Replies · {counts.get('reply') ?? 0}</Chip>
        <Chip on={f === 'desk'} onClick={() => setF('desk')}>💬 Staff · {counts.get('desk') ?? 0}</Chip>
        <Chip on={f === 'all'} onClick={() => setF('all')}>All · {base.length}</Chip>
      </div>

      {list.length === 0 ? (
        <p className="py-10 text-center text-sm text-slate-400">Nothing here yet.</p>
      ) : (
        <div className="mt-3 space-y-4">
          {byDay.map(g => (
            <div key={g.day}>
              <p className="sticky top-0 z-10 mb-1.5 inline-block rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-slate-500">{fmtDay(g.day)}</p>
              <ul className="space-y-1">
                {g.rows.map(m => <MessageRow key={m.id} m={m} who={label(m.numberKey)} />)}
              </ul>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}

function MessageRow({ m, who }: { m: ReachMessage; who: string }) {
  const inbound = m.direction === 'in'
  const meta = !inbound ? CATEGORY_META[m.category as keyof typeof CATEGORY_META] : null
  const st = STATUS_LOOK[m.status]
  const StIcon = st.icon
  return (
    <li>
      <Link href={chatHref(m.phone, m.id)} target="_blank"
        className={`group flex items-start gap-2.5 rounded-xl border px-2.5 py-2 transition hover:shadow-sm ${
          inbound ? 'ml-6 border-emerald-100 bg-emerald-50/50 hover:border-emerald-200' : m.status === 'failed' ? 'border-rose-100 bg-rose-50/40 hover:border-rose-200' : 'border-slate-100 bg-white hover:border-slate-200'}`}>
        <span className={`mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-sm ${inbound ? 'bg-emerald-100' : 'bg-slate-100'}`}>
          {inbound ? '↩' : meta?.emoji ?? '⚙️'}
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[11px]">
            <span className="font-semibold text-slate-800">{inbound ? 'Reply' : meta?.label ?? m.category}</span>
            <span className="text-slate-400">{inbound ? 'from' : '→'} {who}</span>
            {m.staff && <span className="text-slate-400">· by {m.staff}</span>}
            <span className="ml-auto flex items-center gap-1 text-[10px] text-slate-400">
              {new Date(m.at).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}
              {!inbound && <span title={st.label} className={`inline-flex items-center gap-0.5 ${st.cls}`}><StIcon className="h-3.5 w-3.5" />{m.status === 'failed' ? 'failed' : ''}</span>}
            </span>
          </div>
          <p className="mt-0.5 line-clamp-2 text-[11.5px] leading-snug text-slate-600">{m.snippet || <span className="italic text-slate-400">(media / template)</span>}</p>
        </div>
      </Link>
    </li>
  )
}

function Chip({ on, onClick, children }: { on: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button type="button" onClick={onClick}
      className={`rounded-full border px-2.5 py-1 text-[11px] font-semibold transition ${on ? 'border-slate-900 bg-slate-900 text-white' : 'border-slate-200 bg-white text-slate-600 hover:border-slate-300'}`}>
      {children}
    </button>
  )
}

// ─── Calls ───────────────────────────────────────────────────────────────────

const PHASE: Record<ReachCall['phase'], { label: string; cls: string }> = {
  reconfirm: { label: 'Reconfirm', cls: 'bg-indigo-500' },
  'on-tour': { label: 'On tour', cls: 'bg-violet-500' },
  'after-tour': { label: 'After tour', cls: 'bg-fuchsia-500' },
}

function CallsTab({ data, focus }: { data: GuestReach; focus: string | null }) {
  const list = focus ? data.calls.filter(c => c.numberKey === focus) : data.calls
  if (!list.length) {
    return <p className="rounded-2xl border border-dashed border-slate-200 bg-white py-10 text-center text-sm text-slate-400">No AI calls scheduled{focus ? ' for this number' : ''}.</p>
  }
  const label = (k: string | null) => k ? data.numbers.find(n => n.key === k)?.roles[0]?.label ?? plus(k) : '—'
  return (
    <div className="rounded-2xl border border-slate-200 bg-white p-3 shadow-sm">
      <ol className="relative space-y-2 pl-5">
        <span aria-hidden className="absolute bottom-2 left-[7px] top-2 w-0.5 bg-gradient-to-b from-indigo-200 via-violet-200 to-fuchsia-200" />
        {list.map(c => <CallRow key={c.id} c={c} who={label(c.numberKey)} today={data.today} />)}
      </ol>
    </div>
  )
}

function CallRow({ c, who, today }: { c: ReachCall; who: string; today: string }) {
  const mood = moodOf(c.sentiment)
  const look =
    c.state === 'answered' ? { icon: PhoneIncoming, dot: 'bg-emerald-500', pill: 'border-emerald-200 bg-emerald-50 text-emerald-700', label: 'Answered' }
    : c.state === 'missed' ? { icon: PhoneMissed, dot: 'bg-rose-500', pill: 'border-rose-200 bg-rose-50 text-rose-700', label: c.rawStatus === 'not_approved' ? 'Not allowed' : 'Not answered' }
    : c.state === 'calling' ? { icon: PhoneCall, dot: 'bg-violet-500 animate-pulse', pill: 'border-violet-200 bg-violet-50 text-violet-700', label: 'Calling now' }
    : c.state === 'cancelled' ? { icon: Ban, dot: 'bg-slate-300', pill: 'border-slate-200 bg-slate-50 text-slate-500', label: c.rawStatus }
    : { icon: Clock, dot: 'bg-white border-2 border-violet-300', pill: 'border-violet-200 bg-white text-violet-600', label: 'Scheduled' }
  const Icon = look.icon
  const hasDetail = !!(c.summary || c.issues || c.error)
  const MoodIcon = mood ? MOOD[mood].icon : null
  return (
    <li className="relative">
      <span className={`absolute -left-5 top-3 h-3.5 w-3.5 rounded-full ring-4 ring-white ${look.dot}`} />
      <details className={`group rounded-xl border px-3 py-2 ${c.date === today ? 'border-amber-300 bg-amber-50/40' : 'border-slate-100 bg-slate-50/50'}`}>
        <summary className={`flex list-none flex-wrap items-center gap-x-2 gap-y-1 ${hasDetail ? 'cursor-pointer' : 'cursor-default'}`}>
          <span className={`rounded-md px-1.5 py-px text-[9.5px] font-bold text-white ${PHASE[c.phase].cls}`}>{PHASE[c.phase].label}{c.dayNo ? ` · D${c.dayNo}` : ''}</span>
          <span className="text-[12px] font-semibold text-slate-800">{c.date === today ? 'Today' : fmtDay(c.date)}</span>
          <span className="text-[11px] text-slate-400">→ {who}{c.ref.includes('~') ? ` (${c.ref})` : ''}</span>
          <span className="ml-auto flex items-center gap-1.5">
            {MoodIcon && mood && <span className={`inline-flex items-center gap-1 rounded-full border px-1.5 py-px text-[10px] font-semibold ${MOOD[mood].cls}`}><MoodIcon className="h-3 w-3" />{MOOD[mood].label}</span>}
            {c.attempts > 0 && <span className="text-[10px] text-slate-400">{c.attempts} tr{c.attempts === 1 ? 'y' : 'ies'}</span>}
            <span className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-semibold ${look.pill}`}><Icon className="h-3 w-3" />{look.label}</span>
            {c.at && <span className="text-[10px] text-slate-400">{stamp(c.at)}</span>}
          </span>
        </summary>
        {hasDetail && (
          <div className="mt-2 space-y-1 border-t border-slate-100 pt-2 text-[11.5px] leading-snug">
            {c.summary && <p className="text-slate-700">{c.summary}</p>}
            {c.issues && <p className="flex items-start gap-1 text-rose-600"><AlertTriangle className="mt-px h-3 w-3 shrink-0" />{c.issues}</p>}
            {c.error && <p className="text-slate-400">Call server: {c.error}</p>}
          </div>
        )}
      </details>
    </li>
  )
}

// ─── Emails ──────────────────────────────────────────────────────────────────

function EmailsTab({ data }: { data: GuestReach }) {
  return (
    <div className="rounded-2xl border border-slate-200 bg-white p-3 shadow-sm">
      {data.emails.length === 0 ? (
        <p className="py-8 text-center text-sm text-slate-400">No automatic agenda email has gone out yet.</p>
      ) : (
        <ul className="space-y-2">
          {data.emails.map((e, i) => (
            <li key={i} className={`flex items-start gap-3 rounded-xl border px-3 py-2.5 ${e.ok ? 'border-sky-100 bg-sky-50/40' : 'border-rose-200 bg-rose-50/50'}`}>
              <span className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl text-white shadow-sm ${e.ok ? 'bg-gradient-to-br from-sky-400 to-blue-500' : 'bg-rose-500'}`}>
                <Mail className="h-4 w-4" />
              </span>
              <div className="min-w-0 flex-1">
                <p className="text-[12.5px] font-semibold text-slate-800">{e.title}</p>
                <p className="text-[11px] text-slate-500">{e.to ? `To ${e.to}` : 'No recipient'}{e.cc.length ? ` · cc ${e.cc.join(', ')}` : ''}</p>
                {e.detail && <p className={`text-[11px] ${e.ok ? 'text-slate-400' : 'text-rose-600'}`}>{e.detail}</p>}
              </div>
              <span className="text-right text-[10.5px] text-slate-400">{stamp(e.at)}<br />{e.ok ? <span className="font-semibold text-emerald-600">Sent</span> : <span className="font-semibold text-rose-600">Failed</span>}</span>
            </li>
          ))}
        </ul>
      )}
      <p className="mt-3 text-[10.5px] text-slate-400">Shows the D-3 agenda email and the D-7 reconfirmation email. Emails sent by hand with “Send Email” are not recorded here.</p>
    </div>
  )
}

// ─── shared ──────────────────────────────────────────────────────────────────

function SectionTitle({ icon: Icon, title, sub }: { icon: typeof Mail; title: string; sub: string }) {
  return (
    <div className="mb-2.5 flex items-baseline gap-2">
      <Icon className="h-4 w-4 translate-y-0.5 text-violet-500" />
      <h3 className="text-[13px] font-bold text-slate-800">{title}</h3>
      <span className="text-[11px] text-slate-400">{sub}</span>
    </div>
  )
}
