/**
 * AI Mails — shared (client-safe) types and pure helpers.
 *
 * The page reads the Mail Box thread store (mail_threads + mail_thread_messages):
 * every email conversation the system tracks — desk sends from a booking's Mail
 * Box, Tour Missing Details outreach, VN supplier requests, and every automatic
 * mail that goes through send-mail.ts / report-mailer.ts (reconfirmation, agenda,
 * guest automations, booking mails, alerts, reports). Nothing here touches the
 * database; see server.ts.
 */

/**
 * Automatic (system) mails are stored as ordinary threads; `sentByEmail` carries
 * `system:<kind>` so they can be told apart from a person's send without a
 * schema change. See lib/mailbox/system-track.ts.
 */
export const SYSTEM_SENDER_PREFIX = 'system:'
export const SYSTEM_KINDS = ['reconfirm', 'agenda', 'guest', 'booking', 'driver', 'alert', 'report'] as const
export type SystemMailKind = (typeof SYSTEM_KINDS)[number]

export function systemKindOf(sentByEmail: string | null | undefined): SystemMailKind | null {
  if (!sentByEmail || !sentByEmail.startsWith(SYSTEM_SENDER_PREFIX)) return null
  const k = sentByEmail.slice(SYSTEM_SENDER_PREFIX.length) as SystemMailKind
  return (SYSTEM_KINDS as readonly string[]).includes(k) ? k : 'alert'
}

export type MailSource = 'desk' | 'missing' | 'supplier' | SystemMailKind | 'other'

/** Where the conversation stands, derived from its messages. */
export type MailState = 'failed' | 'unread' | 'awaiting' | 'replied' | 'sent'

export const SOURCE_META: Record<MailSource, { label: string; hint: string; chip: string; dot: string }> = {
  desk:     { label: 'Mail Box',        hint: 'Sent by the desk from a booking (Mail Box)',          chip: 'bg-violet-50 text-violet-700 border-violet-200',   dot: 'bg-violet-500' },
  missing:  { label: 'Missing Details', hint: 'Tour Missing Details outreach to guest / agent',     chip: 'bg-amber-50 text-amber-700 border-amber-200',      dot: 'bg-amber-500' },
  supplier: { label: 'VN Supplier',     hint: 'VN supplier service requests and cancellations',     chip: 'bg-teal-50 text-teal-700 border-teal-200',         dot: 'bg-teal-500' },
  reconfirm:{ label: 'Reconfirmation',  hint: 'Final agenda after the AI calls, call-confirmation mails and reconfirm alerts', chip: 'bg-fuchsia-50 text-fuchsia-700 border-fuchsia-200', dot: 'bg-fuchsia-500' },
  agenda:   { label: 'Agenda',          hint: 'Agenda / tour confirmation emails (manual send and automatic release)', chip: 'bg-indigo-50 text-indigo-700 border-indigo-200', dot: 'bg-indigo-500' },
  guest:    { label: 'Guest auto',      hint: 'Automatic guest emails — daily plan, feedback, portal links, traveller letters', chip: 'bg-sky-50 text-sky-700 border-sky-200', dot: 'bg-sky-500' },
  booking:  { label: 'Booking mail',    hint: 'Booking confirmed, operations ready, file-handler PDFs, cancellations, AI call reports', chip: 'bg-emerald-50 text-emerald-700 border-emerald-200', dot: 'bg-emerald-500' },
  driver:   { label: 'Driver',          hint: 'Driver-Auto trip board and trip-confirmed emails', chip: 'bg-orange-50 text-orange-700 border-orange-200', dot: 'bg-orange-500' },
  alert:    { label: 'Alert',           hint: 'Internal alerts — Alert Auto Mail, D-7 amendments, import warnings, escalations', chip: 'bg-rose-50 text-rose-700 border-rose-200', dot: 'bg-rose-500' },
  report:   { label: 'Report',          hint: 'Scheduled reports and digests', chip: 'bg-zinc-100 text-zinc-700 border-zinc-300', dot: 'bg-zinc-500' },
  other:    { label: 'Other',           hint: 'Sent by an automation that did not sign its name',   chip: 'bg-slate-100 text-slate-600 border-slate-300',     dot: 'bg-slate-400' },
}
export const SOURCE_ORDER: MailSource[] = ['desk', 'missing', 'supplier', 'reconfirm', 'agenda', 'guest', 'booking', 'driver', 'alert', 'report', 'other']

