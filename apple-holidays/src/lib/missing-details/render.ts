/**
 * Tour Missing Details — what the guest and agent read.
 *
 * The checklist, the upload button and the "just reply" note are fixed text so
 * the mail can never ask for something that is not missing. Only the opening
 * paragraph may be written by GPT (Settings → "AI-written opening"), and it gets
 * nothing but the facts below; any failure falls back to the plain opening.
 */
import openai, { logAiUsage } from '@/lib/openai'
import {
  MISSING_META, MISSING_KEYS, missingSentence, prettyDay,
  type MissingItem, type MissingKey,
} from './shared'

export type MailKind = 'first' | 'reminder' | 'urgent' | 'ack'

export interface MailFacts {
  bookingRef: string
  leadName: string | null
  agent: string | null
  destination: string | null
  arrival: string
  departure: string
  daysToGo: number
  missing: MissingItem[]
  /** Items that came in since the last mail (ticked in the checklist). */
  received: MissingKey[]
  reminderNo: number
  link: string
  signature: string
}

const esc = (s: unknown) => String(s ?? '')
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

const firstName = (n: string | null) => (n ?? '').replace(/^(mr|mrs|ms|miss|dr|master)\.?\s+/i, '').trim().split(/\s+/)[0] || ''

export function mailSubject(f: MailFacts, kind: MailKind): string {
  const who = f.leadName ? `${f.leadName} — ` : ''
  const base = `Missing travel details · ${who}${f.bookingRef} (arriving ${prettyDay(f.arrival)})`
  if (kind === 'urgent') return `URGENT: ${base}`
  return `Action needed: ${base}`
}

/** The fixed opening (also what aiIntro falls back to). */
export function fallbackIntro(f: MailFacts, kind: MailKind): string {
  const name = firstName(f.leadName)
  const hello = name ? `Dear ${name},` : 'Dear Guest / Partner,'
  const when = f.daysToGo <= 0 ? 'starting today' : f.daysToGo === 1 ? 'starting tomorrow' : `starting in ${f.daysToGo} days`
  if (kind === 'ack') {
    return f.missing.length
      ? `${hello}\n\nThank you — we have updated booking ${f.bookingRef} with the details you sent. A few items are still open; please see the list below.`
      : `${hello}\n\nThank you — we have received everything we need for booking ${f.bookingRef}. Your trip is all set on our side.`
  }
  if (kind === 'first') {
    return `${hello}\n\nWe are getting everything ready for your trip${f.destination ? ` to ${f.destination}` : ''} ${when} (booking ${f.bookingRef}). To arrange your airport transfers and hotel coordination smoothly, we still need the details below.`
  }
  return `${hello}\n\nA friendly reminder about your trip ${when} (booking ${f.bookingRef}) — we are still waiting for the details below. Without them we cannot confirm your airport pick-up and transfers.`
}

/**
 * GPT-written opening paragraph (2–3 sentences, plain text). Never throws: a
 * failure or an odd answer returns the fixed opening.
 */
