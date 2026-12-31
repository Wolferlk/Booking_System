/**
 * Amended after confirmation — the follow-up to the Agenda Confirmed seal.
 *
 * Once Travel Experience has confirmed (and so locked) a booking's agenda, the
 * booking itself can still move: Apple System sends an amendment, a store
 * order is re-versioned, staff change dates / pax / flights / hotels, or the
 * booking is cancelled. The seal keeps automations off the chart, so nothing
 * rewrites it — which means a person has to look. This module makes sure one
 * does:
 *
 *   1. `noteAmendment()` files an alert on the seal (`amendments[]` in the same
 *      `system_settings` row `agenda_confirmed:<REF>`, no schema change) and a
 *      booking-log row. The booking page, the Movement Chart seal card and the
 *      Agenda Confirmation desk show it, with who confirmed the agenda.
 *   2. It emails the person who confirmed the agenda — "please review" — with
 *      what changed and links to the chart. CC list and an off switch live in
 *      system_settings (see below).
 *      The team is mailed too: Settings → Alert Auto Mail → "Amended after
 *      agenda confirm" (To / CC there; empty To → the file handler).
 *   3. `ackAmendments()` — step one for the team (TE / admin): "seen it". The
 *      desk popup, side notifications and the All Bookings poster stop; the
 *      alert on the booking page / Movement Chart becomes the update step
 *      (review the Apple System update, unlock and update the agenda).
 *   4. `reviewAmendments()` closes the open alerts ("done — agenda still
 *      right"). Re-confirming the agenda closes them too.
 *
 * Only sealed bookings are touched; an open chart goes on exactly as before.
 * (Separately, every amendment inside D-7 is filed for the header D-7 alarm —
 * see d7-amendments.ts.)
 * Never throws: an alert must not fail the booking save / sync that caused it.
 *
 * Settings (system_settings, optional):
 *   agenda_amend_alert_email = 'false'   → stop the emails (alerts still show)
 *   agenda_amend_alert_cc    = 'a@x.com, b@y.com'  → copied on every email
 */
import { randomUUID } from 'crypto'
import { prisma } from '@/lib/prisma'
import { logBookingEvent, type LogChange } from '@/lib/booking-logs'
import { SEAL_KEY_PREFIX, readAgendaSeal, saveAgendaSeal, type AgendaAmendment, type SealActor } from '@/lib/agenda-confirm'
import { sendMailViaGraph } from '@/lib/send-mail'
import { noteD7Amendment } from '@/lib/d7-amendments'
import { sendAgendaAmendedMail } from '@/lib/alert-mail/send'
import type { AmendFeedEntry } from '@/lib/agenda-amendments-shared'

export const SETTING_AMEND_EMAIL = 'agenda_amend_alert_email'
export const SETTING_AMEND_CC = 'agenda_amend_alert_cc'
const MAX_KEPT = 30
/** The same change seen again (a sweep re-finding it) is counted, not re-alerted, for this long. */
const SAME_WINDOW_MS = 6 * 3_600_000

const APP_URL = (process.env.NEXTAUTH_URL || 'https://ops.aahaas.com').replace(/\/+$/, '')
const EMAIL_RE = /^[^\s@<>,;]+@[^\s@<>,;]+\.[^\s@<>,;]{2,}$/

export interface AmendmentInput {
  /** Where the change came from, e.g. 'Apple System update', 'Booking edit'. */
  source: string
  /** One line: what changed. */
  summary: string
  changes?: LogChange[]
  /** Who made the change, if a person did. */
  by?: { id?: string | null; name?: string | null } | null
}

export const openAmendments = (list: AgendaAmendment[] | undefined | null): AgendaAmendment[] =>
  (list ?? []).filter(a => !a.reviewedAt)

/** Open AND nobody acknowledged it yet — what the popup / notifications / poster shout about. */
export const unackedAmendments = (list: AgendaAmendment[] | undefined | null): AgendaAmendment[] =>
  (list ?? []).filter(a => !a.reviewedAt && !a.ackedAt)

/**
 * File an "amended after confirmation" alert for `ref` if its agenda is
 * confirmed. Returns the alert, or null when the chart is open / nothing filed.
 * The email goes in the background; the caller never waits on Graph.
 */
