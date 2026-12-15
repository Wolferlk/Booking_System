/**
 * DoubleTick public API — the calls the booking-group desk needs.
 * Docs: https://docs.doubletick.io/reference
 *
 * Auth: the messaging endpoints document an `Authorization` header and the
 * WhatsApp-group endpoints an `x-public-api-key` header, both carrying the raw
 * public API key. The key is sent in both so either side accepts it.
 *
 * Where the docs give no exact response JSON (text/document/image sends), the
 * message id and status are read defensively from the likely places.
 *
 * Server only. The key never leaves this file, and is never logged.
 */

const BASE = (process.env.DOUBLETICK_API_BASE?.trim() || 'https://public.doubletick.io').replace(/\/$/, '')

export class DoubleTickError extends Error {
  constructor(message: string, readonly status = 502) { super(message) }
}

export function doubleTickConfigured(): boolean {
  return Boolean(process.env.DOUBLETICK_API_KEY?.trim())
}

function key(): string {
  const k = process.env.DOUBLETICK_API_KEY?.trim()
  if (!k) throw new DoubleTickError('DoubleTick is not configured on this server (DOUBLETICK_API_KEY).', 503)
  return k
}

/** E.164 with a leading +, as DoubleTick's examples write numbers. */
export function plusNumber(raw: string): string {
  const d = String(raw ?? '').replace(/\D/g, '')
  return d ? `+${d}` : ''
}

type Query = Record<string, string | number | undefined | null>

