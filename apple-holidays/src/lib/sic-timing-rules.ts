/**
 * VN SIC pickup times — the desk's "SIC TOUR PICK-UP TIMES (Movement Chart)"
 * sheet as editable rules.
 *
 * Each rule names a shared tour by keywords in its title ("cozy bay", "4 island")
 * and gives its pickup window, meal and extras. The list is ONE JSON row in
 * `system_settings` (`sic_timing_rules`), edited on Settings → VN SIC Pickup
 * Times, where every condition can be switched off, edited, reordered or added.
 *
 * Who reads it:
 *   - AI chart generation (lib/agenda-ai-generate.ts) — Vietnam bookings, SIC rows;
 *   - the agenda editor's "SIC times" ON/OFF switch — a draft change the operator
 *     reviews and saves.
 *
 * Matching: rules are tried top to bottom, the FIRST match wins, so put the
 * narrow rule ("3 Island + cab service") above the broad one ("3 Island"). A
 * rule with no keywords at all is a catch-all ("any other SIC tour") and is only
 * used when no keyword rule matched.
 *
 * Pure: no prisma import, so the client pages can use it too.
 */

import { eveningRole } from './agenda-same-day-times'

/** The `system_settings` key. One JSON value, so one save moves every rule. */
export const SIC_TIMING_KEY = 'sic_timing_rules'

/** A movement added after the matched one — e.g. Water Puppet Theater → hotel at 18:00. */
export interface SicExtraRow {
  /** "HH:MM", 24-hour. */
  time: string
  fromPoint: string
  /** `{hotel}` = the matched row's pickup point (the guest's hotel). */
  toPoint: string
  details: string
}

export interface SicTimingRule {
  /** Stable id for the settings list. */
  id: string
  enabled: boolean
  /** Grouping label on the settings card ("Ha Long", "Phu Quoc"). */
  area: string
  /** What the desk calls it ("Cozy Bay day cruise"). */
  name: string
  /**
   * Every entry must appear in the tour title (To point + From point +
   * Location). One entry may list alternatives with "|": "4 island|four island".
   * Whole words; a trailing "s" is allowed ("island" finds "islands"); end a
   * word with "*" to match its start only ("vinwonder*").
   */
  keywords: string[]
  /** Every entry must appear in the From point (pickup) — hotel names, "pier"… Optional. */
  fromKeywords: string[]
  /** Also look for the keywords in the Details text, not just the title. */
  searchDetails: boolean
  /** Pickup window start, "HH:MM". Also becomes the movement's Meeting Time. */
  timeFrom: string
  /** Pickup window end, "HH:MM"; empty = a single time, no window. */
  timeTo: string
  /** Meal plan to set ("Local Lunch"); empty = leave the meal as it is. */
  meal: string
  /** Only set the meal when the movement has none ("None (if the TC lists no meal)"). */
  mealOnlyIfEmpty: boolean
  /**
   * "Day cruises already showing 7:30 AM: keep as is" — when applying to an
   * existing chart, a row already at this time is left untouched. Not used when
   * the AI builds a new chart (its times are guesses, not the desk's).
   */
  keepIfTime: string
  extraRow: SicExtraRow | null
  /** Free text shown on the card — e.g. "use the time in John Tour's email when there is one". */
  note: string
}

export interface SicTimingSettings {
  /** Master switch. Off = no SIC time is set by these rules anywhere. */
  enabled: boolean
  /**
   * "Indian Lunch if the TC says Indian" / "If the Meal Plan says Indian, never
   * change it": when the title, details or current meal mention Indian, a rule's
   * "Local Lunch" / "Lunch" becomes "Indian Lunch" (Dinner likewise), and a meal
   * that already says Indian is never replaced.
   */
  indianMeals: boolean
  rules: SicTimingRule[]
}

// ── Defaults: the sheet as the desk sent it ──────────────────────────────────

