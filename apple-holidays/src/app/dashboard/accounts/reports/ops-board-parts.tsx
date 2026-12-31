'use client'

/**
 * Presentation pieces for the operations day board.
 *
 * Kept out of `page.tsx` so the page reads as data-flow and these read as
 * pixels. Everything here is pure: props in, motion out — no fetching, no
 * state that outlives a hover.
 */
import { useEffect, useRef, useState } from 'react'
import { motion, useReducedMotion } from 'framer-motion'
import { Check, Minus, AlertTriangle, Clock, Car, PhoneCall, Ticket, ShieldCheck, BadgeCheck, Users, PlaneLanding, PlaneTakeoff, MessageCircle, ClipboardCheck } from 'lucide-react'
import { cn, formatDate } from '@/lib/utils'
import type { ReadinessState } from '@/lib/booking-readiness'
import type { OpsDayRow } from '@/lib/reports/ops-day-data'
import {
  APPROVAL_LABEL, FACET_GROUPS, RECONFIRM_FACETS,
  type FacetGroup, type ReconfirmFacet,
} from '@/lib/reports/reconfirm-filters'
import { HOTEL_ONLY_LABEL } from '@/lib/hotel-only'
import { FLIGHT_ONLY_LABEL } from '@/lib/flight-only'

/** Which reduced-checklist mark a row carries — `hotelOnly` covers both. */
const markLabel = (r: { flightOnly?: boolean }) => (r.flightOnly ? FLIGHT_ONLY_LABEL : HOTEL_ONLY_LABEL)
import { reconfirmState, reconfirmCountState, reconfirmReasonOnly, callState, callApplies, qcRoundState } from '@/lib/reports/ops-board-states'
import { RECONFIRM_DUE_DAYS, delaySummary } from '@/lib/reconfirm-delay-shared'
import { deskDetailText, deskShortText } from '@/lib/reconfirmation/desk-done-shared'

// ─── Shared vocabulary ────────────────────────────────────────────────────────

/**
 * One colour per readiness state, used by every pill, ring and legend on the
 * page so a green ring and a green pill always mean the same thing.
 */
export const STATE_STYLE: Record<ReadinessState, {
  label: string
  chip: string
  dot: string
  ring: string
  soft: string
}> = {
  DONE:    { label: 'Done',    chip: 'bg-emerald-50 text-emerald-700 border-emerald-200', dot: 'bg-emerald-500', ring: '#10b981', soft: 'bg-emerald-500/10' },
  PARTIAL: { label: 'Partial', chip: 'bg-amber-50 text-amber-700 border-amber-200',       dot: 'bg-amber-500',   ring: '#f59e0b', soft: 'bg-amber-500/10' },
  PENDING: { label: 'Pending', chip: 'bg-rose-50 text-rose-700 border-rose-200',          dot: 'bg-rose-500',    ring: '#f43f5e', soft: 'bg-rose-500/10' },
  NA:      { label: 'N/A',     chip: 'bg-slate-50 text-slate-500 border-slate-200',       dot: 'bg-slate-300',   ring: '#cbd5e1', soft: 'bg-slate-500/10' },
}

const STATE_ICON: Record<ReadinessState, typeof Check> = {
  DONE: Check,
  PARTIAL: Clock,
  PENDING: AlertTriangle,
  NA: Minus,
}

// ─── Count-up number ──────────────────────────────────────────────────────────

/**
 * Ticks a number up to its new value over ~600ms.
 *
 * Written against `requestAnimationFrame` rather than a spring so the value is
 * always an integer on screen — a head-count that flickers through 6.4 people
 * reads as a bug. Honours `prefers-reduced-motion` by snapping.
 */
export function CountUp({ value, className }: { value: number; className?: string }) {
  const reduce = useReducedMotion()
  const [shown, setShown] = useState(value)
  const fromRef = useRef(value)

  useEffect(() => {
    if (reduce) { setShown(value); fromRef.current = value; return }
    const from = fromRef.current
    if (from === value) return
    const start = performance.now()
    const duration = 600
    let raf = 0

    const step = (now: number) => {
      const t = Math.min(1, (now - start) / duration)
      // easeOutCubic — fast off the mark, settles gently on the final figure.
      const eased = 1 - Math.pow(1 - t, 3)
      setShown(Math.round(from + (value - from) * eased))
      if (t < 1) raf = requestAnimationFrame(step)
      else fromRef.current = value
    }
    raf = requestAnimationFrame(step)
    return () => cancelAnimationFrame(raf)
  }, [value, reduce])

  return <span className={className}>{shown}</span>
}

