/**
 * Complaints hub — the sweep that turns raw guest signals into complaint cases.
 *
 *  1. AI calls      `tbl_te_important_alerts` — every alert the call bot raised.
 *  2. Feedback forms `guest_feedback_forms`   — any POOR area, or an overall
 *                                               rating of AVERAGE / POOR.
 *  3. WhatsApp       inbound `whatsapp_messages`, read by gpt-4o-mini, which
 *                    keeps only real guest complaints. A guest who repeats the
 *                    same complaint within 12 h is folded into the open case.
 *  4. AI-call re-check  calls the call bot saved WITHOUT its AI analysis
 *                    (`raw.source = 'outcome'` — its OpenAI credits/quota ran
 *                    out after the call), re-read here from the stored
 *                    transcript. While AI is still unavailable the pass throws
 *                    and retries every tick, so those complaints appear as soon
 *                    as credits are topped up instead of being lost.
 *
 * Read-only against every source table; writes only `ops_complaints*` and its
 * own cursors in `system_settings`. INSERT IGNORE on sourceKey makes it safe to
 * run from the in-process timer and the HTTP cron at the same time. Test-register
 * bookings are skipped. Complaints older than NOTIFY_FRESH_MIN never page anyone
 * (first run / catch-up must not blast the team with yesterday's backlog).
 */
import { prisma } from '@/lib/prisma'
import openai, { logAiUsage } from '@/lib/openai'
import { detectCountryFromRef } from '@/lib/country-detection'
import { testBookingGuestBlockRefs } from '@/lib/test-bookings'
import { dateInTz, shiftDate, zonedDayStart, DEFAULT_REPORT_TZ } from '@/lib/reports/report-window'
import { getComplaintSettings, routeTeam } from './settings'
import {
  bumpRepeat, findRecentOpenByPhone, hasKindColumn, insertComplaint, isMissingComplaintsTable, sourceKeysExisting, NOT_ALLOWED_TITLE_PREFIX,
  type NewComplaint,
} from './store'
import { normaliseCategory, type ComplaintSeverity, type ComplaintSettings } from './types'
import { notifyPending } from './notify'
import { teBaseRef } from '@/lib/guest-extra-numbers'

const CURSOR_KEY = 'ops_complaints_cursor'
const WA_SEEN_KEY = 'ops_complaints_wa_seen'
const LOCK_KEY = 'ops_complaints_sweep_lock'
const NOTIFY_FRESH_MIN = 180
const WA_BATCH = 120
const WA_LOOKBACK_MIN = 60
const RECHECK_KEY = 'ops_complaints_call_recheck_done'
const RECHECK_DAYS = 14
const RECHECK_BATCH = 20

interface Cursor { callId: string | null; formAt: string | null; waAt: string | null }

async function readJson<T>(key: string, fallback: T): Promise<T> {
  const row = await prisma.systemSetting.findUnique({ where: { key } }).catch(() => null)
  if (!row?.value) return fallback
  try { return { ...fallback, ...JSON.parse(row.value) } as T } catch { return fallback }
}
async function writeJson(key: string, value: unknown): Promise<void> {
  const v = JSON.stringify(value)
  await prisma.systemSetting.upsert({ where: { key }, update: { value: v }, create: { key, value: v } })
}

/** A 4-minute lease so the HTTP cron and the timer don't both pay for the same AI pass. */
async function takeLease(): Promise<boolean> {
  const row = await prisma.systemSetting.findUnique({ where: { key: LOCK_KEY } }).catch(() => null)
  if (row && Number(row.value) > Date.now()) return false
  await writeJson(LOCK_KEY, Date.now() + 4 * 60_000)
  return true
}
async function dropLease(): Promise<void> {
  await writeJson(LOCK_KEY, 0).catch(() => {})
}

function firstRunStart(): Date {
  const today = dateInTz(new Date(), DEFAULT_REPORT_TZ)
  return zonedDayStart(shiftDate(today, -1), DEFAULT_REPORT_TZ)
}

