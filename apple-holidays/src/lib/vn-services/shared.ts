/**
 * Vietnam agenda services — shared, client-safe.
 *
 * A Vietnam movement is run by more than its driver: a transport company, a
 * restaurant, a hotel night, a Ha Long day cruise and one or several attraction
 * tickets can all hang off the same day. Each one is a "service" here, booked
 * with its own supplier and moved Planned → Requested → Confirmed on its own.
 *
 * Everything in this file is pure: the kinds and their forms, the statuses,
 * what a movement suggests, how a new service is pre-filled from the movement
 * and the booking, input validation (used by the API), and the supplier request
 * text staff copy into WhatsApp or email. Nothing here sends anything.
 */

import { parse12h, to12h } from '@/lib/clock-time'

// ── Kinds ────────────────────────────────────────────────────────────────────

/**
 * SIC = a seat-in-coach (shared / join-in) tour bought from one operator as a
 * package — the coach, the meals, a day cruise, entrance tickets and a guide
 * can all be inside it, so it is booked as ONE service with an "Includes" list
 * rather than as separate transport / restaurant / cruise parts.
 */
export const SERVICE_KINDS = ['SIC', 'TRANSPORT', 'RESTAURANT', 'HOTEL', 'DAY_CRUISE', 'TICKET'] as const
export type ServiceKind = (typeof SERVICE_KINDS)[number]

export function isServiceKind(v: unknown): v is ServiceKind {
  return typeof v === 'string' && (SERVICE_KINDS as readonly string[]).includes(v)
}

export const SERVICE_STATUSES = ['PLANNED', 'REQUESTED', 'CONFIRMED', 'CANCELLED'] as const
export type ServiceStatus = (typeof SERVICE_STATUSES)[number]

export function isServiceStatus(v: unknown): v is ServiceStatus {
  return typeof v === 'string' && (SERVICE_STATUSES as readonly string[]).includes(v)
}

export interface KindConfig {
  label: string
  plural: string
  /** Vietnamese label for the supplier request. */
  vi: string
  /** Who the supplier is, in the form ("Transport company", "Restaurant"…). */
  providerLabel: string
  titleLabel: string
  titlePlaceholder: string
  /** Vietnam product sheet codes the title box searches. */
  catalogCodes: string[]
  /** Tailwind classes — chip, icon tile, accent bar, soft panel. */
  tone: { chip: string; tile: string; icon: string; bar: string; soft: string; ring: string }
  /** Whether the service usually spans nights (hotel) rather than a time slot. */
  spansNights?: boolean
  /** Several can be added in one go (tickets). */
  multi?: boolean
}

export const KIND_CONFIG: Record<ServiceKind, KindConfig> = {
  SIC: {
    label: 'SIC', plural: 'SIC tours', vi: 'Tour ghép (SIC)',
    providerLabel: 'SIC operator', titleLabel: 'SIC tour', titlePlaceholder: 'e.g. Full-Day Vung Tau Tour with Lunch (SIC)',
    catalogCodes: ['SIC', 'Tour', 'Day Tour'],
    tone: { chip: 'bg-fuchsia-50 text-fuchsia-700 border-fuchsia-200', tile: 'bg-fuchsia-100', icon: 'text-fuchsia-600', bar: 'bg-gradient-to-r from-fuchsia-500 to-violet-500', soft: 'bg-fuchsia-50/60', ring: 'ring-fuchsia-200' },
  },
  TRANSPORT: {
    label: 'Transport', plural: 'Transport', vi: 'Xe / Vận chuyển',
    providerLabel: 'Transport company', titleLabel: 'Service', titlePlaceholder: 'e.g. Airport pickup — Noi Bai → Hanoi Old Quarter',
    catalogCodes: ['Trans'],
    tone: { chip: 'bg-blue-50 text-blue-700 border-blue-200', tile: 'bg-blue-100', icon: 'text-blue-600', bar: 'bg-blue-500', soft: 'bg-blue-50/60', ring: 'ring-blue-200' },
  },
  RESTAURANT: {
    label: 'Restaurant', plural: 'Restaurants', vi: 'Nhà hàng',
    providerLabel: 'Restaurant', titleLabel: 'Meal', titlePlaceholder: 'e.g. Set lunch — Vietnamese menu',
    catalogCodes: ['F&B'],
    tone: { chip: 'bg-orange-50 text-orange-700 border-orange-200', tile: 'bg-orange-100', icon: 'text-orange-600', bar: 'bg-orange-500', soft: 'bg-orange-50/60', ring: 'ring-orange-200' },
  },
  HOTEL: {
    label: 'Hotel', plural: 'Hotels', vi: 'Khách sạn',
    providerLabel: 'Hotel', titleLabel: 'Stay', titlePlaceholder: 'e.g. Deluxe Double, breakfast included',
    catalogCodes: ['Hotel'],
    spansNights: true,
    tone: { chip: 'bg-amber-50 text-amber-700 border-amber-200', tile: 'bg-amber-100', icon: 'text-amber-600', bar: 'bg-amber-500', soft: 'bg-amber-50/60', ring: 'ring-amber-200' },
  },
  DAY_CRUISE: {
    label: 'Day Cruise', plural: 'Day Cruises', vi: 'Du thuyền',
    providerLabel: 'Cruise operator', titleLabel: 'Cruise', titlePlaceholder: 'e.g. Ha Long Cozy Bay 5★ day cruise',
    catalogCodes: ['Day Cruise', 'Cruise'],
    tone: { chip: 'bg-cyan-50 text-cyan-700 border-cyan-200', tile: 'bg-cyan-100', icon: 'text-cyan-600', bar: 'bg-cyan-500', soft: 'bg-cyan-50/60', ring: 'ring-cyan-200' },
  },
  TICKET: {
    label: 'Ticket', plural: 'Tickets', vi: 'Vé tham quan',
    providerLabel: 'Ticket supplier', titleLabel: 'Ticket', titlePlaceholder: 'e.g. VinWonders Phu Quoc — full day',
    catalogCodes: ['Ticket'],
    multi: true,
    tone: { chip: 'bg-purple-50 text-purple-700 border-purple-200', tile: 'bg-purple-100', icon: 'text-purple-600', bar: 'bg-purple-500', soft: 'bg-purple-50/60', ring: 'ring-purple-200' },
  },
}

