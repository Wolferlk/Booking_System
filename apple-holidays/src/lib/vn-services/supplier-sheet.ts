/**
 * Reading the desk's supplier workbook ("suppliers list VN complete.xlsx") into
 * suppliers. Pure: no database, no Graph. suppliers.ts feeds it the tabs and
 * writes the result, and the Preview shows it without writing.
 *
 * The workbook is a desk sheet, not a form, so every tab is laid out a little
 * differently (seen 8 Dec 2026):
 *
 *   restaurant          Location | Service Type | Vendors | Company registration
 *                       details | Contact | Mail | Bank account. Holds EVERY kind
 *                       (Res, Sictour, Day Cruise, Transfer, Ticket…), not only
 *                       restaurants. Location is a merged cell per city.
 *   transport & SIC     (no heading: city) | Service Type | Company registration
 *                       details (= the short name: GAT, COZY…) | Add | Zalo Contact
 *                       | company names (= the legal name) | email address
 *   ticket suppliers…   City | Category | Product | (supplier) | Records — one row
 *                       per PRODUCT; the supplier column also holds booking
 *                       methods ("on spot", "email") that are not suppliers.
 *   Day Cruise / hotel  rate lines ("01/4 - 15/8: 27 USD/pax") under a supplier.
 *
 * So, per tab:
 *   - the header row is the row in the first 15 with the most known headings;
 *   - the name is the Vendor/Supplier column, else the first "company…" column
 *     (and a second company column is the legal name);
 *   - a "Contact" column is a phone column when it holds numbers;
 *   - a column without a heading whose values are Vietnamese cities is the city;
 *   - merged city cells are filled down;
 *   - the kind comes from the row's Service Type, else the name, else the tab;
 *   - rate lines are not suppliers: they go onto the supplier above as notes;
 *   - a product tab lists each supplier once, with its products in the notes.
 *
 * The same supplier on several tabs (or cities) becomes ONE supplier per kind:
 * the first value of each field wins and the cities are joined.
 */
import { searchForm } from '@/lib/vn-includes/shared'
import type { ServiceKind } from './shared'

export type Cell = string | number | boolean | null

export interface SheetTab {
  name: string
  values: Cell[][]
  /** Sheet row number of values[0] (usedRange may not start at row 1). */
  firstRow: number
}

export interface ParsedSupplier {
  key: string
  kind: ServiceKind
  name: string
  contactName: string | null
  phone: string | null
  whatsapp: string | null
  email: string | null
  ccEmails: string | null
  city: string | null
  address: string | null
  /** Sheet facts (legal name, bank, products, rates, remarks), one per line. */
  sheetNotes: string[]
  sheetTab: string
  sheetRow: number
}

export interface TabReport {
  tab: string
  kind: ServiceKind | null
  /** Suppliers this tab gave (after merging duplicates within the tab). */
  rows: number
  columns: Record<string, string>
  skipped?: string
  mode?: 'suppliers' | 'products'
  /** Rows that are not suppliers, with why (first few per reason). */
  ignored?: { row: number; value: string; why: string }[]
  ignoredCount?: number
}

export interface ParsedWorkbook {
  suppliers: ParsedSupplier[]
  tabs: TabReport[]
}

// ── Text helpers ─────────────────────────────────────────────────────────────

const str = (v: Cell | undefined) => (v === null || v === undefined ? '' : String(v)).replace(/\s+/g, ' ').trim()

/** Accent-free, lower-case, punctuation → spaces. */
const norm = (v: Cell | undefined) => str(v).normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/đ/gi, 'd')
  .toLowerCase().replace(/[^a-z0-9/&@+ -]+/g, ' ').replace(/\s+/g, ' ').trim()

export const supplierKey = (kind: ServiceKind, name: string) => `${kind}|${searchForm(name)}`.slice(0, 191)

/**
 * The service kind a desk label means: "Res", "Sictour", "SIC TOUR", "Transfer +
 * SIC", "Limo ticket Hanoi - Sapa", "Water puppet show", "Day Cruise", "Boat"…
 * Order matters: a limo/bus TICKET is transport, a boat transfer is a cruise.
 */
