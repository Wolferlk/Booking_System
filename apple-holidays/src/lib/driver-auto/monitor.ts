/**
 * Driver-Auto — the "monitor" side of the board (read-only).
 *
 *   fleetLive(tab)        every app driver of a country on one map: who is
 *                         driving, on a break, silent, or finished today, with
 *                         the booking they are on and today's movements for it
 *   partyDetail(key)      one driver / vendor: how they use the app, requests
 *                         (app vs link), trips driven, morning messages, upcoming
 *   bookingNow(query)     one booking: its movements, who drives each, and where
 *                         those drivers are right now
 *   track(dayId)          GPS route of one driver-day (thinned)
 *
 * Nothing here writes. Positions come from the Aahaas Driver App
 * (`mobile_trip_days.lastLat/lastLng`), so a driver who does not use the app,
 * or has not swiped "Start day", has no pin.
 */
import { prisma } from '@/lib/prisma'
import { isMobileTableMissing } from '@/lib/mobile/http'
import { SANDBOX_REF_PREFIX } from '@/lib/mobile/sandbox'
import { dayTrack } from '@/lib/mobile/ops'
import { tabForBooking } from './open-trips'
import { isDaTableMissing, localToday, partnerServes, readSettings } from './server'
import { DA_COUNTRY_META, fileNumberOf, parsePartyKey, type ClaimVia, type DaCountry } from './shared'

// ── Small helpers ────────────────────────────────────────────────────────────

const HIDDEN = ['DRAFT', 'CANCELLED', 'PENDING_CANCELLATION', 'AMENDED'] as const

/** "HH:MM" now, in the country's own time zone. */
function localHHMM(tab: DaCountry, now = new Date()): string {
  return new Intl.DateTimeFormat('en-GB', { timeZone: DA_COUNTRY_META[tab].tz, hour: '2-digit', minute: '2-digit', hour12: false }).format(now)
}

/** First "HH:MM" in a free-text time ("07:30", "7.30 AM", "07:30 - 09:00"). */
function hhmm(t: string | null | undefined): string | null {
  const m = /(\d{1,2})[:.](\d{2})\s*(am|pm)?/i.exec(t ?? '')
  if (!m) return null
  let h = Number(m[1]) % 24
  if (m[3]?.toLowerCase() === 'pm' && h < 12) h += 12
  if (m[3]?.toLowerCase() === 'am' && h === 12) h = 0
  return `${String(h).padStart(2, '0')}:${m[2]}`
}

async function safe<T>(p: Promise<T>, fallback: T): Promise<T> {
  try {
    return await p
  } catch (err) {
    if (isMobileTableMissing(err) || isDaTableMissing(err)) return fallback
    throw err
  }
}

function dayRange(ymd: string) {
  return { gte: new Date(`${ymd}T00:00:00.000Z`), lte: new Date(`${ymd}T23:59:59.999Z`) }
}

function addDaysYmd(ymd: string, n: number): string {
  const d = new Date(`${ymd}T00:00:00Z`)
  d.setUTCDate(d.getUTCDate() + n)
  return d.toISOString().slice(0, 10)
}

const kmh = (mps: number | null | undefined) => (mps != null && mps >= 0 ? Math.round(mps * 3.6) : null)

// ── Movements of a booking on a day ──────────────────────────────────────────

export interface MonitorLeg {
  id: string
  date: string
  time: string | null
  timeTo: string | null
  from: string | null
  to: string | null
  location: string
  serviceType: string
  details: string | null
  driverName: string | null
  driverPhone: string | null
  vendorName: string | null
  driverId: string | null
  noDriverNeeded: boolean
}

