/**
 * Settings → Festive Theme (Christmas dressing for the OPS screens).
 *
 * One `system_settings` row (`ops_festive_theme`) holding JSON. DEFAULT OFF:
 * with no row, an unreadable row, or `enabled: false`, nothing festive renders
 * and the OPS shell is exactly the everyday one.
 *
 * Decoration only. Every piece lives behind the page content (snow canvas at
 * z-index -1, sidebar art under its links) or in the header's empty edge
 * (fairy lights), and never takes a click. Each staff member can still hide it
 * for themselves (localStorage, see components/festive/festive-provider.tsx).
 *
 * Shared by the client and the server: no Prisma here.
 */

import { nyPhase, nyRehearsing } from './new-year'

export const FESTIVE_THEME_KEY = 'ops_festive_theme'

/** Visual scenes. `rotate` picks one per calendar day, the same for everybody. */
export type FestiveScene = 'aurora' | 'pine' | 'candy'
export type FestiveSceneChoice = FestiveScene | 'rotate'
export type FestiveSnow = 'off' | 'gentle' | 'cozy' | 'blizzard'

export interface FestiveTheme {
  enabled: boolean
  scene: FestiveSceneChoice
  snow: FestiveSnow
  /** Twinkling fairy-light string along the bottom of every page header. */
  lights: boolean
  /** Santa's sleigh flies a different route across the screen now and then. */
  santa: boolean
  /** Stereo sleigh bells / wind / "Ho ho ho" that follow the sleigh across the speakers. */
  santaSound: boolean
  /** Countdown chip in the header (days to Christmas / New Year). */
  countdown: boolean
  /** Only show between 1 Dec and 6 Jan, even if left switched on. */
  seasonOnly: boolean
  /** From 6 PM on 31 December the New Year look replaces Christmas, until 31 January. */
  newYear: boolean
  updatedAt: string | null
  updatedBy: string | null
}

export const DEFAULT_FESTIVE_THEME: FestiveTheme = {
  enabled: false,
  scene: 'rotate',
  snow: 'gentle',
  lights: true,
  santa: true,
  santaSound: true,
  countdown: true,
  seasonOnly: true,
  newYear: true,
  updatedAt: null,
  updatedBy: null,
}

export const FESTIVE_SCENES: { id: FestiveScene; label: string; blurb: string; swatch: string[] }[] = [
  { id: 'aurora', label: 'Northern Lights', blurb: 'Midnight blue rail, aurora glow, icy silver snow', swatch: ['#0b1433', '#2dd4bf', '#a78bfa', '#e0f2fe'] },
  { id: 'pine',   label: 'Classic Pine',    blurb: 'Pine-green rail, red and gold — the TravelQuoteGPT look', swatch: ['#0f3d2e', '#c8102e', '#d4a64a', '#fdf2f4'] },
  { id: 'candy',  label: 'Candy Cane Noël', blurb: 'Deep cranberry rail, candy stripes, warm cream page', swatch: ['#4a0918', '#e11d48', '#fde68a', '#fff7ed'] },
]

const SCENE_IDS = new Set<string>(['aurora', 'pine', 'candy', 'rotate'])
const SNOW_IDS = new Set<string>(['off', 'gentle', 'cozy', 'blizzard'])

const bool = (v: unknown, d: boolean) => (typeof v === 'boolean' ? v : d)

/** Never throws: anything unreadable falls back to the defaults (OFF). */
export function parseFestiveTheme(raw: string | null | undefined): FestiveTheme {
  if (!raw) return { ...DEFAULT_FESTIVE_THEME }
  try {
    const j = JSON.parse(raw) as Partial<FestiveTheme>
    const d = DEFAULT_FESTIVE_THEME
    return {
      enabled: j.enabled === true,
      scene: typeof j.scene === 'string' && SCENE_IDS.has(j.scene) ? j.scene : d.scene,
      snow: typeof j.snow === 'string' && SNOW_IDS.has(j.snow) ? j.snow : d.snow,
      lights: bool(j.lights, d.lights),
      santa: bool(j.santa, d.santa),
      santaSound: bool(j.santaSound, d.santaSound),
      countdown: bool(j.countdown, d.countdown),
      seasonOnly: bool(j.seasonOnly, d.seasonOnly),
      newYear: bool(j.newYear, d.newYear),
      updatedAt: typeof j.updatedAt === 'string' ? j.updatedAt : null,
      updatedBy: typeof j.updatedBy === 'string' ? j.updatedBy : null,
    }
  } catch {
    return { ...DEFAULT_FESTIVE_THEME }
  }
}

export function serialiseFestiveTheme(t: FestiveTheme): string {
  return JSON.stringify(t)
}

/** 1 December – 6 January (Twelfth Night), local time. */
export function isFestiveSeason(now = new Date()): boolean {
  const m = now.getMonth()
  return m === 11 || (m === 0 && now.getDate() <= 6)
}

/**
 * Which look is due right now (before any personal "hide for me"). The New Year
 * takes over from Christmas on the clock alone; see lib/new-year.ts, also for
 * the ?newyear= rehearsal, which works even while the theme is switched off.
 */
export function festiveLook(t: FestiveTheme, now = new Date()): 'xmas' | 'newyear' | null {
  if (nyRehearsing() && nyPhase(now)) return 'newyear'
  if (!t.enabled) return null
  if (t.newYear && nyPhase(now)) return 'newyear'
  return !t.seasonOnly || isFestiveSeason(now) ? 'xmas' : null
}

/** `rotate` → one scene per calendar day, identical on every screen. */
export function resolveScene(choice: FestiveSceneChoice, now = new Date()): FestiveScene {
  if (choice !== 'rotate') return choice
  const order: FestiveScene[] = ['aurora', 'pine', 'candy']
  const day = Math.floor(Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()) / 86_400_000)
  return order[day % order.length]
}

/** Text for the header chip: the next festive moment, or today's greeting. */
export function festiveCountdown(now = new Date()): { label: string; sub: string; today: boolean } {
  const y = now.getFullYear()
  const m = now.getMonth()
  const d = now.getDate()
  const startOfToday = new Date(y, m, d).getTime()
  const daysTo = (target: Date) => Math.round((target.getTime() - startOfToday) / 86_400_000)

  if (m === 11 && d === 24) return { label: 'Christmas Eve', sub: 'Santa is on his way', today: true }
  if (m === 11 && d === 25) return { label: 'Merry Christmas!', sub: 'From all of us at Aahaas', today: true }
  if (m === 0 && d === 1) return { label: `Happy ${y}!`, sub: 'Happy New Year', today: true }
  if (m === 11 && d > 25) {
    const n = daysTo(new Date(y + 1, 0, 1))
    return { label: `${n} day${n === 1 ? '' : 's'} to ${y + 1}`, sub: 'Counting down to the New Year', today: false }
  }
  if (m === 0 && d <= 6) return { label: `Happy ${y}`, sub: 'Season’s greetings', today: true }
  const n = daysTo(new Date(y, 11, 25))
  return { label: `${n} day${n === 1 ? '' : 's'} to Christmas`, sub: 'Season’s greetings', today: false }
}

/** Snow levels → flakes per pixel area and a hard cap (page, sidebar). */
export const SNOW_DENSITY: Record<Exclude<FestiveSnow, 'off'>, { page: [number, number]; rail: [number, number] }> = {
  gentle:   { page: [26000, 60],  rail: [7000, 35] },
  cozy:     { page: [15000, 100], rail: [4500, 55] },
  blizzard: { page: [8000, 170],  rail: [2800, 85] },
}
