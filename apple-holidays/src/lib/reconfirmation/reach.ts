/**
 * Reconfirmation desk — "can we reach this booking?", in one place.
 *
 * The board (readiness chips, the Fix-it centre), the engine (Needs attention
 * triage, auto-heal) and the sender all ask the same question, so they all use
 * this file and agree on the answer:
 *
 *   email     guest address (unless messages go to the agent only) → the
 *             booking's agent address → the Mail Box agent directory. Our own
 *             inbox is NOT an answer: a copy that only reaches us does not
 *             reconfirm anything, so such a booking stays in Needs attention.
 *   WhatsApp  the numbers the booking's message route allows (guest / agent /
 *             both). None for test bookings.
 *   AI call   the number the call route picks (guest WhatsApp, or the agent's).
 *
 * Read-only. One directory read per batch, no per-booking queries.
 */
import { prisma } from '@/lib/prisma'
import type { MailAgent } from '@prisma/client'
import { agentAddresses, normaliseAgentName } from '@/lib/mailbox/resolve'
import { customerEmailForDisplay } from '@/lib/booking-source'
import { EXTRA_WA_PREFIX } from '@/lib/guest-extra-numbers'
import {
  GUEST_ROUTE_AGENT_PREFIX, DEFAULT_GUEST_ROUTE, parseGuestRoute, pickCallDigits, pickMessageTargets,
  type GuestRoute,
} from '@/lib/guest-route'
import type { Blocker, ContactBook } from './types'

export const isAddress = (v: string | null | undefined): v is string => !!v && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v.trim())

// ─── Mail Box agent directory ────────────────────────────────────────────────

export type DirectoryLookup = (agent: string | null | undefined, agentEmail: string | null | undefined) => { to: string; cc: string[] } | null

function keysFor(a: MailAgent): string[] {
  const raw = Array.isArray(a.matchKeys) ? (a.matchKeys as unknown[]) : []
  return [a.name, a.company ?? '', ...raw.map(k => String(k))].map(normaliseAgentName).filter(Boolean)
}

/**
 * The same certain matches `resolveAgentRecipients` accepts (known address,
 * exact name, alias) — never a partial guess — against one read of the
 * directory.
 */
export async function loadDirectory(): Promise<DirectoryLookup> {
  const agents = await prisma.mailAgent.findMany({ where: { isActive: true } }).catch(() => [] as MailAgent[])
  const keyed = agents.map(a => ({ a, name: normaliseAgentName(a.name), keys: keysFor(a) }))
  return (agent, agentEmail) => {
    if (!agents.length) return null
    const email = agentEmail?.trim().toLowerCase()
    let hit: MailAgent | null = null
    if (email) {
      hit = agents.find(a => {
        const cc = Array.isArray(a.ccEmails) ? (a.ccEmails as unknown[]).map(e => String(e).toLowerCase()) : []
        return a.primaryEmail.toLowerCase() === email || cc.includes(email)
      }) ?? null
    }
    const needle = normaliseAgentName(agent)
    if (!hit && needle) hit = keyed.find(k => k.name === needle)?.a ?? keyed.find(k => k.keys.includes(needle))?.a ?? null
    if (!hit) return null
    const ad = agentAddresses(hit)
    return ad.to[0] ? { to: ad.to[0], cc: [...ad.to.slice(1), ...ad.cc] } : null
  }
}

/** Message / call routes for many bookings in one query. */
export async function loadRoutes(refs: string[]): Promise<Map<string, GuestRoute>> {
  const out = new Map<string, GuestRoute>()
  if (!refs.length) return out
  const rows = await prisma.systemSetting.findMany({ where: { key: { in: refs.map(r => GUEST_ROUTE_AGENT_PREFIX + r) } } }).catch(() => [])
  for (const r of rows) out.set(r.key.slice(GUEST_ROUTE_AGENT_PREFIX.length), parseGuestRoute(r.value))
  return out
}