async function legsFor(bookingIds: string[], from: string, to: string): Promise<Map<string, MonitorLeg[]>> {
  const out = new Map<string, MonitorLeg[]>()
  if (!bookingIds.length) return out
  const items = await prisma.agendaItem.findMany({
    where: { date: { gte: new Date(`${from}T00:00:00.000Z`), lte: new Date(`${to}T23:59:59.999Z`) }, agenda: { bookingId: { in: bookingIds } } },
    select: {
      id: true, date: true, timeFrom: true, timeTo: true, meetingTime: true, fromPoint: true, toPoint: true, location: true,
      serviceType: true, details: true, isLeisure: true, isHotelOnly: true, sortOrder: true,
      agenda: { select: { bookingId: true } },
      assignment: { select: { driverId: true, driverName: true, driverPhone: true, vendorName: true } },
    },
    orderBy: [{ date: 'asc' }, { sortOrder: 'asc' }],
    take: 2000,
  })
  for (const i of items) {
    const list = out.get(i.agenda.bookingId) ?? []
    list.push({
      id: i.id,
      date: i.date.toISOString().slice(0, 10),
      time: i.meetingTime || i.timeFrom || null,
      timeTo: i.timeTo || null,
      from: i.fromPoint || null,
      to: i.toPoint || null,
      location: i.location,
      serviceType: i.serviceType,
      details: i.details ? i.details.trim().slice(0, 400) : null,
      driverName: i.assignment?.driverName ?? null,
      driverPhone: i.assignment?.driverPhone ?? null,
      vendorName: i.assignment?.vendorName ?? null,
      driverId: i.assignment?.driverId ?? null,
      noDriverNeeded: i.isLeisure === true || i.isHotelOnly === true,
    })
    out.set(i.agenda.bookingId, list)
  }
  return out
}

/** Index of the movement running now (latest one that has begun) and the next one. */
function nowAndNext(legs: MonitorLeg[], nowHHMM: string): { nowIdx: number | null; nextIdx: number | null } {
  let nowIdx: number | null = null
  let nextIdx: number | null = null
  legs.forEach((l, i) => {
    const t = hhmm(l.time)
    if (!t) return
    if (t <= nowHHMM) nowIdx = i
    else if (nextIdx == null) nextIdx = i
  })
  return { nowIdx, nextIdx }
}

// ── Fleet live ───────────────────────────────────────────────────────────────

export type FleetState = 'DRIVING' | 'PAUSED' | 'SILENT' | 'ENDED'

export interface FleetRow {
  driverId: string
  dayId: string
  name: string
  phone: string | null
  vehicle: string | null
  vendorName: string | null
  bookingRef: string
  bookingId: string | null
  fileNo: string
  leadGuest: string | null
  pax: number | null
  dayNo: number | null
  tourDays: number | null
  state: FleetState
  lat: number | null
  lng: number | null
  speedKmh: number | null
  lastPingAt: string | null
  startedAt: string
  endedAt: string | null
  kmToday: number
  tripKm: number
  pause: { reason: string; note: string | null; plannedMin: number | null; since: string } | null
  legs: MonitorLeg[]
  nowIdx: number | null
  nextIdx: number | null
}

export interface FleetLive {
  country: DaCountry
  today: string
  nowLocal: string
  rows: FleetRow[]
  notStarted: { driverId: string | null; name: string; phone: string | null; bookingRef: string; fileNo: string; firstTime: string | null; usesApp: boolean }[]
  stats: { driving: number; paused: number; silent: number; ended: number; notStarted: number; kmToday: number; appDrivers: number }
  generatedAt: string
}

const DRIVER_SELECT = {
  id: true, name: true, phone: true, country: true,
  vehicle: { select: { type: true, plateNo: true, capacity: true } },
  vendorOwner: { select: { name: true } },
} as const