// ─── Progress ring ────────────────────────────────────────────────────────────

/**
 * A circular gauge for "how much of this check is clear".
 *
 * The arc is drawn with `strokeDasharray` and animated by framer-motion, which
 * keeps it smooth without a chart library. `size` is the outer diameter in px.
 */
export function ProgressRing({
  pct,
  color,
  size = 72,
  stroke = 7,
  children,
}: {
  pct: number
  color: string
  size?: number
  stroke?: number
  children?: React.ReactNode
}) {
  const reduce = useReducedMotion()
  const r = (size - stroke) / 2
  const circumference = 2 * Math.PI * r
  const clamped = Math.max(0, Math.min(100, pct))

  return (
    <div className="relative flex-shrink-0" style={{ width: size, height: size }}>
      <svg width={size} height={size} className="-rotate-90">
        <circle
          cx={size / 2} cy={size / 2} r={r}
          fill="none" stroke="#e2e8f0" strokeWidth={stroke}
        />
        <motion.circle
          cx={size / 2} cy={size / 2} r={r}
          fill="none" stroke={color} strokeWidth={stroke} strokeLinecap="round"
          strokeDasharray={circumference}
          initial={{ strokeDashoffset: circumference }}
          animate={{ strokeDashoffset: circumference * (1 - clamped / 100) }}
          transition={reduce ? { duration: 0 } : { duration: 0.9, ease: [0.16, 1, 0.3, 1] }}
        />
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center">
        {children}
      </div>
    </div>
  )
}

// ─── Status pill ──────────────────────────────────────────────────────────────

/**
 * The table cell for a single check — a coloured pill carrying the short text
 * ("4/4", "QC1 pass") and the full sentence as a tooltip.
 */
export function StatePill({
  state,
  text,
  title,
  className,
}: {
  state: ReadinessState
  text: string
  title?: string
  className?: string
}) {
  const style = STATE_STYLE[state]
  const Icon = STATE_ICON[state]
  return (
    <span
      title={title}
      className={cn(
        'inline-flex items-center gap-1 px-2 py-0.5 rounded-full border text-[11px] font-semibold whitespace-nowrap',
        style.chip,
        className,
      )}
    >
      <Icon className="w-3 h-3 flex-shrink-0" strokeWidth={3} />
      {text}
    </span>
  )
}

// ─── Segmented bar ────────────────────────────────────────────────────────────

/**
 * A one-line stacked bar showing how a check splits across the day's tours.
 * Segments animate their width, so switching dates reads as the bar rebalancing
 * rather than a hard cut.
 */
export function SegmentBar({
  segments,
  total,
}: {
  /**
   * `label` overrides the hover text for one band. The readiness gauges use it
   * to call the amber band "Done", because there a partially-covered file is
   * counted as handled — while the row chips and drill-down, which read the same
   * `STATE_STYLE`, must keep saying "Partial".
   */
  segments: { state: ReadinessState; value: number; label?: string }[]
  total: number
}) {
  const reduce = useReducedMotion()
  return (
    <div className="flex h-1.5 w-full rounded-full overflow-hidden bg-slate-100">
      {segments.filter(s => s.value > 0).map(s => (
        <motion.div
          key={s.state}
          className={STATE_STYLE[s.state].dot}
          initial={{ width: 0 }}
          animate={{ width: `${total > 0 ? (s.value / total) * 100 : 0}%` }}
          transition={reduce ? { duration: 0 } : { duration: 0.7, ease: [0.16, 1, 0.3, 1] }}
          title={`${s.label ?? STATE_STYLE[s.state].label}: ${s.value}`}
        />
      ))}
    </div>
  )
}

// ─── Legend ───────────────────────────────────────────────────────────────────

/**
 * The seven things the board can be drilled into: the four readiness checks and
 * the three movement views. One union, because the modal, the tiles and the
 * gauges all address the same set and a mismatch between them would be a silent
 * routing bug.
 */
export type FocusKey =
  | 'reconfirm' | 'calls' | 'driver' | 'tickets' | 'qc' | 'qc1' | 'qc2' | 'agenda'
  | 'onground' | 'arrivals' | 'departures'

