'use client'

/** Small shared pieces for the Team Performance tab. */
import { Star, TrendingDown, TrendingUp } from 'lucide-react'

const PALETTE = ['bg-indigo-500', 'bg-teal-600', 'bg-sky-600', 'bg-violet-600', 'bg-pink-600', 'bg-orange-500', 'bg-emerald-600', 'bg-blue-600']
export const colorClass = (key: string) => PALETTE[Array.from(key).reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7) % PALETTE.length]
export const initials = (name: string) => name.split(/[\s._]+/).filter(Boolean).slice(0, 2).map(p => p[0]!.toUpperCase()).join('') || '?'

export function Avatar({ k, name, size = 'md', ring }: { k: string; name: string; size?: 'sm' | 'md' | 'lg' | 'xl'; ring?: string }) {
  const s = { sm: 'h-7 w-7 text-[11px]', md: 'h-9 w-9 text-[13px]', lg: 'h-12 w-12 text-base', xl: 'h-16 w-16 text-xl' }[size]
  return (
    <span className={`inline-flex shrink-0 items-center justify-center rounded-full font-bold text-white shadow-sm ${s} ${colorClass(k)} ${ring ?? ''}`}>
      {initials(name)}
    </span>
  )
}

export function Stars({ n, size = 'h-3.5 w-3.5' }: { n: number; size?: string }) {
  return (
    <span className="inline-flex items-center gap-0.5" title={`${n} of 5`}>
      {Array.from({ length: 5 }).map((_, i) => (
        <Star key={i} className={`${size} ${i < n ? 'fill-amber-400 text-amber-400' : 'fill-slate-100 text-slate-200'}`} />
      ))}
    </span>
  )
}

export function Trend({ pct, compact }: { pct: number | null; compact?: boolean }) {
  if (pct === null) return <span className="text-[10.5px] font-medium text-slate-400">new</span>
  if (pct === 0) return <span className="text-[10.5px] font-medium text-slate-400">= prev</span>
  const up = pct > 0
  const Icon = up ? TrendingUp : TrendingDown
  return (
    <span className={`inline-flex items-center gap-0.5 rounded-full px-1.5 py-0.5 text-[10.5px] font-bold ${up ? 'bg-emerald-50 text-emerald-700' : 'bg-rose-50 text-rose-700'}`}>
      <Icon className="h-3 w-3" /> {Math.abs(pct)}%{compact ? '' : ' vs prev'}
    </span>
  )
}

export const num = (v: number) => v.toLocaleString('en-US', { maximumFractionDigits: 1 })

export function Modal({ open, onClose, title, subtitle, children, wide, footer }: {
  open: boolean; onClose: () => void; title: React.ReactNode; subtitle?: React.ReactNode; children: React.ReactNode; wide?: boolean; footer?: React.ReactNode
}) {
  if (!open) return null
  return (
    <div className="fixed inset-0 z-[60] flex items-start justify-center overflow-y-auto bg-slate-900/40 p-4 backdrop-blur-sm sm:p-8" onMouseDown={e => { if (e.target === e.currentTarget) onClose() }}>
      <div className={`relative w-full ${wide ? 'max-w-5xl' : 'max-w-2xl'} rounded-2xl bg-white shadow-2xl`}>
        <div className="flex items-start gap-3 border-b border-slate-100 px-5 py-4">
          <div className="min-w-0 flex-1">
            <h3 className="text-[15px] font-bold text-slate-800">{title}</h3>
            {subtitle && <p className="mt-0.5 text-[12px] text-slate-500">{subtitle}</p>}
          </div>
          <button type="button" onClick={onClose} className="rounded-lg px-2 py-1 text-[18px] leading-none text-slate-400 hover:bg-slate-100">×</button>
        </div>
        <div className="p-5">{children}</div>
        {footer && <div className="flex flex-wrap items-center gap-2 border-t border-slate-100 px-5 py-3">{footer}</div>}
      </div>
    </div>
  )
}
