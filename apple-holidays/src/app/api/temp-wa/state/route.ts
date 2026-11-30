/** Temp WhatsApp: linked phones, bridge health, setup state and settings. */
import { buildApiSuccess } from '@/lib/utils'
import { getDeskState, tempWaErrorResponse } from '@/lib/temp-wa/server'
import { deskUser } from '@/lib/temp-wa/route-auth'

export const dynamic = 'force-dynamic'

export async function GET() {
  const { user, error } = await deskUser()
  if (error) return error
  try {
    return buildApiSuccess(await getDeskState(user.role))
  } catch (err) {
    return tempWaErrorResponse(err)
  }
}
