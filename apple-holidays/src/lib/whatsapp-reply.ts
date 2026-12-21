/**
 * WhatsApp "reply to a message" (quoted replies, like WhatsApp Web).
 *
 * Meta carries a reply as `context: { message_id: <wamid> }` on the send, and an
 * inbound reply arrives with `context.id`. We keep that wamid in
 * whatsapp_messages.replyToWaId so the chat can draw the quote above the bubble.
 *
 * The column is added by prisma/sql/2026-12-21-whatsapp-reply-to.sql (applied by
 * hand on the server). It is NOT in schema.prisma on purpose: Prisma selects every
 * column of a model, so listing it before the SQL runs would break every WhatsApp
 * query in OPS. That is why every read/write here is raw SQL and fails open: with
 * no column yet, replies still send, just without a stored quote, and nothing errors.
 */
import { Prisma } from '@prisma/client'
import { prisma } from '@/lib/prisma'

const RECHECK_MS = 5 * 60_000
let missingUntil = 0

function columnMissing(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err)
  return /replyToWaId/i.test(msg) && /unknown column|doesn't exist|does not exist|1054/i.test(msg)
}

function noteError(where: string, err: unknown) {
  if (columnMissing(err)) {
    if (Date.now() >= missingUntil) {
      console.warn('[WA reply] whatsapp_messages.replyToWaId not added yet: quotes are off until the SQL runs')
    }
    missingUntil = Date.now() + RECHECK_MS
    return
  }
  console.warn(`[WA reply] ${where} failed:`, err instanceof Error ? err.message : err)
}

const WAMID_RE = /^[A-Za-z0-9._:=+/-]{8,255}$/

/** A wamid that is safe to store and send. Anything else is dropped. */
export function cleanWamid(v: unknown): string | null {
  if (typeof v !== 'string') return null
  const s = v.trim()
  return WAMID_RE.test(s) ? s : null
}

/** The replied-to wamid inside an n8n shared-inbox `meta` value (object or JSON text). */
export function contextIdFromMeta(meta: unknown): string | null {
  let m = meta
  if (typeof m === 'string') {
    try { m = JSON.parse(m) } catch { return null }
  }
  if (!m || typeof m !== 'object') return null
  const ctx = (m as { context?: { id?: unknown; message_id?: unknown } }).context
  return cleanWamid(ctx?.id ?? ctx?.message_id)
}

/**
 * Store "this message replies to <replyTo>" on the rows whose wamid is given.
 * Each update is keyed by its own wamid (indexed) and only fills an empty link.
 * Never throws.
 */
export async function recordReplyLinks(links: { waMessageId: string | null | undefined; replyTo: string | null | undefined }[]): Promise<void> {
  if (Date.now() < missingUntil) return
  for (const l of links) {
    const id = cleanWamid(l.waMessageId)
    const to = cleanWamid(l.replyTo)
    if (!id || !to || id === to) continue
    try {
      await prisma.$executeRaw`
        UPDATE whatsapp_messages SET replyToWaId = ${to}
        WHERE waMessageId = ${id} AND replyToWaId IS NULL`
    } catch (err) {
      noteError('save link', err)
      if (Date.now() < missingUntil) return
    }
  }
}

export interface ReplyQuote {
  waMessageId: string
  direction:   string | null
  body:        string | null
  senderName:  string | null
  mediaType:   string | null
  /** False when the quoted message is not in OPS (older than our history). */
  found:       boolean
}

type Row = { id: string; waMessageId: string | null; direction: string; body: string | null; senderName: string | null; mediaType: string | null }

/**
 * Add `replyTo` (the quoted message) to each row that is a reply. Quoted messages
 * already in `rows` are used as they are; the rest are read by wamid. Never throws:
 * on any problem the rows come back unchanged.
 */
export async function attachReplyQuotes<T extends Row>(rows: T[]): Promise<(T & { replyTo?: ReplyQuote })[]> {
  if (!rows.length || Date.now() < missingUntil) return rows
  try {
    const links = new Map<string, string>()
    for (let i = 0; i < rows.length; i += 500) {
      const ids = rows.slice(i, i + 500).map(r => r.id)
      const found = await prisma.$queryRaw<{ id: string; replyToWaId: string }[]>`
        SELECT id, replyToWaId FROM whatsapp_messages
        WHERE id IN (${Prisma.join(ids)}) AND replyToWaId IS NOT NULL`
      for (const f of found) links.set(f.id, f.replyToWaId)
    }
    if (!links.size) return rows

    const byWamid = new Map<string, Row>()
    for (const r of rows) if (r.waMessageId) byWamid.set(r.waMessageId, r)
    const missing = Array.from(new Set(Array.from(links.values()).filter(w => !byWamid.has(w))))
    if (missing.length) {
      const extra = await prisma.whatsAppMessage.findMany({
        where:  { waMessageId: { in: missing.slice(0, 500) } },
        select: { id: true, waMessageId: true, direction: true, body: true, senderName: true, mediaType: true },
      })
      for (const e of extra) if (e.waMessageId && !byWamid.has(e.waMessageId)) byWamid.set(e.waMessageId, e)
    }

    return rows.map(r => {
      const w = links.get(r.id)
      if (!w) return r
      const q = byWamid.get(w)
      const replyTo: ReplyQuote = q
        ? { waMessageId: w, direction: q.direction, body: q.body, senderName: q.senderName, mediaType: q.mediaType, found: true }
        : { waMessageId: w, direction: null, body: null, senderName: null, mediaType: null, found: false }
      return { ...r, replyTo }
    })
  } catch (err) {
    noteError('read quotes', err)
    return rows
  }
}