export const STATUS_CONFIG: Record<ServiceStatus, { label: string; vi: string; chip: string; dot: string; step: number }> = {
  PLANNED:   { label: 'Planned',   vi: 'Dự kiến',   chip: 'bg-slate-100 text-slate-600 border-slate-200',       dot: 'bg-slate-400',   step: 0 },
  REQUESTED: { label: 'Requested', vi: 'Đã gửi',    chip: 'bg-amber-50 text-amber-700 border-amber-200',       dot: 'bg-amber-500',   step: 1 },
  CONFIRMED: { label: 'Confirmed', vi: 'Đã xác nhận', chip: 'bg-emerald-50 text-emerald-700 border-emerald-200', dot: 'bg-emerald-500', step: 2 },
  CANCELLED: { label: 'Cancelled', vi: 'Đã huỷ',    chip: 'bg-rose-50 text-rose-600 border-rose-200 line-through', dot: 'bg-rose-400', step: -1 },
}

/** The next step a one-click "advance" takes; null once confirmed or cancelled. */
export function nextStatus(s: ServiceStatus): ServiceStatus | null {
  return s === 'PLANNED' ? 'REQUESTED' : s === 'REQUESTED' ? 'CONFIRMED' : null
}

// ── Kind-specific fields ─────────────────────────────────────────────────────

export interface MetaField {
  key: string
  label: string
  /** 'multi' = several chips at once, stored as "A, B, C". */
  type: 'text' | 'select' | 'chips' | 'toggle' | 'multi'
  options?: string[]
  placeholder?: string
  /** Grid width on a wide screen — 1 (third), 2 (two thirds) or 3 (full). */
  span?: 1 | 2 | 3
  /** Kept on the service but not drawn as a field nor sent to the supplier. */
  hidden?: boolean
}

/** What a SIC tour can include — one ticked chip each. */
export const SIC_INCLUDES = ['Transport', 'Breakfast', 'Lunch', 'Dinner', 'Day cruise', 'Entrance tickets', 'Guide', 'Water'] as const
export const SIC_GUIDE_LANGS = ['English', 'Vietnamese', 'Hindi', 'Chinese', 'No guide']

/** "Transport, Lunch" ⇄ ['Transport', 'Lunch'] */
export const splitMulti = (v: unknown): string[] =>
  String(v ?? '').split(',').map(x => x.trim()).filter(Boolean)
export const joinMulti = (list: string[]): string | null => (list.length ? Array.from(new Set(list)).join(', ') : null)

export const VEHICLE_OPTIONS = ['4 seater', '7 seater', '16 seater', '29 seater', '35 seater', '45 seater', 'Limousine 9', 'Limousine 11']

export const KIND_FIELDS: Record<ServiceKind, MetaField[]> = {
  SIC: [
    { key: 'includes',     label: 'Includes',      type: 'multi',  options: [...SIC_INCLUDES], span: 3 },
    { key: 'pickupPoint',  label: 'Pickup point',  type: 'text',   placeholder: 'Hotel lobby / meeting point', span: 3 },
    { key: 'dropPoint',    label: 'Drop point',    type: 'text',   placeholder: 'Back to the hotel / city centre', span: 3 },
    { key: 'itinerary',    label: 'Itinerary',     type: 'text',   placeholder: 'Jesus Statue → lunch → Bach Dinh → return', span: 3 },
    { key: 'guideLanguage', label: 'Guide',        type: 'chips',  options: SIC_GUIDE_LANGS, span: 2 },
    { key: 'dietary',      label: 'Dietary notes', type: 'text',   placeholder: 'Vegetarian ×1…' },
    { key: 'rateAdult',    label: 'Rate / adult',  type: 'text',   placeholder: '0' },
    { key: 'rateChild',    label: 'Rate / child',  type: 'text',   placeholder: '0' },
    { key: 'templateId',   label: 'Template',      type: 'text',   hidden: true },
  ],
  TRANSPORT: [
    { key: 'transferType', label: 'Type',          type: 'chips',  options: ['Private', 'SIC / Shared'] },
    { key: 'vehicleType',  label: 'Vehicle',       type: 'chips',  options: VEHICLE_OPTIONS, span: 2 },
    { key: 'pickupPoint',  label: 'Pickup point',  type: 'text',   placeholder: 'Hotel / airport / address', span: 3 },
    { key: 'dropPoint',    label: 'Drop point',    type: 'text',   placeholder: 'Where the guests are dropped', span: 3 },
    { key: 'flight',       label: 'Flight',        type: 'text',   placeholder: 'e.g. VN160 HAN 13:40' },
    { key: 'driverName',   label: 'Driver (if known)', type: 'text' },
    { key: 'driverPhone',  label: 'Driver phone',  type: 'text' },
  ],
  RESTAURANT: [
    { key: 'mealType',     label: 'Meal',          type: 'chips',  options: ['Breakfast', 'Lunch', 'Dinner', 'Snack'] },
    { key: 'menu',         label: 'Menu',          type: 'chips',  options: ['Set menu', 'Buffet', 'À la carte', 'BBQ'], span: 2 },
    { key: 'dietary',      label: 'Dietary notes', type: 'text',   placeholder: 'Vegetarian ×2, no pork…', span: 3 },
    { key: 'address',      label: 'Address',       type: 'text',   span: 3 },
  ],
  HOTEL: [
    { key: 'roomType',     label: 'Room type',     type: 'text',   placeholder: 'Deluxe Double', span: 2 },
    { key: 'rooms',        label: 'Rooms',         type: 'text',   placeholder: '1' },
    { key: 'mealPlan',     label: 'Meal plan',     type: 'chips',  options: ['Room only', 'Breakfast', 'Half board', 'Full board', 'All inclusive'], span: 3 },
    { key: 'address',      label: 'Address',       type: 'text',   span: 3 },
  ],
  DAY_CRUISE: [
    { key: 'cruiseType',   label: 'Type',          type: 'chips',  options: ['SIC / Shared', 'Private'] },
    { key: 'route',        label: 'Route',         type: 'text',   placeholder: 'Sung Sot Cave + Luon Cave + Titop Island', span: 2 },
    { key: 'pickupPoint',  label: 'Pickup point',  type: 'text',   placeholder: 'Hotel / transfer point (e.g. 79 Hang Trung, Circle K)', span: 3 },
    { key: 'transferIncluded', label: 'Transfer included', type: 'toggle' },
    { key: 'mealIncluded', label: 'Lunch included', type: 'toggle' },
  ],
  TICKET: [
    { key: 'venue',        label: 'Venue',         type: 'text',   placeholder: 'VinWonders, Sun World Ba Na Hills…', span: 2 },
    { key: 'delivery',     label: 'Delivery',      type: 'chips',  options: ['E-ticket', 'At the gate', 'Paper'] },
  ],
}

// ── Records ──────────────────────────────────────────────────────────────────

export type ServiceMeta = Record<string, string | boolean | null>

