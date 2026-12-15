/**
 * AI Mails reply sweep — keeps every tracked thread up to date.
 *
 * The per-thread sync (mailbox/sync.ts) costs one Graph call per thread, which
 * is fine for "open this thread" but not for the hundreds of automatic mails
 * (reconfirmation, agenda, guest automations …) the system now tracks. This
 * sweep reads only the mail RECEIVED since the last run — one light listing per
 * mailbox (no bodies) — keeps the messages whose conversationId belongs to a
 * tracked thread, and syncs just those threads.
 *
 * Read-only towards Graph. Writes only new IN messages and thread counters,
 * exactly like the existing "Sync mailbox" button.
 * Settings key `ai_mails_reply_sweep` = 'false' stops it.
 */
import { prisma } from '@/lib/prisma'
import { getGraphToken } from '@/lib/mail-processor'
import { mailboxSenderAddress } from '@/lib/mailbox/send'
import { syncThreadReplies } from '@/lib/mailbox/sync'

const CHECKPOINT_KEY = 'ai_mails_reply_sweep_at'
const SWITCH_KEY = 'ai_mails_reply_sweep'
const FIRST_LOOKBACK_MS = 24 * 3_600_000
const MAX_LOOKBACK_MS = 3 * 86_400_000
const OVERLAP_MS = 5 * 60_000
const MAX_PAGES = 10

export interface ReplySweepResult {
  skipped?: string
  mailboxes: number
  scanned: number
  threads: number
  newMessages: number
  errors: string[]
}

async function readSetting(key: string): Promise<string | null> {
  try {
    return (await prisma.systemSetting.findUnique({ where: { key } }))?.value ?? null
  } catch {
    return null
  }
}

export async function replySweepEnabled(): Promise<boolean> {
  return (await readSetting(SWITCH_KEY))?.trim().toLowerCase() !== 'false'
}

let running = false

export async function runMailReplySweep(opts: { force?: boolean } = {}): Promise<ReplySweepResult> {
  const result: ReplySweepResult = { mailboxes: 0, scanned: 0, threads: 0, newMessages: 0, errors: [] }
  if (running) return { ...result, skipped: 'already running' }
  if (!opts.force && !(await replySweepEnabled())) return { ...result, skipped: 'switched off' }
  running = true
  try {
    const startedAt = Date.now()
    const stored = Date.parse((await readSetting(CHECKPOINT_KEY)) ?? '')
    const sinceMs = Math.max(Number.isFinite(stored) ? stored : startedAt - FIRST_LOOKBACK_MS, startedAt - MAX_LOOKBACK_MS)
    const since = new Date(sinceMs).toISOString().replace(/\.\d{3}Z$/, 'Z')

    // Every mailbox a recent thread was sent from (normally just the one).
    const recent = await prisma.mailThread.groupBy({
      by: ['mailboxUser'],
      where: { createdAt: { gte: new Date(startedAt - 120 * 86_400_000) } },
    }).catch(() => [] as { mailboxUser: string }[])
    const mailboxes = Array.from(new Set(
      [mailboxSenderAddress(), ...recent.map(r => r.mailboxUser)].map(m => m?.trim().toLowerCase()).filter((m): m is string => !!m && m.includes('@')),
    ))
    result.mailboxes = mailboxes.length

    const token = await getGraphToken()
    const conversations = new Set<string>()
    let complete = true
    for (const mailbox of mailboxes) {
      let url: string | null =
        `https://graph.microsoft.com/v1.0/users/${encodeURIComponent(mailbox)}/messages` +
        `?$filter=${encodeURIComponent(`receivedDateTime ge ${since}`)}` +
        `&$orderby=${encodeURIComponent('receivedDateTime desc')}` +
        `&$select=id,conversationId,from,receivedDateTime,isDraft&$top=100`
      let pages = 0
      while (url && pages < MAX_PAGES) {
        const res: Response = await fetch(url, { headers: { Authorization: `Bearer ${token}` } })
        if (!res.ok) {
          result.errors.push(`${mailbox}: Graph ${res.status} ${(await res.text()).slice(0, 200)}`)
          complete = false
          break
        }
        const page = await res.json() as {
          value?: { conversationId?: string; isDraft?: boolean; from?: { emailAddress?: { address?: string } } }[]
          '@odata.nextLink'?: string
        }
        for (const m of page.value ?? []) {
          result.scanned++
          if (m.isDraft || !m.conversationId) continue
          if ((m.from?.emailAddress?.address ?? '').toLowerCase() === mailbox) continue // our own copy
          conversations.add(m.conversationId)
        }
        url = page['@odata.nextLink'] ?? null
        pages++
      }
      if (url) complete = false // more than MAX_PAGES pages — keep the checkpoint so the rest is read next time
    }

    const ids = Array.from(conversations)
    const threadIds: string[] = []
    for (let i = 0; i < ids.length; i += 500) {
      const rows = await prisma.mailThread.findMany({
        where: { conversationId: { in: ids.slice(i, i + 500) }, status: { not: 'FAILED' } },
        select: { id: true },
      })
      threadIds.push(...rows.map(r => r.id))
    }
    result.threads = threadIds.length

    for (const id of threadIds) {
      try {
        result.newMessages += (await syncThreadReplies(id)).newMessages
      } catch (err) {
        result.errors.push(`thread ${id}: ${err instanceof Error ? err.message.slice(0, 160) : String(err)}`)
      }
    }

    if (complete) {
      const next = new Date(startedAt - OVERLAP_MS).toISOString()
      await prisma.systemSetting.upsert({
        where: { key: CHECKPOINT_KEY }, update: { value: next }, create: { key: CHECKPOINT_KEY, value: next },
      }).catch(() => undefined)
    }
    return result
  } finally {
    running = false
  }
}
