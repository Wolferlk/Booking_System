'use client'

/**
 * Driver-Auto → Live map. Where every app driver of the country is right now,
 * what each one is doing (booking, today's movements, break, speed), and a
 * booking search that shows who drives a file and where they are.
 *
 * Read-only: everything comes from GET /api/driver-auto/monitor.
 */
import dynamic from 'next/dynamic'
import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  AlertTriangle, ArrowRight, Clock, Loader2, Map as MapIcon, Maximize2, Minimize2, Navigation, Pause, Phone,
  RefreshCw, Search, Smartphone, User, X,
} from 'lucide-react'
import { cn } from '@/lib/utils'
import { DA_COUNTRY_META, fmtTripDay, type DaCountry } from '@/lib/driver-auto/shared'
import type { BookingNow, FleetLive, FleetRow, FleetState, MonitorLeg } from '@/lib/driver-auto/monitor'
import { PIN_COLOR, type FleetPin } from './fleet-map'

const FleetMap = dynamic(() => import('./fleet-map'), { ssr: false })

const STATE_META: Record<FleetState, { label: string; cls: string }> = {
  DRIVING: { label: 'Driving', cls: 'bg-emerald-50 text-emerald-700 ring-emerald-200' },
  PAUSED: { label: 'On break', cls: 'bg-indigo-50 text-indigo-700 ring-indigo-200' },
  SILENT: { label: 'No GPS 20m+', cls: 'bg-amber-50 text-amber-700 ring-amber-200' },
  ENDED: { label: 'Finished', cls: 'bg-slate-100 text-slate-600 ring-slate-200' },
}

const BREAK_LABEL: Record<string, string> = {
  MEAL: 'Meal', FUEL: 'Fuel', GUEST_STOP: 'Guest stop', REST: 'Rest', PRAYER: 'Prayer', VEHICLE: 'Vehicle problem', PERSONAL: 'Personal', OTHER: 'Break',
}