export const FOCUS_META: Record<FocusKey, {
  label: string
  hint: string
  icon: typeof Check
  /** Movement views describe *who* is on the board; checks describe *readiness*. */
  kind: 'check' | 'movement'
}> = {
  reconfirm:  { label: 'Reconfirmation',    hint: 'Reconfirmation desk (AI call / WhatsApp / email), or client confirm + pre-tour call', icon: PhoneCall,    kind: 'check' },
  calls:      { label: 'Call Requests',     hint: 'WhatsApp permission to call the guest',  icon: MessageCircle, kind: 'check' },
  driver:     { label: 'Driver / Vendor', hint: 'Every transfer has a driver or vendor',  icon: Car,          kind: 'check' },
  tickets:    { label: 'Tickets Issued',    hint: 'Every active ticket purchased or paid',  icon: Ticket,       kind: 'check' },
  qc:         { label: 'QC1 / QC2',         hint: 'Both quality rounds signed off',         icon: ShieldCheck,  kind: 'check' },
  // The two rounds on their own — the board shows each as its own gauge, since
  // "0/41 both rounds" hides how many files have already cleared the first.
  qc1:        { label: 'QC1',               hint: 'First quality round signed off',         icon: ShieldCheck,  kind: 'check' },
  qc2:        { label: 'QC2',               hint: 'Final quality round signed off',         icon: BadgeCheck,   kind: 'check' },
  agenda:     { label: 'Agenda Confirm',    hint: 'Tours arriving in the window that TE confirmed on the Movement Chart', icon: ClipboardCheck, kind: 'check' },
  onground:   { label: 'On Ground',         hint: 'Every tour running in the window',       icon: Users,        kind: 'movement' },
  arrivals:   { label: 'Arrivals',          hint: 'Tours starting in the window',          icon: PlaneLanding, kind: 'movement' },
  departures: { label: 'Departures',        hint: 'Guests leaving in the window',           icon: PlaneTakeoff, kind: 'movement' },
}

// ─── Row-level status derivation ──────────────────────────────────────────────
// Shared by the board table and the drill-down so a booking can never show as
// amber on one and red on the other.

// The two derived states live in a server-safe module so the daily mail can
// grade a booking exactly the way this board does.
export { reconfirmState, reconfirmCountState, reconfirmReasonOnly, callState }

export function reconfirmText(r: OpsDayRow): string {
  if (r.hotelOnly) return markLabel(r)
  if (r.cancelled) return 'Cancelled'
  if (r.cancelPending) return 'Cancelling'
  // The desk's verdict first, with how: "💬 WhatsApp · read", "🤖 AI call"…
  if (r.deskReconfirm) return deskShortText(r.deskReconfirm)
  if (r.clientConfirmed && r.preTourCall) return 'Confirmed + called'
  if (r.clientConfirmed) return 'Client confirmed'
  if (r.preTourCall) return 'Pre-tour call'
  // A missed deadline says how badly, and whether the desk owes an answer for
  // it — "Not reconfirmed" alone is the cell that made this feature necessary.
  if (r.reconfirmBreached) {
    const late = `${Math.abs(r.reconfirmStanding.daysToDue)}d late`
    // With a reason recorded the reason *is* the status (amber, see
    // reconfirmState); without one it stays the red "no reason" alarm.
    return r.reconfirmDelay ? `${r.reconfirmDelay.reasonLabel} · ${late}` : `${late} · no reason`
  }
  // Say what the desk is doing rather than a bare "Not reconfirmed".
  if (r.deskProgress) return r.deskProgress.text.replace(/^Desk: /, '')
  return 'Not reconfirmed'
}

