/**
 * Agenda Settings, server side: reads every rule from where it lives, saves a
 * change to the right row(s), and writes the change log in the SAME transaction,
 * so no setting can move without a log line. See lib/agenda-settings.ts.
 */
import type { Prisma } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { FLIGHT_PICKUP_KEY, parseFlightPickupRules } from '@/lib/flight-pickup-rules'
import { SIC_TIMING_KEY, parseSicTimingSettings } from '@/lib/sic-timing-rules'
import { LEISURE_AUTO_KEY, clearLeisureAutoCache } from '@/lib/leisure-auto'
import {
  AGENDA_RULES, AGENDA_SETTING_ACTION, AGENDA_SETTING_ENTITY, AGENDA_SETTINGS_KEY, MAX_LISTED_HOTELS, RULE_BY_ID,
  cleanListedHotel, diffValues, listedHotelKey, parseOwnAgendaSettings, ruleOn, valueText,
  type AgendaSettingsView, type OwnAgendaSettings, type RuleId, type RuleValues, type SettingChange, type SettingLogEntry,
} from '@/lib/agenda-settings'

import { SERVICE_TYPE_LIST_KEY, parseServiceTypeList } from '@/lib/service-type-list'
import { applyTypeOps, cleanTypeOps, loadServiceTypeList, lockedTyped, typedServiceTypes } from '@/lib/service-type-list-server'

const AUTOGEN_KEY = 'ai_auto_agenda_generate'
/** MySQL TEXT stops at 65,535 bytes; stay clear of it. */
const MAX_ROW_BYTES = 60_000

/** Settings anybody but an admin could not change on the Settings page either. */
export const AGENDA_SETTINGS_ADMIN_ROLES = ['SUPER_ADMIN', 'ULTRA_SUPER_ADMIN']

type Db = Prisma.TransactionClient | typeof prisma

const PICKUP_IDS = ['departureIntlMin', 'departureDomesticMin', 'arrivalIntlMin', 'arrivalDomesticMin', 'autoFillBlank', 'retimeAutoFilled'] as const

/** What the generator reads. A failed read = every default, so a chart is never blocked. */
export async function loadOwnAgendaSettings(): Promise<OwnAgendaSettings> {
  try {
    const row = await prisma.systemSetting.findUnique({ where: { key: AGENDA_SETTINGS_KEY } })
    return parseOwnAgendaSettings(row?.value)
  } catch (err) {
    console.warn('[agenda-settings] unreadable, using defaults:', err instanceof Error ? err.message : err)
    return parseOwnAgendaSettings(null)
  }
}

function leisureOn(raw: string | null | undefined): boolean {
  try { return raw ? (JSON.parse(raw) as { enabled?: unknown }).enabled !== false : true } catch { return true }
}

async function readRaw(db: Db): Promise<Map<string, string>> {
  const rows = await db.systemSetting.findMany({
    where: { key: { in: [AGENDA_SETTINGS_KEY, FLIGHT_PICKUP_KEY, SIC_TIMING_KEY, LEISURE_AUTO_KEY, AUTOGEN_KEY] } },
  })
  return new Map(rows.map(r => [r.key, r.value]))
}

function valuesOf(raw: Map<string, string>): { values: RuleValues; own: OwnAgendaSettings } {
  const own = parseOwnAgendaSettings(raw.get(AGENDA_SETTINGS_KEY))
  const pickup = parseFlightPickupRules(raw.get(FLIGHT_PICKUP_KEY))
  const sic = parseSicTimingSettings(raw.get(SIC_TIMING_KEY))
  const values: RuleValues = {}
  for (const r of AGENDA_RULES) if (r.store === 'own') values[r.id] = ruleOn(own, r.id)
  for (const id of PICKUP_IDS) values[id] = pickup[id]
  values.sicTimings = sic.enabled
  values.indianMeals = sic.indianMeals
  values.leisureAuto = leisureOn(raw.get(LEISURE_AUTO_KEY))
  return { values, own }
}

export async function loadAgendaSettingsView(canManage: boolean): Promise<AgendaSettingsView> {
  const [raw, list, typed] = await Promise.all([
    readRaw(prisma),
    loadServiceTypeList(),
    typedServiceTypes().catch(() => [] as string[]),
  ])
  const { values, own } = valuesOf(raw)
  return { values, hotels: own.hotels, autoGenerate: raw.get(AUTOGEN_KEY) !== 'false',
    serviceTypes: list.types, typedServiceTypes: lockedTyped(typed, list), canManage }
}

export class AgendaSettingsError extends Error {
  constructor(message: string, readonly status = 400) { super(message) }
}

export interface SaveInput {
  /** Only the rules being changed. */
  values?: Record<string, unknown>
  /** What the screen showed for them; differs from the store = somebody else saved meanwhile. */
  base?: Record<string, unknown>
  addHotels?: unknown[]
  removeHotels?: unknown[]
  /** Changes to the service type list (TypeOps). */
  serviceTypes?: unknown
  note?: unknown
  bookingRef?: unknown
}

