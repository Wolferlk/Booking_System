/**
 * Global WhatsApp inbox — conversation list. Groups every stored message by
 * phone number (independent of whichever bookingRef it happened to be filed
 * under at receipt time) and resolves the current best-match booking live,
 * so numbers that arrived before their booking existed still show up linked.
 */
import { NextRequest } from 'next/server'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import { buildApiError, buildApiSuccess } from '@/lib/utils'
import { prisma } from '@/lib/prisma'
import { WHATSAPP_STAFF_ROLES, bookingRefsByLooseNumber, whatsappInboxCountry } from '@/lib/whatsapp'
import { syncInboundRecent, syncDeliveryReceiptsRecent, businessNumbersForInbound, dropDuplicateInbound } from '@/lib/whatsapp-shared-inbox-sync'
import { businessKeyForId, type BusinessNumberKey } from '@/lib/whatsapp-business-numbers'
import {
  FIELD_RANK, digitsOf, findBookingsForSearch, looksLikePhone, messageExcerpt, phoneKey,
  type SearchMatch,
} from '@/lib/whatsapp-inbox-search'
import { parseAutoTag } from '@/lib/whatsapp-auto-tags'
import { normalizeUploadUrl } from '@/lib/upload-path'
import type { UserRole } from '@prisma/client'

export const dynamic = 'force-dynamic'

/** Other files named on a chat row; the open chat lists the rest. */
const ROW_OTHER_BOOKINGS = 3

const MEDIA_LABEL: Record<string, string> = {
  image:    '📷 Photo',
  document: '📄 Document',
  audio:    '🎤 Voice message',
  video:    '🎥 Video',
  sticker:  '🩶 Sticker',
}

/**
 * Driver numbers from the drivers table, keyed by their last 9 digits so a
 * number stored locally ("0771234567") still meets its international form
 * ("94771234567"). Small table, but the inbox polls every few seconds — so
 * it is read at most once every five minutes.
 */
const DRIVER_DIR_TTL_MS = 5 * 60_000
interface PartnerEntry { name: string; photoUrl: string | null }
interface PartnerDir { drivers: Map<string, PartnerEntry>; vendors: Map<string, PartnerEntry> }
let driverDir: { at: number; dir: PartnerDir } | null = null

/** Drivers (with their photo) and vehicle vendors, keyed by the last 9 digits. */
async function driverDirectory(): Promise<PartnerDir> {
  if (driverDir && Date.now() - driverDir.at < DRIVER_DIR_TTL_MS) return driverDir.dir
  const dir: PartnerDir = { drivers: new Map(), vendors: new Map() }
  const tail = (raw: string | null | undefined) => {
    const digits = (raw ?? '').replace(/\D/g, '')
    return digits.length >= 9 ? digits.slice(-9) : null
  }
  try {
    const [drivers, vendors] = await Promise.all([
      prisma.driver.findMany({ select: { name: true, phone: true, photoUrl: true, isActive: true }, orderBy: { isActive: 'desc' } }),
      prisma.vehicleVendor.findMany({ select: { name: true, phone: true, whatsappPhone: true }, orderBy: { isActive: 'desc' } }),
    ])
    for (const d of drivers) {
      const t = tail(d.phone)
      if (t && !dir.drivers.has(t)) dir.drivers.set(t, { name: d.name, photoUrl: normalizeUploadUrl(d.photoUrl) })
    }
    for (const v of vendors) {
      for (const raw of [v.whatsappPhone, v.phone]) {
        const t = tail(raw)
        if (t && !dir.vendors.has(t)) dir.vendors.set(t, { name: v.name, photoUrl: null })
      }
    }
  } catch {
    // Tags alone still identify drivers; keep whatever we had.
    if (driverDir) return driverDir.dir
  }
  driverDir = { at: Date.now(), dir }
  return dir
}