/** A service as the API returns it and the chart holds it. */
export interface VnService {
  id: string
  bookingRef: string
  agendaItemId: string | null
  kind: ServiceKind
  status: ServiceStatus
  title: string
  providerName: string | null
  contactName: string | null
  contactPhone: string | null
  contactEmail: string | null
  serviceDate: string          // YYYY-MM-DD
  endDate: string | null       // YYYY-MM-DD (hotel check-out)
  timeFrom: string | null
  timeTo: string | null
  adults: number | null
  children: number | null
  quantity: number
  meta: ServiceMeta
  confirmationRef: string | null
  costAmount: number | null
  currency: string
  notes: string | null
  position: number
  requestedAt: string | null
  confirmedAt: string | null
  createdByName: string | null
  updatedByName: string | null
  createdAt: string
  updatedAt: string
}

/** A service that no movement on the current chart could take. */
export interface UnplacedService extends VnService {
  itemDate: string
  itemActivity: string | null
}

/** What the editor sends to create or update one service. */
export interface ServiceInput {
  kind: ServiceKind
  status?: ServiceStatus
  title: string
  providerName?: string | null
  contactName?: string | null
  contactPhone?: string | null
  contactEmail?: string | null
  serviceDate: string
  endDate?: string | null
  timeFrom?: string | null
  timeTo?: string | null
  adults?: number | null
  children?: number | null
  quantity?: number
  meta?: ServiceMeta
  confirmationRef?: string | null
  costAmount?: number | null
  currency?: string
  notes?: string | null
}

/** A supplier the editor can pick — from past services or the partner directory. */
export interface ProviderSuggestion {
  kind: ServiceKind | 'ANY'
  name: string
  contactName: string | null
  phone: string | null
  email: string | null
  uses: number
  lastUsed: string | null
  source: 'directory' | 'history' | 'vehicle_vendor' | 'tour_vendor'
  /** VN Suppliers directory id, when it came from there. */
  supplierId?: string
  city?: string | null
}

export const CURRENCIES = ['VND', 'USD'] as const

// ── Movement & booking context ───────────────────────────────────────────────

export interface MovementContext {
  id?: string
  date: string
  location?: string | null
  fromPoint?: string | null
  toPoint?: string | null
  details?: string | null
  mealPlan?: string | null
  meetingTime?: string | null
  timeFrom?: string | null
  timeTo?: string | null
  serviceType?: string | null
}

export interface BookingContext {
  bookingRef: string
  /** Who requests are signed by (Settings → brand). Defaults to REQUEST_SENDER. */
  sender?: string | null
  guestPhone?: string | null
  guestEmail?: string | null
  /** "Adult 34, Adult 31, Child 3" — when the passenger list has ages. */
  paxAges?: string | null
  leadName?: string | null
  agent?: string | null
  paxAdults?: number | null
  paxChildren?: number | null
  childAges?: string | null
  accommodations?: { hotel: string; city?: string | null; checkIn: string; checkOut: string; roomType?: string | null; mealType?: string | null }[]
  flights?: { flightNo: string; date: string; fromApt: string; toApt: string; depTime?: string | null; arrTime?: string | null }[]
}

const day = (s: string | null | undefined) => String(s ?? '').slice(0, 10)

const has = (text: string, re: RegExp) => re.test(text)

/** Plain search text for a movement — activity, places, details, type. */
function movementText(m: MovementContext): string {
  return [m.serviceType, m.location, m.fromPoint, m.toPoint, m.details, m.mealPlan]
    .filter(Boolean).join(' ')
    .normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
}

const RE = {
  sic:      /\b(sic|seat in coach|join(ed)?[- ]in|join tour|shared tour|group tour)\b/,
  cruise:   /\b(cruise|du thuyen|halong bay|ha long bay|lan ha|bai tu long|junk|boat trip|yacht)\b/,
  ticket:   /\b(ticket|entrance|admission|vinwonders?|vinpearl|safari|grand world|sun world|ba na|cable car|water park|aquatopia|show|museum|hoa lu|trang an|tam coc|ve )\b/,
  meal:     /\b(lunch|dinner|breakfast|meal|restaurant|buffet|set menu|food tour|bbq)\b/,
  // Stay wording only — a hotel *name* in a pickup point ("Calido Hotel") is not a stay.
  hotel:    /\b(check[- ]?in|check[- ]?out|overnight|homestay|stay at|night at)\b/,
  transfer: /\b(transfer|pickup|pick up|drop|airport|station|pvt|private car|shuttle|bus)\b/,
}

export interface KindSuggestion { kind: ServiceKind; reason: string }

/**
 * Which services a movement reads like it needs, strongest first. A hint only:
 * a kind already on the movement is left out, and the operator decides.
 */
export function suggestKinds(m: MovementContext, present: ServiceKind[] = []): KindSuggestion[] {
  const t = movementText(m)
  const out: KindSuggestion[] = []
  const add = (kind: ServiceKind, reason: string) => {
    if (!present.includes(kind) && !out.some(o => o.kind === kind)) out.push({ kind, reason })
  }
  if (/SIC/.test(String(m.serviceType ?? '')) || has(t, RE.sic)) add('SIC', 'Shared / join-in tour — book it as one SIC package')
  if (has(t, RE.cruise)) add('DAY_CRUISE', 'The movement mentions a cruise')
  if (has(t, RE.ticket)) add('TICKET', 'Entrance / attraction in the movement')
  const meal = String(m.mealPlan ?? '').toLowerCase()
  if (/lunch|dinner/.test(meal) || has(t, RE.meal)) add('RESTAURANT', meal ? `Meal plan: ${m.mealPlan}` : 'A meal is mentioned')
  if (has(t, RE.transfer) || /TRANSFER/.test(String(m.serviceType ?? ''))) add('TRANSPORT', 'Transfer movement')
  const stayText = [m.toPoint, m.details].filter(Boolean).join(' ').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
  if (has(stayText, RE.hotel) || /HOTEL/.test(String(m.serviceType ?? ''))) add('HOTEL', 'Hotel check-in / stay mentioned')
  return out
}

/** The hotel the guests sleep in on a date (check-in ≤ date < check-out). */
export type Stay = NonNullable<BookingContext['accommodations']>[number]

export function stayOn(date: string, b: BookingContext): Stay | null {
  const d = day(date)
  return (b.accommodations ?? []).find(x => day(x.checkIn) <= d && d < day(x.checkOut)) ?? null
}

const MEAL_TIMES: Record<string, [string, string]> = {
  Breakfast: ['07:00', '08:00'],
  Lunch:     ['12:00', '13:00'],
  Dinner:    ['18:30', '20:00'],
  Snack:     ['15:00', '15:30'],
}

