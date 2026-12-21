'use client'

/**
 * VN Suppliers — the Vietnam desk's supplier hub.
 *   Requests   every transport / restaurant / hotel / day cruise / ticket on VN
 *              agendas by lane: need supplier → to request → waiting →
 *              confirmed, and declined → reassign (with the AI's reading of replies).
 *   Suppliers  the directory (SharePoint workbook, synced daily, + added here).
 *   SIC Templates  saved seat-in-coach tours the service editor fills from.
 *   Settings   on/off on agendas, Aahaas / Asia Charm logo, CC, AI, alerts.
 * URL: ?tab=requests|suppliers|sic|settings&status=declined|waiting|need|request|confirmed
 */
import { Suspense, useEffect, useState } from 'react'
import { usePathname, useRouter, useSearchParams } from 'next/navigation'
import { LayoutGrid, Layers, Settings2, Store } from 'lucide-react'
import { cn } from '@/lib/utils'
import RequestsBoard from '@/components/vn-suppliers/requests-board'
import SupplierDirectory from '@/components/vn-suppliers/directory'
import SettingsPanel from '@/components/vn-suppliers/settings-panel'
import SicTemplates from '@/components/vn-suppliers/sic-templates'
import type { VnServicesSettings } from '@/lib/vn-services/settings-shared'

type Tab = 'requests' | 'suppliers' | 'sic' | 'settings'
const TABS: { id: Tab; label: string; icon: typeof Store }[] = [
  { id: 'requests', label: 'Requests', icon: LayoutGrid },
  { id: 'suppliers', label: 'Suppliers', icon: Store },
  { id: 'sic', label: 'SIC Templates', icon: Layers },
  { id: 'settings', label: 'Settings', icon: Settings2 },
]

function VnSuppliersPage() {
  const sp = useSearchParams()
  const router = useRouter()
  const pathname = usePathname()
  const initial = sp.get('tab')
  const [tab, setTab] = useState<Tab>(initial === 'suppliers' || initial === 'sic' || initial === 'settings' ? initial : 'requests')
  const [enabled, setEnabled] = useState<boolean | null>(null)

  useEffect(() => {
    fetch('/api/vn-suppliers/settings').then(r => r.json()).then(j => { if (j.success) setEnabled(j.data.settings.enabled) }).catch(() => undefined)
  }, [])

  const go = (t: Tab) => {
    setTab(t)
    router.replace(`${pathname}?tab=${t}`, { scroll: false })
  }

  return (
    <div className="mx-auto max-w-[1600px] space-y-5 p-4 md:p-6">
      <div className="relative overflow-hidden rounded-3xl bg-gradient-to-br from-slate-900 via-teal-900 to-sky-900 px-6 py-6 text-white shadow-lg">
        <div className="pointer-events-none absolute -right-16 -top-20 h-64 w-64 rounded-full bg-teal-400/20 blur-3xl" />
        <div className="pointer-events-none absolute -bottom-24 left-1/3 h-56 w-56 rounded-full bg-sky-400/10 blur-3xl" />
        <div className="relative flex flex-wrap items-end gap-4">
          <div className="min-w-0 flex-1">
            <p className="text-[11px] font-semibold uppercase tracking-[0.25em] text-teal-200">Vietnam · Nhà cung cấp</p>
            <h1 className="mt-1 text-2xl font-black tracking-tight md:text-3xl">VN Suppliers</h1>
            <p className="mt-1 max-w-2xl text-sm text-teal-100/80">
              Every SIC tour, transport, restaurant, hotel, day cruise and ticket on Vietnam agendas — who it&apos;s with, whether they confirmed, and what needs a new supplier.
            </p>
          </div>
          {enabled !== null && (
            <span className={cn('flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-semibold ring-1',
              enabled ? 'bg-emerald-400/15 text-emerald-200 ring-emerald-300/30' : 'bg-rose-400/15 text-rose-200 ring-rose-300/30')}>
              <span className={cn('h-2 w-2 rounded-full', enabled ? 'bg-emerald-400' : 'bg-rose-400')} />
              {enabled ? 'On agendas' : 'Hidden on agendas'}
            </span>
          )}
        </div>
        <div className="relative mt-5 flex gap-1">
          {TABS.map(t => (
            <button key={t.id} onClick={() => go(t.id)}
              className={cn('flex items-center gap-1.5 rounded-xl px-4 py-2 text-sm font-semibold transition-all',
                tab === t.id ? 'bg-white text-slate-900 shadow' : 'text-white/75 hover:bg-white/10 hover:text-white')}>
              <t.icon className="h-4 w-4" />{t.label}
            </button>
          ))}
        </div>
      </div>

      {tab === 'requests' && <RequestsBoard initialLane={sp.get('status')} />}
      {tab === 'suppliers' && <SupplierDirectory />}
      {tab === 'sic' && <SicTemplates />}
      {tab === 'settings' && <SettingsPanel onSaved={(s: VnServicesSettings) => setEnabled(s.enabled)} />}
    </div>
  )
}

export default function Page() {
  return (
    <Suspense fallback={null}>
      <VnSuppliersPage />
    </Suspense>
  )
}
