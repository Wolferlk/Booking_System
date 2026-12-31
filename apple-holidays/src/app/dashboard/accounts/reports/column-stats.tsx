'use client'

/**
 * Column count pop-ups for the Operations Board table.
 *
 * Click a column title and a card opens under it, breaking the rows currently
 * on screen (after every filter) down by what that column shows: Driver
 * Details by sent / scheduled / not sent, CS Calls day by day, Pax by group
 * size, and so on. Pure read of the loaded rows — nothing is fetched.
 */
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { motion, useReducedMotion } from 'framer-motion'
import { X, type LucideIcon } from 'lucide-react'
import {
  Hash, UserRound, CalendarDays, Users, Route, PhoneCall, MessageCircle, Car, Ticket,
  Send, ClipboardList, Headphones, ShieldCheck,
} from 'lucide-react'
import { cn } from '@/lib/utils'
import type { OpsDayRow } from '@/lib/reports/ops-day-data'
import type { ReadinessState } from '@/lib/booking-readiness'
import { bookingSourceOf } from '@/lib/booking-source'
import { APPROVAL_LABEL } from '@/lib/reports/reconfirm-filters'
import { reconfirmState, reconfirmCountState, callState, callApplies } from '@/lib/reports/ops-board-states'
import { qcTick } from './ops-board-parts'

// ─── Vocabulary ──────────────────────────────────────────────────────────────

type Tone = 'emerald' | 'amber' | 'rose' | 'slate' | 'sky' | 'violet' | 'indigo' | 'orange' | 'teal'

const TONE: Record<Tone, { hex: string; dot: string; text: string }> = {
  emerald: { hex: '#10b981', dot: 'bg-emerald-500', text: 'text-emerald-700' },
  amber:   { hex: '#f59e0b', dot: 'bg-amber-500',   text: 'text-amber-700' },
  rose:    { hex: '#f43f5e', dot: 'bg-rose-500',    text: 'text-rose-700' },
  slate:   { hex: '#94a3b8', dot: 'bg-slate-400',   text: 'text-slate-600' },
  sky:     { hex: '#0ea5e9', dot: 'bg-sky-500',     text: 'text-sky-700' },
  violet:  { hex: '#8b5cf6', dot: 'bg-violet-500',  text: 'text-violet-700' },
  indigo:  { hex: '#6366f1', dot: 'bg-indigo-500',  text: 'text-indigo-700' },
  orange:  { hex: '#f97316', dot: 'bg-orange-500',  text: 'text-orange-700' },
  teal:    { hex: '#14b8a6', dot: 'bg-teal-500',    text: 'text-teal-700' },
}

/** Same colour per readiness state as every pill on the board. */
const STATE_TONE: Record<ReadinessState, Tone> = { DONE: 'emerald', PARTIAL: 'amber', PENDING: 'rose', NA: 'slate' }

/** A rotating palette for name lists (agents, countries), where colour carries no meaning. */
const LIST_TONES: Tone[] = ['indigo', 'sky', 'teal', 'violet', 'amber', 'orange', 'emerald', 'rose']

interface Item { label: string; count: number; tone: Tone; hint?: string }

interface Section {
  title: string
  items: Item[]
  /** Percent of this, not of the section's own sum (non-exclusive lists). */
  base?: number
  /** Draw as a donut instead of bars. One per card at most. */
  donut?: boolean
}

/** One stacked bar per trip day — the CS Calls card. */
interface DayStack { label: string; items: Item[] }

interface ColumnCard {
  icon: LucideIcon
  title: string
  /** The headline number and what it counts. */
  hero: { value: string; label: string }
  sections: Section[]
  days?: DayStack[]
  note?: string
}

// ─── Columns ─────────────────────────────────────────────────────────────────

/** The table's column titles that open a card. The trailing chevron column has none. */
export const STAT_COLUMNS = [
  'Booking', 'Lead Pax', 'Day', 'Pax', 'Movement',
  'Reconfirm', 'Agenda Confirm', 'Call Request', 'Driver / Vendor', 'Tickets',
  'Tickets Sent', 'Driver Details', 'CS Calls D1·D2·D3', 'QC1', 'QC2',
] as const
export type StatColumn = typeof STAT_COLUMNS[number]

function by<T>(rows: T[], pick: (r: T) => string | null | undefined): Map<string, number> {
  const m = new Map<string, number>()
  for (const r of rows) {
    const k = pick(r)
    if (k) m.set(k, (m.get(k) ?? 0) + 1)
  }
  return m
}

