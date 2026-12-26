/**
 * Agenda Settings — the gear on the agenda page (lib/agenda-settings.ts).
 *
 *   GET                      → { values, hotels, autoGenerate, canManage }
 *   GET ?log=1[&before=<id>] → { entries, next }   who changed what, newest first
 *   PUT { values, base, addHotels, removeHotels, note, bookingRef }
 *
 * Every staff role that opens agendas can read; only admins can change, as on
 * the Settings page. Writes system_settings rows + one activity_logs row, in one
 * transaction. No booking or agenda line is touched.
 */
import { NextRequest } from 'next/server'
import { getServerSession } from 'next-auth'
import type { UserRole } from '@prisma/client'
import { authOptions } from '@/lib/auth'
import { buildApiError, buildApiSuccess } from '@/lib/utils'
import { hasPermission } from '@/lib/rbac'
import {
  AGENDA_SETTINGS_ADMIN_ROLES, AgendaSettingsError, loadAgendaSettingsView, readAgendaSettingsLog, saveAgendaSettings,
  type SaveInput,
} from '@/lib/agenda-settings-server'

export const dynamic = 'force-dynamic'

export async function GET(req: NextRequest) {
  const session = await getServerSession(authOptions)
  if (!session?.user) return buildApiError('Unauthorized', 401)
  const role = session.user.role as UserRole
  if (role === 'CLIENT' || !hasPermission(role, 'agenda:read')) return buildApiError('Forbidden', 403)
  try {
    if (req.nextUrl.searchParams.get('log')) {
      return buildApiSuccess(await readAgendaSettingsLog(req.nextUrl.searchParams.get('before')))
    }
    return buildApiSuccess(await loadAgendaSettingsView(AGENDA_SETTINGS_ADMIN_ROLES.includes(role)))
  } catch (err) {
    console.error('[agenda-settings] read failed', err)
    return buildApiError('Could not read the agenda settings', 500)
  }
}

export async function PUT(req: NextRequest) {
  const session = await getServerSession(authOptions)
  if (!session?.user) return buildApiError('Unauthorized', 401)
  if (!AGENDA_SETTINGS_ADMIN_ROLES.includes(session.user.role)) return buildApiError('Only admins can change agenda settings', 403)
  const body = (await req.json().catch(() => null)) as SaveInput | null
  if (!body || typeof body !== 'object') return buildApiError('Send the settings as JSON')
  const user = { id: session.user.id as string, name: session.user.name || session.user.email || 'admin' }
  try {
    const changes = await saveAgendaSettings({
      ...body,
      addHotels: Array.isArray(body.addHotels) ? body.addHotels : [],
      removeHotels: Array.isArray(body.removeHotels) ? body.removeHotels : [],
    }, user)
    return buildApiSuccess(await loadAgendaSettingsView(true), changes.length ? 'Agenda settings saved' : 'Nothing to change')
  } catch (err) {
    if (err instanceof AgendaSettingsError) return buildApiError(err.message, err.status)
    console.error('[agenda-settings] save failed', err)
    return buildApiError('Could not save. Nothing was changed.', 500)
  }
}