/** The guest's extra WhatsApp numbers (guest-extra-numbers.ts) for many bookings in one query. */
export async function loadExtras(refs: string[]): Promise<Map<string, string[]>> {
  const out = new Map<string, string[]>()
  if (!refs.length) return out
  const byKey = new Map(refs.map(r => [EXTRA_WA_PREFIX + r.trim().toUpperCase(), r]))
  const rows = await prisma.systemSetting.findMany({ where: { key: { in: Array.from(byKey.keys()) } } }).catch(() => [])
  for (const row of rows) {
    try {
      const j = JSON.parse(row.value) as { numbers?: { phone?: unknown }[] }
      const phones = (Array.isArray(j.numbers) ? j.numbers : []).map(n => (typeof n?.phone === 'string' ? n.phone : '')).filter(Boolean)
      const ref = byKey.get(row.key)
      if (ref && phones.length) out.set(ref, phones)
    } catch { /* unreadable row — no extras */ }
  }
  return out
}

// ─── Assess one booking ──────────────────────────────────────────────────────

export interface ReachBooking {
  bookingRef: string
  agent: string | null
  contactEmail: string | null
  contactWhatsapp: string | null
  contactPhone: string | null
  agentEmail: string | null
  agentWhatsapp: string | null
  agentPhone: string | null
}

const waOk = (p: string) => p.replace(/\D/g, '').length >= 8

export function assessReach(
  b: ReachBooking,
  route: GuestRoute | undefined,
  dir: DirectoryLookup,
  opts: { testBooking?: boolean; extras?: string[] } = {},
): { contacts: ContactBook; callDigits: string | null } {
  const r = route ?? DEFAULT_GUEST_ROUTE
  const guestEmail = customerEmailForDisplay(b.agent, b.contactEmail)
  const bookingAgentEmail = isAddress(b.agentEmail) ? b.agentEmail.trim() : null
  const directory = dir(b.agent, bookingAgentEmail)

  let emailTo: string | null = null
  let emailSource: ContactBook['emailSource'] = null
  if (r.messages !== 'agent' && isAddress(guestEmail)) { emailTo = guestEmail.trim(); emailSource = 'guest' }
  else if (bookingAgentEmail) { emailTo = bookingAgentEmail; emailSource = 'agent' }
  else if (directory) { emailTo = directory.to; emailSource = 'directory' }

  const waTargets = opts.testBooking ? [] : pickMessageTargets(b, r.messages, opts.extras ?? []).filter(t => waOk(t.phone))

  return {
    contacts: {
      guestEmail: guestEmail?.trim() || null,
      guestWhatsapp: b.contactWhatsapp?.trim() || null,
      guestPhone: b.contactPhone?.trim() || null,
      agentName: b.agent,
      agentEmail: b.agentEmail?.trim() || null,
      agentWhatsapp: b.agentWhatsapp?.trim() || null,
      agentPhone: b.agentPhone?.trim() || null,
      directoryEmail: directory?.to ?? null,
      route: r,
      emailTo,
      emailSource,
      waTargets,
    },
    callDigits: pickCallDigits(b, r.calls === 'agent'),
  }
}

export function blockersOf(p: { contacts: ContactBook; callDigits: string | null; agendaItems: number; callsOn: boolean; confirmed?: boolean | null }): Blocker[] {
  const out: Blocker[] = []
  if (!p.agendaItems) out.push('NO_AGENDA')
  else if (p.confirmed === false) out.push('AGENDA_NOT_CONFIRMED')
  if (!p.contacts.emailTo && !p.contacts.waTargets.length) out.push('NO_WRITTEN_CHANNEL')
  if (!p.callsOn) out.push('CALLS_OFF')
  else if (!p.callDigits) out.push('NO_CALL_NUMBER')
  return out
}

/** "Guest email", "WhatsApp number"… — what to add, in words. */
export function missingWords(c: ContactBook): string[] {
  const out: string[] = []
  if (!c.emailTo) out.push(c.route.messages === 'agent' ? 'Agent email' : 'Guest or agent email')
  if (!c.waTargets.length) out.push(c.route.messages === 'agent' ? 'Agent WhatsApp' : c.route.messages === 'guest' ? 'Guest WhatsApp' : 'Guest or agent WhatsApp')
  return out
}
