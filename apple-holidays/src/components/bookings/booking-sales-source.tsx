'use client'

/**
 * Booking source badge — Apple "New AI System" / "Old Apple System", or the
 * Aahaas channel (AI WhatsApp Chat, AI Call, TravelQuoteGPT B2B / B2C, …).
 *
 * Data from `/api/bookings/sales-source` (src/lib/booking-sales-source.ts). The page
 * renders first; badges appear when the answer arrives.
 */

import { useEffect, useRef, useState } from 'react'
import { Bot, Building2, Loader2, MessageCircle, Phone, Smartphone, Globe, Briefcase, Sparkles, Store } from 'lucide-react'
import {
  ORIGIN_HELP,
  ORIGIN_STYLE,
  type BookingOrigin,
  type BookingOriginKey,
} from '@/lib/booking-sales-source-labels'

export type BookingOriginMap = Record<string, BookingOrigin>

/** Fetches origins for the given refs; refs already asked are not asked again. */
export function useBookingOrigins(refs: string[]): { origins: BookingOriginMap; loading: boolean } {
  const [origins, setOrigins] = useState<BookingOriginMap>({})
  const [loading, setLoading] = useState(false)
  const asked = useRef(new Set<string>())
  const key = Array.from(new Set(refs.filter(Boolean))).sort().join(',')

  useEffect(() => {
    const todo = key ? key.split(',').filter((r) => !asked.current.has(r)) : []
    if (!todo.length) return
    todo.forEach((r) => asked.current.add(r))
    let alive = true
    setLoading(true)
    fetch(`/api/bookings/sales-source?refs=${encodeURIComponent(todo.join(','))}`)
      .then((r) => r.json())
      .then((json) => {
        if (alive && json?.success) setOrigins((prev) => ({ ...prev, ...(json.data?.origins ?? {}) }))
      })
      .catch(() => { todo.forEach((r) => asked.current.delete(r)) })
      .finally(() => { if (alive) setLoading(false) })
    return () => { alive = false }
  }, [key])

  return { origins, loading }
}

const ICON: Record<BookingOriginKey, React.ComponentType<{ className?: string }>> = {
  APPLE_AI: Sparkles,
  APPLE_OLD: Building2,
  APPLE: Building2,
  B2C_WHATSAPP: MessageCircle,
  B2C_CALL: Phone,
  TQGPT_B2B: Bot,
  TQGPT_B2C: Bot,
  B2C_APP: Smartphone,
  B2C_WEB: Globe,
  B2B_PORTAL: Briefcase,
  B2C_OTHER: Store,
  B2C: Store,
  OTHER: Store,
}

function tooltip(o: BookingOrigin): string {
  return [`${o.system} — ${o.label}`, ORIGIN_HELP[o.key], o.detail].filter(Boolean).join('\n')
}

/**
 * Compact badge for the list. `showSystem` adds the small "Apple System" /
 * "Aahaas B2C" line underneath (the list's Source column uses it).
 */
export function BookingOriginBadge({
  origin,
  loading,
  showSystem = false,
  size = 'sm',
}: {
  origin: BookingOrigin | undefined
  loading?: boolean
  showSystem?: boolean
  size?: 'sm' | 'md'
}) {
  if (!origin) {
    return loading
      ? <Loader2 className="w-3 h-3 animate-spin text-slate-300" aria-label="Loading source" />
      : <span className="text-xs text-slate-300">—</span>
  }
  const Icon = ICON[origin.key]
  const pad = size === 'md' ? 'px-2.5 py-0.5 text-xs rounded-full' : 'px-1.5 py-0.5 text-[10px] rounded'
  return (
    <span className="inline-flex flex-col items-start gap-0.5" title={tooltip(origin)}>
      <span className={`inline-flex items-center gap-1 font-semibold border whitespace-nowrap ${pad} ${ORIGIN_STYLE[origin.key]}`}>
        <Icon className={size === 'md' ? 'w-3.5 h-3.5' : 'w-3 h-3'} />
        {size === 'md' && <span className="font-normal opacity-80">{origin.system} ·</span>}
        {origin.label}
      </span>
      {showSystem && (
        <span className="text-[10px] text-slate-400 whitespace-nowrap">{origin.system}</span>
      )}
    </span>
  )
}
