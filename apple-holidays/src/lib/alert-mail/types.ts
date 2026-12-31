/**
 * Alert Auto Mail — the shared half (browser + server, no Prisma).
 *
 * One place that owns "which alerts go out by email, to whom". Every alert is
 * an *issue type* the admin manages in Settings → Alert Auto Mail:
 *
 *   • built-in types are wired to an automatic trigger in code — the first is
 *     `d7_amendment` (a booking amended inside D-7, lib/d7-amendments.ts);
 *   • custom types are made by the admin (name, emoji, colour, To / CC) and are
 *     raised by staff from a booking with the "Raise issue" button.
 *
 * Settings live in one `system_settings` row (`alert_auto_mail`), the send log
 * in another (`alert_auto_mail_log`). No table, no SQL.
 */
import type { OperationCountry } from '@/lib/country-detection'

export const ALERT_MAIL_KEY = 'alert_auto_mail'
export const ALERT_MAIL_LOG_KEY = 'alert_auto_mail_log'

export type AlertTrigger = 'd7_amendment' | 'reconfirm_human' | 'agenda_amended' | 'manual'
export type AlertSeverity = 'critical' | 'high' | 'normal'
export type AlertColor = 'rose' | 'orange' | 'amber' | 'emerald' | 'sky' | 'indigo' | 'violet' | 'slate'
/** D-7 tiers, nearest first. A type sends for its `minTier` and everything nearer. */
export type AlertTier = 'CRITICAL' | 'URGENT' | 'NOTICE'
export type AlertCountry = 'VIETNAM' | 'SRILANKA' | 'SINGAPORE' | 'MALAYSIA'

export interface AlertMailType {
  /** `d7_amendment` for the built-in, `issue_<random>` for custom types. */
  id: string
  name: string
  description: string
  trigger: AlertTrigger
  builtIn: boolean
  enabled: boolean
  emoji: string
  color: AlertColor
  /** Default severity a staff member starts with when raising a custom issue. */
  severity: AlertSeverity
  to: string[]
  cc: string[]
  /** Copy the booking's file handler (Settings → Agenda Email directory / portal / staff). */
  ccFileHandler: boolean
  /** Empty = every country. */
  countries: AlertCountry[]
  /** D-7 only: send when the booking is this close or closer. NOTICE = all of D-7. */
  minTier: AlertTier
  /** Automatic types only: no mail for bookings on the Test Bookings register. */
  skipTestBookings: boolean
  /** Put in front of the subject, e.g. "[OPS ALERT]". */
  subjectPrefix: string
}

export interface AlertMailSettings {
  types: AlertMailType[]
}

export interface AlertMailLogEntry {
  id: string
  at: string
  typeId: string
  typeName: string
  emoji: string
  bookingRef: string | null
  trigger: 'auto' | 'manual' | 'test'
  status: 'sent' | 'skipped' | 'error'
  /** Why it was skipped / the error / the issue title. */
  note: string | null
  to: string[]
  cc: string[]
  by: string | null
}

export const ALERT_COLORS: { value: AlertColor; label: string; swatch: string; soft: string; text: string; ring: string; hex: string }[] = [
  { value: 'rose',    label: 'Red',     swatch: 'bg-rose-500',    soft: 'bg-rose-50',    text: 'text-rose-700',    ring: 'ring-rose-200',    hex: '#e11d48' },
  { value: 'orange',  label: 'Orange',  swatch: 'bg-orange-500',  soft: 'bg-orange-50',  text: 'text-orange-700',  ring: 'ring-orange-200',  hex: '#ea580c' },
  { value: 'amber',   label: 'Amber',   swatch: 'bg-amber-500',   soft: 'bg-amber-50',   text: 'text-amber-700',   ring: 'ring-amber-200',   hex: '#d97706' },
  { value: 'emerald', label: 'Green',   swatch: 'bg-emerald-500', soft: 'bg-emerald-50', text: 'text-emerald-700', ring: 'ring-emerald-200', hex: '#059669' },
  { value: 'sky',     label: 'Blue',    swatch: 'bg-sky-500',     soft: 'bg-sky-50',     text: 'text-sky-700',     ring: 'ring-sky-200',     hex: '#0284c7' },
  { value: 'indigo',  label: 'Indigo',  swatch: 'bg-indigo-500',  soft: 'bg-indigo-50',  text: 'text-indigo-700',  ring: 'ring-indigo-200',  hex: '#4f46e5' },
  { value: 'violet',  label: 'Violet',  swatch: 'bg-violet-500',  soft: 'bg-violet-50',  text: 'text-violet-700',  ring: 'ring-violet-200',  hex: '#7c3aed' },
  { value: 'slate',   label: 'Grey',    swatch: 'bg-slate-500',   soft: 'bg-slate-50',   text: 'text-slate-700',   ring: 'ring-slate-200',   hex: '#475569' },
]
export const colorMeta = (c: AlertColor | string | null | undefined) =>
  ALERT_COLORS.find(x => x.value === c) ?? ALERT_COLORS[ALERT_COLORS.length - 1]

