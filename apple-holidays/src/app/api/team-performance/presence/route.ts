/**
 * POST /api/team-performance/presence — "I have OPS open and in use".
 * Sent by the dashboard at most once per 5-minute slot while the tab is
 * visible and the keyboard/mouse was used recently. Any signed-in staff member.
 * Answers { on: false } while online-time tracking is switched off, and the
 * browser then stops asking.
 */
import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import { getSettings } from '@/lib/team-performance/settings'
import { markPresence } from '@/lib/team-performance/presence'

export const dynamic = 'force-dynamic'

export async function POST() {
  const session = await getServerSession(authOptions)
  const id = session?.user?.id as string | undefined
  if (!id || session?.user?.role === 'CLIENT') return Response.json({ on: false }, { status: 401 })
  const s = await getSettings()
  if (!s.presence) return Response.json({ on: false })
  try {
    await markPresence(id, s.timezone)
  } catch (err) {
    console.warn('[presence] mark failed (non-fatal):', err instanceof Error ? err.message : err)
  }
  return Response.json({ on: true })
}