type Seed = Partial<SicTimingRule> & Pick<SicTimingRule, 'id' | 'area' | 'name' | 'timeFrom'>
const seed = (r: Seed): SicTimingRule => ({
  enabled: true, keywords: [], fromKeywords: [], searchDetails: false,
  timeTo: '', meal: '', mealOnlyIfEmpty: false, keepIfTime: '', extraRow: null, note: '',
  ...r,
})

export const DEFAULT_SIC_TIMING_RULES: SicTimingRule[] = [
  // HALONG — narrow cruises first, the GAT day-cruise group after them.
  seed({ id: 'hl-lan-ha-serenity', area: 'Ha Long', name: 'Lan Ha Serenity', keywords: ['lan ha', 'serenity'], timeFrom: '05:30', timeTo: '05:45' }),
  seed({ id: 'hl-taliya', area: 'Ha Long', name: 'Taliya', keywords: ['taliya'], timeFrom: '06:30', timeTo: '07:00' }),
  seed({ id: 'hl-cozy-bay', area: 'Ha Long', name: 'Cozy Bay', keywords: ['cozy bay|cozybay'], timeFrom: '07:00', timeTo: '07:30', meal: 'Local Lunch' }),
  seed({ id: 'hl-apollo', area: 'Ha Long', name: 'Apollo', keywords: ['apollo'], timeFrom: '07:30', timeTo: '08:00' }),
  seed({
    id: 'hl-hoang-ngan-return', area: 'Ha Long', name: 'Hoang Ngan shared bus — return Halong → Hanoi',
    keywords: ['hoang ngan'], fromKeywords: ['ha long|halong|cruise|pier|tuan chau|lan ha'], timeFrom: '12:00',
    note: 'The return leg: picked up at the pier / cruise, not at a Hanoi hotel.',
  }),
  seed({ id: 'hl-hoang-ngan', area: 'Ha Long', name: 'Hoang Ngan shared bus Hanoi → Halong (overnight cruise)', keywords: ['hoang ngan'], timeFrom: '07:30', timeTo: '08:00' }),
  seed({
    id: 'hl-gat-day-cruise', area: 'Ha Long', name: 'GAT day cruises (Alova, Wego, Sonata…)',
    keywords: ['alova|wego|sonata|gat'], timeFrom: '07:30', timeTo: '08:00', keepIfTime: '07:30',
    note: 'Day cruises already showing 7:30 AM are kept as they are.',
  }),

  // NINH BINH
  seed({ id: 'nb-all', area: 'Ninh Binh', name: 'Ninh Binh (all types)', keywords: ['ninh binh'], timeFrom: '06:45', timeTo: '07:30', meal: 'Local Lunch', note: 'Indian Lunch if the TC says Indian.' }),

  // HANOI
  seed({
    id: 'hn-city-full-wps', area: 'Hanoi', name: 'City Full-day (WPS)',
    keywords: ['hanoi', 'city', 'full day', 'puppet|wps'], timeFrom: '07:30', timeTo: '08:00',
    extraRow: { time: '18:00', fromPoint: 'Water Puppet Theater', toPoint: '{hotel}', details: 'Transfer from the Water Puppet Theater back to the hotel.' },
  }),
  seed({ id: 'hn-city-half-pm', area: 'Hanoi', name: 'City Half-day (afternoon)', keywords: ['hanoi', 'city', 'half day', 'afternoon|pm'], timeFrom: '12:00', timeTo: '12:30' }),
  seed({ id: 'hn-city-half-am', area: 'Hanoi', name: 'City Half-day (morning)', keywords: ['hanoi', 'city', 'half day'], timeFrom: '07:30', timeTo: '08:00' }),

  // DA NANG / HOI AN — Coconut first: "Marble Mountain, Coconut Forest and Hoi An" goes out at the earlier time.
  seed({ id: 'dn-ba-na', area: 'Da Nang / Hoi An', name: 'Ba Na Hills', keywords: ['ba na|bana'], timeFrom: '07:30', timeTo: '08:00', meal: 'Lunch', note: 'Indian Lunch if the TC says Indian.' }),
  seed({ id: 'dn-coconut', area: 'Da Nang / Hoi An', name: 'Coconut Forest (Bay Mau) + Hoi An', keywords: ['coconut forest|bay mau', 'hoi an'], timeFrom: '14:30', timeTo: '15:00' }),
  seed({ id: 'dn-marble', area: 'Da Nang / Hoi An', name: 'Marble Mountain + Hoi An (evening)', keywords: ['marble'], timeFrom: '15:00', timeTo: '15:30', meal: 'Local Dinner' }),

  // PHU QUOC
  seed({ id: 'pq-4-islands', area: 'Phu Quoc', name: '4 Islands', keywords: ['4 island|four island'], timeFrom: '07:30', timeTo: '08:00', meal: 'Local Lunch', note: 'All rows, including cab service / North surcharge.' }),
  seed({
    id: 'pq-3-island-north', area: 'Phu Quoc', name: '3 Island — cab service or hotel in the north',
    keywords: ['3 island|three island', 'cab|north'], searchDetails: true, timeFrom: '07:10', timeTo: '07:40', meal: 'Local Lunch',
    note: 'Add northern hotels under "From point contains" if the title does not say cab / north.',
  }),
  seed({ id: 'pq-3-island', area: 'Phu Quoc', name: '3 Island', keywords: ['3 island|three island'], timeFrom: '08:00', timeTo: '08:30', meal: 'Local Lunch' }),
  seed({
    id: 'pq-south-john', area: 'Phu Quoc', name: 'South Island (John Tour)',
    keywords: ['south', 'phu quoc|island'], timeFrom: '08:30', timeTo: '09:00',
    note: "John Tour's email wins: a 30-minute window ending at the pick-up time it gives. This is the no-email fallback.",
  }),
  seed({
    id: 'pq-vin-combo', area: 'Phu Quoc', name: 'Vin combo (VinWonder + Safari + Grand World)',
    keywords: ['vin|vinwonder*', 'safari|grand world'], timeFrom: '09:00', meal: 'None', mealOnlyIfEmpty: true,
    note: 'Meal "None" only if the TC lists no meal.',
  }),

  // SAIGON — Cu Chi + Mekong before Mekong alone and City + Cu Chi.
  seed({ id: 'sg-cu-chi-mekong', area: 'Saigon', name: 'Cu Chi + Mekong', keywords: ['cu chi', 'mekong'], timeFrom: '07:20', timeTo: '07:30', meal: 'Local Lunch' }),
  seed({ id: 'sg-city-cu-chi', area: 'Saigon', name: 'Saigon City + Cu Chi', keywords: ['cu chi', 'city tour|saigon city|independence palace'], timeFrom: '07:30', timeTo: '08:00', meal: 'Local Lunch' }),
  seed({ id: 'sg-mekong', area: 'Saigon', name: 'Mekong', keywords: ['mekong'], timeFrom: '07:30', timeTo: '08:00', meal: 'Local Lunch' }),

  // SAPA
  seed({ id: 'sp-cat-cat', area: 'Sapa', name: 'SIC Cat Cat (arrival day)', keywords: ['cat cat'], timeFrom: '14:30' }),
  seed({ id: 'sp-fansipan', area: 'Sapa', name: 'SIC Fansipan (next day)', keywords: ['fansipan'], timeFrom: '08:00' }),

  // Catch-all
  seed({ id: 'any-other', area: 'Any other', name: 'Any other SIC tour', timeFrom: '07:30', timeTo: '08:00' }),
]

