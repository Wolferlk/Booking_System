'use client'

import { useEffect, useState } from 'react'
import { Compass, ScrollText } from 'lucide-react'
import Header from '@/components/layout/header'
import { cn } from '@/lib/utils'
import ActivityCheckBoard from '@/components/activity-check/activity-check-board'
import FinalAgendaBoard from '@/components/activity-check/final-agenda-board'

type Tab = 'activities' | 'final-agenda'

const TABS: { id: Tab; label: string; icon: typeof Compass; subtitle: string }[] = [
  {
    id: 'activities', label: 'Activities', icon: Compass,
    subtitle: 'Search every agenda and itinerary by activity — find which files are doing what, and when',
  },
  {
    id: 'final-agenda', label: 'Final Agenda', icon: ScrollText,
    subtitle: 'Every final agenda sent to guests / agents — who got it, when, why, and whether it reached them',
  },
]

export default function ActivityCheckPage() {
  // ?tab=final-agenda deep-links straight to the register.
  const [tab, setTab] = useState<Tab>('activities')
  useEffect(() => {
    const t = new URLSearchParams(window.location.search).get('tab')
    if (t === 'final-agenda') setTab('final-agenda')
  }, [])
  const pick = (t: Tab) => {
    setTab(t)
    const url = new URL(window.location.href)
    if (t === 'activities') url.searchParams.delete('tab')
    else url.searchParams.set('tab', t)
    window.history.replaceState(null, '', url.toString())
  }
  const current = TABS.find(t => t.id === tab)!

  return (
    <>
      <Header title="Activity Check" subtitle={current.subtitle} />
      <div className="px-4 py-5 sm:px-8 sm:py-6 space-y-4">
        <div className="inline-flex items-center gap-1 rounded-2xl border border-slate-200 bg-white p-1 shadow-sm">
          {TABS.map(t => (
            <button
              key={t.id}
              onClick={() => pick(t.id)}
              className={cn(
                'inline-flex items-center gap-2 rounded-xl px-4 py-2 text-sm font-semibold transition-colors',
                tab === t.id ? 'bg-brand-600 text-white shadow-sm' : 'text-slate-500 hover:bg-slate-50 hover:text-slate-800',
              )}
            >
              <t.icon className="h-4 w-4" /> {t.label}
            </button>
          ))}
        </div>
        {tab === 'activities' ? <ActivityCheckBoard /> : <FinalAgendaBoard />}
      </div>
    </>
  )
}
