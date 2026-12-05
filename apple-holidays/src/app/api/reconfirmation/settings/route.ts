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
  const saved = await saveSettings(body, viewer.name)
  return buildApiSuccess(saved, saved.enabled ? 'Saved — automatic reconfirmation is ON' : 'Saved — automatic reconfirmation is OFF')
}
