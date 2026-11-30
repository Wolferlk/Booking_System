/**
 * Temp WhatsApp (WhatsApp Web desk) — what the browser and the server share.
 * No server imports here: the page bundles this file.
 */
import type { GuestBrief } from '@/lib/wa-groups/shared'

export const TEMP_KINDS = ['daily', 'day7', 'day3', 'driver', 'flights', 'hotels', 'itinerary', 'feedback'] as const
export type TempKind = (typeof TEMP_KINDS)[number]
export type SendKind = TempKind | 'free'

export const isTempKind = (v: unknown): v is TempKind => typeof v === 'string' && (TEMP_KINDS as readonly string[]).includes(v)

/** Kinds that fall due on a calendar day, so they belong in the pending queue. */
export const QUEUE_KINDS: TempKind[] = ['daily', 'day7', 'day3', 'driver', 'feedback']

export const KIND_INFO: Record<TempKind, { label: string; short: string; when: string }> = {
  daily:     { label: 'Daily plan',         short: 'Daily',    when: 'Every trip day' },
  day7:      { label: 'Day-7 confirmation', short: 'Day-7',    when: '7 days before arrival · PDF' },
  day3:      { label: 'Day-3 vouchers',     short: 'Day-3',    when: '3 days before arrival · PDF' },
  driver:    { label: 'Driver details',     short: 'Driver',   when: 'The day before arrival' },
  flights:   { label: 'Flight details',     short: 'Flights',  when: 'Any time' },
  hotels:    { label: 'Accommodation',      short: 'Hotels',   when: 'Any time' },
  itinerary: { label: 'Itinerary',          short: 'Plan',     when: 'Any time' },
  feedback:  { label: 'Feedback request',   short: 'Feedback', when: 'Departure day' },
}

export const AUDIENCES = ['guest', 'driver', 'agent', 'staff'] as const
export type Audience = (typeof AUDIENCES)[number]
export const isAudience = (v: unknown): v is Audience => typeof v === 'string' && (AUDIENCES as readonly string[]).includes(v)
export const AUDIENCE_LABEL: Record<Audience, string> = {
  guest: 'Guest chat', driver: 'Driver chat', agent: 'Agent chat', staff: 'Staff chat',
}

export const COUNTRY_FILTERS = [
  { key: 'SRILANKA', label: 'Sri Lanka', flag: '🇱🇰' },
  { key: 'VIETNAM', label: 'Vietnam', flag: '🇻🇳' },
  { key: 'SGMY', label: 'SG / MY', flag: '🇸🇬' },
] as const
export type CountryFilter = (typeof COUNTRY_FILTERS)[number]['key']

export type ChannelFilter = 'B2B' | 'B2C'

/** Error code a route answers with until prisma/sql/apply-temp-whatsapp.sh has been run. */
export const TEMP_SETUP_NEEDED = 'temp-wa-setup-needed'

export type SessionStatus =
  | 'stopped' | 'connecting' | 'qr' | 'open' | 'qr_expired' | 'logged_out' | 'replaced' | 'banned' | 'error'

export interface PhoneSession {
  id: string
  label: string
  country: string | null
  createdBy: string | null
  createdAt: string
  status: SessionStatus
  me: { jid: string | null; phone: string | null; name: string | null } | null
  lastError: string | null
  /** Only for admins, who are the ones allowed to link a phone. */
  qrDataUrl: string | null
  sentToday: number
  hardDailyCap: number
  chats: number
  groups: number
}

export interface DeskState {
  /** WA_WEB_BRIDGE_SECRET is set on this server. */
  configured: boolean
  /** The bridge process answered. */
  online: boolean
  /** The two temp_wa_* tables exist. */
  tablesReady: boolean
  enabled: boolean
  canAdmin: boolean
  dailyCap: number
  quietHours: boolean
  sessions: PhoneSession[]
  problem: string | null
}

export interface ChatLinkLite {
  id: string
  bookingRef: string
  shownRef: string
  leadName: string | null
  audience: Audience
}

