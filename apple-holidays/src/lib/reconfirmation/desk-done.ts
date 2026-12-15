/**
 * Reconfirmation desk results for many bookings at once — server side.
 *
 * One `system_settings` read (`reconfirm_case:<REF>`, chunked) plus one indexed
 * read of `whatsapp_messages` by `waMessageId` for the read ticks. Read-only,
 * never throws: an unreadable table means "the desk has not reconfirmed these",
 * which only ever leaves a booking pending, never wrongly green.
 *
 * Keys of the returned maps are upper-cased booking refs.
 */
import { prisma } from '@/lib/prisma'
import { CASE_PREFIX } from './store'
import {
  deskProgressOf, deskReconfirmOf,
  type DeskProgress, type DeskReconfirm, type DeskWaStatus, type ReconfirmMark,
} from './desk-done-shared'
import type { ReconfirmCase } from './types'

export interface DeskSignals {
  /** Bookings the desk closed as reconfirmed (any method). */
  done: Map<string, DeskReconfirm>
  /** Open cases: what the desk is doing for the rest. */
  progress: Map<string, DeskProgress>
  /** False when the case rows could not be read at all. */
  available: boolean
}

const CHUNK = 800
const WA_RANK: Record<DeskWaStatus, number> = { failed: 0, sent: 1, delivered: 2, read: 3 }

function normaliseWa(status: string | null | undefined): DeskWaStatus {
  const s = (status ?? '').toLowerCase()
  if (s === 'read' || s === 'played') return 'read'
  if (s === 'delivered') return 'delivered'
  if (s === 'failed' || s === 'error' || s === 'undelivered') return 'failed'
  return 'sent'
}

export async function loadDeskSignals(refs: string[], opts: { waTicks?: boolean } = {}): Promise<DeskSignals> {
  const done = new Map<string, DeskReconfirm>()
  const progress = new Map<string, DeskProgress>()
  const unique = Array.from(new Set(refs.map(r => r?.trim()).filter(Boolean)))
  if (!unique.length) return { done, progress, available: true }

  let available = true
  const cases: ReconfirmCase[] = []
  for (let i = 0; i < unique.length; i += CHUNK) {
    // The case key is written with the ref as stored on the booking; ask for
    // the upper-cased spelling as well so a lower-case ref can never miss.
    const keys = Array.from(new Set(unique.slice(i, i + CHUNK).flatMap(r => [CASE_PREFIX + r, CASE_PREFIX + r.toUpperCase()])))
    const rows = await prisma.systemSetting
      .findMany({ where: { key: { in: keys } }, select: { value: true } })
      .catch(() => { available = false; return [] as { value: string | null }[] })
    for (const row of rows) {
      try {
        const c = JSON.parse(row.value ?? '') as ReconfirmCase
        if (c?.ref) cases.push(c)
      } catch { /* unreadable row — skip it */ }
    }
  }

  // WhatsApp message id → the done entry it belongs to, for the read ticks.
  const waOwner = new Map<string, DeskReconfirm>()
  for (const c of cases) {
    const ref = c.ref.trim().toUpperCase()
    const d = deskReconfirmOf(c)
    if (d) {
      done.set(ref, d)
      for (const w of c.fallback?.whatsapp ?? []) {
        if (w.ok && w.who !== 'test' && w.waMessageId) waOwner.set(w.waMessageId, d)
      }
      continue
    }
    const p = deskProgressOf(c)
    if (p) progress.set(ref, p)
  }

  if (opts.waTicks !== false && waOwner.size) {
    const ids = Array.from(waOwner.keys())
    for (let i = 0; i < ids.length; i += CHUNK) {
      const msgs = await prisma.whatsAppMessage
        .findMany({ where: { waMessageId: { in: ids.slice(i, i + CHUNK) } }, select: { waMessageId: true, status: true } })
        .catch(() => [] as { waMessageId: string | null; status: string }[])
      for (const m of msgs) {
        const d = m.waMessageId ? waOwner.get(m.waMessageId) : undefined
        if (!d) continue
        const s = normaliseWa(m.status)
        if (!d.waStatus || WA_RANK[s] > WA_RANK[d.waStatus]) d.waStatus = s
      }
    }
    // Meta accepted the send, so the desk closed the case — but the delivery
    // receipt came back "failed" and no email reached anyone either. The guest
    // never got the final agenda, so no other screen may call it reconfirmed
    // (8 such cases on 15 Dec 2026, e.g. VN43642 arriving 17 Dec). The desk Retry re-sends it.
    for (const [ref, d] of Array.from(done.entries())) {
      if (d.waStatus !== 'failed' || d.reached.some(r => /email$/i.test(r))) continue
      if (d.method !== 'WHATSAPP' && d.method !== 'EMAIL_WHATSAPP') continue
      done.delete(ref)
      progress.set(ref, { stage: 'DONE', text: 'Desk: WhatsApp final agenda failed to deliver — resend it from the desk', tone: 'rose' })
    }
  }

  return { done, progress, available }
}

/** Only the reconfirmed ones — the common case for counters (a failed WhatsApp delivery is left out). */
export async function loadDeskReconfirms(refs: string[]): Promise<Map<string, DeskReconfirm>> {
  return (await loadDeskSignals(refs)).done
}

/**
 * One mark per booking — the desk's verdict, else a written-up TE reconfirmation
 * call (`tbl_te_reconfirmation`), else pending. Scope (`na`) is the caller's
 * call: this only knows what happened, not whether it was needed.
 */
export async function loadReconfirmMarks(refs: string[]): Promise<Map<string, ReconfirmMark>> {
  const out = new Map<string, ReconfirmMark>()
  const unique = Array.from(new Set(refs.map(r => r?.trim()).filter(Boolean)))
  if (!unique.length) return out
  const [desk, called] = await Promise.all([
    loadDeskReconfirms(unique).catch(() => new Map<string, DeskReconfirm>()),
    (async () => {
      const set = new Set<string>()
      for (let i = 0; i < unique.length; i += CHUNK) {
        const rows = await prisma.tbl_te_reconfirmation
          .findMany({ where: { booking_ref: { in: unique.slice(i, i + CHUNK) } }, select: { booking_ref: true }, distinct: ['booking_ref'] })
          .catch(() => [] as { booking_ref: string }[])
        for (const r of rows) set.add(r.booking_ref.trim().toUpperCase())
      }
      return set
    })(),
  ])
  for (const ref of unique) {
    const key = ref.toUpperCase()
    const d = desk.get(key)
    if (d) out.set(key, { state: d.channel, how: `${d.emoji} ${d.short}` })
    else if (called.has(key)) out.set(key, { state: 'call', how: '📞 Call logged' })
    else out.set(key, { state: 'pending', how: null })
  }
  return out
}
