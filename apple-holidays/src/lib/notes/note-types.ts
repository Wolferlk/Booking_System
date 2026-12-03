/**
 * Staff Notes — shared shapes and presets. Client-safe (no server imports):
 * the header button, the board page and the API all read from here.
 */

export type NoteColor = 'amber' | 'rose' | 'sky' | 'mint' | 'violet' | 'slate'
export type NotePriority = 'NORMAL' | 'IMPORTANT' | 'URGENT'
export type NoteBox = 'inbox' | 'sent'

export const NOTE_COLORS: NoteColor[] = ['amber', 'rose', 'sky', 'mint', 'violet', 'slate']
export const NOTE_PRIORITIES: NotePriority[] = ['NORMAL', 'IMPORTANT', 'URGENT']
export const NOTE_REACTIONS = ['👍', '✅', '🙏', '👀', '🔥', '❤️'] as const

export const NOTE_BODY_MAX = 2000
export const NOTE_TITLE_MAX = 160
export const NOTE_MAX_RECIPIENTS = 60
export const DEFAULT_EXPIRY_MS = 2 * 24 * 60 * 60 * 1000

export interface NoteRecipientView {
  userId: string
  userName: string
  readAt: string | null
  doneAt: string | null
  reaction: string | null
  remindAt: string | null
  reminderFiredAt: string | null
  reminderSetByName: string | null
}

export interface NoteView {
  id: string
  title: string | null
  body: string
  color: NoteColor
  priority: NotePriority
  bookingRef: string | null
  authorId: string
  authorName: string
  createdAt: string
  updatedAt: string
  expiresAt: string | null
  expired: boolean
  isAuthor: boolean
  /** The viewer's own recipient row, when the note was sent to them. */
  me: (NoteRecipientView & { pinnedAt: string | null }) | null
  recipients: NoteRecipientView[]
}

export interface NotesSummary {
  ready: boolean
  unread: number
  dueReminders: NoteView[]
  /** Unread notes, newest first (max 5) — drives the "new note" peek card. */
  latestUnread: NoteView[]
}

export interface NotePerson {
  id: string
  name: string
  role: string
  country: string
}

/** Sticky colours. Full class strings on purpose so Tailwind keeps them. */
export const COLOR_STYLES: Record<NoteColor, {
  label: string
  card: string
  accent: string
  swatch: string
  ring: string
  ink: string
  bar: string
}> = {
  amber:  { label: 'Sunny',    card: 'bg-gradient-to-br from-amber-50 via-yellow-50 to-orange-50 border-amber-200/80',  accent: 'bg-amber-400',   swatch: 'bg-gradient-to-br from-amber-300 to-orange-400',   ring: 'ring-amber-300',   ink: 'text-amber-900',   bar: 'bg-amber-400' },
  rose:   { label: 'Blush',    card: 'bg-gradient-to-br from-rose-50 via-pink-50 to-fuchsia-50 border-rose-200/80',     accent: 'bg-rose-400',    swatch: 'bg-gradient-to-br from-rose-300 to-pink-500',      ring: 'ring-rose-300',    ink: 'text-rose-900',    bar: 'bg-rose-400' },
  sky:    { label: 'Sky',      card: 'bg-gradient-to-br from-sky-50 via-cyan-50 to-blue-50 border-sky-200/80',          accent: 'bg-sky-400',     swatch: 'bg-gradient-to-br from-sky-300 to-blue-500',       ring: 'ring-sky-300',     ink: 'text-sky-900',     bar: 'bg-sky-400' },
  mint:   { label: 'Mint',     card: 'bg-gradient-to-br from-emerald-50 via-teal-50 to-green-50 border-emerald-200/80', accent: 'bg-emerald-400', swatch: 'bg-gradient-to-br from-emerald-300 to-teal-500',  ring: 'ring-emerald-300', ink: 'text-emerald-900', bar: 'bg-emerald-400' },
  violet: { label: 'Lavender', card: 'bg-gradient-to-br from-violet-50 via-purple-50 to-indigo-50 border-violet-200/80', accent: 'bg-violet-400', swatch: 'bg-gradient-to-br from-violet-300 to-indigo-500', ring: 'ring-violet-300',  ink: 'text-violet-900',  bar: 'bg-violet-400' },
  slate:  { label: 'Graphite', card: 'bg-gradient-to-br from-slate-50 via-gray-50 to-zinc-100 border-slate-200',        accent: 'bg-slate-500',   swatch: 'bg-gradient-to-br from-slate-400 to-slate-700',    ring: 'ring-slate-300',   ink: 'text-slate-900',   bar: 'bg-slate-500' },
}

