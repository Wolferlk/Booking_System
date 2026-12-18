/**
 * Agenda Release — the guest only gets an agenda TE has confirmed.
 *
 * Client-safe (no Prisma, no I/O): the vocabulary and the one pure function
 * that turns "seal + what was sent + where the trip is in time" into a status
 * the agenda page, the AI Messages page and the sweep all agree on.
 *
 * The rule, end to end:
 *
 *   TE slides "Confirm agenda"  ──►  the agenda is RELEASED to the guest
 *     • D-3 (guest-local, from 09:00) the confirmed agenda PDF goes by email
 *       AND WhatsApp (approved `aahaas_booking_details` template).
 *     • Confirmed late (D-2 / D-1)? It goes the moment it is confirmed —
 *       inside the send hours — instead of waiting for a D-3 that has passed.
 *     • Re-confirmed with changes after it went out? The updated agenda goes
 *       once more ("Updated Tour Confirmation").
 *     • The reconfirmation desk's AI calls and final-agenda emails wait for
 *       the same seal (lib/reconfirmation/engine.ts).
 *
 *   Not confirmed  ──►  nothing reaches the guest. The status says so, and the
 *   desk sees exactly who is waiting on TE.
 *
 * Storage: `system_settings` rows only (`agenda_release:<REF>`,
 * `agenda_release_settings`, `agenda_release_engine`). No table, no SQL.
 */

export const RELEASE_KEY_PREFIX = 'agenda_release:'
export const RELEASE_SETTINGS_KEY = 'agenda_release_settings'
export const RELEASE_ENGINE_KEY = 'agenda_release_engine'
/** The old D-3 job's switch — still the master switch, so existing screens keep working. */
export const LEGACY_SWITCH_KEY = 'auto_agenda_email_enabled'
/** The old D-3 job's "sent" marker (Guest Reach 360 + Trip Journey read it). Still written. */
export const legacySentKey = (ref: string) => `agenda_auto_sent_${ref}`
/** The WhatsApp sender tag — the AI Messages page files these under "Confirmed agenda". */
export const RELEASE_WA_TAG = '[AGENDA-D3]'

// ─── Settings ────────────────────────────────────────────────────────────────

export interface ReleaseSettings {
  /** Master switch (mirrors `auto_agenda_email_enabled`; on when absent). */
  enabled: boolean
  email: boolean
  whatsapp: boolean
  /** Days before arrival the confirmed agenda goes out. */
  leadDays: number
  /** Latest D- it may still go out when confirmed late (1 = the day before arrival). */
  lastDay: number
  /** Guest-local hours a send may go out in. */
  sendFrom: number
  sendUntil: number
  /** Whose PDFs carry the driver / vendor block. */
  drivers: 'VIETNAM' | 'ALL' | 'NONE'
  /** Send the updated agenda again when TE re-confirms a changed chart after the send. */
  resendOnChange: boolean
  updatedAt?: string | null
  updatedBy?: string | null
}

export const DEFAULT_RELEASE_SETTINGS: ReleaseSettings = {
  enabled: true,
  email: true,
  whatsapp: true,
  leadDays: 3,
  lastDay: 1,
  sendFrom: 9,
  sendUntil: 20,
  drivers: 'VIETNAM',
  resendOnChange: true,
}

// ─── Record ──────────────────────────────────────────────────────────────────

export type ReleaseTrigger = 'd3' | 'late-confirm' | 'update' | 'send-now'

export interface ReleaseWa {
  who: 'guest' | 'agent'
  phone: string
  ok: boolean
  waMessageId?: string | null
  error?: string | null
}

export interface ReleaseEmail {
  to: string | null
  cc: string[]
  ok: boolean
  source?: string | null
  error?: string | null
}

/** One time the confirmed agenda went out. */
export interface ReleaseSend {
  at: string
  by: string
  trigger: ReleaseTrigger
  /** The seal's fingerprint that went out — tells "changed since sent". */
  fingerprint: string | null
  confirmedBy: string | null
  confirmedAt: string | null
  items: number
  email: ReleaseEmail | null
  whatsapp: ReleaseWa[]
  /** Channels deliberately not used, with why ("already sent by hand", "switched off"…). */
  skipped: string[]
  /** Which PDF went: the agenda page's "Download with all details" copy, or server-made. */
  pdfSource?: 'page' | 'system' | 'system-no-drivers'
}

