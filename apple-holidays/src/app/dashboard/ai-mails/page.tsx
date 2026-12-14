'use client'

/**
 * AI Mails — every tracked email thread (Mail Box, Tour Missing Details, VN
 * supplier requests) with the full conversation, everyone copied, an AI
 * summary and an AI-assisted reply-all. The email twin of AI Messages / AI Call Bot.
 */
import { useSession } from 'next-auth/react'
import { MailCheck, MessageSquareText, MailPlus } from 'lucide-react'
import Header from '@/components/layout/header'
import MailsOverview from '@/components/ai-mails/mails-overview'
import { useBookingTheme, ThemeSwitch } from '@/components/bookings/booking-theme'
// Same light/dark palette swap as the booking page, AI Call Bot and AI Messages.
import '@/app/dashboard/bookings/[ref]/booking-dark.generated.css'
import '@/app/dashboard/bookings/[ref]/booking-theme.css'

export default function AIMailsPage() {
  const { data: session } = useSession()
  const userId = (session?.user as { id?: string } | undefined)?.id ?? null
  const { theme, toggle } = useBookingTheme(userId)

  return (
    <div className="flex flex-col min-h-screen bg-slate-50">
      <Header
        title={<span className="flex items-center gap-2"><MailCheck className="w-5 h-5 text-violet-500" /> AI Mails</span>}
        subtitle="Every mail thread — who is on it, every reply, AI summary · reply in the same thread with AI writing help"
        actions={
          <div className="flex items-center gap-2">
            <ThemeSwitch theme={theme} onToggle={toggle} />
            <a href="/dashboard/ai-messages" className="btn-secondary btn btn-sm">
              <MessageSquareText className="w-3.5 h-3.5" /> AI Messages
            </a>
            <a href="/dashboard/admin/mail-box" className="btn-secondary btn btn-sm hidden sm:inline-flex">
              <MailPlus className="w-3.5 h-3.5" /> Mail Box
            </a>
          </div>
        }
      />
      <div className="max-w-[1500px] w-full mx-auto px-4 sm:px-6 py-5">
        <MailsOverview />
      </div>
    </div>
  )
}
