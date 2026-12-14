/**
 * Public (no login) — "Upload a photo / PDF of your ticket".
 *
 * Reads the flights off an e-ticket with the existing GPT-4o extractors and
 * returns them to the form for the guest to check. NOTHING is saved here: the
 * guest confirms the rows and submits the form, which goes through the normal
 * apply path. Same signed token as the form; a small per-booking hourly cap.
 */
import { NextRequest, NextResponse } from 'next/server'
import { extractFlightsFromImage, extractFlightsFromText } from '@/lib/openai'
import { extractTextFromPdf } from '@/lib/parsers/pdf-parser'
import { loadMdBooking } from '@/lib/missing-details/collect'
import { verifyMissingDetailsToken } from '@/lib/missing-details/store'

export const dynamic = 'force-dynamic'
export const maxDuration = 60

const MAX_BYTES = 8 * 1024 * 1024
const PER_HOUR = 12
const hits = new Map<string, number[]>()

function allowed(ref: string): boolean {
  const now = Date.now()
  const list = (hits.get(ref) ?? []).filter(t => now - t < 3_600_000)
  if (list.length >= PER_HOUR) return false
  list.push(now)
  hits.set(ref, list)
  return true
}

export async function POST(req: NextRequest, { params }: { params: { ref: string } }) {
  const ref = decodeURIComponent(params.ref)
  if (!verifyMissingDetailsToken(ref, req.nextUrl.searchParams.get('t'))) {
    return NextResponse.json({ success: false, error: 'This link is not valid.' }, { status: 404 })
  }
  const b = await loadMdBooking(ref)
  if (!b) return NextResponse.json({ success: false, error: 'This link is not valid.' }, { status: 404 })
  if (!allowed(b.bookingRef.toUpperCase())) {
    return NextResponse.json({ success: false, error: 'Too many uploads — please type the details instead.' }, { status: 429 })
  }

  const form = await req.formData().catch(() => null)
  const file = form?.get('file')
  if (!file || typeof file === 'string') return NextResponse.json({ success: false, error: 'No file received.' }, { status: 400 })
  if (file.size > MAX_BYTES) return NextResponse.json({ success: false, error: 'File is larger than 8 MB.' }, { status: 400 })
  const mime = (file.type || '').toLowerCase()
  const buf = Buffer.from(await file.arrayBuffer())

  try {
    let flights: Awaited<ReturnType<typeof extractFlightsFromImage>> = []
    if (mime.startsWith('image/')) {
      flights = await extractFlightsFromImage(buf.toString('base64'), mime)
    } else if (mime === 'application/pdf' || /\.pdf$/i.test(file.name)) {
      const text = await extractTextFromPdf(buf).catch(() => '')
      flights = text.trim() ? await extractFlightsFromText(text) : []
    } else {
      return NextResponse.json({ success: false, error: 'Please upload a photo (JPG/PNG) or a PDF.' }, { status: 400 })
    }
    return NextResponse.json({ success: true, data: { flights: (flights ?? []).slice(0, 8) } })
  } catch {
    return NextResponse.json({ success: false, error: 'We could not read that file — please type the details instead.' }, { status: 422 })
  }
}
