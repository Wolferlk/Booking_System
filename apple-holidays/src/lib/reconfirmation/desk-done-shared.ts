/**
 * How the Reconfirmation desk closed a booking, as every OTHER screen shows it
 * (client-safe: no Prisma, no I/O).
 *
 * The desk (`/dashboard/te/reconfirmation`) reconfirms a tour by AI call. When
 * the calls cannot work (the guest never tapped Allow on the WhatsApp call
 * request, there is no WhatsApp number, or nobody answered the tries) it sends
 * the final agenda by WhatsApp and/or email. Once that send reaches the guest
 * or agent, the case closes as DONE · WHATSAPP / EMAIL / EMAIL_WHATSAPP.
 *
 * Until 15 Dec 2026 only the desk knew this. The Ops Board, the daily report,
 * the MC Report and the booking page counted a guest as reconfirmed only on
 * "Client Confirmed" status or a written-up call in `tbl_te_reconfirmation`.
 * So the ~275 tours reconfirmed by message (VN41779: WhatsApp, call request not
 * approved) still read "Not reconfirmed" there. This module is the one
 * definition they all share now: a desk case in stage DONE is reconfirmed,
 * whatever the method.
 *
 * Carries no phone numbers or addresses. Boards and report mails only say WHO
 * was reached (guest / agent) and HOW, never the contact itself.
 */
import {
  METHOD_META, REASON_META,
  type CaseStage, type DoneMethod, type FallbackReason, type ReconfirmCase,
} from './types'

/** The channel family, for chips, filters and counts. */
export type DeskChannel = 'call' | 'message' | 'manual'

/** Best WhatsApp status across the fallback sends: read beats delivered beats sent. */
export type DeskWaStatus = 'read' | 'delivered' | 'sent' | 'failed'

export interface DeskReconfirm {
  method: DoneMethod
  channel: DeskChannel
  /** "Reconfirmed by WhatsApp message" */
  label: string
  /** "WhatsApp" */
  short: string
  emoji: string
  /** ISO time the case closed. */
  at: string
  /** "engine" for automatic closes, otherwise the staff member. */
  by: string
  /** Why the desk moved off the AI call, when it did. */
  reason: FallbackReason | null
  reasonText: string | null
  /** Whom the final agenda reached: "Guest WhatsApp", "Agent email" … */
  reached: string[]
  /** WhatsApp delivery of the final agenda, when it went by WhatsApp. Filled by the server loader. */
  waStatus?: DeskWaStatus | null
}

/** A desk case that is still open, so a board can say what is happening. */
export interface DeskProgress {
  stage: CaseStage
  /** "AI calling 2/3", "Waiting for YES", "Final agenda going" … */
  text: string
  tone: 'violet' | 'sky' | 'amber' | 'teal' | 'rose' | 'zinc'
}

const MESSAGE_METHODS = new Set<DoneMethod>(['EMAIL', 'WHATSAPP', 'EMAIL_WHATSAPP', 'WHATSAPP_REPLY'])
const MANUAL_SET = new Set<DoneMethod>(['MANUAL_PHONE', 'MANUAL_EMAIL', 'MANUAL_WHATSAPP', 'AGENT'])

export function channelOf(method: DoneMethod): DeskChannel {
  if (method === 'AI_CALL') return 'call'
  if (MESSAGE_METHODS.has(method)) return 'message'
  return MANUAL_SET.has(method) ? 'manual' : 'message'
}

/** True for a booking reconfirmed by the WhatsApp / email final agenda (not a call). */
export const isMessageReconfirm = (d: DeskReconfirm | null | undefined): boolean => d?.channel === 'message'

/** The shared view of a DONE case, or null for any other stage. */
export function deskReconfirmOf(c: ReconfirmCase | null | undefined): DeskReconfirm | null {
  if (!c || c.stage !== 'DONE' || !c.done?.method) return null
  const method = c.done.method
  const meta = METHOD_META[method] ?? { label: 'Reconfirmed', short: 'Done', emoji: '✅' }
  const reached: string[] = []
  const fb = c.fallback
  if (fb?.email?.ok && fb.email.reachedClient) {
    reached.push(fb.email.source === 'guest' ? 'Guest email' : fb.email.source === 'agent' ? 'Agent email' : 'Email')
  }
  for (const w of fb?.whatsapp ?? []) {
    if (!w.ok || w.who === 'test') continue
    const label = w.who === 'agent' ? 'Agent WhatsApp' : 'Guest WhatsApp'
    if (!reached.includes(label)) reached.push(label)
  }
  // The reason only explains a move to the final agenda; on an answered call
  // or a staff mark it is noise.
  const reason = channelOf(method) === 'message' ? (c.reason ?? fb?.reason ?? null) : null
  return {
    method,
    channel: channelOf(method),
    label: meta.label,
    short: meta.short,
    emoji: meta.emoji,
    at: c.done.at,
    by: c.done.by,
    reason,
    reasonText: reason ? REASON_META[reason] ?? null : null,
    reached,
  }
}

