/**
 * Register a booking on AI calls and make sure the call server dials the number
 * we gave it.
 *
 * Why: the voice service's intake saves the booking first (with the booking's
 * own contact, often without a country code) and only then sets the number we
 * pass. On 13 Dec 2026 (VN19872) intake crashed between those two steps (a
 * read-after-write on a lagging replica), so the service kept `9686947640`
 * instead of `919686947640` and every "Allow calls" request it sent failed
 * with Meta 131026 — while OPS's own messages to the right number arrived.
 *
 * So: intake, one retry if it errors, then read the service back and PATCH the
 * call number when it is missing or different. Never throws for the check —
 * only when registration itself failed and left no service behind.
 */
import { prisma } from '@/lib/prisma'
import { normalizePhone, tePatch, tePost } from '@/lib/te/te-api'

const sleep = (ms: number) => new Promise(r => setTimeout(r, ms))

export type CallPhoneCheck = 'ok' | 'fixed' | 'missing' | 'fix-failed'

/**
 * The call server's number for `bookingRef` must be `phone` (digits). Patches
 * it when it is empty or different. `waitForRow` re-reads a few times first —
 * a just-written service may not be visible yet.
 */
export async function ensureServiceCallPhone(bookingRef: string, phone: string, waitForRow = false): Promise<CallPhoneCheck> {
  const want = normalizePhone(phone)
  if (!want) return 'ok'
  const read = () => prisma.tbl_te_service.findUnique({
    where: { booking_ref: bookingRef }, select: { status: true, call_phone: true },
  }).catch(() => null)
  let svc = await read()
  for (const ms of waitForRow ? [500, 1000, 2000] : []) {
    if (svc) break
    await sleep(ms)
    svc = await read()
  }
  if (!svc) return 'missing'
  // A cancelled service had its number removed on purpose — leave it.
  if (svc.status === 'cancelled') return 'ok'
  if (normalizePhone(svc.call_phone) === want) return 'ok'
  try {
    await tePatch(`services/${encodeURIComponent(bookingRef)}`, { call_phone: want })
    console.warn(`[te-register] ${bookingRef}: call number was "${svc.call_phone ?? ''}" on the call server — set to ${want}`)
    return 'fixed'
  } catch (err) {
    console.error(`[te-register] ${bookingRef}: could not correct the call number:`, err instanceof Error ? err.message : err)
    return 'fix-failed'
  }
}

type IntakeResponse = { ok?: boolean; message?: string; service?: unknown }

/**
 * POST intake (retried once on error — intake is an upsert, safe to repeat),
 * then `ensureServiceCallPhone`. Throws only when no service exists afterwards.
 */
export async function registerOnAiCalls(
  bookingRef: string, phone: string, schedule: unknown,
): Promise<{ res: IntakeResponse | null; phoneCheck: CallPhoneCheck; retried: boolean; error?: string }> {
  let res: IntakeResponse | null = null
  let error: string | undefined
  let retried = false
  for (let attempt = 1; attempt <= 2; attempt++) {
    try {
      res = await tePost<IntakeResponse>('intake', { bookingRef, phone, schedule })
      if (res?.ok === false && !res.service) throw new Error(res.message ?? 'AI call registration failed')
      error = undefined
      break
    } catch (err) {
      error = err instanceof Error ? err.message : String(err)
      if (attempt === 1) { retried = true; await sleep(2000) }
    }
  }
  const phoneCheck = await ensureServiceCallPhone(bookingRef, phone, true)
  if (error && phoneCheck === 'missing') throw new Error(error)
  return { res, phoneCheck, retried, ...(error ? { error } : {}) }
}