const REF_RE = /^[A-Z]{2,3}[-_]?\d{3,}/i
// An extra guest WhatsApp number's AI-call registration is <REF>~<slot>: file it under the booking.
const cleanRef = (r: string | null | undefined) => (r && REF_RE.test(r.trim()) ? teBaseRef(r.trim()).toUpperCase() : null)

async function bookingInfo(refs: string[]) {
  const map = new Map<string, { country: string | null; lead: string | null; phone: string | null }>()
  const uniq = Array.from(new Set(refs.filter(Boolean)))
  if (!uniq.length) return map
  const rows = await prisma.booking.findMany({
    where: { bookingRef: { in: uniq } },
    select: {
      bookingRef: true, operationCountry: true, contactPhone: true,
      passengers: { select: { name: true, isLead: true }, orderBy: { isLead: 'desc' }, take: 1 },
    },
  })
  for (const b of rows) {
    map.set(b.bookingRef.toUpperCase(), {
      country: b.operationCountry && b.operationCountry !== 'ALL' ? b.operationCountry : null,
      lead: b.passengers[0]?.name ?? null,
      phone: b.contactPhone ?? null,
    })
  }
  return map
}

function decide(s: ComplaintSettings, c: Omit<NewComplaint, 'team' | 'notifyState'>): NewComplaint {
  const team = routeTeam(s, { category: c.category, country: c.country, source: c.source })
  const fresh = Date.now() - c.raisedAt.getTime() < NOTIFY_FRESH_MIN * 60_000
  return { ...c, team: team?.id ?? null, notifyState: fresh && (c.status ?? 'OPEN') !== 'RESOLVED' ? 'pending' : 'skipped' }
}

// ─── 1. AI call alerts ───────────────────────────────────────────────────────

async function sweepCalls(s: ComplaintSettings, cur: Cursor, blocked: Set<string>): Promise<number> {
  const where = cur.callId
    ? { id: { gt: BigInt(cur.callId) } }
    : { created_at: { gte: firstRunStart() } }
  const alerts = await prisma.tbl_te_important_alerts.findMany({ where, orderBy: { id: 'asc' }, take: 300 })
  if (!alerts.length) return 0
  const info = await bookingInfo(alerts.map(a => cleanRef(a.booking_ref) ?? ''))
  let added = 0
  for (const a of alerts) {
    const ref = cleanRef(a.booking_ref)
    if (ref && blocked.has(ref)) continue
    // Guest hasn't tapped "Allow calls" — a call-permission notice, not a complaint.
    if ((a.category ?? '').toLowerCase() === 'calls_not_allowed' || (a.title ?? '').startsWith(NOT_ALLOWED_TITLE_PREFIX)) continue
    const b = ref ? info.get(ref) : undefined
    const sev = (['high', 'medium', 'low'].includes(a.severity) ? a.severity : 'medium') as ComplaintSeverity
    const id = await insertComplaint(decide(s, {
      sourceKey: `call:${a.id}`,
      source: 'AI_CALL',
      bookingRef: ref,
      guestName: a.customer_name ?? b?.lead ?? null,
      phone: b?.phone ?? null,
      country: b?.country ?? (ref ? detectCountryFromRef(ref) : null),
      category: normaliseCategory(a.category),
      severity: sev,
      title: a.title?.trim() || `Complaint on ${(a.call_kind ?? 'AI').replace('_', '-')} call`,
      details: a.details ?? null,
      quote: a.customer_quote ?? null,
      status: (a.status ?? '').toLowerCase() === 'resolved' ? 'RESOLVED' : 'OPEN',
      raisedAt: a.created_at,
    }))
    if (id) added++
  }
  cur.callId = String(alerts[alerts.length - 1].id)
  return added
}

// ─── 2. Feedback forms ───────────────────────────────────────────────────────

const FORM_AREAS = [
  ['accommodationRoom', 'Hotel room', 'hotel'],
  ['accommodationFood', 'Hotel food', 'food'],
  ['restaurantFood', 'Restaurant food', 'food'],
  ['restaurantAmbience', 'Restaurant ambience', 'food'],
  ['transportVehicle', 'Vehicle', 'transport'],
  ['transportDriver', 'Driver', 'driver'],
  ['overallExperience', 'Overall experience', 'general'],
] as const

