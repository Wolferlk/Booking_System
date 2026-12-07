'use client'

/**
 * Reconfirmation desk — the "make it reconfirmable" panels of the drawer.
 *
 *   ReachMeter     five checks in the header: agenda · email · WhatsApp ·
 *                  call number · call permission
 *   AttentionCard  why the booking is stuck and a one-click fix for each piece
 *   AgendaBuilder  generate the movement chart with AI, with live progress
 *   ContactBook    guest + agent email / WhatsApp / phone, edited in place,
 *                  and who the final agenda goes to (guest / agent / both)
 *   FixWalkBar     "fix them one by one" — previous / next through the queue
 *
 * Saves go through the same endpoints as the booking page (PUT /api/bookings/:ref,
 * the guest-route switch, the agenda auto-generate run), so validation, logs and
 * the AI-call number sync behave exactly as they do there.
 */
import { useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import { toast } from 'sonner'
import {
  AlertTriangle, ArrowLeft, ArrowRight, Bot, Check, CheckCircle2, ClipboardCopy, Contact, ExternalLink, FileText,
  Loader2, Mail, MessageCircle, Pencil, Phone, Plus, Send, ShieldCheck, Sparkles, UserRound, Users, Wand2, X,
} from 'lucide-react'
import { cn } from '@/lib/utils'
import { ATTENTION_META, BLOCKER_META, type BoardRow, type Blocker } from '@/lib/reconfirmation/types'
import { api, ago } from './ui'

export type FieldKey = 'contactEmail' | 'contactWhatsapp' | 'contactPhone' | 'agentEmail' | 'agentWhatsapp' | 'agentPhone'
export type FocusReq = { key: FieldKey; n: number } | null

const FIELD: Record<FieldKey, { label: string; who: 'Guest' | 'Agent'; kind: 'email' | 'whatsapp' | 'phone'; placeholder: string }> = {
  contactEmail:    { label: 'Email',    who: 'Guest', kind: 'email',    placeholder: 'guest@example.com' },
  contactWhatsapp: { label: 'WhatsApp', who: 'Guest', kind: 'whatsapp', placeholder: '+94 77 123 4567 (with country code)' },
  contactPhone:    { label: 'Phone',    who: 'Guest', kind: 'phone',    placeholder: '+94 77 123 4567' },
  agentEmail:      { label: 'Email',    who: 'Agent', kind: 'email',    placeholder: 'reservations@agent.com' },
  agentWhatsapp:   { label: 'WhatsApp', who: 'Agent', kind: 'whatsapp', placeholder: '+91 98765 43210 (with country code)' },
  agentPhone:      { label: 'Phone',    who: 'Agent', kind: 'phone',    placeholder: '+91 98765 43210' },
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
const HARD: Blocker[] = ['NO_AGENDA', 'AGENDA_NOT_CONFIRMED', 'NO_WRITTEN_CHANNEL']

function valueOf(row: BoardRow, key: FieldKey): string | null {
  const c = row.contacts
  return { contactEmail: c.guestEmail, contactWhatsapp: c.guestWhatsapp, contactPhone: c.guestPhone, agentEmail: c.agentEmail, agentWhatsapp: c.agentWhatsapp, agentPhone: c.agentPhone }[key]
}

function digits(v: string | null | undefined) { return (v ?? '').replace(/\D/g, '') }

// ─── Reach meter ─────────────────────────────────────────────────────────────

export function ReachMeter({ row }: { row: BoardRow }) {
  const checks = [
    { label: 'Agenda', ok: row.ready.agendaItems > 0, icon: FileText },
    ...(row.ready.agendaConfirmed === null ? [] : [{ label: 'TE confirmed', ok: row.ready.agendaConfirmed, icon: ShieldCheck }]),
    { label: 'Email', ok: !!row.contacts.emailTo, icon: Mail },
    { label: 'WhatsApp', ok: row.contacts.waTargets.length > 0, icon: MessageCircle },
    { label: 'Call no.', ok: !!row.ready.phone && row.ready.callsOn, icon: Phone },
    { label: 'Call allowed', ok: row.ready.approval === 'approved', icon: ShieldCheck },
  ]
  const score = checks.filter(c => c.ok).length
  return (
    <div className="mt-3 rounded-xl bg-white/5 p-2.5 ring-1 ring-white/10">
      <div className="mb-1.5 flex items-center justify-between text-[11px] font-semibold uppercase tracking-wider text-white/60">
        <span>Reach score</span>
        <span className={cn('font-mono text-xs', score >= checks.length - 1 ? 'text-emerald-300' : score >= 2 ? 'text-amber-300' : 'text-rose-300')}>{score}/{checks.length}</span>
      </div>
      <div className={cn('grid gap-1', checks.length > 5 ? 'grid-cols-6' : 'grid-cols-5')}>
        {checks.map(c => (
          <div key={c.label} title={`${c.label}: ${c.ok ? 'ready' : 'missing'}`} className="flex flex-col items-center gap-1">
            <div className={cn('h-1.5 w-full rounded-full transition-all', c.ok ? 'bg-gradient-to-r from-emerald-400 to-teal-300' : 'bg-rose-400/40')} />
            <span className={cn('flex items-center gap-1 text-[10px]', c.ok ? 'text-white/80' : 'text-rose-200')}>
              <c.icon className="h-3 w-3" />{c.label}
            </span>
          </div>
        ))}
      </div>
    </div>
  )
}

// ─── Needs attention: what is wrong + one-click fixes ───────────────────────

export function AttentionCard({ row, stage, onFocus, onGenerate, onCompose, generating }: {
  row: BoardRow
  stage: string
  onFocus: (k: FieldKey) => void
  onGenerate: () => void
  onCompose: () => void
  generating: boolean
}) {
  if (['DONE', 'OUT_OF_SCOPE', 'EXCLUDED', 'EXPIRED'].includes(stage)) return null
  const hard = row.blockers.filter(b => HARD.includes(b))
  const failed = stage === 'FAILED'
  const att = row.attention
  const sendReady = !hard.length && (stage === 'FAILED' || stage === 'FALLBACK_PENDING') && att?.code !== 'NOT_REACHED'

  if (sendReady) {
    return (
      <div className="relative overflow-hidden rounded-2xl border border-emerald-200 bg-gradient-to-br from-emerald-50 via-white to-teal-50 p-4 shadow-sm">
        <div className="pointer-events-none absolute -right-10 -top-10 h-32 w-32 rounded-full bg-emerald-300/30 blur-2xl" />
        <div className="relative flex items-center gap-3">
          <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-emerald-500 text-white shadow-lg shadow-emerald-500/30"><CheckCircle2 className="h-6 w-6" /></span>
          <div className="min-w-0 flex-1">
            <p className="font-bold text-emerald-900">Everything is in place</p>
            <p className="text-xs text-emerald-800/80">
              The final agenda can go to {[row.contacts.emailTo && `✉ ${row.contacts.emailTo}`, ...row.contacts.waTargets.map(t => `💬 ${t.who} +${digits(t.phone)}`)].filter(Boolean).join(' · ')}
            </p>
          </div>
          <button onClick={onCompose} className="inline-flex shrink-0 items-center gap-1.5 rounded-xl bg-emerald-600 px-3 py-2 text-sm font-bold text-white shadow hover:bg-emerald-700">
            <Send className="h-4 w-4" /> Send now
          </button>
        </div>
      </div>
    )
  }
  if (!hard.length && !row.blockers.includes('NO_CALL_NUMBER') && !failed) return null

  const items: { key: Blocker; ok: boolean; actions: React.ReactNode }[] = [
    {
      key: 'NO_AGENDA', ok: !row.blockers.includes('NO_AGENDA'),
      actions: (
        <>
          <FixBtn tone="violet" plus={false} icon={generating ? Loader2 : Wand2} spin={generating} onClick={onGenerate} disabled={generating}>{generating ? 'Generating…' : 'Generate with AI'}</FixBtn>
          <Link href={`/dashboard/bookings/${encodeURIComponent(row.ref)}/agenda`} className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2 py-1 text-[11px] font-semibold text-slate-600 hover:bg-slate-50">Build by hand <ExternalLink className="h-3 w-3" /></Link>
        </>
      ),
    },
    ...(row.ready.agendaConfirmed === null ? [] : [{
      key: 'AGENDA_NOT_CONFIRMED' as Blocker, ok: !row.blockers.includes('AGENDA_NOT_CONFIRMED') && row.ready.agendaItems > 0,
      actions: (
        <Link href={`/dashboard/bookings/${encodeURIComponent(row.ref)}/agenda`} className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-2 py-1 text-[11px] font-semibold text-white hover:bg-emerald-700">
          <ShieldCheck className="h-3 w-3" /> Open agenda to confirm <ExternalLink className="h-3 w-3" />
        </Link>
      ),
    }]),
    {
      key: 'NO_WRITTEN_CHANNEL', ok: !row.blockers.includes('NO_WRITTEN_CHANNEL'),
      actions: (
        <>
          {row.contacts.route.messages !== 'agent' && <FixBtn tone="sky" icon={Mail} onClick={() => onFocus('contactEmail')}>Guest email</FixBtn>}
          {row.contacts.route.messages !== 'agent' && <FixBtn tone="emerald" icon={MessageCircle} onClick={() => onFocus('contactWhatsapp')}>Guest WhatsApp</FixBtn>}
          {row.contacts.route.messages !== 'guest' && <FixBtn tone="amber" icon={Mail} onClick={() => onFocus('agentEmail')}>Agent email</FixBtn>}
          {row.contacts.route.messages !== 'guest' && <FixBtn tone="amber" icon={MessageCircle} onClick={() => onFocus('agentWhatsapp')}>Agent WhatsApp</FixBtn>}
          {row.contacts.route.messages === 'guest' && <FixBtn tone="amber" icon={Mail} onClick={() => onFocus('agentEmail')}>Agent email</FixBtn>}
        </>
      ),
    },
    {
      key: 'NO_CALL_NUMBER', ok: !row.blockers.includes('NO_CALL_NUMBER'),
      actions: <FixBtn tone="violet" icon={Phone} onClick={() => onFocus(row.contacts.route.calls === 'agent' ? 'agentWhatsapp' : 'contactWhatsapp')}>{row.contacts.route.calls === 'agent' ? 'Agent WhatsApp' : 'Guest WhatsApp'}</FixBtn>,
    },
  ]
  const done = items.filter(i => i.ok).length

  return (
    <div className={cn('relative overflow-hidden rounded-2xl border p-4 shadow-sm',
      failed ? 'border-rose-200 bg-gradient-to-br from-rose-50 via-white to-orange-50' : 'border-amber-200 bg-gradient-to-br from-amber-50 via-white to-yellow-50')}>
      <div className={cn('pointer-events-none absolute -right-12 -top-12 h-36 w-36 rounded-full blur-2xl', failed ? 'bg-rose-300/30' : 'bg-amber-300/30')} />
      <div className="relative flex items-start gap-3">
        <span className={cn('flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl text-white shadow-lg',
          failed ? 'bg-gradient-to-br from-rose-500 to-orange-500 shadow-rose-500/30' : 'bg-gradient-to-br from-amber-400 to-orange-400 shadow-amber-500/30')}>
          <AlertTriangle className="h-6 w-6" />
        </span>
        <div className="min-w-0 flex-1">
          <p className={cn('font-extrabold', failed ? 'text-rose-900' : 'text-amber-900')}>
            {failed ? `Needs attention${att ? ` — ${ATTENTION_META[att.code].label}` : ''}` : 'Fix this before the final agenda is due'}
          </p>
          <p className="mt-0.5 text-xs text-slate-600">
            {att?.text || (failed
              ? 'The desk will not count a copy that only reaches our own inbox. Add a real guest / agent contact and it moves on by itself.'
              : 'These are missing. Add them now so the AI calls and the final agenda can go out without help.')}
          </p>
        </div>
        <div className="shrink-0 text-right">
          <p className="font-mono text-lg font-black text-slate-800">{done}/{items.length}</p>
          <p className="text-[10px] uppercase tracking-wider text-slate-400">fixed</p>
        </div>
      </div>
      <ul className="relative mt-3 space-y-2">
        {items.map(i => (
          <li key={i.key} className={cn('rounded-xl border px-3 py-2 transition', i.ok ? 'border-emerald-200 bg-emerald-50/70' : 'border-slate-200 bg-white')}>
            <div className="flex flex-wrap items-center gap-2">
              <span className={cn('flex h-5 w-5 items-center justify-center rounded-full', i.ok ? 'bg-emerald-500 text-white' : BLOCKER_META[i.key].severity === 'hard' ? 'bg-rose-500 text-white' : 'bg-amber-400 text-white')}>
                {i.ok ? <Check className="h-3 w-3" /> : <X className="h-3 w-3" />}
              </span>
              <span className={cn('text-sm font-semibold', i.ok ? 'text-emerald-800 line-through decoration-emerald-400/60' : 'text-slate-800')}>{BLOCKER_META[i.key].label}</span>
              {BLOCKER_META[i.key].severity === 'soft' && !i.ok && <span className="rounded bg-amber-100 px-1.5 text-[10px] font-bold text-amber-700">calls only</span>}
            </div>
            {!i.ok && (
              <div className="mt-1.5 flex flex-wrap items-center gap-1.5 pl-7">
                <span className="mr-1 text-[11px] text-slate-500">{BLOCKER_META[i.key].hint} →</span>
                {i.actions}
              </div>
            )}
          </li>
        ))}
      </ul>
      {att?.code === 'NOT_REACHED' && (
        <p className="relative mt-2 rounded-lg bg-white/70 p-2 text-xs text-rose-700">Every send failed. Check the numbers / addresses below, then use <b>Send final agenda</b> again — or ring them and use <b>Mark reconfirmed</b>.</p>
      )}
    </div>
  )
}

function FixBtn({ tone, icon: Icon, onClick, children, disabled, spin, plus = true }: { tone: 'violet' | 'sky' | 'emerald' | 'amber'; icon: React.ComponentType<{ className?: string }>; onClick: () => void; children: React.ReactNode; disabled?: boolean; spin?: boolean; plus?: boolean }) {
  const cls = {
    violet: 'bg-violet-600 hover:bg-violet-700 text-white',
    sky: 'bg-sky-600 hover:bg-sky-700 text-white',
    emerald: 'bg-emerald-600 hover:bg-emerald-700 text-white',
    amber: 'bg-amber-500 hover:bg-amber-600 text-white',
  }[tone]
  return (
    <button disabled={disabled} onClick={onClick} className={cn('inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-bold shadow-sm disabled:opacity-60', cls)}>
      {plus ? <Plus className="h-3 w-3" /> : <Icon className={cn('h-3 w-3', spin && 'animate-spin')} />}
      {plus && <Icon className="-ml-0.5 h-3 w-3" />}
      {children}
    </button>
  )
}

// ─── AI agenda builder ───────────────────────────────────────────────────────

const GEN_STEPS = [
  { at: 0, text: 'Reading the booking, flights and hotels' },
  { at: 8, text: 'Planning each day of the tour' },
  { at: 20, text: 'Writing pick-ups, timings and service details' },
  { at: 40, text: 'Saving the movement chart' },
]

export type GenState = 'idle' | 'running' | 'done' | 'failed'

/**
 * Runs the agenda auto-generate for this booking (it only ever fills an EMPTY
 * chart) and follows it to the end. Owned by the drawer so the Attention card
 * and the Agenda card share one run.
 */
export function useAgendaBuilder(row: BoardRow, onBuilt: (items: number) => void) {
  const [state, setState] = useState<GenState>(row.agendaGen?.state === 'running' ? 'running' : 'idle')
  const [error, setError] = useState<string | null>(row.agendaGen?.state === 'failed' ? row.agendaGen.error : null)
  const [startedAt, setStartedAt] = useState<number | null>(row.agendaGen?.state === 'running' ? Date.now() : null)
  const alive = useRef(true)
  const onBuiltRef = useRef(onBuilt)
  onBuiltRef.current = onBuilt
  useEffect(() => () => { alive.current = false }, [])

  const url = `/api/bookings/${encodeURIComponent(row.ref)}/agenda/auto-generate`

  const follow = async () => {
    const until = Date.now() + 5 * 60_000
    while (alive.current && Date.now() < until) {
      await new Promise(r => setTimeout(r, 3500))
      try {
        const { data } = await api<{ status: { state: string; error?: string | null } | null; chartItems: number }>(url)
        if (data.chartItems > 0) return finish('done', data.chartItems)
        if (data.status && data.status.state !== 'running') {
          return finish(data.status.state === 'failed' ? 'failed' : 'done', data.chartItems, data.status.error ?? null)
        }
      } catch { /* keep polling */ }
    }
    if (alive.current) finish('failed', 0, 'Still running after 5 minutes — check the agenda page')
  }

  const finish = (s: 'done' | 'failed', items: number, err: string | null = null) => {
    if (!alive.current) return
    if (s === 'done' && items > 0) {
      setState('done'); setError(null)
      toast.success(`Agenda generated — ${items} items`)
      onBuiltRef.current(items)
    } else {
      setState('failed'); setError(err || 'The AI could not build the chart')
      toast.error(err || 'Agenda generation failed')
    }
  }

  const start = async () => {
    setState('running'); setError(null); setStartedAt(Date.now())
    try {
      const { data } = await api<{ status: { state: string; items?: number; error?: string | null } }>(url, 'POST')
      const st = data.status
      if (st.state === 'running') return follow()
      if (st.state === 'done' || st.state === 'exists') return finish('done', st.items ?? 1)
      finish('failed', 0, st.error ?? `Not built (${st.state})`)
    } catch (e) {
      // Long builds can outlive the request — follow the run instead of failing.
      if (alive.current) void follow()
      else setError(e instanceof Error ? e.message : 'Failed')
    }
  }

  // Already running when the drawer opened (sweep / another user) → follow it.
  useEffect(() => {
    if (row.agendaGen?.state === 'running') void follow()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  return { state, error, startedAt, start }
}

export function AgendaBuilder({ row, gen }: { row: BoardRow; gen: ReturnType<typeof useAgendaBuilder> }) {
  const [now, setNow] = useState(Date.now())
  useEffect(() => {
    if (gen.state !== 'running') return
    const t = setInterval(() => setNow(Date.now()), 500)
    return () => clearInterval(t)
  }, [gen.state])

  const items = row.ready.agendaItems
  if (items > 0) {
    return (
      <section className="flex items-center gap-3 rounded-xl border border-slate-200 bg-white p-3">
        <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-gradient-to-br from-indigo-500 to-violet-500 text-white shadow"><FileText className="h-5 w-5" /></span>
        <div className="min-w-0 flex-1">
          <p className="text-sm font-bold text-slate-800">Final agenda ready · {items} items</p>
          <p className="text-xs text-slate-500">The PDF with all details is attached to the email and the WhatsApp.</p>
        </div>
        <a href={`/api/reconfirmation/${encodeURIComponent(row.ref)}/preview?pdf=1`} target="_blank" rel="noreferrer" className="rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-semibold text-slate-600 hover:bg-slate-50">PDF</a>
        <Link href={`/dashboard/bookings/${encodeURIComponent(row.ref)}/agenda`} className="rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-semibold text-slate-600 hover:bg-slate-50">Chart</Link>
      </section>
    )
  }

  const elapsed = gen.startedAt ? Math.max(0, (now - gen.startedAt) / 1000) : 0
  const step = [...GEN_STEPS].reverse().find(s => elapsed >= s.at) ?? GEN_STEPS[0]
  const pct = gen.state === 'done' ? 100 : Math.min(95, Math.round((1 - Math.exp(-elapsed / 30)) * 100))

  return (
    <section className="relative overflow-hidden rounded-2xl border border-violet-200 bg-gradient-to-br from-violet-600 via-indigo-600 to-fuchsia-600 p-4 text-white shadow-lg">
      <div className="pointer-events-none absolute -left-10 -top-10 h-32 w-32 rounded-full bg-white/20 blur-2xl" />
      <div className="pointer-events-none absolute -bottom-12 right-0 h-36 w-36 rounded-full bg-fuchsia-300/30 blur-2xl" />
      <div className="relative flex items-start gap-3">
        <span className={cn('flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-white/15 ring-1 ring-white/30', gen.state === 'running' && 'animate-pulse')}>
          <Sparkles className="h-6 w-6" />
        </span>
        <div className="min-w-0 flex-1">
          <p className="font-extrabold">{gen.state === 'running' ? 'Building the agenda with AI…' : 'No agenda yet'}</p>
          <p className="text-xs text-white/80">
            {gen.state === 'running'
              ? step.text
              : 'The final agenda PDF needs a movement chart. Let the AI build it from the booking (about a minute) — it only fills an empty chart, never overwrites one.'}
          </p>
        </div>
        {gen.state !== 'running' && (
          <button onClick={() => void gen.start()} className="inline-flex shrink-0 items-center gap-1.5 rounded-xl bg-white px-3 py-2 text-sm font-bold text-violet-700 shadow hover:bg-violet-50">
            <Wand2 className="h-4 w-4" /> {gen.state === 'failed' ? 'Try again' : 'Generate'}
          </button>
        )}
      </div>
      {gen.state === 'running' && (
        <div className="relative mt-3">
          <div className="h-2 overflow-hidden rounded-full bg-white/20">
            <div className="h-full rounded-full bg-gradient-to-r from-cyan-300 via-white to-emerald-300 transition-all duration-500" style={{ width: `${pct}%` }} />
          </div>
          <div className="mt-2 grid grid-cols-4 gap-1">
            {GEN_STEPS.map(s => (
              <span key={s.at} className={cn('truncate text-[10px]', elapsed >= s.at ? 'text-white' : 'text-white/40')} title={s.text}>
                {elapsed >= s.at ? '●' : '○'} {s.text.split(' ').slice(0, 3).join(' ')}
              </span>
            ))}
          </div>
          <p className="mt-1 text-right font-mono text-[10px] text-white/60">{Math.round(elapsed)}s</p>
        </div>
      )}
      {gen.state === 'failed' && gen.error && <p className="relative mt-2 rounded-lg bg-black/20 p-2 text-xs text-rose-100">{gen.error}</p>}
      {row.agendaGen && gen.state === 'idle' && (
        <p className="relative mt-2 text-[11px] text-white/60">Last AI run: {row.agendaGen.state}{row.agendaGen.at ? ` · ${ago(row.agendaGen.at)}` : ''}{row.agendaGen.error ? ` · ${row.agendaGen.error}` : ''}</p>
      )}
    </section>
  )
}

// ─── Contact book ────────────────────────────────────────────────────────────

export function ContactBook({ row, focus, onSaved }: { row: BoardRow; focus: FocusReq; onSaved: (text: string) => void }) {
  const [routeBusy, setRouteBusy] = useState(false)
  const c = row.contacts
  const needs = row.blockers.includes('NO_WRITTEN_CHANNEL')
  const needsCall = row.blockers.includes('NO_CALL_NUMBER')

  const highlight = (k: FieldKey): boolean => {
    if (valueOf(row, k)) return false
    if (needs) {
      if (k.startsWith('contact') && c.route.messages !== 'agent' && k !== 'contactPhone') return true
      if (k.startsWith('agent') && c.route.messages !== 'guest' && k !== 'agentPhone') return true
      if (k === 'agentEmail') return true
    }
    if (needsCall) return k === (c.route.calls === 'agent' ? 'agentWhatsapp' : 'contactWhatsapp')
    return false
  }

  const setRoute = async (messages: 'guest' | 'agent' | 'both') => {
    if (messages === c.route.messages) return
    setRouteBusy(true)
    try {
      await api(`/api/bookings/${encodeURIComponent(row.ref)}/guest-route`, 'PUT', { messages })
      toast.success(`Messages now go to ${messages === 'both' ? 'guest + agent' : messages}`)
      onSaved(`Messages route set to ${messages === 'both' ? 'guest + agent' : messages}`)
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Could not change the route')
    } finally { setRouteBusy(false) }
  }

  return (
    <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white">
      <div className="flex items-center justify-between border-b border-slate-100 bg-gradient-to-r from-slate-50 to-white px-4 py-3">
        <h3 className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-slate-500"><Contact className="h-4 w-4 text-violet-500" /> Contact book</h3>
        <div className="flex items-center gap-1.5 text-[11px] text-slate-500">
          <span className="hidden sm:inline">Final agenda to</span>
          <div className="inline-flex rounded-lg bg-slate-100 p-0.5">
            {(['guest', 'both', 'agent'] as const).map(m => (
              <button key={m} disabled={routeBusy} onClick={() => void setRoute(m)}
                className={cn('rounded-md px-2 py-0.5 text-[11px] font-semibold capitalize', c.route.messages === m ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-500 hover:text-slate-700')}>
                {m === 'both' ? 'Both' : m}
              </button>
            ))}
          </div>
          {routeBusy && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
        </div>
      </div>

      <div className="grid grid-cols-1 divide-y divide-slate-100 md:grid-cols-2 md:divide-x md:divide-y-0">
        <div className="space-y-1.5 p-3">
          <p className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-sky-600"><UserRound className="h-3.5 w-3.5" /> Guest · {row.guest}</p>
          {(['contactEmail', 'contactWhatsapp', 'contactPhone'] as FieldKey[]).map(k => (
            <ContactField key={k} row={row} k={k} hot={highlight(k)} focus={focus} onSaved={onSaved} />
          ))}
        </div>
        <div className="space-y-1.5 p-3">
          <p className="flex items-center gap-1.5 truncate text-[11px] font-bold uppercase tracking-wider text-amber-600"><Users className="h-3.5 w-3.5" /> Agent · {c.agentName || '—'}</p>
          {(['agentEmail', 'agentWhatsapp', 'agentPhone'] as FieldKey[]).map(k => (
            <ContactField key={k} row={row} k={k} hot={highlight(k)} focus={focus} onSaved={onSaved} />
          ))}
          {c.directoryEmail && (
            <p className="flex items-center gap-1.5 rounded-lg bg-amber-50 px-2 py-1 text-[11px] text-amber-800" title="From Reconfirmation → the Mail Box agent directory. Used when the booking has no agent email.">
              <Mail className="h-3 w-3" /> Directory: <span className="truncate font-semibold">{c.directoryEmail}</span>
            </p>
          )}
        </div>
      </div>

      {/* where it goes right now */}
      <div className={cn('flex flex-wrap items-center gap-1.5 border-t px-4 py-2.5 text-xs', needs ? 'border-rose-100 bg-rose-50' : 'border-emerald-100 bg-emerald-50/60')}>
        <span className={cn('font-bold', needs ? 'text-rose-700' : 'text-emerald-700')}>{needs ? '✗ The final agenda has nowhere to go' : '✓ The final agenda goes to'}</span>
        {c.emailTo && <Chip icon={Mail} text={`${c.emailTo}`} sub={c.emailSource ?? ''} />}
        {c.waTargets.map(t => <Chip key={t.phone} icon={MessageCircle} text={`+${digits(t.phone)}`} sub={t.who} />)}
        {needs && <span className="text-rose-600">— add a guest / agent email or a WhatsApp number above. Our own inbox does not count.</span>}
      </div>
      <p className="border-t border-slate-100 px-4 py-1.5 text-[10px] text-slate-400">
        Saved on the booking, the same as the booking page. A new guest WhatsApp also moves AI calls to it and sends the guest the call-permission request.
      </p>
    </section>
  )
}

function Chip({ icon: Icon, text, sub }: { icon: React.ComponentType<{ className?: string }>; text: string; sub: string }) {
  return (
    <span className="inline-flex items-center gap-1 rounded-full border border-emerald-200 bg-white px-2 py-0.5 font-semibold text-emerald-800">
      <Icon className="h-3 w-3" /> {text}{sub && <span className="font-normal text-emerald-600/70">· {sub}</span>}
    </span>
  )
}

function ContactField({ row, k, hot, focus, onSaved }: { row: BoardRow; k: FieldKey; hot: boolean; focus: FocusReq; onSaved: (text: string) => void }) {
  const f = FIELD[k]
  const value = valueOf(row, k)
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState(value ?? '')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const boxRef = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (focus?.key !== k) return
    setEditing(true); setDraft(value ?? ''); setErr(null)
    boxRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' })
    setTimeout(() => inputRef.current?.focus(), 250)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focus?.n])

  const Icon = f.kind === 'email' ? Mail : f.kind === 'whatsapp' ? MessageCircle : Phone

  const validate = (v: string): string | null => {
    if (!v) return null
    if (f.kind === 'email') return EMAIL_RE.test(v) ? null : 'Not a valid email address'
    if (digits(v).length < 8) return 'Too short — include the country code, e.g. +94 77 123 4567'
    return null
  }

  const save = async () => {
    const v = draft.trim()
    const bad = validate(v)
    if (bad) { setErr(bad); return }
    if (v === (value ?? '')) { setEditing(false); return }
    setBusy(true); setErr(null)
    try {
      const { data } = await api<{ aiCallsSync?: { result?: string } | null; guestEngage?: { status?: string } | null }>(
        `/api/bookings/${encodeURIComponent(row.ref)}`, 'PUT', { [k]: v || null })
      const extras = [
        data?.aiCallsSync?.result === 'updated' ? 'AI calls moved to it' : null,
        data?.guestEngage?.status && data.guestEngage.status !== 'skipped' ? `call permission: ${data.guestEngage.status}` : null,
      ].filter(Boolean)
      toast.success(`${f.who} ${f.label.toLowerCase()} ${value ? 'updated' : 'added'}${extras.length ? ` — ${extras.join(', ')}` : ''}`)
      setEditing(false)
      onSaved(`${f.who} ${f.label.toLowerCase()} ${v ? (value ? `changed to ${v}` : `added: ${v}`) : 'removed'}`)
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Could not save')
    } finally { setBusy(false) }
  }

  const copy = () => { if (value) void navigator.clipboard?.writeText(value).then(() => toast.success('Copied')) }
  const openHref = value ? (f.kind === 'email' ? `mailto:${value}` : f.kind === 'whatsapp' ? `https://wa.me/${digits(value)}` : `tel:+${digits(value)}`) : null

  return (
    <div ref={boxRef} className={cn('rounded-xl border px-2.5 py-1.5 transition',
      editing ? 'border-violet-300 bg-violet-50/60 ring-2 ring-violet-200' : hot ? 'border-rose-300 bg-rose-50/60 ring-2 ring-rose-200/70' : value ? 'border-slate-100 bg-slate-50/60' : 'border-dashed border-slate-200')}>
      {!editing ? (
        <div className="flex items-center gap-2">
          <span className={cn('flex h-6 w-6 shrink-0 items-center justify-center rounded-lg', value ? 'bg-white text-slate-600 shadow-sm' : hot ? 'bg-rose-100 text-rose-600' : 'bg-slate-100 text-slate-400')}>
            <Icon className="h-3.5 w-3.5" />
          </span>
          <div className="min-w-0 flex-1">
            <p className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">{f.label}{hot && <span className="ml-1 text-rose-500">· needed</span>}</p>
            {value ? <p className="truncate text-sm font-medium text-slate-800" title={value}>{value}</p> : <p className="text-sm italic text-slate-400">Not on file</p>}
          </div>
          {value ? (
            <span className="flex shrink-0 items-center gap-0.5">
              <IconLink title="Copy" onClick={copy} icon={ClipboardCopy} />
              {openHref && <a href={openHref} target="_blank" rel="noreferrer" title="Open" className="rounded-md p-1 text-slate-400 hover:bg-white hover:text-slate-700"><ExternalLink className="h-3.5 w-3.5" /></a>}
              <IconLink title="Edit" onClick={() => { setEditing(true); setDraft(value); setErr(null) }} icon={Pencil} />
            </span>
          ) : (
            <button onClick={() => { setEditing(true); setDraft(''); setErr(null) }}
              className={cn('inline-flex shrink-0 items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-bold', hot ? 'bg-rose-600 text-white shadow hover:bg-rose-700' : 'bg-slate-900 text-white hover:bg-slate-700')}>
              <Plus className="h-3 w-3" /> Add
            </button>
          )}
        </div>
      ) : (
        <div>
          <p className="mb-1 text-[10px] font-semibold uppercase tracking-wide text-violet-600">{f.who} {f.label}</p>
          <div className="flex items-center gap-1.5">
            <input ref={inputRef} value={draft} onChange={e => { setDraft(e.target.value); setErr(null) }} placeholder={f.placeholder}
              type={f.kind === 'email' ? 'email' : 'tel'} inputMode={f.kind === 'email' ? 'email' : 'tel'}
              onKeyDown={e => { if (e.key === 'Enter') void save(); if (e.key === 'Escape') { e.stopPropagation(); setEditing(false) } }}
              className="min-w-0 flex-1 rounded-lg border border-slate-200 bg-white px-2 py-1 text-sm outline-none focus:border-violet-400" />
            <button disabled={busy} onClick={() => void save()} className="inline-flex items-center gap-1 rounded-lg bg-violet-600 px-2.5 py-1 text-xs font-bold text-white hover:bg-violet-700 disabled:opacity-50">
              {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Check className="h-3.5 w-3.5" />} Save
            </button>
            <button onClick={() => setEditing(false)} className="rounded-lg p-1 text-slate-400 hover:bg-white"><X className="h-4 w-4" /></button>
          </div>
          {err ? <p className="mt-1 text-[11px] text-rose-600">{err}</p>
            : f.kind !== 'email' && <p className="mt-1 text-[10px] text-slate-400">With the country code. WhatsApp is saved as digits only.</p>}
        </div>
      )}
    </div>
  )
}

function IconLink({ title, onClick, icon: Icon }: { title: string; onClick: () => void; icon: React.ComponentType<{ className?: string }> }) {
  return (
    <button title={title} onClick={onClick} className="rounded-md p-1 text-slate-400 hover:bg-white hover:text-slate-700">
      <Icon className="h-3.5 w-3.5" />
    </button>
  )
}

// ─── Fix walk ────────────────────────────────────────────────────────────────

export function FixWalkBar({ index, total, fixed, onPrev, onNext, onExit }: {
  index: number; total: number; fixed: number; onPrev: () => void; onNext: () => void; onExit: () => void
}) {
  const pct = total ? Math.round((fixed / total) * 100) : 0
  return (
    <div className="border-t border-violet-200 bg-gradient-to-r from-violet-600 to-fuchsia-600 px-4 py-2.5 text-white">
      <div className="flex items-center gap-3">
        <Bot className="h-5 w-5 shrink-0" />
        <div className="min-w-0 flex-1">
          <p className="text-sm font-bold">Fix-it walk · {index + 1} of {total}</p>
          <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-white/25">
            <div className="h-full rounded-full bg-white transition-all" style={{ width: `${pct}%` }} />
          </div>
          <p className="mt-0.5 text-[10px] text-white/70">{fixed} fixed so far</p>
        </div>
        <button onClick={onPrev} disabled={index === 0} className="rounded-lg bg-white/15 p-1.5 hover:bg-white/25 disabled:opacity-30"><ArrowLeft className="h-4 w-4" /></button>
        <button onClick={onNext} className="inline-flex items-center gap-1 rounded-lg bg-white px-3 py-1.5 text-sm font-bold text-violet-700 hover:bg-violet-50">
          {index + 1 >= total ? 'Finish' : 'Next'} <ArrowRight className="h-4 w-4" />
        </button>
        <button onClick={onExit} title="Stop the walk" className="rounded-lg p-1.5 text-white/70 hover:bg-white/15"><X className="h-4 w-4" /></button>
      </div>
    </div>
  )
}
