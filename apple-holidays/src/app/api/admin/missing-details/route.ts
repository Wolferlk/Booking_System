/**
 * Settings → Tour Missing Details.
 *
 *  GET                                  settings + run history + template info
 *  GET  ?plan=1                         what today's round would do (sends nothing)
 *  POST { action: 'save', settings }
 *  POST { action: 'run' }               run the round now (respects every rule except the clock)
 *  POST { action: 'test', ref, to }     render that booking's mail, send ONLY to `to`
 *  POST { action: 'sweep' }             read replies with AI now
 *  POST { action: 'template' }          submit the WhatsApp template to Meta for approval
 *
 * Managers only: SUPER_ADMIN, ULTRA_SUPER_ADMIN, TE_USER, GT_TE_USER.
 */
import { NextRequest } from 'next/server'
import { buildApiError, buildApiSuccess } from '@/lib/utils'
import { reconfirmViewer } from '@/lib/reconfirmation/session'
import { logActivity } from '@/lib/activity'
import { createMetaTemplate } from '@/lib/whatsapp'
import { getMdConfig, saveMdConfig } from '@/lib/missing-details/store'
import { planRound, runRound } from '@/lib/missing-details/runner'
import { sendTestMail, WA_TEMPLATE_LANG, WA_TEMPLATE_NAME } from '@/lib/missing-details/outreach'
import { sweepReplies } from '@/lib/missing-details/ai-reply'
import { WA_TEMPLATE_BODY, WA_TEMPLATE_FOOTER } from '@/lib/missing-details/render'
import { isEmailAddress } from '@/lib/missing-details/shared'

export const dynamic = 'force-dynamic'
export const maxDuration = 300

const TEMPLATE_EXAMPLES = ['Nimal', 'VN43915', '24 Dec 2026', 'arrival flight and hotel name for Hanoi', 'https://ops.aahaas.com/missing-details/VN43915?t=46c05230e67629e60867b7aeb5c68f8c']

async function manager() {
  const v = await reconfirmViewer()
  if (v instanceof Response) return v
  if (!v.canManage) return buildApiError('Forbidden', 403)
  return v
}

export async function GET(req: NextRequest) {
  const v = await manager()
  if (v instanceof Response) return v
  const cfg = await getMdConfig()
  if (req.nextUrl.searchParams.get('plan') === '1') {
    try {
      const plan = await planRound(cfg)
      return buildApiSuccess({ today: plan.today, lines: plan.lines })
    } catch (err) {
      return buildApiError(err instanceof Error ? err.message : 'Could not build the plan', 500)
    }
  }
  return buildApiSuccess({
    settings: cfg,
    template: { name: WA_TEMPLATE_NAME, language: WA_TEMPLATE_LANG, body: WA_TEMPLATE_BODY, footer: WA_TEMPLATE_FOOTER },
  })
}

export async function POST(req: NextRequest) {
  const v = await manager()
  if (v instanceof Response) return v
  const body = await req.json().catch(() => ({})) as Record<string, unknown>
  const action = String(body.action ?? '')
  try {
    switch (action) {
      case 'save': {
        const saved = await saveMdConfig(body.settings)
        await logActivity({ userId: v.id, action: 'SETTINGS_UPDATED', entityType: 'SystemSetting', entityId: 'missing_details_config', details: { setting: 'Tour Missing Details', automation: saved.enabled ? 'ON' : 'OFF' } }).catch(() => undefined)
        return buildApiSuccess({ settings: saved }, 'Saved')
      }
      case 'run': {
        const r = await runRound({ trigger: 'manual', by: v.name })
        return buildApiSuccess(r, `Done — ${r.firstMails} first mails, ${r.reminders} reminders, ${r.whatsapps} WhatsApp, ${r.failed} failed`)
      }
      case 'test': {
        const ref = String(body.ref ?? '').trim()
        const to = String(body.to ?? '').trim()
        if (!ref) return buildApiError('Booking ref is required')
        if (!isEmailAddress(to)) return buildApiError('Enter a valid email address')
        await sendTestMail(ref, to)
        return buildApiSuccess(null, `Test mail sent to ${to}`)
      }
      case 'sweep': {
        const r = await sweepReplies()
        return buildApiSuccess(r, `${r.newReplies} new repl${r.newReplies === 1 ? 'y' : 'ies'} · ${r.applied} applied · ${r.suggested} queued`)
      }
      case 'template': {
        const r = await createMetaTemplate({
          name: WA_TEMPLATE_NAME, category: 'UTILITY', language: WA_TEMPLATE_LANG,
          bodyText: WA_TEMPLATE_BODY, bodyExamples: TEMPLATE_EXAMPLES, footerText: WA_TEMPLATE_FOOTER,
        })
        return buildApiSuccess(r, `Template submitted to Meta — status ${r.status}`)
      }
      default:
        return buildApiError('Unknown action')
    }
  } catch (err) {
    return buildApiError(err instanceof Error ? err.message : 'Failed', 500)
  }
}
