/**
 * Complaints hub — WhatsApp to staff (instant alerts + the morning digest).
 *
 * Why this exists: Meta answers 200 to a free-text message sent to a number
 * outside the 24 h customer-service window, then fails it minutes later in a
 * status webhook. The old path counted that 200 as "WhatsApp ok", so alerts to
 * staff who hadn't messaged the business number that day were reported as
 * sent and silently never arrived.
 *
 * Now, per number:
 *   1. If the alert template is APPROVED at Meta → send the template (reaches
 *      any number, window or not).
 *   2. Else, if the number messaged us in the last 24 h → free text.
 *   3. Else → not sent, reported as "outside 24 h window" (honest, not "ok").
 * Every message Meta accepts is written to whatsapp_messages with its wamid,
 * so the existing receipt pipeline (webhook / n8n forward / inbox sync) moves
 * it to delivered / read / failed and the complaint drawer can show that.
 */
import { prisma } from '@/lib/prisma'
import {
  isWithin24hWindow, listMetaTemplates, normalisePhone, sendViaMetaApi, sendViaMetaTemplate, sendWhatsAppText,
  type WaTemplateSummary,
} from '@/lib/whatsapp'

/** bookingRef stamped on the stored rows, so staff alerts never land in a guest booking's chat. */
export const COMPLAINT_WA_REF = 'COMPLAINT-ALERT'

export const COMPLAINT_ALERT_TEMPLATE_NAME =
  process.env.COMPLAINT_ALERT_WA_TEMPLATE?.trim() || 'ops_complaint_alert'

export const COMPLAINT_ALERT_BODY =
  'New guest complaint: {{1}}\n' +
  'Booking / guest: {{2}}\n\n' +
  'Please open it and acknowledge:\n{{3}}\n\n' +
  // Meta refuses a body that starts or ends with a variable (the footer doesn't count).
  'Thank you.'

/** Submitted to Meta from Complaints → Settings → Instant alerts. */
export const COMPLAINT_ALERT_TEMPLATE_DEF = {
  name: COMPLAINT_ALERT_TEMPLATE_NAME,
  category: 'UTILITY',
  language: process.env.COMPLAINT_ALERT_WA_TEMPLATE_LANG?.trim() || 'en',
  bodyText: COMPLAINT_ALERT_BODY,
  bodyExamples: [
    'HIGH · Driver did not arrive for airport pickup',
    'IS49431 · Mr John Smith',
    'https://ops.aahaas.com/dashboard/complaints?open=abc123',
  ],
  footerText: 'AppleHolidays Operations',
}

// ─── Template status (cached — Meta's list call is slow and rate-limited) ────

let cache: { at: number; all: WaTemplateSummary[] | null; error: string | null } | null = null
const CACHE_MS = 10 * 60_000

async function templates(fresh = false): Promise<{ all: WaTemplateSummary[] | null; error: string | null }> {
  if (!fresh && cache && Date.now() - cache.at < CACHE_MS) return cache
  try {
    const all = await listMetaTemplates('ALL')
    cache = { at: Date.now(), all, error: null }
  } catch (err) {
    // Keep the last good list if Meta hiccups; only the error is new.
    cache = { at: Date.now(), all: cache?.all ?? null, error: err instanceof Error ? err.message : String(err) }
  }
  return cache
}

export function forgetTemplateCache(): void { cache = null }

export interface AlertTemplateStatus {
  name: string
  /** APPROVED | PENDING | REJECTED | PAUSED | … | null = not on the account. */
  status: string | null
  language: string | null
  body: string
  /** The approved body has the 3 placeholders our alert fills. */
  usable: boolean
  error: string | null
}

export async function alertTemplateStatus(fresh = false): Promise<AlertTemplateStatus> {
  const { all, error } = await templates(fresh)
  const mine = (all ?? []).filter(t => t.name === COMPLAINT_ALERT_TEMPLATE_NAME)
  const t = mine.find(x => x.status === 'APPROVED') ?? mine[0] ?? null
  return {
    name: COMPLAINT_ALERT_TEMPLATE_NAME,
    status: t?.status ?? null,
    language: t?.language ?? null,
    body: t?.bodyText || COMPLAINT_ALERT_BODY,
    usable: !!t && t.status === 'APPROVED' && t.bodyVariableCount === 3,
    error,
  }
}

// ─── Sending ─────────────────────────────────────────────────────────────────

export interface WaAttempt {
  phone: string
  /** Meta accepted it (final delivery comes later as a receipt on wamid). */
  ok: boolean
  via: 'template' | 'text' | 'proxy' | 'none'
  wamid: string | null
  windowOpen: boolean
  error: string | null
}

/** Meta rejects template params with newlines / tabs / 4+ spaces. */
function param(v: string, max = 160): string {
  const clean = v.replace(/[\r\n\t]+/g, ' ').replace(/\s{2,}/g, ' ').trim()
  return (clean.length > max ? `${clean.slice(0, max - 1)}…` : clean) || '—'
}