/**
 * A new service pre-filled from its movement and the booking, so the operator
 * mostly confirms rather than types: the date, pax, the movement's places and
 * times, the hotel the guests are staying in that night, the meal from the
 * meal plan, a flight on the same day.
 */
export function prefillService(kind: ServiceKind, m: MovementContext, b: BookingContext): ServiceInput {
  const date = day(m.date)
  const base: ServiceInput = {
    kind,
    status: 'PLANNED',
    title: '',
    serviceDate: date,
    timeFrom: m.timeFrom || m.meetingTime || null,
    timeTo: m.timeTo || null,
    adults: b.paxAdults ?? null,
    children: b.paxChildren ?? null,
    quantity: 1,
    currency: 'VND',
    meta: {},
  }
  const stay = stayOn(date, b)
  const activity = String(m.toPoint ?? '').trim()

  switch (kind) {
    case 'SIC': {
      const t = movementText(m)
      const inc: string[] = ['Transport']
      const meal = `${t} ${String(m.mealPlan ?? '').toLowerCase()}`
      if (/breakfast/.test(meal)) inc.push('Breakfast')
      if (/lunch/.test(meal)) inc.push('Lunch')
      if (/dinner/.test(meal)) inc.push('Dinner')
      if (RE.cruise.test(t)) inc.push('Day cruise')
      if (RE.ticket.test(t)) inc.push('Entrance tickets')
      if (/guide/.test(t)) inc.push('Guide')
      return {
        ...base,
        title: activity.slice(0, 300),
        meta: {
          includes: joinMulti(inc),
          pickupPoint: stay?.hotel || m.fromPoint || null,
          dropPoint: stay?.hotel ? `Back to ${stay.hotel}` : null,
          guideLanguage: 'English',
        },
      }
    }
    case 'TRANSPORT': {
      const flight = (b.flights ?? []).find(f => day(f.date) === date)
      return {
        ...base,
        title: activity ? `${m.fromPoint ? `${m.fromPoint} → ` : ''}${activity}`.slice(0, 300) : '',
        meta: {
          transferType: /SIC/.test(String(m.serviceType ?? '')) ? 'SIC / Shared' : 'Private',
          vehicleType: null,
          pickupPoint: m.fromPoint || stay?.hotel || null,
          dropPoint: activity || null,
          flight: flight ? `${flight.flightNo} ${flight.fromApt}→${flight.toApt} ${flight.depTime ?? ''}${flight.arrTime ? `–${flight.arrTime}` : ''}`.trim() : null,
        },
      }
    }
    case 'RESTAURANT': {
      const plan = String(m.mealPlan ?? '')
      const mealType = /dinner/i.test(plan) ? 'Dinner' : /lunch/i.test(plan) ? 'Lunch' : /breakfast/i.test(plan) ? 'Breakfast' : 'Lunch'
      const [from, to] = MEAL_TIMES[mealType]
      return {
        ...base,
        title: `${mealType}${m.location ? ` in ${m.location}` : ''}`,
        timeFrom: from,
        timeTo: to,
        meta: { mealType, menu: 'Set menu' },
      }
    }
    case 'HOTEL': {
      return {
        ...base,
        title: stay?.roomType ? stay.roomType : 'Room',
        providerName: stay?.hotel ?? null,
        serviceDate: stay ? day(stay.checkIn) : date,
        endDate: stay ? day(stay.checkOut) : null,
        timeFrom: '14:00',
        timeTo: '12:00',
        meta: { roomType: stay?.roomType ?? null, rooms: '1', mealPlan: stay?.mealType ? 'Breakfast' : null },
      }
    }
    case 'DAY_CRUISE': {
      return {
        ...base,
        title: RE.cruise.test(movementText(m)) ? activity.slice(0, 300) : '',
        meta: {
          cruiseType: /SIC|shared/i.test(`${m.serviceType} ${activity}`) ? 'SIC / Shared' : 'Private',
          pickupPoint: stay?.hotel ?? m.fromPoint ?? null,
          transferIncluded: /transfer/i.test(activity),
          mealIncluded: /lunch/i.test(`${activity} ${m.mealPlan ?? ''}`),
        },
      }
    }
    case 'TICKET': {
      return {
        ...base,
        title: RE.ticket.test(movementText(m)) ? activity.slice(0, 300) : '',
        quantity: Math.max(1, (b.paxAdults ?? 0) + (b.paxChildren ?? 0)),
        meta: { delivery: 'E-ticket' },
      }
    }
  }
}

// ── Validation (API) ─────────────────────────────────────────────────────────

const str = (v: unknown, max: number): string | null => {
  if (v === null || v === undefined) return null
  const s = String(v).replace(/\s+/g, ' ').trim()
  return s ? s.slice(0, max) : null
}

const int = (v: unknown, min: number, max: number): number | null => {
  if (v === null || v === undefined || v === '') return null
  const n = Math.round(Number(v))
  return Number.isFinite(n) ? Math.max(min, Math.min(max, n)) : null
}

const isoDay = (v: unknown): string | null => {
  const s = String(v ?? '').trim().slice(0, 10)
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return null
  const y = Number(s.slice(0, 4))
  return y >= 2000 && y <= 2200 && !Number.isNaN(new Date(`${s}T00:00:00Z`).getTime()) ? s : null
}

/** Stored as 24-hour "HH:MM" like the chart; text that is not a time is kept as typed. */
const time = (v: unknown): string | null => {
  const s = str(v, 16)
  return s ? (parse12h(s) ?? s) : null
}

function cleanMeta(kind: ServiceKind, raw: unknown): ServiceMeta {
  const out: ServiceMeta = {}
  if (!raw || typeof raw !== 'object') return out
  const allowed = new Set(KIND_FIELDS[kind].map(f => f.key))
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (!allowed.has(k)) continue
    if (typeof v === 'boolean') out[k] = v
    else if (Array.isArray(v)) out[k] = joinMulti(v.map(x => String(x).trim()).filter(Boolean))?.slice(0, 500) ?? null
    else if (v === null || v === undefined || v === '') out[k] = null
    else out[k] = String(v).slice(0, 500)
  }
  return out
}

