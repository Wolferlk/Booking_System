/**
 * AI Messages — every WhatsApp message the system and the desk sent.
 *
 * Pure (no Prisma): shared by GET /api/ai-messages and the page. It reads the
 * sender tag every sender writes into `whatsapp_messages.senderName`
 * (`[DAILY-BRIEFING] Guest`, `[DRIVER] Name`, `QC1 Auto-Send`, a staff name …)
 * and turns it into a category the desk recognises.
 */

export type Audience = 'guest' | 'driver' | 'agent' | 'staff' | 'group'

export type CategoryKey =
  | 'daily_plan' | 'daily_plan_test' | 'feedback' | 'portal' | 'tickets' | 'booking_docs' | 'agenda_release'
  | 'trip_details' | 'call_approval' | 'qc' | 'movement'
  | 'driver_assign' | 'driver_cancel' | 'driver_board' | 'driver_docs' | 'driver_advance'
  | 'agent_digest' | 'group_chat' | 'desk' | 'complaint_alert' | 'other'

export interface CategoryMeta {
  label: string
  emoji: string
  /** Chip colours (light theme). */
  chip: string
  /** Solid bar colour. */
  solid: string
  audience: Audience
  /** Sent by an automation, not typed by a person. */
  auto: boolean
  hint: string
}

