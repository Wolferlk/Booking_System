/**
 * DoubleTick booking groups — what the browser and the server both need.
 * No server imports here: the desk page bundles this file.
 *
 * The idea: a booking can have one DoubleTick WhatsApp group. Every automatic
 * message the guest gets one-to-one (pre-tour, on-tour, post-tour) is copied
 * into that group in parallel, so the whole travelling party sees it.
 */

export const STAGES = ['pre', 'on', 'post', 'chat'] as const
export type Stage = (typeof STAGES)[number]
export type Streams = Record<Stage, boolean>

export const DEFAULT_STREAMS: Streams = { pre: true, on: true, post: true, chat: false }

export const STAGE_META: Record<Stage | 'desk', { label: string; short: string; blurb: string; tone: string; dot: string }> = {
  pre:  { label: 'Pre-tour',   short: 'PRE',  blurb: 'Welcome, portal link, QC docs, Day-3 agenda, reconfirmation', tone: 'bg-sky-500/15 text-sky-300 ring-sky-400/30',       dot: 'bg-sky-400' },
  on:   { label: 'On-tour',    short: 'ON',   blurb: 'Daily trip plan, tickets, trip details',                      tone: 'bg-emerald-500/15 text-emerald-300 ring-emerald-400/30', dot: 'bg-emerald-400' },
  post: { label: 'Post-tour',  short: 'POST', blurb: 'Feedback invite and anything after departure',                tone: 'bg-violet-500/15 text-violet-300 ring-violet-400/30',  dot: 'bg-violet-400' },
  chat: { label: 'Chat replies', short: 'CHAT', blurb: "Staff and AI-agent replies in the guest's private chat",   tone: 'bg-amber-500/15 text-amber-300 ring-amber-400/30',    dot: 'bg-amber-400' },
  desk: { label: 'Desk',       short: 'DESK', blurb: 'Sent from this page',                                          tone: 'bg-slate-500/20 text-slate-200 ring-slate-400/30',    dot: 'bg-slate-300' },
}

/**
 * Every guest message the OPS sends by itself, recognised by the tag the sender
 * writes into whatsapp_messages.senderName. `stage: 'date'` means the stage is
 * read from the message date against the trip dates. Anything not listed here
 * (driver, agent digest, complaint alerts, movement sheets, tests…) is never
 * copied into a group.
 */
export const MIRROR_KINDS = [
  { kind: 'welcome',   prefix: '[PORTAL-WELCOME]',          label: 'Portal welcome',        emoji: '👋', stage: 'pre' },
  { kind: 'portal',    prefix: '[PORTAL-REMINDER]',         label: 'Trip portal reminder',  emoji: '🔗', stage: 'pre' },
  { kind: 'docs',      prefix: '[BOOKING-DOCS]',            label: 'Booking documents',     emoji: '📄', stage: 'pre' },
  { kind: 'qc',        prefix: 'QC1 Auto-Send',             label: 'QC1 confirmation',      emoji: '✅', stage: 'pre' },
  { kind: 'qc',        prefix: 'QC2 Auto-Send',             label: 'QC2 confirmation',      emoji: '✅', stage: 'pre' },
  { kind: 'qc',        prefix: 'QC Auto-Send',              label: 'QC confirmation',       emoji: '✅', stage: 'pre' },
  { kind: 'agenda',    prefix: '[AGENDA-D3]',               label: 'Final agenda (D-3)',    emoji: '🗓', stage: 'pre' },
  { kind: 'reconfirm', prefix: '[RECONFIRM]',               label: 'Reconfirmation',        emoji: '📞', stage: 'pre' },
  { kind: 'callask',   prefix: '[CALL-APPROVAL-REMINDER]',  label: 'Call approval request', emoji: '☎️', stage: 'pre' },
  { kind: 'missing',   prefix: '[MISSING-DETAILS]',         label: 'Missing details ask',   emoji: '📝', stage: 'pre' },
  { kind: 'daily',     prefix: '[DAILY-BRIEFING]',          label: 'Daily trip plan',       emoji: '☀️', stage: 'on' },
  { kind: 'tickets',   prefix: '[TICKETS-SENT]',            label: 'Tickets',               emoji: '🎟', stage: 'date' },
  { kind: 'flights',   prefix: '[TRIP-FLIGHTS]',            label: 'Flight details',        emoji: '✈️', stage: 'date' },
  { kind: 'hotels',    prefix: '[TRIP-HOTELS]',             label: 'Accommodation',         emoji: '🏨', stage: 'date' },
  { kind: 'itinerary', prefix: '[TRIP-ITINERARY]',          label: 'Itinerary',             emoji: '🗺', stage: 'date' },
  { kind: 'driver',    prefix: '[TRIP-DRIVER]',             label: 'Driver details',        emoji: '🚗', stage: 'date' },
  { kind: 'feedback',  prefix: '[FEEDBACK-REQUEST]',        label: 'Feedback invite',       emoji: '⭐', stage: 'post' },
] as const

