/** GET / PUT /api/reconfirmation/settings — the desk's automation settings. */
import { NextRequest } from 'next/server'
import { buildApiError, buildApiSuccess } from '@/lib/utils'
import { reconfirmViewer } from '@/lib/reconfirmation/session'
import { getSettings, saveSettings } from '@/lib/reconfirmation/store'
import type { ReconfirmSettings } from '@/lib/reconfirmation/types'

export const dynamic = 'force-dynamic'

export async function GET() {
  const viewer = await reconfirmViewer()
  if (viewer instanceof Response) return viewer
  return buildApiSuccess(await getSettings())
}

export async function PUT(req: NextRequest) {
  const viewer = await reconfirmViewer()
  if (viewer instanceof Response) return viewer
  if (!viewer.canManage) return buildApiError('Only TE leads and admins can change the reconfirmation settings', 403)
  const body = (await req.json().catch(() => null)) as Partial<ReconfirmSettings> | null
  if (!body || typeof body !== 'object') return buildApiError('Send the settings as JSON')
  const before = await getSettings()
  const saved = await saveSettings(body, viewer.name)
  // "Only after TE confirms the agenda" is also the Guest Autopilot master
  // (lib/agenda-gate.ts). Turned on → the gate starts from today, so guests
  // already on tour keep their daily plans and calls.
  if (saved.requireConfirmedAgenda && !before.requireConfirmedAgenda) {
    await import('@/lib/agenda-gate').then(m => m.pinGateStartIfUnset(viewer.name)).catch(err =>
      console.error('[reconfirm-settings] could not pin the agenda gate start date:', err instanceof Error ? err.message : err))
  }
  return buildApiSuccess(saved, saved.enabled ? 'Saved — automatic reconfirmation is ON' : 'Saved — automatic reconfirmation is OFF')
}
