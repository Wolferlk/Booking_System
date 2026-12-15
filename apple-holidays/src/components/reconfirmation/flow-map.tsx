'use client'

/**
 * "How reconfirmation works" — the desk's flow as a live, clickable map.
 *
 *   ① Opens at D-7  →  ② AI call ×3  →  ③ Final agenda in writing  →  ④ Needs a person
 *                          ↓ answered        ↓ reached                    ↓ staff / agent
 *                       ✅ AI call        ✅ WhatsApp / email           ✅ marked by hand
 *                                    then: shows on every screen
 *
 * Every node carries today's real count (click = filter the board), every
 * green exit names the latest booking that left that way, and "Play" walks
 * a newcomer through the steps one by one. Open/closed is remembered.
 */
import { useEffect, useMemo, useState } from 'react'
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion'
import {
  AlertTriangle, ArrowDown, Bot, CalendarClock, CheckCircle2, ChevronDown, FileText, Hand, LayoutDashboard,
  Mail, MessageCircle, Pause, PhoneCall, Play, Route, Sparkles, Table2, Wrench,
} from 'lucide-react'
import { cn } from '@/lib/utils'
import {
  METHOD_META, REASON_META, callTimeText,
  type BoardFocus, type BoardRow, type BoardStage, type DoneMethod, type FallbackReason,
} from '@/lib/reconfirmation/types'
import { ago } from './ui'

const OPEN_KEY = 'reconfirm_flow_open'
const STEP_MS = 3200

const CALL_EXIT: DoneMethod[] = ['AI_CALL']
const MESSAGE_EXIT: DoneMethod[] = ['WHATSAPP', 'EMAIL', 'EMAIL_WHATSAPP', 'WHATSAPP_REPLY']
const MANUAL_EXIT: DoneMethod[] = ['MANUAL_PHONE', 'MANUAL_WHATSAPP', 'MANUAL_EMAIL', 'AGENT']

/** Why a booking went to the written agenda, in the words the desk uses. */
const REASON_SHORT: Partial<Record<FallbackReason, string>> = {
  NOT_APPROVED: 'Allow not tapped',
  NO_PHONE: 'No WhatsApp number',
  NO_ANSWER: 'No answer ×3',
  CALL_FAILED: 'Call failed',
  CALLS_OFF: 'Calls off',
  OUT_OF_TIME: 'Trip too close',
}

/** What "Play" says at each step. */
const CAPTIONS = [
  { title: 'Opens at D-{lead}', text: 'The desk opens every tour {lead} days before arrival, once TE has confirmed the agenda. Draft, cancelled, Hotel Only, Flight Only and test files are skipped.' },
  { title: 'AI reconfirmation call', text: 'The AI rings the guest at {times} (guest time). If the guest taps "Allow" on the WhatsApp call request, it rings right away. Answered → reconfirmed.' },
  { title: 'Final agenda in writing', text: 'No answer after the tries, "Allow" never tapped, or no WhatsApp number → the final agenda PDF goes by WhatsApp + email (guest first, else the agent). Reached → reconfirmed.' },
  { title: 'Needs a person', text: 'Nobody to send to, or every send failed. Add the missing number / email and it re-sends by itself, or call the guest / agent and click "Mark reconfirmed".' },
  { title: 'Shows everywhere', text: 'Once reconfirmed — by call, WhatsApp, email or by hand — the Ops Board, MC Report, daily report and booking page all show it, with how it was done.' },
]

