/**
 * MC Report automations — the shape of one automation, its defaults and the
 * keyword-tracker matcher. Client-safe: no Prisma, no Node.
 *
 * An automation is "this MC Report view, sent on a timetable": a date window
 * (today, tomorrow, next 7 days…), the chart filters (deep search, flow,
 * service, country…), keyword trackers that split and count the movements
 * (VinWonders, Symphony of the Sea, Vinpearl Safari…), and where it goes —
 * email with the Excel attached, and optionally WhatsApp with the same file.
 */
import { EMPTY_FILTERS, type AdvancedFilters, type FlowFilter, type CancelMode, type DriverState } from '@/lib/mc-report-filters'

// ─── Shape ────────────────────────────────────────────────────────────────────

export type McWindowMode = 'today' | 'tomorrow' | 'yesterday' | 'next3' | 'next7' | 'thisWeek' | 'nextWeek' | 'last7'

export const WINDOW_MODES: { key: McWindowMode; label: string; hint: string }[] = [
  { key: 'today',    label: 'Today',         hint: 'Movements on the send day' },
  { key: 'tomorrow', label: 'Tomorrow',      hint: 'Movements the day after the send' },
  { key: 'yesterday',label: 'Yesterday',     hint: 'Recap of the day before' },
  { key: 'next3',    label: 'Next 3 days',   hint: 'Send day + 2' },
  { key: 'next7',    label: 'Next 7 days',   hint: 'Send day + 6' },
  { key: 'thisWeek', label: 'This week',     hint: 'Monday → Sunday of the send day' },
  { key: 'nextWeek', label: 'Next week',     hint: 'The following Monday → Sunday' },
  { key: 'last7',    label: 'Last 7 days',   hint: 'Six days back → send day' },
]

/** Where a tracker looks for its keywords. */
export type TrackerScope = 'movement' | 'everything'

export interface McTracker {
  id: string
  label: string
  emoji: string
  /** Hex colour for its card, bar and Excel tab. */
  color: string
  /** Any one of these matching puts the movement in this tracker. */
  keywords: string[]
}

export type McAccentKey = 'ocean' | 'teal' | 'violet' | 'sunset' | 'rose' | 'slate'

export const MC_ACCENTS: Record<McAccentKey, { label: string; from: string; via: string; to: string; ink: string; soft: string }> = {
  ocean:  { label: 'Ocean',  from: '#0c4a6e', via: '#0369a1', to: '#06b6d4', ink: '#0369a1', soft: '#e0f2fe' },
  teal:   { label: 'Lagoon', from: '#134e4a', via: '#0f766e', to: '#14b8a6', ink: '#0f766e', soft: '#ccfbf1' },
  violet: { label: 'Aurora', from: '#1e1b4b', via: '#6d28d9', to: '#db2777', ink: '#6d28d9', soft: '#ede9fe' },
  sunset: { label: 'Sunset', from: '#7c2d12', via: '#ea580c', to: '#f59e0b', ink: '#c2410c', soft: '#ffedd5' },
  rose:   { label: 'Coral',  from: '#881337', via: '#e11d48', to: '#fb7185', ink: '#be123c', soft: '#ffe4e6' },
  slate:  { label: 'Night',  from: '#020617', via: '#1e293b', to: '#475569', ink: '#334155', soft: '#f1f5f9' },
}

export interface McAutoSections {
  /** KPI tiles: movements, tours, guests, arrivals, departures, needs driver. */
  kpis: boolean
  /** One card per keyword tracker with its counts and share bar. */
  trackers: boolean
  /** Under each tracker, the movements it caught. */
  trackerTables: boolean
  /** Movements that matched no tracker. */
  otherTable: boolean
  /** Movements still without a driver / vendor. */
  needsDriver: boolean
  /** Hour-by-hour timeline of the window's first day. */
  timeline: boolean
  /** Locations league table. */
  locations: boolean
}