export async function noteAmendment(ref: string | null | undefined, input: AmendmentInput): Promise<AgendaAmendment | null> {
  if (!ref) return null
  // Every amendment path funnels through here, so the D-7 amendment alarm
  // (header popup, like last-minute bookings) is filed here too — for every
  // booking inside D-7, sealed or not. Never throws.
  await noteD7Amendment(ref, input)
  try {
    const seal = await readAgendaSeal(ref)
    if (!seal.sealed) return null

    const now = new Date().toISOString()
    const summary = input.summary.replace(/\s+/g, ' ').trim().slice(0, 300) || 'Booking updated'
    const changes = (input.changes ?? []).slice(0, 15).map(c => ({
      field: c.field, from: c.from == null ? null : String(c.from).slice(0, 160), to: c.to == null ? null : String(c.to).slice(0, 160),
    }))
    const amendments = seal.amendments ?? []

    // The same open change again (a daily check re-finding the same Apple
    // System amendment): count it, don't alert again.
    const same = amendments.find(a => !a.reviewedAt && a.source === input.source && a.summary === summary)
    if (same) {
      if (Date.now() - Date.parse(same.lastAt) < SAME_WINDOW_MS) return null
      same.lastAt = now
      same.times += 1
      await saveAgendaSeal(ref, { ...seal, amendments })
      return null
    }

    const alert: AgendaAmendment = {
      id: randomUUID(),
      source: input.source.slice(0, 60),
      summary,
      changes,
      by: input.by?.name?.trim() || null,
      byId: input.by?.id ?? null,
      at: now,
      lastAt: now,
      times: 1,
      emailedTo: [],
      emailedAt: null,
      emailError: null,
      reviewedBy: null,
      reviewedAt: null,
    }
    await saveAgendaSeal(ref, { ...seal, amendments: [alert, ...amendments].slice(0, MAX_KEPT) })
    invalidateFeed()
    await logBookingEvent({
      bookingRef: ref, section: 'agenda', action: 'amended_confirmed', source: input.by?.id ? 'user' : 'system',
      actor: input.by?.id ? { id: input.by.id, name: input.by.name ?? null } : null,
      status: 'ok',
      summary: `Booking amended after the agenda was confirmed by ${seal.by?.name ?? 'Travel Experience'} — review needed`,
      reason: `${alert.source}: ${summary}`,
      changes: changes.length ? changes : undefined,
    })

    void emailAlert(ref, alert.id).catch(err =>
      console.warn('[agenda-amend] email failed (non-fatal):', err instanceof Error ? err.message : err))
    return alert
  } catch (err) {
    console.warn('[agenda-amend] noteAmendment failed (non-fatal):', err instanceof Error ? err.message : err)
    return null
  }
}

/** Close every open alert on `ref`. Returns how many were closed. */
export async function reviewAmendments(ref: string, actor: SealActor, note?: string | null): Promise<number> {
  const seal = await readAgendaSeal(ref)
  const open = openAmendments(seal.amendments)
  if (!open.length) return 0
  const at = new Date().toISOString()
  const cleanNote = note?.trim().slice(0, 300) || null
  for (const a of open) { a.reviewedBy = actor; a.reviewedAt = at; a.reviewNote = cleanNote }
  await saveAgendaSeal(ref, seal)
  invalidateFeed()
  await logBookingEvent({
    bookingRef: ref, section: 'agenda', action: 'amend_reviewed', source: 'user',
    actor: { id: actor.id, name: actor.name },
    summary: `Reviewed ${open.length} amendment${open.length === 1 ? '' : 's'} made after the agenda was confirmed — agenda kept as confirmed`,
    reason: cleanNote,
  })
  return open.length
}

/**
 * Acknowledge every open, un-acknowledged alert on `ref` (step one: "the team
 * has seen it"). They stay open for the update step. Returns how many.
 */
export async function ackAmendments(ref: string, actor: SealActor, note?: string | null): Promise<number> {
  const seal = await readAgendaSeal(ref)
  if (!seal.sealed) return 0
  const fresh = unackedAmendments(seal.amendments)
  if (!fresh.length) return 0
  const at = new Date().toISOString()
  const cleanNote = note?.trim().slice(0, 300) || null
  for (const a of fresh) { a.ackedBy = actor; a.ackedAt = at; a.ackNote = cleanNote }
  await saveAgendaSeal(ref, seal)
  invalidateFeed()
  await logBookingEvent({
    bookingRef: ref, section: 'agenda', action: 'amend_acknowledged', source: 'user',
    actor: { id: actor.id, name: actor.name },
    summary: `Acknowledged ${fresh.length} amendment${fresh.length === 1 ? '' : 's'} made after the agenda was confirmed — update pending`,
    reason: cleanNote,
  })
  return fresh.length
}