async function sweepForms(s: ComplaintSettings, cur: Cursor, blocked: Set<string>): Promise<number> {
  const since = cur.formAt ? new Date(cur.formAt) : firstRunStart()
  const forms = await prisma.guestFeedbackForm.findMany({
    where: { submittedAt: { gt: since } },
    orderBy: { submittedAt: 'asc' },
    take: 200,
    include: {
      booking: {
        select: {
          bookingRef: true, operationCountry: true, contactPhone: true,
          passengers: { select: { name: true }, orderBy: { isLead: 'desc' }, take: 1 },
        },
      },
    },
  })
  let added = 0
  for (const f of forms) {
    const ref = f.booking.bookingRef.toUpperCase()
    if (blocked.has(ref)) continue
    const poor = FORM_AREAS.filter(([k]) => f[k] === 'POOR')
    const average = FORM_AREAS.filter(([k]) => f[k] === 'AVERAGE')
    const overall = f.overallExperience
    if (!poor.length && overall !== 'AVERAGE' && overall !== 'POOR') continue

    const severity: ComplaintSeverity = overall === 'POOR' || poor.length >= 2 ? 'high' : poor.length ? 'medium' : 'low'
    const worst = poor.find(p => p[2] !== 'general') ?? poor[0] ?? average.find(p => p[2] !== 'general')
    const ratingLines = FORM_AREAS.filter(([k]) => f[k]).map(([k, label]) => `${label}: ${f[k]}`)
    const id = await insertComplaint(decide(s, {
      sourceKey: `form:${f.id}`,
      source: 'FORM',
      bookingRef: ref,
      guestName: f.clientName ?? f.booking.passengers[0]?.name ?? null,
      phone: f.booking.contactPhone ?? null,
      country: f.booking.operationCountry && f.booking.operationCountry !== 'ALL' ? f.booking.operationCountry : detectCountryFromRef(ref),
      category: worst ? worst[2] : 'general',
      severity,
      title: poor.length
        ? `Rated POOR: ${poor.map(p => p[1]).join(', ')}`
        : `Overall experience rated ${overall}`,
      details: ratingLines.join('\n'),
      quote: f.remarks?.trim() || null,
      raisedAt: f.submittedAt,
    }))
    if (id) added++
  }
  if (forms.length) cur.formAt = forms[forms.length - 1].submittedAt.toISOString()
  return added
}

// ─── 3. WhatsApp chats (AI) ──────────────────────────────────────────────────

const SMALL_TALK = /^(ok(ay)?|k|thanks?|thank you|thx|ty|yes|yeah|yep|no|nope|sure|noted|done|great|nice|good|perfect|hi|hello|hey|good (morning|night|evening|afternoon)|bye|👍|🙏|❤️|😊|👌)[\s!.🙏👍😊]*$/i

interface WaItem { phone: string; ref: string | null; ids: string[]; firstAt: Date; text: string; sender: string | null }

interface AiVerdict {
  i: number
  /** complaint = something went wrong / unhappy; request = asks the team to do something; none = neither. */
  kind?: 'complaint' | 'request' | 'none'
  /** Older answer shape — read when `kind` is missing. */
  complaint?: boolean
  severity?: string; category?: string; title?: string; summary?: string; quote?: string
}

/** The verdict's kind, tolerant of the old {complaint:true|false} shape. */
function verdictKind(v: AiVerdict): 'complaint' | 'request' | null {
  if (v.kind === 'complaint' || v.kind === 'request') return v.kind
  if (v.kind === 'none') return null
  return v.complaint ? 'complaint' : null
}