export interface McAutoReport {
  id: string
  name: string
  emoji: string
  description: string
  enabled: boolean

  schedule: {
    /** Days of week it sends on: 0 = Sunday … 6 = Saturday. All seven = daily. */
    days: number[]
    hour: number
    minute: number
    timezone: string
  }
  window: McWindowMode

  filters: {
    /** Page deep search. Several terms separated by commas match ANY of them. */
    deepSearch: string
    /** Server Tour Ref / IS / Agent ID box. */
    search: string
    serviceType: string
    /** '' = every country the owner may see. */
    country: string
    adv: AdvancedFilters
  }

  trackers: McTracker[]
  trackerScope: TrackerScope
  /** Show the "Other movements" bucket for rows no tracker caught. */
  showOther: boolean

  email: {
    enabled: boolean
    to: string[]
    cc: string[]
    bcc: string[]
    /** Tokens: {name} {date} {window} {total} {tours} {guests} {top} */
    subject: string
    /** A short note printed under the hero. */
    intro: string
  }
  whatsapp: {
    enabled: boolean
    numbers: string[]
    /** Send the Excel as a document after the summary text. */
    attachExcel: boolean
  }

  content: {
    attachExcel: boolean
    /** Add the full MC workbook tabs (Needs Allocation, Day by Day…) after the tracker tabs. */
    fullWorkbook: boolean
    sections: McAutoSections
    /** Rows per table in the mail body; the Excel always carries every row. */
    maxRows: number
    accent: McAccentKey
    /** Skip the send when the window has no matching movements. */
    skipIfEmpty: boolean
  }

  ownerId: string | null
  ownerName: string | null
  createdAt: string
  updatedAt: string

  /** Run state — written by the runner only. */
  lastRunKey: string | null
  lastRunAt: string | null
  lastStatus: 'ok' | 'error' | 'skipped' | null
  lastError: string | null
  history: McAutoRunLog[]
}

export interface McAutoRunLog {
  at: string
  trigger: 'schedule' | 'manual' | 'test'
  by: string | null
  status: 'ok' | 'error' | 'skipped'
  window: string
  movements: number
  tours: number
  emails: number
  whatsapp: number
  whatsappFailed: number
  note: string | null
}

// ─── Defaults ─────────────────────────────────────────────────────────────────

export const TRACKER_COLORS = ['#7c3aed', '#0ea5e9', '#16a34a', '#f59e0b', '#e11d48', '#0d9488', '#9333ea', '#ea580c', '#2563eb', '#db2777']

/** The Phu Quoc starter: the three attractions the desk counts tickets for. */
export const PHU_QUOC_TRACKERS: McTracker[] = [
  { id: 'vinwonders', label: 'VinWonders', emoji: '🎢', color: '#7c3aed', keywords: ['VinWonders', 'Vin Wonders'] },
  { id: 'symphony', label: 'Symphony of the Sea Show', emoji: '🎆', color: '#0ea5e9', keywords: ['Symphony of the Sea Show', 'Symphony of the Sea'] },
  { id: 'safari', label: 'Vinpearl Safari', emoji: '🦒', color: '#16a34a', keywords: ['Vinpearl Safari', 'Vin Safari'] },
]

export const DEFAULT_SECTIONS: McAutoSections = {
  kpis: true, trackers: true, trackerTables: true, otherTable: true, needsDriver: true, timeline: true, locations: false,
}

