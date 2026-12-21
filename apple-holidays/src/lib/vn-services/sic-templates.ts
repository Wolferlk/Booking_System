/**
 * SIC templates — read / write (server).
 * One system_settings row per template, key `vn_sic_template:<uuid>` (the value
 * column is TEXT, so one big list would run out of room). No new table.
 */
import { randomUUID } from 'crypto'
import { prisma } from '@/lib/prisma'
import { SIC_TEMPLATE_PREFIX, sanitiseTemplateInput, type SicTemplate, type SicTemplateInput } from './sic-templates-shared'

type Actor = { id?: string | null; name?: string | null }

const keyOf = (id: string) => `${SIC_TEMPLATE_PREFIX}${id}`

function parse(key: string, value: string): SicTemplate | null {
  let r: Record<string, unknown>
  try { r = JSON.parse(value) } catch { return null }
  const clean = sanitiseTemplateInput(r)
  if (!clean.ok) return null
  return {
    ...clean.value,
    id: key.slice(SIC_TEMPLATE_PREFIX.length),
    uses: Number(r.uses) || 0,
    lastUsedAt: typeof r.lastUsedAt === 'string' ? r.lastUsedAt : null,
    createdByName: typeof r.createdByName === 'string' ? r.createdByName : null,
    updatedByName: typeof r.updatedByName === 'string' ? r.updatedByName : null,
    createdAt: typeof r.createdAt === 'string' ? r.createdAt : new Date(0).toISOString(),
    updatedAt: typeof r.updatedAt === 'string' ? r.updatedAt : new Date(0).toISOString(),
  }
}

async function getOne(id: string): Promise<SicTemplate | null> {
  const row = await prisma.systemSetting.findUnique({ where: { key: keyOf(id) } })
  return row ? parse(row.key, row.value) : null
}

const write = (t: SicTemplate) => {
  const { id, ...rest } = t
  const value = JSON.stringify(rest)
  return prisma.systemSetting.upsert({ where: { key: keyOf(id) }, create: { key: keyOf(id), value }, update: { value } })
}

export async function listSicTemplates(): Promise<SicTemplate[]> {
  const rows = await prisma.systemSetting.findMany({ where: { key: { startsWith: SIC_TEMPLATE_PREFIX } }, take: 2000 })
  return rows.map(r => parse(r.key, r.value)).filter((t): t is SicTemplate => !!t).sort((a, b) => a.name.localeCompare(b.name))
}

const sameName = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase()

export async function createSicTemplate(input: SicTemplateInput, actor: Actor): Promise<{ template: SicTemplate } | { error: string }> {
  const list = await listSicTemplates()
  if (list.some(t => sameName(t.name, input.name))) return { error: `A template called "${input.name}" already exists — update it instead` }
  const now = new Date().toISOString()
  const template: SicTemplate = {
    ...input, id: randomUUID(), uses: 0, lastUsedAt: null,
    createdByName: actor.name ?? null, updatedByName: actor.name ?? null, createdAt: now, updatedAt: now,
  }
  await write(template)
  return { template }
}

export async function updateSicTemplate(id: string, input: SicTemplateInput, actor: Actor): Promise<{ template: SicTemplate } | { error: string }> {
  const cur = await getOne(id)
  if (!cur) return { error: 'Template not found' }
  const list = await listSicTemplates()
  if (list.some(t => t.id !== id && sameName(t.name, input.name))) return { error: `Another template is already called "${input.name}"` }
  const template: SicTemplate = { ...cur, ...input, updatedByName: actor.name ?? null, updatedAt: new Date().toISOString() }
  await write(template)
  return { template }
}

/** Count one use (applied to a service). Best effort. */
export async function markSicTemplateUsed(id: string): Promise<void> {
  const cur = await getOne(id)
  if (cur) await write({ ...cur, uses: cur.uses + 1, lastUsedAt: new Date().toISOString() })
}

/** Removes only that template's own row (exact primary key). */
export async function deleteSicTemplate(id: string): Promise<boolean> {
  if (!/^[0-9a-f-]{36}$/i.test(id)) return false
  const res = await prisma.systemSetting.deleteMany({ where: { key: keyOf(id) } })
  return res.count > 0
}
