'use client'

/**
 * Guest delivery — does the guest have this agenda, and if not, why not?
 *
 * Sits under the "Confirm agenda" seal on the Movement Chart. A four-step rail:
 *   ① Agenda built → ② TE confirmed → ③ D-3 release → ④ Delivered
 * with a live countdown to the send, who it goes to, WhatsApp delivery ticks,
 * "Send now" for TE, and the history. Rule: nothing goes to the guest until
 * TE confirms — see lib/agenda-release/shared.ts.
 */
import { useCallback, useEffect, useState } from 'react'
import Link from 'next/link'
import { toast } from 'sonner'
import {
  CalendarClock, Check, CheckCheck, ChevronDown, ChevronUp, FileText, Loader2, Mail, MessageCircle, Rocket, Send,
  ShieldAlert, ShieldCheck, X, Hourglass, Sparkles, ExternalLink,
} from 'lucide-react'
import { STATE_META, TONE_CHIP, TRIGGER_LABEL, type ReleaseView } from '@/lib/agenda-release/shared'

type View = ReleaseView & { waStatus?: Record<string, string>; guest?: string }

const fmt = (iso: string | null | undefined) =>
  iso ? new Date(iso).toLocaleString('en-GB', { weekday: 'short', day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' }) : ''

function countdown(iso: string | null, now: number): string | null {
  if (!iso) return null
  const ms = Date.parse(iso) - now
  if (ms <= 60_000) return 'any minute'
  const m = Math.floor(ms / 60_000), d = Math.floor(m / 1440), h = Math.floor((m % 1440) / 60), mm = m % 60
  return d ? `in ${d}d ${h}h` : h ? `in ${h}h ${mm}m` : `in ${mm}m`
}

type StepState = 'done' | 'now' | 'wait' | 'blocked' | 'off'

function Step({ n, title, sub, state, icon: Icon, last }: {
  n: number; title: string; sub: React.ReactNode; state: StepState; icon: React.ComponentType<{ className?: string }>; last?: boolean
}) {
  const dot = {
    done:    'bg-gradient-to-br from-emerald-500 to-teal-600 text-white shadow-emerald-500/30',
    now:     'bg-gradient-to-br from-violet-500 to-fuchsia-500 text-white shadow-violet-500/30 rel-pulse',
    wait:    'bg-white text-slate-400 ring-2 ring-slate-200',
    blocked: 'bg-gradient-to-br from-rose-500 to-orange-500 text-white shadow-rose-500/30',
    off:     'bg-slate-100 text-slate-300',
  }[state]
  const bar = state === 'done' ? 'bg-gradient-to-r from-emerald-400 to-teal-400' : 'bg-slate-200'
  return (
    <li className="relative flex min-w-0 flex-1 flex-col items-center text-center">
      {!last && <span className={`absolute left-1/2 top-5 h-1 w-full rounded-full ${bar}`} aria-hidden />}
      <span className={`relative z-10 flex h-10 w-10 items-center justify-center rounded-full shadow-lg ${dot}`}>
        {state === 'done' ? <Check className="h-5 w-5" /> : state === 'blocked' ? <X className="h-5 w-5" /> : <Icon className="h-5 w-5" />}
      </span>
      <span className="mt-1.5 text-[10px] font-bold uppercase tracking-wider text-slate-400">Step {n}</span>
      <span className="text-xs font-bold text-slate-800">{title}</span>
      <span className="mt-0.5 line-clamp-2 px-1 text-[11px] leading-snug text-slate-500">{sub}</span>
    </li>
  )
}

function Tick({ status }: { status: string | undefined }) {
  const s = (status ?? 'sent').toLowerCase()
  if (s === 'read') return <span className="inline-flex items-center gap-0.5 text-sky-600" title="Read"><CheckCheck className="h-3.5 w-3.5" /> read</span>
  if (s === 'delivered') return <span className="inline-flex items-center gap-0.5 text-slate-500" title="Delivered"><CheckCheck className="h-3.5 w-3.5" /> delivered</span>
  if (s === 'failed') return <span className="inline-flex items-center gap-0.5 text-rose-600"><X className="h-3.5 w-3.5" /> failed</span>
  return <span className="inline-flex items-center gap-0.5 text-slate-400" title="Sent"><Check className="h-3.5 w-3.5" /> sent</span>
}

export default function AgendaReleaseCard({ bookingRef, refreshKey }: { bookingRef: string; refreshKey?: unknown }) {
  const [view, setView] = useState<View | null>(null)
  const [canSend, setCanSend] = useState(false)
  const [busy, setBusy] = useState(false)
  const [open, setOpen] = useState(false)
  const [now, setNow] = useState(() => Date.now())

  const load = useCallback(async () => {
    try {
      const res = await fetch(`/api/bookings/${encodeURIComponent(bookingRef)}/agenda/release`, { cache: 'no-store' })
      const json = await res.json()
      if (json.success) { setView(json.data.view); setCanSend(!!json.data.canSend) }
    } catch { /* optional card */ }
  }, [bookingRef])

  // Re-read when the chart / seal changes, and again shortly after — a
  // confirmation inside the send window releases the agenda in the background.
  useEffect(() => {
    void load()
    const t = setTimeout(() => void load(), 12_000)
    return () => clearTimeout(t)
  }, [load, refreshKey])
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 30_000); return () => clearInterval(t) }, [])

  async function sendNow() {
    if (!view) return
    const to = [view.recipients.email, ...view.recipients.whatsapp.map(w => `+${w.phone}`)].filter(Boolean).join(', ')
    if (!window.confirm(`Send the confirmed agenda to the guest now?\n\n${to || 'No recipients'}\n\nThis reaches the real guest.`)) return
    setBusy(true)
    try {
      const res = await fetch(`/api/bookings/${encodeURIComponent(bookingRef)}/agenda/release`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'send_now' }),
      })
      const json = await res.json()
      if (!json.success) throw new Error(json.error || 'Send failed')
      setView(json.data.view)
      toast.success('Confirmed agenda sent', { description: json.message })
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Send failed')
    } finally {
      setBusy(false)
    }
  }

  if (!view) return null
  const meta = STATE_META[view.state]
  const ls = view.lastSend
  const reached = !!ls && (!!ls.email?.ok || ls.whatsapp.some(w => w.ok))
  const cd = countdown(view.nextAt, now)

  // ── Rail ──
  const built: StepState = view.state === 'NO_AGENDA' ? 'blocked' : 'done'
  const confirmed: StepState = view.sealed ? 'done' : view.state === 'HELD' ? 'blocked' : built === 'done' ? 'now' : 'wait'
  const release: StepState =
    reached || view.state === 'COVERED' ? 'done'
    : view.state === 'OFF' || view.state === 'NOT_APPLICABLE' ? 'off'
    : view.state === 'DUE' ? 'now'
    : ['HELD', 'MISSED', 'NO_CONTACT', 'FAILED'].includes(view.state) ? 'blocked'
    : 'wait'
  const delivered: StepState = reached
    ? (ls!.whatsapp.every(w => w.ok) && (!ls!.email || ls!.email.ok) ? 'done' : 'blocked')
    : view.state === 'COVERED' ? 'done' : view.state === 'OFF' || view.state === 'NOT_APPLICABLE' ? 'off' : 'wait'
  const anyRead = ls?.whatsapp.some(w => w.waMessageId && view.waStatus?.[w.waMessageId] === 'read')

  const releaseSub =
    reached ? `${TRIGGER_LABEL[ls!.trigger]} · ${fmt(ls!.at)}`
    : view.state === 'SCHEDULED' ? <>{fmt(view.nextAt)}{cd && <b className="text-sky-700"> · {cd}</b>}</>
    : view.state === 'DUE' ? <b className="text-violet-700">{view.sendNow ? 'Sending now…' : `Goes ${cd ?? ''}`}</b>
    : view.state === 'HELD' ? 'Held — waiting for TE'
    : view.state === 'AWAITING_CONFIRM' ? `D-${view.settings.leadDays} · ${view.dueDate}`
    : meta.short

  const tone = view.state === 'HELD' || view.state === 'MISSED' || view.state === 'FAILED' || view.state === 'NO_CONTACT'
    ? 'border-rose-200 from-rose-50/80 via-white to-orange-50/60'
    : reached || view.state === 'COVERED' ? 'border-emerald-200 from-emerald-50/70 via-white to-teal-50/60'
    : view.state === 'AWAITING_CONFIRM' ? 'border-amber-200 from-amber-50/70 via-white to-yellow-50/50'
    : 'border-slate-200 from-white via-white to-sky-50/60'

  return (
    <div className={`relative overflow-hidden rounded-xl border bg-gradient-to-br shadow-sm ${tone}`}>
      <style>{`
        @keyframes rel-pulse { 0%,100% { box-shadow: 0 0 0 0 rgba(139,92,246,.45) } 50% { box-shadow: 0 0 0 8px rgba(139,92,246,0) } }
        .rel-pulse { animation: rel-pulse 1.8s ease-in-out infinite }
        @keyframes rel-fly { 0% { transform: translate(0,0) rotate(0) } 50% { transform: translate(3px,-3px) rotate(-6deg) } 100% { transform: translate(0,0) rotate(0) } }
        .rel-fly { animation: rel-fly 1.6s ease-in-out infinite }
        @media (prefers-reduced-motion: reduce) { .rel-pulse, .rel-fly { animation: none } }
      `}</style>

      {/* Header */}
      <div className="flex flex-wrap items-center gap-2 px-4 pt-3">
        <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-gradient-to-br from-emerald-500 to-sky-500 text-white shadow">
          <Send className={`h-4 w-4 ${view.state === 'DUE' ? 'rel-fly' : ''}`} />
        </span>
        <div className="min-w-0 flex-1">
          <p className="text-sm font-bold text-slate-800">Guest delivery · confirmed agenda</p>
          <p className="text-[11px] text-slate-500">Nothing reaches the guest until TE confirms. Then email + WhatsApp from D-{view.settings.leadDays}, {String(view.settings.sendFrom).padStart(2, '0')}:00 guest time.</p>
        </div>
        <span className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-[11px] font-bold ${TONE_CHIP[meta.tone]}`}>
          <span>{meta.emoji}</span> {meta.label}
        </span>
      </div>

      {/* Rail */}
      <ol className="mt-3 flex gap-1 px-2">
        <Step n={1} title="Agenda built" icon={FileText} state={built} sub={built === 'done' ? 'Movement chart ready' : 'No movement chart yet'} />
        <Step n={2} title="TE confirmed" icon={ShieldCheck} state={confirmed}
          sub={view.sealed ? `${view.sealed.by ?? 'TE'} · ${fmt(view.sealed.at)}` : confirmed === 'blocked' ? 'Not confirmed — guest is waiting' : 'Slide “Confirm agenda” above'} />
        <Step n={3} title={`D-${view.settings.leadDays} release`} icon={CalendarClock} state={release} sub={releaseSub} />
        <Step n={4} title="Delivered" icon={anyRead ? CheckCheck : Rocket} state={delivered} last
          sub={reached ? (anyRead ? 'Opened on WhatsApp' : 'With the guest') : view.state === 'COVERED' ? 'Sent by hand' : 'Not yet'} />
      </ol>

      {/* Headline */}
      <div className="mx-4 mt-3 rounded-lg bg-white/80 px-3 py-2 ring-1 ring-slate-100">
        <p className="flex items-center gap-1.5 text-sm font-semibold text-slate-800">
          {view.state === 'HELD' ? <ShieldAlert className="h-4 w-4 text-rose-500" /> : view.state === 'AWAITING_CONFIRM' ? <Hourglass className="h-4 w-4 text-amber-500" /> : <Sparkles className="h-4 w-4 text-violet-500" />}
          {view.headline}
        </p>
        {view.detail && <p className="mt-0.5 text-xs text-slate-500">{view.detail}</p>}
        {view.changedSinceSent && !(view.state === 'DUE') && (
          <p className="mt-1 text-xs font-semibold text-amber-700">The confirmed agenda changed after it was sent — the guest has an older copy.</p>
        )}
        {view.heldSince && !view.sealed && (
          <p className="mt-1 text-[11px] text-rose-600">Held since {fmt(view.heldSince)}.</p>
        )}
      </div>

      {/* Channels */}
      <div className="mt-2 flex flex-wrap items-center gap-1.5 px-4">
        {ls ? (
          <>
            {ls.email && (
              <span className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] ${ls.email.ok ? 'border-sky-200 bg-sky-50 text-sky-700' : 'border-rose-200 bg-rose-50 text-rose-700'}`}
                title={ls.email.error ?? (ls.email.cc.length ? `cc ${ls.email.cc.join(', ')}` : '')}>
                <Mail className="h-3 w-3" /> {ls.email.to} {ls.email.ok ? <Check className="h-3 w-3" /> : <X className="h-3 w-3" />}
              </span>
            )}
            {ls.whatsapp.map((w, i) => (
              <Link key={i} href={`/dashboard/whatsapp?phone=${w.phone}`} title={w.error ?? 'Open the chat'}
                className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] hover:shadow-sm ${w.ok ? 'border-emerald-200 bg-emerald-50 text-emerald-800' : 'border-rose-200 bg-rose-50 text-rose-700'}`}>
                <MessageCircle className="h-3 w-3" /> {w.who} +{w.phone} {w.ok ? <Tick status={w.waMessageId ? view.waStatus?.[w.waMessageId] : undefined} /> : <X className="h-3 w-3" />}
              </Link>
            ))}
            {ls.skipped.map((x, i) => <span key={`s${i}`} className="rounded-full border border-slate-200 bg-slate-50 px-2 py-0.5 text-[11px] text-slate-500">{x}</span>)}
          </>
        ) : (
          <>
            {view.recipients.email && <span className="inline-flex items-center gap-1 rounded-full border border-slate-200 bg-white px-2 py-0.5 text-[11px] text-slate-600"><Mail className="h-3 w-3" /> {view.recipients.email}</span>}
            {view.recipients.whatsapp.map((w, i) => (
              <span key={i} className="inline-flex items-center gap-1 rounded-full border border-slate-200 bg-white px-2 py-0.5 text-[11px] text-slate-600"><MessageCircle className="h-3 w-3" /> {w.who} +{w.phone}</span>
            ))}
            {!view.recipients.email && !view.recipients.whatsapp.length && view.state !== 'NOT_APPLICABLE' && (
              <span className="rounded-full border border-rose-200 bg-rose-50 px-2 py-0.5 text-[11px] font-semibold text-rose-700">No email or WhatsApp on the booking</span>
            )}
          </>
        )}
      </div>

      {/* Actions */}
      <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-slate-100 bg-white/60 px-4 py-2">
        {canSend && view.sealed && view.state !== 'NOT_APPLICABLE' && view.state !== 'MISSED' && (view.recipients.email || view.recipients.whatsapp.length > 0) && (
          <button type="button" onClick={() => void sendNow()} disabled={busy}
            className="inline-flex items-center gap-1.5 rounded-lg bg-gradient-to-r from-emerald-600 to-teal-600 px-3 py-1.5 text-xs font-bold text-white shadow hover:from-emerald-700 hover:to-teal-700 disabled:opacity-50">
            {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Send className="h-3.5 w-3.5" />}
            {reached ? 'Send again now' : 'Send now'}
          </button>
        )}
        {!view.sealed && view.state !== 'NOT_APPLICABLE' && view.state !== 'NO_AGENDA' && (
          <span className="text-[11px] font-semibold text-amber-700">Confirm the agenda above to release it to the guest.</span>
        )}
        <Link href="/dashboard/ai-messages" className="inline-flex items-center gap-1 text-[11px] font-semibold text-slate-500 hover:text-slate-800">
          AI Messages <ExternalLink className="h-3 w-3" />
        </Link>
        {view.events.length > 0 && (
          <button type="button" onClick={() => setOpen(v => !v)} className="ml-auto inline-flex items-center gap-1 text-[11px] text-slate-400 hover:text-slate-700">
            History ({view.events.length}) {open ? <ChevronUp className="h-3 w-3" /> : <ChevronDown className="h-3 w-3" />}
          </button>
        )}
      </div>
      {open && (
        <ul className="space-y-1 border-t border-slate-100 bg-white/70 px-4 py-2 text-[11px] text-slate-600">
          {view.events.map((e, i) => (
            <li key={i} className="flex gap-2">
              <span className={`mt-1 h-1.5 w-1.5 shrink-0 rounded-full ${e.kind === 'sent' ? 'bg-emerald-500' : e.kind === 'failed' ? 'bg-rose-500' : e.kind === 'held' ? 'bg-amber-500' : 'bg-slate-300'}`} />
              <span className="shrink-0 text-slate-400">{fmt(e.at)}</span>
              <span className="min-w-0">{e.text}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