// ── Cross-booking feed (desk popup, side notifications, All Bookings poster) ──

export type { AmendFeedEntry }

const FEED_TTL_MS = 45_000
let feedCache: { at: number; entries: AmendFeedEntry[] } | null = null
export const invalidateFeed = () => { feedCache = null }

/**
 * Every sealed booking with an open amendment. One indexed prefix read over the
 * seal rows, narrowed in SQL to rows that are sealed and hold an unreviewed
 * amendment (JSON.stringify writes `"sealed":true` / `"reviewedAt":null`
 * exactly), cached for 45 s so many open browsers cost one query. Never throws.
 */
export async function listOpenAmendmentFeed(): Promise<AmendFeedEntry[]> {
  if (feedCache && Date.now() - feedCache.at < FEED_TTL_MS) return feedCache.entries
  try {
    const rows = await prisma.systemSetting.findMany({
      where: {
        AND: [
          { key: { startsWith: SEAL_KEY_PREFIX } },
          { value: { contains: '"sealed":true' } },
          { value: { contains: '"reviewedAt":null' } },
        ],
      },
      select: { key: true, value: true },
      take: 2_000,
    })
    const entries: AmendFeedEntry[] = []
    for (const r of rows) {
      try {
        const v = JSON.parse(r.value) as { sealed?: boolean; by?: SealActor | null; at?: string | null; amendments?: AgendaAmendment[] }
        if (!v.sealed) continue
        const open = openAmendments(v.amendments)
        if (!open.length) continue
        const fresh = unackedAmendments(v.amendments)
        const latest = [...open].sort((a, b) => (b.lastAt || b.at).localeCompare(a.lastAt || a.at))[0]
        const acked = open.find(a => a.ackedAt)
        entries.push({
          ref: r.key.slice(SEAL_KEY_PREFIX.length),
          confirmedBy: v.by?.name ?? null,
          confirmedAt: v.at ?? null,
          open: open.length,
          fresh: fresh.length,
          latest: {
            id: latest.id, source: latest.source, summary: latest.summary, at: latest.at, lastAt: latest.lastAt || latest.at,
            by: latest.by, changes: (latest.changes ?? []).slice(0, 6),
          },
          ackedBy: fresh.length ? null : acked?.ackedBy?.name ?? null,
          ackedAt: fresh.length ? null : acked?.ackedAt ?? null,
        })
      } catch { /* unreadable row = no alert */ }
    }
    entries.sort((a, b) => b.latest.lastAt.localeCompare(a.latest.lastAt))
    feedCache = { at: Date.now(), entries }
    return entries
  } catch (err) {
    console.warn('[agenda-amend] feed read failed:', err instanceof Error ? err.message : err)
    return []
  }
}

/** Open-alert counts for many refs in one query (desk queue / lists). Never throws. */
export async function openAmendmentCounts(refs: string[]): Promise<Map<string, number>> {
  const out = new Map<string, number>()
  const keys = Array.from(new Set(refs.filter(Boolean).map(r => `agenda_confirmed:${r.trim().toUpperCase()}`)))
  if (!keys.length) return out
  try {
    const rows = await prisma.systemSetting.findMany({ where: { key: { in: keys } }, select: { key: true, value: true } })
    for (const r of rows) {
      try {
        const v = JSON.parse(r.value) as { sealed?: boolean; amendments?: AgendaAmendment[] }
        const n = v.sealed ? openAmendments(v.amendments).length : 0
        if (n) out.set(r.key.slice('agenda_confirmed:'.length), n)
      } catch { /* unreadable row = no alert */ }
    }
  } catch { /* no counts */ }
  return out
}

// ── Email ────────────────────────────────────────────────────────────────────

const splitAddresses = (raw: string | null | undefined) =>
  Array.from(new Set((raw ?? '').split(/[,;\s]+/).map(s => s.trim().toLowerCase()).filter(s => EMAIL_RE.test(s))))

