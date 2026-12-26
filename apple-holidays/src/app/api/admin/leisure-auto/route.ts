/**
 * Settings → Leisure Days.
 *
 * GET    ?from=YYYY-MM-DD[&to=YYYY-MM-DD] — the auto-mark switch, plus (when a
 *        range is given) movements in that range that read as a free day but
 *        are not marked. Read-only.
 * PUT    { enabled } — turn auto-marking on / off for every new or re-built chart.
 * POST   { ids } — mark the chosen movements as leisure days (lib/leisure-auto.ts
 *        re-checks each one; rows with a driver are never touched).
 *
 * Admin only.
 */
import { NextRequest } from 'next/server'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import { buildApiError, buildApiSuccess } from '@/lib/utils'
import {
  applyLeisureMarks, getLeisureAutoSettings, saveLeisureAutoSettings, scanLeisureCandidates,
  LEISURE_AUTO_KEY,
} from '@/lib/leisure-auto'
import { logLinkedSettingSave } from '@/lib/agenda-settings-server'

export const dynamic = 'force-dynamic'

async function admin() {
  const session = await getServerSession(authOptions)
  if (!session) return { error: buildApiError('Unauthorized', 401) }
  if (!['SUPER_ADMIN', 'ULTRA_SUPER_ADMIN'].includes(session.user.role)) return { error: buildApiError('Forbidden — admin only', 403) }
  return { session }
}

const who = (s: { user: { name?: string | null; email?: string | null } }) => s.user.name || s.user.email || 'admin'
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/

export async function GET(req: NextRequest) {
  const { error } = await admin()
  if (error) return error
  const from = req.nextUrl.searchParams.get('from')
  const to = req.nextUrl.searchParams.get('to')
  try {
    const settings = await getLeisureAutoSettings(true)
    const scan = from && DATE_RE.test(from)
      ? await scanLeisureCandidates(from, to && DATE_RE.test(to) ? to : null)
      : null
    return buildApiSuccess({ settings, scan })
  } catch (err) {
    return buildApiError(err instanceof Error ? err.message : 'Could not read movements', 400)
  }
}

export async function PUT(req: NextRequest) {
  const { session, error } = await admin()
  if (error) return error
  const body = await req.json().catch(() => ({})) as { enabled?: unknown }
  if (typeof body.enabled !== 'boolean') return buildApiError('enabled must be true or false', 400)
  const before = (await getLeisureAutoSettings(true)).enabled
  const settings = await saveLeisureAutoSettings(body.enabled, who(session!))
  await logLinkedSettingSave(LEISURE_AUTO_KEY, JSON.stringify({ enabled: before }), JSON.stringify({ enabled: body.enabled }), {
    id: session!.user.id, name: who(session!),
  })
  return buildApiSuccess(settings, body.enabled ? 'Leisure days are now marked automatically' : 'Auto-marking turned off')
}

export async function POST(req: NextRequest) {
  const { session, error } = await admin()
  if (error) return error
  const body = await req.json().catch(() => ({})) as { ids?: unknown }
  const ids = Array.isArray(body.ids) ? body.ids.filter((x): x is string => typeof x === 'string') : []
  if (!ids.length) return buildApiError('Pick at least one movement', 400)
  if (ids.length > 1000) return buildApiError('At most 1,000 movements at a time — narrow the date range', 400)
  try {
    const result = await applyLeisureMarks(ids, { id: session!.user.id, name: who(session!) })
    return buildApiSuccess(result,
      `Marked ${result.marked} movement${result.marked === 1 ? '' : 's'} as leisure day${result.marked === 1 ? '' : 's'} on ${result.bookings} booking${result.bookings === 1 ? '' : 's'}`)
  } catch (err) {
    return buildApiError(err instanceof Error ? err.message : 'Could not mark movements', 500)
  }
}
