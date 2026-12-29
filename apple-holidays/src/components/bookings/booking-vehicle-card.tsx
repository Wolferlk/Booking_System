'use client'

/**
 * Vehicle & Driver — booking details page.
 *
 * Left: the vehicle that was SOLD.
 *   AppleSystem: the quote's `transport.vehicle.vehicle_type` code (e.g. 981)
 *   resolved to "Van (F/R) (4 - 4)" from Apple's vehicle catalogue.
 *   Aahaas B2C: the store order's chauffeur vehicle / transfer vehicle.
 * Right: who is DRIVING it — the drivers, vehicles, plates and guides assigned
 * on the agenda (and the Sri Lanka whole-tour allocation).
 *
 * Below: the driver's advance from Accounts (Sri Lanka).
 * Below that (B2C chauffeur trips): the road day by day, and what the vehicle cost
 * for users who may read the P&L.
 *
 * Self-contained and read-only: one GET, and any failure only affects this card.
 */
import { useCallback, useEffect, useState } from 'react'
import { Bus, Car, Clock, Loader2, Phone, RefreshCw, Route, UserCheck, Users, Info, Hash } from 'lucide-react'
import { readApiResponse, cn } from '@/lib/utils'
import DriverAdvanceStrip from '@/components/bookings/driver-advance-strip'
import { JourneyPanel } from '@/components/bookings/transport-journey'
import type { BookingVehicleSummary, QuotedVehicle, AssignedCrew } from '@/lib/booking-vehicles'

const fmtDate = (d: string | null) => {
  if (!d) return null
  const dt = new Date(`${d}T00:00:00Z`)
  return Number.isNaN(dt.getTime()) ? d : dt.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', timeZone: 'UTC' })
}
const fmtNum = (n: number | null | undefined, digits = 2) =>
  n == null ? null : n.toLocaleString(undefined, { maximumFractionDigits: digits })

const SOURCE_LABEL: Record<QuotedVehicle['source'], string> = {
  'applesystem': 'AppleSystem quote',
  'b2c-transport': 'Aahaas chauffeur',
  'b2c-lifestyle': 'Aahaas transfer',
}

function Chip({ children, tone = 'slate', title }: { children: React.ReactNode; tone?: 'slate' | 'sky' | 'emerald' | 'amber' | 'violet'; title?: string }) {
  const tones = {
    slate: 'bg-slate-50 text-slate-600 border-slate-200',
    sky: 'bg-sky-50 text-sky-700 border-sky-200',
    emerald: 'bg-emerald-50 text-emerald-700 border-emerald-200',
    amber: 'bg-amber-50 text-amber-700 border-amber-200',
    violet: 'bg-violet-50 text-violet-700 border-violet-200',
  }
  return (
    <span title={title} className={cn('inline-flex items-center gap-1 text-[10px] font-semibold px-1.5 py-0.5 rounded-full border', tones[tone])}>
      {children}
    </span>
  )
}