export function supplierKindFromText(text: string | null | undefined): ServiceKind | null {
  const t = norm(text ?? '')
  if (!t) return null
  if (/\bres\b|restaur|nha hang|dining|\bmeals?\b|\bf ?& ?b\b|\bfood\b|\blunch\b|\bdinner\b(?! cruise)/.test(t)) return 'RESTAURANT'
  if (/hotel|resort|khach san|homestay|villa|accommodation/.test(t)) return 'HOTEL'
  if (/cruise|du thuyen|\bjunk\b|\bboats?\b|\btau\b/.test(t)) return 'DAY_CRUISE'
  if (/transfer|transport|\blimo|\bbus\b|\bcars?\b|vehicle|\bjeep\b|\bsic|\btours?\b|\bxe\b|van chuyen|driver/.test(t)) return 'TRANSPORT'
  if (/ticket|entrance|attraction|\bshows?\b|puppet|sightseeing|portal|admission|\bparks?\b|vinwonder|museum|cable car|\bve\b/.test(t)) return 'TICKET'
  return null
}

// ── Headings ─────────────────────────────────────────────────────────────────

type Field =
  | 'vendor' | 'legal' | 'name' | 'product' | 'kind' | 'contact' | 'contactName' | 'phone' | 'whatsapp'
  | 'email' | 'ccEmails' | 'city' | 'address' | 'bank' | 'notes'

/** Matched on the accent-free, lower-case heading. First match wins. */
const HEADINGS: [Field, RegExp][] = [
  ['ccEmails',    /^(cc|cc e-?mails?|cc mails?)$/],
  ['email',       /^(e-?mails?( address(es)?)?|mails?|booking e-?mail|reservation e-?mail)$/],
  ['whatsapp',    /^whats ?app( no| number)?$/],
  ['phone',       /^(phone( no| number)?|mobile|tel(ephone)?|contact (no|number|phone)|hotline|so dien thoai|sdt|dien thoai|zalo( contact| no| number)?|zalo ?\/ ?phone|phone ?\/ ?zalo)$/],
  ['contactName', /^(contact (person|name)|person in charge|pic|nguoi lien he|sales( person)?)$/],
  ['contact',     /^(contacts?|lien he)$/],
  ['vendor',      /^(vendors?( names?)?|suppliers?( names?)?|providers?|operators?|nha cung cap|ten (nha cung cap|ncc)|ncc|hotels?( names?)?|restaurants?( names?)?|cruises?( names?)?|brand)$/],
  ['legal',       /^(company( registration)?( details| names?)?|registration( details)?|legal( name)?|ten cong ty|cong ty)$/],
  ['name',        /^(names?|ten)$/],
  ['product',     /^(products?|product \(?source label\)?|product source label|items?|activity|attraction)$/],
  ['kind',        /^(service types?|types?|categor(y|ies)|kind|loai( dich vu)?|dich vu)$/],
  ['city',        /^(city|cities|location|area|destination|province|tinh|thanh pho|khu vuc|dia diem)$/],
  ['address',     /^(add|addr|address|dia chi)$/],
  ['bank',        /^(bank( account| details| info)?|stk|so tai khoan|account no)$/],
  ['notes',       /^(notes?|remarks?|ghi chu|comments?)$/],
]

function headingField(cell: Cell): Field | null {
  const h = norm(cell).replace(/[:.]$/, '')
  if (!h) return null
  for (const [f, re] of HEADINGS) if (re.test(h)) return f
  return null
}

const CITY_RE = /^(ha ?noi|hn|da ?nang|dn|sai ?gon|sg|ho chi minh( city)?|hcmc?|phu ?quoc|pq|nha ?trang|sa ?pa|hoi ?an|ninh ?binh|ha ?long|hue|da ?lat|mui ?ne|phan thiet|can tho|quy nhon|ha giang|mai chau|cat ba|mekong|con dao)$/