export const CATEGORY_META: Record<CategoryKey, CategoryMeta> = {
  daily_plan:      { label: 'Daily plan',          emoji: '🗓️', chip: 'bg-emerald-50 text-emerald-700 border-emerald-200', solid: 'bg-emerald-500', audience: 'guest',  auto: true,  hint: "Tomorrow's / today's plan sent to the guest" },
  daily_plan_test: { label: 'Daily plan (test)',   emoji: '🧪', chip: 'bg-slate-100 text-slate-600 border-slate-300',       solid: 'bg-slate-400',   audience: 'staff',  auto: true,  hint: 'Test copy of a daily plan sent to a staff number' },
  feedback:        { label: 'Feedback invite',     emoji: '⭐', chip: 'bg-amber-50 text-amber-700 border-amber-200',         solid: 'bg-amber-400',   audience: 'guest',  auto: true,  hint: 'Departure-day feedback form link' },
  portal:          { label: 'Trip portal',         emoji: '🌐', chip: 'bg-sky-50 text-sky-700 border-sky-200',               solid: 'bg-sky-500',     audience: 'guest',  auto: true,  hint: 'Client portal welcome / reminder' },
  tickets:         { label: 'Tickets & vouchers',  emoji: '🎟️', chip: 'bg-fuchsia-50 text-fuchsia-700 border-fuchsia-200',   solid: 'bg-fuchsia-500', audience: 'guest',  auto: true,  hint: 'Tickets / vouchers sent to the guest' },
  agenda_release:  { label: 'Confirmed agenda',    emoji: '🛡️', chip: 'bg-emerald-50 text-emerald-800 border-emerald-300',   solid: 'bg-emerald-600', audience: 'guest',  auto: true,  hint: 'The TE-confirmed agenda PDF, sent automatically from D-3 (never before TE confirms)' },
  booking_docs:    { label: 'Booking documents',   emoji: '📄', chip: 'bg-blue-50 text-blue-700 border-blue-200',            solid: 'bg-blue-500',    audience: 'guest',  auto: true,  hint: 'Tour confirmation / full tour details PDF' },
  trip_details:    { label: 'Trip details',        emoji: '🧳', chip: 'bg-cyan-50 text-cyan-700 border-cyan-200',            solid: 'bg-cyan-500',    audience: 'guest',  auto: true,  hint: 'Flights / hotels / itinerary / driver details' },
  call_approval:   { label: 'AI call approval',    emoji: '📞', chip: 'bg-violet-50 text-violet-700 border-violet-200',      solid: 'bg-violet-500',  audience: 'guest',  auto: true,  hint: 'Asks the guest to allow WhatsApp calls from the AI bot' },
  qc:              { label: 'QC confirmation',     emoji: '✅', chip: 'bg-teal-50 text-teal-700 border-teal-200',            solid: 'bg-teal-500',    audience: 'guest',  auto: true,  hint: 'QC1 / QC2 automatic confirmation' },
  movement:        { label: 'Movement brief',      emoji: '🚐', chip: 'bg-lime-50 text-lime-700 border-lime-200',            solid: 'bg-lime-500',    audience: 'driver', auto: true,  hint: 'One movement (pickup / transfer) sent from the MC Report' },
  driver_assign:   { label: 'Driver assignment',   emoji: '🚗', chip: 'bg-orange-50 text-orange-700 border-orange-200',      solid: 'bg-orange-500',  audience: 'driver', auto: true,  hint: 'Driver told about a new trip' },
  driver_cancel:   { label: 'Driver cancellation', emoji: '🚫', chip: 'bg-rose-50 text-rose-700 border-rose-200',            solid: 'bg-rose-500',    audience: 'driver', auto: true,  hint: 'Driver told a trip was cancelled' },
  driver_board:    { label: 'Driver open trips',   emoji: '📋', chip: 'bg-yellow-50 text-yellow-800 border-yellow-200',      solid: 'bg-yellow-500',  audience: 'driver', auto: true,  hint: 'Driver-Auto open-trip board' },
  driver_docs:     { label: 'Driver documents',    emoji: '📎', chip: 'bg-stone-100 text-stone-700 border-stone-300',        solid: 'bg-stone-500',   audience: 'driver', auto: true,  hint: 'SL settlement / driver documents' },
  driver_advance:  { label: 'Driver advance sheet', emoji: '💵', chip: 'bg-green-50 text-green-700 border-green-200',        solid: 'bg-green-600',   audience: 'driver', auto: true,  hint: 'Driver advance sheet (Drive Log)' },
  agent_digest:    { label: 'Agent digest',        emoji: '📨', chip: 'bg-indigo-50 text-indigo-700 border-indigo-200',      solid: 'bg-indigo-500',  audience: 'agent',  auto: true,  hint: 'Agent daily digest / ticket pack' },
  group_chat:      { label: 'Group chat',          emoji: '👥', chip: 'bg-pink-50 text-pink-700 border-pink-200',            solid: 'bg-pink-500',    audience: 'group',  auto: false, hint: 'Message relayed into a booking WhatsApp group' },
  desk:            { label: 'Desk reply',          emoji: '💬', chip: 'bg-slate-50 text-slate-700 border-slate-300',         solid: 'bg-slate-500',   audience: 'guest',  auto: false, hint: 'Typed by a staff member in the WhatsApp inbox / booking page' },
  complaint_alert: { label: 'Complaint alert',     emoji: '🚨', chip: 'bg-red-50 text-red-700 border-red-200',               solid: 'bg-red-500',     audience: 'staff',  auto: true,  hint: 'New-complaint alert / morning digest sent to the owning team' },
  other:           { label: 'Other automation',    emoji: '⚙️', chip: 'bg-zinc-50 text-zinc-600 border-zinc-300',            solid: 'bg-zinc-400',    audience: 'guest',  auto: true,  hint: 'Another automatic send' },
}

export const CATEGORY_ORDER: CategoryKey[] = [
  'daily_plan', 'feedback', 'portal', 'tickets', 'agenda_release', 'booking_docs', 'trip_details', 'call_approval', 'qc',
  'movement', 'driver_assign', 'driver_cancel', 'driver_board', 'driver_docs', 'driver_advance',
  'agent_digest', 'group_chat', 'desk', 'daily_plan_test', 'complaint_alert', 'other',
]

