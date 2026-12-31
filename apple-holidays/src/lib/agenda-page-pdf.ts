/**
 * The agenda page's own PDF, kept for automatic sends.
 *
 * User, 18 Dec 2026: when the agenda goes out automatically (D-3 release, the
 * Reconfirmation desk's final agenda by WhatsApp / email) the guest must get
 * the SAME document staff get from the agenda page → Download PDF → "Download
 * with all details" (`/print/agenda/<ref>?drivers=true`). VN42219 is the case
 * that raised it.
 *
 * The OPS server cannot render that page (arm64 host, no headless Chromium —
 * see daily-update-pdf-browser-fallback), so the BROWSER does it: whenever a
 * staff member has the agenda page open, or confirms the agenda, the page is
 * drawn into a PDF in the background (`components/agenda/agenda-page-pdf-capture`)
 * and uploaded here. The copy is stored with a fingerprint of everything the
 * print page shows. At send time:
 *   • fingerprint still matches → that exact PDF is attached (source 'page');
 *   • anything changed since, or no copy yet → the server-made PDF with all
 *     details (source 'system'), and the record says so.
 *
 * system_settings `agenda_page_pdf:<REF>` → PagePdfRecord. Files under
 * uploads/agenda-pdf/<REF>/. No SQL, nothing else is written.
 */
import { createHash } from 'crypto'
import { prisma } from '@/lib/prisma'
import { putUpload, getUpload } from '@/lib/storage'
import { generateAgendaPdf } from '@/lib/generate-agenda-pdf'
import { loadFlightPickupRules } from '@/lib/flight-pickup-rules-server'
import { guestTripDetails } from '@/lib/booking-vehicles'
import { soldDocTexts } from '@/lib/b2c-sold-lines'

export const PAGE_PDF_KEY_PREFIX = 'agenda_page_pdf:'
/** 2 = 26 Dec 2026: free days without a time, one meeting time per transfer (VN43582).
 *  3 = 30 Dec 2026: vehicle sold, and package details under each movement. */
const PAGE_LAYOUT = 4
/** A real agenda is well under this; anything bigger is refused. */
export const PAGE_PDF_MAX_BYTES = 15 * 1024 * 1024

export interface PagePdfRecord {
  v: 1
  ref: string
  /** Path under uploads/ (what getUpload takes). */
  path: string
  /** Fingerprint of everything the print page shows, when it was drawn. */
  docFingerprint: string
  bytes: number
  pages: number | null
  at: string
  by: string | null
  /** Why it was drawn: page opened, agenda confirmed, or a staff click. */
  trigger: 'open' | 'confirm' | 'manual'
}

export interface PagePdfStatus {
  exists: boolean
  /** The stored copy matches the booking as it is now. */
  current: boolean
  at: string | null
  by: string | null
  bytes: number | null
  pages: number | null
  /** Plain words for the card. */
  note: string
  /** The booking's fingerprint right now — the browser sends it back with a capture. */
  fingerprint: string | null
}

const keyOf = (ref: string) => PAGE_PDF_KEY_PREFIX + ref.trim().toUpperCase()

/** Timestamps that move on background writes without changing the document. */
const VOLATILE = new Set(['createdAt', 'updatedAt', 'syncedAt', 'lastSyncedAt'])

function stable(v: unknown): unknown {
  if (v instanceof Date) return v.toISOString()
  if (Array.isArray(v)) return v.map(stable)
  if (v && typeof v === 'object') {
    const out: Record<string, unknown> = {}
    for (const k of Object.keys(v as Record<string, unknown>).sort()) {
      if (VOLATILE.has(k)) continue
      out[k] = stable((v as Record<string, unknown>)[k])
    }
    return out
  }
  return v
}

/**
 * A fingerprint of everything `/print/agenda/<ref>?drivers=true` prints:
 * booking header + notes, guests, flights, hotels, emergency contacts, every
 * agenda row with its driver / vendor, and the purchased tickets. Null when the
 * booking does not exist.
 */
export async function agendaDocFingerprint(ref: string): Promise<string | null> {
  const b = await prisma.booking.findUnique({
    where: { bookingRef: ref },
    select: {
      bookingRef: true, agent: true, fileHandler: true, paxAdults: true, paxChildren: true, paxInfants: true,
      arrivalDate: true, departureDate: true, tourDestination: true, operationCountry: true,
      agentBookingId: true, cntlNumber: true, isNumber: true, contactPhone: true, contactWhatsapp: true,
      contactEmail: true, agentPhone: true, agentEmail: true,
      terms: true, exclusions: true, policyNotes: true, packageIncludes: true, packageExcludes: true,
      importantNotes: true, tips: true, otherNote: true, clientRequest: true, amendmentNote: true,
      valueAddedServices: true,
      passengers: { orderBy: { id: 'asc' } },
      flights: { orderBy: { id: 'asc' } },
      accommodations: { orderBy: { id: 'asc' } },
      emergencyContacts: { orderBy: { id: 'asc' } },
      // Tickets: what is on the stub, plus updatedAt — a re-upload changes the scan.
      tickets: { orderBy: { id: 'asc' }, select: { id: true, status: true, activated: true, fileUrl: true, updatedAt: true } },
      tourAgenda: {
        select: {
          items: {
            orderBy: [{ date: 'asc' }, { sortOrder: 'asc' }],
            include: {
              assignment: {
                include: {
                  // Explicit fields only — a driver row also carries live location.
                  driver: { select: { name: true, phone: true, photoUrl: true, vehicle: { select: { type: true, plateNo: true, photoOutside: true, photoInside: true } } } },
                  vendor: { select: { name: true, phone: true } },
                },
              },
            },
          },
        },
      },
    },
  })
  if (!b) return null
  // Ticket updatedAt is kept on purpose (stable() would drop it), as a plain string.
  const tickets = b.tickets.map(t => ({ ...t, changed: t.updatedAt.toISOString() }))
  const payload = stable({ ...b, tickets })
  // The page also prints the airport timing rules. Raise LAYOUT when the print
  // page itself changes, so a copy drawn by the old one is not sent.
  const [rules, trip] = await Promise.all([loadFlightPickupRules(), guestTripDetails(b.bookingRef)])
  const sold = { vehicles: trip.vehicles, rows: soldDocTexts(b.tourAgenda?.items ?? [], trip.lines) }
  const drawn = { layout: PAGE_LAYOUT, rules, sold, payload }
  return createHash('sha256').update(JSON.stringify(drawn)).digest('hex').slice(0, 32)
}

