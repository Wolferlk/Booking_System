'use client'

/**
 * Trip Journey — every trip by stage of the condition-based flow:
 * Confirmed → Reconfirmed → QC1 → QC2 → Ready → On Ground → Feedback → Completed.
 */
import { Route } from 'lucide-react'
import Header from '@/components/layout/header'
import JourneyBoard from '@/components/journey/journey-board'

export default function JourneyPage() {
  return (
    <div className="flex min-h-screen flex-col bg-slate-50">
      <Header
        title={<span className="flex items-center gap-2"><Route className="h-5 w-5 text-indigo-600" /> Trip Journey</span>}
        subtitle="Confirmed → Reconfirmed → QC1 → QC2 → Ready for Trip → On Ground → Feedback → Completed — worked out automatically"
      />
      <div className="mx-auto w-full max-w-[1700px] px-4 py-5 sm:px-6">
        <JourneyBoard />
      </div>
    </div>
  )
}