async function classify(items: WaItem[]): Promise<AiVerdict[]> {
  const prompt = `You review WhatsApp messages that travellers (guests on tours in Vietnam, Sri Lanka, Singapore, Malaysia) sent to the tour operator's operations desk.
For each item decide its KIND:
- "complaint": something went WRONG on our side or the guest is unhappy — a problem, a failure, poor service, a missing/late pick-up ("we are waiting, nobody came"), a bad hotel/room/food/vehicle/driver/guide, a wrong itinerary/booking/name/flight time we sent, a missing service they paid for, being overcharged, no answer from us.
- "request": the guest ASKS the team to do, change, arrange, confirm, send or help with something, and does not say anything went wrong — e.g. "my flight is delayed, please arrange the pickup accordingly", "can you send the driver's number", "when will the driver come", "change my hotel", "add a transfer", "please confirm tomorrow's pickup", "is the speed boat included?", "do I need to tip the driver?", "my flight changed to 15:25" (the plan must be updated), "help me with the airline check-in", "send my vouchers".
- "none": thanks, greetings, confirmations, plain information that needs no action (flight details we asked for, photos, "we reached the hotel"), small talk, messages from drivers/vendors/staff about logistics.
If a message both reports a failure and asks for a fix, it is a "complaint".

Return JSON {"results":[{"i":<index>,"kind":"complaint|request|none","severity":"high|medium|low","category":"hotel|transport|driver|food|activity|schedule|payment|service|general","title":"<max 8 words, English>","summary":"<one or two sentences in English>","quote":"<the guest's key words, original language, max 200 chars>"}]}
Severity: high = safety, guest stranded, missed transfer/flight, very angry, demands refund, or a request needed within hours (pickup today); medium = clear service failure, or a request for the next days; low = mild dissatisfaction, or a request with no time pressure.
Only fill severity/category/title/summary/quote when kind is not "none".

Items:
${items.map((it, i) => `#${i} ${it.sender ? `(${it.sender}) ` : ''}${it.text.slice(0, 1200).replace(/\s+/g, ' ')}`).join('\n')}`

  const res = await openai.chat.completions.create({
    model: 'gpt-4o-mini',
    messages: [
      { role: 'system', content: 'Return only a valid JSON object. No explanations.' },
      { role: 'user', content: prompt },
    ],
    response_format: { type: 'json_object' },
    temperature: 0,
  })
  await logAiUsage({ callType: 'complaint_detect', model: 'gpt-4o-mini', usage: res.usage, source: 'complaints' })
  const parsed = JSON.parse(res.choices[0]?.message?.content ?? '{}') as { results?: AiVerdict[] }
  return Array.isArray(parsed.results) ? parsed.results : []
}

/**
 * Re-read WhatsApp items already filed as complaints and say which are only
 * requests — the "Sort existing WhatsApp items" preview (2026-12-18). Same
 * prompt as the sweep; reads title + summary + the guest's words. Throws on AI
 * failure (nothing is moved then).
 */
export async function classifyFiledKinds(
  rows: { id: string; title: string; details: string | null; quote: string | null }[],
): Promise<Map<string, 'complaint' | 'request' | null>> {
  const out = new Map<string, 'complaint' | 'request' | null>()
  for (let i = 0; i < rows.length; i += 25) {
    const chunk = rows.slice(i, i + 25)
    const verdicts = await classify(chunk.map(r => ({
      phone: '', ref: null, ids: [r.id], firstAt: new Date(), sender: null,
      text: (r.quote || r.details || r.title || '').slice(0, 1200),
    })))
    for (const v of verdicts) {
      const r = chunk[v.i]
      if (r) out.set(r.id, verdictKind(v))
    }
  }
  return out
}