export interface ChatSummary {
  jid: string
  name: string
  isGroup: boolean
  phone: string | null
  participants: number | null
  unread: number
  archived: boolean
  ts: number
  last: { fromMe: boolean; text: string; ts: number; status: number | null } | null
  links: ChatLinkLite[]
}

export interface ChatMessage {
  id: string
  fromMe: boolean
  ts: number
  text: string
  media: string | null
  fileName: string | null
  pollName: string | null
  senderPhone: string | null
  senderName: string | null
  /** WhatsApp ack: 1 pending, 2 sent, 3 delivered, 4 read, 5 played. */
  status: number | null
}

export interface ChatParticipant { jid: string; phone: string | null; admin: string | null }

export interface MatchSuggestion {
  bookingRef: string
  shownRef: string
  leadName: string | null
  country: string | null
  arrival: string
  departure: string
  score: number
  reasons: string[]
  audience: Audience
}

export interface ChatDetail {
  jid: string
  isGroup: boolean
  name: string
  phone: string | null
  desc: string | null
  participants: ChatParticipant[]
  links: ChatLinkLite[]
  suggestions: MatchSuggestion[]
}

export type ItemStatus = 'pending' | 'sent_temp' | 'sent_api' | 'failed_temp'

export interface QueueItem {
  key: string
  bookingRef: string
  shownRef: string
  leadName: string | null
  agent: string | null
  channel: ChannelFilter
  country: string | null
  kind: TempKind
  date: string
  arrival: string
  departure: string
  /** Trip day number for the daily plan (1 = arrival day). */
  dayNo: number | null
  status: ItemStatus
  statusAt: string | null
  statusBy: string | null
  links: (ChatLinkLite & { sessionId: string; chatJid: string; chatName: string | null })[]
  guestPhone: string | null
}

export interface QueueResponse {
  items: QueueItem[]
  counts: { total: number; pending: number; sentTemp: number; sentApi: number; noChat: number }
  from: string
  to: string
  truncated: boolean
}

export interface PackItem {
  kind: TempKind
  date: string | null
  status: ItemStatus
  statusAt: string | null
  statusBy: string | null
  /** Why it cannot go yet, e.g. no driver assigned. Filled on preview. */
  note: string | null
}

export interface SendRow {
  id: string
  kind: string
  targetDate: string | null
  chatName: string | null
  audience: string | null
  status: string
  detail: string | null
  sentByName: string | null
  createdAt: string
}

export interface BookingPack {
  bookingRef: string
  shownRef: string
  leadName: string | null
  agent: string | null
  channel: ChannelFilter
  country: string | null
  arrival: string
  departure: string
  pax: string
  status: string
  live: boolean
  /** The guest's own calendar day. */
  localToday: string
  items: PackItem[]
  history: SendRow[]
  /** Chats on any phone this booking is linked to. */
  links: (ChatLinkLite & { sessionId: string; chatJid: string; chatName: string | null })[]
  /** Flights, hotels, drivers and the day's plan, for the panel. Never a price. */
  brief: GuestBrief | null
}

export interface PreviewResult {
  text: string | null
  attachment: string | null
  /** Ticket/voucher files the Cloud API daily plan would add; not sent from here. */
  extraFiles: number
  empty: string | null
}

export interface SendRequest {
  sessionId: string
  chatJid: string
  chatName?: string | null
  ref?: string | null
  kind: SendKind
  date?: string | null
  text: string
  attach?: boolean
  audience?: Audience
  confirm?: { duplicate?: boolean; quiet?: boolean }
}

export type SendResult =
  | { ok: true; id: string; waMessageId: string | null }
  | { ok: false; needsConfirm: 'duplicate' | 'quiet'; message: string }

/** WhatsApp ack → tick label. */
export function ackLabel(status: number | null | undefined): 'pending' | 'sent' | 'delivered' | 'read' | null {
  if (!status) return null
  if (status >= 4) return 'read'
  if (status === 3) return 'delivered'
  if (status === 2) return 'sent'
  return 'pending'
}
