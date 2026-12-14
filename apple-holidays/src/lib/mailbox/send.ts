import { getGraphToken } from '@/lib/mail-processor'
import { brandGuard } from '@/lib/customer-branding-server'

/**
 * Mail Box's sender.
 *
 * The rest of the system posts to Graph's `/sendMail`, which is fire-and-forget:
 * it returns 202 and nothing else. That is fine for a confirmation nobody
 * expects a reply to, and useless here — without a `conversationId` there is no
 * way to recognise the agent's answer when it arrives.
 *
 * So this sends in two steps instead:
 *
 *   1. `POST /users/{sender}/messages`      → creates a draft, returns its
 *                                             `conversationId` + `internetMessageId`
 *   2. `POST /users/{sender}/messages/{id}/send`
 *
 * Both handles are captured from the draft in step 1 because sending moves the
 * message to Sent Items under a *new* message id — the thread keys are the only
 * two identifiers that survive the move, and they are what `sync.ts` filters on.
 */

const SENDER_EMAIL = process.env.Outlookmail_USERNAME ?? 'confirm.booking@aahaas.com'

export function mailboxSenderAddress(): string {
  return SENDER_EMAIL
}

export interface TrackedAttachment {
  name: string
  contentType: string
  buffer: Buffer
}

export interface TrackedSendOptions {
  to: string[]
  cc?: string[]
  bcc?: string[]
  subject: string
  bodyHtml: string
  attachments?: TrackedAttachment[]
  /** Set on the outgoing message so an agent's client threads the reply to us. */
  replyTo?: string
  /** Who reads it, for the white-label switch. Default 'agent' (Mail Box). */
  audience?: 'guest' | 'agent'
}

export interface TrackedSendResult {
  conversationId: string | null
  internetMessageId: string | null
  graphMessageId: string | null
  mailboxUser: string
  to: string[]
  cc: string[]
}

const recip = (addr: string) => ({ emailAddress: { address: addr } })

/** Trims, drops blanks and non-addresses, and de-duplicates case-insensitively. */
export function normaliseAddresses(list: (string | null | undefined)[]): string[] {
  const seen = new Set<string>()
  const out: string[] = []
  for (const raw of list) {
    const addr = raw?.trim()
    if (!addr || !addr.includes('@')) continue
    const key = addr.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    out.push(addr)
  }
  return out
}

export async function sendTrackedMail(opts: TrackedSendOptions): Promise<TrackedSendResult> {
  const to  = normaliseAddresses(opts.to)
  if (to.length === 0) throw new Error('At least one "To" recipient is required')

  // A CC that duplicates a To line is noise on the recipient's header and, worse,
  // makes the reply-all look wrong. To wins.
  const toKeys = new Set(to.map(a => a.toLowerCase()))
  const cc  = normaliseAddresses(opts.cc  ?? []).filter(a => !toKeys.has(a.toLowerCase()))
  const ccKeys = new Set(cc.map(a => a.toLowerCase()))
  const bcc = normaliseAddresses(opts.bcc ?? []).filter(a => !toKeys.has(a.toLowerCase()) && !ccKeys.has(a.toLowerCase()))

  const token = await getGraphToken()
  const base  = `https://graph.microsoft.com/v1.0/users/${encodeURIComponent(SENDER_EMAIL)}`
  // Mail Box writes to agents: rewritten only when "also hide from agents" is on.
  const guard = await brandGuard('email', opts.audience ?? 'agent')

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const draft: Record<string, any> = {
    subject: guard.text(opts.subject),
    body: { contentType: 'HTML', content: guard.html(opts.bodyHtml) },
    toRecipients: to.map(recip),
    ...(cc.length  ? { ccRecipients:  cc.map(recip) }  : {}),
    ...(bcc.length ? { bccRecipients: bcc.map(recip) } : {}),
    ...(opts.replyTo ? { replyTo: [recip(opts.replyTo)] } : {}),
  }

  if (opts.attachments?.length) {
    draft.attachments = opts.attachments.map(att => ({
      '@odata.type': '#microsoft.graph.fileAttachment',
      name:          guard.file(att.name),
      contentType:   att.contentType,
      contentBytes:  Buffer.from(att.buffer).toString('base64'),
    }))
  }

  const createRes = await fetch(`${base}/messages`, {
    method:  'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body:    JSON.stringify(draft),
  })

  if (!createRes.ok) {
    const err = await createRes.text()
    throw new Error(`Graph create draft ${createRes.status}: ${err.slice(0, 400)}`)
  }

  const created = await createRes.json() as {
    id?: string
    conversationId?: string
    internetMessageId?: string
  }

  const messageId = created.id
  if (!messageId) throw new Error('Graph accepted the draft but returned no message id')

  const sendRes = await fetch(`${base}/messages/${messageId}/send`, {
    method:  'POST',
    headers: { Authorization: `Bearer ${token}` },
  })

  if (!sendRes.ok) {
    const err = await sendRes.text()
    // Best-effort cleanup: an unsent draft left in the mailbox is confusing
    // clutter, and it is never the thing the operator asked for.
    await fetch(`${base}/messages/${messageId}`, {
      method: 'DELETE', headers: { Authorization: `Bearer ${token}` },
    }).catch(() => {})
    throw new Error(`Graph send ${sendRes.status}: ${err.slice(0, 400)}`)
  }

  return {
    conversationId:    created.conversationId    ?? null,
    internetMessageId: created.internetMessageId ?? null,
    graphMessageId:    messageId,
    mailboxUser:       SENDER_EMAIL,
    to,
    cc,
  }
}