export const DEFAULT_SIC_TIMING_SETTINGS: SicTimingSettings = {
  enabled: true,
  indianMeals: true,
  rules: DEFAULT_SIC_TIMING_RULES,
}

// ── Parsing ──────────────────────────────────────────────────────────────────

const HHMM = /^([01]?\d|2[0-3]):([0-5]\d)$/

/** "7:30" → "07:30"; anything that is not a clock → ''. */
export function cleanClock(raw: unknown): string {
  const m = HHMM.exec(String(raw ?? '').trim())
  return m ? `${m[1].padStart(2, '0')}:${m[2]}` : ''
}

const cleanList = (v: unknown): string[] =>
  (Array.isArray(v) ? v : []).map(x => String(x ?? '').trim()).filter(Boolean).slice(0, 12)

const text = (v: unknown, max = 200) => String(v ?? '').trim().slice(0, max)

function parseRule(raw: unknown, i: number): SicTimingRule | null {
  if (!raw || typeof raw !== 'object') return null
  const r = raw as Record<string, unknown>
  const timeFrom = cleanClock(r.timeFrom)
  if (!timeFrom) return null
  const x = r.extraRow as Record<string, unknown> | null | undefined
  const extraTime = x ? cleanClock(x.time) : ''
  return {
    id: text(r.id, 60) || `rule-${i}`,
    enabled: r.enabled !== false,
    area: text(r.area, 60),
    name: text(r.name, 120) || 'Untitled',
    keywords: cleanList(r.keywords),
    fromKeywords: cleanList(r.fromKeywords),
    searchDetails: r.searchDetails === true,
    timeFrom,
    timeTo: cleanClock(r.timeTo),
    meal: text(r.meal, 60),
    mealOnlyIfEmpty: r.mealOnlyIfEmpty === true,
    keepIfTime: cleanClock(r.keepIfTime),
    extraRow: x && extraTime
      ? { time: extraTime, fromPoint: text(x.fromPoint, 120), toPoint: text(x.toPoint, 120) || '{hotel}', details: text(x.details, 500) }
      : null,
    note: text(r.note, 300),
  }
}

