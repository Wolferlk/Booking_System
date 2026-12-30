/**
 * Agenda Settings — the gear on the agenda page (26 Dec 2026).
 *
 * One list of every rule the chart generator applies (lib/agenda-ai-generate.ts),
 * each with a switch. The defaults ARE the behaviour before this existed, so an
 * empty store changes nothing. Two kinds of rule:
 *
 *   store 'own'    kept in one `system_settings` row, `agenda_generate_settings`
 *   store 'linked' already had a home on the Settings page (airport timings, VN
 *                  SIC times, leisure days); shown and changed here in place, so
 *                  the two screens can never disagree
 *
 * Rules are global: they shape charts built from now on, for every booking.
 * A saved agenda is never changed by a switch.
 *
 * Every change is an `activity_logs` row (server file), never a list inside a
 * system_settings value — those are capped at 65 KB.
 *
 * Pure: shared by the generator, the API and the agenda page.
 */
import type { AddedServiceType, TypeLook } from '@/lib/service-type-list'
import { ARRIVAL_MIN_RANGE, DEFAULT_FLIGHT_PICKUP_RULES, DEPARTURE_MIN_RANGE, durationLabel } from './flight-pickup-rules'
import { hotelTokens, namesHotel } from './no-sic-hotels'
import { stayKeyOf, type NoSicStayMark, type StayLike } from './no-sic-stays'

export const AGENDA_SETTINGS_KEY = 'agenda_generate_settings'
/** activity_logs.action / entityId of a change. */
export const AGENDA_SETTING_ACTION = 'AGENDA_SETTING_CHANGED'
export const AGENDA_SETTING_ENTITY = 'agenda-settings'

export type RuleScope = 'ALL' | 'VIETNAM' | 'SRILANKA' | 'B2C'
export type RuleGroup = 'sic' | 'services' | 'times' | 'text'

interface RuleBase {
  id: string
  group: RuleGroup
  label: string
  /** What happens when it is ON. */
  about: string
  scope: RuleScope
  store: 'own' | 'linked'
  /** Shown before it is switched away from its default. */
  caution?: string
  /** Only matters while this other rule is ON. */
  needs?: string
}
export type AgendaRule =
  | (RuleBase & { type: 'switch'; default: boolean })
  | (RuleBase & { type: 'minutes'; default: number; min: number; max: number })

export const RULE_GROUPS: { id: RuleGroup; title: string; hint: string }[] = [
  { id: 'sic',      title: 'SIC & private transfers', hint: 'When a shared coach is offered, and when it turns private' },
  { id: 'services', title: 'Which movements appear',  hint: 'Nothing sold is lost, nothing is listed twice' },
  { id: 'times',    title: 'Times',                   hint: 'Airport timings and clashes on the same day' },
  { id: 'text',     title: 'Descriptions & free days', hint: 'What each movement says' },
]

