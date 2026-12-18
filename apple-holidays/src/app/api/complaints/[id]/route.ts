/**
 * GET  /api/complaints/:id   — one complaint + timeline + context (WhatsApp thread around it).
 * POST /api/complaints/:id   — { action: ack|resolve|reopen|assign|note|notify|kind, note?, team?, kind? }
 */
import { NextRequest } from 'next/server'
import { prisma } from '@/lib/prisma'
import { buildApiError, buildApiSuccess } from '@/lib/utils'
import { isInCountryScope } from '@/lib/country-detection'
import { complaintError, complaintViewer, type ComplaintViewer } from '@/lib/complaints/session'
import {
  applyComplaintAction, claimNotification, getComplaint, listEvents, ComplaintError,
} from '@/lib/complaints/store'
import { getComplaintSettings } from '@/lib/complaints/settings'
import { notifyComplaint } from '@/lib/complaints/notify'
import { deliveryStatuses } from '@/lib/complaints/wa'
import type { Complaint } from '@/lib/complaints/types'

export const dynamic = 'force-dynamic'

function visible(c: Complaint, v: ComplaintViewer): boolean {
  if (!v.countries || !c.country) return true
  return v.countries.some(x => isInCountryScope(c.country, x))
}

export async function GET(_req: NextRequest, { params }: { params: { id: string } }) {
  const viewer = await complaintViewer()
  if (viewer instanceof Response) return viewer
  try {
    const c = await getComplaint(params.id)
    if (!c || !visible(c, viewer)) return buildApiError('Complaint not found', 404)
    const events = await listEvents(c.id)

    // WhatsApp: the conversation around the complaint, both directions.
    let thread: { id: string; direction: string; body: string | null; senderName: string | null; createdAt: string }[] = []
    if (c.phone) {
      const at = new Date(c.raisedAt)
      const rows = await prisma.whatsAppMessage.findMany({
        where: { phone: c.phone, createdAt: { gte: new Date(at.getTime() - 12 * 3600_000), lte: new Date(at.getTime() + 24 * 3600_000) } },
        orderBy: { createdAt: 'asc' },
        take: 40,
        select: { id: true, direction: true, body: true, senderName: true, createdAt: true },
      })
      thread = rows.map(r => ({ ...r, createdAt: r.createdAt.toISOString() }))
    }

    const booking = c.bookingRef
      ? await prisma.booking.findUnique({
          where: { bookingRef: c.bookingRef },
          select: { bookingRef: true, arrivalDate: true, agent: true, status: true, tourDestination: true, contactPhone: true },
        }).catch(() => null)
      : null

    // Live delivery receipts for the team-alert WhatsApps (wamid → sent/delivered/read/failed).
    const wamids = events.flatMap(e => {
      const wa = (e.meta as { wa?: { wamid?: string | null }[] | null } | null)?.wa
      return Array.isArray(wa) ? wa.map(a => a?.wamid ?? '').filter(Boolean) : []
    })
    const waStatus = await deliveryStatuses(wamids)

    return buildApiSuccess({ complaint: c, events, thread, booking, waStatus })
  } catch (err) {
    return complaintError(err, 'get')
  }
}

export async function POST(req: NextRequest, { params }: { params: { id: string } }) {
  const viewer = await complaintViewer()
  if (viewer instanceof Response) return viewer
  const body = (await req.json().catch(() => null)) as { action?: string; note?: string; team?: string | null; kind?: string } | null
  const action = body?.action
  const note = typeof body?.note === 'string' && body.note.trim() ? body.note.trim().slice(0, 2000) : null
  const user = { id: viewer.id, name: viewer.name }

  try {
    const c = await getComplaint(params.id)
    if (!c || !visible(c, viewer)) return buildApiError('Complaint not found', 404)

    if (action === 'notify') {
      const s = await getComplaintSettings()
      if (!s.teams.find(t => t.id === c.team) && !s.autoAlert.ccEmails.length) {
        throw new ComplaintError('Assign a team with an email or WhatsApp number first.')
      }
      if (!(await claimNotification(c.id, true))) throw new ComplaintError('An alert for this complaint is being sent right now.')
      const outcome = await notifyComplaint(c, s, { force: true, by: user })
      return buildApiSuccess({ complaint: await getComplaint(c.id), outcome })
    }

    if (action === 'assign') {
      const s = await getComplaintSettings()
      const team = body?.team ? String(body.team) : null
      if (team && !s.teams.some(t => t.id === team)) throw new ComplaintError('Unknown team')
      const r = await applyComplaintAction({ id: c.id, action: 'assign', note, team, user })
      return buildApiSuccess(r)
    }

    if (action === 'kind') {
      // Move between Complaints and Guest requests.
      const r = await applyComplaintAction({ id: c.id, action: 'kind', note, user, kind: body?.kind === 'request' ? 'request' : 'complaint' })
      return buildApiSuccess(r)
    }

    if (action === 'ack' || action === 'resolve' || action === 'reopen' || action === 'note') {
      const r = await applyComplaintAction({ id: c.id, action, note, user })
      return buildApiSuccess(r)
    }
    return buildApiError('Unknown action')
  } catch (err) {
    return complaintError(err, `action ${action}`)
  }
}