export const ALERT_EMOJIS = ['🚨', '⚠️', '🔔', '📣', '🏨', '🚐', '✈️', '🎫', '🍽️', '💳', '📞', '🧾', '🛳️', '🗓️', '🧭', '🔥']

export const SEVERITIES: { value: AlertSeverity; label: string; hex: string; badge: string }[] = [
  { value: 'critical', label: 'Critical', hex: '#be123c', badge: 'bg-rose-600 text-white' },
  { value: 'high',     label: 'High',     hex: '#c2410c', badge: 'bg-orange-500 text-white' },
  { value: 'normal',   label: 'Normal',   hex: '#0369a1', badge: 'bg-sky-100 text-sky-700' },
]
export const severityMeta = (s: AlertSeverity | string | null | undefined) =>
  SEVERITIES.find(x => x.value === s) ?? SEVERITIES[2]

export const ALERT_TIERS: { value: AlertTier; label: string; hint: string }[] = [
  { value: 'NOTICE',   label: 'All of D-7',       hint: 'Arrival in 7 days or fewer, or on tour' },
  { value: 'URGENT',   label: 'D-3 and closer',   hint: 'Arrival in 3 days or fewer, or on tour' },
  { value: 'CRITICAL', label: 'D-1 and on tour',  hint: 'Arrival tomorrow / today, or on tour' },
]
const TIER_RANK: Record<AlertTier, number> = { CRITICAL: 0, URGENT: 1, NOTICE: 2 }
/** True when a booking in `tier` is close enough for a type set to `minTier`. */
export const tierPasses = (tier: AlertTier, minTier: AlertTier) => TIER_RANK[tier] <= TIER_RANK[minTier]

export const ALERT_COUNTRIES: { value: AlertCountry; label: string }[] = [
  { value: 'VIETNAM', label: '🇻🇳 Vietnam' },
  { value: 'SRILANKA', label: '🇱🇰 Sri Lanka' },
  { value: 'SINGAPORE', label: '🇸🇬 Singapore' },
  { value: 'MALAYSIA', label: '🇲🇾 Malaysia' },
]

/** Does a booking's operationCountry fall inside a type's country list? Empty list = all. */
export function countryPasses(list: AlertCountry[], bookingCountry: OperationCountry | string | null | undefined): boolean {
  if (!list.length) return true
  const c = String(bookingCountry ?? '')
  if (!c) return true // unassigned bookings are never silently dropped
  if (c === 'SINGAPORE_MALAYSIA') return list.includes('SINGAPORE') || list.includes('MALAYSIA')
  return list.includes(c as AlertCountry)
}

export const D7_TYPE_ID = 'd7_amendment'

export const DEFAULT_D7_TYPE: AlertMailType = {
  id: D7_TYPE_ID,
  name: 'D-7 Amendment',
  description: 'A booking arriving within 7 days (or already on tour) was amended — Apple System update, store re-version, staff edit to dates / pax / flights / hotels, or a cancellation.',
  trigger: 'd7_amendment',
  builtIn: true,
  enabled: true,
  emoji: '🚨',
  color: 'rose',
  severity: 'critical',
  // Nothing is sent until an admin adds a To address.
  to: [],
  cc: [],
  ccFileHandler: true,
  countries: [],
  minTier: 'NOTICE',
  skipTestBookings: true,
  subjectPrefix: '[D-7 AMENDMENT]',
}

export const RECONFIRM_HUMAN_TYPE_ID = 'reconfirm_human'