/** A staff send of the agenda from the Send Movement Chart modal. */
export interface ManualAgendaSend {
  at: string
  by: string
  channel: 'email' | 'whatsapp'
  to: string
  /** Email copies (CC) on that send, if any. */
  cc?: string[]
  /** The confirmed fingerprint at that moment, or null when the chart was not confirmed. */
  fingerprint: string | null
}

export interface ReleaseEvent { at: string; kind: 'held' | 'sent' | 'failed' | 'skipped' | 'note'; text: string }

export interface ReleaseRecord {
  v: 1
  ref: string
  sends: ReleaseSend[]
  manual: ManualAgendaSend[]
  /** First time the sweep found it due but not confirmed. */
  heldSince: string | null
  /** A send in progress (cross-instance guard). */
  claim: { at: string; by: string } | null
  /** Failed tries for the release in hand (reset after a send that reached someone). */
  failures: number
  lastFailureAt: string | null
  events: ReleaseEvent[]
}

export const emptyRecord = (ref: string): ReleaseRecord => ({
  v: 1, ref, sends: [], manual: [], heldSince: null, claim: null, failures: 0, lastFailureAt: null, events: [],
})

export const MAX_FAILURES = 3
export const FAILURE_RETRY_MS = 30 * 60_000

// ─── State ───────────────────────────────────────────────────────────────────

export type ReleaseState =
  | 'OFF'              // master switch off
  | 'NOT_APPLICABLE'   // cancelled / test booking / guest automations off / B2B flight-only
  | 'NO_AGENDA'        // nothing to send yet
  | 'AWAITING_CONFIRM' // before D-3, TE has not confirmed yet
  | 'HELD'             // D-3 reached, not confirmed — held until TE confirms
  | 'SCHEDULED'        // confirmed, goes on D-3
  | 'DUE'              // confirmed and due — goes on the next sweep / send hour
  | 'NO_CONTACT'       // confirmed and due — nobody to send it to
  | 'COVERED'          // staff already sent this confirmed agenda by hand
  | 'SENT'             // went out, every channel reached
  | 'PARTIAL'          // went out, some channel failed
  | 'FAILED'           // every channel failed after the retries
  | 'MISSED'           // the trip started before it could go

export const STATE_META: Record<ReleaseState, { label: string; short: string; tone: Tone; emoji: string }> = {
  OFF:              { label: 'Automatic agenda send is off', short: 'Off',          tone: 'zinc',    emoji: '⏸️' },
  NOT_APPLICABLE:   { label: 'Not sent for this booking',    short: 'N/A',          tone: 'zinc',    emoji: '➖' },
  NO_AGENDA:        { label: 'No agenda yet',                short: 'No agenda',    tone: 'slate',   emoji: '📭' },
  AWAITING_CONFIRM: { label: 'Waiting for TE to confirm',    short: 'Needs confirm', tone: 'amber',  emoji: '⏳' },
  HELD:             { label: 'Held — agenda not confirmed',  short: 'Held',         tone: 'rose',    emoji: '🛑' },
  SCHEDULED:        { label: 'Confirmed · scheduled',        short: 'Scheduled',    tone: 'sky',     emoji: '🗓️' },
  DUE:              { label: 'Confirmed · sending',          short: 'Sending',      tone: 'violet',  emoji: '🚀' },
  NO_CONTACT:       { label: 'Confirmed · nobody to send to', short: 'No contact',  tone: 'rose',    emoji: '📵' },
  COVERED:          { label: 'Already sent by hand',         short: 'Sent by hand', tone: 'teal',    emoji: '🤝' },
  SENT:             { label: 'Confirmed agenda sent',        short: 'Sent',         tone: 'emerald', emoji: '✅' },
  PARTIAL:          { label: 'Sent · one channel failed',    short: 'Partly sent',  tone: 'amber',   emoji: '⚠️' },
  FAILED:           { label: 'Send failed',                  short: 'Failed',       tone: 'rose',    emoji: '❌' },
  MISSED:           { label: 'Trip started — never sent',    short: 'Missed',       tone: 'rose',    emoji: '⌛' },
}

export type Tone = 'zinc' | 'slate' | 'amber' | 'rose' | 'sky' | 'violet' | 'teal' | 'emerald'

