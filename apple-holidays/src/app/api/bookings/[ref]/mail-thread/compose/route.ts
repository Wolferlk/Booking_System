/**
 * GET /api/bookings/[ref]/mail-thread/compose?email=<id>
 *
 * Everything the "reply in thread" composer needs, in one round trip: the
 * subject, whether the reply can be threaded by headers (and why not), the
 * people on the thread with the ones left out and why, ready-made To/Cc lines,
 * the always-copied team, and the agenda / booking blocks the desk can drop in.
 */
import { buildApiError, buildApiSuccess } from '@/lib/utils'
import { threadContext } from '@/lib/booking-mail-thread/guard'
import {
  agendaHtml, bookingHtml, readEmail, replySubject, signatureHtml, threadHeaders, threadPeople,
} from '@/lib/booking-mail-thread/server'
import { alwaysCcAddresses, getMailTestMode, internalRecipients, matchAgentForBooking, agentAddresses } from '@/lib/mailbox/resolve'
import { mailboxSenderAddress, normaliseAddresses } from '@/lib/mailbox/send'

export const dynamic = 'force-dynamic'

export async function GET(req: Request, { params }: { params: { ref: string } }) {
  const ctx = await threadContext(params.ref)
  if ('error' in ctx) return ctx.error
  if (ctx.erpError) return buildApiError(ctx.erpError, 503)

  const id = Number(new URL(req.url).searchParams.get('email'))
  if (!ctx.emails.some(e => e.id === id)) return buildApiError('That email does not belong to this booking', 404)
  const email = await readEmail(id).catch(() => null)
  if (!email) return buildApiError('The email could not be read', 404)

  const [headers, internal, locked, testMode, match] = await Promise.all([
    threadHeaders(email),
    internalRecipients(),
    alwaysCcAddresses(),
    getMailTestMode(),
    matchAgentForBooking(ctx.booking).catch(() => ({ agent: null })),
  ])
  const { people, leftOut } = threadPeople(headers, ctx.emails)
  const agent = agentAddresses((match as { agent: Parameters<typeof agentAddresses>[0] }).agent ?? null)
  const agentTo = agent.to.length ? agent.to : normaliseAddresses([ctx.booking.agentEmail])

  // Reply goes back to whoever wrote the email; everyone else on it is copied.
  const first = people.find(p => p.role === 'from') ?? people[0]
  const suggestedTo = first ? [first.email] : agentTo.slice(0, 1)
  const lockedKeys = new Set(locked.map(e => e.toLowerCase()))
  const suggestedCc = people
    .filter(p => p.email !== first?.email && p.role !== 'sender')
    .map(p => p.email)
    .filter(e => !lockedKeys.has(e))

  return buildApiSuccess({
    subject: replySubject(headers.subject || email.subject),
    threaded: headers.ok,
    threadNote: headers.ok ? null : headers.error,
    people,
    leftOut,
    agentTo,
    suggestedTo,
    suggestedCc,
    lockedCc: locked,
    internal: internal.map(r => ({ email: r.email, name: r.name, alwaysCc: r.alwaysCc })),
    testMode,
    sender: mailboxSenderAddress(),
    you: { name: ctx.actor.name, email: ctx.actor.email },
    snippets: {
      agenda: agendaHtml(ctx.booking),
      booking: bookingHtml(ctx.booking),
      signature: signatureHtml(ctx.actor),
    },
    agendaItems: ctx.booking.tourAgenda?.items.length ?? 0,
  })
}