export const AUDIENCE_META: Record<Audience, { label: string; emoji: string }> = {
  guest:  { label: 'Guests',  emoji: '🧑‍🤝‍🧑' },
  driver: { label: 'Drivers', emoji: '🚗' },
  agent:  { label: 'Agents',  emoji: '🏢' },
  staff:  { label: 'Staff',   emoji: '🧑‍💼' },
  group:  { label: 'Groups',  emoji: '👥' },
}

const TAG_TO_CATEGORY: Record<string, CategoryKey> = {
  'DAILY-BRIEFING': 'daily_plan',
  'DAILY-BRIEFING-TEST': 'daily_plan_test',
  'FEEDBACK-REQUEST': 'feedback',
  'PORTAL-WELCOME': 'portal',
  'PORTAL-REMINDER': 'portal',
  'TICKETS-SENT': 'tickets',
  'BOOKING-DOCS': 'booking_docs',
  'AGENDA-D3': 'agenda_release',
  'TRIP-FLIGHTS': 'trip_details',
  'TRIP-HOTELS': 'trip_details',
  'TRIP-ITINERARY': 'trip_details',
  'TRIP-DRIVER': 'trip_details',
  'CALL-APPROVAL-REMINDER': 'call_approval',
  'MOVEMENT': 'movement',
  'DRIVER': 'driver_assign',
  'DRIVER-CANCEL': 'driver_cancel',
  'DRIVER-BOARD': 'driver_board',
  'DRIVER-DOCS': 'driver_docs',
  'DRIVER-LOG': 'driver_advance',
  'DRIVER-LOG-AUTO': 'driver_advance',
  'AGENT-DIGEST': 'agent_digest',
  'AGENT-TICKETS': 'agent_digest',
  'GROUP-CHAT': 'group_chat',
  'GROUP-INVITE': 'group_chat',
  'COMPLAINT-ALERT': 'complaint_alert',
}

export interface ParsedSender {
  category: CategoryKey
  /** The raw tag (DAILY-BRIEFING, QC1 …); null for a desk reply. */
  tag: string | null
  audience: Audience
  /** Recipient name carried by the tag (guest / driver / agent), when present. */
  recipient: string | null
  /** Staff member who typed it (desk replies / group chat). */
  staff: string | null
}

const looksLikePhone = (s: string) => /^\+?\d[\d\s-]+$/.test(s)

/** What kind of message a row is, from its sender tag. */
export function parseSender(senderName: string | null | undefined): ParsedSender {
  const s = (senderName ?? '').trim()
  if (!s) return { category: 'other', tag: null, audience: 'guest', recipient: null, staff: null }

  const qc = /^(QC\d?)\s+Auto-Send\b/i.exec(s)
  if (qc) return { category: 'qc', tag: qc[1].toUpperCase(), audience: 'guest', recipient: null, staff: null }

  // `[MOVEMENT:<itemId>] Driver · Name` — or `Guest · Name`.
  const mv = /^\[MOVEMENT:[^\]]*\]\s*(.*)$/.exec(s)
  if (mv) {
    const [role, ...rest] = mv[1].split(' · ')
    const isDriver = /^driver$/i.test(role.trim())
    const name = rest.join(' · ').trim() || null
    return { category: 'movement', tag: 'MOVEMENT', audience: isDriver ? 'driver' : /^guest/i.test(role.trim()) ? 'guest' : 'staff', recipient: name, staff: null }
  }

  // `[GROUP-CHAT:<groupId>] Staff name`
  const gc = /^\[GROUP-CHAT(?::[^\]]*)?\]\s*(.*)$/.exec(s)
  if (gc) return { category: 'group_chat', tag: 'GROUP-CHAT', audience: 'group', recipient: null, staff: gc[1].trim() || null }

  const m = /^\[([A-Z0-9-]+)(?::[^\]]*)?\]\s*(.*)$/.exec(s)
  if (!m) return { category: 'desk', tag: null, audience: 'guest', recipient: null, staff: s }

  const tag = m[1]
  let rest = m[2].trim()
  const isCopy = /^Copy\b/.test(rest)
  if (isCopy) rest = rest.replace(/^Copy\s*/, '')
  const name = rest.split(' · ')[0].trim() || null
  const recipient = name && !looksLikePhone(name) ? name : null

  const category = TAG_TO_CATEGORY[tag] ?? (tag.startsWith('DRIVER') ? 'driver_assign' : 'other')
  const audience: Audience = isCopy ? 'staff' : CATEGORY_META[category].audience
  return { category, tag, audience, recipient, staff: null }
}