export const TONE_CHIP: Record<Tone, string> = {
  zinc:    'bg-zinc-100 text-zinc-600 border-zinc-200',
  slate:   'bg-slate-100 text-slate-600 border-slate-200',
  amber:   'bg-amber-50 text-amber-800 border-amber-200',
  rose:    'bg-rose-50 text-rose-700 border-rose-200',
  sky:     'bg-sky-50 text-sky-700 border-sky-200',
  violet:  'bg-violet-50 text-violet-700 border-violet-200',
  teal:    'bg-teal-50 text-teal-700 border-teal-200',
  emerald: 'bg-emerald-50 text-emerald-700 border-emerald-200',
}

export const TRIGGER_LABEL: Record<ReleaseTrigger, string> = {
  'd3': 'D-3 automatic',
  'late-confirm': 'Sent on late confirmation',
  'update': 'Updated agenda re-sent',
  'send-now': 'Sent now by staff',
}

// ─── Derivation ──────────────────────────────────────────────────────────────

export interface ReleaseFacts {
  ref: string
  arrival: string            // yyyy-mm-dd
  /** Guest-local today and hour. */
  today: string
  hour: number
  /** Minutes east of UTC for the trip's country. */
  offsetMin: number
  cancelled: boolean
  /** Why automatic guest sends never happen for this booking, or null. */
  excluded: string | null
  agendaItems: number
  seal: { sealed: boolean; fingerprint: string | null; by: string | null; at: string | null } | null
  /** Where it would go right now. */
  recipients: { email: string | null; whatsapp: { who: 'guest' | 'agent'; phone: string }[] }
  /** The old D-3 job's sent marker (ISO), for bookings it handled. */
  legacySentAt: string | null
}

export interface ReleaseView {
  ref: string
  arrival: string
  dMinus: number
  /** yyyy-mm-dd the D-3 send day falls on. */
  dueDate: string
  state: ReleaseState
  headline: string
  detail: string | null
  /** When it is expected to go (ISO), for SCHEDULED / DUE. */
  nextAt: string | null
  sealed: { by: string | null; at: string | null } | null
  lastSend: ReleaseSend | null
  /** The confirmed chart differs from the one that went out. */
  changedSinceSent: boolean
  recipients: ReleaseFacts['recipients']
  covered: ManualAgendaSend[]
  heldSince: string | null
  /** The sweep should send now (state DUE and inside the send hours). */
  sendNow: boolean
  trigger: ReleaseTrigger | null
  events: ReleaseEvent[]
  settings: Pick<ReleaseSettings, 'enabled' | 'email' | 'whatsapp' | 'leadDays' | 'sendFrom' | 'sendUntil'>
}

const DAY = 86_400_000
export const shiftYmd = (d: string, n: number) => new Date(Date.parse(`${d}T00:00:00Z`) + n * DAY).toISOString().slice(0, 10)
export const daysFromTo = (from: string, to: string) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY)
/** UTC instant of hh:00 guest-local on a yyyy-mm-dd. */
export const localAt = (date: string, hour: number, offsetMin: number) =>
  new Date(Date.parse(`${date}T00:00:00Z`) + hour * 3_600_000 - offsetMin * 60_000).toISOString()

const fmtDay = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString('en-GB', { weekday: 'short', day: '2-digit', month: 'short', timeZone: 'UTC' })
const hh = (h: number) => `${String(h).padStart(2, '0')}:00`

/** Phone digits are "the same number" when the last 9 match (country-code tolerant). */
export const sameDigits = (a: string, b: string) => {
  const x = a.replace(/\D/g, ''), y = b.replace(/\D/g, '')
  return !!x && !!y && (x === y || (x.length >= 9 && y.length >= 9 && x.slice(-9) === y.slice(-9)))
}

/** Which recipients a staff send of THIS confirmed chart already covered. */
export function coveredBy(manual: ManualAgendaSend[], fingerprint: string | null): ManualAgendaSend[] {
  if (!fingerprint) return []
  return manual.filter(m => m.fingerprint === fingerprint)
}

