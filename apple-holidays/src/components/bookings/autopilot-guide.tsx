'use client'

/**
 * Guest Autopilot → About (ⓘ). "How it works" for this booking: what happens
 * after the guest's WhatsApp number is set — every automatic message and AI
 * call, its date, its guest-local time, and whether it is on / off / waiting.
 * Data: GET /api/bookings/[ref]/autopilot-guide (lib/guest-autopilot-guide.ts).
 */
import { useEffect, useState } from 'react'
import {
  Info, MessageCircle, Bot, Mail, Cog, Loader2, CheckCircle2, MinusCircle, Hourglass, Clock,
  UserPlus, Plane, MapPin, Flag, AlertTriangle, ShieldCheck,
} from 'lucide-react'
import Modal from '@/components/ui/modal'
import type { AutopilotGuide, GuideStep, GuidePhase, GuideChannel } from '@/lib/guest-autopilot-guide'

const PHASES: { id: GuidePhase; label: string; sub: string; icon: typeof UserPlus; tone: string }[] = [
  { id: 'setup', label: '1 · Number set on the booking', sub: 'What starts at once', icon: UserPlus, tone: 'text-violet-600 bg-violet-50 ring-violet-200' },
  { id: 'before', label: '2 · Before arrival', sub: 'Reconfirm and send the agenda', icon: Plane, tone: 'text-sky-600 bg-sky-50 ring-sky-200' },
  { id: 'during', label: '3 · During the trip', sub: 'Every day on tour', icon: MapPin, tone: 'text-emerald-600 bg-emerald-50 ring-emerald-200' },
  { id: 'after', label: '4 · After the trip', sub: 'Last word from the guest', icon: Flag, tone: 'text-amber-600 bg-amber-50 ring-amber-200' },
]

const CHANNEL: Record<GuideChannel, { label: string; icon: typeof Mail; cls: string }> = {
  whatsapp: { label: 'WhatsApp', icon: MessageCircle, cls: 'bg-emerald-50 text-emerald-700 ring-emerald-200' },
  call: { label: 'AI call', icon: Bot, cls: 'bg-indigo-50 text-indigo-700 ring-indigo-200' },
  email: { label: 'Email', icon: Mail, cls: 'bg-sky-50 text-sky-700 ring-sky-200' },
  system: { label: 'System', icon: Cog, cls: 'bg-slate-100 text-slate-600 ring-slate-200' },
}

const STATE = {
  on: { label: 'On', icon: CheckCircle2, cls: 'text-emerald-600' },
  waits: { label: 'Waiting', icon: Hourglass, cls: 'text-amber-600' },
  off: { label: 'Off', icon: MinusCircle, cls: 'text-slate-400' },
} as const

const fmt = (d: string | null | undefined) =>
  d ? new Date(`${d}T00:00:00Z`).toLocaleDateString('en-GB', { weekday: 'short', day: '2-digit', month: 'short', timeZone: 'UTC' }) : ''

function dateLabel(s: GuideStep, today: string): { text: string; tone: string } | null {
  if (!s.date) return null
  const text = s.dateTo && s.dateTo !== s.date ? `${fmt(s.date)} → ${fmt(s.dateTo)}` : fmt(s.date)
  const end = s.dateTo ?? s.date
  if (end < today) return { text: `${text} · passed`, tone: 'text-slate-400' }
  if (s.date <= today && today <= end) return { text: `${text} · today`, tone: 'text-emerald-700 font-semibold' }
  return { text, tone: 'text-slate-600' }
}

/** The ⓘ About button for the Autopilot header; opens the guide. */
export function AutopilotAboutButton({ bookingRef }: { bookingRef: string }) {
  const [open, setOpen] = useState(false)
  return (
    <>
      <button type="button" onClick={() => setOpen(true)}
        title="About — how Guest Autopilot works for this booking"
        aria-label="About Guest Autopilot"
        className="inline-flex h-6 w-6 items-center justify-center rounded-full border border-slate-200 bg-white text-slate-500 shadow-sm transition hover:border-sky-300 hover:text-sky-600">
        <Info className="h-3.5 w-3.5" />
      </button>
      {open && <AutopilotGuideModal bookingRef={bookingRef} onClose={() => setOpen(false)} />}
    </>
  )
}

