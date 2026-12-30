/** Server side of lib/service-type-list.ts. */
import { randomUUID } from 'crypto'
import { prisma } from '@/lib/prisma'
import { SERVICE_TYPE_VALUES, matchBuiltInServiceType } from '@/lib/service-types'
import {
  MAX_ADDED_SERVICE_TYPES, SERVICE_TYPE_LIST_KEY, cleanLook, nextRetired, parseServiceTypeList, typeKey, typeNameProblem,
  type AddedServiceType, type ServiceTypeList, type TypeLook, type TypeOps,
} from '@/lib/service-type-list'

export async function loadServiceTypeList(): Promise<ServiceTypeList> {
  const row = await prisma.systemSetting.findUnique({ where: { key: SERVICE_TYPE_LIST_KEY } })
  return parseServiceTypeList(row?.value)
}

/**
 * Types typed on past agendas (every country), most used first. Built-in codes
 * and near-misses of a built-in label ("…another vendo") are left out.
 */
export async function typedServiceTypes(): Promise<string[]> {
  const rows = await prisma.$queryRawUnsafe<{ value: string }[]>(
    `SELECT TRIM(serviceType) AS value
       FROM agenda_items
      WHERE TRIM(serviceType) <> ''
      GROUP BY value
      ORDER BY COUNT(*) DESC
      LIMIT 300`,
  )
  const builtIn = new Set<string>(SERVICE_TYPE_VALUES)
  return rows.map(r => String(r.value)).filter(v => v && !builtIn.has(v) && !matchBuiltInServiceType(v))
}

/** The locked part of the desk's own types: typed on an agenda, not made or retired in settings. */
export function lockedTyped(typed: string[], list: ServiceTypeList): string[] {
  const skip = new Set([...list.types.map(t => t.name), ...list.retired].map(typeKey))
  return typed.filter(v => {
    const k = typeKey(v)
    return skip.has(k) ? false : (skip.add(k), true)
  })
}

export function cleanTypeOps(v: unknown): TypeOps {
  const r = (v ?? {}) as Record<string, unknown>
  const arr = (x: unknown) => (Array.isArray(x) ? x : []).slice(0, 200) as Record<string, unknown>[]
  return {
    add: arr(r.add).flatMap(t => cleanLook(t) ?? []),
    edit: arr(r.edit).flatMap(t => {
      const look = cleanLook(t)
      return look && typeof t.id === 'string' ? [{ ...look, id: t.id, was: String(t.was ?? '') }] : []
    }),
    remove: (Array.isArray(r.remove) ? r.remove : []).filter((x): x is string => typeof x === 'string'),
  }
}

export interface TypeChanges { added: TypeLook[]; removed: TypeLook[]; edited: { from: TypeLook; to: TypeLook }[] }

const look = ({ name, color, icon }: TypeLook): TypeLook => ({ name, color, icon })

/** Applies one save to the list. A string = why it was refused; `stale` = somebody else saved meanwhile. */
export function applyTypeOps(
  before: ServiceTypeList, ops: TypeOps, typed: string[], by: string, at: string,
): { error: string; stale?: boolean } | { next: ServiceTypeList; changes: TypeChanges } {
  const changes: TypeChanges = { added: [], removed: [], edited: [] }
  const drop = new Set(ops.remove)
  const edits = new Map(ops.edit.map(e => [e.id, e]))
  for (const e of ops.edit) {
    const cur = before.types.find(t => t.id === e.id)
    if (!cur || cur.name !== e.was) {
      return { stale: true, error: `Somebody just ${cur ? 'renamed' : 'removed'} the service type “${e.was}”. The latest list is loaded; check and save again.` }
    }
  }
  const types: AddedServiceType[] = []
  for (const t of before.types) {
    if (drop.has(t.id)) { changes.removed.push(look(t)); continue }
    const e = edits.get(t.id)
    if (!e || (e.name === t.name && e.color === t.color && e.icon === t.icon)) { types.push(t); continue }
    changes.edited.push({ from: look(t), to: look(e) })
    types.push({ ...t, ...look(e) })
  }
  for (const a of ops.add) {
    changes.added.push(look(a))
    types.push({ ...look(a), id: randomUUID(), by: by.slice(0, 60), at })
  }
  if (types.length > MAX_ADDED_SERVICE_TYPES) return { error: `At most ${MAX_ADDED_SERVICE_TYPES} service types can be added` }

  const locked = lockedTyped(typed, before)
  const renamed = new Set([...changes.added, ...changes.edited.filter(c => c.from.name !== c.to.name).map(c => c.to)].map(t => t.name))
  for (const t of types) {
    if (!renamed.has(t.name)) continue
    const problem = typeNameProblem(t.name, [...types.filter(o => o !== t).map(o => o.name), ...locked])
    if (problem) return { error: `${t.name}: ${problem}` }
  }
  return { next: { types, retired: nextRetired(before, types) }, changes }
}