export async function GET(req: NextRequest) {
  const session = await getServerSession(authOptions)
  if (!session) return buildApiError('Unauthorized', 401)
  if (!(WHATSAPP_STAFF_ROLES as readonly string[]).includes(session.user.role as UserRole)) {
    return buildApiError('Forbidden', 403)
  }

  const rawSearch = req.nextUrl.searchParams.get('search')?.trim() ?? ''
  const search = rawSearch.toLowerCase()
  // A country-confined desk (Vietnam ground) sees only chats linked to one of
  // its own bookings — never another country's guests or unlinked numbers.
  const scopeCountry = whatsappInboxCountry(session.user.role)

  // Import any replies n8n's webhook stored for numbers we know, so incoming
  // messages surface in this list without anyone opening the thread first.
  await Promise.all([syncInboundRecent(), syncDeliveryReceiptsRecent()])

  // Bounded scan, newest first — this is a support inbox, not a bulk-messaging
  // log, so a few thousand recent rows comfortably covers "every conversation".
  // A reply stored twice by overlapping syncs must not count as two unread.
  const rows = dropDuplicateInbound(await prisma.whatsAppMessage.findMany({
    orderBy: { createdAt: 'desc' },
    take: 5000,
    select: {
      phone: true, bookingRef: true, direction: true, body: true, mediaType: true,
      senderName: true, read: true, status: true, createdAt: true, waMessageId: true, mediaUrl: true,
    },
  }))
  const partners = await driverDirectory()

  // Which business number each reply came in on (OPS's own sends are always
  // Aahaas Operations). Lets the desk filter the inbox per number.
  const { byWamid, byPhone: numberByPhone } = await businessNumbersForInbound(
    rows.filter(r => r.direction === 'inbound' && r.waMessageId).map(r => r.waMessageId as string),
    Array.from(new Set(rows.filter(r => r.direction === 'inbound').map(r => r.phone))),
  )
  const numberOfRow = (row: { direction: string; phone: string; waMessageId: string | null }): BusinessNumberKey => {
    if (row.direction !== 'inbound') return 'ops'
    const id = (row.waMessageId ? byWamid.get(row.waMessageId) : null) ?? numberByPhone.get(row.phone) ?? null
    return businessKeyForId(id)
  }

  type Row = (typeof rows)[number]
  const byPhone = new Map<string, {
    last: Row; unread: number; displayName: string | null; ref: string | null
    refs: Set<string>; bodyHit: string | null; numbers: BusinessNumberKey[]
    driverName: string | null; isDriver: boolean; driverPhoto: string | null; vendorName: string | null; autoCount: number; fileCount: number; autoTags: string[]
  }>()
  // Message text is only searched for 3+ characters — "VN" would hit half the inbox.
  const bodyNeedle = search.length >= 3 && !looksLikePhone(rawSearch) ? search : ''

  for (const row of rows) {
    let entry = byPhone.get(row.phone)
    if (!entry) {
      entry = {
        last: row, unread: 0, displayName: null, ref: null, refs: new Set(), bodyHit: null, numbers: [],
        driverName: null, isDriver: false, driverPhoto: null, vendorName: null, autoCount: 0, fileCount: 0, autoTags: [],
      }
      byPhone.set(row.phone, entry)
    }
    // Automatic sends (driver briefs, docs, daily briefings …) and attachments.
    const auto = parseAutoTag(row.senderName, row.direction)
    if (auto) {
      entry.autoCount += 1
      if (!entry.autoTags.includes(auto.tag)) entry.autoTags.push(auto.tag) // newest first
      if (auto.driver) {
        entry.isDriver = true
        if (!entry.driverName && auto.name) entry.driverName = auto.name
      }
    }
    if (row.mediaUrl) entry.fileCount += 1
    if (row.bookingRef) entry.refs.add(row.bookingRef)
    const number = numberOfRow(row)
    if (!entry.numbers.includes(number)) entry.numbers.push(number) // newest first
    if (bodyNeedle && !entry.bodyHit && row.body?.toLowerCase().includes(bodyNeedle)) {
      entry.bodyHit = messageExcerpt(row.body, rawSearch) // newest matching message
    }
    // Newest-first scan: keep the most recent real bookingRef this number's
    // messages were filed under, as a fallback for numbers that don't match any
    // booking's stored contact (a second line staff messaged the booking from).
    if (!entry.ref && row.bookingRef && !row.bookingRef.startsWith('UNKNOWN:')) entry.ref = row.bookingRef
    if (row.direction === 'inbound' && !row.read) entry.unread += 1
    if (!entry.displayName && row.direction === 'inbound' && row.senderName) entry.displayName = row.senderName
  }

  // Numbers in the drivers table count as drivers even before any tagged send.
  for (const [phone, entry] of Array.from(byPhone)) {
    const listed = phone.length >= 9 ? partners.drivers.get(phone.slice(-9)) : undefined
    if (listed) {
      entry.isDriver = true
      entry.driverName = listed.name
      entry.driverPhoto = listed.photoUrl
    }
    const vendor = phone.length >= 9 ? partners.vendors.get(phone.slice(-9)) : undefined
    if (vendor) entry.vendorName = vendor.name
  }

  // Search: which chats match, and why. A file number / ref / guest name hits
  // the bookings, then every number on those files and every chat filed under
  // them comes along.
  const matchByPhone = new Map<string, SearchMatch>()
  /** Chats of the very file that was typed: listed above partial matches. */
  const exactPhones = new Set<string>()
  if (search) {
    const [hits, extraRefs] = await Promise.all([findBookingsForSearch(rawSearch, scopeCountry), bookingRefsByLooseNumber()])
    const exactRefs = new Set(hits.filter(h => h.exact).map(h => h.bookingRef))
    const exactNumbers = new Set(hits.filter(h => h.exact).flatMap(h => h.numbers.map(n => phoneKey(n.raw))))
    const hitByNumber = new Map<string, SearchMatch>()
    const hitByRef = new Map<string, SearchMatch>()
    for (const h of hits) {
      if (!hitByRef.has(h.bookingRef)) hitByRef.set(h.bookingRef, h.match)
      for (const n of h.numbers) if (!hitByNumber.has(phoneKey(n.raw))) hitByNumber.set(phoneKey(n.raw), h.match)
    }
    const qDigits = looksLikePhone(rawSearch) ? digitsOf(rawSearch) : ''

    for (const [phone, entry] of Array.from(byPhone)) {
      const found: SearchMatch[] = []
      const viaNumber = hitByNumber.get(phone)
      if (viaNumber) found.push(viaNumber)
      // Filed under the booking, or one of its guest's extra numbers.
      const refs = [...Array.from(entry.refs), ...(extraRefs.get(phone) ?? [])]
      const viaRef = refs.map(ref => hitByRef.get(ref)).find(Boolean)
      if (viaRef) found.push(viaRef)
      if (exactNumbers.has(phone) || refs.some(ref => exactRefs.has(ref))) exactPhones.add(phone)
      if (qDigits && phone.includes(qDigits)) found.push({ field: 'phone', text: `+${phone}` })
      else if (phone.includes(search)) found.push({ field: 'phone', text: `+${phone}` })
      if (entry.displayName?.toLowerCase().includes(search)) found.push({ field: 'name', text: entry.displayName })
      else if (entry.driverName?.toLowerCase().includes(search)) found.push({ field: 'name', text: entry.driverName })
      if (entry.bodyHit) found.push({ field: 'message', text: entry.bodyHit })
      if (found.length) matchByPhone.set(phone, found.sort((a, b) => FIELD_RANK[a.field] - FIELD_RANK[b.field])[0])
    }
  }

  const conversations = Array.from(byPhone.entries())
    .filter(([phone]) => !search || matchByPhone.has(phone))
    .sort((a, b) => Number(exactPhones.has(b[0])) - Number(exactPhones.has(a[0]))
      || new Date(b[1].last.createdAt).getTime() - new Date(a[1].last.createdAt).getTime())

  // One batched lookup for the bookingRef fallbacks above.
  const fallbackRefs = Array.from(new Set(conversations.map(([, e]) => e.ref).filter((r): r is string => !!r)))
  const fallbackBookings = fallbackRefs.length
    ? await prisma.booking.findMany({
        where:  { bookingRef: { in: fallbackRefs } },
        select: { id: true, bookingRef: true, isNumber: true, status: true, operationCountry: true },
      })
    : []
  const bookingByRef = new Map(fallbackBookings.map(b => [b.bookingRef, b]))

  // Same match as findBookingByPhone (any of the four contact columns, as
  // stored or with a leading +, newest booking wins) but in one query for the
  // whole list instead of one per conversation — the inbox polls this every
  // few seconds, so N lookups per poll was the slow part.
  const phones = conversations.map(([phone]) => phone)
  const variants = phones.flatMap(p => [p, `+${p}`])
  // Files whose contact is typed with spaces, or lists this as an extra number.
  const looseRefs = await bookingRefsByLooseNumber()
  const phoneBookings = variants.length
    ? await prisma.booking.findMany({
        where: {
          OR: [
            { contactWhatsapp: { in: variants } },
            { contactPhone:    { in: variants } },
            { agentWhatsapp:   { in: variants } },
            { agentPhone:      { in: variants } },
            { bookingRef:      { in: Array.from(new Set(phones.flatMap(p => looseRefs.get(p) ?? []))) } },
          ],
        },
        orderBy: { createdAt: 'desc' },
        select: {
          id: true, bookingRef: true, isNumber: true, status: true, operationCountry: true, createdAt: true,
          contactWhatsapp: true, contactPhone: true, agentWhatsapp: true, agentPhone: true,
        },
      })
    : []
  // Every booking on the number, newest first — the first is the chat's booking.
  const bookingsByPhone = new Map<string, (typeof phoneBookings)[number][]>()
  for (const b of phoneBookings) {
    for (const raw of [b.contactWhatsapp, b.contactPhone, b.agentWhatsapp, b.agentPhone]) {
      if (!raw) continue
      const key = raw.startsWith('+') ? raw.slice(1) : raw
      const list = bookingsByPhone.get(key)
      if (!list) bookingsByPhone.set(key, [b])
      else if (!list.includes(b)) list.push(b) // same number in two columns counts once
    }
  }
  const phoneBookingByRef = new Map(phoneBookings.map(b => [b.bookingRef, b]))
  /** Everything on the number except the chat's own booking, newest first. */
  const otherBookingsOf = (phone: string, mainRef: string | undefined) => {
    const all = new Set(bookingsByPhone.get(phone))
    for (const ref of looseRefs.get(phone) ?? []) {
      const b = phoneBookingByRef.get(ref)
      if (b) all.add(b)
    }
    return Array.from(all)
      .filter(b => b.bookingRef !== mainRef && (!scopeCountry || b.operationCountry === scopeCountry))
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
  }

  const resolved = conversations.map(([phone, entry]) => ({
    phone, entry,
    booking: bookingsByPhone.get(phone)?.[0]
      ?? (entry.ref ? bookingByRef.get(entry.ref) : null)
      // Only on a file whose number is typed with spaces: the open chat links it
      // too. Not for a country desk, whose access check matches exact numbers.
      ?? (scopeCountry ? null : otherBookingsOf(phone, undefined)[0] ?? null),
  }))

  // Lead guest per linked booking, so the list can say whose chat it is.
  const bookingIds = Array.from(new Set(resolved.map(r => r.booking?.id).filter((id): id is string => !!id)))
  const leads = bookingIds.length
    ? await prisma.passenger.findMany({ where: { bookingId: { in: bookingIds }, isLead: true }, select: { bookingId: true, name: true } })
    : []
  const leadByBooking = new Map(leads.map(l => [l.bookingId, l.name]))

  const results = resolved.flatMap(({ phone, entry, booking }) => {
    if (scopeCountry && booking?.operationCountry !== scopeCountry) return []
    const { last } = entry
    const others = otherBookingsOf(phone, booking?.bookingRef)
    return [{
      phone,
      displayName: entry.displayName,
      snippet: last.body ?? (last.mediaType ? MEDIA_LABEL[last.mediaType] ?? '📎 Attachment' : ''),
      direction: last.direction,
      status: last.status,
      updatedAt: last.createdAt,
      unreadCount: entry.unread,
      numbers: entry.numbers,
      driver: entry.isDriver ? { name: entry.driverName, photoUrl: entry.driverPhoto } : null,
      vendor: entry.vendorName ? { name: entry.vendorName } : null,
      autoCount: entry.autoCount,
      fileCount: entry.fileCount,
      autoTags: entry.autoTags.slice(0, 4),
      booking: booking ? {
        bookingRef:       booking.bookingRef,
        isNumber:         booking.isNumber,
        leadName:         leadByBooking.get(booking.id) ?? null,
        status:           booking.status,
        operationCountry: booking.operationCountry,
      } : null,
      // The guest's other files on this number.
      otherBookings: others.slice(0, ROW_OTHER_BOOKINGS).map(b => ({
        bookingRef: b.bookingRef, isNumber: b.isNumber, status: b.status, operationCountry: b.operationCountry,
      })),
      otherBookingCount: others.length,
      // Why this chat is in the results — only present while searching.
      ...(search ? { match: matchByPhone.get(phone) ?? null } : {}),
    }]
  })

  return buildApiSuccess(results)
}