/** Biggest first; the tail folds into "Others" so a card stays short. */
function ranked(m: Map<string, number>, keep = 7): Item[] {
  const sorted = Array.from(m.entries()).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
  const head = sorted.slice(0, keep).map(([label, count], i) => ({ label, count, tone: LIST_TONES[i % LIST_TONES.length] }))
  const rest = sorted.slice(keep).reduce((s, [, n]) => s + n, 0)
  return rest ? [...head, { label: `Others (${sorted.length - keep})`, count: rest, tone: 'slate' as Tone }] : head
}

function stateItems(rows: OpsDayRow[], get: (r: OpsDayRow) => ReadinessState, labels: Partial<Record<ReadinessState, string>> = {}): Item[] {
  const order: ReadinessState[] = ['DONE', 'PARTIAL', 'PENDING', 'NA']
  const fallback: Record<ReadinessState, string> = { DONE: 'Done', PARTIAL: 'Partial', PENDING: 'Pending', NA: 'N/A' }
  return order.map(s => ({
    label: labels[s] ?? fallback[s],
    count: rows.filter(r => get(r) === s).length,
    tone: STATE_TONE[s],
  }))
}

const pct = (n: number, of: number) => (of ? Math.round((n / of) * 100) : 0)

function buildCard(col: StatColumn, all: OpsDayRow[]): ColumnCard {
  // Checks are not chased on a cancelled file, and its cells read "—", so the
  // check columns count live files only and say how many were left out.
  const live = all.filter(r => !r.cancelled)
  const cancelledNote = all.length !== live.length
    ? `${all.length - live.length} cancelled file${all.length - live.length === 1 ? '' : 's'} not counted`
    : undefined

  switch (col) {
    case 'Booking': {
      const standing = (r: OpsDayRow) =>
        r.cancelled ? 'Cancelled' : r.cancelPending ? 'Requested to cancel'
          : r.hotelOnly ? 'Hotel only' : r.ready ? 'Ready' : 'Outstanding'
      const s = by(all, standing)
      const tone: Record<string, Tone> = { Ready: 'emerald', Outstanding: 'rose', 'Hotel only': 'amber', 'Requested to cancel': 'orange', Cancelled: 'slate' }
      const ch = by(all, r => bookingSourceOf(r.agent))
      const tests = all.filter(r => r.testFile).length
      return {
        icon: Hash, title: 'Bookings',
        hero: { value: String(all.length), label: 'files in view' },
        sections: [
          { title: 'Standing', donut: true,
            items: ['Ready', 'Outstanding', 'Hotel only', 'Requested to cancel', 'Cancelled']
              .map(k => ({ label: k, count: s.get(k) ?? 0, tone: tone[k] })) },
          { title: 'Channel', items: [
            { label: 'B2B · agents', count: ch.get('B2B') ?? 0, tone: 'sky' },
            { label: 'B2C · storefront', count: ch.get('B2C') ?? 0, tone: 'emerald' },
          ] },
          { title: 'Country', items: ranked(by(all, r => r.countryLabel)) },
        ],
        note: tests ? `${tests} test file${tests === 1 ? '' : 's'} included` : undefined,
      }
    }

    case 'Lead Pax': {
      const w = all.filter(r => r.contact.whatsapp).length
      const p = all.filter(r => r.contact.phone).length
      const e = all.filter(r => r.contact.email).length
      const agents = by(all, r => r.agent || '— no agent')
      return {
        icon: UserRound, title: 'Lead guests & agents',
        hero: { value: String(agents.size), label: `agent${agents.size === 1 ? '' : 's'} across ${all.length} files` },
        sections: [
          { title: 'Top agents', items: ranked(agents, 6) },
          { title: 'File handlers', items: ranked(by(all, r => r.fileHandler || '— unassigned'), 5) },
          { title: 'Guest contact on file', base: all.length, items: [
            { label: 'WhatsApp', count: w, tone: 'emerald' },
            { label: 'Phone', count: p, tone: 'sky' },
            { label: 'Email', count: e, tone: 'violet' },
            { label: 'No contact at all', count: all.filter(r => !r.contact.whatsapp && !r.contact.phone && !r.contact.email).length, tone: 'rose' },
          ] },
        ],
      }
    }

    case 'Day': {
      const stage = (r: OpsDayRow) => r.dayNo <= 1 ? 'First day' : r.dayNo >= r.totalDays ? 'Last day' : 'Mid-tour'
      const st = by(all, stage)
      const len = (r: OpsDayRow) => r.totalDays <= 3 ? '1–3 days' : r.totalDays <= 7 ? '4–7 days' : r.totalDays <= 14 ? '8–14 days' : '15+ days'
      const ln = by(all, len)
      const days = by(all, r => r.dayNo >= 10 ? 'Day 10+' : `Day ${r.dayNo}`)
      const avg = all.length ? (all.reduce((s, r) => s + r.totalDays, 0) / all.length) : 0
      return {
        icon: CalendarDays, title: 'Day of the tour',
        hero: { value: avg.toFixed(1), label: 'average tour length (days)' },
        sections: [
          { title: 'Trip stage', donut: true, items: [
            { label: 'First day', count: st.get('First day') ?? 0, tone: 'emerald' },
            { label: 'Mid-tour', count: st.get('Mid-tour') ?? 0, tone: 'amber' },
            { label: 'Last day', count: st.get('Last day') ?? 0, tone: 'sky' },
          ] },
          { title: 'Which day', items: Array.from(days.entries())
              .sort((a, b) => (parseInt(a[0].slice(4)) || 99) - (parseInt(b[0].slice(4)) || 99))
              .map(([label, count], i) => ({ label, count, tone: LIST_TONES[i % LIST_TONES.length] })) },
          { title: 'Tour length', items: ['1–3 days', '4–7 days', '8–14 days', '15+ days']
              .map((k, i) => ({ label: k, count: ln.get(k) ?? 0, tone: (['teal', 'indigo', 'violet', 'orange'] as Tone[])[i] })) },
        ],
      }
    }

    case 'Pax': {
      const adults = live.reduce((s, r) => s + r.paxAdults, 0)
      const kids = live.reduce((s, r) => s + r.paxChildren, 0)
      const infants = live.reduce((s, r) => s + r.paxInfants, 0)
      const size = (r: OpsDayRow) => r.pax <= 2 ? '1–2 pax' : r.pax <= 5 ? '3–5 pax' : r.pax <= 9 ? '6–9 pax' : '10+ pax'
      const sz = by(live, size)
      const biggest = live.reduce<OpsDayRow | null>((b, r) => (!b || r.pax > b.pax ? r : b), null)
      return {
        icon: Users, title: 'Passengers',
        hero: { value: String(adults + kids + infants), label: `pax on ${live.length} live files` },
        sections: [
          { title: 'Who is travelling', donut: true, items: [
            { label: 'Adults', count: adults, tone: 'indigo' },
            { label: 'Children', count: kids, tone: 'amber' },
            { label: 'Infants', count: infants, tone: 'rose' },
          ] },
          { title: 'Group size (files)', items: ['1–2 pax', '3–5 pax', '6–9 pax', '10+ pax']
              .map((k, i) => ({ label: k, count: sz.get(k) ?? 0, tone: (['sky', 'teal', 'violet', 'orange'] as Tone[])[i] })) },
        ],
        note: [biggest ? `Biggest group: ${biggest.bookingRef} · ${biggest.pax} pax` : null, cancelledNote].filter(Boolean).join(' · ') || undefined,
      }
    }

    case 'Movement': {
      const mv = (r: OpsDayRow) =>
        r.isArrival && r.isDeparture ? 'Arrives & departs'
          : r.isArrival ? 'Arrives' : r.isDeparture ? 'Departs'
            : r.hotelOnly ? 'In hotel' : 'On tour'
      const m = by(live, mv)
      const arrPax = live.filter(r => r.isArrival).reduce((s, r) => s + r.pax, 0)
      const depPax = live.filter(r => r.isDeparture).reduce((s, r) => s + r.pax, 0)
      return {
        icon: Route, title: 'Movement',
        hero: { value: `${arrPax} ↓ · ${depPax} ↑`, label: 'pax landing · pax flying out' },
        sections: [
          { title: 'Files by movement', donut: true, items: [
            { label: 'Arrives', count: m.get('Arrives') ?? 0, tone: 'emerald' },
            { label: 'Departs', count: m.get('Departs') ?? 0, tone: 'sky' },
            { label: 'Arrives & departs', count: m.get('Arrives & departs') ?? 0, tone: 'violet' },
            { label: 'On tour', count: m.get('On tour') ?? 0, tone: 'indigo' },
            { label: 'In hotel', count: m.get('In hotel') ?? 0, tone: 'amber' },
          ] },
        ],
        note: cancelledNote,
      }
    }

    case 'Reconfirm': {
      // Cancelled files are already out of `live`; a cancellation waiting on
      // accounts is left out too — no guest to reconfirm (QA #8).
      const rc = live.filter(r => !r.cancelPending)
      const cancelling = live.length - rc.length
      const items = stateItems(rc, reconfirmCountState, { DONE: 'Reconfirmed', PARTIAL: 'Partly done', PENDING: 'Not reconfirmed' })
      const inScope = rc.filter(r => reconfirmState(r) !== 'NA').length
      const reconfirmed = rc.filter(r => reconfirmState(r) === 'DONE').length
      return {
        icon: PhoneCall, title: 'Reconfirmation',
        hero: { value: `${pct(reconfirmed, inScope)}%`, label: `reconfirmed · ${reconfirmed} of ${inScope}` },
        sections: [
          { title: 'Status', donut: true, items },
          { title: 'Signals', base: inScope, items: [
            { label: 'Reconfirmation desk done', count: rc.filter(r => r.deskReconfirm).length, tone: 'violet' },
            { label: '…by WhatsApp / email', count: rc.filter(r => r.deskReconfirm?.channel === 'message').length, tone: 'teal' },
            { label: 'Client confirmed', count: rc.filter(r => r.clientConfirmed).length, tone: 'emerald' },
            { label: 'Pre-tour call logged', count: rc.filter(r => r.preTourCall).length, tone: 'sky' },
            { label: 'D-10 missed · reason recorded', count: rc.filter(r => r.reconfirmBreached && r.reconfirmDelay).length, tone: 'amber' },
            { label: 'D-10 missed · no reason', count: rc.filter(r => r.reconfirmBreached && !r.reconfirmDelay).length, tone: 'rose' },
          ] },
          // How the desk reconfirmed: AI call vs the final agenda by WhatsApp /
          // email after the calls could not work (call request not allowed, no
          // WhatsApp number, no answer).
          ...(rc.some(r => r.deskReconfirm) ? [
            { title: 'How it was reconfirmed', items: ranked(by(rc.filter(r => r.deskReconfirm), r => `${r.deskReconfirm!.emoji} ${r.deskReconfirm!.short}`), 6) },
          ] : []),
          ...(rc.some(r => r.deskReconfirm?.reasonText) ? [
            { title: 'Why the final agenda went in writing', items: ranked(by(rc.filter(r => r.deskReconfirm?.reasonText), r => r.deskReconfirm!.reasonText), 5) },
          ] : []),
        ],
        note: [cancelledNote, cancelling ? `${cancelling} awaiting cancellation not counted` : null].filter(Boolean).join(' · ') || undefined,
      }
    }

    case 'Agenda Confirm': {
      const items = stateItems(live, r => r.agendaConfirm.state, { DONE: 'Confirmed', PENDING: 'Pending', NA: 'No agenda needed' })
        .filter(i => i.label !== 'Partial')
      const scope = live.filter(r => r.agendaConfirm.state !== 'NA').length
      const done = live.filter(r => r.agendaConfirm.state === 'DONE').length
      return {
        icon: ClipboardList, title: 'Agenda confirmation (TE)',
        hero: { value: `${pct(done, scope)}%`, label: `confirmed · ${done} of ${scope}` },
        sections: [
          { title: 'Status', donut: true, items },
          { title: 'Confirmed by', items: ranked(by(live.filter(r => r.agendaConfirm.state === 'DONE'), r => r.agendaConfirm.by), 6) },
        ],
        note: cancelledNote,
      }
    }

    case 'Call Request': {
      // Flight bookings never count; Hotel Only files follow the board setting.
      const asked = live.filter(callApplies)
      const ap = by(asked, r => r.call.approval)
      const items = stateItems(asked, callState, { DONE: 'Accepted', PARTIAL: 'Asked, waiting', PENDING: 'Not asked' })
      const skipped = live.length - asked.length
      return {
        icon: MessageCircle, title: 'WhatsApp call request',
        hero: { value: String(ap.get('approved') ?? 0), label: `guests accepted a call · of ${asked.length}` },
        sections: [
          { title: 'Status', donut: true, items },
          { title: 'Request', items: (['approved', 'pending', 'not_requested', 'unknown'] as const).map(k => ({
            label: APPROVAL_LABEL[k], count: ap.get(k) ?? 0,
            tone: ({ approved: 'emerald', pending: 'amber', not_requested: 'rose', unknown: 'slate' } as const)[k],
          })) },
        ],
        note: [skipped ? `${skipped} ${live.some(r => r.hotelOnly && !r.flightOnly && !callApplies(r)) ? 'flight / Hotel Only' : 'flight'} booking${skipped === 1 ? '' : 's'} not counted.` : '', cancelledNote]
          .filter(Boolean).join(' ') || undefined,
      }
    }

    case 'Driver / Vendor': {
      const items = stateItems(live, r => r.driver.state, { DONE: 'Fully allocated', PARTIAL: 'Part allocated', PENDING: 'Nobody allocated', NA: 'No driver needed' })
      return {
        icon: Car, title: 'Driver / vendor',
        hero: { value: `${pct(items[0].count, live.length - items[3].count)}%`, label: `fully allocated · ${items[0].count} of ${live.length - items[3].count} that need one` },
        sections: [{ title: 'Allocation', donut: true, items }],
        note: cancelledNote,
      }
    }

    case 'Tickets': {
      const items = stateItems(live, r => r.tickets.state, { DONE: 'All issued', PARTIAL: 'Part issued', PENDING: 'Not issued', NA: 'No tickets' })
      return {
        icon: Ticket, title: 'Tickets issued',
        hero: { value: String(items[1].count + items[2].count), label: 'files still waiting on tickets' },
        sections: [{ title: 'Issuing', donut: true, items }],
        note: cancelledNote,
      }
    }

    case 'Tickets Sent': {
      const kind = (r: OpsDayRow) => {
        const t = r.ticketSends
        if (t.issued === 0 && t.notIssued === 0) return 'No tickets'
        if (t.issued === 0) return 'None issued yet'
        if (t.sent >= t.issued) return t.linksOnly ? 'Sent as links' : 'All sent'
        return t.sent ? 'Part sent' : 'Waiting to send'
      }
      const k = by(live, kind)
      const sent = live.reduce((s, r) => s + r.ticketSends.sent, 0)
      const issued = live.reduce((s, r) => s + r.ticketSends.issued, 0)
      return {
        icon: Send, title: 'Tickets sent to guests',
        hero: { value: `${sent}/${issued}`, label: 'issued tickets sent on WhatsApp' },
        sections: [{ title: 'Files', donut: true, items: [
          { label: 'All sent', count: k.get('All sent') ?? 0, tone: 'emerald' },
          { label: 'Sent as links', count: k.get('Sent as links') ?? 0, tone: 'teal', hint: 'Guest was outside the 24h WhatsApp window' },
          { label: 'Part sent', count: k.get('Part sent') ?? 0, tone: 'amber' },
          { label: 'Waiting to send', count: k.get('Waiting to send') ?? 0, tone: 'rose' },
          { label: 'None issued yet', count: k.get('None issued yet') ?? 0, tone: 'violet' },
          { label: 'No tickets', count: k.get('No tickets') ?? 0, tone: 'slate' },
        ] }],
        note: cancelledNote,
      }
    }

    case 'Driver Details': {
      const k = by(live, r => r.driverBrief.state === 'scheduled' && r.driverBrief.hint ? 'scheduled-warn' : r.driverBrief.state)
      const withDriver = live.reduce((s, r) => s + r.driverBrief.withDriver, 0)
      const moves = live.reduce((s, r) => s + r.driverBrief.movements, 0)
      return {
        icon: ClipboardList, title: 'Driver details (daily plan)',
        hero: { value: String(k.get('sent') ?? 0), label: `plans sent · ${k.get('missed') ?? 0} not sent` },
        sections: [
          { title: 'Daily plan', donut: true, items: [
            { label: 'Sent', count: k.get('sent') ?? 0, tone: 'emerald' },
            { label: 'Scheduled', count: k.get('scheduled') ?? 0, tone: 'sky' },
            { label: 'Scheduled — with a warning', count: k.get('scheduled-warn') ?? 0, tone: 'amber', hint: 'Will go out, but something may be missing (e.g. a driver)' },
            { label: 'Sending now', count: k.get('sending') ?? 0, tone: 'violet' },
            { label: 'Not sent (missed)', count: k.get('missed') ?? 0, tone: 'rose' },
            { label: 'Auto-send off', count: k.get('off') ?? 0, tone: 'orange' },
            { label: 'Nothing to send', count: k.get('na') ?? 0, tone: 'slate' },
          ] },
          { title: 'Movements in the plans', base: moves, items: [
            { label: 'With a driver', count: withDriver, tone: 'emerald' },
            { label: 'No driver yet', count: moves - withDriver, tone: 'rose' },
          ] },
        ],
        note: cancelledNote,
      }
    }

    case 'CS Calls D1·D2·D3': {
      const done = live.reduce((s, r) => s + r.guestCalls.done, 0)
      const due = live.reduce((s, r) => s + r.guestCalls.due, 0)
      const order = [
        ['done', 'Connected', 'emerald'], ['missed', 'No answer', 'rose'], ['scheduled', 'AI call scheduled', 'sky'],
        ['none', 'No call made', 'amber'], ['upcoming', 'Day still ahead', 'violet'], ['na', 'Not a tour day', 'slate'],
      ] as const
      const days: DayStack[] = [1, 2, 3].map(d => {
        const k = by(live, r => r.guestCalls.days.find(x => x.day === d)?.state ?? null)
        return { label: `D${d}`, items: order.map(([key, label, tone]) => ({ label, count: k.get(key) ?? 0, tone: tone as Tone })) }
      })
      return {
        icon: Headphones, title: 'Customer-service calls',
        hero: { value: `${done}/${due}`, label: `calls connected · ${pct(done, due)}% of those due` },
        sections: [],
        days,
        note: cancelledNote,
      }
    }

    case 'QC1':
    case 'QC2': {
      const round = col === 'QC1' ? 1 : 2
      const pass = live.filter(r => qcTick(r, round) === 'DONE').length
      // Per round, the same ticks the table shows (Trip Journey verdict) —
      // tickets can be bought before the agenda goes out, so QC2 can pass alone.
      const stage = by(live, r => {
        const a = qcTick(r, 1) === 'DONE', b = qcTick(r, 2) === 'DONE'
        return a && b ? 'BOTH' : a ? 'QC1' : b ? 'QC2' : 'NONE'
      })
      return {
        icon: ShieldCheck, title: `Quality check ${round}`,
        hero: { value: `${pct(pass, live.length)}%`, label: `passed · ${pass} of ${live.length}` },
        sections: [
          { title: col, donut: true, items: [
            { label: 'Pass', count: pass, tone: 'emerald' },
            { label: 'Pending', count: live.length - pass, tone: 'rose' },
          ] },
          { title: 'Where files stand', items: [
            { label: 'QC1 + QC2 passed', count: stage.get('BOTH') ?? 0, tone: 'emerald' },
            { label: 'QC1 passed only', count: stage.get('QC1') ?? 0, tone: 'amber' },
            { label: 'QC2 passed only', count: stage.get('QC2') ?? 0, tone: 'amber' },
            { label: 'No QC yet', count: stage.get('NONE') ?? 0, tone: 'rose' },
          ] },
        ],
        note: cancelledNote,
      }
    }
  }
}