export async function fleetLive(tab: DaCountry, now = new Date()): Promise<FleetLive> {
  const today = localToday(tab, now)
  const nowLocal = localHHMM(tab, now)
  const since24h = new Date(now.getTime() - 24 * 3_600_000)

  const days = await safe(prisma.mobileTripDay.findMany({
    where: {
      OR: [
        { status: 'STARTED', startedAt: { gte: new Date(now.getTime() - 7 * 86_400_000) } },
        { dayDate: today },
        { lastPingAt: { gte: since24h } },
      ],
      NOT: { bookingRef: { startsWith: SANDBOX_REF_PREFIX } },
    },
    orderBy: [{ lastPingAt: 'desc' }, { startedAt: 'desc' }],
    take: 500,
  }), [])

  const refs = Array.from(new Set(days.map(d => d.bookingRef)))
  const [sessions, drivers, bookings, pauses] = await Promise.all([
    safe(prisma.mobileTripSession.findMany({
      where: { id: { in: Array.from(new Set(days.map(d => d.sessionId))) } },
      select: { id: true, totalKm: true },
    }), []),
    prisma.driver.findMany({ where: { id: { in: Array.from(new Set(days.map(d => d.driverId))) } }, select: DRIVER_SELECT }),
    refs.length
      ? prisma.booking.findMany({
          where: { bookingRef: { in: refs } },
          select: {
            id: true, bookingRef: true, isNumber: true, cntlNumber: true, operationCountry: true,
            arrivalDate: true, departureDate: true, paxAdults: true, paxChildren: true,
            passengers: { where: { isLead: true }, take: 1, select: { name: true } },
          },
        })
      : Promise.resolve([]),
    safe(prisma.mobileTripPause.findMany({
      where: { dayId: { in: days.filter(d => d.status === 'STARTED').map(d => d.id) }, endT: null },
      select: { dayId: true, reason: true, note: true, plannedMin: true, startedAt: true },
    }), []),
  ])
  const sById = new Map(sessions.map(s => [s.id, s]))
  const dById = new Map(drivers.map(d => [d.id, d]))
  const bByRef = new Map(bookings.map(b => [b.bookingRef, b]))
  const pByDay = new Map(pauses.map(p => [p.dayId, p]))

  // One pin per driver: their running day first, else the latest one.
  const best = new Map<string, (typeof days)[number]>()
  for (const d of days) {
    const b = bByRef.get(d.bookingRef)
    const drv = dById.get(d.driverId)
    const inTab = b ? tabForBooking(b.operationCountry, b.bookingRef) === tab : partnerServes(drv?.country ?? null, tab)
    if (!inTab) continue
    const prev = best.get(d.driverId)
    if (!prev || (d.status === 'STARTED' && prev.status !== 'STARTED')) best.set(d.driverId, d)
  }

  const legMap = await legsFor(Array.from(new Set(Array.from(best.values()).map(d => bByRef.get(d.bookingRef)?.id).filter((x): x is string => !!x))), today, today)

  const rows: FleetRow[] = Array.from(best.values()).map(d => {
    const drv = dById.get(d.driverId)
    const b = bByRef.get(d.bookingRef)
    const p = pByDay.get(d.id)
    const silent = d.status === 'STARTED' && (!d.lastPingAt || now.getTime() - d.lastPingAt.getTime() > 20 * 60_000)
    const state: FleetState = d.status !== 'STARTED' ? 'ENDED' : p ? 'PAUSED' : silent ? 'SILENT' : 'DRIVING'
    const legs = b ? (legMap.get(b.id) ?? []) : []
    const arrival = b ? b.arrivalDate.toISOString().slice(0, 10) : null
    const departure = b ? b.departureDate.toISOString().slice(0, 10) : null
    const dayNo = arrival ? Math.round((Date.parse(`${today}T00:00:00Z`) - Date.parse(`${arrival}T00:00:00Z`)) / 86_400_000) + 1 : null
    const tourDays = arrival && departure ? Math.round((Date.parse(`${departure}T00:00:00Z`) - Date.parse(`${arrival}T00:00:00Z`)) / 86_400_000) + 1 : null
    return {
      driverId: d.driverId,
      dayId: d.id,
      name: drv?.name ?? 'Driver',
      phone: drv?.phone ?? null,
      vehicle: drv?.vehicle ? `${drv.vehicle.type} · ${drv.vehicle.plateNo}` : null,
      vendorName: drv?.vendorOwner?.name ?? null,
      bookingRef: d.bookingRef,
      bookingId: b?.id ?? null,
      fileNo: b ? fileNumberOf(b) : d.bookingRef,
      leadGuest: b?.passengers[0]?.name ?? null,
      pax: b ? b.paxAdults + b.paxChildren : null,
      dayNo: dayNo && tourDays && dayNo >= 1 && dayNo <= tourDays ? dayNo : null,
      tourDays,
      state,
      lat: d.lastLat ?? d.startLat ?? null,
      lng: d.lastLng ?? d.startLng ?? null,
      speedKmh: kmh(d.lastSpeed),
      lastPingAt: d.lastPingAt?.toISOString() ?? null,
      startedAt: d.startedAt.toISOString(),
      endedAt: d.endedAt?.toISOString() ?? null,
      kmToday: d.dayDate === today ? Math.round(Number(d.distanceKm) * 10) / 10 : 0,
      tripKm: Math.round(Number(sById.get(d.sessionId)?.totalKm ?? 0)),
      pause: p ? { reason: p.reason, note: p.note, plannedMin: p.plannedMin, since: p.startedAt.toISOString() } : null,
      legs,
      ...(legs.length ? nowAndNext(legs, nowLocal) : { nowIdx: null, nextIdx: null }),
    }
  })
  const order: Record<FleetState, number> = { DRIVING: 0, PAUSED: 1, SILENT: 2, ENDED: 3 }
  rows.sort((a, b) => order[a.state] - order[b.state] || a.name.localeCompare(b.name))

  // Drivers with a movement today (in this country) who have not started in the app.
  const startedToday = new Set(rows.filter(r => r.state !== 'ENDED' || r.endedAt?.slice(0, 10) === today).map(r => r.driverId))
  const assigned = await prisma.assignment.findMany({
    where: {
      OR: [{ driverId: { not: null } }, { driverName: { not: null } }],
      agendaItem: {
        date: dayRange(today),
        agenda: { booking: { status: { notIn: [...HIDDEN] } } },
      },
    },
    select: {
      driverId: true, driverName: true, driverPhone: true,
      agendaItem: { select: { meetingTime: true, timeFrom: true, agenda: { select: { booking: { select: { bookingRef: true, isNumber: true, cntlNumber: true, operationCountry: true } } } } } },
    },
    take: 1000,
  })
  const appUsers = new Set((await safe(prisma.mobileDriverAccount.findMany({
    where: { driverId: { in: assigned.map(a => a.driverId).filter((x): x is string => !!x) } },
    select: { driverId: true, passwordHash: true, lastLoginAt: true },
  }), [])).filter(a => a.passwordHash || a.lastLoginAt).map(a => a.driverId))
  const waiting = new Map<string, FleetLive['notStarted'][number]>()
  for (const a of assigned) {
    const b = a.agendaItem.agenda.booking
    if (tabForBooking(b.operationCountry, b.bookingRef) !== tab) continue
    if (a.driverId && startedToday.has(a.driverId)) continue
    const k = a.driverId ?? `name:${(a.driverName ?? '').toLowerCase()}`
    const t = hhmm(a.agendaItem.meetingTime || a.agendaItem.timeFrom)
    const prev = waiting.get(k)
    if (!prev || (t && (!prev.firstTime || t < prev.firstTime))) {
      waiting.set(k, {
        driverId: a.driverId, name: a.driverName ?? 'Driver', phone: a.driverPhone ?? null,
        bookingRef: b.bookingRef, fileNo: fileNumberOf(b), firstTime: t, usesApp: !!a.driverId && appUsers.has(a.driverId),
      })
    }
  }
  const notStarted = Array.from(waiting.values()).sort((a, b) => (a.firstTime ?? '99').localeCompare(b.firstTime ?? '99'))

  const appDrivers = await safe(prisma.mobileDriverAccount.count({ where: { passwordHash: { not: null } } }), 0)

  return {
    country: tab,
    today,
    nowLocal,
    rows,
    notStarted,
    stats: {
      driving: rows.filter(r => r.state === 'DRIVING').length,
      paused: rows.filter(r => r.state === 'PAUSED').length,
      silent: rows.filter(r => r.state === 'SILENT').length,
      ended: rows.filter(r => r.state === 'ENDED').length,
      notStarted: notStarted.length,
      kmToday: Math.round(rows.reduce((s, r) => s + r.kmToday, 0)),
      appDrivers,
    },
    generatedAt: now.toISOString(),
  }
}

