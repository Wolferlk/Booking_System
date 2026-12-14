/**
 * Tour Missing Details — reading replies with AI.
 *
 * When the guest or agent answers the missing-details mail, the reply lands in
 * the same Graph conversation. This:
 *
 *   1. pulls new replies into the Mail Box thread (mailbox/sync.ts — idempotent);
 *   2. hands each new reply to GPT-4o together with the booking's context
 *      (travel dates, the stays that need a name with their ids, the flights
 *      already on file, what is missing). Image attachments (e-ticket photos)
 *      go in as images, PDF tickets as their text;
 *   3. auto mode + confidence ≥ the Settings threshold → applyDetails() writes it
 *      to THIS booking (fill blanks only) and a thank-you goes back in the thread;
 *      otherwise the extraction waits on the page as a suggestion for one click.
 *
 * A reply is processed once (its message id is remembered in the booking's state).
 */
import openai, { logAiUsage } from '@/lib/openai'
import { prisma } from '@/lib/prisma'
import { getGraphToken } from '@/lib/mail-processor'
import { syncThreadReplies } from '@/lib/mailbox/sync'
import { mailboxSenderAddress } from '@/lib/mailbox/send'
import { extractTextFromPdf } from '@/lib/parsers/pdf-parser'
import { loadMdBooking, detectFor, extraNumbersOf, type MdBooking } from './collect'
import { applyDetails, hasAnyDetail, sanitiseDetails } from './apply'
import { sendAck } from './outreach'
import { event, getMdConfig, getOutreachState, listOutreachRefs, mutateOutreachState } from './store'
import { ymd, type AiSuggestion, type ExtractedDetails, type MissingDetailsConfig, type MissingItem } from './shared'

const MAX_IMAGE_BYTES = 5 * 1024 * 1024
const MAX_PDF_BYTES = 8 * 1024 * 1024

/** Cut the quoted history our own mail adds under a reply. */
export function stripQuoted(text: string): string {
  const lines = String(text ?? '').split(/\r?\n/)
  const stop = lines.findIndex(l =>
    /^\s*(From|De|Von):\s/i.test(l) ||
    /^\s*On .{4,120} wrote:\s*$/i.test(l) ||
    /^\s*-{2,}\s*Original Message\s*-{2,}/i.test(l) ||
    /^\s*_{8,}\s*$/.test(l) ||
    /^\s*Sent from my /i.test(l))
  return (stop > 0 ? lines.slice(0, stop) : lines).join('\n').trim().slice(0, 6000)
}

interface Attachment { name: string; contentType: string; contentBytes: string; size: number }

async function fetchAttachments(mailboxUser: string, graphId: string): Promise<{ images: { mime: string; b64: string; name: string }[]; pdfText: string[] }> {
  const out = { images: [] as { mime: string; b64: string; name: string }[], pdfText: [] as string[] }
  try {
    const token = await getGraphToken()
    const res = await fetch(
      `https://graph.microsoft.com/v1.0/users/${encodeURIComponent(mailboxUser)}/messages/${encodeURIComponent(graphId)}/attachments`,
      { headers: { Authorization: `Bearer ${token}` } },
    )
    if (!res.ok) return out
    const j = await res.json() as { value?: (Attachment & { '@odata.type'?: string; isInline?: boolean })[] }
    for (const a of j.value ?? []) {
      if (a['@odata.type'] && !a['@odata.type'].includes('fileAttachment')) continue
      const mime = String(a.contentType ?? '').toLowerCase()
      if (mime.startsWith('image/') && a.size <= MAX_IMAGE_BYTES && out.images.length < 3) {
        // Tiny inline images are signatures / logos, not tickets.
        if (a.isInline && a.size < 25_000) continue
        out.images.push({ mime, b64: a.contentBytes, name: a.name })
      } else if ((mime === 'application/pdf' || /\.pdf$/i.test(a.name)) && a.size <= MAX_PDF_BYTES && out.pdfText.length < 2) {
        const text = await extractTextFromPdf(Buffer.from(a.contentBytes, 'base64')).catch(() => '')
        if (text.trim()) out.pdfText.push(`[${a.name}]\n${text.slice(0, 5000)}`)
      }
    }
  } catch { /* attachments are a bonus */ }
  return out
}

