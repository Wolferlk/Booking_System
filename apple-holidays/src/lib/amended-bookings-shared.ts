/** "Amended" filter on All Bookings — choices and labels (browser + server, no Prisma). */

export type AmendedKind = 'apple' | 'waiting' | 'aahaas' | 'agenda'
export type AmendedFilter = 'all' | AmendedKind

export interface AmendedReason {
  kind: AmendedKind
  at: string | null
  /** What changed, in a few words. */
  what: string
}

export const AMENDED_LABELS: Record<AmendedFilter, string> = {
  all: 'Amended · All',
  apple: 'Amended · Apple System',
  waiting: 'Amended · Waiting to apply',
  aahaas: 'Amended · Aahaas order',
  agenda: 'Amended · After agenda confirm',
}

/** The row badge's words for each kind. */
export const AMENDED_KIND_LABELS: Record<AmendedKind, string> = {
  apple: 'Apple System',
  waiting: 'Apple System, not applied yet',
  aahaas: 'Aahaas order',
  agenda: 'after agenda confirm',
}

export const isAmendedFilter = (v: string | null | undefined): v is AmendedFilter => !!v && v in AMENDED_LABELS
export const isAmendedKind = (v: AmendedFilter): v is AmendedKind => v !== 'all'
