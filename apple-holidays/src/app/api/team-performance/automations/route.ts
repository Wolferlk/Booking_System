/**
 * /api/team-performance/automations — scheduled team / personal performance mails.
 *
 * GET     list (+ next send time), a blank template, the staff directory for
 *         the people / recipient pickers, and recent recipients
 * POST    { action: 'save', automation }                 create / update
 *         { action: 'test', automation, emails: [] }     send to those addresses only (not logged)
 *         { action: 'send', id }                         send now to the saved recipients (logged)
 * DELETE  ?id=
 *
 * Admin-only. Nothing sends on a schedule until an automation is switched on.
 */
import { NextRequest } from 'next/server'
import { buildApiError, buildApiSuccess } from '@/lib/utils'
import { requireAdmin } from '@/lib/team-performance/access'
import {
  AutoError, blankAutomation, deleteAutomation, getAutomation, listAutomations, saveAutomation, sanitizeAutomation,
  type TeamPerfAutomation,
} from '@/lib/team-performance/automations'
import { nextRunLabel, sendTeamPerfAutomation } from '@/lib/team-performance/runner'
import { loadDirectory } from '@/lib/team-performance/people'
import { getSettings } from '@/lib/team-performance/settings'

export const dynamic = 'force-dynamic'
export const maxDuration = 300

export async function GET() {
  const v = await requireAdmin()
  if (v instanceof Response) return v
  const [list, dir, s] = await Promise.all([listAutomations(), loadDirectory(), getSettings()])
  const recent = new Map<string, number>()
  for (const a of list) for (const e of [...a.email.to, ...a.email.cc, ...a.email.bcc]) recent.set(e, (recent.get(e) ?? 0) + 1)
  const blank = blankAutomation()
  return buildApiSuccess({
    automations: list.map(a => ({ ...a, nextRun: nextRunLabel(a) })),
    blank: { ...blank, schedule: { ...blank.schedule, timezone: s.timezone } },
    staff: Array.from(dir.users.values())
      .filter(u => u.isActive)
      .map(u => ({ id: u.id, name: u.name, email: u.email, role: u.role, country: u.country }))
      .sort((a, b) => a.name.localeCompare(b.name)),
    recentRecipients: Array.from(recent.entries()).sort((a, b) => b[1] - a[1]).map(([e]) => e).slice(0, 20),
    me: { name: v.name, email: v.email },
  })
}

export async function POST(req: NextRequest) {
  const v = await requireAdmin()
  if (v instanceof Response) return v
  const body = await req.json().catch(() => null) as { action?: string; automation?: unknown; id?: string; emails?: unknown } | null
  if (!body) return buildApiError('Invalid body')
  try {
    if (body.action === 'test') {
      const emails = (Array.isArray(body.emails) ? body.emails : []).map(e => String(e).trim()).filter(e => e.includes('@')).slice(0, 5)
      if (!emails.length) return buildApiError('Add at least one email address for the test')
      const draft = { ...sanitizeAutomation(body.automation), id: '', history: [] } as unknown as TeamPerfAutomation
      const r = await sendTeamPerfAutomation(draft, { trigger: 'test', by: v.name, testEmails: emails, record: false })
      return buildApiSuccess(r)
    }
    if (body.action === 'send') {
      const a = body.id ? await getAutomation(body.id) : null
      if (!a) return buildApiError('Automation not found', 404)
      const r = await sendTeamPerfAutomation(a, { trigger: 'manual', by: v.name })
      return buildApiSuccess(r)
    }
    const saved = await saveAutomation(body.automation, { id: v.id, name: v.name })
    return buildApiSuccess({ ...saved, nextRun: nextRunLabel(saved) })
  } catch (err) {
    if (err instanceof AutoError) return buildApiError(err.message, err.status)
    console.error('[team-performance automations]', err)
    return buildApiError(err instanceof Error ? err.message : 'Failed', 500)
  }
}

export async function DELETE(req: NextRequest) {
  const v = await requireAdmin()
  if (v instanceof Response) return v
  const id = req.nextUrl.searchParams.get('id')
  if (!id) return buildApiError('id is required')
  try {
    await deleteAutomation(id)
    return buildApiSuccess({ deleted: id })
  } catch (err) {
    if (err instanceof AutoError) return buildApiError(err.message, err.status)
    return buildApiError(err instanceof Error ? err.message : 'Failed', 500)
  }
}
