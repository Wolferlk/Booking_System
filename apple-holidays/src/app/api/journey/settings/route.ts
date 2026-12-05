/**
 * GET/PUT /api/journey/settings — due dates and "what counts" for the Trip
 * Journey. Stored in system_settings `journey_settings`. Admins only for PUT.
 */
import { NextRequest } from 'next/server'
import { buildApiError, buildApiSuccess } from '@/lib/utils'
import { journeyViewer } from '@/lib/trip-journey-session'
import { getJourneySettings, saveJourneySettings } from '@/lib/trip-journey-server'
import type { JourneySettings } from '@/lib/trip-journey'

export const dynamic = 'force-dynamic'

export async function GET() {
  const viewer = await journeyViewer()
  if (viewer instanceof Response) return viewer
  return buildApiSuccess({ settings: await getJourneySettings(), canManage: viewer.canManage })
}

export async function PUT(req: NextRequest) {
  const viewer = await journeyViewer()
  if (viewer instanceof Response) return viewer
  if (!viewer.canManage) return buildApiError('Only an admin can change the journey settings', 403)
  const body = await req.json().catch(() => null) as Partial<JourneySettings> | null
  if (!body || typeof body !== 'object') return buildApiError('Invalid body', 400)
  try {
    return buildApiSuccess({ settings: await saveJourneySettings(body), canManage: true }, 'Saved')
  } catch (err) {
    console.error('[journey] settings', err)
    return buildApiError('Could not save the settings', 500)
  }
}