function ago(iso: string | null): string {
  if (!iso) return '—'
  const s = Math.max(0, (Date.now() - Date.parse(iso)) / 1000)
  if (s < 60) return 'just now'
  if (s < 3600) return `${Math.floor(s / 60)}m ago`
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`
  return `${Math.floor(s / 86400)}d ago`
}

function hm(iso: string | null, tz: string): string {
  if (!iso) return '—'
  return new Date(iso).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: tz })
}

async function get<T>(url: string): Promise<T> {
  const res = await fetch(url)
  const json = await res.json().catch(() => ({}))
  if (!res.ok || json.success === false) throw new Error(json.error || `Request failed (${res.status})`)
  return json.data as T
}

type Selection = { kind: 'driver'; driverId: string } | { kind: 'booking'; data: BookingNow } | null

export default function LiveMonitor({ country, onOpenParty }: { country: DaCountry; onOpenParty: (key: string) => void }) {
  const tz = DA_COUNTRY_META[country].tz
  const [data, setData] = useState<FleetLive | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [filter, setFilter] = useState<FleetState | 'ALL'>('ALL')
  const [sel, setSel] = useState<Selection>(null)
  const [trackPts, setTrackPts] = useState<{ lat: number; lng: number }[] | null>(null)
  const [full, setFull] = useState(false)
  const [q, setQ] = useState('')
  const [searching, setSearching] = useState(false)
  const [candidates, setCandidates] = useState<{ bookingRef: string; fileNo: string }[] | null>(null)

  const load = useCallback(async (quiet = false) => {
    if (!quiet) setLoading(true)
    try {
      setData(await get<FleetLive>(`/api/driver-auto/monitor?country=${country}`))
      setError(null)
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setLoading(false)
    }
  }, [country])

  useEffect(() => { setSel(null); setData(null); void load() }, [load])

  // Positions move — refresh every 30 s while the tab is visible.
  useEffect(() => {
    const id = window.setInterval(() => { if (document.visibilityState === 'visible') void load(true) }, 30_000)
    return () => window.clearInterval(id)
  }, [load])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setFull(false) }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  const selectedRow = sel?.kind === 'driver' ? data?.rows.find(r => r.driverId === sel.driverId) ?? null : null
  const selectedDayId = selectedRow?.dayId ?? (sel?.kind === 'booking' ? sel.data.live[0]?.dayId : undefined) ?? null

  useEffect(() => {
    if (!selectedDayId) { setTrackPts(null); return }
    let alive = true
    get<{ points: { lat: number; lng: number }[] }>(`/api/driver-auto/monitor?track=${encodeURIComponent(selectedDayId)}`)
      .then(r => { if (alive) setTrackPts(r.points) })
      .catch(() => { if (alive) setTrackPts(null) })
    return () => { alive = false }
  }, [selectedDayId])

  const rows = useMemo(() => (data?.rows ?? []).filter(r => filter === 'ALL' || r.state === filter), [data, filter])

  const pins: FleetPin[] = useMemo(() => {
    const src = sel?.kind === 'booking' ? sel.data.live : rows
    return src.filter(r => r.lat != null && r.lng != null).map(r => ({
      id: r.driverId, name: r.name, lat: r.lat!, lng: r.lng!, state: r.state,
      label: `${r.name} · ${r.fileNo} · ${STATE_META[r.state].label}${r.speedKmh != null && r.state === 'DRIVING' ? ` · ${r.speedKmh} km/h` : ''} · ${ago(r.lastPingAt)}`,
    }))
  }, [rows, sel])

  const searchBooking = async (query: string) => {
    if (!query.trim()) return
    setSearching(true)
    setCandidates(null)
    try {
      const r = await get<BookingNow | { candidates: { bookingRef: string; fileNo: string }[] }>(`/api/driver-auto/monitor?booking=${encodeURIComponent(query.trim())}`)
      if ('candidates' in r) setCandidates(r.candidates)
      else setSel({ kind: 'booking', data: r })
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setSearching(false)
    }
  }

  const s = data?.stats
  const chips: { id: FleetState | 'ALL'; label: string; n: number | undefined; color?: string }[] = [
    { id: 'ALL', label: 'All', n: data?.rows.length },
    { id: 'DRIVING', label: 'Driving', n: s?.driving, color: PIN_COLOR.DRIVING },
    { id: 'PAUSED', label: 'On break', n: s?.paused, color: PIN_COLOR.PAUSED },
    { id: 'SILENT', label: 'No GPS', n: s?.silent, color: PIN_COLOR.SILENT },
    { id: 'ENDED', label: 'Finished', n: s?.ended, color: PIN_COLOR.ENDED },
  ]

  return (
    <section className={cn('bg-white', full ? 'fixed inset-0 z-50 flex flex-col overflow-hidden' : 'rounded-2xl border border-slate-200')}>
      <header className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 p-4">
        <div>
          <h2 className="flex items-center gap-2 text-sm font-bold text-slate-900">
            <MapIcon className="h-4 w-4 text-emerald-600" /> Live map — where drivers are now
            {data && <span className="text-[11px] font-medium text-slate-400">{DA_COUNTRY_META[country].label} · {data.nowLocal} local</span>}
          </h2>
          <p className="text-[11px] text-slate-500">From the Aahaas Driver App. A driver shows here once they swipe “Start day”. Refreshes every 30 s.</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <form onSubmit={e => { e.preventDefault(); void searchBooking(q) }} className="relative">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
            <input value={q} onChange={e => setQ(e.target.value)} placeholder="Track a booking — IS no. / ref"
                   className="w-56 rounded-lg border border-slate-300 py-1.5 pl-8 pr-7 text-xs focus:border-emerald-500 focus:ring-2 focus:ring-emerald-500" />
            {searching
              ? <Loader2 className="absolute right-2 top-1/2 h-3.5 w-3.5 -translate-y-1/2 animate-spin text-slate-400" />
              : q && <button type="button" onClick={() => { setQ(''); setCandidates(null); if (sel?.kind === 'booking') setSel(null) }} className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700"><X className="h-3.5 w-3.5" /></button>}
          </form>
          <button onClick={() => void load()} title="Refresh" className="grid h-8 w-8 place-items-center rounded-lg border border-slate-200 text-slate-500 hover:bg-slate-50">
            <RefreshCw className={cn('h-3.5 w-3.5', loading && 'animate-spin')} />
          </button>
          <button onClick={() => setFull(f => !f)} title={full ? 'Exit full screen (Esc)' : 'Full screen map'}
                  className="flex h-8 items-center gap-1.5 rounded-lg bg-slate-900 px-2.5 text-xs font-semibold text-white hover:bg-emerald-600">
            {full ? <Minimize2 className="h-3.5 w-3.5" /> : <Maximize2 className="h-3.5 w-3.5" />} {full ? 'Exit' : 'Full map'}
          </button>
        </div>
      </header>

      <div className="flex flex-wrap items-center gap-1.5 border-b border-slate-100 px-4 py-2">
        {chips.map(c => (
          <button key={c.id} onClick={() => { setFilter(c.id); if (sel?.kind === 'booking') setSel(null) }}
                  className={cn('flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] font-semibold ring-1 transition',
                    filter === c.id ? 'bg-slate-900 text-white ring-slate-900' : 'bg-white text-slate-600 ring-slate-200 hover:bg-slate-50')}>
            {c.color && <span className="h-2 w-2 rounded-full" style={{ background: c.color }} />}
            {c.label} <span className="tabular-nums opacity-70">{c.n ?? '·'}</span>
          </button>
        ))}
        {s && (
          <span className="ml-auto flex items-center gap-3 text-[11px] text-slate-500">
            <span><b className="text-slate-800">{s.kmToday}</b> km today</span>
            <span className={cn(s.notStarted ? 'font-semibold text-amber-700' : '')}>{s.notStarted} not started</span>
            <span className="flex items-center gap-1"><Smartphone className="h-3 w-3" />{s.appDrivers} on the app</span>
          </span>
        )}
      </div>

      {error && (
        <div className="mx-4 mt-3 flex items-center gap-2 rounded-lg bg-rose-50 px-3 py-2 text-xs text-rose-700">
          <AlertTriangle className="h-3.5 w-3.5" /> {error}
          <button onClick={() => setError(null)} className="ml-auto"><X className="h-3.5 w-3.5" /></button>
        </div>
      )}
      {candidates && (
        <div className="mx-4 mt-3 flex flex-wrap items-center gap-1.5 rounded-lg bg-sky-50 px-3 py-2 text-xs text-sky-800">
          More than one booking matches — pick one:
          {candidates.map(c => (
            <button key={c.bookingRef} onClick={() => void searchBooking(c.bookingRef)} className="rounded-md bg-white px-2 py-0.5 font-semibold ring-1 ring-sky-200 hover:bg-sky-100">{c.fileNo} · {c.bookingRef}</button>
          ))}
        </div>
      )}

      <div className={cn('grid gap-4 p-4 lg:grid-cols-[minmax(0,1fr)_380px]', full && 'min-h-0 flex-1')}>
        <div className="relative min-h-0">
          <FleetMap
            country={country}
            pins={pins}
            track={trackPts}
            selected={sel?.kind === 'driver' ? sel.driverId : sel?.kind === 'booking' ? sel.data.live[0]?.driverId ?? null : null}
            onSelect={id => setSel({ kind: 'driver', driverId: id })}
            height={full ? 'calc(100vh - 150px)' : '460px'}
          />
          {!loading && pins.length === 0 && (
            <div className="pointer-events-none absolute inset-x-0 top-4 z-[500] mx-auto w-fit rounded-full bg-white/95 px-3 py-1.5 text-[11px] font-semibold text-slate-500 shadow">
              {sel?.kind === 'booking' ? 'No driver on this booking is sharing GPS right now.' : 'No driver position to show for this filter.'}
            </div>
          )}
          <div className="mt-2 flex flex-wrap gap-3 text-[10px] text-slate-400">
            {(Object.keys(PIN_COLOR) as FleetState[]).map(k => (
              <span key={k} className="flex items-center gap-1"><span className="h-2 w-2 rounded-full" style={{ background: PIN_COLOR[k] }} />{STATE_META[k].label}</span>
            ))}
            <span>· Click a pin to see what the driver is doing and draw today&apos;s route</span>
          </div>
        </div>

        <div className={cn('min-h-0 space-y-3 overflow-y-auto pr-1', full ? 'max-h-[calc(100vh-150px)]' : 'max-h-[500px]')}>
          {sel?.kind === 'driver' && (
            selectedRow
              ? <DriverNow row={selectedRow} tz={tz} onClose={() => setSel(null)} onOpenParty={() => onOpenParty(`d-${selectedRow.driverId}`)} />
              : <div className="rounded-xl border border-slate-200 p-4 text-xs text-slate-500">This driver is no longer on the map. <button className="font-semibold text-emerald-700" onClick={() => setSel(null)}>Back</button></div>
          )}
          {sel?.kind === 'booking' && (
            <BookingNowPanel data={sel.data} tz={tz} onClose={() => setSel(null)} onPickDriver={id => setSel({ kind: 'driver', driverId: id })} onOpenParty={onOpenParty} />
          )}
          {!sel && (
            <>
              {loading && !data && <div className="grid place-items-center py-16 text-slate-400"><Loader2 className="h-5 w-5 animate-spin" /></div>}
              {data && rows.length === 0 && <div className="rounded-xl border border-dashed border-slate-200 py-10 text-center text-xs text-slate-400">Nobody in this list right now.</div>}
              {rows.map(r => <DriverCard key={r.driverId} row={r} tz={tz} onClick={() => setSel({ kind: 'driver', driverId: r.driverId })} />)}
              {data && data.notStarted.length > 0 && filter === 'ALL' && (
                <div className="rounded-xl border border-amber-200 bg-amber-50/50 p-3">
                  <div className="mb-2 text-[11px] font-bold uppercase tracking-wide text-amber-800">Movement today · not started in the app ({data.notStarted.length})</div>
                  <ul className="space-y-1.5">
                    {data.notStarted.map(n => (
                      <li key={`${n.driverId ?? n.name}-${n.bookingRef}`} className="flex items-center justify-between gap-2 text-[11px]">
                        <button className="min-w-0 text-left" onClick={() => n.driverId && onOpenParty(`d-${n.driverId}`)}>
                          <div className="truncate font-semibold text-slate-800">{n.name}</div>
                          <div className="text-slate-500">{n.fileNo} · first {n.firstTime ?? '—'} · {n.usesApp ? 'has the app' : <span className="font-semibold text-amber-700">not on the app</span>}</div>
                        </button>
                        {n.phone && <a href={`tel:${n.phone}`} className="text-emerald-700"><Phone className="h-3.5 w-3.5" /></a>}
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </section>
  )
}

function StateChip({ row }: { row: FleetRow }) {
  const m = STATE_META[row.state]
  const text = row.state === 'DRIVING' && row.speedKmh != null ? `${row.speedKmh} km/h`
    : row.state === 'PAUSED' && row.pause ? `${BREAK_LABEL[row.pause.reason] ?? 'Break'} · ${Math.max(0, Math.round((Date.now() - Date.parse(row.pause.since)) / 60_000))}m`
    : row.state === 'SILENT' ? `No GPS · ${ago(row.lastPingAt)}`
    : m.label
  return <span className={cn('shrink-0 rounded-full px-2 py-0.5 text-[10px] font-bold ring-1', m.cls)}>{text}</span>
}

function legLine(l: MonitorLeg) {
  return [l.from, l.to].filter(Boolean).join(' → ') || l.location
}

function DriverCard({ row: r, tz, onClick }: { row: FleetRow; tz: string; onClick: () => void }) {
  const cur = r.nowIdx != null ? r.legs[r.nowIdx] : null
  return (
    <button onClick={onClick} className="w-full rounded-xl border border-slate-200 p-3 text-left transition hover:border-emerald-300 hover:bg-emerald-50/30">
      <div className="flex items-center justify-between gap-2">
        <span className="flex min-w-0 items-center gap-2">
          <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: PIN_COLOR[r.state] }} />
          <span className="truncate text-sm font-semibold text-slate-800">{r.name}</span>
        </span>
        <StateChip row={r} />
      </div>
      <div className="mt-1 truncate text-[11px] text-slate-500">
        <b className="text-slate-700">{r.fileNo}</b>{r.dayNo ? ` · day ${r.dayNo}/${r.tourDays}` : ''} · {r.vehicle ?? 'no vehicle'}{r.vendorName ? ` · ${r.vendorName}` : ''}
      </div>
      {cur && <div className="mt-1 truncate text-[11px] text-slate-700"><Navigation className="mr-1 inline h-3 w-3 text-emerald-600" />{cur.time ?? ''} {legLine(cur)}</div>}
      <div className="mt-1 text-[10px] text-slate-400">{r.kmToday} km today · started {hm(r.startedAt, tz)} · ping {ago(r.lastPingAt)}</div>
    </button>
  )
}

function LegList({ legs, nowIdx, nextIdx, showDriver, showDate }: { legs: MonitorLeg[]; nowIdx: number | null; nextIdx: number | null; showDriver?: boolean; showDate?: boolean }) {
  if (!legs.length) return <div className="rounded-lg bg-slate-50 px-3 py-2 text-[11px] text-slate-400">No movements on the chart for this day.</div>
  return (
    <ol className="space-y-1">
      {legs.map((l, i) => (
        <li key={l.id} className={cn('rounded-lg px-2.5 py-1.5 text-[11px] ring-1',
          i === nowIdx ? 'bg-emerald-50 ring-emerald-300' : i === nextIdx ? 'bg-sky-50 ring-sky-200' : 'ring-slate-100',
          l.noDriverNeeded && 'opacity-60')}>
          <div className="flex items-start gap-2">
            <span className="w-24 shrink-0 font-semibold tabular-nums text-slate-600">
              {showDate && <span className="block text-[10px] font-medium text-slate-400">{fmtTripDay(l.date)}</span>}
              {l.time ?? '—'}{l.timeTo ? `–${l.timeTo}` : ''}
            </span>
            <span className="min-w-0 flex-1">
              <span className="block text-slate-800">{legLine(l)}</span>
              {showDriver && (
                <span className="block text-[10px] text-slate-500">
                  {l.noDriverNeeded ? 'No driver needed' : l.driverName ? <>{l.driverName}{l.vendorName ? ` · ${l.vendorName}` : ''}</> : <span className="font-semibold text-rose-600">No driver</span>}
                </span>
              )}
            </span>
            {i === nowIdx && <span className="shrink-0 rounded bg-emerald-600 px-1 text-[9px] font-bold text-white">NOW</span>}
            {i === nextIdx && <span className="shrink-0 rounded bg-sky-600 px-1 text-[9px] font-bold text-white">NEXT</span>}
          </div>
        </li>
      ))}
    </ol>
  )
}

function DriverNow({ row: r, tz, onClose, onOpenParty }: { row: FleetRow; tz: string; onClose: () => void; onOpenParty: () => void }) {
  return (
    <div className="space-y-3 rounded-xl border border-slate-200 p-3">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <span className="h-2.5 w-2.5 rounded-full" style={{ background: PIN_COLOR[r.state] }} />
            <span className="truncate text-sm font-bold text-slate-900">{r.name}</span>
          </div>
          <div className="text-[11px] text-slate-500">{r.vehicle ?? 'No vehicle on file'}{r.vendorName ? ` · ${r.vendorName}` : ''}</div>
        </div>
        <button onClick={onClose} className="rounded-lg p-1 text-slate-400 hover:bg-slate-100"><X className="h-4 w-4" /></button>
      </div>

      <div className="flex flex-wrap items-center gap-1.5">
        <StateChip row={r} />
        {r.phone && <a href={`tel:${r.phone}`} className="flex items-center gap-1 rounded-full bg-white px-2 py-0.5 text-[10px] font-semibold text-emerald-700 ring-1 ring-emerald-200"><Phone className="h-3 w-3" />{r.phone}</a>}
        <button onClick={onOpenParty} className="flex items-center gap-1 rounded-full bg-slate-900 px-2 py-0.5 text-[10px] font-semibold text-white hover:bg-emerald-600"><User className="h-3 w-3" />App usage & history</button>
      </div>

      {r.pause && (
        <div className="flex items-start gap-2 rounded-lg bg-indigo-50 px-2.5 py-2 text-[11px] text-indigo-800">
          <Pause className="mt-0.5 h-3.5 w-3.5" />
          <span>On a break — {BREAK_LABEL[r.pause.reason] ?? 'Break'} since {hm(r.pause.since, tz)}{r.pause.plannedMin ? ` (planned ${r.pause.plannedMin} min)` : ''}{r.pause.note ? ` · “${r.pause.note}”` : ''}</span>
        </div>
      )}

      <div className="grid grid-cols-3 gap-2 text-center">
        <Mini label="Km today" value={String(r.kmToday)} />
        <Mini label="Km this trip" value={String(r.tripKm)} />
        <Mini label="Last GPS" value={ago(r.lastPingAt)} />
      </div>

      <div className="rounded-lg bg-slate-50 p-2.5 text-[11px]">
        <div className="flex items-center justify-between">
          <a href={`/dashboard/bookings/${encodeURIComponent(r.bookingRef)}`} target="_blank" rel="noreferrer" className="font-black text-emerald-800 hover:underline">{r.fileNo}</a>
          <span className="text-slate-500">{r.dayNo ? `Day ${r.dayNo} of ${r.tourDays}` : r.state === 'ENDED' ? 'Day ended' : ''}</span>
        </div>
        <div className="text-slate-600">{r.leadGuest ?? 'Guest'}{r.pax ? ` · ${r.pax} pax` : ''}</div>
        <div className="mt-0.5 flex items-center gap-1 text-[10px] text-slate-400"><Clock className="h-3 w-3" />Day started {hm(r.startedAt, tz)}{r.endedAt ? ` · ended ${hm(r.endedAt, tz)}` : ''}</div>
      </div>

      <div>
        <div className="mb-1.5 text-[10px] font-bold uppercase tracking-wide text-slate-500">Today&apos;s movements</div>
        <LegList legs={r.legs} nowIdx={r.nowIdx} nextIdx={r.nextIdx} />
      </div>
      {r.lat != null && r.lng != null && (
        <a href={`https://maps.google.com/?q=${r.lat},${r.lng}`} target="_blank" rel="noreferrer" className="flex items-center gap-1 text-[11px] font-semibold text-sky-700 hover:underline">
          Open position in Google Maps <ArrowRight className="h-3 w-3" />
        </a>
      )}
    </div>
  )
}