function QuotedRow({ v }: { v: QuotedVehicle }) {
  const pax = v.paxMin != null && v.paxMax != null ? (v.paxMin === v.paxMax ? `${v.paxMax} pax` : `${v.paxMin}–${v.paxMax} pax`) : null
  const dates = [fmtDate(v.date), v.endDate && v.endDate !== v.date ? fmtDate(v.endDate) : null].filter(Boolean).join(' → ')
  const r = v.rates
  return (
    <div className="flex items-start gap-3 py-2 first:pt-0 last:pb-0">
      <div className="w-9 h-9 rounded-lg bg-sky-50 text-sky-600 flex items-center justify-center flex-shrink-0">
        <Bus className="w-4 h-4" />
      </div>
      <div className="min-w-0 flex-1">
        <p className={cn('text-sm font-semibold truncate', v.resolved ? 'text-slate-800' : 'text-amber-700')} title={v.fullLabel ?? v.label}>{v.fullLabel ?? v.label}</p>
        <div className="flex flex-wrap items-center gap-1 mt-0.5">
          <Chip tone="sky">{SOURCE_LABEL[v.source]}</Chip>
          {v.code && (
            <Chip tone="slate" title={`AppleSystem vehicle code ${v.code} = apple_vehicle_rate id${v.typeId != null ? ` · vehicle type id ${v.typeId}` : ''}`}>
              <Hash className="w-2.5 h-2.5" />{v.code}{v.typeId != null ? ` · type ${v.typeId}` : ''}
            </Chip>
          )}
          {pax && <Chip tone="emerald"><Users className="w-2.5 h-2.5" />{pax}</Chip>}
          {v.seats != null && !v.fullLabel && (
            <Chip tone="emerald" title="Seats of this vehicle class in the Aahaas transport catalogue">
              <Users className="w-2.5 h-2.5" />{v.seats} seat{v.seats === 1 ? '' : 's'}{(v.count ?? 1) > 1 ? ' each' : ''}
            </Chip>
          )}
          {v.hours && <Chip title="Hours this rate runs. Not a confirmed pickup time."><Clock className="w-2.5 h-2.5" />Runs {v.hours}</Chip>}
          {v.byHand && <Chip title="Picked by a person on Travel Quote GPT">Chosen by hand</Chip>}
          {v.bookedAs && <Chip tone="amber" title="The quotation and the store order hold different packages. Check which one to arrange.">Order booked as {v.bookedAs}</Chip>}
          {v.basis && <Chip tone="violet">{v.basis === 'sic' ? 'SIC' : 'Private'}</Chip>}
          {v.category && <Chip>{v.category}</Chip>}
          {v.distanceKm != null && v.distanceKm > 0 && <Chip><Route className="w-2.5 h-2.5" />{fmtNum(v.distanceKm, 1)} km</Chip>}
        </div>
        {(v.product || dates || v.supplier) && (
          <p className="text-[11px] text-slate-500 mt-1 truncate" title={v.product ?? undefined}>
            {[dates, v.product, v.supplier ? `Supplier: ${v.supplier}` : null].filter(Boolean).join(' · ')}
          </p>
        )}
        {r && (r.cataloguePerKm != null || r.perKm != null) && (
          <p className="text-[11px] text-slate-400 mt-0.5">
            {r.cataloguePerKm != null
              ? <>Rate {fmtNum(r.cataloguePerKm)} {r.catalogueCurrency ?? ''}/km{r.catalogueBata != null ? ` · Bata ${fmtNum(r.catalogueBata)} ${r.catalogueCurrency ?? ''}` : ''}</>
              : <>Rate {fmtNum(r.perKm, 4)} {r.quoteCurrency ?? ''}/km{r.bata ? ` · Bata ${fmtNum(r.bata)}` : ''}</>}
            {r.paging ? ` · Paging ${fmtNum(r.paging)} ${r.quoteCurrency ?? ''}` : ''}
          </p>
        )}
      </div>
    </div>
  )
}

function CrewRow({ c }: { c: AssignedCrew }) {
  const span = c.firstDate
    ? (c.lastDate && c.lastDate !== c.firstDate ? `${fmtDate(c.firstDate)} → ${fmtDate(c.lastDate)}` : fmtDate(c.firstDate))
    : null
  const vehicle = [c.vehicleType, c.vehicleModel, c.vehicleCapacity ? `${c.vehicleCapacity} seats` : null].filter(Boolean).join(' · ')
  return (
    <div className="flex items-start gap-3 py-2 first:pt-0 last:pb-0">
      <div className="w-9 h-9 rounded-lg bg-emerald-50 text-emerald-600 flex items-center justify-center flex-shrink-0">
        <UserCheck className="w-4 h-4" />
      </div>
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-2 flex-wrap">
          <p className="text-sm font-semibold text-slate-800">{c.driverName ?? (c.guideName ? 'Guide only' : 'Driver not named')}</p>
          {c.driverPhone && (
            <a href={`tel:${c.driverPhone}`} className="inline-flex items-center gap-1 text-xs font-mono text-brand-600 hover:underline">
              <Phone className="w-3 h-3" />{c.driverPhone}
            </a>
          )}
          {c.source === 'sl-allocation' && <Chip tone="amber">Whole-tour allocation</Chip>}
          {c.isEmergency && <Chip tone="amber">Emergency change</Chip>}
        </div>
        {(vehicle || c.vehiclePlate) && (
          <p className="text-xs text-slate-600 mt-0.5 flex items-center gap-1.5 flex-wrap">
            <Car className="w-3 h-3 text-slate-400" />
            {vehicle || 'Vehicle'}
            {c.vehiclePlate && <span className="font-mono text-[11px] px-1.5 py-0.5 rounded bg-slate-100 border border-slate-200">{c.vehiclePlate}</span>}
          </p>
        )}
        <p className="text-[11px] text-slate-500 mt-0.5">
          {[
            c.movements ? `${c.movements} movement${c.movements === 1 ? '' : 's'}` : null,
            span,
            c.vendorName ? `Vendor: ${c.vendorName}` : null,
            c.guideName ? `Guide: ${c.guideName}${c.guidePhone ? ` (${c.guidePhone})` : ''}` : null,
          ].filter(Boolean).join(' · ')}
        </p>
      </div>
    </div>
  )
}