/** Validate one service from the editor. Returns the clean input or a message. */
export function sanitiseServiceInput(raw: unknown): { ok: true; value: ServiceInput } | { ok: false; error: string } {
  if (!raw || typeof raw !== 'object') return { ok: false, error: 'No service given' }
  const r = raw as Record<string, unknown>
  if (!isServiceKind(r.kind)) return { ok: false, error: 'Unknown service kind' }
  const kind = r.kind
  const title = str(r.title, 500)
  if (!title) return { ok: false, error: `${KIND_CONFIG[kind].titleLabel} is required` }
  const serviceDate = isoDay(r.serviceDate)
  if (!serviceDate) return { ok: false, error: 'The date is missing or invalid' }
  const endDate = r.endDate ? isoDay(r.endDate) : null
  if (r.endDate && !endDate) return { ok: false, error: 'The end date is invalid' }
  if (endDate && endDate < serviceDate) return { ok: false, error: 'Check-out is before check-in' }
  const email = str(r.contactEmail, 191)
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return { ok: false, error: 'The contact email does not look right' }
  let cost: number | null = null
  if (r.costAmount !== null && r.costAmount !== undefined && r.costAmount !== '') {
    cost = Number(String(r.costAmount).replace(/[,\s₫$]/g, ''))
    if (!Number.isFinite(cost) || cost < 0 || cost > 1e13) return { ok: false, error: 'The cost must be a positive number' }
  }
  const currency = (CURRENCIES as readonly string[]).includes(String(r.currency)) ? String(r.currency) : 'VND'
  return {
    ok: true,
    value: {
      kind,
      status: isServiceStatus(r.status) ? r.status : 'PLANNED',
      title,
      providerName: str(r.providerName, 191),
      contactName: str(r.contactName, 191),
      contactPhone: str(r.contactPhone, 64),
      contactEmail: email,
      serviceDate,
      endDate,
      timeFrom: time(r.timeFrom),
      timeTo: time(r.timeTo),
      adults: int(r.adults, 0, 999),
      children: int(r.children, 0, 999),
      quantity: int(r.quantity, 1, 999) ?? 1,
      meta: cleanMeta(kind, r.meta),
      confirmationRef: str(r.confirmationRef, 191),
      costAmount: cost,
      currency,
      notes: r.notes === null || r.notes === undefined ? null : String(r.notes).trim().slice(0, 4000) || null,
    },
  }
}

// ── Display helpers ──────────────────────────────────────────────────────────

export function formatMoney(amount: number | null | undefined, currency = 'VND'): string {
  if (amount === null || amount === undefined || !Number.isFinite(amount)) return '—'
  return currency === 'VND'
    ? `${Math.round(amount).toLocaleString('en-US')} ₫`
    : `${currency} ${amount.toLocaleString('en-US', { maximumFractionDigits: 2 })}`
}

export function paxLabel(adults: number | null | undefined, children: number | null | undefined): string {
  const a = adults ?? 0
  const c = children ?? 0
  if (!a && !c) return '—'
  return `${a} Adult${a === 1 ? '' : 's'}${c ? ` | ${c} Child${c === 1 ? '' : 'ren'}` : ''}`
}

export function nightsBetween(from: string | null | undefined, to: string | null | undefined): number {
  if (!from || !to) return 0
  const ms = new Date(`${day(to)}T00:00:00Z`).getTime() - new Date(`${day(from)}T00:00:00Z`).getTime()
  return Number.isFinite(ms) ? Math.max(0, Math.round(ms / 86_400_000)) : 0
}

export function longDate(iso: string | null | undefined): string {
  const d = day(iso)
  if (!d) return ''
  const dt = new Date(`${d}T00:00:00Z`)
  return dt.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' })
}

// ── Supplier request ─────────────────────────────────────────────────────────

/** The name the Vietnam desk signs its supplier requests with. */
export const REQUEST_SENDER = 'ASIA CHARM'

/** Language of a supplier request: English (the default), Vietnamese, or both side by side. */
export type RequestLang = 'en' | 'vi' | 'both'
export const REQUEST_LANGS: { value: RequestLang; label: string }[] = [
  { value: 'en', label: 'English' }, { value: 'vi', label: 'Tiếng Việt' }, { value: 'both', label: 'VI + EN' },
]

/** One supplier request, as parts — the panel renders it as an email, the text joins it. */
export interface SupplierRequestDoc {
  cancel: boolean
  subject: string
  greeting: string
  intro: string
  rows: { label: string; value: string }[]
  closing: string
  signOff: string
  sender: string
}

type RequestService = Pick<VnService,
  'kind' | 'title' | 'providerName' | 'serviceDate' | 'endDate' | 'timeFrom' | 'timeTo' | 'adults' | 'children'
  | 'quantity' | 'meta' | 'notes' | 'status' | 'confirmationRef'>

