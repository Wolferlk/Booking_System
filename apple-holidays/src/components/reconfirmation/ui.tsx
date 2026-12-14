'use client'

/** Small shared pieces for the Reconfirmation desk. */
import { Bot, Mail, MessageCircle, Phone, CheckCircle2, Handshake, Send } from 'lucide-react'
import { cn } from '@/lib/utils'
import {
  ATTEMPT_META, METHOD_META, STAGE_META,
  type BoardStage, type CaseAttempt, type DoneMethod,
} from '@/lib/reconfirmation/types'

/** Literal class strings per tone, so Tailwind keeps them. */
export const TONE: Record<string, { chip: string; dot: string; bar: string; soft: string; text: string; ring: string }> = {
  slate:   { chip: 'bg-slate-50 text-slate-600 border-slate-200',       dot: 'bg-slate-400',   bar: 'bg-slate-300',   soft: 'bg-slate-50',   text: 'text-slate-600',   ring: 'ring-slate-300' },
  sky:     { chip: 'bg-sky-50 text-sky-700 border-sky-200',             dot: 'bg-sky-500',     bar: 'bg-sky-400',     soft: 'bg-sky-50',     text: 'text-sky-700',     ring: 'ring-sky-300' },
  violet:  { chip: 'bg-violet-50 text-violet-700 border-violet-200',    dot: 'bg-violet-500',  bar: 'bg-violet-500',  soft: 'bg-violet-50',  text: 'text-violet-700',  ring: 'ring-violet-300' },
  amber:   { chip: 'bg-amber-50 text-amber-800 border-amber-200',       dot: 'bg-amber-500',   bar: 'bg-amber-400',   soft: 'bg-amber-50',   text: 'text-amber-700',   ring: 'ring-amber-300' },
  emerald: { chip: 'bg-emerald-50 text-emerald-700 border-emerald-200', dot: 'bg-emerald-500', bar: 'bg-emerald-500', soft: 'bg-emerald-50', text: 'text-emerald-700', ring: 'ring-emerald-300' },
  rose:    { chip: 'bg-rose-50 text-rose-700 border-rose-200',          dot: 'bg-rose-500',    bar: 'bg-rose-500',    soft: 'bg-rose-50',    text: 'text-rose-700',    ring: 'ring-rose-300' },
  zinc:    { chip: 'bg-zinc-100 text-zinc-600 border-zinc-200',         dot: 'bg-zinc-400',    bar: 'bg-zinc-300',    soft: 'bg-zinc-50',    text: 'text-zinc-600',    ring: 'ring-zinc-300' },
  teal:    { chip: 'bg-teal-50 text-teal-700 border-teal-200',          dot: 'bg-teal-500',    bar: 'bg-teal-500',    soft: 'bg-teal-50',    text: 'text-teal-700',    ring: 'ring-teal-300' },
  indigo:  { chip: 'bg-indigo-50 text-indigo-700 border-indigo-200',    dot: 'bg-indigo-500',  bar: 'bg-indigo-500',  soft: 'bg-indigo-50',  text: 'text-indigo-700',  ring: 'ring-indigo-300' },
}

export const stageTone = (s: BoardStage) => TONE[STAGE_META[s].tone] ?? TONE.slate
export const methodTone = (m: DoneMethod) => TONE[METHOD_META[m].tone] ?? TONE.slate

export const METHOD_ICON: Record<DoneMethod, React.ComponentType<{ className?: string }>> = {
  AI_CALL: Bot, EMAIL: Mail, WHATSAPP: MessageCircle, EMAIL_WHATSAPP: Send,
  MANUAL_PHONE: Phone, MANUAL_EMAIL: Mail, MANUAL_WHATSAPP: CheckCircle2, AGENT: Handshake, WHATSAPP_REPLY: CheckCircle2,
}

export function Pill({ className, children, title }: { className?: string; children: React.ReactNode; title?: string }) {
  return (
    <span title={title} className={cn('inline-flex items-center gap-1 whitespace-nowrap rounded-full border px-2 py-0.5 text-[11px] font-semibold', className)}>
      {children}
    </span>
  )
}

export function StagePill({ stage }: { stage: BoardStage }) {
  const t = stageTone(stage)
  return (
    <Pill className={t.chip} title={STAGE_META[stage].hint}>
      <span className={cn('h-1.5 w-1.5 rounded-full', t.dot, stage === 'CALLING' && 'animate-pulse')} />
      {STAGE_META[stage].label}
    </Pill>
  )
}

export function MethodPill({ method, compact = false }: { method: DoneMethod; compact?: boolean }) {
  const Icon = METHOD_ICON[method]
  return (
    <Pill className={methodTone(method).chip} title={METHOD_META[method].label}>
      <Icon className="h-3 w-3" />
      {compact ? METHOD_META[method].short : METHOD_META[method].label}
    </Pill>
  )
}