export function reconfirmDetail(r: OpsDayRow): string {
  if (r.cancelled) return 'Cancelled booking — no guest to reconfirm, left out of the reconfirmation count.'
  if (r.cancelPending) return 'Cancellation requested (awaiting accounts) — no reconfirmation needed, left out of the reconfirmation count.'
  if (r.flightOnly) return 'Flight Only booking — air tickets only, no tour to reconfirm with the guest.'
  if (r.hotelOnly) {
    return 'Hotel Only booking — no tour to reconfirm with the guest. '
      + 'The hotel itself is still reconfirmed on the Pre-checking queue.'
  }
  return [
    ...(r.deskReconfirm ? [deskDetailText(r.deskReconfirm, formatDate)] : r.deskProgress ? [r.deskProgress.text] : []),
    r.clientConfirmed ? 'Client has confirmed the booking' : 'Client confirmation outstanding',
    r.preTourCall
      ? `Pre-tour call logged ${formatDate(r.preTourCall.at)}${r.preTourCall.outcome ? ` — ${r.preTourCall.outcome}` : ''}`
      : 'No pre-tour call logged',
    // The D-10 line is appended rather than replacing the two signals above: the
    // operator needs to see both what is missing and what is being done about it.
    ...(r.reconfirmBreached ? [delaySummary(r.reconfirmStanding, r.reconfirmDelay)] : []),
  ].join(' · ')
}

export function callText(r: OpsDayRow): string {
  if (!callApplies(r)) return r.hotelOnly ? markLabel(r) : 'Flight booking'
  return APPROVAL_LABEL[r.call.approval]
}

export function callDetail(r: OpsDayRow): string {
  if (!callApplies(r)) return r.hotelOnly
    ? `${markLabel(r)} booking — not counted in Call Request`
    : 'Flight booking (air tickets only) — no WhatsApp call request applies'
  const c = r.call
  const parts: string[] = []

  if (c.approval === 'approved') {
    parts.push(c.approvedAt
      ? `Customer accepted the WhatsApp call request on ${formatDate(c.approvedAt.slice(0, 10))}`
      : 'Customer has accepted automated WhatsApp calls')
  } else if (c.approval === 'pending') {
    parts.push(c.approvalRequestedAt
      ? `Request sent ${formatDate(c.approvalRequestedAt.slice(0, 10))} — not accepted yet`
      : 'Request sent — not accepted yet')
  } else if (c.approval === 'not_requested') {
    parts.push(c.registered
      ? 'No WhatsApp call request has been sent — the bot cannot call this guest'
      : 'Not registered for AI calls, and no WhatsApp request sent')
  } else {
    parts.push('Approval ledger unavailable — permission unknown')
  }

  if (c.completed) parts.push('reconfirmation call completed')
  else if (c.scheduledAt) {
    parts.push(`pre-tour call ${c.scheduleStatus ?? 'scheduled'} for ${formatDate(c.scheduledAt.slice(0, 10))}`
      + (c.attempts > 0 ? ` after ${c.attempts} attempt${c.attempts === 1 ? '' : 's'}` : ''))
  } else if (c.registered) parts.push('no pre-tour call scheduled')

  return parts.join(' · ')
}

/** One QC round as cell text: passed, waiting on the round before, or not passed. */
export function qcRoundText(r: OpsDayRow, round: 1 | 2): string {
  const s = qcRoundState(r, round)
  if (s === 'NA') return r.qc.short
  if (s === 'DONE') return `QC${round} pass`
  return round === 2 && r.qc.stage === 'QC1' ? 'QC1 done · QC2 due' : 'Not passed'
}

/** One QC round, explained. */
export function qcRoundDetail(r: OpsDayRow, round: 1 | 2): string {
  const s = qcRoundState(r, round)
  if (s === 'NA') return r.qc.detail
  // Trip Journey verdict: the detail already names what each round is missing.
  if (typeof r.qc.qc1Pass === 'boolean') return r.qc.detail
  if (s === 'DONE') return round === 1 && r.qc.stage === 'QC1'
    ? 'QC1 signed off — QC2 is next'
    : `QC${round} signed off`
  if (round === 2 && r.qc.stage === 'QC1') return 'QC1 is done — waiting on the final QC2 round'
  return round === 2 ? 'QC1 not passed yet, so QC2 cannot start' : 'First quality round not signed off yet'
}

/**
 * QC1 and QC2 as two separate ticks — from the Trip Journey (same as the
 * booking page) when the row has it, else off the one stored stage.
 */
export function qcTick(r: OpsDayRow, round: 1 | 2): ReadinessState {
  const pass = round === 1 ? r.qc.qc1Pass : r.qc.qc2Pass
  if (typeof pass === 'boolean') return pass ? 'DONE' : 'PENDING'
  if (r.qc.stage === 'QC2') return 'DONE'
  if (r.qc.stage === 'QC1') return round === 1 ? 'DONE' : 'PENDING'
  return 'PENDING'
}