export const AGENDA_RULES = [
  // ── SIC & private ──
  {
    id: 'noSicHotels', group: 'sic', type: 'switch', default: false, scope: 'ALL', store: 'own',
    label: 'Hide SIC at hotels without SIC transfers',
    about: 'At the hotels listed here, SIC Tour and SIC Transfer are not offered on the agenda page. Private Transfer + SIC Tour stays available.',
  },
  {
    id: 'noSicGenerate', group: 'sic', type: 'switch', default: false, scope: 'ALL', store: 'own', needs: 'noSicHotels',
    label: 'Also build new agendas without SIC there',
    about: 'New charts turn SIC Transfer into Private Transfer, and SIC Tour into Private Transfer + SIC Tour, at those hotels.',
    caution: 'Private transfers cost more than SIC. Check the booking was sold that way.',
  },
  {
    id: 'sicTimings', group: 'sic', type: 'switch', default: true, scope: 'VIETNAM', store: 'linked',
    label: 'Set SIC pickup times',
    about: 'SIC tours take their pickup window and meal from Settings → VN SIC Pickup Times.',
  },
  {
    id: 'indianMeals', group: 'sic', type: 'switch', default: true, scope: 'VIETNAM', store: 'linked', needs: 'sicTimings',
    label: 'Keep Indian meals',
    about: 'When the booking says Indian, Local Lunch becomes Indian Lunch, and an Indian meal is never replaced.',
  },
  {
    id: 'sharedRide', group: 'sic', type: 'switch', default: true, scope: 'B2C', store: 'own',
    label: 'Shared rides become SIC Transfer',
    about: 'A transfer sold as a shared ride in the store is shown as SIC Transfer.',
  },
  {
    id: 'airportPrivate', group: 'sic', type: 'switch', default: true, scope: 'ALL', store: 'own',
    label: 'First and last airport transfers are private',
    about: 'Arrival and departure airport transfers are set to Private Transfer unless the booking says shared.',
  },
  // ── Which movements ──
  {
    id: 'coverage', group: 'services', type: 'switch', default: true, scope: 'ALL', store: 'own',
    label: 'Add back services the AI missed',
    about: 'Every confirmed itinerary line is checked against the chart, and a missing one is added.',
    caution: 'With this off, a sold tour or transfer can be missing from the agenda.',
  },
  {
    id: 'dedupe', group: 'services', type: 'switch', default: true, scope: 'ALL', store: 'own',
    label: 'Remove duplicate movements',
    about: 'The same movement listed twice is kept once.',
  },
  {
    id: 'ownArrangement', group: 'services', type: 'switch', default: true, scope: 'ALL', store: 'own',
    label: 'Own-arrangement days get no transfer',
    about: 'On a day with nothing sold, a transfer the AI made up is set to Own Arrangement.',
  },
  {
    id: 'sriLankaRules', group: 'services', type: 'switch', default: true, scope: 'SRILANKA', store: 'own',
    label: 'Sri Lanka movement defaults',
    about: 'Applies the Sri Lanka desk’s own service types and times.',
  },
  {
    id: 'transferChains', group: 'services', type: 'switch', default: true, scope: 'B2C', store: 'own',
    label: 'One-way transfers in travel order',
    about: 'Each leg is placed next to the ticket or restaurant it goes to, with a remark naming it.',
  },
  // ── Times ──
  {
    id: 'departureIntlMin', group: 'times', type: 'minutes', default: DEFAULT_FLIGHT_PICKUP_RULES.departureIntlMin,
    min: DEPARTURE_MIN_RANGE.min, max: DEPARTURE_MIN_RANGE.max, scope: 'ALL', store: 'linked',
    label: 'Hotel pickup before an international flight', about: 'Before take-off.',
  },
  {
    id: 'departureDomesticMin', group: 'times', type: 'minutes', default: DEFAULT_FLIGHT_PICKUP_RULES.departureDomesticMin,
    min: DEPARTURE_MIN_RANGE.min, max: DEPARTURE_MIN_RANGE.max, scope: 'ALL', store: 'linked',
    label: 'Hotel pickup before a domestic flight', about: 'Before take-off.',
  },
  {
    id: 'arrivalIntlMin', group: 'times', type: 'minutes', default: DEFAULT_FLIGHT_PICKUP_RULES.arrivalIntlMin,
    min: ARRIVAL_MIN_RANGE.min, max: ARRIVAL_MIN_RANGE.max, scope: 'ALL', store: 'linked',
    label: 'Meeting after an international landing', about: 'After landing.',
  },
  {
    id: 'arrivalDomesticMin', group: 'times', type: 'minutes', default: DEFAULT_FLIGHT_PICKUP_RULES.arrivalDomesticMin,
    min: ARRIVAL_MIN_RANGE.min, max: ARRIVAL_MIN_RANGE.max, scope: 'ALL', store: 'linked',
    label: 'Meeting after a domestic landing', about: 'After landing.',
  },
  {
    id: 'autoFillBlank', group: 'times', type: 'switch', default: true, scope: 'ALL', store: 'linked',
    label: 'Fill empty airport times when flights arrive late',
    about: 'Flight details added after the chart was built fill the airport times that are still empty.',
  },
  {
    id: 'retimeAutoFilled', group: 'times', type: 'switch', default: false, scope: 'ALL', store: 'linked', needs: 'autoFillBlank',
    label: 'Move those times if the flight changes again',
    about: 'Only times the system filled itself. A time somebody typed is never moved.',
  },
  {
    id: 'sameDayTimes', group: 'times', type: 'switch', default: true, scope: 'ALL', store: 'own',
    label: 'Fix two tours at the same time',
    about: 'An evening tour gets an evening time, and a second tour copying the morning time is left blank.',
  },
  {
    id: 'toursBeforeArrival', group: 'times', type: 'switch', default: true, scope: 'ALL', store: 'own',
    label: 'No tour before the guests land',
    about: 'A tour timed before that day’s airport pickup is moved to the afternoon or left blank.',
  },
  // ── Text ──
  {
    id: 'confirmationText', group: 'text', type: 'switch', default: true, scope: 'ALL', store: 'own',
    label: 'Use the confirmation’s own wording',
    about: 'Movement details come from the tour confirmation. Off keeps the AI’s own paragraph.',
  },
  {
    id: 'leisureAuto', group: 'text', type: 'switch', default: true, scope: 'ALL', store: 'linked',
    label: 'Mark leisure days automatically',
    about: '“Day at leisure” rows are marked as free days and need no driver.',
  },
] as const satisfies readonly AgendaRule[]

export type RuleId = (typeof AGENDA_RULES)[number]['id']
export type RuleValues = Record<string, boolean | number>

export const RULE_BY_ID = new Map<string, AgendaRule>(AGENDA_RULES.map(r => [r.id, r as AgendaRule]))
export const DEFAULT_RULE_VALUES: RuleValues = Object.fromEntries(AGENDA_RULES.map(r => [r.id, r.default]))

/** A hotel with no SIC transfers. */
export interface ListedHotel { hotel: string; note: string; by: string; at: string }

export interface OwnAgendaSettings {
  rules: Partial<Record<RuleId, boolean>>
  hotels: ListedHotel[]
  updatedAt: string | null
  updatedBy: string | null
}

