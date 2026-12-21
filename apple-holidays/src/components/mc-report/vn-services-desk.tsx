'use client'

/**
 * MC Report → VN services, without leaving the report.
 *
 * The VN Services column asks for an action on one movement (add a kind, open a
 * service, same service on several days, the supplier requests). This loads that
 * booking's chart + booking details once, then opens the very same editor,
 * Several-days dialog and request panel the agenda page uses — so what is saved,
 * emailed and logged is identical. Every change is handed back to the report so
 * the column updates in place.
 */
import { useEffect, useMemo, useRef, useState } from 'react'
import { toast } from 'sonner'
import { useVnServices } from '@/components/agenda/vn-services/use-vn-services'
import ServiceEditor, { type EditorTarget } from '@/components/agenda/vn-services/service-editor'
import RequestPanel, { type PanelTarget } from '@/components/agenda/vn-services/request-panel'
import BulkServices, { type BulkTarget } from '@/components/agenda/vn-services/bulk-services'
import type { BookingContext, MovementContext, ServiceKind, VnService } from '@/lib/vn-services/shared'

export type VnDeskAction =
  | { type: 'add'; kind: ServiceKind }
  | { type: 'edit'; service: VnService }
  | { type: 'bulk'; kind?: ServiceKind }
  | { type: 'requests' }

export interface VnDeskTarget {
  bookingRef: string
  movementId: string
  action: VnDeskAction
  /** Bumped on every click, so the same action twice opens twice. */
  nonce: number
}

type Movement = MovementContext & { id: string }
interface Loaded { ref: string; movements: Movement[]; booking: BookingContext }

const str = (v: unknown) => (typeof v === 'string' ? v : '')

async function loadBooking(ref: string): Promise<Loaded> {
  const enc = encodeURIComponent(ref)
  const [a, b] = await Promise.all([
    fetch(`/api/bookings/${enc}/agenda`).then(r => r.json()).catch(() => null),
    fetch(`/api/bookings/${enc}`).then(r => r.json()).catch(() => null),
  ])
  if (!a?.success || !b?.success || !b.data) throw new Error(a?.error || b?.error || `Could not open ${ref}`)
  const movements: Movement[] = ((a.data?.items ?? []) as Record<string, unknown>[])
    .filter(i => typeof i.id === 'string' && i.id)
    .map(i => ({
      id: i.id as string,
      date: str(i.date).slice(0, 10),
      location: str(i.location), fromPoint: str(i.fromPoint), toPoint: str(i.toPoint),
      details: str(i.details), mealPlan: str(i.mealPlan), meetingTime: str(i.meetingTime),
      timeFrom: str(i.timeFrom), timeTo: str(i.timeTo), serviceType: str(i.serviceType) || null,
    }))
  const d = b.data as {
    agent?: string | null; paxAdults?: number | null; paxChildren?: number | null
    passengers?: { name: string; isLead?: boolean; type?: string; age?: number | null }[]
    accommodations?: BookingContext['accommodations']; flights?: BookingContext['flights']
  }
  const pax = d.passengers ?? []
  const lead = pax.find(p => p.isLead) ?? pax[0]
  return {
    ref,
    movements,
    booking: {
      bookingRef: ref,
      leadName: lead?.name ?? null,
      agent: d.agent ?? null,
      paxAdults: d.paxAdults ?? null,
      paxChildren: d.paxChildren ?? null,
      childAges: pax.filter(p => /child/i.test(p.type ?? '') && p.age != null).map(p => `${p.age} yrs`).join(', ') || null,
      accommodations: d.accommodations ?? [],
      flights: d.flights ?? [],
    },
  }
}