/** D-7 … D-0 countdown chip. Red when it is close and still open. */
export function DPill({ d, open }: { d: number; open: boolean }) {
  const cls = d < 0
    ? 'bg-zinc-800 text-white'
    : d === 0 ? 'bg-rose-600 text-white'
      : open && d <= 2 ? 'bg-rose-100 text-rose-700 ring-1 ring-rose-300'
        : open && d <= 4 ? 'bg-amber-100 text-amber-800'
          : 'bg-slate-100 text-slate-600'
  return (
    <span className={cn('inline-flex min-w-[42px] justify-center rounded-md px-1.5 py-0.5 font-mono text-[11px] font-bold', cls)}>
      {d < 0 ? 'ON TRIP' : d === 0 ? 'TODAY' : `D-${d}`}
    </span>
  )
}

/** Three little beads — one per AI try. Hollow = not tried yet. */
export function AttemptDots({ attempts, max, size = 'md' }: { attempts: CaseAttempt[]; max: number; size?: 'sm' | 'md' }) {
  // A waived try (guest allowed calls after it) doesn't use up one of the `max` beads.
  const slots = Math.max(max + attempts.filter(a => a.waived).length, attempts.length)
  const dim = size === 'sm' ? 'h-2 w-2' : 'h-2.5 w-2.5'
  return (
    <span className="inline-flex items-center gap-1">
      {Array.from({ length: slots }).map((_, i) => {
        const a = attempts[i]
        return a ? (
          <span key={i} title={`Try ${a.n}: ${ATTEMPT_META[a.result].label}${a.detail ? ` — ${a.detail}` : ''}${a.waived ? ' — not counted: the guest allowed calls afterwards' : ''} · ${fmtDateTime(a.at)}`}
            className={cn('rounded-full ring-2 ring-white', dim, ATTEMPT_META[a.result].dot, a.waived && 'opacity-40')} />
        ) : (
          <span key={i} title={`Try ${i + 1}: not yet`} className={cn('rounded-full border border-slate-300 bg-white', dim)} />
        )
      })}
    </span>
  )
}

export function Ring({ value, size = 96, label = 'reconfirmed' }: { value: number; size?: number; label?: string }) {
  const r = size / 2 - 8, circ = 2 * Math.PI * r
  return (
    <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`}>
      <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="rgba(255,255,255,.15)" strokeWidth="9" />
      <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="url(#rcRing)" strokeWidth="9"
        strokeDasharray={circ} strokeDashoffset={circ * (1 - Math.min(100, value) / 100)} strokeLinecap="round"
        transform={`rotate(-90 ${size / 2} ${size / 2})`} style={{ transition: 'stroke-dashoffset .9s ease' }} />
      <defs>
        <linearGradient id="rcRing" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor="#a5f3fc" /><stop offset="100%" stopColor="#86efac" />
        </linearGradient>
      </defs>
      <text x="50%" y="47%" textAnchor="middle" dominantBaseline="middle" fill="#fff" fontSize={size / 4.3} fontWeight="800">{value}%</text>
      <text x="50%" y="70%" textAnchor="middle" fill="rgba(255,255,255,.7)" fontSize={size / 10}>{label}</text>
    </svg>
  )
}

export function fmtDateTime(iso: string | null | undefined): string {
  if (!iso) return '—'
  return new Date(iso).toLocaleString('en-GB', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' })
}

export function fmtDay(date: string): string {
  return new Date(`${date}T00:00:00Z`).toLocaleDateString('en-GB', { weekday: 'short', day: '2-digit', month: 'short', timeZone: 'UTC' })
}

export function ago(iso: string | null | undefined, now = Date.now()): string {
  if (!iso) return '—'
  const m = Math.round((now - Date.parse(iso)) / 60000)
  if (m < 0) {
    const f = -m
    if (f < 60) return `in ${f}m`
    if (f < 1440) return `in ${Math.floor(f / 60)}h ${f % 60}m`
    return `in ${Math.floor(f / 1440)}d`
  }
  if (m < 1) return 'just now'
  if (m < 60) return `${m}m ago`
  if (m < 1440) return `${Math.floor(m / 60)}h ago`
  return `${Math.floor(m / 1440)}d ago`
}

/** POST helper that surfaces the API's message. */
export async function api<T = unknown>(url: string, method: 'GET' | 'POST' | 'PUT' = 'GET', body?: unknown): Promise<{ data: T; message?: string }> {
  const res = await fetch(url, {
    method,
    headers: body ? { 'Content-Type': 'application/json' } : undefined,
    body: body ? JSON.stringify(body) : undefined,
    cache: 'no-store',
  })
  const json = await res.json().catch(() => ({}))
  if (!res.ok || json?.success === false) throw new Error(json?.error || `Request failed (${res.status})`)
  return { data: json.data as T, message: json.message }
}