function context(b: MdBooking, missing: MissingItem[]) {
  return {
    bookingRef: b.bookingRef,
    leadGuest: b.passengers[0]?.name ?? null,
    agent: b.agent,
    agentEmail: b.agentEmail,
    tripStart: ymd(b.arrivalDate),
    tripEnd: ymd(b.departureDate),
    destination: b.tourDestination,
    stillMissing: missing.map(m => ({ item: m.key, detail: m.detail, ...(m.stayId ? { stayId: m.stayId, city: m.city, checkIn: m.checkIn, checkOut: m.checkOut } : {}) })),
    flightsAlreadyOnFile: b.flights.map(f => ({ flightNo: f.flightNo, date: ymd(f.date), from: f.fromApt, to: f.toApt })),
    staysWithoutHotelName: missing.filter(m => m.key === 'own_hotel').map(m => ({ stayId: m.stayId, city: m.city, checkIn: m.checkIn, checkOut: m.checkOut })),
  }
}

export interface AiExtraction { details: ExtractedDetails; confidence: number; summary: string; unrelated: boolean }

/** GPT-4o reads one reply (+ ticket images / PDF text). Never throws. */
export async function extractFromReply(
  b: MdBooking, missing: MissingItem[], text: string, from: string,
  att: { images: { mime: string; b64: string }[]; pdfText: string[] } = { images: [], pdfText: [] },
): Promise<AiExtraction> {
  const empty: AiExtraction = { details: {}, confidence: 0, summary: 'Nothing could be read', unrelated: true }
  const system =
    'You read a reply email sent to a tour operator that asked for missing travel details of ONE booking. ' +
    'Extract ONLY details that the reply actually states for this booking: the guest\'s email, the guest\'s mobile/WhatsApp number (with country code if given), ' +
    'flight segments (flight number, date YYYY-MM-DD, from/to airport as IATA code when obvious, departure/arrival time HH:MM 24h, airline, and whether it is the arrival into the trip, the departure from it, or other), ' +
    'and the names of hotels the guest booked themselves for the listed stays (match each to its stayId by city and dates). ' +
    'NEVER invent or guess values. Ignore email signatures, disclaimers, the sender\'s own contact details (they are usually the travel agent, not the guest) unless the text clearly says they are the guest\'s, ' +
    'and ignore any quoted earlier message. If a year is not written, use the year of the trip dates. ' +
    'Return JSON: {"guestEmail":string|null,"guestPhone":string|null,"flights":[{"flightNo","date","fromApt","depTime","toApt","arrTime","airline","direction"}],' +
    '"hotels":[{"stayId","hotel","address","phone"}],"confidence":0..1,"summary":"one short sentence of what the reply says","unrelated":boolean}. ' +
    'confidence = how sure you are that every extracted value is exactly right and belongs to this booking. unrelated=true when the reply gives none of the requested details (e.g. "will send later", out-of-office).'
  const userText =
    `BOOKING CONTEXT:\n${JSON.stringify(context(b, missing))}\n\nREPLY FROM: ${from}\n\nREPLY TEXT:\n${text || '(empty)'}` +
    (att.pdfText.length ? `\n\nATTACHED PDF TEXT:\n${att.pdfText.join('\n\n')}` : '') +
    (att.images.length ? `\n\n${att.images.length} image attachment(s) follow (likely e-tickets).` : '')
  try {
    const content = att.images.length
      ? [{ type: 'text' as const, text: userText }, ...att.images.map(i => ({ type: 'image_url' as const, image_url: { url: `data:${i.mime};base64,${i.b64}`, detail: 'high' as const } }))]
      : userText
    const res = await openai.chat.completions.create({
      model: 'gpt-4o',
      temperature: 0,
      max_tokens: 900,
      response_format: { type: 'json_object' },
      messages: [{ role: 'system', content: system }, { role: 'user', content }],
    })
    await logAiUsage({ callType: 'missing_details_reply', model: 'gpt-4o', usage: res.usage, bookingRef: b.bookingRef, source: 'auto' })
    const j = JSON.parse(res.choices[0]?.message?.content ?? '{}') as Record<string, unknown>
    const details = sanitiseDetails(j)
    // Only stays that really are waiting for a name.
    const open = new Set(missing.filter(m => m.key === 'own_hotel').map(m => m.stayId))
    details.hotels = (details.hotels ?? []).filter(h => open.has(h.stayId))
    const conf = Number(j.confidence)
    return {
      details,
      confidence: Number.isFinite(conf) ? Math.max(0, Math.min(1, conf)) : 0,
      summary: String(j.summary ?? '').slice(0, 300) || 'Reply read',
      unrelated: j.unrelated === true && !hasAnyDetail(details),
    }
  } catch (err) {
    return { ...empty, summary: `AI could not read the reply: ${err instanceof Error ? err.message.slice(0, 160) : 'error'}` }
  }
}

