import { NextRequest } from 'next/server'
import { buildApiError, buildApiSuccess } from '@/lib/utils'
import { AutoError, canEditAutomation, listAutomations, saveAutomation } from '@/lib/mc-auto-report/store'
import { dueKey } from '@/lib/mc-auto-report/runner'
import { autoSession, lockCountry } from './session'

export const dynamic = 'force-dynamic'

/** GET — every MC automation (anyone on the MC desks can see them). POST — create or update one. */
export async function GET() {
  const { s, error } = await autoSession()
  if (error) return error
  const list = await listAutomations()
  return buildApiSuccess({
    automations: list.map(a => ({ ...a, canEdit: canEditAutomation(a, s!.actor), dueNow: !!dueKey(a, new Date()) })),
    me: { email: s!.email, name: s!.actor.name, lockedCountry: s!.lockedCountry },
  })
}

export async function POST(req: NextRequest) {
  const { s, error } = await autoSession()
  if (error) return error
  try {
    const body = await req.json().catch(() => null)
    if (!body || typeof body !== 'object') return buildApiError('Send the automation as JSON')
    const saved = await saveAutomation(lockCountry(body, s!), s!.actor)
    return buildApiSuccess({ ...saved, canEdit: true }, 'Automation saved')
  } catch (err) {
    if (err instanceof AutoError) return buildApiError(err.message, err.status)
    console.error('[mc-automations] save failed', err)
    return buildApiError('Could not save the automation', 500)
  }
}
