'use client'

/**
 * Agenda Confirmation — middle panel. A read-first view of the selected
 * Movement Chart with pre-confirm checks and the TE slide-to-confirm seal.
 * "Edit" swaps in the full Movement Chart page (framed), so everything the
 * agenda page can do is available here without leaving the desk.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import Link from 'next/link'
import {
  Eye, Pencil, ExternalLink, RefreshCw, Plane, Hotel, Car, Bus, Ticket, Utensils, Sparkles, Users,
  Palmtree, MapPin, Clock, CheckCircle2, AlertTriangle, XCircle, Info, ChevronDown, Phone, UserRound,
  Store, Loader2, Inbox, ShieldCheck, Zap, CalendarRange, FileText, ArrowRight, Wand2,
} from 'lucide-react'
import { cn } from '@/lib/utils'
import { serviceTypeShortLabel, isSicType } from '@/lib/service-types'
import { resolveIsLeisure } from '@/lib/leisure-day'
import { range12h, to12h } from '@/lib/clock-time'
import { mealPlanFullName } from '@/lib/agenda-suggestions'
import AgendaSealCard from '@/components/agenda/agenda-seal-card'
import AgendaReleaseCard from '@/components/agenda/agenda-release-card'
import { CountryFlag } from '@/components/ui/country-flag'
import { runChecks, checkScore, tripDates, type CheckResult, type CheckLevel } from '@/lib/agenda-confirmation/checks'
import { COUNTRY_SHORT, STAGE_META, dLabel, stageOf, type QueueRow } from '@/lib/agenda-confirmation/shared'

// ─── Types ──────────────────────────────────────────────────────────────────

interface Assignment {
  driverName?: string | null; driverPhone?: string | null; vehicleType?: string | null; vehiclePlate?: string | null
  vendorId?: string | null; vendorName?: string | null; vendor?: { name?: string | null } | null
  guideName?: string | null; guidePhone?: string | null
  tourVendorId?: string | null; tourVendorName?: string | null; tourVendorPhone?: string | null
}
interface Item {
  id: string; date: string; location: string; fromPoint: string; toPoint: string; details: string
  mealPlan: string; meetingTime: string; timeFrom: string; timeTo: string; serviceType: string
  isLeisure: boolean; isHotelOnly: boolean; assignment: Assignment | null
}
interface BookingLite {
  bookingRef: string; status: string; agent: string | null; operationCountry: string | null
  arrivalDate: string; departureDate: string; hotelOnly?: boolean
  paxAdults: number; paxChildren: number; paxInfants?: number
  flights?: { flightNo: string; date: string; fromApt: string; toApt: string; depTime: string; arrTime: string }[]
  accommodations?: { hotel: string; city: string; checkIn: string; checkOut: string; mealType?: string | null; roomType?: string | null }[]
}

// ─── Look ───────────────────────────────────────────────────────────────────

function serviceLook(t: string, leisure: boolean, hotelOnly: boolean) {
  if (leisure) return { icon: Palmtree, strip: 'bg-amber-300', chip: 'bg-amber-50 text-amber-700 ring-amber-200' }
  if (hotelOnly) return { icon: Hotel, strip: 'bg-slate-300', chip: 'bg-slate-50 text-slate-600 ring-slate-200' }
  if (t === 'ACCOMMODATION') return { icon: Hotel, strip: 'bg-amber-400', chip: 'bg-amber-50 text-amber-700 ring-amber-200' }
  if (t === 'FLIGHT') return { icon: Plane, strip: 'bg-indigo-400', chip: 'bg-indigo-50 text-indigo-700 ring-indigo-200' }
  if (/MEAL/.test(t)) return { icon: Utensils, strip: 'bg-orange-400', chip: 'bg-orange-50 text-orange-700 ring-orange-200' }
  if (/TICKET|INTERNAL/.test(t)) return { icon: Ticket, strip: 'bg-purple-400', chip: 'bg-purple-50 text-purple-700 ring-purple-200' }
  if (/SPA/.test(t)) return { icon: Sparkles, strip: 'bg-teal-400', chip: 'bg-teal-50 text-teal-700 ring-teal-200' }
  if (isSicType(t)) return { icon: Bus, strip: 'bg-green-400', chip: 'bg-green-50 text-green-700 ring-green-200' }
  if (t === 'OWN_ARRANGEMENT') return { icon: Users, strip: 'bg-slate-300', chip: 'bg-slate-50 text-slate-600 ring-slate-200' }
  return { icon: Car, strip: 'bg-blue-400', chip: 'bg-blue-50 text-blue-700 ring-blue-200' }
}

const LEVEL: Record<CheckLevel, { icon: typeof CheckCircle2; cls: string }> = {
  pass: { icon: CheckCircle2, cls: 'text-emerald-500' },
  warn: { icon: AlertTriangle, cls: 'text-amber-500' },
  fail: { icon: XCircle, cls: 'text-rose-500' },
  info: { icon: Info, cls: 'text-sky-500' },
}

const fmt = (ymd: string, o: Intl.DateTimeFormatOptions) => new Date(`${ymd}T00:00:00Z`).toLocaleDateString('en-GB', { ...o, timeZone: 'UTC' })
const allocated = (a: Assignment | null) => !!(a?.driverName || a?.vendorId || a?.tourVendorId || a?.tourVendorName)

// ─── Pieces ─────────────────────────────────────────────────────────────────

function ScoreRing({ pass, total, worst }: { pass: number; total: number; worst: CheckLevel }) {
  const pct = total ? pass / total : 0
  const C = 2 * Math.PI * 16
  const color = worst === 'fail' ? '#f43f5e' : worst === 'warn' ? '#f59e0b' : '#10b981'
  return (
    <div className="relative h-11 w-11 shrink-0">
      <svg viewBox="0 0 40 40" className="h-11 w-11 -rotate-90">
        <circle cx="20" cy="20" r="16" fill="none" stroke="#e2e8f0" strokeWidth="4" />
        <circle cx="20" cy="20" r="16" fill="none" stroke={color} strokeWidth="4" strokeLinecap="round"
          strokeDasharray={`${pct * C} ${C}`} className="transition-all duration-700" />
      </svg>
      <span className="absolute inset-0 grid place-items-center text-[11px] font-bold text-slate-700">{pass}/{total}</span>
    </div>
  )
}

function ChecksCard({ checks }: { checks: CheckResult[] }) {
  const score = checkScore(checks)
  const [open, setOpen] = useState(score.worst !== 'pass')
  useEffect(() => { setOpen(score.worst !== 'pass') }, [score.worst])
  const headline = score.worst === 'pass' ? 'Looks ready to confirm'
    : score.worst === 'fail' ? 'Fix before confirming' : 'Worth a second look'
  return (
    <div className="rounded-2xl border border-slate-200 bg-white shadow-sm">
      <button type="button" onClick={() => setOpen(o => !o)} className="flex w-full items-center gap-3 px-4 py-3 text-left">
        <ScoreRing {...score} />
        <div className="min-w-0 flex-1">
          <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400">Pre-confirm checks</div>
          <div className={cn('text-sm font-semibold', score.worst === 'fail' ? 'text-rose-700' : score.worst === 'warn' ? 'text-amber-700' : 'text-emerald-700')}>{headline}</div>
        </div>
        <div className="hidden gap-1 sm:flex">
          {checks.map(c => { const L = LEVEL[c.level]; return <L.icon key={c.key} className={cn('h-4 w-4', L.cls)} /> })}
        </div>
        <ChevronDown className={cn('h-4 w-4 text-slate-400 transition', open && 'rotate-180')} />
      </button>
      {open && (
        <ul className="grid gap-x-6 gap-y-2 border-t border-slate-100 px-4 py-3 md:grid-cols-2">
          {checks.map(c => {
            const L = LEVEL[c.level]
            return (
              <li key={c.key} className="flex gap-2">
                <L.icon className={cn('mt-0.5 h-4 w-4 shrink-0', L.cls)} />
                <div className="min-w-0">
                  <div className="text-[12.5px] font-semibold text-slate-800">{c.title}</div>
                  {c.detail && <div className="text-[11.5px] text-slate-500">{c.detail}</div>}
                </div>
              </li>
            )
          })}
        </ul>
      )}
    </div>
  )
}

function MovementCard({ item }: { item: Item }) {
  const [open, setOpen] = useState(false)
  const look = serviceLook(item.serviceType, item.isLeisure, item.isHotelOnly)
  const Icon = look.icon
  const time = range12h(item.timeFrom, item.timeTo)
  const meet = to12h(item.meetingTime)
  const a = item.assignment
  const vendor = a?.vendorName || a?.vendor?.name || null
  const route = [item.fromPoint, item.toPoint].filter(Boolean)
  const needsDriver = !item.isLeisure && !item.isHotelOnly
  const long = (item.details ?? '').length > 160

  return (
    <div className="relative flex overflow-hidden rounded-xl border border-slate-200 bg-white transition hover:shadow-md">
      <div className={cn('w-1.5 shrink-0', look.strip)} />
      <div className="min-w-0 flex-1 px-4 py-3">
        <div className="flex flex-wrap items-center gap-2">
          <span className={cn('inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[10.5px] font-bold ring-1', look.chip)}>
            <Icon className="h-3 w-3" />
            {item.isLeisure ? 'Leisure day' : item.isHotelOnly ? 'Hotel only' : serviceTypeShortLabel(item.serviceType)}
          </span>
          {(meet || time) && (
            <span className="inline-flex items-center gap-1 text-[12px] font-semibold text-slate-700">
              <Clock className="h-3.5 w-3.5 text-slate-400" />
              {meet && <span>Meet {meet}</span>}
              {meet && time && <span className="text-slate-300">·</span>}
              {time && <span className="text-slate-500">{time}</span>}
            </span>
          )}
          {needsDriver && !meet && !time && (
            <span className="rounded-md bg-amber-50 px-1.5 py-0.5 text-[10.5px] font-semibold text-amber-700 ring-1 ring-amber-200">No time</span>
          )}
          {item.mealPlan && (
            <span className="inline-flex items-center gap-1 rounded-md bg-orange-50 px-1.5 py-0.5 text-[10.5px] font-semibold text-orange-700">
              <Utensils className="h-3 w-3" />{mealPlanFullName(item.mealPlan)}
            </span>
          )}
        </div>

        <div className="mt-1.5 text-[13.5px] leading-snug text-slate-800">
          {route.length === 2 ? (
            <span className="inline-flex flex-wrap items-center gap-1.5">
              <span className="text-slate-500">{route[0]}</span>
              <ArrowRight className="h-3.5 w-3.5 text-slate-400" />
              <span className="font-semibold">{route[1]}</span>
            </span>
          ) : <span className="font-semibold">{route[0] || item.location}</span>}
        </div>

        {item.details && (
          <div className="mt-1.5">
            <p className={cn('whitespace-pre-line text-[12px] leading-relaxed text-slate-500', !open && long && 'line-clamp-2')}>{item.details}</p>
            {long && (
              <button type="button" onClick={() => setOpen(o => !o)} className="mt-0.5 text-[11px] font-semibold text-indigo-600 hover:underline">
                {open ? 'Show less' : 'Show details'}
              </button>
            )}
          </div>
        )}

        {(needsDriver || a?.guideName || a?.tourVendorName) && (
          <div className="mt-2 flex flex-wrap items-center gap-1.5 text-[11px]">
            {a?.driverName ? (
              <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2 py-0.5 font-medium text-emerald-700 ring-1 ring-emerald-200">
                <UserRound className="h-3 w-3" />{a.driverName}
                {a.driverPhone && <span className="inline-flex items-center gap-0.5 text-emerald-600/70"><Phone className="h-2.5 w-2.5" />{a.driverPhone}</span>}
                {(a.vehicleType || a.vehiclePlate) && <span className="text-emerald-600/70">· {[a.vehicleType, a.vehiclePlate].filter(Boolean).join(' ')}</span>}
              </span>
            ) : vendor ? (
              <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2 py-0.5 font-medium text-emerald-700 ring-1 ring-emerald-200"><Car className="h-3 w-3" />{vendor}</span>
            ) : needsDriver && !allocated(a) ? (
              <span className="inline-flex items-center gap-1 rounded-full bg-slate-50 px-2 py-0.5 font-medium text-slate-500 ring-1 ring-slate-200"><Car className="h-3 w-3" />Driver not allocated</span>
            ) : null}
            {a?.guideName && <span className="inline-flex items-center gap-1 rounded-full bg-sky-50 px-2 py-0.5 font-medium text-sky-700 ring-1 ring-sky-200"><Users className="h-3 w-3" />Guide {a.guideName}</span>}
            {a?.tourVendorName && <span className="inline-flex items-center gap-1 rounded-full bg-violet-50 px-2 py-0.5 font-medium text-violet-700 ring-1 ring-violet-200"><Store className="h-3 w-3" />{a.tourVendorName}</span>}
          </div>
        )}
      </div>
    </div>
  )
}

// ─── Panel ──────────────────────────────────────────────────────────────────

export interface AgendaViewerProps {
  row: QueueRow | null
  bookingRef: string
  mode: 'view' | 'edit'
  setMode: (m: 'view' | 'edit') => void
  /** Every seal state the card reports (first report = the current state). */
  onSealChange: (ref: string, sealed: boolean, byUser: boolean) => void
}

