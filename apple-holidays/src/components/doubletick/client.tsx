'use client'

import type { ReactNode } from 'react'
import { DT_NOT_CONFIGURED, DT_SETUP_NEEDED, STAGE_META, type Stage } from '@/lib/doubletick/shared'

export type Api<T> = { success: boolean; data?: T; error?: string; message?: string }

export async function api<T>(url: string, init?: RequestInit): Promise<Api<T>> {
  try {
    const res = await fetch(url, {
      cache: 'no-store', ...init,
      ...(init?.body ? { headers: { 'Content-Type': 'application/json' } } : {}),
    })
    return await res.json()
  } catch {
    return { success: false, error: 'Network error. Check your connection and try again.' }
  }
}

export const post = <T,>(url: string, body: unknown, method = 'POST') => api<T>(url, { method, body: JSON.stringify(body) })

export function errText(error?: string): string {
  if (error === DT_SETUP_NEEDED) return 'The DoubleTick tables are not created yet. An admin must run prisma/sql/apply-doubletick-groups.sh on the server.'
  if (error === DT_NOT_CONFIGURED) return 'DoubleTick is not connected: DOUBLETICK_API_KEY is missing on the server.'
  return error || 'Something went wrong'
}

/** DoubleTick's mark: two ticks. */
export function TickMark({ className = 'h-5 w-5' }: { className?: string }) {
  return (
    <svg viewBox="0 0 32 20" className={className} fill="none" stroke="currentColor" strokeWidth={3.2} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d="M2 11l5.5 5.5L19 4" />
      <path d="M13 16.5L25.5 4" />
      <path d="M11 13.5l3 3" opacity=".9" />
    </svg>
  )
}

/** The green "chip" button with the little corner dots, as on DoubleTick's own site. */
export function ChipButton({ children, onClick, disabled, tone = 'solid', className = '', type = 'button', title }: {
  children: ReactNode; onClick?: () => void; disabled?: boolean; tone?: 'solid' | 'ghost' | 'danger'; className?: string; type?: 'button' | 'submit'; title?: string
}) {
  const tones = {
    solid:  'bg-emerald-600 text-white ring-emerald-300/70 hover:bg-emerald-500',
    ghost:  'bg-transparent text-emerald-50 ring-emerald-200/40 hover:bg-white/5',
    danger: 'bg-transparent text-rose-200 ring-rose-300/40 hover:bg-rose-500/10',
  }
  return (
    <button
      type={type} title={title} onClick={onClick} disabled={disabled}
      className={`group relative inline-flex items-center justify-center gap-1.5 rounded-[3px] px-3.5 py-2 font-mono text-[12px] font-bold tracking-tight ring-1 transition disabled:cursor-not-allowed disabled:opacity-40 ${tones[tone]} ${className}`}
    >
      {(['left-[3px] top-[3px]', 'right-[3px] top-[3px]', 'left-[3px] bottom-[3px]', 'right-[3px] bottom-[3px]'] as const).map(p => (
        <span key={p} className={`pointer-events-none absolute ${p} h-[3px] w-[3px] rounded-full bg-current opacity-40`} />
      ))}
      {children}
    </button>
  )
}

/** The circuit-board lines that frame the hero. Purely decorative. */
export function CircuitLines({ flip = false }: { flip?: boolean }) {
  return (
    <svg viewBox="0 0 140 200" className={`pointer-events-none absolute top-0 h-full w-28 text-emerald-300/[0.09] ${flip ? 'right-2 -scale-x-100' : 'left-2'}`} fill="none" stroke="currentColor" strokeWidth={1.2} aria-hidden>
      {[0, 1, 2, 3, 4].map(i => (
        <g key={i}>
          <path d={`M${20 + i * 8} 0 V${70 + i * 12} L${60 + i * 6} ${110 + i * 10} V200`} />
          <circle cx={60 + i * 6} cy={200 - 6} r={1.6} fill="currentColor" />
        </g>
      ))}
      <path d="M100 0 V60 L120 80 V140" className="text-emerald-300/[0.14]" />
      <circle cx={120} cy={142} r={2} fill="currentColor" />
    </svg>
  )
}

export function timeAgo(iso: string | null | undefined): string {
  if (!iso) return '—'
  const s = Math.round((Date.now() - Date.parse(iso)) / 1000)
  if (s < 60) return 'just now'
  if (s < 3600) return `${Math.round(s / 60)} min ago`
  if (s < 86400) return `${Math.round(s / 3600)} h ago`
  return new Date(iso).toLocaleDateString('en-GB', { day: '2-digit', month: 'short' })
}

export function clock(iso: string): string {
  return new Date(iso).toLocaleString('en-GB', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' })
}

export const shortDate = (d: string | null) => (d ? new Date(`${d}T00:00:00Z`).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', timeZone: 'UTC' }) : '—')

export function StatusDot({ status, paused }: { status: string; paused?: boolean }) {
  const cls = paused ? 'bg-amber-400' : status === 'SUCCESS' ? 'bg-emerald-400' : status === 'FAILED' ? 'bg-rose-400' : 'bg-sky-400 animate-pulse'
  const title = paused ? 'Paused' : status === 'SUCCESS' ? 'Live on WhatsApp' : status === 'FAILED' ? 'WhatsApp could not create it' : 'Being created on WhatsApp'
  return <span title={title} className={`h-2 w-2 shrink-0 rounded-full ${cls}`} />
}

export function StreamToggle({ stage, on, onChange, disabled }: { stage: Stage; on: boolean; onChange: (v: boolean) => void; disabled?: boolean }) {
  const m = STAGE_META[stage]
  return (
    <button type="button" disabled={disabled} onClick={() => onChange(!on)}
      className={`flex w-full items-center gap-2.5 rounded-[3px] px-2.5 py-2 text-left ring-1 transition disabled:opacity-50 ${on ? 'bg-white/[0.06] ring-emerald-300/30' : 'bg-transparent ring-white/10'}`}>
      <span className={`relative h-4 w-7 shrink-0 rounded-full transition ${on ? 'bg-emerald-500' : 'bg-white/15'}`}>
        <span className={`absolute top-0.5 h-3 w-3 rounded-full bg-white transition-all ${on ? 'left-3.5' : 'left-0.5'}`} />
      </span>
      <span className="min-w-0">
        <span className="flex items-center gap-1.5 text-[12.5px] font-bold text-white">
          <span className={`rounded px-1 font-mono text-[9.5px] ring-1 ${m.tone}`}>{m.short}</span>{m.label}
        </span>
        <span className="block truncate text-[11px] text-emerald-100/55">{m.blurb}</span>
      </span>
    </button>
  )
}