// ── One booking now ──────────────────────────────────────────────────────────

export interface BookingNow {
  booking: {
    id: string; bookingRef: string; fileNo: string; status: string; country: DaCountry | null
    arrival: string; departure: string; pax: number; leadGuest: string | null; agent: string | null
    slDriver: string | null; slVendor: string | null
  }
  today: string
  nowLocal: string
  legs: MonitorLeg[]
  nowIdx: number | null
  nextIdx: number | null
  live: FleetRow[]
}

export async function bookingNow(query: string, allowed: DaCountry[], now = new Date()): Promise<BookingNow | { candidates: { bookingRef: string; fileNo: string }[] } | null> {
  const q = query.trim().replace(/^IS\s*/i, '').slice(0, 64)
  if (!q) return null
  const found = await prisma.booking.findMany({
    where: {
      OR: [{ bookingRef: query.trim() }, { bookingRef: q }, { isNumber: q }, { isNumber: `IS${q}` }, { cntlNumber: q }],
      status: { notIn: ['DRAFT'] },
    },
    select: {
      id: true, bookingRef: true, isNumber: true, cntlNumber: true, status: true, operationCountry: true, agent: true,
      arrivalDate: true, departureDate: true, paxAdults: true, paxChildren: true,
      passengers: { where: { isLead: true }, take: 1, select: { name: true } },
      slDriverAllocation: { select: { driver: { select: { name: true } }, vendor: { select: { name: true } } } },
    },
    take: 5,
  })
  const scoped = found.filter(b => {
    const t = tabForBooking(b.operationCountry, b.bookingRef)
    return !t || allowed.includes(t)
  })
  if (!scoped.length) return null
  if (scoped.length > 1) return { candidates: scoped.map(b => ({ bookingRef: b.bookingRef, fileNo: fileNumberOf(b) })) }
  const b = scoped[0]
  const tab = tabForBooking(b.operationCountry, b.bookingRef)
  const today = tab ? localToday(tab, now) : now.toISOString().slice(0, 10)
  const nowLocal = tab ? localHHMM(tab, now) : now.toISOString().slice(11, 16)
  const arrival = b.arrivalDate.toISOString().slice(0, 10)
  const departure = b.departureDate.toISOString().slice(0, 10)
  const legs = (await legsFor([b.id], arrival, departure)).get(b.id) ?? []
  const todays = legs.map((l, i) => ({ l, i })).filter(x => x.l.date === today)
  const nn = nowAndNext(todays.map(x => x.l), nowLocal)

  // Live drivers on this booking — reuse the fleet rows of its country.
  let live: FleetRow[] = []
  if (tab) live = (await fleetLive(tab, now)).rows.filter(r => r.bookingRef === b.bookingRef)

  return {
    booking: {
      id: b.id, bookingRef: b.bookingRef, fileNo: fileNumberOf(b), status: b.status, country: tab,
      arrival, departure, pax: b.paxAdults + b.paxChildren, leadGuest: b.passengers[0]?.name ?? null, agent: b.agent ?? null,
      slDriver: b.slDriverAllocation?.driver?.name ?? null, slVendor: b.slDriverAllocation?.vendor?.name ?? null,
    },
    today,
    nowLocal,
    legs,
    nowIdx: nn.nowIdx != null ? todays[nn.nowIdx].i : null,
    nextIdx: nn.nextIdx != null ? todays[nn.nextIdx].i : null,
    live,
  }
}

