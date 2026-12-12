/**
 * Team Performance — "online" time from open OPS tabs.
 *
 * Logs only show the moments someone saved something; reading a booking,
 * chatting outside OPS or planning a chart leave no trace. While a person has
 * OPS open and has used the keyboard or mouse in the last 5 minutes, their tab
 * pings once per 5-minute slot, and the slot is ticked here.
 *
 * Storage is deliberately tiny: one `system_settings` row per person per month,
 * `staff_presence:<yyyy-mm>:<userId>`, holding `{ d: { "<dd>": "<72 hex chars>" } }`,
 * which is 288 five-minute slots a day, 4 slots per hex digit. About 50 rows a
 * month for the whole team, at most one small write per person per 5 minutes,
 * and none at all while presence is switched off in Settings.
 */
import { prisma } from '@/lib/prisma'
import { localParts } from './window'

const PREFIX = 'staff_presence:'
export const SLOT_MIN = 5
const SLOTS = 288
const HEX = SLOTS / 4

const keyOf = (month: string, userId: string) => `${PREFIX}${month}:${userId}`

/** Last slot written per person in this process — skips the DB for repeat pings. */
const lastMarked = new Map<string, string>()

function setBit(hex: string, slot: number): string {
  const chars = (hex.length === HEX ? hex : '0'.repeat(HEX)).split('')
  const i = Math.floor(slot / 4)
  chars[i] = (parseInt(chars[i], 16) | (1 << (slot % 4))).toString(16)
  return chars.join('')
}

export function slotsOf(hex: string): number[] {
  const out: number[] = []
  for (let i = 0; i < Math.min(hex.length, HEX); i++) {
    const v = parseInt(hex[i], 16)
    if (!v) continue
    for (let b = 0; b < 4; b++) if (v & (1 << b)) out.push(i * 4 + b)
  }
  return out
}

export async function markPresence(userId: string, tz: string, at: Date = new Date()): Promise<boolean> {
  const { date, minute } = localParts(at, tz)
  const slot = Math.floor(minute / SLOT_MIN)
  const mark = `${date}:${slot}`
  if (lastMarked.get(userId) === mark) return false
  const key = keyOf(date.slice(0, 7), userId)
  const day = date.slice(8, 10)
  const row = await prisma.systemSetting.findUnique({ where: { key } })
  let doc: { d: Record<string, string> } = { d: {} }
  if (row) { try { doc = JSON.parse(row.value); if (!doc?.d) doc = { d: {} } } catch { doc = { d: {} } } }
  const before = doc.d[day] ?? ''
  const after = setBit(before, slot)
  lastMarked.set(userId, mark)
  if (after === before) return false
  doc.d[day] = after
  const value = JSON.stringify(doc)
  await prisma.systemSetting.upsert({ where: { key }, create: { key, value }, update: { value } })
  return true
}

/** userId → date → slot indexes, for every month touching [fromDate, toDate]. */
export async function readPresence(fromDate: string, toDate: string): Promise<Map<string, Map<string, number[]>>> {
  const months: string[] = []
  let m = fromDate.slice(0, 7)
  const last = toDate.slice(0, 7)
  while (m <= last && months.length < 15) {
    months.push(m)
    const [y, mo] = m.split('-').map(Number)
    m = mo === 12 ? `${y + 1}-01` : `${y}-${String(mo + 1).padStart(2, '0')}`
  }
  const out = new Map<string, Map<string, number[]>>()
  if (!months.length) return out
  const rows = await prisma.systemSetting.findMany({
    where: { OR: months.map(mm => ({ key: { startsWith: `${PREFIX}${mm}:` } })) },
    select: { key: true, value: true },
  }).catch(() => [])
  for (const r of rows) {
    const [, month, userId] = r.key.split(':')
    if (!userId) continue
    let doc: { d?: Record<string, string> } = {}
    try { doc = JSON.parse(r.value) } catch { continue }
    for (const [dd, hex] of Object.entries(doc.d ?? {})) {
      const date = `${month}-${dd}`
      if (date < fromDate || date > toDate) continue
      let per = out.get(userId)
      if (!per) { per = new Map(); out.set(userId, per) }
      per.set(date, slotsOf(hex))
    }
  }
  return out
}