export function supplierRequestDoc(s: RequestService, b: BookingContext, opts: { cancel?: boolean; lang?: RequestLang } = {}): SupplierRequestDoc {
  const lang = opts.lang ?? 'en'
  const cancel = !!opts.cancel
  const t = (vi: string, en: string) => (lang === 'en' ? en : lang === 'vi' ? vi : `${vi} / ${en}`)
  const k = KIND_CONFIG[s.kind]
  const m = s.meta ?? {}
  const sender = b.sender || REQUEST_SENDER
  const kindName = t(k.vi, k.label)
  // The English sentences always name the service in English, whatever the labels are in.
  const kindLower = k.label.toLowerCase()

  const rows: { label: string; value: string }[] = []
  const row = (vi: string, en: string, v: unknown) => {
    if (v === null || v === undefined || v === '' || v === false) return
    rows.push({ label: t(vi, en), value: v === true ? t('Có', 'Yes') : String(v) })
  }
  const time = s.timeFrom ? `${to12h(s.timeFrom)}${s.timeTo ? ` – ${to12h(s.timeTo)}` : ''}` : null
  const nights = nightsBetween(s.serviceDate, s.endDate)

  row('Mã tour', 'Tour code', b.bookingRef)
  row('Dịch vụ', 'Service', `${kindName} — ${s.title}`)
  if (s.providerName) row(k.providerLabel === 'Hotel' ? 'Khách sạn' : 'Nhà cung cấp', 'Supplier', s.providerName)
  if (s.kind === 'HOTEL') {
    row('Nhận phòng – Trả phòng', 'Check-in – Check-out',
      `${longDate(s.serviceDate)} → ${longDate(s.endDate)} (${nights} ${t('đêm', nights === 1 ? 'night' : 'nights')})`)
  } else {
    row('Ngày', 'Date', longDate(s.serviceDate))
    row('Giờ', 'Time', time)
  }
  row('Tên khách', 'Guest name', b.leadName ? `${b.leadName} (Lead)` : null)
  row('Liên hệ khách', 'Guest contact', [b.guestPhone, b.guestEmail].filter(Boolean).join(' · ') || null)
  row('Số khách', 'No. of guests', paxLabel(s.adults, s.children))
  row('Tuổi khách', 'Pax ages', b.paxAges || null)
  if (!b.paxAges) row('Tuổi trẻ em', 'Child age', b.childAges || null)
  if (s.kind === 'TICKET') row('Số lượng vé', 'Tickets', s.quantity)
  switch (s.kind) {
    case 'SIC':
      row('Loại', 'Type', t('Tour ghép (SIC)', 'SIC / Shared tour'))
      row('Bao gồm', 'Includes', m.includes); row('Điểm đón', 'Pickup', m.pickupPoint); row('Điểm trả', 'Drop-off', m.dropPoint)
      row('Lịch trình', 'Itinerary', m.itinerary); row('Hướng dẫn viên', 'Guide', m.guideLanguage); row('Ăn kiêng', 'Dietary', m.dietary)
      break
    case 'TRANSPORT':
      row('Loại', 'Type', m.transferType); row('Loại xe', 'Vehicle', m.vehicleType)
      row('Điểm đón', 'Pickup', m.pickupPoint); row('Điểm trả', 'Drop-off', m.dropPoint); row('Chuyến bay', 'Flight', m.flight)
      break
    case 'RESTAURANT':
      row('Bữa', 'Meal', m.mealType); row('Thực đơn', 'Menu', m.menu); row('Ăn kiêng', 'Dietary', m.dietary)
      break
    case 'HOTEL':
      row('Loại phòng', 'Room type', m.roomType); row('Số phòng', 'Rooms', m.rooms); row('Bữa ăn', 'Meal plan', m.mealPlan)
      break
    case 'DAY_CRUISE':
      row('Loại', 'Type', m.cruiseType); row('Lịch trình', 'Route', m.route); row('Điểm đón', 'Pickup', m.pickupPoint)
      row('Bao gồm xe đưa đón', 'Transfer included', m.transferIncluded); row('Bao gồm ăn trưa', 'Lunch included', m.mealIncluded)
      break
    case 'TICKET':
      row('Địa điểm', 'Venue', m.venue); row('Hình thức vé', 'Delivery', m.delivery)
      break
  }
  row('Ghi chú', 'Notes', s.notes)
  row('Mã xác nhận', 'Confirmation no.', s.confirmationRef)

  const who = s.providerName?.trim()
  const greetEn = `Dear ${who || 'partner'},`
  const greetVi = `Kính gửi Quý đối tác${who ? ` ${who}` : ''},`
  const introEn = cancel
    ? `Please cancel the ${kindLower} below for our guests, and reply to confirm the cancellation. Thank you.`
    : `Greetings from ${sender}! We would like to book the ${kindLower} below for our guests. Could you please confirm availability and reply with your confirmation number?`
  const introVi = cancel
    ? 'Vui lòng huỷ dịch vụ dưới đây và phản hồi xác nhận huỷ. Xin cảm ơn.'
    : `${sender} đặt dịch vụ, vui lòng xác nhận thông tin dưới đây và gửi lại mã xác nhận.`
  const closeEn = cancel ? 'Thank you for your understanding.' : 'Thank you for your support — we look forward to your confirmation.'
  const closeVi = cancel ? 'Cảm ơn Quý đối tác.' : 'Cảm ơn sự hỗ trợ của Quý đối tác. Rất mong nhận được xác nhận sớm.'
  const pick = (vi: string, en: string) => (lang === 'en' ? en : lang === 'vi' ? vi : `${vi}\n${en}`)

  return {
    cancel,
    subject: `${cancel ? `${t('HUỶ', 'CANCELLATION')} – ` : ''}${sender} – ${b.bookingRef} – ${k.label}${s.title ? `: ${s.title}` : ''}`.slice(0, 250),
    greeting: pick(greetVi, greetEn),
    intro: pick(introVi, introEn),
    rows,
    closing: pick(closeVi, closeEn),
    signOff: t('Trân trọng', 'Best regards'),
    sender,
  }
}

/**
 * The booking request a supplier receives — English by default, Vietnamese or
 * both on request. Plain text so it pastes cleanly into WhatsApp, Zalo or an
 * email. Built here, sent by a person — never automatic.
 */
export function buildSupplierRequest(s: RequestService, b: BookingContext, opts: { cancel?: boolean; lang?: RequestLang } = {}): string {
  return supplierRequestText(supplierRequestDoc(s, b, opts))
}

/** A request as plain text — the same wording the panel shows as an email. */
export function supplierRequestText(d: SupplierRequestDoc): string {
  return [
    d.greeting, '', d.intro, '',
    ...d.rows.map(r => `• ${r.label}: ${r.value}`),
    '', d.closing, '', `${d.signOff},`, d.sender,
  ].join('\n')
}

/** One schedule line — "Fri, 11 Dec 2026 · 14:10 · Noi Bai Airport → Hanoi Grandeur Hotel · 7 seater". */
export function scheduleLine(s: Pick<VnService, 'kind' | 'title' | 'serviceDate' | 'endDate' | 'timeFrom' | 'timeTo' | 'quantity' | 'meta' | 'adults' | 'children'>): string {
  const m = s.meta ?? {}
  const bits: (string | null | undefined | false)[] = [
    s.kind === 'HOTEL' ? `${longDate(s.serviceDate)} → ${longDate(s.endDate)}` : longDate(s.serviceDate),
    s.kind !== 'HOTEL' && s.timeFrom ? `${to12h(s.timeFrom)}${s.timeTo ? `–${to12h(s.timeTo)}` : ''}` : null,
    `${KIND_CONFIG[s.kind].vi}: ${s.title}`,
  ]
  if (s.kind === 'SIC') bits.push(m.includes ? `gồm / incl.: ${m.includes}` : null, m.pickupPoint ? `đón / pickup: ${m.pickupPoint}` : null)
  if (s.kind === 'TRANSPORT') bits.push(m.pickupPoint && m.dropPoint ? `${m.pickupPoint} → ${m.dropPoint}` : null, m.vehicleType as string, m.flight as string)
  if (s.kind === 'DAY_CRUISE') bits.push(m.cruiseType as string, m.pickupPoint ? `đón / pickup: ${m.pickupPoint}` : null)
  if (s.kind === 'RESTAURANT') bits.push(m.mealType as string, m.menu as string)
  if (s.kind === 'HOTEL') bits.push(m.roomType as string, m.rooms ? `${m.rooms} phòng / room(s)` : null)
  if (s.kind === 'TICKET') bits.push(`${s.quantity} vé / tickets`)
  bits.push(paxLabel(s.adults, s.children))
  return bits.filter(Boolean).join(' · ')
}

