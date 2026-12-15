import { NextRequest } from 'next/server'
import { buildApiError, buildApiSuccess } from '@/lib/utils'
import { requireMailbox } from '@/lib/mailbox/guard'
import { syncRecentThreads } from '@/lib/mailbox/sync'
import { loadMailsBoard } from '@/lib/ai-mails/server'
import { runMailReplySweep } from '@/lib/ai-mails/reply-sweep'

export const dynamic = 'force-dynamic'
export const maxDuration = 60

/** AI Mails board — every tracked mail thread with activity in ?start=&end= (ISO). Read-only. */
export async function GET(req: NextRequest) {
  const gate = await requireMailbox('use')
  if ('error' in gate) return gate.error
  try {
    const sp = req.nextUrl.searchParams
    const board = await loadMailsBoard(gate.actor, sp.get('start'), sp.get('end'))
    return buildApiSuccess(board)
  } catch (err) {
    return buildApiError(err instanceof Error ? err.message : 'Could not load mails', 500)
  }
}

/**
 * "Sync all" — reads every mail received since the last sweep and files the
 * replies into their threads (all tracked mails, automatic ones included), then
 * refreshes the most recently active threads as before.
 */
export async function POST() {
  const gate = await requireMailbox('use')
  if ('error' in gate) return gate.error
  try {
    const sweep = await runMailReplySweep({ force: true }).catch(() => null)
    const recent = await syncRecentThreads(40)
    const newMessages = (sweep?.newMessages ?? 0) + recent.newMessages
    const threads = Math.max(sweep?.threads ?? 0, 0) + recent.threads
    const r = { threads, newMessages, sweep }
    return buildApiSuccess(r,
      newMessages > 0
        ? `${newMessages} new repl${newMessages === 1 ? 'y' : 'ies'} across ${threads} conversations.`
        : `Checked ${threads} conversations — nothing new.`)
  } catch (err) {
    return buildApiError(`Could not reach the mailbox: ${err instanceof Error ? err.message : 'unknown error'}`, 502)
  }
}