const esc = (s: unknown) => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!))
const day = (d: Date | null | undefined) => d ? d.toISOString().slice(0, 10) : '—'

async function emailAlert(ref: string, alertId: string): Promise<void> {
  const settings = await prisma.systemSetting.findMany({
    where: { key: { in: [SETTING_AMEND_EMAIL, SETTING_AMEND_CC] } }, select: { key: true, value: true },
  })
  const setting = (k: string) => settings.find(s => s.key === k)?.value ?? null
  // 'false' stops only the personal mail to the confirming user; the team mail has its own switch.
  const personalOff = setting(SETTING_AMEND_EMAIL) === 'false'

  const seal = await readAgendaSeal(ref)
  const alert = seal.amendments?.find(a => a.id === alertId)
  if (!seal.sealed || !alert) return

  // The person who confirmed the agenda — unless they made the change themselves.
  const to: string[] = []
  const confirmer = seal.by?.id
    ? await prisma.user.findUnique({ where: { id: seal.by.id }, select: { email: true, isActive: true } }).catch(() => null)
    : null
  const selfChange = !!alert.byId && alert.byId === seal.by?.id
  if (confirmer?.isActive && confirmer.email && EMAIL_RE.test(confirmer.email) && !selfChange) to.push(confirmer.email.toLowerCase())
  const cc = splitAddresses(setting(SETTING_AMEND_CC)).filter(a => !to.includes(a))
  const recipients = personalOff ? [] : [...to, ...cc]

  let emailError: string | null = null
  if (personalOff) {
    emailError = 'Personal review mail is switched off'
  } else if (!recipients.length) {
    emailError = selfChange ? 'Changed by the confirming user — no email needed' : 'No email address for the confirming user'
  } else {
    const booking = await prisma.booking.findUnique({
      where: { bookingRef: ref },
      select: {
        isNumber: true, agent: true, arrivalDate: true, departureDate: true, status: true, operationCountry: true,
        passengers: { where: { isLead: true }, take: 1, select: { name: true } },
      },
    }).catch(() => null)
    try {
      await sendMailViaGraph({
        audience: 'internal',
        track: { kind: 'alert', bookingRef: ref, label: 'Amended after agenda confirm — personal review' },
        to: recipients[0],
        cc: recipients.slice(1),
        subject: `[Please review] ${ref} amended after agenda confirmation — ${alert.source}`,
        bodyHtml: buildEmail(ref, seal.by?.name ?? 'Travel Experience', seal.at, alert, booking),
      })
    } catch (err) {
      emailError = err instanceof Error ? err.message : String(err)
    }
  }

  // The team (Settings → Alert Auto Mail). Whoever just got the personal mail is left out.
  const others = openAmendments(seal.amendments).filter(x => x.id !== alertId)
    .slice(0, 6).map(x => ({ summary: x.summary, source: x.source, at: x.at }))
  const team = await sendAgendaAmendedMail(ref, {
    source: alert.source, summary: alert.summary, changes: alert.changes ?? [], by: alert.by, at: alert.at,
    confirmedBy: seal.by?.name ?? null,
  }, { exclude: emailError ? [] : recipients, otherOpen: others })

  // Record the outcome on the alert (re-read: the seal may have moved meanwhile).
  const fresh = await readAgendaSeal(ref)
  const a = fresh.amendments?.find(x => x.id === alertId)
  if (!a) return
  a.emailedTo = emailError ? [] : recipients
  a.emailedAt = emailError ? null : new Date().toISOString()
  a.emailError = emailError ? emailError.slice(0, 200) : null
  a.teamMailedTo = team.status === 'sent' ? [...team.to, ...team.cc] : []
  a.teamMailedAt = team.status === 'sent' ? new Date().toISOString() : null
  a.teamMailNote = team.status === 'sent' ? null : (team.reason ?? team.status).slice(0, 200)
  await saveAgendaSeal(ref, fresh)
}

