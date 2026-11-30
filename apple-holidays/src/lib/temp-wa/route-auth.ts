/** Who is calling a Temp WhatsApp route, or the error to answer with. */
import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import { buildApiError } from '@/lib/utils'
import { canAdminTempWa, canUseTempWa } from './server'

export interface DeskUser { id: string | null; name: string; role: string }

export async function deskUser(opts: { admin?: boolean } = {}): Promise<{ user: DeskUser; error?: undefined } | { user?: undefined; error: Response }> {
  const session = await getServerSession(authOptions)
  if (!session) return { error: buildApiError('Unauthorized', 401) }
  const role = session.user.role
  if (!canUseTempWa(role) || (opts.admin && !canAdminTempWa(role))) return { error: buildApiError('Forbidden', 403) }
  return { user: { id: session.user.id ?? null, name: session.user.name ?? session.user.email ?? 'Staff', role } }
}
