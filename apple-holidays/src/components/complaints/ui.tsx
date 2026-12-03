'use client'

/** Small shared pieces for the Complaints hub. */
import { Bot, ClipboardList, MessageCircle } from 'lucide-react'
import { cn } from '@/lib/utils'
import type { Complaint, ComplaintSeverity, ComplaintSource, ComplaintStatus } from '@/lib/complaints/types'

export const SOURCE_ICON: Record<ComplaintSource, React.ComponentType<{ className?: string }>> = {
  AI_CALL: Bot, FORM: ClipboardList, WHATSAPP: MessageCircle,
}

export const SOURCE_STYLE: Record<ComplaintSource, { chip: string; dot: string; grad: string; ring: string; text: string }> = {
  AI_CALL:  { chip: 'bg-violet-50 text-violet-700 border-violet-200', dot: 'bg-violet-500', grad: 'from-violet-500 to-fuchsia-500', ring: 'ring-violet-300', text: 'text-violet-600' },
  FORM:     { chip: 'bg-amber-50 text-amber-700 border-amber-200',    dot: 'bg-amber-500',  grad: 'from-amber-400 to-orange-500',  ring: 'ring-amber-300',  text: 'text-amber-600' },
  WHATSAPP: { chip: 'bg-emerald-50 text-emerald-700 border-emerald-200', dot: 'bg-emerald-500', grad: 'from-emerald-400 to-teal-500', ring: 'ring-emerald-300', text: 'text-emerald-600' },
}

export const SEV_STYLE: Record<ComplaintSeverity, { pill: string; stripe: string; bar: string }> = {
  high:   { pill: 'bg-rose-100 text-rose-700 border-rose-200',   stripe: 'bg-rose-500',  bar: 'bg-rose-500' },
  medium: { pill: 'bg-amber-100 text-amber-700 border-amber-200', stripe: 'bg-amber-400', bar: 'bg-amber-400' },
  low:    { pill: 'bg-sky-100 text-sky-700 border-sky-200',      stripe: 'bg-sky-400',   bar: 'bg-sky-400' },
}

export const STATUS_STYLE: Record<ComplaintStatus, { pill: string; head: string; dot: string }> = {
  OPEN:         { pill: 'bg-rose-50 text-rose-700 border-rose-200',     head: 'text-rose-700',    dot: 'bg-rose-500' },
  ACKNOWLEDGED: { pill: 'bg-amber-50 text-amber-800 border-amber-200',  head: 'text-amber-700',   dot: 'bg-amber-500' },
  RESOLVED:     { pill: 'bg-emerald-50 text-emerald-700 border-emerald-200', head: 'text-emerald-700', dot: 'bg-emerald-500' },
}

export function Pill({ className, children }: { className?: string; children: React.ReactNode }) {
  return <span className={cn('inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-semibold', className)}>{children}</span>
}

export function ago(iso: string, now = Date.now()): string {
  const m = Math.max(0, Math.round((now - Date.parse(iso)) / 60000))
  if (m < 1) return 'just now'
  if (m < 60) return `${m}m`
  const h = Math.floor(m / 60)
  if (h < 24) return `${h}h ${m % 60 ? `${m % 60}m` : ''}`.trim()
  return `${Math.floor(h / 24)}d ${h % 24}h`
}

export function fmtMinutes(m: number | null | undefined): string {
  if (m == null) return '—'
  if (m < 60) return `${m}m`
  if (m < 1440) return `${(m / 60).toFixed(1)}h`
  return `${(m / 1440).toFixed(1)}d`
}

export function fmtDateTime(iso: string | null | undefined): string {
  if (!iso) return '—'
  return new Date(iso).toLocaleString('en-GB', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' })
}

/**
 * How urgent the waiting is: unacknowledged high → red after 15 min,
 * medium after 60 min, low after 4 h. Drives the little SLA ring on cards.
 */
export function slaState(c: Complaint, now = Date.now()): { pct: number; late: boolean } {
  if (c.status !== 'OPEN') return { pct: 0, late: false }
  const limit = c.severity === 'high' ? 15 : c.severity === 'medium' ? 60 : 240
  const waited = (now - Date.parse(c.raisedAt)) / 60000
  return { pct: Math.min(100, Math.round((waited / limit) * 100)), late: waited > limit }
}

export function SlaRing({ c, now }: { c: Complaint; now: number }) {
  const { pct, late } = slaState(c, now)
  if (c.status !== 'OPEN') return null
  const r = 7, circ = 2 * Math.PI * r
  return (
    <span title={late ? 'Waiting longer than its target — acknowledge it' : 'Time to acknowledge'} className="relative inline-flex">
      <svg width="18" height="18" viewBox="0 0 18 18" className={late ? 'animate-pulse' : ''}>
        <circle cx="9" cy="9" r={r} fill="none" stroke="#e2e8f0" strokeWidth="2.5" />
        <circle cx="9" cy="9" r={r} fill="none" stroke={late ? '#e11d48' : pct > 60 ? '#f59e0b' : '#10b981'}
          strokeWidth="2.5" strokeDasharray={circ} strokeDashoffset={circ * (1 - pct / 100)}
          strokeLinecap="round" transform="rotate(-90 9 9)" />
      </svg>
    </span>
  )
}

/** Donut for the resolution rate. */
export function RateRing({ value, size = 92 }: { value: number; size?: number }) {
  const r = size / 2 - 8, circ = 2 * Math.PI * r
  return (
    <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`}>
      <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="rgba(255,255,255,.18)" strokeWidth="9" />
      <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="url(#cmpRateGrad)" strokeWidth="9"
        strokeDasharray={circ} strokeDashoffset={circ * (1 - value / 100)} strokeLinecap="round"
        transform={`rotate(-90 ${size / 2} ${size / 2})`} style={{ transition: 'stroke-dashoffset .8s ease' }} />
      <defs>
        <linearGradient id="cmpRateGrad" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor="#86efac" /><stop offset="100%" stopColor="#22d3ee" />
        </linearGradient>
      </defs>
      <text x="50%" y="48%" textAnchor="middle" dominantBaseline="middle" fill="#fff" fontSize={size / 4.2} fontWeight="800">{value}%</text>
      <text x="50%" y="70%" textAnchor="middle" fill="rgba(255,255,255,.7)" fontSize={size / 9.5}>resolved</text>
    </svg>
  )
}
