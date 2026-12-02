'use client'

/**
 * All / B2B / B2C segmented switch with live counts.
 *
 * Channel = Booking.agent ('Aahaas B2C' → B2C, anything else → B2B), the same
 * rule as All Bookings and the MC Report (see lib/booking-source).
 * `accent` is the classes for the selected segment so each page keeps its colour.
 */
import type { BookingSource } from '@/lib/booking-source'

export type ChannelFilter = '' | BookingSource

export function ChannelSwitch({
  value, onChange, counts, accent = 'bg-violet-600 text-white shadow',
}: {
  value: ChannelFilter
  onChange: (v: ChannelFilter) => void
  counts: { all: number; B2B: number; B2C: number }
  accent?: string
}) {
  const opts: { k: ChannelFilter; label: string; n: number; hint: string }[] = [
    { k: '', label: 'All', n: counts.all, hint: 'Every booking' },
    { k: 'B2B', label: 'B2B', n: counts.B2B, hint: 'Agent bookings (email / OneDrive / Apple System)' },
    { k: 'B2C', label: 'B2C', n: counts.B2C, hint: 'Aahaas storefront orders' },
  ]
  return (
    <div className="inline-flex items-center rounded-lg bg-slate-100 p-0.5" role="group" aria-label="Sales channel">
      {opts.map(o => (
        <button key={o.k || 'all'} type="button" onClick={() => onChange(o.k)} title={o.hint} aria-pressed={value === o.k}
          className={`px-2.5 py-1 rounded-md text-xs font-semibold transition-colors ${value === o.k ? accent : 'text-slate-600 hover:bg-slate-200'}`}>
          {o.label} <span className="opacity-70 tabular-nums">{o.n}</span>
        </button>
      ))}
    </div>
  )
}