export type MirrorKind = (typeof MIRROR_KINDS)[number]['kind'] | 'chat' | 'desk' | 'invite'

export const KIND_LABEL: Record<string, { label: string; emoji: string }> = {
  ...Object.fromEntries(MIRROR_KINDS.map(k => [k.kind, { label: k.label, emoji: k.emoji }])),
  chat:   { label: 'Chat reply', emoji: '💬' },
  desk:   { label: 'Desk message', emoji: '✍️' },
  invite: { label: 'Group invite', emoji: '📨' },
}

/** The tag a desk invite carries in whatsapp_messages; never copied back into a group. */
export const INVITE_TAG = '[DT-GROUP-INVITE]'

/** Answer to any call before apply-doubletick-groups.sh has been run. */
export const DT_SETUP_NEEDED = 'doubletick-setup-needed'
/** Answer when DOUBLETICK_API_KEY is missing on the server. */
export const DT_NOT_CONFIGURED = 'doubletick-not-configured'

export function parseStreams(raw: string | null | undefined): Streams {
  try {
    const v = JSON.parse(raw ?? '') as Partial<Streams>
    return { pre: v.pre !== false, on: v.on !== false, post: v.post !== false, chat: v.chat === true }
  } catch {
    return { ...DEFAULT_STREAMS }
  }
}

export type GroupStatus = 'PENDING' | 'SUCCESS' | 'FAILED'

export interface DeskState {
  configured: boolean
  tablesReady: boolean
  enabled: boolean
  wabaNumber: string | null
  channels: { wabaNumber: string; displayName: string | null; status: string | null }[]
  channelError: string | null
  canAdmin: boolean
  stats: { groups: number; live: number; sentToday: number; failedToday: number }
  engine: { lastRunAt: string | null; lastResult: string | null }
}

export interface GroupRow {
  id: string
  bookingRef: string
  shownRef: string
  leadName: string | null
  country: string | null
  arrival: string | null
  departure: string | null
  tripStage: 'upcoming' | 'in-trip' | 'finished' | null
  subject: string
  status: GroupStatus | string
  participants: number
  paused: boolean
  streams: Streams
  lastSentAt: string | null
  sent: number
  failed: number
}

export interface TimelineEntry {
  id: string
  side: 'ops' | 'member'
  stage: Stage | 'desk' | null
  kind: string | null
  body: string | null
  mediaUrl: string | null
  mediaType: string | null
  status: string
  detail: string | null
  senderName: string | null
  pinned: boolean
  trigger: string | null
  at: string
}

export interface Participant { name: string | null; phone: string; joinedAt: string | null; leftAt: string | null }

export interface GroupDetail extends GroupRow {
  groupId: string
  wabaNumber: string
  inviteLink: string | null
  pinDaily: boolean
  mirrorFrom: string
  origin: string
  createdByName: string | null
  lastError: string | null
  createdAt: string
  coverage: Record<Stage | 'desk', number>
  timeline: TimelineEntry[]
  timelineError: string | null
  participantList: Participant[] | null
  participantError: string | null
  targets: { who: 'guest' | 'agent'; phone: string }[]
}

export interface Candidate {
  bookingRef: string
  isNumber: string | null
  leadName: string | null
  status: string
  country: string | null
  arrival: string
  departure: string
  hasGroup: boolean
}

export interface RemoteGroup { groupId: string; subject: string; status: string; participants: number; linkedTo: string | null }

export interface CatchUpItem { sourceId: string; stage: Stage; kind: string; at: string; preview: string; hasMedia: boolean }

export interface AiSummary { generatedAt: string | null; topics: { title: string; description: string }[]; messages: number }

export type QuickKind = 'daily' | 'flights' | 'hotels' | 'itinerary' | 'driver'
export const QUICK_KINDS: { kind: QuickKind; label: string; emoji: string }[] = [
  { kind: 'daily', label: "Day's plan", emoji: '☀️' },
  { kind: 'flights', label: 'Flights', emoji: '✈️' },
  { kind: 'hotels', label: 'Hotels', emoji: '🏨' },
  { kind: 'itinerary', label: 'Itinerary', emoji: '🗺' },
  { kind: 'driver', label: 'Driver', emoji: '🚗' },
]