/** Rate / date lines that sit in a name column under the real supplier. */
const RATE_RE = /\b(usd|vnd|vnđ|per pax|\/ ?pax|\/ ?person|\/ ?room|\/ ?night)\b|\$|\d+ ?k\b|^\d{1,2} ?\/ ?\d{1,2}\b|^\d{1,2} ?- ?\d{1,2} ?\/|:\s*\d/i

/** Values in a supplier column that are a booking method, not a supplier. */
const METHOD_RE = /^(on ?spot|(by |on |via )?e-?mail\b.*|online\b.*|no tickets?|n\/?a|na|none|-+|tbc|tba|tour guide\b.*|gt|zalo|walk ?in|at (the )?(gate|counter|venue)|direct)$/

const PHONE_LIKE = /^[+']?[\d(][\d\s().\-\\/']{6,}$/

function cleanPhone(v: string): string | null {
  const s = v.replace(/^'+/, '').replace(/[\\]+$/g, '').replace(/\s*-\s*$/, '').trim()
  return /\d{6,}/.test(s.replace(/[\s().\-/']/g, '')) ? s.slice(0, 64) : null
}

function emailsIn(v: string): string[] {
  return (v.match(/[^\s@,;/<>()]+@[^\s@,;/<>()]+\.[a-z]{2,}/gi) ?? []).map(e => e.toLowerCase())
}

// ── Header ───────────────────────────────────────────────────────────────────

interface Header { row: number; cols: Partial<Record<Field, number[]>>; labels: Record<number, string> }

function findHeader(values: Cell[][]): Header | null {
  let best: Header | null = null
  let bestScore = 0
  for (let r = 0; r < Math.min(15, values.length); r++) {
    const cols: Partial<Record<Field, number[]>> = {}
    const labels: Record<number, string> = {}
    let score = 0
    ;(values[r] ?? []).forEach((cell, c) => {
      const f = headingField(cell)
      if (!f) return
      ;(cols[f] ??= []).push(c)
      labels[c] = str(cell)
      score++
    })
    const hasName = cols.vendor || cols.legal || cols.name || cols.product
    if (hasName && score >= 2 && score > bestScore) { best = { row: r, cols, labels }; bestScore = score }
  }
  return best
}

/** Most non-empty values in this column (below the header) look like phone numbers. */
function mostlyPhones(values: Cell[][], from: number, c: number): boolean {
  let n = 0, phones = 0
  for (let r = from; r < values.length; r++) {
    const v = str(values[r]?.[c])
    if (!v) continue
    n++
    if (PHONE_LIKE.test(v)) phones++
  }
  return n > 0 && phones / n >= 0.6
}

/** Column without a heading whose values are mostly Vietnamese cities. */
function headerlessCityColumn(values: Cell[][], h: Header): number | null {
  const width = Math.max(...values.slice(h.row, h.row + 60).map(r => r?.length ?? 0), 0)
  for (let c = 0; c < width; c++) {
    if (h.labels[c] !== undefined || str(values[h.row]?.[c])) continue
    let n = 0, cities = 0
    for (let r = h.row + 1; r < values.length; r++) {
      const v = norm(values[r]?.[c])
      if (!v) continue
      n++
      if (CITY_RE.test(v)) cities++
    }
    if (n >= 2 && cities / n >= 0.6) return c
  }
  return null
}

/** Product tab without a supplier heading: the first unlabeled text column after the product. */
function headerlessSupplierColumn(values: Cell[][], h: Header, productCol: number): number | null {
  const width = Math.max(...values.slice(h.row, h.row + 60).map(r => r?.length ?? 0), 0)
  for (let c = productCol + 1; c < width; c++) {
    if (h.labels[c] !== undefined) continue
    let n = 0
    for (let r = h.row + 1; r < Math.min(values.length, h.row + 80); r++) if (str(values[r]?.[c])) n++
    if (n >= 2) return c
  }
  return null
}

// ── Parse ────────────────────────────────────────────────────────────────────

export function parseSupplierWorkbook(tabs: SheetTab[]): ParsedWorkbook {
  const byKey = new Map<string, ParsedSupplier>()
  const order: string[] = []
  const reports: TabReport[] = []

  const merge = (s: ParsedSupplier) => {
    const prev = byKey.get(s.key)
    if (!prev) { byKey.set(s.key, s); order.push(s.key); return }
    for (const f of ['contactName', 'phone', 'whatsapp', 'email', 'ccEmails', 'address'] as const) {
      if (!prev[f] && s[f]) prev[f] = s[f]
    }
    if (s.city) {
      const cities = new Set((prev.city ?? '').split(', ').filter(Boolean))
      for (const c of s.city.split(', ')) cities.add(c)
      prev.city = Array.from(cities).join(', ').slice(0, 120)
    }
    for (const n of s.sheetNotes) if (!prev.sheetNotes.includes(n)) prev.sheetNotes.push(n)
  }

  for (const tab of tabs) {
    const values = tab.values ?? []
    const tabKind = supplierKindFromText(tab.name)
    const h = findHeader(values)
    if (!h) {
      reports.push({ tab: tab.name, kind: tabKind, rows: 0, columns: {}, skipped: 'No header row with a supplier / vendor / company / product column' })
      continue
    }

    const first = (f: Field) => h.cols[f]?.[0] ?? null
    const productCol = first('product')
    const mode: 'suppliers' | 'products' = productCol !== null ? 'products' : 'suppliers'

    // Name: Vendor/Supplier column, else the first company column (then a second
    // company column is the legal name), else a plain "Name" column.
    let nameCol = first('vendor')
    let legalCol: number | null = null
    const legalCols = h.cols.legal ?? []
    if (nameCol !== null) legalCol = legalCols[0] ?? null
    else if (legalCols.length) { nameCol = legalCols[0]; legalCol = legalCols[1] ?? null }
    else nameCol = first('name')
    if (mode === 'products' && nameCol === null) nameCol = headerlessSupplierColumn(values, h, productCol!)
    if (nameCol === null) {
      reports.push({ tab: tab.name, kind: tabKind, rows: 0, columns: {}, mode, skipped: 'Found the products but no supplier column next to them' })
      continue
    }

    // "Contact" holding numbers is the phone column.
    let phoneCol = first('phone')
    let contactNameCol = first('contactName')
    const contactCol = first('contact')
    if (contactCol !== null) {
      if (mostlyPhones(values, h.row + 1, contactCol)) phoneCol ??= contactCol
      else contactNameCol ??= contactCol
    }
    const cityCol = first('city') ?? headerlessCityColumn(values, h)

    const cols: Partial<Record<string, number | null>> = {
      name: nameCol, legal: legalCol, product: productCol, kind: first('kind'), contactName: contactNameCol,
      phone: phoneCol, whatsapp: first('whatsapp'), email: first('email'), ccEmails: first('ccEmails'),
      city: cityCol, address: first('address'), bank: first('bank'), notes: first('notes'),
    }
    const columns: Record<string, string> = {}
    for (const [f, c] of Object.entries(cols)) {
      if (c !== null && c !== undefined) columns[f] = h.labels[c] ?? (f === 'city' || f === 'name' ? '(no heading)' : '')
    }

    const ignored: { row: number; value: string; why: string }[] = []
    let ignoredCount = 0
    const ignore = (row: number, value: string, why: string) => {
      ignoredCount++
      if (ignored.filter(i => i.why === why).length < 8) ignored.push({ row, value: value.slice(0, 120), why })
    }

    const tabKeys = new Set<string>()
    let city: string | null = null
    let lastInTab: ParsedSupplier | null = null
    const get = (row: Cell[], f: string) => {
      const c = cols[f]
      return c === null || c === undefined ? '' : str(row[c])
    }

    for (let r = h.row + 1; r < values.length; r++) {
      const row = values[r] ?? []
      const sheetRow = tab.firstRow + r
      // Merged city cells: only the first row carries the name.
      const cityHere = get(row, 'city')
      if (cityHere) city = cityHere

      const rawName = get(row, 'name')
      if (!rawName) continue
      const n = norm(rawName)
      // A product tab's supplier column also says how to buy ("on spot", "email").
      if (mode === 'products' && METHOD_RE.test(n)) { ignore(sheetRow, rawName, 'booking method, not a supplier'); continue }
      // A repeated header row. (A place-like name is kept: "Mekong" is a boat supplier.)
      if (headingField(rawName)) { ignore(sheetRow, rawName, 'a repeated heading, not a supplier'); continue }

      // Rate lines under a supplier (Day Cruise, hotel prices).
      if (RATE_RE.test(rawName)) {
        if (lastInTab) {
          const line = `Rate: ${rawName}`
          if (!lastInTab.sheetNotes.includes(line)) lastInTab.sheetNotes.push(line)
          ignore(sheetRow, rawName, `rate line, added to ${lastInTab.name}`)
        } else ignore(sheetRow, rawName, 'rate line with no supplier above it')
        continue
      }

      const kindText = get(row, 'kind')
      const kind = mode === 'products'
        ? (tabKind ?? 'TICKET')
        : (supplierKindFromText(kindText) ?? (kindText ? null : supplierKindFromText(rawName)) ?? tabKind)
      if (!kind) { ignore(sheetRow, rawName, `no service type${kindText ? ` ("${kindText}" is not one of Transport / Restaurant / Hotel / Day Cruise / Ticket)` : ''}`); continue }

      const name = rawName.slice(0, 191)
      const key = supplierKey(kind, name)
      const emails = emailsIn(get(row, 'email'))
      const extraEmails = emailsIn(get(row, 'ccEmails'))
      const notes: string[] = []
      const legal = get(row, 'legal')
      if (legal && norm(legal) !== n) notes.push(`Company: ${legal}`)
      if (kindText && mode === 'suppliers') notes.push(`Service: ${kindText}`)
      const product = get(row, 'product')
      if (product) notes.push(`Product: ${product}${kindText ? ` (${kindText})` : ''}`)
      const bank = get(row, 'bank')
      if (bank) notes.push(`Bank: ${bank}`)
      const remark = get(row, 'notes')
      if (remark) notes.push(remark)
      const mailText = get(row, 'email')
      if (mailText && !emails.length) notes.push(`Mail column: ${mailText}`)

      const s: ParsedSupplier = {
        key, kind, name,
        contactName: get(row, 'contactName').slice(0, 191) || null,
        phone: cleanPhone(get(row, 'phone')),
        whatsapp: cleanPhone(get(row, 'whatsapp')),
        email: emails[0] ?? null,
        ccEmails: [...emails.slice(1), ...extraEmails].join(', ').slice(0, 1000) || null,
        city: (cityHere || (cols.city !== null && cols.city !== undefined ? city : null))?.slice(0, 120) ?? null,
        address: get(row, 'address').slice(0, 1000) || null,
        sheetNotes: notes,
        sheetTab: tab.name.slice(0, 120),
        sheetRow,
      }
      tabKeys.add(key)
      merge(s)
      lastInTab = byKey.get(key)!
    }

    reports.push({
      tab: tab.name, kind: tabKind, rows: tabKeys.size, columns, mode,
      ...(ignoredCount ? { ignored, ignoredCount } : {}),
      ...(tabKeys.size === 0 ? { skipped: 'Header found, but no supplier rows under it' } : {}),
    })
  }

  return { suppliers: order.map(k => byKey.get(k)!), tabs: reports }
}

// ── Notes kept by the desk vs written by the sheet ──────────────────────────

export const SHEET_NOTES_MARK = '── From the supplier workbook ──'

/** The desk's own notes stay; the sheet block below the mark is replaced on every sync. */
export function mergeSupplierNotes(prev: string | null | undefined, sheetLines: string[]): string | null {
  const own = (prev ?? '').split(SHEET_NOTES_MARK)[0].trim()
  const block = sheetLines.length ? `${SHEET_NOTES_MARK}\n${sheetLines.join('\n')}` : ''
  return [own, block].filter(Boolean).join('\n\n').slice(0, 4000) || null
}