export const STATE_META: Record<MailState, { label: string; hint: string; chip: string; dot: string; text: string }> = {
  awaiting: { label: 'Needs reply', hint: 'They wrote last — nobody has answered yet',     chip: 'bg-rose-50 text-rose-700 border-rose-200',          dot: 'bg-rose-500',    text: 'text-rose-600' },
  unread:   { label: 'Unread',      hint: 'A reply arrived that nobody has opened',        chip: 'bg-sky-50 text-sky-700 border-sky-200',             dot: 'bg-sky-500',     text: 'text-sky-600' },
  replied:  { label: 'Answered',    hint: 'They replied and we answered last',             chip: 'bg-emerald-50 text-emerald-700 border-emerald-200', dot: 'bg-emerald-500', text: 'text-emerald-600' },
  sent:     { label: 'No reply yet', hint: 'Sent — no reply has come back',                chip: 'bg-slate-100 text-slate-600 border-slate-300',      dot: 'bg-slate-400',   text: 'text-slate-500' },
  failed:   { label: 'Failed',      hint: 'The mail did not leave — see the error',        chip: 'bg-red-50 text-red-600 border-red-200',             dot: 'bg-red-500',     text: 'text-red-600' },
}
export const STATE_ORDER: MailState[] = ['awaiting', 'unread', 'replied', 'sent', 'failed']

export interface MailRow {
  id: string
  bookingRef: string | null
  subject: string
  to: string[]
  cc: string[]
  status: string
  error: string | null
  replyCount: number
  unreadReplies: number
  messageCount: number
  createdAt: string
  lastMessageAt: string
  sentByName: string | null
  source: MailSource
  state: MailState
  lastDirection: 'IN' | 'OUT' | null
  lastFromName: string | null
  lastFromAddress: string | null
  preview: string
  country: string | null
  guestName: string | null
  agent: string | null
  /** B2B / B2C of the booking; null when the thread has no booking. */
  channel: 'B2B' | 'B2C' | null
  hasAttachments: boolean
}

export interface MailsBoard {
  rows: MailRow[]
  start: string
  end: string
  truncated: boolean
  unreadTotal: number
}

export interface MailMessageView {
  id: string
  direction: 'IN' | 'OUT'
  fromName: string
  fromAddress: string
  to: string[]
  cc: string[]
  subject: string
  bodyHtml: string
  bodyText: string
  sentAt: string
  hasAttachments: boolean
  isRead: boolean
}

export interface TeamCc { name: string; email: string; team: string | null }

export interface MailThreadDetail {
  row: MailRow
  mailbox: string
  hasConversation: boolean
  messages: MailMessageView[]
  /** Reply-all defaults: To = who the thread is with; CC = every other address seen anywhere in it. */
  replyTo: string[]
  replyCc: string[]
  /** Always copied on every send (Mail Box → internal list). Re-added server-side. */
  teamCc: TeamCc[]
  testMode: { enabled: boolean; to: string; cc: string }
  syncError: string | null
}

export type AiMode = 'draft' | 'improve' | 'shorter' | 'formal' | 'friendly' | 'grammar' | 'custom' | 'translate' | 'summary'

export interface AiSummary {
  summary: string[]
  sentiment: 'positive' | 'neutral' | 'concerned' | 'urgent'
  needsReply: boolean
  nextStep: string
  asks: string[]
}

// ─── Pure helpers ────────────────────────────────────────────────────────────

export function splitAddresses(raw: string | null | undefined): string[] {
  return String(raw ?? '')
    .split(/[,;]+/)
    .map(s => s.trim())
    .map(s => (s.match(/<([^>]+)>/)?.[1] ?? s).trim())
    .filter(s => s.includes('@'))
}

