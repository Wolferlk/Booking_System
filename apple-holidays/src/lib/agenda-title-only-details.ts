/**
 * Details for a movement whose confirmed itinerary line has no description.
 *
 * The AI prompt says "if description is null or empty, write a 1–2 sentence
 * summary from the title", and the confirmation fill has nothing to put over it,
 * so the model's own sentence reached the chart. VN43915's "Boat for puting
 * larntern on River ticket only" (no AppleSystem text) became "Enjoy a serene
 * evening putting lanterns on the river in Hoi An… No transport or guide is
 * arranged." (QA: extra details in the agenda description).
 *
 * Such a row now carries the confirmed title as it stands, nothing invented.
 * The model often fixes the title's spelling in toPoint ("putting lantern"), so
 * a line matches by its distinctive words, like the coverage safety net does.
 *
 * Pure: no database, no network.
 */

export type EmptySourceLine = { date?: unknown; title?: string | null }
export type TitleOnlyRow = { date?: unknown; toPoint?: string | null }

const norm = (v: unknown) => String(v ?? '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()
const tokensOf = (key: string) => key.split(' ').filter(t => t.length > 3)

function dayOf(value: unknown): string {
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? '' : value.toISOString().slice(0, 10)
  return String(value ?? '').slice(0, 10)
}

/** How well a row's toPoint names a line: 1 verbatim, else the share of the line's words it holds. */
function score(rowKey: string, lineKey: string): number {
  if (!rowKey || !lineKey) return 0
  if (rowKey === lineKey || rowKey.includes(lineKey) || lineKey.includes(rowKey)) return 1
  const tokens = tokensOf(lineKey)
  if (!tokens.length) return 0
  const rowTokens = new Set(tokensOf(rowKey))
  return tokens.filter(t => rowTokens.has(t)).length / tokens.length
}

/**
 * The confirmed title for `row` when exactly one same-day line with no
 * description is its best match (at least 60% of the line's words); otherwise
 * null, and the caller keeps the row's details.
 */
export function titleOnlyDetails(row: TitleOnlyRow, emptyLines: EmptySourceLine[]): string | null {
  const day = dayOf(row.date)
  const rowKey = norm(row.toPoint)
  if (!day || !rowKey) return null

  let best: string | null = null
  let bestScore = 0
  let tie = false
  for (const line of emptyLines) {
    if (dayOf(line.date) !== day) continue
    const title = String(line.title ?? '').trim()
    const s = score(rowKey, norm(title))
    if (s < 0.6) continue
    if (s > bestScore) { best = title; bestScore = s; tie = false }
    else if (s === bestScore && title !== best) tie = true
  }
  return tie ? null : best
}
