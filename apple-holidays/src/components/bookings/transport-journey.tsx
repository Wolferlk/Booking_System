'use client'

/**
 * The chauffeur trip behind an Aahaas B2C booking, in two places:
 *
 *   JourneyPanel        under "Vehicle & Driver": the trip drawn as a road, one
 *                       stretch per day, sized by the kilometres driven.
 *                       Opens minimised: a slim road and the price. Maximise,
 *                       or pick a day, for the stops, the drives and (P&L
 *                       readers) what the vehicle cost and why.
 *   TransportCostLines  under the Transport line of the Detailed P&L: the same
 *                       cost working in the statement's currency, adding up to
 *                       that line's own cost.
 *
 * Display only. Figures come ready-made from src/lib/transport-cost.ts.
 */
import { useMemo, useState, type ReactNode } from 'react'
import { AlertTriangle, Bus as Van, Flag, Maximize2, Minimize2, Moon, Mountain, Plane, Plus, Receipt, Repeat, Route } from 'lucide-react'
import { cn } from '@/lib/utils'
import {
  fmtKm, fmtMoney, shortDay, shortPlace,
  type CostKey, type CostPart, type TransportDay, type TransportJourney,
} from '@/lib/transport-cost'

/** Slides its content open and shut. Shut content is hidden from screen readers and find-in-page. */
export function Reveal({ open, children }: { open: boolean; children: ReactNode }) {
  return (
    <div
      aria-hidden={!open}
      className={cn('grid transition-all duration-300 ease-out motion-reduce:transition-none', open ? 'visible grid-rows-[1fr] opacity-100' : 'invisible grid-rows-[0fr] opacity-0')}
    >
      <div className="min-h-0 overflow-hidden">{children}</div>
    </div>
  )
}

export function SizeButton({ open, onToggle, what }: { open: boolean; onToggle: () => void; what: string }) {
  const Icon = open ? Minimize2 : Maximize2
  return (
    <button
      type="button"
      onClick={onToggle}
      aria-expanded={open}
      aria-label={`${open ? 'Minimise' : 'Maximise'} ${what}`}
      className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-sky-200 bg-white px-2.5 py-1.5 text-[11px] font-semibold text-sky-700 transition-colors hover:border-sky-400 hover:bg-sky-50"
    >
      <Icon className="h-3.5 w-3.5" /> {open ? 'Minimise' : 'Maximise'}
    </button>
  )
}

/** The cost bar on its own, for the minimised P&L section. */
function SlimBar({ parts }: { parts: CostPart[] }) {
  return (
    <div className="flex h-1.5 gap-[2px] overflow-hidden rounded" aria-hidden="true">
      {parts.map((p) => <div key={p.key} title={p.label} style={{ flexGrow: Math.max(0, p.amount), flexBasis: 0, minWidth: 2, background: HUE[p.key] }} />)}
    </div>
  )
}

/** One fixed colour per charge, so a colour means the same thing on every booking. */
const HUE: Record<CostKey, string> = {
  km: '#257de0',
  zone: '#f47230',
  season: '#00b894',
  bata: '#f2a600',
  night: '#ee7fac',
  airport: '#008a17',
  highway: '#6a4ce2',
  other: '#94a3b8',
}

// ─── Cost bar + its working ──────────────────────────────────────────────────

function CostWorking({ parts, code, digits, factor = 1 }: { parts: CostPart[]; code: string; digits: number; factor?: number }) {
  const [hot, setHot] = useState<CostKey | null>(null)
  const total = parts.reduce((a, p) => a + Math.max(0, p.amount), 0) || 1
  const pct = (p: CostPart) => (Math.max(0, p.amount) / total) * 100
  return (
    <div onMouseLeave={() => setHot(null)}>
      <div className="flex h-3 gap-[2px] overflow-hidden rounded" aria-hidden="true">
        {parts.map((p) => (
          <div
            key={p.key}
            onMouseEnter={() => setHot(p.key)}
            title={`${p.label}: ${fmtMoney(p.amount * factor, code, digits)} (${pct(p).toFixed(1)}%)`}
            className="h-full transition-opacity"
            style={{ width: `${pct(p)}%`, minWidth: 3, background: HUE[p.key], opacity: hot && hot !== p.key ? 0.25 : 1 }}
          />
        ))}
      </div>
      <ul className="mt-2">
        {parts.map((p) => (
          <li
            key={p.key}
            onMouseEnter={() => setHot(p.key)}
            className={cn('flex items-start gap-2.5 rounded-lg px-2 py-1.5 transition-colors', hot === p.key && 'bg-slate-100')}
          >
            <span className="mt-1 h-2.5 w-2.5 shrink-0 rounded-sm" style={{ background: HUE[p.key] }} />
            <div className="min-w-0 flex-1">
              <p className="text-xs font-semibold text-slate-800">{p.label}</p>
              <p className="text-[11px] leading-snug text-slate-500">{p.why}</p>
            </div>
            <div className="shrink-0 text-right">
              <p className="text-xs font-semibold tabular-nums text-slate-900">{fmtMoney(p.amount * factor, code, digits)}</p>
              <p className="text-[10px] tabular-nums text-slate-500">{pct(p).toFixed(1)}%</p>
            </div>
          </li>
        ))}
      </ul>
    </div>
  )
}

