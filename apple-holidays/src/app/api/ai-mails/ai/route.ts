import { NextRequest } from 'next/server'
import { prisma } from '@/lib/prisma'
import openai, { logAiUsage } from '@/lib/openai'
import { buildApiError, buildApiSuccess } from '@/lib/utils'
import { requireMailbox } from '@/lib/mailbox/guard'
import { htmlToText } from '@/lib/mailbox/sync'
import { threadInScope } from '@/lib/ai-mails/server'
import { splitQuoted, type AiMode, type AiSummary } from '@/lib/ai-mails/shared'

export const dynamic = 'force-dynamic'
export const maxDuration = 60

const MODEL = 'gpt-4o'

const REWRITE: Record<Exclude<AiMode, 'draft' | 'summary' | 'custom' | 'translate'>, string> = {
  improve:  'Improve this email: clearer, well structured, professional and warm. Keep every fact, date, number, name and link exactly.',
  shorter:  'Make this email noticeably shorter and more direct. Keep every fact, date, number, name and link exactly.',
  formal:   'Rewrite this email in a more formal, polished business tone. Keep every fact, date, number, name and link exactly.',
  friendly: 'Rewrite this email in a friendlier, warmer tone while staying professional. Keep every fact, date, number, name and link exactly.',
  grammar:  'Fix only spelling, grammar and punctuation. Do not change the wording or tone otherwise.',
}

interface AiBody {
  threadId?: string
  mode?: AiMode
  text?: string
  instruction?: string
  language?: string
}

/** Text of a stored message without the quoted history underneath. */
function messageText(m: { bodyHtml: string; bodyText: string }): string {
  if (m.bodyHtml) {
    const { main } = splitQuoted(m.bodyHtml)
    const t = htmlToText(main || m.bodyHtml)
    if (t.trim()) return t
  }
  return m.bodyText ?? ''
}

/**
 * AI help for the AI Mails composer. Never sends anything: it returns text the
 * desk reviews and edits in the composer, or a summary of the conversation.
 */
