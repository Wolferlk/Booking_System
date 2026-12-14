import { NextRequest } from 'next/server'
import { buildApiError, buildApiSuccess } from '@/lib/utils'
import { requireMailbox } from '@/lib/mailbox/guard'
import { syncRecentThreads } from '@/lib/mailbox/sync'
import { loadMailsBoard } from '@/lib/ai-mails/server'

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

/** "Sync all" — pulls new replies from the mailbox for the most recently active threads. */
export async function POST() {
  const gate = await requireMailbox('use')
  if ('error' in gate) return gate.error
  try {
    const r = await syncRecentThreads(40)
    return buildApiSuccess(r,
      r.newMessages > 0
        ? `${r.newMessages} new repl${r.newMessages === 1 ? 'y' : 'ies'} across ${r.threads} conversations.`
        : `Checked ${r.threads} conversations — nothing new.`)
  } catch (err) {
    return buildApiError(`Could not reach the mailbox: ${err instanceof Error ? err.message : 'unknown error'}`, 502)
  }
}