function SumLine({ label, value, strong }: { label: string; value: string; strong?: boolean }) {
  return (
    <div className={cn('flex justify-between gap-4 px-2 py-1 text-xs', strong ? 'font-bold text-slate-900' : 'text-slate-600')}>
      <span>{label}</span>
      <span className="tabular-nums">{value}</span>
    </div>
  )
}

function Checks({ items }: { items: string[] }) {
  if (!items.length) return null
  return (
    <div className="flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-[11px] text-amber-800">
      <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
      <div>
        <p className="font-semibold">{items.length} thing{items.length === 1 ? '' : 's'} to check</p>
        {items.map((t) => <p key={t}>{t}</p>)}
      </div>
    </div>
  )
}

// ─── The road ────────────────────────────────────────────────────────────────

const touchesAirport = (d: TransportDay) => d.stops.some((s) => s.kind === 'drive' && /\bairport\b/i.test(`${s.from} ${s.to}`))
const climbs = (d: TransportDay) => d.stops.some((s) => s.multiplier > 1 && /hill/i.test(s.zone ?? ''))

/** Today's date where the trip is driven. */
const colomboToday = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Colombo' })

function Road({ days, picked, open, onPick }: { days: TransportDay[]; picked: string | null; open: boolean; onPick: (date: string | null) => void }) {
  const today = colomboToday()
  const here = days.find((d) => d.date === today)?.date ?? null
  const done = (d: TransportDay) => d.date < today
  return (
    <div className="overflow-x-auto pb-1">
      <div className="flex min-w-full">
        {days.map((d, i) => {
          const on = picked === d.date
          return (
            <button
              key={d.date}
              type="button"
              onClick={() => onPick(on ? null : d.date)}
              aria-expanded={on}
              title={`Day ${d.day}: ${d.to ? `${shortPlace(d.to)}, ` : ''}${fmtKm(d.km)}. Show the drives`}
              className={cn('group flex flex-col items-stretch justify-start text-left focus:outline-none', open ? 'min-w-[112px]' : 'min-w-[84px]')}
              style={{ flexGrow: Math.max(1, d.km), flexBasis: 0 }}
            >
              <span className="flex items-baseline gap-1.5 px-1.5">
                <span className="text-[11px] font-bold text-slate-800">Day {d.day}</span>
                <span className="text-[10px] text-slate-500">{shortDay(d.date)}</span>
              </span>
              {/* tarmac */}
              <span
                className={cn(
                  'relative mt-1 flex items-center transition-all duration-300 motion-reduce:transition-none group-focus-visible:ring-2 group-focus-visible:ring-sky-400',
                  open ? 'h-7' : 'h-5',
                  i === 0 && 'rounded-l-full', i === days.length - 1 && 'rounded-r-full',
                  on ? 'bg-sky-700' : done(d) ? 'bg-slate-400' : 'bg-slate-700 group-hover:bg-slate-600',
                )}
              >
                <span className="absolute inset-x-0 top-1/2 border-t-2 border-dashed border-white/40" />
                {i > 0 && <span className="absolute inset-y-0 left-0 w-0.5 bg-white" />}
                <span className={cn('relative mx-auto flex items-center gap-1 rounded-full px-1.5 py-0.5 text-[10px] font-bold tabular-nums text-white', on ? 'bg-sky-700' : done(d) ? 'bg-slate-500' : 'bg-slate-700')}>
                  {here === d.date && <Van className="h-3.5 w-3.5 text-amber-300" />}
                  {fmtKm(d.km)}
                </span>
              </span>
              <Reveal open={open}>
              <span className="mt-1 block px-1.5">
                <span className="flex items-center gap-1 text-[11px] text-slate-700">
                  {d.overnight ? <Moon className="h-3 w-3 shrink-0 text-indigo-500" /> : <Flag className="h-3 w-3 shrink-0 text-emerald-600" />}
                  <span className="line-clamp-2 min-w-0 leading-tight" title={d.to ?? undefined}>{d.to ? shortPlace(d.to) : 'In town'}</span>
                </span>
                <span className="mt-0.5 flex items-center gap-1.5 text-[10px] text-slate-500">
                  {here === d.date && <span className="font-semibold text-amber-700">Today</span>}
                  {touchesAirport(d) && <Plane className="h-3 w-3" aria-label="Airport run" />}
                  {climbs(d) && <Mountain className="h-3 w-3" aria-label="Hill country" />}
                  {d.stops.length} {d.stops.length === 1 ? 'leg' : 'legs'}
                </span>
              </span>
              </Reveal>
            </button>
          )
        })}
      </div>
    </div>
  )
}