export async function POST(req: NextRequest) {
  const gate = await requireMailbox('use')
  if ('error' in gate) return gate.error
  if (!process.env.OPENAI_API_KEY?.trim()) return buildApiError('AI is not configured on this server (no OpenAI key).', 503)

  const body = await req.json().catch(() => null) as AiBody | null
  if (!body?.threadId || !body.mode) return buildApiError('threadId and mode are required')
  const mode = body.mode

  const thread = await prisma.mailThread.findUnique({
    where: { id: body.threadId },
    select: {
      subject: true, bookingRef: true, operationCountry: true, mailboxUser: true,
      messages: { orderBy: { sentAt: 'desc' }, take: 10, select: { direction: true, fromName: true, fromAddress: true, sentAt: true, bodyHtml: true, bodyText: true } },
    },
  })
  if (!thread || !threadInScope(gate.actor, thread.operationCountry)) return buildApiError('Mail not found', 404)

  const booking = thread.bookingRef
    ? await prisma.booking.findUnique({
        where: { bookingRef: thread.bookingRef },
        select: {
          bookingRef: true, agent: true, arrivalDate: true, departureDate: true, paxAdults: true, paxChildren: true,
          passengers: { where: { isLead: true }, select: { name: true }, take: 1 },
        },
      })
    : null

  const day = (d: Date) => d.toISOString().slice(0, 10)
  const bookingLine = booking
    ? `Booking ${booking.bookingRef}: lead guest ${booking.passengers[0]?.name ?? 'unknown'}, agent ${booking.agent ?? 'n/a'}, ` +
      `${day(booking.arrivalDate)} → ${day(booking.departureDate)}, ${booking.paxAdults} adult(s) ${booking.paxChildren} child(ren).`
    : 'No booking is attached to this thread.'

  const history = thread.messages.slice().reverse().map(m => {
    const who = m.direction === 'OUT' ? `US (Apple Holidays${m.fromName ? `, ${m.fromName}` : ''})` : `${m.fromName || m.fromAddress} <${m.fromAddress}>`
    return `--- ${who} · ${m.sentAt.toISOString().slice(0, 16).replace('T', ' ')} UTC ---\n${messageText(m).slice(0, 3000)}`
  }).join('\n\n')

  const context = `Thread subject: ${thread.subject}\n${bookingLine}\n\nConversation (oldest first):\n${history || '(no messages stored)'}`
  const signer = gate.actor.name || 'Apple Holidays'

  const base =
    'You are an assistant for the Apple Holidays operations desk (a destination management company for Vietnam, Sri Lanka, Singapore and Malaysia tours). ' +
    'You write emails to guests, travel agents and suppliers. Never invent facts, prices, times, confirmations or promises that are not in the conversation; ' +
    'where something is unknown, write a clear placeholder in square brackets like [time]. Output plain text only, no markdown, no subject line.'

  try {
    if (mode === 'summary') {
      const res = await openai.chat.completions.create({
        model: MODEL, temperature: 0.2, max_tokens: 600, response_format: { type: 'json_object' },
        messages: [
          { role: 'system', content: `${base}\nReturn JSON: {"summary": string[] (2-5 short bullets of what happened), "sentiment": "positive"|"neutral"|"concerned"|"urgent", "needsReply": boolean (true when the other side is waiting on us), "nextStep": string (one sentence, what the desk should do next), "asks": string[] (open questions or requests from them, may be empty)}` },
          { role: 'user', content: context },
        ],
      })
      await logAiUsage({ callType: 'ai_mails_summary', model: MODEL, usage: res.usage, bookingRef: thread.bookingRef, source: 'ai-mails' })
      const j = JSON.parse(res.choices[0]?.message?.content ?? '{}') as Partial<AiSummary>
      const sentiments = ['positive', 'neutral', 'concerned', 'urgent'] as const
      const summary: AiSummary = {
        summary: Array.isArray(j.summary) ? j.summary.map(String).slice(0, 6) : [],
        sentiment: sentiments.includes(j.sentiment as never) ? j.sentiment as AiSummary['sentiment'] : 'neutral',
        needsReply: j.needsReply === true,
        nextStep: String(j.nextStep ?? ''),
        asks: Array.isArray(j.asks) ? j.asks.map(String).slice(0, 6) : [],
      }
      return buildApiSuccess({ summary })
    }

    const draft = String(body.text ?? '').trim()
    let task: string
    if (mode === 'draft') {
      task = `Write the reply we should send next in this thread, answering their latest message. ` +
        `Start with a greeting to the right person, end with "Best regards,\\n${signer}\\nApple Holidays".` +
        (draft ? `\nUse these notes from the desk as the content to convey:\n${draft}` : '') +
        (body.instruction?.trim() ? `\nExtra instruction: ${body.instruction.trim()}` : '')
    } else {
      if (!draft) return buildApiError('Write something first — the AI edits the text in the box.')
      if (mode === 'custom') {
        if (!body.instruction?.trim()) return buildApiError('Tell the AI what to change.')
        task = `Edit the email draft below following this instruction: ${body.instruction.trim()}\nKeep every fact, date, number, name and link unless the instruction says otherwise.`
      } else if (mode === 'translate') {
        task = `Translate the email draft below into ${(body.language || 'English').slice(0, 40)}. Keep names, booking references, dates and links unchanged.`
      } else {
        task = REWRITE[mode as keyof typeof REWRITE]
        if (!task) return buildApiError('Unknown AI action')
      }
      task += `\n\nDRAFT:\n${draft}`
    }

    const res = await openai.chat.completions.create({
      model: MODEL, temperature: mode === 'grammar' ? 0 : 0.4, max_tokens: 1200, response_format: { type: 'json_object' },
      messages: [
        { role: 'system', content: `${base}\nReturn JSON: {"text": string (the full email body), "note": string (one short line on what you changed or any placeholder the desk must fill, or "")}` },
        { role: 'user', content: `${context}\n\nTASK:\n${task}` },
      ],
    })
    await logAiUsage({ callType: `ai_mails_${mode}`, model: MODEL, usage: res.usage, bookingRef: thread.bookingRef, source: 'ai-mails' })
    const j = JSON.parse(res.choices[0]?.message?.content ?? '{}') as { text?: unknown; note?: unknown }
    const text = String(j.text ?? '').trim()
    if (!text) return buildApiError('The AI returned nothing — try again.', 502)
    return buildApiSuccess({ text, note: String(j.note ?? '').trim() })
  } catch (err) {
    return buildApiError(`AI failed: ${err instanceof Error ? err.message.slice(0, 200) : 'unknown error'}`, 502)
  }
}