// ── Status ────────────────────────────────────────────────────────────────────

export type MsgStatus = 'read' | 'delivered' | 'sent' | 'scheduled' | 'held' | 'failed' | 'retried'

export const STATUS_ORDER: MsgStatus[] = ['read', 'delivered', 'sent', 'scheduled', 'held', 'failed', 'retried']

/** Our stored status → the step the desk cares about. */
export function normaliseStatus(raw: string | null | undefined): MsgStatus {
  const s = (raw ?? '').toLowerCase()
  if (s === 'read') return 'read'
  if (s === 'delivered') return 'delivered'
  if (s === 'failed') return 'failed'
  if (s === 'retried') return 'retried'
  if (s === 'held') return 'held'
  if (s === 'pending') return 'scheduled'
  return 'sent' // sent / accepted / anything Meta has taken
}

// ── Template ──────────────────────────────────────────────────────────────────

export interface TemplateInfo {
  /** Meta template name, or null for a free-form message. */
  name: string | null
  mode: 'template' | 'free'
  /**
   * `logged`: the row itself says which template went out.
   * `inferred`: worked out from the sender + whether the guest's 24-hour
   * window was open at send time (rows do not store the template name).
   */
  source: 'logged' | 'inferred'
}

// ── Wire types ────────────────────────────────────────────────────────────────

export interface SentMessage {
  id: string
  at: string
  phone: string
  /** Real booking ref, or null for agent / driver-board / unknown chats. */
  bookingRef: string | null
  /** What the row was filed under when it is not a booking (AGENT-DIGEST …). */
  fileLabel: string | null
  customerName: string | null
  /** WhatsApp profile name of the person in that chat (from their replies). */
  chatName: string | null
  country: string | null
  agent: string | null
  category: CategoryKey
  tag: string | null
  audience: Audience
  recipient: string | null
  /** Staff member who typed it; null for automations. */
  staff: string | null
  status: MsgStatus
  rawStatus: string
  failure: { code: number | null; reason: string; retryable: boolean } | null
  template: TemplateInfo
  /** Was the 24h customer-service window open when this was sent. */
  windowOpen: boolean
  preview: string
  hasMedia: boolean
  mediaType: string | null
  receipts: { sent: string | null; delivered: string | null; read: string | null; failed: string | null } | null
  /** First reply from this chat after the send (within 24h). */
  repliedAt: string | null
  isTest: boolean
  waMessageId: string | null
}

export interface MessagesWindow { from: string; to: string; today: string; yesterday: string; tz: string }

export interface MessagesBoard {
  window: MessagesWindow
  messages: SentMessage[]
  /** More rows matched than the board loads — narrow the range. */
  truncated: boolean
  /** Receipt times were loaded for the list (skipped on very large windows). */
  receiptsLoaded: boolean
}

export interface MessageDetail {
  id: string
  body: string
  mediaUrl: string | null
  mediaType: string | null
  mediaMimeType: string | null
  /** A few messages either side in the same chat, oldest first. */
  context: { id: string; at: string; direction: string; preview: string; senderName: string | null; status: string; self: boolean }[]
}

/** The WhatsApp inbox link that opens this chat and jumps to the message. */
export function chatHref(m: Pick<SentMessage, 'phone' | 'id'>): string {
  return `/dashboard/whatsapp?phone=${encodeURIComponent(m.phone.replace(/\D/g, ''))}&msg=${encodeURIComponent(m.id)}`
}
