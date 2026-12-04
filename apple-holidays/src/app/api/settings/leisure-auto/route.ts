/**
 * GET — is Settings → Leisure Days auto-mark on? Read by the movement chart
 * editor, which marks a row the moment its text becomes a free day. Any
 * signed-in staff member may read it; changing it is /api/admin/leisure-auto.
 */
import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import { buildApiError, buildApiSuccess } from '@/lib/utils'
import { getLeisureAutoSettings } from '@/lib/leisure-auto'

export const dynamic = 'force-dynamic'

export async function GET() {
  const session = await getServerSession(authOptions)
  if (!session) return buildApiError('Unauthorized', 401)
  const { enabled } = await getLeisureAutoSettings()
  return buildApiSuccess({ enabled })
}
