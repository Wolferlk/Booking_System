/**
 * The lead guest's name on an Apple System amendment.
 *
 * Apple sends only the lead guest, so a sync never replaces the passenger list.
 * But when the name is changed there (IS49378, 30 Dec 2026: "Apple Holidays" →
 * "Mr Piyush Pendke") the lead passenger has to follow it — that one name, and
 * nothing else on the row or the list.
 *
 * Same rule as the guest email: a name that came from Apple follows Apple; one
 * typed in OPS, or whose origin cannot be shown, is only proposed (`ask`) and a
 * person decides. PURE — no database, see scripts/check-as-lead-guest.ts.
 */

export interface LeadGuestInput {
  passengers: { id: string; name: string; isLead: boolean; passport: string | null }[]
  /** The lead guest the import would write now (AI Quotation's, else Apple's). */
  incoming: string | null | undefined
  /** Apple's own name on this quotation, when AI Quotation's replaced it. */
  appleName?: string | null
  /** The name the last import / sync put on the booking. Null on older bookings. */
  lastSynced: string | null | undefined
  /** No record of the passengers being touched since the import. Only used without `lastSynced`. */
  untouchedSinceImport: boolean
}

export interface LeadGuestChange {
  passengerId: string
  from: string
  to: string
  /** Why a person has to decide; null = safe to apply unattended. */
  ask: string | null
}

const TITLE = /^(?:mr|mrs|ms|miss|mstr|master|dr|prof) /

/** Case, spacing and punctuation do not make a different name. */
function key(name: string | null | undefined): string {
  return String(name ?? '').toLowerCase().replace(/[\s.,;:\-_/\\'"()]+/g, ' ').trim()
}
/** The person, whatever title they were filed with. */
const personKey = (name: string | null | undefined) => key(name).replace(TITLE, '')

/** Does the booking's lead already carry this name? */
export function leadIsAlready(passengers: { name: string; isLead: boolean }[], name: string | null): boolean {
  return !!key(name) && passengers.some((p) => (p.isLead || passengers.length === 1) && key(p.name) === key(name))
}

export function leadGuestChange(input: LeadGuestInput): LeadGuestChange | null {
  const { passengers, lastSynced } = input
  const to = String(input.incoming ?? '').replace(/\s+/g, ' ').trim().slice(0, 190)
  if (!key(to)) return null
  // What the AI Quotation system sends when it has no guest — never a name.
  if (personKey(to) === 'aahaas enquiry') return null

  const leads = passengers.filter((p) => p.isLead)
  const lead = leads.length === 1 ? leads[0] : leads.length === 0 && passengers.length === 1 ? passengers[0] : null
  if (!lead || key(lead.name) === key(to)) return null

  const stored = personKey(lead.name)
  const target = personKey(to)
  const fromApple = !stored
    || stored === target
    || stored === personKey(input.appleName)
    || (lastSynced ? stored === personKey(lastSynced) : input.untouchedSinceImport)

  const ask = !fromApple
    ? `Lead guest in OPS (${lead.name}) was not taken from Apple System, which now has ${to}`
    : passengers.some((p) => p.id !== lead.id && personKey(p.name) === target)
      ? `Apple System's lead guest is now ${to}, who is already on the passenger list`
      : lead.passport && stored !== target
        ? `Lead guest changes from ${lead.name} to ${to}, but the passport on file belongs to ${lead.name}`
        : null
  return { passengerId: lead.id, from: lead.name, to, ask }
}