export async function readPagePdfRecord(ref: string): Promise<PagePdfRecord | null> {
  const row = await prisma.systemSetting.findUnique({ where: { key: keyOf(ref) } })
  if (!row?.value) return null
  try { return JSON.parse(row.value) as PagePdfRecord } catch { return null }
}

/** Count `/Type /Page` objects — good enough for the card; null if unsure. */
function countPages(buf: Buffer): number | null {
  const m = buf.toString('latin1').match(/\/Type\s*\/Page(?![s\w])/g)
  return m ? m.length : null
}

/** Store a PDF the browser drew from the print page. Throws a readable error. */
export async function savePagePdf(
  ref: string,
  pdf: Buffer,
  by: string | null,
  trigger: PagePdfRecord['trigger'],
  /** Fingerprint the browser read before drawing; a mismatch means it drew an older booking. */
  expectedFingerprint?: string | null,
): Promise<PagePdfRecord> {
  if (pdf.length < 1000 || pdf.subarray(0, 5).toString('latin1') !== '%PDF-') throw new Error('That is not a PDF.')
  if (pdf.length > PAGE_PDF_MAX_BYTES) throw new Error('The PDF is too large to keep.')
  const docFingerprint = await agendaDocFingerprint(ref)
  if (!docFingerprint) throw new Error('Booking not found.')
  if (expectedFingerprint && expectedFingerprint !== docFingerprint) {
    throw new Error('The booking changed while the copy was being drawn — it will be redrawn.')
  }

  const REF = ref.trim().toUpperCase()
  const stamp = new Date().toISOString().replace(/[:.]/g, '-')
  const relative = `agenda-pdf/${REF}/${stamp}-${docFingerprint.slice(0, 8)}.pdf`
  await putUpload(relative, pdf, 'application/pdf')

  const rec: PagePdfRecord = {
    v: 1, ref: REF, path: relative, docFingerprint, bytes: pdf.length, pages: countPages(pdf),
    at: new Date().toISOString(), by, trigger,
  }
  const value = JSON.stringify(rec)
  await prisma.systemSetting.upsert({ where: { key: keyOf(ref) }, update: { value }, create: { key: keyOf(ref), value } })
  return rec
}

export async function pagePdfStatus(ref: string): Promise<PagePdfStatus> {
  const rec = await readPagePdfRecord(ref).catch(() => null)
  const now = await agendaDocFingerprint(ref).catch(() => null)
  if (!rec) {
    return { exists: false, current: false, at: null, by: null, bytes: null, pages: null, fingerprint: now, note: 'No page copy yet — it is made the next time someone opens this agenda.' }
  }
  const current = !!now && now === rec.docFingerprint
  return {
    exists: true, current, at: rec.at, by: rec.by, bytes: rec.bytes, pages: rec.pages, fingerprint: now,
    note: current
      ? 'Automatic sends attach this exact copy of "Download with all details".'
      : 'The booking changed after this copy was made — it is redrawn when someone opens this agenda; until then sends use the system PDF with all details.',
  }
}

export interface AgendaSendPdf {
  buffer: Buffer
  /** 'page' = the agenda page's own "all details" PDF; 'system' = server-made. */
  source: 'page' | 'system'
  /** For logs / records: when the page copy was drawn, or why it was not used. */
  note: string
}

/**
 * The PDF every automatic agenda send should attach: the page copy when it is
 * current, otherwise the server-made one with all details. Never throws on the
 * page-copy side — a storage problem falls back to the system PDF.
 */
export async function agendaPdfForSend(
  ref: string,
  booking: unknown,
  items: unknown[],
): Promise<AgendaSendPdf> {
  try {
    const rec = await readPagePdfRecord(ref)
    if (rec) {
      const now = await agendaDocFingerprint(ref)
      if (now && now === rec.docFingerprint) {
        const file = await getUpload(rec.path)
        if (file?.buffer?.length) {
          return { buffer: file.buffer, source: 'page', note: `agenda page copy drawn ${rec.at}${rec.by ? ` by ${rec.by}` : ''}` }
        }
      }
    }
  } catch (err) {
    console.error('[agenda-page-pdf] page copy unavailable, using the system PDF:', err)
  }
  const buffer = await generateAgendaPdf(ref, booking as never, items as never, true)
  return { buffer, source: 'system', note: 'system PDF with all details (no current page copy)' }
}