/** The stored row, cleaned. No row (never saved) → the defaults. */
export function parseSicTimingSettings(raw: string | null | undefined): SicTimingSettings {
  if (!raw) return DEFAULT_SIC_TIMING_SETTINGS
  try {
    const v = JSON.parse(raw) as Record<string, unknown>
    const rules = (Array.isArray(v.rules) ? v.rules : [])
      .slice(0, 200)
      .map(parseRule)
      .filter((r): r is SicTimingRule => r !== null)
    return { enabled: v.enabled !== false, indianMeals: v.indianMeals !== false, rules }
  } catch {
    return DEFAULT_SIC_TIMING_SETTINGS
  }
}

// ── Matching ─────────────────────────────────────────────────────────────────

/** Lower-case words, punctuation as spaces: "Half-Day" → "half day". */
export const normText = (v: unknown): string =>
  String(v ?? '').toLowerCase().replace(/[^a-z0-9*]+/g, ' ').replace(/\s+/g, ' ').trim()

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** One alternative ("cozy bay", "vinwonder*") as a whole-word pattern. */
function altPattern(alt: string): RegExp | null {
  const words = normText(alt)
  if (!words) return null
  const prefix = words.endsWith('*')
  const core = escapeRe(words.replace(/\*+$/, '').trim())
  if (!core) return null
  return new RegExp(prefix ? `(^| )${core}` : `(^| )${core}(s|es)?( |$)`)
}

/** Does `haystack` (already normText'ed) hold this entry — any of its "|" alternatives? */
export function entryMatches(haystack: string, entry: string): boolean {
  return entry.split('|').some(alt => {
    const re = altPattern(alt)
    return re ? re.test(haystack) : false
  })
}

export interface SicRowLike {
  serviceType?: string | null
  location?: string | null
  fromPoint?: string | null
  toPoint?: string | null
  details?: string | null
}

