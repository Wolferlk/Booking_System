/** VN Suppliers settings — read / write (server). One JSON row in system_settings. */
import { prisma } from '@/lib/prisma'
import { normaliseSettings, type VnServicesSettings } from './settings-shared'

export const SETTINGS_KEY = 'vn_services_settings'
export const SYNC_META_KEY = 'vn_suppliers_sync_meta'

let cache: { at: number; value: VnServicesSettings } | null = null

export async function getVnSettings(fresh = false): Promise<VnServicesSettings> {
  if (!fresh && cache && Date.now() - cache.at < 30_000) return cache.value
  const row = await prisma.systemSetting.findUnique({ where: { key: SETTINGS_KEY } })
  let parsed: unknown = {}
  try { parsed = row ? JSON.parse(row.value) : {} } catch { parsed = {} }
  const value = normaliseSettings(parsed)
  cache = { at: Date.now(), value }
  return value
}

export async function saveVnSettings(patch: Partial<VnServicesSettings>): Promise<VnServicesSettings> {
  const current = await getVnSettings(true)
  const next = normaliseSettings({ ...current, ...patch, logos: { ...current.logos, ...(patch.logos ?? {}) } })
  await prisma.systemSetting.upsert({
    where: { key: SETTINGS_KEY },
    create: { key: SETTINGS_KEY, value: JSON.stringify(next) },
    update: { value: JSON.stringify(next) },
  })
  cache = { at: Date.now(), value: next }
  return next
}

export async function readJsonSetting<T>(key: string): Promise<T | null> {
  const row = await prisma.systemSetting.findUnique({ where: { key } })
  if (!row) return null
  try { return JSON.parse(row.value) as T } catch { return null }
}

export async function writeJsonSetting(key: string, value: unknown): Promise<void> {
  const v = JSON.stringify(value)
  await prisma.systemSetting.upsert({ where: { key }, create: { key, value: v }, update: { value: v } })
}