/** The conversation could not be found or replied to — nothing was sent. */
export class ThreadUnavailableError extends Error {}

export interface ThreadReplyOptions {
  conversationId: string
  mailboxUser?: string | null
  to: string[]
  cc?: string[]
  /** Our new message. The quoted history Outlook adds is kept underneath. */
  bodyHtml: string
  /** Who reads it, for the white-label switch. Default 'agent' (Mail Box). */
  audience?: 'guest' | 'agent'
}

/**
 * Send a message INTO an existing conversation, so the supplier sees one
 * thread for everything (request, more services, cancellation):
 *
 *   1. find the newest message of the conversation (any direction);
 *   2. `createReplyAll` on it → a draft with "RE:", the thread headers and the
 *      quoted history;
 *   3. put our HTML on top, set To / CC exactly as given, send.
 *
 * Steps 1–2 failing throw ThreadUnavailableError (nothing sent — the caller may
 * start a new thread instead). A failure at the send step throws a plain Error.
 */
export async function replyInConversation(opts: ThreadReplyOptions): Promise<TrackedSendResult> {
  const to = normaliseAddresses(opts.to)
  if (to.length === 0) throw new Error('At least one "To" recipient is required')
  const toKeys = new Set(to.map(a => a.toLowerCase()))
  const cc = normaliseAddresses(opts.cc ?? []).filter(a => !toKeys.has(a.toLowerCase()))

  const mailboxUser = opts.mailboxUser || SENDER_EMAIL
  const token = await getGraphToken()
  const base = `https://graph.microsoft.com/v1.0/users/${encodeURIComponent(mailboxUser)}`
  const auth = { Authorization: `Bearer ${token}` }
  const guard = await brandGuard('email', opts.audience ?? 'agent')

  // 1. newest message in the conversation (no $orderby — Graph refuses it with this filter)
  const literal = opts.conversationId.replace(/'/g, "''")
  const listRes = await fetch(
    `${base}/messages?$filter=${encodeURIComponent(`conversationId eq '${literal}'`)}&$select=id,isDraft,receivedDateTime,sentDateTime&$top=50`,
    { headers: auth },
  )
  if (!listRes.ok) throw new ThreadUnavailableError(`Graph conversation fetch ${listRes.status}: ${(await listRes.text()).slice(0, 300)}`)
  const list = await listRes.json() as { value?: { id: string; isDraft?: boolean; receivedDateTime?: string; sentDateTime?: string }[] }
  const when = (m: { receivedDateTime?: string; sentDateTime?: string }) => new Date(m.receivedDateTime ?? m.sentDateTime ?? 0).getTime()
  const latest = (list.value ?? []).filter(m => !m.isDraft).sort((a, b) => when(b) - when(a))[0]
  if (!latest) throw new ThreadUnavailableError('The earlier email is no longer in the mailbox')

  // 2. reply-all draft (keeps the thread headers + quoted history)
  const draftRes = await fetch(`${base}/messages/${latest.id}/createReplyAll`, { method: 'POST', headers: auth })
  if (!draftRes.ok) throw new ThreadUnavailableError(`Graph createReplyAll ${draftRes.status}: ${(await draftRes.text()).slice(0, 300)}`)
  const draft = await draftRes.json() as {
    id?: string; conversationId?: string; internetMessageId?: string; body?: { contentType?: string; content?: string }
  }
  if (!draft.id) throw new ThreadUnavailableError('Graph returned no reply draft')

  const ours = guard.html(opts.bodyHtml)
  const quoted = String(draft.body?.content ?? '')
  const bodyTag = quoted.match(/<body[^>]*>/i)
  const content = bodyTag
    ? quoted.replace(bodyTag[0], `${bodyTag[0]}${ours}<br/>`)
    : `${ours}<br/>${quoted}`

  const dropDraft = () => fetch(`${base}/messages/${draft.id}`, { method: 'DELETE', headers: auth }).catch(() => {})

  // 3. our message on top, recipients exactly as chosen, send
  const patchRes = await fetch(`${base}/messages/${draft.id}`, {
    method: 'PATCH',
    headers: { ...auth, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      body: { contentType: 'HTML', content },
      toRecipients: to.map(recip),
      ccRecipients: cc.map(recip),
    }),
  })
  if (!patchRes.ok) {
    await dropDraft()
    throw new ThreadUnavailableError(`Graph update reply ${patchRes.status}: ${(await patchRes.text()).slice(0, 300)}`)
  }

  const sendRes = await fetch(`${base}/messages/${draft.id}/send`, { method: 'POST', headers: auth })
  if (!sendRes.ok) {
    const err = await sendRes.text()
    await dropDraft()
    throw new Error(`Graph send ${sendRes.status}: ${err.slice(0, 400)}`)
  }

  return {
    conversationId: draft.conversationId ?? opts.conversationId,
    internetMessageId: draft.internetMessageId ?? null,
    graphMessageId: draft.id,
    mailboxUser,
    to,
    cc,
  }
}
