/** Temp WhatsApp switch, per-phone daily limit and quiet hours. Admins only. */
import { NextRequest } from 'next/server'
import { buildApiSuccess } from '@/lib/utils'
import { saveSettings, tempWaErrorResponse } from '@/lib/temp-wa/server'
import { deskUser } from '@/lib/temp-wa/route-auth'

export const dynamic = 'force-dynamic'

export async function POST(req: NextRequest) {
  const { error } = await deskUser({ admin: true })
  if (error) return error
  const body = await req.json().catch(() => null) as { enabled?: boolean; dailyCap?: number; quietHours?: boolean } | null
  try {
    await saveSettings({
      enabled: typeof body?.enabled === 'boolean' ? body.enabled : undefined,
      dailyCap: typeof body?.dailyCap === 'number' ? body.dailyCap : undefined,
      quietHours: typeof body?.quietHours === 'boolean' ? body.quietHours : undefined,
    })
    return buildApiSuccess({ ok: true }, 'Saved')
  } catch (err) {
    return tempWaErrorResponse(err)
  }
}