// ─── Pieces ──────────────────────────────────────────────────────────────────

function Donut({ items, reduce }: { items: Item[]; reduce: boolean | null }) {
  const total = items.reduce((s, i) => s + i.count, 0)
  const R = 34, C = 2 * Math.PI * R
  let offset = 0
  return (
    <svg viewBox="0 0 88 88" className="h-24 w-24 flex-shrink-0 -rotate-90">
      <circle cx="44" cy="44" r={R} fill="none" stroke="#f1f5f9" strokeWidth="12" />
      {total > 0 && items.filter(i => i.count > 0).map(i => {
        const len = (i.count / total) * C
        const seg = (
          <motion.circle
            key={i.label}
            cx="44" cy="44" r={R} fill="none"
            stroke={TONE[i.tone].hex} strokeWidth="12"
            strokeDashoffset={-offset}
            initial={reduce ? false : { strokeDasharray: `0 ${C}` }}
            animate={{ strokeDasharray: `${Math.max(len - 1.5, 0.5)} ${C}` }}
            transition={{ duration: reduce ? 0 : 0.6, ease: [0.16, 1, 0.3, 1] }}
          >
            <title>{`${i.label}: ${i.count}`}</title>
          </motion.circle>
        )
        offset += len
        return seg
      })}
    </svg>
  )
}