export default function BookingVehicleCard({ bookingRef, hotelOnly = false, className = 'mt-4' }: { bookingRef: string; hotelOnly?: boolean; className?: string }) {
  const [data, setData] = useState<BookingVehicleSummary | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [refreshes, setRefreshes] = useState(0)

  const load = useCallback(async (refresh = false) => {
    setLoading(true)
    setError(null)
    try {
      const res = await fetch(`/api/bookings/${encodeURIComponent(bookingRef)}/vehicles${refresh ? '?refresh=1' : ''}`)
      const json = await readApiResponse<BookingVehicleSummary>(res)
      if (!json.success || !json.data) throw new Error(json.error || 'Could not load vehicle details')
      setData(json.data)
    } catch (err) {
      setError((err as Error).message)
    } finally {
      setLoading(false)
    }
  }, [bookingRef])

  useEffect(() => { void load() }, [load])

  const quoted = data?.quoted ?? []
  const crew = data?.crew ?? []
  const needing = data?.movementsNeedingDriver ?? 0
  const assigned = data?.movementsWithDriver ?? 0

  return (
    <div className={cn(className, 'rounded-xl border border-sky-200 bg-gradient-to-r from-sky-50 via-white to-emerald-50/40 overflow-hidden')}>
      <div className="flex items-center justify-between gap-3 px-4 py-2.5 border-b border-sky-100">
        <p className="text-[10px] uppercase tracking-wider text-sky-600 font-semibold flex items-center gap-1.5">
          <Bus className="w-3.5 h-3.5" /> Vehicle &amp; Driver
        </p>
        <div className="flex items-center gap-2">
          {needing > 0 && (
            <Chip tone={assigned >= needing ? 'emerald' : assigned > 0 ? 'amber' : 'slate'}
              title="Agenda movements that need a driver (leisure / hotel-only days excluded) that have one assigned">
              {assigned}/{needing} movements assigned
            </Chip>
          )}
          <button
            onClick={() => { setRefreshes((n) => n + 1); void load(true) }}
            disabled={loading}
            className="inline-flex items-center gap-1 text-[11px] font-semibold text-sky-700 hover:text-sky-900 disabled:opacity-50"
            title="Re-read the quote / store vehicle"
          >
            {loading ? <Loader2 className="w-3 h-3 animate-spin" /> : <RefreshCw className="w-3 h-3" />} Refresh
          </button>
        </div>
      </div>

      {error && !data ? (
        <p className="px-4 py-3 text-xs text-red-600">{error}</p>
      ) : loading && !data ? (
        <p className="px-4 py-3 text-xs text-slate-400 flex items-center gap-1.5"><Loader2 className="w-3 h-3 animate-spin" /> Loading vehicle &amp; driver…</p>
      ) : data && (
        <div className="grid grid-cols-1 md:grid-cols-2 divide-y md:divide-y-0 md:divide-x divide-sky-100">
          <div className="px-4 py-3">
            <p className="text-[10px] uppercase tracking-wider text-slate-400 font-semibold mb-2">
              {data.channel === 'b2c' ? 'Vehicle sold (Aahaas store)' : data.channel === 'applesystem' ? 'Vehicle quoted (AppleSystem)' : 'Vehicle sold'}
            </p>
            {quoted.length > 0
              ? <div className="divide-y divide-slate-100 max-h-80 overflow-y-auto pr-1">{quoted.map((v, i) => <QuotedRow key={`${v.source}-${v.code ?? i}-${i}`} v={v} />)}</div>
              : <p className="text-sm text-slate-300">{hotelOnly ? 'Hotel Only — no vehicle' : '—'}</p>}
          </div>
          <div className="px-4 py-3">
            <p className="text-[10px] uppercase tracking-wider text-slate-400 font-semibold mb-2">Driver &amp; vehicle assigned</p>
            {crew.length > 0
              ? <div className="divide-y divide-slate-100">{crew.map((c, i) => <CrewRow key={`${c.source}-${c.driverName ?? ''}-${c.vehiclePlate ?? ''}-${i}`} c={c} />)}</div>
              : <p className="text-sm text-slate-300">{hotelOnly ? 'Hotel Only — no driver needed' : 'No driver assigned yet'}</p>}
          </div>
        </div>
      )}

      {!hotelOnly && <DriverAdvanceStrip bookingRef={bookingRef} refreshKey={refreshes} />}

      {(data?.journeys ?? []).map((j) => <JourneyPanel key={j.bookingId} journey={j} />)}

      {data && data.notes.length > 0 && (
        <div className="px-4 py-2 border-t border-sky-100 text-[11px] text-amber-700 flex items-start gap-1.5">
          <Info className="w-3 h-3 mt-0.5 flex-shrink-0" />
          <span>{data.notes.join(' ')}</span>
        </div>
      )}
    </div>
  )
}
