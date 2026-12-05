/**
 * Who gets a booking's guest automations: the guest, the agent, or both.
 *
 * Some agents (e.g. Make My Trip) want their guest's automatic messages to
 * reach them too, or instead of the traveller. Staff set it per booking on the
 * Agent Contact card, separately for:
 *
 *   messages  'guest' | 'agent' | 'both'
 *             daily trip plan, feedback request, ticket sends, trip-portal
 *             link, QC confirmation. 'both' sends one copy to each number.
 *   calls     'guest' | 'agent'
 *             the call-permission request, its reminders and AI calls. The
 *             AI-call service (TE) holds ONE phone per booking, so calls can
 *             only follow one of the two.
 *
 * Stored as a SystemSetting row `guest_route_agent:<REF>`:
 *   no row                    messages both + calls guest (the default, 2026-12-04)
 *   "false"                   guest + guest (the old switch turned off)
 *   "true"                    agent + agent (the old on/off switch, still honoured)
 *   {"messages":…,"calls":…}  anything else (guest + guest is stored explicitly)
 * No schema change, no SQL.
 *
 * A side set to 'agent' with no usable agent number gets nothing: the senders
 * skip rather than fall back to the guest. With 'both', a missing number on one
 * side never stops the copy to the other.
 */
import type { Prisma } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { checkPhone } from '@/lib/phone-intl'
import { getExtraNumberDigits } from '@/lib/guest-extra-numbers'

export const GUEST_ROUTE_AGENT_PREFIX = 'guest_route_agent:'

export type MessageRoute = 'guest' | 'agent' | 'both'
export type CallRoute = 'guest' | 'agent'
export interface GuestRoute { messages: MessageRoute; calls: CallRoute }

export const DEFAULT_GUEST_ROUTE: GuestRoute = { messages: 'both', calls: 'guest' }

const MESSAGE_ROUTES: readonly MessageRoute[] = ['guest', 'agent', 'both']
const CALL_ROUTES: readonly CallRoute[] = ['guest', 'agent']

export const isMessageRoute = (v: unknown): v is MessageRoute => MESSAGE_ROUTES.includes(v as MessageRoute)
export const isCallRoute = (v: unknown): v is CallRoute => CALL_ROUTES.includes(v as CallRoute)

const keyOf = (ref: string) => GUEST_ROUTE_AGENT_PREFIX + ref.trim().toUpperCase()

export function parseGuestRoute(value: string | null | undefined): GuestRoute {
  const v = String(value ?? '').trim()
  if (v === 'true') return { messages: 'agent', calls: 'agent' }
  if (v === 'false') return { messages: 'guest', calls: 'guest' }
  if (!v.startsWith('{')) return { ...DEFAULT_GUEST_ROUTE }
  try {
    const j = JSON.parse(v) as Record<string, unknown>
    return {
      messages: isMessageRoute(j.messages) ? j.messages : DEFAULT_GUEST_ROUTE.messages,
      calls: isCallRoute(j.calls) ? j.calls : DEFAULT_GUEST_ROUTE.calls,
    }
  } catch {
    return { ...DEFAULT_GUEST_ROUTE }
  }
}

export const messagesReachGuest = (r: GuestRoute) => r.messages !== 'agent'
export const messagesReachAgent = (r: GuestRoute) => r.messages !== 'guest'
/** Anything at all goes to the agent's number. */
export const usesAgent = (r: GuestRoute) => messagesReachAgent(r) || r.calls === 'agent'

export async function getGuestRoute(bookingRef: string): Promise<GuestRoute> {
  const row = await prisma.systemSetting.findUnique({ where: { key: keyOf(bookingRef) } }).catch(() => null)
  return parseGuestRoute(row?.value)
}

export async function setGuestRoute(bookingRef: string, route: GuestRoute): Promise<void> {
  const key = keyOf(bookingRef)
  if (route.messages === DEFAULT_GUEST_ROUTE.messages && route.calls === DEFAULT_GUEST_ROUTE.calls) {
    // Back to the default. Narrow: the one key for this booking.
    await prisma.systemSetting.deleteMany({ where: { key } })
    return
  }
  const value = JSON.stringify({ messages: route.messages, calls: route.calls })
  await prisma.systemSetting.upsert({ where: { key }, update: { value }, create: { key, value } })
}

/** True when AI calls (and the call-permission request) go to the agent. */
export async function callsGoToAgent(bookingRef: string): Promise<boolean> {
  return (await getGuestRoute(bookingRef)).calls === 'agent'
}

/**
 * The "has a reachable contact" OR-clause for sweeps: a guest number or an
 * agent number. Messages reach the agent by default ('both'), so any booking
 * with either can be sent to; who actually gets a copy is judged per booking
 * by messageTargetsFor() when the send runs.
 */
export async function contactCandidateOr(): Promise<Prisma.BookingWhereInput[]> {
  return [
    { contactWhatsapp: { not: null } },
    { contactPhone: { not: null } },
    { agentWhatsapp: { not: null } },
    { agentPhone: { not: null } },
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

export interface MessageTarget {
  who: 'guest' | 'agent'
  /** Raw number as stored (WhatsApp first, then phone). */
  phone: string
}

/**
 * Every number an automatic message goes to, guest first, as stored. Two
 * copies never go to the same digits (agent and guest sharing one number).
 * `extraGuest` are the guest's extra WhatsApp numbers (guest-extra-numbers.ts):
 * they get every copy the main guest number gets.
 */
export function pickMessageTargets(b: RouteContacts, route: MessageRoute, extraGuest: string[] = []): MessageTarget[] {
  const out: MessageTarget[] = []
  const add = (who: 'guest' | 'agent', phone: string | null) => {
    if (!phone) return
    const d = phone.replace(/\D/g, '')
    if (!d || out.some(t => t.phone.replace(/\D/g, '') === d)) return
    out.push({ who, phone })
  }
  if (route !== 'agent') {
    add('guest', filled(b.contactWhatsapp) ?? filled(b.contactPhone))
    for (const x of extraGuest) add('guest', filled(x))
  }
  if (route !== 'guest') add('agent', filled(b.agentWhatsapp) ?? filled(b.agentPhone))
  return out
}

/**
 * International digits AI calls / the call-permission request should use, or
 * null. The guest path keeps today's rule (guest WhatsApp only); the agent
 * path takes the agent WhatsApp, else the agent phone.
 */
export function pickCallDigits(b: RouteContacts, toAgent: boolean): string | null {
  const candidates = toAgent ? [b.agentWhatsapp, b.agentPhone] : [b.contactWhatsapp]
  for (const c of candidates) {
    const v = checkPhone(c)
    if (v.state === 'valid') return v.digits
  }
  return null
}

/** Looks the settings up (route + the guest's extra numbers), then lists the message targets. */
export async function messageTargetsFor(bookingRef: string, b: RouteContacts): Promise<MessageTarget[]> {
  const [route, extra] = await Promise.all([
    getGuestRoute(bookingRef),
    getExtraNumberDigits(bookingRef).catch(() => [] as string[]),
  ])
  return pickMessageTargets(b, route.messages, extra)
}

/** Looks the setting up, then picks the AI-call digits. */
export async function callDigitsFor(bookingRef: string, b: RouteContacts): Promise<string | null> {
  return pickCallDigits(b, await callsGoToAgent(bookingRef))
}

/** One line for "who" in logs and toasts. */
export function describeRoute(r: GuestRoute): string {
  const m = r.messages === 'both' ? 'guest + agent' : r.messages
  return `messages → ${m}, AI calls → ${r.calls}`
}