function Bars({ section, reduce }: { section: Section; reduce: boolean | null }) {
  const sum = section.items.reduce((s, i) => s + i.count, 0)
  const base = section.base ?? sum
  const max = Math.max(1, ...section.items.map(i => i.count))
  return (
    <div className="space-y-1.5">
      {section.items.map((i, idx) => (
        <div key={i.label} title={i.hint} className={cn('group', i.count === 0 && 'opacity-40')}>
          <div className="flex items-center gap-2 text-[11px]">
            <span className={cn('h-2 w-2 flex-shrink-0 rounded-full', TONE[i.tone].dot)} />
            <span className="flex-1 truncate text-slate-700">{i.label}</span>
            <span className="font-bold tabular-nums text-slate-900">{i.count}</span>
            <span className="w-9 text-right tabular-nums text-slate-400">{pct(i.count, base)}%</span>
          </div>
          <div className="ml-4 mt-0.5 h-1.5 overflow-hidden rounded-full bg-slate-100">
            <motion.div
              className="h-full rounded-full"
              style={{ backgroundColor: TONE[i.tone].hex }}
              initial={reduce ? false : { width: 0 }}
              animate={{ width: `${(i.count / max) * 100}%` }}
              transition={{ duration: reduce ? 0 : 0.5, delay: reduce ? 0 : idx * 0.04, ease: [0.16, 1, 0.3, 1] }}
            />
          </div>
        </div>
      ))}
    </div>
  )
}