export function blankAutomation(partial: Partial<McAutoReport> = {}): McAutoReport {
  const now = new Date().toISOString()
  return {
    id: '',
    name: 'Phu Quoc morning brief',
    emoji: '🌅',
    description: '',
    enabled: true,
    schedule: { days: [0, 1, 2, 3, 4, 5, 6], hour: 5, minute: 0, timezone: 'Asia/Colombo' },
    window: 'today',
    filters: { deepSearch: 'phu quoc', search: '', serviceType: '', country: '', adv: { ...EMPTY_FILTERS } },
    trackers: PHU_QUOC_TRACKERS.map(t => ({ ...t, keywords: [...t.keywords] })),
    trackerScope: 'movement',
    showOther: true,
    email: {
      enabled: true, to: [], cc: [], bcc: [],
      subject: '{emoji} {name} · {date} — {total} movements · {top}',
      intro: '',
    },
    whatsapp: { enabled: false, numbers: [], attachExcel: true },
    content: {
      attachExcel: true, fullWorkbook: true, sections: { ...DEFAULT_SECTIONS }, maxRows: 60, accent: 'ocean', skipIfEmpty: false,
    },
    ownerId: null, ownerName: null, createdAt: now, updatedAt: now,
    lastRunKey: null, lastRunAt: null, lastStatus: null, lastError: null, history: [],
    ...partial,
  }
}

// ─── Sanitising (server trusts nothing the browser sends) ─────────────────────

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
const HEX_RE = /^#[0-9a-f]{6}$/i
const FLOWS: FlowFilter[] = ['all', 'arrivals', 'departures', 'airport', 'touring']
const CANCEL_MODES: CancelMode[] = ['show', 'hide', 'only']
const DRIVER_STATES: DriverState[] = ['needs', 'assigned', 'na']
const COUNTRIES = new Set(['', 'VIETNAM', 'SRILANKA', 'SINGAPORE_MALAYSIA', 'SINGAPORE', 'MALAYSIA'])

const str = (v: unknown, max: number, fallback = '') => (typeof v === 'string' ? v.trim().slice(0, max) : fallback)
const bool = (v: unknown, fallback: boolean) => (typeof v === 'boolean' ? v : fallback)
const int = (v: unknown, min: number, max: number, fallback: number) => {
  const n = Number(v)
  return Number.isFinite(n) ? Math.min(max, Math.max(min, Math.trunc(n))) : fallback
}
const strList = (v: unknown, max: number, each: number) =>
  (Array.isArray(v) ? v : []).filter((x): x is string => typeof x === 'string').map(x => x.trim().slice(0, each)).filter(Boolean).slice(0, max)

export function normalizeEmails(v: unknown): string[] {
  const raw = Array.isArray(v) ? v : String(v ?? '').split(/[,;\s]+/)
  const out: string[] = []
  for (const x of raw) {
    const a = String(x ?? '').trim().toLowerCase()
    if (a && EMAIL_RE.test(a) && !out.includes(a)) out.push(a)
  }
  return out.slice(0, 40)
}

/** Digits only, with country code; a leading 0 is not guessed at. */
export function normalizePhones(v: unknown): string[] {
  const raw = Array.isArray(v) ? v : String(v ?? '').split(/[,;\n]+/)
  const out: string[] = []
  for (const x of raw) {
    const d = String(x ?? '').replace(/[^\d]/g, '')
    if (d.length >= 8 && d.length <= 15 && !out.includes(d)) out.push(d)
  }
  return out.slice(0, 20)
}

function cleanAdv(v: unknown): AdvancedFilters {
  const a = (v && typeof v === 'object' ? v : {}) as Partial<AdvancedFilters>
  const list = <T extends string>(x: unknown, allowed?: readonly T[]) =>
    (Array.isArray(x) ? x : []).filter((s): s is T => typeof s === 'string' && (!allowed || allowed.includes(s as T))).slice(0, 50)
  return {
    ...EMPTY_FILTERS,
    flow: FLOWS.includes(a.flow as FlowFilter) ? a.flow as FlowFilter : 'all',
    times: list(a.times),
    driver: list(a.driver, DRIVER_STATES),
    stages: list(a.stages),
    airports: list(a.airports),
    agents: list(a.agents),
    locations: list(a.locations),
    drivers: list(a.drivers),
    flags: list(a.flags),
    sources: list(a.sources),
    cancelled: CANCEL_MODES.includes(a.cancelled as CancelMode) ? a.cancelled as CancelMode : 'hide',
    tests: CANCEL_MODES.includes(a.tests as CancelMode) ? a.tests as CancelMode : 'hide',
  } as AdvancedFilters
}

