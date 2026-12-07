import { prisma } from './prisma'
import { DEFAULT_SIC_TIMING_SETTINGS, SIC_TIMING_KEY, parseSicTimingSettings, type SicTimingSettings } from './sic-timing-rules'

/**
 * The VN SIC pickup-time rules as they stand in `system_settings`. A failed
 * read falls back to the shipped defaults (the desk's sheet), so chart
 * generation is never blocked by it.
 */
export async function loadSicTimingSettings(): Promise<SicTimingSettings> {
  try {
    const row = await prisma.systemSetting.findUnique({ where: { key: SIC_TIMING_KEY } })
    return parseSicTimingSettings(row?.value)
  } catch (err) {
    console.warn('[sic-timing-rules] unreadable, using defaults:', err instanceof Error ? err.message : err)
    return DEFAULT_SIC_TIMING_SETTINGS
  }
}
