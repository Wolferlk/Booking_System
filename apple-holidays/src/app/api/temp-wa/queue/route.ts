/** Pending trip messages for every live booking, by day, country, B2B/B2C and type. */
import { NextRequest } from 'next/server'
import { buildApiSuccess } from '@/lib/utils'
import { buildQueue, tempWaErrorResponse } from '@/lib/temp-wa/server'
import { deskUser } from '@/lib/temp-wa/route-auth'
import { COUNTRY_FILTERS, QUEUE_KINDS, isTempKind, type ChannelFilter, type CountryFilter } from '@/lib/temp-wa/shared'

export const dynamic = 'force-dynamic'
export const maxDuration = 60

const COUNTRY_KEYS = COUNTRY_FILTERS.map(c => c.key) as string[]

export async function GET(req: NextRequest) {
  const { user, error } = await deskUser()
  if (error) return error
  const sp = req.nextUrl.searchParams
  const list = (k: string) => (sp.get(k) ?? '').split(',').map(s => s.trim()).filter(Boolean)
  const channel = sp.get('channel')
  const kinds = list('kinds').filter(isTempKind)
  try {
    return buildApiSuccess(await buildQueue({
      role: user.role,
      from: sp.get('from') ?? '',
      days: Number(sp.get('days') ?? 1),
      countries: list('countries').filter(c => COUNTRY_KEYS.includes(c)) as CountryFilter[],
      channel: channel === 'B2B' || channel === 'B2C' ? channel as ChannelFilter : null,
      kinds: kinds.length ? kinds : QUEUE_KINDS,
      q: sp.get('q') ?? '',
    }))
  } catch (err) {
    return tempWaErrorResponse(err)
  }
}