export async function saveAgendaSettings(input: SaveInput, user: { id: string; name: string }): Promise<SettingChange[]> {
  const patch: RuleValues = {}
  for (const [id, v] of Object.entries(input.values ?? {})) {
    const rule = RULE_BY_ID.get(id)
    if (!rule) throw new AgendaSettingsError(`Unknown setting: ${id}`)
    if (rule.type === 'switch') {
      if (typeof v !== 'boolean') throw new AgendaSettingsError(`${rule.label}: must be on or off`)
      patch[id] = v
    } else {
      if (typeof v !== 'number' || !Number.isInteger(v) || v < rule.min || v > rule.max) {
        throw new AgendaSettingsError(`${rule.label}: must be between ${rule.min} and ${rule.max} minutes`)
      }
      patch[id] = v
    }
  }
  const at = new Date().toISOString()
  const add = (input.addHotels ?? []).flatMap(h => {
    const c = cleanListedHotel(h)
    return c ? [{ ...c, by: user.name.slice(0, 60), at }] : []
  })
  const removeKeys = new Set((input.removeHotels ?? []).filter((h): h is string => typeof h === 'string').map(listedHotelKey))

  const typeOps = cleanTypeOps(input.serviceTypes)
  const typesTouched = typeOps.add.length + typeOps.edit.length + typeOps.remove.length > 0
  // Read outside the transaction: it scans agenda lines and must not hold it open.
  const typed = typeOps.add.length || typeOps.edit.length ? await typedServiceTypes() : []

  const changes = await prisma.$transaction(async tx => {
    const raw = await readRaw(tx)
    const { values: before, own } = valuesOf(raw)
    for (const id of Object.keys(patch)) {
      if (input.base && id in input.base && input.base[id] !== before[id]) {
        throw new AgendaSettingsError(`Somebody just changed “${RULE_BY_ID.get(id)!.label}” to ${valueText(id, before[id])}. The latest settings are loaded; check and save again.`, 409)
      }
    }
    const after = { ...before, ...patch }
    const out = diffValues(before, after)
    const touched = new Set(out.map(c => c.id))

    // Hotel list
    const removed = own.hotels.filter(h => removeKeys.has(listedHotelKey(h.hotel)))
    const kept = own.hotels.filter(h => !removeKeys.has(listedHotelKey(h.hotel)))
    const have = new Set(kept.map(h => listedHotelKey(h.hotel)))
    const added = add.filter(h => {
      const k = listedHotelKey(h.hotel)
      return have.has(k) ? false : (have.add(k), true)
    })
    if (kept.length + added.length > MAX_LISTED_HOTELS) throw new AgendaSettingsError(`At most ${MAX_LISTED_HOTELS} hotels can be listed`)
    const slim = (l: typeof own.hotels) => l.map(h => ({ hotel: h.hotel, note: h.note }))
    if (added.length || removed.length) {
      out.push({ id: 'hotels', label: 'Hotels without SIC transfers', added: slim(added), removed: slim(removed) })
    }
    // Service type list
    let nextTypes: string | null = null
    if (typesTouched) {
      const row = await tx.systemSetting.findUnique({ where: { key: SERVICE_TYPE_LIST_KEY } })
      const r = applyTypeOps(parseServiceTypeList(row?.value), typeOps, typed, user.name, at)
      if ('error' in r) throw new AgendaSettingsError(r.error, r.stale ? 409 : 400)
      if (r.changes.added.length || r.changes.removed.length || r.changes.edited.length) {
        out.push({ id: 'serviceTypes', label: 'Service Type dropdown', types: r.changes })
        nextTypes = JSON.stringify({ ...r.next, updatedAt: at, updatedBy: user.name })
      }
    }
    if (!out.length) return out

    const put = async (key: string, value: string) => {
      if (Buffer.byteLength(value) > MAX_ROW_BYTES) throw new AgendaSettingsError(key === SERVICE_TYPE_LIST_KEY ? 'The service type list is too long to save. Remove some types.' : 'The hotel list is too long to save. Remove some hotels or shorten the reasons.')
      await tx.systemSetting.upsert({ where: { key }, update: { value }, create: { key, value } })
    }
    if (nextTypes) await put(SERVICE_TYPE_LIST_KEY, nextTypes)
    const ownTouched = AGENDA_RULES.some(r => r.store === 'own' && touched.has(r.id))
    if (ownTouched || added.length || removed.length) {
      const rules: Partial<Record<RuleId, boolean>> = { ...own.rules }
      for (const r of AGENDA_RULES) if (r.store === 'own' && touched.has(r.id)) rules[r.id] = after[r.id] === true
      await put(AGENDA_SETTINGS_KEY, JSON.stringify({ rules, hotels: [...kept, ...added], updatedAt: at, updatedBy: user.name }))
    }
    // Linked rows: only the changed fields move; exceptions and the SIC rule list are carried over as they are.
    if (PICKUP_IDS.some(id => touched.has(id))) {
      const next = parseFlightPickupRules(raw.get(FLIGHT_PICKUP_KEY)) as unknown as Record<string, unknown>
      for (const id of PICKUP_IDS) if (touched.has(id)) next[id] = after[id]
      await put(FLIGHT_PICKUP_KEY, JSON.stringify(next))
    }
    if (touched.has('sicTimings') || touched.has('indianMeals')) {
      const next = parseSicTimingSettings(raw.get(SIC_TIMING_KEY))
      await put(SIC_TIMING_KEY, JSON.stringify({ ...next, enabled: after.sicTimings === true, indianMeals: after.indianMeals === true }))
    }
    if (touched.has('leisureAuto')) {
      await put(LEISURE_AUTO_KEY, JSON.stringify({ enabled: after.leisureAuto === true, updatedAt: at, updatedBy: user.name }))
    }
    await writeLog(tx, user, out, {
      note: typeof input.note === 'string' ? input.note.trim().slice(0, 300) : '',
      source: 'agenda',
      bookingRef: typeof input.bookingRef === 'string' ? input.bookingRef.slice(0, 40) : null,
    })
    return out
  })
  clearLeisureAutoCache()
  return changes
}