function DayDrives({ d }: { d: TransportDay }) {
  return (
    <div className="rounded-lg border border-sky-200 bg-white px-3 py-2">
      <p className="mb-1 text-[11px] font-semibold text-slate-700">Day {d.day} · {shortDay(d.date)} · {fmtKm(d.km)}</p>
      <ul className="divide-y divide-slate-100">
        {d.stops.map((s, i) => (
          <li key={i} className="flex items-center gap-2 py-1 text-[11px]">
            {s.kind === 'tour' ? <Repeat className="h-3 w-3 shrink-0 text-slate-400" />
              : s.kind === 'extra' ? <Plus className="h-3 w-3 shrink-0 text-slate-400" />
                : <Route className="h-3 w-3 shrink-0 text-slate-400" />}
            <span className="min-w-0 flex-1 text-slate-700">
              {s.kind === 'extra' ? 'Extra kilometres added by the desk' : s.kind === 'tour' ? s.from : `${shortPlace(s.from)} → ${shortPlace(s.to)}`}
              {s.approximate && <span className="ml-1 text-amber-700">(to the town)</span>}
            </span>
            {s.multiplier > 1 && (
              <span className="shrink-0 rounded-full border border-orange-200 bg-orange-50 px-1.5 text-[10px] font-semibold text-orange-800">
                {s.zone ?? 'Zone'} +{Math.round((s.multiplier - 1) * 100)}%
              </span>
            )}
            <span className="w-16 shrink-0 text-right tabular-nums text-slate-900">{s.km == null ? '—' : fmtKm(s.km)}</span>
          </li>
        ))}
      </ul>
    </div>
  )
}

// ─── Under "Vehicle & Driver" ────────────────────────────────────────────────

