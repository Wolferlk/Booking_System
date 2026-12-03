'use client'

/**
 * Notes board — the full-page sticky wall behind the header Notes icon.
 * Same data and cards as the popover, laid out as masonry columns with filters.
 */
import { StickyNote } from 'lucide-react'
import Header from '@/components/layout/header'
import NotesBoard from '@/components/notes/notes-board'

export default function NotesPage() {
  return (
    <div className="flex flex-col min-h-screen bg-slate-50">
      <Header
        title={<span className="flex items-center gap-2"><StickyNote className="w-5 h-5 text-amber-500" /> Notes</span>}
        subtitle="Quick notes between the team — they fade on their own, and can nudge people with a reminder"
      />
      <div className="relative flex-1">
        {/* soft paper backdrop */}
        <div className="pointer-events-none absolute inset-0 overflow-hidden">
          <div className="absolute -top-24 right-10 w-96 h-96 rounded-full bg-amber-200/25 blur-3xl" />
          <div className="absolute top-60 -left-20 w-80 h-80 rounded-full bg-violet-200/25 blur-3xl" />
          <div className="absolute bottom-0 right-1/3 w-80 h-80 rounded-full bg-rose-200/20 blur-3xl" />
        </div>
        <div className="relative max-w-[1500px] w-full mx-auto px-4 sm:px-6 py-6">
          <NotesBoard variant="page" />
        </div>
      </div>
    </div>
  )
}
