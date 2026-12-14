/**
 * Tour Missing Details — the pure half (no Prisma, no I/O).
 *
 * A file arriving soon cannot be operated without four things: the guest's
 * flights (arrival + departure), the name of every hotel the guest booked
 * themselves, a phone number and an email for the guest. This module decides
 * what a booking is missing and holds the settings shape, so the dashboard page,
 * the mailer, the public upload form and the AI reply reader all agree.
 *
 * Client-safe: the page and the settings card import it.
 */
import { isOwnArrangement } from '@/lib/own-arrangement'

// ── Missing items ────────────────────────────────────────────────────────────

export type MissingKey = 'arrival_flight' | 'departure_flight' | 'own_hotel' | 'guest_phone' | 'guest_email'

export const MISSING_KEYS: MissingKey[] = ['arrival_flight', 'departure_flight', 'own_hotel', 'guest_phone', 'guest_email']

export const MISSING_META: Record<MissingKey, { label: string; short: string; icon: string; ask: string; tone: string }> = {
  arrival_flight:   { label: 'Arrival flight',          short: 'Arr. flight', icon: '🛬', ask: 'Arrival flight details (flight number, date and landing time)',     tone: 'bg-sky-50 text-sky-800 border-sky-200' },
  departure_flight: { label: 'Departure flight',        short: 'Dep. flight', icon: '🛫', ask: 'Departure flight details (flight number, date and take-off time)',  tone: 'bg-indigo-50 text-indigo-800 border-indigo-200' },
  own_hotel:        { label: 'Own-arrangement hotel',   short: 'Hotel name',  icon: '🏨', ask: 'Name (and address) of the hotel you booked yourselves',             tone: 'bg-amber-50 text-amber-800 border-amber-200' },
  guest_phone:      { label: 'Guest phone / WhatsApp',  short: 'Phone',       icon: '📞', ask: 'Guest mobile / WhatsApp number (with country code)',               tone: 'bg-rose-50 text-rose-800 border-rose-200' },
  guest_email:      { label: 'Guest email',             short: 'Email',       icon: '✉️', ask: 'Guest email address',                                              tone: 'bg-violet-50 text-violet-800 border-violet-200' },
}

export interface MissingItem {
  key: MissingKey
  /** One line for the page / mail, e.g. "Hanoi · 12–14 Dec". */
  detail: string
  /** own_hotel only: the accommodation row this item is about. */
  stayId?: string
  city?: string
  checkIn?: string
  checkOut?: string
}

// ── Detection input ──────────────────────────────────────────────────────────

export interface DetectFlight { flightNo: string | null; date: Date | string | null; fromApt?: string | null; toApt?: string | null }
export interface DetectStay {
  id: string; city: string | null; hotel: string | null; checkIn: Date | string; checkOut: Date | string
  ownArrangement?: boolean | null; roomType?: string | null; mealType?: string | null; address?: string | null; contact?: string | null
}
export interface DetectBooking {
  arrivalDate: Date | string
  departureDate: Date | string
  contactEmail: string | null
  contactPhone: string | null
  contactWhatsapp: string | null
  hotelOnly?: boolean | null
  flightOnly?: boolean | null
  activityOnly?: boolean | null
  flights: DetectFlight[]
  accommodations: DetectStay[]
  /** The guest's extra WhatsApp numbers (guest-extra-numbers.ts), digits. */
  extraNumbers?: string[]
}

export interface MissingChecks {
  arrivalFlight: boolean
  departureFlight: boolean
  ownHotel: boolean
  guestPhone: boolean
  guestEmail: boolean
}

export type FlightRule = 'arrival_departure' | 'any'

// ── Small helpers ────────────────────────────────────────────────────────────

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/

export function ymd(d: Date | string | null | undefined): string {
  if (!d) return ''
  const t = d instanceof Date ? d : new Date(d)
  return Number.isNaN(t.getTime()) ? '' : t.toISOString().slice(0, 10)
}

export function dayDiff(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000)
}