function buildEmail(
  ref: string,
  confirmedBy: string,
  confirmedAt: string | null,
  a: AgendaAmendment,
  b: {
    isNumber: string | null; agent: string | null; arrivalDate: Date | null; departureDate: Date | null
    status: string; operationCountry: string | null; passengers: { name: string }[]
  } | null,
): string {
  const row = (k: string, v: unknown) => v ? `<tr><td style="padding:4px 12px 4px 0;color:#64748b;white-space:nowrap">${esc(k)}</td><td style="padding:4px 0;color:#0f172a;font-weight:600">${esc(v)}</td></tr>` : ''
  const changes = (a.changes ?? []).length
    ? `<table style="width:100%;border-collapse:collapse;font-size:13px;margin-top:8px">
        <tr style="background:#f1f5f9"><th align="left" style="padding:6px 8px">Field</th><th align="left" style="padding:6px 8px">Was</th><th align="left" style="padding:6px 8px">Now</th></tr>
        ${(a.changes ?? []).map(c => `<tr style="border-top:1px solid #e2e8f0"><td style="padding:6px 8px">${esc(c.field)}</td><td style="padding:6px 8px;color:#94a3b8;text-decoration:line-through">${esc(c.from ?? '—')}</td><td style="padding:6px 8px;font-weight:600">${esc(c.to ?? '—')}</td></tr>`).join('')}
      </table>`
    : ''
  const deskUrl = `${APP_URL}/dashboard/agenda-confirmation?ref=${encodeURIComponent(ref)}`
  const chartUrl = `${APP_URL}/dashboard/bookings/${encodeURIComponent(ref)}/agenda`
  return `<!doctype html><html><body style="margin:0;background:#f8fafc;font-family:Segoe UI,Arial,sans-serif">
  <div style="max-width:640px;margin:0 auto;padding:24px">
    <div style="background:#fff;border:1px solid #fde68a;border-radius:12px;overflow:hidden">
      <div style="background:#f59e0b;color:#fff;padding:16px 20px">
        <div style="font-size:12px;letter-spacing:1px;text-transform:uppercase;opacity:.9">Agenda confirmed &amp; locked — booking amended</div>
        <div style="font-size:20px;font-weight:700;margin-top:4px">Please review ${esc(ref)}</div>
      </div>
      <div style="padding:20px;font-size:14px;color:#334155;line-height:1.5">
        <p style="margin:0 0 12px">Hi ${esc(confirmedBy)},</p>
        <p style="margin:0 0 12px">You confirmed the agenda for <b>${esc(ref)}</b>${confirmedAt ? ` on ${esc(confirmedAt.slice(0, 10))}` : ''}, and it is locked.
          The booking has been <b>changed since then</b>. The chart was <b>not</b> updated automatically, so please check whether the agenda still matches the booking.</p>
        <div style="background:#fffbeb;border:1px solid #fde68a;border-radius:8px;padding:12px 14px;margin:0 0 14px">
          <div style="font-size:12px;color:#92400e;font-weight:700;text-transform:uppercase">${esc(a.source)}</div>
          <div style="margin-top:4px;color:#0f172a;font-weight:600">${esc(a.summary)}</div>
          ${a.by ? `<div style="margin-top:4px;font-size:12px;color:#64748b">Changed by ${esc(a.by)}</div>` : ''}
          ${changes}
        </div>
        <table style="font-size:13px;border-collapse:collapse;margin:0 0 16px">
          ${row('Lead guest', b?.passengers[0]?.name)}
          ${row('IS number', b?.isNumber)}
          ${row('Agent', b?.agent)}
          ${row('Travel', b ? `${day(b.arrivalDate)} → ${day(b.departureDate)}` : null)}
          ${row('Country', b?.operationCountry)}
          ${row('Status', b?.status)}
          ${row('Agenda confirmed by', confirmedBy)}
        </table>
        <p style="margin:0 0 16px">If the agenda is still right, open it and press <b>Mark reviewed</b>. If it needs to change, slide the seal back to unlock it, edit, and confirm it again.</p>
        <a href="${deskUrl}" style="display:inline-block;background:#0f766e;color:#fff;text-decoration:none;font-weight:700;padding:10px 18px;border-radius:6px;margin-right:8px">Review on the Agenda Confirmation desk</a>
        <a href="${chartUrl}" style="display:inline-block;color:#0f766e;text-decoration:none;font-weight:700;padding:10px 4px">Open the Movement Chart →</a>
      </div>
    </div>
    <p style="font-size:11px;color:#94a3b8;text-align:center;margin-top:12px">Sent automatically by the Apple Holidays OPS system.</p>
  </div></body></html>`
}
