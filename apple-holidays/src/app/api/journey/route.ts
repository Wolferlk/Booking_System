/**
 * GET /api/journey?from=yyyy-mm-dd&to=yyyy-mm-dd&country=VIETNAM — the Trip
 * Journey board: every booking whose trip overlaps the window, with its stage,
 * gates and warnings, plus counts per stage. Read-only.
 */
import { NextRequest } from 'next/server'
import { buildApiError, buildApiSuccess } from '@/lib/utils'
import { journeyViewer } from '@/lib/trip-journey-session'
import { journeyBoard, getJourneySettings } from '@/lib/trip-journey-server'
import { STAGE_ORDER, type StageKey } from '@/lib/trip-journey'
import { countryScope } from '@/lib/country-detection'

export const dynamic = 'force-dynamic'

const DAY = /^\d{4}-\d{2}-\d{2}$/
const MAX_SPAN_DAYS = 62

function shift(d: string, n: number) {
  return new Date(Date.parse(`${d}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10)
}

export async function GET(req: NextRequest) {
  const viewer = await journeyViewer()
  if (viewer instanceof Response) return viewer
  const q = req.nextUrl.searchParams
  const today = new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 10)
  let from = q.get('from') ?? shift(today, -2)
  let to = q.get('to') ?? shift(today, 21)
  if (!DAY.test(from) || !DAY.test(to)) return buildApiError('from/to must be yyyy-mm-dd', 400)
  if (to < from) [from, to] = [to, from]
  if ((Date.parse(to) - Date.parse(from)) / 86_400_000 > MAX_SPAN_DAYS) to = shift(from, MAX_SPAN_DAYS)

  // Country chip ∩ what the viewer may see.
  const pick = q.get('country')
  const picked = pick && pick !== 'ALL' ? (countryScope(pick) as string[] | null) : null
  const countries = picked
    ? (viewer.countries ? picked.filter(c => viewer.countries!.includes(c)) : picked)
    : viewer.countries
  if (countries && countries.length === 0) return buildApiError('Forbidden', 403)

  try {
    const [{ rows, truncated }, settings] = await Promise.all([
      journeyBoard({ from, to, countries, includeCancelled: q.get('cancelled') === '1' }),
      getJourneySettings(),
    ])
    const counts = Object.fromEntries(STAGE_ORDER.map(s => [s, 0])) as Record<StageKey, number>
    let late = 0, warned = 0, tests = 0
    for (const r of rows) {
      counts[r.journey.stage]++
      if (r.journey.lateCount > 0) late++
      if (r.journey.warnings.length) warned++
      if (r.journey.isTest) tests++
    }
    return buildApiSuccess({ from, to, rows, truncated, counts, late, warned, tests, settings, canManage: viewer.canManage })
  } catch (err) {
    console.error('[journey] board', err)
    return buildApiError(err instanceof Error ? err.message.slice(0, 300) : 'Could not load the board', 500)
  }
}