function cleanTrackers(v: unknown): McTracker[] {
  const seen = new Set<string>()
  return (Array.isArray(v) ? v : []).slice(0, 12).map((raw, i) => {
    const t = (raw && typeof raw === 'object' ? raw : {}) as Partial<McTracker>
    let id = str(t.id, 40).replace(/[^\w-]/g, '') || `t${i + 1}`
    while (seen.has(id)) id = `${id}_${i}`
    seen.add(id)
    return {
      id,
      label: str(t.label, 60) || `Tracker ${i + 1}`,
      emoji: Array.from(str(t.emoji, 8)).slice(0, 2).join('') || '🏷️',
      color: HEX_RE.test(String(t.color ?? '')) ? String(t.color) : TRACKER_COLORS[i % TRACKER_COLORS.length],
      keywords: strList(t.keywords, 12, 80),
    }
  }).filter(t => t.keywords.length > 0)
}

/** A complete, safe automation from untrusted input, keeping run state from `prev`. */
export function sanitizeAutomation(input: unknown, prev?: McAutoReport): McAutoReport {
  const i = (input && typeof input === 'object' ? input : {}) as Partial<McAutoReport>
  const base = prev ?? blankAutomation()
  const sch = (i.schedule ?? {}) as Partial<McAutoReport['schedule']>
  const fil = (i.filters ?? {}) as Partial<McAutoReport['filters']>
  const em = (i.email ?? {}) as Partial<McAutoReport['email']>
  const wa = (i.whatsapp ?? {}) as Partial<McAutoReport['whatsapp']>
  const co = (i.content ?? {}) as Partial<McAutoReport['content']>
  const sec = (co.sections ?? {}) as Partial<McAutoSections>
  const days = Array.from(new Set((Array.isArray(sch.days) ? sch.days : base.schedule.days).map(Number)))
    .filter(d => Number.isInteger(d) && d >= 0 && d <= 6).sort()
  let tz = str(sch.timezone, 60, base.schedule.timezone) || 'Asia/Colombo'
  try { new Intl.DateTimeFormat('en-US', { timeZone: tz }) } catch { tz = 'Asia/Colombo' }

  return {
    ...base,
    name: str(i.name, 80) || base.name || 'MC automation',
    emoji: Array.from(str(i.emoji, 8)).slice(0, 2).join('') || base.emoji || '📬',
    description: str(i.description, 240, base.description),
    enabled: bool(i.enabled, base.enabled),
    schedule: {
      days: days.length ? days : [0, 1, 2, 3, 4, 5, 6],
      hour: int(sch.hour, 0, 23, base.schedule.hour),
      minute: int(sch.minute, 0, 59, base.schedule.minute),
      timezone: tz,
    },
    window: WINDOW_MODES.some(w => w.key === i.window) ? i.window as McWindowMode : base.window,
    filters: {
      deepSearch: str(fil.deepSearch, 200),
      search: str(fil.search, 80),
      serviceType: str(fil.serviceType, 40).replace(/[^A-Z_]/g, ''),
      country: COUNTRIES.has(String(fil.country ?? '')) ? String(fil.country ?? '') : '',
      adv: cleanAdv(fil.adv),
    },
    trackers: i.trackers !== undefined ? cleanTrackers(i.trackers) : base.trackers,
    trackerScope: i.trackerScope === 'everything' ? 'everything' : 'movement',
    showOther: bool(i.showOther, base.showOther),
    email: {
      enabled: bool(em.enabled, base.email.enabled),
      to: em.to !== undefined ? normalizeEmails(em.to) : base.email.to,
      cc: em.cc !== undefined ? normalizeEmails(em.cc) : base.email.cc,
      bcc: em.bcc !== undefined ? normalizeEmails(em.bcc) : base.email.bcc,
      subject: str(em.subject, 200) || base.email.subject,
      intro: str(em.intro, 1200, ''),
    },
    whatsapp: {
      enabled: bool(wa.enabled, base.whatsapp.enabled),
      numbers: wa.numbers !== undefined ? normalizePhones(wa.numbers) : base.whatsapp.numbers,
      attachExcel: bool(wa.attachExcel, base.whatsapp.attachExcel),
    },
    content: {
      attachExcel: bool(co.attachExcel, base.content.attachExcel),
      fullWorkbook: bool(co.fullWorkbook, base.content.fullWorkbook),
      sections: {
        kpis: bool(sec.kpis, base.content.sections.kpis),
        trackers: bool(sec.trackers, base.content.sections.trackers),
        trackerTables: bool(sec.trackerTables, base.content.sections.trackerTables),
        otherTable: bool(sec.otherTable, base.content.sections.otherTable),
        needsDriver: bool(sec.needsDriver, base.content.sections.needsDriver),
        timeline: bool(sec.timeline, base.content.sections.timeline),
        locations: bool(sec.locations, base.content.sections.locations),
      },
      maxRows: int(co.maxRows, 5, 300, base.content.maxRows),
      accent: (co.accent && co.accent in MC_ACCENTS ? co.accent : base.content.accent) as McAccentKey,
      skipIfEmpty: bool(co.skipIfEmpty, base.content.skipIfEmpty),
    },
  }
}

