'use client'

/**
 * Complaints — every guest complaint from AI calls, feedback forms and WhatsApp
 * chats on one live board. Acknowledge → resolve, instant team alerts and the
 * 06:00 morning brief. Opens on today.
 */
import { Suspense } from 'react'
import { useSession } from 'next-auth/react'
import { ShieldAlert } from 'lucide-react'
import Header from '@/components/layout/header'
import ComplaintsBoard from '@/components/complaints/complaints-board'
import { useBookingTheme, ThemeSwitch } from '@/components/bookings/booking-theme'
// Same light/dark palette swap as the booking page and AI Call Bot.
import '@/app/dashboard/bookings/[ref]/booking-dark.generated.css'
import '@/app/dashboard/bookings/[ref]/booking-theme.css'

export default function ComplaintsPage() {
  const { data: session } = useSession()
  const userId = (session?.user as { id?: string } | undefined)?.id ?? null
  const { theme, toggle } = useBookingTheme(userId)

  return (
    <div className="flex min-h-screen flex-col bg-slate-50">
      <Header
        title={<span className="flex items-center gap-2"><ShieldAlert className="h-5 w-5 text-rose-500" /> Complaints</span>}
        subtitle="AI calls · feedback forms · WhatsApp chats — acknowledge, resolve, and keep the team and boss in the loop"
        actions={<ThemeSwitch theme={theme} onToggle={toggle} />}
      />
      <div className="mx-auto w-full max-w-[1500px] px-4 py-5 sm:px-6">
        <Suspense fallback={null}>
          <ComplaintsBoard />
        </Suspense>
      </div>
    </div>
  )
}
