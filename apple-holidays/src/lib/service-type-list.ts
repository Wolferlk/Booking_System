/**
 * The admin-made part of the agenda's Service Type dropdown (Agenda settings →
 * Service types).
 *
 * The dropdown is: built-in types (lib/service-types.ts) + the types listed here
 * + types the desk typed on past agendas. Only the ones listed here can be
 * renamed or removed; the other two are locked.
 *
 * A type is stored on an agenda line as its own name, so renaming or removing
 * one never touches a saved line. The old name goes to `retired`, which only
 * keeps it from coming back into the dropdown through those saved lines.
 */
import { CUSTOM_SERVICE_TYPE_MAX, SERVICE_TYPE_LABELS, matchBuiltInServiceType } from '@/lib/service-types'

export const SERVICE_TYPE_LIST_KEY = 'agenda_service_types'
export const MAX_ADDED_SERVICE_TYPES = 60
const MAX_RETIRED = 300

export const TYPE_COLORS = ['blue', 'green', 'teal', 'purple', 'amber', 'orange', 'indigo', 'red', 'gray'] as const
export type TypeColor = (typeof TYPE_COLORS)[number]
export const TYPE_ICONS = ['pin', 'car', 'bus', 'boat', 'train', 'plane', 'bike', 'walk', 'ticket', 'camera', 'food', 'spa', 'hotel', 'guide', 'star'] as const
export type TypeIcon = (typeof TYPE_ICONS)[number]

export interface TypeLook { name: string; color: TypeColor; icon: TypeIcon }
export interface AddedServiceType extends TypeLook { id: string; by: string; at: string }
export interface ServiceTypeList { types: AddedServiceType[]; retired: string[] }

/** What one save does to the list. `was` = the name the screen showed. */
export interface TypeOps {
  add: TypeLook[]
  edit: (TypeLook & { id: string; was: string })[]
  remove: string[]
}
export const NO_TYPE_OPS: TypeOps = { add: [], edit: [], remove: [] }

const text = (v: unknown, max: number) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, max) : '')

/** Two names with the same key are the same type ("boat transfer" = "Boat  Transfer"). */
export const typeKey = (name: string) => name.replace(/\s+/g, ' ').trim().toLowerCase()

export function cleanLook(v: unknown): TypeLook | null {
  const r = (v ?? {}) as Record<string, unknown>
  const name = text(r.name, CUSTOM_SERVICE_TYPE_MAX)
  if (!name) return null
  return {
    name,
    color: TYPE_COLORS.find(c => c === r.color) ?? 'gray',
    icon: TYPE_ICONS.find(i => i === r.icon) ?? 'pin',
  }
}

export function parseServiceTypeList(raw: string | null | undefined): ServiceTypeList {
  const out: ServiceTypeList = { types: [], retired: [] }
  if (!raw) return out
  try {
    const v = JSON.parse(raw) as { types?: unknown; retired?: unknown } | null
    const seen = new Set<string>()
    for (const t of Array.isArray(v?.types) ? v!.types as Record<string, unknown>[] : []) {
      const look = cleanLook(t)
      const id = text(t?.id, 40)
      if (!look || !id || seen.has(typeKey(look.name))) continue
      seen.add(typeKey(look.name))
      out.types.push({ ...look, id, by: text(t.by, 60), at: text(t.at, 30) })
    }
    out.retired = (Array.isArray(v?.retired) ? v!.retired as unknown[] : [])
      .map(n => text(n, CUSTOM_SERVICE_TYPE_MAX)).filter(n => n && !seen.has(typeKey(n)))
  } catch { /* the built-in list still works */ }
  return out
}

/** Why a name cannot be used, or null. `others` = every other name already in the dropdown. */
export function typeNameProblem(name: string, others: string[]): string | null {
  const key = typeKey(name)
  if (!key) return 'Type a name'
  if (!/[^\s!-\/:-@\[-`{-~]/.test(name)) return 'Use letters or numbers in the name'
  if (name.trim().length > CUSTOM_SERVICE_TYPE_MAX) return `Use at most ${CUSTOM_SERVICE_TYPE_MAX} letters`
  const builtIn = matchBuiltInServiceType(name)
  if (builtIn) return `This is the built-in type “${SERVICE_TYPE_LABELS[builtIn]}”`
  const same = others.find(o => typeKey(o) === key)
  return same ? `“${same}” is already in the list` : null
}

/** The retired names after a save: names that left the list join, names in use again leave. */
export function nextRetired(before: ServiceTypeList, after: { name: string }[]): string[] {
  const live = new Set(after.map(t => typeKey(t.name)))
  const byKey = new Map([...before.retired, ...before.types.map(t => t.name)].map(n => [typeKey(n), n]))
  return Array.from(byKey.entries()).filter(([k]) => !live.has(k)).map(([, n]) => n).slice(-MAX_RETIRED)
}
