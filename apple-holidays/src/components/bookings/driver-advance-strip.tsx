'use client'

/**
 * The driver's envelope, on the "Vehicle & Driver" card: what the driver leaves
 * with, what has been handed over and what is left for after the tour.
 *
 * Opens minimised (figures and one bar). Maximise for how the envelope was
 * worked out and each payment. Accounts' figures, read-only, loaded on their
 * own so a slow Accounts never holds up the rest of the card.
 */
import { useEffect, useState } from 'react'
import { AlertTriangle, Banknote, Clock } from 'lucide-react'
import { cn, readApiResponse } from '@/lib/utils'
import { freshness, lkr, money, type DriverAdvanceStage } from '@/lib/driver-advance'
import type { BookingDriverAdvance, BookingDriverAdvanceAnswer } from '@/lib/booking-driver-advance'
import { Reveal, SizeButton } from '@/components/bookings/transport-journey'
import { shortDay } from '@/lib/transport-cost'

const STAGE: Record<DriverAdvanceStage, { label: string; tone: string }> = {
  advance_due: { label: 'Advance due', tone: 'border-indigo-200 bg-indigo-50 text-indigo-700' },
  rest_due: { label: 'Advance paid · rest due', tone: 'border-sky-200 bg-sky-50 text-sky-700' },
  settled: { label: 'Settled', tone: 'border-emerald-200 bg-emerald-50 text-emerald-700' },
  empty: { label: 'Nothing due', tone: 'border-slate-200 bg-slate-50 text-slate-600' },
}

/** Older than this and the figure may have moved on in Accounts. */
const STALE_MS = 6 * 60 * 60 * 1000

function Figure({ label, value, rate, dot }: { label: string; value: number; rate: number | null; dot?: string }) {
  return (
    <div>
      <p className="flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wide text-slate-500">
        {dot && <span className={cn('h-2 w-2 rounded-sm', dot)} />}{label}
      </p>
      <p className="text-xs font-bold tabular-nums text-slate-900">{lkr(value)}</p>
      {rate ? <p className="text-[10px] tabular-nums text-slate-500">{money(value / rate)}</p> : null}
    </div>
  )
}