// ── One driver / vendor ──────────────────────────────────────────────────────

export interface PartyDetail {
  key: string
  type: 'DRIVER' | 'VENDOR'
  profile: {
    id: string; name: string; phone: string | null; email: string | null; country: string | null; isActive: boolean
    vehicle: string | null; capacity: number | null; vendorName: string | null; licenseNo: string | null
  }
  excluded: boolean
  app: {
    /** DRIVER: has a driver-app account. VENDOR: registered with a vendor-app password. */
    status: 'ON_APP' | 'CODE_SENT' | 'NOT_JOINED'
    platform: string | null
    appVersion: string | null
    language: string | null
    lastLoginAt: string | null
    lastSeenAt: string | null
    joinedAt: string | null
    pushDevices: number
  }
  usage: {
    requests: { total: number; app: number; link: number; unknown: number; won: number; pending: number; declined: number }
    tripsOnApp: number
    daysDriven30: number
    km30: number
    helpCalls: number
    morningSent: number
    morningFailed: number
    unreadNotifications: number
  }
  live: FleetRow | null
  claims: { id: string; status: string; via: ClaimVia | null; fileNo: string; tripDate: string; createdAt: string; decidedByName: string | null }[]
  sessions: { bookingRef: string; status: string; startedAt: string; completedAt: string | null; totalKm: number; feedbackStatus: string | null }[]
  sends: { sendDate: string; channel: string; status: string; tripCount: number; trigger: string; error: string | null; createdAt: string }[]
  appRequests: { kind: string; status: string; bookingRef: string | null; reason: string | null; createdAt: string }[]
  upcoming: { date: string; time: string | null; fileNo: string; bookingRef: string; route: string }[]
  fleet: { id: string; name: string; phone: string | null; appStatus: 'ON_APP' | 'CODE_SENT' | 'NOT_JOINED'; lastSeenAt: string | null; vehicle: string | null }[]
}