/** The state a row contributes to a given focus. Movement views grade on overall readiness. */
export function stateForFocus(focus: FocusKey, r: OpsDayRow): ReadinessState {
  switch (focus) {
    // Counted state: a delay reason alone is pending. The row chip stays amber
    // through `chipStateForFocus`.
    case 'reconfirm': return reconfirmCountState(r)
    case 'calls': return callState(r)
    case 'driver': return r.driver.state
    case 'tickets': return r.tickets.state
    case 'qc': return r.qc.state
    case 'qc1': return qcRoundState(r, 1)
    case 'qc2': return qcRoundState(r, 2)
    case 'agenda': return r.agendaConfirm.state
    default: return r.ready ? 'DONE' : 'PENDING'
  }
}

/** The colour a row's chip shows: as counted, but amber when a delay reason is on record. */
export function chipStateForFocus(focus: FocusKey, r: OpsDayRow): ReadinessState {
  return focus === 'reconfirm' ? reconfirmState(r) : stateForFocus(focus, r)
}

/** Short cell text for a focus. */
export function textForFocus(focus: FocusKey, r: OpsDayRow): string {
  switch (focus) {
    case 'reconfirm': return reconfirmText(r)
    case 'calls': return callText(r)
    case 'driver': return r.driver.short
    case 'tickets': return r.tickets.short
    case 'qc': return r.qc.short
    case 'qc1': return qcRoundText(r, 1)
    case 'qc2': return qcRoundText(r, 2)
    case 'agenda': return r.agendaConfirm.state === 'DONE'
      ? `Confirmed${r.agendaConfirm.by ? ` · ${r.agendaConfirm.by}` : ''}`
      : r.agendaConfirm.state === 'NA' ? (r.cancelled ? 'Cancelled' : markLabel(r)) : 'Pending'
    default: return r.ready ? 'Ready' : 'Outstanding'
  }
}

/** Sentence-length explanation for a focus. */
export function detailForFocus(focus: FocusKey, r: OpsDayRow): string {
  switch (focus) {
    case 'reconfirm': return reconfirmDetail(r)
    case 'calls': return callDetail(r)
    case 'driver': return r.driver.detail
    case 'tickets': return r.tickets.detail
    case 'qc': return r.qc.detail
    case 'qc1':
    case 'qc2': return qcRoundDetail(r, focus === 'qc1' ? 1 : 2)
    case 'agenda': return r.agendaConfirm.detail
    default: return r.ready ? 'Nothing outstanding' : `Outstanding: ${r.outstanding.join(', ')}`
  }
}

// ─── Why is it pending? ─────────────────────────────────────────────────────
// QA 18 Dec 2026: the Reconfirmation / Call Request drill-downs must say *why*
// each open file is open, not just that it is. One reason per row (the first
// blocker in the order the work actually happens), with a stable key so the
// drill-down can count and filter by it.

export interface PendingReason {
  /** Stable group key for counting / filtering. */
  key: string
  /** Short group label (the chip). */
  label: string
  /** The sentence printed on the row. */
  text: string
}

export const PENDING_REASON_ORDER: string[] = [
  'desk_working', 'no_number', 'not_registered', 'request_not_sent', 'awaiting_accept',
  'no_call_scheduled', 'call_scheduled', 'call_not_written', 'not_due', 'reason_recorded', 'unknown',
]

function ago(iso: string | null): string {
  if (!iso) return ''
  const days = Math.floor((Date.now() - Date.parse(iso)) / 86_400_000)
  if (isNaN(days)) return ''
  return days <= 0 ? ' today' : days === 1 ? ' yesterday' : ` ${days} days ago`
}

/** Why the call-permission half is stuck — shared by both focuses. */
function callBlocker(r: OpsDayRow): PendingReason | null {
  const c = r.call
  if (c.approval === 'not_requested') {
    if (!r.contact.whatsapp && !c.phone) {
      return { key: 'no_number', label: 'No WhatsApp number', text: 'No WhatsApp number on file — the call request cannot be sent. Get the guest\'s number from the agent.' }
    }
    if (!c.registered) {
      return { key: 'not_registered', label: 'Not registered for AI calls', text: 'Not registered with the AI call service yet, so no WhatsApp call request has gone out.' }
    }
    return { key: 'request_not_sent', label: 'Call request not sent', text: 'Registered, but the WhatsApp call request was never sent (or the send failed) — use "Send call requests" on the board.' }
  }
  if (c.approval === 'pending') {
    return {
      key: 'awaiting_accept', label: 'Waiting for guest to accept',
      text: `WhatsApp call request sent${ago(c.approvalRequestedAt)} — the guest has not accepted it yet.`,
    }
  }
  return null
}

