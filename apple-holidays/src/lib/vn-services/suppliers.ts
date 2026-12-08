/**
 * VN Suppliers directory — list / manage, and the daily sync from the desk's
 * SharePoint supplier workbook. Server only.
 *
 * Sync rules:
 *   - every tab is read; the header row is found in the first 15 rows by its
 *     headings (English or Vietnamese: Supplier / Tên, Phone / SĐT, Email…);
 *   - the kind comes from a Type/Category column, else from the tab name
 *     ("Hotels", "Restaurant", "Day Cruise"…); a row with neither is skipped;
 *   - a row is recognised by kind + normalised name (sheetKey);
 *   - a SHEET supplier the workbook no longer has is made inactive, never deleted;
 *     MANUAL suppliers are never touched by a sync;
 *   - when a supplier's phone / email / contact changes, services not yet sent
 *     to them (Planned) pick up the new details. Requested / confirmed ones keep
 *     what was sent.
 */
import type { VnSupplier } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { graphFetch } from '@/lib/graph-client'
import { searchForm } from '@/lib/vn-includes/shared'
import { mergeSupplierNotes, parseSupplierWorkbook, supplierKey, type Cell, type ParsedSupplier, type SheetTab } from './supplier-sheet'
import { isMissingTable } from './server'
import { SYNC_META_KEY, getVnSettings, readJsonSetting, writeJsonSetting } from './settings'
import {
  isServiceKind,
  type ServiceKind, type SupplierSyncMeta, type VnSupplierRow,
} from './shared'

type Row = VnSupplier

export function toSupplier(r: Row): VnSupplierRow {
  return {
    id: r.id,
    kind: isServiceKind(r.kind) ? r.kind : 'TRANSPORT',
    name: r.name,
    contactName: r.contactName,
    phone: r.phone,
    whatsapp: r.whatsapp,
    email: r.email,
    ccEmails: r.ccEmails,
    city: r.city,
    address: r.address,
    notes: r.notes,
    isActive: r.isActive,
    source: r.source === 'SHEET' ? 'SHEET' : 'MANUAL',
    sheetTab: r.sheetTab,
    sheetRow: r.sheetRow,
    updatedAt: r.updatedAt.toISOString(),
  }
}

export const sheetKeyFor = supplierKey

export async function listSuppliers(opts: { kind?: ServiceKind | null; q?: string; includeInactive?: boolean; withStats?: boolean } = {}) {
  const q = opts.q?.trim()
  const rows = await prisma.vnSupplier.findMany({
    where: {
      ...(opts.kind ? { kind: opts.kind } : {}),
      ...(opts.includeInactive ? {} : { isActive: true }),
      ...(q ? { OR: [{ name: { contains: q } }, { city: { contains: q } }, { contactName: { contains: q } }, { email: { contains: q } }, { phone: { contains: q } }] } : {}),
    },
    orderBy: [{ isActive: 'desc' }, { kind: 'asc' }, { name: 'asc' }],
    take: 2000,
  })
  const list = rows.map(toSupplier)
  if (opts.withStats && list.length) {
    try {
      const usage = await prisma.agendaItemService.groupBy({
        by: ['kind', 'providerName', 'status'],
        where: { providerName: { not: null } },
        _count: { _all: true },
        _max: { serviceDate: true },
      })
      const key = (k: string, n: string) => `${k}|${searchForm(n)}`
      const stats = new Map<string, NonNullable<VnSupplierRow['stats']>>()
      for (const u of usage) {
        if (!u.providerName) continue
        const k = key(u.kind, u.providerName)
        const s = stats.get(k) ?? { total: 0, confirmed: 0, declined: 0, lastUsed: null }
        s.total += u._count._all
        if (u.status === 'CONFIRMED') s.confirmed += u._count._all
        const last = u._max.serviceDate?.toISOString().slice(0, 10) ?? null
        if (last && (!s.lastUsed || last > s.lastUsed)) s.lastUsed = last
        stats.set(k, s)
      }
      for (const s of list) s.stats = stats.get(key(s.kind, s.name)) ?? { total: 0, confirmed: 0, declined: 0, lastUsed: null }
    } catch (err) {
      if (!isMissingTable(err)) console.warn('[vn-suppliers] stats failed (non-fatal):', err)
    }
  }
  return list
}

export interface SupplierInput {
  kind: ServiceKind
  name: string
  contactName?: string | null
  phone?: string | null
  whatsapp?: string | null
  email?: string | null
  ccEmails?: string | null
  city?: string | null
  address?: string | null
  notes?: string | null
  isActive?: boolean
}

