/**
 * Hotel changed on the booking → the movement chart follows.
 *
 * The chart copies the hotel names into From / To / Details once, when it is
 * generated. A hotel changed on the booking afterwards used to stay as the old
 * one on the agenda, its PDF and the guest's WhatsApp agenda. The matching rules
 * are in lib/agenda-hotel-name-plan.ts.
 *
 * Usage: `stays = await readHotelStays(id)` before the write, then
 * `syncHotelNamesToAgenda(id, ref, stays, actor)` after it.
 */
import { prisma } from '@/lib/prisma'
import { agendaSealFor, noteHeld } from '@/lib/agenda-confirm'
import { logMovementEdit } from '@/lib/booking-logs-agenda'
import { hotelNameChanges, planHotelNameSync, type HotelStay } from '@/lib/agenda-hotel-name-plan'

export interface HotelNameSyncResult {
  /** Movements whose text changed. */
  changed: number
  /** The agenda is confirmed (sealed) and still names the old hotel. */
  held: boolean
}

export function readHotelStays(bookingId: string): Promise<HotelStay[]> {
  return prisma.accommodation.findMany({
    where: { bookingId },
    orderBy: { checkIn: 'asc' },
    select: { id: true, hotel: true, city: true, checkIn: true, checkOut: true },
  })
}

/** Never throws — the hotel save already succeeded. */
export async function syncHotelNamesToAgenda(
  bookingId: string,
  bookingRef: string,
  before: HotelStay[],
  actor: { id: string | null; name: string | null },
): Promise<HotelNameSyncResult> {
  try {
    const after = await readHotelStays(bookingId)
    const changes = hotelNameChanges(before, after)
    if (!changes.length) return { changed: 0, held: false }

    const agenda = await prisma.tourAgenda.findUnique({
      where: { bookingId },
      select: {
        items: {
          orderBy: [{ date: 'asc' }, { sortOrder: 'asc' }],
          select: {
            id: true, date: true, location: true, fromPoint: true, toPoint: true, details: true,
            mealPlan: true, meetingTime: true, serviceType: true, isLeisure: true, isHotelOnly: true,
          },
        },
      },
    })
    const items = agenda?.items ?? []
    const patches = planHotelNameSync(before, after, items)
    if (!patches.length) return { changed: 0, held: false }

    // Agenda Confirmed seal: the hotel save stands, the confirmed chart is not touched.
    if (await agendaSealFor(bookingRef)) {
      await noteHeld(bookingRef, 'Hotel name sync', changes.join(' · '))
      return { changed: 0, held: true }
    }

    // Each write is pinned to the movement's primary key.
    await prisma.$transaction([
      ...patches.map(p => prisma.agendaItem.update({ where: { id: p.id }, data: p.data })),
      prisma.tourAgenda.update({ where: { bookingId }, data: { updatedAt: new Date() } }),
    ])
    for (const p of patches) {
      const it = items.find(i => i.id === p.id)!
      await logMovementEdit(bookingRef, { ...it }, { ...it, ...p.data }, actor)
    }
    return { changed: patches.length, held: false }
  } catch (err) {
    console.error('[hotel name → agenda] sync failed (non-fatal):', err instanceof Error ? err.message : err)
    return { changed: 0, held: false }
  }
}
