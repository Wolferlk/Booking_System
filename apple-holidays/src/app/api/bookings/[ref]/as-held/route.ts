/**
 * An AppleSystem amendment the daily / near-term check held back for a person
 * (agent switch, big total move, dates moved far, hotels or itinerary mostly
 * gone) — shown on the booking page, decided there.
 *
 *   GET  → { pending, kept }   what is waiting, and what was kept before
 *   POST { decisions: { [field | 'section:<name>']: 'take' | 'keep' } }
 *        take → written from AppleSystem now (same engine as Fetch Data from API)
 *        keep → OPS's value stays; recorded against AppleSystem's exact value,
 *               so the same difference is never held again (a NEW value is)
 *        Anything not named defaults to take. Hand-edited fields parked for
 *        Replace / Skip are never touched here.
 *
 * VN44182 (22–23 Dec): the amendment sat in "Needs review" with nobody told,
 * and was finally typed in by hand.
 */
import { NextRequest } from 'next/server'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import { prisma } from '@/lib/prisma'
import { buildApiError, buildApiSuccess } from '@/lib/utils'
import { hasPermission } from '@/lib/rbac'
import { isInCountryScope, type OperationCountry } from '@/lib/country-detection'
import { syncBookingFromAs, AsSyncError, AsSyncStaleError, type SyncSection } from '@/lib/as-booking-sync'
import {
  addKeptValues, clearPendingUpdate, getKeptValues, getPendingUpdates, isKept, valueHash, type KeptValue,
} from '@/lib/as-update-log'
import { sectionSignature } from '@/lib/as-upcoming-sync'
import { logBookingEvent } from '@/lib/booking-logs'

export const dynamic = 'force-dynamic'
export const maxDuration = 60

async function loadScoped(ref: string, sessionCountry: OperationCountry | undefined) {
  const booking = await prisma.booking.findUnique({
    where: { bookingRef: ref },
    select: { id: true, bookingRef: true, operationCountry: true },
  })
  if (!booking) return { error: buildApiError('Booking not found', 404) }
  if (sessionCountry && sessionCountry !== 'ALL' && !isInCountryScope(booking.operationCountry as OperationCountry, sessionCountry)) {
    return { error: buildApiError('Forbidden — this booking belongs to another country.', 403) }
  }
  return { booking }
}

export async function GET(_req: NextRequest, { params }: { params: { ref: string } }) {
  const session = await getServerSession(authOptions)
  if (!session?.user) return buildApiError('Unauthorized', 401)
  if (session.user.role === 'CLIENT') return buildApiError('Forbidden', 403)
  const { booking, error } = await loadScoped(params.ref, session.user.country as OperationCountry | undefined)
  if (error) return error
  const [pending, kept] = await Promise.all([
    getPendingUpdates([booking!.bookingRef]),
    getKeptValues([booking!.bookingRef]),
  ])
  return buildApiSuccess({
    pending: pending.get(booking!.bookingRef) ?? null,
    kept: kept.get(booking!.bookingRef) ?? [],
    canDecide: hasPermission(session.user.role, 'booking:edit'),
  })
}

export async function POST(req: NextRequest, { params }: { params: { ref: string } }) {
  const session = await getServerSession(authOptions)
  if (!session?.user) return buildApiError('Unauthorized', 401)
  if (session.user.role === 'CLIENT' || !hasPermission(session.user.role, 'booking:edit')) {
    return buildApiError('Forbidden', 403)
  }
  const { booking, error } = await loadScoped(params.ref, session.user.country as OperationCountry | undefined)
  if (error) return error
  const ref = booking!.bookingRef
  const actorName = session.user.name || session.user.email || 'Unknown user'

  const body = (await req.json().catch(() => ({}))) as { decisions?: Record<string, unknown> }
  const decisions = new Map<string, 'take' | 'keep'>()
  for (const [k, v] of Object.entries(body.decisions ?? {})) {
    if (v === 'take' || v === 'keep') decisions.set(k, v)
  }

  try {
    // Always decide on what AppleSystem says NOW, never on the stored copy.
    const preview = await syncBookingFromAs(ref, { actorId: session.user.id, actorName, mode: 'manual', preview: true })
    const kept = (await getKeptValues([ref])).get(ref) ?? []
    const at = new Date().toISOString()

    const fields = preview.fields.filter((f) => !isKept(kept, f.field, f.to))
    const sections = preview.sections.filter((s) => !s.skipped && !isKept(kept, `section:${s.section}`, sectionSignature(preview, s.section)))

    const takeFields = fields.filter((f) => decisions.get(f.field) !== 'keep')
    const keepFields = fields.filter((f) => decisions.get(f.field) === 'keep')
    const takeSections = sections.filter((s) => decisions.get(`section:${s.section}`) !== 'keep')
    const keepSections = sections.filter((s) => decisions.get(`section:${s.section}`) === 'keep')

    const keptNow: KeptValue[] = [
      ...keepFields.map((f) => ({ field: f.field, to: f.to, toHash: valueHash(f.to), kept: f.from, by: actorName, at })),
      ...keepSections.map((s) => {
        const sig = sectionSignature(preview, s.section)
        return { field: `section:${s.section}`, to: `${s.newCount} row(s) from AppleSystem`, toHash: valueHash(sig), kept: `${s.previousCount} row(s) in OPS`, by: actorName, at }
      }),
    ]
    await addKeptValues(ref, keptNow)

    let applied: string[] = []
    if (takeFields.length || takeSections.length) {
      const result = await syncBookingFromAs(ref, {
        actorId: session.user.id,
        actorName,
        mode: 'manual',
        selection: {
          fields: takeFields.map((f) => f.field),
          sections: takeSections.map((s) => s.section as SyncSection),
          conflicts: [],
          keptConflicts: [],
          fingerprint: preview.fingerprint,
        },
      })
      applied = [...result.fields.map((f) => f.field), ...result.sections.filter((s) => !s.skipped).map((s) => s.section)]
    }
    await clearPendingUpdate(ref)

    const keptNames = keptNow.map((k) => k.field.replace(/^section:/, ''))
    await logBookingEvent({
      bookingRef: ref,
      section: 'overview',
      action: 'as_held_decided',
      summary: `Apple System amendment decided — ${[
        applied.length && `taken: ${applied.join(', ')}`,
        keptNames.length && `kept OPS: ${keptNames.join(', ')}`,
      ].filter(Boolean).join(' · ') || 'nothing left to change'}`,
      changes: [
        ...takeFields.map((f) => ({ field: f.field, from: f.from, to: f.to })),
        ...keepFields.map((f) => ({ field: `${f.field} (kept)`, from: f.to, to: f.from })),
      ],
      status: 'ok',
      actor: { id: session.user.id, name: actorName },
    }).catch(() => { /* informational */ })

    const parts = [
      applied.length ? `${applied.length} change(s) taken from Apple System` : null,
      keptNames.length ? `${keptNames.length} kept as OPS has them` : null,
    ].filter(Boolean)
    return buildApiSuccess(
      { applied, kept: keptNames },
      parts.length ? `${parts.join(', ')}.` : 'Nothing left to decide — OPS already matches Apple System.',
    )
  } catch (err) {
    if (err instanceof AsSyncStaleError) return buildApiError('Apple System changed while you were deciding — nothing was written. Open it again.', 409)
    if (err instanceof AsSyncError) return buildApiError(err.message, err.status)
    return buildApiError(err instanceof Error ? err.message : 'Could not apply the decision', 500)
  }
}
