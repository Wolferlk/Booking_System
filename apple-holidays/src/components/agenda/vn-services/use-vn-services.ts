'use client'

/**
 * State for the Vietnam movement services on one booking's chart.
 *
 * Loads once, and again whenever the chart's movement ids change (a Save
 * recreates every row, and the server moves each service to its new id). Every
 * mutation goes to /api/bookings/[ref]/vn-services and the returned row replaces
 * the local one, so what is on screen is always what is stored.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { toast } from 'sonner'
import type { PartResponse, ServiceInput, ServiceStatus, SupplierRequest, UnplacedService, VnService } from '@/lib/vn-services/shared'

export interface VnServicesState {
  enabled: boolean
  loading: boolean
  /** false until the table exists on this database. */
  installed: boolean
  byItem: Record<string, VnService[]>
  unplaced: UnplacedService[]
  all: VnService[]
  reload: () => Promise<void>
  add: (agendaItemId: string, services: ServiceInput[]) => Promise<VnService[] | null>
  update: (id: string, service: ServiceInput) => Promise<VnService | null>
  setStatus: (id: string, status: ServiceStatus, confirmationRef?: string | null) => Promise<VnService | null>
  move: (id: string, agendaItemId: string) => Promise<VnService | null>
  remove: (id: string) => Promise<boolean>
  /** Supplier booking requests (emails), newest first. */
  requests: SupplierRequest[]
  requestsInstalled: boolean
  /** The supplier's latest answer per service id, from the newest request that has one. */
  responses: Record<string, PartResponse & { requestId: string; providerName: string }>
  sendRequest: (input: SendRequestInput) => Promise<SupplierRequest | null>
  /** The email as it would go (editable) — nothing is sent. */
  compose: (input: { providerName: string; serviceIds: string[]; note: string | null; newThread?: boolean }) => Promise<ComposedRequest | null>
  /** Accept the AI's reading of a supplier reply, or read the mailbox again. */
  requestAction: (requestId: string, action: 'apply-ai' | 'recheck') => Promise<SupplierRequest | null>
  /** Staff record the supplier's answer (e.g. given by phone). */
  answer: (requestId: string, answers: { serviceId: string; answer: 'CONFIRMED' | 'DECLINED'; ref?: string | null; note?: string | null }[]) => Promise<SupplierRequest | null>
  /** The same kind of service on several movements at once. */
  addBulk: (rows: { agendaItemId: string; service: ServiceInput }[]) => Promise<VnService[] | null>
  /**
   * Cancel parts. Requested / confirmed ones are cancelled with their supplier
   * by email first (one email per supplier, in their thread). notify:false = no email.
   */
  cancel: (serviceIds: string[], opts?: { reason?: string | null; notify?: boolean }) => Promise<CancelOutcome | null>
  /** Move a part to another supplier — back to Planned under them. */
  reassign: (serviceId: string, to: { providerName: string; contactName?: string | null; contactPhone?: string | null; contactEmail?: string | null }) => Promise<VnService | null>
}

export interface ComposedRequest {
  subject: string
  html: string
  count: number
  to: string[]
  cc: string[]
  sender: string
  logoUrl: string | null
  /** REQUEST = new email; ADD / REMINDER = a reply in the supplier's existing thread. */
  mode: 'REQUEST' | 'ADD' | 'REMINDER'
  thread: { requestId: string; subject: string; sentAt: string; status: SupplierRequest['status']; newParts: number } | null
}

export interface CancelOutcome {
  cancelled: string[]
  emailed: { provider: string; to: string[]; inThread: boolean; count: number }[]
  held: { provider: string; count: number; why: string }[]
}

export interface SendRequestInput {
  providerName: string
  serviceIds: string[]
  to: string[]
  cc: string[]
  note: string | null
  subject?: string | null
  bodyHtml?: string | null
  newThread?: boolean
}

async function call<T>(url: string, init?: RequestInit): Promise<{ ok: true; data: T; message?: string } | { ok: false; error: string; status: number }> {
  try {
    const res = await fetch(url, { ...init, headers: { 'Content-Type': 'application/json', ...(init?.headers ?? {}) } })
    const json = await res.json().catch(() => ({}))
    if (!res.ok || json.success === false) return { ok: false, error: json.error || json.message || `Request failed (${res.status})`, status: res.status }
    return { ok: true, data: json.data as T, message: json.message }
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Network error', status: 0 }
  }
}