/**
 * Reconfirmation desk → WhatsApp reply reconfirm (Settings → "WhatsApp reply
 * reconfirm"): the guest answered with something other than YES, or did not
 * answer in time — a person has to look at the booking.
 */
export const DEFAULT_RECONFIRM_HUMAN_TYPE: AlertMailType = {
  id: RECONFIRM_HUMAN_TYPE_ID,
  name: 'Reconfirmation — human needed',
  description: 'The AI call could not reconfirm the tour and the guest did not reply YES to the WhatsApp reconfirmation (they replied something else, or nothing in time). Someone has to call the guest / agent.',
  trigger: 'reconfirm_human',
  builtIn: true,
  enabled: true,
  emoji: '📞',
  color: 'orange',
  severity: 'high',
  // Empty To → the booking's file handler gets it (when one is known).
  to: [],
  cc: [],
  ccFileHandler: true,
  countries: [],
  minTier: 'NOTICE',
  skipTestBookings: true,
  subjectPrefix: '[RECONFIRM — HUMAN NEEDED]',
}

export const AGENDA_AMENDED_TYPE_ID = 'agenda_amended'

/**
 * A booking whose agenda Travel Experience already confirmed (and so locked)
 * was amended afterwards — lib/agenda-amendment-alert.ts. The person who
 * confirmed it gets their own "please review" mail; this one tells the team.
 */
export const DEFAULT_AGENDA_AMENDED_TYPE: AlertMailType = {
  id: AGENDA_AMENDED_TYPE_ID,
  name: 'Amended after agenda confirm',
  description: 'Travel Experience confirmed and locked the agenda, then the booking changed (Apple System update, store re-version, staff edit, cancellation). The agenda was not updated automatically — the team has to acknowledge it and update.',
  trigger: 'agenda_amended',
  builtIn: true,
  enabled: true,
  emoji: '🔒',
  color: 'amber',
  severity: 'high',
  // Empty To → the booking's file handler gets it (when one is known).
  to: [],
  cc: [],
  ccFileHandler: true,
  countries: [],
  minTier: 'NOTICE',
  skipTestBookings: true,
  subjectPrefix: '[AGENDA CONFIRMED — AMENDED]',
}

export const DEFAULT_ALERT_MAIL: AlertMailSettings = { types: [DEFAULT_D7_TYPE, DEFAULT_RECONFIRM_HUMAN_TYPE, DEFAULT_AGENDA_AMENDED_TYPE] }

/** A fresh custom issue type for the "Add issue type" button. */
export function newCustomType(id: string): AlertMailType {
  return {
    id,
    name: 'New issue type',
    description: '',
    trigger: 'manual',
    builtIn: false,
    enabled: true,
    emoji: '⚠️',
    color: 'amber',
    severity: 'high',
    to: [],
    cc: [],
    ccFileHandler: true,
    countries: [],
    minTier: 'NOTICE',
    skipTestBookings: false,
    subjectPrefix: '[OPS ISSUE]',
  }
}

/** Ready-made custom types offered as one-click templates. */
export const ISSUE_TEMPLATES: Pick<AlertMailType, 'name' | 'description' | 'emoji' | 'color' | 'severity' | 'subjectPrefix'>[] = [
  { name: 'Hotel issue',        emoji: '🏨', color: 'violet',  severity: 'high',     subjectPrefix: '[HOTEL ISSUE]',   description: 'Overbooking, room type wrong, check-in refused, guest complaint at the property.' },
  { name: 'Driver / transfer',  emoji: '🚐', color: 'orange',  severity: 'critical', subjectPrefix: '[TRANSFER]',      description: 'Driver late or no-show, vehicle problem, pickup missed.' },
  { name: 'Flight change',      emoji: '✈️', color: 'sky',     severity: 'high',     subjectPrefix: '[FLIGHT]',        description: 'Delay, cancellation or reschedule that moves the agenda.' },
  { name: 'Ticket problem',     emoji: '🎫', color: 'indigo',  severity: 'high',     subjectPrefix: '[TICKET]',        description: 'Ticket not issued, wrong date, venue closed, entrance refused.' },
  { name: 'Payment issue',      emoji: '💳', color: 'emerald', severity: 'normal',   subjectPrefix: '[PAYMENT]',       description: 'Supplier not paid, agent payment pending, refund needed.' },
  { name: 'Guest complaint',    emoji: '📞', color: 'rose',    severity: 'critical', subjectPrefix: '[COMPLAINT]',     description: 'Guest unhappy on tour — needs a manager now.' },
]

