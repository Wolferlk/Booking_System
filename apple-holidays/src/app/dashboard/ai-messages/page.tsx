'use client'

/**
 * AI Messages — every WhatsApp message sent by the system and the desk, per day.
 * The message-side twin of the AI Call Bot's Calls Overview. Read-only.
 */
import { useSession } from 'next-auth/react'
import { MessageSquareText, MessageCircle } from 'lucide-react'
import Header from '@/components/layout/header'
import MessagesOverview from '@/components/ai-messages/messages-overview'
import { useBookingTheme, ThemeSwitch } from '@/components/bookings/booking-theme'
// Same light/dark palette swap as the booking page and AI Call Bot.
import '@/app/dashboard/bookings/[ref]/booking-dark.generated.css'
import '@/app/dashboard/bookings/[ref]/booking-theme.css'

export default function AIMessagesPage() {
  const { data: session } = useSession()
  const userId = (session?.user as { id?: string } | undefined)?.id ?? null
  const { theme, toggle } = useBookingTheme(userId)

  return (
    <div className="flex flex-col min-h-screen bg-slate-50">
      <Header
        title={<span className="flex items-center gap-2"><MessageSquareText className="w-5 h-5 text-emerald-500" /> AI Messages</span>}
        subtitle="Every WhatsApp message sent — status, template, reason and reply · click one to open the chat"
        actions={
          <div className="flex items-center gap-2">
            <ThemeSwitch theme={theme} onToggle={toggle} />
            <a href="/dashboard/whatsapp" target="_blank" rel="noopener noreferrer" className="btn-secondary btn btn-sm">
              <MessageCircle className="w-3.5 h-3.5" /> WhatsApp
            </a>
          </div>
        }
      />
      <div className="max-w-7xl w-full mx-auto px-4 sm:px-6 py-5">
        <MessagesOverview />
      </div>
    </div>
  )
}