async function call<T>(method: 'GET' | 'POST' | 'DELETE', path: string, opts: { query?: Query; body?: unknown; timeoutMs?: number } = {}): Promise<T> {
  const k = key()
  const qs = new URLSearchParams()
  for (const [name, v] of Object.entries(opts.query ?? {})) if (v !== undefined && v !== null && v !== '') qs.set(name, String(v))
  const url = `${BASE}${path}${qs.size ? `?${qs}` : ''}`
  const ctrl = new AbortController()
  const timer = setTimeout(() => ctrl.abort(), opts.timeoutMs ?? 25_000)
  let res: Response
  try {
    res = await fetch(url, {
      method,
      headers: {
        Authorization: k,
        'x-public-api-key': k,
        Accept: 'application/json',
        ...(opts.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      },
      ...(opts.body !== undefined ? { body: JSON.stringify(opts.body) } : {}),
      signal: ctrl.signal,
      cache: 'no-store',
    })
  } catch (err) {
    const aborted = (err as { name?: string })?.name === 'AbortError'
    throw new DoubleTickError(aborted ? 'DoubleTick did not answer in time.' : 'Could not reach DoubleTick.', 504)
  } finally {
    clearTimeout(timer)
  }
  const text = await res.text()
  let json: unknown = null
  try { json = text ? JSON.parse(text) : null } catch { json = { raw: text.slice(0, 300) } }
  if (!res.ok) {
    const j = (json ?? {}) as { message?: unknown; error?: unknown; reason?: unknown }
    const msg = [j.message, j.error, j.reason].map(x => Array.isArray(x) ? x.join('; ') : x).filter(x => typeof x === 'string' && x).join(' · ')
    const hint = res.status === 401 ? ' Check the DoubleTick API key.'
      : res.status === 429 ? ' DoubleTick rate limit; it will be retried.'
      : ''
    throw new DoubleTickError(`DoubleTick ${res.status}: ${msg || 'request refused'}.${hint}`, res.status >= 500 ? 502 : res.status)
  }
  return json as T
}

// ── Account ──────────────────────────────────────────────────────────────────

export interface DtChannel { wabaNumber: string; displayName: string | null; status: string | null }

export async function listChannels(): Promise<DtChannel[]> {
  const r = await call<{ channels?: { wabaNumber?: string; displayName?: string; status?: string }[] }>('GET', '/organization/channel/profile')
  return (r?.channels ?? [])
    .filter(c => c.wabaNumber)
    .map(c => ({ wabaNumber: plusNumber(c.wabaNumber!), displayName: c.displayName ?? null, status: c.status ?? null }))
}

// ── Groups ───────────────────────────────────────────────────────────────────

export interface DtGroupInfo {
  groupId: string
  subject: string
  description: string | null
  participants: number
  inviteLink: string | null
  status: string
  createdAt: string | null
}

export async function createGroup(p: { wabaNumber: string; subject: string; description?: string; groupId?: string; joinApprovalMode?: 'auto_approve' | 'approval_required' }) {
  const r = await call<{ success?: boolean; groupId?: string }>('POST', '/whatsapp/wa-group/create', {
    body: {
      wabaNumber: plusNumber(p.wabaNumber),
      subject: p.subject.slice(0, 128),
      ...(p.description ? { description: p.description.slice(0, 2048) } : {}),
      joinApprovalMode: p.joinApprovalMode ?? 'auto_approve',
      ...(p.groupId ? { groupId: p.groupId.slice(0, 50) } : {}),
    },
  })
  if (!r?.groupId && !p.groupId) throw new DoubleTickError('DoubleTick created the group but returned no group id.')
  return { groupId: r?.groupId ?? p.groupId! }
}

function toInfo(g: Record<string, unknown>): DtGroupInfo {
  return {
    groupId: String(g.groupId ?? ''),
    subject: String(g.subject ?? ''),
    description: typeof g.description === 'string' ? g.description : null,
    participants: Number(g.totalParticipantCount ?? 0) || 0,
    inviteLink: typeof g.inviteLink === 'string' && g.inviteLink ? g.inviteLink : null,
    status: String(g.status ?? 'PENDING').toUpperCase(),
    createdAt: typeof g.groupCreatedAt === 'string' ? g.groupCreatedAt : null,
  }
}

export async function getGroupInfo(groupId: string): Promise<DtGroupInfo> {
  return toInfo(await call<Record<string, unknown>>('GET', '/whatsapp/wa-group/info', { query: { groupId } }))
}

/** Newest first, 30 a page. Up to `pages` pages. */
export async function listGroups(wabaNumber: string, pages = 3): Promise<DtGroupInfo[]> {
  const out: DtGroupInfo[] = []
  let cursor: { lastGroupId?: string; olderThanTimestamp?: string } = {}
  for (let i = 0; i < pages; i++) {
    const r = await call<{ groups?: Record<string, unknown>[]; hasMore?: boolean; lastGroupId?: string; olderThanTimestamp?: string }>(
      'GET', '/whatsapp/wa-group/list', { query: { wabaNumber: plusNumber(wabaNumber), ...cursor } },
    )
    out.push(...(r?.groups ?? []).map(toInfo))
    if (!r?.hasMore || !r.lastGroupId) break
    cursor = { lastGroupId: r.lastGroupId, olderThanTimestamp: r.olderThanTimestamp }
  }
  return out
}

export interface DtParticipant { name: string | null; phone: string; joinedAt: string | null; leftAt: string | null }

export async function listParticipants(groupId: string, pages = 4): Promise<DtParticipant[]> {
  const out: DtParticipant[] = []
  let cursor: { lastPhoneNumber?: string; olderThanTimestamp?: string } = {}
  for (let i = 0; i < pages; i++) {
    const r = await call<{
      participants?: { name?: string; phoneNumber?: string; dateJoined?: string; dateRemoved?: string; dateLeft?: string }[]
      hasMore?: boolean; lastPhoneNumber?: string; olderThanTimestamp?: string
    }>('GET', '/whatsapp/wa-group/participants', { query: { groupId, ...cursor } })
    for (const p of r?.participants ?? []) {
      if (!p.phoneNumber) continue
      out.push({ name: p.name ?? null, phone: p.phoneNumber, joinedAt: p.dateJoined ?? null, leftAt: p.dateLeft ?? p.dateRemoved ?? null })
    }
    if (!r?.hasMore || !r.lastPhoneNumber) break
    cursor = { lastPhoneNumber: r.lastPhoneNumber, olderThanTimestamp: r.olderThanTimestamp }
  }
  return out
}

export async function removeParticipant(groupId: string, phone: string): Promise<void> {
  await call('DELETE', '/whatsapp/wa-group/participants', { query: { groupId, participantPhone: plusNumber(phone) } })
}

export async function updateGroupSettings(groupId: string, p: { wabaNumber: string; subject?: string; description?: string }) {
  await call('POST', '/whatsapp/wa-group/settings', {
    query: { groupId },
    body: { wabaNumber: plusNumber(p.wabaNumber), ...(p.subject ? { subject: p.subject.slice(0, 128) } : {}), ...(p.description ? { description: p.description.slice(0, 2048) } : {}) },
  })
}

export interface DtChatMessage {
  messageId: string
  from: string | null
  senderName: string | null
  senderType: string | null
  text: string | null
  type: string | null
  mediaUrl: string | null
  receivedAt: string
  isPinned: boolean
}

/** Oldest first, 30 a page; the range may span at most 30 days. */
export async function getGroupChat(p: { groupId: string; wabaNumber: string; startDate: string; endDate?: string; pages?: number }): Promise<DtChatMessage[]> {
  const out: DtChatMessage[] = []
  let nextCursor: string | undefined
  for (let i = 0; i < (p.pages ?? 4); i++) {
    const r = await call<{ messages?: Record<string, unknown>[]; nextCursor?: string | null }>('GET', '/whatsapp/wa-group/chat-messages', {
      query: { groupId: p.groupId, wabaNumber: plusNumber(p.wabaNumber), startDate: p.startDate, endDate: p.endDate, nextCursor },
    })
    for (const m of r?.messages ?? []) {
      out.push({
        messageId: String(m.messageId ?? ''),
        from: typeof m.from === 'string' ? m.from : null,
        senderName: typeof m.senderName === 'string' ? m.senderName : null,
        senderType: typeof m.senderType === 'string' ? m.senderType : null,
        text: typeof m.text === 'string' ? m.text : null,
        type: typeof m.type === 'string' ? m.type : null,
        mediaUrl: typeof m.mediaUrl === 'string' ? m.mediaUrl : null,
        receivedAt: String(m.receivedAt ?? new Date().toISOString()),
        isPinned: m.isPinned === true,
      })
    }
    if (!r?.nextCursor) break
    nextCursor = r.nextCursor
  }
  return out
}

export async function pinMessage(groupId: string, messageId: string, days: number): Promise<void> {
  await call('POST', '/whatsapp/wa-group/messages/pin', {
    body: { groupId, messageId, action: 'pin', expirationDays: Math.min(30, Math.max(1, Math.round(days))) },
  })
}

export async function getAiSummary(groupId: string, startDate: string, endDate: string) {
  const r = await call<{ generatedAt?: string; chatMessagesCount?: number; summaries?: { title?: string; description?: string }[] }>(
    'GET', '/channel/wa-group/ai-summary', { query: { groupId, startDate, endDate }, timeoutMs: 60_000 },
  )
  return {
    generatedAt: r?.generatedAt ?? null,
    messages: Number(r?.chatMessagesCount ?? 0) || 0,
    topics: (r?.summaries ?? []).map(s => ({ title: s.title ?? '', description: s.description ?? '' })),
  }
}

// ── Sending into a group ─────────────────────────────────────────────────────

export interface DtSendResult { messageId: string | null }

function readSend(r: unknown): DtSendResult {
  const o = (r ?? {}) as Record<string, unknown>
  const inner = (o.data ?? (Array.isArray(o.messages) ? o.messages[0] : null) ?? o) as Record<string, unknown>
  const status = String(inner.status ?? o.status ?? '').toUpperCase()
  if (status === 'FAILED') {
    throw new DoubleTickError(`DoubleTick did not send it: ${String(inner.errorMessage ?? o.errorMessage ?? 'no reason given')}`, 422)
  }
  const id = inner.messageId ?? o.messageId ?? inner.dtMessageId ?? null
  return { messageId: typeof id === 'string' && id ? id : null }
}

export async function sendGroupText(groupId: string, text: string): Promise<DtSendResult> {
  return readSend(await call('POST', '/whatsapp/message/text', {
    body: { groupId, content: { text: text.slice(0, 4096), previewUrl: true } },
  }))
}

export async function sendGroupMedia(groupId: string, m: { kind: 'document' | 'image'; url: string; caption?: string; filename?: string }): Promise<DtSendResult> {
  const content: Record<string, string> = { mediaUrl: m.url }
  if (m.caption) content.caption = m.caption.slice(0, 3000)
  if (m.kind === 'document' && m.filename) content.filename = m.filename.slice(0, 240)
  return readSend(await call('POST', `/whatsapp/message/${m.kind}`, { body: { groupId, content } }))
}