async function sweepWhatsApp(s: ComplaintSettings, cur: Cursor, blocked: Set<string>): Promise<number> {
  if (!s.waDetect.enabled || !process.env.OPENAI_API_KEY) return 0
  const cursorAt = cur.waAt ? new Date(cur.waAt) : firstRunStart()
  const seenDoc = await readJson<{ seen: [string, number][] }>(WA_SEEN_KEY, { seen: [] })
  const seen = new Set(seenDoc.seen.map(x => x[0]))

  const rows = await prisma.whatsAppMessage.findMany({
    where: { direction: 'inbound', createdAt: { gte: new Date(cursorAt.getTime() - WA_LOOKBACK_MIN * 60_000) } },
    orderBy: { createdAt: 'asc' },
    take: 600,
    select: { id: true, phone: true, bookingRef: true, body: true, senderName: true, createdAt: true },
  })
  const fresh = rows.filter(r => !seen.has(r.id)).slice(0, WA_BATCH)
  if (!fresh.length) return 0

  // One item per phone: a guest's three quick lines are one thought.
  const byPhone = new Map<string, WaItem>()
  for (const m of fresh) {
    const body = (m.body ?? '').trim()
    const ref = cleanRef(m.bookingRef)
    if (!body || body.length < 4 || SMALL_TALK.test(body)) continue
    if (ref && blocked.has(ref)) continue
    const it = byPhone.get(m.phone) ?? { phone: m.phone, ref, ids: [], firstAt: m.createdAt, text: '', sender: m.senderName }
    it.ids.push(m.id)
    it.text = it.text ? `${it.text}\n${body}` : body
    it.ref = it.ref ?? ref
    byPhone.set(m.phone, it)
  }
  const items = Array.from(byPhone.values())

  let added = 0
  if (items.length) {
    const info = await bookingInfo(items.map(i => i.ref ?? ''))
    for (let i = 0; i < items.length; i += 25) {
      const chunk = items.slice(i, i + 25)
      const verdicts = await classify(chunk) // throws → cursor not advanced, retried next tick
      // A run that failed on a later chunk is retried whole; what an earlier
      // chunk already filed must not come back as a "repeat" of itself.
      const filed = await sourceKeysExisting(chunk.map(c => `wa:${c.ids[0]}`))
      for (const v of verdicts) {
        const it = chunk[v.i]
        const kind = verdictKind(v)
        if (!it || !kind || filed.has(`wa:${it.ids[0]}`)) continue
        const sev = (['high', 'medium', 'low'].includes(String(v.severity)) ? v.severity : 'medium') as ComplaintSeverity
        const category = normaliseCategory(v.category)
        const prior = await findRecentOpenByPhone(it.phone, category, 12, kind)
        if (prior) {
          await bumpRepeat(prior.id, v.summary || it.text, sev, prior.severity)
          continue
        }
        const b = it.ref ? info.get(it.ref) : undefined
        const decided = decide(s, {
          sourceKey: `wa:${it.ids[0]}`,
          source: 'WHATSAPP',
          bookingRef: it.ref,
          guestName: b?.lead ?? (it.sender && !/^\+?\d[\d\s]+$/.test(it.sender) ? it.sender : null),
          phone: it.phone,
          country: b?.country ?? (it.ref ? detectCountryFromRef(it.ref) : null),
          category,
          severity: sev,
          title: (v.title || (kind === 'request' ? 'WhatsApp request' : 'WhatsApp complaint')).slice(0, 200),
          details: v.summary ?? null,
          quote: (v.quote || it.text).slice(0, 1000),
          raisedAt: it.firstAt,
        })
        // A request is not a complaint: it goes to "Guest requests" and raises no
        // complaint alert (the team answers it in the WhatsApp chat). Until the
        // kind column exists it is filed as before — a complaint, alert included.
        const asRequest = kind === 'request' && await hasKindColumn()
        const id = await insertComplaint(asRequest ? { ...decided, kind: 'request', notifyState: 'skipped' } : decided)
        if (id) added++
      }
    }
  }

  // Advance only after every batch classified.
  const maxAt = fresh[fresh.length - 1].createdAt
  if (maxAt > cursorAt) cur.waAt = maxAt.toISOString()
  const keepFrom = (cur.waAt ? Date.parse(cur.waAt) : Date.now()) - (WA_LOOKBACK_MIN + 30) * 60_000
  const nextSeen: [string, number][] = [
    ...seenDoc.seen.filter(x => x[1] >= keepFrom),
    ...fresh.map(m => [m.id, m.createdAt.getTime()] as [string, number]),
  ].slice(-800)
  await writeJson(WA_SEEN_KEY, { seen: nextSeen })
  return added
}

// ─── 4. AI calls the bot could not analyse ───────────────────────────────────

type RecheckTable = 'feedback' | 'reconfirm' | 'post_tour'
interface RecheckItem {
  key: string; table: RecheckTable; id: bigint; scheduleId: bigint | null; ref: string | null
  at: Date; text: string
}