/**
 * Every service one supplier runs on this trip, as one request — the desk's
 * "LỊCH TRÌNH" schedule (e.g. GoAir doing both airport transfers).
 */
export function buildSupplierSchedule(provider: string, services: VnService[], b: BookingContext): string {
  const sorted = [...services].sort((x, y) => `${x.serviceDate} ${x.timeFrom ?? ''}`.localeCompare(`${y.serviceDate} ${y.timeFrom ?? ''}`))
  const a = b.paxAdults ?? 0
  const c = b.paxChildren ?? 0
  return [
    `${b.sender || REQUEST_SENDER} – ${b.bookingRef} – ${provider}`,
    `${b.sender || REQUEST_SENDER} đặt dịch vụ, vui lòng xác nhận thông tin dưới đây. / Please confirm the services below.`,
    '',
    `Tour code: ${b.bookingRef}`,
    b.agent ? `• Agent: ${b.agent}` : null,
    b.leadName ? `• Tên khách / Guest name: ${b.leadName} (Lead)` : null,
    `• Số khách / No. of guests: ${paxLabel(a, c)}`,
    b.childAges ? `• Tuổi trẻ em / Child age: ${b.childAges}` : null,
    '',
    'LỊCH TRÌNH / SCHEDULE:',
    ...sorted.map((s, i) => `${i + 1}) ${scheduleLine(s)}${s.notes ? `\n   Ghi chú / Note: ${s.notes}` : ''}`),
    '',
    'Trân trọng / Best regards',
  ].filter((l): l is string => l !== null).join('\n')
}

/** wa.me link with the text pre-filled — opens WhatsApp, the person presses send. */
export function whatsappLink(phone: string | null | undefined, text: string): string | null {
  const digits = String(phone ?? '').replace(/[^\d]/g, '')
  if (digits.length < 8) return null
  // Vietnamese local numbers (0905…) → +84
  const intl = digits.startsWith('0') ? `84${digits.slice(1)}` : digits
  return `https://wa.me/${intl}?text=${encodeURIComponent(text)}`
}

/** mailto: link with subject + body — opens the user's mail app, nothing is sent. */
export function mailtoLink(email: string | null | undefined, subject: string, body: string): string | null {
  if (!email) return null
  return `mailto:${encodeURIComponent(email)}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`
}

/** Readiness of a set of services — what the overview and the movement badge show. */
export function summarise(services: Pick<VnService, 'status' | 'kind' | 'costAmount' | 'currency'>[]) {
  const live = services.filter(s => s.status !== 'CANCELLED')
  const confirmed = live.filter(s => s.status === 'CONFIRMED').length
  const requested = live.filter(s => s.status === 'REQUESTED').length
  const planned = live.filter(s => s.status === 'PLANNED').length
  const costVnd = live.filter(s => s.currency === 'VND').reduce((n, s) => n + (s.costAmount ?? 0), 0)
  const costUsd = live.filter(s => s.currency === 'USD').reduce((n, s) => n + (s.costAmount ?? 0), 0)
  const byKind = Object.fromEntries(SERVICE_KINDS.map(k => [k, live.filter(s => s.kind === k).length])) as Record<ServiceKind, number>
  return {
    total: live.length, confirmed, requested, planned,
    cancelled: services.length - live.length,
    pct: live.length ? Math.round((confirmed / live.length) * 100) : 0,
    costVnd, costUsd, byKind,
  }
}

// ── Supplier requests (email + confirmation link) ───────────────────────────

/** Vietnamese labels for the kind-specific fields, for supplier-facing text. */
export const META_VI: Record<string, string> = {
  transferType: 'Loại', vehicleType: 'Loại xe', pickupPoint: 'Điểm đón', dropPoint: 'Điểm trả', flight: 'Chuyến bay',
  driverName: 'Tài xế', driverPhone: 'SĐT tài xế', mealType: 'Bữa', menu: 'Thực đơn', dietary: 'Ăn kiêng',
  address: 'Địa chỉ', roomType: 'Loại phòng', rooms: 'Số phòng', mealPlan: 'Bữa ăn', cruiseType: 'Loại',
  route: 'Lịch trình', transferIncluded: 'Bao gồm xe đưa đón', mealIncluded: 'Bao gồm ăn trưa',
  venue: 'Địa điểm', delivery: 'Hình thức vé',
  includes: 'Bao gồm', itinerary: 'Lịch trình', guideLanguage: 'Hướng dẫn viên',
}

/** Supplier-facing never: our buying rates and the template link. */
const INTERNAL_META = new Set(['rateAdult', 'rateChild', 'templateId'])

export interface DetailLine { vi: string; en: string; value: string }

/** The kind-specific details of a service, bilingual, empty ones left out. */
export function detailLines(s: Pick<VnService, 'kind' | 'meta'>): DetailLine[] {
  const out: DetailLine[] = []
  for (const f of KIND_FIELDS[s.kind]) {
    if (f.hidden || INTERNAL_META.has(f.key)) continue
    const v = s.meta?.[f.key]
    if (v === null || v === undefined || v === '' || v === false) continue
    out.push({ vi: META_VI[f.key] ?? f.label, en: f.label, value: v === true ? 'Có / Yes' : String(v) })
  }
  return out
}

export type PartAnswer = 'CONFIRMED' | 'DECLINED'

/** One supplier answer for one service, from the confirmation page. */
export interface PartResponse {
  answer: PartAnswer
  ref: string | null
  note: string | null
  at: string
  by: string | null
}

export const REQUEST_STATUSES = ['SENT', 'FAILED', 'PARTLY_CONFIRMED', 'CONFIRMED', 'DECLINED', 'CANCELLED'] as const
export type RequestStatus = (typeof REQUEST_STATUSES)[number]

export const REQUEST_STATUS_CONFIG: Record<RequestStatus, { label: string; chip: string }> = {
  SENT:             { label: 'Emailed · waiting',   chip: 'bg-amber-50 text-amber-700 border-amber-200' },
  FAILED:           { label: 'Email failed',        chip: 'bg-rose-50 text-rose-700 border-rose-200' },
  PARTLY_CONFIRMED: { label: 'Partly confirmed',    chip: 'bg-teal-50 text-teal-700 border-teal-200' },
  CONFIRMED:        { label: 'Supplier confirmed',  chip: 'bg-emerald-50 text-emerald-700 border-emerald-200' },
  DECLINED:         { label: 'Supplier declined',   chip: 'bg-rose-50 text-rose-700 border-rose-200' },
  CANCELLED:        { label: 'Cancelled',           chip: 'bg-slate-100 text-slate-500 border-slate-200' },
}

