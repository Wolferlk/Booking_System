/**
 * SIC templates — the Vietnam desk's saved seat-in-coach tours.
 *   GET     everyone on the VN desk (the editor's template picker + the tab)
 *   POST    agenda:edit — create; body { ...template }
 *   PUT     agenda:edit — update; body { id, ...template }  or  { id, use: true } (count a use)
 *   DELETE  agenda:edit — ?id=
 */
import { NextRequest } from 'next/server'
import { buildApiError, buildApiSuccess } from '@/lib/utils'
import { vnDeskGuard } from '@/lib/vn-services/guard'
import { sanitiseTemplateInput } from '@/lib/vn-services/sic-templates-shared'
import {
  createSicTemplate, deleteSicTemplate, listSicTemplates, markSicTemplateUsed, updateSicTemplate,
} from '@/lib/vn-services/sic-templates'

export const dynamic = 'force-dynamic'

export async function GET() {
  const g = await vnDeskGuard('agenda:read')
  if ('error' in g) return g.error
  try {
    return buildApiSuccess({ templates: await listSicTemplates(), canEdit: g.canEdit })
  } catch (err) {
    console.error('[sic-templates GET] failed:', err)
    return buildApiError('Could not load SIC templates', 500)
  }
}

export async function POST(req: NextRequest) {
  const g = await vnDeskGuard('agenda:edit')
  if ('error' in g) return g.error
  const clean = sanitiseTemplateInput(await req.json().catch(() => null))
  if (!clean.ok) return buildApiError(clean.error)
  try {
    const res = await createSicTemplate(clean.value, g.actor)
    if ('error' in res) return buildApiError(res.error, 409)
    console.log(`[sic-templates] "${res.template.name}" created by ${g.actor.name ?? g.actor.id}`)
    return buildApiSuccess(res.template, 'Template saved')
  } catch (err) {
    console.error('[sic-templates POST] failed:', err)
    return buildApiError('Could not save the template', 500)
  }
}

export async function PUT(req: NextRequest) {
  const g = await vnDeskGuard('agenda:edit')
  if ('error' in g) return g.error
  const body = await req.json().catch(() => null) as Record<string, unknown> | null
  const id = typeof body?.id === 'string' ? body.id : ''
  if (!id) return buildApiError('Which template?')
  try {
    if (body?.use === true) {
      await markSicTemplateUsed(id)
      return buildApiSuccess({ id })
    }
    const clean = sanitiseTemplateInput(body)
    if (!clean.ok) return buildApiError(clean.error)
    const res = await updateSicTemplate(id, clean.value, g.actor)
    if ('error' in res) return buildApiError(res.error, res.error === 'Template not found' ? 404 : 409)
    console.log(`[sic-templates] "${res.template.name}" updated by ${g.actor.name ?? g.actor.id}`)
    return buildApiSuccess(res.template, 'Template updated')
  } catch (err) {
    console.error('[sic-templates PUT] failed:', err)
    return buildApiError('Could not update the template', 500)
  }
}

export async function DELETE(req: NextRequest) {
  const g = await vnDeskGuard('agenda:edit')
  if ('error' in g) return g.error
  const id = req.nextUrl.searchParams.get('id') ?? ''
  try {
    const ok = await deleteSicTemplate(id)
    if (!ok) return buildApiError('Template not found', 404)
    console.log(`[sic-templates] ${id} deleted by ${g.actor.name ?? g.actor.id}`)
    return buildApiSuccess({ id }, 'Template deleted')
  } catch (err) {
    console.error('[sic-templates DELETE] failed:', err)
    return buildApiError('Could not delete the template', 500)
  }
}
