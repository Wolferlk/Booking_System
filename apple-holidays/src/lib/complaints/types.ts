/**
 * Complaints hub — shared types and constants. Pure (no Prisma), so both the
 * API routes and the client components import from here.
 */

export type ComplaintSource = 'AI_CALL' | 'FORM' | 'WHATSAPP'
export type ComplaintStatus = 'OPEN' | 'ACKNOWLEDGED' | 'RESOLVED'
export type ComplaintSeverity = 'high' | 'medium' | 'low'
export type ComplaintAction = 'ack' | 'resolve' | 'reopen' | 'assign' | 'note' | 'notify'

export const COMPLAINT_SOURCES: ComplaintSource[] = ['AI_CALL', 'FORM', 'WHATSAPP']

/** Board country filter. SG and MY share one team, so they are one choice (plus the legacy combined value). */
export type ComplaintCountryPick = 'VIETNAM' | 'SRILANKA' | 'SGMY' | 'NONE'
export const COMPLAINT_COUNTRY_PICKS: { id: ComplaintCountryPick; label: string; flag: string | null; stored: string[] }[] = [
  { id: 'VIETNAM', label: 'Vietnam', flag: 'VIETNAM', stored: ['VIETNAM'] },
  { id: 'SRILANKA', label: 'Sri Lanka', flag: 'SRILANKA', stored: ['SRILANKA'] },
  { id: 'SGMY', label: 'SG / MY', flag: 'SINGAPORE_MALAYSIA', stored: ['SINGAPORE', 'MALAYSIA', 'SINGAPORE_MALAYSIA'] },
  { id: 'NONE', label: 'No country', flag: null, stored: [] },
]
/** Which board choice a stored country belongs to. */
export function countryPickOf(country: string | null): ComplaintCountryPick {
  if (!country) return 'NONE'
  return COMPLAINT_COUNTRY_PICKS.find(p => p.stored.includes(country))?.id ?? 'NONE'
}

export const SOURCE_META: Record<ComplaintSource, { label: string; short: string; tone: string }> = {
  AI_CALL:  { label: 'AI Calls',       short: 'AI call',  tone: 'violet' },
  FORM:     { label: 'Feedback Forms', short: 'Form',     tone: 'amber' },
  WHATSAPP: { label: 'WhatsApp Chats', short: 'WhatsApp', tone: 'emerald' },
}

export const SEVERITY_RANK: Record<ComplaintSeverity, number> = { high: 0, medium: 1, low: 2 }

/** Categories every source is mapped onto, so a team can own "hotel" whatever channel it came in on. */
export const COMPLAINT_CATEGORIES = [
  { id: 'hotel',     label: 'Hotel' },
  { id: 'transport', label: 'Transport / Vehicle' },
  { id: 'driver',    label: 'Driver / Guide' },
  { id: 'food',      label: 'Food / Restaurant' },
  { id: 'activity',  label: 'Activity / Tickets' },
  { id: 'schedule',  label: 'Timing / Itinerary' },
  { id: 'payment',   label: 'Payment / Billing' },
  { id: 'service',   label: 'Staff / Service' },
  { id: 'general',   label: 'General' },
] as const

export type ComplaintCategory = (typeof COMPLAINT_CATEGORIES)[number]['id']

export function categoryLabel(id: string | null | undefined): string {
  return COMPLAINT_CATEGORIES.find(c => c.id === id)?.label ?? (id ? id[0].toUpperCase() + id.slice(1) : 'General')
}

