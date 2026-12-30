/**
 * Amended-after-agenda-confirm feed — shared types (browser + server, no Prisma).
 * Server: lib/agenda-amendment-alert.ts (listOpenAmendmentFeed) and
 * GET /api/agenda-amendments. Browser: components/agenda/amendment-notices.tsx.
 */

export interface AmendFeedEntry {
  ref: string
  confirmedBy: string | null
  confirmedAt: string | null
  /** Open = not closed yet; fresh = open and nobody acknowledged it. */
  open: number
  fresh: number
  latest: {
    id: string
    source: string
    summary: string
    at: string
    lastAt: string
    by: string | null
    changes: { field: string; from: string | null; to: string | null }[]
  }
  ackedBy: string | null
  ackedAt: string | null
}

export interface AmendFeedItem extends AmendFeedEntry {
  bookingRef: string
  isNumber: string | null
  guest: string | null
  agent: string | null
  country: string | null
  status: string
  arrival: string
  departure: string
  /** Days to arrival (Colombo date); negative = on tour. */
  dMinus: number
  /** An Apple System update was found and is waiting for a person. */
  asPending: boolean
  /** On the Test Bookings register — only sent when tests were asked for. */
  isTest?: boolean
}

export interface AmendFeedPayload {
  items: AmendFeedItem[]
  /** Test bookings with an open amendment (in this user's countries), shown or not. */
  testCount?: number
  canAck: boolean
}
