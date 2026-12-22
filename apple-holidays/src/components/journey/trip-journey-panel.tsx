'use client'

/**
 * Trip Journey panel — the booking page's view of the new flow:
 *   Confirmed → Reconfirmed → QC1 → QC2 → Ready for Trip → On Ground → Feedback → Completed
 *
 * Every step is worked out from what really happened (see lib/trip-journey.ts).
 * The only thing this panel writes is a manual mark, for work done outside the
 * system (a phone reconfirmation, an agenda sent from a personal WhatsApp …).
 * It never changes the classic status and never messages the guest.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import { toast } from 'sonner'
import { Route, ArrowRight, RefreshCw, Undo2, Hand, AlertTriangle, UserCheck } from 'lucide-react'
import { cn, readApiResponse } from '@/lib/utils'
import { MARK_LABELS, type JourneyGate, type MarkKind, type TripJourney } from '@/lib/trip-journey'
import { GATE_STYLE, GateIcon, StageChip, fmtDay, fmtWhen } from './journey-ui'

interface Payload {
  journey: TripJourney | null
  marks: Partial<Record<MarkKind, { by: string; at: string; how: string; note?: string | null }>>
  canManage: boolean
  me: string
}

const HOW_OPTIONS: Record<MarkKind, string[]> = {
  confirmed: ['By hand'],
  reconfirmed: ['By hand · phone', 'By hand · WhatsApp', 'By hand · email', 'Via the agent'],
  agendaSent: ['WhatsApp (by hand)', 'Email (by hand)', 'Sent to the agent', 'Given in person'],
  portalSent: ['WhatsApp (by hand)', 'Sent to the agent'],
}

export default function TripJourneyPanel({ bookingRef, reloadKey, onJourney }: {
  bookingRef: string
  reloadKey?: number
  /** Gets every loaded journey — the booking page's Operation Checklist reads QC1 / QC2 from it. */
  onJourney?: (journey: TripJourney | null) => void
}) {
  const [data, setData] = useState<Payload | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [open, setOpen] = useState<number | null>(null)
  const [marking, setMarking] = useState<MarkKind | null>(null)
  const [how, setHow] = useState('')
  const [note, setNote] = useState('')
  const [saving, setSaving] = useState(false)

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const res = await fetch(`/api/bookings/${encodeURIComponent(bookingRef)}/journey`, { cache: 'no-store' })
      const j = await readApiResponse<Payload>(res)
      if (!j.success || !j.data) throw new Error(j.error ?? 'Could not load the journey')
      setData(j.data)
      setError(null)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not load the journey')
    } finally {
      setLoading(false)
    }
  }, [bookingRef])

  useEffect(() => { void load() }, [load, reloadKey])

  const journey = data?.journey ?? null
  const onJourneyRef = useRef(onJourney)
  onJourneyRef.current = onJourney
  useEffect(() => { if (data) onJourneyRef.current?.(data.journey ?? null) }, [data])
  // Open the step being worked on, the first time the journey arrives.
  useEffect(() => {
    if (journey && open === null) setOpen(journey.focus >= 0 ? journey.focus : null)
  }, [journey, open])

  const startMark = (kind: MarkKind) => {
    setMarking(kind)
    setHow(HOW_OPTIONS[kind][0])
    setNote('')
  }

  const submit = async (kind: MarkKind, action: 'mark' | 'unmark') => {
    setSaving(true)
    try {
      const res = await fetch(`/api/bookings/${encodeURIComponent(bookingRef)}/journey`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ kind, action, how, note }),
      })
      const j = await readApiResponse<Payload>(res)
      if (!j.success || !j.data) throw new Error(j.error ?? 'Could not save')
      setData(j.data)
      setMarking(null)
      toast.success(action === 'mark' ? `${MARK_LABELS[kind]} — recorded` : 'Mark removed')
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Could not save')
    } finally {
      setSaving(false)
    }
  }

  if (!journey) {
    return (
      <div className="rounded-2xl border border-slate-200 bg-white p-4 text-sm text-slate-500">
        <span className="inline-flex items-center gap-2 font-semibold text-slate-700"><Route className="h-4 w-4 text-indigo-600" /> Trip Journey</span>
        <span className="ml-3">{loading ? 'Working out the journey…' : error ?? 'No journey'}</span>
        {error && <button onClick={() => void load()} className="ml-3 text-indigo-600 underline">Try again</button>}
      </div>
    )
  }

  const gate: JourneyGate | null = open !== null ? journey.gates[open] ?? null : null
  const markOf = (k: MarkKind | null) => (k ? data?.marks[k] : undefined)

  return (
    <div className="overflow-hidden rounded-2xl border border-indigo-100 bg-white shadow-sm">
      {/* Header */}
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 border-b border-slate-100 bg-gradient-to-r from-indigo-50 via-white to-white px-4 py-3">
        <span className="inline-flex items-center gap-2 text-sm font-bold text-slate-800">
          <Route className="h-4 w-4 text-indigo-600" /> Trip Journey
        </span>
        <StageChip stage={journey.stage} label={journey.stageLabel} className="text-xs" />
        {journey.confirmedBy && (
          <span className="inline-flex items-center gap-1 text-[11px] text-slate-500" title={journey.confirmedBy.detail ?? undefined}>
            <UserCheck className="h-3.5 w-3.5 text-blue-500" /> Confirmed by <b className="text-slate-700">{journey.confirmedBy.by ?? 'staff'}</b> · {fmtWhen(journey.confirmedBy.at)}
          </span>
        )}
        <span className="text-[11px] text-slate-500">
          {journey.daysToArrival > 0 ? `Arrives in ${journey.daysToArrival} day${journey.daysToArrival === 1 ? '' : 's'}`
            : journey.onGround ? 'On the ground now' : 'Trip over'}
        </span>
        {journey.lateCount > 0 && (
          <span className="rounded-full border border-red-200 bg-red-50 px-2 py-0.5 text-[11px] font-semibold text-red-700">{journey.lateCount} late</span>
        )}
        {journey.isTest && <span className="rounded-full border border-slate-300 bg-slate-100 px-2 py-0.5 text-[11px] font-semibold text-slate-600">Test booking</span>}
        <button onClick={() => void load()} className="ml-auto inline-flex items-center gap-1 text-[11px] text-slate-500 hover:text-indigo-600" title="Recheck now">
          <RefreshCw className={cn('h-3.5 w-3.5', loading && 'animate-spin')} /> Recheck
        </button>
      </div>

      {/* Stepper */}
      <div className="overflow-x-auto px-3 pt-3">
        <ol className="flex min-w-[760px] items-start">
          {journey.gates.map((g, i) => {
            const st = GATE_STYLE[g.state]
            const last = i === journey.gates.length - 1
            return (
              <li key={g.key} className="relative flex flex-1 flex-col items-center">
                {!last && (
                  <span aria-hidden className={cn('absolute left-1/2 top-[15px] h-0.5 w-full',
                    g.state === 'done' || g.state === 'na' ? 'bg-emerald-300' : 'bg-slate-200')} />
                )}
                <button
                  onClick={() => setOpen(open === i ? null : i)}
                  className={cn('relative z-10 flex h-8 w-8 items-center justify-center rounded-full border-2 bg-white transition',
                    st.ring, open === i && 'ring-4 ring-indigo-100', i === journey.focus && 'scale-110')}
                  title={`${g.label} — ${st.label}`}
                >
                  <GateIcon state={g.state} />
                </button>
                <button onClick={() => setOpen(open === i ? null : i)} className="mt-1.5 px-1 text-center">
                  <span className={cn('block text-[11px] font-semibold leading-tight', open === i ? 'text-indigo-700' : 'text-slate-700')}>{g.label}</span>
                  <span className={cn('block text-[10px] leading-tight', st.text)}>
                    {g.state === 'done' && g.evidence[0] ? fmtDay(g.evidence[0].at) : st.label}
                  </span>
                </button>
              </li>
            )
          })}
        </ol>
      </div>

      {/* Next action + warnings */}
      <div className="space-y-2 px-4 pb-1 pt-3">
        {journey.next && (
          <div className="flex flex-wrap items-center gap-2 rounded-xl border border-indigo-100 bg-indigo-50/60 px-3 py-2 text-xs">
            <ArrowRight className="h-4 w-4 text-indigo-600" />
            <span className="font-semibold text-indigo-900">Next:</span>
            <span className="text-indigo-900">{journey.next.text}</span>
            <span className="ml-auto flex gap-1.5">
              {journey.next.href && (
                <Link href={journey.next.href} className="rounded-lg border border-indigo-200 bg-white px-2 py-1 font-semibold text-indigo-700 hover:bg-indigo-50">Open</Link>
              )}
              {journey.next.mark && !markOf(journey.next.mark) && (
                <button onClick={() => { setOpen(journey.focus); startMark(journey.next!.mark!) }}
                  className="rounded-lg bg-indigo-600 px-2 py-1 font-semibold text-white hover:bg-indigo-700">
                  {journey.next.mark === 'confirmed' ? 'Confirm booking' : 'Mark done'}
                </button>
              )}
            </span>
          </div>
        )}
        {journey.warnings.map(w => (
          <div key={w} className="flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50 px-3 py-1.5 text-xs text-amber-900">
            <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-600" /> {w}
          </div>
        ))}
      </div>

      {/* Selected step */}
      {gate && (
        <div className="m-4 mt-2 rounded-xl border border-slate-200 bg-slate-50 p-3 text-xs">
          <div className="flex flex-wrap items-center gap-2">
            <GateIcon state={gate.state} />
            <span className="text-sm font-bold text-slate-800">{gate.label}</span>
            <span className={cn('rounded-full px-2 py-0.5 text-[10px] font-semibold', GATE_STYLE[gate.state].text, 'bg-white border border-slate-200')}>{GATE_STYLE[gate.state].label}</span>
            {gate.due && ['open', 'late', 'met'].includes(gate.state) && (
              <span className={cn('text-[11px]', gate.state === 'late' ? 'font-semibold text-red-600' : 'text-slate-500')}>
                Due {gate.key === 'confirmed' ? fmtWhen(gate.due) : fmtDay(gate.due)}
              </span>
            )}
            {gate.href && (
              <Link href={gate.href} className="ml-auto rounded-lg border border-slate-200 bg-white px-2 py-1 font-semibold text-slate-700 hover:bg-slate-100">Open page →</Link>
            )}
          </div>
          <p className="mt-1 text-slate-600">{gate.summary}</p>

          {gate.requirements.length > 0 && (
            <ul className="mt-2 grid gap-1 sm:grid-cols-3">
              {gate.requirements.map(r => (
                <li key={r.key} className={cn('rounded-lg border bg-white px-2 py-1.5',
                  r.ok ? 'border-emerald-200' : 'border-red-200')}>
                  <span className={cn('font-semibold', r.ok ? 'text-emerald-700' : 'text-red-700')}>
                    {r.na ? '— ' : r.ok ? '✓ ' : '✗ '}{r.label}
                  </span>
                  <span className="block text-[11px] text-slate-500">{r.detail}</span>
                </li>
              ))}
            </ul>
          )}

          {gate.key === 'onGround' && journey.onGround && (
            <div className="mt-2 flex flex-wrap gap-1">
              {journey.onGround.daily.map(d => (
                <span key={d.date} title={`${fmtDay(d.date)} — daily plan ${d.sent ? 'sent' : 'not sent'}`}
                  className={cn('rounded-md border px-1.5 py-0.5 text-[10px] font-semibold',
                    d.sent ? 'border-emerald-200 bg-emerald-50 text-emerald-700' : 'border-red-200 bg-red-50 text-red-700',
                    d.today && 'ring-2 ring-sky-300')}>
                  Day {d.day} {d.sent ? '✓' : '✗'}
                </span>
              ))}
            </div>
          )}

          {gate.evidence.length > 0 && (
            <ul className="mt-2 space-y-1">
              {gate.evidence.slice(0, 6).map((e, i) => (
                <li key={`${e.at}-${i}`} className="flex flex-wrap items-center gap-x-2 text-[11px] text-slate-600">
                  <span className={cn('h-1.5 w-1.5 rounded-full', e.weak ? 'bg-slate-300' : 'bg-emerald-500')} />
                  <b className="text-slate-700">{e.how}</b>
                  {e.by && <span>· {e.by}</span>}
                  <span className="text-slate-400">· {fmtWhen(e.at)}</span>
                  {e.detail && <span className="truncate text-slate-400" title={e.detail}>· {e.detail.slice(0, 90)}</span>}
                  {e.manual && <span className="rounded bg-slate-200 px-1 text-[10px] text-slate-600">manual</span>}
                </li>
              ))}
            </ul>
          )}

          {/* Manual mark: shown on the step it closes, and the undo for an existing one */}
          {(() => {
            const kind: MarkKind | null = gate.mark
              ?? (gate.key === 'confirmed' ? 'confirmed' : gate.key === 'reconfirmed' ? 'reconfirmed'
                : gate.key === 'qc1' ? 'agendaSent' : gate.key === 'ready' ? 'portalSent' : null)
            if (!kind) return null
            const existing = markOf(kind)
            if (existing) {
              const mine = existing.by === data?.me || data?.canManage
              return (
                <div className="mt-2 flex flex-wrap items-center gap-2 rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-[11px] text-slate-600">
                  <Hand className="h-3.5 w-3.5 text-slate-500" />
                  {MARK_LABELS[kind]} by hand — <b>{existing.by}</b>, {existing.how}, {fmtWhen(existing.at)}{existing.note ? ` · “${existing.note}”` : ''}
                  {mine && (
                    <button disabled={saving} onClick={() => void submit(kind, 'unmark')}
                      className="ml-auto inline-flex items-center gap-1 text-red-600 hover:underline">
                      <Undo2 className="h-3 w-3" /> Remove
                    </button>
                  )}
                </div>
              )
            }
            if (!gate.mark) return null
            if (marking !== kind) {
              return (
                <button onClick={() => startMark(kind)}
                  className="mt-2 inline-flex items-center gap-1 rounded-lg border border-indigo-200 bg-white px-2 py-1 font-semibold text-indigo-700 hover:bg-indigo-50">
                  <Hand className="h-3.5 w-3.5" /> {kind === 'confirmed' ? 'Confirm booking' : `Mark “${MARK_LABELS[kind]}”`}
                </button>
              )
            }
            return (
              <div className="mt-2 flex flex-wrap items-end gap-2 rounded-lg border border-indigo-200 bg-white p-2">
                {HOW_OPTIONS[kind].length > 1 && (
                  <label className="text-[11px] text-slate-500">How
                    <select value={how} onChange={e => setHow(e.target.value)} className="mt-0.5 block rounded-md border border-slate-300 px-2 py-1 text-xs">
                      {HOW_OPTIONS[kind].map(o => <option key={o}>{o}</option>)}
                    </select>
                  </label>
                )}
                <label className="min-w-[200px] flex-1 text-[11px] text-slate-500">Note (optional)
                  <input value={note} onChange={e => setNote(e.target.value)} maxLength={500}
                    placeholder={kind === 'reconfirmed' ? 'e.g. spoke to Mr. Nguyen, all good' : 'anything worth keeping'}
                    className="mt-0.5 block w-full rounded-md border border-slate-300 px-2 py-1 text-xs" />
                </label>
                <button disabled={saving} onClick={() => void submit(kind, 'mark')}
                  className="rounded-md bg-indigo-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-indigo-700 disabled:opacity-60">
                  {saving ? 'Saving…' : 'Save'}
                </button>
                <button onClick={() => setMarking(null)} className="px-2 py-1.5 text-xs text-slate-500 hover:underline">Cancel</button>
                <p className="w-full text-[10px] text-slate-400">Saved with your name. Nothing is sent to the guest and the classic status is not changed.</p>
              </div>
            )
          })()}
        </div>
      )}
    </div>
  )
}
