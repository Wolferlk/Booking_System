/**
 * GET  /api/reconfirmation/:ref — one booking's case (full event log).
 * POST /api/reconfirmation/:ref — work it: { action: 'call' | 'send_fallback' |
 *      'mark_done' | 'pause' | 'resume' | 'exclude' | 'include' | 'reset' |
 *      'note' | 'test_send' | 'open' | 'refresh' | 'recheck', … }.
 * 'recheck' (after a contact / agenda fix on the page) logs the fix and moves
 * the case in or out of Needs attention; it never sends anything.
 * 'call' rings the guest now and 'send_fallback' emails + WhatsApps the final
 * agenda now (`channels`: 'email' | 'whatsapp' | 'both'); 'retry' re-sends only
 * the channels that failed last time — both reach a real customer, so the page confirms them first.
 */
import { NextRequest } from 'next/server'
import { prisma } from '@/lib/prisma'
import { buildApiError, buildApiSuccess } from '@/lib/utils'
import { isInCountryScope } from '@/lib/country-detection'
import { reconfirmViewer } from '@/lib/reconfirmation/session'
import { actOnCase, CaseActionError, type CaseAction } from '@/lib/reconfirmation/engine'
import { getCase } from '@/lib/reconfirmation/store'

export const dynamic = 'force-dynamic'
export const maxDuration = 120

const ACTIONS = new Set(['open', 'call', 'send_fallback', 'retry', 'mark_done', 'pause', 'resume', 'exclude', 'include', 'reset', 'note', 'test_send', 'refresh', 'recheck', 'send_confirm_mail'])
const MANAGER_ONLY = new Set(['reset', 'exclude', 'include'])

async function scoped(ref: string, countries: string[] | null): Promise<boolean> {
  if (!countries) return true
  const b = await prisma.booking.findUnique({ where: { bookingRef: ref }, select: { operationCountry: true } })
  return !!b && countries.some(c => isInCountryScope(b.operationCountry, c))
}

export async function GET(_req: NextRequest, { params }: { params: { ref: string } }) {
  const viewer = await reconfirmViewer()
  if (viewer instanceof Response) return viewer
  const ref = decodeURIComponent(params.ref)
  if (!(await scoped(ref, viewer.countries))) return buildApiError('Not found', 404)
  return buildApiSuccess({ case: await getCase(ref) })
}

export async function POST(req: NextRequest, { params }: { params: { ref: string } }) {
  const viewer = await reconfirmViewer()
  if (viewer instanceof Response) return viewer
  const ref = decodeURIComponent(params.ref)
  if (!(await scoped(ref, viewer.countries))) return buildApiError('Not found', 404)
  const body = (await req.json().catch(() => null)) as CaseAction | null
  if (!body || !ACTIONS.has(body.action)) return buildApiError('Unknown action')
  if (MANAGER_ONLY.has(body.action) && !viewer.canManage) return buildApiError('Only TE leads and admins can do that', 403)
  try {
    const r = await actOnCase(ref, body, viewer.name)
    return buildApiSuccess({ case: r.case }, r.message)
  } catch (err) {
    if (err instanceof CaseActionError) return buildApiError(err.message, 409)
    console.error(`[reconfirmation] ${ref} ${body.action}:`, err)
    return buildApiError(err instanceof Error ? err.message.slice(0, 300) : 'Action failed', 500)
  }
}
