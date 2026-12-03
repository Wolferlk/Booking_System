/**
 * "Send guest automations to the agent" — a per-booking switch.
 *
 * Some agents (e.g. Make My Trip) want every automatic message for their guest
 * to come to them instead of the traveller. When the switch is ON for a
 * booking, the daily trip plan, feedback request, ticket sends, trip-portal
 * link, QC confirmation, the call-permission request and AI calls all use the
 * AGENT's WhatsApp (falling back to the agent phone) instead of the guest's.
 *
 * Stored as a SystemSetting row (`guest_route_agent:<REF>` = "true"), the same
 * way the per-booking briefing time and guest-auto switches are, so no schema
 * change is needed. OFF (no row) is the default: nothing changes for a booking
 * until staff turn it on.
 *
 * When routed and the agent has no usable number, the senders get null and
 * skip. They never fall back to the guest: staff asked for the guest not to be
 * contacted directly.
 */
import type { Prisma } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { checkPhone } from '@/lib/phone-intl'

export const GUEST_ROUTE_AGENT_PREFIX = 'guest_route_agent:'

const keyOf = (ref: string) => GUEST_ROUTE_AGENT_PREFIX + ref.trim().toUpperCase()

export async function isRoutedToAgent(bookingRef: string): Promise<boolean> {
  const row = await prisma.systemSetting.findUnique({ where: { key: keyOf(bookingRef) } }).catch(() => null)
  return row?.value === 'true'
}

export async function setRoutedToAgent(bookingRef: string, on: boolean): Promise<void> {
  const key = keyOf(bookingRef)
  if (on) {
    await prisma.systemSetting.upsert({ where: { key }, update: { value: 'true' }, create: { key, value: 'true' } })
  } else {
    await prisma.systemSetting.deleteMany({ where: { key } })
  }
}

/** Booking refs (upper-case) routed to their agent, for sweep candidate filters. */
export async function routedToAgentRefs(): Promise<string[]> {
  const rows = await prisma.systemSetting.findMany({
    where: { key: { startsWith: GUEST_ROUTE_AGENT_PREFIX }, value: 'true' },
    select: { key: true },
  }).catch(() => [])
  return rows.map(r => r.key.slice(GUEST_ROUTE_AGENT_PREFIX.length))
}

/**
 * The "has a reachable contact" OR-clause for sweeps: the guest's numbers as
 * before, plus any booking routed to its agent (those are judged per booking
 * when the send runs).
 */
export async function contactCandidateOr(): Promise<Prisma.BookingWhereInput[]> {
  const routed = await routedToAgentRefs()
  return [
    { contactWhatsapp: { not: null } },
    { contactPhone: { not: null } },
    ...(routed.length ? [{ bookingRef: { in: routed } }] : []),
  ]
}

export interface RouteContacts {
  contactWhatsapp?: string | null
  contactPhone?: string | null
  agentWhatsapp?: string | null
  agentPhone?: string | null
}

const filled = (v: string | null | undefined) => {
  const t = String(v ?? '').trim()
  return t && t !== '—' && t !== '-' ? t : null
}

/** Raw number automatic messages go to (WhatsApp first, then phone), as stored. */
export function pickMessageNumber(b: RouteContacts, routed: boolean): string | null {
  return routed
    ? filled(b.agentWhatsapp) ?? filled(b.agentPhone)
    : filled(b.contactWhatsapp) ?? filled(b.contactPhone)
}

/**
 * International digits AI calls / the call-permission request should use, or
 * null. The guest path keeps today's rule (guest WhatsApp only); the agent
 * path takes the agent WhatsApp, else the agent phone.
 */
export function pickCallDigits(b: RouteContacts, routed: boolean): string | null {
  const candidates = routed ? [b.agentWhatsapp, b.agentPhone] : [b.contactWhatsapp]
  for (const c of candidates) {
    const v = checkPhone(c)
    if (v.state === 'valid') return v.digits
  }
  return null
}

/** Looks the switch up, then picks the message number. */
export async function messageNumberFor(bookingRef: string, b: RouteContacts): Promise<string | null> {
  return pickMessageNumber(b, await isRoutedToAgent(bookingRef))
}

/** Looks the switch up, then picks the AI-call digits. */
export async function callDigitsFor(bookingRef: string, b: RouteContacts): Promise<string | null> {
  return pickCallDigits(b, await isRoutedToAgent(bookingRef))
}