export function useVnServices(bookingRef: string, wanted: boolean, itemIds: (string | undefined)[]): VnServicesState {
  // Settings → VN services can switch the whole strip off; learnt from the first load.
  const [switchedOn, setSwitchedOn] = useState(true)
  const enabled = wanted && switchedOn
  const [loading, setLoading] = useState(false)
  const [installed, setInstalled] = useState(true)
  const [byItem, setByItem] = useState<Record<string, VnService[]>>({})
  const [unplaced, setUnplaced] = useState<UnplacedService[]>([])
  const [requests, setRequests] = useState<SupplierRequest[]>([])
  const [requestsInstalled, setRequestsInstalled] = useState(true)
  const base = `/api/bookings/${encodeURIComponent(bookingRef)}/vn-services`
  const idsKey = useMemo(() => itemIds.filter(Boolean).join('|'), [itemIds])
  const seq = useRef(0)

  const reload = useCallback(async () => {
    if (!wanted || !bookingRef) return
    const mine = ++seq.current
    setLoading(true)
    const [res, req] = await Promise.all([
      call<{ installed: boolean; switchedOn?: boolean; byItem: Record<string, VnService[]>; unplaced: UnplacedService[] }>(base),
      call<{ installed: boolean; requests: SupplierRequest[] }>(`${base}/requests`),
    ])
    if (mine !== seq.current) return
    setLoading(false)
    if (req.ok) {
      setRequestsInstalled(req.data.installed)
      setRequests(req.data.requests ?? [])
    }
    if (!res.ok) return
    setSwitchedOn(res.data.switchedOn !== false)
    setInstalled(res.data.installed)
    setByItem(res.data.byItem ?? {})
    setUnplaced(res.data.unplaced ?? [])
  }, [base, bookingRef, wanted])

  useEffect(() => { void reload() }, [reload, idsKey])

  // Suppliers answer from their own link at any time — look again every 90 s
  // while this tab is in front, so a confirmation shows without a reload.
  useEffect(() => {
    if (!enabled) return
    const t = setInterval(() => { if (document.visibilityState === 'visible') void reload() }, 90_000)
    return () => clearInterval(t)
  }, [enabled, reload])

  const responses = useMemo(() => {
    // Only answers from the part's CURRENT supplier — after a reassign the old
    // supplier's refusal no longer applies.
    const provider = new Map<string, string>()
    for (const list of Object.values(byItem)) for (const s of list) provider.set(s.id, (s.providerName ?? '').toLowerCase())
    for (const s of unplaced) provider.set(s.id, (s.providerName ?? '').toLowerCase())
    const out: VnServicesState['responses'] = {}
    for (const r of requests) {            // newest first — first answer found wins
      for (const [sid, resp] of Object.entries(r.responses ?? {})) {
        if (out[sid] || provider.get(sid) !== r.providerName.toLowerCase()) continue
        out[sid] = { ...resp, requestId: r.id, providerName: r.providerName }
      }
    }
    return out
  }, [requests, byItem, unplaced])

  const sendRequest = useCallback(async (input: SendRequestInput) => {
    const res = await call<SupplierRequest>(`${base}/requests`, { method: 'POST', body: JSON.stringify({ action: 'send', ...input }) })
    if (!res.ok) { toast.error(res.error); return null }
    toast.success(res.message ?? 'Email sent')
    setRequests(rs => [res.data, ...rs.filter(x => x.id !== res.data.id)])
    void reload()   // the parts it covered are Requested now
    return res.data
  }, [base, reload])

  const compose = useCallback(async (input: { providerName: string; serviceIds: string[]; note: string | null; newThread?: boolean }) => {
    const res = await call<ComposedRequest>(`${base}/requests`, { method: 'POST', body: JSON.stringify({ action: 'compose', ...input }) })
    if (!res.ok) { toast.error(res.error); return null }
    return res.data
  }, [base])

  const swapRequest = useCallback((r: SupplierRequest) => setRequests(rs => rs.map(x => (x.id === r.id ? r : x))), [])

  const requestAction = useCallback(async (requestId: string, action: 'apply-ai' | 'recheck') => {
    const res = await call<SupplierRequest>(`${base}/requests`, { method: 'POST', body: JSON.stringify({ action, requestId }) })
    if (!res.ok) { toast.error(res.error); return null }
    toast.success(res.message ?? 'Done')
    swapRequest(res.data)
    void reload()
    return res.data
  }, [base, reload, swapRequest])

  const answer = useCallback<VnServicesState['answer']>(async (requestId, answers) => {
    const res = await call<SupplierRequest>(`${base}/requests`, { method: 'POST', body: JSON.stringify({ action: 'answer', requestId, answers }) })
    if (!res.ok) { toast.error(res.error); return null }
    toast.success(res.message ?? 'Saved')
    swapRequest(res.data)
    void reload()
    return res.data
  }, [base, reload, swapRequest])

  const reassignFn = useCallback<VnServicesState['reassign']>(async (serviceId, to) => {
    const res = await call<VnService>(`${base}/requests`, { method: 'POST', body: JSON.stringify({ action: 'reassign', serviceId, ...to }) })
    if (!res.ok) { toast.error(res.error); return null }
    toast.success(res.message ?? 'Reassigned')
    void reload()
    return res.data
  }, [base, reload])

  const addBulk = useCallback<VnServicesState['addBulk']>(async rows => {
    const res = await call<VnService[]>(base, { method: 'POST', body: JSON.stringify({ bulk: rows }) })
    if (!res.ok) { toast.error(res.error); if (res.status === 503) setInstalled(false); return null }
    toast.success(res.message ?? 'Added')
    await reload()
    return res.data
  }, [base, reload])

  const cancelFn = useCallback<VnServicesState['cancel']>(async (serviceIds, opts) => {
    const res = await call<CancelOutcome>(`${base}/requests`, {
      method: 'POST',
      body: JSON.stringify({ action: 'cancel', serviceIds, reason: opts?.reason ?? null, notify: opts?.notify !== false }),
    })
    if (!res.ok) { toast.error(res.error); return null }
    if (res.data.held.length) toast.warning(res.message ?? 'Some parts were not cancelled', { duration: 9000 })
    else toast.success(res.message ?? 'Cancelled')
    await reload()
    return res.data
  }, [base, reload])

  const all = useMemo(
    () => [...Object.values(byItem).flat(), ...unplaced]
      .sort((a, b) => `${a.serviceDate} ${a.timeFrom ?? ''}`.localeCompare(`${b.serviceDate} ${b.timeFrom ?? ''}`)),
    [byItem, unplaced],
  )

  /** Put a returned row where it belongs, replacing any copy of it. */
  const place = useCallback((s: VnService) => {
    setUnplaced(u => u.filter(x => x.id !== s.id))
    setByItem(m => {
      const next: Record<string, VnService[]> = {}
      for (const [k, list] of Object.entries(m)) next[k] = list.filter(x => x.id !== s.id)
      if (s.agendaItemId) {
        next[s.agendaItemId] = [...(next[s.agendaItemId] ?? []), s].sort((a, b) => a.position - b.position)
      }
      return next
    })
  }, [])

  const add = useCallback(async (agendaItemId: string, services: ServiceInput[]) => {
    const res = await call<VnService[]>(base, { method: 'POST', body: JSON.stringify({ agendaItemId, services }) })
    if (!res.ok) { toast.error(res.error); if (res.status === 503) setInstalled(false); return null }
    res.data.forEach(place)
    toast.success(res.message ?? 'Added')
    return res.data
  }, [base, place])

  const update = useCallback(async (id: string, service: ServiceInput) => {
    const res = await call<VnService>(base, { method: 'PATCH', body: JSON.stringify({ id, action: 'update', service }) })
    if (!res.ok) { toast.error(res.error); return null }
    place(res.data)
    toast.success(res.message ?? 'Saved')
    return res.data
  }, [base, place])

  const setStatus = useCallback(async (id: string, status: ServiceStatus, confirmationRef?: string | null) => {
    const res = await call<VnService>(base, {
      method: 'PATCH',
      body: JSON.stringify({ id, action: 'status', status, ...(confirmationRef !== undefined ? { confirmationRef } : {}) }),
    })
    if (!res.ok) { toast.error(res.error); return null }
    place(res.data)
    toast.success(res.message ?? 'Updated')
    return res.data
  }, [base, place])

  const move = useCallback(async (id: string, agendaItemId: string) => {
    const res = await call<VnService>(base, { method: 'PATCH', body: JSON.stringify({ id, action: 'move', agendaItemId }) })
    if (!res.ok) { toast.error(res.error); return null }
    place(res.data)
    toast.success(res.message ?? 'Moved')
    return res.data
  }, [base, place])

  const remove = useCallback(async (id: string) => {
    const res = await call<{ id: string }>(`${base}?id=${encodeURIComponent(id)}`, { method: 'DELETE' })
    if (!res.ok) { toast.error(res.error); return false }
    setUnplaced(u => u.filter(x => x.id !== id))
    setByItem(m => Object.fromEntries(Object.entries(m).map(([k, list]) => [k, list.filter(x => x.id !== id)])))
    toast.success(res.message ?? 'Removed')
    return true
  }, [base])

  return {
    enabled, loading, installed, byItem, unplaced, all, reload, add, update, setStatus, move, remove,
    requests, requestsInstalled, responses, sendRequest, compose, requestAction, answer, reassign: reassignFn,
    addBulk, cancel: cancelFn,
  }
}
