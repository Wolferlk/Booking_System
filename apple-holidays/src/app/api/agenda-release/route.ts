/**
 * Agenda Release board — every upcoming arrival and whether its confirmed
 * agenda went to the guest. Powers the "Confirmed agenda · D-3" panel on
 * /dashboard/ai-messages.
 *
 *   GET  ?ahead=7&country=VIETNAM     → { rows, settings, engine, canManage }
 *   GET  ?preview=1                   → what the next sweep would send (dry run, sends nothing)
 *   PUT  { ...settings }              → save settings (TE / admins)
 *
 * Reads only, apart from the settings save.
 */
import { NextRequest } from 'next/server'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import { buildApiError, buildApiSuccess } from '@/lib/utils'
import { WHATSAPP_STAFF_ROLES } from '@/lib/whatsapp'
import { canSealAgenda } from '@/lib/agenda-confirm'
import { releaseBoard, saveReleaseSettings } from '@/lib/agenda-release/store'
import { runAgendaRelease } from '@/lib/agenda-release/engine'
import type { ReleaseSettings } from '@/lib/agenda-release/shared'

export const dynamic = 'force-dynamic'
export const maxDuration = 60

const COUNTRIES = ['VIETNAM', 'SRILANKA', 'SINGAPORE', 'MALAYSIA', 'SINGAPORE_MALAYSIA']

export async function GET(req: NextRequest) {
  const session = await getServerSession(authOptions)
  if (!session) return buildApiError('Unauthorized', 401)
  const role = String(session.user.role)
  if (!(WHATSAPP_STAFF_ROLES as readonly string[]).includes(role) && !canSealAgenda(role)) return buildApiError('Forbidden', 403)
  const sp = req.nextUrl.searchParams

  if (sp.get('preview') === '1') {
    const r = await runAgendaRelease({ dryRun: true })
    return buildApiSuccess(r)
  }

  const asked = sp.get('country')
  // Same country rule as the WhatsApp inbox: the VN ground team sees Vietnam only.
  const country = role === 'GT_VN' ? 'VIETNAM' : asked && COUNTRIES.includes(asked) ? asked : null
  const ahead = Number(sp.get('ahead')) || undefined
  const board = await releaseBoard({ ahead, country })
  return buildApiSuccess({ ...board, canManage: canSealAgenda(role) })
}

export async function PUT(req: NextRequest) {
  const session = await getServerSession(authOptions)
  if (!session) return buildApiError('Unauthorized', 401)
  if (!canSealAgenda(session.user.role)) return buildApiError('Only Travel Experience (or an admin) can change this', 403)
  const body = await req.json().catch(() => ({})) as Partial<ReleaseSettings>
  const allowed: (keyof ReleaseSettings)[] = ['enabled', 'email', 'whatsapp', 'leadDays', 'lastDay', 'sendFrom', 'sendUntil', 'drivers', 'resendOnChange']
  const next: Partial<ReleaseSettings> = {}
  for (const k of allowed) if (k in body) (next as Record<string, unknown>)[k] = body[k]
  const saved = await saveReleaseSettings(next, session.user.name || session.user.email || 'Staff')
  return buildApiSuccess(saved, 'Saved')
}