/** Problems that would stop a send — shown in the editor before saving. */
export function automationProblems(a: McAutoReport): string[] {
  const out: string[] = []
  if (!a.email.enabled && !a.whatsapp.enabled) out.push('Turn on email or WhatsApp — otherwise nothing is sent.')
  if (a.email.enabled && !a.email.to.length) out.push('Add at least one email recipient in "To".')
  if (a.whatsapp.enabled && !a.whatsapp.numbers.length) out.push('Add at least one WhatsApp number.')
  if (!a.schedule.days.length) out.push('Pick at least one day to send on.')
  return out
}

// ─── Keyword trackers ─────────────────────────────────────────────────────────

/**
 * Lower-case, accents stripped, every non-letter/digit removed. "VinWonders",
 * "Vin Wonders" and "VINWONDERS!" all become "vinwonders", and "Phú Quốc"
 * becomes "phuquoc" — so a keyword typed one way still finds the other.
 */
export function squash(s: string): string {
  return s.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/đ/gi, 'd').toLowerCase().replace(/[^a-z0-9]+/g, '')
}

export function trackerMatches(text: string, t: McTracker): string | null {
  const hay = squash(text)
  for (const k of t.keywords) {
    const needle = squash(k)
    if (needle && hay.includes(needle)) return k
  }
  return null
}

/** Human description of when it sends, e.g. "Every day · 05:00 Asia/Colombo". */
export function describeSchedule(s: McAutoReport['schedule']): string {
  const names = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
  const d = [...s.days].sort()
  const when = d.length === 7 ? 'Every day'
    : d.join() === '1,2,3,4,5' ? 'Weekdays'
      : d.join() === '0,6' ? 'Weekends'
        : d.length === 1 ? `Every ${names[d[0]]}` : d.map(x => names[x]).join(' · ')
  return `${when} · ${String(s.hour).padStart(2, '0')}:${String(s.minute).padStart(2, '0')} ${s.timezone.split('/').pop()?.replace(/_/g, ' ')}`
}

export const TIMEZONES = [
  { key: 'Asia/Colombo', label: 'Sri Lanka (GMT+5:30)' },
  { key: 'Asia/Ho_Chi_Minh', label: 'Vietnam (GMT+7)' },
  { key: 'Asia/Singapore', label: 'Singapore / Malaysia (GMT+8)' },
  { key: 'Asia/Dubai', label: 'Dubai (GMT+4)' },
  { key: 'Asia/Kolkata', label: 'India (GMT+5:30)' },
]
