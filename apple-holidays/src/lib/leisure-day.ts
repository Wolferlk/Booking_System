/**
 * Leisure-day detection.
 *
 * A "leisure day" is a movement chart row where the guest has no arranged
 * service — a free day, a day at leisure at the hotel, own arrangement. No
 * driver or vehicle is allocated for it, so the agenda screen hides the driver
 * allocation controls and the MC report shows a "Leisure Day" marker instead of
 * an empty driver cell.
 *
 * `isLeisure` is stored on `AgendaItem`, so an operator's explicit toggle always
 * wins. These helpers only supply the *initial* value when an agenda is
 * AI-generated, and act as a read-time fallback for rows saved before the
 * column existed.
 */

/** Positive signals — a free / at-leisure / own-arrangement day. */
const LEISURE_RE = /\b(at leisure|leisure day|leisure time|day at leisure|free day|free time|free at leisure|own arrangement|own arrangements|day free|relax at the hotel|no activit(?:y|ies)|nothing (?:is )?(?:planned|arranged)|rest day)\b/i

/**
 * Negative signals — words that mean a service IS arranged, so the row needs a
 * driver even if the text also mentions "leisure" (e.g. "transfer to the beach,
 * then free time to explore"). Checked before the positive match.
 */
const SERVICED_RE = /\b(transfer|pick[- ]?up|pickup|drop[- ]?off|airport|flight|depart|arrival|guide|driver|vehicle|coach|bus|cruise|excursion|sightseeing tour)\b/i

/**
 * Negated service phrases — "No transport or guide arranged", "no vehicle
 * provided". These *confirm* a leisure day, but they name the very words
 * `SERVICED_RE` looks for, so they are stripped before that check runs.
 */
const NO_SERVICE_RE = /\bno\s+(?:transport(?:ation)?|transfer|vehicle|driver|guide|car|coach|bus)\b[^.;]*/gi

export interface LeisureCandidate {
  location?: string | null
  fromPoint?: string | null
  toPoint?: string | null
  details?: string | null
  serviceType?: string | null
}

/**
 * A title that *opens* with a free-day phrase — "Day at leisure at the Hotel!",
 * "Free day in Hoi An", "At leisure", "Relax at the hotel". Only the start of
 * the title counts, so "Transfer to the beach, then free time" never matches.
 */
const LEISURE_TITLE_START_RE = /^\s*(?:(?:a\s+|full\s+|whole\s+)?day\s+at\s+(?:your\s+)?leisure|at\s+(?:your\s+)?leisure|leisure(?:\s+(?:day|time))?\b|free\s+(?:day|time|at\s+leisure|and\s+easy)|day\s+free|rest\s+day|relax(?:ing|ation)?\s+(?:day|at\s+(?:the\s+)?(?:hotel|resort|villa))|own\s+arrangements?|no\s+activit(?:y|ies))\b/i

/**
 * Service types a "broad" match may override. A row titled "Day at leisure"
 * but typed Private Transfer / SIC Transfer / Hotel Only (or a custom type) is
 * a typing slip — nobody drives to "Day at leisure". Tours, tickets, meals,
 * spas and flights are real services and are never turned into a free day.
 */
const BROAD_OVERRIDABLE_TYPES = new Set(['', 'OWN_ARRANGEMENT', 'PVT_TRANSFER', 'SIC_TRANSFER', 'ACCOMMODATION'])
const NEVER_LEISURE_TYPES = new Set([
  'SIC_TOUR', 'PVT_TOUR', 'PVT_TRANSFER_TICKET', 'PVT_TRANSFER_SPA', 'INTERNAL_TOUR',
  'MEAL_COUPON', 'PVT_TRANSFER_SIC_TOUR', 'PVT_TRANSFER_MEAL', 'FLIGHT',
])

/** Words in the details that mean a vehicle really is booked for the day. */
const VEHICLE_IN_DETAILS_RE = /\b(transfer|pick[- ]?up|pickup|drop[- ]?off|driver|vehicle|coach|chauffeur|guide will|tour guide)\b/i

export interface LeisureMatch {
  leisure: boolean
  /** The words that made the call, e.g. "Day at leisure" — for the UI tooltip. */
  phrase: string | null
  /** 'title' / 'details' = the classic rule; 'title-start' = broad rule only. */
  via: 'title' | 'details' | 'title-start' | null
}

const NO_MATCH: LeisureMatch = { leisure: false, phrase: null, via: null }

