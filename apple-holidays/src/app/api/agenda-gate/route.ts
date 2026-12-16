/**
 * Settings → "Guest contact only after agenda confirmed".
 *
 *   GET → { gate, calls, release, proof, canManage }
 *         proof = what actually happened in the last 7 days (agenda sends by
 *         channel, held now, call-gate heartbeat) so the card shows it works.
 *   PUT { dailyWhatsapp?, dailyEmail?, calls?, fromArrival? }
 *         calls → both the reconfirmation desk (reconfirm_settings.requireConfirmedAgenda)
 *                 and the call-server pause (agenda_gate_settings.tourCalls).
 *
 * Writes only system_settings rows.
 */
import { NextRequest } from 'next/server'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import { prisma } from '@/lib/prisma'
import { buildApiError, buildApiSuccess } from '@/lib/utils'
import { canSealAgenda } from '@/lib/agenda-confirm'
import { getAgendaGate, getEffectiveGate, readCallGateEngine, saveAgendaGate } from '@/lib/agenda-gate'
import { getSettings as getReconfirmSettings, saveSettings as saveReconfirmSettings } from '@/lib/reconfirmation/store'
import { RECONFIRM_ADMIN_ROLES } from '@/lib/reconfirmation/session'
import { getReleaseEngine, getReleaseSettings } from '@/lib/agenda-release/store'
import { RELEASE_KEY_PREFIX, type ReleaseRecord } from '@/lib/agenda-release/shared'

export const dynamic = 'force-dynamic'

const VIEW_ROLES = ['BT_USER', 'GT_USER', 'TE_USER', 'GT_TE_USER', 'AC_USER', 'SUPER_ADMIN', 'ULTRA_SUPER_ADMIN']

async function proof() {
  const since = Date.now() - 7 * 86_400_000
  const rows = await prisma.systemSetting.findMany({
    where: { key: { startsWith: RELEASE_KEY_PREFIX }, updatedAt: { gte: new Date(since) } },
    select: { value: true },
    take: 3000,
  }).catch(() => [])
  let bookings = 0, whatsappOk = 0, whatsappFailed = 0, emailOk = 0, emailFailed = 0, noEmailAddress = 0
  for (const r of rows) {
    let rec: ReleaseRecord | null = null
    try { rec = JSON.parse(r.value) as ReleaseRecord } catch { continue }
    const sends = (rec?.sends ?? []).filter(s => Date.parse(s.at) >= since)
    if (!sends.length) continue
    bookings++
    for (const s of sends) {
      for (const w of s.whatsapp ?? []) { if (w.ok) whatsappOk++; else whatsappFailed++ }
      if (s.email) { if (s.email.ok) emailOk++; else emailFailed++ }
      else if (!(s.skipped ?? []).some(x => /^email/i.test(x))) noEmailAddress++
    }
  }
  const [releaseEngine, callGate, reconfirmEngine] = await Promise.all([
    getReleaseEngine(),
    readCallGateEngine(),
    prisma.systemSetting.findUnique({ where: { key: 'reconfirm_engine_state' } }).then(r => {
      try { return r?.value ? JSON.parse(r.value) as { lastTickAt?: string; lastSummary?: string } : null } catch { return null }
    }).catch(() => null),
  ])
  return {
    last7: { bookings, whatsappOk, whatsappFailed, emailOk, emailFailed, noEmailAddress },
    releaseEngine,
    reconfirmEngine: { lastTickAt: reconfirmEngine?.lastTickAt ?? null, lastSummary: reconfirmEngine?.lastSummary ?? null },
    callGate,
  }
}

async function view(role: string) {
  const [gate, eff, rc, release, p] = await Promise.all([getAgendaGate(), getEffectiveGate(), getReconfirmSettings(), getReleaseSettings(), proof()])
  return {
    gate,
    // What the senders actually obey: the switches above, forced ON while the
    // Reconfirmation master "Only after TE confirms the agenda" is ON.
    effective: {
      master: eff.master,
      dailyWhatsapp: eff.dailyWhatsapp,
      dailyEmail: eff.dailyEmail,
      tourCalls: eff.tourCalls,
      tripPageReminder: eff.tripPageReminder,
      fromArrival: eff.fromArrival,
    },
    calls: {
      on: eff.tourCalls && rc.requireConfirmedAgenda,
      desk: rc.requireConfirmedAgenda,
      server: eff.tourCalls,
      deskEngineOn: rc.enabled,
      deskUpdatedBy: rc.updatedBy ?? null,
      deskUpdatedAt: rc.updatedAt ?? null,
    },
    release: { enabled: release.enabled, email: release.email, whatsapp: release.whatsapp, leadDays: release.leadDays },
    proof: p,
    canManage: RECONFIRM_ADMIN_ROLES.includes(role),
  }
}

export async function GET() {
  const session = await getServerSession(authOptions)
  if (!session) return buildApiError('Unauthorized', 401)
  const role = String(session.user.role)
  if (!VIEW_ROLES.includes(role) && !canSealAgenda(role)) return buildApiError('Forbidden', 403)
  return buildApiSuccess(await view(role))
}

export async function PUT(req: NextRequest) {
  const session = await getServerSession(authOptions)
  if (!session) return buildApiError('Unauthorized', 401)
  const role = String(session.user.role)
  if (!RECONFIRM_ADMIN_ROLES.includes(role)) return buildApiError('Only TE leads and admins can change this', 403)
  const body = (await req.json().catch(() => null)) as {
    dailyWhatsapp?: boolean; dailyEmail?: boolean; calls?: boolean; fromArrival?: string | null
  } | null
  if (!body || typeof body !== 'object') return buildApiError('Send the settings as JSON')
  if (body.fromArrival != null && !/^\d{4}-\d{2}-\d{2}$/.test(body.fromArrival)) return buildApiError('Start date must be YYYY-MM-DD')
  const by = session.user.name || session.user.email || 'Staff'

  await saveAgendaGate({
    ...(typeof body.dailyWhatsapp === 'boolean' ? { dailyWhatsapp: body.dailyWhatsapp } : {}),
    ...(typeof body.dailyEmail === 'boolean' ? { dailyEmail: body.dailyEmail } : {}),
    ...(typeof body.calls === 'boolean' ? { tourCalls: body.calls } : {}),
    ...(body.fromArrival !== undefined ? { fromArrival: body.fromArrival } : {}),
  }, by)
  if (typeof body.calls === 'boolean') {
    const rc = await getReconfirmSettings()
    if (rc.requireConfirmedAgenda !== body.calls) await saveReconfirmSettings({ requireConfirmedAgenda: body.calls }, by)
  }
  return buildApiSuccess(await view(role), 'Saved')
}
