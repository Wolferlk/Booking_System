/**
 * Cron: Post-departure feedback-form invite
 * External fallback for the in-process 5-minute scheduler. Sends a WhatsApp
 * message with a signed link to the public guest feedback form to every booking
 * whose departure day it is and whose feedback time (default 15:00, guest's
 * local time) has passed; each trip is invited once. Safe to call every 5–15 min.
 */
import { NextRequest, NextResponse } from 'next/server'
import { runCustomerFeedbackRequest } from '@/lib/customer-whatsapp-automation'

export const dynamic = 'force-dynamic'

export async function GET(req: NextRequest) {
  // Uses its own secret (CRON_SECRET_2) so customer messaging can be rotated
  // independently of the driver/mail cron jobs. Falls back to CRON_SECRET.
  const authHeader = req.headers.get('authorization')
  const secret = process.env.CRON_SECRET_2 || process.env.CRON_SECRET
  if (authHeader !== `Bearer ${secret}`) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const result = await runCustomerFeedbackRequest()
  return NextResponse.json({ ok: true, ...result })
}