/** The call bot stores turns as {role:'ai'|'user', text}; ElevenLabs' own shape uses `message`. */
function transcriptText(raw: unknown): string {
  if (!Array.isArray(raw)) return ''
  return raw
    .map((t: { role?: string; text?: string; message?: string }) => {
      const said = String(t?.text ?? t?.message ?? '').trim()
      if (!said) return ''
      return `${t?.role === 'ai' || t?.role === 'agent' ? 'AGENT' : 'GUEST'}: ${said}`
    })
    .filter(Boolean)
    .join('\n')
}

async function classifyCall(it: RecheckItem): Promise<AiVerdict | null> {
  const kind = it.table === 'reconfirm' ? 'pre-trip reconfirmation' : it.table === 'post_tour' ? 'post-tour feedback' : 'daily check-in'
  const res = await openai.chat.completions.create({
    model: 'gpt-4o-mini',
    messages: [
      { role: 'system', content: 'Return only a valid JSON object. No explanations.' },
      {
        role: 'user',
        content: `This is the transcript of an automated ${kind} phone call between a tour operator's AI agent and a guest.
Decide if the GUEST raised a complaint, a problem, a change request or anything urgent the operations team must act on. Never invent — use only what the guest said.
Return JSON {"complaint":true|false,"severity":"high|medium|low","category":"hotel|transport|driver|food|activity|schedule|payment|service|general","title":"<max 8 words, English>","summary":"<what is wrong and what the team should do, 1-2 sentences, English>","quote":"<the guest's own words, max 200 chars>"}
Severity: high = safety, stranded, missed transfer/flight, very angry, refund demand, or a change to dates/flights before the trip; medium = clear service failure; low = mild dissatisfaction.

Transcript:
${it.text.slice(0, 10000)}`,
      },
    ],
    response_format: { type: 'json_object' },
    temperature: 0,
  })
  await logAiUsage({ callType: 'complaint_call_recheck', model: 'gpt-4o-mini', usage: res.usage, bookingRef: it.ref, source: 'complaints' })
  const v = JSON.parse(res.choices[0]?.message?.content ?? '{}') as AiVerdict
  return typeof v?.complaint === 'boolean' ? v : null
}