/** Free-text category (call server, AI) → one of ours. */
export function normaliseCategory(raw: string | null | undefined): ComplaintCategory {
  const s = (raw ?? '').toLowerCase()
  if (!s) return 'general'
  if (/hotel|room|accommodation|check.?in|resort/.test(s)) return 'hotel'
  if (/driver|guide/.test(s)) return 'driver'
  if (/vehicle|transport|transfer|car|bus|pick.?up|drop/.test(s)) return 'transport'
  if (/food|meal|restaurant|breakfast|dinner|lunch/.test(s)) return 'food'
  if (/activity|ticket|tour|attraction|cruise|entrance/.test(s)) return 'activity'
  if (/time|late|delay|schedule|itinerar|flight|date/.test(s)) return 'schedule'
  if (/pay|bill|refund|price|charge|invoice|money/.test(s)) return 'payment'
  if (/staff|service|support|agent|rude|response/.test(s)) return 'service'
  return COMPLAINT_CATEGORIES.some(c => c.id === s) ? (s as ComplaintCategory) : 'general'
}

/**
 * 'complaint' = something went wrong / the guest is unhappy. 'request' = the
 * guest asks the team to do, change, arrange or send something (AI WhatsApp
 * chat after the order) — its own "Guest requests" section (2026-12-18).
 */
export type ComplaintKind = 'complaint' | 'request'

export interface Complaint {
  id: string
  kind: ComplaintKind
  source: ComplaintSource
  sourceKey: string
  bookingRef: string | null
  guestName: string | null
  phone: string | null
  country: string | null
  category: string
  severity: ComplaintSeverity
  title: string
  details: string | null
  quote: string | null
  team: string | null
  status: ComplaintStatus
  raisedAt: string
  ackByName: string | null
  ackAt: string | null
  ackNote: string | null
  resolvedByName: string | null
  resolvedAt: string | null
  resolutionNote: string | null
  repeatCount: number
  notifyState: string | null
  notifiedAt: string | null
}

export interface ComplaintEvent {
  id: string
  kind: string
  byName: string | null
  note: string | null
  meta: Record<string, unknown> | null
  createdAt: string
}

export interface ComplaintStats {
  total: number
  open: number
  acknowledged: number
  resolved: number
  high: number
  bySource: Record<ComplaintSource, number>
  byCategory: { category: string; count: number }[]
  /** Minutes, median over the window's complaints that reached the state. */
  medianAckMin: number | null
  medianResolveMin: number | null
  /** Complaints raised before the window that are still not resolved. */
  carriedOpen: number
  /** 24 hourly buckets (window's first day, local time) — the day's pulse. */
  hourly: { hour: number; high: number; medium: number; low: number }[]
}

// ─── Settings ────────────────────────────────────────────────────────────────

export interface ComplaintTeam {
  id: string
  name: string
  color: string
  emails: string[]
  whatsapp: string[]
  /** Empty = any. */
  categories: string[]
  countries: string[]
  sources: ComplaintSource[]
}

export interface ComplaintSettings {
  teams: ComplaintTeam[]
  /** Team used when no team rule matches. */
  fallbackTeamId: string | null
  autoAlert: {
    enabled: boolean
    minSeverity: ComplaintSeverity
    email: boolean
    whatsapp: boolean
    /** Always copied on every new-complaint email. */
    ccEmails: string[]
  }
  digest: {
    enabled: boolean
    hour: number
    minute: number
    timezone: string
    /** Team mailboxes + anyone else. */
    to: string[]
    /** The boss / management — on CC so they see the same mail. */
    bossEmails: string[]
    /** Short WhatsApp summary of the same digest. */
    whatsapp: string[]
    includeTeams: boolean
    lastRunKey: string | null
    lastRunAt: string | null
    lastStatus: 'ok' | 'error' | 'skipped' | null
    lastError: string | null
  }
  waDetect: {
    /** Classify inbound guest WhatsApp messages with AI. */
    enabled: boolean
  }
  updatedAt: string | null
  updatedBy: string | null
}

export const SEVERITY_LABEL: Record<ComplaintSeverity, string> = { high: 'High', medium: 'Medium', low: 'Low' }

export const STATUS_LABEL: Record<ComplaintStatus, string> = {
  OPEN: 'Open', ACKNOWLEDGED: 'Acknowledged', RESOLVED: 'Resolved',
}