export const isCatchAll = (r: SicTimingRule) => r.keywords.length === 0 && r.fromKeywords.length === 0

/** The first enabled rule that fits this row, keyword rules before the catch-all. */
export function matchSicRule(row: SicRowLike, settings: SicTimingSettings): SicTimingRule | null {
  if (!settings.enabled) return null
  const title = normText(`${row.toPoint ?? ''} ${row.fromPoint ?? ''} ${row.location ?? ''}`)
  const withDetails = normText(`${title} ${row.details ?? ''}`)
  const from = normText(row.fromPoint)
  const fits = (r: SicTimingRule) => {
    const hay = r.searchDetails ? withDetails : title
    return r.keywords.every(k => entryMatches(hay, k)) && r.fromKeywords.every(k => entryMatches(from, k))
  }
  const live = settings.rules.filter(r => r.enabled)
  const named = live.find(r => !isCatchAll(r) && fits(r))
  if (named) return named
  // "Any other SIC tour" is a morning window. A shared evening outing (night
  // market, dinner cruise) with no condition of its own keeps its own time.
  if (eveningRole(row)) return null
  return live.find(isCatchAll) ?? null
}

const INDIAN_RE = /\bindian\b/i

/** The meal a rule leaves on a row, or null when the row's meal stays as it is. */
export function mealFor(rule: SicTimingRule, row: SicRowLike & { mealPlan?: string | null }, settings: SicTimingSettings): string | null {
  const current = String(row.mealPlan ?? '').trim()
  if (settings.indianMeals && INDIAN_RE.test(current)) return null       // never change an Indian meal
  if (!rule.meal) return null
  if (rule.mealOnlyIfEmpty && current) return null
  const saysIndian = settings.indianMeals && INDIAN_RE.test(`${row.toPoint ?? ''} ${row.details ?? ''}`)
  if (saysIndian && /\b(lunch|dinner)\b/i.test(rule.meal)) {
    return rule.meal.replace(/\blocal\s+/i, '').replace(/\b(lunch|dinner)\b/gi, m => `Indian ${m[0].toUpperCase()}${m.slice(1).toLowerCase()}`)
  }
  return rule.meal
}

/** "07:30" / "08:00" → "7:30 - 8:00 AM" style label for the settings card. */
export function ruleTimeLabel(r: Pick<SicTimingRule, 'timeFrom' | 'timeTo'>): string {
  const fmt = (t: string) => {
    const [h, m] = t.split(':').map(Number)
    const h12 = h % 12 === 0 ? 12 : h % 12
    return { s: `${h12}:${String(m).padStart(2, '0')}`, pm: h >= 12 }
  }
  const a = fmt(r.timeFrom)
  if (!r.timeTo) return `${a.s} ${a.pm ? 'PM' : 'AM'}`
  const b = fmt(r.timeTo)
  return a.pm === b.pm ? `${a.s} - ${b.s} ${b.pm ? 'PM' : 'AM'}` : `${a.s} ${a.pm ? 'PM' : 'AM'} - ${b.s} ${b.pm ? 'PM' : 'AM'}`
}

// ── Applying to a chart ──────────────────────────────────────────────────────

export interface SicApplyChange {
  index: number
  ruleId: string
  ruleName: string
  before: { meetingTime: string; timeFrom: string; timeTo: string; mealPlan: string }
  after: { meetingTime: string; timeFrom: string; timeTo: string; mealPlan: string }
}

type ApplyRow = SicRowLike & {
  date?: unknown
  mealPlan?: string | null
  meetingTime?: string | null
  timeFrom?: string | null
  timeTo?: string | null
}

const AIRPORT_RE = /\b(airport|terminal)\b/i

/** Is this pickup point the extra row's From? Word stems, so "Theatre" and "Theater" are the same place. */
function sameExtraPoint(fromPoint: unknown, x: SicExtraRow): boolean {
  const stems = normText(x.fromPoint).split(' ').filter(w => w.length >= 5).map(w => w.slice(0, 5))
  if (!stems.length) return false
  const from = normText(fromPoint)
  return stems.every(st => from.includes(st))
}