export async function aiIntro(f: MailFacts, kind: MailKind): Promise<string> {
  const fallback = fallbackIntro(f, kind)
  try {
    const facts = {
      guestFirstName: firstName(f.leadName) || null,
      agent: f.agent,
      bookingRef: f.bookingRef,
      destination: f.destination,
      daysUntilArrival: f.daysToGo,
      stillMissing: missingSentence(f.missing) || 'nothing',
      justReceived: f.received.map(k => MISSING_META[k].label),
      reminderNumber: f.reminderNo,
      kind,
    }
    const res = await openai.chat.completions.create({
      model: 'gpt-4o-mini',
      temperature: 0.4,
      max_tokens: 220,
      messages: [
        {
          role: 'system',
          content:
            'You write the opening paragraph of a short email from a tour operator\'s Travel Experience team to a guest and their travel agent. ' +
            'Warm, professional, plain English, 2-3 sentences, no lists, no subject line, no sign-off, no placeholders, no emojis. ' +
            'Start with a greeting line ("Dear <first name>," or "Dear Guest / Partner," when no name). ' +
            'Use ONLY the facts given. Never invent dates, prices, hotel names or requirements. ' +
            'kind=first: friendly first request. kind=reminder: polite reminder. kind=urgent: firm but kind, the trip is very close and transfers cannot be confirmed without the details. ' +
            'kind=ack: thank them for what was just received and, if anything is still missing, say a few items remain (the list follows the paragraph).',
        },
        { role: 'user', content: JSON.stringify(facts) },
      ],
    })
    await logAiUsage({ callType: 'missing_details_intro', model: 'gpt-4o-mini', usage: res.usage, bookingRef: f.bookingRef, source: 'auto' })
    const text = (res.choices[0]?.message?.content ?? '').trim()
    if (text.length < 40 || text.length > 900 || /\{\{|\[|\]/.test(text)) return fallback
    return text
  } catch {
    return fallback
  }
}

function checklistRows(f: MailFacts): string {
  const rows: string[] = []
  const row = (icon: string, label: string, detail: string, done: boolean) => rows.push(
    `<tr>
      <td style="padding:10px 12px;border-bottom:1px solid #eef2f7;width:28px;font-size:18px">${done ? '✅' : icon}</td>
      <td style="padding:10px 12px;border-bottom:1px solid #eef2f7">
        <div style="font-weight:600;color:${done ? '#64748b' : '#0f172a'};${done ? 'text-decoration:line-through' : ''}">${esc(label)}</div>
        <div style="font-size:12px;color:#64748b;margin-top:2px">${esc(detail)}</div>
      </td>
      <td style="padding:10px 12px;border-bottom:1px solid #eef2f7;text-align:right;white-space:nowrap">
        <span style="display:inline-block;padding:2px 10px;border-radius:999px;font-size:11px;font-weight:700;${done
          ? 'background:#ecfdf5;color:#047857'
          : 'background:#fff1f2;color:#be123c'}">${done ? 'RECEIVED' : 'NEEDED'}</span>
      </td>
    </tr>`)
  for (const k of MISSING_KEYS) {
    const items = f.missing.filter(i => i.key === k)
    if (k === 'own_hotel') {
      for (const i of items) row(MISSING_META[k].icon, `Hotel name — ${i.city ?? ''}`, `${i.detail} · ${MISSING_META[k].ask}`, false)
    } else if (items.length) {
      // Contacts: the ask says it all. Flights: "Departing 25 Dec 2026 · …" without the desk's note.
      const isContact = k === 'guest_phone' || k === 'guest_email'
      row(MISSING_META[k].icon, MISSING_META[k].label, isContact ? MISSING_META[k].ask : `${items[0].detail.split(' — ')[0]} · ${MISSING_META[k].ask}`, false)
    }
  }
  for (const k of Array.from(new Set(f.received))) {
    if (!f.missing.some(i => i.key === k)) row(MISSING_META[k].icon, MISSING_META[k].label, 'Thank you — received', true)
  }
  return rows.join('')
}

/** The full HTML body (used for a new thread and for replies inside it). */
export function renderMailHtml(f: MailFacts, kind: MailKind, intro: string): string {
  const urgent = kind === 'urgent'
  const complete = kind === 'ack' && f.missing.length === 0
  const banner = urgent
    ? `<div style="background:#fff1f2;border:1px solid #fecdd3;color:#9f1239;border-radius:10px;padding:10px 14px;font-weight:600;margin-bottom:16px">⏰ Your trip starts ${f.daysToGo <= 0 ? 'today' : f.daysToGo === 1 ? 'tomorrow' : `in ${f.daysToGo} days`} — please send these details today so we can confirm your airport pick-up.</div>`
    : ''
  const introHtml = esc(intro).replace(/\n/g, '<br/>')
  const cta = complete ? '' : `
    <div style="text-align:center;margin:22px 0 8px">
      <a href="${esc(f.link)}" style="display:inline-block;background:#0f766e;color:#ffffff;text-decoration:none;font-weight:700;padding:13px 26px;border-radius:10px;font-size:15px">Add the missing details</a>
      <div style="font-size:12px;color:#64748b;margin-top:8px">Secure link · no login needed · takes about 2 minutes · you can also upload a photo of the e-ticket</div>
    </div>
    <div style="background:#f8fafc;border:1px dashed #cbd5e1;border-radius:10px;padding:12px 14px;font-size:13px;color:#334155;margin-top:14px">
      💬 <b>Prefer email?</b> Simply <b>reply to this email</b> with the details (or attach the flight ticket) — our system reads your reply and updates the booking automatically.
    </div>`

  return `<!DOCTYPE html><html><body style="margin:0;background:#f1f5f9;font-family:Segoe UI,Arial,sans-serif;color:#0f172a">
  <div style="max-width:640px;margin:0 auto;padding:20px 12px">
    <div style="background:#ffffff;border-radius:14px;overflow:hidden;border:1px solid #e2e8f0">
      <div style="background:linear-gradient(135deg,#0f766e,#0e7490);padding:18px 22px;color:#ffffff">
        <div style="font-size:12px;letter-spacing:.08em;text-transform:uppercase;opacity:.85">${complete ? 'All details received' : kind === 'ack' ? 'Details received' : 'Travel details needed'}</div>
        <div style="font-size:20px;font-weight:700;margin-top:4px">Booking ${esc(f.bookingRef)}</div>
        <div style="font-size:13px;opacity:.9;margin-top:4px">${esc(f.leadName ?? '')}${f.leadName ? ' · ' : ''}${esc(prettyDay(f.arrival))} → ${esc(prettyDay(f.departure))}${f.destination ? ` · ${esc(f.destination)}` : ''}</div>
      </div>
      <div style="padding:20px 22px">
        ${banner}
        <p style="font-size:14px;line-height:1.6;margin:0 0 16px">${introHtml}</p>
        ${(f.missing.length || f.received.length) ? `<table role="presentation" cellspacing="0" cellpadding="0" style="width:100%;border:1px solid #e2e8f0;border-radius:10px;border-collapse:separate;font-size:14px">${checklistRows(f)}</table>` : ''}
        ${cta}
        <p style="font-size:13px;color:#475569;margin:22px 0 0">Kind regards,<br/><b>${esc(f.signature)}</b></p>
      </div>
    </div>
    <p style="text-align:center;font-size:11px;color:#94a3b8;margin-top:12px">Booking ref ${esc(f.bookingRef)} — please keep this reference in the subject when replying.</p>
  </div></body></html>`
}

// ── WhatsApp ─────────────────────────────────────────────────────────────────

/** Approved-template body (Meta). Params never contain new lines. */
export const WA_TEMPLATE_BODY =
  'Hi {{1}}, we are preparing your trip {{2}} starting {{3}}.\n\n' +
  'We still need: {{4}}.\n\n' +
  'Please add them here (no login needed):\n{{5}}\n\n' +
  'You can also reply to our email. Thank you!'
export const WA_TEMPLATE_FOOTER = 'Travel Experience Team'

/** Free-form text used inside the 24-hour window (richer than the template). */
export function waFreeText(f: MailFacts, urgent: boolean): string {
  const name = firstName(f.leadName) || 'there'
  const lines = f.missing.map(i => `• ${MISSING_META[i.key].icon} ${i.key === 'own_hotel' ? `Hotel name — ${i.city}` : MISSING_META[i.key].label}`)
  return [
    `${urgent ? '⏰ ' : ''}Hi ${name}, we are preparing your trip *${f.bookingRef}* starting *${prettyDay(f.arrival)}*.`,
    '',
    'We still need:',
    ...Array.from(new Set(lines)),
    '',
    'Please add them here (no login needed, you can also upload a photo of the ticket):',
    f.link,
    '',
    `— ${f.signature}`,
  ].join('\n')
}

/**
 * WhatsApp "thank you, received" after the guest filled the form or replied.
 * Free text only (sent inside the 24-hour window); says what is still open.
 */
export function waAckText(f: MailFacts): string {
  const name = firstName(f.leadName) || 'there'
  const got = Array.from(new Set(f.received.map(k => `• ✅ ${MISSING_META[k].label}`)))
  const open = Array.from(new Set(f.missing.map(i => `• ${MISSING_META[i.key].icon} ${i.key === 'own_hotel' ? `Hotel name — ${i.city}` : MISSING_META[i.key].label}`)))
  return [
    `Thank you ${name}, we have received your details for trip *${f.bookingRef}* and updated your booking.`,
    ...(got.length ? ['', ...got] : []),
    ...(open.length
      ? ['', 'Still needed:', ...open, '', 'You can add them on the same link:', f.link]
      : ['', 'Nothing else is needed from you. Our team will share your updated itinerary.']),
    '',
    `— ${f.signature}`,
  ].join('\n')
}

/** Template params: one line each (Meta rejects new lines / tabs / 4+ spaces). */
export function waTemplateParams(f: MailFacts, nameOverride?: string): string[] {
  const one = (s: string) => s.replace(/[\n\t]+/g, ' ').replace(/\s{4,}/g, '   ').trim().slice(0, 900)
  return [
    one(nameOverride || firstName(f.leadName) || 'there'),
    one(f.bookingRef),
    one(prettyDay(f.arrival)),
    one(missingSentence(f.missing) || 'a few travel details'),
    one(f.link),
  ]
}