export default function AutopilotGuideModal({ bookingRef, onClose }: { bookingRef: string; onClose: () => void }) {
  const [guide, setGuide] = useState<AutopilotGuide | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let alive = true
    fetch(`/api/bookings/${encodeURIComponent(bookingRef)}/autopilot-guide`, { cache: 'no-store' })
      .then(r => r.json())
      .then(j => { if (!alive) return; if (j.success) setGuide(j.data); else setError(j.error || 'Could not load') })
      .catch(() => alive && setError('Could not load'))
    return () => { alive = false }
  }, [bookingRef])

  return (
    <Modal open onClose={onClose} title="How Guest Autopilot works" size="2xl">
      {!guide && !error && (
        <div className="flex items-center justify-center gap-2 py-16 text-sm text-slate-500">
          <Loader2 className="h-4 w-4 animate-spin" /> Reading this booking&apos;s plan…
        </div>
      )}
      {error && <p className="py-10 text-center text-sm text-rose-600">{error}</p>}
      {guide && <GuideBody g={guide} />}
    </Modal>
  )
}

function GuideBody({ g }: { g: AutopilotGuide }) {
  const counts = { on: 0, waits: 0, off: 0 }
  for (const s of g.steps) counts[s.state]++

  return (
    <div className="space-y-4 text-sm">
      {/* Intro */}
      <div className="rounded-xl border border-slate-200 bg-gradient-to-br from-slate-50 to-white p-3">
        <p className="text-slate-700">
          Once the guest&apos;s <b>WhatsApp number</b> is saved on this booking, Autopilot runs everything below by itself.
          Times are <b>guest-local</b> ({g.timezone.replace('_', ' ')}). The dates are worked out from this booking
          {g.arrival && g.departure ? <> ({fmt(g.arrival)} → {fmt(g.departure)})</> : null}.
        </p>
        <div className="mt-2 flex flex-wrap items-center gap-2 text-[11px]">
          <Pill on={g.switches.messages} icon={MessageCircle} label="Auto messages" />
          <Pill on={g.switches.calls} icon={Bot} label="Auto AI calls" />
          <Pill on={g.emailFeature && g.switches.emails} icon={Mail} label="Guest email" />
          <span className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 font-semibold ring-1 ${g.agendaConfirmed ? 'bg-emerald-50 text-emerald-700 ring-emerald-200' : 'bg-amber-50 text-amber-700 ring-amber-200'}`}>
            <ShieldCheck className="h-3 w-3" />
            {g.agendaConfirmed ? `Agenda confirmed by ${g.agendaConfirmed.by ?? 'TE'}` : 'Agenda not confirmed yet'}
          </span>
          <span className="ml-auto text-slate-500">
            <b className="text-emerald-600">{counts.on}</b> on · <b className="text-amber-600">{counts.waits}</b> waiting · <b className="text-slate-500">{counts.off}</b> off
          </span>
        </div>
        {g.blocked && (
          <p className="mt-2 flex items-center gap-1.5 rounded-lg bg-rose-50 px-2.5 py-1.5 text-xs font-medium text-rose-700 ring-1 ring-rose-200">
            <AlertTriangle className="h-3.5 w-3.5" /> {g.blocked}
          </p>
        )}
      </div>

      {/* Timeline by phase */}
      {PHASES.map(ph => {
        const steps = g.steps.filter(s => s.phase === ph.id)
        if (!steps.length) return null
        const Icon = ph.icon
        return (
          <section key={ph.id}>
            <div className="mb-2 flex items-center gap-2">
              <span className={`flex h-7 w-7 items-center justify-center rounded-full ring-1 ${ph.tone}`}><Icon className="h-4 w-4" /></span>
              <div>
                <p className="text-[13px] font-bold text-slate-800">{ph.label}</p>
                <p className="text-[11px] text-slate-500">{ph.sub}</p>
              </div>
            </div>
            <ol className="ml-3.5 space-y-2 border-l-2 border-dashed border-slate-200 pl-5">
              {steps.map(s => <StepRow key={s.id} s={s} today={g.today} />)}
            </ol>
          </section>
        )
      })}

      {/* Rules of thumb */}
      <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 text-[12px] text-slate-600">
        <p className="mb-1 font-semibold text-slate-700">Good to know</p>
        <ul className="list-disc space-y-0.5 pl-4">
          <li><b>Auto messages</b> controls the WhatsApp messages; <b>Auto AI calls</b> controls the call permission request and every AI call. Turning either OFF needs an emailed code.</li>
          <li>The guest only gets an agenda that Travel Experience has <b>confirmed</b> (slide to confirm on the Movement Chart). Until then those steps show as <i>Waiting</i>.</li>
          <li>Extra guest numbers and the Agent / Guest / Both route on the Agent Contact card decide <i>who</i> receives each message.</li>
          <li>Cancelled and test bookings never get anything automatically. B2B flight-only bookings start with messages, AI calls and Guest email all OFF.</li>
          {g.aiPlanSource === 'default' && <li>No AI-call plan was found on the call server for this booking yet, so the default plan is shown.</li>}
        </ul>
      </div>
    </div>
  )
}

function Pill({ on, icon: Icon, label }: { on: boolean; icon: typeof Mail; label: string }) {
  return (
    <span className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 font-semibold ring-1 ${on ? 'bg-emerald-50 text-emerald-700 ring-emerald-200' : 'bg-slate-100 text-slate-500 ring-slate-200'}`}>
      <Icon className="h-3 w-3" /> {label} {on ? 'ON' : 'OFF'}
    </span>
  )
}