const clip = (v: unknown, n: number) => {
  const s = v === null || v === undefined ? '' : String(v).replace(/\s+/g, ' ').trim()
  return s ? s.slice(0, n) : null
}

export function cleanSupplierInput(raw: unknown): { ok: true; value: SupplierInput } | { ok: false; error: string } {
  const r = (raw ?? {}) as Record<string, unknown>
  if (!isServiceKind(r.kind)) return { ok: false, error: 'Pick the supplier type' }
  const name = clip(r.name, 191)
  if (!name) return { ok: false, error: 'The supplier name is required' }
  const email = clip(r.email, 191)
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return { ok: false, error: 'The email does not look right' }
  return {
    ok: true,
    value: {
      kind: r.kind, name, email,
      contactName: clip(r.contactName, 191), phone: clip(r.phone, 64), whatsapp: clip(r.whatsapp, 64),
      ccEmails: clip(r.ccEmails, 1000), city: clip(r.city, 120), address: clip(r.address, 1000),
      notes: r.notes ? String(r.notes).trim().slice(0, 4000) || null : null,
      isActive: typeof r.isActive === 'boolean' ? r.isActive : true,
    },
  }
}

// ── Sheet sync ───────────────────────────────────────────────────────────────
// How each tab is read lives in supplier-sheet.ts (pure, testable).

