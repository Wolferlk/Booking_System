import { NextRequest } from 'next/server'
import { prisma } from '@/lib/prisma'
import { buildApiError, buildApiSuccess } from '@/lib/utils'
import { requireMailbox } from '@/lib/mailbox/guard'
import { syncThreadReplies } from '@/lib/mailbox/sync'
import { loadThreadDetail, markThreadRead, threadInScope } from '@/lib/ai-mails/server'

export const dynamic = 'force-dynamic'
export const maxDuration = 60

/** One conversation. `?sync=true` pulls new replies from the mailbox first. */
export async function GET(req: NextRequest, { params }: { params: { id: string } }) {
  const gate = await requireMailbox('use')
  if ('error' in gate) return gate.error

  const t = await prisma.mailThread.findUnique({ where: { id: params.id }, select: { operationCountry: true } })
  if (!t || !threadInScope(gate.actor, t.operationCountry)) return buildApiError('Mail not found', 404)

  let syncError: string | null = null
  if (req.nextUrl.searchParams.get('sync') === 'true') {
    try { await syncThreadReplies(params.id) } catch (err) {
      syncError = err instanceof Error ? err.message : 'Could not reach the mailbox'
    }
  }
  const detail = await loadThreadDetail(gate.actor, params.id, syncError)
  if (!detail) return buildApiError('Mail not found', 404)
  return buildApiSuccess(detail)
}

/** Marks the replies read (clears the unread badge). */
export async function PATCH(_req: NextRequest, { params }: { params: { id: string } }) {
  const gate = await requireMailbox('use')
  if ('error' in gate) return gate.error
  const t = await prisma.mailThread.findUnique({ where: { id: params.id }, select: { operationCountry: true } })
  if (!t || !threadInScope(gate.actor, t.operationCountry)) return buildApiError('Mail not found', 404)
  await markThreadRead(params.id)
  return buildApiSuccess({ ok: true })
}