/**
 * The reason a row is not done on this focus, or null when it is done / N/A
 * or the focus has no reason model (only Reconfirmation and Call Requests do).
 */
export function pendingReason(focus: FocusKey, r: OpsDayRow): PendingReason | null {
  if (focus === 'calls') {
    const s = callState(r)
    if (s === 'DONE' || s === 'NA') return null
    return callBlocker(r) ?? { key: 'unknown', label: 'Permission unknown', text: 'Approval ledger unavailable — cannot tell whether the guest allowed calls.' }
  }
  if (focus !== 'reconfirm') return null
  const s = reconfirmState(r)
  if (s === 'DONE' || s === 'NA') return null

  // Partial = one of the two signals is in, or a D-10 reason is on record.
  if (s === 'PARTIAL') {
    if (r.reconfirmBreached && r.reconfirmDelay && !r.clientConfirmed && !r.preTourCall) {
      return { key: 'reason_recorded', label: 'Delay reason recorded', text: `Past D-${RECONFIRM_DUE_DAYS}, reason on record: ${r.reconfirmDelay.reasonLabel}.` }
    }
    return {
      key: 'call_not_written', label: 'Half done',
      text: r.clientConfirmed
        ? 'Client has confirmed, but no pre-tour call is logged and the Reconfirmation desk has not closed it.'
        : 'Pre-tour call logged, but the client has not confirmed the booking yet.',
    }
  }

  // PENDING — walk the work in order.
  if (r.deskProgress) {
    return { key: 'desk_working', label: 'Desk working on it', text: `Reconfirmation desk: ${r.deskProgress.text}.` }
  }
  const blocked = callBlocker(r)
  if (blocked) {
    return { ...blocked, text: `${blocked.text} Until then the bot cannot reconfirm by call.` }
  }
  const c = r.call
  if (c.approval === 'approved') {
    if (c.completed) {
      return { key: 'call_not_written', label: 'Call done, not closed', text: 'The AI call ran, but the Reconfirmation desk has not marked the case reconfirmed — check the call outcome.' }
    }
    if (c.scheduledAt) {
      return {
        key: 'call_scheduled', label: 'Call scheduled',
        text: `Guest allowed calls — reconfirmation call ${c.scheduleStatus ?? 'scheduled'} for ${formatDate(c.scheduledAt.slice(0, 10))}`
          + (c.attempts > 0 ? ` (${c.attempts} attempt${c.attempts === 1 ? '' : 's'} so far).` : '.'),
      }
    }
    return { key: 'no_call_scheduled', label: 'Allowed, no call scheduled', text: 'Guest allowed calls, but no reconfirmation call is scheduled.' }
  }
  if (!r.reconfirmBreached && r.reconfirmStanding.daysToDue > 0) {
    return { key: 'not_due', label: `Before D-${RECONFIRM_DUE_DAYS}`, text: `Not due yet — D-${RECONFIRM_DUE_DAYS} is ${formatDate(r.reconfirmStanding.dueAt)}.` }
  }
  return { key: 'unknown', label: 'No signal', text: 'No client confirmation, no pre-tour call and no desk activity recorded.' }
}

/** Does this row belong in the focus's row set at all? */
export function inFocus(focus: FocusKey, r: OpsDayRow): boolean {
  if (focus === 'arrivals') return r.isArrival
  if (focus === 'departures') return r.isDeparture
  // Agenda confirmation counts tours starting in the window — same as the
  // board's gauge, the Agenda Confirmation desk and the daily report tile.
  if (focus === 'agenda') return r.isArrival
  // Reconfirmation is a before-arrival check (D-10 / D-7): a tour already on
  // the ground cannot be reconfirmed, so counting it put long stays that landed
  // weeks ago on the gauge as "Not reconfirmed" (112 SL tours vs 35 arriving,
  // 15 Dec 2026). Arrivals only — the same rows as the daily report tile.
  if (focus === 'reconfirm') return r.isArrival
  // Call Requests: only bookings a call request applies to. Flight bookings
  // are not listed or counted at all (QA 18 Dec 2026); Hotel Only files follow
  // the board setting (on by default).
  if (focus === 'calls') return callApplies(r)
  return true
}