async function writeLog(
  db: Db,
  user: { id: string; name: string },
  changes: SettingChange[],
  meta: { note: string; source: 'agenda' | 'settings'; bookingRef: string | null },
) {
  await db.activityLog.create({
    data: {
      userId: user.id,
      action: AGENDA_SETTING_ACTION,
      entityType: 'AgendaSettings',
      entityId: AGENDA_SETTING_ENTITY,
      details: JSON.stringify({ by: user.name, changes, ...meta }),
    },
  })
}

/**
 * A linked row saved on the Settings page → the same history. Best effort: the
 * save itself has already happened. Keys this panel does not follow are ignored.
 */
export async function logLinkedSettingSave(
  key: string,
  before: string | null | undefined,
  after: string,
  user: { id: string; name: string },
): Promise<void> {
  if (![FLIGHT_PICKUP_KEY, SIC_TIMING_KEY, LEISURE_AUTO_KEY, AUTOGEN_KEY].includes(key) || before === after) return
  try {
    const one = (v: string | null | undefined) => valuesOf(new Map(v == null ? [] : [[key, v]])).values
    const changes = diffValues(one(before), one(after))
    if (key === AUTOGEN_KEY && (before !== 'false') !== (after !== 'false')) {
      changes.push({ id: 'other', label: 'Build new agendas automatically', text: after === 'false' ? 'Turned OFF' : 'Turned ON' })
    }
    if (key === FLIGHT_PICKUP_KEY) {
      const [a, b] = [parseFlightPickupRules(before), parseFlightPickupRules(after)]
      if (JSON.stringify(a.airportOverrides) !== JSON.stringify(b.airportOverrides)) {
        changes.push({ id: 'other', label: 'Airport exceptions', text: `Edited (${a.airportOverrides.length} → ${b.airportOverrides.length})` })
      }
      if (a.roundToMin !== b.roundToMin) {
        changes.push({ id: 'other', label: 'Round airport times', text: `${a.roundToMin || 'Exact'} → ${b.roundToMin || 'Exact'}${b.roundToMin ? ' min' : ''}` })
      }
    }
    if (key === SIC_TIMING_KEY) {
      const [a, b] = [parseSicTimingSettings(before), parseSicTimingSettings(after)]
      if (JSON.stringify(a.rules) !== JSON.stringify(b.rules)) {
        changes.push({ id: 'other', label: 'VN SIC pickup time list', text: `Edited (${a.rules.length} → ${b.rules.length} rules)` })
      }
    }
    if (changes.length) await writeLog(prisma, user, changes, { note: '', source: 'settings', bookingRef: null })
  } catch (err) {
    console.warn('[agenda-settings] change not logged:', err instanceof Error ? err.message : err)
  }
}

export const LOG_PAGE = 25

/** Newest first; `before` = id of the last entry already shown. */
export async function readAgendaSettingsLog(before?: string | null): Promise<{ entries: SettingLogEntry[]; next: string | null }> {
  const rows = await prisma.activityLog.findMany({
    where: { entityId: AGENDA_SETTING_ENTITY, action: AGENDA_SETTING_ACTION },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    take: LOG_PAGE + 1,
    ...(before ? { cursor: { id: before }, skip: 1 } : {}),
    include: { user: { select: { name: true, email: true } } },
  })
  const page = rows.slice(0, LOG_PAGE)
  const entries = page.map((r): SettingLogEntry => {
    let d: Partial<SettingLogEntry> = {}
    try { d = JSON.parse(r.details ?? '{}') as Partial<SettingLogEntry> } catch { /* shown without detail */ }
    return {
      id: r.id,
      at: r.createdAt.toISOString(),
      by: d.by || r.user?.name || r.user?.email || 'Unknown user',
      changes: Array.isArray(d.changes) ? d.changes : [],
      note: d.note ?? '',
      source: d.source === 'settings' ? 'settings' : 'agenda',
      bookingRef: d.bookingRef ?? null,
    }
  })
  return { entries, next: rows.length > LOG_PAGE ? page[page.length - 1].id : null }
}
