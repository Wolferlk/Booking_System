/** DoubleTick mirror switch and sending number. Admins only. */
import { NextRequest } from 'next/server'
import { buildApiSuccess } from '@/lib/utils'
import { doubleTickErrorResponse, saveSettings } from '@/lib/doubletick/server'
import { deskUser } from '@/lib/doubletick/route-auth'

export const dynamic = 'force-dynamic'

export async function POST(req: NextRequest) {
  const { error } = await deskUser({ admin: true })
  if (error) return error
  const body = await req.json().catch(() => null) as { enabled?: unknown; wabaNumber?: unknown } | null
  try {
    await saveSettings({
      enabled: typeof body?.enabled === 'boolean' ? body.enabled : undefined,
      wabaNumber: typeof body?.wabaNumber === 'string' ? body.wabaNumber : undefined,
    })
    return buildApiSuccess({ ok: true }, 'Saved')
  } catch (err) {
    return doubleTickErrorResponse(err)
  }
}