export default function VnServicesDesk({ target, canEdit, myEmail, onServices }: {
  target: VnDeskTarget | null
  canEdit: boolean
  myEmail?: string | null
  /** The booking's services by movement, after every load / change. */
  onServices: (bookingRef: string, byItem: Record<string, VnService[]>) => void
}) {
  const [loaded, setLoaded] = useState<Loaded | null>(null)
  const [action, setAction] = useState<VnDeskTarget | null>(null)
  const cache = useRef(new Map<string, Loaded>())

  useEffect(() => {
    if (!target) return
    const hit = cache.current.get(target.bookingRef)
    if (hit) { setLoaded(hit); setAction(target); return }
    let live = true
    const tid = toast.loading(`Opening ${target.bookingRef}…`)
    loadBooking(target.bookingRef)
      .then(l => {
        if (!live) return
        cache.current.set(l.ref, l)
        setLoaded(l)
        setAction(target)
        toast.dismiss(tid)
      })
      .catch(err => { toast.error(err instanceof Error ? err.message : 'Could not open the booking', { id: tid }) })
    return () => { live = false }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [target?.nonce])

  if (!loaded) return null
  return (
    <DeskInner key={loaded.ref} loaded={loaded} action={action?.bookingRef === loaded.ref ? action : null}
      canEdit={canEdit} myEmail={myEmail} onServices={onServices} />
  )
}

function DeskInner({ loaded, action, canEdit, myEmail, onServices }: {
  loaded: Loaded
  action: VnDeskTarget | null
  canEdit: boolean
  myEmail?: string | null
  onServices: (bookingRef: string, byItem: Record<string, VnService[]>) => void
}) {
  const { ref, movements, booking } = loaded
  const ids = useMemo(() => movements.map(m => m.id), [movements])
  const state = useVnServices(ref, true, ids)
  const [svcTarget, setSvcTarget] = useState<EditorTarget | null>(null)
  const [panel, setPanel] = useState<PanelTarget | null>(null)
  const [bulk, setBulk] = useState<BulkTarget | null>(null)

  // Hand the booking's services back to the report — only once this booking's
  // first load has finished, so a blank start never wipes the column.
  const seenLoad = useRef(false)
  useEffect(() => {
    if (state.loading) { seenLoad.current = true; return }
    if (seenLoad.current) onServices(ref, state.byItem)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state.byItem, state.loading, ref])

  const activity = (m: Movement | undefined) => m?.toPoint || m?.location || ''
  const panelFor = (m: Movement | undefined): PanelTarget['movement'] =>
    m ? { id: m.id, date: m.date, activity: activity(m) } : null

  useEffect(() => {
    if (!action) return
    const m = movements.find(x => x.id === action.movementId)
    const a = action.action
    if (!m && a.type !== 'edit') {
      toast.error('That movement is no longer on the chart — refresh the report')
      return
    }
    setSvcTarget(null); setPanel(null); setBulk(null)
    if (a.type === 'add' && m) setSvcTarget({ type: 'create', kind: a.kind, movement: m })
    else if (a.type === 'edit') setSvcTarget({ type: 'edit', service: a.service, movement: m ?? null })
    else if (a.type === 'bulk' && m) setBulk({ kind: a.kind, preselect: [m.id] })
    else if (a.type === 'requests') setPanel({ movement: panelFor(m) })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [action?.nonce])

  const emailSupplier = (s: VnService) => {
    const m = movements.find(x => x.id === s.agendaItemId)
    setSvcTarget(null)
    setPanel({ movement: panelFor(m), providerName: s.providerName?.trim() || null, preselect: [s.id] })
  }
  const openService = (s: VnService) => {
    const m = movements.find(x => x.id === s.agendaItemId)
    setPanel(null)
    setSvcTarget({ type: 'edit', service: s, movement: m ?? null })
  }

  return (
    <>
      <ServiceEditor
        myEmail={myEmail ?? null}
        target={svcTarget}
        onClose={() => setSvcTarget(null)}
        booking={booking}
        state={state}
        canEdit={canEdit}
        onSendEmail={emailSupplier}
      />
      <BulkServices
        target={bulk}
        onClose={() => setBulk(null)}
        movements={movements}
        booking={booking}
        state={state}
        bookingRef={ref}
        myEmail={myEmail ?? null}
        onEditEmail={(providerName, preselect) => setPanel({ providerName, preselect })}
      />
      <RequestPanel
        target={panel}
        onClose={() => setPanel(null)}
        state={state}
        bookingRef={ref}
        myEmail={myEmail ?? null}
        canEdit={canEdit}
        onOpenService={openService}
      />
    </>
  )
}