/**
 * Why (or why not) a row reads as a free / at-leisure day.
 *
 * Classic rule (always on): requires `serviceType === 'OWN_ARRANGEMENT'` —
 * every other service type means a vehicle or ticket is involved. Within
 * own-arrangement rows, the title (`toPoint`) and `location` carry the intent;
 * `details` is only consulted when the title is silent, because AI-written
 * details often mention "leisure" in passing on an otherwise serviced day.
 *
 * Broad rule (`broad: true`, Settings → Leisure Days auto-mark): a title that
 * *starts* with a free-day phrase also counts on a Private/SIC Transfer, Hotel
 * Only or custom-typed row, as long as nothing in the title or details says a
 * vehicle is booked. Tours, tickets, meals, spas and flights never qualify.
 */
export function matchLeisureDay(item: LeisureCandidate, opts: { broad?: boolean } = {}): LeisureMatch {
  const type = String(item.serviceType ?? '').trim()
  const toPoint = String(item.toPoint ?? '')

  if (type === 'OWN_ARRANGEMENT') {
    const title = `${toPoint} ${item.location ?? ''}`.trim()
    if (SERVICED_RE.test(title)) return NO_MATCH
    const t = title.match(LEISURE_RE)
    if (t) return { leisure: true, phrase: t[0], via: 'title' }

    // Title was silent — fall back to the description, but only when it does
    // not also describe an arranged service. "No transport or guide arranged"
    // is dropped first: it argues *for* a leisure day despite naming those
    // services.
    const details = String(item.details ?? '')
    if (details.trim()) {
      const withoutNegations = details.replace(NO_SERVICE_RE, ' ')
      if (!SERVICED_RE.test(withoutNegations)) {
        const d = withoutNegations.match(LEISURE_RE)
        if (d) return { leisure: true, phrase: d[0], via: 'details' }
      }
    }
  }

  if (!opts.broad) return NO_MATCH
  if (NEVER_LEISURE_TYPES.has(type)) return NO_MATCH
  if (type !== 'OWN_ARRANGEMENT' && !BROAD_OVERRIDABLE_TYPES.has(type) && /^[A-Z_]+$/.test(type)) return NO_MATCH

  const start = toPoint.match(LEISURE_TITLE_START_RE)
  if (!start) return NO_MATCH
  if (SERVICED_RE.test(toPoint)) return NO_MATCH
  const details = String(item.details ?? '').replace(NO_SERVICE_RE, ' ')
  if (VEHICLE_IN_DETAILS_RE.test(details)) return NO_MATCH
  return { leisure: true, phrase: start[0].trim(), via: 'title-start' }
}

/**
 * True when the row reads as a free / at-leisure day with no arranged service.
 * See `matchLeisureDay` for the rules; `broad` adds the title-start rule.
 */
export function detectLeisureDay(item: LeisureCandidate, opts: { broad?: boolean } = {}): boolean {
  return matchLeisureDay(item, opts).leisure
}

/**
 * Resolved leisure flag for a stored row. `isLeisure` is nullable: `true`/`false`
 * are decisions (AI generation or an operator toggle) and are respected as-is;
 * `null` means the row predates the column, so fall back to text detection.
 */
export function resolveIsLeisure(
  item: LeisureCandidate & { isLeisure?: boolean | null },
): boolean {
  if (item.isLeisure === true)  return true
  if (item.isLeisure === false) return false
  return detectLeisureDay(item)
}

/**
 * True when a row means "nothing is arranged for the guest" — what the guest's
 * day plan must show as a free day rather than as a movement with a pick-up.
 *
 * Stricter than `resolveIsLeisure`: desks also tick Leisure on real services
 * that simply need no driver from us (a vendor-run tour, a hotel-arranged
 * airport drop — VN43244 10/11/14 Dec). Those still happen and keep their
 * time in the plan. A row only counts as a free day when it is leisure AND has
 * no service of its own: Own Arrangement, or no destination / a free-day title.
 */
export function isGuestFreeDay(
  item: LeisureCandidate & { isLeisure?: boolean | null },
): boolean {
  if (!resolveIsLeisure(item)) return false
  const type = String(item.serviceType ?? '').trim()
  if (type === 'OWN_ARRANGEMENT') return true
  if (NEVER_LEISURE_TYPES.has(type)) return false
  const toPoint = String(item.toPoint ?? '').trim()
  return !toPoint || LEISURE_TITLE_START_RE.test(toPoint)
}