/**
 * Set the pickup window / meal of every SIC row a rule fits, and add the rule's
 * extra rows. Returns new arrays — the input is not mutated.
 *
 *   - `mode: 'generate'` — a chart the AI just built; `keepIfTime` is ignored.
 *   - `mode: 'existing'` — the editor button; `keepIfTime` is honoured.
 *
 * `isSic` decides which rows are seat-in-coach (callers pass lib/service-types'
 * isSicType). Airport rows are never touched: Airport Pickup Timings own them.
 * `makeExtra` builds an added row in the caller's item shape.
 */
export function applySicTimings<T extends ApplyRow>(
  items: T[],
  settings: SicTimingSettings,
  opts: {
    mode: 'generate' | 'existing'
    isSic: (serviceType: string | null | undefined) => boolean
    makeExtra: (parent: T, extra: SicExtraRow, toPoint: string) => T
    /** Blank value for a cleared field: null on the server, '' in the editor. */
    blank: null | ''
  },
): { items: T[]; changes: SicApplyChange[]; added: number } {
  const changes: SicApplyChange[] = []
  if (!settings.enabled) return { items, changes, added: 0 }

  const extraFroms = settings.rules.filter(r => r.enabled && r.extraRow).map(r => r.extraRow!)
  const out: T[] = []
  let added = 0
  items.forEach((row, index) => {
    out.push(row)
    if (!opts.isSic(row.serviceType)) return
    if (AIRPORT_RE.test(`${row.fromPoint ?? ''} ${row.toPoint ?? ''}`)) return
    // A row a condition added (Water Puppet Theater → hotel) keeps its own time —
    // otherwise "Any other SIC tour" would move it to the morning.
    if (extraFroms.some(x => sameExtraPoint(row.fromPoint, x))) return
    const rule = matchSicRule(row, settings)
    if (!rule) return
    if (opts.mode === 'existing' && rule.keepIfTime && cleanClock(row.meetingTime) === rule.keepIfTime) return

    const before = {
      meetingTime: cleanClock(row.meetingTime), timeFrom: cleanClock(row.timeFrom),
      timeTo: cleanClock(row.timeTo), mealPlan: String(row.mealPlan ?? '').trim(),
    }
    const meal = mealFor(rule, row, settings)
    const after = {
      meetingTime: rule.timeFrom,
      timeFrom: rule.timeTo ? rule.timeFrom : '',
      timeTo: rule.timeTo,
      mealPlan: meal ?? before.mealPlan,
    }
    if (JSON.stringify(before) !== JSON.stringify(after)) {
      out[out.length - 1] = {
        ...row,
        meetingTime: after.meetingTime,
        timeFrom: after.timeFrom || opts.blank,
        timeTo: after.timeTo || opts.blank,
        mealPlan: after.mealPlan || (row.mealPlan ?? opts.blank),
      } as T
      changes.push({ index, ruleId: rule.id, ruleName: rule.name, before, after })
    }

    // The extra row, unless the chart already has one like it that day.
    const x = rule.extraRow
    if (x) {
      const toPoint = x.toPoint.trim() === '{hotel}' ? String(row.fromPoint ?? '').trim() || 'Hotel' : x.toPoint
      const day = String(row.date ?? '').slice(0, 10)
      const exists = items.some(o => String(o.date ?? '').slice(0, 10) === day && sameExtraPoint(o.fromPoint, x))
      if (!exists) {
        out.push(opts.makeExtra(row, x, toPoint))
        added++
      }
    }
  })
  return { items: out, changes, added }
}

// ── ON / OFF toggle in the agenda editor ─────────────────────────────────────