const EMAIL_RE = /^[^\s@<>,;]+@[^\s@<>,;]+\.[^\s@<>,;]{2,}$/
/** Hidden characters that come along when an address is pasted from Teams / Outlook; they make it bounce. */
export const INVISIBLE_RE = /[\u200B-\u200F\u202A-\u202E\u2060-\u2064\uFEFF\u00AD]/g
function emails(v: unknown): string[] {
  const raw = Array.isArray(v) ? v : String(v ?? '').split(/[,;\s]+/)
  const out: string[] = []
  for (const x of raw) {
    const s = String(x ?? '').replace(INVISIBLE_RE, '').trim().toLowerCase()
    if (s && EMAIL_RE.test(s) && !out.includes(s)) out.push(s)
  }
  return out.slice(0, 30)
}
const str = (v: unknown, max: number, fb: string) => {
  const s = typeof v === 'string' ? v.replace(/\s+/g, ' ').trim() : ''
  return (s || fb).slice(0, max)
}
const oneOf = <T extends string>(v: unknown, list: readonly T[], fb: T): T => (list.includes(v as T) ? (v as T) : fb)

/** Normalise one type from stored JSON or a request body. */
export function cleanAlertType(raw: Partial<AlertMailType> | null | undefined, base: AlertMailType): AlertMailType {
  const r = (raw ?? {}) as Partial<AlertMailType>
  const builtIn = base.builtIn
  const countries = (Array.isArray(r.countries) ? r.countries : base.countries)
    .filter((c): c is AlertCountry => ALERT_COUNTRIES.some(x => x.value === c))
  return {
    id: base.id,
    name: str(r.name, 60, base.name),
    description: typeof r.description === 'string' ? r.description.trim().slice(0, 400) : base.description,
    // The trigger and built-in flag belong to the code, never to a request.
    trigger: base.trigger,
    builtIn,
    enabled: typeof r.enabled === 'boolean' ? r.enabled : base.enabled,
    emoji: str(r.emoji, 8, base.emoji),
    color: oneOf(r.color, ALERT_COLORS.map(c => c.value), base.color),
    severity: oneOf(r.severity, SEVERITIES.map(s => s.value), base.severity),
    to: r.to !== undefined ? emails(r.to) : base.to,
    cc: r.cc !== undefined ? emails(r.cc) : base.cc,
    ccFileHandler: typeof r.ccFileHandler === 'boolean' ? r.ccFileHandler : base.ccFileHandler,
    countries: Array.from(new Set(countries)),
    minTier: oneOf(r.minTier, ['CRITICAL', 'URGENT', 'NOTICE'] as const, base.minTier),
    skipTestBookings: typeof r.skipTestBookings === 'boolean' ? r.skipTestBookings : base.skipTestBookings,
    subjectPrefix: typeof r.subjectPrefix === 'string' ? r.subjectPrefix.trim().slice(0, 40) : base.subjectPrefix,
  }
}

const ID_RE = /^issue_[a-z0-9]{4,24}$/

/**
 * Normalise the whole settings object. Built-in types always exist (an old row
 * or a request that drops one gets the default back) and come first; custom
 * types keep their order. At most 30 custom types.
 */
export function cleanAlertMailSettings(raw: Partial<AlertMailSettings> | null | undefined): AlertMailSettings {
  const list = Array.isArray(raw?.types) ? raw!.types : []
  const builtIns = DEFAULT_ALERT_MAIL.types.map(def =>
    cleanAlertType(list.find(t => t?.id === def.id) ?? null, def))
  const seen = new Set(builtIns.map(t => t.id))
  const custom: AlertMailType[] = []
  for (const t of list) {
    if (!t || typeof t.id !== 'string' || !ID_RE.test(t.id) || seen.has(t.id)) continue
    seen.add(t.id)
    custom.push(cleanAlertType(t, newCustomType(t.id)))
    if (custom.length >= 30) break
  }
  return { types: [...builtIns, ...custom] }
}