export function shiftDay(date: string, days: number): string {
  return new Date(Date.parse(`${date}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10)
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
/** "12 Dec 2026" */
export function prettyDay(d: Date | string | null | undefined): string {
  const s = ymd(d)
  if (!s) return ''
  const [y, m, dd] = s.split('-').map(Number)
  return `${dd} ${MONTHS[m - 1]} ${y}`
}
/** "12–14 Dec" or "30 Dec – 2 Jan" */
export function prettyRange(a: Date | string, b: Date | string): string {
  const x = ymd(a), y = ymd(b)
  if (!x || !y) return ''
  const [, m1, d1] = x.split('-').map(Number)
  const [, m2, d2] = y.split('-').map(Number)
  return m1 === m2 ? `${d1}–${d2} ${MONTHS[m1 - 1]}` : `${d1} ${MONTHS[m1 - 1]} – ${d2} ${MONTHS[m2 - 1]}`
}

/** Every valid address in a contact-email field ("a@x.com; b@y.com" allowed). */
export function emailsIn(raw: string | null | undefined): string[] {
  const out = String(raw ?? '')
    .split(/[,;\s]+/)
    .map(s => s.trim().replace(/^mailto:/i, '').toLowerCase())
    .filter(s => EMAIL_RE.test(s))
  return Array.from(new Set(out))
}

export function isEmailAddress(v: string | null | undefined): boolean {
  return EMAIL_RE.test(String(v ?? '').trim())
}

export function hasDialableNumber(v: string | null | undefined): boolean {
  const s = String(v ?? '').trim()
  if (!s || s === '-' || s === '—') return false
  return s.replace(/\D/g, '').length >= 7
}

const PLACEHOLDER_FLIGHT = /^(tba|tbc|n\/?a|na|-+|—|none|nil|unknown|\?+|0+)$/i

/** A flight row that actually tells operations something: a real number and a date. */
export function isUsableFlight(f: DetectFlight): boolean {
  const no = String(f.flightNo ?? '').trim()
  return !!no && !PLACEHOLDER_FLIGHT.test(no) && !!ymd(f.date)
}

/**
 * Words that describe an arrangement, not a property. When the hotel field holds
 * nothing but these ("Own arrangement", "Hotel – booked by guest", "TBA"), no
 * hotel has been named yet.
 */
const ARRANGEMENT_WORDS = new RegExp([
  'own', 'arrangements?', 'arranged', 'arranging', 'self', 'booked', 'booking', 'book', 'by', 'the',
  'guests?', 'clients?', 'customers?', 'travell?ers?', 'pax', 'hotels?', 'stay', 'accommodations?', 'acc',
  'not', 'included', 'provided', 'tba', 'tbc', 'to', 'be', 'advised', 'confirmed', 'n/?a', 'na', 'basis',
  'direct', 'expense', 'cost', 'account', 'made', 'organi[sz]ed', 'with', 'and', 'or', 'of', 'specified',
].map(w => `\\b${w}\\b`).join('|'), 'gi')

/** True when an own-arrangement stay still has no property name. */
export function ownStayNameMissing(hotel: string | null | undefined): boolean {
  const left = String(hotel ?? '').replace(ARRANGEMENT_WORDS, ' ').replace(/[^a-zÀ-ɏ฀-๿Ḁ-ỿ]/gi, '')
  return left.length < 3
}

// ── Detection ────────────────────────────────────────────────────────────────

export interface DetectResult {
  missing: MissingItem[]
  /** Items that would apply but this booking's marks waive (Hotel Only, …). */
  waived: { key: MissingKey; why: string }[]
}

/**
 * What this booking is missing.
 *
 *  - arrival flight: a usable flight dated from 2 days before arrival up to the
 *    day after (overnight arrivals land on day 1 but depart on day 0 or -1);
 *  - departure flight: a usable flight dated from the day before departure up
 *    to the day after;
 *  - with flightRule 'any', a single usable flight anywhere satisfies both;
 *  - own hotel: every own-arrangement stay whose hotel field names no property;
 *  - phone: the booking's WhatsApp / phone or one of the guest's extra numbers;
 *  - email: a valid address in the booking's contact email.
 *
 * Hotel Only and Activity Only waive flights; Flight Only waives hotels.
 */
export function detectMissing(b: DetectBooking, checks: MissingChecks, rule: FlightRule = 'arrival_departure'): DetectResult {
  const missing: MissingItem[] = []
  const waived: DetectResult['waived'] = []
  const arrival = ymd(b.arrivalDate)
  const departure = ymd(b.departureDate)

  // Flights
  const flightsWaivedBy = b.hotelOnly ? 'Hotel Only booking' : b.activityOnly ? 'Activity Only booking' : null
  const usable = b.flights.filter(isUsableFlight)
  const wantsArr = checks.arrivalFlight
  const wantsDep = checks.departureFlight
  if (flightsWaivedBy) {
    if (wantsArr) waived.push({ key: 'arrival_flight', why: flightsWaivedBy })
    if (wantsDep) waived.push({ key: 'departure_flight', why: flightsWaivedBy })
  } else if (rule === 'any') {
    if ((wantsArr || wantsDep) && usable.length === 0) {
      missing.push({ key: 'arrival_flight', detail: `Arriving ${prettyDay(arrival)} — no flight on file` })
      if (wantsDep) missing.push({ key: 'departure_flight', detail: `Departing ${prettyDay(departure)} — no flight on file` })
    }
  } else {
    const days = usable.map(f => ymd(f.date))
    if (wantsArr && arrival && !days.some(d => { const x = dayDiff(arrival, d); return x >= -2 && x <= 1 })) {
      missing.push({ key: 'arrival_flight', detail: `Arriving ${prettyDay(arrival)}${usable.length ? ' — no flight around that day' : ' — no flight on file'}` })
    }
    if (wantsDep && departure && !days.some(d => { const x = dayDiff(departure, d); return x >= -1 && x <= 1 })) {
      missing.push({ key: 'departure_flight', detail: `Departing ${prettyDay(departure)}${usable.length ? ' — no flight around that day' : ' — no flight on file'}` })
    }
  }

  // Own-arrangement hotels with no name
  if (checks.ownHotel) {
    const stays = b.accommodations.filter(a => isOwnArrangement(a as unknown as Record<string, unknown>) && ownStayNameMissing(a.hotel))
    if (b.flightOnly && stays.length) {
      waived.push({ key: 'own_hotel', why: 'Flight Only booking' })
    } else {
      for (const a of stays) {
        const city = (a.city ?? '').trim() || 'City not given'
        missing.push({
          key: 'own_hotel', stayId: a.id, city,
          checkIn: ymd(a.checkIn), checkOut: ymd(a.checkOut),
          detail: `${city} · ${prettyRange(a.checkIn, a.checkOut)}`,
        })
      }
    }
  }

  // Guest contact
  if (checks.guestPhone) {
    const has = hasDialableNumber(b.contactWhatsapp) || hasDialableNumber(b.contactPhone) || (b.extraNumbers ?? []).some(hasDialableNumber)
    if (!has) missing.push({ key: 'guest_phone', detail: 'No guest mobile / WhatsApp number' })
  }
  if (checks.guestEmail && emailsIn(b.contactEmail).length === 0) {
    missing.push({ key: 'guest_email', detail: 'No guest email address' })
  }

  return { missing, waived }
}

/** "arrival flight, departure flight and hotel name for Hanoi" — for WhatsApp / subjects. */
export function missingSentence(items: MissingItem[]): string {
  const parts: string[] = []
  const hotels = items.filter(i => i.key === 'own_hotel').map(i => i.city).filter(Boolean) as string[]
  for (const k of MISSING_KEYS) {
    if (k === 'own_hotel') {
      if (hotels.length) parts.push(`hotel name for ${Array.from(new Set(hotels)).join(' / ')}`)
      continue
    }
    if (items.some(i => i.key === k)) parts.push(MISSING_META[k].label.toLowerCase())
  }
  if (parts.length <= 1) return parts.join('')
  return `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}`
}

// ── Settings ─────────────────────────────────────────────────────────────────

export type ReminderMode = 'daily' | 'every_n_days' | 'off'
export type WhatsAppTarget = 'route' | 'guest' | 'agent' | 'both'
export type ReplyMode = 'auto' | 'review'
export type MdCountry = 'VIETNAM' | 'SRILANKA' | 'SINGAPORE' | 'MALAYSIA' | 'SINGAPORE_MALAYSIA'
export const MD_COUNTRIES: MdCountry[] = ['VIETNAM', 'SRILANKA', 'SINGAPORE', 'MALAYSIA', 'SINGAPORE_MALAYSIA']

export interface MdRun {
  at: string
  trigger: 'schedule' | 'manual'
  by: string | null
  status: 'ok' | 'skipped' | 'error'
  note: string | null
  checked: number
  firstMails: number
  reminders: number
  whatsapps: number
  failed: number
}

export interface MissingDetailsConfig {
  /** Master switch for every automatic send and the reply reader. The page works either way. */
  enabled: boolean
  /** Default arrival window of the page (D-11 = today … today + 11). */
  pageDays: number
  /** First mail goes out when the file is this many days (or fewer) from arrival. */
  triggerDays: number
  checks: MissingChecks
  flightRule: FlightRule
  channels: { email: boolean; whatsapp: boolean }
  /** Local send time for the daily round. */
  hour: number
  minute: number
  timezone: string
  /** Days of the week the round runs (0 = Sunday). */
  days: number[]
  reminder: {
    mode: ReminderMode
    /** every_n_days only. */
    everyDays: number
    /** After this many reminders the file is left to the desk. */
    maxReminders: number
    /** From this many days before arrival a reminder goes out every round and is marked URGENT. */
    urgentDays: number
  }
  emailToGuest: boolean
  emailToAgent: boolean
  /** CC on every mail (Travel Experience team, managers …). */
  cc: string[]
  ccFileHandler: boolean
  /** CC the extra addresses the agent directory holds for the booking's agent. */
  ccAgentDirectory: boolean
  whatsappTo: WhatsAppTarget
  /** Let GPT write the friendly opening paragraph (the checklist itself is always fixed text). */
  aiWrittenIntro: boolean
  replyAi: {
    enabled: boolean
    mode: ReplyMode
    /** Below this the extraction is queued for review even in auto mode. */
    minConfidence: number
    /** Thank the sender in the same thread and say what is still missing. */
    ackReply: boolean
    /** How often the thread replies are read. */
    everyMinutes: number
  }
  /** Empty = every country. */
  countries: MdCountry[]
  maxPerRun: number
  signature: string
  // Run state
  lastRunKey: string | null
  lastRunAt: string | null
  lastStatus: string | null
  lastError: string | null
  lastReplySweepAt: string | null
  history: MdRun[]
}

export const DEFAULT_MD_CONFIG: MissingDetailsConfig = {
  enabled: false,
  pageDays: 11,
  triggerDays: 10,
  checks: { arrivalFlight: true, departureFlight: true, ownHotel: true, guestPhone: true, guestEmail: true },
  flightRule: 'arrival_departure',
  channels: { email: true, whatsapp: true },
  hour: 10,
  minute: 0,
  timezone: 'Asia/Colombo',
  days: [0, 1, 2, 3, 4, 5, 6],
  reminder: { mode: 'daily', everyDays: 2, maxReminders: 6, urgentDays: 3 },
  emailToGuest: true,
  emailToAgent: true,
  cc: [],
  ccFileHandler: true,
  ccAgentDirectory: true,
  whatsappTo: 'route',
  aiWrittenIntro: true,
  replyAi: { enabled: true, mode: 'auto', minConfidence: 0.7, ackReply: true, everyMinutes: 10 },
  countries: [],
  maxPerRun: 150,
  signature: 'Travel Experience Team',
  lastRunKey: null,
  lastRunAt: null,
  lastStatus: null,
  lastError: null,
  lastReplySweepAt: null,
  history: [],
}

const clamp = (n: unknown, lo: number, hi: number, fb: number) => {
  const v = Number(n)
  return Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : fb
}
const int = (n: unknown, lo: number, hi: number, fb: number) => Math.trunc(clamp(n, lo, hi, fb))
const bool = (v: unknown, fb: boolean) => (typeof v === 'boolean' ? v : fb)
const oneOf = <T extends string>(v: unknown, list: readonly T[], fb: T): T => (list.includes(v as T) ? (v as T) : fb)

function cleanEmailList(v: unknown, fb: string[]): string[] {
  if (v === undefined) return fb
  const raw = Array.isArray(v) ? v : String(v ?? '').split(/[,;\n]/)
  const out = new Set<string>()
  for (const x of raw) {
    const s = String(x ?? '').trim().toLowerCase()
    if (EMAIL_RE.test(s)) out.add(s)
  }
  return Array.from(out).slice(0, 30)
}

function validTz(tz: unknown, fb: string): string {
  const s = String(tz ?? '').trim()
  if (!s) return fb
  try { new Intl.DateTimeFormat('en-GB', { timeZone: s }); return s } catch { return fb }
}

/** Normalises stored JSON or a request body into valid settings. */
export function cleanMdConfig(raw: unknown, base: MissingDetailsConfig = DEFAULT_MD_CONFIG): MissingDetailsConfig {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Partial<MissingDetailsConfig>
  const ch = (r.checks ?? {}) as Partial<MissingChecks>
  const rem = (r.reminder ?? {}) as Partial<MissingDetailsConfig['reminder']>
  const ai = (r.replyAi ?? {}) as Partial<MissingDetailsConfig['replyAi']>
  const chn = (r.channels ?? {}) as Partial<MissingDetailsConfig['channels']>
  const days = Array.isArray(r.days)
    ? Array.from(new Set(r.days.map(Number).filter(d => Number.isInteger(d) && d >= 0 && d <= 6))).sort()
    : base.days
  const countries = Array.isArray(r.countries)
    ? Array.from(new Set(r.countries.filter((c): c is MdCountry => MD_COUNTRIES.includes(c as MdCountry))))
    : base.countries
  return {
    enabled: bool(r.enabled, base.enabled),
    pageDays: int(r.pageDays, 1, 60, base.pageDays),
    triggerDays: int(r.triggerDays, 0, 60, base.triggerDays),
    checks: {
      arrivalFlight: bool(ch.arrivalFlight, base.checks.arrivalFlight),
      departureFlight: bool(ch.departureFlight, base.checks.departureFlight),
      ownHotel: bool(ch.ownHotel, base.checks.ownHotel),
      guestPhone: bool(ch.guestPhone, base.checks.guestPhone),
      guestEmail: bool(ch.guestEmail, base.checks.guestEmail),
    },
    flightRule: oneOf(r.flightRule, ['arrival_departure', 'any'] as const, base.flightRule),
    channels: { email: bool(chn.email, base.channels.email), whatsapp: bool(chn.whatsapp, base.channels.whatsapp) },
    hour: int(r.hour, 0, 23, base.hour),
    minute: int(r.minute, 0, 59, base.minute),
    timezone: validTz(r.timezone, base.timezone),
    days: days.length ? days : base.days,
    reminder: {
      mode: oneOf(rem.mode, ['daily', 'every_n_days', 'off'] as const, base.reminder.mode),
      everyDays: int(rem.everyDays, 1, 14, base.reminder.everyDays),
      maxReminders: int(rem.maxReminders, 0, 30, base.reminder.maxReminders),
      urgentDays: int(rem.urgentDays, 0, 14, base.reminder.urgentDays),
    },
    emailToGuest: bool(r.emailToGuest, base.emailToGuest),
    emailToAgent: bool(r.emailToAgent, base.emailToAgent),
    cc: cleanEmailList(r.cc, base.cc),
    ccFileHandler: bool(r.ccFileHandler, base.ccFileHandler),
    ccAgentDirectory: bool(r.ccAgentDirectory, base.ccAgentDirectory),
    whatsappTo: oneOf(r.whatsappTo, ['route', 'guest', 'agent', 'both'] as const, base.whatsappTo),
    aiWrittenIntro: bool(r.aiWrittenIntro, base.aiWrittenIntro),
    replyAi: {
      enabled: bool(ai.enabled, base.replyAi.enabled),
      mode: oneOf(ai.mode, ['auto', 'review'] as const, base.replyAi.mode),
      minConfidence: Math.round(clamp(ai.minConfidence, 0, 1, base.replyAi.minConfidence) * 100) / 100,
      ackReply: bool(ai.ackReply, base.replyAi.ackReply),
      everyMinutes: int(ai.everyMinutes, 5, 240, base.replyAi.everyMinutes),
    },
    countries,
    maxPerRun: int(r.maxPerRun, 1, 1000, base.maxPerRun),
    signature: String(r.signature ?? base.signature).trim().slice(0, 120) || DEFAULT_MD_CONFIG.signature,
    lastRunKey: r.lastRunKey !== undefined ? (r.lastRunKey ?? null) : base.lastRunKey,
    lastRunAt: r.lastRunAt !== undefined ? (r.lastRunAt ?? null) : base.lastRunAt,
    lastStatus: r.lastStatus !== undefined ? (r.lastStatus ?? null) : base.lastStatus,
    lastError: r.lastError !== undefined ? (r.lastError ?? null) : base.lastError,
    lastReplySweepAt: r.lastReplySweepAt !== undefined ? (r.lastReplySweepAt ?? null) : base.lastReplySweepAt,
    history: Array.isArray(r.history) ? r.history.slice(0, 20) : base.history,
  }
}

export function checksFrom(cfg: MissingDetailsConfig): MissingChecks { return cfg.checks }

// ── Per-booking outreach state (shape shared with the page) ─────────────────

export type OutreachEventKind =
  | 'mail' | 'reminder' | 'whatsapp' | 'upload' | 'reply' | 'ai-applied' | 'ai-suggested'
  | 'ack' | 'paused' | 'resumed' | 'resolved' | 'staff-applied' | 'error'

export interface OutreachEvent {
  at: string
  kind: OutreachEventKind
  by: string | null
  summary: string
  ok: boolean
}

/** What the AI (or the guest form) found — the one shape `applyDetails` takes. */
export interface ExtractedFlight {
  flightNo: string
  date: string
  fromApt: string
  depTime: string
  toApt: string
  arrTime: string
  airline?: string
  direction?: 'arrival' | 'departure' | 'other'
}
export interface ExtractedHotel { stayId: string; hotel: string; address?: string; phone?: string }
export interface ExtractedDetails {
  guestEmail?: string
  guestPhone?: string
  flights?: ExtractedFlight[]
  hotels?: ExtractedHotel[]
}

export interface AiSuggestion {
  id: string
  at: string
  from: string
  messageId: string
  details: ExtractedDetails
  confidence: number
  summary: string
  status: 'pending' | 'applied' | 'dismissed'
  decidedBy?: string | null
  decidedAt?: string | null
  result?: string | null
}

export interface OutreachState {
  threadId: string | null
  conversationId: string | null
  mailboxUser: string | null
  subject: string | null
  firstSentAt: string | null
  lastSentAt: string | null
  /** Local (settings timezone) day of the last automatic or manual send. */
  lastSentDay: string | null
  mails: number
  reminders: number
  whatsapps: number
  uploads: number
  replies: number
  paused: boolean
  pausedBy: string | null
  resolvedAt: string | null
  lastMissing: MissingKey[]
  processedReplyIds: string[]
  suggestions: AiSuggestion[]
  events: OutreachEvent[]
}

export const EMPTY_STATE: OutreachState = {
  threadId: null, conversationId: null, mailboxUser: null, subject: null,
  firstSentAt: null, lastSentAt: null, lastSentDay: null,
  mails: 0, reminders: 0, whatsapps: 0, uploads: 0, replies: 0,
  paused: false, pausedBy: null, resolvedAt: null, lastMissing: [],
  processedReplyIds: [], suggestions: [], events: [],
}

// ── Page payload ─────────────────────────────────────────────────────────────

export type OutreachStage = 'none' | 'sent' | 'replied' | 'received' | 'resolved' | 'paused'

export interface MdRow {
  bookingRef: string
  isNumber: string | null
  status: string
  country: string | null
  agent: string | null
  source: 'B2B' | 'B2C'
  fileHandler: string | null
  leadName: string | null
  pax: number
  destination: string | null
  arrival: string
  departure: string
  daysToGo: number
  marks: { hotelOnly: boolean; flightOnly: boolean; activityOnly: boolean; test: boolean }
  contacts: { guestEmails: string[]; guestPhone: string | null; agentEmail: string | null; agentPhone: string | null }
  missing: MissingItem[]
  waived: { key: MissingKey; why: string }[]
  flightsOnFile: number
  outreach: {
    stage: OutreachStage
    mails: number
    reminders: number
    whatsapps: number
    uploads: number
    replies: number
    pendingSuggestions: number
    firstSentAt: string | null
    lastSentAt: string | null
    paused: boolean
    resolvedAt: string | null
  }
}

export interface MdListPayload {
  from: string
  to: string
  today: string
  rows: MdRow[]
  config: { enabled: boolean; triggerDays: number; pageDays: number; channels: { email: boolean; whatsapp: boolean }; replyMode: ReplyMode; replyAi: boolean }
  canManage: boolean
}

export function stageOf(s: OutreachState | null, missingCount: number): OutreachStage {
  if (!s) return 'none'
  if (s.paused) return 'paused'
  if (missingCount === 0 && (s.mails > 0 || s.whatsapps > 0)) return 'resolved'
  if (s.uploads > 0 || s.events.some(e => e.kind === 'ai-applied' || e.kind === 'staff-applied')) return 'received'
  if (s.replies > 0) return 'replied'
  if (s.mails > 0 || s.whatsapps > 0) return 'sent'
  return 'none'
}

export const STAGE_META: Record<OutreachStage, { label: string; tone: string }> = {
  none:     { label: 'Not contacted', tone: 'bg-slate-100 text-slate-600 border-slate-200' },
  sent:     { label: 'Asked',         tone: 'bg-blue-50 text-blue-700 border-blue-200' },
  replied:  { label: 'Replied',       tone: 'bg-violet-50 text-violet-700 border-violet-200' },
  received: { label: 'Partly received', tone: 'bg-amber-50 text-amber-700 border-amber-200' },
  resolved: { label: 'Complete',      tone: 'bg-emerald-50 text-emerald-700 border-emerald-200' },
  paused:   { label: 'Paused',        tone: 'bg-zinc-100 text-zinc-600 border-zinc-300' },
}