const wamidOf = (r: unknown, key: 'template' | 'text'): string | null =>
  ((r as Record<string, { messages?: { id?: string }[] }> | null)?.[key]?.messages?.[0]?.id) ?? null

async function store(phone: string, body: string, wamid: string | null, label: string): Promise<void> {
  if (!wamid) return
  await prisma.whatsAppMessage.create({
    data: { bookingRef: COMPLAINT_WA_REF, phone, direction: 'outbound', body, waMessageId: wamid, status: 'sent', senderName: `[COMPLAINT-ALERT] ${label}`.slice(0, 190) },
  }).catch(err => console.warn('[Complaints] could not store WA row:', err instanceof Error ? err.message : err))
}

/**
 * Send one staff WhatsApp. `template` is tried first when given and approved;
 * free text only inside the 24 h window. Never throws.
 */
export async function sendStaffWhatsApp(input: {
  phone: string
  text: string
  label: string
  template?: { params: string[]; rendered: string } | null
}): Promise<WaAttempt> {
  const phone = normalisePhone(input.phone)
  const out: WaAttempt = { phone: phone || input.phone, ok: false, via: 'none', wamid: null, windowOpen: false, error: null }
  if (!phone) { out.error = 'invalid number'; return out }
  out.windowOpen = await isWithin24hWindow(phone).catch(() => false)

  if (input.template) {
    const t = await alertTemplateStatus().catch(() => null)
    if (t?.usable) {
      try {
        const r = await sendViaMetaTemplate({
          to: phone, templateName: t.name, lang: t.language || 'en', audience: 'internal',
          bodyParams: input.template.params.map(p => param(p)),
        })
        if (r) {
          out.ok = true; out.via = 'template'; out.wamid = wamidOf(r, 'template')
          await store(phone, input.template.rendered, out.wamid, input.label)
          return out
        }
      } catch (err) {
        out.error = `template: ${err instanceof Error ? err.message.slice(0, 200) : String(err)}`
        // A template that stopped working (paused / rejected) — re-read next time.
        forgetTemplateCache()
      }
    }
  }

  if (!out.windowOpen) {
    out.error = out.error ?? 'outside 24 h window — this number has not messaged our WhatsApp in the last 24 h and no approved template is set up'
    return out
  }

  try {
    const r = await sendViaMetaApi({ to: phone, message: input.text, audience: 'internal' })
    if (r) {
      out.ok = true; out.via = 'text'; out.wamid = wamidOf(r, 'text'); out.error = null
      await store(phone, input.text, out.wamid, input.label)
      return out
    }
    // No Meta creds on this server — the notify proxy is the only road left.
    const viaProxy = await sendWhatsAppText(phone, input.text, input.label, { audience: 'internal' })
    if (viaProxy) { out.ok = true; out.via = 'proxy'; out.error = null }
    else out.error = 'WhatsApp send failed'
  } catch (err) {
    out.error = err instanceof Error ? err.message.slice(0, 300) : String(err)
  }
  return out
}

// ─── Reach (for the settings panel) ──────────────────────────────────────────

export interface NumberReach {
  phone: string
  lastInboundAt: string | null
  windowOpen: boolean
  /** When free text stops working (lastInbound + 24 h). */
  windowClosesAt: string | null
}

export async function numberReach(phones: string[]): Promise<NumberReach[]> {
  const list = Array.from(new Set(phones.map(p => normalisePhone(p)).filter(Boolean))) as string[]
  if (!list.length) return []
  const rows = await prisma.whatsAppMessage.groupBy({
    by: ['phone'],
    where: { phone: { in: list }, direction: 'inbound' },
    _max: { createdAt: true },
  }).catch(() => [] as { phone: string; _max: { createdAt: Date | null } }[])
  const last = new Map(rows.map(r => [r.phone, r._max.createdAt]))
  return list.map(phone => {
    const at = last.get(phone) ?? null
    const closes = at ? new Date(at.getTime() + 24 * 3600_000) : null
    return {
      phone,
      lastInboundAt: at?.toISOString() ?? null,
      windowOpen: !!closes && closes.getTime() > Date.now(),
      windowClosesAt: closes?.toISOString() ?? null,
    }
  })
}

/** wamid → current status (sent / delivered / read / failed). */
export async function deliveryStatuses(wamids: string[]): Promise<Record<string, string>> {
  const ids = Array.from(new Set(wamids.filter(Boolean))).slice(0, 200)
  if (!ids.length) return {}
  const rows = await prisma.whatsAppMessage.findMany({
    where: { waMessageId: { in: ids } },
    select: { waMessageId: true, status: true },
  }).catch(() => [])
  return Object.fromEntries(rows.filter(r => r.waMessageId).map(r => [r.waMessageId as string, r.status ?? 'sent']))
}
