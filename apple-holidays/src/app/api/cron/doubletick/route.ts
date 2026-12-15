/**
 * Cron: DoubleTick group mirror. Serverless counterpart to the timer in
 * lib/doubletick/scheduler.ts. Every copy is claimed by a unique key, so
 * frequent or overlapping calls cannot post a message twice.
 *
 * Secured by CRON_SECRET_2 or CRON_SECRET (Authorization: Bearer <secret>).
 */
import { NextRequest, NextResponse } from 'next/server'
import { runDoubleTickMirror } from '@/lib/doubletick/server'

export const dynamic = 'force-dynamic'
export const maxDuration = 120

export async function GET(req: NextRequest) {
  const secret = process.env.CRON_SECRET_2 || process.env.CRON_SECRET
  if (!secret || req.headers.get('authorization') !== `Bearer ${secret}`) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }
  return NextResponse.json({ ok: true, ...(await runDoubleTickMirror()) })
}