export function isEmail(s: string): boolean {
  return /^[^\s@<>(),;:"]+@[^\s@<>(),;:"]+\.[^\s@<>(),;:"]{2,}$/.test(s.trim())
}

/** Case-insensitive de-duplication, keeping the first spelling. */
export function uniqAddresses(list: string[], exclude: string[] = []): string[] {
  const seen = new Set(exclude.map(a => a.toLowerCase()))
  const out: string[] = []
  for (const a of list) {
    const k = a.trim().toLowerCase()
    if (!k || seen.has(k)) continue
    seen.add(k)
    out.push(a.trim())
  }
  return out
}

export function classifySource(t: { templateId?: string | null; agentId?: string | null; sentByName?: string | null; sentByEmail?: string | null; subject: string; operationCountry?: string | null }): MailSource {
  const system = systemKindOf(t.sentByEmail)
  if (system) return system
  if (t.templateId || t.agentId) return 'desk'
  const by = t.sentByName ?? ''
  if (/tour missing details/i.test(by) || /missing travel details/i.test(t.subject)) return 'missing'
  if (/Booking request \/ Đặt dịch vụ|HỦY \/ CANCELLATION/i.test(t.subject)) return 'supplier'
  if (by.trim()) return 'desk'
  return 'other'
}

export function deriveState(t: { status: string; unreadReplies: number; replyCount: number }, lastDirection: 'IN' | 'OUT' | null): MailState {
  if (t.status === 'FAILED') return 'failed'
  if (t.unreadReplies > 0) return 'unread'
  if (lastDirection === 'IN') return 'awaiting'
  if (t.replyCount > 0) return 'replied'
  return 'sent'
}

/** Plain text → simple, safe email HTML (escaped, paragraphs + line breaks). */
export function textToEmailHtml(text: string): string {
  const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
  const linkify = (s: string) => s.replace(/(https?:\/\/[^\s<]+)/g, '<a href="$1">$1</a>')
  const paras = text.replace(/\r\n/g, '\n').trim().split(/\n{2,}/)
  const body = paras.map(p => `<p style="margin:0 0 12px 0">${linkify(esc(p)).replace(/\n/g, '<br/>')}</p>`).join('')
  return `<div style="font-family:Segoe UI,Arial,sans-serif;font-size:14px;line-height:1.55;color:#1e293b">${body}</div>`
}

/**
 * Splits a reply's HTML into what the person wrote and the quoted history the
 * mail client appended underneath, so the page can fold the history away.
 */
export function splitQuoted(html: string): { main: string; quoted: string } {
  if (!html) return { main: '', quoted: '' }
  const markers = [
    /<div[^>]+id=["']?appendonsend/i,
    /<div[^>]+id=["']?divRplyFwdMsg/i,
    /<div[^>]+class=["'][^"']*gmail_quote/i,
    /<blockquote[^>]+type=["']?cite/i,
    /<hr[^>]*>\s*(<div[^>]*>\s*)?(<font[^>]*>\s*)?<b>\s*From:/i,
    /<div[^>]*style=["'][^"']*border-top:\s*solid\s*#E1E1E1/i,
  ]
  let cut = -1
  for (const re of markers) {
    const m = re.exec(html)
    if (m && (cut === -1 || m.index < cut)) cut = m.index
  }
  if (cut <= 0) return { main: html, quoted: '' }
  return { main: html.slice(0, cut), quoted: html.slice(cut) }
}

export function initials(name: string | null | undefined, fallback = '?'): string {
  const s = (name ?? '').replace(/<.*?>/g, '').replace(/@.*/, '').replace(/[._-]+/g, ' ').trim()
  if (!s) return fallback
  const parts = s.split(/\s+/).filter(Boolean)
  return ((parts[0]?.[0] ?? '') + (parts.length > 1 ? parts[parts.length - 1][0] : (parts[0]?.[1] ?? ''))).toUpperCase()
}

const GRADIENTS = [
  'from-violet-500 to-fuchsia-500', 'from-sky-500 to-indigo-500', 'from-emerald-500 to-teal-500',
  'from-amber-500 to-orange-500', 'from-rose-500 to-pink-500', 'from-cyan-500 to-blue-500',
  'from-lime-500 to-emerald-600', 'from-indigo-500 to-purple-600',
]
export function gradientFor(seed: string): string {
  let h = 0
  for (let i = 0; i < seed.length; i++) h = (h * 31 + seed.charCodeAt(i)) | 0
  return GRADIENTS[Math.abs(h) % GRADIENTS.length]
}