function StepRow({ s, today }: { s: GuideStep; today: string }) {
  const state = STATE[s.state]
  const StateIcon = state.icon
  const d = dateLabel(s, today)
  return (
    <li className={`relative rounded-xl border bg-white p-3 shadow-sm ${s.state === 'off' ? 'border-slate-200 opacity-70' : s.state === 'waits' ? 'border-amber-200' : 'border-slate-200'}`}>
      <span className={`absolute -left-[29px] top-3.5 h-3 w-3 rounded-full ring-4 ring-white ${s.state === 'on' ? 'bg-emerald-500' : s.state === 'waits' ? 'bg-amber-400' : 'bg-slate-300'}`} />
      <div className="flex flex-wrap items-center gap-2">
        <p className="font-semibold text-slate-800">{s.title}</p>
        {s.channel.map(c => {
          const C = CHANNEL[c]
          return (
            <span key={c} className={`inline-flex items-center gap-0.5 rounded-full px-1.5 py-px text-[10px] font-semibold ring-1 ${C.cls}`}>
              <C.icon className="h-2.5 w-2.5" />{C.label}
            </span>
          )
        })}
        <span className={`ml-auto inline-flex items-center gap-1 text-[11px] font-semibold ${state.cls}`}>
          <StateIcon className="h-3.5 w-3.5" /> {state.label}
        </span>
      </div>
      <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[11.5px]">
        <span className="inline-flex items-center gap-1 font-medium text-slate-700"><Clock className="h-3 w-3 text-slate-400" />{s.when}</span>
        {d && <span className={d.tone}>{d.text}</span>}
      </div>
      <p className="mt-1 text-[12px] leading-relaxed text-slate-600">{s.detail}</p>
      {s.note && s.state !== 'on' && (
        <p className={`mt-1 text-[11px] font-medium ${s.state === 'waits' ? 'text-amber-700' : 'text-slate-500'}`}>{s.note}</p>
      )}
    </li>
  )
}