function Envelope({ a }: { a: BookingDriverAdvance }) {
  const [open, setOpen] = useState(false)
  const stage = STAGE[a.stage]
  const whole = Math.max(a.inScope, a.paid + a.toHand + a.rest) || 1
  const share = (v: number) => `${(v / whole) * 100}%`
  const age = a.computedAt ? Date.now() - new Date(a.computedAt).getTime() : 0
  // Nothing left to hand over on a settled trip, so its age does not matter.
  const stale = a.source === 'apple' && a.stage !== 'settled' && age > STALE_MS
  const rounded = a.exact != null && !a.override && Math.abs(a.exact - a.amount) >= 0.01

  return (
    <section className="border-t border-sky-100 px-4 py-3" aria-label="Driver advance">
      <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
        <div className="flex min-w-0 items-start gap-3">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-indigo-50 text-indigo-600">
            <Banknote className="h-4 w-4" />
          </div>
          <div className="min-w-0">
            <p className="flex flex-wrap items-center gap-2">
              <span className="text-xs font-semibold text-slate-600">Driver advance</span>
              <span className="text-base font-bold leading-none tabular-nums text-slate-900">{lkr(a.amount)}</span>
              <span className={cn('rounded-full border px-1.5 py-0.5 text-[10px] font-semibold', stage.tone)}>{stage.label}</span>
              {a.cancelled && <span className="rounded-full border border-red-200 bg-red-50 px-1.5 py-0.5 text-[10px] font-semibold text-red-700">Cancelled in Accounts</span>}
              {a.awaitingApproval && <span className="rounded-full border border-amber-200 bg-amber-50 px-1.5 py-0.5 text-[10px] font-semibold text-amber-800">P&amp;L not approved</span>}
            </p>
            <p className="mt-1 text-[11px] text-slate-500">
              {[a.rate ? money(a.amount / a.rate) : null, a.payee ? `to ${a.payee}` : null, a.rate ? `USD 1 = LKR ${a.rate.toFixed(2)}` : null].filter(Boolean).join(' · ')}
            </p>
          </div>
        </div>
        <SizeButton open={open} onToggle={() => setOpen(!open)} what="the driver advance" />
      </div>

      {/* The whole tour's driver money: handed over, still in the envelope, after the tour. */}
      <div className="mt-2.5 flex h-2 gap-[2px] overflow-hidden rounded bg-slate-100" aria-hidden="true">
        {a.paid > 0 && <div className="bg-emerald-600" style={{ width: share(a.paid) }} title={`Paid ${lkr(a.paid)}`} />}
        {a.toHand > 0 && <div className="bg-indigo-500" style={{ width: share(a.toHand) }} title={`To hand over now ${lkr(a.toHand)}`} />}
        {a.rest > 0 && <div className="bg-slate-300" style={{ width: share(a.rest) }} title={`After the tour ${lkr(a.rest)}`} />}
      </div>
      <div className="mt-2 grid grid-cols-2 gap-x-6 gap-y-2 sm:grid-cols-4">
        <Figure label="Paid" value={a.paid} rate={a.rate} dot="bg-emerald-600" />
        <Figure label="To hand over" value={a.toHand} rate={a.rate} dot="bg-indigo-500" />
        <Figure label="Rest after tour" value={a.rest} rate={a.rate} dot="bg-slate-300" />
        <Figure label="In scope" value={a.inScope} rate={a.rate} />
      </div>

      {stale && (
        <p className="mt-2 flex items-center gap-1.5 text-[11px] text-amber-800">
          <AlertTriangle className="h-3 w-3 shrink-0" /> Accounts last worked this out {freshness(a.computedAt)}. Check there before handing over cash.
        </p>
      )}

      <Reveal open={open}>
        <div className="mt-3 rounded-xl border border-slate-200 bg-white p-3 text-xs">
          <p className="mb-1 text-[10px] font-semibold uppercase tracking-wide text-slate-500">How the advance was worked out</p>
          {a.sections.length === 0 && <p className="text-slate-500">Accounts did not record the working.</p>}
          {a.sections.map((s) => (
            <div key={s.label} className="flex justify-between gap-4 py-1">
              <span className="text-slate-700">{s.label}{s.note && <span className="text-slate-500"> · {s.note}</span>}</span>
              <span className="shrink-0 font-semibold tabular-nums text-slate-900">{lkr(s.amount)}</span>
            </div>
          ))}
          <div className="flex justify-between gap-4 border-t border-slate-200 pt-1.5 font-bold text-slate-900">
            <span>Driver advance{rounded && <span className="font-normal text-slate-500"> · rounded into notes</span>}{a.override && <span className="font-normal text-slate-500"> · set by hand{a.override.by ? ` by ${a.override.by}` : ''}{a.override.reason ? `: ${a.override.reason}` : ''}</span>}</span>
            <span className="shrink-0 tabular-nums">{lkr(a.amount)}</span>
          </div>

          <p className="mb-1 mt-3 text-[10px] font-semibold uppercase tracking-wide text-slate-500">Payments</p>
          {a.payments.length === 0
            ? <p className="text-slate-500">{a.paid > 0 ? 'Paid in Accounts, without a driver payment entry.' : 'Nothing handed over yet.'}</p>
            : a.payments.map((p, i) => (
              <div key={i} className="flex justify-between gap-4 py-1">
                <span className="text-slate-700">{p.stage}<span className="text-slate-500">{[p.date ? shortDay(p.date) : null, p.reference].filter(Boolean).map((t) => ` · ${t}`).join('')}</span></span>
                <span className="shrink-0 font-semibold tabular-nums text-slate-900">{lkr(p.amount)}</span>
              </div>
            ))}

          {a.computedAt && !stale && (
            <p className="mt-2 flex items-center gap-1 text-[10px] text-slate-500"><Clock className="h-3 w-3" /> From Accounts, worked out {freshness(a.computedAt)}</p>
          )}
        </div>
      </Reveal>
    </section>
  )
}

export default function DriverAdvanceStrip({ bookingRef, refreshKey = 0 }: { bookingRef: string; refreshKey?: number }) {
  const [answer, setAnswer] = useState<BookingDriverAdvanceAnswer | null>(null)

  useEffect(() => {
    let live = true
    fetch(`/api/bookings/${encodeURIComponent(bookingRef)}/driver-advance`)
      .then((res) => readApiResponse<BookingDriverAdvanceAnswer>(res))
      .then((json) => {
        if (!live) return
        // Not allowed to see it: say nothing. Anything else that failed is worth a line.
        if (json.success && json.data) setAnswer(json.data)
        else setAnswer({ advance: null, message: /forbidden|unauthorized/i.test(json.error ?? '') ? null : json.error ?? null })
      })
      .catch(() => { if (live) setAnswer({ advance: null, message: 'The driver advance could not be loaded.' }) })
    return () => { live = false }
  }, [bookingRef, refreshKey])

  if (answer?.advance) return <Envelope a={answer.advance} />
  if (!answer?.message) return null
  return (
    <p className="flex items-center gap-1.5 border-t border-sky-100 px-4 py-2 text-[11px] text-slate-500">
      <Banknote className="h-3.5 w-3.5" /> Driver advance: {answer.message}
    </p>
  )
}