function BookingNowPanel({ data: d, tz, onClose, onPickDriver, onOpenParty }: {
  data: BookingNow; tz: string; onClose: () => void; onPickDriver: (driverId: string) => void; onOpenParty: (key: string) => void
}) {
  const b = d.booking
  const todayLegs = d.legs.filter(l => l.date === d.today)
  const [showAll, setShowAll] = useState(false)
  const drivers = Array.from(new Map(d.legs.filter(l => l.driverName).map(l => [l.driverId ?? l.driverName!, l])).values())
  const nowInToday = d.nowIdx != null ? todayLegs.indexOf(d.legs[d.nowIdx]) : null
  const nextInToday = d.nextIdx != null ? todayLegs.indexOf(d.legs[d.nextIdx]) : null
  return (
    <div className="space-y-3 rounded-xl border border-slate-200 p-3">
      <div className="flex items-start justify-between gap-2">
        <div>
          <a href={`/dashboard/bookings/${encodeURIComponent(b.bookingRef)}`} target="_blank" rel="noreferrer" className="text-sm font-black text-emerald-800 hover:underline">{b.fileNo}</a>
          {b.fileNo !== b.bookingRef && <span className="ml-1.5 text-[10px] font-semibold text-slate-400">{b.bookingRef}</span>}
          <div className="text-[11px] text-slate-500">{fmtTripDay(b.arrival)} – {fmtTripDay(b.departure)} · {b.pax} pax · {b.leadGuest ?? 'Guest'}{b.agent ? ` · ${b.agent}` : ''}</div>
        </div>
        <button onClick={onClose} className="rounded-lg p-1 text-slate-400 hover:bg-slate-100"><X className="h-4 w-4" /></button>
      </div>
      {(b.slDriver || b.slVendor) && <div className="rounded-lg bg-amber-50 px-2.5 py-1.5 text-[11px] text-amber-800">SL allocation: <b>{b.slDriver ?? '—'}</b>{b.slVendor ? ` · ${b.slVendor}` : ''}</div>}

      <div>
        <div className="mb-1.5 text-[10px] font-bold uppercase tracking-wide text-slate-500">Where the driver is now</div>
        {d.live.length === 0
          ? <div className="rounded-lg bg-slate-50 px-3 py-2 text-[11px] text-slate-500">No driver on this booking is sharing GPS from the app right now.</div>
          : d.live.map(r => <DriverCard key={r.driverId} row={r} tz={tz} onClick={() => onPickDriver(r.driverId)} />)}
      </div>

      {drivers.length > 0 && (
        <div>
          <div className="mb-1.5 text-[10px] font-bold uppercase tracking-wide text-slate-500">Drivers on the chart</div>
          <div className="flex flex-wrap gap-1.5">
            {drivers.map(l => (
              <button key={l.driverId ?? l.driverName} disabled={!l.driverId} onClick={() => l.driverId && onOpenParty(`d-${l.driverId}`)}
                      className="rounded-full bg-white px-2 py-0.5 text-[10px] font-semibold text-slate-700 ring-1 ring-slate-200 hover:bg-slate-50 disabled:cursor-default">
                {l.driverName}{l.driverPhone ? ` · ${l.driverPhone}` : ''}
              </button>
            ))}
          </div>
        </div>
      )}

      <div>
        <div className="mb-1.5 flex items-center justify-between">
          <span className="text-[10px] font-bold uppercase tracking-wide text-slate-500">{showAll ? 'Whole tour' : `Today · ${fmtTripDay(d.today)}`}</span>
          <button onClick={() => setShowAll(v => !v)} className="text-[10px] font-semibold text-emerald-700">{showAll ? 'Show today' : `Show whole tour (${d.legs.length})`}</button>
        </div>
        {showAll
          ? <LegList legs={d.legs} nowIdx={d.nowIdx} nextIdx={d.nextIdx} showDriver showDate />
          : <LegList legs={todayLegs} nowIdx={nowInToday != null && nowInToday >= 0 ? nowInToday : null} nextIdx={nextInToday != null && nextInToday >= 0 ? nextInToday : null} showDriver />}
      </div>
    </div>
  )
}

function Mini({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-lg bg-slate-50 px-2 py-1.5">
      <div className="text-[9px] font-semibold uppercase tracking-wide text-slate-400">{label}</div>
      <div className="text-sm font-bold tabular-nums text-slate-800">{value}</div>
    </div>
  )
}