export function deriveRelease(f: ReleaseFacts, rec: ReleaseRecord | null, s: ReleaseSettings): ReleaseView {
  const dMinus = daysFromTo(f.today, f.arrival)
  const dueDate = shiftYmd(f.arrival, -s.leadDays)
  const sealed = f.seal?.sealed ? { by: f.seal.by, at: f.seal.at } : null
  const lastSend = rec?.sends[0] ?? null
  const fp = f.seal?.sealed ? f.seal.fingerprint : null
  const changedSinceSent = !!(lastSend && fp && lastSend.fingerprint && lastSend.fingerprint !== fp)
  const covered = coveredBy(rec?.manual ?? [], fp)
  const inHours = f.hour >= s.sendFrom && f.hour < s.sendUntil
  const inWindow = dMinus <= s.leadDays && dMinus >= s.lastDay
  const reached = (x: ReleaseSend) => !!x.email?.ok || x.whatsapp.some(w => w.ok)
  const anyRecipient = !!f.recipients.email || f.recipients.whatsapp.length > 0

  const base: ReleaseView = {
    ref: f.ref, arrival: f.arrival, dMinus, dueDate,
    state: 'NOT_APPLICABLE', headline: '', detail: null, nextAt: null,
    sealed, lastSend, changedSinceSent, recipients: f.recipients, covered,
    heldSince: rec?.heldSince ?? null, sendNow: false, trigger: null, events: rec?.events ?? [],
    settings: { enabled: s.enabled, email: s.email, whatsapp: s.whatsapp, leadDays: s.leadDays, sendFrom: s.sendFrom, sendUntil: s.sendUntil },
  }
  const out = (state: ReleaseState, headline: string, detail: string | null = null, extra: Partial<ReleaseView> = {}): ReleaseView =>
    ({ ...base, state, headline, detail, ...extra })

  // ── Already went out ──
  if (lastSend) {
    const ok = reached(lastSend)
    const allOk = ok && (lastSend.email ? lastSend.email.ok : true) && lastSend.whatsapp.every(w => w.ok)
    const channels = [
      lastSend.email ? `email ${lastSend.email.ok ? '✓' : '✗'}` : null,
      lastSend.whatsapp.length ? `WhatsApp ${lastSend.whatsapp.filter(w => w.ok).length}/${lastSend.whatsapp.length}` : null,
    ].filter(Boolean).join(' · ')
    // Re-confirmed with changes after it went out → the update is due.
    if (ok && changedSinceSent && s.resendOnChange && s.enabled && !f.cancelled && !f.excluded && dMinus >= 0 && anyRecipient) {
      const at = inHours ? new Date().toISOString() : nextSendHour(f, s)
      return out('DUE', 'Agenda changed and re-confirmed — the updated copy goes out',
        `The guest has the version sent ${lastSend.at.slice(0, 10)}. ${inHours ? 'Sending now.' : `Goes at ${hh(s.sendFrom)} guest time.`}`,
        { nextAt: at, sendNow: inHours, trigger: 'update' })
    }
    if (!ok) {
      const retry = (rec?.failures ?? 0) < MAX_FAILURES && dMinus >= 0 && !!sealed
      if (retry && s.enabled) {
        const wait = rec?.lastFailureAt ? Date.parse(rec.lastFailureAt) + FAILURE_RETRY_MS - Date.now() : 0
        return out('FAILED', `Send failed — retrying (${rec?.failures ?? 1}/${MAX_FAILURES})`, lastSendError(lastSend),
          { sendNow: wait <= 0 && inHours, trigger: lastSend.trigger, nextAt: new Date(Date.now() + Math.max(0, wait)).toISOString() })
      }
      return out('FAILED', 'Send failed on every channel', lastSendError(lastSend))
    }
    return out(allOk ? 'SENT' : 'PARTIAL',
      `${allOk ? 'Sent' : 'Partly sent'} ${fmtDay(lastSend.at.slice(0, 10))} · ${channels}`,
      `${TRIGGER_LABEL[lastSend.trigger]}${lastSend.confirmedBy ? ` · confirmed by ${lastSend.confirmedBy}` : ''}`)
  }
  if (f.legacySentAt) {
    return out('SENT', `Emailed ${fmtDay(f.legacySentAt.slice(0, 10))} by the old D-3 job`, 'Sent before the confirmed-only rule existed.')
  }

  // ── Never sent ──
  if (f.cancelled) return out('NOT_APPLICABLE', 'Booking cancelled — nothing goes out')
  if (f.excluded) return out('NOT_APPLICABLE', f.excluded)
  if (!s.enabled) return out('OFF', 'Automatic agenda send is switched off', 'Turn it on in AI Messages → Confirmed agenda settings.')
  if (dMinus < s.lastDay) {
    return out('MISSED', sealed ? 'Confirmed too late — the trip has started' : 'Never confirmed — the trip has started',
      'Nothing was sent automatically. Send the agenda by hand if the guest still needs it.')
  }
  if (!f.agendaItems) {
    return out('NO_AGENDA', 'No movement chart yet', `Build the agenda, then TE confirms it. It goes ${fmtDay(dueDate)}.`)
  }
  if (!sealed) {
    if (dMinus > s.leadDays) {
      return out('AWAITING_CONFIRM', `TE must confirm before ${fmtDay(dueDate)}`,
        `Nothing reaches the guest until the agenda is confirmed. Confirmed in time, it goes ${fmtDay(dueDate)} ${hh(s.sendFrom)}.`)
    }
    return out('HELD', 'Held — the guest gets nothing until TE confirms',
      `D-${s.leadDays} has come. Slide "Confirm agenda" and it goes ${inHours ? 'within minutes' : `at ${hh(s.sendFrom)} guest time`}.`)
  }
  // Confirmed.
  const fullyCovered = covered.length > 0 && everyRecipientCovered(f.recipients, covered, s)
  if (fullyCovered) {
    const c = covered[0]
    return out('COVERED', `Already sent by ${c.by} · ${fmtDay(c.at.slice(0, 10))}`, 'The same confirmed agenda went out by hand, so the automatic copy is skipped.')
  }
  if (!anyRecipient) {
    return out('NO_CONTACT', 'Confirmed, but there is no email or WhatsApp to send to', 'Add a guest / agent email or WhatsApp number on the booking.')
  }
  if (dMinus > s.leadDays) {
    const at = localAt(dueDate, s.sendFrom, f.offsetMin)
    return out('SCHEDULED', `Goes ${fmtDay(dueDate)} · ${hh(s.sendFrom)} guest time`, recipientLine(f.recipients, s), { nextAt: at, trigger: 'd3' })
  }
  if (inWindow) {
    const late = dMinus < s.leadDays
    return out('DUE', inHours ? 'Confirmed — sending now' : `Confirmed — goes at ${hh(s.sendFrom)} guest time`,
      recipientLine(f.recipients, s),
      { nextAt: inHours ? new Date().toISOString() : nextSendHour(f, s), sendNow: inHours, trigger: late ? 'late-confirm' : 'd3' })
  }
  return out('MISSED', 'Too close to arrival for the automatic send')
}

