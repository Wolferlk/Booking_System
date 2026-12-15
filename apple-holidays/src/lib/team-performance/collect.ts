/**
 * Team Performance — read every place OPS already records who did what.
 *
 * Read-only. One light, indexed-where-possible read per source for the window,
 * selecting only the columns we need. Each source is optional: a table that is
 * missing on this database becomes a warning, never an error. Results are
 * cached briefly (finished windows longer) so flipping between tabs, the email
 * preview and the Excel export do not re-read the live database.
 *
 * Sources
 *   booking_event_logs     agenda saves/edits/confirms/allocations, booking detail edits
 *   status_events          bookings moved along the workflow
 *   activity_logs          bookings created, tickets purchased (only those actions:
 *                          BOOKING_UPDATED there is mostly Apple System sync)
 *   whatsapp_messages      staff-typed messages, and "[BOOKING-DOCS] <name>" doc sends
 *   wa_group_sends         manual group sends
 *   ops_complaint_events   complaint ack / resolve
 *   te_call_followups      Bad AI-call ack / resolve
 *   hotel_reconfirmation_events, reservation_events
 *   mail_threads, sl_driver_doc_sends, agenda_mc_done, driver_briefs,
 *   ticket_portal_bookings, payments, contact_logs
 */
import { prisma } from '@/lib/prisma'
import { NOT_SYSTEM_THREAD } from '@/lib/mailbox/system-track'
import type { MetricKey } from './metrics'
import { loadDirectory, type Directory } from './people'

export interface Act {
  /** Person key — OPS user id, or `name:<name>`. */
  who: string
  name: string
  at: Date
  /** Metric this action counts toward; null = counts only as activity (working time). */
  m: MetricKey | null
  /** Booking (or other object) the cap-per-booking rule groups by. */
  ref: string | null
  /** WhatsApp number, for "chats handled". */
  chat?: string | null
  /** One line for the person's timeline. */
  text: string
}

export interface Collected {
  acts: Act[]
  warnings: string[]
  dir: Directory
}

const TAKE = 150_000
const AUTO_SENDER = /auto-?send|^apple holidays$|^operations$|^system$|^automatic/i

function maskPhone(p: string | null | undefined): string {
  const d = (p ?? '').replace(/\D/g, '')
  return d.length > 5 ? `+${d.slice(0, 2)}…${d.slice(-3)}` : (p ?? '')
}

function agendaMetric(action: string, summary: string): MetricKey | null {
  const a = action.toLowerCase()
  if (a === 'confirmed') return 'agendaConfirm'
  if (a === 'unconfirmed' || a === 'seal_held') return null
  if (a === 'assigned') return 'allocation'
  if (a === 'unassigned') return 'deallocation'
  if (a === 'amended_confirmed' || a === 'amend_reviewed') return 'amendReview'
  if (a.startsWith('vn_service')) return 'serviceRequest'
  if (a === 'saved' || a === 'created' || /^Movement chart/i.test(summary)) return 'agendaSave'
  return 'agendaEdit'
}

