/**
 * SIC templates — client-safe.
 *
 * A SIC template is a saved seat-in-coach tour the Vietnam desk books again and
 * again ("Full-Day Vung Tau Tour with Lunch — VN Lotus"): the operator and its
 * contacts, what is included (coach, meals, day cruise, tickets, guide), the
 * usual pickup window, the itinerary and the per-adult / per-child rate.
 * Picking one fills the SIC service in one click; the cost is worked out from
 * the booking's pax.
 *
 * Stored one per row in system_settings (`vn_sic_template:<id>`) — no table.
 */
import { CURRENCIES, joinMulti, splitMulti, type MovementContext, type ServiceMeta } from './shared'

export const SIC_TEMPLATE_PREFIX = 'vn_sic_template:'

export interface SicTemplate {
  id: string
  name: string
  /** The service title the template writes (defaults to the name). */
  title: string
  city: string | null
  providerName: string | null
  supplierId: string | null
  contactName: string | null
  contactPhone: string | null
  contactEmail: string | null
  includes: string[]
  timeFrom: string | null
  timeTo: string | null
  pickupPoint: string | null
  dropPoint: string | null
  itinerary: string | null
  guideLanguage: string | null
  rateAdult: number | null
  rateChild: number | null
  currency: string
  notes: string | null
  /** Extra words that should match this template to a movement ("vung tau, jesus statue"). */
  keywords: string | null
  isActive: boolean
  uses: number
  lastUsedAt: string | null
  createdByName: string | null
  updatedByName: string | null
  createdAt: string
  updatedAt: string
}

export type SicTemplateInput = Omit<SicTemplate, 'id' | 'uses' | 'lastUsedAt' | 'createdByName' | 'updatedByName' | 'createdAt' | 'updatedAt'>

const str = (v: unknown, max: number): string | null => {
  if (v === null || v === undefined) return null
  const s = String(v).replace(/\s+/g, ' ').trim()
  return s ? s.slice(0, max) : null
}
const money = (v: unknown): number | null => {
  if (v === null || v === undefined || v === '') return null
  const n = Number(String(v).replace(/[,\s₫$]/g, ''))
  return Number.isFinite(n) && n >= 0 && n < 1e12 ? n : null
}
const hhmm = (v: unknown): string | null => {
  const s = str(v, 16)
  return s && /^\d{1,2}:\d{2}$/.test(s) ? s.padStart(5, '0') : s
}

/** Clean what the editor / settings page sent. */
export function sanitiseTemplateInput(raw: unknown): { ok: true; value: SicTemplateInput } | { ok: false; error: string } {
  if (!raw || typeof raw !== 'object') return { ok: false, error: 'No template given' }
  const r = raw as Record<string, unknown>
  const name = str(r.name, 200)
  if (!name) return { ok: false, error: 'Give the template a name' }
  const email = str(r.contactEmail, 191)
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return { ok: false, error: 'The contact email does not look right' }
  const inc = Array.isArray(r.includes) ? r.includes.map(String) : splitMulti(r.includes)
  return {
    ok: true,
    value: {
      name,
      title: str(r.title, 500) ?? name,
      city: str(r.city, 120),
      providerName: str(r.providerName, 191),
      supplierId: str(r.supplierId, 64),
      contactName: str(r.contactName, 191),
      contactPhone: str(r.contactPhone, 64),
      contactEmail: email,
      includes: Array.from(new Set(inc.map(x => x.trim()).filter(Boolean))).slice(0, 20),
      timeFrom: hhmm(r.timeFrom),
      timeTo: hhmm(r.timeTo),
      pickupPoint: str(r.pickupPoint, 500),
      dropPoint: str(r.dropPoint, 500),
      itinerary: str(r.itinerary, 1000),
      guideLanguage: str(r.guideLanguage, 60),
      rateAdult: money(r.rateAdult),
      rateChild: money(r.rateChild),
      currency: (CURRENCIES as readonly string[]).includes(String(r.currency)) ? String(r.currency) : 'VND',
      notes: r.notes === null || r.notes === undefined ? null : String(r.notes).trim().slice(0, 2000) || null,
      keywords: str(r.keywords, 500),
      isActive: r.isActive !== false,
    },
  }
}

/** Template → the SIC service fields it fills. Empty template values keep what the form has. */
export function templateMeta(t: SicTemplate, current: ServiceMeta = {}): ServiceMeta {
  return {
    ...current,
    includes: t.includes.length ? joinMulti(t.includes) : (current.includes ?? null),
    pickupPoint: t.pickupPoint || (current.pickupPoint ?? null),
    dropPoint: t.dropPoint || (current.dropPoint ?? null),
    itinerary: t.itinerary || (current.itinerary ?? null),
    guideLanguage: t.guideLanguage || (current.guideLanguage ?? null),
    rateAdult: t.rateAdult !== null ? String(t.rateAdult) : (current.rateAdult ?? null),
    rateChild: t.rateChild !== null ? String(t.rateChild) : (current.rateChild ?? null),
    templateId: t.id,
  }
}

/** Total cost from per-pax rates; null when there is no rate. */
export function sicCost(rateAdult: unknown, rateChild: unknown, adults: number | null, children: number | null): number | null {
  const a = money(rateAdult)
  const c = money(rateChild)
  if (a === null && c === null) return null
  return (a ?? 0) * (adults ?? 0) + (c ?? a ?? 0) * (children ?? 0)
}

const norm = (s: string | null | undefined) =>
  String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/đ/gi, 'd').toLowerCase()

const STOP = new Set(['the', 'and', 'with', 'tour', 'day', 'full', 'half', 'sic', 'to', 'of', 'in', 'a', 'at', 'from', 'trip'])
const words = (s: string) => norm(s).split(/[^a-z0-9]+/).filter(w => w.length > 2 && !STOP.has(w))

/**
 * How well a template fits a movement, 0–100. Words of the template's name,
 * title and keywords found in the movement's activity / places, plus its city.
 */
export function templateScore(t: SicTemplate, m: MovementContext | null): number {
  if (!m) return 0
  const text = norm([m.toPoint, m.details, m.location, m.fromPoint, m.serviceType].filter(Boolean).join(' '))
  if (!text.trim()) return 0
  const keys = Array.from(new Set([...words(t.name), ...words(t.title), ...words(t.keywords ?? '')]))
  if (!keys.length) return 0
  const hits = keys.filter(k => text.includes(k)).length
  let score = Math.round((hits / Math.min(keys.length, 6)) * 80)
  if (t.city && text.includes(norm(t.city))) score += 15
  if (norm(m.toPoint).includes(norm(t.title)) || norm(t.title).includes(norm(m.toPoint) || '\u0000')) score += 25
  return Math.min(100, score)
}

/** Active templates for a movement, best match first, then most used. */
export function rankTemplates(list: SicTemplate[], m: MovementContext | null, q = ''): (SicTemplate & { score: number })[] {
  const query = norm(q).trim()
  return list
    .filter(t => t.isActive)
    .filter(t => !query || norm(`${t.name} ${t.title} ${t.providerName ?? ''} ${t.city ?? ''} ${t.keywords ?? ''}`).includes(query))
    .map(t => ({ ...t, score: templateScore(t, m) }))
    .sort((a, b) => b.score - a.score || b.uses - a.uses || a.name.localeCompare(b.name))
}