function DayStacks({ days, reduce }: { days: DayStack[]; reduce: boolean | null }) {
  const legend = days[0]?.items ?? []
  return (
    <div className="space-y-2.5">
      {days.map(d => {
        const total = d.items.reduce((s, i) => s + i.count, 0)
        const done = d.items[0]?.count ?? 0
        return (
          <div key={d.label} className="flex items-center gap-2">
            <span className="w-7 rounded-md bg-slate-900 py-0.5 text-center text-[10px] font-bold text-white">{d.label}</span>
            <div className="flex h-4 flex-1 overflow-hidden rounded-md bg-slate-100">
              {d.items.filter(i => i.count > 0).map(i => (
                <motion.div
                  key={i.label}
                  title={`${d.label} · ${i.label}: ${i.count}`}
                  style={{ backgroundColor: TONE[i.tone].hex }}
                  initial={reduce ? false : { width: 0 }}
                  animate={{ width: `${(i.count / Math.max(total, 1)) * 100}%` }}
                  transition={{ duration: reduce ? 0 : 0.55, ease: [0.16, 1, 0.3, 1] }}
                />
              ))}
            </div>
            <span className="w-12 text-right text-[10px] tabular-nums text-slate-500">
              <strong className="text-emerald-600">{done}</strong> conn.
            </span>
          </div>
        )
      })}
      <div className="grid grid-cols-2 gap-x-3 gap-y-1 pt-1">
        {legend.map((l, i) => {
          const n = days.reduce((s, d) => s + (d.items[i]?.count ?? 0), 0)
          return (
            <div key={l.label} className={cn('flex items-center gap-1.5 text-[10px]', n === 0 && 'opacity-40')}>
              <span className={cn('h-2 w-2 rounded-sm', TONE[l.tone].dot)} />
              <span className="flex-1 truncate text-slate-600">{l.label}</span>
              <span className="font-bold tabular-nums text-slate-800">{n}</span>
            </div>
          )
        })}
      </div>
    </div>
  )
}