async function collectRaw(start: Date, end: Date): Promise<Collected> {
  const dir = await loadDirectory()
  const acts: Act[] = []
  const warnings: string[] = []
  const range = { gte: start, lt: end }

  const push = (p: { id?: string | null; name?: string | null; email?: string | null }, a: Omit<Act, 'who' | 'name'>) => {
    const r = dir.resolve(p)
    if (!r) return
    acts.push({ who: r.key, name: r.name, ...a })
  }

  const run = async (label: string, fn: () => Promise<void>) => {
    try { await fn() } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      warnings.push(`${label}: ${/P2021|1146|doesn't exist|does not exist/i.test(msg) ? 'not set up on this database' : msg.slice(0, 120)}`)
    }
  }

  await Promise.all([
    run('Booking Logs', async () => {
      const rows = await prisma.bookingEventLog.findMany({
        where: {
          createdAt: range,
          OR: [{ source: 'user' }, { source: null, actorName: { not: null } }],
        },
        take: TAKE,
        select: { bookingRef: true, section: true, action: true, summary: true, status: true, actorId: true, actorName: true, createdAt: true },
      })
      for (const r of rows) {
        if (!r.actorId && !r.actorName) continue
        if (r.status === 'failed' || r.status === 'skipped') continue
        let m: MetricKey | null
        if (r.section === 'agenda') m = agendaMetric(r.action, r.summary)
        else if (r.section === 'messages') m = r.action === 'sent' ? 'waMessage' : null
        else m = 'bookingEdit'
        push({ id: r.actorId, name: r.actorName }, { at: r.createdAt, m, ref: r.bookingRef, text: `${r.bookingRef} · ${r.summary}` })
      }
    }),

    run('Status changes', async () => {
      const rows = await prisma.statusEvent.findMany({
        where: { createdAt: range },
        take: TAKE,
        select: { bookingId: true, toState: true, actorId: true, createdAt: true, booking: { select: { bookingRef: true } } },
      })
      for (const r of rows) {
        const ref = r.booking?.bookingRef ?? r.bookingId
        push({ id: r.actorId }, {
          at: r.createdAt, m: r.toState === 'DRAFT' ? null : 'bookingAdvance', ref,
          text: `${ref} · status → ${String(r.toState).replace(/_/g, ' ')}`,
        })
      }
    }),

    run('Activity log', async () => {
      const rows = await prisma.activityLog.findMany({
        where: { createdAt: range, action: { in: ['BOOKING_CREATED', 'TICKET_PURCHASED', 'TICKET_FILE_UPLOADED', 'DRIVER_CREATED', 'BOOKING_SECTION_LOCKED', 'FLIGHTS_PROTECTED'] } },
        take: TAKE,
        select: { userId: true, action: true, entityId: true, createdAt: true },
      })
      for (const r of rows) {
        const m: MetricKey | null = r.action === 'BOOKING_CREATED' ? 'bookingCreate' : r.action === 'TICKET_PURCHASED' ? 'tickets' : null
        push({ id: r.userId }, { at: r.createdAt, m, ref: r.entityId, text: `${r.entityId ?? ''} · ${r.action.replace(/_/g, ' ').toLowerCase()}` })
      }
    }),

    run('WhatsApp', async () => {
      const rows = await prisma.whatsAppMessage.findMany({
        where: { createdAt: range, direction: 'outbound', senderName: { not: null } },
        take: TAKE,
        select: { bookingRef: true, phone: true, senderName: true, createdAt: true },
      })
      for (const r of rows) {
        const s = (r.senderName ?? '').trim()
        if (!s) continue
        const docs = /^\[BOOKING-DOCS\]\s*(.+)$/i.exec(s)
        if (docs) {
          const who = docs[1].trim()
          if (/engine|^\[/i.test(who)) continue
          push({ name: who }, { at: r.createdAt, m: 'confirmationSend', ref: r.bookingRef, text: `${r.bookingRef} · booking documents sent on WhatsApp to ${maskPhone(r.phone)}` })
          continue
        }
        if (s.startsWith('[') || AUTO_SENDER.test(s)) continue
        push({ name: s }, { at: r.createdAt, m: 'waMessage', ref: null, chat: r.phone, text: `WhatsApp to ${maskPhone(r.phone)}${r.bookingRef && !/^[A-Z-]+-ALERT$/.test(r.bookingRef) ? ` · ${r.bookingRef}` : ''}` })
      }
    }),

    run('WhatsApp groups', async () => {
      const rows = await prisma.waGroupSend.findMany({
        where: { createdAt: range, sentByName: { not: null }, status: 'sent' },
        take: TAKE, select: { bookingRef: true, kind: true, sentByName: true, createdAt: true },
      })
      for (const r of rows) push({ name: r.sentByName }, { at: r.createdAt, m: 'waMessage', ref: null, text: `${r.bookingRef} · group ${r.kind} message` })
    }),

    run('Complaints', async () => {
      const rows = await prisma.ops_complaint_events.findMany({
        where: { createdAt: range, kind: { in: ['ack', 'resolve'] } },
        take: TAKE, select: { complaintId: true, kind: true, byId: true, byName: true, createdAt: true },
      })
      for (const r of rows) {
        push({ id: r.byId, name: r.byName }, {
          at: r.createdAt, m: r.kind === 'resolve' ? 'complaintResolve' : 'complaintAck', ref: r.complaintId,
          text: r.kind === 'resolve' ? 'Complaint resolved' : 'Complaint acknowledged',
        })
      }
    }),

    run('AI-call follow-ups', async () => {
      const rows = await prisma.teCallFollowUp.findMany({
        where: { OR: [{ acknowledgedAt: range }, { resolvedAt: range }] },
        take: TAKE,
        select: { bookingRef: true, acknowledgedAt: true, acknowledgedById: true, acknowledgedByName: true, resolvedAt: true, resolvedById: true, resolvedByName: true },
      })
      for (const r of rows) {
        if (r.acknowledgedAt && r.acknowledgedAt >= start && r.acknowledgedAt < end) {
          push({ id: r.acknowledgedById, name: r.acknowledgedByName }, { at: r.acknowledgedAt, m: 'callFollowUp', ref: r.bookingRef, text: `${r.bookingRef} · Bad AI call acknowledged` })
        }
        if (r.resolvedAt && r.resolvedAt >= start && r.resolvedAt < end) {
          push({ id: r.resolvedById, name: r.resolvedByName }, { at: r.resolvedAt, m: 'callFollowUp', ref: r.bookingRef, text: `${r.bookingRef} · Bad AI call resolved` })
        }
      }
    }),

    run('Hotel reconfirmations', async () => {
      const rows = await prisma.hotelReconfirmationEvent.findMany({
        where: { createdAt: range, OR: [{ actorName: { not: null } }, { actorEmail: { not: null } }] },
        take: TAKE, select: { reconfirmId: true, action: true, actorName: true, actorEmail: true, createdAt: true },
      })
      for (const r of rows) push({ name: r.actorName, email: r.actorEmail }, { at: r.createdAt, m: 'hotelReconfirm', ref: r.reconfirmId, text: `Hotel reconfirmation · ${r.action.replace(/_/g, ' ').toLowerCase()}` })
    }),

    run('Reservations', async () => {
      const rows = await prisma.reservationEvent.findMany({
        where: { createdAt: range, OR: [{ actorName: { not: null } }, { actorEmail: { not: null } }] },
        take: TAKE, select: { reservationId: true, action: true, actorName: true, actorEmail: true, createdAt: true },
      })
      for (const r of rows) push({ name: r.actorName, email: r.actorEmail }, { at: r.createdAt, m: 'reservation', ref: r.reservationId, text: `Reservation · ${r.action.replace(/_/g, ' ').toLowerCase()}` })
    }),

    run('Mail threads', async () => {
      const rows = await prisma.mailThread.findMany({
        // People only — automatic mails carry sentByEmail 'system:<kind>' (lib/mailbox/system-track.ts).
        where: { createdAt: range, OR: [{ sentByName: { not: null } }, { sentByEmail: { not: null } }], AND: [NOT_SYSTEM_THREAD] },
        take: TAKE, select: { bookingRef: true, subject: true, sentByName: true, sentByEmail: true, createdAt: true },
      })
      for (const r of rows) push({ name: r.sentByName, email: r.sentByEmail }, { at: r.createdAt, m: 'email', ref: r.bookingRef, text: `${r.bookingRef ? `${r.bookingRef} · ` : ''}Email: ${r.subject.slice(0, 80)}` })
    }),

    run('Driver documents', async () => {
      const rows = await prisma.driverDocSend.findMany({
        where: { createdAt: range, OR: [{ sentById: { not: null } }, { sentByName: { not: null } }], copyOfId: null },
        take: TAKE, select: { bookingRef: true, kind: true, driverName: true, sentById: true, sentByName: true, createdAt: true },
      })
      for (const r of rows) push({ id: r.sentById, name: r.sentByName }, { at: r.createdAt, m: 'driverDocs', ref: r.bookingRef, text: `${r.bookingRef} · ${r.kind} docs to driver ${r.driverName ?? ''}`.trim() })
    }),

    run('MC done', async () => {
      const rows = await prisma.agendaMcDone.findMany({
        where: { doneAt: range },
        take: TAKE, select: { bookingRef: true, doneById: true, doneByName: true, doneAt: true },
      })
      for (const r of rows) push({ id: r.doneById, name: r.doneByName }, { at: r.doneAt, m: 'mcDone', ref: r.bookingRef, text: `${r.bookingRef} · MC row marked done` })
    }),

    run('Driver briefs', async () => {
      const rows = await prisma.driverBrief.findMany({
        where: { completedAt: range },
        take: TAKE, select: { bookingRef: true, briefedById: true, briefedByName: true, completedAt: true, driverName: true },
      })
      for (const r of rows) if (r.completedAt) push({ id: r.briefedById, name: r.briefedByName }, { at: r.completedAt, m: 'driverBrief', ref: r.bookingRef, text: `${r.bookingRef} · driver ${r.driverName ?? ''} briefed` })
    }),

    run('Ticket portal', async () => {
      const rows = await prisma.ticketPortalBooking.findMany({
        where: { createdAt: range },
        take: TAKE, select: { bookingRef: true, productName: true, createdById: true, createdByName: true, createdAt: true },
      })
      for (const r of rows) push({ id: r.createdById, name: r.createdByName }, { at: r.createdAt, m: 'tickets', ref: r.bookingRef, text: `${r.bookingRef} · tickets: ${r.productName ?? ''}` })
    }),

    run('Payments', async () => {
      const rows = await prisma.payment.findMany({
        where: { createdAt: range, processedById: { not: null } },
        take: TAKE, select: { bookingId: true, type: true, processedById: true, createdAt: true },
      })
      for (const r of rows) push({ id: r.processedById }, { at: r.createdAt, m: 'payments', ref: r.bookingId, text: `Payment recorded (${r.type})` })
    }),

    run('Contact logs', async () => {
      const rows = await prisma.contactLog.findMany({
        where: { contactedAt: range },
        take: TAKE, select: { bookingId: true, userId: true, type: true, subject: true, contactedAt: true },
      })
      for (const r of rows) push({ id: r.userId }, { at: r.contactedAt, m: 'guestContact', ref: r.bookingId, text: `Guest ${r.type.toLowerCase()}: ${r.subject.slice(0, 80)}` })
    }),
  ])

  acts.sort((a, b) => a.at.getTime() - b.at.getTime())
  return { acts, warnings, dir }
}

// ── Cache ────────────────────────────────────────────────────────────────────

const cache = new Map<string, { at: number; ttl: number; p: Promise<Collected> }>()

export function collectActs(start: Date, end: Date): Promise<Collected> {
  const key = `${start.toISOString()}|${end.toISOString()}`
  const now = Date.now()
  const hit = cache.get(key)
  if (hit && now - hit.at < hit.ttl) return hit.p
  // A window that ended over an hour ago will not change: keep it longer.
  const ttl = end.getTime() < now - 3_600_000 ? 30 * 60_000 : 90_000
  const p = collectRaw(start, end)
  p.catch(() => cache.delete(key))
  cache.set(key, { at: now, ttl, p })
  if (cache.size > 24) {
    const oldest = Array.from(cache.entries()).sort((a, b) => a[1].at - b[1].at)[0]
    if (oldest) cache.delete(oldest[0])
  }
  return p
}