function nextSendHour(f: ReleaseFacts, s: ReleaseSettings): string {
  const day = f.hour >= s.sendUntil ? shiftYmd(f.today, 1) : f.today
  return localAt(day, s.sendFrom, f.offsetMin)
}

function lastSendError(x: ReleaseSend): string | null {
  const errs = [x.email && !x.email.ok ? `Email: ${x.email.error ?? 'failed'}` : null, ...x.whatsapp.filter(w => !w.ok).map(w => `WhatsApp +${w.phone}: ${w.error ?? 'failed'}`)]
  return errs.filter(Boolean).join(' · ') || null
}

function recipientLine(r: ReleaseFacts['recipients'], s: ReleaseSettings): string {
  const parts = [
    s.email && r.email ? `✉ ${r.email}` : null,
    ...(s.whatsapp ? r.whatsapp.map(w => `💬 ${w.who} +${w.phone.replace(/\D/g, '')}`) : []),
  ].filter(Boolean)
  return parts.length ? `To ${parts.join(' · ')}` : 'No channel switched on'
}

export function everyRecipientCovered(r: ReleaseFacts['recipients'], covered: ManualAgendaSend[], s: ReleaseSettings): boolean {
  const emailDone = !s.email || !r.email || covered.some(c => c.channel === 'email' && c.to.trim().toLowerCase() === r.email!.trim().toLowerCase())
  const waDone = !s.whatsapp || r.whatsapp.every(w => covered.some(c => c.channel === 'whatsapp' && sameDigits(c.to, w.phone)))
  return emailDone && waDone
}
