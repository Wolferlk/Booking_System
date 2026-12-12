/**
 * Alert Auto Mail — storage (server only). Two `system_settings` rows:
 *   alert_auto_mail      the issue types (Settings page owns it)
 *   alert_auto_mail_log  the last sends, newest first (the sender owns it)
 * Kept apart so a send never races a Settings save. No table, no SQL.
 */
import { randomUUID } from 'crypto'
import { prisma } from '@/lib/prisma'
import {
  ALERT_MAIL_KEY, ALERT_MAIL_LOG_KEY, DEFAULT_ALERT_MAIL, cleanAlertMailSettings,
  type AlertMailLogEntry, type AlertMailSettings,
} from './types'

const MAX_LOG = 60
/** system_settings.value is TEXT (64 KB): keep the log well under it. */
const MAX_LOG_BYTES = 48_000

export async function getAlertMailSettings(): Promise<AlertMailSettings> {
  const row = await prisma.systemSetting.findUnique({ where: { key: ALERT_MAIL_KEY } }).catch(() => null)
  if (!row?.value) return cleanAlertMailSettings(DEFAULT_ALERT_MAIL)
  try { return cleanAlertMailSettings(JSON.parse(row.value)) } catch { return cleanAlertMailSettings(DEFAULT_ALERT_MAIL) }
}

export async function saveAlertMailSettings(input: Partial<AlertMailSettings>): Promise<AlertMailSettings> {
  const clean = cleanAlertMailSettings(input)
  const value = JSON.stringify(clean)
  await prisma.systemSetting.upsert({
    where: { key: ALERT_MAIL_KEY }, create: { key: ALERT_MAIL_KEY, value }, update: { value },
  })
  return clean
}

const parseLog = (raw: string | null | undefined): AlertMailLogEntry[] => {
  if (!raw) return []
  try { const v = JSON.parse(raw); return Array.isArray(v) ? v as AlertMailLogEntry[] : [] } catch { return [] }
}

export async function listAlertMailLog(): Promise<AlertMailLogEntry[]> {
  const row = await prisma.systemSetting.findUnique({ where: { key: ALERT_MAIL_LOG_KEY } }).catch(() => null)
  return parseLog(row?.value)
}

function serialize(list: AlertMailLogEntry[]): string {
  const out = list.slice(0, MAX_LOG)
  let s = JSON.stringify(out)
  while (out.length > 1 && Buffer.byteLength(s, 'utf8') > MAX_LOG_BYTES) { out.pop(); s = JSON.stringify(out) }
  return s
}

/**
 * Prepend one entry. Compare-and-swap on the previous text, retried, so two
 * alerts firing at once both land. Never throws — the log is a nice-to-have.
 */
export async function appendAlertMailLog(entry: Omit<AlertMailLogEntry, 'id' | 'at'>): Promise<void> {
  const full: AlertMailLogEntry = { id: randomUUID(), at: new Date().toISOString(), ...entry }
  try {
    for (let attempt = 0; attempt < 4; attempt++) {
      const row = await prisma.systemSetting.findUnique({ where: { key: ALERT_MAIL_LOG_KEY } })
      const value = serialize([full, ...parseLog(row?.value)])
      if (!row) {
        try { await prisma.systemSetting.create({ data: { key: ALERT_MAIL_LOG_KEY, value } }); return } catch { continue }
      }
      const r = await prisma.systemSetting.updateMany({ where: { key: ALERT_MAIL_LOG_KEY, value: row.value }, data: { value } })
      if (r.count === 1) return
    }
  } catch (err) {
    console.warn('[alert-mail] log write failed (non-fatal):', err instanceof Error ? err.message : err)
  }
}
