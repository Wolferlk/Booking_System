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
import { isMissingTable } from './server'
import { SYNC_META_KEY, getVnSettings, readJsonSetting, writeJsonSetting } from './settings'
import {
  isServiceKind, kindFromText,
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

export const sheetKeyFor = (kind: ServiceKind, name: string) => `${kind}|${searchForm(name)}`.slice(0, 191)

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

type Cell = string | number | boolean | null

function encodeShareUrl(url: string): string {
  return 'u!' + Buffer.from(url, 'utf8').toString('base64').replace(/=+$/, '').replace(/\//g, '_').replace(/\+/g, '-')
}

/** Heading synonyms → field. Matched on the accent-free, lower-case heading. */
const HEADINGS: Record<string, RegExp> = {
  name:        /^(supplier( name)?|vendor( name)?|name|company( name)?|nha cung cap|ten( nha cung cap| ncc)?|ncc|hotel( name)?|restaurant( name)?|cruise( name)?|operator)$/,
  kind:        /^(type|category|service( type)?|kind|loai( dich vu)?|dich vu)$/,
  contactName: /^(contact( person| name)?|person in charge|pic|nguoi lien he|lien he|sales( person)?)$/,
  phone:       /^(phone( no| number)?|mobile|tel(ephone)?|contact (no|number)|hotline|so dien thoai|sdt|dien thoai)$/,
  whatsapp:    /^(whatsapp|zalo|whatsapp ?\/ ?zalo|zalo ?\/ ?whatsapp)$/,
  email:       /^(e-?mail( address)?|mail|booking email|reservation email)$/,
  ccEmails:    /^(cc|cc e-?mails?|cc mail)$/,
  city:        /^(city|location|area|destination|province|tinh|thanh pho|khu vuc|dia diem)$/,
  address:     /^(address|dia chi)$/,
  notes:       /^(notes?|remarks?|ghi chu|comment)$/,
}

const norm = (v: Cell) => String(v ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/đ/gi, 'd')
  .toLowerCase().replace(/[^a-z0-9/&@ -]+/g, ' ').replace(/\s+/g, ' ').trim()

function findHeader(values: Cell[][]): { row: number; map: Record<string, number> } | null {
  for (let r = 0; r < Math.min(15, values.length); r++) {
    const map: Record<string, number> = {}
    values[r].forEach((cell, c) => {
      const h = norm(cell)
      if (!h) return
      for (const [field, re] of Object.entries(HEADINGS)) {
        if (map[field] === undefined && re.test(h)) { map[field] = c; break }
      }
    })
    if (map.name !== undefined && Object.keys(map).length >= 2) return { row: r, map }
  }
  return null
}

let running: Promise<SupplierSyncMeta> | null = null

export function syncSuppliersFromSheet(trigger: 'manual' | 'daily'): Promise<SupplierSyncMeta> {
  if (!running) running = doSync(trigger).finally(() => { running = null })
  return running
}

async function doSync(trigger: 'manual' | 'daily'): Promise<SupplierSyncMeta> {
  const settings = await getVnSettings(true)
  const meta: SupplierSyncMeta = {
    at: new Date().toISOString(), ok: false, error: null, fileName: null, webUrl: null,
    tabs: [], added: 0, updated: 0, retired: 0, servicesUpdated: 0, trigger,
  }
  try {
    if (!settings.supplierSheetUrl) throw new Error('No supplier workbook link is set (VN Suppliers → Settings)')
    const item = await graphFetch<{ id: string; name: string; webUrl: string; parentReference?: { driveId?: string } }>(
      `/shares/${encodeShareUrl(settings.supplierSheetUrl)}/driveItem?$select=id,name,webUrl,parentReference`,
    )
    const driveId = item.parentReference?.driveId
    if (!driveId) throw new Error('The link did not open a file — use a share link to the workbook itself')
    meta.fileName = item.name
    meta.webUrl = item.webUrl
    const wb = `/drives/${driveId}/items/${item.id}/workbook`
    const sheets = await graphFetch<{ value: { name: string; position: number }[] }>(`${wb}/worksheets?$select=name,position`)

    const seen = new Set<string>()
    const now = new Date()
    for (const ws of sheets.value.sort((a, b) => a.position - b.position)) {
      const used = await graphFetch<{ address: string; values: Cell[][] }>(
        `${wb}/worksheets('${encodeURIComponent(ws.name.replace(/'/g, "''"))}')/usedRange(valuesOnly=true)?$select=address,values`,
      )
      const values = used.values ?? []
      const firstRow = Number(/!\$?[A-Z]+\$?(\d+)/.exec(used.address ?? '')?.[1] ?? 1)
      const header = findHeader(values)
      const tabKind = kindFromText(ws.name)
      if (!header) { meta.tabs.push({ tab: ws.name, kind: tabKind, rows: 0, columns: {}, skipped: 'No header row with a supplier name column' }); continue }
      const columns = Object.fromEntries(Object.entries(header.map).map(([f, c]) => [f, String(values[header.row][c] ?? '')]))
      let rows = 0
      for (let r = header.row + 1; r < values.length; r++) {
        const row = values[r]
        const get = (f: string) => (header.map[f] === undefined ? null : String(row[header.map[f]] ?? '').trim() || null)
        const name = get('name')
        if (!name) continue
        const kind = kindFromText(get('kind')) ?? tabKind
        if (!kind) continue
        const key = sheetKeyFor(kind, name)
        if (seen.has(key)) continue
        seen.add(key)
        rows++
        const data = {
          kind, name: name.slice(0, 191),
          contactName: get('contactName')?.slice(0, 191) ?? null,
          phone: get('phone')?.slice(0, 64) ?? null,
          whatsapp: get('whatsapp')?.slice(0, 64) ?? null,
          email: (get('email')?.split(/[,;\s]+/).find(e => e.includes('@')) ?? null)?.slice(0, 191) ?? null,
          ccEmails: get('ccEmails')?.slice(0, 1000) ?? null,
          city: get('city')?.slice(0, 120) ?? null,
          address: get('address')?.slice(0, 1000) ?? null,
          notes: get('notes')?.slice(0, 4000) ?? null,
          isActive: true, source: 'SHEET', sheetTab: ws.name.slice(0, 120), sheetRow: firstRow + r, lastSeenAt: now,
        }
        const prev = await prisma.vnSupplier.findUnique({ where: { sheetKey: key } })
        if (!prev) {
          await prisma.vnSupplier.create({ data: { ...data, sheetKey: key, createdByName: 'Supplier sheet' } })
          meta.added++
        } else {
          const changed = (['contactName', 'phone', 'whatsapp', 'email', 'ccEmails', 'city', 'address', 'notes'] as const)
            .some(f => (prev[f] ?? null) !== data[f]) || !prev.isActive || prev.name !== data.name
          await prisma.vnSupplier.update({ where: { id: prev.id }, data: { ...data, ...(changed ? { updatedByName: 'Supplier sheet' } : {}) } })
          if (changed) {
            meta.updated++
            meta.servicesUpdated += await pushContactToPlanned(kind, data.name, data)
          }
        }
      }
      meta.tabs.push({ tab: ws.name, kind: tabKind, rows, columns })
    }

    // An empty read (renamed columns, blank tab) must never switch everyone off.
    if (seen.size) {
      const gone = await prisma.vnSupplier.updateMany({
        where: { source: 'SHEET', isActive: true, sheetKey: { notIn: Array.from(seen) } },
        data: { isActive: false, updatedByName: 'Supplier sheet (no longer listed)' },
      })
      meta.retired = gone.count
    }
    meta.ok = true
  } catch (err) {
    meta.error = err instanceof Error ? err.message : String(err)
    console.error('[vn-suppliers] sync failed:', meta.error)
  }
  await writeJsonSetting(SYNC_META_KEY, meta).catch(() => undefined)
  return meta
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
