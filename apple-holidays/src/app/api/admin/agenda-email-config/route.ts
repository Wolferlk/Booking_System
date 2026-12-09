/**
 * Settings → Agenda Email (lib/agenda-email-config.ts).
 *
 *  GET   the config, plus the file-handler names on recent bookings (most used
 *        first) with the email each currently resolves to — so the desk only
 *        has to fill in the missing ones.
 *  POST  { defaultCc, ccFileHandler, handlers } — replaces the config.
 */
import { NextRequest } from 'next/server'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import { prisma } from '@/lib/prisma'
import { buildApiError, buildApiSuccess } from '@/lib/utils'
import { logActivity } from '@/lib/activity'
import { isPlaceholderFileHandler } from '@/lib/file-handler-placeholder'
import {
  getAgendaEmailConfig, saveAgendaEmailConfig, resolveFileHandlerEmail, type AgendaEmailConfig,
} from '@/lib/agenda-email-config'

export const dynamic = 'force-dynamic'
const ADMIN_ROLES = ['SUPER_ADMIN', 'ULTRA_SUPER_ADMIN']
/** How far back the name suggestions look. */
const RECENT_DAYS = 120

export async function GET() {
  const session = await getServerSession(authOptions)
  if (!session || !ADMIN_ROLES.includes(session.user.role)) return buildApiError('Forbidden', 403)

  const config = await getAgendaEmailConfig()
  const groups = await prisma.booking.groupBy({
    by: ['fileHandler'],
    where: { createdAt: { gte: new Date(Date.now() - RECENT_DAYS * 86_400_000) }, fileHandler: { not: null } },
    _count: { _all: true },
  }).catch(() => [])

  const names = groups
    .map(g => ({ name: (g.fileHandler ?? '').trim(), bookings: g._count._all }))
    .filter(n => n.name && !isPlaceholderFileHandler(n.name))
    .sort((a, b) => b.bookings - a.bookings)
    .slice(0, 80)

  const recent = await Promise.all(names.map(async n => {
    const r = await resolveFileHandlerEmail(n.name, config).catch(() => null)
    return { ...n, email: r?.email ?? null, source: r?.source ?? null }
  }))
  return buildApiSuccess({ config, recent })
}

export async function POST(req: NextRequest) {
  const session = await getServerSession(authOptions)
  if (!session || !ADMIN_ROLES.includes(session.user.role)) return buildApiError('Forbidden', 403)
  const body = await req.json().catch(() => null) as Partial<AgendaEmailConfig> | null
  if (!body) return buildApiError('Invalid request body')

  const config = await saveAgendaEmailConfig({
    defaultCc: Array.isArray(body.defaultCc) ? body.defaultCc : [],
    ccFileHandler: body.ccFileHandler !== false,
    handlers: Array.isArray(body.handlers) ? body.handlers : [],
  })
  await logActivity({
    userId: session.user.id, action: 'AGENDA_EMAIL_SETTINGS', entityType: 'SystemSetting', entityId: 'agenda_email_config',
    details: { defaultCc: config.defaultCc, ccFileHandler: config.ccFileHandler, handlers: config.handlers.length },
  }).catch(() => undefined)
  return buildApiSuccess({ config }, 'Agenda email settings saved')
}
