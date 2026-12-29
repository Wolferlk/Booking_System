/**
 * The New Year's own clock (Settings → Festive Theme). It takes over from the
 * Christmas theme by itself, on the viewer's own clock, every year:
 *
 *   countdown — 31 December, 6 PM to midnight
 *   newyear   — 1 to 31 January
 *   null      — the rest of the year (Christmas or the everyday look)
 *
 * Rehearsal, for whoever opens the link and nobody else (until a reload without it):
 *   ?newyear=evening   ten seconds before 6 PM on 31 December
 *   ?newyear=midnight  fifteen seconds before midnight
 *   ?newyear=january   12 January
 */
export type NyPhase = 'countdown' | 'newyear' | null

export const NY_START_HOUR = 18

export function nyPhase(now: Date): NyPhase {
  if (now.getMonth() === 11 && now.getDate() === 31 && now.getHours() >= NY_START_HOUR) return 'countdown'
  return now.getMonth() === 0 ? 'newyear' : null
}

/** The year being counted down to, or the one that has just begun. */
export const nyYear = (now: Date) => now.getFullYear() + (now.getMonth() === 11 ? 1 : 0)

export const nyMidnight = (now: Date) => new Date(nyYear(now), 0, 1).getTime()

/** Milliseconds until the look next changes (6 PM on the 31st, midnight, 1 February). */
export function nyNextChange(now: Date): number {
  const y = now.getFullYear()
  const at = [new Date(y, 1, 1), new Date(y, 11, 31, NY_START_HOUR), new Date(y + 1, 0, 1)]
    .find(d => d.getTime() > now.getTime())
  return at ? at.getTime() - now.getTime() : 3_600_000
}

let shift: number | undefined

function shiftMs(): number {
  if (typeof window === 'undefined') return 0
  if (shift === undefined) {
    const ask = new URLSearchParams(window.location.search).get('newyear')
    const real = new Date()
    // In January rehearse the New Year just gone; otherwise the one coming.
    const y = real.getFullYear() + (real.getMonth() === 0 ? 0 : 1)
    const start =
      ask === 'evening' ? new Date(y - 1, 11, 31, NY_START_HOUR).getTime() - 10_000
      : ask === 'midnight' ? new Date(y, 0, 1).getTime() - 15_000
      : ask === 'january' ? new Date(y, 0, 12, 10).getTime()
      : null
    shift = start === null ? 0 : start - real.getTime()
  }
  return shift
}

/** Now, or the rehearsal's now. */
export const nyNow = () => new Date(Date.now() + shiftMs())
export const nyRehearsing = () => shiftMs() !== 0

const two = (n: number) => String(n).padStart(2, '0')

/** Hours, minutes and seconds to midnight; the last second reads 00:00:01. */
export function nyLeft(now: Date): [string, string, string] {
  const s = Math.max(0, Math.ceil((nyMidnight(now) - now.getTime()) / 1000))
  return [two(Math.floor(s / 3600)), two(Math.floor(s / 60) % 60), two(s % 60)]
}

/** The header chip's words. */
export function nyChip(now: Date): { label: string; title: string; sub: string } {
  const y = nyYear(now)
  if (nyPhase(now) === 'countdown') {
    const [h, m, s] = nyLeft(now)
    return { label: `${h}:${m}:${s} to ${y}`, title: `Next stop: ${y}`, sub: `Last boarding call for ${y - 1}` }
  }
  const day = now.getDate()
  const days = Math.round((Date.UTC(y + 1, 0, 1) - Date.UTC(y, 0, 1)) / 86_400_000)
  return { label: `Happy New Year ${y}`, title: `Happy New Year ${y}`, sub: `Day ${day} of ${days}` }
}