/** A request as the movement chart sees it. */
export interface SupplierRequest {
  id: string
  providerName: string
  serviceIds: string[]
  toAddresses: string
  ccAddresses: string
  subject: string
  status: RequestStatus
  error: string | null
  responses: Record<string, PartResponse>
  responderName: string | null
  openedAt: string | null
  respondedAt: string | null
  expiresAt: string
  sentAt: string
  sentByName: string | null
  replyCount: number
  lastReply: { at: string; from: string; snippet: string } | null
  /** OpenAI's reading of the latest email reply. */
  aiVerdict: AiVerdict | null
  notifiedAt: string | null
  /** Every email in the supplier's thread, oldest first — what we sent and what they replied. */
  emails: ThreadEmail[]
}

/** One email in a supplier thread. `kind` is read from our subject / first line. */
export interface ThreadEmail {
  at: string
  direction: 'OUT' | 'IN'
  kind: 'REQUEST' | 'ADD' | 'REMINDER' | 'CANCEL' | 'REPLY'
  from: string
  snippet: string
}

/** Status of a request from its answers: every part confirmed, some, a refusal, or none yet. */
export function requestStatusFrom(allIds: string[], responses: Record<string, PartResponse>, cancelled?: Set<string>): RequestStatus {
  // Cancelled parts no longer count; a request whose every part is cancelled is CANCELLED.
  const serviceIds = cancelled ? allIds.filter(id => !cancelled.has(id)) : allIds
  if (cancelled && allIds.length && !serviceIds.length) return 'CANCELLED'
  const answers = serviceIds.map(id => responses[id]?.answer).filter(Boolean)
  if (!answers.length) return 'SENT'
  if (answers.length === serviceIds.length && answers.every(a => a === 'CONFIRMED')) return 'CONFIRMED'
  if (answers.some(a => a === 'DECLINED') && answers.length === serviceIds.length) return 'DECLINED'
  return answers.some(a => a === 'CONFIRMED') ? 'PARTLY_CONFIRMED' : 'DECLINED'
}

/** What the supplier's confirmation page shows — no guest contact details. */
export interface PublicRequestView {
  bookingRef: string
  providerName: string
  sender: string
  sentByName: string | null
  leadName: string | null
  paxLabel: string
  childAges: string | null
  note: string | null
  expired: boolean
  respondedAt: string | null
  responderName: string | null
  parts: {
    id: string
    kind: ServiceKind
    kindLabel: string
    kindVi: string
    title: string
    serviceDate: string
    endDate: string | null
    timeFrom: string | null
    timeTo: string | null
    pax: string
    quantity: number
    details: DetailLine[]
    notes: string | null
    cancelled: boolean
    confirmationRef: string | null
    response: PartResponse | null
  }[]
}

// ── Supplier directory ───────────────────────────────────────────────────────

export interface VnSupplierRow {
  id: string
  kind: ServiceKind
  name: string
  contactName: string | null
  phone: string | null
  whatsapp: string | null
  email: string | null
  ccEmails: string | null
  city: string | null
  address: string | null
  notes: string | null
  isActive: boolean
  source: 'SHEET' | 'MANUAL'
  sheetTab: string | null
  sheetRow: number | null
  updatedAt: string
  /** Usage on bookings (from agenda_item_services), filled by the list API. */
  stats?: { total: number; confirmed: number; declined: number; lastUsed: string | null }
}

export interface SupplierSyncMeta {
  at: string
  ok: boolean
  error: string | null
  fileName: string | null
  webUrl: string | null
  tabs: {
    tab: string; kind: ServiceKind | null; rows: number; columns: Record<string, string>; skipped?: string
    /** 'products': one row per product, suppliers listed once with their products. */
    mode?: 'suppliers' | 'products'
    /** Rows that are not suppliers (rate lines, booking methods…), first few per reason. */
    ignored?: { row: number; value: string; why: string }[]
    ignoredCount?: number
  }[]
  added: number
  updated: number
  retired: number
  servicesUpdated: number
  trigger: 'manual' | 'daily'
}

/** "Day cruise", "Du thuyền", "Ha Long cruise" → DAY_CRUISE … ; null when it says nothing. */
export function kindFromText(text: string | null | undefined): ServiceKind | null {
  const t = String(text ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/đ/gi, 'd').toLowerCase()
  if (!t.trim()) return null
  if (/\bsic\b|seat in coach|tour ghep|join(ed)?[- ]in tour/.test(t)) return 'SIC'
  if (/cruise|du thuyen|junk|boat|tau/.test(t)) return 'DAY_CRUISE'
  if (/restaur|f ?& ?b|food|meal|nha hang|an uong|dining/.test(t)) return 'RESTAURANT'
  if (/hotel|resort|khach san|accommodation|homestay|villa/.test(t)) return 'HOTEL'
  if (/ticket|entrance|attraction|ve |^ve$|admission|park|vinwonder/.test(t)) return 'TICKET'
  if (/transport|transfer|car|bus|vehicle|driver|xe|van chuyen|limousine/.test(t)) return 'TRANSPORT'
  return null
}

// ── AI reading of supplier email replies ────────────────────────────────────

export type AiDecision = 'APPROVED' | 'REJECTED' | 'PARTIAL' | 'QUESTION' | 'UNCLEAR' | 'CANCEL_ACK'

export interface AiVerdict {
  decision: AiDecision
  /** 0–1 */
  confidence: number
  confirmationRef: string | null
  /** One line, in English, of why. */
  reason: string
  parts: { id: string; decision: 'APPROVED' | 'REJECTED' | 'UNKNOWN'; ref?: string | null }[]
  messageId: string
  from: string
  at: string
  /** True once its answers were written to the parts (automatically or by staff). */
  applied: boolean
}

export const AI_DECISION_LABEL: Record<AiDecision, { label: string; chip: string }> = {
  APPROVED: { label: 'AI: approved',          chip: 'bg-emerald-50 text-emerald-700 border-emerald-200' },
  REJECTED: { label: 'AI: rejected',          chip: 'bg-rose-50 text-rose-700 border-rose-200' },
  PARTIAL:  { label: 'AI: partly approved',   chip: 'bg-teal-50 text-teal-700 border-teal-200' },
  QUESTION: { label: 'AI: supplier asks something', chip: 'bg-sky-50 text-sky-700 border-sky-200' },
  UNCLEAR:  { label: 'AI: unclear',           chip: 'bg-slate-50 text-slate-600 border-slate-200' },
  CANCEL_ACK: { label: 'AI: cancellation noted', chip: 'bg-slate-100 text-slate-600 border-slate-300' },
}