export function describeDetails(d: ExtractedDetails): string {
  const parts: string[] = []
  if (d.guestEmail) parts.push(`email ${d.guestEmail}`)
  if (d.guestPhone) parts.push(`phone ${d.guestPhone}`)
  for (const f of d.flights ?? []) parts.push(`flight ${f.flightNo} ${f.date}`)
  for (const h of d.hotels ?? []) parts.push(`hotel ${h.hotel}`)
  return parts.join(', ') || 'nothing'
}

export interface ReplyRunResult { ref: string; newReplies: number; applied: number; suggested: number; errors: string[] }

/** Read and act on every new reply of one booking's thread. */
export async function processBookingReplies(ref: string, cfg?: MissingDetailsConfig, by: string | null = null): Promise<ReplyRunResult> {
  const conf = cfg ?? await getMdConfig()
  const out: ReplyRunResult = { ref, newReplies: 0, applied: 0, suggested: 0, errors: [] }
  const state = await getOutreachState(ref)
  if (!state?.threadId) return out

  try { await syncThreadReplies(state.threadId) } catch (err) {
    out.errors.push(`sync: ${err instanceof Error ? err.message : String(err)}`)
    return out
  }
  const done = new Set(state.processedReplyIds)
  const ours = (state.mailboxUser || mailboxSenderAddress()).toLowerCase()
  const replies = await prisma.mailThreadMessage.findMany({
    where: { threadId: state.threadId, direction: 'IN' },
    orderBy: { sentAt: 'asc' },
    select: { id: true, graphId: true, fromAddress: true, fromName: true, bodyText: true, hasAttachments: true, sentAt: true },
  })
  const fresh = replies.filter(r => !done.has(r.id) && r.fromAddress.toLowerCase() !== ours)
  if (!fresh.length) return out

  for (const r of fresh) {
    out.newReplies++
    // Claim the message first, so a parallel sweep never reads it twice.
    const claimed = await mutateOutreachState(ref, s => s.processedReplyIds.includes(r.id) ? null : ({
      ...s, processedReplyIds: [...s.processedReplyIds, r.id], replies: s.replies + 1,
    })).catch(() => null)
    if (!claimed) continue

    const b = await loadMdBooking(ref)
    if (!b) break
    const { missing } = detectFor(b, conf, await extraNumbersOf(ref))
    const from = `${r.fromName ? `${r.fromName} ` : ''}<${r.fromAddress}>`

    if (!conf.replyAi.enabled) {
      await mutateOutreachState(ref, s => ({ ...s, events: [...s.events, event('reply', `Reply from ${from} (AI reading is off)`, null)] }))
      continue
    }
    const att = r.hasAttachments && r.graphId ? await fetchAttachments(state.mailboxUser || mailboxSenderAddress(), r.graphId) : { images: [], pdfText: [] }
    const ai = await extractFromReply(b, missing, stripQuoted(r.bodyText), from, att)

    if (!hasAnyDetail(ai.details)) {
      await mutateOutreachState(ref, s => ({ ...s, events: [...s.events, event('reply', `Reply from ${from}: ${ai.summary} — no details to apply`, null)] }))
      continue
    }

    const auto = conf.replyAi.mode === 'auto' && ai.confidence >= conf.replyAi.minConfidence
    if (auto) {
      const res = await applyDetails(ref, ai.details, 'email-ai', null, `from ${r.fromAddress}`)
      out.applied += res.applied.length
      const suggestion: AiSuggestion = {
        id: r.id, at: new Date().toISOString(), from, messageId: r.id, details: ai.details,
        confidence: ai.confidence, summary: ai.summary, status: 'applied', decidedBy: 'AI (auto)', decidedAt: new Date().toISOString(),
        result: [...res.applied, ...res.skipped.map(s => `skipped: ${s}`)].join(' · ').slice(0, 1000),
      }
      await mutateOutreachState(ref, s => ({
        ...s,
        suggestions: [...s.suggestions, suggestion],
        events: [...s.events,
          event('reply', `Reply from ${from}: ${ai.summary}`, null),
          event('ai-applied', res.applied.length
            ? `AI applied (${Math.round(ai.confidence * 100)}%): ${res.applied.join('; ')}${res.skipped.length ? ` · skipped: ${res.skipped.join('; ')}` : ''}`
            : `AI found ${describeDetails(ai.details)} but nothing could be applied: ${res.skipped.join('; ')}`, 'AI', res.applied.length > 0)],
      }))
      if (res.applied.length) await sendAck(ref, res.filled, 'AI').catch(() => false)
    } else {
      out.suggested++
      const suggestion: AiSuggestion = {
        id: r.id, at: new Date().toISOString(), from, messageId: r.id, details: ai.details,
        confidence: ai.confidence, summary: ai.summary, status: 'pending',
      }
      await mutateOutreachState(ref, s => ({
        ...s,
        suggestions: [...s.suggestions, suggestion],
        events: [...s.events,
          event('reply', `Reply from ${from}: ${ai.summary}`, null),
          event('ai-suggested', `AI read ${describeDetails(ai.details)} (${Math.round(ai.confidence * 100)}%) — waiting for review`, 'AI')],
      }))
    }
  }
  void by
  return out
}

