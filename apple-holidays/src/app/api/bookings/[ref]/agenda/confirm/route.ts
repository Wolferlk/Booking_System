import { NextRequest } from 'next/server'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import { buildApiError, buildApiSuccess } from '@/lib/utils'
import {
  canSealAgenda, chartFingerprint, confirmAgenda, readAgendaSeal, releaseAgenda, type AgendaSeal,
} from '@/lib/agenda-confirm'
import { releaseAfterConfirm } from '@/lib/agenda-release/engine'
import { resumeCallsAfterConfirm } from '@/lib/agenda-gate'
import { ackAmendments, reviewAmendments } from '@/lib/agenda-amendment-alert'
import { getPendingUpdates } from '@/lib/as-update-log'

export const dynamic = 'force-dynamic'

/**
 * Agenda Confirmed seal — see src/lib/agenda-confirm.ts.
 *   GET  → { seal, canSeal, drifted, currentCount }
 *   POST { action: 'confirm', note? } | { action: 'release', reason? }
 *        | { action: 'ack', note? }     — acknowledge "amended after confirmation" alerts (step 1)
 *        | { action: 'review', note? }  — close them ("done — agenda still right")
 *   `asPending` = an Apple System update found for this booking and held back
 *   for a person (lib/as-update-log.ts) — the update step offers to review it.
 */
async function view(ref: string, role: string | null | undefined, seal?: AgendaSeal) {
  const s = seal ?? await readAgendaSeal(ref)
  const fp = await chartFingerprint(ref)
  const hasOpen = s.sealed && (s.amendments ?? []).some(a => !a.reviewedAt)
  const pending = hasOpen ? await getPendingUpdates([ref]).catch(() => null) : null
  const p = pending?.get(ref) ?? pending?.get(ref.toUpperCase()) ?? null
  return {
    seal: s,
    asPending: p ? { at: p.at, changed: p.changed ?? [], reason: p.reason ?? null } : null,
    canSeal: canSealAgenda(role),
    currentCount: fp?.count ?? 0,
    // Changed since it was confirmed (by a path that ignores the seal, or a
    // DB fix) — the page asks for a fresh look rather than hiding it.
    drifted: Boolean(s.sealed && fp && s.fingerprint && fp.fingerprint !== s.fingerprint),
  }
}

export async function GET(_req: NextRequest, { params }: { params: { ref: string } }) {
  const session = await getServerSession(authOptions)
  if (!session) return buildApiError('Unauthorized', 401)
  return buildApiSuccess(await view(params.ref, session.user.role))
}

export async function POST(req: NextRequest, { params }: { params: { ref: string } }) {
  const session = await getServerSession(authOptions)
  if (!session) return buildApiError('Unauthorized', 401)
  if (!canSealAgenda(session.user.role)) {
    return buildApiError('Only Travel Experience (or an admin) can confirm or unlock an agenda', 403)
  }
  const body = await req.json().catch(() => ({})) as { action?: string; note?: string; reason?: string }
  const actor = { id: session.user.id, name: session.user.name || session.user.email || null, role: session.user.role }
  try {
    if (body.action === 'confirm') {
      const seal = await confirmAgenda(params.ref, actor, body.note)
      // Confirmation is what releases the agenda to the guest. Already inside
      // the D-3 window (or re-confirmed with changes after a send)? It goes now.
      releaseAfterConfirm(params.ref)
      // AI calls the agenda gate paused for this trip come back now.
      resumeCallsAfterConfirm(params.ref)
      return buildApiSuccess(await view(params.ref, session.user.role, seal), 'Agenda confirmed and locked')
    }
    if (body.action === 'release') {
      const seal = await releaseAgenda(params.ref, actor, body.reason)
      return buildApiSuccess(await view(params.ref, session.user.role, seal), 'Agenda unlocked for editing')
    }
    if (body.action === 'ack') {
      const n = await ackAmendments(params.ref, actor, body.note)
      return buildApiSuccess(await view(params.ref, session.user.role), n ? `Acknowledged ${n} amendment${n === 1 ? '' : 's'} — now update the booking / agenda` : 'Already acknowledged')
    }
    if (body.action === 'review') {
      const n = await reviewAmendments(params.ref, actor, body.note)
      return buildApiSuccess(await view(params.ref, session.user.role), n ? `Marked ${n} amendment${n === 1 ? '' : 's'} reviewed` : 'Nothing to review')
    }
    return buildApiError('action must be confirm, release, ack or review', 400)
  } catch (err) {
    return buildApiError(err instanceof Error ? err.message : 'Could not update the seal', 400)
  }
}