async function driverAppState(ids: string[]) {
  const out = new Map<string, { status: 'ON_APP' | 'CODE_SENT' | 'NOT_JOINED'; lastSeenAt: string | null }>()
  if (!ids.length) return out
  const [accounts, codes] = await Promise.all([
    safe(prisma.mobileDriverAccount.findMany({
      where: { driverId: { in: ids } }, select: { driverId: true, passwordHash: true, lastLoginAt: true, lastSeenAt: true },
    }), []),
    safe(prisma.mobileOtp.findMany({
      where: { driverId: { in: ids }, createdAt: { gte: new Date(Date.now() - 7 * 86_400_000) } }, select: { driverId: true },
    }), []),
  ])
  for (const id of ids) {
    const a = accounts.find(x => x.driverId === id)
    const joined = !!a && (!!a.passwordHash || !!a.lastLoginAt)
    out.set(id, {
      status: joined ? 'ON_APP' : codes.some(c => c.driverId === id) ? 'CODE_SENT' : 'NOT_JOINED',
      lastSeenAt: (a?.lastSeenAt ?? a?.lastLoginAt)?.toISOString() ?? null,
    })
  }
  return out
}

export async function partyDetail(key: string, now = new Date()): Promise<PartyDetail | null> {
  const parsed = parsePartyKey(key)
  if (!parsed) return null
  const settings = await readSettings()
  const todayUtc = now.toISOString().slice(0, 10)
  const since30 = new Date(now.getTime() - 30 * 86_400_000)

  // Claims and morning sends are the same for both kinds.
  const [claimRows, sendRows] = await Promise.all([
    safe(prisma.driverTripClaim.findMany({
      where: { partyType: parsed.type, partyId: parsed.id }, orderBy: { createdAt: 'desc' }, take: 60,
      select: { id: true, status: true, snapshot: true, bookingRef: true, tripDate: true, createdAt: true, decidedByName: true },
    }), []),
    safe(prisma.driverBoardSend.findMany({
      where: { partyKey: key }, orderBy: { createdAt: 'desc' }, take: 30,
      select: { sendDate: true, channel: true, status: true, tripCount: true, trigger: true, error: true, createdAt: true },
    }), []),
  ])
  const claims = claimRows.map(c => {
    const snap = (c.snapshot ?? {}) as { via?: unknown; fileNo?: string }
    return {
      id: c.id, status: c.status, via: (snap.via === 'APP' || snap.via === 'LINK' ? snap.via : null) as ClaimVia | null,
      fileNo: snap.fileNo?.trim() || c.bookingRef, tripDate: c.tripDate.toISOString().slice(0, 10),
      createdAt: c.createdAt.toISOString(), decidedByName: c.decidedByName,
    }
  })
  const reqStats = {
    total: claims.length,
    app: claims.filter(c => c.via === 'APP').length,
    link: claims.filter(c => c.via === 'LINK').length,
    unknown: claims.filter(c => !c.via).length,
    won: claims.filter(c => c.status === 'APPROVED' || c.status === 'AUTO_ASSIGNED').length,
    pending: claims.filter(c => c.status === 'PENDING').length,
    declined: claims.filter(c => c.status === 'REJECTED').length,
  }
  const sends = sendRows.map(s => ({ ...s, createdAt: s.createdAt.toISOString() }))

  const upcomingFor = async (where: { driverId?: string; vendorId?: string }) => {
    const rows = await prisma.assignment.findMany({
      where: {
        ...where,
        agendaItem: { date: { gte: new Date(`${todayUtc}T00:00:00.000Z`), lte: new Date(`${addDaysYmd(todayUtc, 14)}T23:59:59.999Z`) }, agenda: { booking: { status: { notIn: [...HIDDEN] } } } },
      },
      select: { agendaItem: { select: { date: true, meetingTime: true, timeFrom: true, fromPoint: true, toPoint: true, location: true, agenda: { select: { booking: { select: { bookingRef: true, isNumber: true, cntlNumber: true } } } } } } },
      orderBy: { agendaItem: { date: 'asc' } },
      take: 40,
    })
    return rows.map(r => ({
      date: r.agendaItem.date.toISOString().slice(0, 10),
      time: r.agendaItem.meetingTime || r.agendaItem.timeFrom || null,
      fileNo: fileNumberOf(r.agendaItem.agenda.booking),
      bookingRef: r.agendaItem.agenda.booking.bookingRef,
      route: [r.agendaItem.fromPoint, r.agendaItem.toPoint].filter(Boolean).join(' → ') || r.agendaItem.location.slice(0, 120),
    }))
  }

  if (parsed.type === 'DRIVER') {
    const d = await prisma.driver.findUnique({
      where: { id: parsed.id },
      select: { ...DRIVER_SELECT, email: true, isActive: true, licenseNo: true },
    })
    if (!d) return null
    const [account, codes, push, sessions, days, helps, notes, upcoming] = await Promise.all([
      safe(prisma.mobileDriverAccount.findUnique({ where: { driverId: d.id } }), null),
      safe(prisma.mobileOtp.count({ where: { driverId: d.id, createdAt: { gte: new Date(now.getTime() - 7 * 86_400_000) } } }), 0),
      safe(prisma.mobilePushToken.count({ where: { actorType: 'DRIVER', actorId: d.id } }), 0),
      safe(prisma.mobileTripSession.findMany({
        where: { driverId: d.id, NOT: { bookingRef: { startsWith: SANDBOX_REF_PREFIX } } }, orderBy: { startedAt: 'desc' }, take: 15,
        select: { bookingRef: true, status: true, startedAt: true, completedAt: true, totalKm: true, feedbackStatus: true },
      }), []),
      safe(prisma.mobileTripDay.findMany({
        where: { driverId: d.id, startedAt: { gte: since30 }, NOT: { bookingRef: { startsWith: SANDBOX_REF_PREFIX } } },
        select: { distanceKm: true },
      }), []),
      safe(prisma.mobileDriverRequest.findMany({
        where: { driverId: d.id }, orderBy: { createdAt: 'desc' }, take: 15,
        select: { kind: true, status: true, bookingRef: true, reason: true, createdAt: true },
      }), []),
      safe(prisma.mobileNotification.count({ where: { actorType: 'DRIVER', actorId: d.id, readAt: null } }), 0),
      upcomingFor({ driverId: d.id }),
    ])
    const joined = !!account && (!!account.passwordHash || !!account.lastLoginAt)
    let live: FleetRow | null = null
    for (const tab of (['SRILANKA', 'VIETNAM', 'SINGAPORE', 'MALAYSIA'] as DaCountry[]).filter(t => partnerServes(d.country, t))) {
      live = (await fleetLive(tab, now)).rows.find(r => r.driverId === d.id) ?? null
      if (live) break
    }
    return {
      key, type: 'DRIVER',
      profile: {
        id: d.id, name: d.name, phone: d.phone || null, email: d.email || null, country: d.country ?? null, isActive: d.isActive,
        vehicle: d.vehicle ? `${d.vehicle.type} · ${d.vehicle.plateNo}` : null, capacity: d.vehicle?.capacity ?? null,
        vendorName: d.vendorOwner?.name ?? null, licenseNo: d.licenseNo ?? null,
      },
      excluded: settings.excluded.includes(key),
      app: {
        status: joined ? 'ON_APP' : codes ? 'CODE_SENT' : 'NOT_JOINED',
        platform: account?.platform ?? null, appVersion: account?.appVersion ?? null, language: account?.language ?? null,
        lastLoginAt: account?.lastLoginAt?.toISOString() ?? null, lastSeenAt: account?.lastSeenAt?.toISOString() ?? null,
        joinedAt: account?.createdAt?.toISOString() ?? null, pushDevices: push,
      },
      usage: {
        requests: reqStats,
        tripsOnApp: sessions.length,
        daysDriven30: days.length,
        km30: Math.round(days.reduce((s, x) => s + Number(x.distanceKm), 0)),
        helpCalls: helps.filter(h => h.kind === 'HELP').length,
        morningSent: sends.filter(s => s.status === 'sent').length,
        morningFailed: sends.filter(s => s.status === 'failed').length,
        unreadNotifications: notes,
      },
      live,
      claims,
      sessions: sessions.map(s => ({ ...s, startedAt: s.startedAt.toISOString(), completedAt: s.completedAt?.toISOString() ?? null, totalKm: Math.round(Number(s.totalKm)) })),
      sends,
      appRequests: helps.map(h => ({ ...h, reason: h.reason?.slice(0, 200) ?? null, createdAt: h.createdAt.toISOString() })),
      upcoming,
      fleet: [],
    }
  }

  const v = await prisma.vehicleVendor.findUnique({
    where: { id: parsed.id },
    select: {
      id: true, name: true, phone: true, whatsappPhone: true, email: true, country: true, isActive: true, isRegistered: true, password: true, updatedAt: true,
      drivers: { where: { isActive: true }, select: { id: true, name: true, phone: true, vehicle: { select: { type: true, plateNo: true } } }, orderBy: { name: 'asc' }, take: 100 },
      _count: { select: { vehicles: true } },
    },
  })
  if (!v) return null
  const [states, push, upcoming] = await Promise.all([
    driverAppState(v.drivers.map(d => d.id)),
    safe(prisma.mobilePushToken.count({ where: { actorType: 'VENDOR', actorId: v.id } }), 0),
    upcomingFor({ vendorId: v.id }),
  ])
  return {
    key, type: 'VENDOR',
    profile: {
      id: v.id, name: v.name, phone: v.whatsappPhone || v.phone || null, email: v.email || null, country: v.country ?? null, isActive: v.isActive,
      vehicle: `${v._count.vehicles} vehicle(s) · ${v.drivers.length} driver(s)`, capacity: null, vendorName: null, licenseNo: null,
    },
    excluded: settings.excluded.includes(key),
    app: {
      status: v.isRegistered && v.password ? 'ON_APP' : 'NOT_JOINED',
      platform: null, appVersion: null, language: null, lastLoginAt: null, lastSeenAt: null, joinedAt: null, pushDevices: push,
    },
    usage: {
      requests: reqStats, tripsOnApp: 0, daysDriven30: 0, km30: 0, helpCalls: 0,
      morningSent: sends.filter(s => s.status === 'sent').length,
      morningFailed: sends.filter(s => s.status === 'failed').length,
      unreadNotifications: 0,
    },
    live: null,
    claims,
    sessions: [],
    sends,
    appRequests: [],
    upcoming,
    fleet: v.drivers.map(d => ({
      id: d.id, name: d.name, phone: d.phone || null,
      appStatus: states.get(d.id)?.status ?? 'NOT_JOINED', lastSeenAt: states.get(d.id)?.lastSeenAt ?? null,
      vehicle: d.vehicle ? `${d.vehicle.type} · ${d.vehicle.plateNo}` : null,
    })),
  }
}

// ── Track ────────────────────────────────────────────────────────────────────

export async function track(dayId: string) {
  return safe(dayTrack(dayId), [])
}