async function sweepUnanalysedCalls(s: ComplaintSettings, blocked: Set<string>): Promise<number> {
  const since = new Date(Date.now() - RECHECK_DAYS * 86400_000)
  const unanalysed = { raw: { path: '$.source', equals: 'outcome' } } as const
  const pick = { id: true, schedule_id: true, booking_ref: true, transcript: true, created_at: true } as const
  const [fb, rc, pt] = await Promise.all([
    prisma.tbl_te_feedback.findMany({ where: { created_at: { gte: since }, ...unanalysed }, select: pick, orderBy: { id: 'asc' }, take: 200 }),
    prisma.tbl_te_reconfirmation.findMany({ where: { created_at: { gte: since }, ...unanalysed }, select: pick, orderBy: { id: 'asc' }, take: 200 }),
    prisma.tbl_te_post_tour.findMany({ where: { created_at: { gte: since }, ...unanalysed }, select: pick, orderBy: { id: 'asc' }, take: 200 }),
  ])
  const all: RecheckItem[] = [
    ...fb.map(r => ({ r, table: 'feedback' as const })),
    ...rc.map(r => ({ r, table: 'reconfirm' as const })),
    ...pt.map(r => ({ r, table: 'post_tour' as const })),
  ].map(({ r, table }) => ({
    key: `callcheck:${table}:${r.id}`, table, id: r.id, scheduleId: r.schedule_id,
    ref: cleanRef(r.booking_ref), at: r.created_at, text: transcriptText(r.transcript),
  }))

  const doneDoc = await readJson<{ done: string[] }>(RECHECK_KEY, { done: [] })
  const done = new Set(doneDoc.done)
  const filed = await sourceKeysExisting(all.map(i => i.key))
  // Only calls with an actual conversation; the guest must have said something.
  const todo = all
    .filter(i => !done.has(i.key) && !filed.has(i.key) && (i.ref ? !blocked.has(i.ref) : true))
    .filter(i => /GUEST: /.test(i.text))
    .slice(0, RECHECK_BATCH)
  if (!todo.length) return 0

  // The bot's live capture may already have raised an alert for this call —
  // that one arrives through sweepCalls, so don't file it twice.
  const schedIds = todo.map(i => i.scheduleId).filter((x): x is bigint => x !== null)
  const alerted = new Set(
    schedIds.length
      ? (await prisma.tbl_te_important_alerts.findMany({ where: { schedule_id: { in: schedIds } }, select: { schedule_id: true } }))
          .map(a => String(a.schedule_id))
      : [],
  )

  const info = await bookingInfo(todo.map(i => i.ref ?? ''))
  let added = 0
  const nowDone: string[] = []
  try {
    for (const it of todo) {
      if (it.scheduleId !== null && alerted.has(String(it.scheduleId))) { nowDone.push(it.key); continue }
      const v = await classifyCall(it) // throws while AI is unavailable → retried next tick
      nowDone.push(it.key)
      if (!v?.complaint) continue
      const b = it.ref ? info.get(it.ref) : undefined
      const sev = (['high', 'medium', 'low'].includes(String(v.severity)) ? v.severity : 'medium') as ComplaintSeverity
      const id = await insertComplaint(decide(s, {
        sourceKey: it.key,
        source: 'AI_CALL',
        bookingRef: it.ref,
        guestName: b?.lead ?? null,
        phone: b?.phone ?? null,
        country: b?.country ?? (it.ref ? detectCountryFromRef(it.ref) : null),
        category: normaliseCategory(v.category),
        severity: sev,
        title: (v.title || 'Complaint on AI call').slice(0, 200),
        details: [v.summary, '(Found on re-check: the call bot could not analyse this call when it ended.)'].filter(Boolean).join('\n'),
        quote: v.quote ? v.quote.slice(0, 1000) : null,
        raisedAt: it.at,
      }))
      if (id) added++
    }
  } finally {
    if (nowDone.length) await writeJson(RECHECK_KEY, { done: [...doneDoc.done, ...nowDone].slice(-1000) })
  }
  return added
}

// ─── Sweep ───────────────────────────────────────────────────────────────────

export interface SweepResult {
  ready: boolean
  added: { calls: number; forms: number; whatsapp: number; callRecheck: number }
  notified: number
  errors: string[]
  skipped?: string
}

export async function runComplaintSweep(opts: { force?: boolean } = {}): Promise<SweepResult> {
  const out: SweepResult = { ready: true, added: { calls: 0, forms: 0, whatsapp: 0, callRecheck: 0 }, notified: 0, errors: [] }
  try {
    await prisma.$queryRaw`SELECT 1 FROM ops_complaints LIMIT 1`
  } catch (err) {
    if (isMissingComplaintsTable(err)) return { ...out, ready: false, skipped: 'tables not created' }
    throw err
  }
  if (!opts.force && !(await takeLease())) return { ...out, skipped: 'another sweep is running' }

  try {
    const s = await getComplaintSettings()
    const cur = await readJson<Cursor>(CURSOR_KEY, { callId: null, formAt: null, waAt: null })
    const blocked = new Set(await testBookingGuestBlockRefs())

    const step = async (name: keyof SweepResult['added'], fn: () => Promise<number>) => {
      try { out.added[name] = await fn() } catch (err) {
        out.errors.push(`${name}: ${err instanceof Error ? err.message : String(err)}`.slice(0, 300))
      }
    }
    await step('calls', () => sweepCalls(s, cur, blocked))
    await step('forms', () => sweepForms(s, cur, blocked))
    await step('whatsapp', () => sweepWhatsApp(s, cur, blocked))
    if (process.env.OPENAI_API_KEY) await step('callRecheck', () => sweepUnanalysedCalls(s, blocked))
    await writeJson(CURSOR_KEY, cur)

    try { out.notified = await notifyPending(s) } catch (err) {
      out.errors.push(`notify: ${err instanceof Error ? err.message : String(err)}`.slice(0, 300))
    }
  } finally {
    await dropLease()
  }
  return out
}
