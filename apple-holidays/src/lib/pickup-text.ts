/**
 * The pickup sentence inside a movement's details agrees with its meeting time.
 *
 * The AI writes "Pickup from hotel lobby at 03:20 (3 hrs before departure)" into
 * airport drop-offs. The meeting time is then set from Settings → Airport Pickup
 * Timings (4 hours for an international flight), or changed later by the desk or
 * a flight update, while the sentence kept its own number. The guest read two
 * pickup times (QA 31 Dec 2026, 17197: 02:20 and 03:20; 190 of 501 upcoming
 * airport drop-offs differed, some by hours).
 *
 * The meeting time is the one that counts. Only a sentence of exactly this shape
 * is touched: "pickup … at <time> (… before departure …)".
 *
 * Pure: no database, no network.
 */
import { parse12h, to12h } from './clock-time'

const PICKUP_RE =
  /(\bpick[\s-]?up\b[^.\n]{0,80}?\bat\s+)(\d{1,2}[:.]\d{2}(?:\s*[ap]\.?m\b\.?)?)(\s*\([^()\n]*\bbefore\s+(?:the\s+)?departure\b[^()\n]*\))/gi

export interface PickupTextRow {
  serviceType?: string | null
  meetingTime?: string | null
  details?: string | null
}

/**
 * `buffer` = the time before departure the meeting time was worked out from
 * ("4 hours"). Without it the bracket is left out when the time changes: the
 * old "3 hrs" would be wrong next to the new time.
 */
export function alignPickupText(row: PickupTextRow, buffer?: string | null): string | null {
  const details = row.details ?? null
  if (!details) return details
  // A shared transfer prints its pickup window, not one meeting time.
  if (row.serviceType === 'SIC_TRANSFER') return details
  const meet = parse12h(row.meetingTime)
  if (!meet) return details

  return details.replace(PICKUP_RE, (whole, lead: string, time: string) => {
    if (parse12h(time) === meet) return whole
    const shown = /[ap]\.?m/i.test(time) ? to12h(meet) : meet
    return `${lead}${shown}${buffer ? ` (${buffer} before departure)` : ''}`
  })
}