/** Staff decision on a queued suggestion. */
export async function decideSuggestion(ref: string, id: string, decision: 'apply' | 'dismiss', actor: { id: string; name: string }, edited?: ExtractedDetails): Promise<{ applied: string[]; skipped: string[] }> {
  const state = await getOutreachState(ref)
  const sug = state?.suggestions.find(s => s.id === id)
  if (!sug) throw new Error('Suggestion not found')
  if (sug.status !== 'pending') throw new Error(`Already ${sug.status}`)
  let applied: string[] = []
  let skipped: string[] = []
  if (decision === 'apply') {
    const res = await applyDetails(ref, edited ? sanitiseDetails(edited) : sug.details, 'staff', actor, `AI suggestion from ${sug.from}`)
    applied = res.applied; skipped = res.skipped
    if (res.applied.length) await sendAck(ref, res.filled, actor.name).catch(() => false)
  }
  await mutateOutreachState(ref, s => ({
    ...s,
    suggestions: s.suggestions.map(x => x.id === id ? {
      ...x, status: decision === 'apply' ? 'applied' : 'dismissed', decidedBy: actor.name, decidedAt: new Date().toISOString(),
      result: [...applied, ...skipped.map(k => `skipped: ${k}`)].join(' · ').slice(0, 1000) || null,
    } : x),
    events: [...s.events, event(decision === 'apply' ? 'staff-applied' : 'ai-suggested',
      decision === 'apply' ? `Applied AI suggestion: ${applied.join('; ') || 'nothing new'}` : 'AI suggestion dismissed', actor.name)],
  }))
  return { applied, skipped }
}

/**
 * Sweep: every contacted booking whose trip has not ended, not resolved long
 * ago. Bounded per run.
 */
export async function sweepReplies(limit = 60): Promise<{ bookings: number; newReplies: number; applied: number; suggested: number }> {
  const cfg = await getMdConfig()
  const refs = await listOutreachRefs()
  const tot = { bookings: 0, newReplies: 0, applied: 0, suggested: 0 }
  if (!refs.length) return tot
  const live = await prisma.booking.findMany({
    where: { bookingRef: { in: refs }, departureDate: { gte: new Date(Date.now() - 86_400_000) }, status: { notIn: ['CANCELLED', 'PENDING_CANCELLATION'] as never[] } },
    select: { bookingRef: true },
    orderBy: { arrivalDate: 'asc' },
    take: limit,
  })
  for (const { bookingRef } of live) {
    try {
      const r = await processBookingReplies(bookingRef, cfg)
      tot.bookings++
      tot.newReplies += r.newReplies
      tot.applied += r.applied
      tot.suggested += r.suggested
    } catch (err) {
      console.warn(`[missing-details] reply sweep ${bookingRef}:`, err instanceof Error ? err.message : err)
    }
  }
  return tot
}