export default function FlowMap({
  rows, byMethod, focus, lead, callTimes, attemptsToday, answeredToday, enabled,
  stageF, methodF, onStage, onMethod, onOpen,
}: {
  rows: BoardRow[]
  byMethod: Partial<Record<DoneMethod, number>>
  focus: BoardFocus
  lead: number
  callTimes: string[]
  attemptsToday: number
  answeredToday: number
  enabled: boolean
  stageF: BoardStage | null
  methodF: DoneMethod | null
  onStage: (s: BoardStage) => void
  onMethod: (m: DoneMethod) => void
  onOpen: (ref: string) => void
}) {
  const reduce = useReducedMotion()
  const [open, setOpen] = useState(true)
  const [playing, setPlaying] = useState(false)
  const [step, setStep] = useState<number | null>(null)

  useEffect(() => {
    try { if (localStorage.getItem(OPEN_KEY) === '0') setOpen(false) } catch { /* private mode */ }
  }, [])
  const toggleOpen = () => {
    setOpen(o => {
      try { localStorage.setItem(OPEN_KEY, o ? '0' : '1') } catch { /* ignore */ }
      return !o
    })
  }

  // Play: walk 0 → 4 once, then stop on the last step.
  useEffect(() => {
    if (!playing) return
    const t = setTimeout(() => {
      setStep(s => {
        const next = (s ?? -1) + 1
        if (next >= CAPTIONS.length - 1) setPlaying(false)
        return Math.min(next, CAPTIONS.length - 1)
      })
    }, step === null ? 50 : STEP_MS)
    return () => clearTimeout(t)
  }, [playing, step])
  const play = () => {
    if (playing) { setPlaying(false); return }
    if (!open) toggleOpen()
    setStep(null); setPlaying(true)
  }

  const counts = useMemo(() => {
    const c: Partial<Record<BoardStage, number>> = {}
    for (const r of rows) c[r.stage] = (c[r.stage] ?? 0) + 1
    return c
  }, [rows])

  // Why the written agenda was needed — over every booking that went that way.
  const reasons = useMemo(() => {
    const m = new Map<FallbackReason, number>()
    for (const r of rows) {
      if (!r.reason || r.reason === 'MANUAL') continue
      const wentWritten = ['FALLBACK_PENDING', 'AWAITING_REPLY', 'FAILED'].includes(r.stage)
        || (r.stage === 'DONE' && !!r.method && MESSAGE_EXIT.includes(r.method))
      if (wentWritten) m.set(r.reason, (m.get(r.reason) ?? 0) + 1)
    }
    return Array.from(m.entries()).sort((a, b) => b[1] - a[1])
  }, [rows])

  // The latest real booking through each exit (today, else yesterday).
  const latest = useMemo(() => {
    const all = [...focus.doneToday, ...focus.doneYesterday].sort((a, b) => b.at.localeCompare(a.at))
    const pick = (ms: DoneMethod[]) => all.find(d => ms.includes(d.method)) ?? null
    return { call: pick(CALL_EXIT), message: pick(MESSAGE_EXIT), manual: pick(MANUAL_EXIT) }
  }, [focus])

  const sum = (ms: DoneMethod[]) => ms.reduce((a, m) => a + (byMethod[m] ?? 0), 0)
  const times = callTimes.map(callTimeText)
  const caption = step === null ? null : CAPTIONS[step]
  const fill = (s: string) => s.replace(/\{lead\}/g, String(lead)).replace('{times}', times.join(' → '))
  const lit = (i: number) => step === i

  return (
    <section className="relative overflow-hidden rounded-2xl border border-slate-200 bg-gradient-to-br from-white via-white to-violet-50/60">
      {/* header */}
      <div className="flex flex-wrap items-center gap-2 px-4 pt-3.5 pb-2">
        <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-violet-600 text-white shadow-sm"><Route className="h-4 w-4" /></span>
        <div className="min-w-0">
          <h3 className="text-sm font-black tracking-tight text-slate-900">How reconfirmation works</h3>
          <p className="text-[11px] text-slate-500">Live counts · click a step to filter the board{!enabled && ' · Automatic is OFF, so nothing moves on its own'}</p>
        </div>
        <div className="ml-auto flex items-center gap-1.5">
          <button onClick={play}
            className={cn('inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-bold transition',
              playing ? 'bg-violet-600 text-white shadow' : 'border border-violet-200 bg-white text-violet-700 hover:bg-violet-50')}>
            {playing ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />} {playing ? 'Pause' : 'Play the flow'}
          </button>
          <button onClick={toggleOpen} aria-expanded={open} title={open ? 'Hide' : 'Show'}
            className="rounded-lg border border-slate-200 bg-white p-1.5 text-slate-500 hover:bg-slate-50">
            <ChevronDown className={cn('h-4 w-4 transition-transform', !open && '-rotate-90')} />
          </button>
        </div>
      </div>

      <AnimatePresence initial={false}>
        {open && (
          <motion.div
            initial={reduce ? false : { height: 0, opacity: 0 }} animate={{ height: 'auto', opacity: 1 }}
            exit={reduce ? undefined : { height: 0, opacity: 0 }} transition={{ duration: 0.25 }}
            className="overflow-hidden"
          >
            {/* caption while playing */}
            <AnimatePresence mode="wait">
              {caption && (
                <motion.div key={step} initial={{ opacity: 0, y: -6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: 6 }}
                  className="mx-4 mb-2 flex items-start gap-2 rounded-xl bg-slate-900 px-3 py-2 text-xs text-white shadow">
                  <Sparkles className="mt-0.5 h-3.5 w-3.5 flex-shrink-0 text-amber-300" />
                  <span><b className="text-amber-200">Step {step! + 1} · {fill(caption.title)}</b> — {fill(caption.text)}</span>
                  <span className="ml-auto flex gap-1 pt-1">
                    {CAPTIONS.map((_, i) => <span key={i} className={cn('h-1.5 w-1.5 rounded-full', i === step ? 'bg-amber-300' : i < step! ? 'bg-white/60' : 'bg-white/20')} />)}
                  </span>
                </motion.div>
              )}
            </AnimatePresence>

            {/* main track */}
            <div className="grid grid-cols-1 items-stretch gap-y-1 px-4 pb-3 lg:grid-cols-[1fr_28px_1fr_28px_1fr_28px_1fr] lg:gap-y-0">
              <Node n={1} lit={lit(0)} tone="sky" icon={CalendarClock} title={`Opens at D-${lead}`}
                count={counts.QUEUED ?? 0} countLabel="queued" active={stageF === 'QUEUED'} onCount={() => onStage('QUEUED')}
                sub={`${counts.NOT_DUE ?? 0} upcoming, not due yet`}>
                <Chip tone="emerald">✓ Agenda confirmed by TE</Chip>
                <Chip tone="slate">Skips Draft · cancelled · Hotel / Flight Only · test</Chip>
              </Node>
              <Link lit={lit(0) || lit(1)} reduce={!!reduce} />
              <Node n={2} lit={lit(1)} tone="violet" icon={PhoneCall} title={`AI call · ${callTimes.length} tries`}
                count={counts.CALLING ?? 0} countLabel="calling now" active={stageF === 'CALLING'} onCount={() => onStage('CALLING')}
                sub={`${attemptsToday} tries today · ${answeredToday} answered`} pulse={(counts.CALLING ?? 0) > 0}>
                <div className="flex flex-wrap gap-1">
                  {times.map((t, i) => <Chip key={t} tone="violet"><span className="font-mono">{i + 1}</span> {t}</Chip>)}
                </div>
                <Chip tone="slate">Guest taps “Allow” → rings right away</Chip>
              </Node>
              <Link lit={lit(1) || lit(2)} reduce={!!reduce} label="no call" />
              <Node n={3} lit={lit(2)} tone="amber" icon={FileText} title="Final agenda in writing"
                count={(counts.FALLBACK_PENDING ?? 0) + (counts.AWAITING_REPLY ?? 0)} countLabel="sending / waiting"
                active={stageF === 'FALLBACK_PENDING'} onCount={() => onStage('FALLBACK_PENDING')}
                sub="PDF with all details → guest, else the agent">
                <div className="flex gap-1">
                  <Chip tone="emerald"><MessageCircle className="h-3 w-3" /> WhatsApp</Chip>
                  <Chip tone="sky"><Mail className="h-3 w-3" /> Email</Chip>
                </div>
                {reasons.length > 0 && (
                  <div className="flex flex-wrap gap-1">
                    {reasons.slice(0, 3).map(([r, n]) => (
                      <Chip key={r} tone="amber" title={REASON_META[r]}>{REASON_SHORT[r] ?? REASON_META[r]} · <b>{n}</b></Chip>
                    ))}
                  </div>
                )}
              </Node>
              <Link lit={lit(2) || lit(3)} reduce={!!reduce} label="not reached" />
              <Node n={4} lit={lit(3)} tone="rose" icon={Wrench} title="Needs a person"
                count={counts.FAILED ?? 0} countLabel="need attention" active={stageF === 'FAILED'} onCount={() => onStage('FAILED')}
                sub={`${counts.EXPIRED ?? 0} trip started before reconfirmed`}>
                <Chip tone="slate"><AlertTriangle className="h-3 w-3" /> Add number / email → re-sends itself</Chip>
                <Chip tone="slate"><Hand className="h-3 w-3" /> Or call → “Mark reconfirmed”</Chip>
              </Node>

              {/* green exits under steps 2, 3, 4 */}
              <div className="hidden lg:block" /><div className="hidden lg:block" />
              <Exit lit={lit(1) || lit(4)} reduce={!!reduce} label="Answered"
                methods={CALL_EXIT} byMethod={byMethod} total={sum(CALL_EXIT)} latest={latest.call}
                methodF={methodF} onMethod={onMethod} onOpen={onOpen} />
              <div className="hidden lg:block" />
              <Exit lit={lit(2) || lit(4)} reduce={!!reduce} label="Reached"
                methods={MESSAGE_EXIT} byMethod={byMethod} total={sum(MESSAGE_EXIT)} latest={latest.message}
                methodF={methodF} onMethod={onMethod} onOpen={onOpen} />
              <div className="hidden lg:block" />
              <Exit lit={lit(3) || lit(4)} reduce={!!reduce} label="Done by hand"
                methods={MANUAL_EXIT} byMethod={byMethod} total={sum(MANUAL_EXIT)} latest={latest.manual}
                methodF={methodF} onMethod={onMethod} onOpen={onOpen} />
            </div>

            {/* everywhere ribbon */}
            <div className={cn('flex flex-wrap items-center gap-2 border-t px-4 py-2.5 text-xs transition-colors',
              lit(4) ? 'border-emerald-200 bg-emerald-50' : 'border-slate-100 bg-slate-50/70')}>
              <span className="inline-flex items-center gap-1.5 font-bold text-emerald-700">
                <CheckCircle2 className="h-4 w-4" /> Reconfirmed shows everywhere
              </span>
              <span className="text-slate-400">with how it was done (🤖 call · 💬 WhatsApp · ✉️ email · 📞 staff)</span>
              <span className="ml-auto flex flex-wrap gap-1.5">
                <Everywhere href="/dashboard/accounts/reports" icon={LayoutDashboard}>Ops Board</Everywhere>
                <Everywhere href="/dashboard/mc-report" icon={Table2}>MC Report</Everywhere>
                <Everywhere icon={Mail}>Daily report</Everywhere>
                <Everywhere icon={FileText}>Booking page</Everywhere>
              </span>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </section>
  )
}

// ─── pieces ──────────────────────────────────────────────────────────────────

const NODE_TONE: Record<string, { badge: string; ring: string; glow: string; count: string }> = {
  sky:    { badge: 'bg-sky-500',    ring: 'ring-sky-300',    glow: 'shadow-sky-200',    count: 'text-sky-700' },
  violet: { badge: 'bg-violet-600', ring: 'ring-violet-300', glow: 'shadow-violet-200', count: 'text-violet-700' },
  amber:  { badge: 'bg-amber-500',  ring: 'ring-amber-300',  glow: 'shadow-amber-200',  count: 'text-amber-700' },
  rose:   { badge: 'bg-rose-500',   ring: 'ring-rose-300',   glow: 'shadow-rose-200',   count: 'text-rose-700' },
}

const CHIP_TONE: Record<string, string> = {
  slate: 'border-slate-200 bg-white text-slate-600',
  emerald: 'border-emerald-200 bg-emerald-50 text-emerald-700',
  sky: 'border-sky-200 bg-sky-50 text-sky-700',
  violet: 'border-violet-200 bg-violet-50 text-violet-700',
  amber: 'border-amber-200 bg-amber-50 text-amber-800',
}

function Chip({ tone, children, title }: { tone: string; children: React.ReactNode; title?: string }) {
  return (
    <span title={title} className={cn('inline-flex w-fit items-center gap-1 rounded-md border px-1.5 py-0.5 text-[10.5px] font-semibold leading-tight', CHIP_TONE[tone])}>
      {children}
    </span>
  )
}

function Node({
  n, lit, tone, icon: Icon, title, count, countLabel, sub, active, onCount, pulse, children,
}: {
  n: number; lit: boolean; tone: keyof typeof NODE_TONE; icon: React.ComponentType<{ className?: string }>
  title: string; count: number; countLabel: string; sub: string; active: boolean; onCount: () => void
  pulse?: boolean; children: React.ReactNode
}) {
  const t = NODE_TONE[tone]
  return (
    <motion.div
      animate={{ scale: lit ? 1.025 : 1 }}
      className={cn('relative flex flex-col gap-1.5 rounded-xl border bg-white p-3 transition-shadow',
        lit ? `border-transparent ring-2 ${t.ring} shadow-lg ${t.glow}` : active ? `ring-2 ${t.ring} border-transparent` : 'border-slate-200')}
    >
      <div className="flex items-center gap-2">
        <span className={cn('flex h-6 w-6 flex-shrink-0 items-center justify-center rounded-full text-[11px] font-black text-white', t.badge)}>{n}</span>
        <Icon className="h-4 w-4 text-slate-400" />
        <span className="text-[13px] font-bold leading-tight text-slate-900">{title}</span>
      </div>
      <button onClick={onCount} title={`Show these on the board`}
        className="group flex items-baseline gap-1.5 rounded-lg px-1 text-left hover:bg-slate-50">
        <span className={cn('text-2xl font-black tabular-nums', count ? t.count : 'text-slate-300', pulse && 'animate-pulse')}>{count}</span>
        <span className="text-[11px] text-slate-500 group-hover:underline">{countLabel}</span>
      </button>
      <span className="-mt-1 px-1 text-[10.5px] text-slate-400">{sub}</span>
      <div className="flex flex-col gap-1">{children}</div>
    </motion.div>
  )
}

/** The arrow between two steps, with a dot travelling along it. */
function Link({ lit, reduce, label }: { lit: boolean; reduce: boolean; label?: string }) {
  return (
    <div className="relative flex items-center justify-center py-0.5 lg:py-0">
      {/* desktop: horizontal track */}
      <div className="relative hidden h-full w-full items-center lg:flex">
        <span className={cn('h-0.5 w-full rounded-full', lit ? 'bg-violet-400' : 'bg-slate-200')} />
        {!reduce && (
          <motion.span
            className={cn('absolute top-1/2 h-2 w-2 -translate-y-1/2 rounded-full', lit ? 'bg-violet-500 shadow shadow-violet-300' : 'bg-slate-300')}
            animate={{ left: ['0%', '85%'] }} transition={{ duration: lit ? 0.9 : 2.2, repeat: Infinity, ease: 'easeInOut' }}
          />
        )}
        {label && (
          <span className="absolute left-1/2 top-[calc(50%+8px)] -translate-x-1/2 whitespace-nowrap text-[9px] font-semibold uppercase tracking-wide text-slate-400 [writing-mode:vertical-rl] rotate-180">
            {label}
          </span>
        )}
      </div>
      {/* mobile: down arrow */}
      <span className="flex items-center gap-1 text-[10px] font-semibold uppercase tracking-wide text-slate-400 lg:hidden">
        <ArrowDown className="h-3.5 w-3.5" />{label}
      </span>
    </div>
  )
}

function Exit({
  lit, reduce, label, methods, byMethod, total, latest, methodF, onMethod, onOpen,
}: {
  lit: boolean; reduce: boolean; label: string; methods: DoneMethod[]; byMethod: Partial<Record<DoneMethod, number>>; total: number
  latest: { ref: string; guest: string; method: DoneMethod; at: string } | null
  methodF: DoneMethod | null; onMethod: (m: DoneMethod) => void; onOpen: (ref: string) => void
}) {
  const shown = methods.filter(m => (byMethod[m] ?? 0) > 0)
  return (
    <div className="flex flex-col items-stretch">
      <div className="flex justify-center py-0.5">
        <motion.span animate={reduce ? undefined : { y: lit ? [0, 3, 0] : 0 }} transition={{ duration: 0.8, repeat: lit ? Infinity : 0 }}
          className={cn('flex items-center gap-1 text-[10px] font-bold uppercase tracking-wide', lit ? 'text-emerald-600' : 'text-slate-400')}>
          <ArrowDown className="h-3.5 w-3.5" /> {label}
        </motion.span>
      </div>
      <div className={cn('rounded-xl border-2 border-dashed p-2.5 transition-colors',
        lit ? 'border-emerald-400 bg-emerald-50' : total ? 'border-emerald-200 bg-emerald-50/50' : 'border-slate-200 bg-slate-50/50')}>
        <div className="flex items-baseline gap-1.5">
          <CheckCircle2 className={cn('h-4 w-4 self-center', total ? 'text-emerald-600' : 'text-slate-300')} />
          <span className={cn('text-lg font-black tabular-nums', total ? 'text-emerald-700' : 'text-slate-300')}>{total}</span>
          <span className="text-[11px] font-semibold text-emerald-800/80">reconfirmed</span>
        </div>
        <div className="mt-1 flex flex-wrap gap-1">
          {(shown.length ? shown : methods.slice(0, 2)).map(m => (
            <button key={m} onClick={() => onMethod(m)} title={`${METHOD_META[m].label} — show on the board`}
              className={cn('inline-flex items-center gap-1 rounded-md border px-1.5 py-0.5 text-[10.5px] font-semibold transition',
                methodF === m ? 'border-emerald-500 bg-emerald-600 text-white' : 'border-emerald-200 bg-white text-emerald-800 hover:bg-emerald-100')}>
              {METHOD_META[m].emoji} {METHOD_META[m].short} <b>{byMethod[m] ?? 0}</b>
            </button>
          ))}
        </div>
        {latest && (
          <button onClick={() => onOpen(latest.ref)}
            className="mt-1.5 flex w-full items-center gap-1 truncate text-left text-[10.5px] text-slate-500 hover:text-violet-700">
            <Bot className="h-3 w-3 flex-shrink-0 text-slate-400" />
            Latest: <b className="font-mono text-slate-700">{latest.ref}</b> · {METHOD_META[latest.method].emoji} · {ago(latest.at)}
          </button>
        )}
      </div>
    </div>
  )
}

function Everywhere({ href, icon: Icon, children }: { href?: string; icon: React.ComponentType<{ className?: string }>; children: React.ReactNode }) {
  const cls = 'inline-flex items-center gap-1 rounded-full border border-emerald-200 bg-white px-2 py-0.5 font-semibold text-emerald-700'
  return href
    ? <a href={href} target="_blank" rel="noreferrer" className={cn(cls, 'hover:bg-emerald-100')}><Icon className="h-3 w-3" />{children}</a>
    : <span className={cls}><Icon className="h-3 w-3" />{children}</span>
}