/** What a SIC row held before the rules set it — the editor keeps these to switch back. */
export type SicBefore = { meetingTime: string; timeFrom: string; timeTo: string; mealPlan: string }

/** Rows a rule would time: SIC, not airport, not a rule's own extra row. */
function sicRuleFor<T extends ApplyRow>(row: T, settings: SicTimingSettings, isSic: (s: string | null | undefined) => boolean, extraFroms: SicExtraRow[]) {
  if (!isSic(row.serviceType)) return null
  if (AIRPORT_RE.test(`${row.fromPoint ?? ''} ${row.toPoint ?? ''}`)) return null
  if (extraFroms.some(x => sameExtraPoint(row.fromPoint, x))) return null
  return matchSicRule(row, settings)
}

/**
 * The editor's SIC switch state, read off the chart itself (nothing stored):
 *   - 'none' — switched off in Settings, or no SIC row any condition fits;
 *   - 'on'   — every fitting SIC row already holds its condition's times;
 *   - 'off'  — at least one does not (never applied, switched off, or edited by hand).
 */
export function sicTimingState<T extends ApplyRow>(
  items: T[],
  settings: SicTimingSettings,
  isSic: (serviceType: string | null | undefined) => boolean,
): 'none' | 'on' | 'off' {
  if (!settings.enabled) return 'none'
  const extraFroms = settings.rules.filter(r => r.enabled && r.extraRow).map(r => r.extraRow!)
  if (!items.some(row => sicRuleFor(row, settings, isSic, extraFroms))) return 'none'
  const res = applySicTimings(items, settings, { mode: 'existing', isSic, blank: '', makeExtra: p => p })
  return res.changes.length || res.added ? 'off' : 'on'
}

/**
 * Switch SIC times OFF on a chart (draft): every SIC row still holding its
 * condition's time goes back to `restore(row)` when the editor remembers what it
 * held, otherwise its pickup time / window is cleared (the meal is kept). Extra
 * rows a condition added (Water Puppet Theater → hotel) are taken out again.
 * Rows edited by hand since — a different time — are left alone.
 */
export function removeSicTimings<T extends ApplyRow>(
  items: T[],
  settings: SicTimingSettings,
  opts: {
    isSic: (serviceType: string | null | undefined) => boolean
    blank: null | ''
    restore?: (row: T) => SicBefore | undefined
  },
): { items: T[]; cleared: number; removed: number } {
  if (!settings.enabled) return { items, cleared: 0, removed: 0 }
  const extraFroms = settings.rules.filter(r => r.enabled && r.extraRow).map(r => r.extraRow!)
  // Days whose SIC row a rule with an extra row fits — only those days' extras go.
  const extraDays: { day: string; extra: SicExtraRow }[] = []
  let cleared = 0
  const timed = items.map(row => {
    const rule = sicRuleFor(row, settings, opts.isSic, extraFroms)
    if (!rule) return row
    const day = String(row.date ?? '').slice(0, 10)
    if (rule.extraRow) extraDays.push({ day, extra: rule.extraRow })
    if (cleanClock(row.meetingTime) !== rule.timeFrom) return row          // edited by hand
    const prev = opts.restore?.(row)
    cleared++
    if (prev) {
      return {
        ...row,
        meetingTime: prev.meetingTime || opts.blank,
        timeFrom: prev.timeFrom || opts.blank,
        timeTo: prev.timeTo || opts.blank,
        mealPlan: prev.mealPlan || opts.blank,
      } as T
    }
    return { ...row, meetingTime: opts.blank, timeFrom: opts.blank, timeTo: opts.blank } as T
  })
  const out = timed.filter(row => {
    const day = String(row.date ?? '').slice(0, 10)
    return !extraDays.some(e => e.day === day && sameExtraPoint(row.fromPoint, e.extra) && cleanClock(row.meetingTime) === cleanClock(e.extra.time))
  })
  return { items: out, cleared, removed: timed.length - out.length }
}