export const PRIORITY_STYLES: Record<NotePriority, { label: string; chip: string; dot: string }> = {
  NORMAL:    { label: 'Normal',    chip: 'bg-white/70 text-slate-500 border-slate-200',  dot: 'bg-slate-300' },
  IMPORTANT: { label: 'Important', chip: 'bg-orange-100 text-orange-700 border-orange-200', dot: 'bg-orange-500' },
  URGENT:    { label: 'Urgent',    chip: 'bg-red-100 text-red-700 border-red-200',       dot: 'bg-red-500' },
}

const HOUR = 60 * 60 * 1000
const DAY = 24 * HOUR

/** "Fades in" presets for the composer. `ms: null` = never fades. */
export const EXPIRY_PRESETS: { key: string; label: string; ms: number | null }[] = [
  { key: '4h', label: '4 hours', ms: 4 * HOUR },
  { key: '1d', label: '1 day', ms: DAY },
  { key: '2d', label: '2 days', ms: 2 * DAY },
  { key: '1w', label: '1 week', ms: 7 * DAY },
  { key: '1m', label: '1 month', ms: 30 * DAY },
  { key: 'never', label: 'Never', ms: null },
]

/** Reminder presets, resolved against "now" when picked. */
export function reminderPresets(now = new Date()): { key: string; label: string; at: Date }[] {
  const tomorrow9 = new Date(now)
  tomorrow9.setDate(tomorrow9.getDate() + 1)
  tomorrow9.setHours(9, 0, 0, 0)
  const today5 = new Date(now)
  today5.setHours(17, 0, 0, 0)
  const list = [
    { key: '15m', label: 'In 15 min', at: new Date(now.getTime() + 15 * 60 * 1000) },
    { key: '1h', label: 'In 1 hour', at: new Date(now.getTime() + HOUR) },
    { key: '3h', label: 'In 3 hours', at: new Date(now.getTime() + 3 * HOUR) },
  ]
  if (today5.getTime() - now.getTime() > 30 * 60 * 1000) list.push({ key: '5pm', label: 'Today 5:00 PM', at: today5 })
  list.push({ key: 'tmr', label: 'Tomorrow 9:00 AM', at: tomorrow9 })
  return list
}

/** Value for <input type="datetime-local"> in the browser's own time zone. */
export function toLocalInput(d: Date): string {
  const p = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`
}

export function timeAgo(iso: string | null | undefined): string {
  if (!iso) return ''
  const ms = Date.now() - new Date(iso).getTime()
  if (!Number.isFinite(ms)) return ''
  if (ms < 45_000) return 'just now'
  const m = Math.floor(ms / 60000)
  if (m < 60) return `${m}m ago`
  const h = Math.floor(m / 60)
  if (h < 24) return `${h}h ago`
  const d = Math.floor(h / 24)
  return d < 7 ? `${d}d ago` : new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })
}

/** "1d 4h", "35m" — short span until (or since) a moment. */
export function spanUntil(iso: string | null | undefined): string {
  if (!iso) return ''
  const ms = Math.abs(new Date(iso).getTime() - Date.now())
  const m = Math.round(ms / 60000)
  if (m < 60) return `${Math.max(m, 1)}m`
  const h = Math.floor(m / 60)
  if (h < 24) return `${h}h ${m % 60 ? `${m % 60}m` : ''}`.trim()
  const d = Math.floor(h / 24)
  return `${d}d${h % 24 ? ` ${h % 24}h` : ''}`
}

export function formatWhen(iso: string | null | undefined): string {
  if (!iso) return ''
  const d = new Date(iso)
  const now = new Date()
  const sameDay = d.toDateString() === now.toDateString()
  const tmr = new Date(now); tmr.setDate(tmr.getDate() + 1)
  const time = d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })
  if (sameDay) return `Today ${time}`
  if (d.toDateString() === tmr.toDateString()) return `Tomorrow ${time}`
  return `${d.toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' })} ${time}`
}