function encodeShareUrl(url: string): string {
  return 'u!' + Buffer.from(url, 'utf8').toString('base64').replace(/=+$/, '').replace(/\//g, '_').replace(/\+/g, '-')
}

/** Every tab of the supplier workbook, as values. Reads only. */
async function readWorkbook(url: string): Promise<{ fileName: string; webUrl: string; tabs: SheetTab[] }> {
  const item = await graphFetch<{ id: string; name: string; webUrl: string; parentReference?: { driveId?: string } }>(
    `/shares/${encodeShareUrl(url)}/driveItem?$select=id,name,webUrl,parentReference`,
  )
  const driveId = item.parentReference?.driveId
  if (!driveId) throw new Error('The link did not open a file — use a share link to the workbook itself')
  const wb = `/drives/${driveId}/items/${item.id}/workbook`
  const sheets = await graphFetch<{ value: { name: string; position: number; visibility?: string }[] }>(`${wb}/worksheets?$select=name,position,visibility`)
  const tabs: SheetTab[] = []
  for (const ws of sheets.value.sort((a, b) => a.position - b.position)) {
    if (ws.visibility && ws.visibility !== 'Visible') continue
    const used = await graphFetch<{ address: string; values: Cell[][] }>(
      `${wb}/worksheets('${encodeURIComponent(ws.name.replace(/'/g, "''"))}')/usedRange(valuesOnly=true)?$select=address,values`,
    )
    tabs.push({
      name: ws.name,
      values: used.values ?? [],
      firstRow: Number(/!\$?[A-Z]+\$?(\d+)/.exec(used.address ?? '')?.[1] ?? 1),
    })
  }
  return { fileName: item.name, webUrl: item.webUrl, tabs }
}

export interface SupplierPreview {
  meta: SupplierSyncMeta
  suppliers: (ParsedSupplier & { change: 'new' | 'updated' | 'same' })[]
  /** Sheet suppliers in the directory that this read would switch off. */
  retire: { id: string; kind: string; name: string }[]
}

let running: Promise<SupplierSyncMeta> | null = null

export function syncSuppliersFromSheet(trigger: 'manual' | 'daily'): Promise<SupplierSyncMeta> {
  if (!running) running = doSync(trigger, false).then(r => r.meta).finally(() => { running = null })
  return running
}

/** What a sync would do, written nowhere. */
export async function previewSuppliersFromSheet(): Promise<SupplierPreview> {
  return doSync('manual', true)
}

const CONTACT_FIELDS = ['contactName', 'phone', 'whatsapp', 'email', 'ccEmails', 'city', 'address'] as const

async function doSync(trigger: 'manual' | 'daily', dryRun: boolean): Promise<SupplierPreview> {
  const settings = await getVnSettings(true)
  const meta: SupplierSyncMeta = {
    at: new Date().toISOString(), ok: false, error: null, fileName: null, webUrl: null,
    tabs: [], added: 0, updated: 0, retired: 0, servicesUpdated: 0, trigger,
  }
  const preview: SupplierPreview = { meta, suppliers: [], retire: [] }
  try {
    if (!settings.supplierSheetUrl) throw new Error('No supplier workbook link is set (VN Suppliers → Settings)')
    const wb = await readWorkbook(settings.supplierSheetUrl)
    meta.fileName = wb.fileName
    meta.webUrl = wb.webUrl
    const parsed = parseSupplierWorkbook(wb.tabs)
    meta.tabs = parsed.tabs

    const existing = await prisma.vnSupplier.findMany({ where: { sheetKey: { in: parsed.suppliers.map(s => s.key) } } })
    const byKey = new Map(existing.map(e => [e.sheetKey!, e]))
    const now = new Date()

    for (const s of parsed.suppliers) {
      const prev = byKey.get(s.key)
      const data = {
        kind: s.kind, name: s.name,
        contactName: s.contactName, phone: s.phone, whatsapp: s.whatsapp, email: s.email,
        ccEmails: s.ccEmails, city: s.city, address: s.address,
        // The desk's own notes stay; only the workbook block is rewritten.
        notes: mergeSupplierNotes(prev?.notes, s.sheetNotes),
        isActive: true, source: 'SHEET', sheetTab: s.sheetTab, sheetRow: s.sheetRow, lastSeenAt: now,
      }
      const contactChanged = !!prev && CONTACT_FIELDS.some(f => (prev[f] ?? null) !== data[f])
      const changed = !!prev && (contactChanged || (prev.notes ?? null) !== data.notes || !prev.isActive || prev.name !== data.name)
      preview.suppliers.push({ ...s, change: !prev ? 'new' : changed ? 'updated' : 'same' })
      if (dryRun) { if (!prev) meta.added++; else if (changed) meta.updated++; continue }

      if (!prev) {
        await prisma.vnSupplier.create({ data: { ...data, sheetKey: s.key, createdByName: 'Supplier sheet' } })
        meta.added++
      } else {
        await prisma.vnSupplier.update({ where: { id: prev.id }, data: { ...data, ...(changed ? { updatedByName: 'Supplier sheet' } : {}) } })
        if (changed) meta.updated++
        if (contactChanged) meta.servicesUpdated += await pushContactToPlanned(s.kind, data.name, data)
      }
    }

    // An empty read (renamed columns, blank tabs) must never switch everyone off.
    const seen = parsed.suppliers.map(s => s.key)
    if (seen.length) {
      const where = { source: 'SHEET', isActive: true, sheetKey: { notIn: seen } }
      if (dryRun) {
        preview.retire = await prisma.vnSupplier.findMany({ where, select: { id: true, kind: true, name: true }, take: 500 })
        meta.retired = preview.retire.length
      } else {
        const gone = await prisma.vnSupplier.updateMany({ where, data: { isActive: false, updatedByName: 'Supplier sheet (no longer listed)' } })
        meta.retired = gone.count
      }
    }
    meta.ok = true
  } catch (err) {
    meta.error = err instanceof Error ? err.message : String(err)
    console.error(`[vn-suppliers] ${dryRun ? 'preview' : 'sync'} failed:`, meta.error)
  }
  if (!dryRun) await writeJsonSetting(SYNC_META_KEY, meta).catch(() => undefined)
  return preview
}

/** New phone / email / contact → onto services of that supplier not yet sent. */
async function pushContactToPlanned(kind: ServiceKind, name: string, d: { contactName: string | null; phone: string | null; whatsapp: string | null; email: string | null }) {
  try {
    const res = await prisma.agendaItemService.updateMany({
      where: { kind, providerName: name, status: 'PLANNED' },
      data: {
        ...(d.contactName ? { contactName: d.contactName } : {}),
        ...(d.whatsapp || d.phone ? { contactPhone: d.whatsapp || d.phone } : {}),
        ...(d.email ? { contactEmail: d.email } : {}),
        updatedByName: 'Supplier sheet',
      },
    })
    return res.count
  } catch (err) {
    if (!isMissingTable(err)) console.warn('[vn-suppliers] contact push failed (non-fatal):', err)
    return 0
  }
}

export async function getSyncMeta(): Promise<SupplierSyncMeta | null> {
  return readJsonSetting<SupplierSyncMeta>(SYNC_META_KEY)
}

/** Daily: run once per day from the set Vietnam hour, if switched on. */
export async function maybeDailySync(): Promise<SupplierSyncMeta | null> {
  const s = await getVnSettings(true)
  if (!s.sheetSyncDaily || !s.supplierSheetUrl) return null
  const vnHour = Number(new Date().toLocaleString('en-GB', { timeZone: 'Asia/Ho_Chi_Minh', hour: '2-digit', hour12: false }))
  if (vnHour < s.sheetSyncHour) return null
  const last = await getSyncMeta()
  const today = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Ho_Chi_Minh' })
  const lastDay = last ? new Date(last.at).toLocaleDateString('en-CA', { timeZone: 'Asia/Ho_Chi_Minh' }) : null
  if (lastDay === today && (last?.ok || last?.trigger === 'daily')) return null
  return syncSuppliersFromSheet('daily')
}
