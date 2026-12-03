import { NextRequest } from 'next/server'
import { buildApiError, buildApiSuccess } from '@/lib/utils'
import { buildAutomation } from '@/lib/mc-auto-report/build'
import { sanitizeAutomation } from '@/lib/mc-auto-report/types'
import { isWithin24hWindow } from '@/lib/whatsapp'
import { autoSession, lockCountry } from '../session'

export const dynamic = 'force-dynamic'
export const maxDuration = 120

/**
 * POST { automation, format? } — build the report from an unsaved draft and
 * return what would be sent: the email HTML, the WhatsApp text, the counts and
 * whether each WhatsApp number is inside its 24-hour window. `format: 'xlsx'`
 * returns the Excel file instead. Read-only: nothing is sent or saved.
 */
export async function POST(req: NextRequest) {
  const { s, error } = await autoSession()
  if (error) return error
  const body = await req.json().catch(() => null) as { automation?: unknown; format?: string } | null
  if (!body?.automation) return buildApiError('Nothing to preview')

  const draft = lockCountry({ ...sanitizeAutomation(body.automation), id: 'preview' }, s!)
  try {
    const built = await buildAutomation(draft, { withExcel: body.format === 'xlsx' })
    if (body.format === 'xlsx') {
      if (!built.excel) return buildApiError('Turn on "Attach Excel" to build the file')
      return new Response(new Uint8Array(built.excel.buffer), {
        headers: {
          'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
          'Content-Disposition': `attachment; filename="${built.excel.filename}"`,
        },
      })
    }
    const waWindow = draft.whatsapp.enabled
      ? await Promise.all(draft.whatsapp.numbers.map(async p => ({ phone: p, open: await isWithin24hWindow(p).catch(() => false) })))
      : []
    return buildApiSuccess({
      subject: built.subject,
      html: built.html,
      whatsapp: built.whatsapp,
      window: built.window,
      stats: built.stats,
      trackers: built.trackers.map(t => ({ id: t.tracker!.id, label: t.tracker!.label, emoji: t.tracker!.emoji, color: t.tracker!.color, movements: t.movements, tours: t.tours, adults: t.adults, children: t.children, guests: t.guests, needsDriver: t.needsDriver })),
      other: built.other ? { movements: built.other.movements, tours: built.other.tours, guests: built.other.guests } : null,
      filterChips: built.filterChips,
      waWindow,
    })
  } catch (err) {
    console.error('[mc-automations] preview failed', err)
    return buildApiError(err instanceof Error ? err.message : 'Preview failed', 500)
  }
}
