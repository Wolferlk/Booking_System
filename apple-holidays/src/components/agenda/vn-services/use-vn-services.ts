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
import type { ServiceInput, ServiceStatus, UnplacedService, VnService } from '@/lib/vn-services/shared'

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

export function useVnServices(bookingRef: string, enabled: boolean, itemIds: (string | undefined)[]): VnServicesState {
  const [loading, setLoading] = useState(false)
  const [installed, setInstalled] = useState(true)
  const [byItem, setByItem] = useState<Record<string, VnService[]>>({})
  const [unplaced, setUnplaced] = useState<UnplacedService[]>([])
  const base = `/api/bookings/${encodeURIComponent(bookingRef)}/vn-services`
  const idsKey = useMemo(() => itemIds.filter(Boolean).join('|'), [itemIds])
  const seq = useRef(0)

  const reload = useCallback(async () => {
    if (!enabled || !bookingRef) return
    const mine = ++seq.current
    setLoading(true)
    const res = await call<{ installed: boolean; byItem: Record<string, VnService[]>; unplaced: UnplacedService[] }>(base)
    if (mine !== seq.current) return
    setLoading(false)
    if (!res.ok) return
    setInstalled(res.data.installed)
    setByItem(res.data.byItem ?? {})
    setUnplaced(res.data.unplaced ?? [])
  }, [base, bookingRef, enabled])

  useEffect(() => { void reload() }, [reload, idsKey])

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

  return { enabled, loading, installed, byItem, unplaced, all, reload, add, update, setStatus, move, remove }
}