export const MAX_LISTED_HOTELS = 200

const str = (v: unknown, max: number) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, max) : '')

/** Same hotel however it is written: order, case, accents and "Hotel / Resort" ignored. */
export const listedHotelKey = (hotel: string) => hotelTokens(hotel).sort().join(' ')

export function cleanListedHotel(v: unknown): ListedHotel | null {
  const r = (v ?? {}) as Record<string, unknown>
  const hotel = str(r.hotel, 120)
  if (!listedHotelKey(hotel)) return null
  return { hotel, note: str(r.note, 120), by: str(r.by, 60), at: str(r.at, 30) }
}

/** The stored row, cleaned. Missing or unreadable → every default. */
export function parseOwnAgendaSettings(raw: string | null | undefined): OwnAgendaSettings {
  const out: OwnAgendaSettings = { rules: {}, hotels: [], updatedAt: null, updatedBy: null }
  if (!raw) return out
  try {
    const v = JSON.parse(raw) as Record<string, unknown> | null
    const rules = (v?.rules ?? {}) as Record<string, unknown>
    for (const r of AGENDA_RULES) {
      if (r.store === 'own' && typeof rules[r.id] === 'boolean') out.rules[r.id] = rules[r.id] as boolean
    }
    const seen = new Set<string>()
    for (const h of Array.isArray(v?.hotels) ? v!.hotels as unknown[] : []) {
      const c = cleanListedHotel(h)
      if (!c || seen.has(listedHotelKey(c.hotel))) continue
      seen.add(listedHotelKey(c.hotel))
      out.hotels.push(c)
    }
    out.hotels = out.hotels.slice(0, MAX_LISTED_HOTELS)
    out.updatedAt = str(v?.updatedAt, 30) || null
    out.updatedBy = str(v?.updatedBy, 120) || null
  } catch { /* defaults */ }
  return out
}

/** Is an 'own' rule ON? */
export const ruleOn = (s: OwnAgendaSettings, id: RuleId): boolean => s.rules[id] ?? DEFAULT_RULE_VALUES[id] === true

/** The listed hotel a stay is at, or null. */
export const listedHotelFor = (hotel: string, listed: ListedHotel[]): ListedHotel | null =>
  listed.find(h => namesHotel(h.hotel, hotel)) ?? null

/** Marks the hotel list gives this booking's stays — same shape as a mark made by hand on the booking. */
export function marksFromList(stays: StayLike[], listed: ListedHotel[]): NoSicStayMark[] {
  return stays.flatMap(s => {
    const h = listedHotelFor(s.hotel, listed)
    return h
      ? [{
          key: stayKeyOf(s), hotel: s.hotel,
          checkIn: String(s.checkIn).slice(0, 10), checkOut: String(s.checkOut).slice(0, 10),
          note: h.note, by: h.by, at: h.at, fromList: true,
        }]
      : []
  })
}

/** Hand-made marks first; the list only adds stays nobody marked. */
export function mergeMarks(manual: NoSicStayMark[], fromList: NoSicStayMark[]): NoSicStayMark[] {
  const have = new Set(manual.map(m => m.key))
  return [...manual, ...fromList.filter(m => !have.has(m.key))]
}

// ── Changes and their log ────────────────────────────────────────────────────

export type SettingChange =
  | { id: string; label: string; from: boolean | number; to: boolean | number }
  | { id: 'hotels'; label: string; added: { hotel: string; note: string }[]; removed: { hotel: string; note: string }[] }
  | { id: 'serviceTypes'; label: string; types: { added: TypeLook[]; removed: TypeLook[]; edited: { from: TypeLook; to: TypeLook }[] } }
  /** Edited on the Settings page in a way this panel has no single value for. */
  | { id: 'other'; label: string; text: string }

export interface SettingLogEntry {
  id: string
  at: string
  by: string
  changes: SettingChange[]
  note: string
  /** 'agenda' = this panel, 'settings' = the Settings page. */
  source: 'agenda' | 'settings'
  /** The booking the panel was open on. */
  bookingRef: string | null
}

export function valueText(id: string, v: boolean | number): string {
  if (typeof v === 'boolean') return v ? 'ON' : 'OFF'
  return RULE_BY_ID.get(id)?.type === 'minutes' ? durationLabel(v) : String(v)
}

export function diffValues(before: RuleValues, after: RuleValues): SettingChange[] {
  return AGENDA_RULES.flatMap(r =>
    before[r.id] === after[r.id] ? [] : [{ id: r.id, label: r.label, from: before[r.id], to: after[r.id] }])
}

export interface AgendaSettingsView {
  values: RuleValues
  hotels: ListedHotel[]
  /** Settings → AI Token Controls → Auto-Generate Agenda. Password-protected there, so shown only. */
  autoGenerate: boolean
  /** Service types made in settings: the only ones that can be renamed or removed. */
  serviceTypes: AddedServiceType[]
  /** Service types typed on past agendas: in the dropdown, locked. */
  typedServiceTypes: string[]
  canManage: boolean
}
