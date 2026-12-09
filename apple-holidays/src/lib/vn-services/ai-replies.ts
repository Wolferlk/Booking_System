/**
 * OpenAI reads a supplier's email reply to a booking request and says whether
 * it approves, rejects, partly approves, asks a question or is unclear — per
 * part where it can tell. Pure apart from the API call; applying the answer is
 * done by requests.ts. Vietnamese and English replies.
 */
import openai, { logAiUsage } from '@/lib/openai'
import type { AiDecision, AiVerdict } from './shared'

const MODEL = 'gpt-4o-mini'

/** Cut the quoted original out of a reply — "On … wrote:", "Vào … đã viết:", "From:", "-----Original". */
export function stripQuoted(text: string): string {
  const lines = text.replace(/\r/g, '').split('\n')
  const cut = lines.findIndex(l =>
    /^\s*(On .{4,200} wrote:|Vào .{4,200} đã viết:|-{2,}\s*Original Message|From:\s|Từ:\s|Sent from my|________________)/i.test(l)
    || /^\s*>/.test(l))
  return (cut > 0 ? lines.slice(0, cut) : lines).join('\n').replace(/\n{3,}/g, '\n\n').trim().slice(0, 4000)
}

export async function classifyReply(input: {
  bookingRef: string
  provider: string
  parts: { id: string; title: string; date: string; kind: string }[]
  /** Parts we already cancelled with this supplier — their "noted" is not a rejection. */
  cancelledParts?: { title: string; date: string; kind: string }[]
  replyText: string
  from: string
}): Promise<Omit<AiVerdict, 'messageId' | 'from' | 'at' | 'applied'>> {
  const reply = stripQuoted(input.replyText)
  if (!reply) return { decision: 'UNCLEAR', confidence: 0, confirmationRef: null, reason: 'Empty reply', parts: [] }

  const res = await openai.chat.completions.create({
    model: MODEL,
    temperature: 0,
    response_format: { type: 'json_object' },
    messages: [
      {
        role: 'system',
        content: [
          'You read a supplier\'s email reply to a travel booking request in Vietnam (transport, restaurant, hotel, day cruise or tickets).',
          'The reply may be Vietnamese or English. Vietnamese approval words include: "xác nhận", "đã xác nhận", "OK", "nhận booking", "đồng ý", "đã book", "còn chỗ". Rejection words include: "hết chỗ", "không nhận", "không thể", "full", "huỷ", "từ chối", "sold out".',
          'Decide: CANCEL_ACK (they only acknowledge a cancellation we sent), APPROVED (they accept the booking), REJECTED (they cannot do it), PARTIAL (some parts yes, some no), QUESTION (they ask for something before confirming — e.g. price, pickup time, guest phone), UNCLEAR.',
          'If they give a booking / confirmation code, return it in confirmationRef.',
          'Return JSON: {"decision": "...", "confidence": 0..1, "confirmationRef": string|null, "reason": "one short English sentence", "parts": [{"id": "<part id>", "decision": "APPROVED"|"REJECTED"|"UNKNOWN", "ref": string|null}]}.',
          'Only use part ids from the list. When the reply clearly covers everything, give every part the same decision.',
          'cancelledParts are services WE cancelled. A reply that only acknowledges that cancellation ("đã huỷ", "noted", "received the cancellation") is CANCEL_ACK — never REJECTED — and gives no decision for the parts list.',
        ].join('\n'),
      },
      {
        role: 'user',
        content: JSON.stringify({
          tourCode: input.bookingRef,
          supplier: input.provider,
          parts: input.parts,
          cancelledParts: input.cancelledParts ?? [],
          replyFrom: input.from,
          reply,
        }),
      },
    ],
  })
  await logAiUsage({ callType: 'vn_supplier_reply', model: MODEL, usage: res.usage, bookingRef: input.bookingRef, source: 'vn-services' })

  let parsed: Record<string, unknown> = {}
  try { parsed = JSON.parse(res.choices[0]?.message?.content ?? '{}') } catch { parsed = {} }
  const decisions: AiDecision[] = ['APPROVED', 'REJECTED', 'PARTIAL', 'QUESTION', 'UNCLEAR', 'CANCEL_ACK']
  const decision = decisions.includes(parsed.decision as AiDecision) ? parsed.decision as AiDecision : 'UNCLEAR'
  const ids = new Set(input.parts.map(p => p.id))
  const parts = (Array.isArray(parsed.parts) ? parsed.parts : [])
    .map(p => p as { id?: unknown; decision?: unknown; ref?: unknown })
    .filter(p => typeof p.id === 'string' && ids.has(p.id))
    .map(p => ({
      id: p.id as string,
      decision: (p.decision === 'APPROVED' || p.decision === 'REJECTED' ? p.decision : 'UNKNOWN') as 'APPROVED' | 'REJECTED' | 'UNKNOWN',
      ref: typeof p.ref === 'string' && p.ref.trim() ? p.ref.trim().slice(0, 191) : null,
    }))
  const confidence = Math.max(0, Math.min(1, Number(parsed.confidence) || 0))
  return {
    decision,
    confidence,
    confirmationRef: typeof parsed.confirmationRef === 'string' && parsed.confirmationRef.trim() ? parsed.confirmationRef.trim().slice(0, 191) : null,
    reason: String(parsed.reason ?? '').slice(0, 300),
    parts,
  }
}