// ─── Reconfirmation facet chips ───────────────────────────────────────────────

const GROUP_LABEL: Record<FacetGroup, string> = {
  scope: 'Booking type',
  client: 'Client confirm',
  call: 'Reconfirmed',
  approval: 'WhatsApp call request',
  delay: `D-${RECONFIRM_DUE_DAYS} deadline`,
}

/**
 * The reconfirmation filter bar.
 *
 * Five chips in three groups, each carrying the count it would leave behind, so
 * the size of the job is visible before anyone clicks. Chips in one group OR
 * together, groups AND — stated in the footnote rather than left to be guessed,
 * because "Client not confirmed + Call request pending" is the combination ops
 * came here for and it has to be obviously reachable.
 *
 * A count of zero still renders: an empty "Reconfirmation pending" chip is the
 * good news, and hiding it would make the day look unmeasured instead of clear.
 */
export function ReconfirmFacetBar({
  selected,
  counts,
  total,
  onToggle,
  onClear,
  approvalUnavailable,
}: {
  selected: Set<ReconfirmFacet>
  counts: Record<ReconfirmFacet, number>
  total: number
  onToggle: (key: ReconfirmFacet) => void
  onClear: () => void
  /** True when the approval ledger could not be read on this environment. */
  approvalUnavailable?: boolean
}) {
  const reduce = useReducedMotion()

  return (
    <div className="rounded-2xl border border-slate-200 bg-white shadow-card p-3 sm:p-4">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <span className="inline-flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wide text-slate-400">
          <PhoneCall className="w-3.5 h-3.5" />
          Reconfirmation
        </span>

        {FACET_GROUPS.map((group, gi) => (
          <div key={group} className="flex flex-wrap items-center gap-1.5">
            {gi > 0 && <span className="hidden sm:block w-px h-5 bg-slate-200 mr-1.5" />}
            <span className="text-[10px] font-semibold uppercase tracking-wide text-slate-300 mr-0.5">
              {GROUP_LABEL[group]}
            </span>
            {RECONFIRM_FACETS.filter(f => f.group === group).map(f => {
              const on = selected.has(f.key)
              const count = counts[f.key] ?? 0
              const muted = group === 'approval' && approvalUnavailable
              return (
                <motion.button
                  key={f.key}
                  onClick={() => onToggle(f.key)}
                  title={muted ? `${f.hint} — approval data unavailable here` : f.hint}
                  aria-pressed={on}
                  whileTap={reduce ? undefined : { scale: 0.96 }}
                  className={cn(
                    'inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border text-[11px] font-semibold transition-colors',
                    on ? f.chip : 'bg-white text-slate-600 border-slate-200 hover:border-slate-400',
                    muted && !on && 'opacity-50',
                  )}
                >
                  <span className={cn('w-2 h-2 rounded-full', on ? f.dot : 'bg-slate-300')} />
                  {f.label}
                  <span className={cn('font-bold tabular-nums', on ? 'opacity-70' : 'text-slate-400')}>
                    {count}
                  </span>
                </motion.button>
              )
            })}
          </div>
        ))}

        {selected.size > 0 && (
          <button
            onClick={onClear}
            className="ml-auto px-2.5 py-1 rounded-lg text-[11px] font-semibold text-slate-500 hover:text-slate-800 hover:bg-slate-100 transition-colors"
          >
            Clear reconfirmation
          </button>
        )}
      </div>

      <p className="mt-2 text-[10px] text-slate-400">
        {selected.size === 0
          ? `Counts are out of ${total} tour${total === 1 ? '' : 's'} in view. Pick chips to narrow the list.`
          : 'Chips in the same group match either; different groups must all match.'}
      </p>
    </div>
  )
}

export function StateLegend() {
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-slate-500">
      {(['DONE', 'PARTIAL', 'PENDING', 'NA'] as ReadinessState[]).map(s => (
        <span key={s} className="inline-flex items-center gap-1.5">
          <span className={cn('w-2 h-2 rounded-full', STATE_STYLE[s].dot)} />
          {STATE_STYLE[s].label}
        </span>
      ))}
    </div>
  )
}