export function JourneyPanel({ journey: j }: { journey: TransportJourney }) {
  const [picked, setPicked] = useState<string | null>(null)
  const [open, setOpen] = useState(false)
  // Picking a day on the slim road opens the full view on that day.
  const pick = (date: string | null) => { setPicked(date); if (date) setOpen(true) }
  const toggle = () => { if (open) setPicked(null); setOpen(!open) }
  const day = j.days.find((d) => d.date === picked) ?? null
  const c = j.costs
  const cur = j.currency
  const nDays = j.days.length ? j.days[j.days.length - 1].day : 0

  const facts = [
    j.measuredKm ? `${fmtKm(j.measuredKm)}${j.extraKm ? ` + ${fmtKm(j.extraKm)} extra` : ''}` : null,
    nDays ? `${nDays} day${nDays === 1 ? '' : 's'}` : null,
    j.driverNights ? `${j.driverNights} driver night${j.driverNights === 1 ? '' : 's'}` : null,
    j.airportRuns ? `${j.airportRuns} airport run${j.airportRuns === 1 ? '' : 's'}` : null,
    j.highwayDrives ? `${j.highwayDrives} highway drive${j.highwayDrives === 1 ? '' : 's'}` : null,
    j.pax ? `${j.pax} traveller${j.pax === 1 ? '' : 's'}` : null,
    `store trip #${j.bookingId}`,
  ].filter(Boolean).join(' · ')

  if (!j.days.length && !c) return null

  return (
    <section className="space-y-3 border-t border-sky-100 px-4 py-3" aria-label="Trip route and vehicle cost">
      <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-1">
        <div className="min-w-0">
          <p className="flex items-center gap-1.5 text-sm font-semibold text-slate-800">
            <Van className="h-4 w-4 text-sky-600" /> The road for this trip
          </p>
          <p className="text-[11px] text-slate-500">{facts}</p>
        </div>
        <div className="flex items-center gap-3">
          {!open && j.checks.length > 0 && (
            <span className="inline-flex items-center gap-1 rounded-full border border-amber-200 bg-amber-50 px-2 py-0.5 text-[10px] font-semibold text-amber-800" title={j.checks.join('\n')}>
              <AlertTriangle className="h-3 w-3" /> {j.checks.length} to check
            </span>
          )}
          {c && (
            <div className="text-right">
              <p className="text-sm font-bold leading-tight tabular-nums text-slate-900">{fmtMoney(c.total, cur)}</p>
              <p className="text-[10px] text-slate-500">{c.marginPct}% margin</p>
            </div>
          )}
          <SizeButton open={open} onToggle={toggle} what="the trip route and cost" />
        </div>
      </div>

      {j.days.length > 0 && <Road days={j.days} picked={picked} open={open} onPick={pick} />}
      <Reveal open={open}>
      <div className="space-y-3">
      {day && <DayDrives d={day} />}

      {c && (
        <div className="rounded-xl border border-slate-200 bg-white p-3">
          <CostWorking parts={c.parts} code={cur} digits={0} />
          <div className="mt-1 border-t border-slate-200 pt-1">
            <SumLine label="Cost" value={fmtMoney(c.net, cur)} strong />
            <SumLine label={`Margin · ${c.marginPct}%`} value={fmtMoney(c.margin, cur)} />
            {c.tax > 0 && <SumLine label="Tax" value={fmtMoney(c.tax, cur)} />}
            <SumLine label="Selling price" value={fmtMoney(c.total, cur)} strong />
          </div>
          {!!j.chargedKm && c.net > 0 && (
            <p className="mt-1 px-2 text-[11px] text-slate-500">
              All in, the vehicle costs {fmtMoney(c.net / j.chargedKm, cur)} a km
              {nDays > 1 ? `, ${fmtMoney(c.net / nDays, cur)} a day` : ''}
              {j.pax > 1 ? `, ${fmtMoney(c.net / j.pax, cur)} a traveller` : ''}.
            </p>
          )}
        </div>
      )}

      <Checks items={j.checks} />
      </div>
      </Reveal>
    </section>
  )
}

// ─── Under the Transport line of the Detailed P&L ────────────────────────────

export function TransportCostLines({ journey: j, code, cost, sale, profit }: {
  journey: TransportJourney
  /** The statement's currency, and this line's own totals in it. */
  code: string
  cost: number
  sale: number
  profit: number
}) {
  const [open, setOpen] = useState(false)
  const c = j.costs
  // The statement restates the store's price at the order-time rate; the same
  // step is applied to every charge, so the rows add up to the line above.
  const factor = useMemo(() => (c && c.net > 0 && cost > 0 ? cost / c.net : null), [c, cost])
  if (!c || factor == null || !c.parts.length) return null
  return (
    <div className="border-l-4 border-sky-300 bg-slate-50 px-4 py-2.5">
      <div className="flex flex-wrap items-center gap-2">
        <Receipt className="h-3.5 w-3.5 text-sky-600" />
        <span className="text-xs font-semibold text-slate-800">What makes up this cost</span>
        <span className="min-w-0 flex-1 text-[11px] text-slate-500">
          {j.chargedKm ? `${fmtKm(j.chargedKm)} · ` : ''}{j.vehicle} · store price {fmtMoney(c.net, j.currency, 2)}
        </span>
        <SizeButton open={open} onToggle={() => setOpen(!open)} what="the cost breakdown" />
      </div>
      {!open && <div className="mt-2 max-w-4xl"><SlimBar parts={c.parts} /></div>}
      <Reveal open={open}>
        <div className="mt-2.5 max-w-4xl space-y-2">
          <CostWorking parts={c.parts} code={code} digits={2} factor={factor} />
          <div className="border-t border-slate-200 pt-1">
            <SumLine label="Cost" value={fmtMoney(cost, code, 2)} strong />
            <SumLine label="Line profit" value={fmtMoney(profit, code, 2)} />
            <SumLine label="Sale" value={fmtMoney(sale, code, 2)} strong />
          </div>
          <p className="px-2 text-[11px] text-slate-500">
            {code === j.currency
              ? 'Amounts are at this P&L\'s order-time rate, so they can differ by a few cents or rupees from the store prices in the notes.'
              : `Amounts are in ${code} at this P&L's order-time rate; the notes under each charge are store prices in ${j.currency}.`}
          </p>
          <Checks items={j.checks} />
        </div>
      </Reveal>
    </div>
  )
}