export default function AgendaViewer({ row, bookingRef, mode, setMode, onSealChange }: AgendaViewerProps) {
  const [items, setItems] = useState<Item[] | null>(null)
  const [booking, setBooking] = useState<BookingLite | null>(null)
  const [loading, setLoading] = useState(true)
  const [reloadKey, setReloadKey] = useState(0)
  const [activeDay, setActiveDay] = useState<string | null>(null)
  const scroller = useRef<HTMLDivElement>(null)

  const load = useCallback(async (ref: string, signal?: AbortSignal) => {
    setLoading(true)
    try {
      const [a, b] = await Promise.all([
        fetch(`/api/bookings/${encodeURIComponent(ref)}/agenda`, { signal, cache: 'no-store' }).then(r => r.json()).catch(() => null),
        fetch(`/api/bookings/${encodeURIComponent(ref)}`, { signal, cache: 'no-store' }).then(r => r.json()).catch(() => null),
      ])
      if (signal?.aborted) return
      const raw = (a?.success ? a.data?.items : []) as Record<string, unknown>[] ?? []
      setItems(raw.map(i => {
        const s = (k: string) => (typeof i[k] === 'string' ? i[k] as string : '')
        const serviceType = s('serviceType') || 'PVT_TRANSFER'
        return {
          id: s('id'), date: s('date').slice(0, 10), location: s('location'), fromPoint: s('fromPoint'), toPoint: s('toPoint'),
          details: s('details'), mealPlan: s('mealPlan'), meetingTime: s('meetingTime'), timeFrom: s('timeFrom'), timeTo: s('timeTo'),
          serviceType,
          isLeisure: resolveIsLeisure({ isLeisure: i.isLeisure as boolean | null, serviceType, location: s('location'), toPoint: s('toPoint'), details: s('details') }),
          isHotelOnly: i.isHotelOnly === true,
          assignment: (i.assignment as Assignment | null) ?? null,
        }
      }))
      setBooking(b?.success ? b.data as BookingLite : null)
    } finally {
      if (!signal?.aborted) setLoading(false)
    }
  }, [])

  useEffect(() => {
    const ctl = new AbortController()
    setItems(null); setBooking(null); setActiveDay(null)
    load(bookingRef, ctl.signal)
    scroller.current?.scrollTo({ top: 0 })
    return () => ctl.abort()
  }, [bookingRef, reloadKey, load])

  // Seal reports: the first one after a ref change is the current state, the
  // next ones are someone sliding.
  const sealSeen = useRef<{ ref: string; sealed: boolean } | null>(null)
  const handleSeal = useCallback((sealed: boolean) => {
    const prev = sealSeen.current
    const byUser = !!prev && prev.ref === bookingRef && prev.sealed !== sealed
    sealSeen.current = { ref: bookingRef, sealed }
    onSealChange(bookingRef, sealed, byUser)
  }, [bookingRef, onSealChange])

  const arrival = booking?.arrivalDate?.slice(0, 10) ?? row?.arrival ?? ''
  const departure = booking?.departureDate?.slice(0, 10) ?? row?.departure ?? ''

  const checks = useMemo(() => {
    if (!items || !arrival) return []
    return runChecks(
      items.map(i => ({
        date: i.date, serviceType: i.serviceType, meetingTime: i.meetingTime, timeFrom: i.timeFrom,
        isLeisure: i.isLeisure, isHotelOnly: i.isHotelOnly, driverAllocated: allocated(i.assignment),
        text: `${i.location} ${i.fromPoint} ${i.toPoint} ${i.details}`.toLowerCase(),
      })),
      {
        arrival, departure, hotelOnly: !!(booking?.hotelOnly || row?.hotelOnly),
        flights: (booking?.flights ?? []).map(f => ({ flightNo: f.flightNo, date: f.date?.slice(0, 10) })),
        stays: (booking?.accommodations ?? []).map(s => ({ checkIn: s.checkIn.slice(0, 10), checkOut: s.checkOut.slice(0, 10) })),
      },
    )
  }, [items, booking, arrival, departure, row?.hotelOnly])
  const flagged = useMemo(() => new Set(checks.filter(c => c.level === 'warn' || c.level === 'fail').flatMap(c => c.dates ?? [])), [checks])

  const days = useMemo(() => {
    if (!items) return []
    const dates = new Set<string>(arrival && departure ? tripDates(arrival, departure) : [])
    for (const i of items) dates.add(i.date)
    return Array.from(dates).sort().map((date, idx) => {
      const its = items.filter(i => i.date === date)
      const stay = (booking?.accommodations ?? []).find(s => s.checkIn.slice(0, 10) <= date && date < s.checkOut.slice(0, 10)) ?? null
      const flights = (booking?.flights ?? []).filter(f => f.date?.slice(0, 10) === date)
      return { date, idx: idx + 1, items: its, stay, flights }
    })
  }, [items, booking, arrival, departure])

  const jump = (date: string) => {
    setActiveDay(date)
    document.getElementById(`ac-day-${date}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' })
  }

  const stage = row ? stageOf(row) : null
  const allocatedCount = items?.filter(i => !i.isLeisure && !i.isHotelOnly && allocated(i.assignment)).length ?? 0
  const workingCount = items?.filter(i => !i.isLeisure && !i.isHotelOnly).length ?? 0

  return (
    <section className="flex h-full min-h-0 flex-col bg-gradient-to-b from-slate-50 to-white">
      {/* Hero */}
      <header className="relative border-b border-slate-200 bg-white px-5 pb-3 pt-4">
        <div className={cn('absolute inset-x-0 top-0 h-1',
          stage === 'confirmed' ? 'bg-gradient-to-r from-emerald-400 to-teal-400'
            : stage === 'no_agenda' ? 'bg-gradient-to-r from-rose-400 to-pink-400'
            : 'bg-gradient-to-r from-amber-300 to-orange-400')} />
        <div className="flex flex-wrap items-start gap-3">
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              {row?.country && <CountryFlag country={row.country as never} className="h-4 w-6 rounded-sm" />}
              <h2 className="font-mono text-xl font-bold tracking-tight text-slate-900">{bookingRef}</h2>
              {row?.isNumber && <span className="rounded-md bg-slate-100 px-1.5 py-0.5 font-mono text-[11px] text-slate-500">{row.isNumber}</span>}
              {stage && <span className={cn('rounded-full px-2 py-0.5 text-[11px] font-semibold ring-1', STAGE_META[stage].chip)}>{STAGE_META[stage].label}</span>}
              {row?.lastMinute && <span className="inline-flex items-center gap-0.5 rounded-full bg-orange-500 px-2 py-0.5 text-[10px] font-bold uppercase text-white"><Zap className="h-3 w-3" />Last minute · sold D-{row.leadDays}</span>}
              {row?.channel === 'B2C' && <span className="rounded-full bg-pink-50 px-2 py-0.5 text-[10px] font-bold text-pink-600 ring-1 ring-pink-200">B2C</span>}
            </div>
            <div className="mt-0.5 truncate text-[13px] text-slate-600">
              <span className="font-semibold text-slate-800">{row?.guest ?? '—'}</span>
              {row?.agent && <span className="text-slate-400"> · {row.agent}</span>}
              {row?.destination && <span className="text-slate-400"> · {row.destination}</span>}
            </div>
          </div>

          <div className="flex items-center gap-1.5">
            <div className="flex rounded-xl bg-slate-100 p-0.5">
              {(['view', 'edit'] as const).map(m => (
                <button key={m} type="button" onClick={() => { if (m === 'view' && mode === 'edit') setReloadKey(k => k + 1); setMode(m) }}
                  className={cn('inline-flex items-center gap-1 rounded-lg px-3 py-1.5 text-[12px] font-semibold transition',
                    mode === m ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-500 hover:text-slate-700')}>
                  {m === 'view' ? <Eye className="h-3.5 w-3.5" /> : <Pencil className="h-3.5 w-3.5" />}
                  {m === 'view' ? 'View' : 'Edit'}
                </button>
              ))}
            </div>
            <button type="button" title="Reload" onClick={() => setReloadKey(k => k + 1)}
              className="grid h-8 w-8 place-items-center rounded-lg border border-slate-200 bg-white text-slate-500 hover:bg-slate-50">
              <RefreshCw className={cn('h-3.5 w-3.5', loading && 'animate-spin')} />
            </button>
            <Link href={`/dashboard/bookings/${encodeURIComponent(bookingRef)}`} target="_blank" title="Open booking"
              className="grid h-8 w-8 place-items-center rounded-lg border border-slate-200 bg-white text-slate-500 hover:bg-slate-50">
              <FileText className="h-3.5 w-3.5" />
            </Link>
            <Link href={`/dashboard/bookings/${encodeURIComponent(bookingRef)}/agenda`} target="_blank" title="Open agenda page in a new tab"
              className="grid h-8 w-8 place-items-center rounded-lg border border-slate-200 bg-white text-slate-500 hover:bg-slate-50">
              <ExternalLink className="h-3.5 w-3.5" />
            </Link>
          </div>
        </div>

        {/* Key facts */}
        {row && (
          <div className="mt-3 grid grid-cols-3 gap-2 md:grid-cols-6">
            {[
              { k: 'Arrival', v: fmt(row.arrival, { weekday: 'short', day: '2-digit', month: 'short' }), s: dLabel(row.dMinus), hot: row.dMinus <= 3 && stage !== 'confirmed' },
              { k: 'Departure', v: fmt(row.departure, { weekday: 'short', day: '2-digit', month: 'short' }), s: `${row.nights} nights` },
              { k: 'Pax', v: row.pax, s: `${row.paxTotal} guests` },
              { k: 'Movements', v: String(items?.length ?? row.agendaItems), s: `${days.length || row.nights + 1} days` },
              { k: 'Drivers', v: workingCount ? `${allocatedCount}/${workingCount}` : '—', s: 'allocated' },
              { k: 'Country', v: COUNTRY_SHORT[row.country ?? ''] ?? '—', s: row.status.replace(/_/g, ' ').toLowerCase() },
            ].map(x => (
              <div key={x.k} className={cn('rounded-xl border px-2.5 py-1.5', x.hot ? 'border-rose-200 bg-rose-50' : 'border-slate-100 bg-slate-50/70')}>
                <div className="text-[9.5px] font-bold uppercase tracking-wider text-slate-400">{x.k}</div>
                <div className={cn('truncate text-[13px] font-bold', x.hot ? 'text-rose-700' : 'text-slate-800')}>{x.v}</div>
                <div className="truncate text-[10.5px] capitalize text-slate-500">{x.s}</div>
              </div>
            ))}
          </div>
        )}
      </header>

      {mode === 'edit' ? (
        <div className="flex min-h-0 flex-1 flex-col">
          <div className="flex items-center gap-2 border-b border-amber-200 bg-amber-50 px-4 py-2 text-[12px] text-amber-800">
            <Pencil className="h-3.5 w-3.5" />
            Full Movement Chart — every change saves there, exactly as on the agenda page.
            <button type="button" onClick={() => { setMode('view'); setReloadKey(k => k + 1) }}
              className="ml-auto rounded-lg bg-amber-600 px-3 py-1 text-[12px] font-semibold text-white hover:bg-amber-700">
              Done editing
            </button>
          </div>
          <iframe
            key={bookingRef}
            title={`Movement Chart ${bookingRef}`}
            src={`/embed/bookings/${encodeURIComponent(bookingRef)}/agenda`}
            className="min-h-0 w-full flex-1 border-0 bg-white"
          />
        </div>
      ) : (
        <>
          <div ref={scroller} className="min-h-0 flex-1 overflow-y-auto px-5 py-4">
            {loading && !items ? (
              <div className="space-y-3">
                <div className="h-16 animate-pulse rounded-2xl bg-slate-100" />
                {Array.from({ length: 4 }).map((_, i) => <div key={i} className="h-24 animate-pulse rounded-xl bg-slate-100" />)}
              </div>
            ) : (
              <div className="mx-auto max-w-4xl space-y-4">
                <ChecksCard checks={checks} />

                {/* Day ribbon */}
                {days.length > 0 && (
                  <div className="flex gap-1.5 overflow-x-auto pb-1">
                    {days.map(d => {
                      const leisure = d.items.length > 0 && d.items.every(i => i.isLeisure)
                      const empty = !d.items.length
                      return (
                        <button key={d.date} type="button" onClick={() => jump(d.date)}
                          className={cn('flex min-w-[64px] flex-col items-center rounded-xl border px-2 py-1.5 transition',
                            activeDay === d.date ? 'border-indigo-400 bg-indigo-600 text-white shadow' :
                              empty ? 'border-dashed border-rose-300 bg-rose-50 text-rose-600' :
                              flagged.has(d.date) ? 'border-amber-300 bg-amber-50 text-amber-800' :
                              leisure ? 'border-amber-200 bg-white text-amber-700' : 'border-slate-200 bg-white text-slate-700 hover:border-indigo-200')}>
                          <span className="text-[9.5px] font-bold uppercase opacity-70">Day {d.idx}</span>
                          <span className="text-[12px] font-bold">{fmt(d.date, { day: '2-digit', month: 'short' })}</span>
                          <span className="text-[9.5px] opacity-70">{empty ? 'empty' : leisure ? 'leisure' : `${d.items.length} mv`}</span>
                        </button>
                      )
                    })}
                  </div>
                )}

                {/* Timeline */}
                {!items?.length ? (
                  <div className="rounded-2xl border-2 border-dashed border-slate-200 bg-white px-6 py-12 text-center">
                    <div className="mx-auto grid h-14 w-14 place-items-center rounded-2xl bg-rose-50 text-rose-500">
                      {row?.agendaGen === 'running' ? <Loader2 className="h-7 w-7 animate-spin" /> : <Inbox className="h-7 w-7" />}
                    </div>
                    <div className="mt-3 text-base font-semibold text-slate-800">
                      {row?.agendaGen === 'running' ? 'The AI is building this agenda…' : 'No Movement Chart yet'}
                    </div>
                    <p className="mx-auto mt-1 max-w-md text-sm text-slate-500">
                      {row?.hotelOnly ? 'This is a Hotel Only file — it does not need an agenda.'
                        : 'Open the editor to build it by hand, upload a sheet or generate it with AI. It can be confirmed once it exists.'}
                    </p>
                    {!row?.hotelOnly && (
                      <button type="button" onClick={() => setMode('edit')}
                        className="mt-4 inline-flex items-center gap-1.5 rounded-xl bg-indigo-600 px-4 py-2 text-sm font-semibold text-white shadow-sm hover:bg-indigo-700">
                        <Wand2 className="h-4 w-4" /> Open editor
                      </button>
                    )}
                  </div>
                ) : (
                  <ol className="relative space-y-6">
                    {days.map(d => (
                      <li key={d.date} id={`ac-day-${d.date}`} className="scroll-mt-4">
                        <div className="mb-2 flex flex-wrap items-center gap-2">
                          <span className={cn('grid h-9 w-9 place-items-center rounded-xl text-[12px] font-bold shadow-sm',
                            flagged.has(d.date) ? 'bg-amber-500 text-white' : 'bg-slate-900 text-white')}>{d.idx}</span>
                          <div>
                            <div className="text-[13.5px] font-bold text-slate-900">{fmt(d.date, { weekday: 'long', day: '2-digit', month: 'long' })}</div>
                            <div className="flex flex-wrap items-center gap-x-2 text-[11px] text-slate-500">
                              {d.items[0]?.location && <span className="inline-flex items-center gap-0.5"><MapPin className="h-3 w-3" />{d.items[0].location}</span>}
                              {d.stay && <span className="inline-flex items-center gap-0.5"><Hotel className="h-3 w-3" />{d.stay.hotel}{d.stay.mealType ? ` · ${d.stay.mealType}` : ''}</span>}
                              {d.flights.map((f, i) => (
                                <span key={i} className="inline-flex items-center gap-0.5 font-medium text-indigo-600"><Plane className="h-3 w-3" />{f.flightNo} {f.fromApt}→{f.toApt} {to12h(f.depTime)}–{to12h(f.arrTime)}</span>
                              ))}
                            </div>
                          </div>
                        </div>
                        <div className="ml-4 space-y-2 border-l-2 border-dashed border-slate-200 pl-6">
                          {d.items.length ? d.items.map(i => <MovementCard key={i.id} item={i} />) : (
                            <div className="rounded-xl border border-dashed border-rose-200 bg-rose-50/60 px-4 py-3 text-[12px] text-rose-600">Nothing planned on this day.</div>
                          )}
                        </div>
                      </li>
                    ))}
                  </ol>
                )}

                <div className="pt-2">
                  <div className="mb-2 flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-slate-400">
                    <CalendarRange className="h-3.5 w-3.5" /> Guest delivery
                  </div>
                  <AgendaReleaseCard bookingRef={bookingRef} refreshKey={reloadKey} />
                </div>
              </div>
            )}
          </div>

          {/* Confirm dock */}
          <div className="border-t border-slate-200 bg-white/95 px-5 py-3 shadow-[0_-8px_24px_-12px_rgba(15,23,42,0.15)] backdrop-blur">
            <div className="mx-auto max-w-4xl">
              {!items?.length && !loading ? (
                <div className="flex items-center gap-2 rounded-xl bg-slate-50 px-4 py-3 text-[12.5px] text-slate-500">
                  <ShieldCheck className="h-4 w-4 text-slate-400" /> Confirming opens once the agenda has movements.
                </div>
              ) : (
                <AgendaSealCard key={bookingRef} bookingRef={bookingRef} refreshKey={reloadKey} onChange={handleSeal} />
              )}
            </div>
          </div>
        </>
      )}
    </section>
  )
}