// ─── Popover ─────────────────────────────────────────────────────────────────

const WIDTH = 380

export function ColumnStatsPopover({ column, anchor, rows, onClose }: {
  column: StatColumn
  /** The clicked header's rectangle, in viewport coordinates. */
  anchor: DOMRect
  rows: OpsDayRow[]
  onClose: () => void
}) {
  const reduce = useReducedMotion()
  const ref = useRef<HTMLDivElement>(null)
  const [pos, setPos] = useState<{ left: number; top: number; maxH: number }>({ left: anchor.left, top: anchor.bottom + 6, maxH: 520 })

  // Sit under the header, kept inside the window; flip above when there is no room below.
  useLayoutEffect(() => {
    const vw = window.innerWidth, vh = window.innerHeight
    const left = Math.min(Math.max(8, anchor.left + anchor.width / 2 - WIDTH / 2), vw - WIDTH - 8)
    const below = vh - anchor.bottom - 14
    const above = anchor.top - 14
    if (below >= 320 || below >= above) setPos({ left, top: anchor.bottom + 6, maxH: below })
    else {
      const h = Math.min(ref.current?.offsetHeight ?? 480, above)
      setPos({ left, top: anchor.top - 6 - h, maxH: above })
    }
  }, [anchor])

  useEffect(() => {
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }
    // A click on a column title is the trigger's own toggle — closing here too
    // would make clicking the open column reopen it instead of closing it.
    const down = (e: MouseEvent) => {
      const t = e.target as HTMLElement
      if (ref.current && !ref.current.contains(t) && !t.closest?.('[data-colstats-trigger]')) onClose()
    }
    // Scrolling the page would leave the card hanging away from its column.
    const scroll = (e: Event) => { if (ref.current && !ref.current.contains(e.target as Node)) onClose() }
    document.addEventListener('keydown', key)
    document.addEventListener('mousedown', down)
    window.addEventListener('scroll', scroll, true)
    return () => {
      document.removeEventListener('keydown', key)
      document.removeEventListener('mousedown', down)
      window.removeEventListener('scroll', scroll, true)
    }
  }, [onClose])

  const card = buildCard(column, rows)
  const Icon = card.icon
  const donut = card.sections.find(s => s.donut)
  const rest = card.sections.filter(s => s !== donut)

  return (
    <motion.div
      ref={ref}
      role="dialog"
      aria-label={`${card.title} counts`}
      initial={reduce ? false : { opacity: 0, y: -6, scale: 0.97 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      exit={reduce ? undefined : { opacity: 0, y: -4, scale: 0.98 }}
      transition={{ duration: reduce ? 0 : 0.18, ease: [0.16, 1, 0.3, 1] }}
      style={{ left: pos.left, top: pos.top, width: WIDTH, maxHeight: pos.maxH }}
      className="fixed z-50 overflow-y-auto rounded-2xl border border-slate-200 bg-white text-left normal-case tracking-normal shadow-2xl shadow-slate-900/15"
    >
      {/* Header band */}
      <div className="relative overflow-hidden bg-gradient-to-br from-slate-900 to-slate-700 px-4 pb-4 pt-3 text-white">
        <div className="pointer-events-none absolute -right-6 -top-8 h-28 w-28 rounded-full bg-white/5" />
        <div className="flex items-center gap-2">
          <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-white/10"><Icon className="h-4 w-4" /></span>
          <span className="flex-1 text-[12px] font-bold">{card.title}</span>
          <button type="button" onClick={onClose} aria-label="Close" className="rounded-md p-1 text-white/60 hover:bg-white/10 hover:text-white">
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
        <div className="mt-2 flex items-baseline gap-2">
          <span className="text-3xl font-extrabold tabular-nums tracking-tight">{card.hero.value}</span>
          <span className="text-[11px] text-white/70">{card.hero.label}</span>
        </div>
        <div className="mt-1 text-[10px] text-white/50">Counts the {rows.length} row{rows.length === 1 ? '' : 's'} on screen, after every filter</div>
      </div>

      <div className="space-y-4 p-4">
        {donut && (
          <div className="flex items-center gap-4">
            <div className="relative">
              <Donut items={donut.items} reduce={reduce} />
              <div className="absolute inset-0 flex flex-col items-center justify-center">
                <span className="text-lg font-extrabold tabular-nums text-slate-900">{donut.items.reduce((s, i) => s + i.count, 0)}</span>
                <span className="text-[9px] uppercase tracking-wider text-slate-400">{donut.title}</span>
              </div>
            </div>
            <div className="min-w-0 flex-1"><Bars section={donut} reduce={reduce} /></div>
          </div>
        )}

        {card.days && <DayStacks days={card.days} reduce={reduce} />}

        {rest.map(s => (
          <div key={s.title}>
            <div className="mb-1.5 text-[10px] font-bold uppercase tracking-wider text-slate-400">{s.title}</div>
            <Bars section={s} reduce={reduce} />
          </div>
        ))}

        {card.note && <p className="border-t border-slate-100 pt-2 text-[10px] text-slate-400">{card.note}</p>}
      </div>
    </motion.div>
  )
}