/** What an open case is doing right now, for a "pending" cell. Null when there is nothing to say. */
export function deskProgressOf(c: ReconfirmCase | null | undefined, maxTries = 3): DeskProgress | null {
  if (!c) return null
  const tries = c.attempts.filter(a => !a.waived).length
  switch (c.stage) {
    case 'QUEUED':           return { stage: c.stage, text: 'Desk: first AI call queued', tone: 'sky' }
    case 'CALLING':          return { stage: c.stage, text: `Desk: AI calling ${Math.min(tries, maxTries)}/${maxTries}`, tone: 'violet' }
    case 'FALLBACK_PENDING': return { stage: c.stage, text: 'Desk: final agenda going by WhatsApp / email', tone: 'amber' }
    case 'AWAITING_REPLY':   return { stage: c.stage, text: 'Desk: waiting for the guest to reply YES', tone: 'teal' }
    case 'FAILED':           return { stage: c.stage, text: `Desk: needs attention${c.attention?.missing?.length ? ` (${c.attention.missing.join(', ')})` : ''}`, tone: 'rose' }
    case 'PAUSED':           return { stage: c.stage, text: 'Desk: paused by staff', tone: 'zinc' }
    case 'EXPIRED':          return { stage: c.stage, text: 'Desk: trip started before it was reconfirmed', tone: 'rose' }
    default:                 return null
  }
}

/** "💬 WhatsApp · read" — the short cell text a board prints. */
export function deskShortText(d: DeskReconfirm): string {
  const read = d.waStatus === 'read' ? ' · read' : d.waStatus === 'delivered' ? ' · delivered' : ''
  return `${d.emoji} ${d.short}${read}`
}

/** One sentence for a tooltip or a report line. */
export function deskDetailText(d: DeskReconfirm, fmtDate: (iso: string) => string = iso => iso.slice(0, 10)): string {
  const parts = [`${d.label} on ${fmtDate(d.at)}`]
  if (d.reached.length) parts.push(`reached ${d.reached.join(' + ')}`)
  if (d.waStatus === 'read') parts.push('WhatsApp read by the guest')
  else if (d.waStatus === 'delivered') parts.push('WhatsApp delivered')
  if (d.reasonText) parts.push(`because: ${d.reasonText.toLowerCase()}`)
  if (d.by && d.by !== 'engine') parts.push(`by ${d.by}`)
  return parts.join(' · ')
}

// ─── One mark per tour (MC Report, light lists) ──────────────────────────────

/**
 * Guest reconfirmation as one word, for screens that only need the answer:
 * `call` (desk AI call or a written-up TE call), `message` (final agenda by
 * WhatsApp / email after the calls could not work), `manual` (staff / agent
 * mark on the desk), `pending`, or `na` (Draft, cancelled, Hotel / Flight Only).
 */
export type ReconfirmMarkState = 'call' | 'message' | 'manual' | 'pending' | 'na'

export interface ReconfirmMark {
  state: ReconfirmMarkState
  /** "💬 WhatsApp", "🤖 AI call"… null while pending. */
  how: string | null
}

export const RECONFIRM_MARK_META: Record<ReconfirmMarkState, { label: string; chip: string }> = {
  call:    { label: 'Reconfirmed by AI call',          chip: 'bg-violet-50 text-violet-700 border-violet-200' },
  message: { label: 'Reconfirmed by WhatsApp / email', chip: 'bg-teal-50 text-teal-700 border-teal-200' },
  manual:  { label: 'Reconfirmed by staff / agent',    chip: 'bg-indigo-50 text-indigo-700 border-indigo-200' },
  pending: { label: 'Not reconfirmed yet',             chip: 'bg-amber-50 text-amber-700 border-amber-200' },
  na:      { label: 'No reconfirmation needed',        chip: 'bg-slate-50 text-slate-500 border-slate-200' },
}

export const isReconfirmed = (s: ReconfirmMarkState | null | undefined): boolean =>
  s === 'call' || s === 'message' || s === 'manual'
